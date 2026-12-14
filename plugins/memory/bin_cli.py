#!/usr/bin/env python3
"""Mnemosyne's bin for sorters: Claude, Codex, Antigravity or a person (docs/mnemosyne-bin.md).

It lists, shows, reads, searches, proposes and drops. It never decides or publishes: only the owner does,
on the Library page. Prints JSON; exits 2 with the reason on stderr. Standard library only.
"""
import argparse, importlib.util, json, os, shutil, sqlite3, sys, tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location('memory_bin_cli', HERE / 'bin.py')
binbox = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(binbox)
library = binbox.library
DATA = Path.home() / '.local' / 'share' / 'argus-ui' / 'plugins' / 'memory'


def item(root, item_id):
    for i in binbox.items(root):
        if i['id'] == item_id: return i
    raise ValueError('That item is not in the bin.')


def text(root, item_id, chars):
    """Run the same extraction the publish step will run, into a temporary folder; nothing in the bin changes."""
    it = item(root, item_id)
    with tempfile.TemporaryDirectory() as out:
        rec = binbox.extract(root / 'items' / it['id'], it, out)
        files = [c['text'] for c in rec.get('chapters', [])] or ([rec['text']] if rec.get('text') else [])
        body = ''.join(Path(out, f).read_text(encoding='utf-8-sig') for f in files)
    return dict(id=it['id'], name=it['name'], format=it['format'], health=rec['health'], diagnostic=rec['diagnostic'],
                physical_pages=rec.get('physical_pages'), chars=len(body), text=body[:max(0, chars)])


def drop(root, src, device, note):
    """Copy a file into drop/ (the agent keeps its own); it is taken about a minute later."""
    src = Path(src)
    if not src.is_file(): raise ValueError('No such file.')
    d = binbox.ensure(root) / 'drop'
    name = binbox.clean_name(src.name).lstrip('.') or 'untitled'            # a dot file would never be taken in
    if name.endswith(('.part', '.origin.json')): name += '.txt' if name.endswith('.json') else '.bin'
    stem, suffix = Path(name).stem, Path(name).suffix; n = 1
    while (d / name).exists(): n += 1; name = f'{stem}-{n}{suffix}'
    origin = dict(device=binbox._text(device, 60), note=binbox._text(note, 200))
    (d / (name + '.origin.json')).write_text(json.dumps(origin, ensure_ascii=False), encoding='utf-8')
    tmp = d / ('.' + name + '.part'); shutil.copyfile(src, tmp); os.replace(tmp, d / name)
    return dict(dropped=name, taken_after_seconds=binbox.DROP_SETTLE)


def run(a):
    root, db = a.bin, a.db
    if a.cmd == 'list':
        binbox.ingest_drops(root, lambda: library.known(db))
        return dict(items=binbox.items(root, a.state), usage=binbox.usage(root))
    if a.cmd == 'show': return item(root, a.id)
    if a.cmd == 'text': return text(root, a.id, a.chars)
    if a.cmd == 'collections': return dict(collections=library.collections(db))
    if a.cmd == 'search': return library.search(db, ' '.join(a.words), a.kind, a.collection)
    if a.cmd == 'drop': return drop(root, a.file, a.device, a.note)
    if a.cmd == 'propose':
        p = dict(action=a.action, sorter=a.sorter, reason=a.reason, duplicate_of=a.duplicate_of)
        if a.action == 'add':
            p.update(collection=a.collection, title=a.title, kind=a.kind, authorship=a.authorship, url=a.url, key=a.key)
        return binbox.propose(root, a.id, p)


def main(argv=None):
    p = argparse.ArgumentParser(prog='bin_cli.py', description=__doc__.split('\n\n')[0])
    p.add_argument('--bin', type=Path, default=Path(os.environ.get('ARGUS_LIBRARY_BIN') or DATA / 'bin'))
    p.add_argument('--db', type=Path, default=Path(os.environ.get('ARGUS_LIBRARY_DB') or DATA / 'library.sqlite'))
    sub = p.add_subparsers(dest='cmd', required=True)
    sub.add_parser('list', help='take settled drops, then list items').add_argument('--state', choices=('',) + binbox.STATES, default='')
    sub.add_parser('show', help='one item with its proposal').add_argument('id')
    t = sub.add_parser('text', help='the text the publish step would extract'); t.add_argument('id'); t.add_argument('--chars', type=int, default=20000)
    sub.add_parser('collections', help='collections in the library, to reuse their names')
    s = sub.add_parser('search', help='search the library (duplicates, related sources)'); s.add_argument('words', nargs='+')
    s.add_argument('--kind', default='', choices=('',) + library.KINDS); s.add_argument('--collection', default='')
    pr = sub.add_parser('propose', help='propose add, reject or keep for one item'); pr.add_argument('id')
    pr.add_argument('--action', required=True, choices=binbox.ACTIONS)
    for flag in ('--collection', '--title', '--url', '--key'): pr.add_argument(flag, default='')
    pr.add_argument('--kind', default='', help='one of ' + ', '.join(library.KINDS) + ' (a 3D model file is kind model, and only it)')
    pr.add_argument('--authorship', default='unknown'); pr.add_argument('--duplicate-of', default='')
    pr.add_argument('--sorter', required=True); pr.add_argument('--reason', required=True)
    d = sub.add_parser('drop', help='copy a file into the bin'); d.add_argument('file', type=Path)
    d.add_argument('--device', default=''); d.add_argument('--note', default='')
    a = p.parse_args(argv)
    try: out = run(a)
    except (ValueError, OSError, sqlite3.Error) as e:          # a damaged catalog too: the reason, exit 2, no traceback
        print(str(e), file=sys.stderr); return 2
    print(json.dumps(out, ensure_ascii=False, indent=1)); return 0


if __name__ == '__main__': sys.exit(main())
