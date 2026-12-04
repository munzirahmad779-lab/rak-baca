"use strict";
// Adapter MangaReader.to (mangareader.to). Struktur publik situs:
//   seri : https://mangareader.to/<slug>-<id>
//   bab  : tautan baca /read/<slug>-<id>/en/chapter-<nomor> di HTML seri
//   isi  : gambar halaman dari tag <img> pada halaman baca.
// KEADAAN UJI (Des 2026, VM ini): mangareader.to menjawab 522 (Cloudflare
// tidak dapat menjangkau peladen asal) pada semua percobaan, curl maupun
// Node, untuk beranda maupun halaman seri. Situsnya sendiri yang sedang
// tidak terjangkau; adapter ditulis mengikuti struktur publiknya dan belum
// teruji hidup. Bila situs pulih, pola di bawah adalah pola halamannya.
const { fetchRobust } = require("./fetcher");
const HOSTS = ["mangareader.to", "www.mangareader.to"];

function seriesUrls(title) {
  const u = title.sourceUrl || title.kotatsuUrl || "";
  if (!u) return [];
  try {
    const parsed = new URL(u);
    const urls = HOSTS.map(h => u.replace(parsed.host, h));
    if (!urls.includes(u)) urls.push(u);
    return [...new Set(urls)];
  } catch { return [u]; }
}

function slugIdOf(title) {
  const u = title.sourceUrl || title.kotatsuUrl || "";
  const m = u.match(/\/([a-z0-9\-]+-\d+)\/?$/i);
  return m ? m[1] : null;
}

async function getChapters(title) {
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul MangaReader.to tidak ditemukan di data backup");
  const slugId = slugIdOf(title);
  const { body, finalUrl } = await fetchRobust(urls);
  const host = new URL(finalUrl).host;
  const byNum = new Map();
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/read/" + (slugId || "[a-z0-9\\-]+") + "/[a-z]{2}/chapter-([0-9]+(?:\\.[0-9]+)?))\"", "g");
  for (const m of body.matchAll(re)) {
    const num = parseFloat(m[2]);
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + m[2], sourceUrl: abs });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman MangaReader.to ini");
  return out;
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl, ...HOSTS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))];
  const { body } = await fetchRobust(candidates);
  const imgs = [];
  const seen = new Set();
  for (const m of body.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (/\.(jpe?g|png|webp)(\?|#|$)/i.test(u) && !/logo|avatar|banner|icon/i.test(u) && !seen.has(u)) { seen.add(u); imgs.push(u); }
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab MangaReader.to ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "mangareader-to" };
