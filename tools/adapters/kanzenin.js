"use strict";
// Adapter Kanzenin (kanzenin.info), tema WordPress keluarga MangaReader:
// daftar bab adalah tautan /<slug>-chapter-<n>/ (nomor bisa berawalan nol,
// bab penutup bisa berakhiran "-end") yang tercantum utuh di halaman seri;
// gambar bab adalah <img> polos di dalam #readerarea (CDN cdn.uqni.net).
const { fetchRobust } = require("./fetcher");

function detailUrls(title) {
  const urls = [];
  if (title.sourceUrl && /^https?:\/\//.test(title.sourceUrl)) {
    urls.push(title.sourceUrl);
    try {
      const u = new URL(title.sourceUrl);
      const alt = u.host.startsWith("www.") ? u.host.slice(4) : "www." + u.host;
      urls.push(title.sourceUrl.replace(u.host, alt));
    } catch { /* abaikan URL rusak */ }
  }
  if (title.kotatsuUrl && /^https?:\/\//.test(title.kotatsuUrl)) urls.push(title.kotatsuUrl);
  return [...new Set(urls)];
}

function slugOf(url) {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    return parts[parts.length - 1] || "";
  } catch { return ""; }
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function getChapters(title) {
  const urls = detailUrls(title);
  if (!urls.length) throw new Error("Jalur judul Kanzenin tidak ditemukan di data backup");
  const { body, finalUrl } = await fetchRobust(urls);
  const slug = slugOf(finalUrl) || slugOf(urls[0]);
  if (!slug) throw new Error("Slug judul Kanzenin tidak terbaca");
  const host = new URL(finalUrl).host;
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/" + escRe(slug) + "-chapter-([0-9]+(?:[.,][0-9]+)?)[^\"]*?)\"", "g");
  const byNum = new Map();
  for (const m of body.matchAll(re)) {
    const num = parseFloat(m[2].replace(",", "."));
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + m[2], sourceUrl: abs });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman Kanzenin ini");
  return out;
}

async function getPages(chapter) {
  const { body } = await fetchRobust([chapter.sourceUrl]);
  const seg = (body.match(/id="readerarea"([\s\S]*?)(?:id="disqus|class="readmenu|<footer|id="comments)/) || [null, body])[1];
  const imgs = [];
  const seen = new Set();
  for (const m of seg.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (!/^https?:\/\//.test(u)) continue;
    if (!/\.(jpe?g|png|webp)(?:\?|$)/i.test(u)) continue;
    if (/\/themes\/|logo|\.svg/i.test(u)) continue;
    if (seen.has(u)) continue;
    seen.add(u); imgs.push(u);
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab Kanzenin ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "mangareader-wp" };
