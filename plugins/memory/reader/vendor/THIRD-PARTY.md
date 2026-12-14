# Third-party code in the book reader and the model previewer

Copied by `scripts/vendor-foliate.sh` and `scripts/vendor-three.sh` (checksum-pinned); never edited by hand. To update, change the version and checksums in the script and rerun it.

| Code | Version | Licence | Notice |
|---|---|---|---|
| foliate-js (johnfactotum/foliate-js) | commit 78914aef4466eb960965702401634c2cb348e9b1 | MIT | `foliate-js/LICENSE` |
| pdf.js (Mozilla), in `foliate-js/vendor/pdfjs/`: `pdf.mjs` and `pdf.worker.mjs` are the **legacy build** from pdfjs-dist 5.5.207 (npm, sha512-pinned) in place of foliate's modern build, so PDFs open in older browsers such as e-readers'; the two `*_layer_builder.css` files come with foliate-js | 5.5.207 | Apache-2.0 | `vendor/pdfjs/LICENSE`, header of `pdf.mjs` and `pdf.worker.mjs` |
| pdf.js CMaps (Adobe), `vendor/pdfjs/cmaps/` | as shipped with pdf.js 5.5.207 | BSD-3-Clause | `cmaps/LICENSE` |
| pdf.js standard fonts (Foxit, Liberation) | as shipped with pdf.js 5.5.207 | BSD-style (Foxit), SIL OFL 1.1 (Liberation) | `standard_fonts/LICENSE_FOXIT`, `LICENSE_LIBERATION` |
| zip.js (gildas-lormeau), `vendor/zip.js` | as bundled by foliate-js | BSD-3-Clause | upstream repository |
| fflate (101arrowz), `vendor/fflate.js` | as bundled by foliate-js | MIT | upstream repository |
| three.js (mrdoob and contributors), `three/`: `build/three.core.js`, `build/three.module.js` and from `examples/jsm/` OrbitControls, the GLTF, FBX, OBJ, MTL, STL and TGA loaders and the helpers they import (BufferGeometryUtils, SkeletonUtils, NURBSCurve, NURBSUtils). npm `three@0.187.0`, sha256- and sha512-pinned. The one change: each example file's bare `from 'three'` reads `from '../../../build/three.module.js'` (the strict folder policy allows no import map) | r187 (0.187.0) | MIT | `three/LICENSE` |
| fflate (101arrowz), `three/examples/jsm/libs/fflate.module.js` | 0.8.3, as bundled by three.js | MIT | the file's header |

No GPL or AGPL code. Only the reader's and the previewer's own files (`../index.html`, `../reader.js`, `../reader.css`, `../model.html`, `../model.js`, `../model-fbx.js`, `../model-worker.js`, `../model.css`) are Argus UI code (MIT).
