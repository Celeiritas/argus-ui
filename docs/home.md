# Today (once called Home)

Today answers **"does anything need me, and where do I go?"** in a few seconds, on a phone, with one thumb. It is what LeafyGrove
opens on: the bare address `<base>/`, and `<base>/home`, its old address, which keeps working. It is about *you*. Watch
(Argus's section, `<base>/argus`) is about *the machines*: "is every task running?".

## The look (4.86.0)
The owner's yes to a drawing, 2026-12-24. Keep it calm: few things on screen, detail on click.
- **Today is one column in the middle** of the page, 880 px at most (`--col`), with its header, its name and Argus on the same edges.
- **One number**: on Today, on the bar and in the heading, and it is the server's list ("One list of needs", below). No other
  place on a bar or in More has one, and Argus's bell on Today rings without a number.
- **Where you are** is a teal line: under the place on a computer's bar, over it on a phone's, at the left edge on an ultrawide's rail.
- **Nothing changes size or place** when it is hovered or pressed, on Today and the bars: only colours change, and the mode switch
  keeps its width while it is held (`short`, [fx.md](fx.md)). Two exceptions there: e-ink mode, and a screen reader's click, use words.
- **No word under 14 px** on Today and the bars, no name on a bar cut, every word 4.5:1 or better on every wallpaper.
- `tests/today-look.test.js` measures all of it from 195 to 2560 px wide, on one made-up evening (`tests/look.js`).

## What it shows, top to bottom
1. **The header**: the page's name, LeafyGrove, and under it a greeting by the viewer's clock, the date and the weather
   ("Good evening · Friday, October 23 · Light rain · 48°F"). On a narrow phone it wraps onto a second line rather than being
   cut off (4.44.0). This is Today's only weather: the strip's weather (on every other page) is hidden here (4.44.0).
   Under what needs the owner stands **the server's band** (below).
2. **One line that says the state in words**: *Nothing needs you*, *1 thing needs you*, *3 things need you*, or *Asking every
   section…* while the sections are still answering. It is the number of the bar and of the 08:00 summary ("One list of
   needs", below), never a quiet section or a task marked known ("Quiet", below). A
   learner sees "The realm is quiet." under it when nothing needs her. *2 parts did not answer* is added when sections are
   silent or Argus could not look at something, and *Nothing needs you* never shows then ("When the server does not answer", below).
   It is the heading of the list:
3. **The rows that need you**, the failed thing first. Each row has the place's mark, who it is from and since when (the god's name
   and only that: *Zeus*, *Mnemosyne · since December 15*), what is wrong as its title (16 px, 600, no full stop), what else
   there is to know in lines of 14 px, and one verb-first button that goes there (`go` in `WORDS` where "Open <name>" says too little:
   *See backups*). What Argus did and what you can do are on his page, not here (4.86.0); a restart on its way, one that did not help
   and what Argus could not look at are still said:
   - **one row per broken thing on Argus** (4.40.0, see "Trouble first" below): a program that runs but cannot do its job,
     a check with no task card of its own (a media program, a drive), a failed task and, when checks.json declares a fix, the same press-and-hold button (**Restart Jellyfin**) beside **Open
     Argus**. A failed task's row also has **Mark as known** (the owner's; "Quiet", below)
   - every `alert`-level alert (docs/alerts.md) that is not about one of those: whose it is ("Hermes"), its message,
     and "Open <section>" when it links to one, else "Open Argus" (Argus's page showing that agent's tasks)
   - every server plugin whose status says it needs you: its line → its `action` ("Review argus-ui 4.15.0"); never a quiet one

   A row whose need is met **fades out** where it stood (200 ms, hidden from screen readers while it goes); a row that is new
   since the last draw slides in. Under reduced motion both just happen. Warnings stay on their cards on Argus's page.
4. **One box: the devices, then the sections** (4.86.0, `box()` in `web/js/home.js`; the owner had two other agents and the builder
   agree on it). Each line is one link of 52 px or more: its mark, its name (16 px, 600), what it says (14 px) and a chevron.
   - **Devices** first, when the host lists any: how many are on, and by name which are off and since when (*Laptop off since
     Sunday*) or not known (*Laptop · Status unknown*); three or more of a kind are counted. It opens Argus's list ([devices.md](devices.md)).
   - **A section with news**, in the owner's own order (Edit Today), never sorted by urgency: what needs him is above. **One place for
     each fact** (4.44.0): a section with a row above has no line. Argus (his news is the rows) has one only while there is something
     he has no answer about.
   - **A section that does not answer** has its own line, *Ariad-Node didn't respond*, with what it said last. It is never taken for quiet.
   - **Last, the names of those with nothing new** (*Nothing new: Daedalus Mail*), each a link that goes there with one press, so none
     seems to be missing (the owner, 2026-12-24: "Names on the page", in place of a count that opened a list). Only sections that
     answered with no line or with `"news": false` (below), not those hidden in Edit Today; a screen reader also hears what each says. With
     none the line is gone. Olympus and static plugins answer nothing, so they are not there.
   The box has a heading for screen readers alone.

**No Open list, no Sections tiles, no Edit Today on Today** (4.54.0, the owner's decisions of 2026-11-16, "One way to each
place" below): the bars reach every section, More holds the media players, the other pages and Edit Today. Today has one
reading column at every width (at most 880 px), so a computer reads the same as a phone.

**What needs you, in order of what it costs to leave it** (4.54.0, `needRank()` in `web/js/home.js`, a stable sort): what
broke and every alert first, then Mnemosyne (data: a backup with no copy outside the home), then Zeus (a deploy waiting for a
yes), then everything else (a skipped workout, a meal). Within a rank the bar's order. A row's title is its text's first sentence,
the rest stands under it (`.ndetail`, visual review item 5), so a long backup line is quick to scan.

## One list of needs (4.80.0)
What needs the owner is decided and counted in one place, `server/needs.py`. Today's number and rows, the number on the bar,
Argus's badge and page and the 08:00 summary ([phone-alerts.md](phone-alerts.md)) all read it, so they never disagree.
- **A row** is `{id, level, title, detail, place, n, also}`: what is wrong in one plain sentence, one more or none, the section
  to open, and how many things it stands for (a drive that is gone also counts the programs that went with it).
- **The broken things** come with `api/state` as `needs`: a failed task, a program that runs but does not do its job, an alert,
  once each. The page adds the sections that say they need him as each one answers; a section without a `count` is one thing.
  The summary asks every section itself. Not on the list: a task marked known, a quiet section, a warning, a test read that hangs.
- **When `systemctl` fails**, the pages open all the same and the list says *Argus could not read the tasks on this server.*;
  the server's band says it too, never *All quiet*. The reason is in LeafyGrove's log.
- **What is not there is on it too**: a check Argus refuses, a `checks.json` he cannot read, a section whose folder is left out or
  that did not start. Each says why (4.84.0).
- **Red or yellow.** A failed task whose timer runs it again is `warn`: a yellow bar on Today, a yellow card on Argus's page,
  with *Next try by itself: Sun 4:00 AM.* It still counts, since a weekly job that failed is a week away from
  its next try. Everything else that broke is `alert`, red: it does not mend by itself.
- **The order** is the one above (`cost()` there, `needRank()` in the page).

## Plain names for tasks (4.80.0)
A task's name on the host ("hermes-posters") says little. `~/.config/argus-ui/tasks.json` (or `ARGUS_TASKS`), read on every
refresh, gives a task the owner's own words:
```json
{"hermes-posters": {"title": "Film posters", "about": "Films play without them."}}
```
`title` (40 characters) is its name on its card, on Today (*Film posters failed*), in the summary and in the server's band
(*Running Film posters.*); `about` (160) is one sentence under it, best the one that says what a failure means. The service's
own name is then under **Details** on its card, with the log. Both are optional. No file, a broken one or a task that is not in it:
its own name, as before. For a transient job the key is its base name (`zeus-deploy`). Keep the file on the host: the repository holds no
real names.

## On a phone (4.52.0)
Below 600 px wide (the width where the bottom bar shows, `PHONE` in `core.js`) Today and Watch are drawn in the owner's order
of what matters, so Today fits one screen and Watch stays short when all is well (the owner, 2026-11-16: less scrolling,
a visual hierarchy by his priorities). Wider screens keep the layout above.

**Today**, top to bottom:
1. **The header** on two short lines: the name; the short date and the weather under it.
   Argus sits at 56 px beside both.
2. **What needs you**, first, framed red when something broke, on a solid card (the scene does not show through it). A
   broken task's red bar sits in the card's own padding, so every row's picture and words start on the same line. When nothing
   needs you, one band carries both *Nothing needs you* and, on the line under it, the server's line (`.needs.calm`, no leading
   dot), so the calm state costs one band.
3. **The devices and the sections** in one box, as on every width (above).

Edit Today, the media players and the links are in More (the bottom bar's last slot), not on Today (4.54.0).

**Watch** (the All view; a single group's page is unchanged):
1. Anything broken, as before.
2. **Devices**, before the groups.
3. **Groups**: a group whose tasks all work is one line (*All well · 4 tasks · 1 running*, plus checks, frozen and known
   counts) that opens its own page. A group with a failure, a task with an alert, or a message of its own stays open. On the
   phone All view, press *Show tasks* to reveal the cards for the powers, or open an individual group.
4. **What happened lately**: the three newest, then *Show more* / *Show fewer* (`aria-expanded`; it stays open across the 15 s
   redraw). Hidden when there are three or fewer. The *History* link jumps straight here.

Below 1240 px Watch uses the same summaries on tablets. From 600 px the groups precede the devices, and from 720 px
the devices and recent events sit beside each other. At 1240 px and above all tasks are visible in groups that share
rows. Devices and recent events occupy a column beside the groups. Only the page scrolls.

Argus's marker for something broken that is out of view (*See what needs a look*, above) sits bottom centre on a phone, just
above the bottom bar, in thumb reach; it moves up only to clear a control, so it never covers a task's state pill or buttons.

Crossing the width (turning a tablet, narrowing a window) draws the page again.

## One way to each place (4.54.0)
The owner's decisions (2026-11-16) replace *Sections or Open* (4.45.0): **the bars go places, Today says what needs you.**
- **Sections** are on the bars, in the owner's order (4.86.0, `BAR` in `web/js/core.js`): a phone's bottom bar has Today, Ariad-Node,
  Mnemosyne, Mentor and More; a computer's top bar has Today, Ariad-Node, Mnemosyne, Mentor, Argus, Zeus, a section that opens
  elsewhere, Olympus and More, as far as they fit. Every other section is in More at every width. A section's news is one line on Today (above); there are no tiles.
- **A section that opens elsewhere** (a studio on the same machine, served by its own program) is a section like the others,
  set in `links.json` with `"section": true` ("Links to other pages", below). On the computer it is a pill on the top bar,
  right after Zeus, with the opens-elsewhere mark (`LINK_MARK`) and read out as "…, opens another page"; on a narrow strip it
  folds into More after Olympus. On a phone it is the last row of More's sections. It never takes the bar's "you are here" (it leaves
  LeafyGrove). Its name is `links.json`'s `name` (or the owner's name for it in Edit Today); the repository never holds it.
- **More**, top to bottom (`#moreSheet`, `drawMore()` in `web/js/core.js`), after **Search** (below), its first row:
  1. the sections the bar leaves out (a phone: every one but Today, Ariad-Node, Mnemosyne and Mentor; a computer: the pills
     folded off the strip, then those that are never on it), each with its mark, its name and its live line (12 px; `placeLine()`:
     "All 6 tasks well · 1 known", a status line, a version);
  2. **Media**: Jellyfin and Audiobookshelf (`media.json`; never on the top bar; a section of their own, like Mealie, is not
     repeated here);
  3. **Other pages**: the `links.json` entries that are not sections;
  4. **Settings**: Phone alerts, Mute sounds (a phone; the strip has its own on a computer), E-ink mode ([eink.md](eink.md)), Wallpaper (the owner's, 4.72.0:
     a panel to pick and tune the background, docs/scene.md "Wallpaper") and Edit Today (the owner's).
  An empty part has no heading. Esc, Close or a tap outside gives focus back to More.
- **An integration** (a recipe app, a workout log) is a section when LeafyGrove reads from it, through status v2 (below);
  Mealie is the first (4.53.0, docs/mealie.md); Mail reads the Purelymail inbox (4.75.0, docs/mail.md). Its own site is in Media when `media.json` names it, never twice.

## What the server is doing now (4.44.0, 4.86.0)
A band under what needs you, for the owner only: the server's name, one status under it, and the Desktop / Game switch at the right
([modes.md](modes.md)). The status is one thing, the first of these that is true, only from what was looked at (`doing()` in
`server/argus_ui.py`, `status()` in `web/js/home.js`):
- **Its tasks could not be read.** `systemctl` gave no answer. Never *All quiet* then.
- **Game running · Local AI paused.** Medusa's game guard says a game runs (its record
  `~/.local/state/medusa-gameguard/frozen-by-me.json` lists what it paused, or its alert file is there; docs/memory.md). *Paused* is
  said only of a task that systemd says is stopped, its timer too. A task ending in `ollama` is *Local AI*, any other its agent and name.
- **Restarting Jellyfin.** The watch restarts a program.
- **Running Hermes media and Zeus deploy.** A task's run is in progress, a timer's or one run of a transient job (a deploy, a
  oneshot, a job started with `systemd-run`). A service that is always on is not one. More than three: the first three *and 2 more*.
- **Game mode on · No game running.** Without a game guard on the host, or when its record cannot be read or it failed, nobody
  knows whether a game runs: *Game mode on.*
- **All quiet.** None of these (*No task running.* while the mode is unknown). While the server is silent it adds from when that is (*All quiet · at 9:41 PM*).

**A press on it opens the rest** in a window over the page: the mode and since when, whether a game runs, what is paused for it,
what is on the guard's list and not confirmed, everything that runs now, and a way to Argus. Nothing on the page moves.

The name is `SERVER` in `~/.config/leafy/realm.json` (`LEAFY_REALM`; the same file Mentor fills `{{SERVER}}` from, docs/mentor.md), at
most 40 characters; without the file or the key it says *The server*. The repository never holds the name. The game guard's record
path can be moved with `ARGUS_GAMEGUARD`.

**The band** spans Today's column. The name is its heading, 16 px at 600 in the name colour, the status 14 px in the words colour. The
colours are the theme's (`"colors"` in `theme.json`, docs/themes.md): the Leafy Realm theme uses the server's own purple and green,
background `#3a2a5e`, border `#5b4a85`, name `#7bd88f` (7.21:1 on the background), words `#cbb8ff` (7.08:1). A theme without colours
gets the page's neutral panel colours (name 12.19:1, words 7.00:1 on `--card`).

## Films, shows, audiobooks and recipes (4.44.0; Mealie 4.48.0)
The media players' own pages, and Mealie's recipes, (they are other sites, not LeafyGrove sections) are listed when the host
says where they are, in `~/.config/argus-ui/media.json` (or `ARGUS_MEDIA`), read on every refresh (since 4.54.0 they are
in More under **Media**, not on Today, "One way to each place" above):
```json
{"jellyfin": "http://<host>:<port>/", "audiobookshelf": "http://<host>:<port>/", "mealie": "http://<host>:<port>/"}
```
Only these three keys count (any case); each must be an `http://` or `https://` address, at most 300 characters, with no
spaces or quotes (a player on the tailnet or the home network is often plain http). Anything else, a broken file or no file:
no chip. They show as **Jellyfin · Films and shows**, **Audiobookshelf · Audiobooks and podcasts** and **Mealie · Recipes**
(a plain service: no agent's name on it), plain links with
`rel="noopener noreferrer"` (no referrer, no hold on LeafyGrove's window), for the owner only. Keep the file on the host; never
commit it. They are in More, never on the strip. Mealie's address is not listed under Media: Mealie is a section.
The `mealie` address also links each recipe in the Mealie section to its page in Mealie (docs/mealie.md).

## A section's card: status v2
`GET api/<id>/status` → `{"line": "…", "needs": true, "action": "Study 5 due cards"}`. `line` is required for anything to show;
`needs` (only `true` counts) puts the plugin in the rows and in the number on Today; `action` is the button's label,
verb-first, at most 32 characters, and defaults to "Open <name>"; the server cuts a longer `action` (32) or `line` (160)
after the last whole word, with "…" (`clip()`, 4.45.0; before, it cut inside a word). LeafyGrove passes on only these fields, `count`,
`failed` and `news` (docs/leafy-plugin.md) and never errors: `{"line": null}` when a plugin has nothing, with `"failed": true`
when it broke (4.79.0, "When the server does not answer", below). A plugin that answers only `{"line"}` keeps working and simply never
needs you. **A new section (workouts, meals, music) gets its line on Today by answering this, nothing else.** Mentor answers
`needs` when cards are due; Memory (docs/memory.md) when the newest snapshot is older than 8 days or the job failed. To the
owner, the server answers for a quiet section (Mentor, "Quiet" below) with its line, `needs: false`, no `action` and no
`count`, whatever the plugin said.

## Finding your way (4.36.0)
One list of places, in this order, drawn three ways (`sections()` and `drawNav()` in `web/js/core.js`):
**Today, Ariad-Node, Mnemosyne (the Memory plugin), Mentor, Argus, Zeus (the Throne plugin), a section that opens elsewhere,
Olympus** (those are the bar's), then Controllers, Spartamelee, any other plugin, then the links to other pages and anything "coming later".
**A section that belongs to a god is called by the god's name, and only that, everywhere** (4.45.0; the owner: "I need it as
the ONLY title"): the bar, the strip, the More sheet, its line on Today, its page heading and the "who" line of a row. The
name comes from the theme's agent (`WORDS` in `server/argus_ui.py`; `word_of()` there for the heading, `wordOf()` in `core.js` for
the bar and the rows), so another theme's god names it there. Sections with
no god keep their own name (Spartamelee, Ariad-Node, the links). Buttons stay verb-first ("Open
Argus"). Addresses and ids do not change (`/watch`, `throne`, `memory`); the plain words of before (Watch, Study, Approvals,
Backups, Playground) are kept in `WORDS` under `found_by`, with other words for the place, and Search finds it by them.
- **On a phone (under 600 px)**: a bar at the bottom edge, in thumb reach, with five slots: Today, Ariad-Node, Mnemosyne, Mentor
  and **More**. Each slot is as wide as its name, so no name is cut; words set much larger take a second row, and the page ends above it. More opens a sheet from the bottom with every other place, the media, the links ("Other pages") and Settings
  (4.54.0, "One way to each place" above);
  Escape, Close or a tap outside shuts it and gives focus back to More. While you are on a place inside More, the More slot
  is the current one and a screen reader hears its name (not drawn: the bar keeps one shape on every page). The bar keeps clear of the phone's own gesture bar (`env(safe-area-inset-bottom)`), and
  the page and the scene end above it, so nothing hides behind it.
- **Wider screens**: the same places as a strip across the top (a rail down the left on an ultrawide, docs/ui-plan.md §14),
  ending in **More**, then **Search** and Mute sounds. The strip is always one row inside the screen (4.44.0): when the places do not
  fit (a laptop, a phone on its side), the weather goes first (Today has none, so Search keeps its place from page to page), then Search drops its *Ctrl K*, then the pills their second line (still read out), then the last
  pills fold into More, never Today or the place you are on; widen the window and they come back. Nothing scrolls sideways and
  nothing passes under Mute. More here holds the folded places, the media, the links to other pages and Settings (**Phone
  alerts**, Wallpaper, Edit Today), so Phone
  alerts has a way in at every width; on a place inside it, More is the current one and a screen reader hears its name (no
  second line on screen: it made More, and so the strip, change shape from page to page). The strip has one shape on every
  page at a given width.
- **Each place**: its one name and its medallion. **Today** has the one count, gold, when something needs you (4.86.0, `needTotal()`):
  failed tasks and alerts, not those marked known, and each section whose status says it needs you (its `count`, else 1; never
  a quiet one). A screen reader hears "Today, 2 need you". Only a
  link or a coming-later place has a second, smaller line (what it is).
  The number sits on the medallion's corner; while one shows, the label is moved 4 px right so the number keeps 6 px
  clear of it, two digits too (4.45.0). It is moved, not given a margin: the pill keeps its width, so a count that comes or
  goes never reshapes the strip.
- **Medallions**: Zeus and Mnemosyne wear their own (the Throne and Memory plugins have none of their own). Today (four squares), More (three dots), Controllers,
  Spartamelee, Ariad-Node and the links keep plain placeholder marks until the owner chooses.
- **Keyboard**: every slot and row is a link or button, in reading order after the page; the current one has
  `aria-current="page"`; focus rings show.
- **A press answers at once** (4.82.0): the place you press is marked on the bar while its page is still on the way. When that page has
  not come after 5 seconds (you stopped it), the place you are on is marked again.
- **Motion with meaning**: a section arrives with a 200 ms fade; the More sheet slides up (200 ms). On the bars nothing moves
  (4.86.0): the teal line is at the place you press at once, and only colours change under the pointer. Under reduced motion none of it moves.

## Search (4.85.0)
One window finds everything (`web/js/find.js`), for the owner: **Ctrl K**, the button at the end of the strip, the first row of More.
- **What it finds**, at most five of a kind, with how many there are: *Places* (every section, More's players and links, each
  agent's own page of tasks, Ariad-Node's pages), *Projects* (Ariad-Node's tracker, the archive too) and *Books and papers*
  (titles in Mnemosyne's catalog, `api/memory/library/catalog?title=`).
- **Each result says in one line what it is.** A section's line is `does` in `WORDS` (`server/argus_ui.py`), else its plugin's
  `subtitle`; a project's is its next step. With nothing typed the window lists every place, to read what each is for.
- **Plain words.** A place is found by its name, by the words in `found_by` (*approvals* finds Zeus, *backups* Mnemosyne) and by its
  line. Each word typed has to begin a word there; a match in the name comes first. A new section gets its words in `WORDS`.
- **Titles** are found whatever their capitals and accents, from the first letter typed. The title that is just what you typed comes
  first, then those that begin with it, those with a word that begins so, and last those with it inside a word (*design* in *redesign*).
- **What did not answer is said** (*Ariad-Node did not answer, so its pages and projects are not here.*), and *Nothing found*
  only when everything was looked at. The places need no server.
- **/** goes to the room's own search field where there is one (`input[type=search]` in the page), else to Search. In a text
  field it types a slash, and a section that uses the key itself keeps it.
- **Inside a frame the keys belong to the page in it** (a game, the library, a page of Ariad-Node): Ctrl K and / do not reach
  LeafyGrove there. The Search button does, or a click outside the frame first. From outside, / puts the keyboard into the frame.
- **Keys**: up and down choose, Enter opens, Escape closes and gives the keyboard back to where it was. The window opens
  without motion, and its field stands still while the results change.
- A title opens in Mnemosyne's section (`memory?source=<id>`): that one work, with its details.

## Who sees what
`role()` in `core.js` reads `role` from the server's state: `owner` sees every place; `learner` sees Today and Mentor only
(and on Today only Mentor's row and card; Mentor is not quiet for her, it is what she studies). Until the server sends a role, everyone is the owner. A learner who opens any other place (an old link, a typed address) lands
on Today, and the page shows her no Argus: no alarm badge, no words about the owner's tasks, no chime, no way into his page,
no "Mark as known".
**This only hides places in the page; it protects nothing.** Every address and every `api/...` still answers to anyone who can
reach the server. The server's own check comes with sign-in.

## Quiet (4.45.0)
What Today, the phone and the 08:00 summary keep still about, in **one place**: `server/quiet.py` (the owner, 2026-11-13: "the
cognitive annoyance of the alert is taking up space, same with Mentor. I don't need Mentor notifications like EVER").
- **Quiet sections**: `quiet_sections()`: the default set `DEFAULT_QUIET = {'mentor'}` plus the sections the owner switched
  off in Edit Today (4.50.0, `quiet` in `today.json`), never `NEVER_QUIET = {'throne'}` (Zeus, 4.50.1). For the owner a quiet section never needs him: its line on Today keeps
  its line ("6 cards due"), but the server answers its status with `needs: false`, no `action` and no `count` (so no row, no
  number under "N things need you", no "Study 10 minutes" button, no dot or count on the bar, the strip or More), an event about
  it never buzzes the phone, and it is never in the daily summary. The page gets the set as `quiet` in the owner's state and
  checks it again (`isQuiet()` in `core.js`). A learner's page has no quiet set.
- **Known, low priority**: a failed task the owner already knows about (a login that ran out, to renew some day). **Mark as
  known**, a plain button on its card on Argus's page and on its row on Today (the owner's; no hold: it changes what reminds
  him, not what runs), sends `POST api/known` `{"job": "<task>", "on": true}`; a toast says *<task> is marked as known, low
  priority. It comes back if it fails another way.* with **Undo** (focused). While the answer comes the button is busy
  (`aria-disabled`, a dashed edge; not faded, so its focus ring keeps its contrast), never `disabled`, so keyboard focus
  stays on it: a refused or lost request (no answer in 15 s counts as lost) leaves focus there, and a reader who moved on
  while it waited keeps their place and their view (focus goes to Undo, before the page redraws, only if it was still on
  the button). Undo stays in the toast, busy, until its own answer; then focus goes once, straight to the button that came
  back. A refused or lost Undo keeps an Undo in the toast, focused, to try again. Marked, the task leaves "N things need you" and
  every count, never buzzes, is not a need in the summary, and Argus's line (in More) says so quietly: *All 12 tasks well · 1 known*. On
  Argus's page it stays (sorted below the others; the view follows it when he marks it there and waits for the answer), all in grey (`.card.known`: its pill in `--frost`, its name and values in `--powder`), with *Known, low priority · marked today, 5:40 PM*
  and **Unmark** (`"on": false`).
- **It comes back by itself.** The mark keeps the failure's **fingerprint**: systemd's `Result` and `ExecMainStatus` and the
  codes of the task's failing checks (`exit-code/1/`, `fingerprint()`). The server checks every mark on each state and every
  `KNOWN_EVERY` seconds (`reconcile()`): the mark goes when the task works again (a run ended well, or an always-on task runs
  with its checks passing) and when it fails another way (a new fingerprint, e.g. exit status 2 instead of 1). It stays while
  the task is frozen, in the middle of a timer run, or missing from systemd's list for a moment.
- **Stored server-side**, so it survives restarts and deploys: `~/.local/state/argus-ui/known.json` (or `ARGUS_KNOWN`),
  `{"<task>": {"fp": "<fingerprint>", "at": "<ISO time>"}}`, written atomically. `api/known` answers 400 for a bad request or
  an unknown task, 409 for a task that is not failing, 403 to a learner (the usual POST checks first).

## Edit Today (4.50.0)
The owner makes Today his own (`web/js/today-edit.js`, `server/today.py`). **Edit Today** is the last row of More, under
Settings (4.54.0; the owner's only): on Today it closes More and starts; elsewhere it goes to Today (`<base>/#edit`) and starts
there, once (the address loses `#edit`, so a reload does not start it again). It is a mode: Today's place becomes three
lists, with **Done** and **Cancel** at the top and the bottom, and nothing is kept until Done. Going to another section is the
same as Cancel.
- **Sections**: every section Today can give a line, each with **Show** (its line on Today when it has news), a name field
  and **Move up** / **Move down**. A god's section
  (`godOwned()` in `core.js`: a `WORDS` god or one of the theme's agents) has no field: a god's name is the only title (4.45.0).
  A new name shows wherever the section is named (`wordOf()`): its line, the bar, the strip and More. A hidden one keeps its
  bar slot, its place in More and its row under "N things need you" when it needs him.
- **Links in More** (4.54.0; was *Open*): every player and link, each with a name and Move up / down; the order and the names
  are More's. There is no Show and no group any more (a saved `hidden` or `groups` is ignored and dropped on the next save).
- **Reminders**: one switch per server section (the ones whose status can say "needs"). Off, it is quiet (see *Quiet* below):
  its line stays, but it never asks for him on Today and never buzzes his phone. Mentor is always off and locked
  (*Never reminds you*). **Zeus is always on and locked** (*Always reminds you*; 4.50.1, the owner: "Lock Zeus on"): he asks
  for the owner's yes (deploys, merges, root changes), and off, those requests would leave Today and never buzz the phone, so
  work would wait without him knowing. The server keeps it so (`NEVER_QUIET = {'throne'}` in `server/quiet.py`): `throne` in
  `today.json`'s `quiet` (by hand, or from an older page) is ignored, and a save that sends it is kept without it, not refused.
  A locked switch is disabled but keeps its name and state in words, so a screen reader still says what it is; Zeus's has a
  line under it, tied with `aria-describedby`: *Zeus asks for your yes before deploys and merges, so he always reminds you.*
  **Mnemosyne's** switch has one line under it, tied to it with `aria-describedby`: *Off also leaves the backup line out of
  the daily summary.* (The summary does not ask a quiet section: `statuses()` in `server/argus_ui.py`.)
  Argus has no switch: a failed task always counts (*Mark as known* is the way to set one aside).
- **Reset to default** fills the lists with the default; Done keeps it (the file then holds only `{"v": 1}`).
- **Keyboard**: every move is a button; after a move the keyboard stays on the same button of the same row (or on the other one
  when it reached the end). Edit opens with the keyboard on its heading; Done and Cancel give it back to More.
- **Stored server-side**, so every device shows the same Today and an update keeps it: `~/.config/argus-ui/today.json` (or
  `ARGUS_TODAY`), next to `links.json`; an install never touches that folder. Only what differs from the default is kept:
  ```json
  {"v": 1, "tiles": {"order": ["memory", "argus"], "hidden": ["olympus"], "names": {"spartamelee": "Games"}},
   "open": {"order": ["link:/notes/"], "hidden": ["media:audiobookshelf"], "names": {"link:/notes/": "Notes"},
            "groups": {"link:/notes/": "Daily"}}, "quiet": ["memory"]}
  ```
  The links' keys are `link:<href>` and `media:<id>`. A section or link not in a saved order comes after the ones that are, in its
  own order, so a new one shows up at the end. **No file**: the default layout. **A broken file** (not JSON, a wrong shape, over
  64 KB): Today shows the default and a line above it says *Your Today settings (today.json) could not be used (…), so Today shows
  the default layout. Save from Edit to replace them; the old file is kept beside it.* The next save moves it to
  `today.set-aside-<date>-<time>.json` first; nothing is overwritten. Entries it no longer knows (a link removed from
  `links.json`) are harmless and dropped on the next save.
- **`POST api/today`** with the layout or `{"reset": true}`: the owner's (a learner gets 403 and has no button), after the usual
  POST checks; a body up to 16 KB; checked strictly (names 1 to 40 characters, at most 64 entries in a list, keys up to 300
  characters, no rename of Today; a name saved for a god's section is never shown), 400 with the reason and nothing saved; written atomically (a `.tmp`
  file, then a rename). Answers `{ok, today, msg}`. Every name is drawn with `esc()`. `api/state` carries `today` (and
  `today_problem` for a broken file) in the owner's state only.

## Links to other pages (4.25.0)
Pages on the same machine that aren't LeafyGrove's own (a studio, a dashboard) are listed in `~/.config/argus-ui/links.json`
(or `ARGUS_LINKS`), read on every refresh:
```json
[{"name": "Notes", "what": "Pages", "href": "/notes/"},
 {"name": "<Studio name>", "what": "Studio", "href": "/<studio path>/", "section": true}]
```
`href` must be a path on this host (`/…`) or an `https://` address; anything else (`javascript:`, `//other-host`) is dropped,
as is a broken file. At most 8. **`"section": true`** (4.54.0; only the JSON value `true` counts, not `"true"` or `1`) makes
the link a section that opens elsewhere: a pill at the end of the computer's top bar and a row in More's sections on a phone
("One way to each place", above). Any other link is a row under **Other pages** in More, with the opens-elsewhere mark. Keep
the file on the host; never commit it (a real path or name there is the host's, not the repository's). `group` (4.45.0) is
no longer used.

## The first moment (4.82.0)
A page is right before any script runs, so nothing jumps while it opens.
- **The server writes who the section is** (`head()` in `server/argus_ui.py`): the heading, the line under it, the medallion, the
  tab's title, and the classes the layout follows (`side`, `today`, `play`). The names come from one table, `WORDS`, which the page gets
  in its state for the bar and the rows. The page itself writes only what moves: Today's greeting (the reader's clock), Argus's
  count, and the device's name on Phone alerts; for the first and the last the line is kept free.
- Behind `tailscale serve --set-path /argus` Argus's page arrives at the server as `/argus`; through Serve that is taken as his page.
  Anywhere else it is Today. The page looks at its own address and has the last word on these two.
- **One question for all the tasks** (`tasks()`): the state asks `systemctl` for the names, then once for all of them, and once for the
  mode (docs/modes.md, its own memory of 2 seconds). It was three calls for each task. The answer is kept for 5 seconds
  (`ARGUS_TASKS_CACHE`), so a page and its sections share it, and forgotten with every POST and with a restart by Argus himself,
  so an action always shows in the next state. The known marks, which decide what stays quiet, are always read anew, and
  the next state shows that same reading.
- **A `systemctl` that hangs holds no page** (4.84.0). The tasks and the mode are each a `Reading` (`server/reading.py`): who asks
  while it is being read waits for that answer, its error too, so nobody queues for an attempt of his own. A page waits 7 seconds at
  most (`PAGE`), for the tasks and the mode together, so no connection is held for long; then it gets the answer before, when that is
  less than a minute old (`OLD`) and nothing was done since. The daily summary, the known marks and the phone wait for the real
  answer: slow is not broken. When the tasks gave no answer the mode is not asked for: it is unknown. A new question to
  `systemctl` that a page waits for goes through a `Reading` too.

## When the server does not answer (4.79.0)
Old news never looks new. `live` in `web/js/core.js` holds from when the state is (`since`: when it was asked for), whether what
shows is from then (`old`) and whether the server answers (`ok`). One rule says when news is old, the state's and each section's:
after 20 seconds, or when it is from a time that has not come yet, because the device's clock was put back (`isOld()`). An older
question that is answered after a newer one is dropped: questions are counted, not timed.
- **A miss** is no answer to `api/state` within 8 seconds, an error status, or something that is not a state. After one miss the page
  asks again a second later and says nothing: one lost or slow request is not an outage.
- **The second miss in a row**, 32 seconds after the last good answer at the latest: one line under the bar says *<name> does not
  answer. What you see is from 9:41 PM.*, on every page, also while a press still waits for its answer; it stays at the top of a
  scrolled page. The page keeps what it has. The green marks go grey (`html.old`), the heading here speaks of then (*Nothing needed
  you at 9:41 PM*), and so do More's lines. The buttons that send are off: they keep their place and keyboard focus
  (`aria-disabled`), and a press says why nothing was sent; Undo in a message stays for when the server is back. The next good
  answer takes all of it back. Each such button is marked `data-sends` where it is made (`holdConfirm` marks its own): Pause and
  Run, Mark as known, Undo, Mentor's and the library bin's too. A new button that sends needs the mark, nothing else.
- **A refusal** (403 and the like) is told as one, in the server's own words: *<name> refused this page: ...*
- **One section is silent** while the server answers (its status broke, or never came): its row or line stays and says *Zeus did
  not answer. Last said at 9:41 PM: 1 deploy waiting*, without the last part when this page never heard from it. It has a line
  even when Edit Today hides it, since the heading counts it (*2 parts did not answer*). A quiet section is not counted: it never needs him.
  A section that refuses (403, 404) has nothing to say and is not silent.
  Each answer is drawn as it comes, so a slow section never hides what the others just said. A section whose answer is old says
  *Last said at 9:41 PM: ...* until the next one comes, and the heading then says *Asking every section…*, not *Nothing needs you*.
- **Argus is a part too** (4.83.0). While he does not know whether a checked thing works (`unseen` in `api/state`: its names, never
  one that rests on purpose), he counts as one more part that did not answer, here and in the 08:00 summary, and his line says
  *Argus has no answer about Media player.*
- **A page nobody sees** (another tab, a minimized window) asks for the state alone, about once a minute, and draws nothing: Argus
  still counts, and chimes when something newly fails. The weather waits too. Seen again, the page draws what it heard and asks at
  once. When nothing was heard for over 20 seconds (a locked phone runs no page at all), the line says so at once: *What you see is
  from 9:41 PM. Asking again…*, and the marks and the heading are those of old news; the buttons stay on until two misses. An
  answer to a question from before the sleep is old news too.
- **On the server** a section's status is asked one call at a time: the next one waits 6 seconds at most (`STATUS_WAIT`), then
  answers `failed`. A section that hangs so keeps one thread, not one more every 15 seconds.

## Behaviour
- The page refreshes every 15 seconds like the others: it draws at once from what it knows, then asks the server plugins
  again. A card still waiting for its answer says "Checking…". An unchanged page is not redrawn, so focus and a running
  fade stay put; when it is redrawn, keyboard focus stays on the link or button you were on (`keepFocus()` in `core.js`, as
  on Watch: the same control in the new page, or the one in its place, else the page's heading; never the page body).
- **One strong button**: only the top row's main button (its fix when it has one, else its way there) is filled in the
  bolt's gold; every other row's buttons, and **Mark as known** on any row, are outlined, the same size: snow words and a 1 px frost border on the card, the
  plain focus ring. The eye goes to one thing first.
- Every row button and line is a plain link at least 44 px tall. On a phone the buttons stand under the words, on their
  left edge (4.86.0), with no sideways scrolling at 360 px.
- The last thing on every page scrolls clear of the phone's bottom bar (checked at 360 x 800 on every section and Phone
  alerts, `tests/today-layout.test.js`).
- Each part sits on one quiet panel so it reads over the scene.

## Trouble first (4.40.0)
The owner reads this page mostly on a phone and is not a programmer. When something is wrong, the page says **what is wrong, what
Argus did, and what you can do**, before anything else, on Watch and on Today. `troubleItems()` in `web/js/core.js` gives each
broken thing on the server's list ("One list of needs", above) its words and buttons, in the list's order: programs that run but
cannot do their job (they have a fix), checks with no task card, failed tasks, then agents' alerts. Each entry is drawn as a **block** on Watch (`troubleBlock()`, in a "2 things need a look" panel above
the groups), with three plain lines, and as a shorter **row** on Today: the first of them, and its button (4.86.0):

1. **What is wrong and since when**, with whose it is: *Jellyfin runs, but cannot read its drive* · *Mnemosyne · Argus · since 4:50 AM*
2. **Argus:** what he did, or would have done (the check's `note`, docs/checks.md), without repeating his name: *Did not restart it
   and waits for your yes.* A program whose drive is gone: *Waits for the drive: a restart would not help until it is back.* Queued:
   *Your restart is being sent.* (his own: *His restart is being sent, as you allowed.*); once it is really sent: *Restarting it now,
   as you asked* (his own repair: *Restarting it now by himself, as you allowed*)*. Looks again for up to
   90 seconds and tells you if it helped.* When Argus could not look again: one more line, *Argus has not been able to look again
   since 5:52 AM.*
3. **You:** what you can do: *Hold the button to restart Jellyfin once. Argus looks again for up to 90 seconds and tells you if it
   helped.* A drive that is gone says to plug it in again; a failed task says to read its log and press Run.

The trial day's note reads *Today he only notes what he would do: he would have restarted Jellyfin.*

**A drive that is gone comes first**: its block is the first (the eye goes to the cause), and the programs whose only problem is
that drive (and a second check of the same drive) are one line under it, *Also waiting for this drive: Jellyfin, Audiobookshelf*, in place of a block each, on Watch and
on Today (they still count, one each, on the bar and in the panel's heading).

When checks.json declares a `fix` for the check (and the problem is not the drive itself), the block has **one press-and-hold
button**, *Restart Jellyfin* (`"say"` of the fix, else its units), in the bolt's gold look on the top row (outlined on a lower one, "One strong button" above), made with `holdConfirm`, for the owner
only. Holding it 3 seconds sends `POST api/watch/fix` once (docs/checks.md "Your yes from the page"); the toast says what the
server answered, and the block says *Restarting it now, as you asked* until Argus knows. It then ends on *Works again* (the row)
or *You restarted Jellyfin at 4:52 AM, and it did not help.* (the block). A refresh never redraws a button that is being held, or one that is armed (the click-twice path of a screen reader).

**Every check is on Watch while it works too.** A check whose `job` is a task card adds one line to that card, *Works · since
4:50 AM* (*Works again* after a failure). A check with no card gets a **compact row** under the agent that owns it (the agent of
its `job`, else Argus): a dot, its title and *Works · since …*, *Running, but not working: cannot read its drive · since …*,
*Not known yet: …* or *Restarting…*. Such a check is counted once: the alert the server makes from it is that row, not a second
card.

**What happened lately**, at the end of Watch: the newest 10 events (`api/events`) as plain sentences (the event's title, then
its body) with a relative and an exact time (*12 minutes ago · Wed, Nov 11, 4:50 AM*, an HTML `<time>`). With none:
*Nothing has happened since <the time the server started>.*

## The satellite eye (4.40.0)
The owner's words: the pointer still draws Argus's eyes while something is red; he should grow a satellite red eye that travels to
the broken card and glares at it. On Watch (owner only), `satellite` in `web/js/core.js`:
- **One eye leaves him.** A copy of his own red eye (his markup, cloned: no new drawing) travels once, 750 ms along a lifted
  curve (`fx.travel`), from his face to the **top-right corner of the first trouble block**, and stays there. His red eye shows
  its lid shut while it is out. It travels only when the trouble starts (the change itself draws the eye); a refresh with the
  same trouble does not move it again, and a new first block simply gets it.
- **It glares**: squinted, red, with a glow that pulses 4 times (4.8 s, under the 5 s of WCAG 2.2.2), then holds still.
- **It never covers anything**: the block keeps a 60 px gutter on its right for it (44 px eye). Checked at 360x800, 412x915 and
  1440x900.
- **Several broken things**: it goes to the first in the page's order, and a small *1 more* / *2 more* under it says how many
  others there are (they are all listed in the panel). **Every new one is noticed** (4.40.0 review): the page keeps the set of
  broken things, not only the first; when the set grows, the eye pulses once more where it stands (no travel) and the sentence
  says the new one with the count (*Extra is running but not working. Now 3 things need a look.*); when one leaves and others
  remain, the sentence says the new count, without a pulse. Reduced motion: the words only.
- **Out of view**: when the block is scrolled away, an edge marker appears on the right edge (from the top; from the bottom bar up if
  the block is below): the pill *See what needs a look* with an arrow for 5 seconds after it appears or after the set of trouble
  changes, then an arrow-only round button of 44 px with the same name. On a phone it sits bottom centre instead, just above the
  bottom bar (4.52.0). **It never rests on a control**: after every scroll and resize it takes the first spot along its edge (on a
  phone, up its centre column from the bar) where it touches no button, link, other control, task state pill or toast (4 px
  clear); where there is none, it waits out of sight until there is. Checked by a scroll sweep at 360 and 412 px (0 % of every control covered). A
  tap scrolls back to the block. Reduced motion: it changes without a transition.
- **His other eyes look at that block, not at the pointer**, while anything is red (`look.fix`). Carrying a bolt and holding a
  button still come first.
- **Said once**: the eye is `aria-hidden`; one polite live sentence says the same, once per change (*Jellyfin is running but not
  working, and 1 more thing needs a look.*). When the trouble ends the eye flies home and the sentence says *All is well again:
  nothing on Watch needs a look.* **Not across a restart of the server**: until the server's first round after a start has finished
  (`watch_ready: false`), it serves the saved verdicts (a known breakage stays broken) and the page does not say all is well or send
  the eye home. A check that cannot be looked into while nothing is broken does not keep Argus red: the server itself keeps a known
  breakage broken through unknown and stale rounds (docs/checks.md), so a real recovery calms him, his badge goes and his name says
  all is well.
- **Reduced motion**: no travel and no pulse; the eye is simply at the block.
- A learner never sees any of it (no Watch, no eye, no fix buttons, no rows about the owner's programs).
