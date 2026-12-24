// Search (docs/home.md "Search"): Ctrl K anywhere, the button on the bar and the first row of More. A place is found by its name or
// a plain word, a project and a title too, each with one line that says what it is; what did not answer is said. / goes to the
// room's own field where there is one. Keys, focus and no motion, on a computer, a phone and an e-ink screen.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const json = (route, body, status = 200) => route.fulfill({status, json: body});
const PROJECTS = {ok: true, active: [...Array(7)].map((_, i) => ({id: `kite-${i}`, name: `Kite ${i}`, status: 'active', next_step: i ? '' : 'Choose the string'})),
  archive: [{id: 'old-lamp', name: 'Old lamp', status: 'archived', next_step: ''}]};
const PAGES = {pages: [{id: 'words', title: 'Word list', blurb: 'Old words and where they come from.'}]};
const TITLES = {configured: true, total: 12, sources: [...Array(12)].map((_, i) => ({id: `t${i}`, title: `Kites and wind, part ${i}: a long title that is shown whole, however long it is`, collection: 'Weather'}))};
// Ariad-Node is not one of this repository's sections: the page is given one, and its answers and the library's come from here
async function open(b, at = '', w, h) {
  const p = await page(b, w, h);
  await p.route('**/api/ariad-node/pages', r => json(r, PAGES)); await p.route('**/api/ariad-node/tracker/all', r => json(r, PROJECTS));
  await p.route('**/api/memory/library/catalog?title=*', r => json(r, /title=kite/i.test(r.request().url()) ? TITLES : /title=x$/.test(r.request().url()) ? {configured: true, total: 1, sources: [{id: 'x', title: 'Vitamin X', collection: 'Food'}]} : {configured: true, total: 0, sources: []}));
  await p.goto(BASE + at); await p.waitForTimeout(1200);
  await p.evaluate(() => { PLUGINS.push({id: 'ariad-node', kind: 'server', name: 'Ariad-Node', subtitle: 'Your projects and how they connect', icon: ''}); });
  return p;
}
const box = p => p.locator('#find'), rows = p => p.locator('#findList [role=option]').evaluateAll(es => es.map(e => ({word: e.querySelector('b').textContent, line: e.querySelector('small')?.textContent || '', href: new URL(e.href).pathname.replace(/^\/argus/, '') + new URL(e.href).search, on: e.getAttribute('aria-selected') === 'true'})));
const type = async (p, words) => { await p.locator('#findField').fill(words); await p.waitForTimeout(600); return rows(p); };
const said = p => p.locator('#findSay').textContent(), focused = p => p.evaluate(() => document.activeElement.id || document.activeElement.tagName);

async function finds(b) {
  const p = await open(b); await p.keyboard.press('Control+k');
  check(await box(p).isVisible() && await focused(p) === 'findField', 'Ctrl K opens Search, and the keyboard is in its field');
  check(await p.evaluate(() => document.querySelector('#find').getAnimations({subtree: true}).length) === 0, 'it does not move in');
  await p.waitForTimeout(500); const all = await rows(p);
  check(['Today', 'Argus', 'Zeus', 'Mnemosyne', 'Mail', 'Mealie', 'Olympus', 'Phone alerts', 'Word list'].every(w => all.some(r => r.word === w)) && !all.some(r => /^Kite/.test(r.word)), `nothing typed: every place (${all.map(r => r.word).join(', ')})`);
  check(all.every(r => r.line.trim()), `each says in one line what it is (${all.filter(r => !r.line.trim()).map(r => r.word)})`);
  for (const [words, name, href] of [['approvals', 'Zeus', '/throne'], ['Watch', 'Argus', '/argus'], ['backups', 'Mnemosyne', '/memory'], ['controllers', 'Daedalus', '/controllers'], ['email', 'Mail', '/mail'], ['recipes', 'Mealie', '/mealie'],
    ['playground', 'Olympus', '/olympus'], ['notifications', 'Phone alerts', '/phone'], ['downl', 'Hermes · Argus', '/hermes'], ['word li', 'Word list', '/ariad-node/words'], ['old lamp', 'Old lamp', '/ariad-node/tracker?project=old-lamp']]) {
    const [first] = await type(p, words); check(first?.word === name && first.href === href && first.on, `"${words}" finds ${name} first (${JSON.stringify(first)})`); }
  const letter = await type(p, 'x'); check(letter.map(r => r.word).join() === 'Vitamin X' && await said(p) === '1 found.', `one letter is looked up in the titles too (${letter.map(r => r.word)}: "${await said(p)}")`);
  await p.locator('#findField').fill('zzqx'); await p.waitForTimeout(900);
  check(await said(p) === 'Nothing found for “zzqx”.' && !(await rows(p)).length, `nothing is said to be nothing ("${await said(p)}")`);
  const y = (await p.locator('#findField').boundingBox()).y, kites = await type(p, 'kite');
  check(kites.filter(r => /^Kite \d/.test(r.word)).length === 5 && kites.filter(r => /^Kites and/.test(r.word)).length === 5, `at most five of a kind (${kites.length})`);
  check((await p.locator('#findList h3').allTextContents()).join('|') === 'Projects · 5 of 7|Books and papers · 5 of 12', `and how many there are (${await p.locator('#findList h3').allTextContents()})`);
  check(kites[0].line === 'Next: Choose the string' && kites.find(r => /part 0/.test(r.word)).href === '/memory?source=t0', `a project says its next step, a title opens in the library (${JSON.stringify(kites[0])})`);
  check(await p.locator('#findList b').evaluateAll(es => es.every(e => e.scrollWidth <= e.clientWidth + 1)), 'titles are whole'); check((await p.locator('#findField').boundingBox()).y === y, 'and the field stays where it is'); await shot(p, 'find-1440');
  check(p.errors.length === 0, 'finds: no page errors ' + p.errors.join(' | ')); await p.close();
}
async function keys(b) {
  const p = await open(b); await p.locator('#realms a').first().focus(); await p.keyboard.press('Control+k'); await type(p, 'kite'); const at = async () => (await rows(p)).findIndex(r => r.on);
  await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); check(await at() === 2, `Down goes down (${await at()})`);
  check(await p.evaluate(() => document.getElementById(document.getElementById('findField').getAttribute('aria-activedescendant')).getAttribute('aria-selected')) === 'true' && await focused(p) === 'findField', 'a screen reader hears which one, and the keyboard stays in the field');
  for (let i = 0; i < 3; i++) await p.keyboard.press('ArrowUp'); check(await at() === 9, `Up from the first is the last (${await at()})`);
  check(await p.locator('#findList [aria-selected=true]').evaluate(e => { const a = e.getBoundingClientRect(), l = document.getElementById('findList').getBoundingClientRect(); return a.top >= l.top - 1 && a.bottom <= l.bottom + 1; }), 'and is in sight');
  await p.keyboard.press('Control+k'); check(await box(p).isVisible() && await p.locator('#findField').inputValue() === 'kite', 'Ctrl K again changes nothing');
  await p.keyboard.press('Escape'); check(await box(p).isHidden() && await p.evaluate(() => document.activeElement.dataset.id) === 'home', 'Escape closes it, and the keyboard is where it was');
  await p.locator('#findOpen').click(); check(await p.locator('#findField').inputValue() === '', 'the button on the bar opens it, empty'); await type(p, 'approvals');
  await p.keyboard.press('Enter'); await p.waitForURL(/\/throne$/, {timeout: 5000}).catch(() => {}); check(/\/throne$/.test(p.url()), `Enter goes there (${p.url()})`);
  await p.close();
}
async function slash(b) {
  const p = await open(b); await p.keyboard.press('/'); check(await box(p).isVisible() && await p.locator('#findField').inputValue() === '', '/ opens Search on a page without a field of its own');
  await p.keyboard.press('/'); check(await p.locator('#findField').inputValue() === '/', '/ in a text field types a slash'); await p.keyboard.press('Escape');
  await p.locator('#realmMore').click(); await p.keyboard.press('/'); await p.keyboard.press('Control+k'); check(await box(p).isHidden(), 'over an open window neither does anything'); await p.keyboard.press('Escape');
  await p.goto(BASE + 'memory'); await p.waitForTimeout(1500); await p.keyboard.press('/');
  check(await focused(p) === 'lib-query' && await p.locator('#lib-query').inputValue() === '' && await box(p).isHidden(), '/ goes to the library\'s own field'); await p.keyboard.press('/'); check(await p.locator('#lib-query').inputValue() === '/', 'and types there');
  await p.keyboard.press('Control+k'); check(await box(p).isVisible(), 'Ctrl K searches everything, also from that field');
  await p.goto(BASE + 'spartamelee'); await p.locator('#main iframe').waitFor(); await p.keyboard.press('/');
  check(await focused(p) === 'IFRAME' && await box(p).isHidden(), '/ in a section that is a frame goes to the frame, which has its own keys'); await p.locator('#findOpen').click(); check(await box(p).isVisible(), 'and the button opens Search there');
  await p.close();
}
async function silent(b) {
  const p = await open(b); await p.unroute('**/api/ariad-node/pages'); await p.unroute('**/api/ariad-node/tracker/all'); await p.route('**/api/ariad-node/**', r => r.abort());
  await p.unroute('**/api/memory/library/catalog?title=*'); await p.route('**/api/memory/library/catalog?title=*', r => json(r, {msg: 'The library is unavailable.'}, 503));
  await p.keyboard.press('Control+k'); const got = await type(p, 'approvals');
  check(got[0]?.word === 'Zeus', 'with Ariad-Node and the library silent, places are found'); const words = await said(p);
  check(/Ariad-Node did not answer, so its pages and projects are not here\./.test(words) && /Mnemosyne did not answer, so no titles are here\./.test(words) && words.match(/Ariad-Node/g).length === 1, `and it says what is not here, once ("${words}")`);
  await type(p, 'zzqx'); check(!/Nothing found/.test(await said(p)), `never "Nothing found" when not everything was looked at ("${await said(p)}")`);
  await p.unroute('**/api/ariad-node/**'); await p.route('**/api/ariad-node/**', r => json(r, {msg: 'not found'}, 404)); await p.keyboard.press('Escape'); await p.keyboard.press('Control+k'); await p.waitForTimeout(500);
  check(!/Ariad-Node/.test(await said(p)), 'an older Ariad-Node without these is not called silent'); check(p.errors.length === 0, 'silent: no page errors ' + p.errors.join(' | ')); await p.close();
}
// answers that come late: the titles for words typed before never stand under the words of now
async function late(b) {
  const p = await open(b); const out = []; await p.unroute('**/api/memory/library/catalog?title=*'); await p.route('**/api/memory/library/catalog?title=*', r => { out.push(r); });
  await p.keyboard.press('Control+k'); await type(p, 'kite'); await type(p, 'kites and'); check(out.length === 2, `asked for both (${out.length})`);
  await json(out[1], {configured: true, total: 1, sources: [{id: 'n', title: 'Kites and now', collection: 'x'}]}); await json(out[0], TITLES); await p.waitForTimeout(300);
  const got = (await rows(p)).map(r => r.word); check(got.join() === 'Kites and now', `only the answer to what stands there (${got})`); await p.close();
}
async function phone(b) {
  const p = await open(b, '', 390, 844); await p.locator('#tabs [data-more]').click(); await p.waitForTimeout(400);
  const first = p.locator('#moreSheet .srow').first(); check(/^Search/.test((await first.textContent()).trim()), `Search is More's first row ("${(await first.textContent()).trim()}")`);
  await first.click(); check(await box(p).isVisible() && await p.locator('#moreSheet').isHidden() && await focused(p) === 'findField', 'it opens in the place of More'); await type(p, 'kite');
  const m = await p.evaluate(() => ({font: parseFloat(getComputedStyle(document.getElementById('findField')).fontSize), low: [...document.querySelectorAll('#find a,#find button,#find input')].filter(e => e.getBoundingClientRect().height < 44).length, top: document.getElementById('find').getBoundingClientRect().top}));
  check(m.font >= 16 && m.low === 0 && m.top < 40, `the field's words are 16 px, all of it can be tapped, and it stands at the top, clear of the phone's keyboard (${JSON.stringify(m)})`);
  check(await noOverflow(p) && await box(p).evaluate(e => e.scrollWidth <= e.clientWidth), 'no sideways scrolling at 390 px'); await shot(p, 'find-390');
  await p.locator('#findClose').click(); check(await box(p).isHidden() && await p.evaluate(() => document.activeElement.dataset.more !== undefined), 'Close closes it, and the keyboard is on More'); await p.close();
}
async function bar(b) {
  for (const w of [1440, 1024, 700, 2560]) {
    const p = await open(b, '', w, w === 2560 ? 1080 : 900); const m = await p.evaluate(() => { const r = id => document.getElementById(id).getBoundingClientRect(), f = r('findOpen'), s = r('mute'), last = [...document.querySelectorAll('.realms .realm')].filter(e => e.offsetWidth).pop().getBoundingClientRect();
      return {rail: innerWidth === 2560, f: [f.left, f.top, f.width, f.height].map(Math.round), s: [s.left, s.top].map(Math.round), last: [last.right, last.bottom].map(Math.round), name: document.getElementById('findOpen').textContent.trim()}; });
    check(m.f[3] >= 44 && m.f[2] >= 44 && (m.rail ? m.f[1] >= m.last[1] && m.s[1] > m.f[1] : m.f[0] >= m.last[0] && m.s[0] > m.f[0] && Math.abs(m.f[1] - m.s[1]) <= 1) && /^Search/.test(m.name) && await noOverflow(p), `${w}: Search stands ${m.rail ? 'under' : 'after'} the places, before Mute sounds (${JSON.stringify(m)})`); await p.close(); }
  const l = await page(b); await l.route('**/argus/', async r => { const x = await r.fetch(); await r.fulfill({response: x, body: (await x.text()).replace('"role": "owner"', '"role": "learner"')}); });
  await l.goto(BASE); await l.waitForTimeout(800); await l.keyboard.press('Control+k'); await l.keyboard.press('/');
  check(await l.evaluate(() => role()) === 'learner' && await l.locator('#findOpen').count() === 0 && await box(l).isHidden(), 'a learner has two places and no Search'); await l.close();
}
// ?source=<id>: the library opens that one work; one that is gone is said
async function work(b) {
  const p = await page(b); const source = {id: 't0', title: 'Kites and wind', kind: 'paper', collection: 'Weather', health: 'ready', revision: 'r1', original: '', file_format: 'md', authorship: 'verified', source_version: '1', extraction_version: '1', indexed_at: '2026-12-01T00:00:00Z'};
  await p.route('**/api/memory/library/source?*', r => /id=t0/.test(r.request().url()) ? json(r, source) : json(r, {msg: 'Source not found'}, 404));
  await p.goto(BASE + 'memory?source=t0'); await p.waitForTimeout(1500);
  check(await p.locator('.lib-result h4').allTextContents().then(t => t.join()) === 'Kites and wind' && await p.locator('.lib-source').evaluate(e => e.open).catch(() => false), 'a title opens in the library, with its details');
  await p.goto(BASE + 'memory?source=gone'); await p.waitForTimeout(1200); check(await p.locator('#lib-status').textContent() === 'This work is no longer in the library.', `one that is gone is said ("${await p.locator('#lib-status').textContent()}")`);
  await p.close();
}
async function eink(b) {
  const p = await open(b, '?eink=1', 1072, 1448); await p.keyboard.press('Control+k'); await type(p, 'kite');
  const c = await p.locator('#findList [aria-selected=true] b').evaluate(e => [getComputedStyle(e).color, getComputedStyle(e.closest('a')).backgroundColor]);
  check(c.join() === 'rgb(255, 255, 255),rgb(0, 0, 0)', `e-ink: the chosen one is white on black (${c})`); await shot(p, 'find-eink'); await p.close();
}
run(async b => { await Promise.all([finds(b), keys(b), slash(b), silent(b), late(b)]); await Promise.all([phone(b), bar(b), work(b), eink(b)]); });
