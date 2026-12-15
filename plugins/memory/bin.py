# Mnemosyne's bin: one door into the library (docs/mnemosyne-bin.md, 4.73.0).
# Files arrive from an upload in the page or a drop folder; an AI sorter (Claude, Codex, Antigravity or a person)
# proposes where each belongs; the owner approves; approved items are extracted here and published add-only
# (library.publish_additions: a backup first, never a retirement). Standard library only. The bin never deletes an
# item: rejected ones keep their bytes; only expired upload parts and the previous staging folder are removed.
import base64, binascii, errno, hashlib, importlib.util, json, os, re, secrets, shutil, stat, subprocess, threading, time
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
try: import fcntl                     # Linux (the server)
except ImportError: fcntl = None
try: import msvcrt                    # Windows (tests only)
except ImportError: msvcrt = None

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(_HERE, file))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


library = _load('memory_library_for_bin', 'library.py')
models = library.models                                  # 3D models (4.74.0, docs/mnemosyne-models.md)

MAX_FILE = 64 * 1024 * 1024          # one file: the EPUB/DOCX archive limit
MAX_ITEMS = 5000
MAX_TOTAL = 10 * 1024 ** 3           # bytes of originals the bin may hold
DROP_SETTLE = 60                     # a dropped file is taken once it has not changed for this many seconds
NAME_MAX = 200
STATES = ('new', 'proposed', 'approved', 'rejected', 'kept', 'published')
FORMATS = ('pdf', 'epub', 'docx', 'md', 'txt') + models.FORMATS + ('other',)
SUFFIX = {'pdf': '.pdf', 'epub': '.epub', 'docx': '.docx', 'md': '.md', 'txt': '.txt', 'other': '', **{f: '.' + f for f in models.FORMATS}}
TOO_BIG = 'That file is larger than 64 MB.'
FULL = 'The bin is full: approve, reject or keep what is in it first.'
ITEM_ID = re.compile(r'^\d{8}-\d{6}-[0-9a-f]{12}$')


def location(ctx):
    return Path(os.environ.get('ARGUS_LIBRARY_BIN', str(Path(ctx.data_dir) / 'bin')))


def ensure(root):
    root = Path(root)
    for d in ('items', 'drop', 'uploads'): (root / d).mkdir(mode=0o700, parents=True, exist_ok=True)
    return root


_held = threading.local()


@contextmanager
def locked(root):
    """One change to the bin at a time, across the server's threads and the sorter's CLI: an exclusive lock on
    <bin>/.lock around taking files in, proposals, decisions and publishing's checks. Re-entrant within a thread.
    Not under it: review()'s staging folder, the upload parts and publish's copy and commit. They rely on the server
    running one POST at a time per plugin (argus_ui.py) and on propose() refusing approved items; the CLI does none of them."""
    root = ensure(root); key = str(root.resolve())
    held = getattr(_held, 'roots', None)
    if held is None: held = _held.roots = set()
    if key in held:
        yield; return
    with open(root / '.lock', 'a+b') as f:
        if fcntl: fcntl.flock(f, fcntl.LOCK_EX)
        elif msvcrt: f.seek(0); msvcrt.locking(f.fileno(), msvcrt.LK_LOCK, 1)
        held.add(key)
        try: yield
        finally:
            held.discard(key)
            if fcntl: fcntl.flock(f, fcntl.LOCK_UN)
            elif msvcrt: f.seek(0); msvcrt.locking(f.fileno(), msvcrt.LK_UNLCK, 1)


def _whole(value):
    """A lone surrogate (a name that was not UTF-8 on disk, a \\ud800 in JSON, an argv that was not UTF-8) becomes
    U+FFFD, so the text can always be written as UTF-8 (round-2 review, finding 6)."""
    return ''.join('�' if 0xd800 <= ord(ch) <= 0xdfff else ch for ch in value)


def _printable(value):
    """Control characters removed, lone surrogates made U+FFFD (_whole)."""
    return _whole(ch for ch in str(value or '') if ch >= ' ' and not 0x7f <= ord(ch) < 0xa0).strip()


def clean_name(name):
    """Display text only, never a path: the last segment, control characters removed, at most 200 characters."""
    return _printable(str(name or '').replace('\\', '/').split('/')[-1])[:NAME_MAX] or 'untitled'


def sniff(name, head, path=None):
    """The format from the name's suffix, believed only when the first bytes agree (a model's: models.sniff, which
    looks into a ZIP at path for a model file)."""
    suffix = Path(str(name)).suffix.lower()
    if suffix[1:] in models.FORMATS: return models.sniff(name, head, path) or 'other'
    if suffix == '.pdf': return 'pdf' if head.startswith(b'%PDF-') else 'other'
    if suffix in ('.epub', '.docx'): return suffix[1:] if head.startswith(b'PK\x03\x04') else 'other'
    if suffix in ('.md', '.markdown'): return 'md'
    if suffix == '.txt': return 'txt'
    return 'other'


def _text(value, limit):
    return _printable(value)[:limit]


def _origin(o):
    o = o if isinstance(o, dict) else {}
    return dict(via='upload' if o.get('via') == 'upload' else 'drop', device=_text(o.get('device'), 60), note=_text(o.get('note'), 200))


def _sha256(path):
    h = hashlib.sha256()
    with Path(path).open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''): h.update(block)
    return h.hexdigest()


def _read_json(path):
    try:
        with Path(path).open(encoding='utf-8') as f: d = json.load(f)
    except (OSError, ValueError): return None
    return d if isinstance(d, dict) else None


def _write_json(path, obj):
    path = Path(path); tmp = path.with_name('.' + path.name + '.tmp')
    with tmp.open('w', encoding='utf-8') as f: json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def _now_iso(now=None):
    return datetime.fromtimestamp(time.time() if now is None else now, timezone.utc).isoformat(timespec='seconds')


def _item_dirs(root):
    d = Path(root) / 'items'
    return [p for p in d.iterdir() if p.is_dir() and ITEM_ID.match(p.name)] if d.is_dir() else []


def _item(root, item_id):
    if not isinstance(item_id, str) or not ITEM_ID.match(item_id): raise ValueError('That item is not in the bin.')
    d = Path(root) / 'items' / item_id
    item = _read_json(d / 'item.json')
    if item is None: raise ValueError('That item is not in the bin.')
    return d, item


def usage(root):
    n = size = 0
    for d in _item_dirs(root):
        item = _read_json(d / 'item.json')
        if item: n += 1; size += int(item.get('size') or 0)
    return dict(items=n, bytes=size, full=n >= MAX_ITEMS or size >= MAX_TOTAL)


def items(root, state=''):
    """Every item, newest first, with its proposal and the owner's last decision (or None)."""
    out = []
    for d in _item_dirs(root):
        item = _read_json(d / 'item.json')
        if not item or (state and item.get('state') != state): continue
        out.append(dict(item, proposal=_read_json(d / 'proposal.json'), decision=_read_json(d / 'decision.json')))
    return sorted(out, key=lambda i: (i.get('received_at', ''), i['id']), reverse=True)


def receive(root, name, src, origin, known):
    """Take one file that is already on disk (an upload part or a drop) into the bin, under the bin's lock, so an
    upload and a drop of the same bytes cannot both pass the duplicate check. known: {sha256: {id, title}} of the
    library, or a function returning it (called only when the bin itself does not hold the bytes).
    {"item": ...}, or {"duplicate": {"bin": id}} / {"duplicate": {"source": {id, title}}} and src is left alone."""
    root = ensure(root); src = Path(src)
    with locked(root):
        size = src.stat().st_size
        if size > MAX_FILE: raise ValueError(TOO_BIG)
        sha = _sha256(src)
        for d in _item_dirs(root):
            other = _read_json(d / 'item.json')
            if other and other.get('sha256') == sha: return {'duplicate': {'bin': other['id']}}
        known = known() if callable(known) else known
        if sha in known: return {'duplicate': {'source': dict(known[sha])}}
        u = usage(root)
        if u['items'] >= MAX_ITEMS or u['bytes'] + size > MAX_TOTAL: raise ValueError(FULL)
        with src.open('rb') as f: head = f.read(models.HEAD)
        fmt = sniff(clean_name(name), head, src); now = time.time()
        item_id = datetime.fromtimestamp(now, timezone.utc).strftime('%Y%m%d-%H%M%S') + '-' + sha[:12]
        d = root / 'items' / item_id; original = d / ('original' + SUFFIX[fmt])
        d.mkdir(mode=0o700)
        item = dict(schema='mnemosyne-bin-item/1', id=item_id, name=clean_name(name), size=size, sha256=sha,
                    format=fmt, received_at=_now_iso(now), origin=_origin(origin), state='new')
        try:
            os.replace(src, original)
            _write_json(d / 'item.json', item)
        except BaseException:              # no half-made item: the file goes back where it was, the empty folder away
            try:
                if original.exists() and not src.exists(): os.replace(original, src)
                for leftover in d.iterdir():
                    if leftover.name.endswith('.tmp'): leftover.unlink()      # only the item.json temp this call wrote
                d.rmdir()
            except OSError: pass           # the original could not go back: it stays in its folder, never deleted
            raise
        return {'item': item}


SORTER = re.compile(r'^[A-Za-z0-9 ._-]{1,40}$')
ACTIONS = ('add', 'reject', 'keep')
VERDICTS = {'approve': 'approved', 'reject': 'rejected', 'keep': 'kept'}


def _not_published(item):
    if item.get('state') == 'published': raise ValueError('Already published.')


def propose(root, item_id, p):
    """A sorter's proposal for one item (replaces an earlier one). Any AI or person may propose; only the owner decides.
    Each proposal gets its own ref: the owner's decision names the ref they saw, so a later proposal is never approved unseen."""
    with locked(root): return _propose(root, item_id, p)


def _propose(root, item_id, p):
    d, item = _item(root, item_id)
    _not_published(item)
    if item.get('state') == 'approved': raise ValueError('Approved: reject or keep it first.')
    p = {k: _whole(v) if isinstance(v, str) else v for k, v in p.items()} if isinstance(p, dict) else {}   # a CLI argv that was not UTF-8
    action = p.get('action')
    if action not in ACTIONS: raise ValueError('Choose add, reject or keep.')
    sorter = p.get('sorter')
    if not isinstance(sorter, str) or not SORTER.match(sorter): raise ValueError('Name the sorter in up to 40 letters or digits.')
    reason = p.get('reason')
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 1000: raise ValueError('Give a reason of up to 1000 characters.')
    dup = p.get('duplicate_of') or ''
    if not re.fullmatch('(|[0-9a-f]{64})', dup): raise ValueError('duplicate_of must be a source id.')
    out = dict(action=action, sorter=sorter, reason=reason.strip(), duplicate_of=dup, proposed_at=_now_iso(), ref=secrets.token_hex(8))
    if action == 'add':
        if item['format'] == 'other': raise ValueError('This kind of file cannot be published yet.')
        kind = p.get('kind')
        if kind not in library.KINDS: raise ValueError('Choose a kind: ' + ', '.join(library.KINDS) + '.')
        if (item['format'] in models.FORMATS) != (kind == 'model'):
            raise ValueError('A 3D model is added as kind model.' if kind != 'model' else 'Only a 3D model file can be kind model.')
        out.update(collection=library.word(p.get('collection'), 'collection', 100),
                   key=library.word(p.get('key') or 'bin/' + item['sha256'][:16], 'source key', 200),
                   title=library.word(p.get('title'), 'title', 500), kind=kind,
                   authorship=library.word(p.get('authorship') or 'unknown', 'authorship', 200),
                   url=library.source_url(p.get('url') or ''))
    _write_json(d / 'proposal.json', out)
    item['state'] = 'proposed'; _write_json(d / 'item.json', item)
    return dict(item, proposal=out, decision=_read_json(d / 'decision.json'))


CHANGED = 'The sorter changed its suggestion since you looked: read it again, then decide.'
NO_UNDO = 'That can no longer be undone.'


def decide(root, item_id, verdict, seen):
    """The owner's verdict on what they saw: approve (a suggested add, proposed or kept), reject, keep, or undo the last verdict.
    seen is the ref of the proposal on the owner's screen ('' for none): a different one on disk is refused, so a
    re-sort between page load and Approve is never approved unseen. Nothing is deleted."""
    with locked(root): return _decide(root, item_id, verdict, seen)


def _decide(root, item_id, verdict, seen):
    d, item = _item(root, item_id)
    if verdict not in VERDICTS and verdict != 'undo': raise ValueError('Choose approve, reject or keep.')
    _not_published(item)
    proposal = _read_json(d / 'proposal.json'); ref = (proposal or {}).get('ref', '')
    if not isinstance(seen, str) or seen != ref: raise ValueError(CHANGED)
    state = item.get('state')
    if verdict == 'undo':
        last = _read_json(d / 'decision.json') or {}
        if last.get('verdict') not in VERDICTS or VERDICTS[last['verdict']] != state or last.get('proposal', '') != ref \
                or last.get('was') not in ('new', 'proposed', 'approved', 'rejected', 'kept'):
            raise ValueError(NO_UNDO)
        decision = dict(verdict='undo', undid=last['verdict'], at=_now_iso(), was=state, proposal=ref)
        item['state'] = last['was']
    else:
        if verdict == 'approve' and (state not in ('proposed', 'kept') or not proposal or proposal.get('action') != 'add'):
            raise ValueError('Sort it before approving.')
        decision = dict(verdict=verdict, at=_now_iso(), was=state, proposal=ref)
        item['state'] = VERDICTS[verdict]
    _write_json(d / 'decision.json', decision)
    _write_json(d / 'item.json', item)
    return dict(item, proposal=proposal, decision=decision)


# --- Uploads from the page: base64 chunks inside JSON (POST stays JSON-only) -----------------------------------
CHUNK = 524288                       # raw bytes per chunk; plugin.json's max_body leaves room for base64 and JSON
UPLOAD_TTL = 3600                    # an unfinished upload is removed after an hour
UPLOAD_ID = re.compile(r'^[0-9a-f]{32}$')
UPLOADS_OPEN = 8                     # unfinished uploads kept at once (4.74.5): a ninth makes room by dropping the oldest
AGAIN = 'Send the file again from the start.'


class Again(ValueError):
    """An upload that a fresh start can fix (cut off, out of order, expired): the page offers Send again.
    Every other refusal (too big, empty, the bin full) is final for that file, and the page moves on."""


def _expire_uploads(up, now):
    """An upload is removed an hour after its last chunk; a part whose record is gone, an hour after it was written."""
    for meta in up.glob('*.json'):
        m = _read_json(meta)
        if m is None or now - float(m.get('at') or m.get('started') or 0) > UPLOAD_TTL:
            meta.with_suffix('.part').unlink(missing_ok=True); meta.unlink(missing_ok=True)
    for part in up.glob('*.part'):
        try:
            if not part.with_suffix('.json').exists() and now - part.stat().st_mtime > UPLOAD_TTL: part.unlink()
        except OSError: pass


def _received(item=None, duplicate=None, name=''):
    if duplicate:
        source = duplicate.get('source')
        return dict(done=True, duplicate=duplicate,
                    msg=f'Already in the library: {source["title"]}.' if source else 'Already in the bin.')
    return dict(done=True, item=item, msg=f'Added {item["name"]} to the bin.')


def upload_chunk(root, body, known, now=None):
    """One chunk {upload, name, size, index, data (base64), device}. Index 0 with upload "" starts a new upload;
    later chunks come in order. When every byte is there the file is received (known: a dict, or a function
    returning one, called only then). {"upload", "received"} until done, then {"done": true, "item"|"duplicate", "msg"}."""
    root = ensure(root); up = root / 'uploads'; now = time.time() if now is None else now
    _expire_uploads(up, now)
    b = body if isinstance(body, dict) else {}
    index, size, data, upload = b.get('index'), b.get('size'), b.get('data'), b.get('upload') or ''
    if type(index) is not int or type(size) is not int or not isinstance(data, str) or not isinstance(upload, str): raise Again(AGAIN)
    if size > MAX_FILE: raise ValueError(TOO_BIG)
    if size <= 0: raise ValueError('That file is empty.')
    try: raw = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error): raise Again(AGAIN)
    if not raw or len(raw) > CHUNK: raise Again(AGAIN)
    if index == 0 and not upload:
        # the parts on disk count against the bin's room too, and at most UPLOADS_OPEN are kept (4.74.5): new uploads that
        # were never finished had each been allowed 64 MB for an hour, however many, past the bin's 10 GB
        opened = sorted(((m, f) for f in up.glob('*.json') for m in [_read_json(f)] if m), key=lambda x: float(x[0].get('at') or x[0].get('started') or 0))
        cut = max(0, len(opened) - UPLOADS_OPEN + 1)
        u = usage(root)
        if u['full'] or u['bytes'] + sum(int(m.get('size') or 0) for m, _ in opened[cut:]) + size > MAX_TOTAL: raise ValueError(FULL)
        for _, f in opened[:cut]:                  # only once this one is taken: that upload is asked to start again
            f.with_suffix('.part').unlink(missing_ok=True); f.unlink(missing_ok=True)
        upload = secrets.token_hex(16)
        meta = dict(name=clean_name(b.get('name')), size=size, device=_text(b.get('device'), 60), next=0, received=0, started=now)
    else:
        meta = _read_json(up / f'{upload}.json') if UPLOAD_ID.match(upload) else None
        if not meta or meta.get('next') != index or meta.get('size') != size: raise Again(AGAIN)
    if meta['received'] + len(raw) > size: raise Again(AGAIN)
    part = up / f'{upload}.part'
    with part.open('ab') as f: f.write(raw)
    meta.update(next=index + 1, received=meta['received'] + len(raw), at=now)
    if meta['received'] < size:
        _write_json(up / f'{upload}.json', meta)
        return dict(upload=upload, received=meta['received'])
    (up / f'{upload}.json').unlink(missing_ok=True)
    try: r = receive(root, meta['name'], part, dict(via='upload', device=meta['device']), known)
    finally:
        if part.exists(): part.unlink()      # a duplicate (its bytes are already kept) or a file the bin could not take
    return _received(r.get('item'), r.get('duplicate'))


# --- Staging and publishing what the owner approved ------------------------------------------------------------
REVIEW_MAX = 25
TOOL_OVERRIDE = {}       # tests: {"pdftotext": [python, fake]}; otherwise ARGUS_PDFTOTEXT / ARGUS_PDFINFO, then PATH
EXTRACTION = 'mnemosyne-bin/1'
LITTLE = 'Very little extracted text; inspect for scan or incomplete extraction'     # the 2026-11-22 catalog's words
DAMAGED = 'Damaged characters in extraction'
PAGES = 'Extracted page separators disagree with physical PDF pages'
NO_PDF_TOOL = 'No PDF text extractor on this server.'
PDF_FAILED = 'PDF text extraction failed.'
NO_DOCX = 'Word files need the optional DOCX importer on this server.'
UNREADABLE = 'The file could not be read; it may be damaged.'
DISK_ERRORS = {errno.ENOSPC, errno.EROFS, errno.EIO} | ({errno.EDQUOT} if hasattr(errno, 'EDQUOT') else set())


def _tool(name):
    if name in TOOL_OVERRIDE: return list(TOOL_OVERRIDE[name])
    path = os.environ.get('ARGUS_' + name.upper()) or shutil.which(name)
    return [path] if path else None


def _run(argv, timeout=120):
    """(exit code, stdout), or None when the program is not there. An argument list, never a shell."""
    try: p = subprocess.run(argv, capture_output=True, timeout=timeout)
    except FileNotFoundError: return None
    except (OSError, subprocess.TimeoutExpired): return (-1, b'')
    return p.returncode, p.stdout


def _write_text(out, rel, text):
    path = Path(out) / rel; path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf-8', newline='') as f: f.write(text)
    return rel


def _plain(src, out, base):
    raw = src.read_bytes()
    try: text = raw.decode('utf-8-sig')
    except UnicodeError: return dict(health='suspect', diagnostic=DAMAGED)
    if library.damaged(text): return dict(health='suspect', diagnostic=DAMAGED)
    if not text.strip(): return dict(health='suspect', diagnostic=LITTLE)
    target = Path(out) / base / 'text.txt'; target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(raw)                  # the file itself: its hash is the item's, so it is known when it comes again
    return dict(health='ready', text=f'{base}/text.txt')


def _pdf(src, out, base):
    tool = _tool('pdftotext')
    if not tool: return dict(health='pending', diagnostic=NO_PDF_TOOL)
    pages = None; info = _tool('pdfinfo')
    if info:
        r = _run(info + [str(src)], 60)
        m = re.search(rb'^Pages:\s+(\d+)', r[1], re.M) if r and r[0] == 0 else None
        if m: pages = int(m.group(1))
    target = Path(out) / base / 'text.txt'; target.parent.mkdir(parents=True, exist_ok=True)
    r = _run(tool + ['-enc', 'UTF-8', '-layout', str(src), str(target)])
    if r is None: return dict(health='pending', diagnostic=NO_PDF_TOOL)
    held = dict(page_scheme='pdf', physical_pages=pages)
    if r[0] != 0 or not target.is_file(): return dict(held, health='failed', diagnostic=PDF_FAILED)
    try: text = target.read_bytes().decode('utf-8')
    except UnicodeError: return dict(held, health='suspect', diagnostic=DAMAGED)
    parts = text.split('\f')
    if len(parts) > 1 and not parts[-1].strip(): parts.pop()
    if library.damaged(text): return dict(held, health='suspect', diagnostic=DAMAGED)
    if pages is not None and len(parts) != pages: return dict(held, health='suspect', diagnostic=PAGES)
    chars = [len(''.join(p.split())) for p in parts]
    if sum(chars) < 200 or 2 * sum(c < 20 for c in chars) > len(chars): return dict(held, health='suspect', diagnostic=LITTLE)
    return dict(held, health='ready', text=f'{base}/text.txt')


def _epub(src, out, base):
    epub = _load('memory_epub_for_bin', 'epub.py')
    try: x = epub.extract(src)
    except ValueError as e: return dict(health='suspect', diagnostic=str(e)[:200])
    chapters = [dict(member=c['member'], label=c['label'], linear=c['linear'],
                     text=_write_text(out, f'{base}/chapter-{n:04}.txt', c['text'])) for n, c in enumerate(x['chapters'], 1)]
    return dict(health='ready', chapters=chapters, extraction_version=x['extraction_version'],
                diagnostic='EPUB text extraction; images and layout are not reproduced.')


def _docx(src, out, base):
    docx_import = _load('memory_docx_for_bin', 'docx_import.py')
    try: x = docx_import.extract(src)
    except ValueError as e:
        msg = str(e)
        if 'optional' in msg or 'python-docx' in msg: return dict(health='pending', diagnostic=NO_DOCX)
        return dict(health='suspect', diagnostic=msg[:200])
    return dict(health='ready', text=_write_text(out, f'{base}/text.txt', x['text']), extraction_version=x['extraction_version'],
                diagnostic='DOCX body paragraphs and table cells in document order. Tables are linearized; styling and pagination are not reproduced.')


def _model(src, out, base, fmt):
    """A 3D model (4.74.0): its card as the searchable text, what it lacks as the diagnostic; held when unsafe or unreadable."""
    try: info = models.inspect(src, fmt)
    except ValueError as e: return dict(health='suspect', diagnostic=str(e)[:200])
    return dict(health='ready', text=_write_text(out, f'{base}/text.txt', models.card(info)), diagnostic=models.notes(info),
                extraction_version=models.EXTRACTION)


def extract(item_dir, item, out):
    """The manifest fields of one item, all but collection, key, title, kind: its health and, when ready, its
    text (written under out/<id>/). PDFs and EPUBs keep their original whatever the health, when small enough;
    a model keeps it when it could be inspected (so a held model is never served)."""
    fmt = item['format']; src = Path(item_dir) / ('original' + SUFFIX[fmt]); base = item['id']
    rec = dict(file_format=fmt, page_scheme='none', health='ready', diagnostic='', original='', original_sha256='',
               extraction_version=EXTRACTION, source_version=item['sha256'])
    reader = {'md': _plain, 'txt': _plain, 'pdf': _pdf, 'epub': _epub, 'docx': _docx}.get(fmt)
    if fmt in models.FORMATS: reader = lambda src, out, base: _model(src, out, base, fmt)
    if not reader: rec.update(health='catalog-only', diagnostic='This kind of file cannot be published yet.')
    else:
        try: rec.update(reader(src, out, base))
        except OSError as e:
            if e.errno in DISK_ERRORS: raise     # this server's disk, not the file: the review stops and says the bin is unavailable
            rec.update(health='suspect', diagnostic=UNREADABLE)
        except Exception:                        # one damaged file is held with a plain reason; it never stops the review
            rec.update(health='suspect', diagnostic=UNREADABLE)
        if rec['health'] != 'ready':             # a held item publishes no half-written text
            for k in ('text', 'chapters'): rec.pop(k, None)
    if (fmt in ('pdf', 'epub') or fmt in models.FORMATS and rec['health'] == 'ready') and item['size'] <= library.ORIGINAL_LIMITS['.' + fmt]:
        rec.update(original=f'bin/{item["sha256"]}.{fmt}', original_sha256=item['sha256'])
    return rec


def _record(item, proposal, fields, text_root):
    """The item's manifest record; if the library would refuse its text, the same record held (suspect) instead."""
    rec = dict(fields, collection=proposal['collection'], key=proposal['key'], title=proposal['title'],
               kind=proposal['kind'], authorship=proposal['authorship'], url=proposal['url'])
    one = lambda r: dict(schema='mnemosyne-manifest/1', complete=False, mode='add', collections=[r['collection']], sources=[r])
    try: library.prepare(one(rec), text_root, additive=True)
    except ValueError as e:
        rec = {k: v for k, v in rec.items() if k not in ('text', 'chapters')}
        rec.update(health='suspect', diagnostic=str(e)[:200])
        library.prepare(one(rec), text_root, additive=True)
    return rec


def review(root, db, now=None):
    """Stage up to 25 approved items (oldest first) into a fresh staging/ and review them as one add-only
    publication. Nothing in the catalog changes. Refused when an item would replace a searchable source with
    text that is not searchable (a sorter's reused key). {plan, counts, remaining, items: [{id, name, collection,
    title, kind, health, diagnostic, action, previous_title}]} (previous_title: the source it updates or restores)"""
    root = ensure(root)
    approved = sorted(items(root, 'approved'), key=lambda i: (i.get('received_at', ''), i['id']))
    if not approved: raise ValueError('Nothing is approved yet.')
    batch = approved[:REVIEW_MAX]
    staging = root / 'staging'
    if staging.exists(): shutil.rmtree(staging)          # the previous review's copies only
    text_root = staging / 'text'; originals = staging / 'originals'
    text_root.mkdir(parents=True); originals.mkdir()
    sources, seen = [], {}
    for it in batch:
        p = it['proposal']; ident = (p['collection'], p['key'])
        if ident in seen: raise ValueError(f'{seen[ident]} and {it["name"]} share one collection and key: re-sort one of them.')
        seen[ident] = it['name']
        fields = extract(root / 'items' / it['id'], it, text_root)
        if fields['original']:
            target = originals / fields['original']; target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(root / 'items' / it['id'] / ('original' + SUFFIX[it['format']]), target)
        sources.append(_record(it, p, fields, text_root))
    manifest = dict(schema='mnemosyne-manifest/1', complete=False, mode='add',
                    collections=sorted({s['collection'] for s in sources}), sources=sources)
    report = library.review_additions(db, manifest, text_root, originals)
    for it, r in zip(batch, report['items']):
        if r['action'] == 'changed' and r['previous_health'] == 'ready' and r['health'] != 'ready':
            raise ValueError(f'{it["name"]} would replace "{r["previous_title"]}", which is searchable, with text that is not. '
                             'Reject it, or ask the sorter for a new key.')
    # what the owner approved, exactly: publish refuses if a proposal or a decision changed after this review
    seen = [dict(id=it['id'], proposal=(it['proposal'] or {}).get('ref', ''), decided=(it['decision'] or {}).get('at', '')) for it in batch]
    _write_json(staging / 'plan.json', dict(plan=report['plan'], items=seen, manifest=manifest))
    return dict(plan=report['plan'], counts=report['counts'], remaining=len(approved) - len(batch),
                items=[dict(id=it['id'], name=it['name'], collection=s['collection'], title=s['title'], kind=s['kind'],
                            health=s['health'], diagnostic=s['diagnostic'], action=r['action'],
                            previous_title=r['previous_title'] if r['action'] in ('changed', 'restored') else None)
                       for it, s, r in zip(batch, sources, report['items'])])


AGAIN_REVIEW = 'Review again.'
NOT_RECORDED = ('Published to the library, but the bin could not mark them as published. '
                'Choose Publish approved again: it finds them already in the library and brings the bin up to date.')


def publish(root, db, originals_root, backups_root, plan):
    """Publish the last review, if it is still the one the owner saw (the same items, proposals and decisions, and the
    same catalog): originals first (content-addressed), then library.publish_additions (a backup of the catalog
    first). Any change since the review answers "Review again." {published, searchable, held, backup}"""
    root = Path(root); staging = root / 'staging'
    with locked(root):
        saved = _read_json(staging / 'plan.json')
        if not saved or not isinstance(plan, str) or saved.get('plan') != plan: raise ValueError(AGAIN_REVIEW)
        for seen in saved['items']:
            if not isinstance(seen, dict): raise ValueError(AGAIN_REVIEW)
            d, item = _item(root, seen.get('id'))
            if (item.get('state') != 'approved' or (_read_json(d / 'proposal.json') or {}).get('ref', '') != seen.get('proposal')
                    or (_read_json(d / 'decision.json') or {}).get('at', '') != seen.get('decided')):
                raise ValueError(AGAIN_REVIEW)
    sources = saved['manifest']['sources']
    try:                                         # the catalog's own check first, so a stale review copies no originals
        if library.review_additions(db, saved['manifest'], staging / 'text', staging / 'originals')['plan'] != plan:
            raise ValueError(AGAIN_REVIEW)
    except ValueError as e: raise ValueError(AGAIN_REVIEW) from e
    for s in sources:
        if not s.get('original'): continue
        dst = Path(originals_root) / s['original']
        if dst.exists():
            if _sha256(dst) != s['original_sha256']: raise ValueError('Another file already has this original\'s name; nothing was published.')
            continue
        dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        tmp = dst.with_name('.' + dst.name + '.tmp'); shutil.copyfile(staging / 'originals' / s['original'], tmp); os.replace(tmp, dst)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    backup, n = Path(backups_root) / f'{stamp}-bin', 1
    while backup.exists(): n += 1; backup = Path(backups_root) / f'{stamp}-bin-{n}'     # a second publication in the same second
    try: out = library.publish_additions(db, saved['manifest'], staging / 'text', plan, backup, originals_root)
    except ValueError as e:
        if 'review again' in str(e).lower(): raise ValueError(AGAIN_REVIEW) from e
        raise
    try:                                         # the catalog has them now: a failure here must not say "nothing was changed"
        with locked(root):
            for seen, s in zip(saved['items'], sources):
                d, item = _item(root, seen['id']); sid = library.source_id(s['collection'], s['key'])
                item.update(state='published', published=dict(id=sid, revision=library.source(db, sid)['revision'],
                                                              health=s['health'], diagnostic=s['diagnostic'], at=_now_iso()))
                _write_json(d / 'item.json', item)
    except Exception as e: raise ValueError(NOT_RECORDED) from e
    searchable = sum(s['health'] == 'ready' for s in sources)
    return dict(published=len(sources), searchable=searchable, held=len(sources) - searchable, backup=out['backup'])


def _free_prefix(folder, names, now):
    """<seconds>-, or <seconds>.<n>- when any of names is taken under it, so a file and its sidecar keep one prefix."""
    folder.mkdir(mode=0o700, exist_ok=True)
    prefix, n = f'{int(now)}-', 1
    while any(os.path.lexists(folder / (prefix + name)) for name in names): n += 1; prefix = f'{int(now)}.{n}-'
    return prefix


def _set_aside(f, folder, now, prefix=None):
    """Into folder as <prefix><name> (_free_prefix): never over an earlier one. Only the bin writes there, under its lock."""
    os.replace(f, folder / ((prefix or _free_prefix(folder, [f.name], now)) + f.name))


SIDE_MAX = 4096                      # a sidecar is {"device", "note"}: a few hundred bytes


def _sidecar(side):
    """(origin, state) of a drop's <file>.origin.json: state 'none' (there is none), 'ok' (a small regular file, read),
    or 'bad' (a link, a FIFO, a device, too large, unreadable or not a JSON object). It is never followed, never waited
    on and never read past 4 KB (round-2 review, finding 2)."""
    try: st = side.lstat()
    except FileNotFoundError: return {}, 'none'
    except OSError: return {}, 'bad'
    if not stat.S_ISREG(st.st_mode) or st.st_size > SIDE_MAX: return {}, 'bad'
    try:
        fd = os.open(side, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0) | getattr(os, 'O_BINARY', 0))
        with os.fdopen(fd, 'rb') as f:
            if not stat.S_ISREG(os.fstat(f.fileno()).st_mode): return {}, 'bad'      # swapped since the lstat
            raw = f.read(SIDE_MAX + 1)
        d = json.loads(raw.decode('utf-8-sig')) if len(raw) <= SIDE_MAX else None    # -sig: PowerShell 5 writes a BOM
    except (OSError, ValueError, RecursionError): return {}, 'bad'    # 4 KB of "[" nests deep enough on Windows (round 3, 2)
    return (d, 'ok') if isinstance(d, dict) else ({}, 'bad')


def _aside(f, side, folder, now):
    """A drop the bin could not take, with its sidecar, into drop/<folder>/ under one prefix; a failure here only
    leaves it in place."""
    try: prefix = _free_prefix(folder, [f.name, side.name], now)
    except OSError: return
    for g in (f, side):
        try:
            if os.path.lexists(g): _set_aside(g, folder, now, prefix)
        except OSError: pass


def _gone(path):
    """Remove the bin's own temporary copy; a failure leaves it for the next pass's .taking-* clean-up."""
    try: path.unlink(missing_ok=True)
    except OSError: pass


# an error opening or reading the drop itself that is the file's own (its permissions, a loop, a device without a
# reader): set aside. Anything else (EMFILE, ENFILE, ...) is this server's state, and the drop waits (round 3, finding 3).
FILE_FAULTS = {errno.EACCES, errno.EPERM} | {getattr(errno, n) for n in ('ELOOP', 'ENXIO') if hasattr(errno, n)}


def ingest_drops(root, known, now=None):
    """Take settled files from drop/ (regular files only: not dotfiles, *.part or sidecars). A <file>.origin.json
    sidecar ({"device", "note"}) travels with its file; one that is not a small regular file is set aside in
    drop/.unreadable and its file taken without it. Duplicates, files over 64 MB, links and files this server cannot
    read are set aside in drop/.duplicates, .too-large, .links and .unreadable, never deleted. A file with a second
    name elsewhere (a hard link) is copied, so its bytes cannot change behind the bin. Any other failure (the bin's
    own folder, the catalog) leaves the file where it is, counted in "stuck", to be tried again on the next pass; a full
    or failing disk also sets "disk" and ends the pass, so the bin still lists and decides (round 3, finding 1).
    known: a dict, or a function returning one, called only when a settled drop needs it."""
    root = ensure(root); drop = root / 'drop'; now = time.time() if now is None else now
    out = dict(taken=0, duplicates=0, waiting=0, set_aside=0, stuck=0, full=False, disk=False)
    cache = {}
    def lazy():
        if 'known' not in cache: cache['known'] = known() if callable(known) else known
        return cache['known']
    with locked(root):
        for left in drop.glob('.taking-*'):      # a copy that a crash left behind: its drop is still there, and no pass runs but this one
            try: left.unlink()
            except OSError: pass
        for f in sorted(drop.iterdir()):
            if f.name.startswith('.') or f.name.endswith(('.part', '.origin.json')): continue
            side = f.with_name(f.name + '.origin.json'); copy = None
            try:
                st = f.lstat()
                if stat.S_ISLNK(st.st_mode):
                    out['set_aside'] += 1; _aside(f, side, drop / '.links', now); continue
                if not stat.S_ISREG(st.st_mode): continue          # a folder or a device file: not a drop
                if now - st.st_mtime < DROP_SETTLE: out['waiting'] += 1; continue
                if st.st_size > MAX_FILE: raise ValueError(TOO_BIG)      # before any copy: a huge hard link never fills the disk
                note, side_state = _sidecar(side)
                if side_state == 'bad':
                    try: _set_aside(side, drop / '.unreadable', now)
                    except OSError: pass                 # it stays; a name ending .origin.json is never taken in
                origin = dict(note, via='drop')
                if st.st_nlink > 1:
                    copy = drop / f'.taking-{secrets.token_hex(8)}'; shutil.copyfile(f, copy)
                r = receive(root, f.name, copy or f, origin, lazy)
            except ValueError as e:
                if copy: _gone(copy)
                if str(e) == FULL: out['full'] = True; break
                if str(e) == TOO_BIG: out['set_aside'] += 1; _aside(f, side, drop / '.too-large', now); continue
                out['stuck'] += 1; continue              # not the file's fault: it stays, and the next pass tries again
            except OSError as e:
                if copy: _gone(copy)
                if e.errno in DISK_ERRORS: out['stuck'] += 1; out['disk'] = True; break    # no drop can come in now; the rest wait
                if not os.path.lexists(f): continue      # taken away while the bin looked
                if e.errno in FILE_FAULTS and e.filename2 is None and e.filename is not None and str(e.filename) == str(f):
                    out['set_aside'] += 1; _aside(f, side, drop / '.unreadable', now); continue     # the drop itself cannot be read
                out['stuck'] += 1; continue              # the bin or the server failed: the drop is fine, it waits
            if 'duplicate' in r:
                if copy: _gone(copy)
                out['duplicates'] += 1; _aside(f, side, drop / '.duplicates', now); continue
            out['taken'] += 1
            try:                                 # the item is in: a name left behind comes back as a duplicate, a sidecar stays put
                if copy: f.unlink()              # only this name: the bytes are the bin's own copy now, the other name keeps its own
            except OSError: pass
            try:
                if side_state == 'ok' and _sidecar(side)[1] == 'ok': os.replace(side, root / 'items' / r['item']['id'] / 'origin.json')
            except OSError: pass
    return out
