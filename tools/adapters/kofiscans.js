"use strict";
// Adapter KofiScans (isekaikomik.com, dialihkan ke ch1.isekaikomik.site),
// tema WordPress MangaReader (themesia): daftar bab adalah tautan
// /<slug>-chapter-<n>/ di halaman seri; isi bab TIDAK ada di HTML statis,
// melainkan di JSON konfigurasi ts_reader.run({...}) pada halaman bab,
// kolom sources[].images (gambar di cdn.isekaikomik.com).
const { fetchRobust } = require("./fetcher");
const HOSTS = ["ch1.isekaikomik.site", "isekaikomik.com", "www.isekaikomik.com", "ch2.isekaikomik.site"];

function detailUrls(title) {
  const urls = [];
  const raw = [title.sourceUrl, title.kotatsuUrl].filter(u => u && /^https?:\/\//.test(u));
  for (const r of raw) {
    urls.push(r);
    try {
      const u = new URL(r);
      for (const h of HOSTS) if (h !== u.host) urls.push(r.replace(u.host, h));
    } catch { /* abaikan URL rusak */ }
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
  if (!urls.length) throw new Error("Jalur judul KofiScans tidak ditemukan di data backup");
  const { body, finalUrl } = await fetchRobust(urls);
  const slug = slugOf(finalUrl) || slugOf(urls[0]);
  if (!slug) throw new Error("Slug judul KofiScans tidak terbaca");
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
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman KofiScans ini");
  return out;
}

// Ambil argumen JSON dari panggilan ts_reader.run(...) dengan penyeimbang
// kurung yang sadar string, karena HTML mentahnya bukan JSON di permukaan.
function extractReaderJson(body) {
  const key = "ts_reader.run(";
  const at = body.indexOf(key);
  if (at < 0) return null;
  let i = at + key.length, depth = 1, inStr = false, esc = false;
  const start = i;
  for (; i < body.length && depth > 0; i++) {
    const c = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
  }
  if (depth !== 0) return null;
  try { return JSON.parse(body.slice(start, i - 1)); } catch { return null; }
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl, ...HOSTS.filter(h => h !== host).map(h => chapter.sourceUrl.replace(host, h))];
  const { body } = await fetchRobust(candidates);
  const cfg = extractReaderJson(body);
  if (!cfg || !Array.isArray(cfg.sources) || !cfg.sources.length) {
    throw new Error("Konfigurasi ts_reader tidak ditemukan di bab KofiScans ini");
  }
  const chosen = cfg.sources.find(s => s.source === cfg.defaultSource) || cfg.sources[0];
  const imgs = (chosen.images || []).filter(u => typeof u === "string" && /^https?:\/\//.test(u));
  if (!imgs.length) throw new Error("Daftar gambar bab KofiScans kosong");
  return imgs;
}

module.exports = { getChapters, getPages, family: "mangareader-wp" };
