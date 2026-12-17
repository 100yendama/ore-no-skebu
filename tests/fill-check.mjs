// 塗りつぶしの確認：すき間のある囲みでも中だけ塗れるか、ドラッグで閉じるすき間の大きさを変えられるか、記録・選択・タイムラプスと合うか
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const setSlider = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const newDoc = async (size) => {
  await page.waitForSelector('#gallery:not([hidden])');
  await page.click('#btn-new');
  if (size != null) await page.check(`input[name=size][value="${size}"]`);
  await page.click('button[value=create]');
  await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
  await timeFill();
};
// 押してから塗った姿ができるまでの時間を測る
const timeFill = () => page.evaluate(() => { const v = TL.app.editor.view, f = v._startFill; v._startFill = function (...a) { const t = performance.now(); f.apply(this, a); window.fillMs = performance.now() - t; }; });
const draw = async (pts) => {
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const q of pts) await page.mouse.move(...q);
  for (let i = 0; i < 12; i++) await page.mouse.move(...pts.at(-1));
  await page.mouse.up();
};
const arc = (cx, cy, r, a0, a1) => Array.from({ length: 60 }, (_, i) => { const a = a0 + ((a1 - a0) * i) / 59; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; });
// 画面の (x, y) の絵の色
const colorAt = (x, y, live = false) => page.evaluate(([x, y, live]) => {
  const ed = TL.app.editor, v = ed.view, r = v.canvas.getBoundingClientRect(), c = TL.makeCanvas(1, 1), k = c.getContext('2d');
  k.translate(-Math.floor((x - r.left - v.view.x) / v.view.s), -Math.floor((y - r.top - v.view.y) / v.view.s));
  ed.engine.composite(k, live ? { pending: v._pending() } : {});
  return [...k.getImageData(0, 0, 1, 1).data].slice(0, 3).join();
}, [x, y, live]);
const nEvents = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);
const last = () => page.evaluate(() => { const e = TL.app.editor.engine.events.filter((e) => e.type !== 'screen').at(-1); return { type: e.type, layer: e.layer, color: e.color }; });
const picture = () => page.evaluate(() => {
  const e = TL.app.editor.engine, c = TL.makeCanvas(e.width, e.height), k = c.getContext('2d'); e.composite(k);
  const d = k.getImageData(0, 0, c.width, c.height).data; let h = 0; for (let i = 0; i < d.length; i++) h = (h * 31 + d[i]) | 0; return h;
});
const WHITE = '255,255,255', YELLOW = '245,200,76', BLUE = '63,143,196';

await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await newDoc();
await setSlider('#stabilizer', 0); await setSlider('#size', 45); await setSlider('#opacity', 100);
await page.keyboard.press('1');
await draw(arc(350, 330, 80, 0.3, 6.28));  // 24px ほどのすき間
await page.keyboard.press('2');
await draw(arc(590, 330, 80, 0, 6.35));    // ざらざらで閉じた丸
await page.keyboard.press('1');
await draw(arc(930, 400, 120, 1.4, 6.28)); // 150px ほどの大きなすき間（自動では閉じない）
await draw(arc(360, 600, 80, 0.9, 6.28));  // 半径 80 に 70px ほどのすき間
await page.click('.swatch[data-color="#f5c84c"]');
await page.keyboard.press('f');
check('F で塗りつぶしになる', await page.getAttribute('.tool[data-tool="fill"]', 'aria-pressed') === 'true');

const before = await picture();
await page.mouse.click(350, 330);
check('クリックだけで、すき間のある丸の中が塗れる', await colorAt(350, 330) === YELLOW && await colorAt(300, 375) === YELLOW);
check('すき間から外へ漏れない', await colorAt(460, 345) === WHITE && await colorAt(350, 480) === WHITE);
check('1件の操作として記録される', (await last()).type === 'fill');
// 線との間に白い隙間がないか：中心から線まで、途中に明るい色が挟まらない
const gapPixels = await page.evaluate(() => {
  const ed = TL.app.editor, v = ed.view, r = v.canvas.getBoundingClientRect(), e = ed.engine, c = TL.makeCanvas(e.width, e.height), k = c.getContext('2d');
  e.composite(k); const d = k.getImageData(0, 0, c.width, c.height).data, s = v.view.s;
  const cx = (350 - r.left - v.view.x) / s, cy = (330 - r.top - v.view.y) / s; let bad = 0;
  for (let a = 0.6; a < 6; a += 0.02) for (let q = 0; q < 80 / s + 3; q += 0.5) {
    const i = (Math.floor(cy + q * Math.sin(a)) * c.width + Math.floor(cx + q * Math.cos(a))) * 4;
    if (d[i + 2] > 110) { bad++; break; } if (d[i] < 60) break; // 青が強い = 白が混ざっている / 線に着いた
  }
  return bad;
});
check('塗りと線の間に白い隙間がない', gapPixels === 0, `（${gapPixels}方向）`);
await page.mouse.click(590, 330);
check('ざらざらの線で囲んだ中も塗れて漏れない', await colorAt(590, 330) === YELLOW && await colorAt(690, 330) === WHITE);

await page.mouse.click(360, 600);
check('かなり大きなすき間でも、クリックだけで中が塗れる', await colorAt(360, 600) === YELLOW && await colorAt(460, 660) === WHITE);
await page.keyboard.press('Meta+z');

// ドラッグで大きさを変える
const n0 = await nEvents();
await page.mouse.move(930, 400); await page.mouse.down();
await page.mouse.move(730, 400, { steps: 8 }); await page.waitForTimeout(400);
check('左へ動かすと、すき間から漏れるようになる', await colorAt(350, 480, true) === YELLOW);
await page.mouse.move(1095, 400, { steps: 8 }); await page.waitForTimeout(400);
check('右へ動かすと、大きなすき間も閉じる', await colorAt(930, 400, true) === YELLOW && await colorAt(350, 480, true) === WHITE && await colorAt(1110, 500, true) === WHITE);
await page.screenshot({ path: 'out/e2e/fill-drag.png' });
check('離すまでは記録しない', await nEvents() === n0);
await page.keyboard.press('Escape'); await page.mouse.up();
check('Esc で取りやめられる', await nEvents() === n0 && await colorAt(930, 400) === WHITE);
await page.mouse.move(930, 400); await page.mouse.down(); await page.mouse.move(1095, 400, { steps: 8 }); await page.waitForTimeout(400);
const live = await colorAt(930, 480, true);
await page.mouse.up();
check('離すと見えていたとおりに決まる', await nEvents() === n0 + 1 && await colorAt(930, 480) === live);

// 塗り替え。色を選んでも塗りつぶしのまま
await page.click('.swatch[data-color="#3f8fc4"]');
check('色を選んでも塗りつぶしのまま', await page.evaluate(() => TL.app.editor.tool.id) === 'fill');
await page.mouse.click(350, 330);
check('塗ったところを別の色に塗り替えられる', await colorAt(350, 330) === BLUE);

// 取り消し・やり直し・再読み込み
for (let i = 0; i < 4; i++) await page.keyboard.press('Meta+z');
check('取り消すと塗る前の絵に戻る', await picture() === before);
for (let i = 0; i < 4; i++) await page.keyboard.press('Meta+Shift+z');
const full = await picture();
check('やり直せる', await colorAt(350, 330) === BLUE);
await page.waitForTimeout(300); await page.reload(); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
check('再読み込みしても同じ絵', await picture() === full);

// 作品ファイル・タイムラプス
const r = await page.evaluate(async () => {
  const ed = TL.app.editor, ev = ed.engine.events;
  const back = await TL.fileio.importProject(await TL.fileio.exportProject(ed.doc, ev));
  const draw = (e) => { const c = TL.makeCanvas(e.width, e.height), k = c.getContext('2d'); e.composite(k); return k.getImageData(0, 0, c.width, c.height).data; };
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const now = draw(ed.engine), file = same(now, draw(TL.Engine.replay(back.events)));
  const tl = TL.timelapse.build(ev), R = new TL.timelapse.Renderer(tl), rect = { x: 0, y: 0, w: ed.engine.width, h: ed.engine.height }, out = TL.makeCanvas(rect.w, rect.h);
  const it = tl.items.find((i) => i.ev.type === 'fill'), count = () => { const d = out.getContext('2d').getImageData(0, 0, out.width, out.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 235 && d[i + 2] < 110) n++; return n; };
  const steps = [0.1, 0.5, 0.95].map((k) => { R.seek(it.start + it.dur * k); R.draw(out, rect); return count(); });
  R.seek(tl.total); R.draw(out, rect);
  return { file, steps, end: same(now, out.getContext('2d').getImageData(0, 0, out.width, out.height).data) };
});
check('作品ファイルに保存して読み込んでも同じ絵', r.file);
check('タイムラプスで塗りが広がっていく', r.steps[0] > 0 && r.steps[0] < r.steps[1] && r.steps[1] < r.steps[2], JSON.stringify(r.steps));
check('タイムラプスの最後は今の絵と同じ', r.end);

// 囲んで選ぶと、線と一緒に塗りも動かせる
await page.keyboard.press('s');
await draw([[220, 230], [420, 230], [420, 430], [220, 430], [220, 232]]);
check('囲むと線と塗りが一緒に選ばれる', await page.evaluate(() => TL.app.editor.view.sel.ops().map((o) => o.ev.type).sort().join()) === 'fill,fill,stroke');
await page.waitForTimeout(200);
await page.mouse.move(350, 330); await page.mouse.down(); await page.mouse.move(350, 520, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(200);
check('塗りも一緒に動く', await colorAt(350, 520) === BLUE && await colorAt(350, 330) === WHITE);
await page.keyboard.press('Escape');

// 線のレイヤーと別のレイヤーに塗る
await page.keyboard.press('1'); await page.click('.swatch[data-color="#1d1f22"]');
await draw(arc(650, 560, 70, 0, 6.35));
const inkRow = () => page.evaluate(() => { const ed = TL.app.editor, v = ed.view, b = v.canvas.getBoundingClientRect(), s = v.view.s, e = ed.engine, c = TL.makeCanvas(e.width, e.height), k = c.getContext('2d'); e.composite(k); const x = Math.floor((620 - b.left - v.view.x) / s), y = Math.floor((560 - b.top - v.view.y) / s), d = k.getImageData(x, y - Math.ceil(90 / s), 1, Math.ceil(90 / s)).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 70) n++; return n; });
const ink0 = await inkRow();
await page.click('#layer-add'); await page.waitForTimeout(100);
await page.click('.swatch[data-color="#f5c84c"]'); await page.keyboard.press('f');
await page.mouse.click(650, 560);
check('線の上のレイヤーに塗っても、線が隠れない', await colorAt(650, 560) === YELLOW && Math.abs(await inkRow() - ink0) <= 1, `（線の太さ ${ink0} → ${await inkRow()}px）`);
check('塗りは選んでいるレイヤーに入る', (await last()).layer === await page.evaluate(() => TL.app.editor.active));
await timeFill();
const ms = [];
for (const p of [[620, 560], [1100, 650], [620, 560]]) { await page.mouse.click(...p); ms.push(Math.round(await page.evaluate(() => window.fillMs ?? -1))); await page.keyboard.press('Meta+z'); }

// 大きい紙でも待たされないか
await page.click('#btn-back');
await newDoc(4);
await page.click('.swatch[data-color="#1d1f22"]'); await page.keyboard.press('1'); await setSlider('#size', 60);
const b = await page.evaluate(() => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(); return [r.left + v.view.x + (TL.app.editor.engine.width * v.view.s) / 2, r.top + v.view.y + (TL.app.editor.engine.height * v.view.s) / 2]; });
await draw(arc(b[0], b[1], 120, 0.2, 6.28));
await page.click('.swatch[data-color="#f5c84c"]'); await page.keyboard.press('f');
const big = [];
for (let i = 0; i < 3; i++) { await page.mouse.click(b[0], b[1] + (i === 2 ? 250 : 0)); big.push(Math.round(await page.evaluate(() => window.fillMs))); await page.keyboard.press('Meta+z'); }
const bigOk = await (async () => { await page.mouse.click(...b); return await colorAt(...b) === YELLOW && await colorAt(b[0], b[1] + 200) === WHITE; })();
await page.waitForTimeout(6500);
await page.screenshot({ path: 'out/e2e/fill-a4.png' });
check('A4 の紙でも、すき間のある丸の中だけ塗れる', bigOk);
console.log(`押してから見えるまで：ふつうの紙 ${ms.join('・')}ms`);
check('A4 の紙でも 1.5 秒以内に塗れる', Math.max(...big) < 1500, `（丸 ${big[0]}・${big[1]}ms、背景全体 ${big[2]}ms）`);

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `${fail} 件失敗` : 'すべて ok');
process.exit(fail ? 1 : 0);
