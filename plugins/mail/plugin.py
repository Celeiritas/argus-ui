# Mail: how many messages wait in the owner's Purelymail inbox on Today, and the newest ten in the section (docs/mail.md).
# A bundled server plugin (docs/leafy-plugin.md): GET api/mail/status (Today's line) and api/mail/inbox (the section).
# Read-only, on purpose: the plugin logs in over IMAP, asks STATUS, opens the inbox with EXAMINE (IMAP's read-only open)
# and reads headers with BODY.PEEK, which leaves a message unread. It never sends STORE, COPY, MOVE, EXPUNGE, APPEND or
# SELECT, so it cannot send, delete, move or mark anything, and it logs out at the end of every look.
#
# The app password lives in one file on the server, ~/.config/argus-ui/mail-password.txt (ARGUS_MAIL_PASSWORD_FILE points
# elsewhere), and the login in ~/.config/argus-ui/mail.json (ARGUS_MAIL points elsewhere). Both are read on every request,
# so a new password counts at once, with no restart. The password goes to the mail server only, inside TLS: never into an
# answer, a log line, an error text or the page. The connection checks the server's certificate against the system's
# trusted roots and its name; plain IMAP is allowed only to this machine (the tests' stand-in server).
#
# Purelymail's IMAP (purelymail.com/docs/setup/technical): imap.purelymail.com, port 993, SSL/TLS, the full address as the
# user name. An app password can be limited to IMAP alone in Purelymail's admin pages (Users -> the user -> App Passwords).
import datetime, email.parser, email.policy, email.utils, imaplib, ipaddress, json, os, re, socket, ssl, threading, time

DEFAULT_HOST, DEFAULT_PORT = 'imap.purelymail.com', 993
DEFAULT_WEBMAIL = 'https://inbox.purelymail.com'
TIMEOUT = 5                                 # seconds in all for one look (connect, log in, read, log out)
MAX_BYTES = 256 << 10                       # everything the server says in one look, 256 KB at most
FRESH, STALE_ERR = 60, 30                   # a good answer is kept 60 s, a failure 30 s (the page asks every 15 s)
AGAIN = 5                                   # "Check again" asks again when the kept answer is older than 5 s
NEWEST = 10                                 # the section lists the ten newest messages
FIELDS = 'FROM TO CC DELIVERED-TO X-ORIGINAL-TO SUBJECT DATE'
LOCAL = {'127.0.0.1', '::1', 'localhost'}
ADDRESS = re.compile(r'https?://[^\s"\'<>\\`]+')
HOST_OK = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?')
USER_OK = re.compile(r'[^\s"\\\x00-\x1f\x7f]{1,254}')
MAIL_OK = re.compile(r'[^\s@"\\<>]{1,64}@[A-Za-z0-9.-]{1,253}')
PASSWORD_OK = re.compile(r'[\x21-\x7e]{1,256}')     # one word of printable ASCII, as Purelymail makes them

LINES = {
    'setup': 'Not set up yet: add a Purelymail app password',
    'empty': 'Not set up yet: the password file is empty',
    'badpassword': 'The password file does not hold a password',
    'nouser': 'Not set up yet: put your Purelymail login in mail.json',
    'config': 'mail.json could not be read',
    'refused': 'Purelymail refused the login: make a new app password',
    'cert': 'Purelymail\'s certificate did not check out',
    'down': 'Purelymail is not answering',
    'slow': 'Purelymail took too long to answer',
    'unexpected': 'Purelymail answered something unexpected',
}

def where(env=None):
    """(password file, settings file), asked on every request. ARGUS_MAIL_PASSWORD_FILE and ARGUS_MAIL point elsewhere;
    an empty setting counts as unset. The password itself is never taken from the environment."""
    env = os.environ if env is None else env
    cfg = os.path.join(os.path.expanduser('~'), '.config', 'argus-ui')
    pw = os.path.expanduser(env.get('ARGUS_MAIL_PASSWORD_FILE') or '') or os.path.join(cfg, 'mail-password.txt')
    conf = os.path.expanduser(env.get('ARGUS_MAIL') or '') or os.path.join(cfg, 'mail.json')
    return pw, conf

def _address(v):
    v = v.strip() if isinstance(v, str) else ''
    return v.rstrip('/') if len(v) <= 300 and ADDRESS.fullmatch(v) else ''

def _host(v):
    if not isinstance(v, str): return ''
    v = v.strip()
    try: return str(ipaddress.ip_address(v))
    except ValueError: pass
    return v.lower() if HOST_OK.fullmatch(v) and '..' not in v else ''

def settings(path):
    """(settings, problem): {"user", "host", "port", "tls", "webmail", "addresses"} from mail.json, checked. problem is
    'nouser' when the file or its "user" is missing, 'config' when the file is broken or a value is wrong."""
    try:
        with open(path, encoding='utf-8') as f: d = json.load(f)
    except FileNotFoundError: return None, 'nouser'
    except (OSError, ValueError): return None, 'config'
    if not isinstance(d, dict): return None, 'config'
    user = d.get('user')
    if user is None or (isinstance(user, str) and not user.strip()): return None, 'nouser'
    if not isinstance(user, str) or not USER_OK.fullmatch(user.strip()): return None, 'config'
    host = _host(d.get('host', DEFAULT_HOST))
    port = d.get('port', DEFAULT_PORT)
    tls = d.get('tls', True)
    webmail = _address(d.get('webmail', DEFAULT_WEBMAIL))
    addrs = d.get('addresses', [])
    if (not host or isinstance(port, bool) or not isinstance(port, int) or not 0 < port < 65536 or not isinstance(tls, bool)
            or not webmail or not isinstance(addrs, list) or len(addrs) > 50
            or not all(isinstance(a, str) and MAIL_OK.fullmatch(a.strip()) for a in addrs)):
        return None, 'config'
    if not tls and host not in LOCAL: return None, 'config'    # plain IMAP would carry the password in the clear
    return {'user': user.strip(), 'host': host, 'port': port, 'tls': tls, 'webmail': webmail,
            'addresses': [a.strip().lower() for a in addrs]}, ''

def webmail(path):
    """The address the section's Open webmail link goes to, even while the login is not set up."""
    try:
        with open(path, encoding='utf-8') as f: d = json.load(f)
        return _address(d.get('webmail', DEFAULT_WEBMAIL)) if isinstance(d, dict) else DEFAULT_WEBMAIL
    except (OSError, ValueError): return DEFAULT_WEBMAIL

def password(path):
    """(password, state, stamp): the first non-empty line of the password file. state is '' when there is a password,
    else 'setup' (no file), 'empty' or 'badpassword'. stamp changes when the file does, so a new password counts at once."""
    try:
        st = os.stat(path)
        with open(path, encoding='utf-8', errors='replace') as f: text = f.read(4096)
    except FileNotFoundError: return '', 'setup', None
    except OSError: return '', 'badpassword', None
    stamp = (st.st_mtime_ns, st.st_size)
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), '')
    if not first: return '', 'empty', stamp
    if not PASSWORD_OK.fullmatch(first): return '', 'badpassword', stamp
    return first, '', stamp

class Failed(Exception):
    def __init__(self, state): super().__init__(state); self.state = state

class _Capped:
    """What every connection shares: reading stops at MAX_BYTES and at the deadline."""
    def _cap(self, n):
        self._got = getattr(self, '_got', 0) + n
        if self._got > MAX_BYTES: raise Failed('unexpected')
        if time.monotonic() > self._until: raise Failed('slow')
    def read(self, size):
        if getattr(self, '_got', 0) + size > MAX_BYTES: raise Failed('unexpected')
        data = super().read(size); self._cap(len(data)); return data
    def readline(self):
        line = super().readline(); self._cap(len(line)); return line

class _Plain(_Capped, imaplib.IMAP4): pass
class _Secure(_Capped, imaplib.IMAP4_SSL): pass

def context():
    """Certificates checked against the system's trusted roots, and the name too (a test swaps in its own roots)."""
    return ssl.create_default_context()

def _connect(cfg, until):
    left = max(.05, until - time.monotonic())
    if cfg['tls']:
        _Secure._until = until
        return _Secure(cfg['host'], cfg['port'], ssl_context=context(), timeout=left)
    _Plain._until = until
    return _Plain(cfg['host'], cfg['port'], timeout=left)

def _ok(typ):
    if typ != 'OK': raise Failed('unexpected')

def _text(v, n=160):
    """One line of plain text: whitespace collapsed, control characters dropped, cut to n characters."""
    v = ''.join(c for c in str(v) if c.isprintable() or c.isspace())
    return ' '.join(v.split())[:n]

def _addresses(msg, name):
    try:
        vals = msg.get_all(name) or []
        return [a.lower() for _, a in email.utils.getaddresses([str(v) for v in vals]) if '@' in a]
    except Exception: return []

def recipient(msg, wanted):
    """Which address the message came to: one of the owner's addresses (mail.json "addresses") when any header names one,
    else the first To, else the first Cc, X-Original-To or Delivered-To."""
    names = ('X-Original-To', 'Delivered-To', 'To', 'Cc')
    found = {n: _addresses(msg, n) for n in names}
    if wanted:
        for n in names:
            for a in found[n]:
                if a in wanted: return a
    for n in ('To', 'Cc', 'X-Original-To', 'Delivered-To'):
        if found[n]: return found[n][0]
    return ''

def _sender(msg):
    try:
        name, addr = email.utils.parseaddr(str(msg.get('From', '')))
    except Exception: name, addr = '', ''
    return _text(name, 80), _text(addr.lower(), 120)

def _when(msg):
    try:
        d = email.utils.parsedate_to_datetime(str(msg.get('Date', '')))
        if d.tzinfo is None: d = d.replace(tzinfo=datetime.timezone.utc)
        return d.astimezone()
    except Exception: return None

def label(d, now):
    """When a message came, in the server's own time: a time today, Yesterday, a weekday this week, else the date."""
    if d is None: return ''
    days = (now.date() - d.date()).days
    if days <= 0: return f'{d.hour % 12 or 12}:{d.minute:02d} {"AM" if d.hour < 12 else "PM"}'
    if days == 1: return 'Yesterday'
    if days < 7: return d.strftime('%A')
    return f'{d.strftime("%b")} {d.day}' + ('' if d.year == now.year else f', {d.year}')

_PARSER = email.parser.BytesParser(policy=email.policy.default)
_HEAD = re.compile(rb'^(\d+) \(')
_FLAGS = re.compile(rb'FLAGS \(([^)]*)\)', re.I)

def messages(data, wanted, now):
    """FETCH's answer -> the messages, newest first: {from, addr, to, subject, when, date, unread}."""
    out = []
    for item in data or []:
        if not isinstance(item, tuple) or len(item) < 2: continue
        head, body = item[0], item[1]
        m = _HEAD.match(head or b'')
        if not m or not isinstance(body, bytes): continue
        fl = _FLAGS.search(head)
        seen = bool(fl and b'\\seen' in fl.group(1).lower())
        try: msg = _PARSER.parsebytes(body, headersonly=True)
        except Exception: continue
        name, addr = _sender(msg)
        try: subject = _text(msg.get('Subject', ''))
        except Exception: subject = ''
        d = _when(msg)
        out.append({'n': int(m.group(1)), 'from': name or addr or 'Unknown sender', 'addr': addr,
                    'to': recipient(msg, wanted), 'subject': subject or '(no subject)', 'when': label(d, now),
                    'date': d.isoformat(timespec='minutes') if d else '', 'unread': not seen})
    out.sort(key=lambda x: -x['n'])
    for x in out: del x['n']
    return out[:NEWEST]

def _status(data):
    text = b' '.join(d for d in data or [] if isinstance(d, bytes))
    total = re.search(rb'MESSAGES (\d+)', text); unseen = re.search(rb'UNSEEN (\d+)', text)
    if not total or not unseen: raise Failed('unexpected')
    return int(total.group(1)), int(unseen.group(1))

def _close(conn):
    for f in (getattr(conn, 'file', None), getattr(conn, 'sock', None)):
        try:
            if f is not None: f.close()
        except Exception: pass

def look(cfg, pw, until, box=None):
    """One read-only look at the inbox: {unread, total, messages}, or Failed(state). No text from an exception is kept:
    a server's error answer could echo what was sent."""
    stage = 'connect'
    try:
        conn = _connect(cfg, until)
        if box is not None: box['sock'] = conn.sock
        try:
            stage = 'login'
            conn.login(cfg['user'], pw)
            stage = 'read'
            typ, data = conn.status('INBOX', '(MESSAGES UNSEEN)'); _ok(typ)
            total, unread = _status(data)
            typ, data = conn.select('INBOX', readonly=True); _ok(typ)     # EXAMINE: the inbox opens read-only
            exists = int((data or [b'0'])[0] or 0)
            found = []
            if exists:
                first = max(1, exists - NEWEST + 1)
                typ, data = conn.fetch(f'{first}:{exists}', f'(FLAGS BODY.PEEK[HEADER.FIELDS ({FIELDS})])'); _ok(typ)
                found = messages(data, set(cfg['addresses']), datetime.datetime.now().astimezone())
            return {'unread': unread, 'total': total, 'messages': found}
        finally:
            try: conn.logout()            # every look ends with LOGOUT; the stage stays the one that failed
            except Exception: pass
            _close(conn)                  # logout() leaves the socket open when its own LOGOUT fails
    except Failed: raise
    except ssl.SSLCertVerificationError: raise Failed('cert') from None
    except (socket.timeout, TimeoutError): raise Failed('slow') from None
    except imaplib.IMAP4.abort: raise Failed('down' if stage in ('login', 'read') else 'unexpected') from None
    except imaplib.IMAP4.error: raise Failed('refused' if stage == 'login' else 'unexpected') from None
    except ssl.SSLError: raise Failed('unexpected') from None
    except (OSError, ValueError): raise Failed('down') from None

def ask(cfg, pw, until):
    """look() on a helper thread, waited for until `until` at the latest: the deadline holds even when one network step
    stalls. A look left behind has its connection shut, so it ends at once; its answer is dropped. Anything it raises
    becomes a Failed state, never an exception with text."""
    left = until - time.monotonic()
    if left <= 0: raise Failed('slow')
    box = {}
    def run():
        try: box['res'] = look(cfg, pw, until, box)
        except Failed as e: box['state'] = e.state
        except Exception: box['state'] = 'unexpected'
    t = threading.Thread(target=run, name='mail-look', daemon=True); t.start(); t.join(left)
    if t.is_alive():
        try: box['sock'].shutdown(socket.SHUT_RDWR)
        except (KeyError, OSError, AttributeError): pass
        raise Failed('slow')
    if 'res' in box: return box['res']
    raise Failed(box.get('state', 'unexpected'))

_lock = threading.Lock()
_cache = {}            # key -> (time, result)

def _none(state):
    return {'state': state, 'unread': 0, 'total': 0, 'messages': []}

def fetch(env=None, now=None, max_age=None):
    """What Today and the section show, from the cache when it is fresh: {state, unread, total, messages}. state '' = read.
    One look at a time, so there is only ever one connection to the mail server; the GETs that arrive meanwhile wait and
    share its answer. max_age: "Check again" asks again when the kept answer is older than that (never more than once
    every few seconds)."""
    now = time.time() if now is None else now
    pw_path, conf_path = where(env)
    pw, problem, stamp = password(pw_path)
    if problem: return _none(problem)
    cfg, bad = settings(conf_path)
    if bad: return _none(bad)
    key = (cfg['user'], cfg['host'], cfg['port'], cfg['tls'], tuple(cfg['addresses']), stamp)
    with _lock:
        hit = _cache.get(key)
        keep = FRESH if hit and not hit[1]['state'] else STALE_ERR
        if max_age is not None: keep = min(keep, max_age)
        if hit and now - hit[0] < keep: return hit[1]
        try: res = dict(ask(cfg, pw, time.monotonic() + TIMEOUT), state='')
        except Failed as e: res = _none(e.state)
        _cache.clear(); _cache[key] = (now, res)
        return res

def line(res):
    """Today's one line: how many are unread and which address the newest unread one came to, else that none are."""
    if res['state']: return LINES[res['state']]
    n = res['unread']
    if not n: return 'No new mail'
    newest = next((m for m in res['messages'] if m['unread']), None)
    return f'{n} unread · newest to {newest["to"]}' if newest and newest['to'] else f'{n} unread'

def fresh(res):
    """Is there something to say on Today: unread mail, or something that broke. Not: no new mail, or not set up yet."""
    return res['state'] not in ('setup', 'empty', 'nouser') if res['state'] else bool(res['unread'])

def inbox(res, open_href):
    return {'state': res['state'] or 'ok', 'line': line(res), 'unread': res['unread'], 'total': res['total'],
            'messages': res['messages'] if not res['state'] else [], 'webmail': open_href}

def get(path, query, ctx):
    if path == 'status':
        try: res = fetch(); return 200, {'line': line(res), 'needs': False, **({} if fresh(res) else {'news': False})}
        except Exception: return 200, {'line': LINES['unexpected'], 'needs': False}   # never a traceback: it could hold the login
    if path == 'inbox':
        again = (query or {}).get('again') == ['1']          # Check again: a newer answer than the kept one, at most every 5 s
        try: res = fetch(max_age=AGAIN if again else None)
        except Exception: res = _none('unexpected')
        return 200, inbox(res, webmail(where()[1]))
    return 404, {'ok': False, 'msg': 'not found'}
