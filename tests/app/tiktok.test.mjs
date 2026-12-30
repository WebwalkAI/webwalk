// The page of ours around TikTok's player, and what a feed does when TikTok says "too many requests".
// TikTok cannot be reached from the test copy (that is proved when it starts), so its player never
// loads here. What is looked at is our own frame, which the test copy serves itself, and the swipe
// page's answer to a refusal. The refusal is made up, and sent from inside our frame the way TikTok's
// player sends a real one through it. One YouTube video is played, muted.
import { APP_PORT, TIKTOK_AT, sleep, until } from '../lib/harness.mjs';
import { TIKTOK, TIKTOK_OLD } from '../stand-ins/videos.mjs';

export const about = 'the frame around TikTok\'s player, and resting when TikTok refuses';

const SAID = /TikTok is not answering/;

export default async function ({ trouble, call, makeChat, check, feedDo, main, reopen, openChat, key, player, picture }) {
  const id = await makeChat('Mixed', [{ platform: 'tiktok', how: 'tag', query: 'octopus' }, { platform: 'youtube', how: 'search', query: 'facts' }]);
  const feed = (await call('GET', `chats/${id}/feed`)).data;
  const mains = (feed.rows || []).map(r => r.main);
  const tiktoks = [TIKTOK.id, TIKTOK_OLD.id];
  if (!check('the feed holds both TikTok videos and something from YouTube', tiktoks.every(v => mains.includes(v)) && mains.some(v => !tiktoks.includes(v)), mains.join(' '))) return;
  // Which video is in front is told by its title.
  const titleOf = Object.fromEntries(tiktoks.map(v => [(feed.meta[v] || {}).title || '', v]));
  const now = async () => { const p = await player(); return p.blank ? '' : (titleOf[p.title] || 'not TikTok'); };

  // What the swipe page shows and has noted: its TikTok frames, the line it is showing the viewer, the
  // rest it has written down, and its own log.
  const look = () => feedDo(`const d = w.document; if (!d.querySelector('#title') || !w.webwalkLog) return null;
    return { frames: [...d.querySelectorAll('.tt iframe')].map(f => ({ src: f.getAttribute('src'), hidden: f.classList.contains('loading') })),
      notice: d.body.classList.contains('flash') ? d.querySelector('#notice').textContent : '', kept: w.localStorage.getItem('webwalk.tiktokRest'),
      log: w.webwalkLog(400).map(String) };`);
  const count = (s, what) => s.log.filter(l => what.test(l)).length;
  const stepTo = async (want, steps = 8) => {
    for (let i = 0; i < steps; i++) { if (want(await now())) return true; await key('PageDown'); await sleep(1300); }
    return want(await now());
  };
  const onTikTok = v => tiktoks.includes(v), onOther = v => v === 'not TikTok';
  // A refusal as TikTok's player gives it: said inside our frame, to the page that holds the frame.
  const refuse = vid => main.run(`(async () => {
    const win = require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/app.html'));
    const frames = win.webContents.mainFrame.framesInSubtree.filter(f => f.url.includes('/tiktok.html') && f.url.includes('v=${vid}'));
    for (const f of frames) await f.executeJavaScript("parent.postMessage({ 'x-tiktok-player': true, type: 'onPlayerError', value: { errorCode: 2005, errorType: 'TOO_MANY_REQUESTS' } }, 'http://localhost:${APP_PORT}')");
    return frames.map(f => new URL(f.url).host);
  })()`);

  await reopen();
  await openChat('Mixed');

  // ---------- the frame ----------
  let s = null;
  const up = new RegExp(`TikTok: its frame is up at http://${TIKTOK_AT.replace(/\./g, '\\.')}:${APP_PORT}$`);
  const framed = await until(async () => { s = await look(); return !!s && count(s, up) > 0; }, 25, 400);
  if (!check('a TikTok video\'s frame is our own page under the frame\'s name, not under "localhost", and it says it is up', framed, `${await trouble()} · ${JSON.stringify(s && s.frames)}`)) return;
  check('the swipe page asks this server for it by the video\'s number', s.frames.length > 0 && s.frames.every(f => /^tiktok\/\d{15,22}\?autoplay=1&muted=1&controls=0&rel=0$/.test(f.src)), JSON.stringify(s.frames));

  // ---------- TikTok refuses ----------
  if (!check('the feed can be brought to a TikTok video', await stepTo(onTikTok), await trouble())) return;
  await sleep(1500);
  const refused = await now();
  let from = await refuse(refused);
  if (Array.isArray(from) && !from.length) { await sleep(900); from = await refuse(refused); }   // its frame was being replaced just then
  check('the refusal comes through our frame', Array.isArray(from) && from.length > 0 && from.every(h => h === `${TIKTOK_AT}:${APP_PORT}`), JSON.stringify(from));
  await sleep(300);
  s = await look();
  check('told "too many requests", the page says that TikTok is not answering', SAID.test(s.notice), s.notice);
  let kept = null;
  try { kept = JSON.parse(s.kept); } catch { /* nothing written */ }
  const minutes = kept ? (kept.until - Date.now()) / 60e3 : 0;
  check('TikTok is rested for ten minutes, and that is written down', minutes > 9.5 && minutes <= 10 && kept.step === 1, String(s.kept));
  check('TikTok\'s own screen, which sends the viewer away, is not shown', s.frames.some(f => f.src.includes(refused) && f.hidden), JSON.stringify(s.frames));
  await picture('tiktok-refused');
  check('and the feed goes on to a video that plays', await until(async () => { const p = await player(); return !p.blank && p.playing && onOther(await now()); }, 25, 400), await trouble());

  // ---------- while it rests ----------
  await sleep(2500);   // the line said at the refusal has gone by now
  // (A video that was already passed over once is not even asked for again, so what is counted is frames.)
  const framesBefore = count(await look(), /its frame is up/);
  let again = false, stopped = false;
  for (let i = 0; i < mains.length + 1; i++) {
    await key('PageDown');
    for (let n = 0; n < 4; n++) { await sleep(400); s = await look(); if (SAID.test(s.notice)) again = true; }
    if (onTikTok(await now())) stopped = true;
  }
  s = await look();
  check('going round the feed while TikTok rests, no frame is made for its videos', count(s, /its frame is up/) === framesBefore && count(s, /not loaded: TikTok is resting/) > 0,
    `frames ${framesBefore} → ${count(s, /its frame is up/)}; passed over without loading: ${count(s, /not loaded: TikTok is resting/)}`);
  check('they are passed over, with nothing said again', !stopped && !again && onOther(await now()), `stopped on one: ${stopped}; said again: ${again}; now ${await now()}`);

  // ---------- the app opened again ----------
  await reopen();
  await openChat('Mixed');
  await until(async () => !!(await look()), 15, 300);
  if (onTikTok(await now())) await sleep(3500);   // it opens on the video it was left on; a TikTok one is passed over once more
  await stepTo(onTikTok, mains.length + 1);
  await sleep(1200);
  s = await look();
  check('opened again, it still rests: no TikTok frame is made', s.frames.length === 0 && count(s, /not loaded: TikTok is resting/) > 0 && count(s, /its frame is up/) === 0, JSON.stringify(s.frames));

  // ---------- the rest is over ----------
  await feedDo(`w.localStorage.removeItem('webwalk.tiktokRest');`);
  await reopen();
  await openChat('Mixed');
  await until(async () => !!(await look()), 15, 300);
  if (!check('once the rest is over, the feed stops on a TikTok video again', await stepTo(onTikTok, mains.length + 1), await trouble())) return;
  const stays = await now();
  check('and its frame is loaded afresh', await until(async () => { s = await look(); return count(s, /its frame is up/) > 0 && s.frames.some(f => f.src.includes(stays)); }, 15, 400), JSON.stringify(s.frames));
  await sleep(2500);
  check('it is waited for, not passed over', (await now()) === stays && !SAID.test((await look()).notice), await now());
}
