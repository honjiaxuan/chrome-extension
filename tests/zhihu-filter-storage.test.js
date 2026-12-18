const test = require("node:test");
const assert = require("node:assert/strict");

const {
  CHUNK_PREFIX,
  LEGACY_KEY,
  META_KEY,
  createStorageAdapter,
  getStorageItemBytes,
  splitBannedWordsIntoChunks,
} = require("../zhihu_filter_storage.js");

function createMemoryStorage(initial = {}) {
  const data = structuredClone(initial);

  return {
    data,
    async get(keys) {
      if (typeof keys === "string") {
        return { [keys]: data[keys] };
      }
      if (Array.isArray(keys)) {
        return Object.fromEntries(keys.map((key) => [key, data[key]]));
      }
      if (keys && typeof keys === "object") {
        return Object.fromEntries(
          Object.entries(keys).map(([key, fallback]) => [key, data[key] ?? fallback]),
        );
      }
      return structuredClone(data);
    },
    async set(values) {
      Object.assign(data, structuredClone(values));
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) {
        delete data[key];
      }
    },
  };
}

test("splits 1,000 phrases into sync-safe storage items", () => {
  const words = Array.from({ length: 1000 }, (_, index) => `关键词-${index}-测试内容`);
  const chunks = splitBannedWordsIntoChunks(words);

  assert.ok(chunks.length > 1);
  assert.deepEqual(chunks.flat(), words);
  chunks.forEach((chunk, index) => {
    assert.ok(getStorageItemBytes(`${CHUNK_PREFIX}${index}`, chunk) <= 7000);
  });
});

test("round-trips chunked words and removes chunks that are no longer needed", async () => {
  const storage = createMemoryStorage();
  const adapter = createStorageAdapter(storage);
  const largeList = Array.from({ length: 1000 }, (_, index) => `word-${index}`);

  await adapter.save(largeList);
  assert.deepEqual(await adapter.load(), largeList);
  const originalChunkCount = storage.data[META_KEY].chunkCount;
  assert.ok(originalChunkCount > 1);

  await adapter.save(["one", "two"]);
  assert.deepEqual(await adapter.load(), ["one", "two"]);
  assert.equal(storage.data[META_KEY].count, 2);
  for (let index = 1; index < originalChunkCount; index += 1) {
    assert.equal(storage.data[`${CHUNK_PREFIX}${index}`], undefined);
  }
});

test("loads and automatically migrates the legacy single-key list", async () => {
  const storage = createMemoryStorage({
    [LEGACY_KEY]: [" AI ", "ai", "机器人"],
  });
  const adapter = createStorageAdapter(storage);

  assert.deepEqual(await adapter.load(), ["AI", "机器人"]);
  assert.equal(storage.data[LEGACY_KEY], undefined);
  assert.equal(storage.data[META_KEY].count, 2);
  assert.deepEqual(storage.data[`${CHUNK_PREFIX}0`], ["AI", "机器人"]);
});
