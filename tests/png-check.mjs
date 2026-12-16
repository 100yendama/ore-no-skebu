// PNGで保存：背景あり／背景を透明に を選べて、書き出したファイルの中身がそのとおりか
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { PNG } = createRequire(import.meta.url)('pngjs');
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.click('#new-papers .choice:nth-child(2)'); // 白以外の紙にして、背景の有無を見分けやすくする
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };

// 真ん中に太い線を1本
await page.keyboard.press('1');
await page.$eval('#size', (el) => { el.value = 70; el.dispatchEvent(new Event('input', { bubbles: true })); });
await page.$eval('#opacity', (el) => { el.value = 100; el.dispatchEvent(new Event('input', { bubbles: true })); });
const st = await page.locator('#stage').boundingBox();
const cx = st.x + st.width / 2, cy = st.y + st.height / 2;
await page.mouse.move(cx - 100, cy); await page.mouse.down();
for (let i = 1; i <= 20; i++) await page.mouse.move(cx - 100 + i * 10, cy);
await page.mouse.up(); await page.waitForTimeout(150);
const info = await page.evaluate(() => { const e = TL.app.editor.engine; return { bg: e.bg, w: e.width, h: e.height }; });
const [mx, my] = await page.evaluate(([x, y]) => TL.app.editor.view.toDoc(x, y), [cx, cy]);

await page.click('#btn-export-png');
check('保存ボタンで選ぶ画面が開く', await page.isVisible('#dlg-png'));
const pv = await page.evaluate(() => ['#png-pv-bg', '#png-pv-clear'].map((s) => { const c = document.querySelector(s); return c.getContext('2d').getImageData(0, 0, 1, 1).data[3]; }));
check('見本：背景ありは隅が不透明、透明は隅が透明', pv[0] === 255 && pv[1] === 0, pv.join(' / '));

const thumbBg = () => page.evaluate(() => getComputedStyle(document.querySelector('#png-pv-clear')).backgroundColor);
const bgs = {};
for (const k of ['white', 'gray', 'black', 'checker']) { await page.click(`.png-bg[data-bg=${k}]`); bgs[k] = await thumbBg(); }
check('透明の見本の背景を白・グレー・黒に変えられる', bgs.white === 'rgb(255, 255, 255)' && bgs.gray === 'rgb(128, 128, 128)' && bgs.black === 'rgb(0, 0, 0)', JSON.stringify(bgs));
check('見本の背景を変えても画面は開いたまま', await page.isVisible('#dlg-png'));
check('押した背景のボタンが選択状態になる', (await page.getAttribute('.png-bg[data-bg=checker]', 'aria-pressed')) === 'true' && (await page.getAttribute('.png-bg[data-bg=black]', 'aria-pressed')) === 'false');
await page.click('.png-bg[data-bg=black]');
const save = async (value) => {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(`#dlg-png button[value=${value}]`)]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), png: PNG.sync.read(readFileSync(path)) };
};
const px = (png, x, y) => { const i = (Math.round(y) * png.width + Math.round(x)) * 4; return Array.from(png.data.subarray(i, i + 4)); };
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

const a = await save('bg');
check('背景あり：隅が紙の色で不透明', px(a.png, 2, 2).join() === [...hex(info.bg), 255].join(), `${px(a.png, 2, 2)} 紙 ${info.bg}`);
check('背景あり：線の色が入っている', px(a.png, mx, my)[3] === 255 && px(a.png, mx, my).slice(0, 3).join() !== hex(info.bg).join(), String(px(a.png, mx, my)));
check('背景あり：ファイル名は作品名のまま', !a.name.includes('透明'), a.name);
check('保存後は画面が閉じる', !(await page.isVisible('#dlg-png')));

await page.click('#btn-export-png');
const b = await save('clear');
check('透明：隅が透明', px(b.png, 2, 2)[3] === 0, String(px(b.png, 2, 2)));
check('透明：線は不透明で残る', px(b.png, mx, my)[3] === 255 && px(b.png, mx, my).slice(0, 3).join() === px(a.png, mx, my).slice(0, 3).join(), String(px(b.png, mx, my)));
check('透明：ファイル名でわかる', b.name.includes('背景透明'), b.name);
check('大きさは作品と同じ', b.png.width === info.w && b.png.height === info.h, `${b.png.width}×${b.png.height}`);

let downloaded = false;
page.on('download', () => { downloaded = true; });
await page.click('#btn-export-png');
await page.click('#dlg-png button[value=cancel]');
await page.waitForTimeout(300);
check('やめるを押すと保存しない', !downloaded && !(await page.isVisible('#dlg-png')));
await page.click('#btn-export-png');
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
check('Esc でも保存しない', !downloaded && !(await page.isVisible('#dlg-png')));

// 大きさの指定
await page.click('#btn-export-png');
check('開いたときは「そのまま」', await page.getAttribute('#png-scales [data-k="1"]', 'aria-pressed') === 'true' && +(await page.inputValue('#png-w')) === info.w);
await page.click('#png-scales [data-k="3"]');
check('倍率を押すと画素数が変わる', +(await page.inputValue('#png-w')) === info.w * 3 && +(await page.inputValue('#png-h')) === info.h * 3);
const big = (await save('bg')).png;
check('3倍：ファイルの大きさが3倍', big.width === info.w * 3 && big.height === info.h * 3, `${big.width}×${big.height}`);
check('3倍：線と紙の色が同じ場所にある', px(big, mx * 3, my * 3).join() === px(a.png, mx, my).join() && px(big, 6, 6).join() === px(a.png, 2, 2).join());
// 縁のぼけ幅：線を縦に横切り、紙でも線でもない中間の色の画素を数える。引き伸ばしなら倍率の分だけ増える
const edge = (png, x, y, r) => { let n = 0; const p0 = px(png, x, y), q = hex(info.bg); for (let i = -r; i <= r; i++) { const c = px(png, x, y + i); if (Math.abs(c[0] - p0[0]) > 12 && Math.abs(c[0] - q[0]) > 12) n++; } return n; };
check('3倍：縁がぼやけない', edge(big, Math.round(mx * 3), Math.round(my * 3), 200) <= 4, `中間の画素 ${edge(a.png, Math.round(mx), Math.round(my), 70)} → ${edge(big, Math.round(mx * 3), Math.round(my * 3), 200)}`);
await page.click('#btn-export-png');
await page.fill('#png-h', '500');
const small = [Math.round(info.w * 500 / info.h), 500];
check('縦を入れると横が決まる', +(await page.inputValue('#png-w')) === small[0], await page.inputValue('#png-w'));
await page.keyboard.press('Enter');
check('大きさの欄で Enter を押しても保存されない', await page.isVisible('#dlg-png'));
const sm = (await save('clear')).png;
check('小さくもできる（透明のまま）', sm.width === small[0] && sm.height === small[1] && px(sm, 2, 2)[3] === 0, `${sm.width}×${sm.height}`);
await page.click('#btn-export-png');
await page.fill('#png-w', '99999999'); await page.keyboard.press('Enter');
const cap = [+(await page.inputValue('#png-w')), +(await page.inputValue('#png-h'))];
check('大きすぎる数字は上限に直る', cap[0] <= 16000 && cap[1] <= 16000 && cap[0] * cap[1] <= 1.001e8, cap.join('×'));
await page.keyboard.press('Escape');
// いろいろな線で、大きく描いてから縮めた絵が元の絵と合うか（紙目・ふんわり・塗り・消しゴム・レイヤーの濃さ・四角の継ぎ目）
const cmp = await page.evaluate(async () => {
  const ed = TL.app.editor, e = ed.engine, W = e.width, H = e.height;
  const mk = (brush, color, size, y, o = {}) => { const n = 120, pts = new Float32Array(n * 4); for (let i = 0; i < n; i++) { pts[i * 4] = W * (0.1 + 0.8 * i / n); pts[i * 4 + 1] = y + 60 * Math.sin(i / 9); pts[i * 4 + 2] = 1; pts[i * 4 + 3] = i * 8; } ed.commit({ type: 'stroke', id: TL.uid(), t: Date.now(), layer: ed.active, brush, color, size, opacity: 0.9, pts, ...o }); };
  mk('pen', '#1d1f22', 30, H * 0.2, { taper: [80, 120] }); mk('pencil', '#b3261e', 40, H * 0.35); mk('soft', '#3f8fc4', 90, H * 0.6);
  const r = [W * .2, H * .7, W * .8, H * .7, W * .8, H * .9, W * .2, H * .9];
  ed.commit({ type: 'fill', id: TL.uid(), t: Date.now(), layer: ed.active, color: '#f5c84c', opacity: 1, poly: new Float32Array([W / 2, H * .8, ...r]), rings: [4], front: 1, dur: 400 });
  mk('eraser', '#000000', 24, H * 0.36, { opacity: 1 });
  ed.layerProps(ed.active, { opacity: 0.8 });
  const c = await e.renderAt(W * 2, H * 2), one = await e.renderAt(W, H);
  const d = TL.makeCanvas(W, H), dc = d.getContext('2d'); dc.imageSmoothingQuality = 'high'; dc.drawImage(c, 0, 0, W, H);
  const p = one.getContext('2d').getImageData(0, 0, W, H).data, q = dc.getImageData(0, 0, W, H).data;
  let s = 0, n = 0; for (let i = 0; i < p.length; i++) { const x = Math.abs(p[i] - q[i]); s += x; if (x > 40) n++; }
  // 継ぎ目：1024 ごとの境目で、隣の列との差がほかの場所より大きくないか
  const g = c.getContext('2d').getImageData(0, 0, W * 2, H * 2).data, col = (x) => { let t = 0; for (let y = 0; y < H * 2; y++) { const i = (y * W * 2 + x) * 4; t += Math.abs(g[i] - g[i - 4]); } return t / (H * 2); };
  return { mean: s / p.length, rate: n / p.length, seam: col(1024), near: Math.max(col(1020), col(1028), col(1016)) };
});
check('大きく描いて縮めると元の絵と合う', cmp.mean < 0.6 && cmp.rate < 0.004, `平均の差 ${cmp.mean.toFixed(3)} / 大きく違う画素 ${(cmp.rate * 100).toFixed(3)}%`);
check('分けて描いた継ぎ目が見えない', cmp.seam < cmp.near * 1.5 + 0.3, `${cmp.seam.toFixed(2)} / ${cmp.near.toFixed(2)}`);

await page.click('#btn-export-png');
await page.click('.png-bg[data-bg=gray]');
await page.screenshot({ path: 'out/e2e/png-dialog.png' });
await page.keyboard.press('Escape');
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
