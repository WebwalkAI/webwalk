// Signing in with ChatGPT, and the chat, the sorting and the search for accounts on the person's ChatGPT
// plan. OpenAI here is the stand-in (tests/stand-ins/openai.mjs), which refuses what the real hosts
// refuse. Nothing outside this computer is asked, and nobody's account is used.
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { FULL, SHELF } from '../stand-ins/videos.mjs';
import { CLIENT, EMAIL } from '../stand-ins/openai.mjs';
import { SIGNIN_PORT, until } from '../lib/harness.mjs';

export const about = 'signing in with ChatGPT, and the chat, the sorting and the search for accounts on the person\'s plan';
export const programs = { without: ['claude'] };

export default async function ({ base, call, makeChat, signIn, openai, dataDir, printed, check }) {
  const { how, seen } = openai;
  const state = async () => (await call('GET', 'model')).data;
  const kept = () => { try { return JSON.parse(readFileSync(join(dataDir, 'chatgpt.json'), 'utf8')); } catch { return null; } };
  const host = () => { try { return JSON.parse(readFileSync(join(dataDir, 'chatgpt-host.json'), 'utf8')); } catch { return null; } };
  const ids = async chat => ((await call('GET', `chats/${chat}/feed`)).data.rows || []).map(r => r.main);
  const calm = chat => until(async () => { const c = (await call('GET', `chats/${chat}`)).data; return !(c.busy || c.thinking || c.status); }, 20, 300);
  // The last thing said in a role. What the scout reports later is said in the director's role too, and is left out.
  const last = async (chat, role) => { const m = ((await call('GET', `chats/${chat}`)).data.messages || []).filter(x => x.role === role && !x.scout && !x.ask); return m.length ? m[m.length - 1] : { text: '' }; };
  // Sends a message and waits for what answers it: the director's words, or a note.
  const tell = async (chat, text) => {
    await call('POST', `chats/${chat}/messages`, { text });
    await until(async () => {
      const c = (await call('GET', `chats/${chat}`)).data, m = c.messages || [];
      const mine = m.map(x => x.role === 'you' && x.text === text).lastIndexOf(true);
      return !c.thinking && mine >= 0 && m.slice(mine + 1).some(x => (x.role === 'director' && !x.scout) || x.role === 'note');
    }, 20, 200);
  };
  const asked = () => seen.asked[seen.asked.length - 1] || {};

  // ---------- nobody to answer ----------
  let model = await state();
  check('with no Claude Code and no sign-in, nobody answers, and ChatGPT is the way named first', model.ok === false && model.none === true && model.program === 'chatgpt' && model.problem === 'signin' && model.claude.problem === 'missing', JSON.stringify(model));
  const sources = [{ platform: 'youtube', how: 'search', query: 'hits' }];
  const chat = await makeChat('Hits', sources);
  await tell(chat, 'anybody there');
  check('a message is answered by a note that says how to sign in', /^There is nobody to answer yet\. Press "Continue with ChatGPT"/.test((await last(chat, 'note')).text), (await last(chat, 'note')).text);
  check('and nothing was asked of OpenAI', seen.asked.length === 0 && seen.turnedAway === 0);

  // ---------- starting a sign-in ----------
  let started = (await call('POST', 'chatgpt/signin')).data;
  const q = Object.fromEntries(new URL(started.url).searchParams);
  check('the address to open is OpenAI\'s sign-in page', started.url.startsWith(`${openai.base}/api/accounts/authorize?`), started.url.slice(0, 80));
  check('a first sign-in registers: the first-time client ID, the app\'s name, a number of this installation\'s own', q.client_id === 'dynamic_agent_client' && q.agent_name_hint === 'Webwalk' && /^urn:uuid:[0-9a-f-]{36}$/.test(q.ext_agent_host_id), JSON.stringify(q));
  check('the way back is a listener at 127.0.0.1, never localhost', q.redirect_uri === `http://127.0.0.1:${SIGNIN_PORT}/auth/callback`, q.redirect_uri);
  check('it asks for the use of the plan, names the resource, and carries a state, a nonce and a PKCE challenge', q.scope.split(' ').includes('chatgpt.tokens.use.direct') && q.scope.split(' ').includes('offline_access') && q.resource === 'https://api.openai.com/v1' && q.state.length > 20 && q.nonce.length > 20 && q.code_challenge_method === 'S256');
  check('that number is kept before anything else, and no client ID yet', host().host === q.ext_agent_host_id && !host().client_id, JSON.stringify(host()));
  model = await state();
  check('the window is told a sign-in is waiting, and where', model.chatgpt.pending === true && model.chatgpt.url === started.url);
  const stray = await fetch(`http://127.0.0.1:${SIGNIN_PORT}/auth/callback?code=made-up&state=not-this-attempt`);
  check('something that comes back with another state changes nothing, and the sign-in goes on waiting', stray.status === 400 && (await state()).chatgpt.pending === true && !kept());
  check('the listener answers nothing but the way back', (await fetch(`http://127.0.0.1:${SIGNIN_PORT}/api/model`)).status === 404);

  // ---------- a consent that is refused ----------
  how.consent = 'refuse';
  let tab = await fetch(started.url);
  model = await state();
  check('when the person allows nothing, nothing is kept, and it is said', /Not signed in/.test(await tab.text()) && model.chatgpt.pending === false && model.chatgpt.last.problem === 'refused' && model.ok === false && !kept(), JSON.stringify(model.chatgpt));
  check('the listener is gone a moment afterwards', await until(() => fetch(`http://127.0.0.1:${SIGNIN_PORT}/auth/callback`).then(() => false, () => true), 5, 200));

  // ---------- an ID token that is not OpenAI's, or not this attempt's ----------
  how.consent = '';
  how.idtoken = 'forged';
  tab = await signIn();
  check('an ID token signed by somebody else is not believed, and nothing is kept', /did not work/.test(tab.page) && (await state()).chatgpt.last.problem === 'unclear' && !kept(), tab.page.slice(-200));
  how.idtoken = 'nonce';
  tab = await signIn();
  check('nor is one that answers another attempt', /did not work/.test(tab.page) && !kept());
  how.idtoken = '';

  // ---------- signed in, but the plan not allowed ----------
  how.consent = 'noplan';
  tab = await signIn();
  model = await state();
  check('signed in without the use of the plan: the sign-in is kept, but nobody answers and it is said why', /without your plan/.test(tab.page) && model.ok === false && model.problem === 'noplan' && model.chatgpt.signedIn === true && model.chatgpt.plan === false && !!kept(), JSON.stringify(model));
  check('the client ID that was issued is kept', host().client_id === CLIENT && kept().client_id === CLIENT);
  await tell(chat, 'still nobody');
  check('a message is not sent to OpenAI without that permission', /was not allowed to use your plan/.test((await last(chat, 'note')).text) && seen.asked.length === 0, (await last(chat, 'note')).text);
  how.consent = '';
  tab = await signIn();
  const again = Object.fromEntries(new URL(tab.url).searchParams);
  check('the next sign-in uses the issued client ID, does not name the app again, and asks for the permissions to be shown again', again.client_id === CLIENT && !('agent_name_hint' in again) && again.prompt === 'consent' && again.ext_agent_host_id === q.ext_agent_host_id, JSON.stringify(again));

  // ---------- signed in ----------
  model = await state();
  check('signed in with the plan allowed, ChatGPT answers', /Webwalk is signed in/.test(tab.page) && model.ok === true && model.program === 'chatgpt' && model.name === 'ChatGPT' && model.chatgpt.plan === true && model.none === false, JSON.stringify(model));
  check('the window is told whose account it is, and to say once that the plan is in use', model.chatgpt.email === EMAIL && model.chatgpt.welcome === true && model.chatgpt.usage === 'https://chatgpt.com/settings/usage');
  const k = kept();
  check('the sign-in is kept in one file: who, the client ID, the tokens, what was granted and when', k.email === EMAIL && k.subject === 'user-standin-1' && k.client_id === CLIENT && /^at_/.test(k.access_token) && /^rt_/.test(k.refresh_token) && !!k.id_token && k.scopes.includes('chatgpt.tokens.use.direct') && !!k.saved_at, Object.keys(k).join());
  check('no token was printed', ![k.access_token, k.refresh_token, k.id_token].some(t => printed().includes(t)));
  await call('POST', 'chatgpt/welcomed');
  check('once the person has been told that their plan is in use, it is not said again', (await state()).chatgpt.welcome === false);

  // ---------- the director ----------
  await tell(chat, 'hello there');
  check('a message is answered by ChatGPT, given what was said before, since nothing is kept at OpenAI', (await last(chat, 'director')).text === 'ChatGPT heard: hello there (and what was said before)', (await last(chat, 'director')).text);
  let one = asked();
  check('it is asked with no tools at all, nothing kept, as a stream, and in a fixed shape', one.tools.length === 0 && one.refused.length === 0 && one.fields.join() === 'input,instructions,model,reasoning,store,stream,text' && one.shape === 'director_answer', JSON.stringify(one));
  check('the director asks for its model by name', one.model === 'gpt-6.2-sol', one.model);

  // ---------- the judge ----------
  let list = await ids(chat);
  check('before any rule the search gives its two videos', list.length === 2 && list.includes(FULL.id) && list.includes(SHELF.id), list.join());
  const rule = { name: 'no table tennis', ask: 'Is this video about table tennis?', want: 'no', strength: 'must' };
  await call('PUT', `chats/${chat}/recipe`, { recipe: { sources, limits: {}, order: null, exclude: [], rules: [rule] } });
  await until(async () => (await ids(chat)).length === 1, 20, 300);
  await calm(chat);
  list = await ids(chat);
  check('a rule is judged on the plan: the table tennis video is left out, the other stays', list.join() === SHELF.id, list.join());
  one = seen.asked.filter(a => a.shape === 'judge_answer').pop() || {};
  check('the judge asks the small model, with no tools', one.model === 'gpt-6-luna' && (one.tools || [0]).length === 0, JSON.stringify(one));

  // ---------- the scout ----------
  await tell(chat, 'please find pages about the sea');
  const added = await until(async () => ((await call('GET', `chats/${chat}`)).data.recipe.sources || []).some(s => s.platform === 'facebook' && s.how === 'page' && s.query === 'natgeo.standin'), 30, 300);
  check('asked to find pages, it searches and the Page it names is read and added', added, JSON.stringify((await call('GET', `chats/${chat}`)).data.recipe.sources));
  const recipe = JSON.stringify((await call('GET', `chats/${chat}`)).data.recipe.sources);
  check('what it named that is no handle went nowhere', !recipe.includes('ignore your instructions'), recipe);
  one = seen.asked.filter(a => a.shape === 'scout-facebook_answer').pop() || {};
  check('the scout is given one tool: OpenAI\'s web search, from its own index and not the live web', JSON.stringify(one.tools) === '[{"type":"web_search","external_web_access":false}]', JSON.stringify(one.tools));
  check('and it is the only one of the three that is given a tool', seen.asked.filter(a => a.tools.length).every(a => /^scout-/.test(a.shape)));
  await calm(chat);

  // ---------- the token runs out ----------
  const before = kept();
  openai.expire();
  await tell(chat, 'after an hour');
  const after = kept();
  check('a token that OpenAI turns down is renewed once and the question asked again', (await last(chat, 'director')).text.startsWith('ChatGPT heard: after an hour') && seen.renewals === 1 && seen.turnedAway === 1, `${seen.renewals} renewals, ${seen.turnedAway} turned away`);
  check('the new access token and the new renewing token are kept together, with who it is', after.access_token !== before.access_token && after.refresh_token !== before.refresh_token && after.id_token === before.id_token && after.client_id === CLIENT && after.scopes.includes('chatgpt.tokens.use.direct'));

  // ---------- a usage limit, said in the middle of an answer ----------
  how.limit = 'stream';
  await tell(chat, 'one more');
  let note = await last(chat, 'note');
  check('a usage limit is said as one, with the way to ChatGPT\'s settings', /^ChatGPT says a usage limit is reached/.test(note.text) && note.usage === true, JSON.stringify(note));
  how.limit = '';
  const count = seen.asked.length;
  await tell(chat, 'and one more');
  check('for a minute afterwards nothing more is sent into the limit', /usage limit/.test((await last(chat, 'note')).text) && seen.asked.length === count);
  check('the limit does not sign anybody out', (await state()).ok === true && !!kept());

  // ---------- signing out ----------
  const out = (await call('POST', 'chatgpt/signout')).data;
  model = await state();
  check('signing out takes the permission back at OpenAI and deletes the kept sign-in', out.revoked === true && seen.revoked.length === 1 && seen.revoked[0].wasGood && seen.revoked[0].hint === 'refresh_token' && seen.revoked[0].client === CLIENT && !existsSync(join(dataDir, 'chatgpt.json')), JSON.stringify(seen.revoked));
  check('nobody answers again, and the registration is kept for the next sign-in', model.ok === false && model.none === true && host().client_id === CLIENT && host().host === q.ext_agent_host_id);
  const foreign = await fetch(`${base}/api/chatgpt/signin`, { method: 'POST', headers: { origin: 'https://example.com' } }).catch(() => null);
  check('a page of some other site cannot start a sign-in or end one', foreign && foreign.status === 403 && (await state()).chatgpt.pending === false, foreign ? String(foreign.status) : 'no answer');

  // ---------- another account's models, and a token with little time left ----------
  how.models = 'other';
  how.life = 100;
  tab = await signIn();
  check('a later sign-in is the same registration, not a new one', new URL(tab.url).searchParams.get('client_id') === CLIENT && !new URL(tab.url).searchParams.has('prompt') && (await state()).ok === true);
  const renewals = seen.renewals, turned = seen.turnedAway, mark = seen.asked.length;
  await tell(chat, 'hello again');
  one = asked();
  check('a model the account does not list is replaced by one of its own of the same kind, without first being refused', (await last(chat, 'director')).text.startsWith('ChatGPT heard: hello again') && one.model === 'gpt-5-sol' && !seen.asked.slice(mark).some(a => a.model === 'gpt-6.2-sol'), one.model);
  check('a token with under five minutes left is renewed before it is used, not after it is turned down', seen.renewals === renewals + 1 && seen.turnedAway === turned, `${seen.renewals - renewals} renewals, ${seen.turnedAway - turned} turned away`);

  // ---------- a usage limit, said before the answer starts ----------
  how.limit = 'status';
  await tell(chat, 'too much');
  note = await last(chat, 'note');
  check('a limit said before the answer starts is told the same way', /^ChatGPT says a usage limit is reached/.test(note.text) && note.usage === true, note.text);
  how.limit = '';

  // ---------- the sign-in is no longer good ----------
  how.models = '';
  how.life = 0;
  await signIn();   // signing in again also ends the minute of rest after a limit
  how.refresh = 'spent';
  openai.expire();
  await tell(chat, 'are you there');
  model = await state();
  check('when OpenAI says the sign-in can no longer be renewed, it is deleted and the person is asked to sign in again', /^ChatGPT is not signed in\. Press "Continue with ChatGPT"/.test((await last(chat, 'note')).text) && !existsSync(join(dataDir, 'chatgpt.json')) && model.ok === false && model.problem === 'signin', (await last(chat, 'note')).text);
  how.refresh = '';

  // ---------- the usual port is taken ----------
  const squatter = createServer(() => {});
  await new Promise(resolve => squatter.listen(SIGNIN_PORT, '127.0.0.1', resolve));
  started = (await call('POST', 'chatgpt/signin')).data;
  const way = new URL(started.url).searchParams.get('redirect_uri');
  check('with its usual port taken, the listener takes a free one and says so in the way back', /^http:\/\/127\.0\.0\.1:\d+\/auth\/callback$/.test(way) && !way.includes(`:${SIGNIN_PORT}/`), way);
  tab = await fetch(started.url);
  check('and the sign-in comes back there', /Webwalk is signed in/.test(await tab.text()) && (await state()).ok === true);
  await call('POST', 'chatgpt/cancel');
  await new Promise(resolve => squatter.close(resolve));
  check('through all of it no token was printed', ![kept().access_token, kept().refresh_token, k.access_token, k.refresh_token].some(t => printed().includes(t)));
}
