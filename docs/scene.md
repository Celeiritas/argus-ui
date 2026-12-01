# The scene: Olympus, weather, seasons and powers

Every page sits on a background scene: a sky, Mount Olympus, grass and a row of trees. The scene follows the real weather and season. The **Olympus** section (`<base>/olympus`) is a playground where nothing covers the scene and every power can be tried on it.

## Where the weather and date come from

| What | Source | Who calls it |
|---|---|---|
| Season | The date on the viewer's device: Dec–Feb winter, Mar–May spring, Jun–Aug summer, Sep–Nov fall (flipped for the southern hemisphere) | Nobody: it's worked out in the page |
| Day / night | Open-Meteo's `is_day` when weather is set up, otherwise the viewer's clock (night is 8 pm to 6 am) | — |
| Weather | [Open-Meteo](https://open-meteo.com) `current` forecast: free, no account or API key | **The Argus server only**, at most once every 20 minutes, cached in `~/.cache/argus-ui/sky.json` |

The browser never talks to an outside site for the scene. Open-Meteo only sees the server's IP address and the location rounded to two decimals. If the service is down, the page keeps the last reading (and says so in the tooltip). If there has never been a reading, the page shows the season with no weather.

Why Open-Meteo:

| Service | Key or account | Coverage | Notes |
|---|---|---|---|
| **Open-Meteo** (chosen) | None | Worldwide | WMO weather codes, `is_day`, °F or °C; free for non-commercial use |
| api.weather.gov (NWS) | None, but a User-Agent is required | US only | Two calls (point → forecast); no simple current-conditions code |
| OpenWeatherMap | API key | Worldwide | Free tier needs an account and a key to keep secret |

**Set the location:** `WEATHER=<lat>,<lon> ./install.sh`, which writes `~/.config/argus-ui/weather.json` as `{"lat": .., "lon": .., "units": "f"}` (`UNITS=c` for Celsius). The location is kept on your machine and never committed. The server's `ARGUS_WEATHER="lat,lon"` setting overrides the file.

**Weather codes → scene:** 0–1 clear · 2–3 cloudy · 45/48 fog · 51–67 and 80–82 rain (heavier codes make more rain) · 71–77 and 85–86 snow · 95–99 storm (lightning flashes over the summit). Rain streaks slant with the wind.

**Preview any look:** use the Olympus controls, or add URL options to any page, e.g. `?sky=storm&season=winter&night=1`.

## The Olympus playground (`<base>/olympus`)

The twelve Olympians sit on an **Ω**, left foot to right foot: Dionysus, Hermes, Artemis, Apollo, Demeter, Hera, **Zeus at the top**, Poseidon, Hephaestus, Athena, Ares, Aphrodite. Twelve seats can't split evenly around a top seat, so the left side has six and the right five. Gods who aren't Olympians have their own spots below: **Chthonic** (Hades) and **Beyond Olympus** (Medusa). Seats show the god's *item*, not the god; seats without a power yet are dashed initials (Artemis, Hera, Ares and Aphrodite, for now).

**Using an item:** drag it out of its seat and let go. It keeps the speed you gave it and falls, so a still release drops it straight down and a quick flick throws it. Pausing before you let go counts as a drop. Letting go over the dock puts it back. Without a mouse: click or press Enter on an item, then click the field (Enter again uses it in the middle of the field). Esc cancels.

| Item | Does |
|---|---|
| Zeus's bolt | strikes a tree (it burns and stands charred), burns a skeleton black until it crumbles to ash, scorches the ground |
| Medusa's snake | turns a tree or skeleton to stone, or back; on bare ground it slithers away |
| Poseidon's trident | wherever it lands, an opaque light-blue tsunami sweeps the screen and the playground comes back fresh |
| Hades' bident | raises a skeleton out of the ground (its bones rattle while it waits), or crumbles one it hits |
| Demeter's seeds | scatter and sprout flowers for the season: pastel blue or pink in spring, dandelions in summer, mushrooms in fall, poinsettias in winter |
| Apollo's bow | draws an arrow that flies and sticks where it lands: ground, tree (it sways with it) or skeleton |
| Hephaestus' hammer | digs a hole that deepens with every blow on the same spot, down to bedrock; smashes skeletons |
| Hermes' winged sandal | skims along the ground in the direction it was thrown (from the nearer edge when placed by click or keyboard); its wind carries debris, wine and arrows in the ground off the screen, bends flowers, rocks trees and makes skeletons stagger |
| Athena's owl | glides to the nearest free tree within reach, else a skeleton's skull, else the ground, and perches (four at most). Her eyes follow the pointer or whatever is in flight, and she blinks. Click or tap her: she hoots and says one Delphic maxim. She flies off when her tree is struck or her skeleton crumbles; on a stone perch she is stone too |
| Dionysus' cup | spills wine as it flies. A skeleton it splashes dances for eight seconds with music notes and a little tune; a tree grows a grapevine with grapes for the season (green in spring, purple in summer and fall, a few dry ones in winter); the ground gets a puddle of wine. Stone can't dance |

On the **Watch** page, Zeus's medallion also hands out bolts (drop one on a task to run it; flung bolts only hit trees and the ground, never tasks), and Medusa freezes and thaws tasks. A tree struck there tidies itself up after 30 seconds. With reduced motion turned on, the weather is a still picture, particles are skipped and the tsunami is a fade.

**Lumina** (4.70.0, `drawLumina` in `scene.js`) is the light behind everything: soft shafts, bokeh and dew motes in four moods (night, wet, frost, day) picked from the weather. It is drawn small (240 px wide) and scaled up, on a canvas at the page's own size (1×, never the screen's pixel ratio: it is all soft light). **It moves on every page** (4.71.0; Dax found the still frame of 4.70.0 "rather static"): three shafts, standing at least .12 of the width apart and all leaning by one shared angle, so their centres keep that gap at every height and two bright cores never stack up behind the header's words, each swaying on its own slow period and brightening and dimming (a shaft's width is a share of the screen's width and its length follows the longer side, so on a phone held upright the shafts stay narrow and the line under the title keeps 4.5:1); bokeh glows wandering and swelling; motes rising slowly and fading at the edges. To spare the battery it is drawn about 20 times a second, not 60: with no rain or snow on screen the loop sleeps 40 ms between frames, and with rain or snow the weather falls every frame while Lumina still redraws only every 35 ms or more. A hidden tab draws nothing. With reduced motion, or on a screen that reports slow updates (`(update: slow)`, e-ink), it is one still frame, and it follows either if it changes while the page is open: at once when the browser sends a change event, and within a second when it doesn't (the loop looks before each frame; the still frame looks once a second and draws nothing). In the Library's e-ink mode (`html.eink`, which hides the scene) nothing is drawn and the loop only checks once a second. `tests/lumina.test.js` counts its draws and its wake-ups, fakes a hidden tab and e-ink mode, turns reduced motion on mid-visit, and sweeps a paused clock through about two and a half hours of its motion (short and long jumps by turns) to measure the header's words against it. Its base is the sky itself: it reads `--sky1` and `--sky2` from `#scene` (set in `scene.css` by weather and night) and lays its light over them, so a day is a daytime blue and a night is near black. Day skies stay dark at the top, where the header's words sit on the sky (muted text at least 5.3:1 down to a quarter of the screen), and open up lower down. **Olympus's clear day is a real day blue** (`body.play #scene[data-sky=clear]:not([data-night])`, review round 3): no word there sits on the open sky, because the title and the line under it are on a plate of dark glass as wide as their words (`.play .title` in `olympus.css`), like the dock's pills, the dock hint and the lab. The other pages keep the darker day, because their headings and muted lines sit on the sky, and WCAG's 4.5:1 for text caps how light the sky behind them can be (muted grey `--powder` needs a background no lighter than about 0.09 relative luminance). `tests/lumina.test.js` measures Olympus's title and line through their glass against Lumina's own pixels behind them, on desktop and a 375 px phone. By day there are no motes (they read as stars; `motes: 0`); the other moods show all 18. Change a sky's colours in `scene.css` only; Lumina follows.

**Leaves by day** (4.70.0 review round 3, `drawLeaves` in `scene.js`): on a clear or cloudy day the season's own leaves drift down-wind on the weather canvas `#wx`, each swaying and turning over as it goes, nearer ones a little bigger and stronger, on a 24 s loop. Spring: cherry petals; summer: a few green leaves; fall: maple, oak and plain leaves in reds and golds; winter: none. Each leaf is a small sprite lit from the upper left (lighter tip, darker lower right, a midrib). They drift only on Olympus (from a fifth of the way down) and on Watch (the lower half only, at 60 %, so they never pass behind the cards' words); Home, Learn and plugin pages have none. They move with Lumina, about 20 times a second, and hold still with reduced motion.

**Trees** (`treeSVG` in `scene.js`): five kinds, planted in the order cherry, oak, pine, birch, willow, cherry, birch, oak, pine, cherry, so any four or more neighbours are mixed. Each is drawn in a 120×162 box in three tones of its own (shade, mid, light) lit from the upper left, with its own bark: the oak's broad crown of lit clumps, the cherry's wide flat cloud and banded bark, the pine's four jagged tiers, the birch's white trunk with dark marks and small airy clumps, the willow's dome and hanging strands. Spring: cherries in pink blossom with white flowers dropping petals, catkins on the birches, pale shoots on the pine tips, fresh light greens. Summer: greens. Fall: reds and golds, with leaves dropping (`.leaf`, hidden on a struck tree). Winter: bare branches with snow along them, the pine's tiers with a band of snow on each hem. Each tree's `data-kind` names it and `data-top` says where its crown (in winter its top branch) starts, so an owl lands on it.

**Calm pages** (4.70.0): away from Olympus the mountain is dimmed and its temple is hidden (the gods' home belongs to the playground). **Watch** keeps the land, dimmed, because Zeus's flung bolts still hit trees there and the mountain stands on the ground; each god's header sits on dark glass with no edge (`.persona .ph`), so the trees and snow never show through its name and line and a column of headers reads as words on glass, not as bands. Today, Learn, Phone and plugin pages are a bare horizon: the ground, trees and everything on them are hidden and the mountain sinks to the bottom of the screen.

## Layers (back to front)

Keep this order whenever you add art or effects, so nothing is covered by mistake.

1. `html` background (night colour)
2. `#scene` (fixed, `z-index: -1`, no pointer events), in DOM order:
   1. sky gradient (by weather and night), then `#lumina` (the Lumina light canvas, see above; opaque, it paints the same sky colours and its light over them, so once drawn it covers the gradient), stars
   2. `.skyflash`: the storm flash, a full-sky layer centred on the summit (never clipped to the mountain's box)
   3. Olympus (`.olympus` SVG: ranges that run far past the sides, massif, snow, temple glow, clouds, summit bolt). Script sets `meet` on wide screens and `slice` on narrow ones, so the full height, summit included, is always shown
   4. `.ground` (height `--gh`: turf, topsoil, clay, bedrock), with Hephaestus' `.hole`s inside it
   5. `.debris` (ash, sticks, scorch, rubble, bones, wine), `.trees` (a grapevine is drawn inside a tree's SVG, an owl sits in its `.sway`), `.flora` (flowers), `.skels` (skeletons; an owl on a skull is inside the skeleton), `.stuck` (arrows, spears and owls on the ground). All are anchored to the ground's surface
   6. weather canvas `#wx` (rain and snow fall in front of everything above; by day the season's leaves drift on it), then fog
3. Page content: section bar, header (title, Argus, tools), agent tabs, `main` (cards, Mentor, the Olympus dock). Cards are opaque, so the scene shows around them and at the end of each page
   - Argus's satellite eye (`.sat`, docs/home.md) sits inside the first trouble block, in its own right-hand gutter, so it scrolls with it and never covers its words; while it flies home it is a `.sat.flying` in `#fx`. Its edge marker `#satEdge` (fixed, z 46) sits on the right edge (on a phone, bottom centre just above the bar, 4.52.0), at the first spot (from the top, or from the bottom bar up when the block is below; on a phone always from the bar up) where it touches no control, task state pill or toast: the pill *See what needs a look* for 5 seconds after it appears or after the set of trouble changes, then an arrow-only round 44 px button with the same name; with no free spot it waits out of sight (`core.js` `spot()`).
   - On a phone (under 600 px) the bottom bar `.tabbar` (fixed, z 45) is the front of this group. The scene and the page end above it (`#scene` gets a bottom offset, `body` a bottom padding, `html` a scroll padding so focused controls stay clear of it); the More sheet is a dialog (top layer)
4. Things in hand or in flight: `.floating`, `.shot`, `.thrown`, `.seed` (z 50)
5. `#flash` (48) and `#fx` effects (49): lightning, sparks, flames, smoke, dirt, bone pieces, wind streaks, wine drops, music notes
6. The tsunami (55), then the toast and an owl's speech bubble `.owlsay` (60), then dialogs (the browser's top layer)

**Inside a medallion:** background → figure → rim → anything that belongs *outside* the rim (Medusa's sleeping Zs, effect particles). Draw those last and outside the rim's radius, with a dark outline so they read on the pale rim, and keep `overflow: visible` on the SVG.

**Hit-testing the scene:** the scene sits behind the page, so items find trees, skeletons and debris by their boxes, and only where nothing else (a card, a panel, the dock, a button) is on top. Thrown items test at their tip every frame and land when the tip reaches the ground's surface.

**Class names:** scene states are `.struck` and `.statue` (trees), `.up`, `.burning`, `.charred`, `.statue`, `.dying`, `.dancing` (skeletons), `.owl` (with `.blink`; `.flying` and `.flap` while in the air). Don't reuse `.stone`, which is the overlay on frozen task cards and is positioned absolutely.
