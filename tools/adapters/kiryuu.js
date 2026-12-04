"use strict";
// Adapter Kiryuu. Situs lama (kiryuu01/02.com, Madara) sudah mati: domain lama
// melempar ke laman landas kiryuu.io, dan pembaca yang hidup ada di
// v7.kiryuu.to (terverifikasi dari VM ini, Des 2026):
//   seri : https://v7.kiryuu.to/manga/<slug>/
//   bab  : /manga/<slug>/chapter-<nomor>.<id-bab>/  (daftar bab terrender
//          penuh di HTML seri; nomor pecahan ditulis chapter-10.5.<id>)
//   isi  : gambar halaman <img> dari cdn.kiryuu.io di halaman bab.
const { fetchRobust } = require("./fetcher");
const HOSTS = ["v7.kiryuu.to", "kiryuu02.com", "kiryuu01.com"];

function slugOf(title) {
  const u = title.sourceUrl || title.kotatsuUrl || "";
  const m = u.match(/\/manga\/([a-z0-9\-]+)/i);
  return m ? m[1] : null;
}

function seriesUrls(title) {
  const slug = slugOf(title);
  if (!slug) return title.sourceUrl ? [title.sourceUrl] : [];
  const urls = HOSTS.map(h => `https://${h}/manga/${slug}/`);
  if (title.sourceUrl && !urls.includes(title.sourceUrl)) urls.push(title.sourceUrl);
  return [...new Set(urls)];
}

async function getChapters(title) {
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul Kiryuu tidak ditemukan di data backup");
  const slug = slugOf(title);
  const { body, finalUrl } = await fetchRobust(urls);
  const host = new URL(finalUrl).host;
  const byNum = new Map();
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/manga/" + slug + "/chapter-([0-9]+(?:\\.[0-9]+)*)\\.([0-9]+)/?)\"", "g");
  for (const m of body.matchAll(re)) {
    const num = parseFloat(m[2]);
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + m[2], sourceUrl: abs });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman Kiryuu ini");
  return out;
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl, ...HOSTS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))];
  const { body } = await fetchRobust(candidates);
  const seen = new Set();
  const cdn = [];
  const other = [];
  for (const m of body.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (!/\.(jpe?g|png|webp)(\?|#|$)/i.test(u) || seen.has(u)) continue;
    seen.add(u);
    if (/cdn\.kiryuu\.io/.test(u)) cdn.push(u);
    else if (!/logo|avatar|88cdn|gravatar|\/ads?\//i.test(u)) other.push(u);
  }
  const imgs = cdn.length ? cdn : other;
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab Kiryuu ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "kiryuu-v7" };
