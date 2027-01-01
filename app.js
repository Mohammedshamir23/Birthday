/**
 * Birthday Wishes Movie Player
 *
 * Strictly obeys AGENTS.md:
 * - Single reusable HTML5 <video> element running a sequential playlist.
 * - Playlist, birthday name, and closing message come exclusively from manifest.json.
 * - Playback starts only after pressing "Start Your Wishes".
 * - Every video plays from first frame to last (playbackRate = 1, object-fit: contain).
 * - Automatic advance happens ONLY on the video's "ended" event.
 * - Missing, damaged, unsupported, or slow-loading videos never skip silently.
 */

const MANIFEST_URL = 'manifest.json';
const BUFFER_SPINNER_DELAY_MS = 320;

const urlParams = new URLSearchParams(window.location.search);
const parsedSlowTimeout = Number(urlParams.get('slowTimeout'));
const SLOW_LOAD_TIMEOUT_MS =
  Number.isFinite(parsedSlowTimeout) && parsedSlowTimeout >= 200
    ? parsedSlowTimeout
    : 12000;

const dom = {
  // Screens
  screenHome: document.getElementById('screen-home'),
  screenTasks: document.getElementById('screen-tasks'),
  screenIntro: document.getElementById('screen-intro'),
  screenPlayer: document.getElementById('screen-player'),
  screenFinale: document.getElementById('screen-finale'),

  // Home
  homePhoto: document.getElementById('home-photo'),
  homeTitle: document.getElementById('home-title'),
  homeMessage: document.getElementById('home-message'),
  btnBeginTasks: document.getElementById('btn-begin-tasks'),
  btnHomeSkip: document.getElementById('btn-home-skip'),

  // Tasks
  taskCounter: document.getElementById('task-counter'),
  taskProgressTrack: document.getElementById('task-progress-track'),
  taskProgressFill: document.getElementById('task-progress-fill'),
  btnSkipTasks: document.getElementById('btn-skip-tasks'),
  taskCandles: document.getElementById('task-candles'),
  candleButtons: Array.from(document.querySelectorAll('.candle-btn')),
  candlesStatus: document.getElementById('candles-status'),
  btnNextFromCandles: document.getElementById('btn-next-from-candles'),
  taskBalloons: document.getElementById('task-balloons'),
  balloonsField: document.getElementById('balloons-field'),
  complimentText: document.getElementById('compliment-text'),
  complimentsList: document.getElementById('compliments-list'),
  balloonsStatus: document.getElementById('balloons-status'),
  btnNextFromBalloons: document.getElementById('btn-next-from-balloons'),
  taskGift: document.getElementById('task-gift'),
  btnGiftBox: document.getElementById('btn-gift-box'),
  giftRevealCard: document.getElementById('gift-reveal-card'),
  giftRevealEyebrow: document.querySelector('.gift-reveal-eyebrow'),
  giftSubtitle: document.getElementById('gift-subtitle'),
  giftStatus: document.getElementById('gift-status'),
  btnFinishTasks: document.getElementById('btn-finish-tasks'),

  // Intro
  introName: document.getElementById('intro-name'),
  introSubtitle: document.getElementById('intro-subtitle'),
  introMeta: document.getElementById('intro-meta'),
  introNote: document.getElementById('intro-note'),
  btnStart: document.getElementById('btn-start'),

  // Player chrome
  headerTitle: document.getElementById('header-title'),
  videoCounter: document.getElementById('video-counter'),
  btnMute: document.getElementById('btn-mute'),
  iconVolumeOn: document.getElementById('icon-volume-on'),
  iconVolumeOff: document.getElementById('icon-volume-off'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  iconFsEnter: document.getElementById('icon-fs-enter'),
  iconFsExit: document.getElementById('icon-fs-exit'),

  // Stage & single reusable video element + looping background music
  stageFrame: document.getElementById('stage-frame'),
  video: document.getElementById('wish-player'),
  bgMusic: document.getElementById('bg-music'),
  bufferingIndicator: document.getElementById('buffering-indicator'),

  // Overlays
  autoplayOverlay: document.getElementById('autoplay-overlay'),
  btnContinue: document.getElementById('btn-continue'),
  errorOverlay: document.getElementById('error-overlay'),
  errorTitle: document.getElementById('error-title'),
  errorSender: document.getElementById('error-sender'),
  errorMessage: document.getElementById('error-message'),
  errorDetail: document.getElementById('error-detail'),
  btnRetry: document.getElementById('btn-retry'),
  btnSkip: document.getElementById('btn-skip'),

  // Sender & progress & controls
  senderCaption: document.getElementById('sender-caption'),
  senderName: document.getElementById('sender-name'),
  playbackStatus: document.getElementById('playback-status'),
  timeDisplay: document.getElementById('time-display'),
  progressTrack: document.getElementById('progress-track'),
  progressFill: document.getElementById('progress-fill'),
  progressMarkers: document.getElementById('progress-markers'),
  btnPrev: document.getElementById('btn-prev'),
  btnToggle: document.getElementById('btn-toggle'),
  iconPause: document.getElementById('icon-pause'),
  iconResume: document.getElementById('icon-resume'),
  toggleLabel: document.getElementById('toggle-label'),
  btnNext: document.getElementById('btn-next'),

  // Finale
  finaleTitle: document.getElementById('finale-title'),
  finaleMessage: document.getElementById('finale-message'),
  finaleCredits: document.getElementById('finale-credits'),
  missedCard: document.getElementById('missed-card'),
  missedList: document.getElementById('missed-list'),
  btnReplay: document.getElementById('btn-replay'),

  // Ambient canvas
  canvas: document.getElementById('ambient-canvas'),
};

const state = {
  birthdayName: '',
  birthdayPhoto: 'assets/kanimozhi.jpg',
  backgroundMusic: '',
  backgroundMusicVolume: 0.06,
  homeMessage: '',
  compliments: [
    'Your smile lights up every single room you walk into.',
    'Your kindness makes everyone around you feel truly seen.',
    'You bring warmth, calm, and genuine laughter wherever you go.',
    'Being your friend feels like sunshine on a quiet morning.',
    'The world is unmistakably brighter because you are in it.',
  ],
  subtitle: '',
  closingMessage: '',
  playlist: [],
  currentIndex: 0,
  phase: 'home', // 'home' | 'tasks' | 'intro' | 'player' | 'finale'
  currentTask: 1, // 1 | 2 | 3
  blownCandles: new Set(),
  poppedBalloons: new Set(),
  giftOpened: false,
  isPausedByUser: false,
  isErrorVisible: false,
  isAutoplayBlocked: false,
  currentErrorInfo: null,
  missedWishes: [], // { order, name, file, reason }
  returnToFinaleAfterSingle: false,
  loadToken: 0,
  retryCount: 0,
  bufferTimerId: null,
  slowLoadTimerId: null,
  senderSwitchTimerId: null,
  bgMusicFadeTimerId: null,
  canvasMode: 'intro', // 'intro' | 'finale' | 'quiet'
};

// Always enforce natural playback speed, full wish audio, and full-frame display
dom.video.defaultPlaybackRate = 1;
dom.video.playbackRate = 1;
dom.video.volume = 1;
dom.video.style.objectFit = 'contain';

function stopBgMusicFade() {
  if (state.bgMusicFadeTimerId) {
    clearInterval(state.bgMusicFadeTimerId);
    state.bgMusicFadeTimerId = null;
  }
}

function startBgMusic({ restart = false } = {}) {
  const audio = dom.bgMusic;
  if (!audio || !state.backgroundMusic) return;
  stopBgMusicFade();
  audio.loop = true;
  audio.volume = state.backgroundMusicVolume;
  audio.muted = dom.video.muted;
  if (restart) {
    try {
      audio.currentTime = 0;
    } catch {
      // Ignore if metadata is not yet loaded
    }
  }
  if (audio.paused) {
    const playPromise = audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        // Never block or interrupt wish video playback if background audio is blocked
      });
    }
  }
}

function pauseBgMusic() {
  stopBgMusicFade();
  if (dom.bgMusic && !dom.bgMusic.paused) {
    dom.bgMusic.pause();
  }
}

function fadeOutBgMusic(durationMs = 1200) {
  const audio = dom.bgMusic;
  if (!audio || audio.paused) return;
  stopBgMusicFade();
  const startVolume = audio.volume;
  const steps = 16;
  const stepMs = Math.max(20, Math.round(durationMs / steps));
  let currentStep = 0;
  state.bgMusicFadeTimerId = setInterval(() => {
    currentStep += 1;
    const progress = currentStep / steps;
    if (progress >= 1) {
      stopBgMusicFade();
      audio.pause();
      try {
        audio.currentTime = 0;
      } catch {
        // Ignore
      }
      audio.volume = state.backgroundMusicVolume;
    } else {
      audio.volume = Math.max(0, startVolume * (1 - progress));
    }
  }, stepMs);
}

function encodeVideoPath(filePath) {
  return String(filePath || '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatNamesList(names) {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} & ${names[1]}`;
  return `${names.slice(0, -1).join(', ')} & ${names[names.length - 1]}`;
}

function isPlaceholder(value) {
  const s = String(value || '').trim();
  return !s || /^\[.+\]$/.test(s);
}

function clearTimers() {
  if (state.bufferTimerId) {
    clearTimeout(state.bufferTimerId);
    state.bufferTimerId = null;
  }
  if (state.slowLoadTimerId) {
    clearTimeout(state.slowLoadTimerId);
    state.slowLoadTimerId = null;
  }
}

function hideAllOverlays() {
  dom.bufferingIndicator.hidden = true;
  dom.autoplayOverlay.hidden = true;
  dom.errorOverlay.hidden = true;
  state.isErrorVisible = false;
  state.isAutoplayBlocked = false;
  state.currentErrorInfo = null;
}

function switchScreen(target) {
  state.phase = target;
  const screens = [
    ['home', dom.screenHome],
    ['tasks', dom.screenTasks],
    ['intro', dom.screenIntro],
    ['player', dom.screenPlayer],
    ['finale', dom.screenFinale],
  ];

  for (const [name, el] of screens) {
    if (!el) continue;
    if (name === target) {
      el.hidden = false;
      requestAnimationFrame(() => el.classList.add('is-active'));
    } else {
      el.classList.remove('is-active');
      el.hidden = true;
    }
  }

  document.body.classList.toggle('is-watching', target === 'player');
  state.canvasMode = target === 'finale' ? 'finale' : target === 'player' ? 'quiet' : 'intro';
}

function renderProgressMarkers() {
  dom.progressMarkers.textContent = '';
  const total = state.playlist.length;
  if (total <= 1) return;

  for (let i = 1; i < total; i++) {
    const marker = document.createElement('span');
    marker.className = 'progress-marker';
    marker.style.left = `${(i / total) * 100}%`;
    dom.progressMarkers.appendChild(marker);
  }
}

function updateProgressBar() {
  const total = state.playlist.length;
  if (total === 0) {
    dom.progressFill.style.width = '0%';
    dom.progressTrack.setAttribute('aria-valuenow', '0');
    return;
  }

  const duration = dom.video.duration;
  const currentTime = dom.video.currentTime;
  const clipFraction =
    Number.isFinite(duration) && duration > 0
      ? Math.min(1, Math.max(0, currentTime / duration))
      : 0;

  const overallPercent = Math.min(
    100,
    Math.max(0, ((state.currentIndex + clipFraction) / total) * 100)
  );

  dom.progressFill.style.width = `${overallPercent.toFixed(2)}%`;
  dom.progressTrack.setAttribute('aria-valuenow', String(Math.round(overallPercent)));
  dom.timeDisplay.textContent = `${formatTime(currentTime)} / ${formatTime(duration)}`;
}

function updateToggleButton() {
  const isPaused = state.isPausedByUser || dom.video.paused;
  dom.iconPause.hidden = isPaused;
  dom.iconResume.hidden = !isPaused;
  dom.toggleLabel.textContent = isPaused ? 'Resume' : 'Pause';
  dom.btnToggle.setAttribute('aria-label', isPaused ? 'Resume video' : 'Pause video');
}

function updateControls() {
  const total = state.playlist.length;
  dom.btnPrev.disabled = state.currentIndex <= 0;
  dom.btnNext.disabled = total === 0;
  dom.btnToggle.disabled = total === 0 || state.isErrorVisible;
  updateToggleButton();
}

function updateSenderDisplay(name, animate = true) {
  if (state.senderSwitchTimerId) {
    clearTimeout(state.senderSwitchTimerId);
    state.senderSwitchTimerId = null;
  }

  if (!animate) {
    dom.senderName.textContent = name;
    dom.senderCaption.classList.remove('is-switching');
    return;
  }

  dom.senderCaption.classList.add('is-switching');
  state.senderSwitchTimerId = setTimeout(() => {
    dom.senderName.textContent = name;
    dom.senderCaption.classList.remove('is-switching');
    state.senderSwitchTimerId = null;
  }, 180);
}

function recordMissedWish(wish, reason) {
  if (!wish) return;
  const existing = state.missedWishes.find((item) => item.file === wish.file && item.order === wish.order);
  if (existing) {
    existing.reason = reason;
  } else {
    state.missedWishes.push({
      order: wish.order,
      name: wish.name,
      file: wish.file,
      reason,
      index: state.playlist.indexOf(wish),
    });
  }
}

function clearMissedWish(wish) {
  if (!wish) return;
  state.missedWishes = state.missedWishes.filter(
    (item) => !(item.file === wish.file && item.order === wish.order)
  );
}

function scheduleBufferingSpinner(token) {
  if (state.bufferTimerId) clearTimeout(state.bufferTimerId);
  state.bufferTimerId = setTimeout(() => {
    if (token !== state.loadToken || state.phase !== 'player') return;
    if (!state.isErrorVisible && !state.isAutoplayBlocked && !state.isPausedByUser) {
      dom.bufferingIndicator.hidden = false;
      dom.playbackStatus.textContent = 'Loading…';
    }
  }, BUFFER_SPINNER_DELAY_MS);
}

function scheduleSlowLoadWarning(token, wish) {
  if (state.slowLoadTimerId) clearTimeout(state.slowLoadTimerId);
  state.slowLoadTimerId = setTimeout(() => {
    if (token !== state.loadToken || state.phase !== 'player') return;
    if (state.isErrorVisible || state.isAutoplayBlocked || state.isPausedByUser) return;
    if (dom.video.readyState >= 3 && !dom.video.paused) return;

    showErrorOverlay({
      title: 'Taking Longer Than Expected',
      sender: `From ${wish.name}`,
      message:
        'This wish is loading slowly or seems to be taking a while to start. You can wait and try again, or skip it for now.',
      detail: `File: ${wish.file}`,
      reason: 'Slow loading or stalled before playback',
    });
  }, SLOW_LOAD_TIMEOUT_MS);
}

function showAutoplayOverlay() {
  clearTimers();
  dom.bufferingIndicator.hidden = true;
  dom.errorOverlay.hidden = true;
  state.isErrorVisible = false;
  state.isAutoplayBlocked = true;
  dom.autoplayOverlay.hidden = false;
  dom.playbackStatus.textContent = 'Waiting for tap';
  updateControls();
}

function showErrorOverlay({ title, sender, message, detail, reason }) {
  if (state.bufferTimerId) {
    clearTimeout(state.bufferTimerId);
    state.bufferTimerId = null;
  }
  if (state.slowLoadTimerId) {
    clearTimeout(state.slowLoadTimerId);
    state.slowLoadTimerId = null;
  }

  dom.bufferingIndicator.hidden = true;
  dom.autoplayOverlay.hidden = true;
  state.isAutoplayBlocked = false;
  state.isErrorVisible = true;
  state.currentErrorInfo = { reason };

  dom.errorTitle.textContent = title;
  dom.errorSender.textContent = sender;
  dom.errorMessage.textContent = message;
  dom.errorDetail.textContent = detail || '';
  dom.errorOverlay.hidden = false;
  dom.playbackStatus.textContent = 'Needs attention';
  updateControls();
}

async function diagnoseVideoError(wish, mediaError) {
  const fileUrl = encodeVideoPath(wish.file);
  const code = mediaError ? mediaError.code : 0;

  // Check if the file itself is missing via a lightweight HEAD request
  try {
    const resp = await fetch(fileUrl, { method: 'HEAD', cache: 'no-store' });
    if (resp.status === 404 || resp.status === 410) {
      return {
        title: 'Wish File Not Found',
        sender: `From ${wish.name}`,
        message:
          'We couldn’t find this video file in the folder. Please check that it is still in /videos, then try again or skip for now.',
        detail: `Missing file: ${wish.file}`,
        reason: 'Missing file (404)',
      };
    }
  } catch {
    // HEAD may be unavailable or offline; fall through to MediaError details
  }

  if (code === MediaError.MEDIA_ERR_DECODE) {
    return {
      title: 'Video Could Not Be Decoded',
      sender: `From ${wish.name}`,
      message:
        'This video file appears to be damaged or uses a format this browser cannot decode. The original file has not been changed.',
      detail: `File: ${wish.file}`,
      reason: 'Damaged or undecodable video',
    };
  }

  if (code === MediaError.MEDIA_ERR_NETWORK) {
    return {
      title: 'Connection Interrupted',
      sender: `From ${wish.name}`,
      message:
        'We had trouble loading this video. Please check your connection and try again, or skip it for now.',
      detail: `File: ${wish.file}`,
      reason: 'Network error while loading',
    };
  }

  if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
    return {
      title: 'Format Not Supported',
      sender: `From ${wish.name}`,
      message:
        'This video format or codec can’t play in your browser. The original file is safe and untouched — if you’d like, a browser-friendly copy can be created after you confirm.',
      detail: `File: ${wish.file}`,
      reason: 'Unsupported video format or codec',
    };
  }

  return {
    title: 'Unable to Play This Wish',
    sender: `From ${wish.name}`,
    message:
      'Something prevented this video from playing. You can try again or skip it for now.',
    detail: `File: ${wish.file}`,
    reason: 'Playback error',
  };
}

function attemptPlay(token) {
  const wish = state.playlist[state.currentIndex];
  if (!wish || token !== state.loadToken) return;

  dom.video.playbackRate = 1;
  let playResult;
  try {
    playResult = dom.video.play();
  } catch (err) {
    handlePlayRejection(err, token);
    return;
  }

  if (playResult && typeof playResult.then === 'function') {
    playResult
      .then(() => {
        if (token !== state.loadToken) return;
        if (state.isAutoplayBlocked) {
          state.isAutoplayBlocked = false;
          dom.autoplayOverlay.hidden = true;
        }
        updateToggleButton();
      })
      .catch((err) => handlePlayRejection(err, token));
  }
}

function handlePlayRejection(err, token) {
  if (token !== state.loadToken || state.phase !== 'player') return;
  if (!err) return;

  if (err.name === 'NotAllowedError') {
    showAutoplayOverlay();
    return;
  }

  // AbortError is normal when switching sources quickly or pausing mid-load
  if (err.name === 'AbortError') return;

  // Let the native <video> error handler diagnose media errors cleanly
  if (dom.video.error) return;

  const wish = state.playlist[state.currentIndex];
  if (!wish) return;
  showErrorOverlay({
    title: 'Unable to Start Video',
    sender: `From ${wish.name}`,
    message: 'Your browser could not start playback for this video. You can try again or skip for now.',
    detail: `File: ${wish.file}`,
    reason: 'Playback could not start',
  });
}

function loadWish(index, { animateSender = true, isRetry = false } = {}) {
  const total = state.playlist.length;
  if (total === 0) return;

  if (index < 0) index = 0;
  if (index >= total) {
    showFinale();
    return;
  }

  clearTimers();
  hideAllOverlays();

  const token = ++state.loadToken;
  state.currentIndex = index;
  state.isPausedByUser = false;

  const wish = state.playlist[index];
  dom.videoCounter.textContent = `Video ${index + 1} of ${total}`;
  updateSenderDisplay(wish.name, animateSender);
  dom.playbackStatus.textContent = 'Loading…';
  dom.timeDisplay.textContent = '0:00 / 0:00';
  updateProgressBar();
  updateControls();

  // Pause & load the new source on the SINGLE reusable <video> element
  dom.video.pause();
  dom.video.defaultPlaybackRate = 1;
  dom.video.playbackRate = 1;

  const baseSrc = encodeVideoPath(wish.file);
  if (isRetry) {
    state.retryCount += 1;
    dom.video.src = `${baseSrc}?retry=${state.retryCount}`;
  } else {
    dom.video.src = baseSrc;
  }
  dom.video.load();

  scheduleBufferingSpinner(token);
  scheduleSlowLoadWarning(token, wish);
  attemptPlay(token);
}

function advanceAfterCurrent() {
  if (state.returnToFinaleAfterSingle) {
    state.returnToFinaleAfterSingle = false;
    showFinale();
    return;
  }

  if (state.currentIndex + 1 < state.playlist.length) {
    loadWish(state.currentIndex + 1, { animateSender: true });
  } else {
    showFinale();
  }
}

function showFinale() {
  clearTimers();
  hideAllOverlays();
  state.loadToken += 1;
  dom.video.pause();
  fadeOutBgMusic();

  const displayName = isPlaceholder(state.birthdayName) ? '' : state.birthdayName.trim();
  dom.finaleTitle.textContent = displayName
    ? `Happy Birthday, ${displayName}!`
    : 'Happy Birthday!';

  dom.finaleMessage.textContent = isPlaceholder(state.closingMessage)
    ? 'Wishing you a year filled with laughter, warmth, and unforgettable moments surrounded by everyone who loves you.'
    : state.closingMessage;

  const allNames = state.playlist.map((w) => w.name).filter(Boolean);
  if (allNames.length > 0) {
    dom.finaleCredits.textContent = `With love from ${formatNamesList(allNames)}`;
    dom.finaleCredits.hidden = false;
  } else {
    dom.finaleCredits.hidden = true;
  }

  // Show any wishes that didn't play
  if (state.missedWishes.length > 0) {
    dom.missedList.textContent = '';
    for (const item of state.missedWishes) {
      const li = document.createElement('li');
      li.className = 'missed-item';

      const info = document.createElement('div');
      info.className = 'missed-item-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'missed-item-name';
      nameEl.textContent = `${item.name} (Video ${item.index + 1})`;

      const reasonEl = document.createElement('div');
      reasonEl.className = 'missed-item-reason';
      reasonEl.textContent = `${item.reason} — ${item.file}`;

      info.appendChild(nameEl);
      info.appendChild(reasonEl);

      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.className = 'missed-retry-btn';
      retryBtn.textContent = 'Try again';
      retryBtn.addEventListener('click', () => {
        state.returnToFinaleAfterSingle = true;
        switchScreen('player');
        startBgMusic();
        loadWish(item.index, { animateSender: false, isRetry: true });
      });

      li.appendChild(info);
      li.appendChild(retryBtn);
      dom.missedList.appendChild(li);
    }
    dom.missedCard.hidden = false;
  } else {
    dom.missedCard.hidden = true;
  }

  switchScreen('finale');
  spawnFinaleBurst();
}

function beginPlayback() {
  if (state.playlist.length === 0) return;
  state.missedWishes = [];
  state.returnToFinaleAfterSingle = false;
  switchScreen('player');
  startBgMusic({ restart: true });
  loadWish(0, { animateSender: false });
}

// ============================================================================
// Video element event listeners (automatic advance happens ONLY on 'ended')
// ============================================================================

dom.video.addEventListener('loadedmetadata', () => {
  updateProgressBar();
});

dom.video.addEventListener('timeupdate', () => {
  updateProgressBar();
});

dom.video.addEventListener('canplay', () => {
  if (state.phase !== 'player') return;
  clearTimers();
  dom.bufferingIndicator.hidden = true;
  // If a slow-loading warning was open and the video is now ready, resume smoothly
  if (
    state.isErrorVisible &&
    state.currentErrorInfo &&
    state.currentErrorInfo.reason === 'Slow loading or stalled before playback'
  ) {
    dom.errorOverlay.hidden = true;
    state.isErrorVisible = false;
    state.currentErrorInfo = null;
    updateControls();
  }
});

dom.video.addEventListener('playing', () => {
  clearTimers();
  dom.bufferingIndicator.hidden = true;
  dom.autoplayOverlay.hidden = true;
  state.isAutoplayBlocked = false;
  state.isPausedByUser = false;
  if (state.isErrorVisible) {
    dom.errorOverlay.hidden = true;
    state.isErrorVisible = false;
    state.currentErrorInfo = null;
  }
  dom.playbackStatus.textContent = 'Playing';
  if (!state.isPausedByUser && state.phase === 'player') {
    startBgMusic();
  }
  updateControls();
});

dom.video.addEventListener('pause', () => {
  if (state.phase !== 'player') return;
  if (!state.isErrorVisible && !state.isAutoplayBlocked && !dom.video.ended) {
    dom.playbackStatus.textContent = 'Paused';
  }
  updateToggleButton();
});

dom.video.addEventListener('waiting', () => {
  if (state.phase !== 'player' || state.isPausedByUser || state.isErrorVisible) return;
  const wish = state.playlist[state.currentIndex];
  if (!wish) return;
  scheduleBufferingSpinner(state.loadToken);
  scheduleSlowLoadWarning(state.loadToken, wish);
});

dom.video.addEventListener('stalled', () => {
  if (state.phase !== 'player' || state.isPausedByUser || state.isErrorVisible) return;
  const wish = state.playlist[state.currentIndex];
  if (!wish) return;
  scheduleSlowLoadWarning(state.loadToken, wish);
});

dom.video.addEventListener('error', async () => {
  if (state.phase !== 'player') return;
  const token = state.loadToken;
  const wish = state.playlist[state.currentIndex];
  if (!wish) return;

  const diagnosed = await diagnoseVideoError(wish, dom.video.error);
  if (token !== state.loadToken || state.phase !== 'player') return;
  showErrorOverlay(diagnosed);
});

// ONLY place where automatic advancement occurs
dom.video.addEventListener('ended', () => {
  if (state.phase !== 'player') return;
  clearTimers();
  const finishedWish = state.playlist[state.currentIndex];
  clearMissedWish(finishedWish);
  advanceAfterCurrent();
});

// ============================================================================
// Home Page & Three Interactive Birthday Tasks
// ============================================================================

const BALLOON_PALETTES = [
  { bg: 'linear-gradient(155deg, #fbe8be 0%, #d89b55 100%)', knot: '#c28645' },
  { bg: 'linear-gradient(155deg, #f3c4bc 0%, #c86d68 100%)', knot: '#ad5753' },
  { bg: 'linear-gradient(155deg, #f8e2ce 0%, #d29674 100%)', knot: '#b77d5c' },
  { bg: 'linear-gradient(155deg, #e7c8a1 0%, #b57c4b 100%)', knot: '#99643a' },
  { bg: 'linear-gradient(155deg, #f6d3c1 0%, #c97d72 100%)', knot: '#aa6359' },
];

function goToStartScreen() {
  switchScreen('intro');
}

function showTask(step) {
  state.currentTask = step;
  dom.taskCounter.textContent = `Task ${step} of 3`;
  dom.taskProgressTrack.setAttribute('aria-valuenow', String(step));
  dom.taskProgressFill.style.width = `${(step / 3) * 100}%`;

  const panels = [
    [1, dom.taskCandles],
    [2, dom.taskBalloons],
    [3, dom.taskGift],
  ];
  for (const [num, el] of panels) {
    el.hidden = num !== step;
    el.classList.toggle('is-current', num === step);
  }
}

function renderBalloons() {
  dom.balloonsField.textContent = '';
  dom.complimentsList.textContent = '';
  state.poppedBalloons.clear();
  dom.complimentText.textContent = 'Tap a balloon to reveal what’s inside ✨';
  dom.btnNextFromBalloons.hidden = true;

  const total = state.compliments.length;
  dom.balloonsStatus.textContent = `0 of ${total} balloons popped`;

  state.compliments.forEach((compliment, idx) => {
    const palette = BALLOON_PALETTES[idx % BALLOON_PALETTES.length];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'balloon-btn';
    btn.dataset.balloon = String(idx);
    btn.setAttribute('aria-label', `Pop balloon ${idx + 1} for a compliment`);
    btn.style.setProperty('--balloon-bg', palette.bg);
    btn.style.setProperty('--balloon-knot', palette.knot);

    const orb = document.createElement('span');
    orb.className = 'balloon-orb';
    orb.setAttribute('aria-hidden', 'true');

    const knot = document.createElement('span');
    knot.className = 'balloon-knot';
    knot.setAttribute('aria-hidden', 'true');

    const str = document.createElement('span');
    str.className = 'balloon-string';
    str.setAttribute('aria-hidden', 'true');

    btn.appendChild(orb);
    btn.appendChild(knot);
    btn.appendChild(str);

    btn.addEventListener('click', () => {
      if (state.poppedBalloons.has(idx)) return;
      state.poppedBalloons.add(idx);
      btn.classList.add('is-popped');
      btn.disabled = true;

      dom.complimentText.textContent = compliment;
      const li = document.createElement('li');
      li.textContent = compliment;
      dom.complimentsList.appendChild(li);

      const popped = state.poppedBalloons.size;
      if (popped >= total) {
        dom.balloonsStatus.textContent = 'Every compliment is yours — you deserve them all! ✨';
        dom.btnNextFromBalloons.hidden = false;
      } else {
        dom.balloonsStatus.textContent = `${popped} of ${total} balloons popped`;
      }
    });

    dom.balloonsField.appendChild(btn);
  });
}

function setupHomeAndTasks() {
  dom.btnBeginTasks.addEventListener('click', () => {
    switchScreen('tasks');
    showTask(1);
  });

  dom.btnHomeSkip.addEventListener('click', goToStartScreen);
  dom.btnSkipTasks.addEventListener('click', goToStartScreen);

  // Task 1: Blow out candles
  const totalCandles = dom.candleButtons.length;
  dom.candleButtons.forEach((btn, idx) => {
    btn.addEventListener('click', () => {
      if (state.blownCandles.has(idx)) return;
      state.blownCandles.add(idx);
      btn.classList.add('is-out');
      btn.setAttribute('aria-pressed', 'true');
      btn.disabled = true;

      const blown = state.blownCandles.size;
      if (blown >= totalCandles) {
        const displayName = isPlaceholder(state.birthdayName) ? 'Kanimozhi' : state.birthdayName;
        dom.candlesStatus.textContent = `All candles out — make a beautiful wish, ${displayName}! ✨`;
        dom.btnNextFromCandles.hidden = false;
      } else {
        dom.candlesStatus.textContent = `${blown} of ${totalCandles} candles blown out`;
      }
    });
  });

  dom.btnNextFromCandles.addEventListener('click', () => showTask(2));

  // Task 2: Balloons rendered after manifest loads (and initialized immediately with defaults)
  renderBalloons();
  dom.btnNextFromBalloons.addEventListener('click', () => showTask(3));

  // Task 3: Open gift box
  dom.btnGiftBox.addEventListener('click', () => {
    if (state.giftOpened) return;
    state.giftOpened = true;
    dom.btnGiftBox.classList.add('is-open');
    dom.btnGiftBox.setAttribute('aria-expanded', 'true');
    dom.btnGiftBox.disabled = true;
    dom.giftRevealCard.hidden = false;
    dom.giftSubtitle.textContent = 'Surprise unlocked! Your friends have something special to say.';
    dom.giftStatus.textContent = 'Your birthday film is ready!';
    dom.btnFinishTasks.hidden = false;
  });

  dom.btnFinishTasks.addEventListener('click', goToStartScreen);
}

setupHomeAndTasks();

// ============================================================================
// UI Controls
// ============================================================================

dom.btnStart.addEventListener('click', beginPlayback);

dom.btnReplay.addEventListener('click', beginPlayback);

dom.btnContinue.addEventListener('click', () => {
  state.isAutoplayBlocked = false;
  dom.autoplayOverlay.hidden = true;
  state.isPausedByUser = false;
  startBgMusic();
  attemptPlay(state.loadToken);
});

dom.btnRetry.addEventListener('click', () => {
  loadWish(state.currentIndex, { animateSender: false, isRetry: true });
});

dom.btnSkip.addEventListener('click', () => {
  const wish = state.playlist[state.currentIndex];
  const reason =
    (state.currentErrorInfo && state.currentErrorInfo.reason) || 'Skipped after playback error';
  recordMissedWish(wish, reason);
  advanceAfterCurrent();
});

dom.btnPrev.addEventListener('click', () => {
  state.returnToFinaleAfterSingle = false;
  if (state.currentIndex > 0) {
    loadWish(state.currentIndex - 1, { animateSender: true });
  }
});

dom.btnNext.addEventListener('click', () => {
  // If user clicks Next while on an error card, treat as skipping that broken wish
  if (state.isErrorVisible) {
    const wish = state.playlist[state.currentIndex];
    const reason =
      (state.currentErrorInfo && state.currentErrorInfo.reason) || 'Skipped after playback error';
    recordMissedWish(wish, reason);
  }
  advanceAfterCurrent();
});

dom.btnToggle.addEventListener('click', () => {
  if (state.isErrorVisible || state.phase !== 'player') return;

  if (dom.video.paused) {
    state.isPausedByUser = false;
    startBgMusic();
    attemptPlay(state.loadToken);
  } else {
    state.isPausedByUser = true;
    clearTimers();
    dom.bufferingIndicator.hidden = true;
    dom.video.pause();
    pauseBgMusic();
    dom.playbackStatus.textContent = 'Paused';
    updateToggleButton();
  }
});

dom.btnMute.addEventListener('click', () => {
  dom.video.muted = !dom.video.muted;
  if (dom.bgMusic) {
    dom.bgMusic.muted = dom.video.muted;
  }
  dom.iconVolumeOn.hidden = dom.video.muted;
  dom.iconVolumeOff.hidden = !dom.video.muted;
  dom.btnMute.setAttribute('aria-pressed', String(dom.video.muted));
  dom.btnMute.setAttribute('aria-label', dom.video.muted ? 'Unmute audio' : 'Mute audio');
});

dom.btnFullscreen.addEventListener('click', async () => {
  try {
    if (!document.fullscreenElement) {
      if (dom.stageFrame.requestFullscreen) {
        await dom.stageFrame.requestFullscreen();
      } else if (dom.video.webkitEnterFullscreen) {
        dom.video.webkitEnterFullscreen();
      }
    } else if (document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch {
    // Fullscreen can be declined by some browsers silently
  }
});

document.addEventListener('fullscreenchange', () => {
  const isFs = Boolean(document.fullscreenElement);
  dom.iconFsEnter.hidden = isFs;
  dom.iconFsExit.hidden = !isFs;
  dom.btnFullscreen.setAttribute('aria-label', isFs ? 'Exit fullscreen' : 'Enter fullscreen');
});

document.addEventListener('keydown', (event) => {
  if (state.phase !== 'player') return;
  const tag = event.target && event.target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (event.code === 'Space' && !event.target.closest('button')) {
    event.preventDefault();
    dom.btnToggle.click();
  } else if (event.code === 'ArrowLeft' && !dom.btnPrev.disabled) {
    event.preventDefault();
    dom.btnPrev.click();
  } else if (event.code === 'ArrowRight' && !dom.btnNext.disabled) {
    event.preventDefault();
    dom.btnNext.click();
  }
});

// ============================================================================
// Ambient Canvas Animation (warm bokeh in intro, lanterns & petals in finale)
// ============================================================================

const ctx = dom.canvas.getContext('2d');
const prefersReducedMotion =
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let particles = [];
let bursts = [];
let width = 0;
let height = 0;

function resizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = window.innerWidth;
  height = window.innerHeight;
  dom.canvas.width = Math.floor(width * dpr);
  dom.canvas.height = Math.floor(height * dpr);
  dom.canvas.style.width = `${width}px`;
  dom.canvas.style.height = `${height}px`;
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function initParticles() {
  particles = [];
  const count = Math.min(48, Math.max(22, Math.floor(window.innerWidth / 32)));
  for (let i = 0; i < count; i++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.4 + Math.random() * 4.2,
      vy: 0.14 + Math.random() * 0.42,
      vx: (Math.random() - 0.5) * 0.25,
      alpha: 0.15 + Math.random() * 0.45,
      hue: Math.random() > 0.35 ? '233, 196, 127' : '224, 152, 138',
      phase: Math.random() * Math.PI * 2,
    });
  }
}

function spawnFinaleBurst() {
  if (prefersReducedMotion) return;
  bursts = [];
  const colors = ['#f8e5b9', '#e9c47f', '#e59a8c', '#fff4d6', '#d8a27c'];
  for (let i = 0; i < 90; i++) {
    bursts.push({
      x: Math.random() * width,
      y: height + Math.random() * height * 0.4,
      w: 5 + Math.random() * 6,
      h: 3 + Math.random() * 4,
      vy: -(0.7 + Math.random() * 1.4),
      vx: (Math.random() - 0.5) * 0.9,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.05,
      color: colors[i % colors.length],
      alpha: 0.45 + Math.random() * 0.45,
    });
  }
}

function renderAmbient() {
  if (!ctx) return;
  ctx.clearRect(0, 0, width, height);

  for (const p of particles) {
    if (!prefersReducedMotion) {
      p.y -= p.vy * (state.canvasMode === 'finale' ? 1.45 : 1);
      p.x += p.vx + Math.sin(p.phase) * 0.12;
      p.phase += 0.012;
      if (p.y < -12) {
        p.y = height + 12;
        p.x = Math.random() * width;
      }
      if (p.x < -12) p.x = width + 12;
      if (p.x > width + 12) p.x = -12;
    }

    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 2.2);
    grad.addColorStop(0, `rgba(${p.hue}, ${p.alpha})`);
    grad.addColorStop(1, `rgba(${p.hue}, 0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  if (state.canvasMode === 'finale' && bursts.length > 0) {
    for (const b of bursts) {
      if (!prefersReducedMotion) {
        b.y += b.vy;
        b.x += b.vx + Math.sin(b.rot) * 0.35;
        b.rot += b.vrot;
        if (b.y < -30) {
          b.y = height + 20 + Math.random() * 60;
          b.x = Math.random() * width;
        }
      }
      ctx.save();
      ctx.translate(b.x, b.y);
      ctx.rotate(b.rot);
      ctx.globalAlpha = b.alpha;
      ctx.fillStyle = b.color;
      ctx.fillRect(-b.w / 2, -b.h / 2, b.w, b.h);
      ctx.restore();
    }
  }

  if (!prefersReducedMotion) {
    requestAnimationFrame(renderAmbient);
  }
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
initParticles();
renderAmbient();

// ============================================================================
// Load Central Manifest
// ============================================================================

async function loadManifest() {
  try {
    const response = await fetch(MANIFEST_URL, { cache: 'no-store' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    state.birthdayName = String(data.birthdayName || '').trim();
    state.birthdayPhoto =
      String(data.birthdayPhoto || '').trim() || 'assets/kanimozhi.jpg';
    state.backgroundMusic = String(data.backgroundMusic || '').trim();
    const parsedBgVol = Number(data.backgroundMusicVolume);
    state.backgroundMusicVolume =
      Number.isFinite(parsedBgVol) && parsedBgVol >= 0 && parsedBgVol <= 1
        ? parsedBgVol
        : 0.06;
    if (dom.bgMusic) {
      if (state.backgroundMusic) {
        dom.bgMusic.src = encodeVideoPath(state.backgroundMusic);
        dom.bgMusic.loop = true;
        dom.bgMusic.volume = state.backgroundMusicVolume;
      } else {
        dom.bgMusic.removeAttribute('src');
      }
    }
    state.homeMessage =
      String(data.homeMessage || '').trim() ||
      'Today is all about celebrating your smile, your warmth, and every little moment you make brighter. Before your friends’ wishes begin, we made three tiny surprises just for you.';
    if (Array.isArray(data.compliments) && data.compliments.length > 0) {
      const validCompliments = data.compliments
        .map((c) => String(c || '').trim())
        .filter(Boolean);
      if (validCompliments.length > 0) {
        state.compliments = validCompliments;
        renderBalloons();
      }
    }
    state.subtitle =
      String(data.subtitle || '').trim() ||
      'A birthday film made with love for you.';
    state.closingMessage = String(data.closingMessage || '').trim();

    const rawWishes = Array.isArray(data.wishes) ? data.wishes : [];
    state.playlist = rawWishes
      .filter((w) => w && typeof w === 'object' && w.file)
      .map((w, idx) => ({
        order: Number.isFinite(Number(w.order)) ? Number(w.order) : idx + 1,
        name: String(w.name || 'Friend').trim() || 'Friend',
        file: String(w.file).trim(),
      }))
      .sort((a, b) => a.order - b.order);

    const displayName = isPlaceholder(state.birthdayName)
      ? 'Kanimozhi'
      : state.birthdayName;

    document.title = `Happy Birthday ${displayName}`;
    dom.homeTitle.textContent = `Happy Birthday ${displayName}`;
    dom.homePhoto.src = encodeVideoPath(state.birthdayPhoto);
    dom.homePhoto.alt = `Portrait of ${displayName} smiling`;
    dom.homeMessage.textContent = state.homeMessage;
    if (dom.giftRevealEyebrow) {
      dom.giftRevealEyebrow.textContent = `For You, ${displayName}`;
    }
    dom.introName.textContent = displayName;
    dom.headerTitle.textContent = `For ${displayName}`;
    dom.introSubtitle.textContent = state.subtitle;

    if (state.playlist.length > 0) {
      const countLabel =
        state.playlist.length === 1
          ? '1 wish'
          : `${state.playlist.length} wishes`;
      dom.introMeta.textContent = countLabel;
      dom.introMeta.hidden = false;
      dom.btnStart.disabled = false;
      dom.introNote.hidden = true;
      renderProgressMarkers();
    } else {
      dom.introMeta.hidden = true;
      dom.btnStart.disabled = true;
      dom.introNote.textContent =
        'No wishes are in manifest.json yet. Add videos to the /videos folder and refresh the page.';
      dom.introNote.hidden = false;
    }
  } catch (err) {
    dom.introName.textContent = 'Birthday Wishes';
    dom.btnStart.disabled = true;
    dom.introNote.textContent =
      `Could not load manifest.json (${err.message}). Make sure you are viewing this site through a local server (for example: npm run serve).`;
    dom.introNote.hidden = false;
  }
}

loadManifest();
