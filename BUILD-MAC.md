# Building Webwalk on a Mac

The Mac version has to be built on a Mac. These steps make an app that runs on the Mac it was built on.

## Once

1. Install Node.js 22 or newer from https://nodejs.org (the "LTS" installer).
2. Unzip the source, open Terminal, and go into the folder:

       cd ~/Downloads/webwalk

3. Fetch what the app is built from (about 400 MB, into this folder only):

       npm install

   If `npm start` later says Electron is not installed, fetch it by hand once:
   `node node_modules/electron/install.js`.

4. The chat is answered by an AI plan of the person's own, by one of two ways in. The first needs
   nothing here: "Continue with ChatGPT" in the app's window. The other is Claude Code on this Mac: if
   `claude` is not installed, install it with Anthropic's installer from https://claude.ai/install.sh
   and sign in with `~/.local/bin/claude auth login`. The Claude desktop app alone is not enough.

## Try it without building

    npm start

The app opens with its own window. The chat needs a sign-in with ChatGPT (a button in the window) or
Claude Code installed and signed in on this Mac (`claude auth login` in Terminal); without either the
app says so, and feeds still play.

## Build the app

    npm run dist:mac

When it finishes, `dist/` holds `Webwalk-<version>-arm64.dmg` (or `-x64` on an Intel Mac). Open it and
drag Webwalk to Applications.

## What to expect

- **It only runs on this Mac.** The build is signed "ad hoc", which lets it start here without an
  Apple developer certificate. Sent to another Mac, macOS will refuse it. Giving it to other people
  needs an Apple Developer membership and a signed, notarised build.
- **If macOS still blocks it** the first time, open System Settings, Privacy & Security, and choose
  "Open Anyway" next to the message about Webwalk.
- **Your data** is kept in `~/Library/Application Support/Webwalk`. Run with `npm start`, it is kept
  in this folder instead (`data/` and `index-spike/index.json`).

## Things that have not been tried on a Mac yet

None of this has run on a Mac before. The parts most likely to need attention:

- whether the app finds Claude Code (it looks in the usual install places);
- the title bar, where the three round window buttons sit over the black strip;
- Cmd+N for a new chat, and copy and paste in the message box;
- Facebook, TikTok and YouTube players starting with sound.

To redraw the icons after changing the mark: `npx electron tools/make-icon.mjs`.
