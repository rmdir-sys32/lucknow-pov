// GET   /api/places  -> { places: [...] } newest first, public.
// POST  /api/places  -> add a place from a Google Maps link.
//   Body: { maps_url, category?, note?, name?, image_url?,
//           image_upload?: { data: "<base64>" }, website? }
// PATCH /api/places  -> edit one place's info and/or logo/photo.
//   Body: { id, name?, category?, note?, address?, maps_url?,
//           image_url? | image_upload?: { data }, website? }
//   Diff-only: only fields present in the body are manual edits. When
//   maps_url changes, details are re-fetched from the new link, but a
//   fetched value never overwrites a field edited in the same request,
//   and an uploaded/pasted logo (places.image_source) is kept over a
//   fetched photo. If the re-fetch fails, nothing is saved.
//   Uploaded logos are stored as bytes in Neon (places.image_data) and
//   served by GET /api/image?id=...; image_url points there. Uploads are
//   magic-byte checked (png/jpeg/webp/gif only, no SVG, 2 MB cap).
// DELETE /api/places -> delete one place. Body: { id, website? }
//   Adding, editing AND deleting are PUBLIC by Alien's choice: anyone
//   with the link can add places, edit their info/logos, and delete a
//   card (confirmation modal in the UI). Same guards.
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
import { validateLogoLink, fetchImageFromUrl, decodeUpload, byteaParam } from '../lib/image.js';
import { geocodePlace } from '../lib/geocode.js';

export const PLACE_COLUMNS = [
  'id', 'name', 'maps_url', 'image_url', 'category', 'note', 'address',
  'latitude', 'longitude', 'created_at', 'updated_at',
];

const LIMITS = { category: 60, note: 1000, name: 200, address: 500, image_url: 2000 };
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
  const validated = validateLogoLink(manual);
  if (validated.error) return { error: validated.error };
  return { upload: null, imageUrl: validated.url };
}

const EDIT_TEXT_FIELDS = ['name', 'category', 'note', 'address'];

/**
 * Validate a PATCH body into diff-only manual edits.
 * Returns { edits, image } or { error }. Only fields actually present
 * in the body count as manual edits; that is what lets a Maps re-fetch
 * fill in the rest without overwriting what the person just typed.
 * name/category must stay non-empty; note/address may be cleared.
 */
export function parseEditInput(body) {
  const edits = {};
  for (const field of EDIT_TEXT_FIELDS) {
    if (!Object.hasOwn(body, field)) continue;
    if (typeof body[field] !== 'string') return { error: `${field} must be text` };
    const text = body[field].trim();
    if (text.length > LIMITS[field]) {
      return { error: `${field} is too long (max ${LIMITS[field]} characters)` };
    }
    if ((field === 'name' || field === 'category') && !text) {
      return { error: `${field} cannot be empty` };
    }
    edits[field] = text || null;
  }
  if (Object.hasOwn(body, 'maps_url')) {
    const mapsUrl = validateMapsUrl(body.maps_url);
    if (!mapsUrl) {
      return { error: 'paste a Google Maps link (maps.app.goo.gl or google.com/maps)' };
    }
    edits.maps_url = mapsUrl.toString();
  }
  const image = parseImageInput(body);
  if (image.error) return { error: image.error };
  if (!Object.keys(edits).length && !image.upload && !image.imageUrl) {
    return { error: 'nothing to change — edit a field or choose a logo first' };
  }
  return { edits, image };
}

/**
 * Merge an existing row + manual edits + (optional) re-fetched Maps
 * details into the full row to save. Precedence, highest first:
 *   manual edit in this request
 *   > existing uploaded/pasted logo (image_source upload|url)
 *   > fetched name/address/photo/coords (only when maps_url changed)
 *   > existing values
 * category/note are never fetched, so they only ever change manually.
 */
export function mergeEdit(existing, edits, image, meta = null) {
  const merged = {
    name: edits.name ?? meta?.name ?? existing.name,
    category: edits.category ?? existing.category,
    note: Object.hasOwn(edits, 'note') ? edits.note : existing.note,
    address: Object.hasOwn(edits, 'address')
      ? edits.address
      : meta?.address ?? existing.address,
    maps_url: edits.maps_url ?? existing.maps_url,
    latitude: meta?.latitude ?? existing.latitude,
    longitude: meta?.longitude ?? existing.longitude,
    image_url: existing.image_url,
    image_content_type: existing.image_content_type ?? null,
    image_source: existing.image_source ?? null,
    replace_image_data: false,
    image_data_param: null,
  };
  if (image.upload) {
    merged.image_url = `/api/image?id=${existing.id}&v=${Date.now()}`;
    merged.image_content_type = image.upload.contentType;
    merged.image_source = image.source || 'upload';
    merged.replace_image_data = true;
    merged.image_data_param = byteaParam(image.upload.bytes);
  } else if (image.imageUrl) {
    merged.image_url = image.imageUrl;
    merged.image_content_type = null;
    merged.image_source = 'url';
    merged.replace_image_data = true; // clear any stored upload bytes
  } else if (meta?.image_url &&
      existing.image_source !== 'upload' && existing.image_source !== 'url') {
    merged.image_url = meta.image_url;
    merged.image_content_type = null;
    merged.image_source = 'fetched';
    merged.replace_image_data = true;
  }
  return merged;
}

export function createHandler({
  query = neonQuery,
  fetchMeta = fetchMapsMeta,
  fetchImage = fetchImageFromUrl,
  geocode = geocodePlace,
  env = process.env,
} = {}) {
  // A pasted logo link is fetched + stored as bytes (image_source 'url'),
  // never hotlinked. Failure = clear error, nothing saved.
  async function resolveImage(image) {
    if (!image.imageUrl) return image;
    const fetched = await fetchImage(image.imageUrl);
    if (fetched.error) return { error: fetched.error };
    return { upload: fetched, imageUrl: null, source: 'url' };
  }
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

    if (request.method !== 'POST' && request.method !== 'PATCH' &&
        request.method !== 'DELETE') {
      response.setHeader('Allow', 'GET, POST, PATCH, DELETE');
      return response.status(405).json({ error: 'method not allowed' });
    }

    const body = parseBody(request);
    if (!body) return response.status(400).json({ error: 'invalid JSON body' });

    // Honeypot: real people never see/fill this field. Pretend success.
    if (typeof body.website === 'string' && body.website.trim()) {
      return response.status(request.method === 'POST' ? 201 : 200).json({ ok: true });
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

    // --- DELETE: remove one place (public, like add/edit) ---------------
    if (request.method === 'DELETE') {
      if (!UUID_RE.test(body.id || '')) {
        return response.status(400).json({ error: 'invalid place id' });
      }
      const limited = await checkRateLimit();
      if (limited) return limited;
      try {
        const deleted = await query(
          'DELETE FROM lucknow_pov.places WHERE id = $1 RETURNING id, name',
          [body.id],
        );
        if (!deleted.length) {
          return response.status(404).json({ error: 'place not found' });
        }
        await recordRateLimit();
        return response.status(200).json({ ok: true, deleted: deleted[0] });
      } catch (error) {
        console.error('DELETE /api/places failed:', error);
        return response.status(502).json({ error: 'could not delete the place' });
      }
    }

    // --- PATCH: edit one place's info and/or logo ----------------------
    if (request.method === 'PATCH') {
      if (!UUID_RE.test(body.id || '')) {
        return response.status(400).json({ error: 'invalid place id' });
      }
      const parsed = parseEditInput(body);
      if (parsed.error) return response.status(400).json({ error: parsed.error });
      const { edits, image } = parsed;
      const limited = await checkRateLimit();
      if (limited) return limited;
      try {
        const [existing] = await query(
          `SELECT ${PLACE_COLUMNS.join(', ')}, image_content_type, image_source
             FROM lucknow_pov.places WHERE id = $1`,
          [body.id],
        );
        if (!existing) {
          return response.status(404).json({ error: 'place not found' });
        }

        const resolved = await resolveImage(image);
        if (resolved.error) return response.status(400).json({ error: resolved.error });

        let meta = null;
        if (edits.maps_url && edits.maps_url !== existing.maps_url) {
          const clash = await query(
            'SELECT id FROM lucknow_pov.places WHERE maps_url = $1 AND id <> $2',
            [edits.maps_url, body.id],
          );
          if (clash.length) {
            return response.status(409).json({
              error: 'another place already uses that Maps link — nothing was changed',
            });
          }
          try {
            meta = await fetchMeta(edits.maps_url);
          } catch (error) {
            console.error('Maps re-fetch on edit failed:', error.message);
            return response.status(502).json({
              error: 'could not fetch details from the new Maps link, so nothing was changed. ' +
                'Check the link, or edit the other fields without changing it.',
            });
          }
          if (meta.latitude === null && meta.name) {
            try {
              const coords = await geocode(meta.name, meta.address);
              if (coords) meta = { ...meta, ...coords };
            } catch (error) {
              console.error('geocode on edit failed, keeping old pin:', error.message);
            }
          }
        }

        const merged = mergeEdit(existing, edits, resolved, meta);
        const updated = await query(
          `UPDATE lucknow_pov.places
              SET name = $1, maps_url = $2, image_url = $3, category = $4,
                  note = $5, address = $6, latitude = $7, longitude = $8,
                  image_content_type = $9, image_source = $10,
                  image_data = CASE WHEN $11::boolean THEN $12::bytea
                                    ELSE image_data END,
                  updated_at = now()
            WHERE id = $13
            RETURNING ${PLACE_COLUMNS.join(', ')}`,
          [
            merged.name, merged.maps_url, merged.image_url, merged.category,
            merged.note, merged.address, merged.latitude, merged.longitude,
            merged.image_content_type, merged.image_source,
            merged.replace_image_data, merged.image_data_param, body.id,
          ],
        );
        if (!updated.length) {
          return response.status(404).json({ error: 'place not found' });
        }
        await recordRateLimit();
        return response.status(200).json({ place: updated[0] });
      } catch (error) {
        if (/duplicate key|unique/i.test(String(error?.message || error))) {
          return response.status(409).json({
            error: 'another place already uses that Maps link — nothing was changed',
          });
        }
        console.error('PATCH /api/places failed:', error);
        return response.status(502).json({ error: 'could not save the changes' });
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

    const resolvedImage = await resolveImage(image);
    if (resolvedImage.error) {
      return response.status(400).json({ error: resolvedImage.error });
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
    // Upload wins, then a pasted image URL, then the fetched Maps photo.
    // The id is generated here so an upload's image_url can point at
    // /api/image?id=<id> in the same insert that stores the bytes.
    const id = randomUUID();
    const image_url = resolvedImage.upload
      ? `/api/image?id=${id}&v=${Date.now()}`
      : meta.image_url || null;

    // --- insert; duplicate maps_url -> friendly 409, no second row -----
    try {
      const inserted = await query(
        `INSERT INTO lucknow_pov.places
           (id, name, maps_url, image_url, image_data, image_content_type,
            category, note, address, latitude, longitude, image_source)
         VALUES ($1, $2, $3, $4, $5::bytea, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (maps_url) DO NOTHING
         RETURNING ${PLACE_COLUMNS.join(', ')}`,
        [
          id, name, maps_url, image_url,
          resolvedImage.upload ? byteaParam(resolvedImage.upload.bytes) : null,
          resolvedImage.upload ? resolvedImage.upload.contentType : null,
          category, note, meta.address, meta.latitude, meta.longitude,
          resolvedImage.upload ? (resolvedImage.source || 'upload') : false ? 'url'
            : meta.image_url ? 'fetched' : null,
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
