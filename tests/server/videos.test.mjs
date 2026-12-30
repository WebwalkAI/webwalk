// What the server says about each video. Nothing is played and nothing outside this computer is asked.
import { FACEBOOK, FACEBOOK_LOOKALIKE, FACEBOOK_NOT_WEB, FULL, SHELF, TIKTOK, TIKTOK_OLD, feedId } from '../stand-ins/videos.mjs';

export const about = 'counts, dates, links and pictures of videos, as the server hands them out';

export default async function ({ call, makeChat, check }) {
  const tube = await makeChat('Facts', [{ platform: 'youtube', how: 'search', query: 'facts' }]);
  const others = await makeChat('Others', [{ platform: 'tiktok', how: 'tag', query: 'octopus' }, { platform: 'facebook', how: 'page', query: 'NatGeoTV' }]);
  const today = new Date().toISOString().slice(0, 10);

  // ---------- the facts shown under a title ----------
  let meta = (await call('GET', `chats/${tube}/feed`)).data.meta || {};
  let m = meta[FULL.id] || {};
  check('YouTube video: the view count is a number', m.views === 930940, String(m.views));
  const years = (Date.now() - Date.parse(m.published)) / (365.25 * 864e5);
  check('YouTube video: "3 years ago" became a date about three years back, marked as about', m.about === true && years > 2.95 && years < 3.05, `${m.published} (${years.toFixed(2)} years)`);
  // The player says the age again from that date, in whole days. It has to come out as the words that
  // were read, at any hour of the day (it used to say "2 years ago" in the evening).
  const days = Math.floor((Date.now() - Date.parse(m.published)) / 864e5);
  check('and that date reads back as three years, whatever the hour', Math.floor(days / 365.25) === 3 && days >= 1096 && days <= 1097, `${m.published} (${days} days)`);
  check('YouTube video: its link is the watch page', m.link === `https://www.youtube.com/watch?v=${FULL.id}`, m.link);
  check('the counts say which day they are from', m.asOf === today, m.asOf);
  m = meta[SHELF.id] || {};
  check('YouTube Short: "1.2M views" is 1,200,000, and nothing is made up for the rest', m.views === 1200000 && !('published' in m) && !('likes' in m) && !('seconds' in m) && m.author === '', JSON.stringify(m));
  check('YouTube Short: its link is the Shorts page', m.link === `https://www.youtube.com/shorts/${SHELF.id}`, m.link);

  meta = (await call('GET', `chats/${others}/feed`)).data.meta || {};
  m = meta[TIKTOK.id] || {};
  check('TikTok: plays, likes, comments, shares and saves all arrive', m.views === 336600 && m.likes === 1922 && m.comments === 310 && m.shares === 45 && m.saves === 1, JSON.stringify(m));
  check('TikTok: the exact date, not marked as about', m.published === '2024-12-19' && !m.about, m.published);
  check('TikTok: its link is made from the handle and the number', m.link === `https://www.tiktok.com/@deeply.oceans/video/${TIKTOK.id}`, m.link);
  m = meta[TIKTOK_OLD.id] || {};
  check('TikTok: an older entry simply has fewer counts, and a like count of 0 is still a count', m.likes === 0 && !('comments' in m) && !('saves' in m), JSON.stringify(m));
  check('TikTok: a stored address elsewhere and a handle that is not one are not used', m.link === `https://www.tiktok.com/@/video/${TIKTOK_OLD.id}`, m.link);
  m = meta[feedId(FACEBOOK)] || {};
  check('Facebook: "16K plays" is 16,000, with reactions, comments and shares', m.views === 16000 && m.likes === 499 && m.comments === 2 && m.shares === 114, JSON.stringify(m));
  check('Facebook: a stored address on facebook.com is used', m.link === FACEBOOK.url, m.link);
  check('Facebook: an address on a look-alike site is replaced by the Reel address', (meta[feedId(FACEBOOK_LOOKALIKE)] || {}).link === `https://www.facebook.com/reel/${FACEBOOK_LOOKALIKE.id}`, (meta[feedId(FACEBOOK_LOOKALIKE)] || {}).link);
  check('Facebook: an address that is not a web address is replaced too', (meta[feedId(FACEBOOK_NOT_WEB)] || {}).link === `https://www.facebook.com/watch/?v=${FACEBOOK_NOT_WEB.id}`, (meta[feedId(FACEBOOK_NOT_WEB)] || {}).link);

  // ---------- the directory ----------
  await call('POST', `chats/${tube}/signal`, { kind: 'current', id: FULL.id });
  const d = (await call('GET', `chats/${tube}/directory`)).data;
  check('a chat\'s directory: its videos in feed order, with the facts and which is current', d.title === 'Facts' && d.items.length === 2 && d.current === FULL.id && d.items[0].views === 930940 && d.items[0].seconds === 587 && d.items.every(i => i.plays && i.why && i.link), JSON.stringify(d.items.map(i => i.id)));
  check('it says which videos were already watched', d.items.find(i => i.id === FULL.id).seen === true && d.items.find(i => i.id === SHELF.id).seen === false);
  check('a YouTube picture is made from the video\'s number', d.items.find(i => i.id === FULL.id).thumb === `https://i.ytimg.com/vi/${FULL.id}/mqdefault.jpg`);
  const od = (await call('GET', `chats/${others}/directory`)).data.items;
  const tt = od.find(i => i.id === TIKTOK.id) || {}, old = od.find(i => i.id === TIKTOK_OLD.id) || {};
  check('a TikTok picture on TikTok\'s own servers is passed on; a look-alike address is not', String(tt.thumb).startsWith('https://p16-common-sign.tiktokcdn.com/') && old.thumb === '', `${tt.thumb} | "${old.thumb}"`);

  // ---------- what only the app's own program can do ----------
  check('outside the app\'s own program there is no Webwalk window and no sound-track list', (await call('POST', 'watch', { id: FULL.id })).status === 404 && (await call('GET', `tracks?vid=${FULL.id}`)).status === 404);
  check('and no asking for a picture quality', (await call('GET', 'quality')).status === 404 && (await call('POST', 'quality', { vid: FULL.id, want: 'hd1080' })).status === 404);
  check('nor any newer version of the app to offer or restart into', (await call('GET', 'update')).status === 404 && (await call('POST', 'update')).status === 404);
}
