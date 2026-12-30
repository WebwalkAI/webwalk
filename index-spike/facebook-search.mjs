// Prototype: turn a public Facebook Page's Reels or Videos, or a video search, into index entries.
//
//   node facebook-search.mjs --page NatGeoTV            the Reels on a public Page          (works signed out)
//   node facebook-search.mjs --page NatGeoTV --videos   the Page's Videos tab instead       (works signed out)
//   node facebook-search.mjs "octopus camouflage"       video search                        (Facebook only shows this to a signed-in browser)
//   node facebook-search.mjs --signin                   opens Facebook in the indexer's browser so you can sign in yourself
//   ... --max 30                                        keep at most 30 results (default 25)
//
// How it works: it opens the indexer's browser on Facebook's own page, and reads the video data
// Facebook put in that page. Nothing is typed, clicked or signed in by this script.
//
// This reads Facebook's pages the way a browser does. It is not an official Facebook service, and
// automated reading is against Meta's terms; a signed-in account that does it can be restricted.
// It is here to show the idea, at one page per run.
//
// Facebook entries only play in the shell (shell.cmd), where Facebook's player may start with sound.

import { openBrowser, openForSignIn, mergeIntoIndex, printFeedHint, sleep, clip, clock } from './browser.mjs';

const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const takesValue = ['--max', '--page'];
const max = Number(option('--max', 25)) || 25;
const pageName = String(option('--page', '')).replace(/^@/, '').replace(/^https?:\/\/(www\.)?facebook\.com\//, '').replace(/\/.*$/, '');
const words = args.filter((a, i) => !a.startsWith('--') && !takesValue.includes(args[i - 1])).join(' ').trim();

if (flag('--signin')) openForSignIn('https://www.facebook.com/', 'Facebook');
if (!pageName && !words) {
  console.error('Say what to read, for example:  node facebook-search.mjs --page NatGeoTV   (or "search words")');
  process.exit(2);
}

const tab = flag('--videos') ? 'videos' : 'reels';
const how = pageName ? 'page' : 'search';
const query = pageName ? `${pageName} ${tab}` : words;
const address = pageName ? `https://www.facebook.com/${encodeURIComponent(pageName)}/${tab}/`
  : `https://www.facebook.com/search/videos/?q=${encodeURIComponent(words)}`;

const browser = await openBrowser();
await browser.go(address);

// Facebook ships a page's data as JSON inside script tags, in several overlapping pieces: one piece has a
// video's length and shape, another its caption and date, another its owner or play count. Instead of
// following fixed paths (which change), this walks everything and gathers what it finds under each
// video's number.
const READ = `
  const text = document.body ? document.body.innerText.replace(/\\s+/g, ' ') : '';
  const blobs = [...document.querySelectorAll('script[type="application/json"]')];
  if (!blobs.length) return { state: 'loading' };
  const byId = new Map();
  const rec = id => { id = String(id); if (!byId.has(id)) byId.set(id, { id, order: byId.size }); return byId.get(id); };
  const put = (r, k, v) => { if (v !== undefined && v !== null && v !== '' && (r[k] === undefined || r[k] === null)) r[k] = v; };
  const str = t => (t == null ? '' : typeof t === 'string' ? t : t.text || '');
  const isVideo = n => n.__typename === 'Video' || n.playable_duration_in_ms != null || n.length_in_second != null || (n.play_count != null && n.publish_time != null);
  const walk = (n, depth) => {
    if (!n || typeof n !== 'object' || depth > 80) return;
    if (Array.isArray(n)) { for (const x of n) walk(x, depth + 1); return; }
    if (isVideo(n) && /^\\d{8,22}$/.test(String(n.id || n.video_id || ''))) {
      const r = rec(n.id || n.video_id);
      put(r, 'seconds', n.playable_duration_in_ms != null ? n.playable_duration_in_ms / 1000 : n.length_in_second);
      put(r, 'width', n.width ?? n.original_width); put(r, 'height', n.height ?? n.original_height);
      put(r, 'url', n.permalink_url || n.shareable_url || (typeof n.url === 'string' ? n.url : ''));
      put(r, 'embeddable', n.embeddable);
      put(r, 'thumbnail', n.thumbnailImage?.uri || n.first_frame_thumbnail || n.image?.uri || n.preferred_thumbnail?.image?.uri);
      put(r, 'plays', n.play_count ?? n.post_play_count);
      put(r, 'time', n.publish_time ?? n.creation_time);
      put(r, 'title', str(n.savable_title) || str(n.title) || str(n.savable_description));
      put(r, 'author', n.owner?.name); put(r, 'authorId', n.owner?.name ? n.owner.id : undefined);
      put(r, 'live', n.is_live_streaming || undefined);
    }
    // A Reel's post: the caption, date and owner sit beside the video, not on it.
    const ctx = n.short_form_video_context;
    const vid = ctx && (ctx.video?.id || ctx.playback_video?.id);
    if (vid) {
      const r = rec(vid);
      r.reel = true;
      put(r, 'title', str(n.message)); put(r, 'time', n.creation_time);
      put(r, 'author', ctx.video_owner?.name); put(r, 'authorId', ctx.video_owner?.name ? ctx.video_owner.id : undefined);
      put(r, 'url', ctx.shareable_url);
      put(r, 'playsText', n.play_count_reduced || ctx.play_count_reduced || ctx.video?.play_count_reduced);
      // What people did with it. Only the Reels whose whole post came with the page have these.
      const reacted = n.fb_reel_react_button?.story?.feedback;
      put(r, 'likes', reacted?.unified_reactors?.count ?? reacted?.likers?.count);
      put(r, 'comments', n.feedback?.total_comment_count);
      put(r, 'sharesText', n.feedback?.share_count_reduced);
    }
    // The Reels grid keeps its rounded play count one level further out.
    const inner = n.profile_reel_node?.node?.short_form_video_context || n.node?.short_form_video_context;
    const innerVid = inner && (inner.video?.id || inner.playback_video?.id);
    if (innerVid && (n.play_count_reduced || n.profile_reel_node?.play_count_reduced)) put(rec(innerVid), 'playsText', n.play_count_reduced || n.profile_reel_node.play_count_reduced);
    if (n.play_count_reduced && n.node?.short_form_video_context) { const v = n.node.short_form_video_context; if (v.video?.id) put(rec(v.video.id), 'playsText', n.play_count_reduced); }
    for (const k in n) walk(n[k], depth + 1);
  };
  for (const s of blobs) { try { walk(JSON.parse(s.textContent), 0); } catch { /* not data */ } }
  return {
    state: 'ready', where: location.href, title: document.title,
    loginWall: /\\/login/.test(location.pathname) || /You must log in|Log in to continue|log in to see/i.test(text.slice(0, 1500)),
    notFound: /This content isn.t available|This page isn.t available/i.test(text.slice(0, 1500)),
    found: [...byId.values()],
  };
`;

let page = { state: 'loading' };
for (let i = 0; i < 40; i++) {
  await sleep(500);
  try { page = await browser.inPage(READ); } catch { page = { state: 'loading' }; }
  if (page.state === 'ready' && (page.found.some(v => v.seconds != null) || page.loginWall || page.notFound) && i > 8) break;
}
const signedIn = (await browser.cookieNames('https://www.facebook.com/')).includes('c_user');

// Only what is clearly a video of this page or search: it needs a length, and a Reel or a title or a play count.
const usable = (page.found || []).filter(v => v.seconds != null && !v.live && (v.reel || v.title || v.plays != null || v.playsText));
if (!usable.length) {
  if (page.state !== 'ready') console.error('Facebook did not finish loading.');
  else if (how === 'search') {
    console.error(signedIn
      ? 'Signed in, but no videos could be read from the search page.'
      : 'Facebook only shows video search to a signed-in browser. Run this with --signin and sign in yourself, or read a public Page instead, which works signed out:\n'
        + '  node facebook-search.mjs --page NatGeoTV');
  } else {
    console.error(page.notFound ? `Facebook has no public Page called ${pageName}.` : `No ${tab} could be read from ${pageName}'s page${signedIn ? '' : ' (not signed in)'}.`);
  }
  await browser.quit(page.state !== 'ready' ? 15 : how === 'search' ? (signedIn ? 14 : 12) : page.notFound ? 13 : 14);   // the numbers are explained in browser.mjs
}

// ---------- index entries ----------

const now = new Date().toISOString();
// "120" or "1.2K", the way Facebook rounds a count, as a number; null when it said nothing.
const rounded = t => { const m = /^([\d.,]+)\s*([KMB])?$/i.exec(String(t ?? '').trim()); return m ? Math.round(Number(m[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1)) : null; };
const entries = usable.sort((a, b) => a.order - b.order).slice(0, max).map(v => {
  const upright = v.width && v.height ? v.height > v.width : !!v.reel;
  const plays = typeof v.plays === 'number' ? v.plays : null;
  return {
    key: `facebook:${v.id}`,
    platform: 'facebook',
    id: v.id,
    kind: v.reel || upright ? 'short' : 'video',
    url: v.url || `https://www.facebook.com/${v.reel ? 'reel/' : 'watch/?v='}${v.id}`,
    title: v.title || '',                           // a Reel has a caption, not a title
    author: v.author || (pageName || ''),
    authorId: v.authorId || '',
    seconds: Math.round(v.seconds),
    live: false,
    views: plays != null ? `${plays.toLocaleString('en-US')} plays` : v.playsText ? `${v.playsText} plays` : '',
    plays,
    likes: typeof v.likes === 'number' ? v.likes : null,          // every kind of reaction, counted together
    comments: typeof v.comments === 'number' ? v.comments : null,
    shares: rounded(v.sharesText),
    published: v.time ? new Date(v.time * 1000).toISOString().slice(0, 10) : '',
    width: v.width ?? null,
    height: v.height ?? null,
    thumbnail: v.thumbnail || '',                   // a signed address that stops working after a while
    embeddable: v.embeddable ?? null,               // Facebook's own word on whether its player may show it elsewhere
    foundBy: [{ how, query, at: now, signedIn }],
    playable: null,                                 // not known until a player has actually tried it
  };
});

const { added, total } = await mergeIntoIndex(entries);
console.log(`Facebook ${how} ${query} · signed in: ${signedIn ? 'yes' : 'no'} · ${entries.length} entries (${added} new) · index now holds ${total}`);
for (const e of entries) {
  const embed = e.embeddable === false ? 'no-embed' : e.embeddable === true ? 'embed ok' : '   ?    ';
  console.log(`${e.kind === 'short' ? 'reel ' : 'video'}  ${e.id.padEnd(17)}  ${clock(e.seconds)}  ${e.published || '          '}  ${embed}  ${clip(e.title.replace(/\s+/g, ' '), 46)}  ${e.views}`);
}
printFeedHint(query);
console.log('  (Facebook videos only play in the shell: add &shell=1 and open it with shell.cmd)');
await browser.quit(0);
