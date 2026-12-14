// Keyboard focus survives what the page does on its own (4.73.1, round-5 review; WCAG 2.2 SC 2.4.3 Focus Order, 2.4.7 Focus
// Visible). SHOULD 1: "Mark as known" is busy (aria-disabled), never disabled, while its answer comes, so a failed or slow
// answer leaves focus on it, and a slow success leaves focus where the reader went in the meantime. SHOULD 2: Watch's 15 s
// redraw (refresh() -> render() replaces #main) puts focus back on the same control, or the one in its place, never the page
// body (core.js keepFocus()). The happy path (focus to the toast's Undo) stays in tests/quiet.test.js.
const {BASE, check, page, units, run} = require('./lib');
const JOB = 'hermes-rename';
const settle = fn => async r => { try { await fn(r); } catch (e) { if (!/closed|disposed/i.test(String(e && e.message))) throw e; } };
const known = (p, on) => p.request.post(BASE + 'api/known', {data: {job: JOB, on}});
const jobNow = async p => (await (await p.request.get(BASE + 'api/state')).json()).jobs.find(j => j.job === JOB);
const fail = u => Object.assign(u[JOB], {Result: 'exit-code', ActiveState: 'failed', ExecMainStatus: '1'});
// what has focus, said plainly: its tag, id, data-known / data-act, the card it is in, and whether it is the page body
const focus = p => p.evaluate(() => { const a = document.activeElement;
  return {tag: a?.tagName, id: a?.id || '', known: a?.dataset?.known || '', act: a?.dataset?.act || '', href: a?.getAttribute?.('href') || '',
    job: a?.closest?.('.card')?.dataset.job || '', body: !a || a === document.body, busy: a?.getAttribute?.('aria-disabled') || ''}; });
const quiet = async p => {                    // the realm otherwise quiet: no alerts or checks left from earlier tests
  await p.route('**/api/state*', settle(async r => { const res = await r.fetch(); const j = await res.json(); j.alerts = []; j.watch = []; await r.fulfill({json: j}); }));
  await p.route('**/api/*/status*', settle(async r => { const res = await r.fetch(); let j = {}; try { j = await res.json(); } catch (e) {} await r.fulfill({json: {...j, needs: false, action: ''}}); }));
};
const settled = p => p.waitForFunction(() => { const h = document.querySelector('#main .home'); return h && !/Checking…|Asking every section/.test(h.textContent); }, null, {timeout: 8000}).catch(() => {});

run(async b => {
  let saved; units(u => { saved = JSON.stringify(u); });
  units(u => { Object.entries(u).forEach(([k, v]) => { if (k !== JOB && v.Result && v.Result !== 'success') { v.Result = 'success'; if (v.ActiveState === 'failed') v.ActiveState = 'inactive'; } }); fail(u); });
  const p0 = await page(b), opened = [p0];
  try {
  await known(p0, false);                                              // no mark left from an earlier run

  // ---- SHOULD 1: Mark as known on Today, at 1440 px and on a 412 px phone ----
  for (const [w, h] of [[1440, 900], [412, 915]]) {
    const p = await page(b, w, h); opened.push(p); await quiet(p);
    await p.goto(BASE); await settled(p); await p.waitForTimeout(400);
    const btn = () => p.locator(`#main .need:not(.leaving) button.knownbtn[data-known="${JOB}"]`);
    check(await btn().count() === 1, `${w} px: Today has the failed task's "Mark as known"`);
    // the server answers {ok: false} with a 500: focus stays on the button, which is not busy any more
    await p.route('**/api/known', r => r.fulfill({status: 500, json: {ok: false, msg: 'Could not save that (test).'}}));
    await btn().focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => /test/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
    await p.waitForTimeout(300);
    let f = await focus(p);
    check(f.known === JOB && !f.busy && !f.body, `${w} px: a 500 answer leaves focus on Mark as known, no longer busy (${JSON.stringify(f)})`);
    check(!(await jobNow(p)).known, `${w} px: and nothing was marked`);
    // the request never arrives (aborted): the same
    await p.unroute('**/api/known'); await p.route('**/api/known', r => r.abort());
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => /Couldn't reach the server/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
    f = await focus(p);
    check(f.known === JOB && !f.busy, `${w} px: no answer at all ("Couldn't reach the server") leaves focus on Mark as known (${JSON.stringify(f)})`);
    // a slow answer (1.5 s): busy and dimmed while it waits, a second press sends nothing, focus stays on it
    await p.unroute('**/api/known');
    let sent = 0; await p.route('**/api/known', async r => { sent++; await new Promise(z => setTimeout(z, 1500)); await r.continue(); });
    await p.keyboard.press('Enter'); await p.waitForTimeout(200);
    f = await focus(p);
    const look = await btn().evaluate(e => ({opacity: getComputedStyle(e).opacity, disabled: e.disabled}));
    check(f.known === JOB && f.busy === 'true' && !look.disabled && +look.opacity < .6, `${w} px: while it waits the button keeps focus, reads busy (aria-disabled) and is dimmed (${JSON.stringify({...f, ...look})})`);
    await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    check(sent === 1, `${w} px: a second press while it waits sends nothing (${sent} sent)`);
    // the reader moves on while it waits: focus stays where they went when the answer comes
    const away = p.locator('#main .news a[href]').last(), to = await away.getAttribute('href');   // a section's line: it stays
    await away.focus();
    await p.waitForFunction(() => document.getElementById('toast').classList.contains('show') && /marked as known/.test(document.getElementById('toastText').textContent), null, {timeout: 6000}).catch(() => {});
    await p.waitForTimeout(300);
    f = await focus(p);
    check(f.href === to && f.id !== 'toastAct' && !f.body, `${w} px: a slow answer does not pull focus back; it stays where the reader went (${JSON.stringify(f)}, wanted ${to})`);
    check(await p.locator('#toastAct').isVisible() && !!(await jobNow(p)).known, `${w} px: the mark is kept and the toast still offers Undo`);
    await p.unroute('**/api/known'); await known(p, false);
    check(p.errors.length === 0, `${w} px: no page errors ` + p.errors.join(' | '));
    await p.close(); opened.pop();
  }

  // ---- SHOULD 2: Watch's redraw keeps focus (All view, 1440 px) ----
  const p = await page(b, 1440, 900); opened.push(p); await quiet(p);
  await p.goto(BASE + 'argus'); await p.locator('.card').first().waitFor({timeout: 6000}).catch(() => {});
  await p.waitForTimeout(500);
  // redraw(): refresh() as the 15 s timer calls it; the element that had focus must be gone (a real redraw), focus on its twin
  const redraw = async how => p.evaluate(async how => { window.__was = document.activeElement; const y = scrollY;
    if (how === 'refresh') await refresh(); else render();
    return {gone: !window.__was.isConnected, moved: Math.abs(scrollY - y)}; }, how);
  const pause = p.locator('.card button[data-act="freeze"]').first(), pjob = await pause.evaluate(e => e.closest('.card').dataset.job);
  await pause.scrollIntoViewIfNeeded(); await pause.focus();
  let r = await redraw('refresh'), f = await focus(p);
  check(r.gone && f.act === 'freeze' && f.job === pjob, `a Pause button keeps focus through the 15 s redraw (${JSON.stringify({...f, ...r})})`);
  check(r.moved === 0, `and the page does not scroll to it (${r.moved} px)`);
  const sum = p.locator(`.card[data-job="${pjob}"] summary`);
  await sum.focus(); r = await redraw('refresh'); f = await focus(p);
  check(r.gone && f.tag === 'SUMMARY' && f.job === pjob, `"Show log" keeps focus (${JSON.stringify(f)})`);
  const chip = p.locator('#nav a').nth(1), ch = await chip.getAttribute('href');
  await chip.focus(); r = await redraw('refresh'); f = await focus(p);
  check(r.gone && f.href === ch, `an agent chip (${ch}) keeps focus; the chips are drawn again too (${JSON.stringify(f)})`);
  const grp = p.locator('#main a.ph').nth(1), gh = await grp.getAttribute('href');
  await grp.focus(); r = await redraw('refresh'); f = await focus(p);
  check(r.gone && f.href === gh, `a group's link keeps focus (${JSON.stringify(f)})`);
  // Pause became Resume (its task froze between two redraws): the control in its place takes focus
  await pause.focus();
  r = await p.evaluate(j => { window.__was = document.activeElement; S.jobs.find(x => x.job === j).state = 'frozen'; render(); return {gone: !window.__was.isConnected}; }, pjob);
  f = await focus(p);
  check(r.gone && f.act === 'thaw' && f.job === pjob, `Pause turned into Resume: focus is on Resume, in the same place (${JSON.stringify(f)})`);
  // its card has gone altogether: the page's heading, never the body
  r = await p.evaluate(j => { window.__was = document.activeElement; S.jobs = S.jobs.filter(x => x.job !== j); render(); return {gone: !window.__was.isConnected}; }, pjob);
  f = await focus(p);
  check(r.gone && !f.body && /^H[12]$/.test(f.tag), `its card gone: focus goes to the page's heading, not the body (${JSON.stringify(f)})`);
  // focus outside the redrawn parts (the More button, the sections bar) is left alone
  await p.evaluate(() => refresh());
  const out = p.locator('#tabs a, #tabbar a, [data-more]').filter({visible: true}).first();
  if (await out.count()) { await out.focus(); const before = await out.evaluate(e => e.outerHTML.slice(0, 80)); await redraw('refresh');
    check(await p.evaluate(() => document.activeElement === window.__was), `focus outside #main stays put (${before})`); }

  // Unmark on Hermes' page keeps focus through the redraw
  check((await known(p, true)).status() === 200, 'the failed task is marked known (for Unmark)');
  await p.goto(BASE + 'hermes'); await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="0"]`).waitFor({timeout: 6000}).catch(() => {});
  await p.locator(`.card[data-job="${JOB}"] button.knownbtn`).focus();
  r = await redraw('refresh'); f = await focus(p);
  check(r.gone && f.known === JOB && f.job === JOB, `Unmark on Hermes' page keeps focus (${JSON.stringify(f)})`);
  await known(p, false);

  // the phone's All view: the Devices heading (focusable from a script, as landing() makes it) keeps focus
  await p.setViewportSize({width: 412, height: 915}); await p.goto(BASE + 'argus'); await p.waitForTimeout(800);
  const dh = p.locator('#devices-h');
  if (await dh.count()) {
    await dh.evaluate(e => { e.setAttribute('tabindex', '-1'); e.focus(); });
    r = await redraw('refresh'); f = await focus(p);
    check(r.gone && f.id === 'devices-h', `phone, All view: the Devices heading keeps focus (${JSON.stringify(f)})`);
  } else check(false, 'phone, All view: the Devices heading is there');
  // NICE 3: a Known on the phone's All view folds its group away (its card is gone): Escape on the toast's Undo goes to the
  // group's link, never a heading inside that link; and landing() never picks such a heading
  await p.locator(`.card[data-job="${JOB}"]`).waitFor({timeout: 6000}).catch(() => {});
  if (await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).count()) {
    await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement?.id === 'toastAct', null, {timeout: 6000}).catch(() => {});
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    f = await focus(p);
    const inLink = await p.evaluate(() => !!document.activeElement?.closest('a.ph') && document.activeElement.matches('a.ph'));
    check(inLink && /\/hermes$/.test(f.href), `phone, All view: Escape after a Known whose card folded away goes to its group's link (${JSON.stringify(f)})`);
    await known(p, false); await p.evaluate(() => refresh());
  } else check(false, 'phone, All view: the failed task\'s card has Mark as known');
  const land = await p.evaluate(() => { const h = landing(); return {tag: h.tagName, id: h.id, inLink: !!h.parentElement?.closest('a,button')}; });
  check(!land.inLink, `phone, All view: landing() never picks a heading inside a link (${JSON.stringify(land)})`);

  // NICE 1: on a plugin page, landing() is a heading you can see, not the page title kept for screen readers (h2.sr, 1 px)
  await p.setViewportSize({width: 1440, height: 900}); await p.goto(BASE + 'memory'); await p.waitForTimeout(1200);
  const pl = await p.evaluate(() => { const h = landing(), r = h.getBoundingClientRect(); return {tag: h.tagName, id: h.id, sr: h.classList.contains('sr'), w: Math.round(r.width), h: Math.round(r.height)}; });
  check(!pl.sr && pl.id !== 'plugin-h' && pl.w > 1 && pl.h > 1, `the Memory page: landing() is a visible heading (${JSON.stringify(pl)})`);

  // NICE 4: Undo by keyboard on Today moves focus once, from the toast's Undo straight to the "Mark as known" that came back
  await p.goto(BASE); await settled(p); await p.waitForTimeout(400);
  const tb = p.locator(`#main .need:not(.leaving) button.knownbtn[data-known="${JOB}"]`);
  await tb.focus(); await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.activeElement?.id === 'toastAct', null, {timeout: 6000}).catch(() => {});
  await p.evaluate(() => { window.__moves = []; document.addEventListener('focusin', e => window.__moves.push(e.target.id || e.target.dataset?.known || e.target.tagName)); });
  await p.keyboard.press('Enter');
  await p.waitForFunction(j => document.activeElement?.dataset?.known === j, JOB, {timeout: 6000}).catch(() => {});
  await p.waitForTimeout(400);
  const moves = await p.evaluate(() => window.__moves);
  check(moves.length === 1 && moves[0] === JOB && !(await jobNow(p)).known, `Undo by keyboard: focus moves once, to the button that came back (${JSON.stringify(moves)})`);

  check(opened.every(x => x.errors.length === 0), 'no page errors ' + opened.flatMap(x => x.errors).join(' | '));
  } finally {
    await known(opened[0], false).catch(() => {});
    units(u => { Object.keys(u).forEach(k => delete u[k]); Object.assign(u, JSON.parse(saved)); });
  }
});
