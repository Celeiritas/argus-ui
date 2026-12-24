"""Private, local source catalog. Explicit manifests, immutable revisions, lexical retrieval.

The existing embedding index is never modified. This catalog is a separate, opt-in
database; publication is one transaction after every source has been validated.
No network requests or model calls are made here.
"""
import base64
from contextlib import closing
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sqlite3
import unicodedata
from datetime import datetime, timezone
from urllib.parse import urlsplit


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(os.path.dirname(os.path.abspath(__file__)), file))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


models = _load('memory_models_for_library', 'models.py')      # 3D models (4.74.0, docs/mnemosyne-models.md)

KINDS = ('paper', 'book', 'summary', 'note', 'guide', 'learning', 'model', 'unknown')
HEALTH = ('ready', 'pending', 'failed', 'suspect', 'catalog-only', 'unknown')
MAX_BYTES = 12 * 1024 * 1024
# What an original may be, by kind: its suffix, its first bytes and its largest size (EPUB = epub.MAX_ARCHIVE, 4.69.0)
ORIGINAL_KINDS = {'pdf': ('.pdf', b'%PDF-'), 'epub': ('.epub', b'PK\x03\x04')}
ORIGINAL_LIMITS = {'.pdf': MAX_BYTES, '.epub': 64 * 1024 * 1024}
ORIGINAL_LIMITS.update({'.' + f: 64 * 1024 * 1024 for f in models.FORMATS})     # a model file: the bin's limit (4.74.0)
SCHEMA = 2
FORMATS = ('pdf', 'txt', 'md', 'epub', 'docx', 'html') + models.FORMATS + ('other', 'unknown')
READER_BLOCK = 12000


def location(ctx):
    return Path(os.environ.get('ARGUS_LIBRARY_DB', str(Path(ctx.data_dir) / 'library.sqlite')))


def roots(ctx):
    return Path(os.environ.get('ARGUS_LIBRARY_ORIGINALS', str(Path(ctx.data_dir) / 'originals')))


def connect(path, create=False):
    path = Path(path)
    if not create:
        if not path.is_file(): return None
        c = sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        c = sqlite3.connect(path, timeout=5)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    return c


def schema(c):
    v = c.execute('PRAGMA user_version').fetchone()[0]
    if v not in (0, 1, SCHEMA): raise ValueError('Unsupported library schema; keep the existing database.')
    if v == 0 and c.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").fetchone():
        raise ValueError('Use a new catalog database; the legacy index must stay unchanged')
    c.executescript('''
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY, collection TEXT NOT NULL, source_key TEXT NOT NULL,
      title TEXT NOT NULL, kind TEXT NOT NULL, authorship TEXT NOT NULL,
      revision TEXT NOT NULL, health TEXT NOT NULL, diagnostic TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1, indexed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS revisions (
      id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id),
      content_hash TEXT NOT NULL, metadata TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS passages (
      id INTEGER PRIMARY KEY, revision TEXT NOT NULL REFERENCES revisions(id),
      ordinal INTEGER NOT NULL, pdf_page INTEGER, printed_page TEXT, text TEXT NOT NULL,
      UNIQUE(revision, ordinal));
    CREATE VIRTUAL TABLE IF NOT EXISTS passage_fts USING fts5(title, text, tokenize='unicode61');
    CREATE INDEX IF NOT EXISTS passage_revision ON passages(revision);
    CREATE INDEX IF NOT EXISTS source_collection ON sources(collection, active);
    CREATE TABLE IF NOT EXISTS reader_blocks (
      revision TEXT NOT NULL REFERENCES revisions(id), ordinal INTEGER NOT NULL,
      pdf_page INTEGER, text TEXT NOT NULL, PRIMARY KEY(revision, ordinal));
    PRAGMA user_version=2;
    ''')


def word(value, name, limit=200):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError('Invalid ' + name)
    return value.strip()


def relative_file(root, value):
    value = word(value, 'relative source path', 800)
    if '\\' in value or ':' in value: raise ValueError('Use a relative slash-separated source path')
    p = Path(value)
    if p.is_absolute() or '..' in p.parts: raise ValueError('Source path leaves its configured root')
    target = (Path(root).resolve() / p).resolve()
    if not target.is_relative_to(Path(root).resolve()): raise ValueError('Source path leaves its configured root')
    return target


def source_url(value):
    if not value: return ''
    u = urlsplit(value)
    if u.scheme != 'https' or not u.netloc or u.username or u.password:
        raise ValueError('Source websites must use HTTPS without credentials')
    return value


def source_id(collection, key):
    """A source's identity: the same collection and key are the same source in every revision."""
    return hashlib.sha256(json.dumps([collection, key], ensure_ascii=False).encode('utf-8')).hexdigest()


def damaged(text):
    """True when extracted text holds a replacement character, a control character other than
    newline, carriage return, tab or form feed, or a Unicode noncharacter: it is not published as ready."""
    return any(c == '�' or (ord(c) < 32 and c not in '\n\r\t\f') or ord(c) % 65536 in (65534, 65535) or 0xFDD0 <= ord(c) <= 0xFDEF for c in text)


def prepare(manifest, text_root, additive=False):
    """Validate a manifest into prepared records. additive=True takes only an add-only manifest
    (complete false, mode "add"): it adds and updates sources and never retires one (4.73.0)."""
    if not isinstance(manifest, dict): raise ValueError('Manifest must be an object')
    if additive:
        if manifest.get('schema') != 'mnemosyne-manifest/1' or manifest.get('complete') is not False or manifest.get('mode') != 'add':
            raise ValueError('Only an add-only manifest may be added')
    elif manifest.get('schema') != 'mnemosyne-manifest/1' or manifest.get('complete') is not True:
        raise ValueError('Only a completed mnemosyne-manifest/1 may be published')
    scope = manifest.get('collections')
    if not isinstance(scope, list) or not scope:
        raise ValueError('Name each complete collection once')
    scope = [word(x, 'collection', 100) for x in scope]
    if len(scope) != len(set(scope)): raise ValueError('Name each complete collection once')
    records = manifest.get('sources')
    if not isinstance(records, list): raise ValueError('Sources must be a list')
    seen, prepared = set(), []
    for item in records:
        if not isinstance(item, dict): raise ValueError('Each source must be an object')
        collection = word(item.get('collection'), 'collection', 100)
        if collection not in scope: raise ValueError('Source is outside the declared collection scope')
        key = word(item.get('key'), 'source key', 200)
        sid = source_id(collection, key)
        if sid in seen: raise ValueError('Duplicate source identity')
        seen.add(sid)
        kind, health = item.get('kind'), item.get('health')
        if kind not in KINDS or health not in HEALTH: raise ValueError('Explicit source kind and extraction health required')
        title = word(item.get('title'), 'title', 500)
        authorship = word(item.get('authorship', 'unknown'), 'authorship', 200)
        diagnostic = str(item.get('diagnostic', ''))[:1000]
        original = item.get('original', '')
        if original: relative_file(text_root, original)  # syntax/symlink check; served against a separately configured root
        url = source_url(item.get('url', ''))
        original_hash = item.get('original_sha256', '')
        if original and not re.fullmatch('[0-9a-f]{64}', original_hash):
            raise ValueError('A local original requires its SHA-256 to bind the indexed revision')
        file_format = item.get('file_format', 'unknown')
        if file_format not in FORMATS: raise ValueError('Unknown file format')
        physical_pages = item.get('physical_pages')
        if physical_pages is not None and (type(physical_pages) is not int or physical_pages < 1):
            raise ValueError('Physical page count must be a positive integer')
        scheme = item.get('page_scheme', 'none')
        if scheme not in ('pdf', 'none'): raise ValueError('Page scheme must be pdf or none')
        pages, blocks, content_hash, chapter_ranges = [], [], '', []
        inputs = []
        chapters = item.get('chapters')
        if chapters is not None:
            if file_format != 'epub' or scheme != 'none' or item.get('text') or not isinstance(chapters, list) or not 1 <= len(chapters) <= 2000:
                raise ValueError('EPUB chapters require a bounded list and no competing text/page scheme')
            seen_members = set()
            for chapter in chapters:
                if not isinstance(chapter, dict): raise ValueError('Invalid EPUB chapter')
                member = word(chapter.get('member'), 'chapter member', 800)
                relative_file(text_root, member)
                if member in seen_members: raise ValueError('Duplicate EPUB chapter member')
                seen_members.add(member)
                if type(chapter.get('linear', True)) is not bool: raise ValueError('Invalid chapter reading-order flag')
                inputs.append((chapter.get('text'), dict(member=member, label=word(chapter.get('label'), 'chapter label', 500), linear=chapter.get('linear', True))))
        elif item.get('text'): inputs.append((item['text'], None))
        hashes = []; byte_count = 0; has_text = False
        for filename, chapter in inputs:
            f = relative_file(text_root, filename)
            byte_count += f.stat().st_size
            if byte_count > MAX_BYTES: raise ValueError('Extracted text exceeds the per-source limit')
            raw = f.read_bytes(); text = raw.decode('utf-8-sig', errors='strict')
            if damaged(text):
                raise ValueError('Damaged extraction: repair text or publish catalog metadata with suspect health')
            hashes.append(hashlib.sha256(raw).hexdigest()); has_text = has_text or bool(text.strip())
            sections = text.split('\f') if scheme == 'pdf' else [text]
            if scheme == 'pdf' and len(sections) > 1 and not sections[-1].strip(): sections.pop()
            if scheme == 'pdf' and physical_pages is not None and len(sections) != physical_pages:
                raise ValueError('Extracted page count does not match the physical PDF')
            reader_start, passage_start = len(blocks), len(pages)
            if health == 'ready':
                for i, page in enumerate(sections, 1):
                    for start in range(0, max(1, len(page)), READER_BLOCK):
                        blocks.append((i if scheme == 'pdf' else None, page[start:start + READER_BLOCK]))
                    words = page.split()
                    for start in range(0, len(words), 180):
                        chunk = ' '.join(words[start:start + 220])
                        if chunk: pages.append((i if scheme == 'pdf' else None, '', chunk))
            if chapter:
                chapter_ranges.append(dict(chapter, reader_start=reader_start, reader_count=len(blocks)-reader_start,
                                           passage_start=passage_start, passage_count=len(pages)-passage_start))
        if health == 'ready' and not has_text: raise ValueError('Ready sources need nonempty extracted text')
        if hashes: content_hash = hashlib.sha256(json.dumps(hashes).encode()).hexdigest() if chapters is not None else hashes[0]
        meta = dict(collection=collection, key=key, title=title, kind=kind, authorship=authorship,
                    health=health, diagnostic=diagnostic, original=original, original_sha256=original_hash,
                    url=url, page_scheme=item.get('page_scheme', 'none'),
                    file_format=file_format, physical_pages=physical_pages, reader_version=1,
                    extraction_version=str(item.get('extraction_version', 'unknown'))[:120],
                    source_version=str(item.get('source_version', 'unknown'))[:200])
        if chapters is not None: meta['chapter_ranges'] = chapter_ranges
        revision = hashlib.sha256((sid + content_hash + json.dumps(meta, sort_keys=True)).encode()).hexdigest()
        prepared.append((sid, revision, content_hash, meta, pages, blocks))
    return scope, prepared


def _write_records(c, scope, records, retire=True):
    now = datetime.now(timezone.utc).isoformat()
    if retire:
        for collection in scope: c.execute('UPDATE sources SET active=0 WHERE collection=?', (collection,))
    for sid, rev, content_hash, meta, pages, blocks in records:
        values = (sid, meta['collection'], meta['key'], meta['title'], meta['kind'], meta['authorship'], rev,
                  meta['health'], meta['diagnostic'], 1, now)
        c.execute('''INSERT INTO sources VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,kind=excluded.kind,authorship=excluded.authorship,revision=excluded.revision,
          health=excluded.health,diagnostic=excluded.diagnostic,active=1,indexed_at=excluded.indexed_at''', values)
        if c.execute('SELECT 1 FROM revisions WHERE id=?', (rev,)).fetchone(): continue
        c.execute('INSERT INTO revisions VALUES(?,?,?,?,?)', (rev, sid, content_hash, json.dumps(meta), now))
        c.executemany('INSERT INTO reader_blocks VALUES(?,?,?,?)',
                      [(rev, n, page, text) for n, (page, text) in enumerate(blocks)])
        for ordinal, (pdf_page, printed, text) in enumerate(pages):
            pid = c.execute('INSERT INTO passages(revision,ordinal,pdf_page,printed_page,text) VALUES(?,?,?,?,?)',
                            (rev, ordinal, pdf_page, printed, text)).lastrowid
            c.execute('INSERT INTO passage_fts(rowid,title,text) VALUES(?,?,?)', (pid, meta['title'], text))
    return dict(sources=len(records), collections=scope, indexed_at=now)


def publish(path, manifest, text_root):
    # Low-level bootstrap/compatibility API. Repeat CLI imports use publish_reviewed.
    scope, records = prepare(manifest, text_root)
    c = connect(path, create=True)
    try:
        schema(c)
        with c:
            c.execute('BEGIN IMMEDIATE')
            return _write_records(c, scope, records)
    finally: c.close()


def initialize(path, manifest, text_root, originals=None):
    """Create a genuinely new CLI catalog without racing an existing publisher."""
    scope, records = prepare(manifest, text_root)
    _verify_originals(records, originals)
    path = Path(path)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    # O_EXCL also refuses a database created since the CLI's existence check.
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb'): pass
    c = connect(path, create=True)
    try:
        schema(c)
        with c:
            c.execute('BEGIN IMMEDIATE')
            result = _write_records(c, scope, records)
        return dict(result, published=True)
    finally: c.close()


def _publication_plan(c, scope, records, retire=True):
    if c.execute('PRAGMA user_version').fetchone()[0] != SCHEMA:
        raise ValueError('Reviewed updates require the current library schema')
    rows = [dict(r) for r in c.execute('SELECT * FROM sources ORDER BY id')]
    current = {r['id']: r for r in rows}
    incoming = {r[0] for r in records}
    counts = dict.fromkeys(('added', 'changed', 'restored', 'retired', 'unchanged'), 0)
    changes = []; items = []; held = 0
    for sid, revision, _, meta, _, _ in records:
        old = current.get(sid)
        action = ('added' if old is None else 'restored' if not old['active'] else
                  'unchanged' if old['revision'] == revision else 'changed')
        counts[action] += 1
        items.append(dict(id=sid, collection=meta['collection'], key=meta['key'], health=meta['health'], action=action,
                          previous_title=old['title'] if old else None, previous_health=old['health'] if old else None))
        if old and old['active'] and old['health'] == 'ready' and meta['health'] != 'ready': held += 1
        if action != 'unchanged':
            changes.append(dict(action=action, id=sid, collection=meta['collection'], key=meta['key'],
                                title=meta['title'], previous_health=old['health'] if old else None, health=meta['health']))
    for old in rows if retire else ():
        if old['active'] and old['collection'] in scope and old['id'] not in incoming:
            counts['retired'] += 1
            changes.append(dict(action='retired', id=old['id'], collection=old['collection'],
                                key=old['source_key'], title=old['title'], previous_health=old['health']))
    state = dict(schema=SCHEMA, sources=rows, scope=sorted(scope), revisions=sorted((r[0], r[1]) for r in records))
    if not retire: state['mode'] = 'add'      # an add-only plan is never accepted as a complete one, or the reverse
    token = hashlib.sha256(json.dumps(state, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    return dict(valid=True, published=False, plan=token, sources=len(records), collections=scope,
                counts=counts, changes=changes, items=items, ready_to_held=held,
                outside_scope_active=sum(bool(r['active']) and r['collection'] not in scope for r in rows))


def _verify_originals(records, root):
    for _, _, _, meta, _, _ in records:
        if not meta['original']: continue
        if root is None: raise ValueError('Provide the serving original root before reviewing this import')
        file = relative_file(root, meta['original'])
        if not file.is_file() or file.stat().st_size > ORIGINAL_LIMITS.get(file.suffix.lower(), MAX_BYTES):
            raise ValueError('Missing or oversized original; provision it before publication')
        if hashlib.sha256(file.read_bytes()).hexdigest() != meta['original_sha256']:
            raise ValueError('Original bytes do not match the reviewed revision')


def review_publication(path, manifest, text_root, originals=None):
    scope, records = prepare(manifest, text_root)
    _verify_originals(records, originals)
    c = connect(path)
    if c is None: raise ValueError('Review requires an existing catalog; no database was created')
    try:
        c.execute('BEGIN')
        return _publication_plan(c, scope, records)
    finally: c.close()


def publish_reviewed(path, manifest, text_root, expected_plan, backup_dir, originals=None):
    """Revalidate, lock, compare, back up, then commit one prepared snapshot.

    BEGIN IMMEDIATE excludes competing SQLite writers, including older publishers.
    A separate read connection makes the pre-write backup without backing up our
    own write transaction (which would wait for itself). No originals are copied.
    """
    if not re.fullmatch('[0-9a-f]{64}', expected_plan or ''):
        raise ValueError('Provide the plan token from a fresh publication review')
    scope, records = prepare(manifest, text_root)
    return _publish_guarded(path, scope, records, expected_plan, backup_dir, originals, retire=True)


def _publish_guarded(path, scope, records, expected_plan, backup_dir, originals, retire):
    path = Path(path).resolve()
    # mode=rw refuses a missing database, even if it vanished after review.
    c = sqlite3.connect(path.as_uri() + '?mode=rw', uri=True, timeout=5)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    try:
        c.execute('BEGIN IMMEDIATE')
        report = _publication_plan(c, scope, records, retire)
        if report['plan'] != expected_plan:
            raise ValueError('Catalog or proposed source content changed; review again')
        _verify_originals(records, originals)
        if c.execute('PRAGMA quick_check').fetchone()[0] != 'ok':
            raise ValueError('Catalog integrity check failed; nothing published')
        backup_dir = Path(backup_dir)
        backup_dir.mkdir(mode=0o700, parents=True, exist_ok=False)
        backup_path = backup_dir / 'library.sqlite'
        with backup_path.open('xb'): pass
        with closing(connect(path)) as src, closing(sqlite3.connect(backup_path)) as dest:
            src.backup(dest)
            if dest.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise ValueError('Backup integrity check failed; nothing published')
        with (backup_dir / 'review.json').open('x', encoding='utf-8') as f:
            json.dump(report, f, ensure_ascii=False, indent=2)
        result = _write_records(c, scope, records, retire)
        c.commit()
        return dict(result, published=True, plan=expected_plan, backup=str(backup_path), counts=report['counts'])
    except BaseException:
        c.rollback()
        raise
    finally: c.close()


def _empty_plan(scope, records):
    """The add-only plan for a catalog that does not exist yet: reviewed against an empty one in memory."""
    with closing(sqlite3.connect(':memory:')) as c:
        c.row_factory = sqlite3.Row; schema(c)
        return _publication_plan(c, scope, records, retire=False)


def review_additions(path, manifest, text_root, originals=None):
    """Review an add-only manifest: what would be added or changed. Never retires; never creates a catalog."""
    scope, records = prepare(manifest, text_root, additive=True)
    _verify_originals(records, originals)
    c = connect(path)
    if c is None: return _empty_plan(scope, records)
    try:
        c.execute('BEGIN')
        return _publication_plan(c, scope, records, retire=False)
    finally: c.close()


def publish_additions(path, manifest, text_root, expected_plan, backup_dir, originals=None):
    """Publish a reviewed add-only manifest: lock, compare, back up, then add and update; never retire.
    With no catalog yet, create it (exclusively) instead: there is nothing to back up, so backup is None."""
    if not re.fullmatch('[0-9a-f]{64}', expected_plan or ''):
        raise ValueError('Provide the plan token from a fresh publication review')
    scope, records = prepare(manifest, text_root, additive=True)
    path = Path(path)
    if path.exists(): return _publish_guarded(path, scope, records, expected_plan, backup_dir, originals, retire=False)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with os.fdopen(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'wb'): pass
    c = connect(path, create=True)
    try:
        schema(c)
        c.execute('BEGIN IMMEDIATE')
        report = _publication_plan(c, scope, records, retire=False)
        if report['plan'] != expected_plan:
            raise ValueError('Catalog or proposed source content changed; review again')
        _verify_originals(records, originals)
        result = _write_records(c, scope, records, retire=False)
        c.commit()
        return dict(result, published=True, plan=expected_plan, backup=None, counts=report['counts'])
    except BaseException:
        c.rollback(); c.close(); c = None
        path.unlink(missing_ok=True)      # only the empty catalog this call created a moment ago
        raise
    finally:
        if c is not None: c.close()


def known(path):
    """{sha256: {id, title}} for the current revision of every active source, by its original's bytes
    and by its text's hash, so a file already in the library is recognised when it arrives again."""
    c = connect(path)
    if c is None: return {}
    try:
        out = {}
        for r in c.execute('SELECT s.id,s.title,v.content_hash,v.metadata FROM sources s JOIN revisions v ON v.id=s.revision WHERE s.active=1'):
            d = dict(id=r['id'], title=r['title'])
            original = json.loads(r['metadata']).get('original_sha256')
            if original: out[original] = d
            if r['content_hash']: out.setdefault(r['content_hash'], d)
        return out
    finally: c.close()


def collections(path):
    """Every collection with active sources: [{collection, sources, searchable}], by name."""
    c = connect(path)
    if c is None: return []
    try:
        return [dict(collection=r[0], sources=r[1], searchable=r[2]) for r in c.execute(
            "SELECT collection,count(*),sum(health='ready') FROM sources WHERE active=1 GROUP BY collection ORDER BY collection")]
    finally: c.close()


def plain(s):
    """The words of s without capitals and accents, as Search takes them (web/js/find.js plain())."""
    return re.findall(r'[^\W_]+', ''.join(x for x in unicodedata.normalize('NFD', s) if unicodedata.category(x)[0] != 'M').casefold())


def fit(title, typed):
    """How well a title fits the words typed, the best first: 0 it is them, 1 it begins with them, 2 each begins a word of it, 3 each is
    somewhere in it. None: one is not."""
    words = plain(title); title, asked = ' '.join(words), ' '.join(typed)
    if not all(w in title for w in typed): return None
    return 0 if title == asked else 1 if title.startswith(asked) else 2 if all(any(x.startswith(w) for x in words) for w in typed) else 3


def catalog(path, kind='', collection='', health='', offset=0, title=''):
    c = connect(path)
    if c is None: return dict(configured=False, sources=[], total=0, totals={}, collections=[])
    try:
        where, args = filters(kind, collection, health)
        typed, order = plain(title)[:30], 'title COLLATE NOCASE,id'
        if typed:
            c.create_function('fit', 1, lambda t: fit(t, typed))
            where += ' AND fit(s.title) IS NOT NULL'; order = 'fit(s.title),' + order
        total = c.execute('SELECT count(*) FROM sources s WHERE ' + where, args).fetchone()[0]
        rows = c.execute('SELECT s.* FROM sources s WHERE ' + where + ' ORDER BY ' + order + ' LIMIT 30 OFFSET ?', args + [offset]).fetchall()
        totals = dict(c.execute('SELECT health,count(*) FROM sources WHERE active=1 GROUP BY health').fetchall())
        return dict(configured=True, sources=[dict(r) for r in rows], total=total, offset=offset,
                    totals=totals, collections=[r[0] for r in c.execute('SELECT DISTINCT collection FROM sources WHERE active=1 ORDER BY collection')])
    finally: c.close()


def filters(kind='', collection='', health=''):
    where, args = ['s.active=1'], []
    for col, val, allowed in [('kind', kind, KINDS), ('collection', collection, None), ('health', health, HEALTH)]:
        if val:
            if allowed and val not in allowed: raise ValueError('Unknown ' + col)
            where.append('s.' + col + '=?'); args.append(val)
    return ' AND '.join(where), args


def search(path, query, kind='', collection=''):
    """Keyword search over searchable sources of every kind; kind narrows it ("All means all", Dax 2026-12-03, 4.73.0)."""
    query = word(query, 'search text', 300)
    tokens = re.findall(r'\w+', query, flags=re.UNICODE)[:30]
    if not tokens: return dict(passages=[], query=query)
    # Every term is a quoted literal, never executable FTS syntax supplied by the caller.
    match = ' AND '.join('"' + t.replace('"', '""') + '"' for t in tokens)
    c = connect(path)
    if c is None: return dict(passages=[], query=query, configured=False)
    try:
        where, args = filters(kind, collection, 'ready')
        rows = c.execute('''SELECT p.id,p.text,p.pdf_page,p.printed_page,p.ordinal,s.id AS source_id,
          s.title,s.collection,s.kind,s.authorship,s.revision,s.health,s.indexed_at,r.metadata,
          bm25(passage_fts,2.0,1.0) AS rank FROM passage_fts
          JOIN passages p ON p.id=passage_fts.rowid JOIN sources s ON s.revision=p.revision
          JOIN revisions r ON r.id=p.revision WHERE passage_fts MATCH ? AND ''' + where +
          ' ORDER BY rank,p.id LIMIT 90', [match] + args).fetchall()
        counts, results = {}, []
        for row in rows:
            d = dict(row); meta = json.loads(d.pop('metadata')); sid = d['source_id']
            if counts.get(sid, 0) >= 3: continue
            counts[sid] = counts.get(sid, 0) + 1
            d.update(page_scheme=meta['page_scheme'], source_version=meta['source_version'])
            d.update(chapter=chapter_at(meta, d['ordinal'], 'passage'))
            results.append(d)
            if len(results) == 20: break
        return dict(passages=results, query=query, configured=True, mode='keyword', ranking='BM25, not confidence')
    finally: c.close()


def source(path, sid, revision=''):
    c = connect(path)
    if c is None: return None
    try:
        r = c.execute('''SELECT s.*,r.metadata,r.id AS selected_revision,r.created_at FROM sources s
          JOIN revisions r ON r.source_id=s.id AND r.id=COALESCE(NULLIF(?,''),s.revision)
          WHERE s.id=? AND (s.active=1 OR ?<>'')''', (revision, sid, revision)).fetchone()
        if r is None: return None
        d = dict(r);d.update(json.loads(d.pop('metadata')));d['revision'] = d.pop('selected_revision')
        d['indexed_at'] = d.pop('created_at');return d
    finally: c.close()



def chapter_at(meta, ordinal, field):
    for n, chapter in enumerate(meta.get('chapter_ranges', []), 1):
        if chapter[field + '_start'] <= ordinal < chapter[field + '_start'] + chapter[field + '_count']:
            return dict(number=n, label=chapter['label'], member=chapter['member'], linear=chapter['linear'], reader_offset=chapter['reader_start'])
    return None


def reader(path, sid, revision='', offset=0, pdf_page=None):
    if type(offset) is not int or not 0 <= offset <= 100000: raise ValueError('Invalid reader position')
    if pdf_page is not None and (type(pdf_page) is not int or pdf_page < 1): raise ValueError('Invalid PDF page')
    d = source(path, sid, revision)
    if not d: return None
    answer = dict(source_id=sid, revision=d['revision'], title=d['title'], file_format=d.get('file_format', 'unknown'),
                  available=False, blocks=[], total=0, offset=offset)
    c = connect(path)
    try:
        if not c.execute("SELECT 1 FROM sqlite_master WHERE name='reader_blocks' AND type='table'").fetchone():
            return dict(answer, reason='This revision predates the text reader. Reimport its reviewed extraction to read it here.')
        total = c.execute('SELECT count(*) FROM reader_blocks WHERE revision=?', (d['revision'],)).fetchone()[0]
        if not total: return dict(answer, reason='No reviewed readable text is stored for this revision. Check its extraction status or original.')
        if pdf_page is not None:
            row = c.execute('SELECT min(ordinal) FROM reader_blocks WHERE revision=? AND pdf_page=?', (d['revision'], pdf_page)).fetchone()
            if row[0] is None: raise ValueError('PDF page is not available')
            offset = row[0]
        if offset >= total: raise ValueError('Reader position is outside this source')
        rows = c.execute('SELECT ordinal,pdf_page,text FROM reader_blocks WHERE revision=? AND ordinal=?', (d['revision'], offset)).fetchall()
        return dict(answer, available=True, blocks=[dict(r, chapter=chapter_at(d, r['ordinal'], 'reader')) for r in rows], total=total, offset=offset)
    finally: c.close()


def original_file(path, root, sid, revision='', kind='pdf'):
    """The checked original: (file name, bytes). Same revision, same checksum, a real PDF or EPUB (kind), or ValueError."""
    if kind not in ORIGINAL_KINDS: raise ValueError('Unknown original kind')
    suffix, magic = ORIGINAL_KINDS[kind]
    d = source(path, sid, revision)
    if not d or not d.get('original'): raise ValueError('No local original is available for this source')
    f = relative_file(root, d['original'])
    if f.suffix.lower() != suffix or f.stat().st_size > ORIGINAL_LIMITS[suffix]: raise ValueError('Original is unavailable or too large')
    raw = f.read_bytes()
    if not raw.startswith(magic) or hashlib.sha256(raw).hexdigest() != d['original_sha256']:
        raise ValueError('The original changed; publish its new revision before opening it')
    return f.name, raw


def model_file(path, root, sid, revision=''):
    """The checked model file: (download name, bytes, format). A source whose format is a model's, the same revision,
    the same checksum and the format's first bytes, or ValueError (4.74.0)."""
    d = source(path, sid, revision)
    if not d or not d.get('original') or d.get('file_format') not in models.FORMATS: raise ValueError('No model file is available for this source')
    fmt = d['file_format']; f = relative_file(root, d['original'])
    if f.suffix.lower() != '.' + fmt or f.stat().st_size > ORIGINAL_LIMITS[f.suffix.lower()]: raise ValueError('Original is unavailable or too large')
    raw = f.read_bytes()
    if hashlib.sha256(raw).hexdigest() != d['original_sha256'] or not models.check(fmt, raw):
        raise ValueError('The original changed; publish its new revision before opening it')
    name = ' '.join(re.sub(r'[^A-Za-z0-9._ -]+', ' ', d.get('title') or '').split()).strip(' .-')[:80]
    if name.lower().endswith('.' + fmt): name = name[:-len(fmt) - 1]
    return (name or f.stem) + '.' + fmt, raw, fmt


def original(path, root, sid, revision=''):
    name, raw = original_file(path, root, sid, revision)
    return dict(filename=name, mime='application/pdf', base64=base64.b64encode(raw).decode('ascii'))


def api(path, query, ctx):
    def q(key, default=''): return (query.get(key) or [default])[0]
    db = location(ctx)
    try:
        if path == 'library/catalog':
            offset = int(q('offset', '0'))
            if not 0 <= offset <= 100000: raise ValueError('Invalid page')
            return 200, catalog(db, q('kind'), q('collection'), q('health'), offset, q('title')[:300])
        if path == 'library/search': return 200, search(db, q('q'), q('kind'), q('collection'))
        if path == 'library/source':
            d = source(db, q('id'), q('revision'))
            if not d: return 404, {'msg': 'Source not found'}
            return 200, d
        if path == 'library/read':
            d = reader(db, q('id'), q('revision'), int(q('offset', '0')), int(q('pdf_page')) if q('pdf_page') else None)
            return (200, d) if d else (404, {'msg': 'Source not found'})
        if path == 'library/original': return 200, original(db, roots(ctx), q('id'), q('revision'))
        if path == 'library/original.pdf':        # the PDF itself, for the browser's own viewer (4.68.0)
            name, raw = original_file(db, roots(ctx), q('id'), q('revision'))
            return 200, raw, {'type': 'application/pdf', 'name': name}
        if path == 'library/original.epub':       # the EPUB itself, for the book reader (4.69.0)
            name, raw = original_file(db, roots(ctx), q('id'), q('revision'), kind='epub')
            return 200, raw, {'type': 'application/epub+zip', 'name': name}
        if path == 'library/original.model':     # a 3D model, for the previewer and its download (4.74.0)
            name, raw, fmt = model_file(db, roots(ctx), q('id'), q('revision'))
            return 200, raw, {'type': models.TYPES[fmt], 'name': name}
        if path == 'library/ask': return 410, {'msg': 'Generated answers are retired. Search the sources instead.'}
        return 404, {'msg': 'Not found'}
    except (ValueError, UnicodeError): return 400, {'msg': 'Check the search, filters, or source revision.'}
    except (OSError, sqlite3.Error): return 503, {'msg': 'The library is unavailable. Your existing sources have been kept.'}
