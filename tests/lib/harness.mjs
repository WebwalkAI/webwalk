// What every test shares: starting a copy of the app that cannot disturb the person or the platforms,
// talking to it, and closing it again.
//
// A test copy is always started with
//   - its own port, data folder, index and browser profile, in a scratch folder;
//   - the stand-in readers (tests/stand-ins/readers), so no platform page is ever read;
//   - the stand-in for the Claude program (tests/stand-ins/claude.mjs) and the stand-in for OpenAI's
//     two hosts (tests/stand-ins/openai.mjs), so nobody's account is used and OpenAI is never
//     contacted. A check can ask for a copy with no Claude Code on the computer, or one in which a
//     setting says who answers (`programs` in its file). Nobody is signed in to ChatGPT at the start.
// The copy of the whole app (startApp) is also muted, stays in the background, and is started with
// TikTok and Facebook cut off: their names are made unresolvable inside it, so nothing it does can
// reach them. Only YouTube's player and pictures load.

import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startOpenAI } from '../stand-ins/openai.mjs';

export const root = fileURLToPath(new URL('../..', import.meta.url));
const standIns = join(root, 'tests', 'stand-ins');
export const sleep = ms => new Promise(r => setTimeout(r, ms));
export const until = async (test, secs = 20, every = 250) => { for (let waited = 0; waited < secs * 1000; waited += every) { if (await test()) return true; await sleep(every); } return false; };

export const SERVER_PORT = 5198, APP_PORT = 5199, PAGE_PORT = 9556, MAIN_PORT = 9231;
// The stand-in for OpenAI, and the listener a sign-in with ChatGPT comes back to in the test copy.
export const OPENAI_PORT = 5196, SIGNIN_PORT = 5197;
export const TIKTOK_AT = 'frame.webwalk.test';

// The names that are cut off inside the test copy of the app. The first rule is the proof that the
// cut-off is on: a made-up TikTok name is pointed at this computer, and reaching the test server
// through it can only work when the rules are being obeyed.
const PROBE = 'cutoff-probe.tiktok.com';
const CUT_OFF = ['tiktok.com', '*.tiktok.com', '*.tiktokcdn.com', '*.tiktokcdn-us.com', '*.tiktokcdn-eu.com', '*.tiktokv.com', '*.ttwstatic.com', '*.byteoversea.com',
  'facebook.com', '*.facebook.com', '*.facebook.net', '*.fbcdn.net', 'fb.watch', '*.fb.com', 'instagram.com', '*.instagram.com'];
const RESOLVER_RULES = [`MAP ${PROBE} 127.0.0.1`, ...CUT_OFF.map(name => `MAP ${name} ~NOTFOUND`)].join(', ');

// The test window opens behind whatever the person is doing. A window that is fully covered is
// normally treated as hidden, and a hidden page's video may not start; these keep it running as if seen.
const STAY_AWAKE = ['--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-features=CalculateNativeWinOcclusion'];

// `programs` is what a check's file may ask for: { without: ['claude'], use: 'claude' }. A program that
// is to be missing is given a name in the scratch folder that nothing has, and never anything else: a
// check cannot point the copy at a real program, nor at OpenAI.
function settings(scratch, port, programs = {}) {
  const dataDir = join(scratch, 'data'), indexFile = join(dataDir, 'index.json');
  mkdirSync(join(dataDir, 'chats'), { recursive: true });
  // The terms count as agreed to in every copy, so that no check meets the box that asks; the check of
  // that box takes this file away again in its `prepare`. The day is one no terms will ever be later than.
  writeFileSync(join(dataDir, 'agreed.json'), JSON.stringify({ terms: '9999-12-31', when: '2026-01-01T00:00:00.000Z' }));
  for (const need of ['readers/youtube-search.mjs', 'readers/tiktok-search.mjs', 'readers/facebook-search.mjs', 'claude.mjs', 'openai.mjs']) {
    if (!existsSync(join(standIns, need))) throw new Error(`the stand-in ${need} is missing: refusing to start, since the real one would be used`);
  }
  // Left out of what is handed on: anything that would point the copy at the real readers, the real
  // Claude program, OpenAI or the person's own data.
  const without = Array.isArray(programs.without) ? programs.without : [];
  const standInFor = name => (without.includes(name) ? join(scratch, `no-${name}-here`) : join(standIns, `${name}.mjs`));
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^UMANGO_/.test(k)));
  const env = { ...inherited, PORT: String(port), HOST: '127.0.0.1', UMANGO_DATA: dataDir, UMANGO_INDEX: indexFile,
    UMANGO_READERS: join(standIns, 'readers'), UMANGO_CLAUDE: standInFor('claude'), UMANGO_FRESH_HOURS: '1000',
    UMANGO_OPENAI_AUTH: `http://127.0.0.1:${OPENAI_PORT}`, UMANGO_OPENAI_API: `http://127.0.0.1:${OPENAI_PORT}/v1`, UMANGO_CHATGPT_PORT: String(SIGNIN_PORT),
    ...(['chatgpt', 'claude'].includes(programs.use) ? { UMANGO_AI: programs.use } : {}),
    // Where a shared feed's link points. An address that does not exist: a check never opens it.
    UMANGO_SHARE_PAGE: 'https://share.test/webwalk-feeds/',
    // Where the names of the videos a shared link brought are looked up: the stand-in, never YouTube.
    UMANGO_YOUTUBE_LOOKUP: `http://127.0.0.1:${OPENAI_PORT}/oembed`,
    // The name the frame around TikTok's player is served under. A made-up one that exists nowhere: in
    // the test copy of the app it is pointed at this computer, like the real one.
    UMANGO_TIKTOK_AT: TIKTOK_AT,
    // Where the cost of each question to the stand-in for OpenAI is written down, as the measuring has it.
    UMANGO_USAGE_LOG: join(dataDir, 'usage.jsonl') };
  return { dataDir, indexFile, env };
}

const caller = base => async (method, path, body) => {
  const res = await fetch(`${base}/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};
const answers = async base => { try { return (await fetch(`${base}/api/library`, { signal: AbortSignal.timeout(1500) })).ok; } catch { return false; } };

// Things most tests do through the server, whichever way it was started.
function serverTools(base) {
  const call = caller(base);
  // Makes a chat from sources and waits until its videos have been "read" and sorted.
  async function makeChat(title, sources) {
    const id = (await call('POST', 'chats', { title, recipe: { sources } })).data.id;
    await call('PATCH', `chats/${id}`, { auto: false });
    let calm = 0;
    await until(async () => { const c = (await call('GET', `chats/${id}`)).data; calm = c.busy || c.thinking || c.status ? 0 : calm + 1; return calm >= 4; }, 30, 300);
    return id;
  }
  const signal = (chat, kind, id) => call('POST', `chats/${chat}/signal`, { kind, id });
  // Signs in with ChatGPT the way a person would, with the stand-in for OpenAI as the browser's other
  // end: asks the copy to start a sign-in, opens the address it gives, and is sent back to its listener.
  // Gives back that address and what the tab would show at the end.
  async function signIn() {
    const started = (await call('POST', 'chatgpt/signin')).data;
    const tab = await fetch(started.url);
    return { url: started.url, status: tab.status, page: await tab.text() };
  }
  return { base, call, makeChat, signal, signIn };
}

// The stand-in for OpenAI, started for every test copy. A port that is taken means another run is going.
async function openAI() {
  try { return await startOpenAI(OPENAI_PORT); } catch (err) { throw new Error(`the stand-in for OpenAI could not start on port ${OPENAI_PORT} (${err.code || err.message}); is another test run still going?`); }
}

// The server alone, with no window and no player: nothing outside this computer is contacted at all.
export async function startServer({ scratch, prepare, programs }) {
  const base = `http://127.0.0.1:${SERVER_PORT}`;
  if (await answers(base)) throw new Error(`something is already answering on port ${SERVER_PORT}; is another test run still going?`);
  const { dataDir, indexFile, env } = settings(scratch, SERVER_PORT, programs);
  if (prepare) await prepare({ dataDir, indexFile });
  const openai = await openAI();
  // Everything the server prints is kept, so a check can make sure that nothing secret is in it.
  const child = spawn(process.execPath, [join(root, 'serve.mjs')], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let complaints = '', printed = '';
  child.stdout.on('data', d => { printed += d; });
  child.stderr.on('data', d => { complaints += d; printed += d; });
  if (!(await until(() => answers(base), 15))) { child.kill(); await openai.stop(); throw new Error(`the server did not start: ${complaints.slice(0, 300)}`); }
  return { ...serverTools(base), dataDir, indexFile, scratch, openai, complaints: () => complaints, printed: () => printed, stop: async () => { child.kill(); await until(async () => !(await answers(base)), 5); await openai.stop(); } };
}

// One line to a debugging port: send a command, or run a piece of script and get its value.
async function line(url, commandLine = false) {
  const ws = new WebSocket(url);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error(`no connection to ${url}`)); });
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id).res(m); waiting.delete(m.id); } };
  // A command that gets no answer (the page went away, the program closed) fails after a while
  // instead of being waited for without end.
  const fail = why => { for (const w of waiting.values()) w.rej(new Error(why)); waiting.clear(); };
  ws.onclose = () => fail('the connection to the test copy closed');
  const send = (method, params = {}) => new Promise((res, rej) => {
    if (ws.readyState !== 1) { rej(new Error('the connection to the test copy is closed')); return; }
    const i = ++seq;
    const timer = setTimeout(() => { if (waiting.delete(i)) rej(new Error(`no answer to ${method} in 30 seconds`)); }, 30000);
    waiting.set(i, { res: m => { clearTimeout(timer); res(m); }, rej: e => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, includeCommandLineAPI: commandLine });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text);
    return r.result?.result?.value;
  };
  return { send, run, close: () => ws.close() };
}

// The whole app, as the person runs it, but muted, in the background and cut off from TikTok and Facebook.
// `words` are further words for the program's command line: a check uses them to start the copy the way
// Windows starts the app for a webwalk:// address.
export async function startApp({ scratch, prepare, programs, words = [] }) {
  const base = `http://127.0.0.1:${APP_PORT}`;
  if (await answers(base)) throw new Error(`something is already answering on port ${APP_PORT}; is another test copy of the app still open?`);
  for (const port of [PAGE_PORT, MAIN_PORT]) {
    const busy = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
    if (busy) throw new Error(`port ${port} is in use; is another test copy of the app still open?`);
  }
  const electron = createRequire(import.meta.url)('electron');   // the path of the Electron program
  if (!existsSync(electron)) throw new Error('Electron is not installed here: run "npm install" first');
  const { dataDir, indexFile, env } = settings(scratch, APP_PORT, programs);
  if (prepare) await prepare({ dataDir, indexFile });
  const shots = join(scratch, 'pictures');
  mkdirSync(shots, { recursive: true });
  const openai = await openAI();
  const child = spawn(electron, [`--inspect=${MAIN_PORT}`, `--remote-debugging-port=${PAGE_PORT}`, `--user-data-dir=${join(scratch, 'profile')}`, `--host-resolver-rules=${RESOLVER_RULES}`, ...STAY_AWAKE, '.', ...words],
    { cwd: root, env: { ...env, UMANGO_MUTED: '1', UMANGO_BACKGROUND: '1' }, stdio: 'ignore' });
  // Ends the program and everything it started (its windows are processes of their own).
  const kill = () => {
    try { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else child.kill('SIGKILL'); } catch { /* already gone */ }
  };
  const gone = new Promise(res => child.once('exit', res));
  try {
    if (!(await until(() => answers(base), 30))) throw new Error('the test copy of the app did not start');
    const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${PAGE_PORT}/json`)).json(); } catch { return []; } };
    let target = null;
    await until(async () => { target = (await targets()).find(t => t.type === 'page' && t.url.includes('/app.html')); return !!target; }, 20);
    if (!target) throw new Error('the app window did not appear');
    const page = await line(target.webSocketDebuggerUrl);
    const main = await line((await (await fetch(`http://127.0.0.1:${MAIN_PORT}/json`)).json())[0].webSocketDebuggerUrl, true);

    // Inside the program: nothing may be handed to the person's own browser, and a window asked for on
    // a platform's site opens blank. What was asked for is kept, so a test can check the address.
    await main.run(`(() => {
      const { BrowserWindow, shell } = require('electron');
      globalThis.__asked = { windows: [], browser: [] };
      shell.openExternal = async url => { globalThis.__asked.browser.push(String(url)); };
      const real = BrowserWindow.prototype.loadURL;
      BrowserWindow.prototype.loadURL = function (url, ...rest) {
        if (/^(https?:\\/\\/(localhost|127\\.0\\.0\\.1)[:/]|about:)/.test(String(url))) return real.call(this, url, ...rest);
        globalThis.__asked.windows.push(String(url));
        return real.call(this, 'about:blank');
      };
      return true;
    })()`);

    // The window is listed under the address it is on its way to, before that page is there. A question
    // put to it then is put to the empty page before it, and is cut off when the real one arrives. So
    // the window is waited for.
    const ask = expression => page.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }).catch(err => ({ error: { message: err.message } }));
    const arrived = await until(async () => (await ask(`location.pathname.endsWith('/app.html') && document.readyState !== 'loading' && !!document.querySelector('#feed')`)).result?.result?.value === true, 20, 100);
    if (!arrived) throw new Error('the app window did not load its page');

    // The cut-off, proved before anything else runs. If it is not on, or the proof gives no answer, the
    // run stops here. Reaching the test server through the made-up name can only work while the rules
    // are obeyed, so one success is the whole proof, and a request that fails is tried again a few
    // times. When it never succeeds, the message says how often the server answered at its plain address
    // meanwhile, which tells a server that was not answering from rules that are off.
    // Until 2026-12-05 the proof was asked for as soon as the window was listed, and an answer that never
    // came counted as "nothing wrong". That day it was cut off at four starts in three runs: twice the
    // request failed (and the run rightly stopped), twice no answer came back.
    const proof = await ask(`(async () => {
      const reaches = url => fetch(url, { mode: 'no-cors', cache: 'no-store' }).then(() => true, () => false);
      let tries = 0, plain = 0, proved = false;
      while (!proved && tries < 5) {
        if (tries++) await new Promise(r => setTimeout(r, 500));
        proved = await reaches('http://${PROBE}:${APP_PORT}/api/library');
        if (!proved && await reaches('http://127.0.0.1:${APP_PORT}/api/library')) plain++;
      }
      if (!proved) return { why: 'the rules that cut the platforms off are not being obeyed from the test copy of the app (the made-up name failed ' + tries + ' times; the plain address answered ' + plain + ' of them)' };
      if (await reaches('https://www.tiktok.com/favicon.ico')) return { why: 'TikTok can be reached from the test copy of the app' };
      if (await reaches('https://www.facebook.com/favicon.ico')) return { why: 'Facebook can be reached from the test copy of the app' };
      return { why: '', tries, plain };
    })()`);
    const cutOff = proof.result?.result?.value;
    if (!cutOff || typeof cutOff.why !== 'string') throw new Error(`refusing to run: the cut-off could not be proved, because the app window gave no answer (${proof.error?.message || proof.result?.exceptionDetails?.text || 'nothing came back'})`);
    if (cutOff.why) throw new Error(`refusing to run: ${cutOff.why}`);
    if (cutOff.tries > 1) console.log(`  note  the cut-off was proved at try ${cutOff.tries}; before that the made-up name failed, and the plain address answered ${cutOff.plain} of ${cutOff.tries - 1}`);

    const feedDo = code => page.run(`(() => { const w = document.querySelector('#feed').contentWindow; ${code} })()`);
    const tools = {
      ...serverTools(base), dataDir, indexFile, scratch, page, main, feedDo, openai,
      // A key pressed while the player has the keyboard, or while the app window around it has.
      key: k => feedDo(`w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }));`),
      appKey: k => page.run(`document.dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(k)}, bubbles: true }))`),
      // The app window loaded afresh, as when the person opens the app.
      reopen: async () => { await page.send('Page.navigate', { url: `http://localhost:${APP_PORT}/app.html?shell=1` }); await sleep(2500); },
      openChat: title => page.run(`[...document.querySelectorAll('#chats .pick')].find(p => p.querySelector('.name').textContent === ${JSON.stringify(title)}).click()`),
      openList: title => page.run(`[...document.querySelectorAll('#libLists button')].find(b => b.querySelector('.name').textContent === ${JSON.stringify(title)}).click()`),
      // What the player says is on, and whether it is really playing.
      player: () => feedDo(`const d = w.document; if (!d.querySelector('#title')) return { blank: true }; const b = d.body.classList; return { title: d.querySelector('#title').textContent, playing: !!d.querySelector('.slide.playing') && !b.contains('paused'), paused: b.contains('paused') };`),
      plays: (titleStart, secs = 25) => until(async () => { const p = await tools.player(); return !p.blank && p.playing && p.title.startsWith(titleStart); }, secs),
      // For saying what went wrong: the player's state and the last lines of the feed page's own log.
      trouble: async () => { try { return JSON.stringify(await tools.player()) + ' · ' + (await feedDo(`return (w.webwalkLog ? w.webwalkLog(6) : []).map(String).join(' | ');`)); } catch (err) { return err.message; } },
      // Steps through the feed until the video whose title starts this way is the one playing.
      goTo: async (titleStart, steps = 6) => {
        for (let i = 0; i < steps; i++) {
          const p = await tools.player();
          if (!p.blank && p.title.startsWith(titleStart)) break;
          await tools.key('PageDown');
          await sleep(1500);
        }
        return tools.plays(titleStart);
      },
      // The clipboard and "open in the browser" are caught inside the page, so neither is really used.
      catchLeaving: () => feedDo(`w.__copied = []; w.__opened = []; w.navigator.clipboard.writeText = async t => { w.__copied.push(t); }; w.open = (url, ...rest) => { w.__opened.push(String(url)); return null; };`),
      asked: () => main.run('globalThis.__asked'),
      closeOtherWindows: () => main.run(`require('electron').BrowserWindow.getAllWindows().filter(w => !w.webContents.getURL().includes('/app.html') && w.isVisible()).forEach(w => w.destroy())`),
      otherWindows: () => main.run(`require('electron').BrowserWindow.getAllWindows().filter(w => !w.webContents.getURL().includes('/app.html') && w.isVisible()).map(w => ({ muted: w.webContents.isAudioMuted(), focused: w.isFocused() }))`),
      audible: () => main.run(`(() => { const w = require('electron').BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/app.html')); return w ? w.webContents.isCurrentlyAudible() : null; })()`),
      picture: async name => { const file = join(shots, `${name}.png`); writeFileSync(file, Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); return file; },
      // Closes the window the way a person would, which ends the program; if it has not ended a few
      // seconds later it is ended.
      stop: async () => {
        try { await page.run(`(() => { const f = document.querySelector('#feed'); if (f) f.src = 'about:blank'; })()`); } catch { /* it is closing anyway */ }
        page.send('Page.close').catch(() => {});
        await Promise.race([gone, sleep(6000)]);
        page.close(); main.close();
        kill();
        await until(async () => !(await answers(base)), 5);
        await openai.stop();
      },
    };
    return tools;
  } catch (err) { kill(); await openai.stop(); throw err; }
}

// Counting what passed. A check that cannot be made (a video that is gone, say) is skipped out loud.
export function tally() {
  const count = { pass: 0, fail: 0, skip: 0 };
  const check = (name, ok, more = '') => { console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${more && !ok ? `  — ${more}` : ''}`); ok ? count.pass++ : count.fail++; return !!ok; };
  const skip = (name, why) => { console.log(`  skip  ${name}  — ${why}`); count.skip++; };
  return { count, check, skip };
}
