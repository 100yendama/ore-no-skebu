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

// 選択ツール：Shift を押しながら動かすと、描かずに囲んで選べる。選んだ線も Shift で動かせる
await page.keyboard.press('s');
const sel = () => page.evaluate(() => TL.app.editor.view.sel.ids.slice());
// 1本目（y=400 あたりの波線）を囲む（2本目は取り消してある）
await hover(370, 330);
await page.keyboard.down('Shift');
for (const [x, y] of [[370, 330], [890, 330], [890, 470], [370, 470], [370, 335]]) for (let i = 1; i <= 8; i++) await hover(x, y, SHIFT);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
const picked = await sel();
check('選択ツールでは Shift で描かれず、囲んだ線が選ばれる', (await strokes()).length === 2 && picked.length === 1 && picked[0] === s[0].id, JSON.stringify(picked));
const nT = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'transform').length);
// 枠の中（線の上）で Shift を押して右へ動かすと、線が動く
await hover(625, 400);
await page.keyboard.down('Shift');
for (let i = 1; i <= 10; i++) await hover(625 + i * 8, 400 + i * 3, SHIFT);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
const tr = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'transform').at(-1));
const [d0, d1] = await page.evaluate(() => [TL.app.editor.view.toDoc(625, 400), TL.app.editor.view.toDoc(705, 430)]);
check('選んだ線を Shift を押しながら動かせる', await nT() === 1 && tr && Math.abs(tr.m[4] - (d1[0] - d0[0])) < 3 && Math.abs(tr.m[5] - (d1[1] - d0[1])) < 3, tr ? `${tr.m[4].toFixed(1)},${tr.m[5].toFixed(1)}` : '');
check('動かしたあとも選んだまま', (await sel()).length === 1);
// ⇧⌘Z（Shift を先に押す）では、選んだ線は外れず、何も動かない
await page.keyboard.down('Shift'); await page.keyboard.press('Meta+z'); await page.keyboard.up('Shift');
check('⇧⌘Z で選んだ線が外れない', (await sel()).length === 1 && await nT() === 1);
// Shift を押してすぐ離しただけでは、選択は変わらない（線のないところで）
await hover(1000, 250);
await page.keyboard.down('Shift'); await page.keyboard.up('Shift');
check('Shift を押してすぐ離しても、選択は変わらない', (await sel()).length === 1);
await page.keyboard.press('Escape');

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
