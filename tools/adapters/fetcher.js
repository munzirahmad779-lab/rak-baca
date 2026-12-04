"use strict";
// Penarik tangguh: putar domain cermin, ulang dengan jeda bertingkat untuk galat
// yang layak diulang (502, 503, 429, timeout, putus koneksi). Galat lain langsung lapor.
const UA = "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36";
const RETRY_DELAYS = [1000, 3000, 8000];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fetchOnce(url, { timeout = 20000, headers = {}, binary = false } = {}) {
  const ctl = new AbortController();
  const to = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: "follow", headers: { "User-Agent": UA, "Accept-Language": "id-ID,id;q=0.9,en;q=0.7", ...headers } });
    if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
    const body = binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
    return { body, finalUrl: r.url, status: r.status };
  } finally { clearTimeout(to); }
}

function retryable(e) {
  if (!e.status) return true; // putus koneksi, timeout, DNS
  return [408, 425, 429, 500, 502, 503, 504].includes(e.status);
}

// urls: daftar kandidat (cermin). Mengembalikan { body, finalUrl, mirror } atau melempar galat terakhir.
async function fetchRobust(urls, opts = {}) {
  let lastErr = null;
  for (const url of [].concat(urls)) {
    for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
      try {
        const out = await fetchOnce(url, opts);
        return { ...out, mirror: new URL(out.finalUrl).host };
      } catch (e) {
        lastErr = e;
        if (!retryable(e)) throw e;
        if (attempt < RETRY_DELAYS.length) await sleep(RETRY_DELAYS[attempt]);
      }
    }
  }
  throw lastErr || new Error("semua cermin gagal");
}

module.exports = { fetchRobust, UA };
