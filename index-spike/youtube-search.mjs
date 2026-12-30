// Prototype: turn one YouTube search (or the signed-in user's subscriptions feed) into index entries.
//
//   node youtube-search.mjs "octopus"                 search, as whoever is signed in to the shell (or nobody)
//   node youtube-search.mjs --subscriptions           the newest videos from the channels you follow
//   node youtube-search.mjs "octopus" --max 30        keep at most 30 results (default 25)
//   node youtube-search.mjs "octopus" --recent        only videos uploaded this month (what is new for a search)
//   ... --min-views 500                               leave out videos with fewer views (a month's uploads are mostly barely watched)
//   node youtube-search.mjs "top hits 2026" --playlists   the playlists YouTube lists for these words, and the
//                                                     videos of the first three (--lists 3); see "playlists" below
//   node youtube-search.mjs --signin                  opens YouTube in the indexer's own browser profile so
//                                                     you can sign in there yourself; close the window after
//
// How it works: it opens a browser on a profile of its own (separate from your normal browser and from
// the shell window, so it can run while either is open), loads YouTube's own results page, and reads
// the result data YouTube put in that page. Nothing is typed, clicked or signed in by this script.
// Entries are merged into index.json next to this file, and printed.
//
// This reads YouTube's pages the way a browser does; it is not YouTube's official search service, and
// automated reading is against YouTube's terms. It is here to show the idea, at one page per run.

import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeIntoIndex, openBrowser, openForSignIn, sleep } from './browser.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const max = Number(option('--max', 25)) || 25;
const minViews = Number(option('--min-views', 0)) || 0;
const subscriptions = flag('--subscriptions');
const playlists = flag('--playlists');
const lists = Math.min(5, Math.max(1, Number(option('--lists', 3)) || 3));
const query = args.filter((a, i) => !a.startsWith('--') && !['--max', '--min-views', '--lists'].includes(args[i - 1])).join(' ').trim();
if (!subscriptions && !query && !flag('--signin')) {
  console.error('Give a search, for example:  node youtube-search.mjs "octopus"   (or --subscriptions)');
  process.exit(2);
}

// Signing in is the user's own step, in an ordinary window with no script attached to it.
if (flag('--signin')) openForSignIn('https://www.youtube.com/', 'YouTube');

const address = subscriptions
  ? 'https://www.youtube.com/feed/subscriptions'
  // "sp" is YouTube's own filter setting: one value is its "Type: playlist", the other its "Upload
  // date: this month".
  : `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}${playlists ? '&sp=EgIQAw%253D%253D' : flag('--recent') ? '&sp=EgIIBA%253D%253D' : ''}`;

// ---------- talking to the browser ----------

// An ordinary window when run by hand, a minimised one when the plain server does the reading, and the
// app's own hidden window when the app does (see browser.mjs; the exit numbers are explained there too).
const { go, inPage, quit } = await openBrowser();

// ---------- reading the page ----------

await go(address);

// YouTube ships the results as a data object inside the page (ytInitialData). Its layout changes from
// time to time, so instead of following one fixed path this walks the whole object and picks up every
// video entry it recognises, wherever it sits.
const READ = `
  const data = window.ytInitialData;
  if (!data) return { state: location.hostname.includes('consent') ? 'consent' : 'loading', where: location.href };
  const text = t => !t ? '' : typeof t === 'string' ? t : t.simpleText || t.content || (t.runs || []).map(r => r.text).join('') || '';
  const seconds = s => { const p = String(s).split(':').map(Number); return p.some(isNaN) ? null : p.reduce((a, b) => a * 60 + b, 0); };
  const found = [];
  const seen = new Set();
  const add = e => { if (e.id && !seen.has(e.id)) { seen.add(e.id); found.push(e); } };
  // Every piece of text kept under one name, anywhere inside a part of the page data.
  const strings = (node, name, out = []) => {
    if (!node || typeof node !== 'object') return out;
    if (Array.isArray(node)) { node.forEach(n => strings(n, name, out)); return out; }
    for (const k in node) { if (k === name && typeof node[k] === 'string') out.push(node[k]); else strings(node[k], name, out); }
    return out;
  };
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const v = node.videoRenderer || node.compactVideoRenderer || node.gridVideoRenderer;
    if (v && v.videoId) {
      const owner = v.ownerText || v.longBylineText || v.shortBylineText;
      const len = text(v.lengthText);
      add({
        id: v.videoId, kind: 'video', title: text(v.title),
        author: text(owner), authorId: owner?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || '',
        seconds: len ? seconds(len) : null, live: !len,
        views: text(v.viewCountText), published: text(v.publishedTimeText),
        thumbnail: (v.thumbnail?.thumbnails || []).slice(-1)[0]?.url || '',
      });
    }
    const s = node.shortsLockupViewModel;
    if (s) {
      const id = s.onTap?.innertubeCommand?.reelWatchEndpoint?.videoId || String(s.entityId || '').replace(/^shorts-shelf-item-/, '');
      add({
        id, kind: 'short', title: text(s.overlayMetadata?.primaryText) || s.accessibilityText || '',
        author: '', authorId: '', seconds: null, live: false,
        views: text(s.overlayMetadata?.secondaryText), published: '',
        thumbnail: (s.thumbnail?.sources || s.thumbnailViewModel?.thumbnailViewModel?.image?.sources || [])[0]?.url || '',
      });
    }
    const r = node.reelItemRenderer;
    if (r && r.videoId) {
      add({ id: r.videoId, kind: 'short', title: text(r.headline), author: '', authorId: '', seconds: null, live: false,
        views: text(r.viewCountText), published: '', thumbnail: (r.thumbnail?.thumbnails || []).slice(-1)[0]?.url || '' });
    }
    // A playlist among the results: its number, name, owner and how many videos it says it holds.
    // (A "Mix" is not one: YouTube makes it up for each viewer, and its number starts with RD.)
    const l = node.lockupViewModel;
    if (l && l.contentType === 'LOCKUP_CONTENT_TYPE_PLAYLIST' && /^PL[\\w-]{10,60}$/.test(l.contentId || '')) {
      const meta = l.metadata?.lockupMetadataViewModel;
      const rows = (meta?.metadata?.contentMetadataViewModel?.metadataRows || []).flatMap(r => (r.metadataParts || []).map(p => text(p.text)));
      const count = Number((/([\\d,]+)\\s+videos?/.exec(strings(l.contentImage, 'text').join(' ')) || [])[1]?.replace(/,/g, '')) || null;
      if (!lists.some(x => x.id === l.contentId)) lists.push({ id: l.contentId, title: text(meta?.title), owner: rows[0] || '', count });
    }
    const p = node.playlistRenderer;
    if (p && /^PL[\\w-]{10,60}$/.test(p.playlistId || '') && !lists.some(x => x.id === p.playlistId)) {
      lists.push({ id: p.playlistId, title: text(p.title), owner: text(p.shortBylineText || p.longBylineText), count: Number(String(p.videoCount || '').replace(/\\D/g, '')) || null });
    }
    for (const k in node) walk(node[k]);
  };
  const lists = [];
  walk(data);
  const signedIn = !!document.querySelector('#avatar-btn, button#avatar-btn, ytd-topbar-menu-button-renderer img#img')
    || /"LOGGED_IN":true/.test(document.documentElement.innerHTML.slice(0, 400000));
  const signInWall = /sign in/i.test(text(document.querySelector('ytd-guide-signin-promo-renderer, ytd-background-promo-renderer')?.innerText || ''));
  return { state: 'ready', where: location.href, signedIn, signInWall, found, lists };
`;

let page;
for (let i = 0; i < 60; i++) {
  await sleep(500);
  try { page = await inPage(READ); } catch { page = { state: 'loading' }; }
  if (page.state === 'ready' && ((playlists ? page.lists : page.found).length || i > 20)) break;
  if (page.state === 'consent') break;
}

if (!page || page.state === 'loading') { console.error('YouTube did not finish loading.'); await quit(15); }
if (page.state === 'consent') {
  console.error(`YouTube is showing its cookie choice page (${page.where}). Run this with --signin, answer it in that window, close it, then run this again.`);
  await quit(12);
}
if (subscriptions && !page.found.length) {
  console.error(page.signedIn
    ? 'Signed in, but the subscriptions page listed no videos.'
    : 'Not signed in to YouTube in the indexer\'s profile. Run this with --signin, sign in there yourself, close the window, then run --subscriptions again.');
  await quit(1);
}

if (!subscriptions && !playlists && !page.found.length) { console.error(`YouTube showed no videos for "${query}"${flag('--recent') ? ' uploaded this month' : ''}.`); await quit(14); }

// ---------- playlists ----------

// For a request about what is best or most popular ("top hits 2026"), single videos are a poor answer:
// the ones titled that way are hours-long collections. The playlists YouTube lists for the same words
// are the good answer, each a hundred videos somebody chose. So this reads the first few of them, one
// page each, and takes their videos: title, channel, length, views and age, as the playlist page says.
// A playlist's address is built here from its number, which was checked for its shape when it was read.
if (playlists) {
  // Small playlists and ones that give no count are left for last; YouTube's own order decides otherwise.
  const chosen = [...page.lists.filter(l => l.count >= 15), ...page.lists.filter(l => !(l.count >= 15))].slice(0, lists);
  if (!chosen.length) { console.error(`YouTube showed no playlists for "${query}".`); await quit(14); }
  const READ_LIST = `
    const want = new URLSearchParams(location.search).get('list');
    const data = window.ytInitialData;
    if (location.pathname !== '/playlist' || !data) return { state: location.hostname.includes('consent') ? 'consent' : 'loading', list: want };
    const text = t => !t ? '' : typeof t === 'string' ? t : t.simpleText || t.content || (t.runs || []).map(r => r.text).join('') || '';
    const seconds = s => { const p = String(s).split(':').map(Number); return p.length < 2 || p.some(isNaN) ? null : p.reduce((a, b) => a * 60 + b, 0); };
    const strings = (node, name, out = []) => {
      if (!node || typeof node !== 'object') return out;
      if (Array.isArray(node)) { node.forEach(n => strings(n, name, out)); return out; }
      for (const k in node) { if (k === name && typeof node[k] === 'string') out.push(node[k]); else strings(node[k], name, out); }
      return out;
    };
    const found = [];
    const seen = new Set();
    const add = e => { if (/^[\\w-]{11}$/.test(e.id || '') && !seen.has(e.id)) { seen.add(e.id); found.push(e); } };
    const walk = node => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      // The layout YouTube uses now: one "lockup" per video, with rows of small print under the title
      // (the channel; then the views and the age).
      const l = node.lockupViewModel;
      if (l && l.contentType === 'LOCKUP_CONTENT_TYPE_VIDEO') {
        const meta = l.metadata?.lockupMetadataViewModel;
        const rows = (meta?.metadata?.contentMetadataViewModel?.metadataRows || []).map(r => r.metadataParts || []);
        const parts = rows.flat();
        const viewsPart = parts.find(p => /views?$/i.test(p.accessibilityLabel || '') || /views?$/i.test(text(p.text)));
        const agePart = parts.find(p => /ago$/i.test(text(p.text)));
        add({
          id: l.contentId, title: text(meta?.title),
          author: text(rows[0]?.[0]?.text), authorId: strings(meta, 'browseId').find(b => /^UC/.test(b)) || '',
          seconds: strings(l.contentImage, 'text').map(seconds).find(n => n != null) ?? null,
          views: viewsPart ? (/views?$/i.test(text(viewsPart.text)) ? text(viewsPart.text) : text(viewsPart.text) + ' views') : '',
          published: agePart ? text(agePart.text) : '',
        });
      }
      // The layout before it: a "playlist video" with the views and the age in one line.
      const v = node.playlistVideoRenderer;
      if (v && v.videoId) {
        const info = text(v.videoInfo).split('•').map(s => s.trim());
        add({
          id: v.videoId, title: text(v.title),
          author: text(v.shortBylineText), authorId: v.shortBylineText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || '',
          seconds: Number(v.lengthSeconds) || seconds(text(v.lengthText)),
          views: info.find(s => /views?$/i.test(s)) || '', published: info.find(s => /ago$/i.test(s)) || '',
        });
      }
      for (const k in node) walk(node[k]);
    };
    walk(data);
    return { state: 'ready', list: want, title: text(data.metadata?.playlistMetadataRenderer?.title), found };
  `;
  const now = new Date().toISOString();
  const entries = [];
  const taken = new Set();
  const read = [];
  for (const list of chosen) {
    await go(`https://www.youtube.com/playlist?list=${list.id}`);
    let got = null;
    for (let i = 0; i < 30; i++) {
      await sleep(500);
      try { got = await inPage(READ_LIST); } catch { got = { state: 'loading' }; }
      // The page before this one can still be there for a moment: only the page of this playlist counts.
      if (got.list === list.id && got.state === 'ready' && (got.found.length || i > 12)) break;
      if (got.state === 'consent') break;
    }
    if (!got || got.list !== list.id || got.state !== 'ready') continue;   // this one did not load; the others may
    // A video YouTube has taken down or hidden is listed with a bracketed note in place of its title.
    const videos = got.found.filter(e => e.title && !/^\[.*\]$/.test(e.title.trim()));
    read.push(`"${(list.title || got.title || list.id).slice(0, 60)}" (${videos.length})`);
    for (const e of videos) {
      if (taken.has(e.id)) continue;
      taken.add(e.id);
      entries.push({
        key: `youtube:${e.id}`, platform: 'youtube', id: e.id, kind: 'video',
        url: `https://www.youtube.com/watch?v=${e.id}`,
        title: e.title, author: e.author, authorId: e.authorId,
        seconds: e.seconds, live: false, views: e.views, published: e.published,
        thumbnail: `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg`,
        foundBy: [{ how: 'playlists', query, at: now, signedIn: page.signedIn, list: list.id }],
        playable: null,
      });
    }
  }
  if (!entries.length) { console.error(`The playlists YouTube showed for "${query}" gave no videos.`); await quit(14); }
  const { added, total } = await mergeIntoIndex(entries);
  console.log(`Playlists for "${query}" · ${read.length} read: ${read.join(', ')} · ${entries.length} entries (${added} new) · index now holds ${total}`);
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
  for (const e of entries.slice(0, 40)) {
    const len = e.seconds == null ? '  ?  ' : `${Math.floor(e.seconds / 60)}:${String(e.seconds % 60).padStart(2, '0')}`.padStart(5);
    console.log(`video  ${e.id}  ${len}  ${cut(e.title, 52)}  ${cut(e.author, 22)}  ${e.views}  ${e.published}`);
  }
  await quit(0);
}

// ---------- index entries ----------

const now = new Date().toISOString();
// "1.2M views", "36K views", "3,374,052 views" as a number; null when YouTube worded it some other way.
const viewCount = text => { if (/^no\b/i.test(text || '')) return 0; const m = /([\d.,]+)\s*([KMB])?/i.exec(text || ''); if (!m) return null; const n = Number(m[2] ? m[1].replace(',', '.') : m[1].replace(/[.,]/g, '')); return Number.isFinite(n) ? n * ({ K: 1e3, M: 1e6, B: 1e9 }[(m[2] || '').toUpperCase()] || 1) : null; };
const watched = page.found.filter(e => { const n = viewCount(e.views); return !minViews || n === null || n >= minViews; });
if (!watched.length) { console.error(`YouTube showed no videos for "${query}" with at least ${minViews} views.`); await quit(14); }
const entries = watched.slice(0, max).map(e => ({
  key: `youtube:${e.id}`,
  platform: 'youtube',
  id: e.id,
  kind: e.kind,                                   // 'video' or 'short'
  url: e.kind === 'short' ? `https://www.youtube.com/shorts/${e.id}` : `https://www.youtube.com/watch?v=${e.id}`,
  title: e.title,
  author: e.author,
  authorId: e.authorId,
  seconds: e.seconds,                             // null when YouTube did not say (Shorts shelves, live streams)
  live: e.live,
  views: e.views,                                 // as YouTube words it, e.g. "1.2M views"
  published: e.published,                         // as YouTube words it, e.g. "3 weeks ago"
  thumbnail: e.thumbnail,
  foundBy: [{ how: subscriptions ? 'subscriptions' : 'search', query: subscriptions ? '' : query, at: now, signedIn: page.signedIn, ...(flag('--recent') ? { recent: true } : {}) }],
  playable: null,                                 // not known until a player has actually tried it
}));

const file = process.env.UMANGO_INDEX || join(here, 'index.json');   // the app says where its index is kept
let index = {};
try { index = JSON.parse(await readFile(file, 'utf8')); } catch { /* first run */ }
let added = 0;
for (const e of entries) {
  const old = index[e.key];
  if (old) index[e.key] = { ...old, ...e, foundBy: [...(old.foundBy || []), ...e.foundBy].slice(-10), playable: old.playable ?? null };
  else { index[e.key] = e; added++; }
}
await writeFile(file, JSON.stringify(index, null, 2));

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
console.log(`${subscriptions ? 'Subscriptions feed' : `Search "${query}"${flag('--recent') ? ' (this month)' : ''}`} · signed in: ${page.signedIn ? 'yes' : 'no'} · ${entries.length} entries (${added} new) · index now holds ${Object.keys(index).length}`);
for (const e of entries) {
  const len = e.seconds == null ? (e.live ? 'live ' : '  ?  ') : `${Math.floor(e.seconds / 60)}:${String(e.seconds % 60).padStart(2, '0')}`.padStart(5);
  console.log(`${e.kind === 'short' ? 'short' : 'video'}  ${e.id}  ${len}  ${clip(e.title, 52)}  ${clip(e.author, 22)}  ${e.views}`);
}
console.log('\nSwipe through these (with the local server running):');
console.log('  http://localhost:5173/?feed=index        the most recent search or subscriptions read');
console.log(subscriptions ? '' : `  http://localhost:5173/?feed=index&q=${encodeURIComponent(query)}   this search, whenever it was run`);
await quit(0);
