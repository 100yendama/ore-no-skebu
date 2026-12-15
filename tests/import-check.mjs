// 変換したプロジェクトを読み込み、エディタとタイムラプスの見た目を撮る
import { chromium } from 'playwright-core';
const file = process.argv[2];
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 })).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto('http://127.0.0.1:8765/');
await page.waitForSelector('#gallery:not([hidden])');
const t0 = Date.now();
await page.setInputFiles('#file-import', file);
await page.waitForSelector('#editor:not([hidden])');
await page.waitForTimeout(500);
console.log('import+open ms', Date.now() - t0);
await page.screenshot({ path: 'out/e2e/10-import-editor.png' });
await page.click('#btn-timelapse');
const rib = await page.locator('#ribbon-full').boundingBox();
for (const [f, name] of [[0.3, '11-import-tl-30'], [0.62, '12-import-tl-62']]) {
  await page.mouse.click(rib.x + rib.width * f, rib.y + rib.height / 2);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `out/e2e/${name}.png` });
}
console.log(errors.length ? errors.join('\n') : 'no errors');
await browser.close();
