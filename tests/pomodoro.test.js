import test from 'node:test';
import assert from 'node:assert/strict';
import {
  POMODORO_PRESETS, createPomodoroState, advancePomodoro,
  pomodoroRemainingMs, formatPomodoroClock, pomodoroFromStorage,
} from '../app.js';

const MIN = 60000;

test('presets are 15/3, 25/5, 50/10 with 25/5 default', () => {
  assert.deepEqual(POMODORO_PRESETS.map((p) => p.id), ['15/3', '25/5', '50/10']);
  const s = createPomodoroState();
  assert.equal(s.preset, '25/5');
  assert.equal(s.phase, 'focus');
  assert.equal(s.remainingMs, 25 * MIN);
  assert.equal(createPomodoroState('bogus').preset, '25/5');
});

test('running timer counts down by timestamp, not ticks', () => {
  const t0 = 1_000_000;
  const s = { ...createPomodoroState(), running: true, endsAt: t0 + 25 * MIN };
  assert.equal(pomodoroRemainingMs(s, t0 + 10 * MIN), 15 * MIN);
  assert.equal(formatPomodoroClock(15 * MIN), '15:00');
  assert.equal(formatPomodoroClock(61_000), '01:01');
  assert.equal(formatPomodoroClock(0), '00:00');
});

test('phase flips focus -> break -> focus and counts sessions', () => {
  const t0 = 1_000_000;
  let s = { ...createPomodoroState(), running: true, endsAt: t0 + 25 * MIN };
  let r = advancePomodoro(s, t0 + 26 * MIN); // 1 min into break
  assert.equal(r.transitions, 1);
  assert.equal(r.state.phase, 'break');
  assert.equal(r.state.sessions, 1);
  assert.equal(pomodoroRemainingMs(r.state, t0 + 26 * MIN), 4 * MIN);
  r = advancePomodoro(r.state, t0 + 31 * MIN); // break done, 1 min into focus
  assert.equal(r.state.phase, 'focus');
  assert.equal(r.state.sessions, 1);
  assert.equal(pomodoroRemainingMs(r.state, t0 + 31 * MIN), 24 * MIN);
});

test('hidden tab / refresh: many elapsed cycles advance correctly', () => {
  const t0 = 1_000_000;
  const s = { ...createPomodoroState('15/3'), running: true, endsAt: t0 + 15 * MIN };
  // 15+3+15+3 = 36 min of cycles, then 6 min into third focus.
  const r = advancePomodoro(s, t0 + 42 * MIN);
  assert.equal(r.state.phase, 'focus');
  assert.equal(r.state.sessions, 2);
  assert.equal(pomodoroRemainingMs(r.state, t0 + 42 * MIN), 9 * MIN);
});

test('paused state and storage round-trip are safe', () => {
  const s = createPomodoroState('50/10');
  assert.equal(advancePomodoro(s, Date.now() + 999 * MIN).transitions, 0);
  assert.deepEqual(pomodoroFromStorage(JSON.stringify(s)), s);
  assert.equal(pomodoroFromStorage('not json').preset, '25/5');
  assert.equal(pomodoroFromStorage(null).phase, 'focus');
});
