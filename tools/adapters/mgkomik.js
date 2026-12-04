"use strict";
// Adapter MGKomik (id.mgkomik.cc): situs keluarga Madara (WordPress) dengan
// jalur seri /komik/<slug>/. Ditulis mengikuti struktur publik Madara:
//   seri : daftar bab terrender sebagai tautan bab di HTML seri; bila daftar
//          dimuat menyusul, Madara menyediakannya lewat POST
//          /wp-admin/admin-ajax.php (action=manga_get_chapters&manga=<postId>).
//   isi  : gambar halaman <img data-src|src> di wadah .reading-content.
// KEADAAN UJI (Des 2026, VM ini): id.mgkomik.cc menjawab 403 Cloudflare ke
// penarik polos pada semua percobaan (curl maupun Node). Adapter belum
// teruji hidup; strukturnya standar Madara dan akan berjalan di jaringan
// yang lolos perisai Cloudflare situs.
// Catatan transport: fetchRobust hanya GET, jadi panggilan AJAX Madara yang
// berbentuk POST memakai penolong postForm setempat dengan UA dan pola jeda
// yang sama seperti fetcher.
const { fetchRobust, UA } = require("./fetcher");
const HOSTS = ["id.mgkomik.cc", "mgkomik.cc", "www.mgkomik.cc"];
const RETRY_DELAYS = [1000, 3000, 8000];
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

async function postForm(url, fields, referer) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-Requested-With": "XMLHttpRequest",
          ...(referer ? { Referer: referer } : {}),
        },
        body: new URLSearchParams(fields).toString(),
      });
      if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
      return await r.text();
    } catch (e) {
      lastErr = e;
      if (e.status && ![408, 425, 429, 500, 502, 503, 504].includes(e.status)) throw e;
      if (attempt < RETRY_DELAYS.length) await sleep(RETRY_DELAYS[attempt]);
    }
  }
  throw lastErr || new Error("POST Madara gagal");
}

function harvestChapterLinks(html, slug, host, byNum) {
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/(?:komik|manga)/" + slug + "/chapter-([0-9]+(?:[._][0-9]+)?)[^\"]*?)\"", "g");
  for (const m of html.matchAll(re)) {
    const num = parseFloat(m[2].replace("_", "."));
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + m[2].replace("_", "."), sourceUrl: abs });
  }
}

async function getChapters(title) {
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul MGKomik tidak ditemukan di data backup");
  const slug = slugOf(title);
  const { body, finalUrl } = await fetchRobust(urls);
  const host = new URL(finalUrl).host;
  const byNum = new Map();
  harvestChapterLinks(body, slug, host, byNum);
  if (!byNum.size) {
    // Daftar bab Madara sering dimuat lewat AJAX; cari post id lalu minta.
    const pid = (body.match(/postid-(\d+)/) || body.match(/"manga_id"\s*:\s*"?(\d+)/) || body.match(/data-manga-id="(\d+)"/) || [])[1];
    if (pid) {
      const frag = await postForm(`https://${host}/wp-admin/admin-ajax.php`, { action: "manga_get_chapters", manga: pid }, finalUrl);
      harvestChapterLinks(frag, slug, host, byNum);
    }
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman MGKomik ini");
  return out;
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl, ...HOSTS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))];
  const { body } = await fetchRobust(candidates);
  const seg = (body.match(/class="reading-content"([\s\S]*?)(?:class="entry-content|id="comments|<footer)/) || [null, body])[1];
  const imgs = [];
  const seen = new Set();
  for (const m of seg.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (/\.(jpe?g|png|webp)(\?|#|$)/i.test(u) && !/logo|avatar|banner/i.test(u) && !seen.has(u)) { seen.add(u); imgs.push(u); }
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab MGKomik ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "madara-wp" };
