# Glimmerglobe

A glass snow globe that pours itself full of glowing sand. The light swirls through the water and settles, from the ground up, into a snowy cottage with lit windows and a decorated tree. Drag to turn it. Shake it and it all whirls up and settles again.

## The brief

This is Brandon's brief, word for word:

> /build a simple webpage that loads a hyper realistic snowglobe in a whimsical way, and have it fill with our glowing particle sand or orbs or whatever you think looks best, and this would be like christmas scenes, like a nice snowy house with christmas tree, etc

"Our glowing particle sand" is [Sandlight](https://sandlight.vercel.app).

## Running it

```sh
npm install
npm run dev      # http://localhost:5210
npm run build    # type-checks, then builds to dist/
npm test
```

Node 22. The page is static: Vite, TypeScript and WebGL2, with no server.

## Decisions

### Raw WebGL2, not three.js

Almost nothing three.js offers would survive contact with this page. The glass is not a mesh with a transmission material: it's ray-traced analytically in one full-screen pass (outer surface, inner surface, water, out again), because a thick sphere of glass and water needs exact refraction to look real. The miniature inside is drawn through that same lens, so its vertex shader bends every vertex through a precomputed refraction table instead of a normal camera projection. The grains move along closed-form paths in the vertex shader. With every material custom, three.js would add about 150 KB of renderer for a scene graph and a camera. Raw WebGL2 keeps the whole page small enough that the globe starts moving on a phone over 4G before most libraries would have finished downloading.

More decisions are recorded in [DESIGN.md](DESIGN.md). Assets and code from other people are listed in [CREDITS.md](CREDITS.md).
