// タイムラプスで範囲（画面全体など）や内容を切り替えても、見ている場面（再生位置）が変わらないことの確認
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 850 } })).newPage();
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
const dr = async (pts) => { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 10 }); await page.mouse.up(); };
// 線を4本。間に手を止めたり、色や太さを変えたり、表示を動かしたりする（画面の様子の記録が入る）
await dr([[400, 300], [800, 320]]);
await page.waitForTimeout(900);
await page.click('#swatches .swatch[data-color="#3f8fc4"]');
await page.waitForTimeout(400);
await dr([[400, 400], [800, 420]]);
await page.mouse.move(600, 500); await page.mouse.wheel(0, 200); await page.waitForTimeout(700);
await dr([[400, 480], [800, 500]]);
await page.click('#btn-undo'); await page.waitForTimeout(500);
await dr([[420, 560], [780, 580]]);
await page.waitForTimeout(300);

await page.click('#btn-timelapse');
await page.waitForSelector('#timelapse:not([hidden])');
// いま見ている場面：位置を実際の時刻に直したものと、描き終わった線の数
const scene = () => page.evaluate(() => {
  const t = TL.app.timelapse, tl = t.tl;
  const done = tl.items.filter((it) => TL.isMark(it.ev) && it.start + it.dur <= t.head).length;
  return { real: Math.round(TL.timelapse.realAt(tl, t.head)), done, head: Math.round(t.head), total: Math.round(tl.total) };
});
const setHead = (f) => page.evaluate((f) => { const t = TL.app.timelapse; t.head = t.tl.total * f; t.render(); }, f);
const pick = async (id, v) => { await page.selectOption(`#${id}`, v); await page.waitForTimeout(150); };

const all = await page.evaluate(() => TL.timelapse.build(TL.app.editor.engine.events).total);
const scr = await page.evaluate(() => TL.timelapse.build(TL.app.editor.engine.events, { screen: true }).total);
check('画面全体だと時間軸の長さが変わる（だからそのままの位置ではずれる）', Math.abs(all - scr) > 50, `${Math.round(all)} / ${Math.round(scr)}`);

for (const f of [0.3, 0.55, 0.8]) {
  await pick('tl-crop', 'full');
  await setHead(f);
  const a = await scene();
  await pick('tl-crop', 'screen');
  const b = await scene();
  check(`位置 ${f}：画面全体に切り替えても同じ場面`, Math.abs(a.real - b.real) <= 2 && a.done === b.done, `${JSON.stringify(a)} → ${JSON.stringify(b)}`);
  await pick('tl-crop', 'content');
  const c = await scene();
  check(`位置 ${f}：描いた範囲に戻しても同じ場面`, Math.abs(a.real - c.real) <= 2 && a.done === c.done, JSON.stringify(c));
}
// 線を引いている途中で切り替えても、同じところまで伸びている
await pick('tl-crop', 'full');
const mid = await page.evaluate(() => { const t = TL.app.timelapse, it = t.tl.items.filter((i) => TL.isMark(i.ev))[1]; t.head = it.start + it.dur * 0.4; t.render(); return it.ev.id; });
const pa = await page.evaluate((id) => { const t = TL.app.timelapse, it = t.tl.items.find((i) => i.ev.id === id); return (t.head - it.start) / it.dur; }, mid);
await pick('tl-crop', 'screen');
const pb = await page.evaluate((id) => { const t = TL.app.timelapse, it = t.tl.items.find((i) => i.ev.id === id); return (t.head - it.start) / it.dur; }, mid);
check('線の途中で切り替えても、その線の同じところ', Math.abs(pa - pb) < 0.02, `${pa.toFixed(3)} → ${pb.toFixed(3)}`);
// 最後の場面なら、切り替えても最後のまま
await page.evaluate(() => { const t = TL.app.timelapse; t.head = t.tl.total; t.render(); });
await pick('tl-crop', 'full');
const end = await scene();
check('最後の場面は、切り替えても最後', end.head === end.total, JSON.stringify(end));
// 内容（残ったものだけ）に切り替えても、だいたい同じ時刻の場面（取り消した線の分は詰まる）
await setHead(0.55);
const before = await scene();
await pick('tl-mode', 'final');
const after = await scene();
check('内容を切り替えても、近い時刻の場面', Math.abs(before.real - after.real) < 1000, `${before.real} → ${after.real}`);
await pick('tl-mode', 'all');

check('エラーなし', !errors.length, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
