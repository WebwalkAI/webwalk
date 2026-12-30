// The Library: three lists of videos to get back to. They belong to the person, not to one chat.
//
//   saved    what was put aside with the Save button
//   liked    everything liked in any chat (it stays here when that chat is deleted)
//   history  what was actually watched, three seconds or more of it, most recent first
//
// Each item keeps the little that names a video and finds it again (platform, number, title, creator),
// so it stays in its list even if the index no longer has it. Everything is in one file beside the
// chats, on this computer only.
//
// Beside the lists it keeps how far each video was watched (watching.json): the second reached and
// the video's length. That is what draws the line under a video's picture and lets a long video go on
// from where it was left. It says nothing about taste and never steers a feed. Clearing the History
// clears it too, since it is a trace of the same thing.

import { readFile, rename, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { dataDir } from './claude.mjs';

export const LISTS = { saved: 'Saved', liked: 'Liked', history: 'History' };
const MOST = { saved: 5000, liked: 5000, history: 1000 };
const file = join(dataDir, 'library.json');

let lib = null;
let written = Promise.resolve();

async function load() {
  if (lib) return lib;
  let read = {};
  try { read = JSON.parse(await readFile(file, 'utf8')); } catch { /* nothing kept yet */ }
  lib = lib || { saved: [], liked: [], history: [], at: {}, ...read };
  for (const name of Object.keys(LISTS)) if (!Array.isArray(lib[name])) lib[name] = [];
  if (!lib.at || typeof lib.at !== 'object') lib.at = {};
  return lib;
}
// One write after another, each to a spare file first, so a half-written library is never left behind.
function save() {
  written = written.then(async () => {
    const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, JSON.stringify(lib, null, 2));
    await rename(tmp, file);
  }).catch(err => console.error('library:', err.message));
  return written;
}

const item = (e, at) => ({
  key: String(e.key), platform: String(e.platform || ''), id: String(e.id || ''), kind: String(e.kind || ''),
  title: String(e.title || '').slice(0, 300), author: String(e.author || '').slice(0, 120), authorId: String(e.authorId || '').slice(0, 80), thumbnail: String(e.thumbnail || '').slice(0, 800), at,
});

// The items of a list, most recent first.
export const list = async name => (await load())[name] || [];
// Which videos are in a list, for marking them in a feed.
export const keys = async name => new Set((await list(name)).map(i => i.key));
export async function counts() {
  const l = await load();
  return Object.fromEntries(Object.keys(LISTS).map(name => [name, l[name].length]));
}

// Puts a video on top of a list (an index entry, or an item from before). Already there: it moves up.
export async function put(name, entry, at = new Date().toISOString()) {
  const l = await load();
  l[name] = [item(entry, at), ...l[name].filter(i => i.key !== entry.key)].slice(0, MOST[name]);
  return save();
}
export async function drop(name, key) {
  const l = await load();
  const before = l[name].length;
  l[name] = l[name].filter(i => i.key !== key);
  if (l.at[name] === key) delete l.at[name];
  if (name === 'history') await forget(key);
  if (l[name].length !== before) await save();
  return l[name].length !== before;
}
export async function clear(name) {
  const l = await load();
  l[name] = [];
  delete l.at[name];
  if (name === 'history') await forget();
  return save();
}

// ---------- how far each video was watched ----------

const MOST_WATCHING = 5000;
const watchingFile = join(dataDir, 'watching.json');
let watching = null;
let watchingTimer = null;

async function loadWatching() {
  if (watching) return watching;
  let read = {};
  try { read = JSON.parse(await readFile(watchingFile, 'utf8')); } catch { /* nothing kept yet */ }
  watching = watching || (read && typeof read === 'object' && !Array.isArray(read) ? read : {});
  return watching;
}
// Written a few seconds after the last change and not at every one: a video being watched reports
// where it is every ten seconds.
function saveWatching(now) {
  clearTimeout(watchingTimer);
  const write = () => {
    written = written.then(async () => {
      const tmp = `${watchingFile}.${randomBytes(4).toString('hex')}.tmp`;
      await writeFile(tmp, JSON.stringify(watching));
      await rename(tmp, watchingFile);
    }).catch(err => console.error('library:', err.message));
    return written;
  };
  if (now) return write();
  watchingTimer = setTimeout(write, 3000);
  watchingTimer.unref();
}

// A video counts as finished from nine tenths on, or in its last fifteen seconds (the credits of a long
// one) once it is past the half, so that a clip of twenty seconds is not "finished" after five.
export const finished = (t, d) => d > 0 && (t >= d * 0.9 || (d - t <= 15 && t >= d / 2));
// Every video's place: { [video]: { t: the second reached, d: its length in seconds, at: when } }.
export const places = () => loadWatching();
export async function setReached(key, t, d) {
  const w = await loadWatching();
  w[key] = { t: Math.round(t), d: Math.round(d), at: new Date().toISOString() };
  const all = Object.keys(w);
  if (all.length > MOST_WATCHING) for (const old of all.sort((a, b) => (w[a].at < w[b].at ? -1 : 1)).slice(0, all.length - MOST_WATCHING)) delete w[old];
  saveWatching(false);
}
// Forgets one video's place, or all of them.
async function forget(key) {
  const w = await loadWatching();
  if (key) { if (!w[key]) return; delete w[key]; } else { if (!Object.keys(w).length) return; for (const k of Object.keys(w)) delete w[k]; }
  await saveWatching(true);
}

// Where the viewer was in a list, so opening it again starts there.
export const placeIn = async name => (await load()).at[name] || null;
export async function setPlace(name, key) {
  const l = await load();
  if (l.at[name] === key) return;
  l.at[name] = key;
  return save();
}

// Once, the first time the Library is used: the likes already given in the chats, oldest first so the
// newest ends on top. After that the Liked list is kept up as likes are given and taken back.
export async function seedLikes(likes) {
  const l = await load();
  if (l.seeded) return;
  l.seeded = true;
  const have = new Set(l.liked.map(i => i.key));
  const add = likes.filter(x => x.entry && !have.has(x.entry.key)).sort((a, b) => (a.at < b.at ? 1 : -1));
  const once = new Set();
  l.liked = [...l.liked, ...add.filter(x => !once.has(x.entry.key) && once.add(x.entry.key)).map(x => item(x.entry, x.at))]
    .sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, MOST.liked);
  return save();
}
