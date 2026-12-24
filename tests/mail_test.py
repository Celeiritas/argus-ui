"""The Mail section without a browser (plugins/mail, docs/mail.md). Runs on any OS, Windows included.

    python3 tests/mail_test.py -v        (tests/run.sh runs it under "== mail model")

Every check asks tests/fixtures/fake_imap.py, a stand-in IMAP server, never a real mailbox. Settings: the password file and
mail.json are found where docs/mail.md says, and wrong values ask nothing (plain IMAP only to this machine). Inbox: Today's
line, the ten newest newest first, which address each came to, unread said in words, labels for when. ReadOnly: the inbox is
opened with EXAMINE, headers read with BODY.PEEK, nothing is ever stored, and nothing is marked read. Failures: no password,
an empty or broken password file, a refused login, the server down, slow, trickling, dropping the line, answering garbage,
too much, or refusing the inbox. Tls: a certificate the system does not trust is refused before the password is sent; one it
trusts works. Cache: one look a minute, a new password counts at once, Check again. Secret: the password is in no answer and
no log line. OnTheServer: the bundled plugin on a real server. Roles: a learner (docs/people.md) gets 403 and nothing is asked."""
import contextlib, http.client, importlib.util, io, json, os, shutil, socket, subprocess, sys, tempfile, threading, time, unittest
from unittest import mock
import stand_in

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m); return m
ml = load('leafy_mail', os.path.join(R, 'plugins', 'mail', 'plugin.py'))
fake = load('fake_imap', os.path.join(R, 'tests', 'fixtures', 'fake_imap.py'))
USER = 'you@example.com'
PASSWORD = 'test-app-password-not-real"\\x'          # a quote and a backslash, as a generated password may hold

def free_port():
    with socket.socket() as s: s.bind(('127.0.0.1', 0)); return s.getsockname()[1]

def msg(subject, to='hello@example.com', minutes_ago=5, seen=False, sender='Ada Lovelace <ada@example.org>', **kw):
    return dict(subject=subject, to=to, minutes_ago=minutes_ago, seen=seen, **{'from': sender}, **kw)

def sent(seen):
    """The commands the plugin sent, in order. Some Pythons' imaplib asks CAPABILITY first even when the greeting
    lists the capabilities (3.12 does, 3.13 doesn't); it only reads, so a leading one is dropped here."""
    cmds = [r['cmd'] for r in seen]
    return cmds[1:] if cmds[:1] == ['CAPABILITY'] else cmds

class Base(unittest.TestCase):
    """A temporary settings folder (password file, mail.json) and a fake IMAP server on a free port."""
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='mail-test-')
        self.pw, self.conf = os.path.join(self.tmp, 'mail-password.txt'), os.path.join(self.tmp, 'mail.json')
        self.scen = os.path.join(self.tmp, 'scenario.json')
        self.scenario(mode='ok', messages=[])
        self.srv = fake.start(self.scen)
        self.settings()
        self.write(self.pw, PASSWORD + '\n')
        self.env = {'ARGUS_MAIL_PASSWORD_FILE': self.pw, 'ARGUS_MAIL': self.conf}
        ml._cache.clear()
    def tearDown(self):
        self.srv.shutdown(); self.srv.server_close(); shutil.rmtree(self.tmp, ignore_errors=True)
    def write(self, p, text):
        with open(p, 'w', encoding='utf-8') as f: f.write(text)
    def settings(self, **kw):
        d = {'user': USER, 'host': '127.0.0.1', 'port': self.srv.server_port, 'tls': False}; d.update(kw)
        self.write(self.conf, json.dumps(d))
    def scenario(self, **s):
        s.setdefault('user', USER); s.setdefault('password', PASSWORD); self.write(self.scen, json.dumps(s))
    def fetch(self, **kw):
        return ml.fetch(env=self.env, **kw)
    def line(self):
        return ml.line(self.fetch())
    def cmds(self):
        return sent(self.srv.seen)

class Settings(Base):
    def test_defaults(self):
        home = os.path.expanduser('~')
        self.assertEqual(ml.where({}), (os.path.join(home, '.config', 'argus-ui', 'mail-password.txt'), os.path.join(home, '.config', 'argus-ui', 'mail.json')))
        self.assertEqual(ml.where({'ARGUS_MAIL_PASSWORD_FILE': '', 'ARGUS_MAIL': ''}), ml.where({}), 'an empty setting counts as unset')
        self.assertEqual(ml.where({'ARGUS_MAIL_PASSWORD_FILE': '/x/p', 'ARGUS_MAIL': '/x/m.json'}), ('/x/p', '/x/m.json'))
        self.assertEqual(ml.where({'ARGUS_MAIL_PASSWORD': 'a password'}), ml.where({}), 'the password itself is never taken from the environment')
        self.write(self.conf, json.dumps({'user': USER}))
        cfg, bad = ml.settings(self.conf)
        self.assertEqual(bad, '')
        self.assertEqual(cfg, {'user': USER, 'host': 'imap.purelymail.com', 'port': 993, 'tls': True, 'webmail': 'https://inbox.purelymail.com', 'addresses': []})

    def test_wrong_values_ask_nothing(self):
        for d, state in (({}, 'nouser'), ({'user': ' '}, 'nouser'), ({'user': 'a b@example.com'}, 'config'), ({'user': 5}, 'config'),
                         ({'user': USER, 'port': 'x'}, 'config'), ({'user': USER, 'port': True}, 'config'), ({'user': USER, 'port': 70000}, 'config'),
                         ({'user': USER, 'host': 'bad host'}, 'config'), ({'user': USER, 'host': ''}, 'config'),
                         ({'user': USER, 'webmail': 'javascript:alert(1)'}, 'config'), ({'user': USER, 'addresses': 'hello@example.com'}, 'config'),
                         ({'user': USER, 'addresses': ['not an address']}, 'config'), ({'user': USER, 'tls': 'no'}, 'config'),
                         ({'user': USER, 'host': 'imap.example.com', 'tls': False}, 'config')):
            self.write(self.conf, json.dumps(d)); ml._cache.clear()
            self.assertEqual(self.fetch()['state'], state, d)
        for text in ('{', '[1]', 'null'):
            self.write(self.conf, text); ml._cache.clear()
            self.assertEqual(self.fetch()['state'], 'config', text)
        os.remove(self.conf); ml._cache.clear()
        self.assertEqual(self.line(), 'Not set up yet: put your Purelymail login in mail.json')
        self.assertEqual(self.srv.seen, [], 'nothing reached the server')

    def test_plain_imap_only_to_this_machine(self):
        for host in ('127.0.0.1', 'localhost', '::1'):
            self.write(self.conf, json.dumps({'user': USER, 'host': host, 'tls': False}))
            self.assertEqual(ml.settings(self.conf)[1], '', host)

    def test_webmail_link(self):
        self.assertEqual(ml.webmail(os.path.join(self.tmp, 'none.json')), 'https://inbox.purelymail.com', 'shown even before set up')
        self.write(self.conf, json.dumps({'user': USER, 'webmail': 'https://mail.example.com/'}))
        self.assertEqual(ml.webmail(self.conf), 'https://mail.example.com')
        self.write(self.conf, json.dumps({'webmail': 'javascript:alert(1)'}))
        self.assertEqual(ml.webmail(self.conf), '')

class PasswordFile(Base):
    def test_no_file_is_not_set_up_and_nothing_is_asked(self):
        os.remove(self.pw)
        self.assertEqual(self.line(), 'Not set up yet: add a Purelymail app password')
        self.assertEqual(self.srv.seen, [])

    def test_empty_and_broken_files(self):
        for text, state in (('', 'empty'), ('\n \n', 'empty'), ('two words\n', 'badpassword'), ('café\n', 'badpassword')):
            self.write(self.pw, text); ml._cache.clear()
            self.assertEqual(self.fetch()['state'], state, repr(text))
        self.assertEqual(self.srv.seen, [])

    def test_first_non_empty_line_is_the_password(self):
        self.write(self.pw, '\n  ' + PASSWORD + '  \nsomething else\n')
        self.assertEqual(self.fetch()['state'], '')

class Inbox(Base):
    def test_no_new_mail(self):
        self.scenario(messages=[msg('Old', seen=True)])
        self.assertEqual(self.line(), 'No new mail')
        res = self.fetch()
        self.assertEqual((res['unread'], res['total'], res['messages'][0]['unread']), (0, 1, False))

    def test_unread_and_which_address(self):
        self.scenario(messages=[msg('First', to='hello@example.org', minutes_ago=30), msg('Read one', seen=True, minutes_ago=20),
                                msg('Newest unread', to='Hello <hello@example.net>', minutes_ago=10), msg('Newest, read', seen=True, minutes_ago=1)])
        self.assertEqual(self.line(), '2 unread · newest to hello@example.net')
        res = self.fetch()
        self.assertEqual([m['subject'] for m in res['messages']], ['Newest, read', 'Newest unread', 'Read one', 'First'], 'newest first')
        m = res['messages'][1]
        self.assertEqual((m['from'], m['addr'], m['to'], m['unread']), ('Ada Lovelace', 'ada@example.org', 'hello@example.net', True))
        self.assertTrue(m['date'] and m['when'], m)

    def test_unread_older_than_the_ten_shown(self):
        self.scenario(messages=[msg('Old unread', minutes_ago=600)] + [msg(f'Read {i}', seen=True, minutes_ago=50 - i) for i in range(12)])
        self.assertEqual(self.line(), '1 unread')
        res = self.fetch()
        self.assertEqual((len(res['messages']), res['total']), (10, 13))
        self.assertEqual(res['messages'][0]['subject'], 'Read 11')

    def test_the_owners_addresses_pick_the_recipient(self):
        self.scenario(messages=[msg('Forwarded', to='list@example.org, hello@example.com', delivered_to=USER, original_to='hello@example.net')])
        self.assertEqual(self.fetch()['messages'][0]['to'], 'list@example.org', 'without a list, the first To')
        self.settings(addresses=['HELLO@example.net', 'hello@example.com']); ml._cache.clear()
        self.assertEqual(self.fetch()['messages'][0]['to'], 'hello@example.net', 'X-Original-To first when it is one of hers')
        self.scenario(messages=[msg('Plain', to='Someone <someone@example.org>', delivered_to='hello@example.com')]); ml._cache.clear()
        self.assertEqual(self.fetch()['messages'][0]['to'], 'hello@example.com')

    def test_headers_are_decoded_and_cleaned(self):
        self.scenario(messages=[msg('=?utf-8?q?Caf=C3=A9_menu?=', sender='=?utf-8?b?Sm/Dq2w=?= <joel@example.org>'),
                                msg('', sender='<nobody@example.org>'), msg('x' * 400, sender=''),
                                msg('Tab\there', date='not a date')])
        m = self.fetch()['messages']
        self.assertEqual((m[3]['subject'], m[3]['from']), ('Café menu', 'Joël'))
        self.assertEqual((m[2]['subject'], m[2]['from']), ('(no subject)', 'nobody@example.org'))
        self.assertEqual((len(m[1]['subject']), m[1]['from']), (160, 'Unknown sender'))
        self.assertEqual((m[0]['subject'], m[0]['when'], m[0]['date']), ('Tab here', '', ''))

    def test_empty_inbox(self):
        self.assertEqual(self.line(), 'No new mail')
        self.assertEqual(self.fetch()['messages'], [])
        self.assertNotIn('FETCH', self.cmds(), 'nothing to fetch')

    def test_labels(self):
        import datetime
        now = datetime.datetime(2026, 12, 16, 15, 0).astimezone()
        at = lambda **kw: now - datetime.timedelta(**kw)
        self.assertEqual(ml.label(now.replace(hour=9, minute=5), now), '9:05 AM')
        self.assertEqual(ml.label(now.replace(hour=0, minute=0), now), '12:00 AM')
        self.assertEqual(ml.label(now.replace(hour=13, minute=30), now), '1:30 PM')
        self.assertEqual(ml.label(at(days=1), now), 'Yesterday')
        self.assertEqual(ml.label(at(days=3), now), at(days=3).strftime('%A'))
        self.assertEqual(ml.label(at(days=10), now), 'Dec 6')
        self.assertEqual(ml.label(at(days=400), now), 'Nov 11, 2025')
        self.assertEqual(ml.label(None, now), '')

    def test_the_section(self):
        self.scenario(messages=[msg('Hi')])
        d = ml.inbox(self.fetch(), 'https://inbox.purelymail.com')
        self.assertEqual((d['state'], d['line'], d['unread'], d['total'], d['webmail']), ('ok', '1 unread · newest to hello@example.com', 1, 1, 'https://inbox.purelymail.com'))
        self.scenario(mode='refuse'); ml._cache.clear()
        d = ml.inbox(self.fetch(), 'https://inbox.purelymail.com')
        self.assertEqual((d['state'], d['messages']), ('refused', []))

class ReadOnly(Base):
    def test_only_reads(self):
        self.scenario(messages=[msg('One'), msg('Two', seen=True)])
        self.fetch()
        self.assertEqual(self.cmds(), ['LOGIN', 'STATUS', 'EXAMINE', 'FETCH', 'LOGOUT'])
        fetch = next(r for r in self.srv.seen if r['cmd'] == 'FETCH')
        self.assertIn('BODY.PEEK[HEADER.FIELDS', fetch['args'], 'headers only, and PEEK leaves the message unread')
        for bad in ('SELECT', 'STORE', 'COPY', 'MOVE', 'EXPUNGE', 'APPEND', 'DELETE', 'UID'):
            self.assertNotIn(bad, self.cmds())
        ml._cache.clear()
        self.assertEqual(self.fetch()['unread'], 1, 'still unread after a look')

    def test_logs_out_after_a_failure_too(self):
        self.scenario(mode='noexamine')
        self.assertEqual(self.fetch()['state'], 'unexpected')
        self.assertEqual(self.cmds()[-1], 'LOGOUT')

class Failures(Base):
    def test_refused(self):
        self.write(self.pw, 'wrong-password\n')
        self.assertEqual(self.line(), 'Purelymail refused the login: make a new app password')
        self.scenario(mode='refuse'); self.write(self.pw, PASSWORD + '\n'); ml._cache.clear()
        self.assertEqual(self.fetch()['state'], 'refused')

    def test_down(self):
        self.settings(port=free_port())
        self.assertEqual(self.line(), 'Purelymail is not answering')

    def test_drops_the_line_after_login(self):
        self.scenario(mode='bye')
        self.assertEqual(self.fetch()['state'], 'down')

    def test_slow_and_trickling_end_on_time(self):
        with mock.patch.object(ml, 'TIMEOUT', .5):
            for mode in ('slow', 'drip'):
                self.scenario(mode=mode, delay=2); ml._cache.clear()
                t = time.monotonic(); state = self.fetch()['state']
                self.assertEqual(state, 'slow', mode); self.assertLess(time.monotonic() - t, 1.5, mode)

    def test_garbage_and_too_much(self):
        for mode in ('garbage', 'huge'):
            self.scenario(mode=mode, messages=[msg('Hi')]); ml._cache.clear()
            self.assertEqual(self.fetch()['state'], 'unexpected', mode)

    def test_imap_to_a_plain_port_over_tls(self):
        self.settings(host='127.0.0.1', tls=True)
        self.assertIn(self.fetch()['state'], ('unexpected', 'down'))

def make_cert(folder):
    """A self-signed certificate for 127.0.0.1, made with openssl; None when openssl is missing (CI has it)."""
    key, cert = os.path.join(folder, 'key.pem'), os.path.join(folder, 'cert.pem')
    try:
        subprocess.run(['openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2',
                        '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], check=True, capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError): return None
    return cert, key

class Tls(Base):
    def setUp(self):
        super().setUp()
        pair = make_cert(self.tmp)
        if not pair:
            if os.environ.get('CI'): self.fail('openssl is needed for the TLS checks')
            self.skipTest('openssl is not installed')
        self.cert = pair[0]
        self.tls = fake.start(self.scen, tls=pair)
        self.settings(port=self.tls.server_port, tls=True)
    def tearDown(self):
        self.tls.shutdown(); self.tls.server_close(); super().tearDown()

    def test_an_untrusted_certificate_is_refused_before_the_password(self):
        self.scenario(messages=[msg('Hi')])
        self.assertEqual(self.line(), "Purelymail's certificate did not check out")
        self.assertEqual(self.tls.seen, [], 'nothing was sent, the password least of all')

    def test_a_trusted_certificate_works(self):
        import ssl
        self.scenario(messages=[msg('Hi')])
        with mock.patch.object(ml, 'context', lambda: ssl.create_default_context(cafile=self.cert)):
            self.assertEqual(self.line(), '1 unread · newest to hello@example.com')
        self.assertEqual(sent(self.tls.seen), ['LOGIN', 'STATUS', 'EXAMINE', 'FETCH', 'LOGOUT'])

class Cache(Base):
    def test_one_look_a_minute_and_a_new_password_counts_at_once(self):
        self.scenario(messages=[msg('Hi')])
        now = time.time()
        self.fetch(now=now); self.fetch(now=now + 30)
        self.assertEqual(self.cmds().count('LOGIN'), 1)
        self.fetch(now=now + 61)
        self.assertEqual(self.cmds().count('LOGIN'), 2)
        self.write(self.pw, PASSWORD + '\n\n')       # a new file (another size): asked again at once
        self.fetch(now=now + 62)
        self.assertEqual(self.cmds().count('LOGIN'), 3)

    def test_failures_are_kept_30_s_and_check_again_after_5(self):
        self.scenario(mode='refuse')
        now = time.time()
        self.fetch(now=now); self.fetch(now=now + 20)
        self.assertEqual(self.cmds().count('LOGIN'), 1)
        self.fetch(now=now + 31)
        self.assertEqual(self.cmds().count('LOGIN'), 2)
        self.fetch(now=now + 33, max_age=ml.AGAIN)
        self.assertEqual(self.cmds().count('LOGIN'), 2, 'Check again within 5 s keeps the answer')
        self.fetch(now=now + 37, max_age=ml.AGAIN)
        self.assertEqual(self.cmds().count('LOGIN'), 3)

    def test_one_connection_at_a_time(self):
        self.scenario(messages=[msg('Hi')], mode='slow', delay=.3)
        outs = []
        ts = [threading.Thread(target=lambda: outs.append(self.fetch()['state'])) for _ in range(4)]
        for t in ts: t.start()
        for t in ts: t.join(10)
        self.assertEqual(outs, ['', '', '', ''])
        self.assertEqual(self.cmds().count('LOGIN'), 1, 'the others waited and shared the answer')

class Secret(Base):
    maxDiff = None
    def test_the_password_is_in_no_answer_and_no_output(self):
        out, err = io.StringIO(), io.StringIO()
        with mock.patch.dict(os.environ, self.env), contextlib.redirect_stdout(out), contextlib.redirect_stderr(err), mock.patch.object(ml, 'TIMEOUT', .4):
            for mode in ('ok', 'refuse', 'garbage', 'slow', 'huge', 'drip', 'bye', 'noexamine'):
                self.scenario(mode=mode, delay=1, messages=[msg('Hi')]); ml._cache.clear()
                for path in ('status', 'inbox', 'inbox', 'nothing'):
                    code, obj = ml.get(path, {'again': ['1']} if path == 'inbox' else {}, None)
                    self.assertNotIn('test-app-password', json.dumps(obj), (mode, path))
        self.assertEqual((out.getvalue(), err.getvalue()), ('', ''), 'the plugin prints nothing')
        self.assertTrue(all(r['args'][1] == '<password>' for r in self.srv.seen if r['cmd'] == 'LOGIN'))

    def test_status_never_needs_him(self):
        with mock.patch.dict(os.environ, self.env):
            for mode in ('ok', 'refuse'):
                self.scenario(mode=mode); ml._cache.clear()
                self.assertIs(ml.get('status', {}, None)[1]['needs'], False)
            self.assertEqual(ml.get('nothing', {}, None)[0], 404)

    def test_a_bug_gives_a_line_not_a_traceback(self):
        with mock.patch.object(ml, 'fetch', side_effect=RuntimeError(PASSWORD)):
            self.assertEqual(ml.get('status', {}, None), (200, {'line': 'Purelymail answered something unexpected', 'needs': False}))
            self.assertEqual(ml.get('inbox', {}, None)[1]['state'], 'unexpected')

def server_files(tmp, conf_folder=None):
    bundled, static = os.path.join(tmp, 'bundled'), os.path.join(tmp, 'static'); os.makedirs(static)
    shutil.copytree(os.path.join(R, 'plugins', 'mail'), os.path.join(bundled, 'mail'), ignore=shutil.ignore_patterns('__pycache__'))
    with open(os.path.join(static, 'theme.json'), 'w') as f: f.write('{}')
    with open(os.path.join(static, 'index.html'), 'w') as f: f.write('<!doctype html><title>the page</title><script>const STATE = /*STATE*/null;</script>')
    return bundled, static

def settings_folder(tmp, port):
    home = os.path.join(tmp, 'home'); conf = os.path.join(home, '.config', 'argus-ui'); os.makedirs(conf)
    with open(os.path.join(conf, 'mail-password.txt'), 'w') as f: f.write(PASSWORD + '\n')
    with open(os.path.join(conf, 'mail.json'), 'w') as f: json.dump({'user': USER, 'host': '127.0.0.1', 'port': port, 'tls': False}, f)
    return home, conf

class OnTheServer(unittest.TestCase):
    """The real server (server/argus_ui.py in its own process) with the bundled plugin, the password file and mail.json in
    ~/.config/argus-ui/ pointing at the fake. HOME and USERPROFILE point at a temporary folder."""
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='mail-server-test-')
        cls.scen = os.path.join(cls.tmp, 'scenario.json')
        with open(cls.scen, 'w') as f: json.dump({'mode': 'ok', 'user': USER, 'password': PASSWORD, 'messages': [msg('Lunch on Friday')]}, f)
        cls.srv = fake.start(cls.scen)
        home, _ = settings_folder(cls.tmp, cls.srv.server_port)
        bundled, static = server_files(cls.tmp)
        cls.port = free_port()
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, USERPROFILE=home, ARGUS_BIND='127.0.0.1', ARGUS_PORT=str(cls.port), ARGUS_STATIC=static, ARGUS_BUNDLED=bundled,
                   ARGUS_SYSTEMCTL=stand_in.systemctl(cls.tmp))
        cls.logpath = os.path.join(cls.tmp, 'server.log'); cls.log = open(cls.logpath, 'w')
        cls.proc = subprocess.Popen([sys.executable, os.path.join(R, 'server', 'argus_ui.py')], env=env, stdout=cls.log, stderr=cls.log)
        for _ in range(150):
            try: socket.create_connection(('127.0.0.1', cls.port), timeout=1).close(); break
            except OSError: time.sleep(.1)
        else:
            cls.tearDownClass(); raise RuntimeError('the server did not start')

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try: cls.proc.wait(10)
        except subprocess.TimeoutExpired: cls.proc.kill(); cls.proc.wait(10)
        cls.log.close(); cls.srv.shutdown(); cls.srv.server_close(); shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', '/' + path, headers={'Host': '127.0.0.1'}); r = c.getresponse(); body = r.read(); c.close()
        return r.status, body

    def test_status_inbox_and_the_page_state(self):
        code, body = self.get('api/mail/status')
        self.assertEqual((code, json.loads(body)), (200, {'line': '1 unread · newest to hello@example.com', 'needs': False, 'action': ''}))
        code, body = self.get('api/mail/inbox')
        d = json.loads(body)
        self.assertEqual((d['messages'][0]['subject'], d['webmail']), ('Lunch on Friday', 'https://inbox.purelymail.com'))
        code, state = self.get('api/state')
        self.assertEqual(code, 200)
        self.assertIn('mail', [p['id'] for p in json.loads(state).get('plugins', [])], 'the bundled plugin is a section')
        for b in (body, state): self.assertNotIn(b'test-app-password', b)
        self.log.flush()
        with open(self.logpath, encoding='utf-8', errors='replace') as f: log = f.read()
        self.assertIn('mail', log, 'the server says it loaded the plugin')
        self.assertNotIn('test-app-password', log, 'the password is never logged')
        self.assertNotIn('STORE', [r['cmd'] for r in self.srv.seen])

class Roles(unittest.TestCase):
    """docs/people.md: plugin.json declares no "roles", so every api/mail/ path and the plugin's files are the owner's. A
    learner gets 403 and the mail server is not asked; the owner gets the inbox. The real server in this process (as
    tests/mealie_test.py does), with a people file."""
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='mail-roles-test-')
        cls.scen = os.path.join(cls.tmp, 'scenario.json')
        with open(cls.scen, 'w') as f: json.dump({'mode': 'ok', 'user': USER, 'password': PASSWORD, 'messages': [msg('Lunch on Friday')]}, f)
        cls.fake = fake.start(cls.scen)
        home, conf = settings_folder(cls.tmp, cls.fake.server_port)
        bundled, static = server_files(cls.tmp)
        people = os.path.join(conf, 'people.json')
        with open(people, 'w') as f:
            json.dump({'people': [{'id': 'owner-one', 'name': 'Owner One', 'role': 'owner', 'logins': ['owner@example.com']},
                                  {'id': 'learner-two', 'name': 'Learner Two', 'role': 'learner', 'logins': ['learner@example.com']}]}, f)
        me = os.getuid() if hasattr(os, 'getuid') else 4242
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, USERPROFILE=home, ARGUS_STATIC=static, ARGUS_BUNDLED=bundled, ARGUS_PLUGINS=os.path.join(cls.tmp, 'mine'),
                   ARGUS_PEOPLE=people, ARGUS_SERVE_UID=str(me), ARGUS_DEV='1',
                   ARGUS_MAIL_PASSWORD_FILE=os.path.join(conf, 'mail-password.txt'), ARGUS_MAIL=os.path.join(conf, 'mail.json'),
                   ARGUS_LINKS=os.path.join(cls.tmp, 'links.json'), ARGUS_REGISTRY=os.path.join(cls.tmp, 'agents'),
                   ARGUS_ALERTS=os.path.join(cls.tmp, 'alerts'), ARGUS_WATCH='0', ARGUS_SYSTEMCTL=stand_in.systemctl(cls.tmp))
        cls.env = mock.patch.dict(os.environ, env, clear=True); cls.env.start()     # kept until tearDownClass: the plugin reads it per request
        try:
            a = load('argus_ui_mail_roles', os.path.join(R, 'server', 'argus_ui.py'))
            if not os.path.isfile('/proc/net/tcp'): a.identity.connection_uid = lambda peer, ours, proc='/proc', our_inode=None: me
            a.load_server_plugins()
            assert 'mail' in a.SERVER_PLUGINS, 'the Mail plugin did not load'
            cls.srv = a.ThreadingHTTPServer(('127.0.0.1', 0), a.H)
            threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        except BaseException:
            cls.env.stop(); cls.fake.shutdown(); cls.fake.server_close(); raise

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown(); cls.srv.server_close(); cls.env.stop()
        cls.fake.shutdown(); cls.fake.server_close(); shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path, login):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.server_address[1], timeout=10)
        c.request('GET', '/argus/' + path, headers={'Host': '127.0.0.1', 'Tailscale-User-Login': login, 'X-Forwarded-For': '192.0.2.20'})
        r = c.getresponse(); b = r.read(); c.close()
        return r.status, b

    def test_a_learner_gets_403_and_the_mail_server_is_not_asked(self):
        for path in ('api/mail/status', 'api/mail/inbox', 'api/mail/inbox?again=1', 'plugins/mail/page.js'):
            code, body = self.get(path, 'learner@example.com')
            self.assertEqual(code, 403, f'{path}: {body[:200]!r}')
            self.assertNotIn(b'Lunch', body)
        self.assertEqual(self.fake.seen, [], 'nothing reached the mail server for her')
        code, state = self.get('api/state', 'learner@example.com')
        self.assertEqual(code, 200); self.assertNotIn('mail', [p['id'] for p in json.loads(state).get('plugins', [])], 'not one of her sections')
        code, body = self.get('api/mail/status', 'owner@example.com')
        self.assertEqual((code, json.loads(body)['line']), (200, '1 unread · newest to hello@example.com'), 'the owner gets it')

if __name__ == '__main__':
    unittest.main()
