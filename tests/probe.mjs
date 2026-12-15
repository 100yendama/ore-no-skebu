// ペン入力1本を描いて、記録された点を表示する調査用スクリプト
import { chromium } from 'playwright-core';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
const cdp = await ctx.newCDPSession(page);
await page.goto('http://127.0.0.1:8765/');
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])');
await page.waitForTimeout(300);
await page.evaluate(() => {
  const c = document.querySelector('.stage-canvas');
  window.__log = [];
  for (const t of ['pointerdown', 'pointermove', 'pointerup']) c.addEventListener(t, (e) => {
    const co = e.getCoalescedEvents ? e.getCoalescedEvents().map((x) => [x.clientX, x.clientY]) : null;
    window.__log.push([t, e.pointerType, e.clientX, e.clientY, e.pressure, JSON.stringify(co)]);
  });
});
for (const type of ['pen', 'mouse']) {
  const send = (t, x, y) => cdp.send('Input.dispatchMouseEvent', { type: t, x, y, button: 'left', buttons: t === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: type, force: 0.6 });
  await send('mousePressed', 600, 400);
  for (let i = 1; i <= 5; i++) await send('mouseMoved', 600 + i * 30, 400 + i * 10);
  await send('mouseReleased', 750, 450);
}
await page.waitForTimeout(100);
console.log((await page.evaluate(() => window.__log)).map((r) => r.join('  ')).join('\n'));
const evs = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'stroke').map((e) => ({ brush: e.brush, n: e.pts.length / 4, first: Array.from(e.pts.slice(0, 8)) })));
console.log(JSON.stringify(evs, null, 1));
console.log(await page.evaluate(() => { const e = TL.app.editor.engine; return JSON.stringify([...e.layers.values()].map((L) => { const d = L.canvas.getContext("2d").getImageData(0, 0, L.canvas.width, L.canvas.height).data; let a = 0; for (let i = 3; i < d.length; i += 4) a += d[i]; return { name: L.name, alpha: a, items: L.items.map((o) => o.ev.type + ":" + o.active) }; })); }));
await page.screenshot({ path: "out/e2e/probe.png" });
await browser.close();
