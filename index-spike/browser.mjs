// The common part of an index prototype: opens the indexer's own browser, lets a script read a page in
// it, and merges what was found into index.json. tiktok-search.mjs uses it; youtube-search.mjs was
// written first and still carries its own copy of the same steps.
//
// The browser runs on a profile of its own (separate from your normal browser and from the shell
// window), so a sign-in you do in it stays in it. These scripts never type, click or sign in; they
// load a page and read what the platform sent to it.
//
// When a reader cannot do its job it ends with a number that says why, so the app can say it in plain
// words: 10 the platform asked to confirm a person is there, 11 it turned the request away, 12 it wants
// a choice or a sign-in first, 13 nothing by that name exists, 14 no videos came back, 15 the page did
// not finish loading, 16 no browser on this computer, 17 the reading browser is already open in a window,
// 18 the platform answered but is turning this computer away for now ("not available").

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const PORT = 9334;
export const sleep = ms => new Promise(r => setTimeout(r, ms));

const engine = [
  join(process.env.ProgramFiles || '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] || '', 'Microsoft/Edge/Application/msedge.exe'),
].find(p => existsSync(p));
const profile = join(process.env.LOCALAPPDATA || here, 'UmangoIndexer');

// Signing in is the user's own step, in an ordinary window with no script attached to it.
export function openForSignIn(address, name) {
  if (!engine) { console.error('Neither Chrome nor Edge was found in its usual place.'); process.exit(16); }
  spawn(engine, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', address], { detached: true, stdio: 'ignore' }).unref();
  console.log(`A ${name} window opened on the indexer's profile. Sign in there yourself, close the window, then run the search again.`);
  process.exit(0);
}

const ask = async path => { try { return await (await fetch(`http://127.0.0.1:${PORT}${path}`)).json(); } catch { return null; } };

// Starts the reading browser and returns the page to read in.
//
// Run by hand, its window opens like any other. That is a nuisance when the app reads by itself: once
// the computer has been left alone for a few minutes (someone watching videos, say), Windows lets a new
// window come to the front and take the keyboard. So the app sets UMANGO_QUIET=1, and then the browser
// is started with no window at all and asked for one that is minimised and in the background. It is
// still an ordinary browser window with a button on the taskbar; it just never comes to the front.
export async function startBrowser() {
  if (!engine) { console.error('Neither Chrome nor Edge was found in its usual place.'); process.exit(16); }
  const quiet = process.env.UMANGO_QUIET === '1';
  const flags = [`--user-data-dir=${profile}`, `--remote-debugging-port=${PORT}`, '--remote-allow-origins=*', '--no-first-run', '--no-default-browser-check'];
  spawn(engine, quiet ? [...flags, '--no-startup-window'] : [...flags, '--window-size=1100,800', 'about:blank'], { detached: true, stdio: 'ignore' }).unref();

  let target = null;
  if (quiet) {
    let browser = null;
    for (let i = 0; i < 40 && !browser; i++) { browser = await ask('/json/version'); if (!browser) await sleep(250); }
    if (browser) {
      const ws = new WebSocket(browser.webSocketDebuggerUrl);
      await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('could not connect to the browser')); });
      let seq = 0;
      const waiting = new Map();
      ws.onmessage = e => { const m = JSON.parse(e.data); if (waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } };
      const send = (method, params = {}) => new Promise(res => { const i = ++seq; waiting.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
      const windowFor = more => send('Target.createTarget', { url: 'about:blank', newWindow: true, ...more });
      let made = await windowFor({ background: true, windowState: 'minimized', width: 1100, height: 800 });
      if (made.error) made = await windowFor({ width: 1100, height: 800 });   // a browser too old to do that: an ordinary window
      if (made.result) target = ((await ask('/json')) || []).find(t => t.id === made.result.targetId) || null;
      if (!target) await send('Browser.close');   // never leave a browser running that has no window to close
      ws.close();
    }
  } else {
    for (let i = 0; i < 40 && !target; i++) {
      target = ((await ask('/json')) || []).find(t => t.type === 'page') || null;
      if (!target) await sleep(250);
    }
  }
  if (!target) {
    console.error('Could not reach the browser. If an indexer window is still open (for example from --signin), close it and run this again.');
    process.exit(17);
  }
  return target;
}

// Opens the browser and returns the handles a script needs. `watch` is called for every network
// response the page receives, before the page is asked to load anything.
//
// There are two places the page can be. Run by hand or by the plain server, this script starts a
// browser and talks to it over a socket. Started by the app's own shell (shell/main.mjs, which sets
// UMANGO_SHELL=1), there is no browser to start: the shell owns a hidden window, and the same commands
// travel to it as messages between the two programs. Everything after this function is the same.
export async function openBrowser({ watch } = {}) {
  let seq = 0;
  const waiting = new Map();
  const got = m => {
    if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
    else if (m.method === 'Network.responseReceived' && watch) watch({ id: m.params.requestId, url: m.params.response.url, status: m.params.response.status });
  };
  let post;
  // The number the script asked to end with, once it has. A command is answered only while the browser
  // is there, and a script left waiting for an answer that never comes is ended by Node itself with
  // the number 13, which among the readers means "nothing by that name exists". So when the browser
  // goes away, the script ends here: with its own number when it was closing anyway, and otherwise as
  // a read that did not finish loading (15).
  let ending = null;
  if (process.env.UMANGO_SHELL === '1' && process.send) {
    process.on('message', got);
    process.on('disconnect', () => process.exit(1));   // the app was closed in the middle of a read
    post = m => process.send(m);
  } else {
    const target = await startBrowser();
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('could not connect to the browser')); });
    ws.onmessage = e => got(JSON.parse(e.data));
    ws.onclose = () => process.exit(ending ?? 15);
    post = m => ws.send(JSON.stringify(m));
  }
  const send = (method, params = {}) => new Promise(res => { const i = ++seq; waiting.set(i, res); post({ id: i, method, params }); });
  if (watch) await send('Network.enable');

  return {
    go: url => send('Page.navigate', { url }),
    // Runs a snippet in the page and returns its value. The snippet is a function body.
    inPage: async body => {
      const r = await send('Runtime.evaluate', { expression: `(() => { ${body} })()`, returnByValue: true });
      if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
      return r.result?.result?.value;
    },
    // The body of a response the page received, parsed if it is JSON, otherwise null.
    bodyOf: async id => {
      const r = await send('Network.getResponseBody', { requestId: id });
      try { return JSON.parse(r.result.base64Encoded ? Buffer.from(r.result.body, 'base64').toString('utf8') : r.result.body); } catch { return null; }
    },
    // The names (never the contents) of the cookies the browser holds for an address. A platform's
    // session cookie being there is the dependable sign of being signed in.
    cookieNames: async url => {
      const r = await send('Network.getCookies', { urls: [url] });
      return (r.result?.cookies || []).filter(c => c.value).map(c => c.name);
    },
    // The browser is asked to close and given two seconds to say so; it does not always answer.
    quit: async code => { ending = code; try { await Promise.race([send('Browser.close'), new Promise(res => setTimeout(res, 2000))]); } catch { /* already gone */ } process.exit(code); },
  };
}

// Merges entries into index.json. An entry found again keeps its history of how it was found and
// whatever was learned about whether it plays.
export async function mergeIntoIndex(entries) {
  const file = process.env.UMANGO_INDEX || join(here, 'index.json');   // the app says where its index is kept
  let index = {};
  try { index = JSON.parse(await readFile(file, 'utf8')); } catch { /* first run */ }
  let added = 0;
  for (const e of entries) {
    const old = index[e.key];
    if (old) {
      // A later read may know less about a video than an earlier one did (a different page shows
      // different details), so an empty value never replaces a known one.
      const merged = { ...old };
      for (const [k, v] of Object.entries(e)) if (!(v === null || v === undefined || v === '') || merged[k] === undefined) merged[k] = v;
      merged.foundBy = [...(old.foundBy || []), ...e.foundBy].slice(-10);
      merged.playable = old.playable ?? null;
      index[e.key] = merged;
    } else { index[e.key] = e; added++; }
  }
  await writeFile(file, JSON.stringify(index, null, 2));
  return { added, total: Object.keys(index).length };
}

export const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n));
export const clock = s => (s == null ? '  ?  ' : `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`.padStart(5));

export function printFeedHint(query) {
  console.log('\nSwipe through these (with the local server running):');
  console.log('  http://localhost:5173/?feed=index        whatever was read most recently');
  if (query) console.log(`  http://localhost:5173/?feed=index&q=${encodeURIComponent(query)}   this one, whenever it was run`);
}
