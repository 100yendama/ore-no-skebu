// 重さの調査：線の多い作品を開いて拡大し、カーソル移動・表示移動・描画のときに時間のかかっている処理を調べる
//   node tools/perf.mjs <作品.skebu>（GPU=1 で GPU を使う設定にする。画面のない Chrome なので、GPU 側の時間は実際と違うことがある）
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const file = process.argv[2];
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: !process.env.HEADED, args: process.env.GPU ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'] : ['--enable-gpu-rasterization'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.setInputFiles('#file-import', file);
await page.waitForSelector('#editor:not([hidden])', { timeout: 60000 });
await page.waitForTimeout(3000);
const cdp = await ctx.newCDPSession(page);
// 1コマごとの所要時間（requestAnimationFrame の間隔）を集める
await page.evaluate(() => {
  window.__ft = []; let last = performance.now();
  const loop = (t) => { window.__ft.push(t - last); last = t; requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
});
const stats = async (name) => {
  const ft = await page.evaluate(() => { const a = window.__ft; window.__ft = []; return a; });
  const s = [...ft].sort((a, b) => a - b), q = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))] || 0;
  console.log(`${name.padEnd(22)} コマ ${String(ft.length).padStart(4)}  中央 ${q(0.5).toFixed(1)}ms  90% ${q(0.9).toFixed(1)}ms  最大 ${q(1).toFixed(1)}ms  33ms超 ${ft.filter((x) => x > 33).length}`);
};
const prof = async (name, fn) => {
  await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await page.evaluate(() => { window.__ft = []; });
  await cdp.send('Profiler.start');
  await fn();
  const { profile } = await cdp.send('Profiler.stop');
  await stats(name);
  // 自分の処理だけの時間（self time）の多い関数
  const self = new Map(), byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas; let total = 0;
  profile.samples.forEach((id, i) => {
    const n = byId.get(id), f = n.callFrame, key = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber + 1}`;
    self.set(key, (self.get(key) || 0) + (dt[i] || 0)); total += dt[i] || 0;
  });
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
  for (const [k, v] of top) console.log(`    ${(v / total * 100).toFixed(1).padStart(5)}%  ${k}`);
};
const st = await page.$eval('#stage', (n) => { const r = n.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const cx = st.x + st.w / 2, cy = st.y + st.h / 2;
console.log('作品', await page.evaluate(() => { const e = TL.app.editor.engine; return `${e.width}×${e.height} 線 ${e.activeStrokeCount()} 本 レイヤー ${e.order.length}`; }));

// 全体表示のまま
await prof('全体表示: カーソル移動', async () => { for (let i = 0; i < 60; i++) { await page.mouse.move(cx - 200 + i * 7, cy + Math.sin(i / 5) * 60); await page.waitForTimeout(16); } });
// 400% に拡大
await page.evaluate(() => { const v = TL.app.editor.view; v.zoomAt(4 / (v.view.s * v.dpr) * v.dpr); });
await page.waitForTimeout(2500);
console.log('倍率', await page.evaluate(() => Math.round(TL.app.editor.view.view.s * 100) + '%'));
await prof('拡大: カーソル移動', async () => { for (let i = 0; i < 60; i++) { await page.mouse.move(cx - 200 + i * 7, cy + Math.sin(i / 5) * 60); await page.waitForTimeout(16); } });
await prof('拡大: ホイールで移動', async () => { for (let i = 0; i < 30; i++) { await page.mouse.wheel(0, 40); await page.waitForTimeout(16); } await page.waitForTimeout(1500); });
await prof('拡大: 線を描く', async () => {
  await page.mouse.move(cx - 200, cy); await page.mouse.down();
  for (let i = 0; i < 80; i++) { await page.mouse.move(cx - 200 + i * 5, cy + Math.sin(i / 6) * 80); await page.waitForTimeout(16); }
  await page.mouse.up(); await page.waitForTimeout(800);
});
await prof('拡大: 描いたあと移動', async () => { for (let i = 0; i < 60; i++) { await page.mouse.move(cx + 200 - i * 7, cy + 40); await page.waitForTimeout(16); } });
await browser.close();
