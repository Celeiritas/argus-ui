# Mnemosyne's 3D models (docs/mnemosyne-models.md, 4.74.0): recognise a model file, read a ZIP safely, list the files a
# model names and whether they are inside the same stored file, and write the short "model card" that makes a model
# searchable. Standard library only; nothing here opens a socket or follows a reference. The previewer
# (reader/model.js) applies the same rules in the browser: references resolve only inside the one stored file.
import itertools, json, posixpath, re, struct, zipfile, zlib
from pathlib import Path
from urllib.parse import unquote

FORMATS = ('glb', 'gltf', 'fbx', 'obj', 'stl', 'zip')
MODEL_SUFFIXES = ('.glb', '.gltf', '.fbx', '.obj', '.stl')
# What the server sends each as (server/argus_ui.py PLUGIN_FILE_TYPES): FBX has no registered type
TYPES = {'glb': 'model/gltf-binary', 'gltf': 'model/gltf+json', 'fbx': 'application/octet-stream',
         'obj': 'model/obj', 'stl': 'model/stl', 'zip': 'application/zip'}
LABEL = {'glb': 'GLB (binary glTF)', 'gltf': 'glTF', 'fbx': 'FBX', 'obj': 'OBJ', 'stl': 'STL', 'zip': 'ZIP'}
EXTRACTION = 'mnemosyne-model/1'
HEAD = 4096                          # bytes the bin reads to recognise a file
ZIP_FILES = 2000
ZIP_UNPACKED = 160 * 1024 * 1024
NAMES = 40                           # names listed per kind on the card
CARD_MAX = 4000
# The work one review spends on a file is bounded by these, never by what a hostile file says (review: an FBX full of
# class names, a glTF with millions of images, an OBJ of one-letter groups): places looked at per kind of name, entries
# of a glTF list, references listed, MTL files read
HITS = 20000
ITEMS = 10000
LOOKS = 1000                 # values looked at for names, and references checked, per kind (review: 10,000 long ones took 10.8 s)
FBX_HITS = 5000              # places a binary FBX's class names are looked for, per class (review: 20,000 took 1.2 s)
JSON_PARTS = 250000          # objects and arrays a glTF's description may hold before it is parsed (review: 64 MB of {} is gigabytes)
JSON_VALUES = 1000000        # and its values, counted by their commas (review: 495k objects and 2M keys built 470 MB)
LISTED = 100
MTL_FILES = 16
MTL_LIBS = 100              # mtllib names looked up, as the previewer's LIBS (review: 8,900 long names took 2.3 s)
MTL_MAPS_READ = 1000        # map statements looked up in all MTL files together
CONTROL = re.compile(r'[\x00-\x1f\x7f]')       # found by the regular expression engine, not a Python loop (review)
# Bytes a review reads for names (review: a 160 KB ZIP of 160 MB of empty lines, scanned whole three times, held the lock
# 23 s): the start of an OBJ, of all its MTL files together, of a text FBX, and the largest glTF description looked into
OBJ_SCAN = 4 * 1024 * 1024
MTL_SCAN = 1024 * 1024
FBX_SCAN = 64 * 1024 * 1024
GLTF_JSON = 64 * 1024 * 1024
GLTF_TEXT = 16 * 1024 * 1024
MAIN_READ = {'obj': OBJ_SCAN + 3, 'gltf': GLTF_JSON + 1, 'fbx': FBX_SCAN}    # of a ZIP's model; GLB and STL are read whole
DATA_TYPES = ('', 'application/octet-stream', 'application/gltf-buffer', 'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp')
# glTF extensions three.js opens only with decoders this previewer does not vendor (an owner decision, the plan's open questions)
UNSUPPORTED = {'KHR_draco_mesh_compression': 'Draco-compressed meshes', 'EXT_meshopt_compression': 'meshopt-compressed meshes',
               'KHR_meshopt_compression': 'meshopt-compressed meshes', 'KHR_texture_basisu': 'KTX2 (Basis) textures'}
MTL_MAPS = ('map_kd', 'map_ks', 'map_ke', 'norm', 'map_bump', 'bump', 'disp', 'map_d')     # the ones MTLLoader loads
BOM = b'\xef\xbb\xbf'

BROKEN_ZIP = 'This ZIP is damaged or incomplete; make it again.'
NOT_ALLOWED = 'A file in this ZIP has a name that is not allowed: {}.'
NO_MODEL = 'This ZIP holds no model file (GLB, glTF, FBX, OBJ or STL).'
MANY_MODELS = 'This ZIP holds more than one model ({}): put one model and its textures in each ZIP.'
MANY_FILES = f'This ZIP holds more than {ZIP_FILES} files.'
BOMB = ('A file in this ZIP unpacks to more than it says ({}): a ZIP made that way can overload a phone, so it was not kept. '
        'Make the ZIP again.')
UNREADABLE = 'This {} file could not be read; it may be damaged.'


_SPACE = re.compile(r'\s')
_UNSHOWN = re.compile('[\x00-\x1f\x7f-\x9f\ufffd\ud800-\udfff\ufdd0-\ufdef' + ''.join(chr(p * 65536 + 65534) + chr(p * 65536 + 65535) for p in range(17)) + ']')


def _clean(value, limit=100):
    """Display text: no control characters, replacement characters, surrogates or noncharacters (so the card is
    never "damaged" in library.damaged's sense), spaces collapsed, at most limit characters. Only the start of a long
    value is looked at (review, 4.74.0: a 60 MB name took 13 s and 700 MB, character by character)."""
    raw = str(value); cut = len(raw) > limit * 4 + 64
    if cut: raw = raw[:limit * 4 + 64]
    s = ' '.join(_UNSHOWN.sub('', _SPACE.sub(' ', raw)).split())      # by the regex engine, not a Python loop (review)
    return s[:limit - 1] + '…' if cut or len(s) > limit else s


def _sniff(fmt, head, size=None):
    """True when the first bytes agree with the format (size: the whole file's, for binary STL)."""
    if fmt == 'glb': return head[:4] == b'glTF'
    if fmt == 'gltf': return (head[3:] if head.startswith(BOM) else head).lstrip(b' \t\r\n')[:1] == b'{'
    if fmt == 'fbx':
        if head.startswith(b'Kaydara FBX Binary'): return True
        text = head[:HEAD]
        return b'\x00' not in text and (b'FBXHeaderExtension' in text or text.lstrip(BOM + b' \t\r\n').startswith(b'; FBX'))
    if fmt == 'obj': return bool(head) and b'\x00' not in head[:HEAD]           # a Windows COFF .obj has NULs at once
    if fmt == 'stl':
        if size is not None and len(head) >= 84 and size == 84 + 50 * struct.unpack_from('<I', head, 80)[0]: return True
        text = head[3:] if head.startswith(BOM) else head          # as the previewer decides (reader/model.js asciiStl)
        return text.lstrip(b' \t\r\n\x0b\x0c')[:5].lower() == b'solid' and b'\x00' not in head[:HEAD]
    if fmt == 'zip': return head[:4] == b'PK\x03\x04'
    return False


def _member_name(info):
    """A ZIP member's name as the previewer's fflate reads it: UTF-8 when flagged, otherwise byte for byte (Latin-1)."""
    name = info.filename
    if not info.flag_bits & 0x800:
        try: name = name.encode('cp437').decode('latin-1')
        except UnicodeError: pass
    return name.replace('\\', '/')


def models_in(names):
    """The model files among ZIP member names, ignoring folders, hidden files and macOS's __MACOSX copies."""
    out = []
    for n in names:
        parts = n.split('/')
        if n.endswith('/') or any(p.startswith('.') or p == '__MACOSX' for p in parts): continue
        if Path(parts[-1]).suffix.lower() in MODEL_SUFFIXES: out.append(n)
    return sorted(out)


def sniff(name, head, path=None):
    """The model format from the name's suffix, believed only when the first bytes agree; a ZIP only when path is
    given and it holds at least one model file (inspect() refuses more than one, with the reason). Otherwise None."""
    suffix = Path(str(name)).suffix.lower()
    fmt = suffix[1:] if suffix[1:] in FORMATS else None
    if fmt is None: return None
    size = Path(path).stat().st_size if path is not None else None
    if not _sniff(fmt, head, size): return None
    if fmt != 'zip': return fmt
    if path is None: return None
    try:
        n = _zip_count(path)
        if n is None or n > ZIP_FILES: return None     # not looked into: zipfile would parse every entry first
        with zipfile.ZipFile(path) as z:    # a name too long for inspect() is not looked at (review: 980 of 64 KB took 2.9 s)
            return 'zip' if models_in([_member_name(i) for i in z.infolist() if len(i.filename) <= NAME_MAX]) else None
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, ValueError, EOFError, NotImplementedError, struct.error): return None


def _zip_count(path):
    """How many entries a ZIP's central directory holds, counted from its own headers and at most ZIP_FILES + 1, before
    zipfile parses all of it (a 57 MB ZIP of 700,000 entries cost zipfile 5 s and 250 MB). zipfile reads the directory
    by its stated size, not the stated count, so the headers are counted the same way. The end record is found as
    zipfile finds it (the last 22 bytes with no comment, else a record whose comment runs exactly to the end; the last
    one is counted too, as older zipfiles take it), and a ZIP64 record is read whenever its locator is there, as zipfile
    does: the largest count wins (review: a record could hide the directory from this count). None when there is no
    directory to count: callers refuse it as damaged."""
    with open(path, 'rb') as f:
        size = f.seek(0, 2)
        tail_len = min(size, 22 + 65535)
        base = size - tail_len
        f.seek(base); tail = f.read(tail_len)
        ends = []
        if len(tail) >= 22 and tail[-22:-18] == b'PK\x05\x06' and tail[-2:] == b'\0\0': ends.append(len(tail) - 22)
        else:
            e = tail.rfind(b'PK\x05\x06')
            if e >= 0 and len(tail) - e >= 22: ends.append(e)
            while e >= 0:
                if len(tail) - e >= 22 and struct.unpack_from('<H', tail, e + 20)[0] == len(tail) - e - 22:
                    ends.append(e); break
                e = tail.rfind(b'PK\x05\x06', 0, e)
        spans = []
        for e in dict.fromkeys(ends):
            eocd = base + e
            cd_size = struct.unpack_from('<L', tail, e + 12)[0]
            spans.append((eocd - cd_size, eocd))
            if eocd < 20: continue
            f.seek(eocd - 20); loc = f.read(20)
            if len(loc) < 20 or loc[:4] != b'PK\x06\x07': continue
            for rec_at in dict.fromkeys((eocd - 20 - 56, struct.unpack_from('<Q', loc, 8)[0])):
                if rec_at < 0 or rec_at > size - 56: continue
                f.seek(rec_at); rec = f.read(56)
                if len(rec) < 56 or rec[:4] != b'PK\x06\x06': continue
                cd64, off64 = struct.unpack_from('<QQ', rec, 40)
                spans += [(rec_at - cd64, rec_at), (off64, min(off64 + cd64, size))]
        counts = [n for n in (_count_entries(f, start, end) for start, end in dict.fromkeys(spans)) if n is not None]
        return max(counts) if counts else None


def _count_entries(f, start, end):
    """Central directory headers from start up to end, at most ZIP_FILES + 1; None when there is no room for any."""
    if start < 0 or start > end: return None
    n, pos = 0, start
    while pos < end:
        f.seek(pos); h = f.read(46)
        if len(h) < 46 or h[:4] != b'PK\x01\x02': break
        n += 1
        if n > ZIP_FILES: break
        name, extra, comment = struct.unpack_from('<HHH', h, 28)
        pos += 46 + name + extra + comment
    return n


def check(fmt, raw):
    """The first-bytes check used when an original is served (its sha256 is checked too)."""
    return fmt in FORMATS and _sniff(fmt, raw[:HEAD], len(raw))


# --- References: a model's names for other files ------------------------------------------------------------------
def classify(uri, base, members):
    """('data' | 'found' | 'missing' | 'refused', shown name). A reference resolves only inside the same stored file
    (members: the ZIP's file names, or empty for a single file), relative to the model's folder base. Remote (any
    scheme but data:), absolute, drive and '..' references are refused and never followed."""
    return _classify(uri, base, members)[:2]


def _classify(uri, base, members):
    """classify() and the member name it resolved to ('' when it resolves to none)."""
    if not isinstance(uri, str) or not uri: return 'refused', '(not a file name)', ''
    if uri[:5].lower() == 'data:':                 # an embedded buffer can be 40 MB: only its media type is read (review)
        media = uri[5:300].split(',', 1)[0].split(';', 1)[0].strip().lower()
        return ('data', 'data:' + media, '') if media in DATA_TYPES else ('refused', 'data:' + _clean(media, 60), '')
    shown = _clean(uri)
    if len(uri) > NAME_MAX: return 'refused', shown, ''   # no file in a ZIP has a name this long
    if CONTROL.search(uri): return 'refused', shown, ''
    rel = unquote(uri).replace('\\', '/')
    if CONTROL.search(rel): return 'refused', shown, ''
    if re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:', rel) or rel.startswith('/') or '..' in rel.split('/'): return 'refused', shown, ''
    target = posixpath.normpath(posixpath.join(base, rel)) if base else posixpath.normpath(rel)
    return ('found', _clean(target), target) if target in members else ('missing', _clean(target), '')


def _refs(info, uris, base, members, fatal=False):
    for uri in itertools.islice(uris, LOOKS):
        kind, shown = classify(uri, base, members)
        if kind in ('missing', 'refused'):
            if fatal:
                if kind == 'refused': raise ValueError(f'Its geometry is named as {shown}, outside this file; it was not kept.')
                raise ValueError(f'Its geometry is in {shown}, which is not in this file: put the model and its files in one ZIP.')
            _listed(info[kind], shown)


def _listed(out, shown):
    if len(out) < LISTED and shown not in out: out.append(shown)


def _names(info, key, values):
    out, seen = info['names'][key], set()
    for v in itertools.islice(values, LOOKS):        # 10,000 identical long names cleaned one by one took seconds (review)
        if len(out) >= NAMES: return
        if not isinstance(v, str) or v in seen: continue
        seen.add(v)
        v = _clean(v)
        if v and v not in out: out.append(v)


# --- Each format ----------------------------------------------------------------------------------------------------
def _gltf_doc(raw):
    # a ZIP may hold 160 MB; decoded with one 4-byte character it is 640 MB before parsing (review): the bin's file limit
    if len(raw) > GLTF_JSON: raise ValueError('This glTF\'s description is too large to look into: it is more than 64 MB.')
    # one character beyond ASCII makes every character 4 bytes once decoded (review: 64 MB peaked at 790 MB)
    if len(raw) > GLTF_TEXT and not raw.isascii():
        raise ValueError('This glTF\'s description is too large to look into: it is more than 16 MB and not plain ASCII.')
    # counted before json.loads builds them all: braces and brackets in strings count too, which only errs on the safe side
    if raw.count(b'{') + raw.count(b'[') > JSON_PARTS or raw.count(b',') > JSON_VALUES:
        raise ValueError('This glTF\'s description is too large to look into: it holds more than 250,000 parts.')
    try: doc = json.loads(raw.decode('utf-8-sig'))
    except (UnicodeError, ValueError, RecursionError): raise ValueError('This glTF\'s description could not be read; it may be damaged.')
    if not isinstance(doc, dict): raise ValueError('This glTF\'s description could not be read; it may be damaged.')
    version = str((doc.get('asset') or {}).get('version', '') if isinstance(doc.get('asset'), dict) else '')
    if not version.startswith('2'): raise ValueError('This is an older glTF (version 1); only glTF 2 models can be opened.')
    return doc


def _glb(raw):
    """(the JSON document, whether a BIN chunk follows) of a GLB, or ValueError."""
    if len(raw) < 20 or raw[:4] != b'glTF': raise ValueError(UNREADABLE.format('GLB'))
    version, length = struct.unpack_from('<II', raw, 4)
    if version != 2: raise ValueError('This is an older GLB (version 1); only glTF 2 models can be opened.')
    clen, ctype = struct.unpack_from('<I4s', raw, 12)
    if length > len(raw) or ctype != b'JSON' or 20 + clen > length: raise ValueError(UNREADABLE.format('GLB'))
    end = 20 + clen + (-clen % 4)
    has_bin = end + 8 <= length and raw[end + 4:end + 8] == b'BIN\x00'
    return _gltf_doc(raw[20:20 + clen]), has_bin


def _list(doc, key):
    v = doc.get(key)
    return [x for x in v[:ITEMS] if isinstance(x, dict)] if isinstance(v, list) else []


def _look_gltf(info, doc, has_bin, base, members):
    _names(info, 'meshes', [m.get('name') for m in _list(doc, 'meshes')])
    _names(info, 'materials', [m.get('name') for m in _list(doc, 'materials')])
    images = _list(doc, 'images')
    _names(info, 'textures', (i.get('name') or (posixpath.basename(unquote(i['uri']).replace('\\', '/'))     # length first (review: 52M '%41')
                                                if isinstance(i.get('uri'), str) and len(i['uri']) <= NAME_MAX and i['uri'][:5].lower() != 'data:' else '')
                              for i in images))
    _names(info, 'animations', [a.get('name') for a in _list(doc, 'animations')])
    buffers = _list(doc, 'buffers')
    _refs(info, (b.get('uri') for n, b in enumerate(buffers) if 'uri' in b or not (n == 0 and has_bin)), base, members, fatal=True)
    _refs(info, (i['uri'] for i in images if 'uri' in i), base, members)
    required = doc.get('extensionsRequired') if isinstance(doc.get('extensionsRequired'), list) else []
    for ext in required:
        if isinstance(ext, str) and ext in UNSUPPORTED and UNSUPPORTED[ext] not in info['unsupported']: info['unsupported'].append(UNSUPPORTED[ext])


# The lines an OBJ or MTL is read for, found by the regular expression engine rather than a Python loop over every line;
# three.js's OBJLoader splits lines at \n the same way.
# Each captures at most NAME_MAX bytes of its line: the rest of a longer line is never decoded (review: one 150 MB line).
NAME_MAX = 4096
OBJ_NAMES = re.compile(rb'^[ \t]*(o|g|usemtl) ([^\r\n]{0,4096})', re.M)
OBJ_LIBS = re.compile(rb'^[ \t]*mtllib ([^\r\n]{0,4096})', re.M)
MTL_LINES = re.compile(rb'^[ \t]*(newmtl|' + '|'.join(MTL_MAPS).encode() + rb') ([^\r\n]{0,4096})', re.M | re.I)


def _matches(pattern, raw, limit):
    start = 3 if raw.startswith(BOM) else 0                  # a slice, not finditer's pos: ^ matches only at a slice's start
    return itertools.islice(pattern.finditer(raw[start:start + limit]), HITS)


def _text(b):
    return b.decode('utf-8', errors='replace').strip()


def _mtllibs(rest, base, members):
    """OBJLoader keeps the whole remainder as one name; the OBJ spec allows several, space-separated."""
    rest = rest.strip()
    if not rest: return []
    whole = posixpath.normpath(posixpath.join(base, rest.replace('\\', '/'))) if base else rest.replace('\\', '/')
    return [rest] if whole in members or ' ' not in rest else rest.split()


def mtl_map(value):
    """The file name in an MTL map statement, as MTLLoader reads it (its -bm, -mm, -s and -o options removed)."""
    items = value.split()
    for opt, n in (('-bm', 2), ('-mm', 3), ('-s', 4), ('-o', 4)):
        if opt in items:
            pos = items.index(opt); del items[pos:pos + n]
    return ' '.join(items).strip()


def _look_obj(info, raw, base, members, read):
    libs = {}                                                   # in order, each once (a name repeated is read once)
    for m in _matches(OBJ_NAMES, raw, OBJ_SCAN):
        if len(info['names']['meshes']) >= NAMES and len(info['names']['materials']) >= NAMES: break
        _names(info, 'materials' if m.group(1) == b'usemtl' else 'meshes', [_text(m.group(2))])
    for m in _matches(OBJ_LIBS, raw, OBJ_SCAN):
        for lib in _mtllibs(_text(m.group(1)), base, members):
            libs.setdefault(lib)
            if len(libs) >= MTL_LIBS: break
        if len(libs) >= MTL_LIBS: break
    read_mtl, read_targets, budget, maps = 0, set(), MTL_SCAN, 0
    for lib in itertools.islice(libs, ITEMS):
        kind, shown, target = _classify(lib, base, members)
        if kind == 'found' and target in read_targets: continue      # a.mtl, ./a.mtl, %61.mtl: one file, read once (review)
        if kind == 'found': read_targets.add(target)
        if kind in ('missing', 'refused'):
            _listed(info[kind], shown)
            continue
        if kind != 'found' or read_mtl >= MTL_FILES or budget <= 0: continue
        read_mtl += 1
        mtl_base, mtl = posixpath.dirname(target), read(target, budget)      # the model itself is never read again as one
        budget -= len(mtl)
        for m in _matches(MTL_LINES, mtl, len(mtl)):
            key, value = m.group(1).decode('ascii').lower(), _text(m.group(2))
            if key == 'newmtl': _names(info, 'materials', [value])
            elif value:
                maps += 1
                if maps > MTL_MAPS_READ: continue
                name = mtl_map(value)
                _names(info, 'textures', [posixpath.basename(name.replace('\\', '/'))])
                _refs(info, [name], mtl_base, members)


def _look_stl(info, raw):
    if not _sniff('stl', raw[:HEAD], len(raw)): raise ValueError(UNREADABLE.format('STL'))
    if len(raw) >= 84 and len(raw) == 84 + 50 * struct.unpack_from('<I', raw, 80)[0]: return
    first = (raw[3:] if raw.startswith(BOM) else raw).lstrip()[:200].split(b'\n', 1)[0].decode('utf-8', errors='replace')
    _names(info, 'meshes', [first[5:].strip()])


# A string property's start: 'S' and a 4-byte length; a name of at most 200 bytes and its class make the length one byte
FBX_STRING = re.compile(rb'(?=S([\x00-\xff])\x00\x00\x00)', re.S)


def _fbx_binary_names(raw, cls, then=b''):
    """Object names in a binary FBX: each is a string property "Name\\x00\\x01Class" (type 'S', a 4-byte length). At most
    HITS places where the class appears are looked at, each in the 205 bytes before it, so a file full of class names
    costs a fraction of a second, not a minute."""
    out, mark, at = [], b'\x00\x01' + cls, 0
    for _ in range(FBX_HITS):
        i = raw.find(mark, at)
        if i < 0: break
        at = i + len(mark)
        if then and raw[at:at + len(then)] != then: continue
        start = None
        for m in FBX_STRING.finditer(raw, max(0, i - 205), i):
            if m.group(1)[0] == i - m.start() - 5 + len(mark): start = m.start()      # the nearest one wins, as before
        if start is not None:
            out.append(raw[start + 5:i].decode('utf-8', errors='replace'))
            if len(out) >= NAMES * 4: break
    return out


def _look_fbx(info, raw):
    if raw.startswith(b'Kaydara FBX Binary'):
        if len(raw) < 27: raise ValueError(UNREADABLE.format('FBX'))
        version = struct.unpack_from('<I', raw, 23)[0]
        _names(info, 'meshes', _fbx_binary_names(raw, b'Model', b'S\x04\x00\x00\x00Mesh'))
        _names(info, 'materials', _fbx_binary_names(raw, b'Material'))
        _names(info, 'textures', _fbx_binary_names(raw, b'Texture'))
        _names(info, 'animations', _fbx_binary_names(raw, b'AnimStack'))
    else:
        # searched as bytes, never decoded whole (review: one 4-byte character made 155 MB an 835 MB string), with bounded
        # spaces (review: 64 MB of 'Model:' and 4000 spaces took 1.9 s)
        end = min(len(raw), FBX_SCAN)
        m = re.compile(rb'FBXVersion:[ \t\r\n]{0,64}(\d{1,9})').search(raw, 0, end)
        version = int(m.group(1)) if m else 0
        if raw.find(b'Objects:', 0, end) < 0: raise ValueError(UNREADABLE.format('FBX'))
        def found(pattern): return (_text(m.group(1)) for m in re.compile(pattern).finditer(raw, 0, end))
        _names(info, 'meshes', found(rb'Model:[ \t]{0,64}-?\d{1,20},[ \t]{0,64}"Model::([^"\r\n]{1,200})",[ \t]{0,64}"Mesh"'))
        _names(info, 'materials', found(rb'Material:[ \t]{0,64}-?\d{1,20},[ \t]{0,64}"Material::([^"\r\n]{0,200})"'))
        _names(info, 'textures', found(rb'Texture:[ \t]{0,64}-?\d{1,20},[ \t]{0,64}"Texture::([^"\r\n]{0,200})"'))
        _names(info, 'animations', found(rb'AnimationStack:[ \t]{0,64}-?\d{1,20},[ \t]{0,64}"AnimStack::([^"\r\n]{0,200})"'))
    info['version'] = str(version)
    if version < 7000: info['unsupported'].append(f'FBX version {version} (only FBX 7.0, from 2011, and newer open here)')


def _look(info, fmt, raw, base='', members=frozenset(), read=None):
    if fmt == 'glb': doc, has_bin = _glb(raw); _look_gltf(info, doc, has_bin, base, members)
    elif fmt == 'gltf':
        if not _sniff('gltf', raw[:HEAD]): raise ValueError(UNREADABLE.format('glTF'))
        _look_gltf(info, _gltf_doc(raw), False, base, members)
    elif fmt == 'obj':
        if not _sniff('obj', raw[:HEAD]): raise ValueError(UNREADABLE.format('OBJ'))
        _look_obj(info, raw, base, members, read or (lambda name, limit: b''))
    elif fmt == 'stl': _look_stl(info, raw)
    elif fmt == 'fbx':
        if not _sniff('fbx', raw[:HEAD]): raise ValueError(UNREADABLE.format('FBX'))
        _look_fbx(info, raw)
    else: raise ValueError('This is not a model file.')


def _blank(fmt, size):
    return dict(format=fmt, inner=fmt, main='', files=1, size=size, unpacked=size, version='',
                names=dict(meshes=[], materials=[], textures=[], animations=[]), missing=[], refused=[], unsupported=[])


def _unsafe(n):
    if len(n) > NAME_MAX: return True          # 2000 names of 16,000 characters each took 2.6 s (review, 4.74.0)
    parts = n.split('/')
    if n.endswith('/'): parts = parts[:-1]
    return (not n or CONTROL.search(n) is not None or n.startswith('/') or re.match(r'^[A-Za-z]:', n) is not None
            or any(p in ('', '.', '..') for p in parts))


def _inspect_zip(path):
    try: n = _zip_count(path)
    except (OSError, struct.error): raise ValueError(BROKEN_ZIP)
    if n is None: raise ValueError(BROKEN_ZIP)            # no directory this count can find: never left to zipfile
    if n > ZIP_FILES: raise ValueError(MANY_FILES)
    try: z = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, ValueError, EOFError): raise ValueError(BROKEN_ZIP)
    with z:
        infos = z.infolist()
        if len(infos) > ZIP_FILES: raise ValueError(MANY_FILES)
        members, folded, declared = {}, set(), 0
        for i in infos:
            n = _member_name(i)
            if _unsafe(n): raise ValueError(NOT_ALLOWED.format(_clean(n) or '(empty)'))
            if i.flag_bits & 0x1: raise ValueError('This ZIP is locked with a password; make it again without one.')
            if i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                raise ValueError('This ZIP uses a kind of compression the previewer cannot open; make it again with ordinary compression.')
            if n.endswith('/'): continue
            if n.casefold() in folded: raise ValueError(f'This ZIP holds two files named {_clean(n)}.')
            folded.add(n.casefold())
            declared += i.file_size
            if declared > ZIP_UNPACKED: raise ValueError('This ZIP would unpack to more than 160 MB.')
            members[n] = i
        models = models_in(members)
        if not models: raise ValueError(NO_MODEL)
        if len(models) > 1: raise ValueError(MANY_MODELS.format(', '.join(_clean(m) for m in models[:3]) + (', …' if len(models) > 3 else '')))
        main = models[0]; read = 0
        try:                                   # every file once, exactly its stated size, its checksum checked
            for i in members.values():
                read += _exact(z, i)
                if read > ZIP_UNPACKED: raise ValueError('This ZIP would unpack to more than 160 MB.')
            inner = Path(main).suffix.lower()[1:]
            info = _blank('zip', Path(path).stat().st_size)
            info.update(inner=inner, main=_clean(main, 300), files=len(members), unpacked=read)
            def start(name, limit):            # the start of one other member (each was read whole and checked above)
                if name not in members or name == main: return b''
                with z.open(members[name]) as f: return f.read(limit)
            with z.open(members[main]) as f: raw = f.read(MAIN_READ.get(inner, -1))   # only as far as it is searched (review)
            _look(info, inner, raw, posixpath.dirname(main), frozenset(members), start)
            return info
        except (zipfile.BadZipFile, zlib.error, EOFError, OSError, NotImplementedError, RuntimeError, struct.error): raise ValueError(BROKEN_ZIP)


def _exact(z, info):
    """One member, read from its stored bytes and held to what the central directory says, so the work is bounded by
    the stated sizes: a deflate stream must end exactly at the stated size (a ZIP bomb states a small size and the
    checksum of its first bytes, then inflates to gigabytes; zipfile stops at the stated size and would believe it), a
    stored member must be its size, and the checksum must match. The bytes it unpacks to."""
    f = z.fp
    f.seek(info.header_offset); h = f.read(30)
    if len(h) < 30 or h[:4] != b'PK\x03\x04': raise ValueError(BROKEN_ZIP)
    f.seek(info.header_offset + 30 + sum(struct.unpack_from('<HH', h, 26)))
    want, left, out, crc = info.file_size, info.compress_size, 0, 0
    if info.compress_type == zipfile.ZIP_STORED:
        if left != want: raise ValueError(BROKEN_ZIP)
        while left:
            block = f.read(min(left, 1 << 20))
            if not block: raise ValueError(BROKEN_ZIP)
            left -= len(block); out += len(block); crc = zlib.crc32(block, crc)
    else:
        d = zlib.decompressobj(-15)
        while not d.eof:
            if d.unconsumed_tail: data_in = d.unconsumed_tail
            elif left:
                data_in = f.read(min(left, 1 << 16))
                if not data_in: raise ValueError(BROKEN_ZIP)
                left -= len(data_in)
            else: raise ValueError(BROKEN_ZIP)                       # the stream does not end inside its stored bytes
            data = d.decompress(data_in, want - out + 1)              # never more than one byte past the stated size
            out += len(data)
            if out > want: raise ValueError(BOMB.format(_clean(_member_name(info), 200)))
            crc = zlib.crc32(data, crc)
            if not data and d.unconsumed_tail == data_in: raise ValueError(BROKEN_ZIP)
        if out != want: raise ValueError(BROKEN_ZIP)
    if crc != info.CRC: raise ValueError(BROKEN_ZIP)
    return out


def inspect(path, fmt):
    """What a model file holds: {format, inner, main, files, size, unpacked, version, names{meshes, materials,
    textures, animations}, missing, refused, unsupported}. ValueError with a plain reason when it cannot be read as
    that format or is unsafe to keep (the bin holds it "suspect" and keeps no original)."""
    if fmt not in FORMATS: raise ValueError('This is not a model file.')
    path = Path(path)
    if fmt == 'zip': return _inspect_zip(path)
    raw = path.read_bytes()
    info = _blank(fmt, len(raw))
    try: _look(info, fmt, raw)
    except (struct.error, IndexError): raise ValueError(UNREADABLE.format(LABEL[fmt]))
    return info


def card(info):
    """The model's searchable text: its format, its file, and the names inside."""
    lines = [f'3D model: {LABEL[info["inner"]]}' + (f', in a ZIP of {info["files"]} files ({info["main"]}).' if info['format'] == 'zip' else '.')]
    if info.get('version') and info['inner'] == 'fbx': lines.append(f'FBX version {info["version"]}.')
    for key, label in (('meshes', 'Meshes'), ('materials', 'Materials'), ('textures', 'Textures'), ('animations', 'Animations')):
        if info['names'][key]: lines.append(f'{label}: ' + ', '.join(info['names'][key]) + '.')
    text = '\n'.join(_clean(line, CARD_MAX) for line in lines)
    return text[:CARD_MAX]


def notes(info):
    """The diagnostic: what the model names but does not hold, what was refused, what the previewer cannot open."""
    out = []
    if info['missing']: out.append('Missing from its file: ' + ', '.join(info['missing'][:20]) + '.')
    if info['refused']: out.append('Refused, never fetched (outside this file): ' + ', '.join(info['refused'][:20]) + '.')
    if info['unsupported']: out.append('The previewer cannot open ' + ', '.join(info['unsupported']) + '; download the file to open it elsewhere.')
    return _clean(' '.join(out), 1000)
