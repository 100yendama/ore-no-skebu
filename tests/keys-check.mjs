// キーの表記の確認：Mac では ⌘・Option、Windows では Ctrl・Alt と書く（画面全体のタイムラプスの道具欄も同じ）
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const read = async (windows) => {
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
  if (windows) await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' });
    Object.defineProperty(Navigator.prototype, 'userAgentData', { get: () => ({ platform: 'Windows' }) });
  });
  const p = await ctx.newPage();
  const errors = []; p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
  await p.waitForSelector('#gallery:not([hidden])');
  await p.click('#btn-new'); await p.click('button[value=create]');
  await p.waitForSelector('#editor:not([hidden])'); await p.waitForTimeout(300);
  const r = await p.evaluate(() => ({
    hint: [...document.querySelectorAll('.rail .hint')].at(-1).textContent,
    hintTitle: [...document.querySelectorAll('.rail .hint')].at(-1).title,
    undo: document.querySelector('#btn-undo').title, redo: document.querySelector('#btn-redo').title,
    zoom: ['#zoom-label', '#zoom-slider', '#zoom-in', '#zoom-out', '#zoom-fit'].map((q) => document.querySelector(q).title).join('\n'), screenHint: TL.screen.measure().rail.hint,
  }));
  await ctx.close();
  return { ...r, errors };
};
const mac = await read(false), win = await read(true);
check('Mac：道具欄は Option＋クリック', mac.hint === 'Option＋クリックで色を拾えます', mac.hint);
check('Mac：取り消しは ⌘Z・⇧⌘Z', mac.undo.includes('⌘Z') && mac.redo.includes('⇧⌘Z'));
check('Windows：道具欄は Alt＋クリック', win.hint === 'Alt＋クリックで色を拾えます' && win.hintTitle.includes('Alt を押しながら'), win.hint);
check('Windows：取り消しは Ctrl+Z・Ctrl+Shift+Z', win.undo === '取り消す（Ctrl+Z）' && win.redo === 'やり直す（Ctrl+Shift+Z）', `${win.undo} / ${win.redo}`);
check('Windows：倍率の説明も Ctrl', !/⌘|Option/.test(win.zoom) && win.zoom.includes('Ctrl+0') && win.zoom.includes('拡大（Ctrl+プラス）') && win.zoom.includes('縮小（Ctrl+マイナス）') && win.zoom.includes('Ctrl を押しながらホイール'), JSON.stringify(win.zoom));
check('Windows：画面全体のタイムラプスの道具欄も Alt', win.screenHint === 'Alt＋クリックで色を拾えます', win.screenHint);
check('エラーなし', !mac.errors.length && !win.errors.length, [...mac.errors, ...win.errors].join(' | '));
await b.close();
process.exit(fail ? 1 : 0);
