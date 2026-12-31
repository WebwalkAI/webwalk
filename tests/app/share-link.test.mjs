// A feed shared as a link: copied from the app, opened in the app from outside, and watched on the
// public page by somebody with nothing installed. Two YouTube videos are played.
//
// The public page is the swipe page itself, loaded with the link's code after "#". Here it is loaded
// from the test copy's own server, in the app window's player frame, so the usual tools work on it.
// The address webwalk:// is never really handed to the computer: the page's way of doing that is
// swapped for one that only notes what was asked.
import { sleep } from '../lib/harness.mjs';

export const about = 'a feed shared as a link: copied from the app, opened in the app, and watched on the public page';

const T_FULL = 'Greatest Table Tennis', T_SHELF = 'Big Buck Bunny';
const PAGE = 'https://share.test/webwalk-feeds/';

export default async function ({ makeChat, call, check, page, main, feedDo, key, reopen, openChat, plays, goTo, player, trouble, picture }) {
  const chat = await makeChat('Table tennis', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  await reopen();
  await openChat('Table tennis');
  if (!check('the chat opens and plays', await plays(T_FULL), await trouble())) return;
  const link = (await call('GET', `chats/${chat}/share`)).data.link || '';
  const code = link.slice(link.indexOf('#') + 1);

  // ---------- sharing from the app ----------
  await page.run(`window.__copied = []; navigator.clipboard.writeText = async t => { window.__copied.push(t); }; true`);
  await page.run(`document.querySelector('#shareChat').click()`);
  await sleep(900);
  const shared = await page.run(`({ copied: window.__copied, toast: (document.querySelector('#uiToast') || {}).textContent || '' })`);
  check('the share button copies one thing, the link', shared.copied.length === 1 && shared.copied[0] === link && link.startsWith(`${PAGE}#webwalk-`), JSON.stringify(shared.copied).slice(0, 90));
  check('and says what the link is for', /^Link copied\./.test(shared.toast), shared.toast);

  // ---------- a link opened in the app from outside ----------
  // What Windows does when a webwalk:// address is opened while the app runs: a second copy starts and
  // hands its command line to the first. That hand-over is made here without starting anything.
  const arrive = words => main.run(`require('electron').app.emit('second-instance', {}, ${JSON.stringify(words)}); true`);
  const box = () => page.run(`({ open: document.querySelector('#sharedBox').open, title: document.querySelector('#sharedTitle').textContent, sources: document.querySelectorAll('#sharedList .item').length })`);
  const chats = async () => (await call('GET', 'chats')).data;
  await arrive(['Webwalk.exe', `webwalk://open#${code}`]);
  await sleep(1200);
  let b = await box();
  check('the feed in the link is shown first: its name and where it reads from', b.open && b.title === 'Table tennis' && b.sources >= 1, JSON.stringify(b));
  check('and nothing is added while it is only shown', (await chats()).length === 1);
  await page.run(`document.querySelector('#sharedNo').click()`);
  await sleep(400);
  check('saying no adds nothing', !(await box()).open && (await chats()).length === 1);
  await arrive(['Webwalk.exe', '--some-flag', 'https://evil.example/', 'webwalk-plain-words']);
  await arrive(['Webwalk.exe', 'webwalk://open#webwalk-thisisnotafeedatall']);
  await sleep(1200);
  check('words that are no link, and a link that holds no feed, open nothing', !(await box()).open && (await chats()).length === 1);
  await arrive(['Webwalk.exe', `webwalk://open#${code}`]);
  await sleep(1200);
  await page.run(`document.querySelector('#sharedYes').click()`);
  await sleep(2500);
  const after = await chats();
  check('saying yes adds it as a new chat with that name', after.length === 2 && after.filter(c => c.title === 'Table tennis').length === 2, after.map(c => c.title).join(' | '));

  // ---------- the public page ----------
  // (A different "n" each time: a change after "#" alone would not load the page again.)
  let n = 0;
  const show = hash => page.run(`document.querySelector('#feed').src = '/index.html?n=${++n}#' + ${JSON.stringify(hash)}; true`);
  const look = () => feedDo(`const d = w.document, up = q => { const e = d.querySelector(q); return !!e && !e.hidden && w.getComputedStyle(e).display !== 'none'; };
    return { shared: d.body.classList.contains('shared'), head: d.querySelector('#start h1').textContent, name: up('#startName') ? d.querySelector('#startName').textContent : '',
      strip: up('#strip') ? d.querySelector('#strip').textContent.replace(/\\s+/g, ' ').trim() : '', stripEnds: Math.round(d.querySelector('#strip').getBoundingClientRect().bottom), stageStarts: Math.round(d.querySelector('#stage').getBoundingClientRect().top), about: d.querySelector('#stripBrand').getAttribute('href') || '', line: up('#startMode') ? d.querySelector('#startMode').textContent : '', warn: d.querySelector('#startWarn').textContent,
      start: up('#start'), startBtn: up('#startBtn'), who: up('#startWho') ? d.querySelector('#startWho').textContent : '', grid: up('#grid'), like: up('#likeBtn'), save: up('#saveBtn'), dislike: up('#dislikeBtn'), lanes: up('#leftBtn') || up('#rightBtn'), dir: up('#dirBtn'), app: up('#appBtn'), startApp: up('#startApp'), startAppSays: d.querySelector('#startApp').textContent.trim(), first: d.querySelector('#side .ib').id, caption: d.querySelector('#title').textContent,
      panel: up('#getApp'), panelTitle: d.querySelector('#getAppTitle').textContent, panelText: d.querySelector('#getAppText').textContent, open: up('#getAppOpen'), get: up('#getAppGet'), close: up('#getAppClose'),
      paused: d.body.classList.contains('paused'), pos: d.querySelector('#pos').textContent, tab: d.title, asked: w.performance.getEntriesByType('resource').filter(e => e.name.includes('/api/')).length,
      counted: w.COUNT.asked.join(' '), counting: w.COUNT.live(), outside: w.performance.getEntriesByType('resource').filter(e => /goatcounter|script\\.google/.test(e.name)).length };`);
  // A pause asked for while a video is still buffering can take a moment to hold, so this waits for it
  // and then makes sure it stays.
  const stops = async () => { for (let i = 0; i < 12; i++) { if (!(await player()).playing) { await sleep(1200); return !(await player()).playing; } await sleep(400); } return false; };
  await show(code);
  await sleep(3000);
  let v = await look();
  check('the link opens under a heading of ours, with the feed\'s name as a name and how many videos it holds', v.shared && v.start && v.head === 'A Webwalk feed' && v.name === '“Table tennis”' && v.line === '2 videos' && v.tab === 'Webwalk feed · Table tennis', JSON.stringify({ head: v.head, name: v.name, line: v.line, tab: v.tab }));
  check('a strip along the top says whose page it is, and leads to the front page', /^Webwalk Feed “Table tennis”/.test(v.strip) && /\/index\.html\?front=1$/.test(v.about), `${v.strip} · ${v.about}`);
  check('the players get the screen under the strip, not all of it', v.stripEnds > 30 && v.stageStarts === v.stripEnds, `strip ends at ${v.stripEnds}, stage starts at ${v.stageStarts}`);
  check('there is nothing to like, save or dislike and no side lanes; the button for all the videos is there', !v.like && !v.save && !v.dislike && !v.lanes && v.dir);
  check('the page says who is showing the videos, and whose players they play in', /independent app/.test(v.who) && /own players/.test(v.who), v.who);
  check('the way into the app is named on the start screen, and is the first button beside the player', v.startApp && v.startAppSays === 'Open in Webwalk' && v.app && v.first === 'appBtn', `${v.startAppSays} · first: ${v.first}`);
  check('before a title is known the page shows none, and never the bare number of the video', v.caption === '', v.caption);
  await picture('shared-page-start');
  await feedDo(`w.document.querySelector('#startBtn').click();`);
  if (check('a tap starts the first video of the link', await plays(T_FULL), await trouble())) {
    await sleep(1500);
    await picture('shared-page-playing');
    check('the second video follows', await goTo(T_SHELF), await trouble());
    v = await look();
    check('the arrows say where in the link you are', v.pos === '2/2', v.pos);
    check('the strip stays while a video plays', /^Webwalk Feed “Table tennis”/.test(v.strip) && v.stageStarts === v.stripEnds, v.strip);

    // All the link's videos at a glance.
    const tiles = () => feedDo(`return [...w.document.querySelectorAll('#gridItems .gtile')].map(t => ({ now: t.classList.contains('now'), pic: (t.querySelector('img') || {}).src || '', name: t.querySelector('.name').textContent, num: t.querySelector('.num').textContent }));`);
    await feedDo(`w.document.querySelector('#dirBtn').click();`);
    await sleep(700);
    let g = await tiles();
    check('the grid button shows every video of the link, each with its picture, and marks the one that was playing', (await look()).grid && g.length === 2 && !g[0].now && g[1].now && g.every(t => /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\//.test(t.pic)) && g.map(t => t.num).join() === '1,2', JSON.stringify(g).slice(0, 200));
    check('a video that has played here is named on its tile', g[0].name.startsWith(T_FULL) && g[1].name.startsWith(T_SHELF), `${g[0].name} | ${g[1].name}`);
    check('the video is paused behind the grid', await stops(), JSON.stringify(await player()));
    await picture('shared-page-grid');
    await key('Escape');
    check('Esc goes back to the same video, and it plays on', !(await look()).grid && await plays(T_SHELF), await trouble());
    await key('g');
    await sleep(700);
    await feedDo(`w.document.querySelector('#gridItems .gtile').click();`);
    check('G opens the grid too, and a tile there plays its video', await plays(T_FULL) && !(await look()).grid, await trouble());
    check('and back at the last video', await goTo(T_SHELF), await trouble());

    // Going on from the last video.
    await key('PageDown');
    await sleep(1200);
    v = await look();
    check('after the last video a panel says the link has ended and what Webwalk adds', v.panel && v.panelTitle === 'That was the last video in this link' && /keeps growing/.test(v.panelText) && /desktop app/.test(v.panelText), `${v.panelTitle} · ${v.panelText}`);
    check('it offers to get Webwalk, to open the feed in it, and to go back', v.get && v.open && v.close);
    check('the video is paused behind it', await stops(), JSON.stringify(await player()));
    await picture('shared-page-end');
    await key('PageDown');
    await sleep(600);
    check('the keyboard does not move the feed while the panel is up', (await look()).panel && (await player()).title.startsWith(T_SHELF));
    await key('Escape');
    check('Esc goes back to the video, and it plays on', !(await look()).panel && await plays(T_SHELF), await trouble());
    await key('PageDown');
    check('from there the feed goes round to its first video, with no second panel', await plays(T_FULL) && !(await look()).panel, await trouble());

    // Opening the feed in the app. The page cannot see whether the app is there; it goes by whether
    // it lost the person's attention. Both cases are made here by hand.
    await feedDo(`w.__launched = []; w.__copied = []; w.__left = []; w.document.hasFocus = () => true; w.navigator.clipboard.writeText = async t => { w.__copied.push(t); }; w.autoplayTest.launch = a => { w.__launched.push(a); }; w.autoplayTest.leave = a => { w.__left.push(a); };`);
    await feedDo(`w.document.querySelector('#appBtn').click();`);
    await sleep(2900);
    v = await look();
    const launched = await feedDo(`return w.__launched;`);
    check('the button hands the app the same feed, as an address of its own kind', launched.length === 1 && launched[0] === `webwalk://open#${code}`, String(launched[0]).slice(0, 60));
    check('when the page keeps the person\'s attention, it takes the app to be missing and says so', v.panel && v.panelTitle === 'Webwalk did not open' && !v.open && v.get && v.close, `${v.panelTitle} · open:${v.open}`);
    await feedDo(`w.document.querySelector('#getAppGet').click();`);
    const left = await feedDo(`return w.__left;`);
    check('"Get Webwalk" leads to the page beside this one, told only that the visitor comes from a link', left.length === 1 && /^http:\/\/(localhost|127\.0\.0\.1):\d+\/get\.html\?from=link$/.test(left[0]), String(left[0]));
    await feedDo(`w.document.querySelector('#getAppCopy').click();`);
    await sleep(500);
    const copiedThere = await feedDo(`return { copied: w.__copied, here: w.location.href };`);
    check('the panel can copy the feed\'s link, to paste into the app', copiedThere.copied.length === 1 && copiedThere.copied[0] === copiedThere.here && copiedThere.here.endsWith(`#${code}`));
    await key('Escape');
    await sleep(500);
    await feedDo(`w.autoplayTest.launch = a => { w.__launched.push(a); w.dispatchEvent(new w.Event('blur')); };`);
    await feedDo(`w.document.querySelector('#appBtn').click();`);
    await sleep(2900);
    v = await look();
    check('when it loses the person\'s attention, it takes the app to have opened: no panel, and the video stops', !v.panel && await stops(), JSON.stringify(await player()));

    // What the page counts. In the test copy it only notes the names; nothing is sent anywhere.
    v = await look();
    check('each step is counted once, by name: opened, started, the grid, ended, the app asked for, missing, wanted, opened', v.counted === 'link-opened link-started grid-opened grid-picked link-ended app-asked app-missing get-pressed app-opened', v.counted);
    const sent = await feedDo(`return w.COUNT.address('link-opened', 'https://count.test/count', 'https://t.co');`);
    const said = [...new URL(sent).searchParams.keys()].sort().join(',');
    check('a count holds its name and the site come from, and nothing of the link', said === 'e,p,r,rnd' && !sent.includes(code.slice(8, 40)) && new URL(sent).searchParams.get('p') === 'link-opened', sent);
  }
  v = await look();
  check('the public page asked this server for nothing', v.asked === 0, String(v.asked));
  check('and in the test copy no count leaves the page', !v.counting && v.outside === 0, `counting:${v.counting} outside:${v.outside}`);

  // ---------- links that hold no videos, or nothing readable ----------
  const bare = (await call('GET', `chats/${chat}/share`)).data.code;
  await show(bare);
  await sleep(2500);
  v = await look();
  check('a bare code has no videos: the page says so and offers the app, with nothing to start', v.shared && v.panel && v.panelTitle === 'Nothing in this link plays in a browser' && !v.close && !v.startBtn, `${v.panelTitle} · close:${v.close}`);
  const odd = `webwalk-${Buffer.from(JSON.stringify({ v: 1, t: '<img src=x onerror=alert(1)>', s: ['../../etc', 'fb:1008790045035634', 'https://evil.example', 'pO9NTfmxDMM', 'pO9NTfmxDMM', 12] })).toString('base64url')}`;
  await show(odd);
  await sleep(2500);
  v = await look();
  const drawn = await feedDo(`return { imgs: w.document.querySelectorAll('#start img').length, rows: w.autoplayTest.rows.map(r => r.main) };`);
  check('only video numbers of a known shape are taken from a link, once each, and its name is shown as plain text', v.line === '1 video' && v.head === 'A Webwalk feed' && v.name === '“<img src=x onerror=alert(1)>”' && drawn.imgs === 0 && JSON.stringify(drawn.rows) === '["pO9NTfmxDMM"]', `${v.line} · ${JSON.stringify(drawn.rows)}`);
  await show('webwalk-thisisnotafeedatall');
  await sleep(2500);
  v = await look();
  check('a link that cannot be read is not shown as a feed, and the page says its videos are not the link\'s', !v.shared && /could not be read/.test(v.warn), v.warn);
  check('and it counts nothing', v.counted === '', v.counted);

  // ---------- the front page ----------
  // On its public address the page shows this where there is no feed to play. A copy on this computer
  // shows it when asked to, which is how it is looked at here.
  const front = () => feedDo(`const d = w.document, up = q => { const e = d.querySelector(q); return !!e && !e.hidden && w.getComputedStyle(e).display !== 'none'; };
    return { front: up('#front'), start: up('#start'), strip: up('#strip'), stage: up('#stage'), head: d.querySelector('#front h1').textContent, says: d.querySelector('#front').textContent, warn: up('#frontWarn'),
      frames: d.querySelectorAll('iframe').length, slides: d.querySelectorAll('.slide').length, get: d.querySelector('#front a.named').getAttribute('href'),
      players: w.performance.getEntriesByType('resource').filter(e => !e.name.startsWith(w.location.origin)).length, counted: w.COUNT.asked.join(' ') };`);
  await page.run(`document.querySelector('#feed').src = '/index.html?front=1&n=${++n}'; true`);
  await sleep(2000);
  let f = await front();
  check('with no feed to play, the page says what Webwalk is and that it is nobody else\'s', f.front && !f.start && !f.strip && !f.stage && /Webwalk feeds play here/.test(f.head) && /not affiliated with YouTube, TikTok or Facebook/.test(f.says) && !f.warn, f.head);
  check('and makes no player there: no frame, no slide, nothing fetched from a platform', f.frames === 0 && f.slides === 0 && f.players === 0, JSON.stringify({ frames: f.frames, slides: f.slides, players: f.players }));
  check('it leads to the page where Webwalk can be had, and the visit is counted by name', f.get === 'get.html' && f.counted === 'front-visit', `${f.get} · ${f.counted}`);
  await picture('front-page');
  await page.run(`document.querySelector('#feed').src = '/index.html?front=1&n=${++n}#webwalk-thisisnotafeedatall'; true`);
  await sleep(2000);
  f = await front();
  check('a link that cannot be read gets the front page there, with a line saying so, and no feed of ours in its place', f.front && f.warn && f.frames === 0, JSON.stringify({ front: f.front, warn: f.warn }));
  // The bare public address shows the page about Webwalk. A copy on this computer does the same when
  // asked to.
  await page.run(`document.querySelector('#feed').src = '/index.html?front=get&n=${++n}'; true`);
  await sleep(2000);
  const landed = await feedDo(`return { at: w.location.pathname, title: w.document.title, frames: w.document.querySelectorAll('iframe').length };`);
  check('the bare address goes on to the page where Webwalk can be had, and no player is made on the way', landed.at === '/get.html' && /^Webwalk: /.test(landed.title) && landed.frames === 0, JSON.stringify(landed));

  // ---------- the page where Webwalk can be had ----------
  // It is loaded in the same frame. Where it would send an address, a function of this check stands
  // from the first moment, so nothing leaves the test copy and the real list gets no row from here.
  await page.run(`document.querySelector('#feed').src = '/get.html?from=link&n=${++n}'; true`);
  await sleep(2000);
  await feedDo(`w.__sent = []; w.getTest.send = async what => { w.__sent.push(what); };`);
  const get = () => feedDo(`const d = w.document, up = q => { const e = d.querySelector(q); return !!e && !e.hidden && w.getComputedStyle(e).display !== 'none'; };
    return { title: d.title, picked: [...d.querySelectorAll('.pick button')].filter(b => b.getAttribute('aria-checked') === 'true').map(b => b.dataset.has).join(','),
      form: up('#list'), download: up('#download'), toSelf: up('#toSelf'), shared: w.__shared || null, mac: up('#mac'), href: d.querySelector('#download').getAttribute('href') || '', says: up('#says') ? d.querySelector('#says').textContent : '', result: d.querySelector('#result').textContent, kind: d.querySelector('#result').className,
      sent: w.__sent || [], counted: w.COUNT.asked.join(' '), counting: w.COUNT.live(), outside: w.performance.getEntriesByType('resource').filter(e => !e.name.startsWith(w.location.origin) && !e.name.startsWith('https://i.ytimg.com/vi/')).length,
      pictures: [...d.querySelectorAll('#wall img')].map(i => i.src), frames: d.querySelectorAll('iframe').length, feeds: [...d.querySelectorAll('#feeds button')].map(b => b.textContent), shown: [...d.querySelectorAll('#feeds button')].findIndex(b => b.getAttribute('aria-pressed') === 'true'),
      wish: d.querySelector('#wish q').textContent, play: d.querySelector('#playIt').getAttribute('href') || '', brand: up('#bar .brand') ? d.querySelector('#bar .brand').textContent.trim() : '' };`);
  // What "Play this feed" leads to, read the way the swipe page reads a link.
  const held = href => { try { const m = /^\.\/\?from=get#webwalk-([\w-]+)$/.exec(href); return JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8')); } catch { return {}; } };
  const type = text => feedDo(`w.document.querySelector('#email').value = ${JSON.stringify(text)}; w.document.querySelector('#list').requestSubmit();`);
  let g = await get();
  check('the page about getting Webwalk asks one question first, with no answer chosen for the visitor', /^Webwalk: /.test(g.title) && g.picked === '' && !g.form && !g.download, JSON.stringify({ picked: g.picked, form: g.form }));
  await picture('get-page');
  // The top of the page is a wall of pictures from a few ready feeds. It makes no player.
  check('the top is a wall of pictures from YouTube\'s picture server, under Webwalk\'s name, and no player is made', g.pictures.length >= 36 && g.pictures.every(src => /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/mqdefault\.jpg$/.test(src)) && g.frames === 0 && g.brand === 'Webwalk', `${g.pictures.length} pictures, ${g.frames} frames, ${g.brand}`);
  let feed = held(g.play);
  check('six ready feeds are named, and "Play this feed" is a link to the one that shows: its name, its recipe and thirty videos', g.feeds.length === 6 && g.shown === 0 && feed.v === 1 && feed.t === g.feeds[0] && Array.isArray(feed.s) && feed.s.length === 30 && feed.s.every(id => /^[\w-]{11}$/.test(id)) && feed.r.sources.length > 0, `${g.feeds.join(' | ')} · ${g.play.slice(0, 40)}`);
  await feedDo(`w.document.querySelectorAll('#feeds button')[1].click();`);
  await sleep(1600);
  g = await get();
  feed = held(g.play);
  check('a press on another feed\'s name brings its wish, its pictures and its link', g.shown === 1 && /^Desserts being made/.test(g.wish) && feed.t === g.feeds[1] && g.pictures.every(src => feed.s.includes(src.split('/')[4])), `${g.wish} · ${feed.t}`);
  const ready = g.play;
  await picture('get-page-feed');
  await feedDo(`w.document.documentElement.style.scrollBehavior = 'auto'; w.document.querySelector('#how').scrollIntoView();`);
  await sleep(2500);
  await picture('get-page-how');
  await feedDo(`w.document.querySelector('#get').scrollIntoView();`);
  await sleep(300);
  // The download is never pressed here: it would fetch the installer from GitHub.
  const INSTALLER = /^https:\/\/github\.com\/WebwalkAI\/webwalk\/releases\/download\/v[\d.]+\/Webwalk-Setup-[\d.]+\.exe$/;
  await feedDo(`w.document.querySelector('.pick [data-has="chatgpt"]').click();`);
  g = await get();
  check('somebody with ChatGPT is offered the download for Windows, told how they sign in, and not asked for an address', g.picked === 'chatgpt' && g.download && INSTALLER.test(g.href) && !g.form && /sign in with ChatGPT/.test(g.says), `${g.says} · ${g.href}`);
  await picture('get-page-download');
  await feedDo(`w.document.querySelector('.pick [data-has="claude"]').click();`);
  g = await get();
  check('so is somebody with Claude Code, told that it has to be installed', g.picked === 'claude' && g.download && !g.form && g.mac && /installed and signed in/.test(g.says), g.says);
  // A visitor on a phone: the check says that this is one, and stands in for the phone's share sheet.
  await feedDo(`w.getTest.phone = true; w.getTest.share = async what => { w.__shared = what; }; w.document.querySelector('.pick [data-has="chatgpt"]').click();`);
  g = await get();
  check('on a phone the download is not offered: the visitor is told Webwalk runs on a computer, and offered to send the page to themselves', g.toSelf && !g.download && !g.form && g.mac && /runs on a Windows computer/.test(g.says), g.says);
  await picture('get-page-phone');
  await feedDo(`w.document.querySelector('#toSelf').click();`);
  await sleep(200);
  g = await get();
  check('what is sent is the site\'s own address and nothing of the visitor, and no address is asked for', g.shared && g.shared.url === 'https://webwalk.ai/' && Object.keys(g.shared).sort().join(',') === 'text,title,url' && !g.form && g.sent.length === 0, JSON.stringify(g.shared));
  await feedDo(`w.getTest.phone = false; w.document.querySelector('.pick [data-has="claude"]').click();`);
  g = await get();
  check('and off a phone the download is back', g.download && !g.toSelf, JSON.stringify({ download: g.download, toSelf: g.toSelf }));
  await feedDo(`w.document.querySelector('#mac').click();`);
  g = await get();
  check('whoever is not on Windows is told there is no Mac version yet, and offered the list in the download\'s place', g.form && !g.download && !g.mac && /Mac is not out yet/.test(g.says), g.says);
  await feedDo(`w.document.querySelector('.pick [data-has="neither"]').click();`);
  g = await get();
  check('somebody with neither is offered the list, and told what it is for', g.picked === 'neither' && g.form && !g.download && /needs one of the two/.test(g.says), g.says);
  await type('=cmd|calc@evil');
  await sleep(300);
  g = await get();
  check('what is not an address is refused, and nothing is sent', g.kind === 'bad' && g.sent.length === 0, g.result);
  await type('  somebody@example.com ');
  await sleep(500);
  g = await get();
  check('an address is sent once, with the answer and that the visitor came from a link, and nothing else', g.sent.length === 1 && JSON.stringify(g.sent[0]) === '{"email":"somebody@example.com","has":"neither","from":"link"}', JSON.stringify(g.sent));
  check('the visitor is told they are on the list, and the form is gone', g.kind === 'good' && /on the list/.test(g.result) && !g.form, g.result);
  await picture('get-page-joined');
  check('the visit, the feed picked, the answers and the joining are counted by name; no address is', g.counted === 'get-visit get-picked get-has-chatgpt get-has-claude get-to-self get-wants-mac get-has-neither get-joined-other', g.counted);
  check('and nothing on this page was fetched from anywhere but the test copy and YouTube\'s picture server', !g.counting && g.outside === 0, `counting:${g.counting} outside:${g.outside}`);

  // One of the ready feeds, opened: the swipe page takes it as any link, and counts where it came from.
  // It is not started, so none of its videos is asked for.
  await page.run(`document.querySelector('#feed').src = '/index.html' + ${JSON.stringify(ready.slice(2))}.replace('?', '?n=${++n}&'); true`);
  await sleep(3000);
  v = await look();
  check('a ready feed opens on the swipe page as a feed of thirty videos under its own name', v.shared && v.start && v.name === '\u201CDessert Close-ups\u201D' && v.line === '30 videos', JSON.stringify({ name: v.name, line: v.line }));
  check('and the page counts that it was opened from the page where Webwalk can be had', v.counted === 'link-opened link-from-get', v.counted);

  // A link that names more videos than a link may hold: the page takes the first hundred. The numbers
  // are made up and the feed is not started, so nothing is asked for.
  const long = Buffer.from(JSON.stringify({ v: 1, t: 'A long one', r: { sources: [] }, s: Array.from({ length: 130 }, (_, i) => `manyVids${String(i).padStart(3, '0')}`) })).toString('base64url');
  await page.run(`document.querySelector('#feed').src = '/index.html?n=${++n}#webwalk-${long}'; true`);
  await sleep(3000);
  v = await look();
  check('a link that names 130 videos opens as a feed of a hundred', v.shared && v.start && v.line === '100 videos', JSON.stringify({ name: v.name, line: v.line }));
}
