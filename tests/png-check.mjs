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

await page.click('#btn-export-png');
await page.click('.png-bg[data-bg=gray]');
await page.screenshot({ path: 'out/e2e/png-dialog.png' });
await page.keyboard.press('Escape');
check('コンソールエラーなし', errors.length === 0, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
