"""The daily summary (docs/phone-alerts.md): once a day ONE `summary` event through notify.notify, in plain words.

    ARGUS_SUMMARY_AT     local time, default 08:00
    ARGUS_SUMMARY=0      off
    ARGUS_SUMMARY_STATE  the date of the last summary, default ~/.local/state/argus-ui/summary.json

It is built from the events of the last 24 hours (notify.read_events), the watch rows and what needs the owner now: the same
list as Today's (needs.py), so the message and the page never disagree. The date is saved
BEFORE the event is made, so a restart never sends a second one. If the server was off at the set time, the summary is sent
when it is back only within 4 hours after that time; later than that, that day has none."""
import json, os, re, sys, textwrap, threading
from datetime import datetime, timedelta

import needs, notify

LATE = timedelta(hours=4)          # how long after the set time a summary may still go out
EVERY = 30                         # seconds between looks at the clock
STOP = threading.Event()
TROUBLE = ('broke', 'needs-yes', 'fixed', 'recovered')


def log(msg): print(f'argus-ui: summary: {msg}', file=sys.stderr, flush=True)


def state_path(): return os.path.expanduser(os.environ.get('ARGUS_SUMMARY_STATE') or '~/.local/state/argus-ui/summary.json')


def at():
    """(hour, minute) from ARGUS_SUMMARY_AT; a value that is not HH:MM is logged and 08:00 is used."""
    v = str(os.environ.get('ARGUS_SUMMARY_AT') or '08:00').strip()
    m = re.fullmatch(r'([01]?\d|2[0-3]):([0-5]\d)', v)
    if not m:
        log(f'ARGUS_SUMMARY_AT={v!r} is not a time like 08:00; 08:00 is used'); return 8, 0
    return int(m.group(1)), int(m.group(2))


def last_date():
    try:
        with open(state_path(), encoding='utf-8') as f: return str(json.load(f).get('last') or '')
    except (OSError, ValueError, AttributeError): return ''


def save_date(day):
    path = state_path(); os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f: json.dump({'last': day}, f)
    os.replace(tmp, path)


def due(now, last, hm):
    """The date (YYYY-MM-DD) whose summary should go out now, or None. Today's time, or yesterday's when that window
    reaches past midnight; only within LATE after the set time; never twice for one date."""
    for back in (0, 1):
        t = (now - timedelta(days=back)).replace(hour=hm[0], minute=hm[1], second=0, microsecond=0)
        if t <= now < t + LATE and last != t.date().isoformat(): return t.date().isoformat()
    return None


def _when(e):
    try:
        d = datetime.fromisoformat(str(e.get('at')))
        return d if d.tzinfo else d.astimezone()
    except (TypeError, ValueError): return None


def names(subjects, title):
    """'Media player', 'Media player and Backups', 'Media player, Backups and 1 more'."""
    n = [title(s) for s in subjects]
    if len(n) <= 2: return ' and '.join(n)
    return f'{n[0]}, {n[1]} and {len(n) - 2} more'


def sentence(t):
    """A row's title as one sentence, cut at a word: three of them and the closing sentences fit in one message (notify.make)."""
    t = textwrap.shorten(t, 120, placeholder='…')
    return t if t.endswith(('.', '!', '?', '…')) else t + '.'


def compose(events, rows, now, need=(), silent=0, hushed=None):
    """The summary event's {title, body, url} for the last 24 hours (events newest first, as read_events gives them).
    `need`: what needs him now (needs.collect), `silent`: how many parts did not answer when asked for it.
    `hushed(event)`: True for what keeps still (a quiet section, or a check of a task marked known; server/quiet.py): its
    events and its row are left out."""
    since = now - timedelta(hours=24)
    still = hushed or (lambda e: False)
    rows = [r for r in rows or [] if isinstance(r, dict) and r.get('id') and not still({'subject': r['id']})]
    title_of = {r['id']: str(r.get('title') or r['id']) for r in rows}
    title = lambda s: title_of.get(s, s)
    recent = [e for e in events if e.get('kind') in TROUBLE and (_when(e) or since - timedelta(1)) >= since and not still(e)]
    latest, last, stopped = {}, {}, []
    for e in recent:                                   # newest first: the first event of a subject is its latest
        s = str(e.get('subject') or '')
        latest.setdefault(s, e['kind']); last.setdefault(s, e)
        if e['kind'] in ('broke', 'needs-yes') and s not in stopped: stopped.append(s)
    stopped.reverse()                                  # oldest first reads more naturally
    broken, looked = [r['id'] for r in rows if r.get('works') is False], sum(r.get('works') is not None for r in rows)
    fixed = [s for s in stopped if latest.get(s) == 'fixed']
    mine = [s for s in fixed if last[s].get('by') == 'owner']       # he restarted it from the page (an event before 4.40 has no `by`:
    his = [s for s in fixed if s not in mine]                        # only Argus's own repairs wrote `fixed` then)
    back = [s for s in stopped if latest.get(s) == 'recovered']
    plural = lambda n, one, many: one if n == 1 else many
    n, many = needs.total(need), len(stopped)
    if n:
        head = f'{n} {plural(n, "thing needs", "things need")} you'       # Today's own words and number
    elif broken:                                       # not his to act on: a test read that hangs may come back by itself
        head = f'{len(broken)} {plural(len(broken), "thing is", "things are")} not working right now'
    elif stopped and len(fixed) == many and not (mine and his):
        head = f'Yesterday: {many} {plural(many, "thing", "things")} stopped working, {"you" if mine else "Argus"} fixed {plural(many, "it", "them")}'
    elif stopped:                                      # one whose end nobody saw (a check that rests now) is not said to work
        head = f'Yesterday: {many} {plural(many, "thing", "things")} stopped working' + (f', and {plural(many, "it works", "all work")} again' if len(fixed) + len(back) == many else '')
    else:                                              # the title is often all he reads: no good news in it that nobody saw
        head = 'Argus could not check everything' if silent else 'Yesterday: everything worked'
    said = []
    if n:
        said.append(' '.join(sentence(r['title']) for r in need[:3]))
        if len(need) > 3: said.append(f'And {needs.total(need[3:])} more on Today.')
        if silent: said.append(f'{silent} {plural(silent, "part", "parts")} did not answer, so more may wait for you.')
    elif broken: said.append(f'{names(broken, title)} {plural(len(broken), "does", "do")} not work right now.')
    if mine: said.append(f'You restarted {names(mine, title)} from the page, and {plural(len(mine), "it works", "they work")} now.')
    if his: said.append(f'Argus restarted {names(his, title)} as you allowed, and {plural(len(his), "it works", "they work")} now.')
    if back: said.append(f'{names(back, title)} came back by {plural(len(back), "itself", "themselves")}.')
    if not stopped and not broken and not n:
        if looked: said.append(f'Argus checked {looked} {plural(looked, "thing", "things")} all day, and nothing stopped working.')
        elif not silent: said.append('Nothing stopped working in the last 24 hours.')
    if not n: said.append(f'{silent} {plural(silent, "part", "parts")} did not answer, so something may wait for you.' if silent else 'Nothing waits for you.')
    return {'title': head, 'body': ' '.join(said), 'url': 'argus' if (broken or stopped) and not n else ''}


def tick(rows=lambda: [], now=None, ask=lambda: ([], 0), quiet=None):
    """Send today's summary if it is due. -> the event sent, or None. `ask`: a callable that answers (what needs him now, how
    many parts did not answer) (argus_ui.needs_now); `quiet`: a callable that answers hushed(event) as it is now
    (argus_ui.hushed_now). Each is asked once, only when the summary goes out."""
    if os.environ.get('ARGUS_SUMMARY') == '0': return None
    now = now or datetime.now().astimezone()
    day = due(now, last_date(), at())
    if not day: return None
    save_date(day)                                     # first: a crash below never leads to a second summary
    try: rs = rows()
    except Exception as e:
        log(f'the watch rows could not be read ({type(e).__name__})'); rs = []
    hushed = None
    if quiet is not None:
        try: hushed = quiet()
        except Exception as e: log(f'what keeps quiet could not be read ({type(e).__name__})')
    try: need, silent = ask()
    except Exception as e:                             # Argus's own list is a part too: never "nothing" when nobody could look
        log(f'what needs you could not be read ({type(e).__name__})'); need, silent = [], 1
    s = compose(notify.read_events(500), rs, now, need, silent, hushed)
    return notify.notify(notify.make('summary', 'daily-summary', s['title'], s['body'], s['url'], 'info'))


def start(rows, ask, quiet=None):
    """Its own small thread (one line in the server's start). ARGUS_SUMMARY=0: nothing starts."""
    if os.environ.get('ARGUS_SUMMARY') == '0': return None
    at()                                               # a bad setting is logged once, at start
    def loop():
        while not STOP.wait(EVERY):                    # not at once: the watch has its first look first
            try: tick(rows, ask=ask, quiet=quiet)
            except Exception as e: log(f'failed ({type(e).__name__}: {e})')
    t = threading.Thread(target=loop, name='argus-summary', daemon=True); t.start()
    return t
