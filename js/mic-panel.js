/* ═══════════════ mic-panel.js — panel mic: grafik, kontrol, QR ═══════════════ */
(function () {
  "use strict";
  const { state, $, $$, toast, saveChannelFx, i18n } = window.RK;
  const A = window.RK.audio;

  function peerApi() { return window.RK.peer; }

  /* ── QR per channel ── */
  function renderQr() {
    for (let ch = 1; ch <= 3; ch++) {
      const box = document.querySelector('[data-ch-qr="' + ch + '"]');
      const code = document.querySelector('[data-ch-code="' + ch + '"]');
      if (code) code.textContent = state.roomCode || "------";
      if (!box) continue;
      try {
        const payload = peerApi().qrPayload(ch);
        const qr = window.qrcode(0, "M");
        qr.addData(payload);
        qr.make();
        box.innerHTML = qr.createSvgTag(4, 4);
      } catch (e) {
        box.innerHTML = '<span class="qr-placeholder">QR</span>';
      }
    }
  }

  /* ── Status koneksi channel ── */
  function setStatus(ch, on) {
    const label = document.querySelector('[data-ch-status="' + ch + '"]');
    if (label) {
      label.textContent = on ? i18n.t("connected") : i18n.t("waiting");
      label.classList.toggle("is-on", !!on);
      label.classList.toggle("is-live", !!on);
    }
    const card = document.querySelector('.channel-card[data-ch="' + ch + '"]');
    if (card) card.classList.toggle("is-idle", !on);
    const qrCard = document.querySelector('.qr-card[data-qr-ch="' + ch + '"]');
    if (qrCard) qrCard.classList.toggle("is-connected", !!on);
    const counts = $$("[data-panel-mic-count]");
    counts.forEach((c) => { c.textContent = peerApi().connectedCount() + "/3"; });
  }

  function refreshStatuses() {
    for (let ch = 1; ch <= 3; ch++) setStatus(ch, state.micChannels[ch - 1].connected);
  }

  /* ── Bar EQ idle agar kotak tidak kosong ── */
  function initEqBars() {
    for (let ch = 1; ch <= 3; ch++) {
      const eq = document.querySelector('[data-ch-eq="' + ch + '"]');
      if (eq && !eq.children.length) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 24; i++) frag.appendChild(document.createElement("span"));
        eq.appendChild(frag);
      }
      const card = document.querySelector('.channel-card[data-ch="' + ch + '"]');
      if (card) card.classList.add("is-idle");
    }
  }

  /* ── Kontrol volume / echo ── */
  function bind() {
    for (let ch = 1; ch <= 3; ch++) {
      const vol = document.querySelector('[data-ch-vol="' + ch + '"]');
      const volVal = document.querySelector('[data-ch-vol-val="' + ch + '"]');
      const echo = document.querySelector('[data-ch-echo="' + ch + '"]');
      const echoVal = document.querySelector('[data-ch-echo-val="' + ch + '"]');
      const m = state.micChannels[ch - 1];

      if (vol) {
        vol.value = m.volume;
        if (volVal) volVal.textContent = m.volume + "%";
        vol.addEventListener("input", () => {
          m.volume = +vol.value;
          if (volVal) volVal.textContent = m.volume + "%";
          A.setChannelVolume(ch, m.volume);
          saveChannelFx();
        });
      }
      if (echo) {
        echo.value = m.echo;
        if (echoVal) echoVal.textContent = m.echo + "%";
        echo.addEventListener("input", () => {
          m.echo = +echo.value;
          if (echoVal) echoVal.textContent = m.echo + "%";
          A.setChannelEcho(ch, m.echo);
          saveChannelFx();
        });
      }

      const copy = document.querySelector('[data-ch-copy="' + ch + '"]');
      if (copy) {
        copy.addEventListener("click", async () => {
          const payload = peerApi().qrPayload(ch);
          try {
            await navigator.clipboard.writeText(payload);
            toast(i18n.t("copied"));
          } catch (_) {
            try {
              const ta = document.createElement("textarea");
              ta.value = payload;
              document.body.appendChild(ta);
              ta.select();
              document.execCommand("copy");
              ta.remove();
              toast(i18n.t("copied"));
            } catch (e) {
              toast(i18n.t("copyFail"), true);
            }
          }
        });
      }
    }

    const masterVol = $("[data-master-vol]");
    const masterVal = $("[data-master-vol-val]");
    if (masterVol) {
      masterVol.value = state.masterVolume;
      if (masterVal) masterVal.textContent = state.masterVolume + "%";
      masterVol.addEventListener("input", () => {
        state.masterVolume = +masterVol.value;
        if (masterVal) masterVal.textContent = state.masterVolume + "%";
        A.setMasterVolume(state.masterVolume);
      });
    }
    const masterMute = $("[data-master-mute]");
    if (masterMute) {
      masterMute.setAttribute("aria-pressed", String(state.masterMute));
      masterMute.addEventListener("click", () => {
        state.masterMute = !state.masterMute;
        masterMute.setAttribute("aria-pressed", String(state.masterMute));
        A.setMasterMute(state.masterMute);
      });
    }
  }

  function init() {
    initEqBars();
    renderQr();
    refreshStatuses();
    bind();
    i18n.onLangChange(() => { refreshStatuses(); renderQr(); });
  }

  window.RK.micPanel = { init, renderQr, setStatus, refreshStatuses };
})();
