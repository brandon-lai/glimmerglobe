# Credits

Everything the page loads is bundled and served from this site. It makes no third-party requests.

## Assets

| What | Where it's used | Author | Licence |
| --- | --- | --- | --- |
| [Christmas Photo Studio 01](https://polyhaven.com/a/christmas_photo_studio_01) HDRI | `src/assets/room.webp`: the room reflected in the glass and blurred behind the globe. Tone-encoded and downsized by `tools/env.mjs`. Its spherical harmonics and key light are in `src/engine/envdata.ts`. | Sergej Majboroda, Poly Haven | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| [Mona Sans](https://github.com/github/mona-sans) variable font, Latin subset | `public/fonts/mona-sans.woff2` | GitHub | SIL Open Font License 1.1, in `public/fonts/OFL.txt` |

Every model in the globe (the cottage, the tree, the lighthouse, the grove, the base) is built in code in `src/engine/scenes.ts` and `src/engine/globe.ts`. There are no model files.

## Code

### Hash without Sine (David Hoskins)

The `hash12` and `hash13` functions in `src/engine/shaders.ts` are adapted from [Hash without Sine](https://www.shadertoy.com/view/4djSRW).

```text
Copyright (c)2014 David Hoskins.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### ACES filmic tone curve (Krzysztof Narkowicz)

The tone curve in `FINAL_FS` is Narkowicz's fit from [ACES Filmic Tone Mapping Curve](https://knarkowicz.wordpress.com/2016/01/06/aces-filmic-tone-mapping-curve/), released under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).

### Methods consulted

- [gokayfem/glsl-studies](https://github.com/gokayfem/glsl-studies) (MIT, Copyright (c) 2026 Gökay Aydoğan) was read for its glass, snow and light studies. The shaders here were written for this page and copy no code from it. If that ever changes, its notice and the relevant entries of its `THIRD_PARTY_NOTICES.md` go here.
- [Sandlight](https://sandlight.vercel.app) (Brandon Lai) gave the grain look: thin additive points with a hot core, a warm palette and closed-form motion.
