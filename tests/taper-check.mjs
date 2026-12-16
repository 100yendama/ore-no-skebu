// 入り・抜きの確認：描いている途中の表示と、ペンを離した後の確定した線が一致するか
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

await page.keyboard.press('1'); // なめらか（紙目なし）
await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('#size', (el) => { el.value = 60; el.dispatchEvent(new Event('input', { bubbles: true })); });
await setSlider('#taper-in', 60); await setSlider('#taper-out', 60);
await page.screenshot({ path: 'out/e2e/taper-rail.png', clip: { x: 0, y: 48, width: 140, height: 420 } });
console.log('labels', await page.$eval('#taper-in-value', (e) => e.textContent), await page.$eval('#taper-out-value', (e) => e.textContent));

const send = (t, x, y, type = 'mouse') => cdp.send('Input.dispatchMouseEvent', { type: t, x, y, button: 'left', buttons: t === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: type });
const Y = 450;
await send('mousePressed', 300, Y);
for (let x = 310; x <= 1000; x += 10) { await send('mouseMoved', x, Y); }
// 手ぶれ補正の遅れを収束させる
for (let i = 0; i < 25; i++) await send('mouseMoved', 1000, Y);
await page.waitForTimeout(150);
const measure = (src) => page.evaluate(([src, Y]) => {
  const ed = TL.app.editor, v = ed.view;
  const c = src === 'preview' ? v.preview : ed.engine.layers.get(ed.active).canvas;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  const col = (sx) => { const [x] = v.toDoc(sx, Y); const xi = Math.round(x); let n = 0; for (let y = 0; y < c.height; y++) if (d[(y * c.width + xi) * 4 + 3] > 64) n++; return n; };
  const alpha = []; for (let i = 3; i < d.length; i += 4) alpha.push(d[i]);
  return { start: col(304), early: col(330), mid: col(650), late: col(975), tip: col(996), alpha };
}, [src, Y]);
const live = await measure('preview');
await send('mouseReleased', 1000, Y);
await page.waitForTimeout(150);
const fin = await measure('layer');
const show = (o) => `始点 ${o.start} / 入り途中 ${o.early} / 中央 ${o.mid} / 抜き途中 ${o.late} / 終点 ${o.tip}`;
console.log('描画中 ', show(live));
console.log('確定後 ', show(fin));
check('入り：始点が中央より細い', live.start < live.mid * 0.5 && live.early < live.mid);
check('抜き：描画中のペン先がすでに細い', live.tip < live.mid * 0.5 && live.late < live.mid);
// ライブ描画は区間ごとに塗るので縁のアンチエイリアスがわずかに重なる（入り・抜きなしでも同程度）。線の画素の 3% 未満なら一致とみなす
let diff = 0, painted = 0;
for (let i = 0; i < live.alpha.length; i++) { if (fin.alpha[i] > 0) painted++; if (Math.abs(live.alpha[i] - fin.alpha[i]) > 8) diff++; }
check('描画中の表示と確定した線が一致', diff < painted * 0.03, `（差のある画素 ${diff} / 線の画素 ${painted}）`);
const ev = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'stroke').at(-1).taper);
check('線に入り・抜きの長さが記録される', Array.isArray(ev) && ev[0] > 0 && ev[1] > 0, JSON.stringify(ev));

// 拡大して描いても、太さと入り・抜きの比率（＝仕上がりの線の形）が変わらない
const s0 = await page.evaluate(() => TL.app.editor.view.view.s);
await page.evaluate(() => TL.app.editor.view.zoomAt(2.5));
await page.waitForTimeout(100);
await send('mousePressed', 300, 250);
for (let x = 310; x <= 900; x += 10) await send('mouseMoved', x, 250);
await send('mouseReleased', 900, 250);
await page.waitForTimeout(150);
const [ev0, evZ] = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'stroke').slice(-2).map((e) => ({ size: e.size, taper: e.taper })));
const s1 = await page.evaluate(() => TL.app.editor.view.view.s);
check('拡大して描いても入り・抜きの長さと太さが同じ（線の形が同じ）', JSON.stringify(ev0) === JSON.stringify(evZ), `倍率 ${s0.toFixed(2)}→${s1.toFixed(2)}　${JSON.stringify(ev0)} / ${JSON.stringify(evZ)}`);
await page.keyboard.press('Meta+z');
await page.evaluate(() => TL.app.editor.view.zoomAt(1 / 2.5));
await page.waitForTimeout(100);

// 抜きなし・入りのみ、消しゴムでは無効
await page.keyboard.press('e');
check('消しゴムでは入り・抜きを操作できない', await page.$eval('#taper-in', (e) => e.disabled));
await page.screenshot({ path: 'out/e2e/taper-rail-eraser.png', clip: { x: 0, y: 48, width: 140, height: 420 } });
await page.keyboard.press('2');
await setSlider('#taper-out', 0);
await page.screenshot({ path: 'out/e2e/taper-rail-rough.png', clip: { x: 0, y: 48, width: 140, height: 420 } });

// 再読み込み後も同じ線
await page.reload(); // 開いていた作品がそのまま開く
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
const re = await measure('layer');
let diff2 = 0; for (let i = 0; i < re.alpha.length; i++) if (Math.abs(re.alpha[i] - fin.alpha[i]) > 8) diff2++;
check('再読み込み後も同じ形', diff2 < 50, `（差のある画素 ${diff2}）`);
check('入り・抜きの設定が保存される', (await page.$eval('#taper-in', (e) => e.value)) === '60');
await page.screenshot({ path: 'out/e2e/taper-canvas.png' });
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
