# Mnemosyne's bin: one door into the library (docs/mnemosyne-bin.md, 4.73.0).
# Files arrive from an upload in the page or a drop folder; an AI sorter (Claude, Codex, Antigravity or a person)
# proposes where each belongs; the owner approves; approved items are extracted here and published add-only
# (library.publish_additions: a backup first, never a retirement). Standard library only. The bin never deletes an
# item: rejected ones keep their bytes; only expired upload parts and the previous staging folder are removed.
import base64, binascii, hashlib, importlib.util, json, os, re, secrets, shutil, subprocess, time
from datetime import datetime, timezone
from pathlib import Path

_HERE = os.path.dirname(os.path.abspath(__file__))


def _load(name, file):
    spec = importlib.util.spec_from_file_location(name, os.path.join(_HERE, file))
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


library = _load('memory_library_for_bin', 'library.py')

MAX_FILE = 64 * 1024 * 1024          # one file: the EPUB/DOCX archive limit
MAX_ITEMS = 5000
MAX_TOTAL = 10 * 1024 ** 3           # bytes of originals the bin may hold
DROP_SETTLE = 60                     # a dropped file is taken once it has not changed for this many seconds
NAME_MAX = 200
STATES = ('new', 'proposed', 'approved', 'rejected', 'kept', 'published')
FORMATS = ('pdf', 'epub', 'docx', 'md', 'txt', 'other')
SUFFIX = {'pdf': '.pdf', 'epub': '.epub', 'docx': '.docx', 'md': '.md', 'txt': '.txt', 'other': ''}
TOO_BIG = 'That file is larger than 64 MB.'
FULL = 'The bin is full: approve, reject or keep what is in it first.'
ITEM_ID = re.compile(r'^\d{8}-\d{6}-[0-9a-f]{12}$')


def location(ctx):
    return Path(os.environ.get('ARGUS_LIBRARY_BIN', str(Path(ctx.data_dir) / 'bin')))


def ensure(root):
    root = Path(root)
    for d in ('items', 'drop', 'uploads'): (root / d).mkdir(mode=0o700, parents=True, exist_ok=True)
    return root


def clean_name(name):
    """Display text only, never a path: the last segment, control characters removed, at most 200 characters."""
    name = str(name or '').replace('\\', '/').split('/')[-1]
    name = ''.join(ch for ch in name if ch >= ' ' and not 0x7f <= ord(ch) < 0xa0).strip()
    return name[:NAME_MAX] or 'untitled'


def sniff(name, head):
    """The format from the name's suffix, believed only when the first bytes agree."""
    suffix = Path(str(name)).suffix.lower()
    if suffix == '.pdf': return 'pdf' if head.startswith(b'%PDF-') else 'other'
    if suffix in ('.epub', '.docx'): return suffix[1:] if head.startswith(b'PK\x03\x04') else 'other'
    if suffix in ('.md', '.markdown'): return 'md'
    if suffix == '.txt': return 'txt'
    return 'other'


def _text(value, limit):
    return ''.join(ch for ch in str(value or '') if ch >= ' ' and not 0x7f <= ord(ch) < 0xa0).strip()[:limit]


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
    """Take one file that is already on disk (an upload part or a drop) into the bin.
    {"item": ...}, or {"duplicate": {"bin": id}} / {"duplicate": {"source": {id, title}}} and src is left alone."""
    root = ensure(root); src = Path(src)
    size = src.stat().st_size
    if size > MAX_FILE: raise ValueError(TOO_BIG)
    sha = _sha256(src)
    for d in _item_dirs(root):
        other = _read_json(d / 'item.json')
        if other and other.get('sha256') == sha: return {'duplicate': {'bin': other['id']}}
    if sha in known: return {'duplicate': {'source': dict(known[sha])}}
    u = usage(root)
    if u['items'] >= MAX_ITEMS or u['bytes'] + size > MAX_TOTAL: raise ValueError(FULL)
    with src.open('rb') as f: head = f.read(8)
    fmt = sniff(clean_name(name), head); now = time.time()
    item_id = datetime.fromtimestamp(now, timezone.utc).strftime('%Y%m%d-%H%M%S') + '-' + sha[:12]
    d = root / 'items' / item_id
    d.mkdir(mode=0o700)
    os.replace(src, d / ('original' + SUFFIX[fmt]))
    item = dict(schema='mnemosyne-bin-item/1', id=item_id, name=clean_name(name), size=size, sha256=sha,
                format=fmt, received_at=_now_iso(now), origin=_origin(origin), state='new')
    _write_json(d / 'item.json', item)
    return {'item': item}


SORTER = re.compile(r'^[A-Za-z0-9 ._-]{1,40}$')
ACTIONS = ('add', 'reject', 'keep')
VERDICTS = {'approve': 'approved', 'reject': 'rejected', 'keep': 'kept'}


def _not_published(item):
    if item.get('state') == 'published': raise ValueError('Already published.')


def propose(root, item_id, p):
    """A sorter's proposal for one item (replaces an earlier one). Any AI or person may propose; only the owner decides."""
    d, item = _item(root, item_id)
    _not_published(item)
    if item.get('state') == 'approved': raise ValueError('Approved: reject or keep it first.')
    p = p if isinstance(p, dict) else {}
    action = p.get('action')
    if action not in ACTIONS: raise ValueError('Choose add, reject or keep.')
    sorter = p.get('sorter')
    if not isinstance(sorter, str) or not SORTER.match(sorter): raise ValueError('Name the sorter in up to 40 letters or digits.')
    reason = p.get('reason')
    if not isinstance(reason, str) or not reason.strip() or len(reason) > 1000: raise ValueError('Give a reason of up to 1000 characters.')
    dup = p.get('duplicate_of') or ''
    if not re.fullmatch('(|[0-9a-f]{64})', dup): raise ValueError('duplicate_of must be a source id.')
    out = dict(action=action, sorter=sorter, reason=reason.strip(), duplicate_of=dup, proposed_at=_now_iso())
    if action == 'add':
        if item['format'] == 'other': raise ValueError('This kind of file cannot be published yet.')
        kind = p.get('kind')
        if kind not in library.KINDS: raise ValueError('Choose a kind: ' + ', '.join(library.KINDS) + '.')
        out.update(collection=library.word(p.get('collection'), 'collection', 100),
                   key=library.word(p.get('key') or 'bin/' + item['sha256'][:16], 'source key', 200),
                   title=library.word(p.get('title'), 'title', 500), kind=kind,
                   authorship=library.word(p.get('authorship') or 'unknown', 'authorship', 200),
                   url=library.source_url(p.get('url') or ''))
    _write_json(d / 'proposal.json', out)
    item['state'] = 'proposed'; _write_json(d / 'item.json', item)
    return dict(item, proposal=out, decision=_read_json(d / 'decision.json'))


def decide(root, item_id, verdict):
    """The owner's verdict: approve (a proposed add only), reject or keep. Nothing is deleted."""
    d, item = _item(root, item_id)
    if verdict not in VERDICTS: raise ValueError('Choose approve, reject or keep.')
    _not_published(item)
    proposal = _read_json(d / 'proposal.json')
    if verdict == 'approve' and (item.get('state') != 'proposed' or not proposal or proposal.get('action') != 'add'):
        raise ValueError('Sort it before approving.')
    decision = dict(verdict=verdict, at=_now_iso())
    _write_json(d / 'decision.json', decision)
    item['state'] = VERDICTS[verdict]; _write_json(d / 'item.json', item)
    return dict(item, proposal=proposal, decision=decision)


# --- Uploads from the page: base64 chunks inside JSON (POST stays JSON-only) -----------------------------------
CHUNK = 524288                       # raw bytes per chunk; plugin.json's max_body leaves room for base64 and JSON
UPLOAD_TTL = 3600                    # an unfinished upload is removed after an hour
UPLOAD_ID = re.compile(r'^[0-9a-f]{32}$')
AGAIN = 'Send the file again from the start.'


def _expire_uploads(up, now):
    for meta in up.glob('*.json'):
        m = _read_json(meta)
        if m is None or now - float(m.get('started') or 0) > UPLOAD_TTL:
            meta.with_suffix('.part').unlink(missing_ok=True); meta.unlink(missing_ok=True)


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
    if type(index) is not int or type(size) is not int or not isinstance(data, str) or not isinstance(upload, str): raise ValueError(AGAIN)
    if size > MAX_FILE: raise ValueError(TOO_BIG)
    if size <= 0: raise ValueError('That file is empty.')
    try: raw = base64.b64decode(data, validate=True)
    except (ValueError, binascii.Error): raise ValueError(AGAIN)
    if not raw or len(raw) > CHUNK: raise ValueError(AGAIN)
    if index == 0 and not upload:
        if usage(root)['full']: raise ValueError(FULL)
        upload = secrets.token_hex(16)
        meta = dict(name=clean_name(b.get('name')), size=size, device=_text(b.get('device'), 60), next=0, received=0, started=now)
    else:
        meta = _read_json(up / f'{upload}.json') if UPLOAD_ID.match(upload) else None
        if not meta or meta.get('next') != index or meta.get('size') != size: raise ValueError(AGAIN)
    if meta['received'] + len(raw) > size: raise ValueError(AGAIN)
    part = up / f'{upload}.part'
    with part.open('ab') as f: f.write(raw)
    meta.update(next=index + 1, received=meta['received'] + len(raw))
    if meta['received'] < size:
        _write_json(up / f'{upload}.json', meta)
        return dict(upload=upload, received=meta['received'])
    (up / f'{upload}.json').unlink(missing_ok=True)
    try: r = receive(root, meta['name'], part, dict(via='upload', device=meta['device']), known() if callable(known) else known)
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


def extract(item_dir, item, out):
    """The manifest fields of one item, all but collection, key, title, kind: its health and, when ready, its
    text (written under out/<id>/). PDFs and EPUBs keep their original whatever the health, when small enough."""
    fmt = item['format']; src = Path(item_dir) / ('original' + SUFFIX[fmt]); base = item['id']
    rec = dict(file_format=fmt, page_scheme='none', health='ready', diagnostic='', original='', original_sha256='',
               extraction_version=EXTRACTION, source_version=item['sha256'])
    if fmt in ('md', 'txt'): rec.update(_plain(src, out, base))
    elif fmt == 'pdf': rec.update(_pdf(src, out, base))
    elif fmt == 'epub': rec.update(_epub(src, out, base))
    elif fmt == 'docx': rec.update(_docx(src, out, base))
    else: rec.update(health='catalog-only', diagnostic='This kind of file cannot be published yet.')
    if fmt in ('pdf', 'epub') and item['size'] <= library.ORIGINAL_LIMITS['.' + fmt]:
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
    publication. Nothing in the catalog changes. {plan, counts, items: [{id, name, health, diagnostic, action}], remaining}"""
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
    _write_json(staging / 'plan.json', dict(plan=report['plan'], items=[i['id'] for i in batch], manifest=manifest))
    return dict(plan=report['plan'], counts=report['counts'], remaining=len(approved) - len(batch),
                items=[dict(id=it['id'], name=it['name'], health=s['health'], diagnostic=s['diagnostic'], action=r['action'])
                       for it, s, r in zip(batch, sources, report['items'])])


def publish(root, db, originals_root, backups_root, plan):
    """Publish the last review, if it is still the one the owner saw: originals first (content-addressed),
    then library.publish_additions (a backup of the catalog first). {published, searchable, held, backup}"""
    root = Path(root); staging = root / 'staging'
    saved = _read_json(staging / 'plan.json')
    if not saved or not isinstance(plan, str) or saved.get('plan') != plan: raise ValueError('Review again.')
    for item_id in saved['items']:
        if _item(root, item_id)[1].get('state') != 'approved': raise ValueError('Review again.')
    sources = saved['manifest']['sources']
    for s in sources:
        if not s.get('original'): continue
        dst = Path(originals_root) / s['original']
        if dst.exists():
            if _sha256(dst) != s['original_sha256']: raise ValueError('Another file already has this original\'s name; nothing was published.')
            continue
        dst.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        tmp = dst.with_name('.' + dst.name + '.tmp'); shutil.copyfile(staging / 'originals' / s['original'], tmp); os.replace(tmp, dst)
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
    out = library.publish_additions(db, saved['manifest'], staging / 'text', plan, Path(backups_root) / f'{stamp}-bin', originals_root)
    for item_id, s in zip(saved['items'], sources):
        d, item = _item(root, item_id); sid = library.source_id(s['collection'], s['key'])
        item.update(state='published', published=dict(id=sid, revision=library.source(db, sid)['revision'],
                                                      health=s['health'], diagnostic=s['diagnostic'], at=_now_iso()))
        _write_json(d / 'item.json', item)
    searchable = sum(s['health'] == 'ready' for s in sources)
    return dict(published=len(sources), searchable=searchable, held=len(sources) - searchable, backup=out['backup'])


def _set_aside(f, folder, now):
    folder.mkdir(mode=0o700, exist_ok=True)
    os.replace(f, folder / f'{int(now)}-{f.name}')


def ingest_drops(root, known, now=None):
    """Take settled files from drop/ (not dotfiles, not *.part, not sidecars). A <file>.origin.json sidecar
    ({"device", "note"}) travels with its file. Duplicates and too-large files are set aside, never deleted."""
    root = ensure(root); drop = root / 'drop'; now = time.time() if now is None else now
    out = dict(taken=0, duplicates=0, waiting=0, full=False)
    for f in sorted(drop.iterdir()):
        if not f.is_file() or f.name.startswith('.') or f.name.endswith(('.part', '.origin.json')): continue
        if now - f.stat().st_mtime < DROP_SETTLE: out['waiting'] += 1; continue
        side = f.with_name(f.name + '.origin.json')
        origin = dict(_read_json(side) or {}, via='drop')
        try: r = receive(root, f.name, f, origin, known)
        except ValueError as e:
            if str(e) == FULL: out['full'] = True; break
            _set_aside(f, drop / '.too-large', now); continue
        if 'duplicate' in r:
            out['duplicates'] += 1; _set_aside(f, drop / '.duplicates', now)
            if side.is_file(): _set_aside(side, drop / '.duplicates', now)
            continue
        out['taken'] += 1
        if side.is_file(): os.replace(side, root / 'items' / r['item']['id'] / 'origin.json')
    return out
