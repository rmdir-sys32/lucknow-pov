// GET  /api/places  -> { places: [...] } newest first, public.
// POST /api/places  -> add a place from a Google Maps link.
//   Body: { maps_url, category?, note?, name?, image_url?, website? }
//   Adding is PUBLIC by Alien's choice: anyone with the link can add.
//   Abuse guards instead of a password:
//     - strict Google Maps host allowlist (SSRF guard, lib/maps.js)
//     - length caps on every field
//     - duplicate maps_url rejected with 409
//     - honeypot field (`website`): filled = bot, silently dropped
//     - per-IP rate limit in Neon (lucknow_pov.rate_limits): 10/hour, 30/day.
//       IPs are HMAC-hashed, never stored or returned raw.
//   To make adding password-only later: check a password field against an
//   env var at the top of the POST branch and add the field back to the
//   form in index.html. Small, deliberate change.
//
// Storage: Neon "Micro Projects", schema lucknow_pov, table lucknow_pov.places.
// category and note are separate columns by design.

import { createHmac } from 'node:crypto';
import { neonQuery } from '../lib/db.js';
import { validateMapsUrl, fetchMapsMeta, coordsFromUrl } from '../lib/maps.js';
import { geocodePlace } from '../lib/geocode.js';

export const PLACE_COLUMNS = [
  'id', 'name', 'maps_url', 'image_url', 'category', 'note', 'address',
  'latitude', 'longitude', 'created_at', 'updated_at',
];

const LIMITS = { category: 60, note: 1000, name: 200, image_url: 2000 };
export const RATE_LIMITS = { perHour: 10, perDay: 30 };

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const text = value.trim().slice(0, max);
  return text || null;
}

/** Client IP from Vercel's proxy headers, falling back to the socket. */
export function clientIp(request) {
  const forwarded = request.headers?.['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers?.['x-real-ip'] || request.socket?.remoteAddress || 'unknown';
}

/**
 * Hash an IP for rate limiting. HMAC keyed with the DB connection string
 * (server-only secret already in env) so the small IPv4 space cannot be
 * brute-forced back from the stored hash.
 */
export function hashIp(ip, secret = process.env.MICRO_PROJECTS_DATABASE_URL || 'lucknow-pov') {
  return createHmac('sha256', secret).update(String(ip)).digest('hex');
}

function parseBody(request) {
  if (!request.body) return {};
  if (typeof request.body === 'string') {
    try {
      return JSON.parse(request.body);
    } catch {
      return null;
    }
  }
  return request.body;
}

export function createHandler({
  query = neonQuery,
  fetchMeta = fetchMapsMeta,
  geocode = geocodePlace,
  env = process.env,
} = {}) {
  return async function handler(request, response) {
    response.setHeader('Cache-Control', 'no-store');

    if (request.method === 'GET') {
      try {
        const places = await query(
          `SELECT ${PLACE_COLUMNS.join(', ')} FROM lucknow_pov.places
           ORDER BY created_at DESC LIMIT 500`,
        );
        return response.status(200).json({ places });
      } catch (error) {
        console.error('GET /api/places failed:', error);
        return response.status(502).json({ error: 'places unavailable' });
      }
    }

    if (request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST');
      return response.status(405).json({ error: 'method not allowed' });
    }

    const body = parseBody(request);
    if (!body) return response.status(400).json({ error: 'invalid JSON body' });

    // Honeypot: real people never see/fill this field. Pretend success.
    if (typeof body.website === 'string' && body.website.trim()) {
      return response.status(201).json({ ok: true });
    }

    // --- validate input ------------------------------------------------
    const mapsUrl = validateMapsUrl(body.maps_url);
    if (!mapsUrl) {
      return response
        .status(400)
        .json({ error: 'paste a Google Maps link (maps.app.goo.gl or google.com/maps)' });
    }
    const maps_url = mapsUrl.toString();
    const category = cleanText(body.category, LIMITS.category) || 'Food';
    const note = cleanText(body.note, LIMITS.note);
    const manualName = cleanText(body.name, LIMITS.name);
    const manualImage = cleanText(body.image_url, LIMITS.image_url);
    if (manualImage && !manualImage.startsWith('https://')) {
      return response.status(400).json({ error: 'image URL must start with https://' });
    }

    // --- per-IP rate limit (before spending a Maps fetch) ---------------
    const ip_hash = hashIp(clientIp(request), env.MICRO_PROJECTS_DATABASE_URL);
    try {
      const [counts] = await query(
        `SELECT
           count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS last_hour,
           count(*) FILTER (WHERE created_at > now() - interval '1 day') AS last_day
         FROM lucknow_pov.rate_limits WHERE ip_hash = $1`,
        [ip_hash],
      );
      if (Number(counts?.last_hour) >= RATE_LIMITS.perHour ||
          Number(counts?.last_day) >= RATE_LIMITS.perDay) {
        return response.status(429).json({
          error: 'too many places added from here recently — try again in a bit',
        });
      }
    } catch (error) {
      console.error('rate limit check failed:', error);
      return response.status(502).json({ error: 'could not save the place' });
    }

    // --- best-effort details from Maps; failure never blocks saving ----
    let meta = { name: null, image_url: null, address: null, latitude: null, longitude: null };
    try {
      meta = await fetchMeta(maps_url);
    } catch (error) {
      console.error('Maps fetch failed, saving without photo:', error.message);
      const coords = coordsFromUrl(maps_url);
      if (coords) meta = { ...meta, ...coords };
    }

    // Share links carry no coordinates; geocode name+address so the
    // place still gets a map pin. Best-effort, Lucknow-box checked.
    if (meta.latitude === null && meta.name) {
      try {
        const coords = await geocode(meta.name, meta.address);
        if (coords) meta = { ...meta, ...coords };
      } catch (error) {
        console.error('geocode failed, saving without pin:', error.message);
      }
    }

    const name = manualName || meta.name || 'Unnamed place';
    const image_url = manualImage || meta.image_url || null;

    // --- insert; duplicate maps_url -> friendly 409, no second row -----
    try {
      const inserted = await query(
        `INSERT INTO lucknow_pov.places
           (name, maps_url, image_url, category, note, address, latitude, longitude)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (maps_url) DO NOTHING
         RETURNING ${PLACE_COLUMNS.join(', ')}`,
        [name, maps_url, image_url, category, note, meta.address, meta.latitude, meta.longitude],
      );
      if (!inserted.length) {
        const existing = await query(
          `SELECT ${PLACE_COLUMNS.join(', ')} FROM lucknow_pov.places WHERE maps_url = $1`,
          [maps_url],
        );
        return response
          .status(409)
          .json({ error: 'this place is already in the list', place: existing[0] || null });
      }
      // Count only successful adds against the rate limit.
      await query('INSERT INTO lucknow_pov.rate_limits (ip_hash) VALUES ($1)', [ip_hash])
        .catch((error) => console.error('rate limit record failed:', error));
      return response.status(201).json({ place: inserted[0] });
    } catch (error) {
      console.error('POST /api/places failed:', error);
      return response.status(502).json({ error: 'could not save the place' });
    }
  };
}

export default createHandler();
