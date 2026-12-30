# Checks

Scripts that start a copy of Webwalk, do what a person would do, and say what happened.

```
npm test              the server checks: seconds, no window, nothing outside this computer
npm run test:app      the app checks: a few minutes, a muted copy of the app in the background
npm run test:all      both
node tests/run.mjs app directory     only the app files with "directory" in the name
```

## The rules these checks keep

They exist so that testing never gets this computer turned away by a platform, never uses anybody's
account, and never gets in the person's way.

1. **No platform page is ever read.** The readers are swapped for stand-ins (`stand-ins/readers`) that
   write known videos (`stand-ins/videos.mjs`) into the index. A copy refuses to start without them.
2. **TikTok and Facebook cannot be reached at all** from the test copy of the app: their names are made
   unresolvable inside it. This is proved at every start, before anything else runs; if the proof
   fails, or gives no answer, the run stops. Their videos are checked through their data only. One check
   (`tests/app/tiktok.test.mjs`) opens a feed that holds a TikTok video, to look at the page of ours
   around TikTok's player and at what the feed does when TikTok refuses; the player itself cannot
   load there. No opened feed holds a Facebook video.
3. **Only YouTube is played, and little of it:** three known videos, a few loads each. The app checks
   are limited to four runs an hour (`--force` overrides, for a person who knows why). Do not run
   them in a loop, on a timer, or from a hook. The server checks have no limit.
4. **Nobody's Claude or ChatGPT account is used, and OpenAI is never contacted.** `stand-ins/claude.mjs`
   answers in place of the Claude Code program and `stand-ins/openai.mjs` in place of OpenAI's two
   hosts (the one that signs a person in and the one that answers), in every copy. A check can ask for
   a copy with no Claude Code on the computer, or one in which a setting says who answers (below); it
   cannot point a copy at a real program or at OpenAI. The stand-in for OpenAI refuses what the real
   hosts refuse (a sign-in request without what OpenAI's pages ask for; a question that keeps something
   at OpenAI, is not streamed, or carries a field or a tool that route does not take), so a check that
   it answered is also a check of those.
5. **Nothing leaves the test copy.** The clipboard and "open in your browser" are caught in the page;
   a window asked for on a platform's site opens blank and only its address is kept; the person's own
   browser cannot be opened from it.
6. **It stays out of the way:** its own ports (5196 to 5199, 9556, 9231), its own data and profile in a
   scratch folder under the system's temporary folder, muted, opened in the background. It never
   touches the installed app or its data. The checks do not go full screen.

A check that depends on something outside our control (the one real video with several sound tracks)
skips itself, saying why, when that thing has changed.

## What is where

| Path | What it is |
|---|---|
| `run.mjs` | The runner: picks the files, keeps the hourly limit, gives each file six minutes. |
| `lib/harness.mjs` | Starts and closes a test copy, and the tools the checks use on it. |
| `stand-ins/` | The readers, the Claude program, OpenAI's two hosts, and the videos the checks know. |
| `server/*.test.mjs` | Checks through the server alone. |
| `app/*.test.mjs` | Checks in the app window, with the player. |

## Writing one

A file exports `about` (one line), a default function that receives the tools and `check(name, ok,
more)`, and optionally `prepare({ dataDir, indexFile })` to put files in place before the copy starts.
It may also export `programs`: `{ without: ['claude'] }` for a copy with no Claude Code on the
computer, `{ use: 'claude' }` for the setting that says who answers. An app check may export `words`:
further words for the copy's command line, which is how Windows hands the app a `webwalk://` address
that starts it (`tests/app/link-start.test.mjs`). Nobody is signed in to ChatGPT
when a copy starts; `signIn()` among the tools signs in the way a person would, with the stand-in as
the other end. `openai.how` changes how that stand-in behaves (consent refused, a usage limit, a token
that has run out; its file lists them) and `openai.seen` holds what was asked of it. While a copy
runs, `stand-in.json` in its data folder can make the Claude stand-in say it is signed out.
Prefer a server check: it costs nothing and cannot break when the window is rearranged. Use an app
check for what only shows in the window, and look at a picture (`picture(name)`) of anything visual:
a passing check does not show a collision or an unreadable colour.

Things that bite: a chat reopens on the video it was left on; the player takes about 0.4 seconds to
shrink into a tile or grow out of one, so wait before reading the layout; the feed page's own
variables are not reachable, so read the page, its log (`trouble()`) and the `/api` routes.
