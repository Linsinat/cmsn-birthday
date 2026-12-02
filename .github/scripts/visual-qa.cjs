const fs = require('node:fs/promises');
const { chromium } = require('playwright');

const BASE_URL = 'http://127.0.0.1:4173/';
const OUT = 'artifacts/visual-qa';
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36';

const targets = [
  { name: 'android-360x800', width: 360, height: 800, dpr: 3, mobile: true },
  { name: 'android-393x873', width: 393, height: 873, dpr: 2.75, mobile: true },
  { name: 'desktop-1365x900', width: 1365, height: 900, dpr: 1, mobile: false },
];

async function revealScrollableSections(page) {
  await page.evaluate(async () => {
    const step = Math.max(320, Math.floor(innerHeight * 0.72));
    const max = document.documentElement.scrollHeight;
    for (let y = 0; y < max; y += step) {
      window.scrollTo(0, y);
      await new Promise(resolve => requestAnimationFrame(() =>
        requestAnimationFrame(resolve)));
      await new Promise(resolve => setTimeout(resolve, 90));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(500);
}

async function waitForImages(page, selector) {
  await page.waitForFunction(sel => {
    const images = [...document.querySelectorAll(sel)];
    return images.length > 0 && images.every(img => img.complete && img.naturalWidth > 0);
  }, selector, { timeout: 5000 });
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function screenshot(page, name) {
  await page.screenshot({
    path: OUT + '/' + name + '.png',
    animations: 'disabled',
  });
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
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on('pageerror', error => pageErrors.push(String(error)));

      const response = await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      assert(response && response.ok(), target.name + ': site did not return HTTP 200');
      await page.waitForTimeout(700);

      const light = await page.evaluate(() => ({
        width: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        theme: document.documentElement.classList.contains('dark-theme'),
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
      }));
      assert(light.documentWidth <= light.width + 1, target.name + ': horizontal overflow in light mode');

      await page.evaluate(() => localStorage.setItem('a-little-day-theme', 'dark'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(900);

      const dark = await page.evaluate(() => {
        const bg = document.querySelector('.page-bg');
        const count = document.querySelector('.birthday-count-wrap');
        return {
          width: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          rootTheme: document.documentElement.classList.contains('dark-theme'),
          bodyTheme: document.body.classList.contains('dark-theme'),
          pageBackgroundDisplay: bg ? getComputedStyle(bg).display : 'missing',
          htmlBackground: getComputedStyle(document.documentElement).backgroundColor,
          bodyBackground: getComputedStyle(document.body).backgroundColor,
          themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
          cakeAnimation: document.querySelector('.cake-art')
            ? getComputedStyle(document.querySelector('.cake-art')).animationName : 'missing',
          countWrapBackground: count ? getComputedStyle(count).backgroundColor : 'missing',
          mobilePlayerDisplay: document.querySelector('.mini-player')
            ? getComputedStyle(document.querySelector('.mini-player')).display : 'missing',
          mascotBubbleOpacity: document.querySelector('.chibi-bubble')
            ? getComputedStyle(document.querySelector('.chibi-bubble')).opacity : 'missing',
        };
      });

      assert(dark.rootTheme && dark.bodyTheme, target.name + ': dark theme not applied to root and body');
      assert(dark.themeColor === '#211c25', target.name + ': browser theme-color is not dark');
      assert(dark.pageBackgroundDisplay === 'none', target.name + ': dark root background fallback is not active');
      assert(dark.htmlBackground === 'rgb(33, 28, 37)' && dark.bodyBackground === 'rgb(33, 28, 37)',
        target.name + ': html/body background is not consistently dark');
      assert(dark.documentWidth <= dark.width + 1, target.name + ': horizontal overflow in dark mode');
      assert(dark.cakeAnimation !== 'none' && dark.cakeAnimation !== 'missing',
        target.name + ': cake idle animation missing');

      if (target.mobile) {
        assert(dark.mobilePlayerDisplay === 'none',
          target.name + ': floating music player still covers the mobile hero');
        assert(dark.mascotBubbleOpacity === '0',
          target.name + ': hero mascot bubble is visible before interaction');
      }
      const wrapColor = dark.countWrapBackground.match(/rgba?\(([^)]+)\)/i);
      assert(wrapColor, target.name + ': countdown background could not be read');
      const wrapParts = wrapColor[1].split(',').map(v => parseFloat(v.trim()));
      const wrapAlpha = wrapParts.length > 3 ? wrapParts[3] : 1;
      const wrapLuma = [0,1,2].reduce((sum,i) =>
        sum + (wrapParts[i] * wrapAlpha + [33,28,37][i] * (1-wrapAlpha)), 0) / 3;
      assert(wrapLuma < 95, target.name + ': dark countdown panel is still too bright');

      await revealScrollableSections(page);
      const darkRevealStats = await page.evaluate(() => ({
        revealVisible: [...document.querySelectorAll('.reveal-on-scroll')]
          .filter(el => el.getClientRects().length).length,
        revealActivated: [...document.querySelectorAll('.reveal-on-scroll')]
          .filter(el => el.getClientRects().length && el.classList.contains('is-visible')).length,
        pageHeight: document.documentElement.scrollHeight,
      }));
      await screenshot(page, target.name + '-dark-viewport');
      await page.screenshot({
        path: OUT + '/' + target.name + '-dark-full.png',
        fullPage: true,
        animations: 'disabled',
      });

      // Album empty state, mobile layout, and route to photo editing.
      await page.locator('#openGallery').click();
      await page.waitForTimeout(250);
      assert(await page.locator('#galleryModal').evaluate(el => el.classList.contains('open')),
        target.name + ': album modal did not open');
      assert(await page.locator('#galleryMain .gallery-empty').count() === 1,
        target.name + ': album empty state did not render');
      const albumMetrics = await page.locator('#galleryModal .gallery-panel').evaluate(el => {
        const r = el.getBoundingClientRect();
        return { top:r.top,bottom:r.bottom,height:r.height,viewport:innerHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth };
      });
      assert(albumMetrics.top >= -1 && albumMetrics.bottom <= target.height + 1,
        target.name + ': album panel escapes viewport');
      await screenshot(page, target.name + '-album-empty-dark');
      assert(await page.locator('#editPhotos').isVisible(),
        target.name + ': primary album action is not visible');
      if(target.mobile)assert(!(await page.locator('#galleryMain .gallery-empty button').isVisible()),
        target.name + ': duplicate empty-state action should be hidden on compact mobile layouts');
      await page.locator('#editPhotos').click();
      assert(await page.locator('#editorModal').evaluate(el => el.classList.contains('open')),
        target.name + ': Add photo did not open editor');
      assert(await page.locator('#tabPhotos').getAttribute('aria-selected') === 'true',
        target.name + ': photo editor did not select the album tab');
      const testPhoto = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFUlEQVR42mN8uOosAzbAxIADDE4JANc7Amg2MR/DAAAAAElFTkSuQmCC',
        'base64'
      );
      await page.locator('#photoEditor [data-photo-file="0"]').setInputFiles({
        name:'qa-memory.png',mimeType:'image/png',buffer:testPhoto,
      });
      await page.waitForFunction(() => {
        const image=document.querySelector('#photoEditor .photo-edit-preview img');
        return !!image && image.complete && image.naturalWidth>0;
      }, null, { timeout:5000 });
      assert((await page.locator('#photoEditor .photo-edit').first().locator('.helper').textContent()).includes('Ảnh trên thiết bị này'),
        target.name + ': uploaded photo did not update its preview state');
      await page.locator('#saveEdit').click();
      assert(!(await page.locator('#editorModal').evaluate(el => el.classList.contains('open'))),
        target.name + ': editor did not close after saving photo');
      await page.locator('#openGallery').click();
      await waitForImages(page, '#galleryMain img');
      assert((await page.locator('#galleryCount').textContent()).trim() === '1 tấm ảnh',
        target.name + ': uploaded photo was not counted in the album');
      assert(await page.locator('#thumbList .thumb').count() === 1,
        target.name + ': uploaded photo thumbnail was not rendered');
      await screenshot(page, target.name + '-album-one-photo-dark');
      await page.locator('#galleryModal [data-close]').click();

      // Explore bakery: selected treat must update the tray and launch the party.
      await page.locator('#openFun').click();
      assert(await page.locator('#funModal .fun-panel').evaluate(el => el.scrollTop === 0),
        target.name + ': explore modal did not open at its first screen');
      assert(!(await page.locator('#exploreBakeryPanel').evaluate(el => el.hidden)),
        target.name + ': bakery tab is not visible by default');
      assert(await page.locator('#exploreSakuraPanel').evaluate(el => el.hidden),
        target.name + ': Sakura panel should be hidden while bakery is active');
      await waitForImages(page, '#teaPartyStage img');
      await screenshot(page, target.name + '-explore-entry-dark');
      const dessertLayout = await page.locator('.dessert-picks').evaluate(el => ({
        display:getComputedStyle(el).display,
        columns:getComputedStyle(el).gridTemplateColumns,
        buttonWidth:el.querySelector('.dessert-pick')?.getBoundingClientRect().width || 0,
      }));
      assert(dessertLayout.display === 'grid',
        target.name + ': dessert choices are not rendered as a grid');
      if(target.mobile)assert(dessertLayout.buttonWidth > 82,
        target.name + ': dessert buttons are too narrow (' + dessertLayout.buttonWidth + 'px)');
      const teaBackground = await page.locator('#teaPartyStage').evaluate(el => getComputedStyle(el).backgroundImage);
      assert(teaBackground.includes('48, 38, 51'),
        target.name + ': tea stage dark background override is missing');
      await page.locator('#randomTreatButton').click();
      assert(await page.locator('.dessert-pick.is-picked').count() === 1,
        target.name + ': random dessert did not select exactly one treat');
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-table-set')),
        target.name + ': random dessert did not put a treat on the table');
      assert(await page.locator('#teaTableIcon').textContent() !== '✧',
        target.name + ': random dessert table has no selected treat');
      await page.locator('.dessert-pick[data-dessert-label="Dâu tây"]').click();
      assert(await page.locator('.dessert-pick[data-dessert-label="Dâu tây"]').getAttribute('aria-pressed') === 'true',
        target.name + ': selected dessert did not receive aria-pressed');
      assert((await page.locator('#dessertSelectedName').textContent()).trim() === 'Dâu tây',
        target.name + ': selected dessert name did not update');
      assert((await page.locator('#dessertSelectedIcon').textContent()).trim() === '🍓',
        target.name + ': selected dessert icon did not update');
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-table-set')),
        target.name + ': selecting dessert did not set the table');
      assert(!(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-partying'))),
        target.name + ': choosing a treat incorrectly starts the whole party');
      assert((await page.locator('#teaTableIcon').textContent()).trim() === '🍓',
        target.name + ': table plate does not show the selected strawberry');
      const idleChibiAnimation=await page.locator('.tea-friend-sakura').evaluate(el=>getComputedStyle(el).animationName);
      assert(idleChibiAnimation === 'friendIdlePolish',
        target.name + ': chibi idle animation is missing');
      await page.locator('#teaPartyButton').click();
      assert(await page.locator('#teaPartyStage').evaluate(el => el.classList.contains('is-partying')),
        target.name + ': opening the party did not start the party animation');
      assert(await page.locator('#teaPartyButton').getAttribute('aria-pressed') === 'true',
        target.name + ': party button state was not updated');
      assert(await page.locator('#toast').evaluate(el => !el.classList.contains('show')),
        target.name + ': tea party toast is covering the scene');
      const partyButtonColor=await page.locator('#teaPartyButton').evaluate(el=>getComputedStyle(el).color);
      assert(partyButtonColor !== 'rgb(240, 230, 240)',
        target.name + ': party button label has low contrast');
      await screenshot(page, target.name + '-explore-bakery-dark');

      await page.locator('#teaPartyStage .tea-friend-sakura').click({ force: true });
      assert(await page.locator('#teaPartyStage .tea-friend-sakura').evaluate(el => el.classList.contains('is-talking')),
        target.name + ': chibi tap did not show its speech bubble');

      // Cardcaptor Sakura: tab, flip interaction, and alternate message.
      await page.locator('#exploreTabSakura').click();
      assert(await page.locator('#funModal .fun-panel').evaluate(el => el.scrollTop === 0),
        target.name + ': explore modal did not reset scroll on tab change');
      assert(!(await page.locator('#exploreSakuraPanel').evaluate(el => el.hidden)),
        target.name + ': Sakura tab did not open');
      assert(await page.locator('#exploreBakeryPanel').evaluate(el => el.hidden),
        target.name + ': bakery panel remained visible behind Sakura');
      await waitForImages(page, '#magicCardButton img');
      await page.locator('#magicCardReveal').click();
      assert(await page.locator('#magicCardButton').evaluate(el => el.classList.contains('is-flipped')),
        target.name + ': Sakura card did not flip');
      const firstCardTitle=(await page.locator('#magicCardSeal').textContent()).trim();
      assert((await page.locator('#magicCardEmblem').textContent()).trim().length>0,
        target.name + ': Sakura card has no dynamic emblem');
      assert((await page.locator('#magicCardRarity').textContent()).trim().length>0,
        target.name + ': Sakura card has no rarity metadata');
      await page.locator('#magicCardReveal').click();
      assert(!(await page.locator('#magicCardButton').evaluate(el => el.classList.contains('is-flipped'))),
        target.name + ': Sakura card did not close before a new draw');
      await page.locator('#magicCardReveal').click();
      const secondCardTitle=(await page.locator('#magicCardSeal').textContent()).trim();
      assert(secondCardTitle!==firstCardTitle,
        target.name + ': Sakura card repeated immediately instead of drawing a new card');
      assert(await page.locator('#magicCardButton').getAttribute('aria-pressed') === 'true',
        target.name + ': Sakura card aria-pressed was not updated');
      assert((await page.locator('#magicCardSeal').textContent()).trim().length > 0,
        target.name + ': Sakura reveal title is empty');
      await screenshot(page, target.name + '-explore-sakura-dark');

      // Oshi no Ko / Ai Hoshino: full stage, live mode, and no overflow.
      await page.locator('#exploreTabIdol').click();
      assert(await page.locator('#funModal .fun-panel').evaluate(el => el.scrollTop === 0),
        target.name + ': explore modal did not reset scroll on Ai tab');
      assert(!(await page.locator('#exploreIdolPanel').evaluate(el => el.hidden)),
        target.name + ': Ai stage tab did not open');
      assert(await page.locator('#toast').evaluate(el => !el.classList.contains('show')),
        target.name + ': previous toast is covering the explore scene');
      await waitForImages(page, '#idolStage img');
      await page.locator('#idolStageButton').click();
      assert(await page.locator('#idolStage').evaluate(el => el.classList.contains('is-live')),
        target.name + ': live stage class did not activate');
      assert(await page.locator('#idolStageButton').getAttribute('aria-pressed') === 'true',
        target.name + ': live stage aria-pressed was not updated');
      assert(await page.locator('#toast').evaluate(el => !el.classList.contains('show')),
        target.name + ': Ai stage toast is covering the character');
      const stageTop=await page.locator('#idolStage').evaluate(el => el.getBoundingClientRect().top);
      if(target.mobile)assert(stageTop < target.height*0.8,
        target.name + ': Ai stage is pushed too far below the first view');
      const exploreMetrics = await page.locator('#funModal .fun-panel').evaluate(el => {
        const r = el.getBoundingClientRect();
        return { top:r.top,bottom:r.bottom,height:r.height,viewport:innerHeight,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth };
      });
      assert(exploreMetrics.top >= -1 && exploreMetrics.bottom <= target.height + 1,
        target.name + ': explore panel escapes viewport');
      assert(exploreMetrics.scrollWidth <= exploreMetrics.clientWidth + 1,
        target.name + ': horizontal overflow inside explore modal');
      for(let tap=0;tap<5;tap++)await page.locator('#idolCheerButton').click();
      assert((await page.locator('#idolCheerCount').textContent()).includes('5 / 5'),
        target.name + ': Ai encore meter did not count five taps');
      assert(await page.locator('#idolStage').evaluate(el => el.classList.contains('is-encore')),
        target.name + ': Ai encore reward did not unlock');
      assert(await page.locator('#idolLiveControls [role="progressbar"]').getAttribute('aria-valuenow') === '5',
        target.name + ': Ai encore progress bar did not reach five');
      await screenshot(page, target.name + '-explore-idol-live-dark');

      const currentWorld=await page.locator('[data-explore-tab].is-active').getAttribute('data-explore-tab');
      await page.locator('#randomExploreButton').click();
      await page.waitForTimeout(350);
      const randomWorld=await page.locator('[data-explore-tab].is-active').getAttribute('data-explore-tab');
      assert(randomWorld!==currentWorld,
        target.name + ': random discovery did not change the active world');
      const visiblePanel=page.locator('[data-experience-panel]:not([hidden])');
      assert(await visiblePanel.count()===1,
        target.name + ': random discovery did not leave exactly one world visible');
      if(randomWorld==='bakery'){
        assert(await page.locator('#teaPartyStage').evaluate(el=>el.classList.contains('is-table-set')),
          target.name + ': random bakery scene did not set the table');
      }else if(randomWorld==='sakura'){
        assert(await page.locator('#magicCardButton').evaluate(el=>el.classList.contains('is-flipped')),
          target.name + ': random Sakura scene did not reveal a card');
      }else{
        assert(await page.locator('#idolStage').evaluate(el=>el.classList.contains('is-live')),
          target.name + ': random Ai scene did not start the concert');
      }
      await page.locator('#funModal [data-close]').click();

      // Return to light mode and verify theme synchronization.
      await page.locator('#themeToggle').click();
      await page.waitForTimeout(200);
      const lightAgain = await page.evaluate(() => ({
        rootTheme: document.documentElement.classList.contains('dark-theme'),
        bodyTheme: document.body.classList.contains('dark-theme'),
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
        documentWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      }));
      assert(!lightAgain.rootTheme && !lightAgain.bodyTheme,
        target.name + ': switching back to light did not clear both theme classes');
      assert(lightAgain.themeColor === '#faf7f4',
        target.name + ': light browser theme-color did not restore');
      assert(lightAgain.documentWidth <= lightAgain.width + 1,
        target.name + ': horizontal overflow after returning to light mode');

      await screenshot(page, target.name + '-light-viewport');
      await page.screenshot({
        path: OUT + '/' + target.name + '-light-full.png',
        fullPage: true,
        animations: 'disabled',
      });

      assert(pageErrors.length === 0,
        target.name + ': browser JavaScript errors: ' + pageErrors.join(' | '));

      report.push({
        target: target.name, light, dark, darkRevealStats, albumMetrics, exploreMetrics, lightAgain, pageErrors,
        interactions: {
          albumEmptyState: true,
          photoEditorLink: true,
          bakeryDessertSelection: true,
          chibiSpeech: true,
          sakuraCardFlip: true,
          aiLiveStage: true,
        },
      });
      await context.close();
    }
  } finally {
    await browser.close();
  }

  await fs.writeFile(OUT + '/report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
