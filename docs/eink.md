# E-ink mode (4.83.0)

For an e-ink tablet such as a Boox: black on white, 2 px lines, no scene, nothing moves, words of 16 px and body text of 18 px.
One switch for every page of LeafyGrove, Mnemosyne's two readers too.

**The switch** is in **More**, under **Settings**: *E-ink mode*, Automatic (the start), On or Off. It is kept in this browser only
(`localStorage`, `mnemosyne-reading-settings-v1`: the key the Library has used since 4.67.0, so a choice made there still counts).
A browser that keeps nothing says so, and the choice holds for that page. A learner has no More, so she has Automatic.

**Automatic** turns it on when the screen says it updates slowly or shows no colour (`update: slow`, `monochrome`), or when the
browser names an e-ink tablet. The list of names is in `web/js/eink.js` and nowhere else.

## How it works
- `web/js/eink.js` runs in the head, before any style, and puts the class `eink` on `<html>`, so nothing is painted in colour
  first. `eink.on()` says whether the mode is on, `eink.save({eink: 'on'})` changes it, and `document` gets the event `leafy-eink`
  when it goes on or off. The readers (`plugins/memory/reader/`) load the same file.
- `web/css/eink.css` is the look, the same for every section, also one from another repository: it takes away colour, shadow
  and motion everywhere and makes black what a fill says (a bar, a switch). The place you are on and what is chosen are white on
  black; the one strong button of a page has a thicker edge.
- A section adds only what is its own, in its own style, with `html.eink` in front: the Library's paged reading
  ([mnemosyne-library.md](mnemosyne-library.md)), Mentor's filled days.
- Motion made by scripts counts it as reduced motion (`RM` in `web/js/core.js`). Argus's eyes hold still, since each look
  would redraw the screen. Olympus is a moving picture, so its page says that it rests.
- Mnemosyne's Library, a program of its own, is told in its address: `&surface=eink` ([mnemosyne.md](mnemosyne.md)).

## What it does not reach
A static plugin, and Ariad-Node's own workspace, are pages of their own in a frame: they keep their look unless they ask for
the mode themselves. Zeus, Chiron and Ariad-Node have their styles in their own repositories: they get the common look, but the
tests here do not see them, so look at them after an install.

`tests/eink.test.js` opens every section of this repository as a Boox at 1072x1448. No test replaces one look on a real one.
