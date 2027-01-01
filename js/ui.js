/* ═══════════════ ui.js — view, overlay, menu, search, halaman mic, scan QR ═══════════════ */
(function () {
  "use strict";
  const { state, $, $$, toast, applyTheme, syncSeg, i18n, normalizeRoomCode, saveMicFx } = window.RK;
  const A = window.RK.audio;
  const t = i18n.t;

  const THEME_LABELS = { senja: "Senja", dark: "Dark", elegan: "Elegan" };
  const LANG_LABELS = { id: "🇮🇩 Indonesia", en: "🇬🇧 English" };

  /* nilai ringkas di pintasan menu */
  function updateMenuMeta() {
    const set = (sel, text) => { const el = $(sel); if (el) el.textContent = text; };
    set("[data-menu-theme-value]", THEME_LABELS[state.theme] || THEME_LABELS.senja);
    set("[data-menu-lang-value]", LANG_LABELS[state.lang] || LANG_LABELS.id);
    set("[data-menu-conn-value]", t(
      state.connMode === "internet" ? "connInternet" :
      state.connMode === "lan" ? "connLan" :
      state.connMode === "wifi-direct" ? "connWifiDirect" : "connAuto"
    ));
  }

  let micViz = null;
  let scan = { stream: null, timer: null, video: null };

  /* ══════════ View switching ══════════ */
  function showView(name) {
    if (state.view === name) return;

    if (state.view === "mic") {
      state.mic.on = false;
      window.RK.peer.stopMic(true);
      if (micViz) { micViz.stop(); micViz = null; }
      stopScan();
      closeOverlay("mic-sheet");
      syncMicOrb();
    }
    if (state.view === "screen") {
      window.RK.peer.stopScreen();
      if (state.screenMic.on) {
        A.stopScreenMic();
        state.screenMic.on = false;
      }
    }

    state.view = name;
    state.role = name === "role" ? null : name;
    $$(".view").forEach((v) => v.classList.toggle("is-active", v.dataset.view === name));
    document.getElementById("app-shell").dataset.view = name;

    if (name === "screen") {
      A.ensureMixer();
      window.RK.peer.startScreen();
      window.RK.micPanel.refreshStatuses();
      window.RK.playlist.render();
    }
    if (name === "mic") {
      window.RK.peer.updateMicChips();
      syncMicOrb();
    }
    window.RK.peer.updateScreenChips();
  }

  /* ══════════ Overlay ══════════ */
  function openOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove("hidden");
    el.setAttribute("aria-hidden", "false");
    if (id === "guide-overlay") {
      const f = $("[data-guide-frame]");
      if (f && f.src.indexOf("panduan.html") < 0) f.src = "panduan.html";
    }
    if (id === "mic-panel-overlay" || id === "qr-panel-overlay") window.RK.micPanel.renderQr();
    if (id === "delay-overlay") void runDelayTest();
  }
  function closeOverlay(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add("hidden");
    el.setAttribute("aria-hidden", "true");
    if (id === "scan-overlay") stopScan();
  }
  function closeTopOverlay() {
    const open = $$(".overlay:not(.hidden)");
    if (open.length) closeOverlay(open[open.length - 1].id);
  }

  /* ══════════ Halaman mic ══════════ */
  function syncMicOrb() {
    const orbs = $$("[data-mic-toggle]");
    const stateEl = $("[data-mic-orb-state]");
    const hint = $("[data-mic-hint]");
    const live = state.mic.on && !state.mic.mute;
    orbs.forEach((orb) => {
      orb.classList.toggle("is-live", live);
      orb.setAttribute("aria-pressed", String(live));
      orb.setAttribute("aria-label", live ? "Bisukan mic" : "Aktifkan mic");
    });
    if (hint) hint.classList.toggle("hidden", state.mic.on);
    const level = $("[data-mic-level]");
    if (level) level.classList.toggle("is-paused", !live);
    window.RK.peer.updateMicChips();
  }

  function startMicViz() {
    if (micViz) micViz.stop();
    micViz = A.startVisualizer($("[data-mic-level]"), A.micAnalyser(), { count: 64, mirror: true });
  }

  /* ── Test Delay panel ── */
  let lastDelayResult = null;
  function delayMs(v) { return typeof v === "number" && isFinite(v) ? Math.round(v * 10) / 10 + " ms" : "—"; }
  function setDelayText(sel, text) { const el = $(sel); if (el) el.textContent = text; }

  async function runDelayTest() {
    const chInput = $("[data-delay-channel]");
    const ch = Math.max(1, Math.min(3, parseInt(chInput ? chInput.value : "1", 10) || 1));
    setDelayText("[data-delay-status]", "Mengecek…");
    try {
      const peer = window.RK.peer;
      const result = peer && peer.estimateSync ? await peer.estimateSync(ch) : { estimateMs: 0, rttMs: 0, jitterMs: 0, source: "none" };
      lastDelayResult = result;
      const m = state.micChannels[ch - 1];
      const connected = !!(m && m.connected);
      const sourceLabel = result.source === "lan" ? "LAN" : result.source === "webrtc" ? (state.connPath || "WebRTC") : "belum ada data";
      setDelayText("[data-delay-status]", connected ? (sourceLabel + " · terhubung") : "mic belum terhubung");
      setDelayText("[data-delay-path]", state.connPath || (connected ? sourceLabel : "—"));
      if (result.source === "none") {
        setDelayText("[data-delay-rtt]", "—");
        setDelayText("[data-delay-jitter]", "—");
        setDelayText("[data-delay-estimate]", "—");
      } else {
        setDelayText("[data-delay-rtt]", delayMs(result.rttMs || 0));
        setDelayText("[data-delay-jitter]", delayMs(result.jitterMs || 0));
        setDelayText("[data-delay-estimate]", delayMs(result.estimateMs || 0));
      }
      let audioOut = {};
      try { audioOut = A.outputStats ? A.outputStats() : {}; } catch (_) { audioOut = {}; }
      setDelayText("[data-delay-audio-latency]", typeof audioOut.outputLatencyMs === "number" ? delayMs(audioOut.outputLatencyMs) : "tidak tersedia");
      setDelayText("[data-delay-audio-base]", typeof audioOut.baseLatencyMs === "number" ? delayMs(audioOut.baseLatencyMs) : "tidak tersedia");
      setDelayText("[data-delay-note]", result.source === "none"
        ? "Pilih mic yang sudah `terhubung`; belum ada statistik WebRTC."
        : "Perkiraan `RTT/2 + jitter`; total tap→speaker perlu pengukuran rekaman kedua. Audio output latency hanya komponen output `AudioContext`, bukan HTML/OS output.");
    } catch (_) {
      lastDelayResult = null;
      setDelayText("[data-delay-status]", "gagal membaca");
      setDelayText("[data-delay-note]", "Tidak bisa membaca statistik koneksi.");
    }
  }

  function applyDelayTest() {
    if (!lastDelayResult || lastDelayResult.source === "none") { toast("Belum ada data latency. Tekan Cek Latency dulu.", true); return; }
    const ms = Math.round(Math.max(0, Math.min(500, lastDelayResult.estimateMs || 0)));
    if (window.RK.playlist && window.RK.playlist.setMusicSync) window.RK.playlist.setMusicSync(ms);
    toast("Sync Delay diisi perkiraan " + ms + " ms.");
  }

  function bindDelayTest() {
    const run = $("[data-delay-run]");
    if (run) run.addEventListener("click", runDelayTest);
    const apply = $("[data-delay-apply]");
    if (apply) apply.addEventListener("click", applyDelayTest);
    const reset = $("[data-delay-reset]");
    if (reset) reset.addEventListener("click", () => { if (window.RK.playlist) window.RK.playlist.setMusicSync(0); });
    const chInput = $("[data-delay-channel]");
    if (chInput) chInput.addEventListener("change", runDelayTest);
  }

  async function activateMic(code, ch) {
    const ok = await window.RK.peer.startMic(code, ch || state.mic.channel || 1, false);
    if (ok) {
      state.mic.on = true;
      startMicViz();
    } else {
      state.mic.on = false;
    }
    syncMicOrb();
    return ok;
  }

  /* Auto connect: discovery (Wi-Fi Direct/LAN) -> kode tersimpan -> Internet -> scan QR. */
  let micAutoConnecting = false;
  async function maybeAutoConnectLan() {
    if (micAutoConnecting || state.mic.on) return false;
    const hasLan = window.RK.lanAvailable && window.RK.lanAvailable();
    const savedCode = normalizeRoomCode(state.mic.code || "");
    const savedHost = (state.lanHost || window.RK.lanHostDefault() || "").trim();

    try {
      // 1) Native/LAN: temukan layar via discovery untuk dapat kode+host terbaru.
      if (hasLan && window.RK.peer && window.RK.peer.findLanScreen && state.connMode !== "internet") {
        window.RK.peer.logMic("Mencari layar...");
        const found = await window.RK.peer.findLanScreen(savedCode ? 2500 : 5000);
        if (found && found.room && !state.mic.on) {
          micAutoConnecting = true;
          state.lanHost = found.host;
          window.RK.savePref(window.RK.KEYS.lanHost, state.lanHost);
          const hostInput = $("[data-lan-host-input]");
          if (hostInput) hostInput.value = state.lanHost;
          state.mic.code = found.room;
          const roomInput = $("[data-room-input]");
          if (roomInput) roomInput.value = found.room;
          window.RK.syncSeg("conn", "auto");
          window.RK.syncSeg("conn-mic", "auto");
          updateMenuMeta();
          window.RK.peer.logMic("Layar ditemukan. Menyambungkan...");
          try { return await activateMic(found.room, state.mic.channel || 1); }
          finally { micAutoConnecting = false; }
        }
      }

      // 2) Ada kode tersimpan? sambungkan otomatis lewat rantai prioritas.
      if (savedCode && !state.mic.on) {
        micAutoConnecting = true;
        try {
          if (savedHost) {
            state.lanHost = savedHost;
            window.RK.savePref(window.RK.KEYS.lanHost, state.lanHost);
            const hostInput = $("[data-lan-host-input]");
            if (hostInput) hostInput.value = savedHost;
          }
          const roomInput = $("[data-room-input]");
          if (roomInput) roomInput.value = savedCode;
          window.RK.peer.logMic("Menyambungkan otomatis...");
          return await activateMic(savedCode, state.mic.channel || 1);
        } finally {
          micAutoConnecting = false;
        }
      }

      // 3) Tidak ada kode: tetap coba Wi-Fi Direct/LAN native (seperti Dual Phone Recorder), lalu minta QR.
      const hasWd = window.RK.wifiDirectAvailable && window.RK.wifiDirectAvailable();
      if ((hasLan || hasWd) && !state.mic.on) {
        micAutoConnecting = true;
        try {
          window.RK.peer.logMic("Mencoba Wi-Fi Direct/LAN...");
          return await activateMic("", state.mic.channel || 1);
        } finally {
          micAutoConnecting = false;
        }
      }

      window.RK.peer.logMic("Scan QR layar untuk terhubung.");
      return false;
    } catch (_) {
      return false;
    }
  }
  async function toggleMic() {
    if (!state.mic.on) {
      // Tombol tengah tidak memulai koneksi atau membuka pengaturan. Koneksi
      // dipilih dari tombol QR; setelah terhubung tombol ini hanya ON/bisu.
      toast("Scan QR terlebih dahulu untuk menghubungkan mic.", true, 5000);
      return;
    } else {
      state.mic.mute = !state.mic.mute;
      A.setMicMute(state.mic.mute);
      saveMicFx();
      syncMicOrb();
    }
  }

  /* ══════════ Scan QR ══════════ */
  async function startScan() {
    const overlay = document.getElementById("scan-overlay");
    const video = $("[data-scan-video]");
    const err = $("[data-scan-error]");
    err.textContent = "";
    overlay.classList.remove("hidden");
    overlay.setAttribute("aria-hidden", "false");
    try {
      try {
        const permission = await navigator.permissions.query({ name: "camera" });
        if (permission.state === "denied") throw new DOMException("Izin kamera diblokir", "NotAllowedError");
        if (permission.state === "prompt") toast("Izinkan kamera pada notifikasi browser untuk memindai QR.", false, 7000);
      } catch (e) {
        if (e && e.name === "NotAllowedError") throw e;
      }
      scan.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      video.srcObject = scan.stream;
      await video.play().catch(() => {});
      scan.video = video;
      pollScan();
    } catch (e) {
      const denied = e && (e.name === "NotAllowedError" || e.name === "SecurityError");
      err.textContent = denied ? "Izin kamera diblokir. Aktifkan di pengaturan browser, lalu coba lagi." : "Kamera tidak tersedia";
      toast(err.textContent, true, 7000);
    }
  }

  function detectQrFrame(video) {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (!w || !h) return null;
    if (window.BarcodeDetector) return null; // pakai detector native di poll
    const canvas = detectQrFrame.canvas || (detectQrFrame.canvas = document.createElement("canvas"));
    const scale = Math.min(1, 640 / w);
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (!window.jsQR) return null;
    const code = window.jsQR(img.data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
    return code ? code.data : null;
  }

  let nativeDetector = null;
  async function pollScan() {
    if (!scan.stream) return;
    const video = scan.video;
    let raw = null;
    try {
      if (window.BarcodeDetector) {
        if (!nativeDetector) nativeDetector = new BarcodeDetector({ formats: ["qr_code"] });
        const codes = await nativeDetector.detect(video);
        if (codes.length) raw = codes[0].rawValue;
      } else {
        raw = detectQrFrame(video);
      }
    } catch (_) {}
    if (raw) {
      const parsed = parseQrPayload(raw);
      if (parsed) { applyScan(parsed.code, parsed.ch, parsed.host); return; }
    }
    scan.timer = setTimeout(pollScan, 250);
  }

  function parseQrPayload(raw) {
    const s = String(raw);
    if (s.indexOf("mic=") >= 0) {
      try {
        const url = new URL(s, location.href);
        const code = normalizeRoomCode(url.searchParams.get("mic"));
        const ch = parseInt(url.searchParams.get("ch"), 10) || 1;
        const host = (url.searchParams.get("host") || "").trim();
        if (code) return { code, ch: ch >= 1 && ch <= 3 ? ch : 1, host };
      } catch (_) {}
    }
    const code = normalizeRoomCode(s);
    return code ? { code, ch: state.mic.channel || 1 } : null;
  }

  function applyScan(code, ch, host) {
    stopScan();
    closeOverlay("scan-overlay");
    const input = $("[data-room-input]");
    if (input) input.value = code;
    state.mic.channel = ch;
    if (host) {
      state.lanHost = host;
      window.RK.savePref(window.RK.KEYS.lanHost, host);
      const hostInput = $("[data-lan-host-input]");
      if (hostInput) hostInput.value = host;
    }
    activateMic(code, ch);
  }

  function stopScan() {
    if (scan.timer) { clearTimeout(scan.timer); scan.timer = null; }
    if (scan.stream) {
      scan.stream.getTracks().forEach((tr) => tr.stop());
      scan.stream = null;
    }
    if (scan.video) { try { scan.video.srcObject = null; } catch (_) {} scan.video = null; }
  }

  /* ══════════ Search YouTube ══════════ */
  async function runSearch(input, btn, closeAfter) {
    const q = input.value.trim();
    if (!q) return;
    btn.classList.add("is-busy");
    try {
      const items = await window.RK.youtube.searchYouTube(q, { limit: 15 });
      window.RK.playlist.replace(items);
      if (closeAfter) closeOverlay("search-overlay");
    } catch (e) {
      window.RK.playlist.replace([]);
      toast(e.message === "no-results" ? t("noResults") : t("searchError"), true);
    } finally {
      btn.classList.remove("is-busy");
    }
  }

  function bindSearch() {
    const input = $("[data-yt-input]");
    const btn = $("[data-yt-search]");
    btn.addEventListener("click", () => runSearch(input, btn, false));
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(input, btn, false); });

    const panelInput = $("[data-yt-panel-input]");
    const panelBtn = $("[data-yt-panel-search]");
    $$("[data-search-panel-open]").forEach((button) => button.addEventListener("click", () => {
      openOverlay("search-overlay");
      setTimeout(() => panelInput && panelInput.focus(), 0);
    }));
    panelBtn.addEventListener("click", () => runSearch(panelInput, panelBtn, true));
    panelInput.addEventListener("keydown", (e) => { if (e.key === "Enter") runSearch(panelInput, panelBtn, true); });
  }

  /* ══════════ Buka file / URL ══════════ */
  function bindFileUrl() {
    const fileInput = $("[data-file-input]");
    fileInput.addEventListener("change", () => {
      const files = Array.from(fileInput.files || []);
      if (!files.length) return;
      const items = files.map((f) => ({
        type: "file",
        url: URL.createObjectURL(f),
        title: f.name.replace(/\.[^.]+$/, ""),
        uploader: "File lokal",
        duration: null
      }));
      const first = window.RK.state.playlist.length;
      window.RK.playlist.add(items, window.RK.state.playlist.length === 0);
      toast(items.length + " " + t("filesAdded"));
      fileInput.value = "";
    });

    // Buka Playlist (.m3u / .m3u8 / .json / teks daftar tautan)
    const plInput = $("[data-playlist-input]");
    const makePlItem = (title, url, uploader) => {
      const vid = window.RK.youtube.extractVideoId(url);
      if (vid) return { type: "yt", videoId: vid, title: title || "YouTube · " + vid, uploader: uploader || "YouTube", image: "", duration: null };
      return { type: "file", url, title: title || url, uploader: uploader || "Playlist", duration: null };
    };
    plInput.addEventListener("change", async () => {
      const files = Array.from(plInput.files || []);
      if (!files.length) return;
      const items = [];
      for (const f of files) {
        try {
          const text = await f.text();
          if (f.name.toLowerCase().endsWith(".json")) {
            const data = JSON.parse(text);
            const arr = Array.isArray(data) ? data : (Array.isArray(data && data.items) ? data.items : []);
            arr.forEach((it) => {
              if (!it) return;
              if (typeof it === "string") items.push(makePlItem(it, it));
              else if (it.url || it.videoId) {
                const url = it.url || ("https://www.youtube.com/watch?v=" + it.videoId);
                items.push(makePlItem(it.title || url, url, it.uploader));
              }
            });
          } else {
            let pending = null;
            for (const raw of text.split(/\r?\n/)) {
              const line = raw.trim();
              if (!line) continue;
              if (/^#EXTINF/i.test(line)) {
                const i = line.indexOf(",");
                pending = i >= 0 ? line.slice(i + 1).trim() : null;
              } else if (line.charAt(0) !== "#") {
                items.push(makePlItem(pending || line, line));
                pending = null;
              }
            }
          }
        } catch (_) {}
      }
      plInput.value = "";
      if (!items.length) { toast(t("playlistNoTrack"), true); return; }
      window.RK.playlist.add(items, window.RK.state.playlist.length === 0);
      toast(items.length + " " + t("playlistAdded"));
    });

    const urlInput = $("[data-url-input]");
    const go = async () => {
      const v = urlInput.value.trim();
      if (!v) return;
      const vid = window.RK.youtube.extractVideoId(v);
      const plId = window.RK.youtube.extractPlaylistId ? window.RK.youtube.extractPlaylistId(v) : "";

      // URL playlist YouTube (tanpa video id)
      if (!vid && plId) {
        toast("Memuat playlist YouTube...", false, 2000);
        try {
          const res = await window.RK.youtube.fetchPlaylist(plId, { limit: 200 });
          const items = (res && res.items) ? res.items : [];
          if (!items.length) { toast(t("playlistNoTrack"), true); return; }
          window.RK.playlist.replace(items);
          closeOverlay("url-overlay");
          urlInput.value = "";
          toast(items.length + " " + t("playlistAdded"));
        } catch (_) {
          toast(t("searchError"), true);
        }
        return;
      }

      if (vid) {
        const item = { type: "yt", videoId: vid, title: "YouTube - " + vid, uploader: "YouTube", image: "", duration: null };
        // ambil judul via oEmbed (tanpa API key)
        fetch("https://www.youtube.com/oembed?url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + vid) + "&format=json")
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => {
            if (j && j.title) {
              item.title = j.title;
              item.uploader = j.author_name || "YouTube";
              window.RK.playlist.render();
            }
          })
          .catch(() => {});
        window.RK.playlist.add([item], true);
        closeOverlay("url-overlay");
        urlInput.value = "";
      } else if (/^https?:\/\//i.test(v)) {
        const item = { type: "file", url: v, title: decodeURIComponent((v.split("/").pop() || v).split("?")[0]) || v, uploader: "URL", duration: null };
        window.RK.playlist.add([item], true);
        closeOverlay("url-overlay");
        urlInput.value = "";
      } else {
        toast(t("linkInvalid"), true);
      }
    };
    $("[data-url-go]").addEventListener("click", go);
    urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  }

  /* ══════════ Pengaturan mic (sheet) ══════════ */
  function bindMicSheet() {
    const m = state.mic;
    const vol = $("[data-mic-volume]");
    const volVal = $("[data-mic-volume-value]");
    const agc = $("[data-mic-agc]");
    const lim = $("[data-mic-limiter]");
    const echo = $("[data-mic-echo-level]");
    const echoVal = $("[data-mic-echo-value]");
    const rev = $("[data-mic-reverb-level]");
    const revVal = $("[data-mic-reverb-value]");

    vol.value = m.volume; volVal.textContent = m.volume + "%";
    agc.setAttribute("aria-pressed", String(m.agc));
    lim.setAttribute("aria-pressed", String(m.limiter));
    echo.value = m.echo; echoVal.textContent = m.echo + "%";
    rev.value = m.reverb; revVal.textContent = m.reverb + "%";

    vol.addEventListener("input", () => {
      m.volume = +vol.value; volVal.textContent = m.volume + "%";
      A.setMicVolume(m.volume); saveMicFx();
    });
    agc.addEventListener("click", () => {
      m.agc = !m.agc; agc.setAttribute("aria-pressed", String(m.agc));
      A.setMicAgc(m.agc); saveMicFx();
    });
    lim.addEventListener("click", () => {
      m.limiter = !m.limiter; lim.setAttribute("aria-pressed", String(m.limiter));
      A.setMicLimiter(m.limiter); saveMicFx();
    });
    echo.addEventListener("input", () => {
      m.echo = +echo.value; echoVal.textContent = m.echo + "%";
      A.setMicEcho(m.echo); saveMicFx();
    });
    rev.addEventListener("input", () => {
      m.reverb = +rev.value; revVal.textContent = m.reverb + "%";
      A.setMicReverb(m.reverb); saveMicFx();
    });

    $("[data-room-connect]").addEventListener("click", () => {
      const input = $("[data-room-input]");
      const code = normalizeRoomCode(input.value);
      if (!code) { toast(t("roomInvalid"), true); return; }
      closeOverlay("mic-sheet");
      closeOverlay("mic-room-overlay");
      activateMic(code, state.mic.channel || 1);
    });
    $("[data-room-input]").addEventListener("keydown", (e) => {
      if (e.key === "Enter") $("[data-room-connect]").click();
    });
  }

  /* ══════════ Menu & seg ══════════ */
  function switchMicPanelTab(tab) {
    $$("[data-micpanel-tab]").forEach((b) => b.classList.toggle("is-active", b.dataset.micpanelTab === tab));
    $$("[data-micpanel-pane]").forEach((p) => p.classList.toggle("is-active", p.dataset.micpanelPane === tab));
  }

  function bindMenu() {
    $$("[data-micpanel-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchMicPanelTab(btn.dataset.micpanelTab));
    });
    $$("[data-menu-open], [data-menu-open-mic]").forEach((b) =>
      b.addEventListener("click", () => openOverlay("menu-overlay"))
    );
    $("[data-mic-panel-open]").addEventListener("click", () => { switchMicPanelTab("mic"); openOverlay("mic-panel-overlay"); });
    $("[data-qr-panel-open]").addEventListener("click", () => openOverlay("qr-panel-overlay"));
    $("[data-mic-settings]").addEventListener("click", () => openOverlay("mic-sheet"));
    const micFxOpen = $("[data-mic-fx-open]");
    if (micFxOpen) micFxOpen.addEventListener("click", () => openOverlay("mic-fx-overlay"));

    $$("[data-menu]").forEach((b) =>
      b.addEventListener("click", () => {
        const key = b.dataset.menu;
        if (key === "home") {
          closeOverlay("menu-overlay");
          closeOverlay("mic-sheet");
          showView("role");
        }
        else if (key === "file") { closeOverlay("menu-overlay"); $("[data-file-input]").click(); }
        else if (key === "url") { closeOverlay("menu-overlay"); openOverlay("url-overlay"); }
        else if (key === "playlist") { closeOverlay("menu-overlay"); $("[data-playlist-input]").click(); }
        else if (key === "mic") {
          closeOverlay("menu-overlay");
          if (state.role === "mic") openOverlay("mic-sheet");
          else { switchMicPanelTab("mic"); openOverlay("mic-panel-overlay"); }
        }
        else if (key === "qr") { closeOverlay("menu-overlay"); openOverlay("qr-panel-overlay"); }
        else if (key === "delay-test") { closeOverlay("menu-overlay"); switchMicPanelTab("delay"); openOverlay("mic-panel-overlay"); }
        else if (key === "mic-room") { closeOverlay("mic-sheet"); closeOverlay("mic-fx-overlay"); openOverlay("mic-room-overlay"); }
        else if (key === "mic-scan") { closeOverlay("mic-sheet"); startScan(); }
        else if (key === "mic-fx") { closeOverlay("mic-sheet"); closeOverlay("mic-room-overlay"); openOverlay("mic-fx-overlay"); }
        else if (key === "theme") { closeOverlay("menu-overlay"); closeOverlay("mic-sheet"); openOverlay("theme-overlay"); }
        else if (key === "lang") { closeOverlay("menu-overlay"); closeOverlay("mic-sheet"); openOverlay("lang-overlay"); }
        else if (key === "conn") { closeOverlay("menu-overlay"); closeOverlay("mic-sheet"); openOverlay("conn-overlay"); }
        else if (key === "guide") { closeOverlay("menu-overlay"); closeOverlay("mic-sheet"); openOverlay("guide-overlay"); }
        else if (key === "music-eq") { closeOverlay("menu-overlay"); switchMicPanelTab("eq"); openOverlay("mic-panel-overlay"); }
        else if (key === "sound-settings") {
          closeOverlay("menu-overlay");
          try {
            if (window.RKLAN && typeof window.RKLAN.openSoundSettings === "function") {
              window.RKLAN.openSoundSettings();
            } else {
              toast("Buka pengaturan suara Windows: Settings > System > Sound (Volume mixer / EQ).", false, 5000);
            }
          } catch (_) { toast("Buka pengaturan suara Windows secara manual.", true); }
        }
        else if (key === "about") { closeOverlay("menu-overlay"); closeOverlay("mic-sheet"); openOverlay("about-overlay"); }
      })
    );

    // penutup overlay
    $$("[data-overlay-close]").forEach((b) =>
      b.addEventListener("click", () => {
        const ov = b.closest(".overlay");
        if (ov) closeOverlay(ov.id);
      })
    );
    $("[data-scan-close]").addEventListener("click", () => closeOverlay("scan-overlay"));
    $$(".overlay").forEach((ov) =>
      ov.addEventListener("click", (e) => { if (e.target === ov) closeOverlay(ov.id); })
    );
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeTopOverlay(); });

    // seg tema / bahasa / koneksi
    $$('.seg[data-group="theme"] button').forEach((b) =>
      b.addEventListener("click", () => { applyTheme(b.dataset.value); updateMenuMeta(); })
    );
    $$('.seg[data-group="lang"] button').forEach((b) =>
      b.addEventListener("click", () => i18n.setLang(b.dataset.value))
    );
    const lanAvailable = window.RK.lanAvailable();
    const wifiDirectAvailable = window.RK.wifiDirectAvailable ? window.RK.wifiDirectAvailable() : false;
    const lanHostRow = $("[data-lan-host-row]");
    const lanHostInput = $("[data-lan-host-input]");
    const syncLanRow = () => {
      if (lanHostInput && !lanHostInput.value) lanHostInput.value = state.lanHost || window.RK.lanHostDefault() || "";
      if (lanHostRow) lanHostRow.hidden = !(lanAvailable && state.connMode !== "internet");
    };
    $$('.seg[data-group="conn"] button, .seg[data-group="conn-mic"] button').forEach((b) => {
      if (b.dataset.value === "lan" && !lanAvailable) {
        b.disabled = true;
        b.title = t("lanUnavailable");
      }
      if (b.dataset.value === "wifi-direct" && !wifiDirectAvailable) {
        b.disabled = true;
        b.title = t("wifiDirectUnavailable");
      }
      b.addEventListener("click", () => {
        if (b.dataset.value === "lan" && !lanAvailable) { toast(t("lanUnavailable"), true); return; }
        if (b.dataset.value === "wifi-direct" && !wifiDirectAvailable) { toast(t("wifiDirectUnavailable"), true); return; }
        const previousMode = state.connMode;
        state.connMode = b.dataset.value;
        window.RK.savePref(window.RK.KEYS.conn, state.connMode);
        syncSeg("conn", state.connMode);
        syncSeg("conn-mic", state.connMode);
        updateMenuMeta();
        syncLanRow();
        if (state.connMode === "wifi-direct" && previousMode !== "wifi-direct" && state.role === "screen") {
          window.RK.peer.restartScreenWifiDirect();
        } else if (state.connMode === "wifi-direct" && state.role === "screen" && !state.screenPeer) {
          window.RK.peer.startScreen();
        }
      });
    });
    if (lanHostInput) {
      lanHostInput.value = state.lanHost || window.RK.lanHostDefault() || "";
      lanHostInput.addEventListener("change", () => {
        state.lanHost = lanHostInput.value.trim();
        window.RK.savePref(window.RK.KEYS.lanHost, state.lanHost);
      });
    }
    const lanConnect = $("[data-lan-connect]");
    if (lanConnect) lanConnect.addEventListener("click", () => {
      const host = (lanHostInput ? lanHostInput.value : "").trim() || window.RK.lanHostDefault();
      state.lanHost = host;
      window.RK.savePref(window.RK.KEYS.lanHost, state.lanHost);
      state.connMode = "lan";
      window.RK.savePref(window.RK.KEYS.conn, state.connMode);
      syncSeg("conn", "lan");
      syncSeg("conn-mic", "lan");
      updateMenuMeta();
      syncLanRow();
      const code = normalizeRoomCode(($("[data-room-input]")?.value || state.mic.code || ""));
      activateMic(code || state.mic.code || state.roomCode || "", state.mic.channel || 1);
    });
    syncLanRow();

    updateMenuMeta();
  }

  /* ══════════ Bind halaman ══════════ */
  function bind() {
    // kartu peran
    $$("[data-role]").forEach((b) =>
      b.addEventListener("click", () => {
        if (b.dataset.role === "mic") {
          showView("mic");
          void maybeAutoConnectLan();
        } else {
          showView("screen");
        }
      })
    );
    $("[data-guide-open]").addEventListener("click", () => openOverlay("guide-overlay"));
    const audioUnlock = $("[data-audio-unlock]");
    if (audioUnlock) {
      audioUnlock.addEventListener("click", () => {
        A.enableNativeOutput().then((playing) => {
          if (playing) { audioUnlock.classList.add("hidden"); toast("Suara mic aktif."); }
          else toast("Browser masih memblokir suara. Periksa izin autoplay/audio situs ini.", true, 8000);
        });
      });
    }

    bindMenu();
    bindSearch();
    bindFileUrl();
    bindMicSheet();
    bindDelayTest();

    // halaman mic
    $$("[data-mic-toggle]").forEach((button) => button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      toggleMic();
    }));
    $("[data-mic-reconnect]").addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // Tombol kiri khusus menyegarkan koneksi tanpa mengubah status mute.
      if (state.mic.on) {
        window.RK.peer.reconnectMic();
        toast("Menyegarkan koneksi mic…");
      } else toast("Belum ada koneksi. Gunakan tombol Scan QR.", true, 5000);
    });
    $("[data-room-scan]").addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      startScan();
    });

    // Auto-connect saat layar ditemukan di LAN/P2P (native app).
    window.addEventListener("rk-lan-discovered", (ev) => {
      if (state.view !== "mic" || state.mic.on || micAutoConnecting) return;
      if (state.connMode === "internet") return;
      let d = ev.detail || {};
      if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { d = {}; } }
      if (d.app && d.app !== "ria-karaoke") return;
      if (d.role && d.role !== "screen") return;
      const host = String(d.host || d.ip || "").trim();
      const room = normalizeRoomCode(String(d.room || d.roomCode || d.code || ""));
      if (!host || !room) return;
      state.lanHost = host;
      window.RK.savePref(window.RK.KEYS.lanHost, host);
      const hostInput = $("[data-lan-host-input]");
      if (hostInput) hostInput.value = host;
      const roomInput = $("[data-room-input]");
      if (roomInput) roomInput.value = room;
      window.RK.peer.logMic("Layar ditemukan. Menyambungkan...");
      activateMic(room, state.mic.channel || 1);
    });

    i18n.onLangChange(() => {
      window.RK.playlist.render();
      syncMicOrb();
      window.RK.micPanel.refreshStatuses();
      updateMenuMeta();
    });
  }

  window.RK.ui = { showView, openOverlay, closeOverlay, bind, syncMicOrb, activateMic, maybeAutoConnectLan };
})();
