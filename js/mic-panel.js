/* ═══════════════ mic-panel.js — panel mic: grafik, kontrol, QR ═══════════════ */
(function () {
  "use strict";
  const { state, $, $$, toast, saveChannelFx, saveMasterFx, i18n } = window.RK;
  const A = window.RK.audio;
  let masterViz = null;
  const channelViz = {};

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
      label.textContent = ch === 4 ? (on ? "aktif" : "nonaktif") : (on ? i18n.t("connected") : i18n.t("waiting"));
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
    setStatus(4, state.screenMic.on);
    const toggle = $("[data-screen-mic-toggle]");
    if (toggle) {
      toggle.setAttribute("aria-pressed", String(state.screenMic.on));
      const label = state.screenMic.on ? "Nonaktifkan mic layar" : "Aktifkan mic layar";
      toggle.setAttribute("aria-label", label);
      toggle.title = label;
    }
    ensureMasterViz();
    ensureChannelVizs();
  }

  /* ── Bar EQ idle agar kotak tidak kosong ── */
  function initEqBars() {
    for (let ch = 1; ch <= 4; ch++) {
      const eq = document.querySelector('[data-ch-eq="' + ch + '"]');
      if (eq && !eq.children.length) {
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 48; i++) frag.appendChild(document.createElement("span"));
        eq.appendChild(frag);
      }
      const card = document.querySelector('.channel-card[data-ch="' + ch + '"]');
      if (card) card.classList.add("is-idle");
    }
    const master = $("[data-master-eq]");
    if (master && !master.children.length) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < 32; i++) frag.appendChild(document.createElement("span"));
      master.appendChild(frag);
    }
  }

  function ensureMasterViz() {
    if (masterViz) return;
    masterViz = A.startVisualizer($("[data-master-eq]"), A.masterAnalyser(), { count: 32 });
  }

  function ensureChannelVizs() {
    for (let ch = 1; ch <= 4; ch++) {
      if (channelViz[ch]) continue;
      const container = document.querySelector('[data-ch-eq="' + ch + '"]');
      const analyser = A.channelAnalyser ? A.channelAnalyser(ch) : null;
      if (!container || !analyser) continue;
      channelViz[ch] = A.startVisualizer(container, analyser, { count: 48, mirror: true });
    }
  }

  // Range yang diputar secara visual tidak selalu menerima drag vertikal di
  // Chrome. Hitung nilai langsung dari posisi pointer agar mouse dan sentuhan
  // selalu menggerakkan slider sesuai arah bawah → atas.
  function bindVerticalRanges() {
    $$(".vertical-range").forEach((range) => {
      const setFromPointer = (event) => {
        const rect = range.getBoundingClientRect();
        const y = Math.max(rect.top, Math.min(rect.bottom, event.clientY));
        const ratio = 1 - ((y - rect.top) / Math.max(1, rect.height));
        const min = Number(range.min);
        const max = Number(range.max);
        const step = Number(range.step) || 1;
        const value = Math.round((min + (max - min) * ratio) / step) * step;
        range.value = String(Math.max(min, Math.min(max, value)));
        range.dispatchEvent(new Event("input", { bubbles: true }));
      };
      range.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        range.setPointerCapture?.(event.pointerId);
        setFromPointer(event);
      });
      range.addEventListener("pointermove", (event) => {
        if (range.hasPointerCapture?.(event.pointerId)) setFromPointer(event);
      });
    });
  }

  /* ── Kontrol volume / echo ── */
  function bind() {
    for (let ch = 1; ch <= 4; ch++) {
      const vol = document.querySelector('[data-ch-vol="' + ch + '"]');
      const volVal = document.querySelector('[data-ch-vol-val="' + ch + '"]');
      const m = ch <= 3 ? state.micChannels[ch - 1] : state.screenMic;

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

    // FX mic (layar) - bass/treble/echo/reverb
    const fxDefs = [
      ["bass", "[data-micfx-bass]", "[data-micfx-bass-val]", -10, 10],
      ["treble", "[data-micfx-treble]", "[data-micfx-treble-val]", -10, 10],
      ["echo", "[data-micfx-echo]", "[data-micfx-echo-val]", 0, 100],
      ["reverb", "[data-micfx-reverb]", "[data-micfx-reverb-val]", 0, 100],
    ];
    fxDefs.forEach(([key, sel, outSel]) => {
      const el = document.querySelector(sel);
      const out = document.querySelector(outSel);
      if (!el) return;
      const v = (state.micFx && typeof state.micFx[key] === "number") ? state.micFx[key] : 0;
      el.value = String(v);
      if (out) out.textContent = String(v);
      el.addEventListener("input", () => {
        if (!state.micFx) state.micFx = { bass:0, treble:0, echo:0, reverb:0 };
        state.micFx[key] = +el.value;
        if (out) out.textContent = String(el.value);
        try { A.setMicFx(state.micFx); } catch (_) {}
        try { window.RK.saveMicFx(); } catch (_) {}
      });
    });
    try { A.setMicFx(state.micFx); } catch (_) {}

    const localToggle = $("[data-screen-mic-toggle]");
    if (localToggle) {
      localToggle.addEventListener("click", async () => {
        try {
          if (state.screenMic.on) {
            A.stopScreenMic();
            state.screenMic.on = false;
          } else {
            // Peringatan rute audio: headset kabel terpasang biasanya mengambil alih output (termasuk Bluetooth) di Android.
            try {
              const route = window.RKAudioRoute && JSON.parse(window.RKAudioRoute.getRouteInfo() || "{}");
              if (route && route.wiredHeadset && route.bluetoothOutput) {
                toast("Headset kabel terdeteksi: di Android output audio bisa pindah ke headset kabel, bukan Bluetooth. Agar musik tetap ke Bluetooth, gunakan HP lain sebagai Mic (jangan colok headset ke HP Layar).", true, 9000);
              } else if (route && route.wiredHeadset) {
                toast("Headset kabel terdeteksi. Jika ingin suara keluar ke Bluetooth, lepas headset kabel atau gunakan HP lain sebagai Mic.", true, 7000);
              }
            } catch (_) {}
            await A.startScreenMic();
            state.screenMic.on = true;
          }
          refreshStatuses();
        } catch (_) {
          toast("Izin mikrofon perangkat layar belum diberikan.", true, 7000);
        }
      });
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

    // EQ master: bass & treble (-100..100, 0 = netral)
    const fmtSigned = (v) => (v > 0 ? "+" : "") + v + "%";
    [["bass", "masterBass", "setMasterBass"], ["treble", "masterTreble", "setMasterTreble"]].forEach(([key, prop, fn]) => {
      const el = $("[data-master-" + key + "]");
      const val = $("[data-master-" + key + "-val]");
      if (!el) return;
      el.value = state[prop] || 0;
      if (val) val.textContent = fmtSigned(state[prop] || 0);
      el.addEventListener("input", () => {
        state[prop] = +el.value;
        if (val) val.textContent = fmtSigned(state[prop]);
        A[fn](state[prop]);
        saveMasterFx();
      });
    });
  }

  /* ── Tab Panel QR (MIC 1 / MIC 2 / MIC 3) ── */
  function bindQrTabs() {
    const tabs = document.querySelectorAll("[data-qr-tab]");
    if (!tabs.length) return;
    tabs.forEach((btn) => {
      btn.addEventListener("click", () => {
        tabs.forEach((b) => b.classList.toggle("is-active", b === btn));
        document.querySelectorAll("#qr-panel-overlay .qr-card").forEach((card) => {
          card.classList.toggle("is-active", card.dataset.qrCh === btn.dataset.qrTab);
        });
      });
    });
  }

  function init() {
    initEqBars();
    renderQr();
    refreshStatuses();
    bind();
    bindVerticalRanges();
    bindQrTabs();
    i18n.onLangChange(() => { refreshStatuses(); renderQr(); });
  }

  window.RK.micPanel = { init, renderQr, setStatus, refreshStatuses };
})();
