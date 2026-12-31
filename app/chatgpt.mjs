// "Sign in with ChatGPT": the person signs in at OpenAI in their own browser and allows Webwalk to use
// their ChatGPT plan, and from then on the director, the judge and the scout each ask one of OpenAI's
// models one question and get one answer in a fixed shape. It is OpenAI's route for open-source apps
// that run on the person's own computer (developers.openai.com/siwc/token-sharing-open-source), and
// this file follows those pages.
//
// Nothing runs on this computer for it and no program has to be installed. The director and the judge
// are plain questions with no tools at all. The scout is given one tool, OpenAI's own web search, of
// the kind that answers from OpenAI's index and fetches no page from the live web, and that search
// runs at OpenAI. What the three read (video titles, shared recipes, search results) is other people's
// text; there is nothing here it could make a model do, and an answer from a round in which the model
// did anything it was not given is thrown away.
//
// What the pages ask for, and where it is done:
//   - the first sign-in registers this installation as a client of its own ("dynamic_agent_client",
//     the name "Webwalk", and a number made once for this installation). OpenAI answers with a client
//     ID, which is kept and used from then on;
//   - the person comes back from the browser to a listener on this computer, at 127.0.0.1 and never
//     "localhost", on port 1455 or a free one;
//   - what comes back is checked: that it answers this attempt, that the ID token is signed by OpenAI
//     for this client and this attempt, and that the use of the plan was really granted;
//   - the sign-in is kept in one file in the data folder, written whole or not at all, and never
//     printed. Signing out takes the permission back at OpenAI and deletes that file;
//   - the access token lasts an hour and is renewed with a second token that changes at each renewal,
//     so renewals are done one at a time;
//   - every question says that nothing is to be kept at OpenAI, is read as a stream, and counts as
//     answered only when the stream says it is complete.
//
// Two settings point this file at stand-ins of OpenAI's two hosts and exist for the checks alone:
// UMANGO_OPENAI_AUTH and UMANGO_OPENAI_API. UMANGO_CHATGPT_PORT is the port tried first for the listener.

import { createHash, createPublicKey, randomBytes, randomUUID, verify } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { dataDir } from './claude.mjs';

const AUTH = (process.env.UMANGO_OPENAI_AUTH || 'https://auth.openai.com').replace(/\/+$/, '');
const API = (process.env.UMANGO_OPENAI_API || 'https://api.openai.com/v1').replace(/\/+$/, '');
const RESOURCE = 'https://api.openai.com/v1';   // what the permission is for; it is a name, not an address that is called
const PLAN = 'chatgpt.tokens.use.direct';       // the permission to use the person's plan
const SCOPE = `openid profile email offline_access resource.invoke ${PLAN}`;
const FIRST_PORT = Number(process.env.UMANGO_CHATGPT_PORT) || 1455;
const WAIT = 10 * 60e3;                         // how long the person has in the browser
// Where the person sees and limits what apps use of their plan. OpenAI asks that it be linked.
export const USAGE = 'https://chatgpt.com/settings/usage';

// The models: a capable one for the director and the scout, a small fast one for the judge. A name the
// account's own list does not have is replaced by one from that list (pick, below).
export const MODEL = process.env.UMANGO_CHATGPT_MODEL || 'gpt-6.2-sol';
export const SCOUT_MODEL = process.env.UMANGO_CHATGPT_SCOUT_MODEL || MODEL;
export const JUDGE_MODEL = process.env.UMANGO_CHATGPT_JUDGE_MODEL || 'gpt-6-luna';
const EFFORT = process.env.UMANGO_CHATGPT_EFFORT || 'low';
// The director may be asked to think harder than the rest: it is one question where the judge's are many.
export const DIRECTOR_EFFORT = process.env.UMANGO_CHATGPT_DIRECTOR_EFFORT || EFFORT;
// Where each question's cost is written down, one line a question, when a file is named. For the
// measuring alone: nothing is written otherwise, and a line holds counts and never any words.
const USAGE_LOG = process.env.UMANGO_USAGE_LOG || '';

// Two files. The sign-in (tokens and whose they are) is deleted on signing out. The other holds what
// OpenAI asks to be kept across sign-ins: this installation's own number, the client ID it was issued,
// and whose registration that is. Neither of those is a secret.
// They are in the data folder, unless UMANGO_CHATGPT_HOME names another: the measuring builds each feed
// in a data folder of its own and leaves the person's sign-in where it is.
const signinDir = process.env.UMANGO_CHATGPT_HOME || dataDir;
const tokensFile = join(signinDir, 'chatgpt.json');
const hostFile = join(signinDir, 'chatgpt-host.json');

const b64 = buf => Buffer.from(buf).toString('base64url');
const part = text => JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
const form = fields => new URLSearchParams(fields).toString();
const sleep = ms => new Promise(r => setTimeout(r, ms));
// What a failed request said, shortened, with anything that looks like a token taken out.
const tidy = said => String(said || '').replace(/[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<token>').replace(/\b[A-Za-z0-9_-]{40,}\b/g, '<long>').replace(/\s+/g, ' ').trim().slice(0, 300);
// A failure with a word for its kind, as the callers know them.
const trouble = (problem, detail) => Object.assign(new Error(tidy(detail)), { problem });

const read = async file => { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return null; } };
// Written under another name first and then moved into place, so the file is never half written.
// Only the person's own account may read it (on a Mac and on Linux; Windows keeps a profile to its owner).
async function keep(file, value) {
  await mkdir(signinDir, { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(value), { mode: 0o600 });
  await rename(tmp, file);
}

// Told when the sign-in changes (signed in, signed out, tokens no longer good), so that which
// program answers is asked afresh. program.mjs sets it.
let changed = () => {};
export const onChange = fn => { changed = fn; };

// ---------- this installation ----------

// { host, client_id, subject, declined, welcomed }. The number is made once and kept for good.
let hosting = null;
function hostRecord() {
  hosting = (hosting || Promise.resolve()).catch(() => {}).then(async () => {
    let h = await read(hostFile);
    if (!h || !/^urn:uuid:[0-9a-f-]{36}$/.test(String(h.host))) { h = { host: `urn:uuid:${randomUUID()}` }; await keep(hostFile, h); }
    return h;
  });
  return hosting;
}
async function changeHost(change) {
  const h = { ...(await hostRecord()) };
  change(h);
  await keep(hostFile, h);
  hosting = Promise.resolve(h);
  return h;
}

// ---------- what OpenAI says about its own sign-in ----------

// The issuer's name, where its signing keys are published, and where a permission is taken back.
let described = null;
async function openid() {
  if (described && Date.now() - described.at < 6 * 3600e3) return described.value;
  let c = null;
  try {
    const r = await fetch(`${AUTH}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15000) });
    if (r.ok) c = await r.json();
  } catch { /* no connection */ }
  if (!c) throw trouble('later', 'OpenAI\'s sign-in could not be reached');
  // Addresses are taken from it only when they are OpenAI's kind: https, as the sign-in itself is.
  const safe = url => typeof url === 'string' && (url.startsWith('https://') || (AUTH.startsWith('http://') && url.startsWith(AUTH)));
  if (String(c.issuer).replace(/\/+$/, '') !== AUTH || !safe(c.jwks_uri)) throw trouble('unclear', 'OpenAI\'s description of its sign-in is not the one expected');
  described = { at: Date.now(), value: { issuer: c.issuer, keys: c.jwks_uri, revoke: safe(c.revocation_endpoint) ? c.revocation_endpoint : '' } };
  return described.value;
}

// The ID token says who signed in. It is believed only when OpenAI's published key signed it, and it
// was made by this issuer, for this client, in answer to this attempt, and has not run out.
const SIGNED = { RS256: 'RSA-SHA256', ES256: 'SHA256' };
async function whoSignedIn(idToken, clientId, nonce) {
  const conf = await openid();
  const [h, p, sig] = String(idToken || '').split('.');
  let head = null, claims = null;
  try { head = part(h); claims = part(p); } catch { /* not a token */ }
  if (!head || !claims || !sig) throw trouble('unclear', 'no ID token came back');
  if (!SIGNED[head.alg] || !head.kid) throw trouble('unclear', `the ID token is signed in a way that is not checked here (${head.alg})`);
  let keys = [];
  try { keys = (await (await fetch(conf.keys, { signal: AbortSignal.timeout(15000) })).json()).keys || []; } catch { throw trouble('later', 'OpenAI\'s signing keys could not be fetched'); }
  const jwk = keys.find(k => k.kid === head.kid);
  if (!jwk) throw trouble('unclear', 'the ID token names a key OpenAI does not publish');
  let good = false;
  try {
    const key = createPublicKey({ key: jwk, format: 'jwk' });
    good = verify(SIGNED[head.alg], Buffer.from(`${h}.${p}`), head.alg === 'ES256' ? { key, dsaEncoding: 'ieee-p1363' } : key, Buffer.from(sig, 'base64url'));
  } catch { /* a key that cannot be used */ }
  if (!good) throw trouble('unclear', 'the ID token\'s signature is wrong');
  if (claims.iss !== conf.issuer) throw trouble('unclear', 'the ID token is from another issuer');
  if (![].concat(claims.aud || []).includes(clientId)) throw trouble('unclear', 'the ID token is for another client');
  if (!(Number(claims.exp) * 1000 > Date.now() - 60e3)) throw trouble('unclear', 'the ID token has run out');
  if (!nonce || claims.nonce !== nonce) throw trouble('unclear', 'the ID token answers another attempt');
  if (!claims.sub || typeof claims.sub !== 'string') throw trouble('unclear', 'the ID token names nobody');
  return claims;
}

// ---------- signing in ----------

let attempt = null;   // the sign-in that is waiting for the person in their browser
let last = null;      // how the last attempt ended: { ok, problem, detail, at }

const PAGE = (title, text) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Webwalk</title>
<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0c;color:#e9e9ea;font:16px/1.5 Inter,system-ui,sans-serif"><div style="text-align:center;max-width:30em;padding:24px">
<h1 style="font:600 22px/1.3 'Bricolage Grotesque',system-ui,sans-serif;color:#FF6B1A;margin:0 0 10px">${title}</h1><p style="margin:0">${text}</p></div></body></html>`;
// What the person reads in the browser tab once they are back. None of it is taken from the address.
const ENDS = {
  ok: ['Webwalk is signed in', 'Webwalk now uses your ChatGPT plan. You can close this tab and go back to Webwalk.'],
  noplan: ['Signed in, without your plan', 'Webwalk was not allowed to use your ChatGPT plan, so it cannot ask anything yet. You can close this tab; Webwalk says what to do.'],
  refused: ['Not signed in', 'Nothing was allowed and nothing was kept. You can close this tab.'],
  other: ['Another account', 'That is another ChatGPT account than the one Webwalk was registered with. Nothing was kept. Go back to Webwalk and press the button again to register with this one.'],
  stale: ['Not the sign-in Webwalk is waiting for', 'Go back to Webwalk and press "Continue with ChatGPT" again.'],
  failed: ['The sign-in did not work', 'Nothing was kept. Go back to Webwalk and try again.'],
};

function listenOn(port, handler) {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

// Ends an attempt and closes its listener. `answering` is true when a browser tab is still to be
// answered: the listener then goes a moment later. Resolves when the port is free again.
function end(a, how, answering = false) {
  if (attempt !== a) return Promise.resolve();
  attempt = null;
  clearTimeout(a.timer);
  last = { ...how, at: new Date().toISOString() };
  changed();
  return new Promise(resolve => {
    const close = () => { try { a.server.close(() => resolve()); a.server.closeAllConnections(); } catch { resolve(); } };
    if (answering) setTimeout(close, 500).unref(); else close();
  });
}

// Starts a sign-in: opens the listener and gives back the address for the person's browser. Nothing
// here opens a browser, and nothing signs in: that is the person's own step.
export async function startSignin() {
  if (attempt) await end(attempt, { ok: false, problem: 'again' });
  const host = await hostRecord();
  const a = { state: b64(randomBytes(24)), nonce: b64(randomBytes(24)), verifier: b64(randomBytes(48)), clientId: host.client_id || '', used: false };
  const handler = (req, res) => onReturn(a, req, res).catch(() => { try { res.writeHead(500).end(); } catch { /* gone */ } });
  // Port 1455 is the one OpenAI's pages use; another program that signs in with ChatGPT may be on it.
  try { a.server = await listenOn(FIRST_PORT, handler); } catch { a.server = await listenOn(0, handler); }
  a.redirect = `http://127.0.0.1:${a.server.address().port}/auth/callback`;
  const q = { client_id: a.clientId || 'dynamic_agent_client', ext_agent_host_id: host.host, response_type: 'code', redirect_uri: a.redirect, scope: SCOPE, resource: RESOURCE,
    state: a.state, nonce: a.nonce, code_challenge_method: 'S256', code_challenge: b64(createHash('sha256').update(a.verifier).digest()) };
  if (!a.clientId) q.agent_name_hint = 'Webwalk';
  // Asked again after the use of the plan was not allowed, the permissions are shown again.
  else if (host.declined) q.prompt = 'consent';
  a.url = `${AUTH}/api/accounts/authorize?${form(q)}`;
  a.timer = setTimeout(() => end(a, { ok: false, problem: 'timeout' }), WAIT);
  a.timer.unref();
  attempt = a;
  last = null;
  return { url: a.url };
}
export const cancelSignin = () => (attempt ? end(attempt, { ok: false, problem: 'cancelled' }) : Promise.resolve());
export const signinState = () => ({ pending: !!attempt, url: attempt ? attempt.url : '', last });

// The person's browser comes back here.
async function onReturn(a, req, res) {
  const at = new URL(req.url, a.redirect);
  const page = (status, kind) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(PAGE(...ENDS[kind])); };
  if (req.method !== 'GET' || at.pathname !== '/auth/callback') { res.writeHead(404).end(); return; }
  const back = Object.fromEntries(at.searchParams);
  // Something that does not answer this attempt changes nothing, and the attempt goes on waiting.
  if (attempt !== a || a.used || !back.state || back.state !== a.state) { page(400, 'stale'); return; }
  a.used = true;
  let how;
  try { how = await finish(a, back); } catch (err) { how = { ok: false, problem: err.problem || 'unclear', detail: tidy(err.message) }; }
  end(a, how, true);
  page(200, how.ok ? 'ok' : ENDS[how.problem] ? how.problem : 'failed');
}

async function finish(a, back) {
  if (back.error) {
    if (back.error === 'access_denied' && a.clientId) await changeHost(h => { h.declined = true; });
    return { ok: false, problem: back.error === 'access_denied' ? 'refused' : 'unclear', detail: tidy(`${back.error} ${back.error_description || ''}`) };
  }
  if (!back.code) return { ok: false, problem: 'unclear', detail: 'no code came back' };
  // A first sign-in is issued its client ID here. A later one keeps the ID it was started with.
  const clientId = a.clientId || back.client_id || '';
  if (!/^[\w.-]{4,200}$/.test(clientId) || clientId === 'dynamic_agent_client') return { ok: false, problem: 'unclear', detail: 'no client ID was issued, so the registration is not complete' };
  if (a.clientId && back.client_id && back.client_id !== a.clientId) return { ok: false, problem: 'unclear', detail: 'another client ID came back than the one kept' };
  let r, text = '';
  try {
    r = await fetch(`${AUTH}/api/accounts/oauth/token`, { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'authorization_code', client_id: clientId, code: back.code, code_verifier: a.verifier, redirect_uri: a.redirect, resource: RESOURCE }) });
    text = await r.text();
  } catch { return { ok: false, problem: 'later', detail: 'OpenAI could not be reached to finish the sign-in' }; }
  if (!r.ok) return { ok: false, problem: 'unclear', detail: `the code was not accepted (${r.status}): ${tidy(text)}` };
  let t = null;
  try { t = JSON.parse(text); } catch { /* not JSON */ }
  if (!t || !t.access_token) return { ok: false, problem: 'unclear', detail: 'no token came back' };
  const claims = await whoSignedIn(t.id_token, clientId, a.nonce);
  const host = await hostRecord();
  if (a.clientId && host.subject && host.subject !== claims.sub) {
    // The registration belongs to another account. It is let go, so that the next press registers anew.
    await changeHost(h => { delete h.client_id; delete h.subject; delete h.declined; });
    return { ok: false, problem: 'other', detail: 'another ChatGPT account than the one this registration is for' };
  }
  const scopes = String(t.scope || back.scope || '').split(/[ +]/).filter(Boolean).sort();
  const plan = scopes.includes(PLAN);
  await keep(tokensFile, { email: typeof claims.email === 'string' ? claims.email.slice(0, 200) : null, issuer: claims.iss, subject: claims.sub, client_id: clientId, ext_agent_host_id: host.host,
    id_token: t.id_token, access_token: t.access_token, refresh_token: t.refresh_token || null, token_type: t.token_type || 'Bearer', expires_in: Number(t.expires_in) || 3600, scopes, saved_at: new Date().toISOString() });
  await changeHost(h => { h.client_id = clientId; h.subject = claims.sub; if (plan) delete h.declined; else h.declined = true; });
  catalog = null;
  resting = 0;
  return plan ? { ok: true, problem: null } : { ok: false, problem: 'noplan' };
}

// Whether Webwalk is signed in and may use the plan. It reads the kept file and asks nobody.
// { ok, problem, email, welcome }: problem is null, "signin" or "noplan" (signed in, plan not allowed);
// welcome is true until the person has been told once that their plan is in use.
export async function chatgptState() {
  const t = await read(tokensFile);
  if (!t || !t.access_token || !t.client_id || !Array.isArray(t.scopes)) return { ok: false, problem: 'signin' };
  const email = typeof t.email === 'string' ? t.email : '';
  if (!t.scopes.includes(PLAN)) return { ok: false, problem: 'noplan', email };
  // The token that renews the sign-in is good for thirty days from the last renewal.
  const age = Date.now() - Date.parse(t.saved_at);
  if (!(age < (t.refresh_token ? 30 * 86400e3 : (Number(t.expires_in) || 0) * 1000))) return { ok: false, problem: 'signin' };
  return { ok: true, problem: null, email, welcome: !(await hostRecord()).welcomed };
}
export const welcomed = () => changeHost(h => { h.welcomed = true; });

// Signing out: the permission is taken back at OpenAI and the kept sign-in is deleted. The file is
// deleted whether or not OpenAI answered; `revoked` says whether it did (false: the person can still
// disconnect Webwalk in ChatGPT's settings). The registration stays, as OpenAI asks, for a later sign-in.
export async function signOut() {
  cancelSignin();
  const t = await read(tokensFile);
  let revoked = null;
  if (t && t.refresh_token && t.client_id) {
    revoked = false;
    try {
      const conf = await openid();
      for (let tries = 0; conf.revoke && tries < 3 && !revoked; tries++) {
        if (tries) await sleep(700 * tries);
        const r = await fetch(conf.revoke, { method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: form({ token: t.refresh_token, token_type_hint: 'refresh_token', client_id: t.client_id }) }).catch(() => null);
        if (r && r.ok) revoked = true;
        else if (r && r.status < 500) break;
      }
    } catch { /* not confirmed */ }
  }
  await rm(tokensFile, { force: true });
  catalog = null;
  changed();
  return { ok: true, revoked };
}

// ---------- the access token ----------

// What OpenAI answers when the token that renews the sign-in is no longer any good: the person has
// disconnected Webwalk, or thirty days went by. The kept sign-in is then of no use and is deleted.
const SPENT = ['invalid_grant', 'invalid_refresh_token', 'token_expired', 'refresh_token_expired', 'refresh_token_invalidated', 'refresh_token_reused'];
let renewing = null;   // one renewal at a time: each one replaces the token the next would need

// The access token, renewed first when it has less than five minutes left, or when `stale` is the one
// OpenAI has just turned down.
async function accessToken(stale = '') {
  const t = await read(tokensFile);
  if (!t || !t.access_token) throw trouble('signin', 'not signed in to ChatGPT');
  if (!t.scopes || !t.scopes.includes(PLAN)) throw trouble('noplan', 'the use of the plan was not allowed');
  const left = Date.parse(t.saved_at) + (Number(t.expires_in) || 0) * 1000 - Date.now();
  if (t.access_token !== stale && left > 5 * 60e3) return t.access_token;
  if (!renewing) renewing = renew(stale).finally(() => { renewing = null; });
  return renewing;
}
async function renew(stale) {
  const t = await read(tokensFile);   // read again: it may have been renewed while this one waited
  if (!t || !t.access_token) throw trouble('signin', 'not signed in to ChatGPT');
  if (t.access_token !== stale && Date.parse(t.saved_at) + (Number(t.expires_in) || 0) * 1000 - Date.now() > 5 * 60e3) return t.access_token;
  const gone = async why => { await rm(tokensFile, { force: true }); catalog = null; changed(); return trouble('signin', why); };
  if (!t.refresh_token) throw await gone('the sign-in has run out and cannot be renewed');
  let r, text = '';
  try {
    r = await fetch(`${AUTH}/api/accounts/oauth/token`, { method: 'POST', signal: AbortSignal.timeout(30000), headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form({ grant_type: 'refresh_token', client_id: t.client_id, refresh_token: t.refresh_token, resource: RESOURCE }) });
    text = await r.text();
  } catch { throw trouble('later', 'OpenAI could not be reached to renew the sign-in'); }
  let n = null;
  try { n = JSON.parse(text); } catch { /* not JSON */ }
  if (!r.ok) {
    const code = String((n && (typeof n.error === 'string' ? n.error : n.error && n.error.code)) || '');
    if (SPENT.includes(code)) throw await gone(`the sign-in is no longer good (${code})`);
    throw trouble(r.status >= 500 ? 'later' : 'unclear', `the sign-in was not renewed (${r.status} ${code})`);
  }
  if (!n || !n.access_token) throw trouble('unclear', 'no token came back from the renewal');
  // The new access token, its time and the new renewing token are kept together or not at all.
  await keep(tokensFile, { ...t, access_token: n.access_token, refresh_token: n.refresh_token || t.refresh_token, token_type: n.token_type || t.token_type, expires_in: Number(n.expires_in) || 3600,
    scopes: n.scope ? String(n.scope).split(/[ +]/).filter(Boolean).sort() : t.scopes, saved_at: new Date().toISOString() });
  return n.access_token;
}

// ---------- the models ----------

let catalog = null;                 // { at, all: Set, shown: [] }: the account's own list, kept for an hour
const unusable = new Set();         // names OpenAI turned down, so that each is asked for only once
async function models(token) {
  if (catalog && Date.now() - catalog.at < 3600e3) return catalog;
  const r = await fetch(`${API}/models`, { signal: AbortSignal.timeout(15000), headers: { authorization: `Bearer ${token}` } });
  if (!r.ok) throw trouble('unclear', `no list of models (${r.status})`);
  const j = await r.json();
  const list = (Array.isArray(j.models) ? j.models : Array.isArray(j.data) ? j.data : []).map(m => ({ name: String(m.slug || m.id || ''), shown: m.visibility === undefined || m.visibility === 'list' })).filter(m => /^[\w.:-]{1,80}$/.test(m.name));
  catalog = { at: Date.now(), all: new Set(list.map(m => m.name)), shown: list.filter(m => m.shown).map(m => m.name) };
  return catalog;
}
// The models the signed-in account may use, as OpenAI lists them for showing.
export async function modelList() { try { return (await models(await accessToken())).shown; } catch { return []; } }

// The model to ask: the one wanted when the account has it. Otherwise one of the account's own: of the
// same family (the word its name ends with) when there is one, a small one for the judge, else the
// first it lists. When the list cannot be had, the wanted name is tried as it is.
async function pick(wanted, fast, token) {
  let c = null;
  try { c = await models(token); } catch { /* asked for by name, then */ }
  if (!c || !c.all.size) return wanted;
  if (c.all.has(wanted) && !unusable.has(wanted)) return wanted;
  const pool = c.shown.filter(m => !unusable.has(m));
  const family = wanted.split('-').pop();
  return pool.find(m => m.endsWith(`-${family}`)) || (fast && pool.find(m => /luna|mini|nano|small|fast|lite/i.test(m))) || pool[0] || wanted;
}

// ---------- asking ----------

// OpenAI wants a stricter kind of schema than Claude Code: every list of allowed words has to say that
// they are words, and limits on how long a list may be are not taken.
function strict(node) {
  if (Array.isArray(node)) return node.map(strict);
  if (!node || typeof node !== 'object') return node;
  const out = Object.fromEntries(Object.entries(node).filter(([k]) => k !== 'maxItems' && k !== 'minItems').map(([k, v]) => [k, strict(v)]));
  if (Array.isArray(out.enum) && !out.type && out.enum.every(x => typeof x === 'string')) out.type = 'string';
  return out;
}

// After OpenAI says a limit is reached, nothing is asked for a minute: the judge alone would otherwise
// send round after round into it.
let resting = 0;
const LIMIT = 'subscription_sharing_usage_limit_exceeded';
const WORDS = {
  [LIMIT]: 'limit',
  subscription_sharing_user_not_eligible: 'notallowed', chatpass_v2_scope_not_authorized: 'notallowed', chatpass_v2_invalid_authorization_context: 'notallowed', subscription_sharing_route_not_supported: 'notallowed',
  subscription_sharing_usage_unavailable: 'later', subscription_sharing_user_unavailable: 'later',
};

// One round with OpenAI. Gives back an answer, a failure, or `again` ("token" or "model") when the
// same question is worth asking once more with another token or another model.
async function once(body, token, search, deadline) {
  let r;
  try {
    r = await fetch(`${API}/responses`, { method: 'POST', signal: AbortSignal.timeout(Math.max(1000, deadline - Date.now())), headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify(body) });
  } catch (err) { return err && err.name === 'TimeoutError' ? { problem: 'timeout', detail: 'no answer in time' } : { problem: 'later', detail: 'OpenAI could not be reached' }; }
  if (!r.ok) {
    let said = '', j = null;
    try { said = await r.text(); j = JSON.parse(said); } catch { /* not JSON */ }
    const error = j && j.error && typeof j.error === 'object' ? j.error : {};
    const code = String(error.code || ''), detail = `${r.status} ${code} ${tidy(error.message || (j && j.detail) || said)}`;
    if (WORDS[code]) return { problem: WORDS[code], detail };
    if (r.status === 429) return { problem: 'limit', detail };
    if (r.status === 401) return { again: 'token', problem: 'signin', detail };
    if (r.status === 403) return { problem: 'notallowed', detail };
    if (r.status >= 500) return { problem: 'later', detail };
    if (error.param === 'model' || /model/i.test(`${code} ${error.message || ''}`)) return { again: 'model', problem: 'unclear', detail };
    return { problem: 'unclear', detail };
  }
  // The answer comes as a stream of events, one to a "data:" line. Kept from them: the words, every
  // kind of thing the model did besides think and speak, and how it ended.
  let text = '', done = false, failed = null, buf = '', usage = null, searches = 0;
  const did = new Set();
  const event = e => {
    if (!e || typeof e !== 'object') return;
    if (e.type === 'response.output_text.delta' && typeof e.delta === 'string') text += e.delta;
    else if (e.type === 'response.output_item.done' && e.item && !['message', 'reasoning'].includes(e.item.type)) { did.add(String(e.item.type)); if (e.item.type === 'web_search_call') searches += 1; }
    else if (e.type === 'response.completed') { done = true; usage = costOf(e.response && e.response.usage, searches); }
    else if (e.type === 'response.failed' || e.type === 'response.incomplete' || e.type === 'error') {
      const error = (e.response && (e.response.error || e.response.incomplete_details)) || e.error || e;
      failed = { code: String(error.code || error.reason || ''), detail: tidy(error.message || error.code || error.reason || e.type) };
    }
  };
  try {
    for await (const chunk of r.body) {
      buf += Buffer.from(chunk).toString('utf8');
      for (let i; (i = buf.indexOf('\n')) >= 0;) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.startsWith('data:')) { try { event(JSON.parse(line.slice(5))); } catch { /* a line that is not an event */ } }
      }
    }
  } catch (err) { if (!failed && !done) return err && err.name === 'TimeoutError' ? { problem: 'timeout', detail: 'the answer did not finish in time' } : { problem: 'later', detail: 'the answer broke off on its way' }; }
  if (failed) return { problem: WORDS[failed.code] || 'unclear', detail: `${failed.code} ${failed.detail}` };
  if (!done) return { problem: 'unclear', detail: 'the answer ended before it was complete' };
  // The only thing a model may do besides speak is search, and only when it was given the search.
  const extra = [...did].filter(d => !(search && d === 'web_search_call'));
  if (extra.length) return { problem: 'unclear', detail: `the model did something it was not given (${extra.join(', ')}), so its answer was dropped` };
  let answer = null;
  try { answer = JSON.parse(text); } catch { /* not the shape that was asked for */ }
  if (!answer || typeof answer !== 'object') return { problem: 'unclear', detail: `not an answer in the shape asked for: ${tidy(text).slice(0, 120)}`, usage };
  return { answer, did: [...did], usage };
}

// What OpenAI says an answer cost, as plain numbers: the tokens read (and how many of those it had
// read before), the tokens written (and how many of those were thinking), and the searches made.
function costOf(u, searches) {
  const n = v => (Number.isFinite(Number(v)) ? Number(v) : null);
  if (!u || typeof u !== 'object') return null;
  return { in: n(u.input_tokens), cached: n(u.input_tokens_details && u.input_tokens_details.cached_tokens), out: n(u.output_tokens), thought: n(u.output_tokens_details && u.output_tokens_details.reasoning_tokens), searches };
}

// One question to one of OpenAI's models on the person's plan. `name` says whose question it is,
// `system` is the instructions, `schema` the shape of the answer, `search` whether web search is given,
// `fast` whether a small model will do when the wanted one is not there.
// Returns { ok: true, answer, ms, model, did } or { ok: false, problem, detail, ms } where problem is
// one of "signin", "noplan", "limit" (OpenAI says a usage limit is reached), "notallowed" (the account
// may not use its plan this way), "later" (OpenAI was not reached or is not answering), "timeout" and
// "unclear".
export async function askChatGPT({ name, system, schema, prompt, search = false, model = MODEL, fast = false, timeout = 90000, effort = EFFORT }) {
  const started = Date.now(), deadline = started + timeout;
  const fail = (problem, detail) => ({ ok: false, problem, detail: tidy(detail), ms: Date.now() - started });
  if (Date.now() < resting) return fail('limit', 'a usage limit was reached a moment ago');
  let token, use, r = null;
  try { token = await accessToken(); } catch (err) { return fail(err.problem || 'unclear', err.message); }
  use = await pick(model, fast, token);
  for (let renewed = false, swapped = false; ;) {
    const body = { model: use, instructions: system, input: [{ role: 'user', content: prompt }], text: { format: { type: 'json_schema', name: `${name.replace(/[^\w-]/g, '_')}_answer`, schema: strict(schema), strict: true } },
      reasoning: { effort }, store: false, stream: true,
      // The one tool there is, and only for the scout: OpenAI's web search, answering from its own index.
      ...(search ? { tools: [{ type: 'web_search', external_web_access: false }] } : {}) };
    r = await once(body, token, search, deadline);
    if (r.again === 'token' && !renewed) {
      // The token was turned down. It is renewed once, out of turn, and the question asked again.
      renewed = true;
      try { token = await accessToken(token); } catch (err) { return fail(err.problem || 'unclear', err.message); }
      continue;
    }
    if (r.again === 'model' && !swapped) {
      // A model OpenAI does not have for this account: another from the account's list is asked once.
      swapped = true;
      unusable.add(use);
      const other = await pick(model, fast, token);
      if (other !== use) { use = other; continue; }
    }
    break;
  }
  // With UMANGO_DIAG=1 each question says how long it took, what the model did and how it ended.
  if (process.env.UMANGO_DIAG === '1') console.log(`[diag chatgpt/${name}] ${Date.now() - started} ms, model ${use}, did: ${(r.did || []).join(', ') || 'nothing but speak'}, ${r.answer ? 'answered' : `${r.problem}: ${tidy(r.detail)}`}`);
  if (USAGE_LOG) await appendFile(USAGE_LOG, `${JSON.stringify({ when: new Date().toISOString(), name, model: use, effort, ms: Date.now() - started, ...(r.answer ? {} : { problem: r.problem }), ...(r.usage || {}) })}\n`).catch(() => {});
  if (r.answer) return { ok: true, answer: r.answer, ms: Date.now() - started, model: use, did: r.did };
  if (r.problem === 'limit') resting = Date.now() + 60e3;
  return fail(r.problem, r.detail);
}
