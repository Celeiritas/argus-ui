# Mnemosyne's bin: one door into the library (docs/mnemosyne-bin.md, 4.73.0).
# Files arrive from an upload in the page or a drop folder; an AI sorter (Claude, Codex, Antigravity or a person)
# proposes where each belongs; the owner approves; approved items are extracted here and published add-only
# (library.publish_additions: a backup first, never a retirement). Standard library only. The bin never deletes an
# item: rejected ones keep their bytes; only expired upload parts and the previous staging folder are removed.
import hashlib, importlib.util, json, os, re, time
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
