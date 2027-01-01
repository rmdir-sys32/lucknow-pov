// Local dev server: static files + the real /api/places handler.
// Usage: MICRO_PROJECTS_DATABASE_URL=... node scripts/dev-server.mjs
// (or put that line in .env.local — gitignored, never commit it.)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import handler from '../api/places.js';
import imageHandler from '../api/image.js';
import assetsHandler from '../api/assets.js';
import videoHandler from '../api/video.js';
const VIDEO_MOODS = {
  '/assets/cafe-header.mp4': 'indian',
  '/assets/lakeside-header.mp4': 'lakeside',
  '/assets/parisian-header.mp4': 'parisian',
  '/assets/emerald-header.mp4': 'emerald',
};
import ambMurmur from '../api/music-cafe-murmur.js';
import ambLakeside from '../api/music-lakeside-terrace.js';
import ambEmerald from '../api/music-emerald-evening.js';
import musicCasa from '../api/music-casa-bossa-nova.js';
import musicBackbay from '../api/music-backbay-lounge.js';
import musicBossa from '../api/music-bossa-antigua.js';
import musicHandler from '../api/music.js';
const MUSIC_ROUTES = {
  '/assets/music/casa-bossa-nova.mp3': musicCasa,
  '/assets/music/backbay-lounge.mp3': musicBackbay,
  '/assets/music/bossa-antigua.mp3': musicBossa,
  '/assets/music/cafe-murmur.mp3': ambMurmur,
  '/assets/music/lakeside-terrace.mp3': ambLakeside,
  '/assets/music/emerald-evening.mp3': ambEmerald,
};

if (!process.env.MICRO_PROJECTS_DATABASE_URL && existsSync('.env.local')) {
  for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (match) process.env[match[1]] = match[2].trim();
  }
}

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.md': 'text/plain', '.webp': 'image/webp', '.png': 'image/png' };
const port = Number(process.env.PORT || 3000);

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/places' || url.pathname === '/api/image' || url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico' || url.pathname === '/apple-touch-icon.png') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString();
    req.body = raw || undefined;
    res.setHeader = res.setHeader.bind(res);
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (payload) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(payload));
      return res;
    };
    res.send = (payload) => { res.end(payload); return res; };
    if (VIDEO_MOODS[url.pathname]) {
      req.url = `/api/video?mood=${VIDEO_MOODS[url.pathname]}`;
      return videoHandler(req, res);
    }
    if (MUSIC_ROUTES[url.pathname]) return MUSIC_ROUTES[url.pathname](req, res);
    const musicMatch = url.pathname.match(/^\/assets\/music\/([a-z0-9-]+)\.mp3$/);
    if (musicMatch) { req.url = `/api/music?slug=${musicMatch[1]}`; return musicHandler(req, res); }
    if (url.pathname.startsWith('/assets/') || url.pathname === '/favicon.ico' || url.pathname === '/apple-touch-icon.png') {
      const name = url.pathname.startsWith('/assets/') ? url.pathname.slice('/assets/'.length) : url.pathname.slice(1);
      req.url = `/api/assets?name=${encodeURIComponent(name)}`;
      return assetsHandler(req, res);
    }
    return (url.pathname === '/api/image' ? imageHandler : handler)(req, res);
  }
  const path = normalize(join(process.cwd(), url.pathname === '/' ? 'index.html' : url.pathname));
  if (!path.startsWith(process.cwd())) { res.statusCode = 403; return res.end(); }
  try {
    const data = await readFile(path);
    res.setHeader('Content-Type', TYPES[extname(path)] || 'application/octet-stream');
    res.end(data);
  } catch {
    res.statusCode = 404;
    res.end('not found');
  }
}).listen(port, () => console.log(`CafeLuck local: http://localhost:${port}`));
