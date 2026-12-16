# Changelog

## [0.1.0] - 2026-12-16

- One-line status chip for `@tintinweb/pi-subagents` via `ctx.ui.setStatus`, so any footer that renders extension statuses shows it.
- While work runs: running and queued top-level agents, workflow progress (`▮▮▯▯▯▯ 3/9`, paused runs marked), tool calls and tokens.
- Once everything settles: `✓ 4 done · 1 stopped` or `✗ 1 failed · 4 done` for a few seconds. A stop is not a failure.
- Reads state over pi-subagents' RPC bus, so it stays right across `/reload`, resumed agents and agents started before it loaded.
- Styled with the pi theme like pi-tool-ledger and pi-quota-footer.
