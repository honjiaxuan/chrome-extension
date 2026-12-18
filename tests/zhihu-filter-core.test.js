const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeText,
  sanitizeBannedWords,
  hasDuplicateWord,
  validateWord,
  parseFeedItem,
  compileBannedWords,
  titleMatchesCompiledWords,
  shouldHideFeedItemCompiled,
  filterWordEntries,
  paginateEntries,
  titleMatchesBannedWords,
  shouldHideFeedItem,
} = require("../zhihu_filter_core.js");

test("normalizes Unicode width, surrounding whitespace, and letter casing", () => {
  assert.equal(normalizeText("  ＡＩ News  "), "ai news");
});

test("sanitizes saved words while preserving the first display spelling", () => {
  assert.deepEqual(
    sanitizeBannedWords([" AI ", "ai", "人工智能", "", 42, "  人工智能  "]),
    ["AI", "人工智能"],
  );
});

test("detects normalized duplicates while allowing an edited row to exclude itself", () => {
  const words = ["AI", "机器人"];

  assert.equal(hasDuplicateWord(words, "ａｉ"), true);
  assert.equal(hasDuplicateWord(words, "AI", 0), false);
});

test("validates empty and duplicate popup entries", () => {
  assert.equal(validateWord(["AI"], "  "), "empty");
  assert.equal(validateWord(["AI"], "ａｉ"), "duplicate");
  assert.equal(validateWord(["AI"], "机器人"), null);
});

test("parses Zhihu feed metadata and rejects malformed metadata", () => {
  assert.deepEqual(
    parseFeedItem('{"type":"answer","title":"元数据标题"}', "页面标题"),
    { type: "answer", title: "页面标题" },
  );
  assert.deepEqual(
    parseFeedItem('{"type":"answer"}', "页面标题"),
    { type: "answer", title: "页面标题" },
  );
  assert.equal(parseFeedItem("not-json", "页面标题"), null);
  assert.equal(parseFeedItem(null, "页面标题"), null);
});

test("matches literal substrings without treating entries as regular expressions", () => {
  assert.equal(titleMatchesBannedWords("AI 会取代哪些工作？", ["ai"]), true);
  assert.equal(titleMatchesBannedWords("学习 C++ 有什么建议？", ["C++"]), true);
  assert.equal(titleMatchesBannedWords("如何学习编程？", ["AI"]), false);
});

test("compiles normalized words once for repeated title matching", () => {
  const compiled = compileBannedWords([" AI ", "ａｉ", "投资", ""]);

  assert.deepEqual(compiled, ["ai", "投资"]);
  assert.equal(titleMatchesCompiledWords("AI 会影响投资吗？", compiled), true);
  assert.equal(titleMatchesCompiledWords("如何保持健康？", compiled), false);
  assert.equal(
    shouldHideFeedItemCompiled({ type: "article", title: "AI 会影响投资吗？" }, compiled),
    false,
  );
});

test("filters management entries while preserving their original list indices", () => {
  const entries = filterWordEntries(["AI 新闻", "机器人", "AI 绘画"], "ａｉ");

  assert.deepEqual(entries, [
    { index: 0, word: "AI 新闻" },
    { index: 2, word: "AI 绘画" },
  ]);
});

test("paginates management entries and clamps an out-of-range page", () => {
  const entries = Array.from({ length: 53 }, (_, index) => ({ index, word: `word-${index}` }));

  assert.deepEqual(paginateEntries(entries, 25, 1), {
    page: 1,
    pageCount: 3,
    items: entries.slice(25, 50),
  });
  assert.deepEqual(paginateEntries(entries, 25, 99), {
    page: 2,
    pageCount: 3,
    items: entries.slice(50),
  });
});

test("only hides answer cards with matching titles", () => {
  const words = ["投资"];

  assert.equal(shouldHideFeedItem({ type: "answer", title: "投资失败怎么办？" }, words), true);
  assert.equal(shouldHideFeedItem({ type: "article", title: "投资失败怎么办？" }, words), false);
  assert.equal(shouldHideFeedItem({ type: "answer", title: "如何保持健康？" }, words), false);
  assert.equal(shouldHideFeedItem({ type: "answer", title: "投资失败怎么办？" }, []), false);
});
