"use strict";
// Penyimpanan Internet Archive lewat API S3-nya (s3.us.archive.org): tiap
// judul menjadi satu item IA, tiap halaman bab satu berkas di dalamnya.
// Kredensial dibaca dari env IA_ACCESS_KEY dan IA_SECRET_KEY (di GitHub
// Actions berasal dari repository secret); tidak pernah ditulis ke berkas.
//
// Catatan lapangan 6 Des 2026: unggahan pertama sempat "sukses" tetapi
// berkasnya tidak pernah masuk item dan metadata item tetap bawaan. Dugaan
// kuatnya: titik akhir S3 mengalihkan PUT ke simpul peladen item dan klien
// fetch bawaan tidak mengirim ulang isi berkas pada pengalihan itu. Karena
// itu semua PUT di sini memakai redirect manual: pengalihan 3xx diikuti
// dengan MENGIRIM ULANG method, header, dan isi yang sama ke alamat tujuan.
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

/* PUT yang mengikuti pengalihan secara manual dengan mengirim ulang isi.
   Mengembalikan {status, url} tanggapan akhir; melempar pada jaringan gagal. */
async function putManual(url, headers, buffer) {
  let target = url;
  for (let hop = 0; hop < 5; hop++) {
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 120000);
    try {
      const r = await fetch(target, { method: "PUT", signal: ctl.signal, headers, body: buffer, redirect: "manual" });
      if (r.status >= 300 && r.status < 400) {
        const loc = r.headers.get("location");
        if (!loc) return { status: r.status, url: target };
        target = new URL(loc, target).toString();
        continue;
      }
      return { status: r.status, url: target };
    } finally { clearTimeout(to); }
  }
  throw new Error("Pengalihan IA berputar terlalu jauh untuk " + url);
}

async function putUlang(url, headers, buffer, label) {
  let lastErr = null;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    if (attempt) await sleep(RETRY_DELAYS[attempt - 1]);
    try {
      const { status } = await putManual(url, headers, buffer);
      if (status >= 200 && status < 300) return status;
      const e = new Error("IA HTTP " + status + " untuk " + label);
      e.status = status;
      throw e;
    } catch (e) {
      lastErr = e;
      if (e.status && e.status < 500) throw e; // 4xx: kunci/nama salah, ulang tidak menolong
    }
  }
  throw lastErr || new Error("IA gagal untuk " + label);
}

/* Buat item (bucket) lebih dulu dengan metadatanya, sebelum berkas pertama.
   PUT ke akar bucket dengan auto-make-bucket; item yang sudah ada dibiarkan. */
async function pastikanItem(identifier, judul) {
  const { access, secret } = kunci();
  const headers = {
    "Authorization": "LOW " + access + ":" + secret,
    "x-amz-auto-make-bucket": "1",
    "x-archive-queue-derive": "0",
    "x-archive-meta-title": bersihMeta(judul) || identifier,
    "x-archive-meta-mediatype": "image",
    "User-Agent": UA
  };
  try {
    await putUlang(S3 + "/" + encodeURIComponent(identifier), headers, undefined, "buat item " + identifier);
  } catch (e) {
    // 409 = item sudah ada (dibuat unggahan sebelumnya); itu keadaan yang
    // memang diinginkan, bukan galat. Kepemilikan keliru akan ketahuan
    // sebagai 403 pada unggahan berkas sesudahnya.
    if (!e.status || e.status !== 409) throw e;
  }
}

/* Unggah satu berkas ke item IA. opsi.pertama=true membuat itemnya dulu
   (dengan metadata dari opsi.judul) sebelum berkas ini naik. */
async function unggahBerkas(identifier, namaBerkas, buffer, opsi = {}) {
  const { access, secret } = kunci();
  if (opsi.pertama) await pastikanItem(identifier, opsi.judul);
  const headers = {
    "Authorization": "LOW " + access + ":" + secret,
    "x-amz-auto-make-bucket": "1",
    "x-archive-queue-derive": "0",
    "Content-Type": tipeDariNama(namaBerkas),
    "User-Agent": UA
  };
  const url = S3 + "/" + encodeURIComponent(identifier) + "/" + encodeURIComponent(namaBerkas);
  await putUlang(url, headers, buffer, namaBerkas);
}

/* Daftar nama berkas yang sudah tercatat di metadata item (untuk verifikasi). */
async function daftarBerkas(identifier) {
  try {
    const r = await fetch("https://archive.org/metadata/" + encodeURIComponent(identifier), { headers: { "User-Agent": UA } });
    if (!r.ok) return [];
    const j = await r.json();
    return (j.files || []).map(f => f.name);
  } catch { return []; }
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

module.exports = { unggahBerkas, pastikanItem, daftarBerkas, ambilBasis };
