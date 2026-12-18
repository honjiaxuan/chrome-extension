"use strict";

(function exposeStorage(root, factory) {
  const core = root.ZhihuFilterCore ||
    (typeof module !== "undefined" && module.exports ? require("./zhihu_filter_core.js") : null);
  const api = factory(core, root.chrome);

  root.ZhihuFilterStorage = api;

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})(typeof globalThis === "undefined" ? this : globalThis, function createApi(core, chromeApi) {
  const LEGACY_KEY = "bannedWords";
  const META_KEY = "zqfWordsMeta";
  const CHUNK_PREFIX = "zqfWordsChunk:";
  const FORMAT_VERSION = 2;
  const MAX_CHUNK_BYTES = 7000;
  const encoder = new TextEncoder();

  function getStorageItemBytes(key, value) {
    return encoder.encode(key).length + encoder.encode(JSON.stringify(value)).length;
  }

  function splitBannedWordsIntoChunks(values, maxBytes = MAX_CHUNK_BYTES) {
    const words = core.sanitizeBannedWords(values);
    const chunks = [];
    let currentChunk = [];

    for (const word of words) {
      const chunkKey = `${CHUNK_PREFIX}${chunks.length}`;
      const candidate = [...currentChunk, word];

      if (currentChunk.length > 0 && getStorageItemBytes(chunkKey, candidate) > maxBytes) {
        chunks.push(currentChunk);
        currentChunk = [word];
      } else {
        currentChunk = candidate;
      }

      const activeKey = `${CHUNK_PREFIX}${chunks.length}`;
      if (getStorageItemBytes(activeKey, currentChunk) > maxBytes) {
        throw new RangeError("A banned phrase is too large for synchronized storage.");
      }
    }

    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    return chunks;
  }

  function isManagedStorageKey(key) {
    return key === LEGACY_KEY || key === META_KEY || key.startsWith(CHUNK_PREFIX);
  }

  function createStorageAdapter(storageArea, changeEvent) {
    if (!storageArea) {
      throw new TypeError("A chrome.storage area is required.");
    }

    async function save(values) {
      const words = core.sanitizeBannedWords(values);
      const chunks = splitBannedWordsIntoChunks(words);
      const previous = await storageArea.get({ [META_KEY]: null });
      const previousChunkCount = Number(previous[META_KEY]?.chunkCount) || 0;
      const payload = {
        [META_KEY]: {
          version: FORMAT_VERSION,
          chunkCount: chunks.length,
          count: words.length,
        },
      };

      chunks.forEach((chunk, index) => {
        payload[`${CHUNK_PREFIX}${index}`] = chunk;
      });

      await storageArea.set(payload);

      const obsoleteKeys = [LEGACY_KEY];
      for (let index = chunks.length; index < previousChunkCount; index += 1) {
        obsoleteKeys.push(`${CHUNK_PREFIX}${index}`);
      }
      await storageArea.remove(obsoleteKeys);

      return words;
    }

    async function load() {
      const header = await storageArea.get({
        [META_KEY]: null,
        [LEGACY_KEY]: [],
      });
      const metadata = header[META_KEY];

      if (metadata?.version === FORMAT_VERSION && Number.isInteger(metadata.chunkCount)) {
        const keys = Array.from(
          { length: metadata.chunkCount },
          (_, index) => `${CHUNK_PREFIX}${index}`,
        );
        const storedChunks = keys.length > 0 ? await storageArea.get(keys) : {};
        return core.sanitizeBannedWords(
          keys.flatMap((key) => Array.isArray(storedChunks[key]) ? storedChunks[key] : []),
        );
      }

      const legacyWords = core.sanitizeBannedWords(header[LEGACY_KEY]);
      if (legacyWords.length > 0) {
        await save(legacyWords);
      }
      return legacyWords;
    }

    function watch(callback) {
      if (!changeEvent?.addListener) {
        return () => {};
      }

      let refreshTimer = null;
      const listener = (changes, areaName) => {
        if (areaName !== "sync" || !Object.keys(changes).some(isManagedStorageKey)) {
          return;
        }

        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(async () => {
          callback(await load());
        }, 25);
      };

      changeEvent.addListener(listener);
      return () => {
        clearTimeout(refreshTimer);
        changeEvent.removeListener?.(listener);
      };
    }

    return Object.freeze({ load, save, watch });
  }

  const defaultAdapter = chromeApi?.storage?.sync
    ? createStorageAdapter(chromeApi.storage.sync, chromeApi.storage.onChanged)
    : null;

  return Object.freeze({
    LEGACY_KEY,
    META_KEY,
    CHUNK_PREFIX,
    MAX_CHUNK_BYTES,
    getStorageItemBytes,
    splitBannedWordsIntoChunks,
    isManagedStorageKey,
    createStorageAdapter,
    load: (...args) => defaultAdapter.load(...args),
    save: (...args) => defaultAdapter.save(...args),
    watch: (...args) => defaultAdapter.watch(...args),
  });
});
