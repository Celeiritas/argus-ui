"""Library Wall standalone bridge without a browser (plugins/mnemosyne-wall, docs/mnemosyne.md). Runs on any OS.

    python3 tests/mnemosyne_test.py -v        (tests/run.sh runs it under "== mnemosyne model")

Covers: default settings path and ARGUS_MNEMOSYNE_WALL override, unconfigured state, valid relative and http(s) URLs,
own-origin mode, invalid/XSS URL rejection, broken JSON, live reload on every request, status lines, running
as a bundled plugin on a real server with the leafy-realm theme, and owner-only role enforcement."""
import http.client, importlib.util, json, os, shutil, socket, subprocess, sys, tempfile, threading, time, unittest
from unittest import mock
import stand_in

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


mw = load('leafy_mnemosyne_wall', os.path.join(R, 'plugins', 'mnemosyne-wall', 'plugin.py'))


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


class ConfigAndStatus(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='mnemosyne-test-')
        self.conf = os.path.join(self.tmp, 'mnemosyne.json')
        self.env = {'ARGUS_MNEMOSYNE_WALL': self.conf}

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def write(self, text):
        with open(self.conf, 'w', encoding='utf-8') as f:
            f.write(text)

    def test_where_defaults_and_override(self):
        home = os.path.expanduser('~')
        default = os.path.join(home, '.config', 'argus-ui', 'mnemosyne.json')
        self.assertEqual(mw.where({}), default)
        self.assertEqual(mw.where({'ARGUS_MNEMOSYNE_WALL': ''}), default, 'empty env var counts as unset')
        self.assertEqual(mw.where({'ARGUS_MNEMOSYNE_WALL': '/custom/mnemosyne.json'}), '/custom/mnemosyne.json')

    def test_unconfigured_when_missing_or_empty(self):
        with mock.patch.dict(os.environ, self.env):
            code, cfg = mw.get('config', {}, None)
            self.assertEqual(code, 200)
            self.assertEqual(cfg, {'ok': True, 'configured': False, 'url': '', 'mode': 'iframe', 'own': None, 'error': ''})
            self.assertEqual(mw.get('status', {}, None), (200, {'line': 'Not set up yet: add a library address', 'needs': False, 'news': False}))

        self.write(json.dumps({}))
        with mock.patch.dict(os.environ, self.env):
            code, cfg = mw.get('config', {}, None)
            self.assertEqual((code, cfg['configured'], cfg['error']), (200, False, ''))
            self.assertEqual(mw.get('status', {}, None), (200, {'line': 'Not set up yet: add a library address', 'needs': False, 'news': False}))

        self.write(json.dumps({'url': '   '}))
        with mock.patch.dict(os.environ, self.env):
            self.assertFalse(mw.get('config', {}, None)[1]['configured'])

    def test_valid_relative_and_https_urls(self):
        for url in ('/mnemosyne/', '/library/wall?view=shelf', 'http://127.0.0.1:8788/', 'https://library.example.com/mnemosyne/'):
            self.write(json.dumps({'url': url}))
            with mock.patch.dict(os.environ, self.env):
                code, cfg = mw.get('config', {}, None)
                self.assertEqual(code, 200, url)
                self.assertEqual(cfg, {'ok': True, 'configured': True, 'url': url, 'mode': 'iframe', 'own': None, 'error': ''}, url)
                self.assertEqual(mw.get('status', {}, None), (200, {'line': 'Library ready', 'needs': False, 'news': False}), url)

    def test_valid_own_mode_and_tab_mode(self):
        self.write(json.dumps({'mode': 'tab', 'own': {'secure': True, 'port': 18443}}))
        with mock.patch.dict(os.environ, self.env):
            code, cfg = mw.get('config', {}, None)
            self.assertEqual(code, 200)
            self.assertEqual(cfg, {'ok': True, 'configured': True, 'url': '', 'mode': 'tab', 'own': {'secure': True, 'port': 18443}, 'error': ''})
            self.assertEqual(mw.get('status', {}, None), (200, {'line': 'Library ready', 'needs': False, 'news': False}))

        self.write(json.dumps({'own': {'secure': False, 'port': 8788}}))
        with mock.patch.dict(os.environ, self.env):
            code, cfg = mw.get('config', {}, None)
            self.assertEqual((code, cfg['configured'], cfg['mode'], cfg['own']), (200, True, 'iframe', {'secure': False, 'port': 8788}))

    def test_invalid_and_xss_urls_rejected(self):
        bad_urls = [
            'javascript:alert(1)',
            'JAVASCRIPT:alert(1)',
            'data:text/html,<script>alert(1)</script>',
            'vbscript:msgbox(1)',
            'file:///etc/passwd',
            'ftp://example.com/books',
            '//evil.example.com/mnemosyne/',
            'relative/no-leading-slash',
            'http://example.com/with space',
            'https://example.com/\nfoo',
            '/mnemosyne/\r\n',
            '/mnemosyne/\x00',
            '/mnemosyne/<script>',
            '/mnemosyne/"onclick=alert(1)',
            '/mnemosyne/`backtick`',
            'https://example.com:99999/',
            '/' + 'a' * 300,
            12345,
            ['http://example.com'],
        ]
        for bad in bad_urls:
            self.write(json.dumps({'url': bad}))
            with mock.patch.dict(os.environ, self.env):
                code, cfg = mw.get('config', {}, None)
                self.assertEqual(code, 200, repr(bad))
                self.assertFalse(cfg['configured'], repr(bad))
                self.assertEqual(cfg['url'], '', repr(bad))
                self.assertEqual(cfg['error'], "Mnemosyne's Library settings could not be read", repr(bad))
                self.assertEqual(mw.get('status', {}, None), (200, {'line': "Mnemosyne's Library settings could not be read", 'needs': False}), repr(bad))

    def test_invalid_mode_and_own_rejected(self):
        bad_configs = [
            {'url': '/mnemosyne/', 'mode': 'popup'},
            {'url': '/mnemosyne/', 'mode': 1},
            {'own': '18443'},
            {'own': {'secure': True, 'port': 0}},
            {'own': {'secure': True, 'port': 65536}},
            {'own': {'secure': True, 'port': True}},
            {'own': {'secure': True, 'port': '8788'}},
            {'own': {'secure': 'yes', 'port': 8788}},
            {'own': {'secure': True}},
            {'own': {'port': 8788}},
            {'own': {'secure': True, 'port': 8788, 'extra': 1}},
        ]
        for d in bad_configs:
            self.write(json.dumps(d))
            with mock.patch.dict(os.environ, self.env):
                code, cfg = mw.get('config', {}, None)
                self.assertEqual((code, cfg['configured']), (200, False), d)
                self.assertEqual(cfg['error'], "Mnemosyne's Library settings could not be read", d)
                self.assertEqual(mw.get('status', {}, None)[1]['line'], "Mnemosyne's Library settings could not be read", d)

    def test_broken_json_and_non_object(self):
        for text in ('{', '[1, 2]', 'null', '"hello"', '42'):
            self.write(text)
            with mock.patch.dict(os.environ, self.env):
                code, cfg = mw.get('config', {}, None)
                self.assertEqual((code, cfg['configured'], cfg['error']), (200, False, "Mnemosyne's Library settings could not be read"), text)
                self.assertEqual(mw.get('status', {}, None), (200, {'line': "Mnemosyne's Library settings could not be read", 'needs': False}), text)

    def test_live_reload_without_restart(self):
        with mock.patch.dict(os.environ, self.env):
            self.assertEqual(mw.get('status', {}, None)[1]['line'], 'Not set up yet: add a library address')
            self.write(json.dumps({'url': '/mnemosyne/'}))
            self.assertEqual(mw.get('status', {}, None)[1]['line'], 'Library ready')
            self.write('{broken')
            self.assertEqual(mw.get('status', {}, None)[1]['line'], "Mnemosyne's Library settings could not be read")
            os.remove(self.conf)
            self.assertEqual(mw.get('status', {}, None)[1]['line'], 'Not set up yet: add a library address')

    def test_unknown_route_and_safe_error_guard(self):
        self.assertEqual(mw.get('unknown', {}, None), (404, {'ok': False, 'msg': 'not found'}))
        with mock.patch.object(mw, 'settings', side_effect=RuntimeError('boom')):
            self.assertEqual(mw.get('status', {}, None), (200, {'line': "Mnemosyne's Library settings could not be read", 'needs': False}))
            code, cfg = mw.get('config', {}, None)
            self.assertEqual((code, cfg['ok'], cfg['configured']), (200, True, False))
            self.assertEqual(cfg['error'], "Mnemosyne's Library settings could not be read")


def server_files(tmp):
    bundled, static = os.path.join(tmp, 'bundled'), os.path.join(tmp, 'static')
    os.makedirs(static)
    shutil.copytree(os.path.join(R, 'plugins', 'mnemosyne-wall'), os.path.join(bundled, 'mnemosyne-wall'),
                    ignore=shutil.ignore_patterns('__pycache__'))
    shutil.copyfile(os.path.join(R, 'themes', 'leafy-realm', 'theme.json'), os.path.join(static, 'theme.json'))
    with open(os.path.join(static, 'index.html'), 'w', encoding='utf-8') as f:
        f.write('<!doctype html><title>the page</title><script>const INIT = /*STATE*/null;</script>')
    return bundled, static


class OnTheServer(unittest.TestCase):
    """Real server/argus_ui.py subprocess with leafy-realm theme.json (which has the mnemosyne agent key)
    proving plugins/mnemosyne-wall loads cleanly, serves config/status, and never serves plugin.py."""
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='mnemosyne-server-test-')
        cls.home = os.path.join(cls.tmp, 'home')
        cls.conf_dir = os.path.join(cls.home, '.config', 'argus-ui')
        os.makedirs(cls.conf_dir)
        cls.conf = os.path.join(cls.conf_dir, 'mnemosyne.json')
        bundled, static = server_files(cls.tmp)
        cls.port = free_port()
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=cls.home, USERPROFILE=cls.home, ARGUS_BIND='127.0.0.1', ARGUS_PORT=str(cls.port),
                   ARGUS_STATIC=static, ARGUS_BUNDLED=bundled, ARGUS_SYSTEMCTL=stand_in.systemctl(cls.tmp))
        cls.logpath = os.path.join(cls.tmp, 'server.log')
        cls.log = open(cls.logpath, 'w', encoding='utf-8')
        cls.proc = subprocess.Popen([sys.executable, os.path.join(R, 'server', 'argus_ui.py')],
                                    env=env, stdout=cls.log, stderr=cls.log)
        for _ in range(150):
            try:
                socket.create_connection(('127.0.0.1', cls.port), timeout=1).close()
                break
            except OSError:
                time.sleep(0.1)
        else:
            cls.tearDownClass()
            raise RuntimeError('the server did not start')

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(10)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(10)
        cls.log.close()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', '/' + path, headers={'Host': '127.0.0.1'})
        r = c.getresponse()
        body = r.read()
        c.close()
        return r.status, body

    def test_bundled_plugin_live_config_and_assets(self):
        code, body = self.get('api/mnemosyne-wall/status')
        self.assertEqual((code, json.loads(body)),
                         (200, {'line': 'Not set up yet: add a library address', 'needs': False, 'action': '', 'news': False}))
        code, body = self.get('api/mnemosyne-wall/config')
        self.assertEqual((code, json.loads(body)['configured']), (200, False))

        with open(self.conf, 'w', encoding='utf-8') as f:
            json.dump({'url': '/mnemosyne/', 'mode': 'iframe'}, f)
        code, body = self.get('api/mnemosyne-wall/status')
        self.assertEqual((code, json.loads(body)), (200, {'line': 'Library ready', 'needs': False, 'action': '', 'news': False}))
        code, body = self.get('api/mnemosyne-wall/config')
        self.assertEqual((code, json.loads(body)),
                         (200, {'ok': True, 'configured': True, 'url': '/mnemosyne/', 'mode': 'iframe', 'own': None, 'error': ''}))

        code, state = self.get('api/state')
        self.assertEqual(code, 200)
        plugins = json.loads(state).get('plugins', [])
        pl = next((p for p in plugins if p['id'] == 'mnemosyne-wall'), None)
        self.assertIsNotNone(pl, 'the bundled plugin loads alongside leafy-realm mnemosyne agent')
        self.assertEqual(pl['name'], "Mnemosyne's Library")
        self.assertEqual(pl['icon'], 'icon.png')

        self.assertEqual(self.get('plugins/mnemosyne-wall/plugin.py')[0], 404, 'plugin.py is never served')
        self.assertEqual(self.get('plugins/mnemosyne-wall/page.js')[0], 200)
        self.assertEqual(self.get('plugins/mnemosyne-wall/page.css')[0], 200)
        icon_code, icon_bytes = self.get('plugins/mnemosyne-wall/icon.png')
        self.assertEqual(icon_code, 200)
        self.assertTrue(icon_bytes.startswith(b'\x89PNG\r\n\x1a\n'))

        self.log.flush()
        with open(self.logpath, encoding='utf-8', errors='replace') as f:
            log = f.read()
        self.assertIn('loaded server plugin mnemosyne-wall', log)


class Roles(unittest.TestCase):
    """Owner-only access (docs/people.md): a learner gets 403 and does not see mnemosyne-wall in api/state."""
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='mnemosyne-roles-test-')
        home = os.path.join(cls.tmp, 'home')
        conf = os.path.join(home, '.config', 'argus-ui')
        os.makedirs(conf)
        cfg_file = os.path.join(conf, 'mnemosyne.json')
        with open(cfg_file, 'w', encoding='utf-8') as f:
            json.dump({'url': '/mnemosyne/', 'mode': 'iframe'}, f)
        bundled, static = server_files(cls.tmp)
        people = os.path.join(conf, 'people.json')
        with open(people, 'w', encoding='utf-8') as f:
            json.dump({'people': [
                {'id': 'owner-one', 'name': 'Owner One', 'role': 'owner', 'logins': ['owner@example.com']},
                {'id': 'learner-two', 'name': 'Learner Two', 'role': 'learner', 'logins': ['learner@example.com']},
            ]}, f)
        me = os.getuid() if hasattr(os, 'getuid') else 4242
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, USERPROFILE=home, ARGUS_STATIC=static, ARGUS_BUNDLED=bundled,
                   ARGUS_PLUGINS=os.path.join(cls.tmp, 'mine'), ARGUS_PEOPLE=people, ARGUS_SERVE_UID=str(me),
                   ARGUS_DEV='1', ARGUS_MNEMOSYNE_WALL=cfg_file, ARGUS_LINKS=os.path.join(cls.tmp, 'links.json'),
                   ARGUS_REGISTRY=os.path.join(cls.tmp, 'agents'), ARGUS_ALERTS=os.path.join(cls.tmp, 'alerts'),
                   ARGUS_WATCH='0', ARGUS_SYSTEMCTL=stand_in.systemctl(cls.tmp))
        cls.env = mock.patch.dict(os.environ, env, clear=True)
        cls.env.start()
        try:
            a = load('argus_ui_mnemosyne_roles', os.path.join(R, 'server', 'argus_ui.py'))
            if not os.path.isfile('/proc/net/tcp'):
                a.identity.connection_uid = lambda peer, ours, proc='/proc', our_inode=None: me
            a.load_server_plugins()
            assert 'mnemosyne-wall' in a.SERVER_PLUGINS, 'the Library Wall plugin did not load'
            cls.srv = a.ThreadingHTTPServer(('127.0.0.1', 0), a.H)
            threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        except BaseException:
            cls.env.stop()
            raise

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        cls.env.stop()
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path, login):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.server_address[1], timeout=10)
        c.request('GET', '/argus/' + path,
                  headers={'Host': '127.0.0.1', 'Tailscale-User-Login': login, 'X-Forwarded-For': '192.0.2.20'})
        r = c.getresponse()
        b = r.read()
        c.close()
        return r.status, b

    def test_learner_gets_403_and_owner_gets_200(self):
        for path in ('api/mnemosyne-wall/status', 'api/mnemosyne-wall/config', 'plugins/mnemosyne-wall/page.js'):
            code, _ = self.get(path, 'learner@example.com')
            self.assertEqual(code, 403, path)
        code, state = self.get('api/state', 'learner@example.com')
        self.assertEqual(code, 200)
        self.assertNotIn('mnemosyne-wall', [p['id'] for p in json.loads(state).get('plugins', [])])

        code, body = self.get('api/mnemosyne-wall/status', 'owner@example.com')
        self.assertEqual((code, json.loads(body)['line']), (200, 'Library ready'))


if __name__ == '__main__':
    unittest.main()
