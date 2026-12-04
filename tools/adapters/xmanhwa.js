"use strict";
// Adapter XManhwa / ManhwaDen (www.manhwaden.com), tema WordPress Madara:
// daftar bab TIDAK ada di HTML halaman seri; Madara mengisinya lewat
// POST <url-seri>ajax/chapters/ (balasannya HTML berisi tautan
// /manga/<slug>/chapter-<n>/). fetchRobust hanya mendukung GET, jadi POST
// ini memakai penarik kecil setempat dengan UA dan pola jeda yang sama.
// Gambar bab adalah <img> di dalam wadah .reading-content (CDN manhwamint.com).
const { fetchRobust, UA } = require("./fetcher");
const RETRY_DELAYS = [1000, 3000, 8000];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function postForm(url, referer) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch(url, {
        method: "POST",
        signal: ctl.signal,
        redirect: "follow",
        headers: {
          "User-Agent": UA,
          "Accept-Language": "id-ID,id;q=0.9,en;q=0.7",
          "Content-Type": "application/x-www-form-urlencoded",
          "X-Requested-With": "XMLHttpRequest",
          Referer: referer,
        },
        body: "",
      });
      if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
      return await r.text();
    } catch (e) {
      lastErr = e;
      const retryable = !e.status || [408, 425, 429, 500, 502, 503, 504].includes(e.status);
      if (!retryable) throw e;
      if (attempt < RETRY_DELAYS.length) await sleep(RETRY_DELAYS[attempt]);
    } finally { clearTimeout(to); }
  }
  throw lastErr || new Error("POST daftar bab Madara gagal");
}

function seriesUrls(title) {
  const urls = [];
  for (const r of [title.sourceUrl, title.kotatsuUrl]) {
    if (r && /^https?:\/\//.test(r)) {
      urls.push(r.endsWith("/") ? r : r + "/");
      try {
        const u = new URL(r);
        const alt = u.host.startsWith("www.") ? u.host.slice(4) : "www." + u.host;
        const swapped = r.replace(u.host, alt);
        urls.push(swapped.endsWith("/") ? swapped : swapped + "/");
      } catch { /* abaikan URL rusak */ }
    }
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
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul XManhwa tidak ditemukan di data backup");
  // Halaman seri memastikan slug dan host yang hidup (ikuti pengalihan).
  const { finalUrl } = await fetchRobust(urls);
  const base = finalUrl.endsWith("/") ? finalUrl : finalUrl + "/";
  const slug = slugOf(base);
  if (!slug) throw new Error("Slug judul XManhwa tidak terbaca");
  const host = new URL(base).host;
  const body = await postForm(base + "ajax/chapters/", base);
  const re = new RegExp("href=\"((?:https?://[^\"/]+)?/manga/" + escRe(slug) + "/chapter-([0-9]+(?:[.,][0-9]+)?)[^\"]*?)\"", "g");
  const byNum = new Map();
  for (const m of body.matchAll(re)) {
    const num = parseFloat(m[2].replace(",", "."));
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    const abs = m[1].startsWith("http") ? m[1] : "https://" + host + m[1];
    byNum.set(num, { number: num, name: "Chapter " + m[2], sourceUrl: abs });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca dari Madara XManhwa ini");
  return out;
}

async function getPages(chapter) {
  const { body } = await fetchRobust([chapter.sourceUrl]);
  const seg = (body.match(/class="reading-content"([\s\S]*?)(?:id="comments|class="c-page-content|<footer|class="entry-header)/) || [null, body])[1];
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
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab XManhwa ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "madara-wp" };
