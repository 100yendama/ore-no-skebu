// 紙の色をあとから変える確認：レイヤー欄の色を押すと変わる・取り消し／やり直し・開き直しても同じ（控えの絵からも）・
// 左で選んだペンの色にもできる・作品一覧のカード・タイムラプス（変えた時点から色が変わる）・画面全体のタイムラプスにも紙の色の欄が出る
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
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
const CREAM = '#f6f1e4', BLACK = '#1d1f22';
const bg = () => page.evaluate(() => TL.app.editor.engine.bg);
const pressed = () => page.$$eval('#paper-colors .paper-btn[aria-pressed=true]', (b) => b.map((x) => x.dataset.color));
// 画面に映っている紙の色（描いていない隅を、画面のキャンバスから読む）
const shown = () => page.evaluate(() => {
  const ed = TL.app.editor, v = ed.view, c = v.canvas, d = v.dpr;
  const x = Math.round((v.view.x + 6) * d), y = Math.round((v.view.y + 6) * d);
  return Array.from(c.getContext('2d').getImageData(x, y, 1, 1).data.slice(0, 3)).map((n) => n.toString(16).padStart(2, '0')).join('');
});
const frame = async () => { await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); };

if (await page.isHidden('#layer-list')) await page.click('#layers-strip');
check('紙の色が4つとペンの色が並び、白を押した状態', (await page.$$('#paper-colors .paper-btn')).length === 5 && (await page.$$('#paper-colors .paper-pen')).length === 1 && (await pressed())[0] === '#ffffff');
// 線を1本描いてから紙の色を変える（タイムラプスで、変えた時点がわかるように）
const st = await page.$eval('#stage', (n) => { const r = n.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
await page.mouse.move(st[0] - 80, st[1]); await page.mouse.down(); await page.mouse.move(st[0] + 80, st[1], { steps: 10 }); await page.mouse.up();
await page.waitForTimeout(100);
await page.click(`#paper-colors .paper-btn[data-color="${CREAM}"]`); await frame();
check('クリームを押すと紙がクリームになる', await bg() === CREAM && (await pressed())[0] === CREAM && await shown() === CREAM.slice(1), await shown());
const n0 = await page.evaluate(() => TL.app.editor.engine.events.length);
await page.click(`#paper-colors .paper-btn[data-color="${CREAM}"]`);
check('同じ色を押しても記録しない', await page.evaluate(() => TL.app.editor.engine.events.length) === n0);
await page.click(`#paper-colors .paper-btn[data-color="${BLACK}"]`); await frame();
check('黒に変える', await bg() === BLACK && await shown() === BLACK.slice(1));
await page.click('#btn-undo'); await frame();
check('取り消すと、前の色（クリーム）に戻る', await bg() === CREAM && (await pressed())[0] === CREAM && await shown() === CREAM.slice(1));
await page.click('#btn-undo'); await frame();
check('もう一度取り消すと白に戻る', await bg() === '#ffffff' && await shown() === 'ffffff');
await page.click('#btn-redo'); await frame();
check('やり直すとクリーム', await bg() === CREAM);
// 左のパレットで選んだ色を紙にする
const BLUE = '#3f8fc4';
await page.click(`#swatches .swatch[data-color="${BLUE}"]`);
const penColor = await page.$eval('#paper-colors .paper-pen', (b) => b.dataset.color);
check('ペンの色の丸が、左で選んだ色になる', penColor === BLUE, penColor);
await page.click('#paper-colors .paper-pen'); await frame();
check('ペンの色の丸を押すと、紙がその色になる', await bg() === BLUE && await shown() === BLUE.slice(1) && await page.$eval('#paper-colors .paper-pen', (b) => b.getAttribute('aria-pressed')) === 'true', await shown());
await page.click('#btn-undo'); await frame();
check('取り消すとクリームに戻る', await bg() === CREAM);
await page.click(`#swatches .swatch[data-color="${BLACK}"]`);
check('線は残っている', await page.evaluate(() => TL.app.editor.engine.activeStrokeCount()) === 1);

// タイムラプス：線を描いている間は白、紙の色を変えたあとはクリーム
const tlc = await page.evaluate(() => {
  const tl = TL.timelapse.build(TL.app.editor.engine.events), r = new TL.timelapse.Renderer(tl);
  const pi = tl.items.findIndex((it) => it.ev.type === 'paper');
  r.seek(tl.items[pi].start - 1); const before = r.engine.bg;
  r.seek(tl.total); const after = r.engine.bg;
  const fin = TL.timelapse.build(TL.app.editor.engine.events, { mode: 'final' }), rf = new TL.timelapse.Renderer(fin);
  rf.seek(fin.total);
  return { before, after, final: rf.engine.bg };
});
check('タイムラプス：変える前は白、変えたあとはクリーム', tlc.before === '#ffffff' && tlc.after === CREAM, JSON.stringify(tlc));
check('タイムラプス（残ったものだけ）も最後はクリーム', tlc.final === CREAM);
// 画面全体のタイムラプス：紙の色の欄を測れていて、色を変えたところにカーソルが行く
const scr = await page.evaluate(() => {
  const g = TL.screen.measure(), ev = TL.app.editor.engine.events;
  const tl = TL.timelapse.build(ev, { screen: true }), S = new TL.screen.Script(tl, { engine: TL.app.editor.engine, doc: TL.app.editor.doc, geo: g });
  return { papers: g.panel.papers.length, pen: g.panel.papers.filter((b) => b.pen).length, target: S.targets.some((t) => t.ui === 'paper') };
});
check('画面全体のタイムラプス：紙の色の欄と、色を変える操作', scr.papers === 5 && scr.pen === 1 && scr.target, JSON.stringify(scr));

// 開き直す：控えの絵が保存されるのを待ってから
await page.evaluate(async () => { const ed = TL.app.editor; await ed.writer.flush(); await ed.savePicture(); await ed._picSaving; });
const pic = await page.evaluate(async () => { const ed = TL.app.editor, p = await TL.storage.getPicture(ed.doc.id); return p.marks === ed.engine.events.filter((e) => e.type !== 'screen').length; });
check('紙の色だけ変えても、控えの絵の記録が最新になる', pic);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(200);
const card = await page.$eval('.card-thumb', (n) => getComputedStyle(n).backgroundColor);
check('作品一覧のカードの下地もクリーム', card === 'rgb(246, 241, 228)', card);
await page.reload(); await page.waitForSelector('#gallery:not([hidden])');
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400); await frame();
check('開き直してもクリーム', await bg() === CREAM && (await pressed())[0] === CREAM && await shown() === CREAM.slice(1), await shown());
check('エラーなし', !errors.length, errors.join(' | '));
await browser.close();
process.exit(fail ? 1 : 0);
