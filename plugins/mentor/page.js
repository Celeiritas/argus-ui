// Mentor: learn the code you build. Lessons (teach -> drills, explain cards, terms) + plain decks,
// spaced repetition, typed answers, a hint ladder, calibration. See docs/mentor.md.
// 4.38: Today is the first view (Who is studying?, one button "Study 10 minutes", pinned tracks, the week, the shelf);
// questions come first and their teaching is the feedback; on a phone a card is thought, revealed and rated.
// A bundled server plugin (docs/leafy-plugin.md): LeafyGrove loads this script and page.css on the Mentor section only.
// It is first-party code, so besides the plugin api it uses LeafyGrove's page helpers ($, $$, esc, url, toast).
(() => {
  let ROOT = null;                            // the section's content area, from show(el)
  let FX = null;                              // LeafyGrove's shared effects (api.fx); null on a LeafyGrove older than 4.18
  let ARGUS = null;                           // Argus's reactions (api.argus); null on a LeafyGrove older than 4.20
  let API = null;                             // the plugin api from show(), kept for a redraw after "change" (who is studying)
  const M = {deck: null, view: 'today', card: null, t0: 0, result: null, shown: false, decks: [], modules: [], stats: null,
             hints: 0, reflections: [], idle: null, step: 0, notes: [], session: {answered: 0, right: 0, missed: []}, replay: [],
             last: null, again: null,       // last: this session's last rating (Ctrl+Z undoes it); again: the card an undo brought back
             learner: null, people: null, today: null, timed: null, count: 0};   // 4.38: who, Today, the 10-minute session, cards asked
  try { M.deck = localStorage.getItem('mentor-deck') || null; const v = localStorage.getItem('mentor-view'); M.view = v === 'modules' || v === 'practice' ? v : 'today';
    M.learner = localStorage.getItem('mentor-learner') || null; } catch (e) {}
  const save = (k, v) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch (e) {} };
  const stored = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  // the person studying (the "Who is studying?" picker, remembered on this device) goes with every request; the server
  // ignores it for a learner, who always studies as herself
  const who = p => M.learner ? p + (p.includes('?') ? '&' : '?') + 'learner=' + encodeURIComponent(M.learner) : p;
  // 4.74.8: requests go through the plugin api (api.get / api.post, as Memory's do), which answers {ok, status, data} and never
  // throws. answer() keeps the shape Mentor's callers expect: the server's JSON, always with ok: false when the status was an
  // error (a 500 whose body forgot to say so no longer reads as success), and a throw only when nothing usable came back
  // (no answer, or a page that is not JSON, such as a gateway's error page), which each caller turns into "Couldn't reach Mentor".
  const answer = r => {
    if (!r || r.data == null || typeof r.data !== 'object') throw new Error(r && r.status ? `Mentor answered ${r.status} without JSON` : 'Mentor did not answer');
    return r.ok ? r.data : {...r.data, ok: false};
  };
  const get = async p => answer(await API.get(who(p)));
  const send = async (p, body) => answer(await API.post(p, M.learner ? {...body, learner: M.learner} : body));
  const studying = () => M.view === 'practice' || M.view === 'session';
  // answer modes (4.38): "think it, reveal it, rate it" is the default on a phone for cards answered in words; typing is
  // one tap away and stays the default on a wide screen. The choice is remembered on this device
  const REVEAL = ['define', 'explain', 'predict', 'write'];
  const answerMode = () => stored('mentor-answer') || (matchMedia('(max-width: 600px)').matches ? 'think' : 'type');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  // one idea per screen: about 80 words before an action; the rest behind "More"
  const brief = (t, n = 80) => {
    const s = String(t || ''); if (s.includes('```') || words(s) <= n) return rich(s);
    const paras = s.split(/\n{2,}/).filter(x => x.trim()); let head = [], w = 0;
    for (const x of paras) { if (head.length && w + words(x) > n) break; head.push(x); w += words(x); }
    if (w > n) head = [head[0].split(/\s+/).slice(0, n - 20).join(' ') + ' …'];
    return rich(head.join('\n\n')) + `<details class="more"><summary>More</summary>${rich(w > n ? s : paras.slice(head.length).join('\n\n'))}</details>`;
  };
  // shown in Anki's order, keys 1-4 left to right; value = FSRS rating (1 Again ... 4 Easy)
  const RATES = [[1, 'Again', "I couldn't recall it"], [2, 'Hard', 'Right, but hard'], [3, 'Good', 'Right on my own'], [4, 'Easy', 'Effortless']];
  const CONF = [[1, 'Guessing'], [2, 'Unsure'], [3, 'Fairly sure'], [4, 'Certain']];
  const TYPES = {'pre-mortem': 'Find the bug', 'trade-off': 'Why this design', 'hci-bridge': 'Human factors link'};
  const SUMMARY = [['schematic_mental_model', 'The big picture'], ['design_rules_heuristics', "Why it's built this way"], ['hard_rules_invariants', 'Rules that must always hold'], ['hci_human_factors_bridge', 'Human factors link']];
  const LEARN = ['orientation', 'teach', 'level0', 'preread'];
  const IDLE = {drill: 45, term: 30, explain: 90, define: 60, predict: 60, trace: 60, parsons: 60, write: 120};   // seconds without a keystroke before the Hint button pulses
  const ROLE = {predict: 'Predict the output', trace: 'Trace the values', parsons: 'Put the lines in order', write: 'Write the code'};   // 4.32 card roles
  const LOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
  const BLANK = /\{\{\s*BLANK(?:_(\d+))?\s*\}\}/g;
  const back = d => d < 1 / 24 ? `${Math.max(1, Math.round(d * 1440))} min` : d < 1 ? `${Math.round(d * 24)} hour${Math.round(d * 24) === 1 ? '' : 's'}` : `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'}`;
  const verb = (v, previews) => v === 1 && previews && previews[1] != null ? `Run again in ${back(previews[1])}` : 'Save and continue';     // Again's time from the server: 1 min on a new card, 10 min after a lapse
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const words = s => (s.match(/[\p{L}\p{N}_']+/gu) || []).length;      /* 4.55: any script's letters count */
  const typing = el => !!el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|search|number|email|url)$/.test(el.type)) || el.isContentEditable);
  // a time in the past, in words ("5 min ago", "yesterday", "Mon, Nov 9")
  function ago(ts) { if (!ts) return ''; const m = (Date.now() - ts * 1000) / 60000, d = new Date(ts * 1000), y = new Date(); y.setDate(y.getDate() - 1);
    return m < 2 ? 'just now' : m < 60 ? `${Math.round(m)} min ago` : d.toDateString() === new Date().toDateString() ? 'today' : d.toDateString() === y.toDateString() ? 'yesterday'
      : d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'}); }
  function calText(c) { if (c == null) return 'not enough answers yet'; if (c > .15) return 'running overconfident'; if (c < -.15) return 'running underconfident'; return 'well calibrated'; }
  function when(ts) { if (!ts) return ''; const d = new Date(ts * 1000), m = (ts * 1000 - Date.now()) / 60000; return m < 60 ? `in ${Math.max(1, Math.round(m))} min` : m < 1440 ? `at ${d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}` : d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'}); }
  // text from a lesson: paragraphs, `inline code` and ```fenced``` blocks; escaped first, so nothing in it becomes markup
  const inline = s => s.replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  const rich = t => esc(t).split(/```[\w-]*\n?([\s\S]*?)```/).map((part, i) => i % 2 ? `<pre class="code"><code>${part.replace(/\n$/, '')}</code></pre>`
    : part.split(/\n{2,}/).filter(p => p.trim()).map(p => `<p>${inline(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')).join('');
  // where the code is: only its last part (the function), never folders or file names; the Lessons view lists the files
  // the function on the card; the whole path (folder, file, function) waits in a closed "In your project" drawer (4.55)
  const crumb = s => {
    const parts = (s || '').split(/\s*(?:->|→|›)\s*/).filter(Boolean), x = parts[parts.length - 1];
    const fn = x && !/\.(?:py|js|mjs|ts|rs|css|json|sh|md|html|ya?ml|toml|txt)$/i.test(x) ? `<p class="crumb"><span class="sr">Where in the code: </span><span>${inline(esc(x))}</span></p>` : '';
    return fn + (parts.length > 1 ? `<details class="where"><summary>In your project</summary><ol class="path">${parts.map(p => `<li><code>${inline(esc(p))}</code></li>`).join('')}</ol></details>` : '');
  };
  // code to read with its line numbers (predict and trace cards name lines); lines wrap and keep their indent
  const codeLines = code => `<ol class="lines static" aria-label="The code, ${plural(code.split('\n').length, 'line')}">${code.split('\n').map((l, i) => `<li><span class="line"><span class="n" aria-hidden="true">${i + 1}</span><code>${esc(l) || ' '}</code></span></li>`).join('')}</ol>`;
  // one Parsons line: its code, then Up and Down (44 px each); k is its place in the card's mixed list, never its right place
  const parsonsRow = (l, k) => `<li data-k="${k}"><code>${esc(l) || ' '}</code><span class="pbtns"><button type="button" class="pup" aria-label="Move up: ${esc(l.trim())}">↑ Up</button><button type="button" class="pdown" aria-label="Move down: ${esc(l.trim())}">↓ Down</button></span></li>`;
  // a card's title: short text is the heading; a sentence goes under a short heading as text, so no heading runs two lines
  const title = (t, short) => t.length <= 60 ? `<h3 id="qprompt">${inline(esc(t))}</h3>` : `<h3>${esc(short)}</h3><div class="prompt" id="qprompt">${rich(t)}</div>`;
  const kindLabel = c => ROLE[c.kind] ? ROLE[c.kind] + (c.check ? ' · module check' : '') : (c.check ? 'Module check · ' : '') + kindLabel0(c);
  const kindLabel0 = c => c.kind === 'drill' ?`Code drill · level ${c.level} of 3: ${c.level_name.toLowerCase()}` : c.kind === 'explain' ? (TYPES[(c.type || '').toLowerCase()] || 'Explain it')
    : c.kind === 'term' ? `Term${c.category ? ' · ' + c.category : ''}` : c.kind === 'teach' ? `Teach${c.category ? ' · ' + c.category : ''}` : c.kind === 'level0' ? 'Worked example · read it line by line'
    : c.kind === 'preread' ? `Before ${(TYPES[(c.type || '').toLowerCase()] || 'the explain card').toLowerCase().replace('find the bug', 'the bug hunt')}` : c.kind === 'orientation' ? 'Orientation · one screen before the cards' : '';
  // the verdict after an answer: one band in one place, an icon and a word as well as the colour (never colour alone)
  const ICON = {ok: '<circle cx="12" cy="12" r="10"/><path d="M7 12.5l3.2 3.2L17 9"/>', part: '<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>',
    bad: '<circle cx="12" cy="12" r="10"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>', shown: '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/>'};
  const WORD = {ok: 'Correct', part: 'Partly right', bad: 'Not quite', shown: ''};
  const tone = (cov, shown) => shown ? 'shown' : cov >= .99 ? 'ok' : cov > 0 ? 'part' : 'bad';
  const verdict = (kind, title, body) => `<div class="verdict ${kind}" role="status"><p class="vt" id="rhead" tabindex="-1"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[kind]}</svg>`
    + `<span>${WORD[kind] ? `<b>${WORD[kind]}</b>${title ? ' · ' : ''}` : ''}${title}</span></p>${body || ''}</div>`;
  // a long model answer: its first paragraph; the rest (evidence, notes, sources) one click away
  const answerBlock = t => {
    const parts = String(t || '').includes('```') ? [String(t || '')] : String(t || '').split(/\n{2,}/).filter(x => x.trim());
    return `<div class="model">${rich(parts[0] || '')}</div>` + (parts.length > 1 ? `<details class="more"><summary>Show the full answer and sources</summary><div class="model">${rich(parts.slice(1).join('\n\n'))}</div></details>` : '');
  };
  const need = (el, msg) => { const at = el.closest('p') || el; let m = at.parentElement.querySelector('.needmsg'); if (!m) { m = document.createElement('p'); m.className = 'needmsg'; m.setAttribute('role', 'alert'); at.after(m); }
    m.textContent = msg; el.focus(); el.oninput = (f => e => { m.remove(); el.oninput = f; if (f) f(e); })(el.oninput); };
  const sourceName = c => c.module || (M.decks.find(d => d.id === c.deck) || {}).name || c.deck;
  const moduleOf = id => M.modules.find(m => m.id === id);
  // 4.58: the chosen topic went on the shelf (here on Today, or elsewhere since the last visit): study Everything, mixed,
  // so the picker drops the shelf's lessons instead of keeping one of them (and its group headings) in view.
  // A group counts as shelved when every lesson in it (and in its submenus) is.
  function onShelf(id) {
    const off = new Set((M.stats || {}).shelved || []);
    if (!id || off.has(id)) return !!id;
    if (!id.startsWith('group:')) return false;
    const g = id.slice(6), ms = M.modules.filter(m => m.project === g || (m.project || '').startsWith(g + ' › '));
    return ms.length > 0 && ms.every(m => off.has(m.id));
  }
  function leaveShelf() { if (onShelf(M.deck)) { M.deck = null; save('mentor-deck', null); } }
  const isLearn = c => LEARN.includes(c.kind);
  const LEAVES = {colors: ['#9BAA6A', '#B7C47E', '#7E8C52'], shape: 'leaf', n: 9, spread: 34, size: [4, 7], fall: 12, ms: 650};   // Athena's olive

  async function show(el, api) {
    ROOT = el; API = api; FX = api && api.fx || null; ARGUS = api && api.argus || null;                     // called once; there is no refresh(), so Mentor keeps its own state
    try { M.people = await get('learners'); } catch (e) { M.people = null; }
    // Mentor refuses this person right now (the list of people cannot be read): say its own sentence, nothing else (4.38)
    if (M.people && M.people.ok === false) {
      ROOT.innerHTML = `<section class="persona practice mentor" aria-label="Mentor"><div class="panel done" role="status"><p class="kicker">Not available right now</p>
        <p class="coach" id="mrefused">${esc(M.people.msg || 'Mentor cannot open your lessons right now.')}</p></div></section>`;
      return;
    }
    if (M.people && M.learner && (M.people.role !== 'owner' || !M.people.people.some(x => x.id === M.learner))) { M.learner = null; save('mentor-learner', null); }
    const [{decks}, s] = await Promise.all([get('decks'), get('stats')]);
    M.decks = decks; M.stats = s; M.modules = s.modules || [];
    if (M.deck && !decks.some(d => d.id === M.deck) && !moduleOf(M.deck)) M.deck = null;
    leaveShelf();
    ROOT.innerHTML = `<section class="persona practice mentor" aria-label="Mentor">
      <div class="who" id="mwho"></div>
      <div class="mbar"><div class="views" role="group" aria-label="View">
          <button type="button" data-view="today" aria-pressed="${M.view === 'today'}">Today</button>
          <button type="button" data-view="practice" aria-pressed="${M.view === 'practice'}">Study</button>
          <button type="button" data-view="modules" aria-pressed="${M.view === 'modules'}">Lessons</button></div>
        <div class="pick"><label for="mdeck">Topic</label><select id="mdeck"></select></div></div>
      <p class="mstats" id="mstats" aria-live="polite"></p>
      <details class="msettings"><summary>Study settings</summary>
        <label class="check"><input type="checkbox" data-sends id="mbury" ${(s.settings || {}).bury !== false ? 'checked' : ''}> Hide a card's siblings until tomorrow</label>
        <p class="help">Siblings are cards made from the same note of a course. After you answer one, the others wait until tomorrow, so one doesn't give the next away.</p>
        <label class="check"><input type="checkbox" data-sends id="mfirst" ${(s.settings || {}).teach_first ? 'checked' : ''}> Show a lesson's reading cards before its questions</label>
        <p class="help">Off: a question comes first and its lesson card is the feedback, or tap "Teach me first". On: the older order, reading before every question.</p></details>
      <div class="tbar" id="mtime" hidden><div class="tfill" role="progressbar" aria-label="Time studied" aria-valuemin="0" aria-valuemax="10" aria-valuenow="0"><span></span></div><p class="tleft" id="mtleft" aria-live="polite"></p></div>
      <div id="mpanel"></div></section>`;
    whoLine(); fillPicker();
    $('#mfirst').onchange = async e => {
      let r; try { r = await send('settings', {teach_first: e.target.checked}); } catch (x) { r = {ok: false}; }
      if (!r.ok) { e.target.checked = !e.target.checked; return toast("Couldn't save that setting. Check that the server is on, then try again."); }
      toast(r.settings.teach_first ? 'Reading cards now come before their questions.' : 'Questions now come first; the lesson card is the feedback.'); if (M.view === 'practice') next();
    };
    $('#mbury').onchange = async e => {
      let r; try { r = await send('settings', {bury: e.target.checked}); } catch (x) { r = {ok: false}; }
      if (!r.ok) { e.target.checked = !e.target.checked; return toast("Couldn't save that setting. Check that the server is on, then try again."); }
      e.target.checked = r.settings.bury; toast(r.settings.bury ? 'Siblings now wait until tomorrow.' : 'Siblings now come up the same day.'); stats();
    };
    $('#mdeck').onchange = e => { M.replay = []; M.deck = e.target.value || null; save('mentor-deck', M.deck); if (M.view !== 'practice') setView('practice'); else next(); };
    $('#mwho').onclick = e => { const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'whoBtn') { const l = $('#whoList'), open = l.hidden; l.hidden = !open; b.setAttribute('aria-expanded', open); if (open) ($('button[aria-current="true"]', l) || $('button', l)).focus(); return; }
      if (b.dataset.who) pickWho(b.dataset.who); };
    $$('.views button').forEach(b => b.onclick = () => setView(b.dataset.view));
    setView(M.view);
  }
  function fillPicker() {
    const opt = (id, n) => `<option value="${esc(id)}" ${(M.deck || '') === id ? 'selected' : ''}>${esc(n)}</option>`;
    const learning = m => m.locked ? ' (locked)' : m.to_learn ? ` (learning ${m.learn.length - m.to_learn}/${m.learn.length})` : '';
    // Submenus (4.22.0): a lesson whose project reads "MENU › Sub" goes in its own group, which starts with "Study all of
    // it" (and the menu gets one "Study all" for every submenu under it); other lessons stay in Lessons, as before.
    // 4.57: lessons on the shelf stay out (the chosen one stays, so the picker never lies; since 4.58 leaveShelf() moves a
    // chosen topic that went on the shelf to Everything, so that is only a lesson opened from Lessons); a plain project gets its own
    // group too, "Study all" first, and lessons go in number order ("2. \u2026" before "10. \u2026"), named without the project.
    const SEP = ' \u203a ', off = new Set((M.stats || {}).shelved || []), byName = (a, b) => a.name.localeCompare(b.name, undefined, {numeric: true});
    const mods = M.modules.filter(m => !off.has(m.id) || m.id === M.deck).sort(byName);
    const plain = mods.filter(m => !(m.project || '').includes(SEP));
    const subs = [...new Set(mods.map(m => m.project || '').filter(p => p.includes(SEP)))].sort();
    const roots = [...new Set(subs.map(p => p.split(SEP)[0]))];
    const projects = [...new Set(plain.map(m => m.project).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, {numeric: true}));
    const loose = plain.filter(m => !m.project), decks = M.decks.filter(d => !off.has(d.id) || d.id === M.deck);
    $('#mdeck').innerHTML = opt('', 'Everything, mixed') +
      roots.map(r => `<optgroup label="${esc(r)}">${opt('group:' + r, 'Study all of ' + r)}</optgroup>` +
        subs.filter(p => p.split(SEP)[0] === r).map(p => `<optgroup label="${esc(p)}">${opt('group:' + p, 'Study all: ' + p.split(SEP).slice(1).join(SEP))}` +
          mods.filter(m => m.project === p).map(m => opt(m.id, m.name + learning(m))).join('') + '</optgroup>').join('')).join('') +
      projects.map(p => { const ls = plain.filter(m => m.project === p);
        return `<optgroup label="${esc(p)}">${ls.length > 1 ? opt('group:' + p, 'Study all of ' + p) : ''}${ls.map(m => opt(m.id, m.name + learning(m))).join('')}</optgroup>`; }).join('') +
      (loose.length ? `<optgroup label="Lessons">${loose.map(m => opt(m.id, m.name + learning(m))).join('')}</optgroup>` : '') +
      (decks.length ? `<optgroup label="Decks">${decks.map(d => opt(d.id, d.name)).join('')}</optgroup>` : '');
  }
  // "Who is studying? Owner One · change": the owner picks any person in the people file (remembered on this device);
  // a learner sees her own name and no picker; with nobody but the owner (no people file) the line is left out
  function whoLine() {
    const P = M.people, el = $('#mwho'); if (!P || !el) return;
    const ps = P.people || [], cur = ps.find(x => x.id === (M.learner || P.me)) || {name: 'You'};
    if (P.role === 'owner' && ps.length < 2) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = `<p class="wholine"><span>Who is studying?</span> <b>${esc(cur.name)}</b>${P.role === 'owner' ? ` <span aria-hidden="true">·</span> <button type="button" class="link" id="whoBtn" aria-expanded="false" aria-controls="whoList">change<span class="sr"> who is studying</span></button>` : ''}</p>
      ${P.role === 'owner' ? `<ul class="wholist" id="whoList" hidden aria-label="Who is studying?">${ps.map(x => `<li><button type="button" data-who="${esc(x.id)}" aria-current="${x.id === (M.learner || P.me)}">${esc(x.name)}${x.id === P.me ? ' <small>(you)</small>' : ''}</button></li>`).join('')}</ul>` : ''}
      ${P.problem ? `<p class="needmsg">${esc(P.problem)}</p>` : ''}`;
  }
  function pickWho(id) {
    M.learner = id === M.people.me ? null : id; save('mentor-learner', M.learner);
    M.deck = null; save('mentor-deck', null); M.replay = []; M.timed = null; M.last = null; M.session = {answered: 0, right: 0, missed: []};
    show(ROOT, API).then(() => { toast(`${(M.people.people.find(x => x.id === id) || {}).name || 'You'} is studying now.`); setView('today'); });
  }
  function setView(v) {
    if (v !== 'session') stopTimer();
    M.view = v; M.replay = []; save('mentor-view', v === 'modules' || v === 'practice' ? v : null);
    $$('.views button').forEach(b => b.setAttribute('aria-pressed', b.dataset.view === (v === 'session' ? 'today' : v)));    // a session belongs to Today
    // the picker and the counts belong to Study and Lessons (as before), the settings to Study; Today and a session have their own
    const pick = $('.pick'), ms = $('#mstats'), st = $('.msettings');
    if (pick) pick.hidden = v === 'today' || v === 'session'; if (ms) ms.hidden = v === 'today' || v === 'session'; if (st) st.hidden = v !== 'practice';
    v === 'modules' ? modulesView() : v === 'today' ? todayView() : next();
  }
  async function stats() {
    let s; try { s = await get('stats' + (M.deck ? '?deck=' + encodeURIComponent(M.deck) : '')); } catch (e) { return false; }   // 4.74.4: the counts wait for the next card
    if (!s || !s.modules) return false;
    M.stats = s; M.modules = s.modules || M.modules; fillPicker();
    const m = M.deck && moduleOf(M.deck), read = m ? m.learn.filter(l => l.seen).length : 0, all = m ? m.learn.length : 0;
    $('#mstats').innerHTML = (m && all ? `<span class="lp"><span class="lpbar" role="progressbar" aria-label="Lesson cards read" aria-valuemin="0" aria-valuemax="${all}" aria-valuenow="${read}"><span style="width:${Math.round(100 * read / all)}%"></span></span><span>${read} of ${all} lesson cards read</span></span>` : '')
      + `<span>${s.learn ? `<b>${s.learn}</b> to learn · ` : ''}<b>${s.due}</b> due · <b>${s.new}</b> new${s.steps ? ` · <b>${s.steps}</b> back later today` : ''}${s.checks ? ` · <b>${s.checks}</b> module check question${s.checks === 1 ? '' : 's'}` : ''}</span>`;
    return true;
  }
  // 4.74.4: the server did not answer (a phone between networks, the server restarting): one panel with Try again, never a
  // dead end. Before, a lost request for the next card left the rated card on screen with a Save and continue that did nothing.
  // Focus goes to Try again (unless it had left Mentor's part of the page), so Enter tries again; the sentence is its description.
  // A refusal with its own sentence (the server answered "no") says that sentence instead.
  function unreachable(retry, msg) {
    clearIdle(); const a = document.activeElement, mine = !a || a === document.body || ROOT.contains(a);   // focus elsewhere (moved on) stays there
    $('#mpanel').innerHTML = `<div class="panel done" id="offpanel"><p class="kicker">${msg ? 'Not available right now' : 'Not reached'}</p><h2 class="lesson-title">${msg ? 'Mentor could not answer' : "Couldn't reach Mentor"}</h2>
      <p class="coach" id="offline">${msg ? esc(msg) : 'Check that the server is on and this device is online, then try again.'} What you saved is kept.</p>
      <div class="row"><button type="button" class="primary" id="retry" aria-describedby="offline">Try again</button></div></div>`;
    $('#retry').onclick = () => { $('#retry').setAttribute('aria-busy', 'true'); $('#retry').textContent = 'Trying again…'; retry(); };
    if (mine) $('#retry').focus();
  }
  const clearIdle = () => { if (M.idle) clearTimeout(M.idle); M.idle = null; };

  /* ----- one card: ask ----- */
  async function next(extra) {
    if (!studying()) return;
    clearIdle(); if (M.view === 'practice') stats();
    const seq = M.seq = (M.seq || 0) + 1;         // two quick picker changes: only the last request may draw
    const S = M.view === 'session' ? M.timed : null;
    const back = S && M.restore; M.restore = null;    // 4.56: a resumed session first asks its saved card again
    if (back && !M.again) { let r = null; try { r = await get('next?replay=' + encodeURIComponent(back.card)); } catch (e) {}
      if (seq !== M.seq || !studying()) return;
      if (!r || r.ok === false) { M.restore = back; return unreachable(() => next(extra), r && r.msg); }   // 4.74.6: the saved card (and its typed text) waits for Try again
      if (r.card) { M.again = r.card; M.typed = back.text; } }
    const again = M.again; M.again = null;
    const replaying = !again && M.replay.length > 0, replayId = replaying ? M.replay[0] : null;
    // a timed session ends between cards: the time is up (the card on screen was finished) and no "5 more" are left
    if (S && !again && !replaying && S.done && S.more <= 0) return summary();
    let r;
    try {
      r = again ? {card: again} : replaying ? await get('next?replay=' + encodeURIComponent(replayId))
        : S ? await get('next?session=1' + (S.early ? '&extra=1' : '') + (S.reviewOnly ? '&reviews=1' : ''))
        : await get('next?' + (M.deck ? 'deck=' + encodeURIComponent(M.deck) + '&' : '') + (extra ? 'extra=1' : ''));
    } catch (e) { r = null; }
    if (seq !== M.seq || !studying()) return;
    if (!r || r.ok === false) return unreachable(() => next(extra), r && r.msg);     // the mistake to replay stays first in line
    if (replaying) M.replay.shift();
    if (S && !r.card) return summary(true);
    if (S && S.done && !replaying && !again) S.more--;
    M.card = r.card; if (M.card) M.card.replaying = replaying; M.result = null; M.hints = 0; M.reflections = []; M.step = 0; M.notes = [];
    if (!M.card && r.locked) {          // a course lesson that waits for others (4.32): say which, and where to go instead
      const shelved = /on the shelf/.test(r.locked);     // 4.38: a track on the shelf answers the same way, with its own words
      $('#mpanel').innerHTML = `<div class="panel done"><p class="kicker">${shelved ? 'On the shelf' : 'Locked'}</p><h2 class="lesson-title">${shelved ? 'This track is resting on the shelf' : `${esc((moduleOf(M.deck) || {}).name || 'This lesson')} isn't open yet`}</h2>
        <p class="coach lockline">${LOCK}<span>${esc(r.locked)}</span></p><div class="row"><button type="button" class="primary" id="toMods">Go to lessons</button></div></div>`;
      $('#toMods').onclick = () => setView('modules'); $('#toMods').focus(); return;
    }
    if (!M.card) {
      const t = M.session, miss = [...new Set(t.missed)];
      $('#mpanel').innerHTML = `<div class="panel done"><p class="kicker">All caught up</p>
        <h2 class="lesson-title">${t.answered ? `This session: ${plural(t.answered, 'card')} answered, ${t.right} right.` : 'Nothing is due here.'}</h2>
        <p class="coach">${r.next_due ? `The next card comes back ${when(r.next_due)}. ` : ''}Spacing reviews out is what makes them stick, so stopping here is a good choice.</p>
        <div class="row">${miss.length ? `<button type="button" class="primary" id="replay">Replay your ${plural(miss.length, 'mistake')}</button>` : ''}<button type="button" id="ahead">Practise ahead</button><button type="button" id="toMods">Go to lessons</button></div></div>`;
      if (miss.length) $('#replay').onclick = () => { M.replay = miss; t.missed = []; next(); };
      $('#ahead').onclick = () => next(true); $('#toMods').onclick = () => setView('modules'); return;
    }
    const c = M.card;
    if (isLearn(c)) { if (S) saveSession(); return learnCard(c); }
    if (!replaying && !again) M.count++;
    const mod = moduleOf(c.deck), big = mod && mod.summary && mod.summary.schematic_mental_model;
    c.think = REVEAL.includes(c.kind) && answerMode() === 'think' && !M.typed;     /* 4.56: text typed before a reload comes back in a box */
    // fewer steps per card (4.38): "How sure are you?" on every fifth card, or on every card of a track that asks for it
    const askConf = c.ask_confidence || M.count %((M.today && M.today.confidence_every) || 5) === 0;
    const teachBtn = c.teach_id && !c.replaying ? `<button type="button" class="link" id="teachBtn" aria-controls="teachbox" aria-expanded="false">Teach me first</button>` : '';
    const head = `<p class="deckname">${esc(sourceName(c))}${kindLabel(c) ? ` · <span class="kind">${esc(kindLabel(c))}</span>` : ''}${c.reps ? '' : ' · new card'}</p>${crumb(c.breadcrumb)}
      ${big && c.kind !== 'term' ? `<details class="big"><summary>Show the big picture of this lesson</summary>${rich(big)}</details>` : ''}<div id="teachbox" aria-live="polite"></div>`;
    const conf = askConf ? `<fieldset><legend>How sure are you?</legend><div class="seg">${CONF.map(([v, n]) => `<label><input type="radio" name="conf" value="${v}">${n}</label>`).join('')}</div></fieldset>` : '';
    const swap = REVEAL.includes(c.kind) ? `<button type="button" class="link" id="modeBtn">${c.think ? 'Type my answer instead' : 'Think it, then reveal'}</button>` : '';
    const go = c.think ? `<div class="row"><button type="submit" class="primary" id="checkBtn" data-sends>Show the answer</button><button type="button" id="hintBtn" data-sends aria-describedby="hinthelp">Show a hint</button></div>
      <p class="links">${swap}${teachBtn}</p>
      <p class="help" id="hinthelp">Say the answer to yourself first, then show it and rate how well you knew it. <kbd>Space</kbd> shows the answer.</p><div id="hints" aria-live="polite"></div>`
      : `<div class="row"><button type="submit" class="primary" id="checkBtn" data-sends>Check answer</button><button type="button" id="hintBtn" data-sends aria-describedby="hinthelp">Show a hint</button></div>
      ${swap || teachBtn ? `<p class="links">${swap}${teachBtn}</p>` : ''}
      <p class="help" id="hinthelp">A hint lowers the rating Mentor suggests; the answer counts as a blank. <kbd>Alt</kbd>+<kbd>H</kbd> opens the next hint; <kbd>Esc</kbd> leaves the answer box, then <kbd>Space</kbd> shows the answer.</p><div id="hints" aria-live="polite"></div>`;
    let body;
    if (c.think) {                            // think it, reveal it, rate it: the question alone, no box to type in
      body = c.kind === 'predict' ? `<div class="prompt question" id="qprompt">${brief(c.prompt)}</div>${codeLines(c.code)}`
        : `<div class="prompt question" id="qprompt">${brief(c.prompt)}</div>`;
    } else if (c.kind === 'drill' && c.level < 3) {
      const nums = [...new Set([...c.code.matchAll(BLANK)].map(m => +(m[1] || 1)))].sort((a, b) => a - b), done = new Set();
      const code = esc(c.code).replace(BLANK, (m, n) => { n = +(n || 1); if (done.has(n)) return `<span class="ghost">blank ${n}</span>`; done.add(n);
        const w = c.widths[nums.indexOf(n)] || 6; return `<input class="blank" data-n="${n}" aria-label="Blank ${n} of ${nums.length}" style="width:${Math.min(w, 60) + 2}ch" autocomplete="off" autocapitalize="off" spellcheck="false">`; });
      body = `${title(c.context || c.prompt, 'Fill in the missing code')}
        <pre class="code fill"><code>${code}</code></pre>
        <p class="help">Type the missing code in each box. <kbd>Enter</kbd> moves to the next box; <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p>`;
    } else if (c.kind === 'drill') {
      const code = esc(c.code).replace(BLANK, '<span class="slot">your code goes here</span>');
      body = `${title(c.context || c.prompt, 'Write the body')}
        <pre class="code"><code>${code}</code></pre>
        <div class="field"><label for="ans">Function body</label>
          <textarea id="ans" class="codein" aria-describedby="anshelp" autocomplete="off" autocapitalize="off" spellcheck="false" wrap="off"></textarea>
          <p class="help" id="anshelp">Write the body from memory; indentation is matched for you. <kbd>Enter</kbd> keeps the indent (one more after a colon); <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p></div>`;
    } else if (c.kind === 'term') {
      const sentence = esc(c.prompt).replace(BLANK, () => '<input class="blank term" id="ans" aria-label="Missing term" autocomplete="off" autocapitalize="off" spellcheck="false">');
      body = `<p class="cloze" id="qprompt">${inline(sentence)}</p><p class="help">Type the missing term. <kbd>Enter</kbd> checks.</p>`;
    } else if (c.kind === 'predict') {        // 4.32: read the code, say what it prints or returns
      body = `<div class="prompt question" id="qprompt">${rich(c.prompt)}</div>${codeLines(c.code)}
        <div class="field"><label for="ans">What it prints or returns</label>
          <textarea id="ans" class="out" rows="3" aria-describedby="anshelp" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea>
          <p class="help" id="anshelp">Run it in your head; write exactly what comes out. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p></div>`;
    } else if (c.kind === 'trace') {          // one box per step: the value after that line runs
      body = `<div class="prompt question" id="qprompt">${rich(c.prompt)}</div>${codeLines(c.code)}
        <ol class="tsteps">${c.steps.map((ln, i) => `<li><label for="tr${i}">Step ${i + 1}: after line ${ln}</label><input class="blank wide" id="tr${i}" data-n="${i + 1}" autocomplete="off" autocapitalize="off" spellcheck="false"></li>`).join('')}</ol>
        <p class="help">One value per step, as a name and its value (<code>total = 2</code>). <kbd>Enter</kbd> moves to the next step; <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p>`;
    } else if (c.kind === 'parsons') {        // put the given lines in order: buttons and keys, never drag only
      body = `<div class="prompt question" id="qprompt">${rich(c.prompt)}</div>
        <p class="help" id="phelp">Move each line with its <b>Up</b> and <b>Down</b> buttons, or focus a line's button and press <kbd>Alt</kbd>+<kbd>↑</kbd> / <kbd>Alt</kbd>+<kbd>↓</kbd>. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p>
        <ol class="parsons" id="plist" aria-describedby="phelp">${c.lines.map((l, k) => parsonsRow(l, k)).join('')}</ol>
        <p class="sr" id="plive" aria-live="polite"></p>`;
    } else if (c.kind === 'write') {          // write a small piece of code; graded by key ideas, parsed, never run
      body = `<div class="prompt question" id="qprompt">${rich(c.prompt)}</div>
        <div class="field"><label for="ans">Your code</label>
          <textarea id="ans" class="codein" aria-describedby="anshelp" autocomplete="off" autocapitalize="off" spellcheck="false" wrap="off">${esc(c.starter ? c.starter + '\n    ' : '')}</textarea>
          <p class="help" id="anshelp">Write it from memory. <kbd>Enter</kbd> keeps the indent (one more after a colon); <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks. Mentor reads it for the key ideas; it never runs it.</p></div>`;
    } else {
      body = `<div class="prompt question" id="qprompt">${brief(c.prompt)}</div>
        <div class="field"><label for="ans">${c.kind === 'explain' ? 'Your explanation, in your own words' : 'Your answer, in your own words'}</label>
          <textarea id="ans" aria-describedby="anshelp" autocomplete="off" spellcheck="true"></textarea>
          <p class="help" id="anshelp">Write it before peeking. Leave it blank if you don't know. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p></div>`;
    }
    $('#mpanel').innerHTML = `<form class="panel enter" id="qform" novalidate>${head}${body}${conf}${go}</form>`;
    M.t0 = performance.now();
    wireAsk(c);
    if (M.typed) {                            // 4.56: put back what was typed before the reload (blanks: one line each)
      const b = $$('#qform input.blank'), ta = $('#qform textarea#ans'), parts = M.typed.split('\n');
      if (b.length) b.forEach((i, k) => { i.value = k < b.length - 1 ? parts[k] || '' : parts.slice(k).join('\n'); }); else if (ta) ta.value = M.typed;
      M.typed = null;
    }
    if (S) saveSession();
  }
  // "Teach me first": the card's lesson card (or its lesson's orientation), short, above the question
  async function teachFirst(c) {
    const b = $('#teachBtn'); if (!b) return; b.disabled = true;
    let r; try { r = await get('next?card=' + encodeURIComponent(c.teach_id)); } catch (e) { r = {}; }
    if (M.card !== c) return;
    if (!r.card) { b.disabled = false; return toast("Couldn't load the lesson card. Try again in a moment."); }
    $('#teachbox').innerHTML = `<section class="taught" aria-label="The lesson card">${teachHtml(r.card)}</section>`;
    c.taught = true;              // read before answering: Mentor suggests at most Hard, and a drill stays at its level (4.38)
    b.hidden = true; b.setAttribute('aria-expanded', 'true');
    const f = $('#qform input.blank, #qform textarea#ans') || $('#checkBtn'); f.focus();
  }
  // a Learn card shown as teaching: the essentials first (about 80 words), the rest behind More
  function teachHtml(t) {
    if (t.kind === 'teach') return `<p class="label">The idea</p><h4>${inline(esc(t.prompt))}</h4><dl class="defs">${t.definition ? `<dt>What it means</dt><dd>${brief(t.definition, 60)}</dd>` : ''}${t.anchor ? `<dt>Where it's used</dt><dd>${inline(esc(t.anchor))}</dd>` : ''}${t.contrast ? `<dt>Not to be confused with</dt><dd>${inline(esc(t.contrast))}</dd>` : ''}</dl>`;
    if (t.kind === 'preread') return `<p class="label">The ideas it rests on</p><ol class="ideas keys">${(t.ideas || []).map(i => `<li>${inline(esc(i))}</li>`).join('')}</ol>`;
    if (t.kind === 'level0') return `<p class="label">A worked example</p><details class="more"><summary>Show the code with its notes</summary><pre class="code"><code>${esc(t.code)}</code></pre>${(t.annotations || []).map(a => `<p class="meta"><b>Line ${a.line}</b> ${inline(esc(a.why))}</p>`).join('')}</details>`;
    return `<p class="label">About this lesson</p><div class="prompt">${brief(t.prompt, 70)}</div>`;
  }
  // the teaching that comes with a result: open the first time, behind a summary after that
  // (a term card's own feedback already is its teaching: what it means, where it is used, its look-alike)
  const taught = r => !r.teach || r.kind === 'term' ? '' : r.teach_new ? `<section class="taught" aria-label="The lesson behind this card">${teachHtml(r.teach)}</section>`
    : `<details class="more"><summary>Read the lesson card again</summary>${teachHtml(r.teach)}</details>`;
  function wireAsk(c) {
    const btn = $('#checkBtn'), form = $('#qform'), boxes = $$('#qform input.blank'), ta = $('#qform textarea'), hb = $('#hintBtn');
    // a Parsons card always has an answer (the order on screen); a write card's starter line alone is not one
    const typed = () => c.kind === 'parsons' || boxes.some(b => b.value.trim()) || (ta && ta.value.trim() && ta.value.trim() !== (c.starter || '').trim());
    const label = () => btn.textContent = M.hints === 4 ? 'Rate it' : c.think ? 'Show the answer' : typed() ? 'Check answer' : 'Show answer';
    const mb = $('#modeBtn'), tb = $('#teachBtn');
    if (mb) mb.onclick = () => { save('mentor-answer', c.think ? 'type' : 'think'); M.again = c; next(); };
    if (tb) tb.onclick = () => teachFirst(c);
    const idle = () => { clearIdle(); if (M.hints < 4) M.idle = setTimeout(() => hb.classList.add('pulse'), (IDLE[c.kind] || 60) * 1000); };
    form.oninput = () => { label(); hb.classList.remove('pulse'); idle(); }; label(); idle();
    if (c.kind === 'parsons') wireParsons(idle); else if (c.think) { const q = $('#qprompt'); q.tabIndex = -1; q.focus(); } else (boxes[0] || ta).focus();
    if (ta && c.kind === 'write') ta.selectionStart = ta.selectionEnd = ta.value.length;
    form.onkeydown = e => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
      else if (e.key === 'Escape' && typing(e.target)) { e.preventDefault(); const q = $('#qprompt'); q.tabIndex = -1; q.focus(); }   // out of the box: Space and Ctrl+Z work
    };
    boxes.forEach((b, i) => b.onkeydown = e => { if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return; e.preventDefault(); boxes[i + 1] ? boxes[i + 1].focus() : form.requestSubmit(); });
    if (ta && ta.classList.contains('codein')) ta.onkeydown = e => {   // keep the indent; one level deeper after a colon
      if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || e.shiftKey) return;
      e.preventDefault();
      const line = ta.value.slice(0, ta.selectionStart).split('\n').pop(), ind = line.match(/^ */)[0] + (/:\s*$/.test(line) ? '    ' : '');
      ta.setRangeText('\n' + ind, ta.selectionStart, ta.selectionEnd, 'end'); label();
    };
    hb.onclick = () => hint();
    form.onsubmit = e => {
      e.preventDefault();
      // a blank "Show answer" first offers a hint (one click either way); thinking it is an answer, so no offer then
      if (!c.think && !typed() && M.hints === 0 && !$('#offer')) {
        $('#hints').insertAdjacentHTML('beforeend', `<div class="hint offer" id="offer"><p>Try a hint first?</p><div class="row"><button type="button" class="primary" id="offerHint" data-sends>Show a hint</button><button type="button" id="offerAns" data-sends>Show the answer</button></div></div>`);
        $('#offerHint').onclick = () => { $('#offer').remove(); hint(); }; $('#offerAns').onclick = () => { $('#offer').remove(); hint(4); };
        $('#offerHint').focus(); return;
      }
      check();
    };
  }
  /* ----- a Parsons card (4.32): Up and Down on every line, Alt+arrows on a focused line's button; focus stays with the
     line you move, and a live line says where it went ----- */
  const order = () => $$('#plist li').map(li => M.card.lines[+li.dataset.k]);
  function wireParsons(idle) {
    const list = $('#plist'), live = $('#plive');
    const move = (li, dir, which) => {
      const items = $$('#plist li'), i = items.indexOf(li), j = i + dir;
      if (j < 0 || j >= items.length) { live.textContent = dir < 0 ? 'That line is already first.' : 'That line is already last.'; return; }
      dir < 0 ? list.insertBefore(li, items[j]) : list.insertBefore(li, items[j].nextSibling);
      $(which, li).focus();
      live.textContent = `Line moved to place ${j + 1} of ${items.length}.`;
      $('#hintBtn').classList.remove('pulse'); idle();
    };
    list.onclick = e => { const b = e.target.closest('button'); if (!b) return; move(b.closest('li'), b.classList.contains('pup') ? -1 : 1, b.classList.contains('pup') ? '.pup' : '.pdown'); };
    list.onkeydown = e => {
      if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      const li = e.target.closest('li'); if (!li) return;
      e.preventDefault(); move(li, e.key === 'ArrowUp' ? -1 : 1, e.target.classList.contains('pdown') ? '.pdown' : '.pup');
    };
    $('#plist .pdown').focus();
  }

  /* ----- the hint ladder: nudge -> the expert's first move -> a near example -> the answer ----- */
  async function hint(rung) {
    const c = M.card; if (!c || M.result || M.hints >= 4) return;
    const open = $('#hints .hint:not(.offer):last-child textarea');
    if (open && open.value.trim()) M.reflections.push(open.value.trim().slice(0, 300));      /* 4.55: optional, never a gate */
    const want = rung || (M.hints + 1);
    let r; try { r = await send('answer', {card: c.id, hint: want}); } catch (e) { r = {ok: false}; }
    if (!r.ok) return toast("Couldn't reach Mentor for a hint. Check that the server is on, then try again.");
    M.hints = r.rung; $('#hintBtn').classList.remove('pulse'); clearIdle();
    $$('#hints .hint textarea').forEach(t => t.disabled = true);
    const last = r.rung === 4;
    // the first hint is free; from the second on, a box asks what it told you (4.55: optional, the next hint never waits)
    const reflect = !last && r.rung >= 2;
    $('#hints').insertAdjacentHTML('beforeend', `<div class="hint" id="rung${r.rung}"><p class="label">Hint ${r.rung} of 4 · ${esc(r.name)}</p><div class="model">${rich(r.text)}</div>
      ${reflect ? `<label for="refl${r.rung}">What did that tell you? (optional)</label><textarea id="refl${r.rung}" rows="2" maxlength="300"></textarea>` : ''}</div>`);
    const hb = $('#hintBtn'), cb = $('#checkBtn');
    if (last) { hb.hidden = true; cb.textContent = 'Rate it'; $$('#qform input.blank, #qform textarea#ans').forEach(i => i.disabled = true); cb.focus(); }
    else { hb.textContent = r.next === 4 ? 'Show the answer' : 'Next hint'; (reflect ? $(`#refl${r.rung}`) : $('#qform input.blank:not([disabled]), #qform textarea#ans') || hb).focus(); }
  }

  /* ----- one card: check and give feedback ----- */
  const keyIdeas = r => (r.hits.length + r.missed.length) ? `<ul class="ideas marked">${r.hits.map(h => `<li class="hit"><b>✓ Got it</b><span>${esc(h)}</span></li>`).join('')}${r.missed.map(h => `<li class="miss"><b>✕ Missing</b><span>${esc(h)}</span></li>`).join('')}</ul>` : '';
  const ideasToCompare = pts => pts && pts.length ? `<p class="label">Key ideas to look for</p><ul class="ideas plain">${pts.map(t => `<li><span>${esc(t)}</span></li>`).join('')}</ul>` : '';
  async function check() {
    const c = M.card, boxes = $$('#qform input.blank'), ta = $('#qform textarea#ans');
    const text = M.hints === 4 || c.think ? '' : c.kind === 'drill' && c.level < 3 ? JSON.stringify([...boxes].sort((a, b) => a.dataset.n - b.dataset.n).map(b => b.value))
      : c.kind === 'trace' ? JSON.stringify(boxes.map(b => b.value.trim())) : c.kind === 'parsons' ? JSON.stringify(order())
      : c.kind === 'drill' || c.kind === 'write' ? ta.value.replace(/\s+$/, '') : (ta || boxes[0]).value.trim();
    const open = $('#hints .hint:not(.offer):last-child textarea'); if (open && !open.disabled) M.reflections.push(open.value.trim().slice(0, 300));
    const conf = +($('input[name=conf]:checked')?.value || 0) || null;
    const btn = $('#checkBtn'); btn.disabled = true; clearIdle();
    let r; try { r = await send('answer', {card: c.id, text: c.think ? '' : text, confidence: conf, ms: Math.round(performance.now() - M.t0), hints: M.hints, reflections: M.reflections, think: !!c.think && M.hints < 4, taught: !!c.taught}); } catch (e) { r = {ok: false}; }
    if (!r.ok) { btn.disabled = false; return toast("Couldn't reach Mentor to check that answer. Check that the server is on, then try again."); }
    M.result = r; M.grade_wrong = false; M.unclear = false; r.shown = M.hints === 4; seenAttempt(r.attempt);
    const n = r.hits.length + r.missed.length, pct = Math.round(r.coverage * 100);
    const shown = M.hints === 4;
    let kind = tone(r.coverage, shown), head, detail;
    if (r.think) {                            // thought, then revealed: the answer, and you say how well you knew it
      kind = 'shown'; head = 'Here is the answer';
      detail = c.kind === 'predict' || c.kind === 'write' ? `<p class="label">${c.kind === 'write' ? 'Model answer' : 'What it prints'}</p><pre class="code"><code>${esc(r.reference)}</code></pre>`
        : `<p class="label">Model answer</p>${answerBlock(r.reference)}`;
    } else if (r.compare) {                   // 4.55: an explanation or written code: compared side by side, rated by you, never marked
      kind = 'shown'; head = shown ? 'The answer was shown' : 'Compare with the reference';
      const code = c.kind === 'write' || c.kind === 'predict' || c.kind === 'drill';
      detail = `${r.problem ? `<p class="coach">Python says: <code>${esc(r.problem)}</code></p>` : ''}${r.evaluator === 'self-checked' ? '<p class="coach">Self-checked: Mentor does not check this language. Compare it yourself.</p>' : ''}
        <div class="pair">${text ? `<div><p class="label">${code ? 'Yours' : 'You wrote'}</p>${code ? `<pre class="code"><code>${esc(text)}</code></pre>` : `<p class="model mine">${esc(text)}</p>`}</div>` : ''}
        <div><p class="label">${c.kind === 'predict' ? 'What it prints' : 'Reference'}</p>${code ? `<pre class="code"><code>${esc(r.reference)}</code></pre>` : answerBlock(r.reference)}</div></div>${ideasToCompare(r.points)}`;
    } else if (c.kind === 'drill' && c.level < 3) {
      head = shown ? 'The answer was shown' : `${r.hits.length} of ${plural(n, 'blank')} right`;
      detail = `<ul class="ideas marked">${r.blanks.map(b => b.ok ? `<li class="hit"><b>✓ Right</b><span>Blank ${b.n}: <code>${esc(b.expected)}</code></span></li>`
          : `<li class="miss"><b>✕ Wrong</b><span>Blank ${b.n}: ${b.typed && b.typed.trim() ? `you wrote <code>${esc(b.typed)}</code>, ` : ''}the code has <code>${esc(b.expected)}</code></span></li>`).join('')}</ul>
        <p class="label">The full code</p><pre class="code"><code>${esc(r.canonical)}</code></pre>`;
    } else if (c.kind === 'drill') {
      head = shown ? 'The answer was shown' : r.same_structure ? 'Same structure as the model answer' : r.problem ? "Python can't read your version yet" : `${pct}% like the model answer`;
      if (!shown) kind = r.same_structure ? 'ok' : r.problem ? 'bad' : 'part';
      detail = `${r.problem ? `<p class="coach">Python says: <code>${esc(r.problem)}</code></p>` : ''}
        <div class="pair"><div><p class="label">Your version</p><pre class="code"><code>${esc(r.yours)}</code></pre></div>
        <div><p class="label">Model answer</p><pre class="code"><code>${esc(r.canonical)}</code></pre></div></div>`;
    } else if (c.kind === 'trace' || c.kind === 'parsons') {     // 4.32: one row per step or per place, as a drill has per blank
      const tr = c.kind === 'trace', right = r.rows.filter(x => x.ok).length;
      head = shown ? 'The answer was shown' : `${right} of ${plural(r.rows.length, tr ? 'value' : 'line')} ${tr ? 'right' : 'in place'}`;
      detail = `<ul class="ideas marked">${r.rows.map(x => tr
          ? (x.ok ? `<li class="hit"><b>✓ Right</b><span>Step ${x.n}, after line ${x.line}: <code>${esc(x.expected)}</code></span></li>`
            : `<li class="miss"><b>✕ Wrong</b><span>Step ${x.n}, after line ${x.line}: ${x.typed ? `you wrote <code>${esc(x.typed)}</code>, ` : ''}the value is <code>${esc(x.expected)}</code></span></li>`)
          : (x.ok ? `<li class="hit"><b>✓ In place</b><span>${x.n}. <code>${esc(x.expected.trim())}</code></span></li>`
            : `<li class="miss"><b>✕ Moved</b><span>${x.n}. ${x.typed ? `you put <code>${esc(x.typed.trim())}</code> here; ` : ''}it is <code>${esc(x.expected.trim())}</code></span></li>`)).join('')}</ul>
        <p class="label">${tr ? 'The code' : 'The lines in order'}</p><pre class="code"><code>${esc(tr ? r.code : r.reference)}</code></pre>`;
    } else if (c.kind === 'predict' || c.kind === 'write') {
      head = shown ? 'The answer was shown' : `${r.hits.length} of ${plural(n, 'key idea')}`;
      detail = `${r.problem ? `<p class="coach">Python says: <code>${esc(r.problem)}</code> (the key ideas are graded anyway)</p>` : ''}${keyIdeas(r)}
        <div class="pair">${text ? `<div><p class="label">${c.kind === 'write' ? 'Your code' : 'You wrote'}</p><pre class="code"><code>${esc(text)}</code></pre></div>` : ''}
        <div><p class="label">${c.kind === 'write' ? 'Model answer' : 'What it prints'}</p><pre class="code"><code>${esc(r.reference)}</code></pre></div></div>`;
    } else if (c.kind === 'term') {
      const typed = text;
      head = shown ? `The answer was shown: “${esc(r.reference)}”` : r.coverage >= .99 ? esc(r.reference) : `the answer is “${esc(r.reference)}”`;
      detail = `${typed && r.coverage < .99 ? `<p class="label">You wrote</p><p class="model mine">${esc(typed)}</p>` : ''}
        <dl class="defs">${r.definition ? `<dt>What it means</dt><dd>${inline(esc(r.definition))}</dd>` : ''}${r.anchor ? `<dt>Where it's used</dt><dd>${inline(esc(r.anchor))}</dd>` : ''}${r.contrast ? `<dt>Not to be confused with</dt><dd>${inline(esc(r.contrast))}</dd>` : ''}</dl>`;
    } else {
      head = shown ? 'The answer was shown' : `${r.hits.length} of ${plural(n, 'key idea')}`;
      detail = `${text ? `<p class="label">You wrote</p><p class="model mine">${esc(text)}</p>` : ''}
        ${keyIdeas(r)}
        <p class="label">Model answer</p>${answerBlock(r.reference)}`;
    }
    const note = r.note ? `<p class="label">Why it's written this way</p>${answerBlock(r.note)}` : '';
    const stuck = r.stuck === 'repeat' ? `<p class="coach back"><b>Twice in a row.</b> ${esc(r.move)} The lesson's card for this comes back before the next try.</p>`
      : r.stuck === 'skipped' ? `<p class="coach back"><b>You skipped the lesson card for this one.</b> It comes back before the next try.</p>` : '';
    const lvl = v => r.level_after && r.level_after[v] !== r.level ? ` · level ${r.level_after[v]}` : '';
    $('#mpanel').innerHTML = `<div class="panel" id="rpanel">
      <p class="deckname">${esc(sourceName(c))}${kindLabel(c) ? ' · ' + esc(kindLabel(c)) : ''}${M.hints ? ` · ${plural(M.hints, 'hint')} used` : ''}</p>
      ${verdict(kind, head, `<p class="coach">${inline(esc(r.coach))}</p>`)}${stuck}
      ${detail}${note}${taught(r)}
      ${c.replaying ? `<p class="coach">A replay: practice only. The card keeps the schedule from your first try.</p><div class="row"><button type="button" class="primary" id="replayNext">${M.replay.length ? 'Go to the next mistake' : 'Finish the replay'}</button></div></div>` : `${r.check ? '<p class="coach checkline">A module check: it counts toward passing the module (80% right, no hint above the second). It is not scheduled for practice.</p>' : ''}<fieldset class="rategroup"><legend>How well did you know it?${r.suggested ? ` Mentor suggests <b>${esc(RATES.find(x => x[0] === r.suggested)[1])}</b>.` : ''}</legend>
        <div class="seg rates">${RATES.map(([v, nm, d], i) => `<label><input type="radio" name="rate" value="${v}" ${v === r.suggested ? 'checked' : ''}><span><b>${i + 1}. ${nm}</b><small>${d}</small>${r.previews && r.previews[v] != null ? `<small class="when">In ${back(r.previews[v])}${lvl(v)}</small>` : ''}${v === r.suggested ? '<em class="tag">Mentor suggests</em>' : ''}</span></label>`).join('')}</div>
        <p class="help">${r.suggested ? `The suggestion comes from what you got right${M.hints ? ' and the hints you used' : ''}; pick what feels true.` : 'Compare it with what you thought, then pick one.'} Keys <kbd>1</kbd>–<kbd>4</kbd> choose, <kbd>Enter</kbd> saves, <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes the last rating back.</p></fieldset>
      <div class="row"><button type="button" class="primary" id="rateBtn" data-sends>${verb(r.suggested, r.previews)}</button></div>
      <details class="report"><summary>Report a problem with this question</summary>${r.compare || r.think ? '' : `<label class="check"><input type="checkbox" id="gw"> Mentor's grade was wrong: my answer was better or worse than it scored</label>`}<label class="check"><input type="checkbox" id="unclear"> The question was unclear: it did not give what I needed to answer it</label></details></div>`}`;
    if (c.replaying) { $('#rhead').focus(); $('#replayNext').onclick = () => { M.result = null; next(); }; return; }
    $('#rhead').focus();
    // each key idea you got: a few olive leaves from its tick (reduced motion: the tick alone)
    if (FX) $$('#rpanel .ideas .hit').forEach((li, i) => setTimeout(() => { const b = li.getBoundingClientRect(); if (li.isConnected) FX.burst([b.left + 8, b.top + b.height / 2], LEAVES); }, 120 * i));
    // every key idea there: Mentor nods. Nothing for a miss: a wrong answer is part of learning, not something to flinch at
    const ideas = $$('#rpanel .ideas.marked li'), all = ideas.length > 0 && ideas.every(li => li.classList.contains('hit'));
    if (ARGUS && all) ARGUS.react('nod');
    // a streak: cards in a row with every key idea (kept in this browser; a miss ends it). Every third one sends a ribbon of
    // motes from the result up to Mentor's medallion, and the panel says how many in a row
    if (ideas.length) {
      const streak = all ? (+stored('mentor-streak') || 0) + 1 : 0; save('mentor-streak', streak ? String(streak) : null); ROOT.firstElementChild.dataset.streak = streak;
      if (streak >= 3) $('#rpanel .deckname').append(` · ${streak} in a row`);
      const hero = $('#hero'); if (FX && streak && streak % 3 === 0 && hero && !hero.hidden && hero.offsetWidth) FX.motes($('#rhead'), hero, {color: '#B7C47E', n: 26, ms: 1100, lift: 90});
    }
    if ($('#gw')) $('#gw').onchange = e => M.grade_wrong = e.target.checked;
    if ($('#unclear')) $('#unclear').onchange = e => M.unclear = e.target.checked;
    const pick = () => +($('input[name=rate]:checked')?.value || 0);
    $$('input[name=rate]').forEach(i => i.onchange = () => $('#rateBtn').textContent = verb(pick(), r.previews));
    $('#rateBtn').onclick = () => pick() ? rate(pick()) : toast('Pick how well you knew it first: Again, Hard, Good or Easy.');
  }
  async function rate(v) {
    if (!M.result) return; const r = M.result; M.result = null;
    let s; try { s = await send('rate', {attempt: r.attempt, rating: v, grade_wrong: M.grade_wrong, unclear: M.unclear === true}); } catch (e) { s = {ok: false}; }
    if (!s.ok) { M.result = r; return toast("Couldn't save that rating. Try again in a moment."); }
    if (s.learn) { toast(r.skipped ? 'Skipped. It comes back if the practice card goes wrong.' : 'Read. On to the next card.'); return next(); }
    if (s.check) { M.last = {attempt: r.attempt, card: M.card && M.card.id, right: s.right, check: true};
      toast(`Saved for the module check: ${s.right ? 'counted as right' : 'counted as missed'}.`, {label: 'Undo', fn: undo}); return next(); }
    const right = r.think || r.compare ? v >= 3 && !r.shown && (M.hints || 0) <= 2 : r.coverage >= .99 && !r.shown && v > 1;   /* as right_answer() on the server: no hint above rung 2 */
    M.session.answered++; if (right) M.session.right++; else M.session.missed.push(M.card && M.card.id);
    const T = M.view === 'session' && M.timed; if (T) { T.cards++; if (right) T.right++; else T.missed.push(M.card && M.card.id); }
    M.last = {attempt: r.attempt, card: M.card && M.card.id, right};
    const lv = s.level_change > 0 ? ` Level ${s.level} next time: ${s.level === 3 ? "you'll write the whole body" : 'the logic is blanked'}.` : s.level_change < 0 ? ` Back to level ${s.level} for now.` : '';
    toast((s.held ? `Held for a day${s.back ? ', and the lesson card for it comes back first' : ''}.` : v === 1 ? `Coming back in ${back(s.days)} for another try.`
      : s.step != null ? `Saved. One more look in ${back(s.days)}.` : `Saved. Next review in ${back(s.days)}.`) + lv, {label: 'Undo', fn: undo});
    next();
  }
  // Ctrl+Z (or Undo on the toast): take back this session's last rating; the card comes back to answer again
  async function undo() {
    const L = M.last; if (!L) return toast('Nothing to undo.');
    let s; try { s = await send('undo', {attempt: L.attempt}); } catch (e) { s = {ok: false}; }
    if (!s.ok) return toast("Couldn't reach Mentor to undo that. Check that the server is on, then try again.");
    M.last = null;
    if (!s.undone || !s.card) return toast('Nothing to undo.');
    const t = M.session; if (!L.check) t.answered = Math.max(0, t.answered - 1);      // a module check answer was never counted in the session
    const T = M.view === 'session' && M.timed; if (T && !L.check) { T.cards = Math.max(0, T.cards - 1); if (L.right) T.right = Math.max(0, T.right - 1); else { const i = T.missed.lastIndexOf(L.card); if (i >= 0) T.missed.splice(i, 1); } }
    if (L.check) {} else if (L.right) t.right = Math.max(0, t.right - 1); else { const i = t.missed.lastIndexOf(L.card); if (i >= 0) t.missed.splice(i, 1); }
    toast(`Undone: ${RATES.find(x => x[0] === s.rating)[1]} is taken back. Answer the card again.`);
    M.again = s.card;
    if (!studying()) setView('practice'); else next();
  }
  // Space on a question (not in a text box): show the answer. Typed something: check it; nothing typed: the answer rung
  function showAnswer() {
    if (M.card && M.card.think) return $('#qform').requestSubmit();
    const typed = $$('#qform input.blank').some(b => b.value.trim()) || ($('#qform textarea#ans') || {value: ''}).value.trim();
    if (typed || M.hints === 4) return $('#qform').requestSubmit();
    hint(4);
  }

  /* ----- Learn cards: orientation, teach (+ spot it), level 0 worked example, pre-read ----- */
  function learnCard(c, readOnly) {
    const g = M.guess && M.guess.id === c.id ? M.guess : null; M.guess = null;
    const head = `<p class="deckname">${esc(sourceName(c))} · <span class="kind">${esc(kindLabel(c))}</span>${c.refresh ? ' · back to the lesson' : readOnly ? ' · reading again' : ''}</p>${crumb(c.breadcrumb)}`;
    const skip = !readOnly && (c.kind === 'teach' || c.kind === 'level0') ? `<button type="button" id="skipBtn" data-sends>I know this, test me</button>` : '';
    const done = readOnly ? `<button type="button" class="primary" id="doneBtn">Back to lessons</button>` : '';
    if (c.try && !readOnly && !g && !c.refresh) return tryFirst(c, head, skip);
    // the try-first question stays above the explanation: with the guess beside it, or as plain text when reading again
    const tried = c.try ? `<div class="callout tried"><p class="label">Try first</p><p class="task">${inline(esc(c.try))}</p>${g ? `<p class="mine">Your guess: ${esc(g.text)}</p>` : ''}</div>` : '';
    let body, go;
    if (c.kind === 'orientation') {
      body = `<h2 class="lesson-title">${esc(c.module || 'This lesson')}</h2>
        <p class="kicker">What this lesson covers</p><div class="prompt">${rich(c.prompt)}</div>
        ${c.terms && c.terms.length ? `<p class="kicker">Terms you'll meet</p><p class="termline">${c.terms.map(esc).join(', ')}</p>` : ''}
        ${c.bridge ? `<p class="kicker">Why it matters</p><div class="prompt">${rich(c.bridge)}</div>` : ''}`;
      go = readOnly ? done : `<button type="submit" class="primary" id="goBtn" data-sends>Start the lesson</button>`;
    } else if (c.kind === 'teach') {
      const lines = c.spot ? c.spot.snippet.split('\n') : [];
      body = `<h3>${esc(c.prompt)}</h3>${tried}
        <dl class="defs">${c.definition ? `<dt>What it means</dt><dd>${inline(esc(c.definition))}</dd>` : ''}${c.anchor ? `<dt>Where it's used</dt><dd>${inline(esc(c.anchor))}</dd>` : ''}${c.contrast ? `<dt>Not to be confused with</dt><dd>${inline(esc(c.contrast))}</dd>` : ''}${c.move ? `<dt>What an expert looks for</dt><dd>${inline(esc(c.move))}</dd>` : ''}</dl>
        ${c.spot ? `<p class="task" id="spotq">Spot it: ${readOnly ? `line ${c.spot.line}` : 'pick the line that uses it'}</p>
          <ol class="lines" aria-labelledby="spotq">${lines.map((l, i) => `<li><button type="button" class="line${readOnly && i + 1 === c.spot.line ? ' is' : ''}" data-line="${i + 1}" ${readOnly ? 'disabled' : ''}><span class="n">${i + 1}</span><code>${esc(l) || ' '}</code></button></li>`).join('')}</ol>
          ${readOnly ? `<p class="coach">${inline(esc(c.spot.why))}</p>` : `<p class="help"><kbd>↑</kbd>/<kbd>↓</kbd> move, <kbd>Enter</kbd> picks; or type the line number: <input class="blank" id="lineNo" inputmode="numeric" aria-label="Line number" style="width:4ch"></p>`}` : ''}`;
      go = readOnly ? done : c.spot ? `<button type="submit" class="primary" id="goBtn" data-sends>Check this line</button>${skip}` : `<button type="submit" class="primary" id="goBtn" data-sends>Go to the next card</button>${skip}`;
    } else if (c.kind === 'level0') {
      const lines = c.code.split('\n'), ann = c.annotations || [];
      body = `${title(c.context || 'Read the code, one line at a time', 'Read the code, one line at a time')}
        <pre class="code worked" id="worked"><code>${lines.map((l, i) => `<span class="ln" data-line="${i + 1}">${esc(l) || ' '}</span>`).join('\n')}</code></pre>
        <div id="annot"></div>
        <p class="help" id="annhelp">${readOnly ? 'Every note is shown.' : `Annotation <span id="step">1</span> of ${ann.length}. Say why the line is there if you can (optional), then <kbd>Enter</kbd> shows the note.`}</p>`;
      go = readOnly ? done : `<button type="button" class="primary" id="goBtn">Show the note</button>${skip}`;
    } else {          // preread
      body = `<h3>Before you hunt the bug: the ideas it rests on</h3>${tried}
        <ol class="ideas keys">${(c.ideas || []).map(i => `<li>${inline(esc(i))}</li>`).join('')}</ol>
        ${c.near ? `<p class="label">A near example</p><pre class="code"><code>${esc(c.near.code)}</code></pre>
          ${readOnly ? `<p class="coach"><b>${inline(esc(c.near.ask))}</b> ${inline(esc(c.near.answer || ''))}</p>`
          : `<div class="field"><label for="ans" class="task">${esc(c.near.ask)}</label><input id="ans" class="blank wide" autocomplete="off"><p class="help"><kbd>Enter</kbd> reveals the answer.</p></div>`}` : ''}`;
      go = readOnly ? done : `<button type="submit" class="primary" id="goBtn" data-sends>${c.near ? 'Show the answer' : 'Go to the next card'}</button>`;
    }
    $('#mpanel').innerHTML = `<form class="panel learn" id="qform" novalidate>${head}${body}<div class="row">${go}</div></form>`;
    M.t0 = performance.now();
    if (readOnly) { $('#doneBtn').onclick = () => setView('modules'); if (c.kind === 'level0') revealAll(c); return; }
    wireLearn(c);
  }
  // a question to answer before the explanation (pretesting): typed, never graded or sent, then the card itself
  function tryFirst(c, head, skip) {
    $('#mpanel').innerHTML = `<form class="panel learn" id="qform" novalidate>${head}${c.kind === 'teach' ? `<h3>${esc(c.prompt)}</h3>` : ''}
      <div class="field"><label for="guess" class="task">Try first: ${inline(esc(c.try))}</label><textarea id="guess" rows="2" aria-describedby="guesshelp"></textarea>
      <p class="help" id="guesshelp">A guess is fine: it isn't graded. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> shows the ${c.kind === 'teach' ? 'explanation' : 'ideas'}.</p></div>
      <div class="row"><button type="submit" class="primary" id="tryBtn">${c.kind === 'teach' ? 'Show the explanation' : 'Show the ideas'}</button>${skip}</div></form>`;
    M.t0 = performance.now();
    const form = $('#qform'), ta = $('#guess'), go = $('#tryBtn'), sk = $('#skipBtn');
    ta.focus();
    form.onsubmit = e => { e.preventDefault(); if (!ta.value.trim()) return need(ta, 'Type a guess first: a word or two is enough. It isn\'t graded.'); M.guess = {id: c.id, text: ta.value.trim()}; learnCard(c); };
    form.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); } };
    if (sk) sk.onclick = async () => { if (await learnSend(c, '', true, go)) rate(0); };
  }
  // tell Mentor a Learn card was read (or skipped); null if the server couldn't be reached
  async function learnSend(c, text, skipped, go) {
    go.disabled = true;
    let r; try { r = await send('answer', {card: c.id, text, ms: Math.round(performance.now() - M.t0), skipped: !!skipped}); } catch (e) { r = {ok: false}; }
    if (!r.ok) { go.disabled = false; toast("Couldn't reach Mentor. Check that the server is on, then try again."); return null; }
    M.result = {...r, skipped: !!skipped}; seenAttempt(r.attempt);
    return r;
  }
  function revealAll(c) {
    $('#annot').innerHTML = (c.annotations || []).map((a, i) => `<div class="callout"><b>${i + 1}. Line ${a.line}${a.note ? ': ' + inline(esc(a.note)) : ''}</b><p>${inline(esc(a.why))}</p></div>`).join('');
    $$('#worked .ln').forEach(l => l.classList.toggle('hi', (c.annotations || []).some(a => a.line === +l.dataset.line)));
  }
  function wireLearn(c) {
    const form = $('#qform'), go = $('#goBtn'), skip = $('#skipBtn');
    const finish = async (text, skipped) => {
      const r = await learnSend(c, text, skipped, go);
      if (!r) return;
      if (skipped || c.kind === 'orientation' || (c.kind === 'teach' && !c.spot) || (c.kind === 'preread' && !c.near)) return rate(0);
      learnFeedback(c, r, text);
    };
    if (skip) skip.onclick = () => finish('', true);
    if (c.kind === 'orientation') {
      form.onsubmit = e => { e.preventDefault(); finish(''); };
      go.focus();
    } else if (c.kind === 'teach') {
      if (!c.spot) { form.onsubmit = e => { e.preventDefault(); finish(''); }; go.focus(); return; }
      const lines = $$('.lines .line'), no = $('#lineNo');
      let picked = 0;
      const pick = n => { picked = n; $$('#qform .needmsg').forEach(x => x.remove()); lines.forEach(b => { b.classList.toggle('is', +b.dataset.line === n); b.setAttribute('aria-pressed', +b.dataset.line === n); }); no.value = n || ''; };
      lines.forEach(b => { b.onclick = () => pick(+b.dataset.line); b.onkeydown = e => { const i = +b.dataset.line; if (e.key === 'ArrowDown' && lines[i]) { e.preventDefault(); lines[i].focus(); } if (e.key === 'ArrowUp' && lines[i - 2]) { e.preventDefault(); lines[i - 2].focus(); } }; });
      no.oninput = () => { const n = +no.value; pick(n >= 1 && n <= lines.length ? n : 0); };
      form.onsubmit = e => { e.preventDefault(); if (!picked) return need(no, 'Pick a line first: click it, or type its number.'); finish(String(picked)); };
      lines[0].focus();
    } else if (c.kind === 'level0') {
      stepAnnotation(c, go);
      go.onclick = () => stepAnnotation(c, go, true);
      form.onsubmit = e => e.preventDefault();
    } else {
      const inp = $('#ans');
      form.onsubmit = e => { e.preventDefault(); finish(inp ? inp.value.trim() : ''); };
      (inp || go).focus();
    }
  }
  // level 0: one annotation at a time; the "why" is asked for, never required (4.55)
  function stepAnnotation(c, go, advance) {
    const ann = c.annotations || [], k = M.step, box = $('#annot');
    if (advance) {
      const ta = $(`#why${k}`);
      if (ta && !ta.disabled) { if (ta.value.trim()) M.notes.push(ta.value.trim().slice(0, 120)); ta.disabled = true; $(`#call${k}`).insertAdjacentHTML('beforeend', `<p>${inline(esc(ann[k].why))}</p>`); go.textContent = k + 1 < ann.length ? 'Go to the next line' : 'Explain it'; return go.focus(); }
      if (k + 1 < ann.length) M.step++;
      else return selfExplain(c, go);
    }
    const a = ann[M.step];
    $$('#worked .ln').forEach(l => l.classList.toggle('hi', +l.dataset.line === a.line));
    const line = $(`#worked .ln[data-line="${a.line}"]`); if (line) line.scrollIntoView({block: 'nearest'});
    box.insertAdjacentHTML('beforeend', `<div class="callout" id="call${M.step}"><b>${M.step + 1}. Line ${a.line}${a.note ? ': ' + inline(esc(a.note)) : ''}</b>
      <label for="why${M.step}">Why is this line here? (optional)</label><input id="why${M.step}" class="blank wide" autocomplete="off" maxlength="120"></div>`);
    $('#step').textContent = M.step + 1;
    const ta = $(`#why${M.step}`); ta.focus(); go.textContent = 'Show the note';
    ta.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); go.click(); } };
  }
  function selfExplain(c, go) {
    $('#annot').insertAdjacentHTML('beforeend', `<div class="callout ask"><label for="ans">${inline(esc(c.prompt))}</label><textarea id="ans" rows="3"></textarea><p class="help"><kbd>Ctrl</kbd>+<kbd>Enter</kbd> checks.</p></div>`);
    $('#annhelp').textContent = 'Last step: explain it in your own words.';
    const ta = $('#ans'); ta.focus(); go.textContent = 'Check my explanation'; go.dataset.sends = '';
    const finish = async () => {
      if (!ta.value.trim()) return need(ta, 'Explain it first: any length, in your own words.');
      go.disabled = true;
      let r; try { r = await send('answer', {card: c.id, text: JSON.stringify({reflections: M.notes, explain: ta.value.trim().slice(0, 1500)}), ms: Math.round(performance.now() - M.t0)}); } catch (e) { r = {ok: false}; }
      if (!r.ok) { go.disabled = false; return toast("Couldn't reach Mentor. Check that the server is on, then try again."); }
      M.result = r; learnFeedback(c, r, ta.value.trim());
    };
    go.onclick = finish;
    $('#qform').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(); } };
  }
  function learnFeedback(c, r, text) {
    let head, detail = '';
    let band;
    if (c.kind === 'teach') {
      const picked = +text, lines = c.spot.snippet.split('\n');
      band = verdict(r.spot_ok ? 'ok' : 'bad', r.spot_ok ? `line ${r.line}` : `it's on line ${r.line}`, `<p class="coach">${inline(esc(String(r.coach || '').replace(/^(It's on line|Line) \d+[:.]\s*(that's it\.?\s*)?/i, '')))}</p>`);
      band += `<ol class="lines">${lines.map((l, i) => { const n = i + 1, right = n === r.line, wrong = n === picked && !r.spot_ok;
        return `<li><span class="line${right ? ' right' : wrong ? ' wrong' : ''}"><span class="n">${n}</span><code>${esc(l) || ' '}</code>${right ? '<b class="mark">✓ The line</b>' : wrong ? '<b class="mark">✕ Your pick</b>' : ''}</span></li>`; }).join('')}</ol>`;
    } else if (c.kind === 'level0') {
      band = verdict('shown', r.points && r.points.length ? 'Compare with the key ideas' : 'Explained', `<p class="coach">${inline(esc(r.coach))}</p>`)
        + `${text ? `<p class="label">You wrote</p><p class="model mine">${esc(text)}</p>` : ''}${ideasToCompare(r.points)}`;
    } else {
      band = `<h3 tabindex="-1" id="rhead">${inline(esc(c.near ? c.near.ask : 'Read'))}</h3>${text ? `<p class="label">You wrote</p><p class="model mine">${esc(text)}</p>` : ''}${r.answer ? `<p class="label">Answer</p>${answerBlock(r.answer)}` : ''}<p class="coach">${inline(esc(r.coach))}</p>`;
    }
    $('#mpanel').innerHTML = `<div class="panel learn" id="rpanel"><p class="deckname">${esc(sourceName(c))} · ${esc(kindLabel(c))}</p>
      ${band}<div class="row"><button type="button" class="primary" id="rateBtn" data-sends>Next card</button></div></div>`;
    $('#rhead').focus(); $('#rateBtn').onclick = () => rate(0);
  }

  /* ----- Today (4.38): one button, the pinned tracks, the week, the shelf; GET today gives all of it ----- */
  const dayName = (d, i) => i === 6 ? 'Today' : new Date(d + 'T12:00:00').toLocaleDateString([], {weekday: 'short'});
  const dotSize = m => m <= 0 ? 0 : m < 5 ? 1 : m < 15 ? 2 : 3;
  const trackMeta = t => [t.due ? `${t.due} due today` : '', t.new_left ? `${t.new_left} new` : '', !t.due && !t.new_left ? (t.cards ? 'Nothing waiting today' : 'No questions yet') : ''].filter(Boolean).join(' · ');
  async function todayView() {
    if (M.view !== 'today') return;
    const seq = M.seq = (M.seq || 0) + 1;
    let t, saved = null; try { [t, saved] = await Promise.all([get('today'), get('session').then(r => { if (Number.isInteger(r.seen)) M.seen = r.seen; return r.session; }).catch(() => null)]); } catch (e) { t = null; }
    if (seq !== M.seq || M.view !== 'today') return;
    if (!t || !t.tracks) return unreachable(todayView);
    M.today = t;
    const F = t.focus, P = F && F.plan;
    const pins = t.tracks.filter(x => x.pinned), shelf = t.tracks.filter(x => x.shelved), rest = t.tracks.filter(x => !x.pinned && !x.shelved);
    const waiting = [t.due ? `${t.due} due` : '', t.new_left ? `${t.new_left} new` : ''].filter(Boolean).join(' · ');
    const total = t.week.reduce((a, d) => a + d.minutes, 0);
    const row = x => `<li class="trow"><div class="tname"><h4>${esc(x.name)}</h4><p class="meta">${plural(x.cards, 'question')}${x.lessons > 1 ? ` in ${x.lessons} lessons` : ''} · ${x.learned} started${x.last ? ` · studied ${esc(ago(x.last))}` : ''}</p></div>
        <div class="tacts">${x.id === 'focus' ? '' : x.pinned ? `<button type="button" data-sends data-unpin="${esc(x.id)}">Unpin<span class="sr"> ${esc(x.name)}</span></button>` : `<button type="button" data-sends data-pin="${esc(x.id)}">Pin<span class="sr"> ${esc(x.name)}</span></button>`}
          ${x.id === 'focus' ? '' : x.shelved ? `<button type="button" data-sends data-unshelve="${esc(x.id)}">Take off the shelf<span class="sr">: ${esc(x.name)}</span></button>` : `<button type="button" data-sends data-shelve="${esc(x.id)}">Shelve<span class="sr"> ${esc(x.name)}</span></button>`}
          <button type="button" data-preview="${esc(x.id)}" aria-expanded="false" aria-controls="pv-${esc(x.id)}">Preview<span class="sr"> ${esc(x.name)}</span></button></div>
        <div class="pview" id="pv-${esc(x.id)}" hidden></div></li>`;
    // everything done (4.38): "for now" while a card comes back later today, "for today" when nothing more is due today; "Study a little more" really asks for
    // the next cards early (next?extra=1), so it is offered only when some card is scheduled
    // 4.56: a session left halfway comes back first ("Continue where you stopped"); with a focus, the top is its goal, a short
    // plan and one Continue; without one, the 4.55 top plus a quiet "Set a focus"
    const resume = saved ? `<button type="button" class="primary gobtn" id="goResume">Continue where you stopped</button>
        <p class="help">${saved.card ? 'The same card, with what you had typed.' : `${plural(saved.answered, 'card')} answered so far.`}</p>` : '';
    const fresh = saved ? `<button type="button" class="link" id="goFresh">Start a new session</button>` : '';
    const focusBtn = `<button type="button" class="link" id="${F ? 'editFocus' : 'setFocus'}" aria-expanded="false" aria-controls="focusBox">${F ? 'Edit focus' : 'Set a focus'}</button>`;
    const planLine = [P && P.reviews ? plural(P.reviews, 'review') : '', P && P.new ? `${P.new} new` : ''].filter(Boolean).join(' · ')
      || (P && P.later ? `All done for now. ${plural(P.later, 'card')} come${P.later === 1 ? 's' : ''} back later today.` : P && P.tomorrow ? `All done for today. Next: tomorrow, ${plural(P.tomorrow, 'review')}.` : 'All done for today.');
    const go = F ? `<section class="go focus" aria-labelledby="go-h"><p class="kicker">Your focus</p><h2 id="go-h" class="lesson-title" tabindex="-1">${esc(F.goal || 'Your focus')}</h2>
        <p class="meta" id="golist">${esc(planLine)}</p>
        ${F.missing ? `<p class="help" id="fmissing">${F.lessons ? `${plural(F.missing, 'lesson')} in your focus ${F.missing === 1 ? 'is' : 'are'} no longer on the server.` : 'None of the lessons in your focus are on the server any more. Edit the focus to choose others.'}</p>` : ''}
        ${resume || (P.reviews || P.new ? `<button type="button" class="primary gobtn" id="goCont">Continue</button>` : '')}
        <p class="links">${fresh}${!saved && P.reviews ? `<button type="button" class="link" id="goRev">Review only</button>` : ''}${focusBtn}</p>
        <div id="focusBox" hidden></div></section>`
      : waiting ? `<section class="go" aria-labelledby="go-h"><h2 id="go-h" class="sr" tabindex="-1">Study now</h2>
        ${resume || `<button type="button" class="primary gobtn" id="go10">Study ${t.minutes} minutes</button>`}
        <p class="meta" id="golist">${esc(waiting)}${pins.length ? ', from your pinned tracks first' : ''}</p>
        ${pins.length ? '' : `<p class="help">Nothing is pinned yet, so a session mixes every track that is not on the shelf, with ${plural(t.new_left, 'new card')} at most today. Pin up to ${t.pin_max} tracks under Browse tracks to choose what you study.</p>`}
        <p class="links">${fresh}${focusBtn}</p><div id="focusBox" hidden></div></section>`
      : `<section class="go done" aria-labelledby="go-h"><h2 id="go-h" class="lesson-title" tabindex="-1">${t.later ? 'All done for now.' : 'All done for today.'}</h2>
        <p class="meta" id="golist">${t.later ? `${plural(t.later, 'card')} come${t.later === 1 ? 's' : ''} back later today. ` : ''}${t.next_due ? `Next: ${esc(when(t.next_due))}.` : 'Nothing is scheduled to come back yet.'}</p>
        ${resume}${t.next_due ? `<button type="button" id="goMore" aria-describedby="morehelp">Study a little more</button><p class="help" id="morehelp">Brings the next cards forward instead of waiting for them.</p>` : ''}
        <p class="links">${fresh}${focusBtn}</p><div id="focusBox" hidden></div></section>`;
    $('#mpanel').innerHTML = `<div class="today enter">
      ${go}
      ${pins.length ? `<section class="pins" aria-label="Pinned tracks">${pins.map(x => { const pct = Math.round(100 * x.progress);
        return `<article class="tcard" aria-labelledby="tc-${esc(x.id)}"><h3 id="tc-${esc(x.id)}">${esc(x.name)}</h3>${x.goal ? `<p class="goal">${esc(x.goal)}</p>` : ''}
          <p class="meta">${esc(trackMeta(x))}</p>
          <div class="tprog"><span class="lpbar" role="progressbar" aria-label="${esc(x.name)}: questions started" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span><small>${x.learned} of ${x.cards} started</small></div>
          <button type="button" data-study="${esc(x.id)}">Study this<span class="sr">: ${esc(x.name)}</span></button></article>`; }).join('')}</section>` : ''}
      <section class="week" aria-labelledby="wk-h"><h3 id="wk-h" class="label">This week · ${plural(total, 'minute')}</h3>
        <ol class="dots">${t.week.map((d, i) => `<li><span class="dot d${dotSize(d.minutes)}" aria-hidden="true"></span><small aria-hidden="true">${esc(dayName(d.day, i))}</small><span class="sr">${esc(dayName(d.day, i))}: ${plural(d.minutes, 'minute')}</span></li>`).join('')}</ol></section>
      <details class="shelf" id="shelf" ${M.shelfOpen ? 'open' : ''}><summary>Browse tracks${shelf.length ? ` <span aria-hidden="true">·</span> ${shelf.length} on the shelf` : ''}</summary>
        <p class="help">A track on the shelf is hidden from study and from every count. Its history is kept, and taking it off the shelf brings it back as it was.</p>
        ${pins.length ? `<h3 class="label">Pinned</h3><ul class="tlist">${pins.map(row).join('')}</ul>` : ''}
        ${rest.length ? `<h3 class="label">Not pinned</h3><ul class="tlist">${rest.map(row).join('')}</ul>` : ''}
        ${shelf.length ? `<h3 class="label">On the shelf</h3><ul class="tlist">${shelf.map(row).join('')}</ul>` : ''}
        ${t.tracks.length ? '' : `<p class="coach">No tracks yet. Lessons appear here once they are copied to the server.</p>`}</details></div>`;
    const on = (id, f) => { const b = $('#' + id); if (b) b.onclick = f; };
    on('go10', () => startSession(false)); on('goMore', () => startSession(true)); on('goCont', () => startSession(false));
    on('goRev', () => startSession(false, {reviewOnly: true})); on('goResume', () => resumeSession(saved)); on('goFresh', () => startSession(false));
    const fb = $('#editFocus') || $('#setFocus'); if (fb) fb.onclick = () => focusForm(fb);
    $('#shelf').ontoggle = e => M.shelfOpen = e.target.open;
    $$('#mpanel [data-study]').forEach(b => b.onclick = () => { M.deck = b.dataset.study; save('mentor-deck', M.deck); fillPicker(); setView('practice'); });
    const keep = (sel, id) => { const b = $(`#mpanel [${sel}="${CSS.escape(id)}"]`); if (b) b.focus(); else $('#shelf summary').focus(); };
    const change = async (body, msg, sel, id) => {
      let r; try { r = await send('settings', body); } catch (e) { r = {ok: false}; }
      if (!r.ok) return toast(r.msg || "Couldn't save that. Check that the server is on, then try again.");
      toast(msg); try { M.stats.shelved = (await get('stats')).shelved; leaveShelf(); fillPicker(); } catch (e) { /* the picker catches up on the next visit */ }
      await todayView(); keep(sel, id);
    };
    const name = id => (t.tracks.find(x => x.id === id) || {}).name || id;
    $$('#mpanel [data-pin]').forEach(b => b.onclick = () => change({pinned: [...t.pinned, b.dataset.pin]}, `${name(b.dataset.pin)} is pinned to Today.`, 'data-unpin', b.dataset.pin));
    $$('#mpanel [data-unpin]').forEach(b => b.onclick = () => change({pinned: t.pinned.filter(x => x !== b.dataset.unpin)}, `${name(b.dataset.unpin)} is unpinned.`, 'data-pin', b.dataset.unpin));
    $$('#mpanel [data-shelve]').forEach(b => b.onclick = () => change({shelved: [...t.tracks.filter(x => x.shelved).map(x => x.id), b.dataset.shelve]}, `${name(b.dataset.shelve)} is on the shelf. Its history is kept.`, 'data-unshelve', b.dataset.shelve));
    $$('#mpanel [data-unshelve]').forEach(b => b.onclick = () => change({shelved: t.tracks.filter(x => x.shelved && x.id !== b.dataset.unshelve).map(x => x.id)}, `${name(b.dataset.unshelve)} is back off the shelf.`, 'data-shelve', b.dataset.unshelve));
    $$('#mpanel [data-preview]').forEach(b => b.onclick = async () => {
      const box = $('#pv-' + CSS.escape(b.dataset.preview)); if (!box.hidden) { box.hidden = true; b.setAttribute('aria-expanded', 'false'); return; }
      let v; try { v = await get('track?id=' + encodeURIComponent(b.dataset.preview)); } catch (e) { v = {}; }
      if (!v.id) return toast("Couldn't load that track. Try again in a moment.");
      box.innerHTML = `<p class="meta">${plural(v.cards, 'question')}${v.reading ? ` and ${plural(v.reading, 'reading card')}` : ''} · ${plural(v.answers, 'answer')} so far${v.last ? `, the last ${esc(ago(v.last))}` : ''}</p>
        ${v.questions.length ? `<p class="label">The first questions</p><ul class="pq">${v.questions.map(q => `<li>${inline(esc(q))}</li>`).join('')}</ul>` : ''}`;
      box.hidden = false; b.setAttribute('aria-expanded', 'true');
    });
  }

  /* ----- "Study 10 minutes": a mixed session from the pinned tracks with a thin bar that fills over the time; when the time
     is up the card on screen is finished, then a summary. A client timer: nothing about it is stored on the server ----- */
  // Edit focus / Set a focus (4.56): the goal, the lessons (grouped by project), new questions a day; Save, Clear, Cancel
  function focusForm(btn) {
    const box = $('#focusBox'), F = (M.today || {}).focus;
    if (!box.hidden) { box.hidden = true; btn.setAttribute('aria-expanded', 'false'); return; }
    const ids = new Set(F ? F.ids : []), groups = {};
    M.modules.forEach(m => (groups[m.project || 'Lessons'] = groups[m.project || 'Lessons'] || []).push([m.id, m.name]));
    const plainDecks = M.decks.filter(d => !M.modules.some(m => m.id === d.id));
    if (plainDecks.length) groups.Decks = plainDecks.map(d => [d.id, d.name]);
    box.innerHTML = `<form class="focusform" id="focusForm" novalidate>
      <div class="field"><label for="fgoal">Goal</label><input type="text" id="fgoal" maxlength="140" autocomplete="off" value="${esc(F ? F.goal : '')}" aria-describedby="fgoalhelp"><p class="help" id="fgoalhelp">One line: what you want to be able to do.</p></div>
      <fieldset aria-describedby="flhelp"><legend>Lessons</legend><p class="help" id="flhelp">Continue studies only these. Everything else stays in Lessons and Study.</p>
        ${Object.entries(groups).map(([g, ls]) => `<p class="label">${esc(g)}</p><ul class="flist">${ls.map(([id, n]) => `<li><label class="check"><input type="checkbox" name="flesson" value="${esc(id)}" ${ids.has(id) ? 'checked' : ''}> ${esc(n)}</label></li>`).join('')}</ul>`).join('')
          || '<p class="coach">No lessons yet. Lessons appear here once they are copied to the server.</p>'}</fieldset>
      <div class="field"><label for="fnew">New questions a day</label><input type="number" id="fnew" min="0" max="20" step="1" inputmode="numeric" value="${F ? F.new_per_day : 2}" aria-describedby="fnewhelp"><p class="help" id="fnewhelp">From 0 to 20. Reviews always come first.</p></div>
      <p class="needmsg" id="ferr" role="alert" hidden></p>
      <div class="row"><button type="submit" class="primary" data-sends>Save focus</button>${F ? '<button type="button" id="clearFocus" data-sends>Clear focus</button>' : ''}<button type="button" id="cancelFocus">Cancel</button></div></form>`;
    box.hidden = false; btn.setAttribute('aria-expanded', 'true'); $('#fgoal').focus();
    const done = async (focus, msg) => {
      let r; try { r = await send('settings', {focus}); } catch (e) { r = {ok: false}; }
      if (!r.ok) return toast(r.msg || "Couldn't save the focus. Check that the server is on, then try again.");
      toast(msg); await todayView(); const h = $('#go-h'); if (h) h.focus();
    };
    $('#focusForm').onsubmit = e => { e.preventDefault();
      const lessons = $$('#focusForm input[name=flesson]:checked').map(i => i.value), raw = $('#fnew').value.trim(), n = Number(raw), err = $('#ferr');
      const bad = !lessons.length ? 'Choose at least one lesson.' : lessons.length > 50 ? 'Choose 50 lessons at most.'
        : !raw || !Number.isInteger(n) || n < 0 || n > 20 ? 'New questions a day: a whole number from 0 to 20.' : '';
      if (bad) { err.textContent = bad; err.hidden = false; return ((!lessons.length || lessons.length > 50 ? $('#focusForm input[name=flesson]') : $('#fnew')) || $('#cancelFocus')).focus(); }
      done({goal: $('#fgoal').value, lessons, new_per_day: n}, 'Focus saved. Study now covers only these lessons.');
    };
    const cf = $('#clearFocus'); if (cf) cf.onclick = () => done({}, 'Focus cleared. Today mixes your tracks again.');
    $('#cancelFocus').onclick = () => { box.hidden = true; btn.setAttribute('aria-expanded', 'false'); btn.focus(); };
  }

  /* ----- the session resumes (4.56): the page keeps the running session on the server (the card on screen, the answer
     being typed, the tally) so a reload, a locked phone or a closed tab brings it back on Today. Saved when it starts, on
     every card, and 800 ms after the last keystroke; cleared on Finish ----- */
  const typedText = () => { const b = $$('#qform input.blank'); return b.length ? b.map(i => i.value).join('\n') : ($('#qform textarea#ans') || {value: ''}).value; };
  // seen: the newest attempt id this tab knows of (from Today, then each answer). The server ignores a save for a card rated
  // on a newer attempt, so a late keystroke or an older second tab never brings back a card already rated.
  const seenAttempt = id => { if (Number.isInteger(id)) M.seen = Math.max(M.seen || 0, id); };
  function saveSession() {
    clearTimeout(M.saveT); M.saveT = null;
    const T = M.timed; if (!T || M.view !== 'session') return;
    const s = {used: Math.max(0, (Date.now() - T.start) / 1000), review_only: !!T.reviewOnly, early: !!T.early, card: M.card ? M.card.id : null,
               text: M.card && !isLearn(M.card) ? typedText().slice(0, 2000) : '', seen: Number.isInteger(M.seen) ? M.seen : null,
               answered: T.cards, right: T.right, missed: T.missed.filter(Boolean).slice(-50)};
    send('session', {session: s}).catch(() => {});      // best effort: a lost save only loses the place, never an answer
  }
  const forgetSession = () => { clearTimeout(M.saveT); M.saveT = null; send('session', {session: null}).catch(() => {}); };
  addEventListener('input', e => { if (M.view === 'session' && M.timed && e.target.closest && e.target.closest('#qform')) { clearTimeout(M.saveT); M.saveT = setTimeout(saveSession, 800); } }, true);
  function resumeSession(s) {
    const mins = (M.today && M.today.minutes) || 10, ms = mins * 60000;
    const left = Math.max(2 * 60000, ms - Math.max(0, (s.used || 0) * 1000));     // the minutes left, at least 2
    M.timed = {start: Date.now() - (ms - left), ms, mins, done: false, more: 0, cards: s.answered || 0, right: s.right || 0, missed: [...(s.missed || [])],
               early: !!s.early, reviewOnly: !!s.review_only};
    M.replay = []; M.again = null; M.card = null; M.restore = s.card ? {card: s.card, text: s.text || ''} : null;
    setView('session'); startTimer();
  }
  let TICK = null;
  function startSession(early, opts) {
    const mins = (M.today && M.today.minutes) || 10;
    M.timed = {start: Date.now(), ms: mins * 60000, mins, done: false, more: 0, cards: 0, right: 0, missed: [], early: early === true,
               reviewOnly: !!(opts && opts.reviewOnly)};
    M.replay = []; M.again = null; M.card = null; M.restore = null;
    setView('session'); startTimer();
  }
  function startTimer() {
    const T = M.timed, box = $('#mtime'), bar = $('#mtime .tfill'), fill = $('#mtime .tfill span'), left = $('#mtleft');
    if (!T || !box) return;
    const rest = Math.max(1, Math.round((T.ms - (Date.now() - T.start)) / 60000));     /* a resumed session says the minutes left */
    box.hidden = false; bar.setAttribute('aria-valuemax', T.mins);
    left.textContent = `${rest < T.mins ? `${plural(rest, 'minute')} left` : `${T.mins} minutes`}. The bar fills as you go; when it is full, finish the card you are on.`;
    const tick = () => {
      const f = Math.min(1, (Date.now() - T.start) / T.ms);
      fill.style.width = (100 * f).toFixed(2) + '%'; bar.setAttribute('aria-valuenow', Math.round(f * T.mins));
      if (f >= 1 && !T.done) { T.done = true; clearInterval(TICK); TICK = null; box.classList.add('full'); left.textContent = "Time's up. Finish this card, then see how it went."; }
    };
    clearInterval(TICK); tick(); TICK = setInterval(tick, reduced() ? 15000 : 1000);    // reduced motion: the bar moves in a few steps
  }
  function stopTimer() { clearInterval(TICK); TICK = null; const box = $('#mtime'); if (box) { box.hidden = true; box.classList.remove('full'); } }
  async function summary(empty) {
    const T = M.timed; if (!T) return setView('today');
    stopTimer(); M.card = null; M.result = null; forgetSession();      // finished: nothing to continue on Today
    let t = null; try { t = await get('today'); M.today = t; } catch (e) {}
    const miss = [...new Set(T.missed.filter(Boolean))];
    const F = t && t.focus, P = F && F.plan;
    if (F) {                                  // 4.56: with a focus, one plain line of what happened, what is next, and Finish
      const nx = P.reviews ? `Still due now: ${plural(P.reviews, 'review')}.` : P.tomorrow ? `Next: ${plural(P.tomorrow, 'review')} tomorrow.`
        : F.new_per_day && F.lessons && P.unseen ? `Next: ${plural(Math.min(F.new_per_day, P.unseen), 'new question')} tomorrow.` : 'Nothing is scheduled to come back yet.';
      $('#mpanel').innerHTML = `<div class="panel done summary" id="spanel"><p class="kicker">${esc(F.goal || 'Your focus')}</p>
        <h2 class="lesson-title" id="shead" tabindex="-1">${T.cards ? `You practised ${plural(T.cards, 'card')} · ${T.right} right` : 'No cards answered this time.'}</h2>
        <p class="coach">${esc(nx)}</p>
        <div class="row"><button type="button" class="primary" id="toToday">Finish</button>${miss.length ? `<button type="button" id="replay">Replay my ${plural(miss.length, 'mistake')}</button>` : ''}${empty ? '' : `<button type="button" id="more5">Keep going 5 more</button>`}</div></div>`;
    } else {
    const nextLine = !t ? '' : [t.due ? `Still due now: ${t.due}.` : '', t.later ? `${t.later} come${t.later === 1 ? 's' : ''} back later today.` : '',
      t.tomorrow ? `Next: tomorrow, ${t.tomorrow} due.` : !t.due && !t.later && t.next_due ? `Next: ${when(t.next_due)}.` : ''].filter(Boolean).join(' ') || 'Nothing is scheduled to come back yet.';
    $('#mpanel').innerHTML = `<div class="panel done summary" id="spanel"><p class="kicker">${empty ? 'All done for now' : "Time's up"}</p>
      <h2 class="lesson-title" id="shead" tabindex="-1">${T.cards ? `${plural(T.cards, 'card')}, ${T.right} right.` : 'No cards answered this time.'}</h2>
      <p class="coach">${esc(nextLine)} ${T.cards ? 'Stopping here is a good choice: spacing reviews out is what makes them stick.' : ''}</p>
      <div class="row">${empty ? '' : `<button type="button" class="primary" id="more5">Keep going 5 more</button>`}${miss.length ? `<button type="button" ${empty ? 'class="primary"' : ''} id="replay">Replay my ${plural(miss.length, 'mistake')}</button>` : ''}<button type="button" id="toToday">Back to Today</button></div></div>`;
    }
    $('#shead').focus();
    if (ARGUS && T.cards && T.right === T.cards) ARGUS.react('nod');
    const m5 = $('#more5'); if (m5) m5.onclick = () => { T.done = true; T.more = 5; next(); };
    const rp = $('#replay'); if (rp) rp.onclick = () => { M.replay = miss; T.missed = []; T.more = 0; T.done = true; next(); };
    $('#toToday').onclick = () => { M.timed = null; setView('today'); };
  }

  /* ----- lessons: the CTA summaries, progress, the Learn cards to read again, how to add one ----- */
  // a course's module in the map (4.32): its lock, lessons mastered, share answered right, and its check, then its lessons
  const courseOf = ms => ((M.stats || {}).courses || []).find(c => !c.loose && c.modules.some(md => md.lessons.includes(ms[0].id)));
  const checkText = k => !k || k.state === 'none' ? '' : k.state === 'waiting' ? `Module check (${plural(k.items, 'question')}) once every lesson is practised`
    : k.state === 'ready' ? `Module check ready: ${k.now ? `${plural(k.now, 'question')} to answer` : ''}${k.now && k.later ? ', ' : ''}${k.later ? `${plural(k.later, 'question')} tomorrow (cards from the same notes were practised today)` : ''}`
    : k.state === 'passed' ? `Module check passed: ${k.right} of ${k.items} right`
    : `Module check not passed yet: ${k.right} of ${k.items} right; ${k.now ? `${plural(k.now, 'question')} to answer again` : 'the missed questions come back tomorrow'}${k.now && k.later ? `, ${k.later} tomorrow` : ''}`;
  function cmod(md, ms, row) {
    const les = md.lessons.map(id => ms.find(m => m.id === id)).filter(Boolean); if (!les.length) return '';
    const pct = Math.round(100 * (md.progress || 0)), w = md.waiting_on || [], ct = checkText(md.check);
    return `<section class="cmod${md.locked ? ' locked' : ''}" aria-labelledby="cm-${esc(md.id)}"><div class="cmhead"><div class="cmname">
        <h3 id="cm-${esc(md.id)}">${md.locked ? LOCK : ''}<span>${esc(md.name)}</span></h3>
        <p class="meta">${md.locked ? `Locked: opens when ${esc(w.join(', '))} ${w.length === 1 ? 'is' : 'are'} practised` : `${md.done || 0} of ${plural(les.length, 'lesson')} practised`}${ct ? ' · ' + esc(ct) : ''}</p></div>
        <div class="mprog"><span class="lpbar" role="progressbar" aria-label="${esc(md.name)}: answered right" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span><small>${pct}% right</small></div></div>
      <ul class="course-list">${les.map(row).join('')}</ul></section>`;
  }
  // Lessons as a course map: one Continue, the reviews due, then each project's lessons as one framed list (a row each:
  // name, one line, progress, one action); everything else (breakdown, Learn cards to read again, sources) one click away
  function modulesView() {
    const seq = M.seq = (M.seq || 0) + 1;
    stats().then(ok => {
      if (seq !== M.seq || M.view !== 'modules') return;
      if (!ok) return unreachable(modulesView);
      const s = M.stats, mods = M.modules, owner = !M.people || M.people.role === 'owner';    // a learner never sees the owner's steps
      const tally = m => Object.values(m.cards || {}).reduce((t, c) => ({n: t.n + c.n, seen: t.seen + c.seen}), {n: 0, seen: 0});
      const action = m => { const t = tally(m); return m.to_learn === m.learn.length && !t.seen ? 'Start' : m.to_learn || t.seen < t.n ? 'Continue' : 'Review'; };
      const cont = moduleOf(M.deck) && !moduleOf(M.deck).locked && (moduleOf(M.deck).to_learn || tally(moduleOf(M.deck)).seen < tally(moduleOf(M.deck)).n) ? moduleOf(M.deck)
        : mods.filter(m => !m.locked && m.to_learn && m.to_learn < m.learn.length).sort((x, y) => y.at - x.at)[0] || null;
      const imp = (s.imports || []).filter(i => !i.ok || i.msg.includes('skipped'));
      const groups = [...new Set(mods.map(m => m.project || 'Lessons'))];
      const passPct = Math.round(100 * (s.pass || .8));
      const row = m => { const t = tally(m), course = m.progress != null, pct = course ? Math.round(100 * m.progress) : t.n ? Math.round(100 * t.seen / t.n) : 0;
        const prog = course ? (m.mastered ? `${pct}% rated Good or Easy · practised` : t.seen ? `${pct}% rated Good or Easy` : 'Not started') : t.seen ? `${pct}% practised` : 'Not started';
        return `<li class="module${m.locked ? ' locked' : ''}"><div class="mrow">
          <div class="mname"><h4 id="mh-${esc(m.id)}">${esc(m.name)}</h4><p class="meta">${m.locked ? `Opens at ${passPct}% right in: ${esc((m.waiting_on || []).join(', '))}` : `${plural(t.n, 'card')}${m.to_learn ? ` · ${m.to_learn} lesson cards to read` : ''}${m.built_in ? ' · comes with Argus' : ''}`}</p></div>
          <div class="mprog"><span class="lpbar" role="progressbar" aria-label="${esc(m.name)}: ${course ? 'cards rated Good or Easy' : 'cards practised'}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span style="width:${pct}%"></span></span><small>${prog}</small></div>
          ${m.locked ? `<p class="locktag" id="lk-${esc(m.id)}">${LOCK}<span>Locked</span></p>` : `<button type="button" data-study="${esc(m.id)}" aria-describedby="mh-${esc(m.id)}">${action(m)}</button>`}</div>
          <div class="mmore">${SUMMARY.some(([k]) => m.summary[k]) || (m.summary.lint || []).length ? `<details><summary>About this lesson</summary><dl class="defs">${SUMMARY.filter(([k]) => m.summary[k]).map(([k, n]) => `<dt>${n}</dt><dd>${rich(m.summary[k])}</dd>`).join('')}</dl>${(m.summary.lint || []).length ? `<p class="meta">Notes from the lesson's author: ${m.summary.lint.map(esc).join('; ')}</p>` : ''}</details>` : ''}
          ${m.learn.length ? `<details><summary>Read the lesson again</summary><ul class="learnlist">${m.learn.map(l => `<li><button type="button" data-read="${esc(l.id)}"><span>${esc(l.title)}</span><small>${l.seen ? 'read' : 'not yet'}</small></button></li>`).join('')}</ul></details>` : ''}</div></li>`; };
      $('#mpanel').innerHTML = `<div class="modules">
        ${cont ? `<section class="cont" aria-labelledby="cont-h"><div><p class="kicker">Continue where you left off</p><h2 id="cont-h">${esc(cont.name)}</h2><p class="meta">${cont.to_learn ? `${cont.to_learn} lesson cards still to read` : `${Math.round(100 * tally(cont).seen / (tally(cont).n || 1))}% practised`}</p></div>
          <button type="button" class="primary" data-study="${esc(cont.id)}">Continue the lesson</button></section>` : ''}
        ${s.due ? `<section class="duebar" aria-labelledby="due-h"><div><h2 id="due-h">${plural(s.due, 'card')} due for review</h2><p class="meta">From all your lessons, mixed</p></div><button type="button" id="reviewAll">Review ${plural(s.due, 'card')}</button></section>` : ''}
        ${owner && mods.length ? `<section class="mexport" aria-labelledby="mx-h"><img src="${url('static/icons/hermes.png')}" alt=""><div><h2 id="mx-h">Hand lessons on</h2>
          <p class="meta">One file to import again later. Answers stay here.</p></div>
          <div class="row">${M.deck ? `<button type="button" data-export="topic">Download this topic</button>` : ''}<button type="button" data-export="all">Download all lessons</button></div></section>` : ''}
        ${mods.length ? groups.map((g, gi) => { const ms = mods.filter(m => (m.project || 'Lessons') === g), files = [...new Set(ms.flatMap(m => m.files))];
          return `<section class="group" aria-labelledby="g-${gi}"><div class="ghead"><h2 id="g-${gi}">${esc(g)}</h2>${ms.length > 1 && g !== 'Lessons' ? `<button type="button" class="link" data-study="group:${esc(g)}">Study all ${ms.length}</button>` : ''}</div>
            ${courseOf(ms) ? courseOf(ms).modules.map(md => cmod(md, ms, row)).join('') : `<ul class="course-list">${ms.map(row).join('')}</ul>`}
            ${files.length ? `<details class="srcs"><summary>Where these lessons come from (${files.length})</summary><ul>${files.map(f => `<li>${esc(f)}</li>`).join('')}</ul></details>` : ''}</section>`; }).join('')
          : `<div class="empty"><b>No lessons here</b>${owner ? 'Add one with the steps under "About Mentor and adding a lesson". ' : ''}Your questions are on Today.<div class="row"><button type="button" id="toToday2">Go to Today</button></div></div>`}
        ${imp.length ? `<p class="label">Inbox files that need a look</p><ul class="ideas">${imp.map(i => `<li class="${i.ok ? 'hit' : 'miss'}"><code>${esc(i.path)}</code>: ${esc(i.msg)}</li>`).join('')}</ul>` : ''}
        ${owner ? `<details class="about"><summary>About Mentor and adding a lesson</summary>
          <p class="coach">Each lesson breaks down real work from your projects. You learn first (an overview, the terms, worked examples, the ideas behind each bug hunt), then practise, and reviews come back when you're about to forget.</p>
          <p class="meta">Calibration: ${calText(s.calibration)}${s.labels ? ` · ${plural(s.labels, 'graded answer')} saved for the learning grader` : ''}</p><p class="meta" id="ailine">Local AI: retired from study (docs/mentor-ai.md)</p>
          ${s.inbox ? `<ol class="steps">
            <li>In Claude Code, right after building something, run <code>/mentor</code> (or <code>/mentor</code> plus a file or function name). It writes a JSON file to the project's <code>mentor_inbox</code> folder.</li>
            <li>Copy that file to <code>${esc(s.inbox)}</code> on the machine that runs Argus.</li>
            <li>Open this page again: the lesson shows up here and in Study.</li></ol>`
          : `<p class="coach">This person's lessons are the files in <code>${esc(s.deck_folder || '')}</code> on the machine that runs Argus. Copy a lesson or deck file there; it shows up on the next visit.</p>`}</details>`
          : `<details class="about"><summary>About Mentor</summary><p class="coach">Questions come first; the lesson behind each one comes with the answer. Reviews come back when you are about to forget.</p></details>`}
      </div>`;
      const tt = $('#toToday2'); if (tt) tt.onclick = () => setView('today');
      $$('[data-export]').forEach(b => b.onclick = () => exportLessons(b.dataset.export === 'all'));
      $$('[data-study]').forEach(b => b.onclick = () => { M.deck = b.dataset.study; save('mentor-deck', M.deck); fillPicker(); setView('practice'); });
      const ra = $('#reviewAll'); if (ra) ra.onclick = () => { M.deck = null; save('mentor-deck', null); fillPicker(); setView('practice'); };
      $$('[data-read]').forEach(b => b.onclick = async () => { let card = null; try { ({card} = await get('next?card=' + encodeURIComponent(b.dataset.read))); } catch (e) { return toast("Couldn't reach Mentor to open that lesson card. Check that the server is on, then try again."); }
        if (card) { M.card = card; M.result = null; learnCard(card, true); } });
    });
  }

  // 4.57, Hermes: the lesson files of this topic (or all of them) as one JSON download, format mentor-export/1 (docs/mentor.md "Export")
  async function exportLessons(all) {
    const deck = all ? null : M.deck; let r;
    try { r = await get('export' + (deck ? '?deck=' + encodeURIComponent(deck) : '')); } catch (e) { r = null; }
    if (!r || !Array.isArray(r.files)) return toast((r && r.msg) || "Couldn't make the download. Check that the server is on, then try again.");
    if (!r.files.length) return toast('This topic has no lesson files to download.');
    const d = new Date(), two = n => String(n).padStart(2, '0');
    const slug = (deck || 'all-lessons').replace(/^group:/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'topic';
    const name = `mentor-${slug}-${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}.json`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], {type: 'application/json'})); a.download = name;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(`Hermes packed ${plural(r.files.length, 'lesson file')} into ${name}.` + (r.missing.length ? ` ${plural(r.missing.length, 'file')} could not be read.` : ''));
  }

  // text boxes typed into since they were drawn: only those have an undo of their own when they are empty
  const edited = new WeakSet(); addEventListener('input', e => { if (typing(e.target)) edited.add(e.target); }, true);
  addEventListener('keydown', e => {
    const a = document.activeElement;
    if (!ROOT || !ROOT.isConnected || !ROOT.getClientRects().length) return;      // Mentor isn't the section on screen
    if (e.altKey && (e.key === 'h' || e.key === 'H') && M.card && !M.result && !isLearn(M.card)) { e.preventDefault(); return hint(); }
    // Ctrl+Z: the last rating; a text box keeps its own undo when it has text, or when you emptied it and there is no
    // rating to take back. A fresh empty box has no undo of its own, so there Mentor answers (Nothing to undo)
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'z' || e.key === 'Z')) {
      if (typing(a) && (a.value || (!M.last && edited.has(a)))) return;
      e.preventDefault(); return undo();
    }
    // Space: show the answer of a practice card, when no text box, button or other control has the key
    if (e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && studying() && M.card && !M.result && !isLearn(M.card) && $('#qform')
        && !typing(a) && !/^(BUTTON|SELECT|SUMMARY|A|INPUT|TEXTAREA|LABEL)$/.test(a.tagName) && !a.isContentEditable) { e.preventDefault(); return showAnswer(); }
    if (!M.result || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || (a.tagName === 'INPUT' && a.type === 'text')) return;
    if (/^[1-4]$/.test(e.key)) { const i = $$('input[name=rate]')[+e.key - 1]; if (i) { i.checked = true; i.dispatchEvent(new Event('change')); i.focus(); } }
    else if (e.key === 'Enter' && a.type === 'radio') { e.preventDefault(); $('#rateBtn').click(); }
  });
  leafy.register('mentor', {show});
})();
