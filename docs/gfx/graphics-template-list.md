# Graphics template list

Status: an earlier plan, kept for its tables of names and rules. The
[Motion graphics glossary](motion-graphics-glossary.md) is the source of truth for the words, and
the
[Gfx toolset tickets](https://ampcode.com/artifacts/gfx-toolset-tickets-4266e369-0d92-41cb-b262-4a00ea814e16)
are the plan. The forms printed below also carry `finishes` and `appearsOn`, which the tested forms
in `gfx-schemas.mjs` leave out until a slide can do them.

The 31 glossary entries become 15 templates, 6 marks, 2 moves and 4 finishes: 27 names the model can
write. The model only fills in forms. Each form is a graphics tool whose name starts with `gfx_`,
kept apart from Clipper's editing tools. Code decides which tools the model is offered, refuses a
call that breaks a rule, and runs the motion. Nothing in Clipper reads these names yet, so this is
the plan to build from. I need four things from you, listed at the end.

Think of a Keynote deck. A template is a slide layout. A mark is the highlighter pen you take to one
slide. A move is a build, such as a pointer that clicks. A finish is the paper the deck is printed
on. Your notes pointed here: "the purpose is the highlight, not the number of words" makes the
highlighter a pen that works on any slide, so it is a mark and not a slide of its own.

## The model fills in a form and nothing else

A graphic is one small form, called a spec. The model sends it by calling a graphics tool, and the
tool's name says which graphic it makes. This call makes the stat card from Sierra's product
recommendations demo:

```json
{
  "tool": "gfx_create_card",
  "arguments": {
    "content": {
      "kind": "text",
      "title": "3x",
      "subtitle": "conversion rates",
      "logo": "sun-and-ski"
    },
    "side": "right",
    "appearsOn": "three times the conversion"
  }
}
```

The model left `surface` and `finishes` blank, so code fills in glass and no finish. The form has no
place for a position, a size, a colour value, a font or a timing, so the model cannot get those
wrong. Clipper's code sets them to start with, and the same spec always draws the same picture. Once
the graphic exists you can change any of them by hand. The words the model reads to fill in a form
are in
[Assistant graphics prompt](https://ampcode.com/artifacts/assistant-graphics-prompt-907fe023-8b8a-49e9-ac87-f8f4d2826419).

## Graphics tools are separate from editing tools

Clipper's Assistant has three tools for the timeline today, plus the transcript when you opt in.
Graphics get a list of their own, and every name on it starts with `gfx_`. Each tool is one form
with its own schema, its own offered-when rule and its own checks, the way `defineTool` works in
your take-home. An editing call cannot make a graphic, and a graphics call cannot trim or cut a
clip.

| Tool               | Makes                                                                                           | State       |
| ------------------ | ----------------------------------------------------------------------------------------------- | ----------- |
| `gfx_create_text`  | text that stands on its own in the frame: a headline or regular text, with how its words arrive | form tested |
| `gfx_create_card`  | a card, with its own title and subtitle                                                         | form tested |
| `gfx_create_shape` | a shape drawn on part of a graphic: a highlighter block or a felt-pen circle                    | form tested |
| `gfx_create_chart` | a ring, line chart, bar chart or pie, chosen by `kind`                                          | proposed    |

A `gfx_create_` tool makes one finished piece and hands back its id. How a text's words arrive is a
box on the text, named `enter`: typed on like a typewriter, or popping in from a side. One call then
makes the whole piece, and no second call can point at the wrong one. Code still owns the speed and
the timing, and the form has no box for either. Text with no `enter` pops in from below, which is my
default.

The other 9 templates would each get a `gfx_create_` tool of their own. The name `gfx_anim_` is kept
for motion that belongs to no single piece, such as the cursor click. `button` and `arrowNote` would
join `gfx_create_shape` as kinds. `accent` and `focus` draw nothing new, so I would make them a
field on the graphic they colour. Finishes are already a field on every form.

## The first three forms are written and tested

A schema is the form refusing to submit while a required box is empty. One definition gives three
things: the shape the model is shown, the check on what it sends back, and the type the drawing code
reads. Clipper has no schema library today. You approved zod, the one your take-home uses, and it
goes in when the graphics code starts.

| Tool               | Required                                             | Optional, and what code fills in                                                                                                                  |
| ------------------ | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gfx_create_text`  | the words                                            | size (headline), how the words arrive (popping in from below), finishes (none), the spoken words it appears on (the playhead)                     |
| `gfx_create_card`  | the content: a card title, or logos, or 1 to 3 chips | a card subtitle and a logo beside the title (none), surface (glass), side (right), finishes (none), the spoken words it appears on (the playhead) |
| `gfx_create_shape` | the kind, the graphic it sits on, the words it marks | the direction it draws on (left to right)                                                                                                         |

```ts
import { z } from 'zod';

const words = z.string().min(1); // any text, never empty

// On every graphic. Both are optional.
const shared = {
  finishes: z
    .array(z.enum(['handDrawn', 'grainShading', 'animatedPaper', 'filmGrain']))
    .default([]),
  appearsOn: words.optional(), // the spoken words it appears on; left out, it lands at the playhead
};

// Tool name → the form its call must match. Anything not named here is refused.
export const GFX_TOOLS = {
  // Text that stands on its own in the frame: a headline, or smaller regular text.
  // A card's text is on the card.
  gfx_create_text: z.strictObject({
    text: words, // required
    size: z.enum(['h1', 'headline', 'body']).default('headline'),
    // How the words arrive. There is no box for a speed or a time: code owns both.
    enter: z
      .discriminatedUnion('kind', [
        z.strictObject({
          kind: z.literal('popIn'),
          from: z.enum(['below', 'above', 'left', 'right']).default('below'),
        }),
        z.strictObject({ kind: z.literal('typewriter') }),
      ])
      .default({ kind: 'popIn', from: 'below' }),
    ...shared,
  }),

  gfx_create_card: z.strictObject({
    // required: exactly one of these three
    content: z.discriminatedUnion('kind', [
      // The card's own text, not a headline. A stat card is this, with the number as the title.
      z.strictObject({
        kind: z.literal('text'),
        title: words,
        subtitle: words.optional(),
        logo: words.optional(),
      }),
      z.strictObject({ kind: z.literal('logos'), logos: z.array(words).min(1) }),
      z.strictObject({ kind: z.literal('chips'), chips: z.array(words).min(1).max(3) }),
    ]),
    surface: z.enum(['glass', 'felt', 'solid', 'gradient']).default('glass'),
    side: z.enum(['left', 'right']).default('right'),
    ...shared,
  }),

  gfx_create_shape: z.strictObject({
    kind: z.enum(['highlighter', 'circle']), // required
    on: words, // required: the id a gfx_create tool returned
    words, // required: copied from that graphic's text
    direction: z.enum(['ltr', 'rtl']).default('ltr'), // which way it draws on
  }),
};
```

I ran these with zod 4.6.7, outside Clipper. They accept the three cards from Sierra's two demos, a
highlighter and typed-on text, fill in every optional box left blank, and refuse 16 bad calls, such
as text with a colour value or a position, a card with 4 chips, a shape with no graphic to sit on,
and a typewriter that names a time.

The schema decides shape, required boxes, allowed values and counts, which is rules 3 and 9 below.
It cannot tell whether a number was really said, or whether the words a shape marks are in the
graphic. The other checks decide those. The circle's colour is left out until Sierra's colour list
is in.

## A shot holds as many pieces as it needs

There are no fixed arrangements. Each call makes one piece, no piece is required, and pieces on
screen at the same time share the frame. Which pieces a shot needs is taste. It is not on the list
of rules, and it depends on the shots around it.

Sierra's own videos show both ends. In the product recommendations and cancellation demos, every
graphic over the speaker is one piece alone: a headline in one shot, then a stat card or a logo card
in a later shot, never both together. The keynote slides are full compositions. The growth chart
holds a title, a stat and the curve, and the title arrives before the stat. The flow chart fills the
stage screen with no headline at all. I read the demos at one frame every four seconds, so an
overlap shorter than that would not show.

Three things let the model make that call without code guessing at taste:

- Code tells the model what is around the shot. Before the model is asked, code lists the graphics
  already on screen and in the shots just before and after, so it can see that the last shot gave
  the headline.
- Examples carry the taste. Each reference shot you kept is written down as the calls that would
  remake it, with what came before it, and the model is sent those. The Assistant is sent text only
  today, so it cannot look at the pictures themselves.
- Code keeps the pieces apart. The model names a side in words and never a position, and code places
  the pieces so they do not overlap or leave the frame.

Only the card has a side today. Where a headline sits beside another piece is not designed. Nor is
editing by hand: changing the type size inside a card, moving a piece, or moving a card's text out
of the card. Both need a clickable prototype with you first.

## 15 templates, each drawn the same way every time

A template is a recipe with blanks. Code draws it the same way every time, and you change it later
by hand, such as the words, the type size or where it sits, without asking the model again.
`headline` and `card` are separate pieces. A headline stands on its own in the frame. A card's title
and subtitle are boxes on the card itself, so text inside a card is never a headline.

The Entries column gives the glossary numbers each template covers.

| Template        | Entries | The model fills in                                                          | Options it names                                              | Code owns                                            |
| --------------- | ------- | --------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------- |
| `headline`      | 1, 6    | the words                                                                   | size: standard or H1. Enters from below, above, left or right | wrapping, fit, the order and spacing of the words    |
| `card`          | 7, 26   | a card title with an optional subtitle and logo, or logos, or up to 3 chips | surface: glass, felt, solid or gradient. Side: left or right  | card size, the blur, the build order                 |
| `ring`          | 8, 9    | 1 to 7 values, each with a label and an icon                                | none                                                          | the sweep to each value, row spacing                 |
| `lineChart`     | 10      | title, points, the stat, the callout                                        | none                                                          | scales, the line drawing on, dots, leader line       |
| `barChart`      | 11      | bars, and which bar shows its value                                         | none                                                          | scales, bars growing in turn, the value tag          |
| `pie`           | 14      | headline, source line, sectors                                              | legend at the side or the bottom                              | angles, the colour coding, the legend                |
| `askBar`        | 15      | placeholder, the request, brand name, the chat lines                        | none                                                          | typing, the bar opening into a chat, the blur behind |
| `productPieces` | 17      | one word, 2 or 3 screenshots                                                | none                                                          | placement, tilt, shadow, the arrow                   |
| `cardGrid`      | 19, 20  | cards, and which one lifts                                                  | grid or row                                                   | the grid, the lift and glow, dimming the rest        |
| `videoWindow`   | 21      | which clip plays                                                            | none                                                          | the product window around it                         |
| `typeOnReveal`  | 22      | the typed label, name tag, a screenshot                                     | none                                                          | typing speed, the pull back                          |
| `hub`           | 23      | the centre logo, up to 8 icons                                              | none                                                          | the ring's geometry                                  |
| `flowChart`     | 24      | rows of pills, which are solid, the links                                   | none                                                          | layout, connector lines, the bottom-up build         |
| `heroCard`      | 25      | title, subtitle, 3 chips, a screenshot                                      | none                                                          | layout, the card's frame                             |
| `logoWall`      | 27      | logo names                                                                  | none                                                          | the grid, the order they appear                      |

## 6 marks that stress part of any graphic

| Mark          | Entry | Points at                     | Options it names                               | Code owns                                   |
| ------------- | ----- | ----------------------------- | ---------------------------------------------- | ------------------------------------------- |
| `highlighter` | 2     | one word or several           | none                                           | the block, its wipe                         |
| `accent`      | 3     | words                         | none                                           | the accent colour                           |
| `circle`      | 4     | words                         | colour by name. Left to right or right to left | the felt-pen line, its thickness and wobble |
| `button`      | 5     | one word                      | none                                           | the button outline and glow                 |
| `focus`       | 12    | bars, rings, sectors or cards | none                                           | accent on those, neutral on the rest        |
| `arrowNote`   | 13    | one bar, ring, sector or card | none                                           | the curved arrow, where the note sits       |

## 2 moves

| Move         | Entry | The model fills in     | Code owns                                          |
| ------------ | ----- | ---------------------- | -------------------------------------------------- |
| `click`      | 18    | what the cursor clicks | the cursor's path, the ripple, the change after it |
| `blurBehind` | 16    | nothing                | how strong the blur is, when it starts             |

## 4 finishes, off unless you ask

| Finish          | Entry | Code owns                                     |
| --------------- | ----- | --------------------------------------------- |
| `handDrawn`     | 28    | uneven outlines, crayon fills                 |
| `grainShading`  | 29    | dots in place of gradients                    |
| `animatedPaper` | 30    | the paper background and how often it changes |
| `filmGrain`     | 31    | speckle over the whole frame                  |

The felt-pen circle and the arrow note are always drawn by hand, with or without `handDrawn`.

## What code owns in every graphic

- The frame. Clipper already works at 1280 by 720 and 30 frames a second, with a vertical output of
  1080 by 1920. Every template has to lay out for both shapes.
- The brand. Colours and fonts are a named list, such as "accent" and "neutral". The model writes
  the name and never a colour value.
- The timing. The model copies the spoken words the graphic appears on, and code finds the frame
  from the captions. How long it stays comes from how many words it shows.
- The slide still. Each template names the frame that becomes its still for slides.
- Repeatability. The hand-drawn wobble and every finish use fixed patterns, so a spec never draws
  two different pictures.

## Triggers and checks are code, and the model never reads them

A prompt is a sign on the wall, and a check is a turnstile. Everything in this section is a
turnstile: a table or a function in Clipper that runs on every request and has a test of its own,
the way `plays.ts` and `checks.ts` work in your take-home. This page describes that code for you. It
is never sent to the model, and no step depends on the model choosing to follow it.

Every request takes the same five steps:

1. Code reads the project: the caption words with their times, the numbers in your request and the
   transcript, the pictures and clips you added, and the output shape.
2. Code offers the model only the graphics tools whose ingredients are there. A tool that is not
   ready is left off the list the model is sent.
3. The model fills in the form. This is the only step it takes part in.
4. Code checks the spec. A spec that breaks a rule goes back once, with the field and the reason. A
   second failure draws nothing and shows you the reason.
5. Code attaches the motion and draws the graphic.

Marks, moves and finishes are always offered, and their checks are in the rules below. The last
column lists what each template adds to those rules.

| Template        | Offered only when                              | Also refused when                                           |
| --------------- | ---------------------------------------------- | ----------------------------------------------------------- |
| `headline`      | always                                         | nothing more                                                |
| `card`          | always                                         | it has more than 3 chips                                    |
| `ring`          | your request or the transcript has a number    | it has no rings or more than 7, or a value outside 0 to 100 |
| `lineChart`     | your request or the transcript has two numbers | it has fewer than two points                                |
| `barChart`      | your request or the transcript has a number    | `valueTag` names no bar                                     |
| `pie`           | your request or the transcript has two numbers | it has fewer than two sectors                               |
| `askBar`        | always                                         | a chat line comes from anyone but the customer or the agent |
| `productPieces` | the project has 2 pictures                     | it has more than one word, or not 2 or 3 pictures           |
| `cardGrid`      | always                                         | `lifted` names no card                                      |
| `videoWindow`   | the project has a clip                         | nothing more                                                |
| `typeOnReveal`  | the project has a picture                      | nothing more                                                |
| `hub`           | the project has a picture                      | it has more than 8 icons                                    |
| `flowChart`     | always                                         | a link names no pill                                        |
| `heroCard`      | the project has a picture                      | it does not have exactly 3 chips                            |
| `logoWall`      | the project has a picture                      | nothing more                                                |

## 17 rules that must hold every time

A rule belongs here only when code can decide it by matching, counting or measuring. One miss in any
run is a bug, as with `always` in your take-home's simulations. The list is my proposal, so strike
or add.

The rules cover only what the harness generates, and they are there to make its first result
accurate. Once a graphic exists it is yours. You can change the type size inside a card or move its
text out of the card, and no rule stops you.

Before the model is asked:

1. The model is offered only the templates in the table above whose ingredients are there.
2. The model is never sent a time, a position or a colour value, so it has none to repeat.

On the spec, before anything is drawn:

3. An unknown name, a missing field, an extra field or a value off its list is refused.
4. Every number is in your request or the transcript, written the same way.
5. Every picture and clip it names is in the project.
6. `appearsOn` matches the captions in exactly one place.
7. Every mark points at a graphic that exists, and at words or a label that graphic holds.
8. A finish is there only when your request used one of its words from the glossary.
9. Every count stays inside its template's limit, such as 3 chips, 7 rings and 8 icons.
10. The words fit the frame in both shapes, measured by code.
11. A graphic has at most one `focus` mark.
12. A refused spec draws nothing, so no half-made graphic reaches the timeline.

When drawing:

13. The same spec always draws the same frames.
14. The start frame comes from the captions, and the length from the number of words shown.
15. Nothing leaves the frame in either shape, and two graphics on screen together never overlap.
16. Colours and fonts come only from the brand list, and every pair of text and background in that
    list passes a contrast check.
17. Each template's slide still shows every piece fully drawn.

These stay with the model, because they take understanding what you meant. Your take-home holds such
things to 8 runs in 10 and calls them `mostly`:

- picking the template you meant
- adding a mark or a move only when you asked for one
- choosing which words a mark stresses
- choosing the phrase in the transcript the graphic appears on
- writing in plain words for viewers who are not engineers
- splitting two ideas into two graphics
- asking when your words fit no template

Whether a graphic looks good is in neither list. That stays with you.

Rules 4 and 8 are also sentences in the Assistant's prompt. They stay there so the first try passes
more often, and the check is what makes them hold. Rule 8 matches words, so "no film grain" would
pass it until the word list learns "no". Rules 10 and 16 cannot be written until Sierra's fonts and
colours are in.

## One build is measured, the rest are not

Sierra's stat card is the only build I timed. The label arrives about 1.25 seconds after the card
and the number about half a second after the label. I read that at four frames a second, so each
figure could be a quarter of a second out.

Every other motion value is unset. Five entries came from stills and six from a reel that cuts too
fast to read. I would set those values with you in a clickable prototype before any interface code
is written, as your review rule asks. The counts in the tables come from your examples: 3 chips, 8
icons around a hub, 7 rings in a row.

## Five things are unchecked

- Glass and blur. Clipper's preview and export both paint on a canvas, and nothing there blurs a
  picture today. The glass card, the ask bar and `blurBehind` all depend on it, so it needs a test
  on a real export before glass is promised.
- Names. The `gfx_` prefix and the names `gfx_create_text`, `gfx_create_card`, `gfx_create_shape`
  and `gfx_create_chart` are yours. You also named `gfx_anim_text`, which I folded into the text
  tool as its `enter` box. The other names and every field name are mine. The reviewed first piece
  of the graphics ticket, CLIP-35, has its own names, and that code is not on GitHub where I can
  read it.
- The prompt. The Assistant graphics prompt was written as one form with a `template` field. It has
  to be rewritten as one description per tool, and it has never been tried on a model.
- Pictures. Seven templates need logos or screenshots that someone adds to the project: `card`,
  `productPieces`, `typeOnReveal`, `hub`, `heroCard`, `logoWall`, and `videoWindow` for its clip.
  The model can name a picture and cannot make one.
- The cursor. `click` may reuse the cursor Clipper already draws for screen recordings. That cursor
  follows recorded movement, and I have not checked whether it can follow a made-up path.

## What I need from you

1. Say whether written-down examples are what you meant by drawing from visual examples. The other
   way is to let the Assistant look at frames from the video, which changes Clipper's rule that the
   model is sent text only.
2. Strike or add to the 17 rules that must hold every time.
3. Send Sierra's brand colours and fonts, or a link to them. Without them I would sample the colours
   from the demo frames and use a font Clipper already ships.
4. Say whether to resume CLIP-35, which you deferred on 2026-11-30, and which thread holds its
   reviewed first piece.
