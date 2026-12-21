// 工具栏图标显示当前窗口打开标签数（MV3 service worker 侧模块）
//
// 思路来自 list-opened-tabs：不用浏览器原生 badge 小字，而是用 OffscreenCanvas
// 把数量画成整张图标（红色圆角方块 + 白色加粗数字，数字过宽自动缩小字号）。
//
// 只负责图标计数本身：
// - 数量 = 当前聚焦窗口的标签数；窗口切换/开关标签/拖动标签/替换标签都会刷新。
// - 事件密集（例如标签超限一次归档几十个标签）时去抖 + 版本号防竞态，只画最后一次。
// - 不碰 chrome.action.setBadgeText：tab_overflow.js 的 8 秒归档提示角标仍归它管，
//   两者互不擦除。
(function () {
  'use strict';

  const ICON_SIZES = [16, 32];
  const ICON_BG = '#d93025';
  const ICON_FG = '#ffffff';
  const FONT_FAMILY = '"Segoe UI", Arial, sans-serif';
  const FONT_SIZE_RATIO = 0.78;
  const MIN_FONT_SIZE_RATIO = 0.4;
  const DEBOUNCE_MS = 40;

  let initialized = false;
  let focusedWindowId = null;
  let lastCount = null;
  let lastRenderedCount = null;
  let refreshSeq = 0;
  let debounceTimer = null;

  function formatCount(count) {
    const n = Number(count);
    if (!Number.isFinite(n) || n < 0) return '0';
    return String(Math.floor(n));
  }

  function fontString(px) {
    return 'bold ' + px + 'px ' + FONT_FAMILY;
  }

  function fitFontPx(size, countStr, measureWidth) {
    const margin = Math.max(1, Math.round(size * 0.07));
    const maxW = size - 2 * margin - Math.max(1, Math.round(size * 0.07));
    const minFontPx = Math.round(size * MIN_FONT_SIZE_RATIO);
    let fontPx = Math.round(size * FONT_SIZE_RATIO);

    while (fontPx > minFontPx && measureWidth(countStr, fontPx) > maxW) {
      fontPx -= 1;
    }
    return fontPx;
  }

  function buildIconForSize(size, countStr) {
    const canvas = new OffscreenCanvas(size, size);
    const ctx = canvas.getContext('2d');
    const margin = Math.max(1, Math.round(size * 0.07));
    const radius = Math.round(size * 0.25);

    ctx.fillStyle = ICON_BG;
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(margin, margin, size - 2 * margin, size - 2 * margin, radius);
    } else {
      ctx.rect(margin, margin, size - 2 * margin, size - 2 * margin);
    }
    ctx.fill();

    ctx.fillStyle = ICON_FG;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fontPx = fitFontPx(size, countStr, (text, px) => {
      ctx.font = fontString(px);
      return ctx.measureText(text).width;
    });
    ctx.font = fontString(fontPx);
    ctx.fillText(countStr, size / 2, size / 2 + Math.round(size * 0.03));

    return ctx.getImageData(0, 0, size, size);
  }

  function buildIconSet(count) {
    const countStr = formatCount(count);
    const imageData = {};
    for (const size of ICON_SIZES) {
      imageData[size] = buildIconForSize(size, countStr);
    }
    return imageData;
  }

  async function queryWindowTabs() {
    if (typeof focusedWindowId === 'number') {
      try {
        return await chrome.tabs.query({ windowId: focusedWindowId });
      } catch (e) {
        // 窗口可能刚好关闭；回退到 currentWindow 重查一次
        focusedWindowId = null;
      }
    }
    return await chrome.tabs.query({ currentWindow: true });
  }

  async function refresh() {
    const seq = ++refreshSeq;
    try {
      const tabs = await queryWindowTabs();
      if (seq !== refreshSeq) return lastCount;
      const count = Array.isArray(tabs) ? tabs.length : 0;
      if (lastRenderedCount === count && lastCount === count) return count;

      const imageData = buildIconSet(count);
      if (seq !== refreshSeq) return lastCount;
      await chrome.action.setIcon({ imageData });
      lastCount = count;
      lastRenderedCount = count;
      return count;
    } catch (e) {
      console.warn('[tab-count-icon] 更新图标数量失败:', e);
      return lastCount;
    }
  }

  function schedule(delay = DEBOUNCE_MS) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (delay <= 0) {
      void refresh();
      return;
    }
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void refresh();
    }, delay);
  }

  function onFocusChanged(windowId) {
    if (
      typeof windowId === 'number' &&
      windowId !== chrome.windows.WINDOW_ID_NONE
    ) {
      focusedWindowId = windowId;
    }
    schedule();
  }

  function onWindowRemoved(windowId) {
    if (focusedWindowId === windowId) focusedWindowId = null;
    schedule();
  }

  function init() {
    if (initialized) return;
    initialized = true;

    chrome.tabs.onCreated.addListener(() => schedule());
    chrome.tabs.onRemoved.addListener(() => schedule());
    chrome.tabs.onReplaced.addListener(() => schedule());
    if (chrome.tabs.onAttached) chrome.tabs.onAttached.addListener(() => schedule());
    if (chrome.tabs.onDetached) chrome.tabs.onDetached.addListener(() => schedule());

    if (chrome.windows) {
      if (chrome.windows.onFocusChanged) {
        chrome.windows.onFocusChanged.addListener(onFocusChanged);
      }
      if (chrome.windows.onRemoved) {
        chrome.windows.onRemoved.addListener(onWindowRemoved);
      }
    }

    if (chrome.runtime && chrome.runtime.onStartup) {
      chrome.runtime.onStartup.addListener(() => schedule(0));
    }
    if (chrome.runtime && chrome.runtime.onInstalled) {
      chrome.runtime.onInstalled.addListener(() => schedule(0));
    }

    schedule(0);
  }

  globalThis.HJX_TAB_COUNT_ICON = {
    ICON_SIZES,
    ICON_BG,
    ICON_FG,
    DEBOUNCE_MS,
    formatCount,
    fitFontPx,
    buildIconForSize,
    buildIconSet,
    refresh,
    schedule,
    getLastCount: () => lastCount,
    getFocusedWindowId: () => focusedWindowId,
    init
  };
})();
