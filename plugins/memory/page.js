// Memory (docs/memory.md, docs/ui-plan.md §10): are Mnemosyne's backups fresh, and how many copies exist?
// The latest snapshot and the next run, the three copies of 3-2-1 told honestly, the shelf (one bar per snapshot, height by
// size: plain bars until the owner approves the jar art), and Back up now behind hold-to-confirm. Nothing here deletes,
// restores or opens a snapshot. The 15-second refresh fills the parts again but never replaces the button, so a hold in
// progress is not cut off.
// Since 1.1.0 each copy is one plain sentence from the server (what it is, when it was last made, what to do only when
// something is not fine), with a mark beside it so the state never rests on colour; no status words (docs/memory.md).
(() => {
  const MARK = {yes: '✓', no: '✕', unknown: '?', stale: '!', running: '↻'};
  // 3D models (4.74.0, docs/mnemosyne-models.md): their formats, how a source of that kind is named, the previewer's cache
  const MODEL_FORMATS = ['glb', 'gltf', 'fbx', 'obj', 'stl', 'zip'], MODEL_CACHE = 'mnemosyne-models-v1';
  const KIND_LABEL = {paper: 'Original paper', model: '3D model'};
  const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

  function facts(v, e) {
    const rows = [['Last snapshot', v.last ? `${e(v.last.age)} <small>${e(v.last.when)}</small>` : 'No snapshot yet'],
      ['Its size', v.last ? e(v.last.size_h) : '—'],
      ['Next run', v.job ? e(v.job.next || '—') : 'No weekly job found'],
      ['On the server', `${plural(v.count, 'snapshot')}, ${e(v.total_h)} in all`]];
    let warn = '';
    if (v.job && v.job.state === 'failed') warn = `<p class="mem-warn"><span aria-hidden="true">!</span> The last try failed (${e(v.job.last)}): its card under Mnemosyne on the Argus page has the log.</p>`;
    else if (v.stale) warn = `<p class="mem-warn"><span aria-hidden="true">!</span> The newest snapshot is older than a week: look at its weekly job under Mnemosyne on the Argus page.</p>`;
    if (v.running) warn = `<p class="mem-run"><span aria-hidden="true">●</span> Backing up now: the new snapshot fills its jar on the shelf.</p>`;
    return `<dl class="mem-facts">${rows.map(([k, d]) => `<div><dt>${k}</dt><dd>${d}</dd></div>`).join('')}</dl>${warn}`;
  }

  // one row per copy: the mark (hidden from screen readers), the copy's name, and its sentence, which is also the row's name
  function copies(v, e) {
    return v.copies.map(c => `<li class="${e(c.state)}" data-key="${e(c.key)}" data-kind="${e(c.kind || '')}" aria-label="${e(c.say)}">
      <span class="mark" aria-hidden="true">${MARK[c.state] || '?'}</span><b class="name">${e(c.label)}</b><span class="say">${e(c.say)}</span></li>`).join('');
  }

  function shelf(v, e) {
    const on = v.snapshots.slice(0, v.shelf).reverse();              // oldest on the left, the newest on the right
    let html = on.map((s, i) => { const newest = i === on.length - 1;
      return `<li class="mem-jar${newest ? ' newest' : ''}" style="--h:${Number(s.height) || 0}" title="${e(s.when)} · ${e(s.size_h)}">
        <span class="mem-bar" aria-hidden="true"></span><span class="mem-lab" aria-hidden="true"><b>${e(String(s.day))}</b>${e(s.month)}</span>
        <span class="sr">${e(s.when)}, ${e(s.size_h)}${newest ? ', the newest' : ''}</span></li>`; }).join('');
    if (v.running) html += `<li class="mem-jar filling" style="--h:.5"><span class="mem-bar" aria-hidden="true"></span><span class="mem-lab" aria-hidden="true"><b>Now</b></span><span class="sr">A new snapshot, being made now</span></li>`;
    return html;
  }

  // Browsing history is kept on this browser first, then on the server for the signed-in person (4.67.0, "Synced places"
  // below); no text or titles are persisted. `at` is when the row was made (the server's time once it took the row) and
  // `pending` marks a row the server has not taken yet. `seen` is the server's `at` for that document when the waiting row
  // was made ('' when it had none): a waiting row wins only while the server still has that copy, so the clocks of two
  // devices are never compared.
  const recentKey = 'mnemosyne-recent-v1';
  const stamp = at => typeof at === 'string' && at.length <= 40 ? at : '';
  const keep = row => ({id:row.id, revision:row.revision, offset:row.offset, ...(stamp(row.at) ? {at:row.at} : {}), ...(row.pending === true ? {pending:true} : {}), ...(row.pending === true && typeof row.seen === 'string' && row.seen.length <= 40 ? {seen:row.seen} : {})});
  let sessionRecent = [], sessionRecentOnly = false;
  function recentReads() {
    if (sessionRecentOnly) return sessionRecent;
    try {
      const raw = localStorage.getItem(recentKey);
      if (!raw) return sessionRecent;
      if (raw.length > 10000) return [];
      const rows = JSON.parse(raw), ids = new Set();
      if (!Array.isArray(rows)) return [];
      return rows.filter(row => {
        if (!row || typeof row.id !== 'string' || typeof row.revision !== 'string' || !/^[a-f0-9]{64}$/.test(row.id) || !/^[a-f0-9]{64}$/.test(row.revision) ||
            !Number.isSafeInteger(row.offset) || row.offset < 0 || row.offset > 100000 || ids.has(row.id)) return false;
        ids.add(row.id); return true;
      }).slice(0, 10).map(keep);
    } catch (_) { return sessionRecent; }
  }
  // The book reader's places on this browser (plugins/memory/reader/reader.js, same key): rows with a cfi and how far through.
  function bookPlaces() {
    try {
      const all = JSON.parse(localStorage.getItem('mnemosyne-book-places-v1') || '{}');
      return Object.values(all && typeof all === 'object' ? all : {}).filter(r => r && /^[a-f0-9]{64}$/.test(r.id) && /^[a-f0-9]{64}$/.test(r.revision) && typeof r.cfi === 'string');
    } catch (_) { return []; }
  }
  function writeRecent(rows) {
    sessionRecent = rows.slice(0, 10);
    try { localStorage.setItem(recentKey, JSON.stringify(sessionRecent)); sessionRecentOnly = false; return true; }
    catch (_) { sessionRecentOnly = true; return false; }
  }
  function rememberRead(source, offset, seen) {
    const rows = recentReads(), before = rows.find(row => row.id === source.id);
    if (seen === undefined && before) seen = before.pending ? before.seen : before.at;   // the last server copy this browser knew
    return writeRecent([keep({id:source.id, revision:source.revision, offset, at:new Date().toISOString(), pending:true, seen}), ...rows.filter(row => row.id !== source.id)]);
  }
  // The server took this row: the local copy gets the server's time and stops waiting (only if it is still the same place).
  function settleRecent(row) {
    const rows = recentReads();
    if (rows.some(r => r.id === row.id && r.revision === row.revision && r.offset === row.offset && r.pending))
      writeRecent(rows.map(r => r.id === row.id ? keep({...row, pending:false}) : r));
  }

  // Saved places on this browser: rows {key: JSON [id, revision], offset, at?, pending?}, the last 100.
  const placeKey = 'mnemosyne-reading-places-v1';
  function localPlaces() {
    const raw = localStorage.getItem(placeKey);
    if (!raw || raw.length > 100000) return [];
    const rows = JSON.parse(raw);
    return Array.isArray(rows) ? rows.filter(row => row && typeof row.key === 'string' && row.key.length < 300 && Number.isSafeInteger(row.offset) && row.offset >= 0 && row.offset <= 100000).slice(-100)
      .map(row => ({key:row.key, offset:row.offset, ...(stamp(row.at) ? {at:row.at} : {}), ...(row.pending === true ? {pending:true} : {}), ...(row.pending === true && typeof row.seen === 'string' ? {seen:row.seen} : {})})) : [];
  }
  function storePlace(key, row) {      // throws when this browser cannot store
    let rows;
    try { rows = localPlaces(); } catch (_) { rows = []; }
    rows = rows.filter(r => r.key !== key);
    rows.push({key, offset:row.offset, ...(stamp(row.at) ? {at:row.at} : {}), ...(row.pending ? {pending:true} : {}), ...(row.pending && typeof row.seen === 'string' ? {seen:row.seen} : {})});
    localStorage.setItem(placeKey, JSON.stringify(rows.slice(-100)));
  }
  // The newer of two rows by `at`; a row without a time (made before 4.67.0) loses to one with a time.
  const time = at => Date.parse(stamp(at)) || 0;
  const newer = (a, b) => !a ? b : !b ? a : (time(b.at) > time(a.at) ? b : a);
  // This browser's row against the server's for one document. A waiting row wins while the server still has the copy it
  // replaced; settled rows both carry server times. Only a waiting row that never knew the server's copy falls back to `at`.
  const pick = (local, server) => !local ? server : !server ? local
    : local.pending && typeof local.seen === 'string' ? (server.at === local.seen ? local : server) : newer(server, local);

  // Reading settings (4.67.0, docs/mnemosyne-library.md): kept on this browser, never on the server. E-ink mode is Automatic,
  // On or Off; Automatic looks for a slow-refresh or monochrome screen, or an e-ink tablet's name in the browser's user agent.
  // The side index's vibration is off until the reader turns it on.
  const prefsKey = 'mnemosyne-reading-settings-v1', EINK_MODES = ['auto', 'on', 'off'];
  // BOOX/Onyx in any case; model names only as BOOX writes them (case-sensitive), so a phone called "nova 9" is not one.
  const EINK_UA = {test: ua => /\b(?:BOOX|Onyx)\b/i.test(ua) || /\b(?:NoteAir|NoteMax|Tab ?Ultra|Go ?10\.3|Palma|Poke ?\d|Nova ?(?:Air|Pro|\d)|Leaf ?\d)/.test(ua)};
  let sessionPrefs = null;
  function readingPrefs() {
    if (sessionPrefs) return {...sessionPrefs};
    try {
      const raw = JSON.parse(localStorage.getItem(prefsKey) || '{}') || {};
      return {eink: EINK_MODES.includes(raw.eink) ? raw.eink : 'auto', vibrate: raw.vibrate === true};
    } catch (_) { return {eink: 'auto', vibrate: false}; }
  }
  function savePrefs(prefs) {
    try { localStorage.setItem(prefsKey, JSON.stringify(prefs)); sessionPrefs = null; return true; }
    catch (_) { sessionPrefs = {...prefs}; return false; }
  }
  const einkScreen = () => matchMedia('(update: slow)').matches || matchMedia('(monochrome)').matches || EINK_UA.test(navigator.userAgent);
  const einkActive = () => { const m = readingPrefs().eink; return m === 'on' || (m === 'auto' && einkScreen()); };
  const applyEink = () => { document.documentElement.classList.toggle('eink', einkActive()); document.dispatchEvent(new Event('mnemosyne-eink')); };
  const EINK_SAY = {on: 'On: black and white, page by page, no motion.', off: 'Off: the usual colours and scrolling.'};
  const einkSay = m => EINK_SAY[m] || (einkScreen() ? 'Automatic: e-ink screen found.' : 'Automatic: not an e-ink screen.');

  function libraryUI(el, api, bin) {
    const $ = s => el.querySelector(s), e = api.esc;
    const removed = new MutationObserver(() => { if (!el.isConnected) { document.documentElement.classList.remove('eink'); removed.disconnect(); } });
    removed.observe(document.getElementById('main'), {childList: true, subtree: true});
    let request = 0, offset = 0, browsing = true;
    let activeLeaf = null;                          // the reader whose page Page Up/Page Down turn (e-ink)
    // Synced places (4.67.0, docs/mnemosyne-library.md): the server keeps the signed-in person's recent list and saved places
    // (ids and a section number only), so their other devices open the same place. Fetched once per visit to the Library and
    // again by Library home; rows still waiting on this browser are sent then, unless the server already has a newer one.
    const HEX = /^[a-f0-9]{64}$/;
    const goodRow = r => r && HEX.test(r.id) && HEX.test(r.revision) && Number.isSafeInteger(r.offset) && r.offset >= 0 && r.offset <= 100000 && time(r.at) > 0;
    const goodLists = d => d && Array.isArray(d.recent) && Array.isArray(d.saved) ? {recent:d.recent.filter(goodRow), saved:d.saved.filter(goodRow)} : null;
    let synced;                                     // undefined: not asked this visit; null: the server did not answer
    let queue = Promise.resolve(), fetching = null;
    // The server's row, or null when it did not take it. Sends wait in one queue, so the last place read is the last sent.
    // `current` (optional) re-reads the row just before sending and returns null when it no longer needs to go.
    function sendPlace(kind, row, current = () => row) {
      const run = queue.then(async () => {
        const now = current();
        if (!now) return null;
        const r = await api.post('library/place', {kind, id:now.id, revision:now.revision, offset:now.offset});
        const lists = r.ok ? goodLists(r.data) : null;
        if (lists) synced = lists;
        return lists?.[kind].find(x => x.id === now.id && x.revision === now.revision && x.offset === now.offset) || null;
      });
      queue = run.catch(() => null);
      return run;
    }
    const seenOn = (kind, id) => synced ? (synced[kind].find(x => x.id === id)?.at ?? '') : undefined;
    const onServer = (kind, id) => synced?.[kind].find(x => x.id === id) || null;
    function fetchPlaces(fresh = false) {
      if (fetching) return fetching;
      if (synced !== undefined && !fresh) return Promise.resolve(synced);
      fetching = (async () => {
        const r = await api.get('library/places');
        synced = (r.ok && goodLists(r.data)) || null;
        if (!synced) return null;
        // Waiting recent rows: sent when the server still has the copy they replaced, otherwise the server's copy is taken.
        for (const id of recentReads().filter(row => row.pending).map(row => row.id)) {
          const waiting = () => { const row = recentReads().find(x => x.id === id && x.pending); return row && pick(row, onServer('recent', id)) === row ? row : null; };
          if (!waiting()) { const s = onServer('recent', id), rows = recentReads(); if (s) writeRecent(rows.map(x => x.id === id && x.pending ? keep(s) : x)); continue; }
          const s = await sendPlace('recent', null, waiting); if (s) settleRecent(s);
        }
        let keys = [];
        try { keys = localPlaces().filter(row => row.pending).map(row => row.key); } catch (_) { /* nothing stored here */ }
        for (const key of keys) {
          let id, revision;
          try { [id, revision] = JSON.parse(key); } catch (_) { continue; }
          if (!HEX.test(id) || !HEX.test(revision)) continue;
          const mine = () => { try { return localPlaces().find(x => x.key === key && x.pending) || null; } catch (_) { return null; } };
          const waiting = () => { const row = mine(); return row && pick(row, onServer('saved', id)) === row ? {id, revision, offset:row.offset} : null; };
          if (!waiting()) {
            const row = mine(), s = onServer('saved', id);
            if (row) try { storePlace(key, s?.revision === revision ? s : {...row, pending:false}); } catch (_) { /* left waiting */ }
            continue;
          }
          const s = await sendPlace('saved', null, waiting);
          if (s) try { storePlace(key, s); } catch (_) { /* the server has it */ }
        }
        return synced;
      })().finally(() => { fetching = null; });
      return fetching;
    }
    // This browser's history first, then the server; the reading is never held up by the server.
    function remember(source, offsetRead) {
      const kept = rememberRead(source, offsetRead, seenOn('recent', source.id));
      sendPlace('recent', {id:source.id, revision:source.revision, offset:offsetRead}).then(s => { if (s) settleRecent(s); });
      return kept;
    }
    const params = () => new URLSearchParams({kind: $('#lib-kind').value, collection: $('#lib-collection').value});
    const status = msg => { $('#lib-status').textContent = msg; };
    const chapterLabel = c => (c.label === `Chapter ${Number(c.number)}` ? c.label : `Chapter ${Number(c.number)}: ${c.label}`) + (c.linear === false ? ' (additional material)' : '');
    const label = r => `${KIND_LABEL[r.kind] || r.kind} · ${r.collection}`;
    // The book reader (4.69.0, plugins/memory/reader/): an original EPUB or PDF in pages. Its format is the original's suffix.
    const bookFormat = d => /\.(epub|pdf)$/i.exec(d.original || '')?.[1].toLowerCase() || '';
    // The library's title goes along (4.69.1): a PDF often has no title of its own, and the reader showed "Book".
    const bookLink = d => api.url('plugins/memory/reader/?' + new URLSearchParams({id: d.id, revision: d.revision, format: bookFormat(d),
      ...(d.title ? {title: String(d.title).slice(0, 200)} : {}), ...(einkActive() ? {eink: '1'} : {})}));
    // The model previewer (4.74.0, plugins/memory/reader/model.html): a 3D model's original, by its recorded format
    const modelFormat = d => d.original && MODEL_FORMATS.includes(d.file_format) ? d.file_format : '';
    const modelLink = d => api.url('plugins/memory/reader/model.html?' + new URLSearchParams({id: d.id, revision: d.revision, format: modelFormat(d),
      ...(d.title ? {title: String(d.title).slice(0, 200)} : {}), ...(einkActive() ? {eink: '1'} : {})}));
    const original = (d, file) => api.url(`api/memory/library/${file}?id=${encodeURIComponent(d.id)}&revision=${encodeURIComponent(d.revision)}`);
    function item(r, passage, recent = null) {
      const id = passage ? r.source_id : r.id;
      return `<article class="lib-result${recent ? ' lib-recent' : ''}"><h4>${e(r.title)}</h4><p class="lib-meta">${e(label(r))}${recent && !recent.changed ? (recent.book ? ` · ${Math.round(recent.fraction * 100)}% read` : ` · Section ${recent.offset + 1}`) : ''}${passage && r.pdf_page ? ` · PDF page ${Number(r.pdf_page)}` : ''}${r.chapter ? ` · ${e(chapterLabel(r.chapter))}` : ''}</p>
        ${passage ? `<p class="lib-excerpt">${e(r.text.slice(0, 160))}${r.text.length > 160 ? '…' : ''}</p><details><summary>Read full passage</summary><p class="lib-full">${e(r.text)}</p><p class="lib-meta">${r.chapter ? e(chapterLabel(r.chapter)) + '.' : r.pdf_page ? `PDF page ${Number(r.pdf_page)}; printed page not recorded.` : 'Text source; no page number recorded.'} Keyword match, not a verified answer.</p></details>` : recent ? '' : `<p class="lib-meta">${e(r.health === 'ready' ? 'Searchable' : r.health)}${r.diagnostic ? ' · ' + e(r.diagnostic) : ''}</p>`}
        ${recent?.book ? `<a class="lib-continue lib-read-book" href="${e(bookLink(r))}">Continue reading</a>` : recent ? `<button type="button" class="lib-continue">${recent.changed ? 'Open updated document' : 'Continue reading'}</button>${recent.changed ? '<p class="lib-meta lib-recent-note">This document has changed. Open its current version from the beginning.</p>' : ''}` : ''}
        <details class="lib-source" data-source="${e(id)}" data-revision="${e(r.revision)}" data-page="${passage && r.pdf_page ? Number(r.pdf_page) : ''}" data-reader="${recent ? recent.offset : r.chapter ? Number(r.chapter.reader_offset) : ''}"><summary>Read source and details</summary><div class="lib-source-body"></div></details></article>`;
    }
    async function sourceDetail(details) {
      if (!details.open || details.dataset.loaded || details.dataset.loading) return;
      details.dataset.loading = '1';
      const body = details.querySelector('.lib-source-body'); body.textContent = 'Loading source…';
      const [r] = await Promise.all([api.get('library/source?id=' + encodeURIComponent(details.dataset.source) + '&revision=' + encodeURIComponent(details.dataset.revision)), fetchPlaces()]);
      delete details.dataset.loading;
      if (!details.isConnected || !details.open) return;
      if (!r.ok) { body.textContent = r.data?.msg || 'Could not load the source. Close and reopen to retry.'; return; }
      details.dataset.loaded = '1'; const d = r.data;
      body.innerHTML = `
        ${bookFormat(d) ? `<a class="lib-read-book" href="${e(bookLink(d))}">Read book</a>` : ''}
        ${modelFormat(d) ? `<a class="lib-read-book lib-preview-model" href="${e(modelLink(d))}">Preview model</a>` : ''}
        <details class="lib-reader"><summary>Read source text</summary><div class="lib-reader-body"><div class="lib-reader-tools"><button type="button" class="lib-save" data-sends disabled>Save place</button><button type="button" class="lib-resume" hidden>Resume reading</button></div><p class="lib-place-status lib-meta" role="status"></p><details class="lib-navigation"><summary>Jump to section</summary><form class="lib-jump"><label>Section number <input type="number" min="1" step="1" required inputmode="numeric" disabled></label><button type="submit" disabled>Read section</button></form></details><p class="lib-reader-status" role="status" tabindex="-1"></p><div class="lib-page" role="region" aria-label="Page of the source text"><p class="lib-reader-text lib-full"></p></div><p class="lib-page-status lib-meta" role="status" hidden></p><p class="lib-page-hint lib-meta" hidden>Tap the left or right edge, or press Page Up or Page Down, to turn the page.</p><div class="lib-reader-nav"><button type="button" class="lib-prev">Read previous section</button><button type="button" class="lib-next">Read next section</button></div></div></details>
        <details class="lib-file-details"><summary>View file details</summary><dl><dt>File format</dt><dd>${e(d.file_format || 'unknown')}</dd><dt>Authorship</dt><dd>${e(d.authorship)}</dd><dt>Source version</dt><dd>${e(d.source_version)}</dd><dt>Extraction</dt><dd>${e(d.health)} · ${e(d.extraction_version)}</dd><dt>Indexed</dt><dd>${e(d.indexed_at)}</dd><dt>Revision</dt><dd>${e(d.revision)}</dd></dl></details>
        ${d.url ? `<a href="${e(d.url)}" target="_blank" rel="noopener noreferrer">Open source website</a>` : ''}
        ${d.original ? `<p class="lib-meta">Original: ${e(d.original.split('/').pop())}</p>${bookFormat(d) === 'pdf' ? `<a class="lib-original" href="${e(original(d, 'original.pdf'))}" target="_blank" rel="noopener">Open original PDF<span class="sr"> (opens in a new tab)</span></a>`
          : modelFormat(d) ? `<a class="lib-original" href="${e(original(d, 'original.model'))}" download>Download the model file</a>` : ''}` : '<p class="lib-meta">No original file is connected to the viewer yet.</p>'}`;
      const reader = body.querySelector('.lib-reader'), readStatus = body.querySelector('.lib-reader-status');
      const text = body.querySelector('.lib-reader-text'), prev = body.querySelector('.lib-prev'), next = body.querySelector('.lib-next');
      const save = body.querySelector('.lib-save'), resume = body.querySelector('.lib-resume');
      const placeStatus = body.querySelector('.lib-place-status'), jump = body.querySelector('.lib-jump');
      const section = jump.querySelector('input'), jumpButton = jump.querySelector('button');
      const identity = JSON.stringify([d.id, d.revision]);
      // The saved place is the newer of this browser's and the server's; the server's counts only for this revision.
      let local = null;
      try { local = localPlaces().find(row => row.key === identity) || null; } catch (_) { /* Reading works without storage. */ }
      const remote = onServer('saved', d.id)?.revision === d.revision ? onServer('saved', d.id) : null;
      const best = pick(local, remote);
      let saved = best ? best.offset : null;
      // where: 'synced' (the server has it), 'waiting' (this browser only, sent when the server answers), 'local' (older place)
      let where = !best ? '' : best === remote || remote?.offset === best.offset ? 'synced' : best.pending ? 'waiting' : 'local';
      const PLACE_SAY = {synced: n => `Saved section ${n}. Your other devices will open it here.`,
        waiting: n => `Saved section ${n} on this browser. Other devices get it when the server answers.`, local: n => `Saved section ${n} on this browser.`};
      function showPlace(message) {
        resume.hidden = saved === null;
        placeStatus.textContent = message || (saved === null ? 'Save a place to return later.' : PLACE_SAY[where](saved + 1));
      }
      showPlace();
      let readOffset = 0, readTotal = 0, reading = false, loaded = false;
      // E-ink paging (4.67.0): the section's text in screen-high CSS columns, one column shown; a tap on the left or right
      // quarter, PageUp/PageDown or the arrow keys turn the page, and past either end they open the neighbouring section.
      // `anchor` is the text offset at the top of the shown page, so a rotation or a resize keeps the same text in view.
      const leaf = body.querySelector('.lib-page'), pageStatus = body.querySelector('.lib-page-status'), pageHint = body.querySelector('.lib-page-hint');
      const GAP = 32;
      let page = 0, pages = 1, anchor = 0;
      const paged = () => document.documentElement.classList.contains('eink');
      const step = () => text.clientWidth + GAP;
      function goPage(n) {
        page = Math.max(0, Math.min(pages - 1, n)); text.scrollLeft = page * step();
        pageStatus.textContent = `Page ${page + 1} of ${pages}`;
        const b = text.getBoundingClientRect(), x = b.left + 2, y = b.top + 8;
        // caretRangeFromPoint (Chromium, WebKit) or caretPositionFromPoint (Firefox); unchanged when neither finds the text.
        const r = document.caretRangeFromPoint?.(x, y), p = r ? null : document.caretPositionFromPoint?.(x, y);
        const node = r ? r.startContainer : p?.offsetNode, off = r ? r.startOffset : p?.offset;
        if (node && text.contains(node)) anchor = off;
        else if (page === 0) anchor = 0;
      }
      function pageOf(offset) {
        const node = text.firstChild;
        if (!node || !offset) return 0;
        const r = document.createRange(); r.setStart(node, Math.min(offset, node.length)); r.collapse(true);
        return Math.floor((r.getBoundingClientRect().left - text.getBoundingClientRect().left + text.scrollLeft + 1) / step());
      }
      function layout(at = null) {
        const on = paged() && loaded;
        text.classList.toggle('paged', on); pageStatus.hidden = !on; pageHint.hidden = !on;
        if (on) leaf.tabIndex = 0; else leaf.removeAttribute('tabindex');
        if (!on) { text.scrollLeft = 0; return; }
        text.style.setProperty('--colw', text.clientWidth + 'px');
        pages = Math.max(1, Math.round((text.scrollWidth + GAP) / step()));
        goPage(at === 'last' ? pages - 1 : at === 'first' ? 0 : pageOf(anchor));
      }
      function turn(dir) {
        if (reading || !text.classList.contains('paged')) return;
        if (dir > 0) { if (page < pages - 1) goPage(page + 1); else if (!next.disabled) readSection(readOffset + 1, false, 'first'); }
        else if (page > 0) goPage(page - 1); else if (!prev.disabled) readSection(readOffset - 1, false, 'last');
      }
      leaf.addEventListener('click', event => {
        if (!text.classList.contains('paged') || String(getSelection())) return;
        const b = leaf.getBoundingClientRect(), x = (event.clientX - b.left) / b.width;
        if (x < 0.25) turn(-1); else if (x > 0.75) turn(1);
      });
      leaf.addEventListener('keydown', event => {
        const dir = {PageDown: 1, ArrowRight: 1, PageUp: -1, ArrowLeft: -1}[event.key];
        if (!dir || !text.classList.contains('paged')) return;
        event.preventDefault(); turn(dir);
      });
      // An e-ink tablet's page buttons send Page Up/Page Down to the document, so the reader used last takes them
      // wherever focus is, except in a form field.
      const claim = () => { activeLeaf = leaf; };
      leaf.addEventListener('pointerdown', claim); leaf.addEventListener('focusin', claim);
      const pageKeys = event => {
        if (!leaf.isConnected) { document.removeEventListener('keydown', pageKeys); return; }
        const dir = {PageDown: 1, PageUp: -1}[event.key];
        if (!dir || event.defaultPrevented || activeLeaf !== leaf || !text.classList.contains('paged') || !reader.open) return;
        if (event.target.closest?.('input, select, textarea, [contenteditable]')) return;
        event.preventDefault(); turn(dir);
      };
      document.addEventListener('keydown', pageKeys);
      new ResizeObserver(() => { if (leaf.isConnected) layout(); }).observe(leaf);
      const relayout = () => { if (!leaf.isConnected) document.removeEventListener('mnemosyne-eink', relayout); else layout(); };
      document.addEventListener('mnemosyne-eink', relayout);
      prev.disabled = true; next.disabled = true;
      async function readSection(offset, initial = false, at = 'first') {
        if (reading) return;
        reading = true; prev.disabled = true; next.disabled = true; save.disabled = true; resume.disabled = true; section.disabled = true; jumpButton.disabled = true; readStatus.textContent = 'Loading text…';
        const params = new URLSearchParams({id:d.id, revision:d.revision, offset});
        if (initial && details.dataset.page) params.set('pdf_page', details.dataset.page);
        if (initial && details.dataset.reader) params.set('offset', details.dataset.reader);
        const result = await api.get('library/read?' + params);
        if (!body.isConnected) return;
        reading = false; resume.disabled = false;
        if (!result.ok) {
          readStatus.textContent = result.data?.msg || 'Could not load text. Close and reopen to retry. Your current text is kept.';
          save.disabled = readTotal === 0; section.disabled = readTotal === 0; jumpButton.disabled = readTotal === 0;
          loaded = false; prev.disabled = readOffset <= 0; next.disabled = readOffset + 1 >= readTotal; return;
        }
        const data = result.data;
        if (!data.available) { loaded = false; readStatus.textContent = data.reason || 'No reviewed text is available.'; save.disabled = readTotal === 0; section.disabled = readTotal === 0; jumpButton.disabled = readTotal === 0; prev.disabled = readOffset <= 0; next.disabled = readOffset + 1 >= readTotal; return; }
        loaded = true; readOffset = data.offset; readTotal = data.total;
        save.disabled = false; section.disabled = false; jumpButton.disabled = false;
        if (saved !== null && saved >= readTotal) { saved = null; showPlace('The saved section is unavailable. Save a new place in this document.'); }
        if (reader.open && details.open && !remember(d, readOffset)) showPlace('Reading history is kept for this visit only; this browser could not save it.');
        section.max = String(readTotal); section.value = String(readOffset + 1);
        const block = data.blocks[0];
        text.textContent = block.text || '(No extracted text on this page.)';
        readStatus.textContent = `Section ${readOffset + 1} of ${readTotal}${block.pdf_page ? ` · PDF page ${block.pdf_page}; printed page not recorded` : ''}${block.chapter ? ` · ${chapterLabel(block.chapter)}` : ''}. Extracted text; check the original for layout.`;
        prev.disabled = readOffset <= 0; next.disabled = readOffset + 1 >= readTotal;
        layout(at); activeLeaf = leaf;
        if (initial && text.classList.contains('paged')) readStatus.scrollIntoView({block:'start'});   // the whole page on the screen
        if (!initial) {
          if (text.classList.contains('paged') && leaf.contains(document.activeElement)) leaf.focus({preventScroll:true});
          else readStatus.focus({preventScroll:true});
          readStatus.scrollIntoView({block:'start'});
        }
      }
      reader.addEventListener('toggle', () => {
        if (!reader.open) return;
        if (!loaded) readSection(readOffset, readTotal === 0);
        else if (details.open && !remember(d, readOffset)) showPlace('Reading history is kept for this visit only; this browser could not save it.');
      });
      details.addEventListener('toggle', () => {
        if (details.open && reader.open && loaded && !remember(d, readOffset)) showPlace('Reading history is kept for this visit only; this browser could not save it.');
      });
      if (details.dataset.continue) reader.open = true;
      // Save place: this browser first, then the server. Either one is enough to keep the place.
      save.addEventListener('click', async () => {
        if (reading || readTotal === 0) return;
        const placeAt = readOffset, row = {id:d.id, revision:d.revision, offset:placeAt};
        let here = true;
        let seen = seenOn('saved', d.id);
        if (seen === undefined && local) seen = local.pending ? local.seen : local.at;
        try { storePlace(identity, {...row, at:new Date().toISOString(), pending:true, seen}); local = {key:identity, ...row, pending:true, seen}; } catch (_) { here = false; }
        if (here) { saved = placeAt; where = 'waiting'; showPlace(); }
        save.disabled = true;
        const s = await sendPlace('saved', row);
        if (!body.isConnected) return;
        save.disabled = reading || readTotal === 0;
        if (s) { try { storePlace(identity, s); } catch (_) { /* the server has it */ } saved = placeAt; where = 'synced'; showPlace(); }
        else if (!here) showPlace('This browser could not save your place. You can keep reading.');
      });
      resume.addEventListener('click', () => { if (saved !== null) readSection(saved); });
      jump.addEventListener('submit', event => {
        event.preventDefault();
        const target = Number(section.value);
        if (Number.isSafeInteger(target) && target >= 1 && target <= readTotal) readSection(target - 1);
      });
      prev.addEventListener('click', () => readSection(readOffset - 1));
      next.addEventListener('click', () => readSection(readOffset + 1));
    }
    function wire() { el.querySelectorAll('.lib-source:not([data-wired])').forEach(d => {
      d.dataset.wired = '1'; d.addEventListener('toggle', () => sourceDetail(d));
      d.closest('article').querySelector('button.lib-continue')?.addEventListener('click', event => {
        d.dataset.continue = '1'; d.open = true;
        if (d.dataset.loaded) d.querySelector('.lib-reader').open = true;
        event.currentTarget.hidden = true;
      });
    }); }
    // Library home: this browser's recent list merged with the server's by document, the newer row winning, newest first.
    async function home() {
      const seq = ++request;
      bin.count();                                  // "Bin: 2 to decide, 1 approved" beside Open the bin (4.73.0)
      $('#lib-heading').textContent = 'Recently checked out';
      $('#lib-more').hidden = true; $('#lib-totals').textContent = '';
      status('Loading your recently checked out documents…');
      const server = await Promise.race([fetchPlaces(true), new Promise(done => setTimeout(() => done(null), 2500))]);
      if (seq !== request || !el.isConnected) return;
      const byId = new Map(), local = new Map(recentReads().map(row => [row.id, row]));
      for (const row of server?.recent || []) byId.set(row.id, pick(local.get(row.id), row));
      for (const [id, row] of local) if (!byId.has(id)) byId.set(id, row);
      for (const row of bookPlaces()) { const had = byId.get(row.id); if (!had || time(row.at) > time(had.at)) byId.set(row.id, row); }
      const rows = [...byId.values()].sort((a, b) => time(b.at) - time(a.at)).slice(0, 10);
      if (!rows.length) { await load(true, false, true); return; }
      const results = await Promise.all(rows.map(row => api.get('library/source?id=' + encodeURIComponent(row.id))));
      if (seq !== request || !el.isConnected) return;
      $('#lib-results').innerHTML = results.map((result, i) => {
        if (!result.ok) return `<article class="lib-result"><h4>Unavailable document</h4><p class="lib-meta">${result.status === 404 ? 'This document is no longer in the current catalog.' : 'Could not load this document. Choose Library home to retry.'}</p></article>`;
        const d = result.data, changed = d.revision !== rows[i].revision;
        const book = !changed && typeof rows[i].cfi === 'string' && bookFormat(d) !== '';
        return item(d, false, {changed, offset:changed ? 0 : Number(rows[i].offset) || 0, book, fraction:Number(rows[i].fraction) || 0});
      }).join('');
      status(`Your last ${rows.length} checked out documents${server ? '' : ' on this browser'}. Nothing is moved or locked.`);
      wire();
    }
    async function load(browse, more = false, emptyHome = false) {
      const seq = ++request, query = $('#lib-query').value.trim(); browsing = browse;
      const nextOffset = more ? offset + 30 : 0;
      $('#lib-heading').textContent = emptyHome ? 'Your library' : browse ? 'Browse shelves' : 'Search library';
      const p = params();
      $('#lib-scope').textContent = $('#lib-kind').selectedOptions[0].textContent;
      if (!browse && !query) { status('Enter a topic or phrase, or browse your sources.'); return; }
      if (browse) { p.set('health', $('#lib-health').value); p.set('offset', nextOffset); }
      else p.set('q', query);
      $('#lib-more').hidden = true; status(browse ? 'Loading sources…' : 'Searching your sources…');
      const r = await api.get('library/' + (browse ? 'catalog' : 'search') + '?' + p);
      if (seq !== request || !el.isConnected) return;
      if (!r.ok) { $('#lib-more').hidden = !more; status(r.data?.msg || 'The library did not answer. Your previous results are kept.'); return; }
      const d = r.data, rows = browse ? d.sources : d.passages;
      if (d.configured === false) { status('Your library has not been connected yet. Backups are available below.'); $('#lib-results').replaceChildren(); return; }
      if (browse) {
        offset = nextOffset;
        const total = Object.values(d.totals).reduce((a, b) => a + b, 0);
        $('#lib-totals').textContent = `${total} catalogued · ${d.totals.ready || 0} searchable`;
        if (!$('#lib-collection').dataset.loaded) {
          d.collections.forEach(c => { const o = document.createElement('option');o.value = c;o.textContent = c;$('#lib-collection').append(o); });
          $('#lib-collection').dataset.loaded = '1';
        }
        status(d.total ? `${Math.min(offset + rows.length, d.total)} of ${d.total} sources in this view.` : 'No sources in this view. Try another filter.');
        $('#lib-more').hidden = offset + rows.length >= d.total;
      } else status(rows.length ? `${rows.length} matching passages. Open a passage to check its context.` : 'No matching passages in this scope. Try different words or source filters.');
      if (emptyHome) status('No recently checked out documents yet. Browse your sources below or search to start reading.');
      const content = rows.map(r => item(r, !browse)).join('');
      if (more) $('#lib-results').insertAdjacentHTML('beforeend', content); else { $('#lib-results').innerHTML = content; }
      wire();
    }
    $('#lib-search').addEventListener('submit', event => { event.preventDefault(); load(false); });
    $('#lib-browse').addEventListener('click', () => load(true));
    $('#lib-more').addEventListener('click', () => load(true, true));
    $('#lib-home').addEventListener('click', home);
    const prefs = readingPrefs(), modeSelect = $('#lib-eink'), vibrateBox = $('#lib-vibrate');
    const sayPrefs = kept => { $('#lib-settings-say').textContent = einkSay(readingPrefs().eink) + (kept ? '' : ' This browser could not keep the setting; it applies until you leave.'); };
    /* The preview is sandboxed without storage, so the vibration and e-ink choices travel in its link. */
    const previewLink = $('#lib-preview'), previewHref = previewLink.getAttribute('href');
    const linkPrefs = () => {
      const q = [readingPrefs().vibrate && 'vibrate=1', einkActive() && 'eink=1'].filter(Boolean).join('&');
      previewLink.setAttribute('href', previewHref + (q ? '?' + q : ''));
    };
    modeSelect.value = prefs.eink; vibrateBox.checked = prefs.vibrate; applyEink(); sayPrefs(true); linkPrefs();
    modeSelect.addEventListener('change', () => { const kept = savePrefs({...readingPrefs(), eink: modeSelect.value}); applyEink(); sayPrefs(kept); linkPrefs(); });
    vibrateBox.addEventListener('change', () => { sayPrefs(savePrefs({...readingPrefs(), vibrate: vibrateBox.checked})); linkPrefs(); });
    for (const id of ['#lib-kind', '#lib-collection', '#lib-health']) $(id).addEventListener('change', () => load(id === '#lib-health' ? true : browsing));
    home();
  }

  // Mnemosyne's bin (4.73.0, docs/mnemosyne-bin.md): new files wait here until a sorter (Claude, Codex, Antigravity or a
  // person, with bin_cli.py) proposes where each belongs. The owner approves here, then reviews and holds to publish: add-only,
  // after a backup of the catalog. Uploads go one file after another, in 512 KiB chunks inside JSON (POST stays JSON-only).
  // Every decision names the proposal on the owner's screen (seen), so a re-sort in the meantime is never approved unseen,
  // and each can be undone from its confirmation. Returns count(), for Library home's "Bin: 2 to decide, 1 approved" line.
  const BIN_CHUNK = 524288, deviceKey = 'mnemosyne-bin-device';
  const DONE_SAY = {approve: n => `Approved ${n}.`, reject: n => `Rejected ${n}.`, keep: n => `Kept ${n} for you.`};
  const VERB = {approve: 'Approve', keep: 'Move to Kept', reject: 'Reject'};   // one label for one verdict, named after its group (round 3)
  const WAS = {approve: 'approved', keep: 'kept', reject: 'rejected'};
  const KIND_SAY = {paper: 'a paper', book: 'a book', summary: 'a summary', note: 'a note', guide: 'a guide', learning: 'one of our learnings', model: 'a 3D model', unknown: 'an unclassified source'};
  const STATE_SAY = {approved: 'Approved: Publish approved puts it in the library.', rejected: 'Rejected. Its file stays in the bin.'};
  // what the owner can do in each state, in this order; Reject sits apart, on the right, away from Approve
  const ACTS = {proposed: ['approve', 'keep', 'reject'], kept: ['approve', 'reject'], new: ['keep', 'reject'], approved: ['keep', 'reject'], rejected: ['keep']};
  const SORTERS = 'Claude, Codex or Antigravity';
  const GROUPS = [['proposed', 'To decide', ''], ['approved', 'Approved, ready to publish', ''],
    ['new', 'Waiting for a sorter', `Ask ${SORTERS} to sort the bin; each file gets a suggested place.`],
    ['kept', 'Kept for you', `These wait for you. Approve where a place is suggested, ask ${SORTERS} to sort them again, or reject them.`]];
  // the server's reasons for holding an item (bin.py), in plain words; any other reason is shown as it comes
  const HELD_SAY = {
    'Very little extracted text; inspect for scan or incomplete extraction': 'very little text came out of it; it may be a scan',
    'Damaged characters in extraction': 'some of its text came out damaged',
    'Extracted page separators disagree with physical PDF pages': 'its pages did not come out cleanly',
    'No PDF text extractor on this server.': 'this server cannot read PDF text yet',
    'PDF text extraction failed.': 'its text could not be read',
    'Word files need the optional DOCX importer on this server.': 'this server cannot read Word files yet',
    'The file could not be read; it may be damaged.': 'the file could not be read; it may be damaged'};
  const unstop = s => String(s || '').trim().replace(/[\s.!?;:,]+$/, '');      // "…damaged." + "." never makes ".."
  const lower = s => /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;   // a server sentence inside ours: "…: that file is empty"
  const cap = s => String(s || '').replace(/^[a-z]/, c => c.toUpperCase());
  const heldSay = (diagnostic, health) => HELD_SAY[diagnostic] || unstop(diagnostic || health);
  const bytes = n => { n = Number(n) || 0; return n < 1024 ? `${n} bytes` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`; };
  const when = iso => { const d = new Date(iso); return isNaN(d) ? String(iso || '') : d.toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}); };
  const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
  const asBase64 = blob => new Promise((done, fail) => {
    const r = new FileReader(); r.onload = () => done(String(r.result).split(',', 2)[1] || ''); r.onerror = () => fail(r.error); r.readAsDataURL(blob);
  });

  function binUI(el, api) {
    const $ = s => el.querySelector(s), e = api.esc;
    // the bin's one status line; an Undo beside it lasts as long as the sentence it undoes (4.73.0 review: no 8 s race to the toast)
    const say = (msg, undo) => { $('#bin-status').textContent = msg; const u = $('#bin-undo'); u.hidden = !undo; u.onclick = undo || null; };
    let plan = null, queue = [], sending = false, failed = [];
    function homeLine(d) {
      const c = d.counts || {}, decide = Number(c.proposed) || 0, approved = Number(c.approved) || 0;
      const parts = [decide && `${decide} to decide`, approved && `${approved} approved`].filter(Boolean);
      $('#lib-bin-say').textContent = parts.length ? `Bin: ${parts.join(', ')}` : '';
    }

    function proposal(p) {
      if (!p) return '<p>Not sorted yet.</p>';
      const what = p.action === 'add' ? `add to ${e(p.collection)} as ${e(KIND_SAY[p.kind] || p.kind)}: “${e(p.title)}”`
        : p.action === 'reject' ? `reject${p.duplicate_of ? ' (it repeats a source already in the library)' : ''}`
        : 'keep it in the bin; it could not tell what this is';
      return `<p>Sorter suggests: ${what}</p><p class="lib-meta">Sorted by ${e(cap(p.sorter))}: ${e(p.reason)}</p>`;
    }
    function card(i) {
      const p = i.proposal, o = i.origin || {}, hid = 'bin-n-' + i.id, pub = i.published;
      const from = o.device || (o.via === 'drop' ? 'the drop folder' : 'an upload');
      const state = i.state === 'published' ? `<p class="bin-state">Published.${pub && pub.health !== 'ready' ? ` Not searchable yet: ${e(heldSay(pub.diagnostic, pub.health))}.` : ''}</p>`
        : STATE_SAY[i.state] ? `<p class="bin-state">${STATE_SAY[i.state]}</p>` : '';
      const acts = (ACTS[i.state] || []).filter(v => v !== 'approve' || p?.action === 'add');
      const buttons = acts.map(v => `<button type="button" data-sends data-verdict="${v}" aria-describedby="${e(hid)}"${v === 'reject' ? ' class="bin-reject"' : ''}>${VERB[v]}</button>`).join('');
      return `<article class="lib-result bin-item" data-id="${e(i.id)}" data-name="${e(i.name)}" data-seen="${e(p?.ref || '')}">
        <h5 id="${e(hid)}" tabindex="-1">${e(i.name)}</h5>
        <p class="lib-meta">${e(i.format === 'other' ? 'Other file' : i.format === 'zip' ? 'ZIP with a 3D model' : String(i.format).toUpperCase())} · ${e(bytes(i.size))} · From ${e(from)} · ${e(when(i.received_at))}</p>
        ${o.note ? `<p class="lib-meta">${e(o.note)}</p>` : ''}${proposal(p)}${state}
        ${buttons ? `<div class="bin-acts">${buttons}</div>` : ''}</article>`;
    }
    function render(d) {
      const items = Array.isArray(d.items) ? d.items : [], c = d.counts || {}, u = d.usage || {}, drops = d.drops || {};
      const of = (...states) => items.filter(i => states.includes(i.state));
      const done = of('rejected', 'published'), wasOpen = $('#bin-items .bin-done')?.open;
      const html = GROUPS.map(([state, title, help]) => {
        const list = of(state);
        return list.length ? `<div class="bin-group" data-group="${state}"><h4>${title} (${Number(c[state]) || list.length})</h4>${help ? `<p class="lib-meta">${help}</p>` : ''}${list.map(card).join('')}</div>` : '';
      }).join('') + (done.length ? `<details class="bin-done" data-group="done"${wasOpen ? ' open' : ''}><summary><h4>Rejected and published (${(Number(c.rejected) || 0) + (Number(c.published) || 0) || done.length})</h4></summary>${done.map(card).join('')}</details>` : '');
      $('#bin-items').innerHTML = html || '<p class="lib-meta">The bin is empty. Upload files here; agents and other devices can drop them in too.</p>';
      const n = Number(c.approved) || 0, review = $('#bin-review');
      review.textContent = `Publish approved (${n})`; review.hidden = !n;
      $('#bin-counts').textContent = [u.items ? `${u.items} in the bin, ${bytes(u.bytes)} of 10 GB.` : '',
        drops.waiting ? `${many(drops.waiting, 'dropped file arrives', 'dropped files arrive')} within a minute.` : '',
        drops.set_aside ? `${many(drops.set_aside, 'dropped file was', 'dropped files were')} set aside in the drop folder: a link, unreadable or too large.` : '',
        drops.disk ? 'The server\'s disk is full or failing, so dropped files wait in the drop folder.'
          : drops.stuck ? `${many(drops.stuck, 'dropped file', 'dropped files')} could not be taken in this time; ${drops.stuck === 1 ? 'it waits' : 'they wait'} in the drop folder for the next try.` : '',
        drops.full && !u.full ? 'A dropped file waits in the drop folder: it would take the bin past 10 GB.' : '',
        d.hidden ? `${many(d.hidden, 'older item is', 'older items are')} not shown.` : '',
        u.full ? 'The bin is full: approve, reject or keep what is in it first.' : ''].filter(Boolean).join(' ');
      homeLine(d);
    }
    // a review is only good for the bin it saw: anything that changes the bin puts the hold away
    function forget() { plan = null; $('#bin-hold').hidden = true; $('#bin-ready').textContent = ''; $('#bin-plan').replaceChildren(); }
    async function load() {
      const r = await api.get('library/bin');
      if (!el.isConnected) return false;
      if (!r.ok) { say(r.data?.msg || 'The bin did not answer. Choose Open the bin to try again.'); return false; }
      render(r.data); return true;
    }
    async function count() {
      const r = await api.get('library/bin');
      if (!el.isConnected) return;
      if (r.status === 403) { $('#lib-bin').hidden = true; $('#lib-bin-say').textContent = ''; return; }   // the owner's alone
      if (r.ok && r.data) homeLine(r.data);
    }
    // focus after a decision: the next card of its group, so triage goes on down the list (4.73.0 review), else the item's
    // own name if it is still on screen, else the heading. After an undo or a re-sort: the item itself first.
    const onScreen = node => !!node && !node.closest('details:not([open])') && !node.closest('[hidden]');
    function focusFirst(...ids) {
      for (const id of ids) { const n = id && el.querySelector(`#bin-n-${CSS.escape(id)}`); if (onScreen(n)) return n.focus(); }
      $('#bin-heading').focus();
    }

    // one file: chunks in order, a bar for the eyes; the server's sentence when it is in ("Added …", "Already in the bin.").
    // A refusal is final (too big, empty, the bin full) or worth sending again (cut off, no answer, the bin unavailable).
    function progress(file, sent) {
      $('#bin-progress').hidden = !file;
      if (!file) return;
      const pct = file.size ? Math.floor(sent * 100 / file.size) : 0;
      $('#bin-bar').value = pct; $('#bin-bar-say').textContent = `${file.name}: ${pct}%`;
    }
    async function send(file) {
      const device = $('#bin-from').value.trim().slice(0, 60);
      let upload = '', index = 0, sent = 0;
      for (;;) {
        progress(file, sent);
        let data;
        try { data = await asBase64(file.slice(sent, sent + BIN_CHUNK)); } catch (_) { return {ok: false, again: false, why: 'this device could not read it'}; }
        const r = await api.post('library/bin/upload', {upload, name: file.name, size: file.size, index, data, device});
        if (!r.ok) {
          if (r.status === 400 && !r.data?.again) return {ok: false, again: false, why: lower(unstop(r.data?.msg)) || 'the server refused it'};
          return {ok: false, again: true, why: r.status === 0 ? 'the server did not answer' : r.status === 400 ? 'the upload was cut off' : lower(unstop(r.data?.msg)) || 'the server could not take it'};
        }
        if (r.data.done) return {ok: true, msg: r.data.msg};
        upload = r.data.upload; sent = r.data.received; index++;
      }
    }
    function showFailures(stopped) {      // stays until it is resolved: a decision or a publication never clears it
      const box = $('#bin-fail');
      box.innerHTML = failed.map(f => `<p>${e(f.text)}</p>`).join(''); box.classList.toggle('mem-warn', failed.length > 0);
      $('#bin-again').hidden = !stopped;
    }
    // while files go, Upload files says Uploading… and takes no new picks (aria-disabled: it keeps focus); focus that was on
    // Send again waits there, and comes back to Send again if the queue stops again (4.73.0 review)
    const up = $('#bin-upload');
    function busy(on) {
      sending = on; up.textContent = on ? 'Uploading…' : 'Upload files';
      if (on) up.setAttribute('aria-disabled', 'true'); else up.removeAttribute('aria-disabled');
    }
    async function sendAll(again) {
      if (sending || !queue.length) return;
      const fromAgain = document.activeElement === $('#bin-again');
      busy(true); forget();
      if (fromAgain) up.focus();
      failed = again ? failed.filter(f => !f.again) : []; showFailures(false);
      const total = queue.length, said = [];
      let stopped = false;
      try {
        while (queue.length) {
          const file = queue[0];
          say(total > 1 ? `Uploading ${file.name} (${total - queue.length + 1} of ${total})…` : `Uploading ${file.name}…`);
          const r = await send(file);
          if (r.ok) { said.push(total > 1 && !r.msg.includes(file.name) ? `${file.name}: ${r.msg}` : r.msg); queue.shift(); continue; }
          if (r.again) { failed.push({again: true, text: `${file.name} was not uploaded: ${r.why}. Choose Send again to retry it from the start.`}); stopped = true; break; }
          failed.push({again: false, text: `${file.name} was not uploaded: ${r.why}.`}); queue.shift();
        }
        const waiting = stopped ? queue.length - 1 : 0;
        say([...said, waiting ? `${many(waiting, 'more file waits', 'more files wait')} for Send again.` : ''].filter(Boolean).join(' '));
      } finally {
        busy(false); progress(null); showFailures(stopped); await load();
        const at = document.activeElement;
        if (at === up || !at || at === document.body) (stopped ? $('#bin-again') : up).focus();
      }
    }
    const pick = $('#bin-files');
    up.addEventListener('click', () => { if (!sending) pick.click(); });
    pick.addEventListener('change', () => { if (sending || !pick.files.length) return; queue = [...pick.files]; pick.value = ''; sendAll(false); });
    $('#bin-again').addEventListener('click', () => sendAll(true));
    try { $('#bin-from').value = localStorage.getItem(deviceKey) || ''; } catch (_) { /* nothing stored here */ }
    $('#bin-from').addEventListener('change', () => { try { localStorage.setItem(deviceKey, $('#bin-from').value.trim().slice(0, 60)); } catch (_) { /* kept for this visit */ } });

    // busy, not disabled: a disabled button drops keyboard focus to the page body while the answer comes (round 3)
    const pending = (b, on) => on ? b.setAttribute('aria-disabled', 'true') : b.removeAttribute('aria-disabled');
    const isPending = b => b.getAttribute('aria-disabled') === 'true';
    async function undo(id, name, verdict) {      // from the bin's Undo or the toast's: one at a time
      const u = $('#bin-undo');
      if (isPending(u)) return;
      api.toast.hide?.(); pending(u, true);
      const art = el.querySelector(`.bin-item[data-id="${CSS.escape(id)}"]`);
      const r = await api.post('library/bin/decide', {id, verdict: 'undo', seen: art ? art.dataset.seen : ''});
      pending(u, false);
      if (!r.ok && r.status !== 400) {    // no answer: the decision stands, and its Undo stays to try again (round 3)
        say(`The server did not answer; ${name} is still ${WAS[verdict]}. Choose Undo to try again.`, () => undo(id, name, verdict));
        u.focus(); return;
      }
      say(r.ok ? `Put ${name} back as it was.` : r.data?.msg || 'The server did not answer; nothing changed.');
      await load(); focusFirst(id);
    }
    $('#bin-items').addEventListener('click', async event => {
      const btn = event.target.closest('button[data-verdict]');
      if (!btn || isPending(btn)) return;
      const art = btn.closest('.bin-item'), {id, name, seen} = art.dataset, verdict = btn.dataset.verdict;
      const cards = [...art.closest('[data-group]').querySelectorAll('.bin-item')], at = cards.indexOf(art);
      const next = (cards[at + 1] || cards[at - 1])?.dataset.id;
      pending(btn, true); forget();
      const r = await api.post('library/bin/decide', {id, verdict, seen});
      if (!r.ok) {
        say(r.data?.msg || 'The server did not answer; nothing changed.');
        if (r.status === 400) { await load(); focusFirst(id, next); } else pending(btn, false);     // a re-sort: show what it says now
        return;
      }
      const text = DONE_SAY[verdict](name), back = () => undo(id, name, verdict);
      say(text, back); api.toast(text, {label: 'Undo', fn: back}, {quiet: true});    // the status line speaks; the toast is for the eyes
      await load();
      focusFirst(next, id);                // never a button: a second Enter decides nothing
    });
    $('#bin-review').addEventListener('click', async () => {
      forget(); say('Checking what will be published…');
      const r = await api.post('library/bin/review', {});
      if (!r.ok) { say(r.data?.msg || 'The server did not answer; nothing was published.'); return; }
      const d = r.data, rows = Array.isArray(d.items) ? d.items : [], held = rows.filter(i => i.health !== 'ready').length;
      plan = d.plan; say('');
      const n = rows.length, now = n - held;
      $('#bin-ready').textContent = `Ready to publish ${n}` + (!held ? (n === 1 ? ', searchable now.' : ', all searchable now.')
        : !now ? (n === 1 ? ', not searchable yet.' : ', none searchable yet.') : `: ${now} searchable now, ${held} not searchable yet.`)
        + (d.remaining ? ` ${many(d.remaining, 'more approved file goes', 'more approved files go')} in the next round.` : '');
      $('#bin-plan').innerHTML = rows.map(i => `<li>${e(i.title || i.name)} into ${e(i.collection)}`
        + (i.previous_title ? `, ${i.action === 'restored' ? 'bringing back' : 'updating'} “${e(i.previous_title)}”` : '')
        + (i.health !== 'ready' ? `: not searchable yet, ${e(heldSay(i.diagnostic, i.health))}` : i.kind === 'model' && i.diagnostic ? ` (${e(lower(unstop(i.diagnostic)))})` : '') + '</li>').join('');
      const hold = $('#bin-hold'); hold.hidden = false; hold.focus();
    });
    api.holdConfirm($('#bin-hold'), async () => {
      if (!plan) return false;
      const r = await api.post('library/bin/publish', {plan});
      if (!r.ok) {
        const m = r.data?.msg; forget();
        say(m === 'Review again.' ? 'The bin changed since the review; nothing was published. Choose Publish approved again.' : m || 'The server did not answer; nothing was published.');
        await load(); $('#bin-heading').focus(); return false;
      }
      const d = r.data; forget();
      say(`Published ${d.published}.` + (d.held ? ` ${d.held} of them ${d.held === 1 ? 'is' : 'are'} not searchable yet: open “Rejected and published” below to see why.` : '')
        + (d.backup ? ' The catalog was backed up first.' : ' This started a new catalog.'));
      api.toast(`Published ${d.published}.`, null, {quiet: true});
      await load(); $('#bin-heading').focus();      // the hold went away with the review
    });
    $('#lib-bin').addEventListener('click', async () => {
      const bin = $('#bin'); bin.hidden = false; $('#bin-heading').focus();
      await load();
    });
    $('#bin-close').addEventListener('click', () => { $('#bin').hidden = true; forget(); $('#lib-bin').focus(); });
    return {count};
  }

  function fill(el, api, v) {
    const e = api.esc, $ = s => el.querySelector(s);
    $('#mem-summary').textContent = v.summary || 'Backup status';
    $('#mem-summary').classList.toggle('mem-warn', !!v.attention);
    const backup = $('#mem-backups');
    if (v.attention && !el.dataset.backupTouched) backup.open = true;
    $('#mem-where').innerHTML = !v.folder ? 'No snapshot folder found. Name it as <code>"folder"</code> in <code>~/.config/argus-ui/memory.json</code>.'
      : v.found ? `Reading the snapshot list in <code>${e(v.folder)}/</code>: names and sizes only, never what is inside.`
      : `Can't read <code>${e(v.folder)}/</code>: check that it exists.`;
    $('#mem-facts').innerHTML = facts(v, e);
    $('#mem-copies').innerHTML = copies(v, e);
    $('#mem-shelf').innerHTML = shelf(v, e);
    $('#mem-shelf').hidden = !v.count && !v.running;
    $('#mem-shelf-say').textContent = !v.count ? 'No snapshots on the shelf yet.'
      : v.count > v.shelf ? `The newest ${v.shelf} of ${v.count}, oldest on the left. Height shows size.` : 'Oldest on the left, newest on the right. Height shows size.';
    $('#mem-all-s').textContent = `All ${plural(v.count, 'snapshot')}`;
    $('#mem-all').hidden = !v.count;
    $('#mem-list').innerHTML = v.snapshots.map(s => `<li><b>${e(s.when)}</b> <span>${e(s.age)}</span>
      <span class="size">${e(s.size_h)} <small>(${Number(s.size).toLocaleString('en-US')} bytes)</small></span></li>`).join('');
    $('#mem-note').textContent = v.note;
    if (!el.dataset.said) $('#mem-why').textContent = v.why_not;   // a fresh answer to a hold stays until the next hold
    el.dataset.said = '';
  }

  async function load(el, api) {
    const {ok, data} = await api.get('state');
    if (!ok || !data) { el.querySelector('#mem-summary').textContent = 'No answer from the server: backup information may be old.'; el.querySelector('#mem-summary').classList.add('mem-warn'); return null; }
    fill(el, api, data); return data;
  }

  // "See models kept on this device" (4.74.0): shown when the previewer keeps any on this browser (Cache Storage, same origin)
  async function keptModels(el) {
    try {
      if (typeof caches === 'undefined' || !window.isSecureContext || !(await caches.has(MODEL_CACHE))) return;
      const n = (await (await caches.open(MODEL_CACHE)).keys()).length;
      if (!n) return;
      el.querySelector('#lib-kept-say').textContent = n === 1 ? '1 model kept here' : `${n} models kept here`;
      el.querySelector('.lib-kept').hidden = false;
    } catch (_) { /* the line stays hidden: the library works without it */ }
  }

  leafy.register('memory', {
    async show(el, api) {
      delete el.dataset.backupTouched;
      el.innerHTML = `<div class="memory">
        <section class="panel mem-library" aria-labelledby="lib-heading">
          <h3 id="lib-heading">Recently checked out</h3>
          <form id="lib-search" role="search"><label for="lib-query" class="sr">Search your sources</label><input id="lib-query" type="search" maxlength="300" placeholder="Search a topic or phrase"><button type="submit" class="primary">Search</button></form>
          <details class="lib-filters"><summary>Filter sources <span id="lib-scope">All source types</span></summary>
            <label>Source type<select id="lib-kind"><option value="paper">Original papers</option><option value="" selected>All source types</option><option value="book">Books</option><option value="learning">Our learnings</option><option value="note">Notes</option><option value="summary">Summaries</option><option value="guide">Guides</option><option value="model">3D models</option><option value="unknown">Unclassified</option></select></label>
            <label>Collection<select id="lib-collection"><option value="">All collections</option></select></label>
            <label>Availability (browse only)<select id="lib-health"><option value="">Any status</option><option value="ready">Searchable</option><option value="pending">Pending extraction</option><option value="failed">Failed extraction</option><option value="suspect">Needs text review</option><option value="catalog-only">Catalog only</option><option value="unknown">Unknown</option></select></label>
          </details>
          <div class="lib-tools"><button id="lib-home" type="button">Library home</button><button id="lib-browse" type="button">Browse shelves</button><button id="lib-bin" type="button" aria-describedby="lib-bin-say">Open the bin</button><span id="lib-bin-say"></span><span id="lib-totals"></span></div>
          <details class="lib-settings"><summary>Reading settings</summary>
            <label>E-ink mode<select id="lib-eink"><option value="auto">Automatic</option><option value="on">On</option><option value="off">Off</option></select></label>
            <p id="lib-settings-say" class="lib-meta" role="status"></p>
            <label class="lib-check"><input type="checkbox" id="lib-vibrate"> Vibrate when the side index moves</label>
          </details>
          <p class="lib-preview"><a id="lib-preview" href="${api.esc(api.url('plugins/memory/reading-room-preview.html'))}">Try the reading room preview</a><small>Sample books · Colorful shelves and a sliding index</small></p>
          <p class="lib-preview lib-kept" hidden><a id="lib-kept" href="${api.esc(api.url('plugins/memory/reader/model.html'))}">See models kept on this device</a><small id="lib-kept-say"></small></p>
          <p id="lib-status" role="status" aria-live="polite"></p><div id="lib-results"></div><button id="lib-more" type="button" hidden>Show more sources</button>
        </section>
        <section class="panel mem-bin" id="bin" aria-labelledby="bin-heading" hidden>
          <h3 id="bin-heading" tabindex="-1">The bin</h3>
          <p class="lib-meta">New files wait here until a sorter suggests where each one belongs. You approve, then hold to publish: nothing reaches the library before that, and nothing in the library is removed.</p>
          <div class="bin-upload"><label for="bin-from">Sent from</label><input id="bin-from" type="text" maxlength="60" autocomplete="off" placeholder="Device name">
            <input id="bin-files" type="file" multiple hidden><button id="bin-upload" data-sends type="button" class="primary">Upload files</button></div>
          <div id="bin-progress" class="bin-progress" hidden><progress id="bin-bar" max="100" value="0" aria-label="Upload progress"></progress><span id="bin-bar-say" aria-hidden="true"></span></div>
          <div class="bin-said"><p id="bin-status" role="status" aria-live="polite"></p><button id="bin-undo" data-sends type="button" aria-describedby="bin-status" hidden>Undo</button></div>
          <div id="bin-fail" role="alert"></div><button id="bin-again" data-sends type="button" hidden>Send again</button>
          <div class="bin-publish"><button id="bin-review" data-sends type="button" hidden>Publish approved</button>
            <p id="bin-ready"></p><ul id="bin-plan" class="lib-meta"></ul><button id="bin-hold" type="button" class="primary" aria-describedby="bin-ready" hidden>Hold to publish</button></div>
          <p id="bin-counts" class="lib-meta"></p><div id="bin-items"></div>
          <button id="bin-close" type="button">Close the bin</button>
        </section>
        <div class="mem-backup-summary"><h3>Backups</h3><p id="mem-summary" role="status">Checking backups…</p></div>
        <details class="mem-backups" id="mem-backups"><summary>Backup controls and history</summary><div class="mem-backup-panels">
        <p class="mem-where" id="mem-where">Reading the snapshot folder…</p>
        <section class="panel mem-now" aria-labelledby="mem-now-h">
          <h3 id="mem-now-h">Latest snapshot</h3>
          <div id="mem-facts"></div>
          <div class="mem-act">
            <button type="button" class="primary" id="mem-backup" aria-describedby="mem-note mem-why">Back up now</button>
            <p class="mem-note" id="mem-note"></p>
          </div>
          <p class="mem-why" id="mem-why" role="status" aria-live="polite"></p>
        </section>
        <section class="panel mem-321" aria-labelledby="mem-copies-h">
          <h3 id="mem-copies-h">Where your backups are</h3>
          <ul class="mem-copies" id="mem-copies"></ul>
          <p class="mem-meta">The 3-2-1 rule: three copies, on two kinds of storage, one of them outside your home. Each line is one place your backups live, and when it was last brought up to date.</p>
        </section>
        <section class="panel mem-shelfp" aria-labelledby="mem-shelf-h">
          <h3 id="mem-shelf-h">The shelf</h3>
          <p class="mem-meta" id="mem-shelf-say"></p>
          <ol class="mem-shelf" id="mem-shelf" aria-label="Snapshots on the server, oldest first"></ol>
          <details class="mem-all" id="mem-all"><summary id="mem-all-s">All snapshots</summary><ul class="mem-list" id="mem-list"></ul></details>
        </section>
        </div></details>
      </div>`;
      el.querySelector('#mem-backups').addEventListener('click', e => { if (e.target.closest('summary')) el.dataset.backupTouched = '1'; });
      libraryUI(el, api, binUI(el, api));
      keptModels(el);
      const btn = el.querySelector('#mem-backup'), why = el.querySelector('#mem-why');
      api.holdConfirm(btn, async () => {
        const r = await api.post('backup', {});
        const msg = (r.data && r.data.msg) || (r.ok ? 'Backup started.' : 'No answer from the server: nothing was started.');
        el.dataset.said = '1'; why.textContent = msg; api.toast(msg, null, {quiet: true});   // #mem-why speaks; the toast is for the eyes
        if (!r.ok) return false;
        await load(el, api); why.textContent = msg;
        const from = el.querySelector('.mem-copies li[data-key="server"] .mark'), to = el.querySelector('.mem-shelf .filling .mem-bar');
        if (from && to) api.fx.motes(from, to, {color: '#8FC4A4'});   // a ribbon of motes into the new jar (reduced motion: none)
      });
      await load(el, api);
    },
    refresh(el, api) { return load(el, api); },
  });
})();
