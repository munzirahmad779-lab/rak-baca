// Uji ujung-ke-ujung jalur Internet Archive dari lingkungan GitHub Actions:
// unduh satu halaman nyata dari rilis GitHub, unggah ke item uji IA,
// lalu ambil kembali lewat alamat simpul langsung dan bandingkan ukurannya.
// Tidak mencetak nilai kunci apa pun.
const ia = require("./ia");

const SUMBER = "https://github.com/munzirahmad779-lab/rak-baca/releases/download/archmage-transcending-through-regression-2-ch-001/004.jpg";
const IDENT = "rakbaca-uji";
const NAMA = "001-004.jpg";

(async () => {
  const r = await fetch(SUMBER);
  if (!r.ok) throw new Error("unduh sumber HTTP " + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  console.log("sumber terunduh:", buf.length, "byte");

  await ia.unggahBerkas(IDENT, NAMA, buf, { judulItem: "Uji Rak Baca" });
  console.log("terunggah ke IA:", IDENT + "/" + NAMA);

  const basis = await ia.ambilBasis(IDENT);
  console.log("basis simpul:", basis);
  const balik = await fetch(basis + NAMA);
  if (!balik.ok) throw new Error("ambil balik HTTP " + balik.status);
  const buf2 = Buffer.from(await balik.arrayBuffer());
  console.log("diambil balik:", buf2.length, "byte");
  if (buf2.length !== buf.length) throw new Error("ukuran tidak sama, unggah belum terbukti utuh");
  console.log("UJI IA LOLOS: ukuran pulang pergi sama persis.");
})().catch((e) => { console.error("UJI IA GAGAL:", e.message); process.exit(1); });
