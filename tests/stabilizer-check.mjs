// 手ぶれ補正の確認：理想の曲線にガタつきを足したマウス入力を送り、記録された線のずれを測る
//   ずれ：記録点から理想の曲線までの距離の二乗平均（画面 px）。小さいほどなめらか
//   遅れ：ペンを離す直前、線の先端がカーソルからどれだけ遅れていたか（画面 px）
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const cdp = await ctx.newCDPSession(page);
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
await page.keyboard.press('1'); // なめらか

let seed = 7;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());
const ideal = (u) => [350 + 700 * u, 0 + 80 * Math.sin(u * Math.PI * 3)]; // u: 0..1
const results = [];
// 引数で補正の値を試せる：node tests/stabilizer-check.mjs '[{"FMIN":1,"BETA":0.02,"DCUT":1}, ...]'
const configs = process.argv[2] ? JSON.parse(process.argv[2]) : [null];
for (const cfg of configs) {
if (cfg) { await page.evaluate((c) => Object.assign(TL.CanvasView.STABILIZER, c), cfg); console.log('--', JSON.stringify(cfg)); }
seed = 7;
let row = 0;
for (const [label, speed] of [['ゆっくり', 80], ['ふつう', 300], ['速い', 1000]]) {
  const Y0 = 200 + row++ * 220;
  const curve = (u) => { const [x, y] = ideal(u); return [x, Y0 + y]; };
  // 曲線の長さをおおよそ求め、120Hz で speed px/s になるよう刻む
  let L = 0; for (let i = 1; i <= 1000; i++) { const a = curve((i - 1) / 1000), b = curve(i / 1000); L += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const steps = Math.ceil((L / speed) * 120);
  let t = Date.now() / 1000;
  const send = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse', timestamp: t });
  const [sx, sy] = curve(0);
  await send('mousePressed', sx, sy);
  let last;
  for (let i = 1; i <= steps; i++) {
    t += 1 / 120;
    const [x, y] = curve(i / steps);
    last = [x, y];
    await send('mouseMoved', x + gauss() * 1.5, y + gauss() * 1.5);
  }
  const tip = await page.evaluate(() => { const st = TL.app.editor.view.stroke; const n = st.pts.length; return [st.pts[n - 4], st.pts[n - 3]]; });
  t += 1 / 120;
  await send('mouseReleased', last[0], last[1]);
  await page.waitForTimeout(50);
  const m = await page.evaluate(([tip, last]) => {
    const v = TL.app.editor.view, ev = TL.app.editor.engine.events.filter((e) => e.type === 'stroke').at(-1);
    const r = v.canvas.getBoundingClientRect();
    const toScreen = (x, y) => [x * v.view.s + v.view.x + r.left, y * v.view.s + v.view.y + r.top];
    const pts = []; for (let i = 0; i < ev.pts.length; i += 4) pts.push(toScreen(ev.pts[i], ev.pts[i + 1]));
    const ts = toScreen(tip[0], tip[1]);
    return { pts, lag: Math.hypot(ts[0] - last[0], ts[1] - last[1]), pressure: ev.pts[2], size: ev.size };
  }, [tip, last]);
  // 理想の曲線までの距離
  const dense = []; for (let i = 0; i <= 4000; i++) dense.push(curve(i / 4000));
  let se = 0;
  for (const [x, y] of m.pts) { let best = Infinity; for (const [a, b] of dense) { const d = (a - x) ** 2 + (b - y) ** 2; if (d < best) best = d; } se += best; }
  const rms = Math.sqrt(se / m.pts.length);
  results.push({ label, speed, rms, lag: m.lag, n: m.pts.length, pressure: m.pressure });
  results.at(-1).cfg = cfg;
  console.log(`${label.padEnd(5)} ${String(speed).padStart(4)}px/s  ずれ ${rms.toFixed(2)}px  遅れ ${m.lag.toFixed(1)}px  点 ${m.pts.length}  筆圧 ${m.pressure}`);
}
}
console.log('入力そのもののガタつき：各点 ±1.5px（標準偏差）');
await page.screenshot({ path: 'out/e2e/stabilizer.png' });
if (errors.length) console.log('errors', errors);
await browser.close();
