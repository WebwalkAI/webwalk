// The Recipe tab with a YouTube channel and one playlist among a feed's sources (2026-12-31): what
// they are called once read, and the two kinds in the list of kinds to add. One YouTube video is
// started, once. The readers are stand-ins.
import { until } from '../lib/harness.mjs';

export const about = 'the Recipe tab: a channel and one playlist called by YouTube\'s names for them, and both among the kinds that can be added';

export default async function ({ call, check, page, reopen, openChat, plays, trouble, picture }) {
  const yt = (how, query) => ({ platform: 'youtube', how, query });
  const made = await call('POST', 'chats', { title: 'Sources', recipe: { sources: [yt('search', 'facts'), yt('channel', '@standinone'), yt('channel', '@standintwo table tennis serves'), yt('playlist', 'PLstandin0000000001')] } });
  const chat = made.data.id;
  await call('PATCH', `chats/${chat}`, { auto: false });
  let calm = 0;
  await until(async () => { const c = (await call('GET', `chats/${chat}`)).data; calm = c.busy || c.status ? 0 : calm + 1; return calm >= 4; }, 30, 250);
  await reopen();
  await openChat('Sources');
  if (!check('the chat opens and plays', await plays('Greatest Table Tennis'), await trouble())) return;
  await page.run(`document.querySelector('#tabRecipe').click()`);
  const look = () => page.run(`(() => {
    const rows = [...document.querySelectorAll('#sources li')].map(li => { const what = li.querySelector('.what'); return what ? [...what.childNodes].map(n => n.textContent).join(' | ') : li.textContent; });
    const kind = document.querySelector('#kind');
    return { rows, kinds: [...kind.options].map(o => o.textContent), wide: [...document.querySelectorAll('#sources li')].every(li => li.scrollWidth <= li.clientWidth + 1) };
  })()`);
  await until(async () => (await look()).rows.length === 4, 8, 200);
  const v = await look();
  check('a channel is shown by the name YouTube gives it', v.rows.some(r => /^YouTube channel \| Stand-in channel standinone \| Read /.test(r)), v.rows.join(' ## '));
  check('with the words searched for inside it after the name', v.rows.some(r => /^YouTube channel \| Stand-in channel standintwo · table tennis serves \| Read /.test(r)), v.rows.join(' ## '));
  check('a playlist is shown by its name and not by its number', v.rows.some(r => /^YouTube playlist \| The stand-in playlist 0001 \| Read /.test(r)) && !v.rows.some(r => /PLstandin/.test(r)), v.rows.join(' ## '));
  check('no row runs out of its line', v.wide);
  check('a channel and one playlist are among the kinds that can be added', v.kinds.includes('YouTube channel') && v.kinds.includes('One YouTube playlist'), v.kinds.join(' | '));
  await page.run(`(() => { const k = document.querySelector('#kind'); k.value = 'youtube/playlist'; k.dispatchEvent(new Event('change')); })()`);
  const row = await page.run(`(() => { const k = document.querySelector('#kind'), q = document.querySelector('#query'); return { hint: q.placeholder, whole: (() => { const c = document.createElement('canvas').getContext('2d'); c.font = getComputedStyle(k).font; const s = getComputedStyle(k); return c.measureText(k.options[k.selectedIndex].textContent).width + parseFloat(s.paddingLeft) + parseFloat(s.paddingRight) + 18 <= k.getBoundingClientRect().width; })(), room: Math.round(q.getBoundingClientRect().width) }; })()`);
  check('choosing one says what to type, the kind\'s name is not cut short, and there is room left to type in', row.hint === 'its address' && row.whole && row.room >= 100, JSON.stringify(row));
  await picture('recipe-with-a-channel-and-a-playlist');
}
