/* ═══════════════ i18n.js — terjemahan id / en ═══════════════ */
(function () {
  "use strict";

  const DICT = {
    id: {
      brand: "Ria Karaoke",
      roleTag: "Pilih perangkat ini sebagai layar karaoke atau mikrofon",
      roleScreen: "LAYAR",
      roleScreenDesc: "Tampilkan video karaoke & kelola daftar putar",
      roleMic: "MIC",
      roleMicDesc: "Jadikan HP ini sebagai mikrofon nirkabel",
      roleCredit: "karaoke nirkabel multi-mic",

      roomKode: "Kode",
      emptyStage: "Cari lagu YouTube atau buka file di menu ☰",
      noTrack: "Belum ada lagu",
      playlist: "Daftar Putar",
      clear: "Kosongkan",
      emptyPlaylist: "Belum ada lagu di daftar putar",
      searchPh: "Cari lagu YouTube…",

      micTitle: "Mode Mic",
      micOff: "MIC OFF",
      micOn: "MIC ON",
      micHint: "Di app + Wi-Fi sama, layar ditemukan otomatis. Scan QR / kode room sebagai cadangan.",
      micStart: "MULAI",
      micStop: "STOP",
      reconnect: "Ulang",
      scanQr: "Scan QR",
      menu: "Menu",

      theme: "Tema",
      language: "Bahasa",
      connType: "Jenis Koneksi",
      connAuto: "Otomatis",
      connInternet: "Internet",
      connLan: "LAN",
      connWifiDirect: "Wi-Fi Direct",
      themeHint: "Pilih warna tampilan aplikasi.",
      langHint: "Pilih bahasa antarmuka.",
      connHint: "Otomatis (disarankan): coba Wi-Fi Direct lalu LAN lalu Internet (PeerJS + STUN/TURN) agar perangkat langsung nyambung. Mode manual hanya untuk kebutuhan khusus.",
      openFile: "Buka File",
      openPlaylist: "Buka Playlist",
      openUrl: "Buka URL",
      micSettings: "Pengaturan Mic",
      micRoom: "Koneksi & Kode Room",
      micFx: "Volume & Efek",
      micRoomHint: "Pilih jenis koneksi, lalu masukkan kode room dari layar.",
      micFxHint: "Atur volume dan efek suara mikrofon.",
      guide: "Panduan",
      about: "About",

      micPanel: "Panel Mic",
      qrPanel: "Panel QR",
      waiting: "menunggu",
      connected: "terhubung",
      live: "aktif",
      volume: "Volume",
      echo: "Echo",
      reverb: "Reverb",
      master: "MASTER",
      bass: "Bass",
      treble: "Treble",
      muteAll: "Bisukan semua",
      copyLink: "Salin tautan",

      urlHint: "Tempel tautan YouTube atau URL media, lalu Enter.",
      cancel: "Batal",
      play: "Putar",
      aboutDesc: "Aplikasi karaoke nirkabel — satu perangkat layar, hingga tiga HP sebagai mikrofon.",
      connect: "Hubungkan",
      muteMic: "Bisukan mikrofon",
      scanHint: "Arahkan kamera ke QR MIC di layar",

      searching: "Mencari…",
      noResults: "Tidak ada hasil",
      searchError: "Pencarian gagal. Coba lagi.",
      added: "Ditambahkan ke daftar putar ✓",
      copied: "Tautan disalin",
      linkInvalid: "Tautan tidak dikenal",
      roomInvalid: "Kode room tidak valid",
      micWaitScreen: "Menunggu layar…",
      micConnectedTo: "Tersambung ke layar ✓",
      scanNoQr: "QR tidak terbaca, coba lagi",
      lanUnavailable: "Mode LAN hanya tersedia di aplikasi (APK/Windows)",
      wifiDirectUnavailable: "Wi-Fi Direct membutuhkan aplikasi APK/Windows dengan dukungan koneksi P2P",
      micSlotFull: "Slot mic sudah penuh",
      filesAdded: "file ditambahkan",
      playlistAdded: "lagu dimuat ke daftar putar",
      playlistNoTrack: "Tidak ada lagu di file",
      disconnected: "Terputus dari layar, mencoba lagi…",
      micMuted: "Mic dibisukan",
      micLive: "Mic aktif — bicara sekarang",
      needScreen: "Buka Panel Mic (🎚) untuk kode & QR",
      copyFail: "Gagal menyalin",
      playlistCleared: "Daftar putar dikosongkan",
      nowPlaying: "Sedang diputar"
    },
    en: {
      brand: "Ria Karaoke",
      roleTag: "Choose this device as the karaoke screen or microphone",
      roleScreen: "SCREEN",
      roleScreenDesc: "Show karaoke video & manage the playlist",
      roleMic: "MIC",
      roleMicDesc: "Turn this phone into a wireless microphone",
      roleCredit: "wireless multi-mic karaoke",

      roomKode: "Code",
      emptyStage: "Search YouTube or open a file from the ☰ menu",
      noTrack: "No track yet",
      playlist: "Playlist",
      clear: "Clear",
      emptyPlaylist: "No songs in the playlist",
      searchPh: "Search YouTube songs…",

      micTitle: "Mic Mode",
      micOff: "MIC OFF",
      micOn: "MIC ON",
      micHint: "On apps + same Wi-Fi, screen is found automatically. Scan QR / room code as backup.",
      micStart: "START",
      micStop: "STOP",
      reconnect: "Retry",
      scanQr: "Scan QR",
      menu: "Menu",

      theme: "Theme",
      language: "Language",
      connType: "Connection Type",
      connAuto: "Auto",
      connInternet: "Internet",
      connLan: "LAN",
      connWifiDirect: "Wi-Fi Direct",
      themeHint: "Choose the app color theme.",
      langHint: "Choose the interface language.",
      connHint: "Auto (recommended): tries Wi-Fi Direct, then LAN, then Internet (PeerJS + STUN/TURN) so devices connect reliably. Manual modes are for special cases only.",
      openFile: "Open File",
      openPlaylist: "Open Playlist",
      openUrl: "Open URL",
      micSettings: "Mic Settings",
      micRoom: "Connection & Room Code",
      micFx: "Volume & Effects",
      micRoomHint: "Pick a connection type, then enter the room code from the screen.",
      micFxHint: "Adjust microphone volume and sound effects.",
      guide: "Guide",
      about: "About",

      micPanel: "Mic Panel",
      qrPanel: "QR Panel",
      waiting: "waiting",
      connected: "connected",
      live: "live",
      volume: "Volume",
      echo: "Echo",
      reverb: "Reverb",
      master: "MASTER",
      bass: "Bass",
      treble: "Treble",
      muteAll: "Mute all",
      copyLink: "Copy link",

      urlHint: "Paste a YouTube link or media URL, then press Enter.",
      cancel: "Cancel",
      play: "Play",
      aboutDesc: "Wireless karaoke app — one screen device, up to three phones as microphones.",
      connect: "Connect",
      muteMic: "Mute microphone",
      scanHint: "Point the camera at the MIC QR on the screen",

      searching: "Searching…",
      noResults: "No results",
      searchError: "Search failed. Try again.",
      added: "Added to playlist ✓",
      copied: "Link copied",
      linkInvalid: "Unrecognized link",
      roomInvalid: "Invalid room code",
      micWaitScreen: "Waiting for screen…",
      micConnectedTo: "Connected to screen ✓",
      scanNoQr: "QR not read, try again",
      lanUnavailable: "LAN mode is only available in the app (APK/Windows)",
      wifiDirectUnavailable: "Wi-Fi Direct requires a supported APK/Windows app connection",
      micSlotFull: "Mic slots are full",
      filesAdded: "files added",
      playlistAdded: "tracks loaded to playlist",
      playlistNoTrack: "No tracks in file",
      disconnected: "Disconnected from screen, retrying…",
      micMuted: "Microphone muted",
      micLive: "Mic live — speak now",
      needScreen: "Open the Mic Panel (🎚) for codes & QR",
      copyFail: "Copy failed",
      playlistCleared: "Playlist cleared",
      nowPlaying: "Now playing"
    }
  };

  const listeners = [];

  function t(key) {
    const lang = window.RK && window.RK.state ? window.RK.state.lang : "id";
    return (DICT[lang] && DICT[lang][key]) || DICT.id[key] || key;
  }

  function apply() {
    document.documentElement.lang = window.RK.state.lang;
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      el.textContent = t(el.dataset.i18n);
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
      el.placeholder = t(el.dataset.i18nPh);
    });
    window.RK.syncSeg("lang", window.RK.state.lang);
    listeners.forEach((fn) => { try { fn(); } catch (_) {} });
  }

  function setLang(lang) {
    const l = lang === "en" ? "en" : "id";
    window.RK.state.lang = l;
    window.RK.savePref(window.RK.KEYS.lang, l);
    apply();
  }

  function onLangChange(fn) { listeners.push(fn); }

  window.RK.i18n = { t, apply, setLang, onLangChange };
})();
