// Stands in for the Claude Code program (the app is pointed at it with UMANGO_CLAUDE), so that the
// tests never use anybody's account and always get the same answers.
//
//   asked whether it is signed in:  yes
//   as the judge:                   "cannot tell" to every question about every video
//   as the scout (web search on):   no accounts found
//   as the director:                repeats what was said, and changes nothing
//
// stand-in.json in the data folder changes that for the checks that need it:
//   { "claude": "signedout" }                        it says it is not signed in
//   { "judge": { "no": ["Song"], "yes": ["Hits"] } } the judge answers no about a video whose line has
//                                                    one of the first words, yes for one of the second;
//                                                    with "wait": 5000 it takes five seconds over it
//   { "judge": { "first": 3 } }                      the judge answers for the first three videos of each
//                                                    round and leaves the others out of its answer
//   { "offers": [{ "label": "..", "say": ".." }] }   the director offers these next steps
//   { "recipe": { .. } }                             told "build it", the director answers with this recipe
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
let mode = '', how = {};
try { how = JSON.parse(readFileSync(join(process.env.UMANGO_DATA || '.', 'stand-in.json'), 'utf8')) || {}; mode = how.claude || ''; } catch { /* as it comes */ }
if (args.join(' ').startsWith('auth status')) { console.log(JSON.stringify({ loggedIn: mode !== 'signedout' })); process.exit(0); }
if (mode === 'signedout') { console.log(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'Not logged in · Please run /login' })); process.exit(1); }

let input = '';
for await (const chunk of process.stdin) input += chunk;
const out = answer => console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, duration_api_ms: 1, result: '', structured_output: answer }));

if (/^Questions:/.test(input)) {
  const questions = (input.match(/^Q\d+\. /gm) || []).length;
  const videos = (input.split(/^Videos:$/m)[1] || '').split('\n').filter(l => /^\d+\. /.test(l));
  const has = (line, words) => (Array.isArray(words) ? words : []).some(w => line.includes(w));
  const said = line => (has(line, (how.judge || {}).no) ? 'n' : has(line, (how.judge || {}).yes) ? 'y' : 'u');
  if ((how.judge || {}).wait > 0) await new Promise(done => setTimeout(done, Math.min(20000, how.judge.wait)));
  const first = Number.isInteger((how.judge || {}).first) ? how.judge.first : videos.length;
  out({ answers: videos.slice(0, first).map((line, i) => ({ n: i + 1, a: Array(questions).fill(said(line)) })) });
} else if (args.includes('WebSearch')) {
  out({ handles: [] });
} else {
  const said = input.split(/The (?:person|app) says[^\n]*\n/)[1] || '';
  out({ reply: `I heard: ${said.trim().slice(0, 60)}`, title: null, recipe: /^build it/.test(said.trim()) && how.recipe ? how.recipe : null, scout: null, offers: Array.isArray(how.offers) ? how.offers : [] });
}
