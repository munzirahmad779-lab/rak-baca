"use strict";
// Penyimpanan Internet Archive lewat API S3-nya (s3.us.archive.org): tiap
// judul menjadi satu item IA, tiap halaman bab satu berkas di dalamnya.
// Kredensial dibaca dari env IA_ACCESS_KEY dan IA_SECRET_KEY (di GitHub
// Actions berasal dari repository secret); tidak pernah ditulis ke berkas.
const S3 = "https://s3.us.archive.org";
const UA = "RakBaca-Harvester/1.0 (panen pribadi; archive.org)";
const RETRY_DELAYS = [2000, 5000, 12000];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function kunci() {
  const access = process.env.IA_ACCESS_KEY || "";
  const secret = process.env.IA_SECRET_KEY || "";
  if (!access || !secret) throw new Error("Kunci Internet Archive belum terpasang: env IA_ACCESS_KEY dan IA_SECRET_KEY wajib diisi");
  return { access, secret };
}

function tipeDariNama(nama) {
  const ext = String(nama).split(".").pop().toLowerCase();
  return { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif" }[ext] || "application/octet-stream";
}

// Nilai header x-archive-meta-* harus ByteString; buang aksara di luar ASCII
// tercetak supaya judul beraksen tidak membuat unggahan ditolak mentah-mentah.
function bersihMeta(s) { return String(s || "").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim(); }

/* Unggah satu berkas ke item IA. opsi.pertama=true menyertakan metadata item
   (judul, mediatype, koleksi) yang hanya perlu dikirim pada unggahan pertama
   sebuah item. Ulang 3x dengan jeda bertingkat untuk galat 5xx dan jaringan. */
async function unggahBerkas(identifier, namaBerkas, buffer, opsi = {}) {
  const { access, secret } = kunci();
  const url = S3 + "/" + encodeURIComponent(identifier) + "/" + encodeURIComponent(namaBerkas);
  const headers = {
    "Authorization": "LOW " + access + ":" + secret,
    "x-amz-auto-make-bucket": "1",
    "x-archive-queue-derive": "0",
    "Content-Type": tipeDariNama(namaBerkas),
    "User-Agent": UA
  };
  if (opsi.pertama) {
    headers["x-archive-meta-title"] = bersihMeta(opsi.judul) || identifier;
    headers["x-archive-meta-mediatype"] = "image";
    headers["x-archive-meta-collection"] = "opensource";
  }
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt) await sleep(RETRY_DELAYS[attempt - 1]);
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 120000);
    try {
      const r = await fetch(url, { method: "PUT", signal: ctl.signal, headers, body: buffer });
      if (r.ok) return;
      const e = new Error("Unggah IA HTTP " + r.status + " untuk " + namaBerkas);
      e.status = r.status;
      throw e;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500) throw e; // 4xx: kunci/nama salah, ulang tidak menolong
    } finally { clearTimeout(to); }
  }
  throw lastErr || new Error("Unggah IA gagal untuk " + namaBerkas);
}

/* Alamat basis berkas sebuah item dari API metadata: simpul peladen langsung
   (https://<server><dir>/) jauh lebih cepat daripada lompatan unduhan.
   Bila metadata belum terbaca, pakai alamat unduhan baku sebagai cadangan. */
async function ambilBasis(identifier) {
  const cadangan = "https://archive.org/download/" + identifier + "/";
  try {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 30000);
    try {
      const r = await fetch("https://archive.org/metadata/" + encodeURIComponent(identifier), { signal: ctl.signal, headers: { "User-Agent": UA } });
      if (!r.ok) return cadangan;
      const j = await r.json();
      if (j && j.server && j.dir) return "https://" + j.server + j.dir + "/";
      return cadangan;
    } finally { clearTimeout(to); }
  } catch { return cadangan; }
}

module.exports = { unggahBerkas, ambilBasis };
