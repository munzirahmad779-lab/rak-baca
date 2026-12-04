"use strict";
// Adapter ShiroDoujin (shirodoujin.com), WordPress: halaman seri di
// /series/<slug>/ memuat seluruh tautan bab /<slug>-chapter-<n>-bahasa-indonesia/;
// gambar bab adalah <img> polos di dalam wadah .reader-area (CDN wibulep.xyz).
const { fetchRobust } = require("./fetcher");

function detailUrls(title) {
  const urls = [];
  for (const r of [title.sourceUrl, title.kotatsuUrl]) {
    if (r && /^https?:\/\//.test(r)) urls.push(r);
  }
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
  if (!urls.length) throw new Error("Jalur judul ShiroDoujin tidak ditemukan di data backup");
  const { body, finalUrl } = await fetchRobust(urls);
  const slug = slugOf(finalUrl) || slugOf(urls[0]);
  if (!slug) throw new Error("Slug judul ShiroDoujin tidak terbaca");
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
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman ShiroDoujin ini");
  return out;
}

async function getPages(chapter) {
  const { body } = await fetchRobust([chapter.sourceUrl]);
  const seg = (body.match(/class="reader-area"([\s\S]*?)(?:class="reader-bottom|class="chapter-modal|<footer|id="comments)/) || [null, body])[1];
  const imgs = [];
  const seen = new Set();
  for (const m of seg.matchAll(/<img[^>]+(?:data-src|src)="([^"]+)"/g)) {
    const u = m[1];
    if (!/^https?:\/\//.test(u)) continue;
    if (!/\.(jpe?g|png|webp)(?:\?|$)/i.test(u)) continue;
    if (/logo|shirolink|histats|\.svg/i.test(u)) continue;
    if (seen.has(u)) continue;
    seen.add(u); imgs.push(u);
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab ShiroDoujin ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "shirodoujin-wp" };
