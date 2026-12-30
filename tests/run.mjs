// Runs the checks.
//
//   node tests/run.mjs                  the server checks: no window, no player, nothing outside this computer
//   node tests/run.mjs app              the app checks: a muted copy of the app in the background, playing a few YouTube videos
//   node tests/run.mjs all              both
//   node tests/run.mjs app directory    only the app checks whose file name has "directory" in it
//   ... --force                         run the app checks although the hourly limit is used up
//
// The app checks play real YouTube videos, so they are limited to a few runs an hour: checks that run
// in a loop are how a platform comes to turn a computer away. TikTok and Facebook are never contacted
// by either kind (tests/lib/harness.mjs says how that is made sure of). README.md has the rules.

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startApp, startServer, tally } from './lib/harness.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const words = process.argv.slice(2).filter(a => !a.startsWith('--'));
const force = process.argv.includes('--force');
const which = ['server', 'app', 'all'].includes(words[0]) ? words.shift() : 'server';
const only = words[0] || '';

const APP_RUNS_AN_HOUR = 4;
const MINUTES_A_FILE = 6;   // a file that has not finished by then is stuck: it is stopped and counted as failed
const home = join(tmpdir(), 'webwalk-tests');
mkdirSync(home, { recursive: true });

// The hourly limit on the app checks, kept in a small file beside the scratch folders.
const runsFile = join(home, 'app-runs.json');
function appRunAllowed() {
  let runs = [];
  try { runs = JSON.parse(readFileSync(runsFile, 'utf8')); } catch { /* none yet */ }
  runs = runs.filter(at => Date.now() - at < 3600e3);
  if (runs.length >= APP_RUNS_AN_HOUR && !force) {
    const wait = Math.ceil((3600e3 - (Date.now() - runs[0])) / 60e3);
    console.error(`The app checks have run ${runs.length} times in the last hour, which is the limit: they play real YouTube videos.\nThe next run is free in ${wait} minute${wait === 1 ? '' : 's'}. The server checks (node tests/run.mjs) have no limit. --force overrides this.`);
    return false;
  }
  writeFileSync(runsFile, JSON.stringify([...runs, Date.now()]));
  return true;
}

// Scratch folders of earlier runs are cleared away; this run gets a new one.
for (const old of readdirSync(home)) if (old.startsWith('run-')) rmSync(join(home, old), { recursive: true, force: true });
const runDir = join(home, `run-${new Date().toISOString().replace(/[:.]/g, '-')}`);

const filesOf = kind => readdirSync(join(here, kind)).filter(f => f.endsWith('.test.mjs') && f.includes(only)).sort().map(f => ({ kind, name: f.replace('.test.mjs', ''), file: join(here, kind, f) }));
const kinds = which === 'all' ? ['server', 'app'] : [which];
if (kinds.includes('app') && !appRunAllowed()) process.exit(3);

const total = { pass: 0, fail: 0, skip: 0 };
let pictures = false;
for (const kind of kinds) {
  for (const t of filesOf(kind)) {
    const test = await import(pathToFileURL(t.file));
    console.log(`\n${kind} · ${t.name}${test.about ? `: ${test.about}` : ''}`);
    const scratch = join(runDir, `${kind}-${t.name}`);
    mkdirSync(scratch, { recursive: true });
    const { count, check, skip } = tally();
    let started = null;
    try {
      started = await (kind === 'app' ? startApp : startServer)({ scratch, prepare: test.prepare, programs: test.programs, words: test.words });
      let timer = 0;
      const stuck = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`still running after ${MINUTES_A_FILE} minutes`)), MINUTES_A_FILE * 60e3); });
      try { await Promise.race([test.default({ ...started, check, skip }), stuck]); } finally { clearTimeout(timer); }
    } catch (err) {
      check(`${t.name} ran to its end`, false, err.message);
      if (/^refusing to run/.test(err.message)) { if (started) await started.stop(); console.error('\nStopped: the test copy was not proved to be cut off from the platforms, so nothing more is run.'); process.exit(2); }
    } finally {
      if (started) await started.stop().catch(() => {});
    }
    if (kind === 'app' && existsSync(join(scratch, 'pictures')) && readdirSync(join(scratch, 'pictures')).length) pictures = true;
    for (const k of Object.keys(total)) total[k] += count[k];
  }
}

console.log(`\n${total.pass} passed, ${total.fail} failed${total.skip ? `, ${total.skip} skipped` : ''}`);
if (pictures) console.log(`Pictures taken along the way: ${runDir}`);
process.exit(total.fail ? 1 : 0);
