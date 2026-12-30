// Prototype: turn a TikTok hashtag, creator or search into index entries.
//
//   node tiktok-search.mjs --tag octopus              the videos on a hashtag's page    (works signed out)
//   node tiktok-search.mjs --user natgeo              a creator's latest videos         (works signed out)
//   node tiktok-search.mjs "octopus camouflage"       keyword search                    (signed out it works, but TikTok may turn it away)
//   node tiktok-search.mjs --signin                   opens TikTok in the indexer's browser so you can sign in yourself
//   ... --max 30                                      keep at most 30 results (default 25)
//
// How it works: it opens the indexer's browser on TikTok's own page for the hashtag, creator or
// search, and reads the list of videos TikTok sends that page. Nothing is typed, clicked or signed in
// by this script, and it never answers a "verify you are human" check: if TikTok shows one, it stops.
//
// This reads TikTok's pages the way a browser does. It is not an official TikTok service, and automated
// reading is against TikTok's terms. It is here to show the idea, at one page per run.

import { openBrowser, openForSignIn, mergeIntoIndex, printFeedHint, sleep, clip, clock } from './browser.mjs';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const takesValue = ['--max', '--tag', '--user'];
const max = Number(option('--max', 25)) || 25;
const tag = String(option('--tag', '')).replace(/^#/, '');
const user = String(option('--user', '')).replace(/^@/, '');
const words = args.filter((a, i) => !a.startsWith('--') && !takesValue.includes(args[i - 1])).join(' ').trim();

if (flag('--signin')) openForSignIn('https://www.tiktok.com/login', 'TikTok');
if (!tag && !user && !words) {
  console.error('Say what to read, for example:  node tiktok-search.mjs --tag octopus   (or --user natgeo, or "search words")');
  process.exit(2);
}

const how = tag ? 'tag' : user ? 'creator' : 'search';
const query = tag ? `#${tag}` : user ? `@${user}` : words;
const address = tag ? `https://www.tiktok.com/tag/${encodeURIComponent(tag)}`
  : user ? `https://www.tiktok.com/@${encodeURIComponent(user)}`
    : `https://www.tiktok.com/search/video?q=${encodeURIComponent(words)}`;
// The list TikTok sends the page for each kind of page.
const wanted = tag ? /\/api\/challenge\/item_list\// : user ? /\/api\/post\/item_list\// : /\/api\/search\/(item|general)\/full\//;

const lists = [];
const browser = await openBrowser({ watch: r => { if (wanted.test(r.url)) lists.push(r); } });
await browser.go(address);

// Wait for the list to arrive, and keep an eye on what the page is showing meanwhile.
const LOOK = `
  const text = document.body ? document.body.innerText.replace(/\\s+/g, ' ') : '';
  return {
    check: !!document.querySelector('[id*="captcha"], [class*="captcha"], [class*="Captcha"]'),
    refused: /Something went wrong/i.test(text),
    blocked: /Page not available/i.test(text),   // the page is there, its list is not: TikTok is turning this browser away
    missing: /Couldn.t find this (account|hashtag)|No results found/i.test(text),
    // For working out what happened when no list arrives (printed only with UMANGO_DIAG=1).
    title: document.title, says: text.slice(0, 220),
    marks: [...new Set([...document.querySelectorAll('[id],[class]')].flatMap(e => [e.id, ...String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className).split(/s+/)]).filter(n => /captcha|verif|secsdk|puzzle|robot/i.test(n)))].slice(0, 12),
    frames: [...document.querySelectorAll('iframe')].map(f => f.src.slice(0, 80)).filter(Boolean).slice(0, 6),
  };
`;
let items = [];
let look = {};
const answers = [];   // what each list request came back with, when it held no videos
async function read() {
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    try { look = await browser.inPage(LOOK); } catch { look = {}; }
    if (look.check) return;
    for (const r of lists.splice(0)) {
      const body = await browser.bodyOf(r.id);
      const got = body && (body.itemList || body.item_list || (body.data || []).map(d => d.item).filter(Boolean));
      if (got && got.length) items.push(...got);
      else answers.push({ status: r.status, holds: body ? Object.keys(body).slice(0, 10) : 'nothing readable', code: body && (body.statusCode ?? body.status_code), msg: body && String(body.statusMsg ?? body.status_msg ?? '').slice(0, 60) });
    }
    if (items.length || (look.missing && i > 6) || (look.blocked && i > 8) || (look.refused && i > 12)) return;
  }
}
await read();
// TikTok turns a search away ("Something went wrong") when the browser has never been to TikTok before.
// The first visit leaves TikTok's ordinary visitor cookies behind, and the same search then goes through,
// so a refused search is simply loaded once more.
// The same happens to a hashtag or creator page on the very first visit (seen in the app's own window,
// which starts with no cookies at all): the page loads but its list never arrives.
if (!items.length && !look.check && !look.blocked && (how === 'search' || !look.missing)) {   // not when TikTok is turning us away: asking again only makes that worse
  console.error(how === 'search' ? 'TikTok turned the search away; trying once more...' : 'TikTok sent no list; trying once more...');
  await sleep(1500);
  await browser.go(address);
  await read();
}
look.signedIn = (await browser.cookieNames('https://www.tiktok.com/')).includes('sessionid');
if (!items.length && process.env.UMANGO_DIAG === '1') console.error('DIAG ' + JSON.stringify({ check: look.check, refused: look.refused, missing: look.missing, title: look.title, says: look.says, marks: look.marks, frames: look.frames, answers }));

if (look.check) {
  console.error('TikTok is asking to confirm you are a person. This script does not answer that. Run it with --signin, deal with it in that window yourself, close it, and try again.');
  await browser.quit(10);
}
if (!items.length) {
  if (how === 'search') {
    console.error(look.signedIn
      ? 'Signed in, but TikTok returned no search results.'
      : 'TikTok turned the keyword search away twice (it shows "Something went wrong"). It does that to browsers it does not trust.\n'
        + 'Either run this with --signin and sign in yourself, or read a hashtag or creator instead, which work signed out:\n'
        + `  node tiktok-search.mjs --tag ${words.split(/\s+/)[0].toLowerCase()}`);
  } else {
    // A list that came back saying "no" (a status other than 0) with the page reading "Page not available"
    // is TikTok turning this browser away, not an empty hashtag.
    const turnedAway = !look.missing && (look.blocked || answers.some(a => a.code !== undefined && a.code !== 0));
    if (turnedAway) {
      console.error(`TikTok is not answering this computer for now: ${query} came back as "not available". It usually passes by itself; --signin opens a window where a check, if there is one, can be answered by you.`);
      await browser.quit(18);
    }
    console.error(look.missing ? `TikTok has no ${how === 'tag' ? 'hashtag' : 'account'} called ${query}.` : `TikTok sent no videos for ${query}.`);
  }
  await browser.quit(how === 'search' ? (look.signedIn ? 14 : 11) : look.missing ? 13 : 14);   // the numbers are explained in browser.mjs
}

// ---------- index entries ----------

if (how === 'creator') items.sort((a, b) => (b.createTime || 0) - (a.createTime || 0));   // pinned videos come first on the page; newest first here
const now = new Date().toISOString();
const seen = new Set();
const count = n => (n == null || n === '' || isNaN(Number(n)) ? null : Number(n));   // TikTok sends some counts as text
const entries = items.filter(v => v && v.id && !seen.has(v.id) && seen.add(v.id)).slice(0, max).map(v => ({
  key: `tiktok:${v.id}`,
  platform: 'tiktok',
  id: String(v.id),
  kind: 'short',
  url: `https://www.tiktok.com/@${v.author?.uniqueId || ''}/video/${v.id}`,
  title: v.desc || '',                              // TikTok has captions, not titles
  author: v.author?.nickname || v.author?.uniqueId || '',
  authorId: v.author?.uniqueId || '',
  seconds: v.video?.duration ?? null,
  live: false,
  views: v.stats?.playCount != null ? `${Number(v.stats.playCount).toLocaleString('en-US')} plays` : '',
  plays: v.stats?.playCount ?? null,
  likes: count(v.stats?.diggCount),
  comments: count(v.stats?.commentCount),
  shares: count(v.stats?.shareCount),
  saves: count(v.stats?.collectCount),
  published: v.createTime ? new Date(v.createTime * 1000).toISOString().slice(0, 10) : '',
  width: v.video?.width ?? null,
  height: v.video?.height ?? null,
  thumbnail: v.video?.cover || '',                  // a signed address that stops working after a while
  foundBy: [{ how, query, at: now, signedIn: !!look.signedIn }],
  playable: null,                                   // not known until a player has actually tried it
}));

const { added, total } = await mergeIntoIndex(entries);
console.log(`TikTok ${how} ${query} · signed in: ${look.signedIn ? 'yes' : 'no'} · ${entries.length} entries (${added} new) · index now holds ${total}`);
for (const e of entries) {
  console.log(`${e.id}  ${clock(e.seconds)}  ${e.published}  ${clip(e.title.replace(/\s+/g, ' '), 50)}  ${clip('@' + e.authorId, 20)}  ${e.views}`);
}
printFeedHint(query);
await browser.quit(0);
