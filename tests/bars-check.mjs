// 上下のバーと右の欄の確認：
//   表示の大きさ（画面にちょうど収まる大きさが 100%・スライダー・「−」「＋」「全体」）・右の欄を閉じる／帯から開く・
//   作業時間（1分以上の空きと、作品を開くまでのあいだは数えない）・作品一覧にも作業時間・画面全体のタイムラプスで描き直せる
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const browser = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 860 } });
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
const frame = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const zoom = () => page.evaluate(() => { const v = TL.app.editor.view; return { label: document.querySelector('#zoom-label').textContent, rel: v.view.s / v.fitScale(), slider: +document.querySelector('#zoom-slider').value }; });

// 上のバー：取り消しは題名の右、右側は PNG・タイムラプス・? だけ。下のバーにリボンはない
const bar = await page.evaluate(() => {
  const ids = [...document.querySelectorAll('.topbar > *')].map((n) => n.id || n.className);
  return { ids, ribbon: !!document.querySelector('#ribbon-mini'), layersBtn: !!document.querySelector('#btn-layers') };
});
check('取り消し・やり直しは題名のすぐ右', bar.ids.indexOf('doc-title') + 1 === bar.ids.indexOf('group'), bar.ids.join(','));
check('上のバーにレイヤーのボタンはなく、下のバーにリボンはない', !bar.layersBtn && !bar.ribbon);

// 表示の大きさ
let z = await zoom();
check('開いたときは 100%（画面にちょうど収まる大きさ）', z.label === '100%' && Math.abs(z.rel - 1) < 0.01, JSON.stringify(z));
await page.click('#zoom-in'); await frame();
z = await zoom();
check('「＋」で大きくなる', z.label === '125%' && z.slider > 333, JSON.stringify(z));
await page.click('#zoom-out'); await page.click('#zoom-out'); await frame();
check('「−」で小さくなる', (await zoom()).label === '80%');
await page.$eval('#zoom-slider', (el) => { el.focus(); el.value = 1000; el.dispatchEvent(new Event('input', { bubbles: true })); });
await frame();
z = await zoom();
check('スライダーを右端にすると 1600%', z.label === '1600%', JSON.stringify(z));
await page.$eval('#zoom-slider', (el) => { el.value = 0; el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); });
await frame();
check('左端にすると 25%', (await zoom()).label === '25%');
await page.click('#zoom-fit'); await frame();
z = await zoom();
check('「全体」で 100% に戻り、スライダーも戻る', z.label === '100%' && z.slider === 333, JSON.stringify(z));
await page.keyboard.press('Meta+Equal'); await frame();
check('⌘＋でも変わり、表示も追いつく', (await zoom()).label === '125%');
await page.keyboard.press('Meta+0'); await frame();

// 右の欄を閉じる・帯から開く
await page.click('#layers-close'); await frame(); await frame();
let st = await page.evaluate(() => ({ panel: document.querySelector('#layers-panel').hidden, strip: !document.querySelector('#layers-strip').hidden, w: document.querySelector('#layers-strip').getBoundingClientRect().width, open: TL.app.editor.layersOpen }));
check('「閉じる」で右の欄が閉じ、右端に細い帯が出る', st.panel && st.strip && st.w > 20 && st.w < 40 && !st.open, JSON.stringify(st));
check('閉じても表示の大きさの数字は画面に合わせて出し直す', /^\d+%$/.test((await zoom()).label));
await page.click('#layers-strip'); await frame();
st = await page.evaluate(() => ({ panel: document.querySelector('#layers-panel').hidden, strip: !document.querySelector('#layers-strip').hidden }));
check('帯を押すと開く', !st.panel && !st.strip);

// 作業時間：1分以上空いたところと、作品を開くまでは数えない
const wt = await page.evaluate(() => {
  const s = (t, pts) => ({ type: 'stroke', id: 'x' + t, t, layer: 'L', brush: 'pen', color: '#000000', size: 4, opacity: 1, pts: new Float32Array(pts) });
  const ev = [
    { type: 'init', t: 1000, width: 10, height: 10, layer: { id: 'L' } },
    s(2000, [0, 0, 1, 0, 5, 5, 1, 500]),          // 0.5 秒引く（init から 1 秒は作業）
    s(12500, [0, 0, 1, 0, 5, 5, 1, 500]),         // 10 秒空いて（作業）0.5 秒
    s(12500 + 500 + 90000, [0, 0, 1, 0, 5, 5, 1, 500]), // 90 秒空いた（休憩）
    { type: 'screen', k: 'view', t: 103500 + 3000, s: 1, full: 1 }, // 開き直し（3 秒空いても数えない）
    { type: 'screen', k: 'view', t: 103500 + 5000, s: 2 },          // 2 秒後に拡大（作業）
  ];
  return TL.timelapse.workTime(ev);
});
check('作業時間：1分以上の空きと、作品を開くまでは数えない', wt === 1000 + 500 + 10000 + 500 + 500 + 2000, `${wt} ms`);

// 下のバーと作品一覧に作業時間が出る
await page.mouse.move(700, 400); await page.mouse.down();
for (let i = 0; i <= 12; i++) { await page.mouse.move(700 + i * 15, 400 + i * 5); await page.waitForTimeout(20); }
await page.mouse.up();
await page.waitForTimeout(200);
const meta = await page.textContent('#process-meta');
check('下のバーに線の本数と作業時間', /^1本　作業時間 \d+:\d\d$/.test(meta), meta);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(300);
const sub = await page.textContent('.card-sub');
check('作品一覧のカードにも作業時間', sub.includes('作業時間 ') && sub.includes('1本'), sub);
// 作業時間を覚えていない作品は、一覧を開いたときに数えて覚える
await page.evaluate(async () => { const [d] = await TL.storage.listDocs(); delete d.work; await TL.storage.putDoc(d); });
await page.reload(); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(800);
const back = await page.evaluate(async () => ({ sub: document.querySelector('.card-sub').textContent, work: (await TL.storage.listDocs())[0].work }));
check('前の版の作品も、一覧を開くと作業時間を数えて覚える', back.sub.includes('作業時間 ') && back.work > 0, JSON.stringify(back));

// 作品一覧の日時は、最後に絵を変えた日時（開いただけ・題名を変えただけでは変わらない）
const upd = () => page.evaluate(async () => (await TL.storage.listDocs())[0].updated);
const u0 = await upd();
await page.waitForTimeout(1100);
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400);
await page.mouse.wheel(0, 120); await page.waitForTimeout(200); // 表示を動かすだけ
await page.fill('#doc-title', '題名を変えた'); await page.press('#doc-title', 'Enter'); await page.waitForTimeout(200);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(300);
const u1 = await upd();
check('開いて表示を動かし、題名を変えただけでは、一覧の日時は変わらない', u1 === u0, `${u0} / ${u1}`);
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400);
await page.mouse.move(700, 300); await page.mouse.down(); await page.mouse.move(800, 340, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(200);
await page.click('#btn-back'); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(300);
const u2 = await upd();
check('描くと、一覧の日時はその時刻になる', u2 > u0 + 1000, `${u0} → ${u2}`);
// 前の版で開いただけで日時が進んでしまった作品は、一覧を開いたときに直す
await page.evaluate(async () => { const [d] = await TL.storage.listDocs(); d.updated = Date.now() + 86400000; delete d.edited; await TL.storage.putDoc(d); });
await page.reload(); await page.waitForSelector('#gallery:not([hidden])'); await page.waitForTimeout(800);
const fixed = await page.evaluate(async () => { const [d] = await TL.storage.listDocs(); return { updated: d.updated, edited: d.edited }; });
check('前の版で進んでしまった日時は、記録から直す', fixed.updated === u2 && fixed.edited === 1, JSON.stringify(fixed));

// 画面全体のタイムラプス：右の欄を閉じた様子も描ける
await page.click('.card-thumb'); await page.waitForSelector('#editor:not([hidden])'); await page.waitForTimeout(400);
await page.click('#layers-close'); await page.waitForTimeout(300);
await page.evaluate(() => TL.app.editor._flushUI());
await page.click('#btn-timelapse'); await page.waitForTimeout(300);
await page.selectOption('#tl-crop', 'screen'); await page.waitForTimeout(300);
await page.evaluate(() => { const t = TL.app.timelapse; t.head = t.tl.total; t.render(); });
await page.waitForTimeout(600);
await page.locator('#tl-canvas').screenshot({ path: 'out/e2e/bars-screen.png' });
check('画面全体のタイムラプスを描いてもエラーにならない', errors.length === 0, errors.join(' / '));

check('エラーなし', errors.length === 0, errors.join(' / '));
await browser.close();
process.exit(fail ? 1 : 0);
