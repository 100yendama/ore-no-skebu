// 拡大表示で表示をずらしたとき、描き終わっていた画像をずらして端の帯だけ描き足した画が、
// その位置で最初から描き直した画と同じになることの確認（線の縁のぼかしが、最初から描き直すときと同じ程度に揺れるのは許す）（なめらか・ざらざら・ふんわり・消しゴム・塗りつぶし）。
// あわせて、ずらしただけならその場で描き終わること（描き直しの途中の代わりの画を見せない）
//   node tests/sharp-pan-check.mjs [作品.skebu ...]   作品を渡すと、その作品でも確かめる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await browser.newPage();
await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };

// いろいろな線を並べた作品
const sample = await page.evaluate(() => {
  const ev = [{ type: 'init', t: 0, width: 800, height: 600, bg: '#ffffff', layer: { id: 'A', name: 'A' } },
    { type: 'layer-add', id: 'la', t: 1, layer: 'B', name: 'B', index: 1 }];
  let t = 2;
  const wave = (y, n = 120) => { const p = new Float32Array(n * 4); for (let i = 0; i < n; i++) { p[i * 4] = 40 + i * 6; p[i * 4 + 1] = y + Math.sin(i / 7) * 40; p[i * 4 + 2] = 1; p[i * 4 + 3] = i * 8; } return p; };
  const brushes = ['pen', 'pencil', 'soft', 'marker', 'charcoal'];
  brushes.forEach((b, i) => ev.push({ type: 'stroke', id: 's' + i, t: t++, layer: i % 2 ? 'B' : 'A', brush: b, color: ['#1d1f22', '#b3261e', '#3f8fc4', '#7fae4b', '#7b57b5'][i], size: 6 + i * 5, opacity: 0.6 + i * 0.08, taper: [30, 40], pts: wave(80 + i * 100) }));
  ev.push({ type: 'stroke', id: 'er', t: t++, layer: 'A', brush: 'eraser', color: '#000', size: 30, opacity: 1, pts: (() => { const p = new Float32Array(40 * 4); for (let i = 0; i < 40; i++) { p[i * 4] = 400 + Math.cos(i / 6) * 120; p[i * 4 + 1] = 120 + i * 10; p[i * 4 + 2] = 1; p[i * 4 + 3] = i * 8; } return p; })() });
  ev.push({ type: 'fill', id: 'f', t: t++, layer: 'B', color: '#f5c84c', opacity: 0.8, poly: new Float32Array([380, 320, 200, 200, 500, 180, 560, 420, 220, 460]), rings: [4], front: 1, dur: 0 });
  return TL.fileio.encodeEvent ? ev.map(TL.fileio.encodeEvent) : ev;
});

const run = (events, label) => page.evaluate(([events, label]) => {
  const evs = events.map(TL.fileio.decodeEvent), e = TL.Engine.replay(evs);
  const W = 900, H = 700, k = 3.3;
  const render = (sh, ox, oy) => { sh.setView({ k, ox, oy, w: W, h: H }); const c = TL.makeCanvas(W, H); const inc = sh.composite(c.getContext('2d'), e); return { c, inc }; };
  const diff = (a, b) => { const A = a.getContext('2d').getImageData(0, 0, W, H).data, B = b.getContext('2d').getImageData(0, 0, W, H).data; let n = 0, big = 0, max = 0; for (let i = 0; i < A.length; i++) { const d = Math.abs(A[i] - B[i]); if (d) n++; if (d > 2) big++; if (d > max) max = d; } return { n, big, max }; };
  const out = [];
  const base = [e.width * k * 0.25 + 0.37, e.height * k * 0.2 + 0.61]; // 小数を含む位置から
  for (const [dx, dy] of [[37, 0], [0, -53], [-120, 85], [4, 3], [-1, -1], [300, -250]]) {
    const sh = new TL.SharpLayers();
    render(sh, base[0], base[1]);
    const moved = render(sh, base[0] + dx, base[1] + dy);
    const fresh = render(new TL.SharpLayers(), base[0] + dx, base[1] + dy);
    const again = render(new TL.SharpLayers(), base[0] + dx, base[1] + dy);
    out.push({ dx, dy, inc: moved.inc, ...diff(moved.c, fresh.c), self: diff(again.c, fresh.c).n });
    if (out.at(-1).self) out.at(-1).max = 99; // 同じ描き直しが毎回同じにならないなら、比べられない
  }
  // 続けて何度もずらしても、ずれがたまらない
  const sh = new TL.SharpLayers(); let ox = base[0], oy = base[1];
  render(sh, ox, oy);
  for (let i = 0; i < 25; i++) { ox += (i % 3) * 7 - 5; oy += (i % 4) * 5 - 6; render(sh, ox, oy); }
  const fresh = render(new TL.SharpLayers(), ox, oy), last = render(sh, ox, oy);
  out.push({ dx: 'x25', dy: '', inc: false, ...diff(last.c, fresh.c) });
  return out;
}, [events, label]);

const report = (label, rows) => {
  // 線の縁のぼかしは、最初から描き直す場合でも表示位置によって揺れる（明るさが 1〜2、まれに1画素だけ大きく）。
  // その程度なら同じとみなす：違う値が全体の 0.05% 未満で、3 より大きな差は 8 個まで
  for (const r of rows)
    check(`${label}：${r.dx},${r.dy} ずらした画が、最初から描いた画と同じ`, r.big <= 8 && r.n < 900 * 700 * 4 * 0.0005 && !r.inc, `違う値 ${r.n}（3より大きい差 ${r.big}・最大 ${r.max}・同じ描き直しを2回したときの違い ${r.self}）${r.inc ? '・描き終わっていない' : ''}`);
};
report('いろいろな線', await run(sample, 'sample'));
for (const f of process.argv.slice(2)) {
  const { events } = JSON.parse(gunzipSync(readFileSync(f)));
  report(f.split('/').pop(), await run(events, f));
}
await browser.close();
process.exit(fail ? 1 : 0);
