// The approved look of Today and the bars (4.86.0, docs/home.md): which places are on the bars and in what order, one number, Today's
// column in the middle, short rows, a teal line where you are. Measured on one made-up evening (tests/look.js): nothing scrolls
// sideways, no name on a bar is cut, no word under 14 px, no control under 44 px, every word readable on every wallpaper, and
// nothing changes size or place when it is hovered or pressed.
const {check, page, noOverflow, atRest, shot, run, skyWords} = require('./lib');
const {make, serve, today, AT} = require('./look');
const TEAL = 'rgb(43, 181, 160)', WIDE = ['Today', 'Ariad-Node', 'Mnemosyne', 'Mentor', 'Argus', 'Zeus', 'Tactylos Studio', 'Olympus'], PHONE = WIDE.slice(0, 4);
const m = make(), open = async (b, w, h, made = m) => { const p = await page(b, w, h); await serve(p, made); await today(p); return p; };
const shown = (p, sel) => p.locator(sel).evaluateAll(es => es.filter(e => e.offsetWidth).map(e => e.querySelector('b')?.textContent || e.textContent.trim()));
const box = (p, sel) => p.locator(sel).first().evaluate(e => { const r = e.getBoundingClientRect(); return {x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height}; });

// every size at once: what is wrong on the bars and Today, as lists that must be empty
const faults = p => p.evaluate(() => {
  const at = '.realms, header, #main, .tabbar', on = e => e.offsetWidth && getComputedStyle(e).visibility === 'visible' && !e.closest('.sr'), say = e => (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 24);
  const all = [...document.querySelectorAll(at)].filter(on).flatMap(r => [...r.querySelectorAll('*')]).filter(on);
  const words = all.filter(e => [...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())), bars = [...document.querySelectorAll('.realm b, .tab b, .ends button span, #mute')].filter(on).filter(e => getComputedStyle(e).clipPath === 'none');   // a narrow strip shows Search as its picture alone
  const cut = e => { const g = document.createRange(); g.selectNodeContents(e); const r = g.getBoundingClientRect(), slot = e.closest('a, button').getBoundingClientRect(); return e.scrollWidth > e.clientWidth + 1 || r.left < -1 || r.right > innerWidth + 1 || r.left < slot.left - 1 || r.right > slot.right + 1; };
  const slots = [...document.querySelectorAll('.realm, .tab, .ends button')].filter(on).map(e => [say(e), e.getBoundingClientRect()]);
  return {small: words.filter(e => parseFloat(getComputedStyle(e).fontSize) < 14).map(say), cut: bars.filter(cut).map(say),
    low: all.filter(e => e.matches('a, button')).map(e => [say(e), e.getBoundingClientRect()]).filter(([, r]) => r.height < 43.9 || r.width < 43.9).map(([s, r]) => `${s} ${r.width}x${r.height}`),
    over: slots.flatMap(([s, a], i) => slots.slice(i + 1).filter(([, z]) => a.left < z.right - 1 && z.left < a.right - 1 && a.top < z.bottom - 1 && z.top < a.bottom - 1).map(([t]) => `${s} on ${t}`))};
});
const clean = f => Object.values(f).every(l => !l.length);

async function sizes(b) {
  for (const [w, h] of [[320, 640], [360, 800], [390, 844], [412, 915], [768, 1024], [1024, 768], [1440, 900], [2560, 1080], [720, 450], [195, 422]]) {     // the last two: 1440 and 390 at 200 % zoom
    const p = await open(b, w, h), f = await faults(p);
    check(await noOverflow(p), `${w} x ${h}: no sideways scroll`);
    check(clean(f), `${w} x ${h}: no word under 14 px, no name cut, no control under 44 px, nothing over another ${JSON.stringify(f)}`);
    const bar = await shown(p, w < 600 ? '#tabs .tab' : '.realms .realm'), want = w < 600 ? PHONE : WIDE;
    check(bar.at(-1) === 'More' && bar.slice(0, -1).join() === want.slice(0, bar.length - 1).join() && (w < 600 || w >= 1440 ? bar.length === want.length + 1 : bar.length > 2), `${w} x ${h}: the bar in the owner's order (${bar.join(', ')})`);
    const c = await box(p, '.home'), hd = await box(p, '.title'), ar = await box(p, '#argus'), left = w === 2560 ? 200 : 0;
    check(Math.abs((c.x - left) - (w - c.r)) <= 1 && c.w <= 880 && Math.abs(ar.r - c.r) <= 1 && Math.abs(hd.x - c.x) <= 1, `${w} x ${h}: Today's column is in the middle, its header on the same edges (${c.x} to ${c.r}, ${Math.round(c.w)} wide)`);
    check(ar.w === (w < 600 ? 56 : w < 768 ? 64 : 80) || h < 500, `${w} x ${h}: Argus keeps his size (${ar.w})`);
    if (w < 600) { await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); check((await box(p, '.home > :last-child')).b <= (await box(p, '.tabbar')).y, `${w} x ${h}: the end of Today is clear of the bar`); }
    check(!p.errors.length, `${w} x ${h}: no page errors ${p.errors.join(' | ')}`); await p.close();
  }
  // a phone's own text size at 200 %: Chromium's autosizer on an emulated phone, and the bar takes a second row
  for (const w of [320, 390]) {
    const c = await b.newContext({viewport: {width: w, height: 844}, isMobile: true, hasTouch: true}), p = await c.newPage(); p.errors = []; await serve(p, m); await today(p);
    await p.addStyleTag({content: ':root{--fs-body:32px!important;--fs-sec:28px!important;--fs-h2:36px!important;--fs-h1:48px!important}'}); await p.waitForTimeout(400);
    await p.waitForFunction(() => parseFloat(getComputedStyle(document.body).paddingBottom) > 100, null, {timeout: 8000}).catch(() => {});   // the page has heard of the second row
    const f = await faults(p), bar = await box(p, '.tabbar'), pad = await p.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom));
    check(await noOverflow(p) && !f.cut.length && !f.over.length, `${w}: words at 200 %: no sideways scroll, no name cut ${JSON.stringify(f)}`);
    check(Math.abs(pad - bar.h) <= 2 && bar.h > 100, `${w}: the bar has a second row and the page ends above it (${bar.h}, ${pad})`); await shot(p, `look-${w}-200`); await c.close();
  }
}

async function oneNumber(b) {
  const total = m.rows.reduce((t, r) => t + r.n, 0);
  for (const [w, h, bar, count] of [[1440, 900, '.realms', '.dot'], [390, 844, '.tabbar', '.tabcount'], [2560, 1080, '.realms', '.dot']]) {
    const p = await open(b, w, h), n = await p.locator(`${bar} ${count}`).allTextContents();
    check(n.join() === String(total) && total === 2 && await p.locator(`${bar} [data-id=home] ${count}`).count() === 1, `${w}: one number on the bar, on Today, the server's (${n.join()} of ${total})`);
    check(await p.locator('#needs-h').textContent() === m.summary.title && m.summary.title === '2 things need you', `${w}: the heading and the summary say it too`);
    check(await p.locator(`${bar} [data-id=home] .sr`).textContent() === ', 2 need you' && await p.locator(`${bar} .sr`, {hasText: 'need'}).count() === 1, `${w}: a screen reader hears it once, after Today`);
    check(await p.locator('#alarm').isVisible() && await p.locator('#alarmN').textContent() === '', `${w}: Argus keeps his bell, without a second number`);
    // the number goes with the last need
    await p.evaluate(() => { S.needs = []; STATUS.throne = {line: 'All quiet', needs: false, at: Date.now()}; drawNav(); });
    check(await p.locator(`${bar} ${count}`).count() === 0, `${w}: nothing needs you, no number`); await p.close();
  }
}

async function rows(b) {
  for (const [w, h, since] of [[1440, 900, 'December 15'], [390, 844, 'Dec 15']]) {
    const p = await open(b, w, h), need = p.locator('.need[data-key^=alert-]'), text = (await need.innerText()).split('\n').map(x => x.trim()).filter(Boolean);
    check(text.join(' | ') === `Mnemosyne · since ${since} | No word from your PC's backup for 9 days | The server made its own copy on Monday. | See backups`, `${w}: a row: who and since when, what is wrong, one line more, one button (${text.join(' | ')})`);
    check(!/Argus:|You:|Open Mnemosyne/.test(await p.locator('#main').textContent()), `${w}: no "Argus:" or "You:" line`);
    check(/\/argus\/memory$/.test(await need.locator('a').getAttribute('href')), `${w}: See backups goes to Mnemosyne`);
    check((await p.locator('.need[data-key=needs-throne]').innerText()).replace(/\s*\n\s*/g, ' | ').trim() === 'Zeus | LeafyGrove 4.80.0 is ready to install | Tests passed. You can undo it. | Review', `${w}: Zeus's row the same way, after what broke`);
    const line = await p.locator('.home > .needs').evaluate(e => getComputedStyle(e).borderTopColor); check(line === 'rgb(244, 143, 162)', `${w}: the red frame, since something broke (${line})`);
    const t = await need.locator('.nb').evaluate(e => e.getBoundingClientRect().left), a = await box(p, '.need[data-key^=alert-] .go');
    if (w < 600) check(Math.abs(a.x - t) <= 1 && a.w < 200, `${w}: the button stands under the words, on their edge`);
    await shot(p, `look-${w}`); await p.close();
  }
  // a full stop inside a sentence ends no title, and the server's list splits at the same place
  const texts = [['The nightly sort stopped at 4 a.m. and left 3 files behind.', 'The nightly sort stopped at 4 a.m. and left 3 files behind', ''], ['Copy to drive no. 2 failed. Look at it.', 'Copy to drive no. 2 failed', 'Look at it.'], ['No word from your PC. 2 copies are old.', 'No word from your PC. 2 copies are old', '']];
  const q = await page(b), t = make({alerts: texts.map(([message], i) => ({file: `a${i}.json`, job: 'hermes-sort', level: 'alert', message, since: '', link: ''}))}, Object.fromEntries(texts.map(([line], i) => [`s${i}`, {line, needs: true}])));
  await serve(q, t); await q.goto(AT); await q.locator('.need').nth(2).waitFor();
  for (const [i, [, title, rest]] of texts.entries()) { const [first, ...more] = await q.locator(`.need[data-key="alert-a${i}.json"] .nb p`).evaluateAll(es => es.map(e => e.lastChild.textContent)), r = t.rows.find(x => x.id === `needs-s${i}`);
    check(first === title && more.join() === rest && r.title.replace(/\.$/, '') === title && r.detail === rest, `"${title}" is one title, here and in the server's list (${first} | ${more} | ${r.title})`); }
  await q.close();
  // what must still be said on Today: a restart on its way or that did not help, what waits for the same drive, and that Argus could not look
  const watch = (id, more) => ({id, title: id, job: '', unit: id, mount: '', works: false, code: 'no-answer', drive: false, fix: true, fix_say: id, reason: 'does not answer', title_line: `${id} runs, but does not answer`, note: '', since: '2026-12-24T03:00:00-07:00', unsure: '', fixing: false, queued: false, ...more});
  const p = await open(b, 1440, 900, make({watch: [watch('Alpha', {fixing: true}), watch('Beta', {queued: true}), watch('Gamma', {note: 'You restarted Gamma at 4:52 AM, and it did not help.', unsure: 'Argus has not been able to look again since 5:52 AM.'}),
    watch('Delta', {note: 'Argus did not restart it and waits for your yes.'}), watch('Disk', {drive: true, mount: '/mnt/a', code: 'drive-missing', fix: false, title_line: 'The disk is not connected'}), watch('Films', {mount: '/mnt/a', code: 'drive-missing'})]}));
  const said = async id => (await p.locator(`.need[data-key="check-${id}"] .ndetail`).allTextContents()).join(' | ');
  for (const [id, want] of [['Alpha', 'Restarting it now.'], ['Beta', 'The restart is being sent.'], ['Gamma', 'You restarted Gamma at 4:52 AM, and it did not help. | Argus has not been able to look again since 5:52 AM.'], ['Delta', ''], ['Disk', 'Also waiting for this drive: Films']])
    check(await said(id) === want, `${id}: says "${want}" (${await said(id)})`);
  check(await p.locator('.need[data-key=check-Delta] .fixbtn').textContent() === 'Restart Delta' && await p.locator('.realms .dot').textContent() === '8', 'the button to restart stays, and the number counts what waits for the drive');
  await p.close();
}

// the mode switch at the right of the server's words, at every width, and it stays there while it switches
async function modeSwitch(b) {
  for (const [w, h] of [[320, 640], [360, 800], [390, 844], [768, 1024], [1440, 900], [2560, 1080]]) for (const calm of [false, true]) {
    const p = await page(b, w, h), own = make({now_name: 'LeafyBard', ...(calm ? {alerts: []} : {})}, calm ? {throne: {line: 'All quiet', needs: false}} : undefined);
    await serve(p, own); await p.goto(AT); await p.locator('.devline').waitFor(); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(200); await atRest(p, 'main');
    const at = async () => ({band: await box(p, calm ? '.needs.calm' : '.home > .home-server'), now: await box(p, '.home .now'), pill: await box(p, '#modePill'), words: await p.locator('.home .now').evaluate(e => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right; })});
    const a = await at(), mid = r => (r.y + r.b) / 2;
    check(Math.abs(mid(a.now) - mid(a.pill)) <= 2 && a.words < a.pill.x && a.band.r - a.pill.r <= 14 && a.band.r > a.pill.r, `${w}${calm ? ' calm' : ''}: the switch stands at the right of the server's words, on their line (${Math.round(a.words)} | ${Math.round(a.pill.x)} to ${Math.round(a.pill.r)} of ${Math.round(a.band.r)})`);
    if (!calm) check(a.band.h <= 66, `${w}: the band is one line high (${a.band.h})`);
    await p.evaluate(() => { S.modes = {...S.modes, switching: 'game'}; drawModes(); }); await p.waitForTimeout(100); const z = await at();
    check(z.pill.r === a.pill.r && z.pill.y === a.pill.y && z.pill.w === a.pill.w && await p.locator('#modeNote').isVisible() && await noOverflow(p), `${w}${calm ? ' calm' : ''}: while it switches, it stays where it is (${JSON.stringify([a.pill, z.pill])})`);
    if (w < 600) check((await box(p, '#modes')).w === a.pill.w, `${w}${calm ? ' calm' : ''}: what it says meanwhile is no wider than the switch`);
    // a long line wraps beside it
    await p.evaluate(() => { S.doing = {busy: ['Hermes media', 'Zeus deploy', 'Film posters', 'Mnemosyne copy']}; home.draw(); }); const l = await at();
    check(l.words <= l.pill.x && l.pill.r === a.pill.r && await noOverflow(p), `${w}${calm ? ' calm' : ''}: a long line wraps beside it, and the switch keeps its edge`);
    if (w === 390 || w === 1440) await shot(p, `switch-${w}${calm ? '-calm' : ''}`); await p.close();
  }
}

// the band's one status, only what was looked at, and the box under it: the devices, the sections with news, how many have nothing new
async function boxes(b) {
  const D = {unread: false, game: false, guard: true, paused: [], unsure: [], busy: [], fixing: []}, p = await open(b, 390, 844);
  const say = async (d, mode = 'desktop', old = false) => { await p.evaluate(([d, mode, old]) => { refresh = () => {}; S.doing = d; S.modes = {...S.modes, current: mode}; live.old = old; home.draw(); }, [{...D, ...d}, mode, old]); return (await p.locator('.nowsay').innerText()).trim(); };
  for (const [want, ...of] of [['All quiet.', {}], ['Running Hermes media.', {busy: ['Hermes media']}], ['Restarting Jellyfin.', {fixing: ['Jellyfin'], busy: ['Hermes media']}], ['Game running · Local AI paused.', {game: true, paused: ['Local AI'], busy: ['Hermes media']}, 'game'],
    ['Game running.', {game: true, unsure: ['Local AI']}, 'game'], ['Game mode on · No game running.', {}, 'game'], ['Game mode on.', {guard: false}, 'game'], ['Its tasks could not be read.', {unread: true}]]) { const got = await say(...of); check(got === want, `the band says "${want}" ("${got}")`); }
  check(/^All quiet · at \d/.test(await say({}, 'desktop', true)), 'old news says from when it is');
  // a press opens the rest in a window; the page under it stays where it is, and the keyboard comes back, also when the page was drawn again
  await say({game: true, paused: ['Local AI'], unsure: ['Mnemosyne library'], busy: ['Hermes media']}, 'game'); const was = await places(p);
  await p.locator('[data-today=server]').click(); const text = (await p.locator('#todaySheet').innerText()).replace(/\s+/g, ' ');
  check(/Mode Game since /.test(text) && /Game Running/.test(text) && /Paused for the game Local AI/.test(text) && /not confirmed Mnemosyne library/.test(text) && /Running now Hermes media/.test(text), `its details: ${text}`);
  check((await places(p)).join() === was.join() && await p.locator('#todaySheet').evaluate(e => e.getAnimations().length) === 0, 'nothing on the page moves');
  await p.evaluate(() => { S.doing.busy = ['Zeus deploy']; home.draw(); }); await p.keyboard.press('Escape'); await p.waitForTimeout(100);
  check(await p.evaluate(() => document.activeElement.dataset.today) === 'server', 'Escape closes it, and the keyboard is back on the band');
  const rows = () => p.locator('.newslist .qline').evaluateAll(es => es.map(e => e.innerText.replace(/\s+/g, ' ').trim())); let l = await rows();
  check(/^Devices 3 online Laptop off since /.test(l[0]) && l.slice(1).join(' | ') === 'Ariad-Node 4 projects wait for you | Mentor 6 cards due | 2 more sections Nothing new', `the box: ${l.join(' | ')}`);
  await p.locator('[data-today=still]').click(); const still = await p.locator('#todayBody .srow').evaluateAll(es => es.map(e => e.innerText.replace(/\s+/g, ' ').trim()));
  check(still.join(' | ') === 'Daedalus No controllers connected | Mail No new mail | Show all sections', `behind the last line exactly those, and a way to all: ${still.join(' | ')}`);
  await p.locator('#todayAll').click(); await p.waitForTimeout(200); check(await p.locator('#find').isVisible() && await p.locator('#findList [role=option]').count() >= 10, 'Show all sections lists every place'); await p.keyboard.press('Escape');
  // no answer is never "nothing new"
  await p.evaluate(() => { STATUS.mail = {...STATUS.mail, silent: true}; home.draw(); }); l = await rows();
  check(l.includes('1 more section Nothing new') && l.some(x => /^Mail didn't respond\. Last said at .*No new mail$/.test(x)), `a section that does not answer has its own row and is not counted (${l.join(' | ')})`);
  await p.evaluate(() => { STATUS.memory = {line: 'All well', at: Date.now() - 6e4, silent: true}; STATUS.controllers = {...STATUS.controllers, at: Date.now() - 6e4}; home.draw(); }); l = await rows();
  check(l.some(x => /^Mnemosyne didn't respond/.test(x)), 'a silent section has its row also when Argus has one about it for another reason');
  check(l.some(x => /^1 more section Nothing new · at \d/.test(x)), `a late answer says from when it is (${l.at(-1)})`);
  await p.locator('[data-today=still]').click(); await p.evaluate(() => { STATUS.controllers = {line: '1 connected', at: Date.now()}; home.draw(); }); await p.keyboard.press('Escape');
  check(await p.waitForFunction(() => document.activeElement.id === 'needs-h', null, {timeout: 3000}).then(() => true, () => false), 'its line went while the window was open: the keyboard goes to the heading'); l = await rows();
  check(!l.some(x => /more section/.test(x)) && l.includes('Daedalus 1 connected'), 'the last line goes when nothing is quiet');
  check(!p.errors.length, `no page errors ${p.errors.join(' | ')}`); await p.close();
  // a label that says "mode" itself, a mode nobody can tell, and devices that never answered
  const o = await page(b, 320, 700), od = make(); od.state.modes = {...od.state.modes, current: 'play', modes: [{id: 'desktop', label: 'Desktop'}, {id: 'play', label: 'Game mode'}]}; await serve(o, od); await o.route('**/api/devices*', r => r.fulfill({status: 500, json: {}}));
  await o.goto(AT); await o.locator('.devline').waitFor(); check((await o.locator('.nowsay').innerText()).trim() === 'Game mode on · No game running.' && /Could not reach the server/.test(await o.locator('.devline').innerText()), 'another id and label for the game mode; no device answer is said');
  await o.evaluate(() => { S.modes.current = 'unknown'; home.draw(); }); check((await o.locator('.nowsay').innerText()).trim() === 'No task running.', 'an unknown mode is never "All quiet"');
  await o.unroute('**/api/devices*'); await o.route('**/api/devices*', r => r.fulfill({json: {devices: [{name: 'A'.repeat(40), kind: 'pc', status: 'offline', last_seen: '2025-11-01T10:00:00Z'}, {name: 'Tablet', kind: 'tablet', status: 'unknown'}]}})); await o.evaluate(() => devices.ask(true)); await o.waitForTimeout(400);
  check(/off since Nov 2025/.test(await o.locator('.devline').innerText()) && /Tablet · Status unknown/.test(await o.locator('.devline').innerText()) && (await box(o, '.devline')).r <= 320 && await noOverflow(o), 'a long name wraps, an old date has its year, an unknown one is named'); await o.close();
  // his own order, and a section he hid from Today is not counted
  const q = await page(b, 390, 844); await serve(q, make({today: {tiles: {order: ['mentor', 'ariad-node'], hidden: ['mail']}}})); await today(q);
  const mine = await q.locator('.newslist .qline').evaluateAll(es => es.slice(1).map(e => e.querySelector('b').textContent)); check(mine.join() === 'Mentor,Ariad-Node,1 more section', `his order (${mine.join(', ')})`); await q.close();
}

async function here(b) {
  for (const [w, h, bar] of [[1440, 900, '.realms'], [390, 844, '.tabbar'], [2560, 1080, '.realms']]) {
    const p = await open(b, w, h), line = where => p.locator(`${bar} .on`).evaluate((e, where) => { const s = getComputedStyle(e, where), r = e.getBoundingClientRect(); return {n: document.querySelectorAll('.realms .on, .tabbar .on').length, color: s.backgroundColor, w: parseFloat(s.width), h: parseFloat(s.height), name: e.querySelector('b').textContent, slot: r.width}; }, where);
    const pseudo = w < 600 ? '::before' : '::after', l = await line(pseudo);
    check(l.name === 'Today' && l.color === TEAL && Math.min(l.w, l.h) === 3 && Math.max(l.w, l.h) >= 28, `${w}: a teal line where you are (${JSON.stringify(l)})`);
    // old addresses and bookmarks: each opens its place, marked on the bar, or More when the place is not on it
    for (const [at, name] of [['home', 'Today'], ['argus', 'Argus'], ['argus/argus', 'Argus'], ['throne', 'Zeus'], ['memory', 'Mnemosyne'], ['mentor', 'Mentor'], ['ariad-node/board', 'Ariad-Node'], ['olympus', 'Olympus'], ['controllers', 'Daedalus'], ['spartamelee', 'Spartamelee'], ['mail', 'Mail'], ['phone', 'Phone alerts']]) {
      await p.goto(AT + at); await p.waitForTimeout(250); const on = await line(pseudo), direct = (w < 600 ? PHONE : WIDE).includes(name);
      const heard = await p.locator(`${bar} .on`).textContent();
      check(on.name === (direct ? name : 'More') && on.color === TEAL && (direct || heard.includes(`${name} is open`)), `${w}: ${at} opens ${name}, marked on ${on.name}`);
    }
    await p.goto(AT); await p.waitForTimeout(300); await p.locator(`${bar} [data-more]`).click(); const more = await shown(p, '#moreList .srow');
    const off = [...WIDE, 'Daedalus', 'Spartamelee', 'Mail'].filter(x => !(w < 600 ? PHONE : WIDE).includes(x));
    check(off.every(x => more.includes(x)) && more.length === off.length, `${w}: More has every other place, once (${more.join(', ')})`);
    check(await p.locator('#moreSheet .tabcount').count() === 0, `${w}: and no second number`); await p.close();
  }
  for (const [w, h, sel] of [[1440, 900, '.realms .realm'], [390, 844, '#tabs .tab']]) {
    const p = await page(b, w, h), own = make({alerts: []}); own.state.role = 'learner'; own.state.links = []; own.state.plugins = own.state.plugins.filter(x => x.id === 'mentor'); own.statuses = {mentor: {line: '3 due', needs: true, action: 'Study 10 minutes'}}; delete own.state.quiet;
    await serve(p, own); await p.goto(AT); await p.locator('.need').waitFor(); await p.waitForTimeout(300);
    check((await shown(p, sel)).filter(x => x !== 'More').join() === 'Today,Mentor' && await p.locator('.realms .dot, .tabbar .tabcount').first().textContent() === '1', `${w}: a learner has Today, with her number, and Mentor`); await p.close();
  }
}

// where everything stands, but what is on Argus (his eyes follow the pointer, his bell rings) and the words inside a button that is held
const places = p => p.evaluate(() => [...document.querySelectorAll('.realms, .realms *, header, header *, #main, #main *, .tabbar, .tabbar *')].filter(e => !e.parentElement.closest('#argus, .hold')).map(e => { const r = e.getBoundingClientRect(); return [e.id || e.tagName + '.' + (e.getAttribute('class') || '').replace(' holding', ''), r.x, r.y, r.width, r.height].join(' '); }));
async function still(b) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await open(b, w, h), moved = [];
    await p.evaluate(() => { clearInterval(window.no); addEventListener('click', e => e.preventDefault(), true); addEventListener('contextmenu', e => e.preventDefault(), true); refresh = () => {}; });
    const all = p.locator('.realms a:visible, .realms button:visible, #main a:visible, #main button:visible, .tabbar a:visible, .tabbar button:visible, #argus'), n = await all.count();
    for (let i = 0; i < n; i++) {
      await p.mouse.move(1, h / 2); await p.waitForTimeout(200); const name = ((await all.nth(i).getAttribute('aria-label')) || await all.nth(i).textContent()).trim().slice(0, 24), was = await places(p);
      const r = await all.nth(i).boundingBox(); await p.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(260); const over = await places(p);
      await p.mouse.down(); await p.waitForTimeout(260); const down = await places(p); await p.mouse.move(1, h / 2); await p.mouse.up();
      for (const [how, now] of [['hover', over], ['press', down]]) { const d = now.flatMap((x, k) => x === was[k] ? [] : [`${was[k]} -> ${x}`]); if (d.length || now.length !== was.length) moved.push(`${how} ${name}: ${d.slice(0, 2).join('; ')}`); }
    }
    check(n >= (w < 600 ? 10 : 16) && !moved.length, `${w}: nothing changes size or place on hover or press (${n} controls) ${moved.join(' | ')}`); await p.close();
    // a real press on another place: only the teal line changes slot
    const q = await open(b, w, h), bar = w < 600 ? '.tabbar' : '.realms', was = await places(q);
    await q.evaluate(bar => { document.querySelector(`${bar} [data-id=mentor]`).dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true})); window.stop(); }, bar); await q.waitForTimeout(50);
    const strip = l => l.map(x => x.replace(/ on(?= )/, '')), now = strip(await places(q)).filter((x, i) => x !== strip(was)[i]);
    check(await q.locator(`${bar} .on b`).textContent() === 'Mentor' && !now.length, `${w}: pressed, Mentor is marked and nothing moves ${now.slice(0, 3).join(' | ')}`); await q.close();
  }
}

// every word on Today and the bars over the sky and each of the owner's wallpapers, at their brightest
async function contrast(b) {
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    const p = await page(b, w, h); await p.emulateMedia({reducedMotion: 'reduce'}); await serve(p, m); await today(p, '?sky=clear&night=1');
    const ids = await p.evaluate(() => ['weather', ...wallpaper.list().map(x => x.id)]); check(ids.length === 11, `${w}: the live sky and ten wallpapers`);
    for (const id of ids) {
      await p.evaluate(id => wallpaper.set({pick: id, bright: 1.5}), id); await p.waitForTimeout(250); const {worst, runs} = await skyWords(p), bad = runs.filter(r => r.ratio < r.need);
      check(runs.length > 20 && !bad.length, `${w}: ${id}: every word readable (lowest ${worst.ratio}:1, "${worst.text}") ${bad.map(r => `${r.text} ${r.ratio}`).join(', ')}`);
    }
    check(await p.evaluate(() => getComputedStyle(document.querySelector('#scene .peaks')).display) === 'none', `${w}: no pale patches on the mountain`); await p.close();
  }
}
// each part has pages of its own, so they run side by side
run(b => Promise.all([sizes, oneNumber, rows, modeSwitch, boxes, here, still, contrast].map(part => part(b))));
