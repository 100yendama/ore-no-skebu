// 「いまのレイヤーだけ塗る・選ぶ」の確認：
//   塗りつぶしと選択のときだけ押せる・塗りつぶしはいまのレイヤーの線で囲まれたところを塗る（オフなら見えている全レイヤー）・
//   選択はクリックでも囲んでも、いまのレイヤーの線だけを選ぶ・再読み込みしても覚えている・画面全体のタイムラプスに映る・高さ 800px で左の欄が収まる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 800 } });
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
// 絵の座標 → 画面の座標
const scr = (x, y) => page.evaluate(([x, y]) => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(); return [r.left + v.view.x + x * v.view.s, r.top + v.view.y + y * v.view.s]; }, [x, y]);
const paper = await page.evaluate(() => [TL.app.editor.engine.width, TL.app.editor.engine.height]);
const P = (fx, fy) => scr(paper[0] * fx, paper[1] * fy);
const drag = async (a, b) => { await page.mouse.move(...a); await page.mouse.down(); await page.mouse.move(...b, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(80); };
const click = async (p) => { await page.mouse.move(...p); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(80); };
const marks = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen' && e.type !== 'init'));
const lastFill = async () => { const f = (await marks()).filter((e) => e.type === 'fill').at(-1); if (!f) return null; const xs = [], ys = []; for (let i = 2; i < f.poly.length; i += 2) { xs.push(f.poly[i]); ys.push(f.poly[i + 1]); } return { id: f.id, layer: f.layer, w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
const selected = () => page.evaluate(() => TL.app.editor.view.sel.ids.slice());
const box = () => page.$eval('#layer-only', (b) => ({ on: b.checked, disabled: b.disabled }));
const setOnly = async (on) => { if ((await box()).on !== on) await page.click('.layer-only'); await page.waitForTimeout(60); };

// 下のレイヤーに円、上のレイヤーに離れたところの直線
const L1 = await page.evaluate(() => TL.app.editor.active);
await page.evaluate(() => { TL.app.editor.tool.size = 6; });
await page.keyboard.press('o');
await drag(await P(0.2, 0.2), await P(0.45, 0.6));
const circle = (await marks()).at(-1).id;
await page.click('#layer-add'); await page.waitForTimeout(100);
const L2 = await page.evaluate(() => TL.app.editor.active);
await page.keyboard.press('l');
await drag(await P(0.65, 0.3), await P(0.85, 0.7));
const line = (await marks()).at(-1).id;
check('準備：下のレイヤーに円、上のレイヤーに直線', L1 !== L2 && (await marks()).filter((e) => e.type === 'stroke').length === 2);

// 塗りつぶしと選択のときだけ押せる
check('ペン・直線のときは押せない', (await box()).disabled);
await page.keyboard.press('f');
check('塗りつぶしのときは押せる・最初はオフ', !(await box()).disabled && !(await box()).on);
await page.keyboard.press('s');
check('選択のときも押せる', !(await box()).disabled);

// 塗りつぶし：オフなら下のレイヤーの円の中だけ、オンなら（上のレイヤーには囲みがないので）紙全体に近い範囲
const inside = await P(0.325, 0.4);
await page.keyboard.press('f');
await click(inside);
let f = await lastFill();
check('オフ：ほかのレイヤーの線で囲まれたところを塗る', f && f.layer === L2 && f.w < paper[0] * 0.3 && f.h < paper[1] * 0.45, JSON.stringify(f));
await page.keyboard.press('Meta+z');
await setOnly(true);
await click(inside);
f = await lastFill();
check('オン：いまのレイヤーの線だけを見る（下のレイヤーの円は素通り）', f && f.layer === L2 && f.w > paper[0] * 0.9 && f.h > paper[1] * 0.9, JSON.stringify(f));
await page.keyboard.press('Meta+z');
check('塗りは ⌘Z で取り消せる', await page.evaluate((id) => !TL.app.editor.engine.ops.get(id).active, f.id));
// いまのレイヤーを下に替えると、円の中だけを塗る
await page.click(`.layer-row[data-layer="${L1}"]`); await page.waitForTimeout(80);
await click(inside);
f = await lastFill();
check('オン：いまのレイヤーの円の中は、その中だけを塗る', f && f.layer === L1 && f.w < paper[0] * 0.3, JSON.stringify(f));
await page.keyboard.press('Meta+z');
// 紙と同じ色の線でも、いまのレイヤーの線として囲みになる
await page.click(`.layer-row[data-layer="${L2}"]`); await page.waitForTimeout(80);
await page.evaluate(() => { TL.app.editor.setColor?.('#ffffff'); TL.app.editor.tool.color = '#ffffff'; TL.app.editor.tool.size = 6; });
await page.keyboard.press('o');
await drag(await P(0.6, 0.75), await P(0.75, 0.95));
await page.keyboard.press('f');
await page.evaluate(() => { TL.app.editor.tool.color = '#1d1f22'; });
await click(await P(0.675, 0.85));
f = await lastFill();
check('オン：紙と同じ色の線も囲みとして見分ける', f && f.w < paper[0] * 0.2, JSON.stringify(f));
await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z');

// 選択：オンなら下のレイヤーの円はクリックしても選べず、いまのレイヤーの直線は選べる
await page.keyboard.press('s');
const onCircle = await P(0.2, 0.4); // 円の左端
await click(onCircle);
check('オン：ほかのレイヤーの線はクリックしても選ばない', (await selected()).length === 0, JSON.stringify(await selected()));
await click(await P(0.75, 0.5));
check('オン：いまのレイヤーの線は選べる', JSON.stringify(await selected()) === JSON.stringify([line]));
await page.keyboard.press('Escape'); await page.waitForTimeout(60);
// 全部を囲む
const lasso = async () => {
  const pts = [[0.05, 0.05], [0.95, 0.05], [0.95, 0.98], [0.05, 0.98], [0.05, 0.06]];
  await page.mouse.move(...(await P(...pts[0]))); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...(await P(...p)), { steps: 8 });
  await page.mouse.up(); await page.waitForTimeout(120);
};
await lasso();
check('オン：囲んでも、いまのレイヤーの線だけを選ぶ', JSON.stringify(await selected()) === JSON.stringify([line]), JSON.stringify(await selected()));
await page.keyboard.press('Escape'); await page.waitForTimeout(60);
await setOnly(false);
await lasso();
check('オフ：囲むと、見えている全レイヤーの線を選ぶ', (await selected()).length === 2 && (await selected()).includes(circle));
await page.keyboard.press('Escape'); await page.waitForTimeout(60);
await click(onCircle);
check('オフ：ほかのレイヤーの線もクリックで選べる', JSON.stringify(await selected()) === JSON.stringify([circle]));
await page.keyboard.press('Escape'); await page.waitForTimeout(60);

// 高さ 800px で左の欄が収まる（チェックボックスを足しても）
const rail = await page.$eval('.rail', (r) => [r.scrollHeight, r.clientHeight]);
check('高さ 800px で左の欄がスクロールせずに収まる', rail[0] <= rail[1], JSON.stringify(rail));
await page.screenshot({ path: 'out/e2e/layer-only.png', clip: { x: 0, y: 40, width: 260, height: 200 } });

// 画面全体のタイムラプスに、チェックを入れたところが映る
await setOnly(true);
await page.waitForTimeout(300);
const tl = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, t = TL.timelapse.build(ev, { screen: true });
  const S = new TL.screen.Script(t, { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: TL.screen.measure() });
  const P = new TL.screen.Painter(S), r = new TL.timelapse.Renderer(t), c = TL.makeCanvas(1400, 800);
  const on = S.uis.filter((u) => u.ui.lo).length, clickTg = S.targets.some((x) => x.kind === 'ui' && x.ui === 'layer-only');
  P.frame(c, t.total, r);
  return { on, clickTg, end: S.uiAt(t.total).lo };
});
check('画面全体のタイムラプスに、チェックの切り替えとそこを押すカーソルが映る', tl.on > 0 && tl.clickTg && tl.end === true, JSON.stringify(tl));

// 再読み込みしても覚えている
await page.reload(); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
await page.keyboard.press('s');
check('再読み込みしても覚えている', (await box()).on);

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `${fail} 件失敗` : 'すべて ok');
process.exit(fail ? 1 : 0);
