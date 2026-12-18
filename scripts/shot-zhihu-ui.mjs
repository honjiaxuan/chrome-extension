// 一次性截图：加载未打包扩展，打开 popup 与屏蔽词管理页，用于人工看一眼布局
//   NODE_PATH=/home/hjx/node_modules node scripts/shot-zhihu-ui.mjs /tmp/hjx-popup.png /tmp/hjx-manage.png
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const popupOut = process.argv[2] || '/tmp/hjx-popup.png';
const manageOut = process.argv[3] || '/tmp/hjx-manage.png';
const profile = mkdtempSync(join(tmpdir(), 'hjx-shot-zhihu-'));

const context = await chromium.launchPersistentContext(profile, {
  headless: true,
  channel: 'chromium',
  viewport: { width: 380, height: 600 },
  args: [`--disable-extensions-except=${root}`, `--load-extension=${root}`, '--no-sandbox']
});

let sw = context.serviceWorkers()[0];
if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
const extensionId = new URL(sw.url()).host;

const popup = await context.newPage();
await popup.goto(`chrome-extension://${extensionId}/popup.html`);
await popup.waitForSelector('#new-word');
await popup.evaluate(async () => {
  await ZhihuFilterStorage.save([
    '明星八卦',
    '如何看待',
    '裁员',
    'AI 投资',
    '行业内幕',
    '学历焦虑',
    '相亲',
    '房价',
    '考公',
    '副业推荐'
  ]);
});
await popup.waitForTimeout(300);
const popupHeight = await popup.evaluate(() => Math.max(document.body.scrollHeight, 1));
console.log('popup content height=' + popupHeight);
await popup.setViewportSize({ width: 380, height: popupHeight });
await popup.waitForTimeout(100);
await popup.screenshot({ path: popupOut });

const manage = await context.newPage();
await manage.setViewportSize({ width: 1280, height: 900 });
await manage.goto(`chrome-extension://${extensionId}/zhihu_manage.html`);
await manage.waitForSelector('#word-list');
await manage.waitForTimeout(300);
await manage.screenshot({ path: manageOut, fullPage: true });

console.log(popupOut + ' ' + manageOut);

await context.close();
rmSync(profile, { recursive: true, force: true });
