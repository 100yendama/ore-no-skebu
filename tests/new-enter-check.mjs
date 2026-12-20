// 新しい絵のダイアログ：名前の欄で Enter を押すと描きはじめる。「やめる」と Esc では作らずに閉じる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
const errors = []; p.on('pageerror', (e) => errors.push(e.message));
await p.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
await p.waitForSelector('#gallery:not([hidden])');
const docs = () => p.evaluate(async () => (await TL.storage.listDocs()).length);
const before = await docs();

await p.click('#btn-new'); await p.click('#new-cancel'); await p.waitForTimeout(200);
check('「やめる」で閉じる・作らない', !(await p.isVisible('#dlg-new')) && await docs() === before);

await p.click('#btn-new'); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
check('Esc で閉じる・作らない', !(await p.isVisible('#dlg-new')) && await docs() === before);

// 日本語入力で変換を確定する Enter では、まだ作らない
const ime = async (sel, kana, text) => {
  const c = await p.context().newCDPSession(p);
  await p.click(sel); await p.keyboard.press('Meta+a'); await p.keyboard.press('Backspace');
  await c.send('Input.imeSetComposition', { text: kana, selectionStart: kana.length, selectionEnd: kana.length });
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
  await c.send('Input.insertText', { text });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await p.waitForTimeout(200);
};
await p.click('#btn-new'); await ime('#new-name', 'ねこ', '猫');
check('変換を確定する Enter では作らない', await p.isVisible('#dlg-new') && await p.inputValue('#new-name') === '猫' && await docs() === before);
await p.keyboard.press('Escape'); await p.waitForTimeout(200);

await p.click('#btn-new'); await p.fill('#new-name', 'エンターの絵'); await p.press('#new-name', 'Enter');
const opened = await p.waitForSelector('#editor:not([hidden])', { timeout: 5000 }).then(() => true, () => false);
await p.waitForTimeout(200);
check('名前の欄で Enter → 描きはじめる', opened && await p.inputValue('#doc-title') === 'エンターの絵', opened ? await p.inputValue('#doc-title') : '');
check('作品が1つ増える', await docs() === before + 1);
// 絵の名前の欄も、変換を確定する Enter ではまだ名前を変えない（欄を離れると変わる）
await ime('#doc-title', 'いぬ', '犬');
const stored = () => p.evaluate(() => TL.app.editor.doc.name);
check('絵の名前の欄で、変換を確定する Enter では名前を変えない', await stored() === 'エンターの絵' && await p.inputValue('#doc-title') === '犬', await stored());
await p.keyboard.press('Enter'); await p.waitForTimeout(200);
check('そのあとの Enter で絵の名前が変わる', await stored() === '犬', await stored());
check('エラーなし', !errors.length, errors.join(' | '));
await b.close();
process.exit(fail ? 1 : 0);
