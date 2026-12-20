// 図形（直線・円）と、選んだ線のコピー・貼り付け・複製の確認：
//   道具欄に「移動」がなく、塗りつぶしと選択の間に直線・円がある・押したまま動かすか2か所クリックで引ける・
//   ほぼ横の直線と、ほぼ丸い円はそろう・Esc でやめられる・引いた形はふつうの線として選べる・
//   コピー（⌘C）と貼り付け（⌘V）は描く先のレイヤーへ・「複製」は1回で・取り消し1回で貼った線がまとめて消える・
//   開き直しても .skebu に書き出して読み込んでも同じ・タイムラプス（全部／残ったものだけ／画面全体）で描ける
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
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
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
// 絵の座標 → 画面の座標
const scr = (x, y) => page.evaluate(([x, y]) => { const v = TL.app.editor.view, r = v.canvas.getBoundingClientRect(); return [r.left + v.view.x + x * v.view.s, r.top + v.view.y + y * v.view.s]; }, [x, y]);
const drag = async (a, b, steps = 8) => {
  const [x0, y0] = await scr(...a), [x1, y1] = await scr(...b);
  await page.mouse.move(x0, y0); await page.mouse.down();
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await page.waitForTimeout(16); }
  await page.mouse.up(); await frame();
};
const click = async (p) => { const [x, y] = await scr(...p); await page.mouse.click(x, y); await frame(); };
const lastStroke = () => page.evaluate(() => {
  const ev = TL.app.editor.engine.events.filter((e) => e.type === 'stroke').at(-1);
  if (!ev) return null;
  const p = ev.pts, n = p.length / 4;
  return { id: ev.id, shape: ev.shape, n, x0: p[0], y0: p[1], x1: p[(n - 1) * 4], y1: p[(n - 1) * 4 + 1], dur: p[(n - 1) * 4 + 3], taper: ev.taper || null,
    xs: [Math.min(...[...p].filter((_, i) => i % 4 === 0)), Math.max(...[...p].filter((_, i) => i % 4 === 0))],
    ys: [Math.min(...[...p].filter((_, i) => i % 4 === 1)), Math.max(...[...p].filter((_, i) => i % 4 === 1))] };
});
const count = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length); // 画面の様子の記録は数えない

// 道具欄
const tools = await page.evaluate(() => [...document.querySelectorAll('.tool')].map((b) => b.dataset.tool));
check('道具欄に「移動」がなく、塗りつぶしと選択の間に直線・円', tools.join(',') === 'pen,eraser,fill,line,ellipse,select', tools.join(','));
const railFits = await page.evaluate(() => { const t = document.querySelector('#tools'); return t.scrollWidth <= t.clientWidth + 1 && [...t.children].every((b) => b.offsetTop === t.children[0].offsetTop); });
check('道具は横1列に収まる', railFits);

// 直線：押したまま動かす。ほぼ横はまっすぐ横に
await page.click('[data-tool=line]');
await page.evaluate(() => { const e = TL.app.editor; e.taperUI = { in: 30, out: 30 }; e.tool.taper = [TL.ui.taperPx(30), TL.ui.taperPx(30)]; });
let n0 = await count();
await drag([200, 300], [600, 310]);
let s = await lastStroke();
check('直線を押したまま動かして引ける', (await count()) === n0 + 1 && s.shape === 'line', JSON.stringify(s));
check('ほぼ横の直線はまっすぐ横にそろう', Math.abs(s.y1 - s.y0) < 0.01 && Math.abs(s.x1 - 200) < 2 + 400 && s.x1 > s.x0, `${s.y0} → ${s.y1}`);
check('直線は始まりから伸びる時刻を持ち、入り・抜きが付く', s.dur >= 120 && s.dur <= 900 && !!s.taper, `${s.dur}ms ${JSON.stringify(s.taper)}`);
// 2か所クリック
n0 = await count();
await click([200, 500]);
check('1回目のクリックではまだ描かない', (await count()) === n0);
const [mx, my] = await scr(500, 650); await page.mouse.move(mx, my); await frame(); await page.waitForTimeout(50);
const preview = await page.evaluate(() => !!TL.app.editor.view.shape?.ev);
check('1回目のクリックのあとは、引いている形が見えている', preview);
await click([500, 650]);
s = await lastStroke();
check('2回目のクリックで直線になる', (await count()) === n0 + 1 && Math.abs(s.x0 - 200) < 1.5 && Math.abs(s.y1 - 650) < 1.5, JSON.stringify(s));
// Esc でやめる
n0 = await count();
await click([700, 200]);
await page.keyboard.press('Escape'); await frame();
await click([800, 260]);
check('Esc で引くのをやめると、次のクリックは新しい始まりになる', (await count()) === n0 && await page.evaluate(() => !!TL.app.editor.view.shape));
await page.keyboard.press('Escape');

// 円：ほぼ丸いならまん丸に
await page.click('[data-tool=ellipse]');
const railOff = await page.evaluate(() => ({ ti: document.querySelector('#taper-in').disabled, stab: document.querySelector('#stabilizer').disabled }));
check('円では入り・抜きと手ぶれ補正は使えない表示', railOff.ti && railOff.stab, JSON.stringify(railOff));
n0 = await count();
await drag([300, 300], [500, 508]);
s = await lastStroke();
const w = s.xs[1] - s.xs[0], h = s.ys[1] - s.ys[0];
check('ほぼ丸い円はまん丸にそろう', s.shape === 'ellipse' && Math.abs(w - h) < 1 && Math.abs(w - 204) < 3, `${w.toFixed(1)}×${h.toFixed(1)}`);
check('円は閉じていて、入り・抜きは付かない', Math.hypot(s.x1 - s.x0, s.y1 - s.y0) < 0.01 && !s.taper);
await drag([700, 300], [900, 400]);
s = await lastStroke();
check('細長い円はそのまま', Math.abs(s.xs[1] - s.xs[0] - 200) < 1 && Math.abs(s.ys[1] - s.ys[0] - 100) < 1);
const ellipseId = s.id;
// 2か所をクリックするだけの小さな動き（同じところを2回）は何も描かない
n0 = await count();
await click([1000, 600]); await click([1000, 600]);
check('同じところを2回クリックしただけでは描かない', (await count()) === n0);

// Shift を押したところから離したところまで、クリックせずに引ける（このときの Shift ではそろえない）
const shiftDraw = async (a, b, mid = null) => {
  const [x0, y0] = await scr(...a), [x1, y1] = await scr(...b);
  await page.mouse.move(x0, y0); await frame();
  await page.keyboard.down('Shift');
  if (mid) await mid();
  for (let i = 1; i <= 8; i++) { await page.mouse.move(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8); await page.waitForTimeout(16); }
  await frame();
  const seen = await page.evaluate(() => !!TL.app.editor.view._pending());
  await page.keyboard.up('Shift'); await frame();
  return seen;
};
n0 = await count();
let seen = await shiftDraw([1100, 300], [1300, 420]);
s = await lastStroke();
check('円を Shift で、クリックせずに描ける', (await count()) === n0 + 1 && s.shape === 'ellipse' && seen, JSON.stringify({ seen, n: (await count()) - n0 }));
check('Shift で描いた円は、まん丸にそろえない', Math.abs(s.xs[1] - s.xs[0] - 200) < 1 && Math.abs(s.ys[1] - s.ys[0] - 120) < 1, `${(s.xs[1] - s.xs[0]).toFixed(1)}×${(s.ys[1] - s.ys[0]).toFixed(1)}`);
await page.click('[data-tool=line]');
n0 = await count();
await shiftDraw([1100, 600], [1300, 760]);
s = await lastStroke();
check('直線も Shift で引ける（45° にはそろえない）', (await count()) === n0 + 1 && s.shape === 'line' && Math.abs(s.x0 - 1100) < 1.5 && Math.abs(s.y1 - 760) < 1.5, JSON.stringify(s));
// Shift を押してすぐ離した・Shift と一緒にほかのキーを押したときは描かない
n0 = await count();
const [qx, qy] = await scr(1200, 900); await page.mouse.move(qx, qy); await frame();
await page.keyboard.down('Shift'); await page.keyboard.up('Shift'); await frame();
await page.keyboard.down('Shift'); await page.keyboard.press('KeyA'); await page.mouse.move(qx + 80, qy + 40, { steps: 5 }); await page.keyboard.up('Shift'); await frame();
check('Shift を押してすぐ離したり、ほかのキーと一緒に押したりしたときは描かない', (await count()) === n0 && !(await page.evaluate(() => TL.app.editor.view.shape)));
await page.click('[data-tool=ellipse]');

// 引いた形はふつうの線として選べる
await page.click('[data-tool=select]');
await click([900, 350]);
let sel = await page.evaluate(() => TL.app.editor.view.sel.ids);
check('引いた円をクリックで選べる', sel.length === 1 && sel[0] === ellipseId, JSON.stringify(sel));

// 複製：1回押すと、少しずらした写しができて、それが選ばれる
n0 = await count();
await page.click('#sel-dup'); await frame();
let st = await page.evaluate((orig) => {
  const e = TL.app.editor, ev = e.engine.events.filter((x) => x.type !== 'screen').at(-1), ids = e.view.sel.ids;
  const o = TL.Engine.shown(e.engine.ops.get(orig)), c = TL.Engine.shown(e.engine.ops.get(ids[0]));
  return { type: ev.type, n: ev.items?.length, layer: ev.layer, active: e.active, ids, sel: ids[0] === ev.items[0].id, dx: c.pts[0] - o.pts[0], dy: c.pts[1] - o.pts[1], strokes: e.engine.activeStrokeCount() };
}, ellipseId);
check('「複製」で写しが1回の操作として貼られ、写しが選ばれる', st.type === 'paste' && st.n === 1 && st.sel && (await count()) === n0 + 1, JSON.stringify(st));
check('写しは少しずれたところにある', st.dx > 5 && st.dy > 5, `${st.dx}, ${st.dy}`);
const strokes1 = st.strokes;
// 写しを動かせる（ふつうの線と同じ）
const [bx, by] = await page.evaluate(() => { const b = TL.app.editor.view.sel.screenBox(), r = TL.app.editor.view.canvas.getBoundingClientRect(); return [r.left + (b[0] + b[2]) / 2, r.top + (b[1] + b[3]) / 2]; });
await page.mouse.move(bx, by); await page.mouse.down(); await page.mouse.move(bx + 40, by + 60, { steps: 6 }); await page.mouse.up(); await frame();
check('貼った写しを動かせる', await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1).type === 'transform'));

// コピーして別のレイヤーに貼り付ける
await page.click('#layer-add'); await frame();
const layers = await page.evaluate(() => ({ active: TL.app.editor.active, order: [...TL.app.editor.engine.order] }));
await click([300, 400]); // 1本目の直線
await page.keyboard.press('Meta+c');
await page.keyboard.press('Escape');
n0 = await count();
await page.keyboard.press('Meta+v'); await frame();
st = await page.evaluate(() => { const e = TL.app.editor, ev = e.engine.events.filter((x) => x.type !== 'screen').at(-1); return { type: ev.type, layer: ev.layer, n: ev.items.length, sel: e.view.sel.ids.length, tool: e.tool.id }; });
check('⌘C・⌘V で、描く先のレイヤーに貼り付く', st.type === 'paste' && st.layer === layers.active && st.n === 1 && st.sel === 1, JSON.stringify(st));
await page.keyboard.press('Meta+v'); await frame();
const step = await page.evaluate(() => { const ev = TL.app.editor.engine.events.filter((e) => e.type === 'paste'); const a = ev.at(-2).items[0].pts, b = ev.at(-1).items[0].pts; return [b[0] - a[0], b[1] - a[1]]; });
check('続けて貼ると、さらにずれたところに貼る', step[0] > 5 && step[1] > 5, JSON.stringify(step));
// 取り消し1回で貼った分がまとめて消える
const before = await page.evaluate(() => TL.app.editor.engine.activeStrokeCount());
await page.keyboard.press('Meta+z'); await frame();
const after = await page.evaluate(() => ({ n: TL.app.editor.engine.activeStrokeCount(), meta: document.querySelector('#process-meta').textContent }));
check('取り消し1回で貼った線が消える', after.n === before - 1, `${before} → ${after.n}`);
check('下のバーの本数も貼った線を数える', after.meta.startsWith(`${after.n}本（消した線 1本）`), after.meta);
// 非表示のレイヤーには貼らない
await page.evaluate(() => TL.app.editor.layerProps(TL.app.editor.active, { visible: false }));
n0 = await count();
await page.keyboard.press('Meta+v'); await frame();
check('非表示のレイヤーには貼らない', (await count()) === n0);
await page.evaluate(() => TL.app.editor.layerProps(TL.app.editor.active, { visible: true }));

// 開き直しても、書き出して読み込んでも同じ
const snap = () => page.evaluate(() => { const e = TL.app.editor.engine; return { n: e.activeStrokeCount(), sum: [...e.ops.values()].filter((o) => o.active && TL.isMark(o.ev)).reduce((a, o) => a + TL.Engine.shown(o).pts[0], 0).toFixed(2) }; });
const s1 = await snap();
await page.waitForTimeout(400);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(300);
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
const s2 = await snap();
check('開き直しても同じ', JSON.stringify(s1) === JSON.stringify(s2), `${JSON.stringify(s1)} / ${JSON.stringify(s2)}`);
const rt = await page.evaluate(() => {
  const evs = TL.app.editor.engine.events, back = JSON.parse(JSON.stringify(evs.map(TL.fileio.encodeEvent))).map(TL.fileio.decodeEvent);
  const e = TL.Engine.replay(back, { render: false }), p = back.find((ev) => ev.type === 'paste');
  return { n: e.activeStrokeCount(), f32: p.items[0].pts instanceof Float32Array };
});
check('.skebu に書き出して読み込んでも、貼った線が残る', rt.n === s1.n && rt.f32, JSON.stringify(rt));

// タイムラプス
for (const mode of ['all', 'final']) {
  const r = await page.evaluate((mode) => {
    const tl = TL.timelapse.build(TL.app.editor.engine.events, { mode }), rd = new TL.timelapse.Renderer(tl);
    rd.seek(tl.total);
    return rd.engine.activeStrokeCount();
  }, mode);
  check(`タイムラプス（${mode === 'all' ? '全部' : '残ったものだけ'}）の最後は今の絵と同じ本数`, r === s1.n, `${r} / ${s1.n}`);
}
await page.click('#btn-timelapse'); await page.waitForTimeout(300);
await page.selectOption('#tl-crop', 'screen'); await page.waitForTimeout(300);
for (const f of [0.3, 0.7, 1]) { await page.evaluate((f) => { const t = TL.app.timelapse; t.head = t.tl.total * f; t.render(); }, f); await page.waitForTimeout(200); }
await page.locator('#tl-canvas').screenshot({ path: 'out/e2e/shape-screen.png' });
check('画面全体のタイムラプスを描いてもエラーにならない', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
