// tests/shard.js - split the browser files (tests/*.test.js) into n shares of about the same running time, for CI's parallel
// jobs (.github/workflows/tests.yml runs SHARD=k/n bash tests/run.sh in each).
//   node tests/shard.js 2/6     the names in share 2 of 6, one per line, in the usual (alphabetical) order
//   node tests/shard.js 6       the whole plan: each share's files and its estimated seconds
// Every tests/*.test.js file is in exactly one share, a new one too: a file missing from the table below counts as NEW
// seconds. The split depends only on the file names and the table, so every job works out the same plan. Within a share the
// files keep their alphabetical order, as in a full run.
const fs = require('fs');
// seconds per file on CI (ubuntu-24.04), from the "== <name>" lines of run 46964385680 (4.72.1, 2026-12-02); to refresh them:
// gh run view <id> --log | grep ' == ' and take the gaps between the timestamps
const TIMES = {
  alerts: 14, bundled: 10, controllers: 10, devices: 83, first_paint: 35, fonts: 9, fx: 35, home: 22, layout: 103,
  'library-eink': 13, 'library-home': 5, 'library-reader': 13, 'library-ui': 15, lumina: 146, mail: 25, mealie: 25, memory: 54,
  'mentor-ai': 6, 'mentor-today': 55, mentor: 67, mnemosyne: 20, modes: 32, nav: 56, navigation: 23, needs: 8, olympus: 46, 'own-origin': 6,
  people: 28, 'phone-alerts': 179, 'phone-first': 13, plugins: 22, quiet: 21, salience: 96, silence: 105, 'today-edit': 59,
  'today-layout': 61, 'today-look': 50, wallpaper: 267, watch: 17, works: 11,
};
const NEW = 30;
const names = fs.readdirSync(__dirname).filter(f => f.endsWith('.test.js')).map(f => f.slice(0, -'.test.js'.length)).sort();
// longest first, each onto the share with the least time so far (ties: the lower share); then each share in name order
function plan(n) {
  const shares = Array.from({length: n}, () => ({secs: 0, names: []}));
  const cost = x => TIMES[x] ?? NEW;
  for (const x of [...names].sort((a, b) => cost(b) - cost(a) || (a < b ? -1 : 1))) {
    const s = shares.reduce((m, y) => y.secs < m.secs ? y : m); s.secs += cost(x); s.names.push(x);
  }
  shares.forEach(s => s.names.sort());
  return shares;
}
const arg = process.argv[2] || '', m = /^(?:(\d+)\/)?(\d+)$/.exec(arg), k = m && m[1] !== undefined ? +m[1] : null, n = m ? +m[2] : 0;
if (!m || n < 1 || (k !== null && (k < 1 || k > n))) {
  console.error(`tests/shard.js: say which share, as k/n (1 <= k <= n), or n for the whole plan, not "${arg}"`);
  process.exit(2);
}
const shares = plan(n), empty = shares.flatMap((s, i) => s.names.length ? [] : [`${i + 1}/${n}`]);
// a share with no files would run nothing and pass: more shares than files (or a fault here) is an error, never a quiet pass
if (empty.length) {
  console.error(`tests/shard.js: ${n} shares for ${names.length} browser files leaves ${empty.join(', ')} with none; use fewer shares`);
  process.exit(2);
}
if (k !== null) console.log(shares[k - 1].names.join('\n'));
else shares.forEach((s, i) => console.log(`${i + 1}/${n} about ${s.secs} s: ${s.names.join(' ')}`));
