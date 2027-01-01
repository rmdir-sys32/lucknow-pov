import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateMapsUrl, parseMeta, placeNameFromUrl, coordsFromUrl, fetchMapsMeta,
} from '../lib/maps.js';
import { createHandler, hashIp } from '../api/places.js';
import { filterPlaces, categoryCounts, placesWithCoords } from '../app.js';
import { inLucknow } from '../lib/geocode.js';

// --- Maps URL allowlist (SSRF guard) ------------------------------------
test('accepts real Google Maps links', () => {
  for (const url of [
    'https://maps.app.goo.gl/AbC123xYz',
    'https://goo.gl/maps/AbC123',
    'https://www.google.com/maps/place/Tunday+Kabab/@26.85,80.94,17z',
    'https://google.co.in/maps/search/biryani+lucknow',
    'https://maps.google.com/?q=26.8467,80.9462',
    'https://maps.google.co.in/maps/place/X',
  ]) {
    assert.ok(validateMapsUrl(url), url);
  }
});

test('rejects non-Maps and unsafe URLs', () => {
  for (const url of [
    'https://example.com/maps/place/X',
    'https://www.google.com/search?q=maps',
    'https://goo.gl/AbC123', // general shortener, not /maps
    'http://maps.app.goo.gl/AbC123', // not https
    'https://maps.app.goo.gl.evil.com/AbC123',
    'https://evilgoogle.com/maps/place/X',
    'https://user:pass@maps.app.goo.gl/AbC123',
    'https://maps.app.goo.gl:8443/AbC123',
    'javascript:alert(1)',
    'not a url',
    '',
    null,
  ]) {
    assert.equal(validateMapsUrl(url), null, String(url));
  }
});

// --- meta / name / coords extraction -------------------------------------
const FIXTURE_HTML = `<!doctype html><html><head>
<meta content="https://lh3.googleusercontent.com/p/photo=w1200?x=1&amp;y=2" property="og:image">
<meta property="og:title" content="Sharma Ji Ki Chai · Hazratganj, Lucknow">
<meta name="twitter:image" content="https://example.com/twitter.jpg">
</head><body>hi</body></html>`;

test('parseMeta reads og:image (either attr order) and splits og:title', () => {
  const meta = parseMeta(FIXTURE_HTML);
  assert.equal(meta.image_url, 'https://lh3.googleusercontent.com/p/photo=w1200?x=1&y=2');
  assert.equal(meta.name, 'Sharma Ji Ki Chai');
  assert.equal(meta.address, 'Hazratganj, Lucknow');
});

test('parseMeta strips "- Google Maps" and rejects non-https images', () => {
  const meta = parseMeta(
    '<meta property="og:title" content="Some Place - Google Maps">' +
    '<meta property="og:image" content="http://insecure.example/x.jpg">',
  );
  assert.equal(meta.name, 'Some Place');
  assert.equal(meta.image_url, null);
});

test('placeNameFromUrl decodes /maps/place/<name>', () => {
  assert.equal(
    placeNameFromUrl('https://www.google.com/maps/place/Tunday+Kabab/@26.85,80.94,17z'),
    'Tunday Kabab',
  );
  assert.equal(placeNameFromUrl('https://www.google.com/maps/search/chai'), null);
});

test('coordsFromUrl prefers the !3d/!4d pin over the @ centre', () => {
  const url = 'https://www.google.com/maps/place/X/@26.80,80.90,17z/data=!3d26.8467!4d80.9462';
  assert.deepEqual(coordsFromUrl(url), { latitude: 26.8467, longitude: 80.9462 });
  assert.deepEqual(
    coordsFromUrl('https://www.google.com/maps/@26.8467,80.9462,12z'),
    { latitude: 26.8467, longitude: 80.9462 },
  );
  assert.deepEqual(
    coordsFromUrl('https://maps.google.com/?q=26.8467,80.9462'),
    { latitude: 26.8467, longitude: 80.9462 },
  );
  assert.equal(coordsFromUrl('https://maps.app.goo.gl/AbC123'), null);
  assert.equal(coordsFromUrl('https://www.google.com/maps/@999,999,12z'), null);
});

test('fetchMapsMeta follows allowlisted redirects, blocks escaping ones', async () => {
  const okFetch = async (url) => {
    if (url.includes('maps.app.goo.gl')) {
      return new Response(null, {
        status: 302,
        headers: { location: 'https://www.google.com/maps/place/Test+Place/@26.8467,80.9462,17z' },
      });
    }
    return new Response(FIXTURE_HTML, { status: 200 });
  };
  const meta = await fetchMapsMeta('https://maps.app.goo.gl/AbC123', okFetch);
  assert.equal(meta.name, 'Sharma Ji Ki Chai');
  assert.equal(meta.latitude, 26.8467);

  const evilFetch = async () => new Response(null, {
    status: 302, headers: { location: 'https://169.254.169.254/latest/meta-data/' },
  });
  await assert.rejects(
    () => fetchMapsMeta('https://maps.app.goo.gl/AbC123', evilFetch),
    /outside Google Maps/,
  );
});

// --- API handler -----------------------------------------------------------
function mockResponse() {
  return {
    statusCode: null, body: null, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

function fakeDb({ rateCounts = { last_hour: 0, last_day: 0 }, duplicate = false } = {}) {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('rate_limits') && sql.includes('SELECT')) return [rateCounts];
    if (sql.includes('INSERT INTO lucknow_pov.places')) {
      return duplicate ? [] : [{
        id: params[0], name: params[1], maps_url: params[2], image_url: params[3],
        category: params[6], note: params[7], address: params[8],
        latitude: params[9], longitude: params[10],
      }];
    }
    if (sql.includes('UPDATE lucknow_pov.places')) {
      return [{
        id: params[0], name: 'Existing', image_url: params[1],
        category: 'Food', note: null, maps_url: 'https://maps.app.goo.gl/AbC123',
      }];
    }
    if (sql.includes('WHERE maps_url')) return [{ id: 'existing', maps_url: params[0] }];
    return [];
  };
  return { query, calls };
}

const post = (body) => ({
  method: 'POST', body, headers: { 'x-forwarded-for': '203.0.113.7' },
});
const stubMeta = async () => ({
  name: 'Fetched Name', image_url: 'https://img.example/x.jpg',
  address: 'Hazratganj', latitude: 26.8467, longitude: 80.9462,
});

test('POST is public: no password needed, category and note stay separate', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler(post({
    maps_url: 'https://maps.app.goo.gl/AbC123', category: 'Chai', note: 'best kulhad',
  }), res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.place.category, 'Chai');
  assert.equal(res.body.place.note, 'best kulhad');
  assert.equal(res.body.place.name, 'Fetched Name');
  const insert = calls.find((c) => c.sql.includes('INSERT INTO lucknow_pov.places'));
  assert.match(insert.sql, /category, note/); // separate columns
  assert.ok(calls.some((c) => c.sql.includes('INSERT INTO lucknow_pov.rate_limits')));
});

test('POST defaults category to Food and manual name/image win', async () => {
  const { query, calls } = fakeDb();
  const png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082', 'hex');
  const handler = createHandler({
    query, fetchMeta: stubMeta, env: {},
    fetchImage: async () => ({ bytes: png, contentType: 'image/png' }),
  });
  const res = mockResponse();
  await handler(post({
    maps_url: 'https://maps.app.goo.gl/AbC123',
    name: 'My Name', image_url: 'https://mine.example/y.jpg',
  }), res);
  assert.equal(res.body.place.category, 'Food');
  assert.equal(res.body.place.name, 'My Name');
  // Pasted logo link wins over fetched photo and is stored, not hotlinked.
  assert.match(res.body.place.image_url, /^\/api\/image\?id=/);
  const insert = calls.find((c) => c.sql.includes('INSERT INTO lucknow_pov.places'));
  assert.equal(insert.params[11], 'url');
});

test('POST still saves when the Maps fetch fails (no photo)', async () => {
  const { query } = fakeDb();
  const handler = createHandler({
    query, env: {},
    fetchMeta: async () => { throw new Error('boom'); },
  });
  const res = mockResponse();
  await handler(post({ maps_url: 'https://maps.app.goo.gl/AbC123' }), res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.place.image_url, null);
  assert.equal(res.body.place.name, 'Unnamed place');
});

test('POST rejects non-Maps URLs and honeypot fills without inserting', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });

  const bad = mockResponse();
  await handler(post({ maps_url: 'https://example.com/place' }), bad);
  assert.equal(bad.statusCode, 400);

  const bot = mockResponse();
  await handler(post({ maps_url: 'https://maps.app.goo.gl/AbC123', website: 'spam.example' }), bot);
  assert.equal(bot.statusCode, 201); // silent drop, looks like success
  assert.equal(bot.body.place, undefined);

  assert.ok(!calls.some((c) => c.sql.includes('INSERT INTO lucknow_pov.places')));
});

test('POST duplicate maps_url -> 409 with the existing place', async () => {
  const { query } = fakeDb({ duplicate: true });
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler(post({ maps_url: 'https://maps.app.goo.gl/AbC123' }), res);
  assert.equal(res.statusCode, 409);
  assert.equal(res.body.place.id, 'existing');
});

test('POST rate limit -> friendly 429, nothing inserted', async () => {
  const { query, calls } = fakeDb({ rateCounts: { last_hour: '10', last_day: '12' } });
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler(post({ maps_url: 'https://maps.app.goo.gl/AbC123' }), res);
  assert.equal(res.statusCode, 429);
  assert.match(res.body.error, /too many/);
  assert.ok(!calls.some((c) => c.sql.includes('INSERT INTO lucknow_pov.places')));
});

test('hashIp is stable, secret-dependent, and not the raw IP', () => {
  assert.equal(hashIp('203.0.113.7', 's1'), hashIp('203.0.113.7', 's1'));
  assert.notEqual(hashIp('203.0.113.7', 's1'), hashIp('203.0.113.7', 's2'));
  assert.ok(!hashIp('203.0.113.7', 's1').includes('203'));
});

test('GET returns places and never selects ip_hash', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler({ method: 'GET', headers: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { places: [] });
  assert.ok(!calls[0].sql.includes('ip_hash'));
  assert.ok(!calls[0].sql.includes('image_data')); // bytes never in the list
});

// --- frontend helpers (filter + marker sync inputs) -----------------------
const SAMPLE = [
  { id: '1', name: 'Chai Point', category: 'Chai', note: 'kulhad', latitude: 26.85, longitude: 80.94 },
  { id: '2', name: 'Biryani House', category: 'Food', note: 'dum', latitude: null, longitude: null },
  { id: '3', name: 'River View', category: 'Viewpoints', note: 'sunset chai', latitude: 26.86, longitude: 80.95 },
];

test('filterPlaces matches search across fields and category exactly', () => {
  assert.equal(filterPlaces(SAMPLE, { search: 'chai' }).length, 2);
  assert.deepEqual(
    filterPlaces(SAMPLE, { category: 'Food' }).map((p) => p.id), ['2'],
  );
  assert.equal(filterPlaces(SAMPLE, { search: 'zzz' }).length, 0);
});

test('categoryCounts and placesWithCoords drive chips and pins', () => {
  assert.deepEqual(categoryCounts(SAMPLE), [
    { category: 'Chai', count: 1 },
    { category: 'Food', count: 1 },
    { category: 'Viewpoints', count: 1 },
  ]);
  // Only places with coordinates get pins; the rest still render as cards.
  assert.deepEqual(placesWithCoords(SAMPLE).map((p) => p.id), ['1', '3']);
  assert.deepEqual(
    placesWithCoords(filterPlaces(SAMPLE, { category: 'Food' })), [],
  );
});

test('parseMeta drops generic Maps icon and signed staticmap og:images', () => {
  for (const img of [
    'https://www.google.com/maps/about/images/icons/maps_512dp.png',
    'https://maps.google.com/maps/api/staticmap?center=26.85,80.94&key=x',
  ]) {
    const meta = parseMeta(`<meta property="og:image" content="${img}">`);
    assert.equal(meta.image_url, null, img);
  }
});

test('POST geocodes a pin when the Maps link has no coordinates', async () => {
  const { query } = fakeDb();
  const handler = createHandler({
    query, env: {},
    fetchMeta: async () => ({
      name: 'Share Link Place', image_url: 'https://lh3.googleusercontent.com/p.jpg',
      address: 'Hazratganj, Lucknow', latitude: null, longitude: null,
    }),
    geocode: async () => ({ latitude: 26.85, longitude: 80.94 }),
  });
  const res = mockResponse();
  await handler(post({ maps_url: 'https://maps.app.goo.gl/AbC123' }), res);
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.place.latitude, 26.85);
  assert.equal(res.body.place.image_url, 'https://lh3.googleusercontent.com/p.jpg');
});

test('inLucknow bounds the geocode acceptance box', () => {
  assert.ok(inLucknow(26.8467, 80.9462));
  assert.ok(!inLucknow(28.6139, 77.209)); // Delhi match rejected
});

import { haversineKm, nearestUnvisited, sortPlaces, isLuxury } from '../app.js';

test('haversineKm: Lucknow centre to Hazratganj-ish point is ~1 km scale', () => {
  const km = haversineKm({ lat: 26.8467, lng: 80.9462 }, { lat: 26.855, lng: 80.94 });
  assert.ok(km > 0.5 && km < 2, String(km));
  assert.equal(haversineKm({ lat: 26.8467, lng: 80.9462 }, { lat: 26.8467, lng: 80.9462 }), 0);
});

test('nearestUnvisited chains nearest-first and skips visited/no-coords', () => {
  const tour = [
    { id: 'far', latitude: 26.90, longitude: 80.99 },
    { id: 'near', latitude: 26.85, longitude: 80.95 },
    { id: 'mid', latitude: 26.87, longitude: 80.96 },
    { id: 'nopin', latitude: null, longitude: null },
  ];
  const origin = { lat: 26.8467, lng: 80.9462 };
  assert.equal(nearestUnvisited(tour, origin).place.id, 'near');
  assert.equal(nearestUnvisited(tour, origin, new Set(['near'])).place.id, 'mid');
  assert.equal(
    nearestUnvisited(tour, origin, new Set(['near', 'mid', 'far'])), null,
  );
  // excludeId: from the selected place, do not return itself
  assert.equal(
    nearestUnvisited(tour, { lat: 26.85, lng: 80.95 }, new Set(), 'near').place.id, 'mid',
  );
});

test('sortPlaces: name, category, closest (no-coords last), newest', () => {
  const list = [
    { id: '1', name: 'Zebra Chai', category: 'Chai', latitude: 26.90, longitude: 80.99, created_at: '2027-01-01' },
    { id: '2', name: 'Alpha Cafe', category: 'Luxury Cafes', latitude: null, longitude: null, created_at: '2027-01-03' },
    { id: '3', name: 'Mid Biryani', category: 'Food', latitude: 26.85, longitude: 80.95, created_at: '2027-01-02' },
  ];
  assert.deepEqual(sortPlaces(list, 'name').map((p) => p.id), ['2', '3', '1']);
  assert.deepEqual(sortPlaces(list, 'category').map((p) => p.id), ['1', '3', '2']);
  assert.deepEqual(sortPlaces(list, 'closest').map((p) => p.id), ['3', '1', '2']);
  assert.deepEqual(sortPlaces(list, 'newest').map((p) => p.id), ['2', '3', '1']);
  assert.ok(isLuxury(list[1]) && !isLuxury(list[0]));
});

import { mainGridPlaces } from '../app.js';
test('main grid: luxury cafes only in their section, not duplicated below', () => {
  const places = [
    { name: 'Fancy', category: 'Luxury Cafes', note: 'latte' },
    { name: 'Dhaba', category: 'Food', note: 'latte' },
    { name: 'Chai Point', category: 'Chai', note: '' },
  ];
  assert.deepEqual(mainGridPlaces(places).map((p) => p.name), ['Dhaba', 'Chai Point']);
  assert.deepEqual(
    mainGridPlaces(places, { search: 'latte' }).map((p) => p.name), ['Dhaba']);
  // Explicit Luxury Cafes filter shows them in the grid.
  assert.deepEqual(
    mainGridPlaces(places, { category: 'Luxury Cafes' }).map((p) => p.name), ['Fancy']);
  assert.deepEqual(
    mainGridPlaces(places, { category: 'Food' }).map((p) => p.name), ['Dhaba']);
});

import { editButtonsVisibleFromStorage } from '../app.js';

test('editButtonsVisibleFromStorage: shown unless explicitly hidden', () => {
  assert.equal(editButtonsVisibleFromStorage(null), true);
  assert.equal(editButtonsVisibleFromStorage('1'), true);
  assert.equal(editButtonsVisibleFromStorage('0'), false);
});

const del = (body) => ({
  method: 'DELETE', body, headers: { 'x-forwarded-for': '203.0.113.7' },
});
const UUID = '123e4567-e89b-12d3-a456-426614174000';

test('DELETE removes the row, records rate limit, returns deleted place', async () => {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('rate_limits') && sql.includes('SELECT')) {
      return [{ last_hour: 0, last_day: 0 }];
    }
    if (sql.includes('DELETE FROM lucknow_pov.places')) {
      return [{ id: params[0], name: 'Throwaway' }];
    }
    return [];
  };
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler(del({ id: UUID }), res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.deleted, { id: UUID, name: 'Throwaway' });
  const deletion = calls.find((c) => c.sql.includes('DELETE FROM lucknow_pov.places'));
  assert.deepEqual(deletion.params, [UUID]);
  assert.ok(calls.some((c) => c.sql.includes('INSERT INTO lucknow_pov.rate_limits')));
});

test('DELETE validates id, 404s unknown, honeypot and rate limit guard', async () => {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('rate_limits') && sql.includes('SELECT')) {
      return [{ last_hour: 0, last_day: 0 }];
    }
    return []; // delete matches nothing
  };
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });

  const bad = mockResponse();
  await handler(del({ id: 'not-a-uuid' }), bad);
  assert.equal(bad.statusCode, 400);

  const missing = mockResponse();
  await handler(del({ id: UUID }), missing);
  assert.equal(missing.statusCode, 404);

  const bot = mockResponse();
  await handler(del({ id: UUID, website: 'spam.example' }), bot);
  assert.equal(bot.statusCode, 200); // silent drop
  assert.equal(bot.body.deleted, undefined);
  // Only the 404 attempt reached the DELETE statement.
  assert.equal(
    calls.filter((c) => c.sql.includes('DELETE FROM lucknow_pov.places')).length, 1);

  const limitedHandler = createHandler({
    query: async (sql) => (sql.includes('SELECT')
      ? [{ last_hour: '10', last_day: '12' }] : []),
    fetchMeta: stubMeta, env: {},
  });
  const limited = mockResponse();
  await limitedHandler(del({ id: UUID }), limited);
  assert.equal(limited.statusCode, 429);
});
