const { chromium } = require('playwright-core');
const fs = require('node:fs/promises');

const today = () => new Date().toISOString().slice(0, 10);
const shop = 'https://cool3ma.github.io/nutella-shop/';

async function capture(day, output) {
  if (day !== today() || !output) throw new Error('Expected today’s UTC date and a destination');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({
      viewport: { width: 1600, height: 940 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow'
    });
    page.on('pageerror', error => console.error(error.message.slice(0, 180)));
    const response = await page.goto(shop, { waitUntil: 'domcontentloaded' });
    if (!response.ok() || page.url() !== shop) throw new Error('Shop page unavailable');
    await page.waitForFunction(() => !state.shopInFlight && document.querySelector('#intro').hidden);
    const rotation = await page.evaluate(() => ({
      status: state.shopStatus, date: state.shop?.day, source: state.shop?.source,
      visibleDate: document.querySelector('#shopStamp').dateTime
    }));
    console.log('Shop rotation', rotation);
    if (rotation.status !== 'live' || rotation.date !== day || rotation.visibleDate !== day) {
      throw new Error('Still waiting for the new shop');
    }

    await page.waitForFunction(() => {
      const shown = el => el && el.getClientRects().length > 0;
      const ready = el => {
        const img = el.querySelector('img.visible');
        return img && img.complete && img.naturalWidth > 0 && !el.hasAttribute('aria-busy');
      };
      const tiles = [...document.querySelectorAll('#shelf .tile')];
      const portraits = [...document.querySelectorAll('#feature .cover-art')].filter(shown);
      return shown(document.querySelector('#shopStamp')) && shown(document.querySelector('#floor'))
        && document.querySelector('#collection').textContent.trim()
        && tiles.length && tiles.every(tile => shown(tile) && ready(tile.querySelector('.print'))
          && tile.querySelector('.legend strong')?.textContent.trim()
          && tile.querySelector('.legend .price')?.textContent.trim())
        && portraits.every(ready) && ready(document.querySelector('#stand'))
        && !document.querySelector('#floor .afterimage');
    });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const selector of ['#collection', '#shelf .legend strong', '#shelf .price span']) {
        const el = document.querySelector(selector);
        if (!el) throw new Error('Missing shop text: ' + selector);
        const style = getComputedStyle(el);
        const font = style.fontFamily.split(',')[0].replace(/["']/g, '');
        const loaded = await document.fonts.load(style.fontWeight + ' ' + style.fontSize + ' "' + font + '"', el.textContent);
        if (!loaded.length) throw new Error('Missing font: ' + font);
      }
    });
    const image = await page.screenshot({ type: 'jpeg', quality: 93, animations: 'disabled' });
    if (today() !== day || image.length < 40000) throw new Error('Invalid capture');
    await fs.writeFile(output, image);
    console.log(`Captured 1600×940 (${image.length} bytes)`);
  } finally {
    await browser.close();
  }
}

capture(process.argv[2], process.argv[3]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
