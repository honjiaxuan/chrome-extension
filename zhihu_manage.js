"use strict";

(function runManager() {
  const PAGE_SIZE = 25;
  const { filterWordEntries, paginateEntries, validateWord } = globalThis.ZhihuFilterCore;
  const storage = globalThis.ZhihuFilterStorage;
  const totalCount = document.querySelector("#total-count");
  const searchInput = document.querySelector("#search-words");
  const message = document.querySelector("#manager-message");
  const resultCount = document.querySelector("#result-count");
  const list = document.querySelector("#word-list");
  const emptyState = document.querySelector("#empty-state");
  const emptyCopy = document.querySelector("#empty-copy");
  const previousButton = document.querySelector("#previous-page");
  const nextButton = document.querySelector("#next-page");
  const pageStatus = document.querySelector("#page-status");

  let bannedWords = [];
  let requestedPage = 0;
  let editingIndex = -1;

  function setMessage(text = "", tone = "error") {
    message.textContent = text;
    message.dataset.tone = tone;
  }

  function makeButton(label, className, handler) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `row-button ${className}`.trim();
    button.textContent = label;
    button.addEventListener("click", handler);
    return button;
  }

  async function persist(nextWords, successMessage) {
    try {
      bannedWords = await storage.save(nextWords);
      editingIndex = -1;
      setMessage(successMessage, "success");
      render();
    } catch (error) {
      console.error("Zhihu Quiet Feed could not save the list.", error);
      setMessage("保存失败：同步存储空间可能已满。");
    }
  }

  function saveEdit(index, input) {
    const validation = validateWord(bannedWords, input.value, index);
    if (validation) {
      setMessage(validation === "empty" ? "请输入要屏蔽的词或短语。" : "这个短语已经在列表里。");
      input.focus();
      return;
    }

    const nextWords = [...bannedWords];
    nextWords[index] = input.value.trim();
    void persist(nextWords, "短语已更新。");
  }

  function renderEditRow(item, entry) {
    const input = document.createElement("input");
    input.className = "edit-input";
    input.type = "text";
    input.maxLength = 80;
    input.value = entry.word;
    input.setAttribute("aria-label", `编辑 ${entry.word}`);

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.append(
      makeButton("保存", "save", () => saveEdit(entry.index, input)),
      makeButton("取消", "", () => {
        editingIndex = -1;
        setMessage();
        render();
      }),
    );
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        saveEdit(entry.index, input);
      } else if (event.key === "Escape") {
        editingIndex = -1;
        setMessage();
        render();
      }
    });
    item.append(input, actions);
    requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  function renderReadRow(item, entry) {
    const word = document.createElement("span");
    word.className = "word-text";
    word.textContent = entry.word;
    word.title = entry.word;

    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.append(
      makeButton("编辑", "", () => {
        editingIndex = entry.index;
        setMessage();
        render();
      }),
      makeButton("删除", "danger", () => {
        void persist(
          bannedWords.filter((_, index) => index !== entry.index),
          "短语已删除。",
        );
      }),
    );
    item.append(word, actions);
  }

  function render() {
    const entries = filterWordEntries(bannedWords, searchInput.value);
    const pagination = paginateEntries(entries, PAGE_SIZE, requestedPage);
    requestedPage = pagination.page;

    totalCount.textContent = bannedWords.length.toLocaleString();
    resultCount.textContent = `${entries.length.toLocaleString()} 条结果`;
    pageStatus.textContent = `第 ${pagination.page + 1} / ${pagination.pageCount} 页`;
    previousButton.disabled = pagination.page === 0;
    nextButton.disabled = pagination.page >= pagination.pageCount - 1;
    emptyState.hidden = entries.length > 0;
    emptyCopy.textContent =
      bannedWords.length === 0
        ? "还没有屏蔽词。点击工具栏图标，在弹窗里添加。"
        : "没有匹配这个搜索的短语。";
    list.replaceChildren();

    pagination.items.forEach((entry) => {
      const item = document.createElement("li");
      item.className = "word-item";
      item.dataset.index = String(entry.index);
      if (editingIndex === entry.index) {
        renderEditRow(item, entry);
      } else {
        renderReadRow(item, entry);
      }
      list.append(item);
    });
  }

  searchInput.addEventListener("input", () => {
    requestedPage = 0;
    editingIndex = -1;
    render();
  });
  previousButton.addEventListener("click", () => {
    requestedPage -= 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  nextButton.addEventListener("click", () => {
    requestedPage += 1;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  document.querySelector("#close-tab").addEventListener("click", () => window.close());
  document.querySelector("#open-settings").addEventListener("click", async () => {
    try {
      await chrome.runtime.sendMessage({ type: "openSettings" });
    } catch (error) {
      await chrome.tabs.create({ url: chrome.runtime.getURL("settings.html") });
    }
  });

  async function initialize() {
    try {
      bannedWords = await storage.load();
      render();
      storage.watch((words) => {
        bannedWords = words;
        editingIndex = -1;
        render();
      });
    } catch (error) {
      console.error("Zhihu Quiet Feed could not load the list.", error);
      setMessage("读取屏蔽词失败。");
      render();
    }
  }

  void initialize();
})();
