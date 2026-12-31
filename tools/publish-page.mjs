// Copies the swipe page and what it needs into the folder of the public page's repo, so that shared
// links (https://webwalk.ai/#webwalk-…) play in a browser with nothing installed. The page
// where Webwalk can be had (get.html) goes with it.
//
//   node tools/publish-page.mjs              copies into ../webwalkai.github.io
//   node tools/publish-page.mjs some/folder  copies somewhere else
//
// It only copies. Committing and pushing that repo is a separate step, done on purpose: whatever is
// pushed there is public at once.
import { resolve4 } from 'node:dns/promises';
import { cpSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = resolve(process.argv[2] || join(root, '..', 'webwalkai.github.io'));

// The site is served by GitHub Pages under a name of our own. The file CNAME in the public repo is
// what tells GitHub so, and from the moment it is there the old address (webwalkai.github.io) sends
// every browser on to the name in it. So it goes out only when that name already leads to GitHub's
// servers (their four addresses, from GitHub's page about a custom domain); with the name leading
// anywhere else, pushing the file would take the whole site down, and nothing is copied.
const SITE = 'webwalk.ai';
const GITHUB_PAGES = ['185.199.108.153', '185.199.109.153', '185.199.110.153', '185.199.111.153'];
const leadsTo = await resolve4(SITE).catch(() => []);
if (!leadsTo.length || !leadsTo.every(address => GITHUB_PAGES.includes(address))) throw new Error(`${SITE} does not lead to GitHub Pages yet (it leads to ${leadsTo.join(', ') || 'nowhere'}). Set its DNS records first. Nothing was copied.`);

mkdirSync(join(out, 'fonts'), { recursive: true });
writeFileSync(join(out, 'CNAME'), `${SITE}\n`);

// The privacy page and the terms go out only when nothing on them is still open. A place that is not
// settled is marked class="open" on the page, and the links to the two pages are in the others, so
// with one such mark left nothing at all is copied.
const WORDS = ['privacy.html', 'terms.html'];
for (const file of WORDS) {
  const open = (readFileSync(join(root, file), 'utf8').match(/class="open"/g) || []).length;
  if (open) throw new Error(`${file} still has ${open} place${open === 1 ? '' : 's'} marked "open". Settle them first. Nothing was copied.`);
}

// The pages, their shared look and icons, the counting, the fonts with their licences, and the two
// pictures a link's preview and the browser tab ask for. Nothing else of the app goes out.
for (const file of ['index.html', 'get.html', ...WORDS, 'ui.css', 'ui.js', 'count.js']) cpSync(join(root, file), join(out, file));

// The sign-up form can be held back: while this is true the public copy of get.html goes out with no
// place to send an address, and so says that the list is not open yet. It was held back from
// 2026-12-01, while Chrome showed a "Dangerous site" warning for the site, because a form that posts
// to a Google script is a thing phishing pages do. Google's review cleared the site on 2026-12-02 and
// the form was let out on 2026-12-03. Make this true again if the warning comes back.
const HOLD_LIST = false;
if (HOLD_LIST) {
  const page = readFileSync(join(root, 'get.html'), 'utf8');
  const line = /const LIST_AT = '[^']*';/g;
  if ((page.match(line) || []).length !== 1) throw new Error('get.html: the LIST_AT line was not found once, so the form could not be held back. Nothing more was copied.');
  writeFileSync(join(out, 'get.html'), page.replace(line, "const LIST_AT = '';"));
  console.log('The sign-up form is held back: the public get.html takes no addresses.');
}
// The file by which Google's Search Console knows who looks after the site. It has to stay there.
for (const file of readdirSync(root).filter(name => /^google[0-9a-f]{8,}\.html$/.test(name))) cpSync(join(root, file), join(out, file));
for (const file of readdirSync(join(root, 'fonts'))) cpSync(join(root, 'fonts', file), join(out, 'fonts', file));
cpSync(join(root, 'icons', 'icon.ico'), join(out, 'favicon.ico'));
cpSync(join(root, 'icons', 'icon-512.png'), join(out, 'icon-512.png'));
// What a search engine goes by: the list of the pages worth listing, and a file that says nothing is
// kept from it and where that list is. The swipe page is not in the list. With no feed it only leads
// on to get.html, and a feed is in what follows "#", which is never sent to anyone. Each page in the
// list also names its own address in its head (rel="canonical"), and the two have to agree.
const LISTED = ['get.html', ...WORDS];
for (const file of LISTED) {
  if (!readFileSync(join(root, file), 'utf8').includes(`<link rel="canonical" href="https://${SITE}/${file}">`)) throw new Error(`${file} does not name https://${SITE}/${file} as its own address (rel="canonical"). The pages were copied; the list for search engines was not written.`);
}
writeFileSync(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${LISTED.map(file => `  <url><loc>https://${SITE}/${file}</loc></url>`).join('\n')}
</urlset>
`);
writeFileSync(join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: https://${SITE}/sitemap.xml\n`);
writeFileSync(join(out, '.nojekyll'), '');   // tells GitHub Pages to serve the files as they are
writeFileSync(join(out, 'README.md'), `# The Webwalk feed page

This is the page that plays a feed shared from Webwalk. A link to it carries the feed after the \`#\`:
its name, how it is made, and the numbers of its first videos. That part of a link never leaves the
browser of the person who opens it, so this site receives nothing about what anybody watches.

Opened with no link, it plays nothing and leads on to the page about Webwalk. Webwalk is an
independent project and is not affiliated with YouTube, TikTok or Facebook; the videos of a feed
play in YouTube's and TikTok's own players.

\`get.html\` is the page where Webwalk can be had. \`privacy.html\` says what Webwalk keeps and sends,
and \`terms.html\` holds the terms of use.

Both pages count what happens on them by a short fixed name ("a link was opened", "its last video was
reached"), without cookies and without anything that tells one visitor from another. \`count.js\` is
the whole of it, and says what is and is not sent.

The files here are copies made from the app's own sources. Changes are made there, not here.
`);
console.log(`Copied the page to ${out}`);
