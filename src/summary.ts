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
  failedCount?: number;
  agentCount?: number;
  totalToolCalls?: number;
  totalTokens?: number;
}

export interface WorkflowProgress {
  /** Agents that have settled, successfully or not. */
  settled: number;
  total: number;
  paused: boolean;
}

export interface Snapshot {
  running: number;
  queued: number;
  tools: number;
  tokens: number;
  workflows: WorkflowProgress[];
}

/** How a batch ended. A stop is something the user did, so it is not a failure. */
export interface Tally {
  done: number;
  failed: number;
  stopped: number;
}

export type Outcome = keyof Tally;

export const emptyTally = (): Tally => ({ done: 0, failed: 0, stopped: 0 });

/**
 * pi-subagents emits `subagents:failed` for `error`, `stopped` and `aborted`, and
 * `subagents:completed` for `completed` and `steered` (wrapped up at the turn limit).
 */
export function agentOutcome(status: string | undefined): Outcome {
  if (status === "error") return "failed";
  if (status === "stopped" || status === "aborted") return "stopped";
  return "done";
}

/** A settled workflow run: `completed`, `failed` or `killed`. */
export function workflowOutcome(status: string | undefined): Outcome {
  if (status === "failed") return "failed";
  if (status === "killed") return "stopped";
  return "done";
}

export const SPINNER = ["◐", "◓", "◑", "◒"] as const;

export const isTopLevel = (a: { parentAgentId?: string; workflowId?: string }) =>
  a.parentAgentId === undefined && a.workflowId === undefined;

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
    s.workflows.push({
      settled: (w.doneCount ?? 0) + (w.failedCount ?? 0),
      total: w.agentCount ?? 0,
      paused: w.status === "paused",
    });
    s.tools += w.totalToolCalls ?? 0;
    s.tokens += w.totalTokens ?? 0;
  }
  return s;
}

export const isActive = (s: Snapshot) => s.running + s.queued + s.workflows.length > 0;

/** Only paused workflows left: nothing is moving, so the spinner should not turn. */
export const isIdlePaused = (s: Snapshot) => s.running + s.queued === 0 && s.workflows.length > 0 && s.workflows.every((w) => w.paused);

/** `999` → `999`, `12_345` → `12k`, `786_300` → `786k`, `1_234_567` → `1.2M`. */
export function compactNumber(n: number): string {
  if (n < 1000) return String(Math.round(n));
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(n < 10_000_000 ? 1 : 0)}M`;
}

/**
 * A styled piece of the line. Roles map onto pi theme tokens the way pi-tool-ledger
 * and pi-quota-footer use them: numbers in `text`, words in `muted`, separators in
 * `borderMuted`, the spinner in `accent`, outcomes in `success` / `warning`.
 */
export type Role = "spinner" | "num" | "label" | "sep" | "barOn" | "barOff" | "ok" | "warn";
export interface Segment {
  text: string;
  role: Role;
}

export const BAR_CELLS = 6;
/** Same cell as pi-quota-footer's bars: filled and empty differ by color. */
const CELL = "▮";
/** Empty cell when there is no color to tell them apart (plain text). */
const PLAIN_EMPTY_CELL = "▯";

const SEP: Segment = { text: " · ", role: "sep" };
const num = (n: number | string): Segment => ({ text: String(n), role: "num" });
const label = (text: string): Segment => ({ text, role: "label" });
const word = (n: number, w: string) => (n === 1 ? w : `${w}s`);

function join(groups: Segment[][]): Segment[] {
  return groups.flatMap((g, i) => (i === 0 ? g : [SEP, ...g]));
}

function bar(settled: number, total: number): Segment[] {
  const on = total > 0 ? Math.min(BAR_CELLS, Math.round((settled / total) * BAR_CELLS)) : 0;
  const segs: Segment[] = [];
  if (on > 0) segs.push({ text: CELL.repeat(on), role: "barOn" });
  if (on < BAR_CELLS) segs.push({ text: CELL.repeat(BAR_CELLS - on), role: "barOff" });
  return segs;
}

/** `◐ 5 agents +1 queued · workflow ▮▮▯▯▯▯ 3/9 · 236 tools · 786k`, or `undefined` when idle. */
export function activeSegments(s: Snapshot, frame = 0): Segment[] | undefined {
  if (!isActive(s)) return undefined;
  const groups: Segment[][] = [];
  const head: Segment[] = [];
  if (s.running > 0) head.push(num(s.running), label(` ${word(s.running, "agent")}`));
  if (s.queued > 0) head.push(...(s.running > 0 ? [label(" +"), num(s.queued), label(" queued")] : [num(s.queued), label(" queued")]));
  if (head.length) groups.push(head);
  if (s.workflows.length === 1) {
    const w = s.workflows[0]!;
    const g = w.total > 0 ? [label("workflow "), ...bar(w.settled, w.total), num(` ${w.settled}/${w.total}`)] : [num(1), label(" workflow")];
    if (w.paused) g.push(label(" paused"));
    groups.push(g);
  } else if (s.workflows.length > 1) {
    const paused = s.workflows.filter((w) => w.paused).length;
    groups.push([num(s.workflows.length), label(" workflows"), ...(paused ? [label(" ("), num(paused), label(" paused)")] : [])]);
  }
  if (s.tools > 0) groups.push([num(s.tools), label(` ${word(s.tools, "tool")}`)]);
  if (s.tokens > 0) groups.push([num(compactNumber(s.tokens))]);
  const icon = isIdlePaused(s) ? "⏸" : SPINNER[frame % SPINNER.length];
  return [{ text: `${icon} `, role: "spinner" }, ...join(groups)];
}

/** Shown once everything has settled: `✓ 5 done`, `✓ 4 done · 1 stopped`, `✗ 1 failed · 4 done`. */
export function settledSegments(t: Tally): Segment[] | undefined {
  if (t.done + t.failed + t.stopped === 0) return undefined;
  const groups: Segment[][] = [];
  if (t.failed) groups.push([{ text: `${t.failed} failed`, role: "warn" }]);
  if (t.done) groups.push([num(t.done), label(" done")]);
  if (t.stopped) groups.push([num(t.stopped), label(" stopped")]);
  const icon: Segment = t.failed ? { text: "✗ ", role: "warn" } : t.done ? { text: "✓ ", role: "ok" } : { text: "■ ", role: "label" };
  return [icon, ...join(groups)];
}

export const plainText = (segs: Segment[] | undefined) =>
  segs?.map((s) => (s.role === "barOff" ? PLAIN_EMPTY_CELL.repeat(s.text.length) : s.text)).join("");

/** Unstyled forms, handy for tests and logs. */
export const formatActive = (s: Snapshot, frame = 0) => plainText(activeSegments(s, frame));
export const formatSettled = (t: Tally) => plainText(settledSegments(t));
