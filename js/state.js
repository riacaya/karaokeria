/* ═══════════════ state.js — helper, state global, preferensi ═══════════════ */
(function () {
  "use strict";

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const KEYS = {
    theme: "rk-theme",
    lang: "rk-lang",
    conn: "rk-conn-mode",
    room: "rk-room-code",
    micFx: "rk-mic-fx",
    chFx: "rk-channel-fx",
    screenMicFx: "rk-screen-mic-fx",
    masterFx: "rk-master-fx",
    playlist: "rk-playlist",
    lanHost: "rk-lan-host",
    syncDelay: "rk-music-sync-ms"
  };
  const APP_VERSION = "2026.12.09.37";

  const ROOM_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // tanpa 0/O/1/I
  const SCREEN_PEER_PREFIX = "rk-screen-";
  const LAN_PORT = 8765;

  const state = {
    view: "role",
    role: null,                 // 'screen' | 'mic'
    theme: "senja",
    lang: "id",
    connMode: "auto",           // 'auto' | 'internet' | 'lan'
    lanHost: "",                // host/IP LAN (manual / terdeteksi)
    roomCode: null,             // kode room layar (6 char)

    // layar
    playlist: [],
    currentIndex: -1,
    playing: false,
    micChannels: [
      { ch: 1, connected: false, volume: 100, echo: 0, reverb: 0 },
      { ch: 2, connected: false, volume: 100, echo: 0, reverb: 0 },
      { ch: 3, connected: false, volume: 100, echo: 0, reverb: 0 }
    ],
    masterVolume: 100,
    masterMute: false,
    masterBass: 0,      // -100..100 (0 = netral)
    masterTreble: 0,
    screenMic: { on: false, volume: 100, echo: 0, reverb: 0 },

    // mic
    mic: {
      on: false,
      code: null,
      channel: null,
      volume: 100,
      echo: 0,
      reverb: 0,
      agc: true,
      limiter: true,
      mute: false
    },

    // peer
    screenPeer: null,
    micPeer: null,
    micConn: null,              // DataConnection ke layar
    connPath: "-",
    lan: { server: false, ip: "", port: LAN_PORT }
  };

  /* ── preferensi ── */
  function loadPrefs() {
    try {
      state.theme = localStorage.getItem(KEYS.theme) || "senja";
      state.lang = localStorage.getItem(KEYS.lang) || "id";
      // Selalu mulai otomatis agar perangkat tidak nyangkut di mode manual berbeda.
      state.connMode = "auto";
      state.lanHost = localStorage.getItem(KEYS.lanHost) || "";
      state.roomCode = localStorage.getItem(KEYS.room) || null;
      const fx = JSON.parse(localStorage.getItem(KEYS.micFx) || "null");
      if (fx) Object.assign(state.mic, fx);
      const ch = JSON.parse(localStorage.getItem(KEYS.chFx) || "null");
      if (Array.isArray(ch) && ch.length === 3) {
        ch.forEach((v, i) => {
          state.micChannels[i].volume = v.volume ?? 100;
          state.micChannels[i].echo = v.echo ?? 0;
          state.micChannels[i].reverb = v.reverb ?? 0;
        });
      }
      const smf = JSON.parse(localStorage.getItem(KEYS.screenMicFx) || "null");
      if (smf) {
        state.screenMic.volume = smf.volume ?? 100;
        state.screenMic.echo = smf.echo ?? 0;
        state.screenMic.reverb = smf.reverb ?? 0;
      }
      const mf = JSON.parse(localStorage.getItem(KEYS.masterFx) || "null");
      if (mf) {
        state.masterBass = mf.bass ?? 0;
        state.masterTreble = mf.treble ?? 0;
      }
    } catch (_) {}
  }
  function savePref(key, value) {
    try {
      if (typeof value === "object") localStorage.setItem(key, JSON.stringify(value));
      else localStorage.setItem(key, value);
    } catch (_) {}
  }
  function saveChannelFx() {
    savePref(KEYS.chFx, state.micChannels.map((c) => ({ volume: c.volume, echo: c.echo, reverb: c.reverb })));
    const s = state.screenMic;
    savePref(KEYS.screenMicFx, { volume: s.volume, echo: s.echo || 0, reverb: s.reverb || 0 });
  }
  function saveMasterFx() {
    savePref(KEYS.masterFx, { bass: state.masterBass, treble: state.masterTreble });
  }
  function saveMicFx() {
    const m = state.mic;
    savePref(KEYS.micFx, { volume: m.volume, echo: m.echo, reverb: m.reverb, agc: m.agc, limiter: m.limiter, mute: m.mute });
  }

  /* ── tema ── */
  function applyTheme(theme) {
    const t = ["senja", "dark", "elegan"].includes(theme) ? theme : "senja";
    state.theme = t;
    document.documentElement.dataset.theme = t;
    savePref(KEYS.theme, t);
    syncSeg("theme", t);
  }

  /* ── segmented control ── */
  function syncSeg(group, value) {
    $$(`.seg[data-group="${group}"] button`).forEach((b) => {
      b.classList.toggle("is-active", b.dataset.value === value);
    });
  }

  /* ── kode room ── */
  function randomCode(len) {
    let out = "";
    const buf = new Uint8Array(len);
    (window.crypto || window.msCrypto).getRandomValues(buf);
    for (let i = 0; i < len; i++) out += ROOM_ALPHABET[buf[i] % ROOM_ALPHABET.length];
    return out;
  }
  function ensureRoomCode() {
    if (!state.roomCode || state.roomCode.length < 6) {
      state.roomCode = randomCode(6);
      savePref(KEYS.room, state.roomCode);
    }
    return state.roomCode;
  }
  function normalizeRoomCode(raw) {
    const s = String(raw || "").trim().toUpperCase();
    const m = s.match(/RK-?SCREEN-?([2-9A-HJ-NP-Z]{6})/i) || s.match(/([2-9A-HJ-NP-Z]{6})/);
    return m ? m[1] : null;
  }

  /* ── utilitas ── */
  let toastTimer = null;
  function toast(msg, isError, duration) {
    const el = $("[data-toast]");
    if (!el) return;
    el.textContent = msg;
    el.classList.toggle("is-error", !!isError);
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), duration || 3200);
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    const s = Math.floor(sec % 60);
    const m = Math.floor((sec / 60) % 60);
    const h = Math.floor(sec / 3600);
    const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
    return (h > 0 ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
  }

  /* ── URL publik (untuk QR — harus tetap menunjuk URL publik di dalam shell) ── */
  function publicBase() {
    const host = location.hostname;
    if (host === "appassets.androidplatform.net" || host === "app.local" || location.protocol === "file:") {
      return "https://riacaya.github.io/karaokeria/";
    }
    return location.origin + location.pathname;
  }

  function nativeRkLanHost() {
    try {
      const wv = window.chrome && window.chrome.webview;
      return wv && wv.hostObjects ? wv.hostObjects.RKLAN : null;
    } catch (_) { return null; }
  }

  function lanAvailable() {
    if (window.RKLAN) return true;
    if (nativeRkLanHost()) return true;
    try {
      const h = location.hostname;
      return location.protocol === "http:" && !!h && h !== "localhost" && h !== "127.0.0.1" && !location.host.endsWith("github.io");
    } catch (_) { return false; }
  }

  /* Wi-Fi Direct membutuhkan bridge native; browser biasa hanya memakai PeerJS/TURN. */
  function wifiDirectAvailable() {
    let bridge = null;
    try { bridge = window.RKLAN || nativeRkLanHost(); } catch (_) { bridge = null; }
    return !!bridge && typeof bridge.startWifiDirect === "function";
  }

  function lanHostDefault() {
    try {
      const h = location.hostname;
      if (location.protocol === "http:" && h && h !== "localhost" && h !== "127.0.0.1" && !location.host.endsWith("github.io")) return h;
    } catch (_) {}
    return state.lanHost || "";
  }

  window.RK = {
    $, $$, KEYS, APP_VERSION, ROOM_ALPHABET, SCREEN_PEER_PREFIX, LAN_PORT,
    state, loadPrefs, savePref, saveChannelFx, saveMasterFx, saveMicFx,
    applyTheme, syncSeg, randomCode, ensureRoomCode, normalizeRoomCode,
    toast, fmtTime, publicBase, lanAvailable, wifiDirectAvailable, lanHostDefault
  };
})();
