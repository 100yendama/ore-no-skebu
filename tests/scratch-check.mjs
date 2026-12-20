// 試し書きの確認：見本の線を押すと開き、いまの設定で描けて（直線・円・塗りつぶしも）、作品には何も残らないか
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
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
const setSlider = (sel, v) => page.$eval(sel, (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, v);
const docEvents = () => page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);
const nStrokes = () => page.evaluate(() => TL.app.editor.scratch.strokes.length);
const isOpen = () => page.evaluate(() => TL.app.editor.scratch.isOpen);
const inked = () => page.evaluate(() => {
  const c = TL.app.editor.scratch.ink, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 64) n++; return n;
});
const send = (type, x, y, buttons = 1) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: (buttons || type === 'mouseReleased') ? 'left' : 'none', buttons, clickCount: 1, pointerType: 'mouse' });

await page.keyboard.press('1');
await setSlider('#opacity', 100); await setSlider('#size', 60); await setSlider('#taper-in', 50); await setSlider('#taper-out', 50);
const ev0 = await docEvents();

// 選択の道具のときに開いても、ペンに持ち替わる
await page.keyboard.press('s');
await page.click('#btn-scratch');
check('見本の線を押すと試し書きが開く', await isOpen() && await page.$eval('#btn-scratch', (b) => b.getAttribute('aria-expanded')) === 'true');
check('選択の道具のときに開くとペンに持ち替わる', await page.evaluate(() => TL.app.editor.tool.id) === 'pen');
await page.screenshot({ path: 'out/e2e/scratch-open.png', clip: { x: 0, y: 40, width: 560, height: 420 } });

const box = await page.$eval('#scratch-canvas', (c) => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const rail = await page.$eval('.rail', (r) => r.getBoundingClientRect().right);
check('道具欄の横に開く', box.x > rail && box.x < rail + 40, JSON.stringify(box));

// 描く
const y1 = box.y + box.h * 0.35;
await send('mousePressed', box.x + 30, y1);
for (let x = box.x + 40; x <= box.x + box.w - 30; x += 8) await send('mouseMoved', x, y1);
for (let i = 0; i < 15; i++) await send('mouseMoved', box.x + box.w - 30, y1);
await send('mouseReleased', box.x + box.w - 30, y1, 0);
await page.waitForTimeout(100);
check('試し書きに線が描ける', await nStrokes() === 1 && await inked() > 500, `（塗られた画素 ${await inked()}）`);
check('作品には何も残らない', await docEvents() === ev0);
const st = await page.evaluate(() => {
  const ed = TL.app.editor, s = ed.scratch.strokes[0], k = ed.view.view.s * devicePixelRatio;
  return { size: s.size, want: ed.tool.size * k, taper: s.taper, wantT: ed.tool.taper.map((v) => v * k), brush: s.brush };
});
check('線の大きさはいまの表示倍率でキャンバスに描いたときと同じ', Math.abs(st.size - st.want) < 1e-6 && Math.abs(st.taper[0] - st.wantT[0]) < 1e-6 && st.brush === 'pen', JSON.stringify(st));

// 開いたまま太さを変えられる（道具欄を押しても閉じない）
await page.click('#size');
check('道具欄を押しても閉じない', await isOpen());

// ⌘Z は試し書きの取り消し
await page.keyboard.press('Meta+z');
check('⌘Z で試し書きの線を取り消す', await nStrokes() === 0 && await inked() === 0);
check('作品の取り消しにはならない', await docEvents() === ev0);
await page.keyboard.press('Meta+Shift+z');
check('⇧⌘Z でやり直す', await nStrokes() === 1);

// Shift を押しながら動かすだけで描ける
const y2 = box.y + box.h * 0.7;
await send('mouseMoved', box.x + 30, y2, 0);
await page.keyboard.down('Shift');
for (let x = box.x + 40; x <= box.x + box.w - 30; x += 8) await send('mouseMoved', x, y2, 0);
await page.keyboard.up('Shift');
await page.waitForTimeout(100);
check('Shift を押しながら動かすと描ける', await nStrokes() === 2);
check('Shift で描いても作品には残らない', await docEvents() === ev0);

// 消しゴム
const before = await inked();
await page.keyboard.press('e');
await send('mousePressed', box.x + box.w / 2, box.y + 10);
for (let y = box.y + 20; y <= box.y + box.h - 10; y += 6) await send('mouseMoved', box.x + box.w / 2, y);
await send('mouseReleased', box.x + box.w / 2, box.y + box.h - 10, 0);
await page.waitForTimeout(100);
check('消しゴムで消せる', await inked() < before, `（${before} → ${await inked()}）`);
await page.keyboard.press('1');

await page.screenshot({ path: 'out/e2e/scratch-drawn.png', clip: { x: 0, y: 40, width: 560, height: 420 } });

// 全部消す（取り消せる）
await page.click('#scratch-clear');
check('全部消す', await nStrokes() === 0 && await inked() === 0);
await page.keyboard.press('Meta+z');
check('全部消すも ⌘Z で戻せる', await nStrokes() === 3);

// Esc で閉じる。開き直すと前の試し書きが残っている
await page.keyboard.press('Escape');
check('Esc で閉じる', !(await isOpen()) && await page.$eval('#btn-scratch', (b) => b.getAttribute('aria-expanded')) === 'false');
await page.click('#btn-scratch');
check('開き直すと前の試し書きが残っている', await isOpen() && await nStrokes() === 3);

// キャンバスを押すと閉じるだけで、点は描かない
await page.mouse.click(1000, 600);
await page.waitForTimeout(100);
check('キャンバスを押すと閉じる', !(await isOpen()));
check('閉じるために押したところに点を描かない', await docEvents() === ev0);
await page.mouse.click(1000, 600);
await page.waitForTimeout(100);
check('閉じたあとはキャンバスにふつうに描ける', await docEvents() === ev0 + 1);

// 閉じるボタン
await page.click('#btn-scratch');
await page.click('#scratch-close');
check('閉じるボタンで閉じる', !(await isOpen()));

// 直線・円・塗りつぶしも試せる（キャンバスと同じ操作。作品には残らない）
const evA = await docEvents();
const last = () => page.evaluate(() => { const s = TL.app.editor.scratch.strokes.at(-1); return s && { poly: !!s.poly, n: s.pts ? s.pts.length / 4 : 0, pts: s.pts ? [...s.pts] : null, taper: s.taper || null }; });
const sc = (fx, fy) => [box.x + box.w * fx, box.y + box.h * fy];
const click2 = async (x, y) => { await send('mousePressed', x, y); await send('mouseReleased', x, y, 0); await page.waitForTimeout(40); };
await page.keyboard.press('l');
await page.click('#btn-scratch'); await page.click('#scratch-clear');
check('直線の道具のまま開く', await isOpen() && await page.evaluate(() => TL.app.editor.tool.id) === 'line');
{ // 押したまま動かす。ほぼ横はまっすぐ横にそろう
  const [ax, ay] = sc(0.15, 0.3), [bx] = sc(0.85, 0.3);
  await send('mousePressed', ax, ay);
  for (let i = 1; i <= 10; i++) await send('mouseMoved', ax + (bx - ax) * i / 10, ay + 3 * i / 10);
  await send('mouseReleased', bx, ay + 3, 0); await page.waitForTimeout(60);
  const L = await last(), ys = L ? L.pts.filter((_, i) => i % 4 === 1) : [];
  check('試し書きに直線を引ける（ほぼ横はまっすぐ横）', await nStrokes() === 1 && !L.poly && Math.max(...ys) - Math.min(...ys) < 1e-3 && L.taper, JSON.stringify({ n: L?.n, dy: Math.max(...ys) - Math.min(...ys) }));
}
{ // 2か所のクリック
  const [ax, ay] = sc(0.2, 0.5), [bx, by] = sc(0.6, 0.8);
  await click2(ax, ay);
  check('1か所目のクリックではまだ引かない', await nStrokes() === 1);
  await send('mouseMoved', (ax + bx) / 2, (ay + by) / 2, 0);
  await click2(bx, by);
  check('2か所のクリックで直線を引ける', await nStrokes() === 2);
  await click2(ax, ay);
  await page.keyboard.press('Escape');
  check('引いている途中の Esc はやめるだけで、試し書きは閉じない', await isOpen() && await nStrokes() === 2 && !(await page.evaluate(() => TL.app.editor.scratch.shape)));
}
{ // Shift を押したところから離したところまで引く（Shift でそろえない）
  const [ax, ay] = sc(0.1, 0.9), [bx, by] = sc(0.5, 0.6);
  await send('mouseMoved', ax, ay, 0);
  await page.keyboard.down('Shift');
  for (let i = 1; i <= 10; i++) await send('mouseMoved', ax + (bx - ax) * i / 10, ay + (by - ay) * i / 10, 0);
  await page.keyboard.up('Shift'); await page.waitForTimeout(60);
  const L = await last(), r = await page.evaluate(() => TL.app.editor.scratch.dpr), p = L.pts;
  const ang = Math.atan2(p.at(-3) - p[1], p.at(-4) - p[0]) * 180 / Math.PI;
  check('Shift を押しながら動かすと直線を引ける（45° にそろえない）', await nStrokes() === 3 && Math.abs(Math.abs(ang) - 45) > 3, `${ang.toFixed(1)}°`);
}
await page.click('#scratch-clear');
await page.keyboard.press('o');
check('円の道具に持ち替えても閉じない', await isOpen());
{ // まん丸に近い円は丸にそろい、閉じた輪になる。入り抜きは付かない
  const [ax, ay] = sc(0.3, 0.15), [bx, by] = [ax + box.h * 0.7, ay + box.h * 0.7 + 4];
  await send('mousePressed', ax, ay);
  for (let i = 1; i <= 10; i++) await send('mouseMoved', ax + (bx - ax) * i / 10, ay + (by - ay) * i / 10);
  await send('mouseReleased', bx, by, 0); await page.waitForTimeout(60);
  const L = await last(), p = L.pts;
  check('試し書きに円を引ける（閉じた輪・入り抜きなし）', await nStrokes() === 1 && Math.hypot(p[0] - p.at(-4), p[1] - p.at(-3)) < 1e-3 && !L.taper);
}
// 塗りつぶし：円の中を押すと中だけ塗る
await page.keyboard.press('f');
{
  const [cx, cy] = sc(0.3, 0.15).map((v, i) => v + box.h * 0.35 + (i ? 2 : 0));
  const px = (x, y) => page.evaluate(([x, y]) => { const S = TL.app.editor.scratch, r = S.canvas.getBoundingClientRect(); return [...S.ink.getContext('2d').getImageData(Math.round((x - r.left) * S.dpr), Math.round((y - r.top) * S.dpr), 1, 1).data]; }, [x, y]);
  await send('mousePressed', cx, cy);
  const guide = await page.evaluate(() => !!TL.app.editor.scratch.fill);
  await page.waitForTimeout(60);
  await page.screenshot({ path: 'out/e2e/scratch-fill.png', clip: { x: box.x - 20, y: box.y - 50, width: box.w + 40, height: box.h + 70 } });
  await send('mouseReleased', cx, cy, 0); await page.waitForTimeout(60);
  const L = await last(), inside = await px(cx, cy), outside = await px(...sc(0.9, 0.85));
  check('試し書きで塗りつぶせる（囲んだ中だけ）', guide && await nStrokes() === 2 && L.poly && inside[3] > 200 && outside[3] === 0, JSON.stringify({ inside, outside }));
  check('塗りつぶしの道具のまま', await page.evaluate(() => TL.app.editor.tool.id) === 'fill');
  await page.keyboard.press('Meta+z');
  check('塗りつぶしも ⌘Z で取り消せる', await nStrokes() === 1 && (await px(cx, cy))[3] === 0);
  await page.keyboard.press('Meta+Shift+z');
}
check('直線・円・塗りつぶしを試しても作品には残らない', await docEvents() === evA);
// 閉じてから塗りつぶしの道具で開いても、ペンに持ち替わらない
await page.click('#scratch-close'); await page.click('#btn-scratch');
check('塗りつぶしの道具で開くと、塗りつぶしのまま', await page.evaluate(() => TL.app.editor.tool.id) === 'fill');
await page.click('#scratch-close');
// 画面全体のタイムラプスに、試し書きの円と塗りが映る（塗りは押したところから広がる）
const rec = await page.evaluate(() => {
  const ev = TL.app.editor.engine.events, ops = ev.filter((e) => e.type === 'screen' && e.k === 'scratch').map((e) => e.op);
  const tl = TL.timelapse.build(ev, { screen: true });
  const S = new TL.screen.Script(tl, { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: TL.screen.measure() });
  const P = new TL.screen.Painter(S), r = new TL.timelapse.Renderer(tl), c = TL.makeCanvas(1400, 900);
  const fills = S.targets.filter((t) => t.kind === 'sdraw' && t.s.poly), f = fills.at(-1);
  const ink = (cv) => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++; return n; };
  P.frame(c, f.start + 1, r); const a = ink(P.sTmp);
  P.frame(c, f.start + (f.end - f.start) * 0.5, r); const b = ink(P.sTmp);
  P.frame(c, f.end - 1, r); const d = ink(P.sTmp); // 直後に ⌘Z で取り消していて、終わった瞬間はそちらと重なることがあるので、終わる直前で見る
  return { fill: ops.filter((o) => o === 'fill').length, dur: f.end - f.start, a, b, d };
});
check('試し書きの塗りつぶしが記録され、画面全体のタイムラプスで広がって映る', rec.fill === 1 && rec.dur > 0 && rec.a < rec.b && rec.b < rec.d, JSON.stringify(rec));

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `${fail} 件失敗` : 'すべて ok');
process.exit(fail ? 1 : 0);
