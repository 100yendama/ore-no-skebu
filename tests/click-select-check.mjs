// クリックで線を1本選ぶ確認：近くを押しても選べる・色付け・重なりの切り替え・消しゴム・塗り・ふんわり・小さい線の移動・拡大表示・別レイヤー
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const drag = async (pts) => { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(60); };
const size = (px) => page.evaluate((px) => { const ed = TL.app.editor; ed.tool.size = px / ed.view.view.s; }, px); // 画面の px で指定
const lastId = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').at(-1).id);
const draw = async (key, px, pts) => { await page.keyboard.press(key); await size(px); await drag(pts); return lastId(); };
const ids = () => page.evaluate(() => TL.app.editor.view.sel.ids.slice());
const hover = () => page.evaluate(() => TL.app.editor.view.sel.hoverId);
const click = async (x, y, jitter = 0) => { await page.mouse.move(x, y); await page.mouse.down(); if (jitter) await page.mouse.move(x + jitter, y); await page.mouse.up(); await page.waitForTimeout(50); };
const only = async (id) => { const s = await ids(); return s.length === 1 && s[0] === id; };
const clear = async () => { await page.keyboard.press('Escape'); await page.waitForTimeout(450); };
const count = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);

await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
const A = await draw('1', 3, [[400, 250], [700, 250]]);          // 細い横線
const B = await draw('1', 3, [[550, 180], [550, 340]]);          // A と交わる縦線（上）
const dot = await draw('1', 4, [[800, 250], [806, 254], [812, 250]]); // 小さい線（目）
const soft = await draw('3', 40, [[450, 450], [700, 450]]);      // ふんわり
const thin = await draw('1', 3, [[500, 450], [650, 450]]);       // ふんわりの上の細い線
const E0 = await draw('1', 3, [[850, 450], [1050, 450]]);        // 途中を消す線
await draw('e', 30, [[950, 430], [950, 470]]);
const hid = await draw('1', 3, [[450, 600], [600, 600]]);        // 太い線で隠れる線
const fat = await draw('1', 40, [[420, 600], [640, 600]]);

await page.keyboard.press('s');
await page.mouse.move(450, 256); await page.waitForTimeout(50);
check('カーソルを近づけると、選ばれる線がわかる', await hover() === A && await page.$eval('.stage-canvas', (c) => c.style.cursor) === 'pointer');
await page.screenshot({ path: 'out/e2e/click-hover.png' });
await click(450, 256);
check('線から少し外れてクリックしても1本選べる', await only(A));
check('操作バーが出る', await page.$eval('#sel-bar', (e) => !e.hidden));
await page.screenshot({ path: 'out/e2e/click-select.png' });
const n0 = await count();
await clear(); await click(450, 250, 3);
check('クリックのときに少しぶれても選べて、線は動かない', await only(A) && await count() === n0);
await page.waitForTimeout(450);
await click(550, 190);
check('別の線をクリックすると、そちらに替わる', await only(B));
await clear(); await click(480, 350);
check('何もないところでは選ばれない', (await ids()).length === 0);

await clear(); await click(550, 250);
check('交わっているところでは上の線を選ぶ', await only(B));
await click(550, 250);
check('ダブルクリックでは替わらない', await only(B));
await page.waitForTimeout(450); await click(550, 250);
check('もう一度クリックすると下の線に替わる', await only(A));
await page.waitForTimeout(450); await click(550, 250);
check('さらにクリックすると元に戻る', await only(B));

await clear(); await click(600, 452);
check('太いふんわりの上でも細い線を選べる', await only(thin));
await clear(); await click(465, 458);
check('ふんわりの線も選べる', await only(soft) && await page.$eval('#sel-bar', (e) => !e.hidden));
await page.screenshot({ path: 'out/e2e/click-soft.png' });
await clear(); await click(950, 450);
check('消しゴムで消えたところでは選ばれない', (await ids()).length === 0);
await click(880, 450);
check('消していない部分なら選べる', await only(E0));
await clear(); await click(520, 600);
check('太い線に隠れた線より、見えている線を先に選ぶ', await only(fat));
await page.waitForTimeout(450); await click(520, 600);
check('もう一度クリックすると隠れた線も選べる', await only(hid));

// 小さい線：枠の中をつかんで動かせる・つまみをつかんでも大きさが飛ばない
await clear(); await click(806, 252);
check('小さい線を選べる', await only(dot));
await page.screenshot({ path: 'out/e2e/click-small.png' });
const box = () => page.evaluate(() => TL.app.editor.view.sel.box());
const k = await page.evaluate(() => TL.app.editor.view.view.s);
const b0 = await box();
await drag([[806, 252], [826, 262], [846, 292]]);
const b1 = await box();
check('小さい線を移動できる（大きさは変わらない）', Math.abs((b1[0] - b0[0]) * k - 40) < 2 && Math.abs((b1[1] - b0[1]) * k - 40) < 2 && Math.abs((b1[2] - b1[0]) - (b0[2] - b0[0])) < 0.5);
const [hx, hy] = await page.evaluate(() => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(), p = v.sel.handlePos(v.sel.screenBox(), 'se'); return [p[0] + r.left, p[1] + r.top]; });
await drag([[hx, hy], [hx + 5, hy + 1]]);
const b2 = await box();
check('つまみを少し動かしただけで大きさが飛ばない', (b2[2] - b2[0]) / (b1[2] - b1[0]) < 1.5, `${((b2[2] - b2[0]) / (b1[2] - b1[0])).toFixed(2)} 倍`);

// 選んだ1本だけ消す → 戻す
await clear(); await click(450, 250); await page.keyboard.press('Delete'); await page.waitForTimeout(60);
const act = (id) => page.evaluate((id) => TL.app.editor.engine.ops.get(id).active, id);
check('クリックで選んだ1本だけ消える', !(await act(A)) && await act(B));
check('消した線はもうクリックで選べない', (await click(450, 250), (await ids()).length === 0));
await page.keyboard.press('Meta+z'); await page.waitForTimeout(60);
check('取り消すと戻る', await act(A));

// 囲んで選ぶのは今までどおり・複数選んだあとに1本へしぼれる
await clear(); await drag([[380, 160], [720, 160], [720, 360], [380, 360], [380, 165]]);
check('囲むとまとめて選べる', (await ids()).length === 2);
await click(450, 250);
check('まとめて選んだあと、クリックした1本にしぼれる', await only(A));

// 塗りつぶし・別レイヤー・拡大表示
await clear();
const rect = await draw('1', 4, [[900, 600], [1050, 600], [1050, 720], [900, 720], [900, 600]]);
await page.keyboard.press('f'); await click(975, 660); await page.waitForTimeout(700);
const fill = await lastId();
await page.keyboard.press('s');
await click(975, 660); check('塗りつぶしをクリックで選べる', await only(fill));
await clear(); await click(903, 660); check('塗りの縁では線を先に選ぶ', await only(rect));
await clear();
await page.evaluate(() => { const ed = TL.app.editor, e = ed.engine, s = ed.view.view.s; window.__z = [ed.view.canvas.getBoundingClientRect().left, ed.view.canvas.getBoundingClientRect().top]; ed.view.zoomAt(4, 450 - window.__z[0], 250 - window.__z[1]); });
await page.waitForTimeout(80);
await click(450, 250 + 4 * 1.5 + 6); check('拡大していても、画面で同じくらいのずれなら選べる', await only(A));
await clear(); await click(450, 250 + 4 * 1.5 + 25); check('拡大中に離れたところを押しても選ばれない', (await ids()).length === 0);
await page.keyboard.press('Meta+0'); await page.waitForTimeout(80);
await page.evaluate(() => { const ed = TL.app.editor; ed.commit({ type: 'layer-props', t: Date.now(), layer: ed.active, props: { visible: false } }); });
await page.waitForTimeout(80); await click(450, 250);
check('表示していないレイヤーの線は選ばれない', (await ids()).length === 0);
await page.evaluate(() => { const ed = TL.app.editor; ed.commit({ type: 'layer-props', t: Date.now(), layer: ed.active, props: { visible: true } }); });

// 線が多くてもカーソルの動きが重くならない
const ms = await page.evaluate(() => {
  const ed = TL.app.editor, e = ed.engine, L = e.layers.get(ed.active), src = e.ops.get([...e.ops.keys()].find((k) => e.ops.get(k).ev.type === 'stroke')).ev;
  const items = L.items; L.items = items.slice();
  for (let n = 0; n < 1000; n++) { const pts = new Float32Array(800); for (let i = 0; i < 200; i++) { pts[i * 4] = e.width / 2 + Math.cos(i / 80 + n) * 200; pts[i * 4 + 1] = e.height / 2 + Math.sin(i / 70 + n) * 200; pts[i * 4 + 2] = 1; } L.items.push({ active: true, ev: { ...src, id: 'x' + n, pts } }); }
  ed.view.sel.candidates(e.width / 2, e.height / 2); // 外接矩形を覚えさせる
  const t = performance.now(); for (let i = 0; i < 10; i++) ed.view.sel.candidates(e.width / 2 + i, e.height / 2, true);
  const r = (performance.now() - t) / 10; L.items = items; return r;
});
check('1000本が重なっていても1回 16ms 以内', ms < 16, `${ms.toFixed(1)}ms`);
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
