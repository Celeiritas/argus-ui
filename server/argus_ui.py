#!/usr/bin/env python3
# Argus UI - a small web page that watches your systemd --user services ("tasks"), grouped by "agent".
#   Open it at http://<host>:8095, or anywhere on your tailnet with:  tailscale serve --bg --set-path /argus http://127.0.0.1:8095
# Powers on the page: Medusa freezes/thaws a task (stop + pause its timer; thaw restores it), Zeus's bolt runs/restarts it.
# Which agents exist, their names and the page title come from the theme (static/theme.json).
import contextlib, json, os, re, socket, subprocess, sys, threading, time, mimetypes, ipaddress, importlib.util, inspect, traceback, types
from urllib.parse import urlsplit, parse_qs, unquote, quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime, timedelta, timezone
from email.utils import formatdate, parsedate_to_datetime
from html import escape

PORT = int(os.environ.get('ARGUS_PORT', 8095))
BIND = os.environ.get('ARGUS_BIND', '127.0.0.1')        # this machine only (tailscale serve passes requests on); 0.0.0.0 only on purpose
MAX_BODY = 4096
PLUGIN_MAX_BODY = 64 * 1024 * 1024   # the most a server plugin may ask for with "max_body" (4.23.0)
HOME = os.path.expanduser('~')
STATIC = os.environ.get('ARGUS_STATIC', f'{HOME}/.local/share/argus-ui/static')
SYSTEMCTL = os.environ.get('ARGUS_SYSTEMCTL', 'systemctl')
JOURNALCTL = os.environ.get('ARGUS_JOURNALCTL', 'journalctl')

# sky.py lives next to this file, or in ~/.local/share/argus-ui when installed. Mentor is a bundled plugin (plugins/mentor/).
sys.path[:0] = [os.path.dirname(os.path.abspath(__file__)), os.path.expanduser('~/.local/share/argus-ui')]
import sky          # weather for the background scene (sky.py; fetched server-side, cached 20 min)
import watch        # "works, not just runs": checks.json, the mount table, one event per change (watch.py, docs/checks.md)
import identity     # who is asking: Tailscale Serve's login (trusted only from Serve's own connection) and the people file (docs/people.md)
import push, summary  # phone alerts (Web Push) and the daily summary (docs/phone-alerts.md)
import needs        # what needs the owner: the one list Today, the bar, Argus's page and the summary read (needs.py, docs/home.md)
import notify       # the events file those changes go to (notify.py); api/events reads it for Watch's "What happened lately"
import quiet        # what keeps still: quiet sections (Mentor) and tasks marked "Known, low priority" (quiet.py, docs/home.md)
import reading      # one answer for everyone who asks: the tasks here, the mode in modes.py (reading.py)
import modes        # Desktop / Game mode: the pill at the top and POST api/mode, set up in modes.json on the host (modes.py, docs/modes.md)
import today        # the owner's own Today: tiles, Open's links, reminders per section; POST api/today (today.py, docs/home.md)
import devices      # the device list on Watch and its line on Today, set up in devices.json on the host (devices.py, docs/devices.md)
SHARE = os.path.expanduser('~/.local/share/argus-ui')

def load_theme():
    try: return json.load(open(os.path.join(STATIC, 'theme.json'), encoding='utf-8'))
    except Exception: return {}
THEME = load_theme()
REG = os.path.expanduser(os.environ.get('ARGUS_REGISTRY') or THEME.get('registry') or '~/.config/argus-ui/agents')
FROZEN = f'{REG}/frozen.json'
PERSONAS = [(a['key'], a['name'], a.get('domain', '')) for a in THEME.get('agents', [])] or [('argus', 'Argus', 'Watchman · monitoring')]
NEVER_FREEZE = set(THEME.get('never_freeze', ['argus-ui']))
PKEYS = [p[0] for p in PERSONAS]
# Old job prefixes shown under another agent, in display only (theme.json "renamed_prefixes", 4.48.0): a unit keeps its name on
# the host until it is renamed there, one at a time; until then apollo-studio is a Calliope task called "studio".
RENAMED = {str(k): v for k, v in (THEME.get('renamed_prefixes') or {}).items()
           if re.fullmatch(r'[a-z][a-z0-9]{0,31}', str(k)) and str(k) not in PKEYS and v in PKEYS}
PAGES = ['olympus', 'home', 'phone']   # sections that are not agents: the Olympus playground, Home (docs/home.md), Phone alerts (docs/phone-alerts.md)
# A section that belongs to a god is called by the god's name, and only that, everywhere: the bar, the strip, More, its tile, its
# page heading (4.45.0, the owner: "I need it as the ONLY title"). `god`: the theme's agent whose name it takes (and whose
# medallion a plugin without its own icon shows); `name`: the name when the theme has no such agent. Sections without a god
# (Spartamelee, Ariad-Node, links) keep their own name; Controllers is Daedalus's since 4.48.0. For Search (web/js/find.js): `does`,
# one line that says what it is for (without it, the plugin's subtitle), and `found_by`, the plain words it is found by, the name it had
# before 4.45.0 first ("Watch", "Study", "Approvals", "Backups", "Playground"). `go`: its button on Today, where "Open <name>" says too little. The page gets these in its state (core.js WORDS), so the
# heading the server writes and the names the page writes come from one table.
WORDS = {'home': {'name': 'Today', 'does': 'What needs you now', 'found_by': ['Home', 'needs', 'news']},
         'argus': {'god': 'argus', 'name': 'Argus', 'does': 'Is everything running? Tasks, programs, drives and devices', 'found_by': ['Watch', 'jobs', 'services', 'errors', 'failed', 'logs', 'status', 'restart', 'pause']},
         'mentor': {'god': 'mentor', 'name': 'Mentor', 'does': 'Short lessons, and questions that help you remember them', 'found_by': ['Study', 'learn', 'cards', 'quiz', 'practice']},
         'throne': {'god': 'zeus', 'name': 'Zeus', 'does': 'New versions that wait for your yes', 'found_by': ['Approvals', 'approve', 'deploys', 'updates', 'install', 'undo']},
         'memory': {'god': 'mnemosyne', 'name': 'Mnemosyne', 'does': 'Your books and papers, and whether your backups are well', 'go': 'See backups', 'found_by': ['Backups', 'library', 'reading', 'research', 'files', 'snapshots', 'bin']},
         'controllers': {'god': 'daedalus', 'name': 'Controllers', 'does': 'The game controllers that are connected, and what each can do', 'found_by': ['Controllers', 'gamepads', 'joysticks', 'rumble']},
         'olympus': {'name': 'Olympus', 'does': 'A playground: powers, weather and seasons', 'found_by': ['Playground', 'lightning', 'sky', 'trees']},
         'phone': {'name': 'Phone alerts', 'does': 'What may buzz your phone, and which devices get it', 'found_by': ['notifications', 'push', 'messages', 'summary']},
         'mail': {'does': 'Your inbox, to read only', 'found_by': ['email', 'letters', 'messages']},
         'mealie': {'does': 'The meals and recipes of this week', 'found_by': ['food', 'dinner', 'cooking', 'shopping']},
         'mnemosyne-wall': {'does': 'Your whole library on its shelves', 'found_by': ['books', 'papers', 'reading']},
         'ariad-node': {'found_by': ['map', 'threads', 'tracker', 'boards', 'notes', 'ideas', 'decisions']},
         'chiron': {'does': 'Your workouts and how they go', 'found_by': ['training', 'gym', 'exercise', 'fitness']},
         'spartamelee': {'does': 'Your fighting game, to play here', 'found_by': ['game', 'fighter']}}
# sections that changed their address: an old bookmark to <base>/pads lands on Controllers (renamed in 4.33.0); the agents the
# 4.48.0 naming retired land where their work went (Heracles' workouts: Chiron; Hephaestus' workshop: Controllers, the section Daedalus names), the two
# with no work on Today. A redirect only to a place that exists (an agent, a page or a plugin), and never over a plugin's id.
MOVED = {'pads': 'controllers', 'heracles': 'chiron', 'hephaestus': 'controllers', 'chronos': 'home', 'poseidon': 'home'}

# ---------- LeafyPlugins (docs/leafy-plugin.md) ----------
# A plugin is a folder ~/.config/argus-ui/plugins/<id>/ with a plugin.json manifest. "static" plugins
# (a browser game, a tool) are plain files shown in a sandboxed frame on their own section <base>/<id>.
# "server" plugins are trusted code the owner installed: a Python side (plugin.py, loaded once at startup,
# answering api/<id>/...) and a page script that runs inside LeafyGrove's own page (Mentor is one, bundled).
# Yours live outside the install, so upgrades keep them, like the sounds. Bundled plugins ship with LeafyGrove (the repo's
# plugins/ folder, installed to ~/.local/share/argus-ui/bundled/) and are replaced by each install; yours win on the same id.
PLUGINS = os.path.expanduser(os.environ.get('ARGUS_PLUGINS', '~/.config/argus-ui/plugins'))
# Links to other pages on the same machine (a studio, a dashboard), shown in the section bar and on Home: a list of
# {"name", "what", "href"} in ~/.config/argus-ui/links.json; href must be a same-host path ("/studio/") or https://.
LINKS = os.path.expanduser(os.environ.get('ARGUS_LINKS', '~/.config/argus-ui/links.json'))
BUNDLED = os.path.expanduser(os.environ.get('ARGUS_BUNDLED', '~/.local/share/argus-ui/bundled'))
PLUGIN_ID = re.compile(r'^[a-z][a-z0-9-]{0,31}$')
RESERVED = {'api', 'static', 'plugins', 'play', 'all', 'argus', 'sw.js', 'manifest.webmanifest',   # 'play' means Olympus in the page
            'state', 'sky', 'health', 'log', 'freeze', 'thaw', 'bolt', 'run', 'whoami', 'push', 'events', 'watch', 'known', 'mode', 'today', 'devices'}   # built-in api/<name> routes
mimetypes.add_type('text/javascript', '.js'); mimetypes.add_type('text/javascript', '.mjs')
mimetypes.add_type('model/gltf-binary', '.glb'); mimetypes.add_type('application/json', '.json')
mimetypes.add_type('application/wasm', '.wasm'); mimetypes.add_type('font/woff2', '.woff2')
SERVER_PLUGINS = {}      # id -> the loaded plugin.py module (load_server_plugins, at startup)
PLUGIN_LOCKS = {}        # id -> lock: one POST at a time per plugin, like the powers' LOCK
STATUS_LOCKS = {}        # id -> lock: one status call at a time per plugin (alone())
STATUS_WAIT = 6          # seconds a status waits for the one before it: longer than a slow plugin takes (Mail 5), shorter than the page waits (12)
PLUGIN_DIR = {}          # id -> the folder its plugin.py was loaded from (bundled or yours)
PLUGIN_BODY = {}         # id -> its POST size limit ("max_body" in plugin.json, 4.23.0)

# ---------- People and roles (docs/people.md) ----------
# ~/.config/argus-ui/people.json (ARGUS_PEOPLE) says which Tailscale login is which person and their role: owner (everything)
# or learner (Today and the study pages). No file: everyone is the owner, as before. Read again whenever it changes.
PEOPLE = identity.People(os.path.expanduser(os.environ.get('ARGUS_PEOPLE') or '~/.config/argus-ui/people.json'),
                         last_good=os.path.expanduser(os.environ.get('ARGUS_PEOPLE_LAST_GOOD') or '~/.local/state/argus-ui/people.last-good.json'),
                         must_exist=bool(os.environ.get('ARGUS_PEOPLE')))   # a path set on purpose that is missing: broken, not "no file"
SERVE_UID = identity.serve_uid()          # the user Tailscale Serve's connections come from (ARGUS_SERVE_UID, default 0; never our own)

def safe_file(d, name):
    # a file named in a manifest: relative, inside the folder, and there
    name = str(name or '')
    return name if name and '..' not in name and not name.startswith('/') and os.path.isfile(os.path.join(d, name)) else ''

def safe_dir(d, name):
    # a folder named in a manifest (a server plugin's "open_folder"): plain segments, inside the folder (links resolved),
    # there, and not the plugin's folder itself; '' otherwise
    name = str(name or '').strip('/')
    parts = name.split('/')
    if not name or '\\' in name or '\0' in name or ':' in name or any(x in ('', '.', '..') for x in parts): return ''
    root = os.path.realpath(d); f = os.path.realpath(os.path.join(root, *parts))
    return name if f != root and inside(root, f) and os.path.isdir(f) else ''

def plugin_dirs():
    """id -> folder of every plugin folder: the bundled ones, then yours (yours win on the same id)."""
    found = {}
    for root in (BUNDLED, PLUGINS):
        try: names = os.listdir(root)
        except OSError: continue
        for n in names:
            if os.path.isdir(os.path.join(root, n)): found[n] = os.path.join(root, n)
    return found

def said(x):
    """A value from a plugin folder as it goes into the log: quoted, on one line, at most 60 characters."""
    r = repr(x)
    return r if len(r) <= 60 else r[:57] + '...'

def manifest(pid, d):
    """The checked manifest of one plugin folder, or None when it isn't a valid plugin (check_manifest says why).
    A server plugin with "agent": true takes over the section of the theme's agent with the same id (Mentor)."""
    return check_manifest(pid, d)[0]

def check_manifest(pid, d):
    """(manifest, '') for a valid plugin folder, else (None, why): why in plain words for the log (note_skip). why is ''
    for a folder that is not meant as a plugin: one without plugin.json, a hidden one (.git), or one that was set aside
    (<id>.set-aside-<date>, as Ariad-Node's install does with the one before)."""
    if pid.startswith('.') or '.set-aside-' in pid or not os.path.isfile(os.path.join(d, 'plugin.json')): return None, ''
    if not PLUGIN_ID.fullmatch(pid):                                   # fullmatch: "$" alone lets a final newline through
        return None, 'its folder name is not a plugin id (a lowercase letter, then up to 31 of a-z, 0-9 and -)'
    if pid in RESERVED or pid in PAGES: return None, "its id is the name of one of LeafyGrove's own pages or addresses"
    try:
        with open(os.path.join(d, 'plugin.json'), encoding='utf-8') as f: m = json.load(f)
    except OSError as e: return None, f'plugin.json could not be read ({e.strerror or type(e).__name__})'
    except ValueError as e: return None, f'plugin.json is not valid JSON ({str(e)[:80]})'
    except Exception as e: return None, f'plugin.json could not be read ({type(e).__name__})'   # nested too deep: RecursionError
    if not isinstance(m, dict): return None, 'plugin.json is not a JSON object'
    if m.get('id') != pid: return None, f'plugin.json says "id": {said(m.get("id"))}, not its folder name'
    agent = next((x for x in PERSONAS if x[0] == pid), None)
    if agent and not (m.get('agent') is True and m.get('kind') == 'server'):   # an agent's name only by claiming it
        return None, 'its id is an agent\'s name, and only a server plugin with "agent": true may take that section'
    if m.get('agent') is True and not agent: return None, f'it says "agent": true, but the theme has no agent called {pid}'
    p = dict(id=pid, kind=m.get('kind', 'static'), name=str(m.get('name') or (agent and agent[1]) or pid)[:40],
             subtitle=str(m.get('subtitle') or (agent and agent[2].split('·')[0].strip()) or '')[:40],
             icon=safe_file(d, m.get('icon')), version=str(m.get('version') or '')[:20], agent=bool(agent), dir=d,
             bundled=os.path.dirname(d) == BUNDLED, order=m.get('order', 100) if isinstance(m.get('order'), int) else 100)
    # which of its api/<id>/<path> a learner may call ("roles", docs/people.md); undeclared = the owner's. Only a server
    # plugin can open anything: a static plugin stays the owner's, files and all.
    p['roles'] = identity.plugin_roles(m.get('roles') if p['kind'] == 'server' else None)
    p['learner'] = bool(p['roles']['get'] or p['roles']['post'])
    if p['kind'] == 'static':
        p['entry'] = safe_file(d, m.get('entry') or 'index.html')
        return (p, '') if p['entry'] else (None, f'its page {said(str(m.get("entry") or "index.html"))} is missing or outside its folder')
    if p['kind'] == 'server':
        p['server'], p['page'] = safe_file(d, m.get('server') or 'plugin.py'), safe_file(d, m.get('page') or 'page.js')
        p['style'] = safe_file(d, m.get('style'))
        # 4.47.0: one folder whose files go out on LeafyGrove's origin without the sandbox (OPEN_FOLDER_HEADERS), for a trusted
        # page that needs storage, a service worker and its own API (Ariad-Node's workspace); '' = none, the default
        p['open_folder'] = safe_dir(d, m.get('open_folder'))
        p['open_folder_strict'] = m.get('open_folder_policy') == 'strict'     # 4.69.0: STRICT_FOLDER_HEADERS; any other value = the 4.47 policy
        # a larger POST limit for its own api/<id>/... (a page that saves records or uploads images), never below the
        # default and never above PLUGIN_MAX_BODY; every other check on a POST stays the same
        mb = m.get('max_body')
        p['max_body'] = min(max(mb, MAX_BODY), PLUGIN_MAX_BODY) if isinstance(mb, int) and not isinstance(mb, bool) else MAX_BODY
        if not p['server']: return None, f'its Python file {said(str(m.get("server") or "plugin.py"))} is missing or outside its folder'
        if not p['server'].endswith('.py'): return None, f'its Python file {said(p["server"])} is not a .py file'
        if not p['page']: return None, f'its page script {said(str(m.get("page") or "page.js"))} is missing or outside its folder'
        return p, ''
    return None, f'"kind": {said(p["kind"])} is not static or server'   # an unknown kind is skipped

SKIPPED = {}             # plugin folder -> the reason last logged for it (note_skip): once per reason, not once per request
SKIP_LOCK = threading.Lock()
SERVER_FAILED = set()    # ids whose plugin.py failed to load at startup (logged there, with the traceback)

def note_skip(pid, d, why):
    """One line in the log for a plugin folder that is left out, saying why: when it is first seen and again only when the
    reason changes, since plugins() runs on every request. why '' = nothing to say (fine, or not meant as a plugin), and
    the folder is forgotten, so a later break is logged again. A plugin missing from the page without a word was the hard
    part of 2026-11-18 (Chiron 0.2.0 installed without its page.js). The line is written whole, inside the lock, so two
    folders logged at the same moment never mix."""
    with SKIP_LOCK:
        if SKIPPED.get(d, '') == why: return
        if not why: SKIPPED.pop(d, None); return
        SKIPPED[d] = why
        sys.stderr.write(f'argus-ui: skipped plugin {pid if PLUGIN_ID.fullmatch(pid) else said(pid)}: {why}\n'); sys.stderr.flush()

def plugins():
    """Valid plugins, read fresh each call (a static plugin's deploy shows up without a restart). Bad ones are skipped,
    with a line in the log (note_skip). A server plugin is listed only once its plugin.py has loaded, so its page never
    meets a missing API."""
    found, dirs = [], plugin_dirs()
    for i, d in dirs.items():
        p, why = check_manifest(i, d)
        if p and p['kind'] == 'server' and i not in SERVER_PLUGINS:
            p, why = None, '' if i in SERVER_FAILED else 'it is a server plugin that was not loaded at start; restart LeafyGrove to load it'
        note_skip(i, d, why)
        if p: found.append(p)
    with SKIP_LOCK:                  # a folder that went away is forgotten, so putting it back still broken says so again
        for gone in set(SKIPPED) - set(dirs.values()): SKIPPED.pop(gone, None)
    return sorted(found, key=lambda p: (p['order'], p['name']))

def plugin_ctx(pid, d):
    # what a server plugin gets at init(ctx); each call gets a copy with .headers added (ask_plugin)
    try:
        with open(os.path.join(STATIC, 'VERSION')) as f: v = f.read().strip()
    except OSError: v = 'dev'
    return types.SimpleNamespace(id=pid, data_dir=os.path.join(SHARE, 'plugins', pid), config_dir=d, theme_dir=STATIC,
                                 base_url=os.environ.get('ARGUS_BASE_URL', '/argus/'), version=v, headers={}, jobs=plugin_jobs)

def plugin_jobs(prefix=''):
    """ctx.jobs(prefix): the tasks Watch shows (state, last, next, frozen ...) whose unit starts with prefix, so a server
    plugin reads what LeafyGrove already collects instead of running systemctl itself (Memory reads mnemosyne-*)."""
    fz, seen = frozen(), tasks(reading.page_limit())
    return collapse([info(u, fz, seen) for u in seen if u.startswith(str(prefix))])

@contextlib.contextmanager
def alone(pid):
    """A plugin's status, one call at a time. Every open page asks for it every 15 s and gives up on a slow one, but the call
    itself goes on: a plugin that hangs (a read on a drive that is gone) would keep one more thread and connection each time,
    until none is left for anyone (MAX_CONNECTIONS)."""
    if not STATUS_LOCKS[pid].acquire(timeout=STATUS_WAIT): raise TimeoutError(f'its last status call has not ended after {STATUS_WAIT} s more')
    try: yield
    finally: STATUS_LOCKS[pid].release()

def plugin_has(pid, verb): return callable(getattr(SERVER_PLUGINS[pid], verb, None))

def ask_plugin(pid, verb, path, arg, who, headers=None):
    """api/<id>/<path> -> what the plugin's get(path, query, ctx[, who]) or post(path, body, ctx[, who]) answers (plugin_has()
    says whether it has that function). who goes on every call to a function that takes it, never None."""
    fn = getattr(SERVER_PLUGINS[pid], verb)
    ctx = plugin_ctx(pid, PLUGIN_DIR[pid]); ctx.headers = headers or {}
    way = H.takes_who(fn)
    args, kw = (path, arg, ctx) + ((dict(who),) if way == 'pos' else ()), ({'who': dict(who)} if way == 'kw' else {})
    with PLUGIN_LOCKS[pid] if verb == 'post' else alone(pid) if path == 'status' else contextlib.nullcontext(): return fn(*args, **kw)

def plugin_answer(res):
    """(status, object) as a plugin answered it -> (status, object, its JSON); anything else raises."""
    code, obj = res
    if not isinstance(code, int) or not 100 <= code <= 599: raise ValueError(f'status {code!r} is not an HTTP status')
    return code, obj, json.dumps(obj)

def plugin_failed(pid, verb, path):
    print(f'argus-ui: server plugin {pid} failed on {verb.upper()} {path}\n{traceback.format_exc()}', file=sys.stderr, flush=True)

def section_status(pid, who, query=None, headers=None):
    """A section's status (docs/home.md "status v2"), checked: its line (or null), needs, a verb-first action. Never an error."""
    r, broke = None, False
    try:
        if plugin_has(pid, 'get'): r = plugin_answer(ask_plugin(pid, 'get', 'status', query or {}, who, headers))
    except Exception: plugin_failed(pid, 'get', 'status'); broke = True
    d = r[1] if r and 200 <= r[0] < 300 else None
    # it raised, hangs, answered 500, nothing or something else than a status, needs him but not what for, or says so itself:
    # "failed", so the page keeps what it last said instead of taking it for a section with nothing to say (4.79.0)
    failed = broke or bool(r) and (r[0] >= 500 or r[0] < 300 and (not d or not isinstance(d, dict) or d.get('needs') is True and not d.get('line') or d.get('failed') is True))
    if failed or not d: d = {}
    line, act, n = d.get('line'), d.get('action'), d.get('count')
    out = {'line': clip(line, 160) if line else None, 'needs': bool(line) and d.get('needs') is True, 'action': clip(act, 32) if line and act else ''}   # cut at a word (4.45.0)
    if line and isinstance(n, int) and not isinstance(n, bool) and n >= 0: out['count'] = min(n, 9999)   # how many wait (the bar shows "2")
    if failed: out['failed'] = True
    if line and d.get('news') is False: out['news'] = False      # its line is nothing new (docs/leafy-plugin.md)
    if who['role'] == 'owner' and quiet.is_quiet(pid):   # a quiet section keeps its line, never needs him (quiet.py)
        out.update(needs=False, action=''); out.pop('count', None)
    return out

STATUS_LIMIT = 12        # seconds a section gets to answer, as on the page (core.js askServer)

def statuses():
    """{section: its status}, every section asked at once as the owner's page asks them. A quiet one is left out: it never
    needs him. One that has not answered in time counts as failed, and its thread ends with its call."""
    found, asked = {}, [p['id'] for p in plugins() if p['kind'] == 'server' and not quiet.is_quiet(p['id'])]
    def ask(pid): found[pid] = section_status(pid, identity.YOU)
    threads = [threading.Thread(target=ask, args=(pid,), daemon=True) for pid in asked]
    for t in threads: t.start()
    end = time.monotonic() + STATUS_LIMIT
    for t in threads: t.join(max(0, end - time.monotonic()))
    return {pid: found.get(pid, {'failed': True}) for pid in asked}

def needs_now():
    """(what needs the owner now, how many parts did not answer), for the daily summary, which runs without a page open. The
    parts are the sections, and Argus himself while there is something he has no answer about (state()'s `unseen`)."""
    st = state(); said = statuses()       # in this order: the state waits for a slow systemctl, and the sections then have what it read
    return needs.collect(st, said), sum(1 for s in said.values() if s.get('failed')) + bool(st['unseen'])

def left_out():
    """An alert (as alerts() gives them) for each plugin folder that plugins() leaves out, with note_skip's reason: its section is
    gone, so nothing else would say so. A quiet section never needs him."""
    with SKIP_LOCK: skipped = [(os.path.basename(d), why) for d, why in SKIPPED.items()]
    return [dict(file='folder-' + pid, job='argus-plugins', level='alert', since='', link='', message=f'"{pid[:40]}" is not in LeafyGrove now: {why}.')
            for pid, why in skipped if not quiet.is_quiet(pid)]

def load_server_plugins():
    """Import each server plugin's plugin.py by path and call its init(ctx) once. One that fails is logged and
    skipped; the rest of LeafyGrove starts. A newly installed server plugin needs a restart (static ones don't)."""
    for pid, d in sorted(plugin_dirs().items()):
        p, why = check_manifest(pid, d)
        note_skip(pid, d, why)                                         # a folder left out says why, once (plugins() keeps it so)
        if not p or p['kind'] != 'server': continue
        try:
            spec = importlib.util.spec_from_file_location('leafy_plugin_' + pid.replace('-', '_'), os.path.join(d, p['server']))
            mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
            ctx = plugin_ctx(pid, d); os.makedirs(ctx.data_dir, exist_ok=True)
            if hasattr(mod, 'init'): mod.init(ctx)
        except Exception:
            print(f'argus-ui: skipped server plugin {pid}: it failed to load\n{traceback.format_exc()}', file=sys.stderr, flush=True)
            SERVER_FAILED.add(pid); continue
        SERVER_PLUGINS[pid] = mod; PLUGIN_LOCKS[pid] = threading.Lock(); STATUS_LOCKS[pid] = threading.Lock(); PLUGIN_DIR[pid] = d; PLUGIN_BODY[pid] = p['max_body']
        print(f'argus-ui: loaded server plugin {pid} {p["version"]}'.rstrip() + (' (bundled)' if p['bundled'] else ''), file=sys.stderr, flush=True)

def no_tasks(e):
    """The alert (as alerts() gives them) for a systemctl that failed: an empty list of tasks must never pass for a calm server."""
    print(f'argus-ui: the tasks could not be read: {e}', file=sys.stderr, flush=True)
    return dict(file='tasks', job='argus-tasks', level='alert', since='', link='', message='Argus could not read the tasks on this server.')

def not_started():
    """An alert (as alerts() gives them) for each server plugin that failed to load at start: its section is gone, so nothing else
    would say so. A quiet section never needs him, and a folder taken away since is not missed."""
    dirs = plugin_dirs()
    ps = [manifest(i, dirs[i]) for i in sorted(SERVER_FAILED & set(dirs)) if not quiet.is_quiet(i)]
    return [dict(file='section-' + p['id'], job='argus-' + p['id'], level='alert', since=STARTED.astimezone().isoformat(timespec='seconds'), link='',
                 message=f"{p['name']} did not start, so it is not in LeafyGrove now. LeafyGrove's log says why.") for p in ps if p and p['kind'] == 'server']

# Headers on every plugin file: a sandboxed, opaque origin (even when opened in its own tab) that can't
# read Argus's state or post to its powers, plus CORS so its own module scripts and fetches still load.
PLUGIN_HEADERS = {'Content-Security-Policy': "sandbox allow-scripts allow-pointer-lock allow-popups; frame-ancestors 'self'",
                  'Access-Control-Allow-Origin': '*', 'X-Content-Type-Options': 'nosniff',
                  'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'cross-origin'}
# Caching plugin files (4.27.0): every file carries Last-Modified and an ETag, and a conditional GET answers 304, so a
# reload re-checks a file instead of downloading it again. A content-hashed name (models/ares.1a2b3c4d.glb) never
# changes, so it is kept a year; every unhashed text file (page, script, stylesheet, JSON, source map) may point to
# those names or change with a deploy, so it is checked every time; the rest (unhashed binaries) for an hour.
HASHED = re.compile(r'\.[0-9a-f]{8}\.[A-Za-z0-9]+$')
FRESH = re.compile(r'\.(html|js|mjs|css|json|map)$')

def plugin_cache(rel):
    """Cache-Control for a plugin file, by its path inside the plugin folder (forward slashes)."""
    if HASHED.search(rel): return 'public, max-age=31536000, immutable'
    if FRESH.search(rel): return 'no-cache'
    return 'max-age=3600'

def not_modified(headers, etag, mtime):
    """True when the browser's copy is current: If-None-Match names this ETag (or *), or, only when there is no
    If-None-Match, If-Modified-Since is at or after the file's time (HTTP dates have whole seconds)."""
    inm = headers.get('If-None-Match')
    if inm is not None:
        tags = [t.strip() for t in inm.split(',')]
        return '*' in tags or etag in (t[2:] if t.startswith('W/') else t for t in tags)
    ims = headers.get('If-Modified-Since')
    if not ims: return False
    try: d = parsedate_to_datetime(ims)
    except (TypeError, ValueError, IndexError): return False
    if d.tzinfo is None: d = d.replace(tzinfo=timezone.utc)
    return int(mtime) <= d.timestamp()

# ---------- A static plugin on its own address (4.42.0, docs/leafy-plugin.md "Its own address") ----------
# The sandbox gives a plugin an opaque origin: no cache it can keep, no storage, no nested frames, no downloads. A game
# that needs those gets its own address instead: a second listener on this machine only, published on its own HTTPS port
# by tailscale serve. A different port is a different origin, so the browser keeps it out of Argus's answers and its POSTs
# fail do_POST's checks, without a sandbox. Cookies are the exception (per host name, not port): it can set some that the
# browser sends here too, and Argus reads none and skips them whatever their size (NoCookies). The host file (never in git)
# says which plugins and which ports:
#   {"<id>": {"port": <local port>, "public": <https port>, "links": [{"name": "Frame data", "path": "frames/"}]}}
# No file: nothing changes. It is read once, at startup (a change needs a restart).
OWN_ORIGIN = os.path.expanduser(os.environ.get('ARGUS_OWN_ORIGIN') or '~/.config/argus-ui/own-origin.json')
OWN = {}                 # id -> its checked entry, for each own listener that started (start_own_origins)
OWN_LINK = re.compile(r'^[A-Za-z0-9._~-][A-Za-z0-9._~/-]{0,199}$')     # a relative path inside the plugin, nothing else
# A game on its own origin: its own files, inline scripts and styles (an import map), blob and data URLs for loaded models
# and exports, WebAssembly, frames of its own pages. Framed by nobody else. No sandbox, so storage and the cache work.
OWN_HEADERS = {'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; "
                                          "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' data: blob:; "
                                          "font-src 'self' data:; connect-src 'self' data: blob:; worker-src 'self' blob:; "
                                          "frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'",
               'X-Frame-Options': 'SAMEORIGIN', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin',
               'Cross-Origin-Resource-Policy': 'same-origin', 'Cross-Origin-Opener-Policy': 'same-origin'}
# A server plugin's "open_folder" (4.47.0): the same policy, on LeafyGrove's own origin. Server plugins are trusted code whose page
# script already runs in LeafyGrove's page; this lets one folder of theirs be a page of its own (a frame or a tab) with storage,
# a service worker scoped to that folder and same-origin calls to its api/<id>/. Every other plugin file keeps the sandbox.
OPEN_FOLDER_HEADERS = dict(OWN_HEADERS)
# "open_folder_policy": "strict" (4.69.0): the same, but scripts run only from the folder's own files: no inline script, no
# blob: or data: script. For a page that shows content it did not write (an e-book's chapters, in blob: frames that inherit
# this policy), so a script inside that content never runs (foliate-js README, "Security").
STRICT_FOLDER_HEADERS = {**OWN_HEADERS, 'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' blob:; "
    "img-src 'self' data: blob:; font-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob: data:; "
    "worker-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"}

def load_own_origin(path=None, left_out=None):
    """The checked own-origin.json: {id: {port, public, links}}. A missing file is {}; a broken file or entry is logged
    and left out, so a mistake there never stops LeafyGrove. left_out, a list, gets one line for the whole file or for each
    plugin that was left out (not for a skipped link), so start_own_origins knows whether this start proves anything."""
    def say(m, lost=True):
        print(f'argus-ui: own-origin.json: {m}', file=sys.stderr, flush=True)
        if lost and left_out is not None: left_out.append(m)
    try:
        with open(path or OWN_ORIGIN, encoding='utf-8') as f: raw = json.load(f)
    except FileNotFoundError: return {}
    except (OSError, ValueError, RecursionError):     # RecursionError: nested thousands deep
        say('cannot be read as JSON, so no plugin gets its own address'); return {}
    if not isinstance(raw, dict): say('must be an object of plugin ids, so no plugin gets its own address'); return {}
    num = lambda v, lo: isinstance(v, int) and not isinstance(v, bool) and lo <= v <= 65535
    found, used, published = {}, {PORT}, {80, 443}
    for pid, c in raw.items():
        if not (isinstance(pid, str) and PLUGIN_ID.fullmatch(pid) and pid not in RESERVED and pid not in PAGES and isinstance(c, dict)):
            say(f'skipped {str(pid)[:40]!r}: not a plugin id with settings'); continue
        port, public = c.get('port'), c.get('public')
        if not num(port, 1024) or port in used:
            say(f'skipped {pid}: "port" must be a local port from 1024 to 65535 that nothing else here uses'); continue
        if not num(public, 1) or public in published:
            say(f'skipped {pid}: "public" must be its own HTTPS port on tailscale serve, never 443 (Argus\'s address) or another plugin\'s'); continue
        links = []
        for ln in (c.get('links') if isinstance(c.get('links'), list) else []):
            name, rel = (ln.get('name'), ln.get('path')) if isinstance(ln, dict) else (None, None)
            if isinstance(name, str) and 0 < len(name.strip()) <= 40 and isinstance(rel, str) and OWN_LINK.fullmatch(rel) and '..' not in rel.split('/'):
                links.append({'name': name.strip(), 'path': rel})
            else: say(f'{pid}: skipped a link (it needs a "name" and a "path" inside the plugin, like "frames/")', lost=False)
        found[pid] = {'port': port, 'public': public, 'links': links[:4]}; used.add(port); published.add(public)
    return found

GODS = re.compile(r'^(%s)-' % '|'.join(PKEYS + list(RENAMED)))

def owner_of(job):
    """(agent key, the job's own prefix): apollo-studio -> ('calliope', 'apollo') while the old prefix is renamed in display only."""
    prefix = job.split('-')[0]
    return RENAMED.get(prefix, prefix), prefix

# ---------- Alert files (docs/alerts.md) ----------
# Any agent can make Argus glare without a failed unit: a JSON file in ~/.local/state/argus-ui/alerts/
# {"job", "level": "warn"|"alert", "message", "since", "link"}. Read on every refresh; the file going away calms him.
ALERTS = os.path.expanduser(os.environ.get('ARGUS_ALERTS') or THEME.get('alerts') or '~/.local/state/argus-ui/alerts')
ALERT_JOB = re.compile(r'^[a-z][a-z0-9-]{0,80}$')
_told = set()                    # (file, mtime) of malformed files already logged: one line each, not one per refresh

def alerts(sections):
    """The alerts up now, oldest first. A malformed file is skipped with one log line; a link to a section that
    isn't installed is dropped (the alert still shows)."""
    try: names = sorted(n for n in os.listdir(ALERTS) if n.endswith('.json'))
    except OSError: return []
    found = []
    for n in names:
        f = os.path.join(ALERTS, n)
        try:
            with open(f, encoding='utf-8') as fh: a = json.load(fh)
            if not isinstance(a, dict): raise ValueError('not a JSON object')
            job, level, msg = a.get('job'), a.get('level'), a.get('message')
            if not isinstance(job, str) or not ALERT_JOB.match(job) or not GODS.match(job): raise ValueError(f'job {job!r} is not an agent task name')
            if level not in ('warn', 'alert'): raise ValueError(f'level {level!r} is not warn or alert')
            if not isinstance(msg, str) or not msg.strip(): raise ValueError('no message')
        except Exception as e:
            try: key = (n, os.path.getmtime(f))
            except OSError: continue                     # gone between listdir and open: nothing to say
            if key not in _told:
                _told.add(key); print(f'argus-ui: ignored alert file {n}: {e}', file=sys.stderr, flush=True)
            continue
        link = a.get('link') if isinstance(a.get('link'), str) and a.get('link') in sections else ''
        found.append(dict(file=n, job=job, level=level, message=msg.strip()[:300], since=str(a.get('since') or '')[:40], link=link))
    return sorted(found, key=lambda a: (a['since'], a['file']))

def run(*a, check=False):
    return subprocess.run(a, capture_output=True, text=True, timeout=20, check=check).stdout

def run_ok(*a):
    r = subprocess.run(a, capture_output=True, text=True, timeout=20)
    return r.returncode == 0, (r.stderr or r.stdout).strip()

def sc(*a, check=False):
    # check: an error ends in an exception; without it the answer is only the words (`is-active` ends with 3 for "inactive")
    return run(SYSTEMCTL, '--user', *a, check=check)

def sc_ok(*a):
    return run_ok(SYSTEMCTL, '--user', *a)

STARTED = datetime.now()
def health():
    # for a deploy tool (Zeus) and Janus's door probe: is this version up and answering? Nothing personal in it.
    try:
        with open(os.path.join(STATIC, 'VERSION')) as f: v = f.read().strip()
    except OSError: v = 'dev'
    return {'ok': True, 'version': v, 'uptime_s': int((datetime.now() - STARTED).total_seconds())}

def units():
    out = sc('list-unit-files', '--type=service', '--no-legend', check=True)       # an error is not "no tasks"
    us = set()
    for l in out.splitlines():
        if not l.strip(): continue
        n = l.split()[0]
        if n.endswith('.service'): n = n[:-8]
        if GODS.match(n) and not n.endswith('@'): us.add(n)
    return sorted(us)

def props(unit, *p):
    return dict(l.split('=', 1) for l in sc('show', unit, '-p', ','.join(p)).splitlines() if '=' in l)

def hb(n):
    try: n = int(n)
    except Exception: return '-'
    if n < 0 or n >= 2**63: return '-'
    for u in 'BKMGT':
        if n < 1024: return f'{n:.0f}{u}'
        n /= 1024
    return '-'

def stamp(ts):
    # systemd's "Sun 2026-10-18 09:20:44 MDT" as a datetime; None for '' and anything else
    try: return datetime.strptime(' '.join(ts.split()[1:3]), '%Y-%m-%d %H:%M:%S')
    except (AttributeError, ValueError): return None

SPAN = {'us': 1e-6, 'ms': 1e-3, 's': 1, 'min': 60, 'h': 3600, 'd': 86400, 'w': 604800, 'month': 2629800, 'y': 31557600}     # as systemd writes a length of time

def next_run(t):
    """When a timer (its props) starts its task next, or None. One that counts from the last run (OnUnitActiveSec=) has no clock
    time: systemd says how long after the computer's start, on the clock time.monotonic() reads on Linux."""
    span = re.findall(r'([\d.]+)(us|ms|s|min|h|d|w|month|y)\b', t.get('NextElapseUSecMonotonic', ''))      # '' for "infinity" and "0": never
    due = [stamp(t.get('NextElapseUSecRealtime', '')),
           datetime.now() + timedelta(seconds=sum(float(n) * SPAN[u] for n, u in span) - time.monotonic()) if span else None]
    return min(filter(None, due), default=None)

def when(d):
    # compact: "9:20 AM" today, "Sat 8:52 PM" within a week, "Oct 25" further out; '' for None
    if not d: return ''
    now = datetime.now(); t = d.strftime('%I:%M %p').lstrip('0')
    if d.date() == now.date(): return t
    if abs((d - now).days) < 6: return d.strftime('%a ') + t
    return d.strftime('%b %d').replace(' 0', ' ')

LOCK = threading.Lock()          # one freeze/thaw/bolt at a time, so two clicks can't overwrite each other's record

class FrozenUnreadable(Exception):
    """frozen.json is there but can't be used: freeze, thaw and the bolt change nothing until it is fixed or moved aside."""

_frozen_told = set()
def frozen(strict=False):
    """Medusa's record, {task: what to restore on thaw}. No file is nothing frozen. A file that can't be read or isn't
    that shape shows as nothing frozen (one log line per version of the file); with strict (freeze, thaw, the bolt) it
    raises FrozenUnreadable instead, so a freeze never writes over records it could not read and a paused task's
    way back is never lost."""
    try:
        with open(FROZEN, encoding='utf-8') as f: d = json.load(f)
        if not isinstance(d, dict) or not all(isinstance(k, str) and isinstance(v, dict) for k, v in d.items()):
            raise ValueError('not a JSON object of task records')
        return d
    except FileNotFoundError: return {}
    except (OSError, ValueError, RecursionError) as e:
        try: key = os.path.getmtime(FROZEN)
        except OSError: key = None
        if key not in _frozen_told:
            _frozen_told.add(key); print(f'argus-ui: cannot use {FROZEN} ({e}); nothing shows as frozen, and freeze, thaw '
                                         'and run are refused until it is fixed or moved aside', file=sys.stderr, flush=True)
        if strict: raise FrozenUnreadable("Medusa's record of paused tasks (frozen.json) can't be read, so nothing was "
                                          'changed. Fix it or move it aside, then try again.') from e
        return {}

def save_frozen(d):
    os.makedirs(REG, exist_ok=True)
    tmp = FROZEN + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f: json.dump(d, f, indent=2)
    os.replace(tmp, FROZEN)        # atomic: a crash mid-write can't leave a half-written file

def registry(u):
    """A task's registry entry and the name it was found under: <task>.json, else the longest prefix before a '-'
    (zeus-deploy-20261021-090012-argus-ui-3fa9c1b -> zeus-deploy.json), stopping above the god's own prefix.
    That way a unit with a new name every run (Zeus's deploys) still gets its card's notes."""
    parts = u.split('-')
    for i in range(len(parts), 1, -1):
        name = '-'.join(parts[:i])
        try:
            with open(f'{REG}/{name}.json', encoding='utf-8') as f: e = json.load(f)
        except Exception: continue
        if isinstance(e, dict): return e, name
    return {}, u

def started(ts):
    # "Sun 2026-10-18 09:20:44 MDT" -> "2026-10-18 09:20:44", sortable; '' when it never ran
    return ' '.join(ts.split()[1:3]) if ts else ''

def has_timer(u):
    return props(u + '.timer', 'LoadState').get('LoadState') == 'loaded'

TASK_PROPS = ('Id', 'LoadState', 'Result', 'ActiveState', 'SubState', 'ExecMainExitTimestamp', 'ExecMainStartTimestamp', 'ExecMainStatus', 'MemoryPeak',
              'IOWriteBytes', 'Description', 'Type', 'UnitFileState', 'NextElapseUSecRealtime', 'NextElapseUSecMonotonic')

def read_tasks():
    """{task: (its service's properties, its timer's)} as systemd has them now: the list of tasks, then one call for all of them."""
    us = units(); names = [f'{u}.{kind}' for u in us for kind in ('service', 'timer')]
    shown = modes.parse_show(sc('show', *names, '-p', ','.join(TASK_PROPS), check=True), names) if us else {}
    return {u: (shown.get(u + '.service', {}), shown.get(u + '.timer', {})) for u in us}

TASKS_CACHE = float(os.environ.get('ARGUS_TASKS_CACHE') or 5)     # seconds: as long as a page takes to open and its sections to answer

TASKS_SEEN = reading.Reading(TASKS_CACHE)

def forget_tasks(): TASKS_SEEN.forget()       # whenever something here may have changed a task

def tasks(until=None): return TASKS_SEEN.get(read_tasks, until)

def info(u, fz, seen):
    p, t = seen[u]; timer = t.get('LoadState') == 'loaded'
    if u in fz: state = 'frozen'
    elif p.get('ActiveState') in ('active', 'activating', 'reloading'): state = 'running'
    elif p.get('ActiveState') == 'failed' or p.get('Result') not in ('success', '', None): state = 'failed'
    elif not p.get('ExecMainExitTimestamp') and not p.get('ExecMainStartTimestamp'): state = 'never'
    else: state = 'ok'
    reg, base = registry(u)
    base = base if reg.get('transient') is True and base != u else ''
    # a job that runs once and ends (a oneshot, one started with systemd-run) is busy while it is at it, not "always on"; a
    # oneshot that stays "active" after its work (RemainAfterExit) has ended
    once = p.get('SubState') != 'exited' and (base or p.get('Type') == 'oneshot' or p.get('UnitFileState') == 'transient')
    persona, prefix = owner_of(u)
    due = when(next_run(t)) if timer else ''
    if u in fz: nxt = 'paused by Medusa'
    elif timer: nxt = due or 'paused'
    else: nxt = 'always on' if state == 'running' and not once else 'manual'
    return dict(job=u, persona=persona, name=u[len(prefix) + 1:], state=state,
                last=when(stamp(p.get('ExecMainExitTimestamp') or p.get('ExecMainStartTimestamp'))) or '—',
                next=nxt, mem=hb(p.get('MemoryPeak')), wrote=hb(p.get('IOWriteBytes')),
                notes=reg.get('notes', '') or p.get('Description', ''), canfreeze=u not in NEVER_FREEZE, canrun=True,
                restarts=bolt_verb(timer, p.get('Type')) == 'restart',     # its button says Restart (always on) or Run: bolt()'s own choice
                frozen_at=fz.get(u, {}).get('at', ''), base=base, retry=due if state == 'failed' else '',     # when its timer tries it again
                started=started(p.get('ExecMainStartTimestamp', '')),
                result=p.get('Result', ''), status=p.get('ExecMainStatus', ''))     # how it failed: the known mark's fingerprint (quiet.py)

def collapse(jobs):
    """Transient units (registry "transient": true, e.g. zeus-deploy-<id>): one card per base name showing the latest run
    (a running one first), not one card per run. Its log is the latest run's; it can't be frozen or run again."""
    out, runs = [], {}
    for j in jobs: (runs.setdefault(j['base'], []) if j['base'] else out).append(j)
    for base, rs in runs.items():
        last = max(rs, key=lambda j: (j['state'] == 'running', j['started'], j['job']))
        out.append(dict(last, name=base[len(owner_of(base)[1]) + 1:], runs=len(rs), canfreeze=False, canrun=False))
    return sorted(out, key=lambda j: (j['persona'], j['name']))

def links():
    try:
        with open(LINKS, encoding='utf-8') as f: raw = json.load(f)
    except (OSError, ValueError):
        return []
    out = []
    for x in raw if isinstance(raw, list) else []:
        if not isinstance(x, dict): continue
        name, what, href = str(x.get('name') or '').strip()[:40], str(x.get('what') or '').strip()[:40], str(x.get('href') or '').strip()
        group = str(x.get('group') or '').strip()[:40]     # optional: Today's Open puts entries with the same group under one label (4.45.0)
        if name and (re.fullmatch(r'/[\w./~%+-]*', href) and not href.startswith('//') or re.fullmatch(r'https://[^\s"\'<>]+', href)):
            # "section": true (JSON true only) makes it a section: the computer's top bar, More's sections on a phone (4.54.0)
            out.append(dict(name=name, what=what, href=href, group=group, section=x.get('section') is True))
    return out[:8]

def clip(s, n):
    """s cut to at most n characters at a word, ending with "…" when it was cut ("Log a workout and more words…"), never
    in the middle of a word unless one word is longer than n."""
    s = ' '.join(str(s).split())
    if len(s) <= n: return s
    cut = s[:n - 1]
    if s[n - 1] != ' ' and ' ' in cut: cut = cut[:cut.rindex(' ')]
    return cut.rstrip(' ,;:·-–—') + '…'

# ---------- Today's line on what the server is doing, and its Open rows for the media players (docs/home.md, 4.44.0) ----------
# Both read the host's own files on every state(); the repository holds no name and no address.
MEDIA = os.path.expanduser(os.environ.get('ARGUS_MEDIA') or '~/.config/argus-ui/media.json')
MEDIA_APPS = (('jellyfin', 'Jellyfin', 'Films and shows'), ('audiobookshelf', 'Audiobookshelf', 'Audiobooks and podcasts'),
              ('mealie', 'Mealie', 'Recipes'))      # Mealie: a plain service, no agent's name (4.48.0)
REALM = os.path.expanduser(os.environ.get('LEAFY_REALM') or '~/.config/leafy/realm.json')     # the file Mentor fills {{SERVER}} from
GAMEGUARD = os.path.expanduser(os.environ.get('ARGUS_GAMEGUARD') or '~/.local/state/medusa-gameguard/frozen-by-me.json')

def read_json(path):
    try:
        with open(path, encoding='utf-8') as f: return json.load(f)
    except (OSError, ValueError): return None

TASKS = os.path.expanduser(os.environ.get('ARGUS_TASKS') or '~/.config/argus-ui/tasks.json')

def task_words():
    """The owner's own words for his tasks (docs/home.md "Plain names for tasks"): {task: {"title", "about"}} from tasks.json.
    A missing or broken file, and anything in it that is not text, is no words: the task keeps its own name."""
    raw = read_json(TASKS)
    return {job: {k: clip(v[k], n) for k, n in (('title', 40), ('about', 160)) if isinstance(v.get(k), str)}
            for job, v in (raw.items() if isinstance(raw, dict) else ()) if isinstance(v, dict)}

def media():
    """Today's Open rows for the players: media.json is {"jellyfin": "<address>", "audiobookshelf": "<address>", "mealie": ...}, each an
    http:// or https:// address (a player on the tailnet or the LAN is often plain http). Other keys, other kinds of address
    and a broken file are ignored; no file, no rows."""
    raw = read_json(MEDIA)
    raw = {str(k).lower(): v for k, v in raw.items()} if isinstance(raw, dict) else {}
    out = []
    for key, name, what in MEDIA_APPS:
        href = raw.get(key).strip() if isinstance(raw.get(key), str) else ''
        if len(href) <= 300 and re.fullmatch(r'https?://[^\s"\'<>\\`]+', href): out.append(dict(id=key, name=name, what=what, href=href))
    return out

def server_name():
    """The server's own name for Today's line: SERVER in ~/.config/leafy/realm.json (any case); 'The server' without one."""
    doc = read_json(REALM)
    v = next((v for k, v in doc.items() if str(k).upper() == 'SERVER'), '') if isinstance(doc, dict) else ''
    v = str(v).strip() if isinstance(v, (str, int, float)) and not isinstance(v, bool) else ''
    return v[:40] or 'The server'

def game_guard():
    """(a game runs, the tasks the guard paused, its record could be read: with none there it has nothing to say, which counts). Medusa's game guard writes frozen-by-me.json (what it paused) and its alert
    file while a game runs and clears both after (docs/memory.md); either one counts. Nothing else is taken as a game."""
    mine = read_json(GAMEGUARD); read = isinstance(mine, list)
    mine = [u for u in mine if isinstance(u, str) and u] if isinstance(mine, list) else []
    return bool(mine) or os.path.isfile(os.path.join(ALERTS, 'medusa-gameguard.json')), mine, read or not os.path.lexists(GAMEGUARD)

def plain_task(persona, name):
    # a task in the line's words: Ollama is the local AI; any other by its agent and its name as Watch shows it ("Hermes media")
    if name.split('-')[-1] == 'ollama': return 'Local AI'
    who = next((n for k, n, _ in PERSONAS if k == persona), persona.capitalize())
    return f'{who} {name}'.strip()

def doing(jobs, ws, seen, unread=False):
    """What the server is doing now, for its band on Today and the window behind it (home.js), only from what was looked at: the game
    guard's record, the runs in progress (a timer's run or a transient job's; an always-on service is not one) and the watch's
    restarts. `guard`: a game guard is here, its record can be read and its own task did not fail, so "no game" is known. `paused`: what
    the guard stopped and systemd says is stopped, its timer too (one between two runs is not paused); `unsure`: what it has on its list and nobody could confirm. `unread`: the tasks could not be read."""
    game, listed, read = game_guard()
    titles, paused, unsure = {j.get('job'): j.get('title') for j in jobs}, [], []
    for u in dict.fromkeys(listed):
        p, t = seen.get(u, ({}, {}))
        stopped = p.get('ActiveState') == 'inactive' and t.get('ActiveState') != 'active'
        (paused if stopped else unsure).append(titles.get(u) or plain_task(owner_of(u)[0], u.partition('-')[2]))
    return dict(unread=bool(unread), game=game, guard=read and os.path.isdir(os.path.dirname(GAMEGUARD)) and not any(j['state'] == 'failed' and 'gameguard' in j['name'] for j in jobs), paused=paused, unsure=unsure,
                busy=[j.get('title') or plain_task(j['persona'], j['name']) for j in jobs if j['state'] == 'running' and j['next'] != 'always on'],
                fixing=[str(r.get('title') or r.get('id')) for r in ws if r.get('fixing') or r.get('queued')])

WATCH_INTERVAL = int(os.environ.get('ARGUS_WATCH_INTERVAL', 60))   # seconds between rounds; 0 turns the loop off (the tests do, unless they ask)
WATCH_ON = os.environ.get('ARGUS_WATCH') != '0' and WATCH_INTERVAL > 0

def watch_restart(u):
    # the same restart the bolt uses (never for a frozen task), one at a time with the powers. LOCK is held only for this
    # one systemctl call (20 s limit); watch.py waits for the program to come back outside it, so the power buttons never wait on that.
    if u in frozen(): return False, 'frozen'
    with LOCK: done = sc_ok('restart', '--no-block', u + '.service')
    forget_tasks(); return done

def watch_env():
    # the watch's own reading of `systemctl is-active`: activating / reloading / deactivating are "cannot tell yet" (watch.unit_state);
    # the task cards keep their own idea of running
    return watch.Env(lambda u: watch.unit_state(sc('is-active', u + '.service')), lambda u: u in frozen(), watch_restart)

def known_marks(jobs, ws):
    """Put `known` (when it was marked) on each task marked "Known, low priority", after clearing the marks whose task
    works again or fails another way (quiet.reconcile). -> jobs."""
    marks = quiet.reconcile(jobs, ws)
    for j in jobs:
        m = marks.get(quiet.key(j))
        if m: j['known'] = m['at']
    return jobs

def marks_now():
    """The known marks as they are now, for the phone and the summary (which run without a page open): the marked tasks
    are looked up again first, so one that works again or fails another way is not kept quiet. No marks: no systemctl call."""
    marks = quiet.load()
    if not marks: return {}
    forget_tasks()       # read now, never from memory: it decides whether he hears of a failure. The next state then shows this same reading
    fz, ws, seen = frozen(), watch.snapshot(WATCH_INTERVAL or 60), tasks()
    us = [u for u in seen if u in marks or any(u.startswith(k + '-') for k in marks)]   # a transient task's runs too
    return quiet.reconcile(watch.attach(collapse([info(u, fz, seen) for u in us]), ws), ws)

KNOWN_EVERY = max(5, int(os.environ.get('ARGUS_KNOWN_EVERY') or 60))   # seconds between looks at the marked tasks

def known_loop():
    """While anything is marked known, look at the marked tasks once a minute, also with no page open: a task that ran well
    in between loses its mark, so its next failure counts again (quiet.reconcile). Nothing marked: no systemctl call."""
    while True:
        try: marks_now()
        except Exception as e: print(f'argus-ui: the known marks could not be checked: {e}', file=sys.stderr, flush=True)
        threading.Event().wait(KNOWN_EVERY)

def hushed_now():
    """hushed(event) as things are now (quiet.hushed): one look at the marks and the watch rows, for one event or one summary."""
    marks, ws = marks_now(), watch.snapshot(WATCH_INTERVAL or 60)
    return lambda e: quiet.hushed(e, ws, marks)

def state(reach=None, until=None):
    """All the owner's page shows. until: when a page stops waiting for systemctl (reading.page_limit()); None: wait for what it says."""
    fz, unread = frozen(), []
    try: seen = tasks(until)
    except (OSError, subprocess.SubprocessError) as e: seen, unread = {}, [no_tasks(e)]       # the pages open without them, and the list says so
    ws = watch.snapshot(WATCH_INTERVAL or 60)
    jobs, words = known_marks(watch.attach(collapse([info(u, fz, seen) for u in seen]), ws), ws), task_words()
    for j in jobs: j.update({'title': '', 'about': '', **words.get(quiet.key(j), {})})
    ps = plugins()
    name = server_name()
    d = dict(updated=datetime.now().strftime('%I:%M %p').lstrip('0'), jobs=jobs,
                title=THEME.get('title', 'Argus'), subtitle=THEME.get('subtitle', 'tasks'),
                personas=[dict(key=k, name=n, domain=d) for k, n, d in PERSONAS], words=WORDS, renamed=RENAMED,   # old job prefixes: their agent now
                soon=THEME.get('coming_soon', []), links=links(), media=media(), now_name=name, doing=doing(jobs, ws, seen, unread),
                quiet=sorted(quiet.quiet_sections()),     # the sections that never count as needing him (quiet.py); a learner's state has none
                plugins=[plugin_view(p, reach) for p in ps], watch=ws, watch_ready=not WATCH_ON or watch.ready(),   # until its first round: the saved rows
                unseen=[w['title'] for w in ws if w['works'] is None and w['code'] not in watch.ON_PURPOSE],     # what Argus has no answer about: Today and the summary count him as a part that did not answer
                alerts=sorted(alerts(set(PKEYS) | set(PAGES) | {p['id'] for p in ps}) + unread + not_started() + left_out() + (watch.refused() if WATCH_ON else []) + watch.alert_list(ws, lambda j: bool(GODS.match(j) and ALERT_JOB.match(j))), key=lambda a: (a['since'], a['file'])))
    d['needs'] = needs.collect(d)         # what is broken; the page adds the sections that say they need him, as each answers
    try: m = modes.probe(None if unread else sc, name, until=until)        # Desktop / Game mode, only when modes.json sets it up (modes.py); a learner's state has none
    except Exception as e: m = None; print(f'argus-ui: the Desktop / Game mode could not be read: {e}', file=sys.stderr, flush=True)
    if m: d['modes'] = m
    return d

def state_for(who, people_problem=None, reach=None):
    """api/state (and the state inside the page) for this person. The owner gets everything, as before. A learner gets a
    list built from nothing (so a key added to state() later never leaks to her): her role and name, the plugins that open
    at least one path to learners and the agents they take over, the title, and empty lists for everything else (no tasks,
    alerts, links, watch rows or coming-later pills: nothing that names the owner's programs)."""
    me = {'role': who['role'], 'person': who['person'], 'name': who['name']}
    if who['role'] == 'owner':
        # his own Today (today.py): the layout he saved in Edit, and one plain line when its file cannot be used. Only here:
        # a learner's state is built from nothing below, so she never gets it (and her page has no Edit)
        lay, why = today.load()
        return dict(state(reach, reading.page_limit()), **me, people_problem=people_problem, today=lay, today_problem=why)
    ps = [p for p in plugins() if p['kind'] == 'server' and p['learner']]
    ids = {p['id'] for p in ps}
    return dict(updated=datetime.now().strftime('%I:%M %p').lstrip('0'), jobs=[], watch=[], alerts=[], needs=[], links=[], soon=[],
                title=THEME.get('title', 'Argus'), subtitle=THEME.get('subtitle', 'tasks'),
                personas=[dict(key=k, name=n, domain=d) for k, n, d in PERSONAS if k in ids],
                words={k: w for k, w in WORDS.items() if k == 'home' or k in ids},
                plugins=[plugin_view(p) for p in ps], **me)

def plugin_view(p, reach=None):
    # what the page needs about a plugin; a server plugin's script and style URLs carry their file times, so a redeploy is fetched fresh
    v = {k: p[k] for k in ('id', 'kind', 'name', 'subtitle', 'icon', 'version', 'agent')}
    if p['kind'] == 'server':
        for k in ('page', 'style'):
            try: v[k] = f"plugins/{p['id']}/{p[k]}?v={int(os.path.getmtime(os.path.join(p['dir'], p[k])))}" if p[k] else ''
            except OSError: v[k] = ''
    if p['kind'] == 'static' and p['id'] in OWN and reach in ('serve', 'here'):
        # its own address, only where this browser can reach it (H.own_reach): through Serve, https at the host name the
        # page was opened at with the public port; on this machine, http://127.0.0.1 with the local port. Elsewhere: the frame.
        c = OWN[p['id']]
        v['own'] = {'secure': reach == 'serve', 'port': c['public'] if reach == 'serve' else c['port'],
                    'links': [x for x in c['links'] if own_link_ok(p['dir'], x['path'])]}
    return v

def own_link_ok(d, rel):
    # a link of an own address is shown only while it points at a page inside the plugin (a file, or a folder with index.html)
    f = plugin_target(d, rel)[1]
    return bool(f) and os.path.basename(f) != 'plugin.json'

def inside(root, f):
    # f is root or a path under it (both already resolved); another drive (Windows) is outside, never an error
    try: return os.path.commonpath([root, f]) == root
    except ValueError: return False

def plugin_target(d, rel):
    """(root, file) for a path inside plugin folder d: the file it serves, with every link resolved, or None when that is
    not a file inside the folder. A folder serves its index.html, and that name is resolved again after it is added, so an
    index.html that is a link to somewhere else leads nowhere."""
    root = os.path.realpath(d); f = os.path.realpath(os.path.join(root, rel))
    if os.path.isdir(f): f = os.path.realpath(os.path.join(f, 'index.html'))
    return root, (f if inside(root, f) and os.path.isfile(f) else None)

def log(u):
    return run(JOURNALCTL, '--user', '-u', u, '-n', '40', '--no-pager', '-o', 'short-iso')

def freeze(u):
    if u in NEVER_FREEZE or u not in units(): return False, 'not allowed'
    try: fz = frozen(strict=True)
    except FrozenUnreadable as e: return False, str(e)
    if u in fz: return True, 'already frozen'
    timer = has_timer(u)
    rec = dict(at=datetime.now().strftime('%Y-%m-%d %H:%M'), timer=timer,
               timer_enabled=timer and sc('is-enabled', u + '.timer').strip() == 'enabled',
               service_enabled=sc('is-enabled', u + '.service').strip() == 'enabled',
               service_active=sc('is-active', u + '.service').strip() == 'active')
    fz[u] = rec; save_frozen(fz)          # record first, so a thaw can always restore what we change below
    steps = ([('stop', u + '.timer')] + ([('disable', u + '.timer')] if rec['timer_enabled'] else []) if timer else []) \
        + [('stop', u + '.service')] + ([('disable', u + '.service')] if rec['service_enabled'] else [])
    for verb, unit in steps:
        ok, err = sc_ok(verb, unit)
        if not ok: return False, f'{verb} {unit} failed: {err[:120]}'
    return True, 'frozen'

def bolt_verb(timer, type_):
    # Zeus: a timer/oneshot agent gets Run (start); an always-on service gets Restart. One rule for the bolt and for api/state.
    return 'start' if timer or type_ == 'oneshot' else 'restart'

def resting(u):
    """Why nothing may start this task now, or '': a job at work stops it on purpose (docs/checks.md "A check that rests")."""
    unit, sure = watch.stopped_for(u, watch_env()) or ('', True)
    return '' if not unit else f'rests until {unit} has finished' if sure else f'waits, because Argus could not see whether {unit} is at work'

def bolt(u):
    # Frozen agents must be thawed first; with the record unreadable we can't tell, so nothing runs.
    try:
        if u in frozen(strict=True): return False, 'frozen - thaw it first'
    except FrozenUnreadable as e: return False, str(e)
    rest = resting(u)
    if rest: return False, rest
    verb = bolt_verb(has_timer(u), props(u + '.service', 'Type').get('Type'))
    ok, err = sc_ok(verb, '--no-block', u + '.service')
    if not ok: return False, f'{verb} failed: {err[:120]}'
    return True, 'struck - running now' if verb == 'start' else 'struck - restarted'

def thaw(u):
    try: fz = frozen(strict=True)
    except FrozenUnreadable as e: return False, str(e)
    rec = fz.get(u)
    if not rec: return True, 'not frozen'
    rest = resting(u)
    if rest: return False, rest
    steps = ([('enable', u + '.service')] if rec.get('service_enabled') else [])
    if rec.get('timer'): steps.append(('enable', '--now', u + '.timer') if rec.get('timer_enabled') else ('start', u + '.timer'))
    elif rec.get('service_active') or rec.get('service_enabled'): steps.append(('start', '--no-block', u + '.service'))
    for st in steps:
        ok, err = sc_ok(*st)
        if not ok: return False, f'{st[0]} {st[-1]} failed: {err[:120]}'   # stays frozen, so it can be retried
    del fz[u]; save_frozen(fz)
    return True, 'thawed'

def word_of(st, id_, own=''):
    """The name a section is called by, as wordOf() in web/js/core.js: its god's name in this theme, else the name the owner gave
    it (never to a god's section), else its plain word, else its own."""
    w, gods = st['words'].get(id_, {}), {p['key']: p['name'] for p in st['personas']}
    if w.get('god') in gods: return gods[w['god']]
    given = '' if id_ == 'home' or w.get('god') or id_ in gods else (st.get('today') or {}).get('tiles', {}).get('names', {}).get(id_)
    return given or w.get('name') or own or id_

def head(st, place):
    """What stands at the top of a section's page before any script runs: (the body's classes, the tab's title, the heading, the
    line under it as HTML, the medallion's address or ''). A line only the page can write, by the reader's clock or device, is kept free."""
    free = '&nbsp;'
    # A bookmark to the former library has the same heading as its one entry in Sections.
    if place == 'mnemosyne-wall' and any(p['id'] == 'memory' for p in st['plugins']):
        place = 'memory'
    plug = next((p for p in st['plugins'] if p['id'] == place), None)
    if plug or place == 'mentor':                        # Mentor is a god of the theme too: his section stays when his plugin did not start
        plug = plug or {'name': '', 'subtitle': '', 'icon': '', 'agent': True}
        god = next((p for p in st['personas'] if p['key'] == st['words'].get(place, {}).get('god')), None)
        mark = f"plugins/{place}/{plug['icon']}" if plug['icon'] else f"static/icons/{god['key'] if god else place}.png" if god or plug['agent'] else ''
        word = word_of(st, place, plug['name'])
        return 'side plugin-page' if place in [p['id'] for p in st['plugins']] else 'side', word, word, escape(god['domain'] if god else plug['subtitle']), mark
    if place == 'home': return 'side today', word_of(st, 'home'), st['title'], free, ''
    if place == 'phone': return 'side', 'Phone alerts', 'Phone alerts', free, ''
    if place == 'olympus': return 'side play', word_of(st, 'olympus'), word_of(st, 'olympus'), 'Powers, weather, seasons', ''
    return '', word_of(st, 'argus'), word_of(st, 'argus'), f"<b>{len(st['jobs'])}</b> tasks watched · updated {escape(st['updated'])}", ''

PAGE = None
def page(st, place, up=''):
    # up: '../' for each folder level of the address asked for (web/index.html, the <!--UP--> marker)
    global PAGE
    if PAGE is None or os.environ.get('ARGUS_DEV'):
        PAGE = open(os.path.join(STATIC, 'index.html'), encoding='utf-8').read()
    if st['role'] != 'owner' and place not in [p['id'] for p in st['plugins']]: place = 'home'     # not hers: the page sends her to Today
    classes, title, h1, line, mark = head(st, place)
    fill = {'<!--UP-->': f'<base href="{up}">' if up else '', '<!--PLACE-->': classes, '<!--TITLE-->': escape(f"{title} · {st['title']}"), '<!--H1-->': escape(h1),
            '<!--LINE-->': line, '<!--MARK-->': f' src="{escape(mark)}"' if mark else ' hidden',
            '/*STATE*/null': json.dumps(st).replace('</', '<\\/')}     # "</" is escaped so text from a unit's Description can never close the <script> tag
    return re.sub('|'.join(map(re.escape, fill)), lambda m: fill[m[0]], PAGE)

# Only answer to this machine's own names, IP addresses and Tailscale names (blocks DNS-rebinding attacks),
# plus anything listed in ARGUS_ALLOWED_HOSTS (comma separated).
_hn = socket.gethostname().lower()
# A .local name is this machine's own only (4.74.5): any other one is answered by whoever on the network says it is theirs
# (mDNS), so a neighbour could point evil.local at 127.0.0.1 after the owner's browser loaded its page, then read and post here.
ALLOWED = {'localhost', _hn, _hn.split('.')[0], _hn.split('.')[0] + '.local'} | \
          {h.strip().lower() for h in os.environ.get('ARGUS_ALLOWED_HOSTS', '').split(',') if h.strip()}
def host_name(host):
    # a Host header without its port, lower case ('[::1]:8080' -> '::1')
    h = (host or '').strip().lower()
    if h.startswith('['): return h[1:h.find(']')]
    return h.rsplit(':', 1)[0] if h.count(':') == 1 else h

def host_ok(host):
    h = host_name(host)
    if h in ALLOWED or h.endswith('.ts.net'): return True
    try: ipaddress.ip_address(h); return True
    except ValueError: return False

def loopback(h):
    # the name localhost or a loopback address (an IPv4 one written as IPv6 too)
    if h.lower() == 'localhost': return True
    try: ip = ipaddress.ip_address(h)
    except ValueError: return False
    return ip.is_loopback or bool(getattr(ip, 'ipv4_mapped', None) and ip.ipv4_mapped.is_loopback)

WEB_FILE = re.compile(r'\.(css|js|png|svg|woff2|webp|json|map)$')          # an address that asks for a file, not for a section
PROTECT = {'X-Frame-Options': 'SAMEORIGIN', 'Content-Security-Policy': "frame-ancestors 'self'",   # on every answer that is
           'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin'}                # not a plugin file (those carry their own)
# A server plugin's files run inside LeafyGrove's own page, so they need no CORS header; only a static plugin's sandboxed frame
# (an opaque origin) does. Identity here rides on the network path, not on a cookie: any web site open in the owner's
# browser can make it send a GET that carries his identity. What stops that site from READING the answer is the browser's
# same-origin rule, and "Access-Control-Allow-Origin: *" would give that away.
SERVER_FILE_HEADERS = {k: v for k, v in PLUGIN_HEADERS.items() if k != 'Access-Control-Allow-Origin'}
OPEN = {'api/health', 'api/whoami'}                       # anyone may ask these, also a person without a role

class NoCookies:
    """The request's reader while its header lines are read: every Cookie line is left out, whatever its length. Cookies
    belong to a host name, not a port, so a page on another port of the same name (a game on its own address, or any other
    service there) can set up to about a megabyte of them that the browser then sends here too. Argus reads no cookie, and
    the standard library refuses a header line over 64 KB (431), so without this one page could shut LeafyGrove for that browser.
    Past CAP bytes of cookies the line comes back too long and the request is refused as before (431), so reading stays bounded."""
    CAP = 4 << 20

    def __init__(self, f): self.f, self.dropped, self.dropping = f, 0, False

    def readline(self, limit=-1):
        while True:
            line = self.f.readline(limit)
            # a Cookie line, or a folded continuation of one (a line that starts with a space or tab)
            if not (line[:7].lower() == b'cookie:' or (self.dropping and line[:1] in (b' ', b'\t'))):
                self.dropping = False
                return line
            self.dropping = True
            self.dropped += len(line)
            while line and not line.endswith(b'\n') and self.dropped <= self.CAP:     # the rest of a line longer than limit
                line = self.f.readline(limit); self.dropped += len(line)
            if self.dropped > self.CAP: return b'x' * (limit if limit and limit > 0 else 1 << 17)   # too long: 431
            if not line: return line                                                  # the connection ended

class H(BaseHTTPRequestHandler):
    # A connection that sends nothing for this many seconds is closed (4.74.5): each one holds a thread, and without a limit
    # a few thousand idle connections (from this machine or the tailnet) used up the service's threads and its systemctl calls.
    timeout = 30

    def log_message(self, *a): pass

    def parse_request(self):
        # the header lines are read without their Cookie lines (NoCookies); everything else as the standard library does it
        real = self.rfile; self.rfile = NoCookies(real)
        try: return super().parse_request()
        finally: self.rfile = real

    def path_parts(self):
        p = self.path.split('?', 1)[0]
        if p.startswith('/argus'): p = p[6:]          # works whether or not Tailscale strips /argus
        return p.lstrip('/')

    def send_header(self, k, v):
        self._sent = getattr(self, '_sent', set()); self._sent.add(k.lower())
        super().send_header(k, v)

    def end_headers(self):
        # the protective headers (clickjacking, type sniffing, referrer) on every answer that is not a plugin file
        if not getattr(self, '_plugin_file', False):
            for k, v in PROTECT.items():
                if k.lower() not in getattr(self, '_sent', set()): self.send_header(k, v)
        super().end_headers()

    def out(self, body, ctype='text/html; charset=utf-8', code=200, cache='no-store', headers=None):
        if self.command == 'POST': forget_tasks()     # before its answer goes out: whatever it did, the next question sees it
        b = body if isinstance(body, bytes) else body.encode()
        self.send_response(code)
        self.send_header('Content-Type', ctype); self.send_header('Content-Length', str(len(b)))
        for k, v in (headers or {}).items(): self.send_header(k, v)
        self.send_header('Cache-Control', cache); self.end_headers()
        if self.command != 'HEAD': self.wfile.write(b)          # HEAD: the same headers, no body (only an own address answers it)

    # ---------- who is asking (docs/people.md) ----------
    def identify(self):
        """Once per request: the login as sent, whether it came through Tailscale Serve, the person (who) and the people
        file's state. The login header counts only when the connection's other end belongs to the Serve user."""
        login = identity.header_value(self.headers.get('Tailscale-User-Login')) or None
        try: inode = os.fstat(self.connection.fileno()).st_ino or None     # our own end, to match in the tables (Linux)
        except (OSError, ValueError, AttributeError): inode = None
        try: uid = identity.connection_uid(self.client_address[:2], self.connection.getsockname()[:2], our_inode=inode)
        except (OSError, TypeError, ValueError): uid = None
        self.via_serve = SERVE_UID is not None and uid == SERVE_UID
        # through Serve, but sent from this machine itself (a program here using Serve's front door): no person
        self.from_self = self.via_serve and identity.from_this_machine(self.headers.get('X-Forwarded-For'))
        self.login, self.trusted = login, bool(self.via_serve and login and not self.from_self)
        self.people = PEOPLE.current()
        self.who = identity.resolve(self.people, login, self.trusted)

    def own_reach(self):
        """Where this browser can reach a plugin's own address (own-origin.json): 'serve' when the request came through
        tailscale serve (its HTTPS port at the same host name), 'here' when it came from this machine to a loopback name
        (the local port, which listens on 127.0.0.1 only), else None: from another device over plain http
        (ARGUS_BIND=0.0.0.0) the local port cannot be reached and the public one may not exist, so the frame stays."""
        if self.via_serve: return 'serve'
        return 'here' if loopback(str(self.client_address[0])) and loopback(host_name(self.headers.get('Host'))) else None

    def need(self, verb, p):
        """The role a route needs: 'none' (anyone), 'learner' or 'owner'. Everything is the owner's unless listed here or
        opened by a plugin's "roles" (docs/people.md has the table)."""
        pid, _, rest = p[4:].partition('/')
        if verb == 'post':
            return self.plugin_need(pid, 'post', rest) if p.startswith('api/') and pid in SERVER_PLUGINS else 'owner'
        if p in OPEN: return 'none'
        if p.startswith('api/'):
            if pid in SERVER_PLUGINS: return self.plugin_need(pid, 'get', rest)
            return 'learner' if p in ('api/state', 'api/sky') else 'owner'
        if p.startswith('plugins/'):                       # a plugin's files: open to a learner only if it opens a path to her
            fid = p[8:].split('/')[0]                     # only a loaded server plugin can open its files (PLUGIN_DIR)
            x = manifest(fid, PLUGIN_DIR[fid]) if fid in PLUGIN_DIR else None
            return 'learner' if x and x['kind'] == 'server' and x['learner'] else 'owner'
        return 'learner'                                   # the page itself (any address: the page sends her to Today) and its files

    def plugin_need(self, pid, verb, path):
        m = manifest(pid, PLUGIN_DIR[pid])                 # read fresh, like every manifest; a broken one opens nothing
        return 'learner' if m and m['roles'][verb].get(path) == 'learner' else 'owner'

    def refuse(self, verb, p, need):
        """403 with one plain sentence; a page address opened by someone without a role gets the small private page."""
        role = self.who['role']
        if role == 'none' and verb == 'get' and not p.startswith('api/'):
            html = identity.private_page(self.login, self.trusted, '../' * p.count('/') + 'api/whoami', self.from_self,
                                         closed=self.people[0] == 'broken')
            return self.out(html, code=403, headers={'Content-Security-Policy': identity.PRIVATE_CSP})
        if role == 'none' and self.people[0] == 'broken': msg = identity.CLOSED
        elif role == 'none':
            msg = (f'This page is private and {self.login} is not on its list of people. Ask the owner to add this Tailscale login.'
                   if self.trusted else 'This page is private, and a request from the server itself never counts as a person.'
                   if self.from_self else 'This page is private, and this request did not come through Tailscale, so the server cannot tell who you are.')
        else:
            msg = f'Only the owner of this page can {"do" if verb == "post" else "open"} this. You are signed in as {self.who["name"]}.'
        return self.out(json.dumps({'ok': False, 'error': msg, 'msg': msg}), 'application/json', 403)

    def whoami(self):
        problem = self.people[2] if self.who['role'] == 'owner' else identity.CLOSED if self.people[0] == 'broken' else None
        note = ('This request came from the server itself, so it has no person.' if self.from_self else
                'This request did not come through Tailscale Serve, so it has no person.' if not self.via_serve else
                'This request came through Tailscale Serve without a login (a tagged device), so it has no person.' if not self.login else None)
        return self.out(json.dumps({'login': self.login, 'trusted': self.trusted, 'through_serve': self.via_serve,
                                    'from_this_server': self.from_self, 'note': note,
                                    **self.who, 'problem': problem}), 'application/json')

    def plugin_file(self, rest):
        # plugins/<id>/<path>: files of a plugin, inside its folder only (same guard as static/).
        # A server plugin's Python side is never served, only its page script, style and whatever they load.
        self._plugin_file = True
        pid, _, sub = rest.partition('/')
        p = next((x for x in plugins() if x['id'] == pid), None)
        if not p: return self.out('not found', 'text/plain', 404)
        if '/' not in rest:                                   # plugins/<id> -> plugins/<id>/ so relative URLs resolve
            self.send_response(301); self.send_header('Location', self.path.split('?', 1)[0] + '/')
            self.send_header('Content-Length', '0'); self.end_headers(); return
        own = PLUGIN_HEADERS if p['kind'] == 'static' else SERVER_FILE_HEADERS
        if p.get('open_folder'):                              # only a file that, links resolved, is inside that folder
            _, f = plugin_target(p['dir'], sub)
            if f and inside(os.path.realpath(os.path.join(p['dir'], p['open_folder'])), f):
                own = STRICT_FOLDER_HEADERS if p.get('open_folder_strict') else OPEN_FOLDER_HEADERS
        return self.send_plugin_file(p, sub, own)

    def send_plugin_file(self, p, sub, own):
        # one file of plugin p by its path inside the folder (sub; '' is the entry page), with the headers own: the
        # sandbox in LeafyGrove (plugin_file), the plugin's own origin on its own address (OwnH). Nothing outside the folder.
        root, f = plugin_target(p['dir'], sub or p.get('entry', ''))     # resolved after index.html is added (a link there leads out)
        hidden = not f or os.path.basename(f) == 'plugin.json' or (p['kind'] == 'server' and (f.endswith(('.py', '.pyc')) or '__pycache__' in f))
        if hidden: return self.out('not found', 'text/plain', 404, headers=own)
        ct = mimetypes.guess_type(f)[0] or 'application/octet-stream'
        if ct.startswith('text/') or ct in ('application/json',): ct += '; charset=utf-8'
        with open(f, 'rb') as fh:
            st = os.fstat(fh.fileno())              # the file actually opened, so the ETag matches the bytes sent
            etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
            headers = {**own, 'ETag': etag, 'Last-Modified': formatdate(st.st_mtime, usegmt=True)}
            cache = plugin_cache(os.path.relpath(f, root).replace(os.sep, '/'))
            if not_modified(self.headers, etag, st.st_mtime):   # 304: no body, the same validators and sandbox headers
                self.send_response(304)
                for k, v in headers.items(): self.send_header(k, v)
                self.send_header('Cache-Control', cache); self.end_headers(); return
            return self.out(fh.read(), ct, cache=cache, headers=headers)

    # Request headers a server plugin may read (ctx.headers). They say who is asking only when the request came through
    # `tailscale serve` (the connection belongs to the Serve user); from anywhere else every one of them is dropped, so a
    # plugin is never handed a faked name. A plugin that decides on them still asks Janus (docs/leafy-plugin.md).
    PASS_HEADERS = ('Tailscale-User-Login', 'Tailscale-User-Name', 'X-Forwarded-For')
    TAKES_WHO = {}                                     # function -> True when it takes a fourth parameter (who)

    @classmethod
    def takes_who(cls, fn):
        """'kw' when fn has a parameter named who it can take by name (also keyword-only), 'pos' when it takes a fourth
        positional parameter, '' when it takes no who (an old plugin, called as before)."""
        if fn not in cls.TAKES_WHO:
            try:
                ps = inspect.signature(fn).parameters
                if 'who' in ps and ps['who'].kind in (inspect.Parameter.POSITIONAL_OR_KEYWORD, inspect.Parameter.KEYWORD_ONLY): way = 'kw'
                elif any(x.kind == x.VAR_POSITIONAL for x in ps.values()) or \
                        len([x for x in ps.values() if x.kind in (x.POSITIONAL_ONLY, x.POSITIONAL_OR_KEYWORD)]) >= 4: way = 'pos'
                else: way = ''
            except (TypeError, ValueError): way = ''
            cls.TAKES_WHO[fn] = way
        return cls.TAKES_WHO[fn]

    # files a server plugin may answer a GET with (never HTML, SVG, script or an image): PDF and EPUB shown inline (4.68.0,
    # 4.69.0); 3D models (4.74.0, docs/mnemosyne-models.md) only as attachments, sandboxed, read by the model previewer
    PLUGIN_FILE_TYPES = ('application/pdf', 'application/epub+zip', 'model/gltf-binary', 'model/gltf+json', 'model/obj',
                         'model/stl', 'application/zip', 'application/octet-stream')
    PLUGIN_INLINE_TYPES = ('application/pdf', 'application/epub+zip')

    def plugin_file_answer(self, code, raw, meta):
        """A server plugin's GET answered with a file: only the types above, never sniffed, named for the browser's own viewer
        (PDF, EPUB) or as a download that nothing may render or run (a model: attachment and a sandboxing policy)."""
        meta = meta if isinstance(meta, dict) else {}
        kind = str(meta.get('type') or '')
        if code != 200 or kind not in self.PLUGIN_FILE_TYPES: raise ValueError(f'a plugin file must be 200 and one of {self.PLUGIN_FILE_TYPES}')
        name = re.sub(r'[^A-Za-z0-9._ -]', '_', str(meta.get('name') or 'file'))[:120] or 'file'
        inline = kind in self.PLUGIN_INLINE_TYPES
        headers = {'Content-Disposition': f'{"inline" if inline else "attachment"}; filename="{name}"',
                   'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin'}
        if not inline: headers['Content-Security-Policy'] = "default-src 'none'; sandbox; frame-ancestors 'none'"
        self.out(bytes(raw), kind, 200, 'private, no-store', headers)

    def plugin_call(self, pid, verb, path, arg):
        # api/<id>/<path> -> the plugin (ask_plugin). The role was checked before this.
        headers = {k: self.headers[k] for k in self.PASS_HEADERS if self.headers.get(k)} if self.via_serve and not self.from_self else {}
        if verb == 'get' and path == 'status': return self.out(json.dumps(section_status(pid, self.who, arg, headers)), 'application/json')   # reserved
        if not plugin_has(pid, verb): return self.deny(404, 'not found')
        try:
            res = ask_plugin(pid, verb, path, arg, self.who, headers)
            if verb == 'get' and isinstance(res, tuple) and len(res) == 3 and isinstance(res[1], (bytes, bytearray)):
                return self.plugin_file_answer(*res)          # (200, bytes, {'type', 'name'}): a file, 4.68.0
            code, _, text = plugin_answer(res)
        except Exception: plugin_failed(pid, verb, path); return self.deny(500, 'plugin error')
        self.out(text, 'application/json', code)

    def do_GET(self):
        self._plugin_file = False; self._sent = set()
        if not host_ok(self.headers.get('Host')): return self.out('unknown host', 'text/plain', 421)
        try:
            self.identify(); p = self.path_parts(); need = self.need('get', p)
            if not identity.allows(self.who['role'], need): return self.refuse('get', p, need)
            self.get()
        except Exception as e: self.out(json.dumps({'ok': False, 'msg': 'server error'}), 'application/json', 500)

    def get(self):
        p = self.path_parts()
        pid, _, rest = p[4:].partition('/')
        if p == 'api/health': return self.out(json.dumps(health()), 'application/json', cache='no-store')
        if p == 'api/whoami': return self.whoami()
        if p.startswith('api/') and pid in SERVER_PLUGINS: return self.plugin_call(pid, 'get', rest, parse_qs(urlsplit(self.path).query))
        if p.startswith('static/'):
            root = os.path.realpath(STATIC); f = os.path.realpath(os.path.join(root, p[7:]))
            if not inside(root, f) or not os.path.isfile(f): return self.out('not found', 'text/plain', 404)
            ct = mimetypes.guess_type(f)[0] or 'application/octet-stream'
            if f.endswith('.webmanifest'): ct = 'application/manifest+json'
            # a content-hashed name (static/fonts/nunito.79fbd6fa.woff2) never changes, so it is kept a year; the rest five minutes
            with open(f, 'rb') as fh: return self.out(fh.read(), ct, cache='public, max-age=31536000, immutable' if HASHED.search(f) else 'max-age=300')
        if p in ('manifest.webmanifest', 'sw.js'):
            f = os.path.join(STATIC, p)
            if not os.path.isfile(f): return self.out('not found', 'text/plain', 404)
            with open(f, 'rb') as fh: return self.out(fh.read(), 'application/manifest+json' if p.endswith('manifest') else 'text/javascript')
        if p == 'api/state': return self.out(json.dumps(state_for(self.who, self.people[2], self.own_reach())), 'application/json')
        if p == 'api/sky': return self.out(json.dumps(sky.current()), 'application/json')
        if p == 'api/push/status':                          # the owner's (need()); never an endpoint or a key of a device
            return self.out(json.dumps(push.status(self.who, self.trusted, parse_qs(urlsplit(self.path).query).get('device', [''])[0])), 'application/json')
        if p == 'api/devices':                              # the owner's (the role gate: every api/ route not listed); docs/devices.md
            fresh = parse_qs(urlsplit(self.path).query).get('fresh', [''])[0] == '1'
            try: v = devices.view(lambda: modes.probe(sc, server_name(), until=reading.page_limit()), fresh=fresh)
            except Exception as e: v = devices.failed_view(e)          # a plain problem for the page; the real error in the log, once
            return self.out(json.dumps(v), 'application/json', cache='no-store')
        if p == 'api/events': return self.events(parse_qs(urlsplit(self.path).query, keep_blank_values=True))   # the owner's (the role gate: every api/ route not listed)
        if p.startswith('api/log/'):
            u = p[8:]
            return self.out(json.dumps({'log': log(u) if u in units() else ''}), 'application/json')
        if p.startswith('plugins/'): return self.plugin_file(p[8:])
        if WEB_FILE.search(p): return self.out('not found', 'text/plain', 404)   # every file there is was answered above: never a section's page in its place
        first = p.split('/')[0]
        live = plugins(); ids = {x['id'] for x in live}
        moved = lambda old: (MOVED.get(old) in ids or MOVED.get(old) in PKEYS or MOVED.get(old) in PAGES) and old not in ids and old not in PKEYS   # the old id of a moved section, unless a plugin or agent of yours has taken it
        if moved(first):                                                    # an old bookmark lands on the new address
            q = urlsplit(self.path).query                                   # relative, so it is right at /, at /argus/ and behind a proxy that strips the prefix
            self.send_response(302); self.send_header('Location', '../' * p.count('/') + MOVED[first] + ('?' + q if q else ''))
            self.send_header('Cache-Control', 'no-store'); self.send_header('Content-Length', '0'); self.end_headers(); return  # for now, and not remembered: the old id is free again later
        if p.startswith('api/') and pid != 'pads' and moved(pid) and MOVED[pid] in ids:   # a page left open since before the move still asks the old api (not pads: 404 since 4.49.0):
            name = next(x['name'] for x in live if x['id'] == MOVED[pid])   # it shows "problem" in place of its list and "line" on Home, both true
            return self.out(json.dumps({'ok': False, 'moved': MOVED[pid], 'line': f'Now called {name}: reload this page',
                                        'problem': f'This section is now called {name}. Reload this page to open it.'}), 'application/json')
        if p == '' or first in PKEYS or first in PAGES or first in ids:
            # Argus's page is <base>/argus: behind `tailscale serve --set-path /argus`, which cuts the mount off, it arrives as /argus,
            # and anywhere else that is the mount itself (Today). The page looks at its own address and has the last word (core.js)
            place = first or ('argus' if self.via_serve and self.path.split('?', 1)[0] == '/argus' else 'home')
            return self.out(page(state_for(self.who, self.people[2], self.own_reach()), place, '../' * p.count('/')))
        return self.out('not found', 'text/plain', 404)

    EVENT_KEYS = ('id', 'at', 'kind', 'subject', 'title', 'body', 'url', 'level')

    def events(self, q):
        # api/events?limit=N: the newest events of the watch (notify.py), newest first, at most 100 (default 10). `since`: when the
        # server started, so an empty list can say "Nothing has happened since ...". Only the event's own fields go out, as text.
        raw = (q.get('limit') or ['10'])[0]
        if not (raw.isascii() and raw.isdigit() and 1 <= len(raw) <= 4): return self.deny(400, 'limit must be a whole number from 1 to 100')   # '²' is a digit to isdigit(), not to int()
        n = max(1, min(100, int(raw)))
        evs = [{k: str(e.get(k) or '') for k in self.EVENT_KEYS} for e in notify.read_events(n)]
        return self.out(json.dumps({'events': evs, 'since': STARTED.astimezone().isoformat(timespec='seconds')}), 'application/json')

    def watch_fix(self, body):
        # POST api/watch/fix {"id": "<check id>"}: the owner's yes from the page (docs/checks.md "Your yes from the page"). Only the
        # fix that checks.json declares for that check runs, through the watch's own repair(); no unit name is taken from the request.
        # Checked and queued under the powers' lock; the restart itself takes that lock again only for its one systemctl call.
        id_ = body.get('id')
        if not isinstance(id_, str) or not watch.ID.match(id_): return self.deny(400, 'There is no check with that name. Reload the page.')
        try:
            with LOCK: ok, code, msg = watch.ask_fix(id_, frozen(), WATCH_ON)
        except Exception: ok, code, msg = False, 500, 'Argus could not start the fix. Try again in a moment.'
        return self.out(json.dumps({'ok': ok, 'msg': msg}), 'application/json', code)

    def known(self, body):
        # POST api/known {"job": "<task>", "on": true | false}: mark a failed task "Known, low priority", or take the mark off
        # (Undo, Unmark). The owner's (need()). Not a power: it changes what reminds him, never what runs (quiet.py).
        u, on = str(body.get('job', '')), body.get('on')
        if not isinstance(on, bool): return self.deny(400, 'Say on (true) or off (false).')
        seen = read_tasks()                              # read now, never from memory: the mark keeps how it failed
        if u not in seen: return self.deny(400, 'unknown task')
        ws = watch.snapshot(WATCH_INTERVAL or 60)
        j = watch.attach(collapse([info(u, frozen(), seen)]), ws)[0]
        if not on:
            quiet.unmark(quiet.key(j))
            return self.out(json.dumps({'ok': True, 'msg': 'It counts again: it shows under what needs you while it fails.'}), 'application/json')
        ok, at = quiet.mark(j, ws)
        if not ok: return self.deny(409, at)
        return self.out(json.dumps({'ok': True, 'at': at, 'msg': 'Marked as known, low priority. It comes back if it fails another way.'}), 'application/json')

    def mode(self, body):
        # POST api/mode {"to": "<mode id>"}: switch the host to Desktop or Game mode (docs/modes.md). The owner's (need()).
        # Only the switch unit modes.json names for that mode is started (--no-block), never a session unit; one switch at a
        # time, under modes.py's own lock (never LOCK). Off (no modes.json): 404.
        try: code, ok, msg = modes.switch(body.get('to'), sc, sc_ok, server_name())
        except Exception: code, ok, msg = 500, False, 'Argus could not switch modes. Try again in a moment.'
        return self.out(json.dumps({'ok': ok, 'msg': msg}), 'application/json', code)

    def today_save(self, body):
        # POST api/today {the layout} or {"reset": true}: save the owner's own Today (today.py, docs/home.md "Edit Today").
        # The owner's (need()); checked strictly: anything this version cannot use is refused with the reason, nothing saved.
        # Zeus is never quiet (quiet.NEVER_QUIET): a "quiet" that lists him is saved without him, not refused (an older page).
        reset = body == {'reset': True}
        if not reset and isinstance(body, dict) and 'quiet' in body: body = dict(body, quiet=quiet.switchable(body['quiet']))
        try: lay = today.save({} if reset else body)
        except ValueError as e: return self.deny(400, str(e))
        except OSError: return self.deny(500, 'Today could not be saved. Try again in a moment.')
        return self.out(json.dumps({'ok': True, 'today': lay, 'msg': 'Today is back to the default.' if reset else 'Today saved.'}), 'application/json')

    def deny(self, code, msg): return self.out(json.dumps({'ok': False, 'msg': msg}), 'application/json', code)

    def do_POST(self):
        # Cross-site protection: right host, JSON only (a plain HTML form can't send it), and the browser must say the
        # request came from this page itself. Then the role (docs/people.md): every POST is the owner's unless a plugin opens it.
        self._plugin_file = False; self._sent = set()
        if not host_ok(self.headers.get('Host')): return self.deny(421, 'unknown host')
        if (self.headers.get('Content-Type') or '').split(';')[0].strip() != 'application/json': return self.deny(415, 'json only')
        site = self.headers.get('Sec-Fetch-Site'); origin = self.headers.get('Origin')
        if site and site not in ('same-origin', 'none'): return self.deny(403, 'cross-site request blocked')
        if origin and origin.split('://', 1)[-1] != self.headers.get('Host'): return self.deny(403, 'cross-site request blocked')
        p = self.path_parts()
        pid, _, rest = p[4:].partition('/')
        try: self.identify(); need = self.need('post', p)
        except Exception: return self.deny(500, 'server error')
        if not identity.allows(self.who['role'], need): return self.refuse('post', p, need)   # a closed page (people file broken, no good copy) ends here too
        try: n = int(self.headers.get('Content-Length', 0) or 0)
        except ValueError: n = -1
        limit = PLUGIN_BODY.get(pid, MAX_BODY) if p.startswith('api/') and pid in SERVER_PLUGINS else today.BODY_MAX if p == 'api/today' else MAX_BODY
        if n < 0 or n > limit: return self.deny(413, 'request too large')
        try: body = json.loads(self.rfile.read(n) or b'{}')
        except Exception: return self.deny(400, 'bad json')
        if not isinstance(body, dict): return self.deny(400, 'bad json')
        if p.startswith('api/') and pid in SERVER_PLUGINS: return self.plugin_call(pid, 'post', rest, body)   # after every check above
        if p in ('api/push/subscribe', 'api/push/kinds', 'api/push/forget', 'api/push/test'):   # phone alerts, the owner's (need())
            try: code, obj = push.route(p[9:], body, self.who, self.trusted)
            except Exception: return self.deny(500, 'server error')
            return self.out(json.dumps(obj), 'application/json', code)
        if p == 'api/watch/fix': return self.watch_fix(body)
        if p == 'api/known':
            try: return self.known(body)
            except (OSError, subprocess.SubprocessError): return self.deny(500, 'The mark could not be saved. Try again in a moment.')
        if p == 'api/mode': return self.mode(body)
        if p == 'api/today': return self.today_save(body)
        u = str(body.get('job', ''))
        actions = {'api/freeze': freeze, 'api/thaw': thaw, 'api/bolt': bolt, 'api/run': bolt}
        if p not in actions: return self.deny(404, 'not found')
        try:
            if u not in units(): return self.deny(400, 'unknown task')
            with LOCK: ok, msg = actions[p](u)
        except subprocess.TimeoutExpired: ok, msg = False, 'systemctl timed out'
        except Exception: ok, msg = False, 'server error'
        self.out(json.dumps({'ok': ok, 'msg': msg}), 'application/json')

class OwnH(H):
    """A static plugin on its own address (own-origin.json): that one plugin's files at the root, to GET and HEAD only.
    The same host check, identity and role as opening plugins/<id>/ inside LeafyGrove, the same caching, no API and no POST.
    No sandbox header: its own origin is the wall (OWN_HEADERS). start_own_origins() makes one subclass per plugin (pid)."""
    pid = ''

    def parse_request(self):
        # every method but GET and HEAD ends here, before any handler: 405, never a route
        if not super().parse_request(): return False
        self._plugin_file = True; self._sent = set()
        if self.command not in ('GET', 'HEAD'):
            self.close_connection = True
            self.out('method not allowed', 'text/plain; charset=utf-8', 405, headers={'Allow': 'GET, HEAD'})
            return False
        return True

    def end_headers(self):
        # the own origin's headers on every answer (errors and refusals too), never LeafyGrove's PROTECT or the sandbox
        for k, v in OWN_HEADERS.items():
            if k.lower() not in getattr(self, '_sent', set()): self.send_header(k, v)
        BaseHTTPRequestHandler.end_headers(self)

    def refuse(self, verb, path, need):
        # the private page without its API link (there is none here), or one plain sentence for a learner
        if self.who['role'] == 'none':
            html = identity.private_page(self.login, self.trusted, None, self.from_self, closed=self.people[0] == 'broken')
            return self.out(html, code=403, headers={'Content-Security-Policy': identity.PRIVATE_CSP})
        return self.out(f'Only the owner of this page can open this. You are signed in as {self.who["name"]}.',
                        'text/plain; charset=utf-8', 403)

    def do_GET(self):
        self._plugin_file = True; self._sent = set()
        if not host_ok(self.headers.get('Host')): return self.out('unknown host', 'text/plain', 421)
        try:
            self.identify()
            raw = self.path.split('?', 1)[0].split('#', 1)[0]
            sub = unquote(raw[1:]) if raw.startswith('/') else None
            # only a plain path inside the folder: no .., no empty or backslash segment, no NUL, no drive (send_plugin_file checks again)
            if sub is None or sub.startswith('/') or '//' in sub or '\\' in sub or '\x00' in sub or '..' in sub.split('/') or os.path.splitdrive(sub)[0]:
                return self.out('not found', 'text/plain', 404)
            need = self.need('get', f'plugins/{self.pid}/{sub}')         # what LeafyGrove asks for this plugin's files
            if not identity.allows(self.who['role'], need): return self.refuse('get', sub, need)
            plug = next((x for x in plugins() if x['id'] == self.pid and x['kind'] == 'static'), None)
            if not plug: return self.out('not found', 'text/plain', 404)
            root = os.path.realpath(plug['dir']); f = os.path.realpath(os.path.join(root, sub))
            if sub and not sub.endswith('/') and os.path.isdir(f) and inside(root, f):
                self.send_response(301); self.send_header('Location', '/' + quote(sub) + '/')   # frames -> frames/ so relative URLs resolve
                self.send_header('Content-Length', '0'); self.end_headers(); return
            return self.send_plugin_file(plug, sub, OWN_HEADERS)
        except Exception: self.out('server error', 'text/plain', 500)

    do_HEAD = do_GET

MAX_CONNECTIONS = 128

class Server(ThreadingHTTPServer):
    """ThreadingHTTPServer with at most MAX_CONNECTIONS connections at once (4.74.5): one more is closed at once, unanswered,
    so a flood of connections costs threads only up to the limit (H.timeout ends the idle ones). A page
    makes about 50 while it opens, one for each file."""
    # New connections that may wait while the ones before them get a thread. The library's 5 was too short for a page's own
    # requests: the system dropped the rest, and the browser tried those again only a second later (4.78.0).
    request_queue_size = 128

    def __init__(self, *a, limit=None, **kw):
        self.slots = threading.BoundedSemaphore(limit or MAX_CONNECTIONS)
        super().__init__(*a, **kw)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False): return self.shutdown_request(request)
        try: super().process_request(request, client_address)
        except BaseException:                      # the thread did not start: its slot and socket are freed here
            self.slots.release(); self.shutdown_request(request); raise

    def process_request_thread(self, request, client_address):
        try: super().process_request_thread(request, client_address)
        finally: self.slots.release()

def start_own_origins(path=None):
    """One listener on 127.0.0.1 for each plugin in own-origin.json. One that cannot start is logged and skipped, and LeafyGrove
    keeps the sandboxed frame for it. Returns {id: server} (the tests stop them)."""
    started, busy, left = {}, [], []
    for pid, c in load_own_origin(path, left).items():
        try: srv = Server(('127.0.0.1', c['port']), type('OwnH_' + pid.replace('-', '_'), (OwnH,), {'pid': pid}))
        except OSError as e:
            print(f'argus-ui: {pid} gets no own address: its port cannot be used ({e.strerror or e})', file=sys.stderr, flush=True)
            busy.append((pid, c)); continue
        threading.Thread(target=srv.serve_forever, name='own-' + pid, daemon=True).start()
        OWN[pid] = c; started[pid] = srv
        print(f'argus-ui: {pid} has its own address (127.0.0.1:{c["port"]}, HTTPS port {c["public"]})', file=sys.stderr, flush=True)
    own_alert(busy, keep=bool(left))
    return started

OWN_ALERT = 'argus-own-origin.json'

def own_alert(busy, keep=False):
    """A taken own port is loud: an alert file in ALERTS (docs/alerts.md), so Watch glares, because tailscale serve still
    forwards that plugin's HTTPS port to whatever holds the local one. busy: [(id, entry)] whose port could not be used.
    Only a start that read own-origin.json cleanly (or found none), left no plugin out and started every own listener
    takes the file away again; keep (the file could not be read, or a plugin was left out) proves nothing about those
    ports, so an alert already up stays."""
    f = os.path.join(ALERTS, OWN_ALERT)
    try:
        if not busy:
            if not keep and os.path.exists(f): os.remove(f)
            return
        if len(busy) == 1:
            pid, c = busy[0]
            msg = (f'{pid} has no own address: port {c["port"]} was taken at start, so it opens in its frame, and tailscale serve still '
                   f'sends HTTPS port {c["public"]} to whatever holds it. Turn that off (sudo tailscale serve --https={c["public"]} off), '
                   'free the port, restart Argus, then publish the port again.')
        else:                                     # the instruction first: Watch shows the first 300 characters
            pubs, locs = (', '.join(str(e[k]) for _, e in busy) for k in ('public', 'port'))
            pid, c = busy[0]
            msg = (f'Turn off HTTPS ports {pubs} on tailscale serve (sudo tailscale serve --https={c["public"]} off, and the same '
                   f'for each), free local ports {locs}, then restart Argus. {len(busy)} plugins have no own address: their ports '
                   'were taken at start, so they open in their frames.')
            if len(msg) > 300:                    # too many to list: the count and the first one's command (the log names each)
                msg = (f'Turn off the HTTPS ports of {len(busy)} plugins on tailscale serve, the first with sudo tailscale serve '
                       f'--https={c["public"]} off ({pid}; the log names the rest), free their local ports, then restart Argus. '
                       'Their ports were taken at start, so they open in their frames.')
        os.makedirs(ALERTS, exist_ok=True)
        tmp = f + '.tmp'
        with open(tmp, 'w', encoding='utf-8') as fh:
            json.dump({'job': 'argus-own-origin', 'level': 'alert', 'since': datetime.now().astimezone().isoformat(timespec='seconds'),
                       'message': msg, 'link': busy[0][0]}, fh)
        os.replace(tmp, f)
    except OSError as e:
        print(f'argus-ui: could not {"write" if busy else "clear"} the alert file {f}: {e.strerror or e}', file=sys.stderr, flush=True)

if __name__ == '__main__':
    load_server_plugins()
    try: start_own_origins()                     # a mistake in own-origin.json never stops Argus: the frames stay
    except Exception: print(f'argus-ui: no plugin gets its own address:\n{traceback.format_exc()}', file=sys.stderr, flush=True)
    if WATCH_ON: watch.start(watch_env(), WATCH_INTERVAL)
    push.start(lambda person: push.role_in(PEOPLE.current(), person),      # phone alerts: owners' devices only (docs/phone-alerts.md)
               lambda s: next((w.get('title', '') for w in watch.snapshot(WATCH_INTERVAL or 60) if w.get('id') == s), ''),
               lambda e: hushed_now()(e))                                   # never for a quiet section or a task marked known
    summary.start(lambda: watch.snapshot(WATCH_INTERVAL or 60), ask=needs_now, quiet=hushed_now)   # the daily summary, its own small thread
    threading.Thread(target=known_loop, name='argus-known', daemon=True).start()   # a known task that works again loses its mark
    Server((BIND, PORT), H).serve_forever()
