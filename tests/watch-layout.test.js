// Large enough to expose sparse rows even if the usual fixture only has a few services.
const {BASE, check, page, center, atRest, shot, run} = require('./lib');
run(async b => {
  const p = await page(b, 3438, 1334);
  await p.emulateMedia({reducedMotion: 'reduce'});
  const now = new Date().toISOString();
  await p.route('**/api/events*', r => r.fulfill({json: {events: Array.from({length: 10}, (_, i) =>
    ({at: now, title: 'Daily check ' + (i + 1), body: 'The scheduled checks finished. All services answered.'}))}}));
  await p.route('**/api/devices*', r => r.fulfill({json: {checked: now, devices: ['Server','Laptop','Office','Tablet'].map(name =>
    ({name, kind: 'pc', status: 'online', label: 'Online'}))}}));
  await p.goto(BASE + 'argus');
  await p.route('**/api/state*', async r => r.fulfill({json:await p.evaluate(() => S)}));
  await p.evaluate(() => {
    const counts = {argus:1, mnemosyne:6, zeus:4, janus:2, calliope:1, medusa:2, chiron:1, daedalus:1};
    const jobs = Object.entries(counts).flatMap(([persona,n]) => Array.from({length:n}, (_,i) => ({
      persona, name:['Monitor','Daily report','Index','Activity','Catalog','Schedule'][i], job:persona + '-example-' + i,
      state: i ? 'ok' : 'running', last:'10:05 PM', next:i ? 'Sat 4:00 AM' : 'always on', wrote:'12K', mem:'204M',
      canfreeze: true, canrun: true, notes:'Checks the scheduled work and reports changes to the activity log.'
    })));
    const watch = ['mnemosyne','zeus','zeus','zeus'].map((k,i) =>
      ({job:k+'-extra-'+i, title:'Service check '+(i+1), id:'check-'+i, works:true}));
    S = {...S, jobs, watch, needs:[], alerts:[]};
    render();
  });
  await p.locator('.ev').first().waitFor();
  await p.locator('.dev').first().waitFor();
  await p.evaluate(() => document.fonts.ready);
  for (const [width,height] of [[3438,1334],[2752,1024],[1440,900],[1030,1374],[844,390],[600,780],[390,844],[320,720]]) {
    await p.setViewportSize({width,height});
    await p.evaluate(ink => document.documentElement.classList.toggle('eink', ink), width === 1030);
    await atRest(p, '#main');
    const m = await p.evaluate(() => {
      const box = s => document.querySelector(s).getBoundingClientRect(), x = s => Math.round(box(s).width);
      const clipped = [...document.querySelectorAll('header .hint, .chips a, #main :is(.card,button,summary,.ph,.dev,.ev)')]
        .filter(e => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); });
      return {width:x('main'), top:Math.round(box('.lately').top), height:document.documentElement.scrollHeight,
        gap:box('#medusaHome .hint').left - box('#boltHome .hint').right,
        first:box('.persona').top, devices:box('#devices').top,
        cards:document.querySelectorAll('.persona .card').length, clipped:clipped.map(e => e.className)};
    });
    console.log(width, JSON.stringify(m));
    check(!m.clipped.length && m.gap >= 4, width + 'px controls and labels stay inside, separated');
    if (width >= 1440) check(m.width >= width * .88 && m.top < height && m.cards === 18,
      width + 'px shows history and keeps all tasks available');
    if (width < 1240) {
      check((width >= 600 || m.devices < m.first) && !m.cards && await p.locator('.ev:visible').count() === 3,
        'compact view keeps healthy groups folded, devices first on phones and the latest three events');
      await p.locator('#tasksToggle').click();
      await p.evaluate(() => render());
      check(await p.locator('.persona .card').count() === 18, 'Show tasks stays open across redraws');
      await p.locator('#tasksToggle').click();
    }
    await p.evaluate(() => Promise.all([...document.querySelectorAll('.persona img')].map(i => i.decode())));
    await shot(p, 'watch-' + width);
  }
  const link = p.getByRole('link', {name:'History', exact:true});
  check(await link.isVisible(), 'history is one tap away on a phone');
  if (await link.isVisible()) {
    await link.click();
    check(await p.locator('#lately-h').evaluate(e => e.getBoundingClientRect().top < innerHeight && document.activeElement === e),
      'jump reaches history without reloading the page');
  }
  await p.setViewportSize({width:768,height:900});
  await p.evaluate(() => scrollTo(0,0));
  for (const id of ['bolt','medusa']) {
    await p.locator('#'+id+'Home').hover();
    await atRest(p, '.tools');
    check(await p.evaluate(id => {
      const r = document.querySelector('#tip-'+id).getBoundingClientRect();
      const title = document.querySelector('header .title').getBoundingClientRect();
      return r.width && r.left >= title.right && r.right <= innerWidth && [...document.querySelectorAll('.tool .hint')].every(h => {
        const s = h.getBoundingClientRect(); return r.top >= s.bottom || r.right <= s.left || r.left >= s.right;
      });
    },id), id + ' help clears both tool labels');
  }
  await p.setViewportSize({width:1440,height:900});
  await p.locator('.card[data-state=running]').first().waitFor();
  check(await p.locator('#boltHome svg#bolt').isVisible(), 'Watch Run uses the bolt');
  const posts = [];
  await p.route('**/api/{freeze,bolt,thaw}', r => { posts.push(r.request().method()); return r.abort(); });
  for (const act of ['bolt','freeze']) {
    const action = p.locator('.card[data-state=running] [data-act='+act+']').first();
    await action.click();
    check(await p.locator('#confirm').isVisible() && await p.locator('#cCancel').evaluate(e => document.activeElement === e),
      act+' still confirms an interruption and focuses Cancel');
    await p.keyboard.press('Escape');
  }
  await p.locator('#boltHome').press('Enter');
  check(await p.locator('.card.armed-target:focus').count() === 1, 'keyboard Run targets a task');
  await p.keyboard.press('Escape');
  check(!posts.length && await p.locator('#boltHome').getAttribute('aria-pressed') === 'false', 'cancelling sends nothing');
  // A browser may take the pointer back during a drag. Releasing it over a
  // highlighted card in that case must never trigger an action.
  await p.evaluate(() => scrollTo(0,0));
  await p.mouse.move(...await center(p.locator('#boltHome')));
  await p.mouse.down();
  await p.mouse.move(...await center(p.locator('.card[data-state=ok]').first()), {steps:6});
  check(await p.locator('.card.target[data-state=ok]').count() === 1, 'drag highlights a runnable task');
  await p.locator('#boltHome').evaluate(e => e.dispatchEvent(new PointerEvent('pointercancel', {pointerId:drag.id})));
  await p.mouse.up();
  check(await p.evaluate(() => !drag && !busy && !document.querySelector('.card.target')) && !posts.length,
    'pointer cancellation clears the target without starting the task');
  await p.setViewportSize({width:320,height:720});
  await p.evaluate(() => {
    const j = S.jobs.find(j => j.persona === 'janus');
    Object.assign(j,{state:'failed',title:'LongUnbrokenTaskName'.repeat(4),reason:'The check could not finish.'});
    S.needs = [{id:'task-'+j.job,title:'One device check stopped',detail:'',place:'argus',level:'alert',n:1,also:[]}];
    render();
    scrollTo(0,0);
  });
  check(await p.locator('#main > :first-child.trouble').count() === 1 &&
    await p.locator('.persona').first().locator('.card[data-state=failed]').isVisible(), 'a failure stays first and open on a phone');
  await p.locator('#agentsToggle').click();
  check(await p.locator('#nav a[aria-current]').isVisible(), 'Agents shows the current filter');
  await p.locator('#agentsToggle').click();
  await shot(p,'watch-alert');
  await p.evaluate(() => document.documentElement.style.fontSize='32px');
  check(await p.evaluate(() => [...document.querySelectorAll('.card, .job, .actions button, .tblock, .chips button')].every(e => {
    const r=e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth+1;
  })), 'long task names and controls fit at 320px with a 200% root size');
  check(!p.errors.length, 'no Watch errors ' + p.errors.join(' | '));
});
