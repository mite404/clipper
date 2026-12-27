---
linear: ETH-226
github: 8
filed: 2026-12-27
---

# CLIP-80

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-80).
- **Goal**: Assemble a reel from editable shots and cuts.
- **Category**: feature
- **Effort**: Large
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A creator should be able to start from a complete proposal, fix one awkward cut and return to the
same moment in the reel.

## Current state

The four-shot study used a coast, reveal, pattern and sign-off. It was hand-authored and does not
establish the quality of generated reels.

## Approach

Use one ordered reel of nested shots and matches. Offer a whole-reel proposal and a focused view of
any neighbouring pair. Both edit the same underlying placements and cuts.

## Scope

Include ordering, timing and returning to a pair. Exclude Video Editor timeline integration, batch
rendering and 3D scene creation.

## Steps

- Build a reel from an approved brief and selected brand. Preview the sequence before accepting it.
  Allow manual assembly when generation is unavailable.
- Open a pair at the current frame. Preserve other cuts when revising it. On reorder or removal,
  flag displaced matches rather than attaching them to unrelated shots.

## Test plan

- Build four shots with three distinct cuts. Change only the middle cut and compare both outer cuts,
  manual layer edits and the return playhead after save and reopen.
- Start with two shots, extend to four, reorder, remove and undo. Try a partial or invalid proposal
  and ensure the existing reel survives.

## Why this approach?

Separate copies of a transition would require merging edits back into a reel. Stable placement
identities keep the same cut editable in either view.

## Files You'll Touch

| Path                         | Role         | Contains                  | Edit or Read |
| ---------------------------- | ------------ | ------------------------- | ------------ |
| `src/slides.ts`              | Storage      | Slide identity and recall | Edit         |
| `src/Infographics.tsx`       | Authoring    | Prompt and preview        | Edit         |
| `src/SceneWorkspace.tsx`     | Workspace    | Editing surface           | Edit         |
| `src/SceneTimeline.tsx`      | Timeline     | Layer bars and keys       | Edit         |
| `tests/infographics.spec.ts` | Browser test | Editable slides           | Edit         |

Resolve ordered placements and valid neighbours before wiring whole-reel and pair views.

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

- The same cut plays identically in the focused pair and the full reel. An accepted local revision
  does not regenerate unrelated shots.
- Manual and proposed reels remain editable after reopening. Undo restores the prior order and
  matches without dangling references.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Keep the pair usable on its own. A full reel is not a prerequisite for editing a transition.
