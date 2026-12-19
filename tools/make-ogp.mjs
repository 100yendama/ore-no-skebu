// OGP 画像を作る：tools/ogp/ogp.html に絵（tools/ogp/ogp.skebu）を渡して 1200×630 で撮り、app/ogp.png に書き出す
//   node tools/make-ogp.mjs
import { chromium } from 'playwright-core';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
const root = fileURLToPath(new URL('..', import.meta.url));
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
const p = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage();
const { events } = JSON.parse(gunzipSync(readFileSync(root + 'tools/ogp/ogp.skebu')));
await p.addInitScript((ev) => { window.OGP_EVENTS = ev; }, events);
p.on('pageerror', (e) => { console.error(e.message); process.exitCode = 1; });
// 線の多い絵は描くのに時間がかかるので、読み込みを待たずに進み、描き終わるまで待つ
await p.goto(pathToFileURL(root + 'tools/ogp/ogp.html').href, { timeout: 0, waitUntil: 'commit' });
await p.waitForSelector('body[data-ready]', { timeout: 300000 });
await p.waitForTimeout(300);
await p.screenshot({ path: root + 'app/ogp.png' });
await b.close();
console.log('app/ogp.png');
