# Watch and plugin layout implementation plan

The Watch overview needs to show more services and recent events at a glance. Keep urgent issues first and maintain the reading order, phone summaries, confirmations, role boundaries, sandbox and library routes. Use the existing CSS, classic scripts and Playwright fixtures.

## Watch

- [x] Reproduce the unused width and distance to history with 18 synthetic tasks in `tests/watch-layout.test.js`. Check narrow screens, wrapping names, E-ink, keyboard focus and label clearance.
- [x] Group related cards in flexible rows and put devices and recent events beside them where space permits. Preserve the phone order, add a short route to history, and keep the page as the scroll surface. Update `core.js`, `devices.js`, `argus.css` and `scene.css`.
- [x] Use the original inline bolt for the Watch tool only. Keep the theme art elsewhere, including Olympus. Leave the proposed stone snake for a separate decision.
- [x] Recheck task actions, errors, focus after redraw and the existing browser assertions against the revised layout.

## Shared plugin controls

- [x] Exercise static, server and limited-role views in `tests/plugin-layout.test.js`. Include a long page, an interrupted connection and an unsupported fullscreen API.
- [x] Use a compact header that can fold and reopen, with one accessible route to each section. Keep the current plugin mounted. Check mute, search, focus, role visibility and unrelated plugin buttons across `index.html`, `scene.css`, `core.js`, `find.js` and `plugins.js`.
- [x] Check that the map and framed plugins hide the host scene. Count canvas draws and animation frames while covered and during a wallpaper preview.
- [x] Run the focused browser suites, including `tests/mnemosyne.test.js`, against local fixtures. Review the rendered results independently, record the change in the changelog and commit locally.
