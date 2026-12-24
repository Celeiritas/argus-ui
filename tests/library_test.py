"""Private library evidence and publication boundaries, using synthetic text only."""
import copy
from contextlib import closing
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import types
import unittest

spec = importlib.util.spec_from_file_location('library', Path(__file__).resolve().parents[1] / 'plugins/memory/library.py')
lib = importlib.util.module_from_spec(spec); spec.loader.exec_module(lib)


class LibraryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name); self.db = self.root / 'library.sqlite'
        (self.root / 'paper.txt').write_text('First page: touch perception.\fSecond page: tactile timing and accuracy.', encoding='utf-8')
        (self.root / 'note.txt').write_text('Our project note about the boss and tactile timing.', encoding='utf-8')
        self.m = dict(schema='mnemosyne-manifest/1', complete=True, collections=['research'], sources=[
            dict(collection='research', key='one', title='Touch study', kind='paper', health='ready', text='paper.txt', page_scheme='pdf'),
            dict(collection='research', key='two', title='Own learning', kind='learning', health='ready', text='note.txt')])

    def publish(self): return lib.publish(self.db, self.m, self.root)

    def test_the_catalog_finds_a_title_by_its_words(self):
        for key, title in (('three', 'Study of a snake_case name'), ('four', 'Study of a snake case name')): self.m['sources'].append(dict(self.m['sources'][1], key=key, title=title))
        self.publish()
        def found(title): d = lib.catalog(self.db, title=title); self.assertEqual(d['total'], len(d['sources'])); return [s['title'] for s in d['sources']]
        self.assertEqual(found('STUDY touch'), ['Touch study'], 'every word, in any order')
        self.assertEqual(found('learn'), ['Own learning'], 'a word begun'); self.assertEqual(len(found('snake_case')), 2, 'its words')
        self.assertEqual(found('touch learning'), []); self.assertEqual(len(found('')), 4); self.assertEqual(len(found('%')), 4, 'no word in it: no filter')

    def titled(self, *titles):
        self.m['sources'] = [dict(self.m['sources'][1], key=str(i), title=t) for i, t in enumerate(titles)]; self.publish()
        return lambda typed: [s['title'] for s in lib.catalog(self.db, title=typed)['sources']]

    def test_a_title_is_found_whatever_its_capitals_and_accents(self):
        found = self.titled('Über die Seele', 'Émile, or On Education', 'Straße und Öl', 'ΨΥΧΉ και λόγος')
        for typed, title in (('über', 'Über die Seele'), ('UBER', 'Über die Seele'), ('emile', 'Émile, or On Education'), ('e\u0301mile', 'Émile, or On Education'), ('straße öl', 'Straße und Öl'), ('ψυχή', 'ΨΥΧΉ και λόγος'), ('ΛΟΓΟΣ', 'ΨΥΧΉ και λόγος')):
            with self.subTest(typed): self.assertEqual(found(typed), [title])

    def test_the_title_that_fits_best_comes_first(self):
        found = self.titled('A guide to redesign', 'Aesthetic design', 'Basic design', 'Design', 'Design for all', 'Undesigned')
        self.assertEqual(found('design'), ['Design', 'Design for all', 'Aesthetic design', 'Basic design', 'A guide to redesign', 'Undesigned'], 'it is the title, it begins it, it begins a word, it is in one')
        self.assertEqual(found('des bas'), ['Basic design'])

    def test_reader_preserves_exact_text_and_pinned_retired_revision(self):
        text = '# Heading\n\n  Indented <script>alert(1)</script>\n' + 'x' * 13000
        (self.root / 'note.txt').write_bytes(text.encode('utf-8'))
        self.m['sources'][1]['file_format'] = 'md'
        self.publish(); hit = lib.catalog(self.db, kind='learning')['sources'][0]
        first = lib.reader(self.db, hit['id'])
        self.assertEqual(first['file_format'], 'md'); self.assertEqual(first['total'], 2)
        second = lib.reader(self.db, hit['id'], offset=1)
        self.assertEqual(first['blocks'][0]['text'] + second['blocks'][0]['text'], text)
        self.m['sources'] = []; self.publish()
        self.assertIsNone(lib.reader(self.db, hit['id']))
        self.assertEqual(lib.reader(self.db, hit['id'], hit['revision'])['blocks'], first['blocks'])

    def test_reader_pdf_blank_page_and_verified_count(self):
        (self.root / 'paper.txt').write_text('First\f\fLast\f', encoding='utf-8')
        self.m['sources'][0].update(physical_pages=3, file_format='pdf')
        self.publish(); sid = lib.catalog(self.db, kind='paper')['sources'][0]['id']
        blank = lib.reader(self.db, sid, pdf_page=2)
        self.assertEqual(blank['blocks'][0]['text'], '')
        self.assertEqual(blank['total'], 3)
        self.assertEqual(lib.reader(self.db, sid, pdf_page=3)['blocks'][0]['text'], 'Last')
        with self.assertRaises(ValueError): lib.reader(self.db, sid, offset=3)
        with self.assertRaises(ValueError): lib.reader(self.db, sid, pdf_page=4)

    def test_bad_pdf_count_and_noncharacters_leave_catalog_unchanged(self):
        self.publish(); before = lib.catalog(self.db)
        self.m['sources'][0]['physical_pages'] = 3
        with self.assertRaises(ValueError): self.publish()
        self.m['sources'][0].pop('physical_pages')
        for bad in ('\ufffe', '\ufdd0', '\x01', '\U0001ffff'):
            (self.root / 'paper.txt').write_text('Corrupt ' + bad, encoding='utf-8')
            with self.subTest(glyph=repr(bad)), self.assertRaises(ValueError): self.publish()
        self.assertEqual(lib.catalog(self.db), before)

    def test_schema_one_read_does_not_mutate_then_upgrades_on_publish(self):
        self.publish()
        with closing(sqlite3.connect(self.db)) as c:
            c.execute('DROP TABLE reader_blocks'); c.execute('PRAGMA user_version=1'); c.commit()
        sid = lib.catalog(self.db, kind='paper')['sources'][0]['id']
        before = self.db.read_bytes()
        self.assertFalse(lib.reader(self.db, sid)['available'])
        self.assertEqual(before, self.db.read_bytes())
        # Changed extraction identity creates a new revision with reader blocks.
        self.m['sources'][0]['extraction_version'] = 'reviewed-v2'; self.publish()
        self.assertTrue(lib.reader(self.db, sid)['available'])

    def test_held_text_has_no_reader_and_format_is_explicit(self):
        self.m['sources'][0]['health'] = 'suspect'; self.publish()
        sid = lib.catalog(self.db, kind='paper')['sources'][0]['id']
        self.assertFalse(lib.reader(self.db, sid)['available'])
        self.m['sources'][0]['file_format'] = 'invented'
        with self.assertRaises(ValueError): self.publish()

    def test_epub_chapters_search_and_reader_preserve_locations(self):
        (self.root/'start.txt').write_text('Opening chapter.',encoding='utf-8')
        (self.root/'ending.txt').write_text('Distinctive conclusion.',encoding='utf-8')
        source=self.m['sources'][0];source.pop('text');source.update(kind='book',file_format='epub',page_scheme='none',
            chapters=[dict(text='start.txt',label='Opening',member='OPS/start.xhtml'),dict(text='ending.txt',label='Ending',member='OPS/ending.xhtml',linear=False)])
        self.publish()
        self.assertEqual(lib.search(self.db,'Distinctive',kind='paper')['passages'],[])
        self.assertEqual(lib.search(self.db,'Distinctive')['passages'][0]['kind'],'book')   # All source types: every kind (4.73.0)
        hit=lib.search(self.db,'Distinctive',kind='book')['passages'][0]
        self.assertEqual(hit['chapter']['number'],2);self.assertIsNone(hit['pdf_page'])
        self.assertEqual(hit['chapter']['member'],'OPS/ending.xhtml')
        read=lib.reader(self.db,hit['source_id'],hit['revision'],hit['chapter']['reader_offset'])
        self.assertEqual(read['blocks'][0]['text'],'Distinctive conclusion.')
        self.assertFalse(read['blocks'][0]['chapter']['linear'])
        previous=hit['revision'];source['chapters'][1]['label']='Renamed ending';self.publish()
        self.assertEqual(lib.reader(self.db,hit['source_id'],previous,1)['blocks'][0]['chapter']['label'],'Ending')

    def test_chapter_conflicts_do_not_publish(self):
        self.publish();before=lib.catalog(self.db)
        source=self.m['sources'][0];source.update(file_format='epub',chapters=[dict(text='note.txt',label='One',member='one.xhtml')])
        with self.assertRaises(ValueError):self.publish()
        source.pop('text');source['page_scheme']='none';source['chapters'][0]['member']='../outside.xhtml'
        with self.assertRaises(ValueError):self.publish()
        self.assertEqual(before,lib.catalog(self.db))

    def test_exact_search_needs_no_models_and_preserves_page_identity(self):
        self.publish(); result = lib.search(self.db, 'tactile timing', kind='paper')['passages']
        self.assertEqual(len(result), 1); self.assertEqual(result[0]['pdf_page'], 2)
        self.assertEqual(sorted(r['kind'] for r in lib.search(self.db, 'tactile timing')['passages']), ['learning', 'paper'])
        self.assertEqual(result[0]['kind'], 'paper'); self.assertIn('accuracy', result[0]['text'])
        self.assertEqual(len(result[0]['revision']), 64)

    def test_all_kinds_by_default_and_a_filter_never_widens(self):
        # "All means all" (Dax 2026-12-03): no kind searches every kind; Original papers stays a filter and never
        # substitutes notes when it finds nothing.
        self.publish(); self.assertEqual(lib.search(self.db, 'boss')['passages'][0]['kind'], 'learning')
        self.assertEqual(lib.search(self.db, 'boss', kind='paper')['passages'], [])
        self.assertEqual(lib.search(self.db, 'boss', kind='learning')['passages'][0]['kind'], 'learning')
        code, out = lib.api('library/search', {'q': ['boss']}, types.SimpleNamespace(data_dir=str(self.root)))
        self.assertEqual((code, out['passages'][0]['kind']), (200, 'learning'))

    def test_fts_syntax_is_literal_and_invalid_filter_refused(self):
        self.publish(); self.assertEqual(lib.search(self.db, '" OR * NOT (')['passages'], [])
        with self.assertRaises(ValueError): lib.search(self.db, 'touch', kind='invented')

    def test_invalid_encoding_preserves_current_catalog(self):
        self.publish(); before = lib.catalog(self.db)
        (self.root / 'paper.txt').write_bytes(b'bad\xfftext')
        with self.assertRaises(UnicodeError): self.publish()
        self.assertEqual(lib.catalog(self.db), before)
        self.assertEqual(len(lib.search(self.db, 'perception')['passages']), 1)

    def test_partial_manifest_cannot_retire_sources(self):
        self.publish(); self.m['complete'] = False; self.m['sources'] = []
        with self.assertRaises(ValueError): self.publish()
        self.assertEqual(lib.catalog(self.db)['total'], 2)

    def test_missing_file_after_valid_record_is_atomic(self):
        self.publish(); before = lib.catalog(self.db)
        self.m['sources'][1]['text'] = 'missing.txt'
        with self.assertRaises(OSError): self.publish()
        self.assertEqual(lib.catalog(self.db), before)

    def test_revisions_keep_original_passages(self):
        self.publish(); first = lib.search(self.db, 'perception')['passages'][0]
        (self.root / 'paper.txt').write_text('Replacement passage about hearing.', encoding='utf-8'); self.publish()
        self.assertEqual(lib.search(self.db, 'perception')['passages'], [])
        old = lib.source(self.db, first['source_id'], first['revision'])
        self.assertEqual(old['revision'], first['revision'])
        with closing(sqlite3.connect(self.db)) as c: self.assertEqual(c.execute('SELECT count(*) FROM revisions').fetchone()[0], 3)

    def test_collection_namespace_and_scoped_retirement(self):
        self.publish(); other = copy.deepcopy(self.m);other['collections'] = ['other']
        for s in other['sources']: s['collection'] = 'other'
        lib.publish(self.db, other, self.root)
        self.assertEqual(lib.catalog(self.db)['total'], 4)
        self.m['sources'] = [];self.publish()
        self.assertEqual(lib.catalog(self.db)['total'], 2)
        self.assertEqual(lib.catalog(self.db)['collections'], ['other'])

    def test_retired_source_still_resolves_pinned_citation(self):
        self.publish(); first = lib.search(self.db, 'perception')['passages'][0]
        self.m['sources'] = []; self.publish()
        self.assertIsNone(lib.source(self.db, first['source_id']))
        self.assertEqual(lib.source(self.db, first['source_id'], first['revision'])['title'], first['title'])

    def test_nonready_sources_remain_visible_but_unsearchable(self):
        self.m['sources'][0].update(health='suspect', diagnostic='Check reading order')
        self.publish();self.assertEqual(lib.search(self.db, 'touch')['passages'], [])
        self.assertEqual(lib.catalog(self.db, health='suspect')['sources'][0]['diagnostic'], 'Check reading order')

    def test_bad_paths_and_replacement_character_refused(self):
        for p in ('../paper.txt', '/paper.txt', 'C:/paper.txt', 'folder\\paper.txt'):
            with self.subTest(path=p), self.assertRaises(ValueError): lib.relative_file(self.root, p)
        (self.root / 'paper.txt').write_text('broken \ufffd text', encoding='utf-8')
        with self.assertRaises(ValueError): self.publish()
        self.assertFalse(self.db.exists())

    def test_original_pdf_is_scoped_and_revision_bound(self):
        raw = b'%PDF-1.7\nsynthetic fixture'; (self.root / 'original.pdf').write_bytes(raw)
        self.m['sources'][0].update(original='original.pdf', original_sha256=hashlib.sha256(raw).hexdigest())
        self.publish(); sid=lib.catalog(self.db,kind='paper')['sources'][0]['id']
        self.assertEqual(lib.original(self.db,self.root,sid)['mime'], 'application/pdf')
        self.assertEqual(lib.original_file(self.db,self.root,sid), ('original.pdf', raw))
        (self.root / 'original.pdf').write_bytes(raw+b'changed')
        with self.assertRaises(ValueError): lib.original(self.db,self.root,sid)

    def test_original_epub_checked_and_bound_to_revision(self):
        raw = b'PK\x03\x04synthetic epub fixture'; (self.root / 'book.epub').write_bytes(raw)
        self.m['sources'][0].update(original='book.epub', original_sha256=hashlib.sha256(raw).hexdigest())
        self.publish(); sid = lib.catalog(self.db, kind='paper')['sources'][0]['id']
        self.assertEqual(lib.original_file(self.db, self.root, sid, kind='epub'), ('book.epub', raw))
        with self.assertRaises(ValueError): lib.original_file(self.db, self.root, sid)          # asked as a PDF
        (self.root / 'originals').mkdir(); (self.root / 'originals' / 'book.epub').write_bytes(raw)
        ctx = types.SimpleNamespace(data_dir=str(self.root))
        self.assertEqual(lib.api('library/original.epub', {'id': [sid]}, ctx), (200, raw, {'type': 'application/epub+zip', 'name': 'book.epub'}))
        self.assertEqual(lib.api('library/original.pdf', {'id': [sid]}, ctx)[0], 400)
        limit = lib.ORIGINAL_LIMITS['.epub']
        try:
            lib.ORIGINAL_LIMITS['.epub'] = 10
            with self.assertRaises(ValueError): lib.original_file(self.db, self.root, sid, kind='epub')   # over the limit
        finally: lib.ORIGINAL_LIMITS['.epub'] = limit
        (self.root / 'book.epub').write_bytes(b'PK\x03\x04changed')
        with self.assertRaises(ValueError): lib.original_file(self.db, self.root, sid, kind='epub')       # changed bytes

    def test_original_epub_needs_a_zip(self):
        raw = b'not a zip'; (self.root / 'book.epub').write_bytes(raw)
        self.m['sources'][0].update(original='book.epub', original_sha256=hashlib.sha256(raw).hexdigest())
        self.publish(); sid = lib.catalog(self.db, kind='paper')['sources'][0]['id']
        with self.assertRaises(ValueError): lib.original_file(self.db, self.root, sid, kind='epub')
        with self.assertRaises(ValueError): lib.original_file(self.db, self.root, sid, kind='mobi')

    def test_unconnected_read_does_not_create_database(self):
        self.assertFalse(lib.catalog(self.db)['configured']);self.assertFalse(self.db.exists())

    def test_legacy_index_is_never_reused(self):
        with closing(sqlite3.connect(self.db)) as c:
            c.execute('CREATE TABLE chunks(text TEXT)'); c.commit()
        before = self.db.read_bytes()
        with self.assertRaises(ValueError): self.publish()
        self.assertEqual(self.db.read_bytes(), before)

    def test_database_failure_rolls_back_retirement(self):
        self.publish(); before = lib.catalog(self.db)
        with closing(sqlite3.connect(self.db)) as c:
            c.execute("CREATE TRIGGER refuse_revision BEFORE INSERT ON revisions BEGIN SELECT RAISE(ABORT, 'test failure'); END"); c.commit()
        (self.root / 'paper.txt').write_text('New extraction', encoding='utf-8')
        with self.assertRaises(sqlite3.Error): self.publish()
        self.assertEqual(lib.catalog(self.db), before)

    def test_malformed_inventory_refuses_before_creation(self):
        for manifest in ([], dict(self.m, sources=[None]), dict(self.m, collections=['research', ' research '])):
            with self.subTest(manifest=manifest), self.assertRaises(ValueError): lib.publish(self.db, manifest, self.root)
        self.assertFalse(self.db.exists())

    def test_duplicate_and_unsafe_website_rejected(self):
        self.m['sources'].append(copy.deepcopy(self.m['sources'][0]))
        with self.assertRaises(ValueError): self.publish()
        self.m['sources'].pop(); self.m['sources'][0]['url'] = 'javascript:alert(1)'
        with self.assertRaises(ValueError): self.publish()

    def test_api_retired_ask_never_calls_a_model(self):
        ctx=types.SimpleNamespace(data_dir=str(self.root))
        code,data=lib.api('library/ask',{},ctx)
        self.assertEqual(code,410);self.assertIn('retired',data['msg'])


class AdditionsTest(unittest.TestCase):
    """Add-only publication (the Mnemosyne bin's door): adds and updates, never retires (4.73.0)."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name); self.db = self.root / 'library.sqlite'
        (self.root / 'paper.txt').write_text('First page: touch perception.\fSecond page: tactile timing and accuracy.', encoding='utf-8')
        (self.root / 'note.txt').write_text('Our project note about the boss and tactile timing.', encoding='utf-8')
        (self.root / 'new.txt').write_text('A new arrival about haptic gloves.', encoding='utf-8')
        lib.publish(self.db, dict(schema='mnemosyne-manifest/1', complete=True, collections=['research'], sources=[
            dict(collection='research', key='one', title='Touch study', kind='paper', health='ready', text='paper.txt', page_scheme='pdf'),
            dict(collection='research', key='two', title='Own learning', kind='learning', health='ready', text='note.txt')]), self.root)

    def adds(self, *sources):
        return dict(schema='mnemosyne-manifest/1', complete=False, mode='add',
                    collections=sorted({s['collection'] for s in sources}), sources=list(sources))

    def new(self, key='three', collection='research', text='new.txt'):
        return dict(collection=collection, key=key, title='Glove note', kind='note', health='ready', text=text)

    def add(self, manifest, folder='backup'):
        plan = lib.review_additions(self.db, manifest, self.root, None)['plan']
        return lib.publish_additions(self.db, manifest, self.root, plan, self.root / folder, None)

    def active(self, path=None):
        with closing(sqlite3.connect(path or self.db)) as c:
            return c.execute('SELECT count(*) FROM sources WHERE active=1').fetchone()[0]

    def test_additions_never_retire(self):
        m = self.adds(self.new())
        r = lib.review_additions(self.db, m, self.root, None)
        self.assertEqual(r['counts'], dict(added=1, changed=0, restored=0, retired=0, unchanged=0))
        self.assertEqual([i['action'] for i in r['items']], ['added'])
        self.assertEqual(r['items'][0]['id'], lib.source_id('research', 'three'))
        out = lib.publish_additions(self.db, m, self.root, r['plan'], self.root / 'backup', None)
        self.assertTrue(out['published']); self.assertEqual(self.active(), 3)
        self.assertEqual(lib.search(self.db, 'gloves', 'note')['passages'][0]['title'], 'Glove note')

    def test_additions_refuse_complete_manifest(self):
        for m in (dict(self.adds(self.new()), complete=True), dict(self.adds(self.new()), mode='replace'),
                  {k: v for k, v in self.adds(self.new()).items() if k != 'mode'}):
            with self.subTest(m=m), self.assertRaisesRegex(ValueError, 'add-only'):
                lib.review_additions(self.db, m, self.root, None)
        with self.assertRaises(ValueError): lib.publish(self.db, self.adds(self.new()), self.root)   # the old door still wants a complete one

    def test_additions_changed_revision_keeps_old(self):
        old = lib.source(self.db, lib.source_id('research', 'two'))['revision']
        r = self.add(self.adds(dict(self.new('two'), title='Own learning')))
        self.assertEqual(r['counts']['changed'], 1); self.assertEqual(self.active(), 2)
        with closing(sqlite3.connect(self.db)) as c:
            self.assertTrue(c.execute('SELECT 1 FROM revisions WHERE id=?', (old,)).fetchone())

    def test_additions_stale_plan(self):
        m = self.adds(self.new())
        plan = lib.review_additions(self.db, m, self.root, None)['plan']
        self.add(self.adds(self.new('four')), 'other-backup')
        with self.assertRaisesRegex(ValueError, 'Catalog or proposed source content changed; review again'):
            lib.publish_additions(self.db, m, self.root, plan, self.root / 'backup', None)
        self.assertEqual(self.active(), 3); self.assertFalse((self.root / 'backup').exists())

    def test_additions_backup(self):
        out = self.add(self.adds(self.new()))
        backup = self.root / 'backup' / 'library.sqlite'
        self.assertEqual(out['backup'], str(backup)); self.assertEqual(self.active(backup), 2)
        with closing(sqlite3.connect(backup)) as c: self.assertEqual(c.execute('PRAGMA integrity_check').fetchone()[0], 'ok')
        self.assertTrue((self.root / 'backup' / 'review.json').is_file())

    def test_additions_create_missing_catalog(self):
        fresh = self.root / 'fresh.sqlite'; m = self.adds(self.new())
        r = lib.review_additions(fresh, m, self.root, None)
        self.assertEqual(r['counts']['added'], 1); self.assertFalse(fresh.exists())
        out = lib.publish_additions(fresh, m, self.root, r['plan'], self.root / 'backup', None)
        self.assertTrue(out['published']); self.assertIsNone(out['backup']); self.assertEqual(self.active(fresh), 1)
        self.assertFalse((self.root / 'backup').exists())

    def test_known_and_collections(self):
        known = lib.known(self.db)
        note = hashlib.sha256((self.root / 'note.txt').read_bytes()).hexdigest()
        self.assertEqual(known[note], {'id': lib.source_id('research', 'two'), 'title': 'Own learning'})
        self.assertEqual(lib.collections(self.db), [{'collection': 'research', 'sources': 2, 'searchable': 2}])
        self.assertEqual(lib.known(self.root / 'missing.sqlite'), {}); self.assertEqual(lib.collections(self.root / 'missing.sqlite'), [])

    def test_damaged_rule(self):
        self.assertTrue(lib.damaged('a�')); self.assertTrue(lib.damaged('a\x07')); self.assertTrue(lib.damaged('a﷐'))
        self.assertFalse(lib.damaged('plain\ntext\f\r\t'))


if __name__ == '__main__': unittest.main()
