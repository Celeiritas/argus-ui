"""Does it WORK, not just run? (docs/checks.md)

A background loop reads ~/.config/argus-ui/checks.json (no file: no checks) and, for each check, proves that a program can do
its job: the unit is active, its drive is in the mount table and writable, the container holds no dead copy of the drive and can
read a named file, an http address answers. Each program gets works: true | false | None (unknown) and a plain reason.
One event is raised per CHANGE of state (never per failed attempt) through notify.py.

Safety rules the code keeps:
  * The mount table (/proc/self/mountinfo, readable without sudo) is read first. No file is read on a drive the table
    shows missing, dropped (shutdown) or read-only; a check that names a file without naming its drive is refused.
  * Every call has a time limit (6 s for a read or an http call here; systemctl goes through the server's 20 s limit). The
    loop runs in its own thread; state() only reads the last results, so a hung check can never block the server, and
    results that stop updating turn into "unknown". A test read that hangs is not repeated for 15 minutes.
  * A failure counts only once it is seen in 2 rounds in a row; a unit that is starting or stopping is not "down".
  * Self-repair ships OFF, and when it is on it is narrow: only a check whose id is in ~/.config/argus-ui/auto-fix.json,
    only for the codes in REPAIRABLE (the program runs but cannot read its drive), at most once per check in 24 hours
    (the time is saved to disk before the restart), and in trial mode (the default) it only notes what it would have
    done and asks. Everything else raises `needs-yes` and waits for the owner."""
import json, os, re, subprocess, sys, threading, time, urllib.request, urllib.error
from datetime import datetime

import notify

CHECKS = os.path.expanduser(os.environ.get('ARGUS_CHECKS') or '~/.config/argus-ui/checks.json')
AUTOFIX = os.path.expanduser(os.environ.get('ARGUS_AUTOFIX') or '~/.config/argus-ui/auto-fix.json')
MOUNTINFO = os.environ.get('ARGUS_MOUNTINFO') or '/proc/self/mountinfo'
STATEFILE = os.path.expanduser(os.environ.get('ARGUS_WATCH_STATE') or '~/.local/state/argus-ui/watch.json')
CALL_TIMEOUT = 6            # seconds for one read inside a container or one http call
ID = re.compile(r'^[a-z][a-z0-9-]{0,60}$')
UNIT = re.compile(r'^[A-Za-z0-9_.@][A-Za-z0-9_.@-]{0,79}$')    # never starts with '-', so a name can't be read as an option
DEAD = ('shutdown', 'emergency_ro')    # words the kernel puts on a mount line when the drive under it is gone
REPAIRABLE = ('dead-copy', 'cannot-read')   # the ONLY codes self-repair acts on: the program runs but cannot read its drive
RETRY_AFTER = 24 * 3600     # one automatic try per check in this many seconds, across recovery and server restarts
CONFIRM = 2                 # rounds in a row a failure must be seen before it counts (one slow answer is not a breakage)
BETWEEN_ROUNDS = 3          # a unit starting or stopping for more rounds in a row than this counts as not running
HOLD = 15 * 60              # after a test read timed out: no read for this long, or until the drive's mount line changes
READ_FAILED = (1, 2)        # exit codes of `head` and `ls` (GNU and busybox) when the read itself failed; podman's own
                            # errors (125, 126, 127), a signal (137 ...) or anything else is "could not look", never cannot-read
NOT_ON_DRIVE = 'not-on-drive'   # dead-copy found through container.mount: its own explanation
SETTLE = 90                 # seconds a restarted program gets before "the restart did not help"
BETWEEN = 'between'         # is_active(): starting, reloading or stopping, cannot tell yet
MAX_FRESH_HOURS = 24 * 366  # a check-in that may be up to a year apart: anything longer is a typo
ON_PURPOSE = ('paused', 'resting')   # why a check does not look: nothing is wrong, and nothing is asked of the owner. Any other unknown is no answer

# ---------- the words (plain, for a non-programmer) ----------
PROGRAM = {   # code -> (what follows "<Title> runs, but ", longer explanation)
    'drive-missing': ('its drive is not connected', 'The drive it needs is not mounted, so there is nothing for it to read.'),
    'drive-dropped': ('its drive has dropped out', 'The drive it needs was disconnected and the system marked it as gone.'),
    'drive-readonly': ('its drive is read-only', 'The system stopped writing to the drive it needs, usually after errors.'),
    'dead-copy': ('cannot read its drive', 'The drive was unplugged and came back, but {t} still holds the old connection, so every file it opens fails. Starting {t} again makes it pick the drive up.'),
    NOT_ON_DRIVE: ('cannot read its drive', 'Inside {t}, the folder for the drive is not on the drive. Most likely {t} was started before the drive was there and holds the empty folder underneath. Starting {t} again makes it pick the drive up.'),
    'cannot-read': ('cannot read its drive', 'The drive looks connected, but a test file inside {t} would not open.'),
    'no-answer': ('does not answer at its web address', 'It is running, but nothing answers at its web address.'),
    'read-hung': ('does not answer when it reads its drive', 'A test read inside {t} did not finish in time. Argus waits 15 minutes, or until the drive changes, before it reads again, so the reads do not pile up.'),
}
DRIVE = {     # code -> (whole sentence about the drive, explanation)
    'drive-missing': ('{t} is not connected', 'It is not in the system\'s list of mounted drives. Programs that need it cannot work.'),
    'drive-dropped': ('{t} has dropped out', 'It was disconnected and the system marked it as gone. Plug it in again; programs that held it need a restart afterwards.'),
    'drive-readonly': ('{t} is read-only', 'The system stopped writing to it, usually after errors. Programs cannot save anything there.'),
}
UNIT_DOWN = ('is not running', 'The service is not running.')


def log(msg): print(f'argus-ui: watch: {msg}', file=sys.stderr, flush=True)


# ---------- the mount table ----------
def unescape(s): return re.sub(r'\\([0-7]{3})', lambda m: chr(int(m.group(1), 8)), s)


def parse_mountinfo(text):
    """-> list of dicts (dev 'major:minor', mount, opts, fstype, source, sup). Lines that don't parse are skipped."""
    rows = []
    for line in (text or '').splitlines():
        f = line.split()
        if '-' not in f[6:]: continue
        i = f.index('-', 6)
        if len(f) < i + 4: continue
        rows.append(dict(mid=f[0], dev=f[2], mount=unescape(f[4]), opts=set(f[5].split(',')), fstype=f[i + 1], source=unescape(f[i + 2]), sup=set(f[i + 3].split(','))))
    return rows


def mount_line(table, path):
    """The last mount on `path` (the one that is seen), or None."""
    path = path.rstrip('/') or '/'
    hit = [r for r in table if r['mount'] == path]
    return hit[-1] if hit else None


def line_sig(table, path):
    """A short text that changes whenever the host's line for `path` changes (a re-mount gets a new mount id)."""
    r = mount_line(table, path)
    if not r: return ''
    return ' '.join((r['mid'], r['dev'], r['source'], r['fstype'], ','.join(sorted(r['opts'])), ','.join(sorted(r['sup']))))


def mount_status(table, path):
    """'missing' | 'dropped' | 'readonly' | 'ok' for the mount point `path` (the last mount on it wins)."""
    r = mount_line(table, path)
    if not r: return 'missing'
    if r['opts'] & set(DEAD) or r['sup'] & set(DEAD): return 'dropped'
    if 'ro' in r['opts'] or 'ro' in r['sup']: return 'readonly'
    return 'ok'


def dead_copies(inside, host):
    """Lines of a container's mount table that hold a drive the host no longer has: the line carries `shutdown`, or it is a
    block device (/dev/...) whose major:minor is not in the host's table (the drive came back under a new device)."""
    here = {r['dev'] for r in host}
    out = []
    for r in inside:
        if not r['source'].startswith('/dev/'): continue
        if r['opts'] & set(DEAD) or r['sup'] & set(DEAD) or (not r['dev'].startswith('0:') and r['dev'] not in here): out.append(r)
    return out


def wrong_drive(inside, host, inner, outer):
    """container.mount: the container's line for `inner` must exist and sit on the same device as the host's line for `outer`.
    False when it does; True when it is missing or on another device (the container was started before the drive was there,
    or it holds a drive that went away while its number was given to something else). Only mount tables, nothing is read."""
    i, o = mount_line(inside, inner), mount_line(host, outer)
    return not (i and o and i['dev'] == o['dev'])


def unit_state(word):
    """`systemctl is-active` words -> True (running) | False (not running) | BETWEEN (starting, reloading, stopping) | None."""
    w = (word or '').strip()
    if w == 'active': return True
    if w in ('inactive', 'failed'): return False
    if w in ('activating', 'reloading', 'deactivating'): return BETWEEN
    return None


# ---------- how the checks look at the world (tests replace this) ----------
class Env:
    def __init__(self, is_active=None, is_frozen=None, restart=None):
        self._active, self._frozen, self._restart = is_active, is_frozen, restart

    def now(self): return time.time()
    def sleep(self, s): time.sleep(s)

    def mountinfo(self):
        try:
            with open(MOUNTINFO, encoding='utf-8', errors='replace') as f: return f.read()
        except OSError: return None

    def is_active(self, unit): return self._active(unit) if self._active else None
    def is_frozen(self, unit): return bool(self._frozen and self._frozen(unit))
    def restart(self, unit): return self._restart(unit) if self._restart else (False, 'no restart available')

    def run(self, argv, timeout=CALL_TIMEOUT):
        """-> (returncode, stdout bytes); (None, b'') when it timed out or could not start."""
        try:
            r = subprocess.run(argv, capture_output=True, timeout=timeout, stdin=subprocess.DEVNULL)
            return r.returncode, r.stdout
        except (subprocess.TimeoutExpired, OSError): return None, b''

    def mtime(self, path):
        """-> when the file was last changed (seconds), or None when there is no such file. Only a stat: the file is never read.
        Any other error (no permission, a folder in the way) raises, and the check is unknown."""
        try: return os.stat(os.path.expanduser(path)).st_mtime
        except FileNotFoundError: return None

    def http(self, url, timeout=CALL_TIMEOUT):
        """-> the status code, or None when nothing answered."""
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'argus-ui-watch'}), timeout=timeout) as r: return r.status
        except urllib.error.HTTPError as e: return e.code
        except Exception: return None


# ---------- the config ----------
def load_checks():
    """-> (list of valid checks, list of (id, why) for refused ones). No file: nothing."""
    try:
        with open(CHECKS, encoding='utf-8') as f: raw = json.load(f)
    except FileNotFoundError: return [], []
    except OSError as e: return [], [('checks.json', f'it cannot be read ({e.strerror or type(e).__name__})')]
    except ValueError as e: return [], [('checks.json', f'it is not valid JSON ({e})')]
    items = raw.get('checks') if isinstance(raw, dict) else raw
    if not isinstance(items, list): return [], [('checks.json', 'it has no list of "checks"')]
    good, bad, seen = [], [], set()
    for c in items:
        why = refuse(c, seen)
        if why: bad.append((str(c.get('id') if isinstance(c, dict) else c)[:40], why))
        else: good.append(c); seen.add(c['id'])
    return good, bad


def refused():
    """An alert (as the server's alerts() gives them) for each check that is refused, or for the whole file: Argus does not look at
    it, so nothing else would say so."""
    return [dict(file='checks-' + name, job='argus-checks', level='alert', since='', link='',
                 message=(f'Argus cannot use checks.json, so he checks nothing: {why}' if name == 'checks.json' else f'Argus does not check "{name}": {why}')[:299] + '.') for name, why in load_checks()[1]]


def refuse(c, seen):
    if not isinstance(c, dict): return 'not an object'
    if not isinstance(c.get('id'), str) or not ID.match(c['id']): return 'id must be lowercase letters, digits and dashes'
    if c['id'] in seen: return 'duplicate id'
    if not isinstance(c.get('title'), str) or not c['title'].strip(): return 'needs a title'
    if c.get('unit') is not None and not (isinstance(c['unit'], str) and UNIT.match(c['unit'])): return 'bad unit name'
    if c.get('mount') is not None and not (isinstance(c['mount'], str) and c['mount'].startswith('/')): return 'mount must be an absolute path'
    ct = c.get('container')
    if ct is not None:
        if not isinstance(ct, dict) or not isinstance(ct.get('name'), str) or not UNIT.match(ct['name']): return 'container needs a name'
        rt = ct.get('runtime')
        if rt is not None and not (isinstance(rt, str) or (isinstance(rt, list) and rt and all(isinstance(x, str) for x in rt))): return 'container runtime must be a program name or a list'
        if (ct.get('file') or ct.get('dir')) and not c.get('mount'): return 'reading a file needs the drive named in "mount" (the mount table is checked first)'
        if ct.get('mount') is not None and not c.get('mount'): return 'container mount needs the drive named in "mount"'
        for k in ('file', 'dir', 'mount'):
            if ct.get(k) is not None and not (isinstance(ct[k], str) and ct[k].startswith('/')): return f'container {k} must be an absolute path'
    h = c.get('http')
    for u in ([h] if isinstance(h, (str, dict)) else h or []):
        url = u if isinstance(u, str) else (u or {}).get('url')
        if not (isinstance(url, str) and re.match(r'^https?://', url)): return 'http needs an http:// or https:// address'
    fr = c.get('fresh')
    if fr is not None:
        if not isinstance(fr, dict) or not isinstance(fr.get('file'), str) or not (fr['file'].startswith('/') or fr['file'].startswith('~/')):
            return 'fresh needs {"file": an absolute or ~/ path, "hours": a number}'
        hrs = fr.get('hours')
        if isinstance(hrs, bool) or not isinstance(hrs, (int, float)) or not 0 < hrs <= MAX_FRESH_HOURS: return f'fresh hours must be a number above 0 and at most {MAX_FRESH_HOURS}'
    if not (c.get('unit') or c.get('mount') or ct or h or fr): return 'checks nothing'
    qw = c.get('quiet_while')
    if qw is not None and not (isinstance(qw, list) and qw and all(isinstance(u, str) and UNIT.match(u) for u in qw)): return 'quiet_while needs a list of unit names'
    fx = c.get('fix')
    if fx is not None and not (isinstance(fx, dict) and isinstance(fx.get('restart'), list) and fx['restart'] and all(isinstance(u, str) and UNIT.match(u) for u in fx['restart'])): return 'fix needs {"restart": [unit, ...]}'
    return ''


_AUTOFIX_SAID = [None]      # the last problem logged about auto-fix.json, so it is logged once, not every round


def auto_fix():
    """-> (ids the owner approved for self-repair, trial). The file is {"ids": [...], "trial": true|false}.
    No file: none. A file that is not JSON or has another shape: none, and one log line. trial (note only, restart nothing)
    is the default: only "trial": false, in so many words, lets the server restart for real."""
    try:
        with open(AUTOFIX, encoding='utf-8') as f: raw = json.load(f)
    except FileNotFoundError: _AUTOFIX_SAID[0] = None; return set(), True
    except (OSError, ValueError) as e: return _autofix_off(f'cannot be read as JSON ({e})')
    if not (isinstance(raw, dict) and isinstance(raw.get('ids'), list) and all(isinstance(i, str) for i in raw['ids'])
            and set(raw) <= {'ids', 'trial'} and isinstance(raw.get('trial', True), bool)):
        return _autofix_off('has another shape than {"ids": ["<check id>", ...], "trial": true|false}')
    _AUTOFIX_SAID[0] = None
    return set(raw['ids']), raw.get('trial', True) is not False


def _autofix_off(why):
    if _AUTOFIX_SAID[0] != why: _AUTOFIX_SAID[0] = why; log(f'self-repair is off: {AUTOFIX} {why}')
    return set(), True


def auto_fix_ids(): return auto_fix()[0]


# ---------- one check ----------
def result(c, works, code, why='', **kw):
    return dict(id=c['id'], works=works, code=code, why=why, **kw)


def evaluate(c, env, hold=None):
    """Prove that check c works. Order: frozen? -> resting (quiet_while)? -> unit -> mount table -> container (dead copy, its mount, then one file) -> check-in file's age -> http.
    `hold` = [mount line, until]: a test read timed out before; no read while the line is the same and the time not up.
    Returns dict(id, works True|False|None, code, why). Never raises."""
    try: return _evaluate(c, env, hold)
    except Exception as e:
        log(f'check {c.get("id")} failed to run: {e}')
        return result(c, None, 'error', 'The check itself could not run.')


def at_work(c, env):
    """The unit of the check's quiet_while that is at work now (a oneshot at work is "activating"), as (unit, True); (unit, False) when
    nobody could say of one, so it may be; else None."""
    asked = [(u, env.is_active(u)) for u in c.get('quiet_while') or []]
    return next(((u, True) for u, a in asked if a in (True, BETWEEN)), None) or next(((u, False) for u, a in asked if a is None), None)


def stopped_for(unit, env):
    """The job at work now that stops `unit` on purpose, as at_work() gives it, or None. A check stands for its `unit`; without one, for what its fix restarts."""
    mine = [c for c in load_checks()[0] if unit in ([c['unit']] if c.get('unit') else (c.get('fix') or {}).get('restart', []))]
    return next(filter(None, (at_work(c, env) for c in mine)), None)


def _evaluate(c, env, hold=None):
    unit = c.get('unit')
    if unit and env.is_frozen(unit): return result(c, None, 'paused', 'Paused on purpose (frozen).')
    busy = at_work(c, env)
    if busy and busy[1]: return result(c, None, 'resting', f'Rests until {busy[0]} has finished.', busy=busy)
    if busy: return result(c, None, 'unit-unknown', f'Could not ask the system whether {busy[0]} is at work.')
    if unit:
        a = env.is_active(unit)
        if a == BETWEEN: return result(c, None, 'unit-between', 'Starting or stopping; looking again next round.')
        if a is None: return result(c, None, 'unit-unknown', 'Could not ask the system whether it runs.')
        if not a: return result(c, False, 'unit-down')
    host = None
    if c.get('mount'):
        txt = env.mountinfo()
        if txt is None: return result(c, None, 'mounts-unreadable', 'Could not read the list of mounted drives.')
        host = parse_mountinfo(txt)
        st = mount_status(host, c['mount'])
        if st != 'ok': return result(c, False, 'drive-' + st)
    ct = c.get('container')
    if ct:
        rt = runtime(ct)
        rc, out = env.run(rt + ['exec', ct['name'], 'cat', '/proc/self/mountinfo'])
        if rc != 0 or not out.strip(): return result(c, None, 'cannot-look', 'Could not look inside the container.')
        if host is None:
            txt = env.mountinfo()
            if txt is None: return result(c, None, 'mounts-unreadable', 'Could not read the list of mounted drives.')
            host = parse_mountinfo(txt)
        inside = parse_mountinfo(out.decode('utf-8', 'replace'))
        if dead_copies(inside, host): return result(c, False, 'dead-copy')
        if ct.get('mount') and wrong_drive(inside, host, ct['mount'], c['mount']): return result(c, False, 'dead-copy', NOT_ON_DRIVE)
        # only now, with the drive present, writable and no dead copy, is a file read
        for k, argv in (('file', ['head', '-c', '4096', '--']), ('dir', ['ls', '-A', '--'])):
            if ct.get(k):
                sig = line_sig(host, c['mount'])
                if hold and hold[0] == sig and env.now() < hold[1]:
                    return result(c, False, 'read-hung', 'The last test read did not finish; no new read until the drive changes or 15 minutes pass.', held=True)
                rc, out = env.run(rt + ['exec', ct['name']] + argv + [ct[k]])
                if rc is None: return result(c, False, 'read-hung', 'The test read took too long.', line=sig)
                if rc in READ_FAILED or (rc == 0 and not out): return result(c, False, 'cannot-read')   # an empty folder too: what a container sees when it missed its drive
                if rc != 0: return result(c, None, 'cannot-look', f'The test read could not run (exit code {rc}).')   # podman's own trouble, not the drive's
    fr = c.get('fresh')
    if fr:
        t = env.mtime(fr['file'])           # only after the unit, the drive and the container passed: a stat, never a read
        if t is None: return result(c, False, 'never-fresh')
        if env.now() - t > fr['hours'] * 3600: return result(c, False, 'stale', day(t))
    h = c.get('http')
    for u in [h] if isinstance(h, (str, dict)) else h or []:
        url, want = (u, None) if isinstance(u, str) else (u['url'], u.get('status'))
        s = env.http(url)
        ok = s is not None and ((s in want) if isinstance(want, list) else (s == want) if isinstance(want, int) else s < 500 if want == 'any' else 200 <= s < 300)
        if not ok: return result(c, False, 'no-answer')
    return result(c, True, 'ok')


def runtime(ct):
    """The container runtime's argv before `exec`. A list lets a test use ["python", "fake_podman.py"]. For podman (the default) it
    adds --events-backend=none: without it every `podman exec` writes 2 lines to the journal, about 14,000 a day from this loop,
    with the same exit code either way. Another runtime (docker) gets no flag it does not know."""
    rt = ct.get('runtime') or 'podman'
    rt = list(rt) if isinstance(rt, list) else [rt]
    if 'podman' in os.path.basename(rt[-1]).lower(): rt.append('--events-backend=none')
    return rt


def is_drive(c): return not (c.get('unit') or c.get('container') or c.get('http') or c.get('fresh'))     # a check of the drive itself


def every(hours):
    """'8 days', '1 day', '12 hours': how often a fresh check expects its program to check in."""
    if hours % 24 == 0: n, u = int(hours // 24), 'day'
    else: n, u = (int(hours) if float(hours).is_integer() else hours), 'hour'
    return f'{n} {u}' + ('' if n == 1 else 's')


def day(ts):
    """'Dec 1': the day a program last checked in (no leading zero, the same on Windows)."""
    d = datetime.fromtimestamp(ts)
    return f'{d:%b} {d.day}'


def words(c, code, why=''):
    """(reason for the card, title of the event, explanation) for a failed check, in plain words."""
    t = c['title']
    if code in ('stale', 'never-fresh'):
        p = f'has not checked in since {why}' if code == 'stale' and why else 'has never checked in'
        n = every(c['fresh']['hours'])
        return p, f'{t} {p}', f'{t} should check in at least every {n}, by updating its check-in file after each good run. Until it does, its work is not getting done.'
    if code == 'unit-down': return UNIT_DOWN[0].capitalize(), f'{t} {UNIT_DOWN[0]}', UNIT_DOWN[1]
    if code == 'read-hung': p, e = PROGRAM[code]; return p, f'{t} {p}', e.format(t=t)
    if code == 'dead-copy' and why == NOT_ON_DRIVE: code = NOT_ON_DRIVE
    if is_drive(c) and code in DRIVE:
        s, e = DRIVE[code]; return s.format(t=t), s.format(t=t), e
    p, e = PROGRAM.get(code, (why or 'cannot do its job', why))
    return p, f'{t} runs, but {p}', e.format(t=t)


# ---------- the loop ----------
_lock = threading.Lock()
RESULTS = {}        # id -> public result (what state() shows)
PREV = {}           # id -> {works, code, since, told, pending, streak, decided, outcome, last_try, last_try_trial, between, hold}: saved
LAST_STEP = [0.0]
LOOP = [False]      # the loop was started (start()); without it there are no rows at all, as before
BAD = {}            # refused check -> why, logged once
STOP = threading.Event()
WAKE = threading.Event()    # set to start the next round now (the owner pressed a fix on the page)
PENDING = set()     # check ids the owner asked to fix (api/watch/fix); the loop starts each on its next round
FIXING = set()      # check ids with a fix asked for or running (queued until its restart is sent, see SENT)
RUNNING = {}        # check id -> the thread of its repair (the restart and the wait after it): it never holds the loop
SENT = set()        # check ids whose restart has really been sent: only now the page says "Restarting it now"
OUTCOMES = {}       # check id -> a finished repair, applied to the saved state by the loop's own thread (apply_done)
INFLIGHT = set()    # units being restarted or settling right now: two restarts of one unit never overlap
BY = {}             # check id -> 'argus' (self-repair, as allowed) or 'owner' (asked on the page), while its fix is queued or runs
JOIN = 2.0          # seconds a round waits for repairs it started (a quick one is judged in the same round; tests' fake time)
ASKED = {}          # check id -> when the owner last asked for its fix (the 2-minute rule)
OWNER_GAP = 120     # seconds between two fixes of one check: a restart gets time to work before the next is allowed


def load_prev():
    try:
        with open(STATEFILE, encoding='utf-8') as f: d = json.load(f)
        if isinstance(d, dict): PREV.update({k: v for k, v in d.items() if isinstance(v, dict)})
    except (OSError, ValueError): pass


def save_prev():
    try:
        os.makedirs(os.path.dirname(STATEFILE), exist_ok=True)
        tmp = STATEFILE + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as f: json.dump(PREV, f)
        os.replace(tmp, STATEFILE)
    except OSError as e: log(f'could not save {STATEFILE}: {e}')


def iso(ts): return datetime.fromtimestamp(ts).astimezone().isoformat(timespec='seconds')


def clock(ts):
    """'5:49 AM', the way the rest of the page writes a time, on every system (%-I does not exist on Windows)."""
    return datetime.fromtimestamp(ts).strftime('%I:%M %p').lstrip('0')


def step(env, settle=SETTLE):
    """One round over every check. Raises events on changes. Safe to call from a test with a fake Env.
    A repair (Argus's own or the one the owner asked for) runs in its own thread, so its wait never holds this loop: every other
    check keeps its round. The round waits up to JOIN seconds for repairs it started; a longer one is judged when it ends."""
    checks, bad = load_checks()
    for name, why in bad:
        if BAD.get(name) != why: BAD[name] = why; log(f'ignored check {name}: {why}')
    auto, trial = auto_fix()
    now = env.now()
    apply_done()          # repairs that ended since the last round: their events and saved state first
    results = [track(c, evaluate(c, env, hold_of(c['id'])), now) for c in checks]
    drive_down = gone_drives(checks, results)     # mount -> the drive check that speaks for it, and the programs that went with it
    restarted = set()     # units restarted this round: each at most once, also when two checks name it
    with _lock: asked = set(PENDING); PENDING.clear()
    final, started = {}, []
    for c, r in zip(checks, results):
        id_ = c['id']
        if id_ in RUNNING: continue                  # its repair is still looking: no judgement this round, its row stays as it was
        mine = False      # the fix the owner asked for runs in place of this round's judgement (it writes its own event)
        if id_ in asked:
            try: mine = owner_fix(c, r, env, settle, restarted, now)
            except Exception as e: log(f'check {id_}: the fix you asked for failed to start: {e}')
        if not mine:
            try: r = handle(c, r, env, auto, trial, now, drive_down, settle, restarted)
            except Exception as e: log(f'check {id_}: handling the result failed: {e}')
        if id_ in RUNNING: started.append((id_, r))
        else: final[id_] = r
    end = time.monotonic() + JOIN
    for id_, r in started:
        t = RUNNING.get(id_)
        if t: t.join(max(0.0, end - time.monotonic()))
        final[id_] = r       # still running: the failure it repairs is published (works false), with "fixing" or "queued"
    final.update(apply_done())
    for c in checks:
        id_ = c['id']
        with _lock: last = RESULTS.get(id_)
        if id_ not in final and last: pub = dict(last, at=now)     # still repairing: as it was, and not stale
        else: pub = publish(c, final.get(id_) or results[checks.index(c)], auto, now)
        with _lock: RESULTS[id_] = pub
    with _lock:
        for k in list(RESULTS):
            if k not in {c['id'] for c in checks}: del RESULTS[k]
        FIXING.difference_update(k for k in asked if k not in RUNNING)     # asked for a check that left checks.json, or nothing ran
    LAST_STEP[0] = now
    save_prev()


def gone_drives(checks, results):
    """mount -> [id of the drive check that speaks for it, titles of the programs that went with it] while a drive check of that
    mount fails. One cause, one event: the first drive check of a mount (in checks.json's order) raises it and names the programs
    whose only problem this round is that drive; those programs, and a second check of the same drive, stay quiet (the page folds
    them under the drive's block the same way, docs/home.md "Trouble first")."""
    out = {}
    for c, r in zip(checks, results):
        if is_drive(c) and c.get('mount') and r['works'] is False: out.setdefault(c['mount'], [c['id'], []])
    for c, r in zip(checks, results):
        d = out.get(c.get('mount'))
        if d and not is_drive(c) and r['works'] is False and r['code'].startswith('drive-'): d[1].append(c['title'])
    return out


def went_with(titles, code):
    """'Jellyfin and Audiobookshelf cannot read it' (two names at most, then "and 2 more"): what follows the drive's own words."""
    n = list(titles)
    who = ' and '.join(n) if len(n) <= 2 else f'{n[0]}, {n[1]} and {len(n) - 2} more'
    return f'{who} cannot {"save to" if code == "drive-readonly" else "read"} it'


def publish(c, r, auto, now):
    """The row state() shows for one check. A check whose last KNOWN verdict is "not working" stays so through a round where Argus
    could not look (unknown): an unknown round never counts as a change, so it does not change what the page says either. It says
    when Argus last could look. A check that worked and goes unknown is not turned into trouble, nor one that rests ON_PURPOSE."""
    p = PREV.get(c['id'], {})
    unsure = ''
    if r['works'] is None and p.get('works') is False and r['code'] not in ON_PURPOSE:
        r = result(c, False, p.get('code') or 'cannot-look', p.get('why', ''))
        unsure = looked_line(p.get('looked'))
    pub = dict(id=c['id'], title=c['title'], job=c.get('job') or '', unit=c.get('unit') or '', mount=c.get('mount') or '', works=r['works'],
               code=r['code'], at=now, since=iso(p.get('since', now)), fix=bool(c.get('fix')), fix_say=fix_say(c), autofix=c['id'] in auto,
               drive=is_drive(c), again=r['works'] is True and bool(p.get('again')), unsure=unsure, _looked=p.get('looked'),
               looked=iso(p['looked']) if isinstance(p.get('looked'), (int, float)) else '')
    pub['reason'], pub['title_line'], pub['detail'] = words(c, r['code'], r.get('why', '')) if r['works'] is False else (r.get('why', ''), '', '')
    pub['note'] = card_note(c, r, p, auto)
    return pub


def looked_line(ts):
    return f'Argus has not been able to look again since {clock(ts)}.' if isinstance(ts, (int, float)) else 'Argus has not been able to look again for a while.'


def hold_of(id_):
    h = (PREV.get(id_) or {}).get('hold')
    return h if isinstance(h, list) and len(h) == 2 and isinstance(h[0], str) and isinstance(h[1], (int, float)) else None


def track(c, r, now):
    """What has to be remembered across rounds before a result is judged: a unit that stays between states, a read that hung."""
    p = PREV.setdefault(c['id'], {})
    if r['code'] == 'unit-between':
        p['between'] = p.get('between', 0) + 1
        if p['between'] > BETWEEN_ROUNDS: r = result(c, False, 'unit-down')     # starting and crashing in a loop looks like this
    else: p.pop('between', None)
    if r['code'] == 'read-hung' and 'line' in r: p['hold'] = [r['line'], now + HOLD]   # a fresh timeout, not a held round
    if r['works'] is True: p.pop('hold', None)
    if r['works'] is not None: p['looked'] = now     # the last round with a real verdict (said when it cannot look again)
    p.setdefault('since', now)                   # 'works since': the first round it was seen, until its state changes
    return r


def handle(c, r, env, auto, trial, now, drive_down, settle, restarted):
    """Compare with the last known state; raise at most one event for a change. Returns the (maybe re-checked) result.
    "In a row" means in a row: an unknown round breaks the count, for a new failure and for self-repair alike."""
    id_ = c['id']
    p = PREV.setdefault(id_, {})
    if r['works'] is None:                       # unknown never counts as a change, and it breaks "in a row"
        p.pop('pending', None); p.pop('streak', None)
        return r
    if r['works'] is True:                       # recovery is immediate
        for k in ('pending', 'streak', 'decided', 'outcome'): p.pop(k, None)
        if p.get('works') is True: return r
        was_bad, told = p.get('works') is False, p.get('told', True)
        p.update(works=True, code='ok', since=now, told=False, again=was_bad)
        if was_bad and told:                     # only when he was told it broke (a quiet dependent says nothing either way)
            t = c['title']
            notify.notify(notify.make('recovered', id_, f'{t} works again', f'{t} can do its job again.', c.get('url', '')))
        return r
    s = p.get('streak')                          # [code, rounds in a row with exactly this code]
    p['streak'] = [r['code'], s[1] + 1] if isinstance(s, list) and len(s) == 2 and s[0] == r['code'] and isinstance(s[1], int) else [r['code'], 1]
    changed = True
    if p.get('works') is not False:              # a new failure counts only once it is seen in CONFIRM rounds in a row
        p['pending'] = p.get('pending', 0) + 1
        if p['pending'] < CONFIRM: return result(c, None, 'pending', 'Saw a problem once; looking again next round.')
        p.update(works=False, code=r['code'], why=r.get('why', ''), since=now, told=False); p.pop('again', None)
        p.pop('decided', None); p.pop('outcome', None)
    elif p.get('code') != r['code']:
        p.update(code=r['code'], why=r.get('why', ''), since=now); p.pop('outcome', None); p.pop('decided', None)
    else: changed = False
    p.pop('pending', None)
    reason, title, detail = words(c, r['code'], r.get('why', ''))
    d = drive_down.get(c.get('mount'))
    if changed and d and d[0] != id_ and r['code'].startswith('drive-'):
        return r                                 # quiet: the drive's own event already says it (and names it); this row still shows the reason
    if d and d[0] == id_ and d[1]: title = f'{title}; {went_with(d[1], r["code"])}'     # one buzz for the drive, naming who went with it
    fx = c.get('fix')
    say = fix_say(c)
    url = c.get('url', '')
    if fx and id_ in auto and r['code'] in REPAIRABLE and r['code'] != 'read-hung':
        # Self-repair decides once per code of a failure, and only after that code was seen CONFIRM rounds in a row, also when
        # the check was already failing for another reason (a single odd round never restarts anything). Its event waits with it.
        if p.get('decided') == r['code'] or p['streak'][1] < CONFIRM: return r
        p['decided'] = r['code']
        last = p.get('last_try')
        if isinstance(last, (int, float)) and now - last < RETRY_AFTER:
            p.update(outcome='held', told=True)
            done = 'would have restarted' if p.get('last_try_trial') else 'already restarted'
            notify.notify(notify.make('needs-yes', id_, title, f'{detail} Argus {done} {say} by itself at {clock(last)}, and it does that only once a day. Restarting {say} should fix it. Waiting for your yes.', url))
            return r
        p.update(last_try=now, last_try_trial=trial, outcome='trial' if trial else 'tried')
        save_prev()                              # the "already tried" mark and its time are on disk BEFORE anything is restarted
        if trial:
            p['told'] = True
            notify.notify(notify.make('needs-yes', id_, title, f'{detail} Argus would have restarted {say} by itself, but it did not: for now it only notes what it would do. Waiting for your yes.', url))
            return r
        start_repair(c, r, env, settle, restarted, say, reason, url)
        return r
    if not changed: return r
    p['told'] = True
    if r['code'] == 'read-hung':                 # its own code: never a restart, a warning
        notify.notify(notify.make('broke', id_, title, f'{detail} It may come back by itself; if it does not, look at the drive.', url, level='warn'))
    elif r['code'].startswith('drive-') and not is_drive(c):     # its drive is gone or read-only: no restart helps, no yes is asked
        notify.notify(notify.make('broke', id_, title, f'{detail} Argus waits for the drive: a restart would not help until it is back.', url))
    elif fx:
        notify.notify(notify.make('needs-yes', id_, title, f'{detail} Restarting {say} should fix it. Waiting for your yes.'.strip(), url))
    else:
        notify.notify(notify.make('broke', id_, title, f'{detail} This one has no automatic fix.'.strip(), url))
    return r


def repair(c, r, env, settle, restarted, say, reason, url, by='argus'):
    """The approved restart, once: each unit at most once per round, never a frozen one, never one that a job at work stops on
    purpose (quiet_while, asked again here: the last round's answer can be a minute old), never while another fix is restarting
    the same unit. A restart call that hangs or raises counts as a restart that did not work. Then up to `settle` seconds for the
    program to work again (it stops early, also when its check begins to rest: that says nothing about the restart). It runs in
    its own thread (start_repair): it changes no saved state and raises no event itself, it returns what happened, and the loop's
    thread applies that (apply_repair).
    by='owner': the owner pressed the fix on the page (owner_fix); the same restart and the same wait, his words in the event."""
    id_, mine, went = c['id'], [], []
    try:
        busy = at_work(c, env)                    # its own program is stopped on purpose: nothing of its fix runs
        for u in [] if busy else c['fix']['restart']:
            frozen, job = env.is_frozen(u), stopped_for(u, env)
            with _lock:
                if u in restarted or u in INFLIGHT: went.append(u); continue    # restarted this round already, or being restarted now
                if frozen or job: busy = busy or job; continue
                restarted.add(u); INFLIGHT.add(u); mine.append(u)
            try: ok, msg = env.restart(u)
            except Exception as e: ok, msg = False, f'{type(e).__name__}: {e}'
            if ok: went.append(u)
            else: log(f'restart of {u} failed: {msg}')
        out = dict(c=c, r=r, by=by, say=say, reason=reason, url=url, at=env.now())
        if busy and not (went or mine): return dict(out, kind='rested', sent=False, busy=busy)
        if not went: return dict(out, kind='cmdfail')
        with _lock: SENT.add(id_)                 # from now on the page says "Restarting it now" (and the 90 seconds start)
        end = env.now() + settle
        r2 = evaluate(c, env)
        while r2['works'] is not True and r2['code'] != 'resting' and env.now() < end:
            env.sleep(min(3, max(0.0, end - env.now()))); r2 = evaluate(c, env)
        if r2['works'] is True: return dict(out, kind='fixed', r=r2, done=env.now())
        if r2['code'] == 'resting': return dict(out, kind='rested', sent=True, busy=r2['busy'], r=r2)
        return dict(out, kind='nohelp', r=r2 if r2['works'] is False and r2['code'] != r['code'] else r)
    finally:
        with _lock: INFLIGHT.difference_update(mine)


def start_repair(c, r, env, settle, restarted, say, reason, url, by='argus'):
    """Start repair() for one check in a short-lived thread of its own (one per check id at a time)."""
    id_ = c['id']
    def run():
        try: o = repair(c, r, env, settle, restarted, say, reason, url, by)
        except Exception as e:
            log(f'check {id_}: the repair failed: {e}'); o = dict(c=c, r=r, by=by, say=say, reason=reason, url=url, at=env.now(), kind='cmdfail')
        with _lock: OUTCOMES[id_] = o; RUNNING.pop(id_, None)
        WAKE.set()                                # the loop applies it at once
    t = threading.Thread(target=run, name=f'argus-fix-{id_}', daemon=True)
    with _lock: FIXING.add(id_); RUNNING[id_] = t; BY[id_] = by
    t.start()


def apply_done():
    """In the loop's thread: apply every repair that ended (its saved state, its one event). -> {check id: its result}."""
    with _lock: done = dict(OUTCOMES); OUTCOMES.clear()
    out = {}
    for id_, o in done.items():
        try: out[id_] = apply_repair(o)
        except Exception as e: log(f'check {id_}: applying the repair failed: {e}')
        with _lock: FIXING.discard(id_); SENT.discard(id_); BY.pop(id_, None)
    return out


def told_by(kind, id_, title, body, url, o, p):
    """A repair's one event, with who asked for it: `by` 'owner' (his press on the page; `pressed`: when) or 'argus' (self-repair,
    as allowed). The daily summary words a repair by who did it, and the phone does not buzz for what his own press caused a
    moment ago (server/summary.py, server/push.py, docs/phone-alerts.md)."""
    p['told'] = kind != 'fixed'                  # he hears here that it is broken, so also when it works again
    ev = dict(notify.make(kind, id_, title, body, url), by=o['by'])
    if o['by'] == 'owner' and isinstance(p.get('owner_try'), (int, float)): ev['pressed'] = iso(p['owner_try'])
    notify.notify(ev)


def apply_repair(o):
    c, r, say, reason, url = o['c'], o['r'], o['say'], o['reason'], o['url']
    id_, mine, at = c['id'], o['by'] == 'owner', clock(o['at'])
    p = PREV.setdefault(id_, {})
    if o['kind'] == 'cmdfail':
        p['outcome'] = 'owner-cmdfail' if mine else 'cmdfail'
        tried = (f'You asked Argus to restart {say} at {at}, but the restart did not work.' if mine else
                 f'Argus tried to restart {say} by itself, but the restart did not work. It will not try again by itself for a day.')
        told_by('broke', id_, words(c, r['code'], r.get('why', ''))[1], f'It could not do its job ({reason}). {tried}', url, o, p)
        return r
    if o['kind'] == 'fixed':
        for k in ('streak', 'decided', 'outcome', 'pending'): p.pop(k, None)
        p.update(works=True, code='ok', since=o['done'], looked=o['done'], again=True)
        did = f'You restarted {say} from the page at {at}, and it works now.' if mine else f'Argus restarted {say} as you allowed, and it works now.'
        told_by('fixed', id_, f'{c["title"]} was restarted and works again', f'It could not do its job ({reason}). {did}', url, o, p)
        return o['r']
    if o['kind'] == 'rested': return apply_rest(o, p, say, at)
    p['outcome'] = 'owner-nohelp' if mine else 'nohelp'
    if r['works'] is False and r['code'] != p.get('code'): p.update(code=r['code'], why=r.get('why', ''))
    title, detail = words(c, r['code'], r.get('why', ''))[1:]
    did = f'You restarted {say} at {at}, and it did not help.' if mine else f'Argus restarted {say} once, and it did not help. It will not try again by itself for a day.'
    told_by('broke', id_, title, f'{detail} {did}'.strip(), url, o, p)
    return r


def apply_rest(o, p, say, at):
    """A repair met a job that stops its program on purpose. That is no failure, so no event; what was not restarted does not count
    as a try, and his press is answered on the card (card_note)."""
    mine, sent = o['by'] == 'owner', o['sent']
    if not (mine and sent): p.pop('decided', None)       # self-repair looks at it again afterwards, never right after his own restart
    if not sent:
        p.pop('owner_try' if mine else 'last_try', None)
        if mine: ASKED.pop(o['c']['id'], None)
    p.pop('outcome', None)
    if sent: p.update(outcome='rested', said=f'{"You" if mine else "Argus"} restarted {say} at {at}, but {o["busy"][0]} began before Argus could see whether it helped.')
    elif mine:
        unit, sure = o['busy']
        p.update(outcome='rested', said=f'You asked for a restart of {say} at {at}. Nothing was restarted, because {"" if sure else "Argus could not see whether "}{unit} was at work.')
    return o['r']


def fix_say(c):
    """The words for what a check's fix restarts: its "say", else the units by name. '' without a fix."""
    fx = c.get('fix') or {}
    return fx.get('say') or ' and '.join(fx.get('restart', []))


def ask_fix(id_, frozen=(), on=True, now=None):
    """The owner's yes from the page (POST api/watch/fix). -> (ok, http status, one plain sentence). Runs nothing itself: it
    checks the request against checks.json and queues it, and the loop runs exactly that check's declared fix on its next
    round (woken at once) through repair(). The caller holds the server's power lock, so two presses cannot both pass.
    Refused: an unknown id, a check without a fix, one that works right now, a frozen job or unit, or a fix of it (yours or
    Argus's real one) started less than OWNER_GAP seconds ago."""
    now = time.time() if now is None else now
    c = next((x for x in load_checks()[0] if x['id'] == id_), None)
    if not c: return False, 404, 'There is no check with that name. Reload the page.'
    if not c.get('fix'): return False, 409, f'{c["title"]} has no fix that Argus may run. Look at it on the server.'
    if not on: return False, 409, 'The watch is switched off, so Argus cannot run a fix from here.'
    with _lock: seen = RESULTS.get(id_) or {}
    if seen.get('code') == 'resting': return False, 409, f'{c["title"]} rests while another job runs. Try again when that has finished.'
    if seen.get('works') is True: return False, 409, f'{c["title"]} works right now, so there is nothing to fix.'
    names = [c.get('job'), c.get('unit')] + list(c['fix']['restart'])
    if any(n and n in frozen for n in names): return False, 409, f'{c["title"]} is paused (frozen). Resume it first, then try again.'
    p = PREV.get(id_) or {}
    tries = [ASKED.get(id_), p.get('owner_try'), None if p.get('last_try_trial') else p.get('last_try')]
    last = max([t for t in tries if isinstance(t, (int, float))] or [0])
    if now - last < OWNER_GAP or id_ in PENDING or id_ in FIXING or id_ in RUNNING:
        return False, 409, f'A restart of {fix_say(c)} started at {clock(last)}. Give it 2 minutes, then try again if it still does not work.'
    with _lock: ASKED[id_] = now; PENDING.add(id_); FIXING.add(id_)
    WAKE.set()
    return True, 200, f'Restarting {fix_say(c)}. Argus looks again for up to {SETTLE} seconds and tells you how it went.'


def owner_fix(c, seen, env, settle, restarted, now):
    """Start the fix the owner asked for (ask_fix), from the loop's thread, in place of handle() for this round. `seen` is what the
    check found this round. -> True when its repair started (in its own thread), False when nothing was restarted (it works again
    by now, or another check restarted its units this round): then handle() judges the round as usual."""
    id_ = c['id']
    if seen['works'] is True or set(c['fix']['restart']) & restarted:
        if seen['works'] is True: log(f'check {id_}: works again before the fix you asked for ran; nothing restarted')
        with _lock: FIXING.discard(id_)
        return False
    p = PREV.setdefault(id_, {})
    p['owner_try'] = now
    if p.get('works') is not False and seen['works'] is False:       # not yet counted as broken: count it now, so no second event follows
        p.update(works=False, code=seen['code'], why=seen.get('why', ''), since=now, told=True); p.pop('pending', None); p.pop('again', None)
    p['decided'] = seen['code']          # self-repair does not restart it again right after you did
    p['outcome'] = 'owner-sent'          # until its outcome arrives; a server restart before that loses the repair (card_note says so)
    save_prev()                          # the try and its time are on disk before anything is restarted
    reason = words(c, seen['code'], seen.get('why', ''))[0] if seen['works'] is False else 'it was not working'
    start_repair(c, seen, env, settle, restarted, fix_say(c), reason, c.get('url', ''), by='owner')
    return True


def card_note(c, r, p, auto):
    """What Argus did about a failed check, for its card and Watch's trouble block. '' when there is nothing to say: no fix, the
    drive is the problem, a hung read, or self-repair may still act next round. Never claims a restart that did not happen."""
    fx, o = c.get('fix'), p.get('outcome')
    if o == 'rested' and r['works'] is not True: return p['said']          # also while it still rests (apply_rest)
    if not fx or r['works'] is not False or r['code'] == 'read-hung': return ''
    say = fix_say(c)
    at = clock(p['owner_try']) if isinstance(p.get('owner_try'), (int, float)) else ''
    if o == 'owner-nohelp': return f'You restarted {say} at {at}, and it did not help.'
    if o == 'owner-cmdfail': return f'You asked for a restart of {say} at {at}, but the restart did not work.'
    running = c['id'] in FIXING or c['id'] in RUNNING      # the page says "Restarting it now" from the row's fixing / queued
    if o == 'owner-sent':                                  # sent, and its outcome never came: the server restarted during the 90 seconds
        return '' if running else f'You restarted {say} at {at}, but Argus himself was restarted before he could see whether it helped.'
    if r['code'].startswith('drive-'): return ''
    if o == 'trial': return f'Argus would have restarted {say} by itself and did not, because for now it only notes what it would do.'
    if o == 'nohelp': return f'Argus restarted {say} once by itself, and it did not help. It waits for your yes.'
    if o == 'tried':                                       # his own repair: saved before it starts, replaced when it ends
        last = clock(p['last_try']) if isinstance(p.get('last_try'), (int, float)) else ''
        return '' if running else f'Argus restarted {say} by himself at {last}, but was restarted himself before he could see whether it helped. It waits for your yes.'
    if o == 'cmdfail': return f'Argus tried to restart {say} by itself, but the restart did not work. It waits for your yes.'
    if o is None and c['id'] in auto and r['code'] in REPAIRABLE and p.get('decided') != r['code']: return ''
    return 'Argus did not restart it and waits for your yes.'


def snapshot(interval=60):
    """The results for state(): a list. A result that has not been refreshed for a while is shown as unknown."""
    now = time.time()
    with _lock: rows = [dict(v) for v in RESULTS.values()]
    if LOOP[0] and not LAST_STEP[0]: rows = saved_rows(now)       # no round finished since the start yet: what the last run knew, not "nothing"
    for v in rows:
        if now - v['at'] > 3 * interval + 30:
            if v['works'] is False:                     # known broken: it stays so, and says when Argus last could look
                v.update(stale=True, unsure=looked_line(v.get('_looked')))
            else: v.update(works=None, code='stale', reason='Not checked for a while.', title_line='', detail='')
        v.pop('at', None); v.pop('_looked', None)
        v['fixing'] = v['id'] in SENT                   # its restart has been sent: "Restarting it now" (api/watch/fix, self-repair)
        v['queued'] = v['id'] in FIXING and v['id'] not in SENT    # asked for, not yet sent
        v['by'] = BY.get(v['id'], 'owner' if v['id'] in FIXING else '') if v['fixing'] or v['queued'] else ''
    return sorted(rows, key=lambda v: v['id'])


def saved_rows(now):
    """Rows from the saved state (watch.json), for the seconds between a server start and the end of its first round. A check
    that was known not to work stays so (with "Argus has not been able to look again since ..."); everything else is unknown."""
    rows = []
    for c in load_checks()[0]:
        try: rows.append(publish(c, result(c, None, 'starting', 'Argus is starting; the first look is on its way.'), auto_fix_ids(), now))
        except Exception as e: log(f'check {c.get("id")}: no saved row: {e}')
    return rows


def ready(): return LAST_STEP[0] > 0     # the first round after the start has finished (state() says so to the page)


def attach(jobs, rows):
    """Put works / works_reason on the task cards the checks name."""
    by = {}
    for r in rows:
        if r['job']: by.setdefault(r['job'], []).append(r)
    for j in jobs:
        rs = by.get(j['job']) or []
        bad = [r for r in rs if r['works'] is False]
        j['works'] = False if bad else None if not rs or any(r['works'] is None for r in rs) else True
        j['works_reason'] = bad[0]['reason'] if bad else ''
    return jobs


def alert_list(rows, allowed):
    """Failed checks as alert-file style entries (docs/alerts.md), so the existing card note, Argus's glare and the badge show them.
    `allowed(job)` says whether the job name belongs to an agent."""
    out = []
    for r in rows:
        if r['works'] is not False or not r['job'] or not allowed(r['job']): continue
        level = 'alert'
        if r['code'] == 'unit-down': msg = 'Not running.'
        elif r['code'] == 'read-hung': msg, level = f"{r['title']} does not answer when it reads its drive.", 'warn'
        elif r['drive']: msg = r['reason'] + '.'
        elif r['code'] in ('stale', 'never-fresh'): msg = r['title_line'] + '.'     # not "Running, but": it may have no unit at all
        else: msg = f"Running, but not working: {r['reason']}" + ('.' if r.get('note') else '')
        if r.get('note'): msg += ' ' + r['note']          # what Argus did about it (docs/checks.md, "What the card says")
        out.append(dict(file='watch-' + r['id'], job=r['job'], level=level, message=msg[:300], since=r['since'], link=''))
    return out


def start(env, interval=60, settle=SETTLE):
    """Run the loop in its own daemon thread. A round that fails is logged and the loop carries on."""
    load_prev(); LOOP[0] = True
    def loop():
        while not STOP.is_set():
            try: step(env, settle)
            except Exception as e: log(f'round failed: {e}')
            if WAKE.wait(interval): WAKE.clear()      # the next round, or at once when the owner asked for a fix
    t = threading.Thread(target=loop, name='argus-watch', daemon=True); t.start()
    return t
