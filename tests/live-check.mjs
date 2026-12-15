// 描画中（ペンを離す前）のプレビューに線が出ているかを、ブラシごとに確かめる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
const cdp = await ctx.newCDPSession(page);
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])');
await page.waitForTimeout(300);
const keys = { 'なめらか': '1', 'ざらざら': '2' };
let y = 250, fail = 0;
for (const [brush, key] of Object.entries(keys)) {
  await page.keyboard.press(key);
  const send = (t, x, yy) => cdp.send('Input.dispatchMouseEvent', { type: t, x, y: yy, button: 'left', buttons: t === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.7 });
  await send('mousePressed', 400, y);
  for (let i = 1; i <= 30; i++) { await send('mouseMoved', 400 + i * 15, y + Math.sin(i / 4) * 20); await page.waitForTimeout(8); }
  await page.waitForTimeout(80);
  const a = await page.evaluate(() => {
    const p = document.querySelector('.stage-canvas'); // 表示キャンバス自体ではなくプレビューを測る
    const v = TL.app.editor.view; const c = v.preview;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let n = 0, minx = 1e9, maxx = -1;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) { n++; const x = ((i - 3) / 4) % c.width; if (x < minx) minx = x; if (x > maxx) maxx = x; }
    return { n, span: maxx - minx };
  });
  await page.screenshot({ path: `out/e2e/live-${brush}.png` });
  await send('mouseReleased', 850, y);
  console.log(brush.padEnd(9), 'preview px', a.n, 'x-span', a.span);
  if (a.span < 300) fail++;
  y += 120;
}
await browser.close();
process.exit(fail ? 1 : 0);
