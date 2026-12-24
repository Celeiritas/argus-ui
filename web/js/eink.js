// E-ink mode, one switch for every page here (docs/eink.md): html.eink is on for an e-ink tablet (a Boox), or as chosen under
// More > Settings; css/eink.css draws it. It runs in the head, before any style is read, so nothing is painted in colour first.
// Mnemosyne's two readers (plugins/memory/reader/) load this same file. `leafy-eink` on document: it went on or off.
const eink = (() => {
  // The choice, and the other reading settings of this browser, under the key they have had since 4.67.0
  const KEY = 'mnemosyne-reading-settings-v1', MODES = ['auto', 'on', 'off'];
  // BOOX/Onyx in any case; model names only as BOOX writes them (case-sensitive), so a phone called "nova 9" is not one.
  const boox = ua => /\b(?:BOOX|Onyx)\b/i.test(ua) || /\b(?:NoteAir|NoteMax|Tab ?Ultra|Go ?10\.3|Palma|Poke ?\d|Nova ?(?:Air|Pro|\d)|Leaf ?\d)/.test(ua);
  const found = () => matchMedia('(update: slow)').matches || matchMedia('(monochrome)').matches || boox(navigator.userAgent);
  const root = document.documentElement, on = () => root.classList.contains('eink');
  // what holds on this page: a link with ?eink=1 (a reader opened from a page in e-ink mode), then what was changed here, kept or not
  let here = /[?&]eink=1(&|$)/.test(location.search) ? {eink: 'on'} : {};
  function kept() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (_) { return null; /* no storage here */ } }
  function settings() {
    const s = {...kept(), ...here};
    return {eink: MODES.includes(s.eink) ? s.eink : 'auto', vibrate: s.vibrate === true};
  }
  function apply() {
    const was = on(), mode = settings().eink;
    if (root.classList.toggle('eink', mode === 'on' || (mode === 'auto' && found())) !== was) document.dispatchEvent(new Event('leafy-eink'));
  }
  // save({eink: 'on'}) or save({vibrate: true}) -> whether the browser keeps it
  function save(change) {
    let ok = true; here = {...here, ...change};
    try { localStorage.setItem(KEY, JSON.stringify({...kept(), ...change})); } catch (_) { ok = false; }
    apply(); return ok;
  }
  apply();
  return {on, found, settings, save};
})();
