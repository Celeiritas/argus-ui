"""One reading of all the tasks, kept for a few seconds and never past an action (4.82.0, server/argus_ui.py tasks()), without a browser:

    python3 tests/state_cache_test.py -v        (tests/run.sh runs it under "== one reading")

  * a state asks systemctl once for all the tasks and once for the mode, however many tasks there are
  * whoever asks within TASKS_CACHE seconds, a section too, gets that reading; after it, a new one
  * who waits for a reading that fails gets its error, all at once: a systemctl that hangs never makes a queue of attempts
  * a slow systemctl is no broken one: the summary and the marks wait for what it says, and a page gets it as soon as it can
  * after every POST, and after a restart by Argus himself, the next state is read again; also when a reading was on its way
  * what decides whether he hears of a failure (the known marks) is never read from memory; a failed reading is not kept
The server runs in this process; systemctl is a stand-in that counts. Nothing outside a temporary folder is touched."""
import http.client, importlib.util, json, os, shutil, subprocess, tempfile, threading, time, types, unittest
from unittest import mock

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='argus-state-cache-test-')
def path(*p): return os.path.join(TMP, *p)
os.makedirs(path('static')); shutil.copy(os.path.join(R, 'themes', 'leafy-realm', 'theme.json'), path('static'))
os.environ.update(HOME=TMP, USERPROFILE=TMP, ARGUS_STATIC=path('static'), ARGUS_WATCH='0', ARGUS_PLUGINS=path('plugins'), ARGUS_BUNDLED=path('bundled'),
                  ARGUS_REGISTRY=path('agents'), ARGUS_KNOWN=path('known.json'), ARGUS_TODAY=path('today.json'), ARGUS_EVENTS=path('events.jsonl'),
                  ARGUS_MODES=os.path.join(R, 'tests', 'fixtures', 'modes.json'))
for k in ('ARGUS_TASKS_CACHE', 'ARGUS_PEOPLE'): os.environ.pop(k, None)
_spec = importlib.util.spec_from_file_location('argus_ui_state_cache_test', os.path.join(R, 'server', 'argus_ui.py'))
a = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(a)
a.SERVER_PLUGINS['demo'] = types.SimpleNamespace(post=lambda path, body, ctx: (200, {'ok': True}))      # a section whose POST deploys something
a.PLUGIN_LOCKS['demo'], a.PLUGIN_DIR['demo'], a.PLUGIN_BODY['demo'] = threading.Lock(), path('plugins', 'demo'), a.MAX_BODY

def tearDownModule(): shutil.rmtree(TMP, ignore_errors=True)
WELL = {'Result': 'success', 'ActiveState': 'inactive', 'ExecMainStatus': '0', 'ExecMainStartTimestamp': 'Sun 2026-12-20 04:00:00 MST'}
BAD = dict(WELL, Result='exit-code', ActiveState='failed', ExecMainStatus='1')


class OneReading(unittest.TestCase):
    def setUp(self):
        self.units = {f'hermes-{n}': dict(WELL) for n in range(12)}; self.asked, self.wait = [], None
        for name, stand_in in (('sc', self.sc), ('sc_ok', lambda *args: (True, ''))): self.addCleanup(setattr, a, name, getattr(a, name)); setattr(a, name, stand_in)
        for f in ('known.json', 'today.json'):
            if os.path.exists(path(f)): os.remove(path(f))
        self.srv = a.Server(('127.0.0.1', 0), a.H); threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(self.srv.server_close); self.addCleanup(self.srv.shutdown); a.forget_tasks(); a.modes.clear_cache()

    def sc(self, verb, *args, check=False):
        self.asked.append((verb, *args))
        if verb == 'list-unit-files': return ''.join(f'{u}.service enabled\n' for u in self.units)
        if verb != 'show': return ''
        said = '\n'.join(f'Id={u}\n' + ''.join(f'{k}={v}\n' for k, v in self.units.get(u.removesuffix('.service'), {}).items()) for u in args[:args.index('-p')])
        if self.wait and 'hermes-0.service' in args: began, go = self.wait; self.wait = None; began.set(); go.wait(10)      # a slow answer: what it read is what was true before
        return said

    def ask(self, verb, address, body=None):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.server_address[1], timeout=20)
        c.request(verb, address, body and json.dumps(body), {'Host': 'localhost', **({'Content-Type': 'application/json'} if body else {})})
        r = c.getresponse(); out = r.status, json.loads(r.read()); c.close(); return out
    def job(self, name='hermes-0'): return next(j['state'] for j in self.ask('GET', '/api/state')[1]['jobs'] if j['job'] == name)

    def grow_old(self): turn, at, answer = a.TASKS_SEEN.last; a.TASKS_SEEN.last = turn, at - a.TASKS_CACHE, answer

    def test_one_call_for_all_the_tasks_and_one_for_the_mode(self):
        self.job()
        self.assertEqual([x[0] for x in self.asked], ['list-unit-files', 'show', 'show'], 'the names, all the tasks, the mode')
        self.assertEqual(len([x for x in self.asked[1] if x.endswith('.service')]), 12)
        self.asked.clear(); self.job(); self.assertEqual(len(a.plugin_jobs('hermes-')), 12)
        self.assertEqual(self.asked, [], 'a page that opens and its sections ask once')

    def test_it_is_read_again_once_it_is_old(self):
        self.assertEqual(self.job(), 'ok'); self.units['hermes-0'] = BAD
        self.assertEqual(self.job(), 'ok'); self.assertLessEqual(a.TASKS_CACHE, 10)
        self.grow_old()
        self.assertEqual(self.job(), 'failed')

    def test_every_post_ends_it(self):
        for address, body in (('api/run', {'job': 'hermes-1'}), ('api/freeze', {'job': 'hermes-1'}), ('api/thaw', {'job': 'hermes-1'}), ('api/known', {'job': 'hermes-1', 'on': False}),
                              ('api/today', {'reset': True}), ('api/mode', {'to': 'game'}), ('api/watch/fix', {'id': 'media'}), ('api/demo/deploy', {'go': True})):
            with self.subTest(address):
                self.units['hermes-0'] = WELL; a.forget_tasks(); self.assertEqual(self.job(), 'ok')
                self.units['hermes-0'] = BAD; self.assertEqual(self.job(), 'ok', 'from memory'); self.ask('POST', '/' + address, body)
                self.assertEqual(self.job(), 'failed')

    def test_a_restart_by_argus_himself_ends_it(self):
        self.job(); self.units['hermes-0'] = BAD; a.watch_restart('hermes-0'); self.assertEqual(self.job(), 'failed')

    def test_a_reading_under_way_when_something_is_done_is_not_kept(self):
        self.wait = began, go = threading.Event(), threading.Event(); seen = []
        t = threading.Thread(target=lambda: seen.append(self.job())); t.start(); self.assertTrue(began.wait(10))
        self.units['hermes-0'] = BAD; self.ask('POST', '/api/today', {'reset': True})
        self.assertEqual((self.job(), t.is_alive()), ('failed', True), 'who asks after it is read again, and does not wait for the old one')
        go.set(); t.join(10); self.assertEqual((seen, self.job()), (['ok'], 'failed'))

    def slow(self, seconds):
        real = a.read_tasks; self.addCleanup(setattr, a, 'read_tasks', real); began = []
        def read(): began.append(1); time.sleep(seconds); return real()
        a.read_tasks = read; return began

    def test_a_slow_systemctl_is_asked_once_and_who_can_wait_gets_what_it_says(self):
        began, got = self.slow(1.5), []; self.addCleanup(setattr, a, 'plugins', a.plugins); a.plugins = lambda: []
        with mock.patch.object(a.reading, 'PAGE', .3):
            ts = [threading.Thread(target=lambda: got.append(a.needs_now())), threading.Thread(target=lambda: got.append(sorted(a.tasks()) == sorted(self.units)))]; [t.start() for t in ts]
            for _ in range(3):         # three pages, each after the one before gave up; the reading is older than it is kept by then
                time.sleep(.05); self.grow_old(); said = self.ask('GET', '/api/state')[1]; self.assertEqual([x['file'] for x in said['alerts']], ['tasks'], 'a page cannot wait so long')
            [t.join(10) for t in ts]
        self.assertCountEqual(got, [([], 0), True], 'the summary has nothing to be silent about'); self.assertEqual(len(began), 1, 'one question at a time')

    def test_a_page_that_cannot_wait_gets_the_reading_before(self):
        self.job(); self.slow(1); self.units['hermes-0'] = BAD
        with mock.patch.object(a.reading, 'PAGE', .3):
            self.grow_old(); d = self.ask('GET', '/api/state')[1]
            self.assertEqual((d['alerts'], {j['state'] for j in d['jobs']}), ([], {'ok'}), 'a few seconds old, not an alarm'); self.assertEqual(a.tasks()['hermes-0'][0]['Result'], 'exit-code')
            a.forget_tasks(); self.assertEqual([x['file'] for x in self.ask('GET', '/api/state')[1]['alerts']], ['tasks'], 'never one from before something was done'); a.tasks()
            turn, at, answer = a.TASKS_SEEN.last; a.TASKS_SEEN.last = turn, at - a.reading.OLD, answer
            self.assertEqual([x['file'] for x in self.ask('GET', '/api/state')[1]['alerts']], ['tasks'], 'nor one that is too old')

    def test_the_marks_wait_for_a_slow_systemctl(self):
        self.units['hermes-0'] = BAD; self.ask('POST', '/api/known', {'job': 'hermes-0', 'on': True}); self.slow(.6)
        with mock.patch.object(a.reading, 'PAGE', .1): self.assertIn('hermes-0', a.marks_now(), 'a known failure does not buzz because systemctl is slow')

    def test_the_known_marks_look_for_themselves(self):
        self.units['hermes-0'] = BAD; self.assertTrue(self.ask('POST', '/api/known', {'job': 'hermes-0', 'on': True})[1]['ok']); self.assertEqual(self.job(), 'failed')
        self.units['hermes-0'] = WELL; self.assertEqual(a.marks_now(), {}, 'it ran well since: the next failure buzzes')
        self.assertEqual(self.job(), 'ok', 'and its card says what the marks were decided from')

    def test_a_mark_keeps_how_it_failed_now(self):
        self.units['hermes-0'] = BAD; self.job(); self.units['hermes-0'] = dict(BAD, ExecMainStatus='2')
        self.ask('POST', '/api/known', {'job': 'hermes-0', 'on': True}); self.assertIn('hermes-0', a.marks_now())

    def test_a_failed_reading_is_not_kept(self):
        real = a.read_tasks; self.addCleanup(setattr, a, 'read_tasks', real)
        def broken(): raise OSError('systemctl')
        a.read_tasks = broken; self.assertEqual(self.ask('GET', '/api/state')[1]['jobs'], []); a.read_tasks = real; self.assertEqual(self.job(), 'ok')

    def test_who_waits_for_a_reading_that_fails_gets_its_error(self):
        read, ends = [], []; self.addCleanup(setattr, a, 'read_tasks', a.read_tasks)
        def hangs(): read.append(1); time.sleep(.5); raise TimeoutError('systemctl')
        a.read_tasks = hangs; t0 = time.monotonic()
        def ask():
            try: a.tasks()
            except TimeoutError: ends.append(time.monotonic() - t0)
        ts = [threading.Thread(target=ask) for _ in range(10)]; [t.start() for t in ts]; [t.join(10) for t in ts]
        self.assertEqual((len(read), len(ends)), (1, 10)); self.assertLess(max(ends), 1.5, 'all at once, not one attempt after another')

    def test_a_systemctl_that_hangs_holds_no_page(self):
        """With modes.json set up each reader queued for a 20 s attempt of his own at the mode: a page took a minute, then none came (4.82.0)."""
        hangs = threading.Event(); self.addCleanup(hangs.set); real = self.sc
        for what, held in (('the tasks', lambda args: True), ('the mode', lambda args: 'fake-desktop-shell.service' in args)):
            def sc(*args, check=False):
                if held(args): self.asked.append(('held', *args)); hangs.wait(20); raise subprocess.TimeoutExpired('systemctl', 20)
                return real(*args, check=check)
            with self.subTest(what), mock.patch.object(a, 'sc', sc), mock.patch.object(a.reading, 'PAGE', 1):
                self.asked.clear(); a.forget_tasks(); a.modes.clear_cache(); got = []; t0 = time.monotonic()
                ts = [threading.Thread(target=lambda: got.append((self.ask('GET', '/api/state'), time.monotonic() - t0))) for _ in range(30)]
                [t.start() for t in ts]; [t.join(40) for t in ts]
                self.assertEqual([r[0] for r, _ in got], [200] * 30); self.assertLess(max(s for _, s in got), 6, 'all of them, long before a page gives up')
                self.assertEqual({r[1]['modes']['current'] for r, _ in got}, {'unknown'}, 'the mode stays on the page, and nobody makes one up')
                self.assertEqual({bool(r[1]['alerts']) for r, _ in got}, {what == 'the tasks'})
                asked = [x for x in self.asked if x[0] == 'held']; self.assertLessEqual(len(asked), 3, 'one question for everyone who waits')
                if what == 'the tasks': self.assertFalse([x for x in asked if 'fake-desktop-shell.service' in x], 'the mode is not asked for when the tasks gave no answer')


if __name__ == '__main__': unittest.main()
