"use strict";
/**
 * Kontrak adapter sumber (pola Kotatsu, ditulis ulang untuk web ini, bukan salinan GPL).
 * Setiap adapter online wajib menyediakan fungsi yang sama:
 *   search(query)            -> [{sourceTitleId, title, coverUrl, url}]
 *   getDetails(sourceTitleId)-> {title, altTitles, author, synopsis, genres, status, chapters:[{sourceChapterId, number, name, url}]}
 *   getPages(sourceChapterId)-> [{url, referer?}]   daftar URL halaman, urut
 * Mesin panen yang mengunduh getPages ke penyimpanan sendiri; adapter tidak menyimpan apa pun.
 * Adapter juga menyatakan: id, name, family, domains[] (utama + cermin), needsLogin, cloudflareShield.
 */
class BaseAdapter {
  constructor(cfg) { Object.assign(this, cfg); this.health = { status: "unknown", lastOk: null, lastFail: null, note: "" }; }
  async search() { throw new Error("belum diterapkan"); }
  async getDetails() { throw new Error("belum diterapkan"); }
  async getPages() { throw new Error("belum diterapkan"); }
}
module.exports = { BaseAdapter };
