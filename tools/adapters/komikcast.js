"use strict";
// Adapter Komikcast. Domain di data backup (komikcast02.com, komikcast.li)
// memutus koneksi penarik polos dari VM ini; cermin yang terbukti hidup
// (Des 2026) adalah komikcast.net, dan halaman serinya menautkan bab ke
// rumah baca bacakomik.my (pola tautan juga terlihat di oembed situs):
//   seri : https://komikcast.net/komik/<slug>/  (atau bacakomik.my/komik/<slug>/)
//   bab  : https://bacakomik.my/<slug>-chapter-<token>/  token "00-5" = bab 0.5,
//          "00" = bab 0, "100" = bab 100.
//   isi  : <img data-src> berkas .jpg/.png/.webp berinduk /media/ di CDN bab;
//          tag yang sama membawa src penampung SVG, jadi data-src didahulukan.
const { fetchRobust } = require("./fetcher");
const SERIES_HOSTS = ["komikcast.net", "bacakomik.my", "komikcast02.com", "komikcast.li", "komikcast03.com"];

function slugOf(title) {
  const u = title.sourceUrl || title.kotatsuUrl || "";
  const m = u.match(/\/komik\/([a-z0-9\-]+)/i);
  return m ? m[1] : null;
}

function seriesUrls(title) {
  const slug = slugOf(title);
  if (!slug) return title.sourceUrl ? [title.sourceUrl] : [];
  const urls = SERIES_HOSTS.map(h => `https://${h}/komik/${slug}/`);
  if (title.sourceUrl && !urls.includes(title.sourceUrl)) urls.push(title.sourceUrl);
  return [...new Set(urls)];
}

function parseToken(tok) {
  const m = String(tok).match(/^(\d+)(?:-(\d+))?$/);
  if (!m) return NaN;
  if (!m[2]) return parseInt(m[1], 10);
  return parseInt(m[1], 10) + parseInt(m[2], 10) / Math.pow(10, m[2].length);
}

async function getChapters(title) {
  const urls = seriesUrls(title);
  if (!urls.length) throw new Error("Jalur judul Komikcast tidak ditemukan di data backup");
  const slug = slugOf(title);
  const { body } = await fetchRobust(urls);
  const byNum = new Map();
  const re = new RegExp("href=\"(https?://[^\"/]+/" + slug + "-chapter-([0-9]+(?:-[0-9]+)?)/?)\"", "g");
  for (const m of body.matchAll(re)) {
    const num = parseToken(m[2]);
    if (!Number.isFinite(num) || byNum.has(num)) continue;
    byNum.set(num, { number: num, name: "Chapter " + num, sourceUrl: m[1] });
  }
  const out = [...byNum.values()].sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada daftar bab terbaca di halaman Komikcast ini");
  return out;
}

async function getPages(chapter) {
  const host = new URL(chapter.sourceUrl).host;
  const candidates = [chapter.sourceUrl];
  if (host !== "bacakomik.my") candidates.push(chapter.sourceUrl.replace(host, "bacakomik.my"));
  const { body } = await fetchRobust(candidates, { headers: { Referer: "https://bacakomik.my/" } });
  const imgs = [];
  const seen = new Set();
  const push = (u) => {
    if (u && /\/media\//.test(u) && /\.(jpe?g|png|webp)(\?|#|$)/i.test(u) && !seen.has(u)) { seen.add(u); imgs.push(u); }
  };
  for (const m of body.matchAll(/<img[^>]*>/g)) {
    const tag = m[0];
    const ds = tag.match(/data-src="([^"]+)"/);
    const fb = tag.match(/this\.src='([^']+)'/);
    const sc = tag.match(/\ssrc="([^"]+)"/);
    push(ds && ds[1]); push(fb && fb[1]); push(sc && sc[1]);
  }
  if (!imgs.length) throw new Error("Tidak ada gambar halaman terbaca di bab Komikcast ini");
  return imgs;
}

module.exports = { getChapters, getPages, family: "komikcast-bacakomik" };
