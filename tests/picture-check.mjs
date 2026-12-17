// 絵の控えの確認：描き上がった絵を控えておき、次に開くときは線を描き直さずにすぐ開く。
// 控えが古いときは線から描き、どちらでも同じ絵になる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.setDefaultTimeout(120000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message + ' @ ' + (e.stack || '').split('\n').slice(1, 4).join(' / ')));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const url = pathToFileURL(process.cwd() + '/app/index.html').href;
await page.goto(url);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new');
await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);

// 線 400 本（取り消し・レイヤーも混ぜる）
await page.evaluate(() => {
  const e = TL.app.editor; let t = Date.now() - 2e6;
  const W = e.engine.width, H = e.engine.height;
  const line = (layer, i) => {
    const pts = []; const x0 = Math.random() * W, y0 = Math.random() * H;
    for (let j = 0; j < 50; j++) pts.push(x0 + j * 3, y0 + Math.sin(j / 5) * 20, 1, j * 8);
    e.commit({ type: 'stroke', id: TL.uid(), t: (t += 1500), layer, brush: ['pencil', 'pen', 'soft'][i % 3], color: ['#335577', '#cc4422', '#22aa66'][i % 3], size: 4 + (i % 25), opacity: 0.6 + (i % 4) * 0.1, pts: new Float32Array(pts), taper: [0, 0] });
  };
  for (let i = 0; i < 200; i++) { line(e.active, i); if (i % 5 === 4) e.undo(); }
  const L2 = TL.uid();
  e.commit({ type: 'layer-add', id: TL.uid(), t: (t += 500), layer: L2, name: 'レイヤー 2', index: 1 });
  e.active = L2;
  for (let i = 0; i < 200; i++) line(L2, i);
});
const docId = await page.evaluate(() => TL.app.editor.doc.id);
await page.evaluate(() => TL.app.editor.writer.flush());
await page.waitForTimeout(2600); // 手が止まってから控えを保存する
const saved = await page.evaluate(async (id) => { for (let i = 0; i < 100 && !TL.app.editor._picSaving; i++) await new Promise((r) => setTimeout(r, 100)); await TL.app.editor._picSaving; const p = await TL.storage.getPicture(id); const ev = await TL.storage.loadEvents(id); return { has: !!p, marks: p?.marks, n: ev.filter((x) => x.type !== 'screen').length, layers: p ? Object.keys(p.layers).length : 0 }; }, docId);
check('手が止まると絵の控えを保存する', saved.has && saved.marks === saved.n && saved.layers === 2, JSON.stringify(saved));

// 線から描いた絵（くらべる元）
const px = () => page.evaluate(() => { const e = TL.app.editor.engine, c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 7 === 0)); });
const diffTo = (a, b) => { let n = 0, max = 0; for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > 3) n++; max = Math.max(max, d); } return { n, max }; };
const ref = await page.evaluate(async (id) => { const ev = await TL.storage.loadEvents(id); const e = TL.Engine.replay(ev), c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 7 === 0)); }, docId);

// 開き直す（線を描き直したかどうかを見張る）
const spy = () => page.evaluate(() => { window.__drawn = 0; const f = TL.brushes.drawStroke; TL.brushes.drawStroke = function (...a) { if (a[0].width >= 1000) window.__drawn++; return f.apply(this, a); }; });
const reopen = async () => {
  await page.click('#btn-back');
  await page.waitForSelector('#gallery:not([hidden])');
  await spy();
  return page.evaluate(async (id) => { const t0 = performance.now(); await TL.app.editor.open(id); return { ms: performance.now() - t0, drawn: window.__drawn }; }, docId);
};
let r = await reopen();
check('控えが最新なら、線を描き直さずに開く', r.drawn === 0, `${r.ms.toFixed(0)} ms・描いた線 ${r.drawn}本`);
let d = diffTo(await px(), ref);
check('控えから開いた絵は、線から描いた絵と同じ', d.n === 0, JSON.stringify(d));

// 控えから開いたあとも、取り消し・描き足しがふつうに効く
await page.evaluate(() => { const e = TL.app.editor; e.undo(); e.undo(); });
const afterUndo = await px();
const refUndo = await page.evaluate(() => { const e = TL.Engine.replay(TL.app.editor.engine.events), c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 7 === 0)); });
d = diffTo(afterUndo, refUndo);
check('控えから開いたあとの取り消しも、線から描いた絵と同じ', d.n === 0, JSON.stringify(d));

// ズームなど画面の記録だけが増えても、控えはそのまま使える
await page.waitForTimeout(2600);
await page.evaluate(() => { const v = TL.app.editor.view; v.zoomAt(2 / v.view.s); });
await page.waitForTimeout(400);
r = await reopen();
check('ズームしただけなら、控えをそのまま使う', r.drawn === 0, `描いた線 ${r.drawn}本`);

// 描いてすぐ（控えを保存する前に）開き直すと、線から描く。描いた線もちゃんと入っている
await page.evaluate(() => {
  const e = TL.app.editor;
  e.commit({ type: 'stroke', id: TL.uid(), t: Date.now(), layer: e.active, brush: 'pen', color: '#000000', size: 30, opacity: 1, pts: new Float32Array([100, 100, 1, 0, 600, 500, 1, 200]), taper: [0, 0] });
});
await page.evaluate(() => TL.app.editor.writer.flush());
await spy();
r = await page.evaluate(async (id) => { clearTimeout(TL.app.editor._picTimer); TL.app.editor.doc = null; await TL.app.editor.open(id); return { drawn: window.__drawn }; }, docId);
check('控えが古いときは、線から描いて開く', r.drawn > 300, `描いた線 ${r.drawn}本`);
const refNew = await page.evaluate(async (id) => { const e = TL.Engine.replay(await TL.storage.loadEvents(id)), c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 7 === 0)); }, docId);
d = diffTo(await px(), refNew);
check('そのとき描いた線も入っている', d.n === 0, JSON.stringify(d));

// 作品を閉じると控えを保存し、ページを読み直しても線を描かずに開く
await page.click('#btn-back');
await page.waitForSelector('#gallery:not([hidden])');
const closed = await page.evaluate(async (id) => { const p = await TL.storage.getPicture(id), ev = await TL.storage.loadEvents(id); return p?.marks === ev.filter((x) => x.type !== 'screen').length; }, docId);
check('作品を閉じると、そのときの絵を控える', closed);

// 作品を消すと控えも消える
await page.evaluate(async (id) => { await TL.storage.deleteDoc(id); }, docId);
check('作品を消すと控えも消える', !(await page.evaluate((id) => TL.storage.getPicture(id), docId)));

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
