/* ═══════════════ main.js — boot & deep-link QR ═══════════════ */
(function () {
  "use strict";
  const { state, $, loadPrefs, applyTheme, syncSeg, i18n, ensureRoomCode, normalizeRoomCode, toast } = window.RK;

  function resumeAudio() {
    try { window.RK.audio.resumeAll(); } catch (_) {}
  }

  function handleDeepLink() {
    let params;
    try { params = new URLSearchParams(location.search); } catch (_) { return; }
    const micParam = params.get("mic");
    if (!micParam) return;
    const code = normalizeRoomCode(micParam);
    try { history.replaceState(null, "", location.pathname); } catch (_) {}
    if (!code) { toast(i18n.t("roomInvalid"), true); return; }

    state.mic.code = code;
    const ch = parseInt(params.get("ch"), 10);
    state.mic.channel = ch >= 1 && ch <= 3 ? ch : 1;
    const input = $("[data-room-input]");
    if (input) input.value = code;

    window.RK.ui.showView("mic");
    window.RK.ui.activateMic(code, state.mic.channel);
  }

  function boot() {
    loadPrefs();
    applyTheme(state.theme);
    ensureRoomCode();

    i18n.apply();
    syncSeg("theme", state.theme);
    syncSeg("lang", state.lang);
    syncSeg("conn", state.connMode);
    syncSeg("conn-mic", state.connMode);

    window.RK.playlist.loadSaved();
    window.RK.playlist.render();
    window.RK.playlist.bindControls();
    window.RK.micPanel.init();
    window.RK.ui.bind();
    window.RK.peer.updateScreenChips();
    window.RK.peer.updateMicChips();

    document.addEventListener("pointerdown", resumeAudio, { passive: true });
    document.addEventListener("keydown", resumeAudio, { once: true });

    handleDeepLink();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
