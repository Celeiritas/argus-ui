// LeafyPlugins (docs/leafy-plugin.md): the demo plugin in tests/plugin-fixtures/ gets a pill and a section,
// its frame loads its own files, survives the refresh, and is sandboxed away from Argus's powers.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const fs = require('fs'), path = require('path');
run(async b => {
  const p = await page(b);
  await p.goto(BASE); await p.waitForTimeout(600);
  const pill = p.locator('#realms a.realm', {hasText: 'Spartamelee'});
  check(await pill.count() === 1, 'the plugin has a pill in the section bar');
  check(await p.locator('#realms .realm.soon', {hasText: 'Spartamelee'}).count() === 0, 'it replaces the theme\'s "coming later" pill');

  await pill.click(); await p.waitForURL(/\/spartamelee$/); await p.waitForTimeout(800);
  check(await p.locator('body.side').count() === 1, 'the plugin page is a side page (Argus in the corner)');
  check(await p.locator('.title h1').textContent() === 'Spartamelee', 'the page title is the plugin name');
  const frame = p.locator('iframe.plugin-frame');
  check((await frame.getAttribute('sandbox') || '').split(' ').sort().join(' ') === 'allow-pointer-lock allow-popups allow-scripts', 'the frame is sandboxed without allow-same-origin');
  const out = p.frameLocator('iframe.plugin-frame').locator('#out');
  await out.filter({hasText: 'ready'}).waitFor({timeout: 5000});
  check(await out.getAttribute('data-loaded') === 'from the plugin folder', 'the plugin loads its own module script and JSON');
  check(await out.getAttribute('data-freeze') !== '200', 'the plugin cannot use Medusa: its POST to api/freeze is refused');
  check(await out.getAttribute('data-state') === 'blocked', 'the plugin cannot read api/state');
  check(await out.getAttribute('data-server') === 'blocked', 'the plugin cannot read a server plugin\'s API');
  check(await out.getAttribute('data-storage') === 'blocked', 'the sandbox has no storage of its own (its own address does: own-origin.test.js)');
  const st = await (await p.request.get(BASE + 'api/state')).json();
  check(st.jobs.find(j => j.job === 'hermes-sort')?.state !== 'frozen', 'and the task it tried to freeze is untouched');

  const boot = await out.getAttribute('data-boot');
  await p.evaluate(() => refresh()); await p.waitForTimeout(500);
  check(await p.frameLocator('iframe.plugin-frame').locator('#out').getAttribute('data-boot') === boot, 'the refresh keeps the frame (a game would keep running)');
  check(!(await p.locator('#hero').isVisible()), 'no empty icon box when the plugin has no icon');
  check(await p.locator('.plugin-full').isVisible() && (await p.locator('.plugin-bar').boundingBox()).y + 40 < 900, 'the frame and its bar fit the window');
  await shot(p, 'plugin');

  const bad = async path => (await p.request.get(BASE + path)).status();
  check(await bad('plugins/spartamelee/plugin.json') === 404, 'plugin.json is not served');
  // Raw paths (Playwright would tidy the dots away before sending): .. must not leave the plugin folder.
  const rawGet = path => new Promise(ok => { const u = new URL(BASE);
    require('http').get({host: u.hostname, port: u.port, path: u.pathname + path}, r => { r.resume(); ok(r.statusCode); }).on('error', () => ok(0)); });
  check(await rawGet('plugins/spartamelee/../../static/theme.json') === 404 && await rawGet('plugins/spartamelee/../spartamelee/plugin.json') === 404,
    '.. cannot leave the plugin folder, and plugin.json stays private');
  check(await bad('plugins/nope/') === 404, 'an unknown plugin is a 404');
  const r = await p.request.get(BASE + 'plugins/spartamelee/app.js');
  check(/text\/javascript/.test(r.headers()['content-type']) && r.headers()['access-control-allow-origin'] === '*'
    && /sandbox/.test(r.headers()['content-security-policy'] || ''), 'plugin files: JS type, CORS for the sandbox, CSP sandbox even when opened alone');
  // caching (4.27.0): validators on every file, 304 on a match, a year only for content-hashed names
  const glb = await p.request.get(BASE + 'plugins/spartamelee/models/ares.1a2b3c4d.glb'), gh = glb.headers();
  check(glb.status() === 200 && /^"[0-9a-f]+-[0-9a-f]+"$/.test(gh['etag'] || '') && / GMT$/.test(gh['last-modified'] || ''),
    'plugin files: the first GET has an ETag and Last-Modified');
  check(gh['cache-control'] === 'public, max-age=31536000, immutable', 'plugin files: a content-hashed name is kept a year (immutable)');
  const again = await p.request.get(BASE + 'plugins/spartamelee/models/ares.1a2b3c4d.glb', {headers: {'If-None-Match': gh['etag']}});
  check(again.status() === 304 && (await again.body()).length === 0 && /sandbox/.test(again.headers()['content-security-policy'] || '')
    && again.headers()['etag'] === gh['etag'], 'plugin files: If-None-Match answers 304 with no body, still sandboxed');
  const lm = (await p.request.get(BASE + 'plugins/spartamelee/index.html')).headers()['last-modified'];
  const since = await p.request.get(BASE + 'plugins/spartamelee/index.html', {headers: {'If-Modified-Since': lm}});
  check(since.status() === 304, 'plugin files: If-Modified-Since answers 304 for an unchanged file');
  const cc = async path => (await p.request.get(BASE + 'plugins/spartamelee/' + path)).headers()['cache-control'];
  check(await cc('index.html') === 'no-cache' && await cc('app.js') === 'no-cache' && await cc('data.json') === 'no-cache',
    'plugin files: unhashed pages, scripts and JSON are checked every time (the hour for unhashed binaries is in plugin_cache_test.py)');
  const redir = await p.request.get(BASE + 'plugins/spartamelee', {maxRedirects: 0});
  check(redir.status() === 301 && /plugins\/spartamelee\/$/.test(redir.headers()['location']), 'plugins/<id> redirects to plugins/<id>/ so relative URLs work');

  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
  const ph = await page(b, 375, 760); await ph.goto(BASE + 'spartamelee'); await ph.waitForTimeout(800);
  check(await noOverflow(ph), 'phone: no sideways scrolling');
  check(await ph.locator('.plugin-full').evaluate(e => e.getBoundingClientRect().height >= 36), 'phone: the full screen button keeps its hit area');

  // ---- server plugins: tests/plugin-fixtures/demo-server (works) and demo-broken (fails on import) ----
  const s = await page(b);
  await s.goto(BASE); await s.waitForTimeout(600);
  const spill = s.locator('#realms a.realm', {hasText: 'Demo Server'});
  check(await spill.count() === 1, 'server plugin: it has a pill in the section bar');
  check(await s.locator('#realms .realm', {hasText: 'Demo Broken'}).count() === 0, 'server plugin: one whose plugin.py fails to load gets no pill');
  await spill.click(); await s.waitForURL(/\/demo-server$/);
  const body = s.locator('.plugin-server .plugin-body');
  await s.locator('#demo-ping', {hasText: 'pong from demo-server'}).waitFor({timeout: 5000});
  check(true, 'server plugin: its page script runs inside the page and reads its own API');
  check(await s.locator('body.side').count() === 1 && await s.locator('.title h1').textContent() === 'Demo Server', 'server plugin: a side page titled with the plugin name');
  check(await s.locator('iframe').count() === 0, 'server plugin: no frame, the page script runs in LeafyGrove\'s page');
  check(await s.locator('#demo-ping').evaluate(e => getComputedStyle(e).letterSpacing) === '3px', 'server plugin: its style sheet loads');
  await s.locator('#demo-echo').click();
  await s.locator('#demo-out', {hasText: 'echo: hello'}).waitFor({timeout: 3000});
  check(true, 'server plugin: a POST from its page passes LeafyGrove\'s checks and reaches post()');
  await s.evaluate(() => refresh()); await s.waitForTimeout(400);
  check(await body.getAttribute('data-shows') === '1' && await body.getAttribute('data-refreshes') === '1', 'server plugin: the 15 s refresh calls refresh(), not show() again');
  check(s.errors.length === 0, 'server plugin: no page errors ' + s.errors.join(' | '));
  // a nested path under a section (4.23.0): a direct load of <base>/demo-server/sub/page runs the same section, with
  // LeafyGrove's own styles (the page sets <base href> for its mount, so static/ does not resolve one level too deep). The
  // server writes that base into the HTML (4.78.0): without it the browser asks for the files before the script has set it
  for (const at of [new URL('/demo-server/sub/page', BASE).href, BASE + 'demo-server/sub/page']) {
    const deep = [], note = r => { if (r.url() !== at && r.url().startsWith(at.replace('sub/page', ''))) deep.push(new URL(r.url()).pathname); };
    s.on('request', note); await s.goto(at); s.off('request', note);
    check(deep.length === 0, `server plugin: ${new URL(at).pathname} asks for nothing one level too deep${deep.length ? `, but for ${deep.length} files: ${deep[0]} ...` : ''}`);
  }
  await s.locator('#demo-ping', {hasText: 'pong from demo-server'}).waitFor({timeout: 5000});
  check(await s.locator('#demo-ping').evaluate(e => getComputedStyle(e).letterSpacing) === '3px' && await s.locator('body.side').count() === 1,
    'server plugin: a nested path loads the section with its styles and page script');
  await shot(s, 'plugin-server');

  const api = BASE + 'api/demo-server/';
  const ping = await s.request.get(api + 'ping?q=hi', {headers: {'Tailscale-User-Login': 'someone@example.com'}});
  const pj = await ping.json();
  check(ping.status() === 200 && pj.pong && pj.q === 'hi' && pj.data_dir_ok, 'server plugin: GET api/<id>/ping answers, with the query and a data folder made by init()');
  check(pj.user === 'someone@example.com', 'server plugin: ctx.headers carries Tailscale-User-Login');
  check((await (await s.request.get(api + 'status')).json()).line === '1 ping answered · all well', 'server plugin: api/<id>/status gives the Home line');
  check((await s.request.get(api + 'nope')).status() === 404, 'server plugin: its own 404 comes through');
  const boom = await s.request.get(api + 'boom');
  check(boom.status() === 500 && (await boom.json()).msg === 'plugin error', 'server plugin: an exception is a 500 "plugin error", not a crash');
  check((await s.request.get(BASE + 'api/health')).status() === 200, 'and LeafyGrove keeps answering after it');
  const pdf = await s.request.get(api + 'file.pdf'), pdfh = pdf.headers();
  check(pdf.status() === 200 && pdfh['content-type'] === 'application/pdf' && (await pdf.text()).startsWith('%PDF-') && pdfh['x-content-type-options'] === 'nosniff'
    && pdfh['content-disposition'] === 'inline; filename="fix_ture.pdf"', 'server plugin: a GET can answer with a PDF file, never sniffed, its name made safe (4.68.0)');
  const book = await s.request.get(api + 'book.epub'), bookh = book.headers();
  check(book.status() === 200 && bookh['content-type'] === 'application/epub+zip' && bookh['x-content-type-options'] === 'nosniff'
    && bookh['content-disposition'] === 'inline; filename="book.epub"', 'server plugin: a GET can answer with an EPUB file too (4.69.0)');
  check((await s.request.get(api + 'page.html')).status() === 500, 'server plugin: a file of any other type (HTML) is refused');
  const post = (headers, data) => s.request.post(api + 'echo', {headers: {'Content-Type': 'application/json', ...headers}, data});
  check((await post({Origin: 'http://evil.example', 'Sec-Fetch-Site': 'cross-site'}, {text: 'x'})).status() === 403, 'server plugin: a cross-site POST is refused');
  check((await post({'Content-Type': 'text/plain'}, '{"text":"x"}')).status() === 415, 'server plugin: a POST that is not JSON is refused');
  check((await post({}, {text: 'x'.repeat(5000)})).status() === 200, 'server plugin: "max_body": 8192 lets a 5 KB POST through (4.23.0)');
  check((await post({}, {text: 'x'.repeat(9000)})).status() === 413, 'server plugin: a POST over its max_body is refused');
  check((await s.request.post(BASE + 'api/freeze', {headers: {'Content-Type': 'application/json'}, data: {job: 'x'.repeat(5000)}})).status() === 413, 'LeafyGrove\'s own POSTs keep the 4 KB limit');
  check((await s.request.get(BASE + 'plugins/demo-server/plugin.py')).status() === 404, 'server plugin: plugin.py is never served');
  check((await s.request.get(BASE + 'plugins/demo-server/page.js')).status() === 200, 'server plugin: its page script is served');
  check((await s.request.get(BASE + 'api/demo-broken/ping')).status() === 404 && (await s.request.get(BASE + 'demo-broken')).status() === 404,
    'server plugin: the broken one has no API and no section');
  const log = fs.readFileSync(path.join(path.dirname(process.env.FIXTURES), 'server.log'), 'utf8');
  check(/skipped server plugin demo-broken/.test(log) && /loaded server plugin demo-server/.test(log), 'server plugin: the log says which loaded and which was skipped');
  // 4.72.1: a folder left out for its manifest says why, once, however many times the page has asked for the plugins by now
  check((log.match(/argus-ui: skipped plugin demo-nopage: its page script 'page\.js' is missing/g) || []).length === 1
    && (await s.request.get(BASE + 'demo-nopage')).status() === 404, 'server plugin: one without its page.js is left out and the log says why, once');

  const sph = await page(b, 375, 760); await sph.goto(BASE + 'demo-server');
  await sph.locator('#demo-ping', {hasText: 'pong'}).waitFor({timeout: 5000});
  check(await noOverflow(sph), 'server plugin, phone: no sideways scrolling');
});
