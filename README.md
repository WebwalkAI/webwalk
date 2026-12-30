# Webwalk

Video feeds you describe in a sentence, built on your own computer.

Webwalk is a desktop app. Each chat is a feed: you say what you want to watch, an AI writes a recipe
(sources, limits, rules), and the app builds a list of videos from YouTube, TikTok and Facebook and
plays it in one swipe player. Every video plays in its platform's own player.

The AI is one you already pay for. There are two ways in: "Continue with ChatGPT" in the app's
window, which uses your ChatGPT plan, or the Claude Code program installed and signed in on your
computer. Nothing of what you watch or ask reaches us.

## Getting it

- The page about Webwalk, with feeds to try in a browser: https://webwalk.ai/get.html
- The released versions for Windows are under [Releases](https://github.com/WebwalkAI/webwalk/releases).
  The installer is signed by Mishmish Technologies Ltd, and an installed copy keeps itself up to date
  from there.
- A Mac version is not out yet. [BUILD-MAC.md](BUILD-MAC.md) has the steps for building one yourself.

## Running it from the source

It needs Node.js 22 or newer.

    npm install
    npm start

- `npm test` runs the server checks: seconds, and they contact nothing.
- `npm run test:app` runs the app checks in a muted test copy of the app. They play a few YouTube
  videos, so they are limited to four runs an hour. [tests/README.md](tests/README.md) has the rules
  the checks keep.
- `npm run dist` builds a Windows installer into `dist`. It is not signed and never updates itself.

A copy run from the source keeps its chats in the `data` folder beside it. An installed copy keeps
them in the person's own profile folder.

## What is where

| Path | What it is |
|---|---|
| `shell/main.mjs` | The Electron program: runs the server inside itself, shows the app window, reads platform pages in a hidden window. |
| `shell/updates.mjs` | Keeps an installed, signed Windows copy up to date. |
| `serve.mjs` | The plain local server, also usable without Electron (`npm run server`). |
| `app/api.mjs` | Everything under `/api/`: chats, recipes, the living list, reading sources, signals, share links, the Library. |
| `app/director.mjs`, `judge.mjs`, `scout.mjs` | The AI parts: the chat's director, the yes/no judge for rules, the scout that finds sources. |
| `app/chatgpt.mjs`, `app/claude.mjs`, `app/program.mjs` | The two ways in, and which of them answers. |
| `app/library.mjs` | Saved, Liked and History, and how far each video was watched. |
| `index-spike/*.mjs` | The readers: one script per platform that loads a platform page and notes the videos on it. |
| `app.html` | The app window. |
| `index.html` | The swipe page, which is the player. It also plays a shared feed in a browser with no server. |
| `tiktok.html` | The frame around TikTok's player, in the app only. |
| `get.html`, `privacy.html`, `terms.html`, `count.js` | The public pages, and the counting on them. |
| `ui.js`, `ui.css` | Shared icons, tooltips, menus and the look. |
| `tools/` | Building, publishing the public pages and this source, drawing the icons, the uninstaller's step. |
| `tests/` | The checks, their stand-ins and their runner. |

## Rules the code keeps

- **Text from platforms, shared links and the web is untrusted.** It is validated and capped, never
  opened as an address unchecked, and never allowed to instruct the AI.
- **The readers never type, click, sign in or answer a "confirm you are a person" check.** They load a
  page as a browser would and read what is on it.
- **A limit a platform or an AI provider states is kept.** The app says so and waits. It never tries
  another way round.
- **Only likes and dislikes steer a feed.** Swipes, saving, history and how far a video was watched
  never do.
- **The checks are muted and in the background**, on their own port and data, and cut off from TikTok
  and Facebook.

A change that makes Webwalk get round a platform's limits is not one we will take, and it is against
the [terms of use](https://webwalk.ai/terms.html) of the copies we hand out.

## Licence

Copyright (C) 2026 Mishmish Technologies Ltd.

Webwalk is free software: you may hand it on and change it under the terms of the GNU Affero General
Public License as published by the Free Software Foundation, version 3. It comes with no warranty of
any kind. The whole licence is in [LICENSE](LICENSE).

The name Webwalk and its mark are not part of that licence. A changed copy has to go out under a
name and a mark of its own.

The fonts in `fonts/` are other people's work, under the SIL Open Font License; their licences are
beside them. Webwalk is an independent project. It is not affiliated with YouTube, TikTok, Facebook,
OpenAI or Anthropic.

## This repository

The source arrives here one commit per released version. Work between versions happens elsewhere.

Code from outside is not taken for now, so please do not open pull requests. Reports and questions are
welcome as issues. Please send anything about security to webwalk@mishmish.io and not to an issue.
