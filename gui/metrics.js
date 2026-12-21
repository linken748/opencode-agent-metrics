// @ts-nocheck
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.emptyTotals = emptyTotals;
exports.emptyMetrics = emptyMetrics;
exports.beginExecution = beginExecution;
exports.beginStep = beginStep;
exports.markFirstToken = markFirstToken;
exports.completeStep = completeStep;
exports.finishExecution = finishExecution;
exports.mergeMetrics = mergeMetrics;
exports.mergeCompleteHistory = mergeCompleteHistory;
exports.generatedTokens = generatedTokens;
exports.tokensPerSecond = tokensPerSecond;
exports.stepSpeed = stepSpeed;
exports.cacheHitRate = cacheHitRate;
exports.sessionSpeed = sessionSpeed;
exports.sessionCacheHitRate = sessionCacheHitRate;
exports.turnDuration = turnDuration;
exports.sessionDuration = sessionDuration;
exports.formatDuration = formatDuration;
exports.formatSpeed = formatSpeed;
exports.formatPercent = formatPercent;
exports.formatTokens = formatTokens;
exports.formatCost = formatCost;
exports.estimateTokens = estimateTokens;
exports.metricsFromAssistantMessage = metricsFromAssistantMessage;
exports.metricsFromAssistantMessages = metricsFromAssistantMessages;
function emptyTotals() {
    return {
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
    };
}
function emptyMetrics() {
    return {
        running: false,
        totalMs: 0,
        totals: emptyTotals(),
        turnTotals: emptyTotals(),
    };
}
function beginExecution(metrics, startedAt) {
    if (metrics.running)
        return metrics;
    return {
        ...metrics,
        running: true,
        startedAt,
        endedAt: undefined,
        outcome: undefined,
        stepStartedAt: undefined,
        firstTokenAt: undefined,
        turnTotals: emptyTotals(),
    };
}
function beginStep(metrics, startedAt) {
    const active = metrics.running ? metrics : beginExecution(metrics, startedAt);
    if (active.stepStartedAt !== undefined)
        return active;
    return {
        ...active,
        stepStartedAt: startedAt,
        firstTokenAt: undefined,
    };
}
function markFirstToken(metrics, firstTokenAt) {
    if (!metrics.running || metrics.stepStartedAt === undefined || metrics.firstTokenAt !== undefined) {
        return metrics;
    }
    return { ...metrics, firstTokenAt };
}
function completeStep(metrics, endedAt, tokens, firstTokenAt, cost = 0) {
    if (metrics.stepStartedAt === undefined)
        return metrics;
    const streamStart = firstTokenAt ?? metrics.firstTokenAt ?? metrics.stepStartedAt;
    const step = {
        startedAt: metrics.stepStartedAt,
        endedAt,
        tokens,
        cost,
        streamMs: Math.max(0, endedAt - streamStart),
    };
    return {
        ...metrics,
        stepStartedAt: undefined,
        firstTokenAt: undefined,
        lastStep: step,
        totals: {
            steps: metrics.totals.steps + 1,
            input: metrics.totals.input + tokens.input,
            output: metrics.totals.output + tokens.output,
            reasoning: metrics.totals.reasoning + tokens.reasoning,
            cacheRead: metrics.totals.cacheRead + tokens.cache.read,
            cacheWrite: metrics.totals.cacheWrite + tokens.cache.write,
            streamMs: metrics.totals.streamMs + step.streamMs,
            cost: metrics.totals.cost + cost,
            compactions: metrics.totals.compactions,
            untimedGenerated: metrics.totals.untimedGenerated,
        },
        turnTotals: {
            steps: metrics.turnTotals.steps + 1,
            input: metrics.turnTotals.input + tokens.input,
            output: metrics.turnTotals.output + tokens.output,
            reasoning: metrics.turnTotals.reasoning + tokens.reasoning,
            cacheRead: metrics.turnTotals.cacheRead + tokens.cache.read,
            cacheWrite: metrics.turnTotals.cacheWrite + tokens.cache.write,
            streamMs: metrics.turnTotals.streamMs + step.streamMs,
            cost: metrics.turnTotals.cost + cost,
            compactions: metrics.turnTotals.compactions,
            untimedGenerated: metrics.turnTotals.untimedGenerated,
        },
    };
}
function finishExecution(metrics, endedAt, outcome) {
    if (!metrics.running)
        return metrics;
    return {
        ...metrics,
        running: false,
        totalMs: metrics.totalMs + (turnDuration(metrics, endedAt) ?? 0),
        endedAt,
        outcome,
        stepStartedAt: undefined,
        firstTokenAt: undefined,
    };
}
/** Add restored history that is newer than the current snapshot. */
function mergeMetrics(current, restored) {
    if (!current)
        return restored;
    if (!restored)
        return current;
    const currentEnded = current.endedAt ?? 0;
    const restoredEnded = restored.endedAt ?? 0;
    const running = current.running || restored.running;
    const startedAt = current.running && restored.running
        ? Math.min(current.startedAt ?? Infinity, restored.startedAt ?? Infinity)
        : current.running
            ? current.startedAt
            : restored.running
                ? restored.startedAt
                : current.startedAt ?? restored.startedAt;
    return {
        ...current,
        running,
        totalMs: current.totalMs + restored.totalMs,
        historyEstimated: current.historyEstimated || restored.historyEstimated,
        startedAt: Number.isFinite(startedAt) ? startedAt : undefined,
        endedAt: running ? undefined : currentEnded >= restoredEnded ? current.endedAt : restored.endedAt,
        outcome: running ? undefined : currentEnded >= restoredEnded ? current.outcome : restored.outcome,
        lastStep: (current.lastStep?.endedAt ?? 0) >= (restored.lastStep?.endedAt ?? 0)
            ? current.lastStep
            : restored.lastStep,
        totals: {
            steps: current.totals.steps + restored.totals.steps,
            input: current.totals.input + restored.totals.input,
            output: current.totals.output + restored.totals.output,
            reasoning: current.totals.reasoning + restored.totals.reasoning,
            cacheRead: current.totals.cacheRead + restored.totals.cacheRead,
            cacheWrite: current.totals.cacheWrite + restored.totals.cacheWrite,
            streamMs: current.totals.streamMs + restored.totals.streamMs,
            cost: current.totals.cost + restored.totals.cost,
            compactions: current.totals.compactions + restored.totals.compactions,
            untimedGenerated: current.totals.untimedGenerated + restored.totals.untimedGenerated,
        },
        turnTotals: {
            steps: current.turnTotals.steps + restored.turnTotals.steps,
            input: current.turnTotals.input + restored.turnTotals.input,
            output: current.turnTotals.output + restored.turnTotals.output,
            reasoning: current.turnTotals.reasoning + restored.turnTotals.reasoning,
            cacheRead: current.turnTotals.cacheRead + restored.turnTotals.cacheRead,
            cacheWrite: current.turnTotals.cacheWrite + restored.turnTotals.cacheWrite,
            streamMs: current.turnTotals.streamMs + restored.turnTotals.streamMs,
            cost: current.turnTotals.cost + restored.turnTotals.cost,
            compactions: current.turnTotals.compactions + restored.turnTotals.compactions,
            untimedGenerated: current.turnTotals.untimedGenerated + restored.turnTotals.untimedGenerated,
        },
    };
}
/** Prefer a complete server-side history snapshot while preserving longer exact timing. */
function mergeCompleteHistory(current, restored) {
    if (!current)
        return restored;
    if (!restored)
        return current;
    const currentEnded = current.endedAt ?? 0;
    const restoredEnded = restored.endedAt ?? 0;
    return {
        ...current,
        running: current.running,
        totalMs: Math.max(current.totalMs, restored.totalMs),
        historyEstimated: true,
        startedAt: current.startedAt ?? restored.startedAt,
        endedAt: current.running ? undefined : currentEnded >= restoredEnded ? current.endedAt : restored.endedAt,
        outcome: current.running ? undefined : currentEnded >= restoredEnded ? current.outcome : restored.outcome,
        lastStep: (current.lastStep?.endedAt ?? 0) >= (restored.lastStep?.endedAt ?? 0)
            ? current.lastStep
            : restored.lastStep,
        totals: {
            steps: Math.max(current.totals.steps, restored.totals.steps),
            input: Math.max(current.totals.input, restored.totals.input),
            output: Math.max(current.totals.output, restored.totals.output),
            reasoning: Math.max(current.totals.reasoning, restored.totals.reasoning),
            cacheRead: Math.max(current.totals.cacheRead, restored.totals.cacheRead),
            cacheWrite: Math.max(current.totals.cacheWrite, restored.totals.cacheWrite),
            streamMs: Math.max(current.totals.streamMs, restored.totals.streamMs),
            cost: Math.max(current.totals.cost, restored.totals.cost),
            compactions: Math.max(current.totals.compactions, restored.totals.compactions),
            untimedGenerated: Math.max(current.totals.untimedGenerated, restored.totals.untimedGenerated),
        },
        turnTotals: current.turnTotals.steps > 0 ? current.turnTotals : restored.turnTotals,
    };
}
function generatedTokens(tokens) {
    if (!tokens)
        return undefined;
    return tokens.output + tokens.reasoning;
}
function tokensPerSecond(tokens, streamMs) {
    const generated = generatedTokens(tokens);
    if (generated === undefined || streamMs === undefined || streamMs <= 0)
        return undefined;
    return generated / (streamMs / 1000);
}
function stepSpeed(step) {
    return tokensPerSecond(step?.tokens, step?.streamMs);
}
function cacheHitRate(tokens) {
    if (!tokens)
        return undefined;
    const totalInput = tokens.input + tokens.cache.read + tokens.cache.write;
    if (totalInput <= 0)
        return undefined;
    return tokens.cache.read / totalInput;
}
function sessionSpeed(totals) {
    if (totals.streamMs <= 0)
        return undefined;
    const timedGenerated = Math.max(0, totals.output + totals.reasoning - totals.untimedGenerated);
    return timedGenerated / (totals.streamMs / 1000);
}
function sessionCacheHitRate(totals) {
    const totalInput = totals.input + totals.cacheRead + totals.cacheWrite;
    if (totalInput <= 0)
        return undefined;
    return totals.cacheRead / totalInput;
}
function turnDuration(metrics, now) {
    if (metrics.startedAt === undefined)
        return undefined;
    return Math.max(0, (metrics.running ? now : metrics.endedAt ?? now) - metrics.startedAt);
}
/** Cumulative AI execution time for the session, including the live turn. */
function sessionDuration(metrics, now) {
    return metrics.totalMs + (metrics.running ? turnDuration(metrics, now) ?? 0 : 0);
}
function formatDuration(ms) {
    if (ms === undefined || !Number.isFinite(ms))
        return "—";
    if (ms < 60_000)
        return `${(ms / 1000).toFixed(1)}s`;
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 60)
        return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`;
}
function formatSpeed(tokensPerSecondValue) {
    if (tokensPerSecondValue === undefined || !Number.isFinite(tokensPerSecondValue))
        return "—";
    return tokensPerSecondValue < 10
        ? tokensPerSecondValue.toFixed(1)
        : String(Math.round(tokensPerSecondValue));
}
function formatPercent(rate, digits = 0) {
    if (rate === undefined || !Number.isFinite(rate))
        return "—";
    return `${(rate * 100).toFixed(digits)}%`;
}
function formatTokens(tokens) {
    const value = Math.round(tokens);
    const absolute = Math.abs(value);
    if (absolute >= 1_000_000_000)
        return `${trimCompact(value / 1_000_000_000)}B`;
    if (absolute >= 1_000_000)
        return `${trimCompact(value / 1_000_000)}M`;
    if (absolute >= 1_000)
        return `${trimCompact(value / 1_000)}K`;
    return String(value);
}
function formatCost(cost) {
    if (!Number.isFinite(cost))
        return "—";
    if (cost === 0)
        return "$0.00";
    return `$${Math.abs(cost) < 0.01 ? cost.toFixed(4) : cost.toFixed(2)}`;
}
function trimCompact(value) {
    return Math.abs(value) >= 100
        ? String(Math.round(value))
        : value.toFixed(1).replace(/\.0$/, "");
}
/**
 * Cheap streaming estimate. CJK characters are usually close to one token each;
 * other text is roughly four characters per token. Exact usage arrives at step end.
 */
function estimateTokens(text) {
    const cjk = text.match(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g)?.length ?? 0;
    const other = text.length - cjk;
    return cjk + other / 4;
}
function metricsFromAssistantMessage(message) {
    return metricsFromAssistantMessages([{ type: "assistant", ...message }]);
}
function metricsFromAssistantMessages(messages) {
    const totals = emptyMetrics().totals;
    let totalMs = 0;
    let latest;
    let startedAt;
    let endedAt;
    let hasUsage = false;
    for (const message of messages) {
        if (message.type === "compaction") {
            if (message.status !== "completed" || !message.tokens)
                continue;
            totals.steps += 1;
            totals.input += message.tokens.input;
            totals.output += message.tokens.output;
            totals.reasoning += message.tokens.reasoning;
            totals.cacheRead += message.tokens.cache.read;
            totals.cacheWrite += message.tokens.cache.write;
            totals.cost += message.cost ?? 0;
            totals.compactions += 1;
            totals.untimedGenerated += message.tokens.output + message.tokens.reasoning;
            startedAt ??= message.time.created;
            endedAt = message.time.created;
            hasUsage = true;
            continue;
        }
        if (message.type !== "assistant" || !message.tokens)
            continue;
        if (message.time.completed === undefined) {
            totals.steps += 1;
            totals.input += message.tokens.input;
            totals.output += message.tokens.output;
            totals.reasoning += message.tokens.reasoning;
            totals.cacheRead += message.tokens.cache.read;
            totals.cacheWrite += message.tokens.cache.write;
            totals.cost += message.cost ?? 0;
            totals.untimedGenerated += message.tokens.output + message.tokens.reasoning;
            startedAt ??= message.time.created;
            endedAt = message.time.streamed ?? message.time.created;
            hasUsage = true;
            continue;
        }
        const streamStart = message.time.firstToken ?? message.time.created;
        const streamEnd = message.time.streamed ?? message.time.completed;
        const step = {
            startedAt: message.time.created,
            endedAt: message.time.completed,
            tokens: message.tokens,
            cost: message.cost ?? 0,
            streamMs: Math.max(0, streamEnd - streamStart),
        };
        totalMs += Math.max(0, message.time.completed - message.time.created);
        totals.steps += 1;
        totals.input += message.tokens.input;
        totals.output += message.tokens.output;
        totals.reasoning += message.tokens.reasoning;
        totals.cacheRead += message.tokens.cache.read;
        totals.cacheWrite += message.tokens.cache.write;
        totals.streamMs += step.streamMs;
        totals.cost += step.cost;
        startedAt ??= message.time.created;
        endedAt = message.time.completed;
        latest = step;
        hasUsage = true;
    }
    if (!hasUsage || startedAt === undefined || endedAt === undefined)
        return undefined;
    return {
        running: false,
        totalMs,
        historyEstimated: true,
        startedAt,
        endedAt,
        lastStep: latest,
        totals,
        turnTotals: emptyTotals(),
    };
}

