// Who answers when Claude Code is on the computer and the person can also sign in with ChatGPT. Claude
// Code and OpenAI are both stand-ins.
import { until } from '../lib/harness.mjs';

export const about = 'Claude Code there, and ChatGPT to sign in to: who answers';

export default async function ({ call, makeChat, signIn, check }) {
  const state = async () => (await call('GET', 'model')).data;
  const lastWords = async (chat, role) => { const m = ((await call('GET', `chats/${chat}`)).data.messages || []).filter(x => x.role === role); return m.length ? m[m.length - 1] : { text: '' }; };
  const tell = async (chat, text) => { const before = ((await call('GET', `chats/${chat}`)).data.messages || []).length; await call('POST', `chats/${chat}/messages`, { text }); await until(async () => { const c = (await call('GET', `chats/${chat}`)).data; return !c.thinking && (c.messages || []).length >= before + 2; }, 20, 200); };

  let model = await state();
  check('with nobody signed in to ChatGPT, Claude Code answers', model.ok === true && model.program === 'claude' && model.name === 'Claude Code' && model.chatgpt.signedIn === false, JSON.stringify(model));
  const chat = await makeChat('Both', [{ platform: 'youtube', how: 'search', query: 'hits' }]);
  await tell(chat, 'hello');
  check('and it is Claude Code that answers a message', (await lastWords(chat, 'director')).text === 'I heard: hello', (await lastWords(chat, 'director')).text);

  await signIn();
  model = await state();
  check('once the person has signed in with ChatGPT, ChatGPT answers, at once', model.ok === true && model.program === 'chatgpt' && model.chatgpt.plan === true, JSON.stringify(model));
  await tell(chat, 'hello again');
  check('and it is given what was said before, since the conversation was Claude Code\'s', (await lastWords(chat, 'director')).text === 'ChatGPT heard: hello again (and what was said before)', (await lastWords(chat, 'director')).text);

  await call('POST', 'chatgpt/signout');
  model = await state();
  await tell(chat, 'and back');
  check('signed out of ChatGPT, Claude Code answers again, and nothing of the earlier conversation stands in its way', model.program === 'claude' && model.ok === true && (await lastWords(chat, 'director')).text === 'I heard: and back', (await lastWords(chat, 'director')).text);
}
