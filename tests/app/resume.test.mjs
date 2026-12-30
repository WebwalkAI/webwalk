// A long video that was left part-way goes on from there, and the player reports where it is. One
// ordinary YouTube video of nearly ten minutes is played, muted like every check.
import { sleep, until } from '../lib/harness.mjs';
import { FULL } from '../stand-ins/videos.mjs';

export const about = 'a long video goes on from where it was left, and can be started over';

const T_FULL = 'Greatest Table Tennis', LENGTH = 587;

export default async function ({ trouble, makeChat, call, check, feedDo, reopen, openChat, plays, key, picture }) {
  const chat = await makeChat('Resume', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  const reachedNow = async () => ((await call('GET', `chats/${chat}/feed`)).data.meta[FULL.id] || {}).reached || null;
  check('the place a video was left at, in an earlier sitting, is on record', (await call('POST', `chats/${chat}/signal`, { kind: 'reached', id: FULL.id, t: 200, d: LENGTH })).status === 200);
  await reopen();
  await openChat('Resume');
  if (!check('the chat opens on its first video and plays it', await plays(T_FULL), await trouble())) return;

  const now = () => feedDo(`const d = w.document, r = d.querySelector('#resumed'); return { mark: r.hidden ? '' : d.querySelector('#resumedAt').textContent, button: !r.hidden && !!r.querySelector('#restartBtn svg'),
    at: Number(d.querySelector('#scrub').getAttribute('aria-valuenow')), paused: d.body.classList.contains('paused'), log: (w.webwalkLog ? w.webwalkLog(8) : []).join(' | ') };`);
  check('it goes on from where it was left, and says where that is', await until(async () => { const s = await now(); return s.mark === 'Resumed at 3:20' && s.button && s.at >= 198 && s.at < 240; }, 10, 300), JSON.stringify(await now()));
  await picture('resumed');
  await feedDo(`w.document.querySelector('#restartBtn').click();`);
  check('one press starts it over, and the mark goes', await until(async () => { const s = await now(); return s.mark === '' && s.at < 20; }, 10, 300), JSON.stringify(await now()));

  // The player says where the video is when it is paused; nothing has to be left or closed for that.
  await sleep(4500);
  await feedDo(`w.document.querySelector('#playBtn').click();`);
  await until(async () => { const r = await reachedNow(); return !!r && r.t < 100; }, 8, 400);
  const r = await reachedNow();
  check('pausing puts on record where the video is now, and how long it is', !!r && r.t >= 3 && r.t < 100 && Math.abs(r.d - LENGTH) <= 2 && r.done === false, JSON.stringify(r));
  await feedDo(`w.document.querySelector('#playBtn').click();`);
  await sleep(1500);

  // Left only a few seconds in: coming to it again starts nothing over and jumps nowhere.
  await key('PageDown'); await sleep(2500);
  await key('PageUp');
  check('a video left a few seconds in just plays when come back to, with no mark', await plays(T_FULL) && (await sleep(1500), (await now()).mark === '' && (await now()).at < 100), JSON.stringify(await now()));
}
