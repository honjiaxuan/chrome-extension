"use strict";

(function runPopup() {
  const { validateWord } = globalThis.ZhihuFilterCore;
  const storage = globalThis.ZhihuFilterStorage;
  const form = document.querySelector("#add-form");
  const newWordInput = document.querySelector("#new-word");
  const message = document.querySelector("#form-message");
  const count = document.querySelector("#word-count");
  const countLabel = document.querySelector("#word-count-label");
  const manageButton = document.querySelector("#manage-list");
  const settingsButtons = [
    document.querySelector("#open-settings"),
    document.querySelector("#open-settings-footer"),
  ];
  const onetabButton = document.querySelector("#open-onetab");
  const dedupeStatus = document.querySelector("#dedupe-status");

  let bannedWords = [];

  function renderCount() {
    count.textContent = bannedWords.length.toLocaleString();
    countLabel.textContent = "条屏蔽词";
  }

  function setMessage(text = "", tone = "error") {
    message.textContent = text;
    message.dataset.tone = tone;
  }

  function setDedupeStatus(text = "", tone = "") {
    dedupeStatus.textContent = text;
    if (tone) dedupeStatus.dataset.tone = tone;
    else delete dedupeStatus.dataset.tone;
  }

  function validationMessage(code) {
    return code === "empty" ? "请输入要屏蔽的词或短语。" : "这个短语已经在列表里。";
  }

  async function addWord(value) {
    const validation = validateWord(bannedWords, value);
    if (validation) {
      setMessage(validationMessage(validation));
      newWordInput.focus();
      return;
    }

    try {
      bannedWords = await storage.save([...bannedWords, value.trim()]);
      newWordInput.value = "";
      renderCount();
      setMessage("已添加到屏蔽列表。", "success");
      newWordInput.focus();
    } catch (error) {
      console.error("Zhihu Quiet Feed could not save the list.", error);
      setMessage("保存失败：同步存储空间可能已满。");
    }
  }

  async function openExtensionPage(type, fallbackPage) {
    try {
      await chrome.runtime.sendMessage({ type });
    } catch (error) {
      await chrome.tabs.create({ url: chrome.runtime.getURL(fallbackPage) });
    }
    window.close();
  }

  async function runDedupe() {
    try {
      const response = await chrome.runtime.sendMessage({ type: "dedupeNow" });
      const result = response?.result;
      if (!result) {
        setDedupeStatus("重复标签页：未收到清理结果。", "error");
        return;
      }
      if (result.disabled) {
        setDedupeStatus("重复标签页清理已关闭。");
      } else if (result.closed > 0) {
        setDedupeStatus(`重复标签页：已关闭 ${result.closed} 个。`, "success");
      } else {
        setDedupeStatus("重复标签页：没有需要清理的标签页。");
      }
    } catch (error) {
      console.warn("Could not clean duplicate tabs.", error);
      setDedupeStatus("重复标签页清理失败。", "error");
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void addWord(newWordInput.value);
  });

  manageButton.addEventListener("click", () => {
    void openExtensionPage("openManage", "zhihu_manage.html");
  });

  settingsButtons.forEach((button) => {
    button.addEventListener("click", () => {
      void openExtensionPage("openSettings", "settings.html");
    });
  });

  onetabButton.addEventListener("click", () => {
    void openExtensionPage("openOneTab", "onetab.html");
  });

  async function initialize() {
    void runDedupe();
    try {
      bannedWords = await storage.load();
      renderCount();
      storage.watch((words) => {
        bannedWords = words;
        renderCount();
      });
    } catch (error) {
      console.error("Zhihu Quiet Feed could not load the list.", error);
      setMessage("读取屏蔽词失败。");
      renderCount();
    }
  }

  void initialize();
})();
