# Glimmerglobe

A glass snow globe that pours itself full of glowing sand. The light swirls through the water and settles from the ground up into one of three scenes: a snowy cottage with a decorated fir, a village church among lit houses, or a candlelit fir in a wood where a deer stands watching. Drag it to turn it, and shake it to whirl it all up again.

**Live:** https://glimmerglobe.vercel.app

## The brief

This is Brandon's brief, word for word:

> /build a simple webpage that loads a hyper realistic snowglobe in a whimsical way, and have it fill with our glowing particle sand or orbs or whatever you think looks best, and this would be like christmas scenes, like a nice snowy house with christmas tree, etc

"Our glowing particle sand" is [Sandlight](https://sandlight.vercel.app).

## What you see

1. **It arrives.** A mote of light drifts down from the top of the window, swaying like a leaf, and lands where the brass collar will be. A ring of light runs round the seal, and the glass is spun up from the collar as a glowing thread in a rising helix of three turns. There is no spinner and no progress bar; the mote is moving in the page's first frame, before any script bundle arrives.
2. **It fills.** Grains of light pour in from the top, swirl through the water and land on the miniature from the ground up. Each surface takes its colour as the light reaches it, so you watch the scene being built by the light. Then the windows, lamps and bulbs come on.
3. **It rests.** Snow keeps falling slowly through the water. The scene's lights light the snow, the glass, the base and the table.
4. **You play with it.** Drag to turn it; the water lags behind the glass, so the scene swings and settles. Shake it, and everything whirls up and settles again.
5. **You change scene.** The light lifts off the old scene, and while it whirls the globe comes round to the new scene's best side, where it settles. A plain shake keeps whatever angle you left it at.

| Control | What it does |
| --- | --- |
| Drag (mouse or touch) | Turns the globe. Letting go keeps the spin for a moment. |
| Tap or click the left or right third | Turns it one step, for anyone who can't drag. |
| A quick flick, the Shake button, or S | Shakes it. |
| Cottage, Village, Grove, or 1, 2, 3 | Changes scene through the same whirl. |
| Left and right arrows, with the globe focused | Spin it. |
| Space or Enter, with the globe focused | Shakes it. |

## Running it

```sh
npm install
npm run dev      # http://localhost:5210
npm run build    # type-checks, then builds to dist/
npm run preview  # serves dist/ on http://localhost:5211
npm test
```

Node 22. The page is static: Vite, TypeScript and WebGL2, with no server. Pushing `main` deploys it to Vercel.

## Decisions

### Raw WebGL2, not three.js

Almost nothing three.js offers would survive contact with this page. The glass is not a mesh with a transmission material: it's ray-traced analytically in one full-screen pass (outer surface, inner surface, water, out again), because a thick sphere of glass and water needs exact refraction to look real. The miniature inside is drawn through that same lens, so its vertex shader bends every vertex through a precomputed refraction table instead of a normal camera projection. The grains move along closed-form paths in the vertex shader. With every material custom, three.js would add about 150 KB of renderer for a scene graph and a camera. Raw WebGL2 keeps the whole page small enough that the globe starts moving on a phone over 4G before most libraries would have finished downloading.

### The grains light a modelled miniature

The brief left open what the finished scene is made of, so I rendered both as stills. Left as 48,000 glowing grains, the cottage was pretty from a distance but dissolved into a see-through haze of dots: nothing occluded anything, the walls had no solidity, the roof snow had no thickness, the red siding didn't read, and the window frames and chimney were lost. Only the tree survived, as a dotted outline.

So the grains land on a finely modelled miniature and light it as they settle, and the windows, lamps, bulbs and candles keep glowing afterwards. Every model is built in code (`src/engine/scenes.ts`), with snow lying on the roofs in domed, tapered pillows, framed and mullioned windows, chimneys, clapboard, and firs built from drooping tiers of branches.

### What makes the glass read as real

I collected photos of real snow globes to compare against (they are not in the repo) and noted what made them real. The page has each of these:
- **Thick glass** with an inner and an outer surface, reflecting a real room (a CC0 Christmas studio HDRI) with a bright Fresnel edge all the way round.
- **Water that bends and magnifies** the scene, so the miniature shifts and swells as you turn the globe. The water is a ball lens, so the room behind comes through it upside down and sharp while the same room around the globe is out of focus. Near the rim the light leaves the back of the glass at a grazing angle and much of it reflects back in, so a squeezed mirror copy of the contents hugs the edge, and snowflakes there are flattened along the radius.
- **A turned walnut base** with a brass collar, a seal where the glass meets it, a tight crease where its foot meets the table, and a soft shadow around it.
- **A real table to focus on.** It's a flat-sawn walnut board with its grain running away from the camera: rings that arch, stripes of different strength, and pores. The grain is sharp at the foot of the base and softens as it goes away in front and behind, so the plane of focus shows. Detail finer than a pixel fades to its average, so the grain never shimmers.
- **Light from inside** spilling on to the base and the table, plus caustics: the globe focuses the room's key light into a bright patch on the table.
- **A camera with depth of field**, so the room behind and the front of the table fall softly out of focus. The room is blurred by about 3°, roughly what an f/2.8 macro lens does at this distance, so the stockings, books and tree lights that the water shows upside down also show behind the globe as soft red and amber shapes.
- **Tight bloom.** Only the brightest points bloom, and only a little, because a haze over everything hides the glass.
- **Snow that lies like snow.** The snow heaped against the glass is drawn as loose flakes, warmer where the windows light it and darker down towards the collar, and the ground inside rises into a soft, rounded drift with no straight edges.
- **One unbroken rim.** The top edge of the glass is a continuous highlight that fades out, not a line of dashes.

### Whimsy from behaviour

The arrival, the pour, the swaying water and the whirl carry the whimsy. There is no decoration on the page: no clip art, no borders and no novelty face.

### Three scenes, clearly different

- **Cottage** (the default): a low, wide red cottage with warm lit windows and a chimney, beside a fir hung with warm lights and glass baubles.
- **Village**: a tall white church with a snowy steeple among small blue, ochre and red houses, lit by many small windows and the one saturated light in the set, the church's stained glass. In front of it, a frozen pond of dark ice, frosted at the shore and scored with skate marks, holds a mirror image of the windows, the red door, the lanterns along its bank and the two skaters on it. The spire carries snow on its ridges and catches the light along its edges, so it reads against the dark room from every side.
- **Grove**: a single tall fir lit with candles in a dark snowy wood, with a deer standing in the snow.

### Design

The page around the globe is a dark walnut-and-brass room that stays out of the way: one typeface (Mona Sans), pill controls in a dock at the bottom, and the fill as the page's one authored moment. Tokens, type, motion and the reasons are in [DESIGN.md](DESIGN.md).

### Performance

Two tiers, picked from the device:
- **Phones** (a coarse pointer and a small screen): 18,000 grains, 700 snowflakes, a pixel ratio of at most 1.75 and a 512 px shadow map.
- **Everything else**: 48,000 grains, 1,300 snowflakes, a pixel ratio of at most 2 and a 1024 px shadow map.

If frames keep running over about 20 ms, a governor lowers the pixel ratio a quarter step at a time. The room, table and base are soft and partly out of focus, so at a pixel ratio of 1.5 or more they are drawn without multisampling; that saves several milliseconds a frame for no visible loss. The miniature is multisampled, but only inside the glass's own box on screen, worked out from the sphere's outline each time the canvas changes size; at 1440×900 and a pixel ratio of 2 that one change takes about 5 ms off the busiest frames. The pond's mirror draws the scene a second time, held by a stencil to the ice and by a scissor to the ice's box on screen, which keeps it to about 0.2 ms. Scenes are built in a worker, so the main thread never stalls on geometry. The frame loop stops while the tab is hidden.

**Measured** on this M3 Pro, in Chrome on the real GPU, against the live site and the same build served locally. Each run lasted 20 s and covered the arrival, the fill and a shake.
- **Desktop**, at 1440×900 with a pixel ratio of 2: median frame 16.7 ms and 95th percentile 16.7 to 16.8 ms in every run that had the GPU to itself, on every scene, for a steady 60 fps.
- **Phone tier**, at 390×844 with a pixel ratio of 3, capped to 1.75: the same.

The worst frame is where the rest of the machine shows. Some runs dropped a single frame (33 ms) at about 20 s, on this build and the one before, with or without a shake. A Chrome trace found the cause, and it isn't the page. In a freshly launched Chrome, the profile button's promo sets a 20-second timer (`avatar_toolbar_button_state_manager.cc`, `PromoShown`). When it fires, the browser's own toolbar is rasterised on the GPU thread the page shares, and the page's work in that frame stays under 2 ms. So the later runs let Chrome settle for 25 s on a blank tab before opening the page. Of 19 such runs of the current build on the live site, across both tiers and all three scenes, 16 had a worst frame of 16.8 ms. Each of the other three dropped one frame: 33 ms at the start of a desktop village run, and 50 ms and 33 ms in two phone grove runs. A trace of the last shows a vsync missed with no work in it on any thread, page or browser, while other apps were keeping the machine busy. Four more desktop runs overlapped another Chrome drawing on the same GPU and lost 50 to 165 frames each, and in the worst of them the governor lowered the pixel ratio, which is its job; two of the 19 also overlapped one and lost none. Before the 20 s begin, setting up costs one or two 33 ms frames while the shaders compile and the room's lighting map uploads; that is before the first WebGL frame.

On a simulated slow 4G phone, the mote of light starts moving within about a tenth of a second of the page's 6 KB of HTML arriving, before the script bundle does: at 0.95 and 1.0 s in two runs, with the first WebGL frame at 3.1 s. In a third run the network was slower and the HTML alone took 1.5 s; the mote moved at 1.5 s and the first WebGL frame came at 5.8 s. On fast 4G those times are 0.39 s and 1.3 s. The whole visit is 129 KB in 6 requests, all from this site.

### Accessibility

- **Keyboard:** Tab reaches the globe, the scene picker and Shake, each with a visible focus ring. S shakes from anywhere, and 1, 2 and 3 pick a scene.
- **Without dragging:** a tap or click on either side of the globe turns it a step, and the Shake button shakes it.
- **Text alternative:** the globe is a labelled group described by one sentence for the scene, and a polite live region announces each scene change.
- **Reduced motion:** no arrival, fill, whirl or spin. The resting scene is drawn once with the snow still. Shake cross-fades to a new still arrangement of the snow, and a scene change cross-fades too. The hint stops offering a flick.
- **No WebGL2:** a still picture of the resting cottage, with a portrait version for tall screens so a phone shows the whole globe. Only visitors without WebGL2 download it.
- **Contrast:** every text pair passes. The lowest is the hint over the canvas, at 6.78:1, measured on the actual frames under it across the whole show. See DESIGN.md for the method.

### Out of scope

As the brief asked, there are no accounts, no server, no sound, no editor, no sharing and no custom messages.

## Credits

Assets and code from other people, with their licences, are listed in [CREDITS.md](CREDITS.md). The page makes no third-party requests.
