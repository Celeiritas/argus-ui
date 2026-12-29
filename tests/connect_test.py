"""Every request gets an answer (4.78.0), without a browser: a burst of new connections waits in line instead of being turned
away, a nested address points the page's files at LeafyGrove's own address, a file nobody has is a 404, never the page, and a
section that breaks says so in its status (4.79.0).

    python3 tests/connect_test.py -v        (tests/run.sh runs it under "== connections"; runs on Windows too)

The server runs in this process on a free port with the real page and theme; nothing outside a temporary folder is touched."""
import contextlib, http.client, importlib.util, io, json, os, re, shutil, socket, tempfile, threading, time, types, unittest, unittest.mock
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='argus-connect-test-')
STATIC = os.path.join(TMP, 'static'); os.makedirs(STATIC)
shutil.copy(os.path.join(R, 'web', 'index.html'), STATIC)
shutil.copy(os.path.join(R, 'themes', 'leafy-realm', 'theme.json'), STATIC)
shutil.copytree(os.path.join(R, 'web', 'css'), os.path.join(STATIC, 'css'))
shutil.copytree(os.path.join(R, 'tests', 'plugin-fixtures', 'spartamelee'), os.path.join(TMP, 'plugins', 'spartamelee'))
os.environ.update(HOME=TMP, USERPROFILE=TMP, ARGUS_PLUGINS=os.path.join(TMP, 'plugins'), ARGUS_BUNDLED=os.path.join(TMP, 'bundled'),
                  ARGUS_STATIC=STATIC, ARGUS_WATCH='0')
_spec = importlib.util.spec_from_file_location('argus_ui_under_test', os.path.join(R, 'server', 'argus_ui.py'))
a = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(a)
a.read_tasks = lambda: {}                       # which tasks run does not matter here, so no systemctl is asked

def tearDownModule(): shutil.rmtree(TMP, ignore_errors=True)

def serve(srv): threading.Thread(target=srv.serve_forever, daemon=True).start()

class Burst(unittest.TestCase):
    def test_forty_connections_at_once_all_wait_in_line(self):
        # the server listens but takes nobody in yet, as when a page's requests arrive faster than it starts threads: past the
        # length of the line the system drops a new connection, and the browser tries it again only a second later
        srv = a.Server(('127.0.0.1', 0), a.H); self.addCleanup(srv.server_close)
        def connect(_):
            try: return socket.create_connection(srv.server_address, timeout=.9)
            except OSError: return None
        with ThreadPoolExecutor(40) as pool: socks = [s for s in pool.map(connect, range(40)) if s]
        for s in socks: self.addCleanup(s.close)
        self.assertEqual(len(socks), 40, 'every connection has a place in line')
        serve(srv); self.addCleanup(srv.shutdown)
        for s in socks: s.settimeout(10); s.sendall(b'GET /static/theme.json HTTP/1.0\r\nHost: localhost\r\n\r\n')
        for s in socks: self.assertIn(b' 200 ', s.recv(100).split(b'\r\n')[0], 'and gets its answer')

class Addresses(unittest.TestCase):
    @classmethod
    def setUpClass(cls): cls.srv = a.Server(('127.0.0.1', 0), a.H); serve(cls.srv)
    @classmethod
    def tearDownClass(cls): cls.srv.shutdown(); cls.srv.server_close()

    def get(self, path):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.server_address[1], timeout=20)
        c.request('GET', path, headers={'Host': 'localhost'})
        r = c.getresponse(); body = r.read().decode(); c.close()
        return r.status, r.getheader('Content-Type'), body

    def test_the_page_names_its_base_before_its_first_file(self):
        # a browser asks for the files it finds in the HTML before any script runs, so the base has to be in the HTML itself
        css = 'static/css/argus.css'
        for asked, seen, mount in (('/argus/spartamelee/sub', '/argus/spartamelee/sub', '/argus/'),
                                   ('/argus/spartamelee/sub', '/spartamelee/sub', '/argus/'),     # the front door cut /argus off
                                   ('/spartamelee/sub', '/spartamelee/sub', '/'),
                                   ('/argus/spartamelee/', '/argus/spartamelee/', '/argus/'),
                                   ('/argus/phone/a/b?x=1/2', '/argus/phone/a/b?x=1/2', '/argus/'),
                                   ('/argus/spartamelee', '/argus/spartamelee', '/argus/'),
                                   ('/argus/argus', '/argus', '/argus/'),                         # Argus's section behind that front door, not /argus itself
                                   ('/argus/', '/', '/argus/'), ('/', '/', '/')):
            with self.subTest(asked=asked, seen=seen):
                code, _, body = self.get(seen); self.assertEqual(code, 200)
                head = re.sub(r'<!--.*?-->|<script>.*?</script>', '', body[:body.index(css)], flags=re.S)      # what is there without a script
                bases = re.findall(r'<base href="([^"]*)">', head)
                self.assertLessEqual(len(bases), 1)
                self.assertEqual(urljoin(urljoin(asked, bases[0] if bases else ''), css), mount + css)

    def heading(self, path):
        body = self.get(path)[2]; first = lambda tag: re.search(f'<{tag}[^>]*>(.*?)</', body)[1]
        return first('h1'), first('title'), re.search('<body class="(.*?)">', body)[1]

    def test_the_page_says_who_it_is_before_any_script(self):
        # which section, at each address: 4.82.0, argus_ui.py head(). In a browser, for every section: tests/first_paint.test.js
        for path, said in (('/argus/', ('LeafyGrove', 'Today · LeafyGrove', 'side today')), ('/argus', ('LeafyGrove', 'Today · LeafyGrove', 'side today')),
                           ('/argus/argus', ('Argus', 'Argus · LeafyGrove', '')), ('/argus/hermes', ('Argus', 'Argus · LeafyGrove', '')),
                           ('/argus/olympus', ('Olympus', 'Olympus · LeafyGrove', 'side play')), ('/argus/spartamelee/sub', ('Spartamelee', 'Spartamelee · LeafyGrove', 'side plugin-page'))):
            with self.subTest(path): self.assertEqual(self.heading(path), said)
        # `tailscale serve --set-path /argus` cuts the mount off: Argus's page <base>/argus/argus arrives as /argus, Today as /
        with unittest.mock.patch.object(a, 'SERVE_UID', 7), unittest.mock.patch.object(a.identity, 'connection_uid', lambda *_, **__: 7):
            self.assertEqual((self.heading('/argus')[0], self.heading('/')[0]), ('Argus', 'LeafyGrove'))

    def test_the_names_the_owner_gave_are_in_the_heading(self):
        st = dict(a.state_for({'role': 'owner', 'person': None, 'name': ''}), title='A <b> & c', today={'tiles': {'names': {'spartamelee': 'Games', 'argus': 'Mine'}}})
        for place, h1 in (('spartamelee', 'Games'), ('argus', 'Argus'), ('home', 'A &lt;b&gt; &amp; c')): self.assertIn(f'<h1>{h1}</h1>', a.page(st, place), 'never to a god')

    def test_an_owners_address_tells_a_learner_nothing(self):
        st = a.state_for({'role': 'learner', 'person': 'mia', 'name': 'Mia'}); self.assertEqual(st['words'], {'home': a.WORDS['home']})
        for place in ('argus', 'hermes', 'spartamelee', 'olympus', 'phone'): self.assertEqual(a.page(st, place), a.page(st, 'home'), place)

    def test_a_file_nobody_has_is_not_the_page(self):
        for ext in ('css', 'js', 'png', 'svg', 'woff2', 'webp', 'json', 'map'):
            for p in (f'/argus/spartamelee/static/x.{ext}', f'/phone/x.{ext}?v=1', f'/poseidon/static/x.{ext}'):     # poseidon: a retired section, sent on to Today
                with self.subTest(p=p):
                    code, ctype, body = self.get(p)
                    self.assertEqual((code, ctype, body), (404, 'text/plain', 'not found'))

    def test_real_files_and_section_links_still_work(self):
        self.assertEqual(self.get('/argus/static/css/argus.css')[:2], (200, 'text/css'))
        self.assertEqual(self.get('/argus/plugins/spartamelee/index.html')[0], 200)
        for p in ('/', '/argus/', '/argus/home', '/argus/argus', '/olympus', '/phone', '/spartamelee', '/spartamelee/v1.2', '/spartamelee/a.b/c'):
            with self.subTest(p=p):
                code, ctype, body = self.get(p)
                self.assertEqual((code, ctype), (200, 'text/html; charset=utf-8')); self.assertIn(' · LeafyGrove</title>', body)

    def part(self):
        # a server plugin called "part", as load_server_plugins() leaves one; each test gives it its get
        a.PLUGIN_DIR['part'] = TMP; a.STATUS_LOCKS['part'] = threading.Lock()
        for d in (a.PLUGIN_DIR, a.STATUS_LOCKS, a.SERVER_PLUGINS): self.addCleanup(d.pop, 'part', None)

    def test_a_section_that_breaks_is_not_one_with_nothing_to_say(self):
        def boom(): raise RuntimeError('a plugin bug')
        none, broke = {'line': None, 'needs': False, 'action': ''}, {'line': None, 'needs': False, 'action': '', 'failed': True}
        fine = {'line': 'All fine', 'needs': False, 'action': ''}
        self.part()
        for what, get, want in (('it raises', boom, broke), ('its answer is not (status, obj)', lambda: 'x', broke), ('it answers 500', lambda: (500, {'line': 'x'}), broke),
                                ('it says so itself', lambda: (200, {'line': 'x', 'needs': True, 'failed': True}), broke),
                                ('it has no status', lambda: (404, {'ok': False}), none), ('it has no line', lambda: (200, {'line': None}), none),
                                ('it is fine', lambda: (200, {'line': 'All fine', 'failed': 'no', 'news': 1}), fine),
                                ('it has a line and no news', lambda: (200, {'line': 'All fine', 'news': False}), {**fine, 'news': False})):
            with self.subTest(what):
                a.SERVER_PLUGINS['part'] = types.SimpleNamespace(get=lambda path, query, ctx: get())
                with contextlib.redirect_stderr(io.StringIO()): code, _, body = self.get('/argus/api/part/status')
                self.assertEqual((code, json.loads(body)), (200, want))

    def test_a_section_that_hangs_keeps_one_thread_not_all_of_them(self):
        # pages give up on a slow status and ask again; each new ask must not enter the plugin that hangs
        self.part(); inside, end = [], threading.Event(); self.addCleanup(end.set)
        def get(path, query, ctx): inside.append(path); end.wait(30); return 200, {'line': 'All fine'}
        a.SERVER_PLUGINS['part'] = types.SimpleNamespace(get=get)
        with unittest.mock.patch.object(a, 'STATUS_WAIT', .2), contextlib.redirect_stderr(io.StringIO()):
            first = threading.Thread(target=self.get, args=('/api/part/status',)); first.start()
            for _ in range(200):
                if inside: break
                time.sleep(.01)
            with ThreadPoolExecutor(20) as pool: got = list(pool.map(lambda _: self.get('/api/part/status'), range(a.MAX_CONNECTIONS + 12)))
        self.assertEqual({(c, json.loads(b).get('failed')) for c, _, b in got}, {(200, True)}, 'each is told that the section did not answer')
        self.assertEqual(inside, ['status'], 'one call is inside the plugin, however often it is asked')
        self.assertEqual(self.get('/api/state')[0], 200, 'and the rest of LeafyGrove answers')
        end.set(); first.join(10)
        self.assertEqual(json.loads(self.get('/api/part/status')[2])['line'], 'All fine', 'it is asked again once the call that hung has ended')

if __name__ == '__main__': unittest.main()
