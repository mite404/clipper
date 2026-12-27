# Motion mode

Motion mode helps people turn a brand's materials into an editable reel. Start with the transition
between two shots. A creator should be able to judge the cut in a rough storyboard, change the
timing of one shape by hand, and see that edit in the full reel.

This is the product requirements document. Clipper already supports
[layer placement](../src/SceneInspector.tsx) and [timing and keyframes](../src/SceneTimeline.tsx)
within a slide. The nested reel below is a design for extending those controls. See
[the ticket master](master-tickets.md) for delivery status.

## Decisions

- Follow the supplied brand examples, style guide, or design system. Sierra is one example in the
  [motion graphics glossary](gfx/motion-graphics-glossary.md), never the default for another brand.
- Start with a transition designer. The model recommends the framing and pacing of a match cut. Show
  the proposal as a playable storyboard of simple colour shapes drawn from the references and newly
  designed elements.
- Support both entry points: propose a whole reel or work on two shots. Editing a cut in isolation
  changes the same cut in the reel.
- Make each shot a nested composition. People can always adjust the placement and timing of the
  elements the model creates, including after replacing rough shapes with finished artwork.
- Keep 3D diorama creation in a separate tool. Motion mode can use its renders like other footage.
  Source media stays in the browser.

## How the compositions nest

A **precomp** is a composition used as one layer inside another composition. Its source owns its
canvas, duration, frame rate, layers, and local keyframes. Each placement of that source in a parent
is an **instance**. Moving the whole shot later in the reel leaves the spacing between its internal
keyframes intact.

This example uses the Causa Prima reference. Each shot is a precomp. The reusable mark contains only
the artwork, so the pattern can repeat it without repeating the reveal's backdrop or entrance.

```text
Brand reel
├── Coast (shot)
│   └── Local footage or still of the sculpture
├── Reveal (shot)
│   ├── Backdrop
│   └── Brand mark (precomp)
│       ├── Ring with diamond cutout
│       ├── Beam
│       └── Base
├── Pattern (shot)
│   ├── Colour tiles
│   └── Nine instances of Brand mark
└── Sign-off (shot)
    ├── One instance of Brand mark
    └── Wordmark
```

The ring, beam, and base are editable shapes. The photographed sculpture is one layer unless the
creator supplies separate parts or isolates them. A colour block can stand in for an object without
implying that Clipper can extract it from a video.

## What changes when you edit a shot

In the reel, move a shot, change its framing, or adjust the cut. Open the shot at the corresponding
local frame to move an element, trim its layer bar, or adjust keyframes and easing. For example, at
normal speed, a shot starting at 4 seconds with no trim opens at 0.5 seconds when the reel is at
4.5. Return to the reel at the same moment to judge the edit against the neighbouring shot.

Editing the **source** updates every linked use. Changing the ring geometry in Brand mark affects
the reveal, all nine tiles, and the sign-off. Moving the third tile in Pattern changes only that
placement. The editor should make the scope clear before a person or the model edits a shared
source.

For example, the reveal needs the beam to appear after the ring, but the pattern needs the whole
mark immediately. One option is to expose the beam's entrance time on the Brand mark instance in
Reveal. Changing that time would leave the nine tiles and the sign-off alone.

### One source for Motion Graphics and the Video Editor

Use the same definition of a nested composition for a reel shot and a Video Editor slide clip
(CLIP-73). Both refer to the live source. Double-clicking a clip or switching to Motion Graphics
with it selected should open the same editable text, shapes, and keyframes. Neither path needs an
export and reimport after an edit.

The parent determines what the creator edits. A Motion Graphics reel arranges shots and designs the
matches between them. The Video Editor places a composition on a track alongside footage and audio.
The proposed design shares how both parents translate time and draw a frame. The choice of where to
combine moving footage and graphics remains open.

## How a match cut survives a manual edit

In the Relume example, the embroidered mark and the drawn mark occupy the same part of the frame. A
straight cut can carry the viewer's eye across the change in material. In the Causa Prima example,
the ring, beam, base, and background change in sequence, about seven frames apart at 30 fps. That
timing describes one reference, not a preset for every brand.

Mite's acceptance rule: “you need to use a difference blending mode to verify the pixels of the
first frame of the next shot, match the position of the pixels of the last frame of the previous
shot.” Moving the outgoing pixels into alignment just before the cut is “cheating.” For real
footage, he added: “for matched cuts to work when using real life footage you have to align them
before you cut into the shot. you can't just pan & scan your way into a matched cut”.

Apply the same rule to real footage and graphics: the subjects must already line up when the cut
happens. Do not add an animated pan or zoom to create the match. Treatment of motion already in a
shot and whether the editor should offer whole-shot reframing remain open.

Keep artwork inside the shots and the match between their instances. In the proposed review, move
only the cut frame and compare its boundary frames in a difference overlay. Inspect adjacent frames
and replay at 1× to catch motion into or out of alignment. Reveal cues may change when elements
appear without moving or resizing the matched subject. If no cut frame matches, report no match and
leave both shots alone. Color and texture tolerances remain open.

The eight-second storyboard study used four shots and two hand-authored treatments per cut. It
showed that editing a pair and playing the reel can share the same timing and framing. Whether a
model can consistently find good matches across different brands remains untested.

## How to judge the result

First, compare real model proposals with a straight cut and a hand-authored transition. Use the
embroidered mark and the staged sculpture reveal as distinct cases. Include a pair with no obvious
match. Difference-blend the decoded frames on either side of the cut and inspect adjacent frames for
moves that manufacture the alignment. Reject failed matches before asking reviewers to judge
framing, pacing, and brand fit at normal speed. Record failures and missing evidence. Keep private
references local. [The Assistant's privacy rules](agent.md#what-leaves-the-browser) also apply to
reference frames.

These checks cover the intended workflow:

- Give the same brief to two brands with different typography and geometry. Each rough cut should
  follow its own guide. A visual pattern inferred from an example cannot override an explicit rule.
- Move the beam to the right and delay its entrance three frames. Replace the rough artwork, then
  ask for a new backdrop. The beam should keep both edits. Other shots should remain unchanged.
- Edit one transition in a longer reel. Compare the frames before, at, and after the cut in the
  two-shot preview, full playback, reopened project, and export. The same elements should line up
  and enter on the same frames.

## After Effects ideas to borrow

Adobe's [precomposing and nesting guide][nesting] distinguishes the source composition from its
layer in the parent. Three related features would help with repeated marks and changing shot
lengths:

- [Essential Properties][properties] let a parent override selected values or keyframes. One tile
  could use an orange ring while its other properties still follow the shared mark.
- [Time remapping][time] lets the parent choose which source frame plays at each moment. A shot can
  pause or change speed without rewriting the source animation.
- [Protected regions][regions] keep selected intervals at their original speed during a stretch.
  Extending a three-second shot to five seconds could keep the first and last half-second intact.
  The middle grows from two seconds to four. The exit starts two seconds later with the same easing
  and spacing. The creator can still edit those keyframes. Protection only affects retiming.

## Shot defaults

Duplicating a shot creates a linked instance. Source edits update every linked instance, while
placement and trims belong to each instance. Dragging a shot edge trims its visible source range
without stretching or retiming it. **Make independent** remains a proposed explicit action.
Protected stretches, time remapping and per-copy property overrides remain ideas to evaluate.

## Open decisions

- Should the first storyboard mix available photos and logos with colour blocks or stay abstract?
- Should footage stay on Video Editor tracks, live inside shots, or support both? Transparent
  overlays and per-clip controls such as scale, position, and fades still need a decision.

[nesting]: https://helpx.adobe.com/after-effects/using/precomposing-nesting-pre-rendering.html
[properties]: https://helpx.adobe.com/after-effects/using/essential-properties.html
[time]: https://helpx.adobe.com/after-effects/using/time-stretching-time-remapping.html
[regions]: https://helpx.adobe.com/after-effects/using/responsive-design.html
