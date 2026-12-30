// Who answers: ChatGPT or Claude Code.
//
// The director, the judge and the scout all run on an AI the person pays for themselves. There are two
// ways in. One is "Sign in with ChatGPT" (chatgpt.mjs): the person signs in at OpenAI in their browser,
// allows Webwalk to use their ChatGPT plan, and OpenAI's models are asked directly. The other is
// Anthropic's Claude Code, a command-line program the person has installed and signed in to
// (claude.mjs). ChatGPT is used when the person is signed in to it with the use of their plan allowed;
// otherwise Claude Code, when it is there and signed in. UMANGO_AI=chatgpt or UMANGO_AI=claude settles
// it whatever is there.
//
// Asking either whether it is ready costs nothing and sends no message.

import { chatgptState, onChange } from './chatgpt.mjs';
import { claudeState } from './claude.mjs';

// What the person is told about each: its name, how to sign in, and for Claude Code where it is had.
export const PROGRAMS = {
  chatgpt: { name: 'ChatGPT', signin: 'Press "Continue with ChatGPT" over the message box' },
  claude: { name: 'Claude Code', command: 'claude', signin: 'In a terminal run "claude auth login"', get: 'https://claude.com/claude-code' },
};

export const WANTED = ['chatgpt', 'claude'].includes(process.env.UMANGO_AI) ? process.env.UMANGO_AI : '';

async function choose() {
  if (WANTED === 'chatgpt') return { use: 'chatgpt', ...(await chatgptState()) };
  if (WANTED === 'claude') return { use: 'claude', ...(await claudeState()) };
  const chatgpt = await chatgptState();
  if (chatgpt.ok) return { use: 'chatgpt', ...chatgpt };
  const claude = await claudeState();
  if (claude.ok) return { use: 'claude', ...claude };
  // Nobody can answer. Signing in with ChatGPT is the first way offered; `claude` says what is in the
  // way of the other ("missing", "signin" or "unclear").
  return { use: 'chatgpt', ok: false, problem: chatgpt.problem, email: chatgpt.email, none: true, claude: claude.problem };
}

// { use: 'chatgpt' | 'claude', ok, problem, none, claude }, remembered for a minute. problem is null,
// "signin", "noplan" (signed in to ChatGPT without the use of the plan), "missing" or "unclear".
let seen = null;
export async function program(fresh = false) {
  if (!fresh && seen && Date.now() - seen.at < 60e3) return seen.state;
  const asking = choose();
  seen = { at: Date.now(), state: asking };
  return asking;
}
// After an answer that says the program is gone or signed out, and whenever the sign-in to ChatGPT
// changes, it is asked again next time.
export const forget = () => { seen = null; };
onChange(forget);
