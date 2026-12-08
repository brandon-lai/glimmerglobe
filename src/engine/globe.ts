import { Mesh, lathe } from "./mesh"

export const R = 1
export const RI = 0.955
export const N_GLASS = 1.5
export const N_WATER = 1.333
export const WATER_Y = 0.84
export const COLLAR_Y = -0.795
export const TABLE_Y = -1.4
export const GROUND_Y = -0.5

export const MAT_WALNUT = 20
export const MAT_BRASS = 21
export const MAT_SEAL = 22

function smooth(pts: [number, number][], n = 4): [number, number][] {
  const out: [number, number][] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)]
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3)
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])])
    }
  }
  out.push(pts[pts.length - 1])
  return out
}

/** Turned walnut base with a brass collar and the dark seal where the glass sits. */
export function baseMesh() {
  const m = new Mesh()
  const seal: [number, number][] = [
    [0.574, -0.8195],
    [0.588, -0.808],
    [0.601, -0.8],
    [0.612, -0.803],
  ]
  const brass: [number, number][] = smooth([
    [0.6, -0.799],
    [0.628, -0.806],
    [0.655, -0.818],
    [0.676, -0.836],
    [0.688, -0.857],
    [0.692, -0.877],
    [0.687, -0.895],
    [0.676, -0.906],
    [0.672, -0.914],
  ])
  const wood: [number, number][] = smooth([
    [0.672, -0.914],
    [0.706, -0.92],
    [0.75, -0.934],
    [0.8, -0.964],
    [0.832, -1.01],
    [0.84, -1.062],
    [0.826, -1.112],
    [0.806, -1.152],
    [0.81, -1.2],
    [0.85, -1.254],
    [0.92, -1.304],
    [0.975, -1.336],
    [1.0, -1.356],
    [1.006, -1.374],
    [0.998, -1.392],
    [0.97, -1.4],
  ], 5)
  lathe(m, seal, 128, MAT_SEAL, [0.02, 0.018, 0.016])
  lathe(m, brass, 128, MAT_BRASS, [1, 0.78, 0.42])
  lathe(m, wood, 128, MAT_WALNUT, [0.2, 0.11, 0.06])
  return m
}

/** Silhouette of the base used by the caustic tracer (radius at height y). */
export function baseRadiusAt(y: number) {
  if (y > COLLAR_Y || y < TABLE_Y) return 0
  if (y > -0.92) return 0.69
  return 0.86 + Math.max(0, (-1.2 - y) / 0.2) * 0.15
}
