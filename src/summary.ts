/**
 * Pure part: turn a snapshot of agents and workflows into one status line.
 * No pi imports, so it is trivially testable.
 */

/** The subset of pi-subagents' `SubagentInfo` this extension reads. */
export interface AgentInfo {
  id: string;
  status: string;
  toolUses?: number;
  parentAgentId?: string;
  workflowId?: string;
  tokens?: { total: number };
}

/** The subset of pi-subagents' `WorkflowInfo` this extension reads. */
export interface WorkflowInfo {
  id: string;
  status: string;
  doneCount?: number;
  agentCount?: number;
  totalToolCalls?: number;
  totalTokens?: number;
}

export interface Snapshot {
  running: number;
  queued: number;
  tools: number;
  tokens: number;
  workflows: { done: number; total: number }[];
}

export interface Tally {
  done: number;
  failed: number;
}

export const SPINNER = ["◐", "◓", "◑", "◒"] as const;

const isTopLevel = (a: AgentInfo) => a.parentAgentId === undefined && a.workflowId === undefined;

/**
 * Only top-level agents count: a nested agent's spend already rolls up into its
 * parent, and a workflow's agents are reported by the workflow itself.
 */
export function snapshot(agents: AgentInfo[], workflows: WorkflowInfo[] = []): Snapshot {
  const s: Snapshot = { running: 0, queued: 0, tools: 0, tokens: 0, workflows: [] };
  for (const a of agents) {
    if (!isTopLevel(a)) continue;
    if (a.status === "running") s.running++;
    else if (a.status === "queued") s.queued++;
    else continue;
    s.tools += a.toolUses ?? 0;
    s.tokens += a.tokens?.total ?? 0;
  }
  for (const w of workflows) {
    if (w.status !== "running" && w.status !== "paused") continue;
    // A workflow's agents are not in the agent list above, so their work is added here.
    s.workflows.push({ done: w.doneCount ?? 0, total: w.agentCount ?? 0 });
    s.tools += w.totalToolCalls ?? 0;
    s.tokens += w.totalTokens ?? 0;
  }
  return s;
}

export const isActive = (s: Snapshot) => s.running + s.queued + s.workflows.length > 0;

/** `999` → `999`, `12_345` → `12k`, `786_300` → `786k`, `1_234_567` → `1.2M`. */
export function compactNumber(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `◐ 5 agents +2 queued · 1 workflow 3/9 · 236 tools · 786k`, or `undefined` when idle. */
export function formatActive(s: Snapshot, frame = 0): string | undefined {
  if (!isActive(s)) return undefined;
  const head: string[] = [];
  if (s.running > 0) head.push(plural(s.running, "agent"));
  if (s.queued > 0) head.push(s.running > 0 ? `+${s.queued} queued` : `${s.queued} queued`);
  const parts = head.length ? [head.join(" ")] : [];
  if (s.workflows.length === 1) {
    const w = s.workflows[0]!;
    parts.push(w.total > 0 ? `workflow ${w.done}/${w.total}` : "1 workflow");
  } else if (s.workflows.length > 1) {
    parts.push(plural(s.workflows.length, "workflow"));
  }
  if (s.tools > 0) parts.push(plural(s.tools, "tool"));
  if (s.tokens > 0) parts.push(compactNumber(s.tokens));
  return `${SPINNER[frame % SPINNER.length]} ${parts.join(" · ")}`;
}

/** The brief line shown once everything has settled: `✓ 5 done` or `✗ 1 failed · 4 done`. */
export function formatSettled(t: Tally): string | undefined {
  if (t.done + t.failed === 0) return undefined;
  if (t.failed === 0) return `✓ ${t.done} done`;
  return t.done > 0 ? `✗ ${t.failed} failed · ${t.done} done` : `✗ ${t.failed} failed`;
}
