"use strict";
// Mesin sapu Rak Baca: membaca daftar tag rilis dari isi isu GitHub berjudul
// SAPU (dikirim dari tombol di tab Panen webnya), menghapus rilis bab itu,
// dan mengeluarkan babnya dari data/index.json. Hanya berjalan dari alur
// Sapu yang memeriksa penulis isu adalah pemilik repo.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const REPO = process.env.RAK_REPO || "munzirahmad779-lab/rak-baca";
const INDEX_PATH = path.join(__dirname, "..", "data", "index.json");

function gh(args) { return spawnSync("gh", args, { encoding: "utf8" }); }

const body = process.env.ISSUE_BODY || "";
const m = body.match(/TAGS:\s*([a-zA-Z0-9\-_,\s]+)/);
const tags = m ? m[1].split(",").map(s => s.trim()).filter(Boolean) : [];

const idx = JSON.parse(fs.readFileSync(INDEX_PATH, "utf8"));
const hasil = [];
for (const tag of tags) {
  const view = gh(["release", "view", tag, "--repo", REPO]);
  let delNote;
  if (view.status !== 0) {
    delNote = "rilis sudah tidak ada";
  } else {
    const del = gh(["release", "delete", tag, "--repo", REPO, "--cleanup-tag", "--yes"]);
    if (del.status !== 0) {
      hasil.push(tag + ": GAGAL dihapus (" + (del.stderr || "").trim().slice(0, 100) + "); bab dipertahankan di katalog");
      continue;
    }
    delNote = "rilis terhapus";
  }
  let removed = 0;
  for (const t of idx.titles) {
    const before = t.chapters.length;
    t.chapters = t.chapters.filter(c => c.tag !== tag);
    removed += before - t.chapters.length;
  }
  hasil.push(tag + ": " + delNote + ", " + removed + " bab keluar dari katalog");
}
idx.generatedAt = new Date().toISOString();
fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 1));
const ringkasan = hasil.length ? hasil.join("\n") : "Tidak ada tag terbaca dari isi isu.";
fs.writeFileSync(path.join(__dirname, "..", "sapu-hasil.txt"), ringkasan);
console.log(ringkasan);
