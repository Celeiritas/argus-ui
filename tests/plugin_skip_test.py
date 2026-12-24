"""A plugin folder that is left out says why in the log (4.72.1, docs/leafy-plugin.md "Install"), no browser. Runs on any
OS, Windows included.

    python3 tests/plugin_skip_test.py -v        (tests/run.sh runs it under "== plugin skips")

  * every reason a folder with a plugin.json is left out gets one line, "argus-ui: skipped plugin <id>: <why>": a server
    plugin without its page.js (Chiron 0.2.0 on 2026-11-18), bad JSON, an id that is not the folder name, an unknown kind,
    a missing entry page, a reserved name, a folder name that is not an id, an agent's name, "agent": true for no agent,
    a server file that is not .py
  * a folder that is not meant as a plugin (no plugin.json, a hidden one, one that was set aside) and a good plugin say nothing
  * once per reason, not once per request: the page asks for the plugins on every load
  * a plugin that is fixed is forgotten, so breaking it again is logged again; a new reason is logged at once
  * a server plugin installed while LeafyGrove runs says it needs a restart; one whose plugin.py failed to load keeps
    only its own line (with the traceback) and is not told to restart
The server runs in its own process with a temporary HOME and fake units (tests/fixtures/fake_systemctl.py)."""
import http.client, json, os, re, shutil, socket, subprocess, sys, tempfile, time, unittest

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
THEME = os.path.join(R, 'themes', 'leafy-realm')
GOOD_PY = 'def get(path, query, ctx):\n    return 200, {"ok": path}\n'

def put(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f: f.write(data if isinstance(data, str) else json.dumps(data))

def server_plugin(root, pid, page=True, **extra):
    put(os.path.join(root, pid, 'plugin.json'), dict(id=pid, name=pid.title(), kind='server', **extra))
    put(os.path.join(root, pid, 'plugin.py'), GOOD_PY)
    if page: put(os.path.join(root, pid, 'page.js'), '// ' + pid)

# folder -> the reason its line must give (None: no line at all)
EXPECT = {
    'nopage': "its page script 'page.js' is missing or outside its folder",
    'badjson': 'plugin.json is not valid JSON (',
    'wrongid': """plugin.json says "id": 'other', not its folder name""",
    'oddkind': """"kind": 'wasm' is not static or server""",
    'noentry': "its page 'main.html' is missing or outside its folder",
    'api': "its id is the name of one of LeafyGrove's own pages or addresses",
    "'Bad Name'": 'its folder name is not a plugin id',
    'janus': 'its id is an agent\'s name, and only a server plugin with "agent": true may take that section',
    'fakeagent': 'it says "agent": true, but the theme has no agent called fakeagent',
    'notpy': "its Python file 'run.sh' is not a .py file",
    'nopy': "its Python file 'nope.py' is missing or outside its folder",
    'list': 'plugin.json is not a JSON object',
}


class Skips(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='plugin-skip-test-')
        home, static, fx = (os.path.join(cls.tmp, d) for d in ('home', 'static', 'fx'))
        cls.plug = P = os.path.join(cls.tmp, 'plugins')
        for d in (home, static, fx, P): os.makedirs(d)
        shutil.copy(os.path.join(THEME, 'theme.json'), static)
        put(os.path.join(static, 'index.html'), '<!doctype html><title>the page</title><script>const STATE = /*STATE*/null;</script>')
        shutil.copy(os.path.join(R, 'tests', 'fixtures', 'fake_systemctl.py'), fx)
        put(os.path.join(fx, 'units.json'), {})
        if os.name == 'nt':
            sc = os.path.join(fx, 'systemctl.cmd'); put(sc, f'@"{sys.executable}" "{os.path.join(fx, "fake_systemctl.py")}" %*\n')
        else:
            sc = os.path.join(fx, 'systemctl'); put(sc, f'#!/bin/sh\nexec "{sys.executable}" "{os.path.join(fx, "fake_systemctl.py")}" "$@"\n'); os.chmod(sc, 0o755)

        # good ones: a static page and a server plugin
        put(os.path.join(P, 'good', 'plugin.json'), {'id': 'good', 'name': 'Good'}); put(os.path.join(P, 'good', 'index.html'), 'GOOD')
        server_plugin(P, 'srv')
        # one of each reason (EXPECT)
        server_plugin(P, 'nopage', page=False)
        put(os.path.join(P, 'badjson', 'plugin.json'), '{ "id": "badjson", ')
        put(os.path.join(P, 'wrongid', 'plugin.json'), {'id': 'other'})
        put(os.path.join(P, 'oddkind', 'plugin.json'), {'id': 'oddkind', 'kind': 'wasm'})
        put(os.path.join(P, 'noentry', 'plugin.json'), {'id': 'noentry', 'entry': 'main.html'})
        put(os.path.join(P, 'api', 'plugin.json'), {'id': 'api'}); put(os.path.join(P, 'api', 'index.html'), 'API')
        put(os.path.join(P, 'Bad Name', 'plugin.json'), {'id': 'Bad Name'}); put(os.path.join(P, 'Bad Name', 'index.html'), 'BAD')
        put(os.path.join(P, 'janus', 'plugin.json'), {'id': 'janus'}); put(os.path.join(P, 'janus', 'index.html'), 'NOT JANUS')
        server_plugin(P, 'fakeagent', agent=True)
        server_plugin(P, 'notpy', server='run.sh'); put(os.path.join(P, 'notpy', 'run.sh'), 'echo hi\n')
        server_plugin(P, 'nopy', server='nope.py')
        put(os.path.join(P, 'list', 'plugin.json'), ['list'])
        # not meant as plugins: say nothing
        put(os.path.join(P, 'nojson', 'index.html'), 'NO MANIFEST')
        put(os.path.join(P, '.set-aside-20261202-1900', 'plugin.json'), {'id': 'old'})
        put(os.path.join(P, 'good.set-aside-20261120-1200', 'plugin.json'), {'id': 'good', 'name': 'Good'})
        # a server plugin whose plugin.py fails to load: its own line, never "restart"
        server_plugin(P, 'broken'); put(os.path.join(P, 'broken', 'plugin.py'), 'raise RuntimeError("boom at import")\n')

        with socket.socket() as s: s.bind(('127.0.0.1', 0)); cls.port = s.getsockname()[1]
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, USERPROFILE=home, ARGUS_BIND='127.0.0.1', ARGUS_PORT=str(cls.port), ARGUS_STATIC=static, ARGUS_WATCH='0',
                   ARGUS_PLUGINS=P, ARGUS_BUNDLED=os.path.join(cls.tmp, 'bundled'), ARGUS_SYSTEMCTL=sc, PYTHONIOENCODING='utf-8')
        cls.logpath = os.path.join(cls.tmp, 'server.log')
        cls.log = open(cls.logpath, 'w')
        cls.proc = subprocess.Popen([sys.executable, os.path.join(R, 'server', 'argus_ui.py')], env=env, stdout=cls.log, stderr=cls.log)
        for _ in range(150):
            try: socket.create_connection(('127.0.0.1', cls.port), timeout=1).close(); break
            except OSError: time.sleep(.1)
        else:
            cls.tearDownClass()
            raise RuntimeError('the server did not start; its log was in ' + cls.tmp)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try: cls.proc.wait(10)
        except subprocess.TimeoutExpired: cls.proc.kill(); cls.proc.wait(10)
        cls.log.close(); shutil.rmtree(cls.tmp, ignore_errors=True)

    def get(self, path):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', path, headers={'Host': '127.0.0.1'})
        r = c.getresponse(); body = r.read(); c.close()
        return r.status, body

    def state(self):
        code, body = self.get('/api/state'); self.assertEqual(code, 200)
        return json.loads(body)

    def ids(self): return {p['id'] for p in self.state()['plugins']}

    def lines(self, name):
        # the server prints (and flushes) a skip line while it builds the answer, so it is in the file before the answer
        with open(self.logpath, encoding='utf-8', errors='replace') as f: text = f.read()
        return [l for l in text.splitlines() if l.startswith(f'argus-ui: skipped plugin {name}: ')]

    def test_1_each_reason_once_after_several_requests(self):
        for _ in range(3): ids = self.ids()
        self.assertEqual(ids, {'good', 'srv'}); self.assertEqual(self.get('/nopage')[0], 404)
        for name, why in EXPECT.items():
            got = self.lines(name)
            self.assertEqual(len(got), 1, f'{name}: {got}')
            self.assertIn(why, got[0], name)

    def test_2_quiet_for_good_ones_and_folders_not_meant_as_plugins(self):
        self.ids()
        with open(self.logpath, encoding='utf-8', errors='replace') as f: text = f.read()
        for name in ('good', 'srv', 'nojson', 'old', "'.set-aside-20261202-1900'", "'good.set-aside-20261120-1200'"):
            self.assertNotIn(f'skipped plugin {name}:', text, name)
        self.assertIn('argus-ui: loaded server plugin srv', text)

    def test_3_a_failed_plugin_py_has_its_own_line_and_no_restart_hint(self):
        self.ids()
        with open(self.logpath, encoding='utf-8', errors='replace') as f: text = f.read()
        self.assertEqual(text.count('skipped server plugin broken: it failed to load'), 1)
        self.assertIn('boom at import', text)
        self.assertEqual(self.lines('broken'), [])
        self.assertEqual([self.get(p)[0] for p in ('/broken', '/api/broken/ping', '/api/health')], [404, 404, 200], 'no section, no API; the rest answers')

    def test_3b_a_failed_plugin_py_is_on_the_list_of_what_needs_you(self):
        self.assertIn(('alert-section-broken', "Broken did not start, so it is not in LeafyGrove now. LeafyGrove's log says why."),
                      [(n['id'], n['title']) for n in self.state()['needs']])

    def test_3c_a_folder_left_out_is_on_it_too_with_the_reason(self):
        titles = {n['id']: n['title'] for n in self.state()['needs']}
        for name, why in EXPECT.items():
            name = name.strip("'")
            self.assertTrue(titles.get(f'alert-folder-{name}', '').startswith(f'"{name}" is not in LeafyGrove now: '), name); self.assertIn(why[:60], titles[f'alert-folder-{name}'])
        for name in ('good', 'srv', 'nojson', '.set-aside-20261202-1900', 'good.set-aside-20261120-1200', 'broken'): self.assertNotIn(f'alert-folder-{name}', titles)

    def test_4_a_server_plugin_added_while_running_asks_for_a_restart(self):
        server_plugin(self.plug, 'late')
        for _ in range(2): self.assertNotIn('late', self.ids())
        got = self.lines('late')
        self.assertEqual(len(got), 1, got)
        self.assertIn('it is a server plugin that was not loaded at start; restart LeafyGrove to load it', got[0])

    def test_5_fixed_is_forgotten_and_a_new_break_is_logged_again(self):
        page = os.path.join(self.plug, 'noentry', 'main.html')
        put(page, 'NOW THERE')
        self.assertIn('noentry', self.ids())
        self.assertEqual(len(self.lines('noentry')), 1, 'fixing it adds no line')
        os.remove(page)
        self.assertNotIn('noentry', self.ids()); self.ids()
        self.assertEqual(len(self.lines('noentry')), 2, 'broken again: one more line, once')

    def test_6_a_new_reason_is_logged_at_once(self):
        put(os.path.join(self.plug, 'oddkind', 'plugin.json'), {'id': 'oddkind', 'kind': 'static', 'entry': 'nowhere.html'})
        self.ids(); self.ids()
        got = self.lines('oddkind')
        self.assertEqual(len(got), 2, got)
        self.assertIn("its page 'nowhere.html' is missing", got[1])

    def test_7_taken_away_and_put_back_still_broken_is_logged_again(self):
        # a reinstall that is still broken (Chiron 0.2.0 -> 0.2.1 without its page.js) must say so again (review of PR #90)
        here, away = os.path.join(self.plug, 'nopage'), os.path.join(self.tmp, 'nopage-away')
        self.ids(); self.assertEqual(len(self.lines('nopage')), 1)
        shutil.move(here, away); self.ids()
        shutil.move(away, here); self.ids(); self.ids()
        got = self.lines('nopage')
        self.assertEqual(len(got), 2, got)
        self.assertIn("its page script 'page.js' is missing", got[1])


if __name__ == '__main__':
    unittest.main()
