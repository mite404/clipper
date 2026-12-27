---
linear: ETH-227
github: 9
filed: 2026-12-27
---

# CLIP-81

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-81).
- **Goal**: Match nested Motion playback and export frames.
- **Category**: feature
- **Effort**: Large
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A match that slips one frame on export can spoil a cut that looked right in the editor.

## Current state

The slide stage renders on a scene clock and exports MOV. A nested reel adds parent offsets, trimmed
child ranges and reused placements.

## Approach

Use the same parent-to-source frame mapping and drawing order for seeking, focused preview, full
playback and Motion export. Compare decoded output against known cue frames.

## Scope

Cover nested Motion output only. Video Editor export and per-clip controls belong to CLIP-73.
Exclude new codecs and batch rendering.

## Steps

- Use a short synthetic reel with shared art, a nonzero trim, mixed frame rates, a replacement and a
  three-frame manual delay. Define expected cue frames independently of the renderer.
- Render and decode Motion output after reopening. Compare the first and last visible frames and the
  frames before, at and after every cut. Check alpha when the output supports it.

## Test plan

- Seek forward and backward, then play at 1×. Compare positions, layer order, visibility, duration
  and frame count with decoded output. Use a documented colour tolerance, never a timing tolerance.
- Check a hard cut and a staged reveal. Cancel an export and rerun it. Recheck an existing
  single-slide export.

## Why this approach?

Sampling the wall clock separately during export creates off-by-one errors at cut boundaries.
Comparing two previews alone would miss an encoder error.

## Files You'll Touch

| Path                         | Role         | Contains             | Edit or Read |
| ---------------------------- | ------------ | -------------------- | ------------ |
| `src/scene.ts`               | Timing       | Frame conversion     | Read         |
| `src/scene-animation.ts`     | Sampling     | Animated values      | Read         |
| `src/scene-stage.ts`         | Renderer     | Stage and MOV output | Edit         |
| `src/SlideExportDialog.tsx`  | Output       | Export controls      | Read         |
| `tests/infographics.spec.ts` | Browser test | Editable slides      | Edit         |

Check the clock and sampled layers first, then compare actual decoded frames.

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

- Playback, focused preview, reopened projects and decoded output agree on the exact frame of every
  cue, including the delayed beam and last visible frame.
- Record the fixture, browser, rate, codec, expected and observed frames. A missing decode or
  aborted run is unknown, not a pass.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Keep fixtures local and synthetic. A verified Motion export says nothing about a Video Editor
export.
