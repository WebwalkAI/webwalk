// What the app says it is to the sites it loads (the "user agent"). The app's own name and Electron's
// are left out of it, and the page tells that it is inside the app by its own flag, not by that name.
// No video is played here.
export const about = 'what the app says it is to the sites it loads';

export default async function ({ check, page }) {
  const said = await page.run(`({ top: navigator.userAgent, frame: (() => { try { return document.querySelector('#feed').contentWindow.navigator.userAgent; } catch { return ''; } })(), hint: document.querySelector('#readHint').textContent })`);
  check('neither the app\'s name nor Electron\'s is in it', !/electron|webwalk/i.test(said.top), said.top);
  check('it is otherwise what a browser on this engine says, with the version the short way', /^Mozilla\/5\.0 \([^)]+\) AppleWebKit\/537\.36 \(KHTML, like Gecko\) Chrome\/\d+\.0\.0\.0 Safari\/537\.36$/.test(said.top), said.top);
  check('the player\'s page says the same', said.frame === said.top, said.frame);
  check('the app window still knows it is inside the app', /read inside this app/.test(said.hint), said.hint);
}
