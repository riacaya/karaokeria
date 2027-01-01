/* ═══════════════ playlist.js — daftar putar & player (YT + file) ═══════════════ */
(function () {
  "use strict";
  const { state, $, toast, fmtTime, savePref, KEYS, i18n } = window.RK;

  const els = {
    video: $("#media-video"),
    empty: $("[data-stage-empty]"),
    nowTitle: $("[data-now-title]"),
    stageTime: $("[data-stage-time]"),
    cur: $("[data-time-cur]"),
    dur: $("[data-time-dur]"),
    seek: $("[data-seek]"),
    toggle: $("[data-ctl-toggle]"),
    prev: $("[data-ctl-prev]"),
    next: $("[data-ctl-next]"),
    vol: $("[data-vol]"),
    fullscreen: $("[data-ctl-fullscreen]"),
    list: $("[data-playlist]"),
    count: $("[data-pl-count]"),
    frame: $("[data-video-frame]"),
    controls: $(".view-screen .video-controls")
  };

  let mode = null;          // 'yt' | 'el'
  let ytPlayer = null;
  let ytLoading = null;
  let scrubbing = false;
  let musicSyncMs = 0;      // output sync adjustment, -500..+500 ms

  function clampSync(v) {
    const n = parseInt(v, 10);
    if (!isFinite(n)) return 0;
    return Math.max(-500, Math.min(500, Math.round(n / 10) * 10));
  }
  try { musicSyncMs = clampSync(localStorage.getItem(KEYS.syncDelay) || 0); } catch (_) {}

  /* ── Muat YouTube IFrame API on-demand ── */
  function loadYtApi() {
    if (window.YT && window.YT.Player) return Promise.resolve();
    if (ytLoading) return ytLoading;
    ytLoading = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (prev) prev();
        resolve();
      };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = function () { reject(new Error("yt-api")); };
      document.head.appendChild(s);
    });
    return ytLoading;
  }

  function ensureYt() {
    if (ytPlayer) return Promise.resolve(ytPlayer);
    return loadYtApi().then(
      () =>
        new Promise((resolve, reject) => {
          let p;
          p = new YT.Player("yt-frame", {
            videoId: "",
            playerVars: {
              autoplay: 1, controls: 1, rel: 0, playsinline: 1,
              enablejsapi: 1, modestbranding: 1,
              origin: location.protocol !== "file:" ? location.origin : undefined
            },
            events: {
              onReady: function () {
                const f = p.getIframe();
                if (f) { f.className = "yt-frame"; f.removeAttribute("hidden"); }
                ytPlayer = p;
                resolve(p);
              },
              onStateChange: function (e) {
                if (e.data === 0) goNext(true);        // ended
                state.playing = e.data === 1;
                syncToggle();
              },
              onError: function () { toast("Video tidak dapat diputar", true); }
            }
          });
        }),
      (err) => { toast("Gagal memuat player YouTube", true); throw err; }
    );
  }

  function ytFrame() { return document.getElementById("yt-frame"); }

  function setStage() {
    const f = ytFrame();
    if (f) f.classList.toggle("hidden", mode !== "yt");
    els.video.classList.toggle("hidden", mode !== "el");
    els.empty.classList.toggle("hidden", mode !== null);
    // YouTube punya kontrol bawaan — sembunyikan bar kontrol kita
    if (els.controls) els.controls.classList.toggle("hidden", mode === "yt");
  }

  function syncToggle() {
    els.toggle.textContent = state.playing ? "⏸" : "▶";
  }

  function updateNowTitle(title) {
    if (!els.nowTitle) return;
    els.nowTitle.removeAttribute("data-i18n");
    els.nowTitle.textContent = title;
  }

  /* ── Model daftar putar ── */
  function save() {
    savePref(
      KEYS.playlist,
      state.playlist.filter((it) => it.type === "yt").slice(0, 100)
    );
  }
  function loadSaved() {
    try {
      const arr = JSON.parse(localStorage.getItem(KEYS.playlist) || "[]");
      if (Array.isArray(arr)) state.playlist = arr.filter((it) => it && it.videoId);
    } catch (_) {}
  }

  function render() {
    els.count.textContent = state.playlist.length;
    if (!state.playlist.length) {
      els.list.innerHTML = '<li class="pl-empty" data-i18n="emptyPlaylist">' + i18n.t("emptyPlaylist") + "</li>";
      return;
    }
    els.list.innerHTML = state.playlist
      .map((it, i) => {
        const sub = it.uploader || (it.type === "file" ? "File lokal" : "");
        const dur = it.duration ? fmtTime(it.duration) : "";
        return (
          '<li class="pl-item' + (i === state.currentIndex ? " is-current" : "") + '" data-index="' + i + '">' +
          '<span class="pl-index">' + (i + 1) + "</span>" +
          '<img class="pl-thumb" alt="" loading="lazy">' +
          '<span class="pl-info"><span class="pl-title"></span><span class="pl-sub"></span><span class="pl-duration">' + dur + "</span></span>" +
          '<button class="pl-del" data-del="' + i + '" type="button" title="Hapus">✕</button>' +
          "</li>"
        );
      })
      .join("");
    // isi teks lewat textContent agar aman dari HTML
    Array.from(els.list.querySelectorAll(".pl-item")).forEach((li, i) => {
      const it = state.playlist[i];
      li.querySelector(".pl-title").textContent = it.title || "-";
      li.querySelector(".pl-sub").textContent = it.uploader || (it.type === "file" ? "File lokal" : "");
      if (!it.duration) li.querySelector(".pl-duration").hidden = true;
      const thumb = li.querySelector(".pl-thumb");
      if (it.type === "yt") thumb.src = it.image || "https://i.ytimg.com/vi/" + it.videoId + "/mqdefault.jpg";
      else if (it.type === "yt-playlist") thumb.src = it.image || "";
      else thumb.hidden = true;
    });
  }

  function add(items, autoPlay) {
    const list = Array.isArray(items) ? items : [items];
    if (!list.length) return;
    const firstNew = state.playlist.length;
    state.playlist.push(...list);
    render();
    save();
    if (autoPlay && state.currentIndex < 0) playIndex(firstNew);
  }

  // Hasil pencarian menggantikan daftar yang terlihat supaya hanya ada satu daftar lagu.
  function replace(items) {
    const active = state.playlist[state.currentIndex];
    state.playlist = Array.isArray(items) ? items.slice() : [];
    state.currentIndex = active
      ? state.playlist.findIndex((it) => (it.videoId && it.videoId === active.videoId) || (it.url && it.url === active.url))
      : -1;
    render();
    save();
  }

  function removeAt(i) {
    if (i < 0 || i >= state.playlist.length) return;
    const wasCurrent = i === state.currentIndex;
    state.playlist.splice(i, 1);
    if (state.currentIndex > i) state.currentIndex--;
    else if (state.currentIndex === i && state.currentIndex >= state.playlist.length) {
      state.currentIndex = state.playlist.length - 1;
    }
    if (wasCurrent) stop();
    render();
    save();
    if (wasCurrent && state.currentIndex >= 0 && state.playlist.length) playIndex(state.currentIndex);
  }

  function clearAll() {
    stop();
    state.playlist = [];
    state.currentIndex = -1;
    render();
    save();
    toast(i18n.t("playlistCleared"));
  }

  function downloadPlaylist() {
    const items = state.playlist
      .filter((it) => it.type === "yt" || (it.url && !String(it.url).startsWith("blob:")))
      .map((it) => ({
        type: it.type,
        videoId: it.videoId || undefined,
        url: it.type === "yt" ? undefined : it.url,
        title: it.title || "",
        uploader: it.uploader || ""
      }));
    if (!items.length) { toast("Belum ada playlist untuk disimpan.", true); return; }
    const blob = new Blob([JSON.stringify({ name: "Ria Karaoke Playlist", items }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "ria-karaoke-playlist.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
    toast("Playlist disimpan ke folder Download.");
  }

  /* ── Transport ── */
  async function loadPlaylistItem(item) {
    if (!item || !item.playlistId) return;
    toast("Memuat playlist...", false, 2000);
    try {
      const res = await window.RK.youtube.fetchPlaylist(item.playlistId, { limit: 200 });
      const items = (res && res.items) ? res.items : [];
      if (!items.length) { toast(t("playlistNoTrack"), true); return; }
      replace(items);
      toast((items.length) + " " + t("playlistAdded"));
    } catch (e) {
      toast(t("searchError"), true);
    }
  }

  function playIndex(i) {
    if (i < 0 || i >= state.playlist.length) return;
    const item = state.playlist[i];
    if (item.type === "yt-playlist") { loadPlaylistItem(item); return; }
    state.currentIndex = i;
    updateNowTitle(item.title || "-");
    render();

    if (item.type === "yt") {
      if (mode === "el") { try { els.video.pause(); els.video.removeAttribute("src"); els.video.load(); } catch (_) {} }
      try { window.RK.audio && window.RK.audio.bypassMediaEq && window.RK.audio.bypassMediaEq(); } catch (_) {}
      mode = "yt";
      setStage();
      ensureYt().then((p) => {
        p.loadVideoById(item.videoId);
        try { setVolume(els.vol ? +els.vol.value : 80); } catch (_) {}
        state.playing = true;
        syncToggle();
      }).catch(() => {});
    } else {
      mode = "el";
      const f = ytFrame();
      if (f) { f.classList.add("hidden"); try { ytPlayer.pauseVideo(); } catch (_) {} }
      els.video.classList.remove("hidden");
      els.empty.classList.add("hidden");
      if (els.video.src !== item.url) els.video.src = item.url;
      try { window.RK.audio && window.RK.audio.attachMediaEq && window.RK.audio.attachMediaEq(els.video); } catch (_) {}
      try { setVolume(els.vol ? +els.vol.value : 80); } catch (_) {}
      els.video.play().then(() => { state.playing = true; syncToggle(); })
        .catch(() => { toast("Klik ▶ untuk memutar", true); });
      setStage();
    }
  }

  function toggle() {
    if (mode === "yt" && ytPlayer) {
      const st = ytPlayer.getPlayerState();
      if (st === 1) ytPlayer.pauseVideo(); else ytPlayer.playVideo();
      state.playing = st !== 1;
    } else if (mode === "el") {
      if (els.video.paused) els.video.play().catch(() => {}); else els.video.pause();
      state.playing = !els.video.paused;
    } else if (state.playlist.length) {
      playIndex(state.currentIndex >= 0 ? state.currentIndex : 0);
      return;
    } else {
      toast(i18n.t("emptyStage"));
      return;
    }
    syncToggle();
  }

  function goNext(auto) {
    const n = state.currentIndex + 1;
    if (n < state.playlist.length) playIndex(n);
    else if (auto) { state.playing = false; syncToggle(); }
    else toast("— lagu terakhir —");
  }
  function goPrev() {
    const p = state.currentIndex - 1;
    if (p >= 0) playIndex(p);
    else if (state.currentIndex >= 0) playIndex(state.currentIndex);
  }

  function stop() {
    state.playing = false;
    if (mode === "yt" && ytPlayer) { try { ytPlayer.stopVideo(); } catch (_) {} }
    if (mode === "el") { try { els.video.pause(); } catch (_) {} }
    mode = null;
    setStage();
    syncToggle();
  }

  /* ── Waktu & seek ── */
  function duration() {
    if (mode === "yt" && ytPlayer) return ytPlayer.getDuration() || 0;
    if (mode === "el") return els.video.duration || 0;
    return 0;
  }
  function currentTime() {
    if (mode === "yt" && ytPlayer) return ytPlayer.getCurrentTime() || 0;
    if (mode === "el") return els.video.currentTime || 0;
    return 0;
  }
  function seekTo(sec) {
    const d = duration();
    if (!d) return;
    const t = Math.max(0, Math.min(d - 0.5, sec));
    if (mode === "yt" && ytPlayer) ytPlayer.seekTo(t, true);
    else if (mode === "el") els.video.currentTime = t;
  }

  function renderSync() {
    const val = $("[data-music-sync-value]");
    const input = $("[data-music-sync]");
    if (val) val.textContent = (musicSyncMs > 0 ? "+" : "") + musicSyncMs + " ms";
    if (input) input.value = String(musicSyncMs);
  }

  function setMusicSync(ms) {
    const next = clampSync(ms);
    const prev = musicSyncMs;
    musicSyncMs = next;
    savePref(KEYS.syncDelay, next);
    if (mode && prev !== next) {
      // Geser fase output relatif mic. + = output music/video ditunda/digeser.
      const cur = currentTime();
      seekTo(cur - ((next - prev) / 1000));
    }
    renderSync();
  }

  function musicSync() { return musicSyncMs; }

  function setVolume(v) {
    const n = Math.max(0, Math.min(100, v));
    if (els.video) els.video.volume = n / 100;
    if (ytPlayer) {
      try {
        ytPlayer.setVolume(n);
        if (n === 0) { if (ytPlayer.mute) ytPlayer.mute(); }
        else if (ytPlayer.unMute) ytPlayer.unMute();
      } catch (_) {}
    }
  }

  function tick() {
    if (!mode) return;
    const d = duration();
    const c = currentTime();
    els.cur.textContent = fmtTime(c);
    els.dur.textContent = fmtTime(d);
    if (els.stageTime) els.stageTime.textContent = fmtTime(c) + " / " + fmtTime(d);
    if (!scrubbing && d) els.seek.value = Math.round((c / d) * 1000);
  }

  /* ── Event video lokal ── */
  function bindElementEvents() {
    els.video.addEventListener("play", () => { state.playing = true; syncToggle(); });
    els.video.addEventListener("pause", () => { state.playing = false; syncToggle(); });
    els.video.addEventListener("ended", () => goNext(true));
    els.video.addEventListener("loadedmetadata", tick);
  }

  function bindControls() {
    els.toggle.addEventListener("click", toggle);
    els.next.addEventListener("click", () => goNext(false));
    els.prev.addEventListener("click", goPrev);
    const clear = $("[data-pl-clear]");
    if (clear) clear.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearAll();
    });
    const save = $("[data-pl-save]");
    if (save) save.addEventListener("click", downloadPlaylist);

    const syncInput = $("[data-music-sync]");
    if (syncInput) {
      syncInput.value = String(musicSyncMs);
      syncInput.addEventListener("input", () => setMusicSync(+syncInput.value));
      syncInput.addEventListener("change", () => setMusicSync(+syncInput.value));
    }
    const syncReset = $("[data-music-sync-reset]");
    if (syncReset) syncReset.addEventListener("click", () => setMusicSync(0));
    const syncAuto = $("[data-music-sync-auto]");
    if (syncAuto) syncAuto.addEventListener("click", async () => {
      const measure = $("[data-music-sync-measure]");
      syncAuto.disabled = true;
      syncAuto.textContent = "…";
      try {
        const peer = window.RK.peer;
        const result = peer && peer.estimateSync ? await peer.estimateSync(1) : { estimateMs: 0, source: "none" };
        const estimate = clampSync(result.estimateMs || 0);
        if (result.source === "none") {
          if (measure) measure.textContent = "Belum ada data mic terhubung.";
        } else {
          setMusicSync(estimate);
          if (measure) {
            const rtt = Math.round(result.rttMs || 0);
            const jitter = Math.round(result.jitterMs || 0);
            measure.textContent = "RTT/2 + jitter = " + estimate + " ms (RTT " + rtt + ", jitter " + jitter + (result.source === "lan" ? ", LAN" : "") + ")";
          }
        }
      } catch (_) {
        if (measure) measure.textContent = "Gagal membaca statistik koneksi.";
      } finally {
        syncAuto.disabled = false;
        syncAuto.textContent = "Auto";
      }
    });
    renderSync();

    els.seek.addEventListener("pointerdown", () => { scrubbing = true; });
    els.seek.addEventListener("input", () => {
      const d = duration();
      els.cur.textContent = fmtTime((els.seek.value / 1000) * d);
    });
    const commit = () => {
      if (!scrubbing) return;
      scrubbing = false;
      seekTo((els.seek.value / 1000) * duration());
    };
    els.seek.addEventListener("change", commit);
    els.seek.addEventListener("pointerup", commit);

    els.vol.addEventListener("input", () => setVolume(+els.vol.value));

    const musicBass = $("[data-music-bass]");
    const musicTreble = $("[data-music-treble]");
    const musicBassVal = $("[data-music-bass-val]");
    const musicTrebleVal = $("[data-music-treble-val]");
    if (musicBass) {
      const v = +(localStorage.getItem("rk-music-bass") || 0);
      musicBass.value = String(v);
      if (musicBassVal) musicBassVal.textContent = String(v);
      try { window.RK.audio && window.RK.audio.setMediaBass && window.RK.audio.setMediaBass(v); } catch (_) {}
      musicBass.addEventListener("input", () => {
        const n = +musicBass.value;
        if (musicBassVal) musicBassVal.textContent = String(n);
        localStorage.setItem("rk-music-bass", String(n));
        try { window.RK.audio && window.RK.audio.setMediaBass && window.RK.audio.setMediaBass(n); } catch (_) {}
      });
    }
    if (musicTreble) {
      const v = +(localStorage.getItem("rk-music-treble") || 0);
      musicTreble.value = String(v);
      if (musicTrebleVal) musicTrebleVal.textContent = String(v);
      try { window.RK.audio && window.RK.audio.setMediaTreble && window.RK.audio.setMediaTreble(v); } catch (_) {}
      musicTreble.addEventListener("input", () => {
        const n = +musicTreble.value;
        if (musicTrebleVal) musicTrebleVal.textContent = String(n);
        localStorage.setItem("rk-music-treble", String(n));
        try { window.RK.audio && window.RK.audio.setMediaTreble && window.RK.audio.setMediaTreble(n); } catch (_) {}
      });
    }

    const setFullscreenOrientation = (orientation) => {
      const api = screen.orientation;
      if (!api || !api.lock) return Promise.resolve();
      return api.lock(orientation).catch(() => {});
    };
    const restorePortraitOrientation = () => {
      const api = screen.orientation;
      if (!api) return;
      // Di browser yang mengizinkan, kunci kembali portrait; selain itu kembali ke orientasi perangkat biasa.
      if (api.lock) api.lock("portrait").catch(() => api.unlock && api.unlock());
      else if (api.unlock) api.unlock();
    };

    els.fullscreen.addEventListener("click", () => {
      // fullscreen .stage (video + bar kontrol) supaya kontrol ikut tampil
      const el = document.querySelector(".view-screen .stage") || els.frame;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else if (el.requestFullscreen) {
        el.requestFullscreen().then(() => setFullscreenOrientation("landscape")).catch(() => {});
      }
      else if (els.video.webkitEnterFullscreen) els.video.webkitEnterFullscreen();
    });

    /* ── Fullscreen non-YouTube: kontrol muncul saat kursor bergerak, lalu hilang ── */
    let ctrTimer = 0;
    const autoShowControls = () => {
      if (!els.controls || !document.fullscreenElement || mode === "yt") return;
      els.controls.classList.remove("is-auto-hidden");
      clearTimeout(ctrTimer);
      ctrTimer = setTimeout(() => {
        if (document.fullscreenElement && mode !== "yt") els.controls.classList.add("is-auto-hidden");
      }, 2600);
    };
    document.addEventListener("mousemove", autoShowControls);
    document.addEventListener("fullscreenchange", () => {
      if (document.fullscreenElement) setFullscreenOrientation("landscape");
      else restorePortraitOrientation();
      if (!els.controls) return;
      clearTimeout(ctrTimer);
      if (document.fullscreenElement && mode !== "yt") els.controls.classList.add("is-auto-hidden");
      else els.controls.classList.remove("is-auto-hidden");
    });

    els.list.addEventListener("click", (e) => {
      const del = e.target.closest("[data-del]");
      if (del) { e.stopPropagation(); removeAt(+del.dataset.del); return; }
      const li = e.target.closest(".pl-item");
      if (li) playIndex(+li.dataset.index);
    });

    bindElementEvents();
    setInterval(tick, 400);
    setVolume(+els.vol.value);
  }

  window.RK.playlist = {
    add, replace, removeAt, clearAll, downloadPlaylist, render, playIndex, toggle, goNext, goPrev, stop,
    bindControls, loadSaved, setVolume, setMusicSync, musicSync
  };
})();
