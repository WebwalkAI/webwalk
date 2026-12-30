// A shortest length and YouTube's Shorts. The search reader gets no length for a Short, and until
// 2026-12-29 a length that was not known passed every limit, so "nothing under a minute" kept them all.
import { FULL, SHELF } from '../stand-ins/videos.mjs';
import { until } from '../lib/harness.mjs';

export const about = 'a shortest length of a minute or more leaves out a Short of unknown length';

export default async function ({ call, makeChat, check }) {
  const ids = async chat => ((await call('GET', `chats/${chat}/feed`)).data.rows || []).map(r => r.main);
  const calm = chat => until(async () => { const c = (await call('GET', `chats/${chat}`)).data; return !(c.busy || c.thinking || c.status); }, 20, 300);
  const sources = [{ platform: 'youtube', how: 'search', query: 'facts' }];
  const chat = await makeChat('Facts', sources);
  const set = async limits => { await call('PUT', `chats/${chat}/recipe`, { recipe: { sources, limits, order: null, exclude: [], rules: [] } }); await calm(chat); return ids(chat); };

  let list = await ids(chat);
  check('with no limit the search gives its video and its Short', list.length === 2 && list.includes(FULL.id) && list.includes(SHELF.id), list.join());
  check('the Short is one whose length is not known', SHELF.kind === 'short' && SHELF.seconds === null);

  list = await set({ minSeconds: 60 });
  check('a shortest length of a minute leaves the Short out and keeps the video', list.join() === FULL.id, list.join());
  const said = JSON.stringify(((await call('GET', `chats/${chat}`)).data.log || []).slice(-4));
  check('and the chat says one was too short', said.includes('1 too short'), said.slice(0, 300));

  list = await set({ minSeconds: 30 });
  check('a shortest length under a minute still lets it through, as any unknown length does', list.length === 2 && list.includes(SHELF.id), list.join());

  list = await set({ maxSeconds: 120 });
  check('a longest length does not touch it: the long video goes, the Short stays', list.join() === SHELF.id, list.join());

  list = await set({});
  check('and with the limits gone the feed is whole again', list.length === 2, list.join());
}
