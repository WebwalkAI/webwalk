// Puts runs of the measuring side by side: for each wish its fit in every run, the mean, and how far
// the runs are apart. A wish's number moves by itself from run to run, because the director writes
// another recipe each time; a change to the app has only made feeds better when it moves the mean by
// more than that.
//
//   node eval/sum.mjs baseline            every run whose label starts with "baseline"
//   node eval/sum.mjs baseline review     two groups, the second compared with the first
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { home } from './grade.mjs';

const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const round = n => (n === null ? '  –' : String(Math.round(n)).padStart(3));

// The runs of one group: for each wish, the numbers of its card in every run.
function group(label) {
  const runs = (existsSync(home) ? readdirSync(home) : []).filter(d => new RegExp(`^run-[\\dT-]+-${label}(-\\d+)?$`).test(d) && existsSync(join(home, d, 'summary.json'))).sort();
  const by = {};
  for (const run of runs) {
    const file = join(home, run, 'summary.json');
    if (!existsSync(file)) continue;
    for (const w of JSON.parse(readFileSync(file, 'utf8')).wishes) {
      if (!w.card) continue;
      const g = by[w.id] || (by[w.id] = { fit: [], ten: [], on: [], run: [], videos: [], tiktok: [] });
      g.fit.push(w.card.fit); g.ten.push(w.card.firstTen); g.on.push(w.card.on[2]); g.run.push(w.card.longestRunOfOneMaker); g.videos.push(w.counts.videos); g.tiktok.push(w.counts.sourcesBy.tiktok);
    }
  }
  return { label, runs, by };
}

const groups = process.argv.slice(2).map(group);
if (!groups.length || !groups[0].runs.length) { console.error('Name a label, for example:  node eval/sum.mjs baseline'); process.exit(2); }
for (const g of groups) {
  console.log(`\n${g.label}: ${g.runs.length} run${g.runs.length === 1 ? '' : 's'}`);
  console.log('wish         fit in each run      mean  apart   first ten  on of 30  one maker in a row  videos  TikTok sources');
  const means = [];
  for (const [id, w] of Object.entries(g.by)) {
    means.push(mean(w.fit));
    console.log(`${id.padEnd(12)} ${w.fit.map(round).join(' ').padEnd(20)} ${round(mean(w.fit))}   ${round(Math.max(...w.fit) - Math.min(...w.fit))}       ${round(mean(w.ten))}      ${round(mean(w.on))}          ${round(Math.max(...w.run))}            ${round(mean(w.videos))}       ${mean(w.tiktok).toFixed(1)}`);
  }
  const perRun = g.runs.map((_, i) => mean(Object.values(g.by).map(w => w.fit[i]).filter(n => n !== undefined)));
  console.log(`${'all'.padEnd(12)} ${perRun.map(round).join(' ').padEnd(20)} ${round(mean(means))}   ${round(Math.max(...perRun) - Math.min(...perRun))}`);
}
if (groups.length === 2) {
  const [a, b] = groups;
  console.log(`\n${b.label} against ${a.label}, by the mean fit of each wish:`);
  for (const id of Object.keys(a.by)) if (b.by[id]) {
    const was = mean(a.by[id].fit), is = mean(b.by[id].fit), apart = Math.max(...a.by[id].fit) - Math.min(...a.by[id].fit);
    console.log(`${id.padEnd(12)} ${round(was)} → ${round(is)}   ${is - was >= 0 ? '+' : ''}${Math.round(is - was)}${Math.abs(is - was) <= apart / 2 ? '   (within what it moves by itself)' : ''}`);
  }
}
