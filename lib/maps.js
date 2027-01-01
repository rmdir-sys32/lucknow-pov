// Pure helpers for validating Google Maps links and pulling place details
// (name, photo, coordinates) out of them. No network or DB code here except
// fetchMapsMeta, which takes an injectable fetch so tests stay offline.

import { validateImageUrl, extractGooglePhotoUrl } from './image.js';

const SHORT_HOSTS = new Set(['maps.app.goo.gl', 'goo.gl']);
// maps.google.com, maps.google.co.in, www.google.com, google.co.in, ...
const MAPS_HOST_RE = /^maps\.google\.[a-z]{2,}(\.[a-z]{2})?$/;
const GOOGLE_HOST_RE = /^(www\.)?google\.[a-z]{2,}(\.[a-z]{2})?$/;

/**
 * Accept only https Google Maps links. This is the SSRF guard for the
 * server-side fetch: anything that is not a Maps host is rejected before
 * any request is made, including redirect targets.
 * Returns a URL object, or null when invalid.
 */
export function validateMapsUrl(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > 2000) return null;
  let url;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== '443') return null;
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) {
    // goo.gl is a general shortener; only its /maps paths are Maps links.
    if (host === 'goo.gl' && !url.pathname.startsWith('/maps')) return null;
    return url;
  }
  if (MAPS_HOST_RE.test(host)) return url;
  if (GOOGLE_HOST_RE.test(host) && url.pathname.startsWith('/maps')) return url;
  return null;
}

function decodeEntities(text) {
  return text
    .replaceAll('&amp;', '&')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .trim();
}

/** Read a <meta property|name="key" content="..."> value, either attr order. */
export function metaContent(html, key) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content="([^"]*)"`, 'i'),
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]+content='([^']*)'`, 'i'),
    new RegExp(`<meta[^>]+content="([^"]*)"[^>]+(?:property|name)=["']${key}["']`, 'i'),
    new RegExp(`<meta[^>]+content='([^']*)'[^>]+(?:property|name)=["']${key}["']`, 'i'),
  ];
  for (const re of patterns) {
    const match = html.match(re);
    if (match) return decodeEntities(match[1]);
  }
  return null;
}

/**
 * og:title on Maps pages looks like "Place Name · Area, City" or
 * "Place Name - Google Maps". Split it into a name and a best-effort address.
 */
export function splitMapsTitle(title) {
  if (!title) return { name: null, address: null };
  const cleaned = title.replace(/\s*[-–|]\s*Google Maps\s*$/i, '').trim();
  // Desktop place links often serve a bare "Google Maps" og:title; that
  // is not a place name, so let the /maps/place/<name> URL segment win.
  if (/^google maps$/i.test(cleaned)) return { name: null, address: null };
  const dot = cleaned.indexOf(' · ');
  if (dot > 0) {
    return {
      name: cleaned.slice(0, dot).trim() || null,
      address: cleaned.slice(dot + 3).trim() || null,
    };
  }
  return { name: cleaned || null, address: null };
}

export function parseMeta(html) {
  const image = metaContent(html, 'og:image') || metaContent(html, 'twitter:image');
  const { name, address } = splitMapsTitle(
    metaContent(html, 'og:title') || metaContent(html, 'twitter:title'),
  );
  // Only keep real place photos. Google also serves a generic Maps icon,
  // a signed static-map snapshot, or even a Maps page URL as og:image
  // depending on the link type; none of those is the place, so they
  // become the placeholder (validateImageUrl extracts an embedded lh3
  // photo from a page URL when there is one).
  const validated = image &&
    !image.includes('/maps/about/images/') &&
    !image.includes('/maps/api/staticmap')
    ? validateImageUrl(image)
    : { error: 'no image' };
  return {
    image_url: validated.url || null,
    name,
    address,
  };
}

/** Place name from a resolved /maps/place/<name>/... URL. */
export function placeNameFromUrl(urlString) {
  const match = String(urlString).match(/\/maps\/place\/([^/@?]+)/);
  if (!match) return null;
  try {
    const name = decodeURIComponent(match[1].replaceAll('+', ' ')).trim();
    return name || null;
  } catch {
    return null;
  }
}

function validCoords(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { latitude: lat, longitude: lng };
}

/**
 * Coordinates from a Maps URL: the !3d<lat>!4d<lng> pair is the place pin
 * (preferred), @<lat>,<lng> is the map centre, q=/query= may hold a pair.
 */
export function coordsFromUrl(urlString) {
  const text = String(urlString);
  const pin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (pin) {
    const coords = validCoords(Number(pin[1]), Number(pin[2]));
    if (coords) return coords;
  }
  const centre = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (centre) {
    const coords = validCoords(Number(centre[1]), Number(centre[2]));
    if (coords) return coords;
  }
  try {
    const url = new URL(text);
    for (const key of ['q', 'query', 'll', 'center']) {
      const value = url.searchParams.get(key);
      const pair = value && value.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/);
      if (pair) {
        const coords = validCoords(Number(pair[1]), Number(pair[2]));
        if (coords) return coords;
      }
    }
  } catch {
    // not a URL; no coords
  }
  return null;
}

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 1_500_000;

/**
 * Follow a Maps link (short links redirect to the full place URL) and pull
 * name/photo/address/coords from the final URL + page meta tags.
 * Every redirect target is re-validated against the Maps allowlist.
 * Throws on network/HTTP problems; the caller saves the place anyway.
 */
export async function fetchMapsMeta(mapsUrl, fetchImpl = fetch) {
  let current = validateMapsUrl(mapsUrl);
  if (!current) throw new Error('not a Google Maps link');

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(current.toString(), {
      redirect: 'manual',
      headers: {
        // Link-preview UA: for share links (maps.app.goo.gl) Maps serves
        // the real place photo + name + address in og: tags to preview
        // crawlers, and only a generic icon to browsers. Verified live.
        'user-agent': 'LucknowPOV/1.0 link-preview facebookexternalhit/1.1',
        accept: 'text/html',
        'accept-language': 'en-IN,en;q=0.9',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) throw new Error(`Maps redirect without location (${response.status})`);
      const next = validateMapsUrl(new URL(location, current).toString());
      if (!next) throw new Error('Maps link redirected outside Google Maps');
      current = next;
      continue;
    }
    if (!response.ok) throw new Error(`Maps page HTTP ${response.status}`);

    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_BODY_BYTES) throw new Error('Maps page too large');
    const html = (await response.text()).slice(0, MAX_BODY_BYTES);
    const meta = parseMeta(html);
    const finalUrl = current.toString();
    return {
      name: meta.name || placeNameFromUrl(finalUrl),
      // The final place URL embeds the actual place photo in data=
      // (!6s<url-encoded lh3 photo>); that takes priority over og:image,
      // which Maps sometimes sets to a page URL or generic icon. Never
      // store a google.com/maps/... page URL as the image — that bug
      // left McDonald and Mini Ladakh showing fallback initials.
      image_url: extractGooglePhotoUrl(finalUrl) || meta.image_url,
      address: meta.address,
      ...(coordsFromUrl(finalUrl) || { latitude: null, longitude: null }),
      final_url: finalUrl,
    };
  }
  throw new Error('too many redirects');
}
