// Studio MP3 Audio Engine for Finnival
// - Seamless zero-gap dual-deck crossfade looping via Web Audio AudioBuffer decoding
// - ALL SFX play via Web Audio AudioContext (Ambient channel on iOS) so phone Silent Mode automatically mutes SFX!
// - Single mute toggle controls BACKGROUND MUSIC ONLY; SFX always play unless phone is silenced.
// - Real recorded studio Kalimba notes for PIN entry, distinct bubble-pop chimes for avatar selection.

const AUDIO_BASE = '/audio';

const MUSIC_TRACKS = {
  home: { url: `${AUDIO_BASE}/home-bgm.mp3`, volume: 0.20 },
  lobby: { url: `${AUDIO_BASE}/lobby-bgm.mp3`, volume: 0.24 },
  battle: { url: `${AUDIO_BASE}/battle-bgm.mp3`, volume: 0.26 }
};

const SFX_FILES = {
  click: `${AUDIO_BASE}/click.mp3`,
  pop: `${AUDIO_BASE}/pop.mp3`,
  back: `${AUDIO_BASE}/back.mp3`,
  join: `${AUDIO_BASE}/join.mp3`,
  submit: `${AUDIO_BASE}/submit.mp3`,
  correct: `${AUDIO_BASE}/correct.mp3`,
  wrong: `${AUDIO_BASE}/wrong.mp3`,
  oracle: `${AUDIO_BASE}/oracle.mp3`,
  heist: `${AUDIO_BASE}/heist.mp3`,
  double: `${AUDIO_BASE}/double.mp3`,
  leaderboard: `${AUDIO_BASE}/leaderboard.mp3`,
  podium: `${AUDIO_BASE}/podium.mp3`,
  chat: `${AUDIO_BASE}/chat.mp3`,
  switch: `${AUDIO_BASE}/switch.mp3`,
  select: `${AUDIO_BASE}/select.mp3`,
  start: `${AUDIO_BASE}/start.mp3`,
  cancel: `${AUDIO_BASE}/cancel.mp3`,
  success: `${AUDIO_BASE}/success.mp3`,
  pair: `${AUDIO_BASE}/pair.mp3`,
  'kalimba-0': `${AUDIO_BASE}/kalimba-0.mp3`,
  'kalimba-1': `${AUDIO_BASE}/kalimba-1.mp3`,
  'kalimba-2': `${AUDIO_BASE}/kalimba-2.mp3`,
  'kalimba-3': `${AUDIO_BASE}/kalimba-3.mp3`,
  'kalimba-4': `${AUDIO_BASE}/kalimba-4.mp3`,
  'kalimba-5': `${AUDIO_BASE}/kalimba-5.mp3`,
  'kalimba-6': `${AUDIO_BASE}/kalimba-6.mp3`,
  'kalimba-7': `${AUDIO_BASE}/kalimba-7.mp3`,
  'kalimba-8': `${AUDIO_BASE}/kalimba-8.mp3`,
  'kalimba-9': `${AUDIO_BASE}/kalimba-9.mp3`
};

const CORE_PRELOAD_SFX = ['click', 'select', 'pop', 'back'];

let audioCtx = null;
let musicMasterGain = null;
let sfxMasterGain = null;

const rawMusicBytesCache = {};
const rawSfxBytesCache = {};
const decodedMusicCache = {};
const loadingMusicPromises = {};
const decodedSfxCache = {};
const loadingSfxPromises = {};
const fallbackHtmlAudio = {};

let homeMusicShouldPlay = false;
let lobbyMusicShouldPlay = false;
let battleMusicShouldPlay = false;
let battleUrgent = false;

let activeTrackName = null;
let activeSources = []; // [{ src, gain, trackName }]
let loopTimeoutId = null;
let musicSessionToken = 0;

let lastEmojiSoundTime = 0;
const EMOJI_AUDIO_THROTTLE_MS = 280;
let lastSliderTickTime = 0;
const SLIDER_TICK_THROTTLE_MS = 85;
let coreSfxPreloaded = false;
let wasHiddenSinceLastGesture = false;
let watchdogTimerId = null;

function applyMusicMuteState(immediate = false) {
  const muted = isMusicMuted();
  const target = muted ? 0 : 1.0;

  if (audioCtx && musicMasterGain && audioCtx.state !== 'closed') {
    const now = audioCtx.currentTime;
    try {
      musicMasterGain.gain.cancelScheduledValues(now);
      if (immediate) {
        musicMasterGain.gain.setValueAtTime(target, now);
      } else {
        musicMasterGain.gain.setValueAtTime(musicMasterGain.gain.value, now);
        musicMasterGain.gain.linearRampToValueAtTime(target, now + 0.06);
      }
    } catch (_) {
      try { musicMasterGain.gain.setValueAtTime(target, now); } catch (__) {}
    }
  }

  Object.values(fallbackHtmlAudio).forEach((el) => {
    try {
      el.muted = muted;
    } catch (_) {}
  });
}

function ensureAudioContext() {
  if (typeof window === 'undefined') return null;
  if (audioCtx && audioCtx.state === 'closed') {
    audioCtx = null;
    musicMasterGain = null;
    sfxMasterGain = null;
  }
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      audioCtx = new AudioContextClass();
      musicMasterGain = audioCtx.createGain();
      musicMasterGain.gain.setValueAtTime(isMusicMuted() ? 0 : 1.0, audioCtx.currentTime);
      musicMasterGain.connect(audioCtx.destination);

      sfxMasterGain = audioCtx.createGain();
      sfxMasterGain.gain.setValueAtTime(1.0, audioCtx.currentTime);
      sfxMasterGain.connect(audioCtx.destination);

      const boundCtx = audioCtx;
      boundCtx.onstatechange = () => {
        if (audioCtx !== boundCtx) return;
        if (boundCtx.state === 'running') {
          applyMusicMuteState(true);
          if (getDesiredTrackName() && activeSources.length === 0) {
            syncMusicLoops();
          }
        }
      };
    } catch (_) {
      return null;
    }
  }
  if (audioCtx.state !== 'running' && audioCtx.state !== 'closed') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function rebuildAudioContext() {
  clearLoopTimer();
  musicSessionToken += 1;
  activeTrackName = null;
  activeSources.forEach(({ src, gain }) => {
    try { src.onended = null; } catch (_) {}
    try { src.stop(0); } catch (_) {}
    try { src.disconnect(); } catch (_) {}
    try { gain.disconnect(); } catch (_) {}
  });
  activeSources = [];
  coreSfxPreloaded = false;

  if (audioCtx) {
    const oldCtx = audioCtx;
    oldCtx.onstatechange = null;
    try {
      if (oldCtx.state !== 'closed') oldCtx.close().catch(() => {});
    } catch (_) {}
  }

  audioCtx = null;
  musicMasterGain = null;
  sfxMasterGain = null;

  Object.keys(decodedMusicCache).forEach((k) => { delete decodedMusicCache[k]; });
  Object.keys(loadingMusicPromises).forEach((k) => { delete loadingMusicPromises[k]; });
  Object.keys(decodedSfxCache).forEach((k) => { delete decodedSfxCache[k]; });
  Object.keys(loadingSfxPromises).forEach((k) => { delete loadingSfxPromises[k]; });

  const ctx = ensureAudioContext();
  if (ctx) {
    preloadCoreSfx();
    syncMusicLoops();
  }
}

function preloadCoreSfx() {
  if (coreSfxPreloaded) return;
  coreSfxPreloaded = true;
  CORE_PRELOAD_SFX.forEach((key) => {
    loadSfxBuffer(key);
  });
}

function detectLoopBounds(buffer) {
  const sr = buffer.sampleRate;
  const dur = buffer.duration;
  const data = buffer.getChannelData(0);
  const totalSamples = data.length;

  // Trim leading silence (up to 1.5s)
  let startSample = 0;
  const maxStart = Math.min(totalSamples, Math.floor(sr * 1.5));
  for (let i = 0; i < maxStart; i += 1) {
    if (Math.abs(data[i]) > 0.006) {
      startSample = Math.max(0, i - Math.floor(sr * 0.01));
      break;
    }
  }

  // Trim trailing silence / fade tail by scanning 50ms RMS windows backwards
  const winSize = Math.max(256, Math.floor(sr * 0.05));
  let endSample = totalSamples;
  for (let end = totalSamples; end - winSize >= startSample; end -= winSize) {
    let sumSq = 0;
    const beg = end - winSize;
    for (let i = beg; i < end; i += 1) {
      const s = data[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / winSize);
    if (rms > 0.03) {
      endSample = Math.min(totalSamples, end + Math.floor(sr * 0.08));
      break;
    }
  }

  const trimStart = startSample / sr;
  const trimEnd = endSample / sr;
  if (trimEnd - trimStart <= 4) {
    return { trimStart: 0, trimEnd: dur, loopDuration: dur };
  }
  return { trimStart, trimEnd, loopDuration: trimEnd - trimStart };
}

function loadMusicBuffer(trackName) {
  if (decodedMusicCache[trackName]) {
    return Promise.resolve(decodedMusicCache[trackName]);
  }
  if (loadingMusicPromises[trackName]) {
    return loadingMusicPromises[trackName];
  }
  const ctx = ensureAudioContext();
  const track = MUSIC_TRACKS[trackName];
  if (!ctx || !track) return Promise.resolve(null);

  const rawPromise = rawMusicBytesCache[trackName]
    ? Promise.resolve(rawMusicBytesCache[trackName])
    : fetch(track.url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((ab) => {
          rawMusicBytesCache[trackName] = ab;
          return ab;
        });

  const p = rawPromise
    .then((ab) => ctx.decodeAudioData(ab.slice(0)))
    .then((buffer) => {
      const bounds = detectLoopBounds(buffer);
      // Hard-cut battle loop to 0:00 -> 0:11 (trimming leading MP3 padding for tight downbeat)
      if (trackName === 'battle') {
        bounds.trimEnd = Math.min(11.5, buffer.duration);
        bounds.loopDuration = Math.max(1, bounds.trimEnd - bounds.trimStart);
      }
      const entry = { buffer, ...bounds };
      decodedMusicCache[trackName] = entry;
      return entry;
    })
    .catch(() => null)
    .finally(() => {
      delete loadingMusicPromises[trackName];
    });

  loadingMusicPromises[trackName] = p;
  return p;
}

function loadSfxBuffer(key) {
  if (decodedSfxCache[key]) {
    return Promise.resolve(decodedSfxCache[key]);
  }
  if (loadingSfxPromises[key]) {
    return loadingSfxPromises[key];
  }
  const url = SFX_FILES[key];
  const ctx = ensureAudioContext();
  if (!ctx || !url) return Promise.resolve(null);

  const rawPromise = rawSfxBytesCache[key]
    ? Promise.resolve(rawSfxBytesCache[key])
    : fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((ab) => {
          rawSfxBytesCache[key] = ab;
          return ab;
        });

  const p = rawPromise
    .then((ab) => ctx.decodeAudioData(ab.slice(0)))
    .then((buffer) => {
      decodedSfxCache[key] = buffer;
      return buffer;
    })
    .catch(() => null)
    .finally(() => {
      delete loadingSfxPromises[key];
    });

  loadingSfxPromises[key] = p;
  return p;
}

function playDecodedBuffer(ctx, buffer, volume, rate) {
  if (!ctx || !sfxMasterGain || !buffer) return;
  try {
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.setValueAtTime(Math.max(0.5, Math.min(2.0, rate)), ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0, Math.min(1, volume)), ctx.currentTime);

    src.connect(gain);
    gain.connect(sfxMasterGain);
    src.start(0);
  } catch (_) {
    // Ignore transient Web Audio errors
  }
}

// Plays SFX exclusively via Web Audio API (respects device Silent Mode on iOS/mobile).
// Never gated by the music mute toggle — music toggle mutes ONLY background music.
function playSfx(key, { volume = 0.55, rate = 1.0 } = {}) {
  const ctx = ensureAudioContext();
  if (!ctx) return;

  const requestedAt = Date.now();
  const fire = (buffer) => {
    if (!buffer || Date.now() - requestedAt > 400) return;
    if (ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume()
        .then(() => {
          if (Date.now() - requestedAt <= 400) {
            playDecodedBuffer(ctx, buffer, volume, rate);
          }
        })
        .catch(() => {});
      return;
    }
    playDecodedBuffer(ctx, buffer, volume, rate);
  };

  const cached = decodedSfxCache[key];
  if (cached) {
    fire(cached);
    return;
  }

  loadSfxBuffer(key).then((buffer) => {
    if (buffer) fire(buffer);
  });
}

function clearLoopTimer() {
  if (loopTimeoutId !== null) {
    clearTimeout(loopTimeoutId);
    loopTimeoutId = null;
  }
}

function stopFallbackAudio() {
  Object.values(fallbackHtmlAudio).forEach((el) => {
    try {
      if (!el.paused) el.pause();
    } catch (_) {
      // Ignore pause errors
    }
  });
}

function playFallbackHtmlMusic(trackName) {
  stopFallbackAudio();
  const track = MUSIC_TRACKS[trackName];
  if (!track || typeof Audio === 'undefined') return;
  if (!fallbackHtmlAudio[trackName]) {
    const el = new Audio(track.url);
    el.loop = true;
    el.preload = 'auto';
    if (trackName === 'battle') {
      el.addEventListener('timeupdate', () => {
        if (el.currentTime >= 11.5) {
          el.currentTime = 0;
        }
      });
    }
    fallbackHtmlAudio[trackName] = el;
  }
  const el = fallbackHtmlAudio[trackName];
  el.volume = track.volume;
  el.muted = isMusicMuted();
  try {
    if ('preservesPitch' in el) el.preservesPitch = false;
    el.playbackRate = trackName === 'battle' && battleUrgent ? 1.12 : 1.0;
  } catch (_) {}
  const p = el.play();
  if (p && typeof p.catch === 'function') p.catch(() => {});
}

function stopActiveMusicNodes(fadeSec = 0.12) {
  clearLoopTimer();
  musicSessionToken += 1;
  activeTrackName = null;
  stopFallbackAudio();

  const ctx = audioCtx;
  const toStop = activeSources;
  activeSources = [];
  if (!ctx || toStop.length === 0) return;

  const now = ctx.currentTime;
  toStop.forEach(({ src, gain }) => {
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(gain.gain.value, now);
      gain.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
      src.stop(now + fadeSec + 0.03);
    } catch (_) {
      try { src.stop(); } catch (__) {}
    }
  });
}

function getDesiredTrackName() {
  if (battleMusicShouldPlay) return 'battle';
  if (lobbyMusicShouldPlay) return 'lobby';
  if (homeMusicShouldPlay) return 'home';
  return null;
}

function applyBattlePlaybackRate() {
  const targetRate = battleUrgent ? 1.12 : 1.0;
  if (audioCtx) {
    const now = audioCtx.currentTime;
    activeSources.forEach(({ src, trackName }) => {
      if (trackName !== 'battle') return;
      try {
        src.playbackRate.cancelScheduledValues(now);
        src.playbackRate.setValueAtTime(src.playbackRate.value, now);
        src.playbackRate.linearRampToValueAtTime(targetRate, now + 0.25);
      } catch (_) {
        // Ignore rate ramp errors
      }
    });
  }
  const fb = fallbackHtmlAudio.battle;
  if (fb && !fb.paused) {
    try { fb.playbackRate = targetRate; } catch (_) {}
  }
}

function startCrossfadeDeck(trackName, token, isFirstEntry = false) {
  if (token !== musicSessionToken || getDesiredTrackName() !== trackName) return;
  const ctx = ensureAudioContext();
  const entry = decodedMusicCache[trackName];
  const track = MUSIC_TRACKS[trackName];
  if (!ctx || !musicMasterGain || !entry || !track) return;

  const { buffer, trimStart, trimEnd, loopDuration } = entry;
  const targetVol = track.volume;
  const now = ctx.currentTime;
  const rate = trackName === 'battle' && battleUrgent ? 1.12 : 1.0;

  // Use native Web Audio sample-accurate gapless loop for battle-bgm.mp3 (0:00 -> 0:11)
  if (trackName === 'battle') {
    clearLoopTimer();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = trimStart;
    src.loopEnd = trimEnd;
    src.playbackRate.setValueAtTime(rate, now);

    const deckGain = ctx.createGain();
    deckGain.gain.setValueAtTime(0.0001, now);
    deckGain.gain.linearRampToValueAtTime(targetVol, now + 0.08);
    src.connect(deckGain);
    deckGain.connect(musicMasterGain);

    const record = { src, gain: deckGain, trackName };
    activeSources = [...activeSources.filter((item) => item.trackName !== trackName), record];
    src.onended = () => {
      activeSources = activeSources.filter((item) => item !== record);
    };

    try {
      src.start(now, trimStart);
    } catch (_) {
      return;
    }
    return;
  }

  const maxXfade = 1.8;
  const xfade = Math.min(maxXfade, Math.max(0.35, loopDuration * 0.22));

  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.setValueAtTime(rate, now);

  const deckGain = ctx.createGain();
  src.connect(deckGain);
  deckGain.connect(musicMasterGain);

  if (isFirstEntry) {
    deckGain.gain.setValueAtTime(0.0001, now);
    deckGain.gain.linearRampToValueAtTime(targetVol, now + 0.35);
  } else {
    deckGain.gain.setValueAtTime(0.0001, now);
    if (deckGain.gain.setValueCurveAtTime) {
      deckGain.gain.setValueCurveAtTime(
        new Float32Array([0, 0.28, 0.56, 0.78, 0.92, 0.98, 1].map((v) => v * targetVol)),
        now,
        xfade
      );
    } else {
      deckGain.gain.linearRampToValueAtTime(targetVol, now + xfade);
    }
  }

  const outgoing = activeSources.filter((item) => item.trackName === trackName);
  outgoing.forEach((item) => {
    try {
      item.gain.gain.cancelScheduledValues(now);
      const cur = item.gain.gain.value;
      if (item.gain.gain.setValueCurveAtTime) {
        item.gain.gain.setValueCurveAtTime(
          new Float32Array([1, 0.94, 0.82, 0.64, 0.42, 0.2, 0].map((v) => v * cur)),
          now,
          xfade
        );
      } else {
        item.gain.gain.setValueAtTime(cur, now);
        item.gain.gain.linearRampToValueAtTime(0.0001, now + xfade);
      }
      item.src.stop(now + xfade + 0.05);
    } catch (_) {
      try { item.src.stop(); } catch (__) {}
    }
  });

  const record = { src, gain: deckGain, trackName };
  activeSources = [...activeSources.filter((item) => item.trackName !== trackName), record];

  src.onended = () => {
    activeSources = activeSources.filter((item) => item !== record);
  };

  try {
    src.start(now, trimStart, loopDuration);
  } catch (_) {
    return;
  }

  const effectivePlaySec = Math.max(0.5, (loopDuration - xfade) / rate);
  clearLoopTimer();
  loopTimeoutId = setTimeout(() => {
    startCrossfadeDeck(trackName, token, false);
  }, Math.floor(effectivePlaySec * 1000));
}

function syncMusicLoops() {
  if (typeof window === 'undefined') return;
  const desired = getDesiredTrackName();

  if (!desired) {
    if (activeTrackName !== null || activeSources.length > 0) {
      stopActiveMusicNodes(0.12);
    }
    return;
  }

  const ctx = ensureAudioContext();
  if (!ctx) {
    if (activeTrackName !== desired) {
      activeTrackName = desired;
      playFallbackHtmlMusic(desired);
    }
    return;
  }

  if (activeTrackName === desired && activeSources.length > 0) {
    if (desired === 'battle') applyBattlePlaybackRate();
    return;
  }

  if (activeTrackName !== desired) {
    stopActiveMusicNodes(0.15);
    activeTrackName = desired;
  }

  const token = musicSessionToken;
  loadMusicBuffer(desired).then((entry) => {
    if (token !== musicSessionToken || getDesiredTrackName() !== desired) return;
    if (!entry) {
      playFallbackHtmlMusic(desired);
      return;
    }
    if (activeSources.length === 0) {
      startCrossfadeDeck(desired, token, true);
    }
  });
}

// Unlock audio context, recover from tab-switch/iOS "interrupted" states, and keep pending music alive
if (typeof window !== 'undefined') {
  if (typeof window.__FINNIVAL_AUDIO_CLEANUP__ === 'function') {
    try { window.__FINNIVAL_AUDIO_CLEANUP__(); } catch (_) {}
  }

  // Every new page load starts muted until the user taps unmute
  try {
    localStorage.setItem('finnival_music_muted', 'true');
  } catch (_) {}

  const tryResumeNonDestructive = () => {
    if (!audioCtx || audioCtx.state === 'closed') {
      if (getDesiredTrackName()) syncMusicLoops();
      return;
    }
    if (audioCtx.state !== 'running') {
      audioCtx.resume()
        .then(() => {
          applyMusicMuteState(true);
          syncMusicLoops();
        })
        .catch(() => {});
    } else {
      applyMusicMuteState(true);
      syncMusicLoops();
    }
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === 'hidden') {
      wasHiddenSinceLastGesture = true;
    } else if (document.visibilityState === 'visible') {
      tryResumeNonDestructive();
    }
  };

  const fullActivationEvents = new Set(['touchend', 'pointerup', 'click', 'keydown']);
  const unlockAudio = (event) => {
    const ctx = ensureAudioContext();
    preloadCoreSfx();
    const isFullActivation = fullActivationEvents.has(event?.type);

    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
      ctx.resume()
        .then(() => {
          applyMusicMuteState(true);
          syncMusicLoops();
        })
        .catch(() => {});
    } else {
      applyMusicMuteState(true);
      syncMusicLoops();
    }

    // iOS WebKit zombie-context watchdog: if context stays frozen after a real tap returning from background, rebuild cleanly from cached raw bytes
    if (ctx && isFullActivation && (wasHiddenSinceLastGesture || ctx.state !== 'running')) {
      const refCtx = ctx;
      const t0 = refCtx.currentTime;
      wasHiddenSinceLastGesture = false;
      if (watchdogTimerId !== null) clearTimeout(watchdogTimerId);
      watchdogTimerId = setTimeout(() => {
        watchdogTimerId = null;
        if (audioCtx === refCtx && (refCtx.state !== 'running' || refCtx.currentTime === t0)) {
          rebuildAudioContext();
        }
      }, 180);
    }
  };

  const activationEvents = ['touchend', 'pointerup', 'click', 'keydown', 'touchstart'];
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange);
  }
  window.addEventListener('pageshow', tryResumeNonDestructive);
  window.addEventListener('focus', tryResumeNonDestructive);
  activationEvents.forEach((evt) => {
    window.addEventListener(evt, unlockAudio, { passive: true, capture: true });
  });

  window.__FINNIVAL_AUDIO_CLEANUP__ = () => {
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    window.removeEventListener('pageshow', tryResumeNonDestructive);
    window.removeEventListener('focus', tryResumeNonDestructive);
    activationEvents.forEach((evt) => {
      window.removeEventListener(evt, unlockAudio, { passive: true, capture: true });
    });
    if (watchdogTimerId !== null) {
      clearTimeout(watchdogTimerId);
      watchdogTimerId = null;
    }
    clearLoopTimer();
    musicSessionToken += 1;
    activeTrackName = null;
    activeSources.forEach(({ src, gain }) => {
      try { src.onended = null; } catch (_) {}
      try { src.stop(0); } catch (_) {}
      try { src.disconnect(); } catch (_) {}
      try { gain.disconnect(); } catch (_) {}
    });
    activeSources = [];
    stopFallbackAudio();
    if (audioCtx) {
      const oldCtx = audioCtx;
      oldCtx.onstatechange = null;
      try {
        if (oldCtx.state !== 'closed') oldCtx.close().catch(() => {});
      } catch (_) {}
      audioCtx = null;
      musicMasterGain = null;
      sfxMasterGain = null;
    }
  };
}

// --- Single Music-Only Mute API ---

export function isMusicMuted() {
  if (typeof window === 'undefined') return true;
  return localStorage.getItem('finnival_music_muted') !== 'false';
}

export function setMusicMuted(muted) {
  if (typeof window === 'undefined') return;
  const val = Boolean(muted);
  try {
    localStorage.setItem('finnival_music_muted', String(val));
  } catch (_) {}
  window.dispatchEvent(new CustomEvent('finnival_music_change', { detail: { musicMuted: val } }));
  window.dispatchEvent(new CustomEvent('finnival_mute_change', { detail: { muted: val } }));
  applyMusicMuteState(false);
  syncMusicLoops();
}

export function toggleMusicMute() {
  const next = !isMusicMuted();
  setMusicMuted(next);
  return next;
}

// Backwards-compatible aliases that delegate to the single music-only mute control
export function isMuted() {
  return isMusicMuted();
}

export function setMuted(muted) {
  setMusicMuted(muted);
}

export function toggleMute() {
  return toggleMusicMute();
}

// --- Music Lifecycle ---

export function startHomeMusic() {
  homeMusicShouldPlay = true;
  syncMusicLoops();
}

export function stopHomeMusic() {
  homeMusicShouldPlay = false;
  syncMusicLoops();
}

export function startLobbyMusic() {
  lobbyMusicShouldPlay = true;
  syncMusicLoops();
}

export function stopLobbyMusic() {
  lobbyMusicShouldPlay = false;
  syncMusicLoops();
}

export function startBattleMusic() {
  battleMusicShouldPlay = true;
  syncMusicLoops();
}

export function stopBattleMusic() {
  battleMusicShouldPlay = false;
  battleUrgent = false;
  syncMusicLoops();
}

export function setBattleUrgent(urgent) {
  const next = Boolean(urgent);
  if (battleUrgent === next) return;
  battleUrgent = next;
  if (activeTrackName === 'battle') {
    applyBattlePlaybackRate();
  }
}

// --- Studio SFX Triggers (Web Audio, muted automatically by phone Silent Mode) ---

export function playUiClick() {
  playSfx('click', { volume: 0.45 });
}

export function playToggle() {
  playSfx('select', { volume: 0.42 });
}

export function playSelect() {
  playSfx('select', { volume: 0.44 });
}

export function playGameStart() {
  playSfx('start', { volume: 0.55 });
}

export function playCancel() {
  playSfx('cancel', { volume: 0.42 });
}

export function playSuccess() {
  playSfx('success', { volume: 0.46 });
}

export function playLeaderboard() {
  playSfx('leaderboard', { volume: 0.48 });
}

export function playPairConnect() {
  playSfx('pair', { volume: 0.52 });
}

export function playSliderTick() {
  const nowMs = Date.now();
  if (nowMs - lastSliderTickTime < SLIDER_TICK_THROTTLE_MS) return;
  lastSliderTickTime = nowMs;
  playSfx('select', { volume: 0.26, rate: 1.12 });
}

// Real recorded studio Kalimba notes for PIN entry keypad (distinct from avatar pop!)
export function playKeypadTone(digit) {
  if (digit === 'del' || digit === 'clear') {
    playSfx('back', { volume: 0.45 });
    return;
  }
  const idx = Number.isInteger(Number(digit)) ? Math.abs(Number(digit)) % 10 : 0;
  playSfx(`kalimba-${idx}`, { volume: 0.56, rate: 1.0 });
}

// Bubble-pop chime exclusively for avatar / mascot selection
export function playMascotChime(index = 0) {
  const idx = Math.abs(Number(index) || 0) % 8;
  playSfx('pop', { volume: 0.5, rate: 0.92 + idx * 0.045 });
}

export function playJoin() {
  playSfx('join', { volume: 0.52 });
}

export function playTick(isUrgent = false) {
  playSfx('select', { volume: isUrgent ? 0.56 : 0.36, rate: isUrgent ? 1.2 : 1.0 });
}

export function playSubmit() {
  playSfx('submit', { volume: 0.5 });
}

export function playCorrect(streak = 1) {
  const rate = Math.min(1.22, 1 + Math.max(0, (Number(streak) || 1) - 1) * 0.04);
  playSfx('correct', { volume: 0.62, rate });
}

export function playWrong() {
  playSfx('wrong', { volume: 0.52 });
}

// Temporarily muted until custom SFX are chosen
export function playBlackout() {}

export function playFreeze() {}

export function playHeist() {
  playSfx('heist', { volume: 0.6 });
}

export function playScramble() {}

export function playOracle() {
  playSfx('oracle', { volume: 0.58 });
}

export function playDoublePoints() {
  playSfx('double', { volume: 0.64 });
}

export function playPodium() {
  playSfx('podium', { volume: 0.62 });
}

export function playChatPop() {
  playSfx('chat', { volume: 0.42 });
}

export function playEmojiSound(emoji) {
  const nowMs = Date.now();
  if (nowMs - lastEmojiSoundTime < EMOJI_AUDIO_THROTTLE_MS) return;
  lastEmojiSoundTime = nowMs;

  switch (emoji) {
    case '🔥':
      playSfx('double', { volume: 0.45 });
      break;
    case '💀':
      playSfx('wrong', { volume: 0.42 });
      break;
    case '😭':
      playSfx('back', { volume: 0.42 });
      break;
    case '😂':
      playSfx('pop', { volume: 0.48, rate: 1.18 });
      break;
    case '👑':
      playSfx('podium', { volume: 0.48 });
      break;
    case '🪝':
      playSfx('heist', { volume: 0.48 });
      break;
    default:
      playSfx('chat', { volume: 0.42 });
  }
}
