---
linear: ETH-221
github: 3
filed: 2026-12-27
---

# CLIP-75

## Status

- Authoritative record: [master ticket](../master-tickets.md#clip-75).
- **Goal**: Apply the selected brand to Motion proposals.
- **Category**: feature
- **Effort**: Medium
- **Planned at**: main commit `dd75a706`, 2026-12-27.

## Why this matters

A creator should be able to reuse one brief for two brands without carrying the first brand’s look
into the second.

## Current state

The editor has local fonts and a slide prompt. A prompt alone does not distinguish an explicit
design rule from a pattern seen in an example.

## Approach

Keep the chosen guide, design tokens and example-derived preferences with the project. Let creators
inspect and correct the text constraints used to propose a shot.

## Scope

Cover type, colour, geometry and motion cues. Leave asset catalogues and automatic object extraction
out. Neither is needed to express a guide.

## Steps

- Start with two conflicting synthetic brand guides. Separate required values from suggestions and
  show where each came from. Explicit rules win over examples.
- Resolve available fonts locally. Surface missing assets and conflicting requirements before
  applying a proposal. Send only permitted text to a remote model.

## Test plan

- Run the same brief for both brands, switch back, then reopen. Check the selected rules and
  rendered choices, including an example that contradicts a required colour.
- Intercept the request. Check that no frames, embedded assets, project files or private URLs leave
  the browser. Try an unavailable face and a missing guide.

## Why this approach?

If the editor silently infers rules from reference art, a single unusual example can override the
guide for the whole reel.

## Files You'll Touch

| Path                         | Role         | Contains                  | Edit or Read |
| ---------------------------- | ------------ | ------------------------- | ------------ |
| `src/scene-fonts.ts`         | Fonts        | Local faces               | Read         |
| `src/slides.ts`              | Storage      | Slide identity and recall | Edit         |
| `src/Infographics.tsx`       | Authoring    | Prompt and preview        | Edit         |
| `docs/agent.md`              | Privacy      | Request limits            | Read         |
| `tests/infographics.spec.ts` | Browser test | Editable slides           | Edit         |

Resolve the saved selection first, then test the prompt and preview against it.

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

- The same brief yields the selected brand’s constraints after switching and reopening. No example
  brand acts as a hidden default.
- Creators can correct an inferred preference. Missing or contradictory inputs never silently
  replace an explicit rule.
- The PR title starts with this ticket's bracketed Linear identifier.

## Notes

Use made-up brand inputs in tests. Never infer that an approved example applies to every project.
