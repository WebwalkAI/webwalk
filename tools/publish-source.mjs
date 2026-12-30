// Copies Webwalk's source, as it was last committed, into the folder of the public repository that
// holds the source and the releases (github.com/WebwalkAI/webwalk), so that the source of a released
// version can be read by anybody. Webwalk is under the GNU Affero General Public License, version 3.
//
//   node tools/publish-source.mjs              copies into ../webwalk-source, a clone of that repository
//   node tools/publish-source.mjs some/folder  copies into an empty folder, to look at what would go out
//
// It only copies. Committing and pushing that repository is a separate step, done on purpose:
// whatever is pushed there is public at once and stays readable for good. Commits there carry the
// name "Webwalk" and no personal address.
//
// What goes out is what git holds at the last commit, never a change that is only on this computer.
// Some files are kept back (KEPT_BACK below), and nothing is copied while a file that would go out
// holds a word from the list of what must stay out. That list is itself kept back.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, '..', 'webwalk-source'));
const REPO = 'WebwalkAI/webwalk';

// The project's working notes, one computer's settings, and the list of words that must stay out.
// A path that ends in "/" is a whole folder.
const KEPT_BACK = ['CLAUDE.md', '.claude/', 'tools/keep-out.txt'];
const keptBack = path => KEPT_BACK.some(k => (k.endsWith('/') ? path.startsWith(k) : path === k));

const git = (...words) => {
  const run = spawnSync('git', words, { cwd: root, maxBuffer: 256 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`git ${words.join(' ')} failed: ${String(run.stderr).trim()}`);
  return run.stdout;
};

// The words that must stay out: one pattern a line, a regular expression, upper and lower case alike.
// A line may end with " :: " and the files in which that pattern is allowed, each with how often.
const LIST = join(root, 'tools', 'keep-out.txt');
if (!existsSync(LIST)) throw new Error('tools/keep-out.txt is not there, so nothing can be checked. Nothing was copied.');
const rules = readFileSync(LIST, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#')).map(line => {
  const [pattern, allowed = ''] = line.split(' :: ');
  return { pattern: new RegExp(pattern, 'gi'), allowed: new Map(allowed.split(',').map(a => a.trim()).filter(Boolean).map(a => { const [file, times] = a.split('='); return [file, Number(times)]; })) };
});

const files = String(git('ls-tree', '-r', '--name-only', '-z', 'HEAD')).split('\0').filter(Boolean).filter(path => !keptBack(path));
for (const need of ['LICENSE', 'README.md', 'package.json']) if (!files.includes(need)) throw new Error(`${need} is not committed, and the source cannot go out without it. Nothing was copied.`);

// Every file is read from the commit and checked before anything is written.
const held = new Map();
const found = [];
for (const path of files) {
  const bytes = git('show', `HEAD:${path}`);
  held.set(path, bytes);
  if (bytes.includes(0)) continue;   // a picture or a font
  const text = bytes.toString('utf8');
  for (const { pattern, allowed } of rules) {
    const times = (text.match(pattern) || []).length;
    if (times > (allowed.get(path) || 0)) found.push(`${path}: ${times} of what must stay out (${pattern.source})`);
  }
}
if (found.length) throw new Error(`These files hold something that must not go public. Nothing was copied.\n  ${found.join('\n  ')}`);

// The folder: a clone of the public repository, or an empty folder to look into. Anything else is
// left alone, because what is in the folder is cleared before the copy.
mkdirSync(out, { recursive: true });
const there = readdirSync(out);
if (there.length) {
  const config = join(out, '.git', 'config');
  if (!existsSync(config) || !readFileSync(config, 'utf8').includes(REPO)) throw new Error(`${out} is neither empty nor a clone of ${REPO}. Nothing was copied.`);
  for (const name of there) if (name !== '.git') rmSync(join(out, name), { recursive: true, force: true });
}
for (const [path, bytes] of held) {
  mkdirSync(dirname(join(out, path)), { recursive: true });
  writeFileSync(join(out, path), bytes);
}

const version = JSON.parse(held.get('package.json').toString('utf8')).version;
console.log(`Copied the source of version ${version} (${files.length} files, the commit ${String(git('rev-parse', '--short', 'HEAD')).trim()}) to ${out}`);
console.log(`Kept back: ${KEPT_BACK.join(', ')}.`);
console.log('Nothing was published. Read what changed there, commit it as "Webwalk", and push when you mean it.');
