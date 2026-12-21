# 冒烟清单（2.18）

改动涉及后台路由、内容脚本、设置页、自动静音状态机、标签超限归档和 OneTab bundle，任何一项都可能静默失效
（不报错、只是“不生效”），所以每次改完按下面顺序过一遍。

## 自动化

```bash
node scripts/verify.mjs                                     # 静态：manifest 引用 / 死文件 / 版本号 / 域名一致
node scripts/unit-auto-mute.mjs                             # 自动静音状态机（纯 Node，36 项）
node scripts/unit-dedupe.mjs                                # 重复标签判定（纯 Node，19 项）
node scripts/unit-tab-overflow.mjs                          # 标签超限归档状态机（纯 Node，27 项）
node scripts/unit-tab-count-icon.mjs                        # 工具栏图标标签数（纯 Node，37 项）
node --test tests/zhihu-filter-core.test.js tests/zhihu-filter-storage.test.js # 知乎标题过滤（纯 Node，13 项）
NODE_PATH=/home/hjx/node_modules node scripts/e2e-smoke.mjs # 真浏览器（110 项）
```

`e2e-smoke.mjs` 覆盖（110 项）：

- 扩展能以未打包形式加载、service worker 起来、manifest 版本与 package.json 一致
- `corePing` 与 manifest 版本一致（OneTab bundle 版本补丁没打歪）
- OneTab 页能初始化、options 页版本号来自 manifest
- 设置页：整页七个功能区、版本渲染、关键词增删、内容过滤开关、知乎标题过滤开关/同步词数、自动静音域名增删（归一化 / 拒绝重复 / 非法输入）、
  标签超限阈值保存与越界提示
- 知乎标题过滤：答案卡片命中隐藏、article 不隐藏、动态新增卡片、开关还原、同步词表更新即时生效
- 知乎 popup / 管理页：计数、添加/重复拒绝/空输入、sync 实时刷新、搜索、编辑、删除、打开 popup 清理重复标签并显示结果
- 后台：`Na` 恢复整组真的开标签、`Ba` 跨组移动并清理空组、`Da` 删除分组、
  `Da(group,true)` 先恢复再删组（2.15 修复）、`openSettingsPage`/`openManagePage` 单标签聚焦
- 内容脚本：wnacg 分类/关键词隐藏、标题清洗、临时解锁后还原、关掉过滤后不动页面
- 内容脚本：知乎首页带查询参数仍被拦截、问答页不拦截、SPA pushState 到首页 1 秒内被拦截
- AI 快捷键：Enter 发送、Shift/Ctrl+Enter 不发送、总开关和单站开关生效
- 重复标签清理：默认域名、域名增删、点“立即清理”的结果反馈、Threads/知乎的去重、未配置域名不动
- 标签超限归档（真实 `chrome.tabs`）：阈值 5 时第 5 个标签触发，归档 3 个、扩展页与当前标签不进、
  `lastResult` 记录、未越线不重复、恢复分组不会被立刻收回、恢复并删除真的恢复
- 工具栏图标标签数：后台模块加载、初始计数等于当前窗口标签数、新开标签 +1、关闭标签 -1、
  归档时图标计数刷新不擦掉 `showBadge` 的临时角标
- 自动静音（真实 `chrome.tabs` 静音状态）：帖子 URL 带查询参数自动静音、子域名静音、
  离开域名还原、回来重新静音、关标签清状态、关闭/开启功能、域名增删、`notthreads.com` 误匹配、
  service worker 被停止后重启又自动对齐

`unit-auto-mute.mjs` 覆盖（36 项）：域名归一化与误匹配、override 生命周期、
用户/其他扩展静音的所有权判定、竞态补偿、tab replacement 状态迁移。

`unit-tab-overflow.mjs` 覆盖（27 项）：阈值钳制、活动标签保留、49/50 边界、解除武装与重新武装、
窗口隔离、开关与自定义阈值、抑制窗口、归档失败重试、5 标签窗口的完整流程。

## 手动清单（真机 Edge，10 分钟）

1. `edge://extensions` 重新加载扩展，无红色错误。
2. 右键菜单出现 OneTab 那 6 项；`Alt+Shift+1` 打开 OneTab 页。
3. 右键“仅发送当前标签”→ 该标签被关闭，OneTab 新分组里有它。
4. 打开一组里的单个标题 → 在当前窗口打开；点“恢复全部”→ 该组所有标签打开。
5. 拖一个标签到另一个分组 → 刷新 OneTab 页后位置仍然正确。
6. 删除一个分组、删除组内单个标签 → 刷新后状态保持；组空了自动消失。
7. 右键“排除此站点”/“排除此域名” → 该站点不再被收集。
8. 打开 `https://www.zhihu.com/`（带任何查询参数）→ 页面被替换成 OneTab 队列里的一条；
   队列空时打开 OneTab 页。打开一篇问答 → 正常浏览。
9. 小红书 `https://www.xiaohongshu.com/explore` 同上。
10. wnacg 列表页：同人誌/单行本/杂志分类不显示；加一个关键词 → 该关键词条目隐藏（无需刷新）；
    标题里的 `[汉化]`、`(COMIC BAVEL)` 被去掉。
11. 设置页点“临时解锁 15 分钟” → 已隐藏的条目立刻出现、标题还原成原文；15 分钟后自动恢复隐藏。
12. 设置页关掉“内容过滤” → 所有隐藏恢复；关掉“访问拦截” → 知乎首页不再被顶替。
13. ChatGPT / Gemini / Claude：Enter 发送、Shift+Enter 换行、中文输入法选词按 Enter 不发送。
    在设置页里关掉某一站 → 该站恢复原生行为。
14. missav：播放中切到别的标签，回来视频仍在播；标题不截断；右下角广告浮层消失。
15. 打开任意 Threads 页面 → 标签立刻静音。**手动点一下取消静音**，然后同站内点开另一条帖子、
    再刷新页面 → 仍然保持未静音（自动化合成不了 `reason:'user'`，这条必须真机验证）。
16. 再开一个新的 Threads 标签 → 新标签是静音的（旧的未静音标签不受影响）。
17. 在 Threads 标签里导航到别的站点 → 恢复为未静音；返回 Threads → 重新静音。
18. 设置页关闭“自动静音网站” → 现有 Threads 标签取消静音；重新打开 → 恢复静音。
    在域名列表里加 `example.org` → 打开该站点被静音；删掉 → 取消静音。
19. 浏览器完全退出再启动、恢复上次会话 → Threads 标签仍然是静音的。
20. 用户自己原本就静音的标签（右键“静音标签页”）：进入/离开配置域名都不会被扩展改回未静音。
21. 点工具栏的 HJX Extension 图标 → 在新标签打开整页设置（五个卡片、宽屏两列）；再点一次 →
    聚焦已打开的那个设置标签，不会开第二个。
22. 先开两个相同的 Threads 帖子（URL 只差 ?xmt=…）和两个相同的知乎问题（只差 ?utm_source=…），
    再开两个相同的 example.com 页面；点工具栏图标 → Threads/知乎各只剩一个，example.com 两个都还在，
    设置页显示“上次清理：关闭 N 个”。
23. 设置页“重复标签清理”卡片：新增/删除域名即时生效；“立即清理”手动触发一次同样有效。
24. 设置页“标签超限自动归档”：阈值改成 5 并保存 → 在同一个窗口继续开标签到第 5 个 →
   除当前标签外的标签被收进 OneTab，扩展图标角标显示归档数量；设置页显示“当前窗口 N 个标签”
   和“上次自动归档：收进 N 个”。
25. 在 OneTab 页对一个分组点“恢复全部” → 恢复出来的标签不会被立刻收回（20 秒抑制窗口）；
   再点“恢复并删除” → 标签真的打开且该分组消失（2.15 修复，旧版只会删组）。
26. 完全退出浏览器再启动、恢复上次会话 → 启动后 60 秒内不会自动归档会话恢复出来的标签。

27. 点工具栏图标 → 弹出 popup（380px，显示当前屏蔽词数、添加表单、管理屏蔽词、重复标签清理结果、OneTab / 完整设置入口）。
28. 在 popup 添加一个屏蔽词 → 计数 +1；再输同一个词 → 提示已存在；点“管理屏蔽词” → 打开/聚焦管理页。
29. 管理页：搜索、编辑、删除、分页；总数与 popup 同步；点“打开设置”聚焦设置页。
30. 打开一篇知乎问答页，标题含屏蔽词的 answer 卡片被隐藏；article 卡片和未命中的卡片正常显示。
    在设置页关掉“知乎标题过滤” → 卡片恢复；打开 → 重新隐藏。
31. 确认同步迁移：popup 显示 681 条屏蔽词；管理页总数 681；抽查若干原有屏蔽词都在。旧扩展 zhihu_extension 已禁用后仍正常。
32. edge://extensions 里 HJX Extension 的“扩展选项”/右键扩展图标 → 选项 → 打开的是 settings.html（不是 OneTab 的 options.html）；OneTab 的 options/import-export 仍可从设置页底部链接进入。
33. 工具栏图标显示当前窗口打开标签数（红底白字）：新开/关闭标签后数字即时 ±1；切到另一个窗口数字变成该窗口标签数；100+ 标签时数字缩小仍可读。
34. 触发“标签超限自动归档”时，图标数字仍正确，同时右上角出现 8 秒归档数量角标，之后角标消失但图标数字保留。

## 2.18 变更摘要

- 新增：`tab_count_icon.js` — 工具栏图标用 OffscreenCanvas 画当前聚焦窗口的打开标签数（16/32 红底白字，自动缩字号），
  响应 tabs 创建/关闭/替换/移入移出、窗口焦点、`onStartup`/`onInstalled`；40ms 去抖 + 版本号防竞态。
- 兼容：不调用 `setBadgeText`，保留 `tab_overflow.js` 的 8 秒归档提示角标；popup / Tab 列表界面不变。
- 版本：manifest / package.json 升到 2.18。
- 测试：新增 `scripts/unit-tab-count-icon.mjs`（37 项）；e2e 扩到 110 项（图标初始/新增/关闭/归档角标共存）。

## 2.17 变更摘要

- 修复：`manifest.json` 的 `options_ui.page` 从 `options.html` 改为 `settings.html`，
  右键扩展图标 → 选项 / edge://extensions 的“扩展选项”现在打开 HJX Extension 自己的整页设置。
- OneTab 自己的 `options.html` 页面保留，可从 settings.html 底部“OneTab 选项”进入。
- 版本：manifest / package.json 升到 2.17；e2e 增加 manifest options_ui 断言（104 项）。

## 2.16 变更摘要

- 新增：合并 `zhihu_extension` 知乎标题过滤（popup + 管理页 + 内容脚本 + sync 分块存储适配器）。
- 新增：工具栏图标改回 popup（`popup.html`）：中文文案 + 小号英文 kicker，沿用纸张/朱红/衬线数字视觉；
  包含屏蔽词计数、添加、管理入口、重复标签清理反馈、OneTab / 完整设置链接。
- 行为：`chrome.action.onClicked` 移除；打开 popup 时发 `dedupeNow` 并显示清理结果，等价于原来“点图标先清理重复标签”。
- 新增：后台 `openSettingsPage` / `openManagePage` open-or-focus 与消息 `openSettings` / `openManage` / `openOneTab`。
- 新增：设置页“知乎标题过滤”卡片（独立开关 `zhihuFilterEnabled`、同步屏蔽词计数、管理入口）；原有 local 存储与 OneTab 数据不动。
- 存储：知乎屏蔽词仍用 `chrome.storage.sync` + `zqfWordsMeta` / `zqfWordsChunk:N` 分块；旧扩展 681 条已迁移并验证一致。
- 版本：manifest / package.json 升到 2.16。
- 测试：新增知乎过滤 13 项单测；e2e 扩到 103 项；`verify.mjs` 覆盖 content_scripts css 引用并把版本号检查改成不误伤 IP 段。
- 截图：新增 `scripts/shot-zhihu-ui.mjs`。

## 2.15 变更摘要

- 新增：`tab_overflow.js` 标签超限自动归档状态机 + 设置页“标签超限自动归档”卡片（开关、阈值 5–500、当前窗口计数、上次结果）。
- 行为：单个窗口的标签数达到阈值（默认 50）时，把除“当前标签”以外的标签收进 OneTab，然后关闭它们；
  固定标签、排除名单、扩展页和浏览器内部页（`chrome://`、`edge://`、`about:` 等）不进 OneTab。
- 防循环：触发一次后解除武装，窗口计数回落到阈值以下才重新武装；浏览器启动后 60 秒、OneTab 恢复分组后 20 秒不触发。
- 修复：OneTab 的“恢复并删除”走 `Da(groupId, true, mode)`，旧版后台只删组、不恢复标签；现在先恢复再删组。
- 修复：`sendTabsToOneTab` 不再归档 `chrome://` / `edge://` / `about:` / 扩展页（存进去也恢复不回来）。
- 新增存储键：`tabOverflowEnabled`、`tabOverflowThreshold`、`tabOverflowLastResult`（session：`tabOverflowState`、`tabOverflowSuppressUntil`）。
- 版本：manifest / package.json 升到 2.15。
- 测试：新增 `scripts/unit-tab-overflow.mjs`（27 项）；e2e 扩到 76 项（含真实 `chrome.tabs` 的归档与恢复）；
  e2e 里“卡片数/复选框总数”这类脆弱断言改成按 id 断言。

## 2.14 变更摘要

- 新增：`dedupe.js` 重复标签清理 + `domain_utils.js`（域名工具抽出来共用，`auto_mute.js` 改为引用它）。
- 行为：点工具栏图标 = 先清理配置域名下的重复标签，再打开整页设置；设置页新增“重复标签清理”卡片
  （开关、域名 CRUD、“立即清理”、上次清理结果）。
- 去重规则：同一页面 = origin + pathname + 去掉 `#` 和跟踪参数（`utm_*`、`xmt`、`share_id` 等）后的 query；
  保留当前激活的标签，否则保留最左边那个；固定标签不参与；跨窗口也生效。
- 新增存储键：`dedupeEnabled`、`dedupeDomains`、`dedupeLastResult`。
- 版本：manifest / package.json 升到 2.14。
- 测试：新增 `scripts/unit-dedupe.mjs`（19 项）；e2e 扩到 63 项；verify 增加 importScripts 存在性检查。

## 2.13 变更摘要

- 工具栏图标不再弹 320px 的 popup：`action.default_popup` 移除，改由 background 的
  `chrome.action.onClicked` 在新标签打开 `settings.html`；已打开时聚焦原标签，不重复开。
- `popup.html/js` 更名为 `settings.html/js`，布局从 320px 单列改成整页响应式卡片（宽屏两列），
  所有控件 id 与存储键保持不变。
- 版本：manifest / package.json 升到 2.13。
- 测试：e2e 加了两项（manifest 无 default_popup、设置页四个卡片），共 52 项。

## 2.12 变更摘要

- 新增：`auto_mute.js` 域名自动静音状态机 + 设置页“自动静音网站”区块（开关、域名列表、增删）。
- 修复：popup 的 `storage.get(默认值对象)` 只返回对象里列出的键，导致新增域名后列表不刷新
  （把 `autoMuteEnabled` / `autoMuteDomains` 加进默认值）。
- 版本：manifest / package.json 升到 2.12；OneTab bundle 仍从 manifest 读版本。
- 权限：没有新增（复用 `tabs` + `storage`），没有新增 host 权限，也没有注入内容脚本。
- 工程：新增 `scripts/unit-auto-mute.mjs`；e2e 扩到 50 项，覆盖真实 `chrome.tabs` 静音状态与 SW 重启。

## 2.11 变更摘要

- 修复：`Na` 恢复整组分派被前面的 `'Ba'|'Na'|'Ra'` 分支提前吃掉（永远不执行）；`Ra`/`Ba` 从空实现补成真正的移动。
- 修复：临时解锁期间 MutationObserver 仍在隐藏内容 / 改标题；标题清洗改成可还原（原文存 `data-acg-original-title`）。
- 修复：中文输入法选词时按 Enter 会被当成发送。
- 优化：三个 AI 站脚本合并成 `ai_shortcuts.js` + `config.js` 选择器表；找不到发送按钮时不再吞掉 Enter。
- 优化：拦截判断从 `href` 全等改成 host+pathname，带查询参数也命中；SPA 跳转 1 秒内生效。
- 优化：关键词/开关改动走 `storage.onChanged` 即时生效，去掉 30 秒全量轮询。
- 结构：新增 `config.js` 站点表；`background.js` 抽出 `readGroups/writeGroups`；删除约 20KB 死文件与 100 行死代码。
- 版本：manifest 成为唯一来源；`minimum_chrome_version: 111`。
- 权限：移除未使用的 `activeTab` / `scripting` / `favicon`。
- 工程：新增 `scripts/verify.mjs`、`scripts/e2e-smoke.mjs`、本清单与 README。
