// Stands in for the YouTube reader. A search with "tracks" in it gives the three videos the
// sound-track test plays; any other search gives a full video and a Short as a shelf gives it. Asked
// for playlists, it gives five videos as a playlist's page gives them, or twelve when the words have
// "many" in them. Asked for one playlist by its number, or for one channel, it gives four videos made
// up from that name, and the name YouTube would give it; a channel with "nobody" in its handle and a
// playlist with "zzzz" in its number do not exist. Two channels end the way a real reader ends when
// its browser goes away without answering, which is Node's own ending for a script left waiting (the
// number 13, the same as "nothing by that name exists"): "@endsoddly" after it has written down what
// it found, and "@diesearly" before it found anything. A search inside a channel with "quiet" in its
// handle finds nothing.
import { args, option, standIn } from './common.mjs';
import { FULL, LIST_BIG, LIST_LONG, LIST_MANY, LIST_MID, LIST_OLD, LIST_SMALL, PLAIN, SHELF, TRACKS } from '../videos.mjs';

const takes = ['--max', '--min-views', '--lists', '--list', '--channel'];
const query = args.filter((a, i) => !a.startsWith('--') && !takes.includes(args[i - 1])).join(' ');
const gone = what => { console.error(`stand-in: YouTube has no ${what}`); process.exit(13); };
const made = (from, n, more) => Array.from({ length: n }, (_, i) => { const id = `${from.replace(/[^\w-]/g, '')}xxxxxxxxx`.slice(0, 9) + `0${i + 1}`; return { ...FULL, key: `youtube:${id}`, id, url: `https://www.youtube.com/watch?v=${id}`, ...more(i + 1) }; });
if (option('--list')) {
  const list = option('--list');
  if (/zzzz/.test(list)) gone(`playlist ${list}`);
  standIn(made(list.slice(2), 4, i => ({ title: `Chosen for the playlist, number ${i}`, author: `Maker ${i}`, authorId: `UCstandinmaker00000000${i}` })), 'playlist', list, { name: `  The stand-in\n playlist ${list.slice(-4)}  `, list });
}
if (option('--channel')) {
  const who = option('--channel');
  if (/nobody/.test(who)) gone(`channel ${who}`);
  if (/diesearly/.test(who)) await new Promise(() => {});
  if (/quiet/.test(who) && query) { console.error(`stand-in: the channel ${who} has nothing on ${query}`); process.exit(14); }
  const name = `Stand-in channel ${who.replace(/^@/, '')}`;
  if (/endsoddly/.test(who)) {
    standIn(made('endso', 4, i => ({ title: `Found before the browser went away, number ${i}`, author: name, authorId: 'UCstandinchannel00000000' })), 'channel', who, { name }, false);
    await new Promise(() => {});
  }
  standIn(made(`${who.replace(/^@/, '').slice(0, 5)}${query ? 's' : 'n'}`, 4, i => ({ title: query ? `What the channel has on ${query}, number ${i}` : `The channel's newest, number ${i}`, author: name, authorId: 'UCstandinchannel00000000' })), 'channel', `${who}${query ? ` ${query}` : ''}`, { name });
}
if (args.includes('--playlists')) standIn(/many/.test(query) ? LIST_MANY : [LIST_SMALL, LIST_OLD, LIST_MID, LIST_LONG, LIST_BIG], 'playlists', query);
standIn(/tracks/.test(query) ? [TRACKS, FULL, PLAIN] : [FULL, SHELF], 'search', query);
