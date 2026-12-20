// 手ぶれ補正の強さスライダーの確認：既定はふつう、強くするとゆらぎがはっきり減り、遅れは増えない、再読み込みしても覚えている
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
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
const label = () => page.$eval('#stabilizer-value', (e) => e.textContent);

check('既定は「ふつう」', await page.$eval('#stabilizer', (e) => e.value) === '50' && await label() === 'ふつう');

// ゆらぎを足した波を描き、線のゆらぎ（手ぶれによる余計な曲がりの合計）と、離す直前の先端の遅れを測る
let seed;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
async function draw(Y) {
  seed = 11;
  let t = Date.now() / 1000;
  const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse', timestamp: t });
  const curve = (u) => [300 + 700 * u, Y + 40 * Math.sin(u * Math.PI * 3)];
  await send('mousePressed', ...curve(0));
  const N = 200; let last;
  for (let i = 1; i <= N; i++) {
    t += 1 / 120; const u = i / N, tt = u * N / 120;
    const [x, y] = curve(u); last = [x, y];
    await send('mouseMoved', x + 4 * Math.sin(2 * Math.PI * 3 * tt) + (rnd() - 0.5) * 3, y + 4 * Math.sin(2 * Math.PI * 2.3 * tt + 1) + (rnd() - 0.5) * 3);
  }
  const lag = await page.evaluate((last) => {
    const v = TL.app.editor.view, st = v.stroke, n = st.pts.length, r = v.canvas.getBoundingClientRect();
    return Math.hypot(st.pts[n - 4] * v.view.s + v.view.x + r.left - last[0], st.pts[n - 3] * v.view.s + v.view.y + r.top - last[1]);
  }, last);
  t += 1 / 120;
  await send('mouseReleased', ...last);
  await page.waitForTimeout(50);
  const wobble = await page.evaluate(() => {
    const v = TL.app.editor.view.view, ev = TL.app.editor.engine.events.filter((e) => e.type === 'stroke').at(-1);
    const P = []; for (let i = 0; i < ev.pts.length; i += 4) P.push([ev.pts[i] * v.s, ev.pts[i + 1] * v.s]);
    // 線を 6px ごとに打ち直し、向きの変化の合計（度）を出す
    const R = [P[0]]; let need = 6;
    for (let i = 1; i < P.length; i++) {
      let [x0, y0] = P[i - 1]; const [x1, y1] = P[i]; let d = Math.hypot(x1 - x0, y1 - y0);
      while (d >= need) { x0 += (x1 - x0) * need / d; y0 += (y1 - y0) * need / d; R.push([x0, y0]); d -= need; need = 6; }
      need -= d;
    }
    let turn = 0;
    for (let i = 2; i < R.length; i++) {
      const a = Math.atan2(R[i][1] - R[i - 1][1], R[i][0] - R[i - 1][0]) - Math.atan2(R[i - 1][1] - R[i - 2][1], R[i - 1][0] - R[i - 2][0]);
      turn += Math.abs(Math.atan2(Math.sin(a), Math.cos(a)));
    }
    return turn * 180 / Math.PI;
  });
  // 元の波そのものの向きの変化を引いた残りが、手ぶれによる余計な曲がり
  const slope = Math.atan((40 * Math.PI * 3) / 700) * 180 / Math.PI;
  return { wobble: wobble - slope * 6, lag };
}
const normal = await draw(250);
await setSlider('#stabilizer', 100);
check('いちばん強くすると「最大」', await label() === '最大');
const strong = await draw(450);
await setSlider('#stabilizer', 0);
check('いちばん弱くすると「弱め」', await label() === '弱め');
const weak = await draw(650);
const fmt = (o) => `余計な曲がり ${o.wobble.toFixed(0)}度 遅れ ${o.lag.toFixed(1)}px`;
console.log(`弱め   ${fmt(weak)}\nふつう ${fmt(normal)}\n最大   ${fmt(strong)}`);
check('強くするほど線のゆらぎが減る', weak.wobble > normal.wobble && normal.wobble > strong.wobble);
check('最大では弱めの3割以下までゆらぎが減る', strong.wobble < weak.wobble * 0.3, `（${Math.round(100 * strong.wobble / weak.wobble)}%）`);
check('強くしても線の先の遅れは増えない', strong.lag < weak.lag + 1 && normal.lag < weak.lag + 1);

// 最大のとき：描いている途中の表示と、離したあとの線が一致する（ペンと消しゴム）
await setSlider('#stabilizer', 100); await setSlider('#opacity', 100); await setSlider('#size', 60);
for (const [name, key] of [['ペン', '1'], ['消しゴム', 'e']]) {
  await page.keyboard.press(key);
  const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' });
  const at = (i) => [300 + i * 5, 450 + 60 * Math.sin(i / 12) + 4 * Math.sin(i / 2)];
  await send('mousePressed', ...at(0));
  for (let i = 1; i <= 140; i++) await send('mouseMoved', ...at(i));
  for (let i = 0; i < 60; i++) await send('mouseMoved', ...at(140)); // 1段目の遅れを追いつかせる
  await page.waitForTimeout(150);
  const grab = (live) => page.evaluate((live) => {
    const ed = TL.app.editor, v = ed.view, c = TL.makeCanvas(ed.engine.width, ed.engine.height), x = c.getContext('2d');
    ed.engine.composite(x, live ? { pending: v._pending() } : {});
    return Array.from(x.getImageData(0, 0, c.width, c.height).data.filter((_, i) => i % 4 === 0));
  }, live);
  const a = await grab(true);
  await send('mouseReleased', ...at(140));
  await page.waitForTimeout(100);
  const b = await grab(false);
  // 終点の丸い先端は、離した瞬間に最後の点が届いて描き足されるので比べない（描くところの位置によっては、先端の半分ほどが離したときに出る）
  const [W, ex, ey, er] = await page.evaluate(() => { const e = TL.app.editor.engine, ev = e.events.filter((x) => x.type === 'stroke').at(-1), n = ev.pts.length; return [e.width, ev.pts[n - 4], ev.pts[n - 3], ev.size / 2 + 2]; });
  let diff = 0, ink = 0, big = 0; for (let i = 0; i < a.length; i++) { if (b[i] < 128) ink++; if (Math.abs(a[i] - b[i]) > 40) { diff++; if (Math.abs(a[i] - b[i]) > 80 && Math.hypot((i % W) + 0.5 - ex, Math.floor(i / W) + 0.5 - ey) > er) big++; } }
  // 区間ごとに塗るので縁がわずかに濃く重なる（taper-check と同じ）。終点の先端のほかに大きな差はないはず
  check(`最大でも描画中の表示と確定した線が一致（${name}）`, diff < ink * 0.03 && big <= 5, `（差のある画素 ${diff} / 線の画素 ${ink}、大きな差 ${big}）`);
}
await page.screenshot({ path: 'out/e2e/stabilizer-strength.png' });

// 消しゴムでも使える。選択・移動の道具では触れない
await page.keyboard.press('e');
check('消しゴムでも変えられる', !(await page.$eval('#stabilizer', (e) => e.disabled)));
await page.keyboard.press('s');
check('選択の道具のときは触れない', await page.$eval('#stabilizer', (e) => e.disabled));
await page.keyboard.press('1');

// 再読み込みしても覚えている
await setSlider('#stabilizer', 80);
await page.reload();
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
check('再読み込みしても強さを覚えている', await page.$eval('#stabilizer', (e) => e.value) === '80' && await label() === '強め');

check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
console.log(fail ? `${fail} 件失敗` : 'すべて ok');
process.exit(fail ? 1 : 0);
