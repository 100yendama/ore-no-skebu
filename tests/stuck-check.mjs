// 指を離したことが届かなかったときの確認（タッチパッドで描いたまま画面の外へ出て戻ったときなど）：
//   ボタンを押していないカーソルの動きが来たら、線はそこで終わり、その後の動きでは伸びない・
//   離したことが届かないまま次に押しても、前の線は確定し、描きかけの画が次の線に混ざらない・
//   選択の移動・図形・塗りつぶし・表示の移動も、押したままにならない
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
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
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// buttons: 1 = 押している、0 = 押していない（離したことは送らない）
const send = (type, x, y, buttons) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' && !buttons ? 'none' : 'left', buttons, clickCount: 1, pointerType: 'mouse' });
const strokes = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'stroke').map((e) => { const p = e.pts, n = p.length / 4; return { n, maxX: Math.max(...[...p].filter((_, i) => i % 4 === 0)), maxY: Math.max(...[...p].filter((_, i) => i % 4 === 1)) }; }));
const doc = (x, y) => page.evaluate(([x, y]) => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(); return [(x - r.left - v.view.x) / v.view.s, (y - r.top - v.view.y) / v.view.s]; }, [x, y]);
// 描きかけの画（preview）に色の残った画素の数
const leftover = () => page.evaluate(() => { const v = TL.app.editor.view; let n = 0; for (const c of [v.preview, v.live, v.tail]) { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; } return n; });

// 1. 押して描いている途中で、押していない動きが来た（離したことが届かなかった）
await send('mousePressed', 400, 300, 1);
for (let i = 1; i <= 10; i++) await send('mouseMoved', 400 + i * 20, 300, 1);
await send('mouseMoved', 1300, 700, 0); // 画面の外を回って戻ってきた
for (let i = 1; i <= 10; i++) await send('mouseMoved', 1300 - i * 30, 700 - i * 10, 0);
await frame();
let s = await strokes();
const [endX] = await doc(600, 300), [, farY] = await doc(1000, 600);
check('押していない動きが来たら、線はそこで終わって記録される', s.length === 1 && !(await page.evaluate(() => TL.app.editor.view.stroke)), JSON.stringify(s));
check('終わったあとの動きでは線が伸びない', s[0] && s[0].maxX <= endX + 1 && s[0].maxY < farY, JSON.stringify(s[0]));
check('描きかけの画は片付いている', (await leftover()) === 0);

// 2. 離したことも、押していない動きも届かないまま、次に押した
await send('mousePressed', 400, 450, 1);
for (let i = 1; i <= 10; i++) await send('mouseMoved', 400 + i * 20, 450, 1);
await send('mousePressed', 400, 600, 1); // 離したことが届かないまま、また押した
for (let i = 1; i <= 10; i++) await send('mouseMoved', 400 + i * 20, 600, 1);
const mid = await page.evaluate(() => { const v = TL.app.editor.view, d = v.preview.getContext('2d').getImageData(0, 0, v.preview.width, v.preview.height).data, W = v.preview.width, r = v.canvas.getBoundingClientRect(), y = Math.round((450 - r.top - v.view.y) / v.view.s); let n = 0; for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3]) n++; return n; });
await send('mouseReleased', 600, 600, 0);
await frame();
s = await strokes();
check('離したことが届かないまま押しても、前の線は確定する', s.length === 3, `${s.length}本`);
check('前の線は、次の線を描いている途中の画に混ざらない', mid === 0, `${mid} 画素`);
check('描き終えたら描きかけの画は片付いている', (await leftover()) === 0);

// 3. 選択の移動・図形・表示の移動も、押したままにならない
await page.keyboard.press('s');
await page.evaluate(() => TL.app.editor.view.sel._setIds([TL.app.editor.engine.events.filter((e) => e.type === 'stroke')[0].id]));
await frame(); await page.waitForTimeout(100);
const [bx, by] = await page.evaluate(() => { const b = TL.app.editor.view.sel.screenBox(), r = TL.app.editor.view.canvas.getBoundingClientRect(); return [r.left + (b[0] + b[2]) / 2, r.top + (b[1] + b[3]) / 2]; });
await send('mousePressed', bx, by, 1);
for (let i = 1; i <= 6; i++) await send('mouseMoved', bx + i * 10, by + i * 5, 1);
await send('mouseMoved', bx + 300, by + 200, 0);
await frame();
const sel = await page.evaluate(() => ({ busy: TL.app.editor.view.sel.busy, last: TL.app.editor.engine.events.filter((e) => e.type !== 'screen').at(-1) }));
check('選んだ線の移動も、押していない動きが来たらそこで決まる', !sel.busy && sel.last.type === 'transform' && Math.abs(sel.last.m[4] * 1) < 200, JSON.stringify(sel.last.m));
await page.keyboard.press('Escape');
await page.keyboard.press('l');
await send('mousePressed', 300, 650, 1);
for (let i = 1; i <= 6; i++) await send('mouseMoved', 300 + i * 30, 650, 1);
await send('mouseMoved', 900, 750, 0);
await frame();
const ln = await page.evaluate(() => ({ shape: !!TL.app.editor.view.shape, ev: TL.app.editor.engine.events.filter((e) => e.type === 'stroke').at(-1) }));
const [lx] = await doc(480, 650);
check('押したまま動かしていた直線も、そこで決まる', !ln.shape && ln.ev.shape === 'line' && Math.abs(ln.ev.pts[ln.ev.pts.length - 4] - lx) < 2, `${ln.ev.pts[ln.ev.pts.length - 4]} / ${lx}`);
// 右ボタンで表示を動かしている途中
await page.keyboard.press('1');
const v0 = await page.evaluate(() => ({ ...TL.app.editor.view.view }));
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 700, y: 400, button: 'right', buttons: 2, clickCount: 1 });
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 740, y: 420, button: 'right', buttons: 2 });
await send('mouseMoved', 900, 500, 0);
await send('mouseMoved', 1000, 600, 0);
const v1 = await page.evaluate(() => ({ pan: !!TL.app.editor.view.pan, ...TL.app.editor.view.view }));
check('表示の移動も、押していない動きが来たら止まる', !v1.pan && Math.abs(v1.x - v0.x - 40) < 1, JSON.stringify([v0, v1]));

// 4. ふつうに描く・Shift で描くのは今までどおり（下に出る案内に重ならない所で）
const n0 = (await strokes()).length;
await page.mouse.move(900, 300); await page.mouse.down();
for (let i = 1; i <= 8; i++) await page.mouse.move(900 + i * 20, 300);
await page.mouse.up(); await frame();
await page.mouse.move(900, 380); await page.keyboard.down('Shift');
for (let i = 1; i <= 8; i++) await page.mouse.move(900 + i * 20, 380);
await page.keyboard.up('Shift'); await frame();
check('ふつうに描く・Shift で描く（押していない動き）は今までどおり', (await strokes()).length === n0 + 2, `${(await strokes()).length - n0}本`);
check('エラーなし', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
