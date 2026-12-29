// Exercise the shell without using any real plugin data.
const {BASE, check, page, shot, run} = require('./lib');
run(async b => {
  const fits = p => p.evaluate(() => {
    const r = document.querySelector('#main').getBoundingClientRect();
    return r.left === 0 && r.right === innerWidth && Math.abs(r.bottom - innerHeight) <= 1 &&
      document.documentElement.scrollHeight <= innerHeight + 1 &&
      [...document.querySelectorAll('header button, #argus')].every(e => {
        const t = e.getBoundingClientRect();
        return !t.width || (t.width >= 44 && t.height >= 44 && t.left >= 0 && t.right <= innerWidth);
      });
  });
  for (const [width,height,id] of [[3438,1334,'demo-server'],[320,720,'demo-server'],[390,844,'spartamelee'],[1440,900,'spartamelee']]) {
    const p = await page(b,width,height);
    await p.emulateMedia({reducedMotion:'reduce'});
    const name = id+' '+width, frame = id === 'spartamelee';
    // Only exercise the host here. The installed frame's own checks live in plugins.test.js.
    if (frame) await p.route('**/plugins/spartamelee/', r => r.fulfill({contentType:'text/html',body:
      '<body style="margin:0;text-align:center;color:white;background:#10212c"><button style="height:44px">Center</button><p>Example plugin</p></body>'}));
    await p.goto(BASE+id);
    await p.locator(frame ? '.plugin-frame' : '#demo-ping').waitFor();
    await p.evaluate(() => document.fonts.ready);
    check(await fits(p), name+' fills the viewport without an outer scroll');
    if (frame) check(await p.locator('#scene').isHidden(),name+' hides the covered scene');
    const toggle = p.locator('#pluginToggle'), sections = p.locator('#pluginTools [data-more]');
    check(await toggle.isVisible(),name+' has a way to hide the bar');
    await sections.click();
    check(await p.locator('#muteMore').isVisible(),name+' can reach Mute');
    const current = p.locator('#moreList a[aria-current=page]');
    await current.focus();
    await p.evaluate(() => { drawn.moreList = null; drawNav(); });
    check(await current.evaluate(e => e === document.activeElement),name+' keeps the section focused during refresh');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => !document.querySelector('#moreSheet').open);
    check(await sections.evaluate(e => e === document.activeElement), name+' returns focus to Sections');
    await p.locator('#pluginFind').click();
    check(await p.locator('#findField').evaluate(e => e === document.activeElement),name+' opens Search');
    await p.keyboard.press('Escape');
    await p.evaluate(() => mark(false,true));
    check(await fits(p) && await p.locator('#silence').isVisible(),name+' makes room for the stale notice');
    await p.evaluate(() => mark(true,false));
    await shot(p, 'plugin-'+width);
    if (await toggle.isVisible()) {
      const mounted = await p.locator(frame ? '.plugin-frame' : '#demo-ping').elementHandle();
      await toggle.click();
      check(await fits(p) && await sections.isHidden() && await p.locator('#main').evaluate(e => e.getBoundingClientRect().top === 0),
        name+' folds the whole bar away');
      await shot(p, 'folded-'+width);
      if (frame) {
        await p.frameLocator('iframe').getByRole('button',{name:'Center'}).click({timeout:3000});
        const r = await toggle.boundingBox();
        await p.mouse.move(r.x + 22,r.y + 22);
        await p.mouse.down();
        await p.mouse.move(width/4,20,{steps:6});
        await p.mouse.up();
        check(await sections.isHidden() && (await toggle.boundingBox()).x < width/2, 'slide the reopen tab clear of a control');
      }
      await toggle.press('Enter');
      check(await sections.isVisible() && await mounted.evaluate(e => e.isConnected),name+' reopens the bar without reloading the plugin');
      const full = p.locator('#pluginFull');
      if (await full.isVisible()) {
        await full.click();
        await p.waitForFunction(() => document.fullscreenElement && document.body.classList.contains('plugin-folded'), null, {timeout:4000});
        check(await fits(p), name+' uses the browser fullscreen viewport');
        await toggle.click();
        await full.click();
        await p.waitForFunction(() => !document.fullscreenElement);
        check(await sections.isVisible() && await mounted.evaluate(e => e.isConnected),name+' leaves fullscreen on the same plugin');
      }
    }
    if (!frame) {
      const posts = [];
      await p.route('**/api/{freeze,thaw,bolt,open}', r => { posts.push(r.request().method()); return r.abort(); });
      await p.evaluate(() => {
        const body = document.querySelector('.plugin-body');
        body.style.minHeight='210vh';
        body.insertAdjacentHTML('beforeend','<button data-act="open">Read</button><div class="card"><button data-act="open">Read more</button></div>');
        body.querySelectorAll('button[data-act]').forEach(e => e.click());
        scrollTo(0,innerHeight);
      });
      check(await sections.evaluate(e => e.getBoundingClientRect().top >= 0), name+' keeps Sections reachable on a long page');
      check(!posts.length && await p.evaluate(() => !busy), 'plugin buttons never start a Watch action');
    }
    check(!p.errors.length,name+' has no page errors '+p.errors.join(' | '));
    await p.close();
  }
  const learner = await page(b,390,844);
  // A synthetic limited view at first paint. Use only a plugin available to learners.
  await learner.route('**/static/js/core.js*', async r => {
    const response = await r.fetch();
    await r.fulfill({response,body:"INIT.role='learner';\n"+await response.text()});
  });
  await learner.addInitScript(() => Object.defineProperty(document,'fullscreenEnabled',{value:false}));
  await learner.goto(BASE+'mentor');
  await learner.locator('.plugin-body').waitFor();
  check(await learner.locator('#pluginFind').isHidden() && await learner.locator('#pluginFull').isHidden(),
    'no owner search or unsupported fullscreen control');
  await learner.locator('#pluginTools [data-more]').click();
  check((await learner.locator('#moreList [data-id]').evaluateAll(es => es.map(e => e.dataset.id))).join() === 'home,mentor',
    'learner can switch between Today and Mentor only');
  check(!learner.errors.length,'no learner errors '+learner.errors.join(' | '));
  await learner.close();

  // Observe actual scheduling and paints, including one-shot redraws on resize.
  const map = await page(b, 1440, 900);
  await map.addInitScript(() => {
    window.paint = {loops:0, draws:0};
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = f => { if (f.name === 'loop') paint.loops++; return raf(f); };
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    CanvasRenderingContext2D.prototype.clearRect = function(...args) {
      if (this.canvas.id === 'wx') paint.draws++;
      return clear.apply(this,args);
    };
  });
  await map.goto(BASE+'ariad-node');
  await map.locator('.plugin-server[data-ready]').waitFor();
  // A standalone surface may already ask for the whole browser height.
  await map.addStyleTag({content:'.map-surface{min-height:100vh;height:100dvh;background:#222;color:white}'});
  await map.evaluate(() => {
    const body = document.querySelector('.plugin-body');
    body.innerHTML = '<div class="map-surface">Opaque test surface</div>';
  });
  const measure = async (visible, label) => {
    await map.waitForTimeout(250);
    await map.evaluate(() => { paint.loops=paint.draws=0; dispatchEvent(new Event('resize')); });
    await map.waitForTimeout(600);
    const m = await map.evaluate(() => ({...paint, showing:!!document.querySelector('#scene').getClientRects().length}));
    check(m.showing === visible && (visible ? m.loops>0 && m.draws>0 : !m.loops && !m.draws),label+' '+JSON.stringify(m));
  };
  await measure(false,'scene sleeps behind the map');
  check(await fits(map) && await map.locator('.plugin-body>div').evaluate(e => {
    const r = e.getBoundingClientRect(); return r.left===0 && r.width===innerWidth && r.bottom===innerHeight;
  }), 'map reaches both edges and the bottom without an outer scroll');
  await map.locator('#pluginTools [data-more]').click();
  await map.locator('#wallOpen').click();
  await measure(true,'opening Wallpaper restores the scene');
  await map.keyboard.press('Escape');
  await measure(false,'closing Wallpaper stops the scene again');
  await map.emulateMedia({reducedMotion:'reduce'});
  await map.setViewportSize({width:390,height:844});
  await measure(false,'no still redraw behind the map on a phone');
  check(await fits(map), 'phone map fits without overscroll');
  await map.locator('#pluginToggle').click();
  check(await fits(map) && await map.locator('.map-surface').evaluate(e => e.getBoundingClientRect().height === innerHeight),
    'map expands to the whole phone when the bar folds');
  check(!map.errors.length,'no map errors '+map.errors.join(' | '));
});
