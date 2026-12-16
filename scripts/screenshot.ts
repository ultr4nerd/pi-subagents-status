/**
 * Renders the README image: the chip in each state, on a footer header line like
 * pi-quota-footer's (path on the left, statuses and git branch on the right), with
 * pi's dark theme and mock data.
 *
 *   node scripts/screenshot.ts > docs/screenshot.svg
 *   rsvg-convert -z 2 docs/screenshot.svg -o docs/screenshot.png
 */
import { visibleWidth } from "@earendil-works/pi-tui";
import { initTheme, theme } from "../node_modules/@earendil-works/pi-coding-agent/dist/modes/interactive/theme/theme.js";
import { paint } from "../src/index.ts";
import { activeSegments, settledSegments, snapshot, type Segment } from "../src/summary.ts";

initTheme("dark");
const COLS = 96;

const agents = (n: number, tools: number, tokens: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `a${i}`, status: "running", toolUses: tools / n, tokens: { total: tokens / n } }));

const states: [string, Segment[] | undefined][] = [
  ["agents", activeSegments(snapshot([...agents(5, 235, 786_000), { id: "q", status: "queued" }]), 0)],
  ["workflow", activeSegments(snapshot([], [{ id: "wf", status: "running", doneCount: 3, agentCount: 9, totalToolCalls: 40, totalTokens: 52_000 }]), 2)],
  ["settled", settledSegments({ done: 4, failed: 0, stopped: 1 })],
  ["failure", settledSegments({ done: 4, failed: 1, stopped: 0 })],
];

function header(chip: string): string {
  const left = theme.fg("dim", "~/projects/acme-api • refactor-auth");
  const right = `${chip}  ${theme.fg("dim", "main")}`;
  return " " + left + " ".repeat(COLS - 2 - visibleWidth(left) - visibleWidth(right)) + right;
}

const lines: string[] = [];
states.forEach(([, segs], i) => {
  if (i) lines.push("");
  lines.push(header(paint(segs, theme)!));
});

// ---------- ANSI → SVG ----------

const FONT = 13.5;
const CW = FONT * 0.6;
const MONO = "'Geist Mono', 'JetBrains Mono', 'SF Mono', Menlo, monospace";
const DEFAULT_FG = "#dfe1e6";
type Run = { col: number; text: string; fg: string; bg?: string; bold: boolean };

function parse(line: string): Run[] {
  const runs: Run[] = [];
  let fg = DEFAULT_FG;
  let bg: string | undefined;
  let bold = false;
  let col = 0;
  let buf = "";
  let start = 0;
  const flush = () => {
    if (buf) runs.push({ col: start, text: buf, fg, bg, bold });
    buf = "";
    start = col;
  };
  for (let i = 0; i < line.length; ) {
    if (line[i] === "\x1b" && line[i + 1] === "[") {
      const end = line.indexOf("m", i);
      const codes = line.slice(i + 2, end).split(";").map(Number);
      flush();
      for (let k = 0; k < codes.length; k++) {
        const c = codes[k];
        if (c === 0) [fg, bg, bold] = [DEFAULT_FG, undefined, false];
        else if (c === 1) bold = true;
        else if (c === 22) bold = false;
        else if (c === 39) fg = DEFAULT_FG;
        else if (c === 49) bg = undefined;
        else if ((c === 38 || c === 48) && codes[k + 1] === 2) {
          const v = `rgb(${codes[k + 2]},${codes[k + 3]},${codes[k + 4]})`;
          if (c === 38) fg = v;
          else bg = v;
          k += 4;
        }
      }
      i = end + 1;
      continue;
    }
    if (line[i] === "\x1b") {
      i = line.indexOf("\x07", i) + 1 || line.length; // OSC
      continue;
    }
    const ch = String.fromCodePoint(line.codePointAt(i)!);
    buf += ch;
    col++;
    i += ch.length;
  }
  flush();
  return runs;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function drawLine(line: string, x: number, y: number): string {
  let out = "";
  for (const r of parse(line)) {
    if (r.bg) out += `<rect x="${(x + r.col * CW).toFixed(1)}" y="${y - 15}" width="${(r.text.length * CW).toFixed(1)}" height="22" fill="${r.bg}"/>`;
    const weight = r.bold ? ' font-weight="700"' : "";
    let seg = "";
    let segCol = r.col;
    const flushSeg = (col: number) => {
      if (seg.trim()) out += `<text x="${(x + segCol * CW).toFixed(1)}" y="${y}" fill="${r.fg}"${weight} xml:space="preserve">${esc(seg)}</text>`;
      seg = "";
      segCol = col;
    };
    [...r.text].forEach((ch, j) => {
      const col = r.col + j;
      const cx = x + col * CW;
      if (ch === "▮" || ch === "─" || ch === "│") {
        flushSeg(col + 1);
        if (ch === "▮") out += `<rect x="${(cx + 1.4).toFixed(1)}" y="${y - 10.5}" width="${(CW - 2.8).toFixed(1)}" height="12" rx="1.6" fill="${r.fg}"/>`;
        else if (ch === "─") out += `<rect x="${cx.toFixed(1)}" y="${y - 4.5}" width="${(CW + 0.2).toFixed(1)}" height="1" fill="${r.fg}"/>`;
        else out += `<rect x="${(cx + CW / 2 - 0.5).toFixed(1)}" y="${y - 15}" width="1" height="22" fill="${r.fg}"/>`;
        return;
      }
      if (!seg) segCol = col;
      seg += ch;
    });
    flushSeg(0);
  }
  return out;
}

const LH = 22;
const PAD_X = 20;
const PAD_Y = 18;
const BG = "#101218";
const width = Math.round(PAD_X * 2 + COLS * CW);
const height = PAD_Y * 2 + lines.length * LH;
let body = "";
lines.forEach((l, i) => (body += drawLine(l, PAD_X, PAD_Y + i * LH + 15)));
process.stdout.write(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" rx="8" fill="${BG}"/>
<g font-family="${MONO}" font-size="${FONT}">${body}</g>
</svg>
`);
process.exit(0);
