# Slide authoring

## Sub-features

- Independent Position, Scale and Opacity keys, property curves and CSS entrance easing.
- Layer picking, naming, text, fonts, colours, connector guides and recorded moves.
- Frame rate, ruler, preview zoom, slide media cards and undo.
- Chat resize, hover-to-dock, hiding and draft retention; draggable timeline divider.
- Portable HTML, ProRes 422 and ProRes 4444 alpha. Mobile slide playback in a floating preview.

## How to get to it (user POV)

Choose Infographics, create a slide and expand an element's chevron. Set the playhead, edit X/Y,
scale or opacity in the inspector, then click the stopwatch beside that property. The shortcut is
Option on macOS or Alt+Shift on Windows plus P (Position), S (Scale) or T (Opacity). At an existing
key, the shortcut and stopwatch remove only that key. Click a diamond to seek or drag it to a free
frame on the same row. With two keys, the inspector curve controls the speed between them. Choose
the output type under Export slide.

## Driving it with Playwright

Run `.agents/skills/verify-clipper/scripts/verify.mjs slides`. Set `CHROME_PATH` to a Chromium
executable with HTML-in-Canvas support. Install the scene fonts with `bun run fetch:scene-fonts` if
the checkout lacks them. FFmpeg and ffprobe must be on PATH.

- `scene-keyframes` gives Position and Scale different key times, changes their curves separately,
  updates and removes keys, then checks the slide after reload and in downloaded HTML. Its MOV check
  decodes three frames: a sample pixel lies inside the moving, growing square only on the middle
  frame, where its fade must produce half brightness. The stopwatch journey drags an Opacity key
  from frame 90 to 60 and checks the midpoint of the retimed fade and the Scale lane.
- `scene-entrance` changes easing by preset and by dragging a handle. Imported custom and stepped
  curves must survive inspection without an edit.
- `scene-timeline-zoom` uses the timeline slider, zoom shortcuts and fit. The playhead stays at the
  same frame, and typing in chat leaves the scale alone.
- `infographics` drives the workspace, timing, inspector, agent controls, chat and slide media
  actions. Record Move must add Position diamonds without changing entrance timing. Clip colors
  distinguish text, shapes and lines; editing one survives reload without recoloring the artwork.
  Drag each edge and corner of floating chat, then dock it and toggle it from both buttons. The
  export cases inspect codec tags and foreground/background pixels and exercise cancellation, denied
  writes and retry. `reference-editor` checks a late model reply cannot overwrite a newer slide
  revision.
- `mobile-preview` plays a slide in a touch context, drags to the corners and centre, double-taps
  into fullscreen and back, and checks that playback advances and the floating position survives.

## Gotchas

Model replies and native file-picker outcomes are controlled at their browser boundaries. These
tests verify the editor's handling, not a live model or an operating system dialog. The phone is
emulated Chromium, not iOS Safari. The curves apply per property, not per interval.
