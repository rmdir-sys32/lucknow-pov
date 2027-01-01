// Image URL validation + uploaded-logo validation.
//
// Two ways a place gets a logo/photo:
//   1. an https image URL (fetched from Maps, or pasted by a person)
//   2. an uploaded file, stored as bytes in Neon and served same-origin
//      from /api/image. Uploads are sniffed by magic bytes, never trusted
//      by extension or claimed MIME type. SVG is rejected everywhere:
//      served same-origin it would be a stored-XSS vector.

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // hard server cap
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|avif)$/i;
const PAGE_EXT_RE = /\.(html?|php|aspx?|jsp|svg)$/i;

/**
 * Pull an lh3.googleusercontent.com photo URL out of a Google Maps page
 * URL. Desktop place URLs embed the photo, URL-encoded, in the data=
 * parameter, e.g. .../data=!3m8!1e2!...!6shttps:%2F%2Flh3...%3Dw203-h270-k-no!...
 * Returns the photo URL or null.
 */
export function extractGooglePhotoUrl(input) {
  if (typeof input !== 'string') return null;
  let text = input;
  for (let i = 0; i < 3; i += 1) {
    const match = text.match(/https:\/\/lh3\.googleusercontent\.com\/[^\s"'<>\\!]+/);
    if (match) {
      // The embedded size suffix (=w203-h270-k-no) is small; ask Google
      // for a card-sized version of the same photo instead.
      return match[0].replace(/=w\d+-h\d+(-[a-z-]+)?$/i, '=w800-h800-k-no');
    }
    try {
      const decoded = decodeURIComponent(text);
      if (decoded === text) break;
      text = decoded;
    } catch {
      break;
    }
  }
  return null;
}

/**
 * Validate a person-supplied (or Maps-fetched) image URL.
 * Returns { url } with the URL to store, or { error } with a friendly
 * message. A Google Maps page URL is not an image: if it embeds an lh3
 * photo we extract that, otherwise it is rejected — storing the page URL
 * is exactly what left McDonald's marker showing a fallback "M".
 */
export function validateImageUrl(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2000) {
    return { error: 'image URL is too long' };
  }
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return { error: 'that does not look like an image URL' };
  }
  if (url.protocol !== 'https:' || url.username || url.password ||
      (url.port && url.port !== '443')) {
    return { error: 'image URL must start with https://' };
  }
  const host = url.hostname.toLowerCase();
  const isMapsPage = host === 'maps.app.goo.gl' ||
    /^maps\.google\.[a-z]{2,}(\.[a-z]{2})?$/.test(host) ||
    (/^(www\.)?google\.[a-z]{2,}(\.[a-z]{2})?$/.test(host) &&
      (url.pathname.startsWith('/maps/') || url.pathname === '/maps'));
  if (isMapsPage) {
    const photo = extractGooglePhotoUrl(url.toString());
    if (photo) return { url: photo };
    return {
      error: 'that is a Google Maps page link, not an image — upload the logo instead, or paste a direct image URL',
    };
  }
  if (PAGE_EXT_RE.test(url.pathname)) {
    return { error: 'that link points to a web page, not an image — upload the logo instead' };
  }
  // Direct image file, Google photo CDN, or an extensionless CDN URL are
  // all fine; the browser falls back to the initial circle if it 404s.
  if (IMAGE_EXT_RE.test(url.pathname) ||
      host.endsWith('.googleusercontent.com') ||
      !/\.[a-z0-9]{2,5}$/i.test(url.pathname)) {
    return { url: url.toString() };
  }
  return { error: 'that does not look like a direct image URL — upload the logo instead' };
}

/** Sniff png/jpeg/webp/gif by magic bytes. Returns MIME type or null. */
export function sniffImageType(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 &&
      b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) {
    return 'image/png';
  }
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 &&
      (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) {
    return 'image/gif';
  }
  if (String.fromCharCode(b[0], b[1], b[2], b[3]) === 'RIFF' &&
      String.fromCharCode(b[8], b[9], b[10], b[11]) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

/**
 * Decode + validate an uploaded logo from the JSON body:
 * { data: "<base64>" } (a data: URL prefix is tolerated).
 * Returns { bytes: Buffer, contentType } or { error }.
 */
export function decodeUpload(upload) {
  if (!upload || typeof upload.data !== 'string' || !upload.data) {
    return { error: 'no image file received' };
  }
  const base64 = upload.data.replace(/^data:[^;,]+;base64,/i, '');
  // Reject before decoding anything huge: base64 inflates by ~4/3.
  if (base64.length > Math.ceil(MAX_UPLOAD_BYTES / 3) * 4 + 4) {
    return { error: 'image is too large — keep it under 2 MB' };
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64.replace(/\s/g, ''))) {
    return { error: 'image upload was not valid base64' };
  }
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length) return { error: 'no image file received' };
  if (bytes.length > MAX_UPLOAD_BYTES) {
    return { error: 'image is too large — keep it under 2 MB' };
  }
  const contentType = sniffImageType(bytes);
  if (!contentType) {
    return { error: 'only PNG, JPG, WebP or GIF images are allowed (no SVG)' };
  }
  return { bytes, contentType };
}

/** Postgres bytea literal for a parameter: \x<hex>. */
export function byteaParam(bytes) {
  return `\\x${Buffer.from(bytes).toString('hex')}`;
}

/** True for loopback/private/link-local/reserved IP literals (v4+v6). */
export function isPrivateIp(ip) {
  const s = String(ip).toLowerCase().replace(/^\[|\]$/g, '');
  if (s.includes(':')) {
    return s === '::1' || s === '::' || s.startsWith('fe8') || s.startsWith('fe9') ||
      s.startsWith('fea') || s.startsWith('feb') || s.startsWith('fc') ||
      s.startsWith('fd') || s.startsWith('::ffff:127.') || s.startsWith('::ffff:10.') ||
      s.startsWith('::ffff:192.168.');
  }
  const parts = s.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

function isPrivateHost(host) {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') ||
      h.endsWith('.internal') || h.endsWith('.home.arpa') || !h.includes('.')) return true;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':')) return isPrivateIp(h);
  return false;
}

/** Validate a pasted logo link for server fetching (http/https only). */
export function validateLogoLink(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2000) {
    return { error: 'image link is too long' };
  }
  let url;
  try { url = new URL(input.trim()); } catch {
    return { error: 'that does not look like an image link' };
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      (url.port && !['80', '443'].includes(url.port))) {
    return { error: 'image link must start with http:// or https://' };
  }
  if (isPrivateHost(url.hostname)) {
    return { error: 'that image link points to a private address — upload the logo instead' };
  }
  // Reuse page/Maps/SVG rejection (https form) for path checks.
  const probe = validateImageUrl(`https://${url.host}${url.pathname}${url.search}`);
  if (probe.error) return probe;
  // Maps page link with embedded photo: fetch the photo, not the page.
  if (probe.url !== `https://${url.host}${url.pathname}${url.search}`) {
    return { url: probe.url };
  }
  return { url: url.toString() };
}

async function assertPublicHost(hostname, lookupImpl) {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(':')) return;
  const records = await lookupImpl(hostname, { all: true });
  if (!records.length || records.some((r) => isPrivateIp(r.address))) {
    throw new Error('private address');
  }
}

/**
 * Fetch a pasted logo link server-side and return stored-image bytes:
 * { bytes, contentType } or { error }. SSRF guards: http/https only,
 * private/localhost hosts rejected, DNS answers checked, every
 * redirect re-validated, 8s timeout, 2 MB cap, magic-byte sniff
 * (png/jpg/webp/gif, no SVG). Bytes are stored in Neon like uploads,
 * so the logo never hotlink-breaks later.
 */
export async function fetchImageFromUrl(input, fetchImpl = fetch, lookupImpl = null) {
  const validated = validateLogoLink(input);
  if (validated.error) return validated;
  if (!lookupImpl) {
    const dns = await import('node:dns/promises');
    lookupImpl = dns.lookup;
  }
  let current = validated.url;
  try {
    for (let hop = 0; hop <= 5; hop += 1) {
      const url = new URL(current);
      await assertPublicHost(url.hostname, lookupImpl);
      const response = await fetchImpl(current, {
        redirect: 'manual',
        headers: { 'user-agent': 'LucknowPOV/1.0 logo-fetch', accept: 'image/*' },
        signal: AbortSignal.timeout(8000),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return { error: 'that image link redirected nowhere — upload the logo instead' };
        const next = validateLogoLink(new URL(location, current).toString());
        if (next.error) return { error: 'that image link redirects somewhere unsafe — upload the logo instead' };
        current = next.url;
        continue;
      }
      if (!response.ok) {
        return { error: `could not load that image link (HTTP ${response.status}) — check it, or upload the logo` };
      }
      const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (type && !type.startsWith('image/') && type !== 'application/octet-stream') {
        return { error: 'that link is not an image — paste a direct image link, or upload the logo' };
      }
      if (type === 'image/svg+xml') {
        return { error: 'only PNG, JPG, WebP or GIF images are allowed (no SVG)' };
      }
      const declared = Number(response.headers.get('content-length'));
      if (declared > MAX_UPLOAD_BYTES) return { error: 'image is too large — keep it under 2 MB' };
      const chunks = [];
      let total = 0;
      if (response.body?.getReader) {
        const reader = response.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          total += value.length;
          if (total > MAX_UPLOAD_BYTES) {
            await reader.cancel().catch(() => {});
            return { error: 'image is too large — keep it under 2 MB' };
          }
          chunks.push(Buffer.from(value));
        }
      } else {
        const buf = Buffer.from(await response.arrayBuffer());
        if (buf.length > MAX_UPLOAD_BYTES) return { error: 'image is too large — keep it under 2 MB' };
        chunks.push(buf);
      }
      const bytes = Buffer.concat(chunks);
      const contentType = sniffImageType(bytes);
      if (!contentType) {
        return { error: 'that link is not a PNG, JPG, WebP or GIF image — upload the logo instead' };
      }
      return { bytes, contentType };
    }
    return { error: 'that image link redirects too many times — upload the logo instead' };
  } catch {
    return { error: 'could not load that image link — check it, or upload the logo' };
  }
}
