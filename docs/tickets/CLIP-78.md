---
linear: ETH-224
github: 6
filed: 2026-12-27
---

# CLIP-78

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-78).
- **Goal**: Suggest match cuts and revise only the selection.
- **Category**: feature
- **Effort**: Large
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A creator wants a recommendation about composition and pacing without surrendering earlier manual
edits.

## Current state

The prompt can draft a whole slide or target an attached layer. Replacing a whole slide cannot
guarantee that unrelated keys survive.

## Approach

Request a proposal for a selected pair using allowed text, brand rules and stable references.
Preview the match, positions, scale, timing and rationale. Apply only reviewed changes to those
targets.

## Scope

Limit edits to the chosen pair or property. Exclude automatic whole-reel changes and implicit edits
to shared sources. Use the treatments supported by evaluation evidence.

## Steps

- Validate references, bounds, cue order, brand constraints and edit scope before preview. Offer a
  direct cut if the shapes do not match.
- Apply [Mite's difference-blend rule](../motion-mode.md#how-a-match-cut-survives-a-manual-edit) to
  the decoded preview. Reject matches that rely on moving either shot into place at the cut. For
  real footage and graphics, require framing set before the cut rather than an added pan or zoom to
  align the subjects.
- Let a creator adjust or reject the preview. Recheck the current selection and source revision on
  acceptance. Commit the accepted change as one undoable edit.

## Test plan

- Move a beam and delay it three frames. Request a backdrop change. Compare all other values and
  neighbouring cuts before and after apply, undo and reopen.
- Exercise cancellation, malformed replies, stale references, unexpected shared edits and a no-match
  pair with a mocked provider. Inspect the outbound text for media leakage.

## Why this approach?

Replaying a whole model response after a person moved a layer can silently erase their work. A
bounded proposal can be rejected without touching the original.

## Files You'll Touch

| Path                         | Role         | Contains           | Edit or Read |
| ---------------------------- | ------------ | ------------------ | ------------ |
| `src/agent.ts`               | Transport    | Model completion   | Read         |
| `src/Infographics.tsx`       | Authoring    | Prompt and preview | Edit         |
| `src/scene-source.ts`        | Identity     | Stable targets     | Read         |
| `tests/infographics.spec.ts` | Browser test | Editable slides    | Edit         |

Validate proposed edits first. Connect the same proposal to preview, acceptance and undo.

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

- The creator can inspect why the cut works, change one cue, reject it or apply it once. Rejection,
  stale replies and invalid changes leave the saved pair untouched.
- A backdrop-only revision preserves manual placement, timing, other shots and shared artwork. No
  source media crosses the provider boundary.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Mocked responses prove edit safety. Report model judgement separately from those tests.
