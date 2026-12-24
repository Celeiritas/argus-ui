#!/usr/bin/env python3
# A stand-in for `systemctl --user` used by the tests: units and their state live in units.json next to this file.
import sys, json, os, time
F=os.path.join(os.path.dirname(__file__),'units.json')
U=json.load(open(F))
a=[x for x in sys.argv[1:] if x not in('--user','--no-legend','--no-block','--now','--type=service')]
def save(): json.dump(U,open(F,'w'),indent=1)
cmd=a[0]
props=[p for i,x in enumerate(a) if x=='-p' and i+1<len(a) for p in a[i+1].split(',')]
if cmd=='list-unit-files':
  for n in U: print(n+'.service enabled enabled')
elif cmd=='show':   # one unit or several, the asked properties of each: one block each, a blank line between
  us=[x for i,x in enumerate(a[1:],1) if not x.startswith('-') and a[i-1]!='-p']
  def value(unit,k):
    base,kind=unit.rsplit('.',1) if '.' in unit else (unit,'service'); u=U.get(base,{}); there=bool(u.get('timer')) if kind=='timer' else base in U
    if k=='Id': return unit
    if k=='LoadState': return 'loaded' if there else 'not-found'
    if kind=='timer': return ('active' if u.get('timer_on') else 'inactive') if k=='ActiveState' else 'Sun 2026-10-25 04:00:00 MDT' if k=='NextElapseUSecRealtime' and u.get('timer_on') else ''
    v=u.get(k,'inactive' if k=='ActiveState' else '')
    return str(int(time.monotonic()*1e6)) if v=='now' else str(v)   # "now": this moment on the monotonic clock, in microseconds as systemd gives it (tests/modes.test.js)
  print('\n\n'.join('\n'.join(f'{k}={value(u,k)}' for k in props) for u in us))
elif cmd=='is-enabled':
  base,kind=a[1].rsplit('.',1); u=U[base]; print('enabled' if u.get(kind+'_en') else 'disabled')
elif cmd=='is-active':
  base,kind=a[1].rsplit('.',1); print(U[base].get('ActiveState','inactive'))
elif cmd=='restart':      # written down, so a test can count the restarts (tests/watch_routes_test.py)
  open(os.path.join(os.path.dirname(F),'restarts.log'),'a').write(' '.join(a[1:])+'\n')
elif cmd in('stop','start','enable','disable'):
  if cmd=='start':        # written down as asked, flags and all, so a test can see what was started and how (tests/modes.test.js)
    open(os.path.join(os.path.dirname(F),'starts.log'),'a').write(' '.join(x for x in sys.argv[1:] if x!='--user')+'\n')
  for unit in a[1:]:
    base,kind=unit.rsplit('.',1); u=U[base]
    if cmd=='enable': u[kind+'_en']=True; 
    if cmd=='disable': u[kind+'_en']=False
    if kind=='timer' and cmd in('stop','disable'): u['timer_on']=False
    if kind=='timer' and cmd in('start','enable') and '--now' in sys.argv or (kind=='timer' and cmd=='start'): u['timer_on']=True
    if kind=='service' and cmd=='stop': u['ActiveState']='inactive'
    if kind=='service' and cmd=='start': u['ActiveState']='active'
  save()
