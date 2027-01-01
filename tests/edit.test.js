import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHandler, parseEditInput, mergeEdit } from '../api/places.js';
import { buildEditPayload } from '../app.js';
import { fetchMapsMeta } from '../lib/maps.js';

// Full info editing (PATCH): diff-only manual edits, Maps-link re-fetch
// precedence, duplicate 409, honeypot + rate limit, logo edit intact.

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

function baseRow(overrides = {}) {
  return {
    id: ID, name: 'Old Name', maps_url: 'https://maps.app.goo.gl/OldLink1',
    image_url: 'https://lh3.googleusercontent.com/old.jpg',
    image_content_type: null, image_source: 'fetched',
    category: 'Food', note: 'old note', address: 'Old Address, Lucknow',
    latitude: 26.84, longitude: 80.94,
    created_at: '2027-01-01', updated_at: '2027-01-01',
    ...overrides,
  };
}

function fakeDb({ rows = [baseRow()], rateCounts = { last_hour: 0, last_day: 0 } } = {}) {
  const store = new Map(rows.map((row) => [row.id, { ...row }]));
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('rate_limits') && sql.includes('SELECT')) return [rateCounts];
    if (sql.includes('INSERT INTO lucknow_pov.rate_limits')) return [];
    if (sql.trimStart().startsWith('SELECT') && sql.includes('image_source')) {
      const row = store.get(params[0]);
      return row ? [{ ...row }] : [];
    }
    if (sql.includes('WHERE maps_url = $1 AND id <> $2')) {
      return [...store.values()]
        .filter((row) => row.maps_url === params[0] && row.id !== params[1])
        .map((row) => ({ id: row.id }));
    }
    if (sql.includes('UPDATE lucknow_pov.places')) {
      const row = store.get(params[12]);
      if (!row) return [];
      Object.assign(row, {
        name: params[0], maps_url: params[1], image_url: params[2],
        category: params[3], note: params[4], address: params[5],
        latitude: params[6], longitude: params[7],
        image_content_type: params[8], image_source: params[9],
      });
      return [{ ...row }];
    }
    return [];
  };
  return { query, calls, store };
}

function mockResponse() {
  return {
    statusCode: null, body: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

const patch = (body) => ({
  method: 'PATCH', body, headers: { 'x-forwarded-for': '203.0.113.7' },
});

const fetchedMeta = async () => ({
  name: 'Fetched New Name',
  image_url: 'https://lh3.googleusercontent.com/new.jpg',
  address: 'New Address, Lucknow',
  latitude: 26.85, longitude: 80.95,
});

test('PATCH edits name/category/note/address without any Maps fetch', async () => {
  const { query, store } = fakeDb();
  let fetched = false;
  const handler = createHandler({
    query, env: {},
    fetchMeta: async () => { fetched = true; return fetchedMeta(); },
  });
  const res = mockResponse();
  await handler(patch({
    id: ID, name: 'New Name', category: 'Luxury Cafes',
    note: 'better note', address: '',
  }), res);
  assert.equal(res.statusCode, 200);
  assert.equal(fetched, false);
  const row = store.get(ID);
  assert.equal(row.name, 'New Name');
  assert.equal(row.category, 'Luxury Cafes');
  assert.equal(row.note, 'better note');
  assert.equal(row.address, null); // cleared
  assert.equal(row.maps_url, 'https://maps.app.goo.gl/OldLink1');
  assert.equal(row.image_url, 'https://lh3.googleusercontent.com/old.jpg');
});

test('PATCH validation: empty name/category, overlong, bad link, no-op', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({ query, fetchMeta: fetchedMeta, env: {} });
  for (const [body, pattern] of [
    [{ id: ID, name: '   ' }, /name cannot be empty/],
    [{ id: ID, category: '' }, /category cannot be empty/],
    [{ id: ID, note: 'x'.repeat(1001) }, /note is too long/],
    [{ id: ID, address: 'x'.repeat(501) }, /address is too long/],
    [{ id: ID, maps_url: 'https://example.com/place' }, /Google Maps link/],
    [{ id: ID }, /nothing to change/],
    [{ id: 'not-a-uuid', name: 'X' }, /invalid place id/],
  ]) {
    const res = mockResponse();
    await handler(patch(body), res);
    assert.equal(res.statusCode, 400, JSON.stringify(body).slice(0, 60));
    assert.match(res.body.error, pattern);
  }
  assert.ok(!calls.some((c) => c.sql.includes('UPDATE lucknow_pov.places')));
});

test('PATCH maps-link change re-fetches, manual edits win over fetched', async () => {
  const { query, store } = fakeDb();
  const handler = createHandler({ query, fetchMeta: fetchedMeta, env: {} });
  const res = mockResponse();
  await handler(patch({
    id: ID,
    maps_url: 'https://maps.app.goo.gl/NewLink2',
    name: 'My Manual Name',
    note: 'manual note stays',
  }), res);
  assert.equal(res.statusCode, 200);
  const row = store.get(ID);
  assert.equal(row.maps_url, 'https://maps.app.goo.gl/NewLink2');
  assert.equal(row.name, 'My Manual Name'); // manual beats fetched
  assert.equal(row.note, 'manual note stays');
  assert.equal(row.category, 'Food'); // never fetched
  assert.equal(row.address, 'New Address, Lucknow'); // fetched fills in
  assert.equal(row.image_url, 'https://lh3.googleusercontent.com/new.jpg');
  assert.equal(row.image_source, 'fetched');
  assert.equal(row.latitude, 26.85);
  assert.equal(row.longitude, 80.95);
});

test('PATCH re-fetch never overwrites an uploaded or pasted logo', async () => {
  for (const [source, imageUrl] of [
    ['upload', `/api/image?id=${ID}&v=123`],
    ['url', 'https://example.com/my-logo.png'],
  ]) {
    const { query, store } = fakeDb({
      rows: [baseRow({ image_source: source, image_url: imageUrl })],
    });
    const handler = createHandler({ query, fetchMeta: fetchedMeta, env: {} });
    const res = mockResponse();
    await handler(patch({ id: ID, maps_url: 'https://maps.app.goo.gl/NewLink2' }), res);
    assert.equal(res.statusCode, 200, source);
    assert.equal(store.get(ID).image_url, imageUrl, source);
    assert.equal(store.get(ID).image_source, source);
    // Untouched fields still refresh from the new link.
    assert.equal(store.get(ID).name, 'Fetched New Name');
    assert.equal(store.get(ID).address, 'New Address, Lucknow');
  }
});

test('PATCH duplicate maps link -> 409, nothing saved, no fetch spent', async () => {
  const { query, store } = fakeDb({
    rows: [baseRow(), baseRow({ id: OTHER_ID, name: 'Other', maps_url: 'https://maps.app.goo.gl/Taken1' })],
  });
  let fetched = false;
  const handler = createHandler({
    query, env: {},
    fetchMeta: async () => { fetched = true; return fetchedMeta(); },
  });
  const res = mockResponse();
  await handler(patch({ id: ID, maps_url: 'https://maps.app.goo.gl/Taken1', name: 'Sneaky' }), res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /already uses that Maps link/);
  assert.equal(fetched, false);
  assert.equal(store.get(ID).name, 'Old Name');
  assert.equal(store.get(ID).maps_url, 'https://maps.app.goo.gl/OldLink1');
});

test('PATCH re-fetch failure -> 502, old info kept, nothing saved', async () => {
  const { query, store, calls } = fakeDb();
  const handler = createHandler({
    query, env: {},
    fetchMeta: async () => { throw new Error('Maps page HTTP 403'); },
  });
  const res = mockResponse();
  await handler(patch({
    id: ID, maps_url: 'https://maps.app.goo.gl/NewLink2', name: 'Manual Too',
  }), res);
  assert.equal(res.statusCode, 502);
  assert.match(res.body.error, /nothing was changed/);
  assert.equal(store.get(ID).name, 'Old Name');
  assert.ok(!calls.some((c) => c.sql.includes('UPDATE lucknow_pov.places')));
});

test('PATCH honeypot silently drops, rate limit 429s, unknown id 404s', async () => {
  const botDb = fakeDb();
  const botHandler = createHandler({ query: botDb.query, fetchMeta: fetchedMeta, env: {} });
  const bot = mockResponse();
  await botHandler(patch({ id: ID, name: 'Spam', website: 'spam.example' }), bot);
  assert.equal(bot.statusCode, 200);
  assert.equal(bot.body.place, undefined);
  assert.equal(botDb.store.get(ID).name, 'Old Name');

  const limitedDb = fakeDb({ rateCounts: { last_hour: '10', last_day: '10' } });
  const limitedHandler = createHandler({ query: limitedDb.query, fetchMeta: fetchedMeta, env: {} });
  const limited = mockResponse();
  await limitedHandler(patch({ id: ID, name: 'New' }), limited);
  assert.equal(limited.statusCode, 429);
  assert.equal(limitedDb.store.get(ID).name, 'Old Name');

  const { query } = fakeDb();
  const handler = createHandler({ query, fetchMeta: fetchedMeta, env: {} });
  const missing = mockResponse();
  await handler(patch({ id: OTHER_ID, name: 'Ghost' }), missing);
  assert.equal(missing.statusCode, 404);
});

test('parseEditInput / mergeEdit precedence units', () => {
  assert.match(parseEditInput({ name: '' }).error, /name cannot be empty/);
  const { edits, image } = parseEditInput({ note: '', category: ' Chai ' });
  assert.deepEqual(edits, { note: null, category: 'Chai' });
  const merged = mergeEdit(baseRow(), edits, image, null);
  assert.equal(merged.note, null);
  assert.equal(merged.category, 'Chai');
  assert.equal(merged.name, 'Old Name');
  assert.equal(merged.replace_image_data, false); // logo bytes untouched
});

test('buildEditPayload sends only changed fields', () => {
  const place = {
    id: ID, name: 'Old Name', category: 'Food', note: 'old note',
    address: null, maps_url: 'https://maps.app.goo.gl/OldLink1',
    image_url: 'https://lh3.googleusercontent.com/old.jpg',
  };
  const unchanged = {
    name: 'Old Name', category: 'Food', note: 'old note', address: '',
    maps_url: 'https://maps.app.goo.gl/OldLink1', image_url: '',
  };
  assert.equal(buildEditPayload(place, unchanged), null);
  assert.deepEqual(
    buildEditPayload(place, { ...unchanged, category: 'Chai', note: '' }),
    { id: ID, category: 'Chai', note: '' },
  );
  assert.deepEqual(
    buildEditPayload(place, { ...unchanged, image_url: 'https://example.com/l.png' }),
    { id: ID, image_url: 'https://example.com/l.png' },
  );
});

test('fetchMapsMeta: bare "Google Maps" og:title falls back to URL name', async () => {
  const fetchImpl = async () => new Response(
    '<meta property="og:title" content="Google Maps">', { status: 200 },
  );
  const meta = await fetchMapsMeta(
    'https://www.google.com/maps/place/Test+Place+Two/@26.85,80.95,17z', fetchImpl,
  );
  assert.equal(meta.name, 'Test Place Two');
  assert.equal(meta.latitude, 26.85);
});

import { mapVisibleFromStorage } from '../app.js';

test('map toggle preference: shown by default, hidden only when stored 0', () => {
  assert.equal(mapVisibleFromStorage(null), true);
  assert.equal(mapVisibleFromStorage('1'), true);
  assert.equal(mapVisibleFromStorage('0'), false);
  assert.equal(mapVisibleFromStorage('garbage'), true);
});
