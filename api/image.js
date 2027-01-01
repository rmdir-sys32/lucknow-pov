// GET /api/image?id=<place id> -> the place's uploaded logo/photo.
//
// Uploaded images live as bytes in lucknow_pov.places.image_data (Neon),
// never in GET /api/places. places.image_url points here (with a ?v=
// cache-buster that changes on every edit) when an upload is used.
// Only png/jpeg/webp/gif can be stored (magic-byte checked on upload,
// no SVG), and the response carries nosniff + a sandbox CSP so the bytes
// can never be interpreted as a page on this origin.

import { neonQuery } from '../lib/db.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

export function createImageHandler({ query = neonQuery } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET') {
      response.setHeader('Allow', 'GET');
      return response.status(405).json({ error: 'method not allowed' });
    }
    const url = new URL(request.url || '/', 'http://localhost');
    const id = url.searchParams.get('id') || '';
    if (!UUID_RE.test(id)) {
      return response.status(400).json({ error: 'invalid place id' });
    }
    try {
      const rows = await query(
        `SELECT encode(image_data, 'hex') AS hex, image_content_type
           FROM lucknow_pov.places WHERE id = $1`,
        [id],
      );
      const row = rows[0];
      if (!row?.hex || !ALLOWED_TYPES.has(row.image_content_type)) {
        response.setHeader('Cache-Control', 'no-store');
        return response.status(404).json({ error: 'no uploaded image for this place' });
      }
      const bytes = Buffer.from(row.hex, 'hex');
      response.setHeader('Content-Type', row.image_content_type);
      response.setHeader('Content-Length', String(bytes.length));
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      // Immutable is safe: edits change the ?v= in image_url.
      response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      response.status(200);
      if (typeof response.send === 'function') return response.send(bytes);
      return response.end(bytes);
    } catch (error) {
      console.error('GET /api/image failed:', error);
      response.setHeader('Cache-Control', 'no-store');
      return response.status(502).json({ error: 'image unavailable' });
    }
  };
}

export default createImageHandler();
