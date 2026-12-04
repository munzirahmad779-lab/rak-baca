"use strict";
// Adapter Komiku (keluarga MangaReader, WordPress), dua tata letak terbukti:
// (a) komiku.org lama: daftar bab di #Daftar_Chapter, gambar di #Baca_Komik (img.komiku.org/uploads).
// (b) komiku.online baru: tautan bab /baca/<slug>-chapter-<n>/, gambar di #isi (manga.gogoanime.fit).
const { fetchRobust } = require("./fetcher");
const MIRRORS = ["komiku.org", "komiku.online", "www.komiku.online", "komiku.in", "komiku.one"];

function detailUrls(title) {
  const urls = [];
  if (title.kotatsuUrl && title.kotatsuUrl.startsWith("/manga/")) {
    for (const h of MIRRORS) urls.push("https://" + h + title.kotatsuUrl);
  }
  if (title.sourceUrl && /^https?:\/\//.test(title.sourceUrl)) {
    try {
      const u = new URL(title.sourceUrl);
      const hosts = [...new Set([u.host, ...MIRRORS])];
      for (const h of hosts) urls.push(title.sourceUrl.replace(u.host, h));
    } catch { /* abaikan URL rusak */ }
  }
  return [...new Set(urls)];
}

async function getChapters(title) {
  const urls = detailUrls(title);
  if (!urls.length) throw new Error("Jalur judul Komiku tidak ditemukan di data backup");
  const { body, finalUrl, mirror } = await fetchRobust(urls);
  const host = mirror || new URL(finalUrl).host;
  const byNum = new Map();
  const add = (numRaw, href) => {
    const num = parseFloat(String(numRaw).replace(",", "."));
    if (!Number.isFinite(num) || byNum.has(num)) return;
    const abs = href.startsWith("http") ? href : "https://" + host + href;
    byNum.set(num, { number: num, name: "Chapter " + numRaw, sourceUrl: abs });
  };
  // Pola (a): segmen #Daftar_Chapter, tautan /<slug>-chapter-<n>/
  const seg = (body.match(/id="Daftar_Chapter"([\s\S]*?)(?:id="Sinopsis|id="Komentar|class="footer)/) || [null, ""])[1];
  for (const m of seg.matchAll(/href="(\/[^\"]*?-chapter-([0-9]+(?:[.,][0-9]+)?)[^\"]*?)"/g)) add(m[2], m[1]);
  // Pola (b): tautan /baca/<slug>-chapter-<n>/ di mana pun pada halaman seri .online
  const slug = new URL(finalUrl).pathname.replace(/\//g, "");
  if (slug) {
    const re = new RegExp("href=\"((?:https?://[^\"/]+)?/baca/" + slug + "-chapter-([0-9]+(?:[.,][0-9]+)?)[^\"]*?)\"", "g");
    for (const m of body.matchAll(re)) add(m[2], m[1]);
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman Komiku ini");
  return out;
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl, ...MIRRORS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))];
  const { body } = await fetchRobust(candidates);
  const seg = (body.match(/id="Baca_Komik"([\s\S]*?)(?:id="Komentar|id="Disclaimer|<footer)/) || body.match(/id="isi"([\s\S]*?)(?:id="komentar|id="Komentar|<footer)/) || [null, body])[1];
  const imgs = [];
  const seen = new Set();
  for (const m of seg.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if ((/\/uploads2?\//.test(u) || /gogoanime/.test(u)) && !/\/asset\//.test(u) && !seen.has(u)) { seen.add(u); imgs.push(u); }
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab Komiku ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "mangareader-wp" };
