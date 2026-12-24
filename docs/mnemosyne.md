# Mnemosyne's Library: standalone Mnemosyne bridge (4.76.1)

The **Mnemosyne's Library** section (`<base>/mnemosyne-wall`) is a thin bundled server plugin (`plugins/mnemosyne-wall/`,
`docs/leafy-plugin.md`) that bridges LeafyGrove to a standalone Mnemosyne library server without importing its database,
connectors, or UI into LeafyGrove and without touching `plugins/memory/` (the built-in backups and local library plugin).

The standalone server address lives only on `{{SERVER}}`, never in the repository. When configured in `iframe` mode, the
section mounts the server with `?embed=argus` (hiding standalone outer chrome) alongside **Open full tab** and **Show full
screen** buttons. Once the iframe is mounted, LeafyGrove's 15-second `refresh()` leaves it untouched so reading progress,
audio playback, and 3D inspection are never interrupted.

## What Today says

One line from `GET api/mnemosyne-wall/status` (status v2, `docs/home.md`). It never asks for you (`needs` is always `false`).

| State | Today's line |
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

In e-ink mode ([eink.md](eink.md)) the address also says `surface=eink`, in the frame and in **Open full tab**.

### Same-host reverse proxy (inline iframe with `?embed=argus`)

Publish your standalone Mnemosyne server behind the same reverse proxy as LeafyGrove (for example at `/mnemosyne/` on
`<host>`), then write:

```json
{
  "url": "/mnemosyne/",
  "mode": "iframe"
}
```

### Separate origin (new-tab launch for isolated storage and PWA)

When the standalone server runs on its own HTTPS port on `<host>` (or a dedicated `https://<host>/...` URL):

```json
{
  "mode": "tab",
  "own": { "secure": true, "port": 18443 }
}
```

Replace `18443` with whichever port your reverse proxy publishes. In `tab` mode the section opens with **Open full tab** and
also offers **Embed here** if you want to test inline framing.

## Validation and security

- `url` (optional): accepts either a relative same-host path starting with `/` (never protocol-relative `//...`) or an explicit
  `http://` / `https://` URL of at most 300 characters, with no whitespace, control characters, quotes, angle brackets,
  backslashes, or backticks. Schemes such as `javascript:` and `data:` are rejected.
- `mode` (optional): `"iframe"` (default) or `"tab"`.
- `own` (optional): `{"secure": bool, "port": int}` with `1 <= port <= 65535`.
- Any invalid value returns `configured: false` with a plain-English error line; raw exceptions and host paths are never
  returned to the page.
- Framing: LeafyGrove's own document sets `Content-Security-Policy: frame-ancestors 'self'`. Ensure your standalone Mnemosyne
  reverse proxy either shares the same origin (such as `/mnemosyne/`) or allows your LeafyGrove origin in `frame-ancestors`.

## Tests

- `python3 tests/mnemosyne_test.py -v` (no browser, any OS; `tests/run.sh mnemosyne` runs it as `mnemosyne model`): defaults and
  `ARGUS_MNEMOSYNE_WALL` override, unconfigured state, valid relative and `http(s)://` URLs, `own` origin, invalid/XSS URL rejection,
  broken JSON, live re-read, real server subprocess with the `leafy-realm` theme, and learner `403`.
- `bash tests/run.sh mnemosyne` (browser, `tests/mnemosyne.test.js`): Today line before and after configuration, `?embed=argus`
  iframe mount and **Open full tab** link, iframe preservation across `refresh()`, `tab`/`own` mode, XSS text escaping, and
  375 px phone layout with zero horizontal overflow and 44 px hit targets.
