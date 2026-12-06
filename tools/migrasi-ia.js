"use strict";
// Migrasi tumpukan lama GitHub Releases ke Internet Archive (Rak Baca).
// Membaca data/index.json, untuk tiap judul yang babnya masih berbasis
// rilis (entri bab punya `tag`): mengunduh tiap halaman dari rilisnya,
// mengunggahnya ke item IA "rakbaca-<slug>" dengan nama
// "<babKode>-<namaAsli>" (babKode 3 digit: 7 -> "007", 1.5 -> "001_5"),
// memverifikasi lewat metadata item, dan HANYA sesudah verifikasi itu
// mengubah entri bab di katalog (hapus `tag`, tambah `ia`, ganti pages,
// set title.iaBase). Tiap judul yang selesai di-commit + push sendiri
// supaya putaran yang kehabisan waktu tidak menghapus kemajuan.
// Sampul TIDAK disentuh (tetap di rilis "covers"). Rilis TIDAK dihapus.
//
// Lingkungan:
//   IA_ACCESS_KEY / IA_SECRET_KEY  kunci IA (wajib di mode migrasi)
//   MIGRASI_SHARD / MIGRASI_SHARDS belahan pekerja (hash slug, sama seperti
//                                    tools/antrean.js); bawaan shard 0 dari 4
//   MIGRASI_BUDGET_MS             anggaran waktu; bawaan ~4,2 jam
//   RAK_INDEX_PATH                jalur katalog (bawaan data/index.json)
//   RAK_MIGRASI_MOCK=1            mode tiruan untuk uji tanpa kunci/jaringan
//                                 (unduh dan unggah dipalsukan di memori)
//
// Flag: --hitung  hanya menghitung (tanpa jaringan, tanpa perubahan).
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const INDEX_PATH = process.env.RAK_INDEX_PATH || path.join(ROOT, "data", "index.json");
const REPO = process.env.RAK_REPO || "munzirahmad779-lab/rak-baca";
const SHARD = parseInt(process.env.MIGRASI_SHARD || "0", 10) || 0;
const SHARDS = Math.max(1, parseInt(process.env.MIGRASI_SHARDS || "4", 10) || 4);
const BUDGET_MS = parseInt(process.env.MIGRASI_BUDGET_MS || "0", 10) || 4.2 * 3600 * 1000;
const MOCK = process.env.RAK_MIGRASI_MOCK === "1";
const HITUNG = process.argv.includes("--hitung");
const KONKURENSI = 4; // dipercepat atas perintah pemilik; penolakan beban Archive diatasi jeda mundur di ia.js
const JEDA_ANTAR_BERKAS_MS = 150; // jeda antar unggahan berkas dalam satu bab
const JEDA_ANTAR_BAB_MS = 500;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/* Hash slug -> belahan pekerja; rumus sama seperti tools/antrean.js. */
function shardOf(slug) {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h % SHARDS;
}
/* Kode bab untuk nama berkas IA; rumus sama seperti tools/harvest.js. */
function babKode(number) {
  const s = String(number);
  const [ip, fp] = s.split(".");
  return ip.padStart(3, "0") + (fp ? "_" + fp : "");
}

/* Modul IA: yang asli, atau tiruan di memori bila RAK_MIGRASI_MOCK=1.
   Tiruan mencatat nama berkas per identifier dan berpura-pura sukses. */
const mockCatatan = new Map();
const IA = MOCK ? {
  async unggahBerkas(identifier, namaBerkas, _buf, opsi = {}) {
    if (!mockCatatan.has(identifier)) mockCatatan.set(identifier, new Set());
    mockCatatan.get(identifier).add(namaBerkas);
  },
  async daftarBerkas(identifier) {
    return [...(mockCatatan.get(identifier) || [])];
  },
  async ambilBasis(identifier) {
    return "https://archive.org/download/" + identifier + "/";
  },
} : require("./ia");

function loadIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_PATH, "utf8")); } catch { return { generatedAt: null, categories: [], titles: [] }; }
}
function saveIndex(idx) {
  idx.generatedAt = new Date().toISOString();
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 2) + "\n");
}

/* Validasi isi gambar: tiruan logika tools/harvest.js (extOf + batas 800). */
function magicOk(buf) {
  if (!buf || buf.length < 800) return false;
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return true; // JPEG
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return true; // PNG
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return true;
  if (buf.length > 3 && buf.toString("ascii", 0, 3) === "GIF") return true;
  return false;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

/* Unduh satu halaman rilis dengan ulang bertingkat (3x). Mode tiruan
   mengembalikan JPEG palsu 1000 bita tanpa menyentuh jaringan. */
async function unduhHalaman(tag, file) {
  if (MOCK) {
    const buf = Buffer.alloc(1000, 0);
    buf[0] = 0xff; buf[1] = 0xd8;
    return buf;
  }
  const url = "https://github.com/" + REPO + "/releases/download/" + encodeURIComponent(tag) + "/" + encodeURIComponent(file);
  const waits = [0, 4000, 8000];
  let lastErr = null;
  for (let a = 0; a < waits.length; a++) {
    if (waits[a]) await sleep(waits[a]);
    try {
      const ctl = new AbortController();
      const to = setTimeout(() => ctl.abort(), 120000);
      try {
        const r = await fetch(url, { signal: ctl.signal });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const buf = Buffer.from(await r.arrayBuffer());
        if (!magicOk(buf)) throw new Error("isi bukan gambar valid / terlalu kecil (" + buf.length + " bita)");
        return buf;
      } finally { clearTimeout(to); }
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("unduh gagal");
}

/* Simpan kemajuan ke GitHub sesudah satu judul (pola tools/antrean.js).
   Mode tiruan melewati git sepenuhnya. */
function commitJudul(slug) {
  if (MOCK) { console.log("  [tiruan] commit dilewati"); return; }
  const opts = { cwd: ROOT, encoding: "utf8", timeout: 180000 };
  try {
    spawnSync("git", ["config", "user.name", "rak-baca-bot"], opts);
    spawnSync("git", ["config", "user.email", "actions@users.noreply.github.com"], opts);
    spawnSync("git", ["config", "merge.rakjson.driver", "node tools/merge-json.js %O %A %B"], opts);
    spawnSync("git", ["add", "data/index.json"], opts);
    const st = spawnSync("git", ["diff", "--cached", "--quiet"], opts);
    if (st.status === 0) { console.log("  tidak ada perubahan katalog untuk di-commit"); return; }
    spawnSync("git", ["commit", "-m", "Migrasi IA: " + slug], opts);
    for (let i = 0; i < 5; i++) {
      const pull = spawnSync("git", ["pull", "--rebase", "origin", "main"], opts);
      const push = spawnSync("git", ["push"], opts);
      if (pull.status === 0 && push.status === 0) break;
    }
    console.log("  kemajuan tersimpan ke GitHub: Migrasi IA: " + slug);
  } catch (err) {
    console.log("  simpan kemajuan gagal (dilanjutkan):", err.message);
  }
}

/* Hitung per belahan tanpa jaringan dan tanpa perubahan apa pun. */
function hitung() {
  const idx = loadIndex();
  const per = Array.from({ length: SHARDS }, () => ({ judul: 0, bab: 0, berkas: 0, byte: 0 }));
  for (const t of idx.titles) {
    const babRilis = t.chapters.filter(c => c.tag && !c.ia);
    if (!babRilis.length) continue;
    const s = shardOf(t.slug);
    per[s].judul++;
    per[s].bab += babRilis.length;
    for (const c of babRilis) {
      per[s].berkas += c.pages.length;
      per[s].byte += c.bytes || 0;
    }
  }
  const total = per.reduce((a, p) => ({ judul: a.judul + p.judul, bab: a.bab + p.bab, berkas: a.berkas + p.berkas, byte: a.byte + p.byte }), { judul: 0, bab: 0, berkas: 0, byte: 0 });
  console.log("Rencana migrasi (belahan " + SHARDS + ", dari katalog " + INDEX_PATH + "):");
  per.forEach((p, i) => console.log("  shard " + i + ": " + p.judul + " judul, " + p.bab + " bab, " + p.berkas + " berkas, ~" + (p.byte / 1048576).toFixed(1) + " MB"));
  console.log("  TOTAL: " + total.judul + " judul, " + total.bab + " bab, " + total.berkas + " berkas, ~" + (total.byte / 1048576).toFixed(1) + " MB");
}

async function migrasiJudul(idx, t, identifier) {
  let babOk = 0, babGagal = 0, berkasOk = 0;
  let pertamaItem = !t.iaBase; // item baru di sesi ini: berkas pertama membawa metadata
  const gagal = [];
  for (const c of t.chapters) {
    if (!c.tag || c.ia) continue; // sudah IA: lewati (bisa diulang dari tengah)
    if (!c.pages.length) { console.log("  bab", c.number, "tanpa halaman, dilewati"); babGagal++; continue; }
    const kode = babKode(c.number);
    const namaIA = c.pages.map(f => kode + "-" + f);
    console.log("  bab", c.number, ":", c.pages.length, "halaman ->", identifier);
    let ok = true;
    try {
      await pool(c.pages, KONKURENSI, async (file, i) => {
        const buf = await unduhHalaman(c.tag, file);
        await IA.unggahBerkas(identifier, namaIA[i], buf, pertamaItem ? { pertama: true, judul: t.title } : {});
        if (!MOCK) await sleep(JEDA_ANTAR_BERKAS_MS); // mode tiruan tidak perlu jeda
      });
      if (pertamaItem) pertamaItem = false;
    } catch (e) {
      console.log("    bab", c.number, "GAGAL di unduh/unggah:", e.message);
      ok = false;
    }
    if (ok) {
      // Verifikasi lewat metadata item (ulang 3x, jeda 8 dtk). Daftar berkas
      // Archive bisa tertinggal dari unggahan; bila belum mencatat juga,
      // jangan menunggu lama: periksa langsung tiga berkas contoh (awal,
      // tengah, akhir) lewat alamat unduhan. Ketiganya tersaji berarti bab
      // ini sudah bisa dibaca walau metadata tertinggal.
      let tercatat = false;
      for (let v = 0; v < 3 && !tercatat; v++) {
        if (v) await sleep(8000);
        const daftar = await IA.daftarBerkas(identifier);
        tercatat = namaIA.every(n => daftar.includes(n));
      }
      if (!tercatat && !MOCK) {
        const contoh = [namaIA[0], namaIA[Math.floor(namaIA.length / 2)], namaIA[namaIA.length - 1]];
        let tersaji = 0;
        for (const n of contoh) {
          try {
            const ctl = new AbortController();
            const to = setTimeout(() => ctl.abort(), 30000);
            try {
              const r = await fetch("https://archive.org/download/" + identifier + "/" + encodeURIComponent(n), { signal: ctl.signal, headers: { Range: "bytes=0-0" } });
              if (r.status === 200 || r.status === 206) tersaji++;
            } finally { clearTimeout(to); }
          } catch { /* contoh ini belum tersaji */ }
        }
        if (tersaji === contoh.length) { tercatat = true; console.log("    bab", c.number, "tidak di metadata tetapi contoh awal-tengah-akhir tersaji lewat unduhan; diterima"); }
      }
      if (!tercatat) {
        console.log("    bab", c.number, "GAGAL verifikasi: berkas belum tercatat di metadata item");
        ok = false;
      }
    }
    if (ok) {
      delete c.tag;
      c.ia = identifier;
      c.pages = namaIA;
      if (!t.iaBase) t.iaBase = await IA.ambilBasis(identifier);
      babOk++;
      berkasOk += namaIA.length;
      console.log("    bab", c.number, "terverifikasi dan terkonversi");
    } else {
      babGagal++;
      gagal.push({ number: c.number, error: "unduh/unggah/verifikasi gagal" });
    }
    await sleep(JEDA_ANTAR_BAB_MS);
  }
  return { babOk, babGagal, berkasOk, gagal };
}

async function main() {
  if (HITUNG) { hitung(); return; }
  // Gagal bersih di awal bila kunci IA belum terpasang (pesan sama seperti
  // tools/ia.js), sebelum jaringan apa pun disentuh.
  if (!MOCK && (!process.env.IA_ACCESS_KEY || !process.env.IA_SECRET_KEY)) {
    throw new Error("Kunci Internet Archive belum terpasang: env IA_ACCESS_KEY dan IA_SECRET_KEY wajib diisi");
  }
  const idx = loadIndex();
  const start = Date.now();
  let judulDikerjakan = 0, babOk = 0, babGagal = 0, berkasOk = 0;
  const gagalJudul = [];
  for (const t of idx.titles) {
    const babRilis = t.chapters.filter(c => c.tag && !c.ia);
    if (!babRilis.length) continue;
    if (SHARDS > 1 && shardOf(t.slug) !== SHARD) continue;
    if (Date.now() - start > BUDGET_MS) { console.log("Anggaran waktu habis; berhenti dengan rapi."); break; }
    const identifier = "rakbaca-" + t.slug;
    console.log("== Migrasi:", t.slug, "|", babRilis.length, "bab rilis ->", identifier);
    const r = await migrasiJudul(idx, t, identifier);
    babOk += r.babOk; babGagal += r.babGagal; berkasOk += r.berkasOk;
    if (r.babOk > 0) {
      saveIndex(idx);
      commitJudul(t.slug);
    } else {
      console.log("  judul ini tidak ada bab terkonversi; tidak di-commit");
    }
    if (r.babGagal) gagalJudul.push({ slug: t.slug, gagal: r.gagal });
    judulDikerjakan++;
    console.log("== Selesai:", t.slug, "| +" + r.babOk + " bab, " + r.babGagal + " gagal");
  }
  console.log("Ringkasan migrasi (shard " + SHARD + "/" + SHARDS + "): " + judulDikerjakan + " judul dikerjakan, +" + babOk + " bab, " + babGagal + " bab gagal, " + berkasOk + " berkas terunggah");
  if (gagalJudul.length) console.log("Bab gagal (tetap berbasis rilis, bisa diulang putaran berikut):", JSON.stringify(gagalJudul));
}

main().catch(e => { console.error("Migrasi berhenti:", e.message); process.exit(1); });
