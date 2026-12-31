// The videos a shared link names. Whoever shares a link says "start with these": the public page
// plays them, and until 2026-12-30 the app dropped them and built its own list from the recipe, so the
// same link began with one video in a browser and another in the app.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULL, SHELF, TRACKS } from '../stand-ins/videos.mjs';
import { until } from '../lib/harness.mjs';

export const about = 'a shared link\'s videos head the new chat\'s list, in their order, and the recipe\'s finds follow';

// The judge says no about the one video that is both named by the link and found by the recipe.
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: { no: ['Table Tennis'] } }));

const link = held => `https://share.test/webwalk-feeds/#webwalk-${Buffer.from(JSON.stringify(held)).toString('base64url')}`;
const yt = query => ({ platform: 'youtube', how: 'search', query });
// Video numbers this copy has never read. One names no video at all, as a link written by an AI may.
const ONE = 'pickedOne01', TWO = 'pickedTwo02', GONE = 'goneVideo03';
const PICKED = 'Picked by whoever shared this feed';

export default async function ({ call, check, openai }) {
  const feed = async chat => (await call('GET', `chats/${chat}/feed`)).data;
  const ids = async chat => ((await feed(chat)).rows || []).map(r => r.main);
  const calm = async chat => { let n = 0; await until(async () => { const c = (await call('GET', `chats/${chat}`)).data; n = c.busy || c.thinking || c.status ? 0 : n + 1; return n >= 4; }, 30, 250); };

  const opened = await call('POST', 'shared', { code: `look: ${link({ v: 1, t: 'Start with these', r: { sources: [yt('facts')] }, s: [ONE, FULL.id, GONE, TWO, ONE, 'not a video', 42, 'fb:1008790045035634', '<script>'] })}` });
  check('a link gives the videos it names: each once, in order, and only what has the form of a video number', opened.status === 200 && JSON.stringify(opened.data.picks) === JSON.stringify([ONE, FULL.id, GONE, TWO]), JSON.stringify(opened.data.picks));
  const many = await call('POST', 'shared', { code: link({ v: 1, t: 'Many', r: { sources: [yt('facts')] }, s: Array.from({ length: 130 }, (_, i) => `manyPick${String(i).padStart(3, '0')}`) }) });
  check('a hundred at most, the first ones', many.status === 200 && many.data.picks.length === 100 && many.data.picks[99] === 'manyPick099', String((many.data.picks || []).length));

  const made = await call('POST', 'chats', { title: opened.data.title, recipe: opened.data.recipe, picks: opened.data.picks });
  const chat = made.data.id;
  await call('PATCH', `chats/${chat}`, { auto: false });
  check('the new chat has the named videos at once, before any source is read', made.status === 200 && made.data.videos >= 3, String(made.data.videos));
  await until(async () => (await ids(chat)).includes(SHELF.id), 20, 250);
  await calm(chat);

  let list = await ids(chat);
  check('the list starts with the link\'s videos in the sender\'s order, and what the recipe found comes after', JSON.stringify(list) === JSON.stringify([ONE, FULL.id, TWO, SHELF.id]), list.join());
  check('a video the link names and the recipe also finds is there once', list.filter(id => id === FULL.id).length === 1);
  check('a number that names no video is taken off, and the chat says so', !list.includes(GONE) && JSON.stringify((await call('GET', `chats/${chat}`)).data.log).includes('1 of the videos the link named does not exist'), list.join());
  let meta = (await feed(chat)).meta;
  check('a video this copy had never read gets its name and its maker from the lookup, as plain text', meta[ONE].title === `The name of ${ONE}` && meta[ONE].author === 'Its maker' && !JSON.stringify(meta[ONE]).includes('evil'), JSON.stringify(meta[ONE]).slice(0, 200));
  check('a video the reader knows keeps what the reader said', meta[FULL.id].title === FULL.title && meta[FULL.id].author === FULL.author, meta[FULL.id].title);
  check('each says why it is there', meta[ONE].why === PICKED && meta[FULL.id].why === PICKED && meta[SHELF.id].why.startsWith('Found by'), `${meta[ONE].why} / ${meta[SHELF.id].why}`);
  check('the lookup was asked about the videos of the link and about nothing else', openai.seen.lookups.length > 0 && openai.seen.lookups.every(id => [ONE, TWO, GONE, FULL.id].includes(id)), openai.seen.lookups.join());

  // A rule of the recipe is not put to what somebody picked by hand.
  const rule = { name: 'no table tennis', ask: 'Is this video about table tennis?', want: 'no', strength: 'must' };
  await call('PUT', `chats/${chat}/recipe`, { recipe: { sources: [yt('facts')], limits: { maxSeconds: 60 }, order: null, exclude: ['greatest'], rules: [rule] } });
  await calm(chat);
  list = await ids(chat);
  check('no rule, limit or excluded word of the recipe takes a picked video out', JSON.stringify(list.slice(0, 3)) === JSON.stringify([ONE, FULL.id, TWO]), list.join());

  // Watching, and a recipe that finds other things first, leave the order as it was.
  await call('POST', `chats/${chat}/signal`, { kind: 'current', id: ONE });
  await call('PUT', `chats/${chat}/recipe`, { recipe: { sources: [yt('tracks'), yt('facts')], limits: {}, order: 'views', exclude: [], rules: [] } });
  await until(async () => (await ids(chat)).includes(TRACKS.id), 20, 250);
  await calm(chat);
  list = await ids(chat);
  check('after watching one and changing the recipe, the picked videos still come first and in order', JSON.stringify(list.slice(0, 3)) === JSON.stringify([ONE, FULL.id, TWO]) && list.includes(TRACKS.id) && new Set(list).size === list.length, list.join());

  // A link with videos and no recipe, as one written by hand may be.
  const bare = await call('POST', 'shared', { code: link({ v: 1, t: 'Only videos', s: [TWO, ONE] }) });
  check('a link that names videos and has no recipe is read too', bare.status === 200 && bare.data.recipe.sources.length === 0 && JSON.stringify(bare.data.picks) === JSON.stringify([TWO, ONE]), JSON.stringify(bare.data).slice(0, 160));
  const only = (await call('POST', 'chats', { title: bare.data.title, recipe: bare.data.recipe, picks: bare.data.picks })).data;
  check('and gives a chat that plays them in order', JSON.stringify(await ids(only.id)) === JSON.stringify([TWO, ONE]), (await ids(only.id)).join());
  check('a link with neither is still turned down', (await call('POST', 'shared', { code: link({ v: 1, t: 'Nothing', s: ['nope'] }) })).status === 400);
  const odd = (await call('POST', 'chats', { title: 'Odd', recipe: {}, picks: ['<img src=x>', 'x', { a: 1 }, null] })).data;
  check('what is no video number is not taken as one when a chat is made', odd.videos === 0 && (await ids(odd.id)).length === 0, String(odd.videos));
}
