// 選んだ線を別のレイヤーへ移す確認：一覧から選んで移す・消しゴムで消した部分はそのまま・移す先の絵を削らない・
// 選んだまま続けて動かせる・取り消し／やり直し・タイムラプス（すべて／残ったものだけ）・開き直しても同じ
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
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
const drag = async (pts) => { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(60); };
const size = (px) => page.evaluate((px) => { const ed = TL.app.editor; ed.tool.size = px / ed.view.view.s; }, px);
const color = (c) => page.evaluate((c) => { TL.app.editor.tool.color = c; }, c);
const lastId = () => page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1).id);
const draw = async (key, px, pts) => { await page.keyboard.press(key); await size(px); await drag(pts); return lastId(); };
const click = async (x, y) => { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.up(); await page.waitForTimeout(50); };
// 画面の (x, y) の色（絵を合成した画像から）
const at = (x, y) => page.evaluate(([x, y]) => {
  const ed = TL.app.editor, e = ed.engine, [dx, dy] = ed.view.toDoc(x, y);
  const c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d'));
  return Array.from(c.getContext('2d').getImageData(Math.round(dx), Math.round(dy), 1, 1).data);
}, [x, y]);
const dark = (p) => p[0] < 100 && p[1] < 100 && p[2] < 100;
const white = (p) => p[0] > 240 && p[1] > 240 && p[2] > 240;
const yellow = (p) => p[0] > 200 && p[1] > 170 && p[2] < 120;
const picture = () => page.evaluate(() => { const e = TL.app.editor.engine, c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 5 === 0)); });
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 3) n++; return n; };

await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
if (await page.isHidden('#layer-list')) await page.click('#layers-strip');
const L1 = await page.evaluate(() => TL.app.editor.active);
// 下のレイヤー：横線 A を描いて真ん中を消しゴムで消す。別の線 C も描く（移さない）
await color('#1d1f22');
const A = await draw('1', 6, [[400, 300], [800, 300]]);
await draw('e', 30, [[600, 270], [600, 330]]);
const C = await draw('1', 6, [[400, 500], [800, 500]]);
// 上のレイヤー：黄色の太い線（A の消した場所の上を通る）
await page.click('#layer-add');
const L2 = await page.evaluate(() => TL.app.editor.active);
await color('#f2c94c');
await draw('1', 40, [[600, 380], [600, 440]]);
await draw('1', 40, [[560, 400], [640, 400]]);
check('下ごしらえ：A の消した場所は白い', white(await at(600, 300)) && dark(await at(450, 300)));
const before = await picture();

// A を選んで、一覧から上のレイヤーへ移す
await page.keyboard.press('s');
await click(450, 300);
check('A を選んだ', await page.evaluate((A) => { const s = TL.app.editor.view.sel.ids; return s.length === 1 && s[0] === A; }, A));
check('操作バーに「別のレイヤーへ」がある', await page.isVisible('#sel-move'));
await page.click('#sel-move');
const items = await page.$$eval('#sel-menu .sel-menu-item', (els) => els.map((b) => ({ name: b.querySelector('.sel-menu-name').textContent, here: !!b.querySelector('.sel-menu-here'), disabled: b.disabled })));
check('一覧に、上から順にレイヤーが並ぶ', items.length === 2 && items[1].here && items[1].disabled && !items[0].disabled, JSON.stringify(items));
await page.screenshot({ path: 'out/e2e/relayer-menu.png' });
const n0 = await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').length);
await page.click('#sel-menu .sel-menu-item:not(:disabled)');
await page.waitForTimeout(100);
const st = await page.evaluate(({ A, C, L1, L2 }) => {
  const e = TL.app.editor.engine, ev = e.events.filter((x) => x.type !== 'screen').at(-1), live = (id) => TL.Engine.liveItems(e.layers.get(id)).map((o) => o.ev);
  const sel = TL.app.editor.view.sel.ids;
  return {
    type: ev.type, moves: ev.moves.length,
    inL1: live(L1).map((v) => v.id), inL2: live(L2).map((v) => ({ id: v.id, brush: v.brush })),
    sel, selInL2: sel.every((id) => live(L2).some((v) => v.id === id)), menuHidden: document.querySelector('#sel-menu').hidden,
  };
}, { A, C, L1, L2 });
check('1件の操作として記録した', st.type === 'relayer' && (await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').length)) === n0 + 1);
check('A は下のレイヤーからなくなり、C は残る', !st.inL1.includes(A) && st.inL1.includes(C));
check('上のレイヤーのいちばん下に A と消しゴムの写しが入った', st.inL2.length === 4 && st.inL2[0].brush === 'pen' && st.inL2[1].brush === 'eraser', JSON.stringify(st.inL2));
check('移した線を選んだまま', st.sel.length === 1 && st.selInL2 && st.menuHidden);
check('消しゴムで消した部分は消えたまま', white(await at(600, 300)));
check('A の残りの部分は見えている', dark(await at(450, 300)));
check('移す先の黄色い線は削られていない', yellow(await at(600, 400)) && yellow(await at(600, 300 + 100)));
const after = await picture();
check('移しても絵の見た目は変わらない（上のレイヤーの黄色の下に入るところ以外）', diff(before, after) < before.length * 0.002, `違う画素 ${diff(before, after)}`);

// 選んだまま、続けて動かせる
await drag([[450, 300], [450, 340]]);
await page.waitForTimeout(100);
check('移したあとも、そのまま動かせる', (await page.evaluate(() => TL.app.editor.engine.events.filter((x) => x.type !== 'screen').at(-1).type)) === 'transform' && dark(await at(450, 340)) && !dark(await at(450, 300)));
const moved = await picture();

// 取り消し・やり直し
await page.keyboard.press('Escape'); await page.waitForTimeout(100);
await page.keyboard.press('Meta+z'); await page.keyboard.press('Meta+z'); await page.waitForTimeout(100);
check('取り消すと元のレイヤーに戻り、絵も元どおり', diff(before, await picture()) === 0 && (await page.evaluate((L1) => TL.Engine.liveItems(TL.app.editor.engine.layers.get(L1)).length, L1)) === 3);
await page.keyboard.press('Meta+Shift+z'); await page.keyboard.press('Meta+Shift+z'); await page.waitForTimeout(100);
check('やり直すと、移して動かしたあとに戻る', diff(moved, await picture()) === 0);

// タイムラプス：すべて／残ったものだけ とも、最後の場面は編集画面の絵と同じ
const tl = await page.evaluate(() => {
  const ed = TL.app.editor, ev = ed.engine.events, out = {};
  const px = (e) => { const c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return c.getContext('2d').getImageData(0, 0, e.width, e.height).data; };
  const ref = px(ed.engine);
  for (const mode of ['all', 'final']) {
    const t = TL.timelapse.build(ev, { mode }), r = new TL.timelapse.Renderer(t); r.seek(t.total);
    const a = px(r.engine); let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - ref[i]) > 3) n++;
    out[mode] = n;
  }
  return out;
});
check('タイムラプス（すべて）の最後は編集画面と同じ', tl.all === 0, `違う画素 ${tl.all}`);
check('タイムラプス（残ったものだけ）の最後も編集画面と同じ', tl.final === 0, `違う画素 ${tl.final}`);

// 開き直しても同じ（線から描く場合）
const reopened = await page.evaluate(async () => {
  const ed = TL.app.editor; await ed.writer.flush();
  const e = TL.Engine.replay(await TL.storage.loadEvents(ed.doc.id)), c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d'));
  return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 5 === 0));
});
check('開き直しても同じ絵', diff(moved, reopened) === 0);

// レイヤーが1つだけのときは押せない
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
await color('#1d1f22');
await draw('1', 6, [[400, 300], [800, 300]]);
await page.keyboard.press('s'); await click(450, 300);
check('レイヤーが1つだけのときは「別のレイヤーへ」を押せない', await page.$eval('#sel-move', (b) => b.disabled));

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
