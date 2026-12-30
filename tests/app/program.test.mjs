// What the app window says about who answers the chat, and signing in with ChatGPT from it. Claude Code
// and OpenAI are stand-ins, the person's own browser is never opened (the harness catches what would be
// handed to it), and no video is played.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EMAIL } from '../stand-ins/openai.mjs';
import { until } from '../lib/harness.mjs';

export const about = 'the window: who answers the chat, "Continue with ChatGPT", and the line that says the plan is in use';
// Claude Code is on the computer but signed out, so at the start nobody answers.
export const prepare = ({ dataDir }) => writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({ claude: 'signedout' }));

export default async function ({ call, page, dataDir, openai, reopen, openChat, asked, picture, check }) {
  const look = () => page.run(`(() => {
    const n = document.querySelector('#modelNote'), l = document.querySelector('#planLine'), b = document.querySelector('#planBox');
    const shown = e => !!e && !e.hidden && e.getBoundingClientRect().width > 0;
    return { note: shown(n), text: n.querySelector('#modelText').textContent, button: [...n.querySelectorAll('button.gpt')].map(x => x.textContent).join('|'), code: [...n.querySelectorAll('code')].map(c => c.textContent).join('|'),
      cancel: shown(n.querySelector('#modelCancel')), line: shown(l), who: l.querySelector('#planWho').textContent, usage: shown(l.querySelector('#planUsage')) ? l.querySelector('#planUsage').href : '',
      usageWords: l.querySelector('#planUsage').textContent, change: shown(l.querySelector('#planSwitch')) ? l.querySelector('#planSwitch').textContent : '', menu: shown(l.querySelector('#planMenu')),
      box: b.open, boxTitle: b.querySelector('h2').textContent, got: b.querySelector('#planGot').textContent,
      legal: [...document.querySelectorAll('#talkPane a.legal')].filter(shown).map(a => a.textContent + ' ' + a.href).join(' | ') };
  })()`);

  // The note and the line are part of an open chat. This one has no sources, so it has no video to play.
  await call('POST', 'chats', { title: 'Quiet' });
  await reopen();
  await openChat('Quiet');
  await until(async () => (await look()).note, 10, 200);
  let v = await look();
  check('with nobody to answer, the note offers "Continue with ChatGPT" first', v.note && v.button === 'Continue with ChatGPT' && v.text.startsWith('The chat needs an AI of your own'), JSON.stringify(v));
  check('and says Claude Code is the other way, with the command that signs it in', /The other way is Claude Code, which is on this computer but not signed in/.test(v.text) && v.code === 'claude auth login', v.text);
  check('nothing is said yet about whose plan is in use', !v.line && !v.box);
  const LEGAL = 'Terms https://webwalk.ai/terms.html | Privacy https://webwalk.ai/privacy.html';
  check('the terms and the privacy page are linked under the message box before anybody answers, once each', v.legal === LEGAL, v.legal);
  await picture('nobody-answers');

  // ---------- starting the sign-in ----------
  await page.run(`document.querySelector('#modelNote button.gpt').click()`);
  const opened = await until(async () => (await asked()).browser.length > 0, 10, 200);
  const address = ((await asked()).browser[0] || '');
  check('pressing it hands OpenAI\'s sign-in page to the person\'s own browser, and opens no window of the app', opened && address.startsWith(`${openai.base}/api/accounts/authorize?`) && (await asked()).windows.length === 0, address.slice(0, 90));
  await until(async () => (await look()).cancel, 10, 200);
  v = await look();
  check('the window says it is waiting for the person in their browser, and how to stop waiting', v.note && /^Waiting for you to sign in to ChatGPT in your browser/.test(v.text) && v.cancel && !v.button, JSON.stringify(v));
  await picture('waiting-for-the-browser');

  // ---------- the person signs in (here: the stand-in sends the browser straight back) ----------
  const tab = await fetch(address);
  check('the browser tab ends on a page of Webwalk\'s that says it is signed in', /Webwalk is signed in/.test(await tab.text()));
  check('the window notices by itself and says, once, that the plan is in use', await until(async () => (await look()).box, 10, 200), JSON.stringify(await look()));
  v = await look();
  check('in the words OpenAI asks for', v.boxTitle === 'You\'re using your ChatGPT plan' && v.got === 'Got it', `${v.boxTitle} | ${v.got}`);
  await picture('plan-in-use-said-once');
  await page.run(`document.querySelector('#planGot').click()`);
  await until(async () => !(await look()).box && (await look()).line, 10, 200);
  v = await look();
  check('under the message box it says "Using ChatGPT plan", with "Manage usage" leading to ChatGPT\'s settings', v.line && v.who === 'Using ChatGPT plan' && v.usageWords === 'Manage usage' && v.usage === 'https://chatgpt.com/settings/usage', JSON.stringify(v));
  check('and the terms and the privacy page are still linked there, once each', v.legal === LEGAL, v.legal);
  check('and the note is gone', !v.note && v.menu && !v.change);
  await picture('using-chatgpt-plan');

  await reopen();
  await openChat('Quiet');
  await until(async () => (await look()).line, 10, 200);
  v = await look();
  check('opened again, the line is there and the plan is not announced a second time', v.line && v.who === 'Using ChatGPT plan' && !v.box, JSON.stringify(v));

  // ---------- signing out ----------
  await page.run(`document.querySelector('#planMenu').click()`);
  const items = await page.run(`[...document.querySelectorAll('#uiMenu button')].map(b => b.textContent)`);
  check('the account button names the account and offers to sign out', items.length === 1 && items[0] === `Sign out of ChatGPT (${EMAIL})`, items.join(' | '));
  await page.run(`document.querySelector('#uiMenu button').click()`);
  check('signing out brings the note back and takes the line away', await until(async () => { const s = await look(); return s.note && !s.line && s.button === 'Continue with ChatGPT'; }, 10, 200), JSON.stringify(await look()));
  check('and the permission was taken back at OpenAI', openai.seen.revoked.length === 1 && openai.seen.revoked[0].wasGood);

  // ---------- Claude Code answers ----------
  writeFileSync(join(dataDir, 'stand-in.json'), JSON.stringify({}));
  await page.run(`document.querySelector('#modelAgain').click()`);
  await until(async () => (await look()).line, 10, 200);
  v = await look();
  check('with Claude Code signed in, the line says so and still offers "Continue with ChatGPT"', v.line && !v.note && v.who === 'Using Claude Code' && v.change === 'Continue with ChatGPT' && !v.usage && !v.menu, JSON.stringify(v));
  await picture('using-claude-code');
}
