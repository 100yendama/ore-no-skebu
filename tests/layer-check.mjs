// レイヤー：名前を変える（選択中の名前をクリック／ダブルクリック・日本語入力の確定の Enter では決めない）・ドラッグで並べ替える
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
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
const names = () => page.$$eval('.layer-row .layer-name, .layer-row .layer-rename', (els) => els.map((e) => e.textContent || e.value));
const activeName = () => page.evaluate(() => { const ed = TL.app.editor; return ed.engine.layers.get(ed.active).name; });
if (await page.isHidden('#layer-list')) await page.click('#layers-strip');

// 3枚にする：上から レイヤー 3 / レイヤー 2 / レイヤー 1
await page.click('#layer-add'); await page.click('#layer-add');
check('3枚になる', (await names()).join() === 'レイヤー 3,レイヤー 2,レイヤー 1', (await names()).join());

// 選択中の名前をクリック → 入力欄
await page.click('.layer-row[aria-selected="true"] .layer-name');
check('選択中のレイヤーの名前をクリックすると入力欄になる', await page.isVisible('.layer-rename'));
await page.fill('.layer-rename', '色塗り');
await page.keyboard.press('Enter');
await page.waitForTimeout(100);
check('Enter で名前が変わる', (await names())[0] === '色塗り', (await names()).join());
// 日本語入力で変換を確定する Enter では、まだ決めない（そのあとの Enter で決まる）
{
  const ime = await ctx.newCDPSession(page);
  await page.click('.layer-row[aria-selected="true"] .layer-name');
  await page.keyboard.press('Meta+a'); await page.keyboard.press('Backspace');
  await ime.send('Input.imeSetComposition', { text: 'いろぬり', selectionStart: 4, selectionEnd: 4 });
  await ime.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  await ime.send('Input.insertText', { text: '色塗り' });
  await ime.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await page.waitForTimeout(100);
  check('変換を確定する Enter では名前を決めない', await page.isVisible('.layer-rename') && await page.inputValue('.layer-rename') === '色塗り');
  await page.keyboard.press('Enter'); await page.waitForTimeout(100);
  check('そのあとの Enter で名前が決まる', (await names())[0] === '色塗り', (await names()).join());
}

// 選ばれていない行の名前をクリック → 選ぶだけ
await page.click('.layer-row:nth-child(3) .layer-name');
check('選ばれていない行の名前のクリックは選ぶだけ', !(await page.isVisible('.layer-rename')) && (await activeName()) === 'レイヤー 1');

// ダブルクリックでも変えられる。Esc で取りやめ
await page.dblclick('.layer-row:nth-child(2) .layer-name');
await page.fill('.layer-rename', 'やめる名前');
await page.keyboard.press('Escape');
await page.waitForTimeout(100);
check('ダブルクリックで入力欄、Esc で元の名前のまま', (await names())[1] === 'レイヤー 2', (await names()).join());

// 入力中にキーを打っても道具が切り替わらない（e や 1 など）
await page.click('.layer-row:nth-child(3) .layer-thumb'); // いちばん下を選んでから
await page.click('.layer-row[aria-selected="true"] .layer-name');
await page.fill('.layer-rename', '');
await page.keyboard.type('e1s線画');
await page.keyboard.press('Enter');
await page.waitForTimeout(100);
const tool = await page.evaluate(() => TL.app.editor.tool.id);
check('名前の入力中はショートカットが効かない', tool === 'pen' && (await names())[2] === 'e1s線画', `道具 ${tool} / ${(await names()).join()}`);

// ドラッグで並べ替え：いちばん下（e1s線画）を いちばん上へ
const rowBox = async (i) => page.locator(`.layer-row:nth-child(${i})`).boundingBox();
const drag = async (from, toY, steps = 12) => {
  const b = await rowBox(from);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2 + ((toY - (b.y + b.height / 2)) * i) / steps);
  return b;
};
const top = await rowBox(1);
await drag(3, top.y + 4);
check('ドラッグ中は挿入位置の線が出る', (await page.$$('.drop-before, .drop-after')).length === 1);
await page.mouse.up();
await page.waitForTimeout(150);
check('いちばん下をいちばん上へ移せる', (await names()).join() === 'e1s線画,色塗り,レイヤー 2', (await names()).join());
check('動かしたレイヤーが描く先になる', (await activeName()) === 'e1s線画');
check('並べ替えは記録される', (await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').at(-1).type)) === 'layer-move');
check('ドラッグのあとに名前の入力欄が出ない', !(await page.isVisible('.layer-rename')));

// 真ん中へ
const r3 = await rowBox(3);
await drag(1, r3.y + 2);
await page.screenshot({ path: 'out/e2e/layers-drag.png', clip: { x: 1100, y: 0, width: 300, height: 300 } });
await page.mouse.up(); await page.waitForTimeout(150);
check('いちばん上を真ん中へ移せる', (await names()).join() === '色塗り,e1s線画,レイヤー 2', (await names()).join());

// 取り消し
await page.keyboard.press('Meta+z'); await page.waitForTimeout(100);
check('取り消すと元の順番に戻る', (await names()).join() === 'e1s線画,色塗り,レイヤー 2', (await names()).join());

// 少しだけ動かしたクリックは並べ替えにならない
const before = await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length);
const r2 = await rowBox(2);
await page.mouse.move(r2.x + 120, r2.y + r2.height / 2); await page.mouse.down();
await page.mouse.move(r2.x + 120, r2.y + r2.height / 2 + 2); await page.mouse.up();
await page.waitForTimeout(100);
check('2px 動いただけのクリックは選ぶだけ', (await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length)) === before && (await activeName()) === '色塗り');

// 同じ位置に戻したら記録しない
const r1 = await rowBox(1);
await drag(1, r1.y + r1.height / 2 + 6);
await page.mouse.up(); await page.waitForTimeout(100);
check('同じ位置に落としたら記録しない', (await page.evaluate(() => TL.app.editor.engine.events.filter((e) => e.type !== 'screen').length)) === before);

// 再読み込みしても名前と順番が残る
await page.waitForTimeout(1800);
await page.reload();
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400);
if (await page.isHidden('#layer-list')) await page.click('#layers-strip');
check('再読み込みしても名前と順番が残る', (await names()).join() === 'e1s線画,色塗り,レイヤー 2', (await names()).join());

await page.screenshot({ path: 'out/e2e/layers.png', clip: { x: 1100, y: 40, width: 300, height: 400 } });
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
