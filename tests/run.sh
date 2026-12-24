#!/bin/bash
# tests/run.sh - build the package, run it against fake systemd units, and run the browser checks.
#   bash tests/run.sh            all checks          bash tests/run.sh olympus      just tests/olympus.test.js
#   bash tests/run.sh demo       records docs/screenshots/preview.gif for the README (needs ffmpeg)
#   SHARD=2/6 bash tests/run.sh  share 2 of 6 of the browser files only (tests/shard.js splits them by measured time)
#   SHARD=models bash tests/run.sh   only the checks without a browser (the deck rubric and the Python suites)
# CI (.github/workflows/tests.yml) runs the models and each share in parallel jobs; together they are the full run.
# PYTHON=python bash tests/run.sh   uses another interpreter (on Windows python3 is a Store stub).
# Needs python3, node and Playwright with Chromium (npm install; npx playwright install chromium).
# Nothing outside a temporary folder is touched: a throwaway HOME, fake systemctl/journalctl, a saved weather reading.
set -e
PYTHON=${PYTHON:-python3}; export PYTHON
R=$(cd "$(dirname "$0")/.." && pwd); T=$(mktemp -d); PORT=${PORT:-8097}
# a share stands in for the name "share k/n", which no block below asks for, so only its browser files run (at the end)
if [ -n "${SHARD:-}" ]; then
  [ -z "$1" ] || { echo "tests/run.sh: give SHARD or a name, not both"; exit 2; }
  case "$SHARD" in
    models) ;;
    */*) SHARE=$(node "$R/tests/shard.js" "$SHARD") || exit 2; set -- "share $SHARD" ;;
    *) echo "tests/run.sh: SHARD is k/n or models, not \"$SHARD\""; exit 2 ;;
  esac
fi
# phone alerts (docs/phone-alerts.md): tests/phone-alerts.test.js runs a fake push service here; the server may send only to it
PUSH_PORT=${PUSH_PORT:-8099}; export PUSH_PORT
export NODE_PATH="${NODE_PATH:-$R/node_modules:$(npm root -g 2>/dev/null)}"
TH=${THEME:-leafy-realm}; bash "$R/scripts/build.sh" $TH >/dev/null; V=$(cat "$R/VERSION")
mkdir -p "$T/pod" "$T/pkg" "$T/home/.cache/argus-ui" "$T/fx"; tar xzf "$R/dist/argus-ui-$V-$TH.tar.gz" -C "$T/pkg"
cp -r "$R"/tests/fixtures/. "$T/fx/"; chmod +x "$T"/fx/*.py "$T"/fx/*.sh
# the Memory page reads ~/.mnemosyne/<Server>-brain/: three fixture snapshots and some decoys (tests/memory.test.js)
mkdir -p "$T/home/.mnemosyne"; cp -r "$R/tests/fixtures/memory/Server-brain" "$T/home/.mnemosyne/"
# LeafyPlugins: the demo plugin(s) live where installs keep them, inside the throwaway HOME
mkdir -p "$T/home/.config/argus-ui/plugins"; cp -r "$R"/tests/plugin-fixtures/. "$T/home/.config/argus-ui/plugins/"
# and bundled ones, as an install puts them next to LeafyGrove (an agent-claiming plugin, and a demo-server that yours replaces)
cp -r "$R"/tests/bundled-fixtures/. "$T/pkg/bundled/"
$PYTHON -c "import json,time,sys; json.dump({'sky':'rain','desc':'Light rain','is_day':True,'temp':48,'unit':'F','precip':.6,'clouds':90,'wind':14,'south':False,'at':int(time.time()),'source':'Open-Meteo'}, open(sys.argv[1],'w'))" "$T/home/.cache/argus-ui/sky.json"
# Mealie (docs/mealie.md): a stand-in Mealie on MEALIE_PORT (tests/fixtures/fake_mealie.py); the server asks it through
# FIXTURES/mealie/mealie.json. The token file is not there until tests/mealie.test.js writes it, so Today says "Not set up yet"
MEALIE_PORT=${MEALIE_PORT:-8094}; mkdir -p "$T/fx/mealie"; echo '{"mode": "ok", "plan": []}' > "$T/fx/mealie/scenario.json"
echo "{\"url\": \"http://127.0.0.1:$MEALIE_PORT\"}" > "$T/fx/mealie/mealie.json"
# Mail (docs/mail.md): a stand-in IMAP server on MAIL_PORT (tests/fixtures/fake_imap.py), plain IMAP because it is on this
# machine; the server asks it through FIXTURES/mail/mail.json. The password file is not there until tests/mail.test.js
# writes it, so Today says "Not set up yet"
MAIL_PORT=${MAIL_PORT:-8093}; mkdir -p "$T/fx/mail"; echo '{"mode": "ok", "user": "you@example.com", "password": "none yet", "messages": []}' > "$T/fx/mail/scenario.json"
echo "{\"user\": \"you@example.com\", \"host\": \"127.0.0.1\", \"port\": $MAIL_PORT, \"tls\": false}" > "$T/fx/mail/mail.json"
# Library Wall (docs/mnemosyne.md): ARGUS_MNEMOSYNE_WALL points at a file that is absent by default until tests/mnemosyne.test.js writes it
mkdir -p "$T/fx/mnemosyne"
# the server's own state goes to explicit paths outside HOME (on Windows ~ follows USERPROFILE, so both point at the temp HOME)
ST="$T/state"; mkdir -p "$ST"; export ARGUS_EVENTS="$ST/events.jsonl"
# ARGUS_SERVE_UID: this runner counts as Tailscale Serve, so the real identity check runs and a test that sends
# Tailscale-User-Login itself is believed (no people file: everyone is the owner anyway; docs/people.md)
HOME="$T/home" USERPROFILE="$T/home" ARGUS_SERVE_UID=$(id -u) ARGUS_WATCH_STATE="$ST/watch.json" ARGUS_TASKS_CACHE=0 ARGUS_DEV=1 ARGUS_WEATHER=40,-111 ARGUS_STATIC="$T/pkg/static" ARGUS_BUNDLED="$T/pkg/bundled" ARGUS_SYSTEMCTL="$T/fx/fake_systemctl.py" ARGUS_JOURNALCTL="$T/fx/fake_journal.sh" ARGUS_PORT=$PORT \
  ARGUS_SUMMARY=0 ARGUS_PUSH_TEST_ORIGIN="http://127.0.0.1:$PUSH_PORT" ARGUS_WATCH_INTERVAL=1 ARGUS_MOUNTINFO="$T/fx/watch/host-good.mountinfo" FAKE_PODMAN_DIR="$T/pod" ARGUS_CONTROLLERS_SYSROOT="$T/fx/controllers-sysfs/four" ARGUS_CONTROLLERS="$T/fx/controllers.json" ARGUS_MODES="$T/fx/modes.json" \
  ARGUS_DEVICES="$T/fx/devices/active.json" ARGUS_TAILSCALE="$T/fx/fake_tailscale.py" ARGUS_DEVICES_CACHE=1   ARGUS_MEALIE="$T/fx/mealie/mealie.json" ARGUS_MEALIE_TOKEN="$T/fx/mealie/token.txt" \
  ARGUS_MAIL="$T/fx/mail/mail.json" ARGUS_MAIL_PASSWORD_FILE="$T/fx/mail/password.txt" \
  ARGUS_MNEMOSYNE_WALL="$T/fx/mnemosyne/mnemosyne.json" \
  $PYTHON "$T/pkg/argus_ui.py" > "$T/server.log" 2>&1 & PID=$!
# a stand-in local model server for tests/mentor-ai.test.js (docs/mentor-ai.md); off for every other check
MODEL_PORT=${MODEL_PORT:-8098}; $PYTHON "$T/fx/fake_model.py" $MODEL_PORT > "$T/model.log" 2>&1 & MPID=$!; export MODEL_PORT
$PYTHON "$T/fx/fake_mealie.py" $MEALIE_PORT "$T/fx/mealie/scenario.json" > "$T/mealie.log" 2>&1 & MLPID=$!
$PYTHON "$T/fx/fake_imap.py" $MAIL_PORT "$T/fx/mail/scenario.json" > "$T/mail.log" 2>&1 & MAPID=$!
trap 'kill $PID $MPID $MLPID $MAPID 2>/dev/null; echo "(server log and screenshots: $T)"' EXIT
for i in $(seq 50); do curl -s -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep .2; done
fail=0
# the deck rubric (docs/mentor-rubric.md): the shipped decks pass, and the checker still catches each rule
if [ -z "$1" ] || [ "$1" = mentor ]; then
  echo "== deck rubric"
  res=$($PYTHON "$R/scripts/check-deck.py" "$R"/themes/*/decks "$R/tests/deck-fixtures/good-lesson.json" "$R/tests/deck-fixtures/good-course.json" "$R/tests/deck-fixtures/good-roles.json" "$R/tests/deck-fixtures/good-items.json") || { echo "$res"; fail=1; }
  tail -1 <<<"$res"
  out=$($PYTHON "$R/scripts/check-deck.py" "$R/tests/deck-fixtures/bad-lesson.json") && { echo "FAIL the bad fixture passed"; fail=1; }
  for r in 'ERROR R1 file' 'WARN R1 repo' 'R2 ' 'R3 ' 'R4 ' 'R5 '; do grep -q "$r" <<<"$out" || { echo "FAIL the checker missed: $r"; fail=1; }; done
  grep -q 'drill_01: ERROR R1 file' <<<"$out" && { echo "FAIL a file name inside code was reported"; fail=1; }
  # checker v2 (courses): the bad course breaks each rule once
  out=$($PYTHON "$R/scripts/check-deck.py" --repo argus-ui="$R" "$R/tests/deck-fixtures/bad-course.json") && { echo "FAIL the bad course passed"; fail=1; }
  for r in C1 C2 C3 C4 C5 C6 C7 C8; do grep -q "ERROR $r " <<<"$out" || { echo "FAIL the course checker missed: $r"; echo "$out"; fail=1; }; done
  grep -q "no_such_function" <<<"$out" && grep -q "no_such_file.py" <<<"$out" || { echo "FAIL a missing symbol or file was not reported"; fail=1; }
  # 4.32: each card role's fields (C10 predict, C11 trace, C12 parsons, C13 write): one bad fixture per role, refused for that rule
  for r in predict:C10 trace:C11 parsons:C12 write:C13; do
    out=$($PYTHON "$R/scripts/check-deck.py" "$R/tests/deck-fixtures/bad-${r%%:*}.json") && { echo "FAIL bad-${r%%:*}.json passed"; fail=1; }
    grep -q "ERROR ${r##*:} " <<<"$out" || { echo "FAIL the checker missed ${r##*:} in bad-${r%%:*}.json"; echo "$out"; fail=1; }
  done
  # 4.34: exam-style item files (docs/mentor-items.md): one small bad fixture per rule N1-N8, refused for exactly that rule
  for n in 1 2 3 4 5 6 7 8; do
    out=$($PYTHON "$R/scripts/check-deck.py" "$R/tests/deck-fixtures/bad-items-n$n.json") && { echo "FAIL bad-items-n$n.json passed"; fail=1; }
    grep -q "ERROR N$n " <<<"$out" || { echo "FAIL the checker missed N$n in bad-items-n$n.json"; echo "$out"; fail=1; }
    other=$(grep " ERROR N" <<<"$out" | grep -v "ERROR N$n " || true)     # each bad file breaks its own rule and no other
    [ -z "$other" ] || { echo "FAIL bad-items-n$n.json also fires another rule"; echo "$other"; fail=1; }
  done
  # the good course's code references resolve in this repository at their commit
  out=$($PYTHON "$R/scripts/check-deck.py" --repo argus-ui="$R" "$R/tests/deck-fixtures/good-course.json") || { echo "$out"; fail=1; }
  grep -q "INFO C8" <<<"$out" && { echo "FAIL a reference was not checked"; echo "$out"; fail=1; }
  echo "== mentor model"   # courses, Loose lessons, the review log: no browser (tests/mentor_model_test.py)
  $PYTHON "$R/tests/mentor_model_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/mentor_compare_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1    # 4.55 exact answers
  echo "== mentor people"  # 4.38: who is studying, one database per person, the AI fence (tests/mentor_people_test.py)
  $PYTHON "$R/tests/mentor_people_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  echo "== mentor clean slate"   # 4.59: the reset, the publication gate, revisions, no network in study (tests/mentor_clean_slate_test.py)
  $PYTHON "$R/tests/mentor_clean_slate_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  echo "== mentor today"   # 4.38: tracks, pin and shelf, question first, the daily new limit (tests/mentor_today_test.py)
  $PYTHON "$R/tests/mentor_today_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
if [ -z "$1" ] || [ "$1" = mentor ] || [ "$1" = items ]; then
  echo "== mentor items"   # exam-style items: scoring, ratings, rules N1-N8, no browser (tests/items_test.py)
  $PYTHON "$R/tests/items_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Today's line on what the server is doing and its Open rows for the media players (4.44.0): no browser (tests/today_test.py);
# the page side is in tests/home.test.js
if [ -z "$1" ] || [ "$1" = today ] || [ "$1" = home ]; then
  echo "== today model"
  $PYTHON "$R/tests/today_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# the one list of what needs him (4.80.0, server/needs.py): what counts, the 08:00 summary, and the built package installed and
# started; no browser (tests/needs_test.py). The page beside the summary: tests/needs.test.js
if [ -z "$1" ] || [ "$1" = needs ]; then
  echo "== needs"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/needs_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# one reading of all the tasks (4.82.0, argus_ui.py tasks()): one systemctl call however many there are, kept a few seconds, never past
# an action; no browser (tests/state_cache_test.py)
if [ -z "$1" ] || [ "$1" = today ] || [ "$1" = state-cache ]; then
  echo "== one reading"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/state_cache_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# what keeps quiet (4.45.0, server/quiet.py): Mentor never needs him, and a failed task marked "Known, low priority" leaves
# Today, the phone and the daily summary until it works again or fails another way; no browser (tests/quiet_test.py)
if [ -z "$1" ] || [ "$1" = today ] || [ "$1" = home ] || [ "$1" = quiet ] || [ "$1" = push ]; then
  echo "== quiet and known"
  $PYTHON "$R/tests/quiet_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Desktop / Game mode (4.46.0, server/modes.py, docs/modes.md): the config file, the probe with a stand-in systemctl, and
# POST api/mode on a real server for the owner and a learner; no browser (tests/modes_test.py). The page: tests/modes.test.js.
if [ -z "$1" ] || [ "$1" = modes ]; then
  echo "== Desktop / Game mode"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/modes_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "identity path|^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# the device list (4.51.0, server/devices.py, docs/devices.md): the file, the probe with a stand-in tailscale
# (tests/fixtures/fake_tailscale.py), GET api/devices for the owner and a learner; no browser (tests/devices_test.py). The
# shared server starts with no device file (devices/active.json is written by tests/devices.test.js and set aside after it).
if [ -z "$1" ] || [ "$1" = devices ]; then
  echo "== devices"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/devices_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "identity path|^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# Edit Today (4.50.0, server/today.py, docs/home.md "Edit Today"): the owner's settings file (missing, broken, set aside),
# the reminders switches in quiet.py, and POST api/today for the owner and a learner; no browser (tests/today_edit_test.py).
# The page: tests/today-edit.test.js.
if [ -z "$1" ] || [ "$1" = today ] || [ "$1" = home ] || [ "$1" = today-edit ] || [ "$1" = quiet ]; then
  echo "== edit today"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/today_edit_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "identity path|^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
if [ -z "$1" ] || [ "$1" = memory ]; then
  echo "== library catalog"
  $PYTHON "$R/tests/library_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/places_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1   # Mnemosyne reading places (4.67.0)
  $PYTHON "$R/tests/docx_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/epub_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/epub_validation_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/publication_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  $PYTHON "$R/tests/library_bin_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1   # Mnemosyne's bin (4.73.0)
  echo "== memory model"   # the Memory page's server side, no browser (tests/memory_test.py)
  $PYTHON "$R/tests/memory_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Mnemosyne's 3D models (4.74.0, plugins/memory/models.py, docs/mnemosyne-models.md): recognising and inspecting model files,
# unsafe ZIPs, models through the bin into the library, the original served hash-bound, and the file types a plugin may
# answer, on a real server in the process; no browser (tests/library_models_test.py). The previewer: tests/library-models.test.js.
if [ -z "$1" ] || [ "$1" = memory ] || [ "$1" = library-models ]; then
  echo "== library models"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/library_models_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# The 4.48.0 naming on a real server: LeafyGrove, the ten agents, old apollo- jobs shown as Calliope's, the retired agents'
# addresses sent on; no browser (tests/naming_test.py)
if [ -z "$1" ] || [ "$1" = naming ]; then
  echo "== naming"
  $PYTHON -W ignore::ResourceWarning "$R/tests/naming_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Medusa's record when it is broken (freeze, thaw and run refuse and keep it) and a damaged weather cache; no browser (4.74.3)
if [ -z "$1" ] || [ "$1" = frozen ]; then
  echo "== frozen"
  $PYTHON "$R/tests/frozen_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
if [ -z "$1" ] || [ "$1" = sky ]; then
  echo "== sky"
  $PYTHON "$R/tests/sky_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Leafy Controllers' probe over fixture sysfs trees, and its settings and the old address <base>/pads on a real server:
# tests/controllers_test.py; the browser side is tests/controllers.test.js
if [ -z "$1" ] || [ "$1" = controllers ]; then
  echo "== controllers model"
  $PYTHON "$R/tests/controllers_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# Mealie's section and Today line against a stand-in Mealie (tests/fixtures/fake_mealie.py), and the bundled plugin on a real
# server: tests/mealie_test.py; the browser side is tests/mealie.test.js
if [ -z "$1" ] || [ "$1" = mealie ]; then
  echo "== mealie model"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/mealie_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# Mail's section and Today line against a stand-in IMAP server (tests/fixtures/fake_imap.py), read-only on the wire, over
# TLS too, and the bundled plugin on a real server: tests/mail_test.py; the browser side is tests/mail.test.js
if [ -z "$1" ] || [ "$1" = mail ]; then
  echo "== mail model"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/mail_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK|skipped" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# Library Wall standalone bridge (docs/mnemosyne.md): config validation, status lines, real server and roles (tests/mnemosyne_test.py);
# the browser side is tests/mnemosyne.test.js
if [ -z "$1" ] || [ "$1" = mnemosyne ]; then
  echo "== mnemosyne model"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/mnemosyne_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK|skipped" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# "Works, not just runs" (watch.py, docs/checks.md): canned mount tables, a fake container runtime, a real server in its own process
if [ -z "$1" ] || [ "$1" = works ]; then
  echo "== watch works"
  $PYTHON "$R/tests/watch_works_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  echo "== watch routes"   # the owner's yes from the page, api/events, count, restarts, podman's events off (tests/watch_routes_test.py)
  $PYTHON -W ignore::ResourceWarning "$R/tests/watch_routes_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
fi
# people and roles (docs/people.md): the connection tables and the people file, then every route against each role on a
# real server; no browser. The Linux run reads the real /proc and says so ("real /proc lookup"); elsewhere it is simulated.
if [ -z "$1" ] || [ "$1" = people ] || [ "$1" = plugins ]; then
  echo "== people and roles"
  for t in identity_test gate_test mentor_gate_test; do       # the line saying which identity path ran, the summary; everything when it fails
    st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/$t.py" 2>&1) || st=$?
    if [ $st = 0 ]; then grep -E "real /proc|identity path|^Ran|^OK|skipped" <<<"$out" || true; else echo "$out"; fail=1; fi
  done
fi
# phone alerts (server/push.py, server/summary.py): RFC 8291 / 8292, the host rule, a fake push service, the sink, the daily
# summary and the routes; no browser (tests/push_test.py). In CI it fails, never skips, when the cryptography package is missing.
if [ -z "$1" ] || [ "$1" = phone-alerts ] || [ "$1" = push ]; then
  echo "== phone alerts"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/push_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK|skipped|mode 600" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
if [ -z "$1" ] || [ "$1" = plugins ]; then
  echo "== plugin cache"   # ETag, Last-Modified, 304 and Cache-Control on raw headers: no browser (tests/plugin_cache_test.py)
  $PYTHON -W ignore::ResourceWarning "$R/tests/plugin_cache_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  echo "== plugin skips"   # 4.72.1: a plugin folder left out says why in the log, once per reason: no browser (tests/plugin_skip_test.py)
  $PYTHON -W ignore::ResourceWarning "$R/tests/plugin_skip_test.py" 2>&1 | tail -3; [ "${PIPESTATUS[0]}" = 0 ] || fail=1
  echo "== connections"    # 4.78.0: a burst of connections, the base of a nested address, who a page says it is, no page in place of a file: no browser (tests/connect_test.py)
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/connect_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
# a plugin on its own address (own-origin.json, docs/leafy-plugin.md): the second listener, its paths, methods and roles, and
# LeafyGrove refusing the game's origin; no browser (tests/own_origin_test.py). The browser side is tests/own-origin.test.js.
if [ -z "$1" ] || [ "$1" = plugins ] || [ "$1" = own-origin ]; then
  echo "== own origin"
  st=0; out=$($PYTHON -W ignore::ResourceWarning "$R/tests/own_origin_test.py" 2>&1) || st=$?
  if [ $st = 0 ]; then grep -E "identity path|^Ran|^OK" <<<"$out" || true; else echo "$out"; fail=1; fi
fi
if [ "$1" = demo ]; then   # bash tests/run.sh demo: record the README preview GIF
  BASE="http://127.0.0.1:$PORT/argus/" FIXTURES="$T/fx" SHOTS="$T" node "$R/tests/demo.js" || exit 1
  ffmpeg -loglevel error -y -ss 1.5 -i "$T/demo.webm" -vf "setpts=PTS/1.5,fps=10,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=64:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle" "$R/docs/screenshots/preview.gif"
  echo "== wrote docs/screenshots/preview.gif ($(du -h "$R/docs/screenshots/preview.gif" | cut -f1))"; exit 0
fi
case "${SHARD:-}" in
  '') files=("$R"/tests/${1:-*}.test.js) ;;
  models) files=() ;;
  *) files=(); for n in $SHARE; do files+=("$R/tests/$n.test.js"); done; echo "share $SHARD of the browser files:" $SHARE
     [ ${#files[@]} -gt 0 ] || { echo "== share $SHARD has no browser files: it fails rather than pass having run nothing"; exit 1; } ;;
esac
for t in "${files[@]}"; do
  echo "== $(basename "$t" .test.js)"
  BASE="http://127.0.0.1:$PORT/argus/" FIXTURES="$T/fx" SHOTS="$T" node "$t" || fail=1
done
[ $fail = 0 ] && echo "== all checks passed (version $V${SHARD:+, $SHARD})" || echo "== some checks failed"
exit $fail
