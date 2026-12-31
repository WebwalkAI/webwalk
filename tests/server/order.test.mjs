// How a list is laid out across its sources. Until 2026-12-31 it was one video from each source in
// turn, whatever was known of them, and a measured feed in which a fifth of the videos were clips no
// rule could vouch for opened with half of its first thirty being those. Now the source whose next
// video stands best has the next place, no source is left behind for long, and one maker's videos are
// spread among the others'.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';
import { FULL, LIST_MANY } from '../stand-ins/videos.mjs';

export const about = 'a list opens with what the judge is sure of, leaves no source behind, and spreads one maker\'s videos';

// Nine videos by two makers, known before any read as found by one search: six by one, then three by another.
const found = [{ how: 'search', query: 'two makers', at: '2026-12-01T00:00:00.000Z' }];
const by = (n, maker) => ({ ...FULL, key: `youtube:spreadMaker${n}`, id: `spreadMaker${n}`, title: `A video numbered ${n}`, author: maker, authorId: `UC${maker.replace(/\W/g, '').padEnd(22, 'x')}`, foundBy: found });
const SPREAD = [...[1, 2, 3, 4, 5, 6].map(n => by(n, 'First Maker')), ...[7, 8, 9].map(n => by(n, 'Second Maker'))];

// The judge says yes about the five videos of a small playlist, whose titles speak of a year or of
// being heard, and cannot tell about the twelve of a big one ("Song number 3 of twelve").
const sureOf = words => JSON.stringify({ judge: { yes: words } });
export const prepare = ({ dataDir, indexFile }) => {
  writeFileSync(join(dataDir, 'stand-in.json'), sureOf(['year', 'heard']));
  writeFileSync(indexFile, JSON.stringify(Object.fromEntries(SPREAD.map(e => [e.key, e]))));
};

const lists = query => ({ platform: 'youtube', how: 'playlists', query });
const must = (name, ask) => ({ name, ask, want: 'yes', strength: 'must' });

export default async function ({ call, check, dataDir }) {
  const get = async chat => (await call('GET', `chats/${chat}`)).data;
  const calm = async chat => { let n = 0; await until(async () => { const c = await get(chat); n = c.busy || c.thinking || c.status ? 0 : n + 1; return n >= 6; }, 40, 250); };
  const make = async (title, recipe) => { const id = (await call('POST', 'chats', { title, recipe })).data.id; await call('PATCH', `chats/${id}`, { auto: false }); return id; };
  const items = async chat => (await call('GET', `chats/${chat}/directory`)).data.items || [];
  const settled = async (chat, count) => { await until(async () => { const all = await items(chat); return all.length === count && !all.some(v => /not checked yet/.test(v.why || '')); }, 40, 250); await calm(chat); return items(chat); };
  const many = new Set(LIST_MANY.map(v => v.key));

  // The big playlist is named first, so by turns alone it would open the list and have every other place.
  const sure = await settled(await make('Sure first', { sources: [lists('many songs'), lists('songs')], rules: [must('of a year', 'Does this speak of a year?')] }), 17);
  check('the five videos the judge is sure of come before the twelve it could not tell about', sure.length === 17 && sure.slice(0, 5).every(v => !many.has(v.key)), sure.slice(0, 6).map(v => v.title).join(' / '));

  // The other way round: the judge is sure of the twelve and cannot tell about the five.
  writeFileSync(join(dataDir, 'stand-in.json'), sureOf(['of twelve']));
  const kept = await settled(await make('None left behind', { sources: [lists('many songs'), lists('songs')], rules: [must('numbered', 'Is this one numbered?')] }), 17);
  const firstOther = kept.findIndex(v => !many.has(v.key));
  check('the list opens with what the judge is sure of', kept.length === 17 && many.has(kept[0].key) && many.has(kept[1].key) && many.has(kept[2].key), kept.slice(0, 3).map(v => v.title).join(' / '));
  check('and the source it could not tell about is not left to the end: it has a place among the first eight', firstOther >= 3 && firstOther < 8, `its first video stands at place ${firstOther + 1}`);
  check('nor does it get every other place, as it did by turns', kept.slice(0, 12).filter(v => !many.has(v.key)).length <= 3, `${kept.slice(0, 12).filter(v => !many.has(v.key)).length} of the first twelve`);

  // One source, no rule: six videos by one maker stand before three by another, and are spread among them.
  const spread = await settled(await make('Two makers', { sources: [{ platform: 'youtube', how: 'search', query: 'two makers' }] }), 11);
  const makers = spread.map(v => v.author || '');
  let longest = 0, run = 0;
  makers.slice(0, 6).forEach((m, i) => { run = m && m === makers[i - 1] ? run + 1 : 1; longest = Math.max(longest, run); });
  check('while another maker\'s video is there to take, no maker has two places in a row', spread.length === 11 && longest === 1, makers.join(' / '));
  check('and every video is still in the list', SPREAD.every(e => spread.some(v => v.key === e.key)));
}
