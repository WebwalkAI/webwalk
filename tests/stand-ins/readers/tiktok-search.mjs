// Stands in for the TikTok reader. Nothing of TikTok's is loaded.
import { option, standIn } from './common.mjs';
import { TIKTOK, TIKTOK_OLD } from '../videos.mjs';

standIn([TIKTOK, TIKTOK_OLD], 'tag', `#${option('--tag')}`);
