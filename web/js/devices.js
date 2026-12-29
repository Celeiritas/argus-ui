// Devices (4.51.0, docs/devices.md): Argus's list of the owner's devices, a panel on Watch, and its short line on Today.
// The list comes from GET api/devices (the owner's; the server reads ~/.config/argus-ui/devices.json and asks Tailscale,
// cached). Each device has one status from a small fixed set, shown as a word on a badge in that status's colour (the --dev-*
// tokens in argus.css), never colour alone: online, offline, can't tell, and for the server itself its Desktop / Game mode.
// A learner never sees any of it (Watch is not hers, and the line is the owner's only).
const devices = (() => {
  let data = null, failed = false, at = 0, busy = false, freshRun = false, pending = false, scrolled = false;
  const KIND = {pc: 'PC', laptop: 'Laptop', server: 'Server', phone: 'Phone', tablet: 'Tablet', console: 'Console', other: 'Device'};
  const STATUS = ['online', 'offline', 'unknown', 'desktop', 'game'];
  const WORD = {online: 'online', offline: 'offline', unknown: "can't tell"};
  const HELP = 'https://github.com/Celeiritas/argus-ui/blob/main/docs/devices.md';
  const cls = s => STATUS.includes(s) ? s : 'unknown';
  const nb = s => String(s).replace(/ /g, '\u00a0');          // a count and its word stay on one line
  // the result of Check again, said once by a screen reader: one polite live region that is never redrawn (render() rebuilds
  // #main every 15 s, and a region made anew is often not read)
  const live = document.createElement('p'); live.className = 'sr'; live.id = 'devsay'; live.setAttribute('aria-live', 'polite'); document.body.append(live);
  const say = text => { live.textContent = ''; setTimeout(() => { live.textContent = text; }, 60); };
  // [[status, count]] for online / offline / can't tell; this machine in Desktop or Game mode counts as online
  function counts() {
    const n = {}; data.devices.forEach(d => { const s = ['desktop', 'game'].includes(d.status) ? 'online' : cls(d.status); n[s] = (n[s] || 0) + 1; });
    return ['online', 'offline', 'unknown'].filter(s => n[s]).map(s => [s, n[s]]);
  }
  const spoken = () => counts().map(([s, k]) => `${k} ${WORD[s]}`).join(', ');
  // "can't tell" has a small solid "?" (Today's dot and the list's badge), never colour alone; the words say it for a screen reader
  // (the "?" is drawn by argus.css .dq, so the badge's and the chip's text stay the words alone)
  const mark = s => `<span class="${s === 'unknown' ? 'dq' : 'ddot'}" aria-hidden="true"></span>`;
  // "Tried", not "Checked", when Tailscale could not be asked: nothing was learned at that time
  const verb = () => data?.probe_problem ? 'Tried' : 'Checked';
  // ask the server again, at most every 10 s after the last answer (the page refreshes every 15 s; the server caches
  // Tailscale's answer for 30 s). fresh: Check again (the server asks Tailscale again if its answer is over 5 s old).
  // A request that takes over 12 s is given up, so Check again never stays stuck on a stalled connection.
  // Check again pressed while a background ask runs is kept (pending) and run, then said, when that ask ends.
  async function ask(fresh) {
    if (role() !== 'owner') return;
    if (busy) { if (fresh && !freshRun) { pending = true; drawPanel(); } return; }   // the press shows "Checking…" at once
    if (!fresh && Date.now() - at < 10000) return;
    busy = true; freshRun = !!fresh; at = Date.now(); if (fresh) drawPanel();
    try {
      data = await askServer('api/devices' + (fresh ? '?fresh=1' : '')); failed = false;
    }
    catch (e) { failed = true; }                                  // tried again on the next refresh (10 s on), never in a loop
    finally { busy = false; freshRun = false; at = Date.now(); }  // counted from the answer: a slow one never starts the next at once
    if (pending) { pending = false; return ask(true); }           // the owner pressed Check again meanwhile: ask fresh, say that one
    drawPanel(); if (here === 'home') home.draw();
    if (fresh) say(failed ? 'Could not ask the server about your devices.' : data.problem ? 'The device list could not be read.'
      : data.devices?.length ? `${verb()}. ${data.probe_problem ? `${data.probe_problem}. ` : ''}${spoken()}.` : 'Checked. No devices listed.');
  }
  // written only when it changed (compared as the browser writes it), and focus kept: Check again, or the help link, or if
  // that went, the Devices heading; never the page body. Watch skips its own redraw while only this changes (core.js fresh())
  const tpl = document.createElement('template');
  function drawPanel() {
    const box = $('#devbody'); if (!box) return;
    tpl.innerHTML = body();
    if (tpl.innerHTML !== box.innerHTML) {
      // where scroll anchoring is off (Watch at every width, Today: html.still, argus.css), the panel keeps the view still
      // itself: when it starts above the top of the screen, the page goes to where it was plus what the panel grew or shrank,
      // so what the reader looks at below stays put (round-5 review 3 S3: a list of 6 devices moved it 247 px). A place, not a
      // step: near the end of the page a shrink has already pulled the page back by itself (round-5 review 5). Nothing when its
      // height is the same: a scroll stops one the reader has under way (round-5 review 6)
      const off = document.documentElement.classList.contains('still'), top = box.getBoundingClientRect().top, h0 = box.offsetHeight, y0 = scrollY;
      const back = keepFocus(box); box.innerHTML = tpl.innerHTML; back();
      const d = box.offsetHeight - h0;
      // In the second column a taller device list does not move the tasks.
      const beside = box.closest('.watch-overview') && matchMedia('(min-width:720px)').matches;
      if (off && top < 0 && d && !beside) scrollTo(scrollX, y0 + d);
    }
    if (location.hash === '#devices' && !scrolled && data) { scrolled = true; $('#devices')?.scrollIntoView({block: 'start'}); }
  }
  const when = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}); };
  // the kind word only when the name does not already say it ("Phone", not "Phone · Phone")
  const says = (name, word) => new RegExp(`(^|[^a-z0-9])${word}([^a-z0-9]|$)`, 'i').test(name);
  function row(d) {
    const s = cls(d.status), kind = KIND[d.kind] || 'Device', parts = says(d.name, kind) ? [] : [esc(kind)];
    if (d.self) parts.push('this machine');
    // the exact time is in the row itself (a phone and the keyboard have no hover)
    if (s === 'offline' && d.last_seen) parts.push(`<time datetime="${esc(d.last_seen)}">last seen ${esc(ago(d.last_seen))} (${esc(exact(d.last_seen))})</time>`);
    if (s === 'unknown') parts.push(...[d.why && esc(d.why), d.last_seen && `last seen ${esc(ago(d.last_seen))} (${esc(exact(d.last_seen))})`].filter(Boolean));
    const meta = parts.length ? `<span>${parts.join(' · ')}</span>` : '';
    return `<li class="dev s-${s}"><span class="dw"><b>${esc(d.name)}</b>${meta}</span><span class="dstat">${s === 'unknown' ? mark(s) : ''}${esc(d.label || s)}</span></li>`;
  }
  function body() {
    if (!data) return failed ? '<p class="quiet">Could not ask the server about your devices. It tries again with the next refresh.</p>' : '<p class="quiet">Checking your devices…</p>';
    if (data.problem) {
      // where to fix it, as the server read it: its file name, and the device's number when one device is wrong
      const fix = !data.file ? '' : `${data.device ? `Fix device ${esc(data.device)} in ${esc(data.file)}` : `Fix ${esc(data.file)}`} on the server: Argus reads the file again as soon as it changes. <a href="${HELP}">See how to write the list</a>`;
      return `<div class="empty devbad"><b>The device list could not be read</b><span class="devwhy">${esc(data.problem)}</span> ${fix}</div>`;
    }
    if (!data.devices?.length) return `<div class="empty"><b>No devices listed yet</b>Argus shows each of your devices here, and whether it is on, once the server has a list of them. <a href="${HELP}">Learn how to list your devices</a></div>`;
    const t = when(data.checked);
    // Tailscale could not be asked: said once, above the list; its rows say only "Can't tell"
    const probe = data.probe_problem ? `<p class="devprobe">${esc(data.probe_problem)}, so Argus can't tell which devices are on right now.</p>` : '';
    return `${probe}<ul class="devlist">${data.devices.map(row).join('')}</ul><p class="devmeta">${t ? `<span>${verb()} ${esc(t)}${failed ? ' · could not ask again' : ''}</span>` : ''}<button type="button" class="devagain"${busy ? ' aria-disabled="true"' : ''}>${busy ? 'Checking…' : 'Check again'}</button></p>`;
  }
  // Watch: the panel, after the task groups (core.js render())
  function panel(bare) {               // bare: without its list, for Watch's "has anything changed" (core.js fresh())
    if (!bare) ask();
    return `<section class="devices" id="devices" aria-labelledby="devices-h"><h2 id="devices-h">Devices</h2><div id="devbody">${bare ? '' : body()}</div></section>`;
  }
  // Today: the first line of its box (home.js): how many are on, and by name which are off and since when, or not known (4.86.0);
  // three or more of a kind are counted. It opens the list. Only when there is a list to show. When the last ask failed, the line
  // says so instead of what may be old.
  const day = t => { const d = new Date(t), days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 864e5);
    return !t || isNaN(d) || days < 0 ? '' : days > 300 ? ` since ${d.toLocaleDateString([], {month: 'short', year: 'numeric'})}` : days === 1 ? ' since yesterday' : days > 1 && days < 7 ? ` since ${d.toLocaleDateString([], {weekday: 'long'})}` : ` since ${since(t, PHONE.matches ? 'short' : 'long')}`; };
  function line() {
    if (role() !== 'owner') return '';
    ask();
    if (data ? data.problem || !data.devices?.length : !failed) return '';
    const of = s => (data?.devices || []).filter(d => cls(d.status) === s), few = (s, one, many) => { const l = of(s); return l.length > 2 ? [[s, many(l.length)]] : l.map(d => [s, one(d)]); };
    const on = data && counts().find(([s]) => s === 'online')?.[1];
    const said = failed ? [['', 'Could not reach the server']] : [...(on ? [['online', nb(`${on} online`)]] : []),
      ...few('offline', d => `${d.name} off${day(d.last_seen)}`, n => nb(`${n} offline`)), ...few('unknown', d => `${d.name} · Status unknown`, n => nb(`${n} status unknown`))];
    return `<a class="qline devline" href="${WATCH}#devices" aria-label="${esc(`Devices: ${said.map(x => x[1]).join(', ')}. Open the list`)}"><span class="qw"><b>Devices</b>${said.map(([s, t]) => `<span class="dchip${s ? ` s-${s}` : ''}">${s ? mark(s) : ''}<span>${esc(t)}</span></span>`).join('')}</span>${CHEVRON}</a>`;
  }
  document.addEventListener('click', e => { if (e.target.closest('#devices .devagain')) ask(true); });
  return {panel, line, ask};
})();
