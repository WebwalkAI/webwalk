// A feed of what is popular: videos taken from playlists, a floor of views, an age limit, and the most
// viewed first. Nothing is played and nothing outside this computer is asked.
import { FULL, LIST_BIG, LIST_LONG, LIST_MANY, LIST_MID, LIST_OLD, LIST_SMALL } from '../stand-ins/videos.mjs';
import { until } from '../lib/harness.mjs';

export const about = 'playlists as a source, and the settings that go by views and age';

export default async function ({ call, makeChat, signal, check }) {
  const ids = async chat => ((await call('GET', `chats/${chat}/feed`)).data.rows || []).map(r => r.main);
  const calm = chat => until(async () => { const c = (await call('GET', `chats/${chat}`)).data; return !(c.busy || c.thinking || c.status); }, 20, 300);

  // ---------- the source ----------
  // A search is read first, so the index holds a video whose title has the playlist source's words in it.
  await makeChat('Table tennis', [{ platform: 'youtube', how: 'search', query: 'hits' }]);
  const hits = await makeChat('Hits', [{ platform: 'youtube', how: 'playlists', query: 'greatest hits' }]);
  let list = await ids(hits);
  check('a playlists source brings the videos of the playlists, in the usual order when nothing else is asked', list.join() === [LIST_SMALL, LIST_OLD, LIST_MID, LIST_LONG, LIST_BIG].map(v => v.id).join(), list.join());
  check('and not a video that only has the same words in its title', !list.includes(FULL.id));
  const view = (await call('GET', `chats/${hits}`)).data;
  check('the source is called by what it is', JSON.stringify(view.log || []).includes('YouTube playlists for \\"greatest hits\\"'), JSON.stringify((view.log || []).slice(-1)).slice(0, 200));

  // ---------- the settings ----------
  const recipe = { sources: view.recipe.sources, limits: { maxSeconds: 480, minViews: 1000000, maxAgeMonths: 12 }, order: 'views', exclude: [], rules: [] };
  const put = (await call('PUT', `chats/${hits}/recipe`, { recipe })).data;
  await calm(hits);
  list = await ids(hits);
  check('with a floor of views, an age limit and a length limit, only the two that pass are left', list.length === 2 && !list.includes(LIST_SMALL.id) && !list.includes(LIST_OLD.id) && !list.includes(LIST_LONG.id), list.join());
  check('and the most viewed comes first', list[0] === LIST_BIG.id && list[1] === LIST_MID.id, list.join());
  check('the recipe keeps the settings', put.recipe.limits.minViews === 1000000 && put.recipe.limits.maxAgeMonths === 12 && put.recipe.order === 'views', JSON.stringify(put.recipe.limits));
  const said = JSON.stringify(((await call('GET', `chats/${hits}`)).data.log || []).slice(-6));
  check('the change is said in words', said.includes('fewest views allowed: 1,000,000 views') && said.includes('oldest video allowed: 12 months') && said.includes('the most viewed now come first'), said.slice(0, 300));
  check('and so is what was left out for it', said.includes('1 with too few views') && said.includes('1 too old') && said.includes('1 too long'), said.slice(0, 400));

  const odd = (await call('PUT', `chats/${hits}/recipe`, { recipe: { ...recipe, limits: { minViews: 'lots', maxAgeMonths: -3 }, order: 'likes' } })).data;
  await calm(hits);
  check('settings that are not numbers, or an order that does not exist, are dropped', odd.recipe.limits.minViews === null && odd.recipe.limits.maxAgeMonths === null && odd.recipe.order === null, JSON.stringify(odd.recipe));
  check('and the feed is whole again', (await ids(hits)).length === 5);

  // ---------- how many are left ----------
  // The feed goes round: one step back from the first video is the last one. On 2026-12-03 that made
  // the app count nothing left in a feed of 412, and it widened the recipe by itself.
  const many = await makeChat('Many', [{ platform: 'youtube', how: 'playlists', query: 'many songs' }]);
  await call('PUT', `chats/${many}/recipe`, { recipe: { sources: [{ platform: 'youtube', how: 'playlists', query: 'many songs' }], limits: {}, order: 'views', exclude: [], rules: [] } });
  await calm(many);
  await call('PATCH', `chats/${many}`, { auto: true });
  list = await ids(many);
  check('twelve videos, the most viewed first', list.length === 12 && list[0] === LIST_MANY[0].id && list[11] === LIST_MANY[11].id, list.join());
  const low = async () => JSON.stringify((await call('GET', `chats/${many}`)).data.log || []).includes('running low');
  await signal(many, 'current', list[0]);
  await signal(many, 'current', list[11]);
  await new Promise(r => setTimeout(r, 3000));   // the app looks a moment after a signal
  check('watching the last video with ten still unwatched is not a feed running low', !(await low()));
  for (const id of list.slice(1, 5)) await signal(many, 'current', id);
  check('with six unwatched it is, and the app says how many', await until(async () => JSON.stringify((await call('GET', `chats/${many}`)).data.log || []).includes('running low (6 left)'), 8, 300));
}
