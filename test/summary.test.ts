import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeSegments, agentOutcome, compactNumber, formatActive, formatSettled, isActive, snapshot, workflowOutcome,
  type AgentInfo, type Tally,
} from "../src/summary.ts";

const agent = (over: Partial<AgentInfo>): AgentInfo => ({ id: Math.random().toString(36), status: "running", ...over });
const tally = (t: Partial<Tally>): Tally => ({ done: 0, failed: 0, stopped: 0, ...t });

test("counts only top-level running/queued agents", () => {
  const s = snapshot([
    agent({ toolUses: 10, tokens: { total: 1000 } }),
    agent({ status: "queued" }),
    agent({ status: "completed", toolUses: 99, tokens: { total: 99_000 } }),
    agent({ parentAgentId: "x", toolUses: 5, tokens: { total: 500 } }),
    agent({ workflowId: "wf", toolUses: 5 }),
  ]);
  assert.deepEqual(s, { running: 1, queued: 1, tools: 10, tokens: 1000, workflows: [] });
});

test("idle snapshot formats to nothing", () => {
  const s = snapshot([agent({ status: "completed" })], [{ id: "wf", status: "completed" }]);
  assert.equal(isActive(s), false);
  assert.equal(formatActive(s), undefined);
});

test("active line", () => {
  const agents = [
    ...Array.from({ length: 5 }, () => agent({ toolUses: 47, tokens: { total: 157_300 } })),
    agent({ status: "queued" }),
  ];
  assert.equal(formatActive(snapshot(agents)), "◐ 5 agents +1 queued · 235 tools · 787k");
  assert.equal(formatActive(snapshot([agent({ toolUses: 1 })]), 1), "◓ 1 agent · 1 tool");
  assert.equal(formatActive(snapshot([agent({ status: "queued" })])), "◐ 1 queued");
});

test("workflows: progress counts failed agents too, and adds the run's work", () => {
  const wf = { id: "a", status: "running", doneCount: 2, failedCount: 1, agentCount: 9, totalToolCalls: 40, totalTokens: 52_000 };
  assert.equal(formatActive(snapshot([], [wf])), "◐ workflow ▮▮▯▯▯▯ 3/9 · 40 tools · 52k");
  assert.equal(
    formatActive(snapshot([agent({})], [{ id: "a", status: "running" }, { id: "b", status: "paused" }])),
    "◐ 1 agent · 2 workflows (1 paused)",
  );
});

test("a paused workflow alone does not spin", () => {
  const s = snapshot([], [{ id: "a", status: "paused", doneCount: 3, agentCount: 9 }]);
  assert.equal(formatActive(s, 2), "⏸ workflow ▮▮▯▯▯▯ 3/9 paused");
});

test("workflow bar: filled and empty cells are separate roles, same glyph as pi-quota-footer", () => {
  const segs = activeSegments(snapshot([], [{ id: "a", status: "running", doneCount: 3, agentCount: 9 }]))!;
  assert.deepEqual(segs.filter((s) => s.role === "barOn" || s.role === "barOff"), [
    { text: "▮▮", role: "barOn" },
    { text: "▮▮▮▮", role: "barOff" },
  ]);
});

test("compactNumber", () => {
  assert.equal(compactNumber(999), "999");
  assert.equal(compactNumber(12_345), "12k");
  assert.equal(compactNumber(1_234_567), "1.2M");
  assert.equal(compactNumber(12_345_678), "12M");
});

test("outcomes: a stop is not a failure, a turn-limit wrap-up is done", () => {
  assert.equal(agentOutcome("completed"), "done");
  assert.equal(agentOutcome("steered"), "done");
  assert.equal(agentOutcome("error"), "failed");
  assert.equal(agentOutcome("stopped"), "stopped");
  assert.equal(agentOutcome("aborted"), "stopped");
  assert.equal(workflowOutcome("completed"), "done");
  assert.equal(workflowOutcome("failed"), "failed");
  assert.equal(workflowOutcome("killed"), "stopped");
});

test("settled line", () => {
  assert.equal(formatSettled(tally({})), undefined);
  assert.equal(formatSettled(tally({ done: 5 })), "✓ 5 done");
  assert.equal(formatSettled(tally({ done: 4, stopped: 1 })), "✓ 4 done · 1 stopped");
  assert.equal(formatSettled(tally({ stopped: 2 })), "■ 2 stopped");
  assert.equal(formatSettled(tally({ done: 4, failed: 1 })), "✗ 1 failed · 4 done");
  assert.equal(formatSettled(tally({ failed: 2 })), "✗ 2 failed");
});
