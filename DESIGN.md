---
version: alpha
name: Glimmerglobe
description: A glass snow globe on a walnut table at night, lit from inside by the sand that builds its scene. One umber ramp tinted toward the walnut, one brass accent taken from the collar, Mona Sans in two widths, and one quiet dock.
colors:
  primary: "#e8bd6d"
  primary-hover: "#f1d496"
  on-primary: "#0e0906"
  background: "#0e0906"
  foreground: "#ede7de"
  muted: "#bfb6aa"
  surface: "#18120d"
  surface-raised: "#2d251d"
  selected: "#f1d496"
  focus: "#f1d496"
  selection: "#d7a44d"
  scrollbar: "#5d5449"
typography:
  wordmark:
    fontFamily: Mona Sans
    fontSize: 19px
    fontWeight: 640
    lineHeight: 1
    letterSpacing: -0.005em
    fontVariation: "'wdth' 125"
  hint:
    fontFamily: Mona Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  control:
    fontFamily: Mona Sans
    fontSize: 14px
    fontWeight: 540
    lineHeight: 44px
  control-strong:
    fontFamily: Mona Sans
    fontSize: 14px
    fontWeight: 620
    lineHeight: 44px
  lost-title:
    fontFamily: Mona Sans
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.2
  lost-body:
    fontFamily: Mona Sans
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.5
rounded:
  pill: 999px
spacing:
  edge: 28px
  edge-top: 24px
  header-gap: 8px
  dock-bottom: 24px
  dock-gap: 16px
  control-gap: 12px
  option-inline: 16px
  button-inline: 24px
  option-inset: 4px
  hit: 44px
motion:
  press:
    duration: 150ms
    timingFunction: ease-out
  state:
    duration: 150ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  fade:
    duration: 400ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
  reveal:
    duration: 600ms
    timingFunction: cubic-bezier(0.23, 1, 0.32, 1)
components:
  wordmark:
    textColor: "{colors.foreground}"
    backgroundColor: "{colors.background}"
    typography: "{typography.wordmark}"
  hint:
    textColor: "{colors.muted}"
    backgroundColor: "{colors.background}"
    typography: "{typography.hint}"
  scene-picker:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    rounded: "{rounded.pill}"
    padding: 4px
  scene-option:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.muted}"
    typography: "{typography.control}"
    rounded: "{rounded.pill}"
    height: 44px
  scene-option-hover:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.foreground}"
  scene-option-selected:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.selected}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.control-strong}"
    rounded: "{rounded.pill}"
    height: 44px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
  focus-ring:
    backgroundColor: "{colors.focus}"
    width: 2px
  text-selection:
    backgroundColor: "{colors.selection}"
    textColor: "{colors.on-primary}"
  scrollbar-thumb:
    backgroundColor: "{colors.scrollbar}"
    textColor: "{colors.foreground}"
  lost-title:
    textColor: "{colors.foreground}"
    backgroundColor: "{colors.background}"
    typography: "{typography.lost-title}"
  lost-body:
    textColor: "{colors.muted}"
    backgroundColor: "{colors.background}"
    typography: "{typography.lost-body}"
---

# Glimmerglobe design

## Overview

**What it is.** A hyper-realistic glass snow globe sits on a walnut table in a dark room. A single mote of light drifts down and lands on its base, the glass is spun up out of the brass collar, and glowing sand pours in, swirls through the water and settles from the ground up into a Christmas scene that keeps its light. Drag turns it, a flick or the Shake button whirls everything up again, and the scene picker changes what the light builds next.

**Mode: Experience.** The globe is the product. The interface is a wordmark, one line of instructions and one dock with three scene names and a Shake button.

**Scene sentence.** Someone opens the link on a laptop or a phone in the evening in December, with the room lights low, and leaves it running on a screen while the snow falls. That is why the page is dark: it is a lamp-lit room at night, not a dark theme picked by category.

**World: a snow globe photographed on a table at night.** I weighed these things from the audience's world:
- a glass snow globe on a mantelpiece, lit by the room;
- the brass and walnut of a music-box base;
- a glassblower spinning a bubble out of a gather of molten glass;
- a lit model village under a Christmas tree;
- candles on a real fir, as in an old German Christmas;
- sand in an hourglass;
- a photograph taken with a shallow depth of field.

They span glass, metal, wood, light and granular matter. The photographed object wins because the brief's bar is "hyper realistic": the page must read as a picture of a real thing, so every atom follows the photograph. The background is the room the glass reflects, the accent is the brass of the collar, the neutrals are the walnut in shadow, the type is small and quiet like a caption on a print, and the controls sit low on the table like a museum label.

**Signature: the light that builds the scene.** The sand pours into the water, swirls as if through liquid, and lands on the miniature from the ground up. Each surface takes its colour as the light reaches it, and the windows, lamps, candles and bulbs keep glowing after the sand settles. The light inside lights the snow, the glass and the base, and spills on to the table. This is the hour-later memory, and it comes straight from the brief: fill it with our glowing sand, and make it a Christmas scene.

**Whimsy is behaviour.** The arrival is a falling mote and a glass thread spun round three times, the sand behaves like something poured into water, and the globe swings and slowly settles when you let go. There is no Santa, no candy cane, no script face and no decoration on the page.

**Mirror test.** A neighbouring "3D snow globe" brief tends to land on a transparent sphere with a white rim floating over a gradient, a snowfall sprite layer, a Christmas-red palette and a script face. Glimmerglobe changes the two biggest decisions. The globe is a photographed object in a real room, with thick glass, refraction, a turned walnut base and contact shadow. The particles are the scene's light source, not a layer on top. The page colour comes from walnut and brass, not from Christmas red and green, and the face is a grotesque.

## Colors

**Posture: restrained.** One tinted neutral ramp ("umber", hue 62 to 80, tinted toward the walnut base) and one accent ramp ("brass", hue 78 to 86, the collar's colour). Both are OKLCH in `src/style.css`; hex values below are culori conversions. There are no status ramps, because nothing renders a status.

| Primitive | OKLCH | Hex | Role |
| --- | --- | --- | --- |
| umber-950 | 0.145 0.012 62 | #0e0906 | background, the room; text on brass |
| umber-900 | 0.19 0.014 62 | #18120d | scene picker surface |
| umber-800 | 0.27 0.018 66 | #2d251d | selected scene fill |
| umber-600 | 0.45 0.02 70 | #5d5449 | scrollbar thumb on the 404 page |
| umber-300 | 0.78 0.02 76 | #bfb6aa | muted text: the hint, idle scene names |
| umber-100 | 0.93 0.014 80 | #ede7de | foreground, never pure white |
| brass-300 | 0.88 0.085 86 | #f1d496 | primary hover, selected scene name, focus ring |
| brass-400 | 0.82 0.11 82 | #e8bd6d | primary: the Shake button, caret, accent colour |
| brass-500 | 0.75 0.12 78 | #d7a44d | text selection |

**Contrast.** Measured on the rendered page at 1440 and 390 px wide (and 768 px on the canvas), with zero failures:
- On solid fills (`contrast.mjs`): the lowest pair is idle scene names, umber-300 on umber-900, at **9.27:1**. Shake is 11.25:1 and the selected scene 12.90:1. The 404 page's lowest is 9.88:1.
- On the canvas, which `contrast.mjs` cannot read: I rendered the show with the header text hidden at ten moments from 0.6 s to 30 s, and compared the text colour with the brightest pixel under each text box. The lowest is the hint, umber-300, at **6.78:1**, 3 s into the show at 1440 px. The wordmark never drops below 12.25:1.
- Without WebGL, the wordmark over the still is at least 12.41:1.

**Scene colours** are materials in `src/engine/scenes.ts`, not page tokens, because only the shaders read them: red and blue clapboard, white church siding, slate, two fir greens, snow with a blue shadow, brass, walnut, candle wax, and one warm grain colour (1.0, 0.6, 0.28) that every scene shares. Bulbs and windows are warm white; the church's stained glass is the only saturated light.

## Typography

**One family, two widths: Mona Sans** (OFL 1.1, self-hosted Latin subset, no third-party request).
- The wordmark uses the expanded width (`wdth` 125) at weight 640. It is the only display moment.
- The hint and controls use the normal width: the hint at 13px/1.4 in muted umber, scene names at 14px weight 540, Shake at 14px weight 620.
- The 404 title is 28px weight 600 with balanced wrapping; its line below is 15px/1.5 at most 36ch.
- Sizes are set in rem, so they follow the visitor's own text size; the pixel values here are at the default 16px root. Controls take a minimum height of 44px rather than a fixed one, so larger text grows them.

One family, because the globe carries the personality and a second face would compete with it. The wide cut gives the name the proportions of a label on a museum plinth.

## Layout

A full-bleed stage fills the window and never scrolls.
- **Header:** the wordmark top left and the hint top right, inset 28px from the sides and 24px from the top (safe-area aware). Under 520px wide they stack and centre.
- **Dock:** centred at the bottom, 24px above the edge, on a scrim that fades up from the room colour so the controls never sit on a bright reflection.
- **Framing:** the camera measures the real header and dock and fits the globe, the base and its foot into the space between them, so the base never sits under the controls at any size. The same framing code runs in the inlined boot script, so the falling mote lands exactly where the collar is drawn.
- **Phone:** the globe fills the width with the base above the dock; the hint changes to "Drag, or tap a side, to turn it. Flick to shake."

## Elevation & Depth

Only the scene picker and the Shake button float, each with a 1px light ring at 10% over `border: 1px solid transparent` and one soft drop shadow tinted with umber. Everything else gets its depth from the render: refraction, the room reflected in the glass and seen upside down through the water, contact shadow under the base, light from inside spilling on to the table, and a camera with depth of field.

## Shapes

Every control is a pill. The selected scene sits inside the picker on a pill inset 4px on every side, so the radii stay concentric, and carries a 1px brass ring, so the selection never rests on colour alone. The globe's own shapes are physical: a sphere of thick glass, a turned base with a brass collar, and miniatures with snow lying in domed, tapered pillows.

## Motion & Micro-interaction

**The fill is the one authored moment.** UI motion stays out of its way:
- **Press:** Shake scales to 0.96 over 150ms `ease-out`, only under `prefers-reduced-motion: no-preference`, and never when disabled.
- **State:** colour and fill changes on the picker and button take 150ms on the ease-out curve token.
- **Canvas reveal:** the WebGL canvas fades in over 600ms once its first frame is drawn, over the 2D mote that has been falling since the HTML arrived. This is deliberately slower than UI motion, because it is the room's light coming up.
- **Reduced-motion scene change:** a 400ms opacity cross-fade from a copy of the old frame.

**The show.** In seconds after the hand-off from the falling mote:
1. 0 to 1.7 s: a mote of light drifts down from the top of the window, swaying like a leaf, and lands on the brass collar. It moves within the first frame, before any script bundle arrives.
2. 0.2 to 2.2 s: a ring of light runs round the seal, and the glass is spun up from the collar as a glowing thread in a rising helix of three turns, then clears.
3. 2.0 to 4.4 s: the light pours in from the top of the glass.
4. 3.6 to 12.6 s: the sand swirls through the water and lands on the miniature from the ground up; each surface takes its colour as the light reaches it, then the windows and bulbs come on.
5. From about 9 s: snow fades in and keeps falling slowly through the water.

**Shake and scene change.** A flick, the Shake button, S, Space or Enter lifts everything into a whirl that settles again over about 8 s. Changing scene goes through the same whirl: the light lifts off the old scene and settles as the new one, and while the light is up the globe turns the short way round to the new scene's best side, so a scene never arrives facing away. A plain shake keeps the angle. Shakes are limited to one every 0.35 s. A scene chosen before the pour begins pours straight into that scene, and one chosen in the first instant of the pour waits for the light to land and then whirls.

**Turning.** Dragging turns the globe live under the pointer, and the water lags behind the glass on a damped spring, so the scene swings a little and settles. Letting go keeps the spin, which decays over about a second. A flick in any direction shakes it. It is judged on the whole gesture: every pointer sample from the press on is kept, and at release the speed over the last 100ms (or the whole gesture, if it was shorter) has to reach 0.25px/ms for a finger or about 1px/ms for a mouse, over at least 30 or 40px. A thumb flick is often only two to five move events, so the release decides it, and a finger that stopped before it lifted is not a flick. Before release, a fast stroke that reverses the one before (shaking it back and forth) or a stroke four times the release speed shakes it at once. A slow drag, at about 0.1px/ms, never shakes. The left and right arrow keys spin it, and so does a tap or click on the left or right third of the globe, one step each, for anyone who can't drag.

**Reduced motion.** There is no arrival, no fill, no whirl and no spin. The resting scene is drawn once, with the snow still. Shake cross-fades to a new still arrangement of the snow, a scene change is the same 400ms cross-fade, and the arrow keys and side taps turn the globe by fixed steps. A drag still turns it, since the visitor is moving it. With no flick to offer, the hint reads "Drag, or click a side, to turn it. Press S to shake." (touch: "Drag, or tap a side, to turn it.").

**Not running when unseen.** The frame loop stops while the tab is hidden and draws nothing.

## Voice & Content Strategy

Plain and concrete, in sentence case. The copy names what is in the globe, never the technique:
- **Hint:** "Drag, or click a side, to turn it. Flick, or press S, to shake." (touch: "Drag, or tap a side, to turn it. Flick to shake.")
- **Controls:** "Cottage", "Village", "Grove", "Shake".
- **Text alternative:** each scene has one sentence, read as the stage's description and announced when the scene changes, for example "A snowy cottage with lit windows and a fir tree hung with lights, while snow falls slowly around it."
- **404:** "This page settled somewhere else." and "There is only one globe, and it lives on the front page."

There are no marketing lines, no invented numbers and no exclamation marks.

## Components

The page is static HTML with no framework, so behaviour comes from native elements:
- **Scene picker:** a `fieldset` of three native radio inputs, so arrow keys, focus and the selected state come from the browser. The inputs cover their labels and are transparent; the focus ring draws on the visible pill.
- **Shake:** a native `button` with `aria-keyshortcuts="S"`, disabled while the globe is arriving. Disabled, it changes fill, ink and shadow together: muted umber on the raised umber fill with only the light ring, and no press.
- **Stage:** the canvas's container is one Tab stop with `role="group"`, `aria-roledescription="snow globe"` and the scene's description; arrows turn it, Space and Enter shake it. Its focus ring draws on a layer above the canvases, which would otherwise cover it. The stage and the dock share one `main` landmark under the header.
- **Announcements:** "Shaken." is announced only when a shake was accepted.
- **Live region:** a polite region announces the scene name and its description when it changes.

Every control has rest, hover (only on hover-capable devices), instant focus-visible, active, disabled and selected states, with a 44px target.

## Do's and Don'ts

- Do let the render carry the realism: thick glass, refraction, a real room in the reflections, contact shadow and depth of field.
- Do keep bloom tight; a haze over everything hides the glass.
- Do keep every glow physically sourced: the sand, windows, lamps, bulbs and candles are lights that light their surroundings.
- Don't add decoration to the page: no clip art, no borders, no novelty face, no gradient text.
- Don't put a spinner or a progress bar in front of the globe; the arrival is the loading.
- Don't use pure black or pure white anywhere on the page.

## Checks and known findings

- **sloplint** (`--scope page`, run on the built HTML so the inlined stylesheet is read): no failures except gate 20, "no Hallmark stamp", which is Hallmark's own bookkeeping and a known false positive outside its flow. Warning 58 (the hint runs 25 words) is dismissed: it counts the mouse and touch wordings together, and only one shows, as two short instructions of at most 14 words, not a hero line.
- **`#fade`** carries a waiver comment in the stylesheet. It is a script-only canvas that holds a copy of the last frame during a reduced-motion scene change; empty, it is transparent, so it hides nothing without script.
- **Motion scan** (transitions-agent 0.11.2): 100, "smooth". Its one note, that Shake could use an "error state shake" recipe, is dismissed; Shake is not an error state.
- **The design.md linter** warns that `motion` is not a schema key. That is accepted: the timing tokens are worth recording next to the rest.
