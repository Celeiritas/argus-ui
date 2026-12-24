// One made-up evening (tests/fixtures/look.json) drawn by the real page files, without a server: a backup that has gone quiet, a
// version that waits for a yes, four devices. What the server sends for it comes from server/needs.py and server/summary.py.
// tests/today-look.test.js measures it; pictures of Today are made from it too.
const fs = require('fs'), path = require('path'), {execFileSync} = require('child_process'), {atRest} = require('./lib');
const root = path.resolve(__dirname, '..'), read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const saved = JSON.parse(read('tests', 'fixtures', 'look.json')), agents = JSON.parse(read('themes', 'leafy-realm', 'theme.json')).agents;
const plugin = (id, name, kind = 'server') => ({id, name, kind, agent: false, subtitle: '', icon: '', version: '1.0.0', page: `plugins/${id}/page.js`, style: ''});
const PLUGINS = [plugin('controllers', 'Controllers'), plugin('mail', 'Mail'), plugin('mentor', 'Mentor'), plugin('memory', 'Memory'), plugin('spartamelee', 'Spartamelee', 'static'), plugin('throne', 'Throne'), plugin('ariad-node', 'Ariad-Node')];
// the page's state and what the server's own list and its 08:00 summary say about it; `over` replaces parts of the state
function make(over = {}, statuses = saved.statuses) {
  const state = {...saved.state, personas: agents, ...over};
  const made = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c', `
import json, sys; sys.path.insert(0, sys.argv[1])
from datetime import datetime
import argus_ui, needs, summary
d = json.load(sys.stdin); rows = needs.collect(d['state'], d['statuses'])
print(json.dumps({'broken': needs.collect(d['state']), 'rows': rows, 'words': argus_ui.WORDS, 'summary': summary.compose([], d['state']['watch'], datetime.now().astimezone(), rows)}))`,
  path.join(root, 'server')], {input: JSON.stringify({state, statuses}), encoding: 'utf8', env: {...process.env, ARGUS_THEME: path.join(root, 'themes', 'leafy-realm', 'theme.json')}}));
  return {...made, statuses, state: {title: 'LeafyGrove', subtitle: 'tasks', role: 'owner', updated: 'Now', renamed: {}, media: [], soon: [], plugins: PLUGINS, words: made.words, watch_ready: true, ...state, needs: made.broken}};
}
// the page's requests, answered from the built package and from `m` (make())
async function serve(p, m) {
  const built = path.join(root, 'dist', `argus-ui-${read('VERSION').trim()}-leafy-realm`, 'static');
  await p.route('**/*', route => {
    const at = new URL(route.request().url()).pathname.replace(/^\/argus\//, ''), json = d => route.fulfill({json: d}), sec = at.match(/^api\/(.+)\/status$/);
    if (at === 'api/state') return json(m.state);
    if (at === 'api/devices') return json(saved.devices);
    if (at === 'api/sky') return json({...saved.sky, at: Date.now() / 1000});
    if (sec) return json(m.statuses[sec[1]] || {line: null});
    if (at.startsWith('api/')) return json({});
    if (/^plugins\/.*\.js$/.test(at)) return route.fulfill({contentType: 'text/javascript', body: `leafy.register('${at.split('/')[1]}', {show(el) { el.innerHTML = '<p>Stand-in</p>'; }});`});
    if (!at.startsWith('static/')) return route.fulfill({contentType: 'text/html', body: fs.readFileSync(path.join(built, 'index.html'), 'utf8').replace('<!--PLACE-->', /^(home)?$/.test(at) ? 'side today' : '').replace('<!--MARK-->', ' hidden').replace('<!--LINE-->', '&nbsp;').replace('/*STATE*/null', () => JSON.stringify(m.state))});
    const f = path.join(built, at.slice(7)), type = {'.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2'}[path.extname(f)];
    return fs.existsSync(f) ? route.fulfill({contentType: type, body: fs.readFileSync(f)}) : route.fulfill({status: 404, body: ''});
  });
}
const AT = 'http://fixture.test/argus/';
// Today, settled: every section and the device list have answered, the font is there
async function today(p, query = '') {
  await p.goto(AT + query); await p.locator('.need[data-key=needs-throne]').waitFor(); await p.locator('.devline').waitFor(); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(400); await atRest(p, 'main');
}
module.exports = {make, serve, today, AT};
