// スマホ非対応の確認：スマホ（縦・横）では案内だけを出し、タブレットと狭い窓のパソコンではふつうに使える
import { chromium } from 'playwright-core';
import { pathToFileURL } from 'node:url';
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
let fail = 0;
const check = (name, ok, info = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${info}`); if (!ok) fail++; };
const cases = [
  ['スマホ縦', 393, 852, true, true], ['スマホ横', 852, 393, true, true],
  ['iPad mini 縦', 744, 1133, true, false], ['タブレット横', 1180, 820, true, false],
  ['パソコンの狭い窓', 500, 500, false, false],
];
for (const [name, w, h, touch, blocked] of cases) {
  const p = await (await b.newContext({ viewport: { width: w, height: h }, isMobile: touch, hasTouch: touch })).newPage();
  await p.goto(pathToFileURL(process.cwd() + '/app/index.html').href);
  await p.waitForTimeout(400);
  const st = await p.evaluate(() => ({ msg: getComputedStyle(document.querySelector('#no-phone')).display !== 'none', gallery: document.querySelector('#gallery').getBoundingClientRect().height > 0 }));
  check(`${name}（${w}×${h}）：${blocked ? '案内だけを出す' : 'ふつうに使える'}`, st.msg === blocked && st.gallery === !blocked, JSON.stringify(st));
  if (name === 'スマホ縦') await p.screenshot({ path: 'out/e2e/no-phone.png' });
}
await b.close();
process.exit(fail ? 1 : 0);
