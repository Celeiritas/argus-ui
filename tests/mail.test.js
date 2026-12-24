// Mail (docs/mail.md): the bundled mail plugin asks tests/fixtures/fake_imap.py, never a real mailbox. tests/run.sh starts
// the fake on MAIL_PORT with FIXTURES/mail/scenario.json and points the server at it (ARGUS_MAIL = FIXTURES/mail/mail.json);
// the password file (ARGUS_MAIL_PASSWORD_FILE = FIXTURES/mail/password.txt) is not there until this test writes it, and is
// set aside after it, so every other check sees "Not set up yet". Today's line, the section with the newest messages, unread
// said in words, each state in words, Check again by keyboard, phone width, and the password on no page.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const fs = require('fs'), path = require('path');
const DIR = path.join(process.env.FIXTURES, 'mail'), PW = path.join(DIR, 'password.txt'), SCEN = path.join(DIR, 'scenario.json');
const SECRET = 'browser-test-app-password';
let n = 0;
const aside = f => { if (fs.existsSync(f)) fs.renameSync(f, `${f}.set-aside-${Date.now()}-${++n}`); };
const scenario = s => fs.writeFileSync(SCEN, JSON.stringify({user: 'you@example.com', password: SECRET, ...s}));
const inbox = [
  {from: 'Grace Hopper <grace@example.org>', to: 'hello@example.org', subject: 'Photos for the store page', minutes_ago: 300, seen: true},
  {from: 'Ada Lovelace <ada@example.org>', to: 'hello@example.net', subject: 'Brand partnership', minutes_ago: 60},
  {from: 'Alan Turing <alan@example.org>', to: 'hello@example.com', subject: 'Question about the controller', minutes_ago: 5},
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

run(async b => {
  aside(PW); scenario({mode: 'ok', messages: inbox});
  try {
    const p = await page(b);
    const st = await (await p.request.get(BASE + 'api/state')).json();
    const pl = st.plugins.find(x => x.id === 'mail');
    check(pl && pl.kind === 'server' && pl.name === 'Mail' && !pl.agent, 'Mail is a bundled server plugin with its own section, no god\'s name');

    // 1. no password file: Today's line says so, and the section says how
    const line = async () => (await (await p.request.get(BASE + 'api/mail/status')).json());
    check(JSON.stringify(await line()) === JSON.stringify({line: 'Not set up yet: add a Purelymail app password', needs: false, action: '', news: false}), 'no password: "Not set up yet", never "needs you"');
    await p.goto(BASE + 'home');
    const tile = p.locator('.news a.qline[data-id="mail"]');
    await p.locator('.news [data-today=still]').click(); const still = p.locator('#todayBody .srow[data-id="mail"]');
    check(await tile.count() === 0 && /Not set up yet/.test(await still.textContent()) && await still.locator('b').textContent() === "Mail", "Today: nothing new, so Mail is in the list behind the last line (4.86.0)");
    await p.keyboard.press('Escape');
    check(await p.locator('.need', {hasText: 'Mail'}).count() === 0, 'and no row in "Needs you"');
    await p.goto(BASE + 'mail'); await p.locator('.mail .empty').waitFor({timeout: 5000});
    check(/Not set up yet/.test(await p.locator('.mail .empty b').textContent()) && /App Passwords/.test(await p.locator('.mail .empty').textContent()), 'the section: Not set up yet, and where to make the app password');
    check(await p.locator('.mail .openmail').getAttribute('href') === 'https://inbox.purelymail.com', 'Open webmail is there even before set up');

    // 2. a password: the count and the newest address on Today, the newest messages in the section
    fs.writeFileSync(PW, SECRET + '\n');
    check((await line()).line === '2 unread · newest to hello@example.com', `with a password: "${(await line()).line}"`);
    await p.goto(BASE + 'home'); await tile.filter({hasText: 'unread'}).waitFor({timeout: 5000}).catch(() => {});
    check(/2 unread · newest to hello@example\.com/.test((await tile.locator('.qt').textContent()).replace(/ /g, ' ')), 'Today: the line says how many and where the newest came');
    await p.goto(BASE + 'mail'); await p.locator('.mail .msg').first().waitFor({timeout: 5000});
    const rows = await p.locator('.mail .msg').evaluateAll(ms => ms.map(m => [m.querySelector('.new') ? 'New' : '', m.querySelector('.from').textContent, m.querySelector('.subj').textContent, m.querySelector('.meta').textContent]));
    check(rows.length === 3 && rows.map(r => r[2]).join('|') === 'Question about the controller|Brand partnership|Photos for the store page', `newest first (${JSON.stringify(rows)})`);
    check(rows[0][0] === 'New' && rows[1][0] === 'New' && rows[2][0] === '', 'unread says "New" in words; a read one does not');
    check(rows[0][1] === 'Alan Turing alan@example.org' && /^to hello@example\.com · \S/.test(rows[0][3]), `who sent it, which address it came to and when (${rows[0][1]} | ${rows[0][3]})`);
    check(/2 unread/.test(await p.locator('.mail .mailsum').textContent()), 'the summary is Today\'s line');
    check(/never sends, deletes, moves or marks mail as read/.test(await p.locator('.mail .mailfoot').textContent()), 'the section says it only reads');

    // 3. Check again by keyboard: the app password was deleted; the answer is said, and focus stays on the button
    scenario({mode: 'refuse'}); await sleep(5200);                          // Check again asks again after 5 s at most
    await p.locator('.mail .mailcheck').focus(); await p.keyboard.press('Enter');
    await p.locator('.mail .empty.problem').waitFor({timeout: 5000}).catch(() => {});
    check(/Purelymail refused the login/.test(await p.locator('.mail .empty.problem').textContent().catch(() => '')), 'Check again: "Purelymail refused the login" and what to do');
    check(await p.evaluate(() => document.activeElement.classList.contains('mailcheck')), 'focus stays on Check again');

    // 4. the password is on no page and in no answer
    for (const u of ['home', 'mail', 'api/state', 'api/mail/inbox', 'api/mail/status']) {
      const t = await (await p.request.get(BASE + u)).text();
      check(!t.includes(SECRET), `no password in ${u}`);
    }
    check(!(await p.content()).includes(SECRET), 'nor in the page as drawn');

    // 5. phone width, with a subject and a sender that look like markup: drawn as text
    const odd = '<b>x</b> & "q"', oddName = '<b>x</b> & q';
    scenario({mode: 'ok', messages: [...inbox, {from: `"${oddName}" <odd@example.org>`, to: 'hello@example.com', subject: odd, minutes_ago: 1}]});
    const ph = await page(b, 375, 760);
    await ph.goto(BASE + 'mail'); await sleep(5200);
    await ph.locator('.mail .mailcheck').click(); await ph.locator('.mail .msg', {hasText: '<b>x</b>'}).first().waitFor({timeout: 5000}).catch(() => {});
    const first = await ph.locator('.mail .msg').first().evaluate(m => [m.querySelector('.subj').textContent, m.querySelector('.from').textContent]);
    check(first[0] === odd && first[1].startsWith(oddName) && await ph.locator('.mail .msgs b').count() === 0, `a subject like "${odd}" is text, not markup (${JSON.stringify(first)})`);
    const hits = await ph.locator('.mail .mailcheck').evaluate(e => [e.offsetWidth, e.offsetHeight]);
    const open = await ph.locator('.mail .openmail').evaluate(e => e.offsetHeight);
    check(await noOverflow(ph) && hits[0] >= 44 && hits[1] >= 44 && open >= 44, `375 px: no sideways scrolling, Check again ${hits.join(' x ')} px, Open webmail ${open} px high`);
    await shot(ph, 'mail-phone');
    check(p.errors.length === 0 && ph.errors.length === 0, 'no page errors ' + p.errors.concat(ph.errors).join(' | '));
  } finally {
    aside(PW); scenario({mode: 'ok', messages: []});                        // later checks see "Not set up yet"
  }
});
