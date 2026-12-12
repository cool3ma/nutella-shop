const { chromium } = require('playwright-core');
const fs = require('node:fs/promises');

const today = () => new Date().toISOString().slice(0, 10);
const shop = 'https://cool3ma.github.io/nutella-shop/';

async function capture(day, output) {
  if (day !== today() || !output) throw new Error('Expected today’s UTC date and a destination');
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({
      viewport: { width: 1380, height: 1080 }, locale: 'ru-RU', timezoneId: 'Europe/Moscow'
    });
    page.on('pageerror', error => console.error(error.message.slice(0, 180)));
    const response = await page.goto(shop, { waitUntil: 'domcontentloaded' });
    if (!response.ok() || page.url() !== shop) throw new Error('Shop page unavailable');
    await page.waitForFunction(() => !state.shopInFlight && document.querySelector('#intro').hidden);
    const rotation = await page.evaluate(() => ({
      status: state.shopStatus, date: state.shop?.day, source: state.shop?.source,
      visibleDate: document.querySelector('#shop-date').dateTime
    }));
    console.log('Shop rotation', rotation);
    if (rotation.status !== 'live' || rotation.date !== day || rotation.visibleDate !== day) {
      throw new Error('Still waiting for the new shop');
    }

    await page.evaluate(() => document.fonts.ready);
    // fonts.ready also resolves when Chrome silently substitutes another serif.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', {
      nodeId: root.nodeId, selector: '#shop-title span'
    });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    await cdp.detach();
    console.log('Banner font', fonts.map(font => font.postScriptName));
    if (!fonts.some(font => font.postScriptName === 'Georgia-BoldItalic' && font.glyphCount > 0)) {
      throw new Error('Missing Georgia Bold Italic in shop banner');
    }
    // Measure the first row each day. Large bundles span several grid columns.
    const height = await page.evaluate(() => {
      // Keep the carousel still between checking its assets and taking the shot.
      nextHeroFrame = Infinity;
      const cards = [...document.querySelectorAll('#results .card')];
      if (!cards.length) throw new Error('Empty shop');
      const first = cards[0].getBoundingClientRect();
      const row = cards.filter(el => Math.abs(el.getBoundingClientRect().top - first.top) < 3);
      return Math.ceil(Math.max(...row.map(el => el.getBoundingClientRect().bottom))) + 7;
    });
    if (height < 600 || height > 1080) throw new Error('Unexpected shop layout');
    await page.waitForFunction(height => {
      const visible = el => el.getBoundingClientRect().top < height - 7;
      const ready = img => img && !img.hidden && img.complete && img.naturalWidth > 0;
      const art = [...document.querySelectorAll('#shop-hero .is-current .hero-figure')];
      const row = [...document.querySelectorAll('#results .card')].filter(visible);
      return art.length && art.every(ready) && row.length && row.every(card =>
        ready(card.querySelector('.art img')) && card.querySelector('.item-name')?.textContent.trim()
        && card.querySelector('.card-price')?.textContent.trim()
      ) && !document.querySelector('#shop-hero').getAnimations({ subtree: true })
        .some(a => a.animationName?.startsWith('hero-') && a.playState === 'running');
    }, height);
    const image = await page.screenshot({
      type: 'jpeg', quality: 91, animations: 'disabled',
      clip: { x: 0, y: 0, width: 1380, height }
    });
    if (today() !== day || image.length < 40000) throw new Error('Invalid capture');
    await fs.writeFile(output, image);
    console.log(`Captured 1380×${height} (${image.length} bytes)`);
  } finally {
    await browser.close();
  }
}

capture(process.argv[2], process.argv[3]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
