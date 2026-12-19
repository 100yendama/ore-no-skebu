// 範囲選択の確認：囲んで選ぶ → 太さを保って縮める → 太さごと拡大 → 移動 → 取り消し → 再読み込み → タイムラプス → 消す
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
const send = (type, x, y, mods = 0) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse', modifiers: mods });
async function drag(pts, mods = 0) {
  await send('mousePressed', ...pts[0], mods);
  for (const p of pts.slice(1)) await send('mouseMoved', ...p, mods);
  await send('mouseReleased', ...pts.at(-1), mods);
  await page.waitForTimeout(60);
}
const circle = (cx, cy, r, a0, a1, n = 40) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * (i / n); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });

// 顔（円を2本の弧で）と目、離れたところに1本
await page.keyboard.press('1'); // なめらか
await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('#size', (el) => { el.value = 55; el.dispatchEvent(new Event('input', { bubbles: true })); });
await drag(circle(600, 430, 120, -Math.PI / 2, Math.PI / 2));
await drag(circle(600, 430, 120, Math.PI / 2, Math.PI * 1.5));
await drag([[560, 400], [565, 405], [570, 400]]);
await drag([[1000, 300], [1100, 600]]);
// 画素の比較はブラウザ内で行う（大きな配列をテスト側へ送ると遅い）。name を付けると保存、cmp で保存分と比べる
const stat = (name = null, cmp = null) => page.evaluate(([name, cmp]) => {
  const ed = TL.app.editor, L = ed.engine.layers.get(ed.active), c = L.canvas;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  // 顔の範囲（x < 中央）の外接矩形と、顔の右端の線の太さ（中心の高さで横に数える）
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  const W = c.width, H = c.height, half = Math.floor(W * 0.62);
  for (let y = 0; y < H; y++) for (let x = 0; x < half; x++) if (d[(y * W + x) * 4 + 3] > 128) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const cy = Math.round((y0 + y1) / 2);
  // 縁の半透明の画素がちょうど境目の値になることがあるので、はっきり塗られた所から数え始める
  let xs = x1; while (xs > x1 - 4 && d[(cy * W + xs) * 4 + 3] <= 128) xs--;
  let run = 0; for (let x = xs; x >= 0 && d[(cy * W + x) * 4 + 3] > 128; x--) run++;
  const snaps = (window.__snaps ||= {});
  if (name) snaps[name] = d.slice();
  let diff = null;
  if (cmp) { const o = snaps[cmp]; diff = 0; for (let i = 3; i < d.length; i += 4) if (d[i] !== o[i]) diff++; }
  return { box: [x0, y0, x1, y1], w: x1 - x0, h: y1 - y0, line: run, diff };
}, [name, cmp]);
const s0 = await stat();
console.log('元の顔', s0.box, '線の太さ', s0.line);

// 選択ツールで顔を囲む
await page.keyboard.press('s');
await drag(circle(600, 430, 175, 0, Math.PI * 2, 60));
const sel = await page.evaluate(() => TL.app.editor.view.sel.ids.length);
check('囲んだ顔の3本だけが選ばれる（離れた線は選ばれない）', sel === 3, `選択 ${sel} 本`);
check('選択中は操作バーが出る', await page.$eval('#sel-bar', (e) => !e.hidden));
await page.screenshot({ path: 'out/e2e/selection-1.png' });

const handle = (h) => page.evaluate((h) => {
  const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(), sb = v.sel.screenBox(), p = v.sel.handlePos(sb, h);
  return [p[0] + r.left, p[1] + r.top];
}, h);

// 1) 線の太さを保って横幅を 0.7 倍に（右の辺のつまみを左へ）
let [ex, ey] = await handle('e');
let [wx] = await handle('w');
const target = wx + (ex - wx) * 0.7;
await drag([[ex, ey], [ex - 20, ey], [target, ey]]);
const s1 = await stat();
const ev1 = await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1));
console.log('縮めた後', s1.box, '線の太さ', s1.line);
check('transform 操作として記録される', ev1.type === 'transform' && ev1.keepWidth === true && ev1.targets.length === 3);
check('横幅が約 0.7 倍になる', Math.abs(s1.w / s0.w - 0.7) < 0.06, `${(s1.w / s0.w).toFixed(3)} 倍`);
check('高さは変わらない', Math.abs(s1.h - s0.h) <= 2);
check('線の太さは変わらない', Math.abs(s1.line - s0.line) <= 1, `${s0.line} → ${s1.line}`);

// 2) 太さも一緒に：チェックを外して右下の角で 1.3 倍に
await page.click('#sel-keep');
let [sx, sy] = await handle('se');
let [nx, ny] = await handle('nw');
await drag([[sx, sy], [sx + 10, sy + 10], [nx + (sx - nx) * 1.3, ny + (sy - ny) * 1.3]]);
const s2 = await stat();
const ev2 = await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1));
console.log('太さごと拡大', s2.box, '線の太さ', s2.line);
check('太さも変える設定が記録される', ev2.type === 'transform' && ev2.keepWidth === false);
check('縦横比を保って約 1.3 倍', Math.abs(s2.w / s1.w - 1.3) < 0.08 && Math.abs(s2.h / s1.h - 1.3) < 0.08, `${(s2.w / s1.w).toFixed(3)} / ${(s2.h / s1.h).toFixed(3)}`);
check('線も太くなる', s2.line > s1.line, `${s1.line} → ${s2.line}`);

// 3) 移動
const [mx, my] = await page.evaluate(() => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(), sb = v.sel.screenBox(); return [(sb[0] + sb[2]) / 2 + r.left, (sb[1] + sb[3]) / 2 + r.top + 30]; });
await drag([[mx, my], [mx - 30, my + 10], [mx - 80, my + 40]]);
const s3 = await stat();
const s3save = await page.evaluate(() => { const ed = TL.app.editor, c = ed.engine.layers.get(ed.active).canvas; return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 3)).reduce((h, v, i) => (h * 31 + v * (i % 7 + 1)) >>> 0, 7); });
const k = await page.evaluate(() => TL.app.editor.view.view.s);
check('ドラッグで移動する', Math.abs((s3.box[0] - s2.box[0]) - (-80 / k)) < 3 && Math.abs((s3.box[1] - s2.box[1]) - (40 / k)) < 3, `${s3.box[0] - s2.box[0]}, ${s3.box[1] - s2.box[1]}`);
await page.screenshot({ path: 'out/e2e/selection-2.png' });

// 4) 取り消し・やり直し
await page.keyboard.press('Meta+z');
await page.waitForTimeout(80);
const su = await stat();
check('取り消すと移動前に戻る', JSON.stringify(su.box) === JSON.stringify(s2.box));
await page.keyboard.press('Meta+Shift+z');
await page.waitForTimeout(80);
const sr = await stat();
check('やり直すと移動後に戻る', JSON.stringify(sr.box) === JSON.stringify(s3.box));

// 5) Esc で選択をやめる
await page.keyboard.press('Escape');
await page.waitForFunction(() => document.querySelector('#sel-bar').hidden, null, { timeout: 2000 }).catch(() => {}); // バーは次の描画フレームで消える
check('Esc で選択をやめる', await page.evaluate(() => TL.app.editor.view.sel.ids.length === 0) && await page.$eval('#sel-bar', (e) => e.hidden));

// 6) 再読み込み後も同じ
await page.reload(); // 開いていた作品がそのまま開く
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
const s4save = await page.evaluate(() => { const ed = TL.app.editor, c = ed.engine.layers.get(ed.active).canvas; return Array.from(c.getContext('2d').getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 3)).reduce((h, v, i) => (h * 31 + v * (i % 7 + 1)) >>> 0, 7); });
check('再読み込みしても同じ絵', s4save === s3save, `ハッシュ ${s3save} / ${s4save}`);

// 7) タイムラプス：最後の場面が今の絵と同じ／「完成図に残った線だけ」は最初から最終位置
const tlr = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events;
  const cmp = (tl) => {
    const r = new TL.timelapse.Renderer(tl); r.seek(tl.total);
    const ed = TL.app.editor, id = ed.active;
    const a = r.engine.layers.get(id).canvas.getContext('2d').getImageData(0, 0, ed.engine.width, ed.engine.height).data;
    const b = ed.engine.layers.get(id).canvas.getContext('2d').getImageData(0, 0, ed.engine.width, ed.engine.height).data;
    let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 2) n++;
    return n;
  };
  const all = TL.timelapse.build(ev, { mode: 'all' }), fin = TL.timelapse.build(ev, { mode: 'final' });
  return { all: cmp(all), fin: cmp(fin), finHasTransform: fin.events.some((e) => e.type === 'transform') };
});
check('タイムラプス（全部）の最後が今の絵と同じ', tlr.all === 0, `差 ${tlr.all}`);
check('タイムラプス（完成図だけ）の最後も同じ・移動は最初から反映', tlr.fin === 0 && !tlr.finHasTransform, `差 ${tlr.fin}`);

// 8) 選んだ線を消す
const last = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').at(-1)); // 画面の様子の記録は除く
const nSel = () => page.evaluate(() => TL.app.editor.view.sel.ids.length);
const lassoFace = () => drag(circle(500, 480, 260, 0, Math.PI * 2, 60));
// 顔の一部を消しゴムで消しておく（消しゴムの跡が残るかを見るため。離れた線も少し消す）
await page.keyboard.press('e');
await drag([[1030, 420], [1060, 420]]);
await page.keyboard.press('s');
await stat('before');
await lassoFace();
check('消す前に3本選べている', await nSel() === 3, `${await nSel()} 本`);
await page.waitForTimeout(80);
await page.screenshot({ path: 'out/e2e/selection-delete.png' });
await page.click('#sel-remove'); await page.waitForTimeout(80);
let dv = await last();
const gone = await stat('gone');
check('「消す」で選んだ線だけ消える', dv.type === 'delete' && dv.targets.length === 3 && gone.w < 0, `box ${gone.box}`);
check('消したら選択と操作バーがなくなる', await nSel() === 0 && await page.$eval('#sel-bar', (e) => e.hidden));
await page.keyboard.press('Meta+z'); await page.waitForTimeout(80);
check('取り消すと戻る', (await stat(null, 'before')).diff === 0);
await page.keyboard.press('Meta+Shift+z'); await page.waitForTimeout(80);
check('やり直すとまた消える', (await stat(null, 'gone')).diff === 0);
await page.keyboard.press('Meta+z'); await page.waitForTimeout(80);
for (const key of ['Delete', 'Backspace']) {
  await lassoFace(); await page.keyboard.press(key); await page.waitForTimeout(80);
  check(`${key} キーでも消える`, (await stat(null, 'gone')).diff === 0);
  await page.keyboard.press('Meta+z'); await page.waitForTimeout(80);
}
const nEv = await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').length);
await page.keyboard.press('Delete');
check('何も選んでいなければ Delete は何もしない', nEv === await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').length));
// 消しゴムの跡だけを囲んで消しても、消した部分は戻らない
await drag(circle(1045, 420, 45, 0, Math.PI * 2, 40));
const eraserSel = await nSel();
await page.keyboard.press('Delete'); await page.waitForTimeout(80);
check('消しゴムの跡は消えない（消した部分が出てこない）', eraserSel === 1 && (await stat(null, 'before')).diff === 0, `選択 ${eraserSel}`);
await lassoFace(); await page.keyboard.press('Delete'); await page.waitForTimeout(700);
await page.reload();
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
const tld = await page.evaluate(() => {
  const ed = TL.app.editor, ev = ed.engine.events, id = ed.active, px = (en) => en.layers.get(id).canvas.getContext('2d').getImageData(0, 0, en.width, en.height).data;
  const b = px(ed.engine);
  const run = (mode) => { const tl = TL.timelapse.build(ev, { mode }), r = new TL.timelapse.Renderer(tl); r.seek(tl.total); const a = px(r.engine); let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 2) n++; return n; };
  let ink = 0; for (let i = 3; i < b.length; i += 4) if (b[i]) ink++;
  return { all: run('all'), fin: run('final'), ink, targets: ev.filter((e) => e.type === 'delete').length };
});
check('消したあと再読み込みしても、タイムラプスの最後と今の絵が同じ', tld.all === 0 && tld.fin === 0 && tld.ink > 0, JSON.stringify(tld));
await page.click('#btn-timelapse'); await page.waitForTimeout(600);
await page.screenshot({ path: 'out/e2e/selection-timelapse.png' });
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
