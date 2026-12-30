// The picture quality: said on the line under the title, and chosen with the app's own button, since
// YouTube's settings menu is hidden. Two ordinary YouTube videos are played, muted like every check.
import { sleep, until } from '../lib/harness.mjs';
import { FULL, PLAIN } from '../stand-ins/videos.mjs';

export const about = 'the picture quality: shown, chosen, and the choice remembered';

const T = { [FULL.id]: 'Greatest Table Tennis', [PLAIN.id]: 'Big Buck Bunny' };

export default async function ({ trouble, makeChat, call, check, skip, page, feedDo, reopen, openChat, goTo, picture }) {
  await makeChat('Quality', [{ platform: 'youtube', how: 'search', query: 'tracks' }]);
  const state = () => feedDo(`const d = w.document; return { button: !d.querySelector('#qualBtn').hidden, facts: d.querySelector('#facts').textContent, tip: d.querySelector('#facts').dataset.tip || '', pref: w.localStorage.getItem('webwalk.quality') };`);
  const shown = async () => (/(\d{3,4}p)\s*$/.exec((await state()).facts) || [])[1] || '';
  const menu = () => feedDo(`w.document.querySelector('#qualBtn').click(); return [...w.document.querySelectorAll('#uiMenu [role=menuitem]')].map(b => b.textContent.trim());`);
  const choose = label => feedDo(`const b = [...w.document.querySelectorAll('#uiMenu [role=menuitem]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(label)})); if (!b) return false; b.click(); return true;`);
  const becomes = (want, secs = 15) => until(async () => (await shown()) === want, secs, 500);

  await reopen();
  await openChat('Quality');
  if (!check('the feed plays', await goTo(T[FULL.id]), await trouble())) return;
  await sleep(1500);
  await picture('quality-line');   // the title and the line under it are still up at the start of a video
  await sleep(2500);
  const s = await state();
  check('the line under the title says the quality that is playing', !!(await shown()), s.facts);
  check('and its tooltip says how far this video goes', /Playing in \d{3,4}p/.test(s.tip), s.tip.slice(-90));
  check('the app can be asked, and a request that is not a quality is turned down', (await call('GET', 'quality')).status === 200 && (await call('POST', 'quality', { vid: FULL.id, want: 'best' })).status === 400 && (await call('POST', 'quality', { vid: 'nope', want: 'hd720' })).status === 400);
  if (!s.button) { skip('choosing a quality', `the video offers one quality only (${s.facts})`); return; }

  const items = await menu();
  await picture('quality-menu');
  check('the button lists "Automatic" and the qualities this video has, the best first', /^Automatic \(\d{3,4}p\)$/.test(items[0] || '') && items.length >= 3 && items.slice(1).every(i => /^\d{3,4}p$/.test(i)) && parseInt(items[1], 10) > parseInt(items[items.length - 1], 10), items.join(', '));
  const low = items[items.length - 1];   // the lowest one: the plainest change to see, and the lightest
  check(`choosing ${low} is taken`, await choose(low));
  check('the player switches to it, and the line says so', await becomes(low), await shown());
  const pref = (await state()).pref;
  check('the choice is remembered by its name', !!pref && pref !== 'auto' && pref !== '"auto"', String(pref));

  if (check('the next video plays', await goTo(T[PLAIN.id]), await trouble())) {
    check('and plays in the remembered quality, or the nearest it has', await until(async () => parseInt(await shown(), 10) <= Math.max(parseInt(low, 10), 240), 15, 500), await shown());
  }

  const again = await menu();
  check('choosing "Automatic" again is taken', await choose('Automatic'));
  check('nothing is remembered any more', await until(async () => /auto/.test(String((await state()).pref)), 5, 300), String((await state()).pref));
  check('and the player goes back to its own choice', await until(async () => parseInt(await shown(), 10) > parseInt(low, 10), 25, 500), `${await shown()} (the menu was ${again.join(', ')})`);
  await page.run('UI.closeMenu && UI.closeMenu()');
}
