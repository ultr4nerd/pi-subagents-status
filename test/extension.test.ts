import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import subagentsStatus, { STATUS_KEY, paint, settledSegments, type AgentInfo } from "../src/index.ts";
import { initTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";

/** A fake pi plus a fake pi-subagents that answers `rpc:list` asynchronously, like the real one. */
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

  let agents: AgentInfo[] = [];
  for (const ch of ["subagents:rpc:list", "subagents:rpc:workflow_list"]) {
    events.on(ch, async (raw) => {
      const { requestId } = raw as { requestId: string };
      await Promise.resolve();
      const data = ch.endsWith(":list") && !ch.includes("workflow") ? { agents } : { workflows: [] };
      events.emit(`${ch}:reply:${requestId}`, { success: true, data });
    });
  }

  const statuses: (string | undefined)[] = [];
  const ui = { setStatus: (key: string, text: string | undefined) => { assert.equal(key, STATUS_KEY); statuses.push(text); } };
  subagentsStatus(pi);
  const fire = async (ev: string, ctx: unknown = { hasUI: true, ui }) => {
    for (const h of handlers.get(ev) ?? []) await h({}, ctx);
  };
  return { events, fire, statuses, setAgents: (a: AgentInfo[]) => { agents = a; } };
}

test("shows running agents, then a settled line", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "setTimeout"] });
  const h = setup();
  await h.fire("session_start");
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(h.statuses, []);

  h.setAgents([{ id: "a", status: "running", toolUses: 3, tokens: { total: 2000 } }]);
  h.events.emit("subagents:started", { id: "a" });
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(h.statuses.at(-1), "◐ 1 agent · 3 tools · 2k");

  h.setAgents([{ id: "a", status: "completed" }]);
  h.events.emit("subagents:completed", { id: "a", status: "completed" });
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.equal(h.statuses.at(-1), "✓ 1 done");

  t.mock.timers.tick(6000);
  assert.equal(h.statuses.at(-1), undefined);
  await h.fire("session_shutdown");
});

test("no pi-subagents installed: stays silent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const handlers = new Map<string, (e: unknown, ctx: unknown) => unknown>();
  const statuses: unknown[] = [];
  const pi = {
    on: (ev: string, h: (e: unknown, ctx: unknown) => unknown) => handlers.set(ev, h),
    events: { on: () => () => {}, emit: () => {} },
  } as unknown as ExtensionAPI;
  subagentsStatus(pi);
  await handlers.get("session_start")!({}, { hasUI: true, ui: { setStatus: (_k: string, v: unknown) => statuses.push(v) } });
  t.mock.timers.tick(1000);
  for (let i = 0; i < 8; i++) await Promise.resolve();
  assert.deepEqual(statuses, []);
});

test("paint uses theme tokens", () => {
  initTheme("dark");
  const out = paint(settledSegments({ done: 4, failed: 1 }), theme)!;
  assert.match(out, /\x1b\[/);
  assert.equal(out.replace(/\x1b\[[0-9;]*m/g, ""), "✗ 1 failed · 4 done");
  assert.equal(out, theme.fg("warning", "✗ ") + theme.fg("warning", "1 failed") + theme.fg("borderMuted", " · ") + theme.fg("text", "4") + theme.fg("muted", " done"));
});
