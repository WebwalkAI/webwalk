// A link that starts the app. When the app is closed and somebody presses "Open in Webwalk" on a
// feed's page, Windows starts the app with the address webwalk://… as a word of its command line.
// This copy is started the same way: the address is there from the first moment, before there is a
// window to show it in. Nothing is played and no platform is contacted.
import { sleep } from '../lib/harness.mjs';

export const about = 'a link that starts the app: its feed is shown once the window is there';

const held = { v: 1, t: 'Came with the start', r: { sources: [{ platform: 'youtube', how: 'search', query: 'facts' }] } };
export const words = [`webwalk://open#webwalk-${Buffer.from(JSON.stringify(held)).toString('base64url')}`];

export default async function ({ call, check, page, picture }) {
  const box = () => page.run(`({ open: document.querySelector('#sharedBox').open, title: document.querySelector('#sharedTitle').textContent, sources: document.querySelectorAll('#sharedList .item').length })`);
  let b = await box();
  for (let i = 0; i < 16 && !b.open; i++) { await sleep(500); b = await box(); }
  check('the feed in the link the app was started with is shown: its name and where it reads from', b.open && b.title === 'Came with the start' && b.sources === 1, JSON.stringify(b));
  await picture('link-at-start');
  check('and nothing is added while it is only shown', (await call('GET', 'chats')).data.length === 0);
  if (!b.open) return;
  await page.run(`document.querySelector('#sharedYes').click()`);
  await sleep(2000);
  const chats = (await call('GET', 'chats')).data;
  check('saying yes adds it as a new chat with that name', chats.length === 1 && chats[0].title === 'Came with the start' && !(await box()).open, chats.map(c => c.title).join(' | '));
}
