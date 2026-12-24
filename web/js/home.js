// Today (docs/home.md): what needs *you* across the realm. It is what LeafyGrove opens on (the bare address, and <base>/home,
// its old name). Watch is about the machines; Today is about you. The top bar (a computer) and the bottom bar with More (a
// phone) do the navigating (4.54.0, docs/home.md "One way to each place"), so Today is the same at every width, in the
// owner's order of what matters:
//   1. a line when today.json cannot be used (the owner's),
//   2. what needs you: one line that says the state ("2 things need you"), then the rows, sorted by what it costs to leave
//      them (needRank: what broke, then backups, then approvals, then the rest), each with one verb-first button; the server's
//      band under them: its name, what it is doing, the mode switch. When nothing needs you, one band says both,
//   3. one box: the devices (devices.js), then one line for each section with news (its status v2 line, api/<id>/status), called by its god's name (wordOf in core.js),
//      ending in the chevron that says it takes you there. A section with a row above has no line; Argus's news is its rows,
//      and one line when there is something he has no answer about; last, how many more sections have nothing new.
//   The owner makes Today his own (4.50.0, Edit Today in More's Settings, today-edit.js): which sections may have a line, in his
//   order, under his names, and the names and order of More's media and links. A learner's page has the default.
// A row whose need is met fades out (200 ms); a new row slides in. Under reduced motion they just go and come.
const home = (() => {
  let had = null;                          // how many things needed you at the last draw (null: not drawn yet)
  let seen = null;                         // the rows drawn last time, by key (null: not drawn yet)
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  // a list in the owner's saved order (today.json "order"): the ones he placed first, in his order, then the rest in their own
  // order (a section or link that is new since he saved goes at the end); `key` gives each one's id
  const ordered = (list, order, key) => { const at = new Map((Array.isArray(order) ? order : []).map((k, i) => [k, i]));
    return list.map((x, i) => [x, at.has(key(x)) ? at.get(key(x)) : at.size + i]).sort((a, b) => a[1] - b[1]).map(x => x[0]); };
  // Today's sections and More's media and links as the owner set them (Edit Today, today-edit.js; the second also More,
  // core.js drawMore): all of them, in order. A section with `shown` (may it have a line on Today); a player or link with its
  // key and its name (his, else the file's)
  function tileList() {
    const t = myToday().tiles || {}, hid = new Set(t.hidden || []);
    return ordered(sections().filter(e => !e.kind && e.id !== 'home' && e.id !== 'phone' && visible([e]).length), t.order, e => e.id).map(e => ({...e, shown: !hid.has(e.id)}));
  }
  function openList() {
    const o = myToday().open || {};
    const all = [...(S.media || []).map(x => ({...x, media: true})), ...(S.links || [])].map(x => ({...x, key: openKey(x, x.media), def: x.name, name: openName(x, x.media)}));
    return ordered(all, o.order, x => x.key);
  }
  // what it costs to leave a row (the owner, 2026-11-16: a backup with no off-site copy above workouts): what broke on Watch first,
  // then Mnemosyne (your data), then Zeus (an approval waits), then everything else; the same rank keeps its own order
  const needRank = n => n.level !== 'needs' ? 0 : n.of === 'memory' ? 1 : n.of === 'throne' ? 2 : 3;
  // the things to do: one row per broken thing on Watch (troubleItems() in core.js: what is wrong and since when, what Argus
  // did, what you can do, and the declared fix as a hold button), then each section that says it needs you. `of`: the place it
  // belongs to; `n`: how many things the row stands for, so the line above counts what the bar counts (S.needs, made by server/needs.py).
  function needs() {
    const out = troubleItems().map(it => ({key: it.key, of: it.place, n: it.n, mark: icon(AGENT_KEYS.includes(it.agent) ? it.agent : 'argus'), level: it.level,
      who: it.from, text: it.what, item: it, label: it.label || goLabel('argus'), href: it.href}));
    PLUGINS.forEach(p => { const s = STATUS[p.id], n = needCount(p.id); if (n) out.push({key: `needs-${p.id}`, of: p.id, n,
      mark: pluginMark(p), who: wordOf(p.id, p.name), level: 'needs', text: saidBy(s, wordOf(p.id, p.name)), label: !s.silent && s.action || goLabel(p.id), href: url(p.id)}); });
    return visible(out.map((n, i) => ({...n, id: n.of, at: i}))).sort((a, b) => needRank(a) - needRank(b) || a.at - b.at);
  }
  // a failed task's row: "Mark as known" (the owner's; core.js markKnown) beside the way to Argus, so a failure he already
  // knows about leaves Today without opening Argus
  const knownBtn = it => { const j = it?.known && (S.jobs || []).find(x => x.job === it.known);
    return j && role() === 'owner' ? `<button type="button" class="knownbtn" data-sends data-known="${esc(j.job)}" data-on="1" aria-label="Mark ${esc(taskName(j))} as known, low priority">Mark as known</button>` : ''; };
  // a row's words: the first sentence at reading size, the rest under it a size smaller (visual review 2026-11-17: a four-line
  // backup row pushed its button down a phone's screen). The first is the row's title, so it ends without a full stop (4.86.0).
  // "4 a.m. and" and "drive no. 2" end no sentence (lead() in server/needs.py goes by the same rule)
  const lead = t => { const s = String(t || ''), m = s.match(/^(.+?[.!?])(?<!\b\p{L}{1,2}\.(?=\s+\d))\s+(?!\p{Ll})(\S[\s\S]*)$/u); return (m ? [m[1], m[2]] : [s, '']).map((x, i) => i ? x : x.replace(/([^.])\.$/, '$1')); };
  // under a broken thing's title: what else is known about it, one line each. What Argus did and what to do is on his page (4.86.0)
  const more = it => [it.detail, it.told, it.also.length && `Also waiting for this drive: ${it.also.join(', ')}`, it.unsure].filter(Boolean);
  // one strong button on the page: the top row's main button is filled gold (its fix when it has one, else its way there);
  // every other row's buttons are outlined, the same size (argus.css ".need:not(.top)", the owner's call of 2026-11-17)
  const row = (n, fresh, top) => { const [first, rest] = lead(n.text), under = [rest, ...(n.item ? more(n.item) : [])].filter(Boolean);
    return `<li class="need ${n.level}${top ? ' top' : ''}${fresh ? ' fresh' : ''}" data-key="${esc(n.key)}"><span class="nmark">${n.mark}</span><div class="nb"><p><small>${esc(n.who)}${n.item?.when ? ` · ${esc(n.item.when)}` : ''}</small>${esc(first)}</p>${under.map(x => `<p class="ndetail">${esc(x)}</p>`).join('')}</div><div class="nacts">${n.item ? fixButton(n.item) : ''}<a class="go" href="${esc(n.href)}">${esc(n.label)}</a>${knownBtn(n.item)}</div></li>`; };
  // a line wraps only where a reader would expect it (no-break spaces): a " · " keeps its dot on the line before, so a wrapped
  // line never starts with "·", and a count keeps its word ("1 Steam virtual", never "1" at a line's end, 4.49.0)
  const keep = s => s.replace(/ · /g, '\u00a0· ').replace(/\b(\d+) (?=\p{L})/gu, '$1\u00a0');
  // The box under the server's band (4.86.0, the owner's three agents agreed on it): the devices, then one line for each section with
  // news, in his own order, then how many more have nothing new. A server plugin the owner lets onto Today (Edit Today) and no row
  // above has a line (Mentor's "6 cards due"), a link to its section ending in the chevron.
  const answered = e => { const s = STATUS[e.id]; return PLUGINS.some(p => p.id === e.id && p.kind === 'server') && s; };
  // what a section says after its name. One that did not answer is there too, shown or not: the heading counts it, and it is never
  // taken for one with nothing new. So is Argus while he has no answer about something (S.unseen), also beside his rows
  function says(e) {
    if (e.id === 'argus') return S.unseen?.length ? asOf(`has no answer about ${S.unseen.join(', ')}.`) : '';
    const s = answered(e); if (!s) return '';
    if (s.silent) return `didn't respond.${s.line ? ` Last said at ${clock(s.at)}: ${s.line}` : ''}`;
    return e.shown && s.line && s.news !== false ? saidBy(s, e.word) : '';
  }
  const nothingNew = e => { const s = answered(e); return !!s && e.shown && !s.silent && (!s.line || s.news === false); };
  let still = [];                          // the sections with nothing new, for the window behind the last line
  function box(list) {
    // a section with a row above has no line; but one that is silent keeps its own when that row is Argus's, about something else
    const listed = new Set(list.map(n => n.of)), own = new Set(list.map(n => n.key)), dev = devices.line();
    const all = tileList().filter(e => e.id === 'argus' || !listed.has(e.id) || STATUS[e.id]?.silent && !own.has(`needs-${e.id}`));
    still = all.filter(nothingNew);
    const lines = all.map(e => ({...e, says: says(e)})).filter(e => e.says).map(e =>
      `<a class="qline" href="${esc(e.href)}" data-id="${esc(e.id)}">${e.mark}<span class="qw"><b>${esc(e.word)}</b> <span class="qt">${esc(keep(e.says))}</span></span>${CHEVRON}</a>`);
    const late = still.map(e => STATUS[e.id]).filter(aged).map(s => s.at);      // an answer that is late: from when it is, and the line stays where it is
    if (still.length) lines.push(`<button type="button" class="qline qmore" data-today="still" aria-haspopup="dialog"><span class="qw"><b>${plural(still.length, 'more section')}</b> <span class="qt">${esc(late.length ? `Nothing new · at ${clock(Math.min(...late))}` : asOf('Nothing new'))}</span></span>${CHEVRON}</button>`);
    if (dev) lines.unshift(dev);
    return lines.length ? `<section class="news" aria-labelledby="news-h"><h2 class="sr" id="news-h">${dev ? 'Devices and sections' : 'Sections'}</h2><ul class="newslist">${lines.map(l => `<li>${l}</li>`).join('')}</ul></section>` : '';
  }
  // the server's band: its name, and one status under it, only what was looked at (S.doing, doing() in the server); a press opens the
  // rest in a window, so nothing on the page moves. The mode switch stands at its right (core.js drawModes)
  const together = xs => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
  const few = xs => xs.length <= 3 ? together(xs) : `${xs.slice(0, 3).join(', ')} and ${xs.length - 3} more`;
  const mode = () => (S.modes?.modes || []).find(m => m.id === S.modes.current), modeName = m => /mode$/i.test(m.label) ? m.label : `${m.label} mode`;
  const playing = m => !!m && modeHues(S.modes.modes)[S.modes.modes.indexOf(m)] === 'game';      // the mode the pill takes for the game's
  function status() {
    const d = S.doing || {unread: true}, m = mode();
    return d.unread ? 'Its tasks could not be read' : d.game ? ['Game running', d.paused?.length && `${few(d.paused)} paused`].filter(Boolean).join(' · ')
      : d.fixing?.length ? `Restarting ${few(d.fixing)}` : d.busy?.length ? `Running ${few(d.busy)}`
      : playing(m) ? [`${modeName(m)} on`, d.guard && 'No game running'].filter(Boolean).join(' · ') : S.modes?.current === 'unknown' ? 'No task running' : 'All quiet';
  }
  const serverName = () => S.now_name || S.modes?.name || 'The server';
  const nowBand = () => `<div class="home-server"><h2 class="now" id="server-h"><button type="button" class="nowgo" data-today="server" aria-haspopup="dialog"><b class="nowname">${esc(serverName())}</b> <span class="nowsay">${esc(live.old ? asOf(status()) : `${status()}.`)}${CHEVRON}</span></button></h2><div id="home-mode-slot"></div></div>`;
  // the two windows: what the server is doing in full, and the sections with nothing new. They open over the page, without motion
  const win = $('#todaySheet');
  const WINDOWS = {
    server() {
      const d = S.doing || {}, m = mode(), rows = [[S.modes && 'Mode', m ? `${m.label}${S.modes.since ? ` since ${since(S.modes.since)}` : ''}` : 'Not known'],
        ['Game', d.game ? 'Running' : d.guard ? 'None running' : 'Not known'], [d.paused?.length && 'Paused for the game', together(d.paused || [])], [d.unsure?.length && 'To be paused, not confirmed', together(d.unsure || [])],
        ['Running now', d.unread ? 'Not known: the tasks could not be read' : d.busy?.length ? together(d.busy) : 'No task'], [d.fixing?.length && 'Restarting', together(d.fixing || [])], [live.old && 'As it was', clock(live.since)]];
      return [serverName(), `<dl class="nowlist">${rows.filter(r => r[0]).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><a class="srow" href="${WATCH}"><span><b>See every task on ${esc(wordOf('argus'))}</b></span></a>`];
    },
    still: () => ['Nothing new', `<ul class="sheetlist">${still.map(e => `<li><a class="srow" href="${esc(e.href)}" data-id="${esc(e.id)}">${e.mark}<span><b>${esc(e.word)}</b><small>${esc(STATUS[e.id]?.line || 'Nothing to say')}</small></span></a></li>`).join('')}</ul>`
      + (role() === 'owner' ? '<button type="button" class="srow" id="todayAll">Show all sections</button>' : '')],
  };
  let opened = '';
  document.addEventListener('click', e => { const b = e.target.closest('#main [data-today]'); if (!b || $('dialog[open]')) return;
    opened = b.dataset.today; const [title, html] = WINDOWS[opened](); $('#todayH').textContent = title; $('#todayBody').innerHTML = html;
    if ($('#todayAll')) $('#todayAll').onclick = () => { win.close(); $('#findOpen').click(); };   // Search with nothing typed lists every place
    win.showModal(); $('#todayClose').focus(); });
  $('#todayClose').onclick = () => win.close();
  win.addEventListener('click', e => { if (e.target === win) win.close(); });
  win.addEventListener('close', () => { if (!$('dialog[open]')) ($(`#main [data-today="${opened}"]`) || $('#needs-h'))?.focus({preventScroll: true}); });   // the page may have been drawn again meanwhile
  let last = '';                           // the last page drawn: an unchanged page is not redrawn (focus and running fades stay)
  function draw() {
    if (here !== 'home' || todayEdit.on()) return;           // Edit Today has the page: the 15 s refresh must not draw over it
    if (modeControl?.querySelector('.holding, .hold-armed, [aria-busy="true"]')) return;
    // Edit Today pressed in More on another page comes here as <base>/#edit: it opens once (the address loses the #edit)
    if (location.hash === '#edit') { history.replaceState(null, '', location.pathname + location.search); if (role() === 'owner') return todayEdit.start(); }
    const list = needs(), asking = PLUGINS.some(p => p.kind === 'server' && (STATUS[p.id] === undefined || !STATUS[p.id]?.silent && aged(STATUS[p.id])));
    const total = needTotal();                                    // the number on the bar: every failed task, alert and section that needs him
    // parts that did not answer may need him: sections (a quiet one never does), and Argus as the summary counts him (needs_now in
    // the server). Once what shows is old, it all speaks of then
    const silent = PLUGINS.filter(p => STATUS[p.id]?.silent && !isQuiet(p.id)).length + (S.unseen?.length ? 1 : 0);
    const you = (n, one) => !live.old ? `${n} ${one ? 'needs' : 'need'} you` : `${n} needed you at ${clock(live.since)}`;
    const state = asking && !total ? 'Asking every section…'
      : [total && you(plural(total, 'thing'), total === 1), silent && `${plural(silent, 'part')} did not answer`].filter(Boolean).join(' · ') || you('Nothing', true);
    const keys = new Set(list.map(n => n.key));
    const now = role() === 'owner' && !!(S.now_name || S.modes);
    const why = role() === 'owner' && typeof S.today_problem === 'string' ? S.today_problem : '';   // today.json cannot be used
    const problem = why ? `<p class="people-problem today-problem" role="status">${esc(why)}</p>` : '';
    const rows = `<ul class="needlist">${list.map((n, i) => row(n, seen && !seen.has(n.key), i === 0)).join('')}</ul>`;
    // what needs you first, in a solid card, the server's line under it; else one band for "Nothing needs you" and that line
    // the heading takes focus from a script (tabindex -1) when the row a button was on has left: core.js landing()
    const needsPart = now && !list.length && !silent ? `<section class="needs calm" aria-labelledby="needs-h"><h2 class="state" id="needs-h" tabindex="-1">${state}</h2>${nowBand()}${rows}</section>`
      : `<section class="needs${list.length ? ' first' : ''}" aria-labelledby="needs-h"><h2 class="state${list.length ? ' bad' : ''}" id="needs-h" tabindex="-1">${state}</h2>
        ${now || list.length || asking || silent ? '' : '<p class="quiet">The realm is quiet.</p>'}
        ${rows}</section>${now ? nowBand() : ''}`;
    // rows listed while a section has not answered yet: say so under the lines (the heading says it when nothing is listed)
    const ask = asking && total ? '<p class="quiet asking">Asking every section…</p>' : '';
    const html = `<section class="home${PHONE.matches ? ' phone' : ''}" aria-label="Today">${problem}${needsPart}${box(list)}${ask}</section>`;
    if (html.replace(/ fresh/g, '') === last) { drawModes(); return; }
    const back = keepFocus();               // a redraw must not drop keyboard focus: a link, a button, the heading (core.js)
    const gone = seen && !RM.matches ? $$('#main .need[data-key]').filter(li => !keys.has(li.dataset.key)).map(li => [li, [...li.parentNode.children].indexOf(li)]) : [];
    const modeFocus = modeControl?.contains(document.activeElement) ? document.activeElement : null;
    if (modeControl) $('#modeParking').append(modeControl);
    $('#main').innerHTML = html; last = html.replace(/ fresh/g, '');
    drawModes();
    if (modeFocus?.isConnected && !modeControl.hidden) modeFocus.focus({preventScroll: true});
    const ul = $('#main .needlist');       // a met need leaves with a short fade where it stood, then is gone
    gone.forEach(([li, i]) => { li.classList.remove('fresh'); li.classList.add('leaving'); li.setAttribute('aria-hidden', 'true'); li.inert = true;
      ul.insertBefore(li, ul.children[i] || null);
      li.animate([{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'translateX(12px)'}], {duration: 200, easing: 'ease-in', fill: 'forwards'}).finished.then(() => li.remove(), () => li.remove()); });
    wireFixes();                           // the fix buttons are press-and-hold (holdConfirm), as on Watch
    sendersLook();                         // off while the server is silent; a Mark as known still waiting for its answer keeps its busy look (round-5 N2)
    back();                                // after the leaving rows went in (inert: never a twin) and the fix buttons took their labels
    if (had > 0 && !list.length) look.react('content');       // Needs you just emptied: Argus gives a slow, contented blink
    had = list.length; seen = keys;
  }
  function show() { draw(); askStatus(); }      // the 15 s refresh calls this too: draw from what we know, then ask again (it draws the answers)
  // the greeting by the viewer's clock, then the date and the weather (core.js render() puts it under the name)
  function greet() {
    const h = new Date().getHours(), wx = ($('#wxText')?.textContent || '').trim();
    return [h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening',
      new Date().toLocaleDateString([], PHONE.matches ? {weekday: 'short', month: 'short', day: 'numeric'} : {weekday: 'long', month: 'long', day: 'numeric'}) + (wx ? ` · ${wx}` : '')];   // a phone: "Mon, Nov 16", on one line
  }
  return {show, greet, draw, tileList, openList, needRank, reset: () => { last = ''; }};
})();
