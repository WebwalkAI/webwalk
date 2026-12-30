// Builds the Windows installer that goes out to people: signed, and able to update itself.
//
//   npm run dist:signed
//
// "npm run dist" stays as it was: an unsigned installer for trying a build on this computer, which
// never updates itself. This one adds two things to it, and refuses to build when either is not ready.
//
//   1. Signing, with the company's account at Microsoft's Artifact Signing (formerly Trusted Signing).
//      The four names of that account are in release.json under "signing"; none of them is a secret,
//      but they are kept out of package.json, because that file goes into every installer. The three secrets are read from the environment and are never written anywhere:
//      AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET, of an app registration that holds the
//      role "Artifact Signing Certificate Profile Signer". The build tool fetches Microsoft's signing
//      module for PowerShell the first time ("TrustedSigning", for this Windows user only).
//
//   2. The updater. The build is told where newer versions are published (release.json, "updates": a
//      public repository's Releases on GitHub), which puts app-update.yml into the app and latest.yml
//      beside the installer. shell/updates.mjs does the rest. An installed copy checks every update's
//      signature against the publisher named here, so the two always go together.
//
// It builds and checks; it publishes nothing. Putting the three files it names into a release on
// GitHub makes the version public, and every installed copy then takes it, so that is a separate
// step, done on purpose.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const named = (() => { try { return JSON.parse(readFileSync(join(root, 'release.json'), 'utf8')); } catch { return {}; } })();
const { signing = {}, updates = {} } = named;
const stop = lines => { console.error(['', 'Not built.', ...[].concat(lines).map(l => `  - ${l}`), ''].join('\n')); process.exit(1); };

// ---------- what has to be there before anything is built ----------

if (process.platform !== 'win32') stop('This builds the Windows installer, and signs it with a Windows tool. Run it on Windows.');
const wanted = [
  [signing.endpoint, /^https:\/\/[a-z0-9-]{2,20}\.codesigning\.azure\.net\/?$/, 'signing.endpoint in release.json:the address on the signing account\'s Overview page in Azure (https://….codesigning.azure.net/)'],
  [signing.account, /^[A-Za-z][A-Za-z0-9]{2,23}$/, 'signing.account in release.json:the name of the Artifact Signing account'],
  [signing.profile, /^[A-Za-z0-9][\w-]{1,63}$/, 'signing.profile in release.json:the name of the certificate profile (Public Trust)'],
  [signing.publisher, /^[^"\r\n]{2,120}$/, 'signing.publisher in release.json:the organization\'s name exactly as the certificate has it'],
  [updates.owner, /^[A-Za-z0-9-]{1,39}$/, 'updates.owner in release.json:the GitHub organisation that publishes the versions'],
  [updates.repo, /^[\w.-]{1,100}$/, 'updates.repo in release.json:the public repository whose Releases hold the versions'],
];
const missing = wanted.filter(([value, shape]) => typeof value !== 'string' || !shape.test(value)).map(([, , what]) => what);
for (const name of ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET']) if (!process.env[name]) missing.push(`${name} in the environment (a secret of the signing account; never put it in a file of this project)`);
if (!/^\d+\.\d+\.\d+$/.test(pkg.version)) missing.push(`a version of three numbers in package.json (it is "${pkg.version}")`);
if (missing.length) stop(['These are missing or not of the right shape:', ...missing.map(m => `  ${m}`)]);

// The place the installed copies will look has to exist and be public, or every one of them would ask
// in vain for good. And the version has to be newer than the last one published, or nobody would take it.
const github = async path => {
  const res = await fetch(`https://api.github.com/repos/${updates.owner}/${updates.repo}${path}`, { headers: { 'user-agent': 'webwalk-build', accept: 'application/vnd.github+json' } }).catch(() => null);
  return res ? { status: res.status, body: await res.json().catch(() => ({})) } : { status: 0, body: {} };
};
const numbers = v => String(v).replace(/^v/, '').split('.').map(Number);
const newer = (a, b) => { const x = numbers(a), y = numbers(b); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
const repo = await github('');
if (repo.status !== 200 || repo.body.private !== false) stop(`The repository ${updates.owner}/${updates.repo} was not found as a public one on GitHub (answer ${repo.status || 'none'}). Installed copies read its Releases without signing in, so it has to exist and be public.`);
const last = await github('/releases/latest');
if (last.status === 200 && !newer(pkg.version, last.body.tag_name)) stop(`The last version published is ${last.body.tag_name}, and package.json says ${pkg.version}. Raise the version first: installed copies only take a higher one.`);
if (![200, 404].includes(last.status)) stop(`GitHub did not say which version was published last (answer ${last.status || 'none'}). Try again in a while.`);

// ---------- the build ----------

// What an earlier build left behind must not be taken for this one's.
const dist = join(root, 'dist');
rmSync(join(dist, 'latest.yml'), { force: true });

const { build, Platform, Arch } = (await import('electron-builder')).default;
await build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget('nsis', Arch.x64),
  publish: 'never',
  // Added to the "build" settings of package.json, which stay as they are for everything else. There,
  // "publish" is null on purpose: left to itself the build tool takes the place to publish from this
  // folder's git remote, which is the private repository, and writes it into every app it builds.
  config: {
    win: { azureSignOptions: { publisherName: signing.publisher, endpoint: signing.endpoint, codeSigningAccountName: signing.account, certificateProfileName: signing.profile } },
    publish: [{ provider: 'github', owner: updates.owner, repo: updates.repo, releaseType: 'release' }],
  },
});

// ---------- what came out, looked at before anybody is told it is ready ----------

const installer = join(dist, `Webwalk-Setup-${pkg.version}.exe`);
const files = [installer, `${installer}.blockmap`, join(dist, 'latest.yml')];
const wrong = files.filter(f => !existsSync(f)).map(f => `${f} was not made`);
if (existsSync(files[2]) && !readFileSync(files[2], 'utf8').split(/\r?\n/).includes(`version: ${pkg.version}`)) wrong.push('latest.yml does not name this version');
const inApp = join(dist, 'win-unpacked', 'resources', 'app-update.yml');
if (!existsSync(inApp) || !/^publisherName:/m.test(readFileSync(inApp, 'utf8'))) wrong.push('the app was built without the publisher to check updates against (resources/app-update.yml), so it would never update itself');
// Windows itself is asked whether it accepts the signature, and whose it is. The list of places to
// find PowerShell modules is not passed on: when this is started from the newer PowerShell, that list
// names the newer one's modules, and the PowerShell that comes with Windows then fails to load its own.
const signatureOf = file => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'));
  try {
    const said = JSON.parse(execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$s = Get-AuthenticodeSignature -LiteralPath $env:WEBWALK_FILE; @{ status = [string]$s.Status; subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress'],
    { env: { ...env, WEBWALK_FILE: file }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    return said.status ? said : { status: 'could not be read', subject: '' };
  } catch { return { status: 'could not be read', subject: '' }; }
};
for (const file of [installer, join(dist, 'win-unpacked', 'Webwalk.exe')]) {
  if (!existsSync(file)) continue;
  const s = signatureOf(file);
  if (s.status !== 'Valid' || !String(s.subject).includes(`CN=${signing.publisher}`)) wrong.push(`${file}: Windows says its signature is "${s.status}", by "${s.subject || 'nobody'}"; wanted a valid one by "${signing.publisher}"`);
}
if (wrong.length) stop(['The build finished, but it is not fit to publish:', ...wrong.map(w => `  ${w}`)]);

console.log(['',
  `Version ${pkg.version} is built, signed by "${signing.publisher}", and will look for newer versions at github.com/${updates.owner}/${updates.repo}.`,
  'Nothing was published. To publish it, a release tagged v' + pkg.version + ' in that repository has to hold these three files:',
  ...files.map(f => `  ${f}`),
  'For example, once you mean it:',
  `  gh release create v${pkg.version} --repo ${updates.owner}/${updates.repo} --title "Webwalk ${pkg.version}" --notes "" ${files.map(f => `"${f}"`).join(' ')}`,
  'The public get page names one version\'s installer (DOWNLOAD in get.html). It may stay behind, since an installed copy',
  'updates itself; to hand out this version from the start, raise it there and publish the page again.',
  ''].join('\n'));
