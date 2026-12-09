import { describe, expect, it } from "vitest"
import { type HR, Grains } from "./grains"
import { buildScene } from "./scenes"

const N = 3000
const cottage = buildScene("cottage", N).targets
const grove = buildScene("grove", N).targets
const HR_COTTAGE: HR = [-0.5, 0.6]

function poured() {
  const g = new Grains(N)
  g.pour(cottage, 2, 2.4, 3.6, 9)
  return g
}

function where(g: Grains, t: number) {
  const out = new Float32Array(g.n * 3)
  const p = new Float32Array(3)
  for (let i = 0; i < g.n; i++) {
    g.path(i, t, 0, p)
    out.set(p, i * 3)
  }
  return out
}

function biggestJump(a: Float32Array, b: Float32Array) {
  let worst = 0
  for (let i = 0; i < a.length; i += 3) worst = Math.max(worst, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]))
  return worst
}

describe("grains", () => {
  it("come to rest exactly on the miniature after the first pour", () => {
    const g = poured()
    const p = new Float32Array(3)
    for (let i = 0; i < g.n; i++) {
      const o = i * 4
      if (g.C[o + 1] > 2.5) continue // drifting light never lands
      g.path(i, 20, 0, p)
      expect(Math.hypot(p[0] - g.B[o], p[1] - g.B[o + 1], p[2] - g.B[o + 2])).toBeLessThan(1e-5)
    }
  })

  it.each([3, 6, 9, 30])("do not jump when the globe is shaken at %s s", (E) => {
    const g = poured()
    const before = where(g, E)
    g.event(E, 0, cottage, HR_COTTAGE, E + 2.5, 5.5)
    expect(biggestJump(before, where(g, E))).toBeLessThan(1e-4)
  })

  it("do not jump when the scene changes in the middle of a shake", () => {
    const g = poured()
    g.event(20, 0, cottage, HR_COTTAGE, 22.5, 5.5)
    const before = where(g, 21.2)
    g.event(21.2, 0, grove, HR_COTTAGE, 23.9, 6.5)
    expect(biggestJump(before, where(g, 21.2))).toBeLessThan(1e-4)
  })
})
