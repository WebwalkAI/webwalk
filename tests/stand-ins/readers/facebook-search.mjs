// Stands in for the Facebook reader. Nothing of Facebook's is loaded.
import { option, standIn } from './common.mjs';
import { FACEBOOK, FACEBOOK_LOOKALIKE, FACEBOOK_NOT_WEB } from '../videos.mjs';

standIn([FACEBOOK, FACEBOOK_LOOKALIKE, FACEBOOK_NOT_WEB], 'page', `${option('--page')} reels`);
