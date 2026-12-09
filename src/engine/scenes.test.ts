import { describe, expect, it } from "vitest"
import { RI } from "./globe"
import { STRIDE } from "./mesh"
import { type SceneId, buildScene } from "./scenes"

const IDS: SceneId[] = ["cottage", "village", "grove"]

describe.each(IDS)("the %s", (id) => {
  const scene = buildScene(id, 6000)

  it("sits inside the water, clear of the glass", () => {
    const v = scene.mesh.v
    let far = 0
    for (let i = 0; i < scene.mesh.count; i++) {
      const o = i * STRIDE
      const d = Math.hypot(v[o], v[o + 1], v[o + 2])
      expect(Number.isFinite(d)).toBe(true)
      far = Math.max(far, d)
    }
    expect(far).toBeLessThan(RI)
  })

  it("is built by the light from the ground up", () => {
    // targets are x y z key kind; the key orders the build
    const t = scene.targets
    const rows: [number, number][] = []
    for (let i = 0; i < t.length; i += 5) if (t[i + 4] !== 3) rows.push([t[i + 1], t[i + 3]])
    rows.sort((a, b) => a[0] - b[0])
    const fifth = Math.floor(rows.length / 5)
    const mean = (r: [number, number][]) => r.reduce((s, x) => s + x[1], 0) / r.length
    expect(mean(rows.slice(0, fifth))).toBeLessThan(mean(rows.slice(-fifth)) - 0.2)
  })

  it("keeps some light once the grains have landed", () => {
    let lit = 0
    for (let i = 4; i < scene.targets.length; i += 5) if (scene.targets[i] === 1) lit++
    expect(lit).toBeGreaterThan(0)
    expect(scene.lights.some((l) => l.power > 0)).toBe(true)
  })
})
