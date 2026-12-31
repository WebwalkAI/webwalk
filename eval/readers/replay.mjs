// TikTok and Facebook in a measured run. Neither is ever read: TikTok turns a computer away after a
// handful of reads, and a run that is repeated would be many. A source that the development copy has
// read before (index-spike/index.json) is answered from what it found then. Any other source is
// answered "nothing found", which is said in reads.json so that the measures can leave that source
// out of the sum: a feed must not come out worse for having asked TikTok, or the improving would
// teach the app to stop asking.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeIntoIndex } from '../../index-spike/browser.mjs';
import { note } from './budget.mjs';

const norm = s => String(s || '').toLowerCase().replace(/^[#@]/, '').replace(/\s+/g, ' ').trim();

export async function replay(platform) {
  const args = process.argv.slice(2);
  const named = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const [how, query] = named('--tag') ? ['tag', named('--tag')] : named('--user') ? ['creator', named('--user')] : named('--page') ? ['page', named('--page')]
    : ['search', args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--max').join(' ')];
  let known = {};
  try { known = JSON.parse(readFileSync(join(fileURLToPath(new URL('../..', import.meta.url)), 'index-spike', 'index.json'), 'utf8')); } catch { /* no development index here */ }
  const fits = f => (how === 'page' ? f.how === 'page' && norm(f.query).split(' ')[0] === norm(query) : f.how === how && norm(f.query) === norm(query));
  const found = Object.values(known).filter(e => e.platform === platform && (e.foundBy || []).some(fits)).slice(0, 25);
  note(platform, found.length ? `answered from an earlier read: ${found.length} videos` : 'not read: nothing recorded for it', false);
  if (!found.length) { console.log('Nothing found.'); return; }
  const now = new Date().toISOString();
  await mergeIntoIndex(found.map(e => ({ ...e, foundBy: [{ how, query, at: now, signedIn: false }] })));
  console.log(`Found ${found.length} videos.`);
}
