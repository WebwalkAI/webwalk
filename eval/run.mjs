// Measures the app: builds a feed from each test wish the way a person would (one sentence, nothing
// after it), and says what came out.
//
//   node eval/run.mjs                    every wish that is not held back
//   node eval/run.mjs --only ski,pop     these wishes
//   node eval/run.mjs --held             the held-back wishes as well (only at the end of a round of work)
//   node eval/run.mjs --reads 14         how many pages of YouTube one wish may read (14 when not said;
//                                        a read of playlists counts as four)
//   node eval/run.mjs --label baseline   a word for the folder the results go to
//   node eval/run.mjs --no-grade         the counts alone, without asking the grader
//   node eval/run.mjs --ai chatgpt       ask OpenAI's models on the ChatGPT plan signed in to in the
//                                        project's data folder, in place of Claude Code. Only this way
//                                        is a new feed researched on the web and looked at a second time.
//                                        Close the copy of the app run from the project first: two
//                                        programs renewing one sign-in can sign each other out.
//   node eval/run.mjs --ai chatgpt --no-search
//                                        the same with the search of the web switched off, and with it
//                                        the videos it names coming early and the director's second look
//   node eval/run.mjs --ai chatgpt --director-effort high
//                                        the director asked to think harder (low when not said)
//   node eval/run.mjs --ai chatgpt --director-model gpt-6-luna
//                                        another of OpenAI's models as the director; the scout stays
//                                        on the usual one
//   node eval/run.mjs --replay baseline --label order
//                                        build nothing and read nothing: take the kept runs called
//                                        "baseline", and let this copy of the app make each feed's
//                                        list again from the videos and the judge's answers kept
//                                        there. It shows what a change to how a list is put in order
//                                        or filtered does, on the very same videos, with no AI asked
//                                        but the grader for videos it has no mark for yet.
//
// For each wish a copy of the server is started on a port and a data folder of its own, with the real
// director, scout and judge (Claude Code's program, on the plan of whoever runs this) and the real
// YouTube reader behind a limit (eval/readers). TikTok and Facebook are never read. The wish is sent
// as the first message of a new chat, and nothing more is said: what the app asks stays unanswered,
// and what it does by itself counts. When the chat has been still for twenty seconds its feed is
// looked at and scored (score.mjs, with the grader's kept marks). Results go to data/eval/, which is not in
// the repository. README.md has the rules.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODEL as USUAL_MODEL } from '../app/chatgpt.mjs';
import { GRADER, home, marksFor } from './grade.mjs';
import { SLOTS, cardOf, lineOf } from './score.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const PORT = 5187, STILL = 20, LONGEST = 420;
const reads = Math.max(1, Math.min(30, Number(option('--reads', 14)) || 14));
const only = String(option('--only', '')).split(',').filter(Boolean);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ai = option('--ai', 'claude') === 'chatgpt' ? 'chatgpt' : 'claude';
const search = ai === 'chatgpt' && !args.includes('--no-search');
const directorEffort = ai === 'chatgpt' ? String(option('--director-effort', '')).replace(/[^a-z]/g, '') : '';
const directorModel = ai === 'chatgpt' ? String(option('--director-model', '')).replace(/[^\w.-]/g, '') : '';
// OpenAI said a usage limit is reached: the run ends there and nothing more is asked.
class Limit extends Error {}

const all = JSON.parse(readFileSync(join(root, 'eval', 'wishes.json'), 'utf8')).wishes;
const wishes = all.filter(w => (only.length ? only.includes(w.id) : args.includes('--held') || !w.held));
if (!wishes.length) { console.error('No such wish. They are: ' + all.map(w => w.id).join(', ')); process.exit(2); }
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const label = String(option('--label', version)).replace(/[^\w.-]/g, '');
const dirFor = n => join(home, `run-${stamp}-${label}${n > 1 ? `-${n}` : ''}`);

const base = `http://127.0.0.1:${PORT}`;
const call = async (method, path, body) => {
  const res = await fetch(`${base}/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
  return res.json().catch(() => ({}));
};
const answers = async () => { try { return (await fetch(`${base}/api/library`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

// One wish, from a copy of the server that knows nothing yet to the feed it ends with.
// With `from`, the folder of a kept run of this wish, nothing is asked of the director: the kept chat is
// taken with its list emptied, and the app makes the list again from what is there.
async function build(wish, runDir, from = null) {
  const dir = join(runDir, wish.id), dataDir = join(dir, 'data'), indexFile = join(dataDir, 'index.json');
  mkdirSync(join(dataDir, 'chats'), { recursive: true });
  let kept = null;
  if (from) {
    cpSync(join(from, 'data'), dataDir, { recursive: true });
    const name = readdirSync(join(dataDir, 'chats'))[0];
    kept = JSON.parse(readFileSync(join(dataDir, 'chats', name), 'utf8'));
    writeFileSync(join(dataDir, 'chats', name), JSON.stringify({ ...kept, list: [], current: null, seen: {}, auto: false }));
  }
  writeFileSync(join(dataDir, 'agreed.json'), JSON.stringify({ terms: '9999-12-31', when: new Date().toISOString() }));
  writeFileSync(join(dir, 'reads.json'), JSON.stringify({ left: from ? 0 : reads, done: [] }));
  if (await answers()) throw new Error(`something is already answering on port ${PORT}`);
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^UMANGO_/.test(k)));
  const env = { ...inherited, PORT: String(PORT), HOST: '127.0.0.1', UMANGO_DATA: dataDir, UMANGO_INDEX: indexFile, UMANGO_READERS: join(root, 'eval', 'readers'),
    UMANGO_AI: ai, UMANGO_FRESH_HOURS: '1000', UMANGO_QUIET: '1', WEBWALK_EVAL_DIR: dir,
    // The names of the videos a web search found are asked of YouTube's lookup; nothing else is.
    ...(search ? {} : { UMANGO_YOUTUBE_LOOKUP: 'off', UMANGO_RESEARCH: 'off' }),
    // On ChatGPT the sign-in stays in the project's data folder, where the person made it, and every
    // question's cost is written down beside the feed.
    ...(ai === 'chatgpt' ? { UMANGO_CHATGPT_HOME: join(root, 'data'), UMANGO_USAGE_LOG: join(dir, 'usage.jsonl') } : {}),
    ...(directorEffort ? { UMANGO_CHATGPT_DIRECTOR_EFFORT: directorEffort } : {}),
    // The app has one setting for the director's and the scout's model, so the scout is kept where it was.
    ...(directorModel ? { UMANGO_CHATGPT_MODEL: directorModel, UMANGO_CHATGPT_SCOUT_MODEL: USUAL_MODEL } : {}),
    // In a replay no AI is there to be asked: the program's name leads nowhere.
    ...(from ? { UMANGO_CLAUDE: join(dir, 'no-ai-in-a-replay') } : {}) };
  const server = spawn(process.execPath, [join(root, 'serve.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let printed = '';
  server.stdout.on('data', d => { printed += d; });
  server.stderr.on('data', d => { printed += d; });
  try {
    for (let i = 0; i < 60 && !(await answers()); i++) await sleep(250);
    if (!(await answers())) throw new Error(`the server did not start: ${printed.slice(0, 300)}`);
    if (!from && ai === 'chatgpt') {
      const who = await call('GET', 'model');
      if (who.program !== 'chatgpt' || !who.ok) throw new Limit(`ChatGPT is not there to be asked (${who.program || 'nobody'}${who.problem ? `: ${who.problem}` : ''}); sign in from the app run from the project first`);
    }
    const started = Date.now();
    let still = 0, chat = null, id = kept && kept.id;
    const wait = from ? 4 : STILL;
    if (from) {
      // Putting the same recipe again makes the app build the list anew; nothing is due to be read.
      await call('PUT', `chats/${id}/recipe`, { recipe: kept.recipe });
    } else {
      id = (await call('POST', 'chats', {})).id;
      if (!id) throw new Error('no chat was made');
      await call('POST', `chats/${id}/messages`, { text: wish.says });
    }
    while (still < wait && Date.now() - started < LONGEST * 1000) {
      await sleep(1000);
      chat = await call('GET', `chats/${id}`).catch(() => chat);
      const answered = from || ((chat && chat.messages) || []).some(m => m.role === 'director');
      still = chat && answered && !chat.busy && !chat.thinking && !chat.status ? still + 1 : 0;
    }
    const seconds = Math.round((Date.now() - started) / 1000) - (still >= wait ? wait : 0);
    await call('PATCH', `chats/${id}`, { auto: false });
    chat = await call('GET', `chats/${id}`);
    const items = (await call('GET', `chats/${id}/directory`)).items || [];
    // The feed as a link, so that whoever reads the numbers can also watch what they are about.
    const link = (await call('GET', `chats/${id}/share`).catch(() => ({}))).link || '';
    let index = {};
    try { index = JSON.parse(readFileSync(indexFile, 'utf8')); } catch { /* nothing was read */ }
    const book = JSON.parse(readFileSync(join(dir, 'reads.json'), 'utf8'));
    writeFileSync(join(dir, 'printed.txt'), printed);
    let asked = [];
    try { asked = readFileSync(join(dir, 'usage.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { /* not on ChatGPT, or nothing was asked */ }
    return { chat, items, index, book, link, seconds, settled: still >= wait, dir, asked };
  } finally {
    server.kill();
    for (let i = 0; i < 40 && (await answers()); i++) await sleep(250);
  }
}

// What can be counted about a feed without anybody's opinion.
function measure({ chat, items, index, book, seconds, settled, asked = [] }) {
  const videos = items.map(it => { const e = index[it.key] || {}; return { key: it.key, title: it.title || '', author: it.author || '', platform: e.platform || it.platform || '', seconds: e.seconds || null, short: e.kind === 'short', views: e.views || null, published: e.published || null, about: e.about || '', chapters: e.chapters || '', why: it.why || '' }; });
  const share = n => (videos.length ? Math.round((100 * n) / videos.length) : 0);
  const by = {};
  for (const v of videos) if (v.author) by[v.author] = (by[v.author] || 0) + 1;
  const lastCut = [...(chat.log || [])].reverse().find(l => /left out \d+ by/.test(l.text));
  const leftOut = lastCut ? [...lastCut.text.matchAll(/left out (\d+) by/g)].reduce((n, m) => n + Number(m[1]), 0) : 0;
  const sources = (chat.recipe && chat.recipe.sources) || [];
  const messages = chat.messages || [];
  // What the questions cost, by who asked (the scout's three kinds of question as one).
  const cost = {};
  for (const q of asked) {
    const who = q.name.replace(/^scout-(?!research).*/, 'scout').replace('scout-research', 'search');
    const c = cost[who] || (cost[who] = { questions: 0, in: 0, cached: 0, out: 0, thought: 0, searches: 0, ms: 0, failed: 0 });
    c.questions += 1; c.ms += q.ms || 0; if (q.problem) c.failed += 1;
    for (const k of ['in', 'cached', 'out', 'thought', 'searches']) c[k] += q[k] || 0;
  }
  const first = messages.find(m => m.role === 'director' && !m.scout);
  return {
    videos,
    counts: {
      videos: videos.length,
      makersInFirst: new Set(videos.slice(0, SLOTS).map(v => v.author).filter(Boolean)).size,
      topMakerShare: share(Math.max(0, ...Object.values(by))),
      shortsShare: share(videos.filter(v => v.short || (v.platform === 'youtube' && !v.author)).length),
      platforms: Object.fromEntries(['youtube', 'tiktok', 'facebook'].map(p => [p, videos.filter(v => v.platform === p).length])),
      leftOutByRules: leftOut,
      keptShare: videos.length + leftOut ? Math.round((100 * videos.length) / (videos.length + leftOut)) : 0,
      notChecked: videos.filter(v => /not checked yet/.test(v.why)).length,
      sources: sources.length,
      sourcesBy: Object.fromEntries(['youtube', 'tiktok', 'facebook'].map(p => [p, sources.filter(s => s.platform === p).length])),
      sourcesNotRead: book.done.filter(d => /^not read/.test(d.how)).length,
      rules: ((chat.recipe && chat.recipe.rules) || []).length,
      pagesRead: book.done.filter(d => d.how === 'read').reduce((n, d) => n + (d.pages || 1), 0),
      readsRefused: book.done.filter(d => /^refused/.test(d.how)).length,
      asked: messages.filter(m => m.ask).map(m => m.ask.kind),
      directorTurns: messages.filter(m => m.role === 'director' && !m.scout).length,
      scoutReports: messages.filter(m => m.role === 'director' && m.scout).length,
      byItself: messages.filter(m => m.role === 'director' && m.auto).length,
      judged: videos.length + leftOut,
      firstAnswerMs: (first && first.ms) || null,
      ...(asked.length ? { cost, tokens: Object.values(cost).reduce((n, c) => n + c.in + c.out, 0), questions: asked.length, limit: asked.some(q => q.problem === 'limit') } : {}),
      seconds, settled,
    },
    recipe: chat.recipe, said: messages.filter(m => m.role === 'director').map(m => m.text), log: (chat.log || []).map(l => l.text),
  };
}

// One run: every wish built (or, from a kept run, made again), scored, and summed.
async function run(runDir, fromRun = null) {
  mkdirSync(runDir, { recursive: true });
  const results = [];
  // The sum over the wishes so far. Written after every wish, so that a run that is cut short keeps what it has.
  const sum = () => {
    const carded = results.filter(r => r.card);
    const mean = of => (carded.length ? Math.round(carded.reduce((n, r) => n + of(r.card), 0) / carded.length) : null);
    const summary = { version, when: new Date().toISOString(), ai: fromRun ? 'none (a replay)' : ai, ...(ai === 'chatgpt' && !fromRun ? { search, directorEffort: directorEffort || 'low', directorModel: directorModel || USUAL_MODEL } : {}), grader: GRADER, ...(fromRun ? { replayOf: fromRun } : { readsAWish: reads }), wishes: results, fit: mean(c => c.fit), firstTen: mean(c => c.firstTen) };
    writeFileSync(join(runDir, 'summary.json'), JSON.stringify(summary, null, 1));
    return { carded, summary };
  };
  for (const wish of wishes) {
    const from = fromRun && join(home, fromRun, wish.id);
    if (fromRun && !existsSync(join(from, 'data', 'chats'))) continue;
    process.stdout.write(`${wish.id}: ${fromRun ? 'making the list again' : 'building'}… `);
    try {
      const built = await build(wish, runDir, from);
      const m = measure(built);
      const marked = args.includes('--no-grade') ? null : await marksFor(wish, m.videos.slice(0, SLOTS), built.dir);
      const card = marked ? cardOf(wish, m.videos, marked.marks) : null;
      const result = { id: wish.id, kind: wish.kind, held: !!wish.held, says: wish.says, counts: m.counts, card };
      results.push(result);
      writeFileSync(join(built.dir, 'feed.json'), JSON.stringify({ ...result, link: built.link, recipe: m.recipe, said: m.said, log: m.log, reads: built.book.done, videos: m.videos.map(v => ({ ...v, mark: marked ? marked.marks[v.key] || null : null })) }, null, 1));
      const c = m.counts;
      console.log(`${c.videos} videos in ${c.seconds} s${c.settled ? '' : ' (not still yet)'} · ${card ? lineOf(card) : 'not marked'} · Shorts ${c.shortsShare}% · kept ${c.keptShare}% of what was found · ${c.pagesRead} pages read${c.asked.length ? ` · asked about: ${c.asked.join(', ')}` : ''}`);
      if (card) console.log(`   ${card.places}${marked.fresh ? `   (${marked.fresh} marked now, ${marked.split} of them not at one)` : ''}`);
      if (c.questions) console.log(`   ${c.questions} questions, ${c.tokens} tokens (${Object.entries(c.cost).map(([who, k]) => `${who} ${k.questions}: ${k.in + k.out}${k.thought ? `, ${k.thought} of them thinking` : ''}${k.searches ? `, ${k.searches} searches` : ''}`).join(' · ')}) · first answer in ${Math.round((c.firstAnswerMs || 0) / 100) / 10} s`);
      if (c.limit) throw new Limit('OpenAI said a usage limit is reached');
    } catch (err) {
      if (!results.some(r => r.id === wish.id)) results.push({ id: wish.id, failed: err.message });
      console.log(`failed: ${err.message}`);
      if (err instanceof Limit) { sum(); console.log('Stopping here: nothing more is asked.'); process.exit(3); }
    }
    sum();
    if (!fromRun) await sleep(20000);   // a rest between wishes, for YouTube's sake
  }
  const { carded, summary } = sum();
  console.log(`Over ${carded.length} feed${carded.length === 1 ? '' : 's'}: fit ${summary.fit} of 100, first ten ${summary.firstTen} (of thirty places and of the first ten: what was asked for counts whole, the right kind of video half).\n`);
}

const replay = option('--replay', '');
if (replay) {
  const kept = (existsSync(home) ? readdirSync(home) : []).filter(d => new RegExp(`^run-[\\dT-]+-${replay}(-\\d+)?$`).test(d) && existsSync(join(home, d, 'summary.json'))).sort();
  if (!kept.length) { console.error(`No kept run is called "${replay}".`); process.exit(2); }
  console.log(`Making the lists of ${kept.length} kept run${kept.length === 1 ? '' : 's'} called "${replay}" again with this copy of the app. Nothing is read and no AI is asked.\n`);
  for (const [i, from] of kept.entries()) { console.log(`${from} → ${dirFor(i + 1)}`); await run(dirFor(i + 1), from); }
} else {
  console.log(`Measuring version ${version} on ${wishes.length} wish${wishes.length === 1 ? '' : 'es'}${ai === 'chatgpt' ? `, on ChatGPT${search ? '' : ', the web search off'}${directorEffort ? `, the director thinking at "${directorEffort}"` : ''}${directorModel ? `, the director on ${directorModel}` : ''}` : ''}; each may read ${reads} pages of YouTube. Results: ${dirFor(1)}\n`);
  await run(dirFor(1));
}
