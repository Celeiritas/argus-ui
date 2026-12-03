"""Mnemosyne's bin (docs/mnemosyne-bin.md, 4.73.0): receive, de-duplicate, drops, proposals, verdicts,
staging and add-only publication. Synthetic files only; fake pdftotext/pdfinfo in tests/fixtures/bin/."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import time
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


if __name__ == '__main__': unittest.main()
