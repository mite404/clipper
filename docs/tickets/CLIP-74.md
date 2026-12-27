---
linear: ETH-220
github: 2
filed: 2026-12-27
---

# CLIP-74

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-74).
- **Goal**: Compare real model match cuts with human cuts.
- **Category**: feature
- **Effort**: Medium
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A convincing hand-built storyboard tells us nothing about the cuts a model would actually choose.

## Current state

The storyboard study used four hand-authored shots. It did not test whether a model could choose a
convincing match or pace the reveal.

## Approach

Run a small blinded comparison using public or synthetic shapes. Give the model text descriptions,
geometry, brand constraints and frame counts. Require a proposed match, framing, cue frames and
rationale, or an explicit recommendation to cut directly.

## Scope

Evaluate decisions before building generation UI. Do not train a model, upload references, spend
money without approval or run live calls in CI.

## Steps

- Recreate a fabric-to-vector mark, a staged ring/beam/base reveal and a pair with no convincing
  match. Freeze the shot lengths and the hand-authored and straight-cut baselines before generating.
- Render all three treatments per pair at the same rate. Shuffle labels and review at 1×. Record
  model/version, inputs, raw replies, retries and rejected proposals.

## Test plan

- Apply [Mite's difference-blend rule](../motion-mode.md#how-a-match-cut-survives-a-manual-edit) to
  the last decoded outgoing frame and first decoded incoming frame. Check adjacent frames for
  sliding or scaling that manufactures alignment. Show only passing match clips for scoring. The
  rule applies to real footage and graphics: set framing before the cut, with no added pan or zoom
  to make the subjects meet.
- Score framing, pacing and brand fit before revealing the author. Count failed and missing
  attempts. Mark unrun comparisons unknown.

## Why this approach?

A straight cut can beat an elaborate reveal. A no-match control exposes a model that invents a
correspondence for every pair.

## Files You'll Touch

| Path                        | Role     | Contains             | Edit or Read |
| --------------------------- | -------- | -------------------- | ------------ |
| `docs/motion-mode.md`       | Criteria | Evaluation cases     | Read         |
| `src/agent.ts`              | Provider | Text completion      | Read         |
| `docs/agent.md`             | Privacy  | Allowed requests     | Read         |
| `docs/motion-evaluation.md` | Evidence | Protocol and results | Create       |

Freeze the inputs, record the runs, then report the blind judgements in the evidence document.

## Initial state / preflight

- Planned against `dd75a706`. Implementation checks not run. Read `docs/motion-mode.md` and confirm
  the master grants the paths above.
- Run `git rev-parse HEAD` and `git status --short`. Record the base and preserve unrelated work.
- Run `git diff --stat dd75a706..HEAD -- src tests docs` and revalidate changed paths above. Check
  `git diff -- src tests docs` and `git diff --cached -- src tests docs` for unaccounted edits.
- Run `.agents/setup` and `bun --version` (expect the `.bun-version` pin). Expect
  `node scripts/check-tickets.mjs` and `bun run typecheck` to pass. Report baseline failures to the
  coordinator.
- Check the existing prompt and the privacy rules. No model call is part of setup.

## Done when

- A reviewer can reproduce the comparisons from non-private inputs and inspect real model outputs
  for all three cases.
- The report recommends which treatments to offer or withhold and explains each failure. A negative
  result is valid. A mock or missing run cannot establish model quality.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Keep the original recordings and any identifying URLs out of reports, issues and prompts.
