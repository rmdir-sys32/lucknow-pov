// Best-effort coordinates for places whose Maps link carries none
// (share links resolve to an ftid URL with name/photo/address but no
// lat/lng). Uses OpenStreetMap Nominatim: free, no key. Fixed host, the
// query is the only variable part, so there is no SSRF surface.
//
// A result is accepted only inside a Lucknow bounding box; a wrong-city
// match is worse than no pin. Uncommon spots may simply not be in OSM
// yet — then the place still shows as a card, just without a pin.

const LUCKNOW_BOX = { minLat: 26.65, maxLat: 27.05, minLng: 80.75, maxLng: 81.15 };

export function inLucknow(latitude, longitude) {
  return latitude >= LUCKNOW_BOX.minLat && latitude <= LUCKNOW_BOX.maxLat &&
    longitude >= LUCKNOW_BOX.minLng && longitude <= LUCKNOW_BOX.maxLng;
}

export async function geocodePlace(name, address, fetchImpl = fetch) {
  const query = [name, address || 'Lucknow'].filter(Boolean).join(', ');
  if (!name || !query) return null;
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=' +
    encodeURIComponent(query);
  const response = await fetchImpl(url, {
    headers: {
      // Nominatim usage policy: identify the app.
      'user-agent': 'LucknowPOV/1.0 (https://lucknowpov.vercel.app)',
      accept: 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`Nominatim HTTP ${response.status}`);
  const results = await response.json();
  const first = Array.isArray(results) ? results[0] : null;
  if (!first) return null;
  const latitude = Number(first.lat);
  const longitude = Number(first.lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (!inLucknow(latitude, longitude)) return null;
  return { latitude, longitude };
}
