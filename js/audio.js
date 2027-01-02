/* ═══════════════ audio.js — mixer 3 mic (layar) + rantai FX mic ═══════════════ */
(function () {
  "use strict";
  const { state, toast } = window.RK;
  const AC = window.AudioContext || window.webkitAudioContext;

  /* ══════════ Visualizer umum ══════════ */
  const activeVisualizers = [];

  function createBars(container, count) {
    if (container.children.length) return Array.from(container.children);
    const frag = document.createDocumentFragment();
    for (let i = 0; i < count; i++) frag.appendChild(document.createElement("span"));
    container.appendChild(frag);
    return Array.from(container.children);
  }

  /* mirror=true → bass di tengah (untuk halaman mic 64 bar) */
  function startVisualizer(container, analyser, opts) {
    if (!container || !analyser) return null;
    opts = opts || {};
    const count = opts.count || 32;
    const bars = createBars(container, count);
    const n = bars.length || count;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const smoothed = new Array(n).fill(0);
    const half = Math.floor(n / 2);
    const groups = Math.max(1, half);
    let raf = 0;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      analyser.getByteFrequencyData(data);
      bars.forEach((bar, index) => {
        let target;
        if (opts.mirror) {
          // bass di tengah, treble di tepi (simetris dari pusat)
          const group = index < half ? half - 1 - index : index - half;
          const g = Math.max(0, Math.min(group, groups - 1));
          const value = data[Math.min(g * 2, data.length - 1)] || 0;
          const norm = groups > 1 ? g / (groups - 1) : 0;
          const side = 1.15 - norm * 0.6;
          target = Math.min(1, (value / 255) * side * 2.7);
        } else {
          const idx = Math.floor((index / n) * Math.min(data.length, 96));
          const value = data[idx] || 0;
          target = Math.min(1, (value / 255) * 3.0);
        }
        const factor = target > (smoothed[index] || 0) ? 0.5 : 0.18;
        smoothed[index] = (smoothed[index] || 0) + (target - (smoothed[index] || 0)) * factor;
        bar.style.height = (6 + smoothed[index] * 92).toFixed(1) + "%";
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    const handle = {
      stop() {
        stopped = true;
        cancelAnimationFrame(raf);
        bars.forEach((b) => { b.style.height = "6%"; });
        const i = activeVisualizers.indexOf(handle);
        if (i >= 0) activeVisualizers.splice(i, 1);
      }
    };
    activeVisualizers.push(handle);
    return handle;
  }

  function stopAllVisualizers() {
    while (activeVisualizers.length) activeVisualizers[activeVisualizers.length - 1].stop();
  }

  /* ══════════ MIXER LAYAR — 3 channel ══════════ */
  let mixer = null;

  function stopFallback(c) {
    if (!c || !c.fallback) return;
    try { c.fallback.pause(); c.fallback.srcObject = null; c.fallback.remove(); } catch (_) {}
    c.fallback = null;
    c.nativeOutput = false;
    if (c.speakerGain) c.speakerGain.gain.value = 1;
  }

  function startFallback(c) {
    if (!c || !c.stream || c.isLocal) return Promise.resolve(false);
    // Remote mic: elemen <audio> sudah jadi sumber WebAudio (FX chain) di attachChannel.
    if (c.fallback && c.source && typeof MediaElementSourceNode !== "undefined" && c.source instanceof MediaElementSourceNode) {
      c.fallback.muted = false;
      c.fallback.volume = 1;
      const p = c.fallback.paused ? c.fallback.play() : Promise.resolve();
      return Promise.resolve(p).then(() => { c.nativeOutput = true; return true; }, () => false);
    }
    // Legacy/fallback: putar stream mentah langsung.
    const outStream = c.stream;
    if (!c.fallback) {
      const audio = document.createElement("audio");
      audio.autoplay = true;
      audio.playsInline = true;
      audio.style.display = "none";
      audio.srcObject = outStream;
      document.body.appendChild(audio);
      c.fallback = audio;
    } else if (c.fallback.srcObject !== outStream) {
      c.fallback.srcObject = outStream;
    }
    c.fallback.volume = Math.max(0, Math.min(1, (c.vol ? c.vol.gain.value : 1) * (state.masterVolume / 100)));
    c.fallback.muted = !!state.masterMute;
    return c.fallback.play().then(() => {
      c.nativeOutput = true;
      if (c.speakerGain) c.speakerGain.gain.value = 0;
      return true;
    }, () => false);
  }

  function syncFallbacks() {
    if (!mixer) return;
    const blocked = mixer.ac.state !== "running";
    Object.keys(mixer.channels).forEach((key) => {
      const c = mixer.channels[key];
      if (c.isLocal) return;
      // Untuk remote stream (mic HP), fallback <audio> adalah jalur paling stabil di WebView2.
      if (c.stream) startFallback(c);
      else if (blocked) startFallback(c);
    });
  }

  function makeImpulse(ac, seconds, decay) {
    const rate = ac.sampleRate;
    const len = Math.max(1, Math.floor(rate * seconds));
    const buf = ac.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  function ensureMixer() {
    if (mixer) {
      if (mixer.ac.state === "suspended") mixer.ac.resume().catch(() => {});
      return mixer;
    }
    const ac = new AC();
    const master = ac.createGain();
    master.gain.value = state.masterMute ? 0 : state.masterVolume / 100;
    // EQ master: bass (lowshelf) + treble (highshelf) sebelum speaker
    const bassFilter = ac.createBiquadFilter();
    bassFilter.type = "lowshelf";
    bassFilter.frequency.value = 220;
    bassFilter.gain.value = ((state.masterBass || 0) / 100) * 12;
    const trebleFilter = ac.createBiquadFilter();
    trebleFilter.type = "highshelf";
    trebleFilter.frequency.value = 3200;
    trebleFilter.gain.value = ((state.masterTreble || 0) / 100) * 12;
    master.connect(bassFilter);
    bassFilter.connect(trebleFilter);
    trebleFilter.connect(ac.destination);

    const channels = {};
    const masterAnalyser = ac.createAnalyser();
    masterAnalyser.fftSize = 512;
    masterAnalyser.smoothingTimeConstant = 0.75;
    for (let ch = 1; ch <= 4; ch++) {
      const settings = ch <= 3 ? state.micChannels[ch - 1] : state.screenMic;
      const vol = ac.createGain();
      const analyser = ac.createAnalyser();
      const output = ac.createGain();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;
      vol.gain.value = Math.max(0, Math.min(2, ((settings && settings.volume) || 100) / 100));

      // input -> [bass/treble] -> vol -> analyser -> output -> (speaker / fallback dest)
      const chBass = ac.createBiquadFilter();
      chBass.type = "lowshelf"; chBass.frequency.value = 200;
      chBass.gain.value = 0;
      const chTreble = ac.createBiquadFilter();
      chTreble.type = "highshelf"; chTreble.frequency.value = 3200;
      chTreble.gain.value = 0;
      chBass.connect(chTreble);
      chTreble.connect(vol);

      vol.connect(analyser);
      analyser.connect(output);
      const speakerGain = ac.createGain();
      output.connect(speakerGain);
      speakerGain.connect(master);
      output.connect(masterAnalyser);
      const dest = ac.createMediaStreamDestination();
      output.connect(dest);

      // Echo (delay + feedback)
      const echoDelay = ac.createDelay(1.0);
      echoDelay.delayTime.value = 0.22;
      const echoFeedback = ac.createGain();
      echoFeedback.gain.value = 0.25;
      const echoGain = ac.createGain();
      echoGain.gain.value = 0;
      output.connect(echoDelay);
      echoDelay.connect(echoFeedback);
      echoFeedback.connect(echoDelay);
      echoDelay.connect(echoGain);
      echoGain.connect(master);

      // Reverb (convolver)
      const reverbConvolver = ac.createConvolver();
      try { reverbConvolver.buffer = makeImpulse(ac, 2.2, 2.2); } catch (_) {}
      const reverbGain = ac.createGain();
      reverbGain.gain.value = 0;
      output.connect(reverbConvolver);
      reverbConvolver.connect(reverbGain);
      reverbGain.connect(master);

      channels[ch] = { source: null, vol, analyser, output, speakerGain, dest, stream: null, viz: null, fallback: null, nativeOutput: false,
        chBass, chTreble, echoDelay, echoFeedback, echoGain, reverbConvolver, reverbGain, inputNode: chBass };
    }
    mixer = { ac, master, bassFilter, trebleFilter, masterAnalyser, channels };
    ac.addEventListener("statechange", syncFallbacks);
    return mixer;
  }

  async function attachChannel(ch, stream, opts) {
    const m = ensureMixer();
    const c = m.channels[ch];
    if (!c) return;
    detachChannel(ch);
    try {
      c.stream = stream;
      c.isLocal = !!(opts && opts.local) || ch === 4;
      if (c.isLocal) {
        c.source = m.ac.createMediaStreamSource(stream);
        c.source.connect(c.inputNode || c.vol);
      } else {
        // Remote mic: mainkan lewat <audio> lalu lewat WebAudio FX chain.
        const audio = document.createElement("audio");
        audio.autoplay = true;
        audio.playsInline = true;
        audio.muted = false;
        audio.volume = 1;
        audio.style.display = "none";
        audio.srcObject = stream;
        document.body.appendChild(audio);
        c.fallback = audio;
        let usedElementSource = false;
        try {
          c.source = m.ac.createMediaElementSource(audio);
          usedElementSource = true;
        } catch (_) {
          c.source = m.ac.createMediaStreamSource(stream);
        }
        c.source.connect(c.inputNode || c.vol);
        if (usedElementSource) {
          // audio keluar lewat WebAudio graph (FX aktif)
          c.nativeOutput = false;
          if (c.speakerGain) c.speakerGain.gain.value = 1;
          audio.play().catch(() => {});
          try { window.RK.debugLog && window.RK.debugLog.push("audio: ch"+ch+" WebAudio FX path"); } catch(_) {}
        } else {
          // fallback: suara tetap keluar dari elemen, FX tidak bisa lewat jalur ini
          c.nativeOutput = true;
          if (c.speakerGain) c.speakerGain.gain.value = 0;
          audio.play().catch(() => {});
          try { window.RK.debugLog && window.RK.debugLog.push("audio: ch"+ch+" RAW fallback path (no FX)"); } catch(_) {}
        }
      }
      // pastikan context aktif
      if (m.ac.state === "suspended") m.ac.resume().catch(() => {});
      try { if (window.RK && window.RK.state && window.RK.state.micFx) setMicFx(window.RK.state.micFx); } catch (_) {}
      setTimeout(syncFallbacks, 100);
      syncFallbacks();
    } catch (e) { console.warn("attachChannel", e); }
  }

  function detachChannel(ch) {
    if (!mixer) return;
    const c = mixer.channels[ch];
    if (!c) return;
    try { c.source && c.source.disconnect(); } catch (_) {}
    stopFallback(c);
    c.source = null;
    c.stream = null;
  }

  function setChannelVolume(ch, v) {
    if (!mixer) return;
    const c = mixer.channels[ch];
    if (c) {
      c.vol.gain.value = Math.max(0, Math.min(2, v / 100));
      if (c.fallback && !(c.source instanceof MediaElementSourceNode)) {
        const processed = mixer.ac.state === "running" && c.dest && c.fallback.srcObject === c.dest.stream;
        c.fallback.volume = processed
          ? Math.max(0, Math.min(1, state.masterVolume / 100))
          : Math.max(0, Math.min(1, (v / 100) * (state.masterVolume / 100)));
      }
    }
  }

  function setMasterVolume(v) {
    if (!mixer) return;
    mixer.master.gain.value = state.masterMute ? 0 : Math.max(0, Math.min(1.5, v / 100));
    Object.keys(mixer.channels).forEach((key) => {
      const c = mixer.channels[key];
      if (c.fallback && !(c.source instanceof MediaElementSourceNode)) {
        const processed = mixer.ac.state === "running" && c.dest && c.fallback.srcObject === c.dest.stream;
        c.fallback.volume = processed
          ? Math.max(0, Math.min(1, v / 100))
          : Math.max(0, Math.min(1, (c.vol.gain.value || 1) * (v / 100)));
      }
    });
  }
  function setMasterMute(mute) {
    if (!mixer) return;
    mixer.master.gain.value = mute ? 0 : Math.max(0, Math.min(1.5, state.masterVolume / 100));
    Object.keys(mixer.channels).forEach((key) => {
      const c = mixer.channels[key];
      if (c.fallback && !(c.source instanceof MediaElementSourceNode)) c.fallback.muted = !!mute;
    });
  }
  function setMasterBass(v) {
    if (!mixer) return;
    mixer.bassFilter.gain.value = Math.max(-12, Math.min(12, (v / 100) * 12));
  }
  function setMasterTreble(v) {
    if (!mixer) return;
    mixer.trebleFilter.gain.value = Math.max(-12, Math.min(12, (v / 100) * 12));
  }

  function setMicFx(fx) {
    if (!mixer) return;
    const b = Math.max(-10, Math.min(10, +fx.bass || 0));
    const t = Math.max(-10, Math.min(10, +fx.treble || 0));
    const e = Math.max(0, Math.min(100, +fx.echo || 0));
    const rv = Math.max(0, Math.min(100, +fx.reverb || 0));
    // Hanya MIC 1 (mode 1 mic). Tidak menyentuh EQ musik/media.
    const c = mixer.channels[1];
    if (!c) return;
    if (c.chBass) c.chBass.gain.value = b * 1.2;
    if (c.chTreble) c.chTreble.gain.value = t * 1.2;
    if (c.echoGain) c.echoGain.gain.value = e / 100 * 0.9;
    if (c.echoFeedback) c.echoFeedback.gain.value = 0.2 + (e / 100) * 0.55;
    if (c.echoDelay) c.echoDelay.delayTime.value = 0.18 + (e / 100) * 0.18;
    if (c.reverbGain) c.reverbGain.gain.value = rv / 100 * 1.0;
    try { window.RK.debugLog && window.RK.debugLog.push("audio: micFx b="+b+" t="+t+" e="+e+" r="+rv); } catch(_) {}
  }
  function channelAnalyser(ch) {
    return mixer && mixer.channels[ch] ? mixer.channels[ch].analyser : null;
  }
  function masterAnalyser() { return mixer ? mixer.masterAnalyser : null; }
  async function startScreenMic() {
    const m = ensureMixer();
    const c = m.channels[4];
    if (c.stream) return true;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { autoGainControl: true, echoCancellation: true, noiseSuppression: true }, video: false
    });
    attachChannel(4, stream);
    c.isLocal = true;
    setChannelVolume(4, state.screenMic.volume ?? 100);
    stream.getAudioTracks().forEach((track) => track.addEventListener("ended", () => stopScreenMic()));
    return true;
  }
  function stopScreenMic() {
    if (!mixer || !mixer.channels[4]) return;
    const c = mixer.channels[4];
    try { c.stream && c.stream.getTracks().forEach((track) => track.stop()); } catch (_) {}
    detachChannel(4);
    c.isLocal = false;
  }
  function mixerState() { return mixer ? mixer.ac.state : "closed"; }
  function outputStats() {
    if (!mixer) return { mixerState: "closed", baseLatencyMs: null, outputLatencyMs: null, sampleRate: null };
    const ac = mixer.ac;
    return {
      mixerState: ac.state,
      baseLatencyMs: typeof ac.baseLatency === "number" ? Math.round(ac.baseLatency * 1000 * 10) / 10 : null,
      outputLatencyMs: typeof ac.outputLatency === "number" ? Math.round(ac.outputLatency * 1000 * 10) / 10 : null,
      sampleRate: ac.sampleRate || null
    };
  }
  function enableNativeOutput() {
    if (!mixer) return Promise.resolve(false);
    // Jalur native per-stream terbukti kompatibel untuk Chrome/Windows pada perangkat ini.
    return Promise.all(Object.keys(mixer.channels).map((key) => startFallback(mixer.channels[key])))
      .then((results) => results.some(Boolean));
  }

  /* ══════════ FX MIC (halaman mic) ══════════ */
  let mic = null; // { ac, src, gain, limiter, analyser, dest, echo*, reverb*, stream, track }

  /* EQ Musik (file lokal / URL langsung; YouTube bypass) */
  let mediaEq = null;
  function ensureMediaEq() {
    const mix = ensureMixer();
    if (mediaEq) return mediaEq;
    const bass = mix.ac.createBiquadFilter();
    bass.type = "lowshelf";
    bass.frequency.value = 200;
    bass.gain.value = 0;
    const treble = mix.ac.createBiquadFilter();
    treble.type = "highshelf";
    treble.frequency.value = 3000;
    treble.gain.value = 0;
    bass.connect(treble);
    treble.connect(mix.ac.destination);
    mediaEq = { ac: mix.ac, bass, treble, src: null, el: null, mode: "bypass" };
    return mediaEq;
  }
  function attachMediaEq(videoEl) {
    if (!videoEl) return false;
    const m = ensureMediaEq();
    try {
      if (m.el !== videoEl) {
        m.src = m.ac.createMediaElementSource(videoEl);
        m.el = videoEl;
      }
      try { m.src.disconnect(); } catch (_) {}
      m.src.connect(m.bass);
      m.mode = "eq";
      return true;
    } catch (e) {
      // Bisa gagal karena CORS/taint pada URL tertentu; fallback ke output normal.
      try { if (m.src) { m.src.disconnect(); m.src.connect(m.ac.destination); } } catch (_) {}
      m.mode = "bypass";
      console.warn("attachMediaEq", e);
      return false;
    }
  }
  function bypassMediaEq() {
    if (!mediaEq || !mediaEq.src) { if (mediaEq) mediaEq.mode = "bypass"; return; }
    try { mediaEq.src.disconnect(); } catch (_) {}
    try { mediaEq.src.connect(mediaEq.ac.destination); } catch (_) {}
    mediaEq.mode = "bypass";
  }
  function setMediaBass(v) { const m = ensureMediaEq(); m.bass.gain.value = Math.max(-12, Math.min(12, (+v || 0) * 1.2)); }
  function setMediaTreble(v) { const m = ensureMediaEq(); m.treble.gain.value = Math.max(-12, Math.min(12, (+v || 0) * 1.2)); }


  async function startMic() {
    if (mic) return mic;
    const m = state.mic;
    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: false }
    });
    const ac = new AC();
    if (ac.state === "suspended") await ac.resume().catch(() => {});

    const src = ac.createMediaStreamSource(stream);
    const gain = ac.createGain();
    gain.gain.value = Math.max(0, Math.min(2, ((m.volume || 100) / 100)));

    const analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.7;

    const dest = ac.createMediaStreamDestination();
    src.connect(gain);
    gain.connect(analyser);
    gain.connect(dest);

    const track = stream.getAudioTracks()[0];
    if (track) track.enabled = !m.mute;

    mic = { ac, stream, track, src, gain, analyser, dest };
    return mic;
  }

  function stopMic() {
    if (!mic) return;
    try { mic.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { mic.ac.close(); } catch (_) {}
    mic = null;
  }

  // Kirim stream hasil rantai FX (gain → limiter → echo/reverb), seperti referensi.
  function micStream() { return mic ? mic.dest.stream : null; }
  function micAnalyser() { return mic ? mic.analyser : null; }

  function setMicVolume(v) { if (mic) mic.gain.gain.value = Math.max(0, Math.min(2, v / 100)); }
  function setMicMute(mute) { if (mic && mic.track) mic.track.enabled = !mute; }

  function resumeAll() {
    const jobs = [];
    try { if (mixer && mixer.ac && mixer.ac.state === "suspended") jobs.push(mixer.ac.resume().catch(() => {})); } catch (_) {}
    try { if (mic && mic.ac && mic.ac.state === "suspended") jobs.push(mic.ac.resume().catch(() => {})); } catch (_) {}
    try { if (musicAc && musicAc.state === "suspended") jobs.push(musicAc.resume().catch(() => {})); } catch (_) {}
    return Promise.all(jobs).then(() => {});
  }

  function ctxState() { return mixer && mixer.ac ? mixer.ac.state : "none"; }

  window.RK.audio = {
    startVisualizer, stopAllVisualizers,
    ensureMixer, attachChannel, detachChannel,
    setChannelVolume, setMasterVolume, setMasterMute,
    setMasterBass, setMasterTreble, setMicFx, channelAnalyser, masterAnalyser,
    startScreenMic, stopScreenMic,
    mixerState, outputStats,
    enableNativeOutput,
    attachMediaEq, bypassMediaEq, setMediaBass, setMediaTreble,
    startMic, stopMic, micStream, micAnalyser,
    setMicVolume, setMicMute,
    resumeAll, ctxState
  };
})();
