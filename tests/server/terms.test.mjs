// Agreeing to the terms: what the server says before and after, what it keeps, and whom it lets agree.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const about = 'agreeing to the terms: asked until agreed, kept in the data folder, only from the app itself';
// Every copy starts as agreed (see the harness); this one starts as a new person's.
export const prepare = ({ dataDir }) => rmSync(join(dataDir, 'agreed.json'), { force: true });

export default async function ({ base, call, dataDir, check }) {
  const file = join(dataDir, 'agreed.json');
  let r = await call('GET', 'terms');
  check('a new copy says the terms are not agreed to, and which day\'s terms they are', r.status === 200 && r.data.agreed === false && /^\d{4}-\d{2}-\d{2}$/.test(r.data.of), JSON.stringify(r.data));
  const of = r.data.of;

  const from = async origin => (await fetch(`${base}/api/terms/agree`, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: '{}' })).status;
  check('a page of some other site cannot agree for the person', await from('https://example.com') === 403 && await from('http://localhost.example.com') === 403 && !existsSync(file));
  check('and nothing was kept', (await call('GET', 'terms')).data.agreed === false);

  r = await call('POST', 'terms/agree', {});
  check('agreeing is answered with "agreed"', r.status === 200 && r.data.agreed === true && r.data.of === of, JSON.stringify(r.data));
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  check('what is kept is the day of the terms and when, and nothing else', kept.terms === of && !Number.isNaN(Date.parse(kept.when)) && Object.keys(kept).sort().join() === 'terms,when', JSON.stringify(kept));
  check('asked again, the answer is still "agreed"', (await call('GET', 'terms')).data.agreed === true);

  writeFileSync(file, JSON.stringify({ terms: '2020-01-01', when: '2020-01-01T00:00:00.000Z' }));
  check('an agreement to older terms does not count for these', (await call('GET', 'terms')).data.agreed === false);
  writeFileSync(file, 'not a record at all');
  check('nor does a file that cannot be read', (await call('GET', 'terms')).data.agreed === false);
  check('the app\'s own page may agree', await from('http://localhost:5183') === 200 && (await call('GET', 'terms')).data.agreed === true);
}
