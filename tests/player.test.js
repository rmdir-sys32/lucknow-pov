import test from 'node:test';
import assert from 'node:assert/strict';
import { CAFE_TRACKS, clampVolume, nextTrackIndex, seekTimeFromRatio, formatTrackTime, mediaSessionMetadata } from '../app.js';

test('playlist has the thirteen credited cafe tracks', () => {
  assert.equal(CAFE_TRACKS.length, 13);
  assert.deepEqual(CAFE_TRACKS.map((t) => t.file), [
    'casa-bossa-nova.mp3', 'backbay-lounge.mp3', 'bossa-antigua.mp3',
    'lobby-time.mp3', 'local-forecast-elevator.mp3', 'airport-lounge.mp3',
    'george-street-shuffle.mp3', 'cool-vibes.mp3', 'jaunty-gumption.mp3',
    'night-on-the-docks-sax.mp3', 'i-knew-a-guy.mp3', 'wallpaper.mp3',
    'marty-gots-a-plan.mp3',
  ]);
  assert.ok(CAFE_TRACKS.every((t) => t.artist === 'Kevin MacLeod' && t.title));
});

test('next/prev wraps around the playlist', () => {
  assert.equal(nextTrackIndex(0, 1), 1);
  assert.equal(nextTrackIndex(12, 1), 0);
  assert.equal(nextTrackIndex(0, -1), 12);
  assert.equal(nextTrackIndex(1, -1), 0);
});

test('volume clamps to 0..1 with a sane default', () => {
  assert.equal(clampVolume(0.5), 0.5);
  assert.equal(clampVolume(2), 1);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume('loud'), 0.55);
});

import { MOODS, nextMood } from '../app.js';
test('moods cycle indian -> italian -> emerald -> indian', () => {
  assert.deepEqual(MOODS.map((m) => m.id), ['indian', 'italian', 'parisian', 'emerald', 'japanese']);
  assert.equal(nextMood('indian').id, 'italian');
  assert.equal(nextMood('italian').id, 'parisian'); assert.equal(nextMood('parisian').id, 'emerald');
  assert.equal(nextMood('emerald').id, 'japanese');
  assert.equal(nextMood('japanese').id, 'indian');
  assert.equal(nextMood('bogus').id, 'indian');
});

test('every mood header is animated with a poster still', () => {
  assert.deepEqual(MOODS.map((m) => m.video), [
    '/assets/cafe-header.mp4', '/assets/lakeside-header.mp4',
    '/assets/parisian-header.mp4', '/assets/emerald-header.mp4', '/assets/japanese-header.mp4',
  ]);
  assert.ok(MOODS.every((m) => m.hero.endsWith('.webp') && m.heroSm.endsWith('.webp')));
});

import { soundPrefFromStorage } from '../app.js';
test('autoplay sound pref: on unless explicitly paused', () => {
  assert.equal(soundPrefFromStorage(null), true);
  assert.equal(soundPrefFromStorage('on'), true);
  assert.equal(soundPrefFromStorage('off'), false);
});


test('seek: ratio maps to track time, clamped', () => {
  assert.equal(seekTimeFromRatio(0.5, 200), 100);
  assert.equal(seekTimeFromRatio(0, 200), 0);
  assert.equal(seekTimeFromRatio(1, 200), 200);
  assert.equal(seekTimeFromRatio(2, 200), 200);
  assert.equal(seekTimeFromRatio(-1, 200), 0);
  assert.equal(seekTimeFromRatio(0.5, NaN), 0);
  assert.equal(formatTrackTime(65), '1:05');
  assert.equal(formatTrackTime(0), '0:00');
});

test('media session metadata for OS/browser controls', () => {
  const meta = mediaSessionMetadata(CAFE_TRACKS[0], 'https://lucknowpov.vercel.app');
  assert.equal(meta.title, 'Casa Bossa Nova');
  assert.equal(meta.artist, 'Kevin MacLeod');
  assert.match(meta.album, /CafeLuck/);
  assert.equal(meta.artwork[0].src, 'https://lucknowpov.vercel.app/assets/hero-video-poster.webp');
  assert.equal(meta.artwork[0].type, 'image/webp');
});
