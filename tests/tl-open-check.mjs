// タイムラプスを開く速さの確認：線の多い作品でも、開くと固まらずにすぐ完成した絵が出る。
// 前に戻したときの描き直しも、少しずつ描いて画面を固まらせない
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
page.setDefaultTimeout(120000);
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

// 線 1200 本（質感いろいろ）に、取り消し・移動・削除・レイヤー・塗りつぶしを混ぜる
await page.evaluate(() => {
  const e = TL.app.editor; let t = Date.now() - 4e6;
  const W = e.engine.width, H = e.engine.height, ids = [];
  const line = (layer, i) => {
    const pts = []; const x0 = Math.random() * W, y0 = Math.random() * H;
    for (let j = 0; j < 50; j++) pts.push(x0 + j * 3, y0 + Math.sin(j / 5) * 20, 1, j * 8);
    const id = TL.uid(); ids.push(id);
    e.commit({ type: 'stroke', id, t: (t += 1500), layer, brush: ['pencil', 'pen', 'soft', 'eraser'][i % 4], color: '#335577', size: 4 + (i % 25), opacity: 0.8, pts: new Float32Array(pts), taper: [0, 0] });
  };
  const L1 = e.active;
  for (let i = 0; i < 600; i++) line(L1, i);
  e.commit({ type: 'undo', t: (t += 500), target: e.engine.undoStack.at(-1) });
  e.commit({ type: 'transform', id: TL.uid(), t: (t += 500), targets: ids.slice(10, 40), m: [0.8, 0, 0, 0.8, 30, 20], keepWidth: true });
  e.commit({ type: 'delete', id: TL.uid(), t: (t += 500), targets: ids.slice(50, 60) });
  const L2 = TL.uid();
  e.commit({ type: 'layer-add', id: TL.uid(), t: (t += 500), layer: L2, name: 'レイヤー 2', index: 1 });
  for (let i = 0; i < 600; i++) line(L2, i);
  e.commit({ type: 'undo', t: (t += 500), target: e.engine.undoStack.at(-1) });
  e.commit({ type: 'undo', t: (t += 500), target: e.engine.undoStack.at(-1) });
  e.commit({ type: 'redo', t: (t += 500), target: e.engine.redoStack.at(-1) });
});

// 開く速さ（前は全部の線を描き直していて、この作品だと何秒も固まった）
const openMs = await page.evaluate(() => { const t0 = performance.now(); TL.app.timelapse.open(); return performance.now() - t0; });
check('線が1200本あっても、タイムラプスはすぐ開く', openMs < 300, `${openMs.toFixed(0)} ms`);

// 写して作った最後の場面が、全部描き直した絵と同じか（「すべて」「残ったものだけ」とも）
const diff = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, out = {};
  const px = (e) => { const c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return c.getContext('2d').getImageData(0, 0, e.width, e.height).data; };
  for (const mode of ['all', 'final']) {
    const tl = TL.timelapse.build(ev, { mode });
    const a = new TL.timelapse.Renderer(tl, { done: TL.app.editor.engine }); a.seek(tl.total);
    const b = new TL.timelapse.Renderer(tl); b.seek(tl.total);
    const A = px(a.engine), B = px(b.engine); let n = 0;
    for (let i = 0; i < A.length; i++) if (Math.abs(A[i] - B[i]) > 2) n++;
    out[mode] = { n, adopted: a.engine.layers.size === b.engine.layers.size && a.idx === tl.items.length };
  }
  return out;
});
check('すぐ出した完成の絵は、全部描き直した絵と同じ（すべて）', diff.all.n === 0 && diff.all.adopted, JSON.stringify(diff.all));
check('すぐ出した完成の絵は、全部描き直した絵と同じ（残ったものだけ）', diff.final.n === 0 && diff.final.adopted, JSON.stringify(diff.final));

// 開いたあとに描き足されていたら、写さずに描き直す（古い時間軸に新しい線が混ざらない）
const stale = await page.evaluate(() => {
  const e = TL.app.editor, tl = TL.timelapse.build(e.engine.events);
  e.commit({ type: 'stroke', id: TL.uid(), t: Date.now(), layer: e.active, brush: 'pen', color: '#000', size: 8, opacity: 1, pts: new Float32Array([10, 10, 1, 0, 200, 200, 1, 50]), taper: [0, 0] });
  const r = new TL.timelapse.Renderer(tl, { done: e.engine });
  return r._adopt();
});
check('時間軸を作ったあとに描き足した作品の絵は写さない', stale === false);
await page.keyboard.press('Meta+z');

// 前に戻す：1回の処理は短く、何度か呼ぶうちに描き終わり、全部描き直した絵と同じになる
const back = await page.evaluate(async () => {
  const t = TL.app.timelapse; t.open();
  const T = t.tl.total * 0.7, ms = [];
  t.head = T;
  let calls = 0;
  for (; calls < 2000; calls++) {
    const t0 = performance.now(); const ok = t.renderer.seek(T, performance.now() + 25); ms.push(performance.now() - t0);
    if (ok) break;
    await new Promise((r) => setTimeout(r));
  }
  const ref = new TL.timelapse.Renderer(t.tl); ref.seek(T);
  const px = (e) => { const c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return c.getContext('2d').getImageData(0, 0, e.width, e.height).data; };
  const A = px(t.renderer.engine), B = px(ref.engine); let n = 0;
  for (let i = 0; i < A.length; i++) if (Math.abs(A[i] - B[i]) > 2) n++;
  ms.sort((a, b) => b - a);
  return { calls: calls + 1, worst: ms[0], second: ms[1] ?? 0, n };
});
check('前に戻しても、1回の描き直しは短く区切る', back.second < 80, `${back.calls}回に分けて描いた・遅い順 ${back.worst.toFixed(0)} / ${back.second.toFixed(0)} ms`);
check('区切って描き終えた絵は、一度に描いた絵と同じ', back.n === 0, `違う画素 ${back.n}`);

// 見本の画面でも、前に戻したあと描き終わると絵が出る（固まらない）
const view = await page.evaluate(async () => {
  const t = TL.app.timelapse; t.render();
  const c = document.querySelector('#tl-canvas');
  t.head = t.tl.total * 0.3;
  const t0 = performance.now(); t.render(); const first = performance.now() - t0;
  for (let i = 0; i < 2000 && t.again; i++) await new Promise((r) => requestAnimationFrame(r));
  return { first, pending: !!t.again, w: c.width };
});
check('見本の画面で前に戻しても、すぐ手が離れて続きは後で描く', view.first < 80 && !view.pending, `${view.first.toFixed(0)} ms`);

// 画面全体も同じ
const scr = await page.evaluate(() => { const s = document.querySelector('#tl-crop'); s.value = 'screen'; const t0 = performance.now(); s.dispatchEvent(new Event('change')); return performance.now() - t0; });
check('「画面全体」に切り替えても固まらない', scr < 300, `${scr.toFixed(0)} ms`);

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
