---
linear: ETH-225
github: 7
filed: 2026-12-27
---

# CLIP-79

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-79).
- **Goal**: Replace rough shapes without losing edits.
- **Category**: feature
- **Effort**: Medium
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

Replacing a colour block with finished artwork should not force the creator to animate it again.

## Current state

Editable layers already have identities and keys. A new asset can have different proportions or
transparent padding even when it depicts the same shape.

## Approach

Replace the artwork on the chosen target while keeping its identity, placement, animation and match
links. Preview how the new artwork fits before committing.

## Scope

Support supplied local or generated artwork inside Motion mode. Do not build an image generator,
infer separable video objects or introduce a global asset library.

## Steps

- Offer a local fit and anchor adjustment for differently proportioned artwork. Make shared versus
  single-use changes explicit.
- Keep transform keys, easing, order, visible interval and cut references. Preserve the original on
  failure or cancellation. Support undo and reopen.

## Test plan

- Offset and delay the beam three frames. Replace the tall block with a wide transparent asset.
  Check the chosen anchor, entrance frame, timing and untouched neighbouring layers.
- Replace one repeated mark without editing its siblings. Try invalid media, undo a good
  replacement, then reopen and inspect local asset references.

## Why this approach?

Deleting and recreating a layer can keep the still frame looking correct while losing its timing and
breaking the next cut.

## Files You'll Touch

| Path                         | Role         | Contains                  | Edit or Read |
| ---------------------------- | ------------ | ------------------------- | ------------ |
| `src/scene-source.ts`        | Artwork      | Layer identity            | Edit         |
| `src/SceneInspector.tsx`     | Inspector    | Selected layer            | Edit         |
| `src/slides.ts`              | Storage      | Slide identity and recall | Edit         |
| `tests/infographics.spec.ts` | Browser test | Editable slides           | Edit         |

Preserve the target during replacement, then connect preview, history and storage.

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

- A replacement keeps the accepted anchor, existing motion and cue references across replay and
  reopen. The creator can still move and retime it.
- Cancellation and invalid artwork leave the original intact. Undo restores it without changing
  sibling placements.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Test with synthetic art that exposes a shifted anchor. Do not use a private logo as a fixture.
