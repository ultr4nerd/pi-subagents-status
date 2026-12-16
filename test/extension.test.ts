import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import subagentsStatus, { STATUS_KEY, paint, settledSegments, type AgentInfo, type WorkflowInfo } from "../src/index.ts";
import { initTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

/** Let every pending promise chain run (setImmediate is not mocked). */
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

/**
 * A fake pi plus a fake pi-subagents that answers the RPC asynchronously, like the
 * real one. `online = false` makes it stop answering, as after its own shutdown.
 */
function setup() {
  const handlers = new Map<string, ((e: unknown, ctx: unknown) => unknown)[]>();
  const bus = new Map<string, Set<(d: unknown) => void>>();
  const events = {
    on: (ch: string, h: (d: unknown) => void) => {
      if (!bus.has(ch)) bus.set(ch, new Set());
      bus.get(ch)!.add(h);
      return () => bus.get(ch)!.delete(h);
    },
    emit: (ch: string, d?: unknown) => [...(bus.get(ch) ?? [])].forEach((h) => h(d)),
  };
  const pi = {
    on: (ev: string, h: (e: unknown, ctx: unknown) => unknown) => handlers.set(ev, [...(handlers.get(ev) ?? []), h]),
    events,
  } as unknown as ExtensionAPI;

  const state = { agents: [] as AgentInfo[], workflows: [] as WorkflowInfo[], online: true };
  for (const ch of ["subagents:rpc:list", "subagents:rpc:workflow_list"]) {
    events.on(ch, async (raw) => {
      if (!state.online) return;
      const { requestId } = raw as { requestId: string };
      await Promise.resolve();
      const data = ch === "subagents:rpc:list" ? { agents: state.agents } : { workflows: state.workflows };
      events.emit(`${ch}:reply:${requestId}`, { success: true, data });
    });
  }

  const statuses: (string | undefined)[] = [];
  const ui = { setStatus: (key: string, text: string | undefined) => { assert.equal(key, STATUS_KEY); statuses.push(text); } };
  subagentsStatus(pi);
  const fire = async (ev: string, ctx: unknown = { hasUI: true, ui }) => {
    for (const h of handlers.get(ev) ?? []) await h({}, ctx);
    await flush();
  };
  const emit = async (ch: string, d: unknown) => {
    events.emit(ch, d);
    await flush();
  };
  return { emit, fire, state, statuses, last: () => statuses.at(-1) };
}

test("shows running agents, then a settled line, then nothing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  assert.deepEqual(h.statuses, []);

  h.state.agents = [{ id: "a", status: "running", toolUses: 3, tokens: { total: 2000 } }];
  await h.emit("subagents:started", { id: "a", status: "running" });
  assert.equal(h.last(), "◐ 1 agent · 3 tools · 2k");

  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.last(), "◓ 1 agent · 3 tools · 2k", "the interval keeps it ticking");

  h.state.agents = [{ id: "a", status: "completed" }];
  await h.emit("subagents:completed", { id: "a", status: "completed" });
  assert.equal(h.last(), "✓ 1 done");

  t.mock.timers.tick(6000);
  assert.equal(h.last(), undefined);
  const count = h.statuses.length;
  t.mock.timers.tick(5000);
  await flush();
  assert.equal(h.statuses.length, count, "no polling once idle");
});

test("a stopped agent reads as stopped, not failed", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.agents = [{ id: "a", status: "running" }, { id: "b", status: "running" }];
  await h.emit("subagents:started", { id: "a" });
  await h.emit("subagents:started", { id: "b" });
  h.state.agents = [{ id: "a", status: "stopped" }, { id: "b", status: "running" }];
  await h.emit("subagents:failed", { id: "a", status: "stopped" });
  h.state.agents = [{ id: "a", status: "stopped" }, { id: "b", status: "completed" }];
  await h.emit("subagents:completed", { id: "b", status: "completed" });
  assert.equal(h.last(), "✓ 1 done · 1 stopped");
});

test("a stray finish event while idle does not leak into the next batch", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  await h.emit("subagents:failed", { id: "ghost", status: "error" });
  assert.deepEqual(h.statuses, []);

  h.state.agents = [{ id: "a", status: "running" }];
  await h.emit("subagents:started", { id: "a" });
  h.state.agents = [{ id: "a", status: "completed" }];
  await h.emit("subagents:completed", { id: "a", status: "completed" });
  assert.equal(h.last(), "✓ 1 done");
});

test("an agent that finishes before any poll still gets a settled line", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.agents = [{ id: "a", status: "completed" }];
  await h.emit("subagents:started", { id: "a" });
  await h.emit("subagents:completed", { id: "a", status: "completed" });
  assert.equal(h.last(), "✓ 1 done");
});

test("a stop the poll sees before the finish event still counts, once", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.agents = [{ id: "a", status: "running" }, { id: "b", status: "running" }];
  await h.emit("subagents:started", { id: "a" });
  await h.emit("subagents:started", { id: "b" });
  h.state.agents = [{ id: "a", status: "completed" }, { id: "b", status: "running" }];
  await h.emit("subagents:completed", { id: "a", status: "completed" });
  // The user stops b: its status flips now, the finish event comes later.
  h.state.agents = [{ id: "a", status: "completed" }, { id: "b", status: "stopped" }];
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.last(), "✓ 1 done · 1 stopped");
  await h.emit("subagents:failed", { id: "b", status: "stopped" });
  assert.equal(h.last(), "✓ 1 done · 1 stopped");
});

test("stopping a queued agent (no finish event) still shows it", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.agents = [{ id: "q", status: "queued" }];
  await h.emit("subagents:created", { id: "q", status: "queued" });
  assert.equal(h.last(), "◐ 1 queued");
  h.state.agents = [{ id: "q", status: "stopped" }];
  t.mock.timers.tick(1000);
  await flush();
  assert.equal(h.last(), "■ 1 stopped");
});

test("workflows are tallied when they settle; their own agents are not", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.workflows = [{ id: "wf", status: "running", doneCount: 1, agentCount: 3 }];
  await h.emit("subagents:workflow_started", { id: "wf", status: "running" });
  assert.equal(h.last(), "◐ workflow ▮▮▯▯▯▯ 1/3");
  await h.emit("subagents:completed", { id: "child", status: "completed", workflowId: "wf" });
  h.state.workflows = [{ id: "wf", status: "completed" }];
  await h.emit("subagents:workflow_settled", { id: "wf", status: "completed" });
  assert.equal(h.last(), "✓ 1 done");
});

test("shutdown while a refresh is waiting: no crash, no status written, no timer left", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  h.state.agents = [{ id: "a", status: "running" }];
  await h.emit("subagents:started", { id: "a" });
  assert.equal(h.last(), "◐ 1 agent");

  // pi-subagents shuts down first: it stops answering, then reports the agent stopped.
  h.state.online = false;
  await h.emit("subagents:failed", { id: "a", status: "stopped" });
  await h.fire("session_shutdown");
  assert.equal(h.last(), undefined);
  const count = h.statuses.length;

  const rejections: unknown[] = [];
  const onRejection = (e: unknown) => rejections.push(e);
  process.on("unhandledRejection", onRejection);
  try {
    t.mock.timers.tick(10_000); // the pending RPC times out, the old interval would fire
    await flush();
  } finally {
    process.off("unhandledRejection", onRejection);
  }
  assert.deepEqual(rejections, []);
  assert.equal(h.statuses.length, count, "nothing written after shutdown");
});

test("no pi-subagents: never writes a status, even on events", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const h = setup();
  h.state.online = false;
  await h.fire("session_start");
  await h.emit("subagents:ready", {});
  t.mock.timers.tick(5000);
  await flush();
  assert.deepEqual(h.statuses, []);
});

test("paint uses theme tokens", () => {
  initTheme("dark");
  const out = paint(settledSegments({ done: 4, failed: 1, stopped: 0 }), theme)!;
  assert.equal(out.replace(/\x1b\[[0-9;]*m/g, ""), "✗ 1 failed · 4 done");
  assert.equal(out, theme.fg("warning", "✗ ") + theme.fg("warning", "1 failed") + theme.fg("borderMuted", " · ") + theme.fg("text", "4") + theme.fg("muted", " done"));
});
