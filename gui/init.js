"use strict";

const plugin = require("@opencode/plugin");
const M = require("./metrics.js");

const TICK_SECONDS = 0.25;

/** @param {any} tokens */
function tokenUsage(tokens) {
  const cache = (tokens && tokens.cache) || {};
  return {
    input: Number(tokens && tokens.input) || 0,
    output: Number(tokens && tokens.output) || 0,
    reasoning: Number(tokens && tokens.reasoning) || 0,
    cache: {
      read: Number(cache.read) || 0,
      write: Number(cache.write) || 0,
    },
  };
}

/** @param {number | undefined} rate @returns {"success" | "warning" | "danger" | undefined} */
function cacheTone(rate) {
  if (rate === undefined) return undefined;
  if (rate >= 0.9) return "success";
  if (rate >= 0.5) return "warning";
  return "danger";
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const changed = ctx.CreateSignal();

  /** @type {Map<string, any>} */
  const metrics = new Map();
  /** @type {Map<string, { startedAt: number, firstTokenAt?: number }>} */
  const liveSteps = new Map();
  /** @type {Map<string, number>} */
  const loading = new Map();
  /** @type {Set<string>} */
  const loaded = new Set();

  let alive = true;

  /** @param {string} serverId @param {string} sessionId */
  const keyOf = (serverId, sessionId) => `${serverId}\n${sessionId}`;

  /** @param {string} rootId @param {string} serverId */
  function familyOf(rootId, serverId) {
    const all = Sessions.List({ server: serverId });
    /** @type {Map<string, string[]>} */
    const children = new Map();
    for (const session of all) {
      if (!session.parentId) continue;
      const list = children.get(session.parentId) || [];
      list.push(session.id);
      children.set(session.parentId, list);
    }
    const out = [];
    const seen = new Set();
    const queue = [rootId];
    while (queue.length > 0) {
      const id = queue.shift();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      for (const child of children.get(id) || []) queue.push(child);
    }
    return out;
  }

  /** @param {string} serverId @param {string} sessionId */
  function loadHistory(serverId, sessionId) {
    const key = keyOf(serverId, sessionId);
    if (loaded.has(key) || loading.has(key)) return;
    loading.set(key, Date.now());
    task.spawn(async () => {
      try {
        const path = `/api/experimental/session/${encodeURIComponent(sessionId)}/export?sanitize=false`;
        const res = await Server.RequestAsync("GET", path, undefined, {
          server: serverId,
          timeout: 60,
        });
        if (!res.ok) throw new Error(res.error || `HTTP ${res.status}`);
        const payload = res.json && res.json.data ? res.json.data : res.json;
        const messages = payload && Array.isArray(payload.messages) ? payload.messages : [];
        const restored = M.metricsFromAssistantMessages(messages);
        const merged = M.mergeCompleteHistory(metrics.get(key), restored);
        if (merged) metrics.set(key, merged);
      } catch (error) {
        console.warn("[agent-metrics] failed to load session history", sessionId, error);
      } finally {
        loaded.add(key);
        loading.delete(key);
        changed.Fire();
      }
    });
  }

  /** @param {string[]} ids @param {string} serverId @returns {number} */
  function progressOf(ids, serverId) {
    const now = Date.now();
    let min = 100;
    for (const id of ids) {
      const startedAt = loading.get(keyOf(serverId, id));
      if (startedAt === undefined) continue;
      const value = Math.round(95 * (1 - Math.exp(-(now - startedAt) / 600)));
      min = Math.min(min, value);
    }
    return min;
  }

  /** @param {string} rootId @param {string} serverId @returns {any} */
  function aggregate(rootId, serverId) {
    const ids = familyOf(rootId, serverId);
    let historyLoading = false;
    for (const id of ids) {
      const key = keyOf(serverId, id);
      if (!loaded.has(key)) loadHistory(serverId, id);
      if (loading.has(key)) historyLoading = true;
    }

    let combined;
    let mainAgentDuration = 0;
    let subagentDuration = 0;
    /** @type {{ id: string, key: string, metrics: any }[]} */
    const entries = [];

    for (const id of ids) {
      const key = keyOf(serverId, id);
      const current = metrics.get(key);
      if (!current) continue;
      entries.push({ id, key, metrics: current });
      combined = combined ? M.mergeMetrics(combined, current) : current;
      if (id === rootId) mainAgentDuration += current.totalMs;
      else subagentDuration += current.totalMs;
    }

    if (historyLoading) {
      return { loading: true, progress: progressOf(ids, serverId) };
    }
    if (!combined) return undefined;

    const now = Date.now();
    const currentDuration = combined.running ? M.turnDuration(combined, now) ?? 0 : 0;
    const duration = mainAgentDuration + subagentDuration + currentDuration;
    const subagentCount = entries.filter((entry) => entry.id !== rootId).length;

    return {
      loading: false,
      metrics: combined,
      duration,
      currentDuration,
      mainAgentDuration,
      subagentDuration,
      subagentCount,
      entries,
    };
  }

  /** @param {string} sessionId @returns {any} */
  function metricsView(sessionId) {
    changed.Version();
    const session = Sessions.Get(sessionId);
    const serverId = session ? session.serverId : "local";
    const aggregateNow = aggregate(sessionId, serverId);
    if (!aggregateNow || aggregateNow.loading) return aggregateNow;

    const current = aggregateNow.metrics;
    const duration = aggregateNow.duration;
    const currentDuration = aggregateNow.currentDuration;
    const cacheRate = M.sessionCacheHitRate(current.totals);
    const totalInput = current.totals.input + current.totals.cacheRead + current.totals.cacheWrite;
    const generatedTotal = current.totals.output + current.totals.reasoning;
    const totalTokens = totalInput + generatedTotal;
    const averageInput = current.totals.steps > 0 ? totalInput / current.totals.steps : undefined;
    const cacheMissRate = cacheRate === undefined ? undefined : 1 - cacheRate;
    const cacheReadWriteRate =
      current.totals.cacheRead + current.totals.cacheWrite > 0
        ? current.totals.cacheRead / (current.totals.cacheRead + current.totals.cacheWrite)
        : undefined;

    const sessionSpeedValue = M.sessionSpeed(current.totals);
    const turnSpeedValue = M.sessionSpeed(current.turnTotals);

    const timeRows = [
      { id: "duration", label: "累计耗时", icon: "clock", detail: M.formatDuration(duration) },
      { id: "current-turn", label: "本轮耗时", icon: "clock", detail: M.formatDuration(currentDuration) },
      {
        id: "main-agent-time",
        label: "主 Agent 耗时",
        icon: "brain",
        detail: M.formatDuration(aggregateNow.mainAgentDuration),
      },
      {
        id: "subagent-time",
        label: "SubAgent 耗时",
        icon: "brain",
        detail: M.formatDuration(aggregateNow.subagentDuration),
      },
      { id: "subagent-count", label: "SubAgent 数量", icon: "brain", detail: `${aggregateNow.subagentCount} 个` },
      { id: "compactions", label: "压缩次数", icon: "server", detail: `${current.totals.compactions} 次` },
    ];

    const speedRows = [
      {
        id: "speed",
        label: "累计生成速度",
        icon: "brain",
        detail: sessionSpeedValue === undefined ? "—" : `${M.formatSpeed(sessionSpeedValue)} tok/s`,
      },
      {
        id: "turn-speed",
        label: "本轮生成速度",
        icon: "brain",
        detail: turnSpeedValue === undefined ? "—" : `${M.formatSpeed(turnSpeedValue)} tok/s`,
      },
      { id: "generated-tokens", label: "累计生成 Token", icon: "brain", detail: M.formatTokens(generatedTotal) },
      { id: "total-tokens", label: "总 Token 数", detail: M.formatTokens(totalTokens) },
      { id: "output-tokens", label: "累计输出 Token", detail: M.formatTokens(current.totals.output) },
      { id: "reasoning-tokens", label: "累计推理 Token", detail: M.formatTokens(current.totals.reasoning) },
      { id: "speed-calls", label: "模型调用", detail: `${current.totals.steps} 次` },
    ];

    const cacheRows = [
      {
        id: "cache",
        label: "缓存命中率",
        icon: "server",
        tone: cacheTone(cacheRate),
        detail:
          totalInput > 0
            ? `${M.formatTokens(current.totals.cacheRead)} / ${M.formatTokens(totalInput)}`
            : "—",
      },
      {
        id: "cache-read",
        label: "缓存读取",
        icon: "server",
        detail: M.formatTokens(current.totals.cacheRead),
      },
      {
        id: "cache-write",
        label: "缓存写入",
        icon: "server",
        detail: M.formatTokens(current.totals.cacheWrite),
      },
      { id: "fresh-input", label: "新增输入", detail: M.formatTokens(current.totals.input) },
      { id: "total-input", label: "总输入", detail: M.formatTokens(totalInput) },
      { id: "cache-miss", label: "缓存未命中率", detail: M.formatPercent(cacheMissRate, 1) },
      { id: "cache-read-write", label: "缓存读取占比", detail: M.formatPercent(cacheReadWriteRate, 1) },
      {
        id: "average-input",
        label: "平均输入/次",
        detail: averageInput === undefined ? "—" : M.formatTokens(averageInput),
      },
      { id: "cache-calls", label: "模型调用", detail: `${current.totals.steps} 次` },
    ];

    const sessionSpeedLabel = `${M.formatSpeed(sessionSpeedValue)} tok/s`;
    const turnSpeedLabel = `${M.formatSpeed(turnSpeedValue)} tok/s`;

    return {
      duration: current.running
        ? `${M.formatDuration(currentDuration)} (${M.formatDuration(duration)})`
        : M.formatDuration(duration),
      speed: current.running ? `${turnSpeedLabel} (${sessionSpeedLabel})` : sessionSpeedLabel,
      cache: `${M.formatPercent(cacheRate, 1)} 缓存`,
      cacheTone: cacheTone(cacheRate),
      running: current.running,
      timeTitle: current.running
        ? `本轮 ${M.formatDuration(currentDuration)} · 累计 ${M.formatDuration(duration)}`
        : "累计耗时",
      speedTitle: current.running ? `本轮 ${turnSpeedLabel} · 累计 ${sessionSpeedLabel}` : "累计速度",
      cacheTitle: "缓存率",
      timeRows,
      speedRows,
      cacheRows,
    };
  }

  /** @param {string} key @param {(current: any) => any} updater */
  function update(key, updater) {
    metrics.set(key, updater(metrics.get(key) || M.emptyMetrics()));
    changed.Fire();
  }

  /** @param {any} event */
  function onEvent(event) {
    const data = event && event.data;
    const sessionId = data && data.sessionID;
    if (!sessionId) return;
    const serverId = event.serverId || "local";
    const key = keyOf(serverId, sessionId);
    const now = Date.now();

    switch (event.type) {
      case "session.execution.started": {
        liveSteps.delete(key);
        metrics.set(key, M.beginExecution(metrics.get(key) || M.emptyMetrics(), now));
        changed.Fire();
        return;
      }
      case "session.step.started": {
        const startedAt = typeof data.started === "number" ? data.started : now;
        liveSteps.set(key, { startedAt });
        update(key, (current) => M.beginStep(current, startedAt));
        return;
      }
      case "session.step.first-token": {
        const live = liveSteps.get(key);
        if (live) live.firstTokenAt = now;
        update(key, (current) => M.markFirstToken(current, now));
        return;
      }
      case "session.step.ended": {
        const live = liveSteps.get(key);
        const tokens = tokenUsage(data.tokens);
        const cost = typeof data.cost === "number" ? data.cost : 0;
        update(key, (current) => {
          let value = current;
          if (value.stepStartedAt === undefined) value = M.beginStep(value, live ? live.startedAt : now);
          return M.completeStep(value, now, tokens, live && live.firstTokenAt, cost);
        });
        liveSteps.delete(key);
        return;
      }
      case "session.step.failed": {
        liveSteps.delete(key);
        update(key, (current) => ({ ...current, stepStartedAt: undefined, firstTokenAt: undefined }));
        return;
      }
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted": {
        const outcome = event.type === "session.execution.succeeded"
          ? "succeeded"
          : event.type === "session.execution.failed"
            ? "failed"
            : "interrupted";
        liveSteps.delete(key);
        update(key, (current) => M.finishExecution(current, now, outcome));
        return;
      }
      case "session.idle": {
        const current = metrics.get(key);
        if (current && current.running) {
          update(key, (value) => M.finishExecution(value, now, "succeeded"));
        }
        return;
      }
      case "session.compaction.ended":
      case "session.compaction.failed": {
        loaded.delete(key);
        changed.Fire();
        return;
      }
      default:
        return;
    }
  }

  const events = Server.OnEvent("session.", { allServers: true });
  events.Connect(onEvent);

  const ticker = task.spawn(async () => {
    while (alive) {
      await task.wait(TICK_SECONDS);
      if (!alive) return;
      for (const value of metrics.values()) {
        if (value.running) {
          changed.Fire();
          break;
        }
      }
    }
  });

  ctx.Disposing.Connect(() => {
    alive = false;
    task.cancel(ticker);
  });

  ctx.AddComposerPill({
    id: "duration",
    order: 20,
    show(props) {
      const view = metricsView(props.sessionId);
      if (!view) return undefined;
      if (view.loading) {
        return {
          label: `读取历史中… ${view.progress}%`,
          icon: "clock",
          tone: "warning",
          title: "正在读取完整会话历史",
        };
      }
      return {
        label: view.duration,
        icon: "clock",
        tone: view.running ? "warning" : undefined,
        title: view.timeTitle,
        rows: view.timeRows,
      };
    },
  });

  ctx.AddComposerPill({
    id: "speed",
    order: 21,
    show(props) {
      const view = metricsView(props.sessionId);
      if (!view || view.loading) return undefined;
      return {
        label: view.speed,
        icon: "brain",
        tone: view.running ? "warning" : undefined,
        title: view.speedTitle,
        rows: view.speedRows,
      };
    },
  });

  ctx.AddComposerPill({
    id: "cache",
    order: 22,
    show(props) {
      const view = metricsView(props.sessionId);
      if (!view || view.loading) return undefined;
      return {
        label: view.cache,
        icon: "server",
        tone: view.cacheTone,
        title: view.cacheTitle,
        rows: view.cacheRows,
      };
    },
  });
});

