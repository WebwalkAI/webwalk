// What the judge is shown of a video besides its title. A YouTube search result carries a line of the
// video's description and the names of its chapters, and since 2026-12-31 the reader keeps both and
// the judge sees them, so a rule can be answered for a video whose title does not say enough.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';
import { FULL } from '../stand-ins/videos.mjs';

export const about = 'the judge is shown a video\'s description line and chapter names, each cut to a length';

const found = [{ how: 'search', query: 'what is written', at: '2026-12-01T00:00:00.000Z' }];
const one = (n, more) => ({ ...FULL, key: `youtube:writtenAbout${n}`, id: `writtenAbout${n}`, title: `A resort review numbered ${n}`, author: `Maker ${n}`, authorId: '', foundBy: found, ...more });
const VIDEOS = [
  one(1, {}),                                                              // its title alone: the judge cannot tell
  one(2, { chapters: 'Intro; Lifts; Flat sections; Verdict' }),            // its chapters say it
  one(3, { about: 'Where the flat sections are, and how to carry speed through them.' }),   // its description says it
  // A line far longer than the judge is shown: the word at its end must never reach the judge.
  one(4, { chapters: `Flat sections; ${'Another part of the mountain; '.repeat(20)}UNSEENWORD` }),
];

// The judge says yes about a line that speaks of flat sections, no about one that holds the word
// from beyond the cut, and cannot tell about any other.
export const prepare = ({ dataDir, indexFile }) => {
  writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: { yes: ['lat sections'], no: ['UNSEENWORD'] } }));
  writeFileSync(indexFile, JSON.stringify(Object.fromEntries(VIDEOS.map(e => [e.key, e]))));
};

export default async function ({ call, check }) {
  const get = async chat => (await call('GET', `chats/${chat}`)).data;
  const items = async chat => (await call('GET', `chats/${chat}/directory`)).data.items || [];
  const recipe = { sources: [{ platform: 'youtube', how: 'search', query: 'what is written' }],
    rules: [{ name: 'shows the flats', ask: 'Does this say where the flat sections are?', want: 'yes', strength: 'must', unsure: 'out' }] };
  const id = (await call('POST', 'chats', { title: 'What is written', recipe })).data.id;
  await call('PATCH', `chats/${id}`, { auto: false });
  let n = 0;
  await until(async () => { const c = await get(id); n = c.busy || c.thinking || c.status || c.checking ? 0 : n + 1; return n >= 6; }, 60, 250);
  const keys = (await items(id)).map(v => v.key);
  const has = k => keys.includes(VIDEOS[k - 1].key);
  check('a video whose chapters say it passes a rule its title could not answer', has(2), keys.join(' '));
  check('and so does one whose description line says it', has(3), keys.join(' '));
  check('a video with its title alone is left out by a rule that keeps only what plainly passes', !has(1), keys.join(' '));
  check('a chapter line is cut to a length before the judge sees it: a word beyond the cut never reaches the judge', has(4), keys.join(' '));
}
