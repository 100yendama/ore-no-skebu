// 作品のコピーの確認：作品一覧から複製できる・制作過程の記録も同じ・コピーに描いても元は変わらない・コピーを消しても元は残る
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
page.setDefaultTimeout(15000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const drag = async (pts) => { await page.mouse.move(...pts[0]); await page.mouse.down(); for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(60); };
const picture = () => page.evaluate(() => { const e = TL.app.editor.engine, c = TL.makeCanvas(e.width, e.height); e.composite(c.getContext('2d')); return Array.from(c.getContext('2d').getImageData(0, 0, e.width, e.height).data.filter((_, i) => i % 5 === 0)); });
const diff = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 3) n++; return n; };

await page.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
await page.evaluate(() => { const t = document.querySelector('#doc-title'); t.value = '猫'; t.dispatchEvent(new Event('change', { bubbles: true })); });
await drag([[400, 300], [700, 320], [800, 450]]);
await drag([[450, 500], [750, 480]]);
await page.keyboard.press('Meta+z');
await drag([[500, 250], [520, 600]]);
const orig = await picture();
const origId = await page.evaluate(() => TL.app.editor.doc.id);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])');

await page.click('.card:has(.card-name:text-is("猫")) button:has-text("コピーを作る")');
await page.waitForSelector('.card:has(.card-name:text-is("猫のコピー"))');
const names = await page.$$eval('.card-name', (els) => els.map((e) => e.textContent));
check('コピーが一覧のいちばん上に出る', names.length === 2 && names[0] === '猫のコピー' && names[1] === '猫', JSON.stringify(names));
await page.screenshot({ path: 'out/e2e/copy-gallery.png' });
const st = await page.evaluate(async (origId) => {
  const docs = await TL.storage.listDocs(), copy = docs.find((d) => d.name === '猫のコピー');
  const a = await TL.storage.loadEvents(origId), b = await TL.storage.loadEvents(copy.id);
  const pa = await TL.storage.getPicture(origId), pb = await TL.storage.getPicture(copy.id);
  const marks = b.filter((e) => e.type !== 'screen').length;
  return { marks, copyId: copy.id, same: a.length === b.length && a.every((e, i) => e.type === b[i].type && e.id === b[i].id && e.t === b[i].t), n: b.length, pic: !pa || (pb && pb.marks === pa.marks && pb.docId === copy.id) };
}, origId);
check('制作過程の記録も丸ごと複製される', st.same && st.n > 3, `${st.n}件`);
check('絵の控えも複製される', st.pic);

// コピーを開くと同じ絵。コピーに描いても元は変わらない
await page.click('.card:has(.card-name:text-is("猫のコピー")) .card-open');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
check('コピーを開くと同じ絵', diff(orig, await picture()) === 0);
check('コピーのタイムラプスにも制作過程がある', await page.evaluate(() => TL.timelapse.build(TL.app.editor.engine.events).items.filter((i) => i.ev.type === 'undo').length === 1));
await drag([[300, 650], [900, 650]]);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])');
await page.click('.card:has(.card-name:text-is("猫")) .card-open');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
check('コピーに描いても元の作品は変わらない', diff(orig, await picture()) === 0);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])');

// コピーを消しても元は残る
page.once('dialog', (d) => d.accept());
await page.click('.card:has(.card-name:text-is("猫のコピー")) button:has-text("削除")');
await page.waitForTimeout(300);
const left = await page.evaluate(async (origId) => ({ names: (await TL.storage.listDocs()).map((d) => d.name), n: (await TL.storage.loadEvents(origId)).filter((e) => e.type !== 'screen').length }), origId);
check('コピーを消しても元の作品と記録は残る', left.names.length === 1 && left.names[0] === '猫' && left.n === st.marks, JSON.stringify(left));

check('エラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
