#!/usr/bin/env node
// tab_count_icon.js 单测（不需要浏览器）
//   node scripts/unit-tab-count-icon.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

let passed = 0;
const failures = [];
function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log('  ok   ' + name);
  } else {
    failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  FAIL ' + name + (detail ? ' — ' + detail : ''));
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---------- OffscreenCanvas 桩 ----------

const canvasInstances = [];
class FakeOffscreenCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.ctx = {
      fillStyle: '',
      font: '',
      textAlign: '',
      textBaseline: '',
      fills: [],
      text: null,
      roundRects: [],
      beginPath() {},
      roundRect(...args) {
        this.roundRects.push(args);
      },
      rect() {},
      fill() {
        this.fills.push(this.fillStyle);
      },
      measureText(text) {
        const match = /(\d+(?:\.\d+)?)px/.exec(this.font);
        const px = match ? Number(match[1]) : 10;
        return { width: text.length * px * 0.6 };
      },
      fillText(text, x, y) {
        this.text = text;
        this.textX = x;
        this.textY = y;
      },
      getImageData(x, y, w, h) {
        return { width: w, height: h, canvas: this };
      }
    };
    canvasInstances.push(this);
  }
  getContext() {
    return this.ctx;
  }
}

// ---------- chrome 桩 ----------

const windowCounts = new Map([[1, 3], [2, 7]]);
let currentWindowId = 1;
let queryHandler = null;
const listeners = {
  created: [],
  removed: [],
  replaced: [],
  attached: [],
  detached: [],
  focusChanged: [],
  windowRemoved: [],
  startup: [],
  installed: []
};
const setIconCalls = [];
let lastIconSet = null;
let queryCalls = [];

function makeTabs(count, windowId) {
  return Array.from({ length: count }, (_, i) => ({ id: i + 1, windowId, active: i === 0 }));
}

const fakeChrome = {
  tabs: {
    query: async (query) => {
      queryCalls.push(query);
      const count =
        typeof query.windowId === 'number'
          ? windowCounts.get(query.windowId)
          : windowCounts.get(currentWindowId);
      const result = count === undefined ? null : makeTabs(count, query.windowId ?? currentWindowId);
      if (queryHandler) return queryHandler(query, result, makeTabs);
      if (!result) throw new Error('No window with id ' + query.windowId);
      return result;
    },
    onCreated: { addListener: (fn) => listeners.created.push(fn) },
    onRemoved: { addListener: (fn) => listeners.removed.push(fn) },
    onReplaced: { addListener: (fn) => listeners.replaced.push(fn) },
    onAttached: { addListener: (fn) => listeners.attached.push(fn) },
    onDetached: { addListener: (fn) => listeners.detached.push(fn) }
  },
  windows: {
    WINDOW_ID_NONE: -1,
    onFocusChanged: { addListener: (fn) => listeners.focusChanged.push(fn) },
    onRemoved: { addListener: (fn) => listeners.windowRemoved.push(fn) }
  },
  action: {
    async setIcon(details) {
      setIconCalls.push(details);
      lastIconSet = details.imageData;
    }
    // 故意不提供 setBadgeText：图标计数模块不应触碰原生角标
  },
  runtime: {
    onStartup: { addListener: (fn) => listeners.startup.push(fn) },
    onInstalled: { addListener: (fn) => listeners.installed.push(fn) }
  }
};

const ctx = vm.createContext({
  console,
  chrome: fakeChrome,
  OffscreenCanvas: FakeOffscreenCanvas,
  setTimeout,
  clearTimeout
});
vm.runInContext(readFileSync(join(root, 'tab_count_icon.js'), 'utf8'), ctx);
const api = ctx.HJX_TAB_COUNT_ICON;

console.log('\n[1] formatCount / fitFontPx');
check('正常数字转字符串', api.formatCount(12) === '12');
check('0 显示 0', api.formatCount(0) === '0');
check('负数回退 0', api.formatCount(-3) === '0');
check('非数字回退 0', api.formatCount('abc') === '0');
check('小数向下取整', api.formatCount(7.8) === '7');

{
  const width = (text, px) => text.length * px * 0.6;
  const small = api.fitFontPx(16, '9', width);
  check('16px 单数字用默认字号 12', small === 12, 'fontPx=' + small);
  const large = api.fitFontPx(16, '88888', width);
  check('放不下时缩小字号但不低于下限 6', large === 6, 'fontPx=' + large);
  const mid = api.fitFontPx(32, '888', width);
  check('32px 三位数会缩小字号', mid < 25 && mid >= 13, 'fontPx=' + mid);
}

console.log('\n[2] 画图标');
canvasInstances.length = 0;
const icons = api.buildIconSet(27);
check('生成 16 与 32 两个尺寸', Object.keys(icons).map(Number).sort((a, b) => a - b).join(',') === '16,32');
check('16px ImageData 尺寸正确', icons[16].width === 16 && icons[16].height === 16);
check('32px ImageData 尺寸正确', icons[32].width === 32 && icons[32].height === 32);
const [canvas16, canvas32] = canvasInstances;
check('画布尺寸传对了', canvas16.width === 16 && canvas32.width === 32);
check('先画红底再画白字', canvas16.ctx.fills.join(',') === '#d93025', canvas16.ctx.fills.join(','));
check('数字文本正确', canvas16.ctx.text === '27' && canvas32.ctx.text === '27');
check('圆角矩形参数用整张图标', canvas16.ctx.roundRects.length === 1 && canvas16.ctx.roundRects[0][0] === 1);
check('文字居中绘制', canvas16.ctx.textAlign === 'center' && canvas16.ctx.textBaseline === 'middle');
check('字体为加粗 Segoe UI', /^bold \d+px "Segoe UI", Arial, sans-serif$/.test(canvas16.ctx.font), canvas16.ctx.font);

(async () => {
  console.log('\n[3] init 与初始刷新');
  api.init();
  api.init();
  check('init 幂等（每种监听器都只 1 个）',
    listeners.created.length === 1 &&
      listeners.removed.length === 1 &&
      listeners.replaced.length === 1 &&
      listeners.attached.length === 1 &&
      listeners.detached.length === 1 &&
      listeners.focusChanged.length === 1 &&
      listeners.windowRemoved.length === 1,
    `created=${listeners.created.length},focus=${listeners.focusChanged.length}`);
  await sleep(40);
  check('初始图标计数为当前窗口 3 个标签', api.getLastCount() === 3, 'last=' + api.getLastCount());
  check('setIcon 传了 16/32 尺寸', setIconCalls.length === 1 && Object.keys(lastIconSet).sort().join(',') === '16,32');
  check('初始使用 currentWindow 查询', queryCalls.length > 0 && queryCalls[0].currentWindow === true);
  check('没有调用任何 badge 方法', !('setBadgeText' in fakeChrome.action));

  console.log('\n[4] 事件去抖与数量不变跳过重绘');
  const callsBefore = setIconCalls.length;
  windowCounts.set(1, 5);
  listeners.created[0]();
  listeners.created[0]();
  listeners.created[0]();
  await sleep(80);
  check('连续三个事件只画一次', setIconCalls.length === callsBefore + 1, 'calls=' + (setIconCalls.length - callsBefore));
  check('图标更新为 5', api.getLastCount() === 5);
  listeners.removed[0]();
  await sleep(80);
  check('标签数没变时跳过 setIcon', setIconCalls.length === callsBefore + 1, 'calls=' + (setIconCalls.length - callsBefore));

  console.log('\n[5] 切换窗口与无效焦点');
  windowCounts.set(1, 4);
  windowCounts.set(2, 9);
  listeners.focusChanged[0](2);
  await sleep(80);
  check('聚焦窗口记录为 2', api.getFocusedWindowId() === 2);
  check('图标更新为窗口 2 的 9', api.getLastCount() === 9);
  const beforeNone = setIconCalls.length;
  listeners.focusChanged[0](-1);
  await sleep(80);
  check('WINDOW_ID_NONE 不清空当前窗口', api.getFocusedWindowId() === 2);
  check('切换到无效焦点不重复重绘', setIconCalls.length === beforeNone);

  listeners.windowRemoved[0](2);
  await sleep(80);
  check('窗口关闭后清空 focusedWindowId', api.getFocusedWindowId() === null);
  check('回退 currentWindow 数量为 4', api.getLastCount() === 4);
  currentWindowId = 1;

  console.log('\n[6] 窗口关闭后 query 失败回退');
  listeners.focusChanged[0](2);
  await sleep(80);
  const beforeFail = setIconCalls.length;
  windowCounts.delete(2);
  windowCounts.set(1, 6);
  await api.refresh();
  check('查询关闭窗口失败后回退 currentWindow 并更新为 6', api.getLastCount() === 6, 'last=' + api.getLastCount());
  check('回退后清空失效窗口', api.getFocusedWindowId() === null);
  check('确实触发了新的 setIcon', setIconCalls.length === beforeFail + 1);

  console.log('\n[7] 并发刷新防旧结果覆盖');
  let resolveOldQuery;
  let queryNumber = 0;
  queryHandler = (query, result, make) => {
    queryNumber += 1;
    if (queryNumber === 1) {
      return new Promise((resolve) => {
        resolveOldQuery = () => resolve(make(2, 1));
      });
    }
    return Promise.resolve(make(8, 1));
  };
  const stale = api.refresh();
  await sleep(10);
  const fresh = api.refresh();
  await sleep(10);
  resolveOldQuery();
  await Promise.all([stale, fresh]);
  await sleep(10);
  check('旧的慢查询不会覆盖新数量 8', api.getLastCount() === 8, 'last=' + api.getLastCount());
  queryHandler = null;

  console.log('\n[8] runtime 启动事件会立即刷新');
  windowCounts.set(1, 2);
  listeners.startup[0]();
  await sleep(20);
  check('onStartup 后数量更新为 2', api.getLastCount() === 2, 'last=' + api.getLastCount());
  windowCounts.set(1, 1);
  listeners.installed[0]();
  await sleep(20);
  check('onInstalled 后数量更新为 1', api.getLastCount() === 1, 'last=' + api.getLastCount());

  console.log('\n----------------------------------------');
  if (failures.length) {
    console.log('失败 ' + failures.length + ' 条 / 通过 ' + passed + ' 条');
    for (const f of failures) console.log(' - ' + f);
    process.exit(1);
  }
  console.log('全部通过 ✅ (' + passed + ' 项)');
})();
