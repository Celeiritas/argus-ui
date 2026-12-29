// Argus UI - core: helpers, routing, sound, toasts, confirm dialog, rendering the task cards, Argus's eyes.
// Load order matters (classic scripts share one global scope): eink (in the head), core, fx, hold, wallpapers (data), wallpaper,
// wallpaper-panel, scene, powers, olympus, plugins, alerts, devices, home, today-edit, main.
let S = INIT, busy = false, strikes = 0;   // strikes: powers begun so far; a refresh fetched before one began is stale
const $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const wait = ms => new Promise(z => setTimeout(z, ms));
// a small seeded random (mulberry32): the same seed gives the same numbers on every visit (scene's trees, the wallpapers)
const m32 = a => () => { let t = (a += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)');
const RM = {get matches() { return REDUCED.matches || eink.on(); }};      // reduced motion, or e-ink mode (eink.js): skip particles/strikes, fade only
// a phone: the width where the bottom bar shows (scene.css). Today and Watch put what matters first and fold the rest (4.52.0,
// docs/home.md "On a phone"); crossing the line (a phone turned, a window narrowed) draws the page again
const PHONE = matchMedia('(max-width: 599.98px)');
// works at http://<host>:8095/ and at https://<host>.<tailnet>.ts.net/argus/  (agent pages: <base>/<agent>)
const MOUNT = /^\/argus(\/|$)/.test(location.pathname) ? '/argus/' : '/';
const REST = location.pathname.slice(MOUNT.length - (location.pathname === '/argus' ? 1 : 0)).replace(/^\/+|\/+$/g, '');
const AGENT_KEYS = (S?.personas || []).map(p => p.key);
const PAGES = ['olympus', 'home', 'phone'];                   // sections that are not agents (Today, once called Home: docs/home.md; Phone alerts: docs/phone-alerts.md)
const PLUGINS = S?.plugins || [];                             // LeafyPlugins: each has its own section (docs/leafy-plugin.md)
// LeafyGrove opens on Today (here = 'home'): the bare address and its old name <base>/home. Watch is Argus's section, <base>/argus;
// <base>/<agent> is Watch showing one agent's tasks, and <base>/argus/argus Argus's own.
const SEG = REST.split('/');
const here = [...AGENT_KEYS, ...PAGES, ...PLUGINS.map(p => p.id)].includes(SEG[0]) ? SEG[0] : 'home';
const plugin = PLUGINS.find(p => p.id === here) || null;
const BASE = MOUNT;
if (location.pathname === '/argus') history.replaceState(null, '', '/argus/');
const url = p => BASE + p;
// Watch's address, written out: on a server mounted at / the address /argus is the mount itself, and the server drops a
// leading /argus either way, so /argus/argus is Watch at both mounts
const WATCH = '/argus/argus';
// sections that are not about watching: Argus shrinks to the corner and the section's agent takes the centre
const SIDE = ['mentor', 'olympus', 'home', 'phone'];
const side = SIDE.includes(here) || !!plugin, onOlympus = here === 'olympus';     // Olympus: a playground where the powers act on the scene
const only = side ? null : here === 'argus' ? (SEG[1] === 'argus' ? 'argus' : null) : here;   // Watch: one agent's tasks, or all (null)
document.body.classList.toggle('side', side); document.body.classList.toggle('play', onOlympus); document.body.classList.toggle('today', here === 'home');
document.body.classList.toggle('plugin-page', !!plugin);
// Watch and Today redraw themselves: the page's own scroll anchoring is off there (argus.css html.still; devices.js keeps the view)
document.documentElement.classList.toggle('still', !side || here === 'home');
let gaze = null, drag = null, armed = null, justDragged = false;   // what Argus watches; drag/armed belong to the god tools (powers.js)                                                // Argus watches whatever you throw on Olympus

/* ---------- sound & S26 Ultra LRA haptics (silent no-op outside LeafyLauncher's Portal sheet) ---------- */
const haptic = {
  tick: () => { try { window.LeafyHaptics?.tick?.(); } catch (e) {} },
  confirm: () => { try { window.LeafyHaptics?.confirm?.(); } catch (e) {} },
  hold: p => { try { window.LeafyHaptics?.holdProgress?.(p); } catch (e) {} },
  snap: () => { try { window.LeafyHaptics?.heavySnap?.(); } catch (e) {} },
  shift: () => { try { window.LeafyHaptics?.modeShift?.(); } catch (e) {} },
};
addEventListener('pointerdown', e => { if (!e.button && e.target.closest?.('.tab,.realm,nav.chips a,.qline,.srow')) haptic.tick(); }, {passive: true});
let soundOn = true; try { soundOn = localStorage.getItem('argus-sound') !== 'off'; } catch (e) {}
const SFX = {freeze: 'static/sfx/freeze.mp3', thaw: 'static/sfx/thaw.mp3', bolt: 'static/sfx/bolt.mp3', hammer: 'static/sfx/hammer.mp3', burn: 'static/sfx/burn.mp3',
  seed: 'static/sfx/seed.mp3', bow: 'static/sfx/bow.mp3', arrowhit: 'static/sfx/arrowhit.mp3', dirt: 'static/sfx/dirt.mp3', rattle: 'static/sfx/rattle.mp3', bonedeath: 'static/sfx/bonedeath.mp3'};
const audio = Object.fromEntries(Object.entries(SFX).map(([k, v]) => { const a = new Audio(v); a.preload = 'auto'; a.volume = .8; return [k, a]; }));
function play(k) { if (!soundOn) return; try { const a = audio[k]; a.currentTime = 0; a.play().catch(() => {}); } catch (e) {} }
// overlapping copies (five seeds landing at once), or a sound made in the browser when the file isn't installed
function playOr(k, fallback) { if (!soundOn) return; const a = audio[k]; if (!a || a.error || a.networkState === 3) return fallback && fallback();
  try { const n = a.cloneNode(); n.volume = a.volume; n.play().catch(() => fallback && fallback()); } catch (e) {} }
function muteLabel() { $$('#mute,#muteMore').forEach(b => b.textContent = soundOn ? 'Mute sounds' : 'Unmute sounds'); fitRealms(); }   // the strip's, and the More sheet's on a phone
// many sections on a laptop or a phone on its side: before the strip wraps, the weather goes (first: Search stays as it is from
// page to page, 4.86.0), Search drops its keys, the pills their second line (still read out), then (4.44.0) the last pills fold into More, never Today or the place you are on. The strip
// is always one row inside the screen: nothing scrolls sideways and nothing passes under Mute sounds (it replaced the
// sideways-scrolling strip of 4.28.0). More always holds the media, the other pages and Settings, so they have a way in at
// every width.
function fitRealms() {
  const bar = $('.realms'), pills = $$('#realms .realm'), mute = $('#mute');
  if (!pills.length) return;                                                  // drawNav() has not run yet
  bar.classList.remove('tight', 'compact', 'bare'); pills.forEach(p => p.classList.remove('over'));
  const strip = getComputedStyle(bar).display !== 'none'; drawMore(strip);   // a phone: the bottom bar and its More
  if (!strip || getComputedStyle(bar).flexDirection === 'column') return;    // the ultrawide rail is a column: room for all
  const first = pills[0], over = () => bar.scrollWidth > bar.clientWidth + 1 || mute.getBoundingClientRect().top >= first.getBoundingClientRect().bottom;
  for (const less of ['bare', 'tight', 'compact']) if (over()) bar.classList.add(less);
  for (let i = pills.length - 1; i > 0 && over(); i--) if (!pills[i].classList.contains('on')) { pills[i].classList.add('over'); drawMore(true); }
}
let fitAt; addEventListener('resize', () => { cancelAnimationFrame(fitAt); fitAt = requestAnimationFrame(fitRealms); });
document.fonts?.ready.then(() => fitRealms());   // the words are measured again once the font has arrived
$('#mute').onclick = $('#muteMore').onclick = () => { soundOn = !soundOn; try { localStorage.setItem('argus-sound', soundOn ? 'on' : 'off'); } catch (e) {} muteLabel(); };
$('#wxText').hidden = here === 'home';   // on Today the greeting under the name says the weather: one place for each fact (4.44.0)
muteLabel();
let actx = null;
function alarmChime() {        // two soft beeps, made in the browser (no sound file needed)
  if (!soundOn) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    [[880, 0], [660, .16], [880, .32]].forEach(([f, t]) => {
      const o = actx.createOscillator(), g = actx.createGain(), at = actx.currentTime + t;
      o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(.12, at + .01); g.gain.exponentialRampToValueAtTime(.001, at + .14);
      o.start(at); o.stop(at + .15);
    });
  } catch (e) {}
}

/* ---------- toast (with an optional action, e.g. Undo) ----------
   It stays while a mouse rests on it or focus is in it (WCAG 2.2.1), and when it fades its action goes with it: no
   longer working at once, hidden after the fade, so Tab and a screen reader never reach an invisible Undo (4.73.0 review).
   quiet: shown but not announced, for a message the page already says in its own status line (one live message per event).
   While it shows, --toastpad (its top to the viewport's bottom) keeps keyboard focus from landing under it (SC 2.4.11), and
   Escape puts it away (round-3 review). When it goes with focus on its button, focus goes back where it came from (toastFrom:
   an element, or a function that finds it), else to the page's heading (landing()), never the page body (round-4 review). */
let toastHover = false, toastFrom = null;
function toast(text, action, {quiet = false} = {}) {
  const e = $('#toast'), b = $('#toastAct'), had = e.contains(document.activeElement);
  if (had && !action) toast.giveBack();                   // its Undo is going: focus goes back, never to the page body
  e.setAttribute('aria-live', quiet && !had ? 'off' : 'polite');   // focus sits on its button: say the new text, so Undo is never pressed unheard
  $('#toastText').textContent = text;
  b.onclick = null; b.hidden = !action; b.removeAttribute('aria-disabled');
  // stay: the action says how it went with a toast of its own, which gives focus back once (round-5 review NICE 4). Until
  // then this one stays, its button busy and still focused, rather than hand focus away twice while the answer comes
  if (action) { b.textContent = action.label; b.onclick = () => {
    if (b.getAttribute('aria-disabled') === 'true') return;
    if (!action.stay) { toast.hide(); action.fn(); return; }
    b.setAttribute('aria-disabled', 'true'); Promise.resolve(action.fn()).finally(() => b.removeAttribute('aria-disabled')); }; }
  toastHover = false;                                     // only a mouse that moves over this toast holds it (pointermove below)
  e.classList.add('show'); toast.later(action ? 8000 : 4000);
  document.documentElement.style.setProperty('--toastpad', `${Math.max(0, Math.ceil(innerHeight - e.getBoundingClientRect().top)) + 8}px`);
}
toast.later = ms => { clearTimeout(toast.t); toast.t = setTimeout(() => toastHover || $('#toast').contains(document.activeElement) ? toast.later(2000) : toast.hide(), ms); };
// where focus lands when the place it came from has gone: the page's first heading on screen (focusable from a script only),
// else #main. Never the page body, where the next Tab starts again at the top (round-4 review). Not a heading read only by a
// screen reader (.sr, 1 px: a plugin page's own title), where the focus ring cannot be seen (SC 2.4.7), and not one inside a
// link or button (Watch's group headings), which may not take focus of its own; h3 too, so a plugin page lands on its first
// visible heading, such as the Library's (round-5 review NICE 1 and 3)
function landing() {
  const fit = x => { const r = x.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !x.closest('[hidden],[inert],.sr,a,button,summary'); };
  const h = $$('#main h1, #main h2, #main h3').find(fit) || $('#main');
  if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
  return h;
}
/* A redraw replaces #main's HTML, and the element that had keyboard focus goes with it: focus falls to the page body and the
   next Tab starts again at the top (SC 2.4.3). keepFocus() notes what had focus before the redraw and returns a function that,
   after it, focuses its twin in the new HTML without scrolling (round-5 review SHOULD 2). The twin: the element with the same
   id; else, in the same card, row or section (data-job, data-alert, data-check, data-key, id), the same kind of element with
   the same link, label and data-* (the second of two alike stays the second); if that has gone (Pause became Resume), the
   control at the same place there; if the card or row has gone, the first control of the section it was in (a god's group:
   its link; trouble: its next block), scrolled into view if it is off screen; else the page's heading (landing(), the same).
   Nothing moves if focus was not in it, or if something else has taken focus in the meantime (Today's mode control puts its
   own back). */
const FOCUSABLE = 'a[href],button:not([disabled]),summary,input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
const SCOPE = '[data-job],[data-alert],[data-check],[data-key],[data-trouble],[id]';
function keepFocus(root = $('#main')) {
  const a = document.activeElement;
  if (!a || a === root || !root?.contains(a)) return () => {};
  const sig = e => [e.tagName, e.getAttribute('href'), e.getAttribute('aria-label'), ...[...e.attributes].filter(x => x.name.startsWith('data-')).map(x => `${x.name}=${x.value}`)].join('\n');
  const scopeSel = e => e.id ? '#' + CSS.escape(e.id) : ['job', 'alert', 'check', 'key', 'trouble'].map(k => e.hasAttribute('data-' + k) ? `${e.tagName}[data-${k}="${CSS.escape(e.getAttribute('data-' + k))}"]` : '').find(Boolean);
  const usable = e => e && e.getClientRects().length && !e.closest('[hidden],[inert]');
  const s = a.parentElement?.closest(SCOPE), scope = s && root.contains(s) && s !== root ? scopeSel(s) : null;
  const tab = a.getAttribute('tabindex'), mine = sig(a), at = (s && root.contains(s) && s !== root ? s : root);
  const nth = [...at.querySelectorAll(a.tagName)].filter(e => sig(e) === mine).indexOf(a);
  const place = [...at.querySelectorAll(FOCUSABLE)].filter(usable).indexOf(a);
  const part = a.closest('section[aria-labelledby],article[aria-labelledby]')?.getAttribute('aria-labelledby');   // its section (or trouble block), by its heading's id
  return () => {
    const now = document.activeElement;
    if (now && now !== document.body && now !== a) return;            // something else took focus: leave it
    if (a.isConnected && usable(a)) return;                            // not redrawn after all
    // the same control, or one where it was: no scrolling. Anything further away: into view, only if it is off screen
    const put = (e, near = true) => { if (!usable(e)) return false; if (tab !== null && !e.hasAttribute('tabindex') && !e.matches(FOCUSABLE)) e.setAttribute('tabindex', tab);   // a heading again
      e.focus({preventScroll: true}); if (!near) { const r = e.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) e.scrollIntoView({block: 'center'}); }
      return document.activeElement === e; };
    if (a.id && put(root.querySelector('#' + CSS.escape(a.id)))) return;
    const there = scope ? root.querySelector(scope) : root;
    if (there) {
      // a heading with an id has no twin but itself (a plain h2 is like any other); never a heading inside a link (round-5 review 2)
      const twins = a.id && !a.matches(FOCUSABLE) ? [] : [...there.querySelectorAll(a.tagName)].filter(e => sig(e) === mine && usable(e) && (e.matches(FOCUSABLE) || !e.parentElement?.closest('a,button')));
      if (put(twins[Math.max(0, Math.min(nth, twins.length - 1))])) return;
      const all = [...there.querySelectorAll(FOCUSABLE)].filter(usable);
      if (place >= 0 && all.length && put(all[Math.min(place, all.length - 1)])) return;
    }
    // its card went: its section's heading, which says where the reader is (a Today row that left; a fix button that became
    // "Restarting it now"; the Devices panel's link went), not the section's first control, which could be the mode switch
    // or another row's hold button (round-5 review 3 S1, N2). A heading inside a link (a Watch group's) is not one: then
    // the section's first control, that group's link
    const h = part && document.getElementById(part), s2 = h?.closest('section,article');
    if (h && !h.parentElement?.closest('a,button')) { if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1'); if (put(h, false)) return; }
    if (s2 && put([...s2.querySelectorAll(FOCUSABLE)].find(usable), false)) return;
    put(landing(), false);
  };
}
/* Watch writes its chips (#nav) and its main part (#main) only when what it would write changed, or when something else
   touched them since (a power's stone, a log opened, another page drawn there): every write replaces the focused control,
   which a screen reader then reads out again, four times a minute on a page where nothing happened (round-5 review S2).
   fresh(el, html, key) says whether to write, judged by key (html without the parts that keep themselves current: the Devices
   panel's list, drawn by devices.js, and "What happened lately", by askLately(); their own writes are not a change either:
   round-5 review 2 MUST); settled() forgets what render() itself did after writing (stones, hold buttons). */
const written = {}, touched = new Set();
const partOf = n => { const e = n?.nodeType === 1 ? n : n?.parentElement;   // an open log's own text (loadLog) is not a change
  return e && !e.closest('details[data-log] pre, #devbody, #lately') ? e.closest('#main,#nav')?.id : undefined; };
const watcher = new MutationObserver(rs => rs.forEach(r => { const p = partOf(r.target); if (p) touched.add(p); }));
['#main', '#nav'].forEach(s => $(s) && watcher.observe($(s), {subtree: true, childList: true, attributes: true, characterData: true}));
function fresh(el, html, key = html) {
  watcher.takeRecords().forEach(r => { const p = partOf(r.target); if (p) touched.add(p); });
  if (written[el.id] === key && !touched.has(el.id)) return false;
  written[el.id] = key; return true;
}
const settled = (...ids) => { watcher.takeRecords(); ids.forEach(id => touched.delete(id)); };
toast.giveBack = () => {
  if (!$('#toast').contains(document.activeElement)) return;
  const from = typeof toastFrom === 'function' ? toastFrom() : toastFrom;   // a function finds its place again after a redraw
  if (from?.isConnected && !from.closest('[hidden],[inert]')) from.focus();
  if ($('#toast').contains(document.activeElement)) landing().focus();   // it took no focus (a row fading out on Today is inert)
};
toast.hide = () => {
  const e = $('#toast'), b = $('#toastAct');
  clearTimeout(toast.t); clearTimeout(toast.gone);
  toast.giveBack();
  e.classList.remove('show'); b.onclick = null; toastHover = false;
  document.documentElement.style.removeProperty('--toastpad');
  toast.gone = setTimeout(() => { if (!e.classList.contains('show')) b.hidden = true; }, 400);   // after the fade (--t3)
};
// a mouse that moves over it (touch has no hover to rest on); not pointerenter, which fires when a toast appears under a still pointer
$('#toast').addEventListener('pointermove', ev => { if (ev.pointerType === 'mouse') toastHover = true; });
$('#toast').addEventListener('pointerleave', () => { toastHover = false; });
addEventListener('keydown', ev => { if (ev.key === 'Escape' && $('#toast').classList.contains('show') && !$('dialog[open]')) toast.hide(); });
$('#toast').addEventListener('focusin', ev => { if (!$('#toast').contains(ev.relatedTarget)) toastFrom = ev.relatedTarget; });   // where focus goes back to
// plain-language results; failures say what happened and what to do next, never blame the person
const SAY = {
  freeze: {ok: j => `${j} is paused (frozen): stopped, and its timer waits.`, verb: 'pause'},
  thaw: {ok: j => `${j} is resumed and back on its schedule.`, verb: 'resume'},
  bolt: {ok: (j, m) => m.includes('restart') ? `${j} restarted.` : `${j} is running now.`, verb: 'run'},   // the server restarts an always-on task
};
function failText(act, job, msg) {
  if (/frozen/.test(msg)) return `${job} is paused (frozen), so it can't run. Resume it first, then run it.`;
  if (/^(rests|waits)/.test(msg)) return `${job} ${msg}. Nothing was changed. Try again later.`;
  if (/no answer/.test(msg)) return `Couldn't reach the server to ${SAY[act].verb} ${job}. Check that it's on, then try again.`;
  return `Couldn't ${SAY[act].verb} ${job} (${msg}). Try again in a moment.`;
}

/* ---------- confirm dialog: only when an action would interrupt a task that is running right now ---------- */
function confirmInterrupt(act, job) {
  return new Promise(done => {
    const d = $('#confirm'), back = document.activeElement;
    $('#cTitle').textContent = act === 'freeze' ? `Pause running task "${job}"?` : `Restart task "${job}"?`;
    $('#cBody').textContent = act === 'freeze'
      ? `It's working right now. Pausing stops this run and holds its timer. Resuming turns it back on, but this run won't continue.`
      : `It's an always-on task. Restarting stops it and starts it again, so anything it's doing right now is cut short.`;
    $('#cOk').textContent = act === 'freeze' ? 'Pause task' : 'Restart task';
    const close = v => { d.close(); back?.focus?.(); done(v); };
    $('#cOk').onclick = () => close(true); $('#cCancel').onclick = () => close(false);
    d.oncancel = e => { e.preventDefault(); close(false); };          // Esc = Cancel
    d.onclick = e => { if (e.target === d) close(false); };            // click outside = Cancel
    d.showModal(); $('#cCancel').focus();                             // Cancel gets focus, never the destructive button
  });
}
const isRunning = c => c.dataset.state === 'running';

/* ---------- is what the page shows still true? (docs/home.md "When the server does not answer") ---------- */
// The server's JSON at a path, always an object. No answer within `ms`, an error status and anything else that comes back all
// throw (`status`, and what the server `said` about it).
async function askServer(path, ms = 12000) {
  const r = await fetch(url(path), {cache: 'no-store', ...(AbortSignal.timeout ? {signal: AbortSignal.timeout(ms)} : {})});
  if (!r.ok) throw Object.assign(new Error(`${path} answered ${r.status}`), {status: r.status, said: (await r.json().catch(() => null))?.msg});
  const j = await r.json();
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`${path} answered no object`);
  return j;
}
// api/state, or an error: something else than a state must never become the page's
async function askState(ms) {
  const j = await askServer('api/state', ms);
  if (!Array.isArray(j.jobs) || !Array.isArray(j.needs)) throw new Error('api/state answered no state');
  return j;
}
// `ok`: the server answers. `since`: when the state it last gave was asked for (an answer can wait hours in a phone that sleeps).
// `old`: what shows is from then, not from now. A server plugin has it as api.live and hears "leafy-live" when ok changes.
const live = {ok: true, since: Date.now(), old: false};
// The one rule for news, the state's and each section's: over 20 s (a round, as refresh() asks every 15 s, and its answer) it
// is old, and so is news from a time that has not come yet (the device's clock was put back). When the server's own news is old,
// that is said once, by mark(), and not again for each section.
const isOld = t => { const age = Date.now() - t; return age > 20000 || age < 0; };
const aged = s => !!s && !live.old && isOld(s.at);
const clock = t => new Date(t).toDateString() === new Date().toDateString() ? since(t) : exact(t);
const asOf = s => !live.old || !s ? s : `${s} · at ${clock(live.since)}`;
let why = '', missed = 0;                                     // what is wrong, a sentence; when a state did not come (0: none missed since the last one)
let turns = 0, answered = 0, missedBy = 0;                    // the questions for the state, counted: the last one asked, the newest answered, the last one asked when one was missed
// The line under the bar and html.old (argus.css: grey marks) while what shows is old; the buttons that send are off while !ok.
function mark(ok, old) {
  const turned = ok !== live.ok, line = $('#silence'), y = scrollY, h = line.offsetHeight;
  Object.assign(live, {ok, old}); document.documentElement.classList.toggle('old', old);
  const text = old ? `${ok ? '' : why + ' '}What you see is from ${clock(live.since)}.${ok ? ' Asking again…' : ''}` : '';
  if (line.textContent !== text) {
    line.hidden = !old; line.textContent = text;
    if (y) scrollTo(scrollX, y + line.offsetHeight - h);      // what the reader looks at stays where it was
  }
  if (!turned) return;
  if (!ok && armed) disarm();                                 // a power in hand goes home
  sendersLook(); document.dispatchEvent(new Event('leafy-live'));
}
// The state asked for at `from`, as question number `turn`, came, or not (`e`: why; what a page nobody sees misses counts for
// nothing). One miss says nothing about the server: refresh() asks again after a second, and only when that one is missed too is
// the server called silent.
function heard(turn, from, e) {
  if (!e) { answered = turn; live.since = from; missed = 0; return mark(true, isOld(from)); }   // asked for before a sleep: it came, and is old
  if (document.hidden) return;
  if (!missed) { missed = Date.now(); missedBy = turns; setTimeout(refresh, 1000); return; }
  if (turn <= missedBy) return;                               // asked before that first miss: it counts with it
  const name = S.now_name || 'The server';
  why = e.status >= 400 && e.status < 500 ? `${name} refused this page${e.said ? `: ${e.said}` : ` (${e.status}).`}` : `${name} does not answer.`;
  mark(false, true);
}
// The controls that send, each marked data-sends where it is made (holdConfirm marks its own). Off (or busy with the last Mark as
// known) but never disabled: a button keeps its place and keyboard focus, and a press says why nothing was sent. turnedOff: the
// ones turned off here; a button that is busy for a reason of its own is left alone.
const turnedOff = new WeakSet();
const sendersLook = () => $$('[data-sends]').forEach(b => {
  const off = !live.ok || knownBusy.has(b.dataset.known);
  if (off && !b.hasAttribute('aria-disabled')) { b.setAttribute('aria-disabled', 'true'); turnedOff.add(b); }
  else if (!off && turnedOff.delete(b)) b.removeAttribute('aria-disabled');
});
['pointerdown', 'click', 'keydown'].forEach(ev => document.addEventListener(ev, e => {
  const b = !live.ok && e.target.closest('[data-sends]'); if (!b || (ev === 'keydown' && e.key !== 'Enter' && e.key !== ' ')) return;
  e.preventDefault(); e.stopPropagation(); if (ev === 'pointerdown') return;
  const said = `${why} Nothing was sent.`;
  if (b.id === 'toastAct') { $('#toastText').textContent = said; toast.later(8000); }   // its Undo stays, for when the server is back
  else toast(said);
}, true));

/* ---------- sections: one order for the phone's bottom bar, its More sheet and the wide screen's strip ---------- */
// What each section is called (server/argus_ui.py WORDS): `god`, the theme's agent whose name and medallion it takes; `name`, the
// name when the theme has no such agent; for Search (find.js) `does`, what it is for, and `found_by`, the plain words it is found by.
const WORDS = S?.words || {};
// The owner's own Today (4.50.0, server/today.py, docs/home.md "Edit Today"): which tiles show, their order and names, Open's
// links (shown, order, names, groups) and the sections that may remind him. Only his state carries it; a learner's page and
// an older server get {} (the default layout).
const myToday = () => role() === 'owner' && S?.today && typeof S.today === 'object' ? S.today : {};
// a section that belongs to a god (WORDS' god, or an agent of this theme) is called by the god's name and nothing else: the
// owner cannot rename it (4.45.0: "the ONLY title"); Today itself keeps its name too
const godOwned = id => id === 'home' || !!WORDS[id]?.god || (S?.personas || []).some(p => p.key === id);
// the name a section is called by: its god's name in this theme, else the name the owner gave it, else WORDS' name, else its own
const wordOf = (id, own) => { const w = WORDS[id] || {};
  return (S?.personas || []).find(p => p.key === w.god)?.name || (!godOwned(id) && myToday().tiles?.names?.[id]) || w.name || own || id; };
// an Open entry's key in today.json: "link:<href>" for links.json, "media:<id>" for media.json; and the name it is shown by
const openKey = (x, media) => media ? `media:${x.id}` : `link:${x.href}`;
const openName = (x, media) => myToday().open?.names?.[openKey(x, media)] || x.name;
// Quiet sections (server/quiet.py; Mentor for now): their tile keeps its line, but they never count as needing the owner,
// so no row, no number and no dot. The server sends the set in his state; a learner's has none (Mentor is what she studies).
const isQuiet = id => role() === 'owner' && Array.isArray(S?.quiet) && S.quiet.includes(id);
// The bars (4.86.0, the owner's order), a computer's and a phone's; every other place is under More at every width. On a computer
// a section that opens elsewhere (links.json) stands before Olympus.
const BAR = ['home', 'ariad-node', 'memory', 'mentor', 'argus', 'throne', 'olympus'], PRIMARY = BAR.slice(0, 4);
// Who sees which places. Until the server says who is asking, everyone is the owner; a learner sees Today and Study only.
const LEARNER = ['home', 'mentor'];
const role = () => S?.role === 'learner' ? 'learner' : 'owner';
function visible(list, who = role()) { return who === 'owner' ? list : list.filter(e => LEARNER.includes(e.id)); }
// This only hides places in the page; it protects nothing. Every address and api/... still answers to anyone who can reach the
// server: the server's own check comes with sign-in. A learner who opens a place outside her list lands on Today.
const placeOf = () => side ? here : 'argus';
// Status v2 of every server plugin (docs/home.md): Today's rows and cards and the count on the bar.
// id -> its last answer and when that was asked for (`at`); `silent`: it did not answer since, or broke. undefined: still asking, null: refused
const STATUS = {}, asking = {};                               // asking: id -> its question on the way, one at a time
function askStatus() {
  if (live.old) return Promise.resolve();
  const broke = id => ({...STATUS[id], silent: true});
  const one = async id => {
    const at = Date.now();
    try { const j = await askServer(`api/${id}/status`); STATUS[id] = j.failed ? broke(id) : {...j, at}; }
    catch (e) { STATUS[id] = e.status < 500 ? null : broke(id); }
    delete asking[id];
    drawNav(); if (!holding()) home.draw();                   // each one as it answers: a slow section never holds back what the others said
  };
  return Promise.all(PLUGINS.filter(p => p.kind === 'server').map(p => asking[p.id] ||= one(p.id)));
}
// a section's line in words: what it says, or what it said last and whether it did not answer since
const saidBy = (s, name) => [s.silent && `${name} did not answer.`, s.line && (s.silent || aged(s) ? `Last said at ${clock(s.at)}: ${s.line}` : s.line)].filter(Boolean).join(' ');
// What is broken is decided and counted by the server, in one list: S.needs (server/needs.py, docs/home.md "One list of needs").
// The bar, Argus's badge and page, and Today read it; here a row gets its words for "Argus:" and "You:" and its buttons.
const jobIs = (j, name) => !!name && (j.job === name || (!!j.base && j.base === name));
const checksFor = j => (S?.watch || []).filter(w => jobIs(j, w.job));
const hasCard = w => (S?.jobs || []).some(j => jobIs(j, w.job));
const failing = j => j.state === 'failed' || j.works === false;
const sumOf = list => list.reduce((t, x) => t + x.n, 0);        // how many things: a gone drive's row stands for its programs too
// whose a job is: its name's first word, or the agent an old first word now belongs to (theme "renamed_prefixes", 4.48.0)
const ownerKey = job => { const k = String(job || '').split('-')[0]; return (S?.renamed || {})[k] || k; };
const agentOf = w => { const k = ownerKey(w.job); return AGENT_KEYS.includes(k) && !SIDE.includes(k) ? k : 'argus'; };
const agentName = k => (S.personas.find(p => p.key === k) || {name: k}).name;
// whose row it is, said with Argus's name for the place it is on: "Hermes · Argus", or just "Argus" for his own (4.45.0)
const onArgus = k => k === 'argus' ? wordOf('argus') : `${agentName(k)} · ${wordOf('argus')}`;
const sinceText = t => { const s = since(t, here === 'home' && !PHONE.matches ? 'long' : 'short'); return s ? `since ${s}` : ''; };   // Today on a wide screen has room for "December"
const noArgus = s => String(s || '').replace(/^Argus (\w)/, (m, c) => c.toUpperCase());     // the server's notes begin "Argus ..."
const CAN = {'drive-missing': 'Plug the drive in again. Programs that use it may need a restart after that.',
  'drive-dropped': 'Plug the drive in again. Programs that use it may need a restart after that.',
  'drive-readonly': 'The drive needs a look on the server: it stopped taking writes, usually after errors.',
  'unit-down': 'Start it again on the server, or read its log there.', 'no-answer': 'Open its web address to see what it says. A restart often helps.'};
const DRIVE_WAIT = 'Waits for the drive: a restart would not help until it is back.';
// the server's note after "Argus:"; the trial day's note is said the way a person says it (the program never restarts by itself)
const noteWords = w => /^Argus would have restarted .* by itself and did not/.test(w.note || '') ? `Today he only notes what he would do: he would have restarted ${w.fix_say}.` : noArgus(w.note);
// what happened to it, for its row on Today, which leaves the rest of "Argus:" and "You:" to his page (4.86.0): a restart on its way,
// or one that did not help
const restartTold = w => w.fixing ? 'Restarting it now.' : w.queued ? 'The restart is being sent.' : /^(You (restarted|asked)|Argus (restarted|tried))/.test(w.note || '') ? w.note : '';
function checkItem(w) {
  const j = (S.jobs || []).find(x => jobIs(x, w.job)), agent = j ? j.persona : agentOf(w), gone = /^drive-/.test(w.code), can = !gone && w.fix;
  const say = w.drive ? (w.title_line || w.reason) : w.code === 'unit-down' ? `${w.title} is not running` : `${w.title} is running but not working`;
  return {agent, who: onArgus(agent), from: agentName(agent), when: sinceText(w.since), say, told: restartTold(w),
    row: w, unsure: w.unsure || '',
    did: w.fixing ? `Restarting it now${w.by === 'argus' ? ' by himself, as you allowed' : ', as you asked'}. Looks again for up to 90 seconds and tells you if it helped.`
      : w.queued ? (w.by === 'argus' ? 'His restart is being sent, as you allowed.' : 'Your restart is being sent.')
      : gone ? (w.drive ? 'Cannot bring a drive back by himself, so he tells you.' : DRIVE_WAIT) : noteWords(w) || (w.fix ? 'Did not restart it and waits for your yes.' : 'Cannot fix this by himself, so he tells you.'),
    can: w.fixing || w.queued ? 'Wait a moment: this changes when Argus knows how it went.'
      : can ? `Hold the button to restart ${w.fix_say} once. Argus looks again for up to 90 seconds and tells you if it helped.` : CAN[w.code] || 'Look at it on the server.',
    fix: can && !w.fixing && !w.queued && role() === 'owner' ? {id: w.id, label: `Restart ${w.fix_say}`} : null, href: WATCH, known: j ? j.job : ''};
}
function taskItem(j) {
  const go = always(j) ? 'Restart' : 'Run';
  return {agent: j.persona, who: onArgus(j.persona), from: agentName(j.persona), when: j.last && j.last !== '—' ? `last ran ${j.last}` : '', did: 'Does not restart a failed task by himself.',
    can: `${j.retry ? 'Wait for the next try, or read' : 'Read'} its log on its card, then press ${go} to try again${j.retry ? ' now' : ''}.`, fix: null, href: WATCH, known: j.job};
}
function alertItem(a) {
  const k = ownerKey(a.job), g = S.personas.find(p => p.key === k), name = g ? g.name : k, watch = g && !SIDE.includes(k);
  return {agent: k, who: g ? onArgus(k) : a.job, from: g ? name : a.job, when: sinceText(a.since),
    did: k === 'argus' ? 'Found this himself, and cannot fix it.' : `Passes on what ${name} raised.`,
    can: a.link ? `Open ${sectionName(a.link)} to deal with it.` : k === 'argus' ? 'Look at it on the server.' : `Look at ${name}'s tasks on ${wordOf('argus')}.`, fix: null,
    label: goLabel(a.link || 'argus'), href: a.link ? url(a.link) : watch ? (k === 'argus' ? WATCH + '/argus' : url(k)) : WATCH};
}
// S.needs with those words: `key` and `what` are the row's id and title; the rest of a row (level, detail, place, n, also) as it came
const troubleItems = () => S.needs.map(r => {
  const id = r.id.slice(r.id.indexOf('-') + 1), kind = r.id.slice(0, r.id.indexOf('-'));
  return {...r, key: r.id, what: r.title, say: r.title, ...(kind === 'check' ? checkItem(S.watch.find(w => w.id === id))
    : kind === 'task' ? taskItem(S.jobs.find(j => j.job === id)) : alertItem(S.alerts.find(a => a.file === id)))};
});
const troubleLines = it => `${it.detail ? `<p class="tl">${esc(it.detail)}</p>` : ''}<p class="tl"><b>Argus:</b> ${esc(it.did)}</p><p class="tl"><b>You:</b> ${esc(it.can)}</p>`
  + (it.also.length ? `<p class="tl"><b>Also waiting for this drive:</b> ${esc(it.also.join(', '))}</p>` : '')
  + (it.unsure ? `<p class="tl unsure">${esc(it.unsure)}</p>` : '');
const fixButton = it => it.fix ? `<button type="button" class="fixbtn" data-fix="${esc(it.fix.id)}">${esc(it.fix.label)}</button>` : '';
function troubleBlock(it, index) {
  // Reserve the eye's space before restoring focus measures the page height.
  return `<article class="tblock ${it.level}${index === 0 ? ' eyed' : ''}" data-trouble="${esc(it.key)}" aria-labelledby="t-${esc(it.key)}"><h3 id="t-${esc(it.key)}">${esc(it.what)}</h3>
    <p class="tw">${esc(it.who)}${it.when ? ` · ${esc(it.when)}` : ''}</p>${troubleLines(it)}${fixButton(it)}</article>`;
}
// The owner's yes (POST api/watch/fix): only the fix checks.json declares for that check runs. Press and hold, like every
// action that changes what runs; the toast says what the server said, and the next refresh shows "Restarting" on the block.
async function askFix(id) {
  try {
    const r = await fetch(url('api/watch/fix'), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({id})});
    const j = await r.json(); toast(j.msg || (j.ok ? 'Restarting.' : "Couldn't start the fix. Try again in a moment."));
    setTimeout(refresh, 300); return !!j.ok;
  } catch (e) { toast("Couldn't reach the server to restart it. Check that it's on, then try again."); return false; }
}
function wireFixes() { $$('#main button[data-fix]:not(.hold)').forEach(b => holdConfirm(b, () => askFix(b.dataset.fix))); }

/* ---------- Desktop / Game mode (docs/modes.md): at the right of the server's line on Today ---------- */
// The mode the server is in, lit in its colour; the other one is a button: press and hold (holdConfirm) to switch. While it
// switches, both are off and the note says so; this page then asks every 2 s until the server is in that mode, 2 minutes at most.
// A switch that failed (state.modes.failed, from the server) or never got there in that time: the note says so.
let modeWait = null, modeStale = null;    // {to, until}: the switch this page started; modeStale: the mode it never reached in time
function modeHues(list) {   // stable mode classes; both selected segments are green on Today
  const h = list.map(x => x.id === 'game' || x.id === 'desktop' ? x.id : null), other = k => k === 'game' ? 'desktop' : 'game';
  if (h[0] === h[1]) return ['desktop', 'game'];
  return [h[0] || other(h[1]), h[1] || other(h[0])];
}
const modeControl = $('#modes');
function drawModes() {
  const box = modeControl, m = S?.modes, list = Array.isArray(m?.modes) ? m.modes : [];
  if (!box) return;
  const slot = here === 'home' && !todayEdit.on() ? $('#home-mode-slot') : null;
  const parent = slot || $('#modeParking');
  if (box.parentNode !== parent) parent.append(box);
  if (!slot || !m || list.length !== 2 || role() !== 'owner') { box.hidden = true; return; }
  const label = id => list.find(x => x.id === id)?.label || id;
  const failed = !m.switching && m.failed ? m.failed : null;          // the server saw that switch unit fail, less than 2 minutes ago
  const waiting = modeWait && m.current !== modeWait.to && failed !== modeWait.to ? modeWait.to : null;   // the server lost its note of the switch (a restart)
  const to = m.switching || waiting;
  if (modeStale && (m.current === modeStale || failed)) modeStale = null;
  box.hidden = false; box.setAttribute('aria-label', `${m.name || 'The server'} mode`);
  box.classList.toggle('switching', !!to); box.classList.toggle('unknown', !to && m.current === 'unknown');
  let html;
  if (!to && m.current === 'unknown') html = '<span class="mode-seg mode-unknown">Mode unknown</span>';
  else html = list.map((x, i) => {
    const hue = `m-${modeHues(list)[i]}`;
    if (x.id === m.current) return `<span class="mode-seg on ${hue}" data-mode="${esc(x.id)}">${esc(x.label)}<span class="sr"> (current)</span></span>`;
    return `<button type="button" class="mode-seg ${hue}" data-mode="${esc(x.id)}" data-mode-to="${esc(x.id)}"${to ? ' disabled' : ''}>${esc(x.label)}</button>`;
  }).join('');
  const had = box.contains(document.activeElement);
  if (put($('#modePill'), html)) {
    // the visible word is the mode ("Game"); its name for a screen reader starts with the verb ("Switch to Game")
    $$('#modePill button[data-mode-to]:not([disabled])').forEach(b => holdConfirm(b, () => askMode(b.dataset.modeTo), {name: `Switch to ${label(b.dataset.modeTo)}`, short: true}));
    sendersLook();
    // the half that had the keyboard was drawn again: the keyboard stays in the pill (its button, or the group while it switches)
    if (had && !box.contains(document.activeElement)) ($('#modePill button[data-mode-to]:not([disabled])') || box).focus();
  }
  const note = to ? (modeStale === to ? 'Still switching: check the TV' : `Switching to ${label(to)}…`)
    : failed ? `Couldn't switch to ${label(failed)}` : modeStale ? `Didn't reach ${label(modeStale)}: check the TV` : '';
  const n = $('#modeNote'); if (n.textContent !== note) n.textContent = note;
  n.classList.toggle('busy', !!to && modeStale !== to); n.classList.toggle('bad', !to && !!failed);
}
// POST api/mode {"to"}: the server starts that mode's switch unit and nothing else. A refusal or a failure: the toast says
// what the server said, and false makes Argus wince (holdConfirm).
async function askMode(to) {
  try {
    const r = await fetch(url('api/mode'), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({to})});
    const j = await r.json();
    if (!j.ok) { toast(j.msg || "Couldn't switch modes. Try again in a moment."); setTimeout(refresh, 300); return false; }
    toast(j.msg || 'Switching.');
    modeWait = {to, until: Date.now() + 120000}; modeStale = null;
    if (S.modes && S.modes.current !== to) S.modes = {...S.modes, switching: to, failed: null};
    setTimeout(() => { drawModes(); modePoll(); }, 0);   // after holdConfirm puts the button back: the pill is redrawn as switching
    return true;
  } catch (e) { toast("Couldn't reach the server to switch modes. Check that it's on, then try again."); return false; }
}
// every 2 s after a switch this page started: only the mode is read again and drawn, the rest of the page stays as it is
async function modePoll() {
  clearTimeout(modePoll.t); const w = modeWait; if (!w) return;
  if (document.hidden) { modePoll.t = setTimeout(modePoll, 2000); return; }   // nobody sees it: asked again, and judged, when it is seen
  try { S.modes = (await askState()).modes; } catch (e) {}   // S may be a newer one by then
  if (modeWait !== w) return;                                          // another press started a new wait meanwhile
  const m = S?.modes;
  if (!m || (m.current === w.to && !m.switching)) { modeWait = null; haptic.shift(); drawModes(); return; }
  if (m.failed === w.to && !m.switching) {                             // its switch unit failed: said now, not after 2 minutes
    modeWait = null; drawModes(); look.react('wince');
    toast(`${m.name || 'The server'} couldn't switch to ${(m.modes || []).find(x => x.id === w.to)?.label || w.to} mode. Try again, or check the TV.`); return;
  }
  if (Date.now() >= w.until) { modeWait = null; modeStale = w.to; drawModes(); return; }
  drawModes(); modePoll.t = setTimeout(modePoll, 2000);
}
// how many things need you in a place; one that gives no number is one thing, as on Today and in the summary (server/needs.py)
function needCount(id) {
  if (id === 'argus') return sumOf(S.needs);
  if (isQuiet(id)) return 0;                                       // Mentor: never a dot or a number (server/quiet.py)
  const s = STATUS[id], c = Math.floor(Number(s?.count));          // the server's count, if any, made a plain number first
  return s && s.needs ? (c > 0 ? c : 1) : 0;
}
// the number on Today, the only one on the bars (4.86.0): everything that needs you, as Today's heading and the summary count it
const needTotal = () => visible([{id: 'argus'}, ...PLUGINS]).reduce((t, p) => t + needCount(p.id), 0);
// a row's button on Today: what you go there for (WORDS "go": "See backups"), else "Open <its name>"
const goLabel = id => WORDS[id]?.go || `Open ${sectionName(id)}`;
const icon = k => `<img src="static/icons/${esc(k)}.png" alt="">`;
const LINK_MARK = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="#1C2127" stroke="#2A9D8F" stroke-width="1.5"/><path d="M20 11h5v5M25 11l-8 8M23 20v4a1 1 0 0 1-1 1H12a1 1 0 0 1-1-1V14a1 1 0 0 1 1-1h4" fill="none" stroke="#A7B6C4" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const BLADES = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="#1C2127" stroke="#A7B6C4" stroke-width="1.5"/><path d="M10 26 26 10M26 26 10 10" stroke="#C9A36A" stroke-width="2" stroke-linecap="round"/><path d="M23 9h4v4M13 9H9v4" stroke="#A7B6C4" stroke-width="1.5" fill="none"/></svg>`;
// Today's mark (four squares) and More's (three dots), in the medallion frame: placeholders until the owner approves art
const HOME_MARK = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="#1C2127" stroke="#A7B6C4" stroke-width="1.5"/><path d="M11 11h6v6h-6zM19 11h6v6h-6zM11 19h6v6h-6zM19 19h6v6h-6z" fill="none" stroke="#C9A36A" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
const MORE_MARK = `<svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16" fill="#1C2127" stroke="#A7B6C4" stroke-width="1.5"/><circle cx="11" cy="18" r="2.2" fill="#C9A36A"/><circle cx="18" cy="18" r="2.2" fill="#C9A36A"/><circle cx="25" cy="18" r="2.2" fill="#C9A36A"/></svg>`;
// A plugin's mark: its own icon, its god's medallion (WORDS: the Throne is Zeus's, Memory is Mnemosyne's), the agent's icon when
// it took over an agent's section, or the plain crossed-blades placeholder.
function pluginMark(p) {
  const god = WORDS[p.id]?.god;
  return p.icon ? `<img src="${esc(url(`plugins/${p.id}/${p.icon}`))}" alt="">` : god && AGENT_KEYS.includes(god) ? icon(god) : p.agent ? icon(p.id) : BLADES;
}
// every place, in order: those of the bar (BAR), the other plugins, links to other pages. A place
// has one name (wordOf: its god's); only links and coming-later pills carry a second, smaller line (what they are).
function sections() {
  const out = [], seen = new Set();
  const add = (id, href, name, mark) => { if (seen.has(id)) return; seen.add(id); out.push({id, href, word: wordOf(id, name), own: name, realm: '', mark}); };
  const sec = id => { const p = PLUGINS.find(x => x.id === id), a = S.personas.find(x => x.key === id);
    if (p) add(id, url(id), p.name, pluginMark(p)); else if (a && SIDE.includes(id)) add(id, url(id), a.name, icon(id)); };
  add('home', url(''), 'Today', HOME_MARK);
  ['ariad-node', 'memory', 'mentor'].forEach(sec);
  add('argus', WATCH, 'Argus', icon('argus'));
  sec('throne');
  // a link that says "section": true (links.json on the host, 4.54.0: Tactylos Studio) is a section that opens another page: a
  // pill on the strip with the opens-elsewhere mark, right after Zeus (the owner's call, 2026-11-17); on a phone, the last row of More's sections (drawMore). Its name:
  // links.json's, or the owner's from Edit Today.
  (S.links || []).forEach((x, i) => { if (x.section === true) out.push({id: `link-${i}`, kind: 'link', section: true, href: x.href, word: openName(x), own: x.name, what: x.what || '', realm: '', mark: LINK_MARK}); });
  add('olympus', url('olympus'), 'Olympus', icon('olympus'));
  ['controllers', 'spartamelee'].forEach(sec);
  // Keep both plugin APIs and bookmarked URLs, but only one destination.
  PLUGINS.forEach(p => {
    if (p.id !== 'mnemosyne-wall' || !seen.has('memory')) sec(p.id);
  });
  add('phone', url('phone'), 'Phone alerts', icon('argus'));   // the owner's (visible() leaves it out for a learner); More's Settings: alerts.js
  (S.links || []).forEach((x, i) => { if (x.section !== true) out.push({id: `link-${i}`, kind: 'link', href: x.href, word: openName(x), realm: x.what || 'Opens another page', mark: LINK_MARK}); });
  (S.soon || []).filter(x => !PLUGINS.some(p => p.name === x.name)).forEach((x, i) => out.push({id: `soon-${i}`, kind: 'soon', word: x.name, realm: `${x.what} · coming later`, mark: BLADES}));
  const current = here === 'mnemosyne-wall' && seen.has('memory') ? 'memory' : here;
  return out.map(e => ({...e, on: e.id === 'argus' ? !side : e.id === current, count: e.id === 'home' ? needTotal() : 0}));
}
// Today's count when something needs you, said to a screen reader after the name
const badge = (n, cls) => n ? `<span class="${cls}" aria-hidden="true">${n}</span>` : '';
const needSay = n => n ? `<span class="sr">, ${n} need${n === 1 ? 's' : ''} you</span>` : '';
const words = e => `<b>${esc(e.word)}</b>${e.realm ? `<small>${esc(e.realm)}</small>` : ''}${e.kind === 'link' || e.kind === 'media' ? '<span class="sr">, opens another page</span>' : ''}${needSay(e.count)}`;
// the pointer at the end of a row that takes you somewhere (Today's section lines, Watch's folded groups): one drawing, 16 px
const CHEVRON = '<svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// a place's live line (More's rows; the Sections tiles' line until 4.54.0): Argus counts its trouble, a server plugin says its
// status line (api/<id>/status), a static one its version, a section that opens elsewhere what it is
function placeLine(e) {
  const pl = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  if (e.kind === 'link') return e.what || '';
  if (e.id === 'argus') {
    const f = needCount('argus'), kn = S.jobs.filter(j => j.known && failing(j)).length, all = S.needs.every(r => r.id.startsWith('task-'));
    return asOf(!f ? `All ${pl((S.jobs || []).length, 'task')} well${kn ? ` · ${kn} known` : ''}` : all ? `${pl(f, 'task')} failed` : `${pl(f, 'thing')} need${f === 1 ? 's' : ''} a look`);
  }
  if (e.id === 'olympus') return 'Powers, weather, seasons';
  const p = PLUGINS.find(x => x.id === e.id); if (!p) return '';
  if (p.kind === 'server') { const s = STATUS[p.id]; return s === undefined ? 'Checking…' : !s ? '' : s.silent || aged(s) ? saidBy(s, e.word) : asOf(s.line); }
  return p.version ? `Version ${p.version}` : '';
}
const cur = e => e.on ? ' aria-current="page"' : '';
function pill(e) {          // the strip on wider screens
  const inner = `${e.mark}${badge(e.count, 'dot')}<span>${words(e)}</span>`;
  return e.kind === 'soon' ? `<span class="realm soon" aria-disabled="true">${inner}</span>`
    : `<a class="realm${e.on ? ' on' : ''}${e.kind === 'link' ? ' link' : ''}" href="${esc(e.href)}" data-id="${esc(e.id)}"${cur(e)}>${inner}</a>`;
}
function tab(e) {           // a slot of the phone's bottom bar
  return `<a class="tab${e.on ? ' on' : ''}" href="${esc(e.href)}" data-id="${esc(e.id)}"${cur(e)}><span class="tabicon">${e.mark}${badge(e.count, 'tabcount')}</span>${words(e)}</a>`;
}
function srow(e) {          // a line of the More sheet: its mark (none in Settings), its name and line
  const inner = `${e.mark || ''}<span>${words(e)}</span>`;
  return e.kind === 'soon' ? `<span class="srow soon" aria-disabled="true">${inner}</span>`
    : `<a class="srow${e.on ? ' on' : ''}" href="${esc(e.href)}" data-id="${esc(e.id)}"${cur(e)}${e.kind === 'media' ? ' rel="noopener noreferrer"' : ''}>${inner}</a>`;
}
const row = e => `<li>${srow(e)}</li>`;
const drawn = {};           // what each part of the bar was last drawn with: unchanged parts are not redrawn (focus stays put)
function put(el, html) { if (!el || drawn[el.id] === html) return false; drawn[el.id] = html; el.innerHTML = html; return true; }
function drawNav() {
  if (!S) return;
  const all = visible(sections()), prim = all.filter(e => PRIMARY.includes(e.id)), more = all.filter(e => !PRIMARY.includes(e.id));
  put($('#realms'), all.filter(onStrip).map(pill).join(''));   // every other place, the media and the other links: in More
  const open = more.find(e => e.on);   // you are on a place inside More: the More slot is the current one, and a screen reader hears the name
  put($('#tabs'), prim.map(tab).join('') + (more.length ? `<button class="tab more${open ? ' on' : ''}" type="button" data-more aria-haspopup="dialog" aria-controls="moreSheet" aria-expanded="false"><span class="tabicon">${MORE_MARK}</span><b>More</b>${open ? `<span class="sr">, ${esc(open.word)} is open</span>` : ''}</button>` : ''));
  fitRealms(); if (going) showGoing();   // fitRealms fills the More sheet for whichever bar is showing
}
// a section: a place of LeafyGrove or a section that opens elsewhere (Tactylos Studio); not Phone alerts, a media player or a link
const isPlace = e => (!e.kind || e.section) && e.id !== 'phone', onStrip = e => !!e.section || BAR.includes(e.id);
// The More sheet (4.54.0, docs/home.md "One way to each place"), top to bottom:
//   the sections the bar that is showing leaves out (a phone: a section that opens elsewhere last; a wider screen: the pills
//   folded off the strip, then those that are never on it), each with its live line;
//   Media: the players (media.json; Mealie has its own section), another site each, so a plain link that sends no referrer;
//   Other pages: the links (links.json) that are not sections, and sections still to come;
//   Settings: Phone alerts, Mute sounds (a phone; the strip has its own), E-ink mode, Wallpaper and Edit Today (the owner's;
//   wallpaper-panel.js, today-edit.js).
// Media and the links in the owner's order and under his names (Edit Today). On a place inside the sheet the strip's More pill
// is the current one (like the phone's More).
function drawMore(strip) {
  const all = visible(sections()), folded = new Set($$('#realms .realm.over').map(a => a.dataset.id)), owner = role() === 'owner';
  const secs = all.filter(e => isPlace(e) && (plugin || (strip ? folded.has(e.id) || !onStrip(e) : !PRIMARY.includes(e.id))));
  if (!strip) secs.sort((a, b) => !!a.section - !!b.section);   // a phone: a section that opens elsewhere is More's last section row
  const list = $('#moreList'), back = keepFocus(list);
  if (put(list, secs.map(e => row({...e, realm: placeLine(e)})).join(''))) back();
  list.hidden = !secs.length;
  const opens = owner && typeof home !== 'undefined' ? home.openList() : [];   // home.js: media then links, his order and names
  const media = opens.filter(x => x.media && !PLUGINS.some(p => p.id === x.id));
  put($('#moreMedia'), media.map(x => row({id: `media-${x.id}`, kind: 'media', href: x.href, word: x.name, realm: x.what || '', mark: LINK_MARK, count: 0})).join(''));
  $('#moreMediaH').hidden = $('#moreMedia').hidden = !media.length;
  const away = [...opens.filter(x => !x.media && !x.section).map(x => ({id: x.key, kind: 'link', href: x.href, word: x.name, realm: x.what || 'Opens another page', mark: LINK_MARK, count: 0})),
    ...all.filter(e => e.kind === 'soon')];
  put($('#moreAway'), away.map(row).join('')); $('#moreAwayH').hidden = $('#moreAway').hidden = !away.length;
  const ph = all.find(e => e.id === 'phone');
  put($('#morePhone'), ph ? srow({...ph, mark: ''}) : ''); $('#morePhone').hidden = !ph;
  $('#moreWall').hidden = $('#moreEdit').hidden = !owner;
  const sets = (ph ? 1 : 0) + (owner ? 2 : 0) + (strip ? 0 : 1);   // Mute sounds is in the sheet on a phone only
  $('#moreSetH').hidden = $('#moreSet').hidden = !sets;
  // The plugin switcher includes the current place even when it has its own strip link.
  const b = $('#realmMore'), open = all.find(e => e.on && (folded.has(e.id) || !onStrip(e)));
  b.hidden = !secs.length && !media.length && !away.length && !sets; b.classList.toggle('on', !!open);
  // no second line naming the open page (only read out): it made More wider on that page alone, and the strip changed shape
  put(b, `${MORE_MARK}<span><b>More</b>${open ? `<span class="sr">, ${esc(open.word)} is open</span>` : ''}</span>`);
}
// A press on the bar marks that place at once, while its page is on the way. The place you are on is marked again when that page
// did not come within 5 s (its loading was stopped), and when the browser brings this page back as it was (Back). Only the mark
// moves: the bar is not drawn again, so the keyboard stays where it is.
let going = '', goingEnds;
const showGoing = () => [['#tabs', '#tabs .more'], ['#realms', '#realmMore']].forEach(([bar, more]) => {
  const to = going ? $(`${bar} [data-id="${CSS.escape(going)}"]`) : $(`${bar} [aria-current]`) || $(more);
  if (to) { $$(`${bar} .on,${more}.on`).forEach(e => e.classList.remove('on')); to.classList.add('on'); }
});
const goTo = id => { going = id; clearTimeout(goingEnds); if (id) goingEnds = setTimeout(goTo, 5000, ''); showGoing(); if (!id) fitRealms(); };   // the strip keeps the place you are on in sight: measured again once that is the marked one
document.addEventListener('click', e => { const a = e.target.closest('#tabs a,#realms a:not(.link)');
  if (a && !e.defaultPrevented && !(e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)) goTo(a.dataset.id); });
addEventListener('pageshow', e => { if (e.persisted && going) goTo(''); });
// words set larger (a phone's text size) can need a second row in the bottom bar: the page ends above it all the same (--tabh, scene.css)
new ResizeObserver(([r]) => document.documentElement.style.setProperty('--tabh', `${Math.max(72, Math.ceil(r.contentRect.height))}px`)).observe($('#tabbar'));
// More: a sheet with the other places, the links to other pages and (on a phone) the sound switch. Esc, Close or a tap
// outside closes it, and the keyboard goes back to the More that opened it (the phone's bar or the strip).
let moreFrom = null;
document.addEventListener('click', e => { const b = e.target.closest('[data-more]'); if (!b) return;
  const d = $('#moreSheet'); moreFrom = b; b.setAttribute('aria-expanded', 'true'); d.showModal(); ($('.srow.on', d) || $('#moreClose')).focus(); });
$('#moreSheet').addEventListener('close', () => { moreFrom?.setAttribute('aria-expanded', 'false'); moreFrom?.focus(); });
$('#moreSheet').addEventListener('click', e => { if (e.target === e.currentTarget) e.currentTarget.close(); });   // the dimmed area around it
$('#moreClose').onclick = () => $('#moreSheet').close();
// Settings > E-ink mode: this browser's choice, for every page (eink.js, docs/eink.md)
const EINK_SAY = {on: () => 'Black on white, nothing moves', off: () => 'The usual colours', auto: () => eink.found() ? 'This is an e-ink screen' : 'This is not an e-ink screen'};
function einkLook(kept = true) { const m = eink.settings().eink; $('#einkMode').value = m; $('#einkSay').textContent = EINK_SAY[m]() + (kept ? '' : '. This browser could not keep the choice: it holds for this page'); }
$('#einkMode').onchange = e => einkLook(eink.save({eink: e.target.value})); einkLook();

/* ---------- render ---------- */
const compactWatch = matchMedia('(max-width: 1239.98px)');
if (!side && !only) compactWatch.addEventListener('change', () => render());
$('#tasksToggle').onclick = e => {
  const b = e.currentTarget;
  const expand = b.getAttribute('aria-expanded') !== 'true';
  b.setAttribute('aria-expanded', String(expand));
  b.textContent = expand ? 'Hide tasks' : 'Show tasks';
  render();
};
$('#agentsToggle').onclick = e => {
  const b = e.currentTarget;
  b.setAttribute('aria-expanded', String(b.getAttribute('aria-expanded') !== 'true'));
};
// The document's base points at the mount. Keep this jump on the current Watch page.
if (!side && !only) {
  $('#historyJump').href = location.pathname + location.search + '#lately-h';
  $('#historyJump').hidden = false;
}
function render() {
  if (!S) return;
  // not her place: Today. Her state lists only her places, so an owner's address (Watch, the Throne) is one this page does
  // not know (here falls back to 'home'): that is not hers either.
  const unknown = SEG[0] !== '' && SEG[0] !== 'home' && here === 'home';
  if (role() !== 'owner' && (!LEARNER.includes(placeOf()) || unknown)) { location.replace(url('')); return; }
  // The top of the page came with it (server/argus_ui.py head()). Here only what moves with the time: Today's greeting and Argus's
  // count; with their names, because the address of Argus's page can reach the server as the address of Today (get() there)
  if (here === 'home' || !side) {
    const [h1, title] = here === 'home' ? [S.title || 'LeafyGrove', wordOf('home')] : [wordOf('argus'), wordOf('argus')];
    $('.title h1').textContent = h1; document.title = `${title} · ${S.title || 'LeafyGrove'}`;
    if (here === 'home') $('#sub').textContent = home.greet().join(' · ');
    else $('#sub').innerHTML = `<b>${S.jobs.length}</b> tasks watched · updated ${esc(S.updated)}`;
  }
  drawNav(); askStatus(); drawModes();
  // the people file cannot be used (the server keeps its last good copy): one plain line for the owner, on Today and Watch only
  const pp = $('#peopleProblem'), ppShow = role() === 'owner' && !!S.people_problem && (here === 'home' || (!plugin && !side && !onOlympus));
  pp.textContent = ppShow ? S.people_problem : ''; pp.hidden = !ppShow;          // textContent: the sentence is never read as HTML
  phoneAlerts.hint();                                                            // Today's one quiet line about phone alerts (alerts.js)
  const by = {}; S.jobs.forEach(j => (by[j.persona] ||= []).push(j));
  const lone = {}; loneAlerts().forEach(a => (lone[ownerKey(a.job)] ||= []).push(a));   // alerts with no task card of their own
  const rows = {}; (S.watch || []).filter(w => !hasCard(w)).forEach(w => (rows[agentOf(w)] ||= []).push(w));   // checks with no card: compact rows
  const shown = S.personas.filter(p => (by[p.key] || lone[p.key] || rows[p.key] || p.key === only) && !SIDE.includes(p.key));
  const chip = (k, label, href) => `<a href="${href}" class="${only === k ? 'on' : ''}" ${only === k ? 'aria-current="page"' : ''}>${esc(label)}</a>`;
  const navHtml = chip(null, 'All', WATCH) + shown.map(p => chip(p.key, p.name, p.key === 'argus' ? WATCH + '/argus' : url(p.key))).join('');
  if (fresh($('#nav'), navHtml)) { const navBack = keepFocus($('#nav')); $('#nav').innerHTML = navHtml; navBack(); }   // a focused chip stays focused
  settled('nav');
  if (plugin) { look.retarget(); return leafy.show(plugin); }
  if (onOlympus) { look.retarget(); return playground.show(); }
  if (here === 'home') { look.retarget(); return home.show(); }
  if (here === 'phone') { look.retarget(); return phoneAlerts.show(); }
  // trouble first: failed (or alerted), then running, then ok, then the rest; groups ordered by their worst card
  const rank = j => j.known && failing(j) ? 3 : j.state === 'failed' || j.works === false || alertsFor(j).some(a => a.level === 'alert') ? 0 : j.state === 'running' ? 1 : j.state === 'ok' ? 2 : 3;
  const worst = p => Math.min(4, ...(by[p.key] || []).map(rank), ...(lone[p.key] || []).map(a => a.level === 'alert' ? 0 : 2), ...(rows[p.key] || []).map(w => w.works === false ? 0 : 2));
  const list = (only ? shown.filter(p => p.key === only) : shown).map((p, i) => [p, i]).sort((a, b) => worst(a[0]) - worst(b[0]) || a[1] - b[1]).map(x => x[0]);
  // Trouble first: one block per broken thing, above the groups (docs/home.md "Trouble first"); "What happened lately" at the end
  const items = only ? troubleItems().filter(it => it.agent === only) : troubleItems();
  const tn = sumOf(items);       // the programs folded under a drive count too, as on the bar
  const top = items.length ? `<section class="trouble" aria-labelledby="trouble-h"><h2 id="trouble-h">${tn === 1 ? 'One thing needs a look' : `${tn} things need a look`}</h2>${items.map(troubleBlock).join('')}</section>` : '';
  // The compact overview shows the three newest until Show more, including across refreshes.
  const compact = compactWatch.matches && !only, toggle = $('#tasksToggle');
  const lmore = compact ? `<button type="button" class="latemore" aria-controls="lately" aria-expanded="${lately.all}">${lately.all ? 'Show fewer' : 'Show more'}</button>` : '';
  const endOf = inner => only ? '' : `<section class="lately${lately.all ? ' all' : ''}" aria-labelledby="lately-h"><h2 id="lately-h" tabindex="-1">What happened lately</h2><div id="lately">${inner}</div>${lmore}</section>`;
  const end = endOf(lately.html || '<p class="quiet">Loading…</p>');
  // Trouble always comes first. Phones put devices before groups. A compact overview
  // keeps any group with trouble or a message open, even when healthy groups fold.
  const panelled = !only || only === 'argus', first = PHONE.matches && !only, dev = panelled ? devices.panel() : '', devKey = panelled ? devices.panel(true) : '';
  let canFold = false;
  const groups = list.map(p => {
    const js = (by[p.key] || []).map((j, i) => [j, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(x => x[0]), ls = lone[p.key] || [];
    const cr = (rows[p.key] || []).map((w, i) => [w, i]).sort((a, b) => (a[0].works === false ? 0 : 1) - (b[0].works === false ? 0 : 1) || a[1] - b[1]).map(x => x[0]);
    const c = s => js.filter(j => j.state === s && !(s === 'failed' && j.known)).length, kc = js.filter(j => j.known && failing(j)).length;
    const na = (S.alerts || []).filter(a => a.level === 'alert' && ownerKey(a.job) === p.key && !js.some(j => j.known && jobIs(j, a.job))).length;
    const counts = (na ? [`<span class="failed">${na} alert${na === 1 ? '' : 's'}</span>`] : []).concat(['failed', 'running', 'frozen'].filter(s => c(s)).map(s => `<span class="${s}">${c(s)} ${s}</span>`))
      .concat(kc ? [`<span class="known">${kc} known</span>`] : []).concat(`${js.length} task${js.length === 1 ? '' : 's'}`).join(' · ');
    const healthy = compact && worst(p) > 0 && !ls.length && !js.some(j => alertsFor(j).length);
    if (healthy && js.length) canFold = true;
    if (healthy && toggle.getAttribute('aria-expanded') !== 'true') {
      const n = (v, one, many = one) => v ? `${v} ${v === 1 ? one : many}` : '';
      const said = ['All well', n(js.length, 'task', 'tasks'), n(cr.length, 'check', 'checks'), n(c('running'), 'running'), n(c('frozen'), 'frozen'), n(kc, 'known')].filter(Boolean).join(' · ');
      return `<section class="persona folded" aria-labelledby="h-${p.key}"><a class="ph" href="${p.key === 'argus' ? WATCH + '/argus' : url(p.key)}"><img src="static/icons/${p.key}.png" alt=""><div><h2 id="h-${p.key}">${esc(p.name)}</h2><div class="dom">${esc(said)}</div></div><span class="fold-go">${CHEVRON}</span></a></section>`;
    }
    const cards = js.length + ls.length;
    const lanes = cards === 4 ? 2 : Math.max(1, Math.min(3, cards));  // four cards make two even rows
    return `<section class="persona" style="--lanes:${lanes}" aria-labelledby="h-${p.key}"><a class="ph" href="${p.key === 'argus' ? WATCH + '/argus' : url(p.key)}"><img src="static/icons/${p.key}.png" alt=""><div><h2 id="h-${p.key}">${esc(p.name)}</h2><div class="dom">${esc(p.domain)}</div></div><div class="counts">${counts}</div></a>
      ${cr.length ? `<ul class="crows" aria-label="${esc(p.name)}: checks">${cr.map(checkRow).join('')}</ul>` : ''}
      ${js.length || ls.length ? `<div class="grid">${ls.map(alertCard).join('')}${js.map(card).join('')}</div>` : cr.length ? '' : `<div class="empty"><b>No ${esc(p.name)} tasks yet</b>Background jobs named <code>${esc(p.key)}-…</code> appear here on their own, so you can watch and run them. <a href="https://github.com/Celeiritas/argus-ui#which-jobs-show-up">Learn how to add a task</a></div>`}</section>`;
  }).join('') || `<div class="empty"><b>No tasks found</b>Argus shows systemd --user jobs whose names start with an agent's key. <a href="https://github.com/Celeiritas/argus-ui#which-jobs-show-up">Learn how to add a task</a></div>`;
  toggle.hidden = !canFold;
  // written only when it changed (fresh()); then this 15 s redraw keeps the keyboard where it was (Check again, Pause, Unmark, a heading)
  const layout = (panel, history) => {
    if (first) return top + panel + groups + history;
    if (only) return top + groups + panel;
    return top + `<div class="watch-overview"><div class="watch-groups">${groups}</div><div class="watch-updates">${panel}${history}</div></div>`;
  };
  const html = layout(dev, end), drew = fresh($('#main'), html, layout(devKey, endOf('')));
  if (drew) {
    const back = keepFocus();
    $('#main').innerHTML = html;
    wireFixes(); sendersLook(); back();   // after wireFixes: a hold button's label is its own until then
    $$('.card.frozen').forEach(addStone);
    if (armed) arm(armed, true);
  }
  if (!only && !live.old) askLately();
  look.retarget();
  // its eye goes into the trouble block just drawn. With no block, place() only checks whether all is well again, so it
  // runs on every refresh: the server's first round can end (watch_ready) with nothing else new, and nothing is drawn then
  // (round-5 review 3 N1: the eye stayed out, and "All is well again" was never said)
  if (drew || !$('#main .tblock')) satellite.place(items);
  settled('main');
}
/* ---------- alert files (docs/alerts.md): an agent's message on its task's card, or a card of its own ---------- */
const alertsFor = j => (S.alerts || []).filter(a => a.job === j.job || (j.base && a.job === j.base));
// alerts with no task card; an alert the server made from a check is shown as that check's row instead (checkRow)
const loneAlerts = () => (S.alerts || []).filter(a => !S.jobs.some(j => alertsFor(j).includes(a)) && !(S.watch || []).some(w => a.file === 'watch-' + w.id));
function sectionName(id) {
  return wordOf(id, (S.personas.find(p => p.key === id) || PLUGINS.find(p => p.id === id))?.name);
}
function since(t, month = 'short') {
  const d = new Date(t); if (!t || isNaN(d)) return '';
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) : d.toLocaleDateString([], {month, day: 'numeric'});
}
function alertNote(a) {
  const s = since(a.since);
  return `<p class="alert-msg ${a.level}"><b>${a.level === 'alert' ? 'Alert' : 'Warning'}:</b> ${esc(a.message)}${s ? ` <small>since ${esc(s)}</small>` : ''}${a.link ? ` <a href="${url(a.link)}">Open ${esc(sectionName(a.link))}</a>` : ''}</p>`;
}
function alertCard(a) {
  const p = a.job.split('-')[0];
  return `<article class="card alert-only ${a.level === 'alert' ? 'alerted' : 'warned'}" data-alert="${esc(a.file)}" data-canfreeze="false" data-canrun="false" aria-label="${esc(a.job)}, ${a.level === 'alert' ? 'alert' : 'warning'}">
   <div class="top"><div><div class="job">${esc(a.job.slice(p.length + 1))}</div><div class="unit">${esc(a.job)}</div></div><span class="pill ${a.level === 'alert' ? 'failed' : 'warn'}">${a.level === 'alert' ? 'alert' : 'warning'}</span></div>
   ${alertNote(a)}</article>`;
}
// what a task is called: the owner's own words for it (tasks.json, docs/home.md "Plain names for tasks"), else its name here
const taskName = j => j.title || j.name, nameOf = job => (S.jobs || []).find(j => j.job === job)?.title || job;
// A task's card. Words: "frozen" (Medusa's stone), Pause / Resume, and Run for a task that starts and ends, Restart for an
// always-on one (as the server's bolt does). Pause sits apart from Run (24 px), so a thumb can't hit the wrong one.
const always = j => typeof j.restarts === 'boolean' ? j.restarts : j.next === 'always on';   // the server says (api/state `restarts`); an older one did not
// Every check is on Watch while it works too (docs/checks.md): on its task's card as one line, or as a compact row of its own
// under the agent that owns it (a check whose job has no card: a media program, a drive).
function worksLine(j) {
  const rs = checksFor(j); if (!rs.length || j.works !== true) return '';
  const w = rs[0];
  return `<p class="worksline"><b>${w.again ? 'Works again' : 'Works'}</b>${w.since ? ` · ${esc(sinceText(w.since))}` : ''}${rs.length > 1 ? ` · ${rs.length} checks` : ''}</p>`;
}
function checkRow(w) {
  const st = w.fixing ? ['busy', 'Restarting…'] : w.works === true ? ['ok', w.again ? 'Works again' : 'Works']
    : w.works === false ? ['bad', w.drive ? w.reason : w.code === 'unit-down' ? 'Not running' : `Running, but not working: ${w.reason}`]
    : ['unknown', `Not known yet${w.reason ? `: ${w.reason}` : ''}${w.note ? ` ${w.note}` : ''}`];
  return `<li class="crow ${st[0]}" data-check="${esc(w.id)}"><span class="cdot" aria-hidden="true"></span><span class="cw"><b>${esc(w.title)}</b><span>${esc(st[1])}${w.since && !w.fixing ? ` · ${esc(sinceText(w.since))}` : ''}</span></span></li>`;
}
// "What happened lately": the newest 10 events (api/events) as plain sentences, each with a relative and an exact time.
// On a phone only the relative time shows; the exact one is its title and stays read out (argus.css .exw, 4.54.0).
const lately = {html: '', at: 0, since: '', all: false};   // all: a phone's "Show more" is open
document.addEventListener('click', e => { const b = e.target.closest('.latemore'); if (!b) return;
  lately.all = !lately.all; b.closest('.lately').classList.toggle('all', lately.all);
  b.setAttribute('aria-expanded', String(lately.all)); b.textContent = lately.all ? 'Show fewer' : 'Show more'; });
PHONE.addEventListener('change', () => { if (S) { home.reset(); render(); } });
function ago(t) {
  const d = new Date(t), s = (Date.now() - d) / 1000; if (isNaN(d)) return '';
  const n = (v, w) => `${v} ${w}${v === 1 ? '' : 's'} ago`;
  return s < 60 ? 'just now' : s < 3600 ? n(Math.floor(s / 60), 'minute') : s < 86400 ? n(Math.floor(s / 3600), 'hour') : n(Math.floor(s / 86400), 'day');
}
const exact = t => { const d = new Date(t); return isNaN(d) ? '' : d.toLocaleString([], {weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}); };
function latelyHtml(evs, sinceAt) {
  if (!evs.length) return `<p class="quiet">Nothing has happened since ${esc(exact(sinceAt) || 'the server started')}.</p>`;
  return `<ol class="events">${evs.map(e => `<li class="ev ${e.level === 'alert' ? 'bad' : e.level === 'warn' ? 'warn' : 'good'}"><p class="et">${esc(e.title)}</p>${e.body ? `<p class="eb">${esc(e.body)}</p>` : ''}<p class="ew"><time datetime="${esc(e.at)}" title="${esc(exact(e.at))}">${esc(ago(e.at))}</time><span class="exw"> · ${esc(exact(e.at))}</span></p></li>`).join('')}</ol>`;
}
async function askLately() {
  if (Date.now() - lately.at < 10000) return; lately.at = Date.now();
  const was = lately.html;
  try { const j = await askServer('api/events?limit=10'); lately.html = latelyHtml(j.events || [], j.since); }
  catch (e) { lately.html = '<p class="quiet">Could not load what happened. It tries again with the next refresh.</p>'; lately.at = 0; }
  // written when it changed, compared as written (the browser writes some characters back differently): render() already
  // drew the last list, and a needless write would draw Watch again on the next refresh (fresh())
  const el = $('#lately'); if (el && (lately.html !== was || !was)) el.innerHTML = lately.html;
}
// A failed task marked "Known, low priority" (j.known) is drawn in grey with when it was marked, and never counts as trouble.
// The owner marks it here or on its Today row, and takes the mark off with Unmark (markKnown). Not a power: no hold.
const knownWhen = j => { const d = new Date(j.known); if (!j.known || isNaN(d)) return 'earlier';
  return d.toDateString() === new Date().toDateString() ? `today, ${since(j.known)}` : since(j.known); };
function knownButton(j) {
  if (role() !== 'owner' || !failing(j)) return '';
  return j.known ? `<button type="button" class="knownbtn" data-sends data-known="${esc(j.job)}" data-on="0" aria-label="Unmark ${esc(taskName(j))}: count it again">Unmark</button>`
    : `<button type="button" class="knownbtn" data-sends data-known="${esc(j.job)}" data-on="1" aria-label="Mark ${esc(taskName(j))} as known, low priority">Mark as known</button>`;
}
function card(j) {
  const fz = j.state === 'frozen', al = alertsFor(j), lvl = al.some(a => a.level === 'alert') ? 'alerted' : al.length ? 'warned' : '';
  const kn = !!j.known && failing(j), called = esc(j.title || j.job), again = j.retry && !kn && j.works !== false;     // again: it failed, and its timer tries it again
  const unit = `<div class="unit">${esc(j.job)}${j.runs > 1 ? ` · latest of ${j.runs} runs` : ''}</div>`;     // with plain words, the service's name is a detail
  const go = always(j) ? 'Restart' : 'Run', why = (j.state === 'failed' || j.works === false) && (j.works_reason || j.reason);   // why, when the server says
  // an alert on a task that otherwise looks fine: its pill says so, never a green "ok" beside a red message (4.70.0 review round 3);
  // a failed, running or frozen task keeps its own word, and its label adds the alert
  const aw = lvl && !kn ? (lvl === 'alerted' ? 'alert' : 'warning') : '', pw = aw && !fz && /^(ok|never)$/.test(j.state) ? aw : '';
  return `<article class="card ${fz ? 'frozen' : ''} ${kn ? 'known' : lvl}${j.works === false ? ' notworking' : ''}${again ? ' again' : ''}" data-job="${esc(j.job)}" data-state="${j.state}" data-canfreeze="${j.canfreeze}" data-canrun="${j.canrun !== false}" aria-label="${called}, ${fz ? 'frozen (paused)' : j.state}${aw ? `, ${aw}` : ''}${kn ? ', known, low priority' : ''}">
   <div class="top"><div><div class="job">${esc(taskName(j))}</div>${j.title ? '' : unit}</div><span class="pill ${kn ? 'known' : pw ? (pw === 'alert' ? 'failed' : 'warn') : again ? 'warn' : j.state}">${fz ? 'frozen' : pw || j.state}</span></div>
   ${kn ? `<p class="knownline">Known, low priority · marked ${esc(knownWhen(j))}</p>` : ''}
   ${why ? `<p class="why"><b>${j.works === false && j.state !== 'failed' ? 'Running, but not working' : 'Why'}:</b> ${esc(why)}</p>` : worksLine(j)}
   <dl><dt>Last</dt><dd title="${esc(j.last)}">${esc(j.last)}</dd><dt>Mem</dt><dd>${j.mem}</dd><dt>Next</dt><dd title="${esc(j.next)}">${esc(j.next)}</dd><dt>Wrote</dt><dd>${j.wrote}</dd>${fz ? `<dt>Frozen</dt><dd class="wide">since ${esc(j.frozen_at)}</dd>` : ''}</dl>
   ${j.about || j.notes ? `<p class="notes">${esc(j.about || j.notes)}</p>` : ''}${al.map(alertNote).join('')}
   <div class="actions"><details data-log="${esc(j.job)}"><summary>${j.title ? 'Details' : 'Show log'}</summary>${j.title ? unit : ''}<pre>Loading…</pre></details>
    ${j.canfreeze ? `<button type="button" data-sends data-act="${fz ? 'thaw' : 'freeze'}" aria-label="${fz ? 'Resume' : 'Pause'} ${called}">${fz ? 'Resume' : 'Pause'}</button>` : ''}
    ${j.canrun === false ? '' : `<button type="button" data-sends data-act="bolt" ${fz ? 'disabled' : ''} aria-label="${go} ${called}${fz ? ' (resume it first)' : ''}">${go}</button>`}${knownButton(j)}</div></article>`;
}
function markStone(c) { c.dataset.state = 'frozen'; const p = $('.pill', c); if (p) { p.className = 'pill frozen'; p.textContent = 'frozen'; } }
function addStone(c) {
  if ($('.stone', c)) return;
  const s = document.createElement('div'); s.className = 'stone';
  s.innerHTML = `<svg viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M8 0 L14 12 L10 22 L18 34 M60 0 L56 10 L64 18 L58 30 L66 44 M92 60 L86 48 L90 40 L82 30 M30 60 L34 50 L28 42" stroke="#22302a" stroke-width=".7" fill="none" opacity=".6" vector-effect="non-scaling-stroke"/></svg>`;
  c.prepend(s);
}
const holding = () => $('.hold.holding,.hold[aria-busy],.hold.hold-armed');   // a button being held or armed (click twice): never redraw it
// Every 15 s, after a press, and when the page is seen again (main.js). A page nobody sees asks for the state alone, about once a
// minute, so that Argus still counts and chimes; it is drawn when it is seen again.
let asked = Date.now(), undrawn = false;                      // when the state was last asked for (it came with the page); a state came that nobody saw
async function refresh() {
  const n = strikes, held = busy || holding(), from = Date.now(); let next, err;
  if (document.hidden) { missed = 0; if (Math.abs(from - asked) < 50000) return; }
  asked = from; const turn = ++turns;
  const draw = () => {
    if (held || busy || strikes !== n) return;                // a strike or a hold was on, or a strike began since (it may have ended already): a refresh follows it
    if (next) S = next;
    if (holding()) return;                                    // a hold began while the fetch was out: keep the new state, the next refresh draws it
    if ((undrawn = document.hidden)) return look.retarget();
    const open = $$('details[open]').map(d => d.dataset.log); render();
    // reopened only if it was drawn again (render() writes only a change), and that is not a change of its own
    open.forEach(k => { const d = $(`details[data-log="${CSS.escape(k)}"]`); if (d) { if (!d.open) d.open = true; if (!live.old) loadLog(d); } });
    if (!live.ok) sendersLook();                              // a section draws its own buttons
    settled('main');
  };
  // nothing was heard and nothing missed for a while: nobody asked (a page out of sight, a computer asleep), so what shows is old
  const back = !document.hidden && !live.old && isOld(Math.max(live.since, missed));
  if (back) mark(true, true);
  if (back || undrawn) draw();
  try { next = await askState(8000); } catch (e) { err = e; }   // 8 s: two misses, one after the other, fit in 35 s
  if (turn < answered) return;                                // a newer question has its answer: this one says nothing any more
  heard(turn, from, err);
  if (next || live.old) draw();
}
// POST api/known: mark a failed task "Known, low priority" (on) or take the mark off (Unmark, Undo). The toast offers Undo
// right after marking, and the keyboard goes to it (the row it was on has left Today); after Undo, back to the button.
// One request per task at a time. While it is on its way the task's button is busy, not disabled: a disabled button drops
// keyboard focus to the page body at once, and a failure never put it back (round-5 review SHOULD 1). knownBusy keeps it
// busy across Watch's redraw (knownButton()); Today's row leaves it out, so the busy mark alone never redraws Today.
const knownBusy = new Set();
// a slow answer is said once, politely, after 400 ms ("Saving…"), and focus stays where it is; a fast one says nothing more.
// The answer's toast says how it went, so the busy words go quietly when it comes. One polite region, never redrawn (as
// devices.js #devsay: render() rebuilds #main every 15 s, and a region made anew is often not read)
const knownSay = document.createElement('p'); knownSay.className = 'sr'; knownSay.id = 'knownSay'; knownSay.setAttribute('aria-live', 'polite'); document.body.append(knownSay);
async function markKnown(job, on, name = job, undo = false) {
  if (knownBusy.has(job)) return false;
  knownBusy.add(job); sendersLook();
  const slow = setTimeout(() => { knownSay.textContent = 'Saving…'; }, 400);
  const from = document.activeElement, y0 = scrollY;   // the button pressed, or where the toast's Undo gave focus back
  // a refused or lost Undo keeps its Undo, focused, so it can be tried again from here (Today has no Unmark; round-5 S6);
  // undo is true for the toast's Undo, since a click in Safari or Firefox on macOS leaves focus on the body (S2)
  const said = msg => on || !undo ? toast(msg)
    : toast(`${msg} ${name} is still marked as known.`, {label: 'Undo', stay: true, fn: () => markKnown(job, false, name, true)});
  // once only: the finally below runs after refresh(), when a newer press of the same job may be busy (round-5 review 4 N3)
  let freed = false;
  const free = () => { if (freed) return; freed = true; clearTimeout(slow); knownBusy.delete(job); sendersLook(); if (!knownBusy.size) knownSay.textContent = ''; };
  try {
    let j = null;
    // a request that hangs gives up after 15 s, so the button (or the toast's Undo) is never busy for good (NICE 5)
    try { const r = await fetch(url('api/known'), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({job, on}), ...(AbortSignal.timeout ? {signal: AbortSignal.timeout(15000)} : {})}); j = await r.json(); }
    catch (e) { free(); said("Couldn't reach the server to change that. Check that it's on, then try again."); return false; }
    if (!j || !j.ok) {           // refused: the button is free again at once (focus is still on it), then the page catches up
      free(); said((j && j.msg) || "Couldn't change that. Try again in a moment."); await refresh(); return false; }
    // focus still where it was (or on this task's button redrawn, or nowhere: a tap in Safari focuses no button) means the
    // reader waited, and focus goes on to the toast's Undo or the button; anywhere else, they moved on while the answer
    // came, and focus stays where they went, and so does the view (round-5 review SHOULD 1, S4)
    const at = document.activeElement, waited = !at || at === document.body || at === from || (!!from?.id && at.id === from.id) || !!at.matches?.(`button[data-known="${CSS.escape(job)}"]`);
    free();                      // answered: the button and the toast's Undo work again at once, while the page catches up
    // the way back from the toast's Undo, named after focusing it (its focusin records the button, which is gone on Today):
    // the card's Unmark on Argus's page, looked up when needed, since Watch redraws every 15 s; if its card is folded away
    // (a phone's All view), its group's link; on Today the row has gone, so landing() gives Today's heading (round-4 review
    // SHOULD 1, round-5 NICE 3). Said first, then drawn: focus is on Undo before the redraw, which then leaves it alone, so
    // it moves once (S1); Escape before that redraw skips the Mark button still showing (only an Unmark is the way back).
    // Undo stays in the toast until its answer comes: "counts again" then gives focus straight to the button that came back
    // (NICE 4)
    const group = (S.jobs || []).find(x => x.job === job)?.persona;
    if (on) { toast(`${name} is marked as known, low priority. It comes back if it fails another way.`, {label: 'Undo', stay: true, fn: () => markKnown(job, false, name, true)});
      if (waited) { $('#toastAct')?.focus(); toastFrom = () => $(`button[data-known="${CSS.escape(job)}"][data-on="0"]`) || (here !== 'home' && group ? $(`#h-${CSS.escape(group)}`)?.closest('a.ph') : null); } }
    await refresh();
    // on Argus's page a known card sorts below the others (rank): the view follows it, so the reader sees it turn grey; not
    // once they have scrolled away meanwhile (a tap leaves focus on the button, or nowhere: round-5 review 2)
    if (on && waited && Math.abs(scrollY - y0) < 48) $(`.card[data-job="${CSS.escape(job)}"]`)?.scrollIntoView({block: 'center', behavior: RM.matches ? 'auto' : 'smooth'});
    // the button that came back takes focus first, then the toast changes: one move (a toast without Undo gives focus back)
    if (!on) { const back = waited && $(`button[data-known="${CSS.escape(job)}"]`); if (back) back.focus(); toast(`${name} counts again.`); }
    return true;
  } finally { free(); }
}
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-known]'); if (!b || armed) return;     // a power in hand: the click casts it (below)
  const j = (S?.jobs || []).find(x => x.job === b.dataset.known);
  markKnown(b.dataset.known, b.dataset.on !== '0', j ? taskName(j) : b.dataset.known);
});
async function post(what, job) { const r = await fetch(url('api/' + what), {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({job})}); return r.json(); }
async function loadLog(d) { try { const j = await askServer('api/log/' + encodeURIComponent(d.dataset.log)); $('pre', d).textContent = j.log || 'Nothing logged yet.'; } catch (e) { $('pre', d).textContent = "Couldn't load the log. Close and reopen it to try again."; } }
document.addEventListener('toggle', e => { if (e.target.matches('details[data-log]') && e.target.open) loadLog(e.target); }, true);
document.addEventListener('click', e => {
  if (side && !onOlympus) return;   // plugins can have their own .card and data-act buttons
  if (armed) { const t = sceneTarget(armed, e.clientX, e.clientY); if (t) { e.preventDefault(); const n = armed; disarm(); return sceneCast(n, t); } }
  const c = e.target.closest('.card');
  if (armed && c && !e.target.closest('details')) { e.preventDefault(); return castArmed(c); }
  const b = e.target.closest('button[data-act]'); if (!b || !c?.hasAttribute('data-job')) return;
  if (b.dataset.act === 'bolt') zeusStrike(c);
  else if (['freeze','thaw'].includes(b.dataset.act)) medusaCast(c, b.dataset.act);
});

/* ---------- Argus eyes: follow the pointer, glare at a failed task, calm when all is well ---------- */
const look = (() => {
  const A = $('#argus'), svg = $('svg[viewBox="0 0 234 234"]', A), eyes = $$('.eye', svg).map(g => ({iris: $('.iris', g), max: +g.dataset.max, cx: +g.dataset.cx, cy: +g.dataset.cy}));
  let pointer = null, lastMove = 0, target = null, wander = {x: 0, y: 0, t: 0}, cur = eyes.map(() => [0, 0]), watched = null, fixed = null;   // watched: kept in view ahead of the pointer; fixed: what is wrong (satellite)
  let lastInput = performance.now(), dozeAfter = 60000, drowsy = false, alarmed = false;   // a minute with no input and nothing wrong: he dozes (docs/fx.md "At rest")
  function aim(px, py) {
    const m = svg.getScreenCTM(); if (!m) return;
    eyes.forEach((e, i) => {
      const sx = m.a * e.cx + m.e, sy = m.d * e.cy + m.f;
      const dx = px - sx, dy = py - sy, d = Math.hypot(dx, dy) || 1, k = Math.min(1, d / 220);
      const tx = dx / d * e.max * k, ty = dy / d * e.max * .55 * k;
      const ease = RM.matches ? 1 : drowsy ? .06 : .25;                // drowsy: the eyes drift slowly
      cur[i][0] += (tx - cur[i][0]) * ease; cur[i][1] += (ty - cur[i][1]) * ease;
      e.iris.setAttribute('transform', `translate(${cur[i][0].toFixed(2)} ${cur[i][1].toFixed(2)})`);
    });
  }
  let lastBad = null;
  function retarget() {
    // a failed or not-working task, or an agent's alert file at level "alert" (docs/alerts.md): he glares and counts them (S.needs).
    // A learner does not get him at all: no badge, no words about the owner's tasks, no chime, no way into Watch.
    const owner = role() === 'owner'; A.hidden = !owner; A.tabIndex = owner && side ? 0 : -1;
    if (!owner) { A.removeAttribute('aria-label'); alarmed = false; lastBad = null; return; }
    const bad = S.needs, n = sumOf(bad);
    target = $(".tblock") || $('.card[data-state="failed"]:not(.known)') || $('.card.alerted') || $('.card.notworking:not(.known)');   // a known failure is not looked at
    alarmed = n > 0; A.classList.toggle('glare', alarmed); A.classList.toggle('calm', !n);
    $('#alarm').hidden = !n; $('#alarmN').textContent = n > 1 && here !== 'home' ? n : '';   // on Today the one number is the heading's and the bar's (4.86.0)
    const say = n ? `${n} thing${n === 1 ? ' needs' : 's need'} a look: ${bad.map(r => r.title).join('; ')}` : 'all tasks well';
    A.setAttribute('aria-label', side ? `Argus: ${asOf(say)}. Open Argus` : `Argus, the watchman: ${asOf(say)}`);
    if (lastBad !== null && n > lastBad) alarmChime();               // a short alarm only when something newly fails
    lastBad = n;
  }
  if (side) {
    A.setAttribute('role', 'link'); A.tabIndex = 0;
    A.onclick = () => { if (role() === 'owner') location.href = WATCH; };
    A.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); A.click(); } };
  }
  addEventListener('pointermove', e => { pointer = [e.clientX, e.clientY]; lastMove = performance.now(); }, {passive: true});
  addEventListener('focusin', e => { const r = e.target.getBoundingClientRect?.(); if (r && r.width) { pointer = [r.left + r.width / 2, r.top + r.height / 2]; lastMove = performance.now(); } });  // keyboard users get watched too
  function shut(ms) { if (eink.on()) return; A.classList.add('blink'); setTimeout(() => A.classList.remove('blink'), ms); }
  function blink() { if (!RM.matches) shut(drowsy ? 350 : 150); setTimeout(blink, 3500 + Math.random() * 5000); }   // drowsy: slower blinks
  setTimeout(blink, 4000);
  // any input wakes him with a blink; keyboard and touch count as much as the pointer
  function wake() { lastInput = performance.now(); if (drowsy) { drowsy = false; A.classList.remove('drowsy'); shut(150); } }
  ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart', 'focusin'].forEach(ev => addEventListener(ev, wake, {passive: true}));
  function tick(t) {
    if (eink.on()) return void setTimeout(requestAnimationFrame, 1000, tick);      // his eyes hold still: each look would redraw the screen
    if (!drowsy && !RM.matches && !alarmed && !drag && !watched && !gaze && t - lastInput > dozeAfter) { drowsy = true; A.classList.add('drowsy'); }   // never while something failed or is held
    if (drag) aim(drag.x, drag.y);                                   // he watches whatever you carry
    else if (watched?.isConnected) { const r = watched.getBoundingClientRect(); aim(r.left + r.width / 2, r.top + r.height / 2); }   // a button being held
    else if (fixed?.isConnected) { const r = fixed.getBoundingClientRect(); aim(r.left + r.width / 2, r.top + r.height / 2); }   // something is wrong: not the pointer
    else if (gaze) aim(gaze.x, gaze.y);
    else if (pointer && t - lastMove < 2500) aim(...pointer);
    else if (target) { const r = target.getBoundingClientRect(); aim(r.left + r.width / 2, r.top + r.height / 2); }
    else if (!RM.matches) { if (t - wander.t > (drowsy ? 6000 : 2600)) { const r = A.getBoundingClientRect(); wander = {x: r.left + r.width / 2 + (Math.random() - .5) * (drowsy ? 300 : 700), y: r.top + r.height / 2 + Math.random() * (drowsy ? 160 : 400), t}; } aim(wander.x, wander.y); }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
  // He reacts to what you do (docs/fx.md "Argus reacts"): 'wide' while something is about to happen (a hold), 'rest' after it,
  // 'nod' when it worked, 'wince' when it didn't, 'content' for a slow, contented blink (Needs you emptied). On a side page the
  // section's own medallion (#hero) nods or winces with him.
  // Only moves the art that is there (no new drawings); reduced motion keeps the eyes and drops the movement.
  const MOVES = {nod: [{transform: 'none'}, {transform: 'translateY(7%) rotate(-2deg)'}, {transform: 'none'}, {transform: 'translateY(4%)'}, {transform: 'none'}],
    wince: [{transform: 'none'}, {transform: 'translateX(-4%) rotate(-4deg)'}, {transform: 'translateX(3%) rotate(3deg)'}, {transform: 'translateX(-1%)'}, {transform: 'none'}]};
  function react(kind) {
    A.classList.toggle('wide', kind === 'wide');
    if (kind === 'content') { if (!RM.matches) { A.classList.add('content'); shut(400); setTimeout(() => A.classList.remove('content'), 800); } return; }
    if (!MOVES[kind]) return;
    if (kind === 'wince') shut(220);
    if (RM.matches) return;
    [A, side && $('#hero')].filter(e => e && !e.hidden && e.offsetWidth).forEach(e => e.animate(MOVES[kind], {duration: kind === 'nod' ? 700 : 420, easing: 'ease-in-out'}));
  }
  return {retarget, react, watch: el => { watched = el || null; }, fix: el => { fixed = el || null; }, doze: ms => { dozeAfter = ms; }};   // doze: how long before he dozes (tests shorten it)
})();

/* ---------- the satellite eye: one of Argus's eyes leaves him and glares at what is wrong (docs/home.md "The satellite eye") ---------- */
// On Watch, when something is wrong, a copy of his red eye (his own markup, nothing new drawn) travels once (750 ms, fx.travel) from
// his face to the top-right corner of the first trouble block and stays there; his red eye shows shut meanwhile, and his other eyes
// look at that block, not at the pointer (look.fix). The glare pulses 4 times (4.8 s), then holds still. Several broken things: a
// small "2 more" under it. The block keeps a gutter on its right, so the eye never covers its words or its button. When the block is
// scrolled out of view, an edge marker (44 px, an arrow) brings it back. Reduced motion: no travel, no pulse, the eye is just there.
// The eye is aria-hidden; one polite sentence says the same, once per change. When the trouble ends the eye flies home and the
// sentence says so. Only the owner, only on Watch.
const satellite = (() => {
  const A = $('#argus'), red = $('svg .eye.red', A);
  const live = document.createElement('p'); live.className = 'sr'; live.id = 'satSay'; live.setAttribute('aria-live', 'polite'); document.body.append(live);
  const edge = document.createElement('button'); edge.type = 'button'; edge.id = 'satEdge'; edge.className = 'satedge'; edge.hidden = true;
  edge.setAttribute('aria-label', 'See what needs a look'); document.body.append(edge);   // the same words as the pill, so a voice command that reads them works
  let key = null, keys = new Set(), count = 0, at = null, seen = null, shrink = 0;   // the block it glares at, every trouble key, where it sat, the observer
  const say = t => { live.textContent = t; };
  const base = it => (it ? it.say : 'Something is wrong').replace(/[.\s]+$/, '');
  const plural = n => `${n} more thing${n === 1 ? ' needs' : 's need'} a look`;
  function eye() {                                            // a copy of his red eye in a small frame, its iris turned down-left onto the block
    const g = red.cloneNode(true); g.classList.remove('red'); $('.iris', g).setAttribute('transform', 'translate(-2.2 1.4)');
    return `<svg viewBox="90.2 64.1 28 28" aria-hidden="true">${g.outerHTML}</svg>`;
  }
  const centre = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  // The edge marker, shown only while the block is out of view. The pill "See what needs a look" for 5 seconds after it appears or after the set
  // of trouble changes; then an arrow-only round button of 44 px (same name), so it does not sit on a control for long.
  function full() { edge.classList.remove('small'); clearTimeout(shrink); shrink = setTimeout(() => { edge.classList.add('small'); spot(); }, 5000); spot(); }
  // It never rests on a control (W3): after every scroll, resize and change of size it takes the first spot down the right edge (up
  // from the bottom bar when the block is below) where it touches no button, link or other control, 4 px clear. On a phone (4.52.0
  // review) it sits bottom centre, just above the bar, in thumb reach, and moves up that column only past a control. A task's state
  // pill (it reads like a switch) and a toast count as controls too. Nowhere free: it waits out of sight until a spot frees up.
  const CONTROLS = 'a[href],button,summary,input,select,textarea,[role=button],[role=link],[tabindex]:not([tabindex="-1"]),.card .pill,#toast.show';
  function spot() {
    if (edge.hidden) return;
    const ph = PHONE.matches, vw = document.documentElement.clientWidth, w = edge.offsetWidth || (edge.classList.contains('small') ? 44 : 84), h = 44, x = ph ? (vw - w) / 2 : vw - 16 - w;
    const bar = $('#tabbar'), barTop = bar && bar.offsetHeight && getComputedStyle(bar).display !== 'none' ? bar.getBoundingClientRect().top : innerHeight;
    const rs = $$(CONTROLS).filter(e => e !== edge && !edge.contains(e)).map(e => e.getBoundingClientRect())
      .filter(r => r.width && r.height && r.bottom > 0 && r.top < innerHeight && r.right > x - 4 && r.left < x + w + 4);
    const free = y => rs.every(r => r.bottom <= y - 4 || r.top >= y + h + 4), up = !ph && !edge.classList.contains('down'), lo = 12, hi = barTop - h - 12;
    for (let i = 0; i <= hi - lo; i += 4) {
      const y = up ? lo + i : hi - i;
      if (free(y)) { edge.style.top = `${y}px`; edge.style.bottom = ''; edge.classList.remove('nospot'); return; }
    }
    edge.classList.add('nospot');
  }
  let spotAt = 0; const respot = () => { cancelAnimationFrame(spotAt); spotAt = requestAnimationFrame(spot); };
  addEventListener('scroll', respot, {passive: true}); addEventListener('resize', respot);
  if ($('#toast')) new MutationObserver(respot).observe($('#toast'), {attributes: true, attributeFilter: ['class']});   // a toast shows: step out of its way
  function edgeFor(block, changed) {
    seen?.disconnect(); seen = null;
    if (!block || !('IntersectionObserver' in window)) { edge.hidden = true; clearTimeout(shrink); return; }
    if (changed && !edge.hidden) full();
    seen = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { edge.hidden = true; clearTimeout(shrink); return; }
      const up = e.boundingClientRect.top < 0, bar = $('#tabbar'), barH = bar && bar.offsetHeight && getComputedStyle(bar).display !== 'none' ? bar.offsetHeight : 0;
      edge.classList.toggle('up', up); edge.classList.toggle('down', !up); edge.style.top = up ? '12px' : ''; edge.style.bottom = up ? '' : `${barH + 12}px`;
      edge.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${up ? 'M12 5 5 13h4v6h6v-6h4z' : 'M12 19 5 11h4V5h6v6h4z'}" fill="currentColor"/></svg><span>See what needs a look</span>`;
      if (edge.hidden) { edge.hidden = false; full(); } else spot();   // it appears: the full pill first
    }, {threshold: .25});
    seen.observe(block);
  }
  edge.onclick = () => { const b = $('#main .tblock.eyed'); if (!b) return; b.scrollIntoView({block: 'center', behavior: RM.matches ? 'auto' : 'smooth'}); ($('button,a', b) || b).focus?.({preventScroll: true}); };
  function home() {                                           // the trouble ended: the eye flies back from where it sat, and his own opens again
    const back = () => { A.classList.remove('sat-out'); };
    if (!at || RM.matches || A.hidden) return back();
    const tmp = document.createElement('span'); tmp.className = 'sat flying'; tmp.innerHTML = eye();
    const [x, y] = centre(red), w = 44; tmp.style.cssText = `position:fixed;left:${x - w / 2}px;top:${y - w / 2}px;width:${w}px;height:${w}px`;
    $('#fx').append(tmp);
    fx.travel(tmp, [at[0] - scrollX, at[1] - scrollY], {ms: 700, scale: 1}).then(() => { tmp.remove(); back(); });
  }
  // called by render() on Watch with the trouble items in the page's order (the blocks are already in #main)
  function place(items) {
    const blocks = !side && role() === 'owner' && !A.hidden ? $$('#main .tblock') : [], first = blocks[0] || null;
    look.fix(first);
    if (!first) {
      edgeFor(null);
      // "All is well" only when nothing is broken AND Argus could look at everything: a broken check whose round was unknown or whose
      // result is stale is not well (W2). Then nothing changes: no sentence, the eye does not fly home, his red eye stays out.
      if (key !== null && !doubt()) { key = null; keys = new Set(); count = 0; say(`All is well again: nothing on ${wordOf('argus')} needs a look.`); home(); }
      return;
    }
    const now = new Set(blocks.map(b => b.dataset.trouble)), k = first.dataset.trouble, it = items.find(i => i.key === k);
    const total = sumOf(items), more = total - 1;
    const sat = document.createElement('span'); sat.className = 'sat'; sat.setAttribute('aria-hidden', 'true');
    sat.innerHTML = eye() + (more ? `<span class="satn">${more} more</span>` : '');
    first.append(sat); A.classList.add('sat-out');
    const r = sat.getBoundingClientRect(); at = [r.left + r.width / 2 + scrollX, r.top + 22 + scrollY];
    const grew = [...now].filter(x => !keys.has(x)), gone = [...keys].some(x => !now.has(x));
    if (key === null && !keys.size) {                         // trouble starts: travel once from his face, pulse, say it
      sat.classList.add('glaring'); fx.travel($('svg', sat), centre(red));
      say(`${base(it)}${more ? `, and ${plural(more)}` : ''}.`);
    } else if (grew.length || total > count) {                // something else broke too: one new pulse where it stands, and say it
      const nw = items.find(i => i.key === grew[grew.length - 1]) || it;
      sat.classList.add('glaring');
      say(`${base(nw)}. Now ${total} things need a look.`);
    } else if (gone || k !== key || total !== count) {                           // something left and others remain: the new count, no pulse
      say(`${base(it)}${more ? `, and ${plural(more)}` : ''}.`);
    }
    const changed = grew.length > 0 || gone || total !== count;
    key = k; keys = now; count = total;
    edgeFor(first, changed);
  }
  return {place, get key() { return key; }};
})();
// the server has started again and not finished its first round: what it shows is the saved state, so "All is well" waits for it
const doubt = () => S?.watch_ready === false;
