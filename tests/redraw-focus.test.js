// Keyboard focus survives what the page does on its own (4.73.1, round-5 review; WCAG 2.2 SC 2.4.3 Focus Order, 2.4.7 Focus
// Visible). SHOULD 1: "Mark as known" is busy (aria-disabled), never disabled, while its answer comes, so a failed or slow
// answer leaves focus on it, and a slow success leaves focus where the reader went in the meantime. SHOULD 2: Watch's 15 s
// redraw (refresh() -> render() replaces #main) puts focus back on the same control, or the one in its place, never the page
// body (core.js keepFocus()), and a refresh that changes nothing writes nothing (round-5 review of 4.73.1, S2). The happy
// path (focus to the toast's Undo) stays in tests/quiet.test.js.
const {BASE, check, page, units, run, atRest} = require('./lib');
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
  await p.route('**/api/state*', settle(async r => { const res = await r.fetch(); const j = await res.json(); j.alerts = []; j.watch = []; j.needs = j.needs.filter(n => n.id.startsWith('task-')); await r.fulfill({json: j}); }));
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
    // every word the busy region (#knownSay, polite, never redrawn) says, in order
    await p.evaluate(() => { window.__said = []; const r = document.getElementById('knownSay');
      new MutationObserver(() => { if (r.textContent) window.__said.push(r.textContent); }).observe(r, {childList: true, characterData: true, subtree: true}); });
    const said = () => p.evaluate(() => window.__said.splice(0));
    // the server answers {ok: false} with a 500: focus stays on the button, which is not busy any more
    await p.route('**/api/known', r => r.fulfill({status: 500, json: {ok: false, msg: 'Could not save that (test).'}}));
    await btn().focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => /test/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
    await p.waitForTimeout(300);
    let f = await focus(p);
    check(f.known === JOB && !f.busy && !f.body, `${w} px: a 500 answer leaves focus on Mark as known, no longer busy (${JSON.stringify(f)})`);
    check(!(await jobNow(p)).known, `${w} px: and nothing was marked`);
    await p.waitForTimeout(200); let words = await said();   // answered at once, now well past 400 ms: no busy words (the toast says it)
    check(!words.length && await p.locator('#knownSay').getAttribute('aria-live') === 'polite' && !await p.locator('#main #knownSay').count(), `${w} px: a fast answer says no busy words (${JSON.stringify(words)})`);
    // the request never arrives (aborted): the same
    await p.unroute('**/api/known'); await p.route('**/api/known', r => r.abort());
    await p.keyboard.press('Enter');
    await p.waitForFunction(() => /Couldn't reach the server/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
    f = await focus(p);
    check(f.known === JOB && !f.busy, `${w} px: no answer at all ("Couldn't reach the server") leaves focus on Mark as known (${JSON.stringify(f)})`);
    if (w === 1440) {   // NICE 5: a request that hangs gives up (after 15 s, 400 ms here) and the button is free again, focused
      await p.unroute('**/api/known'); await p.route('**/api/known', () => {});                  // never answered
      await p.evaluate(() => { window.__timeout = AbortSignal.timeout; AbortSignal.timeout = () => window.__timeout.call(AbortSignal, 400); });
      await p.keyboard.press('Enter'); await p.waitForTimeout(150);
      const waiting = (await focus(p)).busy;
      await p.waitForTimeout(900); f = await focus(p);
      check(waiting === 'true' && f.known === JOB && !f.busy, `${w} px: a request that never answers gives up; the button is free again and keeps focus (${JSON.stringify({waiting, ...f})})`);
      await p.evaluate(() => { AbortSignal.timeout = window.__timeout; });
    }
    // a slow answer (1.5 s): busy and dimmed while it waits, a second press sends nothing, focus stays on it
    await p.unroute('**/api/known');
    await said();               // (the request that gave up above was busy for its full 400 ms)
    let sent = 0; await p.route('**/api/known', async r => { sent++; await new Promise(z => setTimeout(z, 1500)); await r.continue(); });
    await p.keyboard.press('Enter'); await p.waitForTimeout(200);
    const early = await p.locator('#knownSay').textContent();
    f = await focus(p);
    const look = await btn().evaluate(e => { const c = getComputedStyle(e); return {opacity: c.opacity, border: c.borderTopStyle, disabled: e.disabled}; });
    // it looks busy (a dashed edge) at full strength: an opacity would dim its focus ring too (round-5 review S5)
    check(f.known === JOB && f.busy === 'true' && !look.disabled && look.border === 'dashed' && look.opacity === '1', `${w} px: while it waits the button keeps focus, reads busy (aria-disabled) and looks busy, not faded (${JSON.stringify({...f, ...look})})`);
    await p.keyboard.press('Enter'); await p.waitForTimeout(100);
    check(sent === 1, `${w} px: a second press while it waits sends nothing (${sent} sent)`);
    // said once, politely, after 400 ms (not at 200 ms), without moving focus
    await p.waitForFunction(() => document.getElementById('knownSay').textContent === 'Saving…', null, {timeout: 1000}).catch(() => {});
    words = await said(); f = await focus(p);
    check(early === '' && words.length === 1 && words[0] === 'Saving…' && f.known === JOB, `${w} px: a slow answer is said once while it waits, "Saving…", and focus stays (${JSON.stringify({early, words, ...f})})`);
    // the reader moves on while it waits: focus stays where they went when the answer comes
    const away = p.locator('#main .news a[href]').last(), to = await away.getAttribute('href');   // a section's line: it stays
    await away.focus();
    await p.waitForFunction(() => document.getElementById('toast').classList.contains('show') && /marked as known/.test(document.getElementById('toastText').textContent), null, {timeout: 6000}).catch(() => {});
    await p.waitForTimeout(300);
    f = await focus(p);
    check(f.href === to && f.id !== 'toastAct' && !f.body, `${w} px: a slow answer does not pull focus back; it stays where the reader went (${JSON.stringify(f)}, wanted ${to})`);
    check(await p.locator('#toastAct').isVisible() && !!(await jobNow(p)).known, `${w} px: the mark is kept and the toast still offers Undo`);
    words = await said(); const left = await p.locator('#knownSay').textContent();
    check(!words.length && left === '', `${w} px: when the answer comes the busy words go quietly; only the toast says how it went (${JSON.stringify({words, left})})`);
    await p.unroute('**/api/known'); await known(p, false);
    check(p.errors.length === 0, `${w} px: no page errors ` + p.errors.join(' | '));
    await p.close(); opened.pop();
  }

  // ---- SHOULD 2: Watch's redraw keeps focus (All view, 1440 px) ----
  const p = await page(b, 1440, 900); opened.push(p); await quiet(p);
  await p.goto(BASE + 'argus'); await p.locator('.card').first().waitFor({timeout: 6000}).catch(() => {});
  await p.waitForTimeout(500);
  // redraw(): refresh() as the 15 s timer calls it; the element that had focus must be gone (a real redraw), focus on its twin
  // (a refresh that changes nothing writes nothing: forget what was written, so this one is drawn again)
  const redraw = async how => p.evaluate(async how => { window.__was = document.activeElement; const y = scrollY;
    delete written.main; delete written.nav;
    if (how === 'refresh') await refresh(); else render();
    return {gone: !window.__was.isConnected, moved: Math.abs(scrollY - y)}; }, how);
  const pause = p.locator('.card button[data-act="freeze"]').first(), pjob = await pause.evaluate(e => e.closest('.card').dataset.job);
  await pause.scrollIntoViewIfNeeded(); await pause.focus();
  let r = await redraw('refresh'), f = await focus(p);
  check(r.gone && f.act === 'freeze' && f.job === pjob, `a Pause button keeps focus through the 15 s redraw (${JSON.stringify({...f, ...r})})`);
  check(r.moved === 0, `and the page does not scroll to it (${r.moved} px)`);
  // S2: a refresh that changes nothing leaves the focused control as it is: no new element, no focus move to read out again
  const same = await p.evaluate(async () => { const a = document.activeElement, moves = []; const on = e => moves.push(e.target.tagName);
    document.addEventListener('focusin', on); await refresh(); await refresh(); document.removeEventListener('focusin', on);
    return {kept: document.activeElement === a && a.isConnected, moves}; });
  check(same.kept && same.moves.length === 0, `S2: two refreshes with nothing new keep the very same Pause button, no focus moves (${JSON.stringify(same)})`);
  // round-5 review 2 (MUST): the Devices panel (asking again, its list changed) and "What happened lately" keep themselves
  // current on the All view; their writes do not make the next refresh draw Watch again
  const listed = r => r.fulfill({json: {devices: [{name: 'Test laptop', kind: 'laptop', status: 'online'}], checked: new Date().toISOString()}});
  await p.route('**/api/devices*', listed);
  const dv = await p.evaluate(async () => { const a = document.activeElement, moves = [], before = $('#devbody').innerHTML; const on = e => moves.push(e.target.tagName);
    document.addEventListener('focusin', on); await devices.ask(true); const changed = $('#devbody').innerHTML !== before;
    lately.at = 0; await askLately(); await refresh(); await refresh(); document.removeEventListener('focusin', on);
    return {changed, kept: document.activeElement === a && a.isConnected, moves}; });
  await p.unroute('**/api/devices*'); await p.evaluate(() => devices.ask(true));
  check(dv.changed && dv.kept && dv.moves.length === 0, `All view: the Devices panel changing and "What happened lately" asked again leave the focused Pause as it is (${JSON.stringify(dv)})`);
  // a focused link in the Devices panel that goes (a list came): the panel's first control (Check again), never the body
  const help = p.locator('#devbody a[href]');
  if (await help.count()) {
    await help.focus(); await p.route('**/api/devices*', listed);
    await p.evaluate(() => devices.ask(true));
    const dl = await p.evaluate(() => { const a = document.activeElement; return {cls: a?.className, inDevices: !!a?.closest('#devices'), body: a === document.body}; });
    check(dl.inDevices && !dl.body, `the Devices panel's help link gone: focus stays in the Devices panel (${JSON.stringify(dl)})`);
    await p.unroute('**/api/devices*'); await p.evaluate(() => devices.ask(true));
  } else check(false, 'the Devices panel shows its help link (the fixtures list no devices)');
  const sum = p.locator(`.card[data-job="${pjob}"] summary`);
  await sum.focus(); r = await redraw('refresh'); f = await focus(p);
  check(r.gone && f.tag === 'SUMMARY' && f.job === pjob, `"Show log" keeps focus (${JSON.stringify(f)})`);
  // an open log: drawn again once (opening it touched the page), then left alone; it stays open, its text fetched anew
  await sum.focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  const lg = await p.evaluate(async () => { await refresh(); const a = document.activeElement; await refresh(); await refresh();
    return {kept: document.activeElement === a && a.isConnected, open: !!a.closest('details')?.open, tag: a.tagName}; });
  check(lg.kept && lg.open, `an open log stays open, and refreshes with nothing new leave its "Show log" as it is (${JSON.stringify(lg)})`);
  await sum.focus(); await p.keyboard.press('Enter');                  // closed again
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
  // its card has gone altogether: its group's link if the group is still there (round-5 review S3), else the page's heading
  r = await p.evaluate(j => { window.__was = document.activeElement; const g = S.jobs.find(x => x.job === j).persona;
    S.jobs = S.jobs.filter(x => x.job !== j); S.needs = S.needs.filter(n => n.id !== 'task-' + j); render(); const h = document.getElementById('h-' + g);
    return {gone: !window.__was.isConnected, group: h ? h.closest('a.ph')?.getAttribute('href') : null}; }, pjob);
  f = await focus(p);
  check(r.gone && !f.body && (r.group ? f.tag === 'A' && f.href === r.group : /^H[12]$/.test(f.tag)),
    `its card gone: focus goes to its group's link (${r.group}), or the page's heading if the group went; never the body (${JSON.stringify(f)})`);
  // focus outside the redrawn parts (the More button, the sections bar) is left alone
  await p.evaluate(() => refresh());
  const out = p.locator('#tabs a, #tabbar a, [data-more]').filter({visible: true}).first();
  if (await out.count()) { await out.focus(); const before = await out.evaluate(e => e.outerHTML.slice(0, 80)); await redraw('refresh');
    check(await p.evaluate(() => document.activeElement === window.__was), `focus outside #main stays put (${before})`); }

  // a focused heading whose section went ("One thing needs a look", its trouble now known): never a heading inside a
  // group's link (round-5 review 2)
  await p.evaluate(() => refresh());
  if (await p.locator('#trouble-h').count()) {
    await p.locator('#trouble-h').evaluate(e => { e.setAttribute('tabindex', '-1'); e.focus(); });
    await known(p, true); await p.evaluate(() => refresh());
    const th = await p.evaluate(() => { const a = document.activeElement; return {id: a?.id, tag: a?.tagName, inLink: !!a?.parentElement?.closest('a,button'), body: a === document.body, trouble: !!document.getElementById('trouble-h')}; });
    check(!th.trouble && !th.inLink && !th.body && /^H[123]$/.test(th.tag), `the trouble heading gone: focus goes to a heading that is not inside a link (${JSON.stringify(th)})`);
    await known(p, false);
  } else check(false, 'the All view shows "One thing needs a look" for the failed task');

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
  // M1: redraws with a control focused do not scroll the phone (scroll anchoring moved it 41 px a redraw)
  const m1 = await p.evaluate(async () => {
    const btn = $('.card button[data-act="freeze"]'); if (!btn) return null;
    btn.scrollIntoView({block: 'center'}); await new Promise(z => setTimeout(z, 100)); btn.focus({preventScroll: true});
    const y0 = scrollY;
    for (let i = 0; i < 3; i++) { delete written.main; render(); await new Promise(z => requestAnimationFrame(() => requestAnimationFrame(z))); }
    return {dy: scrollY - y0, y0, act: document.activeElement.dataset?.act || document.activeElement.tagName};
  });
  check(!!m1 && m1.y0 > 0 && m1.dy === 0 && m1.act === 'freeze', `phone: three redraws with Pause focused do not scroll the page (${JSON.stringify(m1)})`);
  // NICE 3: a Known on the phone's All view folds its group away (its card is gone): Escape on the toast's Undo goes to the
  // group's link, never a heading inside that link; and landing() never picks such a heading
  await p.locator(`.card[data-job="${JOB}"]`).waitFor({timeout: 6000}).catch(() => {});
  if (await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).count()) {
    await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).focus(); await p.keyboard.press('Enter');
    await p.waitForFunction(() => document.activeElement?.id === 'toastAct', null, {timeout: 6000}).catch(() => {});
    await p.waitForFunction(j => !document.querySelector(`button.knownbtn[data-known="${j}"]`), JOB, {timeout: 6000}).catch(() => {});   // Undo comes first now (S1), then the redraw folds it
    await p.keyboard.press('Escape'); await p.waitForTimeout(200);
    f = await focus(p);
    const inLink = await p.evaluate(() => !!document.activeElement?.closest('a.ph') && document.activeElement.matches('a.ph'));
    check(inLink && /\/hermes$/.test(f.href), `phone, All view: Escape after a Known whose card folded away goes to its group's link (${JSON.stringify(f)})`);
    await known(p, false); await p.evaluate(() => refresh());
  } else check(false, 'phone, All view: the failed task\'s card has Mark as known');
  const land = await p.evaluate(() => { const h = landing(); return {tag: h.tagName, id: h.id, inLink: !!h.parentElement?.closest('a,button')}; });
  check(!land.inLink, `phone, All view: landing() never picks a heading inside a link (${JSON.stringify(land)})`);

  // S4: a slow Mark as known on Hermes' page, and the reader moves on meanwhile: the view stays where they are; it does not
  // follow the card down (round-5 review S4)
  await p.setViewportSize({width: 412, height: 600}); await p.goto(BASE + 'hermes');
  await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).waitFor({timeout: 6000}).catch(() => {});
  await p.route('**/api/known', async r => { await new Promise(z => setTimeout(z, 1200)); await r.continue(); });
  await p.locator(`.card[data-job="${JOB}"] button.knownbtn`).focus(); await p.keyboard.press('Enter'); await p.waitForTimeout(150);
  const went = await p.evaluate(() => { const a = [...document.querySelectorAll('#nav a, #main a.ph')].find(e => e.getClientRects().length);
    scrollTo(0, 0); a.focus({preventScroll: true}); return {href: a.getAttribute('href'), tall: document.documentElement.scrollHeight > innerHeight + 40}; });
  await p.waitForFunction(() => /marked as known/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 6000}).catch(() => {});
  await p.waitForTimeout(900);
  const s4 = await p.evaluate(() => ({y: scrollY, href: document.activeElement?.getAttribute?.('href')}));
  check(went.tall && s4.y === 0 && s4.href === went.href, `phone, Hermes' page: a slow mark does not scroll to its card once the reader moved on (${JSON.stringify({...went, ...s4})})`);
  await p.unroute('**/api/known'); await known(p, false); await p.evaluate(() => refresh()); await p.waitForTimeout(300);
  // the same with focus left on the button (as a tap leaves it), then a scroll: the view stays where they scrolled to
  // (round-5 review 2)
  await p.route('**/api/known', async r => { await new Promise(z => setTimeout(z, 1200)); await r.continue(); });
  const answered = p.waitForResponse(r => /api\/known/.test(r.url()), {timeout: 8000}).catch(() => null);   // (an earlier toast may still say "marked")
  await p.locator(`.card[data-job="${JOB}"] button.knownbtn[data-on="1"]`).click(); await p.waitForTimeout(100);
  const sc = await p.evaluate(() => { const y0 = scrollY, room = document.documentElement.scrollHeight - innerHeight;
    const y1 = y0 > 200 ? 0 : Math.min(room, y0 + 300); scrollTo(0, y1); return {y0, y1: scrollY}; });
  await answered; await p.waitForTimeout(900);
  const s4b = await p.evaluate(() => ({y: scrollY, at: document.activeElement?.id || document.activeElement?.tagName, body: document.activeElement === document.body}));
  check(Math.abs(sc.y1 - sc.y0) >= 48 && s4b.y === sc.y1 && !s4b.body && s4b.at === 'toastAct', `phone, Hermes' page: tap Mark as known, scroll, and the slow answer leaves the view where it is (${JSON.stringify({...sc, ...s4b})})`);
  await p.unroute('**/api/known'); await known(p, false);

  // NICE 1: on a plugin page, landing() is a heading you can see, not the page title kept for screen readers (h2.sr, 1 px)
  await p.setViewportSize({width: 1440, height: 900}); await p.goto(BASE + 'memory'); await p.waitForTimeout(1200);
  const pl = await p.evaluate(() => { const h = landing(), r = h.getBoundingClientRect(); return {tag: h.tagName, id: h.id, sr: h.classList.contains('sr'), w: Math.round(r.width), h: Math.round(r.height)}; });
  check(!pl.sr && pl.id !== 'plugin-h' && pl.w > 1 && pl.h > 1, `the Memory page: landing() is a visible heading (${JSON.stringify(pl)})`);

  // NICE 4: Undo by keyboard on Today moves focus once, from the toast's Undo straight to the "Mark as known" that came back
  await p.goto(BASE); await settled(p); await p.waitForTimeout(400);
  const tb = p.locator(`#main .need:not(.leaving) button.knownbtn[data-known="${JOB}"]`);
  await tb.focus();
  await p.evaluate(() => { window.__moves = []; document.addEventListener('focusin', e => window.__moves.push(e.target.id || e.target.dataset?.known || e.target.tagName)); });
  // S1: Mark as known by keyboard moves focus once, to the toast's Undo (before 4.73.1's review: to Today's heading first,
  // when the redraw took the row away, then to Undo)
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.activeElement?.id === 'toastAct', null, {timeout: 6000}).catch(() => {});
  await p.waitForTimeout(800);                                         // the redraw that takes the row away
  let moves = await p.evaluate(() => window.__moves.splice(0));
  check(moves.length === 1 && moves[0] === 'toastAct' && !!(await jobNow(p)).known, `S1: Mark as known by keyboard moves focus once, to Undo (${JSON.stringify(moves)})`);
  await p.keyboard.press('Enter');
  await p.waitForFunction(j => document.activeElement?.dataset?.known === j, JOB, {timeout: 6000}).catch(() => {});
  await p.waitForTimeout(400);
  moves = await p.evaluate(() => window.__moves.splice(0));
  check(moves.length === 1 && moves[0] === JOB && !(await jobNow(p)).known, `Undo by keyboard: focus moves once, to the button that came back (${JSON.stringify(moves)})`);
  // S6: Undo refused on Today (no Unmark there): the toast keeps an Undo, focused and free, which works when tried again
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => document.activeElement?.id === 'toastAct', null, {timeout: 6000}).catch(() => {});
  await p.route('**/api/known', r => r.fulfill({status: 500, json: {ok: false, msg: 'Could not save that (test).'}}));   // pressed at once: the redraw may still be going
  await p.keyboard.press('Enter');
  await p.waitForFunction(() => /still marked as known/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
  await p.waitForTimeout(300);
  let f6 = await focus(p);
  check(/still marked as known/.test(await p.locator('#toastText').textContent()) && f6.id === 'toastAct' && !f6.busy && await p.locator('#toastAct').isVisible() && !!(await jobNow(p)).known,
    `S6: a refused Undo keeps an Undo in the toast, focused and free (${JSON.stringify(f6)}, "${await p.locator('#toastText').textContent()}")`);
  await p.unroute('**/api/known'); await p.keyboard.press('Enter');
  await p.waitForFunction(j => document.activeElement?.dataset?.known === j, JOB, {timeout: 6000}).catch(() => {});
  f6 = await focus(p);
  check(f6.known === JOB && !(await jobNow(p)).known, `S6: tried again, Undo works and focus goes to the button that came back (${JSON.stringify(f6)})`);
  // S2: a click that does not focus the button (Safari, Firefox on macOS): a refused Undo still keeps a working Undo
  await p.setViewportSize({width: 412, height: 900}); await p.goto(BASE); await settled(p); await p.waitForTimeout(400);
  await p.evaluate(j => { document.activeElement?.blur(); document.querySelector(`#main .need:not(.leaving) button.knownbtn[data-known="${j}"]`).click(); }, JOB);
  await p.waitForFunction(() => /is marked as known/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 6000}).catch(() => {});
  await p.waitForTimeout(800);
  await p.route('**/api/known', r => r.fulfill({status: 500, json: {ok: false, msg: 'Could not save that (test).'}}));
  await p.evaluate(() => { document.activeElement?.blur(); document.querySelector('#toastAct').click(); });
  await p.waitForFunction(() => /still marked as known/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 5000}).catch(() => {});
  await p.waitForTimeout(300);
  check(/still marked as known/.test(await p.locator('#toastText').textContent()) && await p.locator('#toastAct').isVisible() && !!(await jobNow(p)).known,
    `S2: phone, Today: a refused Undo clicked without focus keeps an Undo in the toast ("${await p.locator('#toastText').textContent()}")`);
  await p.unroute('**/api/known');
  await p.evaluate(() => { document.activeElement?.blur(); document.querySelector('#toastAct').click(); });
  await p.waitForFunction(() => /counts again/.test(document.getElementById('toastText')?.textContent || ''), null, {timeout: 6000}).catch(() => {});
  check(!(await jobNow(p)).known, `S2: tried again by a click without focus, Undo unmarks it ("${await p.locator('#toastText').textContent()}")`);

  // round-5 review 3 S1: a focused Today row that leaves on a redraw (its task marked known elsewhere) gives focus to Today's
  // heading, not the section's first control (the mode switch when the list empties), at 1440 and 412 px
  for (const [w, h] of [[1440, 900], [412, 915]]) {
    await p.setViewportSize({width: w, height: h}); await known(p, false); await p.goto(BASE); await settled(p); await p.waitForTimeout(400);
    const row = p.locator(`#main .need[data-key*="${JOB}"] a, #main .need[data-key*="${JOB}"] button`).first();
    if (!(await row.count())) { check(false, `S1 (${w} px): Today shows a row for ${JOB}`); continue; }
    await row.focus(); await known(p, true);
    await p.evaluate(async () => { await refresh(); }); await p.waitForTimeout(600);
    const f1 = await p.evaluate(() => { const a = document.activeElement;
      return {tag: a?.tagName, id: a?.id || '', label: a?.getAttribute?.('aria-label') || a?.textContent?.trim().slice(0, 40) || '', inLink: !!a?.parentElement?.closest('a,button')}; });
    check(f1.id === 'needs-h' && !f1.inLink, `S1 (${w} px): a Today row that leaves gives focus to Today's heading, not the first control (${JSON.stringify(f1)})`);
    await known(p, false);
  }
  // round-5 review 3 N2: a control that goes from a trouble block (a fix button that became "Restarting it now") gives focus
  // to that block's heading, not a control in another section
  const n2 = await p.evaluate(() => {
    const art = document.createElement('article'); art.className = 'tblock'; art.dataset.trouble = 'zz-test'; art.setAttribute('aria-labelledby', 't-zz-test');
    art.innerHTML = '<h3 id="t-zz-test">Test service is down</h3><button type="button">Restart Test service</button>';
    $('#main').prepend(art); art.querySelector('button').focus();
    const back = keepFocus(); art.innerHTML = '<h3 id="t-zz-test">Test service is down</h3><p>Restarting it now</p>'; back();
    const a = document.activeElement, r = {id: a?.id || '', tag: a?.tagName}; art.remove(); return r; });
  check(n2.id === 't-zz-test', `N2: a trouble block's fix button that goes gives focus to the block's heading (${JSON.stringify(n2)})`);
  // round-5 review 3 N1: trouble that ends while the server's first round is unfinished (watch_ready false) is said to be
  // over once that round ends, although nothing else changed and Watch draws nothing then
  await p.setViewportSize({width: 1440, height: 900}); await known(p, false);
  let ready = false;
  await p.route('**/api/state*', settle(async r => { const res = await r.fetch(); const j = await res.json(); if (!ready) j.watch_ready = false; await r.fulfill({json: j}); }));
  await p.goto(BASE + 'argus'); await p.waitForTimeout(1000);
  const out0 = await p.evaluate(() => !!$('#main .tblock') && $('#argus').classList.contains('sat-out'));
  await known(p, true); await p.evaluate(async () => { await refresh(); }); await p.waitForTimeout(400);
  const mid = await p.evaluate(() => ({block: !!$('#main .tblock'), out: $('#argus').classList.contains('sat-out')}));
  ready = true; await p.evaluate(async () => { await refresh(); }); await p.waitForTimeout(1200);
  const n1 = await p.evaluate(() => ({out: $('#argus').classList.contains('sat-out'), said: $('#satSay').textContent}));
  await p.unroute('**/api/state*'); await known(p, false);
  check(out0 && !mid.block && mid.out && !n1.out && /All is well again/.test(n1.said),
    `N1: the trouble ended during the first round; when the round ends the eye comes home and it is said (${JSON.stringify({out0, mid, n1})})`);

  // round-5 review 3 S3: on the phone's All view, the Devices panel (above the groups) growing keeps what the reader looks at
  // still: scroll anchoring is off only while #main is written, not all the time
  await p.emulateMedia({reducedMotion: 'reduce'}); await p.setViewportSize({width: 412, height: 915});
  const devs = n => r => r.fulfill({json: {devices: Array.from({length: n}, (_, i) => ({name: `Test device ${i + 1}`, kind: 'laptop', status: 'online'})), checked: new Date().toISOString()}});
  await p.route('**/api/devices*', devs(1)); await p.goto(BASE + 'argus'); await p.waitForTimeout(800);
  await p.evaluate(() => devices.ask(true)); await p.waitForTimeout(300);
  const lh = p.locator('#lately-h');
  if (await lh.count()) {
    const y0 = await lh.evaluate(e => { e.scrollIntoView({block: 'center'}); return new Promise(z => setTimeout(() => z(e.getBoundingClientRect().top), 200)); });
    const order = await p.evaluate(() => !!($('#devices') && $('#lately-h') && ($('#devices').compareDocumentPosition($('#lately-h')) & Node.DOCUMENT_POSITION_FOLLOWING)));
    await p.unroute('**/api/devices*'); await p.route('**/api/devices*', devs(6));
    await p.evaluate(() => devices.ask(true)); await p.waitForTimeout(400);
    const y1 = await lh.evaluate(e => e.getBoundingClientRect().top), grew = await p.locator('#devbody li, #devbody .dev, #devbody [data-device]').count();
    check(order && Math.abs(y1 - y0) <= 2, `S3: phone, All view: the Devices list growing above leaves "What happened lately" where it was (moved ${Math.round(y1 - y0)} px; devices drawn: ${grew})`);
  } else check(false, 'S3: phone, All view shows "What happened lately"');
  // round-5 review 5: the Devices list shrinking (6 to 1) while the reader is at the end of the page moves the view once, not
  // twice (the page coming back by itself near its end, then the panel's own step on top)
  await p.unroute('**/api/devices*'); await p.route('**/api/devices*', devs(6));
  await p.evaluate(() => devices.ask(true)); await p.waitForTimeout(300);
  const sh0 = await lh.evaluate(e => { scrollTo(0, document.documentElement.scrollHeight); return new Promise(z => setTimeout(() => z({top: e.getBoundingClientRect().top, panel: $('#devbody').getBoundingClientRect().top}), 200)); });
  await p.unroute('**/api/devices*'); await p.route('**/api/devices*', devs(1));
  await p.evaluate(() => devices.ask(true)); await p.waitForTimeout(400);
  const sh1 = await lh.evaluate(e => e.getBoundingClientRect().top);
  check(sh0.panel < 0 && Math.abs(sh1 - sh0.top) <= 2, `phone, All view: the Devices list shrinking above, at the end of the page, leaves "What happened lately" where it was (moved ${Math.round(sh1 - sh0.top)} px; panel top ${Math.round(sh0.panel)})`);
  await p.unroute('**/api/devices*'); await p.emulateMedia({reducedMotion: null});
  // round-5 review 6 MUST: at the end of the page on a desktop, the Devices list or "What happened lately" growing leaves a
  // focused control near the top of the screen where it is (the browser had anchored on the screen-reader regions after #main)
  await p.setViewportSize({width: 1440, height: 900});
  const evs = n => r => r.fulfill({json: {since: new Date(Date.now() - 864e5).toISOString(), events: Array.from({length: n}, (_, i) => ({at: new Date(Date.now() - (i + 1) * 6e5).toISOString(), level: 'good', title: `Test event ${i + 1}`}))}});
  for (const what of ['devices', 'lately']) {
    await p.route('**/api/devices*', devs(1)); await p.route('**/api/events*', evs(2));
    await p.goto(BASE + 'argus'); await p.waitForTimeout(800); await atRest(p, 'main');      // main arrives 6 px lower (argus.css enter)
    await p.evaluate(async () => { await devices.ask(true); lately.at = 0; await askLately(); });
    const e0 = await p.evaluate(async () => { scrollTo(0, document.documentElement.scrollHeight); await new Promise(z => setTimeout(z, 200));
      const c = [...document.querySelectorAll('#main summary, #main a, #main button')].find(e => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < 200 && r.height; });
      if (!c) return null; c.focus({preventScroll: true}); return {top: c.getBoundingClientRect().top, y: scrollY, max: document.documentElement.scrollHeight - innerHeight}; });
    await p.unroute('**/api/devices*'); await p.unroute('**/api/events*'); await p.route('**/api/devices*', devs(6)); await p.route('**/api/events*', evs(10));
    await p.evaluate(async w => { if (w === 'devices') await devices.ask(true); else { lately.at = 0; await askLately(); } }, what); await p.waitForTimeout(400); await atRest(p, '#main');
    const e1 = await p.evaluate(() => document.activeElement.getBoundingClientRect().top);
    check(!!e0 && Math.abs(e1 - e0.top) <= 2, `1440, end of the page: ${what === 'devices' ? 'the Devices list' : '"What happened lately"'} growing leaves the focused control where it was (moved ${e0 ? Math.round(e1 - e0.top) : '?'} px; ${JSON.stringify(e0)})`);
    await p.unroute('**/api/devices*'); await p.unroute('**/api/events*');
  }
  // round-5 review 4 M1: with reduced motion (every property gets a 1 ms transition, scene.css) the trouble block's eye, added
  // after the write, settles a frame or more later; redraws with a control focused must still not scroll the phone
  await p.emulateMedia({reducedMotion: 'reduce'}); await p.setViewportSize({width: 412, height: 915}); await known(p, false);
  await p.goto(BASE + 'argus'); await p.waitForTimeout(1000);
  const rm = await p.evaluate(async () => {
    const btn = $$('.card button[data-act="freeze"]').at(-1); if (!btn || !$('#main .tblock')) return {skipped: !btn ? 'no Pause' : 'no trouble block'};
    btn.scrollIntoView({block: 'center'}); await new Promise(z => setTimeout(z, 150)); btn.focus({preventScroll: true});
    const y0 = scrollY, ys = [];
    for (let i = 0; i < 4; i++) { delete written.main; render(); await new Promise(z => setTimeout(z, 250)); ys.push(scrollY - y0); }
    return {y0, ys, act: document.activeElement.dataset?.act || document.activeElement.tagName};
  });
  check(!rm.skipped && rm.y0 > 0 && rm.ys.every(d => Math.abs(d) <= 1) && rm.act === 'freeze', `phone, reduced motion: four redraws with Pause focused, the trouble block's eye settling late, do not scroll the page (${JSON.stringify(rm)})`);
  await p.emulateMedia({reducedMotion: null});

  check(opened.every(x => x.errors.length === 0), 'no page errors ' + opened.flatMap(x => x.errors).join(' | '));
  } finally {
    await known(opened[0], false).catch(() => {});
    units(u => { Object.keys(u).forEach(k => delete u[k]); Object.assign(u, JSON.parse(saved)); });
  }
});
