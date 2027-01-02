/* main.js - boot & deep-link QR */
(function () {
  "use strict";
  const { state, $, loadPrefs, applyTheme, syncSeg, i18n, ensureRoomCode, normalizeRoomCode, toast, APP_VERSION } = window.RK;

  function resumeAudio() {
    try { window.RK.audio.resumeAll(); } catch (_) {}
  }

  async function checkForUpdate() {
    try {
      const url = new URL("version.json", location.href);
      url.searchParams.set("t", Date.now());
      const res = await fetch(url.href, { cache: "no-store" });
      const info = await res.json();
      if (info && info.version && info.version !== APP_VERSION) {
        const nativeApp = !!window.RKLAN || /RiaKaraokeApp/i.test(navigator.userAgent || "");
        const message = nativeApp
          ? "Pembaruan tersedia. Unduh / pasang versi APK atau Windows terbaru."
          : "Pembaruan tersedia. Tutup lalu buka ulang aplikasi / refresh halaman.";
        toast(message, true, 12000);
      }
    } catch (_) {}
  }

  function handleDeepLink() {
    let params;
    try { params = new URLSearchParams(location.search); } catch (_) { return; }
    const micParam = params.get("mic");
    if (!micParam) return;

    const code = normalizeRoomCode(micParam);
    const hostParam = String(params.get("host") || params.get("lan") || "").trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
    const modeParam = (params.get("mode") || "").trim().toLowerCase();
    const ch = parseInt(params.get("ch"), 10);

    try { history.replaceState(null, "", location.pathname); } catch (_) {}
    if (!code) { toast(i18n.t("roomInvalid"), true); return; }

    state.mic.code = code;
    state.mic.channel = ch >= 1 && ch <= 3 ? ch : 1;

    if (hostParam) {
      state.lanHost = hostParam;
      window.RK.savePref(window.RK.KEYS.lanHost, hostParam);
      const hostInput = $("[data-lan-host-input]");
      if (hostInput) hostInput.value = hostParam;
    }

    // Host diketahui atau mode wifi-direct: pakai otomatis (Wi-Fi Direct lalu LAN cadangan).
    if (hostParam || modeParam === "wifi-direct" || modeParam === "p2p" || modeParam === "auto") {
      state.connMode = "wifi-direct";
    } else if (modeParam === "lan") {
      state.connMode = "lan";
    }
    window.RK.savePref(window.RK.KEYS.conn, state.connMode);
    window.RK.syncSeg("conn", state.connMode);
    window.RK.syncSeg("conn-mic", state.connMode);

    const input = $("[data-room-input]");
    if (input) input.value = code;

    window.RK.ui.showView("mic");
    window.RK.ui.activateMic(code, state.mic.channel);
  }

  function boot() {
    const safe = (name, fn) => { try { fn(); } catch (e) { console.error(name, e); try { window.RK.toast(name + ": " + (e && e.message ? e.message : e), true, 8000); } catch (_) {} } };
    safe("prefs", () => { loadPrefs(); applyTheme(state.theme); ensureRoomCode(); });
    safe("i18n", () => {
      i18n.apply();
      document.querySelectorAll("[data-app-version]").forEach((el) => { el.textContent = "v" + APP_VERSION + " · Web / APK / Windows"; });
      syncSeg("theme", state.theme);
      syncSeg("lang", state.lang);
      syncSeg("conn", state.connMode);
      syncSeg("conn-mic", state.connMode);
    });
    safe("playlist", () => { window.RK.playlist.loadSaved(); window.RK.playlist.render(); window.RK.playlist.bindControls(); });
    safe("micPanel", () => { window.RK.micPanel.init(); });
    safe("ui", () => { window.RK.ui.bind(); });
    safe("peer", () => { window.RK.peer.updateScreenChips(); window.RK.peer.updateMicChips(); });

    document.addEventListener("pointerdown", resumeAudio, { passive: true });
    document.addEventListener("keydown", resumeAudio, { once: true });
    setTimeout(checkForUpdate, 1200);
    setInterval(checkForUpdate, 60000);
    safe("deeplink", () => { handleDeepLink(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
