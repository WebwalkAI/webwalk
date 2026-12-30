// The button on the top strip that offers a newer version of the app. The test copy is not an installed
// one, so it never has a version to offer and never looks for one; the page is told of a made-up
// version, the way the app's own program tells it. No video is played here.
import { APP_PORT, sleep } from '../lib/harness.mjs';

export const about = 'a newer version of the app: offered on the top strip once it is ready';

export default async function ({ call, check, page, picture }) {
  const button = () => page.run(`(() => { const b = document.querySelector('#updateBtn'), r = b.getBoundingClientRect();
    return { shown: !b.hidden && r.width > 0, tip: b.dataset.tip, label: b.getAttribute('aria-label'), icon: !!b.querySelector('svg'), off: b.disabled, top: Math.round(r.top), left: Math.round(r.left) }; })()`);
  const say = detail => page.run(`window.dispatchEvent(new CustomEvent('webwalk-update', { detail: ${JSON.stringify(detail)} })); true`);

  const state = await call('GET', 'update');
  check('a copy that is not installed has no newer version to offer, and shows no button', state.status === 200 && state.data.ready === '' && !(await button()).shown, JSON.stringify(state.data));
  check('and cannot be told to restart into one', (await call('POST', 'update')).status === 409);
  const outside = await fetch(`http://127.0.0.1:${APP_PORT}/api/update`, { method: 'POST', headers: { origin: 'https://example.com' } });
  check('a page of another site may not ask for a restart at all', outside.status === 403, String(outside.status));

  for (const junk of ['', 'soon', '1.2', '<b>9.9.9</b>', '1.2.3 and more', { version: '1.2.3' }, null]) await say(junk);
  check('what is not a version is not offered', !(await button()).shown);

  await say('0.9.0');
  const b = await button();
  check('a version that is ready is offered by a button on the top strip, which names it', b.shown && b.icon && b.top >= 0 && b.top < 38 && b.tip === 'Version 0.9.0 is ready. Restart to update' && b.label === b.tip, JSON.stringify(b));
  // The tooltip is brought up for the picture the way a mouse over the button would.
  await page.run(`document.querySelector('#updateBtn').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' })); true`);
  await sleep(900);
  await picture('update-ready');

  // In this copy the restart is turned down. Then nothing is lost, and the person is told so.
  await page.run(`document.querySelector('#updateBtn').click(); true`);
  await sleep(900);
  const after = await page.run(`({ off: document.querySelector('#updateBtn').disabled, shown: !document.querySelector('#updateBtn').hidden, said: (document.querySelector('#uiToast') || {}).textContent || '' })`);
  check('when the restart cannot be done, the button stays and the page says the version comes at closing', !after.off && after.shown && /installed when you close/.test(after.said), JSON.stringify(after));
}
