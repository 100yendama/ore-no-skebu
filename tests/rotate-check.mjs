// 選んだ線を回すことの確認：枠の上のつまみで回す → 太さは変わらない → 90° にそろう → Shift → 続けて回しても軸がずれない
// → 取り消し → 塗りつぶし → つまみの置き場所 → 拡大表示 → 再読み込み → タイムラプス
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { mkdirSync } from 'node:fs';
mkdirSync('out/e2e', { recursive: true });
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);

const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
async function drag(pts, { up = true } = {}) {
  await page.mouse.move(...pts[0]); await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p);
  if (up) await page.mouse.up();
  await frame();
}
const nEv = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);
const last = () => page.evaluate(() => { const e = TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1); return { type: e.type, m: e.m, keepWidth: e.keepWidth, n: e.targets?.length }; });
const deg = (m) => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
// 選んでいる線の見た目（はじめと終わりの点・太さ・枠のまん中）
const shape = () => page.evaluate(() => {
  const s = TL.app.editor.view.sel, v = TL.Engine.shown(s.ops()[0]), p = v.pts || v.poly, k = v.pts ? 4 : 2, b = s.box();
  return { a: [p[0], p[1]], z: [p[p.length - k], p[p.length - k + 1]], size: v.size, taper: v.taper || null, c: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] };
});
// 回すつまみと、回す軸（枠のまん中）の、ページ上の位置
const knob = () => page.evaluate(() => {
  const s = TL.app.editor.view.sel, r = s.view.canvas.getBoundingClientRect(), sb = s.screenBox(), p = s.rotatePos(sb), b = s.box(), v = s.view.view;
  const c = s.pivot?.rev === s.engine.rev ? [s.pivot.x, s.pivot.y] : [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
  return { p: [p[0] + r.left, p[1] + r.top], c: [c[0] * v.s + v.x + r.left, c[1] * v.s + v.y + r.top], sb: [sb[0] + r.left, sb[1] + r.top, sb[2] + r.left, sb[3] + r.top], top: r.top, bottom: r.bottom };
});
// つまみをつかんで、軸のまわりに d 度だけ動かしたときの道すじ
const turn = ({ p, c }, d, n = 12) => Array.from({ length: n + 1 }, (_, i) => {
  const a = (d * Math.PI / 180) * (i / n), x = p[0] - c[0], y = p[1] - c[1];
  return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)];
});
const near = (a, b, tol) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
const rot = (q, c, d) => { const a = d * Math.PI / 180, x = q[0] - c[0], y = q[1] - c[1]; return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)]; };
const hash = () => page.evaluate(() => { const ed = TL.app.editor, c = ed.engine.layers.get(ed.active).canvas, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let h = 7; for (let i = 3; i < d.length; i += 4) h = (h * 31 + d[i]) >>> 0; return h; });

// くの字の線を1本（枠のまん中と線の重心がずれる形）
await page.keyboard.press('1');
await drag([[560, 380], [600, 390], [640, 400], [680, 410], [720, 420], [715, 460], [710, 500], [705, 540]]);
await page.keyboard.press('s');
await page.mouse.click(640, 400); await frame();
check('線が1本選ばれる', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 1);
await page.click('#sel-keep'); // 「線の太さを変えない」を外しても、回すだけなら太さは変わらない
const s0 = await shape(), h0 = await hash(), k0 = await knob();
check('つまみは枠の上に出る', k0.p[1] < k0.sb[1] && k0.p[1] > k0.top, `${k0.p}`);
await page.mouse.move(...k0.p); await frame();
check('つまみの上でカーソルが変わる', await page.$eval('#stage canvas', (c) => c.style.cursor) === 'grab');
await page.screenshot({ path: 'out/e2e/rotate-1.png' });

// 1) つかんで離しただけでは何も起きない
const n0 = await nEv();
await page.mouse.down(); await page.mouse.up(); await frame();
check('つまみを押しただけでは記録しない・選択も外れない', await nEv() === n0 && await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 1);

// 2) 35° 回す
await drag(turn(k0, 35), { up: false });
await page.screenshot({ path: 'out/e2e/rotate-2.png' });
const live = await page.evaluate(() => { const v = TL.app.editor.view, o = [...v.overrides.values()][0], d = o.getContext('2d').getImageData(0, 0, o.width, o.height).data; window.__live = d; return !!d.length; });
await page.mouse.up(); await frame();
const s1 = await shape(), e1 = await last();
const diff = await page.evaluate(() => { const ed = TL.app.editor, c = ed.engine.layers.get(ed.active).canvas, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (Math.abs(d[i] - window.__live[i]) > 8) n++; return n; });
check('transform として1件だけ記録される', e1.type === 'transform' && await nEv() === n0 + 1);
check('35° 回る', Math.abs(deg(e1.m) - 35) < 0.5, deg(e1.m).toFixed(2));
check('枠のまん中を軸に回る', near(s1.a, rot(s0.a, s0.c, 35), 3) && near(s1.z, rot(s0.z, s0.c, 35), 3));
check('太さも入り抜きも変わらない', Math.abs(s1.size - s0.size) < 1e-3 && JSON.stringify(s1.taper) === JSON.stringify(s0.taper), `${s0.size} → ${s1.size}`);
check('動かしている間の見た目と、離したあとが同じ', live && diff === 0, `差 ${diff}`);

// 3) 続けて逆に回すと、元の場所に戻る（軸がずれない）
const k1 = await knob();
await drag(turn(k1, -deg(e1.m)));
const s2 = await shape();
check('続けて逆に回すと元の場所に戻る', near(s2.a, s0.a, 1.5) && near(s2.z, s0.z, 1.5), `ずれ ${Math.hypot(s2.a[0] - s0.a[0], s2.a[1] - s0.a[1]).toFixed(2)}`);

// 4) 取り消し・やり直し
await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z'); await frame();
check('取り消すと元の絵に戻る', await hash() === h0);
await page.keyboard.press('Meta+Shift+z'); await frame();
check('やり直すとまた回る', near((await shape()).a, s1.a, 0.01));
await page.keyboard.press('Meta+z'); await frame();

// 5) ほぼ 90° はそろう。少しだけ傾けるのはそろえない
await drag(turn(await knob(), 88));
check('88° まで回すと 90° にそろう', Math.abs(deg((await last()).m) - 90) < 1e-6, `${(await last()).m}`);
await page.keyboard.press('Meta+z'); await frame();
await drag(turn(await knob(), 2));
check('2° だけ傾けることもできる', Math.abs(deg((await last()).m) - 2) < 0.4, deg((await last()).m).toFixed(2));
await page.keyboard.press('Meta+z'); await frame();
await drag(turn(await knob(), -178));
check('反対まで回すと 180° にそろう', Math.abs(Math.abs(deg((await last()).m)) - 180) < 1e-6);
await page.keyboard.press('Meta+z'); await frame();

// 6) Shift：押したまま動かすときは 15° ごと。押す代わりの Shift ではそろえない
const kS = turn(await knob(), 34);
await page.mouse.move(...kS[0]); await page.mouse.down(); await page.keyboard.down('Shift');
for (const p of kS.slice(1)) await page.mouse.move(...p);
await page.mouse.up(); await page.keyboard.up('Shift'); await frame();
check('Shift で 15° ごとになる', Math.abs(deg((await last()).m) - 30) < 0.01, deg((await last()).m).toFixed(2));
await page.keyboard.press('Meta+z'); await frame();
const kK = turn(await knob(), 34);
await page.mouse.move(...kK[0]); await page.keyboard.down('Shift');
for (const p of kK.slice(1)) await page.mouse.move(...p);
await page.keyboard.up('Shift'); await frame();
check('クリックせず Shift を押しながらでも回せる', Math.abs(deg((await last()).m) - 34) < 0.6, deg((await last()).m).toFixed(2));
await page.keyboard.press('Meta+z'); await frame();
// Esc で取りやめ
await drag(turn(await knob(), 50), { up: false });
await page.keyboard.press('Escape'); await page.mouse.up(); await frame();
check('回している途中の Esc で取りやめる', await hash() === h0);

// 7) 塗りつぶしと一緒に回す
await page.keyboard.press('Escape'); await frame();
await page.evaluate(() => {
  const ed = TL.app.editor, poly = new Float32Array([400, 750, 300, 700, 500, 700, 500, 800, 300, 800]);
  ed.commit({ type: 'fill', id: TL.uid(), t: Date.now(), layer: ed.active, color: '#c0392b', opacity: 1, poly, rings: [4], front: 1, dur: 200 });
  ed.view.sel._setIds([...ed.engine.ops.values()].filter((o) => o.active && TL.isMark(o.ev)).map((o) => o.ev.id)); ed.view.redraw();
});
await frame();
await drag(turn(await knob(), 40));
const f = await page.evaluate(() => { const ed = TL.app.editor, o = [...ed.engine.ops.values()].find((x) => x.ev.type === 'fill'), p = o.view.poly; const [r, g, b, a] = ed.engine.layers.get(ed.active).canvas.getContext('2d').getImageData(Math.round(p[0]), Math.round(p[1]), 1, 1).data; return { d: Math.atan2(p[5] - p[3], p[4] - p[2]) * 180 / Math.PI, w: Math.hypot(p[4] - p[2], p[5] - p[3]), red: a > 250 && r > 150 && g < 100 && b < 100 }; });
check('塗りつぶしも線と一緒に回る（形は崩れない）', Math.abs(f.d - 40) < 0.6 && Math.abs(f.w - 200) < 0.1 && f.red && (await last()).n === 2, JSON.stringify(f));
await page.screenshot({ path: 'out/e2e/rotate-3.png' });

// 8) つまみの置き場所：上の端では下か内側に出し、操作バーと重ならない
const place = async (y0, y1, x0 = 600, x1 = 700) => { // 表示の座標 (y0..y1) に線を置いて選ぶ
  await page.evaluate(([x0, y0, x1, y1]) => {
    const ed = TL.app.editor, v = ed.view.view, d = (x, y) => [(x - v.x) / v.s, (y - v.y) / v.s], [ax, ay] = d(x0, y0), [bx, by] = d(x1, y1), id = TL.uid();
    ed.commit({ type: 'stroke', id, t: Date.now(), layer: ed.active, brush: 'pen', color: '#1d1f22', size: 4, opacity: 1, pts: new Float32Array([ax, ay, 1, 0, (ax + bx) / 2, (ay + by) / 2, 1, 50, bx, by, 1, 50]) });
    ed.view.sel._setIds([id]); ed.view.redraw();
  }, [x0, y0, x1, y1]);
  await frame();
  const k = await knob(), bar = await page.$eval('#sel-bar', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
  const [x, y] = k.p, dx = Math.max(bar[0] - x, 0, x - bar[2]), dy = Math.max(bar[1] - y, 0, y - bar[3]);
  const grab = await page.evaluate(([x, y]) => { const s = TL.app.editor.view.sel, r = s.view.canvas.getBoundingClientRect(); return document.elementFromPoint(x, y) === s.view.canvas && s.hit(x - r.left, y - r.top) === 'rotate'; }, k.p);
  const by = Math.max(bar[1] - k.sb[3], k.sb[1] - bar[3], 0); // 操作バーが枠から離れすぎていないか（内側なら 0）
  return { side: y < k.sb[1] ? '上' : y > k.sb[3] ? '下' : '内', ok: grab && by < 60 && bar[0] < k.sb[2] && bar[2] > k.sb[0] && Math.hypot(dx, dy) > 11 && y - 11 >= k.top && y + 11 <= k.bottom, y: Math.round(y) };
};
const H = await page.evaluate(() => TL.app.editor.view.ch);
for (const [name, y0, y1, side] of [['まん中', 300, 400, '上'], ['上の端の小さい線', 14, 40, '下'], ['上の端の大きい線', 14, 400, '内'], ['下の端', H - 200, H - 14, '上'], ['上から下まで', 14, H - 14, '内']]) {
  const p = await place(y0, y1);
  check(`${name}では枠の${side}に出て、押せる（操作バーと重ならない）`, p.ok && p.side === side, JSON.stringify(p));
  if (side !== '上') await page.screenshot({ path: `out/e2e/rotate-place-${side}-${y1}.png` });
}
const kB = await knob(), b0 = await shape();
await drag(turn(kB, 20));
check('内側に出たつまみでも回せる', near((await shape()).a, rot(b0.a, b0.c, 20), 4));

// つまみの下に別の線があれば、クリックで選べる。選んでいる線があるだけなら、選択は変わらない
await place(500, 600);
const under = await page.evaluate(() => {
  const ed = TL.app.editor, s = ed.view.sel, v = ed.view.view, [px, py] = s.rotatePos(s.screenBox()), x = (px - v.x) / v.s, y = (py - v.y) / v.s, id = TL.uid(), keep = s.ids[0];
  ed.commit({ type: 'stroke', id, t: Date.now(), layer: ed.active, brush: 'pen', color: '#1d1f22', size: 4, opacity: 1, pts: new Float32Array([x - 40, y, 1, 0, x + 40, y, 1, 50]) });
  s._setIds([keep]); ed.view.redraw();
  return { id, keep };
});
await frame();
await page.mouse.click(...(await knob()).p); await frame();
check('つまみの下の別の線は、クリックで選べる', await page.evaluate((u) => { const s = TL.app.editor.view.sel; return s.ids.length === 1 && s.ids[0] === u.id; }, under));
await page.evaluate(() => { // 枠の内側に出たつまみの下を、選んでいる線が通っている形
  const ed = TL.app.editor, s = ed.view.sel, v = ed.view.view, d = (x, y) => [(x - v.x) / v.s, (y - v.y) / v.s], ids = [TL.uid(), TL.uid()];
  [[[500, 14], [700, 14]], [[600, 20], [600, 400]]].forEach(([a, b], i) => ed.commit({ type: 'stroke', id: ids[i], t: Date.now(), layer: ed.active, brush: 'pen', color: '#1d1f22', size: 4, opacity: 1, pts: new Float32Array([...d(...a), 1, 0, ...d(...b), 1, 50]) }));
  s._setIds(ids); ed.view.redraw();
});
await frame();
await page.mouse.click(...(await knob()).p); await frame();
check('選んでいる線の上のつまみは、クリックしても選択が崩れない', await page.evaluate(() => TL.app.editor.view.sel.ids.length) === 2);

// 9) 拡大表示でも同じ
await place(400, 480);
await page.evaluate(() => { const v = TL.app.editor.view; v.zoomAt(3, 650, 440); }); await frame();
const z0 = await shape();
await drag(turn(await knob(), 25), { up: false });
await page.screenshot({ path: 'out/e2e/rotate-zoom.png' });
await page.mouse.up(); await frame();
check('拡大していても回せる', near((await shape()).a, rot(z0.a, z0.c, 25), 1.5));

// 10) 再読み込み・タイムラプス
const h1 = await hash();
await page.waitForTimeout(500);
await page.reload(); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(500);
check('再読み込みしても同じ絵', await hash() === h1);
const tl = await page.evaluate(() => {
  const ed = TL.app.editor, ev = ed.engine.events, id = ed.active, px = (en) => en.layers.get(id).canvas.getContext('2d').getImageData(0, 0, en.width, en.height).data, b = px(ed.engine);
  const run = (mode) => { const t = TL.timelapse.build(ev, { mode }), r = new TL.timelapse.Renderer(t); r.seek(t.total); const a = px(r.engine); let n = 0; for (let i = 3; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) > 2) n++; return n; };
  return { all: run('all'), fin: run('final') };
});
check('タイムラプス（全部・残ったものだけ）の最後が今の絵と同じ', tl.all === 0 && tl.fin === 0, JSON.stringify(tl));
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
