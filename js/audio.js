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
    // Prioritas suara: pakai stream mentah yang terbukti stabil di WebView2.
    // (Stream terproses MediaStreamDestination bisa senyap di beberapa WebView2.)
    const useProcessed = false;
    const outStream = useProcessed ? c.dest.stream : c.stream;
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
    // Stream hasil WebAudio sudah berisi volume/echo/reverb; jangan gandakan volume.
    c.fallback.volume = useProcessed ? Math.max(0, Math.min(1, state.masterVolume / 100)) : Math.max(0, Math.min(1, (c.vol ? c.vol.gain.value : 1) * (state.masterVolume / 100)));
    c.fallback.muted = !!state.masterMute;
    return c.fallback.play().then(() => {
      c.nativeOutput = true;
      if (c.speakerGain) c.speakerGain.gain.value = 0; // hindari suara ganda dari mixer
      return true;
    }, () => {
      // Jika stream terproses gagal diputar, coba stream mentah agar suara tetap keluar.
      if (useProcessed && c.fallback && c.stream) {
        try { c.fallback.srcObject = c.stream; } catch (_) {}
        c.fallback.volume = Math.max(0, Math.min(1, (c.vol ? c.vol.gain.value : 1) * (state.masterVolume / 100)));
        c.fallback.muted = !!state.masterMute;
        return c.fallback.play().then(() => {
          c.nativeOutput = true;
          if (c.speakerGain) c.speakerGain.gain.value = 0;
          return true;
        }, () => false);
      }
      return false;
    });
  }

  function syncFallbacks() {
    if (!mixer) return;
    const blocked = mixer.ac.state !== "running";
    Object.keys(mixer.channels).forEach((key) => {
      const c = mixer.channels[key];
      if (blocked) startFallback(c);
      else if (c.fallback) startFallback(c); // refresh ke stream terproses saat AC jalan
    });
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
      const dry = ac.createGain();
      const delay = ac.createDelay(1);
      const fb = ac.createGain();
      const wet = ac.createGain();
      const rev = ac.createConvolver();
      const revWet = ac.createGain();
      const mix = ac.createGain();
      const analyser = ac.createAnalyser();
      const output = ac.createGain();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.75;

      delay.delayTime.value = 0.28;
      fb.gain.value = 0.32;
      dry.gain.value = 1;
      wet.gain.value = 0;
      rev.buffer = createImpulse(ac, 1.1, 2.2);
      // Echo/Reverb dimiliki laman Mic; layar hanya menerima stream yang sudah diproses.
      revWet.gain.value = 0;
      vol.gain.value = (settings.volume || 100) / 100;

      // input → vol → (dry | echo | reverb) → mix → analyser → master → speaker
      vol.connect(dry); dry.connect(mix);
      vol.connect(delay);
      delay.connect(fb); fb.connect(delay);
      delay.connect(wet); wet.connect(mix);
      vol.connect(rev); rev.connect(revWet); revWet.connect(mix);
      mix.connect(analyser);
      mix.connect(masterAnalyser);
      const speakerGain = ac.createGain();
      analyser.connect(output);
      output.connect(speakerGain);
      speakerGain.connect(master);
      const dest = ac.createMediaStreamDestination();
      output.connect(dest);

      channels[ch] = { source: null, vol, dry, delay, fb, wet, rev, revWet, mix, analyser, output, speakerGain, dest, stream: null, viz: null, fallback: null, nativeOutput: false };
    }
    mixer = { ac, master, bassFilter, trebleFilter, masterAnalyser, channels };
    ac.addEventListener("statechange", syncFallbacks);
    return mixer;
  }

  function attachChannel(ch, stream) {
    const m = ensureMixer();
    const c = m.channels[ch];
    if (!c) return;
    detachChannel(ch);
    try {
      c.source = m.ac.createMediaStreamSource(stream);
      c.source.connect(c.vol);
      c.stream = stream;
      // Beri browser kesempatan menyelesaikan resume() dari interaksi pengguna.
      setTimeout(syncFallbacks, 600);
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
      if (c.fallback) {
        const processed = mixer.ac.state === "running" && c.dest && c.fallback.srcObject === c.dest.stream;
        c.fallback.volume = processed
          ? Math.max(0, Math.min(1, state.masterVolume / 100))
          : Math.max(0, Math.min(1, (v / 100) * (state.masterVolume / 100)));
      }
    }
  }
  function setChannelEcho(ch, v) {
    if (!mixer) return;
    const c = mixer.channels[ch];
    if (c) c.wet.gain.value = Math.max(0, Math.min(1, (v / 100) * 0.6));
  }
  function setChannelReverb(ch, v) {
    if (!mixer) return;
    const c = mixer.channels[ch];
    if (c) c.revWet.gain.value = Math.max(0, Math.min(1, (v / 100) * 0.5));
  }
  function setMasterVolume(v) {
    if (!mixer) return;
    mixer.master.gain.value = state.masterMute ? 0 : Math.max(0, Math.min(1.5, v / 100));
    Object.keys(mixer.channels).forEach((key) => {
      const c = mixer.channels[key];
      if (c.fallback) {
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
      if (c.fallback) c.fallback.muted = !!mute;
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
    setChannelEcho(4, state.screenMic.echo || 0);
    setChannelReverb(4, state.screenMic.reverb || 0);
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

  function createImpulse(ac, seconds, decay) {
    const rate = ac.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ac.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const data = buf.getChannelData(c);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
    }
    return buf;
  }

  async function startMic() {
    if (mic) return mic;
    const m = state.mic;
    try {
      const permission = await navigator.permissions.query({ name: "microphone" });
      if (permission.state === "denied") throw new DOMException("Izin mikrofon diblokir", "NotAllowedError");
      if (permission.state === "prompt") toast("Izinkan mikrofon pada notifikasi browser untuk menyalakan mic.", false, 7000);
    } catch (e) {
      if (e && e.name === "NotAllowedError") throw e;
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: { autoGainControl: m.agc, echoCancellation: false, noiseSuppression: true }
    });
    const ac = new AC();
    if (ac.state === "suspended") await ac.resume().catch(() => {});

    const src = ac.createMediaStreamSource(stream);
    const gain = ac.createGain();
    gain.gain.value = m.volume / 100;

    const limiter = ac.createDynamicsCompressor();
    applyLimiter(limiter, m.limiter);

    const analyser = ac.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.7;

    const dest = ac.createMediaStreamDestination();

    // echo: delay + umpan balik
    const delay = ac.createDelay(1); delay.delayTime.value = 0.28;
    const fb = ac.createGain(); fb.gain.value = 0.32;
    const echoWet = ac.createGain(); echoWet.gain.value = (m.echo / 100) * 0.6;
    delay.connect(fb); fb.connect(delay);
    delay.connect(echoWet); echoWet.connect(dest);

    // reverb: konvolusi impulse sederhana
    const reverb = ac.createConvolver();
    reverb.buffer = createImpulse(ac, 1.2, 2.4);
    const reverbWet = ac.createGain(); reverbWet.gain.value = (m.reverb / 100) * 0.5;
    reverb.connect(reverbWet); reverbWet.connect(dest);

    src.connect(gain); gain.connect(limiter);
    limiter.connect(analyser);
    limiter.connect(dest);
    limiter.connect(delay);
    limiter.connect(reverb);

    const track = stream.getAudioTracks()[0];
    if (track) track.enabled = !m.mute;

    mic = { ac, stream, track, src, gain, limiter, analyser, dest, delay, fb, echoWet, reverb, reverbWet };
    toast("Izin mikrofon diberikan.");
    return mic;
  }

  function applyLimiter(node, on) {
    if (on) {
      node.threshold.value = -6; node.knee.value = 0; node.ratio.value = 16;
      node.attack.value = 0.003; node.release.value = 0.25;
    } else {
      node.threshold.value = 0; node.knee.value = 30; node.ratio.value = 1;
    }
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
  function setMicEcho(v) { if (mic) mic.echoWet.gain.value = Math.max(0, Math.min(1, (v / 100) * 0.6)); }
  function setMicReverb(v) { if (mic) mic.reverbWet.gain.value = Math.max(0, Math.min(1, (v / 100) * 0.5)); }
  function setMicLimiter(on) { if (mic) applyLimiter(mic.limiter, on); }
  async function setMicAgc(on) {
    if (!mic) return;
    try { await mic.track.applyConstraints({ autoGainControl: on }); } catch (_) {}
  }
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
    setChannelVolume, setChannelEcho, setChannelReverb, setMasterVolume, setMasterMute,
    setMasterBass, setMasterTreble, channelAnalyser, masterAnalyser,
    startScreenMic, stopScreenMic,
    mixerState, outputStats,
    enableNativeOutput,
    attachMediaEq, bypassMediaEq, setMediaBass, setMediaTreble,
    startMic, stopMic, micStream, micAnalyser,
    setMicVolume, setMicEcho, setMicReverb, setMicLimiter, setMicAgc, setMicMute,
    resumeAll, ctxState
  };
})();
