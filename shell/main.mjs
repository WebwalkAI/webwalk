// The app as a program of its own:  npm start
//
// One Electron process does three jobs that used to be three things:
//   - it runs the local server (serve.mjs) inside itself, where "node serve.mjs" used to;
//   - it shows the chat app in its own window, where shell.cmd used to borrow Chrome for that;
//   - it reads the platforms in a hidden window of its own, where the readers used to start Chrome.
//
// Pages from outside (the platforms' players, and the pages that are read) never get any of this
// program's powers: every window is sandboxed, has no access to Node, and may not open windows,
// download files or ask for permissions such as the camera.
//
// Settings, all optional:
//   PORT=5183               the local address the app is served on
//   UMANGO_READ_WITH=chrome keep reading with the installed Chrome (the way it worked before)
//   UMANGO_MUTED=1          the app window makes no sound (used when it is tested by script)
//   UMANGO_BACKGROUND=1     the app window opens without coming to the front (same)

import { app, BrowserWindow, dialog, Menu, session, shell } from 'electron';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { watchForUpdates } from './updates.mjs';

// The app's icon, for its windows and the taskbar. Drawn by tools/make-icon.mjs.
const ICON = fileURLToPath(new URL('../icons/icon.ico', import.meta.url));
const MAC = process.platform === 'darwin';

const PORT = Number(process.env.PORT) || 5183;
process.env.PORT = String(PORT);
process.env.HOST ||= '127.0.0.1';   // this computer only; "node serve.mjs" is still there for a phone on the Wi-Fi
const HOME = `http://localhost:${PORT}`;
const SITES = { youtube: 'https://www.youtube.com/', tiktok: 'https://www.tiktok.com/', facebook: 'https://www.facebook.com/' };

// Video may start with sound without a tap first, players inside frames included. This is the one
// setting shell.cmd existed for. It has to be said before Electron is ready, so nothing above or
// before this line may wait for anything.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// What the app says it is to every site it loads, the players and the pages that are read alike.
// Left alone, Electron puts the app's name and its own into it ("… Webwalk/0.2.1 Chrome/156.0.8078.109
// Electron/45.5.0 Safari/537.36"), and there are sites that turn such a name away or serve it less.
// So the two names are left out, and the version is given the short way browsers give it. Nothing is
// put in that is not so: the engine is this version of Chrome's. This too has to be said early.
const named = new RegExp(`\\s(?:Electron|${app.getName().replace(/[^\w-]/g, '')})/\\S+`, 'gi');
app.userAgentFallback = app.userAgentFallback.replace(named, '').replace(/(Chrome\/\d+)\.[\d.]+/, '$1.0.0.0');

// TikTok counts its player's requests by the name of the page around the player, and it refuses the
// name "localhost", which every copy of this app shares with every developer's computer (seen on
// 2026-12-11: refused from localhost, played from the same page under another name). So the frame that
// holds TikTok's player is a small page of the app's own (tiktok.html), served under a name of its
// own. That name is pointed at this computer here, inside the app only: the internet's own list of
// names is never asked for it. Rules given when the app is started (a test copy's) are kept. This too
// has to be said early. A name ending in .app or .dev cannot be used: those load over https only.
// The name is a sub-name of Webwalk's own site, kept for this alone. It must never be the site's own
// name: pointed at this computer, the site could not be reached from inside the app, and the window
// that shows the terms would find nothing. Until version 0.3.4 it was the bare "webwalk.ai", from
// before that name was ours and the site moved to it.
const TIKTOK_AT = /^[a-z0-9][a-z0-9.-]{2,60}$/.test(process.env.UMANGO_TIKTOK_AT || '') ? process.env.UMANGO_TIKTOK_AT : 'player.webwalk.ai';
process.env.UMANGO_TIKTOK_AT = TIKTOK_AT;   // serve.mjs reads it
app.commandLine.appendSwitch('host-resolver-rules', [app.commandLine.getSwitchValue('host-resolver-rules'), `MAP ${TIKTOK_AT} 127.0.0.1`].filter(Boolean).join(', '));

let main = null;

// ---------- the terms and the privacy page ----------

// Webwalk's terms of use, its privacy page and YouTube's terms are read in a window of the app, so that
// somebody asked to agree is not sent off to another program to see what they agree to. These three
// addresses are written here and nothing else is ever opened this way. The window keeps nothing (its
// storage is in memory and apart from the players' and the readers'), runs no code of the app, and
// stays on these pages: any other link in them opens in the person's own browser. There is one such
// window; a second link is shown in it.
const WORDS = ['https://webwalk.ai/terms.html', 'https://webwalk.ai/privacy.html', 'https://www.youtube.com/t/terms'];
let words = null;
function wordsWindow(address) {
  if (!WORDS.includes(address)) return;
  const quiet = process.env.UMANGO_BACKGROUND === '1';
  if (!words) {
    // These pages are only read: they are allowed nothing and nothing is downloaded from them.
    const apart = session.fromPartition('words');
    apart.setPermissionRequestHandler((contents, permission, answer) => answer(false));
    apart.on('will-download', event => event.preventDefault());
    words = new BrowserWindow({
      width: 920, height: 820, minWidth: 420, minHeight: 320, autoHideMenuBar: true, title: 'Webwalk', icon: ICON, show: false, backgroundColor: '#000000',
      webPreferences: { session: apart, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    const elsewhere = url => { if (WORDS.includes(url)) words?.loadURL(url); else if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
    words.webContents.setWindowOpenHandler(({ url }) => { elsewhere(url); return { action: 'deny' }; });
    words.webContents.on('will-navigate', (event, url) => { if (!WORDS.includes(url.replace(/#.*$/, ''))) { event.preventDefault(); elsewhere(url); } });
    words.once('ready-to-show', () => (quiet ? words.showInactive() : words.show()));
    words.on('closed', () => { words = null; });
  } else if (!quiet) { if (words.isMinimized()) words.restore(); words.focus(); }
  words.loadURL(address);
}

// ---------- the window the person uses ----------

function openApp() {
  main = new BrowserWindow({
    width: 1280, height: 860, minWidth: 560, minHeight: 420, show: false, backgroundColor: '#000000', title: 'Webwalk', icon: ICON,
    // The page draws the title bar itself (the black strip at the top of app.html); Windows only adds
    // its three buttons over the right end of it, in the colours given here.
    // On a Mac the three round window buttons sit at the left end of that strip instead, and the page
    // leaves room for them there.
    titleBarStyle: 'hidden', ...(MAC ? { trafficLightPosition: { x: 14, y: 12 } } : { titleBarOverlay: { color: '#000000', symbolColor: '#F4F4F6', height: 38 } }),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (process.env.UMANGO_MUTED === '1') main.webContents.setAudioMuted(true);
  main.once('ready-to-show', () => (process.env.UMANGO_BACKGROUND === '1' ? main.showInactive() : main.show()));
  // The window stays on the app. A link that leads elsewhere opens in the person's own browser, but
  // for the terms and the privacy page, which open in a window of the app (see wordsWindow).
  const outside = url => { if (WORDS.includes(url)) wordsWindow(url); else if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
  main.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  main.webContents.on('will-navigate', (event, url) => { if (!url.startsWith(`${HOME}/`)) { event.preventDefault(); outside(url); } });
  main.on('closed', () => { main = null; app.quit(); });
  // A link that came before the window was ready is handed over when its page is there. (The window's
  // own page, not the videos inside it: those are loading something most of the time.)
  main.webContents.on('did-start-navigation', details => { if (details.isMainFrame && !details.isSameDocument) pageThere = false; });
  main.webContents.on('did-finish-load', () => { pageThere = true; handLink(); });
  main.loadURL(`${HOME}/app.html?shell=1`);
}

// ---------- links from outside ----------
//
// The app answers to addresses of its own kind, webwalk://, so that the public page of a shared feed
// can hand the feed over ("Open in Webwalk" there). On Windows such an address arrives as a word of
// the command line: this copy's when the link starts the app, a second copy's when the app is already
// running. On a Mac it arrives as an event.
//
// Whatever arrives is somebody else's text, and any web page can send it. Nothing is done with it here
// except passing it, capped in length, to the app window. The window shows what the feed holds and
// adds it only if the person says so, exactly as for a pasted link.
const LINK = /^webwalk:\/\/\S{1,20000}$/i;
const linkIn = words => (words || []).find(word => typeof word === 'string' && LINK.test(word)) || null;
let waitingLink = null;
// Whether the window's own page is there to take a link. This is kept here and not asked of the
// window: at the moment a window says its page has finished loading, it still calls itself loading
// (tried in Electron 45 on 2026-12-30). Until that day the window was asked, so a link that started
// the app was held back at that one moment and then waited for good: "Open in Webwalk" brought up the
// app and no feed, unless the app was already running.
let pageThere = false;
function takeLink(text) {
  if (typeof text !== 'string' || !LINK.test(text)) return;
  waitingLink = text;
  handLink();
}
function handLink() {
  if (!waitingLink || !main || main.isDestroyed() || !pageThere) return;
  const link = waitingLink;
  waitingLink = null;
  if (process.env.UMANGO_BACKGROUND !== '1') { if (main.isMinimized()) main.restore(); main.focus(); }
  main.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('webwalk-link', { detail: ${JSON.stringify(link)} }))`).catch(() => { /* the window went away */ });
}
// ---------- a newer version ----------

// What shell/updates.mjs gave back: which newer version is downloaded and ready, and a way to restart
// into it. Null until the app has started, and it stays without a version in any copy that does not
// update itself (one run from the project, a test copy, a build that is not signed).
let updates = null;
// The app window is told when a version is ready, and asks by itself when it loads (/api/update), so a
// window that was not there at that moment still learns of it.
function tellUpdate(version) {
  if (!main || main.isDestroyed() || main.webContents.isLoadingMainFrame()) return;
  main.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('webwalk-update', { detail: ${JSON.stringify(version)} }))`).catch(() => { /* the window went away */ });
}

// Only the installed app claims the address. A copy run from the project, or a test copy, must not
// point the person's computer at itself.
if (app.isPackaged) app.setAsDefaultProtocolClient('webwalk');
app.on('open-url', (event, url) => { event.preventDefault(); takeLink(url); });   // (Mac; asked for before the app is ready, or a link that starts the app is missed)

// ---------- reading the platforms ----------

// What is read is kept apart from the app window: its own cookies, kept between runs, so a platform
// sees the same returning visitor each time (TikTok turns first-time visitors away).
let readingSession = null;
function reading() {
  if (!readingSession) {
    readingSession = session.fromPartition('persist:reading');
    readingSession.setPermissionRequestHandler((contents, permission, answer) => answer(false));
    readingSession.on('will-download', event => event.preventDefault());
  }
  return readingSession;
}

// One read. `child` is a reader script (index-spike/*-search.mjs) the server has just started. It
// sends the same commands it would send to a browser of its own; here they go to a hidden window, and
// what the page reports goes back. The script still decides what to load and what to make of it.
function reader(child) {
  const win = new BrowserWindow({
    show: false, width: 1100, height: 800,
    webPreferences: { session: reading(), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.webContents.setAudioMuted(true);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const page = win.webContents.debugger;
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  const tell = message => { if (child.connected) child.send(message, () => {}); };
  // A command sent before the window has loaded anything may never be answered, so a blank page first.
  const ready = win.loadURL('about:blank').then(() => page.attach('1.3'));
  ready.catch(() => {});
  page.on('message', (event, method, params) => tell({ method, params }));
  child.on('message', async m => {
    if (!m || typeof m.method !== 'string') return;
    try {
      await ready;
      if (m.method === 'Browser.close') { close(); tell({ id: m.id, result: {} }); }
      else tell({ id: m.id, result: await page.sendCommand(m.method, m.params || {}) });
    } catch (err) { tell({ id: m.id, error: { message: String(err?.message || err) } }); }
  });
  child.once('exit', close);
}

// An ordinary, visible window on a platform, with the reader's cookies, for the person to sign in or
// answer an "are you human" check themselves. Nothing in the app touches it.
function siteWindow(address) {
  const quiet = process.env.UMANGO_BACKGROUND === '1';
  const win = new BrowserWindow({
    width: 1100, height: 800, autoHideMenuBar: true, title: 'Webwalk', icon: ICON, show: !quiet,
    webPreferences: { session: reading(), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  if (process.env.UMANGO_MUTED === '1') win.webContents.setAudioMuted(true);
  if (quiet) win.once('ready-to-show', () => win.showInactive());
  win.loadURL(address);
}
function openSite(platform) {
  if (SITES[platform]) siteWindow(SITES[platform]);
}

// The same kind of window on one video, on its own platform's site: to read the comments, follow the
// creator, or do anything else the platform offers around a video. The server makes the address from
// the video's number; it is checked once more here, and anything that is not one of the three
// platforms is not opened.
const VIDEO_SITES = ['www.youtube.com', 'www.tiktok.com', 'www.facebook.com', 'facebook.com', 'm.facebook.com', 'fb.watch'];
function openVideo(address) {
  let u = null;
  try { u = new URL(String(address)); } catch { return; }
  if (u.protocol === 'https:' && !u.username && VIDEO_SITES.includes(u.hostname)) siteWindow(u.href);
}

// ---------- the sound tracks of a YouTube video ----------

// Some videos carry several sound tracks: the original, translations ("dubbed") and spoken
// descriptions. YouTube's own site picks one by the viewer's language; its embedded player always
// plays the original and gives the page around it no call to list or choose them. Its settings menu
// does offer the choice, but the app hides that menu. So for this one thing the shell asks the player
// itself, from inside its frame. These calls are not part of what YouTube offers to embedders: if it
// changes its player they find nothing, the answer is "no tracks", and playback goes on as before.
//
// This function runs inside the player's frame. It answers only for the video it was asked about.
const IN_PLAYER = (vid, want) => {
  const p = document.querySelector('#movie_player');
  if (!p || typeof p.getAvailableAudioTracks !== 'function' || typeof p.getVideoData !== 'function') return null;
  if ((p.getVideoData() || {}).video_id !== vid) return null;
  const read = t => {
    let info = {}, tags = '', auto = false;
    try { info = t.getLanguageInfo() || {}; } catch { /* not there */ }
    try { tags = atob(String(t.getXtags() || '').replace(/-/g, '+').replace(/_/g, '/')); } catch { /* not there */ }
    try { auto = !!t.isAutoDubbed(); } catch { /* not there */ }
    const kind = /original/.test(tags) ? 'original' : /descriptive/.test(tags) ? 'descriptive' : /dubbed/.test(tags) ? 'dubbed' : 'other';
    const lang = (String(info.id || '').split('.')[0] || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 24);
    return { key: `${lang}|${kind}`, name: String(info.name || lang || 'Sound track').slice(0, 80), lang, kind, auto: auto || /dubbed-auto/.test(tags) };
  };
  let all = [];
  try { all = p.getAvailableAudioTracks() || []; } catch { /* not there */ }
  const tracks = all.map(read);
  if (want) {
    const i = tracks.findIndex(t => t.key === want);
    if (i >= 0) { try { p.setAudioTrack(all[i]); } catch { /* stays as it was */ } }
  }
  let now = '';
  try { now = read(p.getAudioTrack()).key; } catch { /* not there */ }
  let playing = false;
  try { playing = [1, 3].includes(p.getPlayerState()); } catch { /* not there */ }
  return { tracks, now, playing };
};

// The sound tracks of the video `vid` playing in the app window, after switching to the one called
// `want` if that is given. Null when no player in the window holds that video.
//
// The feed keeps several players loaded, and the same video can sit in two of them at once: the one
// on screen, and one kept ready from before (after swiping away and back, say). A player that is only
// holding a video has no tracks to list. So every player with this video is asked, and the answer is
// taken from the one that is playing, or failing that the one that lists the most tracks; a switch is
// made in that player only.
async function soundTracks(vid, want) {
  if (!main || main.isDestroyed()) return null;
  const frames = main.webContents.mainFrame.framesInSubtree.filter(f => /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//.test(f.url));
  const ask = (frame, track) => frame.executeJavaScript(`(${IN_PLAYER})(${JSON.stringify(vid)}, ${JSON.stringify(track)})`).catch(() => null);
  const better = (a, b) => !b || (a.playing !== b.playing ? a.playing : a.tracks.length > b.tracks.length);
  let best = null, holder = null;
  for (const frame of frames) {
    const answer = await ask(frame, null);
    if (answer && Array.isArray(answer.tracks) && better(answer, best)) { best = answer; holder = frame; }
  }
  if (best && want && best.tracks.length) best = (await ask(holder, want)) || best;
  return best ? { tracks: best.tracks, now: best.now } : null;
}

// ---------- the picture quality of a YouTube video ----------

// YouTube's embedded player picks the picture quality by itself, mostly by the size of the player, and
// the call it once gave embedders for asking for one does nothing any more. Its settings menu still
// has the choice, but the app hides that menu. So, as for the sound tracks, the shell asks the player
// from inside its frame. The player keeps what it was asked for and uses it for the videos that
// follow; "auto" hands the choice back to it. If YouTube changes its player this
// finds nothing, the answer is "not here", and playback goes on as before.
//
// This function runs inside the player's frame. It answers only for the video it was asked about.
const IN_PLAYER_QUALITY = (vid, want, exactly) => {
  const p = document.querySelector('#movie_player');
  if (!p || typeof p.setPlaybackQualityRange !== 'function' || typeof p.getVideoData !== 'function') return null;
  if ((p.getVideoData() || {}).video_id !== vid) return null;
  // "Up to this quality": the player plays it, or the best the video has below it. Asked for like this
  // it never stops to load, but in the middle of a video it only moves up once what it has already
  // loaded has played out, which at a low quality is a long while. Asked for one quality "exactly", it
  // throws away what it has loaded and switches at once, at the cost of some four seconds of loading
  // (both tried on 2026-12-05). So "exactly" is for the moment somebody chooses, and nothing else.
  try {
    if (want === 'auto') p.setPlaybackQualityRange('auto', 'auto');
    else if (exactly) p.setPlaybackQualityRange(want, want);
    else p.setPlaybackQualityRange('tiny', want);
  } catch { return null; }
  let preferred = '';
  try { preferred = String(p.getPreferredQuality() || ''); } catch { /* not there */ }
  return { preferred };
};

// Asks every player in the app window that holds the video `vid` for the quality `want` (a name like
// "hd1080", or "auto"). Null when no player in the window holds that video.
async function pictureQuality(vid, want, exactly) {
  if (!main || main.isDestroyed()) return null;
  const frames = main.webContents.mainFrame.framesInSubtree.filter(f => /^https:\/\/www\.youtube(-nocookie)?\.com\/embed\//.test(f.url));
  let best = null;
  for (const frame of frames) {
    const answer = await frame.executeJavaScript(`(${IN_PLAYER_QUALITY})(${JSON.stringify(vid)}, ${JSON.stringify(want)}, ${exactly === true})`).catch(() => null);
    if (answer && (!best || answer.preferred === want)) best = answer;
  }
  return best;
}

// ---------- starting ----------

async function start() {
  await app.whenReady();
  // The app window asks for nothing but full screen (for a video) and copying text.
  session.defaultSession.setPermissionRequestHandler((contents, permission, answer) => answer(['fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  session.defaultSession.on('will-download', event => event.preventDefault());
  // Installed, the app keeps everything it writes (chats, the index of videos, what the AI was asked)
  // in the user's own profile folder, never beside the program. Run from the project with "npm start"
  // it keeps using the project's folders, as before.
  if (app.isPackaged) {
    const home = join(app.getPath('userData'), 'data');
    process.env.UMANGO_DATA ||= home;
    process.env.UMANGO_INDEX ||= join(home, 'index.json');
    // No developer menu and its shortcuts in the installed app. A Mac still needs the plain ones: copy
    // and paste, quit and the window commands only work there when a menu offers them.
    Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null);
  }
  try {
    const { listening } = await import('../serve.mjs');
    await listening;
    const { useShell } = await import('../app/api.mjs');
    if (process.env.UMANGO_READ_WITH !== 'chrome') useShell({ reader, window: openSite, watch: openVideo, tracks: soundTracks, quality: pictureQuality, update: () => (updates ? updates.ready() : ''), restart: () => (updates ? updates.restart() : false) });
  } catch (err) {
    dialog.showErrorBox('Webwalk could not start', err?.code === 'EADDRINUSE'
      ? `Something else on this computer is already using the address ${HOME}. If it is another copy of this app, use that one; otherwise close it and try again.`
      : String(err?.stack || err));
    app.quit();
    return;
  }
  openApp();
  takeLink(linkIn(process.argv));   // started by a link
  updates = await watchForUpdates(app, tellUpdate);
  if (process.env.UMANGO_DIAG === '1') console.log(updates.why ? `This copy does not update itself: ${updates.why}.` : 'This copy looks for newer versions.');
}

// Opening the app a second time brings the first one to the front, and hands it the link the second
// copy was started with, if any.
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (event, words) => {
    if (main && process.env.UMANGO_BACKGROUND !== '1') { if (main.isMinimized()) main.restore(); main.focus(); }
    takeLink(linkIn(words));
  });
  start();
}
