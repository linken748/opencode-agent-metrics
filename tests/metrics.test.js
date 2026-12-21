const { test } = require("node:test");
const assert = require("node:assert/strict");
const M = require("../gui/metrics.js");

const tokens = { input: 1000, output: 400, reasoning: 100, cache: { read: 9000, write: 0 } };

test("cache hit rate uses fresh, read, and write input tokens", () => {
  assert.equal(M.cacheHitRate(tokens), 0.9);
  assert.equal(M.cacheHitRate({ ...tokens, cache: { read: 0, write: 0 } }), 0);
  assert.equal(M.cacheHitRate({ input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }), undefined);
});

test("duration and speed formatters match upstream behavior", () => {
  assert.equal(M.formatDuration(undefined), "—");
  assert.equal(M.formatDuration(12_345), "12.3s");
  assert.equal(M.formatDuration(63_000), "1m 03s");
  assert.equal(M.formatDuration(3_785_000), "1h 03m");
  assert.equal(M.formatTokens(999), "999");
  assert.equal(M.formatTokens(1234), "1.2K");
  assert.equal(M.formatPercent(0.938, 1), "93.8%");
  assert.equal(M.formatSpeed(9.25), "9.3");
  assert.equal(M.formatSpeed(86.4), "86");
});

test("a completed step counts tokens and measures stream time", () => {
  let metrics = M.beginExecution(M.emptyMetrics(), 1000);
  metrics = M.beginStep(metrics, 1000);
  metrics = M.markFirstToken(metrics, 1200);
  metrics = M.completeStep(metrics, 3200, tokens, 1200, 0.5);
  metrics = M.finishExecution(metrics, 5000, "succeeded");

  assert.equal(metrics.running, false);
  assert.equal(metrics.totalMs, 4000);
  assert.equal(metrics.totals.steps, 1);
  assert.equal(metrics.totals.output, 400);
  assert.equal(metrics.totals.reasoning, 100);
  assert.equal(metrics.totals.cacheRead, 9000);
  assert.equal(M.sessionCacheHitRate(metrics.totals), 0.9);
  assert.equal(M.sessionSpeed(metrics.totals), 250);
});

test("history metrics include completed assistant and compaction messages", () => {
  const restored = M.metricsFromAssistantMessages([
    {
      type: "assistant",
      time: { created: 1000, firstToken: 1200, completed: 3200 },
      tokens,
      cost: 0.5,
    },
    {
      type: "compaction",
      status: "completed",
      time: { created: 4000 },
      tokens: { input: 10, output: 20, reasoning: 5, cache: { read: 0, write: 0 } },
      cost: 0,
    },
  ]);
  assert.equal(restored.totals.steps, 2);
  assert.equal(restored.totals.compactions, 1);
  assert.equal(restored.totalMs, 2200);
  assert.equal(restored.totals.streamMs, 2000);
  assert.equal(restored.totals.untimedGenerated, 25);
});

test("mergeCompleteHistory keeps the larger totals", () => {
  const live = {
    running: false,
    totalMs: 5000,
    totals: {
      steps: 2,
      input: 100,
      output: 50,
      reasoning: 0,
      cacheRead: 10,
      cacheWrite: 0,
      streamMs: 1000,
      cost: 0,
      compactions: 0,
      untimedGenerated: 0,
    },
    turnTotals: {
      steps: 0,
      input: 0,
      output: 0,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      streamMs: 0,
      cost: 0,
      compactions: 0,
      untimedGenerated: 0,
    },
  };
  const restored = M.metricsFromAssistantMessages([
    { type: "assistant", time: { created: 1000, completed: 3000 }, tokens, cost: 0.5 },
  ]);
  const merged = M.mergeCompleteHistory(live, restored);
  assert.equal(merged.totalMs, 5000);
  assert.equal(merged.totals.steps, 2);
  assert.equal(merged.totals.cacheRead, 9000);
  assert.equal(merged.historyEstimated, true);
});
