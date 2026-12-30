// Stands in for the YouTube reader. A search with "tracks" in it gives the three videos the
// sound-track test plays; any other search gives a full video and a Short as a shelf gives it. Asked
// for playlists, it gives five videos as a playlist's page gives them, or twelve when the words have
// "many" in them.
import { args, standIn } from './common.mjs';
import { FULL, LIST_BIG, LIST_LONG, LIST_MANY, LIST_MID, LIST_OLD, LIST_SMALL, PLAIN, SHELF, TRACKS } from '../videos.mjs';

const takes = ['--max', '--min-views', '--lists'];
const query = args.filter((a, i) => !a.startsWith('--') && !takes.includes(args[i - 1])).join(' ');
if (args.includes('--playlists')) standIn(/many/.test(query) ? LIST_MANY : [LIST_SMALL, LIST_OLD, LIST_MID, LIST_LONG, LIST_BIG], 'playlists', query);
standIn(/tracks/.test(query) ? [TRACKS, FULL, PLAIN] : [FULL, SHELF], 'search', query);
