// The box that asks for agreement to the terms before the app is used, and that a feed with no Facebook
// video in it asks Facebook for nothing. YouTube's players are loaded for one chat; no video is started.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { APP_PORT, sleep, until } from '../lib/harness.mjs';

export const about = 'the terms are agreed to before anything is opened, once; Facebook\'s script is not asked for without a Facebook video';
// Every copy starts as agreed (see the harness); this one starts as a new person's.
export const prepare = ({ dataDir }) => rmSync(join(dataDir, 'agreed.json'), { force: true });

const T_FULL = 'Greatest Table Tennis';

export default async function ({ trouble, makeChat, call, page, main, dataDir, check, feedDo, reopen, player, asked, picture }) {
  const file = join(dataDir, 'agreed.json');
  const look = () => page.run(`(() => {
    const b = document.querySelector('#termsBox'), f = document.querySelector('#feed');
    return { box: b.open, modal: b.matches(':modal'), title: b.querySelector('h2').textContent, button: b.querySelector('#termsYes').textContent,
      links: [...b.querySelectorAll('a')].map(a => a.textContent + ' ' + a.href).join(' | '), words: b.textContent.replace(/\\s+/g, ' ').trim(),
      feed: !f.hidden && !!f.getAttribute('src'), chat: new URLSearchParams(location.search).get('chat') || '', empty: !document.querySelector('#empty').hidden,
      shared: document.querySelector('#sharedBox').open };
  })()`);

  let v = await look();
  check('a new copy opens on a box that asks for agreement, over everything else', v.box && v.modal && v.button === 'Agree and continue', JSON.stringify(v));
  check('it links the terms of use, the privacy page and YouTube\'s terms',
    v.links === 'YouTube Terms of Service https://www.youtube.com/t/terms | terms of use https://webwalk.ai/terms.html | privacy page https://webwalk.ai/privacy.html', v.links);
  check('and says what YouTube asks to be said', /Webwalk uses YouTube API Services: by using Webwalk you agree to be bound by the YouTube Terms of Service\./.test(v.words) && /If you do not agree, close Webwalk\./.test(v.words), v.words);
  await picture('asked-to-agree');

  // The three links open in a window of the app, and nothing is handed to the person's own browser.
  // (In the test copy such a window opens blank; the address it was asked for is kept.)
  for (const n of [1, 2, 0]) { await page.run(`document.querySelectorAll('#termsBox a')[${n}].click()`); await sleep(500); }
  const went = await asked();
  check('a press on the terms, the privacy page or YouTube\'s terms opens it in a window of the app',
    went.windows.join(' | ') === 'https://webwalk.ai/terms.html | https://webwalk.ai/privacy.html | https://www.youtube.com/t/terms' && went.browser.length === 0, JSON.stringify(went));
  const windows = await main.run(`require('electron').BrowserWindow.getAllWindows().length`);
  check('all three in the same one window, beside the app\'s own', windows === 2, String(windows));
  check('and the box is still there, waiting for an answer', (await look()).box);

  // A chat named in the address is not opened while the box is up, and neither is a link from outside.
  const chat = await makeChat('Terms', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await page.send('Page.navigate', { url: `http://localhost:${APP_PORT}/app.html?shell=1&chat=${chat}` });
  await sleep(2500);
  v = await look();
  check('opened again with a chat in the address, the box is there and the chat is not opened', v.box && !v.feed, JSON.stringify(v));
  await page.run(`window.dispatchEvent(new CustomEvent('webwalk-link', { detail: 'webwalk-AAAAAAAAAAAA' }))`);
  await sleep(600);
  check('a link from outside is not shown yet', !(await look()).shared);

  // Esc is no answer: the first is refused, and a second one, which closes any box, brings it back.
  for (let i = 0; i < 3; i++) {
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(250);
  }
  v = await look();
  check('Esc does not get past it', v.box && v.modal && !v.feed && !existsSync(file), JSON.stringify(v));

  // ---------- agreeing ----------
  await page.run(`document.querySelector('#termsYes').click()`);
  check('pressing the button closes the box', await until(async () => !(await look()).box, 10, 200), JSON.stringify(await look()));
  const kept = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  check('and the agreement is kept in the data folder, with the day of the terms', kept.terms === (await call('GET', 'terms')).data.of && !!kept.when, JSON.stringify(kept));
  check('nothing was handed to the person\'s browser on the way', (await asked()).browser.length === 0, JSON.stringify((await asked()).browser));
  // (A chat opened from the address waits for a press before it plays, as it always did.)
  const open = await until(async () => { try { return (await look()).feed && String((await player()).title || '').startsWith(T_FULL); } catch { return false; } }, 20, 300);
  if (!check('then the chat from the address opens, with its first video in front', open, await trouble())) return;
  await picture('agreed-and-open');

  // ---------- Facebook's script ----------
  const fb = await feedDo(`const d = w.document; return { script: !!d.querySelector('script[src*="connect.facebook.net"]'), root: !!d.querySelector('#fb-root'), asked: w.performance.getEntriesByType('resource').some(e => /facebook/.test(e.name)), sdk: typeof w.FB };`);
  check('this feed has no Facebook video, and the page asked Facebook for nothing', !fb.script && !fb.root && !fb.asked && fb.sdk === 'undefined', JSON.stringify(fb));

  await reopen();
  await sleep(500);
  v = await look();
  check('opened again, the box does not come back', !v.box, JSON.stringify(v));
}
