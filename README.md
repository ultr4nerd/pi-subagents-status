# pi-subagents-status

A one-line status chip for [@tintinweb/pi-subagents](https://github.com/tintinweb/pi-subagents), for people who find the agents widget too loud.

![pi-subagents-status in each state](docs/screenshot.png)

```
◐ 5 agents +1 queued · 236 tools · 786k
◑ workflow ▮▮▯▯▯▯ 3/9 · 40 tools · 52k
✓ 4 done · 1 stopped                         ← for a few seconds once everything settles
✗ 1 failed · 4 done
```

Styled with your pi theme the same way as [pi-tool-ledger](https://github.com/ultr4nerd/pi-tool-ledger)'s turn summary and [pi-quota-footer](https://github.com/ultr4nerd/pi-quota-footer)'s bars: numbers in `text`, words in `muted`, separators in `borderMuted`, the spinner and filled bar cells in `accent`.

- Counts top-level agents (running, queued) and running or paused workflows. A stopped agent is reported as stopped, not failed. Nested agents roll up into their parent, and workflow agents into their workflow, so nothing is counted twice.
- It only calls `ctx.ui.setStatus`, so it shows up in any footer that renders extension statuses: pi's own, or [pi-quota-footer](https://github.com/ultr4nerd/pi-quota-footer).
- It reads pi-subagents' state over the `pi.events` RPC bus (`subagents:rpc:list`, `subagents:rpc:workflow_list`) instead of piecing it together from events. That keeps it right after `/reload`, for resumed agents, and for agents that started before it loaded. If pi-subagents isn't installed, it does nothing.

## Install

```bash
pi install npm:pi-subagents-status
```

Pairs well with turning off pi-subagents' own widget (`/agents → Settings → Widget → off`, or `"widgetMode": "off"` in `~/.pi/agent/subagents.json`). FleetView (`↓` at an empty prompt) and `/agents → Running agents` still work for drilling in.

## License

MIT
