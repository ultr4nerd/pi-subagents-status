/**
 * pi-subagents-status: one compact status chip for @tintinweb/pi-subagents.
 *
 *   ◐ 5 agents +1 queued · workflow 3/9 · 236 tools · 786k
 *   ✓ 5 done                                  (for a few seconds, then gone)
 *
 * It only calls `ctx.ui.setStatus`, so any footer that renders extension
 * statuses shows it. It reads pi-subagents over the `pi.events` bus
 * (`subagents:rpc:list` / `workflow_list`) rather than tracking events, so it
 * stays correct across `/reload`, resumed agents and agents started before it loaded.
 */
import type { ExtensionAPI, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  activeSegments, isActive, settledSegments, snapshot,
  type AgentInfo, type Role, type Segment, type Tally, type WorkflowInfo,
} from "./summary.ts";

export * from "./summary.ts";

export const STATUS_KEY = "subagents-status";
const TICK_MS = 1000;
const SETTLED_MS = 6000;
const RPC_TIMEOUT_MS = 1000;

/** Lifecycle events that mean "the roster changed, look again". */
const ROSTER_EVENTS = [
  "subagents:ready",
  "subagents:created",
  "subagents:started",
  "subagents:completed",
  "subagents:failed",
  "subagents:workflow_started",
  "subagents:workflow_settled",
] as const;

/** Theme tokens per role, matching pi-tool-ledger's turn summary and pi-quota-footer. */
export const ROLE_COLORS: Record<Role, Parameters<Theme["fg"]>[0]> = {
  spinner: "accent",
  num: "text",
  label: "muted",
  sep: "borderMuted",
  barOn: "accent",
  barOff: "dim",
  ok: "success",
  warn: "warning",
};

/** Style segments with the active theme; plain text when there is no theme. */
export function paint(segs: Segment[] | undefined, theme: Theme | undefined): string | undefined {
  if (!segs) return undefined;
  return segs.map((s) => (theme ? theme.fg(ROLE_COLORS[s.role], s.text) : s.text)).join("");
}

let seq = 0;

/** One request/reply round trip on pi-subagents' RPC bus; `undefined` if nobody answers. */
export function rpc<T>(events: ExtensionAPI["events"], channel: string, timeoutMs = RPC_TIMEOUT_MS): Promise<T | undefined> {
  const requestId = `subagents-status-${Date.now()}-${++seq}`;
  return new Promise((resolve) => {
    const off = events.on(`${channel}:reply:${requestId}`, (reply) => {
      clearTimeout(timer);
      off();
      const r = reply as { success?: boolean; data?: T } | undefined;
      resolve(r?.success ? r.data : undefined);
    });
    const timer = setTimeout(() => {
      off();
      resolve(undefined);
    }, timeoutMs);
    events.emit(channel, { requestId });
  });
}

export default function subagentsStatus(pi: ExtensionAPI): void {
  let ui: Pick<ExtensionUIContext, "setStatus"> & { theme?: Theme } | undefined;
  let shown: string | undefined;
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let settledTimer: ReturnType<typeof setTimeout> | undefined;
  let inflight = false;
  let again = false;
  let wasActive = false;
  let tally: Tally = { done: 0, failed: 0 };

  const show = (text: string | undefined) => {
    if (text === shown) return;
    shown = text;
    ui?.setStatus(STATUS_KEY, text);
  };

  const stopTicking = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };

  const clearSettled = () => {
    if (settledTimer) clearTimeout(settledTimer);
    settledTimer = undefined;
  };

  async function refresh(): Promise<void> {
    if (!ui) return;
    if (inflight) {
      again = true;
      return;
    }
    inflight = true;
    try {
      const [list, wf] = await Promise.all([
        rpc<{ agents: AgentInfo[] }>(pi.events, "subagents:rpc:list"),
        rpc<{ workflows: WorkflowInfo[] }>(pi.events, "subagents:rpc:workflow_list"),
      ]);
      const snap = snapshot(list?.agents ?? [], wf?.workflows ?? []);
      if (isActive(snap)) {
        clearSettled();
        wasActive = true;
        show(paint(activeSegments(snap, frame), ui.theme));
        if (!timer) timer = setInterval(() => { frame++; void refresh(); }, TICK_MS);
      } else {
        stopTicking();
        if (wasActive) {
          wasActive = false;
          const settled = paint(settledSegments(tally), ui.theme);
          tally = { done: 0, failed: 0 };
          show(settled);
          if (settled) {
            clearSettled();
            settledTimer = setTimeout(() => { settledTimer = undefined; show(undefined); }, SETTLED_MS);
          }
        } else if (!settledTimer) {
          show(undefined);
        }
      }
    } finally {
      inflight = false;
      if (again) {
        again = false;
        void refresh();
      }
    }
  }

  const countFinished = (kind: keyof Tally) => (data: unknown) => {
    const a = data as AgentInfo | undefined;
    if (a && a.parentAgentId === undefined && a.workflowId === undefined) tally[kind]++;
  };
  pi.events.on("subagents:completed", countFinished("done"));
  pi.events.on("subagents:failed", countFinished("failed"));
  for (const ch of ROSTER_EVENTS) pi.events.on(ch, () => void refresh());

  pi.on("session_start", async (_event, ctx) => {
    ui = ctx.hasUI ? ctx.ui : undefined;
    shown = undefined;
    tally = { done: 0, failed: 0 };
    wasActive = false;
    void refresh();
  });

  pi.on("session_shutdown", async () => {
    stopTicking();
    clearSettled();
    ui?.setStatus(STATUS_KEY, undefined);
    ui = undefined;
    shown = undefined;
  });
}
