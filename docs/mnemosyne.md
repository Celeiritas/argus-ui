# Mnemosyne in LeafyGrove

One Mnemosyne entry appears in navigation and search. The research plugin and library bridge retain their separate APIs and existing access rules. Both `<base>/memory` and the old `<base>/mnemosyne-wall` address open the configured walnut room as the top-level document on the same host. Other hosts require an explicit click. No embedded library frame is required.

Serve the matching Mnemosyne application with its `/room/` route first. Keep the base path and all its assets, API calls and byte ranges under the same proxy prefix. A previous app build serving only the classic catalog will not have this route.

Use **Research & backups** to get back to `<base>/memory?view=research`. Existing source links with `?source=` still open their specific work. If there is no configured library, Memory remains available. E-ink mode is forwarded to the room and catalog. The separate server's catalog and browser ink remain with that server.

## Bridge status

The status endpoint remains available. Today and the section list use the single Mnemosyne entry when Memory is available.

| State | Bridge response |
|---|---|
| `mnemosyne.json` has a valid `url` or `own` origin | *Library ready* |
| no `mnemosyne.json`, or neither `url` nor `own` is set | *Not set up yet: add a library address* |
| `mnemosyne.json` is unreadable, broken JSON, or fails validation | *Mnemosyne's Library settings could not be read* |

## API

- `GET api/mnemosyne-wall/config` returns `200` with `{"ok": true, "configured": bool, "url": str, "mode": "iframe"|"tab", "own": {"secure": bool, "port": int}|null, "error": str}`.
- `GET api/mnemosyne-wall/status` returns `200` with `{"line": str, "needs": false}` (and LeafyGrove's normalized `"action": ""`).
- Owner only (no `roles` in `plugin.json`, `docs/people.md`): a learner gets `403`, and Today shows no Library Wall line for her.

## Setting it up on `{{SERVER}}`

Create `~/.config/argus-ui/mnemosyne.json` on `{{SERVER}}` (or point `ARGUS_MNEMOSYNE_WALL` at another file). The plugin reads it
on every request, so changes take effect without restarting LeafyGrove.

Point `url` at the app root, for example `/mnemosyne/`, or specify the existing `own` port. The legacy `iframe` and `tab` values are both accepted for compatibility. The room opens without an iframe for either value. No frame permission changes are needed.

## Validation and security

- `url` (optional): accepts either a relative same-host path starting with `/` (never protocol-relative `//...`) or an explicit
  `http://` / `https://` URL of at most 300 characters, with no whitespace, control characters, quotes, angle brackets,
  backslashes, or backticks. Schemes such as `javascript:` and `data:` are rejected.
- `mode` (optional): `"iframe"` (default) or `"tab"`.
- `own` (optional): `{"secure": bool, "port": int}` with `1 <= port <= 65535`.
- Any invalid value returns `configured: false` with a plain-English error line; raw exceptions and host paths are never
  returned to the page.

## Tests

Run `python tests/mnemosyne_test.py` for configuration, routing and roles. With the test host, `node tests/mnemosyne.test.js` checks the library routes, research return, section list, a separate port, another host and phone layout.
