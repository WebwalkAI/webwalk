// One YouTube channel and one particular playlist as sources of a feed (2026-12-31). Until then a
// recipe could search YouTube by words and nothing else, so a channel that is about the very thing
// asked for could not be drawn on. A channel is named by its handle, a playlist by its number, and
// either may be pasted as the address a person copied. The readers here are stand-ins.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';

export const about = 'a YouTube channel and one playlist as sources: named by a handle, a number or a pasted address, read, called by YouTube\'s name for them, and taken out when they do not exist';

// Told "build it", the director (a stand-in for Claude Code) names a channel that does not exist and
// writes a "web" source, which only the app may add.
const BUILT = { sources: [{ platform: 'youtube', how: 'search', query: 'hits' }, { platform: 'youtube', how: 'channel', query: '@nobodyatall' }, { platform: 'youtube', how: 'web', query: 'made up' }],
  maxSeconds: null, minSeconds: null, minViews: null, maxAgeMonths: null, order: null, exclude: [], rules: [] };
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ recipe: BUILT }));

export default async function ({ call, check }) {
  const get = async chat => (await call('GET', `chats/${chat}`)).data;
  const items = async chat => (await call('GET', `chats/${chat}/directory`)).data.items || [];
  const calm = async chat => { let n = 0; await until(async () => { const c = await get(chat); n = c.busy || c.thinking || c.status ? 0 : n + 1; return n >= 5; }, 40, 250); };
  const yt = (how, query) => ({ platform: 'youtube', how, query });

  // ---------- how they are named ----------
  const sources = [yt('channel', 'https://www.youtube.com/@StandInOne/videos'), yt('channel', '@standintwo   table tennis serves'), yt('channel', 'some channel name'), yt('channel', '@x'),
    yt('playlist', 'https://www.youtube.com/playlist?list=PLstandin0000000001&si=abc'), yt('playlist', 'the best playlist'), yt('web', 'typed by hand')];
  const id = (await call('POST', 'chats', { title: 'Channels', recipe: { sources } })).data.id;
  await call('PATCH', `chats/${id}`, { auto: false });
  let c = await get(id);
  const kept = c.recipe.sources.map(s => `${s.how}:${s.query}`);
  check('a channel is kept as its handle, also when its address was pasted, with the words to search for after it', kept.includes('channel:@StandInOne') && kept.includes('channel:@standintwo table tennis serves'), kept.join(' | '));
  check('a playlist is kept as the number in its address', kept.includes('playlist:PLstandin0000000001'), kept.join(' | '));
  check('a channel\'s name that is no handle, a handle too short to be one, and words where a playlist\'s number belongs are not sources', !kept.some(k => /some channel|@x$|best playlist/.test(k)), kept.join(' | '));

  // ---------- what reading them brings ----------
  await calm(id);
  const all = await items(id);
  const why = word => (all.find(v => (v.title || '').includes(word)) || {}).why || '';
  check('each of the three was read: four videos from each', all.filter(v => /newest|has on table tennis serves|Chosen for the playlist/.test(v.title || '')).length === 12, all.map(v => v.title).join(' | '));
  check('a video says the channel it was found on, by the name YouTube gives the channel', /^Found by YouTube channel Stand-in channel StandInOne/.test(why('newest')), why('newest'));
  check('and one found by a search inside a channel says what was searched for', /^Found by YouTube channel Stand-in channel standintwo, searched for "table tennis serves"/.test(why('has on table tennis')), why('has on table tennis'));
  check('a playlist is called by its name, tidied, and not by its number', /^Found by YouTube playlist "The stand-in playlist 0001"/.test(why('Chosen for the playlist')), why('Chosen for the playlist'));
  c = await get(id);
  const noted = (c.sourceNotes || []).find(n => n.key === 'youtube/playlist/plstandin0000000001') || {};
  check('the Recipe tab is told that name too', noted.name === 'The stand-in playlist 0001' && /^Read /.test(noted.text || ''), JSON.stringify(noted));

  // ---------- one that does not exist ----------
  await call('PUT', `chats/${id}/recipe`, { recipe: { ...c.recipe, sources: [...c.recipe.sources, yt('channel', '@nobodyhere'), yt('playlist', 'PLzzzz00000000000')] } });
  await until(async () => !(await get(id)).recipe.sources.some(s => /nobody|zzzz/.test(s.query)), 30, 250);
  await calm(id);
  c = await get(id);
  const notes = (c.messages || []).filter(m => m.role === 'note').map(m => m.text);
  check('a channel and a playlist that do not exist are taken out of the recipe', !c.recipe.sources.some(s => /nobody|zzzz/.test(s.query)) && c.recipe.sources.length === 3, c.recipe.sources.map(s => s.query).join(' | '));
  check('and the person is told which, and that it was taken out', notes.some(t => t === 'YouTube has no channel @nobodyhere. It was taken out of the recipe.') && notes.some(t => t === 'YouTube has no playlist with the number PLzzzz00000000000. It was taken out of the recipe.'), notes.join(' | '));

  // ---------- a reader that ends without saying how ----------
  // Node ends a script that is left waiting with the number 13, which is also the readers' number for
  // "nothing by that name exists". Neither of these two channels is missing.
  await call('PUT', `chats/${id}/recipe`, { recipe: { ...c.recipe, sources: [...c.recipe.sources, yt('channel', '@endsoddly'), yt('channel', '@diesearly')] } });
  await until(async () => (await items(id)).some(v => /before the browser went away/.test(v.title || '')), 40, 250);
  await calm(id);
  c = await get(id);
  const after = (c.sourceNotes || []).filter(n => /endsoddly|diesearly/.test(n.key));
  check('a read whose reader had written down what it found counts as read, however the reader ended', (await items(id)).filter(v => /before the browser went away/.test(v.title || '')).length === 4 && /^Read /.test((after.find(n => /endsoddly/.test(n.key)) || {}).text || ''), JSON.stringify(after));
  check('one whose reader ended before it found anything is a read that did not finish, and not a channel that does not exist', c.recipe.sources.some(s => s.query === '@diesearly') && c.recipe.sources.some(s => s.query === '@endsoddly') && /did not finish loading/.test((after.find(n => /diesearly/.test(n.key)) || {}).text || '') && !(c.messages || []).some(m => /no channel @(diesearly|endsoddly)/.test(m.text)), JSON.stringify(after));

  // ---------- from the director ----------
  const made = (await call('POST', 'chats', { title: 'New chat' })).data.id;
  await call('PATCH', `chats/${made}`, { auto: false });
  await call('POST', `chats/${made}/messages`, { text: 'build it' });
  await until(async () => { const m = (await get(made)).messages || []; return m.some(x => x.role === 'director'); }, 20, 200);
  await until(async () => !(await get(made)).recipe.sources.some(s => /nobody/.test(s.query)), 30, 250);
  await calm(made);
  c = await get(made);
  check('a channel the director named from memory that does not exist is taken out as well', c.recipe.sources.length === 1 && c.recipe.sources[0].query === 'hits', JSON.stringify(c.recipe.sources));
  check('the director cannot write a source of the kind that only a search of the web adds', !c.recipe.sources.some(s => s.how === 'web') && !JSON.stringify(c.changes || []).includes('made up'));
  check('with Claude Code answering, whose web search shows no videos, a new feed is not researched and nothing is said of it', !(c.messages || []).some(m => m.scout) && !(c.log || []).some(l => /web search/i.test(l.text)), JSON.stringify((c.log || []).map(l => l.text).slice(-4)));
}
