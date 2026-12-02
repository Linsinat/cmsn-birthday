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
      await new Promise(resolve => setTimeout(resolve, 110));
    }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(750);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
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
      await page.waitForTimeout(900);

      const light = await page.evaluate(() => ({
        width: innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        theme: document.documentElement.classList.contains('dark-theme'),
        rootBackground: getComputedStyle(document.documentElement).backgroundColor,
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
      }));
      assert(light.documentWidth <= light.width + 1, target.name + ': horizontal overflow in light mode');

      // Set the saved preference and reload to test the no-white-flash initialization path.
      await page.evaluate(() => localStorage.setItem('a-little-day-theme', 'dark'));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(1000);

      const dark = await page.evaluate(() => {
        const bg = document.querySelector('.page-bg');
        return {
          width: innerWidth,
          documentWidth: document.documentElement.scrollWidth,
          rootTheme: document.documentElement.classList.contains('dark-theme'),
          bodyTheme: document.body.classList.contains('dark-theme'),
          rootBackground: getComputedStyle(document.documentElement).backgroundColor,
          bodyBackground: getComputedStyle(document.body).backgroundColor,
          pageBackgroundDisplay: bg ? getComputedStyle(bg).display : 'missing',
          themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
          cakeAnimation: document.querySelector('.cake-art')
            ? getComputedStyle(document.querySelector('.cake-art')).animationName : 'missing',
          countWrapBackground: document.querySelector('.birthday-count-wrap')
            ? getComputedStyle(document.querySelector('.birthday-count-wrap')).backgroundColor : 'missing',
          countUnitBackground: document.querySelector('.count-unit')
            ? getComputedStyle(document.querySelector('.count-unit')).backgroundColor : 'missing',
          mobilePlayerDisplay: document.querySelector('.mini-player')
            ? getComputedStyle(document.querySelector('.mini-player')).display : 'missing',
          mascotBubbleOpacity: document.querySelector('.chibi-bubble')
            ? getComputedStyle(document.querySelector('.chibi-bubble')).opacity : 'missing',
        };
      });

      assert(dark.rootTheme, target.name + ': html root did not receive dark theme');
      assert(dark.bodyTheme, target.name + ': body did not receive dark theme');
      assert(dark.themeColor === '#211c25', target.name + ': Android browser theme-color is not dark');
      assert(dark.pageBackgroundDisplay === 'none', target.name + ': dark root background fallback is not active');
      assert(dark.documentWidth <= dark.width + 1, target.name + ': horizontal overflow in dark mode');
      assert(dark.cakeAnimation !== 'none' && dark.cakeAnimation !== 'missing',
        target.name + ': cake idle animation missing');

      if (target.mobile) {
        assert(dark.mobilePlayerDisplay === 'none',
          target.name + ': floating music player still covers the mobile hero');
        assert(dark.mascotBubbleOpacity === '0',
          target.name + ': mascot bubble is visible before interaction');
      }
      const wrapColor = dark.countWrapBackground.match(/rgba?\(([^)]+)\)/i);
      assert(wrapColor, target.name + ': countdown background could not be read');
      const wrapParts = wrapColor[1].split(',').map(v => parseFloat(v.trim()));
      const wrapAlpha = wrapParts.length > 3 ? wrapParts[3] : 1;
      const wrapLuma = [0,1,2].reduce((sum,i) =>
        sum + (wrapParts[i] * wrapAlpha + [33,28,37][i] * (1-wrapAlpha)), 0) / 3;
      assert(wrapLuma < 95,
        target.name + ': dark countdown panel is still too bright (' + dark.countWrapBackground + ')');

      await revealScrollableSections(page);
      const darkRevealStats = await page.evaluate(() => ({
        visible: [...document.querySelectorAll('.reveal-on-scroll')]
          .filter(element => element.getClientRects().length).length,
        revealed: [...document.querySelectorAll('.reveal-on-scroll')]
          .filter(element => element.getClientRects().length && element.classList.contains('is-visible')).length,
        pageHeight: document.documentElement.scrollHeight,
      }));
      await page.screenshot({
        path: OUT + '/' + target.name + '-dark-viewport.png',
        animations: 'disabled',
      });
      await page.screenshot({
        path: OUT + '/' + target.name + '-dark.png',
        fullPage: true,
        animations: 'disabled',
      });

      await page.locator('#themeToggle').click();
      await page.waitForTimeout(250);
      const lightAgain = await page.evaluate(() => ({
        rootTheme: document.documentElement.classList.contains('dark-theme'),
        bodyTheme: document.body.classList.contains('dark-theme'),
        themeColor: document.querySelector('meta[name="theme-color"]')?.content || null,
        documentWidth: document.documentElement.scrollWidth,
        width: innerWidth,
      }));
      assert(!lightAgain.rootTheme && !lightAgain.bodyTheme,
        target.name + ': switching back to light did not clear both theme classes');
      assert(lightAgain.themeColor === '#faf7f4', target.name + ': light browser theme-color did not restore');
      assert(lightAgain.documentWidth <= lightAgain.width + 1,
        target.name + ': horizontal overflow after returning to light mode');

      await revealScrollableSections(page);
      await page.screenshot({
        path: OUT + '/' + target.name + '-light-viewport.png',
        animations: 'disabled',
      });
      await page.screenshot({
        path: OUT + '/' + target.name + '-light.png',
        fullPage: true,
        animations: 'disabled',
      });

      assert(pageErrors.length === 0,
        target.name + ': browser JavaScript errors: ' + pageErrors.join(' | '));

      report.push({ target: target.name, light, dark, lightAgain, darkRevealStats, pageErrors });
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
