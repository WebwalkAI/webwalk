// What the window shows of a feed being checked, of the question the app asks about it, of the next
// steps the chat offers, and of a link that names videos. Two YouTube videos are started, each once.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULL, SHELF } from '../stand-ins/videos.mjs';
import { sleep, until } from '../lib/harness.mjs';

export const about = 'the window: videos still being checked, the app\'s question with its answers, the chat\'s offers, and a link\'s own videos';

// The judge says no to the twelve numbered songs and yes to the other two videos, and takes eight
// seconds over each of its two rounds, so that the window can be looked at while the checking goes on.
const JUDGE = { no: ['Song number'], yes: ['Table Tennis', 'shelf'] };
const OFFERS = [{ label: 'Add the sea', say: 'Also include videos about the sea.' }];
const standIn = (dataDir, wait) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: { ...JUDGE, wait }, offers: OFFERS }));
export const prepare = ({ dataDir }) => standIn(dataDir, 8000);

const T_FULL = 'Greatest Table Tennis';

export default async function ({ call, check, page, main, dataDir, key, reopen, openChat, plays, trouble, picture }) {
  const look = () => page.run(`(() => {
    const text = e => (e ? e.textContent : ''), all = q => [...document.querySelectorAll(q)];
    const row = name => text((all('#chats .pick').find(p => text(p.querySelector('.name')) === name) || document).querySelector('.sub'));
    const q = document.querySelector('.msg.note.question');
    return { songs: row('Songs'), count: text(document.querySelector('#dirCount')), tiles: all('#dirItems .tile').length, dim: all('#dirItems .tile.checking').length,
      question: q ? text(q.firstChild) : '', answers: q ? [...q.querySelectorAll('.answers .pill')].map(b => b.textContent + ' / ' + b.dataset.tip) : [], chose: q ? text(q.querySelector('.chose')) : '',
      offers: all('.offers').length, offer: all('.offers .pill').map(b => b.textContent + ' / ' + b.dataset.tip), you: all('.msg.you').map(text), box: document.querySelector('#say').value };
  })()`);

  // ---------- while the feed is being checked ----------
  const made = await call('POST', 'chats', { title: 'Songs', recipe: { sources: [{ platform: 'youtube', how: 'search', query: 'facts' }, { platform: 'youtube', how: 'playlists', query: 'many songs' }],
    rules: [{ name: 'no numbered songs', ask: 'Is this something other than a numbered song?', want: 'yes', strength: 'must' }] } });
  const chat = made.data.id;
  await call('PATCH', `chats/${chat}`, { auto: false });
  // Both sources are read first; the window is opened once the judge has all fourteen before it.
  await until(async () => ((await call('GET', 'chats')).data.find(c => c.id === chat) || {}).checking === 14, 10, 150);
  await reopen();
  let v = await look();
  check('the list of chats does not count a video before it is checked, and says how many are being checked', /^0 videos · checking 14 more$/.test(v.songs), v.songs);
  await openChat('Songs');
  if (!check('the chat opens and plays', await plays(T_FULL), await trouble())) return;
  await key('g');
  await until(async () => (await look()).tiles > 0, 8, 200);
  v = await look();
  check('the grid says the same, and shows the unchecked ones dimmed', /^\d+ videos? · checking \d+ more$/.test(v.count) && v.dim > 0 && v.dim < v.tiles, `${v.count} · ${v.dim} of ${v.tiles} dimmed`);
  await picture('feed-being-checked');

  // ---------- the question ----------
  standIn(dataDir, 0);   // from the next round on the judge answers at once
  await until(async () => (await look()).question, 40, 300);
  v = await look();
  check('once it is checked the count is what stayed, and nothing is dimmed', v.count === '2 videos' && v.dim === 0 && v.tiles === 2 && v.songs === '2 videos · 2 sources', `${v.count} · ${v.dim} dimmed · ${v.songs}`);
  check('the app asks about the rule that left out most of the feed', v.question === 'The rule "no numbered songs" left out 12 of the 14 videos found. It can also only sort: videos that pass come first, and the rest stay in.', v.question);
  check('with three answers to press, each saying what it does', v.answers.length === 3 && v.answers[1] === 'Sort, do not cut / Every video stays; the ones that pass the rule come first', v.answers.join(' | '));
  await picture('question-about-a-rule');
  await page.run(`[...document.querySelectorAll('.msg.note.question .answers .pill')].find(b => b.textContent === 'Sort, do not cut').click()`);
  await until(async () => { const l = await look(); return l.chose && l.tiles === 14; }, 20, 250);
  v = await look();
  check('a pressed answer is said under the question, its buttons go, and the feed has all fourteen', v.chose === 'You chose: Sort, do not cut' && v.answers.length === 0 && v.count === '14 videos' && v.tiles === 14, `${v.chose} · ${v.count}`);
  check('the player went on with its video through all of it', await plays(T_FULL, 5), await trouble());
  await picture('question-answered');

  // ---------- the chat's offers ----------
  await page.run(`document.querySelector('#say').value = 'hello'; document.querySelector('#composer').requestSubmit(); true`);
  await until(async () => (await look()).offer.length > 0, 15, 250);
  v = await look();
  check('the chat\'s next step is a button under its answer, and its tooltip shows what it sends', v.offers === 1 && v.offer[0] === 'Add the sea / Sends: Also include videos about the sea.', v.offer.join(' | '));
  await picture('offers-under-an-answer');
  await page.run(`document.querySelector('#say').value = 'half typed'; document.querySelector('.offers .pill').click(); true`);
  await until(async () => (await look()).you.includes('Also include videos about the sea.'), 10, 200);
  await until(async () => (await look()).offer.length > 0, 15, 250);
  v = await look();
  check('pressing it sends those words as the person\'s own, and leaves what is being typed', v.you.join(' | ') === 'hello | Also include videos about the sea.' && v.box === 'half typed', `${v.you.join(' | ')} · ${v.box}`);
  check('offers stand under the latest answer only', v.offers === 1, String(v.offers));

  // ---------- a link that names videos ----------
  // What Windows does when a webwalk:// address is opened while the app runs, made here without
  // starting anything (see share-link.test.mjs). The link names the two videos in the other order.
  const code = `webwalk-${Buffer.from(JSON.stringify({ v: 1, t: 'Start here', r: { sources: [{ platform: 'youtube', how: 'search', query: 'facts' }] }, s: [SHELF.id, FULL.id] })).toString('base64url')}`;
  await main.run(`require('electron').app.emit('second-instance', {}, ['Webwalk.exe', ${JSON.stringify(`webwalk://open#${code}`)}]); true`);
  await until(() => page.run(`document.querySelector('#sharedBox').open`), 8, 200);
  const box = await page.run(`({ starts: (document.querySelector('#sharedList .starts') || {}).textContent || '', sources: document.querySelectorAll('#sharedList .item').length, note: document.querySelector('#sharedNote').textContent })`);
  check('the link is shown with what it starts with, before anything is added', box.starts === 'It starts with the 2 videos whoever shared it had in front, in their order.' && box.sources === 1 && /^Adding it makes a new chat with these videos and this recipe\./.test(box.note), JSON.stringify(box));
  await picture('link-with-its-videos');
  await page.run(`document.querySelector('#sharedYes').click()`);
  let added = null;
  await until(async () => { added = (await call('GET', 'chats')).data.find(c => c.title === 'Start here') || null; return !!added; }, 10, 250);
  const first = async () => { const f = (await call('GET', `chats/${added.id}/feed`)).data; return { list: (f.rows || []).map(r => r.main).join(), current: f.current }; };
  await until(async () => (await first()).current === SHELF.id, 25, 300);
  await sleep(1500);
  const f = await first();
  check('the new chat begins with the link\'s first video, and keeps the sender\'s order', !!added && f.current === SHELF.id && f.list === `${SHELF.id},${FULL.id}`, JSON.stringify(f));
}
