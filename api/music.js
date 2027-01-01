// Cafe playlist tracks (Kevin MacLeod, CC BY 4.0 — README credits),
// base64-embedded in lib/music-data/ because the GitHub snapshot push
// cannot carry binaries. One function for all added tracks (Hobby
// 12-function cap); each track lazy-imports only its own data file.
// Served at /assets/music/<slug>.mp3 via vercel.json rewrite.
const TRACKS = {
  'lobby-time': () => import('../lib/music-data/lobby-time.js'),
  'local-forecast-elevator': () => import('../lib/music-data/local-forecast-elevator.js'),
  'airport-lounge': () => import('../lib/music-data/airport-lounge.js'),
  'george-street-shuffle': () => import('../lib/music-data/george-street-shuffle.js'),
  'cool-vibes': () => import('../lib/music-data/cool-vibes.js'),
  'jaunty-gumption': () => import('../lib/music-data/jaunty-gumption.js'),
  'night-on-the-docks-sax': () => import('../lib/music-data/night-on-the-docks-sax.js'),
  'i-knew-a-guy': () => import('../lib/music-data/i-knew-a-guy.js'),
  'wallpaper': () => import('../lib/music-data/wallpaper.js'),
  'marty-gots-a-plan': () => import('../lib/music-data/marty-gots-a-plan.js'),
};
export default async function handler(request, response) {
  const slug = new URL(request.url, 'http://localhost').searchParams.get('slug');
  const load = TRACKS[slug];
  if (!load) return response.status(404).json({ error: 'unknown track' });
  const body = Buffer.from((await load()).default, 'base64');
  response.setHeader('Content-Type', 'audio/mpeg');
  response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Accept-Ranges', 'bytes');
  const range = request.headers?.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
    if (start > end || start >= body.length) {
      response.setHeader('Content-Range', `bytes */${body.length}`);
      return response.status(416).end();
    }
    response.setHeader('Content-Range', `bytes ${start}-${end}/${body.length}`);
    response.setHeader('Content-Length', end - start + 1);
    return response.status(206).send(body.subarray(start, end + 1));
  }
  response.setHeader('Content-Length', body.length);
  return response.status(200).send(body);
}
