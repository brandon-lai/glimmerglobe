import { buildCaustic } from "./caustic"
import { GROUND_Y, baseMesh } from "./globe"
import { buildLens } from "./lens"
import type { V3 } from "./math"
import { STRIDE } from "./mesh"
import { type Pond, type SceneId, type SceneLight, buildScene } from "./scenes"

export type BuildRequest =
  | { kind: "scene"; scene: SceneId; grains: number }
  | { kind: "lens"; D: number }
  | { kind: "caustic"; keyDir: V3 }
  | { kind: "base" }

export interface BuiltMesh {
  v: Float32Array
  idx: Uint32Array
}
export interface BuiltScene extends BuiltMesh {
  id: SceneId
  lights: SceneLight[]
  targets: Float32Array
  hr: [number, number]
  pond?: Pond
}

// Everything heavy happens here so the arrival never stutters.
self.onmessage = (e: MessageEvent<{ id: number; req: BuildRequest }>) => {
  const { id, req } = e.data
  const t0 = performance.now()
  const reply = (result: unknown, transfer: Transferable[]) =>
    self.postMessage({ id, result, ms: performance.now() - t0 }, { transfer })
  if (req.kind === "scene") {
    const s = buildScene(req.scene, req.grains)
    const v = new Float32Array(s.mesh.v)
    const idx = new Uint32Array(s.mesh.idx)
    let hi = -Infinity
    for (let i = 1; i < v.length; i += STRIDE) hi = Math.max(hi, v[i])
    const out: BuiltScene = { id: s.id, v, idx, lights: s.lights, targets: s.targets, hr: [GROUND_Y - 0.06, hi], pond: s.pond }
    reply(out, [v.buffer, idx.buffer, s.targets.buffer])
  } else if (req.kind === "lens") {
    const lut = buildLens(req.D)
    reply(lut, [lut.buffer])
  } else if (req.kind === "caustic") {
    const c = buildCaustic(req.keyDir)
    reply(c, [c.buffer])
  } else {
    const m = baseMesh()
    const v = new Float32Array(m.v)
    const idx = new Uint32Array(m.idx)
    reply({ v, idx } satisfies BuiltMesh, [v.buffer, idx.buffer])
  }
}
