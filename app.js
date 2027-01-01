// CafeLuck frontend: cards + MapLibre map, kept in sync with search/filter.
// Plain HTML/JS on purpose. @mapcn/map (the component Alien pointed at) is
// React + shadcn, so this uses MapLibre GL JS directly — the same engine
// and the same free CARTO basemap mapcn uses, no API key.

export const LUCKNOW = { lng: 80.9462, lat: 26.8467, zoom: 11 };
export const MAP_STYLE_URL = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

export function hasCoords(place) {
  return Number.isFinite(Number(place?.latitude)) &&
    Number.isFinite(Number(place?.longitude)) &&
    place.latitude !== null && place.longitude !== null;
}

export function placesWithCoords(places) {
  return places.filter(hasCoords);
}

export function categoryCounts(places) {
  const counts = new Map();
  for (const place of places) {
    const category = place.category || 'Food';
    counts.set(category, (counts.get(category) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

export function filterPlaces(places, { search = '', category = 'All' } = {}) {
  const needle = search.trim().toLowerCase();
  return places.filter((place) => {
    if (category !== 'All' && (place.category || 'Food') !== category) return false;
    if (!needle) return true;
    const haystack = [place.name, place.note, place.category, place.address]
      .filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(needle);
  });
}

export const LUXURY_CATEGORY = 'Luxury Cafes';
export const PRESET_CATEGORIES = ['Food', LUXURY_CATEGORY];

export function isLuxury(place) {
  return (place?.category || '').trim().toLowerCase() === LUXURY_CATEGORY.toLowerCase();
}

/** Main grid list: Luxury Cafes have their own section, so in the All
 *  view they are not duplicated below. Explicitly filtering the
 *  Luxury Cafes chip shows them in the grid (section hides then).
 *  Map/tour/search still include them via filterPlaces. */
export function mainGridPlaces(places, { search = '', category = 'All' } = {}) {
  const filtered = filterPlaces(places, { search, category });
  return category === 'All' ? filtered.filter((place) => !isLuxury(place)) : filtered;
}

/** Great-circle distance in km between {lat,lng} points. */
export function haversineKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h));
}

export function placePoint(place) {
  return { lat: Number(place.latitude), lng: Number(place.longitude) };
}

/**
 * Nearest not-yet-visited place with coordinates, from a {lat,lng} origin.
 * The engine of the tour: repeated calls chain a nearest-neighbour route.
 */
export function nearestUnvisited(places, origin, visitedIds = new Set(), excludeId = null) {
  let best = null;
  let bestKm = Infinity;
  for (const place of placesWithCoords(places)) {
    if (visitedIds.has(place.id) || place.id === excludeId) continue;
    const km = haversineKm(origin, placePoint(place));
    if (km < bestKm) { best = place; bestKm = km; }
  }
  return best ? { place: best, km: bestKm } : null;
}

/** Sort a copy of places. 'closest' puts coordinate-less places last. */
export function sortPlaces(places, sort = 'newest', origin = LUCKNOW) {
  const list = [...places];
  if (sort === 'name') {
    list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  } else if (sort === 'category') {
    list.sort((a, b) =>
      (a.category || 'Food').localeCompare(b.category || 'Food') ||
      (a.name || '').localeCompare(b.name || ''));
  } else if (sort === 'closest') {
    const km = (place) => (hasCoords(place) ? haversineKm(origin, placePoint(place)) : Infinity);
    list.sort((a, b) => km(a) - km(b));
  } else {
    list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  return list;
}

/**
 * Diff-only edit payload: only fields the person actually changed are
 * sent, so the server knows what is a manual edit (which must win over
 * anything re-fetched from a changed Maps link) and what may be filled
 * in by the re-fetch. Returns null when nothing changed.
 */
export function buildEditPayload(place, values, upload = null) {
  const payload = { id: place.id };
  for (const field of ['name', 'category', 'note', 'address', 'maps_url']) {
    const next = String(values[field] ?? '').trim();
    const current = String(place[field] ?? '').trim();
    if (next !== current) payload[field] = next;
  }
  const imageUrl = String(values.image_url ?? '').trim();
  if (imageUrl && imageUrl !== place.image_url) payload.image_url = imageUrl;
  if (upload) payload.image_upload = upload;
  if (values.website) payload.website = values.website;
  return Object.keys(payload).length > 1 ? payload : null;
}

/** Map visibility preference: shown unless explicitly hidden ('0'). */
export function mapVisibleFromStorage(value) {
  return value !== '0';
}



/**
 * Cafe playlist: real royalty-free tracks by Kevin MacLeod
 * (incompetech.com), CC BY 4.0 — credits in the footer and README.
 * Files live in assets/music/ and are served at /assets/music/<name>
 * via api/music.js (base64 route, same as the header images).
 * Autoplay: attempted on load; browsers block sound until the user
 * interacts, so if blocked we arm first-interaction listeners and
 * fade in then. An explicit pause/mute is persisted and respected
 * on later visits until play is pressed again.
 */
export const CAFE_TRACKS = [
  { title: 'Casa Bossa Nova', artist: 'Kevin MacLeod', file: 'casa-bossa-nova.mp3' },
  { title: 'Backbay Lounge', artist: 'Kevin MacLeod', file: 'backbay-lounge.mp3' },
  { title: 'Bossa Antigua', artist: 'Kevin MacLeod', file: 'bossa-antigua.mp3' },
  { title: 'Lobby Time', artist: 'Kevin MacLeod', file: 'lobby-time.mp3' },
  { title: 'Local Forecast - Elevator', artist: 'Kevin MacLeod', file: 'local-forecast-elevator.mp3' },
  { title: 'Airport Lounge', artist: 'Kevin MacLeod', file: 'airport-lounge.mp3' },
  { title: 'George Street Shuffle', artist: 'Kevin MacLeod', file: 'george-street-shuffle.mp3' },
  { title: 'Cool Vibes', artist: 'Kevin MacLeod', file: 'cool-vibes.mp3' },
  { title: 'Jaunty Gumption', artist: 'Kevin MacLeod', file: 'jaunty-gumption.mp3' },
  { title: 'Night on the Docks - Sax', artist: 'Kevin MacLeod', file: 'night-on-the-docks-sax.mp3' },
  { title: 'I Knew a Guy', artist: 'Kevin MacLeod', file: 'i-knew-a-guy.mp3' },
  { title: 'Wallpaper', artist: 'Kevin MacLeod', file: 'wallpaper.mp3' },
  { title: 'Marty Gots a Plan', artist: 'Kevin MacLeod', file: 'marty-gots-a-plan.mp3' },
];

export function clampVolume(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.55;
  return Math.min(1, Math.max(0, n));
}

/** Sound preference: on unless the user explicitly paused ('off'). */
export function soundPrefFromStorage(value) {
  return value !== 'off';
}

/** Seek target seconds from a 0..1 progress ratio. */
export function seekTimeFromRatio(ratio, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const r = Math.min(1, Math.max(0, Number(ratio) || 0));
  return r * duration;
}

export function formatTrackTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Playlist index after moving `delta` tracks, wrapping around. */
export function nextTrackIndex(current, delta, total = CAFE_TRACKS.length) {
  if (!total) return 0;
  return (((current + delta) % total) + total) % total;
}

/** Media Session metadata so OS/browser media controls (visible while
 *  in other tabs/apps) show the cafe track. Pure for tests. */
export function mediaSessionMetadata(track, origin = '') {
  return {
    title: track.title,
    artist: track.artist,
    album: 'CafeLuck — Virtual Cafe',
    artwork: [{
      src: `${origin}/assets/hero-video-poster.webp`,
      sizes: '1920x823',
      type: 'image/webp',
    }],
  };
}

function initCafePlayer() {
  const player = document.getElementById('cafe-player');
  if (!player) return;
  const toggle = document.getElementById('player-toggle');
  const prev = document.getElementById('player-prev');
  const next = document.getElementById('player-next');
  const iconPlay = document.getElementById('player-icon-play');
  const iconPause = document.getElementById('player-icon-pause');
  const label = document.getElementById('player-label');
  const status = document.getElementById('player-status');
  const volume = document.getElementById('player-volume');
  const progressBar = document.getElementById('player-progress-bar');
  const hint = document.getElementById('sound-hint');

  const audio = new Audio();
  audio.preload = 'none';
  let index = 0;
  let started = false;
  let waiting = false; // autoplay blocked, armed for first interaction
  let fadeTimer = null;
  const targetVolume = () => clampVolume(volume.value / 100) * 0.8;
  audio.volume = 0;

  const soundOn = () => {
    try { return soundPrefFromStorage(localStorage.getItem('lucknow-pov-sound')); }
    catch { return true; }
  };
  const setSoundPref = (on) => {
    try { localStorage.setItem('lucknow-pov-sound', on ? 'on' : 'off'); } catch { /* private mode */ }
  };

  function fadeTo(target, ms = 1600) {
    clearInterval(fadeTimer);
    const from = audio.volume;
    const start = performance.now();
    fadeTimer = setInterval(() => {
      const t = Math.min(1, (performance.now() - start) / ms);
      audio.volume = from + (target - from) * t;
      if (t >= 1) clearInterval(fadeTimer);
    }, 50);
  }

  function load(i) {
    index = nextTrackIndex(i, 0);
    const track = CAFE_TRACKS[index];
    audio.src = `/assets/music/${track.file}`;
    label.textContent = track.title;
    progressBar.style.width = '0%';
    if ('mediaSession' in navigator && typeof MediaMetadata !== 'undefined') {
      try {
        navigator.mediaSession.metadata = new MediaMetadata(
          mediaSessionMetadata(track, window.location.origin));
      } catch { /* media controls still work without metadata */ }
    }
  }

  function reflect() {
    const playing = !audio.paused && !audio.ended;
    player.classList.toggle('playing', playing);
    player.classList.toggle('waiting', waiting && !playing);
    iconPlay.classList.toggle('hidden', playing);
    iconPause.classList.toggle('hidden', !playing);
    toggle.setAttribute('aria-label', playing ? 'Pause cafe music' : 'Play cafe music');
    toggle.setAttribute('aria-pressed', String(playing));
    if (hint) hint.classList.toggle('hidden', !(waiting && !playing));
    status.textContent = playing
      ? `${CAFE_TRACKS[index].artist} · CC BY 4.0`
      : waiting
        ? 'tap anywhere for cafe sound'
        : started ? 'paused · tap play' : 'cafe playlist · tap play';
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
      } catch { /* unsupported */ }
    }
  }

  function startAmbienceIfOn() {
    // Ambience defaults on for the cafe feel; its toggle persists off.
    let ambOn = true;
    try { ambOn = soundPrefFromStorage(localStorage.getItem('lucknow-pov-ambience')); } catch { /* private mode */ }
    if (!ambOn) return;
    ambience.on = true;
    const mood = MOODS.find((m) => m.id === document.documentElement.dataset.mood) || MOODS[0];
    setAmbience(mood);
  }

  async function tryPlay({ fade = true } = {}) {
    if (!started) { started = true; load(index); }
    audio.volume = fade ? 0 : targetVolume();
    try {
      await audio.play();
      waiting = false;
      disarm();
      if (fade) fadeTo(targetVolume());
      startAmbienceIfOn();
      reflect();
      return true;
    } catch {
      return false; // blocked by autoplay policy
    }
  }

  const armEvents = ['pointerdown', 'keydown', 'touchstart', 'wheel'];
  function onFirstInteraction() { tryPlay(); }
  function arm() {
    if (waiting) return;
    waiting = true;
    armEvents.forEach((e) => window.addEventListener(e, onFirstInteraction, { passive: true }));
    reflect();
  }
  function disarm() {
    armEvents.forEach((e) => window.removeEventListener(e, onFirstInteraction));
  }

  async function playExplicit() {
    setSoundPref(true);
    waiting = false; disarm();
    await tryPlay({ fade: audio.volume === 0 });
    reflect();
  }
  function pauseExplicit() {
    setSoundPref(false); // explicit pause: no autoplay next visits
    waiting = false; disarm();
    fadeTo(0, 400);
    setTimeout(() => { audio.pause(); reflect(); }, 420);
    reflect();
  }
  const stepTrack = (delta) => {
    setSoundPref(true);
    load(nextTrackIndex(index, delta));
    tryPlay({ fade: false });
  };
  toggle.addEventListener('click', () => (audio.paused ? playExplicit() : pauseExplicit()));
  prev.addEventListener('click', () => stepTrack(-1));
  next.addEventListener('click', () => stepTrack(1));
  // OS/browser media controls while visiting other tabs/apps.
  if ('mediaSession' in navigator) {
    const handlers = {
      play: playExplicit,
      pause: pauseExplicit,
      stop: pauseExplicit,
      previoustrack: () => stepTrack(-1),
      nexttrack: () => stepTrack(1),
      seekbackward: (d) => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); },
      seekforward: (d) => {
        if (audio.duration) audio.currentTime = Math.min(audio.duration, audio.currentTime + (d.seekOffset || 10));
      },
      seekto: (d) => {
        if (Number.isFinite(d.seekTime)) {
          if (d.fastSeek && audio.fastSeek) audio.fastSeek(d.seekTime);
          else audio.currentTime = d.seekTime;
        }
      },
    };
    for (const [action, handler] of Object.entries(handlers)) {
      try { navigator.mediaSession.setActionHandler(action, handler); }
      catch { /* action unsupported in this browser */ }
    }
  }
  audio.addEventListener('ended', () => { load(nextTrackIndex(index, 1)); tryPlay({ fade: false }); });
  audio.addEventListener('play', reflect);
  audio.addEventListener('pause', reflect);
  const progress = document.getElementById('player-progress');
  const timeLabel = document.getElementById('player-time');
  let seeking = false;
  function reflectProgress() {
    const ratio = audio.duration ? audio.currentTime / audio.duration : 0;
    progressBar.style.width = `${Math.round(ratio * 100)}%`;
    if (progress) {
      progress.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
      progress.setAttribute('aria-valuetext',
        `${formatTrackTime(audio.currentTime)} of ${formatTrackTime(audio.duration)}`);
    }
    if (timeLabel) {
      timeLabel.textContent =
        `${formatTrackTime(audio.currentTime)} / ${formatTrackTime(audio.duration)}`;
    }
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState
        && Number.isFinite(audio.duration) && audio.duration > 0) {
      try {
        navigator.mediaSession.setPositionState({
          duration: audio.duration,
          playbackRate: audio.playbackRate || 1,
          position: Math.min(audio.currentTime, audio.duration),
        });
      } catch { /* unsupported */ }
    }
  }
  function seekToRatio(ratio) {
    if (!audio.duration) return;
    audio.currentTime = seekTimeFromRatio(ratio, audio.duration);
    reflectProgress();
  }
  if (progress) {
    const ratioFromEvent = (e) => {
      const r = progress.getBoundingClientRect();
      return (e.clientX - r.left) / r.width;
    };
    progress.addEventListener('pointerdown', (e) => {
      seeking = true;
      progress.setPointerCapture?.(e.pointerId);
      seekToRatio(ratioFromEvent(e));
      e.preventDefault();
    });
    progress.addEventListener('pointermove', (e) => {
      if (seeking) seekToRatio(ratioFromEvent(e));
    });
    const endSeek = () => { seeking = false; };
    progress.addEventListener('pointerup', endSeek);
    progress.addEventListener('pointercancel', endSeek);
    progress.addEventListener('keydown', (e) => {
      if (!audio.duration) return;
      const step = e.shiftKey ? 30 : 5;
      if (e.key === 'ArrowRight') { audio.currentTime = Math.min(audio.duration, audio.currentTime + step); }
      else if (e.key === 'ArrowLeft') { audio.currentTime = Math.max(0, audio.currentTime - step); }
      else if (e.key === 'Home') { audio.currentTime = 0; }
      else if (e.key === 'End') { audio.currentTime = audio.duration; }
      else return;
      e.preventDefault();
      reflectProgress();
    });
  }
  audio.addEventListener('timeupdate', reflectProgress);
  audio.addEventListener('loadedmetadata', reflectProgress);
  audio.addEventListener('durationchange', reflectProgress);
  volume.addEventListener('input', () => {
    clearInterval(fadeTimer);
    audio.volume = targetVolume();
    try { localStorage.setItem('lucknow-pov-volume', volume.value); } catch { /* private mode */ }
  });
  try {
    const savedVol = localStorage.getItem('lucknow-pov-volume');
    if (savedVol !== null) volume.value = savedVol;
  } catch { /* private mode */ }

  // Background playback: music keeps playing when the tab is hidden
  // or the user visits another website in another tab/window. Only
  // header videos pause when hidden (battery), never the audio.

  // Playlist selection: list button opens track list above player;
  // tap a track to play it, current track highlighted.
  const listBtn = document.getElementById('player-list');
  const listPanel = document.getElementById('playlist-panel');
  function reflectPlaylist() {
    if (!listPanel) return;
    listPanel.querySelectorAll('[data-track]').forEach((el) => {
      const active = Number(el.dataset.track) === index;
      el.classList.toggle('active', active);
      el.setAttribute('aria-current', active ? 'true' : 'false');
    });
  }
  if (listBtn && listPanel) {
    listPanel.innerHTML = CAFE_TRACKS.map((t, i) =>
      `<button type="button" class="playlist-item" data-track="${i}" aria-current="false">` +
      `<i class="ph ph-music-note" aria-hidden="true"></i><span>${t.title}</span>` +
      `<span class="playlist-artist">${t.artist}</span></button>`).join('');
    const setOpen = (open) => {
      listPanel.classList.toggle('hidden', !open);
      listBtn.setAttribute('aria-expanded', String(open));
      if (open) reflectPlaylist();
    };
    listBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(listPanel.classList.contains('hidden'));
    });
    listPanel.addEventListener('click', (e) => {
      const item = e.target.closest('[data-track]');
      if (!item) return;
      setSoundPref(true);
      load(Number(item.dataset.track));
      started = true;
      tryPlay({ fade: false });
      reflectPlaylist();
      setOpen(false);
    });
    document.addEventListener('click', (e) => {
      if (!listPanel.classList.contains('hidden')
          && !listPanel.contains(e.target) && e.target !== listBtn) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') setOpen(false);
    });
  }
  const _load = load;
  load = (i) => { _load(i); reflectPlaylist(); };

  // Shrink: collapse the translucent pill into a round button docked
  // bottom-right; tap it to expand back. State persists.
  const shrink = document.getElementById('player-shrink');
  if (shrink) {
    const applyShrunk = (shrunk) => {
      player.classList.toggle('shrunk', shrunk);
      shrink.setAttribute('aria-expanded', String(!shrunk));
      shrink.setAttribute('aria-label', shrunk ? 'Expand player' : 'Shrink player');
      try { localStorage.setItem('lucknow-pov-player-shrunk', shrunk ? '1' : '0'); } catch { /* private mode */ }
    };
    let savedShrunk = false;
    try { savedShrunk = localStorage.getItem('lucknow-pov-player-shrunk') === '1'; } catch { /* private mode */ }
    applyShrunk(savedShrunk);
    shrink.addEventListener('click', () => applyShrunk(!player.classList.contains('shrunk')));
  }

  load(index);
  reflect();
  // Best-effort autoplay on load; if the browser blocks sound,
  // the first interaction anywhere fades the cafe in.
  if (soundOn()) {
    tryPlay().then((ok) => { if (!ok && soundOn()) arm(); });
  }
}

/** Header moods: each swaps the header scene + whole-site theme.
 *  Every mood header is an animated 8s silent loop (cat + coffee steam
 *  in all scenes; water sparkle/movement and plants/leaves in wind
 *  where present). `hero` is the poster / reduced-motion still. */
export const MOODS = [
  { id: 'indian', label: 'Indian', video: '/assets/cafe-header.mp4', hero: '/assets/hero-video-poster.webp', heroSm: '/assets/hero-video-poster-960.webp', ambience: 'cafe-murmur.mp3' },
  { id: 'italian', label: 'Lakeside', video: '/assets/lakeside-header.mp4', hero: '/assets/hero-lakeside.webp', heroSm: '/assets/hero-lakeside-960.webp', ambience: 'lakeside-terrace.mp3' },
  { id: 'parisian', label: 'Parisian', video: '/assets/parisian-header.mp4', hero: '/assets/hero-parisian.webp', heroSm: '/assets/hero-parisian-960.webp', ambience: 'cafe-murmur.mp3' },
  { id: 'emerald', label: 'Emerald', video: '/assets/emerald-header.mp4', hero: '/assets/hero-emerald.webp', heroSm: '/assets/hero-emerald-960.webp', ambience: 'emerald-evening.mp3' },
  { id: 'japanese', label: 'Japanese', video: '/assets/japanese-header.mp4', hero: '/assets/hero-japanese.webp', heroSm: '/assets/hero-japanese-960.webp', ambience: 'cafe-murmur.mp3' },
];

export function nextMood(currentId) {
  const i = MOODS.findIndex((m) => m.id === currentId);
  return MOODS[(i + 1) % MOODS.length];
}

function initMoodToggle() {
  const button = document.getElementById('mood-toggle');
  const label = document.getElementById('mood-label');
  const hero = document.getElementById('hero-bg-img');
  const backdrop = document.getElementById('hero-backdrop-img');
  const video = document.getElementById('hero-video');
  if (!button || !hero) return;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Animated header: only the active mood's loop downloads (lazy), it
  // crossfades in over the poster still, and pauses off-screen/hidden.
  let sceneVisible = true;
  let currentVideo = null;
  let swapToken = 0;
  function syncVideo() {
    if (!video || reduced) return;
    if (sceneVisible && !document.hidden && currentVideo) video.play().catch(() => {});
    else video.pause();
  }
  if (video && !reduced) {
    const sceneEl = document.getElementById('cafe-scene');
    if (sceneEl && 'IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        sceneVisible = entries[0].isIntersecting;
        syncVideo();
      }, { threshold: 0.05 }).observe(sceneEl);
    }
    document.addEventListener('visibilitychange', syncVideo);
  }

  function apply(mood) {
    document.documentElement.dataset.mood = mood.id;
    label.textContent = mood.label;
    button.setAttribute('aria-label', `Header mood: ${mood.label}. Change mood`);
    button.title = `Mood: ${mood.label} — tap to change`;
    hero.style.opacity = '0';
    const swap = () => {
      hero.src = mood.hero;
      if (backdrop) backdrop.src = mood.heroSm;
      hero.srcset = `${mood.heroSm} 960w, ${mood.hero} 1920w`;
      hero.style.opacity = '1';
    };
    if (reduced) swap(); else setTimeout(swap, 180);
    if (video) {
      video.poster = mood.hero;
      if (reduced) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        currentVideo = null;
      } else if (currentVideo !== mood.video) {
        currentVideo = mood.video;
        const token = ++swapToken;
        video.style.opacity = '0';
        video.src = mood.video;
        video.load();
        video.addEventListener('canplay', function onCanPlay() {
          video.removeEventListener('canplay', onCanPlay);
          if (token !== swapToken) return;
          video.style.opacity = '1';
          syncVideo();
        });
      } else {
        video.style.opacity = '1';
        syncVideo();
      }
    }
    try { localStorage.setItem('lucknow-pov-mood', mood.id); } catch { /* private mode */ }
    if (ambience.on) setAmbience(mood);
  }

  const saved = document.documentElement.dataset.mood || 'indian';
  apply(MOODS.find((m) => m.id === saved) || MOODS[0]);
  button.addEventListener('click', () => apply(nextMood(document.documentElement.dataset.mood)));
  const scene = document.getElementById('cafe-scene');
  if (scene && !reduced && window.matchMedia('(pointer: fine)').matches) {
    scene.addEventListener('mousemove', (e) => {
      const r = scene.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width - 0.5) * -14;
      const y = ((e.clientY - r.top) / r.height - 0.5) * -8;
      scene.style.setProperty('--px', `${x.toFixed(1)}px`);
      scene.style.setProperty('--py', `${y.toFixed(1)}px`);
    });
  }
}

/** Cafe ambience bed under the music (Mixkit SFX, see AMBIENCE-LICENCE.md).
 *  Separate toggle, tap-to-play, fades in/out, crossfades on mood change. */
const ambience = { audio: null, on: false, file: null, fade: null };
function ambienceFadeTo(target, ms, done) {
  if (!ambience.audio) return;
  clearInterval(ambience.fade);
  const from = ambience.audio.volume;
  const start = performance.now();
  ambience.fade = setInterval(() => {
    const t = Math.min(1, (performance.now() - start) / ms);
    ambience.audio.volume = from + (target - from) * t;
    if (t >= 1) { clearInterval(ambience.fade); if (done) done(); }
  }, 50);
}
function setAmbience(mood) {
  const button = document.getElementById('ambience-toggle');
  if (!ambience.audio) {
    ambience.audio = new Audio();
    ambience.audio.loop = true;
    ambience.audio.preload = 'none';
    ambience.audio.volume = 0;
    // Ambience also keeps playing in background tabs, like the music.
  }
  if (button) button.setAttribute('aria-pressed', String(ambience.on));
  if (!ambience.on) { ambienceFadeTo(0, 700, () => ambience.audio.pause()); return; }
  const file = mood.ambience;
  if (ambience.file !== file) {
    const swap = () => {
      ambience.file = file;
      ambience.audio.src = `/assets/music/${file}`;
      ambience.audio.volume = 0;
      ambience.audio.play().then(() => ambienceFadeTo(0.6, 1600)).catch(() => {});
    };
    if (ambience.file && !ambience.audio.paused) ambienceFadeTo(0, 800, swap);
    else swap();
  } else if (ambience.audio.paused) {
    ambience.audio.play().then(() => ambienceFadeTo(0.6, 1600)).catch(() => {});
  }
}
function initAmbienceToggle() {
  const button = document.getElementById('ambience-toggle');
  if (!button) return;
  try { ambience.on = soundPrefFromStorage(localStorage.getItem('lucknow-pov-ambience')); }
  catch { ambience.on = true; }
  button.setAttribute('aria-pressed', String(ambience.on));
  button.addEventListener('click', () => {
    ambience.on = !ambience.on;
    try { localStorage.setItem('lucknow-pov-ambience', ambience.on ? 'on' : 'off'); } catch { /* private mode */ }
    const mood = MOODS.find((m) => m.id === document.documentElement.dataset.mood) || MOODS[0];
    setAmbience(mood);
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

const PIN_SVG = `<i class="ph ph-map-pin text-4xl opacity-30" aria-hidden="true"></i>`;

export function cardHtml(place, { visited = false, selected = false } = {}) {
  const image = place.image_url
    ? `<img src="${escapeHtml(place.image_url)}" alt="${escapeHtml(place.name)}"
         class="absolute inset-0 h-full w-full object-cover" loading="lazy"
         referrerpolicy="no-referrer" onerror="this.remove()">`
    : '';
  // Handwritten personal note instead of the address (Alien). Note
  // always renders (empty keeps the fixed-height slot) so every card
  // is the same size; address stays in the tooltip + Open in Maps.
  const noteText = (place.note || '').trim();
  const note = noteText
    ? `<button class="card-note card-note-btn" type="button" data-note-place="${escapeHtml(place.id)}"
         aria-haspopup="dialog" aria-label="Read full note for ${escapeHtml(place.name)}"
         title="Read full note">${escapeHtml(noteText)}</button>`
    : `<p class="card-note" aria-hidden="true"></p>`;
  const showOnMap = hasCoords(place)
    ? `<button class="card-menu-item" type="button" role="menuitem" data-show-on-map="${escapeHtml(place.id)}"><i class="ph ph-map-pin" aria-hidden="true"></i> Show on map</button>`
    : '';
  return `
  <article class="card place-card text-base-content overflow-hidden${selected ? ' ring-2 ring-secondary' : ''}" data-place-id="${escapeHtml(place.id)}">
    <figure class="place-card-figure relative aspect-video bg-base-200 flex flex-col items-center justify-center gap-1">
      ${PIN_SVG}<span class="text-xs opacity-50">No photo yet</span>${image}
    </figure>
    <div class="card-body">
      <div class="flex items-start justify-between gap-2">
        <h2 class="card-title font-display font-semibold leading-snug">${escapeHtml(place.name)}</h2>
        <span class="flex shrink-0 flex-col items-end gap-1">
          <span class="badge badge-secondary category-badge font-medium"><i class="ph ph-diamond" aria-hidden="true"></i>${escapeHtml(place.category || 'Food')}</span>
          ${visited ? '<span class="badge badge-success badge-sm">Visited</span>' : ''}
        </span>
      </div>
      ${note}
    </div>
    <div class="card-menu">
      <button class="card-menu-btn" type="button" data-card-menu="${escapeHtml(place.id)}"
              aria-haspopup="menu" aria-expanded="false"
              aria-label="Actions for ${escapeHtml(place.name)}" title="Actions">
        <i class="ph ph-dots-three-vertical" aria-hidden="true"></i>
      </button>
      <div class="card-menu-dropdown hidden" role="menu" aria-label="Actions for ${escapeHtml(place.name)}">
        <a class="card-menu-item" role="menuitem" href="${escapeHtml(place.maps_url)}"
           target="_blank" rel="noopener noreferrer"><i class="ph ph-navigation-arrow" aria-hidden="true"></i> Open in Maps</a>
        ${showOnMap}
        <button class="card-menu-item" type="button" role="menuitem" data-edit-place="${escapeHtml(place.id)}"><i class="ph ph-pencil-simple" aria-hidden="true"></i> Edit</button>
        <button class="card-menu-item card-menu-delete" type="button" role="menuitem" data-delete-place="${escapeHtml(place.id)}"><i class="ph ph-trash" aria-hidden="true"></i> Delete</button>
      </div>
    </div>
  </article>`;
}

function markerElement(place, onClick, { visited = false, selected = false } = {}) {
  // TasteAtlas-style marker: the place photo as a round thumbnail with a
  // white outline and the name as a small label under it. No popup, no
  // navigation: clicking scrolls to the card, where the details live.
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'lucknow-pov-marker' +
    (visited ? ' lucknow-pov-marker-visited' : '') +
    (selected ? ' lucknow-pov-marker-selected' : '');
  el.title = place.name || 'Place';
  el.setAttribute('aria-label', `Show ${place.name || 'place'} card`);
  const initial = escapeHtml((place.name || '?').trim().charAt(0).toUpperCase() || '?');
  const label = escapeHtml(
    (place.name || 'Unnamed place').length > 22
      ? `${place.name.slice(0, 21)}…`
      : place.name || 'Unnamed place',
  );
  el.innerHTML = `
    <span class="lucknow-pov-marker-thumb">
      <span class="lucknow-pov-marker-initial">${initial}</span>
      ${place.image_url ? `<img src="${escapeHtml(place.image_url)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
    </span>
    ${visited ? '<span class="lucknow-pov-marker-check" aria-hidden="true"><i class="ph ph-check"></i></span>' : ''}
    <span class="lucknow-pov-marker-label">${label}</span>`;
  el.addEventListener('click', () => onClick(place));
  return el;
}

/**
 * Logo file picker shared by the add form and the edit modal.
 * Validates type, resizes to max 512px on a canvas (GIFs pass through
 * untouched so they stay animated), shows a round preview, and exposes
 * the processed file as base64 for the JSON API. The server re-checks
 * magic bytes and size; this is about keeping uploads small and honest.
 */
function createLogoPicker(fileInput, previewImg) {
  let upload = null; // { data: base64 } once a file is processed
  let previewUrl = null;
  const clear = () => {
    upload = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    previewImg.classList.add('hidden');
    previewImg.removeAttribute('src');
  };
  fileInput.addEventListener('change', async () => {
    clear();
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) {
        throw new Error('only PNG, JPG, WebP or GIF images are allowed (no SVG)');
      }
      if (file.size > 10 * 1024 * 1024) throw new Error('image is too large — keep it under 10 MB');
      let blob = file;
      if (file.type === 'image/gif') {
        if (file.size > 2 * 1024 * 1024) throw new Error('GIF is too large — keep it under 2 MB');
      } else {
        const bitmap = await createImageBitmap(file);
        const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();
        // PNG keeps logo transparency; everything else becomes JPEG.
        blob = await new Promise((resolve) =>
          canvas.toBlob(resolve, file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.85));
        if (!blob) throw new Error('could not process that image');
      }
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      upload = { data: String(dataUrl).split(',')[1] };
      previewUrl = URL.createObjectURL(blob);
      previewImg.src = previewUrl;
      previewImg.classList.remove('hidden');
    } catch (error) {
      fileInput.value = '';
      clear();
      alert(error.message || 'could not use that image');
    }
  });
  return {
    getUpload: () => upload,
    reset() { fileInput.value = ''; clear(); },
  };
}

/** Virtual Cafe + pomodoro: whole-window seated scene, player below,
 *  timer on top. Timestamp-based so hidden tabs keep correct time. */
export const POMODORO_PRESETS = [
  { id: '15/3', focusMin: 15, breakMin: 3 },
  { id: '25/5', focusMin: 25, breakMin: 5 },
  { id: '50/10', focusMin: 50, breakMin: 10 },
];

export function pomodoroPreset(id) {
  return POMODORO_PRESETS.find((p) => p.id === id) || POMODORO_PRESETS[1];
}

export function createPomodoroState(presetId = '25/5') {
  const preset = pomodoroPreset(presetId);
  return {
    preset: preset.id, phase: 'focus', running: false,
    endsAt: null, remainingMs: preset.focusMin * 60000, sessions: 0,
  };
}

export function pomodoroPhaseMs(state) {
  const preset = pomodoroPreset(state.preset);
  return (state.phase === 'break' ? preset.breakMin : preset.focusMin) * 60000;
}

/** Advance through any phase boundaries crossed by `now` (hidden tab,
 *  refresh, sleep). Returns { state, transitions } — pure, no mutation. */
export function advancePomodoro(state, now) {
  let s = { ...state };
  let transitions = 0;
  while (s.running && s.endsAt !== null && now >= s.endsAt) {
    if (s.phase === 'focus') s.sessions += 1;
    s.phase = s.phase === 'focus' ? 'break' : 'focus';
    s.endsAt += pomodoroPhaseMs(s);
    transitions += 1;
    if (transitions > 1000) { // clock jump guard: restart phase from now
      s.endsAt = now + pomodoroPhaseMs(s);
      break;
    }
  }
  return { state: s, transitions };
}

export function pomodoroRemainingMs(state, now) {
  if (state.running && state.endsAt !== null) return Math.max(0, state.endsAt - now);
  return Math.max(0, state.remainingMs ?? pomodoroPhaseMs(state));
}

export function formatPomodoroClock(ms) {
  const totalSec = Math.ceil(Math.max(0, ms) / 1000);
  const m = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function pomodoroFromStorage(raw) {
  try {
    const s = JSON.parse(raw);
    if (!s || typeof s !== 'object') return createPomodoroState();
    const base = createPomodoroState(s.preset);
    return {
      ...base,
      phase: s.phase === 'break' ? 'break' : 'focus',
      running: Boolean(s.running),
      endsAt: Number.isFinite(s.endsAt) ? s.endsAt : null,
      remainingMs: Number.isFinite(s.remainingMs) ? s.remainingMs : base.remainingMs,
      sessions: Number.isFinite(s.sessions) ? Math.max(0, Math.floor(s.sessions)) : 0,
    };
  } catch { return createPomodoroState(); }
}

function chimeBell() {
  // Gentle generated bell; respects the explicit sound-off preference.
  try {
    if (!soundPrefFromStorage(localStorage.getItem('lucknow-pov-sound'))) return;
  } catch { /* private mode: still chime */ }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = chimeBell.ctx || (chimeBell.ctx = new Ctx());
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const t = ctx.currentTime;
    [[880, 0.16], [1320, 0.07], [1760, 0.03]].forEach(([freq, gain]) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine'; osc.frequency.value = freq;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
      osc.connect(g).connect(ctx.destination);
      osc.start(t); osc.stop(t + 2.5);
    });
  } catch { /* audio unavailable: timer still flips phase */ }
}

function initVirtualCafe() {
  const openBtn = document.getElementById('virtual-cafe-open');
  const exitBtn = document.getElementById('virtual-cafe-exit');
  const phaseEl = document.getElementById('pomodoro-phase');
  const timeEl = document.getElementById('pomodoro-time');
  const barEl = document.getElementById('pomodoro-progress-bar');
  const toggleBtn = document.getElementById('pomodoro-toggle');
  const resetBtn = document.getElementById('pomodoro-reset');
  const sessionsEl = document.getElementById('pomodoro-sessions');
  const presetBtns = [...document.querySelectorAll('.pomodoro-presets [data-preset]')];
  if (!openBtn || !exitBtn || !timeEl) return;

  let state;
  try { state = pomodoroFromStorage(localStorage.getItem('lucknow-pov-pomodoro')); }
  catch { state = createPomodoroState(); }
  // Restore correctly after refresh/sleep: cross elapsed boundaries.
  state = advancePomodoro(state, Date.now()).state;

  const save = () => {
    try { localStorage.setItem('lucknow-pov-pomodoro', JSON.stringify(state)); } catch { /* private mode */ }
  };

  let pendingChime = false;
  function render() {
    const now = Date.now();
    const advanced = advancePomodoro(state, now);
    if (advanced.transitions > 0) {
      state = advanced.state;
      save();
      if (document.hidden) {
        // Phase ended in a background tab: chime on return, and
        // notify only if permission was already granted (never prompt).
        pendingChime = true;
        try {
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            new Notification('Virtual Cafe — CafeLuck', {
              body: state.phase === 'break' ? 'Focus done. Break time.' : 'Break over. Back to focus.',
              tag: 'lucknow-pov-pomodoro',
            });
          }
        } catch { /* notifications unavailable */ }
      } else {
        chimeBell();
      }
    }
    const remaining = pomodoroRemainingMs(state, now);
    const total = pomodoroPhaseMs(state);
    phaseEl.textContent = state.phase === 'break' ? 'Break' : 'Focus';
    timeEl.textContent = formatPomodoroClock(remaining);
    timeEl.setAttribute('aria-label',
      `${state.phase === 'break' ? 'Break' : 'Focus'} time remaining ${formatPomodoroClock(remaining)}`);
    barEl.style.width = `${Math.min(100, Math.max(0, (1 - remaining / total) * 100))}%`;
    const toggleLabel = document.getElementById('pomodoro-toggle-label');
    if (toggleLabel) toggleLabel.textContent = state.running ? 'Pause' : 'Start';
    toggleBtn.setAttribute('aria-pressed', String(state.running));
    toggleBtn.setAttribute('aria-label',
      state.running ? 'Pause pomodoro timer' : 'Start pomodoro timer');
    sessionsEl.textContent = `Session ${state.sessions + 1} · ${state.sessions} done`;
    presetBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === state.preset)));
    if (document.body.classList.contains('virtual-cafe')) {
      document.title = `${formatPomodoroClock(remaining)} ${state.phase === 'break' ? 'Break' : 'Focus'} · Virtual Cafe`;
    }
  }

  setInterval(render, 250);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    render(); // timestamp-based: crosses any elapsed phase boundary
    if (pendingChime) { pendingChime = false; chimeBell(); }
  });
  render();

  toggleBtn.addEventListener('click', () => {
    const now = Date.now();
    state = advancePomodoro(state, now).state;
    if (state.running) {
      state = { ...state, running: false, remainingMs: pomodoroRemainingMs(state, now), endsAt: null };
    } else {
      const remaining = pomodoroRemainingMs(state, now);
      state = { ...state, running: true, endsAt: now + remaining, remainingMs: remaining };
    }
    save(); render();
  });
  resetBtn.addEventListener('click', () => {
    state = { ...createPomodoroState(state.preset), sessions: state.sessions };
    save(); render();
  });
  presetBtns.forEach((btn) => btn.addEventListener('click', () => {
    state = { ...createPomodoroState(btn.dataset.preset), sessions: state.sessions };
    save(); render();
  }));

  const baseTitle = document.title;
  function setVirtual(on, { fullscreen = false } = {}) {
    document.body.classList.toggle('virtual-cafe', on);
    try { localStorage.setItem('lucknow-pov-virtual-cafe', on ? '1' : '0'); } catch { /* private mode */ }
    if (on) {
      // Player below: expand if shrunk so controls are in reach.
      const player = document.getElementById('cafe-player');
      if (player && player.classList.contains('shrunk')) {
        document.getElementById('player-shrink')?.click();
      }
      if (fullscreen && document.documentElement.requestFullscreen) {
        document.documentElement.requestFullscreen().catch(() => {});
      }
      exitBtn.focus({ preventScroll: true });
    } else {
      document.title = baseTitle;
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      openBtn.focus({ preventScroll: true });
    }
    render();
  }
  openBtn.addEventListener('click', () => setVirtual(true, { fullscreen: true }));
  exitBtn.addEventListener('click', () => setVirtual(false));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('virtual-cafe')
        && !document.fullscreenElement) setVirtual(false);
  });
  // Exiting fullscreen (Esc/F11) keeps Virtual Cafe mode; Esc again exits.
  // Restore mode after refresh (fullscreen needs a gesture, so overlay only).
  try {
    if (localStorage.getItem('lucknow-pov-virtual-cafe') === '1') setVirtual(true);
  } catch { /* private mode */ }
}


function init() {
  const els = {
    search: document.getElementById('search'),
    chips: document.getElementById('category-chips'),
    cards: document.getElementById('cards'),
    status: document.getElementById('status'),
    map: document.getElementById('map'),
    mapNote: document.getElementById('map-note'),
    modal: document.getElementById('add-modal'),
    form: document.getElementById('add-form'),
    alert: document.getElementById('form-alert'),
    alertText: document.getElementById('form-alert-text'),
    submit: document.getElementById('add-submit'),
    categoryList: document.getElementById('category-list'),
    sort: document.getElementById('sort'),
    luxurySection: document.getElementById('luxury-section'),
    luxuryCards: document.getElementById('luxury-cards'),
    luxuryEmpty: document.getElementById('luxury-empty'),
    tourMessage: document.getElementById('tour-message'),
    tourProgress: document.getElementById('tour-progress'),
    tourProgressText: document.getElementById('tour-progress-text'),
    tourStart: document.getElementById('tour-start'),
    tourNext: document.getElementById('tour-next'),
    tourVisited: document.getElementById('tour-visited'),
    tourRandom: document.getElementById('tour-random'),
    tourLocate: document.getElementById('tour-locate'),
    tourReset: document.getElementById('tour-reset'),
    editModal: document.getElementById('edit-modal'),
    editForm: document.getElementById('edit-form'),
    editAlert: document.getElementById('edit-alert'),
    editAlertText: document.getElementById('edit-alert-text'),
    editSubmit: document.getElementById('edit-submit'),
    editTitle: document.getElementById('edit-modal-title'),
    mapToggle: document.getElementById('map-toggle'),
    mapTourWrap: document.getElementById('map-tour-wrap'),
    deleteModal: document.getElementById('delete-modal'),
    deleteName: document.getElementById('delete-place-name'),
    deleteAlert: document.getElementById('delete-alert'),
    deleteAlertText: document.getElementById('delete-alert-text'),
    deleteConfirm: document.getElementById('delete-confirm'),
    noteBackdrop: document.getElementById('note-backdrop'),
    noteDialog: document.getElementById('note-dialog'),
    noteDialogPlace: document.getElementById('note-dialog-place'),
    noteDialogText: document.getElementById('note-dialog-text'),
    noteDialogClose: document.getElementById('note-dialog-close'),
    deleteCancel: document.getElementById('delete-cancel'),
  };
  const addLogoPicker = createLogoPicker(
    document.getElementById('f-logo-file'),
    document.getElementById('f-logo-preview'),
  );
  const editLogoPicker = createLogoPicker(
    document.getElementById('e-logo-file'),
    document.getElementById('e-logo-preview'),
  );
  // Pasted logo link preview (both forms): show it as you paste;
  // server fetches + stores the bytes on save.
  [['f-image-url', 'f-logo-preview'], ['e-image-url', 'e-logo-preview']]
    .forEach(([inputId, previewId]) => {
      const input = document.getElementById(inputId);
      const preview = document.getElementById(previewId);
      if (!input || !preview) return;
      input.addEventListener('input', () => {
        const url = input.value.trim();
        if (/^https?:\/\//i.test(url)) {
          preview.onerror = () => preview.classList.add('hidden');
          preview.onload = () => preview.classList.remove('hidden');
          preview.src = url;
        }
      });
    });
  let editingPlace = null; // snapshot the Edit modal was opened with
  let deletingPlace = null; // place the delete confirmation is for

  let places = [];
  let activeCategory = 'All';
  let map = null;
  // Visited is personal and per-browser (public site, no accounts):
  // localStorage only, never sent to Neon.
  let visited = new Set();
  try {
    visited = new Set(JSON.parse(localStorage.getItem('lucknow-pov-visited') || '[]'));
  } catch { visited = new Set(); }
  let selectedId = null;
  let mapVisible = true;
  try {
    mapVisible = mapVisibleFromStorage(localStorage.getItem('lucknow-pov-map-visible'));
  } catch { mapVisible = true; }
  let userLocation = null; // { lat, lng } after Locate me grants permission
  let userMarker = null;

  const saveVisited = () => {
    try { localStorage.setItem('lucknow-pov-visited', JSON.stringify([...visited])); } catch {}
  };
  const origin = () => userLocation || { lat: LUCKNOW.lat, lng: LUCKNOW.lng };
  // Edit-toggle pencil removed (Alien): Edit always lives in the card
  // 3-dot menu; clear the old hidden pref so it can never stick.
  try { localStorage.removeItem('lucknow-pov-edit-buttons'); } catch {}
  const cardState = (place) => ({
    visited: visited.has(place.id),
    selected: place.id === selectedId,
  });
  const markers = new Map(); // place id -> { marker, place }

  // Map show/hide toggle: hides the map window + tour bar together so
  // cards move up with no gap; choice persists in localStorage.
  function applyMapVisibility() {
    els.mapTourWrap.classList.toggle('hidden', !mapVisible);
    const mapLabel = document.getElementById('map-toggle-label');
    if (mapLabel) mapLabel.textContent = mapVisible ? 'Hide map' : 'Show map';
    els.mapToggle.setAttribute('aria-expanded', String(mapVisible));
  }
  function setMapVisible(visible, { fit = false } = {}) {
    mapVisible = visible;
    try { localStorage.setItem('lucknow-pov-map-visible', visible ? '1' : '0'); } catch {}
    applyMapVisibility();
    if (visible && map) {
      // The container had no size while hidden; resize so tiles and
      // markers render correctly instead of a grey/broken map.
      requestAnimationFrame(() => {
        map.resize();
        syncMarkers(visiblePlaces(), { fit });
      });
    }
  }

  // --- map (cards must keep working if the library/tiles fail) --------
  function initMap() {
    if (!window.maplibregl) {
      els.map.innerHTML = '<p class="p-4 text-sm opacity-60">Map could not load. The list below still works.</p>';
      return;
    }
    try {
      map = new window.maplibregl.Map({
        container: els.map,
        style: MAP_STYLE_URL,
        center: [LUCKNOW.lng, LUCKNOW.lat],
        zoom: LUCKNOW.zoom,
        minZoom: 10,
        maxZoom: 17,
        attributionControl: { compact: true },
      });
      map.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-right');
      const updateLabels = () =>
        els.map.classList.toggle('lucknow-pov-labels-hidden', map.getZoom() < 12);
      map.on('zoom', updateLabels);
      map.on('load', () => { updateLabels(); syncMarkers(visiblePlaces(), { fit: true }); });
    } catch {
      map = null;
      els.map.innerHTML = '<p class="p-4 text-sm opacity-60">Map could not load. The list below still works.</p>';
    }
  }

  function syncMarkers(visible, { fit = false } = {}) {
    if (!map || !window.maplibregl) return;
    const pinned = placesWithCoords(visible);
    for (const entry of markers.values()) entry.marker.remove();
    markers.clear();
    for (const place of pinned) {
      const marker = new window.maplibregl.Marker({
        element: markerElement(place, highlightCard, cardState(place)),
        anchor: 'center',
      })
        .setLngLat([Number(place.longitude), Number(place.latitude)])
        .addTo(map);
      markers.set(place.id, { marker, place });
    }
    const unpinned = visible.length - pinned.length;
    els.mapNote.textContent = visible.length
      ? `${pinned.length} of ${visible.length} shown on the map${unpinned ? ` · ${unpinned} without coordinates yet` : ''}`
      : 'No places yet — the map is centred on Lucknow.';
    if (fit && pinned.length) {
      const bounds = new window.maplibregl.LngLatBounds();
      for (const place of pinned) bounds.extend([Number(place.longitude), Number(place.latitude)]);
      map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 600 });
    }
  }

  function highlightCard(place) {
    const card = document.querySelector(
      `#luxury-cards [data-place-id="${CSS.escape(place.id)}"], #cards [data-place-id="${CSS.escape(place.id)}"]`,
    );
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.style.boxShadow = '0 0 0 3px #b08d57';
    setTimeout(() => { card.style.boxShadow = ''; }, 1600);
  }

  function showOnMap(place) {
    if (!hasCoords(place)) return;
    if (!mapVisible) setMapVisible(true);
    if (!map) return;
    els.map.scrollIntoView({ behavior: 'smooth', block: 'center' });
    map.flyTo({ center: [Number(place.longitude), Number(place.latitude)], zoom: Math.max(map.getZoom(), 14) });

  }

  // --- list rendering ---------------------------------------------------
  function visiblePlaces() {
    return filterPlaces(places, { search: els.search.value, category: activeCategory });
  }

  function renderChips() {
    const counts = categoryCounts(places);
    if (activeCategory !== 'All' && activeCategory !== LUXURY_CATEGORY &&
        !counts.some((c) => c.category === activeCategory)) {
      activeCategory = 'All';
    }
    if (!counts.some((c) => c.category === LUXURY_CATEGORY)) {
      counts.push({ category: LUXURY_CATEGORY, count: 0 });
    }
    const chip = (label, count) => `
      <button type="button" data-category="${escapeHtml(label)}"
        class="btn btn-sm ${activeCategory === label ? 'btn-neutral' : 'btn-outline'}">
        ${escapeHtml(label)} <span class="badge badge-sm">${count}</span>
      </button>`;
    els.chips.innerHTML = chip('All', places.length) +
      counts.map(({ category, count }) => chip(category, count)).join('');
    els.categoryList.innerHTML = [...PRESET_CATEGORIES, ...counts.map((c) => c.category)]
      .filter((value, index, all) => all.indexOf(value) === index)
      .map((category) => `<option value="${escapeHtml(category)}"></option>`).join('');
  }

  function renderTour(visible) {
    const done = visible.filter((place) => visited.has(place.id)).length;
    els.tourProgress.max = Math.max(visible.length, 1);
    els.tourProgress.value = done;
    els.tourProgressText.textContent = `${done} of ${visible.length} visited`;
    const tourable = placesWithCoords(visible);
    const remaining = tourable.filter((place) => !visited.has(place.id));
    els.tourStart.disabled = !remaining.length;
    els.tourNext.disabled = !remaining.length;
    els.tourRandom.disabled = !tourable.length;
    els.tourVisited.disabled = !selectedId || visited.has(selectedId);
    if (visible.length && done === visible.length) {
      els.tourMessage.textContent = 'Tour complete: every place in this view is visited. Reset to play again.';
    }
  }

  function render({ fitMap = false } = {}) {
    renderChips();
    const visible = sortPlaces(visiblePlaces(), els.sort.value, origin());
    const mainGrid = sortPlaces(
      mainGridPlaces(places, { search: els.search.value, category: activeCategory }),
      els.sort.value, origin(),
    );
    // Luxury Cafes section: visible from day one in the All view.
    const luxury = sortPlaces(
      filterPlaces(places, { search: els.search.value }).filter(isLuxury),
      els.sort.value, origin(),
    );
    els.luxurySection.style.display = activeCategory === 'All' ? '' : 'none';
    els.luxuryCards.innerHTML = luxury.map((place) => cardHtml(place, cardState(place))).join('');
    els.luxuryEmpty.style.display = luxury.length ? 'none' : '';
    if (!places.length) {
      els.status.textContent = '';
      els.cards.innerHTML = `
        <div class="card card-border bg-base-100 sm:col-span-2 lg:col-span-3">
          <div class="card-body items-center text-center gap-2 py-10">
            ${PIN_SVG}
            <h2 class="card-title font-display">No places yet</h2>
            <p class="text-sm opacity-70 max-w-sm">Add the first spot: paste its Google Maps link, pick a category, write why it is worth visiting.</p>
            <button class="btn btn-secondary btn-sm mt-2" type="button" data-open-add><i class="ph ph-plus" aria-hidden="true"></i> Add the first place</button>
          </div>
        </div>`;
    } else if (!mainGrid.length) {
      els.status.textContent = activeCategory === 'All' && luxury.length
        ? 'Luxury cafes are in their section above — nothing else matches.'
        : 'Nothing matches that search/filter.';
      els.cards.innerHTML = '';
    } else {
      els.status.textContent = activeCategory === 'All' && luxury.length
        ? `${mainGrid.length} place${mainGrid.length === 1 ? '' : 's'} · ${luxury.length} luxury cafe${luxury.length === 1 ? '' : 's'} above`
        : `${mainGrid.length} of ${places.length} place${places.length === 1 ? '' : 's'}`;
      els.cards.innerHTML = mainGrid.map((place) => cardHtml(place, cardState(place))).join('');
    }
    renderTour(visible);
    syncMarkers(visible, { fit: fitMap });
  }

  // --- tour mode ----------------------------------------------------------
  function selectPlace(place, message) {
    if (!mapVisible) setMapVisible(true); // tour actions auto-show the map
    selectedId = place.id;
    if (message) els.tourMessage.textContent = message;
    render();
    if (map && hasCoords(place)) {
      els.map.scrollIntoView({ behavior: 'smooth', block: 'center' });
      map.flyTo({
        center: [Number(place.longitude), Number(place.latitude)],
        zoom: Math.max(map.getZoom(), 14),
      });
    }
  }

  function tourOrigin() {
    const selected = places.find((place) => place.id === selectedId);
    return selected && hasCoords(selected) ? placePoint(selected) : origin();
  }

  function goNextClosest() {
    const visible = visiblePlaces();
    const next = nearestUnvisited(visible, tourOrigin(), visited, selectedId);
    if (!next) {
      els.tourMessage.textContent = placesWithCoords(visible).length
        ? 'No unvisited places left in this view. Tour complete.'
        : 'No places with map pins in this view yet.';
      return;
    }
    selectPlace(next.place,
      `Next stop: ${next.place.name} (${next.km < 1
        ? `${Math.round(next.km * 1000)} m`
        : `${next.km.toFixed(1)} km`} away).`);
  }

  async function loadPlaces() {
    try {
      const response = await fetch('/api/places');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      places = Array.isArray(data.places) ? data.places : [];
      render({ fitMap: true });
    } catch {
      els.status.innerHTML = 'Could not load places. <button class="btn btn-xs btn-outline" type="button" id="retry"><i class="ph ph-arrow-counter-clockwise" aria-hidden="true"></i> Retry</button>';
      document.getElementById('retry')?.addEventListener('click', loadPlaces);
    }
  }

  // --- events -------------------------------------------------------------
  els.search.addEventListener('input', () => render());
  els.sort.addEventListener('change', () => render());
  els.chips.addEventListener('click', (event) => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    activeCategory = button.dataset.category;
    render({ fitMap: true });
  });
  // Handwritten note expand (Alien): hover (desktop, slight delay) or
  // click/tap brings the full note to the front in a paper dialog so
  // the whole content is readable. Hover-opened dialogs close when the
  // pointer leaves; click pins it until outside click / Esc / close.
  let noteTrigger = null;
  let notePinned = false;
  let noteHoverTimer = null;
  const closeNoteDialog = ({ returnFocus = false } = {}) => {
    clearTimeout(noteHoverTimer);
    if (els.noteDialog.classList.contains('hidden')) return;
    els.noteDialog.classList.add('hidden');
    els.noteBackdrop.classList.add('hidden');
    notePinned = false;
    if (returnFocus) noteTrigger?.focus();
    noteTrigger = null;
  };
  const openNoteDialog = (place, trigger, { pinned = false } = {}) => {
    clearTimeout(noteHoverTimer);
    noteTrigger = trigger;
    notePinned = pinned;
    els.noteDialogPlace.textContent = place.name || 'Place';
    els.noteDialogText.textContent = (place.note || '').trim();
    els.noteBackdrop.classList.remove('hidden');
    els.noteDialog.classList.remove('hidden');
    els.noteDialogText.scrollTop = 0;
    if (pinned) els.noteDialogClose.focus();
  };
  const scheduleNoteClose = () => {
    if (notePinned) return;
    clearTimeout(noteHoverTimer);
    noteHoverTimer = setTimeout(() => closeNoteDialog(), 250);
  };
  const canHover = () => window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  for (const container of [els.cards, els.luxuryCards]) {
    container.addEventListener('pointerover', (event) => {
      if (!canHover()) return;
      const btn = event.target.closest('[data-note-place]');
      if (!btn || btn === noteTrigger) return;
      const place = places.find((p) => p.id === btn.dataset.notePlace);
      if (!place) return;
      clearTimeout(noteHoverTimer);
      noteHoverTimer = setTimeout(() => openNoteDialog(place, btn), 350);
    });
    container.addEventListener('pointerout', (event) => {
      if (!canHover()) return;
      if (event.target.closest('[data-note-place]')) scheduleNoteClose();
    });
  }
  els.noteDialog.addEventListener('pointerenter', () => clearTimeout(noteHoverTimer));
  els.noteDialog.addEventListener('pointerleave', scheduleNoteClose);
  els.noteDialogClose.addEventListener('click', () => closeNoteDialog({ returnFocus: true }));
  els.noteBackdrop.addEventListener('click', () => closeNoteDialog({ returnFocus: true }));
  document.addEventListener('click', (event) => {
    if (els.noteDialog.classList.contains('hidden')) return;
    if (!event.target.closest('#note-dialog, [data-note-place]')) {
      closeNoteDialog({ returnFocus: notePinned });
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !els.noteDialog.classList.contains('hidden')) {
      closeNoteDialog({ returnFocus: true });
    }
  });

  // Card 3-dot menus: one open at a time, close on outside click,
  // Esc, or choosing an item. Items stay native links/buttons so
  // keyboard focus + Enter/Space work without extra handling.
  const closeCardMenus = (except = null) => {
    document.querySelectorAll('.card-menu-dropdown:not(.hidden)').forEach((menu) => {
      if (menu === except) return;
      menu.classList.add('hidden');
      menu.closest('.place-card')?.classList.remove('menu-open');
      menu.parentElement.querySelector('[data-card-menu]')
        ?.setAttribute('aria-expanded', 'false');
    });
  };
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.card-menu')) closeCardMenus();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    const open = document.querySelector('.card-menu-dropdown:not(.hidden)');
    if (!open) return;
    closeCardMenus();
    open.parentElement.querySelector('[data-card-menu]')?.focus();
  });
  const onCardClick = (event) => {
    if (event.target.closest('[data-open-add]')) return els.modal.showModal();
    const menuButton = event.target.closest('[data-card-menu]');
    if (menuButton) {
      const menu = menuButton.parentElement.querySelector('.card-menu-dropdown');
      const opening = menu.classList.contains('hidden');
      closeCardMenus(opening ? menu : null);
      menu.classList.toggle('hidden', !opening);
      menuButton.setAttribute('aria-expanded', String(opening));
      menuButton.closest('.place-card')?.classList.toggle('menu-open', opening);
      return;
    }
    if (event.target.closest('.card-menu-item')) closeCardMenus();
    const card = event.target.closest('[data-place-id]');
    if (!card) return;
    const place = places.find((p) => p.id === card.dataset.placeId);
    if (!place) return;
    const noteBtn = event.target.closest('[data-note-place]');
    if (noteBtn) return openNoteDialog(place, noteBtn, { pinned: true });
    if (event.target.closest('[data-delete-place]')) {
      deletingPlace = place;
      els.deleteName.textContent = place.name;
      els.deleteAlert.classList.add('hidden');
      return els.deleteModal.showModal();
    }
    if (event.target.closest('[data-edit-place]')) {
      editingPlace = place;
      els.editTitle.textContent = `Edit — ${place.name}`;
      els.editAlert.classList.add('hidden');
      els.editForm.reset();
      editLogoPicker.reset();
      const set = (id, value) => { document.getElementById(id).value = value || ''; };
      set('e-name', place.name);
      set('e-category', place.category || 'Food');
      set('e-note', place.note);
      set('e-address', place.address);
      set('e-maps-url', place.maps_url);
      set('e-image-url', '');
      const preview = document.getElementById('e-logo-preview');
      if (place.image_url) {
        preview.src = place.image_url;
        preview.classList.remove('hidden');
      }
      return els.editModal.showModal();
    }
    if (event.target.closest('[data-show-on-map]')) showOnMap(place);
  };
  els.cards.addEventListener('click', onCardClick);
  els.luxuryCards.addEventListener('click', onCardClick);

  els.tourStart.addEventListener('click', () => {
    if (!mapVisible) setMapVisible(true);
    selectedId = null;
    els.tourMessage.textContent = userLocation
      ? 'Tour started from your location. Follow the nearest stops.'
      : 'Tour started. Tip: Locate me makes the first stop the closest to you.';
    goNextClosest();
  });
  els.tourNext.addEventListener('click', goNextClosest);
  els.tourVisited.addEventListener('click', () => {
    if (!selectedId) return;
    visited.add(selectedId);
    saveVisited();
    const place = places.find((p) => p.id === selectedId);
    els.tourMessage.textContent = `Visited: ${place?.name || 'place'}. On to the next closest.`;
    render();
    goNextClosest();
  });
  els.tourRandom.addEventListener('click', () => {
    const tourable = placesWithCoords(visiblePlaces());
    if (!tourable.length) return;
    const unvisited = tourable.filter((place) => !visited.has(place.id));
    const pool = unvisited.length ? unvisited : tourable;
    selectPlace(pool[Math.floor(Math.random() * pool.length)], 'Random spot picked. Good luck.');
  });
  els.tourReset.addEventListener('click', () => {
    visited = new Set();
    saveVisited();
    selectedId = null;
    els.tourMessage.textContent = 'Tour reset. Visited marks cleared on this device.';
    render();
  });
  els.tourLocate.addEventListener('click', () => {
    if (!mapVisible) setMapVisible(true);
    if (!navigator.geolocation) {
      els.tourMessage.textContent = 'Location is not available in this browser.';
      return;
    }
    els.tourMessage.textContent = 'Finding your location…';
    navigator.geolocation.getCurrentPosition(
      (position) => {
        userLocation = { lat: position.coords.latitude, lng: position.coords.longitude };
        els.tourMessage.textContent = 'Location set. Next closest and Closest sort now start from you.';
        if (map && window.maplibregl) {
          userMarker?.remove();
          const dot = document.createElement('div');
          dot.style.cssText = 'width:14px;height:14px;border-radius:9999px;background:#2563eb;border:2px solid #fff;box-shadow:0 1px 4px rgb(0 0 0/.35)';
          userMarker = new window.maplibregl.Marker({ element: dot })
            .setLngLat([userLocation.lng, userLocation.lat]).addTo(map);
          map.flyTo({ center: [userLocation.lng, userLocation.lat], zoom: Math.max(map.getZoom(), 13) });
        }
        render();
      },
      () => {
        els.tourMessage.textContent = 'Location permission denied. Tour will start from central Lucknow.';
      },
      { timeout: 10000 },
    );
  });

  document.getElementById('add-open').addEventListener('click', () => els.modal.showModal());
  document.getElementById('add-cancel').addEventListener('click', () => els.modal.close());

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.alert.classList.add('hidden');
    els.submit.disabled = true;
    els.submit.innerHTML = '<span class="loading loading-spinner loading-sm"></span> Adding…';
    const value = (id) => document.getElementById(id).value.trim();
    try {
      const response = await fetch('/api/places', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maps_url: value('f-maps-url'),
          category: value('f-category') || 'Food',
          note: value('f-note'),
          name: value('f-name'),
          image_url: value('f-image-url'),
          image_upload: addLogoPicker.getUpload() || undefined,
          website: value('f-website'),
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `could not add (HTTP ${response.status})`);
      if (data.place) places = [data.place, ...places];
      activeCategory = 'All';
      els.search.value = '';
      els.form.reset();
      addLogoPicker.reset();
      document.getElementById('f-category').value = 'Food';
      els.modal.close();
      render({ fitMap: true });
    } catch (error) {
      els.alertText.textContent = error.message;
      els.alert.classList.remove('hidden');
    } finally {
      els.submit.disabled = false;
      els.submit.innerHTML = '<i class="ph ph-plus" aria-hidden="true"></i> Add place';
    }
  });

  document.getElementById('edit-cancel').addEventListener('click', () => els.editModal.close());
  els.editForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    els.editAlert.classList.add('hidden');
    if (!editingPlace) return;
    const value = (id) => document.getElementById(id).value.trim();
    // Diff-only: unchanged fields are not sent, so a Maps-link re-fetch
    // can refresh them while typed edits always win.
    const payload = buildEditPayload(editingPlace, {
      name: value('e-name'),
      category: value('e-category'),
      note: value('e-note'),
      address: value('e-address'),
      maps_url: value('e-maps-url'),
      image_url: value('e-image-url'),
      website: value('e-website'),
    }, editLogoPicker.getUpload());
    if (!payload) {
      els.editAlertText.textContent = 'No changes yet — edit a field or choose a new logo first.';
      els.editAlert.classList.remove('hidden');
      return;
    }
    els.editSubmit.disabled = true;
    els.editSubmit.innerHTML = '<span class="loading loading-spinner loading-sm"></span> Saving…';
    try {
      const response = await fetch('/api/places', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `could not save changes (HTTP ${response.status})`);
      if (data.place) {
        places = places.map((p) => (p.id === data.place.id ? data.place : p));
      }
      els.editForm.reset();
      editLogoPicker.reset();
      editingPlace = null;
      els.editModal.close();
      // Re-render everything (cards, chips, luxury, markers, tour) and
      // refit the map in case the pin moved.
      render({ fitMap: true });
    } catch (error) {
      els.editAlertText.textContent = error.message;
      els.editAlert.classList.remove('hidden');
    } finally {
      els.editSubmit.disabled = false;
      els.editSubmit.innerHTML = '<i class="ph ph-floppy-disk" aria-hidden="true"></i> Save changes';
    }
  });

  els.deleteCancel?.addEventListener('click', () => els.deleteModal.close());
  els.deleteConfirm?.addEventListener('click', async () => {
    if (!deletingPlace) return;
    els.deleteAlert.classList.add('hidden');
    els.deleteConfirm.disabled = true;
    els.deleteConfirm.innerHTML = '<span class="loading loading-spinner loading-sm"></span> Deleting…';
    try {
      const response = await fetch('/api/places', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: deletingPlace.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `could not delete (HTTP ${response.status})`);
      // Remove locally and re-render cards/chips/luxury/map/tour in place.
      places = places.filter((p) => p.id !== deletingPlace.id);
      visited.delete(deletingPlace.id);
      saveVisited();
      if (selectedId === deletingPlace.id) selectedId = null;
      deletingPlace = null;
      els.deleteModal.close();
      render({ fitMap: true });
    } catch (error) {
      // Card stays; say why in the modal.
      els.deleteAlertText.textContent = error.message;
      els.deleteAlert.classList.remove('hidden');
    } finally {
      els.deleteConfirm.disabled = false;
      els.deleteConfirm.innerHTML = '<i class="ph ph-trash" aria-hidden="true"></i> Delete';
    }
  });

  els.mapToggle.addEventListener('click', () => setMapVisible(!mapVisible, { fit: true }));
  applyMapVisibility();
  initCafePlayer();
  initMoodToggle();
  initAmbienceToggle();
  initVirtualCafe();
  // Pause the header cafe-life animations while it is off-screen.
  const scene = document.getElementById('cafe-scene');
  if (scene && 'IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      scene.classList.toggle('scene-paused', !entry.isIntersecting);
    }, { threshold: 0.02 }).observe(scene);
  }
  initMap();
  loadPlaces();
}

if (typeof document !== 'undefined') init();
