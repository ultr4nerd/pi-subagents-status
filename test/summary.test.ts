import assert from "node:assert/strict";
import { test } from "node:test";
import { activeSegments, compactNumber, formatActive, formatSettled, isActive, snapshot, type AgentInfo } from "../src/summary.ts";

const agent = (over: Partial<AgentInfo>): AgentInfo => ({ id: Math.random().toString(36), status: "running", ...over });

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

test("workflows", () => {
  assert.equal(formatActive(snapshot([], [{ id: "a", status: "running", doneCount: 3, agentCount: 9, totalToolCalls: 40, totalTokens: 52_000 }])), "◐ workflow ▮▮▮▮▮▮ 3/9 · 40 tools · 52k");
  assert.equal(
    formatActive(snapshot([agent({})], [{ id: "a", status: "running" }, { id: "b", status: "paused" }])),
    "◐ 1 agent · 2 workflows",
  );
});

test("compactNumber", () => {
  assert.equal(compactNumber(999), "999");
  assert.equal(compactNumber(12_345), "12k");
  assert.equal(compactNumber(1_234_567), "1.2M");
  assert.equal(compactNumber(12_345_678), "12M");
});

test("settled line", () => {
  assert.equal(formatSettled({ done: 0, failed: 0 }), undefined);
  assert.equal(formatSettled({ done: 5, failed: 0 }), "✓ 5 done");
  assert.equal(formatSettled({ done: 4, failed: 1 }), "✗ 1 failed · 4 done");
  assert.equal(formatSettled({ done: 0, failed: 2 }), "✗ 2 failed");
});

test("workflow bar: filled cells are a separate role from empty ones", () => {
  const segs = activeSegments(snapshot([], [{ id: "a", status: "running", doneCount: 3, agentCount: 9 }]))!;
  assert.deepEqual(segs.filter((s) => s.role === "barOn" || s.role === "barOff"), [
    { text: "▮▮", role: "barOn" },
    { text: "▮▮▮▮", role: "barOff" },
  ]);
});
