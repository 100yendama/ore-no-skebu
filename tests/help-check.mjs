// ヘルプの確認：作品一覧と編集画面の右上の ? で開く・閉じ方（閉じる／Esc／外側）・開いている間は描く道具のキーが効かない・
// Windows ではキーの表記が Ctrl になる・画面全体のタイムラプスにも ? を描く
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const url = pathToFileURL(process.cwd() + '/app/index.html').href;
const open = () => '#dlg-help[open]';

const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
const page = await ctx.newPage();
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(url);
await page.waitForSelector('#gallery:not([hidden])');
await page.click('#gallery .help-btn');
check('作品一覧の ? でヘルプが開く', await page.isVisible(open()));
check('開いたときは先頭から見える', (await page.$eval('#dlg-help', (d) => d.scrollTop)) === 0);
const text = await page.$eval('#dlg-help', (d) => d.textContent);
for (const [what, word] of [['作者が絵が得意でない', '絵が得意でない'], ['マウスやタッチパッドが前提', 'タッチパッド'], ['タイムラプス', 'タイムラプス'], ['Shift で描ける', 'Shift を押している間'], ['ブラウザの中だけに保存', 'このブラウザの中だけ'], ['消えても保証しない', '保証もしません'], ['ほかの環境は保証しない', 'うまく動くことは保証しません']]) check(`ヘルプに「${what}」が書いてある`, text.includes(word));
const author = await page.$eval('#dlg-help .help-author', (p) => ({ text: p.textContent, href: p.querySelector('a').href, target: p.querySelector('a').target, rel: p.querySelector('a').rel }));
check('作者の名前と X へのリンクがあり、新しいタブで開く', author.text.includes('100yendama') && author.href === 'https://x.com/100_yen_dama' && author.target === '_blank' && author.rel.includes('noopener'), JSON.stringify(author));
await page.screenshot({ path: 'out/e2e/help.png' });
await page.click('#dlg-help button[value=close]');
check('「閉じる」で閉じる', !(await page.isVisible(open())));
await page.click('#gallery .help-btn'); await page.keyboard.press('Escape');
check('Esc で閉じる', !(await page.isVisible(open())));
await page.click('#gallery .help-btn');
const r = await page.$eval('#dlg-help', (d) => { const r = d.getBoundingClientRect(); return { l: r.left, t: r.top, b: r.bottom }; });
await page.mouse.click(r.l + 6, r.t + 6);
check('ヘルプの中の余白を押しても閉じない', await page.isVisible(open()));
await page.mouse.click(10, 10);
check('外側を押すと閉じる', !(await page.isVisible(open())));

await page.click('#btn-new'); await page.click('button[value=create]');
await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(300);
const tool0 = await page.evaluate(() => TL.app.editor.tool.id);
await page.click('#btn-help');
check('編集画面の右上の ? でもヘルプが開く', await page.isVisible(open()));
await page.keyboard.press('e');
check('ヘルプを開いている間は、道具を替えるキーが効かない', (await page.evaluate(() => TL.app.editor.tool.id)) === tool0);
await page.keyboard.press('Escape');
await page.screenshot({ path: 'out/e2e/help-topbar.png', clip: { x: 900, y: 0, width: 500, height: 50 } });
const hb = await page.$eval('#btn-help', (e) => { const r = e.getBoundingClientRect(); return { right: r.right, w: r.width, h: r.height }; });
check('? ボタンは丸く、画面の右端に収まる', hb.w === hb.h && hb.right <= 1400, JSON.stringify(hb));
check('画面全体のタイムラプスの上部にも ? の場所がある', await page.evaluate(() => { const h = TL.screen.measure().bar.help; return !!h && h.w > 0; }));
await ctx.close();

// Windows ではヘルプのキーの表記も Ctrl になる
const wctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
await wctx.addInitScript(() => {
  Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' });
  Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: 'Windows' }) });
});
const wp = await wctx.newPage();
await wp.goto(url); await wp.waitForSelector('#gallery:not([hidden])');
const wt = await wp.$eval('#dlg-help', (d) => d.textContent);
check('Windows ではヘルプのキーも Ctrl と書く', !/⌘/.test(wt) && wt.includes('Ctrl を押しながらホイール') && wt.includes('Ctrl+Z') && wt.includes('Ctrl+Shift+Z'));
await wctx.close();

check('エラーなし', errors.length === 0, errors.join(' | '));
await b.close();
process.exit(fail ? 1 : 0);
