// Argus UI - Settings > Wallpaper (4.72.0): the owner picks, tunes and keeps a wallpaper (wallpaper.js holds the choice).
// Opened from More's Settings list; More closes first, and closing this panel gives the keyboard back to the More button.
// The backdrop stays clear and the page fades back, so the background changes live behind it. The sliders sit above the
// list. Native radios and range inputs: the keyboard path is the browser's own (Tab between parts, arrows through the
// wallpapers and along a slider). Loads after wallpaper.js.
const wallpaperPanel = (() => {
  const sheet = $('#wallSheet'), body = $('.sheet-in', sheet);
  const DATA = new Map(WALLPAPERS.map(p => [p.id, p])), HEX = /^#[0-9a-f]{6}$/i;
  const GROUPS = [['green', 'Green'], ['classic', 'Classic']];
  const TUNE = [['speed', 'Speed'], ['bright', 'Brightness'], ['amount', 'Amount']];
  const show = (k, v) => k === 'speed' ? `${v}×` : `${Math.round(v * 100)}%`;
  const nameOf = id => DATA.get(id)?.name || id;
  const tuned = m => TUNE.map(([k, w]) => `${w} ${show(k, m[k])}`).join(' · ');
  let from = null, sig = '';

  // a small square of the preset's own wash (its gradients layer's palette, checked colour by colour)
  function swatch(id) {
    const g = DATA.get(id)?.layers.find(L => L.type === 'gradients'), pal = (g?.config?.palette || []).filter(c => HEX.test(c));
    const bg = pal.length > 1 ? `linear-gradient(160deg,${pal.join(',')})` : pal[0] || 'var(--slate)';
    return `<span class="wsw" aria-hidden="true" style="background:${bg}"></span>`;
  }
  const weatherSwatch = '<span class="wsw" aria-hidden="true" style="background:linear-gradient(160deg,#0b2233,#1f5a7a,#9cc4d8)"></span>';
  const row = (value, sw, name, sub) =>
    `<label class="wrow"><input type="radio" name="wallpick" value="${esc(value)}">${sw}<span class="wtx"><b>${esc(name)}</b><small>${esc(sub)}</small></span></label>`;

  function render() {
    const a = document.activeElement, inside = sheet.contains(a), keep = inside ? a.id || (a.name === 'wallpick' ? 'pick' : '') : '';
    const P = wallpaper.prefs(), list = wallpaper.list();
    const groups = GROUPS.map(([cat, word]) => { const ps = list.filter(p => p.category === cat); return ps.length ?
      `<h3>${word}</h3>${ps.map(p => row(p.id, swatch(p.id), p.name, p.subtitle)).join('')}` : ''; }).join('');
    const mine = P.mine.length ? `<h3>Saved</h3>${P.mine.map((m, i) => `<div class="wmine">${row('mine:' + i, swatch(m.base), nameOf(m.base), tuned(m))}` +
      `<button type="button" class="wrm" data-rm="${i}" aria-label="Remove ${esc(`${nameOf(m.base)}, ${tuned(m)}`)}">Remove</button></div>`).join('')}` : '';
    // the sliders come first, so they are in reach without scrolling past the list (a phone's sheet is half the screen)
    body.innerHTML = `<div class="sheet-head"><h2 id="wallH">Wallpaper</h2><button type="button" id="wallClose">Close</button></div>
<h3 id="wallTuneH">Tune <span id="wallNow"></span></h3><div class="wtune" role="group" aria-labelledby="wallTuneH">${TUNE.map(([k, w]) => { const [lo, hi, st] = wallpaper.RANGE[k];
      return `<div class="wrange"><label for="wall-${k}">${w}</label><input type="range" id="wall-${k}" data-k="${k}" min="${lo}" max="${hi}" step="${st}" value="${P[k]}">` +
        `<output id="wall-${k}-v" for="wall-${k}">${show(k, P[k])}</output></div>`; }).join('')}</div>
<div class="wbtns"><button type="button" id="wallSave" aria-describedby="wallNote">Save this look</button><button type="button" id="wallReset">Reset sliders</button></div>
<p class="wnote" id="wallNote"></p>
<fieldset class="wpick"><legend class="sr">Pick a wallpaper</legend><h3>Weather</h3>${row('weather', weatherSwatch, 'Today’s weather', 'The sky as it is now')}${groups}${mine}</fieldset>`;
    sig = JSON.stringify(P.mine);
    sync();
    if (keep === 'pick' || (inside && !keep)) focusPick(); else if (keep) $('#' + keep, sheet)?.focus();
  }
  // bring what is showing up to date without rebuilding (a slider being dragged must stay the same element)
  function sync() {
    const P = wallpaper.prefs();
    for (const r of $$('input[name=wallpick]', sheet)) r.checked = r.value === P.pick;
    for (const [k] of TUNE) { const i = $('#wall-' + k, sheet); if (+i.value !== P[k]) i.value = P[k]; $('#wall-' + k + '-v', sheet).textContent = show(k, P[k]); }
    const m = /^mine:(\d)$/.exec(P.pick);   // the heading names what the sliders tune
    $('#wallNow', sheet).textContent = '· ' + (P.pick === 'weather' ? 'Today’s weather' : m ? `${nameOf(P.mine[+m[1]].base)} (saved)` : nameOf(P.pick));
    const why = P.pick === 'weather' ? 'Today’s weather follows the sky, so it can’t be saved. Pick a preset to save a tuned copy.'
      : P.pick.startsWith('mine:') ? 'This look is saved. Move a slider to tune a new one.'
      : P.mine.length >= wallpaper.MAX_MINE ? 'Six saved. Remove one to save another.' : '';
    $('#wallSave', sheet).disabled = !!why;
    const note = $('#wallNote', sheet); note.textContent = why; note.hidden = !why;
  }
  const focusPick = () => ($('input[name=wallpick]:checked', sheet) || $('#wallClose', sheet)).focus();

  function open() {
    // More's 'close' (core.js) would give the keyboard back to the More button while this panel opens
    from = moreFrom; moreFrom?.setAttribute('aria-expanded', 'false'); moreFrom = null;
    const more = $('#moreSheet'); if (more?.open) more.close();
    // the page fades back while the panel is open (scene.css), so the wallpaper is what shows; the keyboard starts on the
    // first slider, at the top, where focusing a pick lower in the list would scroll the sliders away on a phone
    render(); document.documentElement.classList.add('wallopen'); sheet.showModal(); $('#wall-speed', sheet).focus();
  }
  sheet.addEventListener('close', () => {
    document.documentElement.classList.remove('wallopen');
    const b = from?.isConnected && from.getClientRects().length ? from : $$('[data-more]').find(x => !x.hidden && x.getClientRects().length);
    from = null; b?.focus();
  });
  document.addEventListener('wallpaper', () => { if (!sheet.open) return; if (JSON.stringify(wallpaper.prefs().mine) !== sig) render(); else sync(); });
  document.addEventListener('click', e => { if (e.target.closest('#wallOpen')) open(); });
  sheet.addEventListener('click', e => {
    if (e.target === sheet) return sheet.close();   // the clear backdrop
    const t = e.target.closest('button'); if (!t) return;
    if (t.id === 'wallClose') sheet.close();
    else if (t.id === 'wallReset') wallpaper.set({speed: 1, bright: 1, amount: 1});
    else if (t.id === 'wallSave') { if (wallpaper.save() >= 0) focusPick(); }
    else if (t.dataset.rm) wallpaper.remove(+t.dataset.rm);
  });
  sheet.addEventListener('change', e => { if (e.target.name === 'wallpick') wallpaper.set({pick: e.target.value}); });
  sheet.addEventListener('input', e => { const k = e.target.dataset.k; if (k) wallpaper.set({[k]: +e.target.value}); });
  return {open};
})();
