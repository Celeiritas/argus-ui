"""The weather for the scene (server/sky.py), 4.74.3. No browser and no network: fetch() is replaced.

    python3 tests/sky_test.py -v        (tests/run.sh runs it under "== sky")

  * a damaged cache file (not JSON, not an object, an "at" that is not a number) is fetched again, never a crash;
    before 4.74.3 an "at" like "soon" made every api/sky request fail until the file was deleted by hand
  * a fresh cache is used without fetching; a failed fetch keeps the last reading, marked stale
  * each answer is a copy, so a refresh in another request can't change it while it is turned into JSON"""
import json, os, sys, tempfile, time, unittest

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, 'server'))
import sky  # noqa: E402

READING = {'sky': 'rain', 'desc': 'Light rain', 'is_day': True, 'temp': 48, 'unit': 'F', 'precip': .6, 'clouds': 90,
           'wind': 14, 'south': False, 'source': 'Open-Meteo'}


class Sky(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.cache = os.path.join(self.tmp.name, 'cache', 'sky.json')
        self.old = sky.CACHE, sky.fetch, os.environ.get('ARGUS_WEATHER')
        sky.CACHE = self.cache; sky._mem.clear(); os.environ['ARGUS_WEATHER'] = '40,-111'
        self.fetches = 0
        def fetch(loc):
            self.fetches += 1
            if self.fail: raise OSError('no network')
            return dict(READING, at=int(time.time()))
        self.fail = False; sky.fetch = fetch

    def tearDown(self):
        sky.CACHE, sky.fetch = self.old[0], self.old[1]; sky._mem.clear()
        if self.old[2] is None: os.environ.pop('ARGUS_WEATHER', None)
        else: os.environ['ARGUS_WEATHER'] = self.old[2]

    def put(self, text):
        os.makedirs(os.path.dirname(self.cache), exist_ok=True)
        with open(self.cache, 'w', encoding='utf-8') as f: f.write(text)

    def test_a_damaged_cache_is_fetched_again(self):
        for text in ('{"at": "soon", "sky": "rain"}', '{"at": null}', '{"at": true}', '[1, 2]', '"rain"', 'null', '{"sky":', '[' * 100000):
            with self.subTest(text=text[:30]):
                sky._mem.clear(); self.put(text); n = self.fetches
                w = sky.current()
                self.assertEqual(w['sky'], 'rain'); self.assertEqual(self.fetches, n + 1)
                with open(self.cache, encoding='utf-8') as f: self.assertIsInstance(json.load(f)['at'], int, 'the cache is rewritten')

    def test_a_fresh_cache_is_used_without_fetching(self):
        self.put(json.dumps(dict(READING, sky='snow', at=time.time())))
        self.assertEqual(sky.current()['sky'], 'snow'); self.assertEqual(self.fetches, 0)

    def test_a_failed_fetch_keeps_the_last_reading(self):
        self.put(json.dumps(dict(READING, at=time.time() - sky.TTL - 5)))
        self.fail = True
        w = sky.current()
        self.assertEqual((w['sky'], w.get('stale')), ('rain', True))
        sky._mem.clear(); os.remove(self.cache)
        self.assertEqual(sky.current(), {'sky': None, 'reason': 'weather unavailable'})

    def test_each_answer_is_a_copy(self):
        w = sky.current(); w['sky'] = 'changed'
        self.assertEqual(sky.current()['sky'], 'rain')
        self.assertIsNot(sky.current(), sky._mem)


if __name__ == '__main__':
    unittest.main()
