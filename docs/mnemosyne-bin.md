# Mnemosyne's bin: one door into the library (4.73.0)

Everything new reaches the library through the bin: a paper downloaded on the phone, a book on the e-ink
tablet, an agent's research report, a note from another PC. It waits there until a **sorter** says where it
belongs and the **owner** approves it. Only then is it published, add-only, after a backup of the catalog.

| Who | Does | How |
|---|---|---|
| The owner, from any device | uploads files | Library page → **Open the bin** → **Upload files** |
| An agent or a feeder job | drops files | `bin_cli.py drop <file>`, or a copy into `drop/` |
| A sorter: Claude, Codex, Antigravity or a person | proposes add, reject or keep for each item | `bin_cli.py propose …` |
| The owner | approves, rejects or keeps; publishes what is approved | the Bin view: **Approve**, then **Publish approved** (hold) |

A sorter never approves and never publishes. The tool has no command for either.

## Where it lives

On {{SERVER}}, next to the catalog: `~/.local/share/argus-ui/plugins/memory/bin/` (or `ARGUS_LIBRARY_BIN`).

```
drop/                     files to take in (+ optional <file>.origin.json: {"device", "note"}, at most 4 KB)
  .duplicates/ .too-large/  drops the bin could not take, set aside (never deleted)
  .links/ .unreadable/      symbolic links (never followed) and files this server cannot read, set aside;
                            a sidecar that is not a small regular file goes to .unreadable, its file is taken without it
uploads/                  uploads in progress (removed an hour after their last piece; at most 8, a ninth drops the oldest)
items/<id>/               one arrival: original.<ext>, item.json, proposal.json, decision.json, origin.json
staging/                  the last review (replaced by the next one)
```

A drop that fails for any other reason (the bin's own folder, the catalog) stays where it is and is tried again on
the next pass; the page counts it ("could not be taken in this time"). A full or failing disk ends the pass and sets
`disk` in the answer: every drop waits, the page says "The server's disk is full or failing", and the bin can still be
listed and decided. A drop that would take the bin past 10 GB waits too (`full`). A set-aside file is named
`<seconds>-<name>` (`<seconds>.<n>-<name>` if that is taken; a file and its sidecar share one prefix), so nothing set
aside is ever written over.

An item id is `YYYYMMDD-HHMMSS-<12 hex of the file's sha256>`. Its state is `new`, `proposed`, `approved`,
`rejected`, `kept` or `published`. The same bytes are never stored twice: a file already in the bin, or already
in the library, is answered "Already in the bin." / "Already in the library: <title>." and not kept again.

## The sorter's job

The tool is installed with the plugin. From another machine:

```
ssh <host> 'python3 ~/.local/share/argus-ui/bundled/memory/bin_cli.py list --state new'
```

1. `list --state new` (it first takes any settled drops). Each item shows its name, format, size, where it came
   from and when.
2. For each item: `text <id>` shows the text the publish step will extract, and its health. `collections` lists
   the library's collections; reuse a name when one fits. `search <words>` finds sources that may already hold it.
3. Propose exactly one thing per item, with a reason in plain words the owner can judge on a phone:
   - **add**: `--collection` (an existing name, or a new short one), `--title` (the work's real title, not the
     file name), `--kind` (`paper`, `book`, `summary`, `note`, `guide`, `learning`, `unknown`), and when known
     `--authorship` and `--url` (https only). Say in the reason anything doubtful ("scan: text will be held").
     A 3D model (format `glb`, `gltf`, `fbx`, `obj`, `stl`, or a `zip` holding one) is always `--kind model`, and
     only a model can be; `text <id>` shows its model card (see "3D models" below).
   - **reject**: not library material (build logs, duplicates, screenshots of nothing). Name the source it
     duplicates with `--duplicate-of <source id>` when there is one.
   - **keep**: you cannot tell; the owner will look.
4. Stop there. The owner approves on the phone; up to 25 approved items are published per review.

```
bin_cli.py propose 20261203-101500-ab12cd34ef56 --action add --collection haptics-and-immersion \
  --title "Wearable vibrotactile cues for timing" --kind paper --authorship "A. Author; B. Author" \
  --sorter claude --reason "Haptics study of timing cues; fits the existing haptics collection."
```

A new proposal replaces the old one while the item is new, proposed, rejected or kept. An approved item must be
rejected or kept by the owner before it can be re-sorted; a published one is final (a later change arrives as a
new file). Each proposal gets its own `ref`: the owner's decision names the ref on their screen, so a proposal
made after the page loaded is never approved unseen (the page says the sorter changed its suggestion and shows it).

Leave `--key` out unless you mean to **update** a source already in the library: the default key is new for every
file. A reused key replaces that source's text; the review shows "updating <its title>", and refuses an item that
would replace a searchable source with text that is not.

### Rules

- Never edit, rename or delete anything under `items/`, `uploads/` or `staging/`. Use the tool.
- Never approve, publish, or ask someone else's tool to. Only the owner does that, on the page.
- The bin holds personal material. Do not copy its contents into issues, commits, public documents or other
  services. A reason says what a file is, not what it says at length.
- One sorter at a time; say who you are with `--sorter` (letters, digits, space, `._-`, up to 40). The tool and the
  page take turns on the bin's lock (`<bin>/.lock`), so a proposal never crosses a decision half-written.

## Commands

All print JSON; a refusal (a damaged catalog too) exits 2 with the reason on stderr. `--bin` and `--db` override the default places.

| Command | What it does |
|---|---|
| `list [--state S]` | takes settled drops, then lists items newest first with their proposals |
| `show ID` | one item, its proposal and the owner's last decision |
| `text ID [--chars N]` | the extraction the publish step would make (nothing changes), first N characters (20000) |
| `collections` | the library's collections: sources and searchable counts |
| `search WORDS [--kind K] [--collection C]` | the library's keyword search |
| `propose ID --action add\|reject\|keep …` | the proposal (fields above) |
| `drop FILE [--device D] [--note N]` | copies a file into `drop/`; it is taken about a minute later |

## What publishing does

The owner's **Publish approved** reviews up to 25 approved items: each is extracted on {{SERVER}} (Markdown and
text as UTF-8; PDFs with poppler's `pdftotext`; EPUB and DOCX with the library's importers), and anything the
library would refuse is held instead (`suspect`, with the reason). The page shows how many will be searchable
and how many held, with each item's title, collection and the source it updates; holding the button publishes
them with `library.publish_additions`, if nothing changed since the review (the same items, proposals, decisions
and catalog; otherwise "Review again" and nothing is copied): the catalog is backed up
first, sources are added or updated, and **no source is ever retired** by the bin. PDF, EPUB and 3D model
originals are kept under `originals/bin/<sha256>.<ext>` so the reader and the model previewer can open them.

If the catalog took them but the bin could not mark them published (a full disk, say), the page says so and asks
for **Publish approved** again: the next review finds them unchanged in the library and brings the bin up to date.

The owner's verdicts are approve (a suggested add, proposed or kept), reject, keep, and undo of the last verdict,
with the **Undo** beside the bin's status line (it stays as long as that sentence) or in the toast. A file the bin
cannot read is held with "The file could not be read; it may be damaged." instead of stopping the review.

The Bin view shows every open item (new, proposed, approved, kept) and the newest 200 closed ones (rejected or
published); older closed ones are counted, not shown.

Limits: one file up to 64 MB; the bin up to 5000 items and 10 GB; 25 items per publication.

## 3D models (4.74)

GLB, glTF, FBX, OBJ and STL files are recognised by their suffix and first bytes; a model whose textures or MTL are
separate files comes as one ZIP with them (exactly one model file in it). The page labels them "3D model" or
"ZIP with a 3D model", and a sorter proposes them with `--kind model`. The review reads each model on the server and
makes a **model card** as its searchable text (format, the file inside a ZIP, the names of its meshes, materials,
textures and animations); references missing from the ZIP, references outside it (refused, never fetched) and
compression the previewer cannot open are shown beside the item in parentheses. A file that does not read as its
format, or an unsafe ZIP (`..` or absolute names, two files with one name, a password, unusual compression, more
than 2000 files or 160 MB unpacked), is held as "could not be read" with the reason and its original is not kept.
Once published, a model opens in the library's previewer: `docs/mnemosyne-models.md`.
