"use strict";
// Mesin panen Rak Baca: menarik bab dari sumber lewat adapter, menyimpan tiap
// halaman sebagai berkas rilis GitHub (satu rilis per bab), lalu memperbarui
// data/index.json. Berjalan di GitHub Actions atau di mesin lokal; naskah yang
// sama, dua pelari. Bab yang sudah ada di katalog dilewati; bab yang rilisnya
// sudah ada tetapi belum tercatat dibangun ulang dari daftar berkas rilisnya.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const AD = require("./adapters");
const { fetchRobust } = require("./adapters/fetcher");
const IA = require("./ia");

/* Mode penyimpanan: bawaan rilis GitHub. Bila env PENYIMPANAN=ia, halaman
   bab diunggah ke Internet Archive (satu item per judul) dan katalog
   mencatat alamat IA-nya; sampul tetap di rilis "covers" seperti biasa. */
const IA_MODE = process.env.PENYIMPANAN === "ia";

const REPO = process.env.RAK_REPO || "munzirahmad779-lab/rak-baca";
const ROOT = path.join(__dirname, "..");
const INDEX_PATH = path.join(ROOT, "data", "index.json");

function arg(name, def) {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}
function gh(args, capture) {
  const r = spawnSync("gh", args, { encoding: capture ? "utf8" : undefined, stdio: capture ? "pipe" : "inherit", maxBuffer: 64 * 1024 * 1024 });
  if (capture) return r;
  if (r.status !== 0) throw new Error("gh " + args.slice(0, 3).join(" ") + " gagal");
}
function releaseAssets(tag) {
  const r = gh(["api", "repos/" + REPO + "/releases/tags/" + encodeURIComponent(tag)], true);
  if (r.status !== 0) return null;
  try { return JSON.parse(r.stdout).assets.map(a => ({ name: a.name, size: a.size })); } catch { return null; }
}
function extOf(buf, url) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50) return "png";
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (buf.length > 3 && buf.toString("ascii", 0, 3) === "GIF") return "gif";
  const m = String(url).split("?")[0].match(/\.(jpe?g|png|webp|gif)$/i);
  return m ? m[1].toLowerCase().replace("jpeg", "jpg") : "jpg";
}
function tagFor(slug, number) {
  const s = String(number);
  const [ip, fp] = s.split(".");
  return slug + "-ch-" + ip.padStart(3, "0") + (fp ? "_" + fp : "");
}
/* Kode bab untuk nama berkas IA: 7 -> "007", 1.5 -> "001_5". */
function babKode(number) {
  const s = String(number);
  const [ip, fp] = s.split(".");
  return ip.padStart(3, "0") + (fp ? "_" + fp : "");
}
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
/* Buat rilis dengan ulang sabar: GitHub memberi 403 (batas sekunder) bila
   rilis dibuat terlalu rapat; jeda mundur menenangkan batas itu. */
function ghReleaseCreate(args) {
  const waits = [0, 30000, 60000, 120000, 240000];
  let lastErr = null;
  return (async () => {
    for (const w of waits) {
      if (w) { console.log("  jeda", w / 1000, "dtk sebelum coba lagi buat rilis"); await sleep(w); }
      try { gh(args); return; } catch (e) { lastErr = e; console.log("  buat rilis gagal:", e.message.slice(0, 120)); }
    }
    throw lastErr || new Error("buat rilis gagal");
  })();
}
/* Unduh satu halaman dengan ulang: sumber kadang menyajikan gambar
   penampung mungil sesaat; coba lagi sebelum menyerah. */
async function fetchPage(u, i) {
  let lastErr = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(8000);
    try {
      const { body } = await fetchRobust([u], { binary: true });
      if (!body || body.length < 800) throw new Error("Halaman " + (i + 1) + " terlalu kecil (" + (body ? body.length : 0) + " bita)");
      return body;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}
function loadIndex() {
  try { return JSON.parse(fs.readFileSync(INDEX_PATH, "utf8")); } catch { return { generatedAt: null, categories: [], titles: [] }; }
}
function saveIndex(idx) {
  idx.generatedAt = new Date().toISOString();
  fs.writeFileSync(INDEX_PATH, JSON.stringify(idx, null, 1));
}

// Judul dari sumber sering berawalan "Komik " (mis. "Komik Archmage ..."); buang awalan itu
// supaya nama di rak bersih. Dipakai di semua jalur judul masuk ke katalog.
function cleanTitle(s) { return String(s || "").replace(/^komik\s+/i, "").trim(); }

async function getDetailKomiku(title) {
  // Isi metadata dari halaman judul Komiku sebisanya; gagal berarti kosong.
  const out = { synopsis: "", coverUrl: "", title: "" };
  try {
    const { fetchRobust: fr } = require("./adapters/fetcher");
    const urls = [];
    try { const u = new URL(title.sourceUrl); for (const h of ["komiku.org", "komiku.online", "www.komiku.online", "komiku.in", "komiku.one"]) urls.push(title.sourceUrl.replace(u.host, h)); } catch {}
    const { body } = await fr([...new Set(urls)]);
    const og = (prop) => { const m = body.match(new RegExp('property="og:' + prop + '" content="([^"]+)"')) || body.match(new RegExp('content="([^"]+)" property="og:' + prop + '"')); return m ? m[1] : ""; };
    out.title = cleanTitle(og("title").replace(/\s*[|~-]\s*Komiku.*$/i, ""));
    out.coverUrl = og("image");
    const syn = body.match(/id="Sinopsis"[^>]*>([\s\S]*?)(?:id="Komentar|id="Daftar_Chapter|<footer)/);
    if (syn) out.synopsis = syn[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 1200);
  } catch { /* biarkan kosong */ }
  return out;
}

async function main() {
  const url = arg("url");
  const sourceId = arg("source", "ks-komiku");
  const slug = (arg("slug", "") || "").replace(/[^a-z0-9-]/gi, "-").toLowerCase();
  const limit = parseInt(arg("limit", "0"), 10) || 0;
  if (!url || !slug) { console.error("Wajib: --url <url judul> --slug <slug> [--source ks-komiku] [--limit N]"); process.exit(2); }
  const ad = AD[sourceId];
  if (!ad) { console.error("Adapter tidak dikenal: " + sourceId); process.exit(2); }

  let meta = {};
  const metaPath = path.join(__dirname, "meta", slug + ".json");
  if (fs.existsSync(metaPath)) meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));

  const idx = loadIndex();
  let t = idx.titles.find(x => x.slug === slug);
  if (!t) {
    t = { id: sourceId.replace("ks-", "") + "-" + slug, slug, title: cleanTitle(meta.title) || slug, altTitles: meta.altTitles || [], author: meta.author || "", synopsis: meta.synopsis || "", genres: meta.genres || [], status: meta.status || "unknown", sourceId, sourceName: meta.sourceName || sourceId, sourceUrl: url, sourceTotalChapters: meta.sourceTotalChapters || 0, cover: "", categoryIds: meta.categoryIds || [], chapters: [] };
    idx.titles.push(t);
  }
  for (const [i, name] of (meta.categoryNames || []).entries()) {
    const cid = (meta.categoryIds || [])[i] || "cat-" + name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    if (!idx.categories.some(c => c.id === cid)) idx.categories.push({ id: cid, name });
    if (!t.categoryIds.includes(cid)) t.categoryIds.push(cid);
  }
  if (sourceId === "ks-komiku" && (!t.synopsis || !t.cover)) {
    const d = await getDetailKomiku({ sourceUrl: url });
    if (!t.synopsis && d.synopsis) t.synopsis = d.synopsis;
    if (d.title && (!meta.title)) t.title = cleanTitle(d.title);
    if (d.coverUrl) meta._coverUrl = d.coverUrl;
  }

  // Sampul: unduh sekali, simpan di rilis "covers".
  if (!t.cover) {
    const coverSrcUrl = meta._coverUrl || "";
    if (coverSrcUrl) {
      try {
        const { body } = await fetchRobust([coverSrcUrl], { binary: true });
        const ext = extOf(body, coverSrcUrl);
        const name = "cover-" + slug + "." + ext;
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rak-cover-"));
        fs.writeFileSync(path.join(dir, name), body);
        const assets = releaseAssets("covers");
        if (!assets) gh(["release", "create", "covers", path.join(dir, name), "-R", REPO, "--title", "Sampul", "--notes", "Berkas sampul judul"]);
        else gh(["release", "upload", "covers", path.join(dir, name), "--clobber", "-R", REPO]);
        t.cover = "https://github.com/" + REPO + "/releases/download/covers/" + name;
        console.log("Sampul tersimpan:", name);
      } catch (e) { console.log("Sampul gagal (dilewati):", e.message); }
    }
  }

  const titleObj = { sourceUrl: url, kotatsuUrl: meta.kotatsuUrl || "" };
  const rows = await ad.getChapters(titleObj);
  t.sourceTotalChapters = Math.max(t.sourceTotalChapters || 0, rows.length);
  console.log("Daftar bab dari sumber:", rows.length, "| sudah tercatat:", t.chapters.length, "| batas:", limit || "semua");

  let added = 0, rebuilt = 0, downloaded = 0;
  const failed = [];
  const iaMetaTerkirim = new Set(); // identifier yang metadata itemnya sudah dikirim sesi ini
  for (const row of rows) {
    if (t.chapters.some(c => c.number === row.number)) continue;
    if (limit && added + rebuilt >= limit) break;
    const tag = tagFor(slug, row.number);
    const existing = IA_MODE ? null : releaseAssets(tag);
    if (existing && existing.length) {
      existing.sort((a, b) => a.name.localeCompare(b.name));
      t.chapters.push({ number: row.number, name: row.name, tag, pages: existing.map(a => a.name), bytes: existing.reduce((s, a) => s + a.size, 0) });
      rebuilt++;
      console.log("Bab", row.number, "dibangun dari rilis yang ada:", existing.length, "halaman");
      saveIndex(idx);
      continue;
    }
    try {
      const pageUrls = await ad.getPages(row);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rak-ch-"));
      const files = await pool(pageUrls, 4, async (u, i) => {
        const body = await fetchPage(u, i);
        const name = String(i + 1).padStart(3, "0") + "." + extOf(body, u);
        fs.writeFileSync(path.join(dir, name), body);
        return { name, size: body.length, path: path.join(dir, name) };
      });
      downloaded += files.length;
      if (IA_MODE) {
        const identifier = "rakbaca-" + slug;
        const kode = babKode(row.number);
        const pertamaItem = !iaMetaTerkirim.has(identifier);
        const namaIA = [];
        for (const [i, f] of files.entries()) {
          const nama = kode + "-" + String(i + 1).padStart(3, "0") + "." + f.name.split(".").pop();
          await IA.unggahBerkas(identifier, nama, fs.readFileSync(f.path), pertamaItem && i === 0 ? { pertama: true, judul: t.title } : {});
          namaIA.push(nama);
        }
        iaMetaTerkirim.add(identifier);
        t.chapters.push({ number: row.number, name: row.name, ia: identifier, pages: namaIA, bytes: files.reduce((s, f) => s + f.size, 0) });
        added++;
        console.log("Bab", row.number, "terunggah ke IA:", files.length, "halaman");
        if (!t.iaBase) { t.iaBase = await IA.ambilBasis(identifier); console.log("Basis IA judul ini:", t.iaBase); }
      } else {
        await ghReleaseCreate(["release", "create", tag, ...files.map(f => f.path), "-R", REPO, "--title", t.title + " — " + row.name, "--notes", "Dipanen " + new Date().toISOString().slice(0, 10) + " dari " + t.sourceName]);
        t.chapters.push({ number: row.number, name: row.name, tag, pages: files.map(f => f.name), bytes: files.reduce((s, f) => s + f.size, 0) });
        added++;
        console.log("Bab", row.number, "terpanen:", files.length, "halaman");
      }
      fs.rmSync(dir, { recursive: true, force: true });
      await sleep(20000); // jeda antar bab: hormati batas GitHub dan sumber
    } catch (e) {
      failed.push({ number: row.number, error: e.message });
      console.log("Bab", row.number, "GAGAL:", e.message);
    }
    saveIndex(idx);
  }
  t.chapters.sort((a, b) => a.number - b.number);
  saveIndex(idx);
  console.log("Ringkasan: +" + added + " bab baru, " + rebuilt + " dibangun ulang, " + downloaded + " halaman terunduh, " + failed.length + " gagal");
  if (failed.length) console.log("Gagal:", JSON.stringify(failed));
}

main().catch(e => { console.error("Panen berhenti:", e.message); process.exit(1); });
