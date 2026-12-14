#!/usr/bin/env python3
"""Write the model previewer's test fixtures (4.74.0, docs/mnemosyne-models.md): tiny textured cubes made here, no
third-party or personal assets. Standard library only; the same bytes every run (fixed ZIP dates, no timestamps).

    python3 tests/fixtures/models/make_models.py        (writes next to this script)

  cube.glb       a textured cube "Cube" (material Brick, brick.png) on a textured floor "Floor" (material Grass, grass.png),
                 one animation "Spin"; both PNGs inside the GLB
  cube-obj.zip   cube/cube.obj + cube/cube.mtl + cube/brick.png (OBJ with its materials and texture, in one ZIP)
  cube.stl       the cube as binary STL
  cube.fbx       the cube as an ASCII FBX 7.4 with one material (Clay)
  blue.png       a plain blue picture, the "image file on this device" a test swaps in
  expected.json  what the previewer must count for each (three.js's own numbers: OBJ, STL and FBX meshes are not indexed,
                 so their vertex count is three per triangle)
"""
import json, struct, sys, zipfile, zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent


def png(w, h, colour):
    """An 8-bit RGB PNG; colour(x, y) -> (r, g, b)."""
    raw = b''.join(b'\x00' + bytes(c for x in range(w) for c in colour(x, y)) for y in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


BRICK = png(8, 8, lambda x, y: (200, 40, 30) if (x + y) % 2 else (240, 240, 240))     # red and white squares: more red
GRASS = png(8, 8, lambda x, y: (40, 170 + 10 * ((x + y) % 2), 60))                     # green: more green
BLUE = png(8, 8, lambda x, y: (30, 60, 220))

# the unit cube's faces: (normal, four corners counter-clockwise seen from outside)
FACES = [((0, 0, 1), [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]),
         ((0, 0, -1), [(1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)]),
         ((1, 0, 0), [(1, -1, 1), (1, -1, -1), (1, 1, -1), (1, 1, 1)]),
         ((-1, 0, 0), [(-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)]),
         ((0, 1, 0), [(-1, 1, 1), (1, 1, 1), (1, 1, -1), (-1, 1, -1)]),
         ((0, -1, 0), [(-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)])]
UV = [(0, 1), (1, 1), (1, 0), (0, 0)]          # glTF: v down from the top of the picture
half = lambda p: tuple(c * 0.5 for c in p)


def glb():
    blob, views = bytearray(), []
    def view(data, target=None):
        while len(blob) % 4: blob.append(0)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=len(data), **({'target': target} if target else {})))
        blob.extend(data); return len(views) - 1
    acc = []
    def accessor(data, fmt, count, kind, ctype, target=None, mm=None):
        a = dict(bufferView=view(data, target), componentType=ctype, count=count, type=kind)
        if mm: a.update(min=mm[0], max=mm[1])
        acc.append(a); return len(acc) - 1
    # the cube: 24 vertices, 36 indices
    pos, nor, uv, idx = [], [], [], []
    for n, corners in FACES:
        base = len(pos)
        for c, t in zip(corners, UV): pos.append(half(c)); nor.append(n); uv.append(t)
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]
    f32 = lambda rows: b''.join(struct.pack('<%df' % len(r), *r) for r in rows)
    cube = dict(attributes=dict(POSITION=accessor(f32(pos), 'f', 24, 'VEC3', 5126, 34962, ([-.5] * 3, [.5] * 3)),
                                NORMAL=accessor(f32(nor), 'f', 24, 'VEC3', 5126, 34962),
                                TEXCOORD_0=accessor(f32(uv), 'f', 24, 'VEC2', 5126, 34962)),
                indices=accessor(struct.pack('<36H', *idx), 'H', 36, 'SCALAR', 5123, 34963), material=0)
    # the floor: a 3 x 3 square under the cube, 4 vertices, 6 indices
    fpos = [(-1.5, -.5, 1.5), (1.5, -.5, 1.5), (1.5, -.5, -1.5), (-1.5, -.5, -1.5)]
    floor = dict(attributes=dict(POSITION=accessor(f32(fpos), 'f', 4, 'VEC3', 5126, 34962, ([-1.5, -.5, -1.5], [1.5, -.5, 1.5])),
                                 NORMAL=accessor(f32([(0, 1, 0)] * 4), 'f', 4, 'VEC3', 5126, 34962),
                                 TEXCOORD_0=accessor(f32(UV), 'f', 4, 'VEC2', 5126, 34962)),
                 indices=accessor(struct.pack('<6H', 0, 1, 2, 0, 2, 3), 'H', 6, 'SCALAR', 5123, 34963), material=1)
    # Spin: the cube turns a quarter around Y in one second (the previewer shows the rest pose; it only counts it)
    times = accessor(struct.pack('<2f', 0, 1), 'f', 2, 'SCALAR', 5126, None, ([0], [1]))
    turns = accessor(f32([(0, 0, 0, 1), (0, 0.70710677, 0, 0.70710677)]), 'f', 2, 'VEC4', 5126)
    brick, grass = view(BRICK), view(GRASS)
    material = lambda name, tex: dict(name=name, pbrMetallicRoughness=dict(baseColorTexture=dict(index=tex), metallicFactor=0, roughnessFactor=1))
    doc = dict(asset=dict(version='2.0', generator='argus-ui tests/fixtures/models/make_models.py'), scene=0,
               scenes=[dict(name='Fixture', nodes=[0, 1])],
               nodes=[dict(name='Cube', mesh=0), dict(name='Floor', mesh=1)],
               meshes=[dict(name='Cube', primitives=[cube]), dict(name='Floor', primitives=[floor])],
               materials=[material('Brick', 0), material('Grass', 1)],
               samplers=[dict(magFilter=9728, minFilter=9728)],
               textures=[dict(name='brick', source=0, sampler=0), dict(name='grass', source=1, sampler=0)],
               images=[dict(name='brick.png', bufferView=brick, mimeType='image/png'), dict(name='grass.png', bufferView=grass, mimeType='image/png')],
               animations=[dict(name='Spin', samplers=[dict(input=times, output=turns, interpolation='LINEAR')],
                                channels=[dict(sampler=0, target=dict(node=0, path='rotation'))])],
               accessors=acc, bufferViews=views)
    while len(blob) % 4: blob.append(0)
    doc['buffers'] = [dict(byteLength=len(blob))]
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    body = struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(blob), b'BIN\x00') + bytes(blob)
    return struct.pack('<4sII', b'glTF', 2, 12 + len(body)) + body


CORNERS = [(-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1), (-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1)]
QUADS = [[CORNERS.index(c) for c in corners] for _, corners in FACES]


def obj_zip():
    lines = ['# a unit cube (argus-ui test fixture)', 'mtllib cube.mtl', 'o Cube']
    lines += ['v %g %g %g' % half(c) for c in CORNERS]
    lines += ['vt %g %g' % (u, 1 - v) for u, v in UV]                 # OBJ: v up from the bottom
    lines += ['vn %g %g %g' % n for n, _ in FACES]
    lines += ['usemtl Brick'] + ['f ' + ' '.join(f'{i + 1}/{k + 1}/{n + 1}' for k, i in enumerate(q)) for n, q in enumerate(QUADS)]
    mtl = '# the cube\'s material\nnewmtl Brick\nKa 0 0 0\nKd 1 1 1\nKs 0 0 0\nmap_Kd brick.png\n'
    return {'cube/cube.obj': ('\n'.join(lines) + '\n').encode(), 'cube/cube.mtl': mtl.encode(), 'cube/brick.png': BRICK}


def stl():
    tris = []
    for n, corners in FACES:
        c = [half(p) for p in corners]
        tris += [(n, c[0], c[1], c[2]), (n, c[0], c[2], c[3])]
    out = b'argus-ui test fixture: a unit cube'.ljust(80, b' ') + struct.pack('<I', len(tris))
    for n, a, b, c in tris: out += struct.pack('<12fH', *n, *a, *b, *c, 0)
    return out


def fbx():
    verts = ','.join('%g' % v for c in CORNERS for v in half(c))
    pvi = ','.join(','.join(str(i) for i in q[:-1]) + ',' + str(~q[-1]) for q in QUADS)
    normals = ','.join('%g' % v for n, _ in FACES for _k in range(4) for v in n)
    return f'''; FBX 7.4.0 project file
; argus-ui test fixture: a unit cube with one material
FBXHeaderExtension:  {{
	FBXHeaderVersion: 1003
	FBXVersion: 7400
	Creator: "argus-ui tests/fixtures/models/make_models.py"
}}
GlobalSettings:  {{
	Version: 1000
	Properties70:  {{
		P: "UpAxis", "int", "Integer", "",1
		P: "UpAxisSign", "int", "Integer", "",1
		P: "FrontAxis", "int", "Integer", "",2
		P: "FrontAxisSign", "int", "Integer", "",1
		P: "CoordAxis", "int", "Integer", "",0
		P: "CoordAxisSign", "int", "Integer", "",1
		P: "UnitScaleFactor", "double", "Number", "",1
	}}
}}
Objects:  {{
	Geometry: 1000, "Geometry::Cube", "Mesh" {{
		Vertices: *24 {{
			a: {verts}
		}}
		PolygonVertexIndex: *24 {{
			a: {pvi}
		}}
		GeometryVersion: 124
		LayerElementNormal: 0 {{
			Version: 101
			Name: ""
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
			Normals: *72 {{
				a: {normals}
			}}
		}}
		LayerElementMaterial: 0 {{
			Version: 101
			Name: ""
			MappingInformationType: "AllSame"
			ReferenceInformationType: "IndexToDirect"
			Materials: *1 {{
				a: 0
			}}
		}}
		Layer: 0 {{
			Version: 100
			LayerElement:  {{
				Type: "LayerElementNormal"
				TypedIndex: 0
			}}
			LayerElement:  {{
				Type: "LayerElementMaterial"
				TypedIndex: 0
			}}
		}}
	}}
	Model: 2000, "Model::Cube", "Mesh" {{
		Version: 232
		Properties70:  {{
			P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
		}}
		Shading: T
		Culling: "CullingOff"
	}}
	Material: 3000, "Material::Clay", "" {{
		Version: 102
		ShadingModel: "phong"
		MultiLayer: 0
		Properties70:  {{
			P: "DiffuseColor", "Color", "", "A",0.8,0.5,0.3
		}}
	}}
}}
Connections:  {{
	C: "OO",2000,0
	C: "OO",1000,2000
	C: "OO",3000,2000
}}
'''.encode()


def zip_bytes(files):
    import io
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as z:
        for name, data in files.items():
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 14, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED; info.external_attr = 0o644 << 16
            z.writestr(info, data)
    return buf.getvalue()


EXPECTED = {
    'cube.glb': dict(format='glb', meshes=2, triangles=14, vertices=28, materials=2, textures=2, bones=0, animations=1,
                     names=dict(meshes=['Cube', 'Floor'], materials=['Brick', 'Grass'], textures=['brick.png', 'grass.png'], animations=['Spin'])),
    'cube-obj.zip': dict(format='zip', inner='obj', main='cube/cube.obj', meshes=1, triangles=12, vertices=36, materials=1, textures=1, bones=0, animations=0,
                         names=dict(meshes=['Cube'], materials=['Brick'], textures=['brick.png'], animations=[])),
    'cube.stl': dict(format='stl', meshes=1, triangles=12, vertices=36, materials=1, textures=0, bones=0, animations=0),
    'cube.fbx': dict(format='fbx', meshes=1, triangles=12, vertices=36, materials=1, textures=0, bones=0, animations=0),
}


def main(out=HERE):
    out = Path(out)
    files = {'cube.glb': glb(), 'cube-obj.zip': zip_bytes(obj_zip()), 'cube.stl': stl(), 'cube.fbx': fbx(), 'blue.png': BLUE}
    for name, data in files.items(): (out / name).write_bytes(data)
    expected = {k: dict(v, bytes=len(files[k])) for k, v in EXPECTED.items()}
    (out / 'expected.json').write_text(json.dumps(expected, indent=1) + '\n', encoding='utf-8')
    return files


if __name__ == '__main__':
    for name, data in main(sys.argv[1] if len(sys.argv) > 1 else HERE).items(): print(f'{name}: {len(data)} bytes')
