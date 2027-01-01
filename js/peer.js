/* ��������������� peer.js - koneksi mic layar: PeerJS (internet) + LAN (RKLAN/WS lokal) ��������������� */
(function () {
  "use strict";
  const { state, $, toast, ensureRoomCode, normalizeRoomCode, publicBase, randomCode, savePref, KEYS, i18n, LAN_PORT, lanAvailable, lanHostDefault } = window.RK;
  const A = window.RK.audio;
  const SCREEN_ID = window.RK.SCREEN_PEER_PREFIX;

  /* �� ICE: STUN + TURN (internet) �� */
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

  /* ���������� UI chips ���������� */
  function setChip(sel, text) { const el = $(sel); if (el) el.textContent = text; }
  function connectedCount() { return state.micChannels.filter((c) => c.connected).length; }

  function updateScreenChips() {
    setChip("[data-room-code]", state.roomCode || "------");
    let path = (state.connPath && state.connPath !== "—" && state.connPath !== "-") ? state.connPath : "Belum terhubung";
    if (state.lan.ip) path += " · LAN " + state.lan.ip;
    setChip("[data-conn-path]", path);
    setChip("[data-mic-count]", connectedCount() + "/3 mic");
    const panelCount = $("[data-panel-mic-count]");
    if (panelCount) panelCount.textContent = connectedCount() + "/3";
  }
  function updateMicChips() {
    const live = state.mic.on && !state.mic.mute;
    setChip("[data-mic-conn]", live ? i18n.t("micOn") : i18n.t("micOff"));
    const path = state.mic.on
      ? ((state.connPath && state.connPath !== "—" && state.connPath !== "-") ? state.connPath : "Menyambungkan…")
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

  /* ���������� Deteksi jalur koneksi ���������� */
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
        const sel = pairs.find((p) => p.state === "succeeded" && p.nominated) || pairs.find((p) => p.state === "succeeded");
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

  /* ���������� Kanal layar ���������� */
  const channels = {
    1: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null },
    2: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null },
    3: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null }
  };
  const connChMap = new Map();
  let pingTimer = null;

  function panel() { return window.RK.micPanel; }

  function markConnected(ch, stream, call, transport) {
    const c = channels[ch];
    const m = state.micChannels[ch - 1];
    if (m.connected) return false;
    m.connected = true;
    c.call = call || null;
    c.lastSeen = Date.now();
    c.transport = transport || c.transport || "internet";

    A.ensureMixer();
    A.attachChannel(ch, stream);
    A.setChannelVolume(ch, m.volume);

    // Visualizer channel dikelola mic-panel.js (mirror, 48 bar) agar tidak konflik.

    const unlock = document.querySelector("[data-audio-unlock]");
    // Coba jalur WebAudio normal dulu (echo/volume berlaku). Jika AC masih suspended,
    // pakai fallback agar suara tetap keluar.
    Promise.resolve(A.resumeAll && A.resumeAll()).then(() => {
      const st = A.ctxState ? A.ctxState() : "none";
      const running = st === "running";
      if (running) {
        if (unlock) unlock.classList.add("hidden");
        return true;
      }
      return A.enableNativeOutput().then((playing) => {
        if (unlock) unlock.classList.toggle("hidden", playing);
        if (!playing && unlock) unlock.classList.remove("hidden");
        if (!playing) toast("Tekan \"Aktifkan suara mic\" di layar untuk mengeluarkan suara.", true, 10000);
        return playing;
      });
    }).catch(() => {
      A.enableNativeOutput().then((playing) => {
        if (unlock) unlock.classList.toggle("hidden", playing);
        if (!playing) toast("Tekan \"Aktifkan suara mic\" di layar untuk mengeluarkan suara.", true, 10000);
      });
    });

    const pc = call && call.peerConnection ? call.peerConnection : c.pc;
    if (pc) {
      clearTimeout(c.pathTimer);
      c.pathTimer = setTimeout(() => {
        detectPath(pc).then((p) => {
          state.connPath = c.transport === "lan" ? "LAN" : p;
          updateScreenChips();
          updateMicChips();
        });
      }, c.transport === "lan" ? 400 : 2500);
    }
    state.connPath = c.transport === "lan" ? "LAN" : (state.connPath || "WebRTC");
    if (panel()) { panel().setStatus(ch, "on"); if (panel().refreshStatuses) panel().refreshStatuses(); }
    updateScreenChips();
    toast("MIC " + ch + " " + i18n.t("connected"));
    return true;
  }

  function markDisconnected(ch, notify) {
    const c = channels[ch];
    const m = state.micChannels[ch - 1];
    if (!m.connected && !c.conn && !c.call && !c.pc && !c.ws) return;
    m.connected = false;
    clearTimeout(c.pathTimer);
    if (c.viz) { c.viz.stop(); c.viz = null; }
    A.detachChannel(ch);
    try { c.call && c.call.close(); } catch (_) {}
    const connRef = c.conn;
    try { connRef && connRef.close(); } catch (_) {}
    try { c.pc && c.pc.close(); } catch (_) {}
    try { c.ws && c.ws.close && c.ws.close(); } catch (_) {}
    c.conn = null;
    c.call = null;
    c.pc = null;
    c.ws = null;
    c.transport = null;
    if (connRef) connChMap.delete(connRef);
    if (panel()) panel().setStatus(ch, "off");
    updateScreenChips();
    if (notify) toast("MIC " + ch + " terputus", true);
  }

  /* ���������� LAN bridge / WS ���������� */
  function fireLan(p) { if (p && typeof p.then === "function") p.then(null, function(){}); return p; }

  /* Fallback shim: WebView2 host object tersedia tapi shim shell tidak terlanjur menyuntik RKLAN. */
  function installNativeBridgeShim() {
    if (window.RKLAN) return window.RKLAN;
    let host = null;
    try {
      const wv = window.chrome && window.chrome.webview;
      host = wv && wv.hostObjects ? wv.hostObjects.RKLAN : null;
    } catch (_) { host = null; }
    if (!host) return null;

    window.RKLAN = {
      available: function(){ return true; },
      startServer: function(room){ return host.startServer(room || ""); },
      send: function(m){ try { fireLan(host.send(m)); } catch (_) {} return true; },
      discover: function(){ try { return host.discover(); } catch (_) { return false; } },
      stopDiscovery: function(){ try { fireLan(host.stopDiscovery()); } catch (_) {} return true; },
      connect: function(h,p){ try { fireLan(host.connect(h,p)); } catch (_) {} return true; },
      stop: function(){ try { fireLan(host.stop()); } catch (_) {} }
    };

    try {
      window.chrome.webview.addEventListener("message", function(event) {
        try {
          var data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
          if (!data || !data.event) return;
          window.dispatchEvent(new CustomEvent(data.event, { detail: data.detail }));
        } catch (_) {}
      });
    } catch (_) {}
    return window.RKLAN;
  }

  const lan = {
    bridge: () => installNativeBridgeShim(),
    serverReady: false,
    sockets: new Set(),
    nativeServerWs: null,
    micWs: null,
    micPc: null,
    micRole: null,
    pendingIce: [],
    fallbackTimer: 0,
    switchingToInternet: false,
    forceInternet: false,
    fallbackMode: "peer", // "peer" | "lan-then-peer" (untuk auto priority)
    wdAttempted: false
  };

  function lanSendObj(wsOrBridge, obj) {
    const text = JSON.stringify(obj);
    try {
      const b = lan.bridge();
      if (b && b.send) { const r = b.send(text); if (r && typeof r.then === "function") r.catch(() => {}); return true; }
    } catch (_) {}
    try {
      if (wsOrBridge && wsOrBridge.readyState === 1) { wsOrBridge.send(text); return true; }
    } catch (_) {}
    return false;
  }

  function lanBroadcast(obj) {
    const text = JSON.stringify(obj);
    const b = lan.bridge();
    if (b && b.send) { try { const r = b.send(text); if (r && typeof r.then === "function") r.catch(() => {}); } catch (_) {} }
    lan.sockets.forEach((ws) => { try { if (ws.readyState === 1) ws.send(text); } catch (_) {} });
  }

  function lanReplyToSender(senderWs, obj) {
    const text = JSON.stringify(obj);
    const b = lan.bridge();
    // bridge mode: hanya satu peer; kirim via bridge
    if (b && b.send && !senderWs) { try { const r = b.send(text); if (r && typeof r.then === "function") r.catch(() => {}); } catch (_) {} return; }
    try { if (senderWs && senderWs.readyState === 1) senderWs.send(text); } catch (_) {}
  }

  function tuneReceiverLatency(pc) {
    try {
      if (!pc || !pc.getReceivers) return;
      pc.getReceivers().forEach((r) => {
        try {
          if (!r) return;
          if (r.track && r.track.kind && r.track.kind !== "audio") return;
          if ("playoutDelayHint" in r) r.playoutDelayHint = 0;
          if ("jitterBufferTarget" in r) r.jitterBufferTarget = 0;
        } catch (_) {}
      });
    } catch (_) {}
  }

  async function handleLanOfferAsScreen(msg, senderWs) {
    const ch = (msg.ch >= 1 && msg.ch <= 3) ? msg.ch : 1;
    if (state.micChannels[ch - 1].connected) {
      const free = state.micChannels.findIndex((x) => !x.connected);
      if (free < 0) return;
      msg.ch = free + 1;
      return handleLanOfferAsScreen(msg, senderWs);
    }
    const targetCh = msg.ch;
    const c = channels[targetCh];
    try { c.pc && c.pc.close(); } catch (_) {}
    c.ws = senderWs || null;
    c.transport = "lan";
    const pc = new RTCPeerConnection({ iceServers: [] });
    c.pc = pc;
    c.lastSeen = Date.now();
    pc.ontrack = (ev) => {
      tuneReceiverLatency(pc);
      const stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      markConnected(targetCh, stream, null, "lan");
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) lanReplyToSender(senderWs, { type: "ice", ch: targetCh, candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (channels[targetCh].pc !== pc) return;
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
        markDisconnected(targetCh, true);
      }
    };
    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    lanReplyToSender(senderWs, { type: "answer", ch: targetCh, sdp: pc.localDescription });
  }

  async function handleLanAnswerAsMic(msg) {
    if (!lan.micPc) return;
    try {
      await lan.micPc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      for (const cand of lan.pendingIce.splice(0)) {
        try { await lan.micPc.addIceCandidate(cand); } catch (_) {}
      }
      state.connPath = "LAN";
      updateMicChips();
      logMic(i18n.t("micConnectedTo"));
    } catch (e) { console.warn("lan answer", e); }
  }

  async function handleLanIce(msg, asScreenCh) {
    const cand = msg.candidate;
    if (!cand) return;
    if (asScreenCh) {
      const pc = channels[asScreenCh].pc;
      if (pc && pc.remoteDescription) { try { await pc.addIceCandidate(cand); } catch (_) {} }
      return;
    }
    if (lan.micPc) {
      if (lan.micPc.remoteDescription) { try { await lan.micPc.addIceCandidate(cand); } catch (_) {} }
      else lan.pendingIce.push(cand);
    }
  }

  async function handleLanMessage(raw, senderWs) {
    let msg;
    try { msg = typeof raw === "string" ? JSON.parse(raw) : raw; } catch (_) { return; }
    if (!msg || !msg.type) return;

    if (state.role === "screen") {
      if (msg.type === "hello" && msg.role === "mic") {
        const ch = (msg.ch >= 1 && msg.ch <= 3) ? msg.ch : 1;
        channels[ch].lastSeen = Date.now();
        channels[ch].ws = senderWs || null;
        lanReplyToSender(senderWs, { type: "hello-ack", room: state.roomCode || "", ch: ch });
        updateScreenChips();
      } else if (msg.type === "offer") {
        await handleLanOfferAsScreen(msg, senderWs);
      } else if (msg.type === "ice") {
        const ch = (msg.ch >= 1 && msg.ch <= 3) ? msg.ch : 1;
        await handleLanIce(msg, ch);
      } else if (msg.type === "pong") {
        const ch = (msg.ch >= 1 && msg.ch <= 3) ? msg.ch : 1;
        channels[ch].lastSeen = Date.now();
      } else if (msg.type === "bye") {
        const ch = (msg.ch >= 1 && msg.ch <= 3) ? msg.ch : 1;
        markDisconnected(ch, true);
      }
    } else if (state.role === "mic") {
      if (msg.type === "hello-ack") {
        // Jangan reset pesan "Tersambung" kalau koneksi audio sudah siap.
        if (!(lan.micPc && lan.micPc.connectionState === "connected")) logMic(i18n.t("micWaitScreen"));
        // screen siap, kirim offer kalau belum
        if (!lan.micPc && state.mic.on) startLanOffer();
      } else if (msg.type === "answer") {
        await handleLanAnswerAsMic(msg);
      } else if (msg.type === "ice") {
        await handleLanIce(msg, 0);
      } else if (msg.type === "ping") {
        lanSendObj(lan.micWs, { type: "pong", ch: state.mic.channel || 1 });
      }
    }
  }

  /* ──────────────────── Wi-Fi Direct / P2P native ────────────────────
   * Native hanya membuat grup + mencari peer. Transport karaoke tetap
   * WebSocket + WebRTC lokal; PeerJS + STUN/TURN tetap fallback Internet.
   */
  function p2pDetail(ev) {
    let d = ev && ev.detail ? ev.detail : ev;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { d = {}; } }
    return d && typeof d === "object" ? d : {};
  }

  function p2pIp(d) {
    return String(d.screenIp || d.host || d.ip || d.groupOwnerAddress || "").trim();
  }

  function startNativeWifiDirect(role) {
    const b = lan.bridge();
    if (!b || typeof b.startWifiDirect !== "function") return false;
    bindP2pEvents();
    try {
      const result = b.startWifiDirect(role);
      return result !== false && result !== "false";
    } catch (e) {
      console.warn("wifi direct", e);
      return false;
    }
  }

  function bindP2pEvents() {
    if (lan._p2pBound) return;
    lan._p2pBound = true;

    window.addEventListener("rk-p2p-ready", (ev) => {
      const d = p2pDetail(ev);
      const role = d.role || "";
      const ip = p2pIp(d);
      if (!ip) return;

      if (role === "screen") {
        state.lan.ip = ip;
        if (!state.micChannels.some((m) => m.connected)) state.connPath = "Belum terhubung";
        updateScreenChips();
        if (window.RK.micPanel) window.RK.micPanel.renderQr();
      } else if (role === "mic") {
        state.lanHost = ip;
        savePref(KEYS.lanHost, ip);
        const hostInput = $("[data-lan-host-input]");
        if (hostInput) hostInput.value = ip;
      }
    });

    window.addEventListener("rk-p2p-error", (ev) => {
      const d = p2pDetail(ev);
      const reason = d.reason || d.message || d.error || "tidak tersedia";
      if (state.role === "mic") logMic("Wi-Fi Direct: " + reason + "; mencoba cadangan…");
    });
  }

  function waitForP2pReady(role, timeoutMs) {
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;

      function cleanup() {
        window.removeEventListener("rk-p2p-ready", onReady);
        window.removeEventListener("rk-p2p-error", onError);
        if (timer) clearTimeout(timer);
      }
      function finish(ok, data) {
        if (done) return;
        done = true;
        cleanup();
        resolve({ ok, data: data || {} });
      }
      function onReady(ev) {
        const d = p2pDetail(ev);
        if (d.role && d.role !== role) return;
        const ip = p2pIp(d);
        if (!ip) return;
        finish(true, d);
      }
      function onError(ev) {
        const d = p2pDetail(ev);
        if (d.role && d.role !== role) return;
        finish(false, d);
      }

      window.addEventListener("rk-p2p-ready", onReady);
      window.addEventListener("rk-p2p-error", onError);
      timer = setTimeout(() => finish(false, { reason: "timeout" }), timeoutMs || 12000);

      if (!startNativeWifiDirect(role)) finish(false, { reason: "unsupported" });
    });
  }

    function micTransportConnected() {
      try { if (lan.micPc && lan.micPc.connectionState === "connected") return true; } catch (_) {}
      try {
        const c = state.micCall;
        const pc = c && c.peerConnection;
        if (pc) {
          const st = pc.connectionState;
          const ice = pc.iceConnectionState;
          if (st === "connected" || ice === "connected" || ice === "completed") return true;
        }
      } catch (_) {}
      return false;
    }

    function schedulePeerJsFallback(code, ch, delayMs) {
    clearTimeout(lan.fallbackTimer);
    lan.switchingToInternet = false;
    lan.fallbackTimer = setTimeout(() => {
      if (!state.mic.on || lan.switchingToInternet || micTransportConnected()) return;
      if (lan.micPc && lan.micPc.connectionState === "connected") return;
      fallbackToPeerJs(code, ch);
    }, delayMs || 6500);
  }

  async function fallbackToPeerJs(code, ch) {
    if (!state.mic.on || lan.switchingToInternet || micTransportConnected()) return;
    lan.switchingToInternet = true;
    clearMicRetry();
    clearTimeout(lan.fallbackTimer);
    lan.fallbackTimer = 0;

    // Auto priority: Wi-Fi Direct -> LAN -> Internet
    if (lan.fallbackMode === "lan-then-peer") {
      const host = (state.lanHost || lanHostDefault() || "").trim();
      if (lan.bridge() || isLocalLanPage() || host) {
        logMic("Wi-Fi Direct tidak merespons, mencoba LAN.");
        try { if (lan.micWs) { lan.micWs.close && lan.micWs.close(); } } catch (_) {}
        lan.micWs = null;
        try { if (lan.micPc) { lan.micPc.close(); } } catch (_) {}
        lan.micPc = null;
        try { const b = lan.bridge(); if (b && b.stop) b.stop(); } catch (_) {}
        lan.pendingIce = [];
        const ok = await startMicViaLan(code, ch);
        if (ok) {
          lan.switchingToInternet = false;
          lan.fallbackMode = "peer"; // sudah di tahap LAN; fallback berikutnya langsung Internet
          clearTimeout(lan.fallbackTimer);
          lan.fallbackTimer = setTimeout(() => {
            if (state.mic.on && !lan.switchingToInternet && !micTransportConnected() && (!lan.micPc || lan.micPc.connectionState !== "connected")) {
              if (!code) { logMic("Kode room belum diketahui. Scan QR layar."); lan.switchingToInternet = false; return; }
              logMic("LAN tidak merespons, coba Internet.");
              lan.switchingToInternet = true;
              clearMicRetry();
              lan.forceInternet = true;
              startMicViaPeer(code, ch, true).finally(() => { lan.switchingToInternet = false; });
            }
          }, 3500);
          return;
        }
      }
      if (!code) { logMic("Kode room belum diketahui. Scan QR layar."); lan.switchingToInternet = false; return; }
      if (micTransportConnected()) { lan.switchingToInternet = false; return; }
      logMic("LAN tidak tersedia, mencoba Internet.");
      lan.forceInternet = true;
      try { await startMicViaPeer(code, ch, true); }
      catch (e) { console.warn("peerjs fallback", e); logMic("PeerJS + TURN gagal; coba lagi."); }
      finally { lan.switchingToInternet = false; }
      return;
    }

    // Default (mode wifi-direct manual): langsung ke PeerJS
    if (!code) { logMic("Kode room belum diketahui. Scan QR layar."); lan.switchingToInternet = false; return; }
    if (micTransportConnected()) { lan.switchingToInternet = false; return; }
    lan.forceInternet = true;
    logMic("Wi-Fi Direct/LAN tidak merespons, mencoba PeerJS + TURN.");
    try {
      await startMicViaPeer(code, ch, true);
    } catch (e) {
      console.warn("peerjs fallback", e);
      logMic("PeerJS + TURN gagal; coba lagi.");
    } finally {
      lan.switchingToInternet = false;
    }
  }
  async function startMicViaWifiDirect(code, ch, fallbackMode) {
    const b = lan.bridge();
    if (!b || typeof b.startWifiDirect !== "function") return false;
    lan.fallbackMode = fallbackMode || "peer";

    logMic("Wi-Fi Direct: mencari perangkat langsung…");
    const wdTimeout = (fallbackMode === "lan-then-peer") ? 4000 : 12000;
    const ready = await waitForP2pReady("mic", wdTimeout);
    if (!ready.ok) {
      console.warn("wifi direct unavailable", ready.data);
      return false;
    }

    const host = p2pIp(ready.data);
    if (!host) return false;
    state.lanHost = host;
    savePref(KEYS.lanHost, host);
    const hostInput = $("[data-lan-host-input]");
    if (hostInput) hostInput.value = host;

    const lanStarted = await startMicViaLan(code, ch);
    if (!lanStarted) return false;

    schedulePeerJsFallback(code, ch, 4000);
    return true;
  }

  function bindLanEvents() {
    if (lan._bound) return;
    lan._bound = true;
    window.addEventListener("rk-lan-open", (ev) => {
      const detail = ev.detail || {};
      if (state.role === "mic") {
        lanSendObj(null, { type: "hello", role: "mic", ch: state.mic.channel || 1, room: state.mic.code || "" });
      } else if (state.role === "screen") {
        // client bridge terhubung ke kita; akan kirim hello
      }
    });
    window.addEventListener("rk-lan-message", (ev) => {
      const d = ev.detail;
      const msg = (d && typeof d === "object" && "message" in d) ? d.message : d;
      handleLanMessage(msg, null);
    });
    window.addEventListener("rk-lan-close", () => {
      if (state.role === "mic" && state.mic.on && state.connMode !== "internet") {
        if (lan.switchingToInternet || micTransportConnected()) return;
        logMic(i18n.t("disconnected"));
        if (state.connMode === "wifi-direct" || (state.connMode === "auto" && lan.fallbackMode === "lan-then-peer" && !lan.forceInternet)) {
          schedulePeerJsFallback(state.mic.code || "", state.mic.channel || 1, 1200);
        } else scheduleMicRetry();
      }
    });
  }

  async function startLanServer() {
    const b = lan.bridge();
    if (!b || lan.serverReady) return lan.serverReady;
    try {
      const raw = await Promise.resolve(b.startServer(state.roomCode || ""));
      const info = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (info && (info.ok === true || info.port)) {
        state.lan.ip = info.ip || "";
        state.lan.port = info.port || LAN_PORT;
        lan.serverReady = true;
        updateScreenChips();
        return true;
      }
    } catch (e) { console.warn("lan server", e); }
    return false;
  }

  function stopLanServer() {
    const b = lan.bridge();
    try { b && b.stop && b.stop(); } catch (_) {}
    lan.serverReady = false;
    state.lan.ip = "";
  }

  function isLocalLanPage() {
    try {
      const h = location.hostname;
      return location.protocol === "http:" && !!h && h !== "localhost" && h !== "127.0.0.1" && !location.host.endsWith("github.io");
    } catch (_) { return false; }
  }

  function connectLanWebSocket(host, port) {
    return new Promise((resolve, reject) => {
      let url = "";
      try { url = "ws://" + host + ":" + (port || LAN_PORT) + "/ws"; } catch (_) { reject(new Error("bad-host")); return; }
      let ws;
      try { ws = new WebSocket(url); } catch (e) { reject(e); return; }
      const timer = setTimeout(() => { try { ws.close(); } catch (_) {} reject(new Error("timeout")); }, 3500);
      ws.onopen = () => { clearTimeout(timer); resolve(ws); };
      ws.onerror = () => { clearTimeout(timer); reject(new Error("ws-error")); };
    });
  }

  /* ���������� SISI LAYAR (PeerJS internet) ���������� */
  function onScreenCall(call) {
    const md = call.metadata || {};
    if (md.type !== "mic") { try { call.close(); } catch (_) {} return; }
    let ch = parseInt(md.ch, 10);
    if (!(ch >= 1 && ch <= 3)) ch = 1;
    if (state.micChannels[ch - 1].connected) {
      const free = state.micChannels.findIndex((x) => !x.connected);
      if (free < 0) { try { call.close(); } catch (_) {} toast(i18n.t("micSlotFull"), true); return; }
      ch = free + 1;
    }
    call.on("stream", (stream) => {
      if (channels[ch].call === call) {
        tuneReceiverLatency(call.peerConnection);
        markConnected(ch, stream, call, "internet");
      }
    });
    call.on("iceStateChanged", (ice) => {
      if (ice === "failed" && channels[ch].call === call) toast("Koneksi audio gagal (ICE). Gunakan mode Auto/Internet dan jaringan stabil.", true, 8000);
    });
    call.on("close", () => { if (channels[ch].call === call) markDisconnected(ch, true); });
    call.on("error", () => { if (channels[ch].call === call) markDisconnected(ch, true); });
    channels[ch].call = call;
    call.answer();
    // Turunkan buffer playout penerima (Chrome/Android modern) untuk mengecilkan delay mic.
    setTimeout(() => tuneReceiverLatency(call.peerConnection), 0);
    setTimeout(() => tuneReceiverLatency(call.peerConnection), 500);
  }

  function onScreenConn(conn) {
    conn.on("data", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "mic-hello") {
        let ch = parseInt(msg.ch, 10);
        if (!(ch >= 1 && ch <= 3)) ch = 1;
        if (channels[ch].conn && channels[ch].conn !== conn) {
          const free = [1, 2, 3].find((n) => !channels[n].conn);
          if (!free) return;
          ch = free;
        }
        channels[ch].conn = conn;
        connChMap.set(conn, ch);
        channels[ch].lastSeen = Date.now();
        try { conn.send({ type: "screen-hi", ch }); } catch (_) {}
        updateScreenChips();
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
        // LAN keepalive via bridge/ws
        if (c.transport === "lan" && c.ws && c.ws.readyState === 1) {
          try { c.ws.send(JSON.stringify({ type: "ping", ch, t: Date.now() })); } catch (_) {}
          if (Date.now() - c.lastSeen > 25000) markDisconnected(ch, true);
        }
      });
      if (lan.serverReady) lanBroadcast({ type: "ping-screen", t: Date.now() });
    }, 10000);
  }

  let idRetries = 0;

  function startScreen(preserveRoom) {
    if (state.screenPeer) return;
    const code = preserveRoom && state.roomCode ? state.roomCode : randomCode(6);
    state.roomCode = code;
    savePref(KEYS.room, code);
    state.connPath = "Menyiapkan layar…";
    updateScreenChips();

    bindLanEvents();
    bindP2pEvents();
    // Start LAN server in app / local host so LAN + Wi-Fi Direct modes are real.
    if (lan.bridge() || isLocalLanPage()) {
      startLanServer().then((ok) => {
        if (ok) {
          state.connPath = "Belum terhubung";
          updateScreenChips();
          if (window.RK.micPanel) window.RK.micPanel.renderQr();
        }
      });
    }

    // Wi-Fi Direct hanya membuat jalur P2P; LAN + PeerJS tetap siap sebagai fallback.
    // Di mode auto, aktifkan juga Wi-Fi Direct bila didukung agar prioritas koneksi otomatis terpenuhi.
    const wdAvailable = (typeof window.RK.wifiDirectAvailable === "function") ? window.RK.wifiDirectAvailable() : !!(lan.bridge() && typeof lan.bridge().startWifiDirect === "function");
    if (state.connMode === "wifi-direct" || (state.connMode === "auto" && wdAvailable)) startNativeWifiDirect("screen");

    // PeerJS + STUN/TURN selalu disiapkan sebagai koneksi Internet/cadangan.
    const peer = new Peer(SCREEN_ID + code, peerConfig());
    state.screenPeer = peer;

    peer.on("open", () => {
      idRetries = 0;
      if (!state.lan.ip) state.connPath = state.connMode === "lan" ? "LAN" : "Belum terhubung";
      else state.connPath = "Belum terhubung";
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
        const directConnected = state.connMode === "wifi-direct" && connectedCount() > 0;
        if (state.connMode !== "lan" && !directConnected) {
          state.connPath = "Layar gagal: " + err.type;
          updateScreenChips();
          toast("Layar belum siap: " + err.type + ". Periksa koneksi Internet.", true, 8000);
        }
      }
    });
    startPing();
  }

  function restartScreenWifiDirect() {
    if (state.role !== "screen") return;
    const room = state.roomCode;
    stopScreen();
    if (room) state.roomCode = room;
    startScreen(true);
  }

  function stopScreen() {
    [1, 2, 3].forEach((ch) => markDisconnected(ch, false));
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (state.screenPeer) { try { state.screenPeer.destroy(); } catch (_) {} }
    state.screenPeer = null;
    stopLanServer();
    try { const b = lan.bridge(); if (b && b.stopWifiDirect) b.stopWifiDirect(); } catch (_) {}
  }

  function qrPayload(ch) {
    const code = state.roomCode || ensureRoomCode();
    const base = publicBase() + "?mic=" + code + "&ch=" + ch;
    // Sertakan IP host LAN agar mic (mode LAN/app) bisa langsung connect ke host.
    if (state.lan.ip) return base + "&host=" + encodeURIComponent(state.lan.ip);
    return base;
  }

  /* ���������� SISI MIC ���������� */
  let micRetry = null;
  let micRetries = 0;

  function clearMicRetry() {
    if (micRetry) { clearTimeout(micRetry); micRetry = null; }
  }

  function onMicClose(source) {
    if (!state.mic.on) return;
    // Event close/error koneksi lama tidak boleh mematikan / me-retry koneksi baru.
    if (source && state.micCall && state.micCall !== source) return;
    if (lan.switchingToInternet) return;
    logMic(i18n.t("disconnected"));
    scheduleMicRetry();
  }

  function scheduleMicRetry() {
    if (!state.mic.on || micRetry || lan.switchingToInternet) return;
    micRetries++;
    const delay = Math.min(2000 * Math.min(micRetries, 4), 8000);
    micRetry = setTimeout(() => {
      micRetry = null;
      if (state.mic.on) startMic(state.mic.code, state.mic.channel || 1, true);
    }, delay);
  }

  async function startLanOffer() {
    if (!lan.micWs || !A.micStream() || lan.switchingToInternet || micTransportConnected()) return;
    try { lan.micPc && lan.micPc.close(); } catch (_) {}
    lan.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: [] });
    lan.micPc = pc;
    const stream = A.micStream();
    stream.getTracks().forEach((track) => { try { track.contentHint = "speech"; } catch (_) {} pc.addTrack(track, stream); });
    pc.onicecandidate = (ev) => {
      if (ev.candidate) lanSendObj(lan.micWs, { type: "ice", ch: state.mic.channel || 1, candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        clearTimeout(lan.fallbackTimer);
        lan.fallbackTimer = 0;
        lan.switchingToInternet = false;
        state.connPath = "LAN";
        updateMicChips();
        logMic(i18n.t("micConnectedTo"));
      }
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
        if (lan.switchingToInternet || lan.micPc !== pc) return;
        if (state.mic.on && state.connMode !== "internet") {
          if (state.connMode === "wifi-direct" || (state.connMode === "auto" && lan.fallbackMode === "lan-then-peer" && !lan.forceInternet)) {
            schedulePeerJsFallback(state.mic.code || "", state.mic.channel || 1, 1200);
          } else scheduleMicRetry();
        }
      }
    };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    lanSendObj(lan.micWs, { type: "offer", ch: state.mic.channel || 1, sdp: pc.localDescription });
  }

  async function startMicViaLan(code, ch) {
    const host = (state.lanHost || lanHostDefault() || "").trim();
    const b = lan.bridge();
    bindLanEvents();

    // 1) Bridge app (RKLAN): pakai koneksi lokal native.
    if (b) {
      try {
        if (!host) return false;
        if (b.connect) await Promise.resolve(b.connect(host, LAN_PORT));
        lan.micWs = { readyState: 1, send: (t) => { try { b.send(t); } catch (_) {} }, close: () => {} }; // shim
        logMic("LAN: mencari layar…");
        // hello dikirim saat event rk-lan-open; juga coba kirim langsung
        setTimeout(() => { try { b.send(JSON.stringify({ type: "hello", role: "mic", ch, room: code })); } catch (_) {} }, 600);
        setTimeout(() => { if (state.mic.on && !lan.micPc && state.connMode !== "internet") startLanOffer(); }, 1400);
        return true;
      } catch (e) { console.warn("lan bridge fail", e); }
    }

    // 2) Native WS ke host (halaman lokal / IP diketahui, tanpa app bridge)
    if (host) {
      try {
        const ws = await connectLanWebSocket(host, LAN_PORT);
        lan.micWs = ws;
        ws.onmessage = (ev) => handleLanMessage(ev.data, ws);
        ws.onclose = () => { if (lan.micWs === ws) lan.micWs = null; if (state.mic.on && state.connMode === "lan") { logMic(i18n.t("disconnected")); scheduleMicRetry(); } };
        ws.onerror = () => {};
        lanSendObj(ws, { type: "hello", role: "mic", ch, room: code });
        logMic("LAN: menghubungi " + host + "…");
        // beri waktu screen merespon hello-ack lalu kirim offer
        setTimeout(() => { if (state.mic.on && lan.micWs === ws && !lan.micPc) startLanOffer(); }, 700);
        return true;
      } catch (e) { console.warn("lan ws fail", e); }
    }

    return false;
  }

  async function startMicViaPeer(code, ch, isRetry) {
    if (micTransportConnected()) return;
    clearTimeout(lan.fallbackTimer);
    lan.fallbackTimer = 0;
    // Hentikan percobaan LAN dulu sebelum pindah Internet.
    if (lan.micWs) { try { lan.micWs.send && lan.micWs.send(JSON.stringify({ type: "bye", ch: ch || 1 })); } catch (_) {} try { lan.micWs.close && lan.micWs.close(); } catch (_) {} lan.micWs = null; }
    if (lan.micPc) { try { lan.micPc.close(); } catch (_) {} lan.micPc = null; }
    try { const b = lan.bridge(); if (b && b.stop) b.stop(); } catch (_) {}
    lan.pendingIce = [];
    if (state.micPeer) { try { state.micPeer.destroy(); } catch (_) {} state.micPeer = null; }
    if (!isRetry) micRetries = 0;

    updateMicChips();
    logMic(i18n.t("micWaitScreen"));

    const peer = new Peer("rk-mic-" + code + "-" + ch + "-" + randomCode(4), peerConfig());
    state.micPeer = peer;

    peer.on("open", () => {
      const screenId = SCREEN_ID + code;
      const conn = peer.connect(screenId, { reliable: true, metadata: { role: "mic", ch } });
      state.micConn = conn;
      conn.on("open", () => { try { conn.send({ type: "mic-hello", ch }); } catch (_) {} });
      conn.on("data", (msg) => {
        if (!msg) return;
        if (msg.type === "ping") { try { conn.send({ type: "pong" }); } catch (_) {} }
        if (msg.type === "screen-hi") logMic(i18n.t("micConnectedTo"));
      });
      const closeStatusChannel = () => { if (state.micConn === conn) state.micConn = null; };
      conn.on("close", closeStatusChannel);
      conn.on("error", closeStatusChannel);

      const micStream = A.micStream();
      try { micStream.getAudioTracks().forEach((t) => { try { t.contentHint = "speech"; } catch (_) {} }); } catch (_) {}
      const call = peer.call(screenId, micStream, { metadata: { type: "mic", ch } });
      state.micCall = call;
      if (call) {
        call.on("iceStateChanged", (ice) => {
          if (ice === "failed") logMic("Koneksi audio gagal (ICE). Coba jaringan Internet / mode Auto.");
        });
        call.on("stream", () => {
          micRetries = 0;
          clearTimeout(lan.fallbackTimer);
          lan.fallbackTimer = 0;
          lan.switchingToInternet = false;
          logMic(i18n.t("micConnectedTo"));
          detectPath(call.peerConnection).then((p) => {
            state.connPath = p;
            updateMicChips();
            updateScreenChips();
          });
        });
        call.on("close", () => onMicClose(call));
        call.on("error", () => onMicClose(call));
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
  }

  async function startMic(code, ch, isRetry) {
    const norm = normalizeRoomCode(code);
    const hasCode = !!norm;
    if (norm) state.mic.code = norm;
    state.mic.channel = ch >= 1 && ch <= 3 ? ch : 1;
    clearMicRetry();
    const wifiDirectSupported = (typeof window.RK.wifiDirectAvailable === "function") ? window.RK.wifiDirectAvailable() : !!(lan.bridge() && typeof lan.bridge().startWifiDirect === "function");
    const lanPossible = !!(lan.bridge() || isLocalLanPage() || (state.lanHost || lanHostDefault() || "").trim());
    if (!hasCode && !wifiDirectSupported && !lanPossible) {
      toast(i18n.t("roomInvalid"), true);
      logMic(i18n.t("roomInvalid"));
      return false;
    }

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

    // bersihkan koneksi lama
    if (state.micConn) { try { state.micConn.close(); } catch (_) {} state.micConn = null; }
    if (state.micCall) { try { state.micCall.close(); } catch (_) {} state.micCall = null; }
    if (state.micPeer) { try { state.micPeer.destroy(); } catch (_) {} state.micPeer = null; }
    if (lan.micWs) { try { lan.micWs.close && lan.micWs.close(); } catch (_) {} lan.micWs = null; }
    if (lan.micPc) { try { lan.micPc.close(); } catch (_) {} lan.micPc = null; }
    lan.pendingIce = [];
    clearMicRetry();   // event close koneksi lama tidak boleh memicu retry tambahan
    clearTimeout(lan.fallbackTimer);
    lan.fallbackTimer = 0;

    if (!isRetry) { micRetries = 0; lan.forceInternet = false; lan.wdAttempted = false; lan.fallbackMode = "peer"; }
    updateMicChips();

    const mode = state.connMode;
    const host = (state.lanHost || lanHostDefault() || "").trim();
    const wdAvailable = (typeof window.RK.wifiDirectAvailable === "function") ? window.RK.wifiDirectAvailable() : !!(lan.bridge() && typeof lan.bridge().startWifiDirect === "function");

    if (mode === "wifi-direct") {
      // Setelah Wi-Fi Direct/LAN gagal, PeerJS + STUN/TURN adalah cadangan.
      if (lan.forceInternet) {
        await startMicViaPeer(norm, state.mic.channel, isRetry);
        return true;
      }
      logMic("Wi-Fi Direct: menyambungkan P2P tanpa router.");
      const ok = await startMicViaWifiDirect(norm, state.mic.channel, "peer");
      if (ok) return true;
      logMic("Wi-Fi Direct tidak tersedia, mencoba PeerJS + TURN.");
      lan.forceInternet = true;
      await startMicViaPeer(norm, state.mic.channel, isRetry);
      return true;
    }

    if (mode === "lan") {
      logMic("LAN: menyambungkan.");
      const ok = await startMicViaLan(norm, state.mic.channel);
      if (!ok) { logMic("LAN tidak tersedia. Isi Host LAN / gunakan app."); scheduleMicRetry(); }
      return true;
    }

    // AUTO: prioritas Wi-Fi Direct -> LAN -> Internet
    if (mode === "auto") {
      // 1) Wi-Fi Direct (paling langsung, tanpa router; butuh APK/Windows shell)
      if (wdAvailable && !lan.forceInternet && !lan.wdAttempted) {
        lan.wdAttempted = true;
        logMic("Otomatis: mencoba Wi-Fi Direct...");
        const wdOk = await startMicViaWifiDirect(norm, state.mic.channel, "lan-then-peer");
        if (wdOk) return true;
        // gagal mulai Wi-Fi Direct -> lanjut ke LAN
      }

      // 2) LAN
      if ((lan.bridge() || isLocalLanPage() || host) && !lan.forceInternet) {
        logMic("Otomatis: mencoba LAN...");
        const lanOk = await startMicViaLan(norm, state.mic.channel);
        if (lanOk) {
          clearTimeout(lan.fallbackTimer);
          lan.switchingToInternet = false;
          lan.fallbackTimer = setTimeout(() => {
            if (state.mic.on && !lan.switchingToInternet && !micTransportConnected() && (!lan.micPc || lan.micPc.connectionState !== "connected")) {
              if (!norm) { logMic("Kode room belum diketahui. Scan QR layar."); lan.switchingToInternet = false; return; }
              logMic("LAN tidak merespons, coba Internet.");
              lan.switchingToInternet = true;
              clearMicRetry();
              lan.forceInternet = true;
              startMicViaPeer(norm, state.mic.channel, true).finally(() => { lan.switchingToInternet = false; });
            }
          }, 3500);
          return true;
        }
        // tidak bisa mulai LAN, lanjut Internet
      }

      // 3) Internet (fallback terakhir, butuh kode room)
      if (!hasCode) {
        logMic("Kode room belum diketahui. Scan QR layar.");
        toast(i18n.t("roomInvalid"), true);
        return false;
      }
      lan.fallbackMode = "peer";
      await startMicViaPeer(norm, state.mic.channel, isRetry);
      return true;
    }

    if (!hasCode) {
      logMic("Kode room belum diketahui. Scan QR layar.");
      toast(i18n.t("roomInvalid"), true);
      return false;
    }
    await startMicViaPeer(norm, state.mic.channel, isRetry);
    return true;
  }
  function stopMic(full) {
    clearMicRetry();
    clearTimeout(lan.fallbackTimer);
    lan.fallbackTimer = 0;
    lan.switchingToInternet = false;
    lan.forceInternet = false;
    if (state.micConn) { try { state.micConn.close(); } catch (_) {} state.micConn = null; }
    if (state.micCall) { try { state.micCall.close(); } catch (_) {} state.micCall = null; }
    if (state.micPeer) { try { state.micPeer.destroy(); } catch (_) {} state.micPeer = null; }
    if (lan.micWs) { try { lan.micWs.send && lan.micWs.send(JSON.stringify({ type: "bye", ch: state.mic.channel || 1 })); } catch (_) {} try { lan.micWs.close && lan.micWs.close(); } catch (_) {} lan.micWs = null; }
    if (lan.micPc) { try { lan.micPc.close(); } catch (_) {} lan.micPc = null; }
    lan.pendingIce = [];
    try {
      const b = lan.bridge();
      if (b && b.stop) b.stop();
      if (b && b.stopWifiDirect) b.stopWifiDirect();
    } catch (_) {}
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

  function lanInfo() { return { ip: state.lan.ip, port: state.lan.port, active: lan.serverReady }; }

  /* Cari host Ria Karaoke di LAN tanpa scan QR. */
  async function findLanScreen(timeoutMs) {
    const b = lan.bridge();
    if (!b || !b.discover) return null;
    const wait = Math.max(1000, timeoutMs || 5000);
    return new Promise((resolve) => {
      let done = false;
      let timer = 0;
      const finish = (value) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("rk-lan-discovered", onDiscovered);
        try { if (b.stopDiscovery) b.stopDiscovery(); } catch (_) {}
        resolve(value || null);
      };
      const onDiscovered = (ev) => {
        let d = ev.detail || {};
        if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { d = {}; } }
        if (d.app && d.app !== "ria-karaoke") return;
        if (d.role && d.role !== "screen") return;
        const host = String(d.host || d.ip || "").trim();
        const room = normalizeRoomCode(String(d.room || d.roomCode || d.code || ""));
        if (!host || !room) return;
        finish({
          host,
          ip: host,
          port: parseInt(d.port, 10) || LAN_PORT,
          room,
          name: d.name || d.appName || "Ria Karaoke"
        });
      };
      window.addEventListener("rk-lan-discovered", onDiscovered);
      timer = setTimeout(() => finish(null), wait);
      Promise.resolve().then(() => b.discover()).catch(() => finish(null));
    });
  }

  /* Estimasi latency mic masuk dari WebRTC stats (RTT/2 + jitter buffer). */
  async function estimateSync(ch) {
    const channel = (ch >= 1 && ch <= 3) ? ch : 1;
    const c = channels[channel];
    const pc = (c && c.call && c.call.peerConnection) ? c.call.peerConnection : (c && c.pc ? c.pc : null);
    const result = { estimateMs: 0, rttMs: 0, jitterMs: 0, source: pc ? "webrtc" : (c && c.transport === "lan" ? "lan" : "none") };
    if (c && c.transport === "lan") result.source = "lan";
    if (!pc || !pc.getStats) return result;

    let rtt = 0;
    let jitter = 0;
    try {
      const stats = await pc.getStats();
      stats.forEach((report) => {
        const kind = report.kind || report.mediaType || "";
        if (kind && kind !== "audio") return;
        if (report.type === "remote-inbound-rtp" && typeof report.roundTripTime === "number") {
          rtt = Math.max(rtt, report.roundTripTime * 1000);
        }
        if (report.type === "inbound-rtp" && report.jitterBufferDelay && report.jitterBufferEmittedCount) {
          jitter = Math.max(jitter, (report.jitterBufferDelay / report.jitterBufferEmittedCount) * 1000);
        }
      });
    } catch (_) {}
    result.rttMs = Math.round(rtt);
    result.jitterMs = Math.round(jitter);
    result.estimateMs = Math.round(Math.min(500, Math.max(0, rtt / 2 + jitter)));
    return result;
  }

  window.RK.peer = {
    startScreen, stopScreen, restartScreenWifiDirect, qrPayload, updateScreenChips, updateMicChips, logMic,
    startMic, stopMic, reconnectMic, detectPath, connectedCount, lanInfo, estimateSync, findLanScreen
  };
})();
