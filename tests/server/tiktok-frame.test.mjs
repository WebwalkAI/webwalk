// Where the server sends the swipe page's request for a TikTok player, and what it hands out under
// the name the frame around the player has. Nothing outside this computer is asked.
import http from 'node:http';
import { SERVER_PORT, TIKTOK_AT } from '../lib/harness.mjs';
import { TIKTOK } from '../stand-ins/videos.mjs';

export const about = 'the frame around TikTok\'s player: where it is, and that nothing else is under its name';

// One request as it is, with no following of where it is sent on, and under any name.
const ask = (path, host) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: SERVER_PORT, path, headers: host ? { host } : {} }, res => {
    let body = '';
    res.on('data', d => { body += d; });
    res.on('end', () => resolve({ status: res.statusCode, to: res.headers.location || '', body }));
  });
  req.on('error', reject);
  req.end();
});

export default async function ({ check }) {
  const named = `${TIKTOK_AT}:${SERVER_PORT}`;

  let r = await ask(`/tiktok/${TIKTOK.id}?autoplay=1&muted=1&controls=0&rel=0`);
  check('a TikTok player is asked for by the video\'s number and sent on to our page under the frame\'s name',
    r.status === 302 && r.to === `http://${named}/tiktok.html?v=${TIKTOK.id}&autoplay=1&muted=1&controls=0&rel=0`, `${r.status} ${r.to}`);
  r = await ask(`/tiktok/${TIKTOK.id}?autoplay=1&muted=2&next=https://example.com/&rel=0`);
  check('only the player\'s four settings go along, each 0 or 1', r.to === `http://${named}/tiktok.html?v=${TIKTOK.id}&autoplay=1&rel=0`, r.to);
  r = await ask('/tiktok/not-a-number');
  check('anything that is not a video\'s number is sent nowhere', r.status === 404 && !r.to, `${r.status} ${r.to}`);
  r = await ask(`/tiktok/${TIKTOK.id}/../app.html`);
  check('nor is a number with something after it', r.status !== 302, `${r.status} ${r.to}`);

  r = await ask(`/tiktok.html?v=${TIKTOK.id}`, named);
  check('under the frame\'s name our page is there', r.status === 200 && /player\/v1/.test(r.body) && /x-tiktok-player/.test(r.body), String(r.status));
  for (const path of ['/api/library', '/api/chats', '/app.html', '/index.html', '/', `/tiktok/${TIKTOK.id}`]) {
    r = await ask(path, named);
    check(`and nothing else is: ${path}`, r.status === 404 && !r.to && r.body === 'Not found', `${r.status} ${r.body.slice(0, 40)}`);
  }
  r = await ask('/api/library', TIKTOK_AT.toUpperCase());
  check('written in capitals and without a port, it is the same name', r.status === 404, String(r.status));
  r = await ask('/api/library');
  check('under the server\'s usual name everything is as before', r.status === 200, String(r.status));
}
