"use strict";
// Adapter Komikindo Moe (komikindo.ch): tema WordPress MangaReader klasik.
//   halaman judul : <host>/komik/<slug>/ (sebagian berawalan id angka: /komik/282819-<slug>/)
//   daftar bab    : div#chapter_list, tautan <host>/<slug>-chapter-<n>/ dengan
//                   teks "Chapter <chapter>1.1</chapter>" (desimal ditulis 1.1, 1.2, ...)
//   isi bab       : div#Baca_Komik, gambar halaman ber-atribut alt "<Judul> Chapter <n>"
//                   tersebar di beberapa host CDN cermin; gambar iklan di wadah yang
//                   sama tidak membawa alt Chapter sehingga tersaring keluar.
const { fetchRobust } = require("./fetcher");
const HOSTS = ["komikindo.ch", "komikindo.id"];

function unesc(u) { return String(u).replace(/&#038;/g, "&").replace(/&amp;/g, "&"); }

function detailUrls(title) {
  const urls = [];
  if (title.sourceUrl && /^https?:\/\//.test(title.sourceUrl)) {
    try {
      const u = new URL(title.sourceUrl);
      const hosts = [...new Set([u.host, ...HOSTS])];
      for (const h of hosts) urls.push(title.sourceUrl.replace(u.host, h));
    } catch { /* abaikan URL rusak */ }
  }
  return [...new Set(urls)];
}

function parseChapters(body) {
  const start = body.indexOf('id="chapter_list"');
  let seg = start >= 0 ? body.slice(start) : body;
  const end = seg.indexOf("</ul>");
  if (end >= 0) seg = seg.slice(0, end);
  const byNum = new Map();
  for (const m of seg.matchAll(/href="([^"]+)"[^>]*>\s*Chapter\s*<chapter>([^<]+)<\/chapter>/g)) {
    const text = m[2].trim();
    const num = parseFloat(text.replace(",", "."));
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    byNum.set(num, { number: num, name: "Chapter " + text, sourceUrl: unesc(m[1]) });
  }
  return [...byNum.values()].sort((a, b) => a.number - b.number);
}

async function getChapters(title) {
  const urls = detailUrls(title);
  if (!urls.length) throw new Error("Jalur judul Komikindo Moe tidak ditemukan di data backup");
  let lastErr = null;
  for (const u of urls) {
    try {
      const { body } = await fetchRobust([u]);
      const rows = parseChapters(body);
      if (rows.length) return rows;
      lastErr = new Error("Tidak ada daftar bab terbaca di " + u);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Semua jalur judul Komikindo Moe gagal");
}

function parsePages(body) {
  const start = body.indexOf('id="Baca_Komik"');
  let seg = start >= 0 ? body.slice(start) : body;
  const end = seg.indexOf('id="Komentar"');
  if (end >= 0) seg = seg.slice(0, end);
  const imgs = [];
  const seen = new Set();
  for (const m of seg.matchAll(/<img[^>]+>/g)) {
    const tag = m[0];
    const alt = (tag.match(/alt="([^"]*)"/) || [])[1] || "";
    if (!/Chapter\s*\d/.test(alt)) continue;
    const src = (tag.match(/(?:data-src|src)="([^"]+)"/) || [])[1];
    if (!src) continue;
    const u = unesc(src);
    if (!seen.has(u)) { seen.add(u); imgs.push(u); }
  }
  return imgs;
}

async function getPages(chapter) {
  let host = "";
  try { host = new URL(chapter.sourceUrl).host; } catch { /* abaikan */ }
  const candidates = [...new Set([chapter.sourceUrl, ...HOSTS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))])];
  let lastErr = null;
  for (const u of candidates) {
    try {
      const { body } = await fetchRobust([u]);
      const pages = parsePages(body);
      if (pages.length) return pages;
      lastErr = new Error("Tidak ada gambar halaman terbaca di " + u);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Semua jalur bab Komikindo Moe gagal");
}

module.exports = { getChapters, getPages, family: "komikindo-wp" };
