---
linear: ETH-223
github: 5
filed: 2026-12-27
---

# CLIP-77

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-77).
- **Goal**: Play and edit a two-shot match cut.
- **Category**: feature
- **Effort**: Large
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A creator needs to see whether a match reads at speed and adjust its timing without asking a model
to redraw either shot.

## Current state

Slide controls already move individual elements and edit layer timing. The storyboard study compared
two treatments of a cut by hand.

## Approach

Build a playable colour-block pair. Store the match between the two placements, with local element
references and cue frames. Keep artwork inside the shots.

## Scope

Include manual editing, seeking, replay and undo. Avoid model calls, automatic segmentation and
final art generation so a creator can finish a cut by hand.

## Steps

- Block out the two shots from reference shapes and new elements. Compare a direct cut with a staged
  reveal on the same time range.
- For design review, changing the cut frame changes only where the shots meet. Compare the last
  outgoing and first incoming rendered frames using a difference overlay. Neither shot moves or
  scales. Follow
  [Mite's difference-blend rule](../motion-mode.md#how-a-match-cut-survives-a-manual-edit).
- Independent cues may time reveals. They cannot move or resize the matched subject or add lead-in
  or settle animation to repair alignment. Flag mismatches without changing either shot. Let the
  editor inspect the boundary or try another cut frame. Report no match if none is found. Hold cue
  and realignment controls, including accept and undo, pending interaction approval.

## Test plan

- At 30 fps move the beam right and delay it three frames. Scrub both directions and replay at 1×.
  Check the old and new entrance frames and the unchanged ring.
- Break alignment and verify the diagnosis preserves both shots. Try another cut frame and a pair
  with no match. Inspect adjacent frames and replay at 1× to catch movement a boundary comparison
  alone misses. Check pointer and keyboard editing after reopening the pair.

## Why this approach?

Automatic snapping after every edit would erase intentional offsets. A separate pair document would
let the preview drift from the reel.

## Files You'll Touch

| Path                         | Role         | Contains            | Edit or Read |
| ---------------------------- | ------------ | ------------------- | ------------ |
| `src/SceneHandles.tsx`       | Canvas       | Direct manipulation | Edit         |
| `src/SceneTimeline.tsx`      | Timeline     | Layer bars and keys | Edit         |
| `src/SceneInspector.tsx`     | Inspector    | Property edits      | Read         |
| `src/Infographics.tsx`       | Authoring    | Prompt and preview  | Edit         |
| `tests/infographics.spec.ts` | Browser test | Editable slides     | Edit         |

Connect the pair clock to the existing shot controls before adding match and cue edits.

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

- Both treatments play without a model. The creator can change one cue or one position and see the
  change on the intended frames after reopening.
- A broken match reports a mismatch without editing artwork or shot framing. Color and texture
  tolerances, source motion and whole-shot reframing remain open.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Seven-frame spacing describes one reference. It is not a fixed interval for all transitions.
