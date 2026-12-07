# Mnemosyne bin: one door into the library — implementation plan

> **For agentic workers:** execute task by task (this session, or a fresh one with plain subagents and a fresh reviewer per task). Steps use checkboxes. Tests are Linux-referenced: run them in CI (push a `ci/<name>` branch) or on {{SERVER}}, not only on Windows.

**Goal:** Files from any of the owner's devices (an upload page), from AI agents and from feeders (a drop folder) land in one bin; any AI sorter proposes where each belongs; the owner approves on the phone; approved items are extracted on the server and published into the catalog additively, after a backup.

**Architecture:** A new `plugins/memory/bin.py` (store, proposals, decisions, staging, chunked upload) sits beside `library.py`, which gains an additive publication path that never retires a source. `plugin.py` routes `library/bin...` to it; `plugins/memory/bin_cli.py` (installed with the plugin) is the whole contract for AI sorters, documented in `docs/mnemosyne-bin.md`. The Library page gets a Bin view with upload, approve and hold-to-publish.

**Tech stack:** Python standard library, SQLite schema 2 (unchanged), poppler's `pdftotext`/`pdfinfo` as optional external commands, plain JS, Playwright.

**Spec (owner decisions, 2026-12-02/03):**
1. Build all four library pieces: automatic sync, repair of held PDFs, explain what is missing, browse the whole catalog. This plan is the first: the door everything else goes through. The rest is in the Roadmap at the end.
2. An upload page and an intake bin: research and notes from agents, papers downloaded through a university library, and files on the owner's phone, laptop, e-ink tablet and other PCs.
3. Agent material: everything goes into the bin and is sorted later.
4. Sorting: any AI on request (Claude, Codex, Antigravity). Every publication waits for the owner.
5. The old library service retires after the new sync works (Roadmap E).

Existing ground: `docs/mnemosyne-library.md`, `docs/plans/2026-11-22-mnemosyne-safe-sync.md` (reviewed publication, backups), `scripts/mnemosyne-epub.py` (EPUB staging).

## Global constraints

- Python standard library only; no new dependency; no model call. `pdftotext` and `pdfinfo` are found through `ARGUS_PDFTOTEXT` / `ARGUS_PDFINFO`, else `PATH`. DOCX needs the optional importer (`docx_import.extract`); where it is missing, a Word file is staged `pending`.
- POST stays JSON-only behind the server's existing Origin / Sec-Fetch-Site checks. Uploads travel as base64 chunks inside JSON. `plugin.json` gains `"max_body": 1048576`; one chunk carries at most 524288 raw bytes.
- Every bin route is owner-only (the plugin default; list nothing as `learner`).
- Nothing is published without the owner's **Approve** on that item and a held **Publish approved**. The CLI can list, show, read text, list collections, propose and drop; it has no decide or publish command.
- Bin publication is additive: it adds and updates sources and never sets `active=0`. `publish_reviewed` (complete collections) stays for bootstrap and recovery only.
- Limits: one file ≤ 67108864 bytes (64 MiB); the bin ≤ 5000 items and ≤ 10 GiB of originals; at most 25 approved items per review; an unfinished upload expires after 3600 s; a dropped file is taken only when its mtime is at least 60 s old and its name does not start with `.` or end in `.part`.
- Formats: `pdf` (suffix `.pdf` and first bytes `%PDF-`), `epub` (`.epub`, `PK\x03\x04`), `docx` (`.docx`, `PK\x03\x04`), `md`, `txt`. Everything else, or a suffix whose first bytes disagree, is format `other`: it can be kept or rejected, not published.
- The stored file is always `items/<id>/original.<ext>` (`ext` from the format; `other` keeps no suffix). The sent file name is display text only: its last path segment, control characters removed, at most 200 characters, escaped with `esc()` in the page.
- Code deletes nothing in the bin except expired `uploads/<id>.part` + `.json`, a finished upload's part when its file was a duplicate or could not be taken, and the previous `staging/` folder. Rejected items keep their bytes; refused drops are set aside in `drop/.duplicates/` and `drop/.too-large/`.
- UI (docs/ux-audit-4.1.md): type 16/14/12 px, weights 400/600, 44 px hit areas, verb-first labels, visible focus, a keyboard path for every action, `prefers-reduced-motion` honoured, no horizontal scroll at 375 px. Publishing uses `holdConfirm`.
- Public text uses placeholders (`{{SERVER}}`, `{{PHONE}}`, `{{SSH}}`, `<host>`), never a real device, path, user or account. VERSION 4.73.0, CHANGELOG entry, memory `plugin.json` version 1.5.0.

## Review focus

1. **The same paper twice** (uploaded from the phone and dropped by an agent, or already in the catalog): stored once; the second answer says "Already in the bin." or "Already in the library: <title>." — Task 2 `test_duplicate_in_bin_and_catalog`.
2. **An upload cut off half-way** (the phone sleeps), then sent again: the half file never becomes an item, a fresh upload works, the old part expires — Task 5 `test_upload_cut_off_then_again`.
3. **A scanned or damaged PDF**: published visible but held (`suspect`) with a plain reason, never as searchable noise — Task 4 `test_stage_pdf_scan_suspect`.
4. **The catalog changed between review and publish**: refused with "Review again.", nothing written, items stay approved — Task 4 `test_publish_stale_plan`.
5. **A hostile name** (`../../.config/x\x07.pdf`, 300 characters): stored as `original.pdf`, shown as `x.pdf`, cut to 200 — Task 2 `test_receive_stores_once_and_names_safely`.

## Bin layout

```
<bin>/                        default <memory data dir>/bin, or ARGUS_LIBRARY_BIN
  drop/                       agents and feeders put files here (+ optional <file>.origin.json)
  uploads/<upload>.part|.json chunked uploads in progress
  items/<id>/original.<ext>   the bytes, never renamed after arrival
             item.json        {"schema":"mnemosyne-bin-item/1", id, name, size, sha256, format,
                               received_at, origin:{via:"upload"|"drop", device, note}, state, published?}
             origin.json      the drop's sidecar, kept as it came
             proposal.json    a sorter's proposal (replaced by the next one)
             decision.json    the owner's last verdict {verdict, at}
  staging/                    the last review: plan.json, text/, originals/
```

`id` = `YYYYMMDD-HHMMSS-<first 12 hex of sha256>` (UTC). `state` ∈ `new, proposed, approved, rejected, kept, published`.

---

### Task 1: Additive publication in `library.py`

**Files:**
- Modify: `plugins/memory/library.py` (`prepare` 102-192, `_write_records` 195-212, after `publish_reviewed` 296-335)
- Test: `tests/library_test.py` (new class `AdditionsTest`)

**Interfaces — produces:**
- `source_id(collection: str, key: str) -> str` — the sha256 `prepare` computes today (line 119); `prepare` calls it.
- `damaged(text: str) -> bool` — the rule on line 162, moved out; `prepare` calls it.
- `prepare(manifest, text_root, additive=False)` — additive requires `manifest['complete'] is False` and `manifest['mode'] == 'add'`, else `ValueError('Only an add-only manifest may be added')`; non-additive is unchanged.
- `_write_records(c, scope, records, retire=True)` — `retire=False` skips the `active=0` update.
- `_publication_plan(c, scope, records, retire=True)` — `retire=False` skips the retirement loop.
- `review_additions(path, manifest, text_root, originals) -> dict` — the `review_publication` report shape; `counts['retired']` is always 0; `changes` entries carry `id`; adds `items: [{id, collection, key, health, action}]` for every record, unchanged ones included. A missing catalog is reviewed as an empty one (nothing is created).
- `publish_additions(path, manifest, text_root, expected_plan, backup_dir, originals) -> dict` — `publish_reviewed`'s lock, plan check, originals check, quick_check, backup and `review.json`, then `_write_records(..., retire=False)`. A missing catalog is created with `initialize`'s exclusive creation and schema instead (no backup: there is nothing to keep); `backup` is then `None`.
- `known(path) -> dict[str, dict]` — `{sha256: {"id", "title"}}` from the current revision of every active source, keyed by `original_sha256` and by `content_hash`; `{}` when no catalog.
- `collections(path) -> list[dict]` — `[{"collection", "sources", "searchable"}]` of active sources, by name.

- [ ] **Step 1: Write the failing tests** in `AdditionsTest` (setUp publishes `self.m` from `LibraryTest` with `lib.publish`; an additive manifest is `dict(schema='mnemosyne-manifest/1', complete=False, mode='add', collections=[...], sources=[...])`):
  - `test_additions_never_retire`: add one new `research` source → 3 active; `counts == {'added': 1, 'changed': 0, 'restored': 0, 'retired': 0, 'unchanged': 0}`.
  - `test_additions_refuse_complete_manifest`: `complete=True` with `additive=True` → `ValueError`.
  - `test_additions_changed_revision_keeps_old`: same key, new text → `counts['changed'] == 1`; the old revision row still exists.
  - `test_additions_stale_plan`: review; add another source with `publish_additions`; publishing the first plan → `ValueError('Catalog or proposed source content changed; review again')`; source count unchanged.
  - `test_additions_backup`: `backup_dir/library.sqlite` passes `PRAGMA integrity_check` and `backup_dir/review.json` exists.
  - `test_known_and_collections`: `known()` holds sha256 of `note.txt`'s bytes → `{'id': source_id('research', 'two'), 'title': 'Own learning'}`; `collections()` == `[{'collection': 'research', 'sources': 2, 'searchable': 2}]`.
  - `test_damaged_rule`: `damaged('a�')`, `damaged('a\x07')` are True; `damaged('plain\ntext\f')` is False.
  - `test_additions_create_missing_catalog`: no database → review counts 1 added and creates nothing; publish creates it with 1 active source and `backup is None`.
- [ ] **Step 2: Run** `python3 tests/library_test.py` — the new tests fail (`AttributeError`).
- [ ] **Step 3: Implement** the interfaces above; `_publication_plan` skips the retirement loop when called for additions (pass `retire=False`).
- [ ] **Step 4: Run** `python3 tests/library_test.py && python3 tests/publication_test.py` — all pass (the old tests prove nothing else moved).
- [ ] **Step 5: Commit** `Library: add-only publication that never retires a source`.

### Task 2: The bin store — receive, list, drops

**Files:**
- Create: `plugins/memory/bin.py`, `tests/library_bin_test.py`
- Modify: `tests/run.sh` (memory group, after `publication_test.py`: `$PYTHON "$R/tests/library_bin_test.py"` in the same pattern)

**Interfaces — consumes:** `library.known` (loaded by path like `plugin.py` does). **Produces:**
- `MAX_FILE = 64 * 1024 * 1024`, `MAX_ITEMS = 5000`, `MAX_TOTAL = 10 * 1024 ** 3`, `DROP_SETTLE = 60`, `STATES`, `FORMATS = ('pdf', 'epub', 'docx', 'md', 'txt', 'other')`.
- `location(ctx) -> Path`; `sniff(name: str, head: bytes) -> str`; `clean_name(name: str) -> str`.
- `receive(root: Path, name: str, src: Path, origin: dict, known: dict) -> dict` — hashes `src` in 1 MiB blocks, then `{"item": {...}}` (moves `src` in with `os.replace`) or `{"duplicate": {"bin": id}}` / `{"duplicate": {"source": {"id", "title"}}}` (leaves `src` for the caller).
- `items(root: Path, state: str = '') -> list[dict]` — newest first; each `item.json` plus `proposal` and `decision` (or `None`).
- `usage(root) -> dict` — `{"items": n, "bytes": n, "full": bool}`.
- `ingest_drops(root: Path, known: dict, now: float | None = None) -> dict` — `{"taken", "duplicates", "waiting", "full"}`; a duplicate drop moves to `drop/.duplicates/` (kept, never deleted); a `<file>.origin.json` sidecar (`{"device", "note"}`, strings ≤ 60 / ≤ 200) becomes the item's `origin.json`.
- Messages (exact): `'That file is larger than 64 MB.'`, `'The bin is full: approve, reject or keep what is in it first.'`, `'Already in the bin.'`.

- [ ] **Step 1: Write the failing tests:**
  - `test_receive_stores_once_and_names_safely`: name `'../../.config/x\x07.pdf'`, bytes `b'%PDF-1.4 test'` → `format == 'pdf'`, `name == 'x.pdf'`, `items/<id>/original.pdf` holds the bytes, `sha256` matches, `state == 'new'`; a 300-character name is shown as 200.
  - `test_duplicate_in_bin_and_catalog`: same bytes twice → second is `{'duplicate': {'bin': first_id}}`; bytes whose sha256 is in `known` → `{'duplicate': {'source': {...}}}`; one item on disk.
  - `test_sniff`: `.pdf` without `%PDF-` → `other`; `.md` → `md`; `.zip` → `other`; `.EPUB` with `PK\x03\x04` → `epub`.
  - `test_limits`: with `bin.MAX_FILE = 10`, an 11-byte file → `ValueError('That file is larger than 64 MB.')`; with `bin.MAX_ITEMS = 1` and one item → the full message.
  - `test_drops_settle_and_sidecar`: a fresh drop → `waiting == 1`; mtime set 120 s back → taken, `origin.via == 'drop'`, `origin.device` from the sidecar; `.x.part` and `.hidden` untouched.
- [ ] **Step 2: Run** `python3 tests/library_bin_test.py` — fails (no module).
- [ ] **Step 3: Implement** `bin.py` with the interfaces above. `item.json` is written to a temp name then `os.replace`d.
- [ ] **Step 4: Run** it again — passes.
- [ ] **Step 5: Commit** `Mnemosyne bin: receive, de-duplicate and list files`.

### Task 3: Proposals and the owner's verdicts

**Files:** Modify `plugins/memory/bin.py`; Test `tests/library_bin_test.py`.

**Interfaces — produces:**
- `propose(root, item_id, p: dict) -> dict` — fields: `action` (`add|reject|keep`), `collection` (≤ 100), `key` (≤ 200, default `bin/<first 16 hex of sha256>`), `title` (≤ 500), `kind` (`library.KINDS`), `authorship` (≤ 200, default `unknown`), `url` (`''` or https via `library.source_url`), `reason` (1-1000), `sorter` (`[A-Za-z0-9 ._-]{1,40}`), `duplicate_of` (`''` or 64 hex). `add` needs collection, title and kind, and a format other than `other` (`'This kind of file cannot be published yet.'`). Allowed while state is `new, proposed, rejected, kept` (then state → `proposed`); an approved item answers `'Approved: reject or keep it first.'`, a published one `'Already published.'`.
- `decide(root, item_id, verdict: str) -> dict` — `approve` only from `proposed` with action `add` (`'Sort it before approving.'`); `reject` / `keep` from any state but `published`. Writes `decision.json`, sets state `approved | rejected | kept`.

- [ ] **Step 1: Write the failing tests:** `test_propose_validates` (bad kind, `http://` url, sorter `a/b`, 501-character title, `add` on `other` → each `ValueError`); `test_decide_flow` (approve on `new` refused; propose → approve → `approved`; reject keeps `original.*`); `test_propose_refused_when_approved`.
- [ ] **Step 2: Run** — fails. **Step 3: Implement.** **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `Mnemosyne bin: sorter proposals and the owner's verdicts`.

### Task 4: Stage and publish what was approved

**Files:**
- Modify: `plugins/memory/bin.py`
- Create: `tests/fixtures/bin/fake-pdftotext`, `tests/fixtures/bin/fake-pdfinfo` (Python shebang fakes: they read `<pdf>.pages.json`, a list of page strings, and print `Pages: N` / write the pages joined by `\f`)
- Test: `tests/library_bin_test.py`

**Interfaces — consumes:** Task 1 (`source_id`, `damaged`, `review_additions`, `publish_additions`, `ORIGINAL_LIMITS`), `epub.extract`, `docx_import.extract`. **Produces:**
- `extract(item_dir: Path, item: dict, out: Path) -> dict` — the manifest fields except collection/key/title/kind: `health`, `diagnostic`, `file_format`, `page_scheme`, `physical_pages`, `text` or `chapters`, `original`, `original_sha256`, `extraction_version`.
- `review(root, db, now=None) -> dict` — `{"plan", "counts", "items": [{id, name, health, diagnostic, action}], "remaining"}`; stages at most 25 approved items, oldest first, into a fresh `staging/` (`text/`, `originals/bin/<sha256>.<ext>`, `plan.json` with plan, item ids and manifest).
- `publish(root, db, originals_root, backups_root, plan: str) -> dict` — `{"published", "searchable", "held", "backup"}`.

Extraction rules (diagnostics are the 2026-11-22 catalog's words, so old and new held sources read alike):
- `md`, `txt`: UTF-8 (`utf-8-sig`), strict. Undecodable or `damaged` → `suspect`, `Damaged characters in extraction`; blank → `suspect`, `Very little extracted text; inspect for scan or incomplete extraction`; else `ready`, `page_scheme 'none'`.
- `pdf`: `pdfinfo` `Pages:` → `physical_pages`; `pdftotext -enc UTF-8 -layout <in> <out>`, 120 s timeout; split on `\f`, drop a blank last part. Tool missing → `pending`, `No PDF text extractor on this server.`; non-zero exit or timeout → `failed`, `PDF text extraction failed.`; parts ≠ pages → `suspect`, `Extracted page separators disagree with physical PDF pages`; under 200 non-space characters, or more than half the pages under 20 → `suspect`, the "Very little extracted text" words; `damaged` → `suspect`, the damaged words. Otherwise `ready`, `page_scheme 'pdf'`.
- `epub`: `epub.extract` → chapter files and `chapters`, as `scripts/mnemosyne-epub.py` stages them; `ValueError` → `suspect` with its message (≤ 200).
- `docx`: `docx_import.extract`; `ValueError` → `pending`, `Word files need the optional DOCX importer on this server.` when the message names the optional requirements, else `suspect` with the message.
- Only `ready` records carry `text`/`chapters`. `original` (`bin/<sha256>.pdf|.epub`) is set for every PDF ≤ 12 MiB and EPUB ≤ 64 MiB, whatever the health.
- `publish`: plan ≠ `staging/plan.json` → `ValueError('Review again.')`; copy originals into `originals_root/bin/` (an existing file with the same sha256 stays; a different one → `ValueError`); `publish_additions` with `backups_root/<UTC %Y%m%dT%H%M%SZ>-bin`; then each item gets `state 'published'` and `published: {id, revision, health}`.

- [ ] **Step 1: Write the failing tests:**
  - `test_stage_md_ready_and_damaged`.
  - `test_stage_pdf_with_fake_tools`: 3 pages of text → `ready`, `physical_pages == 3`, `original == 'bin/<sha256>.pdf'`.
  - `test_stage_pdf_scan_suspect`: 3 blank pages → `suspect`, "Very little extracted text".
  - `test_stage_pdf_without_tool_pending`: `ARGUS_PDFTOTEXT` → a missing path → `pending`.
  - `test_review_publish_additive`: catalog with `research` (2 sources, as Task 1); approved md → `research` and pdf → `new-topic`; review then publish → 4 active, both old sources still active, items `published` with `source_id`s, `library.search` finds the md's words, backup present.
  - `test_publish_stale_plan`: review; `publish_additions` of another source; `publish(old plan)` → `ValueError`; items still `approved`.
  - `test_review_caps_25`: 27 approved md → 25 in the plan, `remaining == 2`.
- [ ] **Step 2: Run** — fails. **Step 3: Implement.** **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `Mnemosyne bin: extract, review and publish approved items without retiring any`.

### Task 5: Routes and chunked upload

**Files:**
- Modify: `plugins/memory/bin.py`, `plugins/memory/plugin.py` (`get` 339, `post` 358: bin routes before the `backup` check), `plugins/memory/plugin.json` (`"max_body": 1048576`, `"version": "1.5.0"`)
- Test: `tests/library_bin_test.py`

**Interfaces — produces:**
- `upload_chunk(root, body: dict, known: dict, now=None) -> dict` — body `{upload, name, size, index, data, device}`. `index 0` with `upload ''` opens `uploads/<token_hex(16)>.part|.json`; later chunks must come in order (`'Send the file again from the start.'`); raw chunk ≤ 524288; more bytes than `size` → the same message. When all bytes arrived → `receive` → `{"done": true, "item"|"duplicate", "msg"}` with `msg` exactly `"Added <name> to the bin."`, `"Already in the bin."` or `"Already in the library: <title>."`; else `{"upload", "received"}`. Every call first removes parts older than 3600 s.
- In the routes, `db = library.location(ctx)`, `originals_root = library.roots(ctx)`, `backups_root = Path(ctx.data_dir) / 'backups'`, `root = bin.location(ctx)`.
- Routes (all owner-only by default):
  - `GET library/bin` → `ingest_drops`, then `{"items": items(root)[:200], "counts": {state: n}, "usage": usage(root), "collections": library.collections(db)}`.
  - `POST library/bin/upload` → `upload_chunk`; `POST library/bin/decide` `{id, verdict}`; `POST library/bin/review` `{}`; `POST library/bin/publish` `{plan}`.
  - `ValueError` → 400 `{"msg": str(e)}` (bin messages are written for the owner); `OSError` / `sqlite3.Error` → 503 `{"msg": "The bin is unavailable. Nothing was changed."}`.

- [ ] **Step 1: Write the failing tests** (call `plugin.get` / `plugin.post` with a `types.SimpleNamespace(data_dir=...)` ctx, as `tests/memory_test.py` does): `test_upload_in_chunks` (3 chunks → one item, bytes equal), `test_upload_cut_off_then_again` (chunk 0, then chunk 2 → 400; a new upload of the same file succeeds; the old part is gone after `now + 3601`), `test_bin_routes` (GET lists a dropped item; decide → review → publish through `post`).
- [ ] **Step 2: Run** — fails. **Step 3: Implement.** **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `Mnemosyne bin: upload in chunks and the bin routes`.

### Task 6: The sorter's tool and contract (any AI)

**Files:**
- Create: `plugins/memory/bin_cli.py`, `docs/mnemosyne-bin.md`
- Modify: `docs/mnemosyne-library.md` (a short "One door" section: every change now enters through the bin; complete-collection publishing is for bootstrap and recovery)
- Test: `tests/library_bin_test.py`

**Interface:** `python3 bin_cli.py [--bin DIR] [--db FILE] COMMAND` — defaults `ARGUS_LIBRARY_BIN` / `ARGUS_LIBRARY_DB`, else `~/.local/share/argus-ui/plugins/memory/{bin,library.sqlite}`. Commands, all printing JSON: `list [--state S]`, `show ID`, `text ID [--chars 20000]` (runs `extract` into a temp folder; prints health, diagnostic and the first N characters), `collections`, `search WORDS [--kind K] [--collection C]` (the library's keyword search, for duplicates), `propose ID --action A [--collection C --title T --kind K --authorship W --url U --key K --duplicate-of S] --sorter S --reason R`, `drop FILE [--device D] [--note N]` (copies to `drop/.<name>.part`, then `os.replace`, plus the sidecar). Exit 0, or 2 with the message on stderr.

`docs/mnemosyne-bin.md` says, for Claude, Codex, Antigravity or a person: what the bin is; how to reach it (`ssh <host> 'python3 ~/.local/share/argus-ui/bundled/memory/bin_cli.py list --state new'`); the job (read `text`, check `collections` and the library search for duplicates, one `propose` per item with a plain-words reason, reuse collection names); the rules (never edit `items/`, never publish, never decide; personal material stays on the server); the limits from Global constraints.

- [ ] **Step 1: Write the failing tests:** `test_cli_list_propose_show` (subprocess; propose sets state `proposed`), `test_cli_has_no_decide_or_publish` (exit 2 from argparse for both), `test_cli_drop_then_ingest` (drop, age the mtime, `ingest_drops` takes it with the sidecar's device).
- [ ] **Step 2: Run** — fails. **Step 3: Implement** and write both docs. **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `Mnemosyne bin: a sorter tool any AI can use, and its contract`.

### Task 7: The Bin view on the Library page

**Files:**
- Modify: `plugins/memory/page.js` (a `binUI(el, api)` beside `libraryUI`; Library home's entry line), `plugins/memory/page.css`, `tests/run.sh` (the shared server's HOME gets a bin with one proposed md item and `ARGUS_PDFTOTEXT` → the fake; it publishes into the library fixture the other library tests use)
- Create: `tests/library-bin.test.js`

**Behaviour:**
- Library home: when anything is `proposed` or `approved`, the line "Bin: N to look at" and the button **Open the bin**; otherwise the button alone.
- **Upload files** (`<input type=file multiple>`), **From** (a text field, remembered in `localStorage['mnemosyne-bin-device']`). Each file goes in 524288-byte chunks, one after another; an `aria-live` line says "Uploading <name>: 40%", then "Added <name> to the bin." or the server's duplicate sentence. On an error the line says what happened and **Send again** restarts that file from the start.
- Each item: name, format and size, from and when; the proposal (collection · kind · title, "Sorted by <sorter>: <reason>") or "Not sorted yet". Buttons **Approve** (only for a proposed `add`), **Reject**, **Keep in bin**; published items say "Published" and, when held, the reason.
- **Publish approved (N)** → `review` → "Ready to publish N: X searchable, Y held." (+ "Z more after this.") → `holdConfirm` **Hold to publish** → `publish` → "Published N. The catalog was backed up first."
- Every string from the server goes through `esc()`.

- [ ] **Step 1: Write the failing Playwright test** `tests/library-bin.test.js`: upload `tests/fixtures/bin/note.md` → "Added note.md to the bin."; the same file again → "Already in the bin."; the seeded proposed item: Tab to **Approve**, Enter → state approved; **Publish approved (1)**, hold → "Published 1."; Library search finds the seeded item's words; at 375 px `document.scrollingElement.scrollWidth <= 375`; every bin button ≥ 44 px tall.
- [ ] **Step 2: Run** `bash tests/run.sh library-bin` (Linux) — fails. **Step 3: Implement.** **Step 4: Run** — passes.
- [ ] **Step 5: Commit** `Library: the Bin view with upload, approve and hold-to-publish`.

### Task 8: Release

- [ ] VERSION `4.73.0`; CHANGELOG entry in the file's style; `docs/memory.md` mentions the bin.
- [ ] `bash scripts/check-private.sh` — clean.
- [ ] Push a branch, open a PR; Linux CI (`tests/run.sh`) green; a fresh reviewer reads the diff against this plan's Review focus.
- [ ] The owner says yes to merge; the deploy is his hold on the Throne. Afterwards: `api/health` shows 4.73.0, `GET library/bin` answers, and one real upload from the phone is his acceptance (`review:`), not an agent check.

---

## Roadmap (each gets its own plan after this one ships)

- **B. Feeders (the automatic sync).** A weekly job on the PC drops new files into the bin by sha256 (skipping what the bin or catalog already knows): the research library, learnings notes, downloaded university papers, agent reports, chat exports. Files sent to {{SERVER}} by Taildrop reach the drop through Hermes. A "sort the bin" prompt for Claude, Codex and Antigravity built on `docs/mnemosyne-bin.md`. The job's name and schedule need the owner's yes.
- **C. Repair the held PDFs** (`suspect` and `failed`): a second extractor, new revisions through the bin's additive publish; the owner skims a few.
- **D. Say what is missing, then browse everything:** "N of M searchable" on Library home with plain reasons per source; then the category and A-Z rail.
- **E. Retire the old library service** once B has run: a request to its owning project; Argus's checks for it go too.
- **Later, if wanted:** sort by hand on the phone; a local-model sorter.
