// GET   /api/places  -> { places: [...] } newest first, public.
// POST  /api/places  -> add a place from a Google Maps link.
//   Body: { maps_url, category?, note?, name?, image_url?,
//           image_upload?: { data: "<base64>" }, website? }
// PATCH /api/places  -> change one place's logo/photo.
//   Body: { id, image_url? | image_upload?: { data }, website? }
//   Uploaded logos are stored as bytes in Neon (places.image_data) and
//   served by GET /api/image?id=...; image_url points there. Uploads are
//   magic-byte checked (png/jpeg/webp/gif only, no SVG, 2 MB cap).
//   Adding AND logo editing are PUBLIC by Alien's choice: anyone with
//   the link can add places and change logos. Same guards for both.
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

import { createHmac, randomUUID } from 'node:crypto';
import { neonQuery } from '../lib/db.js';
import { validateMapsUrl, fetchMapsMeta, coordsFromUrl } from '../lib/maps.js';
import { validateImageUrl, decodeUpload, byteaParam } from '../lib/image.js';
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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Logo input shared by add + edit: an upload wins over a pasted URL.
 * Returns { upload: {bytes, contentType}|null, imageUrl: string|null }
 * or { error }. A Maps page URL pasted as the image is rejected (or its
 * embedded lh3 photo extracted) by validateImageUrl.
 */
export function parseImageInput(body) {
  if (body.image_upload) {
    const upload = decodeUpload(body.image_upload);
    if (upload.error) return { error: upload.error };
    return { upload, imageUrl: null };
  }
  const manual = cleanText(body.image_url, LIMITS.image_url);
  if (!manual) return { upload: null, imageUrl: null };
  const validated = validateImageUrl(manual);
  if (validated.error) return { error: validated.error };
  return { upload: null, imageUrl: validated.url };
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

    if (request.method !== 'POST' && request.method !== 'PATCH') {
      response.setHeader('Allow', 'GET, POST, PATCH');
      return response.status(405).json({ error: 'method not allowed' });
    }

    const body = parseBody(request);
    if (!body) return response.status(400).json({ error: 'invalid JSON body' });

    // Honeypot: real people never see/fill this field. Pretend success.
    if (typeof body.website === 'string' && body.website.trim()) {
      return response.status(request.method === 'PATCH' ? 200 : 201).json({ ok: true });
    }

    const ip_hash = hashIp(clientIp(request), env.MICRO_PROJECTS_DATABASE_URL);
    // Shared per-IP rate limit for adds and logo edits alike.
    // Returns an error response, or null when the request may proceed.
    const checkRateLimit = async () => {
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
            error: 'too many changes from here recently — try again in a bit',
          });
        }
        return null;
      } catch (error) {
        console.error('rate limit check failed:', error);
        return response.status(502).json({ error: 'could not save the place' });
      }
    };
    const recordRateLimit = () =>
      query('INSERT INTO lucknow_pov.rate_limits (ip_hash) VALUES ($1)', [ip_hash])
        .catch((error) => console.error('rate limit record failed:', error));

    // --- PATCH: change one place's logo/photo ---------------------------
    if (request.method === 'PATCH') {
      if (!UUID_RE.test(body.id || '')) {
        return response.status(400).json({ error: 'invalid place id' });
      }
      const image = parseImageInput(body);
      if (image.error) return response.status(400).json({ error: image.error });
      if (!image.upload && !image.imageUrl) {
        return response.status(400).json({ error: 'upload a logo or paste an image URL' });
      }
      const limited = await checkRateLimit();
      if (limited) return limited;
      try {
        const imageUrl = image.upload
          ? `/api/image?id=${body.id}&v=${Date.now()}`
          : image.imageUrl;
        const updated = await query(
          `UPDATE lucknow_pov.places
              SET image_url = $2,
                  image_data = $3::bytea,
                  image_content_type = $4,
                  updated_at = now()
            WHERE id = $1
            RETURNING ${PLACE_COLUMNS.join(', ')}`,
          [
            body.id,
            imageUrl,
            image.upload ? byteaParam(image.upload.bytes) : null,
            image.upload ? image.upload.contentType : null,
          ],
        );
        if (!updated.length) {
          return response.status(404).json({ error: 'place not found' });
        }
        await recordRateLimit();
        return response.status(200).json({ place: updated[0] });
      } catch (error) {
        console.error('PATCH /api/places failed:', error);
        return response.status(502).json({ error: 'could not save the logo' });
      }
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
    const image = parseImageInput(body);
    if (image.error) return response.status(400).json({ error: image.error });

    // --- per-IP rate limit (before spending a Maps fetch) ---------------
    const limited = await checkRateLimit();
    if (limited) return limited;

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
    // Upload wins, then a pasted image URL, then the fetched Maps photo.
    // The id is generated here so an upload's image_url can point at
    // /api/image?id=<id> in the same insert that stores the bytes.
    const id = randomUUID();
    const image_url = image.upload
      ? `/api/image?id=${id}&v=${Date.now()}`
      : image.imageUrl || meta.image_url || null;

    // --- insert; duplicate maps_url -> friendly 409, no second row -----
    try {
      const inserted = await query(
        `INSERT INTO lucknow_pov.places
           (id, name, maps_url, image_url, image_data, image_content_type,
            category, note, address, latitude, longitude)
         VALUES ($1, $2, $3, $4, $5::bytea, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (maps_url) DO NOTHING
         RETURNING ${PLACE_COLUMNS.join(', ')}`,
        [
          id, name, maps_url, image_url,
          image.upload ? byteaParam(image.upload.bytes) : null,
          image.upload ? image.upload.contentType : null,
          category, note, meta.address, meta.latitude, meta.longitude,
        ],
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
      await recordRateLimit();
      return response.status(201).json({ place: inserted[0] });
    } catch (error) {
      console.error('POST /api/places failed:', error);
      return response.status(502).json({ error: 'could not save the place' });
    }
  };
}

export default createHandler();
