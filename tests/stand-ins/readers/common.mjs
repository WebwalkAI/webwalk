// The common part of the stand-in readers. A real reader opens a platform's page; these open nothing.
// They put known entries (../videos.mjs) into the index, recorded as found the way that was asked,
// and end the way a reader that worked does.
import { readFileSync, writeFileSync } from 'node:fs';

export const args = process.argv.slice(2);
export const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : ''; };

// `more` is what a reader also says about how it found them (the name of a channel or a playlist).
// With `end` false the script is not ended here, for a stand-in that is to end some other way.
export function standIn(entries, how, query, more = {}, end = true) {
  const file = process.env.UMANGO_INDEX;
  if (!file) { console.error('stand-in reader: no index was named'); process.exit(2); }
  let index = {};
  try { index = JSON.parse(readFileSync(file, 'utf8')); } catch { /* the first read */ }
  const now = new Date().toISOString();
  for (const e of entries) index[e.key] = { ...e, foundBy: [...((index[e.key] || {}).foundBy || []), { how, query, at: now, ...more }] };
  writeFileSync(file, JSON.stringify(index));
  console.log(`stand-in: ${entries.length} videos for ${how} "${query}"`);
  if (end) process.exit(0);
}
