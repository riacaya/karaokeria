/* Koneksi mic layar: Wi-Fi Direct (otomatis) + LAN (cadangan) */
(function () {
  "use strict";
  const { state, $, toast, ensureRoomCode, normalizeRoomCode, publicBase, randomCode, savePref, KEYS, i18n, LAN_PORT, lanAvailable, lanHostDefault } = window.RK;
  const A = window.RK.audio;

  /* ---------- UI chips ---------- */
  function setChip(sel, text) { const el = $(sel); if (el) el.textContent = text; }
  function connectedCount() { return state.micChannels.filter((c) => c.connected).length; }

  function updateScreenChips() {
    setChip("[data-room-code]", state.roomCode || "------");
    let path = (state.connPath && state.connPath !== "-" && state.connPath !== "-") ? state.connPath : "Belum terhubung";
    if (state.lan.ip) path += " | LAN " + state.lan.ip;
    if (!(state.role === "mic" && state.micStatusText)) {
      setChip("[data-conn-path]", path);
      setChip("[data-mic-path]", path);
    }
    const count = connectedCount();
    setChip("[data-mic-count]", count + "/1 mic");
    const panelCount = $("[data-panel-mic-count]");
    if (panelCount) panelCount.textContent = count + "/1";
  }
  function updateMicChips() {
    const live = state.mic.on && !state.mic.mute;
    setChip("[data-mic-conn]", live ? i18n.t("micOn") : i18n.t("micOff"));
    const mode = state.connMode === "lan" ? "LAN" : "WFD";
    setChip("[data-mic-ch]", mode + " / CH " + (state.mic.channel || 1));
    updateScreenChips();
  }

  function dlog(msg) { try { window.RK.debugLog && window.RK.debugLog.push(msg); } catch (_) {} }
  function logMic(msg) {
    const text = String(msg || "");
    state.micStatusText = text;
    dlog("mic: " + text);
    const el = $("[data-mic-status]");
    if (el) el.textContent = text;
    if (state.role === "mic") {
      const short = text.replace(/\s+/g, " ").trim().slice(0, 42);
      const shown = short || (state.connPath && state.connPath !== "-" ? state.connPath : "Belum terhubung");
      setChip("[data-conn-path]", shown);
      setChip("[data-mic-path]", shown);
    }
  }

  /* ---------- Network path detection (LAN) ---------- */
  async function detectPath(pc) {
    if (!pc || !pc.getStats) return "LAN";
    try {
      const stats = await pc.getStats();
      let pair = null;
      stats.forEach((r) => { if (r.type === "candidate-pair" && (r.state === "succeeded" || r.nominated) && r.selected !== false) pair = r; });
      if (!pair) stats.forEach((r) => { if (r.type === "candidate-pair" && r.state === "succeeded") pair = r; });
      if (!pair) return "LAN";
      let localType = "";
      stats.forEach((r) => { if (r.type === "local-candidate" && r.id === pair.localCandidateId) localType = r.candidateType; });
      if (localType === "host") return "LAN (langsung)";
      if (localType === "srflx") return "LAN (NAT)";
      if (localType === "relay") return "LAN (relay)";
      return "LAN";
    } catch (_) { return "LAN"; }
  }

  /* ---------- Channels (layar) ---------- */
  const channels = {
    1: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null, pendingIce: [] },
    2: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null, pendingIce: [] },
    3: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null, pendingIce: [] },
    4: { conn: null, call: null, lastSeen: 0, viz: null, pathTimer: null, transport: null, pc: null, ws: null, pendingIce: [] }
  };
  let pingTimer = null;

  function panel() { return window.RK.micPanel; }

  function markConnected(ch, stream, call, transport) {
    const c = channels[ch];
    const m = state.micChannels[ch - 1];
    if (m.connected) { dlog("screen: markConnected skip ch="+ch+" already connected"); return false; }
    m.connected = true;
    dlog("screen: markConnected ch="+ch+" transport="+(transport||c.transport||"lan")+" tracks="+(stream&&stream.getTracks?stream.getTracks().length:0));
    c.call = call || null;
    c.lastSeen = Date.now();
    c.transport = transport || c.transport || "lan";

    A.ensureMixer();
    A.attachChannel(ch, stream);
    A.setChannelVolume(ch, m.volume);

    const unlock = document.querySelector("[data-audio-unlock]");
    Promise.resolve(A.resumeAll && A.resumeAll()).then(() => {
      const st = A.ctxState ? A.ctxState() : "none";
      const running = st === "running";
      if (running) {
        if (unlock) unlock.classList.add("hidden");
        return true;
      }
      return A.enableNativeOutput().then((playing) => {
        dlog("screen: nativeOutput playing="+playing+" ctx="+st);
        if (unlock) unlock.classList.toggle("hidden", playing);
        if (!playing && unlock) unlock.classList.remove("hidden");
        if (!playing) toast("Tekan \"Aktifkan suara mic\" di layar untuk mengeluarkan suara.", true, 10000);
        return playing;
      });
    }).catch((e) => {
      dlog("screen: resumeAll err " + (e && e.message));
      A.enableNativeOutput().then((playing) => {
        dlog("screen: nativeOutput(fallback) playing="+playing);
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
    state.connPath = c.transport === "lan" ? "LAN (menyambung audio...)" : (state.connPath || "LAN");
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
    if (panel()) { panel().setStatus(ch, "off"); if (panel().refreshStatuses) panel().refreshStatuses(); }
    updateScreenChips();
    if (notify) toast("MIC " + ch + " " + i18n.t("disconnected"));
  }

  /* ---------- Native LAN bridge (RKLAN) ---------- */
  const lan = {
    serverReady: false,
    micWs: null,
    micPc: null,
    pendingIce: [],
    fallbackTimer: 0,
    offerWatch: 0,
    offerSentAt: 0,
    wdAttempted: false
  };

  function nativeRkLanHost() {
    try {
      const wv = window.chrome && window.chrome.webview;
      return wv && wv.hostObjects ? wv.hostObjects.RKLAN : null;
    } catch (_) { return null; }
  }
  function lanBridge() {
    if (window.RKLAN && typeof window.RKLAN === "object") return window.RKLAN;
    return nativeRkLanHost();
  }
  function isLocalLanPage() {
    try {
      const h = location.hostname;
      return location.protocol === "http:" && !!h && h !== "localhost" && h !== "127.0.0.1" && !location.host.endsWith("github.io");
    } catch (_) { return false; }
  }
  function normalizeLanHost(host) {
    if (!host) return "";
    return String(host).trim().replace(/^https?:\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "");
  }
  function isIpv4(host) { return /^(\d{1,3}\.){3}\d{1,3}$/.test(String(host || "").trim()); }
  function lanHosts() {
    const hosts = [];
    const push = (v) => {
      const h = normalizeLanHost(v);
      if (!h) return;
      if (!hosts.includes(h)) hosts.push(h);
    };
    push(state.lanHost);
    push(state.lan && state.lan.ip);
    push(lanHostDefault());
    try { push(location.hostname); } catch (_) {}
    return hosts.filter((h) => h && h !== "localhost" && h !== "127.0.0.1");
  }

  function lanSendObj(ws, obj) {
    const text = JSON.stringify(obj);
    try {
      if (ws && ws.readyState === 1 && ws.send) { ws.send(text); return true; }
    } catch (_) {}
    const b = lanBridge();
    if (b && b.send) { try { b.send(text); return true; } catch (_) {} }
    return false;
  }
  function lanBroadcast(obj) {
    const text = JSON.stringify(obj);
    const b = lanBridge();
    if (b && b.broadcast) { try { b.broadcast(text); return true; } catch (_) {} }
    return false;
  }
  function lanReplyToSender(senderWs, obj) {
    if (senderWs && senderWs.readyState === 1 && senderWs.send) {
      try { senderWs.send(JSON.stringify(obj)); return true; } catch (_) {}
    }
    return lanSendObj(null, obj);
  }

  function tuneReceiverLatency(pc) {
    if (!pc || !pc.getReceivers) return;
    try {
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

  /* ---------- LAN signaling (WebRTC over WS/bridge, tanpa internet) ---------- */
  async function handleLanOfferAsScreen(msg, senderWs) {
    // Sementara 1 mic saja (1:1 seperti referensi).
    const targetCh = 1;
    msg.ch = 1;
    const c = channels[targetCh];
    dlog("screen: offer received ch=" + targetCh);
    try { c.pc && c.pc.close(); } catch (_) {}
    c.ws = senderWs || null;
    c.transport = "lan";
    c.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: [] });
    c.pc = pc;
    c.lastSeen = Date.now();
    pc.ontrack = (ev) => {
      tuneReceiverLatency(pc);
      const stream = (ev.streams && ev.streams[0]) || new MediaStream([ev.track]);
      dlog("screen: ontrack MIC " + targetCh + " tracks=" + (stream.getTracks ? stream.getTracks().length : 0));
      markConnected(targetCh, stream, null, "lan");
    };
    pc.onicecandidate = (ev) => {
      if (ev.candidate) lanReplyToSender(senderWs, { type: "ice", ch: targetCh, candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (channels[targetCh].pc !== pc) return;
      dlog("screen: pc " + pc.connectionState + " ice=" + pc.iceConnectionState);
      try { if (pc.connectionState === "connected") window.RK.audio.resumeAll && window.RK.audio.resumeAll(); } catch (_) {}
      if (pc.connectionState === "connected") {
        channels[targetCh].lastSeen = Date.now();
        state.connPath = "LAN";
        updateScreenChips();
        toast("MIC " + targetCh + " audio tersambung");
      }
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
        markDisconnected(targetCh, true);
      }
    };
    await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    const sent = lanReplyToSender(senderWs, { type: "answer", ch: targetCh, sdp: pc.localDescription });
    dlog("screen: answer MIC " + targetCh + " sent=" + (sent ? "ok" : "gagal"));
    logMic("Answer MIC " + targetCh + " dikirim: " + (sent ? "ok" : "gagal"));
    toast("Answer MIC " + targetCh + " dikirim" + (sent ? "" : " (gagal)"));
    for (const cand of c.pendingIce.splice(0)) {
      try { await pc.addIceCandidate(cand); } catch (_) {}
    }
  }

  async function handleLanAnswerAsMic(msg) {
    if (!lan.micPc) return;
    try {
      clearTimeout(lan.offerWatch);
      lan.offerWatch = 0;
      await lan.micPc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
      for (const cand of lan.pendingIce.splice(0)) {
        try { await lan.micPc.addIceCandidate(cand); } catch (_) {}
      }
      state.connPath = "LAN";
      updateMicChips();
      logMic(i18n.t("micConnectedTo"));
    } catch (e) {
      console.warn("lan answer", e);
      logMic("Gagal memproses jawaban layar. Mencoba ulang...");
      try { lan.micPc && lan.micPc.close(); } catch (_) {}
      lan.micPc = null;
      lan.pendingIce = [];
      scheduleMicRetry();
    }
  }

  async function handleLanIce(msg, asScreenCh) {
    const cand = msg.candidate;
    if (!cand) return;
    if (asScreenCh) {
      const c = channels[asScreenCh];
      const pc = c && c.pc;
      if (pc && pc.remoteDescription) { try { await pc.addIceCandidate(cand); } catch (_) {} }
      else if (c) c.pendingIce.push(cand);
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
        logMic("Layar merespons. Menyiapkan WebRTC...");
        if (!lan.micPc && state.mic.on) startLanOffer();
      } else if (msg.type === "answer") {
        logMic("Jawaban layar diterima. Menghubungkan audio...");
        await handleLanAnswerAsMic(msg);
      } else if (msg.type === "ice") {
        await handleLanIce(msg, 0);
      } else if (msg.type === "ping") {
        lanSendObj(lan.micWs, { type: "pong", ch: state.mic.channel || 1 });
      }
    }
  }

  /* ---------- Wi-Fi Direct (native bridge) ---------- */
  function startNativeWifiDirect(role) {
    const b = lanBridge();
    if (!b || typeof b.startWifiDirect !== "function") { dlog("wifi-direct unavailable"); return false; }
    try {
      const raw = b.startWifiDirect(role || "screen");
      if (raw && typeof raw.then === "function") raw.catch((e) => console.warn("wifi direct start", e));
      return true;
    } catch (e) {
      console.warn("wifi direct start", e);
      return false;
    }
  }

  function stopNativeWifiDirect() {
    const b = lanBridge();
    if (!b || typeof b.stopWifiDirect !== "function") return;
    try { b.stopWifiDirect(); } catch (_) {}
  }

  function p2pInfo(raw) {
    if (!raw) return {};
    if (typeof raw === "string") { try { return JSON.parse(raw); } catch (_) { return {}; } }
    return raw;
  }

  async function waitForP2pReady(role, timeoutMs) {
    const b = lanBridge();
    if (!b || typeof b.startWifiDirect !== "function") return { ok: false, reason: "unsupported" };
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      function cleanup() {
        window.removeEventListener("rk-p2p-ready", onReady);
        window.removeEventListener("rk-p2p-error", onError);
        clearTimeout(timer);
      }
      function finish(ok, data) {
        if (done) return;
        done = true;
        cleanup();
        resolve({ ok, data: data || {} });
      }
      function onReady(ev) {
        const d = p2pInfo(ev && ev.detail);
        if (d.role && d.role !== role) return;
        if (!d.ip && !d.host) return;
        finish(true, d);
      }
      function onError(ev) {
        const d = p2pInfo(ev && ev.detail);
        if (d.role && d.role !== role) return;
        finish(false, d);
      }
      window.addEventListener("rk-p2p-ready", onReady);
      window.addEventListener("rk-p2p-error", onError);
      timer = setTimeout(() => finish(false, { reason: "timeout" }), timeoutMs || 12000);
      if (!startNativeWifiDirect(role)) finish(false, { reason: "unsupported" });
    });
  }

  function p2pHost(data) {
    const d = p2pInfo(data);
    return normalizeLanHost(d.ip || d.host || "");
  }

  /* ---------- Screen (LAN server) ---------- */
  async function startLanServer() {
    const b = lanBridge();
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
    const b = lanBridge();
    try { b && b.stop && b.stop(); } catch (_) {}
    lan.serverReady = false;
    state.lan.ip = "";
  }

  function bindLanEvents() {
    if (lan._bound) return;
    lan._bound = true;
    window.addEventListener("rk-lan-open", () => {
      dlog("ws open role=" + state.role);
      if (state.role === "mic") {
        lanSendObj(null, { type: "hello", role: "mic", ch: state.mic.channel || 1, room: state.mic.code || "" });
        if (state.mic.on && !lan.micPc) {
          setTimeout(() => { if (state.mic.on && !micConnected()) startLanOffer(); }, 300);
        }
      }
    });
    window.addEventListener("rk-lan-message", (ev) => {
      const d = ev.detail;
      const msg = (d && typeof d === "object" && "message" in d) ? d.message : d;
      try { const t = typeof msg === 'string' ? JSON.parse(msg).type : (msg && msg.type); dlog("ws msg " + (t||"?")); } catch(_) { dlog("ws msg ?"); }
      handleLanMessage(msg, null);
    });
    window.addEventListener("rk-lan-close", () => {
      dlog("ws close role=" + state.role);
      if (state.role === "mic" && state.mic.on) {
        if (lan.micPc && lan.micPc.connectionState === "connected") return;
        logMic(i18n.t("disconnected"));
        scheduleMicRetry();
      }
    });
    // P2P siap: simpan IP host agar QR/LAN cadangan otomatis pakai alamat yang benar.
    window.addEventListener("rk-p2p-ready", (ev) => {
      const d = p2pInfo(ev && ev.detail);
      const host = p2pHost(d);
      dlog("p2p ready role=" + (d && d.role) + " host=" + (host||""));
      if (!host) return;
      if (state.role === "screen") {
        state.lan.ip = host;
        state.lan.port = LAN_PORT;
        state.connPath = state.connPath === "-" ? "Belum terhubung" : state.connPath;
        updateScreenChips();
        if (window.RK.micPanel) window.RK.micPanel.renderQr();
      } else if (state.role === "mic") {
        state.lanHost = host;
        savePref(KEYS.lanHost, host);
        const hostInput = $("[data-lan-host-input]");
        if (hostInput) hostInput.value = host;
      }
    });
  }

  function startPing() {
    if (pingTimer) return;
    pingTimer = setInterval(() => {
      [1, 2, 3].forEach((ch) => {
        const c = channels[ch];
        if (c.ws && c.ws.readyState === 1) {
          try { c.ws.send(JSON.stringify({ type: "ping", ch, t: Date.now() })); } catch (_) {}
          if (Date.now() - c.lastSeen > 25000) markDisconnected(ch, true);
        } else if (c.pc && c.transport === "lan") {
          if (Date.now() - c.lastSeen > 25000 && c.pc.connectionState !== "connected") markDisconnected(ch, true);
        }
      });
      if (lan.serverReady) lanBroadcast({ type: "ping-screen", t: Date.now() });
    }, 10000);
  }

  function startScreen(preserveRoom) {
    if (state.screenPeer) return;
    const code = preserveRoom && state.roomCode ? state.roomCode : randomCode(6);
    state.roomCode = code;
    savePref(KEYS.room, code);
    state.screenPeer = { local: true };
    state.connPath = "Menyiapkan layar...";
    updateScreenChips();

    bindLanEvents();
    // LAN server (APK/Windows shell/local host)
    if (lanBridge() || isLocalLanPage()) {
      startLanServer().then((ok) => {
        state.connPath = ok ? "Belum terhubung" : "LAN tidak tersedia";
        updateScreenChips();
        if (window.RK.micPanel) window.RK.micPanel.renderQr();
      });
    } else {
      state.connPath = "LAN tidak tersedia";
      updateScreenChips();
    }

    // Wi-Fi Direct (otomatis) bila mode aktif
    if (state.connMode === "wifi-direct") startNativeWifiDirect("screen");

    startPing();
    if (window.RK.micPanel) window.RK.micPanel.renderQr();
    updateScreenChips();
  }

  function stopScreen() {
    [1, 2, 3].forEach((ch) => markDisconnected(ch, false));
    stopLanServer();
    stopNativeWifiDirect();
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    state.screenPeer = null;
    state.connPath = "-";
    updateScreenChips();
  }

  /* ---------- Mic (LAN / Wi-Fi Direct) ---------- */
  let micRetry = null;
  let micRetries = 0;

  function clearMicRetry() {
    if (micRetry) { clearTimeout(micRetry); micRetry = null; }
  }

  function micConnected() {
    return !!(lan.micPc && lan.micPc.connectionState === "connected");
  }

  function scheduleMicRetry() {
    if (!state.mic.on || micRetry) return;
    micRetries++;
    const delay = Math.min(1500 * Math.min(micRetries, 4), 7000);
    micRetry = setTimeout(() => {
      micRetry = null;
      if (state.mic.on && !micConnected()) startMic(state.mic.code, state.mic.channel || 1, true);
    }, delay);
  }

  async function startLanOffer() {
    if (!lan.micWs || !A.micStream() || micConnected()) return;
    if (lan.micPc) {
      const st = lan.micPc.signalingState;
      const cs = lan.micPc.connectionState;
      if ((st === "have-local-offer" || cs === "connecting" || cs === "new") && lan.micPc.localDescription && !lan.micPc.remoteDescription) {
        // Offer sudah terkirim tapi answer belum datang; tunggu watcher.
        return;
      }
      if (cs === "connecting" || cs === "new") return;
    }
    try { lan.micPc && lan.micPc.close(); } catch (_) {}
    lan.pendingIce = [];
    const pc = new RTCPeerConnection({ iceServers: [] });
    lan.micPc = pc;
    lan.offerSentAt = Date.now();
    const stream = A.micStream();
    stream.getTracks().forEach((track) => { try { track.contentHint = "speech"; } catch (_) {} pc.addTrack(track, stream); });
    pc.onicecandidate = (ev) => {
      if (ev.candidate) lanSendObj(lan.micWs, { type: "ice", ch: state.mic.channel || 1, candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate });
    };
    pc.onconnectionstatechange = () => {
      if (lan.micPc !== pc) return;
      if (pc.connectionState === "connected") {
        clearTimeout(lan.fallbackTimer);
        lan.fallbackTimer = 0;
        state.connPath = "LAN";
        updateMicChips();
        logMic(i18n.t("micConnectedTo"));
      }
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected" || pc.connectionState === "closed") {
        if (state.mic.on && !micConnected()) {
          logMic("Koneksi audio terputus (" + pc.connectionState + "). Mencoba ulang...");
          scheduleMicRetry();
        }
      }
    };
    try {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      lanSendObj(lan.micWs, { type: "offer", ch: state.mic.channel || 1, sdp: pc.localDescription });
      logMic("Offer terkirim. Menunggu jawaban layar...");
      clearTimeout(lan.offerWatch);
      lan.offerWatch = setTimeout(() => {
        if (lan.micPc !== pc || !state.mic.on) return;
        if (pc.remoteDescription) return;
        logMic("Belum ada jawaban layar. Mengirim ulang...");
        try { pc.close(); } catch (_) {}
        if (lan.micPc === pc) lan.micPc = null;
        lan.pendingIce = [];
        startLanOffer();
      }, 8000);
    } catch (e) {
      console.warn("offer gagal", e);
      logMic("Gagal membuat offer WebRTC. Mencoba ulang...");
      scheduleMicRetry();
    }
  }

  async function connectLanWebSocket(host, port) {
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

  async function startMicViaLan(code, ch, hostOverride) {
    const host = normalizeLanHost(hostOverride || state.lanHost || lanHostDefault() || "");
    const b = lanBridge();
    bindLanEvents();

    // 1) Bridge app (RKLAN)
    if (b) {
      try {
        if (!host) { dlog("lan connect: no host"); return false; }
        dlog("lan connect -> " + host + ":" + LAN_PORT);
        if (b.connect) await Promise.resolve(b.connect(host, LAN_PORT));
        lan.micWs = { readyState: 1, send: (t) => { try { b.send(t); } catch (_) {} }, close: () => { try { b.stop && b.stop(); } catch (_) {} } };
        logMic("LAN: menghubungi " + host + "...");
        // Kirim hello setelah koneksi terbuka; fallback timer kalau event open telat.
        setTimeout(() => { if (state.mic.on && !micConnected()) lanSendObj(null, { type: "hello", role: "mic", ch, room: code }); }, 1200);
        setTimeout(() => { if (state.mic.on && !lan.micPc) startLanOffer(); }, 2600);
        return true;
      } catch (e) { console.warn("lan bridge fail", e); }
    }

    // 2) WS langsung (halaman web / host diketahui)
    if (host) {
      try {
        const ws = await connectLanWebSocket(host, LAN_PORT);
        lan.micWs = ws;
        ws.onmessage = (ev) => handleLanMessage(ev.data, ws);
        ws.onclose = () => { if (lan.micWs === ws) lan.micWs = null; if (state.mic.on && !micConnected()) { logMic(i18n.t("disconnected")); scheduleMicRetry(); } };
        ws.onerror = () => {};
        lanSendObj(ws, { type: "hello", role: "mic", ch, room: code });
        logMic("LAN: menghubungi " + host + "...");
        setTimeout(() => { if (state.mic.on && lan.micWs === ws && !lan.micPc) startLanOffer(); }, 700);
        return true;
      } catch (e) { console.warn("lan ws fail", e); }
    }
    return false;
  }

  async function startMicViaWifiDirect(code, ch) {
    const b = lanBridge();
    if (!b || typeof b.startWifiDirect !== "function") return false;
    logMic("Wi-Fi Direct: mencari perangkat...");
    const ready = await waitForP2pReady("mic", 12000);
    if (!ready.ok) return false;
    const host = p2pHost(ready.data);
    if (!host) return false;
    state.lanHost = host;
    savePref(KEYS.lanHost, host);
    const hostInput = $("[data-lan-host-input]");
    if (hostInput) hostInput.value = host;
    const ok = await startMicViaLan(code, ch, host);
    return !!ok;
  }

  function micAccessMessage(e) {
    const name = e && e.name ? e.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") return "Izin mikrofon ditolak. Buka izin Microphone lalu coba lagi.";
    if (name === "NotFoundError" || name === "DevicesNotFoundError") return "Mikrofon tidak ditemukan di perangkat ini.";
    if (name === "NotReadableError" || name === "TrackStartError") return "Mikrofon sedang dipakai aplikasi lain.";
    if (name === "SecurityError") return "Akses mikrofon butuh koneksi aman / izin aplikasi.";
    return "Mikrofon tidak bisa diakses. Cek izin mic.";
  }

  let micStarting = false;
  async function startMic(code, ch, isRetry) {
    if (micStarting && !isRetry) { dlog("mic start skipped (already starting)"); return false; }
    micStarting = true;
    try {
    const norm = normalizeRoomCode(code);
    state.mic.channel = 1; // sementara 1 mic dulu (seperti referensi 1:1)
    if (norm) state.mic.code = norm;
    clearMicRetry();
    clearTimeout(lan.fallbackTimer);
    lan.fallbackTimer = 0;

    logMic(isRetry ? "Mencoba sambung ulang..." : "Menyiapkan mic...");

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
    if (lan.micWs) { try { lan.micWs.close && lan.micWs.close(); } catch (_) {} lan.micWs = null; }
    if (lan.micPc) { try { lan.micPc.close(); } catch (_) {} lan.micPc = null; }
    lan.pendingIce = [];
    clearMicRetry();
    if (!isRetry) { micRetries = 0; lan.wdAttempted = false; }
    updateMicChips();
    bindLanEvents();

    const mode = state.connMode === "lan" ? "lan" : "wifi-direct";
    const host = normalizeLanHost(state.lanHost || lanHostDefault() || "");
    const wdAvailable = (typeof window.RK.wifiDirectAvailable === "function") ? window.RK.wifiDirectAvailable() : !!(lanBridge() && typeof lanBridge().startWifiDirect === "function");
    logMic(mode === "wifi-direct" ? "Mencoba Wi-Fi Direct (otomatis)..." : "Mencoba koneksi LAN...");

    // Mode Wi-Fi Direct (otomatis) -> fallback LAN
    if (mode === "wifi-direct") {
      if (wdAvailable && !lan.wdAttempted) {
        lan.wdAttempted = true;
        const wdOk = await startMicViaWifiDirect(norm, state.mic.channel);
        if (wdOk) return true;
        logMic("Wi-Fi Direct tidak tersedia, mencoba LAN...");
      }
      // fallback LAN: pakai host yang ada, atau cari layar otomatis
      let lanHost = normalizeLanHost(state.lanHost || lanHostDefault() || "");
      const isP2pHost = /^192\.168\.(49|137)\./.test(lanHost);
      // Jika host dari Wi-Fi Direct gagal lalu retry, coba temukan host LAN biasa.
      if (lanBridge() && (!lanHost || (isP2pHost && isRetry))) {
        logMic("Mencari layar di LAN...");
        const found = await findLanScreen(4500);
        if (found && found.host) {
          lanHost = found.host;
          state.lanHost = lanHost;
          savePref(KEYS.lanHost, lanHost);
          if (found.room) { state.mic.code = found.room; }
        }
      }
      if (lanBridge() || isLocalLanPage() || lanHost) {
        if (lanHost) {
          const lanOk = await startMicViaLan(norm, state.mic.channel, lanHost);
          if (lanOk) return true;
        } else {
          // bridge ada tapi host belum diketahui: coba discovery sekali lagi
          const found2 = await findLanScreen(4500);
          if (found2 && found2.host) {
            state.lanHost = found2.host;
            savePref(KEYS.lanHost, found2.host);
            const lanOk = await startMicViaLan(norm, state.mic.channel, found2.host);
            if (lanOk) return true;
          }
        }
      }
      // Jika masih gagal dengan host p2p, coba sekali lagi discovery LAN biasa.
      if (isP2pHost && lanBridge()) {
        logMic("Mencari layar di LAN...");
        const found3 = await findLanScreen(4500);
        if (found3 && found3.host && found3.host !== lanHost) {
          state.lanHost = found3.host;
          savePref(KEYS.lanHost, found3.host);
          if (found3.room) { state.mic.code = found3.room; }
          const lanOk = await startMicViaLan(norm, state.mic.channel, found3.host);
          if (lanOk) return true;
        }
      }
      logMic("Tidak bisa tersambung. Scan QR layar atau isi Host LAN.");
      scheduleMicRetry();
      return false;
    }

    // Mode LAN saja
    if (lanBridge() || isLocalLanPage() || host) {
      const lanOk = await startMicViaLan(norm, state.mic.channel, host);
      if (!lanOk) { logMic("LAN tidak tersedia. Isi Host LAN / gunakan app."); scheduleMicRetry(); }
      return !!lanOk;
    }
    logMic("LAN tidak tersedia. Isi Host LAN / gunakan app.");
    scheduleMicRetry();
    return false;
    } finally {
      micStarting = false;
    }
  }

  function stopMic(full) {
    clearMicRetry();
    clearTimeout(lan.fallbackTimer);
    clearTimeout(lan.offerWatch);
    lan.fallbackTimer = 0;
    lan.offerWatch = 0;
    if (lan.micWs) { try { lan.micWs.send && lan.micWs.send(JSON.stringify({ type: "bye", ch: state.mic.channel || 1 })); } catch (_) {} try { lan.micWs.close && lan.micWs.close(); } catch (_) {} lan.micWs = null; }
    if (lan.micPc) { try { lan.micPc.close(); } catch (_) {} lan.micPc = null; }
    lan.pendingIce = [];
    try {
      const b = lanBridge();
      if (b && b.stop) b.stop();
      if (b && b.stopWifiDirect) b.stopWifiDirect();
    } catch (_) {}
    if (full) { A.stopMic(); state.mic.on = false; }
    state.connPath = "-";
    logMic("");
    updateMicChips();
    updateScreenChips();
  }

  function reconnectMic() {
    if (!state.mic.on) return;
    const ch = state.mic.channel || 1;
    stopMic(false);
    startMic(state.mic.code || "", ch, false);
  }

  function qrPayload(ch) {
    const code = state.roomCode || ensureRoomCode();
    const base = publicBase() + "?mic=" + code + "&ch=" + ch;
    if (state.lan.ip) return base + "&host=" + encodeURIComponent(state.lan.ip);
    return base;
  }

  function restartScreenWifiDirect() {
    stopNativeWifiDirect();
    if (state.connMode === "wifi-direct") startNativeWifiDirect("screen");
  }

  function lanInfo() { return { ip: state.lan.ip, port: state.lan.port, active: lan.serverReady }; }

  /* Cari host Ria Karaoke di LAN tanpa scan QR. */
  async function findLanScreen(timeoutMs) {
    const b = lanBridge();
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
        let d = ev && ev.detail ? ev.detail : {};
        if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { d = {}; } }
        if (d.app && d.app !== "ria-karaoke") return;
        if (d.role && d.role !== "screen") return;
        const host = String(d.host || d.ip || "").trim();
        const room = normalizeRoomCode(String(d.room || d.roomCode || d.code || ""));
        if (!host) return;
        finish({
          host,
          ip: host,
          port: parseInt(d.port, 10) || LAN_PORT,
          room: room || "",
          name: d.name || d.appName || "Ria Karaoke"
        });
      };
      window.addEventListener("rk-lan-discovered", onDiscovered);
      timer = setTimeout(() => finish(null), wait);
      Promise.resolve().then(() => b.discover()).catch(() => finish(null));
    });
  }

  async function estimateSync(ch) {
    const channel = (ch >= 1 && ch <= 3) ? ch : 1;
    const c = channels[channel];
    const pc = c && c.pc ? c.pc : null;
    const result = { estimateMs: 0, rttMs: 0, jitterMs: 0, source: "lan" };
    if (!pc || !pc.getStats) return result;
    try {
      const stats = await pc.getStats();
      let pair = null;
      let inbound = null;
      stats.forEach((r) => {
        if (r.type === "candidate-pair" && (r.state === "succeeded" || r.nominated) && r.selected !== false) pair = r;
        if (r.type === "inbound-rtp" && !r.isRemote && (r.kind === "audio" || (!r.kind && r.audioLevel !== undefined))) inbound = r;
      });
      const rtt = pair && typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : 0;
      const jitter = inbound && typeof inbound.jitter === "number" ? inbound.jitter * 1000 : 0;
      result.rttMs = Math.round(rtt);
      result.jitterMs = Math.round(jitter);
      result.estimateMs = Math.max(0, Math.round((rtt / 2) + (jitter * 2)));
    } catch (_) {}
    return result;
  }

  /* Expose */
  window.RK.peer = {
    startScreen, stopScreen, restartScreenWifiDirect, qrPayload, updateScreenChips, updateMicChips, logMic,
    startMic, stopMic, reconnectMic, detectPath, connectedCount, lanInfo, estimateSync, findLanScreen
  };
})();
