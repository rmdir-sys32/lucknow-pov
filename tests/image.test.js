import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateImageUrl, extractGooglePhotoUrl, sniffImageType, decodeUpload,
  validateLogoLink, fetchImageFromUrl, isPrivateIp, MAX_UPLOAD_BYTES,
} from '../lib/image.js';
import { parseMeta, fetchMapsMeta } from '../lib/maps.js';
import { createHandler, parseImageInput } from '../api/places.js';
import { createImageHandler } from '../api/image.js';

// The exact shape of Alien's McDonald row: a Maps page URL pasted/stored
// as image_url, embedding the real lh3 photo in data=.
const MCDONALD_PAGE_URL =
  "https://www.google.com/maps/place/McDonald's+-+Summit+Building,+Lucknow/" +
  '@26.864905,81.0120435,3a,75y,90t/data=!3m8!1e2!3m6!1sCIHM0ogKEICAgMCY8JehuQE!2e10!3e12' +
  '!6shttps:%2F%2Flh3.googleusercontent.com%2Fgps-cs-s%2FALf8eb7eqk3cBNzvH11Z8h1VyjXLda3cSlSjS029yl9oRE4d4eWrlK8' +
  '%3Dw203-h270-k-no!7i3072!8i4096';

test('extractGooglePhotoUrl pulls the lh3 photo out of a Maps page URL', () => {
  const photo = extractGooglePhotoUrl(MCDONALD_PAGE_URL);
  assert.ok(photo.startsWith('https://lh3.googleusercontent.com/gps-cs-s/ALf8eb7'));
  assert.ok(photo.endsWith('=w800-h800-k-no')); // upsized from w203-h270
  assert.equal(extractGooglePhotoUrl('https://maps.app.goo.gl/AbC123'), null);
  assert.equal(extractGooglePhotoUrl(null), null);
});

test('validateImageUrl: Maps page URL becomes its photo, or is rejected', () => {
  assert.ok(validateImageUrl(MCDONALD_PAGE_URL).url.includes('lh3.googleusercontent.com'));
  for (const page of [
    'https://www.google.com/maps/place/Somewhere/@26.85,80.94,17z',
    'https://maps.app.goo.gl/AbC123',
    'https://example.com/about.html',
    'https://example.com/logo.svg',
    'http://example.com/logo.png',
  ]) {
    assert.ok(validateImageUrl(page).error, page);
  }
});

test('validateImageUrl accepts direct images and CDN URLs', () => {
  for (const img of [
    'https://example.com/logo.png',
    'https://cdn.example.com/assets/logo',
    'https://lh3.googleusercontent.com/gps-cs-s/abc=w800-h800-k-no',
    'https://images.example.com/photo.jpeg?v=2',
  ]) {
    assert.equal(validateImageUrl(img).url, img, img);
  }
});

// Second live case: Alien's "Mini Ladakh" row stored this River front
// page URL as image_url, embedding a grass-cs photo at =w114-h86-k-no.
const RIVERFRONT_PAGE_URL =
  'https://www.google.com/maps/place/River+front/@26.8434991,80.9703185,3a,75y,90t/data=' +
  '!3m8!1e2!3m6!1sCIHM0ogKEICAgID-example!2e10!3e12' +
  '!6shttps:%2F%2Flh3.googleusercontent.com%2Fgrass-cs%2FAL4_8WgwiJ_gsT5k3zkICpUJBuM1jxODxGy6jQ_bHsm9rPAOhlKhp4RBU4gwpaJZ_iE8RiORXOGtil1Kw42gQKvTrvs4fA6mO6Mr66whx-9kHFUArt1VeWAU5_PZTHmqoLZ8q52fUOFBKtNv2vGi' +
  '%3Dw114-h86-k-no!7i4032!8i3024';

test('extractGooglePhotoUrl: River front grass-cs shape (Mini Ladakh case)', () => {
  const photo = extractGooglePhotoUrl(RIVERFRONT_PAGE_URL);
  assert.ok(photo.startsWith('https://lh3.googleusercontent.com/grass-cs/AL4_8Wgw'));
  assert.ok(photo.endsWith('=w800-h800-k-no'));
  assert.ok(validateImageUrl(RIVERFRONT_PAGE_URL).url.includes('/grass-cs/'));
});

test('fetchMapsMeta prefers the embedded lh3 photo over og:image', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('maps.app.goo.gl')) {
      return new Response(null, {
        status: 302, headers: { location: RIVERFRONT_PAGE_URL },
      });
    }
    return new Response(
      '<meta property="og:title" content="River front · Lucknow">' +
      '<meta property="og:image" content="https://www.google.com/maps/place/River+front/@26.84,80.97,17z">',
      { status: 200 },
    );
  };
  const meta = await fetchMapsMeta('https://maps.app.goo.gl/oQ9yjtDBLmQFQVKi8', fetchImpl);
  assert.ok(meta.image_url.includes('lh3.googleusercontent.com/grass-cs/'));
  assert.ok(!meta.image_url.includes('google.com/maps'));
  assert.equal(meta.latitude, 26.8434991);
});

test('parseMeta never stores a Maps page URL as the image', () => {
  const meta = parseMeta(`<meta property="og:image" content="${MCDONALD_PAGE_URL}">`);
  assert.ok(meta.image_url.includes('lh3.googleusercontent.com'));
  const bare = parseMeta(
    '<meta property="og:image" content="https://www.google.com/maps/place/X/@26.85,80.94,17z">',
  );
  assert.equal(bare.image_url, null);
});

// 1x1 transparent PNG.
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

test('sniffImageType reads magic bytes, not names', () => {
  assert.equal(sniffImageType(PNG_1PX), 'image/png');
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('GIF89a' + '\0'.repeat(10))), 'image/gif');
  assert.equal(sniffImageType(Buffer.from('RIFF\0\0\0\0WEBP')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(sniffImageType(Buffer.from('<html><script>alert(1)</script>')), null);
});

test('decodeUpload accepts a real PNG, rejects SVG/HTML/oversize', () => {
  const ok = decodeUpload({ data: PNG_1PX.toString('base64') });
  assert.equal(ok.contentType, 'image/png');
  assert.ok(ok.bytes.equals(PNG_1PX));
  const dataUrl = decodeUpload({ data: `data:image/png;base64,${PNG_1PX.toString('base64')}` });
  assert.equal(dataUrl.contentType, 'image/png');

  assert.match(decodeUpload({ data: Buffer.from('<svg onload=alert(1)>').toString('base64') }).error,
    /only PNG/);
  const big = Buffer.concat([PNG_1PX, Buffer.alloc(MAX_UPLOAD_BYTES)]);
  assert.match(decodeUpload({ data: big.toString('base64') }).error, /too large/);
  assert.ok(decodeUpload({ data: 'not!!base64' }).error);
  assert.ok(decodeUpload({}).error);
});

function mockResponse() {
  return {
    statusCode: null, body: null, headers: {}, sent: null,
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
    send(payload) { this.sent = payload; return this; },
  };
}

function fakeDb() {
  const calls = [];
  const query = async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('rate_limits') && sql.includes('SELECT')) {
      return [{ last_hour: 0, last_day: 0 }];
    }
    if (sql.includes('INSERT INTO lucknow_pov.places')) {
      return [{
        id: params[0], name: params[1], maps_url: params[2], image_url: params[3],
        category: params[6], note: params[7], address: params[8],
        latitude: params[9], longitude: params[10],
      }];
    }
    if (sql.trimStart().startsWith('SELECT') && sql.includes('image_source')) {
      return params[0] === 'f8ef8309-27d5-4edc-a348-48cda8a17df3'
        ? [{
            id: params[0], name: 'McDonald', category: 'Food', note: 'Buddy Meal',
            address: null, maps_url: 'https://maps.app.goo.gl/5TqdnDmHRuTc4jW18',
            image_url: 'https://lh3.googleusercontent.com/old.jpg',
            image_content_type: null, image_source: 'fetched',
            latitude: 26.864905, longitude: 81.0120435,
          }]
        : [];
    }
    if (sql.includes('UPDATE lucknow_pov.places')) {
      // params: name, maps_url, image_url, category, note, address, lat,
      // lng, content_type, source, replace_bytes, bytea, id
      return params[12] === 'f8ef8309-27d5-4edc-a348-48cda8a17df3'
        ? [{ id: params[12], name: params[0], image_url: params[2], category: params[3] }]
        : [];
    }
    return [];
  };
  return { query, calls };
}

const stubMeta = async () => ({
  name: 'Fetched', image_url: 'https://lh3.googleusercontent.com/fetched.jpg',
  address: null, latitude: 26.85, longitude: 80.94,
});
const post = (body) => ({ method: 'POST', body, headers: { 'x-forwarded-for': '203.0.113.7' } });
const patch = (body) => ({ method: 'PATCH', body, headers: { 'x-forwarded-for': '203.0.113.7' } });

test('POST with uploaded logo stores bytes and points image_url at /api/image', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({ query, fetchMeta: stubMeta, env: {} });
  const res = mockResponse();
  await handler(post({
    maps_url: 'https://maps.app.goo.gl/AbC123',
    image_upload: { data: PNG_1PX.toString('base64') },
  }), res);
  assert.equal(res.statusCode, 201);
  assert.match(res.body.place.image_url, /^\/api\/image\?id=[0-9a-f-]{36}&v=\d+$/);
  const insert = calls.find((c) => c.sql.includes('INSERT INTO lucknow_pov.places'));
  assert.ok(insert.sql.includes('image_data'));
  assert.ok(insert.params[4].startsWith('\\x89504e47')); // PNG magic as bytea hex
  assert.equal(insert.params[5], 'image/png');
  assert.ok(!JSON.stringify(res.body).includes('89504e47')); // bytes not returned
});

test('POST rejects a Maps page URL pasted as image, extracts embedded photo', async () => {
  const { query } = fakeDb();
  const handler = createHandler({
    query, fetchMeta: stubMeta, env: {},
    fetchImage: async (url) => url.includes('lh3.googleusercontent.com')
      ? { bytes: PNG_1PX, contentType: 'image/png' }
      : { error: 'unexpected fetch' },
  });
  const bad = mockResponse();
  await handler(post({
    maps_url: 'https://maps.app.goo.gl/AbC123',
    image_url: 'https://www.google.com/maps/place/X/@26.85,80.94,17z',
  }), bad);
  assert.equal(bad.statusCode, 400);
  assert.match(bad.body.error, /Maps page link/);

  const good = mockResponse();
  await handler(post({
    maps_url: 'https://maps.app.goo.gl/AbC123',
    image_url: MCDONALD_PAGE_URL,
  }), good);
  assert.equal(good.statusCode, 201);
  assert.match(good.body.place.image_url, /^\/api\/image\?id=/); // extracted photo stored
});

test('PATCH changes a logo by upload or URL, with guards', async () => {
  const { query, calls } = fakeDb();
  const handler = createHandler({
    query, fetchMeta: stubMeta, env: {},
    fetchImage: async () => ({ bytes: PNG_1PX, contentType: 'image/png' }),
  });
  const id = 'f8ef8309-27d5-4edc-a348-48cda8a17df3';

  const byUpload = mockResponse();
  await handler(patch({ id, image_upload: { data: PNG_1PX.toString('base64') } }), byUpload);
  assert.equal(byUpload.statusCode, 200);
  assert.match(byUpload.body.place.image_url, /^\/api\/image\?id=/);
  const update = calls.find((c) => c.sql.includes('UPDATE lucknow_pov.places'));
  assert.ok(update.params[11].startsWith('\\x89504e47'));
  assert.equal(update.params[8], 'image/png');
  assert.equal(update.params[9], 'upload');

  const byUrl = mockResponse();
  await handler(patch({ id, image_url: 'https://example.com/logo.png' }), byUrl);
  assert.equal(byUrl.statusCode, 200);
  // Pasted link is fetched + stored, never hotlinked.
  assert.match(byUrl.body.place.image_url, /^\/api\/image\?id=/);
  const urlUpdate = calls.filter((c) => c.sql.includes('UPDATE lucknow_pov.places')).at(-1);
  assert.equal(urlUpdate.params[9], 'url');
  assert.ok(urlUpdate.params[11].startsWith('\\x89504e47'));

  const bot = mockResponse();
  await handler(patch({ id, image_url: 'https://example.com/x.png', website: 'spam' }), bot);
  assert.equal(bot.statusCode, 200);
  assert.equal(bot.body.place, undefined); // honeypot silent drop

  const missing = mockResponse();
  await handler(patch({
    id: '00000000-0000-4000-8000-000000000000',
    image_url: 'https://example.com/logo.png',
  }), missing);
  assert.equal(missing.statusCode, 404);

  const svg = mockResponse();
  await handler(patch({ id, image_upload: { data: Buffer.from('<svg/>').toString('base64') } }), svg);
  assert.equal(svg.statusCode, 400);

  const empty = mockResponse();
  await handler(patch({ id }), empty);
  assert.equal(empty.statusCode, 400);
});

test('parseImageInput: upload wins over URL', () => {
  const parsed = parseImageInput({
    image_upload: { data: PNG_1PX.toString('base64') },
    image_url: 'https://example.com/logo.png',
  });
  assert.equal(parsed.upload.contentType, 'image/png');
  assert.equal(parsed.imageUrl, null);
});

test('GET /api/image serves stored bytes with safe headers', async () => {
  const query = async (sql, params) => {
    assert.ok(sql.includes("encode(image_data, 'hex')"));
    return params[0] === 'f8ef8309-27d5-4edc-a348-48cda8a17df3'
      ? [{ hex: PNG_1PX.toString('hex'), image_content_type: 'image/png' }]
      : [];
  };
  const handler = createImageHandler({ query });

  const res = mockResponse();
  await handler({
    method: 'GET',
    url: '/api/image?id=f8ef8309-27d5-4edc-a348-48cda8a17df3&v=1',
    headers: {},
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['Content-Type'], 'image/png');
  assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
  assert.match(res.headers['Cache-Control'], /immutable/);
  assert.ok(res.sent.equals(PNG_1PX));

  const missing = mockResponse();
  await handler({
    method: 'GET',
    url: '/api/image?id=00000000-0000-4000-8000-000000000000',
    headers: {},
  }, missing);
  assert.equal(missing.statusCode, 404);

  const badId = mockResponse();
  await handler({ method: 'GET', url: '/api/image?id=../../etc', headers: {} }, badId);
  assert.equal(badId.statusCode, 400);
});


test('validateLogoLink: http/https only, private hosts rejected', () => {
  assert.ok(validateLogoLink('https://example.com/logo.png').url);
  assert.ok(validateLogoLink('http://example.com/logo.png').url);
  for (const bad of [
    'https://localhost/logo.png', 'https://127.0.0.1/logo.png',
    'https://192.168.1.5/logo.png', 'https://10.0.0.2/logo.png',
    'https://[::1]/logo.png', 'https://intranet/logo.png',
    'ftp://example.com/logo.png', 'https://example.com/logo.svg',
    'https://user:pass@example.com/logo.png',
  ]) assert.ok(validateLogoLink(bad).error, bad);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(isPrivateIp('172.16.0.1'), true);
});

test('fetchImageFromUrl: stores bytes, guards redirects/DNS/type/size', async () => {
  const publicDns = async () => [{ address: '93.184.216.34' }];
  const okFetch = async () => new Response(PNG_1PX, {
    status: 200, headers: { 'content-type': 'image/png' },
  });
  const ok = await fetchImageFromUrl('https://example.com/logo.png', okFetch, publicDns);
  assert.equal(ok.contentType, 'image/png');
  assert.ok(ok.bytes.equals(PNG_1PX));

  const privateDns = async () => [{ address: '127.0.0.1' }];
  assert.ok((await fetchImageFromUrl('https://example.com/logo.png', okFetch, privateDns)).error);

  const redirectPrivate = async () => new Response(null, {
    status: 302, headers: { location: 'https://127.0.0.1/secret.png' },
  });
  assert.ok((await fetchImageFromUrl('https://example.com/logo.png', redirectPrivate, publicDns)).error);

  const htmlFetch = async () => new Response('<html></html>', {
    status: 200, headers: { 'content-type': 'text/html' },
  });
  assert.ok((await fetchImageFromUrl('https://example.com/logo.png', htmlFetch, publicDns)).error);

  const svgFetch = async () => new Response('<svg></svg>', {
    status: 200, headers: { 'content-type': 'image/svg+xml' },
  });
  assert.ok((await fetchImageFromUrl('https://example.com/logo', svgFetch, publicDns)).error);

  const bigFetch = async () => new Response(Buffer.alloc(MAX_UPLOAD_BYTES + 1), {
    status: 200, headers: { 'content-type': 'image/png' },
  });
  assert.ok((await fetchImageFromUrl('https://example.com/big.png', bigFetch, publicDns)).error);

  const missingFetch = async () => new Response('nope', { status: 404 });
  assert.ok((await fetchImageFromUrl('https://example.com/x.png', missingFetch, publicDns)).error);
});
