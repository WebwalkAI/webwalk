// The videos the tests know. The stand-in readers put these into the index instead of reading any
// platform; the tests look them up here by name.
//
// The YouTube ones are real and are really played (only YouTube is). The TikTok and Facebook ones are
// here for their data alone: the test copy of the app cannot reach TikTok or Facebook at all. One check
// opens a feed that holds the TikTok ones, for the page of ours around TikTok's player (tests/app/tiktok.test.mjs).

const yt = (id, more) => ({ key: `youtube:${id}`, platform: 'youtube', id, kind: 'video', url: `https://www.youtube.com/watch?v=${id}`, author: '', authorId: '', seconds: null, live: false, views: '', published: '', thumbnail: '', playable: null, ...more });

// As a search result gives a full video.
export const FULL = yt('pO9NTfmxDMM', { title: 'Greatest Table Tennis Hits of All Time - Vol. 1', author: 'World Table Tennis', authorId: 'UC9ckyA_A3MfXUa0ttxMoIZw', seconds: 587, views: '930,940 views', published: '3 years ago' });
// As a Shorts shelf gives one: a title and a rounded view count, nothing else. (The player says who made it.)
// (It is not a Short on YouTube: no check needs it to be one, only that its length and maker are not known.)
export const SHELF = yt('aqz-KE-bpKQ', { kind: 'short', title: 'A short as the shelf gives it', views: '1.2M views' });
// A video that carries several sound tracks (sixteen on 2026-11-29, five a day later). It was two days
// old when it was picked, so it may change again or be gone one day; the sound-track test says so and skips.
export const TRACKS = yt('aCM-owjotdA', { title: 'Weekly Billboard Top 50: Dua Lipa, Bruno Mars, Adele, Ed Sheeran, Maroon 5, Rihanna, The Weeknd', author: 'VYBZ Music', authorId: 'UCa6nU-ejqWrtQRHXpvvCaqA', seconds: 8748, views: '562 views', published: '2d ago' });
// The second video that is really played: the Blender Foundation's own film, published to be shared.
// (Until 2026-12-30 it was a furniture restorer's video, which its owner then closed to embedding.)
export const PLAIN = yt('aqz-KE-bpKQ', { title: 'Big Buck Bunny 60fps 4K - Official Blender Foundation Short Film', author: 'Blender', seconds: 635, views: '1.2M views', published: '1 year ago' });

// As a playlist's page gives its videos: title, channel, length, a rounded count of views and a rounded
// age. They are here for their data alone and are never played: one big and new, one middling and
// new, one new and barely watched, one big but two years old, and one that is two hours long.
export const LIST_BIG = yt('ko70cExuzZM', { title: 'A big song of this year', author: 'A Singer', authorId: 'UCaaaaaaaaaaaaaaaaaaaaaa', seconds: 239, views: '596M views', published: '5mo ago' });
export const LIST_MID = yt('yNa8jP4zoJo', { title: 'A liked song of this year', author: 'Another Singer', authorId: 'UCbbbbbbbbbbbbbbbbbbbbbb', seconds: 285, views: '25M views', published: '7mo ago' });
export const LIST_SMALL = yt('rqgvdRK1UOc', { title: 'A new song few have heard', author: 'Somebody New', authorId: 'UCcccccccccccccccccccccc', seconds: 140, views: '68K views', published: '4mo ago' });
export const LIST_OLD = yt('kPa7bsKwL-c', { title: 'A very big song of two years ago', author: 'A Star', authorId: 'UCdddddddddddddddddddddd', seconds: 253, views: '1.9B views', published: '2y ago' });
export const LIST_LONG = yt('aCM-owjotdB', { title: 'Two hours of songs from this year', author: 'A Collector', authorId: 'UCeeeeeeeeeeeeeeeeeeeeee', seconds: 7260, views: '67M views', published: '1mo ago' });
// Twelve more of the same kind, each with fewer views than the one before: a feed long enough not to be
// running low from the start. They are not real videos and are never played.
export const LIST_MANY = Array.from({ length: 12 }, (_, i) => yt(`manySongs${String(i).padStart(2, '0')}`, { title: `Song number ${i + 1} of twelve`, author: 'A Chart', authorId: 'UCffffffffffffffffffffff', seconds: 200 + i, views: `${120 - i * 10}M views`, published: '3mo ago' }));

export const TIKTOK = { key: 'tiktok:7450167956073352478', platform: 'tiktok', id: '7450167956073352478', kind: 'short', url: 'https://www.tiktok.com/@deeply.oceans/video/7450167956073352478', title: 'Massive Octopus Attacks Diver', author: 'Deep Ocean', authorId: 'deeply.oceans', seconds: 47, live: false, views: '336,600 plays', plays: 336600, likes: 1922, comments: 310, shares: 45, saves: 1, published: '2024-12-19', width: 576, height: 1024, thumbnail: 'https://p16-common-sign.tiktokcdn.com/tos-useast8-p-0068-tx2/abc~tplv-tiktokx-origin.image?x-expires=1', playable: null };
// An entry from before the extra counts were kept, with a handle that is not one, a stored address
// that is not TikTok's, and a picture address that only looks like TikTok's.
export const TIKTOK_OLD = { key: 'tiktok:7450167956073352479', platform: 'tiktok', id: '7450167956073352479', kind: 'short', url: 'https://example.com/steal', title: 'Old entry', author: 'Somebody', authorId: 'bad/../handle', seconds: 12, live: false, views: '1,000 plays', plays: 1000, likes: 0, published: '2026-11-29', thumbnail: 'https://p16.tiktokcdn.com.evil.example/steal.jpg', playable: null };

const fb = (id, more) => ({ key: `facebook:${id}`, platform: 'facebook', id, kind: 'short', author: 'National Geographic TV', authorId: '100050516258316', live: false, plays: null, width: 1080, height: 1920, thumbnail: '', embeddable: true, playable: null, ...more });
export const FACEBOOK = fb('1008790045035634', { url: 'https://www.facebook.com/reel/1008790045035634', title: 'By allowing the masses to easily come and go', seconds: 104, views: '16K plays', likes: 499, comments: 2, shares: 114, published: '2026-11-28' });
// Stored addresses that must never be handed on: a look-alike site, and something that is no web address.
export const FACEBOOK_LOOKALIKE = fb('2117003732338217', { url: 'https://www.facebook.com.evil.example/reel/2117003732338217', title: 'A winter wonderland', seconds: 52, views: '20K plays', published: '2026-11-26' });
export const FACEBOOK_NOT_WEB = fb('1600940798739366', { kind: 'video', url: 'javascript:alert(1)', title: 'King Tut', seconds: 136, views: '531K plays', published: '2026-11-25' });

// How the swipe page names a video: the bare number, or "fb:" plus the number.
export const feedId = e => (e.platform === 'facebook' ? `fb:${e.id}` : e.id);
