"use strict";
/* Merge driver git untuk data/index.json dan data/antrean.json.
   Dipakai saat beberapa pekerja panen mendorong commit bersamaan:
   gabungan berdasarkan slug, bukan baris teks.
   Cara git memanggil: node tools/merge-json.js %O %A %B
   (%O = leluhur, %A = milik kita / tempat hasil ditulis, %B = milik mereka) */
const fs = require("fs");

function read(p) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; } }

function mergeIndex(a, b) {
  const bySlug = new Map();
  for (const t of (a.titles || [])) bySlug.set(t.slug, t);
  for (const t of (b.titles || [])) {
    const cur = bySlug.get(t.slug);
    if (!cur || (t.chapters || []).length >= (cur.chapters || []).length) bySlug.set(t.slug, t);
  }
  const order = [];
  const seen = new Set();
  for (const t of [...(a.titles || []), ...(b.titles || [])]) {
    if (!seen.has(t.slug)) { seen.add(t.slug); order.push(t.slug); }
  }
  return {
    generatedAt: (a.generatedAt || "") >= (b.generatedAt || "") ? a.generatedAt : b.generatedAt,
    categories: (a.categories && a.categories.length) ? a.categories : b.categories,
    titles: order.map(s => bySlug.get(s))
  };
}

const STATUS_RANK = { menunggu: 0, proses: 1, galat: 2, selesai: 3 };
function mergeQueue(a, b) {
  const bySlug = new Map();
  for (const e of (a.entries || [])) bySlug.set(e.slug, e);
  for (const e of (b.entries || [])) {
    const cur = bySlug.get(e.slug);
    if (!cur) { bySlug.set(e.slug, e); continue; }
    const winner = (STATUS_RANK[e.status] || 0) > (STATUS_RANK[cur.status] || 0) ? e : cur;
    bySlug.set(e.slug, { ...winner, attempts: Math.max(e.attempts || 0, cur.attempts || 0) });
  }
  const order = [];
  const seen = new Set();
  for (const e of [...(a.entries || []), ...(b.entries || [])]) {
    if (!seen.has(e.slug)) { seen.add(e.slug); order.push(e.slug); }
  }
  return { entries: order.map(s => bySlug.get(s)) };
}

function main() {
  const [, , basePath, aPath, bPath] = process.argv;
  const a = read(aPath);
  const b = read(bPath);
  if (!a || !b) process.exit(1);
  let out;
  if (Array.isArray(a.titles) && Array.isArray(b.titles)) out = mergeIndex(a, b);
  else if (Array.isArray(a.entries) && Array.isArray(b.entries)) out = mergeQueue(a, b);
  else process.exit(1);
  fs.writeFileSync(aPath, JSON.stringify(out, null, 2) + "\n");
  process.exit(0);
}

main();
