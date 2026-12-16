// Mnemosyne's model previewer (4.74.0, docs/mnemosyne-models.md) against the real server: a sorter's CLI drops the generated
// fixtures (tests/fixtures/models/) and a glTF that names files off the server, and proposes each as a 3D model; the owner
// approves them in the bin, reviews and holds to publish; Browse shelves shows them as 3D models; Preview model opens the
// previewer, whose counts equal expected.json for GLB, OBJ in a ZIP, STL and FBX; the keyboard and a drag move the camera,
// Reset view and Home put it back; wireframe and plain light; a texture swapped with another and with a picture from this
// device changes the pixels and Put back restores them, with no request sent; Keep on this device, opened again with the
// network refused for the file, the Library's "See models kept on this device", Remove; storage full said plainly; a refused
// reference never requested; a 41 MB answer and a ZIP declaring 1 GB refused; no WebGL: a sentence and the counts; reduced
// motion; e-ink draws once at the end of a drag; a hidden tab draws nothing; dispose frees the GPU; 1440 px and 375 px,
// 44 px targets, no sideways scroll, no page errors. When this browser has no WebGL even with SwiftShader, it says so and
// runs every check that needs no pixels. From the review of 4.74.0: a ZIP whose file unpacks past its stated size, a kept
// copy that changed or cannot be checked, a refusal with a long name at 375 px, and counts that mean the same in every format.
const {BASE, check, page, noOverflow, shot, run} = require('./lib');
const {chromium} = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib'), {execFileSync} = require('child_process');
const T = path.dirname(process.env.FIXTURES);
const DATA = path.join(T, 'home', '.local', 'share', 'argus-ui', 'plugins', 'memory');
const BIN = path.join(DATA, 'bin'), DB = path.join(DATA, 'library.sqlite');
const CLI = path.join(T, 'pkg', 'bundled', 'memory', 'bin_cli.py');
const FIX = path.join(__dirname, 'fixtures', 'models');
const EXPECTED = JSON.parse(fs.readFileSync(path.join(FIX, 'expected.json'), 'utf8'));
const cli = (...args) => JSON.parse(execFileSync(process.env.PYTHON || 'python3', [CLI, '--bin', BIN, '--db', DB, ...args], {encoding: 'utf8'}));
const COLLECTION = 'models-fixture';
const TITLES = {'cube.glb': 'Fixture cube GLB', 'cube-obj.zip': 'Fixture cube OBJ', 'cube.stl': 'Fixture cube STL', 'cube.fbx': 'Fixture cube FBX', 'refs.gltf': 'Fixture leaf with outside names'};
const MB = 1048576;
async function hold(p, btn, ms) { await btn.focus(); await p.keyboard.down('Space'); await p.waitForTimeout(ms); await p.keyboard.up('Space'); }

// a glTF whose geometry is inside (a data: buffer) and whose two pictures are named off this server
function refsGltf() {
  const buf = Buffer.concat([Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1]).buffer)]);
  return JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0, name: 'Leaf'}],
    meshes: [{name: 'Leaf', primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, material: 0}]}],
    materials: [{name: 'Bark', pbrMetallicRoughness: {baseColorTexture: {index: 0}}, normalTexture: {index: 1}}],
    textures: [{source: 0}, {source: 1}], images: [{uri: 'https://example.invalid/evil.png'}, {uri: '../../etc/passwd.png'}],
    buffers: [{byteLength: buf.length, uri: 'data:application/octet-stream;base64,' + buf.toString('base64')}],
    bufferViews: [{buffer: 0, byteOffset: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 24}],
    accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}, {bufferView: 1, componentType: 5126, count: 3, type: 'VEC2'}]});
}
// a ZIP whose one member says it unpacks to 1 GB (central directory and local header); its real bytes are a few
function zipDeclaring(size) {
  const name = Buffer.from('cube.glb'), data = Buffer.from('glTF tiny'), crc = 0;
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18); local.writeUInt32LE(size, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(size, 24); central.writeUInt16LE(name.length, 28);
  const cdOffset = 30 + name.length + data.length, cd = Buffer.concat([central, name]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, name, data, cd, end]);
}

// A ZIP of the given members, each {name, data, deflate, said}: `said` is the size its headers state (default: the real
// size), so a member can state 1000 bytes while its deflate stream unpacks to far more (review, 4.74.0)
function zipOf(members) {
  const locals = [], centrals = []; let at = 0;
  for (const m of members) {
    const name = Buffer.from(m.name), stored = m.deflate ? zlib.deflateRawSync(m.data) : m.data, said = m.said ?? m.data.length;
    const crc = zlib.crc32 ? zlib.crc32(m.data.subarray(0, said)) : 0, method = m.deflate ? 8 : 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(stored.length, 18); local.writeUInt32LE(said, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10); central.writeUInt32LE(crc, 16); central.writeUInt32LE(stored.length, 20); central.writeUInt32LE(said, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(at, 42);
    locals.push(local, name, stored); centrals.push(central, name); at += 30 + name.length + stored.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(members.length, 8); end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...locals, cd, end]);
}

// What a sorter does (docs/mnemosyne-bin.md): drop the files, let them settle, take them in, propose each as a 3D model
function seed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'models-seed-'));
  for (const name of ['cube.glb', 'cube-obj.zip', 'cube.stl', 'cube.fbx']) fs.copyFileSync(path.join(FIX, name), path.join(dir, name));
  fs.writeFileSync(path.join(dir, 'refs.gltf'), refsGltf());
  for (const name of Object.keys(TITLES)) cli('drop', path.join(dir, name), '--device', 'test pc', '--note', 'model fixture');
  const past = new Date(Date.now() - 120000);
  for (const f of fs.readdirSync(path.join(BIN, 'drop'))) fs.utimesSync(path.join(BIN, 'drop', f), past, past);
  const items = cli('list', '--state', 'new').items.filter(i => TITLES[i.name]);
  for (const i of items) cli('propose', i.id, '--action', 'add', '--collection', COLLECTION, '--title', TITLES[i.name], '--kind', 'model',
    '--sorter', 'claude', '--reason', 'A generated test model.');
  return items;
}

// WebGL: as it comes, else SwiftShader; null when neither draws (then the pixel checks are said to be skipped)
async function withWebGL(b) {
  const probe = async br => { const p = await br.newPage(); try { return await p.evaluate(() => { const c = document.createElement('canvas'); return Boolean(c.getContext('webgl2') || c.getContext('webgl')); }); } finally { await p.close(); } };
  if (await probe(b)) return {b, how: 'as it comes'};
  for (const args of [['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], ['--use-gl=swiftshader', '--enable-unsafe-swiftshader']]) {
    const other = await chromium.launch({args});
    if (await probe(other)) return {b: other, how: args.join(' '), own: true};
    await other.close();
  }
  return {b, how: null};
}

const ready = (p, timeout = 30000) => p.waitForFunction(() => window.mnemosyneModel && window.mnemosyneModel.ready, null, {timeout}).then(() => p.evaluate(() => window.mnemosyneModel.ready));
const state = p => p.evaluate(() => window.mnemosyneModel.state());
const moved = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-6);
const red = c => c && c[0] > c[1] + 30, green = c => c && c[1] > c[0] + 30 && c[1] > c[2], blue = c => c && c[2] > c[0] + 30 && c[2] > c[1] + 30;

run(async browser => {
  const items = seed();
  check(items.length === 5 && items.every(i => ({glb: 1, zip: 1, stl: 1, fbx: 1, gltf: 1})[i.format]), 'the sorter CLI took in five model files, each as its own format');
  const gl = await withWebGL(browser), b = gl.b, pixels = Boolean(gl.how);
  console.log(pixels ? `  note WebGL in this browser: ${gl.how}` : '  note this browser has no WebGL, even with SwiftShader: the checks that need pixels are skipped');

  // ---- the owner approves them in the bin, reviews, holds to publish
  const p = await page(b, 1440, 900);
  await p.goto(BASE + 'memory');
  await p.locator('#lib-bin').click();
  const bin = p.locator('#bin');
  for (const name of Object.keys(TITLES)) {
    const card = bin.locator('.bin-item', {hasText: name}).first();
    await card.waitFor();
    if (name === 'cube.glb') check(/Sorter suggests: add to models-fixture as a 3D model: “Fixture cube GLB”/.test(await card.innerText()), 'the bin says "as a 3D model"');
    if (name === 'cube-obj.zip') check(/ZIP with a 3D model/.test(await card.innerText()), 'a ZIP with a model is named so in the bin');
    await card.locator('button', {hasText: 'Approve'}).click();
    await bin.locator('.bin-item', {hasText: name}).filter({hasText: 'Approved'}).first().waitFor({timeout: 5000});
  }
  await p.locator('#bin-review', {hasText: 'Publish approved (5)'}).click();
  await p.locator('#bin-ready', {hasText: 'Ready to publish 5, all searchable now.'}).waitFor({timeout: 15000});
  check(true, 'the review says all five are searchable');
  check(/Fixture leaf with outside names into models-fixture \(refused, never fetched/.test(await p.locator('#bin-plan').innerText()), 'the review says which names were refused');
  await hold(p, p.locator('#bin-hold'), 3400);
  await p.locator('#bin-status', {hasText: 'Published 5.'}).waitFor({timeout: 15000});
  check(true, 'holding Hold to publish publishes them');

  // ---- Browse shelves with 3D models; a model's details offer the previewer and the download, never "Open original PDF"
  await p.locator('.lib-filters summary').click();
  await p.locator('#lib-kind').selectOption('model');
  await p.locator('#lib-browse').click();
  const glbCard = p.locator('#lib-results .lib-result', {hasText: 'Fixture cube GLB'});
  await glbCard.waitFor({timeout: 10000});
  check(/3D model · models-fixture/.test(await glbCard.innerText()), 'Browse shelves with 3D models lists them as "3D model"');
  await glbCard.locator('.lib-source summary').click();
  const preview = glbCard.locator('a', {hasText: 'Preview model'});
  await preview.waitFor({timeout: 5000});
  check(await glbCard.locator('a', {hasText: 'Download the model file'}).count() === 1, 'its details offer Download the model file');
  check(await glbCard.locator('a', {hasText: 'Open original PDF'}).count() === 0, 'and never "Open original PDF" for a model');
  const sources = await p.evaluate(async () => (await (await fetch('api/memory/library/catalog?kind=model')).json()).sources);
  const byTitle = Object.fromEntries(sources.map(s => [s.title, s]));
  check(Object.values(TITLES).every(t => byTitle[t]), 'the catalog holds the five models');
  const link = (name, extra = {}) => BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: byTitle[TITLES[name]].id,
    revision: byTitle[TITLES[name]].revision, format: EXPECTED[name]?.format || 'gltf', title: TITLES[name], ...extra});

  await preview.click();
  await p.waitForURL(/model\.html/);
  let r = await ready(p);
  check(r === (pixels ? 'shown' : 'counts-only'), `Preview model opens the previewer (${r})`);
  let s = await state(p);
  const want = EXPECTED['cube.glb'];
  check(['triangles', 'vertices', 'meshes', 'materials', 'textures', 'bones', 'animations'].every(k => s.counts[k] === want[k]),
    'the GLB\'s counts equal expected.json: ' + JSON.stringify(s.counts));
  check((await p.locator('#counts dd[data-count="triangles"]').textContent()) === '14' && /3\.7 KB|4 KB/.test(await p.locator('#counts').innerText()), 'the counts and the file size are on the page');
  check(s.textures.join() === 'brick,grass' && (await p.locator('#texture-list .tex').count()) === 2, 'both textures are listed: ' + s.textures.join(', '));
  check(/used by Brick/.test(await p.locator('#texture-list .tex').first().innerText()), 'each texture says which material uses it');

  if (pixels) {
    // ---- the keyboard, a drag, Reset view and Home
    const start = s.camera;
    await p.locator('#back').focus(); await p.keyboard.press('Tab');
    check(await p.evaluate(() => document.activeElement.id) === 'view', 'Tab from Back to library reaches the view');
    check(await p.evaluate(() => getComputedStyle(document.activeElement).outlineStyle !== 'none'), 'the focused view shows its ring');
    check(await p.locator('#keys').isVisible() && /arrow keys/.test(await p.locator('#keys').textContent()), 'a visible line says which keys turn it');
    await p.keyboard.press('ArrowRight'); s = await state(p);
    check(moved(start, s.camera), 'ArrowRight turns the camera');
    const turned = s.camera;
    await p.keyboard.press('Shift+ArrowUp'); s = await state(p);
    check(moved(turned, s.camera) && moved([0, 0, 0], s.target), 'Shift + ArrowUp moves the view');
    const d0 = Math.hypot(...s.camera.map((v, i) => v - s.target[i]));
    await p.keyboard.press('+'); s = await state(p);
    check(Math.hypot(...s.camera.map((v, i) => v - s.target[i])) < d0 * 0.9, '+ zooms in');
    await p.keyboard.press('Home'); s = await state(p);
    check(!moved(start, s.camera), 'Home puts the view back');
    const box = await p.locator('#view').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down();
    await p.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, {steps: 8}); await p.mouse.up();
    s = await state(p);
    check(moved(start, s.camera), 'a mouse drag turns the camera');
    await p.locator('#reset').click(); s = await state(p);
    check(!moved(start, s.camera), 'Reset view puts it back');
    // ---- wireframe and light
    await p.locator('#wire').click(); s = await state(p);
    check(s.wireframe && (await p.locator('#wire').textContent()) === 'Hide wireframe', 'Show wireframe draws the wireframe and says Hide wireframe');
    await p.locator('#wire').click();
    await p.locator('#light').click(); s = await state(p);
    check(s.plainLight && (await p.locator('#light').textContent()) === 'Use studio light', 'Use plain light switches to flat light and says Use studio light');
    await p.locator('#light').click();
    await p.waitForTimeout(100);

    // ---- swap a texture (another of the model's, then a picture from this device) and put it back; nothing is sent
    const sent = []; p.on('request', q => { if (!/^blob:/.test(q.url())) sent.push(q.url()); });     // a blob: is this page's own, read here (4.74.7)
    const before = await p.evaluate(() => window.mnemosyneModel.sample());
    check(red(before), 'the cube shows its red brick texture: ' + before);
    const brick = p.locator('#texture-list .tex').first();
    await brick.locator('select').selectOption('1');
    await brick.locator('button', {hasText: 'Swap texture'}).click();
    await p.waitForTimeout(100);
    const swapped = await p.evaluate(() => window.mnemosyneModel.sample());
    check(green(swapped) && (await state(p)).swapped.join() === 'brick', 'Swap texture with grass makes the cube green: ' + swapped);
    await brick.locator('button', {hasText: 'Put back'}).click(); await p.waitForTimeout(100);
    check(red(await p.evaluate(() => window.mnemosyneModel.sample())) && !(await state(p)).swapped.length, 'Put back brings the brick back');
    await brick.locator('select').selectOption('file');
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), brick.locator('button', {hasText: 'Swap texture'}).click()]);
    await chooser.setFiles(path.join(FIX, 'blue.png'));
    await p.waitForFunction(() => window.mnemosyneModel.state().swapped.length === 1);
    await p.waitForTimeout(100);
    check(blue(await p.evaluate(() => window.mnemosyneModel.sample())), 'a picture from this device swaps in (blue)');
    await brick.locator('button', {hasText: 'Put back'}).click(); await p.waitForTimeout(100);
    check(red(await p.evaluate(() => window.mnemosyneModel.sample())), 'Put back restores the brick again');
    check(sent.length === 0, 'swapping sent no request' + (sent.length ? ': ' + sent.join(' ') : ''));
  }

  // ---- Keep on this device; open it again with the network refused for the file; the Library's line; Remove
  await p.locator('#keep').click();
  await p.locator('#keep-say', {hasText: 'Kept on this device'}).waitFor({timeout: 5000});
  check((await p.locator('#keep').textContent()) === 'Remove from this device', 'Keep on this device keeps it and offers Remove from this device');
  check(/1 model kept/.test(await p.locator('#kept-say').textContent()) && /Fixture cube GLB/.test(await p.locator('#kept-list').innerText()), 'the list of kept models shows it with its size');
  await p.route(/original\.model/, q => q.abort());
  await p.reload(); r = await ready(p);
  s = await state(p);
  check(s.fromDevice && r !== 'refused' && s.counts?.triangles === 14, 'with the file refused by the network, it opens from this device');
  await p.route(/library\/source/, q => q.fulfill({status: 503, body: ''}));
  await p.reload(); r = await ready(p); s = await state(p);
  check(s.fromDevice && r !== 'refused' && s.counts?.triangles === 14, 'with the library not answering too, the copy opens: it matches the SHA-256 it was kept with');
  await p.unroute(/library\/source/);
  await p.unroute(/original\.model/);
  const previewer = p.url();                                   // the Library, in the same browser profile (its Cache Storage)
  await p.goto(BASE + 'memory');
  await p.locator('.lib-kept').waitFor({timeout: 5000});
  check(/^See models kept on this device/.test(await p.locator('.lib-kept').innerText()) && /1 model kept here/.test(await p.locator('.lib-kept').innerText()), 'the Library says "See models kept on this device" when it keeps one');
  await p.goto(previewer); await ready(p);
  await p.locator('#keep').click();
  await p.locator('#keep-say', {hasText: 'Removed from this device.'}).waitFor({timeout: 5000});
  check(/No models are kept/.test(await p.locator('#kept-say').textContent()), 'Remove takes it away and the list says none are kept');
  // storage full: the browser refuses with QuotaExceededError, and nothing is half-kept
  await p.evaluate(() => { Cache.prototype.put = () => Promise.reject(new DOMException('full', 'QuotaExceededError')); });
  await p.locator('#keep').click();
  await p.locator('#keep-say', {hasText: "This device's storage is full"}).waitFor({timeout: 5000});
  check(await p.evaluate(async () => (await (await caches.open('mnemosyne-models-v1')).keys()).length) === 0 && (await p.locator('#keep').textContent()) === 'Keep on this device',
    'storage full is said plainly and nothing is kept');
  check(!p.errors.length, 'no page errors in the previewer' + (p.errors.length ? ': ' + p.errors.join(' | ') : ''));

  // ---- a kept copy that changed, or cannot be checked, never opens unchecked (review, 4.74.0)
  {
    const q = await page(b, 1440, 900), cache = 'mnemosyne-models-v1';
    await q.goto(link('cube.glb')); await ready(q);
    await q.locator('#keep').click(); await q.locator('#keep-say', {hasText: 'Kept on this device'}).waitFor({timeout: 5000});
    const kept = await q.evaluate(async c => { const r = await (await caches.open(c)).match((await (await caches.open(c)).keys())[0]); return r.headers.get('X-Kept-Sha256'); }, cache);
    check(/^[a-f0-9]{64}$/.test(kept || ''), 'a kept copy carries the SHA-256 it was kept with');
    // flip: one byte changed, its record kept; drop: its record removed; resign: changed and recorded as changed
    const alter = how => q.evaluate(async ([c, how]) => {
      const box = await caches.open(c), [req] = await box.keys(), res = await box.match(req), bytes = new Uint8Array(await res.arrayBuffer());
      const headers = new Headers(res.headers);
      if (how === 'drop') headers.delete('X-Kept-Sha256'); else bytes[bytes.length - 1] ^= 0xff;
      if (how === 'resign') headers.set('X-Kept-Sha256', [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join(''));
      await box.put(req, new Response(bytes, {headers}));
    }, [cache, how]);
    const keptCount = () => q.evaluate(async c => (await (await caches.open(c)).keys()).length, cache);
    const down = async () => { await q.route(/library\/source/, x => x.fulfill({status: 503, body: ''})); await q.route(/original\.model/, x => x.abort()); };
    const up = async () => { await q.unroute(/library\/source/); await q.unroute(/original\.model/); };
    await alter('flip'); await down();
    await q.reload(); let got = await ready(q);
    check(got === 'refused' && /had changed since it was kept, so it was removed/.test(await q.locator('#say').textContent()) && await keptCount() === 0,
      'a changed copy with the library away is not opened, is removed, and says so');
    check(await q.locator('#say a', {hasText: 'Back to library'}).count() === 1, 'and offers Back to library');
    await up(); await q.reload(); await ready(q);
    await q.locator('#keep').click(); await q.locator('#keep-say', {hasText: 'Kept on this device'}).waitFor({timeout: 5000});
    await alter('drop'); await down();
    await q.reload(); got = await ready(q);
    check(got === 'refused' && /cannot be checked while the library does not answer/.test(await q.locator('#say').textContent()) && await keptCount() === 1,
      'a copy without its SHA-256 and the library away is not opened, and is kept for later');
    await up(); await q.reload(); got = await ready(q);
    check(got !== 'refused' && (await state(q)).fromDevice, 'with the library back, that copy is checked against the library and opens');
    await alter('resign');
    await q.reload(); got = await ready(q); const st = await state(q);
    check(got !== 'refused' && !st.fromDevice && !st.kept && await keptCount() === 0, 'a copy the library disagrees with is removed and the model downloaded again');
    check(!q.errors.length, 'no page errors with changed copies' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  // ---- the other formats' counts
  for (const name of ['cube-obj.zip', 'cube.stl', 'cube.fbx']) {
    const q = await page(b, 1440, 900);
    await q.goto(link(name)); const got = await ready(q), c = (await state(q)).counts, w = EXPECTED[name];
    check(['triangles', 'vertices', 'meshes', 'materials', 'textures', 'bones', 'animations'].every(k => c?.[k] === w[k]), `${name}: counts equal expected.json (${got}): ${JSON.stringify(c)}`);
    if (name === 'cube-obj.zip') {
      check(/OBJ in a ZIP/.test(await q.locator('#counts').innerText()) && /in 3 files/.test(await q.locator('#counts').innerText()), 'the ZIP says OBJ in a ZIP, unpacked size and files');
      if (pixels) check(red(await q.evaluate(() => window.mnemosyneModel.sample())), 'the OBJ shows its brick texture from inside the ZIP');
    }
    check(!q.errors.length, `${name}: no page errors` + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  // ---- counts that mean the same in every format (review, 4.74.0): a glTF mesh of three primitives is one mesh; a
  // texture that was refused is not counted; OBJ, STL and FBX say their vertices are counted as drawn
  {
    const q = await page(b, 1440, 900), fake = '3'.repeat(64);
    const open = async (format, body) => {
      await q.unroute(/original\.model/); await q.route(/original\.model/, x => x.fulfill({status: 200, body}));
      await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format})); await ready(q);
      return state(q);
    };
    const tri = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer);
    const three = JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
      meshes: [{name: 'Parts', primitives: [0, 1, 2].map(() => ({attributes: {POSITION: 0}}))}],
      buffers: [{byteLength: tri.length, uri: 'data:application/octet-stream;base64,' + tri.toString('base64')}],
      bufferViews: [{buffer: 0, byteLength: tri.length}], accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}]});
    let st = await open('gltf', three);
    check(st.counts?.meshes === 1 && st.counts?.triangles === 3, `a glTF mesh of three primitives counts as one mesh (${JSON.stringify(st.counts)})`);
    check(await q.locator('#count-note').isHidden(), 'a glTF says nothing about drawn vertices');
    const obj = 'mtllib m.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl Wood\nf 1/1 2/2 3/3\n';
    st = await open('zip', zipOf([{name: 'leaf.obj', data: Buffer.from(obj)}, {name: 'm.mtl', data: Buffer.from('newmtl Wood\nmap_Kd C:/x/wood.png\n')}]));
    check(st.refused.includes('C:/x/wood.png') && st.counts?.textures === 0, `a refused texture is listed, not counted (${st.counts?.textures})`);
    check(/OBJ models load with three vertices for each triangle/.test(await q.locator('#count-note').textContent()) && await q.locator('#count-note').isVisible(),
      'an OBJ says its vertices are counted as drawn');
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  // ---- a model that names files off this server: listed as refused, never requested
  {
    const q = await page(b, 1440, 900), asked = [];
    q.on('request', x => asked.push(x.url()));
    await q.goto(link('refs.gltf', {format: 'gltf'})); await ready(q);
    const st = await state(q);
    check(st.refused.includes('https://example.invalid/evil.png') && st.refused.includes('../../etc/passwd.png'), 'outside names are refused: ' + st.refused.join(', '));
    check(!asked.some(u => /example\.invalid|passwd/.test(u)), 'and never requested');
    check(/Refused, never fetched/.test(await q.locator('#note-list').innerText()), 'the page lists them under "Files it names"');
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  // ---- too big for the previewer: a 41 MB answer, and a ZIP that would unpack to 1 GB
  {
    const q = await page(b, 1440, 900), fake = '1'.repeat(64);
    await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'model/gltf-binary', 'Content-Length': String(41 * MB)}, body: Buffer.alloc(41 * MB)}));
    await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'glb'}));
    check(await ready(q) === 'refused' && /41\.0 MB.*up to 40 MB/.test(await q.locator('#say').textContent()), 'a 41 MB model is refused with its size');
    check(await q.locator('#say a', {hasText: 'Download the model file'}).count() === 1, 'and the download is offered instead');
    await q.unroute(/original\.model/);
    await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/zip'}, body: zipDeclaring(1024 * MB)}));
    await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'zip'}));
    check(await ready(q) === 'refused' && /more than 160 MB/.test(await q.locator('#say').textContent()), 'a ZIP declaring 1 GB is refused before it is unpacked');
    // a ZIP bomb with an honest-looking size: a.png states 1000 bytes and unpacks to 256 MB; unpacking stops past 1000
    const glb = fs.readFileSync(path.join(FIX, 'cube.glb'));
    const bomb = zipOf([{name: 'cube.glb', data: glb, deflate: true}, {name: 'a.png', data: Buffer.alloc(256 * MB), deflate: true, said: 1000}]);
    await q.unroute(/original\.model/);
    await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/zip'}, body: bomb}));
    const t0 = Date.now();
    await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'zip'}));
    const bombed = await ready(q), took = Date.now() - t0;
    check(bombed === 'refused' && /unpacks to more than it says \(a\.png\)/.test(await q.locator('#say').textContent()),
      `a member unpacking past its stated size is refused (${bomb.length} bytes, 256 MB inside, ${took} ms)`);
    check(took < 4000, `and the page stays responsive: refused in ${took} ms`);
    // review (4.74.0): a binary FBX whose compressed array unpacks to far more than it says, and one whose arrays together
    // say more than 160 MB, are refused before FBXLoader unpacks them (a 1 MB file unpacking to 1 GB held the page 7 s)
    const fbxWith = (n, packed) => {
      const zlib = require('zlib'), z = zlib.deflateSync(packed), name = Buffer.from('Vertices');
      const prop = Buffer.concat([Buffer.from('d'), Buffer.from(new Uint32Array([n, 1, z.length]).buffer), z]);
      const head = Buffer.concat([Buffer.from('Kaydara FBX Binary  \0'), Buffer.from([0x1a, 0]), Buffer.from(new Uint32Array([7400]).buffer)]);
      const start = head.length, close = start + 13 + name.length + prop.length;
      const node = Buffer.concat([Buffer.from(new Uint32Array([close, 1, prop.length]).buffer), Buffer.from([name.length]), name, prop]);
      return Buffer.concat([head, node, Buffer.alloc(13), Buffer.alloc(176)]);       // and room for the footer FBXLoader stops at
    };
    for (const [what, body, said] of [['unpacks past what it says', fbxWith(8, Buffer.alloc(512 * MB)), /unpacks to more than it says, or is damaged/],
                                       ['says more than 160 MB', fbxWith(25 * 1024 * 1024, Buffer.alloc(8)), /more than 160 MB/]]) {
      await q.unroute(/original\.model/);
      await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/octet-stream'}, body}));
      const t1 = Date.now();
      await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'fbx'}));
      const got = await ready(q), t = Date.now() - t1;
      check(got === 'refused' && said.test(await q.locator('#say').textContent()) && t < 4000,
        `an FBX whose compressed array ${what} is refused before it is unpacked (${body.length} bytes, ${t} ms): ${await q.locator('#say').textContent()}`);
    }
    // review (4.74.0): one mtllib line of very many names does not hold the page, and the notes list at most 100 of them
    const tri = 'v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n', libs = Array.from({length: 2000000}, (_, i) => i.toString(16) + '.mtl').join(' ');
    await q.unroute(/original\.model/);
    await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'text/plain'}, body: tri + 'mtllib ' + libs + '\n'}));
    const t2 = Date.now();
    await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'obj'}));
    const lined = await ready(q), t3 = Date.now() - t2, notes = await q.locator('#note-list').innerText().catch(() => '');
    check(lined !== 'refused' && t3 < 4000 && /, and \d+ more\./.test(notes) === false && notes.split(', ').length <= 101,
      `an OBJ with one mtllib line of 2 million names opens in ${t3} ms and lists at most 100 (${notes.length} characters of notes)`);
    // review (4.74.0): each of these is refused quickly, and a binary FBX whose arrays are compressed, as every exporter
    // writes them, opens (the check read raw DEFLATE, so every such file was refused as damaged)
    const {fbx, mesh, triangle} = require('./fbx-binary');
    const serve = async (format, body, wait) => {
      await q.unroute(/original\.model/); await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/octet-stream'}, body}));
      const t = Date.now();
      await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format}));
      return {got: await ready(q, wait), t: Date.now() - t, said: await q.locator('#say').textContent()};
    };
    let r = await serve('fbx', triangle());
    const tri3 = await state(q);
    check(r.got !== 'refused' && tri3.counts?.triangles === 1, `a binary FBX with compressed arrays opens (${r.got}, ${JSON.stringify(tri3.counts)}): ${r.said}`);
    const tiny = Array.from({length: 30000}, () => ['i', [0], true]);
    r = await serve('fbx', fbx([['Objects', [], [['Geometry', tiny, []]]]]));
    check(r.got === 'refused' && /more than 25,000 packed parts/.test(r.said) && r.t < 4000, `an FBX of 30,000 tiny compressed arrays is refused in ${r.t} ms: ${r.said}`);
    const counted = n => JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
      meshes: [{primitives: [{attributes: {POSITION: 0}}]}], accessors: [{componentType: 5126, count: n, type: 'VEC3'}]});
    r = await serve('gltf', counted(5e8));
    check(r.got === 'refused' && /more than 160 MB of geometry/.test(r.said) && r.t < 4000, `a glTF accessor of 500 million empty vertices is refused in ${r.t} ms: ${r.said}`);
    r = await serve('zip', zipOf([{name: 'm.obj', data: Buffer.concat([Buffer.from('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n'), Buffer.alloc(100 * MB, 10)]), deflate: true}]));
    check(r.got === 'refused' && /too large for the previewer once unpacked/.test(r.said) && r.t < 4000, `a ZIP of an OBJ of 100 million empty lines is refused in ${r.t} ms: ${r.said}`);
    // review 3 (4.74.0): an ASCII STL is read in one pass (STLLoader's took 34 s on 655 KB); a glTF count as a string, one
    // MTL named 100 times, one face of millions of corners, a polygon of millions of indices, 20,001 glTF nodes and
    // 10,001 materials are each refused or opened within seconds
    const facet = (a, b, c) => `facet normal 0 0 1\n outer loop\n  vertex ${a}\n  vertex ${b}\n  vertex ${c}\n endloop\nendfacet\n`;
    r = await serve('stl', 'solid two\n' + facet('0 0 0', '1 0 0', '0 1 0') + facet('1 0 0', '1 1 0', '0 1 0') + 'endsolid two\n');
    const two = await state(q);
    check(r.got !== 'refused' && two.counts?.triangles === 2, `an ASCII STL opens with its triangles (${JSON.stringify(two.counts)})`);
    r = await serve('stl', 'solid x\n' + 'facet '.repeat(110000) + 'endsolid\n');
    check(r.got !== 'loading' && r.t < 4000, `an ASCII STL of 110,000 unclosed facets is read in ${r.t} ms (${r.got})`);
    r = await serve('gltf', counted('150000000'));
    check(r.got === 'refused' && r.t < 4000, `a glTF count written as a string is refused in ${r.t} ms: ${r.said}`);
    const tri4 = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';
    r = await serve('zip', zipOf([{name: 'a.obj', data: Buffer.from('mtllib ' + 'a.mtl '.repeat(100) + '\n' + tri4 + 'f 1 2 3\n'), deflate: true},
      {name: 'a.mtl', data: Buffer.from('newmtl A\n' + 'Kd 0.5 0.5 0.5\n'.repeat(2000000)), deflate: true}]));
    check(r.got !== 'refused' && r.t < 8000, `one 30 MB MTL named 100 times is parsed once: ${r.t} ms (${r.got})`);
    r = await serve('obj', tri4 + 'f ' + '1 '.repeat(7000000) + '\n');
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 6000, `an OBJ face of 7 million corners is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', fbx([['Objects', [], [['Geometry', [['L', 1], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']], [['PolygonVertexIndex', [['i', new Array(9000000).fill(0), true]]]]]]]]));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 4000, `an FBX polygon of 9 million indices is refused in ${r.t} ms: ${r.said}`);
    r = await serve('gltf', JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: Array.from({length: 20001}, () => ({}))}));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `a glTF of 20,001 nodes is refused in ${r.t} ms: ${r.said}`);
    r = await serve('gltf', JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
      meshes: [{primitives: Array.from({length: 20001}, () => ({attributes: {}}))}]}));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `a glTF mesh of 20,001 primitives is refused in ${r.t} ms (review 4): ${r.said}`);
    // 4.74.1: faces are counted as OBJLoader reads them (joined with \\, written "f1", split by \\v), an OBJ of more than
    // 20,000 objects, a degenerate FBX polygon (binary or text) and a text FBX of 9 million indices are refused quickly;
    // an ASCII STL in capitals after spaces or a byte order mark opens; a glTF texture is labelled as the card names it
    for (const [what, body] of [['joined with \\', tri4 + 'f 1 2 3 \\\n' + '1 '.repeat(7000000) + '\n'], ['written f1', tri4 + 'f1 ' + '1 '.repeat(7000000) + '\n'],
                                ['split by \\v', tri4 + 'f ' + '1\v'.repeat(7000000) + '\n']]) {
      r = await serve('obj', body);
      check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 8000, `an OBJ face of 7 million corners ${what} is refused in ${r.t} ms: ${r.said}`);
    }
    r = await serve('obj', tri4 + 'o part\nf 1 2 3\n'.repeat(20001));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `an OBJ of 20,001 objects is refused in ${r.t} ms: ${r.said}`);
    const ring = n => Array.from({length: n}, (_, i) => i === n - 1 ? -(i % 3) - 1 : i % 3);
    r = await serve('fbx', mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], ring(20000)));
    check(r.got === 'refused' && /too many corners/.test(r.said) && r.t < 4000, `a binary FBX polygon of 20,000 corners is refused in ${r.t} ms: ${r.said}`);
    const textFbx = (idx, v = [0, 0, 0, 1, 0, 0, 0, 1, 0]) => '; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n}\n' +
      'GlobalSettings:  {\n\tVersion: 1000\n\tProperties70:  {\n\t}\n}\nObjects:  {\n\tGeometry: 1, "Geometry::G", "Mesh" {\n' +
      '\t\tVertices: *' + v.length + ' {\n\t\t\ta: ' + v.join(',') + '\n\t\t}\n\t\tPolygonVertexIndex: *' + idx.length + ' {\n\t\t\ta: ' + idx.join(',') + '\n\t\t}\n\t}\n' +
      '\tModel: 2, "Model::G", "Mesh" {\n\t\tVersion: 232\n\t}\n}\nConnections:  {\n\tC: "OO",1,2\n\tC: "OO",2,0\n}\n';
    r = await serve('fbx', textFbx([0, 1, 2, 3, -5], [0, 0, 0, 1, 0, 0, 1, 1, 0, 0.5, 1.5, 0, 0, 1, 0]));
    const text5 = await state(q);
    check(r.got !== 'refused' && text5.counts?.triangles === 3, `an honest pentagon in a text FBX opens as 3 triangles (${r.got}, ${JSON.stringify(text5.counts)}): ${r.said}`);
    r = await serve('fbx', textFbx(ring(20000)));
    check(r.got === 'refused' && /too many corners/.test(r.said) && r.t < 4000, `a text FBX polygon of 20,000 corners is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', textFbx(Array.from({length: 3000000}, () => [0, 1, -3]).flat()));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 6000, `a text FBX of 9 million indices is refused in ${r.t} ms: ${r.said}`);
    // review (4.74.1): Blender's "Material Groups" OBJ (an o and a g per object) opens; 100,001 empty o/g lines are
    // refused; an honest convex FBX polygon of 20,000 corners opens; a degenerate one is refused when its array has
    // encoding flag 2 (unpacked as compressed) or a comment before its "a:", and so are 9 million indices written that way
    const blender = Array.from({length: 10001}, (_, i) => `o Part${i}\ng Part${i}_Mat\nf 1 2 3\n`).join('');
    r = await serve('obj', tri4 + blender, 90000);         // 10,001 meshes drawn in software: 23 s on a CI runner, 36 s once
    const groups = await state(q);
    check(r.got !== 'refused' && groups.counts?.triangles === 10001, `an OBJ of 10,001 objects written with material groups opens (${r.got}, ${JSON.stringify(groups.counts)}): ${r.said}`);
    r = await serve('obj', 'g part\n'.repeat(100001) + tri4 + 'f 1 2 3\n');
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `an OBJ of 100,001 group lines is refused in ${r.t} ms: ${r.said}`);
    const circle = Array.from({length: 20000}, (_, i) => [Math.cos(2 * Math.PI * i / 20000), Math.sin(2 * Math.PI * i / 20000), 0]).flat();
    r = await serve('fbx', mesh(circle, Array.from({length: 20000}, (_, i) => i === 19999 ? -20000 : i)));
    const round = await state(q);
    check(r.got !== 'refused' && round.counts?.triangles === 19998, `an honest convex FBX polygon of 20,000 corners opens (${r.got}, ${JSON.stringify(round.counts)}, ${r.t} ms): ${r.said}`);
    r = await serve('fbx', mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], ring(20000), 2));
    check(r.got === 'refused' && /too many corners/.test(r.said) && r.t < 4000, `a degenerate FBX polygon packed with encoding flag 2 is refused in ${r.t} ms: ${r.said}`);
    const noted = idx => textFbx(idx).replace('PolygonVertexIndex: *' + idx.length + ' {\n', '$&\t\t\t; written by hand\n');
    r = await serve('fbx', noted(ring(20000)));
    check(r.got === 'refused' && /too many corners/.test(r.said) && r.t < 4000, `a text FBX polygon of 20,000 corners after a comment is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', noted(Array.from({length: 3000000}, () => [0, 1, -3]).flat()));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 6000, `a text FBX of 9 million indices after a comment is refused in ${r.t} ms: ${r.said}`);
    // review 2 (4.74.1): a large polygon is cut only when strictly convex (a straight run of 20,000 corners took 4.4 s in
    // earcut; a cone whose far corner crowds the rest is cut as a fan); a null record no longer hides an array; morph
    // channels, Models, NURBS curves and OBJ material groups are counted as FBXLoader and OBJLoader build them
    const polygon = pts => mesh(pts.flat(), pts.map((_, i) => i === pts.length - 1 ? -(i + 1) : i));
    r = await serve('fbx', polygon([...Array.from({length: 19999}, (_, i) => [i / 20000, 0, 0]), [0.5, 1, 0]]));
    const straight = await state(q);
    check(r.got !== 'refused' && straight.counts?.triangles === 19998 && r.t < 10000, `an FBX polygon of 20,000 corners, most in a straight line, opens as a fan in ${r.t} ms (${JSON.stringify(straight.counts)}): ${r.said}`);
    const side = (a, b, n) => Array.from({length: n}, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, 0]);
    const quad = [[0, 0], [3.7, 1.3], [2.9, 4.1], [-0.6, 3.3]];
    r = await serve('fbx', polygon(quad.flatMap((p, i) => side(p, quad[(i + 1) % 4], 1000))));
    const slanted = await state(q);
    check(r.got !== 'refused' && slanted.counts?.triangles === 3998 && r.t < 10000, `a slanted quad of 4,000 corners along its edges opens as a fan (${JSON.stringify(slanted.counts)}): ${r.said}`);
    const N = 2048, star = Array.from({length: N}, (_, i) => (i * (N / 2 - 1)) % N); star[N - 1] = -(star[N - 1] + 1);
    r = await serve('fbx', mesh(Array.from({length: N}, (_, i) => [Math.cos(2 * Math.PI * i / N), Math.sin(2 * Math.PI * i / N), 0]).flat(), star));
    check(r.got === 'refused' && /too many corners/.test(r.said) && r.t < 4000, `an FBX star polygon of 2,048 corners is refused in ${r.t} ms (review 3: earcut took 10 s): ${r.said}`);
    r = await serve('fbx', polygon([[1e6, 0, 0], ...Array.from({length: 19999}, (_, i) => { const a = Math.PI / 2 + Math.PI * i / 19998; return [Math.cos(a), Math.sin(a), 0]; })]));
    const cone = await state(q);
    check(r.got !== 'refused' && cone.counts?.triangles === 19998 && r.t < 10000, `a convex FBX cone of 20,000 corners opens as a fan in ${r.t} ms (${JSON.stringify(cone.counts)}): ${r.said}`);
    const scene = (objects, links) => fbx([['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]], ['Objects', [], objects],
      ['Connections', [], links.map(ends => ['C', [['S', 'OO'], ...ends.map(e => typeof e === 'number' ? ['L', e] : e)]])]]);
    const geometry = (idx, extra = []) => ['Geometry', [['L', 1], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']],
      [['Vertices', [['d', [0, 0, 0, 1, 0, 0, 0, 1, 0], true]]], ...extra, ['PolygonVertexIndex', [['i', idx, true]]]]];
    const model = (id, type = 'Mesh') => ['Model', [['L', id], ['S', 'M\0\x01Model'], ['S', type]], [['Version', [['I', 232]]]]];
    const nulled = scene([geometry(Array.from({length: 3000000}, () => [0, 1, -3]).flat(), [['ZZZZZZZZZZZZZ', [], []]]), model(2)], [[1, 2], [2, 0]]);
    const at = nulled.indexOf('ZZZZZZZZZZZZZ') - 13; nulled.fill(0, at, at + 26);          // two null records before the indices
    r = await serve('fbx', nulled);
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 4000, `an FBX of 9 million indices after a null record is refused in ${r.t} ms: ${r.said}`);
    const morphed = (triangles, shapes, id = n => ['L', n]) => {
      const objects = [geometry(Array.from({length: triangles}, () => [0, 1, -3]).flat()), model(2),
        ['Deformer', [['L', 100], ['S', 'C\0\x01SubDeformer'], ['S', 'BlendShapeChannel']], [['DeformPercent', [['D', 0]]], ['FullWeights', [['d', [100], false]]]]],
        ['Geometry', [['L', 200], ['S', 'S\0\x01Geometry'], ['S', 'Shape']], [['Indexes', [['i', [0], false]]], ['Vertices', [['d', [0, 0, 1], false]]]]]];
      const links = [[1, 2], [2, 0], [200, 100]];
      for (let i = 0; i < shapes; i++) {
        objects.push(['Deformer', [id(10 + i), ['S', 'B\0\x01Deformer'], ['S', 'BlendShape']], [['Version', [['I', 100]]]]]);
        links.push([id(10 + i), 1], [100, 10 + i]);                                       // FBXLoader finds a BlendShape's channels at parseInt(id)
      }
      return scene(objects, links);
    };
    r = await serve('fbx', morphed(300000, 9));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 4000, `an FBX of 900,000 indices rebuilt by 9 morph targets is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', morphed(300000, 9, n => ['D', n + 0.5]));
    check(r.got === 'refused' && /could not be opened/.test(r.said) && r.t < 4000, `the same with BlendShape ids written 10.5 (FBXLoader links them as 10) is refused as damaged in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', morphed(300000, 9, n => ['D', 1e21 + n * 131072]));
    check(r.got === 'refused' && /could not be opened/.test(r.said) && r.t < 4000, `the same with BlendShape ids of 1e21 and more (String writes 1e+21) is refused as damaged in ${r.t} ms: ${r.said}`);
    const rebuilt = [geometry([]), model(2), ['Deformer', [['L', 10], ['S', 'B\0\x01Deformer'], ['S', 'BlendShape']], [['Version', [['I', 100]]]]]];
    const relinks = [[1, 2], [2, 0]];
    for (let j = 0; j < 150; j++) relinks.push([10, 1, ['S', 'p' + j]]);      // each names another property: not an exact repeat (4.74.7)
    for (let j = 0; j < 150; j++) {
      rebuilt.push(['Deformer', [['L', 1000 + j], ['S', 'C\0\x01SubDeformer'], ['S', 'BlendShapeChannel']], [['DeformPercent', [['D', 0]]], ['FullWeights', [['d', [100], false]]]]]);
      relinks.push([1000 + j, 10]);
    }
    r = await serve('fbx', scene(rebuilt, relinks));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 4000, `an empty FBX geometry rebuilt 22,500 times by its morphs is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', morphed(1000, 5));
    const morphs = await state(q);
    check(r.got !== 'refused' && morphs.counts?.triangles === 1000, `an FBX with 5 morph targets opens (${r.got}, ${JSON.stringify(morphs.counts)}): ${r.said}`);
    r = await serve('fbx', scene([['Geometry', [['L', 1], ['S', 'N\0\x01Geometry'], ['S', 'NurbsCurve']], [['Order', [['I', 1001]]], ['Form', [['S', 'Open']]],
      ['Points', [['d', Array.from({length: 1001}, (_, i) => [Math.cos(i), Math.sin(i), 0, 1]).flat(), true]]], ['KnotVector', [['d', Array.from({length: 2002}, (_, i) => i), true]]]]],
      model(2, 'NurbsCurve')], [[1, 2], [2, 0]]));
    check(r.got === 'refused' && /curves too detailed/.test(r.said) && r.t < 4000, `an FBX curve of order 1001 is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', scene([['Geometry', [['L', 1], ['S', 'N\0\x01Geometry'], ['S', 'NurbsCurve']], [['Order', [['S', ' '.repeat(70) + '1001']]],
      ['Points', [['d', [0, 0, 0, 1, 1, 0, 0, 1], true]]], ['KnotVector', [['d', [0, 1, 2], true]]]]], model(2, 'NurbsCurve')], [[1, 2], [2, 0]]));
    check(r.got === 'refused' && /curves too detailed/.test(r.said) && r.t < 4000, `an FBX curve order written after 70 spaces is refused in ${r.t} ms: ${r.said}`);
    const lying = mesh([0, 0, 0, 1, 0, 0, 0, 1, 0], [0, 1, -3], false), list = lying.indexOf('PolygonVertexIndex') + 18;
    lying.writeUInt32LE(0, list + 9);                                                           // says it holds 0 bytes
    r = await serve('fbx', lying);
    check(r.got === 'refused' && r.t < 4000, `an FBX whose unpacked array says another length than it holds is refused (FBXLoader would read on from elsewhere): ${r.said}`);
    r = await serve('fbx', scene([geometry([0, 1, -3]), ...Array.from({length: 20001}, (_, i) => model(10 + i))],
      Array.from({length: 20001}, (_, i) => [[1, 10 + i], [10 + i, 0]]).flat()));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `an FBX of 20,001 Models is refused in ${r.t} ms: ${r.said}`);
    r = await serve('obj', tri4 + 'o part\n' + Array.from({length: 20001}, (_, i) => `usemtl m${i % 2}\nf 1 2 3\n`).join(''));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 4000, `an OBJ of 20,001 material groups is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', mesh([0, 0, 0, 1, 0, 0, 1, 1, 0, 0.5, 1.5, 0, 0, 1, 0], [0, 1, 2, 3, -5]));
    const five = await state(q);
    check(r.got !== 'refused' && five.counts?.triangles === 3, `an honest pentagon in a binary FBX opens as 3 triangles (${JSON.stringify(five.counts)})`);
    // 4.74.2: an FBX is read first in a worker that is stopped after 20 s on this device (FBXLoader's own cost paths:
    // skin clusters, skeleton binding, animation curves), and a model of more than 20,000 draws (material groups) is refused
    const {skinned, striped} = require('./fbx-binary');
    await q.addInitScript(() => { let last = performance.now(); window.longestPause = 0;          // the page's longest pause while it waits
      setInterval(() => { const now = performance.now(); window.longestPause = Math.max(window.longestPause, now - last); last = now; }, 20); });
    r = await serve('fbx', skinned(200000, 200000), 60000);
    check(r.got === 'refused' && /takes too long to read \(more than 20 seconds on this device\)/.test(r.said) && r.t < 26000,
      `an FBX whose skin FBXLoader takes 16 times what 50,000 links took (under 6 s on a fast CI runner, 23 s here) is stopped and refused in ${r.t} ms: ${r.said}`);
    const pause = await q.evaluate(() => window.longestPause);
    check(pause < 1000, `and the page itself never paused for 1 s while the worker read it (longest ${Math.round(pause)} ms)`);
    check(await q.locator('#say').isVisible() && await q.locator('#say a[download]').count() === 1, 'the refusal is said on the page, with the download link');
    r = await serve('fbx', skinned(1, 10));
    const skin = await state(q);
    check(r.got !== 'refused' && skin.counts?.triangles === 1 && skin.counts?.bones === 1, `a small skinned FBX opens with its bone (${r.got}, ${JSON.stringify(skin.counts)}): ${r.said}`);
    {
      const z = await page(b, 1440, 900);
      await z.addInitScript(() => { delete window.Worker; });
      await z.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/octet-stream'}, body: skinned(1, 10)}));
      await z.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'fbx'}));
      const got = await ready(z), noWorker = await state(z);
      check(got !== 'refused' && noWorker.counts?.triangles === 1, `a browser without workers still opens an FBX, read as before (${got}, ${JSON.stringify(noWorker.counts)})`);
      await z.close();
    }
    // 4.74.2, tested with real files: animation clips come back from the worker's read and are counted, one for each
    // AnimationStack (Blender writes one per action, Maya one per take; a 10 MB Blender rig of 200 bones and two clips
    // of 1,000 frames read in 2.5 s on a cloud runner)
    const {animated} = require('./fbx-binary');
    r = await serve('fbx', animated(['Walk', 'Wave']));
    const clips = await state(q);
    check(r.got !== 'refused' && clips.counts?.animations === 2 && clips.counts?.bones === 1 && clips.counts?.triangles === 1,
      `a skinned FBX with two animation clips opens and counts them (${r.got}, ${JSON.stringify(clips.counts)}): ${r.said}`);
    check(/Animations\s*2/.test(await q.locator('#counts').innerText()), 'the counts say Animations 2');
    r = await serve('fbx', animated(['Spin'], 3000));
    const spin = await state(q);
    check(r.got !== 'refused' && spin.counts?.animations === 1 && r.t < 6000, `a clip of 3,000 keyframes opens in ${r.t} ms (${JSON.stringify(spin.counts)}): ${r.said}`);
    // a link between two properties ("PP", "PO": Maya writes them for camera and light attributes) names a property
    // where a link of two objects names the parent; it opens, binary and text (ufbx's maya_node_attribute_zoo_7500)
    const pp = fbx([['GlobalSettings', [], [['Version', [['I', 1000]]], ['Properties70', [], []]]],
      ['Objects', [], [['Geometry', [['L', 1], ['S', 'G\0\x01Geometry'], ['S', 'Mesh']], [['Vertices', [['d', [0, 0, 0, 1, 0, 0, 0, 1, 0], true]]],
        ['PolygonVertexIndex', [['i', [0, 1, -3], true]]]]], ['Model', [['L', 2], ['S', 'M\0\x01Model'], ['S', 'Mesh']], [['Version', [['I', 232]]]]]]],
      ['Connections', [], [['C', [['S', 'OO'], ['L', 1], ['L', 2]]], ['C', [['S', 'OO'], ['L', 2], ['L', 0]]],
        ['C', [['S', 'PP'], ['L', 2], ['S', 'Visibility'], ['L', 2], ['S', 'Visibility']]], ['C', [['S', 'PO'], ['L', 1], ['S', 'Visibility'], ['L', 2]]]]]]);
    r = await serve('fbx', pp);
    check(r.got !== 'refused' && (await state(q)).counts?.triangles === 1, `a binary FBX with property links opens (${r.got}): ${r.said}`);
    r = await serve('fbx', fs.readFileSync(path.join(FIX, 'cube.fbx'), 'utf8').replace('Connections:  {\n', 'Connections:  {\n\tC: "PP",2000, "Visibility",2000, "Visibility"\n'));
    check(r.got !== 'refused' && (await state(q)).counts?.triangles === 12, `a text FBX with a property link opens (${r.got}): ${r.said}`);
    r = await serve('fbx', striped(20001));
    check(r.got === 'refused' && /more than 20,000 parts/.test(r.said) && r.t < 6000, `an FBX of 20,001 material groups is refused in ${r.t} ms (a million took 0.9 s a frame): ${r.said}`);
    r = await serve('fbx', striped(1000));
    const stripes = await state(q);
    check(r.got !== 'refused' && stripes.counts?.triangles === 1000 && stripes.counts?.materials === 2, `an FBX of 1,000 material groups opens (${r.got}, ${JSON.stringify(stripes.counts)}): ${r.said}`);
    check(stripes.worker?.draws === 1000, `and its worker counted 1,000 draws (${JSON.stringify(stripes.worker)})`);
    // 4.74.7 (from the review rounds of the parallel 4.74.2): what a model takes to draw once it is built, counted in
    // every format before the first frame (and by the worker for an FBX). Bone slots: FBXLoader binds a skeleton of all
    // of a Skin's bones to each Model of its geometry (meshes x bones), GLTFLoader all of a skin's joints to each primitive
    const {sharedSkin, reused} = require('./fbx-binary');
    r = await serve('fbx', sharedSkin(501, 1000));
    check(r.got === 'refused' && /more than 500,000 bones/.test(r.said) && r.t < 6000, `an FBX of 501 Models sharing one geometry skinned to 1,000 bones (501,000 bone slots) is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', sharedSkin(4, 50));
    const crowd = await state(q);
    check(r.got !== 'refused' && crowd.counts?.bones === 50 && crowd.counts.meshes === 4 && crowd.worker?.boneSlots === 200,
      `4 Models skinned to the same 50 bones open (${JSON.stringify(crowd.counts)}, worker ${JSON.stringify(crowd.worker)}): ${r.said}`);
    const skinnedGltf = (joints, primitives) => JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0, 1]}],
      nodes: [{mesh: 0, skin: 0}, {children: Array.from({length: joints}, (_, i) => i + 2)}, ...Array.from({length: joints}, () => ({}))],
      skins: [{joints: Array.from({length: joints}, (_, i) => i + 2)}], meshes: [{primitives: Array.from({length: primitives}, () => ({attributes: {POSITION: 0}}))}],
      buffers: [{byteLength: 36, uri: 'data:application/octet-stream;base64,' + Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString('base64')}],
      bufferViews: [{buffer: 0, byteLength: 36}], accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}]});
    r = await serve('gltf', skinnedGltf(1000, 501));
    check(r.got === 'refused' && /more than 500,000 bones/.test(r.said) && r.t < 4000, `a glTF mesh of 501 primitives skinned to 1,000 joints is refused in ${r.t} ms: ${r.said}`);
    r = await serve('gltf', skinnedGltf(50, 4));
    check(r.got !== 'refused' && (await state(q)).counts?.bones === 50, `a glTF mesh of 4 primitives skinned to 50 joints opens: ${r.said}`);
    // triangles drawn: a geometry drawn by many Models (or instances) is drawn by each
    r = await serve('fbx', reused(200, 30001));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 6000, `an FBX of one 30,001-triangle geometry on 200 Models (6 million drawn) is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', reused(4, 100));
    const sharedGeometry = await state(q);
    check(r.got !== 'refused' && sharedGeometry.counts?.triangles === 400 && sharedGeometry.worker?.corners === 1200,
      `one of 100 triangles on 4 Models opens (${JSON.stringify(sharedGeometry.counts)}, worker ${JSON.stringify(sharedGeometry.worker)}): ${r.said}`);
    const instanced = (triangles, count) => {
      const pos = Buffer.from(new Float32Array(Array.from({length: triangles}, () => [0, 0, 0, 1, 0, 0, 0, 1, 0]).flat()).buffer);
      const at = Buffer.from(new Float32Array(Array.from({length: count}, (_, i) => [i % 100, Math.floor(i / 100), 0]).flat()).buffer), all = Buffer.concat([pos, at]);
      return JSON.stringify({asset: {version: '2.0'}, extensionsUsed: ['EXT_mesh_gpu_instancing'], scene: 0, scenes: [{nodes: [0]}],
        nodes: [{mesh: 0, extensions: {EXT_mesh_gpu_instancing: {attributes: {TRANSLATION: 1}}}}], meshes: [{primitives: [{attributes: {POSITION: 0}}]}],
        buffers: [{byteLength: all.length, uri: 'data:application/octet-stream;base64,' + all.toString('base64')}],
        bufferViews: [{buffer: 0, byteLength: pos.length}, {buffer: 0, byteOffset: pos.length, byteLength: at.length}],
        accessors: [{bufferView: 0, componentType: 5126, count: triangles * 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}, {bufferView: 1, componentType: 5126, count, type: 'VEC3'}]});
    };
    r = await serve('gltf', instanced(1000, 6001));
    check(r.got === 'refused' && /more than 6 million triangles/.test(r.said) && r.t < 6000, `a glTF of 1,000 triangles drawn as 6,001 instances is refused in ${r.t} ms: ${r.said}`);
    r = await serve('gltf', instanced(10, 100));
    const copies = await state(q);
    check(r.got !== 'refused' && copies.counts?.triangles === 1000, `the same of 10 triangles as 100 instances opens (${JSON.stringify(copies.counts)}): ${r.said}`);
    {
      const z = await page(b, 1440, 900);                    // without a worker, the page counts what is built itself
      await z.addInitScript(() => { delete window.Worker; });
      await z.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/octet-stream'}, body: reused(200, 30001)}));
      await z.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'fbx'}));
      const got = await ready(z), said = await z.locator('#say').textContent();
      check(got === 'refused' && /more than 6 million triangles/.test(said), `without a worker, what an FBX draws is counted on the page before the first frame: ${said}`);
      await z.close();
    }
    // 4.74.7 (from the review rounds of the parallel 4.74.2): past 16 lights of its own, a model is shown in the
    // previewer's light (3,000 made the view blank), and that is said
    const {lit} = require('./fbx-binary');
    r = await serve('fbx', lit(3000));
    const unlit = await state(q), lightNote = await q.locator('#note-list').innerText().catch(() => '');
    check(r.got !== 'refused' && unlit.counts?.triangles === 1 && /3,000 lights of its own/.test(lightNote), `an FBX of 3,000 lights opens in the previewer's light, said in its notes (${r.t} ms): ${lightNote}`);
    r = await serve('fbx', lit(16));
    check(r.got !== 'refused' && !(await q.locator('#note-list').innerText().catch(() => '')).includes('lights'), 'an FBX of 16 lights keeps them, with no note');
    // 4.74.7: what FBXLoader multiplies by how the objects are linked is counted from the bytes, so each of these is
    // refused at once rather than at the worker's 20 s. An animation's keys per link (a track for every link of a curve
    // node into its layer, its keys matched one by one): 20,000 keys linked 700 times or 30 times (12 billion keys
    // squared), or 1,000 keys linked 4,001 times (4 million keys); 20,000 keys linked once open
    const {bindLinks, animLinks, rigged, skinWeights, twice, relinkedWeights, typedLinks, repeats, twoSlots} = require('./fbx-binary');
    for (const [what, body] of [['20,000 keys linked 700 times', animLinks(20000, 700)], ['20,000 keys linked 30 times', animLinks(20000, 30)],
                                ['1,000 keys linked 4,001 times', animLinks(1000, 4001)]]) {
      r = await serve('fbx', body);
      check(r.got === 'refused' && /more animation than the previewer can build/.test(r.said) && r.t < 4000, `an FBX of an animation curve of ${what} into its layer is refused in ${r.t} ms: ${r.said}`);
    }
    r = await serve('fbx', animLinks(20000, 1));
    const longCurve = await state(q);
    check(r.got !== 'refused' && longCurve.counts?.animations === 1 && longCurve.worker?.keys === 20000, `one of 20,000 keys linked once opens (worker ${JSON.stringify(longCurve.worker)}): ${r.said}`);
    // a skeleton bound for every pair of links is counted as its bone slots before it is read
    r = await serve('fbx', bindLinks(1300));
    check(r.got === 'refused' && /more than 500,000 bones/.test(r.said) && r.t < 4000, `an FBX binding a skeleton for 1,300 x 1,300 pairs of links is refused for its bones in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', rigged());
    const rig = await state(q);
    check(r.got !== 'refused' && rig.counts?.triangles === 2 && rig.counts.bones === 2 && rig.counts.animations === 1 && rig.worker?.tracks === 1,
      `an honest FBX skinned to two bones with a 30-key animation opens (${JSON.stringify(rig.counts)}, worker ${JSON.stringify(rig.worker)}): ${r.said}`);
    // a Skin Cluster's weights are counted on their own, not as polygon indices: 8 million at most
    r = await serve('fbx', skinWeights(8000001));
    check(r.got === 'refused' && /more than 8 million vertex weights/.test(r.said) && r.t < 4000, `an FBX Skin Cluster of 8,000,001 weights is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', skinWeights(1000));
    check(r.got !== 'refused' && (await state(q)).counts?.bones === 1, `one of 1,000 weights opens: ${r.said}`);
    // a link repeated as FBXLoader reads it (both ends and its first property; the type dropped) is allowed 64 times,
    // 1,000 in all (an exporter repeats a Material's link for each slot it fills), and refused past that at once; what
    // repeats multiply is counted per link: a Cluster linked into its Skin three times has its weights counted three times
    r = await serve('fbx', twice());
    check(r.got !== 'refused' && (await state(q)).counts?.triangles === 2, `a binary FBX with a link written twice opens: ${r.said}`);
    r = await serve('fbx', textFbx([0, 1, -3]).replace('\tC: "OO",1,2\n', '$&$&'));
    check(r.got !== 'refused', `a text FBX with a link written twice opens: ${r.said}`);
    r = await serve('fbx', twoSlots());
    const twoSlotted = await state(q);
    check(r.got !== 'refused' && JSON.stringify(twoSlotted.slots) === '[["A","B","A"]]' && twoSlotted.counts?.materials === 2,
      `a material in two slots (linked to its Model twice) opens with the right material on each face: ${JSON.stringify(twoSlotted.slots)} (${r.said})`);
    r = await serve('fbx', textFbx([0, 1, -3]).replace('\tC: "OO",1,2\n', m => m.repeat(66)));
    check(r.got === 'refused' && /repeats the same link between two objects/.test(r.said) && r.t < 4000, `a text FBX with a link written 66 times is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', textFbx([0, 1, -3]).replace('\tC: "OO",1,2\n', () => Array.from({length: 66}, (_, i) => `\tC: "O${i}",1,2,"a","x${i}"\n`).join('')));
    check(r.got === 'refused' && /repeats the same link/.test(r.said) && r.t < 4000, `so is one written 66 times, each of another type and last property, as FBXLoader drops both: ${r.said}`);
    const textAnim = (keys, times) => textFbx([0, 1, -3]).replace('}\nConnections:  {\n', '\tAnimationStack: 30, "AnimStack::Take", "" {\n\t}\n' +
      '\tAnimationLayer: 31, "AnimLayer::Base", "" {\n\t}\n\tAnimationCurveNode: 40, "AnimCurveNode::T", "" {\n\t}\n\tAnimationCurve: 50, "AnimCurve::", "" {\n' +
      `\t\tKeyTime: *${keys} {\n\t\t\ta: ${Array.from({length: keys}, (_, i) => i * 1539538600).join(',')}\n\t\t}\n` +
      `\t\tKeyValueFloat: *${keys} {\n\t\t\ta: ${Array.from({length: keys}, (_, i) => i % 7).join(',')}\n\t\t}\n\t}\n}\nConnections:  {\n` +
      '\tC: "OO",31,30\n\tC: "OP",40,2,"Lcl Translation"\n\tC: "OP",50,40,"d|X"\n' + Array.from({length: times}, (_, i) => `\tC: "OP",40,31,"p${i}"\n`).join(''));
    r = await serve('fbx', textAnim(20000, 30));
    check(r.got === 'refused' && /more animation than the previewer can build/.test(r.said) && r.t < 4000, `so is a text FBX of an animation curve of 20,000 keys linked 30 times into its layer, in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', textAnim(30, 1));
    check(r.got !== 'refused' && (await state(q)).counts?.animations === 1, `a text FBX of an animation curve of 30 keys opens: ${r.said}`);
    r = await serve('fbx', typedLinks(1000, 30000));
    check(r.got === 'refused' && /repeats the same link/.test(r.said) && r.t < 4000, `a binary FBX of an animation curve node linked into its layer 30,000 times, each of another type, is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', repeats(17, 61));
    check(r.got === 'refused' && /repeats the same link/.test(r.said) && r.t < 4000, `an FBX of 17 links each repeated 60 times (1,020 in all) is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', repeats(2, 65));
    check(r.got !== 'refused' && (await state(q)).counts?.materials === 2, `one of 2 links each repeated 64 times opens: ${r.said}`);
    r = await serve('fbx', relinkedWeights(3000000, 3));
    check(r.got === 'refused' && /more than 8 million vertex weights/.test(r.said) && r.t < 4000, `an FBX Cluster of 3 million weights linked into its Skin 3 times is refused in ${r.t} ms: ${r.said}`);
    r = await serve('fbx', relinkedWeights(4000000, 12, true));
    check(r.got === 'refused' && /more than 8 million vertex weights/.test(r.said) && r.t < 4000, `and one of 4 million linked 12 times alike (64 KB) in ${r.t} ms: ${r.said}`);
    {
      const z = await page(b, 1440, 900);                    // without a worker these are counted on the page, as before it
      await z.addInitScript(() => { delete window.Worker; });
      await z.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/octet-stream'}, body: animLinks(20000, 30)}));
      const t = Date.now();
      await z.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'fbx'}));
      const got = await ready(z), said = await z.locator('#say').textContent(), ms = Date.now() - t;
      check(got === 'refused' && /more animation than the previewer can build/.test(said) && ms < 4000, `without a worker, an animation's keys linked 30 times are refused on the page in ${ms} ms (100,000 keys linked 65 times held it over 10 minutes): ${said}`);
      await z.close();
    }
    r = await serve('stl', 'solid t facet normal 0 0 1 outer loop vertex 0 0 0 vertex 1 0 0 vertex 0 1 0 endloop endfacet endsolid t');
    const line = await state(q);
    check(r.got !== 'refused' && line.counts?.triangles === 1, `an ASCII STL written on one line opens (${JSON.stringify(line.counts)})`);
    for (const start of ['   SOLID Up\n', '\ufeffsolid Marked\n']) {
      r = await serve('stl', start + facet('0 0 0', '1 0 0', '0 1 0') + 'endsolid\n');
      const one = await state(q);
      check(r.got !== 'refused' && one.counts?.triangles === 1, `an ASCII STL starting ${JSON.stringify(start.trim())} opens (${JSON.stringify(one.counts)})`);
    }
    // 4.74.2: the previewer takes the same spaces as the server (models.py _sniff), no more: a vertical tab passes; a
    // no-break space, a second byte order mark or a NUL in the first 4096 bytes is not ASCII, and not an exact binary STL
    r = await serve('stl', '\vsolid Tabbed\n' + facet('0 0 0', '1 0 0', '0 1 0') + 'endsolid\n');
    check(r.got !== 'refused', `an ASCII STL after a vertical tab opens, as the server takes it (${r.got}): ${r.said}`);
    for (const start of ['\u00a0solid Spaced\n', '\ufeff\ufeffsolid Twice\n', 'solid Nul\0\n']) {
      r = await serve('stl', start + facet('0 0 0', '1 0 0', '0 1 0') + 'endsolid\n');
      check(r.got === 'refused' && /could not be opened/.test(r.said), `an STL starting ${JSON.stringify(start.trim())} is refused, as the server holds it (${r.got}): ${r.said}`);
    }
    const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
    const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), sum = Buffer.alloc(4);
      len.writeUInt32BE(data.length); sum.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, sum]); };
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0])),
      chunk('IDAT', zlib.deflateSync(Buffer.from([0, 200, 100, 50, 255]))), chunk('IEND', Buffer.alloc(0))]);
    const tri5 = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1]).buffer);
    const textured = JSON.stringify({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
      meshes: [{primitives: [{attributes: {POSITION: 0, TEXCOORD_0: 1}, material: 0}]}], materials: [{pbrMetallicRoughness: {baseColorTexture: {index: 0}}}],
      textures: [{source: 0}], images: [{uri: 'textures/Base%20Color.png'}], buffers: [{byteLength: 64, uri: 'm.bin'}],
      bufferViews: [{buffer: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 24}],
      accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}, {bufferView: 1, componentType: 5126, count: 3, type: 'VEC2'}]});
    r = await serve('zip', zipOf([{name: 'm.gltf', data: Buffer.from(textured)}, {name: 'm.bin', data: Buffer.concat([tri5, Buffer.alloc(64 - tri5.length)])},
      {name: 'textures/Base Color.png', data: png}]));
    const labelled = await state(q);
    check(r.got !== 'refused' && labelled.textures.join() === 'Base Color.png', `a glTF texture named by its uri is labelled as the card names it: ${labelled.textures.join(', ')} (${r.said})`);
    // 4.74.2: only a name taken from the uri is cut to its last part, after unquoting (as the server: models.py); a
    // name of its own stays whole, "/" and all
    for (const [image, want] of [[{uri: 'textures%2FBase%20Color.png'}, 'Base Color.png'], [{uri: 'textures\\Base Color.png'}, 'Base Color.png'],
                                 [{uri: 'textures/Base%20Color.png', name: 'wood/oak.png'}, 'wood/oak.png']]) {
      const doc = JSON.parse(textured); doc.images = [image];
      r = await serve('zip', zipOf([{name: 'm.gltf', data: Buffer.from(JSON.stringify(doc))}, {name: 'm.bin', data: Buffer.concat([tri5, Buffer.alloc(64 - tri5.length)])},
        {name: 'textures/Base Color.png', data: png}]));
      const got = (await state(q)).textures.join();
      check(r.got !== 'refused' && got === want, `a glTF texture of ${JSON.stringify(image)} is labelled ${JSON.stringify(want)}: ${JSON.stringify(got)} (${r.said})`);
    }
    // 4.74.7 (from the review rounds of the parallel 4.74.2): GLTFLoader copies out each buffer view it reads, so views
    // over the same bytes are each a copy (400 over one 30 MB region crashed the tab): views that add up to more than
    // 160 MB are refused at once
    const sized = (w, h, body = true) => { const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
      const row = Buffer.alloc(1 + 4 * w, 200); row[0] = 0;
      return Buffer.concat([png.subarray(0, 8), chunk('IHDR', ih), ...(body ? [chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(h).fill(row))))] : []), chunk('IEND', Buffer.alloc(0))]); };
    const glbPart = (type, d) => { const h = Buffer.alloc(8); h.writeUInt32LE(d.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, d]); };
    const glbFile = (doc, bin) => {
      let js = Buffer.from(JSON.stringify(doc)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
      const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
      return Buffer.concat([head, glbPart(0x4e4f534a, js), glbPart(0x004e4942, bin)]);
    };
    const region = Buffer.alloc(4 * MB); sized(64, 64).copy(region);
    const fat = views => glbFile({asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}], meshes: [{primitives: [{attributes: {POSITION: 0}, material: 0}]}],
      materials: [{pbrMetallicRoughness: {baseColorTexture: {index: 0}}}], textures: Array.from({length: views}, (_, i) => ({source: i})),
      images: Array.from({length: views}, (_, i) => ({bufferView: 1 + i, mimeType: 'image/png'})),
      accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}],
      bufferViews: [{buffer: 0, byteLength: 36}, ...Array.from({length: views}, () => ({buffer: 0, byteOffset: 36, byteLength: region.length}))], buffers: [{byteLength: 36 + region.length}]},
      Buffer.concat([tri5.subarray(0, 36), region]));
    r = await serve('glb', fat(41));
    check(r.got === 'refused' && /buffer views add up to more than 160 MB/.test(r.said) && r.t < 4000, `a GLB of 41 picture views over one 4 MB region (164 MB of copies) is refused in ${r.t} ms: ${r.said}`);
    r = await serve('glb', fat(2));
    check(r.got !== 'refused' && (await state(q)).counts?.triangles === 1, `the same of 2 views opens: ${r.said}`);
    // 4.74.7, from review 2 of the parallel 4.74.2: pictures. One picture named by many textures is decoded once (an FBX TGA named by 40 Textures
    // was decoded 40 times: 11.4 s, 2.76 GB); a picture of more than 4096 pixels a side, or past eight of 4096 × 4096
    // for the whole model, is not decoded but listed, in every format; the model still opens
    const {pictured} = require('./fbx-binary');
    const tga = w => { const head = Buffer.alloc(18); head[2] = 10; head.writeUInt16LE(w, 12); head.writeUInt16LE(w, 14); head[16] = 32; head[17] = 8;   // RLE, one colour
      const n = Math.ceil(w * w / 128), body = Buffer.alloc(n * 5); for (let i = 0; i < n; i++) Buffer.from([0xff, 30, 60, 200, 255]).copy(body, i * 5); return Buffer.concat([head, body]); };
    const notesNow = () => q.locator('#note-list').innerText().catch(() => '');
    r = await serve('fbx', pictured(tga(1024), 'a.tga', 40));
    const once = await state(q);
    check(r.got !== 'refused' && once.counts?.textures === 1 && once.gpu?.textures <= 2 && r.t < 6000,
      `an FBX TGA of 1024 × 1024 named by 40 Textures is decoded once, in ${r.t} ms (${JSON.stringify(once.counts)}, GPU ${JSON.stringify(once.gpu)}): ${r.said}`);
    r = await serve('fbx', pictured(png, 'a.png'));
    const plain = await state(q);
    check(r.got !== 'refused' && plain.counts?.textures === 1 && !(await notesNow()), `an honest FBX with a picture inside opens with its texture (${JSON.stringify(plain.counts)}): ${r.said}`);
    r = await serve('fbx', pictured(sized(4097, 1), 'a.png'));
    let big = await state(q), bigNote = await notesNow();
    check(r.got !== 'refused' && big.counts?.textures === 0 && /too large for the previewer.*4,097 × 1 pixels/.test(bigNote), `an FBX picture of 4097 pixels a side is listed, not decoded, and the model opens: ${bigNote}`);
    const apart = (b, i) => Buffer.concat([b.subarray(0, b.length - 12), chunk('tEXt', Buffer.from('n\0' + i)), b.subarray(b.length - 12)]);   // other bytes, the same picture
    r = await serve('fbx', pictured(Array.from({length: 9}, (_, i) => apart(sized(4096, 4096, false), i)), 'a.png', 9, 9));
    bigNote = await notesNow();
    check(r.got !== 'refused' && /^Pictures past what one model may show.*\(4,096 × 4,096 pixels\)\.$/.test(bigNote) && !/, /.test(bigNote.split(': ').pop()) && !/too large/.test(bigNote),
      `of nine pictures of 4096 × 4096 in an FBX, the ninth is past what one model may show, and listed so: ${bigNote}`);
    // (review 2 of round 2 of the parallel 4.74.2) a TGA counts twice (TGALoader keeps its pixels in the page as well): seven pictures
    // of 4096 × 4096 and a TGA of 3000 × 3000 are past the eight pictures' pixels a model may show; counted once, they fit
    r = await serve('fbx', pictured([...Array.from({length: 7}, (_, i) => apart(sized(4096, 4096, false), i)), tga(3000)], [...Array.from({length: 7}, (_, i) => i + '.png'), 't.tga'], 8, 8));
    bigNote = await notesNow();
    check(r.got !== 'refused' && /^Pictures past what one model may show/.test(bigNote), `seven pictures of 4096 × 4096 and a TGA of 3000 × 3000 are past what one model may show: ${bigNote}`);
    // more than 512 pictures: the rest are not fetched, and that is said (20,000 in 7.6 MB never finished opening)
    r = await serve('fbx', pictured(png, 'a.png', 513, 513));
    const many = await state(q); bigNote = await notesNow();
    check(r.got !== 'refused' && many.counts?.textures === 1 && /names more than 512 pictures, so the previewer shows the first 512 and not the other 1\./.test(bigNote),
      `an FBX of 513 pictures shows 512 (${JSON.stringify(many.counts)}, ${r.t} ms): ${bigNote}`);
    // an FBX Texture no material uses is never fetched (FBXLoader loads every Texture): its picture too large is not listed
    r = await serve('fbx', pictured(sized(4097, 1), 'a.png', 1, 1, true));
    check(r.got !== 'refused' && !(await notesNow()), `an FBX Texture no material uses is never fetched: ${await notesNow() || 'no notes'}`);
    // glTF pictures inside the file (a buffer view's image) go through the same checks (GLTFLoader's own loader decoded
    // a 16384 × 16384 picture unlisted, and 150 images of one picture's bytes crashed the tab): listed past 4096 a side;
    // images of buffer views of the same bytes decoded once
    const glbOf = (pngs, aliases = 1) => {
      const views = [{buffer: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 24}], parts = [tri5], images = [];
      let off = tri5.length;
      for (const b of pngs) { const pad = (4 - b.length % 4) % 4; views.push({buffer: 0, byteOffset: off, byteLength: b.length}); parts.push(b, Buffer.alloc(pad)); off += b.length + pad; }
      pngs.forEach((_, i) => { for (let k = 0; k < aliases; k++) { if (k) views.push({...views[2 + i]}); images.push({bufferView: k ? views.length - 1 : 2 + i, mimeType: 'image/png'}); } });
      const bin = Buffer.concat(parts), doc = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
        meshes: [{primitives: images.map((_, i) => ({attributes: {POSITION: 0, TEXCOORD_0: 1}, material: i}))}],
        materials: images.map((_, i) => ({pbrMetallicRoughness: {baseColorTexture: {index: i}}})), textures: images.map((_, i) => ({source: i})), images,
        accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}, {bufferView: 1, componentType: 5126, count: 3, type: 'VEC2'}],
        bufferViews: views, buffers: [{byteLength: bin.length}]};
      let js = Buffer.from(JSON.stringify(doc)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
      const part = (type, d) => { const h = Buffer.alloc(8); h.writeUInt32LE(d.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, d]); };
      const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
      return Buffer.concat([head, part(0x4e4f534a, js), part(0x004e4942, bin)]);
    };
    r = await serve('glb', glbOf([sized(4097, 1)]));
    big = await state(q); bigNote = await notesNow();
    check(r.got !== 'refused' && big.counts?.textures === 0 && /too large for the previewer.*: image 1 \(4,097 × 1 pixels\)/.test(bigNote), `a GLB picture inside the file of 4097 pixels a side is listed, not decoded: ${bigNote}`);
    r = await serve('glb', glbOf([sized(64, 64)], 40));
    const aliased = await state(q);
    check(r.got !== 'refused' && aliased.counts?.materials === 40 && aliased.counts.textures === 1 && aliased.gpu?.textures <= 2 && !(await notesNow()),
      `a GLB of 40 images of buffer views of the same bytes decodes the picture once (${JSON.stringify(aliased.counts)}, GPU ${JSON.stringify(aliased.gpu)}): ${r.said}`);
    // (review 3 of the parallel 4.74.2) three.js puts a picture on the GPU once for each way its textures are set up (108 glTF samplers
    // of one 4096 × 4096 picture made 109 GPU textures and held the page 22.7 s): every texture of a picture now takes the
    // first one's set-up, all but its colour space. 108 samplers of one picture, each material using it as a colour
    // (sRGB) and a data (linear) map, are two GPU textures; so are an FBX's 8 Textures of one picture in 4 wrap modes.
    const glbWith = (pngs, materials, textures, samplers = []) => {
      const views = [{buffer: 0, byteLength: 36}, {buffer: 0, byteOffset: 36, byteLength: 24}], parts = [tri5];
      let off = tri5.length;
      for (const b of pngs) { const pad = (4 - b.length % 4) % 4; views.push({buffer: 0, byteOffset: off, byteLength: b.length}); parts.push(b, Buffer.alloc(pad)); off += b.length + pad; }
      const bin = Buffer.concat(parts), doc = {asset: {version: '2.0'}, scene: 0, scenes: [{nodes: [0]}], nodes: [{mesh: 0}],
        meshes: [{primitives: materials.map((_, i) => ({attributes: {POSITION: 0, TEXCOORD_0: 1}, material: i}))}], materials, textures,
        images: pngs.map((_, i) => ({bufferView: 2 + i, mimeType: 'image/png'})), ...(samplers.length ? {samplers} : {}),
        accessors: [{bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0]}, {bufferView: 1, componentType: 5126, count: 3, type: 'VEC2'}],
        bufferViews: views, buffers: [{byteLength: bin.length}]};
      let js = Buffer.from(JSON.stringify(doc)); js = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
      const part = (type, d) => { const h = Buffer.alloc(8); h.writeUInt32LE(d.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, d]); };
      const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
      return Buffer.concat([head, part(0x4e4f534a, js), part(0x004e4942, bin)]);
    };
    const samplers = [];
    for (const s of [33071, 33648, 10497]) for (const t of [33071, 33648, 10497]) for (const mag of [9728, 9729]) for (const min of [9728, 9729, 9984, 9985, 9986, 9987]) samplers.push({wrapS: s, wrapT: t, magFilter: mag, minFilter: min});
    r = await serve('glb', glbWith([sized(64, 64)], samplers.map((_, i) => ({pbrMetallicRoughness: {baseColorTexture: {index: i}, metallicRoughnessTexture: {index: (i + 1) % 108}}})),
      samplers.map((_, i) => ({source: 0, sampler: i})), samplers));
    const sampled = await state(q);
    check(r.got !== 'refused' && sampled.counts?.materials === 108 && sampled.counts.textures === 1 && sampled.gpu?.textures <= 2 && !(await notesNow()),
      `a GLB of one picture under 108 samplers is put on the GPU once per colour space (${JSON.stringify(sampled.counts)}, GPU ${JSON.stringify(sampled.gpu)}, ${r.t} ms): ${r.said}`);
    r = await serve('fbx', pictured(png, 'a.png', 8, 1, false, true));
    const wrapped = await state(q);
    check(r.got !== 'refused' && wrapped.counts?.materials === 8 && wrapped.counts.textures === 1 && wrapped.gpu?.textures <= 2,
      `an FBX of 8 Textures of one picture in 4 wrap modes is put on the GPU once (${JSON.stringify(wrapped.counts)}, GPU ${JSON.stringify(wrapped.gpu)}): ${r.said}`);
    // a picture used in two colour spaces is two GPU textures, so it counts twice: seven pictures of 4096 × 4096 and an
    // eighth used as a colour and a data map are past what one model may show, and its data map is left out and listed
    const eight = [...Array.from({length: 7}, (_, i) => apart(sized(4096, 4096, false), i)), sized(4096, 4096)];
    r = await serve('glb', glbWith(eight, [...Array.from({length: 7}, (_, i) => ({pbrMetallicRoughness: {baseColorTexture: {index: i}}})),
      {pbrMetallicRoughness: {baseColorTexture: {index: 7}, metallicRoughnessTexture: {index: 8}}}], [...Array.from({length: 8}, (_, i) => ({source: i})), {source: 7, sampler: 0}], [{}]));   // (GLTFLoader keeps one texture per picture and sampler)
    const spaces = await state(q); bigNote = await notesNow();
    check(r.got !== 'refused' && spaces.counts?.textures === 1 && spaces.gpu?.textures <= 2 && /^Pictures past what one model may show.*: image 8 \(4,096 × 4,096 pixels\)\.$/.test(bigNote),
      `a picture of 4096 × 4096 in two colour spaces counts twice against the model's pixels (${JSON.stringify(spaces.counts)}, GPU ${JSON.stringify(spaces.gpu)}): ${bigNote}`);
    const mapped = (n, map) => tri4 + 'vt 0 0\nvt 1 0\nvt 0 1\nmtllib m.mtl\n' + Array.from({length: n}, (_, i) => `usemtl m${i}\nf 1/1 2/2 3/3\n`).join('');
    const mtl = (n, map) => Array.from({length: n}, (_, i) => `newmtl m${i}\nmap_Kd ${map}\n`).join('');
    r = await serve('zip', zipOf([{name: 'a.obj', data: Buffer.from(mapped(5))}, {name: 'm.mtl', data: Buffer.from(mtl(5, 'p.png'))}, {name: 'p.png', data: png}]));
    const shared5 = await state(q);
    check(r.got !== 'refused' && shared5.counts?.materials === 5 && shared5.counts.textures === 1, `an OBJ whose 5 materials name one picture decodes it once (${JSON.stringify(shared5.counts)}): ${r.said}`);
    r = await serve('zip', zipOf([{name: 'a.obj', data: Buffer.from(mapped(1))}, {name: 'm.mtl', data: Buffer.from(mtl(1, 'p.png'))}, {name: 'p.png', data: sized(8193, 1)}]));
    big = await state(q); bigNote = await notesNow();
    check(r.got !== 'refused' && big.counts?.textures === 0 && /too large for the previewer.*: p\.png \(8,193 × 1 pixels\)/.test(bigNote), `an OBJ map of 8193 pixels a side is listed, not decoded: ${bigNote}`);
    r = await serve('zip', zipOf([{name: 'm.gltf', data: Buffer.from(textured)}, {name: 'm.bin', data: Buffer.concat([tri5, Buffer.alloc(64 - tri5.length)])},
      {name: 'textures/Base Color.png', data: sized(1, 4097)}]));
    big = await state(q); bigNote = await notesNow();
    check(r.got !== 'refused' && big.counts?.textures === 0 && /Base Color\.png \(1 × 4,097 pixels\)/.test(bigNote), `a glTF picture of 4097 pixels a side is listed, not decoded: ${bigNote}`);
    r = await serve('zip', zipOf([{name: 'a.obj', data: Buffer.from('mtllib m.mtl\n' + tri4 + 'f 1 2 3\n')}, {name: 'm.mtl', data: Buffer.from('newmtl a\n'.repeat(10001))}]));
    check(r.got === 'refused' && /10,000 materials/.test(r.said) && r.t < 4000, `an MTL of 10,001 materials is refused in ${r.t} ms: ${r.said}`);
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }
  // ---- a refusal at phone width: its long name wraps, and its link is a 44 px target (review, 4.74.0)
  {
    const q = await page(b, 375, 812), fake = '2'.repeat(64), long = 'x'.repeat(300) + '/../escape.png';
    await q.route(/original\.model/, x => x.fulfill({status: 200, headers: {'Content-Type': 'application/zip'},
      body: zipOf([{name: 'cube.glb', data: fs.readFileSync(path.join(FIX, 'cube.glb'))}, {name: long, data: Buffer.from('png')}])}));
    await q.goto(BASE + 'plugins/memory/reader/model.html?' + new URLSearchParams({id: fake, revision: fake, format: 'zip'}));
    check(await ready(q) === 'refused' && /name that is not allowed: x{20}/.test(await q.locator('#say').textContent()), 'a long refused name is said');
    check(await noOverflow(q), 'and wraps: no sideways scroll at 375 px');
    const box = await q.locator('#say a', {hasText: 'Download the model file'}).boundingBox();
    check(box && box.height >= 44 && box.width >= 44, `the refusal's Download the model file is a 44 px target (${box && Math.round(box.width)}×${box && Math.round(box.height)})`);
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  // ---- no WebGL: one sentence, and the counts
  {
    const q = await page(b, 1440, 900);
    await q.addInitScript(() => { const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /webgl/.test(kind) ? null : get.call(this, kind, ...rest); }; });
    await q.goto(link('cube.glb'));
    check(await ready(q) === 'counts-only' && /cannot draw 3D here/.test(await q.locator('#no-view').textContent()), 'without WebGL it says so in one sentence');
    check((await state(q)).counts?.triangles === 14 && await q.locator('#counts').isVisible(), 'and still shows the counts');
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }

  if (pixels) {
    // ---- reduced motion: nothing moves or draws on its own
    const q = await b.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'}); q.errors = []; q.on('pageerror', e => q.errors.push(String(e)));
    await q.goto(link('cube.glb')); await ready(q); await q.waitForTimeout(300);
    const f0 = (await state(q)).frames; await q.waitForTimeout(1000);
    const st = await state(q);
    check(st.still && st.frames === f0, `reduced motion: nothing draws while nothing changes (${f0} frames)`);
    // a hidden tab draws nothing, and draws once when it is shown again
    await q.evaluate(() => { Object.defineProperty(document, 'hidden', {configurable: true, get: () => true}); document.dispatchEvent(new Event('visibilitychange')); });
    await q.locator('#view').focus(); await q.keyboard.press('ArrowLeft'); await q.keyboard.press('ArrowLeft'); await q.waitForTimeout(300);
    check((await state(q)).frames === f0, 'a hidden tab draws nothing');
    await q.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    await q.waitForTimeout(300);
    check((await state(q)).frames === f0 + 1, 'shown again, it draws once');
    // dispose frees what the GPU held
    const g = (await state(q)).gpu;
    await q.evaluate(() => window.mnemosyneModel.dispose());
    const after = await state(q);
    // left: at most three.js's own 2 KB lighting table (one texture), which goes with the context the previewer gives back
    check(g.geometries > 0 && after.gpu.geometries === 0 && after.gpu.textures <= 1 && after.gpu.contextLost && !after.webgl,
      `dispose frees the GPU (${g.geometries} geometries and ${g.textures} textures before; after: ${JSON.stringify(after.gpu)})`);
    check(!q.errors.length, 'no page errors' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();

    // ---- e-ink: one still picture at the end of a drag, on white
    const e = await page(b, 1440, 900);
    await e.goto(link('cube.glb', {eink: '1'})); await ready(e); await e.waitForTimeout(300);
    const e0 = (await state(e)).frames, box = await e.locator('#view').boundingBox();
    await e.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await e.mouse.down();
    await e.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2, {steps: 10}); await e.waitForTimeout(200);
    const during = (await state(e)).frames;
    await e.mouse.up(); await e.waitForTimeout(300);
    const end = await state(e);
    check(end.eink && during === e0 && end.frames === e0 + 1, `e-ink draws nothing during a drag and once at its end (${e0} → ${during} → ${end.frames})`);
    const corner = await e.evaluate(() => window.mnemosyneModel.sample(0.03, 0.05, 4));
    check(corner.every(v => v > 245), 'e-ink paper is white: ' + corner);
    await e.close();
  }

  // ---- phone width: no sideways scroll, every target at least 44 px, the view and its tools fit
  {
    const q = await page(b, 375, 812);
    await q.goto(link('cube.glb')); await ready(q);
    check(await noOverflow(q), 'no sideways scroll at 375 px');
    const small = await q.evaluate(() => [...document.querySelectorAll('button, a, select, #view')].filter(x => x.offsetParent !== null || x.id === 'view')
      .map(x => ({t: (x.textContent || x.id).trim().slice(0, 30), r: x.getBoundingClientRect()})).filter(x => x.r.width && (x.r.height < 44 || x.r.width < 44)).map(x => `${x.t} (${Math.round(x.r.width)}×${Math.round(x.r.height)})`));
    check(!small.length, 'every button, link and menu is at least 44 px' + (small.length ? ': ' + small.join(', ') : ''));
    const labels = await q.evaluate(() => [...document.querySelectorAll('button')].filter(x => x.offsetParent !== null).map(x => x.textContent.trim()));
    check(labels.every(t => /^(Reset|Show|Hide|Use|Keep|Remove|Swap|Put|Open)\b/.test(t)), 'buttons start with a verb: ' + labels.join(', '));
    await shot(q, 'library-models-phone');
    check(!q.errors.length, 'no page errors at 375 px' + (q.errors.length ? ': ' + q.errors.join(' | ') : ''));
    await q.close();
  }
  await shot(p, 'library-models-wide');
  // without an id: only what this device keeps
  {
    const q = await page(b, 1440, 900);
    await q.goto(BASE + 'plugins/memory/reader/model.html');
    check(await ready(q) === 'kept-list' && await q.locator('#kept').isVisible() && await q.locator('#viewer').isHidden(), 'without an id it shows only the models this device keeps');
    await q.close();
  }
  if (gl.own) await b.close();
});
