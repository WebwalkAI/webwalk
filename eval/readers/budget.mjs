// The count of what a measured run has read, kept in reads.json in the run's folder (WEBWALK_EVAL_DIR).
// The readers in this folder are the only way a measured copy of the server reaches a platform, so the
// limit on reading is kept here, in the program, and not in anybody's good intentions.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = join(process.env.WEBWALK_EVAL_DIR || '.', 'reads.json');
const read = () => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return { left: 0, done: [] }; } };

// Says what is being read and whether it may be. `counts` is false for a read that reaches no platform.
// A read of playlists is the page that lists them and one page for each of the first three: four.
export function note(platform, how, counts = true) {
  const book = read();
  const args = process.argv.slice(2).filter((a, i, all) => a !== '--max' && all[i - 1] !== '--max').join(' ');
  if (counts && book.left <= 0) { book.done.push({ platform, args, how: 'refused: the run has read as much as it may' }); writeFileSync(file, JSON.stringify(book)); return false; }
  const pages = process.argv.includes('--playlists') ? 4 : 1;
  if (counts) book.left -= pages;
  book.done.push({ platform, args, how, ...(counts ? { pages } : {}) });
  writeFileSync(file, JSON.stringify(book));
  return true;
}
