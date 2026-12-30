// Minimal server for the autoplay test page and the chat app. No dependencies.
// Listens on all network interfaces so a phone on the same Wi-Fi can open it.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api } from './app/api.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const port = Number(process.env.PORT) || 5173;
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

// The frame around TikTok's player. TikTok refuses its player to a page called "localhost", so in the
// app the player sits in a small page of ours, tiktok.html, that is reached under a name of its own
// (UMANGO_TIKTOK_AT, which the app's own program sets and points at this computer; see shell/main.mjs).
// The swipe page asks for "/tiktok/<video number>" and is sent on: to that page under that name, or,
// where no name is set (this server run by itself, for a browser), straight to TikTok's player.
// Under the frame's name the server hands out that one page and nothing else, so nothing that is
// loaded inside it can reach the chats or the Library through it.
const frameAt = /^[a-z0-9][a-z0-9.-]{2,60}$/.test(process.env.UMANGO_TIKTOK_AT || '') ? process.env.UMANGO_TIKTOK_AT : '';
const TIKTOK_VARS = ['autoplay', 'muted', 'controls', 'rel'];   // each 0 or 1; anything else is dropped

function tiktokFrame(req, res, at) {
  const asked = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
  if (frameAt && asked === frameAt) {
    if (at.pathname === '/tiktok.html') return false;   // the one page there is; served as a file below
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
    return true;
  }
  const video = /^\/tiktok\/(\d{15,22})$/.exec(at.pathname);
  if (!video) return false;
  const vars = TIKTOK_VARS.filter(k => /^[01]$/.test(at.searchParams.get(k) || '')).map(k => `${k}=${at.searchParams.get(k)}`).join('&');
  res.writeHead(302, {
    location: frameAt ? `http://${frameAt}:${port}/tiktok.html?v=${video[1]}${vars && '&'}${vars}` : `https://www.tiktok.com/player/v1/${video[1]}?${vars}`,
    'cache-control': 'no-store',
  }).end();
  return true;
}

const server = http.createServer(async (req, res) => {
  try {
    if (tiktokFrame(req, res, new URL(req.url, 'http://localhost'))) return;
    // The chat app's own requests (/api/...) are answered by app/api.mjs; everything else is a file.
    if (await api(req, res, new URL(req.url, 'http://localhost'))) return;
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, {
      'content-type': types[extname(file)] || 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
  }
});

// HOST=127.0.0.1 keeps it to this computer (the app's own shell, shell/main.mjs, starts it that way).
// `listening` settles when the server is up, or fails when the address is already taken.
const host = process.env.HOST || '0.0.0.0';
export const listening = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(port, host, () => {
    console.log(`Autoplay test page`);
    console.log(`  This computer:  http://localhost:${port}/`);
    for (const list of Object.values(networkInterfaces())) {
      for (const net of list ?? []) {
        if (host === '0.0.0.0' && net.family === 'IPv4' && !net.internal) console.log(`  Same Wi-Fi:     http://${net.address}:${port}/`);
      }
    }
    resolve(port);
  });
});
