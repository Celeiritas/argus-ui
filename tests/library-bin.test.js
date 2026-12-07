// Mnemosyne's bin on the Library page (4.73.0, docs/mnemosyne-bin.md) against the real server: a sorter's CLI seeds one item
// (dropped, settled, proposed as an add), the owner uploads a file in chunks (and the same file again: "Already in the bin."),
// rejects the upload and undoes it with the Undo beside the bin's status line, sends a queue whose first file the server refuses (the next still
// goes), approves the seeded item from the keyboard, reviews and holds to publish, and the Library search with
// "All source types" then finds its words. Phone width: no sideways scroll, every bin button at least 44 px tall.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const fs = require('fs'), path = require('path'), os = require('os'), {execFileSync} = require('child_process');
const T = path.dirname(process.env.FIXTURES);
const DATA = path.join(T, 'home', '.local', 'share', 'argus-ui', 'plugins', 'memory');
const BIN = path.join(DATA, 'bin'), DB = path.join(DATA, 'library.sqlite');
const CLI = path.join(T, 'pkg', 'bundled', 'memory', 'bin_cli.py');
const NOTE = path.join(__dirname, 'fixtures', 'bin', 'note.md');
const WORDS = 'Quillwort meadows keep the morning frost longer than the open heath around them.';
const cli = (...args) => JSON.parse(execFileSync(process.env.PYTHON || 'python3', [CLI, '--bin', BIN, '--db', DB, ...args], {encoding: 'utf8'}));
async function hold(p, btn, ms) { await btn.focus(); await p.keyboard.down('Space'); await p.waitForTimeout(ms); await p.keyboard.up('Space'); }

// What a sorter does (docs/mnemosyne-bin.md): drop a file, let it settle, take it in, propose where it belongs.
function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-seed-')), file = path.join(dir, 'quillwort.md');
  fs.writeFileSync(file, `# Quillwort meadows\n\n${WORDS.repeat(4)}\n`);
  cli('drop', file, '--device', 'test pc', '--note', 'seeded by the test');
  const past = new Date(Date.now() - 120000);                    // settled: older than a minute
  for (const f of fs.readdirSync(path.join(BIN, 'drop'))) fs.utimesSync(path.join(BIN, 'drop', f), past, past);
  const [item] = cli('list', '--state', 'new').items;
  cli('propose', item.id, '--action', 'add', '--collection', 'bin-fixture', '--title', 'Quillwort meadows', '--kind', 'note',
      '--sorter', 'claude', '--reason', 'A field note about frost; a new short collection.');
  return item;
}

run(async b => {
  const seeded = seed();
  check(seeded.name === 'quillwort.md' && seeded.origin.device === 'test pc', 'the sorter CLI dropped and took in the seeded file');
  const p = await page(b, 375, 812);
  await p.goto(BASE + 'memory');
  const open = p.locator('#lib-bin');
  await open.waitFor();
  await p.locator('#lib-bin-say', {hasText: 'Bin: 1 to decide'}).waitFor({timeout: 5000});
  check(true, 'Library home says "Bin: 1 to decide" beside Open the bin');
  await open.click();
  const bin = p.locator('#bin');
  await bin.locator('.bin-item').first().waitFor();
  check(await p.evaluate(() => document.activeElement.id) === 'bin-heading', 'Open the bin moves focus to the bin\'s heading');
  const card = bin.locator('.bin-item', {hasText: 'quillwort.md'});
  check(/Sorted by Claude: A field note about frost/.test(await card.innerText()), 'the proposal shows who sorted it and why');
  check(/Sorter suggests: add to bin-fixture as a note: “Quillwort meadows”/.test(await card.innerText()), 'the proposal reads as a suggestion: collection, kind and title');
  check(/^To decide \(1\)$/.test((await bin.locator('h4').first().innerText()).trim()), 'it waits under "To decide (1)"');

  // upload: chunks through library/bin/upload, then the same bytes again
  const status = p.locator('#bin-status');
  await p.locator('#bin-files').setInputFiles(NOTE);
  await status.filter({hasText: 'Added note.md to the bin.'}).waitFor({timeout: 10000});
  check(true, 'an upload says "Added note.md to the bin."');
  await bin.locator('.bin-item', {hasText: 'note.md'}).filter({hasText: 'Not sorted yet'}).waitFor();
  check(true, 'the uploaded file waits for a sorter');
  await p.locator('#bin-files').setInputFiles(NOTE);
  await status.filter({hasText: 'Already in the bin.'}).waitFor({timeout: 10000});
  check(true, 'the same file again says "Already in the bin."');
  check(await bin.locator('.bin-item', {hasText: 'note.md'}).count() === 1, 'and is not kept twice');

  // Reject moves the card into the closed list: focus goes on (never to the page body). The status line says it once (the toast
  // is quiet), and an Undo beside it, which no timer takes away, puts it back (4.73.0 review B, C)
  await bin.locator('.bin-item', {hasText: 'note.md'}).locator('button', {hasText: 'Reject'}).click();
  await status.filter({hasText: 'Rejected note.md.'}).waitFor({timeout: 5000});
  await bin.locator('.bin-done .bin-item', {hasText: 'note.md'}).waitFor({state: 'attached', timeout: 5000});   // redrawn: focus moves right after
  check(await p.evaluate(() => document.activeElement.id === 'bin-heading' || !!document.activeElement.closest('.bin-item')), 'after Reject, focus is on the bin, not lost');
  check(await p.locator('#toast').getAttribute('aria-live') === 'off' && /Rejected note\.md\./.test(await p.locator('#toastText').textContent()), 'the toast shows it without saying it a second time');
  const undo = p.locator('#bin-undo');
  check(await undo.isVisible() && await undo.getAttribute('aria-describedby') === 'bin-status', 'an Undo waits beside "Rejected note.md."');
  await undo.click();
  await bin.locator('[data-group="new"] .bin-item', {hasText: 'note.md'}).waitFor({timeout: 5000});
  check(true, 'Undo puts it back under "Waiting for a sorter"');
  check(await undo.isHidden() && await p.evaluate(() => document.activeElement.textContent.trim() === 'note.md'), 'the Undo goes away with its sentence, and focus is on the item it put back');
  await p.waitForTimeout(500);
  check(await p.locator('#toastAct').isHidden(), "the toast's Undo went too: nothing undoes it twice");

  // round 3: a decision on its way keeps focus on its button (busy, not disabled); an Undo the server never answered stays with
  // its sentence and takes focus, so trying again is one key away
  await p.route(/library\/bin\/decide$/, async r => { await new Promise(go => setTimeout(go, 800)); await r.continue(); }, {times: 1});
  await bin.locator('.bin-item', {hasText: 'note.md'}).locator('button', {hasText: 'Reject'}).focus(); await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  check(await p.evaluate(() => document.activeElement.textContent.trim() === 'Reject' && document.activeElement.getAttribute('aria-disabled') === 'true'), 'while Reject is on its way, focus stays on it and it reads unavailable');
  await status.filter({hasText: 'Rejected note.md.'}).waitFor({timeout: 5000});
  await bin.locator('.bin-done .bin-item', {hasText: 'note.md'}).waitFor({state: 'attached', timeout: 5000});
  await p.route(/library\/bin\/decide$/, r => r.abort(), {times: 1});
  await undo.click();
  await status.filter({hasText: 'note.md is still rejected. Choose Undo to try again.'}).waitFor({timeout: 5000});
  check(await undo.isVisible() && await p.evaluate(() => document.activeElement.id) === 'bin-undo', 'an Undo the server never answered stays, says the decision stands, and has focus');
  await p.keyboard.press('Enter');
  await bin.locator('[data-group="new"] .bin-item', {hasText: 'note.md'}).waitFor({timeout: 5000});
  check(true, 'pressing it again puts the file back');

  // a queue: the server refuses an empty file for good, says so, and still sends the next file (no Send again)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin-queue-')), empty = path.join(dir, 'empty.md'), next = path.join(dir, 'next.md');
  fs.writeFileSync(empty, ''); fs.writeFileSync(next, '# Next in the queue\n');
  await p.locator('#bin-files').setInputFiles([empty, next]);
  await status.filter({hasText: 'Added next.md to the bin.'}).waitFor({timeout: 10000});
  check(/empty.md was not uploaded: that file is empty\.$/.test((await p.locator('#bin-fail').innerText()).trim()), 'a refused file is named with its reason, and the queue goes on');
  check(await p.locator('#bin-upload').textContent() === 'Upload files' && await p.locator('#bin-upload').getAttribute('aria-disabled') === null, 'once the queue is done, Upload files takes new files again');
  check(await p.locator('#bin-again').isHidden(), 'a final refusal offers no Send again');

  // approve from the keyboard: Tab from Upload files reaches the seeded item's Approve
  await p.locator('#bin-upload').focus(); await p.keyboard.press('Tab');
  check(await p.evaluate(() => document.activeElement.textContent.trim()) === 'Approve', 'Tab from Upload files reaches Approve');
  await p.keyboard.press('Enter');
  const review = p.locator('#bin-review');
  await review.filter({hasText: 'Publish approved (1)'}).waitFor({timeout: 5000});
  check(/Approved/.test(await bin.locator('.bin-item', {hasText: 'quillwort.md'}).innerText()), 'Enter approves it');
  check(await p.evaluate(() => document.activeElement.closest('.bin-item')?.textContent.includes('quillwort.md')), 'with nothing else to decide, focus goes to the approved item');

  await review.click();
  await p.locator('#bin-ready', {hasText: 'Ready to publish 1, searchable now.'}).waitFor({timeout: 10000});
  check(true, 'Publish approved reviews first: "Ready to publish 1, searchable now."');
  check(await p.locator('#bin-hold').getAttribute('aria-describedby') === 'bin-ready', 'Hold to publish is described by the review line');
  check((await p.locator('#bin-plan').innerText()).trim() === 'Quillwort meadows into bin-fixture', 'the review names what goes where');
  await hold(p, p.locator('#bin-hold'), 3400);
  await status.filter({hasText: 'Published 1.'}).waitFor({timeout: 10000});
  check(true, 'holding Hold to publish publishes it');
  check(await p.evaluate(() => document.activeElement.id) === 'bin-heading', 'after publishing, focus is on the bin\'s heading');
  // it moved into the closed "Rejected and published" list, where innerText reads nothing: read its text
  check(/Published\./.test(await bin.locator('.bin-item', {hasText: 'quillwort.md'}).textContent()), 'the item says Published');
  check(await review.isHidden(), 'nothing approved is left to publish');
  check(/^Rejected and published \(1\)$/.test((await bin.locator('.bin-done summary h4').innerText()).trim()), 'the closed list counts it, under a heading of its own');

  // "All means all" (4.73.0): with All source types, the default, search finds the published note
  check(await p.locator('#lib-kind').inputValue() === '', 'the source type filter starts at All source types');
  await p.locator('#lib-query').fill('quillwort meadows'); await p.locator('#lib-search button').click();
  await p.locator('.lib-excerpt', {hasText: 'Quillwort meadows'}).first().waitFor({timeout: 5000});
  check(true, 'the Library search finds the published note with All source types');

  // Open the bin on an open bin keeps the old cards and redraws them when the server answers: wait for that answer
  await Promise.all([p.waitForResponse(r => r.url().endsWith('/library/bin') && r.request().method() === 'GET'), open.click()]);
  await bin.locator('.bin-item').first().waitFor();
  check(await noOverflow(p), 'no sideways scroll at 375 px');
  // find and measure in one step in the page: a locator's evaluateAll finds first and measures in a second call, and a
  // redraw in between left it measuring removed cards (0 px; CI 2026-12-05, 2c6a5bd)
  const btns = await bin.evaluate(el => [...el.querySelectorAll('button')].map(b => ({t: b.textContent.trim(), r: b.getBoundingClientRect(), v: getComputedStyle(b).visibility}))
    .filter(b => b.r.width > 0 && b.r.height > 0 && b.v !== 'hidden').map(b => ({t: b.t, h: b.r.height})));
  const short = btns.filter(b => b.h < 44).map(b => `${b.t} (${b.h} px)`);
  check(btns.length >= 4 && !short.length, 'every bin button is at least 44 px tall' + (short.length ? ': ' + short.join(', ') : ''));
  const names = btns.map(b => b.t);
  check(names.every(n => /^[A-Z][a-z]+\b/.test(n)), 'bin buttons start with a verb: ' + names.join(', '));
  await shot(p, 'library-bin-phone');
  check(!p.errors.length, 'no page errors' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));
});
