"use strict";
/* Pengemudi antrean panen otomatis Rak Baca.
   Membaca data/antrean.json, mengerjakan judul berstatus "menunggu" satu per
   satu lewat tools/harvest.js (proses anak), dalam anggaran waktu terbatas,
   lalu memperbarui status tiap judul. Judul yang gagal total dan punya
   kembaran di sumber lain (alternativeIds pada katalog) akan digantikan
   kembarannya ke antrean secara otomatis. Berjalan di GitHub Actions pada
   jadwal; user tidak perlu menekan apa pun. */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const QUEUE_PATH = path.join(ROOT, "data", "antrean.json");
const INDEX_PATH = path.join(ROOT, "data", "index.json");
const BUDGET_MS = parseInt(process.env.ANTREAN_BUDGET_MS || "0", 10) || 4.2 * 3600 * 1000;
const MAX_ATTEMPTS = 3;
/* Belahan pekerja: beberapa jalan antrean boleh berjalan bersamaan; tiap
   pekerja hanya mengerjakan judul yang hash slug-nya jatuh ke belahannya. */
const SHARD = parseInt(process.env.ANTREAN_SHARD || "0", 10) || 0;
const SHARDS = parseInt(process.env.ANTREAN_SHARDS || "1", 10) || 1;
function shardOf(slug) {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h % SHARDS;
}

function loadJson(p, def) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return def; } }
function saveQueue(q) { fs.writeFileSync(QUEUE_PATH, JSON.stringify(q, null, 1)); }
function chapterCount(slug) {
  const idx = loadJson(INDEX_PATH, { titles: [] });
  const t = idx.titles.find(x => x.slug === slug);
  return t ? t.chapters.length : 0;
}

/* Simpan kemajuan ke GitHub sesudah TIAP judul, supaya batas waktu jalan
   tidak lagi menghapus hasil satu putaran penuh. Kegagalan simpan tidak
   menghentikan antrean. */
function commitProgress(note) {
  const opts = { cwd: ROOT, encoding: "utf8", timeout: 180000 };
  try {
    spawnSync("git", ["config", "user.name", "rak-baca-bot"], opts);
    spawnSync("git", ["config", "user.email", "actions@users.noreply.github.com"], opts);
    spawnSync("git", ["config", "merge.rakjson.driver", "node tools/merge-json.js %O %A %B"], opts);
    spawnSync("git", ["add", "data/index.json", "data/antrean.json"], opts);
    const st = spawnSync("git", ["diff", "--cached", "--quiet"], opts);
    if (st.status === 0) return;
    spawnSync("git", ["commit", "-m", "Panen otomatis: " + note], opts);
    for (let i = 0; i < 5; i++) {
      const pull = spawnSync("git", ["pull", "--rebase", "origin", "main"], opts);
      const push = spawnSync("git", ["push"], opts);
      if (pull.status === 0 && push.status === 0) break;
    }
    console.log("Kemajuan tersimpan ke GitHub:", note);
  } catch (err) {
    console.log("Simpan kemajuan gagal (dilanjutkan):", err.message);
  }
}

async function main() {
  const q = loadJson(QUEUE_PATH, { entries: [] });
  const start = Date.now();
  let worked = 0;
  for (const e of q.entries) {
    if (e.status !== "menunggu") continue;
    if (SHARDS > 1 && shardOf(e.slug) !== SHARD) continue;
    if (Date.now() - start > BUDGET_MS) { console.log("Anggaran waktu habis; berhenti dengan rapi."); break; }
    const before = chapterCount(e.slug);
    console.log("== Antrean:", e.slug, "| sumber:", e.source, "| bab awal:", before, "| percobaan ke", (e.attempts || 0) + 1);
    e.status = "proses"; saveQueue(q);
    const r = spawnSync("node", [path.join(__dirname, "harvest.js"), "--url", e.url, "--source", e.source, "--slug", e.slug, "--limit", "0"],
      { stdio: "inherit", timeout: 330 * 60 * 1000 });
    const after = chapterCount(e.slug);
    e.attempts = (e.attempts || 0) + 1;
    e.lastRunAt = new Date().toISOString();
    if (after > before) {
      e.status = "selesai"; e.finishedAt = e.lastRunAt; e.lastError = "";
      console.log("== Selesai:", e.slug, "| bab kini:", after);
    } else {
      e.lastError = "tidak ada bab baru yang tersimpan (sumber galat atau semua bab gagal)";
      if (e.attempts >= MAX_ATTEMPTS) {
        e.status = "galat";
        enqueueFallback(q, e);
      } else {
        e.status = "menunggu";
      }
      console.log("== Belum berhasil:", e.slug, "| status:", e.status);
    }
    saveQueue(q);
    commitProgress(e.slug + " (" + after + " bab)");
    worked++;
  }
  console.log("Ringkasan antrean: dikerjakan", worked, "judul | menunggu:", q.entries.filter(x => x.status === "menunggu").length,
    "| selesai:", q.entries.filter(x => x.status === "selesai").length, "| galat:", q.entries.filter(x => x.status === "galat").length);
}

function enqueueFallback(q, failed) {
  const idx = loadJson(INDEX_PATH, { titles: [] });
  const t = idx.titles.find(x => x.slug === failed.slug);
  if (!t || !Array.isArray(t.alternativeIds)) return;
  const WORKING = { "Komiku": "ks-komiku", "Shinigami": "ks-shinigami" };
  for (const altId of t.alternativeIds) {
    const twin = idx.titles.find(x => x.id === altId);
    if (!twin) continue;
    const src = WORKING[twin.sourceName];
    if (!src || !twin.sourceUrl) continue;
    if (q.entries.some(x => x.slug === twin.slug)) continue;
    q.entries.push({
      slug: twin.slug, url: twin.sourceUrl, source: src,
      status: "menunggu", attempts: 0, lastError: "",
      addedAt: new Date().toISOString(), note: "pengganti otomatis dari " + failed.slug + " (" + (t.sourceName || "?") + " galat)"
    });
    console.log("== Pengganti masuk antrean:", twin.slug, "dari sumber", twin.sourceName);
  }
}

main().catch(e => { console.error("Antrean berhenti:", e.message); process.exit(1); });
