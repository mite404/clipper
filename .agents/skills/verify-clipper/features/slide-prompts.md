# Slide prompts and the style guide

On `experiment/motion-authoring`, not on `main`.

## Sub-features

- A prompt becomes a slide or an edit by JSON operations. `?authoring=script` and `?authoring=html`
  in the address choose the other two routes.
- Every draft is checked on every export frame. An error goes back to the model with a hint, at most
  twice; then the slide stays as it was. A warning is shown and the draft is kept.
- `src/style-guide.json` lists the rules and which of them are errors.
- Shared baseline: text that an edit resizes must stand on the font baseline of the text beside it,
  even if an earlier edit had parted them. Moving it without resizing it is a choice and passes. The
  spec also reads the drawn letters' pixels, so the rule is not only checked against itself.
- Stat colour: with a headline, a stat and a graph line, the first and last match the stat. Reported
  once, by the edit that parts them.

## How to get to it (user POV)

Choose Infographics. Double-click a slide in Project media, or focus its name and press Enter; a
single click only selects it. Press Chat, type in "Describe the scene or a change" and send. "Scene
updated." or "The slide was not changed." appears under the box, with any findings.

## Driving it with Playwright and agent-browser

`.agents/skills/verify-clipper/scripts/verify.mjs authoring` runs the checks, operations and scripts
in the browser that draws the slides. `slides` runs those and the prompt box: refusal, repair, undo,
reload and export on all three routes, and both rules above.

To see a new rule in the running app, start the dev server and give the prompt box a reply you
wrote. From the repository root:

```bash
export AGENT_BROWSER_SESSION=slide-prompt
agent-browser open "http://localhost:5173/?agent-test" && agent-browser set viewport 1440 900 2
agent-browser find role radio click --name Infographics && agent-browser wait 1500
agent-browser focus '[aria-label="Edit slide statistic"]' && agent-browser press Enter
agent-browser wait 1500 && agent-browser find role button click --name "Toggle scene chat"
.agents/skills/verify-clipper/scripts/slide-prompt.sh "Make the number 20% bigger" \
  '{"operations":[{"op":"style","layer":"text-stat-1","style":{"font-size":"240px"}}]}'
agent-browser screenshot "$PWD/.amp/in/artifacts/slide-prompt.png" && agent-browser close
```

That reply leaves "YoY" behind, so the verdict must hold `The slide was not changed.`,
`error sharedBaseline` and `Add -34 to the top of text-stat-1`, and the number must look unchanged.

To judge an entrance or an edit to motion, record the open slide before closing the browser:

```bash
.agents/skills/verify-clipper/scripts/record-slide.sh .amp/in/artifacts/slide.mp4
```

It must end with the clip's path and exit 0. It turns Loop and Ping-pong off and sets the browser to
1x pixels, because a small machine cannot encode 2x while the slide plays. Few distinct pictures
means a slow machine drew few frames, not that the slide skips.

When you add a rule, prove three replies: one that breaks it, one that follows its hint, and one
near miss that must pass. Put them in `tests/motion-authoring.spec.ts`.

## Gotchas

- Replies are controlled at the model boundary. Neither journey shows what a live model writes.
  `bun run eval:motion <cases.json> <folder>` does, and costs money up to `MOTION_EVAL_USD`.
- `agent-browser network route` sends no CORS header, so the page reports that it could not reach
  the model. `slide-prompt.sh` replaces the reply inside the page instead.
- The stage is in a shadow root. `document.querySelector` finds none of its layers; Playwright's
  `canvas #text-stat-1` does.
- An edit is excused for faults the slide already had. The bundled statistic slide always warns
  `headlineLargest`, because its number is larger than its headline.
