// 選んだ線の描き方を、左の欄で変える確認：
//   選ぶと左に選んだ線の質感・色・太さ・濃さが出る・変えた項目だけがその場で当たる・ペンの設定は変わらない・
//   スライダーは動かしている間は見せるだけで、離したときに1回だけ記録（⌘Z 1回で戻る）・描き方のちがう線が混ざると変えられない・
//   同じ描き方ならまとめて・塗りつぶしは色と濃さだけ・拡大縮小とのかね合い・選んだ線は色を塗らずに縁取りで示す・
//   タイムラプス・開き直し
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
async function drag(pts) {
  await send('mousePressed', ...pts[0]);
  for (const p of pts.slice(1)) await send('mouseMoved', ...p);
  await send('mouseReleased', ...pts.at(-1));
  await page.waitForTimeout(60);
}
const click = async (x, y) => { await send('mousePressed', x, y); await send('mouseReleased', x, y); await page.waitForTimeout(60); };
const line = (x0, y0, x1, y1, n = 12) => Array.from({ length: n + 1 }, (_, i) => [x0 + (x1 - x0) * (i / n), y0 + (y1 - y0) * (i / n)]);
const circle = (cx, cy, r, n = 60) => Array.from({ length: n + 1 }, (_, i) => { const a = Math.PI * 2 * (i / n); return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
const setSlider = (id, v) => page.$eval(`#${id}`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const tool = (id) => page.click(`.tool[data-tool=${id}]`);
const color = (c) => page.click(`#swatches .swatch[data-color="${c}"]`);
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// 画面の点 (x, y) にある、レイヤーの画素の色
const pix = (x, y) => page.evaluate(([x, y]) => {
  const ed = TL.app.editor, v = ed.view, r = v.canvas.getBoundingClientRect();
  const dx = Math.round((x - r.left - v.view.x) / v.view.s), dy = Math.round((y - r.top - v.view.y) / v.view.s);
  const d = ed.engine.layers.get(ed.active).canvas.getContext('2d').getImageData(dx, dy, 1, 1).data;
  return '#' + Array.from(d.slice(0, 3)).map((n) => n.toString(16).padStart(2, '0')).join('') + (d[3] === 255 ? '' : `/${d[3]}`);
}, [x, y]);
const shownOf = (i) => page.evaluate((i) => {
  const e = TL.app.editor.engine, ev = e.events.filter(TL.isMark)[i], v = TL.Engine.shown(e.ops.get(ev.id));
  return { color: v.color, size: v.size, opacity: v.opacity, brush: v.brush };
}, i);
const restyles = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'restyle').length);
const lastStyle = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'restyle').at(-1)?.style);
const rail = () => page.evaluate(() => ({
  tool: TL.app.editor.tool.id, n: TL.app.editor.view.sel.ids.length,
  color: document.querySelector('#swatches .swatch[aria-pressed=true]')?.dataset.color || null,
  tex: document.querySelector('.texture-btn[aria-pressed=true]')?.dataset.texture || null,
  size: document.querySelector('#size-value').textContent, opacity: document.querySelector('#opacity-value').textContent,
  dis: { tex: document.querySelector('.texture-btn').disabled, size: document.querySelector('#size').disabled, opacity: document.querySelector('#opacity').disabled, taper: document.querySelector('#taper-in').disabled },
}));
const pen = () => page.evaluate(() => ({ color: TL.app.editor.tool.color, tex: TL.app.editor.texture, ...TL.app.editor.prefs.draw }));
const TL_taperPx = (v) => Math.round(240 * (v / 100) ** 2 * 10) / 10;
const BLACK = '#1d1f22', BLUE = '#3f8fc4', RED = '#b3261e', GREEN = '#7fae4b';

// 黒で2本（A, B）、青で1本（C）。どれも なめらか・濃さ 100%
await tool('pen');
await page.keyboard.press('1');
await setSlider('opacity', 100); await setSlider('size', 40);
await color(BLACK);
await drag(line(400, 300, 800, 300));   // A
await drag(line(400, 420, 800, 420));   // B
await color(BLUE);
await drag(line(400, 540, 800, 540));   // C
const size0 = (await shownOf(0)).size;

// ペンは 赤・ざらざら・太め・濃さ 60%。選択の道具で A を選ぶと、左には A の描き方が出る
await color(RED); await page.keyboard.press('2');
await setSlider('size', 60); await setSlider('opacity', 60);
const pen0 = await pen();
await page.keyboard.press('s');
await click(600, 300); await frame();
let r = await rail();
check('A を選ぶと、左に A の描き方（黒・なめらか・100%）が出る', r.n === 1 && r.color === BLACK && r.tex === 'pen' && r.opacity === '100%', JSON.stringify(r));
check('質感・太さ・濃さ・入り抜きが変えられる', !r.dis.tex && !r.dis.size && !r.dis.opacity && !r.dis.taper);
const before = await pix(600, 300);
await color(GREEN); await frame();
let a = await shownOf(0);
check('色を押すと、その場で A が緑になる（ほかはそのまま）', a.color === GREEN && a.brush === 'pen' && a.size === size0 && a.opacity === 1, JSON.stringify(a));
check('記録は色だけを変える操作', JSON.stringify(await lastStyle()) === JSON.stringify({ color: GREEN }));
check('A の元の記録は書き換えない', await page.evaluate(() => TL.app.editor.engine.events.find(TL.isMark).color) === BLACK);
check('絵の上でも A の色が変わる', before.startsWith(BLACK) && !(await pix(600, 300)).startsWith(BLACK), `${before} → ${await pix(600, 300)}`);
check('左の色も緑になる', (await rail()).color === GREEN);
await page.keyboard.press('3'); await frame();
check('3 を押すと A がふんわりになる', (await shownOf(0)).brush === 'soft' && (await rail()).tex === 'soft');
// スライダー：動かしている間は記録しない。離したら1回だけ
const n0 = await restyles();
for (const v of [20, 30, 45, 70]) await page.$eval('#size', (el, v) => { el.focus(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
await frame();
const liveSize = (await shownOf(0)).size;
check('太さを動かしている間も A の太さが変わって見え、途中の値は積み重ならない（仮の1つだけ）', liveSize !== size0 && await restyles() === n0 + 1 && await page.evaluate(() => !!TL.app.editor._live), `${size0} → ${liveSize}`);
await page.$eval('#size', (el) => el.dispatchEvent(new Event('change', { bubbles: true })));
check('離すと1回だけ記録する', await restyles() === n0 + 1 && await page.evaluate(() => !TL.app.editor._live) && Math.abs((await lastStyle()).size - liveSize) < 1e-6, JSON.stringify(await lastStyle()));
await page.$eval('#opacity', (el) => { el.focus(); el.value = 50; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); });
check('濃さも変わる', (await shownOf(0)).opacity === 0.5 && await restyles() === n0 + 2);
check('B と C はそのまま', (await shownOf(1)).color === BLACK && (await shownOf(2)).color === BLUE);
check('ペンの設定は変わらない', JSON.stringify(await pen()) === JSON.stringify(pen0), JSON.stringify(await pen()));
await page.click('#btn-undo'); await frame();
check('取り消すと濃さだけ戻る', (await shownOf(0)).opacity === 1 && (await shownOf(0)).size === liveSize);
await page.click('#btn-undo'); await frame();
check('もう一度取り消すと太さが戻る（動かした途中の分は残らない）', (await shownOf(0)).size === size0 && (await shownOf(0)).brush === 'soft');
await page.click('#btn-redo'); await frame();
check('やり直すと太さがまた変わる', (await shownOf(0)).size === liveSize);
for (let i = 0; i < 3; i++) { await page.click('#btn-undo'); await frame(); }
check('全部取り消すと A は元の黒・なめらか', (await shownOf(0)).color === BLACK && (await shownOf(0)).brush === 'pen' && await pix(600, 300) === before);

// 選んだ線は、色を塗らずに縁取りで示す：線の真ん中は線の色のまま、少し外側に水色
const ring = await page.evaluate(() => {
  const v = TL.app.editor.view, d = v.dpr, c = v.canvas.getContext('2d');
  const e = TL.app.editor.engine, ev = e.events.filter(TL.isMark)[0], p = ev.pts, cx = (p[0] + p[p.length - 4]) / 2, cy = p[1];
  const sx = (v.view.x + cx * v.view.s) * d, sy = (v.view.y + cy * v.view.s) * d, half = (ev.size / 2) * v.view.s * d;
  const at = (y) => Array.from(c.getImageData(Math.round(sx), Math.round(y), 1, 1).data.slice(0, 3));
  return { center: at(sy), out: at(sy - half - 2.2 * d) };
});
const near = (a, hex) => { const n = parseInt(hex.slice(1), 16), b = [n >> 16, (n >> 8) & 255, n & 255]; return a.every((x, i) => Math.abs(x - b[i]) < 40); };
check('選んだ線の真ん中は線の色のまま', near(ring.center, BLACK), JSON.stringify(ring));
check('線の少し外側に水色の縁取り', ring.out[2] > 200 && ring.out[2] - ring.out[0] > 100, JSON.stringify(ring));

// 選択をやめると、左はペンの設定に戻る
await page.keyboard.press('Escape'); await frame();
r = await rail();
check('選択をやめると、左はペンの色に戻り、質感・太さ・濃さは変えられない', r.n === 0 && r.color === RED && r.dis.tex && r.dis.size && r.dis.opacity, JSON.stringify(r));

// A と B（同じ描き方）を囲む → まとめて変わる
await drag([[350, 250], [850, 250], [850, 470], [350, 470], [350, 250]]); await frame();
check('A と B を囲んで選ぶ', (await rail()).n === 2);
await color(RED); await frame();
check('A と B がまとめて赤になり、記録は1つ', (await shownOf(0)).color === RED && (await shownOf(1)).color === RED && JSON.stringify(await lastStyle()) === JSON.stringify({ color: RED }));
// A, B, C（C だけ青）を囲む → 変えられない
await page.keyboard.press('Escape');
await drag([[350, 250], [850, 250], [850, 590], [350, 590], [350, 250]]); await frame();
r = await rail();
const n1 = await restyles();
check('描き方のちがう線が混ざると、質感・太さ・濃さは変えられない', r.n === 3 && r.dis.tex && r.dis.size && r.dis.opacity, JSON.stringify(r));
await color(GREEN); await frame();
check('混ざっているときに色を押しても変わらず、選んだまま', await restyles() === n1 && (await shownOf(2)).color === BLUE && (await rail()).n === 3 && (await rail()).tool === 'select');
await page.keyboard.press('Escape');

// 入り・抜き：C を選んで入りを変えると、C の入りだけが変わる（ペンの入り抜きは変わらない）
await click(600, 540); await frame();
r = await rail();
const taperPen = await page.evaluate(() => ({ ...TL.app.editor.taperUI }));
check('C を選ぶと入り・抜きも変えられる', r.n === 1 && !r.dis.taper && (await page.$eval('#taper-in-value', (e) => e.textContent)) === 'なし', JSON.stringify(r));
const n2 = await restyles();
await page.$eval('#taper-in', (el) => { el.focus(); for (const v of [30, 50, 60]) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); } el.dispatchEvent(new Event('change', { bubbles: true })); });
await frame();
let cv = await page.evaluate(() => { const e = TL.app.editor.engine, ev = e.events.filter(TL.isMark)[2]; return TL.Engine.shown(e.ops.get(ev.id)).taper; });
check('入りを動かすと C の入りが変わり、記録は1回', cv && Math.abs(cv[0] - TL_taperPx(60)) < 0.01 && cv[1] === 0 && await restyles() === n2 + 1, JSON.stringify(cv));
check('記録は入り抜きだけを変える操作', JSON.stringify(await lastStyle()) === JSON.stringify({ taper: [TL_taperPx(60), 0] }), JSON.stringify(await lastStyle()));
check('左の入りの表示も変わる', (await page.$eval('#taper-in-value', (e) => e.textContent)) === 'ふつう');
check('ペンの入り・抜きは変わらない', JSON.stringify(await page.evaluate(() => ({ ...TL.app.editor.taperUI }))) === JSON.stringify(taperPen));
await page.evaluate(() => TL.app.editor._flushUI());
const ui = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'screen' && e.k === 'ui').at(-1));
check('画面全体のタイムラプス用に、選んだ線の入りを記録する', ui.ti === 60, JSON.stringify(ui));
await page.click('#btn-undo'); await frame();
cv = await page.evaluate(() => { const e = TL.app.editor.engine, ev = e.events.filter(TL.isMark)[2]; return TL.Engine.shown(e.ops.get(ev.id)).taper; });
check('取り消すと入りがなくなる', !cv);
await page.keyboard.press('Escape');

// 太さごと拡大したあとに変えると、太さは今の設定になる。そのあと太さごと縮めると、今の太さから縮む
const sz = await page.evaluate(() => {
  const e = new TL.Engine({ render: false });
  e.apply({ type: 'init', t: 0, width: 400, height: 300, bg: '#fff', layer: { id: 'L', name: 'L' } });
  e.apply({ type: 'stroke', id: 's', t: 1, layer: 'L', brush: 'pen', color: '#000000', size: 4, opacity: 1, pts: new Float32Array([10, 10, 1, 0, 50, 10, 1, 16]) });
  e.apply({ type: 'transform', id: 'x1', t: 2, targets: ['s'], m: [2, 0, 0, 2, 0, 0], keepWidth: false });
  const a = TL.Engine.shown(e.ops.get('s')).size;
  e.apply({ type: 'restyle', id: 'r', t: 3, targets: ['s'], style: { brush: 'soft', color: '#ff0000', size: 10, opacity: 0.5 } });
  const b = TL.Engine.shown(e.ops.get('s')).size;
  e.apply({ type: 'transform', id: 'x2', t: 4, targets: ['s'], m: [0.5, 0, 0, 0.5, 0, 0], keepWidth: false });
  const c = TL.Engine.shown(e.ops.get('s')).size;
  e.apply({ type: 'undo', t: 5, target: 'x2' }); e.apply({ type: 'undo', t: 6, target: 'r' });
  const d = TL.Engine.shown(e.ops.get('s'));
  // 入り抜き：変えたあとに2倍にすると、入り抜きも2倍になる
  e.apply({ type: 'restyle', id: 'r3', t: 6.1, targets: ['s'], style: { taper: [10, 4] } });
  e.apply({ type: 'transform', id: 'x3', t: 6.2, targets: ['s'], m: [2, 0, 0, 2, 0, 0], keepWidth: true });
  const tp = TL.Engine.shown(e.ops.get('s')).taper;
  e.apply({ type: 'restyle', id: 'r4', t: 6.3, targets: ['s'], style: { taper: [0, 0] } });
  const tp0 = TL.Engine.shown(e.ops.get('s')).taper;
  // 塗りつぶしは色と濃さだけ
  e.apply({ type: 'fill', id: 'f', t: 7, layer: 'L', color: '#00ff00', opacity: 1, poly: new Float32Array([2, 0, 0, 0, 0, 0]), rings: [3], front: 1, dur: 0 });
  e.apply({ type: 'restyle', id: 'r2', t: 8, targets: ['f'], style: { brush: 'soft', color: '#0000ff', size: 10, opacity: 0.5, taper: [5, 5] } });
  const f = TL.Engine.shown(e.ops.get('f'));
  return { a, b, c, d: [d.size, d.color, d.brush], f: [f.color, f.opacity, f.size, f.brush, f.taper], tp, tp0 };
});
check('拡大で 8 → 変えると 10 → 半分に縮めると 5', sz.a === 8 && sz.b === 10 && sz.c === 5, JSON.stringify(sz));
check('取り消すと拡大しただけの線に戻る', sz.d[0] === 8 && sz.d[1] === '#000000' && sz.d[2] === 'pen');
check('入り抜きを変えてから2倍にすると入り抜きも2倍、なしにすると消える', JSON.stringify(sz.tp) === '[20,8]' && sz.tp0 === undefined, JSON.stringify(sz));
check('塗りつぶしは色と濃さだけが変わる', sz.f[0] === '#0000ff' && sz.f[1] === 0.5 && sz.f[2] === undefined && sz.f[3] === undefined && sz.f[4] === undefined, JSON.stringify(sz.f));

// 画面での塗りつぶし：丸を描いて中を塗り、塗りを選ぶと色と濃さだけ変えられる
await tool('pen'); await color(BLACK); await setSlider('size', 30); await setSlider('opacity', 100);
await drag(circle(1050, 420, 90));
await tool('fill'); await color(BLUE);
await click(1050, 420); await page.waitForTimeout(400);
check('塗りつぶしができた', await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'fill').length) === 1);
await page.keyboard.press('s');
await click(1050, 420); await frame();
r = await rail();
check('塗りを選ぶと、質感・太さ・入り抜きは変えられず、濃さは変えられる', r.color === BLUE && r.dis.tex && r.dis.size && r.dis.taper && !r.dis.opacity && r.size === '—', JSON.stringify(r));
await color(RED); await frame();
const fv = await page.evaluate(() => { const e = TL.app.editor.engine, f = e.events.find((x) => x.type === 'fill'); return TL.Engine.shown(e.ops.get(f.id)); });
check('塗りが赤になる', fv.color === RED && fv.opacity === 1 && !fv.brush, JSON.stringify({ c: fv.color, o: fv.opacity }));
check('塗りの色が絵の上でも変わる', (await pix(1050, 420)).startsWith(RED), await pix(1050, 420));
await page.keyboard.press('Escape');

// 仮の見た目を取り消す仕組み（エンジン）
const rt = await page.evaluate(() => {
  const e = new TL.Engine({ render: false });
  e.apply({ type: 'init', t: 0, width: 100, height: 100, bg: '#fff', layer: { id: 'L', name: 'L' } });
  e.apply({ type: 'stroke', id: 's', t: 1, layer: 'L', brush: 'pen', color: '#000000', size: 4, opacity: 1, pts: new Float32Array([10, 10, 1, 0, 50, 10, 1, 16]) });
  const n = e.events.length, u = e.undoStack.length;
  const ev = { type: 'restyle', id: 'r', t: 2, targets: ['s'], style: { size: 9 } };
  e.apply(ev); const mid = TL.Engine.shown(e.ops.get('s')).size;
  e.retract(ev);
  return { mid, after: TL.Engine.shown(e.ops.get('s')).size, color: TL.Engine.shown(e.ops.get('s')).color, events: e.events.length === n, undo: e.undoStack.length === u, op: e.ops.has('r') };
});
check('見せるだけの変更は、なかったことにできる（記録にも取り消しにも残らない）', rt.mid === 9 && rt.after === 4 && rt.color === '#000000' && rt.events && rt.undo && !rt.op, JSON.stringify(rt));

// タイムラプス：変える前は黒、最後は赤。残ったものだけは最初から赤
const tl = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, A = ev.find(TL.isMark).id;
  const t = TL.timelapse.build(ev), r = new TL.timelapse.Renderer(t);
  const ri = t.items.findIndex((it) => it.ev.type === 'restyle');
  r.seek(t.items[ri].start - 1); const b = TL.Engine.shown(r.engine.ops.get(A)).color;
  r.seek(t.total); const a = TL.Engine.shown(r.engine.ops.get(A)).color;
  const f = TL.timelapse.build(ev, { mode: 'final' });
  const fa = f.items.find((it) => it.ev.id === A).ev.color;
  return { b, a, final: fa, restyleInFinal: f.items.some((it) => it.ev.type === 'restyle') };
});
check('タイムラプス：変える前は黒、最後は赤', tl.b === BLACK && tl.a === RED, JSON.stringify(tl));
check('タイムラプス（残ったものだけ）：最初から赤で、変える操作は出さない', tl.final === RED && !tl.restyleInFinal);

// 開き直しても同じ（控えの絵からも、記録からも）
await page.keyboard.press('Escape');
const pxA = await pix(600, 300);
await page.evaluate(async () => { const ed = TL.app.editor; await ed.writer.flush(); await ed.savePicture(); await ed._picSaving; });
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(200);
await page.reload(); await page.waitForSelector('#gallery:not([hidden])');
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500); await frame();
const re = await shownOf(0);
check('開き直しても A は赤のまま', re.color === RED && re.brush === 'pen' && await pix(600, 300) === pxA, JSON.stringify(re));
const rep = await page.evaluate(() => { const ev = TL.app.editor.engine.events, e = TL.Engine.replay(ev); return TL.Engine.shown(e.ops.get(ev.find(TL.isMark).id)).color; });
check('記録から組み立て直しても赤', rep === RED);

check('エラーなし', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
