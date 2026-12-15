// Shift を押しながらカーソルを動かすだけで描けるかを確かめる（タッチパッド向け）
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

// ボタンを押さずに動かす（ホバー）。Shift の押下はキーボードで送る
const hover = (x, y, mods = 0) => cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none', buttons: 0, pointerType: 'mouse', modifiers: mods });
const strokes = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'stroke'));
const SHIFT = 8;

await page.keyboard.press('1');
await hover(400, 300);
check('Shift なしのホバーでは描かれない', (await strokes()).length === 0);
for (let i = 1; i <= 20; i++) await hover(400 + i * 15, 300);
check('Shift なしで動かしても描かれない', (await strokes()).length === 0);

await hover(400, 400); // 始点にカーソルを置いてから Shift を押す
await page.keyboard.down('Shift');
for (let i = 0; i <= 30; i++) await hover(400 + i * 15, 400 + Math.sin(i / 5) * 40, SHIFT);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
let s = await strokes();
const xs = s[0] ? Array.from(s[0].pts).filter((_, i) => i % 4 === 0) : [];
check('Shift を押しながら動かすと1本描かれる', s.length === 1, `本数 ${s.length}`);
const [ax, bx] = await page.evaluate(() => [TL.app.editor.view.toDoc(400, 400)[0], TL.app.editor.view.toDoc(850, 400)[0]]);
check('線がカーソルの通り道に沿っている', xs.length > 10 && Math.abs(Math.min(...xs) - ax) < 3 && Math.abs(Math.max(...xs) - bx) < 3,
  `始点 ${Math.round(Math.min(...xs))}（期待 ${Math.round(ax)}） 終点 ${Math.round(Math.max(...xs))}（期待 ${Math.round(bx)}） 点 ${xs.length}`);

for (let i = 1; i <= 10; i++) await hover(850 + i * 10, 500);
check('Shift を離したあとは描かれない', (await strokes()).length === 1);

await page.keyboard.down('Shift'); await page.keyboard.up('Shift');
await page.waitForTimeout(100);
check('Shift を押してすぐ離しただけでは点が残らない', (await strokes()).length === 1);

await page.keyboard.down('Shift');
for (let i = 0; i <= 10; i++) await hover(400 + i * 15, 600, SHIFT);
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 550, y: 600, button: 'left', buttons: 1, clickCount: 1, pointerType: 'mouse', modifiers: SHIFT });
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 550, y: 600, button: 'left', buttons: 0, clickCount: 1, pointerType: 'mouse', modifiers: SHIFT });
for (let i = 11; i <= 20; i++) await hover(400 + i * 15, 600, SHIFT);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
s = await strokes();
check('途中でクリックしても1本のまま続く', s.length === 2 && s[1].pts.length / 4 > 15, `本数 ${s.length} 点 ${s[1] ? s[1].pts.length / 4 : 0}`);

await page.keyboard.press('Meta+z');
check('取り消せる', (await page.evaluate(() => TL.app.editor.engine.events.at(-1).type)) === 'undo');

await page.keyboard.press('s'); // 選択ツールでは Shift は縦横比の解除なので描かない
await page.keyboard.down('Shift');
for (let i = 0; i <= 10; i++) await hover(400 + i * 15, 700, SHIFT);
await page.keyboard.up('Shift');
check('選択ツールでは Shift で描かれない', (await strokes()).length === 2);

await page.keyboard.press('e');
await page.keyboard.down('Shift');
for (let i = 0; i <= 20; i++) await hover(400 + i * 20, 400, SHIFT);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
s = await strokes();
check('消しゴムも Shift で使える', s.length === 3 && s[2].brush === 'eraser');

await page.focus('#doc-title');
await page.keyboard.press('1');
await page.keyboard.down('Shift');
await page.mouse.move(500, 500);
await page.keyboard.up('Shift');
check('文字入力中の Shift では描かれない', (await strokes()).length === 3);

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
