// Search (docs/home.md "Search"): one window that finds a place by its name or a plain word ("approvals", "backups"), a project and
// a title in the library, and says in one line what each is. Ctrl K opens it; / goes to the room's own search field
// or its frame where there is one, else here. The owner's: a learner has two places. A part that does not answer is said, so "Nothing found"
// stands only when everything was looked at.
(() => {
  if (role() !== 'owner') { $('#findOpen').remove(); $('#moreFind').remove(); $('#pluginFind').hidden = true; return; }
  const box = $('#find'), field = $('#findField'), list = $('#findList'), MANY = 5;      // MANY: at most so many of a kind
  let places = [], at = -1, soon;                                                        // at: the chosen result
  const parts = {pages: {}, projects: {}, titles: {}};                                   // each asked for apart: its `rows` and how many there are (`total`); `asking`, `silent` (a sentence), `turn` (a late answer is dropped)
  const plain = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  // How well a row fits the words typed: each has to begin a word of its name (best), its plain words or its line. -1: one does not
  function fit(e, typed) {
    const said = [e.word, [e.own, ...(e.found_by || [])].join(' '), e.line].map(plain), found = typed.map(w => said.findIndex(ws => ws.some(x => x.startsWith(w))));
    return found.includes(-1) ? -1 : found.reduce((a, b) => a + b, 0);
  }
  const best = (rows, typed) => rows.map(e => [e, fit(e, typed)]).filter(x => x[1] >= 0).sort((a, b) => a[1] - b[1]).map(x => x[0]);

  // the sections, More's players and links, and each agent's own page of tasks on Argus
  function allPlaces() {
    const own = id => PLUGINS.find(p => p.id === id), agent = id => S.personas.find(p => p.key === id);
    return [...sections().filter(e => e.kind !== 'soon').map(e => ({...e, away: !!e.kind, found_by: WORDS[e.id]?.found_by, line: e.kind ? e.what || e.realm : WORDS[e.id]?.does || own(e.id)?.subtitle || agent(e.id)?.domain})),
      ...home.openList().filter(x => x.media && !own(x.id)).map(x => ({word: x.name, own: x.def, line: x.what, href: x.href, mark: LINK_MARK, away: true})),
      ...S.personas.filter(p => p.key !== 'argus' && !SIDE.includes(p.key) && !own(p.key)).map(p => ({word: onArgus(p.key), line: p.domain, href: url(p.key), mark: icon(p.key)}))];
  }
  // `read` makes a part's rows of the answer. A 404 is a section without this part (an older one): nothing to say about that
  async function ask(name, path, read, silent) {
    const part = parts[name], turn = part.turn = (part.turn || 0) + 1, end = to => { if (turn === part.turn) { Object.assign(part, {asking: false, rows: [], total: 0, silent: ''}, to); draw(); } };
    part.asking = true;
    try { end(read(await askServer(path, 8000))); } catch (e) { end({silent: e.status === 404 ? '' : silent}); }
  }
  const mark = id => pluginMark(PLUGINS.find(p => p.id === id)), has = id => PLUGINS.some(p => p.id === id);
  function askRooms() {
    if (!has('ariad-node')) return;
    const name = wordOf('ariad-node', 'Ariad-Node'), silent = `${name} did not answer, so its pages and projects are not here.`, of = rows => ({rows, total: rows.length});
    ask('pages', 'api/ariad-node/pages', j => of(j.pages.map(x => ({word: x.title, line: `${name} · ${x.blurb}`, href: url(`ariad-node/${encodeURIComponent(x.id)}`), mark: mark('ariad-node')}))), silent);
    ask('projects', 'api/ariad-node/tracker/all', j => of([...j.active, ...j.archive].map(x => ({word: x.name, own: x.id, href: url(`ariad-node/tracker?project=${encodeURIComponent(x.id)}`), mark: mark('ariad-node'),
      line: x.status !== 'active' ? 'In the archive' : x.next_step ? `Next: ${x.next_step}` : 'No next step yet'}))), silent);
  }
  // the titles for the words as they stand now, asked for when the typing rests
  function askTitles() {
    const words = field.value.trim(), part = parts.titles; clearTimeout(soon);
    Object.assign(part, {turn: (part.turn || 0) + 1, rows: [], total: 0, silent: '', asking: !!plain(words).length && has('memory')});
    if (part.asking) soon = setTimeout(ask, 200, 'titles', `api/memory/library/catalog?title=${encodeURIComponent(words)}`, j => ({total: j.total, rows: j.sources.map(x => ({word: x.title, line: x.collection, href: url(`memory?source=${encodeURIComponent(x.id)}`), mark: mark('memory')}))}),
      `${wordOf('memory', 'Mnemosyne')} did not answer, so no titles are here.`);
  }

  const options = () => $$('[role=option]', list);
  function choose(i, show) {
    at = i; options().forEach((o, n) => { o.classList.toggle('on', n === i); o.setAttribute('aria-selected', n === i); });
    const o = options()[i]; if (o) field.setAttribute('aria-activedescendant', o.id); else field.removeAttribute('aria-activedescendant');
    if (show) o?.scrollIntoView({block: 'nearest'});
  }
  const option = e => `<a class="srow" role="option" tabindex="-1" href="${esc(e.href)}"${e.away ? ' rel="noopener noreferrer"' : ''}>${e.mark}<span><b>${esc(e.word)}</b><small>${esc(e.line)}</small>${e.away ? '<span class="sr">, opens another page</span>' : ''}</span></a>`;
  // nothing typed: every place, so that it can be read what each is for
  function draw() {
    const typed = plain(field.value), {pages, projects, titles} = parts, chosen = options()[at]?.href, all = [...places, ...(pages.rows || [])];
    const few = rows => ({total: rows.length, rows: rows.slice(0, MANY)});
    const groups = (typed.length ? [['Places', few(best(all, typed))], ['Projects', few(best(projects.rows || [], typed))], ['Books and papers', {total: titles.total, rows: titles.rows.slice(0, MANY)}]]
      : [['Places', {total: all.length, rows: all}]]).filter(([, g]) => g.rows.length);
    if (put(list, groups.map(([name, g], i) => `<div role="group" aria-labelledby="find-${i}"><h3 role="presentation" id="find-${i}">${name}${g.total > g.rows.length ? ` · ${g.rows.length} of ${g.total}` : ''}</h3>${g.rows.map(option).join('')}</div>`).join(''))) options().forEach((o, i) => { o.id = `find-o${i}`; });
    choose(Math.max(0, options().findIndex(o => o.href === chosen))); field.setAttribute('aria-expanded', !!groups.length);
    const n = groups.reduce((t, [, g]) => t + g.total, 0), asked = Object.values(parts), silent = [...new Set(asked.map(p => p.silent).filter(Boolean))];
    const text = [!typed.length ? 'Type a name or a plain word, like backups or approvals.' : n ? `${n} found.` : asked.some(p => p.asking) ? 'Looking…' : silent.length ? '' : `Nothing found for “${field.value.trim()}”.`, ...silent].filter(Boolean).join(' ');
    if ($('#findSay').textContent !== text) $('#findSay').textContent = text;
  }
  function open() {
    if ($('dialog[open]')) return;
    field.value = ''; at = -1; places = allPlaces(); askRooms(); askTitles(); draw(); box.showModal(); field.focus(); list.scrollTop = 0;
  }
  field.addEventListener('input', () => { at = -1; askTitles(); draw(); list.scrollTop = 0; });
  field.addEventListener('keydown', e => {
    const n = options().length, step = {ArrowDown: 1, ArrowUp: -1}[e.key]; if (e.isComposing || !n) return;
    if (step) { e.preventDefault(); choose((at + step + n) % n, true); }
    else if (e.key === 'Enter') { e.preventDefault(); options()[at].click(); }
  });
  list.addEventListener('pointermove', e => { const i = options().indexOf(e.target.closest('[role=option]')); if (i >= 0 && i !== at) choose(i); });
  list.addEventListener('click', e => { if (e.target.closest('a') && !(e.ctrlKey || e.metaKey || e.shiftKey)) box.close(); });   // the page the browser keeps for Back has it closed
  box.addEventListener('click', e => { if (e.target === box) box.close(); });            // the dimmed area around it
  $('#findClose').onclick = () => box.close();
  $('#findOpen').onclick = $('#pluginFind').onclick = open;
  $('#findMore').onclick = () => { $('#moreSheet').close(); open(); };
  const FIELD = 'input:not([type=checkbox],[type=radio],[type=range],[type=button],[type=submit]),textarea,select,[contenteditable]:not([contenteditable=false])';
  // on window: after every section's own keys, so a section that has a use for / keeps it (it prevents the default). A section that is a
  // frame (a game, the library) has keys this page never hears: / hands it the keyboard
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    const held = e.ctrlKey || e.metaKey;
    if (held && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); }
    else if (!held && e.key === '/' && !$('dialog[open]') && !e.target.closest?.(FIELD)) {
      e.preventDefault(); const own = $$('#main input[type=search],#main iframe').find(i => i.offsetParent && !i.disabled); own ? own.focus() : open(); }
  });
})();
