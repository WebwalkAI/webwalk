// The YouTube reader of a measured run: the real one (index-spike/youtube-search.mjs), reached only
// while the run may still read. Past its limit it ends the way the real reader does when YouTube turns
// a computer away, and the server then leaves YouTube alone.
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { note } from './budget.mjs';

if (!note('youtube', 'read')) { console.error('The measured run has read as much of YouTube as it may.'); process.exit(18); }
await import(pathToFileURL(join(fileURLToPath(new URL('../..', import.meta.url)), 'index-spike', 'youtube-search.mjs')).href);
