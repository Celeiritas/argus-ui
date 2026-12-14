# Mnemosyne's 3D models (docs/mnemosyne-models.md, 4.74.0): recognise a model file, read a ZIP safely, list the files a
# model names and whether they are inside the same stored file, and write the short "model card" that makes a model
# searchable. Standard library only; nothing here opens a socket or follows a reference. The previewer
# (reader/model.js) applies the same rules in the browser: references resolve only inside the one stored file.
import json, posixpath, re, struct, zipfile, zlib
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
UNREADABLE = 'This {} file could not be read; it may be damaged.'


def _clean(value, limit=100):
    """Display text: no control characters, replacement characters, surrogates or noncharacters (so the card is
    never "damaged" in library.damaged's sense), spaces collapsed, at most limit characters."""
    s = ''.join(' ' if c.isspace() else c for c in str(value))
    s = ''.join(c for c in s if not (ord(c) < 32 or 0x7f <= ord(c) < 0xa0 or c == '�' or 0xd800 <= ord(c) <= 0xdfff
                                               or ord(c) % 65536 in (65534, 65535) or 0xfdd0 <= ord(c) <= 0xfdef))
    s = ' '.join(s.split())
    return s if len(s) <= limit else s[:limit - 1] + '…'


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
        return head.lstrip(b' \t\r\n')[:5].lower() == b'solid' and b'\x00' not in head[:HEAD]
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
        with zipfile.ZipFile(path) as z: return 'zip' if models_in([_member_name(i) for i in z.infolist()]) else None
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, ValueError, EOFError, NotImplementedError): return None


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
    shown = _clean(uri)
    if uri[:5].lower() == 'data:':
        media = uri[5:].split(',', 1)[0].split(';', 1)[0].strip().lower()
        return ('data', 'data:' + media, '') if media in DATA_TYPES else ('refused', 'data:' + _clean(media, 60), '')
    if any(ord(c) < 32 or ord(c) == 0x7f for c in uri): return 'refused', shown, ''
    rel = unquote(uri).replace('\\', '/')
    if any(ord(c) < 32 or ord(c) == 0x7f for c in rel): return 'refused', shown, ''
    if re.match(r'^[A-Za-z][A-Za-z0-9+.-]*:', rel) or rel.startswith('/') or '..' in rel.split('/'): return 'refused', shown, ''
    target = posixpath.normpath(posixpath.join(base, rel)) if base else posixpath.normpath(rel)
    return ('found', _clean(target), target) if target in members else ('missing', _clean(target), '')


def _refs(info, uris, base, members, fatal=False):
    for uri in uris:
        kind, shown = classify(uri, base, members)
        if kind in ('missing', 'refused'):
            if fatal:
                if kind == 'refused': raise ValueError(f'Its geometry is named as {shown}, outside this file; it was not kept.')
                raise ValueError(f'Its geometry is in {shown}, which is not in this file: put the model and its files in one ZIP.')
            if shown not in info[kind]: info[kind].append(shown)


def _names(info, key, values):
    out = info['names'][key]
    for v in values:
        v = _clean(v) if isinstance(v, str) else ''
        if v and v not in out and len(out) < NAMES: out.append(v)


# --- Each format ----------------------------------------------------------------------------------------------------
def _gltf_doc(raw):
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
    return [x for x in v if isinstance(x, dict)] if isinstance(v, list) else []


def _look_gltf(info, doc, has_bin, base, members):
    _names(info, 'meshes', [m.get('name') for m in _list(doc, 'meshes')])
    _names(info, 'materials', [m.get('name') for m in _list(doc, 'materials')])
    images = _list(doc, 'images')
    _names(info, 'textures', [i.get('name') or (posixpath.basename(unquote(i['uri']).replace('\\', '/'))
                                                if isinstance(i.get('uri'), str) and not i['uri'][:5].lower() == 'data:' else '') for i in images])
    _names(info, 'animations', [a.get('name') for a in _list(doc, 'animations')])
    buffers = _list(doc, 'buffers')
    _refs(info, [b['uri'] for n, b in enumerate(buffers) if 'uri' in b or not (n == 0 and has_bin)], base, members, fatal=True)
    _refs(info, [i['uri'] for i in images if 'uri' in i], base, members)
    required = doc.get('extensionsRequired') if isinstance(doc.get('extensionsRequired'), list) else []
    for ext in required:
        if ext in UNSUPPORTED and UNSUPPORTED[ext] not in info['unsupported']: info['unsupported'].append(UNSUPPORTED[ext])


def _text_lines(raw):
    return raw.decode('utf-8-sig', errors='replace').splitlines()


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
    libs = []
    for line in _text_lines(raw):
        line = line.strip()
        if line.startswith(('o ', 'g ')): _names(info, 'meshes', [line[2:]])
        elif line.startswith('usemtl '): _names(info, 'materials', [line[7:]])
        elif line.startswith('mtllib '): libs += _mtllibs(line[7:], base, members)
    for lib in libs:
        kind, shown, target = _classify(lib, base, members)
        if kind in ('missing', 'refused'):
            if shown not in info[kind]: info[kind].append(shown)
            continue
        if kind != 'found': continue
        mtl_base = posixpath.dirname(target)
        for line in _text_lines(read(target)):
            line = line.strip(); pos = line.find(' ')
            key, value = (line[:pos].lower(), line[pos:].strip()) if pos >= 0 else (line.lower(), '')
            if key == 'newmtl': _names(info, 'materials', [value])
            elif key in MTL_MAPS and value:
                name = mtl_map(value)
                _names(info, 'textures', [posixpath.basename(name.replace('\\', '/'))])
                _refs(info, [name], mtl_base, members)


def _look_stl(info, raw):
    if not _sniff('stl', raw[:HEAD], len(raw)): raise ValueError(UNREADABLE.format('STL'))
    if len(raw) >= 84 and len(raw) == 84 + 50 * struct.unpack_from('<I', raw, 80)[0]: return
    first = raw.lstrip()[:200].split(b'\n', 1)[0].decode('utf-8', errors='replace')
    _names(info, 'meshes', [first[5:].strip()])


def _fbx_binary_names(raw, cls, then=b''):
    """Object names in a binary FBX: each is a string property "Name\\x00\\x01Class" (type 'S', a 4-byte length)."""
    out, mark, at = [], b'\x00\x01' + cls, 0
    while len(out) < 2000:
        i = raw.find(mark, at)
        if i < 0: break
        at = i + len(mark)
        if then and raw[at:at + len(then)] != then: continue
        for n in range(0, 201):
            s = i - n
            if s < 5: break
            if raw[s - 5] == 0x53 and struct.unpack_from('<I', raw, s - 4)[0] == n + len(mark):
                out.append(raw[s:i].decode('utf-8', errors='replace')); break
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
        text = raw.decode('utf-8', errors='replace')
        m = re.search(r'FBXVersion:\s*(\d+)', text)
        version = int(m.group(1)) if m else 0
        if 'Objects:' not in text: raise ValueError(UNREADABLE.format('FBX'))
        _names(info, 'meshes', re.findall(r'Model:\s*-?\d+,\s*"Model::([^"\r\n]{1,200})",\s*"Mesh"', text))
        _names(info, 'materials', re.findall(r'Material:\s*-?\d+,\s*"Material::([^"\r\n]{0,200})"', text))
        _names(info, 'textures', re.findall(r'Texture:\s*-?\d+,\s*"Texture::([^"\r\n]{0,200})"', text))
        _names(info, 'animations', re.findall(r'AnimationStack:\s*-?\d+,\s*"AnimStack::([^"\r\n]{0,200})"', text))
    info['version'] = str(version)
    if version < 7000: info['unsupported'].append(f'FBX version {version} (only FBX 7.0, from 2011, and newer open here)')


def _look(info, fmt, raw, base='', members=frozenset(), read=None):
    if fmt == 'glb': doc, has_bin = _glb(raw); _look_gltf(info, doc, has_bin, base, members)
    elif fmt == 'gltf':
        if not _sniff('gltf', raw[:HEAD]): raise ValueError(UNREADABLE.format('glTF'))
        _look_gltf(info, _gltf_doc(raw), False, base, members)
    elif fmt == 'obj':
        if not _sniff('obj', raw[:HEAD]): raise ValueError(UNREADABLE.format('OBJ'))
        _look_obj(info, raw, base, members, read or (lambda name: b''))
    elif fmt == 'stl': _look_stl(info, raw)
    elif fmt == 'fbx':
        if not _sniff('fbx', raw[:HEAD]): raise ValueError(UNREADABLE.format('FBX'))
        _look_fbx(info, raw)
    else: raise ValueError('This is not a model file.')


def _blank(fmt, size):
    return dict(format=fmt, inner=fmt, main='', files=1, size=size, unpacked=size, version='',
                names=dict(meshes=[], materials=[], textures=[], animations=[]), missing=[], refused=[], unsupported=[])


def _unsafe(n):
    parts = n.split('/')
    if n.endswith('/'): parts = parts[:-1]
    return (not n or any(ord(c) < 32 or ord(c) == 0x7f for c in n) or n.startswith('/') or re.match(r'^[A-Za-z]:', n) is not None
            or any(p in ('', '.', '..') for p in parts))


def _inspect_zip(path):
    try: z = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, zipfile.LargeZipFile, OSError, ValueError, EOFError): raise ValueError(BROKEN_ZIP)
    with z:
        infos = z.infolist()
        if len(infos) > ZIP_FILES: raise ValueError(f'This ZIP holds more than {ZIP_FILES} files.')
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
        try:                                   # every file once, bounded by its declared size, its checksum checked
            for i in members.values():
                with z.open(i) as f:
                    for block in iter(lambda: f.read(1 << 20), b''):
                        read += len(block)
                        if read > ZIP_UNPACKED: raise ValueError('This ZIP would unpack to more than 160 MB.')
            inner = Path(main).suffix.lower()[1:]
            info = _blank('zip', Path(path).stat().st_size)
            info.update(inner=inner, main=_clean(main, 300), files=len(members), unpacked=read)
            _look(info, inner, z.read(members[main]), posixpath.dirname(main), frozenset(members),
                  lambda name: z.read(members[name]) if name in members else b'')
            return info
        except (zipfile.BadZipFile, zlib.error, EOFError, OSError, NotImplementedError, RuntimeError, struct.error): raise ValueError(BROKEN_ZIP)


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
    if info['missing']: out.append('Names files it does not hold: ' + ', '.join(info['missing'][:20]) + '.')
    if info['refused']: out.append('Refused, never fetched (outside this file): ' + ', '.join(info['refused'][:20]) + '.')
    if info['unsupported']: out.append('The previewer cannot open ' + ', '.join(info['unsupported']) + '; download the file to open it elsewhere.')
    return _clean(' '.join(out), 1000)
