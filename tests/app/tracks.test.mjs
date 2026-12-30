// The sound-track choice for YouTube videos that carry more than one track. It plays one such video and
// two ordinary ones, and listens (the window is muted; whether it is producing sound can still be asked).
//
// The video with several tracks is a real one that may be taken down one day. If it no longer has
// several tracks, the checks that need it are skipped, out loud, instead of failing.
import { sleep } from '../lib/harness.mjs';
import { FULL, PLAIN, TRACKS } from '../stand-ins/videos.mjs';

export const about = 'choosing a sound track, and having the choice remembered';

const T = { [TRACKS.id]: 'Weekly Billboard', [FULL.id]: 'Greatest Table Tennis', [PLAIN.id]: 'Big Buck Bunny' };

export default async function ({ trouble, makeChat, call, check, skip, page, feedDo, reopen, openChat, goTo, audible }) {
  await makeChat('Tracks', [{ platform: 'youtube', how: 'search', query: 'tracks' }]);
  const tracksOf = async id => (await call('GET', `tracks?vid=${id}`)).data;
  const state = () => feedDo(`return { button: !w.document.querySelector('#trackBtn').hidden, pref: w.localStorage.getItem('webwalk.soundTrack') };`);
  // Half-second samples of whether the app window is producing sound: # sound, . silence.
  const listen = async secs => { let line = ''; for (let i = 0; i < secs * 2; i++) { await sleep(500); const a = await audible(); line += a === true ? '#' : a === false ? '.' : '?'; } return line; };
  const silences = line => (line.match(/\.{4,}/g) || []).length;   // two seconds or more
  const menu = () => feedDo(`w.document.querySelector('#trackBtn').click(); return [...w.document.querySelectorAll('#uiMenu [role=menuitem]')].map(b => b.textContent.trim());`);
  const choose = label => feedDo(`const b = [...w.document.querySelectorAll('#uiMenu [role=menuitem]')].find(b => b.textContent.trim() === ${JSON.stringify(label)}); if (!b) return false; b.click(); return true;`);

  await reopen();
  await openChat('Tracks');
  if (!check('the feed plays', await goTo(T[FULL.id]), await trouble())) return;
  await sleep(3000);
  check('an ordinary video shows no sound-track button', !(await state()).button && (await tracksOf(FULL.id)).tracks.length < 2);
  check('a video that is not playing has no tracks to give, and a malformed request is turned down', (await tracksOf('abcdefghijk')).tracks.length === 0 && (await call('POST', 'tracks', { vid: TRACKS.id, key: 'x"|<y>' })).status === 400 && (await call('GET', 'tracks?vid=nope')).status === 400);

  if (!(await goTo(T[TRACKS.id]))) { skip('everything about the video with several tracks', `it did not play (${await trouble()}); it may have been taken down`); return; }
  await sleep(4000);
  let t = await tracksOf(TRACKS.id);
  if ((t.tracks || []).length < 2) { skip('everything about the video with several tracks', `it now has ${(t.tracks || []).length} tracks`); return; }

  check('the video with several tracks shows the sound-track button', (await state()).button, `${t.tracks.length} tracks`);
  check('with nothing chosen it plays its original', /\|original$/.test(t.now), t.now);
  const items = await menu();
  check('the menu lists every track, the original first', items.length === t.tracks.length && /original/i.test(items[0] || ''), `${items.length} entries, first "${items[0]}"`);
  const english = items.find(i => /^English/.test(i));
  if (!english) { await page.run('UI.closeMenu && UI.closeMenu()'); skip('choosing a translation', 'the video has no English track any more'); return; }
  check(`choosing "${english}" is taken`, await choose(english));
  await sleep(3000);
  t = await tracksOf(TRACKS.id);
  const pref = (await state()).pref || '';
  check('the player switched to it and the choice is remembered as a language and a kind', /^en-[A-Z]+\|dubbed$/.test(t.now) && /"kind":"dubbed"/.test(pref) && /"lang":"en-/.test(pref), `${t.now}, remembered ${pref}`);
  const heard = await listen(16);
  check('that track plays without long silences', silences(heard) === 0 && /#{20,}/.test(heard), heard);

  // Opened afresh: the remembered language is switched on without being asked.
  await reopen();
  await openChat('Tracks');
  if (check('opened again, the video plays', await goTo(T[TRACKS.id]), await trouble())) {
    await sleep(5000);
    t = await tracksOf(TRACKS.id);
    check('and the remembered language is on by itself', /^en-[A-Z]+\|dubbed$/.test(t.now) && (await state()).button, t.now);
    const again = await menu();
    check('choosing the original again is taken', await choose(again[0]));
    await sleep(2500);
    t = await tracksOf(TRACKS.id);
    const now = (await state()).pref;
    check('back on the original, and nothing is remembered any more', /\|original$/.test(t.now) && (now === 'null' || now == null), `${t.now}, remembered ${now}`);
  }
}
