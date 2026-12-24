"""Desktop / Game mode: the pill at the top of every section, and POST api/mode (docs/modes.md).

The host's two modes and their units live in one file on the host, never in the repo: ARGUS_MODES, else
~/.config/argus-ui/modes.json:
    {"modes": [{"id": "desktop", "label": "Desktop", "active_unit": "<unit>", "switch_unit": "<unit>"},
               {"id": "game",    "label": "Game",    "active_unit": "<unit>", "switch_unit": "<unit>"}]}
  - exactly two modes, in the order the pill shows them; each id is a-z, 0-9 and '-', starting with a letter, at most 16
    characters, and the two differ; each label is 1 to 16 characters
  - active_unit runs while the host is in that mode; switch_unit is the unit that switches the host INTO that mode (a
    oneshot that ends when it is done). Unit names may leave out ".service"; the four names must all differ.
  - no file: the feature is off (no pill, POST api/mode is 404). A bad file: off too, and one line on stderr each time the
    file changes. It is read again when its modification time or size changes.

The host rule: Argus only ever starts a switch unit (start --no-block), never a session unit itself. Starting a game session
from a script while the desktop runs makes a hidden second session (a black screen until a reboot).

probe(sc, name, until=None)  -> {"current": id | "unknown", "switching": id | None, "failed": id | None, "modes": [{"id", "label"}],
                                "name"}, or None when off. ONE systemctl call for all four units, cached for CACHE_S seconds.
                                sc None: systemctl gives no answer now, so it is not asked and the mode is unknown.
                                until: when who asks stops waiting (reading.py); then it is what was read before, or unknown.
switch(to, sc, sc_ok, name)  -> (HTTP code, ok, msg): one switch at a time, re-probed under its own lock.
`sc` / `sc_ok` are the server's systemctl --user helpers (argus_ui.sc / sc_ok, with their 20 s timeout)."""
import json, os, re, subprocess, sys, threading, time
from datetime import datetime

import reading

ID = re.compile(r'^[a-z][a-z0-9-]{0,15}$')
UNIT = re.compile(r'^[A-Za-z0-9@._:-]+$')
OTHER_KINDS = ('.target', '.timer', '.socket', '.scope', '.slice', '.mount', '.automount', '.path', '.device', '.swap')
PENDING_S = 120          # a switch counts as "switching" this long after it starts (or "failed" after it fails), unless the target mode shows up first
CACHE_S = 2.0            # one systemctl call per this many seconds, however many pages ask
MAX_FILE = 64 * 1024
ON = ('active', 'reloading')              # an active_unit in one of these: the host is in that mode
BUSY = ('activating', 'active', 'reloading')   # a switch_unit in one of these: a switch is under way (but see busy(): active + exited is done)
# the one show call asks for these. InactiveEnterTimestampMonotonic: when the unit last stopped (inactive or failed), on
# CLOCK_MONOTONIC, the clock time.monotonic() reads on Linux; it tells a failure of this switch from an old one, and lets a
# restarted Argus see a switch that ended a moment ago.
# ActiveEnterTimestamp: since when it runs, so since when the host is in that mode (by the wall clock: the other one stops while it sleeps).
PROPS = ('Id', 'ActiveState', 'SubState', 'InactiveEnterTimestampMonotonic', 'ActiveEnterTimestamp')

_cfg_lock = threading.Lock()
_cfg = {'key': None, 'modes': None}
_seen = reading.Reading(CACHE_S)          # the four units: (when it was asked, their states)
_probe_lock = threading.Lock()            # the pending switch and _seed; never the server's LOCK, and never held while systemctl is asked
_pending = {}                             # {'to': id, 'at': monotonic seconds}: a start this server sent (noted just before it), or one _seed found
_seed = [True]                            # the next probe looks for a switch that ended a moment ago (Argus restarted, or the file changed, mid-switch)
_switch_lock = threading.Lock()           # one switch at a time


def modes_path(): return os.path.expanduser(os.environ.get('ARGUS_MODES') or '~/.config/argus-ui/modes.json')


def unit_name(v):
    """A unit name from the file, normalised to end in .service. ValueError with a short reason when it cannot be used."""
    if not isinstance(v, str) or not v: raise ValueError('a unit name is missing')
    if v.startswith('-'): raise ValueError(f'the unit name {v[:40]!r} starts with "-"')
    if len(v) > 240 or not UNIT.fullmatch(v): raise ValueError(f'the unit name {v[:40]!r} has characters a unit name cannot have')
    if v.endswith(OTHER_KINDS): raise ValueError(f'{v!r} is not a service: only .service units can be used')
    if not v.endswith('.service'): v += '.service'
    if v.endswith('@.service'): raise ValueError(f'{v!r} is a template: name one instance of it, with its part after "@" filled in')
    return v


def parse(doc):
    """The two modes from the file's JSON, checked: [{id, label, active_unit, switch_unit}]. ValueError says what is wrong."""
    ms = doc.get('modes') if isinstance(doc, dict) else None
    if not isinstance(ms, list): raise ValueError('it needs a "modes" list')
    if len(ms) != 2: raise ValueError(f'it needs exactly two modes, not {len(ms)}')
    out = []
    for i, m in enumerate(ms, 1):
        if not isinstance(m, dict): raise ValueError(f'mode {i} is not an object')
        id_, label = m.get('id'), m.get('label')
        if not isinstance(id_, str) or not ID.fullmatch(id_): raise ValueError(f'mode {i}: the id must be a-z, 0-9 and "-", start with a letter, at most 16 characters')
        label = label.strip() if isinstance(label, str) else ''
        if not 1 <= len(label) <= 16 or not label.isprintable(): raise ValueError(f'mode {i}: the label must be 1 to 16 characters')
        out.append({'id': id_, 'label': label, 'active_unit': unit_name(m.get('active_unit')), 'switch_unit': unit_name(m.get('switch_unit'))})
    if out[0]['id'] == out[1]['id']: raise ValueError('the two modes have the same id')
    if len(set(unit_list(out))) != 4: raise ValueError('the four unit names must all differ')
    return out


def load(path):
    """The checked modes in the file at path. OSError when it cannot be read, ValueError when it is not right."""
    with open(path, encoding='utf-8') as f: text = f.read(MAX_FILE + 1)
    if len(text) > MAX_FILE: raise ValueError('the file is too large')
    return parse(json.loads(text))


def config():
    """The modes now, or None when the feature is off. One stat per call; the file is read again only when it changes."""
    path = modes_path()
    try:
        st = os.stat(path); key = (path, st.st_mtime_ns, st.st_size)
    except (FileNotFoundError, NotADirectoryError): key = (path, None, None)
    except OSError as e: key = (path, 'error', str(e))
    with _cfg_lock:
        if _cfg['key'] == key: return _cfg['modes']
        modes = None
        if key[1] is not None:
            try: modes = load(path)
            except Exception as e:
                why = e.strerror if isinstance(e, OSError) and e.strerror else e
                print(f'argus-ui: {os.path.basename(path)}: {why}; the Desktop / Game pill is off', file=sys.stderr, flush=True)
        _cfg.update(key=key, modes=modes)
    _seen.forget()
    with _probe_lock: _pending.clear(); _seed[0] = True
    return modes


def unit_list(modes):
    return [m[k] for m in modes for k in ('active_unit', 'switch_unit')]


def parse_show(text, units):
    """{unit: {property: value}} from `systemctl show A B C D -p Id -p ActiveState ...`: one block per unit, in the order
    asked, with a blank line between. Read by position when the count matches (an alias's Id is its real name), else by Id."""
    blocks = []
    for chunk in re.split(r'\n\s*\n', (text or '').strip()):
        d = {}
        for line in chunk.splitlines():
            k, sep, v = line.partition('=')
            if sep: d[k.strip()] = v.strip()
        if d: blocks.append(d)
    if len(blocks) == len(units): return dict(zip(units, blocks))
    return {d['Id']: d for d in blocks if d.get('Id') in units}


def show(modes, sc, now, until=None):
    """(when they were asked for, the four units' states) in ONE systemctl call; no states when systemctl fails, hangs or is not
    to be asked (sc None): then the mode is unknown."""
    us = unit_list(modes)
    try: return _seen.get(lambda: (now, parse_show(sc('show', *us, *[x for p in PROPS for x in ('-p', p)]), us)), until, now) if sc else (now, {})
    except Exception: return now, {}


def busy(d):
    """A switch unit under way. A oneshot with RemainAfterExit=yes stays active (SubState exited) once it is done: not busy."""
    return d.get('ActiveState') in BUSY and not (d.get('ActiveState') == 'active' and d.get('SubState') == 'exited')


def ended(d):
    """When the unit last stopped (went inactive or failed), in time.monotonic() seconds; None if it has not since boot."""
    try: us = int(d.get('InactiveEnterTimestampMonotonic') or 0)
    except (TypeError, ValueError): return None
    return us / 1e6 if us > 0 else None


def entered(d):
    """Since when the unit runs, as an ISO time; None when systemd does not say ("Thu 2026-12-24 09:05:12 MST", the host's own time)."""
    try: return datetime.strptime(' '.join(d['ActiveEnterTimestamp'].split()[1:3]), '%Y-%m-%d %H:%M:%S').astimezone().isoformat(timespec='minutes')
    except (KeyError, AttributeError, ValueError): return None


def compute(modes, states, asked, now):
    """(current, switching, failed) from the units' states, `asked` for when, and the pending switch. Call with _probe_lock held.
    Ages below 0 (a note or a unit's stop newer than `now`, which was read a moment before) count as fresh."""
    st = lambda u: states.get(u) or {}
    on = [m['id'] for m in modes if st(m['active_unit']).get('ActiveState') in ON]
    current = on[0] if len(on) == 1 else 'unknown'          # both or neither: Argus can't tell
    switching = next((m['id'] for m in modes if busy(st(m['switch_unit']))), None)
    # for each mode: when its switch unit last stopped, and whether it failed then
    end = {m['id']: (ended(st(m['switch_unit'])), st(m['switch_unit']).get('ActiveState') == 'failed') for m in modes}
    if _seed[0] and states:
        # once after a start or a new file (the note lives in memory): a switch unit that ended well a moment ago into a mode
        # the host is not in yet is a switch still under way, as if this server had sent it (a deploy mid-switch)
        _seed[0] = False
        done = [(t, i) for i, (t, bad) in end.items() if t is not None and not bad and i != current and now - t < PENDING_S]
        if done and not _pending: t, i = max(done); _pending.update(to=i, at=t)
    p = dict(_pending)
    if p:
        t, bad = end.get(p['to'], (None, False))
        if ((p['to'] == current and asked >= p['at']) or now - p['at'] >= PENDING_S or p['to'] not in end      # states from before the switch say nothing about it
                or (bad and t is not None and t >= p['at'])):      # its switch unit failed after this switch began: it is over
            _pending.clear()
        elif switching is None: switching = p['to']
    failed = None
    if switching is None:   # a switch into a mode the host is not in failed less than PENDING_S ago: the pill says so
        bad = [(t, i) for i, (t, b) in end.items() if b and t is not None and i != current and now - t < PENDING_S]
        failed = max(bad)[1] if bad else None
    return current, switching, failed


def probe(sc, name, now=None, until=None):
    """What the pill shows, or None when the feature is off. Cached for CACHE_S seconds; never holds the server's LOCK."""
    modes = config()
    if not modes: return None
    t = time.monotonic() if now is None else now
    asked, states = show(modes, sc, t, until)
    with _probe_lock: current, switching, failed = compute(modes, states, asked, t)
    unit = next((m['active_unit'] for m in modes if m['id'] == current), None)
    since = entered(states.get(unit) or {})
    return {'current': current, 'since': since, 'switching': switching, 'failed': failed, 'modes': [{'id': m['id'], 'label': m['label']} for m in modes], 'name': name}


def clear_cache(): _seen.forget()


def short(err):
    line = next((x.strip() for x in str(err or '').splitlines() if x.strip()), '')
    return (line[:157] + '...') if len(line) > 160 else (line or 'systemctl gave no reason')


def switch(to, sc, sc_ok, name, now=None):
    """POST api/mode {"to": id}. -> (HTTP code, ok, msg). Starts the target's switch unit and nothing else (the host rule)."""
    modes = config()
    if not modes: return 404, False, 'Desktop / Game mode is not set up on this server.'
    m = next((m for m in modes if m['id'] == to), None) if isinstance(to, str) else None
    if m is None: return 400, False, 'There is no mode with that name. Reload the page.'
    if not _switch_lock.acquire(timeout=45): return 409, False, f'{name} is already switching modes.'
    try:
        clear_cache()                          # look again inside the lock: another press may have just started one
        p = probe(sc, name, now)
        if p is None: return 404, False, 'Desktop / Game mode is not set up on this server.'
        label = {x['id']: x['label'] for x in p['modes']}
        if p['switching']: return 409, False, f'{name} is already switching to {label.get(p["switching"], p["switching"])} mode.'
        if p['current'] == 'unknown': return 409, False, f"Can't tell which mode {'the server' if name == 'The server' else name} is in right now. Try again in a minute."
        if p['current'] == to: return 200, True, f'Already in {m["label"]} mode.'
        at = time.monotonic() if now is None else now
        d = show(modes, sc, at)[1].get(m['switch_unit']) or {}
        if d.get('ActiveState') == 'active' and d.get('SubState') == 'exited':      # RemainAfterExit=yes: a start would do nothing
            return 409, False, f"{name} can't switch to {m['label']} mode: its switch unit stays active after it runs (RemainAfterExit=yes), so a start would do nothing."
        with _probe_lock: _pending.clear(); _pending.update(to=to, at=at)       # the note goes in BEFORE the start: no page ever sees the unit started and no note
        clear_cache()
        timed_out = False
        try: ok, err = sc_ok('start', '--no-block', m['switch_unit'])
        except subprocess.TimeoutExpired: ok, err, timed_out = False, '', True
        except Exception: ok, err = False, 'systemctl could not be run'
        clear_cache()
        with _probe_lock:
            # refused: nothing is switching. No answer in 20 s: the start may still have been queued (--no-block), so the note
            # stays and a second press is refused until the mode shows up or PENDING_S pass.
            if not ok and not timed_out and _pending.get('to') == to and _pending.get('at') == at: _pending.clear()
        if timed_out: return 200, False, f'{name} may be switching to {m["label"]} mode: systemctl did not answer in time. Check the TV before you try again.'
        if not ok: return 200, False, f'{name} could not start the switch to {m["label"]} mode: {short(err)}'
        return 200, True, f'Switching to {m["label"]} mode. The TV goes dark for a few seconds.'
    finally: _switch_lock.release()
