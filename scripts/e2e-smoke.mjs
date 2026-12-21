// 真浏览器冒烟测试：加载未打包扩展，验证后台路由、设置页与内容脚本
// 运行：
//   NODE_PATH=/home/hjx/node_modules node scripts/e2e-smoke.mjs
// 或先 `npm i -D playwright` 后 `node scripts/e2e-smoke.mjs`
//
// 用 channel:'chromium' 的新 headless 模式，扩展才真的会被加载
// （默认 headless shell 不支持扩展）。
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const profile = mkdtempSync(join(tmpdir(), 'hjx-ext-'));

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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, timeout = 6000, interval = 100) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await fn()) return true;
    await sleep(interval);
  }
  return false;
}

// 页面里注入的 chrome API 桩：记录 sendMessage，提供 storage + onChanged
const CHROME_STUB = (state) => {
  window.__hjx = { messages: [], state: state || {}, listeners: [], syncData: { ...((state || {}).__sync || {}) } };
  const readArea = (data, keys) => {
    if (typeof keys === 'string') return { [keys]: data[keys] };
    if (Array.isArray(keys)) return Object.fromEntries(keys.map((key) => [key, data[key]]));
    if (keys && typeof keys === 'object') {
      return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, data[key] ?? fallback]));
    }
    return { ...data };
  };
  const makeArea = (getData, writable) => ({
    get: (keys) => Promise.resolve(readArea(getData(), keys)),
    ...(writable ? {
      set: (values) => { Object.assign(getData(), structuredClone(values)); return Promise.resolve(); },
      remove: (keys) => {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete getData()[key];
        return Promise.resolve();
      }
    } : {})
  });
  const api = window.chrome || {};
  api.storage = {
    local: makeArea(() => window.__hjx.state, false),
    sync: makeArea(() => window.__hjx.syncData, true),
    onChanged: {
      addListener: (fn) => window.__hjx.listeners.push(fn)
    }
  };
  api.runtime = {
    sendMessage: (msg) => {
      window.__hjx.messages.push(msg);
      return Promise.resolve({ success: true });
    },
    getManifest: () => ({ version: 'test' })
  };
  try {
    Object.defineProperty(window, 'chrome', { value: api, configurable: true, writable: true });
  } catch (e) {
    window.chrome = api;
  }
};

async function newStubbedPage(pageCtx, url, html, state) {
  const page = await pageCtx.newPage();
  await page.route('**/*', (route) => {
    // 只给主文档返回测试 HTML，其它请求直接 abort（避免和扩展的注入互相干扰）
    if (route.request().resourceType() === 'document') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.abort();
  });
  await page.addInitScript(CHROME_STUB, state || {});
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

async function inject(page, ...files) {
  for (const file of files) {
    await page.addScriptTag({ path: join(root, file) });
  }
}

// 给“带扩展”的上下文用：只返回主文档，其它请求 abort，但保留真实 chrome API
async function newRoutedPage(context, url, html = '<!doctype html><html><body>page</body></html>') {
  const page = await context.newPage();
  await page.route('**/*', (route) => {
    if (route.request().resourceType() === 'document') {
      return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
    }
    return route.abort();
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
}

const wnacgHtml = `<!doctype html><html><body>
  <ul id="list">
    <li class="li gallary_item" id="cat"><div class="pic_box cate-12"></div><div class="title"><a href="#">单行本分类</a></div></li>
    <li class="li gallary_item" id="kw"><div class="pic_box cate-1"></div><div class="title"><a href="#">覚醒 催眠  vol.1</a></div></li>
    <li class="li gallary_item" id="clean"><div class="pic_box cate-1"></div><div class="title"><a href="#">[漢化] タイトル (COMIC BAVEL)</a></div></li>
  </ul>
</body></html>`;

const aiHtml = `<!doctype html><html><body>
  <div id="prompt-textarea" class="ProseMirror" contenteditable="true" role="textbox"></div>
  <button data-testid="send-button" id="send">Send</button>
  <div id="out"></div>
  <script>
    window.__sent = 0;
    document.getElementById('send').addEventListener('click', () => {
      window.__sent += 1;
      document.getElementById('out').textContent = String(window.__sent);
    });
  </script>
</body></html>`;

const zhihuHtml = '<!doctype html><html><body><h1>zhihu</h1></body></html>';

(async () => {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true,
    channel: 'chromium',
    args: [
      `--disable-extensions-except=${root}`,
      `--load-extension=${root}`,
      '--no-sandbox'
    ]
  });

  let sw = context.serviceWorkers()[0];
  if (!sw) {
    try {
      sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    } catch (e) {
      console.log('无法加载扩展 service worker:', e.message);
      await context.close();
      process.exit(1);
    }
  }
  const extensionId = new URL(sw.url()).host;
  console.log('\n扩展已加载: ' + extensionId);

  // 内容脚本测试用不带扩展的浏览器，否则真扩展会同时对同一域名注入，
  // 两个 content.js 会互相把对方隐藏的元素恢复回来（DOM 属性是共享的）。
  const plainBrowser = await chromium.launch({ channel: 'chromium', headless: true, args: ['--no-sandbox'] });
  const pageCtx = await plainBrowser.newContext();

  // ---------- 1. manifest / 后台基础 ----------
  console.log('\n[1] 扩展与后台');
  const manifestVersion = await sw.evaluate(() => chrome.runtime.getManifest().version);
  const packageVersion = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version.replace(/\.0$/, '');
  check('manifest 版本与 package.json 一致', manifestVersion === packageVersion, `manifest ${manifestVersion} / package ${packageVersion}`);

  const manifestJson = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  check(
    '工具栏图标改走 popup.html',
    manifestJson.action?.default_popup === 'popup.html' && !!manifestJson.action?.default_icon,
    JSON.stringify(manifestJson.action)
  );
  check(
    '扩展选项页（Options）指向 settings.html，不是 OneTab 的 options.html',
    manifestJson.options_ui?.page === 'settings.html' && manifestJson.options_ui?.open_in_tab === true,
    JSON.stringify(manifestJson.options_ui)
  );

  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${extensionId}/settings.html`);
  await settings.waitForSelector('#keyword-list');
  const settingsCards = ['access-block', 'content-filter', 'zhihu-filter-enabled', 'auto-mute', 'dedupe-enabled', 'tab-overflow', 'ai-shortcuts'];
  const missingCards = [];
  for (const id of settingsCards) {
    if ((await settings.locator('#' + id).count()) !== 1) missingCards.push(id);
  }
  check('设置页是整页，七个功能区都在', missingCards.length === 0, 'missing=' + missingCards.join(','));

  const pong = await settings.evaluate(() => chrome.runtime.sendMessage({ type: 'corePing' }));
  check('corePing 与 manifest 版本一致', pong?.result?.pong === manifestVersion, JSON.stringify(pong));

  // 工具栏图标数量：后台模块加载、初始值、随开/关标签变化
  check(
    '后台加载了 tab_count_icon 模块',
    await sw.evaluate(() => typeof HJX_TAB_COUNT_ICON === 'object' && typeof HJX_TAB_COUNT_ICON.getLastCount === 'function')
  );
  check(
    '图标初始计数等于当前窗口标签数',
    await waitFor(async () => {
      const info = await sw.evaluate(async () => ({
        last: HJX_TAB_COUNT_ICON.getLastCount(),
        actual: (await chrome.tabs.query({ currentWindow: true })).length
      }));
      return typeof info.last === 'number' && info.last > 0 && info.last === info.actual;
    }, 5000),
    JSON.stringify(await sw.evaluate(async () => ({
      last: HJX_TAB_COUNT_ICON.getLastCount(),
      actual: (await chrome.tabs.query({ currentWindow: true })).length
    })))
  );
  const countBeforeIconTab = await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount());
  const iconTestPage = await context.newPage();
  await iconTestPage.goto('about:blank');
  check(
    '新开标签后图标计数 +1',
    await waitFor(async () => (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount())) === countBeforeIconTab + 1, 5000),
    'before=' + countBeforeIconTab + ' last=' + (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount()))
  );
  await iconTestPage.close();
  check(
    '关闭标签后图标计数 -1',
    await waitFor(async () => (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount())) === countBeforeIconTab, 5000),
    'expected=' + countBeforeIconTab + ' last=' + (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount()))
  );

  // OneTab 页面用的是打补丁后的 bundle（版本常量改成读 manifest），
  // 这里确认它和后台的 corePing 校验没有失配。
  const onetab = await context.newPage();
  const onetabErrors = [];
  onetab.on('console', (msg) => {
    if (msg.type() === 'error') onetabErrors.push(msg.text());
  });
  await onetab.goto(`chrome-extension://${extensionId}/onetab.html`);
  const onetabRendered = await onetab
    .waitForFunction(() => (document.getElementById('contentAreaDiv')?.children.length || 0) > 0, null, {
      timeout: 10000
    })
    .then(() => true)
    .catch(() => false);
  check('OneTab 页面能初始化', onetabRendered);
  check(
    'OneTab 版本校验通过',
    !onetabErrors.join(' ').includes('core version mismatch'),
    onetabErrors.join(' | ')
  );
  await onetab.close();

  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.waitForSelector('#extension-version');
  check(
    'options 页版本号从 manifest 读取',
    (await options.textContent('#extension-version')) === 'OneTab build · v' + manifestVersion,
    await options.textContent('#extension-version')
  );
  await options.close();

  // ---------- 2. settings UI ----------
  console.log('\n[2] settings');
  check('版本号渲染', (await settings.textContent('#version')) === 'v' + manifestVersion);
  const namedControls = [
    'access-block',
    'content-filter',
    'zhihu-filter-enabled',
    'auto-mute',
    'dedupe-enabled',
    'tab-overflow',
    'overflow-threshold',
    'ai-shortcuts',
    'ai-gemini',
    'ai-chatgpt',
    'ai-claude'
  ];
  const missingControls = [];
  for (const id of namedControls) {
    if ((await settings.locator('#' + id).count()) !== 1) missingControls.push(id);
  }
  check('设置页的开关/输入框按 id 全部存在', missingControls.length === 0, 'missing=' + missingControls.join(','));

  // 知乎标题过滤：同步词表 + 独立开关 + 设置页实时计数
  await settings.evaluate(async () => {
    await ZhihuFilterStorage.save(['测试屏蔽词', '投资']);
  });
  check(
    '设置页显示知乎屏蔽词数',
    await waitFor(async () => (await settings.textContent('#zhihu-word-count')) === '2', 5000),
    await settings.textContent('#zhihu-word-count')
  );
  await settings.uncheck('#zhihu-filter-enabled');
  check(
    '知乎标题过滤开关写入 storage',
    await waitFor(async () => (await settings.evaluate(() => chrome.storage.local.get('zhihuFilterEnabled'))).zhihuFilterEnabled === false)
  );
  await settings.check('#zhihu-filter-enabled');
  await settings.waitForTimeout(100);

  await settings.fill('#keyword-input', '测试关键词');
  await settings.click('#add-keyword');
  check(
    '关键词写入 storage',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('blockedKeywords'));
      return Array.isArray(data.blockedKeywords) && data.blockedKeywords.includes('测试关键词');
    })
  );
  check('关键词出现在列表', (await settings.textContent('#keyword-list')).includes('测试关键词'));

  await settings.click('#keyword-list button[data-keyword="测试关键词"]');
  check(
    '关键词可从列表删除',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('blockedKeywords'));
      return Array.isArray(data.blockedKeywords) && !data.blockedKeywords.includes('测试关键词');
    })
  );

  await settings.uncheck('#content-filter');
  check(
    '内容过滤开关写入 storage',
    await waitFor(async () => (await settings.evaluate(() => chrome.storage.local.get('contentFilterEnabled'))).contentFilterEnabled === false)
  );
  await settings.check('#content-filter');
  await settings.waitForTimeout(100);

  // 自动静音的域名管理
  await settings.fill('#domain-input', 'https://www.instagram.com/some/path');
  await settings.click('#add-domain');
  check(
    '域名归一化后写入 storage',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('autoMuteDomains'));
      return Array.isArray(data.autoMuteDomains) && data.autoMuteDomains.includes('instagram.com');
    })
  );
  check('归一化后的域名出现在列表', (await settings.textContent('#domain-list')).includes('instagram.com'));

  await settings.fill('#domain-input', 'not a domain');
  await settings.click('#add-domain');
  check('非法域名给出提示', (await settings.textContent('#domain-error')).trim().length > 0);

  await settings.fill('#domain-input', 'instagram.com');
  await settings.click('#add-domain');
  check('重复域名被拒绝', (await settings.textContent('#domain-error')).includes('已经'));

  await settings.click('#domain-list button[data-domain="instagram.com"]');
  check(
    '域名可以从列表删除',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('autoMuteDomains'));
      return Array.isArray(data.autoMuteDomains) && !data.autoMuteDomains.includes('instagram.com');
    })
  );

  // 标签超限自动归档的阈值
  await settings.fill('#overflow-threshold', '42');
  await settings.click('#save-overflow');
  check(
    '阈值写入 storage',
    await waitFor(async () => (await settings.evaluate(() => chrome.storage.local.get('tabOverflowThreshold'))).tabOverflowThreshold === 42)
  );
  await settings.fill('#overflow-threshold', '1');
  await settings.click('#save-overflow');
  check('越界阈值给出提示', (await settings.textContent('#overflow-error')).includes('5 到 500'));
  await settings.fill('#overflow-threshold', '50');
  await settings.click('#save-overflow');
  await settings.waitForTimeout(100);

  // ---------- 3. 后台消息路由（Na 死分支修复 / Ba 移动 / Da 删除） ----------
  console.log('\n[3] 后台消息路由');
  await settings.evaluate(async () => {
    await chrome.storage.local.clear();
    await chrome.storage.local.set({
      tabGroups: [
        { id: 'g1', createDate: 1, tabsMeta: [{ id: 't1', url: 'about:blank', title: 'A' }] },
        { id: 'g2', createDate: 2, tabsMeta: [{ id: 't2', url: 'about:blank', title: 'B' }] }
      ]
    });
  });

  const move = await settings.evaluate(() =>
    chrome.runtime.sendMessage({ type: 'Ba', args: ['g1', 'g2', 't1', 0] })
  );
  check('Ba 跨组移动返回成功', move && move.error === undefined, JSON.stringify(move));
  const afterMove = await settings.evaluate(() => chrome.storage.local.get('tabGroups'));
  const groupsAfterMove = afterMove.tabGroups || [];
  check(
    'Ba 真的移动了标签且清理空组',
    groupsAfterMove.length === 1 &&
      groupsAfterMove[0].id === 'g2' &&
      groupsAfterMove[0].tabsMeta.map((t) => t.id).join(',') === 't1,t2',
    JSON.stringify(groupsAfterMove)
  );

  await settings.evaluate(() =>
    chrome.storage.local.set({
      tabGroups: [{ id: 'g3', createDate: 3, tabsMeta: [
        { id: 'a', url: 'about:blank', title: 'A' },
        { id: 'b', url: 'about:blank', title: 'B' }
      ] }]
    })
  );
  const pagesBefore = context.pages().length;
  await settings.evaluate(() => chrome.runtime.sendMessage({ type: 'Na', args: ['g3', 'current'] }));
  const restored = await waitFor(() => context.pages().length >= pagesBefore + 2, 8000);
  check('Na 恢复整组会真的开标签（旧版死代码）', restored, `pages ${pagesBefore} -> ${context.pages().length}`);

  // 清理刚开的标签（保留 settings）
  for (const page of context.pages()) {
    if (page !== settings) await page.close();
  }

  const del = await settings.evaluate(() => chrome.runtime.sendMessage({ type: 'Da', args: ['g3'] }));
  const afterDel = await settings.evaluate(() => chrome.storage.local.get('tabGroups'));
  check('Da 删除分组', del && (afterDel.tabGroups || []).length === 0, JSON.stringify(afterDel));

  // ---------- 4. 内容脚本：wnacg 过滤 / 解锁还原 ----------
  console.log('\n[4] 内容脚本（wnacg）');
  const wnacg = await newStubbedPage(pageCtx, 'https://wnacg.com/albums.html', wnacgHtml, {
    extensionEnabled: true,
    contentFilterEnabled: true,
    unblockUntil: 0,
    blockedKeywords: ['催眠']
  });
  await inject(wnacg, 'config.js', 'content.js');
  await sleep(300);

  const hidden = async (id) => wnacg.evaluate((sel) => getComputedStyle(document.getElementById(sel)).display === 'none', id);
  check('分类 cate-12 被隐藏', await hidden('cat'));
  check('关键词命中的条目被隐藏', await hidden('kw'));
  check('标题被清洗', (await wnacg.textContent('#clean a')) === 'タイトル', await wnacg.textContent('#clean a'));

  await wnacg.evaluate(() => {
    window.__hjx.state.unblockUntil = Date.now() + 60000;
    window.__hjx.listeners.forEach((fn) =>
      fn({ unblockUntil: { newValue: window.__hjx.state.unblockUntil } }, 'local')
    );
  });
  await sleep(300);
  check('临时解锁后关键词条目恢复显示', !(await hidden('kw')));
  check(
    '临时解锁后标题还原成原文',
    (await wnacg.textContent('#clean a')) === '[漢化] タイトル (COMIC BAVEL)',
    await wnacg.textContent('#clean a')
  );
  await wnacg.close();

  const wnacgOff = await newStubbedPage(pageCtx, 'https://wnacg.com/albums.html', wnacgHtml, {
    extensionEnabled: true,
    contentFilterEnabled: false,
    unblockUntil: 0,
    blockedKeywords: ['催眠']
  });
  await inject(wnacgOff, 'config.js', 'content.js');
  await sleep(300);
  check(
    '关掉内容过滤后什么都不做',
    !(await wnacgOff.evaluate(() => getComputedStyle(document.getElementById('cat')).display === 'none')) &&
      !(await wnacgOff.evaluate(() => getComputedStyle(document.getElementById('kw')).display === 'none'))
  );
  await wnacgOff.close();

  // ---------- 5. 内容脚本：访问拦截（带查询参数也要命中） ----------
  console.log('\n[5] 内容脚本（访问拦截）');
  const zhihu = await newStubbedPage(pageCtx, 'https://www.zhihu.com/?utm_source=test', zhihuHtml, {
    extensionEnabled: true,
    contentFilterEnabled: true,
    unblockUntil: 0,
    blockedKeywords: []
  });
  await inject(zhihu, 'config.js', 'content.js');
  check(
    '知乎首页带查询参数仍然被拦截',
    await waitFor(async () => (await zhihu.evaluate(() => window.__hjx.messages)).some((m) => m.action === 'popAndRedirect'), 3000)
  );
  await zhihu.close();

  const zhihuQuestion = await newStubbedPage(pageCtx, 'https://www.zhihu.com/question/123', zhihuHtml, {
    extensionEnabled: true,
    contentFilterEnabled: true,
    unblockUntil: 0,
    blockedKeywords: []
  });
  await inject(zhihuQuestion, 'config.js', 'content.js');
  await sleep(400);
  check('问答页不拦截', (await zhihuQuestion.evaluate(() => window.__hjx.messages)).length === 0);

  await zhihuQuestion.evaluate(() => history.pushState({}, '', '/'));
  check(
    'SPA 跳转到首页后 1 秒内被拦截',
    await waitFor(
      async () => (await zhihuQuestion.evaluate(() => window.__hjx.messages)).some((m) => m.action === 'popAndRedirect'),
      3000
    )
  );
  await zhihuQuestion.close();

  // ---------- 5b. 知乎标题过滤内容脚本 ----------
  console.log('\n[5b] 知乎标题过滤');
  const zhihuFeedHtml = `<!doctype html><html><body>
    <div class="Card TopstoryItem" id="answer-match"><div class="ContentItem" data-zop='{"type":"answer","title":"测试"}'>
      <a class="ContentItem-title">测试屏蔽词怎么办？</a></div></div>
    <div class="Card TopstoryItem" id="article-match"><div class="ContentItem" data-zop='{"type":"article"}'>
      <a class="ContentItem-title">投资失败指南</a></div></div>
    <div class="Card TopstoryItem" id="answer-clean"><div class="ContentItem" data-zop='{"type":"answer"}'>
      <a class="ContentItem-title">怎样保持健康？</a></div></div>
  </body></html>`;
  const zhihuFilter = await newStubbedPage(pageCtx, 'https://www.zhihu.com/question/999', zhihuFeedHtml, {
    zhihuFilterEnabled: true,
    __sync: {
      zqfWordsMeta: { version: 2, chunkCount: 1, count: 2 },
      'zqfWordsChunk:0': ['测试屏蔽词', '投资']
    }
  });
  await inject(zhihuFilter, 'zhihu_filter_core.js', 'zhihu_filter_storage.js', 'zhihu_filter_content.js');
  await sleep(300);
  const hasZqfHidden = (id) =>
    zhihuFilter.evaluate((elementId) => document.getElementById(elementId).hasAttribute('data-zqf-hidden'), id);
  check('命中屏蔽词的 answer 卡片被标记隐藏', await hasZqfHidden('answer-match'));
  check('article 卡片不被隐藏', !(await hasZqfHidden('article-match')));
  check('未命中的 answer 卡片不被隐藏', !(await hasZqfHidden('answer-clean')));

  await zhihuFilter.evaluate(() => {
    const card = document.createElement('div');
    card.className = 'Card TopstoryItem';
    card.id = 'answer-late';
    const content = document.createElement('div');
    content.className = 'ContentItem';
    content.setAttribute('data-zop', JSON.stringify({ type: 'answer' }));
    const title = document.createElement('a');
    title.className = 'ContentItem-title';
    title.textContent = '投资新手入门';
    content.appendChild(title);
    card.appendChild(content);
    document.body.appendChild(card);
  });
  await sleep(200);
  check('新插入的 answer 卡片也会被隐藏', await hasZqfHidden('answer-late'));

  await zhihuFilter.evaluate(() => {
    window.__hjx.state.zhihuFilterEnabled = false;
    window.__hjx.listeners.forEach((fn) => fn({ zhihuFilterEnabled: { newValue: false } }, 'local'));
  });
  await sleep(100);
  check('关闭知乎标题过滤开关后恢复显示', !(await hasZqfHidden('answer-match')));

  await zhihuFilter.evaluate(() => {
    window.__hjx.state.zhihuFilterEnabled = true;
    window.__hjx.listeners.forEach((fn) => fn({ zhihuFilterEnabled: { newValue: true } }, 'local'));
    window.__hjx.syncData['zqfWordsChunk:0'] = ['健康'];
    window.__hjx.listeners.forEach((fn) =>
      fn({ 'zqfWordsChunk:0': { newValue: ['健康'] } }, 'sync')
    );
  });
  await sleep(300);
  check('同步词表更新后原命中卡片恢复', !(await hasZqfHidden('answer-match')));
  check('同步词表更新后新命中卡片隐藏', await hasZqfHidden('answer-clean'));
  await zhihuFilter.close();

  // ---------- 6. AI 快捷键 ----------
  console.log('\n[6] AI 快捷键');
  const ai = await newStubbedPage(pageCtx, 'https://chatgpt.com/', aiHtml, {
    aiShortcutsEnabled: true,
    aiDisabledSites: []
  });
  await inject(ai, 'config.js', 'ai_shortcuts.js');
  await ai.click('#prompt-textarea');
  await ai.keyboard.type('hello');
  await ai.keyboard.press('Enter');
  check('Enter 触发发送', (await ai.evaluate(() => window.__sent)) === 1);
  await ai.keyboard.press('Shift+Enter');
  check('Shift+Enter 不发送', (await ai.evaluate(() => window.__sent)) === 1);
  await ai.keyboard.press('Control+Enter');
  check('Ctrl+Enter 不发送（走换行分支）', (await ai.evaluate(() => window.__sent)) === 1);

  await ai.evaluate(() => {
    window.__hjx.state.aiShortcutsEnabled = false;
    window.__hjx.listeners.forEach((fn) => fn({ aiShortcutsEnabled: { newValue: false } }, 'local'));
  });
  await sleep(100);
  await ai.keyboard.press('Enter');
  check('总开关关闭后 Enter 不再被拦截', (await ai.evaluate(() => window.__sent)) === 1);

  await ai.evaluate(() => {
    window.__hjx.state.aiShortcutsEnabled = true;
    window.__hjx.state.aiDisabledSites = ['chatgpt'];
    window.__hjx.listeners.forEach((fn) => fn({ aiDisabledSites: { newValue: ['chatgpt'] } }, 'local'));
  });
  await sleep(100);
  await ai.keyboard.press('Enter');
  check('单站关闭后 Enter 不再被拦截', (await ai.evaluate(() => window.__sent)) === 1);
  await ai.close();

  // ---------- 7. 域名自动静音（真实 chrome.tabs 静音状态） ----------
  console.log('\n[7] 域名自动静音');

  const tabInfoById = (tabId) =>
    settings.evaluate(async (id) => {
      try {
        const t = await chrome.tabs.get(id);
        return {
          id: t.id,
          url: t.url,
          muted: t.mutedInfo.muted,
          reason: t.mutedInfo.reason,
          extensionId: t.mutedInfo.extensionId
        };
      } catch (e) {
        return null;
      }
    }, tabId);

  const tabInfoByPrefix = (prefix) =>
    settings.evaluate(async (p) => {
      const tabs = await chrome.tabs.query({});
      const t = tabs.find((x) => (x.url || '').startsWith(p));
      return t
        ? {
            id: t.id,
            url: t.url,
            muted: t.mutedInfo.muted,
            reason: t.mutedInfo.reason,
            extensionId: t.mutedInfo.extensionId
          }
        : null;
    }, prefix);

  // waitFor 只返回 true/false，这里等条件成立后再取一次真实状态
  const waitForMuted = async (getInfo, expected, timeout = 8000) => {
    await waitFor(async () => {
      const info = await getInfo();
      return !!info && info.muted === expected;
    }, timeout);
    return getInfo();
  };

  const sessionState = () =>
    settings
      .evaluate(async () => (await chrome.storage.session.get('autoMuteTabState')).autoMuteTabState || {})
      .catch(() => ({}));

  await settings.evaluate(() =>
    chrome.storage.local.set({ autoMuteEnabled: true, autoMuteDomains: ['threads.com'] })
  );

  const threadsUrl = 'https://www.threads.com/@fatimabuildsai/post/DfR16SUDDbA?xmt=123';
  const threadsPage = await newRoutedPage(context, threadsUrl);
  const threadsTab = await waitForMuted(() => tabInfoByPrefix('https://www.threads.com/@fatimabuildsai'), true);
  check('打开 Threads 帖子（带查询参数）自动静音', threadsTab?.muted === true, JSON.stringify(threadsTab));
  check(
    '静音来源是我们的扩展',
    threadsTab?.reason === 'extension' && threadsTab?.extensionId === extensionId,
    JSON.stringify(threadsTab)
  );
  const threadsTabId = threadsTab?.id ?? -1;

  const threadsPage2 = await newRoutedPage(context, 'https://sub.threads.com/@another');
  const threadsTab2 = await waitForMuted(() => tabInfoByPrefix('https://sub.threads.com/'), true);
  check('子域名标签同样自动静音', threadsTab2?.muted === true, JSON.stringify(threadsTab2));
  check('两个标签各自独立记录', !!threadsTab && !!threadsTab2 && threadsTab.id !== threadsTab2.id);

  // 离开域名要还原（只还原我们自己造成的静音）
  await threadsPage.goto('https://example.com/', { waitUntil: 'domcontentloaded' }).catch(() => {});
  const leftTab = await waitForMuted(() => tabInfoById(threadsTabId), false);
  check('离开 Threads 后还原为未静音', leftTab?.muted === false, JSON.stringify(leftTab));

  await threadsPage.goto(threadsUrl, { waitUntil: 'domcontentloaded' }).catch(() => {});
  const backTab = await waitForMuted(() => tabInfoById(threadsTabId), true);
  check('回到 Threads 重新自动静音', backTab?.muted === true, JSON.stringify(backTab));

  // 关闭一个标签要清理状态
  const closedId = threadsTab2?.id ?? -1;
  await threadsPage2.close();
  check(
    '关闭标签后清理 session 状态',
    await waitFor(async () => !(await sessionState())[closedId], 5000)
  );

  // 关闭功能
  await settings.evaluate(() => chrome.storage.local.set({ autoMuteEnabled: false }));
  const disabledTab = await waitForMuted(() => tabInfoById(threadsTabId), false);
  check('关闭自动静音后现有标签被还原', disabledTab?.muted === false, JSON.stringify(disabledTab));

  const threadsOffPage = await newRoutedPage(context, 'https://www.threads.com/@off');
  await sleep(1500);
  const offInfo = await tabInfoByPrefix('https://www.threads.com/@off');
  check('关闭状态下新开的 Threads 不被静音', offInfo?.muted === false, JSON.stringify(offInfo));

  // 重新开启 + 域名增删
  await settings.evaluate(() =>
    chrome.storage.local.set({ autoMuteEnabled: true, autoMuteDomains: ['threads.com', 'example.org'] })
  );
  const reEnabled = await waitForMuted(() => tabInfoById(threadsTabId), true);
  check('重新开启后已有标签恢复静音', reEnabled?.muted === true, JSON.stringify(reEnabled));

  const exampleOrgPage = await newRoutedPage(context, 'https://example.org/hello');
  const exampleOrgInfo = await waitForMuted(() => tabInfoByPrefix('https://example.org/hello'), true);
  check('新增域名后该站点自动静音', exampleOrgInfo?.muted === true, JSON.stringify(exampleOrgInfo));

  await settings.evaluate(() => chrome.storage.local.set({ autoMuteDomains: ['threads.com'] }));
  const removedDomainTab = await waitForMuted(() => tabInfoByPrefix('https://example.org/hello'), false);
  check('移除域名后不再静音并还原', removedDomainTab?.muted === false, JSON.stringify(removedDomainTab));

  const falsePositivePage = await newRoutedPage(context, 'https://notthreads.com/');
  await sleep(1500);
  const falsePositive = await tabInfoByPrefix('https://notthreads.com/');
  check('notthreads.com 不被误静音', falsePositive?.muted === false, JSON.stringify(falsePositive));

  await falsePositivePage.close();
  await exampleOrgPage.close();
  await threadsOffPage.close();

  // 扩展 / service worker 重启后重新对齐
  await settings.evaluate(() =>
    chrome.storage.local.set({ autoMuteEnabled: true, autoMuteDomains: ['threads.com'] })
  );
  await waitForMuted(() => tabInfoById(threadsTabId), true);
  await settings.evaluate(async (id) => {
    await chrome.tabs.update(id, { muted: false });
  }, threadsTabId);
  const clearedTab = await waitForMuted(() => tabInfoById(threadsTabId), false);
  check('手动改回未静音（构造重启场景）', clearedTab?.muted === false, JSON.stringify(clearedTab));

  // 真正把 service worker 停掉再唤醒，验证“SW 重启后重新对齐”
  const cdp = await context.newCDPSession(settings);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await sleep(600);
  await settings.evaluate(() => chrome.runtime.sendMessage({ type: 'corePing' })).catch(() => {});
  const restartedTab = await waitForMuted(() => tabInfoById(threadsTabId), true, 15000);
  check('service worker 重启后已有 Threads 标签重新被静音', restartedTab?.muted === true, JSON.stringify(restartedTab));

  // 状态仍在 session storage 里（重启不该丢）
  const stateAfterRestart = await sessionState();
  check(
    '重启后 session 里仍有该标签的状态',
    !!stateAfterRestart[threadsTabId],
    JSON.stringify(stateAfterRestart)
  );

  // ---------- 8. 重复标签清理 ----------
  console.log('\n[8] 重复标签清理');

  check(
    '默认清理域名是 threads.com + zhihu.com',
    (await settings.textContent('#dedupe-list')).includes('threads.com') &&
      (await settings.textContent('#dedupe-list')).includes('zhihu.com')
  );

  await settings.fill('#dedupe-input', 'https://www.example.org/some/path');
  await settings.click('#add-dedupe');
  check(
    '新增清理域名写入 storage',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('dedupeDomains'));
      return Array.isArray(data.dedupeDomains) && data.dedupeDomains.includes('example.org');
    })
  );
  await settings.click('#dedupe-list button[data-dedupe-domain="example.org"]');
  check(
    '删除清理域名写回 storage',
    await waitFor(async () => {
      const data = await settings.evaluate(() => chrome.storage.local.get('dedupeDomains'));
      return Array.isArray(data.dedupeDomains) && !data.dedupeDomains.includes('example.org');
    })
  );

  const dedupePages = [];
  const openDedupePage = async (url) => {
    const page = await newRoutedPage(context, url);
    dedupePages.push(page);
    return page;
  };
  await openDedupePage('https://www.threads.com/@dedupe/post/1?xmt=aaa');
  await openDedupePage('https://www.threads.com/@dedupe/post/1?xmt=bbb');
  await openDedupePage('https://www.threads.com/@dedupe/post/2');
  await openDedupePage('https://www.zhihu.com/question/1?utm_source=x');
  await openDedupePage('https://www.zhihu.com/question/1');
  await openDedupePage('https://example.com/dup');
  await openDedupePage('https://example.com/dup');

  await settings.click('#dedupe-now');
  await waitFor(async () => {
    const text = await settings.textContent('#dedupe-status');
    return typeof text === 'string' && text.includes('关闭');
  }, 10000);
  const dedupeStatusText = await settings.textContent('#dedupe-status');
  check('点“立即清理”有结果反馈', /关闭\s*\d+\s*个/.test(dedupeStatusText || ''), String(dedupeStatusText));

  const countPages = (needle) => context.pages().filter((page) => page.url().includes(needle)).length;
  check('Threads 同页不同 xmt 只留一个', countPages('/@dedupe/post/1') === 1, 'count=' + countPages('/@dedupe/post/1'));
  check('Threads 不同帖子都保留', countPages('/@dedupe/post/2') === 1, 'count=' + countPages('/@dedupe/post/2'));
  check('知乎同题不同 utm 只留一个', countPages('zhihu.com/question/1') === 1, 'count=' + countPages('zhihu.com/question/1'));
  check('未配置域名不清理', countPages('example.com/dup') === 2, 'count=' + countPages('example.com/dup'));

  for (const page of dedupePages) {
    if (!page.isClosed()) await page.close().catch(() => {});
  }

  // ---------- 9. 标签超限自动归档 ----------
  console.log('\n[9] 标签超限自动归档');

  // 清场：窗口里只留设置页，这样标签数从 1 开始数
  for (const page of context.pages()) {
    if (page !== settings) await page.close().catch(() => {});
  }
  await settings.evaluate(async () => {
    await chrome.storage.local.set({
      tabOverflowEnabled: true,
      tabOverflowThreshold: 5,
      tabGroups: [],
      tabOverflowLastResult: null
    });
    if (chrome.storage.session) {
      await chrome.storage.session.remove(['tabOverflowState', 'tabOverflowSuppressUntil']);
    }
  });
  await sleep(300);

  const windowTabCount = () =>
    settings.evaluate(() => chrome.tabs.query({ currentWindow: true }).then((tabs) => tabs.length));
  const storedGroups = () =>
    settings.evaluate(async () => (await chrome.storage.local.get('tabGroups')).tabGroups || []);

  check('清场后窗口里只剩设置页', (await windowTabCount()) === 1, 'count=' + (await windowTabCount()));

  // 阈值 5：设置页 + 4 个新标签，第 4 个创建时越线
  const overflowPages = [];
  for (let i = 0; i < 4; i += 1) {
    overflowPages.push(await newRoutedPage(context, `https://overflow.test/p${i}`));
  }

  check(
    '达到阈值后自动归档一组',
    await waitFor(async () => (await storedGroups()).length === 1, 12000),
    'groups=' + JSON.stringify((await storedGroups()).length)
  );
  await waitFor(async () => {
    const data = await settings.evaluate(() => chrome.storage.local.get('tabOverflowLastResult'));
    return !!data.tabOverflowLastResult && data.tabOverflowLastResult.archived > 0;
  }, 10000);

  const firstGroup = (await storedGroups())[0];
  const lastResult = (await settings.evaluate(() => chrome.storage.local.get('tabOverflowLastResult'))).tabOverflowLastResult;
  check(
    '归档 3 个：扩展页与当前标签都不进',
    firstGroup?.tabsMeta?.length === 3 &&
      firstGroup.tabsMeta.every((tab) => tab.url.startsWith('https://overflow.test/')),
    JSON.stringify(firstGroup?.tabsMeta?.map((tab) => tab.url))
  );
  check('窗口里只剩设置页 + 当前标签', (await windowTabCount()) === 2, 'count=' + (await windowTabCount()));
  check('lastResult 记录此次归档', lastResult?.archived === 3 && lastResult?.total === 5, JSON.stringify(lastResult));
  check(
    '归档角标仍在（图标计数刷新没擦掉它）',
    await waitFor(async () => (await settings.evaluate(() => chrome.action.getBadgeText({}))) === '3', 3000),
    'badge=' + JSON.stringify(await settings.evaluate(() => chrome.action.getBadgeText({})))
  );
  check(
    '归档后图标计数同步为当前窗口 2 个标签',
    await waitFor(async () => (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount())) === 2, 3000),
    'last=' + (await sw.evaluate(() => HJX_TAB_COUNT_ICON.getLastCount()))
  );

  // 没越线时不能再归档
  const afterPage = await newRoutedPage(context, 'https://overflow.test/after');
  await sleep(1200);
  check('没到阈值时不再归档', (await storedGroups()).length === 1, 'groups=' + (await storedGroups()).length);

  // OneTab 恢复分组不能被立刻收回去（抑制窗口）
  const groupId = firstGroup.id;
  const beforeRestore = await windowTabCount();
  await settings.evaluate((id) => chrome.runtime.sendMessage({ type: 'Na', args: [id, 'currentWindow'] }), groupId);
  const restoredTabs = await waitFor(async () => (await windowTabCount()) >= beforeRestore + 3, 10000);
  check('恢复分组会真的打开 3 个标签', restoredTabs, `count ${beforeRestore} -> ${await windowTabCount()}`);
  await sleep(1500);
  check('恢复后不会被自动归档回去', (await storedGroups()).length === 1, 'groups=' + (await storedGroups()).length);

  // 修复验证：Da(group, true) 必须“先恢复再删组”，旧版只删不恢复
  const beforeDa = await windowTabCount();
  const daResponse = await settings.evaluate(
    (id) => chrome.runtime.sendMessage({ type: 'Da', args: [id, true, 'currentWindow'] }),
    groupId
  );
  check('Da 恢复并删除返回成功', daResponse && daResponse.error === undefined, JSON.stringify(daResponse));
  check('分组已从存储里删除', await waitFor(async () => (await storedGroups()).length === 0, 8000));
  check(
    'Da(group,true) 先恢复标签再删组（旧版只删不恢复）',
    await waitFor(async () => (await windowTabCount()) >= beforeDa + 3, 10000),
    `count ${beforeDa} -> ${await windowTabCount()}`
  );

  // 收尾：清掉测试标签和临时阈值
  for (const page of context.pages()) {
    if (page !== settings) await page.close().catch(() => {});
  }
  await settings.evaluate(async () => {
    await chrome.storage.local.set({ tabOverflowThreshold: 50, tabGroups: [] });
    if (chrome.storage.session) {
      await chrome.storage.session.remove(['tabOverflowState', 'tabOverflowSuppressUntil']);
    }
  });
  await sleep(300);

  // ---------- 9b. 知乎标题过滤：popup / 管理页 ----------
  console.log('\n[9b] 知乎标题过滤 UI');
  await settings.evaluate(async () => {
    await ZhihuFilterStorage.save(['测试屏蔽词', '投资']);
  });
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.waitForSelector('#new-word');
  check(
    'popup 显示屏蔽词数量',
    await waitFor(async () => (await popup.textContent('#word-count')) === '2', 5000),
    await popup.textContent('#word-count')
  );
  check(
    'popup 打开时执行重复标签清理',
    await waitFor(async () => {
      const text = await popup.textContent('#dedupe-status');
      return !!text && !text.includes('正在检查');
    }, 5000),
    await popup.textContent('#dedupe-status')
  );

  await popup.fill('#new-word', '新屏蔽词');
  await popup.click('#add-form button[type="submit"]');
  check(
    'popup 添加词写入 sync storage',
    await waitFor(async () => {
      const words = await settings.evaluate(async () => await ZhihuFilterStorage.load());
      return Array.isArray(words) && words.includes('新屏蔽词');
    }, 5000)
  );
  check(
    'popup 计数更新为 3',
    await waitFor(async () => (await popup.textContent('#word-count')) === '3', 3000),
    await popup.textContent('#word-count')
  );
  await popup.fill('#new-word', '新屏蔽词');
  await popup.click('#add-form button[type="submit"]');
  check('popup 拒绝重复词', (await popup.textContent('#form-message')).includes('已经'), await popup.textContent('#form-message'));
  await popup.fill('#new-word', '   ');
  await popup.click('#add-form button[type="submit"]');
  check('popup 拒绝空输入', (await popup.textContent('#form-message')).includes('输入'), await popup.textContent('#form-message'));

  await settings.evaluate(async () => {
    const words = await ZhihuFilterStorage.load();
    await ZhihuFilterStorage.save([...words, '额外词']);
  });
  check(
    'popup 词数随 sync 变化实时更新',
    await waitFor(async () => (await popup.textContent('#word-count')) === '4', 5000),
    await popup.textContent('#word-count')
  );

  const manage = await context.newPage();
  await manage.goto(`chrome-extension://${extensionId}/zhihu_manage.html`);
  await manage.waitForSelector('#word-list');
  check(
    '管理页显示总数 4',
    await waitFor(async () => (await manage.textContent('#total-count')) === '4', 5000),
    await manage.textContent('#total-count')
  );
  check('管理页列出已保存短语', (await manage.textContent('#word-list')).includes('新屏蔽词'));
  await manage.fill('#search-words', '新屏蔽词');
  check(
    '管理页搜索过滤结果',
    await waitFor(async () => (await manage.textContent('#result-count')).includes('1 条结果'), 3000),
    await manage.textContent('#result-count')
  );
  await manage.click('#word-list .word-item button:has-text("编辑")');
  await manage.waitForSelector('.edit-input');
  await manage.fill('.edit-input', '改过的屏蔽词');
  await manage.click('#word-list .word-item button.save');
  check(
    '管理页编辑写入 sync storage',
    await waitFor(async () => {
      const words = await settings.evaluate(async () => await ZhihuFilterStorage.load());
      return words.includes('改过的屏蔽词') && !words.includes('新屏蔽词');
    }, 5000)
  );
  await manage.fill('#search-words', '改过的屏蔽词');
  await manage.waitForTimeout(200);
  await manage.click('#word-list .word-item button.danger');
  check(
    '管理页删除写入 sync storage',
    await waitFor(async () => {
      const words = await settings.evaluate(async () => await ZhihuFilterStorage.load());
      return !words.includes('改过的屏蔽词');
    }, 5000)
  );
  check('管理页删除后总数为 3', (await manage.textContent('#total-count')) === '3', await manage.textContent('#total-count'));
  await manage.close();

  // popup 打开时真的会关掉配置域名里的重复标签（这里用默认的 zhihu.com）
  await popup.close();
  await newRoutedPage(context, 'https://www.zhihu.com/question/4242?utm_source=a');
  await newRoutedPage(context, 'https://www.zhihu.com/question/4242?utm_source=b');
  const popup2 = await context.newPage();
  await popup2.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup2.waitForSelector('#new-word');
  check(
    '打开 popup 会清理重复标签并显示结果',
    await waitFor(async () => {
      const text = await popup2.textContent('#dedupe-status');
      return !!text && text.includes('已关闭 1 个');
    }, 8000),
    await popup2.textContent('#dedupe-status')
  );
  check(
    '重复的知乎标签只剩一个',
    context.pages().filter((p) => p.url().includes('/question/4242')).length === 1,
    'pages=' + context.pages().map((p) => p.url()).join(',')
  );
  for (const page of context.pages()) {
    if (page !== settings) await page.close().catch(() => {});
  }
  await sleep(300);

  // ---------- 10. 工具栏图标 -> 整页设置 / 管理页 ----------
  console.log('\n[10] 工具栏图标');
  // 保留一个标签页，模拟真实浏览器里始终有窗口/标签；否则最后一个标签关闭后
  // 无头 Chromium 的 chrome.tabs.create 没有可用的窗口。
  const keeper = await context.newPage();
  await keeper.goto('about:blank');
  await settings.close();
  await sleep(400);

  const hasOpener = await sw.evaluate(() => typeof openSettingsPage === 'function');
  check('后台注册了 openSettingsPage', hasOpener === true);

  await sw.evaluate(() => openSettingsPage());
  const openedSettings = await waitFor(
    async () => context.pages().some((p) => p.url().endsWith('/settings.html')),
    8000
  );
  check('调用后打开整页设置标签', openedSettings === true);

  await sw.evaluate(() => openSettingsPage());
  await sleep(1000);
  const settingsCount = context.pages().filter((p) => p.url().endsWith('/settings.html')).length;
  check('已打开时只聚焦、不重复开', settingsCount === 1, 'count=' + settingsCount);

  const hasManageOpener = await sw.evaluate(() => typeof openManagePage === 'function');
  check('后台注册了 openManagePage', hasManageOpener === true);
  await sw.evaluate(() => openManagePage());
  check(
    '调用后打开屏蔽词管理页',
    await waitFor(async () => context.pages().some((p) => p.url().endsWith('/zhihu_manage.html')), 8000)
  );
  await sw.evaluate(() => openManagePage());
  await sleep(600);
  const manageCount = context.pages().filter((p) => p.url().endsWith('/zhihu_manage.html')).length;
  check('管理页已打开时只聚焦、不重复开', manageCount === 1, 'count=' + manageCount);

  await context.close();
  await plainBrowser.close();
  rmSync(profile, { recursive: true, force: true });

  console.log('\n----------------------------------------');
  if (failures.length) {
    console.log('失败 ' + failures.length + ' 条 / 通过 ' + passed + ' 条');
    for (const f of failures) console.log(' - ' + f);
    process.exit(1);
  }
  console.log('全部通过 ✅ (' + passed + ' 项)');
})().catch(async (e) => {
  console.error('FATAL', e);
  try {
    rmSync(profile, { recursive: true, force: true });
  } catch (_) {}
  process.exit(1);
});
