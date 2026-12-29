// Watch page (Argus's section, <base>/argus): task cards, trouble first, Zeus's bolt runs a task, Medusa pauses one, Argus raises
// the alarm, plain words on the buttons, 44 px controls, phone layout.
const {BASE, check, page, center, drag, noOverflow, shot, units, run, needRow} = require('./lib');
const fs = require('fs'), path = require('path');
function starts() {
  const log = path.join(process.env.FIXTURES, 'starts.log');
  return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean) : [];
}
// every control a thumb can hit, smaller than 44 px either way
const small = p => p.evaluate(() => [...document.querySelectorAll('main a[href],main button,main summary,header button,header [role=link],nav a,.tabbar a,.tabbar button')]
  .filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden'; })
  .map(e => { const r = e.getBoundingClientRect(); return {t: (e.getAttribute('aria-label') || e.textContent).trim().slice(0, 30), w: Math.round(r.width), h: Math.round(r.height)}; })
  .filter(x => x.w < 44 || x.h < 44));
run(async b => {
  const p = await page(b);
  await p.goto(BASE + 'argus'); await p.waitForTimeout(1000);
  check(await p.locator('.card').count() >= 5, 'task cards are shown');
  check(await p.locator('.title h1').textContent() === 'Argus' && /^\d+ tasks watched · /.test(await p.locator('#sub').textContent()) && /^Argus · /.test(await p.title()), 'the heading says Argus, his name the only title (4.45.0), the tasks under it');
  const h = await (await p.request.get(BASE + 'api/health')).json();
  check(h.ok === true && /^\d+\.\d+\.\d+$/.test(h.version) && h.uptime_s >= 0, 'api/health answers with the version and uptime');
  check(await p.locator('nav.chips a').count() >= 3, 'agent tabs are shown');
  check(await p.locator('#argus').evaluate(e => e.classList.contains('glare')), 'Argus glares: a fixture task has failed');
  check(!(await p.locator('#alarm').isHidden()), 'alarm badge is visible');
  // trouble first: the group with the failed task comes first, and in it the failed card
  const first = await p.locator('section.persona').first().getAttribute('aria-labelledby'), firstCard = p.locator('section.persona').first().locator('.card').first();
  check(first === 'h-hermes' && await firstCard.getAttribute('data-state') === 'failed', `trouble first: the failed task's group (${first}) and card come first`);
  const states = await p.locator('section.persona').first().locator('.card').evaluateAll(cs => cs.map(c => c.dataset.state));
  const rank = s => ({failed: 0, running: 1, ok: 2})[s] ?? 3;
  check(states.every((s, i) => !i || rank(states[i - 1]) <= rank(s)), `in a group: failed, then running, then ok (${states.join(', ')})`);
  // plain words: Pause / Resume, Run for a task that ends, Restart for an always-on one; "frozen", never "stone"
  check(await p.locator('.card[data-job="hermes-mail"] button[data-act="bolt"]').textContent() === 'Restart', 'an always-on task says Restart');
  check(await p.locator('.card[data-job="hermes-sort"] button[data-act="bolt"]').textContent() === 'Run' && await p.locator('.card[data-job="hermes-sort"] button[data-act="freeze"]').textContent() === 'Pause', 'a task that runs and ends says Run, and Pause');
  const gap = await p.locator('.card[data-job="hermes-sort"]').evaluate(c => c.querySelector('[data-act=bolt]').getBoundingClientRect().left - c.querySelector('[data-act=freeze]').getBoundingClientRect().right);
  check(gap >= 24, `Pause and Run stand 24 px apart (${Math.round(gap)} px)`);
  check(await p.locator('#medusaHome .hint').evaluate(e => { const c = getComputedStyle(e).backgroundColor.match(/[\d.]+/g).map(Number); return c.length === 4 && c[3] >= .85; }), 'the tools\' words sit on a dark backing (readable over the trees)');
  check(/Pause \/ resume/.test(await p.locator('#medusaHome .hint').textContent()) && /Medusa/.test(await p.locator('#medusaHome .hint small').textContent()), "Medusa's tool says Pause / resume, her name small");
  check(await p.locator('#boltHome svg#bolt[aria-hidden=true] path').count() === 1 &&
    !await p.locator('#boltHome img').count(), 'the Run control shows just the original bolt');
  const sm = await small(p);
  check(sm.length === 0, 'every control is at least 44 by 44 px ' + JSON.stringify(sm));
  // Drag from the real tool. The target starts below a short viewport, so
  // hold at the edge until the exact card can be hit without further scrolling.
  await p.setViewportSize({width:1440, height:600});
  const target = p.locator('.card[data-state="ok"][data-canrun=true]').first();
  const job = await target.getAttribute('data-job'), before = starts().length;
  const [sx, sy] = await center(p.locator('#boltHome')), [tx, ty] = await center(target);
  check(ty > 600, 'the test exercises an offscreen Run target');
  await p.mouse.move(sx, sy); await p.mouse.down();
  await p.mouse.move(tx, 588, {steps:10});
  await p.waitForFunction(job => {
    const c = [...document.querySelectorAll('.card')].find(e => e.dataset.job === job);
    const r = c.getBoundingClientRect(); return scrollY > 0 && r.top + r.height/2 < innerHeight - 100;
  }, job, {timeout:8000});
  await p.mouse.move(tx, 400);
  await p.mouse.move(...await center(target));
  check(await target.evaluate(c => c.classList.contains('target')), 'bolt highlights the intended task before release');
  const reply = p.waitForResponse(r => r.request().method() === 'POST' && r.url() === BASE + 'api/bolt', {timeout:8000});
  await p.mouse.up();
  const response = await reply;
  check(response.ok() && response.request().postDataJSON().job === job && (await response.json()).ok,
    "Zeus's bolt sends the intended job and the server accepts it");
  const commands = starts().slice(before);
  check(commands.length === 1 && commands[0] === 'start --no-block ' + job + '.service',
    'fake systemctl started the exact service once: ' + commands.join(', '));
  await p.locator('#toastText', {hasText:/running now/}).waitFor({timeout:5000});
  await p.setViewportSize({width:1440, height:900});
  await p.evaluate(() => scrollTo(0,0));
  check(!(await p.locator('#bolt').evaluate(e => e.classList.contains('floating'))), 'the Run medallion stays home');
  // Medusa: pause a task that can be paused and is not running
  const [x, y] = await center(p.locator('.card[data-canfreeze="true"]:not([data-state="running"])')); await drag(p, '#medusaHome', x, y); await p.waitForTimeout(3000);
  check(/is paused \(frozen\)/.test(await p.locator('#toastText').textContent()), 'Medusa pauses (freezes) the task');
  await p.evaluate(() => refresh()); await p.waitForTimeout(600);
  const fz = p.locator('.card[data-state="frozen"]').first();
  check(await fz.locator('.pill').textContent() === 'frozen' && await fz.locator('button[data-act="thaw"]').textContent() === 'Resume' && /\d+ frozen/.test(await p.locator('.ph .counts').allTextContents().then(t => t.join(' '))), 'a paused card says frozen and offers Resume; the group counts it as frozen');
  // every god's header sits on dark glass, so the dimmed trees and snow never show through its words (4.70.0)
  const glass = await p.evaluate(() => [...document.querySelectorAll('.persona .ph')].map(e => getComputedStyle(e).backgroundColor));
  check(glass.length > 0 && glass.every(b => { const a = b.match(/[\d.]+/g).map(Number); return a.length === 4 && a[3] >= .85 && a[0] < 40 && a[1] < 40 && a[2] < 50; }),
    'each god header has a dark backing behind its name and line ' + JSON.stringify([...new Set(glass)]));
  await shot(p, 'watch');
  // a failed task whose state says why shows it in words
  await p.evaluate(() => { const j = S.jobs.find(j => j.state === 'failed') || S.jobs[0]; j.state = 'failed'; j.reason = 'could not reach the share'; render(); });
  check(/Why: could not reach the share/.test(await p.locator('.card[data-state="failed"] .why').first().textContent()), 'a failed card says why, when the server sends a reason');
  // "works, not just runs" (docs/checks.md, the server's checks): a running task that cannot do its job is trouble
  await p.evaluate(row => { S.needs = [row]; S.jobs.forEach(j => { delete j.reason; if (j.state === 'failed') j.state = 'ok'; });
    const j = S.jobs.find(j => j.job === 'hermes-media'); j.state = 'running'; j.works = false; j.works_reason = 'cannot read its drive';
    S.jobs.find(j => j.job === 'hermes-mail').works = null; S.alerts = []; render(); }, needRow('task-hermes-media', 'Hermes media failed'));
  const nw = p.locator('.card[data-job="hermes-media"]');
  check(await p.locator('section.persona').first().locator('.card').first().getAttribute('data-job') === 'hermes-media', 'a running task that does not work comes first');
  check(/Running, but not working: cannot read its drive/.test(await nw.locator('.why').textContent()), 'its card says so, with the reason from the server (works_reason)');
  check(await p.locator('.card[data-job="hermes-mail"] .why').count() === 0, 'works: null shows nothing new');
  check(await p.locator('#argus').evaluate(e => e.classList.contains('glare')) && await p.evaluate(() => needCount('argus')) === 1, 'Argus glares, and his place counts it once');
  // all well: the alarm goes away
  units(u => Object.values(u).forEach(v => { if (v.Result !== 'success') v.Result = 'success'; }));
  await p.evaluate(() => refresh()); await p.waitForTimeout(800);
  check(!(await p.locator('#argus').evaluate(e => e.classList.contains('glare'))), 'Argus calms down when nothing has failed');
  check(await p.locator('#alarm').isHidden(), 'and the alarm badge goes away');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));
  for (const w of [360, 412]) {
    const ph = await page(b, w, 800); await ph.goto(BASE + 'argus'); await ph.waitForTimeout(800);
    check(await noOverflow(ph), `phone ${w}: no sideways scrolling`);
    const a = await ph.locator('.argus').boundingBox();
    check(a.height <= 100, `phone ${w}: Argus is about 96 px high (${Math.round(a.height)})`);
    check(await ph.locator('#boltHome .hint').isVisible() && await ph.locator('#medusaHome .hint').isVisible(), `phone ${w}: the two round tools have their words`);
    const hr = await ph.locator('#medusaHome .hint').evaluate(e => Math.round(e.getBoundingClientRect().right));
    check(hr <= w, `phone ${w}: the tools' words end inside the screen (${hr} px)`);
    // the two labels sit apart, each centred under its own tool (4.70.0: the framed labels had grown into each other)
    const tl = await ph.evaluate(() => ['#boltHome', '#medusaHome'].map(id => { const t = document.querySelector(id).getBoundingClientRect(), h = document.querySelector(id + ' .hint').getBoundingClientRect();
      return {l: h.left, r: h.right, off: Math.abs((h.left + h.right) / 2 - (t.left + t.right) / 2)}; }));
    check(tl[1].l - tl[0].r >= 4 && tl.every(x => x.off <= 2), `phone ${w}: the tools' words don't touch and sit under their tools (gap ${Math.round(tl[1].l - tl[0].r)} px, off centre ${tl.map(x => Math.round(x.off)).join('/')} px)`);
    const psm = await small(ph);
    check(psm.length === 0, `phone ${w}: every control is at least 44 by 44 px ` + JSON.stringify(psm));
    if (w === 412) await shot(ph, 'watch-phone');
  }
});
