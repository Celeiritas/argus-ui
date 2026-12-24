"""Medusa's record (frozen.json) when it can't be used, 4.74.3. No browser; runs on any OS.

    python3 tests/frozen_test.py -v        (tests/run.sh runs it under "== frozen")

A freeze writes the whole record back, so reading a broken file as "nothing frozen" used to let the next freeze replace
every other paused task's way back. Now:
  * a missing file is nothing frozen, as before; a good one is read as before
  * a file that is not JSON, or not {task: record}, shows as nothing frozen (the page keeps working) and is logged once
  * freeze, thaw and run (the bolt) refuse with a plain reason and leave the file exactly as it was
The server module is imported in this process with a temporary registry and the fake systemctl (tests/fixtures/)."""
import contextlib, io, json, os, shutil, sys, tempfile, unittest

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix='frozen-test-')
shutil.copytree(os.path.join(R, 'tests', 'fixtures'), os.path.join(TMP, 'fx'))
os.makedirs(os.path.join(TMP, 'static')); os.makedirs(os.path.join(TMP, 'reg'))
shutil.copy(os.path.join(R, 'themes', 'leafy-realm', 'theme.json'), os.path.join(TMP, 'static', 'theme.json'))
os.environ.update(HOME=os.path.join(TMP, 'home'), USERPROFILE=os.path.join(TMP, 'home'), ARGUS_REGISTRY=os.path.join(TMP, 'reg'),
                  ARGUS_STATIC=os.path.join(TMP, 'static'), ARGUS_SYSTEMCTL=os.path.join(TMP, 'fx', 'fake_systemctl.py'))
os.environ.pop('ARGUS_SERVE_UID', None)
sys.path.insert(0, os.path.join(R, 'server'))
with contextlib.redirect_stderr(io.StringIO()): import argus_ui as a   # noqa: E402

TASK = 'hermes-sort'
BROKEN = ['{"hermes-mail": {"timer": true', '[]', '"hermes-sort"', 'null', '{"hermes-mail": "yes"}', '[' * 100000]


class Frozen(unittest.TestCase):
    def setUp(self):
        a._frozen_told.clear()
        if os.path.exists(a.FROZEN): os.remove(a.FROZEN)
        self.units = os.path.join(TMP, 'fx', 'units.json')
        with open(self.units, encoding='utf-8') as f: self.saved_units = f.read()

    def tearDown(self):
        with open(self.units, 'w', encoding='utf-8') as f: f.write(self.saved_units)

    def put(self, text):
        with open(a.FROZEN, 'w', encoding='utf-8') as f: f.write(text)

    def quiet(self, fn, *args):
        err = io.StringIO()
        with contextlib.redirect_stderr(err): r = fn(*args)
        return r, err.getvalue()

    def test_no_file_is_nothing_frozen(self):
        self.assertEqual(a.frozen(), {}); self.assertEqual(a.frozen(strict=True), {})

    def test_freeze_then_thaw_still_works(self):
        self.assertIn(TASK, a.units())
        self.assertEqual(a.freeze(TASK), (True, 'frozen'))
        self.assertIn(TASK, a.frozen(strict=True))
        self.assertEqual(a.bolt(TASK), (False, 'frozen - thaw it first'))
        self.assertEqual(a.thaw(TASK), (True, 'thawed'))
        self.assertEqual(a.frozen(), {})

    def test_a_broken_file_shows_nothing_frozen_and_is_logged_once(self):
        for text in BROKEN:
            with self.subTest(text=text[:30]):
                a._frozen_told.clear(); self.put(text)
                fz, err = self.quiet(a.frozen)
                self.assertEqual(fz, {})
                self.assertIn('cannot use', err)
                self.assertEqual(self.quiet(a.frozen)[1], '', 'the same file is logged only once')
                self.assertIs(a.info(TASK, fz, a.read_tasks())['state'] == 'frozen', False)

    def test_freeze_thaw_and_run_refuse_and_keep_the_file(self):
        for text in BROKEN:
            self.put(text)
            for power in (a.freeze, a.thaw, a.bolt):
                with self.subTest(text=text[:30], power=power.__name__):
                    (ok, msg), _ = self.quiet(power, TASK)
                    self.assertFalse(ok)
                    self.assertIn("can't be read, so nothing was changed", msg)
                    with open(a.FROZEN, encoding='utf-8') as f: self.assertEqual(f.read(), text, 'the record is untouched')


if __name__ == '__main__':
    try: unittest.main()
    finally: shutil.rmtree(TMP, ignore_errors=True)
