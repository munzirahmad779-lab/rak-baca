"use strict";
// Adapter Komikindo (komiksin.id / komiksin.net): domain asal memasang gerbang
// token JavaScript ("Loading..." -> token JWT -> pengalihan iklan) dan domain
// .net memutus koneksi penarik polos, jadi keduanya tidak bisa dipakai langsung.
// Jalur yang terbukti hidup: komikindo.id mengalihkan /manga/<slug>/ ke platform
// komikindo.ch/komik/<slug>/, situs yang sama dengan Komikindo Moe (tema
// WordPress MangaReader klasik). Adapter ini menyelesaikan slug dari URL asal
// lalu membaca dari platform .ch:
//   daftar bab : div#chapter_list, teks "Chapter <chapter>1.1</chapter>"
//   isi bab    : div#Baca_Komik, gambar ber-alt "<Judul> Chapter <n>"
const { fetchRobust } = require("./fetcher");

function unesc(u) { return String(u).replace(/&#038;/g, "&").replace(/&amp;/g, "&"); }

function slugOf(title) {
  const m = (title.sourceUrl || "").match(/\/manga\/([^/]+)\/?/);
  return m ? m[1] : null;
}

function detailUrls(title) {
  const slug = slugOf(title);
  const urls = [];
  if (slug) {
    urls.push("https://komikindo.ch/komik/" + slug + "/");
    urls.push("https://komikindo.id/manga/" + slug + "/");
  }
  if (title.sourceUrl && /^https?:\/\//.test(title.sourceUrl)) urls.push(title.sourceUrl);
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
  if (!urls.length) throw new Error("Jalur judul Komikindo tidak ditemukan di data backup");
  let lastErr = null;
  for (const u of urls) {
    try {
      const { body } = await fetchRobust([u]);
      const rows = parseChapters(body);
      if (rows.length) return rows;
      lastErr = new Error("Tidak ada daftar bab terbaca di " + u);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Semua jalur judul Komikindo gagal");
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
  const candidates = [...new Set([chapter.sourceUrl, ...(host !== "komikindo.ch" ? [chapter.sourceUrl.replace(host, "komikindo.ch")] : [])])];
  let lastErr = null;
  for (const u of candidates) {
    try {
      const { body } = await fetchRobust([u]);
      const pages = parsePages(body);
      if (pages.length) return pages;
      lastErr = new Error("Tidak ada gambar halaman terbaca di " + u);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("Semua jalur bab Komikindo gagal");
}

module.exports = { getChapters, getPages, family: "komikindo-wp" };
