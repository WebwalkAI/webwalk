// The Library (Saved, Liked, History) and the directory (a feed's videos as a grid or a list), in the
// app window. Two YouTube videos are played; the lists hold nothing else.
import { sleep, until } from '../lib/harness.mjs';
import { FULL, SHELF } from '../stand-ins/videos.mjs';

export const about = 'saving and history from the player, the directory, and the Library lists';

const T = { [FULL.id]: 'Greatest Table Tennis', [SHELF.id]: 'Big Buck Bunny' };
const MOVE = 700;   // the player takes under half a second to shrink into a tile or grow out of one

export default async function ({ trouble, makeChat, call, signal, check, page, feedDo, key, appKey, reopen, openChat, openList, plays, player, picture }) {
  const chat = await makeChat('Facts', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await signal(chat, 'like', SHELF.id);
  const ids = async name => ((await call('GET', `chats/lib_${name}/directory`)).data.items || []).map(i => i.id);

  const left = () => page.run(`Object.fromEntries([...document.querySelectorAll('#libLists button')].map(b => [b.querySelector('.name').textContent, { n: b.querySelector('.n').textContent, open: b.getAttribute('aria-current') === 'true', icon: b.querySelector('svg').dataset.name }]))`);
  const side = () => feedDo(`const b = q => { const e = w.document.querySelector(q); return { shown: !e.hidden, on: e.getAttribute('aria-pressed') === 'true' }; }; return { save: b('#saveBtn'), like: b('#likeBtn'), dislike: b('#dislikeBtn'), grid: !w.document.querySelector('#dirBtn').hidden && w.document.querySelector('#dirBtn svg').dataset.name };`);
  const view = () => page.run(`(() => { const shown = q => { const e = document.querySelector(q); return !!e && !e.hidden && getComputedStyle(e).display !== 'none'; }; const f = document.querySelector('#feed');
    return { dir: shown('#dir'), title: document.querySelector('#dirTitle').textContent, count: document.querySelector('#dirCount').textContent, list: document.querySelector('#dirItems').classList.contains('list'), back: shown('#dirBack'), clear: shown('#clearLib'), note: document.querySelector('#dirNote').textContent,
      tucked: f.classList.contains('tucked'), moving: !!f.style.transform, small: f.classList.contains('mini'), box: (m => { const r = f.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(m.right - r.right), bottom: Math.round(m.bottom - r.bottom) }; })(document.querySelector('#middle').getBoundingClientRect()), src: (f.getAttribute('src') || '').replace(/^.*\\?/, ''), right: shown('#right'), tabs: shown('.tabs'), lib: document.body.classList.contains('lib'),
      tiles: shown('#dir') ? [...document.querySelectorAll('#dirItems .tile')].map(t => ({ id: t.dataset.id, last: t.classList.contains('last'), part: Number((t.querySelector('.reached') || { style: { getPropertyValue: () => '' } }).style.getPropertyValue('--part') || 0), label: t.querySelector('.open').getAttribute('aria-label'), sub: t.querySelector('.sub').textContent, why: t.querySelector('.why').textContent, len: (t.querySelector('.len') || {}).textContent || '', img: !!t.querySelector('img'), mark: t.querySelector('.sub svg').dataset.name })) : [] }; })()`);
  const clickTile = id => page.run(`document.querySelector('#dirItems .tile[data-id="${id}"] .open').click()`);
  const tileMenu = id => page.run(`(() => { document.querySelector('#dirItems .tile[data-id="${id}"] .more').click(); return [...document.querySelectorAll('#uiMenu [role=menuitem]')].map(b => b.textContent.trim()); })()`);
  const choose = label => page.run(`[...document.querySelectorAll('#uiMenu [role=menuitem]')].find(b => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
  // A video of one feed can be playing in the small player while another feed's page is still loading:
  // "it plays" has to mean the page of the feed that was asked for.
  const playsIn = (feed, title, secs = 25) => until(async () => { const p = await player(); return !p.blank && p.playing && (!title || p.title.startsWith(title)) && (await feedDo('return w.location.search;')).includes(`chat=${feed}&`); }, secs);
  const settle = async () => { await page.run('UI.settleToast()'); await sleep(1300); };

  await reopen();
  let l = await left();
  check('under the chats: Saved, Liked and History, each with its icon and how many it holds', l.Saved && l.Saved.n === '' && l.Saved.icon === 'bookmark' && l.Liked.n === '1' && l.Liked.icon === 'like' && l.History.n === '' && l.History.icon === 'history', JSON.stringify(l));

  // ---------- from the player: saving, and what counts as watched ----------
  await openChat('Facts');
  if (!check('a chat opens on the player, as always', await plays(T[FULL.id]) && !(await view()).dir, await trouble())) return;
  let s = await side();
  check('its feed has Save, Like and Dislike, and a grid button above the arrows', s.save.shown && !s.save.on && s.like.shown && s.dislike.shown && s.grid === 'grid', JSON.stringify(s));
  await key('s'); await sleep(1500);
  s = await side(); l = await left();
  check('S saves the video: the button lights, Saved holds it, and the count beside the list follows', s.save.on && l.Saved.n === '1' && (await ids('saved'))[0] === FULL.id, `${JSON.stringify(s.save)} · Saved ${l.Saved.n}`);
  check('three seconds of watching put it in History', await until(async () => (await ids('history'))[0] === FULL.id, 8) && (await left()).History.n === '1');

  // ---------- to the directory and back ----------
  await key('g');
  await sleep(170);
  let v = await view();
  await picture('directory-moving');
  check('G brings up the directory, with the player on its way into the corner', v.dir && v.moving && !v.tucked, JSON.stringify({ dir: v.dir, moving: v.moving, tucked: v.tucked }));
  await sleep(900);
  v = await view();
  check('then it is the small player, bottom right, and the video plays on', v.small && !v.tucked && !v.moving && v.box.w === 356 && v.box.h === 200 && v.box.right === 16 && v.box.bottom === 16 && (await player()).playing, JSON.stringify({ small: v.small, box: v.box, player: await player() }));
  const smallOnes = () => feedDo(`const d = w.document, seen = q => { const e = d.querySelector(q); return !!e && w.getComputedStyle(e).display !== 'none' && e.getBoundingClientRect().width > 0; };
    return { own: seen('#miniPlay') && seen('#miniNext') && seen('#miniClose') && seen('#miniLine'), usual: seen('#lanes') || seen('#side') || seen('#caption') || seen('#scrub'), line: Number(w.getComputedStyle(d.querySelector('#miniLine')).getPropertyValue('--p')) };`);
  const so = await smallOnes();
  check('inside it: play, next and close and a thin line for the time, and none of the usual controls', so.own && !so.usual && so.line > 0, JSON.stringify(so));
  check('every video is there with its picture, length and short facts', v.title === 'Facts' && v.count === '2 videos' && v.tiles.length === 2 && v.tiles[0].img && v.tiles[0].len === '9:47' && v.tiles[0].mark === 'youtube' && v.tiles[0].sub === 'World Table Tennis · 931K views · 3 years ago', JSON.stringify(v.tiles[0]));
  check('the video that was playing is marked as the last one played, and only that one', (v.tiles.find(t => t.last) || {}).id === FULL.id && v.tiles.filter(t => t.last).length === 1 && v.back);
  check('a chat keeps its right panel beside the directory', v.right && v.tabs && !v.lib);
  await picture('directory-grid');
  await key('PageDown'); await sleep(900);
  check('the small player leaves the keyboard to the directory', (await player()).title.startsWith(T[FULL.id]) && (await player()).playing);

  await clickTile(SHELF.id);
  await sleep(150);
  check('picking another video starts the player growing out of that tile, and the small one is gone', (await view()).moving && !(await view()).tucked && !(await view()).small);
  check('and it plays that video', await plays(T[SHELF.id]), await trouble());
  await sleep(MOVE);
  v = await view();
  check('with the directory gone and the player back in full', !v.dir && !v.tucked && !v.moving && !v.small && v.box.w > 400);
  check('that video was liked in this chat and is not saved', (await side()).like.on && !(await side()).save.on);

  await key('g'); await sleep(1100);
  v = await view();
  const earlier = v.tiles.find(t => t.id === FULL.id);
  check('the mark follows the last video played', (v.tiles.find(t => t.last) || {}).id === SHELF.id, JSON.stringify(v.tiles.map(t => ({ id: t.id, last: t.last }))));
  check('the one before has a thin line under its picture for how far it was watched, and says so to a screen reader', earlier.part > 0 && earlier.part < 0.9 && /, watched to \d+:\d\d$/.test(earlier.label), `${earlier.part} · ${earlier.label}`);
  await appKey('Escape');
  check('Esc goes back to the video that was playing, and it plays on', await plays(T[SHELF.id]) && (await sleep(MOVE), !(await view()).dir && !(await view()).small));

  await feedDo(`w.document.querySelector('#dirBtn').click();`); await sleep(1100);
  check('the grid button does the same as G', (await view()).dir && (await view()).small);

  // ---------- the small player's own buttons ----------
  const press = q => feedDo(`w.document.querySelector('${q}').click();`);
  // Its buttons are there while the mouse is over it, and gone when the mouse has left. The mouse is
  // made up inside the page, as in the other checks. What fades is the pair in the middle, as one, and
  // the close button: two things, so 0 is none of them showing and 2 is both.
  const mouse = (type, q = '#mini') => feedDo(`w.document.querySelector('${q}').dispatchEvent(new w.PointerEvent('${type}', { pointerType: 'mouse', bubbles: ${type === 'pointermove'}, clientX: 100, clientY: 60 }));`);
  const buttons = async () => { await sleep(350); return feedDo(`const o = q => Number(w.getComputedStyle(w.document.querySelector(q)).opacity); return o('#mini .mid') + o('#miniClose');`); };
  check('left alone, the small player shows no buttons', (await buttons()) === 0);
  await mouse('pointermove');
  check('they come when the mouse is over it', (await buttons()) === 2);
  await picture('small-player');
  await press('#miniPlay');
  check('its play button pauses, in place', await until(async () => (await player()).paused, 5, 200) && (await view()).small);
  await press('#miniPlay');
  check('and plays again', await until(async () => (await player()).playing, 8, 200));
  await feedDo(`w.document.querySelector('#miniPlay').focus();`);   // as a real press leaves it
  await mouse('pointerleave');
  check('they go when the mouse leaves, also after one of them was pressed', (await buttons()) === 0);
  await mouse('pointermove');
  await page.run(`document.querySelector('#feed').dispatchEvent(new MouseEvent('mouseleave'))`);
  check('and when it is the app window that sees the mouse leave', (await buttons()) === 0);
  await press('#miniNext');
  check('its next button goes on in the feed, still small', await plays(T[FULL.id]) && (await view()).small, await trouble());
  check('and the directory\'s mark follows it', await until(async () => ((await view()).tiles.find(t => t.last) || {}).id === FULL.id, 4, 200));
  await page.run(`document.querySelector('#dirView').click()`); await sleep(300);
  v = await view();
  check('the same videos as a list, with the reason each is in the feed', v.list && /^Found by YouTube search/.test(v.tiles[0].why), v.tiles[0] && v.tiles[0].why);
  await picture('directory-list');
  await page.run(`document.querySelector('#dirView').click()`); await sleep(200);
  check('and back to the grid', !(await view()).list);
  await page.run(`document.querySelector('#dirBack').click()`);
  check('the back button returns to the video', await plays(T[FULL.id]) && (await sleep(MOVE), !(await view()).dir && !(await view()).small));

  // ---------- a Library list opens on its directory ----------
  await openList('Saved');
  await sleep(1200);
  v = await view();
  check('a Library list opens on its directory, and the chat\'s video plays on in the small player', v.dir && v.lib && v.title === 'Saved' && v.count === '1 video' && v.small && !v.tucked && (await player()).playing && (await player()).title.startsWith(T[FULL.id]) && v.src.startsWith(`chat=${chat}`) && !v.back, JSON.stringify({ title: v.title, count: v.count, small: v.small, src: v.src }));
  check('it has no right panel, and no "last played" before anything of the list was played', !v.right && v.tiles.length === 1 && v.tiles[0].id === FULL.id && !v.tiles.some(t => t.last) && (await left()).Saved.open);
  await picture('library-saved');
  await page.run(`(() => { window.__loads = 0; document.querySelector('#feed').addEventListener('load', () => window.__loads++); })()`);
  await press('#miniOpen');
  await sleep(MOVE + 600);
  v = await view();
  check('a click on the small player goes back to its chat and the full player, with nothing loaded again', !v.dir && !v.lib && !v.small && v.right && v.box.w > 400 && (await player()).playing && (await page.run('window.__loads')) === 0 && !(await left()).Saved.open, JSON.stringify({ dir: v.dir, lib: v.lib, small: v.small, box: v.box, loads: await page.run('window.__loads') }));
  await openList('Saved');
  await sleep(1200);
  check('and the list can be opened again the same way', (await view()).dir && (await view()).lib && (await view()).small);
  await clickTile(FULL.id);
  check('picking a video there plays the list from it, in place of what the small player had', await playsIn('lib_saved', T[FULL.id]) && (await sleep(MOVE), !(await view()).dir && !(await view()).small) && (await view()).src.startsWith('chat=lib_saved'), await trouble());
  s = await side();
  check('a list has Save and Like but no Dislike', s.save.shown && s.save.on && s.like.shown && !s.dislike.shown, JSON.stringify(s));
  await key('g'); await sleep(1100);
  v = await view();
  check('from the player the directory comes back with that video marked', v.dir && (v.tiles.find(t => t.last) || {}).id === FULL.id && v.back && v.small);
  await press('#miniClose');
  const stopped = await until(async () => (await player()).paused, 10, 300);
  v = await view();
  check('the small player\'s close button stops the video and puts the player away', !v.small && v.tucked && v.dir && v.back && stopped, `${JSON.stringify({ small: v.small, tucked: v.tucked, player: await player() })} · ${await trouble()}`);

  await signal(chat, 'save', SHELF.id); await sleep(1200);
  check('a video saved meanwhile appears in the open directory, on top', (await view()).tiles.map(t => t.id).join() === `${SHELF.id},${FULL.id}`);
  const menu = await tileMenu(SHELF.id);
  check('a tile\'s menu: play from here, open where it comes from, take it off the list', JSON.stringify(menu) === JSON.stringify(['Play from here', 'Open on YouTube in your browser', 'Remove from Saved']), menu.join(' | '));
  await choose('Remove from Saved'); await sleep(400);
  check('removing takes the tile away at once but not yet off the disk', (await view()).tiles.length === 1 && (await ids('saved')).length === 2);
  await page.run(`document.querySelector('#uiToast button').click()`); await sleep(400);
  check('Undo puts it back', (await view()).tiles.length === 2 && (await ids('saved')).length === 2);
  await tileMenu(SHELF.id); await choose('Remove from Saved'); await sleep(300);
  await settle();
  check('left alone, it is gone for good and the count follows', JSON.stringify(await ids('saved')) === JSON.stringify([FULL.id]) && (await view()).tiles.length === 1 && (await left()).Saved.n === '1');
  await signal(chat, 'save', SHELF.id); await sleep(1200);
  await page.run(`(() => { window.__loads = 0; document.querySelector('#feed').addEventListener('load', () => window.__loads++); })()`);
  await clickTile(SHELF.id);
  const played = await plays(T[SHELF.id]); await sleep(MOVE);
  // The frame says it has loaded only when every player in it has, which can be after the first one plays.
  const loadedAgain = await until(async () => (await page.run('window.__loads')) >= 1, 12, 300);
  check('a video the list\'s player did not hold is played by loading the player again at it', played && !(await view()).dir && loadedAgain, `played ${played}, directory ${(await view()).dir}, loaded again ${loadedAgain} · ${await trouble()}`);

  // ---------- History, and clearing it ----------
  await sleep(3500);
  const before = await ids('history');
  await openList('History');
  await sleep(1200);
  v = await view();
  check('History lists what was watched, most recent first, and can be cleared', v.dir && v.title === 'History' && v.clear && v.tiles.length === 2 && before[0] === SHELF.id, before.join(' '));
  await page.run(`document.querySelector('#clearLib').click()`); await sleep(300);
  check('clearing empties the list on screen, with a moment to undo', (await view()).tiles.length === 0 && (await ids('history')).length === 2);
  await settle();
  v = await view();
  check('then it is empty for good and says so', (await ids('history')).length === 0 && v.dir && v.tiles.length === 0 && v.note === 'Nothing watched yet.' && !v.clear && !v.back && (await left()).History.n === '', v.note);

  // ---------- back to a chat ----------
  await openChat('Facts');
  check('opening a chat again: its player in full in place of the small one, the right panel, no directory', (await playsIn(chat, '')) && !(await view()).dir && !(await view()).small && (await view()).right && !(await view()).lib, await trouble());
}
