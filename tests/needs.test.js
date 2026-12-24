// One true list of needs (docs/home.md "One list of needs"): for one saved state (tests/fixtures/needs.json) the number on Today,
// the number on the bar, Argus's page and the 08:00 summary are the same, and a row says what is wrong in plain words.
// Real page files and a made-up state, no server: what the server sends for it comes from server/needs.py and server/summary.py.
const {page, check, noOverflow, shot, run} = require('./lib.js');
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process');
const root = path.resolve(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const built = path.join(root, 'dist', `argus-ui-${read('VERSION').trim()}-leafy-realm`, 'static');
const saved = JSON.parse(read('tests', 'fixtures', 'needs.json'));
const made = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c', `
import json, sys; sys.path.insert(0, sys.argv[1])
from datetime import datetime
import needs, summary
d = json.load(sys.stdin); rows = needs.collect(d['state'], d['statuses'])
print(json.dumps({'broken': needs.collect(d['state']), 'rows': rows, 'summary': summary.compose([], d['state']['watch'], datetime.now().astimezone(), rows)}))`,
  path.join(root, 'server')], {input: JSON.stringify(saved), encoding: 'utf8'}));
const plugin = (id, name) => ({id, name, kind: 'server', agent: false, subtitle: '', icon: '', page: `plugins/${id}/page.js`, style: ''});
const state = {title: 'LeafyGrove', subtitle: 'tasks', role: 'owner', updated: 'Now', now: 'Server: calm', now_name: 'Server', renamed: {}, links: [], media: [], soon: [], quiet: ['mentor'],
  plugins: [plugin('mail', 'Mail'), plugin('throne', 'The Throne'), plugin('memory', 'Memory'), plugin('mealie', 'Mealie')],
  ...saved.state, personas: JSON.parse(read('themes', 'leafy-realm', 'theme.json')).agents, needs: made.broken};
async function serve(p) {
  await p.route('**/*', route => {
    const at = new URL(route.request().url()).pathname.replace(/^\/argus\//, ''), json = d => route.fulfill({json: d}), sec = at.match(/^api\/(.+)\/status$/);
    if (at === 'api/state') return json(state);
    if (sec && saved.statuses[sec[1]]) return json(saved.statuses[sec[1]]);
    if (at.startsWith('api/')) return json({});
    if (!at.startsWith('static/')) return route.fulfill({contentType: 'text/html', body: fs.readFileSync(path.join(built, 'index.html'), 'utf8').replace('/*STATE*/null', () => JSON.stringify(state))});
    const f = path.join(built, at.slice(7)), type = {'.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2'}[path.extname(f)];
    return fs.existsSync(f) ? route.fulfill({contentType: type, body: fs.readFileSync(f)}) : route.fulfill({status: 404, body: ''});
  });
}
const number = async l => Number(await l.textContent());
const colour = (p, sel, prop, part) => p.locator(sel).first().evaluate((e, [prop, part]) => getComputedStyle(e, part)[prop], [prop, part]);
run(async b => {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await page(b, w, h); await serve(p);
    await p.goto('http://fixture.test/argus/'); await p.locator('.need[data-key=needs-mail]').waitFor();
    const heading = await p.locator('#needs-h').textContent();
    check(heading === made.summary.title && heading === '10 things need you', `${w}: Today says what the summary says ("${heading}" = "${made.summary.title}")`);
    const keys = await p.locator('#main .need').evaluateAll(l => l.map(e => e.dataset.key));
    check(keys.join() === made.rows.map(r => r.id).join(), `${w}: the same rows in the same order (${keys.join(', ')})`);
    const marks = w > 600 ? p.locator('#realms .realm:not(.over) .dot, #realmMore .dot') : p.locator('#tabs .tabcount');
    const bar = (await Promise.all((await marks.all()).map(number))).reduce((a, c) => a + c, 0);
    check(bar === 10, `${w}: the number on the bar is the same (${bar})`);
    check(await p.locator('#alarm').isVisible() && await p.locator('#alarmN').textContent() === '', `${w}: Argus rings on Today without a second number (4.86.0)`);
    const posters = p.locator('.need[data-key=task-hermes-posters]'), said = await posters.innerText();
    check(/Film posters failed/.test(said) && /Films play without them\. Next try by itself: Sun 4:00 AM\./.test(said) && !/hermes-posters/.test(said), `${w}: a failed task in its plain name, with its next try: ${said.replace(/\s+/g, ' ')}`);
    const bars = await Promise.all(['task-hermes-posters', 'task-hermes-sort'].map(k => colour(p, `.need[data-key=${k}]`, 'backgroundColor', '::before')));
    check(/243, 206, 122/.test(bars[0]) && /244, 143, 162/.test(bars[1]), `${w}: yellow for the one that tries again, red for the one that does not (${bars.join(' | ')})`);
    check(/^No word from your PC's backup for 16 days$/.test((await p.locator('.need[data-key=needs-memory] .nb > p').first().evaluate(e => e.lastChild.textContent)).trim()), `${w}: the backup's row leads with what is wrong`);
    check(await noOverflow(p), `${w}: no sideways scroll`); await shot(p, `needs-${w}-today`);

    await p.goto('http://fixture.test/argus/argus'); await p.locator('.tblock').first().waitFor();
    check((await p.locator('#trouble-h').textContent()).startsWith('6 things'), `${w}: Argus's page counts them the same: ${await p.locator('#trouble-h').textContent()}`);
    const card = p.locator('.card[data-job=hermes-posters]'), top = await card.locator('.top').innerText();
    check(/^Film posters\s+failed$/.test(top.trim()) && await card.locator('.pill.warn').count() === 1, `${w}: its card has the plain name and a yellow mark (${top.replace(/\s+/g, ' ')})`);
    check(!(await card.locator('.unit').isVisible()) && await card.locator('summary').textContent() === 'Details', `${w}: the service's name is not in sight`);
    await card.locator('summary').click();
    check(await card.locator('details .unit').isVisible() && await card.locator('details .unit').textContent() === 'hermes-posters', `${w}: it is under Details`);
    check(await p.locator('.card[data-job=hermes-sort] .top .unit').isVisible(), `${w}: a task without plain words shows its own name as before`);
    check(await p.locator('.card.again').count() === 1, `${w}: only the one that tries again is yellow`); await shot(p, `needs-${w}-argus`);
    check(p.errors.length === 0, `${w}: no page errors ` + p.errors.join(' | ')); await p.close();
  }
});
