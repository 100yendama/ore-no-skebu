// 拡大表示の確認：拡大しても線の縁が角ばったりぼやけたりしない（描いている途中・描いたあと・取り消し・移動のあと）
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
mkdirSync('out/e2e', { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
await page.keyboard.press('1');
await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.click('.swatch[data-color="#1d1f22"]');

const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// 描くところの中央付近の横一列で、線の縁のぼけ幅（中間の濃さの画素の数）を測る
const edge = (row) => page.evaluate((row) => {
  const c = TL.app.editor.view.canvas, d = c.getContext('2d').getImageData(0, row, c.width, 1).data;
  const ramps = []; let run = 0;
  for (let x = 0; x < c.width; x++) {
    const v = d[x * 4]; // 白い紙に黒い線
    if (v > 45 && v < 230) run++; else { if (run) ramps.push(run); run = 0; }
  }
  const ink = [...Array(c.width).keys()].filter((x) => d[x * 4] <= 45).length;
  return { ramps, ink };
}, row);

const box = await page.locator('#stage canvas').boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
await page.evaluate(() => { const v = TL.app.editor.view; v.zoomAt(8 / v.view.s); });
await frame();
check('8倍に拡大した', Math.abs(await page.evaluate(() => TL.app.editor.view.view.s) - 8) < 0.01);

// 少し斜めの線を描く（途中で止めて、描いている途中の見た目も測る）
await page.mouse.move(cx - 200, cy - 120);
await page.mouse.down();
for (let i = 1; i <= 20; i++) await page.mouse.move(cx - 200 + i * 20, cy - 120 + i * 12);
await frame(); await frame();
let m = await edge(Math.round(cy - box.y));
check('描いている途中も、線の縁がくっきりしている', m.ink > 0 && Math.max(...m.ramps) <= 3, `ぼけ幅 ${m.ramps.join(',')}`);
await page.screenshot({ path: 'out/e2e/zoom-live.png', clip: { x: cx - 160, y: cy - 100, width: 320, height: 200 } });
await page.mouse.up();
for (let i = 0; i < 30; i++) { await frame(); if (!(await page.evaluate(() => TL.app.editor.view.needsDraw))) break; }
m = await edge(Math.round(cy - box.y));
check('描いたあとも、線の縁がくっきりしている', m.ink > 0 && Math.max(...m.ramps) <= 3, `ぼけ幅 ${m.ramps.join(',')}`);
await page.screenshot({ path: 'out/e2e/zoom-after.png', clip: { x: cx - 160, y: cy - 100, width: 320, height: 200 } });

// 比べるために、レイヤーの画像を引き伸ばしたときのぼけ幅も測る
const old = await page.evaluate(() => {
  const v = TL.app.editor.view, c = v.canvas, ctx = c.getContext('2d'), { s, x, y } = v.view;
  ctx.setTransform(s, 0, 0, s, x, y); ctx.imageSmoothingEnabled = true; v.engine.composite(ctx); ctx.setTransform(1, 0, 0, 1, 0, 0);
  return true;
});
m = await edge(Math.round(cy - box.y));
check('（比較）引き伸ばしだと縁がぼやける', old && Math.max(...m.ramps) >= 5, `ぼけ幅 ${m.ramps.join(',')}`);
await page.evaluate(() => TL.app.editor.view.redraw()); await frame();

// 2本目を描いてから取り消す
const inkRow = Math.round(cy + 60 - box.y);
const base = (await edge(inkRow)).ink; // 1本目の斜めの線がこの列を横切る分
await page.mouse.move(cx - 200, cy + 60); await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(cx - 200 + i * 40, cy + 60);
await page.mouse.up(); await frame();
const before = (await edge(inkRow)).ink;
await page.keyboard.press('Meta+z');
for (let i = 0; i < 10; i++) await frame();
const afterUndo = (await edge(inkRow)).ink;
check('取り消すと、拡大した表示からも消える', before > base + 200 && Math.abs(afterUndo - base) <= 2, `${base} → ${before} → ${afterUndo}`);

// 動かしたあとも、くっきり描き直される
await page.mouse.move(cx, cy); await page.mouse.wheel(0, 0);
await page.evaluate(() => { const v = TL.app.editor.view; v.view.x -= 37; v.view.y += 11; v.redraw(); });
await frame();
const during = await page.evaluate(() => { const v = TL.app.editor.view; v.needsDraw = false; v._draw(); return true; });
for (let i = 0; i < 30; i++) { await frame(); if (!(await page.evaluate(() => TL.app.editor.view.needsDraw))) break; }
m = await edge(Math.round(cy - box.y));
check('表示をずらしたあとも、くっきり描き直される', during && m.ink > 0 && Math.max(...m.ramps) <= 3, `ぼけ幅 ${m.ramps.join(',')}`);

// 拡大したまま消しゴム：離す前から消えて見える
await page.keyboard.press('e');
const eraseRow = Math.round(cy - box.y);
const inkBefore = (await edge(eraseRow)).ink;
await page.mouse.move(cx - 30, cy - 120); await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(cx - 30, cy - 120 + i * 20);
await frame(); await frame();
let me = await edge(eraseRow);
check('拡大したまま消しゴムで消すと、離す前から消えて見える', me.ink < inkBefore - 20, `${inkBefore} → ${me.ink}`);
await page.mouse.up(); await frame();
// 拡大したまま塗りつぶし：押している間の見本も細かく描く
await page.keyboard.press('Meta+z'); await frame();
await page.keyboard.press('f');
await page.mouse.move(cx - 300, cy + 200); await page.mouse.down(); await frame(); await frame();
const filled = await page.evaluate(() => { const v = TL.app.editor.view; return !!v.fill && v.sharp.workKey === v.fill.ev; });
await page.mouse.up(); await frame();
check('拡大したまま塗りつぶすと、押している間の見本も細かく描く', filled);
await page.keyboard.press('Meta+z'); await page.keyboard.press('1'); await frame();

// 線がたくさんあっても、1回の画面更新が重くならない
await page.evaluate(() => {
  const e = TL.app.editor;
  for (let i = 0; i < 1500; i++) {
    const pts = []; const x0 = Math.random() * e.engine.width, y0 = Math.random() * e.engine.height;
    for (let j = 0; j < 40; j++) pts.push(x0 + j * 3, y0 + Math.sin(j / 5) * 20, 1, j * 8);
    e.commit({ type: 'stroke', id: TL.uid(), t: Date.now(), layer: e.active, brush: 'pencil', color: '#335577', size: 6, opacity: 0.8, pts: new Float32Array(pts) });
  }
});
const times = await page.evaluate(async () => {
  const v = TL.app.editor.view, out = [];
  // 先に一通り描き終えておく（拡大用の紙目を作る一度きりの時間を測らないように）
  for (let i = 0; i < 400; i++) { v.needsDraw = false; v._draw(); if (!v.needsDraw) break; await new Promise((r) => requestAnimationFrame(r)); }
  for (let i = 0; i < 12; i++) {
    v.view.x += 5; const t0 = performance.now(); v.needsDraw = false; v._draw(); out.push(performance.now() - t0);
    await new Promise((r) => requestAnimationFrame(r));
  }
  return out;
});
// まれに1コマだけ詰まることがある（ブラウザ側の一時的な遅れ）ので、2番目に遅いコマで見る
const slow2 = [...times].sort((a, b) => b - a)[1];
check('線が1500本あっても、動かしている間の画面更新は軽い', slow2 < 60, times.map((t) => t.toFixed(1)).join(' / ') + ' ms');
await page.evaluate(() => { const v = TL.app.editor.view; v.zoomAt(0.25 / v.view.s); }); await frame();
check('全体を見るときは、いつもの描き方に戻る', await page.evaluate(() => !TL.SharpLayers.wanted(TL.app.editor.view.view.s * TL.app.editor.view.dpr)));

// ⌘＋ホイール：マウスは1目盛り 1.2 倍、トラックパッドのピンチは細かく滑らかに
const wheel = (deltaY, deltaMode = 0) => page.evaluate(([deltaY, deltaMode]) => {
  const v = TL.app.editor.view, s0 = v.view.s, r = v.canvas.getBoundingClientRect();
  v.canvas.dispatchEvent(new WheelEvent('wheel', { deltaY, deltaMode, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true }));
  return v.view.s / s0;
}, [deltaY, deltaMode]);
const near = (a, b) => Math.abs(a - b) < 0.002;
const down = await wheel(100), up = await wheel(-100), two = await wheel(-200), line = await wheel(3, 1), pinch = await wheel(2.5);
check('マウスのホイール1目盛り（Windows は 100）で 1.2 倍ずつ', near(down, 1 / 1.2) && near(up, 1.2) && near(two, 1.44), `${down.toFixed(3)} / ${up.toFixed(3)} / 2目盛り ${two.toFixed(3)}`);
check('行で届くホイールも1目盛り 1.2 倍', near(line, 1 / 1.2), line.toFixed(3));
check('トラックパッドのピンチは今までどおり細かく伸び縮みする', near(pinch, Math.exp(-0.025)), pinch.toFixed(4));
check('倍率の表示に、拡大縮小のしかたの説明がある', (await page.$eval('#zoom-label', (b) => b.title)).includes('ホイール'));

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `\n${fail} FAIL` : '\nall ok');
process.exit(fail ? 1 : 0);
