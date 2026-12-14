#!/usr/bin/env bash
# Copy the pinned three.js (MIT) into plugins/memory/reader/vendor/three/ for Mnemosyne's model previewer (4.74.0,
# docs/mnemosyne-models.md). Only the files the previewer loads: the core module, the loaders for GLB/glTF, FBX, OBJ + MTL,
# STL and TGA textures, OrbitControls, their helpers, and the fflate three.js bundles (FBX and ZIP reading). No examples,
# no source maps, no WebGPU build, no Draco/KTX2/meshopt decoders.
# The tarball must match both checksums below, so a changed upstream never slips in: to move to a newer version, change
# VERSION, SHA256 and SHA512 together (npm view three@<v> dist.integrity), rerun, test.
# The previewer's folder is served with the strict folder policy (no inline script), so an import map cannot name 'three'
# for the example modules: their bare `from 'three'` is rewritten to the relative build/three.module.js. That is the only
# change made to any file, and the script checks that no bare import is left.
#   bash scripts/vendor-three.sh
set -euo pipefail
VERSION=0.187.0                                                     # r187, 2026
SHA256=ff540832ded0cfe919764d24a3d88f3e2a05f23303f876423e4f893841e90728
SHA512=Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==   # npm dist.integrity
R="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$R/plugins/memory/reader/vendor/three"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
curl -fsSL -o "$TMP/three.tgz" "https://registry.npmjs.org/three/-/three-$VERSION.tgz"
echo "$SHA256  $TMP/three.tgz" | sha256sum -c --quiet - || { echo "vendor-three: sha256 differs, nothing copied" >&2; exit 1; }
got="$(openssl dgst -sha512 -binary "$TMP/three.tgz" | openssl base64 -A)"
[ "$got" = "$SHA512" ] || { echo "vendor-three: sha512 differs from npm's integrity, nothing copied" >&2; exit 1; }
tar xzf "$TMP/three.tgz" -C "$TMP"
SRC="$TMP/package"
REV="$(echo "$VERSION" | cut -d. -f2)"
grep -q "REVISION = '$REV'" "$SRC/build/three.core.js" || { echo "vendor-three: build/three.core.js is not r$REV" >&2; exit 1; }
CORE="LICENSE build/three.core.js build/three.module.js"
JSM="controls/OrbitControls.js loaders/GLTFLoader.js loaders/FBXLoader.js loaders/OBJLoader.js loaders/MTLLoader.js
     loaders/STLLoader.js loaders/TGALoader.js utils/BufferGeometryUtils.js utils/SkeletonUtils.js
     curves/NURBSCurve.js curves/NURBSUtils.js libs/fflate.module.js"
rm -rf "$OUT"; mkdir -p "$OUT/build"
for f in $CORE; do cp "$SRC/$f" "$OUT/$f"; done
for f in $JSM; do
  mkdir -p "$OUT/examples/jsm/$(dirname "$f")"
  # every one of these files sits at examples/jsm/<folder>/<file>.js, three folders below the package root
  sed "s#from 'three';#from '../../../build/three.module.js';#" "$SRC/examples/jsm/$f" > "$OUT/examples/jsm/$f"
done
left="$(grep -rnE "from ['\"]three(/[^'\"]*)?['\"]" "$OUT/examples" | grep -v '@three_import' || true)"
[ -z "$left" ] || { echo "vendor-three: a bare 'three' import is left:" >&2; echo "$left" >&2; exit 1; }
echo "vendor-three: three.js $VERSION copied to plugins/memory/reader/vendor/three ($(du -sh "$OUT" | cut -f1))"
