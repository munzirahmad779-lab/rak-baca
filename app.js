"use strict";
// Rak Baca versi GitHub: katalog statis dari data/index.json, gambar halaman
// dari berkas rilis GitHub, progres/riwayat/penanda/favorit di localStorage.
const $ = (s) => document.querySelector(s);
const REL = "https://github.com/munzirahmad779-lab/rak-baca/releases/download/";
/* Perantara Cloudflare di depan GitHub: gambar halaman dan sampul diambil
   lewat tepi jaringan supaya lebih cepat dan tersimpan di sana. */
const PROXY = "https://rak-baca-proxy.bahtsul.workers.dev/";
function cdn(u) {
  if (!u) return u;
  if (u.startsWith("https://github.com/") || u.startsWith("https://archive.org/")) return PROXY + u;
  if (/^https:\/\/[a-z0-9-]+\.archive\.org\//i.test(u)) return PROXY + u; // simpul unduhan IA, mis. ia600904.us.archive.org
  return u;
}
const state = { library: null, reader: null, mode: "webtoon", pageIdx: 0, wakeLock: null, filter: "", view: "library", cont: null };

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const mb = (b) => b ? (b / 1048576).toFixed(1) + " MB" : "";
const STATUS_ID = { ongoing: "Masih lanjut", completed: "Tamat", unknown: "Belum diketahui" };

function lsGet(key, fallback) { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } }
function lsSet(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch {} }
const getProgressAll = () => lsGet("rak.progress.v1", {});
const getHistory = () => lsGet("rak.history.v1", []);
const getBookmarks = () => lsGet("rak.bookmarks.v1", []);
const getFavorites = () => new Set(lsGet("rak.favorites.v1", []));
const getModes = () => lsGet("rak.modes.v1", {});
const getCatOverrides = () => lsGet("rak.cats.v1", {});

// Halaman pembaca yang gagal dimuat (sumber membatasi serbuan unduhan atau
// jaringan tersendat di tengah bab) dicoba ulang sendiri dengan jeda
// bertingkat, maksimal 4 kali, bukan dibiarkan tampil rusak.
document.addEventListener("error", (ev) => {
  const img = ev.target;
  if (!img || img.tagName !== "IMG" || img.dataset.cov !== undefined) return;
  if (!img.closest || !img.closest("#reader")) return;
  const n = parseInt(img.dataset.retry || "0", 10);
  if (n >= 4) return;
  img.dataset.retry = String(n + 1);
  const asal = img.dataset.asal || img.src;
  img.dataset.asal = asal;
  setTimeout(() => { img.src = asal + (asal.includes("?") ? "&" : "?") + "r=" + (n + 1); }, 1500 * (n + 1) * (n + 1));
}, true);

function armCovers(root) {
  (root || document).querySelectorAll("img[data-cov]").forEach(im => {
    if (im.dataset.armed) return; im.dataset.armed = "1";
    const hapus = () => { im.remove(); };
    im.addEventListener("error", hapus);
    setTimeout(() => { if (!im.complete || im.naturalWidth === 0) hapus(); }, 6000);
  });
}
function coverSrc(t) { return t && t.cover ? cdn(t.cover) : ""; }
function pageUrl(ch, file, t) {
  if (ch.ia) return cdn(((t && t.iaBase) || "https://archive.org/download/" + ch.ia + "/") + file);
  return cdn(REL + ch.tag + "/" + file);
}

function enrich(t) {
  const prog = getProgressAll()[t.id] || null;
  const total = Math.max(t.sourceTotalChapters || 0, t.chapters.length);
  let percent = 0;
  if (prog) {
    const idx = t.chapters.findIndex(c => c.number === prog.chapterNumber);
    if (idx >= 0 && total > 0) {
      const frac = Math.min(1, Math.max(0, (prog.percentInChapter || 0) / 100));
      percent = Math.min(100, Math.round(((idx + frac) / total) * 100));
    }
  }
  const cats = getCatOverrides();
  return {
    ...t,
    favorite: getFavorites().has(t.id),
    categoryIds: cats[t.id] || t.categoryIds || [],
    storedChapters: t.chapters.length,
    totalChapters: total,
    progressPercent: percent,
    lastProgress: prog ? { chapterNumber: prog.chapterNumber, page: prog.page, updatedAt: prog.at } : null
  };
}

function showView(name) {
  state.view = name;
  for (const v of ["library", "history", "bookmarks", "panen", "detail"]) $("#view-" + v).classList.toggle("hidden", v !== name);
  document.querySelectorAll("#tabs button").forEach(b => b.classList.toggle("active", b.dataset.view === name));
  updateFab();
  window.scrollTo(0, 0);
}
function updateFab() { $("#fab-continue").classList.toggle("hidden", !(state.view === "library" && state.cont)); }
$("#fab-continue").addEventListener("click", () => { if (state.cont) openReader(state.cont.titleId, state.cont.chapterNumber); });
document.querySelectorAll("#tabs button").forEach(b => b.addEventListener("click", () => showView(b.dataset.view)));

/* Benih dari cadangan Kotatsu: favorit, riwayat, penanda, mode baca, dan
   posisi baca terakhir tiap judul. Benih versi lebih baru diterapkan sekali;
   posisi baca yang sudah ada di perangkat TIDAK pernah ditimpa. */
function applySeedData(s) {
  if (Array.isArray(s.favorites)) { const f = getFavorites(); s.favorites.forEach(id => f.add(id)); lsSet("rak.favorites.v1", [...f]); }
  if (Array.isArray(s.history)) {
    const local = getHistory();
    if (s.history.length >= local.length) lsSet("rak.history.v1", s.history);
    else {
      const seedByTitle = {};
      s.history.forEach(h => { if (h.chapterNumber != null) seedByTitle[h.titleId] = h; });
      const prog = getProgressAll();
      let changed = false;
      const merged = local.map(h => {
        const sh = seedByTitle[h.titleId];
        if (sh && h.chapterNumber == null && !prog[h.titleId]) { changed = true; return { ...h, chapterNumber: sh.chapterNumber, page: sh.page }; }
        return h;
      });
      if (changed) lsSet("rak.history.v1", merged);
    }
  }
  if (Array.isArray(s.bookmarks) && s.bookmarks.length >= getBookmarks().length) lsSet("rak.bookmarks.v1", s.bookmarks);
  if (s.modes) lsSet("rak.modes.v1", { ...s.modes, ...getModes() });
  if (s.progress) {
    const p = getProgressAll();
    let changed = false;
    for (const [id, v] of Object.entries(s.progress)) if (!p[id]) { p[id] = v; changed = true; }
    if (changed) lsSet("rak.progress.v1", p);
  }
}

async function restoreSeed() {
  const r = await fetch("data/seed.json?v=" + Date.now(), { cache: "no-cache" });
  if (!r.ok) throw new Error("berkas cadangan tidak ditemukan");
  const s = await r.json();
  applySeedData(s);
  localStorage.setItem("rak.seeded.v1", "1");
  localStorage.setItem("rak.seedver.v1", String(s.seedVersion || 1));
  return s;
}

async function applySeed() {
  try {
    const r = await fetch("data/seed.json?v=" + Date.now(), { cache: "no-cache" });
    if (!r.ok) return;
    const s = await r.json();
    const ver = s.seedVersion || 1;
    if (localStorage.getItem("rak.seeded.v1") && Number(localStorage.getItem("rak.seedver.v1") || 0) >= ver) return;
    applySeedData(s);
    localStorage.setItem("rak.seeded.v1", "1");
    localStorage.setItem("rak.seedver.v1", String(ver));
  } catch {}
}

let lastLoadAt = 0;
async function loadLibrary() {
  await applySeed();
  const r = await fetch("data/index.json", { cache: "no-cache" });
  const j = await r.json();
  lastLoadAt = Date.now();
  state.library = {
    categories: j.categories || [],
    titles: (j.titles || []).map(enrich),
    history: getHistory(),
    bookmarks: getBookmarks()
  };
  const note = $("#panen-note");
  if (note && j.generatedAt) note.textContent = "Katalog terakhir diperbarui " + new Date(j.generatedAt).toLocaleString("id-ID") + ".";
  renderChips(); renderGrid(); renderHistory(); renderBookmarks(); renderContinue(); renderSweep();
}
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && lastLoadAt && Date.now() - lastLoadAt > 5 * 60 * 1000) loadLibrary();
});
function renderSweep() {
  const box = $("#sweep-box"); if (!box) return;
  const titles = Object.fromEntries(state.library.titles.map(t => [t.id, t]));
  const batas = Date.now() - 3 * 24 * 3600 * 1000;
  const due = [];
  for (const h of state.library.history) {
    if (new Date(h.at).getTime() > batas) continue;
    const t = titles[h.titleId]; if (!t) continue;
    const ch = t.chapters.find(c => c.number === h.chapterNumber); if (!ch) continue;
    due.push({ tag: ch.tag, label: t.title + " — " + ch.name, at: h.at });
  }
  if (!due.length) { box.innerHTML = '<p class="muted">Belum ada bab yang lewat 3 hari sejak dibaca.</p>'; return; }
  const tags = due.map(d => d.tag).join(",");
  const body = "TAGS: " + tags + "\n\n" + due.map(d => "- " + d.label + " (terakhir dibaca " + new Date(d.at).toLocaleDateString("id-ID") + ")").join("\n");
  const url = "https://github.com/munzirahmad779-lab/rak-baca/issues/new?title=" + encodeURIComponent("SAPU: hapus " + due.length + " bab lewat 3 hari") + "&body=" + encodeURIComponent(body);
  box.innerHTML = `<p class="muted">${due.length} bab siap dihapus:</p><div class="chapter-list">${due.map(d => `<div class="chapter"><span class="grow"><strong>${esc(d.label)}</strong><span class="sub">terakhir dibaca ${new Date(d.at).toLocaleDateString("id-ID")}</span></span></div>`).join("")}</div><div class="read-bar"><a class="btn-accent" style="text-align:center;text-decoration:none" href="${url}" target="_blank" rel="noopener">Kirim permintaan hapus ke GitHub</a></div><p class="muted">Tautan itu membuka formulir GitHub yang sudah terisi; ketuk Submit di sana, lalu mesin GitHub menghapus berkasnya dan memperbarui katalog dalam beberapa menit. Hanya permintaan dari akunmu sendiri yang dijalankan.</p>`;
}
function renderChips() {
  const IC = {
    grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
    heart: "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
    down: "M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z",
    tag: "M21.41 11.58l-9-9A2 2 0 0 0 11 2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 .59 1.42l9 9a2 2 0 0 0 2.82 0l7-7a2 2 0 0 0 0-2.84zM6.5 8A1.5 1.5 0 1 1 8 6.5 1.5 1.5 0 0 1 6.5 8z"
  };
  const chips = [{ id: "", label: "Semua", ic: IC.grid }, { id: "fav", label: "Favorit", ic: IC.heart }, { id: "stored", label: "Tersimpan", ic: IC.down }, ...state.library.categories.map(c => ({ id: c.id, label: c.name, ic: IC.tag }))];
  $("#chips").innerHTML = chips.map(c => `<button class="chip ${state.filter === c.id ? "active" : ""}" data-f="${esc(c.id)}"><svg viewBox="0 0 24 24" class="ic"><path d="${c.ic}"/></svg>${esc(c.label)}</button>`).join("");
  document.querySelectorAll(".chip").forEach(ch => ch.addEventListener("click", () => { state.filter = ch.dataset.f; renderChips(); renderGrid(); }));
}
function renderContinue() {
  const t = state.library.titles.filter(x => x.lastProgress).sort((a, b) => new Date(b.lastProgress.updatedAt) - new Date(a.lastProgress.updatedAt))[0];
  state.cont = t ? { titleId: t.id, chapterNumber: t.lastProgress.chapterNumber, page: t.lastProgress.page || 1 } : null;
  updateFab();
}
function progBadge(t) {
  if (!t.progressPercent) return "";
  if (t.progressPercent >= 100) return `<span class="prog-badge done"><span class="inner">✓</span></span>`;
  const arc = (t.progressPercent * 100.5 / 100).toFixed(1);
  return `<span class="prog-badge"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="16" fill="none" stroke="#22332f" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="${arc} 100.5" transform="rotate(-90 18 18)"/></svg><span class="inner">${t.progressPercent}%</span></span>`;
}
function renderGrid() {
  const q = $("#search").value.trim().toLowerCase();
  const f = state.filter;
  const titles = state.library.titles.filter(t =>
    (!q || t.title.toLowerCase().includes(q)) &&
    (!f || (f === "fav" ? t.favorite : f === "stored" ? t.storedChapters > 0 : (t.categoryIds || []).includes(f))));
  titles.sort((a, b) => (b.addedAt || "").localeCompare(a.addedAt || ""));
  $("#grid").innerHTML = titles.map(t => `
    <article class="card" data-id="${t.id}">
      <div class="cover-wrap">${t.cover ? `<img src="${esc(cdn(t.cover))}" alt="Sampul ${esc(t.title)}" loading="lazy" data-cov>` : ""}${progBadge(t)}</div>
      <h3>${esc(t.title)}</h3>
      <p class="meta">${t.storedChapters > 0 ? `${t.storedChapters}/${t.totalChapters} bab tersimpan` : (() => { const tw = twinWithChapters(t); return tw ? `${tw.chapters.length} bab tersimpan di ${esc(tw.sourceName)}` : `${t.storedChapters}/${t.totalChapters} bab tersimpan`; })()}</p>
    </article>`).join("");
  $("#empty").classList.toggle("hidden", state.library.titles.length > 0);
  document.querySelectorAll(".card").forEach(c => c.addEventListener("click", () => openDetail(c.dataset.id)));
  armCovers($("#view-library"));
}
$("#search").addEventListener("input", renderGrid);

function groupLabel(dateStr) {
  const d = new Date(dateStr), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === now.toDateString()) return "Hari ini";
  if (d.toDateString() === y.toDateString()) return "Kemarin";
  return "Lebih lama";
}
function renderHistory() {
  const titles = Object.fromEntries(state.library.titles.map(t => [t.id, t]));
  /* Satu baris per judul: yang tampil posisi terakhirnya saja,
     riwayat bab-bab sebelumnya dari judul yang sama tidak menumpuk.
     Judul kembar dari sumber berbeda (mis. Zenith di tiga sumber)
     dihitung satu judul yang sama. */
  const seen = new Set();
  const rows = [];
  for (const h of state.library.history) {
    const t0 = titles[h.titleId]; if (!t0) continue;
    const key = t0.title.trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(h);
  }
  let lastGroup = "";
  const parts = [];
  for (const h of rows) {
    const t = titles[h.titleId]; if (!t) continue;
    const g = groupLabel(h.at);
    if (g !== lastGroup) { parts.push(`<div class="group-label">${g}</div>`); lastGroup = g; }
    parts.push(`<div class="item" data-t="${h.titleId}" data-ch="${h.chapterNumber}"><img src="${esc(coverSrc(t))}" alt="" data-cov><div class="grow"><strong>${esc(t.title)}</strong><div class="muted">${h.chapterNumber != null ? "Bab " + h.chapterNumber + " · " : ""}Halaman ${h.page} · ${new Date(h.at).toLocaleString("id-ID")}</div></div><span class="muted">›</span></div>`);
  }
  $("#history-list").innerHTML = parts.length ? parts.join("") : '<p class="muted">Belum ada riwayat.</p>';
  armCovers($("#view-history"));
  document.querySelectorAll("#history-list .item").forEach(el => el.addEventListener("click", () => {
    const ch = el.dataset.ch;
    if (ch === "null" || ch === "undefined" || ch === "") openDetail(el.dataset.t);
    else openReader(el.dataset.t, Number(ch));
  }));
}
function renderBookmarks() {
  const titles = Object.fromEntries(state.library.titles.map(t => [t.id, t]));
  $("#bookmark-list").innerHTML = state.library.bookmarks.length ? state.library.bookmarks.map(b => {
    const t = titles[b.titleId];
    return `<div class="item" data-t="${b.titleId}" data-ch="${b.chapterNumber}">${t ? `<img src="${esc(coverSrc(t))}" alt="" data-cov>` : ""}<div class="grow"><strong>${esc(t ? t.title : "?")}</strong><div class="muted">${b.chapterNumber != null ? "Bab " + b.chapterNumber + " · " : ""}Halaman ${b.page}</div></div><button data-del="${b.id}">Hapus</button></div>`;
  }).join("") : '<p class="muted">Belum ada penanda. Tandai halaman dari dalam pembaca dengan tombol penanda.</p>';
  document.querySelectorAll("#bookmark-list .item").forEach(el => el.addEventListener("click", (e) => {
    if (e.target.dataset.del) return;
    const ch = el.dataset.ch;
    if (ch === "null" || ch === "undefined" || ch === "") openDetail(el.dataset.t);
    else openReader(el.dataset.t, Number(ch));
  }));
  document.querySelectorAll("[data-del]").forEach(btn => btn.addEventListener("click", () => {
    lsSet("rak.bookmarks.v1", getBookmarks().filter(b => b.id !== btn.dataset.del));
    state.library.bookmarks = getBookmarks(); renderBookmarks();
  }));
}

function twinWithChapters(t) {
  let best = null;
  for (const id of (t.alternativeIds || [])) {
    const x = state.library.titles.find(y => y.id === id);
    if (x && x.chapters.length && (!best || x.chapters.length > best.chapters.length)) best = x;
  }
  return best;
}

function openDetail(titleId) {
  const t = state.library.titles.find(x => x.id === titleId);
  if (!t) return;
  const twin = !t.chapters.length ? twinWithChapters(t) : null;
  const lastChapterName = t.chapters.length ? t.chapters[t.chapters.length - 1].name : "";
  const catName = (state.library.categories.find(c => c.id === (t.categoryIds || [])[0]) || {}).name || "";
  const totalPages = t.chapters.reduce((s, c) => s + c.pages.length, 0);
  const rtMins = Math.round(totalPages * 8 / 60);
  const rtLabel = rtMins >= 60 ? Math.floor(rtMins / 60) + " j " + (rtMins % 60) + " m" : rtMins + " mnt";
  const babLabel = t.lastProgress
    ? `Bab ${t.lastProgress.chapterNumber} dari ${t.totalChapters || t.chapters.length} (${rtLabel})`
    : `${t.storedChapters} dari ${t.totalChapters} bab tersimpan${lastChapterName ? " · terakhir " + esc(lastChapterName) : ""}`;
  const sortDesc = state.chapterSort === "desc";
  const el = $("#view-detail");
  el.innerHTML = `
    <button class="back-btn" id="d-back">← Kembali</button>
    <div class="detail-top">
      ${t.cover ? `<img src="${esc(cdn(t.cover))}" alt="Sampul ${esc(t.title)}" data-cov>` : ""}
      <div style="flex:1;min-width:200px">
        <h2>${esc(t.title)}</h2>
        ${t.altTitles && t.altTitles.length ? `<p class="alt">${esc(t.altTitles.join(" · "))}</p>` : ""}
        <span class="fav-wrap"><button class="btn-outline main ${t.favorite ? "on" : ""}" id="d-fav"><svg viewBox="0 0 24 24" class="ic"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg><span>${catName || (t.favorite ? "Favorit" : "Jadikan favorit")}</span></button><button class="btn-outline caret" id="d-fav-caret" aria-label="Pilih kategori">▾</button><span class="fav-menu hidden" id="d-fav-menu"></span></span>
      </div>
    </div>
    <div class="info-card">
      <div class="info-row"><span class="k">Sumber</span><span class="v">${esc(t.sourceName || t.sourceId)}</span></div>
      ${t.author ? `<div class="info-row"><span class="k">Penulis</span><span class="v">${esc(t.author)}</span></div>` : ""}
      <div class="info-row"><span class="k">Status</span><span class="v">${esc(STATUS_ID[t.status] || t.status)}</span></div>
      <div class="info-row"><span class="k">Bab</span><span class="v">${babLabel}</span></div>
      ${t.lastProgress ? `<div class="info-row"><span class="k">Terakhir dibaca</span><span class="v">Bab ${t.lastProgress.chapterNumber} · halaman ${t.lastProgress.page} · ${new Date(t.lastProgress.updatedAt).toLocaleDateString("id-ID")}</span></div>` : ""}
      <div class="info-row"><span class="k">Progres</span><span class="bar"><i style="width:${t.progressPercent}%"></i></span><span class="v">${t.progressPercent}%</span></div>
    </div>
    ${t.chapters.length ? `<div class="read-bar"><button class="btn-accent" id="d-read">${t.lastProgress ? "Lanjut" : "Mulai membaca"}</button></div>` : (twin ? `<div class="read-bar"><button class="btn-accent" id="d-twin">Baca dari ${esc(twin.sourceName)} · ${twin.chapters.length} bab tersimpan</button></div>` : "")}
    ${t.synopsis ? `<h3 style="margin:22px 0 8px">Sinopsis</h3><p class="muted" style="color:var(--text)">${esc(t.synopsis)}</p>` : ""}
    ${t.genres && t.genres.length ? `<div class="genres">${t.genres.map(g => `<span class="genre">${esc(g)}</span>`).join("")}</div>` : ""}
    <div class="chap-head"><h3>Daftar Bab</h3>${t.chapters.length ? `<button class="sort-btn" id="d-sort">Urut: ${sortDesc ? "dari akhir" : "dari awal"}</button>` : ""}</div>
    ${t.chapters.length ? "" : (twin ? `<p class="muted">Di sumber ini babnya belum tersimpan, tetapi judul yang sama sudah tersimpan di ${esc(twin.sourceName)}. Tekan tombol di atas untuk membacanya dari sana.</p>` : '<p class="muted">Belum ada bab tersimpan di rak ini; judul ini masuk antrean panen otomatis.</p>')}
    <div class="chapter-list">${[...t.chapters].sort((a, b) => sortDesc ? b.number - a.number : a.number - b.number).map(ch => `
      <button class="chapter${t.lastProgress && ch.number === t.lastProgress.chapterNumber ? " current" : ""}" data-ch="${ch.number}"><span class="grow"><strong>${t.lastProgress && ch.number === t.lastProgress.chapterNumber ? "▶ " : ""}${esc(ch.name)}</strong><span class="sub">#${ch.number} · ${ch.pages.length} halaman${mb(ch.bytes) ? " · " + mb(ch.bytes) : ""}</span></span>
      <span class="stored">Tersimpan</span></button>`).join("")}
    </div>`;
  armCovers(el);
  showView("detail");
  $("#d-back").addEventListener("click", () => showView("library"));
  const rd = $("#d-read");
  if (rd) rd.addEventListener("click", () => {
    const num = t.lastProgress ? t.lastProgress.chapterNumber : t.chapters[0].number;
    openReader(t.id, num);
  });
  const twb = $("#d-twin");
  if (twb && twin) twb.addEventListener("click", () => openDetail(twin.id));
  $("#d-fav").addEventListener("click", () => {
    const favs = getFavorites();
    if (favs.has(t.id)) favs.delete(t.id); else favs.add(t.id);
    lsSet("rak.favorites.v1", [...favs]);
    refreshTitle(t.id); openDetail(t.id);
  });
  const menu = $("#d-fav-menu");
  const curCat = (t.categoryIds || [])[0] || "";
  menu.innerHTML = `<button data-cat="">${curCat === "" ? "✓ " : ""}Tanpa kategori</button>` + state.library.categories.map(c => `<button data-cat="${c.id}">${curCat === c.id ? "✓ " : ""}${esc(c.name)}</button>`).join("");
  $("#d-fav-caret").addEventListener("click", (e) => { e.stopPropagation(); menu.classList.toggle("hidden"); });
  document.addEventListener("click", () => menu.classList.add("hidden"));
  menu.querySelectorAll("[data-cat]").forEach(b => b.addEventListener("click", () => {
    const cats = getCatOverrides();
    cats[t.id] = b.dataset.cat ? [b.dataset.cat] : [];
    lsSet("rak.cats.v1", cats);
    refreshTitle(t.id); openDetail(t.id);
  }));
  el.querySelectorAll(".chapter").forEach(b => b.addEventListener("click", () => openReader(t.id, Number(b.dataset.ch))));
  const sb = $("#d-sort");
  if (sb) sb.addEventListener("click", () => { state.chapterSort = sortDesc ? "asc" : "desc"; openDetail(t.id); });
}
function refreshTitle(id) {
  const raw = state.library.titles.find(x => x.id === id);
  const idx = state.library.titles.indexOf(raw);
  const fresh = enrich(raw);
  state.library.titles[idx] = fresh;
  renderChips(); renderGrid(); renderContinue();
}

// ---------- Pembaca ----------
function openReader(titleId, chapterNumber) {
  const t = state.library.titles.find(x => x.id === titleId);
  if (!t) return;
  const chapters = [...t.chapters].sort((a, b) => a.number - b.number);
  const ci = chapters.findIndex(c => c.number === chapterNumber);
  if (ci < 0) return;
  const ch = chapters[ci];
  const prog = getProgressAll()[titleId];
  const sameCh = prog && prog.chapterNumber === chapterNumber;
  state.reader = {
    title: t, chapter: ch,
    pages: ch.pages.map(f => pageUrl(ch, f, t)),
    prevChapter: ci > 0 ? chapters[ci - 1].number : null,
    nextChapter: ci < chapters.length - 1 ? chapters[ci + 1].number : null,
    progress: sameCh ? prog : null
  };
  state.mode = getModes()[titleId] || "webtoon";
  state.pageIdx = sameCh ? Math.min((prog.page || 1) - 1, Math.max(0, state.reader.pages.length - 1)) : 0;
  $("#r-title").textContent = t.title;
  $("#r-chapter").textContent = ch.name + " · " + state.reader.pages.length + " halaman";
  $("#reader").classList.remove("hidden");
  $("#reader").classList.remove("bars-hidden");
  document.body.style.overflow = "hidden";
  renderPages();
  const loadNote = $("#r-loading");
  if (loadNote) {
    loadNote.classList.remove("hidden");
    const firstImg = $("#pages img");
    const hideNote = () => loadNote.classList.add("hidden");
    if (!firstImg || firstImg.complete) hideNote();
    else {
      firstImg.addEventListener("load", hideNote, { once: true });
      firstImg.addEventListener("error", hideNote, { once: true });
      setTimeout(hideNote, 25000);
    }
  }
  pushHistory();
  navigator.wakeLock?.request("screen").then(w => { state.wakeLock = w; }).catch(() => {});
  if ((state.mode === "webtoon" || state.mode === "vertical") && sameCh && prog.percentInChapter) {
    const p = $("#pages");
    const restore = () => { if (state.mode !== "webtoon" && state.mode !== "vertical") return; p.scrollTop = p.scrollHeight * prog.percentInChapter / 100; onWebtoonScroll(); };
    const imgs = p.querySelectorAll("img");
    let pending = [...imgs].filter(im => !im.complete).length;
    if (!pending) restore();
    else imgs.forEach(im => { im.addEventListener("load", () => { if (--pending <= 0) restore(); }, { once: true }); });
    setTimeout(restore, 1200);
  }
}
function pushHistory() {
  const d = state.reader; if (!d) return;
  const h = getHistory().filter(x => !(x.titleId === d.title.id && x.chapterNumber === d.chapter.number));
  h.unshift({ titleId: d.title.id, chapterNumber: d.chapter.number, page: state.pageIdx + 1, at: new Date().toISOString() });
  lsSet("rak.history.v1", h.slice(0, 200));
  state.library.history = getHistory();
}
function renderPages() {
  const pagesEl = $("#pages");
  const data = state.reader;
  const scrollMode = state.mode === "webtoon" || state.mode === "vertical";
  pagesEl.className = "pages " + (scrollMode ? state.mode : "paged");
  $("#reader").classList.toggle("paged", !scrollMode);
  if (scrollMode) {
    pagesEl.innerHTML = data.pages.map((src, i) => i < 3
      ? `<img src="${src}" data-i="${i}" alt="Halaman ${i + 1}">`
      : `<img data-src="${src}" data-i="${i}" alt="Halaman ${i + 1}">`).join("");
    pagesEl.onscroll = onWebtoonScroll;
    armPageLoader(pagesEl);
  } else {
    pagesEl.onscroll = null;
    showPaged();
  }
  $("#r-prev").disabled = !data.prevChapter;
  $("#r-next").disabled = !data.nextChapter;
  $("#r-prev").style.opacity = data.prevChapter ? 1 : .35;
  $("#r-next").style.opacity = data.nextChapter ? 1 : .35;
  updatePageInfo();
}
// Muatan halaman diatur berirama: halaman berikutnya baru dimuat bila sudah
// dekat dengan layar (jarak gulir 1600px), supaya unduhan tidak menyerbu
// belasan berkas sekaligus lalu tersedak di tengah bab.
let pageObserver = null;
function armPageLoader(pagesEl) {
  if (pageObserver) pageObserver.disconnect();
  pageObserver = new IntersectionObserver((entries) => {
    entries.forEach(en => {
      if (!en.isIntersecting) return;
      const im = en.target;
      pageObserver.unobserve(im);
      if (im.dataset.src) { im.src = im.dataset.src; delete im.dataset.src; }
    });
  }, { root: pagesEl, rootMargin: "1600px 0px" });
  pagesEl.querySelectorAll("img[data-src]").forEach(im => pageObserver.observe(im));
}
function showPaged() {  const data = state.reader;
  $("#pages").innerHTML = `<img src="${data.pages[state.pageIdx]}" alt="Halaman ${state.pageIdx + 1}">`;
  updatePageInfo(); saveProgress();
}
function updatePageInfo() {
  if (!state.reader) return;
  $("#r-pageinfo").textContent = (state.pageIdx + 1) + " / " + state.reader.pages.length;
}
let saveT = null;
function saveProgress() {
  clearTimeout(saveT);
  saveT = setTimeout(() => {
    const d = state.reader; if (!d) return;
    const p = $("#pages");
    const percent = (state.mode === "webtoon" || state.mode === "vertical") ? Math.round((p.scrollTop / Math.max(1, p.scrollHeight - p.clientHeight)) * 100) : Math.round(((state.pageIdx + 1) / d.pages.length) * 100);
    const all = getProgressAll();
    all[d.title.id] = { chapterNumber: d.chapter.number, page: state.pageIdx + 1, percentInChapter: percent, at: new Date().toISOString() };
    lsSet("rak.progress.v1", all);
    pushHistory();
  }, 350);
}
function onWebtoonScroll() {
  if (state.mode !== "webtoon" && state.mode !== "vertical") return;
  const p = $("#pages");
  let current = 0;
  for (const img of p.querySelectorAll("img")) { if (img.offsetTop - p.scrollTop < p.clientHeight * 0.6) current = Number(img.dataset.i); }
  state.pageIdx = current; updatePageInfo(); saveProgress();
}
function stepPage(dir) {
  if (state.mode === "webtoon" || state.mode === "vertical") { $("#pages").scrollBy({ top: dir * innerHeight * 0.85, behavior: "smooth" }); return; }
  const delta = state.mode === "paged-rtl" ? -dir : dir;
  const next = state.pageIdx + delta;
  if (next < 0 || next >= state.reader.pages.length) return;
  state.pageIdx = next; showPaged();
}
$("#tap-left").addEventListener("click", () => { if (state.mode === "paged-ltr" || state.mode === "paged-rtl") stepPage(-1); });
$("#tap-right").addEventListener("click", () => { if (state.mode === "paged-ltr" || state.mode === "paged-rtl") stepPage(1); });
$("#tap-center").addEventListener("click", () => $("#reader").classList.toggle("bars-hidden"));
$("#pages").addEventListener("click", (e) => { if ((state.mode === "webtoon" || state.mode === "vertical") && e.target.tagName === "IMG") $("#reader").classList.toggle("bars-hidden"); });
document.addEventListener("keydown", (e) => {
  if ($("#reader").classList.contains("hidden")) return;
  if (e.key === "ArrowRight") stepPage(1);
  if (e.key === "ArrowLeft") stepPage(-1);
  if (e.key === "Escape") closeReader();
});
function openSheet() {
  document.querySelectorAll(".tile").forEach(t => t.classList.toggle("active", t.dataset.mode === state.mode));
  $("#mode-sheet").classList.remove("hidden");
}
$("#r-mode").addEventListener("click", openSheet);
$("#r-pageinfo").addEventListener("click", openSheet);
$("#sheet-close").addEventListener("click", () => $("#mode-sheet").classList.add("hidden"));
document.querySelectorAll(".tile").forEach(tile => tile.addEventListener("click", () => {
  state.mode = tile.dataset.mode;
  const modes = getModes(); modes[state.reader.title.id] = state.mode; lsSet("rak.modes.v1", modes);
  $("#mode-sheet").classList.add("hidden");
  renderPages();
}));
$("#r-bookmark").addEventListener("click", () => {
  const d = state.reader;
  const bms = getBookmarks();
  bms.unshift({ id: "b" + Date.now(), titleId: d.title.id, chapterNumber: d.chapter.number, page: state.pageIdx + 1, at: new Date().toISOString() });
  lsSet("rak.bookmarks.v1", bms.slice(0, 300));
  state.library.bookmarks = getBookmarks(); renderBookmarks();
  const bm = $("#r-bookmark"); const old = bm.innerHTML;
  bm.innerHTML = "✓";
  setTimeout(() => { bm.innerHTML = old; }, 1200);
});
$("#r-full").addEventListener("click", () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); });
$("#r-prev").addEventListener("click", () => state.reader.prevChapter && openReader(state.reader.title.id, state.reader.prevChapter));
$("#r-next").addEventListener("click", () => state.reader.nextChapter && openReader(state.reader.title.id, state.reader.nextChapter));
function closeReader() {
  saveProgress();
  $("#reader").classList.add("hidden");
  document.body.style.overflow = "";
  try { state.wakeLock?.release(); } catch {}
  loadLibrary();
}
$("#r-close").addEventListener("click", closeReader);

loadLibrary().catch(err => { $("#empty").textContent = "Gagal memuat katalog: " + err.message; $("#empty").classList.remove("hidden"); });

/* Tombol pulihkan manual di tab Panen. */
const btnSeed = $("#btn-restore-seed");
if (btnSeed) btnSeed.addEventListener("click", async () => {
  const note = $("#seed-note");
  btnSeed.disabled = true;
  if (note) note.textContent = "Mengambil data cadangan...";
  try {
    const s = await restoreSeed();
    if (note) note.textContent = "Berhasil: " + (s.favorites ? s.favorites.length : 0) + " favorit dan " + (s.history ? s.history.length : 0) + " riwayat dipulihkan. Memuat ulang...";
    setTimeout(() => location.reload(), 900);
  } catch (e) {
    if (note) note.textContent = "Gagal memulihkan: " + e.message;
    btnSeed.disabled = false;
  }
});

/* Daftarkan service worker (cangkang luring + simpan gambar yang pernah dibuka). */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js?v=14").catch(() => {});
  });
}
