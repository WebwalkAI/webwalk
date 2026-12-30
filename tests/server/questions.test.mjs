// The questions the app asks about a feed once a build of it has been read and checked, and the next
// steps the director offers. On 2026-12-30 a first feed lost 80 of its 103 videos to its own rule, and
// every video of a Page the chat had just added, and said nothing: the list simply shrank.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';

export const about = 'the app asks about a rule that cut most of a feed, a source of which nothing passed, titles that do not say enough, and a small feed';

// The judge says no to the twelve "Song number …" videos and to the Page's three, yes to the other songs.
const JUDGE = { no: ['Song number', 'masses', 'wonderland', 'King Tut'], yes: ['song'] };
const OFFERS = [{ label: '  More   songs ', say: 'Add more songs.' }, { label: 'x'.repeat(80), say: 'A long label.' }, { label: 'No words', say: '' }, { label: 'Again', say: 'Add more songs.' }, { label: 'Third', say: 'A third thing.' }, { label: 'Fourth', say: 'A fourth thing.' }];
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: JUDGE, offers: OFFERS }));

const lists = query => ({ platform: 'youtube', how: 'playlists', query });
const must = (name, ask) => ({ name, ask, want: 'yes', strength: 'must' });

export default async function ({ call, check, dataDir }) {
  const get = async chat => (await call('GET', `chats/${chat}`)).data;
  const calm = async chat => { let n = 0; await until(async () => { const c = await get(chat); n = c.busy || c.thinking || c.status ? 0 : n + 1; return n >= 4; }, 30, 250); };
  const asks = async chat => ((await get(chat)).messages || []).filter(m => m.ask);
  const asked = async (chat, kind) => { await until(async () => (await asks(chat)).some(m => m.ask.kind === kind && !m.ask.answered), 25, 250); return (await asks(chat)).find(m => m.ask.kind === kind && !m.ask.answered) || null; };
  const make = async (title, recipe) => { const id = (await call('POST', 'chats', { title, recipe })).data.id; await call('PATCH', `chats/${id}`, { auto: false }); return id; };
  const count = async chat => ((await call('GET', `chats/${chat}/feed`)).data.rows || []).length;

  // ---------- a rule that left out most of what was found ----------
  const cut = await make('Songs', { sources: [lists('many songs'), lists('hits')], rules: [must('real songs', 'Is this a real song?')] });
  // While it is read and checked, the count is looked at many times: it must never be above where it ends.
  const seen = [];
  const watching = setInterval(async () => { try { seen.push((await get(cut)).videos); } catch { /* the server is busy */ } }, 40);
  let q = await asked(cut, 'rule');
  clearInterval(watching);
  check('a rule that left out 12 of 17 videos is asked about, with the numbers', !!q && q.role === 'note' && q.text.includes('"real songs" left out 12 of the 17 videos found'), q ? q.text : 'no question');
  check('the answers are three, and each says what it does', !!q && q.ask.options.map(o => o.id).join() === 'keep,sort,drop' && q.ask.options.every(o => o.label && o.tip), q ? JSON.stringify(q.ask.options) : '');
  check('the feed holds the five that passed', (await count(cut)) === 5 && (await get(cut)).videos === 5 && (await get(cut)).checking === 0, `${await count(cut)}`);
  check('while it was built the count never stood above that: unchecked videos are not counted', seen.length > 3 && Math.max(...seen) <= 5, `${seen.length} looks, highest ${Math.max(0, ...seen)}`);
  await calm(cut);
  check('it is asked once, and nothing else is asked while it is open', (await asks(cut)).length === 1, String((await asks(cut)).length));
  check('an answer that is not one of its own is turned down', (await call('POST', `chats/${cut}/answers`, { message: q.id, option: 'delete-everything' })).status === 409);
  const sorted = await call('POST', `chats/${cut}/answers`, { message: q.id, option: 'sort' });
  await calm(cut);
  let c = await get(cut);
  check('"sort, do not cut" turns the rule into one that only moves videos', sorted.status === 200 && c.recipe.rules.length === 1 && c.recipe.rules[0].strength === 'prefer' && c.recipe.rules[0].name === 'real songs', JSON.stringify(c.recipe.rules));
  check('and all seventeen are in the feed', (await count(cut)) === 17, String(await count(cut)));
  check('the question shows what was chosen and can be answered no more', c.messages.find(m => m.id === q.id).ask.answered === 'sort' && (await call('POST', `chats/${cut}/answers`, { message: q.id, option: 'drop' })).status === 409);
  check('it is a change like any other: said in plain words, and it can be undone', !!c.undo && /now only sorts/.test(c.undo.summary), c.undo ? c.undo.summary : 'no undo');

  // ---------- an open question holds back the app's own widening ----------
  // Five videos are left, which is few enough for the app to ask the chat to widen the feed by itself.
  const held = (await call('POST', 'chats', { title: 'Held', recipe: { sources: [lists('many songs'), lists('hits')], rules: [must('true songs', 'Is this a true song?')] } })).data.id;
  q = await asked(held, 'rule');
  await calm(held);
  const byItself = async () => (await get(held)).messages.filter(m => m.role === 'director' && m.auto).length;
  check('while the question is open, the app does not widen the feed by itself', !!q && (await byItself()) === 0, String(await byItself()));
  await call('POST', `chats/${held}/answers`, { message: q.id, option: 'keep' });
  await until(async () => (await byItself()) > 0, 20, 250);
  check('once it is answered, it does', (await byItself()) > 0 && (await get(held)).recipe.rules[0].strength === 'must');

  // ---------- a source of which nothing passed ----------
  const page = await make('Songs and a Page', { sources: [lists('hits'), { platform: 'facebook', how: 'page', query: 'NatGeoTV' }], rules: [must('songs only', 'Is this video a song?')] });
  q = await asked(page, 'source');
  check('a source whose every video a rule left out is asked about by name', !!q && q.text === 'Nothing from Facebook Page NatGeoTV passed the rule "songs only": all 3 of its videos were left out.', q ? q.text : 'no question');
  check('the rule itself, which left out 3 of 8, is not asked about', (await asks(page)).every(m => m.ask.kind !== 'rule'));
  await call('POST', `chats/${page}/answers`, { message: q.id, option: 'remove' });
  await calm(page);
  c = await get(page);
  check('"remove it" takes that source out of the recipe and leaves the other', c.recipe.sources.length === 1 && c.recipe.sources[0].how === 'playlists', JSON.stringify(c.recipe.sources));

  // ---------- titles that do not say enough ----------
  writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: {}, offers: OFFERS }));   // from here on the judge cannot tell
  const dim = await make('Hard to tell', { sources: [lists('many songs')], rules: [must('sung live', 'Is this sung live?')] });
  q = await asked(dim, 'unsure');
  check('a rule the judge could not answer for most videos is asked about', !!q && q.text.startsWith('For 12 of the 12 videos found, the title does not say enough to check the rule "sung live"') && (await count(dim)) === 12, q ? q.text : 'no question');
  await call('POST', `chats/${dim}/answers`, { message: q.id, option: 'out' });
  await calm(dim);
  c = await get(dim);
  check('"leave them out" makes the rule strict, and the videos it cannot be checked for go', c.recipe.rules[0].unsure === 'out' && c.recipe.rules[0].strength === 'must' && (await count(dim)) === 0, `${JSON.stringify(c.recipe.rules)} · ${await count(dim)}`);
  const round = (await call('POST', 'shared', { code: (await call('GET', `chats/${dim}/share`)).data.code })).data;
  check('a strict rule travels in a share code as it is', round.recipe.rules[0].unsure === 'out', JSON.stringify(round.recipe.rules));

  // ---------- a small feed, and the director's offers ----------
  const small = await make('Small', { sources: [] });
  await call('POST', `chats/${small}/messages`, { text: 'hello' });
  await until(async () => (await get(small)).messages.some(m => m.role === 'director'), 20, 250);
  c = await get(small);
  const said = c.messages.find(m => m.role === 'director');
  check('the director\'s next steps come with its answer: three at most, short, each with words to send, none twice', JSON.stringify(said.offers) === JSON.stringify([{ label: 'More songs', say: 'Add more songs.' }, { label: 'x'.repeat(32), say: 'A long label.' }, { label: 'Third', say: 'A third thing.' }]), JSON.stringify(said.offers));
  check('a chat with no feed is asked nothing', (await asks(small)).length === 0);
  // Told "build it", the stand-in director answers with a recipe of five videos.
  writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ judge: {}, recipe: { sources: [lists('hits')], maxSeconds: null, minSeconds: null, minViews: null, maxAgeMonths: null, order: null, exclude: [], rules: [] } }));
  await call('POST', `chats/${small}/messages`, { text: 'build it' });
  q = await asked(small, 'small');
  check('a feed the chat built that came out with five videos is asked about', !!q && q.text === 'This feed came out small: 5 videos.' && q.ask.options.map(o => o.id).join() === 'widen,keep', q ? q.text : 'no question');
  const byHand = await make('Small by hand', { sources: [lists('hits')] });
  await calm(byHand);
  await call('POST', `chats/${byHand}/messages`, { text: 'hello' });
  await calm(byHand);
  check('a small feed made by hand, or from a link, is not asked about', (await asks(byHand)).length === 0, String((await asks(byHand)).length));
  await call('POST', `chats/${small}/answers`, { message: q.id, option: 'widen' });
  await until(async () => (await get(small)).messages.filter(m => m.role === 'director').length === 3, 20, 250);
  c = await get(small);
  check('"widen it" asks the chat for more, in words the conversation shows', c.messages.some(m => m.role === 'you' && /^Widen this feed/.test(m.text)) && /I heard: Widen this feed/.test(c.messages.filter(m => m.role === 'director').at(-1).text), c.messages.slice(-2).map(m => m.text).join(' | ').slice(0, 200));

  // ---------- a question walked past ----------
  const past = await make('Walked past', { sources: [lists('many songs')], rules: [must('recorded outdoors', 'Was this recorded outdoors?')] });
  q = await asked(past, 'unsure');
  await call('POST', `chats/${past}/messages`, { text: 'never mind' });
  await calm(past);
  c = await get(past);
  check('a question the person talks past is closed and changes nothing', !!q && c.messages.find(m => m.id === q.id).ask.answered === 'passed' && !c.recipe.rules[0].unsure && (await call('POST', `chats/${past}/answers`, { message: q.id, option: 'out' })).status === 409, JSON.stringify(c.messages.find(m => m.id === (q || {}).id)));
  await call('PUT', `chats/${past}/recipe`, { recipe: { ...c.recipe, limits: { ...c.recipe.limits, maxSeconds: 3000 } } });
  await calm(past);
  check('and the same thing is not asked a second time, also after another build', (await asks(past)).filter(m => m.ask.kind === 'unsure').length === 1, String((await asks(past)).length));
}
