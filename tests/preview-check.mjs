// 右ペインの確認：紙の色・レイヤーの濃さ・操作ボタンが上、一覧の下に縮小図。
// 縮小図はふだん絵の全体（隠したレイヤーは出さない・紙の色も）、レイヤーにカーソルを乗せるとそのレイヤーだけ。
// 画面全体のタイムラプスにも縮小図が描かれる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 850 } })).newPage();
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
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const dr = async (pts) => { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(60); };
const setSlider = (id, v) => page.$eval(`#${id}`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
// 縮小図の中の色を数える：黒っぽい・赤っぽい画素があるか、左上の紙の色
const look = () => page.evaluate(() => {
  const c = document.querySelector('#layer-preview-canvas'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let black = 0, red = 0, ink = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 40) ink++;
    if (d[i] < 90 && d[i + 1] < 90 && d[i + 2] < 90) black++;
    if (d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 110) red++;
  }
  const label = document.querySelector('#layer-preview-label');
  return { black, red, ink, paper: Array.from(d.slice(0, 3)).join(','), label: label.hidden ? null : label.textContent };
});

// 並び：上から 紙の色 → 濃さ → 操作ボタン → 一覧 → 縮小図
const order = await page.evaluate(() => ['.paper-row', '.layer-opacity', '.layer-actions', '#layer-list', '#layer-preview'].map((s) => document.querySelector(s).getBoundingClientRect().top));
check('上から 紙の色・濃さ・操作ボタン・一覧・縮小図 の順', order.every((y, i) => !i || y > order[i - 1]), order.map(Math.round).join(' < '));
const pb = await page.evaluate(() => { const p = document.querySelector('#layers-panel').getBoundingClientRect(), b = document.querySelector('#layer-preview').getBoundingClientRect(); return [p.bottom, b.bottom]; });
check('縮小図は右ペインのいちばん下', Math.abs(pb[0] - pb[1]) < 1.5, pb.join(' / '));

// レイヤー1に黒、レイヤー2に赤
await page.keyboard.press('1');
await setSlider('size', 60); await setSlider('opacity', 100);
await page.click('#swatches .swatch[data-color="#1d1f22"]');
await dr([[400, 300], [800, 320], [760, 600]]);
await page.click('#layer-add');
await page.click('#swatches .swatch[data-color="#b3261e"]');
await dr([[450, 500], [900, 450], [880, 650], [520, 640]]);
await page.mouse.move(700, 200); await frame(); await frame();
let v = await look();
check('ふだんは絵の全体（黒も赤も）', v.black > 20 && v.red > 20 && v.label === null, JSON.stringify(v));
const rows = await page.$$('#layer-list .layer-row');
await rows[1].hover(); await frame(); await frame(); // 下の行 = レイヤー 1
v = await look();
check('レイヤー1に乗せると、黒だけ・「レイヤー 1」だけと出る', v.black > 20 && v.red === 0 && v.label === '「レイヤー 1」だけ', JSON.stringify(v));
await rows[0].hover(); await frame(); await frame();
v = await look();
check('レイヤー2に乗せると、赤だけ', v.black === 0 && v.red > 20 && v.label === '「レイヤー 2」だけ', JSON.stringify(v));
await page.mouse.move(700, 200); await frame(); await frame();
v = await look();
check('一覧から離れると全体に戻る', v.black > 20 && v.red > 20 && v.label === null);
// 隠したレイヤーは全体に出さない
await page.click('#layer-list .layer-row:nth-child(1) .layer-eye');
await page.mouse.move(700, 200); await frame(); await frame();
v = await look();
check('隠したレイヤー（赤）は全体に出ない', v.black > 20 && v.red === 0, JSON.stringify(v));
await page.click('#layer-list .layer-row:nth-child(1) .layer-eye'); await frame(); await frame(); // 表示に戻す（表示の切り替えは取り消しの対象外）
// 紙の色
await page.click('#paper-colors .paper-btn[data-color="#f6f1e4"]'); await page.mouse.move(700, 200); await frame(); await frame();
v = await look();
check('紙の色を変えると縮小図の紙も変わる', v.paper === '246,241,228', v.paper);
// 描き足すと縮小図も変わる
const before = (await look()).ink;
await dr([[450, 650], [900, 650]]);
await page.mouse.move(700, 200); await frame(); await frame();
const after = await look();
check('描き足すと縮小図にも入る', after.ink > before + 20, `${before} → ${after.ink} ${JSON.stringify(await page.evaluate(() => [TL.app.editor.engine.events.filter(TL.isMark).length, TL.app.editor.tool]))}`);

// 画面全体のタイムラプス：縮小図の場所に絵が描かれる
const scr = await page.evaluate(() => {
  const ed = TL.app.editor, g = TL.screen.measure();
  const tl = TL.timelapse.build(ed.engine.events, { screen: true });
  const S = new TL.screen.Script(tl, { engine: ed.engine, doc: ed.doc, geo: g }), P = new TL.screen.Painter(S, g);
  const r = new TL.timelapse.Renderer(tl, { done: ed.engine });
  const out = document.createElement('canvas'); out.width = S.W; out.height = S.H;
  r.seek(tl.total); P.frame(out, tl.total, r);
  // 右ペインの下のほうで、赤っぽい画素を数える
  const d = out.getContext('2d').getImageData(0, 0, out.width, out.height).data, W = out.width, H = out.height;
  const x0 = Math.floor(W - g.panelW), y0 = Math.floor(H - g.procH - 200);
  let red = 0;
  for (let y = y0; y < H - g.procH; y++) for (let x = x0; x < W; x++) { const i = (y * W + x) * 4; if (d[i] > 180 && d[i + 1] < 120 && d[i + 2] < 110) red++; }
  return { red, listTop: g.panel.listTop, papers: g.panel.papers.length };
}).catch((e) => ({ error: e.message }));
check('画面全体のタイムラプスにも縮小図が描かれる', scr.red > 10 && scr.papers === 5 && scr.listTop > 60, JSON.stringify(scr));

check('エラーなし', !errors.length, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
