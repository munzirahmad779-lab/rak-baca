"use strict";
// Adapter Lumoskomik (lumos01.com / go.lumos01.com, seri di /komik/<slug>/).
// Situs memasang gerbang token "Joken" di depan semua halaman (terverifikasi
// Des 2026 dari VM ini):
//   langkah 1: GET seri -> halaman "Loading..." berisi
//              window.location.replace('<seri>?ch=1&js=<JWT>&sid=<uuid>')
//   langkah 2: GET alamat itu -> 302 ke http://wwNNN.lumos01.com/?tkn=<kode>
//              sambil menanam cookie sid (domain .lumos01.com)
//   langkah 3: GET alamat tkn -> di peramban lolos ke halaman asli; dari
//              penarik polos VM ini berhenti di HTTP 401, karena token
//              divalidasi terhadap keadaan peramban yang tidak dimiliki
//              klien HTTP biasa.
// Adapter menerapkan rantai gerbangnya persis (penolong stateful setempat:
// fetchRobust tidak menyimpan cookie dan tidak mengikuti alih JS), lalu
// memanen daftar bab dan gambar dari HTML akhir dengan pola umum keluarga
// situs ini (tautan bab mengandung slug + "chapter"; gambar halaman dari
// tag <img>). Selama gerbang menolak, getChapters melempar galat 401 itu
// apa adanya: belum teruji melewati gerbang.
const { fetchRobust, UA } = require("./fetcher");
const HOSTS = ["lumos01.com", "go.lumos01.com"];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function slugOf(title) {
  const u = title.sourceUrl || title.kotatsuUrl || "";
  const m = u.match(/\/komik\/([a-z0-9\-]+)/i);
  return m ? m[1] : null;
}

function seriesUrls(title) {
  const slug = slugOf(title);
  if (!slug) return title.sourceUrl ? [title.sourceUrl] : [];
  const urls = HOSTS.map(h => `https://${h}/komik/${slug}/`);
  if (title.sourceUrl && !urls.includes(title.sourceUrl)) urls.push(title.sourceUrl);
  return [...new Set(urls)];
}

// Penarik stateful khusus gerbang: simpan cookie, ikuti alih HTTP dan alih
// JavaScript (window.location.replace) sampai halaman isi atau batas langkah.
async function fetchThroughGate(startUrl) {
  const jar = new Map();
  const cookieHdr = () => [...jar.entries()].map(([k, v]) => k + "=" + v).join("; ");
  let url = startUrl;
  for (let step = 0; step < 6; step++) {
    const r = await fetch(url, {
      redirect: "manual",
      headers: { "User-Agent": UA, "Accept-Language": "id-ID,id;q=0.9,en;q=0.7", ...(jar.size ? { Cookie: cookieHdr() } : {}) },
    });
    for (const c of r.headers.getSetCookie() || []) {
      const kv = c.split(";")[0];
      const i = kv.indexOf("=");
      if (i > 0) jar.set(kv.slice(0, i).trim(), kv.slice(i + 1).trim());
    }
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = new URL(r.headers.get("location"), url).toString();
      await sleep(300);
      continue;
    }
    const text = await r.text();
    if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
    const js = text.match(/window\.location\.replace\('([^']+)'\)/);
    if (js && text.length < 2000) { url = js[1]; await sleep(300); continue; }
    return { body: text, finalUrl: url };
  }
  throw new Error("Rantai gerbang Lumoskomik tidak kunjung sampai ke halaman isi");
}

async function getChapters(title) {
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul Lumoskomik tidak ditemukan di data backup");
  const slug = slugOf(title);
  let lastErr = null;
  let got = null;
  for (const u of urls) {
    try { got = await fetchThroughGate(u); break; } catch (e) { lastErr = e; }
  }
  if (!got) throw lastErr || new Error("Gerbang Lumoskomik menolak semua jalur seri");
  const { body, finalUrl } = got;
  const host = new URL(finalUrl).host;
  const byNum = new Map();
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/[^\"/]*" + slug + "[^\"/]*chapter-([0-9]+(?:[._][0-9]+)?)[^\"/]*)\"", "g");
  for (const m of body.matchAll(re)) {
    const num = parseFloat(m[2].replace("_", "."));
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + num, sourceUrl: abs });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman Lumoskomik ini");
  return out;
}

async function getPages(chapter) {
  const { body } = await fetchThroughGate(chapter.sourceUrl).catch(async () => fetchRobust(chapter.sourceUrl));
  const imgs = [];
  const seen = new Set();
  for (const m of body.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (/\.(jpe?g|png|webp)(\?|#|$)/i.test(u) && !/logo|avatar|banner|88cdn|gravatar/i.test(u) && !seen.has(u)) { seen.add(u); imgs.push(u); }
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab Lumoskomik ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "lumos-gated" };
