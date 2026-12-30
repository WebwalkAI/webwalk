// What the player says about the video it is showing, and the link menu. Two YouTube videos are played.
import { sleep } from '../lib/harness.mjs';
import { FULL, SHELF } from '../stand-ins/videos.mjs';

export const about = 'the lines on the player (title, source, counts, reason) and the link menu';

const T_FULL = 'Greatest Table Tennis', T_SHELF = 'Big Buck Bunny';   // the Short's real title comes from the player

export default async function ({ trouble, makeChat, call, check, page, feedDo, key, reopen, openChat, plays, goTo, catchLeaving, asked, otherWindows, closeOtherWindows, picture }) {
  await makeChat('Facts', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await reopen();
  await openChat('Facts');
  if (!check('the chat opens on its first video and plays it', await plays(T_FULL), await trouble())) return;

  const caption = () => feedDo(`const d = w.document, vis = q => { const e = d.querySelector(q); return !!e && !e.hidden && w.getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().height > 0; };
    const cap = d.querySelector('#caption').getBoundingClientRect(), f = d.querySelector('#facts');
    return { title: vis('#title') ? d.querySelector('#title').textContent : '', mark: (f.querySelector('svg') || { dataset: {} }).dataset.name || '', facts: vis('#facts') ? f.textContent : '', tip: f.dataset.tip || '',
      why: vis('#why') ? d.querySelector('#why').textContent : '', whyTip: d.querySelector('#why').dataset.tip || '', meta: vis('#meta'), pos: d.querySelector('#pos').textContent,
      aboveBar: d.querySelector('#why').getBoundingClientRect().bottom <= d.querySelector('#scrub').getBoundingClientRect().top + 2, clearOfSide: cap.right <= d.querySelector('#side').getBoundingClientRect().left + 2,
      lifted: d.body.classList.contains('lifted'), opacity: Number(w.getComputedStyle(d.querySelector('#caption')).opacity) };`);
  const showControls = () => feedDo(`w.document.body.classList.remove('ui-hidden');`);

  // ---------- the lines on the player ----------
  // YouTube's player draws its own strip along the bottom for the first seconds of a video.
  await showControls(); await sleep(300);
  let c = await caption();
  check('as a video starts, the lines sit above the strip the player draws itself', c.lifted);
  await picture('player-lines-at-start');
  await sleep(4500);
  check('a few seconds in, they drop to the bottom', !(await caption()).lifted);
  c = await caption();
  check('the title is on the player', c.title.startsWith(T_FULL), c.title);
  check('under it: the source mark, creator, views and age, and the picture quality once the player says it', c.mark === 'youtube' && /^World Table Tennis · 931K views · 3 years ago( · \d{3,4}p)?$/.test(c.facts), `${c.mark} · ${c.facts}`);
  check('its tooltip has the exact figures, the date as "around", and the day of the counts', /^YouTube · World Table Tennis\. 930,940 views\. Published around \S+ \d{4}\. Counts as of /.test(c.tip), c.tip);
  check('and the reason this video is in the feed, whole in its tooltip', /^Found by YouTube search "facts"/.test(c.why) && c.whyTip === c.why, c.why);
  check('the line repeating position and time is left out; the arrows say where you are', !c.meta && /^1\/2$/.test(c.pos), c.pos);
  check('the lines sit above the seek bar and clear of the buttons on the right', c.aboveBar && c.clearOfSide);
  const panel = await page.run(`(() => { const first = [...document.querySelector('#details').children].find(e => !e.hidden && getComputedStyle(e).display !== 'none'); return { card: !!document.querySelector('#now'), words: document.querySelector('#right').textContent.includes('Now playing'), first: first ? first.className || first.id : '' }; })()`);
  check('the right panel has no "Now playing" card and starts with its two tabs', !panel.card && !panel.words && panel.first === 'tabs', JSON.stringify(panel));
  await picture('player-lines');

  await feedDo(`w.document.body.classList.add('ui-hidden');`); await sleep(500);
  check('the lines fade with the other controls', (await caption()).opacity < 0.1);
  await showControls(); await sleep(500);
  check('and come back with them', (await caption()).opacity > 0.9);

  // A paused YouTube player draws its own strip along the bottom: the lines move up out of its way.
  const playPause = () => feedDo(`w.document.querySelector('#playBtn').click();`);
  await playPause(); await sleep(1200);
  check('paused, the lines move up above the player\'s own strip', (await caption()).lifted);
  await playPause(); await sleep(1500);
  check('they stay up for a moment after playing again', (await caption()).lifted);
  await sleep(4000);
  check('and then drop back', !(await caption()).lifted);

  // ---------- the link menu ----------
  // What would leave the app (the clipboard, the person's browser, a window on youtube.com) is caught.
  await catchLeaving();
  const menu = () => feedDo(`w.document.querySelector('#linkBtn').click(); return [...w.document.querySelectorAll('#uiMenu [role=menuitem]')].map(b => b.textContent.trim());`);
  const choose = n => feedDo(`w.document.querySelectorAll('#uiMenu [role=menuitem]')[${n}].click();`);
  const left = () => feedDo(`return { copied: w.__copied, opened: w.__opened, paused: w.document.body.classList.contains('paused') };`);
  const items = await menu();
  check('the link button opens a menu of three, each naming the platform', JSON.stringify(items) === JSON.stringify(['Copy link', 'Open on YouTube in your browser', 'Open on YouTube in a Webwalk window']), items.join(' | '));
  await picture('link-menu');
  await choose(0); await sleep(500);
  let got = await left();
  check('"Copy link" copies the plain link and playback goes on', got.copied.length === 1 && got.copied[0] === `https://www.youtube.com/watch?v=${FULL.id}` && !got.paused, JSON.stringify(got));
  await sleep(2000);
  await menu(); await choose(1); await sleep(1200);
  got = await left();
  check('"Open in your browser" asks for the link at the second it had reached, and pauses ours', new RegExp(`^https://www\\.youtube\\.com/watch\\?v=${FULL.id}&t=\\d+s$`).test(got.opened[0] || '') && got.paused, JSON.stringify(got));
  await playPause(); await sleep(2000);
  await menu(); await choose(2); await sleep(2500);
  const windows = (await asked()).windows, others = await otherWindows();
  check('"Open in a Webwalk window" opens one window, asked for that video on youtube.com at that second', windows.length === 1 && new RegExp(`^https://www\\.youtube\\.com/watch\\?v=${FULL.id}&t=\\d+s$`).test(windows[0]) && others.length === 1, `${windows.join(' ')} · ${others.length} windows`);
  check('in a test run that window is muted and does not take the keyboard', others.length === 1 && others[0].muted && !others[0].focused, JSON.stringify(others));
  check('and ours is paused', (await left()).paused);
  await closeOtherWindows();
  check('a window on a video that is not in the index is turned down, and none opens', (await call('POST', 'watch', { id: 'abcdefghijk' })).status === 400 && (await call('POST', 'watch', { id: 'https://example.com' })).status === 400 && (await otherWindows()).length === 0);
  check('nothing was handed to the person\'s own browser', (await asked()).browser.length === 0, JSON.stringify((await asked()).browser));

  // ---------- a Short: only a view count was read; the creator comes from the player ----------
  await playPause();
  await key('PageDown');
  if (check('the next video plays', await goTo(T_SHELF))) {
    await sleep(2500); await showControls(); await sleep(300);
    c = await caption();
    check('a Short shows its views, the creator once the player has said who it is, and no made-up age', c.mark === 'youtube' && / · 1\.2M views( · \d{3,4}p)?$/.test(c.facts) && !c.facts.startsWith('YouTube ·') && !/ago|today|yesterday/.test(c.facts), c.facts);
    check('the arrows say it is the second of two', c.pos === '2/2', c.pos);
  }
  void SHELF;
}
