// Share codes: a feed's name and recipe packed into one line of text, and opened again as somebody
// else's text.
import { FACEBOOK, FULL, TIKTOK, feedId } from '../stand-ins/videos.mjs';

export const about = 'share codes and links: made from a chat, read back, and cleaned on the way in';

const pack = held => `webwalk-${Buffer.from(JSON.stringify(held)).toString('base64url')}`;
const unpack = text => JSON.parse(Buffer.from(text.slice(text.lastIndexOf('#webwalk-') + '#webwalk-'.length), 'base64url').toString('utf8'));
const yt = query => ({ platform: 'youtube', how: 'search', query });
const PAGE = 'https://share.test/webwalk-feeds/';   // set for every test copy in lib/harness.mjs

export default async function ({ call, makeChat, check }) {
  const chat = await makeChat('Ocean life', [yt('octopus camouflage'), { platform: 'tiktok', how: 'tag', query: 'octopus' }]);
  const code = (await call('GET', `chats/${chat}/share`)).data.code || '';
  check('a chat gives a code that is one line of letters and digits', /^webwalk-[A-Za-z0-9_-]{20,}$/.test(code), code.slice(0, 40));

  const opened = await call('POST', 'shared', { code: `try this one: ${code} it is good` });
  check('the code is found inside a longer message and gives back the name and the sources', opened.status === 200 && opened.data.title === 'Ocean life' && opened.data.recipe.sources.length === 2 && opened.data.recipe.sources[0].query === 'octopus camouflage', JSON.stringify(opened.data));
  check('opening a code makes nothing: the chats are as they were', (await call('GET', 'chats')).data.length === 1);
  const held = JSON.parse(Buffer.from(code.slice('webwalk-'.length), 'base64url').toString('utf8'));
  check('nothing but the name and the recipe travels in it', JSON.stringify(Object.keys(held).sort()) === JSON.stringify(['r', 't', 'v']), Object.keys(held).join(','));

  check('text that is not a code is turned down', (await call('POST', 'shared', { code: 'hello there' })).status === 400 && (await call('POST', 'shared', { code: 'webwalk-notreallyacode' })).status === 400);
  check('a code with no usable source is turned down', (await call('POST', 'shared', { code: pack({ v: 1, t: 'Empty', r: { sources: [] } }) })).status === 400);
  const many = await call('POST', 'shared', { code: pack({ v: 1, t: 'Many', r: { sources: Array.from({ length: 30 }, (_, i) => yt(`search ${i}`)) } }) });
  check('at most twenty sources are taken from a code', many.status === 200 && many.data.recipe.sources.length === 20, String(many.data.recipe && many.data.recipe.sources.length));
  const odd = await call('POST', 'shared', { code: pack({ v: 1, t: `  A   very ${'long '.repeat(40)}name `, r: { sources: [yt('fine'), { platform: 'evilsite', how: 'search', query: 'x' }, { platform: 'youtube', how: 'run', query: 'x' }], exclude: ['A', 'a', ' b '], limits: { maxSeconds: 'lots' }, extra: 'ignored' } }) });

  // ---------- the link to watch ----------
  const mixed = await makeChat('Mixed', [yt('facts'), { platform: 'tiktok', how: 'tag', query: 'octopus' }, { platform: 'facebook', how: 'page', query: 'NatGeoTV' }]);
  const feed = (await call('GET', `chats/${mixed}/feed`)).data.rows.map(r => r.main);
  const link = (await call('GET', `chats/${mixed}/share`)).data.link || '';
  check('a chat also gives a link: the page\'s address, then "#" and a code', link.startsWith(`${PAGE}#webwalk-`) && /^[A-Za-z0-9_-]{20,}$/.test(link.slice(`${PAGE}#webwalk-`.length)), link.slice(0, 70));
  const inLink = link ? unpack(link) : {};
  check('the link holds the name, the recipe and the numbers of the videos, and nothing else', JSON.stringify(Object.keys(inLink).sort()) === JSON.stringify(['r', 's', 't', 'v']) && inLink.t === 'Mixed', Object.keys(inLink).join(','));
  check('its videos are the feed\'s own, in the feed\'s order, YouTube and TikTok', feed.includes(feedId(FACEBOOK)) && inLink.s.includes(FULL.id) && inLink.s.includes(TIKTOK.id) && JSON.stringify(inLink.s) === JSON.stringify(feed.filter(id => !id.startsWith('fb:'))), JSON.stringify(inLink.s));
  check('Facebook videos are left out of a link, since they only play in the app', !inLink.s.some(id => id.startsWith('fb:')) && inLink.s.length <= 100);
  const fromLink = await call('POST', 'shared', { code: `watch this ${link}` });
  check('a pasted link is read like a code, though its address also says "webwalk-"', fromLink.status === 200 && fromLink.data.title === 'Mixed' && fromLink.data.recipe.sources.length === 3 && !('s' in fromLink.data) && !('videos' in fromLink.data), JSON.stringify(fromLink.data).slice(0, 160));
  check('and gives the videos it names, in their order, for the new chat to start with', JSON.stringify(fromLink.data.picks) === JSON.stringify(inLink.s), JSON.stringify(fromLink.data.picks));
  check('a bare code names no videos', JSON.stringify(opened.data.picks) === '[]', JSON.stringify(opened.data.picks));
  const viaApp = await call('POST', 'shared', { code: `webwalk://open#${link.slice(link.indexOf('#') + 1)}` });
  check('so is the address the public page hands to the app', viaApp.status === 200 && viaApp.data.title === 'Mixed');
  check('reading a link makes nothing either', (await call('GET', 'chats')).data.length === 2);

  check('what a recipe cannot hold is dropped on the way in: unknown platforms, odd limits, repeats, extra fields', odd.status === 200 && odd.data.recipe.sources.length === 1 && odd.data.recipe.limits.maxSeconds === null && JSON.stringify(odd.data.recipe.exclude) === '["a","b"]' && !('extra' in odd.data.recipe) && odd.data.title.length <= 80 && !/\s{2}/.test(odd.data.title), JSON.stringify(odd.data).slice(0, 200));
}
