"use strict";
// Adapter MangaDex: memakai API publik resmi (dokumentasi: docs.mangadex.org,
// basis https://api.mangadex.org). Tanpa kunci untuk konten publik.
//   daftar bab : GET /manga/<uuid>/feed?translatedLanguage[]=id,en
//                &order[chapter]=asc&limit=500&offset=<n>  (berhalaman)
//   isi bab    : GET /at-home/server/<id-bab> -> { baseUrl, chapter.hash,
//                chapter.data[] } lalu halaman = baseUrl + "/data/" + hash
//                + "/" + nama berkas.
// KEADAAN UJI (Des 2026, VM ini): api.mangadex.org menjawab 403 bahkan untuk
// /ping, dan domain utama melempar ke /edge/challenge. Pemblokiran ada di
// lapis jaringan (tantangan bot untuk alamat IP pusat data), bukan di kode:
// adapter ditulis persis mengikuti dokumentasi resmi dan belum teruji hidup
// dari VM ini. Di jaringan yang tidak ditantang, alurnya standar MangaDex.
const { fetchRobust } = require("./fetcher");
const API = "https://api.mangadex.org";
const HEADERS = { Referer: "https://mangadex.org/", Origin: "https://mangadex.org" };

function mangaUuid(title) {
  const m = (title.sourceUrl || title.kotatsuUrl || "").match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
}

async function getChapters(title) {
  const uuid = mangaUuid(title);
  if (!uuid) throw new Error("UUID judul MangaDex tidak ditemukan di data backup");
  const byNum = new Map(); // nomor -> baris; bahasa id didahulukan, lalu en
  let offset = 0;
  const limit = 500;
  for (;;) {
    const qs = "translatedLanguage[]=id&translatedLanguage[]=en&order[chapter]=asc&order[volume]=asc&limit=" + limit + "&offset=" + offset + "&includes[]=";
    const { body } = await fetchRobust(`${API}/manga/${uuid}/feed?${qs}`, { headers: HEADERS });
    const j = JSON.parse(body);
    const rows = Array.isArray(j.data) ? j.data : [];
    for (const r of rows) {
      const a = r.attributes || {};
      if (a.chapter == null || a.pages === 0) continue;
      const num = parseFloat(a.chapter);
      if (!Number.isFinite(num)) continue;
      const lang = a.translatedLanguage || "";
      const prev = byNum.get(num);
      if (prev && !(prev._lang !== "id" && lang === "id")) continue;
      byNum.set(num, {
        number: num,
        name: "Chapter " + a.chapter + (a.title ? " - " + a.title : ""),
        sourceUrl: r.id,
        remoteId: r.id,
        _lang: lang,
      });
    }
    offset += rows.length;
    if (!rows.length || offset >= (j.total || 0)) break;
  }
  const out = [...byNum.values()].map(({ _lang, ...r }) => r).sort((a, b) => a.number - b.number);
  if (!out.length) throw new Error("Tidak ada bab berbahasa id/en terbaca dari umpan MangaDex");
  return out;
}

async function getPages(chapter) {
  const id = chapter.remoteId || chapter.sourceUrl;
  const { body } = await fetchRobust(`${API}/at-home/server/${id}`, { headers: HEADERS });
  const j = JSON.parse(body);
  const ch = j.chapter || {};
  if (!j.baseUrl || !ch.hash || !Array.isArray(ch.data) || !ch.data.length) {
    throw new Error("Balasan at-home MangaDex tidak berisi daftar halaman");
  }
  return ch.data.map(f => `${j.baseUrl}/data/${ch.hash}/${f}`);
}

module.exports = { getChapters, getPages, family: "mangadex-api" };
