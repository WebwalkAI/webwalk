// Nobody to answer: Claude Code is on the computer but signed out, and nobody is signed in to ChatGPT.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../lib/harness.mjs';

export const about = 'Claude Code signed out and no sign-in to ChatGPT: what is said';
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ claude: 'signedout' }));

export default async function ({ call, makeChat, check }) {
  const model = (await call('GET', 'model?fresh=1')).data;
  check('nobody answers; ChatGPT is the way named first, and Claude Code is said to be signed out', model.ok === false && model.none === true && model.program === 'chatgpt' && model.problem === 'signin' && model.claude.problem === 'signin' && /claude auth login/.test(model.claude.signin), JSON.stringify(model));
  const chat = await makeChat('Nobody', [{ platform: 'youtube', how: 'search', query: 'hits' }]);
  await call('POST', `chats/${chat}/messages`, { text: 'hello' });
  await until(async () => ((await call('GET', `chats/${chat}`)).data.messages || []).some(m => m.role === 'note'), 20, 200);
  const note = ((await call('GET', `chats/${chat}`)).data.messages || []).filter(m => m.role === 'note').pop().text;
  check('a message is answered by a note that names both ways in', /^There is nobody to answer yet\. Press "Continue with ChatGPT" over the message box, or sign in to Claude Code \(in a terminal run "claude auth login"\)/.test(note), note);
}
