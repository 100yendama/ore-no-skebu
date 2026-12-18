// Chrome を自動操作してアプリを一通り動かすテスト
//   node tests/e2e.mjs [URL]   （既定 http://127.0.0.1:8765/）
import { chromium } from 'playwright-core';
import fs from 'fs';

const URL_ = process.argv[2] || 'http://127.0.0.1:8765/';
const OUT = new URL('../out/e2e/', import.meta.url).pathname;
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
const cdp = await ctx.newCDPSession(page);

const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { console.log('FAIL', name, e.message); errors.push(`[step] ${name}: ${e.message}`); }
};

// ペン入力（筆圧つき）で線を引く
async function penStroke(points, { type = 'pen' } = {}) {
  const send = (t, [x, y, p]) => cdp.send('Input.dispatchMouseEvent', {
    type: t, x, y, button: 'left', buttons: t === 'mouseReleased' ? 0 : 1, clickCount: 1,
    pointerType: type, force: p ?? 0.5,
  });
  await send('mousePressed', points[0]);
  for (const pt of points.slice(1)) { await send('mouseMoved', pt); await page.waitForTimeout(4); }
  await send('mouseReleased', points.at(-1));
  await page.waitForTimeout(30);
}
const curve = (cx, cy, r, n = 40, a0 = 0, a1 = Math.PI * 1.6) =>
  Array.from({ length: n }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / (n - 1);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0.2 + 0.8 * Math.sin((Math.PI * i) / (n - 1))];
  });
const line = (x0, y0, x1, y1, n = 24) => Array.from({ length: n }, (_, i) => [x0 + ((x1 - x0) * i) / (n - 1), y0 + ((y1 - y0) * i) / (n - 1), 0.7]);

await page.goto(URL_);
await page.waitForSelector('#gallery:not([hidden])');
await page.screenshot({ path: OUT + '01-gallery-empty.png' });

await step('新しい絵を作る', async () => {
  await page.click('#btn-new');
  await page.fill('#new-name', 'テスト');
  await page.click('#new-sizes label:has-text("横長")');
  await page.click('button[value=create]');
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(300);
});

const box = await page.locator('#stage').boundingBox();
const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

const setRange = (sel, v) => page.evaluate(([s, v]) => { const r = document.querySelector(s); r.value = v; r.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);
await step('ざらざらのペンで描く', async () => {
  await page.keyboard.press('2');
  for (let i = 0; i < 5; i++) await penStroke(curve(cx - 150 + i * 18, cy, 120 - i * 10));
  await page.screenshot({ path: OUT + '01b-pencil.png' });
});
await step('色を変えて太く描く', async () => {
  await page.click('.swatch[data-color="#e8553e"]');
  await setRange('#size', 70);
  await penStroke(line(cx - 260, cy + 160, cx + 260, cy + 150));
  await penStroke(line(cx - 260, cy + 190, cx + 260, cy + 185));
});
await step('質感を変えても太さ・濃さはそのまま、消しゴムは別の太さ', async () => {
  const read = () => page.evaluate(() => [document.querySelector('#size').value, document.querySelector('#opacity').value]);
  const rough = await read();
  await page.click('.texture-btn[data-texture="pen"]');
  const smooth = await read();
  if (rough.join() !== smooth.join()) throw new Error(`ざらざら ${rough} / なめらか ${smooth}`);
  if (await page.getAttribute('.tool[data-tool="pen"]', 'aria-pressed') !== 'true') throw new Error('ペンが選ばれていない');
  await page.keyboard.press('e');
  const eraser = await read();
  if (eraser[0] === smooth[0]) throw new Error('消しゴムがペンと同じ太さ');
  if (await page.$eval('.texture-btn', (b) => !b.disabled)) throw new Error('消しゴムで質感を選べてしまう');
  await page.keyboard.press('2');
  if ((await read()).join() !== rough.join()) throw new Error('ペンに戻したら太さが変わった');
  console.log('     太さ・濃さ', rough.join('/'), '消しゴムの太さ', eraser[0]);
});
await step('ペンを薄くして重ね塗り（同じ線内は濃くならない）', async () => {
  await page.click('.swatch[data-color="#f5c84c"]');
  await page.keyboard.press('1');
  await setRange('#size', 70);
  await setRange('#opacity', 45);
  await penStroke([...line(cx + 120, cy - 150, cx + 260, cy - 60), ...line(cx + 260, cy - 60, cx + 120, cy - 60)]);
  await setRange('#opacity', 100);
  await setRange('#size', 30);
});
await step('取り消し → やり直し → もう一度取り消し', async () => {
  await page.keyboard.press('Meta+z');
  await page.keyboard.press('Meta+Shift+z');
  await page.keyboard.press('Meta+z');
  await page.screenshot({ path: OUT + '01c-undo.png' });
});
await step('レイヤー追加してペン（マウス入力）', async () => {
  await page.click('#layer-add');
  await page.click('.swatch[data-color="#2f4fa8"]');
  await page.keyboard.press('1');
  await penStroke(line(cx - 200, cy - 200, cx + 200, cy - 180), { type: 'mouse' });
});
await step('消しゴムで下のレイヤーを消す', async () => {
  await page.click('.layer-row:nth-child(2)');
  await page.keyboard.press('e');
  await penStroke(line(cx - 40, cy - 160, cx - 40, cy + 220));
});
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '02-editor.png' });

await step('リロードすると開いていた絵がそのまま開き、同じ絵が復元される', async () => {
  const before = await page.locator('#process-meta').textContent();
  const name = await page.inputValue('#doc-title');
  await page.waitForTimeout(1800); // メタ保存のデバウンス待ち
  await page.reload();
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(400);
  const after = await page.locator('#process-meta').textContent();
  if (before !== after) throw new Error(`メタ情報が変わった: ${before} → ${after}`);
  if (await page.inputValue('#doc-title') !== name) throw new Error('別の作品が開いた');
  await page.screenshot({ path: OUT + '04-reopened.png' });
});
await step('作品一覧に戻ってリロードすると一覧のまま', async () => {
  await page.click('#btn-back');
  await page.waitForSelector('#gallery:not([hidden])');
  await page.reload();
  await page.waitForSelector('#gallery:not([hidden])');
  await page.waitForTimeout(300);
  if (!(await page.isHidden('#editor'))) throw new Error('作品が開いてしまった');
  await page.screenshot({ path: OUT + '03-gallery.png' });
  await page.click('.card-open');
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(400);
});
await step('削除済みの作品の URL を開くと一覧になる', async () => {
  const url = page.url().split('#')[0] + '#no-such-doc';
  await page.goto(url);
  await page.reload(); // # だけ変えても読み込み直されないので明示的に
  await page.waitForSelector('#gallery:not([hidden])');
  if (page.url().includes('#')) throw new Error('URL に作品 ID が残っている');
  await page.click('.card-open');
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(400);
});

await step('タイムラプスを開いて途中を表示', async () => {
  await page.click('#btn-timelapse');
  await page.waitForSelector('#timelapse:not([hidden])');
  const rib = await page.locator('#ribbon-full').boundingBox();
  await page.mouse.click(rib.x + rib.width * 0.45, rib.y + rib.height / 2);
  await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + '05-timelapse-mid.png' });
  await page.mouse.click(rib.x + rib.width - 2, rib.y + rib.height / 2);
  await page.waitForTimeout(200);
  await page.screenshot({ path: OUT + '06-timelapse-end.png' });
});

await step('MP4 を書き出す', async () => {
  await page.fill('#tl-seconds', '6');
  await page.dispatchEvent('#tl-seconds', 'change');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#tl-export')]);
  const p = OUT + 'timelapse.' + (dl.suggestedFilename().split('.').pop());
  await dl.saveAs(p);
  console.log('     saved', p, fs.statSync(p).size, 'bytes');
});

await step('プロジェクトファイルの書き出しと読み込み', async () => {
  await page.click('#tl-close');
  await page.click('#btn-back');
  await page.waitForSelector('#gallery:not([hidden])');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('.card-actions button:first-child')]);
  if (!dl.suggestedFilename().endsWith('.skebu')) throw new Error(`拡張子が .skebu ではない: ${dl.suggestedFilename()}`);
  const p = OUT + 'project.skebu';
  await dl.saveAs(p);
  await page.setInputFiles('#file-import', p);
  await page.waitForSelector('#editor:not([hidden])');
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + '07-imported.png' });
});

await step('タイムラプスを開いたまま一覧に戻り、別の作品を開いても前の画面が残らない', async () => {
  const back = async () => { await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(200); };
  const opened = async (what) => {
    await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400);
    if (!(await page.isHidden('#timelapse'))) throw new Error(`${what}：タイムラプス画面が残っている`);
  };
  // 再生中に戻る → 既存の作品を開く
  await page.click('#btn-timelapse'); await page.click('#tl-play'); await page.waitForTimeout(100);
  await back();
  if (await page.evaluate(() => TL.app.timelapse.playing)) throw new Error('一覧に戻っても再生が続いている');
  await page.click('.card-open'); await opened('既存の作品');
  // 戻って消す → 新しい作品を作る
  await page.click('#btn-timelapse'); await back();
  page.once('dialog', (d) => d.accept());
  const n = await page.locator('.card').count();
  await page.locator('.card-actions .danger').first().click();
  await page.waitForFunction((n) => document.querySelectorAll('.card').length === n - 1, n);
  await page.click('#btn-new'); await page.click('button[value=create]'); await opened('新しい作品');
  // 書き出し中に戻る → 中止され、次の作品で普通に使える
  await back(); await page.click('.card-open >> nth=-1'); await opened('既存の作品');
  await page.click('#btn-timelapse'); await page.click('#tl-export'); await page.waitForTimeout(150);
  await back(); await page.waitForTimeout(800);
  const t = await page.locator('#toast').textContent();
  if (!t.includes('中止')) throw new Error(`書き出しが中止されていない: ${t}`);
  await page.click('.card-open'); await opened('書き出し中に戻ったあと');
  await page.click('#btn-timelapse');
  if (!(await page.isVisible('#tl-export'))) throw new Error('書き出しボタンが戻っていない');
  await page.click('#tl-close');
});

console.log(errors.length ? '\nconsole errors:\n' + errors.join('\n') : '\nno console errors');
await browser.close();
