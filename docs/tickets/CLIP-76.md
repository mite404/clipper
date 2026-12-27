---
linear: ETH-222
github: 4
filed: 2026-12-27
---

# CLIP-76

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-76).
- **Goal**: Nest editable shot sources and instances.
- **Category**: feature
- **Effort**: Large
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

The same mark can appear eleven times. A creator needs to fix its geometry once and still move just
one copy.

## Current state

A stored slide has an ID, name and HTML. The stage edits individual layers. There is no parent shot
clock in that record.

## Approach

Use a composition source for the canvas, rate, duration, ordered layers and local keys. Each
instance refers to a source and owns its placement, parent start and visible source range. Keep
identities stable across save and reopen.

## Scope

Work inside Motion mode. Reuse editable graphics. Exclude Video Editor clips, a reusable asset
library and batch rendering. Duplicating a shot creates a linked instance. Source edits update every
linked instance. Dragging a shot edge trims only that instance's visible source range, without
stretching or retiming the source.

## Steps

- Define how a parent frame maps into a child, including trims, mixed rates and the exclusive end.
  Reject broken links and cycles without losing saved artwork. Keep existing slides readable.
- Open a nested shot at the matching frame and return to the parent. Distinguish source edits from
  instance edits before applying them. Save and undo each change at the chosen scope.

## Test plan

- At 30 fps, open a shot starting at frame 120 from parent frame 135. Expect child frame 15, or 21
  after trimming six source frames. Check the first excluded frame too.
- Use one mark in a reveal, nine tiles and a sign-off. Change the shared ring, then move only tile
  three. Undo, reopen, and try a self-reference and an indirect cycle.

## Why this approach?

Copying layer trees breaks shared edits. Storing parent offsets in source keys makes moving one shot
retime every use of it.

## Files You'll Touch

| Path                         | Role         | Contains                  | Edit or Read |
| ---------------------------- | ------------ | ------------------------- | ------------ |
| `src/scene.ts`               | Timing       | Frame conversion          | Read         |
| `src/slides.ts`              | Storage      | Slide identity and recall | Edit         |
| `src/scene-source.ts`        | Identity     | Persistent layer IDs      | Read         |
| `src/scene-stage.ts`         | Renderer     | Stage and MOV output      | Edit         |
| `src/scene.test.ts`          | Unit tests   | Frame boundaries          | Edit         |
| `tests/infographics.spec.ts` | Browser test | Editable slides           | Edit         |

Test source identity and frame mapping before wiring the stage and nested navigation.

## Initial state / preflight

- Planned against `dd75a706`. Implementation checks not run. Read `docs/motion-mode.md` and confirm
  the master grants the paths above.
- Run `git rev-parse HEAD` and `git status --short`. Record the base and preserve unrelated work.
- Run `git diff --stat dd75a706..HEAD -- src tests docs` and revalidate changed paths above. Check
  `git diff -- src tests docs` and `git diff --cached -- src tests docs` for unaccounted edits.
- Run `.agents/setup` and `bun --version` (expect the `.bun-version` pin). Expect
  `node scripts/check-tickets.mjs` and `bun run typecheck` to pass. Report baseline failures to the
  coordinator.
- Run `bun run test:ui tests/infographics.spec.ts` with the README servers and Chrome. Expect green.
  Get interaction approval before production UI work. Verify the slides journey after edits.

## Done when

- A shared edit reaches all eleven placements. Moving one tile or sliding its shot leaves other
  placements and source key spacing unchanged.
- Nested navigation, old slides and valid links survive reopening. Invalid graphs fail safely with a
  recoverable explanation.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Protected stretches, time remapping and per-property overrides are ideas to evaluate, not automatic
consequences of nesting.
