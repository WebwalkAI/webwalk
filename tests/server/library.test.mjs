// The Library's three lists, through the server alone. It starts from a chat in which one video was
// liked before the Library existed, to see that like carried in.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FULL, SHELF, TIKTOK } from '../stand-ins/videos.mjs';

export const about = 'Saved, Liked and History: what goes on them, what comes off, and what they hand out';

const OLD_CHAT = 'c_0000000001';
export async function prepare({ dataDir, indexFile }) {
  const found = [{ how: 'search', query: 'facts', at: '2026-11-20T09:00:00.000Z' }];
  writeFileSync(indexFile, JSON.stringify({ [FULL.key]: { ...FULL, foundBy: found }, [SHELF.key]: { ...SHELF, foundBy: found } }));
  writeFileSync(join(dataDir, 'chats', `${OLD_CHAT}.json`), JSON.stringify({
    id: OLD_CHAT, title: 'From before', createdAt: '2026-11-20T09:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z', auto: false, messages: [],
    recipe: { sources: [{ platform: 'youtube', how: 'search', query: 'facts' }], limits: { maxSeconds: null, minSeconds: null }, exclude: [], rules: [] },
    list: [], current: null, seen: {}, liked: { [SHELF.key]: '2026-11-20T10:00:00.000Z' }, disliked: {}, log: [],
  }));
}

export default async function ({ call, makeChat, signal, dataDir, check }) {
  const counts = async () => Object.fromEntries((await call('GET', 'library')).data.lists.map(l => [l.name, l.count]));
  const ids = async name => ((await call('GET', `chats/lib_${name}/directory`)).data.items || []).map(i => i.id);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  let n = await counts();
  const liked = (await call('GET', 'library/liked')).data.items || [];
  check('at first use, a like already given in a chat is in Liked with its own date', n.liked === 1 && n.saved === 0 && n.history === 0 && liked[0].id === SHELF.id && liked[0].at.startsWith('2026-11-20'), JSON.stringify(n));

  const chat = await makeChat('Facts', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await makeChat('Others', [{ platform: 'tiktok', how: 'tag', query: 'octopus' }]);

  await signal(chat, 'save', FULL.id); await signal(chat, 'save', TIKTOK.id);
  const saved = (await call('GET', 'library/saved')).data.items;
  check('saving puts videos on top of Saved, newest first, each with what names it', saved.length === 2 && saved[0].id === TIKTOK.id && saved[0].platform === 'tiktok' && saved[0].author === 'Deep Ocean' && saved[1].id === FULL.id && saved[1].plays && saved[1].link === `https://www.youtube.com/watch?v=${FULL.id}`, JSON.stringify(saved.map(i => i.id)));
  const feed = (await call('GET', `chats/${chat}/feed`)).data;
  check('the chat\'s feed knows which of its videos are saved', feed.meta[FULL.id].saved === true && feed.meta[SHELF.id].saved === false);
  check('saving changed nothing in the chat itself', feed.rows.length === 2 && (await call('GET', `chats/${chat}`)).data.liked === 0);
  const asFeed = (await call('GET', 'chats/lib_saved/feed')).data;
  check('Saved as a feed: one row per video, each saying when it was saved, with its counts', asFeed.rows.length === 2 && asFeed.rows[0].main === TIKTOK.id && /^Saved \d+ \w+ \d{4}$/.test(asFeed.meta[TIKTOK.id].why) && asFeed.meta[TIKTOK.id].saved === true && asFeed.meta[TIKTOK.id].likes === 1922 && asFeed.meta[FULL.id].views === 930940, asFeed.meta[TIKTOK.id] && asFeed.meta[TIKTOK.id].why);
  const asDirectory = (await call('GET', 'chats/lib_saved/directory')).data;
  check('Saved as a directory: the same videos, with pictures', asDirectory.title === 'Saved' && same(asDirectory.items.map(i => i.id), [TIKTOK.id, FULL.id]) && asDirectory.items[1].thumb.includes(FULL.id) && asDirectory.items[0].saved === true);

  await signal(chat, 'like', FULL.id);
  check('a like in a chat goes on top of Liked', same(await ids('liked'), [FULL.id, SHELF.id]), (await ids('liked')).join(' '));
  await signal(chat, 'unlike', FULL.id);
  check('taking the like back takes it off Liked', same(await ids('liked'), [SHELF.id]));
  await signal(chat, 'watched', FULL.id);
  check('a watched video goes into History', same(await ids('history'), [FULL.id]));
  await signal('lib_history', 'watched', SHELF.id);
  check('watching the History list itself does not add to it or reorder it', same(await ids('history'), [FULL.id]));
  await signal('lib_saved', 'current', FULL.id);
  check('a list remembers which of its videos was playing', (await call('GET', 'chats/lib_saved/directory')).data.current === FULL.id && (await call('GET', 'chats/lib_saved/feed')).data.current === FULL.id);
  await signal(chat, 'unsave', TIKTOK.id);
  check('unsaving takes it off Saved', same(await ids('saved'), [FULL.id]));
  check('one item can be taken off a list by its number', (await call('DELETE', `library/saved?id=${FULL.id}`)).status === 200 && (await ids('saved')).length === 0);
  check('what is not a list, or not something a list takes, is turned down', (await call('GET', 'library/nope')).status === 404 && (await call('GET', 'library/__proto__')).status === 404 && (await signal('lib_saved', 'dislike', FULL.id)).status === 400 && (await signal('lib_saved', 'save', 'abcdefghijk')).status === 404 && (await call('GET', 'chats/lib_other/feed')).status >= 400);

  // A like outlives the chat it was given in.
  check('deleting a chat leaves what was liked in it on Liked', (await call('DELETE', `chats/${OLD_CHAT}`)).status === 200 && same(await ids('liked'), [SHELF.id]));

  // ---------- how far a video was watched ----------
  const reach = (feed, id, t, d) => call('POST', `chats/${feed}/signal`, { kind: 'reached', id, t, d });
  const metaOf = async feed => (await call('GET', `chats/${feed}/feed`)).data.meta;
  const chatBefore = JSON.stringify([(await call('GET', `chats/${chat}`)).data.seen, (await call('GET', `chats/${chat}/feed`)).data.rows]);
  check('where a video was left is taken from a chat', (await reach(chat, FULL.id, 760.4, 1800)).status === 200);
  let m = await metaOf(chat);
  check('the feed hands it back: the second, the length, and that it is not finished', same(m[FULL.id].reached, { t: 760, d: 1800, done: false }) && m[SHELF.id].reached === undefined, JSON.stringify(m[FULL.id].reached));
  const inChat = (await call('GET', `chats/${chat}/directory`)).data.items.find(i => i.id === FULL.id);
  const inHistory = (await call('GET', 'chats/lib_history/directory')).data.items.find(i => i.id === FULL.id);
  check('so do the directory of the chat and the History list', same(inChat.reached, { t: 760, d: 1800, done: false }) && same(inHistory.reached, inChat.reached));
  check('a Library list reports it too, and near the end the video counts as finished', (await reach('lib_history', FULL.id, 1790, 1800)).status === 200 && same((await metaOf('lib_history'))[FULL.id].reached, { t: 1790, d: 1800, done: true }));
  await reach(chat, SHELF.id, 6, 20);
  const early = (await metaOf(chat))[SHELF.id].reached;
  await reach(chat, SHELF.id, 19, 20);
  check('a clip of twenty seconds is not finished after six, and is at nineteen', early.done === false && (await metaOf(chat))[SHELF.id].reached.done === true, JSON.stringify(early));
  const bad = [await reach(chat, FULL.id, -1, 1800), await reach(chat, FULL.id, 10, 0), await reach(chat, FULL.id, 'soon', 1800), await reach(chat, FULL.id, 2000, 1800), await reach(chat, FULL.id, 10, 9e9), await reach('lib_saved', FULL.id, 10)];
  check('what is not a place in a video is turned down', bad.every(r => r.status === 400), bad.map(r => r.status).join(' '));
  check('none of it changes the chat: the same list, nothing more watched', JSON.stringify([(await call('GET', `chats/${chat}`)).data.seen, (await call('GET', `chats/${chat}/feed`)).data.rows]) === chatBefore);

  await call('DELETE', 'library/history');
  n = await counts();
  check('a list can be emptied', n.history === 0 && n.liked === 1);
  m = await metaOf(chat);
  const places = join(dataDir, 'watching.json');
  check('emptying the History forgets where every video was left, on the disk too', m[FULL.id].reached === undefined && m[SHELF.id].reached === undefined && existsSync(places) && readFileSync(places, 'utf8') === '{}');
  const kept = join(dataDir, 'library.json');
  check('the lists are kept in one file beside the chats', existsSync(kept) && JSON.parse(readFileSync(kept, 'utf8')).liked.length === 1);
}
