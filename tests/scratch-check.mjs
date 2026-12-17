// 試し書きの確認：見本の線を押すと開き、いまの設定で描けて、作品には何も残らないか
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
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
const setSlider = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const docEvents = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);
const nStrokes = () => page.evaluate(() => TL.app.editor.scratch.strokes.length);
const isOpen = () => page.evaluate(() => TL.app.editor.scratch.isOpen);
const inked = () => page.evaluate(() => {
  const c = TL.app.editor.scratch.ink, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 64) n++; return n;
});
const send = (type, x, y, buttons = 1) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: (buttons || type === 'mouseReleased') ? 'left' : 'none', buttons, clickCount: 1, pointerType: 'mouse' });

await page.keyboard.press('1');
await setSlider('#opacity', 100); await setSlider('#size', 60); await setSlider('#taper-in', 50); await setSlider('#taper-out', 50);
const ev0 = await docEvents();

// 選択の道具のときに開いても、ペンに持ち替わる
await page.keyboard.press('s');
await page.click('#btn-scratch');
check('見本の線を押すと試し書きが開く', await isOpen() && await page.$eval('#btn-scratch', (b) => b.getAttribute('aria-expanded')) === 'true');
check('選択の道具のときに開くとペンに持ち替わる', await page.evaluate(() => TL.app.editor.tool.id) === 'pen');
await page.screenshot({ path: 'out/e2e/scratch-open.png', clip: { x: 0, y: 40, width: 560, height: 420 } });

const box = await page.$eval('#scratch-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const rail = await page.$eval('.rail', (r) => r.getBoundingClientRect().right);
check('道具欄の横に開く', box.x > rail && box.x < rail + 40, JSON.stringify(box));

// 描く
const y1 = box.y + box.h * 0.35;
await send('mousePressed', box.x + 30, y1);
for (let x = box.x + 40; x <= box.x + box.w - 30; x += 8) await send('mouseMoved', x, y1);
for (let i = 0; i < 15; i++) await send('mouseMoved', box.x + box.w - 30, y1);
await send('mouseReleased', box.x + box.w - 30, y1, 0);
await page.waitForTimeout(100);
check('試し書きに線が描ける', await nStrokes() === 1 && await inked() > 500, `（塗られた画素 ${await inked()}）`);
check('作品には何も残らない', await docEvents() === ev0);
const st = await page.evaluate(() => {
  const ed = TL.app.editor, s = ed.scratch.strokes[0], k = ed.view.view.s * devicePixelRatio;
  return { size: s.size, want: ed.tool.size * k, taper: s.taper, wantT: ed.tool.taper.map((v) => v * k), brush: s.brush };
});
check('線の大きさはいまの表示倍率でキャンバスに描いたときと同じ', Math.abs(st.size - st.want) < 1e-6 && Math.abs(st.taper[0] - st.wantT[0]) < 1e-6 && st.brush === 'pen', JSON.stringify(st));

// 開いたまま太さを変えられる（道具欄を押しても閉じない）
await page.click('#size');
check('道具欄を押しても閉じない', await isOpen());

// ⌘Z は試し書きの取り消し
await page.keyboard.press('Meta+z');
check('⌘Z で試し書きの線を取り消す', await nStrokes() === 0 && await inked() === 0);
check('作品の取り消しにはならない', await docEvents() === ev0);
await page.keyboard.press('Meta+Shift+z');
check('⇧⌘Z でやり直す', await nStrokes() === 1);

// Shift を押しながら動かすだけで描ける
const y2 = box.y + box.h * 0.7;
await send('mouseMoved', box.x + 30, y2, 0);
await page.keyboard.down('Shift');
for (let x = box.x + 40; x <= box.x + box.w - 30; x += 8) await send('mouseMoved', x, y2, 0);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
check('Shift を押しながら動かすと描ける', await nStrokes() === 2);
check('Shift で描いても作品には残らない', await docEvents() === ev0);

// 消しゴム
const before = await inked();
await page.keyboard.press('e');
await send('mousePressed', box.x + box.w / 2, box.y + 10);
for (let y = box.y + 20; y <= box.y + box.h - 10; y += 6) await send('mouseMoved', box.x + box.w / 2, y);
await send('mouseReleased', box.x + box.w / 2, box.y + box.h - 10, 0);
await page.waitForTimeout(100);
check('消しゴムで消せる', await inked() < before, `（${before} → ${await inked()}）`);
await page.keyboard.press('1');

await page.screenshot({ path: 'out/e2e/scratch-drawn.png', clip: { x: 0, y: 40, width: 560, height: 420 } });

// 全部消す（取り消せる）
await page.click('#scratch-clear');
check('全部消す', await nStrokes() === 0 && await inked() === 0);
await page.keyboard.press('Meta+z');
check('全部消すも ⌘Z で戻せる', await nStrokes() === 3);

// Esc で閉じる。開き直すと前の試し書きが残っている
await page.keyboard.press('Escape');
check('Esc で閉じる', !(await isOpen()) && await page.$eval('#btn-scratch', (b) => b.getAttribute('aria-expanded')) === 'false');
await page.click('#btn-scratch');
check('開き直すと前の試し書きが残っている', await isOpen() && await nStrokes() === 3);

// キャンバスを押すと閉じるだけで、点は描かない
await page.mouse.click(1000, 600);
await page.waitForTimeout(100);
check('キャンバスを押すと閉じる', !(await isOpen()));
check('閉じるために押したところに点を描かない', await docEvents() === ev0);
await page.mouse.click(1000, 600);
await page.waitForTimeout(100);
check('閉じたあとはキャンバスにふつうに描ける', await docEvents() === ev0 + 1);

// 閉じるボタン
await page.click('#btn-scratch');
await page.click('#scratch-close');
check('閉じるボタンで閉じる', !(await isOpen()));

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `${fail} 件失敗` : 'すべて ok');
process.exit(fail ? 1 : 0);
