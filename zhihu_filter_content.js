"use strict";

(function runZhihuFilter() {
  const CARD_SELECTOR = ".Card.TopstoryItem";
  const CONTENT_SELECTOR = ".ContentItem[data-zop]";
  const TITLE_SELECTOR = ".ContentItem-title";
  const HIDDEN_ATTRIBUTE = "data-zqf-hidden";
  const { compileBannedWords, parseFeedItem, shouldHideFeedItemCompiled } =
    globalThis.ZhihuFilterCore;
  const storage = globalThis.ZhihuFilterStorage;

  let compiledWords = [];
  let filterEnabled = true;

  function readCardData(card) {
    const content = card.querySelector(CONTENT_SELECTOR);
    const title = card.querySelector(TITLE_SELECTOR);

    if (!content || !title) {
      return null;
    }

    return parseFeedItem(content.getAttribute("data-zop"), title.textContent);
  }

  function filterCard(card) {
    const item = filterEnabled ? readCardData(card) : null;
    const shouldHide = item ? shouldHideFeedItemCompiled(item, compiledWords) : false;

    if (shouldHide) {
      card.setAttribute(HIDDEN_ATTRIBUTE, "true");
    } else {
      card.removeAttribute(HIDDEN_ATTRIBUTE);
    }
  }

  function filterAllCards() {
    document.querySelectorAll(CARD_SELECTOR).forEach(filterCard);
  }

  function filterAddedTree(node) {
    if (!(node instanceof Element)) {
      return;
    }

    const containingCard = node.closest(CARD_SELECTOR);
    if (containingCard) {
      filterCard(containingCard);
    }

    node.querySelectorAll(CARD_SELECTOR).forEach(filterCard);
  }

  function applyWords(words) {
    compiledWords = compileBannedWords(words);
    filterAllCards();
  }

  function applyEnabled(value) {
    filterEnabled = value !== false;
    filterAllCards();
  }

  function observeFeed() {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach(filterAddedTree);
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true,
    });
  }

  async function initialize() {
    try {
      const settings = await chrome.storage.local.get({ zhihuFilterEnabled: true });
      filterEnabled = settings.zhihuFilterEnabled !== false;
    } catch (error) {
      console.warn("Zhihu Quiet Feed could not read its enabled flag.", error);
      filterEnabled = true;
    }

    try {
      applyWords(await storage.load());
    } catch (error) {
      console.warn("Zhihu Quiet Feed could not read its saved words.", error);
      applyWords([]);
    }

    storage.watch(applyWords);

    try {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName === "local" && changes.zhihuFilterEnabled) {
          applyEnabled(changes.zhihuFilterEnabled.newValue);
        }
      });
    } catch (error) {
      console.warn("Zhihu Quiet Feed could not watch its enabled flag.", error);
    }

    observeFeed();
  }

  void initialize();
})();
