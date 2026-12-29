// The phone has two long lists of its own. A test double exposes just the
// managed layout contract. No installed map, tracker files or network writes.
const {BASE, check, page, run, shot} = require('./lib');

function fixture(el) {
  const items = Array.from({length:18}, (_,i) => '<button>Place '+(i+1)+'</button>').join('');
  el.innerHTML = `<div class="an-root an-managed an-ready">
    <div class="an-head"><a class="an-ball" href="#">Home</a><h2 class="an-name">Projects</h2>
      <div class="an-acts"><button>1</button><button>2</button><button>3</button></div></div>
    <div class="an-view"><div><div class="an-map"><div class="am-main">
      <div class="am-panel"><button>Open details</button><p>Overview</p></div>
      <div class="am-mapside"><div class="w-body">${items}</div></div>
    </div></div></div></div><canvas class="an-lines" style="position:absolute;top:30px;left:0" width="1" height="900"></canvas>
  </div>`;
  const map = el.querySelector('.an-map'), panel = el.querySelector('.am-panel');
  function resize() {
    map.classList.toggle('am-upright', innerWidth < 1040);
    map.style.setProperty('--am-room', (innerHeight-map.getBoundingClientRect().top-12)+'px');
  }
  addEventListener('resize', resize);
  resize();
  el.querySelector('.am-mapside').onclick = () => {
    panel.parentElement.classList.add('am-open');
    panel.firstChild.focus({preventScroll:true});
  };
  panel.firstChild.onclick = () => panel.parentElement.classList.remove('am-open');
}

run(async b => {
  const p = await page(b,390,844);
  await p.route('**/plugins/ariad-node/page.js*', r => r.fulfill({contentType:'text/javascript',
    body:"leafy.register('ariad-node',{show:"+fixture.toString()+"});"}));
  await p.goto(BASE+'ariad-node');
  await p.locator('.an-head').waitFor();
  await p.addStyleTag({content:`
    .an-root{padding-inline:16px;position:relative;--ground:#17202a;--ink:#fff;--line:#9ab}
    .an-head{display:flex;align-items:center;gap:4px;min-height:60px}
    .an-ball{width:44px}.an-name{margin:0 auto 0 0}.an-acts{display:flex;margin-right:-10px}
    .an-root{overflow-x:clip}.an-lines{pointer-events:none}
    @media(min-width:1040px){.an-lines{height:1px}}
    .am-main{display:flex;align-items:start}.am-panel,.am-mapside{flex:1}
    .am-panel{min-height:620px}.am-mapside{min-height:var(--am-room)}
    .am-upright .am-main{display:block}.am-upright .am-mapside{margin-top:42px;height:1085px}
    .am-upright .am-mapside button{display:block;height:56px}
    .am-upright .am-open .am-mapside{display:none}
  `});
  const fits = () => p.evaluate(() => document.documentElement.scrollHeight === innerHeight &&
    document.documentElement.scrollWidth === innerWidth && scrollY === 0);
  const panes = p.locator('#grovePanes'), toggle = p.locator('#pluginToggle');
  for (const [width,height] of [[390,844],[320,667],[844,390],[412,915]]) {
    await p.setViewportSize({width,height}); await p.waitForTimeout(160);
    check(await fits(),width+'px has no outer scroll with navigation visible');
    check(await panes.isVisible(),width+'px offers a direct switch');
    if (!await panes.isVisible()) continue;
    const overview = panes.getByText('Overview'), map = panes.getByText('Map',{exact:true});
    await overview.click();
    check(await p.locator('.am-panel').isVisible() && await p.locator('.am-mapside').isHidden(), 'overview stands alone');
    if (height >= 844) check(await p.locator('#main').evaluate(el => el.scrollHeight === el.clientHeight),'short overview needs no scrolling');
    await map.press('Enter');
    check(await p.locator('.am-panel').isHidden() && await map.getAttribute('aria-pressed') === 'true', 'keyboard opens the map without the overview above it');
    await toggle.click();
    check(await fits() && await panes.isVisible(), 'folding the host keeps the map switch in reach');
    check(await p.locator('.an-head button').evaluateAll(bs=>bs.every(b=>{
      const r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })), 'the reopen tab leaves the map actions clickable');
    const last = p.locator('.am-mapside button').last();
    await last.scrollIntoViewIfNeeded();
    check(await last.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight+1) &&
      await panes.evaluate(el => el.getBoundingClientRect().top >= 0) && await fits(), 'last place is reachable without scrolling away navigation');
    await last.click();
    check(await panes.isHidden() && await p.locator('.am-panel button').evaluate(e => e.getBoundingClientRect().top >= 0), 'opening a place reveals its details');
    await p.locator('.am-panel button').click();
    check(await map.isVisible() && await p.locator('.am-mapside').isVisible(), 'returning restores the map');
    await overview.click(); await toggle.click();
    check(await p.locator('.an-lines').isHidden(), 'the last thread drawing does not extend the overview');
    check(await fits() && await panes.locator('button').evaluateAll(bs => bs.every(b => {
      const r=b.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.height>=44 && r.width>=44;
    })), 'both touch targets stay on screen');
    await shot(p,'managed-map-'+width);
  }
  await p.setViewportSize({width:1440,height:900}); await p.waitForTimeout(200);
  for (const expanded of [true,false,true]) {
    if (await toggle.getAttribute('aria-expanded') !== String(expanded)) await toggle.click();
    await p.waitForTimeout(180);
    check(await fits() && await panes.isHidden() && await p.locator('#main').evaluate(e => e.scrollHeight === e.clientHeight),
      'desktop keeps both columns within the available height, navigation '+expanded);
  }
  await p.setViewportSize({width:1280,height:720});
  await p.waitForTimeout(250);
  check(await fits() && await p.locator('.an-head').evaluate(e => e.offsetHeight === 48) &&
    await p.locator('#main').evaluate(e => e.scrollHeight === e.clientHeight), 'short laptop fits the navigation and map');
  check(!p.errors.length,'no page errors '+p.errors.join(' | '));
});
