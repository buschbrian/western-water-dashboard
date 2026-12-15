@AGENTS.md

# Claude-specific guidance

`AGENTS.md` above is the repository contract and routes to everything else.
This file adds only what is specific to working here as Claude.

- **Load the applicable skill before specialised work.** `.claude/skills/`
  holds the procedures: `verify`, `reservoir-source`, `science-method-change`,
  `dashboard-ui`, `scope-state`, `data-refresh`, `adr`. A skill is cheaper than
  rediscovering the same rules from the code.
- **Do not infer scientific methodology from surrounding code.** The seasonal
  estimator, the drought sampler and the capacity precedence rules all look
  like ordinary arithmetic and are not. Read
  [`docs/architecture/hydrology-methods.md`](docs/architecture/hydrology-methods.md)
  before changing any of them.
- **Path-scoped rules load from `.claude/rules/`**, and the nearest `AGENTS.md`
  applies to whichever directory you are editing. Read the scoped file, not the
  whole set.
- **Use the repository verification targets** — `npm run verify:fast`,
  `verify:frontend`, `verify:pipeline`, `verify:browser`, `verify:all` — and
  state which one you ran before calling work complete. Do not assemble your own
  command list.
- For browser checks, follow the [local prerequisites](docs/operations/verification.md#browser-prerequisites).
  Use the existing suite with system Chrome and Chrome DevTools MCP for visual inspection.
- **Python runs from the checked-in virtual environment** where one exists:
  `.venv/bin/python -m pytest tests/ -q`.
- For map rendering or hover, follow the [visible map checks](docs/operations/verification.md#two-things-automated-tests-cannot-do).
  Report which layers you actually saw and which checks remain unverified.
