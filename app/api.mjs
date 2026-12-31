// The chat side of the app: every chat owns a recipe (where its videos come from and what is allowed)
// and a list (the videos in order). This file stores chats, turns a recipe into a list, and serves both
// to the browser under /api/.
//
// A chat's recipe is written either by hand in the window or by the director (director.mjs), the model
// the chat talks to. Either way the recipe goes through cleanRecipe, and the engine below, which is
// plain code, turns it into the list. The recipe's rules are yes/no questions; the judge (judge.mjs)
// answers them for every candidate video, and the engine reads those answers.
//
// The app also keeps each feed supplied by itself (see "keeping a feed supplied"): it reads sources
// again when they are due or the list runs low, and asks the director for more when that is not enough.

import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ask, carriesOn, newSession } from './director.mjs';
import { BATCH, answerOf, forget, judge, questionId, questionIds, ready as labelsReady } from './judge.mjs';
import { dataDir } from './claude.mjs';
import { USAGE, cancelSignin, chatgptState, signOut, signinState, startSignin, welcomed } from './chatgpt.mjs';
import { PROGRAMS, WANTED, forget as askProgramAgain, program } from './program.mjs';
import { KINDS as SCOUT, research, scout } from './scout.mjs';
import * as library from './library.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const chatDir = join(dataDir, 'chats');
const sourcesFile = join(dataDir, 'sources.json');
// The readers and the index they write. UMANGO_READERS points at another folder, which the tests use.
const spikeDir = process.env.UMANGO_READERS || join(root, 'index-spike');
// The index of videos found so far. Beside the readers by default; UMANGO_INDEX puts it elsewhere, which
// an installed copy needs (its program folder is not a place to write to).
const indexFile = process.env.UMANGO_INDEX || join(spikeDir, 'index.json');

const HOUR = 3600e3;
const FRESH_HOURS = Number(process.env.UMANGO_FRESH_HOURS) || 6;   // a source is read again after this long (longer each time it brings nothing new)
const NEW_HOURS = 48;       // how long a video found by a later read counts as new
const LOW = 8;              // fewer videos than this left to watch: the list is running low
const MAX_HELP = 2;         // recipe changes the chat makes by itself in a row, before the app stops and says so
const HELP_GAP = Math.min(2 * 60e3, FRESH_HOURS * HOUR);   // and at least this long between two of them
const PROTECTED = 2;        // the video being watched and this many after it are never moved or removed

// ---------- small helpers ----------

const readJson = async (file, fallback) => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } };
async function writeJson(file, value) {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2));
  // Renamed into place, so a half-written file is never left behind. Windows refuses the rename for a
  // moment while anything else has the file open (this program reading it, a reader, a virus scanner),
  // so a refusal is tried again for up to about two seconds before it counts as one.
  for (let tries = 0; ; tries++) {
    try { await rename(tmp, file); return; } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY'].includes(err.code) || tries >= 12) { await unlink(tmp).catch(() => {}); throw err; }
      await new Promise(r => setTimeout(r, 20 + tries * 25));
    }
  }
}
const loadIndex = () => readJson(indexFile, {});
const SITE = { youtube: 'YouTube', tiktok: 'TikTok', facebook: 'Facebook' };
const HOW = { search: 'search', playlists: 'playlists for', channel: 'channel', playlist: 'playlist', web: 'web search', tag: 'hashtag', creator: 'creator', page: 'Page' };

// The swipe page names videos its own way (bare ID, or "fb:" plus the number); the index uses "platform:id".
const feedId = e => (e.platform === 'facebook' ? `fb:${e.id}` : e.id);
const keyOf = id => (/^fb:/.test(id) ? `facebook:${id.slice(3)}` : /^\d{15,22}$/.test(id) ? `tiktok:${id}` : `youtube:${id}`);

// ---------- what is known about a video, for showing beside it ----------

// "1,069,959 views", "1.2M views", "11K plays" as a number; null when the platform worded it some other way.
const countOf = text => {
  const m = /(\d[\d.,]*)\s*([KMB])?\b/i.exec(String(text || ''));
  const n = m ? Number(m[1].replace(/,/g, '')) : NaN;
  return isNaN(n) ? null : Math.round(n * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1));
};
const whole = n => (typeof n === 'number' && isFinite(n) && n >= 0 ? Math.round(n) : null);
const lastFound = e => Math.max(0, ...(e.foundBy || []).map(f => Date.parse(f.at) || 0));
const day = ms => new Date(ms).toISOString().slice(0, 10);

// The day it was published. TikTok and Facebook give the date. YouTube only says "3 weeks ago" or
// "10y ago" at the moment it is read, so that is counted back from the read: about right, not exact.
const AGO = { y: 365.25, yr: 365.25, year: 365.25, mo: 30.44, month: 30.44, w: 7, wk: 7, week: 7, d: 1, day: 1, h: 1 / 24, hr: 1 / 24, hour: 1 / 24, min: 1 / 1440, minute: 1 / 1440 };
function publishedOf(e) {
  const said = String(e.published || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(said)) return { published: said.slice(0, 10) };
  const m = /(\d+)\s*(year|yr|y|month|mo|week|wk|w|day|d|hour|hr|h|minute|min)s?\b/i.exec(said);
  const read = lastFound(e);
  if (!m || !read) return {};
  // Counted back in whole days, rounded up, so that the day kept always reads back as the words
  // YouTube used: three years as 1095.75 days gave "2 years ago" for a video read in the evening and
  // "3 years ago" for one read in the morning, and "1y ago" passed an age limit of 12 months at some hours.
  const back = Number(m[1]) * AGO[m[2].toLowerCase()];
  return { published: day(read - (back >= 1 ? Math.ceil(back) : back) * 864e5), about: true };
}

// The video's address on its own platform. Built here from the video's number wherever that is enough,
// so that nothing a platform's page said is ever opened as an address unchecked.
function linkOf(e) {
  const id = String(e.id || '');
  if (e.platform === 'youtube') return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/${e.kind === 'short' ? 'shorts/' : 'watch?v='}${id}` : '';
  if (e.platform === 'tiktok') return /^\d{15,22}$/.test(id) ? `https://www.tiktok.com/@${/^[\w.]{1,40}$/.test(e.authorId || '') ? e.authorId : ''}/video/${id}` : '';
  if (e.platform !== 'facebook' || !/^\d{8,22}$/.test(id)) return '';
  try {
    const u = new URL(String(e.url || ''));
    if (u.protocol === 'https:' && !u.username && ['www.facebook.com', 'facebook.com', 'm.facebook.com', 'fb.watch'].includes(u.hostname)) return u.href;
  } catch { /* no address was read: the usual one for a Reel or a video */ }
  return `https://www.facebook.com/${e.kind === 'short' ? 'reel/' : 'watch/?v='}${id}`;
}

// A small picture of the video, for the directory. YouTube's follows from the video's number. TikTok's
// and Facebook's are addresses their pages gave, which stop working after a while; they are passed on
// only when they are plain https addresses on those platforms' own picture servers.
const PICTURE_HOSTS = /(^|\.)(tiktokcdn\.com|tiktokcdn-us\.com|tiktokcdn-eu\.com|fbcdn\.net)$/;
function thumbOf(e) {
  if (e.platform === 'youtube') return /^[\w-]{11}$/.test(String(e.id || '')) ? `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg` : '';
  try {
    const u = new URL(String(e.thumbnail || ''));
    return u.protocol === 'https:' && !u.username && PICTURE_HOSTS.test(u.hostname) ? u.href : '';
  } catch { return ''; }
}

// What the swipe page shows under a video's title: only what the platform actually said. The counts
// are from the day the video was last read (`asOf`), not from now.
function factsOf(e) {
  const facts = { kind: e.kind || '', link: linkOf(e), ...publishedOf(e) };
  const counts = { views: typeof e.plays === 'number' ? e.plays : countOf(e.views), likes: e.likes, comments: e.comments, shares: e.shares, saves: e.saves, seconds: e.seconds };
  for (const [k, v] of Object.entries(counts)) if (whole(v) !== null) facts[k] = whole(v);
  if (lastFound(e)) facts.asOf = day(lastFound(e));
  return facts;
}

// How many times it was watched, and how many months old it is, as far as the platform said (null when
// it did not). YouTube gives the age in round words, so "1y ago" is anything from one year to two.
const viewsOf = e => whole(typeof e.plays === 'number' ? e.plays : countOf(e.views));
const monthsOld = e => { const at = Date.parse(publishedOf(e).published || ''); return at ? Math.max(0, (Date.now() - at) / (30.44 * 864e5)) : null; };

const norm = s => String(s || '').toLowerCase().replace(/^[#@]/, '').trim();
// A source in words. One playlist is known to the recipe by its number and a channel by its handle;
// once either has been read, the name the platform gives it is said instead (it is kept with the
// record of the read, and is the platform's text like a title).
const sourceLabel = s => {
  const site = SITE[s.platform] || s.platform;
  if (s.how === 'playlist') { const name = recordOf(s).name; return `${site} playlist ${name ? `"${name}"` : s.query}`; }
  if (s.how === 'channel') { const [who, ...words] = String(s.query).split(' '); return `${site} channel ${recordOf(s).name || who}${words.length ? `, searched for "${words.join(' ')}"` : ''}`; }
  if (s.how === 'web') return `a web search for "${s.query}"`;
  return `${site} ${HOW[s.how] || s.how} ${s.how === 'tag' ? '#' : s.how === 'creator' ? '@' : ''}${['search', 'playlists'].includes(s.how) ? `"${s.query}"` : String(s.query).replace(/^[#@]/, '')}`;
};

// Did this source find this index entry? (The readers record how each video was found.)
function foundBy(entry, src) {
  if (entry.platform !== src.platform) return null;
  return (entry.foundBy || []).filter(f => {
    if (src.how === 'page') return f.how === 'page' && norm(f.query).split(' ')[0] === norm(src.query);
    return f.how === src.how && norm(f.query) === norm(src.query);
  }).sort((a, b) => (a.at < b.at ? 1 : -1))[0] || null;
}

// Does a video the index already has plainly fit a source that has not been read yet? Words and
// hashtags must all be in its title or creator name; a creator must be the one named.
function fits(entry, src) {
  if (entry.platform !== src.platform) return false;
  if (src.how === 'creator') return norm(entry.authorId) === norm(src.query);
  // A Page or a channel brings whatever it posts, playlists bring what somebody chose, and a web
  // search what it named: none of that can be guessed from the words of a title.
  if (['page', 'playlists', 'playlist', 'channel', 'web'].includes(src.how)) return false;
  const text = `${entry.title} ${entry.author}`.toLowerCase();
  const words = norm(src.query).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2);
  return words.length > 0 && words.every(w => text.includes(w));
}

// ---------- chats on disk ----------

const locks = new Map();   // one change at a time per chat, so two requests cannot overwrite each other
function withChat(id, fn) {
  const run = (locks.get(id) || Promise.resolve()).then(async () => {
    const chat = await readJson(join(chatDir, `${id}.json`), null);
    if (!chat) throw Object.assign(new Error('no such chat'), { status: 404 });
    const out = await fn(chat);
    chat.updatedAt = new Date().toISOString();
    await writeJson(join(chatDir, `${id}.json`), chat);
    return out === undefined ? chat : out;
  });
  locks.set(id, run.catch(() => {}));
  return run;
}

// Reading a chat without changing it (after any change in progress has finished).
async function readChat(id) {
  await (locks.get(id) || Promise.resolve());
  const chat = await readJson(join(chatDir, `${id}.json`), null);
  if (!chat) throw Object.assign(new Error('no such chat'), { status: 404 });
  return chat;
}

// A recipe: where the videos come from, what is allowed (length, a floor of views, an age), words to
// leave out, the rules, and the order: null for the usual one (a video from each source in turn), or
// "views" for the most watched first.
const emptyRecipe = () => ({ sources: [], limits: { maxSeconds: null, minSeconds: null, minViews: null, maxAgeMonths: null }, order: null, exclude: [], rules: [] });

// One YouTube channel is named by its handle ("@name") or its number ("UC…"), and may be followed by
// words to search for inside it; one playlist is named by its number. Either may come as the address
// a person copied. What is kept is the name in its plain shape, or nothing: the readers build an
// address from it.
function youtubeName(how, query) {
  if (how === 'playlist') return (/(?:^|[^\w-])(PL[\w-]{10,60}|UU[\w-]{22}|OLAK5uy_[\w-]{20,50})(?![\w-])/.exec(` ${query}`) || [])[1] || '';
  if (how !== 'channel') return query;
  const from = /^https?:\/\/(?:www\.|m\.)?youtube\.com\/(?:channel\/)?/i;
  const m = /^(UC[\w-]{22}|@?[\p{L}\p{N}_.-]{3,30})(?:[/?#]\S*)?(?:\s+(.+))?$/u.exec(query.replace(from, ''));
  // A bare word is a handle only when it stands alone or came in an address: "mark wiens" is a name, not a handle.
  if (!m || (!/^(@|UC[\w-]{22}$)/.test(m[1]) && m[2] && !from.test(query))) return '';
  const who = /^UC[\w-]{22}$/.test(m[1]) ? m[1] : `@${m[1].replace(/^@/, '')}`;
  const words = String(m[2] || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  return words ? `${who} ${words}` : who;
}

function cleanRecipe(r) {
  const out = emptyRecipe();
  for (const s of (r && r.sources) || []) {
    const platform = String(s.platform || '').toLowerCase(), how = String(s.how || '').toLowerCase();
    // "web" is what a search of the web named for this feed (see "researching a wish"): the app puts
    // it there, nobody writes one.
    const allowed = { youtube: ['search', 'playlists', 'channel', 'playlist', 'web'], tiktok: ['search', 'tag', 'creator'], facebook: ['page'] }[platform];
    const query = youtubeName(platform === 'youtube' ? how : '', String(s.query || '').trim().slice(0, 200)).slice(0, 120);
    if (!allowed || !allowed.includes(how) || !query) continue;
    if (!out.sources.some(o => o.platform === platform && o.how === how && norm(o.query) === norm(query))) out.sources.push({ platform, how, query });
  }
  const num = v => (v === null || v === '' || v === undefined || !Number.isFinite(Number(v)) || Number(v) <= 0 ? null : Math.round(Number(v)));
  const lim = (r && r.limits) || {};
  out.limits = { maxSeconds: num(lim.maxSeconds), minSeconds: num(lim.minSeconds), minViews: num(lim.minViews), maxAgeMonths: num(lim.maxAgeMonths) };
  out.order = r && r.order === 'views' ? 'views' : null;
  out.exclude = [...new Set(((r && r.exclude) || []).map(w => String(w).trim().toLowerCase()).filter(Boolean))].slice(0, 30);
  // Rules: a yes/no question about one video, the answer a good video gives, and whether a wrong
  // answer leaves the video out ("must") or only moves it ("prefer"). A "must" rule lets a video
  // through when its title does not say enough to tell, unless the rule says such videos are left out
  // too (`unsure: "out"`).
  for (const rule of (r && r.rules) || []) {
    const question = String((rule && rule.ask) || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    const want = String((rule && rule.want) || '').toLowerCase(), strength = String((rule && rule.strength) || '').toLowerCase();
    if (!question || !['yes', 'no'].includes(want) || !['must', 'prefer'].includes(strength)) continue;
    if (out.rules.some(o => questionId(o.ask) === questionId(question))) continue;
    out.rules.push({ name: String(rule.name || '').replace(/\s+/g, ' ').trim().slice(0, 48) || question.slice(0, 48), ask: question, want, strength, ...(strength === 'must' && rule.unsure === 'out' ? { unsure: 'out' } : {}) });
    if (out.rules.length >= 8) break;
  }
  return out;
}

const sameRecipe = (a, b) => JSON.stringify(cleanRecipe(a)) === JSON.stringify(cleanRecipe(b));
const sameSource = (a, b) => a.platform === b.platform && a.how === b.how && norm(a.query) === norm(b.query);

// What differs between two recipes, in plain words.
function describeChange(before, after) {
  const parts = [];
  const added = after.sources.filter(s => !before.sources.some(o => sameSource(o, s)));
  const removed = before.sources.filter(s => !after.sources.some(o => sameSource(o, s)));
  if (added.length) parts.push(`added ${added.map(sourceLabel).join(', ')}`);
  if (removed.length) parts.push(`removed ${removed.map(sourceLabel).join(', ')}`);
  const len = (v, none) => (v ? `${v} s` : none);
  if (before.limits.maxSeconds !== after.limits.maxSeconds) parts.push(`longest video allowed: ${len(after.limits.maxSeconds, 'any length')} (was ${len(before.limits.maxSeconds, 'any length')})`);
  if (before.limits.minSeconds !== after.limits.minSeconds) parts.push(`shortest video allowed: ${len(after.limits.minSeconds, 'any length')} (was ${len(before.limits.minSeconds, 'any length')})`);
  const many = v => (v ? `${v.toLocaleString('en-US')} views` : 'any number');
  if (before.limits.minViews !== after.limits.minViews) parts.push(`fewest views allowed: ${many(after.limits.minViews)} (was ${many(before.limits.minViews)})`);
  const old = v => (v ? `${v} month${v === 1 ? '' : 's'}` : 'any age');
  if (before.limits.maxAgeMonths !== after.limits.maxAgeMonths) parts.push(`oldest video allowed: ${old(after.limits.maxAgeMonths)} (was ${old(before.limits.maxAgeMonths)})`);
  if (before.order !== after.order) parts.push(after.order === 'views' ? 'the most viewed now come first' : 'back to the usual order, a video from each source in turn');
  const more = after.exclude.filter(w => !before.exclude.includes(w)), fewer = before.exclude.filter(w => !after.exclude.includes(w));
  if (more.length) parts.push(`now leaving out titles with ${more.map(w => `"${w}"`).join(', ')}`);
  if (fewer.length) parts.push(`no longer leaving out ${fewer.map(w => `"${w}"`).join(', ')}`);
  const ruleKey = x => `${questionId(x.ask)}/${x.want}/${x.strength}`;
  const ruleLabel = x => `rule "${x.name}" (${x.strength === 'must' ? 'leaves videos out' : 'moves videos up or down'})`;
  // A rule that only changed what it does is said as that, not as one rule gone and another added.
  const sameAsk = (x, o) => questionId(x.ask) === questionId(o.ask) && x.want === o.want;
  const turned = (after.rules || []).map(x => [x, (before.rules || []).find(o => sameAsk(x, o))]).filter(([x, o]) => o && (o.strength !== x.strength || (o.unsure || 'in') !== (x.unsure || 'in')));
  for (const [x, o] of turned) {
    if (o.strength !== x.strength) parts.push(x.strength === 'must' ? `the rule "${x.name}" now leaves videos out` : `the rule "${x.name}" now only sorts: videos that pass come first and the rest stay`);
    else parts.push(x.unsure === 'out' ? `the rule "${x.name}" now also leaves out videos whose title does not say enough` : `the rule "${x.name}" lets videos through again when their title does not say enough`);
  }
  const newRules = (after.rules || []).filter(x => !(before.rules || []).some(o => ruleKey(o) === ruleKey(x)) && !turned.some(([t]) => t === x));
  const goneRules = (before.rules || []).filter(x => !(after.rules || []).some(o => ruleKey(o) === ruleKey(x)) && !turned.some(([, o]) => o === x));
  if (newRules.length) parts.push(`added ${newRules.map(ruleLabel).join(', ')}`);
  if (goneRules.length) parts.push(`removed ${goneRules.map(ruleLabel).join(', ')}`);
  if (!parts.length) parts.push('things reordered or renamed');
  return parts.join('; ');
}

// Puts a new recipe in place and remembers the old one so the change can be undone. `by` says who
// made it ("you" by hand, "director" from the conversation). Returns the change, or null if nothing differs.
// A "web" source stands for what a search of the web named for this feed, so only that search adds
// one (`found`); anybody else may keep one that is there, or leave it out to drop its videos.
function applyRecipe(chat, next, by, auto = false, found = false) {
  const after = cleanRecipe(next);
  if (!found) after.sources = after.sources.filter(s => s.how !== 'web' || (chat.recipe.sources || []).some(o => sameSource(o, s)));
  if (sameRecipe(chat.recipe, after)) return null;
  const before = cleanRecipe(chat.recipe);
  const change = { id: `r_${randomBytes(4).toString('hex')}`, at: new Date().toISOString(), by, summary: describeChange(before, after), before, ...(auto ? { auto: true } : {}) };
  chat.changes = [...(chat.changes || []), change].slice(-30);
  chat.recipe = after;
  // A new build, and whose it is: once it has been read and checked, the app may ask about it (see
  // "questions about a feed").
  chat.fresh = auto ? 'auto' : by;
  note(chat, `Recipe changed by ${by === 'director' ? `the director${auto ? ' by itself' : ''}` : 'you'}: ${change.summary}`);
  return change;
}

// A line in the conversation: from "you", from the "director", or a "note" from the app itself.
function say(chat, role, text, more = {}) {
  const message = { id: `m_${randomBytes(4).toString('hex')}`, role, text: String(text).slice(0, 4000), at: new Date().toISOString(), ...more };
  chat.messages = [...(chat.messages || []), message].slice(-400);
  return message;
}

function note(chat, text) {
  chat.log = chat.log || [];
  chat.log.push({ at: new Date().toISOString(), text });
  if (chat.log.length > 200) chat.log.splice(0, chat.log.length - 200);
}

// ---------- rules, likes and the judge's answers ----------

const short = (e, n = 70) => `"${String(e.title || e.key).replace(/\s+/g, ' ').trim().slice(0, n)}"${e.author ? ` by ${e.author}` : ''}`;

// Likes and dislikes are turned into two more questions for the judge: is this video like what was
// liked here, and is it like what was disliked, in a way that sets it apart from the rest of this feed.
// (Nearly every video in a feed shares the feed's subject, so plain "is it similar" says yes to all.)
function tasteOf(chat, index) {
  const about = chat.recipe.sources.map(sourceLabel).join(', ') || 'various sources';
  const pick = obj => Object.entries(obj || {}).sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, 6).map(([k]) => index[k] && short(index[k])).filter(Boolean);
  const make = (way, titles, verb) => {
    if (!titles.length) return null;
    const question = `A video feed is drawn from: ${about}. Its viewer ${verb} these videos from it: ${titles.join('; ')}. Is this video like those in a way that sets it apart from the rest of such a feed: the same particular thing happening, the same creator, or the same format? Answer no if it only shares the feed's general subject.`;
    return { id: `t_${chat.id}_${way}_${questionId(question).slice(2)}`, ask: question };
  };
  // One disliked video says too little about what was wrong with it (the judge then marks down videos
  // almost at random), so dislikes steer the order only once there are two to find a common thread in.
  // The disliked video itself is always removed.
  const disliked = pick(chat.disliked);
  return { up: make('up', pick(chat.liked), 'liked'), down: disliked.length >= 2 ? make('dn', disliked, 'disliked') : null };
}

// Every question the judge should answer for this chat's videos.
function questionsOf(chat, index) {
  const taste = tasteOf(chat, index);
  return [...(chat.recipe.rules || []).map(r => ({ id: questionId(r.ask), ask: r.ask })), taste.up, taste.down].filter(Boolean);
}

// What the judge's answers so far mean for one video in one chat: the "must" rule it fails (if any),
// the ones it passes, what moves it up or down, and what has not been answered yet.
function verdict(chat, taste, key) {
  const v = { fails: null, passes: [], unsure: [], pending: [], up: [], down: [], score: 0 };
  for (const r of chat.recipe.rules || []) {
    const a = answerOf(questionId(r.ask), key);
    if (!a) { v.pending.push(r.name); continue; }
    if (r.strength === 'must') {
      if (a === 'u') { if (r.unsure === 'out') v.fails = v.fails || r; else v.unsure.push(r.name); }
      else if ((a === 'y') === (r.want === 'yes')) v.passes.push(r.name);
      else v.fails = v.fails || r;
    } else if (a === 'y') {
      if (r.want === 'yes') { v.up.push(`"${r.name}"`); v.score += 1; } else { v.down.push(`"${r.name}"`); v.score -= 1; }
    }
  }
  // A video that resembles both what was liked and what was disliked is left where it is.
  const likeIt = !!taste.up && answerOf(taste.up.id, key) === 'y', notIt = !!taste.down && answerOf(taste.down.id, key) === 'y';
  if (likeIt && !notIt) { v.up.push('it resembles what you liked here'); v.score += 1; }
  if (notIt && !likeIt) { v.down.push('it resembles what you disliked here'); v.score -= 1; }
  return v;
}
const quoted = names => names.map(n => `"${n}"`).join(', ');
const reasons = v => [
  v.passes.length && `passes ${quoted(v.passes)}`,
  v.unsure.length && `its title does not say enough to check ${quoted(v.unsure)}`,
  v.pending.length && `not checked yet against ${quoted(v.pending)}`,
  v.up.length && `moved up: ${v.up.join(', ')}`,
  v.down.length && `moved down: ${v.down.join(', ')}`,
].filter(Boolean).map(t => `; ${t}`).join('');

// ---------- the engine: recipe -> list ----------

// Everything from the index that this chat's recipe covers and its limits allow, with the reason each
// one is there. `left` counts what was left out and why, for the change log.
// (`unsorted` keeps the videos a rule would leave out: that is the set the judge has to look at.)
function candidates(chat, index, { unsorted = false } = {}) {
  const { sources, limits, exclude } = chat.recipe;
  const disliked = chat.disliked || {};
  const left = { long: 0, short: 0, few: 0, old: 0, words: 0, disliked: 0, broken: 0, rules: 0, byRule: {}, pending: 0 };
  const taste = tasteOf(chat, index);
  const perSource = sources.map(() => []);
  const taken = new Set();
  const all = Object.values(index);
  // The videos a search of the web named for this feed, for as long as the recipe keeps that source.
  const web = sources.filter(s => s.how === 'web');
  sources.forEach((src, i) => {
    // A source that has never been read has nothing of its own yet. Until it has, videos that are
    // already known and plainly fit it stand in, so a new feed can start playing straight away.
    const unread = !all.some(e => foundBy(e, src));
    const news = recordOf(src).news || {};
    for (const e of all) {
      const f = unread ? fits(e, src) : foundBy(e, src);
      if (!f || taken.has(e.key)) continue;
      if (disliked[e.key]) { left.disliked++; continue; }
      if (e.playable === false || e.embeddable === false) { left.broken++; continue; }
      if (limits.maxSeconds && e.seconds != null && e.seconds > limits.maxSeconds) { left.long++; continue; }
      // YouTube's lists do not give the length of a Short. Most Shorts are under a minute and none is
      // over three, so a shortest length of a minute or more leaves out a Short whose length is not
      // known. Without this, "nothing under a minute" let every Short through.
      const shortBy = e.seconds != null ? e.seconds < limits.minSeconds : limits.minSeconds >= 60 && e.platform === 'youtube' && e.kind === 'short';
      if (limits.minSeconds && shortBy) { left.short++; continue; }
      // Views and age are what the platform said when the video was last read. Like a length that is
      // not known, a count or a date that is not known lets the video through.
      const views = viewsOf(e);
      if (limits.minViews && views != null && views < limits.minViews) { left.few++; continue; }
      const age = monthsOld(e);
      if (limits.maxAgeMonths && age != null && age >= limits.maxAgeMonths) { left.old++; continue; }
      const text = `${e.title} ${e.author}`.toLowerCase();
      if (exclude.some(w => text.includes(w))) { left.words++; continue; }
      taken.add(e.key);
      const v = verdict(chat, taste, e.key);
      // Videos already watched are not sent to the judge again, so for them "not checked yet" would
      // stay forever; it is simply not said.
      if ((chat.seen || {})[e.key] && e.key !== chat.current) v.pending = [];
      // What a later read of the source brought is what is new in the feed, so it comes up sooner.
      if (news[e.key] && Date.now() - time(news[e.key]) < NEW_HOURS * HOUR) { v.up.push('it is new in this source'); v.score += 0.5; }
      if (v.fails && !unsorted) { left.rules++; left.byRule[v.fails.name] = (left.byRule[v.fails.name] || 0) + 1; continue; }
      if (v.pending.length) left.pending++;
      // How much is known about it: 2 when every "must" rule got a plain answer from the judge, 1 when
      // for some rule its title did not say enough, 0 while it has not been checked. What is known to
      // fit comes before what only may (see `inTurn`).
      perSource[i].push({ key: e.key, src: i, views, pending: v.pending.length > 0, score: v.score - (v.pending.length ? 0.5 : 0), sure: v.pending.length ? 0 : v.unsure.length ? 1 : 2,
        named: web.some(s => foundBy(e, s)),
        why: `${unread ? `Already known, and fits ${sourceLabel(src)}` : `Found by ${sourceLabel(src)}`}${reasons(v)}` });
    }
  });
  return { perSource, left };
}

// Lays the sources' videos out as one list. Each queue is one source's videos, its best first.
//
// The next place goes to the source whose next video stands best: the judge is sure of it before it
// only may fit, and that before it has been checked at all; then by what the rules and the likes moved
// up or down. Sources whose next videos stand the same take turns, so where nothing tells the videos
// apart this is one from each source in turn. That was once the whole rule, and it gave a source of
// doubtful clips the same share of the opening as a source of sure matches: a feed in which a fifth of
// the videos were Shorts no rule could vouch for opened with half of its first thirty being those.
//
// Two things are kept from the plain turn:
//   - No source is left to the end. Sorting the whole list by standing sends a source there as soon as
//     a rule favours the others, or while its videos wait to be checked, and in a long list it is then
//     never reached (it happened to a Facebook Page added to a feed with a rule about one ship). So a
//     source that has had no place for a while gets the next one, whatever its videos' standing: a
//     place in every three rounds at the least, where the plain turn gave it one in every round.
//   - No maker fills the list alone. A video by the maker of one of the two before it lets a video
//     that stands the same go first, from its own source or another, and the longer its maker has
//     waited the less it gives way. Where there is nothing else to take, or the person liked that
//     maker, it does not wait. (One measured feed had nineteen videos of one maker in a row.)
function inTurn(queues) {
  const live = queues.filter(q => q.length);
  const every = Math.max(8, 3 * live.length);
  // The place each source last had. Set apart at the start so that sources left behind come due one
  // after another and not all at once, and so that equals take their turns in the order given.
  const last = live.map((_, i) => -Math.round((i * every) / live.length));
  const turn = live.map((_, i) => i - live.length);
  const out = [], recent = [];
  // How lately this video's maker had a place: 2 for the video just before, 1 for the one before that.
  const lately = it => (!it.maker || it.asked ? 0 : recent[recent.length - 1] === it.maker ? 2 : recent.includes(it.maker) ? 1 : 0);
  while (live.some(q => q.length)) {
    // What each source offers: its best video, or one that stands the same by a maker who has waited longer.
    const offers = live.map((q, i) => {
      if (!q.length) return null;
      let at = 0;
      for (let j = 1; j < Math.min(q.length, 40) && lately(q[at]) > 0; j++) {
        if (q[j].sure !== q[0].sure || q[j].score !== q[0].score) break;
        if (lately(q[j]) < lately(q[at])) at = j;
      }
      return { i, at, it: q[at], worth: q[at].score - lately(q[at]) / 2 };
    }).filter(Boolean);
    const due = offers.filter(o => out.length - last[o.i] >= every).sort((a, b) => last[a.i] - last[b.i])[0];
    const pick = due || offers.sort((a, b) => b.it.sure - a.it.sure || b.worth - a.worth || turn[a.i] - turn[b.i])[0];
    live[pick.i].splice(pick.at, 1);
    last[pick.i] = out.length;
    turn[pick.i] = out.length;
    out.push(pick.it);
    recent.push(pick.it.maker || '');
    if (recent.length > 2) recent.shift();
  }
  return out;
}

// Rebuilds the list. What has been watched, the video being watched and the next few stay exactly as
// they are; everything after that is laid out afresh from the recipe.
function rebuild(chat, index, reason) {
  const { perSource, left } = candidates(chat, index);
  const seen = chat.seen || {}, liked = chat.liked || {}, disliked = chat.disliked || {};
  // What stays: everything up to the video being watched, and the next few. If the video being watched
  // is itself going away (just disliked, or it would not play), the viewer is already moving to the
  // next one, so one more is kept and their next few are still the same videos.
  const stays = it => !disliked[it.key] && index[it.key] && index[it.key].playable !== false;
  // A video among the next few that turns out to break a "must" rule goes too: being shown what was
  // just ruled out is worse than one player being swapped. The one being watched is never pulled away.
  const taste = tasteOf(chat, index);
  const breaksRule = key => !!verdict(chat, taste, key).fails;
  // The videos a shared link brought, in the order whoever shared it had them. They were chosen by
  // hand, so no rule and no limit of the recipe is put to them, and they come before everything the
  // recipe finds.
  const picks = (chat.picks || []).filter(k => stays({ key: k }));
  const picked = new Set(picks);
  const PICKED = 'Picked by whoever shared this feed';
  const raw = chat.list || [];
  const at = raw.findIndex(it => it.key === chat.current);
  const kept = at < 0 ? [] : raw.slice(0, at + 1 + PROTECTED + (stays(raw[at]) ? 0 : 1)).filter((it, i) => stays(it) && (i <= at || picked.has(it.key) || !breaksRule(it.key)));
  // The recipe may have changed since these were laid out: say again which source each one belongs to
  // (none, when its source has been removed; it still stays, being among the next few).
  const where = new Map(perSource.flatMap((q, i) => q.map(it => [it.key, i])));
  const known = new Map(perSource.flat().map(it => [it.key, it]));
  for (const it of kept) {
    it.src = where.has(it.key) && !picked.has(it.key) ? where.get(it.key) : -1;
    it.pending = false;
    if (picked.has(it.key)) it.why = PICKED;
    else if (known.has(it.key)) { it.why = known.get(it.key).why; it.pending = known.get(it.key).pending; }   // its reasons, with whatever the judge has said since
    else {
      // It is here only because it was already watched or in front of the viewer when a rule turned
      // out to leave it out. Its reason says so, and no longer that it is waiting to be checked.
      const failed = verdict(chat, taste, it.key).fails;
      if (failed) it.why = `${String(it.why || '').split('; ')[0]}; left out by the rule "${failed.name}", and still here only because you had already come to it`;
    }
  }
  const have = new Set(kept.map(it => it.key));
  const head = picks.filter(k => !have.has(k) && !seen[k]).map(k => ({ key: k, src: -1, why: PICKED }));

  const queues = perSource.map(q => q.filter(it => !have.has(it.key) && !seen[it.key] && !picked.has(it.key)));
  // Likes: other videos from a creator you liked come first. (The liked video itself stays where it was.)
  const likedAuthors = new Set(Object.keys(liked).map(k => index[k] && index[k].authorId).filter(Boolean));
  for (const it of queues.flat()) {
    const e = index[it.key];
    if (e.authorId && likedAuthors.has(e.authorId) && !liked[it.key]) { it.score += 1; it.asked = true; it.why = `${it.why}; moved up: you liked a video from ${e.author || 'this creator'}`; }
    it.maker = e.authorId || e.author || '';
  }
  // Within each source: what the judge is sure of first, then by what the rules and the likes say, what
  // was moved up first and what was moved down last (videos that stand the same keep the order they
  // were found in). Across the sources they are then taken in turn, the better one first (`inTurn`).
  for (const q of queues) q.sort((a, b) => b.sure - a.sure || b.score - a.score);
  let fresh = [];
  if (chat.recipe.order === 'views') {
    // The person asked for the most watched first, so that is the order, whatever the source. Videos a
    // rule or a like moved up or down keep that within the same count, and one whose count is not
    // known goes last.
    fresh = queues.flat().sort((a, b) => (b.views ?? -1) - (a.views ?? -1) || b.score - a.score);
  } else {
    // The turn carries on from the last video that stayed, so the order after it does not flip around
    // every time the list is rebuilt.
    const first = kept.length ? (kept[kept.length - 1].src + 1) % Math.max(1, queues.length) : 0;
    // What a search of the web named for this feed was chosen for the wish itself and not for the words
    // of its title, which is all a source's own search goes by. So once the rules have been put to such
    // a video, and nothing moved it down, it comes early: every second place of what is laid out here,
    // until there are no more. Every second place and not a row, so that a feed does not open as a list
    // by the two or three makers a search happened to name.
    const lifted = [];
    for (const q of queues) for (let j = q.length - 1; j >= 0; j--) if (q[j].named && !q[j].pending && q[j].score >= 0) lifted.unshift(...q.splice(j, 1));
    lifted.sort((a, b) => b.sure - a.sure || b.score - a.score);
    for (const it of lifted) it.why = `${it.why}; moved up: ${(chat.recipe.sources[it.src] || {}).how === 'web' ? 'it was named for this feed' : 'a search of the web also named it for this feed'}`;
    const rest = inTurn([...queues.slice(first), ...queues.slice(0, first)]);
    // The one before the first of these may itself be such a video, and then another goes first.
    let theirs = !(kept.length && (known.get(kept[kept.length - 1].key) || {}).named), lastMaker = '';
    while (lifted.length || rest.length) {
      if (theirs && lifted.length) {
        // Of those that stand the same, one by another maker than the last of them.
        let at = lifted.findIndex(it => it.maker !== lastMaker && it.sure === lifted[0].sure && it.score === lifted[0].score);
        if (at < 0) at = 0;
        lastMaker = lifted[at].maker;
        fresh.push(...lifted.splice(at, 1));
      } else if (rest.length) fresh.push(rest.shift());
      theirs = !theirs || !rest.length;
    }
  }
  const before = (chat.list || []).length;
  // `p` marks a video that is in the list before the judge has checked it against the rules.
  chat.list = [...kept, ...head, ...fresh].map(({ key, src, why, pending }) => ({ key, src, why, ...(pending ? { p: 1 } : {}) }));

  const counts = chat.recipe.sources.map((s, i) => `${sourceLabel(s)}: ${chat.list.filter(it => it.src === i).length}`);
  if (picks.length) counts.unshift(`picked by whoever shared it: ${chat.list.filter(it => picked.has(it.key)).length}`);
  const outs = [left.long && `${left.long} too long`, left.short && `${left.short} too short`, left.few && `${left.few} with too few views`, left.old && `${left.old} too old`, left.words && `${left.words} with excluded words`,
    left.disliked && `${left.disliked} disliked`, left.broken && `${left.broken} that cannot be played`,
    ...Object.entries(left.byRule).map(([name, n]) => `${n} by the rule "${name}"`)].filter(Boolean);
  note(chat, `${reason}: the list has ${chat.list.length} videos (was ${before})${counts.length ? ` · ${counts.join(' · ')}` : ''}${outs.length ? ` · left out ${outs.join(', ')}` : ''}${left.pending ? ` · ${left.pending} still to be checked against the rules` : ''}`);
}

// What the swipe page needs: rows (a video with its side lanes) and what is known about each video.
// "Deeper" is more from the same creator; "sideways" is a video from another of the recipe's sources.
function feedOf(chat, index, saved = new Set(), reached = {}) {
  const disliked = chat.disliked || {};
  const { perSource } = candidates(chat, index);
  const pool = perSource.flat();
  const meta = {};
  const tell = (key, why) => {
    const e = index[key];
    if (e && !meta[feedId(e)]) meta[feedId(e)] = { key, title: e.title || '', author: e.author || '', platform: e.platform, why, liked: !!(chat.liked || {})[key], saved: saved.has(key), ...factsOf(e), ...reachedOf(reached[key]) };
    return e ? feedId(e) : null;
  };
  const rows = [];
  const listed = (chat.list || []).filter(it => index[it.key] && !disliked[it.key]);
  for (const it of listed) tell(it.key, it.why);   // a video's own place in the list explains it best, so these go first
  listed.forEach((it, n) => {
    const e = index[it.key];
    const main = feedId(e);
    const same = e.authorId ? pool.filter(o => o.key !== it.key && index[o.key].authorId === e.authorId && index[o.key].platform === e.platform).slice(0, 3) : [];
    const others = pool.filter(o => o.src !== it.src && o.key !== it.key);
    const side = others.length ? [others[n % others.length], others[(n + 1) % others.length]].filter((o, i, a) => a.indexOf(o) === i) : [];
    rows.push({
      main,
      deeper: same.map(o => tell(o.key, `More from ${e.author || 'the same creator'}`)).filter(Boolean),
      sideways: side.map(o => tell(o.key, `${o.why} (a different source in this chat)`)).filter(Boolean),
    });
  });
  const cur = chat.current && index[chat.current] ? feedId(index[chat.current]) : null;
  return { rows, meta, current: cur };
}

// How far a video was watched, for the page: the second reached, its length, and whether that is the
// end of it. It draws the line under a picture and lets a long video go on from there; it is never
// part of how a list is made.
const reachedOf = r => (r && r.d > 0 ? { reached: { t: r.t, d: r.d, done: library.finished(r.t, r.d) } } : {});
// The page says where a video is every ten seconds of playing: a second within the video's length.
function reachedIn(body) {
  const t = Number(body.t), d = Number(body.d);
  return Number.isFinite(t) && Number.isFinite(d) && d > 0 && d <= 86400 && t >= 0 && t <= d + 5 ? { t: Math.min(t, d), d } : null;
}

// ---------- the Library ----------

// Three lists that belong to the person and not to one chat: Saved, Liked and History (app/library.mjs
// keeps them). Each can be played like a chat's feed. The swipe page knows them as chats called
// lib_saved, lib_liked and lib_history, so it needs no second way of doing anything.
const LIB_ID = /^lib_(saved|liked|history)$/;
const libName = id => (LIB_ID.exec(id || '') || [])[1] || null;
const LIB_WHY = { saved: 'Saved', liked: 'Liked', history: 'Watched' };
const dayWords = iso => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// The first time, the likes already given in the chats are taken into the Liked list.
let libSeeded = null;
function libraryReady() {
  libSeeded = libSeeded || (async () => {
    const index = await loadIndex();
    const likes = [];
    for (const f of (await readdir(chatDir)).filter(f => f.endsWith('.json'))) {
      const c = await readJson(join(chatDir, f), null);
      for (const [key, at] of Object.entries((c && c.liked) || {})) likes.push({ entry: index[key], at: String(at) });
    }
    await library.seedLikes(likes);
  })().catch(err => console.error('library:', err.message));
  return libSeeded;
}

// A list for the app's panel: what each item is, and whether it can still be played.
async function libItems(name, index) {
  return (await library.list(name)).map(i => {
    const e = index[i.key] || i;
    return { id: feedId(i), key: i.key, platform: i.platform, title: e.title || i.title, author: e.author || i.author, at: i.at, plays: e.playable !== false && !!linkOf(e), link: linkOf(e) };
  });
}
// The same list as a feed for the swipe page: one row per video that still plays, no side lanes.
async function libFeedOf(name, index) {
  const items = await library.list(name), saved = await library.keys('saved'), liked = await library.keys('liked'), reached = await library.places();
  const meta = {}, rows = [];
  for (const i of items) {
    const e = index[i.key] || i;
    if (e.playable === false || !linkOf(e)) continue;
    meta[feedId(i)] = { key: i.key, title: e.title || i.title, author: e.author || i.author, platform: i.platform, why: `${LIB_WHY[name]} ${dayWords(i.at)}`, liked: liked.has(i.key), saved: saved.has(i.key), ...factsOf(e), ...reachedOf(reached[i.key]) };
    rows.push({ main: feedId(i), deeper: [], sideways: [] });
  }
  const place = await library.placeIn(name);
  const at = items.find(i => i.key === place);
  return { rows, meta, current: at && meta[feedId(at)] ? feedId(at) : null };
}
// The directory: every video of a feed at a glance, for the app's grid. For a chat, its list in order,
// with which ones were already watched. For a Library list, everything on it, newest first, including
// what no longer plays (so it can still be opened on its platform or taken off).
function chatDirectory(chat, index, saved, reached) {
  const feed = feedOf(chat, index, saved, reached);
  const waiting = checkingIn(chat);
  const items = feed.rows.map(r => {
    const m = feed.meta[r.main];
    return { id: r.main, ...m, thumb: thumbOf(index[m.key]), seen: !!(chat.seen || {})[m.key], plays: true, ...(waiting.has(m.key) ? { checking: true } : {}) };
  });
  return { title: chat.title, current: feed.current, items, checking: items.filter(i => i.checking).length };
}
async function libDirectory(name, index) {
  const saved = await library.keys('saved'), liked = await library.keys('liked'), reached = await library.places();
  const items = (await library.list(name)).map(i => {
    const e = index[i.key] || i;
    return { id: feedId(i), key: i.key, title: e.title || i.title, author: e.author || i.author, platform: i.platform, why: `${LIB_WHY[name]} ${dayWords(i.at)}`, at: i.at,
      liked: liked.has(i.key), saved: saved.has(i.key), ...factsOf(e), ...reachedOf(reached[i.key]), thumb: thumbOf(e) || thumbOf(i), plays: e.playable !== false && !!linkOf(e) };
  });
  const place = await library.placeIn(name);
  const at = items.find(i => i.key === place);
  return { title: library.LISTS[name], current: at ? at.id : null, items };
}

// What the viewer did with a video, from any feed, as far as the Library goes. `from` is the list being
// watched, if it is one: watching the history does not reorder it under the viewer.
async function libraryTake(kind, entry, from) {
  const changed = [];
  if (kind === 'save') { await library.put('saved', entry); changed.push('saved'); }
  else if (kind === 'unsave') { if (await library.drop('saved', entry.key)) changed.push('saved'); }
  else if (kind === 'like') { await library.put('liked', entry); changed.push('liked'); }
  else if (kind === 'unlike' || kind === 'dislike') { if (await library.drop('liked', entry.key)) changed.push('liked'); }
  else if (kind === 'watched' && from !== 'history') { await library.put('history', entry); changed.push('history'); }
  for (const name of changed) push(`lib_${name}`, 'list');
}

// ---------- reading sources ----------

// What the app remembers about each source, whichever chat uses it (data/sources.json): when it was
// last read, whether that brought anything new, and what went wrong if it could not be read.
//   { sources: { [platform/how/query]: { okAt, triedAt, fails, problem: { kind, at }, until, lastNew, dry, news: { [video]: when } } },
//     paused: { [platform, or "all"]: until } }
let book = null;
let bookSaved = Promise.resolve();
const sourceKey = s => `${s.platform}/${s.how}/${norm(s.query)}`;
async function bookReady() {
  if (!book) { const b = await readJson(sourcesFile, {}); book = { sources: b.sources || {}, paused: b.paused || {} }; }
  return book;
}
const saveBook = () => { bookSaved = bookSaved.then(() => writeJson(sourcesFile, book)).catch(err => console.error('sources:', err.message)); return bookSaved; };
const recordOf = src => (book && book.sources[sourceKey(src)]) || {};
const time = iso => Date.parse(iso || '') || 0;
const pausedUntil = platform => Math.max(time(book && book.paused[platform]), time(book && book.paused.all));

// When a source was last read with success (0: never). The index knows too, from before the app kept
// records of its own.
function lastRead(src, index) {
  let t = time(recordOf(src).okAt);
  for (const e of Object.values(index)) { const f = foundBy(e, src); if (f) t = Math.max(t, time(f.at)); }
  return t;
}

// Is it time to read this source (again)? A source that keeps bringing nothing new is read less and
// less often: after 6 hours, then 12, 24, 48. When the list is running low the wait is a sixth of that.
// A source that failed is left alone until its "until"; a platform that refused, until its pause ends.
function due(src, index, low, now = Date.now()) {
  if (src.how === 'web') return false;   // nothing to read: its videos were named once, by a search of the web
  const rec = recordOf(src);
  if (pausedUntil(src.platform) > now || time(rec.until) > now) return false;
  const last = lastRead(src, index);
  if (!last) return true;
  const wait = FRESH_HOURS * HOUR * 2 ** Math.min(rec.dry || 0, 3);
  return now - last > (low ? Math.max(Math.min(HOUR, wait), wait / 6) : wait);
}

const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const soon = t => { const m = Math.round((t - Date.now()) / 60e3); return m <= 1 ? 'in a minute' : m < 90 ? `in about ${m} minutes` : `in about ${Math.round(m / 60)} hours`; };

// A failed read in plain words. `text` is what the person is told: what happened, and what happens
// next or what they can do. `short` is the few words used in lists. `window` names the platform when
// opening a window on it is the way out; `wide` means the whole platform is affected, not one source;
// `fixable` means another route in the recipe could bring the same videos.
function problemOf(src, kind, message) {
  const site = SITE[src.platform] || src.platform, label = sourceLabel(src);
  const name = String(src.query).replace(/^[#@]/, '');
  const until = time(recordOf(src).until);
  const again = until > Date.now() ? ` The app tries again ${soon(until)}.` : '';
  switch (kind) {
    case 'check': return { short: `${site} asked to confirm that a person is there`, window: src.platform, wide: true,
      text: `${site} asked to confirm that a person is at the browser. The app never answers that, so it is leaving ${site} alone for an hour. To clear it sooner, open a ${site} window, answer the check yourself, and close the window.` };
    case 'consent': return { short: `${site} wants a choice or a sign-in first`, window: src.platform, wide: true,
      text: `${site} is asking for a choice or a sign-in before it shows videos. Open a ${site} window, deal with it there yourself, and close the window. The app then reads it again.` };
    case 'refused': return { short: `${site} turned it away`, fixable: true,
      text: `${site} turned ${label} away. It does that to browsers it does not know. Hashtags and creators usually still work there.` };
    // The platform answers, but with nothing: no check to solve, just "not available". Seen from TikTok
    // after a lot of reading in a short time. It is about this computer, not about one source.
    case 'blocked': return { short: `${site} is not answering this computer for now`, window: src.platform, wide: true,
      text: `${site} is turning this computer's requests away for now (its pages say "not available"). That tends to follow a lot of reading in a short time and usually passes by itself, so the app is leaving ${site} alone for a few hours. If ${site} wants to check that a person is there, opening a ${site} window lets you see that and answer it yourself.` };
    case 'missing': return { short: 'nothing by that name exists', fixable: true,
      text: `${site} has no ${src.how === 'tag' ? `hashtag #${name}` : src.how === 'creator' ? `account @${name}` : src.how === 'page' ? `public Page called ${name}` : src.how === 'channel' ? `channel ${String(src.query).split(' ')[0]}` : src.how === 'playlist' ? `playlist with the number ${src.query}` : `results for "${src.query}"`}.` };
    case 'empty': return { short: 'it gave no videos', fixable: true, text: `${label} gave no videos.${again}` };
    case 'loading': return { short: `${site} did not finish loading`, text: `${site} did not finish loading while ${label} was being read.${again}` };
    case 'timeout': return { short: 'reading took too long', text: `Reading ${label} took too long and was stopped.${again}` };
    case 'window': return { short: 'the reading browser is open in a window', wide: true,
      text: `The browser the app reads with is open in a window of its own (for example one opened to sign in). Close that window.${again}` };
    case 'nobrowser': return { short: 'no Chrome or Edge on this computer', wide: true,
      text: 'Neither Chrome nor Edge was found on this computer. The app needs one of them to read the video platforms.' };
    default: return { short: 'the read failed', text: `Could not read ${label}: ${String(message || 'the reader stopped without saying why').slice(0, 200).replace(/[.s]*$/, '.')}${again}` };
  }
}

// One line about a source for the Recipe tab and for the director: when it was read, what that
// brought, or why it cannot be read.
function sourceNote(src, index) {
  const rec = recordOf(src), last = lastRead(src, index), now = Date.now();
  if (rec.problem) {
    return { bad: true, text: `Could not be read: ${problemOf(src, rec.problem.kind).short}${last ? ` · last read ${ago(last)}` : ''}${time(rec.until) > now ? ` · next try ${soon(time(rec.until))}` : ''}` };
  }
  if (pausedUntil(src.platform) > now) return { bad: true, text: `Waiting: ${SITE[src.platform]} is being left alone for now${last ? ` · last read ${ago(last)}` : ''} · next try ${soon(pausedUntil(src.platform))}` };
  if (src.how === 'web') return { text: last ? `Looked up ${ago(last)}` : 'Nothing was found' };
  if (!last) return { text: 'Not read yet' };
  return { text: `Read ${ago(last)}${rec.lastNew ? ` · ${rec.lastNew} new that time` : rec.dry ? ` · nothing new the last ${rec.dry === 1 ? 'time' : `${rec.dry} times`}` : ''}` };
}

// The readers end with a number that says what went wrong (the list is in index-spike/browser.mjs).
const EXIT = { 10: 'check', 11: 'refused', 12: 'consent', 13: 'missing', 14: 'empty', 15: 'loading', 16: 'nobrowser', 17: 'window', 18: 'blocked' };
// How long a source is left alone after each kind of failure, in minutes. Anything else: 5 minutes,
// three times longer after each further failure, up to two hours.
const RETRY = { check: 60, consent: 60, nobrowser: 60, window: 5, refused: 360, empty: 360, missing: 1440, blocked: 180 };

// The readers (index-spike/*.mjs) each open a browser window for a few seconds and share one index
// file, so they run strictly one after another. Resolves with { ok, kind, message, added, again }:
// `added` is how many videos this source had not found before, `again` whether it had been read before.
//
// When the app runs in its own shell (shell/main.mjs), the shell hands over these with useShell:
// reader(child), which gives a reader script a hidden window of the shell's to read in instead of a
// browser of its own; window(platform), which opens a visible one for the person; watch(address),
// the same kind of window on one video; tracks(video), the sound tracks of the playing video;
// quality(video, name), which asks the playing video's player for a picture quality; update(), the
// newer version of the app that is downloaded and ready, if any; and restart(), which closes the app
// and opens that version.
let shell = null;
export function useShell(host) { shell = host; }
// The names YouTube's player has for its picture qualities, and "auto" for its own choice.
const QUALITIES = ['auto', 'highres', 'hd2880', 'hd2160', 'hd1440', 'hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'];
let reading = Promise.resolve();
function readSource(src) {
  const script = join(spikeDir, `${src.platform}-search.mjs`);
  const q = String(src.query).replace(/^[#@]/, '');
  const job = reading.then(async () => {
    await bookReady();
    const found = async () => new Set(Object.values(await loadIndex()).filter(e => foundBy(e, src)).map(e => e.key));
    const before = await found();
    const was = recordOf(src);
    // A YouTube search read a second time shows much the same videos. So every other time a search
    // has brought nothing new, YouTube is asked for this month's uploads instead (leaving out the
    // barely watched ones, which is most of what a month's uploads are).
    const recent = src.platform === 'youtube' && src.how === 'search' && before.size > 0 && (was.dry || 0) % 2 === 1;
    const args = src.platform === 'tiktok' && src.how === 'tag' ? ['--tag', q]
      : src.platform === 'tiktok' && src.how === 'creator' ? ['--user', q]
        : src.platform === 'facebook' ? ['--page', q]
          : src.how === 'playlists' ? [src.query, '--playlists']
            : src.how === 'playlist' ? ['--list', src.query]
              // A channel's newest videos, or what a search inside it finds for the words after its name.
              : src.how === 'channel' ? [...(src.query.includes(' ') ? [src.query.slice(src.query.indexOf(' ') + 1)] : []), '--channel', src.query.split(' ')[0]]
            : recent ? [src.query, '--recent', '--min-views', '500'] : [src.query];
    const result = await new Promise(resolve => {
      // UMANGO_QUIET asks the reader to open its browser window minimised and in the background, so it
      // never lands on top of the video being watched or takes the keyboard from it (browser.mjs says
      // how). Start the server with UMANGO_QUIET=0 to see the window again.
      // In the shell the reader is the same script, started so that it and the shell can pass messages;
      // ELECTRON_RUN_AS_NODE makes the shell's own program run it as plain Node.
      const child = shell
        ? spawn(process.execPath, [script, ...args, '--max', '25'], { cwd: spikeDir, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', UMANGO_SHELL: '1', UMANGO_INDEX: indexFile }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
        : spawn(process.execPath, [script, ...args, '--max', '25'], { cwd: spikeDir, env: { UMANGO_QUIET: '1', ...process.env, UMANGO_INDEX: indexFile } });
      if (shell) shell.reader(child);
      let out = '', err = '', stopped = false;
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { err += d; });
      const timer = setTimeout(() => { stopped = true; child.kill(); }, src.how === 'playlists' ? 150000 : 60000);
      child.on('close', code => {
        clearTimeout(timer);
        // With UMANGO_DIAG=1 a reader says what the platform showed it when a read came back empty.
        if (process.env.UMANGO_DIAG === '1') for (const l of err.split('\n')) if (l.startsWith('DIAG ')) console.log(`[diag ${src.platform}/${src.how}/${src.query}] ${l.slice(5)}`);
        // Node ends a script with the number 13 by itself when the script stops with something still
        // awaited, as a reader does whose browser went away without answering. That is not the readers'
        // own 13, "nothing by that name exists". A reader says what it found only after it has written
        // it down, so one that had said so has done its work, and one that had not did not finish.
        const cut = code === 13 && /unsettled top-level await/i.test(err);
        const done = code === 0 || (cut && !!out.trim());
        const lines = (done ? out : err.split('\n').filter(l => !l.startsWith('DIAG ')).join('\n') || out).trim().split('\n').filter(Boolean);
        resolve({ ok: done, kind: done ? null : stopped ? 'timeout' : cut ? 'loading' : EXIT[code] || 'unknown', message: (done ? lines[0] : cut ? '' : lines.at(-1)) || '' });
      });
      child.on('error', e => { clearTimeout(timer); resolve({ ok: false, kind: 'unknown', message: e.message }); });
    });
    const now = new Date().toISOString();
    const rec = { ...was, triedAt: now };
    if (result.ok) {
      const fresh = [...await found()].filter(k => !before.has(k));
      result.added = fresh.length;
      result.again = before.size > 0;
      // Videos a later read brings count as new for a while, and come up sooner in the feed.
      rec.news = Object.fromEntries(Object.entries(rec.news || {}).filter(([, at]) => Date.now() - time(at) < NEW_HOURS * HOUR));
      if (result.again) for (const k of fresh) rec.news[k] = now;
      delete book.paused[src.platform];   // it answered, so whatever stopped the platform or the browser is over
      delete book.paused.all;
      Object.assign(rec, { okAt: now, fails: 0, problem: null, until: null, lastNew: result.again ? fresh.length : 0, dry: !result.again || fresh.length ? 0 : (was.dry || 0) + 1 });
      // What YouTube calls the channel or the playlist, as its page said: it is what the person is shown.
      if (['channel', 'playlist'].includes(src.how)) {
        const named = Object.values(await loadIndex()).map(e => foundBy(e, src)).find(f => f && f.name);
        if (named) rec.name = String(named.name).replace(/\s+/g, ' ').trim().slice(0, 80);
      }
    } else {
      rec.fails = (was.fails || 0) + 1;
      rec.problem = { kind: result.kind, at: now };
      const minutes = RETRY[result.kind] ?? Math.min(120, 5 * 3 ** (rec.fails - 1));
      rec.until = new Date(Date.now() + minutes * 60e3).toISOString();
      // A platform that asks for a person, and a browser that cannot be used, stop every source they touch.
      if (problemOf(src, result.kind).wide) book.paused[['window', 'nobrowser'].includes(result.kind) ? 'all' : src.platform] = rec.until;
    }
    book.sources[sourceKey(src)] = rec;
    await saveBook();
    return result;
  });
  reading = job.catch(() => {});
  return job;
}

// How many videos are left to watch: the ones in the list that have not been watched yet, wherever
// they are. Not "the ones after the video being watched": the feed goes round, so one step back from
// the first video is the last one, and a video can be picked from anywhere in the directory. Counting
// by place then said "0 left" in a feed of 412, and the app widened the recipe by itself.
function aheadOf(chat) {
  const seen = chat.seen || {};
  return (chat.list || []).filter(it => it.key !== chat.current && !seen[it.key]).length;
}

// Reads whichever of the chat's sources need it, rebuilding the list after each one so the feed can
// start on the first results while the others are still being read. `origin` is "you" when this
// follows something the person did (a recipe change, the "read again" button) and "auto" when the app
// is looking for new videos by itself, which it does more quietly.
const busy = new Set();
const again = new Set();   // chats whose recipe changed while their sources were being read
async function refresh(id, force, origin = 'you') {
  const auto = origin === 'auto';
  if (busy.has(id)) { if (!auto) again.add(id); return; }
  busy.add(id);
  try {
    await bookReady();
    const chat = await readChat(id);
    const index = await loadIndex();
    const low = aheadOf(chat) < LOW;
    const todo = chat.recipe.sources.filter(src => src.how !== 'web' && (force || due(src, index, low)));
    if (auto && !todo.length) return;
    if (auto) {
      await withChat(id, c => { note(c, `Looking for new videos (${low ? 'the list is running low' : 'the sources have not been read for a while'}): reading ${todo.length} source${todo.length === 1 ? '' : 's'} again`); });
    } else {
      await withChat(id, async c => { rebuild(c, await loadIndex(), todo.length ? 'Started from what was already known' : 'Rebuilt'); });
      push(id, 'list');
      sortOut(id);
    }
    const stopped = new Set();   // platforms that refused during this pass; their other sources are not tried
    let arrived = 0;
    for (const src of todo) {
      if (stopped.has(src.platform) || stopped.has('all')) continue;
      if (!(await readChat(id)).recipe.sources.some(s => sameSource(s, src))) continue;   // dropped from the recipe meanwhile
      const label = sourceLabel(src);
      tell(id, 'read', `${auto ? 'Looking for new videos: reading' : 'Reading'} ${label}…`);
      const result = await readSource(src);
      const problem = result.ok ? null : problemOf(src, result.kind, result.message);
      if (problem && problem.wide) stopped.add(['window', 'nobrowser'].includes(result.kind) ? 'all' : src.platform);
      await withChat(id, async c => {
        // The recipe may have changed while this was being read.
        if (!c.recipe.sources.some(s => sameSource(s, src))) return;
        // A channel or a playlist that does not exist was named from memory, or mistyped. It is taken
        // out there and then, so that nothing made up stands in a recipe.
        if (problem && result.kind === 'missing' && ['channel', 'playlist'].includes(src.how)) {
          c.recipe = { ...c.recipe, sources: c.recipe.sources.filter(s => !sameSource(s, src)) };
          note(c, `Took ${label} out of the recipe: ${problem.short}`);
          say(c, 'note', `${problem.text} It was taken out of the recipe.`, { problem: 'missing' });
          rebuild(c, await loadIndex(), `Carried on without ${label}`);
          return;
        }
        if (problem) {
          note(c, `Could not read ${label}: ${problem.short}`);
          // Said in the conversation when the person is waiting for this read, or when it is something
          // only they or a recipe change can put right; and not twice within a few hours.
          const loud = !auto || ['check', 'consent', 'nobrowser', 'refused', 'missing', 'blocked'].includes(result.kind);
          const key = problem.wide ? `${src.platform}/${result.kind}` : `${sourceKey(src)}/${result.kind}`;
          c.told = c.told || {};
          if (loud && Date.now() - time(c.told[key]) > FRESH_HOURS * HOUR) {
            c.told[key] = new Date().toISOString();
            say(c, 'note', problem.text, { problem: result.kind, ...(problem.window ? { window: problem.window } : {}) });
          }
          if (!auto) rebuild(c, await loadIndex(), `Carried on without ${label}`);
          return;
        }
        arrived += result.again ? result.added : 0;
        if (result.again && !result.added) { note(c, `Read ${label} again: nothing new`); return; }
        rebuild(c, await loadIndex(), result.again ? `Read ${label} again, ${result.added} new video${result.added === 1 ? '' : 's'}` : `Read ${label}`);
      });
      push(id, 'list');
      push(id, 'message');
      if (result.ok && (result.added || !result.again)) sortOut(id);
    }
    if (auto && arrived) {
      await withChat(id, c => { say(c, 'note', `${arrived} new video${arrived === 1 ? '' : 's'} since the sources were last read. ${arrived === 1 ? 'It comes' : 'They come'} up soon.`); });
      push(id, 'message');
    }
  } catch (err) {
    if (err.status !== 404) throw err;   // the chat was deleted while its sources were being read
  } finally {
    tell(id, 'read', '');
    busy.delete(id);
    push(id, 'counts');
    if (again.delete(id)) refresh(id, false).catch(() => {}); else nudge(id);
  }
}

// ---------- keeping a feed supplied ----------

// The app looks after a feed while somebody has it open: sources that are due are read again, and
// when few videos are left and reading again did not help, the director is asked to widen the recipe.
// It is also asked for another route when a source cannot be read in a way a recipe change can fix.
const touched = new Map();   // chat id -> when somebody last did something in it
const nudges = new Map();
const watched = id => (listeners.get(id) || { size: 0 }).size > 0 || Date.now() - (touched.get(id) || 0) < 15 * 60e3;
// "Have a look at this chat soon": called whenever something that could change the answer has finished.
function nudge(id) {
  if (nudges.has(id)) return;
  nudges.set(id, setTimeout(() => {
    nudges.delete(id);
    keepFresh(id).catch(err => { if (err.status !== 404) console.error('keeping fresh:', err.message); });
  }, 1500));
}

async function keepFresh(id) {
  if (!watched(id) || busy.has(id) || sorting.has(id) || thinking.has(id) || scouting.has(id) || researching.has(id)) return;   // each of these nudges again when it ends
  await bookReady();
  const chat = await readChat(id);
  if (!chat.recipe.sources.length) return;
  const index = await loadIndex();
  const ahead = aheadOf(chat), low = ahead < LOW;
  if (chat.recipe.sources.some(src => due(src, index, low))) { refresh(id, false, 'auto').catch(err => console.error('reading:', err.message)); return; }
  if (await followUp(chat, index)) return;   // the app has just asked the person something about this build
  // While a question asked a moment ago is open, the app does not also widen the feed by itself: the
  // answer may be what settles it (a rule that cut the feed is also why few videos are left).
  if ((chat.messages || []).some(m => m.ask && !m.ask.answered && Date.now() - time(m.at) < ASK_WAIT)) return;
  if (chat.auto === false) return;   // the person has switched off changes the chat makes by itself
  const broken = chat.recipe.sources.filter(src => {
    const kind = (recordOf(src).problem || {}).kind;
    return kind && problemOf(src, kind).fixable && (kind !== 'empty' || !lastRead(src, index));
  });
  if (!low && !broken.length) return;
  // No more than a couple of automatic changes in a row: after that the person is told, once, and the
  // app waits for them. (Their next message, or a change by hand, starts the count again.)
  const helped = chat.helped || { count: 0 };
  if (Date.now() - time(helped.at) < HELP_GAP) return;
  if (helped.count >= MAX_HELP) {
    if (low && !helped.told) {
      await withChat(id, c => {
        c.helped = { ...(c.helped || { count: MAX_HELP }), told: true };
        say(c, 'note', `This feed is nearly out of videos (${ahead} left) and widening it by itself did not bring enough. Ask for something broader in the chat, or lift a rule or a length limit.`);
      });
      push(id, 'message');
    }
    return;
  }
  const parts = [];
  if (broken.length) parts.push(`These sources cannot be read:\n${broken.map(s => `- ${sourceLabel(s)}: ${problemOf(s, recordOf(s).problem.kind).text}`).join('\n')}\nReplace each one with another route to the same kind of videos, or drop it.`);
  if (low) parts.push(`The feed is running low: ${ahead} video${ahead === 1 ? ' is' : 's are'} left to watch, and reading the sources again did not bring enough new ones. Add sources that will bring more videos of the same kind.`);
  await withChat(id, c => { note(c, low ? `The list is running low (${ahead} left): asking the chat for more sources` : 'Asking the chat for another route to a source that cannot be read'); });
  talk(id, parts.join('\n\n'), true);
}
// Chats that are open are looked at every few minutes even when nothing happens in them.
setInterval(() => { for (const [id, open] of listeners) if (open.size) nudge(id); }, 5 * 60e3).unref();

// ---------- questions about a feed ----------
//
// Once a new build of a feed has been read and checked, the app looks at what came of it and may ask
// the person one thing, with two or three answers to press. It asks by the numbers alone, in words
// fixed here, and never before the feed has started: a rule that left out most of what was found, a
// source of which nothing passed, a rule that titles could not answer for many videos, a feed that
// came out small. One question per build, each thing asked once per chat, and none while an earlier
// one is still open. A question that is not answered changes nothing.
const RULE_CUT = { least: 10, share: 0.6 };   // a "must" rule left out at least this many, and this share, of what was found
const UNSURE = { least: 8, share: 0.3 };      // the judge could not tell for this many, and this share
const NOTHING = 3;                            // a source has to have brought this many before "nothing passed" is said
const SMALL = 30;                             // fewer videos than this is a small feed
const ASK_WAIT = 3 * 60e3;                    // how long an open question holds back the app's own widening of the feed
const openAsk = chat => (chat.messages || []).some(m => m.ask && !m.ask.answered);
// What a tap on an answer stands for is kept with the question (`ask`), written here and never by a model.
function questionFor(chat, index) {
  const asked = chat.asked || {}, seen = chat.seen || {};
  const taste = tasteOf(chat, index);
  const { perSource } = candidates(chat, index, { unsorted: true });
  const musts = (chat.recipe.rules || []).filter(r => r.strength === 'must');
  const count = Object.fromEntries(musts.map(r => [r.name, { out: 0, unsure: 0 }]));
  let total = 0, pending = 0;
  const bySource = perSource.map(q => {
    const here = { found: q.length, out: 0, rules: {} };
    for (const it of q) {
      const v = verdict(chat, taste, it.key);
      total++;
      if (v.pending.length && !seen[it.key]) pending++;
      if (v.fails) { here.out++; here.rules[v.fails.name] = (here.rules[v.fails.name] || 0) + 1; if (count[v.fails.name]) count[v.fails.name].out++; }
      for (const name of v.unsure) if (count[name]) count[name].unsure++;
    }
    return here;
  });
  // Not everything is checked yet (or the judge could not be asked): too early to say what the rules did.
  if (pending > total * 0.2) return 'wait';
  const qid = r => questionId(r.ask);
  for (const r of musts) {
    const { out } = count[r.name];
    if (asked[`rule/${qid(r)}`] || out < RULE_CUT.least || out / total < RULE_CUT.share) continue;
    return { key: `rule/${qid(r)}`, kind: 'rule', rule: qid(r),
      text: `The rule "${r.name}" left out ${out} of the ${total} videos found. It can also only sort: videos that pass come first, and the rest stay in.`,
      options: [{ id: 'keep', label: 'Keep it', tip: 'Leave the rule as it is' }, { id: 'sort', label: 'Sort, do not cut', tip: 'Every video stays; the ones that pass the rule come first' }, { id: 'drop', label: 'Drop the rule', tip: 'Take the rule out of the recipe' }] };
  }
  for (const [i, src] of chat.recipe.sources.entries()) {
    const here = bySource[i];
    if (asked[`source/${sourceKey(src)}`] || here.found < NOTHING || here.out < here.found) continue;
    const rule = Object.entries(here.rules).sort((a, b) => b[1] - a[1])[0][0];
    return { key: `source/${sourceKey(src)}`, kind: 'source', source: sourceKey(src),
      text: `Nothing from ${sourceLabel(src)} passed the rule "${rule}": all ${here.found} of its videos were left out.`,
      options: [{ id: 'remove', label: 'Remove it', tip: 'Take this source out of the recipe' }, { id: 'keep', label: 'Leave it', tip: 'Keep the source: what it posts later may pass' }] };
  }
  for (const r of musts) {
    const { unsure } = count[r.name];
    if (r.unsure === 'out' || asked[`unsure/${qid(r)}`] || unsure < UNSURE.least || unsure / total < UNSURE.share) continue;
    return { key: `unsure/${qid(r)}`, kind: 'unsure', rule: qid(r),
      text: `For ${unsure} of the ${total} videos found, the title does not say enough to check the rule "${r.name}". They are in the feed.`,
      options: [{ id: 'keep', label: 'Keep them', tip: 'Videos the rule cannot be checked for stay in' }, { id: 'out', label: 'Leave them out', tip: 'Only videos whose title plainly passes the rule stay' }] };
  }
  // A small feed is asked about only when the chat built it at the person's word: a recipe made by
  // hand or taken from a link is as its maker wanted it, and after widening a feed by itself the app
  // does not ask whether to widen it. Nor when it is about to widen it anyway (few videos left, and
  // that not switched off).
  const size = (chat.list || []).length;
  if (!asked.small && chat.fresh === 'director' && size < SMALL && !(aheadOf(chat) < LOW && chat.auto !== false)) {
    return { key: 'small', kind: 'small',
      text: `This feed came out small: ${size} video${size === 1 ? '' : 's'}.`,
      options: [{ id: 'widen', label: 'Widen it', tip: 'Ask the chat for more sources of the same kind' }, { id: 'keep', label: 'Leave it', tip: 'Keep the feed as it is' }] };
  }
  return null;
}
// Looks at a new build once it has settled, and asks what there is to ask. True when something was asked.
async function followUp(chat, index) {
  if (!chat.fresh) return false;
  const q = openAsk(chat) ? null : questionFor(chat, index);
  if (q === 'wait') return false;
  let did = false;
  await withChat(chat.id, c => {
    if (!c.fresh) return;
    delete c.fresh;
    if (!q || openAsk(c)) return;
    c.asked = { ...(c.asked || {}), [q.key]: new Date().toISOString() };
    const { text, ...ask } = q;
    say(c, 'note', text, { ask });
    note(c, `Asked: ${text}`);
    did = true;
  });
  if (did) push(chat.id, 'message');
  return did;
}
// The person went on to something else: a question left open is closed, and asked no more.
function closeAsks(chat) { for (const m of chat.messages || []) if (m.ask && !m.ask.answered) m.ask.answered = 'passed'; }
const WIDEN = 'Widen this feed: add sources that bring more videos of the same kind, and keep every rule and limit as it is.';

// The next steps the director offers under its answer: at most three, each a few words for a button
// and the message that is sent, as the person's own, when it is pressed. Both are the model's text and
// are shown as text; what is sent is shown too, before anything is pressed.
function cleanOffers(list) {
  const out = [];
  for (const o of Array.isArray(list) ? list.slice(0, 6) : []) {
    const label = String((o && o.label) || '').replace(/\s+/g, ' ').trim().slice(0, 32), sayIt = String((o && o.say) || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (label && sayIt && !out.some(x => x.say === sayIt)) out.push({ label, say: sayIt });
    if (out.length >= 3) break;
  }
  return out;
}

// ---------- sorting: the judge goes through a chat's videos ----------

// Why the judge could not be asked, in a few words, for the one that was asked (`p`, from PROGRAMS).
const JUDGE_PROBLEM = {
  signin: p => `${p.name} is not signed in (${p.signin[0].toLowerCase()}${p.signin.slice(1)})`,
  noplan: () => 'Webwalk is signed in to ChatGPT but was not allowed to use your plan',
  missing: p => `the ${p.name} program was not found`,
  timeout: () => 'the judge did not answer in time',
  limit: () => 'ChatGPT says a usage limit is reached; its settings, under Usage, show it',
  notallowed: () => 'ChatGPT does not let this account use its plan in an app like Webwalk',
  later: () => 'OpenAI could not be reached, or is not answering for now',
};

// Has the judge answer whatever is still unanswered for this chat: its rules, and whether each video
// resembles what was liked or disliked. The videos nearest the viewer are done first and the list is
// rebuilt as soon as they are, then again when the rest are done.
const sorting = new Set();
const sortAgain = new Set();   // chats whose questions or videos changed while they were being sorted
async function sortOut(id) {
  if (sorting.has(id)) { sortAgain.add(id); return; }
  sorting.add(id);
  try {
    const chat = await readChat(id);
    const index = await loadIndex();
    const questions = questionsOf(chat, index);
    const asked = new Set(questions.map(q => q.id));
    await forget(questionIds().filter(q => q.startsWith(`t_${id}_`) && !asked.has(q)));   // answers about an earlier set of likes
    if (!questions.length) return;
    const seen = chat.seen || {};
    const pool = candidates(chat, index, { unsorted: true }).perSource.flat().map(it => it.key).filter(k => !seen[k] || k === chat.current);
    const listed = (chat.list || []).map(it => it.key);
    const near = new Map(listed.slice(Math.max(0, listed.indexOf(chat.current))).map((k, i) => [k, i]));
    const place = k => (near.has(k) ? near.get(k) : 1e6);
    const todo = pool.filter(k => questions.some(q => !answerOf(q.id, k))).sort((a, b) => place(a) - place(b)).slice(0, 200);
    if (!todo.length) return;
    tell(id, 'sort', `Checking ${todo.length} videos against this chat's rules and likes…`);
    // The first round is small and runs alone, so the videos just ahead of the viewer are right within
    // a few seconds; the rest follow in fuller rounds, four at a time.
    const FIRST = 10;
    const batches = [todo.slice(0, FIRST)];
    for (let i = FIRST; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
    let failed = null, done = 0;
    const relist = async reason => { await withChat(id, async c => { rebuild(c, await loadIndex(), reason); }); push(id, 'list'); };
    const round = async (keys, n) => {
      const need = questions.filter(q => keys.some(k => !answerOf(q.id, k)));   // answers already held are not asked for again
      const r = await judge(keys.map(k => ({ key: k, title: index[k].title, author: index[k].author, platform: SITE[index[k].platform] || index[k].platform, seconds: index[k].seconds, about: index[k].about, chapters: index[k].chapters })), need);
      if (r.ok) done += r.judged; else failed = failed || r;
      // The first round holds the videos nearest the viewer: the list is put right for those at once.
      if (r.ok && n === 0 && batches.length > 1 && !sortAgain.has(id)) await relist(`Checked the nearest ${r.judged} videos`);
    };
    // If the questions change meanwhile (another like, a new rule), this pass stops after the rounds in
    // hand and the next pass starts from the new questions.
    await round(batches[0], 0);
    for (let i = 1; i < batches.length && !failed && !sortAgain.has(id); i += 4) await Promise.all(batches.slice(i, i + 4).map((keys, j) => round(keys, i + j)));
    if (!failed && done) await relist(`Checked ${done} videos`);
    // A pass takes 200 videos at most, and the judge may leave a video out of its answer. What is
    // still unanswered goes to another pass, for as long as the last one got an answer for some
    // video: each such pass leaves fewer, so this ends. A pass that got no answer at all says so and
    // is the last; the videos stay in, said to be not checked yet, until something else starts a pass.
    if (!failed && !sortAgain.has(id)) {
      const left = pool.filter(k => questions.some(q => !answerOf(q.id, k))).length;
      if (left && done) sortAgain.add(id);
      else if (left) await withChat(id, c => { note(c, `${left} video${left === 1 ? '' : 's'} could not be checked against the rules: the judge gave no answer for ${left === 1 ? 'it' : 'them'}`); });
    }
    if (failed) {
      if (['signin', 'noplan', 'missing'].includes(failed.problem)) askProgramAgain();
      const why = JUDGE_PROBLEM[failed.problem] ? JUDGE_PROBLEM[failed.problem](PROGRAMS[failed.by] || PROGRAMS.claude) : failed.detail || 'the judge gave no usable answer';
      await withChat(id, c => { note(c, `Could not check videos against the rules: ${why}`); });
    }
  } catch (err) {
    if (err.status !== 404) console.error('sorting:', err.message);
  } finally {
    sorting.delete(id);
    tell(id, 'sort', '');
    push(id, 'counts');   // nothing is being checked any more: what was waiting counts as it stands
    if (sortAgain.delete(id)) sortOut(id); else nudge(id);
  }
}

// ---------- talking to the director ----------

// What the director is told with every message: the app writes it fresh each time, so hand edits,
// undos, likes and failed reads since its last answer are all in front of it.
function stateFor(chat, index, catchUp) {
  const title = key => { const e = index[key]; return e ? `"${(e.title || key).replace(/\s+/g, ' ').slice(0, 90)}" by ${e.author || 'unknown'} (${SITE[e.platform]}${e.seconds ? `, ${e.seconds} s` : ''}${viewsOf(e) != null ? `, ${viewsOf(e).toLocaleString('en-US')} views` : ''})` : null; };
  const list = (chat.list || []).filter(it => index[it.key]);
  const at = list.findIndex(it => it.key === chat.current);
  const recent = (obj, n) => Object.entries(obj || {}).sort((a, b) => (a[1] < b[1] ? 1 : -1)).slice(0, n).map(([k]) => title(k)).filter(Boolean);
  const lastAnswer = [...(chat.messages || [])].reverse().find(m => m.role === 'director');
  const since = (chat.log || []).filter(l => !lastAnswer || l.at > lastAnswer.at).slice(-8).map(l => l.text.slice(0, 260));
  const lines = [
    `Today's date: ${day(Date.now())}`,
    `Chat name: ${chat.title}`,
    `Recipe now: ${JSON.stringify({ sources: chat.recipe.sources, maxSeconds: chat.recipe.limits.maxSeconds, minSeconds: chat.recipe.limits.minSeconds, minViews: chat.recipe.limits.minViews || null, maxAgeMonths: chat.recipe.limits.maxAgeMonths || null, order: chat.recipe.order || null, exclude: chat.recipe.exclude, rules: chat.recipe.rules || [] })}`,
    `The list: ${list.length} videos; ${Object.keys(chat.seen || {}).length} watched so far; ${list.length - 1 - at} left to watch`,
    ...(chat.recipe.sources.length ? ['Sources (how many of its videos are in the list; when it was last read):',
      ...chat.recipe.sources.map((s, i) => `  - ${sourceLabel(s)}: ${list.filter(it => it.src === i).length} in the list; ${sourceNote(s, index).text}`)] : []),
    `Now playing: ${(at >= 0 && title(chat.current)) || 'nothing yet'}${at >= 0 ? ` — ${list[at].why}` : ''}`,
  ];
  const { left } = candidates(chat, index);
  if ((chat.recipe.rules || []).length) {
    lines.push(`What the rules have done: ${chat.recipe.rules.map(r => `"${r.name}" ${r.strength === 'must' ? `has left out ${left.byRule[r.name] || 0}` : 'moves videos'}`).join(' · ')}${left.pending ? ` · ${left.pending} videos are still to be checked` : ''}`);
  }
  const next = list.slice(at + 1, at + 9).map((it, n) => `  ${n + 1}. ${title(it.key)}`);
  if (next.length) lines.push('Coming up next:', ...next);
  const liked = recent(chat.liked, 6), disliked = recent(chat.disliked, 6);
  if (liked.length) lines.push(`Liked (newest first): ${liked.join('; ')}`);
  if (disliked.length) lines.push(`Disliked (newest first): ${disliked.join('; ')}`);
  if (since.length) lines.push('What the app did since your last answer:', ...since.map(t => `  - ${t}`));
  if (busy.has(chat.id)) lines.push('Sources are being read right now; the counts above will grow.');
  if (sorting.has(chat.id)) lines.push('The judge is checking videos right now; some reasons above are not complete yet.');
  let earlier = '';
  if (catchUp) {
    // The earlier conversation could not be carried on, so what was said is given again.
    const said = (chat.messages || []).filter(m => m.role !== 'note').slice(-13, -1).map(m => `${m.role === 'you' ? 'Person' : 'You'}: ${m.text.slice(0, 500)}`);
    if (said.length) earlier = `<earlier_in_this_chat>\n${said.join('\n')}\n</earlier_in_this_chat>\n\n`;
  }
  return `<app_state>\n${lines.join('\n')}\n</app_state>\n\n${earlier}`;
}

// What the person is told when no answer came. `state` is what program.mjs said about who answers:
// when nobody can (`none`), signing in with ChatGPT is named first and Claude Code as the other way.
const BY_HAND = ' Your recipe can still be edited by hand in the Recipe tab.';
const PROBLEM = {
  signin: (p, s) => (s.none
    ? `There is nobody to answer yet. ${PROGRAMS.chatgpt.signin}${s.claude === 'signin' ? ', or sign in to Claude Code (in a terminal run "claude auth login")' : ', or install Claude Code and sign in to it'}, then send your message again.${BY_HAND}`
    : `${p.name} is not signed in. ${p.signin}, then send your message again.`),
  noplan: () => `Webwalk is signed in to ChatGPT but was not allowed to use your plan, so there is nobody to answer. ${PROGRAMS.chatgpt.signin} and allow it, then send your message again.${BY_HAND}`,
  missing: p => `The ${p.name} program ("${p.command}") was not found on this computer, so there is nobody to answer.${BY_HAND}`,
  timeout: () => 'No answer came back in time. Send your message again.',
  unclear: () => 'The answer could not be understood, so nothing was changed. Send your message again.',
  // OpenAI does not say whose limit it is (the plan's, or the one the person set for Webwalk) or when it ends.
  limit: () => 'ChatGPT says a usage limit is reached, so there was no answer. It may be your plan\'s limit or the one set for Webwalk; ChatGPT\'s settings, under Usage, show both.',
  notallowed: () => 'ChatGPT does not let this account use its plan in an app like Webwalk (the account, its workspace or the region decides that), so there was no answer.',
  later: () => 'OpenAI could not be reached, or is not answering for now. Send your message again in a moment.',
};
const problemText = (problem, state) => (PROBLEM[problem] || PROBLEM.unclear)(PROGRAMS[state.use], state);
// What only the person can put right. An automatic turn says it once; nobody is asked again meanwhile.
const THEIRS = ['signin', 'noplan', 'missing', 'limit', 'notallowed'];

// One message at a time per chat: the director answers them in the order they were sent.
const talking = new Map();
const waiting = new Map();   // chat id -> messages not answered yet
const thinking = { has: id => (waiting.get(id) || 0) > 0 };
// `auto` is true when the app itself is asking (the feed is running low, a source cannot be read), and
// 'look' when it shows the director what a search of the web found for a new feed (see `secondLook`).
function talk(id, text, auto = false) {
  waiting.set(id, (waiting.get(id) || 0) + 1);
  push(id, 'thinking', { on: true });
  const turn = (talking.get(id) || Promise.resolve()).then(() => answer(id, text, auto)).catch(err => console.error('director:', err.message));
  talking.set(id, turn);
  return turn;
}

async function answer(id, text, auto = false) {
  try {
    await bookReady();
    const chat = await readChat(id);
    const index = await loadIndex();
    const said = `${auto ? 'The app says (automatic; the person has written nothing):' : 'The person says:'}\n${text}`;
    // Who answers is settled once per message. A conversation that cannot be carried on (it was the
    // other one's, or ChatGPT is asked, where none is kept) starts afresh, and what was said before is
    // then given again.
    const asked = await program();
    let session = carriesOn(chat.session, asked.use) ? chat.session : newSession();
    let r = await ask(session, `${stateFor(chat, index, !session.started && (chat.messages || []).length > 1)}${said}`, asked.use, !auto && !chat.recipe.sources.length);
    if (!r.ok && r.problem === 'session') {
      // The earlier conversation is gone (its file was cleared away): start a new one and say again what was said.
      session = newSession();
      r = await ask(session, `${stateFor(chat, index, true)}${said}`, asked.use, !auto && !chat.recipe.sources.length);
    }
    if (!r.ok && ['signin', 'noplan', 'missing'].includes(r.problem)) askProgramAgain();
    let changed = false;
    await withChat(id, c => {
      // Each of the app's own turns counts, whether or not it worked, so they cannot go on and on.
      if (auto === true) c.helped = { count: ((c.helped || {}).count || 0) + 1, at: new Date().toISOString() };
      if (!r.ok) {
        const why = `${problemText(r.problem, asked)}${r.problem === 'unclear' && r.detail ? ` (${r.detail.trim().slice(0, 160)})` : ''}`;
        // The second look is something extra: when it gets no answer the feed stays as it was built.
        if (auto === 'look') { note(c, `The chat could not be shown what the web search found: ${why}`); return; }
        // Nobody is waiting for an automatic turn, so its failure goes in the change log; only what
        // the person has to put right themselves (signing in) is also said, and that once.
        if (!auto) say(c, 'note', why, r.problem === 'limit' ? { usage: true } : {});
        else {
          note(c, `The chat could not be asked for more videos: ${why}`);
          c.told = c.told || {};
          if (THEIRS.includes(r.problem) && Date.now() - time(c.told[`director/${r.problem}`]) > FRESH_HOURS * HOUR) {
            c.told[`director/${r.problem}`] = new Date().toISOString();
            c.helped = { count: MAX_HELP, told: true, at: c.helped.at };   // no point asking again until the person has been back
            say(c, 'note', `The chat could not be asked for more videos. ${problemText(r.problem, asked).replace(', then send your message again.', '.').replace(BY_HAND, '')}`, { problem: r.problem, ...(r.problem === 'limit' ? { usage: true } : {}) });
          }
        }
        return;
      }
      c.session = r.session;
      const a = r.answer;
      if (!auto && a.title && typeof a.title === 'string' && a.title.trim()) c.title = a.title.trim().slice(0, 80);
      let change = null;
      if (a.recipe && typeof a.recipe === 'object') {
        change = applyRecipe(c, { sources: a.recipe.sources, limits: { maxSeconds: a.recipe.maxSeconds, minSeconds: a.recipe.minSeconds, minViews: a.recipe.minViews, maxAgeMonths: a.recipe.maxAgeMonths }, order: a.recipe.order, exclude: a.recipe.exclude, rules: a.recipe.rules }, 'director', !!auto);
      }
      changed = !!change;
      // A second look that changes nothing has nothing to tell the person, who did not ask for it.
      if (auto === 'look' && !change) { note(c, 'The chat looked at what the web search found and left the recipe as it is'); return; }
      const offers = auto ? [] : cleanOffers(a.offers);
      say(c, 'director', a.reply.trim() || '(no words)', { ms: r.ms, model: r.model, ...(auto ? { auto: true } : {}), ...(change ? { change: change.id, summary: change.summary } : {}), ...(offers.length ? { offers } : {}) });
    });
    if (changed) refresh(id, false).catch(() => {}); else nudge(id);
    // The director asked for accounts to be looked up. Only on the person's own turns, never the app's.
    // (When the feed had no sources before this answer, the search is the director's own idea for a new
    // feed and not something the person asked for, so its report is kept short.)
    const wants = r.ok && !auto && r.answer.scout && typeof r.answer.scout === 'object' ? r.answer.scout : null;
    if (wants && wants.platform === 'youtube') researchFor(id, wants.topic, wants.topic, false).catch(err => console.error('research:', err.message));
    else if (wants) scoutFor(id, wants, !chat.recipe.sources.length).catch(err => console.error('scout:', err.message));
    // A new feed is also researched, once and unasked, from the person's own words (see "researching a wish").
    if (r.ok && !auto && changed && !chat.recipe.sources.length && !(wants && wants.platform === 'youtube')) {
      researchFor(id, text, (await readChat(id)).title, true).catch(err => console.error('research:', err.message));
    }
  } finally {
    waiting.set(id, Math.max(0, (waiting.get(id) || 1) - 1));
    push(id, 'thinking', { on: thinking.has(id) });
    push(id, 'message');
  }
}

// ---------- a second look ----------
//
// The director writes a new feed's recipe from the person's sentence alone. A moment later the app
// knows more: the particular videos a search of the web named for that wish, what YouTube calls them,
// who made them, and what the recipe's own rules made of them. So the director is shown that, once
// per chat, and may change the recipe in its light (director.mjs, AUTOMATIC TURNS). It is one more
// question on the person's plan, asked only for a new feed that the search found videos for, and not
// when the person has switched off changes the chat makes by itself. The titles and makers are the
// platform's text, cut and given as data, as they are in the state.
async function secondLook(id, topic, videos, handles, sources) {
  tell(id, 'research', '');
  // What the recipe brought and what the rules did is half of what there is to see, so this waits
  // until the first reading and checking are over, and goes ahead without them after two minutes.
  for (let i = 0; i < 240 && (busy.has(id) || sorting.has(id)); i++) await new Promise(r => setTimeout(r, 500));
  const chat = await readChat(id);
  if (chat.auto === false || chat.looked) return;
  const index = await loadIndex(), taste = tasteOf(chat, index);
  const lines = videos.filter(k => index[k] && index[k].title).map(k => {
    const e = index[k], v = verdict(chat, taste, k);
    const fate = v.fails ? `left out by the rule "${v.fails.name}"` : v.pending.length ? 'not checked against the rules yet' : v.unsure.length ? `kept, though the judge could not tell for the rule "${v.unsure[0]}"` : (chat.recipe.rules || []).length ? 'kept by the rules' : '';
    return `  - "${e.title.replace(/["\s]+/g, ' ').trim().slice(0, 90)}" by ${(e.author || 'unknown').replace(/\s+/g, ' ').slice(0, 60)}${handles.get(k) ? ` (${handles.get(k)})` : ''}${fate ? `: ${fate}` : ''}`;
  });
  if (!lines.length) return;
  await withChat(id, c => { c.looked = new Date().toISOString(); note(c, 'Showing the chat what the web search found, for one more look at the recipe'); });
  talk(id, [`The app's search of the web about ${topic} named these videos for what the person asked. YouTube knows each of them, and they are in the feed under the youtube / web source:`, ...lines,
    ...(sources.length ? [`It also added ${sources.map(sourceLabel).join(' and ')}, after reading ${sources.length === 1 ? 'it' : 'them'}.`] : []),
    'This is the one look at them you get.'].join('\n'), 'look');
}

// ---------- finding accounts by topic ----------
//
// The scout (scout.mjs) searches the web and names accounts. Nothing it names is trusted: each one is
// read here, the way any source is read, and only those that exist, have a few videos and have posted
// within about a year are added. At most five are read per request (three on TikTok, which is quick to
// turn a busy reader away), at most three are added, and one request runs at a time per chat.
const scouting = new Set();
const MAX_CHECKED = { facebook: 5, tiktok: 3 };
async function scoutFor(id, want, unasked = false) {
  const kind = SCOUT[want.platform];
  const topic = String(want.topic || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!kind || !topic || scouting.has(id)) return;
  scouting.add(id);
  const site = SITE[want.platform];
  const report = async (text, more = {}) => { await withChat(id, c => { say(c, 'director', text, { scout: true, ...more }); }); push(id, 'message'); };
  try {
    await bookReady();
    if (pausedUntil(want.platform) > Date.now()) {
      if (unasked) return;   // nobody asked, so there is nothing to explain
      await report(`${site} is being left alone for now, so I could not look for ${kind.many} there. Ask me again later.`);
      return;
    }
    tell(id, 'scout', `Searching the web for ${kind.many} about ${topic}…`);
    const found = await scout(want.platform, topic);
    if (!found.ok) {
      const why = problemText(found.problem, await program());
      if (unasked) { await withChat(id, c => { note(c, `Could not search the web for ${kind.many}: ${why}`); }); return; }
      await report(`I could not search the web for ${kind.many}: ${why}`);
      return;
    }
    const sourceOf = handle => ({ platform: want.platform, how: kind.how, query: handle });
    const have = (await readChat(id)).recipe.sources;
    const fresh = found.handles.filter(h => !have.some(s => sameSource(s, sourceOf(h)))).slice(0, MAX_CHECKED[want.platform]);
    if (!fresh.length) {
      if (unasked) return;
      await report(found.handles.length ? `I searched the web for ${kind.many} about ${topic}, but everything it turned up is already in this feed.` : `I searched the web for ${kind.many} about ${topic} and found none I could name with confidence.`);
      return;
    }
    const good = [], left = [];
    let stopped = '';
    for (const handle of fresh) {
      const src = sourceOf(handle);
      // What is already known about an account is not asked of the platform again: one that could not
      // be read a while ago is still left out, and one read lately is judged by what that read brought.
      const known = recordOf(src);
      if (known.problem && time(known.until) > Date.now()) { left.push(`${handle} (${problemOf(src, known.problem.kind).short})`); continue; }
      if (!lastRead(src, await loadIndex()) || due(src, await loadIndex(), false)) {
        tell(id, 'scout', `Checking ${sourceLabel(src)}…`);
        const result = await readSource(src);
        if (!result.ok) {
          const problem = problemOf(src, result.kind, result.message);
          if (problem.wide) { stopped = problem.short; break; }   // the platform is refusing: no point trying the rest
          left.push(`${handle} (${problem.short})`);
          continue;
        }
      }
      const entries = Object.values(await loadIndex()).filter(e => foundBy(e, src));
      const newest = Math.max(0, ...entries.map(e => Date.parse(e.published || '') || 0));
      if (entries.length < 3) left.push(`${handle} (only ${entries.length} video${entries.length === 1 ? '' : 's'})`);
      else if (newest && Date.now() - newest > 400 * 24 * HOUR) left.push(`${handle} (nothing posted since ${new Date(newest).getFullYear()})`);
      else good.push(src);
      if (good.length >= 3) break;
    }
    let change = null;
    await withChat(id, async c => {
      const adding = good.filter(src => !c.recipe.sources.some(s => sameSource(s, src)));
      if (adding.length) change = applyRecipe(c, { ...c.recipe, sources: [...c.recipe.sources, ...adding] }, 'director');
      const names = adding.map(s => s.query);
      const text = [
        names.length ? `I searched the web for ${kind.many} about ${topic} and added ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}: ${names.length === 1 ? 'it exists and has' : 'they exist and have'} recent videos.`
          : unasked ? `I also looked for ${kind.many} about ${topic}, but found none active enough to add.`
            : `I searched the web for ${kind.many} about ${topic}, but none of what it turned up was worth adding.`,
        left.length && !unasked ? `Left out: ${left.join('; ')}.` : '',
        stopped && !unasked ? `I stopped checking because ${stopped}.` : '',
      ].filter(Boolean).join(' ');
      // What was left out, and why, is always in the change log, also when it is not said in the chat.
      if (left.length || stopped) note(c, `Web search for ${kind.many} about ${topic}: ${[left.length ? `left out ${left.join('; ')}` : '', stopped ? `stopped because ${stopped}` : ''].filter(Boolean).join('; ')}`);
      say(c, 'director', text, { scout: true, ms: found.ms, ...(change ? { change: change.id, summary: change.summary } : {}) });
      if (change) rebuild(c, await loadIndex(), `Added ${names.join(', ')} from a web search`);
    });
    push(id, 'list');
    push(id, 'message');
    if (change) sortOut(id);
  } catch (err) {
    if (err.status !== 404) throw err;   // the chat was deleted meanwhile
  } finally {
    scouting.delete(id);
    tell(id, 'scout', '');
    nudge(id);
  }
}

// ---------- researching a wish ----------
//
// A search of YouTube finds videos by their titles. What it does not find is what somebody who knows
// the subject would name: the one video that is exactly what was asked for, a series somebody put
// together, a channel that is about this and little else. So the scout is also asked to research the
// wish on the web (scout.mjs, `research`): once for every new feed, from the person's own words, and
// again when the director asks. That needs a web search that shows videos, which today is OpenAI's.
//
// Nothing it names is trusted. Only numbers and handles of a plain shape come out of the scout. Each
// video is then asked of YouTube's public lookup, and joins the feed only when YouTube knows it: under
// a source of its own kind ("web"), so that the person sees it in the recipe and can remove it, and
// with every rule of the recipe put to it like any other video. Each playlist and channel is read
// the way any source is read, and added only when it exists and has a few videos.
const researching = new Set();
async function researchFor(id, wish, topic, unasked = false) {
  const tidy = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  wish = tidy(wish, 300); topic = tidy(topic, 60) || tidy(wish, 60);
  if (!wish || researching.has(id)) return;
  researching.add(id);
  const report = async (text, more = {}) => { await withChat(id, c => { say(c, 'director', text, { scout: true, ...more }); }); push(id, 'message'); };
  const quiet = async text => { await withChat(id, c => { note(c, text); }); };
  try {
    await bookReady();
    // The measuring can switch the search off, to see what it and all that follows from it are worth.
    if (process.env.UMANGO_RESEARCH === 'off') return;
    if ((await program()).use !== 'chatgpt') {
      if (!unasked) await report('Looking up particular videos, playlists and channels on the web works only when Webwalk runs on ChatGPT, whose web search shows them. The search Claude Code has shows articles.');
      return;
    }
    tell(id, 'research', `Searching the web for particular videos, playlists and channels about ${topic}…`);
    const found = await research(wish);
    if (!found.ok) {
      const why = problemText(found.problem, await program());
      if (unasked) await quiet(`Could not search the web for particular videos: ${why}`); else await report(`I could not search the web for particular videos: ${why}`);
      return;
    }
    // ----- the videos: asked of YouTube's lookup, one plain request each -----
    const web = { platform: 'youtube', how: 'web', query: topic };
    const known = await loadIndex();
    const named = found.videos.map(v => `youtube:${v}`);
    const real = new Map(), handles = new Map();
    for (const k of named) if (known[k] && known[k].title && known[k].playable !== false) real.set(k, null);
    const ask = LOOKUP ? named.filter(k => !real.has(k) && !(known[k] && known[k].playable === false)) : [];
    for (let i = 0; i < ask.length; i += 4) {
      await Promise.all(ask.slice(i, i + 4).map(async k => {
        try {
          const res = await fetch(`${LOOKUP}?${new URLSearchParams({ url: `https://www.youtube.com/watch?v=${k.slice(8)}`, format: 'json' })}`, { signal: AbortSignal.timeout(6000), redirect: 'error' });
          if (!res.ok) return;
          const said = JSON.parse((await res.text()).slice(0, 20000));
          if (!tidy(said.title, 200)) return;
          real.set(k, { title: tidy(said.title, 200), author: tidy(said.author_name, 100) });
          // The lookup also gives the address of the maker's channel. Only a handle of a plain shape is
          // taken from it, for the director's second look.
          const handle = /^https:\/\/www\.youtube\.com\/(@[A-Za-z0-9._-]{3,30})$/.exec(String(said.author_url || ''));
          if (handle) handles.set(k, handle[1]);
        } catch { /* no answer: it is left out */ }
      }));
    }
    const videos = named.filter(k => real.has(k));
    if (videos.length) {
      // Written between two reads, never during one: the readers write the same file.
      const job = reading.then(async () => {
        const index = await loadIndex(), now = new Date().toISOString();
        for (const k of videos) {
          const how = { how: 'web', query: topic, at: now };
          if (index[k]) index[k] = { ...index[k], ...(index[k].title ? {} : real.get(k) || {}), foundBy: [...(index[k].foundBy || []).filter(f => !(f.how === 'web' && norm(f.query) === norm(topic))), how].slice(-10) };
          else index[k] = { key: k, platform: 'youtube', id: k.slice(8), kind: 'video', url: `https://www.youtube.com/watch?v=${k.slice(8)}`, ...real.get(k), authorId: '', seconds: null, live: false, views: '', published: '', thumbnail: `https://i.ytimg.com/vi/${k.slice(8)}/hqdefault.jpg`, foundBy: [how], playable: null };
        }
        await writeJson(indexFile, index);
      });
      reading = job.catch(() => {});
      await job;
    }
    // ----- the playlists and the channels: read, the way any source is read -----
    const have = (await readChat(id)).recipe.sources;
    const good = [], left = [];
    let stopped = '';
    // A channel is read as a search inside it for the feed's subject, and so brings what that maker has
    // on the subject. Read plainly it would bring the maker's newest videos, whatever they are about:
    // in the one real feed looked at, 9 of the 30 such videos passed the feed's limits and rules. Only
    // when the search inside finds fewer than three is the channel read plainly, since the web search
    // named it as a channel that is about this.
    const within = c => ({ platform: 'youtube', how: 'channel', query: `${c} ${topic.replace(/["“”]/g, '')}`.trim() });
    const wanted = [...found.playlists.map(p => [{ platform: 'youtube', how: 'playlist', query: p }]), ...found.channels.map(c => [within(c), { platform: 'youtube', how: 'channel', query: c }])];
    const sameChannel = (s, src) => s.how === 'channel' && src.how === 'channel' && norm(s.query.split(' ')[0]) === norm(src.query.split(' ')[0]);
    for (const ways of wanted.filter(([src]) => !have.some(s => sameSource(s, src) || sameChannel(s, src)))) {
      for (const [n, src] of ways.entries()) {
        if (stopped || pausedUntil('youtube') > Date.now()) break;
        const was = recordOf(src);
        if (was.problem && time(was.until) > Date.now()) { left.push(`${sourceLabel(src)} (${problemOf(src, was.problem.kind).short})`); break; }
        if (!lastRead(src, await loadIndex())) {
          tell(id, 'research', `Checking ${sourceLabel(src)}…`);
          const result = await readSource(src);
          if (!result.ok) {
            const problem = problemOf(src, result.kind, result.message);
            // A search inside a channel that finds nothing says little about the channel: it is then read plainly.
            if (result.kind === 'empty' && n < ways.length - 1) continue;
            if (problem.wide) stopped = problem.short; else left.push(`${sourceLabel(src)} (${problem.short})`);
            break;
          }
        }
        const count = Object.values(await loadIndex()).filter(e => foundBy(e, src)).length;
        if (count >= 3) { good.push(src); break; }
        if (n === ways.length - 1) left.push(`${sourceLabel(src)} (only ${count} video${count === 1 ? '' : 's'})`);
      }
    }
    let change = null;
    await withChat(id, async c => {
      const adding = [...(videos.length ? [web] : []), ...good].filter(src => !c.recipe.sources.some(s => sameSource(s, src)));
      if (adding.length) change = applyRecipe(c, { ...c.recipe, sources: [...c.recipe.sources, ...adding] }, 'director', false, true);
      const some = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
      const parts = [videos.length ? some(videos.length, 'particular video') : '', ...good.map(sourceLabel).map(l => l.replace(/^YouTube /, 'the '))].filter(Boolean);
      const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
      if (left.length || stopped) note(c, `Web search about ${topic}: ${[left.length ? `left out ${left.join('; ')}` : '', stopped ? `stopped because ${stopped}` : ''].filter(Boolean).join('; ')}`);
      if (!parts.length) {
        if (unasked) note(c, `A web search about ${topic} named nothing that could be added`);
        else say(c, 'director', `I searched the web about ${topic}, but it named nothing I could add: no video, playlist or channel that exists and is not already here.`, { scout: true, ms: found.ms });
        return;
      }
      say(c, 'director', `I ${unasked ? 'also ' : ''}searched the web about ${topic} and added ${list}. ${videos.length ? 'The videos are checked against your rules like the rest.' : ''}`.trim(), { scout: true, ms: found.ms, ...(change ? { change: change.id, summary: change.summary } : {}) });
      if (change) rebuild(c, await loadIndex(), 'Added what a web search named');
    });
    push(id, 'list');
    push(id, 'message');
    if (change) sortOut(id);
    if (unasked && videos.length) await secondLook(id, topic, videos, handles, good);
  } catch (err) {
    if (err.status !== 404) throw err;   // the chat was deleted meanwhile
  } finally {
    researching.delete(id);
    tell(id, 'research', '');
    nudge(id);
  }
}

// ---------- live updates to the browser ----------

const listeners = new Map();   // chat id -> open connections
function push(id, type, data = {}) {
  for (const res of listeners.get(id) || []) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}
// The status line: what is being read and what is being checked, either or both.
const doing = new Map();
function tell(id, part, text) {
  const now = { ...(doing.get(id) || {}), [part]: text };
  doing.set(id, now);
  push(id, 'status', { text: [now.scout, now.research, now.read, now.sort].filter(Boolean).join(' · ') });
}
const statusOf = id => { const now = doing.get(id) || {}; return [now.scout, now.research, now.read, now.sort].filter(Boolean).join(' · '); };

// ---------- requests ----------

const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
async function bodyOf(req) {
  let text = '';
  for await (const chunk of req) { text += chunk; if (text.length > 200000) throw Object.assign(new Error('too large'), { status: 413 }); }
  try { return text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('not JSON'), { status: 400 }); }
}
// `openedAt` is when the person last opened the chat or wrote in it. The chat list is ordered by it
// (pinned chats first), and not by `updatedAt`, which changes every time a feed refreshes itself: the
// list should only reshuffle when the person does something.
const openedAt = c => c.openedAt || c.createdAt || c.updatedAt || '';
// The videos that are in the list but have not been checked against the rules yet, while that is going
// on. They are not counted as the feed's videos until they are checked: a count that only grows says
// more than one that rises with every source read and falls again with every round of the judge. (If
// the judge cannot be asked at all, nothing is being checked, and they count like any other.)
const checkingIn = c => new Set(busy.has(c.id) || sorting.has(c.id) ? (c.list || []).filter(it => it.p && it.key !== c.current && !(c.seen || {})[it.key]).map(it => it.key) : []);
const summary = c => { const checking = checkingIn(c).size; return { id: c.id, title: c.title, updatedAt: c.updatedAt, openedAt: openedAt(c), pinned: !!c.pinned, videos: (c.list || []).length - checking, checking, sources: c.recipe.sources.length }; };
const byUse = (a, b) => (!!b.pinned - !!a.pinned) || (openedAt(a) < openedAt(b) ? 1 : -1);
const view = async c => {
  const last = (c.changes || []).at(-1) || null;
  await bookReady();
  const index = await loadIndex();
  return { ...summary(c), recipe: cleanRecipe(c.recipe), auto: c.auto !== false, ahead: aheadOf(c),
    sourceNotes: cleanRecipe(c.recipe).sources.map(s => ({ key: sourceKey(s), ...sourceNote(s, index), ...(recordOf(s).name ? { name: recordOf(s).name } : {}) })), log: (c.log || []).slice(-40), busy: busy.has(c.id) || sorting.has(c.id), status: statusOf(c.id), thinking: thinking.has(c.id),
    messages: (c.messages || []).slice(-120), undo: last ? { id: last.id, summary: last.summary, by: last.by } : null,
    liked: Object.keys(c.liked || {}).length, disliked: Object.keys(c.disliked || {}).length, seen: Object.keys(c.seen || {}).length };
};

// ---------- is the AI there? ----------
//
// The chat and the sorting both run on an AI the person pays for themselves: their ChatGPT plan, once
// they have signed in with ChatGPT, or Claude Code installed on this computer (program.mjs chooses;
// asking costs nothing and sends no message). What leaves this function is who answers, what is in the
// way when nobody does, and what the window needs for signing in with ChatGPT: whether a sign-in is
// waiting for the person in their browser, how the last one ended, and whether they have been told
// that their plan is in use. The address the ChatGPT account goes by, and the address to sign in at,
// are given only to this computer.
const local = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// Agreeing to the terms. The app window asks for it once, before anything is read from a platform or
// played, and again only when the terms have changed in a way that matters: TERMS_OF is the day of the
// terms that have to be agreed to, and is raised then. What is kept is that day and when the person
// agreed, in `agreed.json` in the data folder; nothing of it is sent anywhere.
const TERMS_OF = '2026-12-30';
const agreedFile = join(dataDir, 'agreed.json');
async function termsState() {
  const kept = await readJson(agreedFile, null);
  return { of: TERMS_OF, agreed: !!kept && typeof kept.terms === 'string' && kept.terms >= TERMS_OF };
}
async function modelState(fresh, here) {
  const s = await program(fresh);
  const g = s.use === 'chatgpt' ? s : await chatgptState();
  const going = signinState();
  return { ok: s.ok, problem: s.problem, program: s.use, name: PROGRAMS[s.use].name, none: !!s.none, settled: WANTED,
    claude: { problem: s.use === 'claude' ? s.problem : s.claude || null, signin: PROGRAMS.claude.signin, get: PROGRAMS.claude.get },
    chatgpt: { signedIn: g.ok || g.problem === 'noplan', plan: !!g.ok, welcome: !!(s.use === 'chatgpt' && s.ok && g.welcome), pending: going.pending, last: going.last ? { ok: !!going.last.ok, problem: going.last.problem || null } : null,
      ...(here ? { email: g.email || '', url: going.url } : {}), usage: USAGE } };
}

// ---------- sharing a feed ----------
//
// What is shared is the recipe and the chat's name, nothing else: not the conversation, not what was
// watched, liked or disliked. It travels as one line of text, "webwalk-" followed by the recipe packed
// into letters and digits, so it survives being pasted into a message or carried in a link. No server
// of ours is involved.
//
// A code that comes in is somebody else's text. It goes through cleanRecipe like any recipe (only the
// source kinds this app knows, lengths capped), it can hold at most 20 sources and 8 rules, and the
// app shows the person what is in it before anything is added.
const SHARE = /webwalk-([A-Za-z0-9_-]{8,16000})/;
// The recipe as it is shared: without what a search of the web named for this copy, which another
// copy has no way of reading (the videos themselves go along in a link, among its first hundred).
const sharedRecipe = c => { const r = cleanRecipe(c.recipe); return { ...r, sources: r.sources.filter(s => s.how !== 'web') }; };
const shareCode = c => `webwalk-${Buffer.from(JSON.stringify({ v: 1, t: c.title, r: sharedRecipe(c) })).toString('base64url')}`;

// A link to watch: the address of the public copy of the swipe page, then "#" and the same code with
// one thing added, the first videos of the list as it stands (their numbers only). Whoever opens the
// link watches those in a browser with nothing installed; what follows "#" never leaves their browser,
// so still no server of ours is involved. Pasted into the app, or opened in it, the link gives the
// recipe like a code does, and its videos too: they stand at the head of the new chat's list, in the
// order they came in, and what the recipe finds follows them. Whoever shares a link says "start with
// these"; until 2026-12-30 the app dropped them, and the same link began with one video on the public
// page and another in the app. A link can also be written by hand or by an AI, with videos and no recipe.
// Facebook videos are left out of a link: they only play inside the app.
// The public copy is at https://webwalk.ai/ (until 2026-12-31 at https://webwalkai.github.io/, which
// now sends a browser on to it, so the links made before still play). It is its own small repo,
// github.com/WebwalkAI/webwalkai.github.io, filled by tools/publish-page.mjs. The setting UMANGO_SHARE_PAGE names another address (the checks use one that
// does not exist); if what it names is no https address, sharing gives a bare code.
const SHARE_PAGE = (process.env.UMANGO_SHARE_PAGE || 'https://webwalk.ai/').replace(/#.*$/, '');
// How many videos a link holds: an evening's worth for somebody with nothing installed, and a link
// that chat apps still take whole (each video adds some 23 letters to it).
const SNAPSHOT = 100;
function shareLink(c, index) {
  if (!/^https:\/\/[^\s#]+$/.test(SHARE_PAGE)) return null;
  const mains = feedOf(c, index).rows.map(r => r.main);
  const held = { v: 1, t: c.title, r: sharedRecipe(c), s: mains.filter(id => !id.startsWith('fb:')).slice(0, SNAPSHOT) };
  return `${SHARE_PAGE}#webwalk-${Buffer.from(JSON.stringify(held)).toString('base64url')}`;
}
// The videos a link names, as somebody else's text: only what has the form of a YouTube or a TikTok
// video number is taken, each once, a hundred at most. They are given back as the index names them.
const PICK = { tiktok: /^\d{15,22}$/, youtube: /^[\w-]{11}$/ };
function picksOf(list) {
  const out = [];
  for (const id of Array.isArray(list) ? list.slice(0, 400) : []) {
    const key = typeof id !== 'string' ? '' : PICK.tiktok.test(id) ? `tiktok:${id}` : PICK.youtube.test(id) ? `youtube:${id}` : '';
    if (key && !out.includes(key)) out.push(key);
    if (out.length >= SNAPSHOT) break;
  }
  return out;
}
function openShared(text) {
  // In a link the code is what follows "#"; the address before it may itself contain "webwalk-".
  const m = SHARE.exec(text.includes('#') ? text.slice(text.lastIndexOf('#')) : text) || SHARE.exec(text);
  if (!m) return null;
  try {
    const held = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
    const picks = held ? picksOf(held.s) : [];
    if (!held || held.v !== 1 || (typeof held.r !== 'object' && !picks.length)) return null;
    const recipe = cleanRecipe(held.r && typeof held.r === 'object' ? held.r : {});
    recipe.sources = recipe.sources.slice(0, 20);
    return { title: String(held.t || 'Shared feed').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Shared feed', recipe, picks: picks.map(k => k.slice(k.indexOf(':') + 1)) };
  } catch { return null; }
}

// A video a link brought is one this copy may never have read: the index gets an entry for it that
// holds its number and nothing else. Its name and its maker are then asked of YouTube's public lookup
// for embedded videos, one plain request per video, a hundred at most and five at a time, only when a
// link is added. (The
// setting UMANGO_YOUTUBE_LOOKUP names another address for it, or "off"; the checks use a stand-in.)
// A number that names no video is marked as one that cannot be played, since a link written by hand or
// by an AI can hold numbers that were made up. TikTok is not asked: its videos keep an empty name.
const LOOKUP = process.env.UMANGO_YOUTUBE_LOOKUP === 'off' ? '' : (process.env.UMANGO_YOUTUBE_LOOKUP || 'https://www.youtube.com/oembed');
async function holdPicks(keys) {
  const index = await loadIndex();
  const missing = keys.filter(k => !index[k]);
  if (!missing.length) return;
  const now = new Date().toISOString();
  for (const k of missing) {
    const platform = k.slice(0, k.indexOf(':')), id = k.slice(k.indexOf(':') + 1);
    index[k] = { key: k, platform, id, kind: platform === 'tiktok' ? 'short' : 'video', url: '', title: '', author: '', authorId: '', seconds: null, live: false, views: '', published: '', thumbnail: '', foundBy: [], picked: now };
  }
  await writeJson(indexFile, index);
}
async function lookUp(id, keys) {
  if (!LOOKUP) return;
  const before = await loadIndex();
  const todo = keys.filter(k => k.startsWith('youtube:') && before[k] && !before[k].title && before[k].playable !== false);
  const found = new Map();
  const plain = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  for (let i = 0; i < todo.length; i += 5) {
    await Promise.all(todo.slice(i, i + 5).map(async k => {
      try {
        const res = await fetch(`${LOOKUP}?${new URLSearchParams({ url: `https://www.youtube.com/watch?v=${k.slice(8)}`, format: 'json' })}`, { signal: AbortSignal.timeout(6000), redirect: 'error' });
        if (!res.ok) { found.set(k, { status: res.status }); return; }
        const said = JSON.parse((await res.text()).slice(0, 20000));
        found.set(k, { title: plain(said.title, 200), author: plain(said.author_name, 100) });
      } catch { /* no answer: the video keeps its empty name, and the player says if it will not play */ }
    }));
  }
  if (!found.size) return;
  // "No such video" is believed as it is. "Not allowed" is believed only when YouTube answered for
  // another video in the same pass, so that being turned away altogether takes no video off a list.
  const answered = [...found.values()].some(f => f.title !== undefined);
  const index = await loadIndex();
  let gone = 0;
  for (const [k, f] of found) {
    if (!index[k]) continue;
    if (f.title !== undefined) { if (!index[k].title) index[k].title = f.title; if (!index[k].author) index[k].author = f.author; }
    else if (f.status === 404 || f.status === 400 || (answered && [401, 403].includes(f.status))) { index[k].playable = false; gone++; }
  }
  await writeJson(indexFile, index);
  try {
    if (gone) await withChat(id, c => { rebuild(c, index, `${gone} of the videos the link named ${gone === 1 ? 'does' : 'do'} not exist or cannot be played here`); });
    push(id, 'list');
  } catch (err) { if (err.status !== 404) throw err; }
}

// Returns true when the request was one of ours.
export async function api(req, res, url) {
  if (!url.pathname.startsWith('/api/')) return false;
  const parts = url.pathname.split('/').filter(Boolean).slice(1);   // after "api"
  try {
    await mkdir(chatDir, { recursive: true });
    await labelsReady();
    await bookReady();
    if (parts[0] === 'window' && req.method === 'POST') {
      // Opens an ordinary window of the reading browser on a platform, for the person to sign in or
      // answer a check there themselves. Nothing in the app touches that window. Only from this computer.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(res, 403, { error: 'only from this computer' }), true;
      const platform = String((await bodyOf(req)).platform || '');
      if (!SITE[platform]) return send(res, 400, { error: 'unknown platform' }), true;
      if (shell) shell.window(platform);
      else spawn(process.execPath, [join(spikeDir, `${platform}-search.mjs`), '--signin'], { cwd: spikeDir, stdio: 'ignore' });
      // The platform is tried again a few minutes from now, when the window has probably been closed.
      const soonAfter = new Date(Date.now() + 3 * 60e3).toISOString();
      if (book.paused[platform]) book.paused[platform] = soonAfter;
      for (const [key, rec] of Object.entries(book.sources)) if (key.startsWith(`${platform}/`) && rec.problem && ['check', 'consent', 'blocked'].includes(rec.problem.kind)) rec.until = soonAfter;
      await saveBook();
      return send(res, 200, { ok: true }), true;
    }
    if (parts[0] === 'tracks' && (req.method === 'GET' || req.method === 'POST')) {
      // The sound tracks of the YouTube video playing in the app window (GET), or a switch to one of
      // them (POST). Only the app's own shell can do this (shell/main.mjs says how and why); anywhere
      // else there is nothing to ask, and the feed hides its sound-track button.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(res, 403, { error: 'only from this computer' }), true;
      if (!shell || !shell.tracks) return send(res, 404, { error: 'not in this app' }), true;
      const asked = req.method === 'POST' ? await bodyOf(req) : { vid: url.searchParams.get('vid') };
      const vid = String(asked.vid || ''), key = String(asked.key || '');
      if (!/^[\w-]{11}$/.test(vid) || (req.method === 'POST' && !/^[A-Za-z0-9-]{0,24}\|[a-z]{1,16}$/.test(key))) return send(res, 400, { error: 'not a video or a track' }), true;
      return send(res, 200, (await shell.tracks(vid, req.method === 'POST' ? key : null)) || { tracks: [], now: '', none: true }), true;
    }
    if (parts[0] === 'quality' && (req.method === 'GET' || req.method === 'POST')) {
      // Whether a picture quality can be asked for here (GET), and asking the player of the YouTube
      // video playing in the app window for one (POST). As with the sound tracks, only the app's own
      // shell can do it; anywhere else the feed shows the quality and offers no choice.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(res, 403, { error: 'only from this computer' }), true;
      if (!shell || !shell.quality) return send(res, 404, { error: 'not in this app' }), true;
      if (req.method === 'GET') return send(res, 200, { ok: true }), true;
      const asked = await bodyOf(req);
      const vid = String(asked.vid || ''), want = String(asked.want || '');
      if (!/^[\w-]{11}$/.test(vid) || !QUALITIES.includes(want)) return send(res, 400, { error: 'not a video or a quality' }), true;
      // "exactly" is for a choice just made: that quality and no other, at once (the shell says what it costs).
      return send(res, 200, (await shell.quality(vid, want, asked.exactly === true && want !== 'auto')) || { none: true }), true;
    }
    if (parts[0] === 'update' && (req.method === 'GET' || req.method === 'POST')) {
      // Whether a newer version of the app is downloaded and ready (GET), and restarting into it
      // (POST). Only the app's own shell knows of versions; anywhere else there is nothing to say.
      // Restarting is asked for by the app's own page only: a page of some other site, open in a
      // browser on this computer, says where it is from and is turned down.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(res, 403, { error: 'only from this computer' }), true;
      if (!shell || !shell.update) return send(res, 404, { error: 'not in this app' }), true;
      const ready = String(shell.update() || '');
      if (req.method === 'GET') return send(res, 200, { ready }), true;
      const from = String(req.headers.origin || '');
      if (from && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(from)) return send(res, 403, { error: 'only from the app itself' }), true;
      if (!ready) return send(res, 409, { error: 'no newer version is ready' }), true;
      return send(res, 200, { ok: shell.restart() === true }), true;
    }
    if (parts[0] === 'watch' && req.method === 'POST') {
      // Opens a video on its own platform, in a window of the app (the same browser the readers use, so a
      // sign-in the person did there counts). The page says which video, by its number; the address is
      // made here from the index and never taken from the page. Only the app's own shell has such a window.
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(res, 403, { error: 'only from this computer' }), true;
      if (!shell || !shell.watch) return send(res, 404, { error: 'not in this app' }), true;
      const asked = await bodyOf(req);
      const e = (await loadIndex())[keyOf(String(asked.id || ''))];
      let link = e ? linkOf(e) : '';
      if (!link) return send(res, 400, { error: 'not a video in the index' }), true;
      const from = Math.floor(Number(asked.t) || 0);
      if (e.platform === 'youtube' && from > 0 && from < 86400) link += `${link.includes('?') ? '&' : '?'}t=${from}s`;   // carry on where it was
      shell.watch(link);
      return send(res, 200, { ok: true }), true;
    }
    if (parts[0] === 'model' && req.method === 'GET') return send(res, 200, await modelState(url.searchParams.get('fresh') === '1', local(req))), true;
    if (parts[0] === 'terms' && req.method === 'GET') return send(res, 200, await termsState()), true;
    if (parts[0] === 'terms' && parts[1] === 'agree' && req.method === 'POST') {
      // Only the person at this computer agrees, and only from the app's own page.
      if (!local(req)) return send(res, 403, { error: 'only from this computer' }), true;
      const from = String(req.headers.origin || '');
      if (from && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(from)) return send(res, 403, { error: 'only from the app itself' }), true;
      await writeJson(agreedFile, { terms: TERMS_OF, when: new Date().toISOString() });
      return send(res, 200, await termsState()), true;
    }
    if (parts[0] === 'chatgpt' && req.method === 'POST') {
      // Signing in with ChatGPT and out again. "signin" opens the listener the person's browser comes
      // back to and answers with the address to open; opening it, and signing in there, is the
      // person's own step. Only from this computer, and only from the app's own page: a page of some
      // other site, open in a browser here, says where it is from and is turned down.
      if (!local(req)) return send(res, 403, { error: 'only from this computer' }), true;
      const from = String(req.headers.origin || '');
      if (from && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(from)) return send(res, 403, { error: 'only from the app itself' }), true;
      if (parts[1] === 'signin') return send(res, 200, await startSignin()), true;
      if (parts[1] === 'cancel') { await cancelSignin(); return send(res, 200, { ok: true }), true; }
      if (parts[1] === 'signout') return send(res, 200, await signOut()), true;
      if (parts[1] === 'welcomed') { await welcomed(); askProgramAgain(); return send(res, 200, { ok: true }), true; }
      return send(res, 404, { error: 'no such thing' }), true;
    }
    if (parts[0] === 'shared' && req.method === 'POST') {
      // Somebody pasted a share code. Nothing is made yet: this only says what the code holds, so the
      // person can look before adding it.
      const opened = openShared(String((await bodyOf(req)).code || ''));
      if (!opened) return send(res, 400, { error: 'that is not a share code this app can read' }), true;
      if (!opened.recipe.sources.length && !opened.picks.length) return send(res, 400, { error: 'that share code has no sources in it' }), true;
      return send(res, 200, opened), true;
    }
    if (parts[0] === 'library') {
      // The Library's lists for the app's panel: how many are in each, the items of one, and taking
      // one item out (or, with no item named, emptying the list).
      await libraryReady();
      const name = parts[1] || '';
      if (!name && req.method === 'GET') {
        const n = await library.counts();
        return send(res, 200, { lists: Object.entries(library.LISTS).map(([key, title]) => ({ name: key, title, id: `lib_${key}`, count: n[key] })) }), true;
      }
      if (!Object.hasOwn(library.LISTS, name) || parts[2]) return send(res, 404, { error: 'no such list' }), true;
      if (req.method === 'GET') return send(res, 200, { name, title: library.LISTS[name], id: `lib_${name}`, items: await libItems(name, await loadIndex()) }), true;
      if (req.method === 'DELETE') {
        const one = url.searchParams.get('id');
        if (one) await library.drop(name, keyOf(one)); else await library.clear(name);
        push(`lib_${name}`, 'list');
        return send(res, 200, { ok: true }), true;
      }
      return send(res, 404, { error: 'unknown' }), true;
    }
    if (parts[0] !== 'chats') return send(res, 404, { error: 'unknown' }), true;
    const id = parts[1] && /^[a-z0-9_]{4,40}$/.test(parts[1]) ? parts[1] : null;
    const what = parts[2] || '';

    if (!parts[1] && req.method === 'GET') {
      const files = (await readdir(chatDir)).filter(f => f.endsWith('.json'));
      const chats = (await Promise.all(files.map(f => readJson(join(chatDir, f), null)))).filter(Boolean);
      return send(res, 200, chats.sort(byUse).map(summary)), true;
    }
    if (!parts[1] && req.method === 'POST') {
      const body = await bodyOf(req);
      const now = new Date().toISOString();
      // `picks` are the videos a shared link named (the window sends them on when the person adds it).
      const picks = picksOf(body.picks);
      const chat = { id: `c_${randomBytes(5).toString('hex')}`, title: String(body.title || 'New chat').slice(0, 80), createdAt: now, updatedAt: now,
        messages: [], recipe: sharedRecipe({ recipe: body.recipe }), list: [], current: null, seen: {}, liked: {}, disliked: {}, log: [], ...(picks.length ? { picks } : {}) };
      if (chat.recipe.sources.length) chat.fresh = 'you';
      note(chat, picks.length ? `Chat created from a link that names ${picks.length} video${picks.length === 1 ? '' : 's'}` : 'Chat created');
      if (picks.length) { await holdPicks(picks); rebuild(chat, await loadIndex(), 'Started with the videos the link named'); }
      await writeJson(join(chatDir, `${chat.id}.json`), chat);
      touched.set(chat.id, Date.now());
      // The names of the link's videos are looked up first and the sources are read after, so that the
      // lookup and a reader never write to the index at the same moment.
      const read = () => { if (chat.recipe.sources.length) refresh(chat.id, false).catch(() => {}); };
      if (picks.length) lookUp(chat.id, picks).catch(err => console.error('looking up:', err.message)).finally(read); else read();
      return send(res, 200, await view(chat)), true;
    }
    if (!id) return send(res, 404, { error: 'no such chat' }), true;

    const shelf = libName(id);
    if (shelf) {
      // One of the Library's lists, played like a chat: its feed, a line that says when it changed,
      // and what the viewer does while watching it.
      await libraryReady();
      if (what === 'events' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write('retry: 2000\n\n');
        if (!listeners.has(id)) listeners.set(id, new Set());
        listeners.get(id).add(res);
        const beat = setInterval(() => res.write(': still here\n\n'), 25000);
        req.on('close', () => { clearInterval(beat); listeners.get(id).delete(res); });
        return true;
      }
      if (what === 'feed' && req.method === 'GET') return send(res, 200, await libFeedOf(shelf, await loadIndex())), true;
      if (what === 'directory' && req.method === 'GET') return send(res, 200, await libDirectory(shelf, await loadIndex())), true;
      if (what === 'signal' && req.method === 'POST') {
        const body = await bodyOf(req);
        const key = keyOf(String(body.id || '')), kind = String(body.kind || '');
        const index = await loadIndex();
        const entry = index[key] || (await library.list(shelf)).find(i => i.key === key);
        if (!entry) return send(res, 404, { error: 'not in this list' }), true;
        if (kind === 'current') await library.setPlace(shelf, key);
        else if (kind === 'broken') { if (index[key]) { index[key].playable = false; await writeJson(indexFile, index); } push(id, 'list'); }
        else if (['save', 'unsave', 'like', 'unlike', 'watched'].includes(kind)) await libraryTake(kind, entry, shelf);
        else if (kind === 'reached') { const r = reachedIn(body); if (!r) return send(res, 400, { error: 'not a place in a video' }), true; await library.setReached(key, r.t, r.d); }
        else return send(res, 400, { error: 'unknown signal' }), true;
        return send(res, 200, { ok: true }), true;
      }
      return send(res, 404, { error: 'unknown' }), true;
    }

    if (what === 'events' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(res);
      touched.set(id, Date.now());
      nudge(id);   // somebody opened this chat: is there anything new for it?
      const beat = setInterval(() => res.write(': still here\n\n'), 25000);
      req.on('close', () => { clearInterval(beat); listeners.get(id).delete(res); });
      return true;
    }
    if (what === 'share' && req.method === 'GET') {
      const c = await readChat(id);
      if (!cleanRecipe(c.recipe).sources.length) return send(res, 400, { error: 'this chat has no sources to share yet' }), true;
      return send(res, 200, { code: shareCode(c), link: shareLink(c, await loadIndex()) }), true;
    }
    if (what === 'feed' && req.method === 'GET') {
      return send(res, 200, feedOf(await readChat(id), await loadIndex(), await library.keys('saved'), await library.places())), true;
    }
    if (what === 'directory' && req.method === 'GET') return send(res, 200, chatDirectory(await readChat(id), await loadIndex(), await library.keys('saved'), await library.places())), true;
    if (!what && req.method === 'GET') return send(res, 200, await view(await readChat(id))), true;
    if (!what && req.method === 'DELETE') {
      await unlink(join(chatDir, `${id}.json`));
      await forget(questionIds().filter(q => q.startsWith(`t_${id}_`)));
      return send(res, 200, { ok: true }), true;
    }
    if (!what && req.method === 'PATCH') {
      const body = await bodyOf(req);
      const chat = await withChat(id, c => {
        if (body.title) c.title = String(body.title).slice(0, 80);
        if (typeof body.pinned === 'boolean') c.pinned = body.pinned;
        if (body.opened === true) c.openedAt = new Date().toISOString();
        if (typeof body.auto === 'boolean') { c.auto = body.auto; note(c, body.auto ? 'The chat may add sources by itself again' : 'The chat no longer adds sources by itself'); }
      });
      nudge(id);
      return send(res, 200, await view(chat)), true;
    }
    if (what === 'recipe' && req.method === 'PUT') {
      const body = await bodyOf(req);
      const chat = await withChat(id, c => { if (applyRecipe(c, body.recipe, 'you')) { c.helped = { count: 0 }; closeAsks(c); } });
      touched.set(id, Date.now());
      refresh(id, false).catch(() => {});
      return send(res, 200, await view(chat)), true;
    }
    if (what === 'messages' && req.method === 'POST') {
      // Something said to the director. It is stored and shown at once; the answer comes later, over
      // the live line (a "message" event).
      const body = await bodyOf(req);
      const text = String(body.text || '').trim().slice(0, 2000);
      if (!text) return send(res, 400, { error: 'nothing was said' }), true;
      const chat = await withChat(id, c => { closeAsks(c); say(c, 'you', text); c.helped = { count: 0 }; c.openedAt = new Date().toISOString(); });
      touched.set(id, Date.now());
      push(id, 'message');
      talk(id, text);
      return send(res, 200, await view(chat)), true;
    }
    if (what === 'answers' && req.method === 'POST') {
      // The person pressed one of the answers under a question the app asked about this feed. What each
      // answer does is fixed here by the kind of question; nothing of the request is carried out but
      // the choice of one of them.
      const body = await bodyOf(req);
      let widen = false, changed = false;
      const chat = await withChat(id, c => {
        const m = (c.messages || []).find(x => x.id === String(body.message || '') && x.ask && !x.ask.answered);
        const o = m && (m.ask.options || []).find(x => x.id === String(body.option || ''));
        if (!o) throw Object.assign(new Error('that question is no longer open'), { status: 409 });
        const next = cleanRecipe(c.recipe), ask = m.ask;
        const at = next.rules.findIndex(r => questionId(r.ask) === ask.rule);
        if (ask.kind === 'rule' && o.id === 'sort' && at >= 0) next.rules[at] = { name: next.rules[at].name, ask: next.rules[at].ask, want: next.rules[at].want, strength: 'prefer' };
        if (ask.kind === 'rule' && o.id === 'drop' && at >= 0) next.rules.splice(at, 1);
        if (ask.kind === 'unsure' && o.id === 'out' && at >= 0) next.rules[at] = { ...next.rules[at], unsure: 'out' };
        if (ask.kind === 'source' && o.id === 'remove') next.sources = next.sources.filter(s => sourceKey(s) !== ask.source);
        widen = ask.kind === 'small' && o.id === 'widen';
        m.ask.answered = o.id;
        note(c, `You answered "${o.label}" to: ${m.text}`);
        changed = !!applyRecipe(c, next, 'you');
        c.helped = { count: 0 };
        c.openedAt = new Date().toISOString();
        if (widen) say(c, 'you', WIDEN);
      });
      touched.set(id, Date.now());
      push(id, 'message');
      if (changed) refresh(id, false).catch(() => {}); else if (!widen) nudge(id);
      if (widen) talk(id, WIDEN);
      return send(res, 200, await view(chat)), true;
    }
    if (what === 'undo' && req.method === 'POST') {
      // Takes back the latest recipe change, whoever made it. Pressing again takes back the one before.
      let undone = null;
      const chat = await withChat(id, c => {
        undone = (c.changes || []).pop() || null;
        if (!undone) return;
        closeAsks(c);
        c.recipe = cleanRecipe(undone.before);
        note(c, `Undone: ${undone.summary}`);
        // Taking back something the chat did by itself means "not that": it does not try again until asked.
        if (undone.auto) c.helped = { count: MAX_HELP, told: true };
        if ((c.messages || []).length) say(c, 'note', `Undone: ${undone.summary}`);
      });
      if (!undone) return send(res, 409, { error: 'nothing to undo' }), true;
      refresh(id, false).catch(() => {});
      push(id, 'message');
      return send(res, 200, await view(chat)), true;
    }
    if (what === 'refresh' && req.method === 'POST') {
      touched.set(id, Date.now());
      refresh(id, true).catch(() => {});
      return send(res, 200, { ok: true }), true;
    }
    if (what === 'signal' && req.method === 'POST') {
      // What the viewer did with a video: now watching it, liked it, took the like back, disliked it,
      // or it turned out not to play.
      const body = await bodyOf(req);
      const key = keyOf(String(body.id || ''));
      const kind = String(body.kind || '');
      const index = await loadIndex();
      if (!index[key]) return send(res, 404, { error: 'not in the index' }), true;
      const title = index[key].title || key;
      // Saving, having really watched something, and how far it was watched are about the Library and
      // leave the chat as it is.
      if (kind === 'reached') {
        const r = reachedIn(body);
        if (!r) return send(res, 400, { error: 'not a place in a video' }), true;
        await library.setReached(key, r.t, r.d);
        return send(res, 200, { ok: true }), true;
      }
      if (['save', 'unsave', 'watched'].includes(kind)) { await libraryReady(); await libraryTake(kind, index[key]); return send(res, 200, { ok: true }), true; }
      let relist = false;
      await withChat(id, async c => {
        const now = new Date().toISOString();
        if (kind === 'current') { c.current = key; c.seen[key] = c.seen[key] || now; }
        else if (kind === 'like') { c.liked[key] = now; delete c.disliked[key]; note(c, `You liked "${title.slice(0, 60)}"`); relist = true; }
        else if (kind === 'unlike') { delete c.liked[key]; note(c, `Like removed from "${title.slice(0, 60)}"`); relist = true; }
        else if (kind === 'dislike') { c.disliked[key] = now; delete c.liked[key]; note(c, `You disliked "${title.slice(0, 60)}"; it will not be shown again`); relist = true; }
        else if (kind === 'broken') {
          index[key].playable = false;
          await writeJson(indexFile, index);
          note(c, `"${title.slice(0, 60)}" would not play and was removed`);
          relist = true;
        } else throw Object.assign(new Error('unknown signal'), { status: 400 });
        if (relist) rebuild(c, index, kind === 'like' ? 'After your like' : kind === 'dislike' ? 'After your dislike' : 'Updated');
      });
      if (relist) push(id, 'list');
      if (['like', 'unlike', 'dislike'].includes(kind)) { await libraryReady(); await libraryTake(kind, index[key]); }   // the Liked list follows
      touched.set(id, Date.now());
      if (['like', 'unlike', 'dislike'].includes(kind)) sortOut(id);   // what resembles the likes and dislikes has to be judged again
      else nudge(id);   // the viewer moved on: are enough videos left, and is anything due to be read again?
      return send(res, 200, { ok: true }), true;
    }
    return send(res, 404, { error: 'unknown' }), true;
  } catch (err) {
    send(res, err.status || 500, { error: err.message });
    return true;
  }
}
