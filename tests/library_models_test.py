"""Mnemosyne's 3D models (docs/mnemosyne-models.md, 4.74.0): recognising and inspecting model files, the references
they make, unsafe ZIPs, models through the bin into the library, the original served hash-bound, and the file types
the server lets a plugin answer. Fixtures: tests/fixtures/models/ (made by make_models.py; no third-party assets)."""
import base64
import hashlib
import http.client
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import socket
import struct
import sys
import tempfile
import threading
import time
import unittest
from unittest import mock
import stand_in
from urllib.parse import quote
import zipfile
import zlib

R = Path(__file__).resolve().parents[1]
FIX = R / 'tests' / 'fixtures' / 'models'


def load(name, rel):
    spec = importlib.util.spec_from_file_location(name, R / rel)
    mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)
    return mod


models = load('memory_models', 'plugins/memory/models.py')
lib = load('library', 'plugins/memory/library.py')
binmod = load('memory_bin', 'plugins/memory/bin.py')
EXPECTED = json.loads((FIX / 'expected.json').read_text(encoding='utf-8'))


def zip_of(files, compress=zipfile.ZIP_DEFLATED):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 14, 0, 0, 0)); info.compress_type = compress
            z.writestr(info, data)
    return buf.getvalue()


def patch_member(raw, name, **fields):
    """Change one member's checksum, stored size or stated size in its local header and in the central directory."""
    raw = bytearray(raw); n = name.encode()
    for sig, at in ((b'PK\x03\x04', dict(crc=14, stored=18, size=22, name=30)), (b'PK\x01\x02', dict(crc=16, stored=20, size=24, name=46))):
        i = raw.find(sig)
        while i >= 0 and raw[i + at['name']:i + at['name'] + len(n)] != n: i = raw.find(sig, i + 1)
        assert i >= 0, name
        for key, value in fields.items(): struct.pack_into('<I', raw, i + at[key], value)
    return bytes(raw)


def bomb(real, said, extra=None):
    """A ZIP with the cube and a member a.png that says it is `said` bytes, with the checksum of its first `said` bytes,
    while its deflate stream unpacks to `real` bytes: zipfile stops at the stated size and believes it."""
    data = b'\0' * real
    raw = zip_of({'cube.glb': (FIX / 'cube.glb').read_bytes(), 'a.png': data, **(extra or {})})
    return patch_member(raw, 'a.png', crc=zlib.crc32(data[:said]), size=said)


def gltf(**extra):
    doc = dict(asset=dict(version='2.0'), meshes=[dict(name='Box')], materials=[dict(name='Wood')])
    doc.update(extra)
    return json.dumps(doc).encode()


def glb_of(doc, blob=b''):
    js = json.dumps(doc).encode(); js += b' ' * (-len(js) % 4)
    body = struct.pack('<I4s', len(js), b'JSON') + js
    if blob: blob += b'\0' * (-len(blob) % 4); body += struct.pack('<I4s', len(blob), b'BIN\x00') + blob
    return struct.pack('<4sII', b'glTF', 2, 12 + len(body)) + body


class ModelCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name); self.n = 0

    def write(self, data, name):
        self.n += 1
        p = self.base / f'f{self.n}' / name; p.parent.mkdir(parents=True)
        p.write_bytes(data); return p

    def inspect(self, data, name, fmt=None):
        p = self.write(data, name)
        return models.inspect(p, fmt or Path(name).suffix[1:])


class SniffTest(ModelCase):
    def test_an_ascii_stl_is_recognised_as_the_previewer_recognises_it(self):
        # 4.74.1: a byte order mark, leading spaces and capitals, as reader/model.js asciiStl accepts them
        facet = b'facet normal 0 0 1\n outer loop\n vertex 0 0 0\n vertex 1 0 0\n vertex 0 1 0\n endloop\nendfacet\n'
        for start in (b'solid Leaf\n', models.BOM + b'solid Leaf\n', b'        solid Leaf\n', b'SOLID Leaf\n', models.BOM + b'  Solid Leaf\n'):
            body = start + facet + b'endsolid\n'
            self.assertEqual(models.sniff('leaf.stl', body[:models.HEAD], self.write(body, 'leaf.stl')), 'stl', start)
            self.assertEqual(self.inspect(body, 'leaf.stl')['names']['meshes'], ['Leaf'], start)
        self.assertIsNone(models.sniff('x.stl', b'xsolid\n' + facet, self.write(b'xsolid\n' + facet, 'x.stl')))
        # 4.74.2: what the previewer now refuses too (it had taken any Unicode space, as trimStart() does)
        for start in (b'\xc2\xa0solid Leaf\n', models.BOM * 2 + b'solid Leaf\n', b'solid Leaf\x00\n'):
            self.assertIsNone(models.sniff('x.stl', start + facet, self.write(start + facet, 'x.stl')), start)
        self.assertEqual(models.sniff('v.stl', b'\x0bsolid Leaf\n' + facet, self.write(b'\x0bsolid Leaf\n' + facet, 'v.stl')), 'stl')

    def test_sniff_believes_the_suffix_only_when_the_bytes_agree(self):
        stl = (FIX / 'cube.stl').read_bytes()
        table = [
            ('a.glb', b'glTF\x02\0\0\0', 'glb'), ('a.glb', b'%PDF-1.4', None),
            ('a.gltf', b'\xef\xbb\xbf  {"asset"', 'gltf'), ('a.gltf', b'<html>', None),
            ('a.fbx', b'Kaydara FBX Binary  \x00\x1a\x00', 'fbx'), ('a.fbx', b'; FBX 7.4.0 project file\n', 'fbx'),
            ('a.fbx', b'\n\nFBXHeaderExtension:  {', 'fbx'), ('a.fbx', b'hello', None),
            ('a.obj', b'# cube\nv 0 0 0\n', 'obj'), ('a.obj', b'L\x01\x03\x00\x00\x00', None),      # a Windows COFF object
            ('a.stl', b'solid cube\n', 'stl'), ('a.stl', b'\0' * 84, None),
            ('a.STL', b'SOLID x', 'stl'), ('a.zip', b'PK\x03\x04', None),                         # a ZIP needs its path
            ('a.png', b'\x89PNG', None), ('a.svg', b'<svg', None), ('a.html', b'<html', None),
        ]
        for name, head, want in table:
            with self.subTest(name=name, head=head): self.assertEqual(models.sniff(name, head), want)
        p = self.write(stl, 'cube.stl')
        self.assertEqual(models.sniff('cube.stl', stl[:4096], p), 'stl', 'binary STL by its size')
        self.assertIsNone(models.sniff('cube.stl', stl[:4096]), 'binary STL is not believed without the size')

    def test_a_zip_is_a_model_only_with_a_model_inside(self):
        model = self.write((FIX / 'cube-obj.zip').read_bytes(), 'cube.zip')
        none = self.write(zip_of({'notes.txt': b'hi', '__MACOSX/._a.obj': b'x', '.hidden.glb': b'glTF'}), 'notes.zip')
        broken = self.write(b'PK\x03\x04 not really a zip', 'broken.zip')
        self.assertEqual(models.sniff('cube.zip', model.read_bytes()[:4096], model), 'zip')
        self.assertIsNone(models.sniff('notes.zip', none.read_bytes()[:4096], none))
        self.assertIsNone(models.sniff('broken.zip', broken.read_bytes()[:4096], broken))

    def test_check_is_the_served_bytes_first_bytes(self):
        for name, fmt in (('cube.glb', 'glb'), ('cube-obj.zip', 'zip'), ('cube.stl', 'stl'), ('cube.fbx', 'fbx')):
            with self.subTest(name=name):
                raw = (FIX / name).read_bytes()
                self.assertTrue(models.check(fmt, raw))
                self.assertFalse(models.check(fmt, b'<html><script>alert(1)</script></html>'))
        self.assertFalse(models.check('pdf', b'%PDF-'))


class InspectTest(ModelCase):
    def test_the_fixtures_inspect_with_their_names(self):
        for name, want in EXPECTED.items():
            with self.subTest(name=name):
                info = models.inspect(FIX / name, want['format'])
                self.assertEqual(info['format'], want['format'])
                self.assertEqual((info['missing'], info['refused'], info['unsupported']), ([], [], []))
                for key, names in want.get('names', {}).items(): self.assertEqual(info['names'][key], names, key)
                self.assertEqual(info['size'], want['bytes'])
        z = models.inspect(FIX / 'cube-obj.zip', 'zip')
        self.assertEqual((z['inner'], z['main'], z['files']), ('obj', 'cube/cube.obj', 3))
        self.assertEqual(models.inspect(FIX / 'cube.fbx', 'fbx')['version'], '7400')

    def test_a_gltf_with_data_buffers_is_complete(self):
        data = 'data:application/octet-stream;base64,' + base64.b64encode(b'\0' * 12).decode()
        png = 'data:image/png;base64,iVBORw0KGgo='
        info = self.inspect(gltf(buffers=[dict(uri=data, byteLength=12)], images=[dict(uri=png)]), 'box.gltf')
        self.assertEqual((info['missing'], info['refused']), ([], []))
        self.assertEqual(info['names']['meshes'], ['Box'])

    def test_sibling_references_are_found_inside_a_zip_and_missing_outside(self):
        doc = gltf(buffers=[dict(uri='box.bin', byteLength=4)], images=[dict(uri='tex/wood%20grain.png'), dict(uri='tex\\bark.png')])
        info = self.inspect(zip_of({'m/box.gltf': doc, 'm/box.bin': b'\0' * 4, 'm/tex/wood grain.png': b'png', 'm/tex/bark.png': b'png'}), 'box.zip')
        self.assertEqual((info['missing'], info['refused']), ([], []))
        self.assertEqual(info['names']['textures'], ['wood grain.png', 'bark.png'])
        info = self.inspect(zip_of({'m/box.gltf': doc, 'm/box.bin': b'\0' * 4}), 'box.zip')
        self.assertEqual(info['missing'], ['m/tex/wood grain.png', 'm/tex/bark.png'])
        with self.assertRaisesRegex(ValueError, 'box.bin, which is not in this file'):
            self.inspect(doc, 'box.gltf')        # a lone .gltf: its geometry is elsewhere

    def test_gltf_references_are_classified(self):
        """Remote, absolute, drive, '..' and odd data: references are refused, never followed (no socket opened)."""
        bad = ['https://example.invalid/tex.png', '//example.invalid/tex.png', 'file:///etc/passwd', '/etc/passwd',
               'C:\\Models\\tex.png', '..\\..\\x.png', 'tex/../../x.png', '%2e%2e/x.png', 'data:text/html,<script>alert(1)</script>',
               'data:image/svg+xml;base64,PHN2Zz4=', 'tex\x00.png', 'javascript:alert(1)']
        doc = gltf(buffers=[dict(byteLength=4)], images=[dict(uri=u) for u in bad] + [dict(uri='ok.png')])
        with mock.patch.object(socket, 'socket', side_effect=AssertionError('a socket was opened')), \
             mock.patch.object(socket, 'create_connection', side_effect=AssertionError('a connection was made')):
            info = self.inspect(zip_of({'box.glb': glb_of(json.loads(doc), b'\0' * 4), 'ok.png': b'png'}), 'box.zip')
        self.assertEqual(info['missing'], [])
        self.assertEqual(len(info['refused']), len(bad))
        self.assertIn('data:text/html', info['refused']); self.assertIn('data:image/svg+xml', info['refused'])
        for uri, want in [('ok.png', 'found'), ('sub/../ok.png', 'refused'), ('./ok.png', 'found'), ('nope.png', 'missing'),
                          ('data:application/gltf-buffer;base64,AAAA', 'data'), ('HTTP://x/y', 'refused'), ('', 'refused'), (None, 'refused')]:
            with self.subTest(uri=uri): self.assertEqual(models.classify(uri, '', {'ok.png'})[0], want)
        with self.assertRaisesRegex(ValueError, 'outside this file'):
            self.inspect(gltf(buffers=[dict(uri='https://example.invalid/box.bin', byteLength=4)]), 'box.gltf')

    def test_obj_mtllib_and_mtl_maps_are_resolved_and_refused(self):
        obj = b'mtllib box.mtl\nmtllib ../evil.mtl\no Box\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl Wood\nf 1 2 3\n'
        mtl = (b'newmtl Wood\nmap_Kd -s 1 1 1 wood.png\nmap_Bump -bm 0.5 bump.png\nnorm C:\\maps\\n.png\n'
               b'map_Ks https://example.invalid/s.png\nmap_d gone.png\n')
        info = self.inspect(zip_of({'box/box.obj': obj, 'box/box.mtl': mtl, 'box/wood.png': b'p', 'box/bump.png': b'p'}), 'box.zip')
        self.assertEqual(info['names']['materials'], ['Wood'])
        self.assertEqual(info['names']['textures'], ['wood.png', 'bump.png', 'n.png', 's.png', 'gone.png'])
        self.assertEqual(info['missing'], ['box/gone.png'])
        self.assertEqual(info['refused'], ['C:\\maps\\n.png', 'https://example.invalid/s.png', '../evil.mtl'])
        self.assertEqual(models.mtl_map('-o 0 0 0 -s 2 2 2 my texture.png'), 'my texture.png')

    def test_unsupported_compression_is_noted_not_refused(self):
        info = self.inspect(glb_of(dict(asset=dict(version='2.0'), extensionsUsed=['KHR_draco_mesh_compression'],
                                        extensionsRequired=['KHR_draco_mesh_compression', 'KHR_texture_basisu'], buffers=[dict(byteLength=4)]), b'\0' * 4), 'box.glb')
        self.assertEqual(info['unsupported'], ['Draco-compressed meshes', 'KTX2 (Basis) textures'])
        self.assertIn('cannot open Draco', models.notes(info))

    def test_an_old_or_broken_file_says_so(self):
        cases = [(b'glTF\x01\0\0\0' + b'\0' * 16, 'box.glb', 'older GLB'), (b'glTF\x02\0\0\0\xff\0\0\0', 'box.glb', 'could not be read'),
                 (b'{"asset": {"version": "1.0"}}', 'box.gltf', 'older glTF'), (b'{not json', 'box.gltf', 'could not be read'),
                 (b'[1, 2]', 'box.gltf', 'could not be read'), (b'[' * 100000 + b']' * 100000, 'box.gltf', 'could not be read'),
                 (b'; FBX 7.4.0 project file\nnothing else\n', 'box.fbx', 'could not be read'), (b'solid x\n', 'box.stl', None)]
        for data, name, reason in cases:
            with self.subTest(name=name, data=data[:20]):
                if reason is None: self.inspect(data, name); continue
                with self.assertRaisesRegex(ValueError, reason): self.inspect(data, name)
        old = self.inspect(b'; FBX 6.1.0 project file\nFBXHeaderExtension:  {\n FBXVersion: 6100\n}\nObjects:  {\n}\n', 'old.fbx')
        self.assertIn('FBX version 6100', old['unsupported'][0])

    def test_binary_fbx_names(self):
        def prop(s): return b'S' + struct.pack('<I', len(s)) + s
        raw = (b'Kaydara FBX Binary  \x00\x1a\x00' + struct.pack('<I', 7500) + b'\0' * 8
               + prop(b'Cube\x00\x01Model') + prop(b'Mesh') + prop(b'Bone\x00\x01Model') + prop(b'LimbNode')
               + prop(b'Wood\x00\x01Material') + prop(b'') + prop(b'wood.png\x00\x01Texture') + prop(b'Take 001\x00\x01AnimStack'))
        info = self.inspect(raw, 'box.fbx')
        self.assertEqual(info['names'], dict(meshes=['Cube'], materials=['Wood'], textures=['wood.png'], animations=['Take 001']))
        self.assertEqual((info['version'], info['unsupported']), ('7500', []))


class UnsafeZipTest(ModelCase):
    def held(self, data, reason):
        with self.assertRaisesRegex(ValueError, reason): self.inspect(data, 'model.zip', 'zip')

    def test_unsafe_zips_are_held(self):
        glb = (FIX / 'cube.glb').read_bytes()
        for name in ('../escape.png', '/etc/passwd', 'C:/x.png', 'a/../../b.png', 'a//b.png', './a.png', 'tex\x01.png', '..\\x.png'):
            with self.subTest(name=name): self.held(zip_of({'cube.glb': glb, name: b'png'}), 'name that is not allowed')
        self.held(zip_of({'cube.glb': glb, 'Tex.png': b'1', 'tex.PNG': b'2'}), 'two files named')
        self.held(zip_of({'a.glb': glb, 'b/c.obj': b'v 0 0 0\n'}), 'more than one model')
        self.held(zip_of({'readme.txt': b'hello'}), 'no model file')
        self.held(zip_of({'cube.glb': glb}, zipfile.ZIP_BZIP2), 'kind of compression')
        self.held(b'PK\x03\x04' + b'\0' * 100, 'damaged or incomplete')
        many = {f'tex/{n}.png': b'' for n in range(models.ZIP_FILES)}; many['cube.glb'] = glb
        self.held(zip_of(many, zipfile.ZIP_STORED), 'more than 2000 files')

    def test_an_encrypted_zip_is_held(self):
        raw = bytearray(zip_of({'cube.glb': (FIX / 'cube.glb').read_bytes()}))
        raw[6] |= 1                                        # the local header's flag
        cd = raw.rfind(b'PK\x01\x02'); raw[cd + 8] |= 1    # and the central directory's
        self.held(bytes(raw), 'password')

    def test_a_declared_or_actual_size_past_the_limit_is_held(self):
        with mock.patch.object(models, 'ZIP_UNPACKED', 4000):
            self.held(zip_of({'cube.glb': (FIX / 'cube.glb').read_bytes(), 'big.png': b'\0' * 5000}), 'more than 160 MB')
        # a member that says it is small and inflates to more: its checksum or size gives it away
        raw = bytearray(zip_of({'cube.glb': (FIX / 'cube.glb').read_bytes(), 'a.png': b'\0' * 50000}))
        for sig, at in ((b'PK\x03\x04', 22), (b'PK\x01\x02', 24)):
            i = raw.find(sig, raw.find(b'a.png') - 60 if sig == b'PK\x03\x04' else 0)
            while i >= 0 and raw[i + (30 if sig == b'PK\x03\x04' else 46):][:5] != b'a.png': i = raw.find(sig, i + 1)
            struct.pack_into('<I', raw, i + at, 100)
        self.held(bytes(raw), 'unpacks to more than it says')

    def test_a_zip_bomb_with_an_honest_looking_size_and_checksum_is_held(self):
        """Review (4.74.0): a member that states 1000 bytes and the checksum of its first 1000 bytes, while its stream
        unpacks to 32 MB. zipfile reads it without a word; the bin holds it, after unpacking at most one byte too many."""
        raw = bomb(32 * 1024 * 1024, 1000)
        with zipfile.ZipFile(io.BytesIO(raw)) as z: self.assertEqual(len(z.read('a.png')), 1000)     # the attack is real
        seen = []
        real = zlib.decompressobj
        def counting(*a):
            d = real(*a)
            class Counted:
                eof = property(lambda _: d.eof); unconsumed_tail = property(lambda _: d.unconsumed_tail)
                def decompress(self, data, limit=0): out = d.decompress(data, limit); seen.append(len(out)); return out
            return Counted()
        with mock.patch.object(models.zlib, 'decompressobj', counting):
            self.held(raw, r'unpacks to more than it says \(a\.png\)')
        self.assertLessEqual(sum(seen), 1000 + 1 + (FIX / 'cube.glb').stat().st_size)

    def test_a_member_must_be_exactly_its_stated_size(self):
        glb = (FIX / 'cube.glb').read_bytes()
        short = patch_member(zip_of({'cube.glb': glb, 'a.png': b'\1' * 5000}), 'a.png', size=6000)       # the stream ends early
        self.held(short, 'damaged or incomplete')
        stored = patch_member(zip_of({'cube.glb': glb, 'a.png': b'\1' * 50}, zipfile.ZIP_STORED), 'a.png', size=40)
        self.held(stored, 'damaged or incomplete')
        crc = patch_member(zip_of({'cube.glb': glb, 'a.png': b'\1' * 50}), 'a.png', crc=1)
        self.held(crc, 'damaged or incomplete')

    def test_a_central_directory_past_2000_entries_is_counted_before_zipfile_reads_it(self):
        """Review (4.74.0): zipfile parses every entry before the 2000-file rule could be applied (700,000 entries:
        5 s, +250 MB). The entries are counted from their headers first, even when the end record says fewer."""
        many = {f'tex/{n}.png': b'' for n in range(models.ZIP_FILES + 500)}; many['cube.glb'] = (FIX / 'cube.glb').read_bytes()
        raw = bytearray(zip_of(many, zipfile.ZIP_STORED))
        e = raw.rfind(b'PK\x05\x06'); struct.pack_into('<HH', raw, e + 8, 1, 1)       # the end record says one entry
        p = self.write(bytes(raw), 'many.zip')
        self.assertEqual(models._zip_count(p), models.ZIP_FILES + 1)
        with mock.patch.object(models.zipfile, 'ZipFile', side_effect=AssertionError('zipfile parsed it')):
            with self.assertRaisesRegex(ValueError, 'more than 2000 files'): models.inspect(p, 'zip')
            self.assertIsNone(models.sniff('many.zip', bytes(raw[:models.HEAD]), p))
        self.assertEqual(models._zip_count(self.write(zip_of({'cube.glb': b'glTF'}), 'one.zip')), 1)
        self.assertIsNone(models._zip_count(self.write(b'PK\x03\x04' + b'\0' * 40, 'broken.zip')))


    def test_an_end_record_cannot_hide_the_entry_count(self):
        """Review (4.74.0): two crafted end records made the count None or 0, and zipfile then parsed every entry (a
        17 MB ZIP of 300,000 entries: 1.9 s in sniff(), 8 s and 150 MB in inspect()). The record is found as zipfile
        finds it, a ZIP64 record is read whenever its locator is there, and an unknown count is refused."""
        many = {f'tex/{n}.png': b'' for n in range(models.ZIP_FILES)}; many['cube.glb'] = (FIX / 'cube.glb').read_bytes()
        raw = zip_of(many, zipfile.ZIP_STORED)
        e = len(raw) - 22
        self.assertEqual(raw[e:e + 4], b'PK\x05\x06')
        n, cd_size, cd_offset = struct.unpack_from('<HLL', raw, e + 10)
        # (a) the directory offset field holds the end signature, so a search from the end lands inside the record
        offset_sig = bytearray(raw); offset_sig[e + 16:e + 20] = b'PK\x05\x06'
        # (b) a ZIP64 record and locator while the 32-bit fields are not saturated and say an empty directory
        rec = struct.pack('<4sQHHLLQQQQ', b'PK\x06\x06', 44, 45, 45, 0, 0, n, n, cd_size, cd_offset)
        loc = struct.pack('<4sLQL', b'PK\x06\x07', 0, e, 1)
        zip64 = raw[:e] + rec + loc + struct.pack('<4sHHHHLLH', b'PK\x05\x06', 0, 0, 1, 1, 0, cd_offset + cd_size, 0)
        for label, data in (('offset holds the signature', bytes(offset_sig)), ('ZIP64 behind small fields', zip64)):
            with self.subTest(label):
                p = self.write(data, 'many.zip')
                with zipfile.ZipFile(p) as z: self.assertEqual(len(z.infolist()), models.ZIP_FILES + 1, 'zipfile reads it all')
                self.assertEqual(models._zip_count(p), models.ZIP_FILES + 1)
                t = time.monotonic()
                with mock.patch.object(models.zipfile, 'ZipFile', side_effect=AssertionError('zipfile parsed it')):
                    with self.assertRaisesRegex(ValueError, 'more than 2000 files'): models.inspect(p, 'zip')
                    self.assertIsNone(models.sniff('many.zip', data[:models.HEAD], p))
                self.assertLess(time.monotonic() - t, 1.0)
        # an end record this count cannot find is refused, not left to zipfile
        lost = self.write(b'PK\x03\x04' + b'\0' * 40, 'lost.zip')
        with mock.patch.object(models.zipfile, 'ZipFile', side_effect=AssertionError('zipfile parsed it')):
            with self.assertRaisesRegex(ValueError, 'damaged or incomplete'): models.inspect(lost, 'zip')
            self.assertIsNone(models.sniff('lost.zip', b'PK\x03\x04' + b'\0' * 40, lost))
        # ordinary ZIPs still pass: a small one, and one with a comment
        glb = (FIX / 'cube.glb').read_bytes()
        plain = zip_of({'cube.glb': glb, 'tex/a.png': b'png'})
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z: z.writestr('cube.glb', glb); z.comment = b'made by hand for the shelf'
        for label, data in (('plain', plain), ('comment', buf.getvalue())):
            with self.subTest(label):
                p = self.write(data, 'cube.zip')
                self.assertEqual(models.sniff('cube.zip', data[:models.HEAD], p), 'zip')
                self.assertEqual(models.inspect(p, 'zip')['format'], 'zip')

class BoundedWorkTest(ModelCase):
    """Review (4.74.0): one review runs up to 25 items under the Memory plugin's lock, so no file may hold it for long."""
    def timed(self, data, name, limit=2.0):
        t = time.monotonic(); info = self.inspect(data, name); took = time.monotonic() - t
        self.assertLess(took, limit, f'{name} took {took:.2f} s')
        return info

    def test_an_fbx_full_of_class_names_is_read_in_bounded_time(self):
        head = b'Kaydara FBX Binary  \x00\x1a\x00' + struct.pack('<I', 7500) + b'\0' * 8
        filler = head + b'\x00\x01Material' * (8 * 1024 * 1024 // 10)                 # 8 MB: 9.5 s before
        self.timed(filler, 'full.fbx')
        strings = head + (b'S\x0b\x00\x00\x00' * 40 + b'\x00\x01Material') * 40000     # a length byte before every hit
        self.timed(strings, 'strings.fbx')
        def prop(s): return b'S' + struct.pack('<I', len(s)) + s
        named = head + b'\x00\x01Material' * 100000 + prop(b'Late\x00\x01Texture')
        self.assertEqual(self.timed(named, 'named.fbx')['names']['textures'], ['Late'])

    def test_an_obj_of_many_lines_is_read_in_bounded_time_and_each_mtl_once(self):
        raw = b'mtllib a.mtl\n' * 50000 + b'g x\n' * (4 * 1024 * 1024) + b'usemtl Wood\n'
        reads = []
        p = self.write(zip_of({'m/box.obj': raw, 'm/a.mtl': b'newmtl Wood\nmap_Kd wood.png\n', 'm/wood.png': b'png'}), 'box.zip')
        real = models._look_obj
        def spy(info, raw, base, members, read): return real(info, raw, base, members, lambda n, limit: reads.append(n) or read(n, limit))
        t = time.monotonic()
        with mock.patch.object(models, '_look_obj', spy): info = models.inspect(p, 'zip')
        self.assertLess(time.monotonic() - t, 3.0)
        self.assertEqual(reads, ['m/a.mtl'])
        self.assertEqual(info['names']['meshes'], ['x']); self.assertIn('Wood', info['names']['materials'])
        self.assertEqual(info['names']['textures'], ['wood.png'])

    def test_a_text_fbx_full_of_names_is_read_lazily(self):
        # review (4.74.0): re.findall built every match; names are taken as they are found, at most ITEMS looked at
        raw = b'; FBX 7.4.0 project file\nFBXVersion: 7400\nObjects:  {\n' + b'Material: 1, "Material::a", "" {\n}\n' * 400000
        t = time.monotonic()
        with mock.patch.object(models.re, 'findall', side_effect=AssertionError('every match built')): info = self.inspect(raw, 'names.fbx')
        took = time.monotonic() - t
        self.assertEqual(info['names']['materials'], ['a'])
        self.assertLess(took, 2.0, f'{took:.2f} s')

    def test_one_mtl_under_different_spellings_is_read_once(self):
        obj = b'mtllib a.mtl\nmtllib ./a.mtl\nmtllib .//a.mtl\nmtllib %61.mtl\no Box\nusemtl Wood\n'
        p = self.write(zip_of({'m/box.obj': obj, 'm/a.mtl': b'newmtl Wood\n'}), 'box.zip')
        reads, real = [], models._look_obj
        def spy(info, raw, base, members, read): return real(info, raw, base, members, lambda n, limit: reads.append(n) or read(n, limit))
        with mock.patch.object(models, '_look_obj', spy): models.inspect(p, 'zip')
        self.assertEqual(reads, ['m/a.mtl'])

    def test_a_gltf_description_of_very_many_parts_is_refused_before_it_is_parsed(self):
        raw = b'{"asset":{"version":"2.0"},"extras":[' + b'{},' * (models.JSON_PARTS + 10) + b'{}]}'
        with mock.patch.object(models.json, 'loads', side_effect=AssertionError('parsed')):
            with self.assertRaisesRegex(ValueError, 'too large'): self.inspect(raw, 'parts.gltf')
            with self.assertRaisesRegex(ValueError, 'too large'): self.inspect(glb_of({'asset': {'version': '2.0'}, 'extras': [0] * (models.JSON_VALUES + 10)}), 'values.glb')

    def test_long_names_and_lines_are_read_only_as_far_as_they_are_shown(self):
        # review (4.74.0): _clean walked whole strings and the OBJ/MTL lines were captured whole; each took seconds and GBs
        self.timed(zip_of({'m/model.obj': b'o ' + b'a' * (40 * 1024 * 1024) + b'\n'}), 'long-name.zip')
        self.timed(zip_of({'m/model.obj': b'mtllib ' + b'ab ' * (12 * 1024 * 1024) + b'\n'}), 'many-libs.zip')
        self.timed(b'mtllib ' + b' '.join(b'%x.mtl' % n for n in range(1500000)) + b'\n', 'libs.obj')
        info = self.timed(gltf(meshes=[dict(name='n' * (30 * 1024 * 1024))]), 'long.gltf')
        self.assertEqual(len(info['names']['meshes'][0]), 100); self.assertTrue(info['names']['meshes'][0].endswith('…'))
        data = 'data:application/octet-stream;base64,' + 'A' * (30 * 1024 * 1024)
        self.timed(gltf(buffers=[dict(byteLength=4, uri=data)]), 'embedded.gltf')

    def peak(self, data, name):
        """(seconds, peak MB, the result or the refusal) of one inspect in a fresh process: memory is the cost these
        files were made to raise, and it only shows in a process of its own. VmHWM, not ru_maxrss: Linux keeps the
        latter across exec, so it would report this test process's own size."""
        p = self.write(data, name)
        code = ('import importlib.util, json, resource, sys, time\n'
                'spec = importlib.util.spec_from_file_location("models", sys.argv[1]); m = importlib.util.module_from_spec(spec)\n'
                'spec.loader.exec_module(m); t = time.monotonic()\n'
                'try: out = m.inspect(sys.argv[2], sys.argv[3])\n'
                'except ValueError as e: out = str(e)\n'
                'try: mb = int(next(l for l in open("/proc/self/status") if l.startswith("VmHWM")).split()[1]) / 1024\n'
                'except OSError: mb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024\n'
                'print(json.dumps([time.monotonic() - t, mb, out]))')
        import subprocess
        r = subprocess.run([sys.executable, '-I', '-c', code, str(R / 'plugins/memory/models.py'), str(p), Path(name).suffix[1:]],
                           capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout)

    def test_an_obj_is_read_for_names_only_from_its_start(self):
        # review (4.74.0): 160 KB of ZIP, an OBJ of empty lines that names itself as its MTL, held the lock 23 s
        lines = b'\n' * (70 * 1024 * 1024)
        self.timed(zip_of({'m.obj': b'mtllib m.obj\no Box\n' + lines}), 'self.zip')
        info = self.timed(zip_of({'m.obj': b'mtllib a.mtl\no Box\n' + lines, 'a.mtl': b'newmtl Red\n' + lines}), 'mtl.zip')
        self.assertEqual(info['names']['meshes'], ['Box']); self.assertEqual(info['names']['materials'], ['Red'])

    def test_a_gltf_texture_name_is_never_unquoted_whole(self):
        # review (4.74.0): 52 million '%41' in one image uri took 15 s and 3.9 GB
        took, mb, info = self.peak(gltf(images=[dict(uri='%41' * (10 * 1024 * 1024))]), 'quoted.gltf')
        self.assertLess(mb, 300, f'{mb:.0f} MB'); self.assertLess(took, 2.0)
        self.assertEqual(len(info['refused']), 1)

    def test_a_large_gltf_description_is_refused_and_a_text_fbx_is_never_decoded_whole(self):
        # review (4.74.0): one 4-byte character makes Python store a decoded file at 4 bytes a character
        big = b'{"asset":{"version":"2.0"},"meshes":[{"name":"\xf0\x9f\x98\x80' + b'a' * (65 * 1024 * 1024) + b'"}]}'
        took, mb, out = self.peak(zip_of({'m.gltf': big}), 'big.zip')
        self.assertIn('more than 64 MB', out); self.assertLess(mb, 450, f'{mb:.0f} MB')
        fbx = b'; FBX 7.4.0 project file\nFBXVersion: 7400\nObjects:  {\n\tModel: 1, "Model::Box\xf0\x9f\x98\x80", "Mesh" {\n'
        took, mb, info = self.peak(zip_of({'m.fbx': fbx + b'\x80' * (100 * 1024 * 1024)}), 'fbx.zip')
        self.assertEqual(info['names']['meshes'], ['Box\U0001f600']); self.assertEqual(info['version'], '7400')
        self.assertLess(mb, 450, f'{mb:.0f} MB')

    def test_a_text_fbx_of_long_runs_of_spaces_and_a_large_non_ascii_gltf_are_cheap(self):
        # review (4.74.0): 64 MB of 'Model:' and 4000 spaces took 1.9 s; a 64 MB description with one 4-byte character 790 MB
        self.timed(b'; FBX 7.4.0 project file\nFBXVersion: 7400\nObjects: {\n' + (b'Model:' + b' ' * 4000) * 15000, 'spaces.fbx', 0.6)
        big = b'{"asset":{"version":"2.0"},"meshes":[{"name":"\xf0\x9f\x98\x80' + b'a' * (40 * 1024 * 1024) + b'"}]}'
        took, mb, out = self.peak(zip_of({'m.gltf': big}), 'wide.zip')
        self.assertIn('not plain ASCII', out); self.assertLess(mb, 250, f'{mb:.0f} MB')
        info = self.inspect(gltf(meshes=[dict(name='Box ' + 'a' * (20 * 1024 * 1024))]), 'ascii.gltf')
        self.assertTrue(info['names']['meshes'][0].startswith('Box'))

    def test_long_member_names_and_many_long_mtllib_names_are_cheap(self):
        # review (4.74.0): names were checked a character at a time in Python: 2000 members of 16,000-character names
        # took 2.6 s, an OBJ of 8,900 long mtllib names 2.3 s, both together 5.4 s
        with self.assertRaisesRegex(ValueError, 'not allowed'):
            self.timed(zip_of({'m.obj': b'v 0 0 0\n', 'a' * 5000 + '.png': b'x'}), 'long.zip', 0.5)
        libs = b''.join(b'mtllib ' + (b'%05d' % n) * 90 + b'.mtl\n' for n in range(8900))
        self.timed(libs + b'v 0 0 0\n', 'libs.obj', 0.5)
        maps = b'newmtl A\n' + b''.join(b'map_Kd ' + (b'%05d' % n) * 90 + b'.png\n' for n in range(2200))
        info = self.timed(zip_of({'m.obj': b'mtllib a.mtl\nv 0 0 0\n', 'a.mtl': maps}), 'maps.zip', 0.5)
        self.assertEqual(len(info['missing']), models.LISTED)

    def test_many_long_repeated_names_and_references_are_cheap(self):
        # review (4.74.0): 10,000 images, meshes, materials and animations of one long name each took 10.8 s, and a
        # ZIP of 980 names of 64 KB took 2.9 s to recognise at the bin
        long = 'a' * 470
        doc = gltf(meshes=[dict(name=long)] * 10000, materials=[dict(name=long)] * 10000, animations=[dict(name=long)] * 10000,
                   images=[dict(uri='%41' * 1365)] * 10000)
        self.timed(doc, 'names.gltf', 1.0)
        raw = zip_of({'m.obj': b'v 0 0 0\n', **{('%03d' % n) + 'a/' * 30000 + 'x.obj': b'' for n in range(300)}})
        p = self.write(raw, 'slashes.zip')
        t = time.monotonic(); fmt = models.sniff('slashes.zip', raw[:models.HEAD], p); took = time.monotonic() - t
        self.assertEqual(fmt, 'zip'); self.assertLess(took, 0.5, f'sniff took {took:.2f} s')

    def test_required_extensions_that_are_not_names_are_ignored(self):
        info = self.inspect(gltf(extensionsRequired=[{}, ['x'], 'KHR_draco_mesh_compression']), 'ext.gltf')
        self.assertEqual(info['unsupported'], ['Draco-compressed meshes'])

    def test_a_gltf_with_very_many_images_is_read_in_bounded_time(self):
        doc = gltf(buffers=[dict(byteLength=4, uri='data:application/octet-stream;base64,AAAAAA==')],
                   images=[dict(uri=f'https://example.invalid/{n}.png') for n in range(200000)])
        info = self.timed(doc, 'many.gltf')
        self.assertEqual(len(info['refused']), models.LISTED)
        self.assertEqual(len(info['names']['textures']), models.NAMES)


class CardTest(ModelCase):
    def test_the_card_is_never_damaged_text(self):
        hostile = ['A\x00B', 'bell\x07', '\ufffdbroken', 'nonchar\ufdd0\uffff', 'line\nbreak\tand  spaces', 'é' * 300, '<script>x</script>']
        doc = dict(asset=dict(version='2.0'), meshes=[dict(name=n) for n in hostile], materials=[dict(name='\x1b[31mred')],
                   animations=[dict(name=n) for n in hostile])
        info = self.inspect(glb_of(doc), 'hostile.glb')
        text = models.card(info)
        self.assertFalse(lib.damaged(text), text)
        self.assertIn('AB', text); self.assertIn('line break and spaces', text); self.assertIn('<script>x</script>', text)   # text, escaped where shown
        self.assertLessEqual(len(text), models.CARD_MAX)
        self.assertTrue(all(len(n) <= 100 for n in info['names']['meshes']))
        self.assertFalse(lib.damaged(models.notes(dict(info, missing=['x\x00y'], refused=['\ufffd'], unsupported=[]))))

    def test_many_names_are_capped(self):
        doc = dict(asset=dict(version='2.0'), meshes=[dict(name=f'part {n}') for n in range(500)])
        info = self.inspect(glb_of(doc), 'many.glb')
        self.assertEqual(len(info['names']['meshes']), models.NAMES)



def proposal(**kw):
    p = dict(action='add', collection='models', title='Test cube', kind='model', sorter='claude', reason='A textured cube.')
    p.update(kw); return p


class BinModelTest(ModelCase):
    """Models through the bin: intake, the kind rule, staging, review and add-only publication, the original served."""
    def setUp(self):
        super().setUp()
        self.root = self.base / 'bin'; self.db = self.base / 'library.sqlite'
        self.originals = self.base / 'originals'; self.backups = self.base / 'backups'

    def receive(self, data, name):
        return binmod.receive(self.root, name, self.write(data, name), {'via': 'upload', 'device': 'phone'}, {})

    def approve(self, data, name, **kw):
        item = self.receive(data, name)['item']
        binmod.propose(self.root, item['id'], proposal(**kw))
        ref = json.loads((self.root / 'items' / item['id'] / 'proposal.json').read_text(encoding='utf-8'))['ref']
        binmod.decide(self.root, item['id'], 'approve', ref)
        return item

    def publish(self):
        r = binmod.review(self.root, self.db)
        return r, binmod.publish(self.root, self.db, self.originals, self.backups, r['plan'])

    def test_each_fixture_comes_in_as_its_format(self):
        for name, want in EXPECTED.items():
            with self.subTest(name=name): self.assertEqual(self.receive((FIX / name).read_bytes(), name)['item']['format'], want['format'])
        self.assertEqual(self.receive(zip_of({'notes.txt': b'just notes'}), 'notes.zip')['item']['format'], 'other')
        self.assertEqual(self.receive(b'<html><body>hi</body></html>', 'page.glb')['item']['format'], 'other')
        self.assertEqual(binmod.SUFFIX['glb'], '.glb')

    def test_a_model_is_kind_model_and_only_a_model_is(self):
        glb = self.receive((FIX / 'cube.glb').read_bytes(), 'cube.glb')['item']
        note = self.receive(b'# A note\n', 'note.md')['item']
        with self.assertRaisesRegex(ValueError, '^A 3D model is added as kind model.$'): binmod.propose(self.root, glb['id'], proposal(kind='paper'))
        with self.assertRaisesRegex(ValueError, '^Only a 3D model file can be kind model.$'): binmod.propose(self.root, note['id'], proposal())
        self.assertEqual(binmod.propose(self.root, glb['id'], proposal())['proposal']['kind'], 'model')
        self.assertEqual(binmod.propose(self.root, glb['id'], proposal(action='keep'))['proposal']['action'], 'keep')

    def test_review_and_publish_a_model(self):
        item = self.approve((FIX / 'cube.glb').read_bytes(), 'cube.glb', title='Test cube')
        r, out = self.publish()
        self.assertEqual([(i['kind'], i['health'], i['diagnostic']) for i in r['items']], [('model', 'ready', '')])
        self.assertEqual((out['published'], out['searchable']), (1, 1))
        sid = binmod.items(self.root)[0]['published']['id']
        d = lib.source(self.db, sid)
        self.assertEqual((d['kind'], d['file_format'], d['health'], d['extraction_version']), ('model', 'glb', 'ready', models.EXTRACTION))
        self.assertEqual((d['original'], d['original_sha256']), (f'bin/{item["sha256"]}.glb', item['sha256']))
        self.assertTrue((self.originals / 'bin' / f'{item["sha256"]}.glb').is_file())
        hits = lib.search(self.db, 'Floor')['passages']
        self.assertEqual([h['title'] for h in hits], ['Test cube'])
        self.assertEqual(lib.search(self.db, 'Brick', kind='model')['passages'][0]['source_id'], sid)
        self.assertEqual(lib.catalog(self.db, kind='model')['total'], 1)
        name, raw, fmt = lib.model_file(self.db, self.originals, sid, d['revision'])
        self.assertEqual((name, raw, fmt), ('Test cube.glb', (FIX / 'cube.glb').read_bytes(), 'glb'))
        self.assertIn(item['sha256'], lib.known(self.db), 'the same file is recognised when it comes again')
        self.assertEqual(self.receive((FIX / 'cube.glb').read_bytes(), 'again.glb'), {'duplicate': {'bin': item['id']}})

    def test_a_zip_with_missing_textures_is_kept_and_says_so(self):
        obj = (FIX / 'cube-obj.zip').read_bytes()
        with zipfile.ZipFile(io.BytesIO(obj)) as z: files = {n: z.read(n) for n in z.namelist() if not n.endswith('.png')}
        self.approve(zip_of(files), 'cube.zip', title='Cube without its brick')
        r, _ = self.publish()
        self.assertEqual(r['items'][0]['health'], 'ready')
        self.assertEqual(r['items'][0]['diagnostic'], 'Missing from its file: cube/brick.png.')
        d = lib.source(self.db, binmod.items(self.root)[0]['published']['id'])
        self.assertTrue(d['original'].endswith('.zip'))

    def test_an_unsafe_zip_is_held_without_its_original(self):
        item = self.approve(zip_of({'cube.glb': (FIX / 'cube.glb').read_bytes(), '../escape.png': b'png'}), 'evil.zip', title='Evil')
        r, out = self.publish()
        self.assertEqual((r['items'][0]['health'], out['held']), ('suspect', 1))
        self.assertIn('name that is not allowed: ../escape.png', r['items'][0]['diagnostic'])
        d = lib.source(self.db, binmod.items(self.root)[0]['published']['id'])
        self.assertEqual((d['original'], d['original_sha256']), ('', ''))
        self.assertFalse((self.originals / 'bin' / f'{item["sha256"]}.zip').exists())
        self.assertTrue((self.root / 'items' / item['id'] / 'original.zip').is_file(), 'its bytes stay in the bin')
        with self.assertRaisesRegex(ValueError, 'No model file'): lib.model_file(self.db, self.originals, d['id'])

    def test_model_original_is_revision_bound(self):
        self.approve((FIX / 'cube.stl').read_bytes(), 'cube.stl', title='cube.stl')
        self.publish()
        sid = binmod.items(self.root)[0]['published']['id']; d = lib.source(self.db, sid)
        self.assertEqual(lib.model_file(self.db, self.originals, sid, d['revision'])[0], 'cube.stl')
        with self.assertRaises(ValueError): lib.model_file(self.db, self.originals, sid, 'f' * 64)        # a revision that is not there
        f = self.originals / d['original']; raw = f.read_bytes()
        f.write_bytes(raw[:-1] + b'\x01')
        with self.assertRaisesRegex(ValueError, 'publish its new revision'): lib.model_file(self.db, self.originals, sid)
        f.write_bytes(b'<html>' + raw[6:])
        with self.assertRaisesRegex(ValueError, 'publish its new revision'): lib.model_file(self.db, self.originals, sid)

    def test_a_pdf_source_is_not_a_model(self):
        (self.base / 'text.txt').write_text('A paper about gloves.', encoding='utf-8')
        pdf = self.base / 'originals' / 'paper.pdf'; pdf.parent.mkdir(parents=True); pdf.write_bytes(b'%PDF-1.4 gloves')
        lib.publish(self.db, dict(schema='mnemosyne-manifest/1', complete=True, collections=['papers'], sources=[
            dict(collection='papers', key='p', title='Gloves', kind='paper', health='ready', text='text.txt', original='paper.pdf',
                 original_sha256=hashlib.sha256(pdf.read_bytes()).hexdigest(), file_format='pdf')]), self.base)
        sid = lib.source_id('papers', 'p')
        with self.assertRaisesRegex(ValueError, 'No model file'): lib.model_file(self.db, self.originals, sid)
        ctx = type('Ctx', (), {'data_dir': str(self.base)})()
        with mock.patch.dict(os.environ, {'ARGUS_LIBRARY_DB': str(self.db), 'ARGUS_LIBRARY_ORIGINALS': str(self.originals)}):
            self.assertEqual(lib.api('library/original.model', {'id': [sid]}, ctx)[0], 400)

    def test_the_route_answers_the_file(self):
        self.approve((FIX / 'cube-obj.zip').read_bytes(), 'cube-obj.zip', title='Cube (OBJ)')
        self.publish()
        sid = binmod.items(self.root)[0]['published']['id']; rev = lib.source(self.db, sid)['revision']
        ctx = type('Ctx', (), {'data_dir': str(self.base)})()
        with mock.patch.dict(os.environ, {'ARGUS_LIBRARY_DB': str(self.db), 'ARGUS_LIBRARY_ORIGINALS': str(self.originals)}):
            code, raw, meta = lib.api('library/original.model', {'id': [sid], 'revision': [rev]}, ctx)
            self.assertEqual((code, raw, meta), (200, (FIX / 'cube-obj.zip').read_bytes(), {'type': 'application/zip', 'name': 'Cube OBJ.zip'}))
            self.assertEqual(lib.api('library/original.model', {'id': [sid], 'revision': ['0' * 64]}, ctx)[0], 400)
            self.assertEqual(lib.api('library/original.pdf', {'id': [sid]}, ctx)[0], 400, 'a model is never answered as a PDF')



FILETYPES_PLUGIN = """# a test plugin: answers api/filetypes/file?type=<content type> with a file of that type
def get(path, query, ctx):
    if path == 'file': return 200, b'<html><script>alert(1)</script></html>', {'type': (query.get('type') or [''])[0], 'name': 'x<y>.bin'}
    return 404, {'msg': 'not found'}
"""


class ServerTest(unittest.TestCase):
    """The real server in this process with a temporary HOME, the Memory plugin (bundled) and a test plugin that answers
    a file of any type it is asked for: which types the server lets through, with which headers; a model published
    through the bin and fetched from api/memory/library/original.model; POSTs still JSON-only and same-origin."""
    ALLOWED = ('model/gltf-binary', 'model/gltf+json', 'model/obj', 'model/stl', 'application/zip', 'application/octet-stream')
    REFUSED = ('text/html', 'image/svg+xml', 'text/javascript', 'application/javascript', 'application/xhtml+xml', 'text/plain',
               'image/png', 'application/json', 'text/xml', 'application/wasm', 'model/vnd.usdz+zip', '')

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(prefix='argus-models-test-')
        home = os.path.join(cls.tmp, 'home'); os.makedirs(os.path.join(home, '.config', 'argus-ui'))
        static, bundled = os.path.join(cls.tmp, 'static'), os.path.join(cls.tmp, 'bundled'); os.makedirs(static)
        shutil.copytree(R / 'plugins' / 'memory', os.path.join(bundled, 'memory'), ignore=shutil.ignore_patterns('__pycache__'))
        ft = os.path.join(bundled, 'filetypes'); os.makedirs(ft)
        with open(os.path.join(ft, 'plugin.json'), 'w') as f:
            json.dump(dict(id='filetypes', name='File types', subtitle='Test', kind='server', server='plugin.py', version='0.0.1-test'), f)
        with open(os.path.join(ft, 'plugin.py'), 'w') as f: f.write(FILETYPES_PLUGIN)
        with open(os.path.join(ft, 'page.js'), 'w') as f: f.write('// nothing to show\n')
        with open(os.path.join(static, 'theme.json'), 'w') as f: f.write('{}')
        with open(os.path.join(static, 'index.html'), 'w') as f: f.write('<!doctype html><script>const STATE = /*STATE*/null;</script>')
        env = {k: v for k, v in os.environ.items() if not k.startswith('ARGUS_')}
        env.update(HOME=home, USERPROFILE=home, ARGUS_STATIC=static, ARGUS_BUNDLED=bundled, ARGUS_PLUGINS=os.path.join(cls.tmp, 'mine'),
                   ARGUS_LINKS=os.path.join(cls.tmp, 'links.json'), ARGUS_REGISTRY=os.path.join(cls.tmp, 'agents'),
                   ARGUS_ALERTS=os.path.join(cls.tmp, 'alerts'), ARGUS_WATCH='0', ARGUS_SYSTEMCTL=stand_in.systemctl(cls.tmp))
        cls.env = mock.patch.dict(os.environ, env, clear=True); cls.env.start()
        try:
            cls.a = a = load('argus_ui_models_test', 'server/argus_ui.py')
            a.load_server_plugins()
            assert {'memory', 'filetypes'} <= set(a.SERVER_PLUGINS), a.SERVER_PLUGINS
            cls.data = Path(home) / '.local' / 'share' / 'argus-ui' / 'plugins' / 'memory'
            cls.srv = a.ThreadingHTTPServer(('127.0.0.1', 0), a.H)
            threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        except BaseException:
            cls.env.stop(); shutil.rmtree(cls.tmp, ignore_errors=True); raise

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown(); cls.srv.server_close(); cls.env.stop(); shutil.rmtree(cls.tmp, ignore_errors=True)

    def request(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', self.srv.server_address[1], timeout=10)
        c.request(method, '/argus/' + path, body=body, headers={'Host': '127.0.0.1', **(headers or {})})
        r = c.getresponse(); data = r.read(); c.close()
        return r.status, {k.lower(): v for k, v in r.getheaders()}, data

    def test_plugin_file_types(self):
        for kind in self.ALLOWED:
            with self.subTest(kind=kind):
                code, h, body = self.request('GET', 'api/filetypes/file?type=' + quote(kind, safe=''))
                self.assertEqual((code, h['content-type']), (200, kind))
                self.assertEqual(h['content-disposition'], 'attachment; filename="x_y_.bin"')
                self.assertEqual(h['x-content-type-options'], 'nosniff')
                self.assertEqual(h['content-security-policy'], "default-src 'none'; sandbox; frame-ancestors 'none'")
                self.assertEqual((h['cross-origin-resource-policy'], h['cache-control']), ('same-origin', 'private, no-store'))
        for kind in self.REFUSED:
            with self.subTest(kind=kind):
                code, h, body = self.request('GET', 'api/filetypes/file?type=' + quote(kind, safe=''))
                self.assertEqual((code, h['content-type']), (500, 'application/json')); self.assertNotIn(b'<script>', body)
        for kind in ('application/pdf', 'application/epub+zip'):     # unchanged: shown inline, no sandbox of their own
            with self.subTest(kind=kind):
                code, h, _ = self.request('GET', 'api/filetypes/file?type=' + quote(kind, safe=''))
                self.assertEqual((code, h['content-disposition']), (200, 'inline; filename="x_y_.bin"'))
                self.assertNotIn('sandbox', h.get('content-security-policy', ''))

    def test_a_model_published_through_the_bin_is_served(self):
        root, db, originals = self.data / 'bin', self.data / 'library.sqlite', self.data / 'originals'
        src = Path(self.tmp) / 'upload' / 'cube.glb'; src.parent.mkdir(exist_ok=True); src.write_bytes((FIX / 'cube.glb').read_bytes())
        item = binmod.receive(root, 'cube.glb', src, {'via': 'upload'}, {})['item']
        binmod.propose(root, item['id'], proposal(title='Served cube'))
        binmod.decide(root, item['id'], 'approve', json.loads((root / 'items' / item['id'] / 'proposal.json').read_text())['ref'])
        plan = binmod.review(root, db)['plan']
        binmod.publish(root, db, originals, self.data / 'backups', plan)
        sid = binmod.items(root)[0]['published']['id']; rev = lib.source(db, sid)['revision']
        code, h, body = self.request('GET', f'api/memory/library/original.model?id={sid}&revision={rev}')
        self.assertEqual((code, body), (200, (FIX / 'cube.glb').read_bytes()))
        self.assertEqual((h['content-type'], h['content-disposition']), ('model/gltf-binary', 'attachment; filename="Served cube.glb"'))
        self.assertEqual(h['content-security-policy'], "default-src 'none'; sandbox; frame-ancestors 'none'")
        code, _, body = self.request('GET', f'api/memory/library/original.model?id={sid}&revision={"0" * 64}')
        self.assertEqual(code, 400); self.assertNotIn(b'glTF', body)
        code, _, body = self.request('GET', f'api/memory/library/source?id={sid}')
        d = json.loads(body)
        self.assertEqual((d['kind'], d['file_format'], d['health']), ('model', 'glb', 'ready'))

    def test_posts_stay_json_only_and_same_origin(self):
        base = {'Content-Type': 'application/json', 'Origin': 'http://127.0.0.1', 'Sec-Fetch-Site': 'same-origin'}
        code, _, _ = self.request('POST', 'api/memory/library/bin/review', b'plan=x', dict(base, **{'Content-Type': 'application/x-www-form-urlencoded'}))
        self.assertEqual(code, 415)
        code, _, _ = self.request('POST', 'api/memory/library/bin/review', b'{}', dict(base, Origin='https://evil.example', **{'Sec-Fetch-Site': 'cross-site'}))
        self.assertEqual(code, 403)
        code, _, body = self.request('POST', 'api/memory/library/bin/review', b'{}', base)
        self.assertEqual(code, 400, body)          # the real answer: nothing approved here
        code, _, _ = self.request('POST', 'api/memory/library/original.model', b'{}', base)
        self.assertEqual(code, 404, 'the previewer only reads: no POST route for models')


if __name__ == '__main__': unittest.main()
