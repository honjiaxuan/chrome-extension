"use strict";

(function exposeFilterCore(root) {
  function cleanDisplayWord(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  function normalizeText(value) {
    return cleanDisplayWord(value).normalize("NFKC").toLocaleLowerCase();
  }

  function sanitizeBannedWords(values) {
    if (!Array.isArray(values)) {
      return [];
    }

    const seen = new Set();
    const sanitized = [];

    for (const value of values) {
      const displayWord = cleanDisplayWord(value);
      const normalizedWord = normalizeText(displayWord);

      if (!normalizedWord || seen.has(normalizedWord)) {
        continue;
      }

      seen.add(normalizedWord);
      sanitized.push(displayWord);
    }

    return sanitized;
  }

  function hasDuplicateWord(values, candidate, excludedIndex = -1) {
    const normalizedCandidate = normalizeText(candidate);

    if (!normalizedCandidate || !Array.isArray(values)) {
      return false;
    }

    return values.some(
      (value, index) => index !== excludedIndex && normalizeText(value) === normalizedCandidate,
    );
  }

  function validateWord(values, candidate, excludedIndex = -1) {
    if (!normalizeText(candidate)) {
      return "empty";
    }

    if (hasDuplicateWord(values, candidate, excludedIndex)) {
      return "duplicate";
    }

    return null;
  }

  function parseFeedItem(serializedMetadata, visibleTitle) {
    if (typeof serializedMetadata !== "string") {
      return null;
    }

    try {
      const metadata = JSON.parse(serializedMetadata);
      const metadataTitle = cleanDisplayWord(metadata?.title);
      const pageTitle = cleanDisplayWord(visibleTitle);

      if (typeof metadata?.type !== "string") {
        return null;
      }

      return {
        type: metadata.type,
        title: pageTitle || metadataTitle,
      };
    } catch {
      return null;
    }
  }

  function titleMatchesBannedWords(title, bannedWords) {
    const normalizedTitle = normalizeText(title);

    if (!normalizedTitle || !Array.isArray(bannedWords)) {
      return false;
    }

    return bannedWords.some((word) => {
      const normalizedWord = normalizeText(word);
      return normalizedWord.length > 0 && normalizedTitle.includes(normalizedWord);
    });
  }

  function compileBannedWords(bannedWords) {
    return sanitizeBannedWords(bannedWords).map(normalizeText);
  }

  function titleMatchesCompiledWords(title, compiledWords) {
    const normalizedTitle = normalizeText(title);

    return (
      normalizedTitle.length > 0 &&
      Array.isArray(compiledWords) &&
      compiledWords.some((word) => normalizedTitle.includes(word))
    );
  }

  function shouldHideFeedItemCompiled(item, compiledWords) {
    return (
      item?.type === "answer" &&
      titleMatchesCompiledWords(item.title, compiledWords)
    );
  }

  function filterWordEntries(words, query) {
    const normalizedQuery = normalizeText(query);

    return sanitizeBannedWords(words)
      .map((word, index) => ({ index, word }))
      .filter(({ word }) => !normalizedQuery || normalizeText(word).includes(normalizedQuery));
  }

  function paginateEntries(entries, pageSize, requestedPage) {
    const safeEntries = Array.isArray(entries) ? entries : [];
    const safePageSize = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : 25;
    const pageCount = Math.max(1, Math.ceil(safeEntries.length / safePageSize));
    const page = Math.min(Math.max(Number(requestedPage) || 0, 0), pageCount - 1);
    const start = page * safePageSize;

    return {
      page,
      pageCount,
      items: safeEntries.slice(start, start + safePageSize),
    };
  }

  function shouldHideFeedItem(item, bannedWords) {
    return (
      item?.type === "answer" &&
      titleMatchesBannedWords(item.title, bannedWords)
    );
  }

  const api = Object.freeze({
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
  });

  root.ZhihuFilterCore = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis === "undefined" ? this : globalThis);
