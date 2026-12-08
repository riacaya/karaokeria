/* ═══════════════ peer.js — koneksi WebRTC (PeerJS): layar ↔ 3 mic ═══════════════ */
(function () {
  "use strict";
  const { state, $, toast, ensureRoomCode, normalizeRoomCode, publicBase, randomCode, savePref, KEYS, i18n } = window.RK;
  const A = window.RK.audio;
  const SCREEN_ID = window.RK.SCREEN_PEER_PREFIX;

  /* ── ICE: STun + TURN (dari referensi RiaCast/DPR) ── */
  const STUN = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:global.stun.twilio.com:3478" }
  ];
  const TURN = [
    { urls: "turn:global.relay.metered.ca:80", username: "466494188ac3580fb1c6df34", credential: "f8Qc+SUXdyhuVIgB" },
    { urls: "turn:global.relay.metered.ca:443", username: "466494188ac3580fb1c6df34", credential: "f8Qc+SUXdyhuVIgB" },
    { urls: "turns:global.relay.metered.ca:443?transport=tcp", username: "466494188ac3580fb1c6df34", credential: "f8Qc+SUXdyhuVIgB" }
  ];
  function peerConfig() {
    return {
      debug: 0,
      config: {
        iceServers: state.connMode === "lan" ? [] : [...STUN, ...TURN],
        iceTransportPolicy: "all",
        iceCandidatePoolSize: 2
      }
    };
  }

  /* ══════════ UI chips ══════════ */
  function setChip(sel, text) { const el = $(sel); if (el) el.textContent = text; }
  function connectedCount() { return state.micChannels.filter((c) => c.connected).length; }

  function updateScreenChips() {
    setChip("[data-room-code]", state.roomCode || "------");
    const path = (state.connPath && state.connPath !== "—") ? state.connPath : "Belum terhubung";
    setChip("[data-conn-path]", path);
    setChip("[data-mic-count]", connectedCount() + "/3 mic");
    const panelCount = $("[data-panel-mic-count]");
    if (panelCount) panelCount.textContent = connectedCount() + "/3";
  }
  function updateMicChips() {
    const live = state.mic.on && !state.mic.mute;
    setChip("[data-mic-conn]", live ? i18n.t("micOn") : i18n.t("micOff"));
    const path = state.mic.on
      ? ((state.connPath && state.connPath !== "—") ? state.connPath : "Menyambungkan…")
      : "Belum terhubung";
    setChip("[data-mic-path]", path);
    const conn = $("[data-mic-conn]");
    if (conn) {
      conn.classList.toggle("is-live", live);
      conn.classList.toggle("is-muted", !live);
    }
  }
  function logMic(msg) { setChip("[data-mic-log]", msg || ""); }
  function micAccessMessage(err) {
    if (err && (err.name === "NotAllowedError" || err.name === "SecurityError")) return "Izin mikrofon diblokir. Aktifkan di pengaturan browser.";
    if (err && err.name === "NotFoundError") return "Mikrofon tidak ditemukan.";
    if (err && err.name === "NotReadableError") return "Mikrofon sedang dipakai aplikasi lain.";
    return "Mikrofon tidak dapat diakses.";
  }

  /* ══════════ Deteksi jalur koneksi (WebRTC vs TURN) ══════════ */
  function detectPath(pc) {
    if (!pc || !pc.getStats) return Promise.resolve("WebRTC");
    return pc.getStats().then(
      (stats) => {
        const pairs = [];
        const cands = {};
        stats.forEach((r) => {
          if (r.type === "candidate-pair") pairs.push(r);
          if (r.type === "candidate" || r.type === "local-candidate" || r.type === "remote-candidate") cands[r.id] = r;
        });
        const sel = pairs.find((p) => p.state === "succeeded" && p.nominated) ||
                    pairs.find((p) => p.state === "succeeded");
        if (sel) {
          const lc = cands[sel.localCandidateId];
          const rc = cands[sel.remoteCandidateId];
          if ((lc && lc.candidateType === "relay") || (rc && rc.candidateType === "relay")) return "WebRTC / TURN";
        }
        return "WebRTC";
      },
      () => "WebRTC"
    );
  }

  /* ══════════════ SISI LAYAR ══════════════ */
  const channels = {
    1: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null },
    2: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null },
    3: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null }
  };
  const connChMap = new Map();
  let pingTimer = null;

  function panel() { return window.RK.micPanel; }

  function markConnected(ch, stream, call) {
    const c = channels[ch];
    const m = state.micChannels[ch - 1];
    if (m.connected) return false;
    m.connected = true;
    c.call = call;
    c.lastSeen = Date.now();

    A.ensureMixer();
    A.attachChannel(ch, stream);
    A.setChannelVolume(ch, m.volume);
    A.setChannelEcho(ch, m.echo);
    A.setChannelReverb(ch, m.reverb || 0);

    const eq = document.querySelector('[data-ch-eq="' + ch + '"]');
    if (eq && !c.viz) c.viz = A.startVisualizer(eq, A.channelAnalyser(ch), { count: 24 });

    const unlock = document.querySelector("[data-audio-unlock]");
    A.enableNativeOutput().then((playing) => {
      if (unlock) unlock.classList.toggle("hidden", playing);
      if (!playing) toast("Tekan “Aktifkan suara mic” di layar untuk mengeluarkan suara.", true, 10000);
    });

    if (call && call.peerConnection) {
      clearTimeout(c.pathTimer);
      c.pathTimer = setTimeout(() => {
        detectPath(call.peerConnection).then((p) => {
          state.connPath = p;
          updateScreenChips();
          updateMicChips();
        });
      }, 2500);
    }
    if (panel()) panel().setStatus(ch, "on");
    updateScreenChips();
    toast("MIC " + ch + " " + i18n.t("connected"));
    return true;
  }

  function markDisconnected(ch, notify) {
    const c = channels[ch];
    const m = state.micChannels[ch - 1];
    if (!m.connected && !c.conn && !c.call) return;
    m.connected = false;
    clearTimeout(c.pathTimer);
    if (c.viz) { c.viz.stop(); c.viz = null; }
    A.detachChannel(ch);
    try { c.call && c.call.close(); } catch (_) {}
    const connRef = c.conn;
    try { connRef && connRef.close(); } catch (_) {}
    c.conn = null;
    c.call = null;
    if (connRef) connChMap.delete(connRef);
    if (panel()) panel().setStatus(ch, "off");
    updateScreenChips();
    if (notify) toast("MIC " + ch + " terputus", true);
  }

  function onScreenCall(call) {
    const md = call.metadata || {};
    if (md.type !== "mic") { try { call.close(); } catch (_) {} return; }
    let ch = parseInt(md.ch, 10);
    if (!(ch >= 1 && ch <= 3)) ch = 1;
    if (state.micChannels[ch - 1].connected) {
      // slot penuh — cari slot kosong, kalau tidak ada tolak
      const free = state.micChannels.findIndex((x) => !x.connected);
      if (free < 0) { try { call.close(); } catch (_) {} toast(i18n.t("micSlotFull"), true); return; }
      ch = free + 1;
    }
    // Daftarkan semua event sebelum menjawab panggilan. Pada perangkat yang
    // terhubung cepat, event "stream" bisa datang tepat setelah answer(); bila
    // listener dipasang sesudahnya, kanal data tetap tampak tersambung tetapi
    // audio tidak pernah masuk ke mixer layar.
    call.on("stream", (stream) => markConnected(ch, stream, call));
    call.on("iceStateChanged", (ice) => {
      if (ice === "failed") toast("Koneksi audio gagal (ICE). Gunakan mode Auto dan jaringan Internet yang stabil.", true, 8000);
    });
    call.on("close", () => markDisconnected(ch, true));
    call.on("error", () => markDisconnected(ch, true));
    // Layar hanya menerima suara. Menjawab tanpa stream balasan menghindari
    // AudioContext sintetis yang tidak didukung oleh sebagian Android WebView.
    call.answer();
  }

  function onScreenConn(conn) {
    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "mic-hello") {
        let ch = parseInt(msg.ch, 10);
        if (!(ch >= 1 && ch <= 3)) ch = 1;
        // jika slot sudah terisi oleh koneksi lain, cari slot kosong
        if (channels[ch].conn && channels[ch].conn !== conn) {
          const free = [1, 2, 3].find((n) => !channels[n].conn);
          if (!free) return;
          ch = free;
        }
        channels[ch].conn = conn;
        connChMap.set(conn, ch);
        channels[ch].lastSeen = Date.now();
        if (msg.fx) {
          const m = state.micChannels[ch - 1];
          m.volume = Number.isFinite(+msg.fx.volume) ? +msg.fx.volume : m.volume;
          m.echo = Number.isFinite(+msg.fx.echo) ? +msg.fx.echo : m.echo;
          m.reverb = Number.isFinite(+msg.fx.reverb) ? +msg.fx.reverb : m.reverb;
        }
        try { conn.send({ type: "screen-hi", ch }); } catch (_) {}
        updateScreenChips();
      } else if (msg.type === "mic-fx") {
        const ch = connChMap.get(conn);
        if (!ch) return;
        const m = state.micChannels[ch - 1];
        if (msg.key === "volume") { m.volume = +msg.value; A.setChannelVolume(ch, m.volume); }
        else if (msg.key === "echo") { m.echo = +msg.value; A.setChannelEcho(ch, m.echo); }
        else if (msg.key === "reverb") { m.reverb = +msg.value; A.setChannelReverb(ch, m.reverb); }
      } else if (msg.type === "pong") {
        const ch = connChMap.get(conn);
        if (ch) channels[ch].lastSeen = Date.now();
      }
    });
    conn.on("close", () => {
      const ch = connChMap.get(conn);
      if (ch) {
        channels[ch].conn = null;
        connChMap.delete(conn);
        if (!channels[ch].call) markDisconnected(ch, true);
        updateScreenChips();
      }
    });
    conn.on("error", () => {});
  }

  function startPing() {
    if (pingTimer) return;
    pingTimer = setInterval(() => {
      [1, 2, 3].forEach((ch) => {
        const c = channels[ch];
        if (c.conn && c.conn.open) {
          try { c.conn.send({ type: "ping", t: Date.now() }); } catch (_) {}
          if (Date.now() - c.lastSeen > 25000) markDisconnected(ch, true);
        }
      });
    }, 10000);
  }

  let idRetries = 0;

  function startScreen() {
    if (state.screenPeer) return;
    // ID PeerJS harus unik untuk satu sesi layar. Jangan pakai kode sesi
    // sebelumnya yang mungkin masih terdaftar setelah refresh/penutupan app;
    // kondisi itu membuat mic hanya menampilkan "Menunggu layar".
    const code = randomCode(6);
    state.roomCode = code;
    savePref(KEYS.room, code);
    state.connPath = "Menyiapkan layar…";
    updateScreenChips();

    const peer = new Peer(SCREEN_ID + code, peerConfig());
    state.screenPeer = peer;

    peer.on("open", () => {
      idRetries = 0;
      state.connPath = state.connMode === "lan" ? "LAN" : "Belum terhubung";
      updateScreenChips();
      if (window.RK.micPanel) window.RK.micPanel.renderQr();
    });
    peer.on("call", onScreenCall);
    peer.on("connection", onScreenConn);
    peer.on("disconnected", () => { try { peer.reconnect(); } catch (_) {} });
    peer.on("error", (err) => {
      if (!err) return;
      if (err.type === "unavailable-id") {
        try { peer.destroy(); } catch (_) {}
        state.screenPeer = null;
        idRetries++;
        state.connPath = "Kode layar diperbarui";
        updateScreenChips();
        if (window.RK.micPanel) window.RK.micPanel.renderQr();
        setTimeout(startScreen, Math.min(500 * idRetries, 2000));
      } else if (err.type !== "peer-unavailable") {
        console.warn("screen peer error", err.type);
        state.connPath = "Layar gagal: " + err.type;
        updateScreenChips();
        toast("Layar belum siap: " + err.type + ". Periksa koneksi Internet.", true, 8000);
      }
    });
    startPing();
  }

  function stopScreen() {
    [1, 2, 3].forEach((ch) => markDisconnected(ch, false));
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (state.screenPeer) { try { state.screenPeer.destroy(); } catch (_) {} }
    state.screenPeer = null;
  }

  function qrPayload(ch) {
    return publicBase() + "?mic=" + (state.roomCode || ensureRoomCode()) + "&ch=" + ch;
  }

  /* ══════════════ SISI MIC ══════════════ */
  let micRetry = null;
  let micRetries = 0;

  function clearMicRetry() {
    if (micRetry) { clearTimeout(micRetry); micRetry = null; }
  }

  function onMicClose() {
    if (!state.mic.on) return;
    logMic(i18n.t("disconnected"));
    scheduleMicRetry();
  }

  function scheduleMicRetry() {
    if (!state.mic.on || micRetry) return;
    micRetries++;
    const delay = Math.min(2000 * Math.min(micRetries, 4), 8000);
    micRetry = setTimeout(() => {
      micRetry = null;
      if (state.mic.on) startMic(state.mic.code, state.mic.channel || 1, true);
    }, delay);
  }

  async function startMic(code, ch, isRetry) {
    const norm = normalizeRoomCode(code);
    if (!norm) { toast(i18n.t("roomInvalid"), true); logMic(i18n.t("roomInvalid")); return false; }
    state.mic.code = norm;
    state.mic.channel = ch >= 1 && ch <= 3 ? ch : 1;
    clearMicRetry();

    try {
      await A.startMic();
    } catch (e) {
      const message = micAccessMessage(e);
      toast(message, true, 8000);
      logMic(message);
      state.mic.on = false;
      updateMicChips();
      return false;
    }

    if (state.micPeer) { try { state.micPeer.destroy(); } catch (_) {} state.micPeer = null; }
    if (!isRetry) micRetries = 0;

    updateMicChips();
    logMic(i18n.t("micWaitScreen"));

    const peer = new Peer("rk-mic-" + norm + "-" + state.mic.channel + "-" + randomCode(4), peerConfig());
    state.micPeer = peer;

    peer.on("open", () => {
      const screenId = SCREEN_ID + norm;
      const ch2 = state.mic.channel;

      const conn = peer.connect(screenId, { reliable: true, metadata: { role: "mic", ch: ch2 } });
      state.micConn = conn;
      conn.on("open", () => {
        try { conn.send({ type: "mic-hello", ch: ch2, fx: { volume: state.mic.volume, echo: state.mic.echo, reverb: state.mic.reverb } }); } catch (_) {}
      });
      conn.on("data", (msg) => {
        if (!msg) return;
        if (msg.type === "ping") { try { conn.send({ type: "pong" }); } catch (_) {} }
        if (msg.type === "screen-hi") logMic(i18n.t("micConnectedTo"));
      });
      // Kanal data ini hanya dipakai untuk ping/status. Audio memiliki
      // MediaConnection sendiri, jadi kegagalan kanal data tidak boleh
      // memutus panggilan audio dan memicu siklus reconnect tanpa henti.
      const closeStatusChannel = () => {
        if (state.micConn === conn) state.micConn = null;
      };
      conn.on("close", closeStatusChannel);
      conn.on("error", closeStatusChannel);

      const call = peer.call(screenId, A.micStream(), { metadata: { type: "mic", ch: ch2 } });
      state.micCall = call;
      if (call) {
        call.on("iceStateChanged", (ice) => {
          if (ice === "failed") logMic("Koneksi audio gagal (ICE). Coba jaringan Internet / mode Auto.");
        });
        call.on("stream", () => {
          micRetries = 0;
          logMic(i18n.t("micConnectedTo"));
          detectPath(call.peerConnection).then((p) => {
            state.connPath = p;
            updateMicChips();
            updateScreenChips();
          });
        });
        call.on("close", onMicClose);
        call.on("error", onMicClose);
      }
    });

    peer.on("disconnected", () => { try { peer.reconnect(); } catch (_) {} });
    peer.on("error", (err) => {
      if (!err) return;
      if (err.type === "peer-unavailable") {
        logMic(i18n.t("micWaitScreen"));
        scheduleMicRetry();
      } else if (err.type === "unavailable-id") {
        scheduleMicRetry();
      } else {
        logMic("Error: " + err.type);
      }
    });
    return true;
  }

  function stopMic(full) {
    clearMicRetry();
    if (state.micConn) { try { state.micConn.close(); } catch (_) {} state.micConn = null; }
    if (state.micCall) { try { state.micCall.close(); } catch (_) {} state.micCall = null; }
    if (state.micPeer) { try { state.micPeer.destroy(); } catch (_) {} state.micPeer = null; }
    if (full) { A.stopMic(); state.mic.on = false; }
    state.connPath = "—";
    logMic("");
    updateMicChips();
    updateScreenChips();
  }

  function reconnectMic() {
    if (!state.mic.on || !state.mic.code) return;
    const ch = state.mic.channel || 1;
    stopMic(false);
    startMic(state.mic.code, ch, false);
  }

  function sendMicFx(key, value) {
    const conn = state.micConn;
    if (!conn || !conn.open) return;
    try { conn.send({ type: "mic-fx", key, value: +value }); } catch (_) {}
  }

  window.RK.peer = {
    startScreen, stopScreen, qrPayload, updateScreenChips, updateMicChips, logMic,
    startMic, stopMic, reconnectMic, sendMicFx, detectPath, connectedCount
  };
})();
