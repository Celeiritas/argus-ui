# Wallpaper picker (4.72.0) Implementation Plan

> **For agentic workers:** execute task by task in this session (Native) or with one plain subagent per task; steps use checkbox (`- [ ]`) syntax. Browser tests run on Linux CI only (`tests/run.sh`, about 21 min a run), so each task ends with `node --check` and a commit, and CI runs after Task 2 and after Task 5.

**Goal:** The owner picks the page's wallpaper in More → Settings → Wallpaper: today's weather look or one of the ten Lumina Loop presets, tunes Speed, Brightness and Amount, saves tuned versions as their own (per device), and it all moves at about 30 frames a second.

**Architecture:** Three new classic scripts. `wallpapers.js` is data only (the presets' names and layer values). `wallpaper.js` keeps the choice in localStorage and draws a preset onto `#lumina`: its gradient layer into a 240-px buffer scaled up (one `drawImage` a frame, as today), then bokeh, particles and leaves at full size from cached sprites, each layer with its own blend mode. `wallpaper-panel.js` is the Settings panel. `scene.js` keeps its loop and calls `wallpaper.draw()` instead of `drawLumina()` when a preset is picked; the weather look stays 4.71.0's drawing with a faster clock and the three sliders.

**Tech Stack:** plain JS (classic scripts sharing one global scope), Canvas 2D, `localStorage`, `<dialog>`, `<input type="range">`, Playwright on Linux CI.

**Spec:** the owner's request and answers, 2026-12-01:
> "the background is incredibly boring and slow. i want a way to toggle the wallpaper on my own just like i could generate my own in the lumina code I gave you"
- Scope "Presets + sliders": pick a wallpaper (the Lumina Loop presets plus today's weather look); tune speed, brightness and amount; save a tuned version as their own; saved per device, like Mute sounds.
- Place "Settings → Wallpaper": a row in More's Settings list that opens a panel; the background changes live behind it.
- Speed "Studio speed, 30 fps": loops of about 10–14 s; still pauses when the tab is hidden; a still frame with reduced motion; the Speed slider goes slower or faster.
- Presets "Yes, presets can be public": names and values ship in this repo; the drawing is written fresh in plain JS, no Lumina Loop code copied (the one exception is the ginkgo fan's path, below, with the owner's OK). Leaf shapes beyond the existing petal, ovate, maple and oak need the owner's approval as new art.

## Global Constraints

- No dependencies. Script order in `web/index.html`: core → fx → hold → **wallpapers → wallpaper → wallpaper-panel** → scene → powers → … (each `<script src="static/js/X.js?v=__V__">`).
- At most one wallpaper draw per 1/30 s: when no rain or snow falls, the loop sleeps until the next frame is due (`1000/30 − 4 −` the time this frame took, in ms); under `requestAnimationFrame` (rain, snow) the draw gate is `.028` s. Nothing is drawn while the tab is hidden or `html.eink` is set; one still frame with `prefers-reduced-motion` or `(update: slow)`.
- Every drawn frame puts exactly one 240-px-wide buffer onto `#lumina` (the battery tests count these).
- localStorage key `argus-wallpaper`: `{"pick":"weather"|"<preset id>"|"mine:<n>","speed":1,"bright":1,"amount":1,"mine":[{"base":"<preset id>","speed":…,"bright":…,"amount":…}]}`. Missing, unparsable or out-of-range values fall back to the defaults; an unknown pick falls back to `weather`.
- Sliders: Speed 0.25–3 step 0.25 (shown "1×"); Brightness 50–150 % step 10; Amount 25–200 % step 25. Defaults 1×, 100 %, 100 %. At most 6 saved.
- Owner only: learners have no More (tests/people.test.js), so they keep the weather look.
- Leaf shapes: sakura → petal, maple → maple, oak → oak, willow → ovate drawn at 55 % width; ginkgo → the fan from the owner's Lumina Loop (their OK, 2026-12-01: `M0 26 C-10 10 -42 -4 -36 -24 C-28 -38 -8 -38 -2 -20 L2 -20 C8 -38 28 -38 36 -24 C42 -4 10 10 0 26Z`, with a stem from 0,25 to 0,44 in place of the midrib).
- The mountain stays with every wallpaper (it sits above `#lumina`, dimmed off Olympus as now); the owner will have it lit by the wallpaper's light later, outside this plan. The stars hide while a preset is picked.
- UI: type 16/14/12 px, weights 400/600; 44 px targets; verb-first labels; visible focus; a keyboard path; no horizontal scroll at 375 px; anything put into HTML goes through `esc()`.
- Words on the wallpaper stay at 4.5:1 or more (WCAG 2) for every preset at Brightness 150 %.
- Ship: `VERSION` 4.72.0, a `CHANGELOG.md` entry, `docs/scene.md`; `bash scripts/check-private.sh` before every push; no home paths, device names or the Lumina Loop source in the repo.

## Review Focus

1. Bright presets (Golden Ginkgo Sanctuary, Sakura Moonlight Drift, Kyoto Maple Dusk, Nordic Willow & Borealis) at Brightness 150 % behind words that are not on a plate (section headings, lines on Home, Learn and Watch, translucent cards): every word stays at 4.5:1 or more. Test: Task 3's `skyWords` sweep.
2. Amount 200 % on a phone: the number of pieces drawn stays bounded (cap 400 over all layers). Test: Task 1, `wallpaper.stats().pieces`.
3. Broken saved data (`argus-wallpaper` = `x`, a removed preset id, `speed: 99`): the page loads with the weather look and no console error. Test: Task 1.
4. Reduced motion, e-ink and a hidden tab with a preset picked: the same battery rules as the weather look. Test: Task 4 runs the battery block with a preset.
5. The panel on a phone hides the wallpaper it changes: the panel is a bottom sheet whose top sits at 45 % of the height or lower, over a clear backdrop. Test: Task 2.

---

### Task 1: Preset data, saved choice and the preset renderer at 30 fps

**Files:**
- Create: `web/js/wallpapers.js`, `web/js/wallpaper.js`, `tests/wallpaper.test.js`
- Modify: `web/index.html:110-122` (two script tags; the panel's tag comes in Task 2), `web/js/core.js` (receives `m32`), `web/js/scene.js` (`m32` and `LEAF` move out; `draw`, `loop`, `drawLumina`, `drawLeaves`), `web/css/scene.css`, `tests/lib.js` and `tests/lumina.test.js` (the canvas helpers `frame`, `lit`, `stir`, `shade` and `behind` move from lumina.test.js into lib's exports, unchanged, so both test files share them)

**Interfaces:**
- Produces `WALLPAPERS`: an array of `{id, name, subtitle, category, loopDurationSec, layers:[{type, seed, hue, direction, brightness, saturation, speed, opacity, blendMode, config}]}`, with the field names and order of the preset export, layers listed top first. It is generated from the owner's export by a script kept outside the repo; `solo`, `visible` and `aspectRatio` are dropped.
- Produces `m32(seed) -> () => number` in core.js (moved from scene.js, unchanged).
- Produces `wallpaper`:
  - `LEAF`: the four Path2D strings moved from scene.js; scene.js reads `wallpaper.LEAF`.
  - `prefs() -> {pick, speed, bright, amount, mine}`: a validated copy.
  - `set(patch) -> void`: validates, saves and updates `html.dataset.wallpaper` (the pick) and `html.classList` `plated` (on when pick ≠ weather or bright > 1); fires `document` event `wallpaper`.
  - `preset() -> {id, name, loop, layers, hasLeaves} | null`: null means the weather look; slider values are applied.
  - `clock(tSec, still) -> seconds`: integrates `Δt × speed`, so moving the slider never jumps; `still` returns the fixed moment `loop × .3`.
  - `draw(ctx, w, h, seconds) -> void` (seconds from `clock`, which also gives the still moment), `stats() -> {pieces}`, `list() -> [{id, name, subtitle, category}]`, and `save() -> index | -1`, `remove(i)` (used in Task 2).

- [ ] **Step 1: Write the failing tests** in `tests/wallpaper.test.js`, which uses `page`, `check`, `noOverflow`, `shot`, `frame`, `lit`, `stir` and `shade` from lib. It sets the choice with `addInitScript(() => localStorage.setItem('argus-wallpaper', …))`.
  - `check(await p.evaluate(() => WALLPAPERS.length) === 10, 'ten presets')`, and every id from the spec's list is present.
  - For each preset at 1440 and 375, `?sky=clear`, page `home`:
    - `html.dataset.wallpaper === id`;
    - `lit(p) > 0`;
    - `stir(p) >= 5`;
    - a `shot` named `wallpaper-<id>-<width>`.
  - Broken data:
    - `'x'`, `{"pick":"gone"}` and `{"speed":99}` each give `dataset.wallpaper === 'weather'`;
    - `prefs().speed === 1`;
    - `p.on('pageerror')` records nothing.
  - Amount:
    - `stats().pieces` at amount 2 ≥ 1.9 × the value at 1 for `deep-moss-fern`;
    - `<= 400` for `sakura-moonlight-breeze`.
  - Resize 1440 → 375 with a preset on: `lit > 0`, `stir >= 5`, `noOverflow`.
  - Seamless loop, for every preset (as built: drawn off-screen at 320 × 180, no fake clock):
    - `wallpaper.draw()` at `loop − .001` s and at `.001` s;
    - the mean colour change across that seam is under 1 (0–255), and half a loop on changes far more.
  - As built, also: the default is the weather look with its stars; a preset hides the stars and keeps the mountain; a choice and a kept one survive a reload; at most six kept; Brightness 150 % is lighter than 50 %; Speed 3× moves further than 0.25×; reduced motion gives one still frame; a preset draws about 30 times a second and nothing while hidden.
- [ ] **Step 2: Check the syntax.** Run `node --check tests/wallpaper.test.js`. Expected: no output. The tests fail until Steps 3–5, which CI shows after Task 2.
- [ ] **Step 3: Write `wallpapers.js` (generated) and `wallpaper.js`: prefs, `clock`, `stats`.**
  - Before drawing, colours are worked out once per layer: hue turned by `hue`°, saturation × `saturation`, lightness × `brightness` × the Brightness slider (capped at .98).
  - Amount: each layer's `count`/`density` × amount, at least 1; when the total is over 400, every layer is scaled down.
  - Items are rebuilt when the pick, Amount or canvas size changes, never per frame.
- [ ] **Step 4: Write `draw()`.** As built, simpler than the sketch below: every gradient style draws its palette as glows orbiting the centre; light-shaft and conic-horizon add a top-to-bottom wash, one or two swaying beams and a pool of light; there is no grain and no conic gradient; bokeh softness is baked into each sprite's gradient (no `filter`); particle trails are one short line; leaves have a sharp and a blurred sprite.
  - Phase: `u = (clock / loopDurationSec) mod 1`. Each layer makes `c = max(1, round(layer.speed × 2))` whole cycles per loop (none when `speed ≤ .02`). Every periodic motion is a function of `2π·c·u + the item's own phase`, so the picture repeats every loop.
  - Size unit: `sf = min(w,h)/1080`.
  - Layers are drawn last to first, so the gradients are at the bottom. Each uses `globalCompositeOperation = blendMode` and `globalAlpha = opacity`.
  - **Gradients** go into the 240-px buffer (height kept to the screen's shape), then into `ctx.drawImage(buf,0,0,w,h)`:
    - **aurora-mesh:** a fill of `palette[0]`, then one soft radial blob per palette colour. The blobs move on Lissajous paths (c and c+1 cycles), with amplitude `.1 + .25·fluidity` of the width and alpha `.35 + .5·contrast`.
    - **linear-flow:** a linear gradient across `direction`°; its stops swing by `.15·fluidity·sin`.
    - **radial-bloom:** the centre drifts by `.1·fluidity`, and the radius pulses ±10 %.
    - **conic-horizon:** `createConicGradient`, swinging `±.35·fluidity` rad (it does not spin). Where `createConicGradient` is missing, use linear-flow.
    - **light-shaft:** 4 lighter-blended shafts at `direction`, swaying `±.08·fluidity` rad.
    - **Grain:** one seeded 128-px noise tile, drawn as a pattern on `ctx` at alpha `.5·grainAmount`. Its offset steps 12 times per loop.
  - **Bokeh** (screen): sprites for circle, hex and octa are cached per colour and blur (`filter: blur(blurriness·r·.3 px)` when the sprite is made).
    - Each item has a seeded position, a size of `minSize–maxSize × min(w,h)`, a colour mixed from base to secondary, and a depth `z`.
    - Drift along `direction`: `parallaxDepth·z·.08·min(w,h)`.
    - Fade: a smoothstep in and out over each item's own cycle. Shimmer: `1 − shimmerIntensity·.5·(1 + sin)`.
  - **Particles** (lighter): one cached glow sprite per colour, with radius `particleSize·sf·(1 + 2·glowRadius)`.
    - Paths, all turned by `direction`:
      - firefly: sines around a home point;
      - upward-drift: rises and wraps, with a sway;
      - orbital-vortex: circles a centre;
      - sine-stream: crosses and wraps.
    - `turbulence` adds `±.04·min(w,h)` of sine wobble.
    - Pulse: `.55 + .45·sin(2π·pulseFrequency·u + φ)`.
    - Trail: 3 earlier samples, `trailLength·.08 s` apart, at alpha ×.5, .3 and .15.
  - **Leaves** (source-over):
    - Sprites per shape, colour and blur level (0, 1.5 and 3 px × `depthBlur`), from `LEAF` through the leaf map.
    - Each leaf crosses the screen downwind once per cycle and re-enters off-screen.
    - Turn: `swayAmplitude·sin(2π·flutterSpeed·u + φ)` plus a slow spin. Size `minSize–maxSize × sf`.
- [ ] **Step 5: Hand the drawing to `wallpaper` in `scene.js`.**
  - In `draw()`, when `lum`: `k = wallpaper.clock(tSec, fixed)`; if `wallpaper.preset()`, call `wallpaper.draw(lx, innerWidth, innerHeight, k)` (`lx` is already scaled to CSS pixels). Otherwise call `drawLumina(k × 2)`; the weather look's base clock is doubled.
  - In `drawLumina`:
    - beam, bokeh and mote alpha × `bright`;
    - `bokehItems` and `moteItems` are made twice as long (seeded), and the first `round(n × amount)` are drawn.
  - `drawLeaves` is skipped when `preset()?.hasLeaves`.
  - In `loop`: sleep until the next frame is due (`1000/30 − 4 −` this frame's time); the `lum` gate becomes `.028`.
  - When the `wallpaper` event fires: `lumSky = null`, and `draw(0)` when `still()` (e-ink hides the scene, so it needs nothing).
  - In scene.css, when a preset is picked: `html:not([data-wallpaper=weather]) #scene .stars{display:none}`. The mountain, the ground and the trees stay as they are on each page.
- [ ] **Step 6: Check the syntax.** Run `node --check web/js/wallpapers.js && node --check web/js/wallpaper.js && node --check web/js/scene.js`. Expected: no output.
- [ ] **Step 7: Commit:** `git commit -m "Wallpaper: the Lumina Loop presets drawn on #lumina at 30 fps"`.

### Task 2: Settings → Wallpaper panel (live)

**Files:**
- Create: `web/js/wallpaper-panel.js`
- Modify: `web/index.html` (the row and the dialog; its script tag), `web/js/core.js:427-449` (drawMore's `sets`), `web/css/scene.css`, `tests/navigation.test.js:106-114`, `tests/wallpaper.test.js`

**Interfaces:**
- Consumes `wallpaper.prefs/set/save/remove`, `WALLPAPERS`, `esc`, `$`.
- Produces `wallpaperPanel.open(opener) -> void`.
- The markup:
  - The row: `<li id="moreWall"><button type="button" class="srow" id="wallOpen">Wallpaper</button></li>`. It goes after `.setmute` and before `#moreEdit`, and is hidden for learners. drawMore counts it like Edit Today (`owner ? 2 : 0`).
  - The dialog: `<dialog id="wallSheet" class="sheet wallsheet" aria-labelledby="wallH">`.

- [ ] **Step 1: Write the failing tests** in `tests/navigation.test.js` and `tests/wallpaper.test.js`.
  - Update `wantSets` in navigation.test.js:
    - phone: `['Phone alerts', /^(Mute|Unmute) sounds$/, 'Wallpaper', 'Edit Today']`;
    - desktop: `['Phone alerts', 'Wallpaper', 'Edit Today']`.
  - Keyboard path at 1440 in wallpaper.test.js, using only `keyboard.press`:
    - focus More, `Enter`, Tab to Wallpaper, `Enter`;
    - the dialog is open, and the focused element is the checked radio ("Today's weather");
    - `ArrowDown` makes `dataset.wallpaper === 'open-canopy-shaft'`, and the `#lumina` frame changes within 500 ms;
    - `Escape` closes it, and focus is back on the More button.
  - Sizes:
    - every radio row, slider and button in the panel has `boundingBox().height >= 44`;
    - `getComputedStyle(dlg, '::backdrop').backgroundColor === 'rgba(0, 0, 0, 0)'`.
  - 375×812:
    - the panel's `boundingBox().y >= .45 × 812`;
    - `noOverflow`.
  - Saving:
    - Speed 2× and **Save as mine** add a radio `Open Canopy · 2× · 100% · 100%` under "Yours", and it is picked;
    - the row for `deep-moss-fern` reads `Deep Moss & Fern` as text (names go through `esc()`);
    - after a reload it is still picked;
    - **Remove** deletes it, and the pick falls back to Open Canopy.
- [ ] **Step 2: Check the syntax.** Run `node --check` on both test files. Expected: no output.
- [ ] **Step 3: Write the panel.**
  - The head: h2 "Wallpaper" and a Close button.
  - A `<fieldset>`, legend "Pick a wallpaper", holds native radios, grouped under "Weather", "Green" (6), "Classic" (4) and "Yours":
    - each row is a 44 px label;
    - each has a 32 × 32 swatch (a CSS linear-gradient of the preset's palette, `aria-hidden`), the name (14 px, 600) and the subtitle (12 px).
  - Three range inputs, Speed, Brightness and Amount, each with an `<output>`.
  - **Save as mine**: disabled at 6, with the line "Six saved. Remove one to save another." **Reset sliders**.
  - Each saved row has a **Remove** button, `aria-label="Remove <name>"`.
  - `input` events call `wallpaper.set()` live.
  - Opening: Wallpaper closes More, then calls `showModal()`. Closing returns focus to the More button that opened More.
- [ ] **Step 4: Style it.**
  - `.wallsheet::backdrop{background:none;backdrop-filter:none}`.
  - Under 600 px: a bottom sheet, `max-height:55vh`, scrolling inside.
  - From 600 px: a 360 px panel on the right, so the wallpaper shows on the left.
  - Glass: `rgb(12 24 34 / .92)`.
- [ ] **Step 5: Check the syntax and privacy.** Run `node --check web/js/*.js && bash scripts/check-private.sh`. Expected: no findings.
- [ ] **Step 6: Commit and push (CI round 1).** Commit with `git commit -m "Settings > Wallpaper: pick, tune and save, live behind the panel"`. Then `git push -u origin feat/wallpaper` and open a draft PR with Auto-fix on. Read the `browser` log for each failed check before changing code.

### Task 3: Words stay readable on every wallpaper

**Files:**
- Modify: `web/css/scene.css` (the plate rule), `tests/wallpaper.test.js`

**Interfaces:**
- Consumes `html.plated` (Task 1).
- Produces `skyWords(p) -> {sel, text, ratio}` in the test file: the worst word on screen.

- [ ] **Step 1: Write the failing test.**
  - `skyWords` looks at every visible element outside `dialog` that has a direct, non-blank text node and lies in the viewport:
    - it takes the `#lumina` pixels under the text's range box, at the 95th percentile of luminance;
    - over them it lays each ancestor's computed background colour at its alpha, outermost first;
    - it compares the result with the element's `color` (WCAG 2).
  - The sweep covers pages `home`, `argus`, `mentor` and `olympus`, at 3 moments (with `clock.install`, `fastForward` by a third of the loop):
    - at 1440: all 10 presets at Brightness 150 %;
    - at 375: `ginkgo-sunlit-sanctuary`, `sakura-moonlight-breeze`, `autumn-kyoto-twilight` and `nordic-willow-aurora`.
  - `skyWords` grows out of lib's `behind` (same pixel reading and glass compositing), for every word instead of the title only.
  - `check(worst.ratio >= 4.5, …)` names the selector and the text.
- [ ] **Step 2: Add the plate.** `html.plated .title` gets the same dark glass as `.play .title` (olympus.css:5). Every selector the sweep flags joins that rule; then run the sweep again. (Done: the sweep flagged Watch's unpicked chips, `html.plated nav.chips a:not(.on)`, which got the glass; its other findings were the measurement's own: `.sr` words, words in a closed `<details>`, and colour transitions from clearing the words under reduced motion, all fixed in `skyWords`.)
- [ ] **Step 3: Commit:** `git commit -m "Wallpaper: words keep 4.5:1 on every preset"`.

### Task 4: Battery and motion at 30 fps

**Files:**
- Modify: `tests/lumina.test.js` (the battery block, the `stir` thresholds), `tests/wallpaper.test.js`

- [ ] **Step 1: Retune and extend the tests.**
  - Calm, 2 s: draws 15–75; wake-ups 5–75.
  - Rain: draws 15–75, and the share stays ≥ .9.
  - Hidden, e-ink and reduced motion keep their 0 and ≥ 5 checks.
  - Run the same battery block a second time with `pick: 'deep-moss-fern'`.
  - Speed: `stir` at 3× > `stir` at .25× for `open-canopy-shaft`.
  - Brightness: under reduced motion (the same still moment), `shade` at 150 % > `shade` at 50 % for `emerald-piano-nocturne`.
- [ ] **Step 2: Check the syntax.** Run `node --check tests/lumina.test.js tests/wallpaper.test.js`. Expected: no output.
- [ ] **Step 3: Commit:** `git commit -m "Tests: Lumina and wallpaper battery limits at 30 fps"`.

### Task 5: Release notes, docs, CI and review

**Files:**
- Modify: `VERSION`, `CHANGELOG.md`, `docs/scene.md` ("Layers": `#lumina` draws the weather look or the chosen wallpaper; a new "Wallpaper" section covering prefs, sliders and the 30 fps rules), `docs/home.md` (More's Settings list; `docs/ui-plan.md` has no Settings section)

- [ ] **Step 1:** Set `VERSION` to 4.72.0. Add a CHANGELOG entry in the 4.71.0 style (plain words, what the owner sees, battery). Update the docs.
- [ ] **Step 2: Check privacy.** Run `bash scripts/check-private.sh`. Expected: "no findings".
- [ ] **Step 3: Commit, push, then CI round 2.** Expected: `browser` and `check-private` pass on the PR.
- [ ] **Step 4: Fresh-context review.** A reviewer with no context looks at the CI screenshots (`wallpaper-<id>-1440/375`, the panel at both widths) and at the diff. Fix what they find; CI again.
- [ ] **Step 5:** Ready the PR for review. Merging and the Zeus deploy wait for the owner's yes.
