// Running Claude Code's command-line program once, with something on its input, and collecting what
// it prints. Shared by the director (director.mjs), the judge (judge.mjs) and the scout (scout.mjs).
// Claude Code is one of two ways Webwalk's AI parts can run; the other is signing in with ChatGPT
// (chatgpt.mjs), and program.mjs decides which is used.

import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Where the app keeps what it writes (chats, the judge's answers, what it knows about each source).
// UMANGO_DATA points it somewhere else, which the tests use.
export const dataDir = process.env.UMANGO_DATA || join(fileURLToPath(new URL('..', import.meta.url)), 'data');

// UMANGO_CLAUDE can point at another program (or a .mjs stand-in, used by the tests).
const COMMAND = process.env.UMANGO_CLAUDE || 'claude';

// When this server was itself started from inside a Claude Code session, that session's settings
// (its own address for the service, "minimal mode", and so on) are in the environment and would stop
// the command-line program from using its normal sign-in. They are left out.
//
// On a Mac (and Linux) there is one more thing. A program opened from the Dock or the Finder is not
// given the search path a terminal has, so "claude" would not be found even though it is installed.
// The places it is usually installed to are therefore added to the path it is looked up in.
const HOME = process.env.HOME || '';
const USUAL = process.platform === 'win32' ? [] : [`${HOME}/.local/bin`, `${HOME}/.claude/local`, '/opt/homebrew/bin', '/usr/local/bin', `${HOME}/.npm-global/bin`, `${HOME}/bin`];
function cleanEnv(extra) {
  const inside = process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT;
  const base = inside ? Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^CLAUDE/i.test(k) && k !== 'ANTHROPIC_BASE_URL')) : process.env;
  const env = { ...base, ...extra };
  if (USUAL.length) env.PATH = [...new Set([...String(env.PATH || '').split(':').filter(Boolean), ...USUAL])].join(':');
  return env;
}

// Runs a program once. Resolves with { code, out, err, ms } and, when it applies, missing (the program
// is not installed) or timedOut.
export function runProgram(command, args, input, { cwd, timeout = 90000, env = {} } = {}) {
  return new Promise(resolve => {
    const script = /\.m?js$/i.test(command);
    const started = Date.now();
    let child;
    try {
      // A script (a stand-in) is run by the program this one runs in. Inside the app's own shell that program is Electron, which has to be told to act as
      // plain Node or it would open a second app.
      child = spawn(script ? process.execPath : command, script ? [command, ...args] : args, { cwd, env: cleanEnv(script ? { ...env, ELECTRON_RUN_AS_NODE: '1' } : env), windowsHide: true });
    } catch (err) { resolve({ code: -1, out: '', err: err.message, ms: 0, missing: err.code === 'ENOENT' }); return; }
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    child.on('error', e => { clearTimeout(timer); resolve({ code: -1, out, err: e.message, ms: Date.now() - started, missing: e.code === 'ENOENT' }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, out, err, ms: Date.now() - started, timedOut }); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
export const runClaude = (args, input, options) => runProgram(COMMAND, args, input, options);

// Whether Claude Code is there and signed in. It costs nothing and sends no message.
export async function claudeState() {
  const r = await runClaude(['auth', 'status', '--json'], '', { timeout: 10000 });
  let said = null;
  try { said = JSON.parse(r.out); } catch { /* an older or different program: not JSON */ }
  return r.missing ? { ok: false, problem: 'missing' }
    : said && said.loggedIn === true ? { ok: true, problem: null }
      : said && said.loggedIn === false ? { ok: false, problem: 'signin' }
        : { ok: false, problem: 'unclear' };
}

// What went wrong, from what the program said: "signin" when it is about being signed in, else null.
export const signinProblem = said => (/authenticat|oauth|\/login|not logged in|api key|credit balance/i.test(said) ? 'signin' : null);
