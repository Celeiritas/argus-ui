// Mail: the owner's Purelymail inbox, read-only (docs/mail.md). A bundled server plugin's page script.
// The ten newest messages, newest first: who sent it, the subject, which of the owner's addresses it came to and when.
// An unread message says "New" in words, not only in weight. Every state says what is wrong and what to do, in words.
// "Check again" sits outside the list, so keyboard focus stays on it across the 15 s redraws.
leafy.register('mail', (() => {
  const HELP = {
    setup: ['Not set up yet', 'Make an app password in Purelymail (Users, your login, App Passwords) with only IMAP ticked, and save it on the server as mail-password.txt in LeafyGrove\'s settings folder. The password stays on the server: this page never sees it.'],
    empty: ['Not set up yet', 'The password file is there but empty. Paste the app password from Purelymail into it, on one line.'],
    badpassword: ['The password file does not hold a password', 'Its first line should be the app password from Purelymail, alone on the line. Make a new one in Purelymail if this one is lost.'],
    nouser: ['Not set up yet', 'mail.json in LeafyGrove\'s settings folder should hold your Purelymail login, for example {"user": "you@example.com"}.'],
    config: ['mail.json could not be read', 'It should hold your Purelymail login, for example {"user": "you@example.com"}. Fix it, or set it aside and write it again.'],
    refused: ['Purelymail refused the login', 'The app password was deleted in Purelymail, or the login in mail.json is wrong. Make a new app password and put it in mail-password.txt.'],
    cert: ['Purelymail\'s certificate did not check out', 'LeafyGrove did not send the password. The host in mail.json may be wrong, or the server\'s clock may be off.'],
    down: ['Purelymail is not answering', 'The server may be offline, or Purelymail may be down. LeafyGrove asks again every 30 seconds.'],
    slow: ['Purelymail took too long to answer', 'It may be busy. LeafyGrove asks again every 30 seconds.'],
    unexpected: ['Purelymail answered something unexpected', 'LeafyGrove asks again every 30 seconds. If this stays, check the host and port in mail.json.'],
  };

  function message(m, esc) {
    const who = m.addr && m.addr !== m.from ? `${esc(m.from)} <span class="addr">${esc(m.addr)}</span>` : esc(m.from);
    const when = m.date ? `<time datetime="${esc(m.date)}">${esc(m.when)}</time>` : esc(m.when || '');
    const to = m.to ? `to ${esc(m.to)}` : '';
    return `<li class="msg${m.unread ? ' unread' : ''}">
      <p class="who">${m.unread ? '<span class="new">New</span>' : ''}<span class="from">${who}</span></p>
      <p class="subj">${esc(m.subject)}</p>
      <p class="meta">${[to, when].filter(Boolean).join(' · ')}</p></li>`;
  }

  let asked = 0;                       // the newest read wins: a slow 15 s refresh never paints over a newer "Check again"
  async function draw(el, api, again) {
    const n = ++asked, {ok, data: d} = await api.get(again ? 'inbox?again=1' : 'inbox');
    if (n !== asked) return;
    const body = el.querySelector('.mailbody'), sum = el.querySelector('.mailsum'), open = el.querySelector('.mailopen');
    if (!ok || !d) { body.innerHTML = '<div class="empty"><b>No answer from the server</b>The inbox comes back on its own when LeafyGrove answers again.</div>'; sum.textContent = ''; return; }
    sum.textContent = d.line || '';
    open.innerHTML = d.webmail ? `<a class="openmail" href="${api.esc(d.webmail)}" rel="noopener noreferrer">Open webmail</a>` : '';
    if (d.state !== 'ok') {
      const [t, w] = HELP[d.state] || HELP.unexpected;
      body.innerHTML = `<div class="empty${['setup', 'empty', 'nouser'].includes(d.state) ? '' : ' problem'}"><b>${api.esc(t)}</b>${api.esc(w)}</div>`;
      return;
    }
    if (!d.messages.length) { body.innerHTML = '<p class="none">The inbox is empty.</p>'; return; }
    const shown = d.messages.length, more = d.total > shown ? `<p class="mailnote">The ${shown} newest of ${d.total} in the inbox.</p>` : '';
    body.innerHTML = `<ol class="msgs" aria-label="Newest messages in the inbox, newest first">${d.messages.map(m => message(m, api.esc)).join('')}</ol>${more}`;
  }

  return {
    async show(el, api) {
      el.innerHTML = `<div class="mail panel">
        <div class="mailhead"><div><h3>Inbox</h3><p class="mailsum" aria-live="polite"></p></div>
          <div class="mailacts"><span class="mailopen"></span><button type="button" class="mailcheck">Check again</button></div></div>
        <div class="mailbody"></div>
        <p class="mailfoot">From your Purelymail inbox, read on the server. LeafyGrove only reads it: it never sends, deletes, moves or marks mail as read.</p></div>`;
      el.querySelector('.mailcheck').onclick = () => draw(el, api, true);
      await draw(el, api);
    },
    refresh(el, api) { return draw(el, api); },
  };
})());
