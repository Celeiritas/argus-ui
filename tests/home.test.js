// Today (docs/home.md): what needs *you*, and what LeafyGrove opens on. One line with the state in words, the rows that need you
// (the failed thing first, verb-first buttons), then one line per section with news (status v2). No tiles and no Open row at
// any width since 4.54.0: links and media are in More. A met need fades out. /home still works. Keyboard, focus across redraws, phone.
const {BASE, check, page, noOverflow, shot, run, needRow} = require('./lib');
const fs = require('fs'), path = require('path');
const AL = path.join(path.dirname(process.env.FIXTURES), 'home/.local/state/argus-ui/alerts');
run(async b => {
  const p = await page(b);
  await p.goto(BASE); await p.waitForTimeout(800);
  const pill = p.locator('#realms a.realm').first();
  check(await pill.textContent() === 'Today' && await pill.getAttribute('aria-current') === 'page', 'LeafyGrove opens on Today, the first place in the bar');
  check(await p.locator('.card').count() === 0 && await p.locator('.home').count() === 1, 'the bare address is Today, not Watch');
  check(await p.locator('.title h1').textContent() === 'LeafyGrove' && await p.title() === 'Today · LeafyGrove', 'the page is called LeafyGrove');
  check(/^Good (morning|afternoon|evening|night) · (Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)/.test(await p.locator('#sub').textContent()), 'under the name: a greeting by the time of day, and the date');
  await p.locator('#sub', {hasText: 'Light rain'}).waitFor({timeout: 3000}).catch(() => {});
  check(/· Light rain · 48°F$/.test(await p.locator('#sub').textContent()), 'and the weather, even when it arrives after the page is drawn');
  check(await p.locator('body.side').count() === 1, 'it is a side page (Argus in the corner)');
  const man = await (await p.request.get(BASE + 'manifest.webmanifest')).json();
  check(man.name === 'LeafyGrove' && man.short_name === 'LeafyGrove' && man.display === 'standalone' && man.start_url === './' && man.scope === './', 'installed from the browser, the app is called LeafyGrove and opens on Today');

  const need = t => p.locator('.need', {hasText: t});
  await need('deploy waiting').waitFor({timeout: 5000});
  const n = await p.locator('.needlist .need').count();
  check((await p.locator('#needs-h').textContent()).trim() === `${n} things need you`, `one line says the state in words ("${(await p.locator('#needs-h').textContent()).trim()}")`);
  const task = p.locator('.need[data-key^="task-"]');           // one row per broken thing (4.40.0): what, since, what Argus did, what you can do
  const t1 = (await p.locator('.need').first().textContent()).replace(/\s+/g, ' ');
  check(/rename failed/.test(t1) && await p.locator('.need').first().locator('a.go').textContent() === 'Open Argus', 'the failed thing comes first, with "Open Argus" (the god\'s name, 4.45.0): ' + t1);
  check(await task.first().locator('small').textContent().then(t => /^Hermes · Argus · /.test(t)), 'its who line: "Hermes · Argus", the god whose task it is on Argus\'s page');
  check(/Argus: Does not restart a failed task by himself\./.test(t1) && /Next try by itself: [^.]+\./.test(t1) && /You: Wait for the next try, or read its log on its card, then press Run to try again now\./.test(t1), 'in plain words: when it is tried again, what Argus did and what you can do');
  check(/\/argus\/argus$/.test(await task.first().locator('a.go').getAttribute('href')), 'and the button goes to Watch');
  check(await need('deploy waiting').locator('a.go').textContent() === 'Review app 9.9.9' && await need('deploy waiting').locator('small').textContent() === 'Zeus', 'a section that needs you: its line, its god\'s name and only that (Zeus), its verb-first button');
  // one line for each section with news (4.54.0, no tiles at any width): a server plugin's status line, by its god's name, to its section
  const qline = id => p.locator(`.news a.qline[data-id="${id}"]`);
  await p.waitForFunction(() => !/Checking…|Asking every section/.test(document.querySelector('#main .home').textContent));
  const listed = await p.evaluate(() => [...document.querySelectorAll('.needlist .need .go')].map(a => a.getAttribute('href').replace(/.*\//, '')));
  check(await p.locator('#news-h').textContent() === 'Sections' && await qline('mentor').count() === 1 && await qline('mentor').locator('b').textContent() === 'Mentor', 'Mentor (nothing due) has its line under Sections, called Mentor');
  for (const [t, id] of [['Zeus', 'throne'], ['Chiron', 'chiron']])
    check(listed.includes(id) && await qline(id).count() === 0, `${t} has a row above (${listed.join(', ')}), so no line under Sections (one place for each fact)`);
  check(listed.includes('argus') && await p.locator('.news a.qline[data-id="argus"], .news a.qline[data-id="olympus"], .news a.qline[data-id="spartamelee"]').count() === 0,
    'Argus (its news is the rows), Olympus and a static plugin have no line on Today');
  await qline('demo-server').locator('.qt', {hasText: 'ping answered'}).waitFor({timeout: 5000});
  check(/^1\u00a0ping answered\u00a0· all well$/.test(await qline('demo-server').locator('.qt').textContent()), "a server plugin's line says its status line, a count kept with its word");
  check(await need('Demo Server').count() === 0, 'a plugin whose status does not say "needs" stays out of the list');
  check(await qline('demo-server').locator('svg.chev').count() === 1 && /\/demo-server$/.test(await qline('demo-server').getAttribute('href')), 'the line ends in the chevron and opens its section');
  check(await p.evaluate(() => [placeLine({id: 'olympus'}), placeLine({id: 'spartamelee'})].join(' | ')) === 'Powers, weather, seasons | Version 0.0.1-test', "More's lines: Olympus says what it is, a static plugin its version");
  const order = await p.locator('.newslist .qline').evaluateAll(as => as.map(a => a.dataset.id)), inBar = await p.evaluate(() => sections().map(e => e.id));
  check(order.length >= 2 && order.every((t, i) => !i || inBar.indexOf(order[i - 1]) < inBar.indexOf(t)), `lines in the bar's order (${order.join(', ')})`);
  check(await p.locator('.home .places, .home .place, .home .open, .home #editToday').count() === 0, 'no Sections tiles, no Open row and no Edit Today button on Today (4.54.0)');
  const hits = await p.locator('#main a').evaluateAll(as => as.map(a => a.getBoundingClientRect()).filter(r => r.width && (r.height < 44 || r.width < 44)).length);
  check(hits === 0, 'every link on Today is at least 44 by 44 px');

  // links (~/.config/argus-ui/links.json on the host): a plain one sits in More under Other pages; one that says "section": true
  // is a section that opens elsewhere, a pill right after Zeus with the opens-elsewhere mark (4.54.0). Unsafe hrefs dropped
  const LK = path.join(path.dirname(process.env.FIXTURES), 'home/.config/argus-ui/links.json');
  fs.mkdirSync(path.dirname(LK), {recursive: true});
  fs.writeFileSync(LK, JSON.stringify([{name: 'Studio Test', what: 'Studio', href: '/studio-test/', section: true}, {name: 'Notes Test', what: 'Notes', href: '/notes-test/'}, {name: 'Bad', what: 'x', href: 'javascript:alert(1)'}]));
  await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  const lk = p.locator('#moreAway a.srow'), sec = p.locator('#realms a.realm.link');
  check(await lk.count() === 1 && await lk.getAttribute('href') === '/notes-test/' && /Notes Test/.test(await lk.textContent()) && await p.locator('#realmMore').isVisible(),
    'a plain link sits in More under Other pages; an unsafe href is dropped');
  check(await sec.count() === 1 && await sec.getAttribute('href') === '/studio-test/' && /Studio Test/.test(await sec.textContent()) && /opens another page/.test(await sec.textContent())
    && await p.evaluate(() => document.querySelector('#realms a.realm.link')?.previousElementSibling?.dataset.id) === 'throne', 'a link that says "section": true is a pill of its own, right after Zeus, read out as opening another page');
  check(await p.locator('.home a[href="/studio-test/"], .home a[href="/notes-test/"]').count() === 0, 'neither is on Today');
  fs.unlinkSync(LK); await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  check(await p.locator('#moreAway .srow').count() === 0 && await sec.count() === 0, 'no links file, no links');

  // the media players (4.44.0): their addresses come from ~/.config/argus-ui/media.json on the host, never from the repository.
  // Since 4.54.0 they are in More under Media, never on the strip or on Today
  const MD = path.join(path.dirname(process.env.FIXTURES), 'home/.config/argus-ui/media.json');
  fs.writeFileSync(MD, JSON.stringify({audiobookshelf: 'http://books.example:13378/', jellyfin: 'https://films.example/web/', mealie: 'http://food.example:9925/', qbittorrent: 'https://x.example/', Bad: 'javascript:alert(1)'}));
  await p.evaluate(() => refresh()); await p.locator('#moreMedia a.srow').first().waitFor({state: 'attached', timeout: 3000}).catch(() => {});
  const md = await p.locator('#moreMedia a.srow').evaluateAll(as => as.map(a => [a.querySelector('b').textContent, a.querySelector('small')?.textContent || '', a.getAttribute('href'), a.getAttribute('rel'), a.getAttribute('target')]));
  check(JSON.stringify(md) === JSON.stringify([['Jellyfin', 'Films and shows', 'https://films.example/web/', 'noopener noreferrer', null], ['Audiobookshelf', 'Audiobooks and podcasts', 'http://books.example:13378/', 'noopener noreferrer', null]]),
    'More, Media: Jellyfin and Audiobookshelf from media.json (Mealie has its own section), plain links with rel="noopener noreferrer"; other keys and unsafe addresses dropped ' + JSON.stringify(md));
  check(!await p.locator('#moreMediaH').evaluate(e => e.hidden) && await p.locator('#realms a[href*="films.example"], .home a[href*="films.example"]').count() === 0, 'under a Media heading; not on the strip, not on Today');
  fs.unlinkSync(MD); await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  check(await p.locator('#moreMedia .srow').count() === 0 && await p.locator('#moreMediaH').evaluate(e => e.hidden), 'no media.json, no Media part');

  // one line on what the server is doing now (4.44.0), only from what it knows: a timer's run in progress, the game guard's record
  const now = () => p.locator('.home > .home-server > p.now').textContent().then(t => t.trim(), () => '');
  check(await now() === 'The server: busy with Hermes media' && await p.locator('.home .quiet').count() === 0, `the server's line says what runs now ("${await now()}")`);
  // on its own, not inside the list's panel, where it read as one more thing to do (the review of the first draft); since 4.54.0
  // under the panel at every width (one reading column, docs/home.md "One way to each place"), as on a phone
  const at = await p.evaluate(() => { const n = document.querySelector('.home p.now'), s = document.querySelector('.home .needs');
    return n && s ? [!!n.closest('.needs'), n.getBoundingClientRect().top >= s.getBoundingClientRect().bottom - 1] : null; });
  check(JSON.stringify(at) === '[false,true]', `the server's line stands under the list's panel, not in it (${JSON.stringify(at)})`);
  const RM_ = path.join(path.dirname(process.env.FIXTURES), 'home/.config/leafy/realm.json'), GG = path.join(path.dirname(process.env.FIXTURES), 'home/.local/state/medusa-gameguard/frozen-by-me.json');
  fs.mkdirSync(path.dirname(RM_), {recursive: true}); fs.mkdirSync(path.dirname(GG), {recursive: true});
  fs.writeFileSync(RM_, JSON.stringify({SERVER: 'Shelf'})); fs.writeFileSync(GG, JSON.stringify(['mnemosyne-ollama']));
  await p.evaluate(() => refresh()); await p.locator('.home p.now', {hasText: 'game'}).waitFor({timeout: 3000}).catch(() => {});
  check(await now() === 'Shelf: a game is running, the local AI is paused; busy with Hermes media', `with a game on, it says so, by the name in realm.json ("${await now()}")`);
  fs.unlinkSync(RM_); fs.unlinkSync(GG); await p.evaluate(() => refresh()); await p.locator('.home p.now', {hasText: 'The server'}).waitFor({timeout: 3000}).catch(() => {});
  check(await now() === 'The server: busy with Hermes media', 'the game over, the line is back');

  fs.mkdirSync(AL, {recursive: true});
  fs.writeFileSync(path.join(AL, 'zeus.json'), JSON.stringify({job: 'zeus-approve', level: 'alert', message: 'Janus could not verify the approval; the request is held', link: 'demo-server'}));
  await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  const al = need('Janus could not verify');
  check(await al.count() === 1 && await al.locator('a.go').textContent() === 'Open Demo Server' && /rename failed/.test(await p.locator('.need').first().textContent()), 'an alert gets a row, with its link as the button, after the failed task');
  check(/^Zeus · Argus/.test(await al.locator('small').textContent()), 'an alert row says who by the gods\' names (Zeus · Argus)');
  fs.writeFileSync(path.join(AL, 'hermes.json'), JSON.stringify({job: 'hermes-sort', level: 'alert', message: 'A delivery waits in quarantine'}));
  await p.evaluate(() => refresh()); await need('waits in quarantine').waitFor({timeout: 5000}).catch(() => {});
  const hl = need('waits in quarantine');
  check(/^Hermes · Argus/.test(await hl.locator('small').textContent()) && await hl.locator('a.go').textContent() === 'Open Argus' && /\/argus\/hermes$/.test(await hl.locator('a.go').getAttribute('href')), 'an alert without a link: "Open Argus", which shows that agent\'s tasks');
  // one number: the line counts what the bar counts (every task in trouble, every alert, each section that needs you)
  const sums = async () => p.evaluate(() => { drawNav(); const line = parseInt(document.getElementById('needs-h').textContent, 10);
    const bar = [...document.querySelectorAll('#realms .realm:not(.over) .dot, #realmMore:not([hidden]) .dot')].reduce((t, d) => t + (parseInt(d.textContent, 10) || 1), 0); return [line, bar]; });   // a folded pill's count is in More's
  let [line, bar] = await sums();
  check(line === bar && line >= 4, `the line on Today equals the sum of the counts on the bar (${line} = ${bar})`);
  await p.evaluate(row => { S.jobs.slice(0, 3).filter(j => j.state !== 'failed').forEach(j => { j.state = 'failed'; S.needs.push({...row, id: 'task-' + j.job, title: `${j.name} failed`}); }); home.show(); }, needRow()); await p.waitForTimeout(300);
  [line, bar] = await sums();
  const nf = await p.evaluate(() => S.jobs.filter(j => j.state === 'failed').length);
  check(nf >= 3 && line === bar && await task.count() === nf, `with ${nf} failed tasks too, one row each, each counted (${line} = ${bar})`);
  fs.rmSync(path.join(AL, 'hermes.json'), {force: true}); await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  await shot(p, 'home');
  // a met need fades out where it stood, then is gone. Watch before the file goes: any redraw (the timer, a section's answer)
  // can start the 200 ms fade, and it can be over before this test's own refresh() returns
  const goes = p.waitForFunction(() => { const li = document.querySelector('.need.leaving'); return li && /Janus/.test(li.textContent) && li.getAttribute('aria-hidden') === 'true'; }, null, {timeout: 5000}).then(() => true, () => false);
  fs.rmSync(path.join(AL, 'zeus.json'), {force: true});
  await p.evaluate(() => refresh());
  const leaving = await goes;
  check(leaving, 'a met need leaves with a short fade (hidden from screen readers while it goes)');
  await p.waitForTimeout(400);
  check(await need('Janus could not verify').count() === 0, 'and is gone after it');

  // when Needs you empties, Argus gives a slow, contented blink
  await p.evaluate(() => askStatus());   // let any question already on its way come back first
  await p.route('**/api/*/status', r => r.fulfill({json: {line: 'All quiet', needs: false, action: ''}}));   // every section (Chiron, Mentor and the Throne say "needs" in the fixtures)
  await p.evaluate(() => { S.alerts = []; S.needs = []; S.jobs.forEach(j => { if (j.state === 'failed') j.state = 'running'; }); home.show(); });
  const content = await p.waitForFunction(() => document.getElementById('argus').classList.contains('content'), null, {timeout: 2000}).then(() => true, () => false);
  await p.locator('#needs-h', {hasText: 'Nothing needs you'}).waitFor({timeout: 2000});
  check(content, 'Needs you emptied: "Nothing needs you", and Argus gives a slow, contented blink');
  await p.waitForFunction(() => document.querySelector('.news a.qline[data-id="throne"]') && document.querySelector('.news a.qline[data-id="chiron"]'), null, {timeout: 3000}).catch(() => {});
  check(await qline('throne').count() === 1 && await qline('chiron').count() === 1 && /All quiet/.test(await qline('throne').textContent()), 'with their rows gone, Zeus and Chiron have their lines again');
  check(/^All \d+ tasks well$/.test(await p.evaluate(() => placeLine({id: 'argus'}))), "Argus's line (More's row) says all is well");
  // a learner whose one section has a row above: nothing under Sections, so no Sections heading either
  await p.route('**/api/mentor/status', r => r.fulfill({json: {line: '3 due', needs: true, action: 'Study 10 minutes'}}));
  await p.evaluate(() => { S.role = 'learner'; render(); }); await p.locator('.need', {hasText: '3 due'}).waitFor({timeout: 3000}).catch(() => {});
  check(await need('3 due').count() === 1 && await p.locator('#news-h').count() === 0 && await p.locator('.home .news').count() === 0,
    'a learner with Mentor in the list (not quiet for her): no empty Sections heading');
  check(await p.locator('.home p.now').count() === 0, "and no server line: that is the owner's");
  await p.unroute('**/api/mentor/status'); await p.route('**/api/mentor/status', r => r.fulfill({json: {line: 'Nothing due', needs: false, action: ''}}));
  await p.evaluate(() => home.show()); await p.locator('#news-h').waitFor({timeout: 3000}).catch(() => {});
  check(await p.locator('#news-h').count() === 1 && await qline('mentor').count() === 1 && await p.locator('.newslist .qline').count() === 1, 'and with nothing due, Mentor is her one line under Sections');
  await p.unroute('**/api/mentor/status'); await p.evaluate(() => { delete S.role; render(); });
  await p.waitForTimeout(900); await p.evaluate(() => home.show()); await p.waitForTimeout(300);
  check(!await p.locator('#argus').evaluate(e => e.classList.contains('content')), 'a redraw while it stays empty does not blink again');
  await p.unroute('**/api/*/status'); await p.evaluate(() => refresh()); await p.waitForTimeout(700);
  check(await task.count() === 1, 'the next refresh shows the failed task again');

  await qline('demo-server').focus(); await p.evaluate(() => refresh()); await p.waitForTimeout(500);
  check(await p.evaluate(() => document.activeElement?.getAttribute('href')?.endsWith('demo-server')), 'the refresh keeps keyboard focus');
  await p.keyboard.press('Enter'); await p.waitForURL(/\/demo-server$/);
  check(true, 'Enter on a line opens its section');
  check(p.errors.length === 0, 'no page errors ' + p.errors.join(' | '));

  const old = await page(b); await old.goto(BASE + 'home'); await old.waitForTimeout(600);
  check(await old.locator('.home').count() === 1 && await old.locator('#realms a.realm').first().getAttribute('aria-current') === 'page', 'the old address <base>/home still opens Today');

  const ph = await page(b, 375, 760); await ph.goto(BASE); await ph.waitForTimeout(800);
  check(await noOverflow(ph), 'phone: no sideways scrolling');
  await shot(ph, 'home-phone');
});
