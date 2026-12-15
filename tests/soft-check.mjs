// ふんわり：縁が透明でなめらか／重ねると濃くなる（線の中でも）／描画中と確定後が一致する
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const cdp = await ctx.newCDPSession(page);
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' });
const setRange = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
async function drag(pts, { holdAt = -1 } = {}) {
  await send('mousePressed', ...pts[0]);
  for (let i = 1; i < pts.length; i++) {
    await send('mouseMoved', ...pts[i]);
    await page.waitForTimeout(4);
    if (i === holdAt) return; // 離さずに止める
  }
  await send('mouseReleased', ...pts.at(-1));
  await page.waitForTimeout(80);
}
const line = (x0, y0, x1, y1, n = 40) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1)]);
// 画面上の縦1列の濃さ（白からの差 0–255）を読む
const column = (x, y0, y1) => page.evaluate(([x, y0, y1]) => {
  const v = TL.app.editor.view, c = document.createElement('canvas');
  c.width = v.engine.width; c.height = v.engine.height;
  v.engine.composite(c.getContext('2d'), { pending: v._pending() });
  const [dx, a] = v.toDoc(x, y0), [, b] = v.toDoc(x, y1);
  const d = c.getContext('2d').getImageData(Math.round(dx), Math.round(a), 1, Math.round(b - a)).data;
  const out = []; for (let i = 0; i < d.length; i += 4) out.push(255 - d[i + 1]); return out;
}, [x, y0, y1]);

const r = await page.evaluate(() => { const v = TL.app.editor.view, c = v.canvas.getBoundingClientRect(); const s = v.view.s; return [c.left + v.view.x, c.top + v.view.y, v.engine.width * s, v.engine.height * s]; });
console.log('     絵の範囲（画面）', r.map(Math.round).join(', '));
await page.keyboard.press('3');
await page.click('.swatch[data-color="#2f4fa8"]');
await setRange('#size', 75); await setRange('#opacity', 40);
check('ふんわりが選ばれる', await page.getAttribute('.texture-btn[data-texture="soft"]', 'aria-pressed') === 'true');

await drag(line(300, 290, 700, 290));
const one = column(500, 230, 350);
const c1 = await one;
const peak1 = Math.max(...c1);
// 縁：中心から外へ単調に薄くなり、外側は 0
let mono = true; const mid = c1.indexOf(peak1);
for (let i = mid; i < c1.length - 1; i++) if (c1[i + 1] > c1[i] + 1) mono = false;
for (let i = mid; i > 0; i--) if (c1[i - 1] > c1[i] + 1) mono = false;
const edgeJump = Math.max(...c1.slice(1).map((v, i) => Math.abs(v - c1[i])));
check('中心が濃く、外側へなめらかに薄くなる', mono && c1[0] === 0 && c1.at(-1) === 0, `中心 ${peak1}`);
check('縁にくっきりした段差がない', edgeJump <= 12, `隣の画素との差の最大 ${edgeJump}`);

await drag(line(300, 290, 700, 290));
const peak2 = Math.max(...await column(500, 230, 350));
check('同じところを別の線で重ねると濃くなる', peak2 > peak1 + 10, `${peak1} → ${peak2}`);

await drag([...line(300, 450, 700, 450), ...line(700, 450, 300, 450)]);
const zig = Math.max(...await column(500, 390, 510));
check('1本の線の中で往復しても濃くなる', zig > peak1 + 10, `片道 ${peak1} / 往復 ${zig}`);

// 描画中と確定後の一致（入り・抜きあり）
await setRange('#taper-in', 50); await setRange('#taper-out', 50);
const pts = line(300, 610, 900, 640, 60);
await drag(pts, { holdAt: pts.length - 1 });
await page.waitForTimeout(100);
const live = await column(600, 560, 690);
await send('mouseReleased', ...pts.at(-1)); await page.waitForTimeout(150);
const done = await column(600, 560, 690);
const diff = Math.max(...live.map((v, i) => Math.abs(v - done[i])));
check('描画中の表示と確定した線が一致', diff <= 2, `最大差 ${diff}`);

await page.reload(); // 開いていた作品がそのまま開く
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
const again = Math.max(...await column(500, 390, 510));
check('再読み込みしても同じ濃さ', again === zig, `${zig} → ${again}`);

const box = await page.locator('#stage').boundingBox();
await page.screenshot({ path: 'out/e2e/soft.png', clip: { x: box.x + 150, y: box.y, width: 900, height: 720 } });
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
