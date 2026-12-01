// Mentor page: plain decks and lessons (learn first: orientation -> teach -> terms -> worked examples -> drills -> pre-reads
// -> explain cards), the hint ladder, stuck detection, the inbox, levels, Argus in the corner.
const {BASE, check, page: page0, noOverflow, shot, run} = require('./lib');
// 4.38: Mentor opens on Today (tests/mentor-today.test.js); the checks below start in the Study view, as the page remembers it
const page = async (b, ...a) => { const x = await page0(b, ...a); await x.addInitScript(() => { try { localStorage.setItem('mentor-view', 'practice'); } catch (e) {} }); return x; };
const fs = require('fs'), path = require('path');
const INBOX = path.join(process.env.FIXTURES || '.', '..', 'home', '.local', 'share', 'argus-ui', 'inbox');
const api = (p, what, body) => body ? p.request.post(BASE + 'api/mentor/' + what, {data: body}).then(r => r.json()) : p.request.get(BASE + 'api/mentor/' + what).then(r => r.json());
const LEARN = ['orientation', 'teach', 'level0', 'preread'];
// answer the next card of a lesson through the API (a Learn card is marked read; a practice card gets a blank answer, rated Easy so
// it graduates at once: a card on its 1 or 10 min learning steps (4.29) would come back in the middle of a later check), so the page moves on
async function skip(p, deck, kind, n) {
  for (let i = 0; i < n; i++) {
    const {card} = await api(p, 'next?deck=' + deck);
    if (!card || card.kind !== kind) return card;
    const r = await api(p, 'answer', {card: card.id, text: LEARN.includes(kind) ? 'read it, five words long' : '', confidence: 2, ms: 1000});
    await api(p, 'rate', {attempt: r.attempt, rating: LEARN.includes(kind) ? 0 : 4, grade_wrong: false});
  }
  return (await api(p, 'next?deck=' + deck)).card;
}
// read the Learn cards of one kind through the page's own buttons
const words = async (p, sel, text) => { await p.locator(sel).fill(text); };
run(async b => {
  const p = await page(b);
  // this walk-through follows the 4.32 order (reading cards before their questions) with no daily limit on new cards;
  // question first and the limit are checked in tests/mentor_today_test.py and tests/mentor-today.test.js
  // and with "How sure are you?" on every card of the lesson's track (4.38 asks it on every fifth card otherwise)
  check((await api(p, 'settings', {teach_first: true, new_per_day: {'*': 999}, ask_confidence: ['group:argus-ui']})).ok, 'the 4.32 order is one setting away');
  await p.goto(BASE + 'mentor'); await p.waitForTimeout(1000);
  check(await p.locator('body.side').count() === 1, 'Mentor is a side page (Argus in the corner)');
  check(await p.locator('#mdeck option[value="argus-code"]').count() === 1, 'the built-in lesson is in the topic picker');
  const bar = await p.locator('.mbar').evaluate(e => { const c = e.cloneNode(true); c.querySelectorAll('select').forEach(s => s.remove()); return c.textContent.replace(/\s+/g, ' ').trim(); });
  check(await p.locator('label[for="mdeck"]').textContent() === 'Topic' && (bar.match(/\bStudy\b/g) || []).length === 1,
    `the picker is called Topic: "Study" once in the bar, not "Study | Lessons | Study" (4.44.0; ${bar.slice(0, 60)})`);
  check(/to learn/.test(await p.locator('#mstats').textContent()), 'the stats line counts the Learn cards still to read');

  // the settings strip (4.29): bury siblings, on by default, saved on the server
  check(await p.locator('#mbury').isChecked(), 'Study settings: hiding siblings until tomorrow is on by default');
  await p.locator('.msettings summary').click(); await p.locator('#mbury').uncheck(); await p.waitForTimeout(400);
  check((await api(p, 'stats')).settings.bury === false, 'turning it off is saved');
  await p.locator('#mbury').check(); await p.waitForTimeout(400);
  check((await api(p, 'stats')).settings.bury === true, 'and on again');
  await p.locator('.msettings summary').click();

  // a plain deck still works as before
  await p.selectOption('#mdeck', 'psych-design'); await p.waitForTimeout(500);
  const q1 = await p.locator('#qprompt').textContent();
  await p.locator('#ans').fill('spread out over time, remembered better than cramming');
  await p.locator('#ans').focus(); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(600);
  const labels = await p.locator('.seg.rates label b').allTextContents();
  check(labels.join('|') === '1. Again|2. Hard|3. Good|4. Easy', "ratings read Again, Hard, Good, Easy (Anki's order)");
  check(await p.locator('input[name=rate]:checked').count() === 0 && !/Mentor suggests/.test(await p.locator('#rpanel').textContent()), '4.55: an explanation gets no suggested rating');
  check(/Compare with the reference/.test(await p.locator('#rhead').textContent()) && !/Correct|Partly right|Not quite/.test(await p.locator('#rpanel').textContent()), '4.55: an explanation is compared with the reference, never marked Correct');
  check(await p.locator('#rpanel .ideas.plain li').count() > 0 && await p.locator('#rpanel .ideas .hit, #rpanel .ideas .miss').count() === 0, 'its key ideas are listed to compare, nothing ticked or crossed');
  check(/I couldn't recall it/.test(await p.locator('.seg.rates label').nth(0).textContent()) && /Right on my own/.test(await p.locator('.seg.rates label').nth(2).textContent()), 'each rating says what it means');
  check(await p.locator('#gw').count() === 0 && await p.locator('details.report #unclear').count() === 1, 'no "grade was wrong" report when nothing was graded; "The question was unclear" is still offered (4.59)');
  check(/In 1 min/.test(await p.locator('.seg.rates label').nth(0).textContent()) && /In 6 min/.test(await p.locator('.seg.rates label').nth(1).textContent())
    && /In 10 min/.test(await p.locator('.seg.rates label').nth(2).textContent()) && /In \d+ days/.test(await p.locator('.seg.rates label').nth(3).textContent()),
    'a new card shows its learning steps on the buttons: 1 min, 6 min, 10 min, then days for Easy');
  await p.keyboard.press('1');
  check(await p.locator('#rateBtn').textContent() === 'Run again in 1 min', 'key 1 picks Again and the button says what happens (step 1: 1 min)');
  const before = await api(p, 'stats?deck=psych-design');
  await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  check(/1 min/.test(await p.locator('#toastText').textContent()) && await p.locator('#toastAct').textContent() === 'Undo', 'Again brings the card back in 1 minute; the toast offers Undo');

  // Ctrl+Z (4.29) takes the last rating back: the card comes back to answer again; a second press has nothing to undo.
  // The next card's answer box has focus but is empty, so this is not the box's own undo
  check(await p.evaluate(() => document.activeElement.id) === 'ans', "the next card's answer box has focus");
  await p.keyboard.press('Control+z'); await p.waitForTimeout(700);
  check(/Undone: Again/.test(await p.locator('#toastText').textContent()) && await p.locator('#qprompt').textContent() === q1, 'Ctrl+Z takes the rating back and the same card is asked again');
  const after = await api(p, 'stats?deck=psych-design');
  check(after.new === before.new && after.steps === 0, 'the card is new again, not on its learning steps');
  await p.keyboard.press('Control+z'); await p.waitForTimeout(500);
  check(/Nothing to undo/.test(await p.locator('#toastText').textContent()), 'a second Ctrl+Z says there is nothing to undo');
  await p.locator('#ans').pressSequentially('typed'); await p.locator('#ans').press('Control+a'); await p.locator('#ans').press('Delete');
  await p.locator('#ans').press('Control+z'); await p.waitForTimeout(300);
  check(await p.locator('#ans').inputValue() === 'typed', 'with no rating to take back, Ctrl+Z in an emptied box brings its text back');
  await p.locator('#ans').fill('typed'); await p.locator('#ans').press('Control+z');
  check(!/Undone/.test(await p.locator('#toastText').textContent()), "Ctrl+Z in a box with text in it is the box's own undo");
  await p.locator('#ans').fill('');

  // Space shows the answer (4.29), but never from inside a text box
  await p.locator('#ans').press(' ');
  check(await p.locator('#ans').inputValue() === ' ' && await p.locator('#rpanel').count() === 0, 'Space in the answer box types a space');
  await p.locator('#ans').fill(''); await p.keyboard.press('Escape');
  check(await p.evaluate(() => document.activeElement.id) === 'qprompt', 'Esc leaves the answer box for the question');
  await p.keyboard.press(' '); await p.waitForTimeout(500);
  check(/Hint 4 of 4/.test(await p.locator('#hints').textContent()) && await p.locator('#checkBtn').textContent() === 'Rate it', 'Space with nothing typed shows the answer');
  await p.keyboard.press(' '); await p.waitForTimeout(600);
  check(/The answer was shown/.test(await p.locator('#rhead').textContent()), 'Space on Rate it (a button) presses it');
  await p.keyboard.press('1'); await p.locator('#rateBtn').click(); await p.waitForTimeout(700);      /* 4.55: a shown answer suggests nothing; the learner picks */
  await p.locator('#ans').fill('cues you see instead of ones you remember'); await p.keyboard.press('Escape'); await p.keyboard.press(' '); await p.waitForTimeout(600);
  check(await p.locator('#rpanel .verdict').count() === 1 && /You wrote/.test(await p.locator('#rpanel').textContent()), 'Space with an answer typed checks it and shows the model answer');

  // a lesson starts with its orientation: one screen, and five typed words before the cards
  await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(/^Orientation/.test(await p.locator('.kind').textContent()) && (await p.locator('.termline').textContent()).split(', ').length === 8, 'a new lesson starts with its orientation and names the terms coming, as one plain line');
  check(!/Files:|\.py\b/.test(await p.locator('#qform').textContent()), 'the orientation names no files (the Lessons view keeps them)');
  check(await p.locator('#qform textarea').count() === 0 && await p.locator('#goBtn').textContent() === 'Start the lesson', 'no summary box to fill in before starting');
  await p.locator('#goBtn').click(); await p.waitForTimeout(700);

  // then teach cards: a question to try first (typed, not graded), then the term and a spot-it check; a wrong line still moves on, with the why
  check(/^Teach/.test(await p.locator('.kind').textContent()) && await p.locator('#guess').count() === 1 && await p.locator('.defs').count() === 0, 'a teach card asks its try-first question before explaining');
  await p.locator('#tryBtn').click(); await p.waitForTimeout(200);
  check(await p.locator('.needmsg[role=alert]').count() === 1 && await p.locator('#guess').count() === 1, 'an empty guess gets a message under the box, not a greyed-out button');
  await shot(p, 'mentor-try-first');
  await p.locator('#guess').fill('it unlocks the lock for you'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(400);
  check(/Your guess: it unlocks the lock for you/.test(await p.locator('.callout.tried').textContent()), 'the explanation shows under the question, next to the guess');
  check(/^Teach/.test(await p.locator('.kind').textContent()) && await p.locator('.lines .line').count() === 4, 'a teach card shows the term, its anchor and a snippet to spot it in');
  // type roles (4.26.1): what you do now reads as a task, not as fine print; every size on the card is on the scale
  const spotq = await p.locator('#spotq').evaluate(e => { const s = getComputedStyle(e); return [s.fontSize, s.fontWeight]; });
  check(spotq[0] === '16px' && spotq[1] === '600', `"Spot it" is a task: 16px, weight 600 (was 12px; is ${spotq.join(' ')})`);
  const sizes = await p.evaluate(() => { const w = document.createTreeWalker(document.querySelector('#mpanel'), NodeFilter.SHOW_TEXT), out = new Set();
    while (w.nextNode()) if (w.currentNode.textContent.trim()) { const s = getComputedStyle(w.currentNode.parentElement); out.add(s.fontSize + '/' + s.fontWeight); } return [...out]; });
  check(sizes.every(x => /^(12|14|16|18|24)px\/(400|600)$/.test(x)), 'every text on the card is on the type scale, weight 400 or 600: ' + sizes.join(' '));
  check((await p.locator('.lines .line').first().evaluate(e => getComputedStyle(e).fontWeight)) === '400', 'the code lines to pick from are not bold');
  await shot(p, 'mentor-teach');
  await p.locator('.lines .line').nth(2).click(); await p.locator('#goBtn').click(); await p.waitForTimeout(600);
  check(/line 2/.test(await p.locator('#rhead').textContent()) && /released on exit/.test(await p.locator('.coach').textContent()), 'the wrong line shows the right one and why');
  check(await p.locator('.verdict.bad').count() === 1 && await p.locator('.line.wrong').count() === 1 && await p.locator('.line.right').count() === 1, 'the picked line is marked wrong, the right one right');
  check(await p.locator('input[name=rate]').count() === 0, 'a Learn card has no rating');
  await p.locator('#rateBtn').click(); await p.waitForTimeout(600);
  check(/^Teach/.test(await p.locator('.kind').textContent()), 'the next teach card follows');
  await p.locator('#skipBtn').click(); await p.waitForTimeout(600);
  check(/Skipped/.test(await p.locator('#toastText').textContent()), '"I know this, test me" skips a teach card');
  const t2 = await skip(p, 'argus-code', 'teach', 8);
  check(t2 && t2.kind === 'term', 'the terms come once every teach card is read');
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);

  // the hint ladder on a term card: nudge -> expert's move -> near example -> answer; the reflection box is optional (4.55)
  check(await p.locator('#hintBtn').count() === 1, 'a practice card has a Hint button');
  await p.locator('#hintBtn').click(); await p.waitForTimeout(500);
  check(/Hint 1 of 4/.test(await p.locator('#hints').textContent()) && await p.locator('#hints textarea').count() === 0, 'the first rung is a nudge, with nothing to type (4.38)');
  await p.locator('#hintBtn').click(); await p.waitForTimeout(500);
  check(/expert's first move/.test(await p.locator('#hints').textContent()), 'rung 2, the expert\'s first move, comes straight after');
  check(await p.locator('#hints textarea').count() === 1, 'from the second hint on, it asks what the hint told you');
  check(/optional/.test(await p.locator('#hints label').last().textContent()), 'the reflection says it is optional');
  await p.locator('#hintBtn').click(); await p.waitForTimeout(500);
  check(await p.locator('#hints .hint').count() === 3 && /Hint 3 of 4/.test(await p.locator('#hints').textContent()), '4.55: an empty reflection never holds back the next hint');
  await p.locator('#ans').fill('context manager'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  check(await p.locator('.verdict.ok').count() === 1 && /Correct · context manager/.test(await p.locator('#rhead').textContent()) && /3 hints used/.test(await p.locator('#rpanel .deckname').first().textContent()), 'a right term is confirmed (Correct, in green, with a tick) and the hints used are shown');
  check(await p.locator('input[name=rate]:checked').first().inputValue() === '2', 'rung 3 caps the suggested rating at Hard');
  const rep = await p.locator('details.report summary').boundingBox();
  check(rep && rep.height >= 44, `a graded term card offers "Report a problem with this question" as a 44 px target (${rep && Math.round(rep.height)})`);
  check(await p.locator('.defs dt', {hasText: "Where it's used"}).count() === 1, 'the feedback shows where the term is used');
  await p.keyboard.press('4'); await p.locator('#rateBtn').click(); await p.waitForTimeout(500);       // Easy: graduates, off its learning steps
  const shownId = (await api(p, 'next?deck=argus-code')).card.id;      // the card the page shows next
  // "Show answer" on a blank card offers a hint first; the answer rung counts as a blank
  await p.locator('#checkBtn').click(); await p.waitForTimeout(300);
  check(await p.locator('#offer').count() === 1, 'a blank Show answer offers a hint first');
  await p.locator('#offerAns').click(); await p.waitForTimeout(500);
  check(/Hint 4 of 4/.test(await p.locator('#hints').textContent()) && await p.locator('#checkBtn').textContent() === 'Rate it', 'the answer rung shows the answer and leaves only rating');
  await p.locator('#checkBtn').click(); await p.waitForTimeout(600);
  check(/The answer was shown/.test(await p.locator('#rhead').textContent()) && await p.locator('input[name=rate]:checked').first().inputValue() === '1', 'an answer shown counts as a blank: Again suggested');
  check(/skipped the lesson card/.test(await p.locator('.coach.back').textContent()), 'failing a term whose teach card was skipped says so');
  await p.locator('#rateBtn').click(); await p.waitForTimeout(600);
  check(/^Teach/.test(await p.locator('.kind').textContent()) && /back to the lesson/.test(await p.locator('.deckname').first().textContent()), 'the skipped teach card comes back before anything else');
  check(await p.locator('#guess').count() === 0 && await p.locator('.defs').count() === 1, 'back to the lesson: no second guess, the explanation straight away');
  await skip(p, 'argus-code', 'teach', 1);
  // the term rated Again above is back in 1 min (its first learning step): answer it right now, Easy, so it graduates
  const AC = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'leafy-realm', 'decks', 'argus-code.json')));
  const tAgain = AC.tier_3_terminology_cards.find(t => 'argus-code:' + t.id === shownId);
  check(!!tAgain, 'the card shown with its answer was a term card: ' + shownId);
  const ta2 = await api(p, 'answer', {card: shownId, text: tAgain ? tAgain.term : '', confidence: 4, ms: 2000});
  await api(p, 'rate', {attempt: ta2.attempt, rating: 4, grade_wrong: false});

  // worked example (level 0) before the first drill: one annotation at a time, the why optional (4.55), then a self-explanation
  const l0 = await skip(p, 'argus-code', 'term', 8);
  check(l0 && l0.kind === 'level0', 'worked examples come once every term has been seen');
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(await p.locator('#annot .callout').count() === 1 && await p.locator('#worked .ln.hi').count() === 1, 'level 0 shows annotation 1 and highlights its line');
  await p.locator('#goBtn').click(); await p.waitForTimeout(300);
  check(await p.locator('.needmsg').count() === 0 && /Two requests can arrive at once/.test(await p.locator('#call0').textContent()), '4.55: Show the note works with the why left empty');
  await shot(p, 'mentor-level0');
  for (let k = 1; k < 6; k++) { await p.locator('#goBtn').click(); await p.waitForTimeout(150); await p.locator(`#why${k}`).fill('because of this reason'); await p.keyboard.press('Enter'); await p.waitForTimeout(150); }
  await p.locator('#goBtn').click(); await p.waitForTimeout(300);
  check(await p.locator('#annot .ask textarea').count() === 1, 'after the last annotation comes the self-explanation');
  await p.locator('#ans').fill('every path returns the same dict and a failed fetch keeps the old reading'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(700);
  check(/Compare with the key ideas/.test(await p.locator('#rhead').textContent()) && !/Correct|All 2 key ideas/.test(await p.locator('#rpanel').textContent()) && await p.locator('input[name=rate]').count() === 0, '4.55: the self-explanation is compared with its key ideas, not marked, with no rating');
  await p.locator('#rateBtn').click(); await p.waitForTimeout(500);

  // then drills: blanks typed straight into the code
  const drill = await skip(p, 'argus-code', 'level0', 8);
  check(drill && drill.kind === 'drill' && drill.level === 1, 'drills unlock once every worked example has been read');
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(await p.locator('pre.code input.blank').count() === 2, 'a level 1 drill has two blanks in the code');
  check((await p.locator('.crumb').textContent()).replace('Where in the code: ', '') === 'current()', 'the card says which function, not which folder or file');
  const where = p.locator('#mpanel details.where');
  check(await where.count() === 1 && !(await where.evaluate(d => d.open)) && /In your project/.test(await where.locator('summary').textContent()), '4.55: the whole path waits in a closed "In your project" drawer');
  check(JSON.stringify(await where.locator('ol.path li').allTextContents()) === JSON.stringify(['server', 'sky.py', 'current()']), 'the drawer lists folder, file and function in order');
  await shot(p, 'mentor-drill-ask');
  await p.locator('input.blank').nth(0).fill('_mem'); await p.keyboard.press('Enter');
  check(await p.evaluate(() => document.activeElement.dataset.n) === '2', 'Enter moves to the next blank');
  await p.keyboard.type('data'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  check(/2 of 2 blanks right/.test(await p.locator('#rhead').textContent()), 'both blanks graded right');
  check(/level 2/.test(await p.locator('.seg.rates label').last().textContent()), 'a fast, right answer offers level 2');
  await shot(p, 'mentor-drill');
  await p.keyboard.press('4'); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
  check(/Level 2 next time/.test(await p.locator('#toastText').textContent()), 'the toast says the drill moves up a level');

  // a second fast, right answer (level 2: the logic) takes it to level 3
  const r2 = await api(p, 'answer', {card: 'argus-code:drill_01', text: JSON.stringify(['with _lock', "_mem.get('at', 0) > time.time() - TTL"]), confidence: 4, ms: 1000});
  check(r2.level === 2 && r2.coverage === 1, 'level 2 blanks the logic, and quotes or spacing may differ');
  check((await api(p, 'rate', {attempt: r2.attempt, rating: 4, grade_wrong: false})).level === 3, 'a fast, right answer takes the drill to level 3');

  // stuck: wrong twice in a row sends the drill's worked example back before the next try
  const w1 = await api(p, 'answer', {card: 'argus-code:drill_02', text: JSON.stringify(['x', 'y']), confidence: 3, ms: 3000});
  await api(p, 'rate', {attempt: w1.attempt, rating: 1, grade_wrong: false});
  const w2 = await api(p, 'answer', {card: 'argus-code:drill_02', text: JSON.stringify(['x', 'y']), confidence: 3, ms: 3000});
  check(w2.stuck === 'repeat' && /Look at|returns|hands back/.test(w2.coach), "two wrong in a row: the coach line gives the expert's first move");
  await api(p, 'rate', {attempt: w2.attempt, rating: 1, grade_wrong: false});
  const back = (await api(p, 'next?deck=argus-code')).card;
  check(back && back.kind === 'level0' && back.id === 'argus-code:level0-drill_02' && back.refresh, 'the worked example comes back first');
  const rp = (await api(p, 'next?replay=' + encodeURIComponent('argus-code:drill_02'))).card;
  check(rp && rp.id === 'argus-code:drill_02' && rp.code && !('answer' in rp), "replaying a mistake asks the practice card again, without its answer");
  check((await api(p, 'next?replay=' + encodeURIComponent('argus-code:level0-drill_02'))).card === null, 'replay never serves a Learn card');
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(/back to the lesson/.test(await p.locator('.deckname').first().textContent()), 'the page says it is back to the lesson');
  await skip(p, 'argus-code', 'level0', 1);

  // lessons view: the breakdown, progress, the Learn cards to read again, and the inbox
  fs.mkdirSync(INBOX, {recursive: true});
  const mod = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'leafy-realm', 'decks', 'argus-code.json')));
  mod.metadata.module_name = 'inbox_test_module'; mod.metadata.project = 'test-project';
  fs.writeFileSync(path.join(INBOX, '20261020_120000_inbox_test.json'), JSON.stringify(mod));
  fs.writeFileSync(path.join(INBOX, '20261020_120100_broken.json'), '{"tier_1_faded_code_drills": [');
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  check(await p.locator('.module').count() === 2, 'a lesson copied into the inbox shows up without a restart');
  check(await p.locator('.course-list .module .mrow button[data-study]').count() === 2 && await p.locator('.modules .cont button[data-study]').count() === 1, 'each lesson is one row with one action, under one Continue');
  await p.locator('.module').first().locator('details', {hasText: 'Read the lesson again'}).locator('summary').click();
  check(await p.locator('.module').first().locator('[data-read]').count() === 18, 'every Learn card of a lesson can be read again');
  await p.locator('.module').first().locator('[data-read]').nth(1).click(); await p.waitForTimeout(600);
  check(/reading again/.test(await p.locator('.deckname').first().textContent()) && /line 2/.test(await p.locator('#spotq').textContent()), 'a teach card opens read-only with its answer');
  check(await p.locator('.callout.tried').count() === 1 && await p.locator('#guess').count() === 0, 'read-only, the try-first question is text with no guess step');
  await p.locator('#doneBtn').click(); await p.waitForTimeout(600);
  check(await p.locator('.ideas li.miss', {hasText: 'broken.json'}).count() === 1, 'a broken inbox file is listed with what is wrong');
  await p.locator('.module details summary').first().click();
  check(await p.locator('.module .defs dt', {hasText: 'The big picture'}).first().isVisible(), 'the breakdown opens');
  await shot(p, 'mentor-modules');
  // 4.57: Hermes downloads the lesson files; the picker gives a plain project its own group, names without the project
  check(/static\/icons\/hermes\.png$/.test(await p.locator('.mexport img').getAttribute('src')) && await p.locator('[data-export=all]').isVisible(), "Hermes's download sits in Lessons");
  check((await p.locator('.mexport button').evaluateAll(bs => bs.every(b => b.getBoundingClientRect().height >= 44))), 'the download buttons are 44 px high');
  check(await p.evaluate(() => { const x = document.querySelector('.mexport'), g = document.querySelector('.modules .group'); return !!(x && g && (x.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING)); }), "4.58: Hermes's row comes before the first lesson group");
  const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('[data-export=all]').click()]);
  const bundle = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check(/^mentor-all-lessons-\d{8}-\d{4}\.json$/.test(dl.suggestedFilename()) && bundle.format === 'mentor-export/1', 'the download is named by scope and time');
  check(bundle.files.some(f => f.file === '20261020_120000_inbox_test.json' && f.doc.metadata.module_name === 'inbox_test_module') && !JSON.stringify(bundle).includes(INBOX), 'it holds the inbox lesson as imported, by name only');
  check(await p.locator('#mdeck optgroup[label="test-project"]').count() === 1 && await p.locator('#mdeck option', {hasText: 'test-project:'}).count() === 0, 'a plain project gets its own group in the picker');
  check((await api(p, 'export')).ok !== false, 'the owner may export');
  await p.locator('.module', {hasText: 'inbox test module'}).locator('[data-study]').click(); await p.waitForTimeout(600);
  check(await p.locator('#mdeck').inputValue() === '20261020_120000_inbox_test' && /^Orientation/.test(await p.locator('.kind').textContent()), 'Start on a lesson row opens its orientation');

  // a pre-read before each explain card: the key ideas, then a near example to answer before the reveal
  for (const k of ['term', 'level0', 'drill']) await skip(p, 'argus-code', k, 8);
  await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(/^Before the bug hunt/.test(await p.locator('.kind').textContent()) && await p.locator('#guess').count() === 1 && await p.locator('.ideas.keys').count() === 0, 'a pre-read asks its try-first question first');
  check(await p.locator('#tryBtn').textContent() === 'Show the ideas', "a pre-read's button says the ideas come next");
  await p.locator('#guess').fill('the file is half there'); await p.locator('#tryBtn').click(); await p.waitForTimeout(400);
  check(await p.locator('.ideas.keys li').count() === 2, 'then lists the ideas the bug hunt rests on');
  await p.locator('#ans').fill('a half written file'); await p.keyboard.press('Enter'); await p.waitForTimeout(600);
  check(/truncated LOG/.test(await p.locator('.model').last().textContent()), 'the near example reveals its answer after a typed guess');
  await p.locator('#rateBtn').click(); await p.waitForTimeout(500);
  await skip(p, 'argus-code', 'preread', 8);
  // explain cards come after the pre-reads; fenced code in the prompt is shown as code
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  check(await p.locator('.kind').textContent() === 'Find the bug' && await p.locator('.prompt pre.code').count() === 1, 'a pre-mortem card shows its code');
  const fw = sel => p.locator(sel).first().evaluate(e => { const s = getComputedStyle(e); return s.fontSize + '/' + s.fontWeight; });
  const [q, fl, lg] = [await fw('#qprompt p'), await fw('.field label'), await fw('fieldset legend')];
  check(q === '16px/600' && fl === '14px/600' && lg === '14px/600', `the question is the strongest text; the field's name and "How sure are you?" are labels (${q}, ${fl}, ${lg})`);
  await p.evaluate(() => { localStorage.setItem('mentor-streak', '2'); });   // two right in a row already
  await p.locator('#ans').fill('A crash does not leave a truncated file.');
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(600);
  check(/Compare with the reference/.test(await p.locator('#rhead').textContent()) && !/Correct|key ideas$/.test(await p.locator('#rhead').textContent()), '4.55: a wrong explanation that shares the key words is not marked right');
  check(await p.locator('#fx > .p').count() === 0 && await p.locator('.mentor').getAttribute('data-streak') !== '3', 'no leaves and no streak for a compared answer: nothing was checked');
  await p.keyboard.press('4'); await p.keyboard.press('Enter'); await p.waitForTimeout(500);      /* Easy, as skip() rates: Again would make it the soonest due card and Practise ahead would bring it back before the drill */

  // level 3: write the whole body (auto-indent); Python reads it, never runs it
  await skip(p, 'argus-code', 'explain', 8);
  // an older lesson file without Learn fields still imports and gets derived Learn cards
  const old = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'themes', 'leafy-realm', 'decks', 'argus-code.json')));
  old.metadata.module_name = 'old_shape'; delete old.cta_summary.orientation; delete old.cta_summary.expert_move;
  for (const t of old.tier_3_terminology_cards) { delete t.spot_it; delete t.hints; delete t.expert_move; delete t.try_first; }
  for (const d of old.tier_1_faded_code_drills) { delete d.level_0_worked; delete d.hints; delete d.look_at; delete d.expert_move; }
  for (const c of old.tier_2_self_explanation_cards) { delete c.preread; delete c.hints; delete c.expert_move; }
  fs.writeFileSync(path.join(INBOX, '20261020_120200_old_shape.json'), JSON.stringify(old));
  const o1 = (await api(p, 'next?deck=20261020_120200_old_shape')).card;
  check(o1 && o1.kind === 'orientation' && /browser asks the Python server/.test(o1.prompt), 'an old lesson gets an orientation from its big picture');
  const h = await api(p, 'answer', {card: '20261020_120200_old_shape:drill_01', hint: 1});
  check(h.rung === 2 && /returns/.test(h.text) && h.next === 4, 'a card without authored hints skips to the expert\'s move, then the answer');
  await p.selectOption('#mdeck', ''); await p.selectOption('#mdeck', 'argus-code'); await p.waitForTimeout(600);
  await p.locator('#ahead').click(); await p.waitForTimeout(600);
  check(/level 3 of 3/.test(await p.locator('.kind').textContent()) && await p.locator('textarea.codein').count() === 1, 'Practice ahead brings back the drill at level 3: a body to write');
  await p.locator('textarea.codein').focus(); await p.keyboard.type('with _lock:'); await p.keyboard.press('Enter');
  check(await p.locator('textarea.codein').inputValue() === 'with _lock:\n    ', 'Enter after a colon indents the next line');
  await p.locator('textarea.codein').fill(mod.tier_1_faded_code_drills[0].answers.level_3[0]);
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(600);
  check(/Same structure/.test(await p.locator('#rhead').textContent()) && await p.locator('.pair pre.code').count() === 2, 'a body typed from memory matches, shown next to the model');
  await shot(p, 'mentor-level3');
  const s2 = await api(p, 'answer', {card: 'argus-code:drill_01', text: 'with _lock\n    return', confidence: 3, ms: 9000});
  check(/line \d+/.test(s2.problem || ''), "Python's syntax error is reported with its line");
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));

  const ph = await page(b, 375, 760); await ph.goto(BASE + 'mentor'); await ph.waitForTimeout(800);
  await ph.selectOption('#mdeck', 'argus-code'); await ph.waitForTimeout(600);
  check(await noOverflow(ph), 'phone: no sideways scrolling on a code card');
  // the view buttons sit on the sky: the others keep a visible outline (--edge, 3:1), the chosen one has a teal fill, a brighter edge and a bar (4.70.0)
  const vb = await ph.evaluate(() => [...document.querySelectorAll('.views button')].map(e => { const s = getComputedStyle(e); return {on: e.getAttribute('aria-pressed') === 'true', edge: s.borderTopColor, bar: s.boxShadow, fill: s.backgroundColor}; }));
  check(vb.filter(v => !v.on).every(v => v.edge === 'rgb(106, 142, 164)' && v.bar === 'none') && vb.filter(v => v.on).length === 1 && vb.filter(v => v.on).every(v => v.edge !== 'rgb(106, 142, 164)' && v.bar !== 'none' && v.fill === 'rgb(35, 90, 88)'),
    'phone: the view buttons have outlines you can see, and the chosen one stands out ' + JSON.stringify(vb));
  await shot(ph, 'mentor-phone');
  await ph.locator('[data-view=modules]').click(); await ph.waitForTimeout(600);
  check(await noOverflow(ph), 'phone: no sideways scrolling on lessons');
  await ph.locator('.module').first().locator('details', {hasText: 'Read the lesson again'}).locator('summary').click();
  await ph.locator('.module').first().locator('[data-read*="level0"]').first().click(); await ph.waitForTimeout(600);
  check(await ph.locator('#annot .callout').count() >= 1 && await noOverflow(ph), 'phone: a worked example with its callouts fits without sideways scrolling');
  await shot(ph, 'mentor-phone-level0');

  // placeholders: a lesson says {{SERVER}}; Mentor fills it from ~/.config/leafy/realm.json, else the public default
  const REALM = path.join(process.env.FIXTURES || '.', '..', 'home', '.config', 'leafy', 'realm.json');
  fs.writeFileSync(path.join(INBOX, '20261020_120300_realm.json'), JSON.stringify({metadata: {module_name: 'realm_test'},
    tier_3_terminology_cards: [{term: '{{SERVER}}', concise_definition: 'The always-on machine; its files are under {{HOME_SERVER}}.',
      cloze_prompt: 'You reach it with `ssh {{SSH}}`; its name is {{BLANK}}.', project_anchor: '{{REPO_URL}} is cloned on it.'}]}));
  const DECK = '20261020_120300_realm';
  const d1 = (await api(p, 'next?deck=' + DECK)).card;
  check(d1 && d1.kind === 'teach' && d1.prompt === 'homeserver' && /under ~\./.test(d1.definition), 'without realm.json a placeholder shows its public default');
  check(d1.try === '', 'a teach card without try_first has no question to try first (the page shows it straight away)');
  fs.mkdirSync(path.dirname(REALM), {recursive: true});
  fs.writeFileSync(REALM, JSON.stringify({SERVER: 'TestHost', ssh: 'thost', REPO_URL: 'https://example.com/elaia'}));
  const d2 = (await api(p, 'next?deck=' + DECK)).card;
  check(d2.prompt === 'TestHost' && d2.anchor === 'https://example.com/elaia is cloned on it.', 'with realm.json the same card shows its values, with no restart');
  await skip(p, DECK, 'teach', 1);
  const rt = (await api(p, 'next?deck=' + DECK)).card;
  check(rt.kind === 'term' && /ssh thost/.test(rt.prompt) && !/\{\{(SSH|SERVER)\}\}/.test(rt.prompt), 'every field is filled, a lowercase key too');
  const ra = await api(p, 'answer', {card: rt.id, text: 'testhost', confidence: 3, ms: 2000});
  check(ra.coverage === 1 && ra.reference === 'TestHost', 'grading compares against the filled-in text');
  await p.selectOption('#mdeck', ''); await p.waitForTimeout(300);
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(600);
  check(await p.locator('.module', {hasText: 'realm test'}).locator('[data-read]', {hasText: 'TestHost'}).count() === 1, 'the Lessons view shows the filled-in name too');
  fs.unlinkSync(REALM);

  // submenus (4.22.0): a lesson whose project reads "MENU › Sub" sits in its own group, with Study all choices for
  // the submenu and for the whole menu; a group choice studies every lesson in it, and its stats count them together
  const sub = JSON.parse(JSON.stringify(mod));
  sub.metadata.module_name = 'submenu lesson'; sub.metadata.project = 'GAME_RESEARCH › Topics';
  fs.writeFileSync(path.join(INBOX, '20261020_120400_submenu.json'), JSON.stringify(sub));
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  check(await p.locator('#mdeck optgroup[label="GAME_RESEARCH › Topics"] option[value="20261020_120400_submenu"]').count() === 1, 'a "MENU › Sub" lesson sits in its submenu');
  check(await p.locator('#mdeck option[value="group:GAME_RESEARCH"]').count() === 1 && await p.locator('#mdeck option[value="group:GAME_RESEARCH › Topics"]').count() === 1, 'the menu and the submenu each offer Study all');
  check(await p.locator('#mdeck optgroup[label="Lessons"] option[value="20261020_120400_submenu"]').count() === 0, 'a submenu lesson is not repeated under Lessons');
  const g = (await api(p, 'next?deck=' + encodeURIComponent('group:GAME_RESEARCH'))).card;
  check(g && g.id.startsWith('20261020_120400_submenu:'), 'Study all of a menu serves a card from a lesson under it');
  const gs = await api(p, 'stats?deck=' + encodeURIComponent('group:GAME_RESEARCH › Topics'));
  const one = await api(p, 'stats?deck=20261020_120400_submenu');
  check(gs.cards === one.cards && gs.cards > 0, 'a group\'s stats count the cards of its lessons');
  const none = await api(p, 'stats?deck=' + encodeURIComponent('group:NO_SUCH_MENU'));
  check(none.cards === 0, 'an unknown group has no cards (and no error)');

  // courses (4.26.0): a course file in the inbox shows as one group in Lessons, its lessons in order; check items never served
  fs.copyFileSync(path.join(__dirname, 'deck-fixtures', 'good-course.json'), path.join(INBOX, 'demo-server.json'));
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  const cg = p.locator('section.group', {has: p.locator('h2', {hasText: 'Rebuild a small web server'})});
  check(await cg.locator('.module h4').allTextContents().then(t => t.join('|')) === 'The words for a request|Why a cross-site POST is refused|When to fetch again', 'a course shows as one group in Lessons, its lessons in course order');
  const cs = await api(p, 'stats');
  check(cs.courses && cs.courses[0].id === 'demo-server' && cs.courses.at(-1).id === 'loose', 'stats lists the course first and Loose lessons last');
  await cg.locator('button[data-study^="group:"]').click(); await p.waitForTimeout(600);
  const cc = (await api(p, 'next?deck=' + encodeURIComponent('group:Rebuild a small web server'))).card;
  check(cc && cc.id.startsWith('demo-server--'), 'Study all on a course serves a card from its lessons');
  check(p.errors.length === 0, 'courses: no page errors ' + p.errors.join(' | '));

  // 4.32: predict, trace, parsons and write cards, each through the page by keyboard; a lesson that waits for another;
  // the module check once both lessons are mastered; the course map's locks and progress; 375 px
  fs.copyFileSync(path.join(__dirname, 'deck-fixtures', 'good-roles.json'), path.join(INBOX, 'loops.json'));
  await api(p, 'settings', {bury: false});            // every card of a note in one sitting (turned back on at the end)
  const lk = await api(p, 'next?deck=loops--write');
  check(!lk.card && /Read a loop/.test(lk.locked || ''), 'a lesson that requires another serves nothing and names the lesson it waits for');
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  const rg = p.locator('section.group', {has: p.locator('h2', {hasText: 'Read and write a loop'})});
  check(await rg.locator('.cmod h3', {hasText: 'Loops over a list'}).count() === 1, 'the course map shows the module above its lessons');
  check(/0 of 2 lessons practised/.test(await rg.locator('.cmod .cmhead .meta').textContent()) && /Module check \(4 questions\) once every lesson is practised/.test(await rg.locator('.cmod .cmhead .meta').textContent()),
    'the module says how many lessons are mastered and when its check comes');
  check(/^5 cards · 1 lesson cards? to read/.test(await rg.locator('.module:not(.locked)').locator('.mname .meta').textContent()), 'an open lesson row still counts its cards (4 practice, 1 to read)');
  const locked = rg.locator('.module.locked', {hasText: 'Write a loop'});
  check(await locked.locator('.locktag', {hasText: 'Locked'}).count() === 1 && await locked.locator('[data-study]').count() === 0, 'a locked lesson says Locked in words and has no study button');
  check(/Opens at 80% right in: Read a loop/.test(await locked.locator('.meta').textContent()), 'the locked lesson says what opens it');
  await p.selectOption('#mdeck', 'loops--write'); await p.waitForTimeout(600);
  check(/isn't open yet/.test(await p.locator('#mpanel').textContent()) && /Read a loop/.test(await p.locator('#mpanel .lockline').textContent()), 'choosing a locked lesson in Study says why, instead of "nothing due"');
  await p.selectOption('#mdeck', 'loops--read'); await p.waitForTimeout(600);
  await p.locator('#goBtn').click(); await p.waitForTimeout(500);                       // the orientation
  const rateGood = async () => { await p.keyboard.press('3'); await p.keyboard.press('Enter'); await p.waitForTimeout(500); };
  // predict: the code with line numbers, a box for the output, Ctrl+Enter checks; key ideas against the model answer
  check(/Predict the output/.test(await p.locator('#qform .deckname').textContent()) && await p.locator('#qform .lines.static li').count() === 4, 'a predict card shows its code with numbered lines');
  check(await p.evaluate(() => document.activeElement.id) === 'ans', 'the answer box has focus');
  await shot(p, 'mentor-predict');
  await p.keyboard.type('6'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  check(/1 of 1 key idea/.test(await p.locator('#rhead').textContent()) && /What it prints/.test(await p.locator('#rpanel').textContent()), 'predict: graded by key ideas, the output shown');
  await rateGood();
  await p.keyboard.type('1\n2\n4'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  check(/0 of 1 key idea/.test(await p.locator('#rhead').textContent()) && await p.locator('#rpanel .verdict.bad').count() === 1, 'predict: a wrong output is Not quite (compared exactly)');
  await rateGood();
  // trace: one box per step; Enter moves to the next step
  check(/Trace the values/.test(await p.locator('#qform .deckname').textContent()) && await p.locator('#qform .tsteps input').count() === 3, 'a trace card has one box per step');
  check(/Step 2: after line 3/.test(await p.locator('#qform .tsteps').textContent()), 'each step names its line');
  await p.keyboard.type('total = 0'); await p.keyboard.press('Enter'); await p.keyboard.type('2'); await p.keyboard.press('Enter');
  check(await p.evaluate(() => document.activeElement.id) === 'tr2', 'Enter moves to the next step');
  await p.keyboard.type('total = 5'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  await shot(p, 'mentor-trace-result');
  check(/2 of 3 values right/.test(await p.locator('#rhead').textContent()) && /the value is total = 6/.test(await p.locator('#rpanel .ideas').textContent()), 'trace: each step graded on its own, the right value shown');
  await rateGood();
  await p.keyboard.type('3'); await p.keyboard.press('Enter'); await p.keyboard.type('6'); await p.keyboard.press('Enter'); await p.keyboard.type('x = 5');
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500); await rateGood();
  // the predict card answered wrong but rated Good (the learner's call) counts as right for mastery: 4 of 4
  check(/All caught up/.test(await p.locator('#mpanel').textContent()), 'the read lesson has nothing left today (its check waits for the whole module)');
  const opened = await api(p, 'next?deck=loops--write');
  check(opened.card && opened.card.kind === 'orientation', 'once Read a loop reaches 80% right, Write a loop opens');
  // parsons: the lines come mixed; Up/Down buttons and Alt+arrows move them, focus stays with the moved line
  await p.selectOption('#mdeck', 'loops--write'); await p.waitForTimeout(600);
  await p.locator('#goBtn').click(); await p.waitForTimeout(500);
  const want = JSON.parse(fs.readFileSync(path.join(__dirname, 'deck-fixtures', 'good-roles.json'))).modules[0].lessons[1].code_cards[0].lines;
  const lines = async () => (await p.locator('#plist li code').allTextContents()).map(t => t === ' ' ? '' : t);
  check(/Put the lines in order/.test(await p.locator('#qform .deckname').textContent()) && JSON.stringify(await lines()) !== JSON.stringify(want), 'a Parsons card shows the lines mixed');
  check(await p.evaluate(() => document.activeElement.classList.contains('pdown')), 'focus starts on the first line\'s Down button');
  const hits = await p.locator('#plist button').evaluateAll(bs => bs.every(b => b.getBoundingClientRect().height >= 44 && b.getBoundingClientRect().width >= 44));
  check(hits, 'every Up and Down button is at least 44 px');
  await shot(p, 'mentor-parsons');
  const first = (await lines())[0];
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);                 // Down on the first line, by keyboard
  check((await lines())[1] === first && await p.evaluate(() => document.activeElement.closest('li') && document.activeElement.closest('li').querySelector('code').textContent) === first,
    'Enter on Down moves the line down and focus stays with it');
  check(/Line moved to place 2 of 5/.test(await p.locator('#plive').textContent()), 'a live line says where the line went');
  await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Enter'); await p.waitForTimeout(100);  // its Up button: back to place 1
  check((await lines())[0] === first, 'Up moves it back');
  await p.keyboard.press('Enter'); await p.waitForTimeout(100);
  check(/already first/.test(await p.locator('#plive').textContent()), 'Up on the first line says it is already first (no greyed-out button)');
  // sort it with Alt+ArrowUp only: for each place, take the line that belongs there up to it
  for (let i = 0; i < want.length; i++) {
    const now = await lines(), at = now.indexOf(want[i], i);
    if (at === i) continue;
    await p.locator('#plist li').nth(at).locator('.pup').focus();
    for (let k = at; k > i; k--) await p.keyboard.press('Alt+ArrowUp');
  }
  check(JSON.stringify(await lines()) === JSON.stringify(want), 'Alt+ArrowUp on a line\'s button sorts the lines by keyboard alone');
  // phone: the same card at 375 px fits without sideways scrolling, buttons still 44 px
  const ph2 = await page(b, 375, 760); await ph2.goto(BASE + 'mentor'); await ph2.waitForTimeout(800);
  await ph2.selectOption('#mdeck', 'loops--write'); await ph2.waitForTimeout(700);
  check(await ph2.locator('#plist li').count() === 5 && await noOverflow(ph2), 'phone: a Parsons card fits 375 px without sideways scrolling');
  check(await ph2.locator('#plist button').evaluateAll(bs => bs.every(b => b.getBoundingClientRect().height >= 44)), 'phone: Up and Down stay 44 px');
  await shot(ph2, 'mentor-phone-parsons');
  await ph2.locator('[data-view=modules]').click(); await ph2.waitForTimeout(700);
  check(await noOverflow(ph2), 'phone: the course map with a module and its lessons fits 375 px');
  await ph2.close();
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  check(/5 of 5 lines in place/.test(await p.locator('#rhead').textContent()) && await p.locator('#rpanel .verdict.ok').count() === 1, 'parsons: exact order is Correct');
  await rateGood();
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);       // the second Parsons card, checked as shown
  check(/of 6 lines in place/.test(await p.locator('#rhead').textContent()) && await p.locator('#rpanel .ideas .miss').count() >= 1, 'parsons: partial credit, one row per place');
  await rateGood();
  // write: a starter line, Enter keeps the indent; key ideas; Python's syntax error shown, never run
  check(/Write the code/.test(await p.locator('#qform .deckname').textContent()) && (await p.locator('#ans').inputValue()).startsWith('def double_all(items):'), 'a write card starts from its starter line');
  check(await p.locator('#checkBtn').textContent() === 'Show answer', 'the starter alone is not an answer');
  await p.keyboard.type('out = []'); await p.keyboard.press('Enter'); await p.keyboard.type('for x in items:'); await p.keyboard.press('Enter');
  check((await p.locator('#ans').inputValue()).endsWith('for x in items:\n        '), 'Enter after a colon indents one more level');
  await p.keyboard.type('out.append(x * 2)'); await p.keyboard.press('Enter');
  await p.locator('#ans').press('Backspace'); for (let i = 0; i < 3; i++) await p.keyboard.press('Backspace');
  await p.keyboard.type('return out'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  await shot(p, 'mentor-write-result');
  check(/Compare with the reference/.test(await p.locator('#rhead').textContent()) && /Reference/.test(await p.locator('#rpanel').textContent()) && /Yours/.test(await p.locator('#rpanel').textContent()), '4.55: written code is compared side by side, not scored');
  await rateGood();
  await p.locator('#ans').fill('def count_even(nums)\n    return len([x for x in nums if x % 2 == 0])'); await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  check(/Python says/.test(await p.locator('#rpanel').textContent()) && /line 1/.test(await p.locator('#rpanel').textContent()), "write: Python's own syntax error is shown");
  await rateGood();
  // the module check: both lessons mastered, so the check items come, labelled, without schedule times
  const cs2 = await api(p, 'stats');
  check(cs2.checks === 4, 'the counts line knows 4 module check questions are ready: ' + cs2.checks);
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  await rg.locator('button[data-study^="group:"]').click(); await p.waitForTimeout(600);     // Study all of the course
  check(/module check/i.test(await p.locator('#qform .deckname').textContent()), 'a check item is served labelled as the module check');
  const ck = await p.locator('#qform .deckname').textContent();
  if (/Predict/.test(ck)) await p.keyboard.type('2'); else if (/Write/.test(ck)) await p.keyboard.type('return None'); else if (/Trace/.test(ck)) { await p.keyboard.type('10'); await p.keyboard.press('Enter'); await p.keyboard.type('3'); await p.keyboard.press('Enter'); await p.keyboard.type('4'); }
  await p.keyboard.press('Control+Enter'); await p.waitForTimeout(500);
  check(await p.locator('#rpanel .checkline').count() === 1 && await p.locator('#rpanel .rates .when').count() === 0, 'a check item counts toward the check and shows no review times');
  await rateGood();
  check(/Saved for the module check/.test(await p.locator('#toastText').textContent()), 'the toast says it was saved for the check');
  await p.locator('[data-view=modules]').click(); await p.waitForTimeout(700);
  await shot(p, 'mentor-course-map');
  const meta = await rg.locator('.cmod .cmhead .meta').textContent();
  check(/2 of 2 lessons practised/.test(meta) && /Module check ready: 3 questions to answer/.test(meta), 'the course map shows the module mastered and its check in progress: ' + meta);
  check(await rg.locator('.module.locked').count() === 0 && /Good or Easy · practised/.test(await rg.locator('.module', {hasText: 'Read a loop'}).locator('.mprog').textContent()), 'no lesson is locked now, and a mastered one says so');
  await api(p, 'settings', {bury: true});
  check(p.errors.length === 0, 'card roles: no page errors ' + p.errors.join(' | '));
});
