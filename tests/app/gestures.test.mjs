// What a click, a tap and a held press on the video do. One ordinary YouTube video is played, muted
// like every check. The presses are made up inside the page: nothing moves the person's own mouse.
import { sleep, until } from '../lib/harness.mjs';

export const about = 'on the video: a double-click, a finger\'s double tap, a held press';

const T_FULL = 'Greatest Table Tennis';

export default async function ({ trouble, makeChat, check, skip, feedDo, reopen, openChat, plays, picture }) {
  await makeChat('Gestures', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await reopen();
  await openChat('Gestures');
  if (!check('the chat opens on its first video and plays it', await plays(T_FULL), await trouble())) return;
  await sleep(2500);
  // The window of a check must never fill the person's screen: the page's own "fullscreen" state is what
  // is looked at, and the browser's is refused here whatever it would have said.
  await feedDo(`w.document.documentElement.requestFullscreen = () => Promise.reject(new Error('left out in a check'));`);

  // A press or a let-go on the layer over the video, at a place given as parts of its width and height.
  const EVENT = (type, x, y, kind) => `g.dispatchEvent(new w.PointerEvent('${type}', { pointerId: 7, pointerType: '${kind}', clientX: box.left + box.width * ${x}, clientY: box.top + box.height * ${y}, button: 0, bubbles: true }));`;
  const act = (...events) => feedDo(`const g = w.document.querySelector('#gesture'), box = g.getBoundingClientRect(); ${events.join(' ')} return w.document.querySelector('#notice').textContent;`);
  const tapOf = (x, kind) => EVENT('pointerdown', x, 0.5, kind) + EVENT('pointerup', x, 0.5, kind);
  const now = () => feedDo(`const d = w.document, b = d.body.classList, f = d.querySelector('.slide.playing iframe'); let speed = null;
    try { speed = w.YT.get(f.id).getPlaybackRate(); } catch { /* the player cannot be asked from here */ }
    return { full: b.contains('immersive'), paused: b.contains('paused'), holding: b.contains('holding'), left: b.contains('seek-left'), right: b.contains('seek-right'),
      mark: getComputedStyle(d.querySelector('#notice')).display !== 'none' ? d.querySelector('#notice').textContent : '', at: Number(d.querySelector('#scrub').getAttribute('aria-valuenow')),
      chosen: d.querySelector('#rateBtn').textContent, speed, shown: !b.contains('ui-hidden'), log: (w.webwalkLog ? w.webwalkLog(12) : []).join(' | ') };`);

  // ---------- a mouse ----------
  let before = await now();
  await act(tapOf(0.15, 'mouse'), tapOf(0.15, 'mouse'));
  await sleep(600);
  let s = await now();
  check('a double-click fills the screen, also near the left edge', s.full, s.log);
  check('and it neither pauses the video nor moves it', !s.paused && !/seek to/.test(s.log) && s.at >= before.at, `${before.at} → ${s.at}`);
  await act(tapOf(0.85, 'mouse'), tapOf(0.85, 'mouse'));
  await sleep(600);
  check('a second double-click, near the right edge, goes back to the window', !(await now()).full);
  await act(tapOf(0.5, 'mouse'));
  check('one click pauses', await until(async () => (await now()).paused, 4, 200));
  await act(tapOf(0.5, 'mouse'));
  check('and one more plays again', await until(async () => !(await now()).paused, 6, 200));
  await sleep(1500);

  // ---------- a finger ----------
  before = await now();
  const first = await act(tapOf(0.8, 'touch'), tapOf(0.8, 'touch'));
  s = await now();
  check('a finger\'s double tap on the right jumps ten seconds on, and says so on that side', first === '+10 s' && s.right && !s.left && s.mark === '+10 s', `${first} · ${JSON.stringify({ right: s.right, mark: s.mark })}`);
  check('the controls come up with it, so the time is seen', s.shown);
  const second = await act(tapOf(0.8, 'touch'));
  await picture('gesture-jump');
  check('a third tap right after adds ten more, and the mark says the sum', second === '+20 s', second);
  await sleep(1500);
  s = await now();
  check('the video is twenty seconds further on', s.at >= before.at + 18 && s.at <= before.at + 30, `${before.at} → ${s.at}`);
  check('it did not fill the screen and did not pause', !s.full && !s.paused);
  check('the mark goes away by itself', s.mark === '', s.mark);
  const back = await act(tapOf(0.5, 'touch'), tapOf(0.3, 'touch'));
  const l = await now();
  check('a double tap on the left jumps back, also close to the middle', back === '−10 s' && l.left && !l.right, `${back} · ${JSON.stringify({ left: l.left })}`);
  await sleep(1800);
  check('ten seconds back', (await now()).at <= s.at - 5, `${s.at} → ${(await now()).at}`);

  // ---------- a held press ----------
  await act(EVENT('pointerdown', 0.5, 0.5, 'touch'));
  await sleep(900);
  s = await now();
  check('a press held still marks "2×" for as long as it lasts', s.holding && s.mark === '2×', JSON.stringify({ holding: s.holding, mark: s.mark }));
  if (s.speed === null) skip('the player plays at twice the speed meanwhile', 'the player cannot be asked from the check');
  else check('the player plays at twice the speed meanwhile', await until(async () => (await now()).speed === 2, 4, 200), String((await now()).speed));
  check('the chosen speed is left as it was', s.chosen === '1×', s.chosen);
  await picture('gesture-held');
  await act(EVENT('pointerup', 0.5, 0.5, 'touch'));
  await sleep(900);
  s = await now();
  check('letting go ends it', !s.holding && s.mark === '', JSON.stringify({ holding: s.holding, mark: s.mark }));
  if (s.speed !== null) check('and the speed is the chosen one again', s.speed === 1, String(s.speed));
  check('a held press is not a tap: the video plays on', !s.paused && !s.full);

  // A press that moves is a swipe, as before, and never a held one.
  await act(EVENT('pointerdown', 0.5, 0.5, 'touch'), EVENT('pointermove', 0.5, 0.45, 'touch'));
  await sleep(800);
  check('a press that moves is a swipe, not a held press', !(await now()).holding);
  await act(EVENT('pointermove', 0.5, 0.5, 'touch'), EVENT('pointerup', 0.5, 0.5, 'touch'));
  await sleep(500);
}
