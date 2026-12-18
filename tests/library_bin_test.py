"""Mnemosyne's bin (docs/mnemosyne-bin.md, 4.73.0): receive, de-duplicate, drops, proposals, verdicts,
staging and add-only publication. Synthetic files only; fake pdftotext/pdfinfo in tests/fixtures/bin/."""
import base64
import errno
import hashlib
import io
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest import mock
import zipfile
import zlib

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

    def seen(self, item_id):
        """The ref of the proposal on the owner's screen: the one on disk now ('' when not sorted)."""
        f = self.root / 'items' / item_id / 'proposal.json'
        return json.loads(f.read_text(encoding='utf-8'))['ref'] if f.exists() else ''

    def decide(self, item_id, verdict):
        return binmod.decide(self.root, item_id, verdict, self.seen(item_id))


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
        self.assertEqual(binmod.ingest_drops(self.root, {}, now), dict(taken=0, duplicates=0, waiting=1, set_aside=0, stuck=0, full=False, disk=False))
        old = now - 120
        for f in drop.iterdir(): os.utime(f, (old, old))
        self.assertEqual(binmod.ingest_drops(self.root, {}, now), dict(taken=1, duplicates=0, waiting=0, set_aside=0, stuck=0, full=False, disk=False))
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

    def settle(self, *files):
        old = time.time() - 120
        link_safe = {'follow_symlinks': False} if os.utime in os.supports_follow_symlinks else {}
        for f in files: os.utime(f, (old, old), **link_safe)

    def test_two_ingests_at_once_take_each_drop_once(self):
        # review finding 4: the page's two GETs (or the page and the CLI) ingesting together made empty item folders
        drop = binmod.ensure(self.root) / 'drop'
        for n in range(30): (drop / f'd{n}.md').write_bytes(f'# drop {n}\n'.encode() * 500)
        self.settle(*drop.iterdir())
        errors = []
        def go():
            try: binmod.ingest_drops(self.root, {})
            except Exception as e: errors.append(repr(e))
        threads = [threading.Thread(target=go) for _ in range(3)]
        for t in threads: t.start()
        for t in threads: t.join()
        self.assertEqual(errors, [])
        self.assertEqual([d.name for d in (self.root / 'items').iterdir() if not (d / 'item.json').exists()], [])
        shas = [i['sha256'] for i in binmod.items(self.root)]
        self.assertEqual((len(shas), len(set(shas))), (30, 30))

    def test_an_unreadable_drop_is_set_aside_and_the_rest_taken(self):
        # review finding 5: one file the server cannot read broke every GET library/bin and CLI list
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'locked.md').write_bytes(b'# Locked\n'); (drop / 'fine.md').write_bytes(b'# Fine\n')
        self.settle(*drop.iterdir())
        real = binmod._sha256
        def sha(path):      # as open() raises it: with the file's name, so the bin knows the drop is at fault
            if Path(path).name == 'locked.md': raise PermissionError(13, 'Permission denied', str(path))
            return real(path)
        with mock.patch.object(binmod, '_sha256', sha): r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['set_aside']), (1, 1))
        self.assertEqual([i['name'] for i in binmod.items(self.root)], ['fine.md'])
        self.assertEqual([f.name.split('-', 1)[1] for f in (drop / '.unreadable').iterdir()], ['locked.md'])
        self.assertEqual(binmod.ingest_drops(self.root, {})['set_aside'], 0, 'set aside once, not counted again')

    def test_a_link_in_drop_is_set_aside_never_followed(self):
        # review finding 6: a symbolic link was followed and the link itself moved into items/
        drop = binmod.ensure(self.root) / 'drop'
        secret = self.base / 'secret.txt'; secret.write_text('PRIVATE', encoding='utf-8')
        try: os.symlink(secret, drop / 'innocent.md')
        except (OSError, NotImplementedError) as e: self.skipTest(f'no symbolic links here: {e}')
        self.settle(drop / 'innocent.md', secret)
        r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['set_aside']), (0, 1))
        self.assertEqual(binmod.items(self.root), [])
        kept = list((drop / '.links').iterdir())
        self.assertEqual(len(kept), 1); self.assertTrue(kept[0].is_symlink())
        self.assertEqual(secret.read_text(encoding='utf-8'), 'PRIVATE')

    def test_a_hard_linked_drop_is_copied(self):
        # review finding 6: a file with a second name outside the bin could change after the bin hashed it
        drop = binmod.ensure(self.root) / 'drop'
        outside = self.base / 'outside.md'; outside.write_bytes(b'# Shared bytes\n')
        try: os.link(outside, drop / 'linked.md')
        except (OSError, NotImplementedError) as e: self.skipTest(f'no hard links here: {e}')
        self.settle(drop / 'linked.md')
        self.assertEqual(binmod.ingest_drops(self.root, {})['taken'], 1)
        item = binmod.items(self.root)[0]; stored = self.root / 'items' / item['id'] / 'original.md'
        self.assertFalse(os.path.samefile(stored, outside), 'the bin keeps its own copy')
        self.assertFalse((drop / 'linked.md').exists()); self.assertTrue(outside.exists())
        outside.write_bytes(b'# Changed later\n')
        self.assertEqual(stored.read_bytes(), b'# Shared bytes\n')
        self.assertEqual([f.name for f in drop.iterdir()], [])

    def test_a_too_large_drop_and_its_sidecar_are_set_aside(self):
        drop = binmod.ensure(self.root) / 'drop'; binmod.MAX_FILE = 4
        (drop / 'big.md').write_bytes(b'# too big\n'); (drop / 'big.md.origin.json').write_text('{"device": "pc"}', encoding='utf-8')
        self.settle(*drop.iterdir())
        self.assertEqual(binmod.ingest_drops(self.root, {})['set_aside'], 1)
        self.assertEqual(sorted(f.name.split('-', 1)[1] for f in (drop / '.too-large').iterdir()), ['big.md', 'big.md.origin.json'])

    # --- round-2 code review (b1fe2fd) ------------------------------------------------------------------------------
    def test_a_sidecar_is_never_followed_waited_on_or_read_whole(self):
        # finding 2: a link, a FIFO or a huge sidecar was followed, blocked the GET under the bin lock, or was read whole
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'big-side.md').write_bytes(b'# Big sidecar\n')
        (drop / 'big-side.md.origin.json').write_text(json.dumps({'device': 'pc', 'note': 'x' * 5000}), encoding='utf-8')
        (drop / 'list-side.md').write_bytes(b'# A list, not an object\n'); (drop / 'list-side.md.origin.json').write_text('[1]', encoding='utf-8')
        names = ['big-side.md', 'list-side.md']
        secret = self.base / 'secret.json'; secret.write_text('{"device": "PRIVATE"}', encoding='utf-8')
        try: os.symlink(secret, drop / 'link-side.md.origin.json'); (drop / 'link-side.md').write_bytes(b'# Linked sidecar\n'); names.append('link-side.md')
        except (OSError, NotImplementedError): pass        # no symbolic links here (Windows without the right): CI runs it
        if hasattr(os, 'mkfifo'):
            os.mkfifo(drop / 'fifo-side.md.origin.json'); (drop / 'fifo-side.md').write_bytes(b'# FIFO sidecar\n'); names.append('fifo-side.md')
        self.settle(*drop.iterdir())
        done = []
        t = threading.Thread(target=lambda: done.append(binmod.ingest_drops(self.root, {})), daemon=True); t.start(); t.join(10)
        self.assertFalse(t.is_alive(), 'a sidecar never makes the bin wait')
        self.assertEqual((done[0]['taken'], done[0]['set_aside']), (len(names), 0))
        items = {i['name']: i for i in binmod.items(self.root)}
        self.assertEqual(sorted(items), sorted(names))
        for name in names:
            with self.subTest(name=name):
                self.assertEqual(items[name]['origin'], {'via': 'drop', 'device': '', 'note': ''}, 'taken without the sidecar')
                self.assertFalse((self.root / 'items' / items[name]['id'] / 'origin.json').exists())
        aside = sorted(f.name.split('-', 1)[1] for f in (drop / '.unreadable').iterdir())
        self.assertEqual(aside, sorted(n + '.origin.json' for n in names))
        self.assertEqual(secret.read_text(encoding='utf-8'), '{"device": "PRIVATE"}')

    def test_a_too_large_hard_link_is_set_aside_before_any_copy(self):
        # finding 3: a hard-linked drop was copied in full before the size check (a huge one filled the disk first)
        drop = binmod.ensure(self.root) / 'drop'; binmod.MAX_FILE = 4
        outside = self.base / 'outside.md'; outside.write_bytes(b'# Too big to copy\n')
        try: os.link(outside, drop / 'huge.md')
        except (OSError, NotImplementedError) as e: self.skipTest(f'no hard links here: {e}')
        self.settle(drop / 'huge.md')
        with mock.patch.object(binmod.shutil, 'copyfile', side_effect=AssertionError('copied')) as copy:
            r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['set_aside'], copy.call_count), (1, 0))
        self.assertEqual([f.name.split('-', 1)[1] for f in (drop / '.too-large').iterdir()], ['huge.md'])

    def test_a_drop_that_fails_for_another_reason_stays_and_is_counted(self):
        # finding 6: any ValueError went to .too-large, and a failure writing into the bin went to .unreadable
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'fine.md').write_bytes(b'# Fine\n'); self.settle(drop / 'fine.md')
        def broken(): raise ValueError('The catalog could not be read.')
        r = binmod.ingest_drops(self.root, broken)
        self.assertEqual((r['taken'], r['set_aside'], r['stuck']), (0, 0, 1))
        self.assertEqual(sorted(f.name for f in drop.iterdir()), ['fine.md'], 'left in place, not filed as too large')
        real = binmod._write_json
        def write(path, obj):           # the bin's own folder refuses: the drop is readable and must not be called unreadable
            if Path(path).name == 'item.json': raise PermissionError(13, 'Permission denied', str(path))
            return real(path, obj)
        with mock.patch.object(binmod, '_write_json', write): r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['set_aside'], r['stuck']), (0, 0, 1))
        self.assertEqual(sorted(f.name for f in drop.iterdir()), ['fine.md'])
        self.assertEqual([d for d in (self.root / 'items').iterdir()], [], 'no half-made item')
        self.assertEqual(binmod.ingest_drops(self.root, {})['taken'], 1, 'the next pass takes it')

    def test_names_that_are_not_utf8_are_kept_readable(self):
        # finding 6: a lone surrogate (a non-UTF-8 name on disk, or \ud800 in JSON) failed item.json and filed a fine note as too large
        self.assertEqual(binmod.clean_name('old\udcff zip.md'), 'old� zip.md')
        self.assertEqual(binmod._text('pc\ud800', 60), 'pc�')
        item = self.receive(b'# Old name\n', 'old\udcffname.md', origin={'via': 'upload', 'device': 'pc\ud800'})['item']
        self.assertEqual((item['name'], item['origin']['device']), ('old�name.md', 'pc�'))
        self.assertEqual(json.loads((self.root / 'items' / item['id'] / 'item.json').read_text(encoding='utf-8'))['name'], 'old�name.md')
        r = binmod.upload_chunk(self.root, dict(upload='', name='bad\ud800.md', size=4, index=0, data=b64(b'# Up'), device='x'), {})
        self.assertEqual(r['msg'], 'Added bad�.md to the bin.')

    def test_set_aside_never_writes_over_an_earlier_file(self):
        drop = binmod.ensure(self.root) / 'drop'; now = time.time()
        for body in (b'first', b'second', b'third'):
            (drop / 'same.md').write_bytes(body); binmod._set_aside(drop / 'same.md', drop / '.duplicates', now)
        kept = {f.name: f.read_bytes() for f in (drop / '.duplicates').iterdir()}
        self.assertEqual(sorted(kept.values()), [b'first', b'second', b'third'])
        self.assertEqual(sorted(n.split('-', 1)[1] for n in kept), ['same.md'] * 3)

    def test_a_copy_left_by_a_crash_is_cleaned(self):
        drop = binmod.ensure(self.root) / 'drop'; (drop / '.taking-0123456789abcdef').write_bytes(b'half a copy')
        binmod.ingest_drops(self.root, {})
        self.assertEqual(list(drop.iterdir()), [])

    # --- round-3 code review (7e768ff) ------------------------------------------------------------------------------
    def test_a_full_disk_leaves_drops_waiting_and_the_bin_listed(self):
        # finding 1: ENOSPC while taking a drop made every GET library/bin and CLI list fail for as long as it sat there
        drop = binmod.ensure(self.root) / 'drop'
        self.receive(b'# Already in\n', 'in.md')
        (drop / 'a.md').write_bytes(b'# A\n'); (drop / 'b.md').write_bytes(b'# B\n'); self.settle(*drop.iterdir())
        real = binmod._write_json
        def write(path, obj):
            if Path(path).name == 'item.json': raise OSError(errno.ENOSPC, 'No space left on device', str(path))
            return real(path, obj)
        with mock.patch.object(binmod, '_write_json', write): r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['stuck'], r['set_aside'], r['disk']), (0, 1, 0, True))
        self.assertEqual(sorted(f.name for f in drop.iterdir()), ['a.md', 'b.md'], 'both wait in the drop folder')
        self.assertEqual([i['name'] for i in binmod.items(self.root)], ['in.md'], 'no half-made item; the bin still lists')
        r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['disk']), (2, False), 'with room again, the next pass takes them')

    def test_a_full_disk_while_copying_a_hard_link_is_not_a_crash(self):
        drop = binmod.ensure(self.root) / 'drop'
        outside = self.base / 'outside.md'; outside.write_bytes(b'# Shared\n')
        try: os.link(outside, drop / 'linked.md')
        except (OSError, NotImplementedError) as e: self.skipTest(f'no hard links here: {e}')
        self.settle(drop / 'linked.md')
        with mock.patch.object(binmod.shutil, 'copyfile', side_effect=OSError(errno.ENOSPC, 'No space left on device')):
            r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['stuck'], r['disk']), (1, True))
        self.assertEqual([f.name for f in drop.iterdir()], ['linked.md'])

    def test_a_deeply_nested_or_bom_sidecar(self):
        # finding 2: 4 KB of "[" raised RecursionError on Windows, past _sidecar; nit: PowerShell 5 writes a BOM
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'deep.md').write_bytes(b'# Deep\n'); (drop / 'deep.md.origin.json').write_text('[' * 4000, encoding='utf-8')
        (drop / 'bom.md').write_bytes(b'# BOM\n'); (drop / 'bom.md.origin.json').write_bytes(b'\xef\xbb\xbf{"device": "pc", "note": "ps5"}')
        self.settle(*drop.iterdir())
        real = json.loads
        def loads(raw, *a, **k):        # Linux allows deeper nesting than Windows: make it fail the way Windows does
            if raw.startswith('['): raise RecursionError('maximum recursion depth exceeded')
            return real(raw, *a, **k)
        with mock.patch.object(binmod.json, 'loads', loads): r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['taken'], r['stuck']), (2, 0))
        items = {i['name']: i for i in binmod.items(self.root)}
        self.assertEqual(items['bom.md']['origin'], {'via': 'drop', 'device': 'pc', 'note': 'ps5'})
        self.assertEqual(items['deep.md']['origin'], {'via': 'drop', 'device': '', 'note': ''})
        self.assertEqual([f.name.split('-', 1)[1] for f in (drop / '.unreadable').iterdir()], ['deep.md.origin.json'])
        self.assertEqual(binmod._sidecar(self.file('[' * 4000, 'real.origin.json'))[1], 'bad', 'without the mock too')

    def test_too_many_open_files_is_not_the_drops_fault(self):
        # finding 3: EMFILE carries the drop's name, and a good drop went to .unreadable for good
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'good.md').write_bytes(b'# Good\n'); self.settle(drop / 'good.md')
        def sha(path): raise OSError(errno.EMFILE, 'Too many open files', str(path))
        with mock.patch.object(binmod, '_sha256', sha): r = binmod.ingest_drops(self.root, {})
        self.assertEqual((r['set_aside'], r['stuck'], r['disk']), (0, 1, False))
        self.assertEqual([f.name for f in drop.iterdir()], ['good.md'])
        self.assertEqual(binmod.ingest_drops(self.root, {})['taken'], 1)

    def test_a_drop_and_its_sidecar_keep_one_prefix(self):
        # nit: each name got its own suffix, so a pair could split across two earlier set-asides
        drop = binmod.ensure(self.root) / 'drop'; aside = drop / '.duplicates'; now = 1796366005
        aside.mkdir(); (aside / f'{now}-x.md').write_bytes(b'earlier')
        (drop / 'x.md').write_bytes(b'later'); (drop / 'x.md.origin.json').write_text('{}', encoding='utf-8')
        binmod._aside(drop / 'x.md', drop / 'x.md.origin.json', aside, now)
        self.assertEqual(sorted(f.name for f in aside.iterdir()), [f'{now}-x.md', f'{now}.2-x.md', f'{now}.2-x.md.origin.json'])

    def test_a_sidecar_that_vanishes_after_the_take_is_not_an_error(self):
        drop = binmod.ensure(self.root) / 'drop'
        (drop / 'v.md').write_bytes(b'# V\n'); (drop / 'v.md.origin.json').write_text('{"device": "pc"}', encoding='utf-8')
        self.settle(*drop.iterdir())
        real = os.replace
        def replace(a, b):
            if str(a).endswith('.origin.json'): raise FileNotFoundError(errno.ENOENT, 'gone', str(a))
            return real(a, b)
        with mock.patch.object(binmod.os, 'replace', replace): r = binmod.ingest_drops(self.root, {})
        self.assertEqual(r['taken'], 1)

    def test_a_proposal_from_an_argv_that_was_not_utf8(self):
        item = self.receive(b'# Argv\n', 'argv.md')['item']
        out = binmod.propose(self.root, item['id'], sort(kind='note', reason='from a Latin-1 shell \udce9t\u00e9', title='Caf\udce9'))
        self.assertEqual((out['proposal']['reason'], out['proposal']['title']), ('from a Latin-1 shell \ufffdt\u00e9', 'Caf\ufffd'))
        self.assertEqual([f.name for f in (self.root / 'items' / item['id']).iterdir() if f.name.endswith('.tmp')], [])

    def test_known_is_asked_only_for_a_settled_drop(self):
        calls = []
        def known(): calls.append(1); return {}
        binmod.ingest_drops(self.root, known)
        self.assertEqual(calls, [], 'an empty drop folder reads nothing from the catalog')
        drop = self.root / 'drop'; (drop / 'a.md').write_bytes(b'# A\n'); (drop / 'b.md').write_bytes(b'# B\n')
        self.settle(*drop.iterdir())
        binmod.ingest_drops(self.root, known)
        self.assertEqual(calls, [1], 'asked once for the whole pass')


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
        with self.assertRaisesRegex(ValueError, '^Sort it before approving.$'): self.decide(item['id'], 'approve')
        binmod.propose(self.root, item['id'], dict(action='reject', sorter='claude', reason='Build log.'))
        with self.assertRaisesRegex(ValueError, 'Sort it'): self.decide(item['id'], 'approve')
        binmod.propose(self.root, item['id'], sort(kind='note', title='A note'))
        out = self.decide(item['id'], 'approve')
        self.assertEqual((out['state'], out['decision']['verdict']), ('approved', 'approve'))
        out = self.decide(item['id'], 'reject')
        self.assertEqual(out['state'], 'rejected')
        self.assertTrue((self.root / 'items' / item['id'] / 'original.md').is_file(), 'a rejected item keeps its bytes')
        self.assertEqual(self.decide(item['id'], 'keep')['state'], 'kept')
        self.assertEqual(self.decide(item['id'], 'approve')['state'], 'approved', 'a kept add can still be approved')
        with self.assertRaises(ValueError): self.decide(item['id'], 'publish')

    def test_propose_refused_when_approved_or_published(self):
        item = self.receive(b'# B\n', 'b.md')['item']
        binmod.propose(self.root, item['id'], sort(kind='note')); self.decide(item['id'], 'approve')
        with self.assertRaisesRegex(ValueError, '^Approved: reject or keep it first.$'): binmod.propose(self.root, item['id'], sort())
        d = self.root / 'items' / item['id']; it = json.loads((d / 'item.json').read_text(encoding='utf-8'))
        (d / 'item.json').write_text(json.dumps(dict(it, state='published')), encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '^Already published.$'): binmod.propose(self.root, item['id'], sort())
        with self.assertRaisesRegex(ValueError, '^Already published.$'): self.decide(item['id'], 'reject')

    def test_approve_names_the_proposal_the_owner_saw(self):
        # review finding 1: a re-sort between page load and Approve was approved unseen
        item = self.receive(b'# Note one\n', 'one.md')['item']
        binmod.propose(self.root, item['id'], sort(kind='note', title='What the owner saw'))
        seen = self.seen(item['id'])
        binmod.propose(self.root, item['id'], sort(kind='note', title='Swapped by a sorter', collection='elsewhere'))
        with self.assertRaisesRegex(ValueError, '^The sorter changed its suggestion'):
            binmod.decide(self.root, item['id'], 'approve', seen)
        self.assertEqual(binmod.items(self.root)[0]['state'], 'proposed')
        for wrong in (None, '', 'f' * 16):
            with self.subTest(seen=wrong), self.assertRaisesRegex(ValueError, 'changed its suggestion'):
                binmod.decide(self.root, item['id'], 'reject', wrong)
        out = self.decide(item['id'], 'approve')
        self.assertEqual((out['state'], out['proposal']['title'], out['decision']['proposal']), ('approved', 'Swapped by a sorter', self.seen(item['id'])))

    def test_undo_puts_back_the_state_before_the_last_verdict(self):
        item = self.receive(b'# Undo\n', 'u.md')['item']
        self.assertEqual(self.decide(item['id'], 'reject')['state'], 'rejected')
        self.assertEqual(self.decide(item['id'], 'undo')['state'], 'new')
        with self.assertRaisesRegex(ValueError, '^That can no longer be undone.$'): self.decide(item['id'], 'undo')
        binmod.propose(self.root, item['id'], sort(kind='note'))
        self.decide(item['id'], 'approve'); self.decide(item['id'], 'keep')
        self.assertEqual(self.decide(item['id'], 'undo')['state'], 'approved')
        self.decide(item['id'], 'reject')
        binmod.propose(self.root, item['id'], sort(kind='note', title='Re-sorted while rejected'))
        with self.assertRaisesRegex(ValueError, 'no longer be undone'): self.decide(item['id'], 'undo')
        self.assertEqual(binmod.items(self.root)[0]['state'], 'proposed')


FAKES = R / 'tests' / 'fixtures' / 'bin'
WORDS = 'Tactile timing and accuracy in gloves. '


def damaged_epub():
    """An EPUB whose container.xml deflate stream has a reserved block type: zipfile raises zlib.error."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), b'application/epub+zip')
        info = zipfile.ZipInfo('META-INF/container.xml'); info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, b'<container>' + b'x' * 400 + b'</container>')
    raw = bytearray(buf.getvalue()); header = raw.find(b'PK\x03\x04', 1)
    raw[header + 30 + len('META-INF/container.xml')] = 0x07
    return bytes(raw)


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
        binmod.propose(self.root, item['id'], sort(**kw)); self.decide(item['id'], 'approve')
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

    def test_published_but_not_recorded_says_so_and_heals(self):
        # round-2 finding 4: a failure after the catalog took them answered "Nothing was changed" while it had changed
        self.research_catalog()
        item = self.approve(b'# Recorded later\n\nThe disk filled at the last step.\n', 'late.md', collection='research', kind='note', title='Late')
        plan = binmod.review(self.root, self.db)['plan']
        with mock.patch.object(binmod.library, 'source', side_effect=OSError(errno.ENOSPC, 'No space left on device')):
            with self.assertRaisesRegex(ValueError, '^Published to the library, but the bin could not mark them as published'):
                binmod.publish(self.root, self.db, self.originals, self.backups, plan)
        self.assertEqual((binmod.items(self.root)[0]['state'], lib.catalog(self.db)['total']), ('approved', 3))
        again = binmod.review(self.root, self.db)          # what the message asks for: Publish approved again
        self.assertEqual([i['action'] for i in again['items']], ['unchanged'])
        out = binmod.publish(self.root, self.db, self.originals, self.backups, again['plan'])
        self.assertEqual((out['published'], lib.catalog(self.db)['total']), (1, 3))
        self.assertEqual(binmod.items(self.root)[0]['state'], 'published')
        self.assertEqual(binmod.items(self.root)[0]['published']['id'], lib.source_id('research', 'bin/' + item['sha256'][:16]))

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
        with self.assertRaisesRegex(ValueError, '^Review again.$'):       # the library's own words are not shown raw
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

    def test_publish_refuses_a_review_of_an_older_proposal(self):
        # review finding 1: reject, re-sort and approve in another tab let an old review publish the old proposal
        item = self.approve(b'# Note two\n\nwords words\n', 'two.md', kind='note', title='Old title', collection='old')
        plan = binmod.review(self.root, self.db)['plan']
        self.decide(item['id'], 'reject')
        binmod.propose(self.root, item['id'], sort(kind='note', title='New title', collection='new'))
        self.decide(item['id'], 'approve')
        with self.assertRaisesRegex(ValueError, '^Review again.$'):
            binmod.publish(self.root, self.db, self.originals, self.backups, plan)
        self.assertFalse(self.db.exists(), 'nothing was published')
        r = binmod.review(self.root, self.db)
        self.assertEqual([(i['collection'], i['title'], i['kind']) for i in r['items']], [('new', 'New title', 'note')])
        binmod.publish(self.root, self.db, self.originals, self.backups, r['plan'])
        self.assertEqual([s['title'] for s in lib.catalog(self.db)['sources']], ['New title'])

    def test_a_stale_review_copies_no_originals(self):
        self.research_catalog()
        self.approve(pdf([WORDS * 4] * 2), 'paper.pdf', collection='research', title='Glove paper')
        plan = binmod.review(self.root, self.db)['plan']
        (self.base / 'other.txt').write_text('Someone else published first.', encoding='utf-8')
        m = dict(schema='mnemosyne-manifest/1', complete=False, mode='add', collections=['research'], sources=[
            dict(collection='research', key='c', title='C', kind='note', health='ready', text='other.txt')])
        lib.publish_additions(self.db, m, self.base, lib.review_additions(self.db, m, self.base)['plan'], self.base / 'b1')
        with self.assertRaisesRegex(ValueError, '^Review again.$'):
            binmod.publish(self.root, self.db, self.originals, self.backups, plan)
        self.assertFalse(self.originals.exists(), 'no orphan original')

    def test_a_reused_key_cannot_hold_a_searchable_source(self):
        # review finding 2: a sorter's --key of a ready source turned it into a held one, and the page said nothing
        self.research_catalog()
        self.approve(b'   \n', 'blank.md', collection='research', key='a', kind='note', title='Something else')
        with self.assertRaisesRegex(ValueError, '^blank.md would replace "Old A", which is searchable, with text that is not'):
            binmod.review(self.root, self.db)
        self.assertEqual(len(lib.search(self.db, 'older')['passages']), 2, 'still searchable')

    def test_review_names_the_source_an_item_updates(self):
        self.research_catalog()
        self.approve(b'# Newer A\n\nA newer research note.\n', 'a2.md', collection='research', key='a', kind='note', title='A, newer')
        self.approve(b'# Fresh\n', 'fresh.md', collection='research', kind='note', title='Fresh')
        r = binmod.review(self.root, self.db)
        self.assertEqual({i['name']: (i['action'], i['previous_title']) for i in r['items']},
                         {'a2.md': ('changed', 'Old A'), 'fresh.md': ('added', None)})

    def test_a_damaged_archive_is_held_not_a_crash(self):
        # review finding 3: one damaged EPUB (zlib.error) made every review a 500 and crashed the CLI's text
        item = self.approve(damaged_epub(), 'book.epub', kind='book', title='Book')
        r = binmod.review(self.root, self.db)
        self.assertEqual(r['items'][0]['health'], 'suspect')
        self.assertIn('EPUB container could not be read', r['items'][0]['diagnostic'])
        rec = binmod.extract(self.root / 'items' / item['id'], item, self.base / 'out')
        self.assertEqual(rec['health'], 'suspect')
        def boom(*a): raise zlib.error('Error -3 while decompressing data')
        with mock.patch.object(binmod, '_epub', boom): rec = binmod.extract(self.root / 'items' / item['id'], item, self.base / 'out2')
        self.assertEqual((rec['health'], rec['diagnostic']), ('suspect', 'The file could not be read; it may be damaged.'))
        def full(*a): raise OSError(errno.ENOSPC, 'No space left on device')
        with mock.patch.object(binmod, '_epub', full), self.assertRaises(OSError):
            binmod.extract(self.root / 'items' / item['id'], item, self.base / 'out3')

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
        self.assertEqual(plugin.post('library/bin/decide', {'id': item['id'], 'verdict': 'approve', 'seen': self.seen(item['id'])}, self.ctx)[1]['state'], 'approved')
        code, r = plugin.post('library/bin/review', {}, self.ctx)
        self.assertEqual((code, r['counts']['added']), (200, 1))
        self.assertEqual(plugin.post('library/bin/publish', {'plan': 'nope'}, self.ctx), (400, {'msg': 'Review again.'}))
        code, out = plugin.post('library/bin/publish', {'plan': r['plan']}, self.ctx)
        self.assertEqual((code, out['published'], out['backup']), (200, 1, None))
        self.assertEqual(plugin.get('library/bin', {}, self.ctx)[1]['collections'], [{'collection': 'ideas', 'sources': 1, 'searchable': 1}])
        self.assertEqual(plugin.post('library/bin/decide', 'not an object', self.ctx)[0], 400)
        self.assertEqual(plugin.post('library/bin/review', {}, self.ctx), (400, {'msg': 'Nothing is approved yet.'}))

    def test_upload_refusals_say_whether_to_send_again(self):
        # review finding 8: a final refusal (too big, empty, full) is not retried; a cut-off upload is
        raw = b'# Cut off\n' * 4
        first = binmod.upload_chunk(self.root, self.chunk(raw[:10], 0, len(raw)), {})
        self.assertEqual(plugin.post('library/bin/upload', self.chunk(raw[20:], 2, len(raw), first['upload']), self.ctx),
                         (400, {'msg': 'Send the file again from the start.', 'again': True}))
        self.addCleanup(setattr, plugin.binbox, 'MAX_FILE', plugin.binbox.MAX_FILE); plugin.binbox.MAX_FILE = 10   # the plugin's own copy
        self.assertEqual(plugin.post('library/bin/upload', self.chunk(b'x', 0, 11), self.ctx), (400, {'msg': 'That file is larger than 64 MB.'}))

    def test_an_upload_lives_an_hour_after_its_last_chunk(self):
        raw = b'# Slow\n' * 4; now = time.time(); up = self.root / 'uploads'
        r = binmod.upload_chunk(self.root, self.chunk(raw[:8], 0, len(raw)), {}, now)
        r = binmod.upload_chunk(self.root, self.chunk(raw[8:16], 1, len(raw), r['upload']), {}, now + 3000)
        binmod.upload_chunk(self.root, self.chunk(b'y', 0, 1, name='other.md'), {}, now + 3700)
        self.assertTrue((up / (r['upload'] + '.part')).exists(), 'still within the hour after its last chunk')
        orphan = up / ('a' * 32 + '.part'); orphan.write_bytes(b'left behind'); old = now - 4000; os.utime(orphan, (old, old))
        binmod.upload_chunk(self.root, self.chunk(b'z', 0, 1, name='third.md'), {}, now)
        self.assertFalse(orphan.exists(), 'a part without its record goes after an hour')

    def test_unfinished_uploads_are_bounded(self):
        # 4.74.5: at most UPLOADS_OPEN unfinished uploads are kept (a new one drops the oldest, which must start again), and
        # the size every kept one says it will reach counts against the bin's room, so parts cannot fill the disk past it
        now = time.time(); up = self.root / 'uploads'; n = binmod.UPLOADS_OPEN
        first = [binmod.upload_chunk(self.root, self.chunk(b'p', 0, 100, name=f'p{i}.md'), {}, now + i)['upload'] for i in range(n)]
        self.assertEqual(len(list(up.glob('*.part'))), n)
        late = binmod.upload_chunk(self.root, self.chunk(b'q', 0, 100, name='late.md'), {}, now + n)['upload']
        self.assertEqual(len(list(up.glob('*.part'))), n, 'still at most UPLOADS_OPEN parts')
        self.assertFalse((up / (first[0] + '.part')).exists(), 'the oldest made room')
        with self.assertRaises(binmod.Again): binmod.upload_chunk(self.root, self.chunk(b'p', 1, 100, first[0]), {}, now + n)
        self.assertEqual(binmod.upload_chunk(self.root, self.chunk(b'q', 1, 100, late), {}, now + n)['received'], 2)
        binmod.MAX_TOTAL = 100 * (n - 1) + 50             # the n - 1 kept beside a new one say 100 bytes each; 100 more do not fit
        kept = sorted(up.glob('*.part'))
        with self.assertRaisesRegex(ValueError, 'full'): binmod.upload_chunk(self.root, self.chunk(b'r', 0, 100, name='r.md'), {}, now + n)
        self.assertEqual(sorted(up.glob('*.part')), kept, 'a refused upload drops nothing')
        self.assertEqual(binmod.upload_chunk(self.root, self.chunk(b'r', 0, 40, name='s.md'), {}, now + n)['received'], 1)

    def test_the_view_shows_every_item_waiting_for_the_owner(self):
        # review finding 7, and round 2 finding 5: only closed items (rejected, published) are capped; every new,
        # proposed, approved or kept one is shown, however many newer closed ones pile up
        self.addCleanup(setattr, plugin, 'BIN_SHOWN', plugin.BIN_SHOWN); plugin.BIN_SHOWN = 3
        old = [self.receive(f'# Old {n}\n', f'old{n}.md')['item'] for n in range(4)]
        for it in old[:2]: binmod.propose(self.root, it['id'], sort(kind='note'))
        self.decide(old[0]['id'], 'approve'); self.decide(old[2]['id'], 'keep')     # approved, proposed, kept, new
        time.sleep(1.1)
        for n in range(4): self.decide(self.receive(f'# New {n}\n', f'new{n}.md')['item']['id'], 'reject')
        code, view = plugin.get('library/bin', {}, self.ctx)
        self.assertEqual(code, 200)
        names = [i['name'] for i in view['items']]
        self.assertEqual((len(names), view['hidden']), (7, 1))
        self.assertTrue({'old0.md', 'old1.md', 'old2.md', 'old3.md'} <= set(names), names)
        self.assertEqual(view['counts']['rejected'], 4)

    def test_decide_route_needs_what_the_owner_saw(self):
        item = self.receive(b'# Route\n', 'r.md')['item']; binmod.propose(self.root, item['id'], sort(kind='note'))
        code, out = plugin.post('library/bin/decide', {'id': item['id'], 'verdict': 'approve'}, self.ctx)
        self.assertEqual(code, 400); self.assertIn('changed its suggestion', out['msg'])
        code, out = plugin.post('library/bin/decide', {'id': item['id'], 'verdict': 'approve', 'seen': self.seen(item['id'])}, self.ctx)
        self.assertEqual((code, out['state']), (200, 'approved'))
        code, out = plugin.post('library/bin/decide', {'id': item['id'], 'verdict': 'undo', 'seen': self.seen(item['id'])}, self.ctx)
        self.assertEqual((code, out['state']), (200, 'proposed'))

    def test_plugin_allows_a_chunk(self):
        manifest = json.loads((R / 'plugins' / 'memory' / 'plugin.json').read_text(encoding='utf-8'))
        body = json.dumps(self.chunk(b'x' * binmod.CHUNK, 0, binmod.CHUNK))
        self.assertGreaterEqual(manifest['max_body'], len(body.encode('utf-8')))
        self.assertEqual(manifest['version'], '1.6.4')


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

    def test_cli_text_of_a_damaged_file(self):
        item = self.receive(damaged_epub(), 'book.epub')['item']
        code, out = self.cli('text', item['id'])
        self.assertEqual((code, out['health']), (0, 'suspect'))

    def test_cli_drop_of_a_dot_name_is_taken(self):
        code, out = self.cli('drop', str(self.file(b'# Dot\n', '.notes.md')))
        self.assertEqual((code, out['dropped']), (0, 'notes.md'))
        code, out = self.cli('drop', str(self.file(b'# Part\n', 'half.part')))
        self.assertEqual(out['dropped'], 'half.part.bin')

    def test_cli_says_a_damaged_catalog_and_exits_2(self):
        self.db.write_bytes(b'not a database, just bytes that are long enough to be read as a header' * 4)
        code, err = self.cli('collections')
        self.assertEqual(code, 2); self.assertNotIn('Traceback', err)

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
