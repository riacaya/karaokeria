(function () {
  "use strict";
  const { state } = window.RK;
  const AC = window.AudioContext || window.webkitAudioContext;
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

  // Kirim stream mic (capture -> volume -> dest).
  function micStream() { return mic ? mic.dest.stream : null; }
  function micAnalyser() { return mic ? mic.analyser : null; }

  function setMicVolume(v) { if (mic) mic.gain.gain.value = Math.max(0, Math.min(2, v / 100)); }
  function setMicMute(mute) { if (mic && mic.track) mic.track.enabled = !mute; }



  function micEnabled() { return !!mic; }
  function micMuted() { return !!(mic && mic.track && !mic.track.enabled); }

  // simpan ref untuk resumeAll di audio layar
  const _origStart = startMic;
  // (startMic sudah set mic)

  window.RK.audio = Object.assign(window.RK.audio || {}, {
    startMic: async function(...args){ const r = await startMic(...args); window.RK._mic = mic; return r; },
    stopMic: function(...args){ const r = stopMic(...args); window.RK._mic = mic; return r; },
    micStream, micAnalyser,
    setMicVolume, setMicMute,
    micEnabled, micMuted
  });
})();
