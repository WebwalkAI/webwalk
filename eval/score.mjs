// The card of numbers for one feed, and scoring kept runs again.
//
// A feed is scored on its first thirty places, always thirty: a feed with fewer videos has empty
// places, so that no feed scores better for being cut short. Each place is "on", "could" or "off" by
// the grader's kept mark (grade.mjs), with two things decided here by code and not by the grader:
// a video that breaks a condition the person stated (its length, its age, being a Short where none
// were wanted) is off whatever its title says, and so is a video whose title was already there
// further up. What the platform did not say (a length that is not known) breaks nothing and is counted.
//
//   node eval/score.mjs baseline      score every kept run whose label starts with "baseline" again,
//                                     from its own folder: nothing is built and nothing is read
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { home, marksFor } from './grade.mjs';

export const SLOTS = 30;

// "134M views", "1.2K views", "1,234 views" as a number; "6mo ago", "2 years ago" as months. Null when not said.
export function viewsOf(text) {
  const m = /([\d.,]+)\s*([KMB])?/i.exec(String(text || ''));
  if (!m || !/\d/.test(m[1])) return null;
  return Math.round(Number(m[1].replace(/,/g, '')) * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1));
}
export function monthsOf(text) {
  const m = /(\d+)\s*(mo|y|w|d|h|min|s)/i.exec(String(text || ''));
  if (!m) return null;
  const unit = m[2].toLowerCase();
  // YouTube says "1y ago" of anything from one year to two, so a year counts as a little over twelve months.
  return unit === 'y' ? Number(m[1]) * 12 + 1 : unit === 'mo' ? Number(m[1]) : unit === 'w' ? Number(m[1]) / 4.3 : 0;
}
// The same title written again: letters and digits only, so that emoji and hashtags do not hide it.
const plain = title => String(title || '').toLowerCase().replace(/#\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Does this video break something the person stated? { broken: why or null, unknown: a fact could not be told }.
// A YouTube Short is under three minutes, so one whose length is not known still passes "at most three
// minutes" and breaks "at least ten".
function factsOf(facts, v) {
  let unknown = false;
  if (facts.noShorts && v.short) return { broken: 'a Short', unknown };
  if (facts.minSeconds) {
    if (v.seconds) { if (v.seconds < facts.minSeconds) return { broken: 'too short', unknown }; }
    else if (v.short && facts.minSeconds >= 180) return { broken: 'too short', unknown };
    else unknown = true;
  }
  if (facts.maxSeconds) {
    if (v.seconds) { if (v.seconds > facts.maxSeconds) return { broken: 'too long', unknown }; }
    else if (!(v.short && facts.maxSeconds >= 180)) unknown = true;
  }
  if (facts.maxAgeMonths) {
    const months = monthsOf(v.published);
    if (months === null) unknown = true;
    else if (months > facts.maxAgeMonths) return { broken: 'too old', unknown };
  }
  return { broken: null, unknown };
}

// videos: the feed in order, each { key, title, author, platform, seconds, short, views, published }.
// marks: { key: 'on' | 'could' | 'off' }.
export function cardOf(wish, videos, marks) {
  const first = videos.slice(0, SLOTS), facts = wish.facts || {};
  const titles = new Set();
  const places = first.map(v => {
    const fact = factsOf(facts, v), said = plain(v.title);
    const again = said.length >= 8 && titles.has(said);
    titles.add(said);
    return { is: fact.broken || again ? 'off' : marks[v.key] || null, broken: fact.broken, again, unknown: fact.unknown };
  });
  const count = (is, upTo = SLOTS) => places.slice(0, upTo).filter(p => p.is === is).length;
  const points = upTo => count('on', upTo) + count('could', upTo) / 2;
  let run = 0, longest = 0, last = null;
  for (const v of first) { run = v.author && v.author === last ? run + 1 : 1; last = v.author || null; if (v.author) longest = Math.max(longest, run); }
  // Where the person asked for the most viewed first: of the neighbours whose views are both known,
  // how many stand the right way round.
  let kept = null;
  if (facts.order === 'views') {
    const pairs = first.slice(1).map((v, i) => [viewsOf(first[i].views), viewsOf(v.views)]).filter(([a, b]) => a !== null && b !== null);
    kept = pairs.length ? Math.round((100 * pairs.filter(([a, b]) => a >= b).length) / pairs.length) : null;
  }
  return {
    // The two numbers to steer by: out of a hundred, "on" a whole point and "could" half, over thirty
    // places and over the first ten.
    fit: Math.round((100 * points(SLOTS)) / SLOTS),
    firstTen: Math.round((100 * points(10)) / 10),
    on: [count('on', 5), count('on', 10), count('on')],
    could: count('could'), off: count('off'), empty: SLOTS - first.length, unmarked: places.filter(p => p.is === null).length,
    // Among the videos that are there, however few: a small feed that is right is still right.
    among: first.length ? Math.round((100 * points(SLOTS)) / first.length) : 0,
    brokeACondition: places.filter(p => p.broken).length, sameTitleAgain: places.filter(p => p.again && !p.broken).length, factNotKnown: places.filter(p => p.unknown).length,
    longestRunOfOneMaker: longest, makerKnown: first.filter(v => v.author).length,
    ...(kept === null ? {} : { orderKept: kept }),
    places: places.map(p => (p.broken ? 'x' : p.again ? '=' : p.is ? p.is[1] === 'n' ? 'O' : p.is[0] : '?')).join(''),
  };
}

// One line a card is read by.
export const lineOf = c => `fit ${c.fit} · first ten ${c.firstTen} · on ${c.on[2]}, could ${c.could}, off ${c.off}${c.empty ? `, empty ${c.empty}` : ''}${c.unmarked ? `, unmarked ${c.unmarked}` : ''}`
  + `${c.brokeACondition ? ` · ${c.brokeACondition} broke a stated condition` : ''}${c.sameTitleAgain ? ` · ${c.sameTitleAgain} titles twice` : ''} · longest run of one maker ${c.longestRunOfOneMaker}${c.orderKept === undefined ? '' : ` · order kept ${c.orderKept}%`}`;

// A kept feed's videos with what the platform said of each. Runs kept before the videos' numbers were
// written down are matched to the chat's own list by title and maker, in order.
export function videosOf(dir, feed) {
  let index = {}, list = [];
  try { index = JSON.parse(readFileSync(join(dir, 'data', 'index.json'), 'utf8')); } catch { /* none kept */ }
  try { list = JSON.parse(readFileSync(join(dir, 'data', 'chats', readdirSync(join(dir, 'data', 'chats'))[0]), 'utf8')).list || []; } catch { /* none kept */ }
  const by = new Map();
  for (const item of list) { const e = index[item.key] || {}, name = `${e.title || ''}\n${e.author || ''}`; by.set(name, [...(by.get(name) || []), item.key]); }
  return feed.videos.map(v => {
    const key = v.key || (by.get(`${v.title}\n${v.author}`) || []).shift() || null, e = index[key] || {};
    return { key, title: v.title, author: v.author, platform: v.platform, seconds: v.seconds, short: v.short, views: e.views || v.views || null, published: e.published || v.published || null, about: e.about || '', chapters: e.chapters || '' };
  });
}

if (process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('eval/score.mjs')) {
  const label = process.argv[2] || '';
  const wishes = JSON.parse(readFileSync(join(fileURLToPath(new URL('.', import.meta.url)), 'wishes.json'), 'utf8')).wishes;
  const runs = (existsSync(home) ? readdirSync(home) : []).filter(d => new RegExp(`^run-[\\dT-]+-${label}`).test(d) && existsSync(join(home, d, 'summary.json'))).sort();
  if (!label || !runs.length) { console.error('Name a label, for example:  node eval/score.mjs baseline'); process.exit(2); }
  for (const run of runs) {
    console.log(`\n${run}`);
    const summary = JSON.parse(readFileSync(join(home, run, 'summary.json'), 'utf8'));
    for (const w of summary.wishes) {
      const wish = wishes.find(x => x.id === w.id), dir = join(home, run, w.id);
      if (!wish || !existsSync(join(dir, 'feed.json'))) continue;
      const feed = JSON.parse(readFileSync(join(dir, 'feed.json'), 'utf8'));
      const videos = videosOf(dir, feed);
      const { marks, fresh, split } = await marksFor(wish, videos.slice(0, SLOTS), dir);
      w.card = cardOf(wish, videos, marks);
      writeFileSync(join(dir, 'feed.json'), JSON.stringify({ ...feed, card: w.card, videos: videos.map((v, i) => ({ ...feed.videos[i], ...v, mark: marks[v.key] || null })) }, null, 1));
      console.log(`${w.id.padEnd(11)} ${lineOf(w.card)}${fresh ? ` · ${fresh} marked now, ${split} of them not at one` : ''}`);
      console.log(`            ${w.card.places}`);
    }
    const cards = summary.wishes.filter(w => w.card);
    summary.fit = cards.length ? Math.round(cards.reduce((n, w) => n + w.card.fit, 0) / cards.length) : null;
    summary.firstTen = cards.length ? Math.round(cards.reduce((n, w) => n + w.card.firstTen, 0) / cards.length) : null;
    writeFileSync(join(home, run, 'summary.json'), JSON.stringify(summary, null, 1));
    console.log(`all         fit ${summary.fit} · first ten ${summary.firstTen}`);
  }
}
