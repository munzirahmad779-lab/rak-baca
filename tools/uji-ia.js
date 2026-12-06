// Uji ujung-ke-ujung jalur Internet Archive dari lingkungan GitHub Actions:
// unduh satu halaman nyata dari rilis GitHub, unggah ke item uji IA,
// tunggu berkasnya tercatat di metadata item, lalu ambil kembali lewat
// alamat simpul langsung dan bandingkan ukurannya.
// Tidak mencetak nilai kunci apa pun.
const ia = require("./ia");

const SUMBER = "https://github.com/munzirahmad779-lab/rak-baca/releases/download/archmage-transcending-through-regression-2-ch-001/004.jpg";
const IDENT = "rakbaca-uji";
const NAMA = "001-004.jpg";
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const r = await fetch(SUMBER);
  if (!r.ok) throw new Error("unduh sumber HTTP " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  console.log("sumber terunduh:", buf.length, "byte");

  await ia.unggahBerkas(IDENT, NAMA, buf, { pertama: true, judul: "Uji Rak Baca" });
  console.log("terunggah ke IA:", IDENT + "/" + NAMA);

  let tercatat = false;
  for (let i = 0; i < 16 && !tercatat; i++) {
    const daftar = await ia.daftarBerkas(IDENT);
    tercatat = daftar.includes(NAMA);
    console.log("cek metadata " + (i + 1) + ": berkas tercatat =", tercatat, "| isi item:", daftar.join(", ") || "(kosong)");
    if (!tercatat) await sleep(15000);
  }
  if (!tercatat) throw new Error("berkas tidak tercatat di metadata item sesudah 4 menit");

  const basis = await ia.ambilBasis(IDENT);
  console.log("basis simpul:", basis);
  const balik = await fetch(basis + NAMA);
  if (!balik.ok) throw new Error("ambil balik HTTP " + balik.status);
  const buf2 = Buffer.from(await balik.arrayBuffer());
  console.log("diambil balik:", buf2.length, "byte");
  if (buf2.length !== buf.length) throw new Error("ukuran tidak sama, unggah belum terbukti utuh");
  console.log("UJI IA LOLOS: berkas tercatat dan ukuran pulang pergi sama persis.");
})().catch((e) => { console.error("UJI IA GAGAL:", e.message); process.exit(1); });
