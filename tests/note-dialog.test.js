import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardHtml } from '../app.js';

const place = { id: 'p1', name: 'Test Cafe', category: 'Food',
  note: 'A very long handwritten note that would clamp on the card',
  address: 'Somewhere, Lucknow', maps_url: 'https://maps.app.goo.gl/x' };

test('note renders as a dialog-opening button', () => {
  const html = cardHtml(place);
  assert.match(html, /data-note-place="p1"/);
  assert.match(html, /aria-haspopup="dialog"/);
  assert.match(html, /Read full note for Test Cafe/);
});

test('empty note keeps the fixed slot, no button', () => {
  const html = cardHtml({ ...place, note: '  ' });
  assert.doesNotMatch(html, /data-note-place/);
  assert.match(html, /card-note/);
});

test('note dialog markup + hover/click/close wiring present', () => {
  const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
  for (const id of ['note-dialog', 'note-backdrop', 'note-dialog-place',
    'note-dialog-text', 'note-dialog-close']) assert.match(index, new RegExp(`id="${id}"`));
  assert.match(app, /pointerover/);
  assert.match(app, /pinned: true/);
  assert.match(app, /Escape/);
});
