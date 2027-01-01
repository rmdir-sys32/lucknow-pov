import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAFE_LOOP, cafeStepNotes, clampVolume, midiToFreq } from '../app.js';

test('cafe loop shape: 4 bars of eighth notes, melody covers every step', () => {
  assert.equal(CAFE_LOOP.chords.length, 4);
  assert.equal(CAFE_LOOP.melody.length, CAFE_LOOP.chords.length * CAFE_LOOP.stepsPerBar);
  for (const chord of CAFE_LOOP.chords) assert.equal(chord.length, 4);
});

test('cafeStepNotes: chord+bass land on bar starts, drone on beats', () => {
  const first = cafeStepNotes(0);
  assert.deepEqual(first.chord, CAFE_LOOP.chords[0]);
  assert.equal(first.bass, CAFE_LOOP.chords[0][0] - 12);
  assert.equal(first.drone, CAFE_LOOP.drone[0]);
  assert.equal(first.progress, 0);

  const offbeat = cafeStepNotes(1);
  assert.equal(offbeat.chord, null);
  assert.equal(offbeat.bass, null);
  assert.equal(offbeat.drone, null);

  const bar2 = cafeStepNotes(CAFE_LOOP.stepsPerBar);
  assert.deepEqual(bar2.chord, CAFE_LOOP.chords[1]);
});

test('cafeStepNotes wraps around the loop', () => {
  const total = CAFE_LOOP.chords.length * CAFE_LOOP.stepsPerBar;
  assert.equal(cafeStepNotes(total).step, 0);
  assert.equal(cafeStepNotes(-1).step, total - 1);
  assert.ok(cafeStepNotes(total - 1).progress < 1);
});

test('midiToFreq and clampVolume', () => {
  assert.equal(midiToFreq(69), 440);
  assert.ok(Math.abs(midiToFreq(60) - 261.63) < 0.01);
  assert.equal(clampVolume(0.5), 0.5);
  assert.equal(clampVolume(2), 1);
  assert.equal(clampVolume(-1), 0);
  assert.equal(clampVolume('nope'), 0.55);
});
