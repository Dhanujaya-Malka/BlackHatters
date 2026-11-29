/**
 * BlackHatters // Minimalist Continuous Background Audio Engine
 * Zero track name clutter, zero time scrubber; instant Play/Pause + 1-click Mute/Unmute ('M' key).
 */

(function () {
  "use strict";

  const audioWrap = document.getElementById("audio-hud");
  const toggleBtn = document.getElementById("audio-toggle");
  const muteBtn = document.getElementById("audio-mute");
  const iconPlay = document.getElementById("icon-play");
  const iconPause = document.getElementById("icon-pause");
  const iconVolOn = document.getElementById("icon-vol-on");
  const iconVolOff = document.getElementById("icon-vol-off");

  if (!toggleBtn || !audioWrap) return;

  const KEY_PLAY = "bh_audio_playing";
  const KEY_TIME = "bh_audio_time";
  const KEY_TRACK = "bh_audio_track";
  const KEY_MUTED = "bh_audio_muted";

  const audio = new Audio();
  audio.preload = "auto";
  audio.volume = 0.35;

  const prefetcher = new Audio();
  prefetcher.preload = "auto";
  let prefetchedUrl = "";

  let tracks = [];
  let trackIdx = Number(localStorage.getItem(KEY_TRACK) || 0);
  let wantPlay = localStorage.getItem(KEY_PLAY) !== "0"; // Default ON
  audio.muted = localStorage.getItem(KEY_MUTED) === "1";

  function updateMediaSession() {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: "BlackHatters Arena Audio",
        artist: "BlackHatters Cybersecurity",
        artwork: [{ src: "/static/img/logo-icon.png", sizes: "512x512", type: "image/png" }],
      });
      navigator.mediaSession.setActionHandler("play", () => {
        wantPlay = true;
        localStorage.setItem(KEY_PLAY, "1");
        attemptPlay();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        wantPlay = false;
        localStorage.setItem(KEY_PLAY, "0");
        audio.pause();
        updateUI();
      });
    } catch {
      // Ignore unsupported handlers
    }
  }

  function updateUI() {
    const isPlaying = !audio.paused;
    const dotEl = toggleBtn.querySelector(".audio-dot");
    toggleBtn.classList.toggle("is-playing", isPlaying && !audio.muted);

    if (iconPlay) iconPlay.classList.toggle("hidden", isPlaying);
    if (iconPause) iconPause.classList.toggle("hidden", !isPlaying);
    if (iconVolOn) iconVolOn.classList.toggle("hidden", audio.muted);
    if (iconVolOff) iconVolOff.classList.toggle("hidden", !audio.muted);

    if (dotEl) {
      dotEl.style.background = isPlaying && !audio.muted ? "var(--green)" : "var(--red)";
      dotEl.style.boxShadow = isPlaying && !audio.muted ? "0 0 8px var(--green)" : "none";
    }

    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    }
  }

  function saveState() {
    try {
      localStorage.setItem(KEY_TRACK, String(trackIdx));
      localStorage.setItem(KEY_MUTED, audio.muted ? "1" : "0");
      if (!Number.isNaN(audio.currentTime) && audio.currentTime > 0) {
        localStorage.setItem(KEY_TIME, String(audio.currentTime));
      }
    } catch {
      // Ignore storage restrictions
    }
  }

  let lastSaved = 0;
  audio.addEventListener("timeupdate", () => {
    const now = Date.now();
    if (now - lastSaved > 2000) {
      lastSaved = now;
      saveState();
      if (tracks.length > 1 && audio.duration > 0 && audio.currentTime / audio.duration >= 0.7) {
        const nextUrl = tracks[(trackIdx + 1) % tracks.length].url;
        if (prefetchedUrl !== nextUrl) {
          prefetchedUrl = nextUrl;
          prefetcher.src = nextUrl;
        }
      }
    }
  });
  window.addEventListener("pagehide", saveState);
  window.addEventListener("beforeunload", saveState);
  audio.addEventListener("play", updateUI);
  audio.addEventListener("pause", updateUI);

  audio.addEventListener("ended", () => {
    if (tracks.length === 0) return;
    trackIdx = (trackIdx + 1) % tracks.length;
    try {
      localStorage.setItem(KEY_TRACK, String(trackIdx));
      localStorage.setItem(KEY_TIME, "0");
    } catch {
      // Ignore storage errors
    }
    loadTrack(trackIdx, true);
  });

  let unlockBound = false;
  function bindFirstGestureUnlock() {
    if (unlockBound) return;
    unlockBound = true;
    function unlock() {
      document.removeEventListener("pointerdown", unlock, true);
      document.removeEventListener("keydown", unlock, true);
      unlockBound = false;
      if (localStorage.getItem(KEY_PLAY) !== "0" && audio.paused) {
        attemptPlay();
      }
    }
    document.addEventListener("pointerdown", unlock, true);
    document.addEventListener("keydown", unlock, true);
  }

  async function attemptPlay() {
    try {
      await audio.play();
      updateUI();
    } catch {
      updateUI();
      bindFirstGestureUnlock();
    }
  }

  function loadTrack(idx, autoStart) {
    if (!tracks.length) return;
    trackIdx = ((idx % tracks.length) + tracks.length) % tracks.length;
    const tr = tracks[trackIdx];
    audio.loop = tracks.length === 1;
    audio.src = tr.url;
    prefetchedUrl = "";
    try {
      localStorage.setItem(KEY_TRACK, String(trackIdx));
    } catch {
      // Ignore storage errors
    }
    updateMediaSession();
    updateUI();

    const resumeTime = Number(localStorage.getItem(KEY_TIME) || 0);
    if (resumeTime <= 0 && autoStart) {
      attemptPlay();
      return;
    }

    audio.addEventListener(
      "loadedmetadata",
      () => {
        if (resumeTime > 0 && resumeTime < (audio.duration || Infinity)) {
          try {
            audio.currentTime = resumeTime;
          } catch {
            // Ignore seek before ready
          }
        }
        if (autoStart) attemptPlay();
      },
      { once: true }
    );
  }

  function toggleMute() {
    audio.muted = !audio.muted;
    saveState();
    updateUI();
  }

  toggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (audio.paused) {
      wantPlay = true;
      localStorage.setItem(KEY_PLAY, "1");
      attemptPlay();
    } else {
      wantPlay = false;
      localStorage.setItem(KEY_PLAY, "0");
      audio.pause();
      saveState();
      updateUI();
    }
  });

  if (muteBtn) {
    muteBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleMute();
    });
  }

  /* 'M' key toggles sound mute/unmute (when not typing inside inputs) */
  window.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
      toggleMute();
    }
  });

  function isHomeRoute() {
    return window.location.pathname === "/";
  }

  function syncRouteAudio() {
    if (isHomeRoute()) {
      if (tracks.length > 0) {
        audioWrap.classList.remove("hidden");
        if (wantPlay && audio.paused) {
          attemptPlay();
        }
      }
    } else {
      audioWrap.classList.add("hidden");
      if (!audio.paused) {
        saveState();
        audio.pause();
        updateUI();
      }
    }
  }

  async function init() {
    try {
      const resp = await fetch("/api/audio/playlist", { credentials: "same-origin" });
      if (!resp.ok) return;
      const data = await resp.json();
      tracks = data.tracks || [];
      if (tracks.length === 0) {
        audioWrap.classList.add("hidden");
        return;
      }
      if (trackIdx >= tracks.length) trackIdx = 0;
      if (isHomeRoute()) {
        audioWrap.classList.remove("hidden");
        loadTrack(trackIdx, wantPlay);
      } else {
        audioWrap.classList.add("hidden");
        loadTrack(trackIdx, false);
      }
    } catch {
      audioWrap.classList.add("hidden");
    }
  }

  const pageObserver = new MutationObserver(() => syncRouteAudio());
  pageObserver.observe(document.body, { attributes: true, attributeFilter: ["data-page"] });
  window.addEventListener("popstate", syncRouteAudio);

  init();
})();
