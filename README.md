# CafeLuck

<img src="https://lucknowpov.vercel.app/assets/icon-192.png" alt="CafeLuck icon" width="96" height="96">

CafeLuck — Lucknow cafes worth visiting. A personal directory of cafes and
places to visit in Lucknow — mainly uncommon eating spots that do not get
reviewed much. Paste a Google Maps link, pick a
category (default `Food`, or type your own), add your own note, and it shows
up as a card plus a pin on a simple map window for planning a tour around
the city. Sibling of Toolbin, same shape: static HTML + Vercel serverless
API + Neon. No framework, no build step.

- Live: https://lucknowpov.vercel.app
- Repo: https://github.com/rmdir-sys32/lucknow-pov
- Data: Neon Micro Projects, schema `lucknow_pov`, table `lucknow_pov.places`

## Adding is public

By Alien's choice, **anyone with the link can add places, edit
their info, and delete a card** (the Edit and trash buttons on each
card: name, category, note, address, Maps link, logo; delete asks for
confirmation first) — there is no password and no login. The pencil
toggle next to Sort hides/shows the Edit buttons (per-browser
preference, `localStorage`).
Guards against abuse instead:

- Only Google Maps links are accepted (`maps.app.goo.gl`, `goo.gl/maps`,
  `maps.google.*`, `google.*/maps`), checked again on every redirect
  (SSRF guard).
- Length caps: category 60, note 1000, name 200 characters.
- The same Maps link cannot be added twice (409).
- A honeypot form field silently drops bots that fill it.
- Per-IP rate limit: 10 adds/edits/deletes per hour, 30/day, shared
  across all three. IPs are HMAC-hashed in `lucknow_pov.rate_limits`; raw IPs are
  never stored or returned.
- Uploaded logos are magic-byte checked (PNG/JPG/WebP/GIF only, no SVG),
  capped at 2 MB server-side, and served with `nosniff` + sandbox CSP.

Residual risk: a determined human (or a botnet under the per-IP limits) can
still add junk places, edit a place's info, swap its logo, or delete a
card — deleting is public like adding/editing, guarded only by the
confirmation modal, id validation, honeypot, and the shared rate limit.
If that becomes a problem, flipping to password-only
adding/editing/deleting is a small change: check a password field
against an env var at the top of the POST/PATCH/DELETE branches in
`api/places.js` and add the field back to the forms in `index.html`.

## How adding works

`POST /api/places` with `{ maps_url, category?, note?, name?, image_url?,
image_upload? }`. The server follows the Maps link (short links redirect
to the full place URL) and best-effort extracts:

- **Name / address** from the page's `og:title`, or the `/maps/place/<name>`
  segment of the resolved URL.
- **Photo**, in priority order: an uploaded logo, a pasted direct image
  URL, the `lh3.googleusercontent.com` photo embedded in the final place
  URL's `data=` parameter (`!6s<url-encoded photo>`, size suffix upsized
  to `=w800-h800-k-no`), then `og:image` / `twitter:image`. Verified live:
  share links (`maps.app.goo.gl`, the kind the Maps app produces) return
  the real place photo + name + address to a link-preview user agent, so
  that is what the fetcher sends. Generic Maps-icon, signed static-map,
  and Maps *page* URLs are never stored as the image — that bug once left
  McDonald and Mini Ladakh showing fallback initials; a pasted Maps page
  link in the image field now has its embedded photo extracted, or is
  rejected with a clear message.
- **Coordinates** from the `!3d<lat>!4d<lng>` pin in the URL (preferred) or
  the `@<lat>,<lng>` map centre. Share links carry neither, so name+address
  is then geocoded via OpenStreetMap Nominatim (free, no key) and accepted
  only inside a Lucknow bounding box.

Manual `name` / logo in the form always win over fetched values.
If the fetch fails, the place is still saved with no photo and the card
shows a clean placeholder.

## Editing a place

Every card has an **Edit** button opening one modal: name, category
(datalist of existing categories + Food/Luxury Cafes presets, or type
your own), note, address, Google Maps link, and logo (upload or image
URL, same fields as the Add form). The form sends only the fields that
actually changed (diff-only), and `PATCH /api/places` accepts
`{ id, name?, category?, note?, address?, maps_url?, image_url? |
image_upload? }` under the same honeypot + rate-limit guards as adding.
Name and category must stay non-empty; note/address may be cleared.

When the Maps link changes, details are re-fetched from the new link.
Precedence, highest first: fields edited in the same request, then an
existing uploaded/pasted logo (`places.image_source` is `upload`/`url`),
then fetched name/address/photo/coords, then the old values.
Category and note are never fetched. If the re-fetch fails, nothing is
saved and the modal says so. A Maps link already used by another place
is a friendly 409, nothing saved.

## Deleting a place

The trash button on each card opens a confirmation modal naming the
place; confirming sends `DELETE /api/places` with `{ id }` under the
same honeypot + rate-limit guards, removes the Neon row, and the card,
counts, luxury section, map markers, and tour update without a reload.
On failure the card stays and the modal shows why.

## Logos: upload, paste, or change later

The Add form and the Edit modal both accept a logo: upload a
PNG/JPG/WebP/GIF (resized to max 512px in the browser, preview shown,
2 MB hard cap server-side) or paste a direct image URL. Uploaded bytes
are stored in Neon (`places.image_data` + `image_content_type`) and
served same-origin by `GET /api/image?id=<place id>` with immutable
caching (the `?v=` in `image_url` changes on every edit).
`places.image_source` (`upload` | `url` | `fetched`) records where the
current image came from so a Maps re-fetch never replaces a logo a
person chose. Image bytes are never included in `GET /api/places`.

### Honest limits of Maps image fetching

This is scraping public meta tags, not an official API (the Places API
needs a key and billing). So: Google can change or block it at any time;
full `/maps/place/...` desktop links and search/area links often have no
real photo (share links work best); consent walls can block the fetch;
the photo is hotlinked from Google's CDN, not stored, so it can break
later. Geocoded pins are approximate and uncommon spots may not be in
OpenStreetMap yet (card still shows, no pin). The manual name/image URL
fields are the escape hatch. Duplicate detection is by exact submitted
link — two different short links to the same place will not be recognised
as dupes.

## The map

Alien asked for `@mapcn/map` (shadcn) but also to keep everything HTML.
mapcn is a React + shadcn/ui component, so it cannot drop into a plain
HTML page; using it literally would mean a React/Vite or Next rewrite.
Instead the page uses **MapLibre GL JS directly** (pinned CDN build) —
the same engine mapcn wraps — with the same free CARTO basemap
(`positron-gl-style`, OpenStreetMap data, attribution shown), no API key.

A **Hide map / Show map** toggle above the map hides the map window
and tour bar together (cards move up, no gap); the choice persists in
`localStorage` (`lucknow-pov-map-visible`), showing it again resizes
the map so tiles/markers render correctly, and tour actions auto-show
it. Filter/sort/search work either way.

It is deliberately simple: one fixed-height window on the light CARTO
Positron basemap, Lucknow-centred by default (zoom clamped to the city),
fit-bounds when places exist, zoom control only. Markers follow Alien's
TasteAtlas reference: each place's photo as a small round thumbnail with
a white outline and its name as a label underneath (initial-letter circle
when there is no photo; labels hide below zoom 12, shown on hover).
Clicking a marker scrolls to and highlights its card. No routes,
directions or navigation — details and "Open in Maps" live on the cards.
Pins follow the search/category filter so a category can be tour-planned
on its own. Places without coordinates still show as cards, just no pin.
If the map library or tiles fail to load, the cards still work.

No CSP header is set: the Tailwind browser build + MapLibre worker make a
strict policy brittle, and a broken page is worse than none here. If one
is added later it must allow the jsDelivr/unpkg CDNs, `worker-src blob:`,
and `*.basemaps.cartocdn.com`.

## Data

Neon project **Micro Projects** (shared, one schema per micro-project),
schema `lucknow_pov`:

```sql
CREATE TABLE lucknow_pov.places (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text,
  maps_url    text UNIQUE,
  image_url   text,
  category    text NOT NULL DEFAULT 'Food',  -- its own column
  note        text,                          -- separate from category
  address     text,
  latitude    double precision,
  longitude   double precision,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  image_data         bytea,  -- uploaded logo bytes, served via /api/image
  image_content_type text,   -- sniffed MIME: png/jpeg/webp/gif only
  image_source       text    -- upload | url | fetched (logo precedence)
);

CREATE TABLE lucknow_pov.rate_limits (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ip_hash    text NOT NULL,  -- HMAC hash, never a raw IP
  created_at timestamptz NOT NULL DEFAULT now()
);
```

`GET /api/places` returns `{ places: [...] }`, newest first, `no-store`
so a newly added place shows immediately. The API talks to Neon over its
HTTP SQL endpoint (direct Postgres from the Muse VM fails SSL), same
pattern as Toolbin.

## Env vars (Vercel project settings only, never committed)

| Name | Purpose |
| --- | --- |
| `MICRO_PROJECTS_DATABASE_URL` | Neon pooled connection string for Micro Projects |

That is the only one. There is intentionally no admin-password env var:
adding is public (see above).

## Files

- `index.html` — page shell (daisyUI 5 + Tailwind 4 CDN, MapLibre CDN)
- `app.js` — cards, search, category chips, map + pin sync, add form
- `api/places.js` — GET/POST/PATCH/DELETE endpoint, guards, rate limit
- `api/image.js` — serves uploaded logo bytes from Neon
- `lib/maps.js` — Maps URL allowlist, meta/coords extraction, fetching
- `lib/image.js` — image URL validation, lh3 extraction, upload sniffing
- `lib/db.js` — Neon HTTP SQL helper
- `tests/*.test.js` — `node --test` (offline; fetch/DB stubbed)
- `scripts/dev-server.mjs` — local static + API server

## Theme

Luxury-cafe theme with Indian cultural design (Alien's request and
reference images: Marilyn cafe Lucknow, Tan Coffee, dark warm lounge),
visual only: a daisyUI custom theme (`luxury-cafe` in `index.html`) —
warm ivory/cream surfaces with a subtle jaali lattice pattern, deep
espresso-brown text, muted brass/gold accents, Fraunces serif display
headings with Inter body text, jharokha arch-topped card photos with
brass borders, marigold ornament dividers, brass-ringed round photo
markers, and the Luxury Cafes section as an espresso jaali panel. No
gradients. The light CARTO basemap stays, as it fits the cream theme.

The header is a moving anime cafe scene built from image assets in
`assets/` (hero cafe interior with Lucknow domes through a jaali arch,
character/decor cutouts with transparent backgrounds). Human
characters are parked for now (Alien's call): their assets stay in
`assets/` but are not rendered; the orange cat stays, small in the
foreground. Fan and garland layers were removed too (assets kept).
Scene life is decor, all flat 2D motion (no 3D transforms on cutouts):
lamps sway, steam rises from a cup, string lights twinkle, plants
sway in the foreground corners, background drifts slowly. Design
direction: Indian + Mediterranean — jaali, jharokha arches, brass,
terracotta tile strip under the header, cream/sandstone. A generated
GIF scene may replace the layered header later; structure is
background layer + title sign + Add place button, easy to swap.

**Header moods** (🎨 button in the player pill, persisted in
`localStorage`): Indian-Mediterranean (default), Italian Lakeside
(reference-photo scene: pasta table POV over a lake, cobalt/white/
lemon; the earlier Amalfi hero stays in assets/ as an alternate),
Parisian (reference-photo scene: checkered floor, blue mosaic tables,
red accents), and Emerald (deep emerald/gold/cream). **Every mood
header is animated**: an 8s silent looping MP4 scene with the cat and
coffee steam present and moving in all of them, water sparkling/
moving (lake, fountain, river lights) and plants/leaves moving in
the wind where present. Only the active mood's loop downloads (lazy);
it crossfades in over the poster still, pauses off-screen and when
the tab is hidden, and the poster alone shows under
`prefers-reduced-motion`. Decor layers stay hidden so nothing
double-renders. Each mood swaps the header scene and the whole-site
daisyUI tokens. The header is
immersive: the scene fills most of the first screen (you are sitting
at the cafe table), directory below the fold, flat 2D mouse parallax
on desktop, scroll cue into the directory. Motion follows Emil
Kowalski-style polish (custom ease-out, press feedback, exact-property
transitions) + daisyUI tokens; reduced-motion disables it all.
Cafe ambience (☕ toggle in the player pill, separate from music):
90s seamless loops per mood (murmur / lakeside terrace / emerald
evening), Mixkit Sound Effects Free License, licence proof in
`AMBIENCE-LICENCE.md`, footer credit given. Tap-to-play, fade in/out,
crossfades on mood switch, pauses when tab hidden.
Cafe illustrations (plant/cat/cup) decorate the UI only — section
headers and footer — never pasted over the header scene, which is one
cohesive illustration/video. Seated-POV scene assets are being
prepared separately; swapping them in per mood is a follow-up in the
local copy (header anchors the scene at its bottom edge). Videos ship via
`api/video*.js` (one base64 route per mood; regenerate
`node scripts/build-video.mjs`);
the heavy GIF versions are deliberately not in the repo. Animations pause
off-screen (IntersectionObserver) and are fully static under
`prefers-reduced-motion`.

**Virtual Cafe** (☕ button in the header): the current mood's animated
scene covers the whole window (seated POV), directory hidden, music
player below, pomodoro timer on top — 25/5 default, 15/3 and 50/10
presets, start/pause/reset, session count, generated bell chime at
phase end (respects sound-off). Timer is timestamp-based (correct
after hidden tab/refresh) and mode + timer persist in localStorage.
Exit button or Esc returns; fullscreen is requested when available
and exiting it keeps the mode. Mood switching works inside.

A minimalist fixed-bottom music player plays a real cafe playlist:
play/pause, prev/next, track name, volume, progress. Browsers block
autoplay with sound, so it starts on the play tap and nothing
downloads before that (`preload="none"`). The earlier generated
WebAudio loop was removed once real tracks landed. Tracks live in
`assets/music/` (112 kbps MP3), served at `/assets/music/<name>.mp3`
via `api/music.js` (base64 route, same binary-push workaround as the
header images; regenerate with `node scripts/build-music.mjs`).

### Music credits (downloaded 2027-01-01, 10 tracks added 2027-01-02)

All tracks by Kevin MacLeod (incompetech.com), licensed under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/).
Re-encoded for the web (112 kbps first three, 80 kbps added ten); no other changes. Playlist list button in the player selects any of the 13 tracks.
Bensound's free licence was checked and rejected (video-only);
Incompetech CC BY allows website background use and redistribution
with credit, which is given in the site footer and here.

| Track | Source | Licence |
| --- | --- | --- |
| "Casa Bossa Nova" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600012 | CC BY 4.0 |
| "Backbay Lounge" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700068 | CC BY 4.0 |
| "Bossa Antigua" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1700069 | CC BY 4.0 |
| "Lobby Time" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1600054 | CC BY 4.0 |
| "Local Forecast - Elevator" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300012 | CC BY 4.0 |
| "Airport Lounge" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Airport%20Lounge.mp3 | CC BY 4.0 |
| "George Street Shuffle" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/George%20Street%20Shuffle.mp3 | CC BY 4.0 |
| "Cool Vibes" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Cool%20Vibes.mp3 | CC BY 4.0 |
| "Jaunty Gumption" — Kevin MacLeod | https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1300017 | CC BY 4.0 |
| "Night on the Docks - Sax" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Night%20on%20the%20Docks%20-%20Sax.mp3 | CC BY 4.0 |
| "I Knew a Guy" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/I%20Knew%20a%20Guy.mp3 | CC BY 4.0 |
| "Wallpaper" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Wallpaper.mp3 | CC BY 4.0 |
| "Marty Gots a Plan" — Kevin MacLeod | https://incompetech.com/music/royalty-free/mp3-royaltyfree/Marty%20Gots%20a%20Plan.mp3 | CC BY 4.0 |

## Tour mode, filter, sort, Luxury Cafes

- **Tour bar** under the map: Start tour, Next closest (nearest
  not-yet-visited place from the current stop — a nearest-neighbour chain
  across spots), Mark visited (then auto-advances), Random spot, Locate me
  (browser geolocation, only on click; tour/sort then start from you,
  otherwise central Lucknow), Reset. Progress shows "X of Y visited" with
  a progress bar; finishing a view shows a completion message.
- **Visited is per-browser** (`localStorage` key `lucknow-pov-visited`):
  public site, no accounts, nothing visited-related is stored in Neon.
  Visited markers get a green check and muted photo; cards get a Visited
  badge. The tour only walks visible (filtered/searched) places that have
  coordinates; pin-less places still show as cards.
- **Filter + sort**: category chips with counts (All, Food, Luxury Cafes
  preset, plus any category people add) and a sort dropdown — Newest
  first, Name A-Z, Closest to me, Category. Both apply to cards and map
  markers together.
- **Luxury Cafes** is a preset category in the add form and a dedicated
  section above the main grid in the All view, visible from day one with
  an invite line until the first luxury cafe is added.

## Run / test

```bash
node --test tests/*.test.js

# Local site + API (needs the Neon connection string):
echo 'MICRO_PROJECTS_DATABASE_URL=postgres://…' > .env.local   # gitignored
node scripts/dev-server.mjs        # http://localhost:3000
```

Deploy: Vercel project `lucknowpov` (production
https://lucknowpov.vercel.app) is Git-connected to this repo — pushes to
`main` auto-deploy to production. Env `MICRO_PROJECTS_DATABASE_URL` set
for production + preview in Vercel project settings.
