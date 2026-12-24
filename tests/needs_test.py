"""One true list of what needs the owner (server/needs.py, docs/home.md "One list of needs"), without a browser:

    python3 tests/needs_test.py -v        (tests/run.sh runs it under "== needs")

  * the list itself, from a saved state (tests/fixtures/needs.json): what counts, once each, in which order, how loud
  * what the server puts into it: a failed task whose timer tries it again, plain names from tasks.json, a one-time job at work
  * the sections as the 08:00 summary asks them: a quiet one is left out, one that breaks or hangs "did not answer"
  * the summary says what the list says, and "Nothing waits for you" only when the list is empty and every part answered
  * the package: built, installed and started, with every server file in it (Linux)
The page beside the summary for the same saved state: tests/needs.test.js. Nothing outside a temporary folder is touched."""
import contextlib, copy, importlib.util, io, json, os, shutil, socket, subprocess, sys, tempfile, threading, time, types, unittest, urllib.request
from datetime import datetime, timedelta, timezone
import stand_in

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='argus-needs-test-')
STATIC, TASKS = os.path.join(TMP, 'static'), os.path.join(TMP, 'tasks.json')
os.makedirs(STATIC)
for f in (('themes', 'leafy-realm', 'theme.json'), ('web', 'index.html')): shutil.copy(os.path.join(R, *f), STATIC)
os.environ.update(HOME=TMP, USERPROFILE=TMP, ARGUS_STATIC=STATIC, ARGUS_WATCH='0', ARGUS_TASKS=TASKS, ARGUS_TASKS_CACHE='0', ARGUS_EVENTS=os.path.join(TMP, 'events.jsonl'),
                  ARGUS_PLUGINS=os.path.join(TMP, 'plugins'), ARGUS_BUNDLED=os.path.join(TMP, 'bundled'), ARGUS_SUMMARY_STATE=os.path.join(TMP, 'summary.json'))
_spec = importlib.util.spec_from_file_location('argus_ui_needs_test', os.path.join(R, 'server', 'argus_ui.py'))
a = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(a)
needs, summary = a.needs, a.summary
with open(os.path.join(R, 'tests', 'fixtures', 'needs.json'), encoding='utf-8') as f: SAVED = json.load(f)
NOW = datetime(2026, 12, 24, 8, 1, tzinfo=timezone(timedelta(hours=-7)))

def tearDownModule(): shutil.rmtree(TMP, ignore_errors=True)
def put(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f: f.write(data if isinstance(data, str) else json.dumps(data))


class TheList(unittest.TestCase):
    def setUp(self): self.state, self.said = copy.deepcopy(SAVED['state']), copy.deepcopy(SAVED['statuses'])
    def rows(self): return needs.collect(self.state, self.said)

    def test_what_counts_once_each_in_the_order_of_what_it_costs_to_leave(self):
        # not here: the known task, the alerts about tasks already listed, the warning, the read that hangs, the calm section
        self.assertEqual([(r['id'], r['level'], r['place'], r['n']) for r in self.rows()], [
            ('check-drive', 'alert', 'argus', 2), ('check-player', 'alert', 'argus', 1), ('task-hermes-posters', 'warn', 'argus', 1),
            ('task-hermes-sort', 'alert', 'argus', 1), ('alert-hermes.json', 'alert', 'argus', 1),
            ('needs-memory', 'needs', 'memory', 1), ('needs-throne', 'needs', 'throne', 2), ('needs-mail', 'needs', 'mail', 1)])
        self.assertEqual(needs.total(self.rows()), 10)

    def test_plain_words(self):
        by = {r['id']: (r['title'], r['detail']) for r in self.rows()}
        self.assertEqual(by['task-hermes-posters'], ('Film posters failed', 'Films play without them. Next try by itself: Sun 4:00 AM.'))
        self.assertEqual(by['task-hermes-sort'], ('Hermes sort failed', ''))
        self.assertEqual(by['check-drive'][0], 'The media drive is not connected')
        self.assertEqual(self.rows()[0]['also'], ['Book server'])
        self.assertEqual(by['needs-memory'], ("No word from your PC's backup for 16 days.", 'The server backed up 3 days ago.'))
        self.assertEqual(by['needs-mail'], ('2 letters wait.', 'The oldest is from Monday.'))

    def test_an_alert_opens_the_section_it_names(self):
        self.state['alerts'][0]['link'] = 'delivery'
        self.assertEqual(next(r['place'] for r in self.rows() if r['id'] == 'alert-hermes.json'), 'delivery')

    def test_nothing(self):
        self.assertEqual(needs.collect({'personas': [], 'jobs': [], 'watch': [], 'alerts': []}), [])


class Tasks(unittest.TestCase):
    """state() over stand-in units: what systemd says of each, no process started."""
    TIMER = {'LoadState': 'loaded', 'NextElapseUSecRealtime': 'Sun 2099-10-25 04:00:00 MDT'}
    RUN = {'ExecMainStartTimestamp': 'Sun 2026-12-20 04:00:00 MST', 'Result': 'success', 'ActiveState': 'inactive'}

    def setUp(self):
        self.units = {}
        self.real_sc, a.sc = a.sc, self.sc; self.addCleanup(setattr, a, 'sc', self.real_sc)
        if os.path.exists(TASKS): os.remove(TASKS)

    def sc(self, verb, *args, check=False):
        if verb == 'list-unit-files': return ''.join(f'{u}.service enabled\n' for u in self.units)
        def block(unit):
            name, _, kind = unit.rpartition('.'); u = self.units.get(name, {}); d = u.get('timer', {}) if kind == 'timer' else u
            return ''.join(f'{k}={d[k]}\n' for k in args[-1].split(',') if k in d)
        return '\n'.join(f'Id={unit}\n' + block(unit) for unit in args[:-2]) if verb == 'show' else ''

    def job(self, name): return next(j for j in a.state()['jobs'] if j['job'] == name)

    def test_a_failed_task_its_timer_tries_again_says_when(self):
        bad = dict(self.RUN, Result='exit-code', ExecMainStatus='1')
        self.units = {'hermes-posters': dict(bad, timer=self.TIMER), 'hermes-sort': dict(bad), 'hermes-stopped': dict(bad, timer={'LoadState': 'loaded'}),
                      'hermes-fine': dict(self.RUN, timer=self.TIMER)}
        self.assertEqual({j['job']: j['retry'] for j in a.state()['jobs']},
                         {'hermes-posters': 'Oct 25', 'hermes-sort': '', 'hermes-stopped': '', 'hermes-fine': ''})
        self.assertEqual({r['id']: r['level'] for r in a.state()['needs']},
                         {'task-hermes-posters': 'warn', 'task-hermes-sort': 'alert', 'task-hermes-stopped': 'alert'})

    def test_a_timer_that_counts_from_boot_tries_again_too(self):
        # OnUnitActiveSec=: systemd gives no clock time for it, only how long after the start of the computer
        real, a.time = a.time, types.SimpleNamespace(monotonic=lambda: 2 * 3600.0); self.addCleanup(setattr, a, 'time', real)
        def off(**t): return (a.next_run(t) - datetime.now() - timedelta(days=2, minutes=5)).total_seconds()
        self.assertAlmostEqual(off(NextElapseUSecRealtime='', NextElapseUSecMonotonic='2d 2h 5min 250ms'), .25, delta=2)
        self.assertAlmostEqual(off(NextElapseUSecRealtime=self.TIMER['NextElapseUSecRealtime'], NextElapseUSecMonotonic='2d 2h 5min'), 0, delta=2, msg='the first of the two')
        for never in ('infinity', '0', ''): self.assertIsNone(a.next_run({'NextElapseUSecRealtime': '', 'NextElapseUSecMonotonic': never}))
        self.units = {'hermes-taildrop': dict(self.RUN, Result='exit-code', timer={'LoadState': 'loaded', 'NextElapseUSecRealtime': '', 'NextElapseUSecMonotonic': '2h 2min'})}
        j = self.job('hermes-taildrop'); self.assertRegex(j['retry'], r'\d:\d\d [AP]M$'); self.assertEqual(j['next'], j['retry'])
        self.assertEqual([r['level'] for r in a.state()['needs']], ['warn'])

    def test_when_systemctl_fails_the_list_says_so_and_every_page_still_opens(self):
        a.sc = self.real_sc; real, a.SYSTEMCTL = a.SYSTEMCTL, stand_in.systemctl(TMP, 1); self.addCleanup(setattr, a, 'SYSTEMCTL', real)
        said = 'Argus could not read the tasks on this server.'
        srv = a.Server(('127.0.0.1', 0), a.H); self.addCleanup(srv.server_close); self.addCleanup(srv.shutdown); threading.Thread(target=srv.serve_forever, daemon=True).start()
        with contextlib.redirect_stderr(io.StringIO()) as log:
            st = a.state()
            for place in ('', 'argus', 'phone'):
                with self.subTest(place=place), urllib.request.urlopen(f'http://127.0.0.1:{srv.server_address[1]}/{place}', timeout=20) as r:
                    self.assertEqual(r.status, 200); self.assertIn(said, r.read().decode(), 'the state inside the page names it')
            rows, silent = a.needs_now()
        self.assertEqual([(r['title'], r['level'], r['place']) for r in st['needs']], [(said, 'alert', 'argus')])
        self.assertEqual(st['now'], 'The server: its tasks could not be read', 'never "calm"')
        self.assertEqual(summary.compose([], [], NOW, rows, silent)['body'], said)
        self.assertIn('the tasks could not be read', log.getvalue())

    def test_a_one_time_job_at_work_is_busy_never_always_on(self):
        on = {'ActiveState': 'active', 'Result': 'success', 'SubState': 'running'}
        for what, u, nxt, busy in (('a oneshot', dict(on, ActiveState='activating', SubState='start', Type='oneshot'), 'manual', True),
                                   ('a job from systemd-run', dict(on, Type='simple', UnitFileState='transient'), 'manual', True),
                                   ('an always-on service', dict(on, Type='simple', UnitFileState='enabled'), 'always on', False),
                                   ('a oneshot that did its work and stays active', dict(on, SubState='exited', Type='oneshot'), 'always on', False)):
            with self.subTest(what):
                self.units = {'hermes-copy': u}
                self.assertEqual(self.job('hermes-copy')['next'], nxt)
                self.assertEqual(a.state()['now'], 'The server: busy with Hermes copy' if busy else 'The server: calm')

    def test_plain_names_come_from_the_hosts_own_file(self):
        self.units = {'hermes-posters': dict(self.RUN, Result='exit-code'), 'hermes-copy': {'ActiveState': 'activating', 'Type': 'oneshot'}}
        put(TASKS, {'hermes-posters': {'title': ' Film  posters ', 'about': 'Films play without them.'}, 'hermes-copy': {'title': 'Copying films'}, 'gone': {'title': 'x'}})
        st = a.state()
        self.assertEqual([(j['title'], j['about'], j['name']) for j in st['jobs']], [('Copying films', '', 'copy'), ('Film posters', 'Films play without them.', 'posters')])
        self.assertEqual((st['needs'][0]['title'], st['needs'][0]['detail']), ('Film posters failed', 'Films play without them.'))
        self.assertEqual(st['now'], 'The server: busy with Copying films')

    def test_a_missing_or_broken_file_keeps_the_tasks_own_name(self):
        self.units = {'hermes-posters': dict(self.RUN)}
        for doc in (None, 'not json', [], {'hermes-posters': 'Film posters'}, {'hermes-posters': {'title': 3, 'about': None}}):
            with self.subTest(doc=doc):
                if doc is not None: put(TASKS, doc)
                self.assertEqual({k: self.job('hermes-posters')[k] for k in ('title', 'about', 'name')}, {'title': '', 'about': '', 'name': 'posters'})


class TheSummary(unittest.TestCase):
    """The 08:00 message, from the server's own list and the sections it asks."""
    def setUp(self):
        self.saved = {k: getattr(a, k) for k in ('state', 'plugins', 'STATUS_LIMIT', 'STATUS_WAIT')}
        self.st = {'personas': SAVED['state']['personas'], 'jobs': [], 'watch': [], 'unseen': [], 'alerts': []}; a.state = lambda reach=None: self.st
        for f in ('summary.json', 'events.jsonl'):
            if os.path.exists(os.path.join(TMP, f)): os.remove(os.path.join(TMP, f))
        self.sections = {}; a.plugins = lambda: [{'id': k, 'kind': 'server'} for k in self.sections]
    def tearDown(self):
        for k, v in self.saved.items(): setattr(a, k, v)
        for d in (a.SERVER_PLUGINS, a.STATUS_LOCKS, a.PLUGIN_DIR, a.SERVER_FAILED): d.clear()

    def section(self, pid, get):
        self.sections[pid] = get
        a.SERVER_PLUGINS[pid] = types.SimpleNamespace(get=get); a.STATUS_LOCKS[pid] = threading.Lock(); a.PLUGIN_DIR[pid] = TMP

    def sent(self): return summary.tick(now=NOW, ask=a.needs_now)

    def test_a_failed_task_is_in_the_message(self):
        self.st['jobs'] = [j for j in SAVED['state']['jobs'] if j['job'] == 'hermes-sort']
        e = self.sent()
        self.assertEqual((e['title'], e['body']), ('1 thing needs you', 'Hermes sort failed.'))

    def test_the_number_is_the_lists_number_and_the_first_three_are_named(self):
        self.st = SAVED['state']
        for pid, s in SAVED['statuses'].items(): self.section(pid, (lambda s: lambda path, q, ctx: (200, s))(s))
        e = self.sent()
        self.assertEqual(e['title'], '10 things need you')
        self.assertEqual(e['body'], 'The media drive is not connected. Media player runs, but does not answer at its web address. Film posters failed. And 6 more on Today.')
        self.assertEqual(e['url'], '', 'it opens Today, where the list is')

    def test_nothing_waits_only_when_every_part_answered(self):
        self.section('mail', lambda path, q, ctx: (200, {'line': 'No letters', 'needs': False}))
        self.assertTrue(self.sent()['body'].endswith('Nothing waits for you.')); os.remove(os.path.join(TMP, 'summary.json'))
        def broken(path, q, ctx): raise OSError('disk')
        self.section('throne', broken)
        body = self.sent()['body']
        self.assertEqual(body, '1 part did not answer, so something may wait for you.')

    def test_a_section_that_hangs_is_silent_and_holds_nobody_up(self):
        free = threading.Event(); a.STATUS_LIMIT = .3
        self.section('mail', lambda path, q, ctx: (free.wait(20), (200, {'line': 'late', 'needs': True}))[1])
        self.section('throne', lambda path, q, ctx: (200, {'line': '1 update is ready to install', 'needs': True, 'count': 1}))
        t = time.monotonic(); e = self.sent()
        self.assertLess(time.monotonic() - t, 5)
        self.assertEqual((e['title'], e['body']), ('1 thing needs you', '1 update is ready to install. 1 part did not answer, so more may wait for you.'))
        free.set(); self.assertTrue(a.STATUS_LOCKS['mail'].acquire(timeout=5), 'its thread ends with its call')

    def test_a_quiet_section_is_not_asked(self):
        asked = []
        self.section('mentor', lambda path, q, ctx: (asked.append(path), (200, {'line': '6 cards due', 'needs': True, 'count': 6}))[1])
        self.assertTrue(self.sent()['body'].endswith('Nothing waits for you.')); self.assertEqual(asked, [])

    def test_when_the_state_cannot_be_read_it_never_says_nothing(self):
        def broken(reach=None): raise OSError('systemctl')
        a.state = broken
        self.assertNotIn('Nothing waits', self.sent()['body'])

    def test_a_section_whose_get_answers_nothing_did_not_answer(self):
        self.section('mail', lambda path, q, ctx: None)
        self.assertEqual(a.section_status('mail', a.identity.YOU), {'line': None, 'needs': False, 'action': '', 'failed': True})
        self.assertNotIn('Nothing waits', self.sent()['body'])
        # an answer that says nothing, or that it needs him without saying what for: no good news either
        for said in (None, [], {}, 'all fine', {'needs': True}, {'line': '', 'needs': True, 'count': 2}):
            with self.subTest(said=said):
                self.section('mail', lambda path, q, ctx: (200, said))
                self.assertEqual(a.section_status('mail', a.identity.YOU), {'line': None, 'needs': False, 'action': '', 'failed': True})
        self.section('mail', lambda path, q, ctx: (200, {'line': None, 'needs': False}))
        self.assertNotIn('failed', a.section_status('mail', a.identity.YOU), 'nothing to say, and it says so')
        a.SERVER_PLUGINS['mail'] = types.SimpleNamespace()               # no get at all: it has nothing to say, and that is no failure
        self.assertEqual(a.section_status('mail', a.identity.YOU), {'line': None, 'needs': False, 'action': ''})

    def test_a_check_argus_could_not_look_at_is_no_good_news(self):
        a.state = self.saved['state']
        real, a.sc = a.sc, lambda *x, **kw: ''; self.addCleanup(setattr, a, 'sc', real)
        row = lambda title, works, code: {'id': title.lower(), 'title': title, 'job': '', 'mount': '', 'drive': False, 'works': works, 'code': code, 'reason': '', 'title_line': '', 'stale': False}
        rows = []; snap, a.watch.snapshot = a.watch.snapshot, lambda every=60: rows; self.addCleanup(setattr, a.watch, 'snapshot', snap)
        def sent():
            e = summary.tick(lambda: rows, NOW, a.needs_now); os.remove(os.path.join(TMP, 'summary.json')); return e['title'], e['body']
        # nothing looked at since the start, or not for a while; the look itself did not work; seen in trouble once, or between two states
        for code in ('starting', 'stale', 'cannot-look', 'error', 'unit-unknown', 'mounts-unreadable', 'pending', 'unit-between'):
            with self.subTest(code):
                rows[:] = [row('Player', None, code)]
                self.assertEqual(a.state()['unseen'], ['Player'], 'Today says it from the same answer')
                self.assertEqual(sent(), ('Argus could not check everything', '1 part did not answer, so something may wait for you.'))
                rows.append(row('Books', True, 'ok'))
                self.assertEqual(sent(), ('Argus could not check everything', 'Argus checked 1 thing all day, and nothing stopped working. 1 part did not answer, so something may wait for you.'))
        for code in ('resting', 'paused'):                 # quiet on purpose
            with self.subTest(code):
                rows[:] = [row('Player', None, code)]
                self.assertEqual(a.state()['unseen'], [])
                self.assertEqual(sent(), ('Yesterday: everything worked', 'Nothing stopped working in the last 24 hours. Nothing waits for you.'))

    def test_a_check_argus_refuses_is_on_the_list(self):
        a.state = self.saved['state']
        real, a.sc = a.sc, lambda *x, **kw: ''; self.addCleanup(setattr, a, 'sc', real)
        f = os.path.join(TMP, 'checks.json')
        self.addCleanup(setattr, a.watch, 'CHECKS', a.watch.CHECKS); a.watch.CHECKS = f
        self.addCleanup(setattr, a, 'WATCH_ON', a.WATCH_ON); a.WATCH_ON = True
        ready, a.watch.ready = a.watch.ready, lambda: True; self.addCleanup(setattr, a.watch, 'ready', ready)
        said = lambda: [r['title'] for r in a.state()['needs']]
        good = {'id': 'player', 'title': 'Media player', 'unit': 'player'}
        self.assertEqual(said(), [], 'no file: no checks, as he chose')
        put(f, {'checks': [good]}); self.assertEqual(said(), [])
        put(f, {'checks': [good, dict(good, id='books', unit='-x'), dict(good, id='player')]})
        self.assertEqual(said(), ['Argus does not check "books": bad unit name.', 'Argus does not check "player": duplicate id.'])
        self.assertNotIn('Nothing waits', self.sent()['body'])
        for broken in ('{"checks": [{"id": "player"},]}', {'cheks': [good]}, 'null'):
            with self.subTest(broken=broken): put(f, broken); t = said(); self.assertEqual(len(t), 1); self.assertRegex(t[0], r'^Argus cannot use checks\.json, so he checks nothing: ')

    def test_a_section_that_did_not_start_is_broken_and_named(self):
        for pid, name in (('gym', 'Gym'), ('mentor', 'Mentor')):         # Mentor is quiet: it never needs him
            put(os.path.join(TMP, 'plugins', pid, 'plugin.json'), {'id': pid, 'name': name, 'kind': 'server', 'agent': pid == 'mentor'})
            put(os.path.join(TMP, 'plugins', pid, 'page.js'), ''); put(os.path.join(TMP, 'plugins', pid, 'plugin.py'), 'raise ImportError("broken on purpose")')
        self.addCleanup(shutil.rmtree, os.path.join(TMP, 'plugins'))
        with contextlib.redirect_stderr(io.StringIO()): a.load_server_plugins()
        self.assertEqual(a.SERVER_FAILED, {'gym', 'mentor'})
        a.state, a.plugins = self.saved['state'], self.saved['plugins']
        real, a.sc = a.sc, lambda *x, **kw: ''; self.addCleanup(setattr, a, 'sc', real)
        e = self.sent()
        self.assertEqual((e['title'], e['body']), ('1 thing needs you', "Gym did not start, so it is not in LeafyGrove now. LeafyGrove's log says why."))
        self.assertEqual([(r['id'], r['level'], r['place']) for r in a.state()['needs']], [('alert-section-gym', 'alert', 'argus')])

    def test_the_last_sentence_survives_long_alerts(self):
        alert = 'Delivery %d is held back because the disk it goes to is almost full and ' + 'the next one needs more room than there is ' * 5
        rows = [needs.row(f'alert-{i}', 'alert', (alert % i).strip()) for i in range(5)]
        s = summary.compose([], [], NOW, rows, 1); body = a.notify.make('summary', 'x', s['title'], s['body'])['body']
        self.assertTrue(body.endswith(' And 2 more on Today. 1 part did not answer, so more may wait for you.'), body)
        self.assertRegex(body, r'^Delivery 0 is held back .*\w… Delivery 1 .*\w… Delivery 2 .*\w… And')

    def test_a_check_that_rests_is_not_said_to_work_again(self):
        ev = [a.notify.make('broke', 'player', 'x', at=NOW - timedelta(hours=2))]
        rows = [{'id': 'player', 'title': 'Media player', 'works': None}]
        self.assertEqual(summary.compose(ev, rows, NOW)['title'], 'Yesterday: 1 thing stopped working')


@unittest.skipUnless(os.name == 'posix', 'the package installs on Linux')
class Installed(unittest.TestCase):
    def test_the_built_package_installs_and_starts(self):
        # scripts/build.sh and install.sh name each server file: one left out of either stops the server at its import
        home, stub = os.path.join(TMP, 'installed'), os.path.join(TMP, 'stub'); os.makedirs(home)
        for tool in ('systemctl', 'tailscale', 'curl', 'sleep'): put(os.path.join(stub, tool), '#!/bin/sh\n' + ("echo '{\"Self\": {\"DNSName\": \"\"}}'\n" if tool == 'tailscale' else '')); os.chmod(os.path.join(stub, tool), 0o755)
        with socket.socket() as s: s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, PATH=stub + os.pathsep + env['PATH'], ARGUS_PORT=str(port), ARGUS_SUMMARY='0')
        subprocess.run(['bash', os.path.join(R, 'scripts', 'build.sh')], env=dict(env, PYTHON=sys.executable), check=True, capture_output=True)
        with open(os.path.join(R, 'VERSION')) as f: v = f.read().strip()
        subprocess.run(['bash', os.path.join(R, 'dist', f'argus-ui-{v}-leafy-realm', 'install.sh')], env=env, check=True, capture_output=True)
        with open(os.path.join(TMP, 'installed.log'), 'w+') as log:
            srv = subprocess.Popen([sys.executable, os.path.join(home, '.local', 'bin', 'argus-ui')], env=env, stdout=log, stderr=log, cwd=home)
            try:
                for _ in range(100):
                    if srv.poll() is not None: break
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/health', timeout=2) as r: self.assertEqual(json.load(r)['version'], v)
                        return
                    except OSError: time.sleep(.1)
                log.seek(0); self.fail('the installed server did not answer:\n' + log.read()[-2000:])
            finally: srv.terminate(); srv.wait(10)


if __name__ == '__main__': unittest.main()
