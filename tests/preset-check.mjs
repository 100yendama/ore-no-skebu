// よく使う線（プリセット）の確認：
//   登録・新しい順に並ぶ・押すとその設定になる・「元」の残り方（プリセット同士で替えても元はそのまま、変えてから替えると元が変わる）・
//   選んだものが先頭に来る・7つを超えたら古いものが消える・同じ設定は増やさない・消す・開き直しても残り見本も描かれる・
//   線を選んでいる間は選んだ線をその描き方にする（ペンの設定は変えない、⌘Z 1回で戻る）・選んだ線の描き方を登録できる・
//   高さ 800px で左の欄が全部見える・画面全体のタイムラプスに映る
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 800 } });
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
const setSlider = (id, v) => page.$eval(`#${id}`, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, v);
const color = (c) => page.click(`#swatches .swatch[data-color="${c}"]`);
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const pen = () => page.evaluate(() => TL.app.editor.penSettings());
const state = () => page.evaluate(() => { const P = TL.app.editor.presets; return { n: P.list.length, on: P.on, orig: P.orig, ids: P.list.map((p) => p.id), tiles: document.querySelectorAll('#preset-list .preset').length, cur: [...document.querySelectorAll('#preset-list .preset')].findIndex((t) => t.getAttribute('aria-current') === 'true') }; });
const tile = (i) => page.click(`#preset-list .preset:nth-child(${i + 1}) .preset-btn`);
const same = (a, b) => a.tex === b.tex && a.color.toLowerCase() === b.color.toLowerCase() && Math.abs(a.size - b.size) < 0.05 && Math.abs(a.opacity - b.opacity) < 0.005 && a.ti === b.ti && a.to === b.to;
const BLACK = '#1d1f22', BLUE = '#3f8fc4', BROWN = '#8a5a3c', RED = '#b3261e';

let s = await state();
check('最初は見出しと登録ボタンだけ（タイルはない）', s.n === 0 && s.tiles === 0 && await page.isVisible('#preset-add'));

// 下書き用（ざらざら・青・細い・薄い・入りあり）を登録
await page.keyboard.press('2'); await color(BLUE); await setSlider('size', 20); await setSlider('opacity', 50); await setSlider('taper-in', 40);
const A = await pen();
await page.click('#preset-add'); await frame();
s = await state();
check('登録すると「元」と登録した線のタイルが出る（今は「元」が光る）', s.n === 1 && s.tiles === 2 && s.cur === 0, JSON.stringify(s));
// 髪色用（ふんわり・茶・太い）を登録
await page.keyboard.press('3'); await color(BROWN); await setSlider('size', 70); await setSlider('opacity', 80); await setSlider('taper-in', 0);
const B = await pen();
await page.click('#preset-add'); await frame();
s = await state();
const [idB, idA] = s.ids;
check('新しく登録したものが先頭（元の次）', s.n === 2 && s.tiles === 3);
await page.click('#preset-add'); await frame();
check('同じ設定はもう一度登録しても増えない', (await state()).n === 2);

// 元の設定（なめらか・黒）にしてから A を押す
await page.keyboard.press('1'); await color(BLACK); await setSlider('size', 30); await setSlider('opacity', 100);
const O = await pen();
await tile(2); await frame(); // A（3番目のタイル）
s = await state();
check('A を押すと A の設定になる', same(await pen(), A), JSON.stringify(await pen()));
check('「元」に押す前の設定が残る', s.on === idA && same(s.orig, O), JSON.stringify(s.orig));
check('押した A が先頭に来て光る', s.ids[0] === idA && s.cur === 1, JSON.stringify(s));
check('左の欄も A の設定になる', await page.$eval('.texture-btn[data-texture=pencil]', (b) => b.getAttribute('aria-pressed')) === 'true' && await page.$eval('#taper-in', (e) => +e.value) === 40);
// A から B へ：元はそのまま
await tile(2); await frame(); // B（今は3番目）
s = await state();
check('A から B に替えても「元」はそのまま', same(await pen(), B) && s.on === idB && same(s.orig, O), JSON.stringify(s.orig));
// B を選んだまま太さを変えてから A へ：変えたあとの B が「元」になる
await setSlider('size', 50);
const B2 = await pen();
s = await state();
check('設定を変えると B は光らなくなる', s.cur === -1, JSON.stringify(s));
await tile(2); await frame(); // A
s = await state();
check('変えてから A に替えると、変えたあとの設定が「元」になる', same(await pen(), A) && same(s.orig, B2), JSON.stringify(s.orig));
check('登録してある B そのものは変わらない', same(await page.evaluate((id) => TL.app.editor.presets.list.find((p) => p.id === id), idB), B));
// 「元」を押すと戻る
await tile(0); await frame();
s = await state();
check('「元」を押すと元の設定に戻り、「元」が光る', same(await pen(), B2) && s.on === null && s.cur === 0, JSON.stringify(s));

// 消しゴムを使っているときに押すとペンに持ち替える
await page.keyboard.press('e');
await tile(1); await frame();
check('消しゴムのときに押すとペンに持ち替える', await page.evaluate(() => TL.app.editor.tool.id) === 'pen');
// 選んでいる線を消すと、今の設定がそのまま「元」になる
s = await state();
await page.click(`#preset-list .preset:nth-child(2) .preset-del`); await frame();
const s2 = await state();
check('×で消せる。選んでいたものを消すと「元」が光る', s2.n === s.n - 1 && s2.on === null && s2.cur === 0, JSON.stringify(s2));

// 7つを超えたら、いちばん長く使っていないものが消える
for (let i = 0; i < 8; i++) { await setSlider('size', 10 + i * 5); await page.click('#preset-add'); }
await frame();
s = await state();
check('最大7つ（「元」と合わせて8つのタイル）', s.n === 7 && s.tiles === 8, JSON.stringify(s));
check('古いもの（A・B）は消えた', !s.ids.includes(idA) && !s.ids.includes(idB));

// 高さ 800px でも左の欄が全部見える（最近使った色が3行あっても）
await page.evaluate(() => { const ed = TL.app.editor; for (let i = 0; i < 24; i++) ed.noteColor('#' + (0x102030 + i * 0x050403).toString(16).padStart(6, '0')); });
await frame();
const fit = await page.evaluate(() => { const r = document.querySelector('.rail'); return { s: r.scrollHeight, c: r.clientHeight }; });
check('高さ800pxで、最近使った色3行とタイル8つがあっても左の欄が全部見える', fit.s <= fit.c, `中身 ${fit.s} / 枠 ${fit.c}`);
await page.screenshot({ path: 'out/e2e/presets.png', clip: { x: 0, y: 0, width: 260, height: 800 } });

// 開き直しても残る
const before = await state();
await page.reload(); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
check('再読み込みしても残る', JSON.stringify((await state()).ids) === JSON.stringify(before.ids));
const inked = await page.evaluate(() => [...document.querySelectorAll('#preset-list canvas')].map((c) => {
  if (!c.width || c.width === 300) return 0; // 300×150 は一度も描いていない既定の大きさ
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) > 24) n++; return n; // 隅（背景）と違う点
}));
check('再読み込みしても見本が描かれている（白くならない）', inked.length > 1 && inked.every((n) => n > 20), JSON.stringify(inked));

// 線を選んでいる間：押すと選んだ線がその描き方になる。ペンの設定は変わらない
await page.evaluate(() => { const ed = TL.app.editor; ed.presets.list.length = 0; ed.presets.on = null; ed.presets.orig = null; ed.savePresets(); ed.syncRail(); });
await page.click('.tool[data-tool=pen]');
await page.keyboard.press('2'); await color(RED); await setSlider('size', 40); await setSlider('opacity', 70); await setSlider('taper-in', 0); await setSlider('taper-out', 50);
const R = await pen();
await page.click('#preset-add');
await page.keyboard.press('1'); await color(BLACK); await setSlider('size', 30); await setSlider('opacity', 100); await setSlider('taper-out', 0);
await drag(line(500, 400, 900, 400));
const penBefore = await pen();
await page.keyboard.press('s');
await click(700, 400); await frame();
s = await state();
check('線を選ぶと、その描き方と同じタイルはない', s.cur === -1, JSON.stringify(s));
await tile(1); await frame();
const v = await page.evaluate(() => { const e = TL.app.editor.engine, ev = e.events.find(TL.isMark); return TL.Engine.shown(e.ops.get(ev.id)); });
check('押すと選んだ線が赤・ざらざら・抜きありになる', v.color === RED && v.brush === 'pencil' && Math.abs(v.opacity - 0.7) < 1e-6 && v.taper && v.taper[1] > 0, JSON.stringify({ c: v.color, b: v.brush, o: v.opacity, t: v.taper }));
check('ペンの設定は変わらない', same(await pen(), penBefore));
check('選んだ線と同じ描き方のタイルが光る', (await state()).cur === 1);
check('線は選んだまま', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 1);
await page.click('#btn-undo'); await frame();
check('⌘Z 1回で元の線に戻る', await page.evaluate(() => { const e = TL.app.editor.engine, ev = e.events.find(TL.isMark); return TL.Engine.shown(e.ops.get(ev.id)).color; }) === BLACK);
// 選んだ線の描き方を登録できる
await page.click('#preset-add'); await frame();
const reg = await page.evaluate(() => TL.app.editor.presets.list[0]);
check('線を選んでいるときは、選んだ線の描き方を登録する', reg.tex === 'pen' && reg.color === BLACK && reg.ti === 0 && reg.to === 0, JSON.stringify(reg));
void R;

// 画面全体のタイムラプス：タイルを記録して、描き直せる
await page.keyboard.press('Escape');
await page.evaluate(() => TL.app.editor._flushUI());
const sc = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, ui = ev.filter((e) => e.type === 'screen' && e.k === 'ui' && 'pz' in e).at(-1);
  const g = TL.screen.measure(), t = TL.timelapse.build(ev, { screen: true });
  const S = new TL.screen.Script(t, { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: g });
  return { pz: ui?.pz || '', tiles: (ui?.pz || '').split(';').filter(Boolean).length, targets: S.targets.filter((x) => x.ui === 'preset').length };
});
check('タイルの並びを記録している', sc.tiles === 3, JSON.stringify(sc));
check('タイルを押した場面にカーソルを持っていく', sc.targets >= 1, JSON.stringify(sc));

await page.click('#btn-timelapse'); await page.waitForTimeout(300);
await page.selectOption('#tl-crop', 'screen'); await page.waitForTimeout(300);
await page.evaluate(() => { const t = TL.app.timelapse; t.head = t.tl.total; t.render(); });
await page.waitForTimeout(600);
await page.locator('#tl-canvas').screenshot({ path: 'out/e2e/presets-screen.png' });

check('エラーなし', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
