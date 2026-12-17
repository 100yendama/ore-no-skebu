// タイムラプスの「画面全体」の確認：ズーム・道具の持ち替え・試し書きを記録し、道具欄ごと描き直して再生・書き出しできる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { mkdirSync, writeFileSync } from 'node:fs';
mkdirSync('out/e2e', { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 860 }, deviceScaleFactor: 2, acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(20000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const wait = (ms) => page.waitForTimeout(ms);
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.fill('#new-name', '画面のテスト');
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await wait(400);

const box = await page.locator('#stage canvas').boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
const line = async (x0, y0, x1, y1, n = 16) => {
  await page.mouse.move(x0, y0); await page.mouse.down();
  for (let i = 1; i <= n; i++) await page.mouse.move(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n + Math.sin(i / 2) * 6);
  await page.mouse.up(); await wait(150);
};
const slider = (id, v) => page.$eval('#' + id, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);

// 1. ふつうに描く
await page.keyboard.press('2');
await line(cx - 250, cy - 100, cx + 200, cy - 60);
await page.click('.swatch[data-color="#b3261e"]'); await wait(200);
await slider('size', 70); await wait(200);
await line(cx - 200, cy + 40, cx + 220, cy + 90);
// 2. 拡大して描く
for (let i = 0; i < 6; i++) { await page.evaluate(() => TL.app.editor.view.zoomAt(1.25)); await wait(40); }
await wait(300);
await page.click('.swatch[data-color="#2f4fa8"]'); await slider('size', 30); await wait(200);
await line(cx - 80, cy - 20, cx + 80, cy + 30, 24);
// 3. 試し書き
await page.click('#btn-scratch'); await wait(200);
const sb = await page.locator('#scratch-canvas').boundingBox();
await line(sb.x + 30, sb.y + sb.height / 2, sb.x + sb.width - 30, sb.y + sb.height / 2 - 20);
await line(sb.x + 40, sb.y + 60, sb.x + sb.width - 60, sb.y + sb.height - 40);
await page.click('#scratch-close'); await wait(200);
// 4. 全体表示に戻して、消しゴム・レイヤー
await page.click('#zoom-label'); await wait(300);
await page.click('[data-tool="eraser"]'); await wait(150);
await line(cx - 60, cy - 120, cx + 60, cy + 120, 10);
await page.click('#layer-add'); await wait(200);
await page.click('[data-tool="pen"]'); await page.click('.swatch[data-color="#2e7d5b"]'); await wait(150);
await line(cx - 260, cy + 140, cx + 260, cy + 150);
await wait(400);

const kinds = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events.filter((e) => e.type === 'screen');
  const c = {}; for (const e of ev) { const k = e.k + (e.k === 'scratch' ? ':' + e.op : ''); c[k] = (c[k] || 0) + 1; }
  return c;
});
check('ズーム・道具・試し書きが記録される', kinds.view > 3 && kinds.ui > 3 && kinds['scratch:open'] === 1 && kinds['scratch:stroke'] === 2 && kinds['scratch:close'] === 1, JSON.stringify(kinds));
const plain = await page.evaluate(() => { const tl = TL.timelapse.build(TL.app.editor.engine.events); return tl.items.some((i) => i.ev.type === 'screen'); });
check('ふだんのタイムラプス・制作過程のリボンには、画面の記録は入らない', !plain);

// 保存されている（再読み込みしても残る）
await page.reload(); await page.waitForSelector('#editor:not([hidden])'); await wait(400);
const kept = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type === 'screen' && e.k === 'scratch').length);
check('画面の記録も保存される', kept === 4, `${kept}件`);

// 5. タイムラプスの「画面全体」
await page.click('#btn-timelapse'); await wait(300);
await page.selectOption('#tl-crop', 'screen'); await wait(300);
const info = await page.evaluate(() => {
  const t = TL.app.timelapse, S = t.script;
  return { W: S.W, H: S.H, views: S.views.length, targets: S.targets.length, total: t.tl.total, size: t.outputSize(), meta: document.querySelector('#tl-meta').textContent };
});
check('動画の縦横比は窓に合わせる', info.W === 1440 && info.H === 860 && info.size.h === 1080 && Math.abs(info.size.w / info.size.h - 1440 / 860) < 0.01, JSON.stringify(info.size));
// 再生位置を変えて画面を撮る
const shoot = async (name, frac) => {
  await page.evaluate((f) => { const t = TL.app.timelapse; t.head = t.tl.total * f; t.render(); }, frac);
  for (let i = 0; i < 20; i++) { await wait(60); }
  await page.locator('#tl-canvas').screenshot({ path: `out/e2e/screen-${name}.png` });
};
const times = await page.evaluate(() => {
  const S = TL.app.timelapse.script, tg = S.targets;
  const sd = tg.find((t) => t.kind === 'sdraw'), zoomV = S.views.reduce((a, b) => (b.v.s > a.v.s ? b : a));
  const zoomDraw = tg.find((t) => t.kind === 'draw' && t.start > zoomV.start);
  const eraser = S.uis.find((u) => u.ui.tool === 'eraser');
  return { scratch: (sd.start + sd.end / 1) / 2, zoomDraw: zoomDraw.start + (zoomDraw.end - zoomDraw.start) * 0.6, eraser: eraser.start + 200, total: TL.app.timelapse.tl.total };
});
for (const [k, T] of Object.entries(times)) {
  await page.evaluate((T) => { const t = TL.app.timelapse; t.head = Math.min(T, t.tl.total); t.render(); }, T);
  await wait(800);
  await page.locator('#tl-canvas').screenshot({ path: `out/e2e/screen-${k}.png` });
}
const state = await page.evaluate((T) => {
  const t = TL.app.timelapse, S = t.script;
  return { scratch: S.scratchAt(T.scratch).open, zoom: S.viewAt(T.zoomDraw).s / S.views[0].v.s, eraser: S.uiAt(T.eraser).tool, end: S.uiAt(T.total).tool };
}, times);
check('試し書きを開いていた時刻には、試し書きが開いている', state.scratch);
check('拡大して描いていた時刻には、拡大している', state.zoom > 3, `全体表示の${state.zoom.toFixed(1)}倍`);
check('消しゴムに持ち替えた時刻には、消しゴムになっている', state.eraser === 'eraser');
// 拡大して描いていた時刻の絵は、細かく描き直されている（引き伸ばしではない）
const sharp = await page.evaluate((T) => { const t = TL.app.timelapse; t.head = T; t.render(); return TL.SharpLayers.wanted(t.script.viewAt(T).s * t.painter.L.f) && t.painter.sharp.entries.size > 0; }, times.zoomDraw);
check('拡大していた時刻の絵は、線の記録から細かく描き直す', sharp);

// 6. 記録のない作品（前に描いたもの）でも、線から道具・色を読み取って描ける
const legacy = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events.filter((e) => e.type !== 'screen');
  const tl = TL.timelapse.build(ev, { screen: true });
  const S = new TL.screen.Script(tl, { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: TL.screen.measure() });
  const P = new TL.screen.Painter(S), r = new TL.timelapse.Renderer(tl), c = TL.makeCanvas(960, 600);
  const tools = new Set(S.uis.map((u) => u.ui.tool));
  P.frame(c, tl.total * 0.7, r);
  return { views: S.views.length, tools: [...tools].join(',') };
});
check('記録のない作品でも、線から道具を読み取る', legacy.views === 0 && legacy.tools.includes('eraser') && legacy.tools.includes('pen'), legacy.tools);

// 7. 書き出し
await page.fill('#tl-seconds', '4'); await page.$eval('#tl-seconds', (el) => el.dispatchEvent(new Event('change')));
await page.selectOption('#tl-res', '720');
const dl = page.waitForEvent('download', { timeout: 120000 });
await page.click('#tl-export');
const d = await dl;
const path = 'out/e2e/screen-timelapse.mp4';
await d.saveAs(path);
const dim = await page.evaluate(() => TL.app.timelapse.outputSize());
check('MP4を書き出せる', d.suggestedFilename().endsWith('.mp4') && dim.h === 720, `${d.suggestedFilename()} ${dim.w}×${dim.h}`);

// 8. クリックした所に波紋が出る・1コマを描く時間
const click = await page.evaluate(() => {
  const t = TL.app.timelapse, tg = t.script.targets.find((x) => x.kind === 'ui' && x.ui === 'tool' && x.id === 'eraser');
  t.head = tg.start + 40; t.render();
  return { ripple: t.painter.cursorAt(t.head).ripple, p: t.painter.cursorAt(t.head).p, tool: t.painter.target(tg, tg.start) };
});
check('道具を押した時刻には、カーソルがそのボタンの上にあって波紋が出る', click.ripple > 0 && Math.hypot(click.p[0] - click.tool[0], click.p[1] - click.tool[1]) < 1);
await page.locator('#tl-canvas').screenshot({ path: 'out/e2e/screen-click.png' });
const perf = await page.evaluate(() => {
  const t = TL.app.timelapse, r = new TL.timelapse.Renderer(t.tl), P = new TL.screen.Painter(t.script), c = TL.makeCanvas(1808, 1080);
  const ts = [];
  for (let i = 0; i <= 90; i++) { const t0 = performance.now(); P.frame(c, (t.tl.total * i) / 90, r); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  return { med: ts[45], p90: ts[81], max: ts[90] };
});
check('1080の1コマを描く時間がふつうは短い', perf.med < 40, `中央 ${perf.med.toFixed(1)}ms / 9割 ${perf.p90.toFixed(1)}ms / 最大 ${perf.max.toFixed(1)}ms`);

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `\n${fail} FAIL` : '\nall ok');
process.exit(fail ? 1 : 0);
