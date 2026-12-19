// 選んだ線の描き方を「今の設定にする」で変える確認：
//   1本選んで色・太さ・濃さ・質感を変える・取り消し／やり直し・同じなら押せない・描き方のちがう線が混ざると押せない・
//   同じ描き方の線ならまとめて変えられる・塗りつぶしは色と濃さだけ・拡大縮小とのかね合い・
//   開き直しても同じ・タイムラプス（変えた時点から変わる／残ったものだけは最初から）・画面全体のタイムラプス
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
const btn = () => page.$eval('#sel-style', (b) => ({ disabled: b.disabled, title: b.title, visible: !b.closest('#sel-bar').hidden }));
const restyles = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'restyle').length);
const BLACK = '#1d1f22', BLUE = '#3f8fc4', RED = '#b3261e';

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

// 赤・ざらざら・太め・濃さ 60% にしてから、選択の道具で A を選ぶ
await color(RED); await page.keyboard.press('2');
await setSlider('size', 60); await setSlider('opacity', 60);
const pref = await page.evaluate(() => ({ ...TL.app.editor.prefs.draw }));
await page.keyboard.press('s');
await click(600, 300);
check('A だけを選んでいる', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 1);
await frame();
let b = await btn();
check('「今の設定にする」が出ていて押せる', b.visible && !b.disabled, b.title);
check('丸の色が、左で選んでいる色', await page.$eval('#sel-style .sel-style-dot', (d) => getComputedStyle(d).backgroundColor) === 'rgb(179, 38, 30)');
const before = await pix(600, 300);
await page.click('#sel-style'); await frame();
let a = await shownOf(0);
check('A が今の設定（赤・ざらざら・太さ・濃さ）になる', a.color === RED && a.brush === 'pencil' && Math.abs(a.size - pref.size) < 1e-6 && a.opacity === pref.opacity, JSON.stringify(a));
check('A の元の記録は書き換えない', await page.evaluate(() => TL.app.editor.engine.events.find(TL.isMark).color) === BLACK);
const after = await pix(600, 300);
check('絵の上でも A の色が変わる', before.startsWith(BLACK) && after !== before && !after.startsWith(BLACK), `${before} → ${after}`);
check('B と C はそのまま', (await shownOf(1)).color === BLACK && (await shownOf(2)).color === BLUE);
check('選んだままになっている', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 1);
b = await btn();
check('同じになったので押せない', b.disabled && /同じ/.test(b.title), b.title);
await page.click('#btn-undo'); await frame();
check('取り消すと A は黒に戻り、ボタンも押せる', (await shownOf(0)).color === BLACK && (await shownOf(0)).size === size0 && await pix(600, 300) === before && !(await btn()).disabled);
await page.click('#btn-redo'); await frame();
check('やり直すと A は赤', (await shownOf(0)).color === RED);
await page.click('#btn-undo'); await frame();

// A と B（同じ描き方）を囲む → まとめて変えられる
await drag([[350, 250], [850, 250], [850, 470], [350, 470], [350, 250]]);
check('A と B を囲んで選ぶ', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 2);
await frame();
check('同じ描き方の2本なら押せる', !(await btn()).disabled);
// A, B, C（C だけ色がちがう）を囲む → 押せない
await page.keyboard.press('Escape');
await drag([[350, 250], [850, 250], [850, 590], [350, 590], [350, 250]]);
await frame();
b = await btn();
check('描き方のちがう線が混ざると押せない', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 3 && b.disabled && /混ざって/.test(b.title), b.title);
// A と B をまとめて変える
await page.keyboard.press('Escape');
await drag([[350, 250], [850, 250], [850, 470], [350, 470], [350, 250]]);
await frame();
await page.click('#sel-style'); await frame();
check('A と B がまとめて赤になり、記録は1つ', (await shownOf(0)).color === RED && (await shownOf(1)).color === RED && await restyles() === 2);
await frame();
check('変えたあとの A・B・C も、まだ混ざっている（C は青）', (await shownOf(2)).color === BLUE);

// 太さごと拡大したあとに変えると、太さは今の設定になる。そのあと太さごと縮めると、今の太さから縮む
const sz = await page.evaluate((pref) => {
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
  // 塗りつぶしは色と濃さだけ
  e.apply({ type: 'fill', id: 'f', t: 7, layer: 'L', color: '#00ff00', opacity: 1, poly: new Float32Array([2, 0, 0, 0, 0, 0]), rings: [3], front: 1, dur: 0 });
  e.apply({ type: 'restyle', id: 'r2', t: 8, targets: ['f'], style: { brush: 'soft', color: '#0000ff', size: 10, opacity: 0.5 } });
  const f = TL.Engine.shown(e.ops.get('f'));
  return { a, b, c, d: [d.size, d.color, d.brush], f: [f.color, f.opacity, f.size, f.brush] };
}, pref);
check('拡大で 8 → 変えると 10 → 半分に縮めると 5', sz.a === 8 && sz.b === 10 && sz.c === 5, JSON.stringify(sz));
check('取り消すと拡大しただけの線に戻る', sz.d[0] === 8 && sz.d[1] === '#000000' && sz.d[2] === 'pen');
check('塗りつぶしは色と濃さだけが変わる', sz.f[0] === '#0000ff' && sz.f[1] === 0.5 && sz.f[2] === undefined && sz.f[3] === undefined, JSON.stringify(sz.f));

// 画面での塗りつぶし：丸を描いて中を塗り、塗りを選ぶと「塗り」の説明になる
await tool('pen'); await color(BLACK); await setSlider('size', 30); await setSlider('opacity', 100);
await drag(circle(1050, 420, 90));
await tool('fill'); await color(BLUE);
await click(1050, 420); await page.waitForTimeout(400);
const fills = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'fill').length);
check('塗りつぶしができた', fills === 1);
await color(RED);
await page.keyboard.press('s');
await click(1050, 420); await frame();
b = await btn();
check('塗りを選ぶと「色・濃さ」にする説明で押せる', !b.disabled && /塗り/.test(b.title), b.title);
await page.click('#sel-style'); await frame();
const fv = await page.evaluate(() => { const e = TL.app.editor.engine, f = e.events.find((x) => x.type === 'fill'); return TL.Engine.shown(e.ops.get(f.id)); });
check('塗りが赤になる', fv.color === RED && fv.opacity === 1 && !fv.brush, JSON.stringify({ c: fv.color, o: fv.opacity }));
check('塗りの色が絵の上でも変わる', (await pix(1050, 420)).startsWith(RED), await pix(1050, 420));

// 選んだまま左の設定を変える：C（青）を選び、色・質感・太さを変えても選択の道具のまま・選んだまま
const GREEN = '#7fae4b';
await page.keyboard.press('Escape');
await click(600, 540); await frame();
const state = () => page.evaluate(() => ({ tool: TL.app.editor.tool.id, n: TL.app.editor.view.sel.ids.length, size: document.querySelector('#size').disabled, opacity: document.querySelector('#opacity').disabled, tex: document.querySelector('.texture-btn').disabled, taper: document.querySelector('#taper-in').disabled, stab: document.querySelector('#stabilizer').disabled }));
let s1 = await state();
check('C を選ぶと、質感・太さ・濃さが変えられる（入り抜き・手ぶれ補正は変えられない）', s1.n === 1 && !s1.size && !s1.opacity && !s1.tex && s1.taper && s1.stab, JSON.stringify(s1));
await color(GREEN);
await page.keyboard.press('3');
await setSlider('size', 30); await setSlider('opacity', 80);
s1 = await state();
check('色・質感・太さ・濃さを変えても、選択の道具のまま選んでいる', s1.tool === 'select' && s1.n === 1, JSON.stringify(s1));
check('左の質感はふんわりが押された状態', await page.$eval('.texture-btn[data-texture=soft]', (b) => b.getAttribute('aria-pressed')) === 'true');
check('ボタンの丸が緑になる', await page.$eval('#sel-style .sel-style-dot', (d) => getComputedStyle(d).backgroundColor) === 'rgb(127, 174, 75)');
const pref2 = await page.evaluate(() => ({ ...TL.app.editor.prefs.draw }));
await page.click('#sel-style'); await frame();
const cv = await shownOf(2);
check('押すと C が緑・ふんわり・変えた太さと濃さになる', cv.color === GREEN && cv.brush === 'soft' && Math.abs(cv.size - pref2.size) < 1e-6 && cv.opacity === 0.8, JSON.stringify(cv));
await page.keyboard.press('Escape'); await frame();
s1 = await state();
check('選択をやめると、質感・太さ・濃さはまた変えられなくなる', s1.n === 0 && s1.size && s1.opacity && s1.tex, JSON.stringify(s1));
await color(BLACK);
check('選んでいないときに色を押すとペンに持ち替える', (await state()).tool === 'pen');
await page.keyboard.press('s');
await page.evaluate(async () => { TL.app.editor._flushUI(); });
check('画面全体のタイムラプス用に、選んでいる間の様子を記録している', await page.evaluate(() => TL.app.editor.engine.events.some((e) => e.type === 'screen' && e.k === 'ui' && e.sel === 1)));

// タイムラプス：変える前は黒、最後は赤。残ったものだけは最初から赤
const tl = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, A = ev.find(TL.isMark).id;
  const t = TL.timelapse.build(ev), r = new TL.timelapse.Renderer(t);
  const ri = t.items.findIndex((it) => it.ev.type === 'restyle');
  r.seek(t.items[ri].start - 1); const b = TL.Engine.shown(r.engine.ops.get(A)).color;
  r.seek(t.total); const a = TL.Engine.shown(r.engine.ops.get(A)).color;
  const f = TL.timelapse.build(ev, { mode: 'final' });
  const fa = f.items.find((it) => it.ev.id === A).ev.color;
  const g = TL.screen.measure(), S = new TL.screen.Script(TL.timelapse.build(ev, { screen: true }), { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: g });
  return { b, a, final: fa, restyleInFinal: f.items.some((it) => it.ev.type === 'restyle'), screen: S.targets.filter((x) => x.kind === 'stage').length };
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
check('開き直しても A は赤のまま', re.color === RED && re.brush === 'pencil' && await pix(600, 300) === pxA, JSON.stringify(re));
const rep = await page.evaluate(() => { const ev = TL.app.editor.engine.events, e = TL.Engine.replay(ev); return TL.Engine.shown(e.ops.get(ev.find(TL.isMark).id)).color; });
check('記録から組み立て直しても赤', rep === RED);

check('エラーなし', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
