const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const BASE_URL = 'http://127.0.0.1:4173/';
const OUT = 'artifacts/visual-qa';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';

const targets = [
  { name: 'android-360x640', width: 360, height: 640, dpr: 3, mobile: true },
  { name: 'android-360x800', width: 360, height: 800, dpr: 3, mobile: true },
  { name: 'android-393x873', width: 393, height: 873, dpr: 2.75, mobile: true },
  { name: 'desktop-1365x900', width: 1365, height: 900, dpr: 1, mobile: false },
];

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function screenshot(page, name) {
  await page.screenshot({
    path: OUT + '/' + name + '.png',
    animations: 'disabled',
    caret: 'hide',
  });
}

async function waitForImages(page, selector) {
  await page.waitForFunction(sel => {
    const images = [...document.querySelectorAll(sel)];
    return images.length > 0 && images.every(img => img.complete && img.naturalWidth > 0);
  }, selector, { timeout: 8000 });
}

async function activeExplorePanel(page) {
  return page.locator('[data-experience-panel]:not([hidden])')
    .getAttribute('data-experience-panel');
}

async function checkNoHorizontalOverflow(page, label) {
  const result = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  assert(result.document <= result.viewport + 1, label + ': document horizontal overflow ' + JSON.stringify(result));
  assert(result.body <= result.viewport + 1, label + ': body horizontal overflow ' + JSON.stringify(result));
  return result;
}

async function probeMotion(page, selector) {
  return page.evaluate(async sel => {
    const node = document.querySelector(sel);
    if (!node) return { found: false, samples: 0 };
    let start = 0;
    let last = performance.now();
    let count = 0;
    const deltas = [];
    await new Promise(resolve => {
      const tick = now => {
        if (!start) start = now;
        deltas.push(now - last);
        last = now;
        count++;
        if (now - start < 900) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const style = getComputedStyle(node);
    return {
      found: true,
      samples: count,
      animationName: style.animationName,
      filter: style.filter,
      averageFrameMs: deltas.length ? Number((deltas.reduce((a,b)=>a+b,0) / deltas.length).toFixed(2)) : null,
      framesOver34ms: deltas.filter(value => value > 34).length,
    };
  }, selector);
}

(async () => {
  await fs.mkdir(OUT, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const report = [];

  try {
    for (const target of targets) {
      const context = await browser.newContext({
        viewport: { width: target.width, height: target.height },
        deviceScaleFactor: target.dpr,
        isMobile: target.mobile,
        hasTouch: target.mobile,
        userAgent: target.mobile ? ANDROID_UA : undefined,
        colorScheme: 'light',
        reducedMotion: 'no-preference',
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error)));

      const response = await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      assert(response && response.ok(), target.name + ': site did not return HTTP 200');
      await page.waitForTimeout(650);
      const light = await page.evaluate(() => ({
        width: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        rootTheme: document.documentElement.classList.contains('dark-theme'),
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
      }));
      assert(light.documentWidth <= light.width + 1, target.name + ': horizontal overflow in light mode');

      // Dark mode must theme the actual root canvas, not only its child cards.
      await page.evaluate(() => localStorage.setItem('a-little-day-theme', 'dark'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(600);
      const dark = await page.evaluate(() => ({
        rootTheme: document.documentElement.classList.contains('dark-theme'),
        bodyTheme: document.body.classList.contains('dark-theme'),
        rootBackground: getComputedStyle(document.documentElement).backgroundColor,
        bodyBackground: getComputedStyle(document.body).backgroundColor,
        colorScheme: getComputedStyle(document.documentElement).colorScheme,
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
        pageBackgroundDisplay: document.querySelector('.page-bg')
          ? getComputedStyle(document.querySelector('.page-bg')).display : 'missing',
        countdownBackground: document.querySelector('.birthday-count-wrap')
          ? getComputedStyle(document.querySelector('.birthday-count-wrap')).backgroundColor : 'missing',
      }));
      assert(dark.rootTheme && dark.bodyTheme, target.name + ': dark theme not set on both root and body');
      assert(dark.themeColor === '#211c25', target.name + ': mobile browser chrome theme color is not dark');
      assert(dark.rootBackground === 'rgb(33, 28, 37)', target.name + ': html root background is not dark (' + dark.rootBackground + ')');
      assert(dark.bodyBackground === 'rgb(33, 28, 37)', target.name + ': body background is not dark (' + dark.bodyBackground + ')');
      assert(dark.colorScheme.includes('dark'), target.name + ': color-scheme is not dark');
      assert(dark.pageBackgroundDisplay === 'none', target.name + ': legacy page background should stay hidden in dark mode');
      assert(await page.locator('#teaBanquetTable').evaluate(el => el.hidden),
        target.name + ': bakery banquet table should start hidden');
      await checkNoHorizontalOverflow(page, target.name + ' dark landing');

      await screenshot(page, target.name + '-dark-viewport');
      await page.screenshot({
        path: OUT + '/' + target.name + '-dark-full.png',
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
      });

      // Album: empty state, compact mobile panel, edit route and a real local image upload.
      await page.locator('#openGallery').click();
      await page.waitForTimeout(180);
      assert(await page.locator('#galleryModal').evaluate(el => el.classList.contains('open')),
        target.name + ': album did not open');
      const albumDarkBg=await page.locator('#galleryModal .gallery-panel').evaluate(el=>getComputedStyle(el).backgroundImage);
      assert(albumDarkBg.includes('41, 35, 47') || albumDarkBg.includes('48, 38, 49'),
        target.name + ': album surface is not dark in dark mode ('+albumDarkBg+')');
      assert(await page.locator('#galleryMain .gallery-empty').count() === 1,
        target.name + ': album empty state did not render');
      const albumMetrics = await page.locator('#galleryModal .gallery-panel').evaluate(el => {
        const rect=el.getBoundingClientRect();
        return {
          top:rect.top,bottom:rect.bottom,height:rect.height,viewport:innerHeight,
          scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,
          overflowY:getComputedStyle(el).overflowY,
        };
      });
      assert(albumMetrics.top >= -1 && albumMetrics.bottom <= target.height + 1,
        target.name + ': album panel escapes viewport ' + JSON.stringify(albumMetrics));
      assert(albumMetrics.scrollWidth <= albumMetrics.clientWidth + 1,
        target.name + ': album panel has horizontal overflow');
      if (target.mobile) assert(albumMetrics.height <= target.height * .94,
        target.name + ': album panel is too tall for mobile');
      const emptyAlbum=await page.evaluate(()=>{
        const panel=document.querySelector('#galleryModal .gallery-panel');
        const frame=document.querySelector('#galleryMain .gallery-empty');
        const innerAction=frame?.querySelector('button');
        const action=document.querySelector('#editPhotos');
        const rect=action?.getBoundingClientRect();
        return {
          mainHeight:document.querySelector('#galleryMain').getBoundingClientRect().height,
          actionVisible:!!rect&&rect.top>=0&&rect.bottom<=innerHeight,
          innerActionVisible:!!innerAction&&getComputedStyle(innerAction).display!=='none',
          sideDisplay:getComputedStyle(document.querySelector('#galleryModal .gallery-side')).display,
          footerDisplay:getComputedStyle(document.querySelector('#galleryModal .gallery-tools')).display,
          helperDisplay:getComputedStyle(document.querySelector('#galleryModal .gallery-tools .helper')).display,
          panelOverflow:panel.scrollHeight-panel.clientHeight
        };
      });
      assert(emptyAlbum.actionVisible,target.name+': primary album action is clipped '+JSON.stringify(emptyAlbum));
      if(target.mobile)assert(emptyAlbum.mainHeight<=225,target.name+': empty album frame is too tall '+JSON.stringify(emptyAlbum));
      assert(!emptyAlbum.innerActionVisible&&emptyAlbum.sideDisplay==='none'&&emptyAlbum.helperDisplay==='none',
        target.name+': empty album still shows duplicate controls '+JSON.stringify(emptyAlbum));
      await screenshot(page, target.name + '-album-empty-dark');

      assert(await page.locator('#editPhotos').isVisible(),
        target.name + ': primary album action is not visible');
      if(target.mobile)assert(!(await page.locator('#galleryMain .gallery-empty button').isVisible()),
        target.name + ': duplicate empty-state action should be hidden on compact mobile layouts');
      await page.locator('#editPhotos').click();
      assert(await page.locator('#editorModal').evaluate(el => el.classList.contains('open')),
        target.name + ': empty album button did not open photo editor');
      assert(await page.locator('#tabPhotos').getAttribute('aria-selected') === 'true',
        target.name + ': photo editor did not switch to album tab');
      const testPhoto = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mN8uOosAzbAxIADDE4JANc7Amg2MR/DAAAAAElFTkSuQmCC',
        'base64'
      );
      await page.locator('#photoEditor [data-photo-file="0"]').setInputFiles({
        name: 'qa-memory.png',
        mimeType: 'image/png',
        buffer: testPhoto,
      });
      await page.waitForFunction(() => {
        const image=document.querySelector('#photoEditor .photo-edit-preview img');
        return !!image && image.complete && image.naturalWidth>0;
      }, null, { timeout: 8000 });
      assert((await page.locator('#photoEditor .photo-edit').first().locator('.helper').textContent())
        .includes('Ảnh trên thiết bị này'),
        target.name + ': photo upload did not update the local-only helper');
      await page.locator('#saveEdit').click();
      assert(!(await page.locator('#editorModal').evaluate(el => el.classList.contains('open'))),
        target.name + ': save did not close editor');
      await page.locator('#openGallery').click();
      await waitForImages(page, '#galleryMain img');
      const photoFrame=await page.locator('#galleryMain img').evaluate(img=>({
        naturalWidth:img.naturalWidth,naturalHeight:img.naturalHeight,
        objectFit:getComputedStyle(img).objectFit,
        frameHeight:img.parentElement.getBoundingClientRect().height
      }));
      assert(photoFrame.naturalWidth>0&&photoFrame.naturalHeight>0&&photoFrame.objectFit==='contain',
        target.name+': uploaded photo is not contained in its frame '+JSON.stringify(photoFrame));
      assert((await page.locator('#galleryCount').textContent()).trim() === '1 tấm ảnh',
        target.name + ': uploaded image count is incorrect');
      assert(await page.locator('#thumbList .thumb').count() === 1,
        target.name + ': thumbnail missing after photo upload');
      await page.locator('#galleryModal [data-close]').click();

      // Explore must offer random discovery and change to a different destination each time.
      await page.locator('#openFun').click();
      assert(await page.locator('#funModal').evaluate(el => el.classList.contains('open')),
        target.name + ': explore did not open');
      const funDarkBg=await page.locator('#funModal .fun-panel').evaluate(el=>getComputedStyle(el).backgroundImage);
      assert(funDarkBg.includes('41, 35, 47') || funDarkBg.includes('48, 38, 49'),
        target.name + ': explore surface is not dark in dark mode ('+funDarkBg+')');
      assert(await page.locator('#exploreRandomButton').count() === 1,
        target.name + ': random discovery button is missing');
      const randomPicks = [];
      for (let i=0;i<4;i++) {
        await page.locator('#exploreRandomButton').click();
        await page.waitForTimeout(160);
        const picked = await activeExplorePanel(page);
        assert(['bakery','sakura','idol'].includes(picked),
          target.name + ': random discovery selected an unknown panel (' + picked + ')');
        if (randomPicks.length) {
          assert(picked !== randomPicks[randomPicks.length-1],
            target.name + ': random discovery repeated the previous world');
        }
        randomPicks.push(picked);
      }

      // Bakery: selecting treats physically populates the table; party button restarts choreography.
      await page.locator('#exploreTabBakery').click();
      await waitForImages(page, '#teaPartyStage img');
      const dessertLayout = await page.locator('.dessert-picks').evaluate(el => ({
        display:getComputedStyle(el).display,
        columns:getComputedStyle(el).gridTemplateColumns,
        buttonWidth:el.querySelector('.dessert-pick')?.getBoundingClientRect().width || 0,
      }));
      assert(dessertLayout.display === 'grid', target.name + ': dessert chooser is not a grid');
      if (target.mobile) assert(dessertLayout.buttonWidth > 82,
        target.name + ': dessert cards are too narrow (' + dessertLayout.buttonWidth + 'px)');
      const teaDark = await page.locator('#teaPartyStage').evaluate(el => ({
        background:getComputedStyle(el).backgroundImage,
        color:getComputedStyle(el).color,
      }));
      if (dark.rootTheme) assert(teaDark.background.includes('48, 38, 51') || teaDark.background.includes('103, 73, 101'),
        target.name + ': bakery stage is not using its dark palette');
      if (await page.locator('.dessert-pick.is-picked').count() === 0) {
        await page.locator('#teaPartyButton').click();
        assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('has-banquet')),
          target.name + ': first party did not create the table');
        assert(await page.locator('#teaTableTreats .tea-table-treat').count() >= 3,
          target.name + ': first party did not auto-serve a random treat');
      }
      await page.locator('.dessert-pick[data-dessert-label="Dâu tây"]').click();
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('has-banquet')),
        target.name + ': choosing a treat did not reveal the banquet table');
      assert(!(await page.locator('#teaBanquetTable').evaluate(el => el.hidden)),
        target.name + ': banquet table remains hidden');
      assert(await page.locator('#teaTableTreats .tea-table-treat').count() >= 3,
        target.name + ': table did not receive the chosen treat and side treats');
      const servedTable=await page.locator('#teaBanquetTable').evaluate(el=>{
        const table=el.getBoundingClientRect();
        const stage=el.parentElement.getBoundingClientRect();
        const party=el.parentElement.querySelector('#teaPartyButton').getBoundingClientRect();
        return {tableWidth:table.width,tableBottom:table.bottom,partyTop:party.top,stageWidth:stage.width};
      });
      const minimumTableWidth=target.mobile?servedTable.stageWidth*.45:180;
      assert(servedTable.tableWidth>=minimumTableWidth,
        target.name+': banquet table is too small '+JSON.stringify(servedTable));
      assert(servedTable.tableBottom<=servedTable.partyTop+2,
        target.name+': party button overlaps the table '+JSON.stringify(servedTable));
      assert((await page.locator('#dessertSelectedName').textContent()).trim() === 'Dâu tây',
        target.name + ': selected dessert name did not update');
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-partying')),
        target.name + ': treat selection did not start party choreography');
      await page.waitForTimeout(180);
      await screenshot(page, target.name + '-bakery-banquet-dark');

      const previousTreat = await page.locator('.dessert-pick.is-picked').getAttribute('data-dessert-label');
      await page.locator('#randomTreatButton').click();
      const randomTreat = await page.locator('.dessert-pick.is-picked').getAttribute('data-dessert-label');
      assert(randomTreat && randomTreat !== previousTreat,
        target.name + ': random treat did not choose a new dessert');
      await page.locator('#teaPartyButton').click();
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-partying')),
        target.name + ': open party button did not restart animation');
      assert(await page.locator('#teaTableTreats .tea-table-treat').count() >= 3,
        target.name + ': party button produced no table or sweets');
      await page.locator('#teaPartyStage .tea-friend-pudding').click({ force: true });
      assert(await page.locator('#teaPartyStage .tea-friend-pudding').evaluate(el =>
        el.classList.contains('is-talking') && el.classList.contains('is-reacting')),
        target.name + ': chibi tap did not trigger a speech bubble and reaction');
      assert(!(await page.locator('#toast').evaluate(el => el.classList.contains('show'))),
        target.name + ': chibi action created a blocking toast');
      const chibiMotion = await probeMotion(page, '#teaPartyStage .tea-friend-sakura');
      assert(chibiMotion.animationName.includes('chibiSway') || chibiMotion.animationName.includes('chibiCheer'),
        target.name + ': chibi has no idle/party animation');
      assert(chibiMotion.filter === 'none', target.name + ': chibi still uses a costly CSS filter');
      if(target.mobile)assert(chibiMotion.framesOver34ms<7,
        target.name+': chibi motion misses too many 30fps frame budgets '+JSON.stringify(chibiMotion));
      await checkNoHorizontalOverflow(page, target.name + ' bakery');

      // Sakura: each draw changes to a random card, with a visible 3D reveal and draw counter.
      await page.locator('#exploreTabSakura').click();
      await waitForImages(page, '#magicCardButton img');
      const sakuraDarkBg=await page.locator('.sakura-card-stage').evaluate(el=>getComputedStyle(el).backgroundImage);
      assert(sakuraDarkBg.includes('85, 66, 94'),
        target.name + ': Sakura card stage is not dark in dark mode ('+sakuraDarkBg+')');
      const drawsBefore = Number((await page.locator('#sakuraDrawCount').textContent()).split('/')[0].trim());
      await page.locator('#magicCardReveal').click();
      await page.waitForTimeout(900);
      assert(await page.locator('#magicCardButton').evaluate(el => el.classList.contains('is-flipped')),
        target.name + ': Sakura card did not flip');
      const drawsAfterFirstManual = Number((await page.locator('#sakuraDrawCount').textContent()).split('/')[0].trim());
      assert(drawsAfterFirstManual === drawsBefore + 1,
        target.name + ': Sakura draw counter did not increase after a manual draw');
      const firstCard = await page.locator('#magicCardButton').getAttribute('data-card-index');
      const firstTitle = (await page.locator('#magicCardSeal').textContent()).trim();
      assert(firstCard !== null && firstTitle.length>0,
        target.name + ': random Sakura card has no title or index');
      await page.locator('#magicCardButton').click();
      await page.waitForTimeout(900);
      const secondCard = await page.locator('#magicCardButton').getAttribute('data-card-index');
      assert(secondCard !== firstCard, target.name + ': consecutive Sakura draws repeated the same card');
      const drawsAfterSecond = Number((await page.locator('#sakuraDrawCount').textContent()).split('/')[0].trim());
      assert(drawsAfterSecond === drawsBefore + 2,
        target.name + ': second Sakura draw was not counted (before=' + drawsBefore + ', after=' + drawsAfterSecond + ')');
      await screenshot(page, target.name + '-sakura-random-card-dark');
      await checkNoHorizontalOverflow(page, target.name + ' Sakura');

      // Ai: this is a short participatory challenge, not a decorative on/off switch.
      await page.locator('#exploreTabIdol').click();
      await waitForImages(page, '#idolStage img');
      const idolDarkBg=await page.locator('#idolStage').evaluate(el=>getComputedStyle(el).backgroundImage);
      const idolRgbStops=[...idolDarkBg.matchAll(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/g)]
        .map(match=>match.slice(1,4).map(Number));
      const hasDarkIdolStop=idolRgbStops.some(([r,g,b])=>(.2126*r+.7152*g+.0722*b)<95);
      assert(hasDarkIdolStop,
        target.name + ': Ai stage is not using a dark palette ('+idolDarkBg+')');
      if (await page.locator('#idolStage').evaluate(el => el.classList.contains('is-live'))) {
        await page.locator('#idolStageButton').click();
      }
      await page.locator('#idolStageButton').click();
      assert(await page.locator('#idolStage').evaluate(el => el.classList.contains('is-live')),
        target.name + ': Ai stage did not turn on');
      assert(await page.locator('#idolTapButton').isEnabled(),
        target.name + ': Ai rhythm challenge did not activate');
      for (let i=0;i<5;i++) await page.locator('#idolTapButton').click();
      assert((await page.locator('#idolTapCount').textContent()).trim() === '5 / 5 NHỊP',
        target.name + ': Ai challenge progress did not reach five');
      assert(await page.locator('#idolStage').evaluate(el => el.classList.contains('is-encore')),
        target.name + ': completion did not trigger encore state');
      assert(await page.locator('#idolTapButton').isDisabled(),
        target.name + ': completed challenge still accepts taps');
      const aiStatus = (await page.locator('#idolQuestStatus').textContent()).trim();
      assert(aiStatus.length > 20, target.name + ': Ai completion did not show a meaningful result');
      await screenshot(page, target.name + '-ai-encore-dark');
      const aiMotion = await probeMotion(page, '#idolStage .idol-stage-chibi');
      assert(aiMotion.animationName.includes('aiPerformance'),
        target.name + ': Ai performance animation is missing');
      await checkNoHorizontalOverflow(page, target.name + ' Ai');

      const funMetrics = await page.locator('#funModal .fun-panel').evaluate(el => {
        const r=el.getBoundingClientRect();
        return {top:r.top,bottom:r.bottom,height:r.height,viewport:innerHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth};
      });
      assert(funMetrics.top >= -1 && funMetrics.bottom <= target.height + 1,
        target.name + ': explore panel escapes viewport');
      assert(funMetrics.scrollWidth <= funMetrics.clientWidth + 1,
        target.name + ': explore panel has horizontal overflow');
      await page.locator('#funModal [data-close]').click();

      // Return to light theme and test root/theme-color synchronization.
      await page.locator('#themeToggle').click();
      await page.waitForTimeout(120);
      const lightAgain = await page.evaluate(() => ({
        rootTheme:document.documentElement.classList.contains('dark-theme'),
        bodyTheme:document.body.classList.contains('dark-theme'),
        rootBackground:getComputedStyle(document.documentElement).backgroundColor,
        bodyBackground:getComputedStyle(document.body).backgroundColor,
        colorScheme:getComputedStyle(document.documentElement).colorScheme,
        themeColor:document.querySelector('meta[name="theme-color"]')?.content || null,
      }));
      assert(!lightAgain.rootTheme && !lightAgain.bodyTheme,
        target.name + ': switching back to light did not clear theme classes');
      assert(lightAgain.themeColor === '#faf7f4', target.name + ': light browser chrome color did not restore');
      assert(!lightAgain.colorScheme.includes('dark'), target.name + ': color-scheme stayed dark after switching to light');
      await checkNoHorizontalOverflow(page, target.name + ' final light');
      await screenshot(page, target.name + '-light-viewport');
      await page.screenshot({
        path: OUT + '/' + target.name + '-light-full.png',
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
      });

      assert(pageErrors.length === 0,
        target.name + ': browser JavaScript errors: ' + pageErrors.join(' | '));

      report.push({
        target:target.name,
        light,
        dark,
        albumMetrics,
        dessertLayout,
        teaDark,
        randomPicks,
        chibiMotion,
        aiMotion,
        funMetrics,
        lightAgain,
        pageErrors,
        interactions:{
          albumEmptyState:true,
          localImageUpload:true,
          randomExplore:true,
          banquetTableAndTreats:true,
          randomDessert:true,
          chibiReaction:true,
          randomSakuraCards:true,
          aiFiveTapChallenge:true,
          encore:true,
        },
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  await fs.writeFile(OUT + '/report.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
})().catch(error=>{
  console.error(error);
  process.exitCode=1;
});
