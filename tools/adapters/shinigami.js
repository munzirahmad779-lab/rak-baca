"use strict";
// Adapter Shinigami: memakai API yang sama dengan aplikasi resmi mereka
// (api.shngm.io/v1), bukan menggaruk web depan yang memasang Cloudflare.
// Pola endpoint mengikuti perilaku klien Shinigami yang teramati:
//   detail judul : GET /manga/detail/<uuid>
//   daftar bab   : GET /chapter/<uuid>/list?page=1&page_size=9999&sort_by=chapter_number&sort_order=asc
//   isi bab      : GET /chapter/detail/<chapter_id> -> data.chapter.path + data.chapter.data[] di CDN storage.shngm.id
const { fetchRobust } = require("./fetcher");
const API = "https://api.shngm.io/v1";
const CDN = "https://storage.shngm.id";
const HEADERS = { Referer: "https://id.shinigami.asia/", "sec-fetch-dest": "empty" };

function mangaUuid(title) {
  const m = (title.kotatsuUrl || title.sourceUrl || "").match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
  return m ? m[1] : null;
}

async function getChapters(title) {
  const uuid = mangaUuid(title);
  if (!uuid) throw new Error("ID judul Shinigami tidak ditemukan di data backup");
  const { body } = await fetchRobust(`${API}/chapter/${uuid}/list?page=1&page_size=9999&sort_by=chapter_number&sort_order=asc`, { headers: HEADERS });
  const j = JSON.parse(body);
  const rows = Array.isArray(j.data) ? j.data : (j.data && j.data.data) || [];
  return rows.map(r => ({
    number: Number(r.chapter_number) || 0,
    name: "Chapter " + (r.chapter_number ?? "?") + (r.chapter_title ? " - " + r.chapter_title : ""),
    sourceUrl: "chapter/detail/" + r.chapter_id,
    remoteId: r.chapter_id,
  })).sort((a, b) => a.number - b.number);
}

async function getPages(chapter) {
  const { body } = await fetchRobust(`${API}/${chapter.sourceUrl}`, { headers: HEADERS });
  const j = JSON.parse(body);
  const ch = j.data && j.data.chapter;
  if (!ch || !Array.isArray(ch.data)) throw new Error("Balasan bab Shinigami tidak berisi daftar halaman");
  return ch.data.map(f => CDN + ch.path + f);
}

module.exports = { getChapters, getPages, family: "shinigami-api" };
