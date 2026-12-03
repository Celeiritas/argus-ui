"""Mnemosyne's bin (docs/mnemosyne-bin.md, 4.73.0): receive, de-duplicate, drops, proposals, verdicts,
staging and add-only publication. Synthetic files only; fake pdftotext/pdfinfo in tests/fixtures/bin/."""
import base64
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import types
import unittest

R = Path(__file__).resolve().parents[1]


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, R / rel)
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


lib = load('library', 'plugins/memory/library.py')
binmod = load('memory_bin', 'plugins/memory/bin.py')


class BinCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name); self.root = self.base / 'bin'; self.db = self.base / 'library.sqlite'
        self.n = 0
        for name in ('MAX_FILE', 'MAX_ITEMS', 'MAX_TOTAL'):
            self.addCleanup(setattr, binmod, name, getattr(binmod, name))

    def file(self, data, name='upload.bin'):
        """A file outside the bin, as an upload or drop leaves one."""
        self.n += 1
        p = self.base / f'src-{self.n}' / name; p.parent.mkdir(parents=True)
        p.write_bytes(data if isinstance(data, bytes) else data.encode('utf-8'))
        return p

    def receive(self, data, name, known=None, origin=None):
        return binmod.receive(self.root, name, self.file(data), origin or {'via': 'upload', 'device': 'phone'}, known or {})


class StoreTest(BinCase):
    def test_receive_stores_once_and_names_safely(self):
        r = self.receive(b'%PDF-1.4 test', '../../.config/x\x07.pdf')
        item = r['item']
        self.assertEqual((item['format'], item['name'], item['state'], item['size']), ('pdf', 'x.pdf', 'new', 13))
        self.assertEqual(item['sha256'], hashlib.sha256(b'%PDF-1.4 test').hexdigest())
        stored = self.root / 'items' / item['id'] / 'original.pdf'
        self.assertEqual(stored.read_bytes(), b'%PDF-1.4 test')
        self.assertRegex(item['id'], r'^\d{8}-\d{6}-' + item['sha256'][:12] + '$')
        self.assertEqual(json.loads((stored.parent / 'item.json').read_text(encoding='utf-8')), item)
        self.assertEqual(item['origin'], {'via': 'upload', 'device': 'phone', 'note': ''})
        long = self.receive(b'other bytes', 'a' * 296 + '.txt')['item']
        self.assertEqual(len(long['name']), 200)

    def test_duplicate_in_bin_and_catalog(self):
        first = self.receive(b'# Same note\n', 'note.md')['item']
        again = self.file(b'# Same note\n')
        r = binmod.receive(self.root, 'copy.md', again, {'via': 'drop'}, {})
        self.assertEqual(r, {'duplicate': {'bin': first['id']}})
        self.assertTrue(again.exists(), 'a duplicate is left where it was, for the caller')
        (self.base / 'cat.txt').write_text('Catalogued words.', encoding='utf-8')
        lib.publish(self.db, dict(schema='mnemosyne-manifest/1', complete=True, collections=['notes'], sources=[
            dict(collection='notes', key='k', title='Catalogued', kind='note', health='ready', text='cat.txt')]), self.base)
        r = self.receive(b'Catalogued words.', 'cat.txt', known=lib.known(self.db))
        self.assertEqual(r, {'duplicate': {'source': {'id': lib.source_id('notes', 'k'), 'title': 'Catalogued'}}})
        self.assertEqual(len(binmod.items(self.root)), 1)

    def test_sniff(self):
        cases = [('a.pdf', b'%PDF-1.7', 'pdf'), ('a.pdf', b'<html>', 'other'), ('a.md', b'# x', 'md'),
                 ('a.markdown', b'x', 'md'), ('a.TXT', b'x', 'txt'), ('a.zip', b'PK\x03\x04', 'other'),
                 ('a.EPUB', b'PK\x03\x04', 'epub'), ('a.docx', b'PK\x03\x04', 'docx'), ('a.docx', b'%PDF-', 'other'),
                 ('noext', b'%PDF-', 'other')]
        for name, head, want in cases:
            with self.subTest(name=name, head=head): self.assertEqual(binmod.sniff(name, head), want)

    def test_other_formats_are_kept_without_a_suffix(self):
        item = self.receive(b'PK\x03\x04zip', 'bundle.zip')['item']
        self.assertEqual(item['format'], 'other')
        self.assertTrue((self.root / 'items' / item['id'] / 'original').is_file())

    def test_limits(self):
        binmod.MAX_FILE = 10
        with self.assertRaisesRegex(ValueError, '^That file is larger than 64 MB.$'): self.receive(b'x' * 11, 'big.txt')
        binmod.MAX_FILE = 64 * 1024 * 1024; binmod.MAX_ITEMS = 1
        self.receive(b'one', 'one.txt')
        with self.assertRaisesRegex(ValueError, '^The bin is full: approve, reject or keep what is in it first.$'):
            self.receive(b'two', 'two.txt')
        binmod.MAX_ITEMS = 5000; binmod.MAX_TOTAL = 4
        with self.assertRaisesRegex(ValueError, 'full'): self.receive(b'three', 'three.txt')

    def test_items_newest_first_and_by_state(self):
        a = self.receive(b'a', 'a.txt')['item']; time.sleep(1.1); b = self.receive(b'b', 'b.txt')['item']
        self.assertEqual([i['id'] for i in binmod.items(self.root)], [b['id'], a['id']])
        self.assertEqual(binmod.items(self.root)[0]['proposal'], None)
        self.assertEqual(binmod.items(self.root, 'published'), [])
        self.assertEqual(binmod.usage(self.root), {'items': 2, 'bytes': 2, 'full': False})

    def test_drops_settle_and_sidecar(self):
        drop = self.root / 'drop'; drop.mkdir(parents=True)
        (drop / 'paper.md').write_text('# Dropped\n', encoding='utf-8')
        (drop / 'paper.md.origin.json').write_text(json.dumps({'device': 'laptop', 'note': 'from class'}), encoding='utf-8')
        (drop / '.hidden.md').write_text('x', encoding='utf-8'); (drop / 'half.md.part').write_text('x', encoding='utf-8')
        now = time.time()
        self.assertEqual(binmod.ingest_drops(self.root, {}, now), dict(taken=0, duplicates=0, waiting=1, full=False))
        old = now - 120
        for f in drop.iterdir(): os.utime(f, (old, old))
        self.assertEqual(binmod.ingest_drops(self.root, {}, now), dict(taken=1, duplicates=0, waiting=0, full=False))
        item = binmod.items(self.root)[0]
        self.assertEqual(item['origin'], {'via': 'drop', 'device': 'laptop', 'note': 'from class'})
        self.assertTrue((self.root / 'items' / item['id'] / 'origin.json').is_file())
        self.assertEqual(sorted(p.name for p in drop.iterdir()), ['.hidden.md', 'half.md.part'])

    def test_drop_duplicate_is_set_aside_not_deleted(self):
        self.receive(b'# Twice\n', 'twice.md')
        drop = self.root / 'drop'; (drop / 'twice.md').write_bytes(b'# Twice\n')
        old = time.time() - 120; os.utime(drop / 'twice.md', (old, old))
        self.assertEqual(binmod.ingest_drops(self.root, {})['duplicates'], 1)
        kept = list((drop / '.duplicates').iterdir())
        self.assertEqual(len(kept), 1); self.assertEqual(kept[0].read_bytes(), b'# Twice\n')


def sort(**kw):
    p = dict(action='add', collection='haptics', title='Glove study', kind='paper', sorter='claude', reason='A haptics paper.')
    p.update(kw); return p


class ProposalTest(BinCase):
    def test_propose_validates(self):
        item = self.receive(b'%PDF-1.4 x', 'glove.pdf')['item']
        bad = [sort(kind='poem'), sort(url='http://example.org/x'), sort(sorter='a/b'), sort(sorter=''),
               sort(title='t' * 501), sort(collection=''), sort(reason=''), sort(action='publish'),
               sort(duplicate_of='abc')]
        for p in bad:
            with self.subTest(p=p), self.assertRaises(ValueError): binmod.propose(self.root, item['id'], p)
        other = self.receive(b'PK\x03\x04zip', 'bundle.zip')['item']
        with self.assertRaisesRegex(ValueError, '^This kind of file cannot be published yet.$'):
            binmod.propose(self.root, other['id'], sort())
        self.assertEqual(binmod.propose(self.root, other['id'], dict(action='keep', sorter='codex', reason='Unsorted archive.'))['state'], 'proposed')
        with self.assertRaisesRegex(ValueError, 'not in the bin'): binmod.propose(self.root, '../x', sort())

    def test_propose_defaults(self):
        item = self.receive(b'%PDF-1.4 y', 'y.pdf')['item']
        out = binmod.propose(self.root, item['id'], sort(url='https://example.org/paper'))
        p = out['proposal']
        self.assertEqual((out['state'], p['key'], p['authorship'], p['url'], p['duplicate_of']),
                         ('proposed', 'bin/' + item['sha256'][:16], 'unknown', 'https://example.org/paper', ''))
        self.assertIn('proposed_at', p)

    def test_decide_flow(self):
        item = self.receive(b'# A note\n', 'a.md')['item']
        with self.assertRaisesRegex(ValueError, '^Sort it before approving.$'): binmod.decide(self.root, item['id'], 'approve')
        binmod.propose(self.root, item['id'], dict(action='reject', sorter='claude', reason='Build log.'))
        with self.assertRaisesRegex(ValueError, 'Sort it'): binmod.decide(self.root, item['id'], 'approve')
        binmod.propose(self.root, item['id'], sort(kind='note', title='A note'))
        out = binmod.decide(self.root, item['id'], 'approve')
        self.assertEqual((out['state'], out['decision']['verdict']), ('approved', 'approve'))
        out = binmod.decide(self.root, item['id'], 'reject')
        self.assertEqual(out['state'], 'rejected')
        self.assertTrue((self.root / 'items' / item['id'] / 'original.md').is_file(), 'a rejected item keeps its bytes')
        self.assertEqual(binmod.decide(self.root, item['id'], 'keep')['state'], 'kept')
        with self.assertRaises(ValueError): binmod.decide(self.root, item['id'], 'publish')

    def test_propose_refused_when_approved_or_published(self):
        item = self.receive(b'# B\n', 'b.md')['item']
        binmod.propose(self.root, item['id'], sort(kind='note')); binmod.decide(self.root, item['id'], 'approve')
        with self.assertRaisesRegex(ValueError, '^Approved: reject or keep it first.$'): binmod.propose(self.root, item['id'], sort())
        d = self.root / 'items' / item['id']; it = json.loads((d / 'item.json').read_text(encoding='utf-8'))
        (d / 'item.json').write_text(json.dumps(dict(it, state='published')), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '^Already published.$'): binmod.propose(self.root, item['id'], sort())
        with self.assertRaisesRegex(ValueError, '^Already published.$'): binmod.decide(self.root, item['id'], 'reject')


FAKES = R / 'tests' / 'fixtures' / 'bin'
WORDS = 'Tactile timing and accuracy in gloves. '


def pdf(pages):
    """A test 'PDF' the fake tools understand: %PDF-1.4, a newline, a JSON list of page texts."""
    return b'%PDF-1.4\n' + json.dumps(pages).encode('utf-8')


class StagingTest(BinCase):
    def setUp(self):
        super().setUp()
        self.addCleanup(binmod.TOOL_OVERRIDE.clear)
        binmod.TOOL_OVERRIDE.update(pdftotext=[sys.executable, str(FAKES / 'fake-pdftotext')],
                                    pdfinfo=[sys.executable, str(FAKES / 'fake-pdfinfo')])
        self.originals = self.base / 'originals'; self.backups = self.base / 'backups'

    def approve(self, data, name, **kw):
        item = self.receive(data, name)['item']
        binmod.propose(self.root, item['id'], sort(**kw)); binmod.decide(self.root, item['id'], 'approve')
        return item

    def stage(self, data, name):
        item = self.receive(data, name)['item']
        return binmod.extract(self.root / 'items' / item['id'], item, self.base / 'out'), item

    def test_stage_md_ready_and_damaged(self):
        rec, item = self.stage(b'# Glove notes\n\nTactile timing.\n', 'n.md')
        self.assertEqual((rec['health'], rec['file_format'], rec['page_scheme']), ('ready', 'md', 'none'))
        self.assertEqual((self.base / 'out' / rec['text']).read_bytes(), b'# Glove notes\n\nTactile timing.\n')
        for data, name in ((b'bad \xff bytes', 'b.txt'), (b'bell \x07 here', 'c.md')):
            rec, _ = self.stage(data, name)
            self.assertEqual((rec['health'], rec['diagnostic']), ('suspect', 'Damaged characters in extraction'))
            self.assertNotIn('text', rec)
        rec, _ = self.stage(b'   \n', 'blank.md')
        self.assertEqual(rec['health'], 'suspect'); self.assertIn('Very little extracted text', rec['diagnostic'])

    def test_stage_pdf_with_fake_tools(self):
        rec, item = self.stage(pdf([WORDS * 3] * 3), 'glove.pdf')
        self.assertEqual((rec['health'], rec['page_scheme'], rec['physical_pages']), ('ready', 'pdf', 3))
        self.assertEqual((rec['original'], rec['original_sha256']), ('bin/' + item['sha256'] + '.pdf', item['sha256']))
        self.assertEqual((self.base / 'out' / rec['text']).read_text(encoding='utf-8').count('\f'), 3)

    def test_stage_pdf_scan_suspect(self):
        rec, _ = self.stage(pdf(['', ' ', '']), 'scan.pdf')
        self.assertEqual(rec['health'], 'suspect'); self.assertIn('Very little extracted text', rec['diagnostic'])
        self.assertNotIn('text', rec); self.assertTrue(rec['original'], 'a held PDF still keeps its original')

    def test_stage_pdf_without_tool_pending(self):
        binmod.TOOL_OVERRIDE['pdftotext'] = [str(self.base / 'missing-tool')]
        rec, _ = self.stage(pdf([WORDS * 3]), 'x.pdf')
        self.assertEqual((rec['health'], rec['diagnostic']), ('pending', 'No PDF text extractor on this server.'))

    def test_stage_pdf_broken_failed(self):
        rec, _ = self.stage(b'%PDF-1.4 not the test format', 'broken.pdf')
        self.assertEqual((rec['health'], rec['diagnostic']), ('failed', 'PDF text extraction failed.'))

    def research_catalog(self):
        (self.base / 'old.txt').write_text('An older research note.', encoding='utf-8')
        lib.publish(self.db, dict(schema='mnemosyne-manifest/1', complete=True, collections=['research'], sources=[
            dict(collection='research', key='a', title='Old A', kind='note', health='ready', text='old.txt'),
            dict(collection='research', key='b', title='Old B', kind='note', health='ready', text='old.txt')]), self.base)

    def test_review_publish_additive(self):
        self.research_catalog()
        md = self.approve(b'# Fresh\n\nHaptic gloves arrived today.\n', 'fresh.md', collection='research', kind='note', title='Fresh')
        paper = self.approve(pdf([WORDS * 4] * 2), 'paper.pdf', collection='new-topic', title='Glove paper')
        r = binmod.review(self.root, self.db)
        self.assertEqual((r['counts']['added'], r['counts']['retired'], r['remaining']), (2, 0, 0))
        self.assertEqual({i['id'] for i in r['items']}, {md['id'], paper['id']})
        out = binmod.publish(self.root, self.db, self.originals, self.backups, r['plan'])
        self.assertEqual((out['published'], out['searchable'], out['held']), (2, 2, 0))
        self.assertTrue(Path(out['backup']).is_file())
        self.assertEqual(lib.catalog(self.db)['total'], 4)
        self.assertEqual(sorted(s['source_key'] for s in lib.catalog(self.db, collection='research')['sources']), ['a', 'b', 'bin/' + md['sha256'][:16]])
        self.assertEqual(lib.search(self.db, 'arrived', 'note')['passages'][0]['title'], 'Fresh')
        self.assertTrue((self.originals / 'bin' / (paper['sha256'] + '.pdf')).is_file())
        done = {i['id']: i for i in binmod.items(self.root)}
        self.assertEqual(done[md['id']]['state'], 'published')
        self.assertEqual(done[md['id']]['published']['id'], lib.source_id('research', 'bin/' + md['sha256'][:16]))
        name, raw = lib.original_file(self.db, self.originals, done[paper['id']]['published']['id'])
        self.assertEqual(raw, pdf([WORDS * 4] * 2))

    def test_first_publish_creates_the_catalog(self):
        self.approve(b'# First\n', 'first.md', kind='note', title='First')
        out = binmod.publish(self.root, self.db, self.originals, self.backups, binmod.review(self.root, self.db)['plan'])
        self.assertEqual((out['published'], out['backup']), (1, None)); self.assertEqual(lib.catalog(self.db)['total'], 1)

    def test_publish_stale_plan(self):
        self.research_catalog()
        item = self.approve(b'# Stale\n', 'stale.md', collection='research', kind='note', title='Stale')
        plan = binmod.review(self.root, self.db)['plan']
        (self.base / 'other.txt').write_text('Someone else published first.', encoding='utf-8')
        m = dict(schema='mnemosyne-manifest/1', complete=False, mode='add', collections=['research'], sources=[
            dict(collection='research', key='c', title='C', kind='note', health='ready', text='other.txt')])
        lib.publish_additions(self.db, m, self.base, lib.review_additions(self.db, m, self.base)['plan'], self.base / 'b1')
        with self.assertRaisesRegex(ValueError, 'review again'):
            binmod.publish(self.root, self.db, self.originals, self.backups, plan)
        self.assertEqual(binmod.items(self.root)[0]['state'], 'approved'); self.assertEqual(lib.catalog(self.db)['total'], 3)
        with self.assertRaisesRegex(ValueError, '^Review again.$'):
            binmod.publish(self.root, self.db, self.originals, self.backups, 'f' * 64)

    def test_review_caps_25(self):
        for n in range(27): self.approve(f'# Note {n}\n'.encode(), f'n{n}.md', kind='note', title=f'Note {n}')
        r = binmod.review(self.root, self.db)
        self.assertEqual((len(r['items']), r['remaining']), (25, 2))

    def test_review_needs_something_approved(self):
        with self.assertRaisesRegex(ValueError, '^Nothing is approved yet.$'): binmod.review(self.root, self.db)

    def test_two_approved_items_with_one_key(self):
        self.approve(b'# One\n', 'one.md', kind='note', key='same', title='One')
        self.approve(b'# Two\n', 'two.md', kind='note', key='same', title='Two')
        with self.assertRaisesRegex(ValueError, 'share'): binmod.review(self.root, self.db)


plugin = load('memory_plugin_for_bin', 'plugins/memory/plugin.py')


def b64(raw): return base64.b64encode(raw).decode('ascii')


class RoutesTest(BinCase):
    def setUp(self):
        super().setUp()
        self.ctx = types.SimpleNamespace(data_dir=str(self.base), theme_dir=str(self.base))
        self.root = self.base / 'bin'          # bin.location(ctx) for this ctx
        self.db = self.base / 'library.sqlite'

    def chunk(self, data, index, size, upload='', name='paper.md'):
        return dict(upload=upload, name=name, size=size, index=index, data=b64(data), device='phone')

    def test_upload_in_chunks(self):
        raw = b'# Uploaded in pieces\n' * 3; parts = [raw[:20], raw[20:40], raw[40:]]
        r = binmod.upload_chunk(self.root, self.chunk(parts[0], 0, len(raw)), {})
        self.assertEqual(r['received'], 20); self.assertRegex(r['upload'], '^[0-9a-f]{32}$')
        r = binmod.upload_chunk(self.root, self.chunk(parts[1], 1, len(raw), r['upload']), {})
        r = binmod.upload_chunk(self.root, self.chunk(parts[2], 2, len(raw), r['upload']), {})
        self.assertTrue(r['done']); self.assertEqual(r['msg'], 'Added paper.md to the bin.')
        self.assertEqual((self.root / 'items' / r['item']['id'] / 'original.md').read_bytes(), raw)
        self.assertEqual(r['item']['origin'], {'via': 'upload', 'device': 'phone', 'note': ''})
        self.assertEqual(list((self.root / 'uploads').iterdir()), [])
        again = binmod.upload_chunk(self.root, self.chunk(raw, 0, len(raw)), {})
        self.assertEqual((again['done'], again['msg']), (True, 'Already in the bin.'))
        self.assertEqual(list((self.root / 'uploads').iterdir()), [], 'a duplicate upload leaves no part behind')

    def test_upload_cut_off_then_again(self):
        raw = b'# Cut off\n' * 4; now = time.time()
        first = binmod.upload_chunk(self.root, self.chunk(raw[:10], 0, len(raw)), {}, now)
        code, out = plugin.post('library/bin/upload', self.chunk(raw[20:], 2, len(raw), first['upload']), self.ctx)
        self.assertEqual((code, out['msg']), (400, 'Send the file again from the start.'))
        bad = [dict(self.chunk(raw, 0, len(raw)), data='***'), dict(self.chunk(raw, 0, 3)), dict(self.chunk(raw, 0, len(raw)), index='0'),
               dict(self.chunk(raw[:10], 1, len(raw), 'f' * 32))]
        for body in bad:
            with self.subTest(body=body), self.assertRaises(ValueError): binmod.upload_chunk(self.root, body, {}, now)
        done = binmod.upload_chunk(self.root, self.chunk(raw, 0, len(raw)), {}, now)
        self.assertTrue(done['done'])
        self.assertTrue((self.root / 'uploads' / (first['upload'] + '.part')).exists())
        binmod.upload_chunk(self.root, self.chunk(b'x', 0, 1, name='late.md'), {}, now + 3601)
        self.assertFalse((self.root / 'uploads' / (first['upload'] + '.part')).exists(), 'an hour-old part is removed')

    def test_upload_too_big_or_empty(self):
        binmod.MAX_FILE = 10
        with self.assertRaisesRegex(ValueError, '64 MB'): binmod.upload_chunk(self.root, self.chunk(b'x' * 5, 0, 11), {})
        with self.assertRaises(ValueError): binmod.upload_chunk(self.root, self.chunk(b'', 0, 0), {})

    def test_bin_routes(self):
        drop = self.root / 'drop'; drop.mkdir(parents=True)
        (drop / 'idea.md').write_bytes(b'# Idea\n\nBoss phases and tactile cues.\n')
        old = time.time() - 120; os.utime(drop / 'idea.md', (old, old))
        code, view = plugin.get('library/bin', {}, self.ctx)
        self.assertEqual(code, 200); self.assertEqual(view['drops']['taken'], 1)
        self.assertEqual((view['counts']['new'], view['usage']['items'], view['collections']), (1, 1, []))
        item = view['items'][0]
        binmod.propose(self.root, item['id'], sort(kind='note', title='Idea', collection='ideas'))
        self.assertEqual(plugin.post('library/bin/decide', {'id': item['id'], 'verdict': 'approve'}, self.ctx)[1]['state'], 'approved')
        code, r = plugin.post('library/bin/review', {}, self.ctx)
        self.assertEqual((code, r['counts']['added']), (200, 1))
        self.assertEqual(plugin.post('library/bin/publish', {'plan': 'nope'}, self.ctx), (400, {'msg': 'Review again.'}))
        code, out = plugin.post('library/bin/publish', {'plan': r['plan']}, self.ctx)
        self.assertEqual((code, out['published'], out['backup']), (200, 1, None))
        self.assertEqual(plugin.get('library/bin', {}, self.ctx)[1]['collections'], [{'collection': 'ideas', 'sources': 1, 'searchable': 1}])
        self.assertEqual(plugin.post('library/bin/decide', 'not an object', self.ctx)[0], 400)
        self.assertEqual(plugin.post('library/bin/review', {}, self.ctx), (400, {'msg': 'Nothing is approved yet.'}))

    def test_plugin_allows_a_chunk(self):
        manifest = json.loads((R / 'plugins' / 'memory' / 'plugin.json').read_text(encoding='utf-8'))
        body = json.dumps(self.chunk(b'x' * binmod.CHUNK, 0, binmod.CHUNK))
        self.assertGreaterEqual(manifest['max_body'], len(body.encode('utf-8')))
        self.assertEqual(manifest['version'], '1.5.0')


class CliTest(BinCase):
    def cli(self, *args):
        import subprocess
        p = subprocess.run([sys.executable, str(R / 'plugins' / 'memory' / 'bin_cli.py'), '--bin', str(self.root), '--db', str(self.db), *args],
                           capture_output=True, text=True, encoding='utf-8', timeout=60)
        return p.returncode, (json.loads(p.stdout) if p.returncode == 0 else p.stderr)

    def test_cli_list_propose_show_text(self):
        item = self.receive(b'# Field notes\n\nGlove timing felt late.\n', 'field.md')['item']
        code, out = self.cli('list', '--state', 'new')
        self.assertEqual((code, [i['id'] for i in out['items']]), (0, [item['id']]))
        code, out = self.cli('text', item['id'], '--chars', '12')
        self.assertEqual((code, out['health'], out['text']), (0, 'ready', '# Field note'))
        code, out = self.cli('propose', item['id'], '--action', 'add', '--collection', 'field-notes', '--title', 'Field notes',
                             '--kind', 'note', '--sorter', 'codex', '--reason', 'Own notes from a test session.')
        self.assertEqual((code, out['state'], out['proposal']['sorter']), (0, 'proposed', 'codex'))
        code, out = self.cli('show', item['id'])
        self.assertEqual((code, out['proposal']['collection']), (0, 'field-notes'))
        code, err = self.cli('propose', item['id'], '--action', 'add', '--collection', 'x', '--title', 'y', '--kind', 'poem', '--sorter', 'c', '--reason', 'r')
        self.assertEqual(code, 2)
        code, out = self.cli('collections'); self.assertEqual((code, out), (0, {'collections': []}))
        code, out = self.cli('search', 'glove', 'timing'); self.assertEqual((code, out['passages']), (0, []))
        code, err = self.cli('show', '20990101-000000-000000000000'); self.assertEqual(code, 2); self.assertIn('not in the bin', err)

    def test_cli_has_no_decide_or_publish(self):
        for cmd in ('decide', 'publish', 'review', 'approve'):
            with self.subTest(cmd=cmd): self.assertEqual(self.cli(cmd)[0], 2)

    def test_cli_drop_then_ingest(self):
        src = self.file(b'# From an agent\n', 'agent-report.md')
        code, out = self.cli('drop', str(src), '--device', 'pc', '--note', 'hub report')
        self.assertEqual((code, out['dropped']), (0, 'agent-report.md'))
        self.assertTrue(src.exists(), 'drop copies; the agent keeps its file')
        code, out = self.cli('drop', str(src), '--device', 'pc', '--note', 'hub report'); self.assertEqual(out['dropped'], 'agent-report-2.md')
        for f in (self.root / 'drop').iterdir():
            old = time.time() - 120; os.utime(f, (old, old))
        r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['duplicates']), (1, 1))
        item = binmod.items(self.root)[0]
        self.assertEqual(item['origin'], {'via': 'drop', 'device': 'pc', 'note': 'hub report'})


if __name__ == '__main__': unittest.main()
