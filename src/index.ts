/**
 * pi-subagents-status: one compact status chip for @tintinweb/pi-subagents.
 *
 *   ◐ 5 agents +1 queued · workflow ▮▮▯▯▯▯ 3/9 · 236 tools · 786k
 *   ✓ 4 done · 1 stopped                      (for a few seconds, then gone)
 *
 * It only calls `ctx.ui.setStatus`, so any footer that renders extension
 * statuses shows it. It reads pi-subagents over the `pi.events` bus
 * (`subagents:rpc:list` / `workflow_list`) rather than tracking events, so it
 * stays correct across `/reload`, resumed agents and agents started before it loaded.
 */
import type { ExtensionAPI, ExtensionUIContext, Theme } from "@earendil-works/pi-coding-agent";
import {
  activeSegments, agentOutcome, emptyTally, isActive, plainText, isTopLevel, settledSegments, snapshot, workflowOutcome,
  type AgentInfo, type Outcome, type Role, type Segment, type Tally, type WorkflowInfo,
} from "./summary.ts";

type StatusUI = Pick<ExtensionUIContext, "setStatus"> & { theme?: Theme };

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
  if (!theme) return plainText(segs);
  return segs.map((s) => theme.fg(ROLE_COLORS[s.role], s.text)).join("");
}

const isFinal = (status: string | undefined) =>
  status !== undefined && status !== "running" && status !== "queued" && status !== "paused";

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
  let ui: StatusUI | undefined;
  /** Bumped on every session start/shutdown; a refresh from an older generation is dropped. */
  let gen = 0;
  let shown: string | undefined;
  let frame = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let settledTimer: ReturnType<typeof setTimeout> | undefined;
  let inflight = false;
  let again = false;
  let wasActive = false;
  let tally: Tally = emptyTally();
  /**
   * Top-level agents and workflows that belong to the current batch. Only their
   * outcomes are tallied, so a stray finish event can never leak into a later batch.
   */
  const seen = new Set<string>();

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

  const resetBatch = () => {
    tally = emptyTally();
    seen.clear();
    wasActive = false;
  };

  /** Fire-and-forget refresh that can never surface as an unhandled rejection. */
  const kick = () => {
    refresh().catch(() => {});
  };

  async function refresh(): Promise<void> {
    if (!ui) return;
    if (inflight) {
      again = true;
      return;
    }
    const myGen = gen;
    inflight = true;
    try {
      const [list, wf] = await Promise.all([
        rpc<{ agents: AgentInfo[] }>(pi.events, "subagents:rpc:list"),
        rpc<{ workflows: WorkflowInfo[] }>(pi.events, "subagents:rpc:workflow_list"),
      ]);
      // The session ended or was replaced while we waited: this answer is not ours to show.
      if (myGen !== gen || !ui) return;
      const agents = list?.agents ?? [];
      const workflows = wf?.workflows ?? [];
      // Settle from the poll too: pi-subagents marks an agent stopped before its
      // finish event fires (and never fires one for a stopped queued agent).
      // `record` drops the id, so the late event cannot count it twice.
      for (const a of agents) if (isTopLevel(a) && isFinal(a.status)) record(a.id, agentOutcome(a.status));
      for (const w of workflows) if (isFinal(w.status)) record(w.id, workflowOutcome(w.status));
      const snap = snapshot(agents, workflows);
      if (isActive(snap)) {
        for (const a of agents) if (isTopLevel(a) && (a.status === "running" || a.status === "queued")) seen.add(a.id);
        for (const w of workflows) if (w.status === "running" || w.status === "paused") seen.add(w.id);
        clearSettled();
        wasActive = true;
        show(paint(activeSegments(snap, frame), ui.theme));
        if (!timer) timer = setInterval(() => { frame++; kick(); }, TICK_MS);
        return;
      }
      stopTicking();
      const settled = wasActive || tally.done + tally.failed + tally.stopped > 0 ? paint(settledSegments(tally), ui.theme) : undefined;
      if (settled || wasActive) {
        // Only a batch that ended is reset. Otherwise `seen` keeps ids from start
        // events whose agent has not shown up in a poll yet (or already finished).
        resetBatch();
      }
      if (settled) {
        show(settled);
        clearSettled();
        settledTimer = setTimeout(() => { settledTimer = undefined; show(undefined); }, SETTLED_MS);
      } else if (!settledTimer) {
        show(undefined);
      }
    } finally {
      if (myGen === gen) {
        inflight = false;
        if (again) {
          again = false;
          kick();
        }
      }
    }
  }

  const record = (id: string | undefined, outcome: Outcome) => {
    if (id === undefined || !seen.delete(id)) return;
    tally[outcome]++;
  };

  pi.events.on("subagents:created", (data) => {
    const a = data as AgentInfo | undefined;
    if (a?.id && isTopLevel(a)) seen.add(a.id);
  });
  pi.events.on("subagents:started", (data) => {
    const a = data as AgentInfo | undefined;
    if (a?.id && isTopLevel(a)) seen.add(a.id);
  });
  pi.events.on("subagents:workflow_started", (data) => {
    const w = data as WorkflowInfo | undefined;
    if (w?.id) seen.add(w.id);
  });
  for (const ch of ["subagents:completed", "subagents:failed"]) {
    pi.events.on(ch, (data) => {
      const a = data as AgentInfo | undefined;
      if (a && isTopLevel(a)) record(a.id, agentOutcome(a.status));
    });
  }
  pi.events.on("subagents:workflow_settled", (data) => {
    const w = data as WorkflowInfo | undefined;
    record(w?.id, workflowOutcome(w?.status));
  });
  // Registered after the tally listeners above, so a refresh always sees the updated tally.
  for (const ch of ROSTER_EVENTS) pi.events.on(ch, kick);

  const endSession = () => {
    gen++;
    stopTicking();
    clearSettled();
    resetBatch();
    inflight = false;
    again = false;
    if (shown !== undefined) ui?.setStatus(STATUS_KEY, undefined);
    shown = undefined;
  };

  pi.on("session_start", async (_event, ctx) => {
    endSession();
    ui = ctx.hasUI ? ctx.ui : undefined;
    kick();
  });

  pi.on("session_shutdown", async () => {
    endSession();
    ui = undefined;
  });
}
