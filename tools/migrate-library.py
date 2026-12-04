#!/usr/bin/env python3
"""Migrasi pustaka lokal user ke katalog Rak Baca GitHub.

Membaca DB web lokal (~/workspace/web-baca-komik-pribadi), lalu:
- mengunggah sampul lokal ke rilis "covers" (berkala, berjeda),
- menulis data/seed.json (favorit, riwayat, penanda, mode baca),
- menulis data/index.json.migrated (katalog penuh; digabung dan didorong
  terpisah sesudah putaran panen yang sedang berjalan selesai).
Judul bersumber 'local' (contoh bawaan uji) tidak ikut.
"""
import json, os, re, shutil, subprocess, sys, time

LOCAL = os.path.expanduser("~/workspace/web-baca-komik-pribadi")
REPO = "munzirahmad779-lab/rak-baca"
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STAGE = "/tmp/rak-covers"

db = json.load(open(os.path.join(LOCAL, "data/library.json")))
sources = {s["id"]: s["name"] for s in db.get("sources", [])}
titles = [t for t in db["titles"] if t.get("sourceId") != "local"]
print("judul ikut migrasi:", len(titles), "| dibuang (sumber local):", len(db["titles"]) - len(titles))

def slugify(title, tid):
    s = re.sub(r"[^a-z0-9]+", "-", (title or "judul").lower()).strip("-")[:60] or "judul"
    return s

used = {}
def uniq_slug(base, tid):
    if tid == "m_komiku_zenith":
        return "zenith"
    if base not in used:
        used[base] = tid
        return base
    i = 2
    while f"{base}-{i}" in used:
        i += 1
    used[f"{base}-{i}"] = tid
    return f"{base}-{i}"

# ---------- sampul ----------
os.makedirs(STAGE, exist_ok=True)
r = subprocess.run(["gh", "api", f"repos/{REPO}/releases/tags/covers"],
                   capture_output=True, text=True)
existing = set()
if r.returncode == 0:
    existing = {a["name"] for a in json.loads(r.stdout).get("assets", [])}
print("aset sampul sudah ada:", len(existing))

cover_url = {}
to_upload = []
for t in titles:
    cov = t.get("cover")
    if cov:
        src = os.path.join(LOCAL, "storage/titles", t["id"], cov)
        if os.path.exists(src):
            ext = os.path.splitext(cov)[1].lower() or ".jpg"
            name = f"cover-{t['id']}{ext}"
            cover_url[t["id"]] = f"https://github.com/{REPO}/releases/download/covers/{name}"
            if name not in existing:
                dst = os.path.join(STAGE, name)
                shutil.copyfile(src, dst)
                to_upload.append(dst)
            continue
    cu = t.get("coverUrl")
    cover_url[t["id"]] = cu if isinstance(cu, str) and cu.startswith("http") else ""
print("sampul lokal akan diunggah:", len(to_upload))

B = 15
for i in range(0, len(to_upload), B):
    batch = to_upload[i:i + B]
    for attempt in range(2):
        p = subprocess.run(["gh", "release", "upload", "covers", *batch, "-R", REPO],
                           capture_output=True, text=True)
        if p.returncode == 0:
            break
        print("  unggah batch gagal, jeda 30 dtk:", p.stderr.strip()[:120])
        time.sleep(30)
    print(f"  terunggah {min(i + B, len(to_upload))}/{len(to_upload)}")
    time.sleep(3)

# ---------- katalog ----------
out_titles = []
for t in titles:
    genres = t.get("genres") if isinstance(t.get("genres"), list) else []
    out_titles.append({
        "id": t["id"],
        "slug": uniq_slug(slugify(t.get("title"), t["id"]), t["id"]),
        "title": t.get("title") or "(tanpa judul)",
        "alternativeTitles": t.get("altTitles") or [],
        "alternativeIds": t.get("alternativeIds") or [],
        "author": t.get("author") or "",
        "genres": genres,
        "status": "" if t.get("status") in (None, "unknown") else t["status"],
        "synopsis": t.get("synopsis") or "",
        "sourceId": t.get("sourceId") or "",
        "sourceName": sources.get(t.get("sourceId"), t.get("sourceId") or ""),
        "sourceUrl": t.get("sourceUrl") or "",
        "cover": cover_url.get(t["id"], ""),
        "categoryIds": t.get("categoryIds") or [],
        "chapters": [],
        "sourceTotalChapters": 0,
    })
out_titles.sort(key=lambda x: x["title"].lower())
catalog = {
    "generatedAt": None,
    "categories": db.get("categories", []),
    "titles": out_titles,
}
with open(os.path.join(HERE, "data/index.json.migrated"), "w") as f:
    json.dump(catalog, f, ensure_ascii=False, indent=1)

# ---------- benih ----------
ids = {t["id"] for t in titles}
seed = {
    "favorites": [t["id"] for t in titles if t.get("favorite")],
    "history": [
        {"titleId": h["titleId"], "chapterNumber": None, "page": h.get("page") or 1, "at": h.get("at")}
        for h in sorted(db.get("history", []), key=lambda x: x.get("at") or "", reverse=True)
        if h.get("titleId") in ids
    ],
    "bookmarks": [
        {"id": b["id"], "titleId": b["titleId"], "chapterNumber": None,
         "page": b.get("page") or 1, "at": b.get("createdAt")}
        for b in db.get("bookmarks", []) if b.get("titleId") in ids
    ],
    "modes": {t["id"]: t["readerMode"] for t in titles if t.get("readerMode")},
}
with open(os.path.join(HERE, "data/seed.json"), "w") as f:
    json.dump(seed, f, ensure_ascii=False, indent=1)
print("benih: favorit", len(seed["favorites"]), "| riwayat", len(seed["history"]),
      "| penanda", len(seed["bookmarks"]), "| mode", len(seed["modes"]))
print("selesai")
