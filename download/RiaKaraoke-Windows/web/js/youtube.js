/* ═══════════════ youtube.js — pencarian YouTube via Piped API ═══════════════
   Diadaptasi dari RiaMusic app/src/services/youtube-search.js (tanpa API key).
   Rotasi beberapa instance Piped + discovery otomatis, lalu fallback.        */
(function () {
  "use strict";

  const PIPED_APIS = [
    "https://api.piped.private.coffee",
    "https://pipedapi.ducks.party",
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.adminforge.de",
    "https://pipedapi.in.projectsegfau.lt",
    "https://pipedapi.darkness.services",
    "https://pipedapi.drgns.space",
    "https://pipedapi.leptons.xyz",
    "https://piped-api.garudalinux.org"
  ];

  let extraApis = null;

  async function getApis() {
    let discovered = [];
    try {
      if (!extraApis) {
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 5000) : null;
        try {
          const res = await fetch("https://piped-instances.kavin.rocks/", {
            headers: { Accept: "application/json" },
            signal: ctrl ? ctrl.signal : undefined
          });
          if (res.ok) {
            const list = await res.json();
            if (Array.isArray(list)) {
              extraApis = list
                .map((x) => (x && (x.api_url || x.apiUrl)) || "")
                .filter((u) => /^https?:\/\//.test(u))
                .map((u) => u.replace(/\/+$/, ""));
            }
          }
        } finally { if (timer) clearTimeout(timer); }
      }
      discovered = Array.isArray(extraApis) ? extraApis : [];
    } catch (_) {}

    const seen = new Set();
    const out = [];
    for (const u of [...PIPED_APIS, ...discovered]) {
      if (!u || seen.has(u)) continue;
      seen.add(u);
      out.push(u);
    }
    return out;
  }

  function extractVideoId(url) {
    const s = String(url || "");
    if (!s) return "";
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    const patterns = [
      /[?&]v=([^&/]+)/,
      /youtu\.be\/([^?&/]+)/,
      /\/embed\/([^?&/]+)/,
      /\/shorts\/([^?&/]+)/,
      /\/live\/([^?&/]+)/
    ];
    for (const re of patterns) {
      const m = s.match(re);
      if (m) return m[1];
    }
    return "";
  }

  function normalizeThumb(item) {
    return (
      item?.thumbnail ||
      item?.thumbnailUrl ||
      (Array.isArray(item?.thumbnails) && item.thumbnails.length
        ? item.thumbnails[item.thumbnails.length - 1]?.url || item.thumbnails[0]?.url
        : "") || ""
    );
  }

  function normalizeItems(data, limit) {
    const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
    const out = [];
    for (const it of items) {
      if (!it) continue;
      if (it.type && it.type !== "stream" && it.type !== "video") continue;
      const videoId = extractVideoId(it.url || it.id || it.videoId || "");
      if (!videoId) continue;
      out.push({
        type: "yt",
        videoId,
        title: it.title || "Video",
        uploader: it.uploaderName || it.uploader || it.author || "YouTube",
        image: normalizeThumb(it),
        duration: it.duration ?? it.lengthSeconds ?? null
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  async function fetchSearch(base, q) {
    const url = `${base}/search?q=${encodeURIComponent(q)}&filter=videos`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (_) {} }, 10000) : null;
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" }, signal: ctrl ? ctrl.signal : undefined });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function searchYouTube(query, opts) {
    const limit = (opts && opts.limit) || 20;
    const q = String(query || "").trim();
    if (!q) return [];
    let lastErr = null;
    let hadSuccess = false;
    let tried = 0;
    const apis = await getApis();
    const maxTry = Math.min(apis.length, 10);
    for (let i = 0; i < maxTry; i++) {
      try {
        tried++;
        const data = await fetchSearch(apis[i], q);
        hadSuccess = true;
        const out = normalizeItems(data, limit);
        if (out.length > 0) return out;
      } catch (e) {
        lastErr = e;
      }
    }
    if (hadSuccess) {
      throw new Error("no-results");
    }
    throw new Error((lastErr && lastErr.message) || "network");
  }

  window.RK.youtube = { searchYouTube, extractVideoId };
})();
