// Keeping the installed app up to date, on Windows.
//
// A signed build (tools/dist-signed.mjs) carries a small file, app-update.yml, that says where its
// newer versions are published and whose signature they must bear. With that file the app looks for
// a newer version a little after it starts and every few hours, downloads it in the background, and
// installs it when the app is closed. The app window is told when one is ready, so the person can
// restart at once instead.
//
// Nothing here ever runs for a copy started from the project, a test copy, or a build that is not
// signed: an unsigned build has no publisher to check an update against, and an update that cannot
// be checked is not installed. Whatever goes wrong while looking or downloading is kept quiet: the
// app goes on as it is, and tries again later.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FIRST_LOOK_MS = 20e3, LOOK_EVERY_MS = 6 * 3600e3;

// A version as it may be shown: three numbers, and perhaps a short tail such as "-beta.2".
export const versionShown = v => (/^\d{1,4}\.\d{1,4}\.\d{1,4}(-[0-9A-Za-z.]{1,20})?$/.test(String(v || '')) ? String(v) : '');

// Whether this copy may update itself at all, and if not, why (for the diagnostics).
export function mayUpdate(app) {
  if (!app.isPackaged) return 'not an installed copy';
  if (process.platform !== 'win32') return 'only prepared for Windows';
  let settings = '';
  try { settings = readFileSync(join(process.resourcesPath, 'app-update.yml'), 'utf8'); } catch { return 'this build says nowhere to look'; }
  if (!/^publisherName:/m.test(settings)) return 'this build is not signed, so an update could not be checked';
  return '';
}

// Starts the watching. `ready(version)` is called once a newer version is downloaded and checked.
// Gives back what the rest of the shell needs: which version is ready, if any, and a way to restart
// into it.
export async function watchForUpdates(app, ready) {
  const none = { ready: () => '', restart: () => false, why: '' };
  none.why = mayUpdate(app);
  if (none.why) return none;
  let updater;
  try { updater = (await import('electron-updater')).default.autoUpdater; } catch (err) { return { ...none, why: `the updater did not load: ${err?.message || err}` }; }
  let waiting = '';
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.allowPrerelease = false;
  updater.allowDowngrade = false;
  updater.logger = process.env.UMANGO_DIAG === '1' ? console : null;
  updater.on('error', () => { /* no connection, nothing published yet, a download cut short: tried again later */ });
  updater.on('update-downloaded', info => { waiting = versionShown(info?.version); if (waiting) ready(waiting); });
  const look = () => { updater.checkForUpdates().catch(() => { /* as above */ }); };
  setTimeout(look, FIRST_LOOK_MS).unref();
  setInterval(look, LOOK_EVERY_MS).unref();
  return {
    why: '',
    ready: () => waiting,
    // Closes the app, installs without asking anything, and opens the new version.
    restart: () => { if (!waiting) return false; setImmediate(() => updater.quitAndInstall(true, true)); return true; },
  };
}
