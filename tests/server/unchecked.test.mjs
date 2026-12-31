// Videos the judge left out of its answer. On 2026-12-31 a feed of 87 videos stood with 20 of them
// "not checked yet" and nothing being checked: a pass over the videos ended, and what it had not
// got an answer for (a line the judge skipped, or whatever came after the 200 videos a pass takes)
// waited for something else to start the next pass, which could be hours.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';

export const about = 'videos the judge skipped are asked about again, and a judge that answers nothing is said and not asked for ever';

// The judge says yes about every video it answers for, and answers only for the first three of a round.
const how = first => JSON.stringify({ judge: { yes: [' | '], first } });
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), how(3));

const lists = query => ({ platform: 'youtube', how: 'playlists', query });
const must = (name, ask) => ({ name, ask, want: 'yes', strength: 'must' });

export default async function ({ call, check, dataDir }) {
  const get = async chat => (await call('GET', `chats/${chat}`)).data;
  const calm = async chat => { let n = 0; await until(async () => { const c = await get(chat); n = c.busy || c.thinking || c.status ? 0 : n + 1; return n >= 6; }, 40, 250); };
  const make = async (title, recipe) => { const id = (await call('POST', 'chats', { title, recipe })).data.id; await call('PATCH', `chats/${id}`, { auto: false }); return id; };
  const items = async chat => (await call('GET', `chats/${chat}/directory`)).data.items || [];
  const waiting = async chat => (await items(chat)).filter(v => /not checked yet/.test(v.why || '')).length;

  // Twelve videos, and a judge that answers for three a round: one pass leaves seven without an answer.
  const some = await make('Skipped lines', { sources: [lists('many songs')], rules: [must('songs', 'Is this one a song?')] });
  await until(async () => (await items(some)).length === 12 && (await waiting(some)) === 0, 40, 250);
  await calm(some);
  const c = await get(some);
  check('every video is checked in the end, though the judge skipped most lines of each round', (await items(some)).length === 12 && (await waiting(some)) === 0, `${await waiting(some)} of ${(await items(some)).length} not checked`);
  check('and nothing is said to be still checking', c.checking === 0 && !c.busy && c.videos === 12, `${c.videos} videos, checking ${c.checking}`);
  check('nothing is said about a judge that did not answer, since it did in the end', !(c.log || []).some(l => /gave no answer/.test(l.text)));

  // A judge that answers for no video at all: it is said once, and the videos stay in, unchecked.
  writeFileSync(join(dataDir, 'stand-in.json'), how(0));
  const none = await make('No answers', { sources: [lists('many songs')], rules: [must('tunes', 'Is this one a tune?')] });
  await until(async () => ((await get(none)).log || []).some(l => /gave no answer/.test(l.text)), 40, 250);
  await calm(none);
  const said = ((await get(none)).log || []).filter(l => /gave no answer/.test(l.text));
  check('a judge that answers for no video is said in the list of changes, with the number', said.length >= 1 && /^12 videos could not be checked against the rules: the judge gave no answer for them/.test(said[0].text), said.length ? said[0].text : 'nothing said');
  await new Promise(done => setTimeout(done, 3000));
  const later = ((await get(none)).log || []).filter(l => /gave no answer/.test(l.text));
  check('and it is not asked again and again: it is said once', later.length === 1 && !(await get(none)).busy, String(later.length));
  check('its videos stay in the feed, said to be not checked yet', (await items(none)).length === 12 && (await waiting(none)) === 12, `${await waiting(none)} of ${(await items(none)).length}`);
}
