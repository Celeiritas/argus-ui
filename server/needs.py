"""What needs the owner: one list (docs/home.md "One list of needs"). Today's rows and number, the number on the bar, Argus's
page and the 08:00 summary (summary.py) all read it, so they never disagree about what is wrong or how much. The broken things
are made only here. The sections are added by the page itself as each one answers: its rules (needCount in web/js/core.js,
needRank and lead in web/js/home.js) are those of collect() and cost() here, and change together with them.

collect(state, statuses) -> the rows, in the order of what it costs to leave them (cost()). A row:
  id      'check-<check>', 'task-<job>', 'alert-<file>' or 'needs-<section>'
  level   'alert': broken now, and it will not mend by itself; 'warn': a task that failed and tries again by itself;
          'needs': a section that says it needs him
  title   what is wrong, one plain sentence; detail: one more, or ''
  place   the section to open
  n       how many things the row stands for (a drive that is gone also counts the programs that went with it, named in `also`)
Only what he can still act on is here: not a task marked known, a quiet section, a warning or a test read that hangs."""
import re

import quiet


def cost(row):
    """What broke, then Mnemosyne (his data), then Zeus (a yes waits), then the rest: needRank() in web/js/home.js."""
    return 0 if row['level'] != 'needs' else {'memory': 1, 'throne': 2}.get(row['place'], 3)


def lead(text):
    """(the first sentence, the rest), as lead() in web/js/home.js: "4 a.m. and" and "drive no. 2" end no sentence."""
    for m in re.finditer(r'(?<=[.!?])\s+(?=\S)', text):
        before, after = text[:m.start()], text[m.end():]
        if after[0].islower() or after[0].isdigit() and re.search(r'\b[^\W\d_]{1,2}\.$', before): continue
        return before, after
    return text, ''


def is_about(j, name): return bool(name) and name in (j['job'], j.get('base'))


def row(id_, level, title, detail='', place='argus', n=1, also=()):
    return dict(id=id_, level=level, title=title, detail=detail, place=place, n=n, also=list(also))


def check_rows(checks):
    """One row per failed check. A drive that is gone is the cause: it comes first, and what only waits for it is folded into it."""
    say = lambda w: row('check-' + w['id'], 'alert', w['title_line'] or f"{w['title']}: {w['reason']}")
    drives, rest = {}, []
    for w in checks:
        if w['drive'] and w['mount'] and w['mount'] not in drives: drives[w['mount']] = say(w)
    for w in checks:
        d = drives.get(w['mount'])
        if d and d['id'] == 'check-' + w['id']: continue
        if d and w['code'].startswith('drive-'):
            d['n'] += 1
            if not w['drive']: d['also'].append(w['title'])
        else: rest.append(say(w))
    return [*drives.values(), *rest]


def task_row(j, gods):
    again = f"Next try by itself: {j['retry']}." if j.get('retry') else ''
    return row('task-' + j['job'], 'warn' if again else 'alert', f"{j.get('title') or gods.get(j['persona'], '') + ' ' + j['name']} failed".strip(), ' '.join(x for x in (j.get('about'), again) if x))


def broken(state):
    """Every broken thing on Argus's page, once each: a failed task, a program that runs but does not do its job, an alert."""
    jobs, gods = state['jobs'], {p['key']: p['name'] for p in state['personas']}
    down = [w for w in state['watch'] if w['works'] is False]
    bad = [j for j in jobs if quiet.failing(j)]
    checks, tasks = [], []
    for j in bad:
        if j.get('known'): continue
        w = next((w for w in down if is_about(j, w['job'])), None)      # a check says why; the task alone only that it failed
        if w: checks.append(w)
        else: tasks.append(task_row(j, gods))
    lone = [w for w in down if w['code'] != 'read-hung' and not any(is_about(j, w['job']) for j in jobs)]
    alerts = [row('alert-' + a['file'], 'alert', a['message'], place=a['link'] or 'argus') for a in state['alerts'] if a['level'] == 'alert'
              and not any(a['file'] == 'watch-' + w['id'] for w in lone) and not any(is_about(j, a['job']) for j in bad)]
    return check_rows(checks + lone) + tasks + alerts


def collect(state, statuses=None):
    """state: argus_ui.state(). statuses: {section: its status} as api/<section>/status answers it (a quiet one never needs him)."""
    rows = broken(state)
    for section, s in (statuses or {}).items():
        if s.get('needs'):
            first, rest = lead(s['line'].strip())
            rows.append(row('needs-' + section, 'needs', first, rest, section, s.get('count') or 1))
    return sorted(rows, key=cost)


def total(rows): return sum(r['n'] for r in rows)
