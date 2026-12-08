import { N_GLASS, N_WATER, R, RI } from "./globe"

export const LENS_NR = 128
export const LENS_NT = 256

type V2 = [number, number]

function refract2(i: V2, n: V2, eta: number): V2 | null {
  const c = i[0] * n[0] + i[1] * n[1]
  const k = 1 - eta * eta * (1 - c * c)
  if (k < 0) return null
  const s = eta * c + Math.sqrt(k)
  return [eta * i[0] - s * n[0], eta * i[1] - s * n[1]]
}

/**
 * For a camera at distance D from the globe centre, tabulates (entry angle phi,
 * extra depth) for interior points at (radius, angle from the camera axis).
 * The interior vertex shader looks a point up and moves it onto the camera ray
 * through that entry point, so the miniature is drawn already refracted by the
 * glass shell and the water.
 */
export function buildLens(D: number) {
  const phiMax = Math.acos(R / D) - 1e-4
  const out = new Float32Array(LENS_NR * LENS_NT * 2)
  const ray = (phi: number) => {
    const S: V2 = [R * Math.sin(phi), R * Math.cos(phi)]
    let v: V2 = [S[0], S[1] - D]
    const lv = Math.hypot(v[0], v[1])
    v = [v[0] / lv, v[1] / lv]
    const vg = refract2(v, [S[0] / R, S[1] / R], 1 / N_GLASS)!
    const b = S[0] * vg[0] + S[1] * vg[1]
    const c = S[0] * S[0] + S[1] * S[1] - RI * RI
    const disc = b * b - c
    const s1 = -b - Math.sqrt(Math.max(disc, 0))
    const Si: V2 = [S[0] + vg[0] * s1, S[1] + vg[1] * s1]
    const vw = refract2(vg, [Si[0] / RI, Si[1] / RI], N_GLASS / N_WATER) ?? vg
    return { S, Si, vw, s1, toEye: lv }
  }
  for (let j = 0; j < LENS_NT; j++) {
    const th = (j / (LENS_NT - 1)) * Math.PI
    for (let i = 0; i < LENS_NR; i++) {
      const r = (i / (LENS_NR - 1)) * RI
      const P: V2 = [r * Math.sin(th), r * Math.cos(th)]
      const g = (phi: number) => {
        const q = ray(phi)
        return q.vw[0] * (P[1] - q.Si[1]) - q.vw[1] * (P[0] - q.Si[0])
      }
      let lo = 0
      let hi = phiMax
      let phi: number
      if (r * Math.sin(th) < 1e-7) phi = 0
      else if (g(hi) > 0) phi = hi
      else {
        for (let k = 0; k < 40; k++) {
          const m = (lo + hi) / 2
          if (g(m) > 0) lo = m
          else hi = m
        }
        phi = (lo + hi) / 2
      }
      const q = ray(phi)
      const inWater = Math.hypot(P[0] - q.Si[0], P[1] - q.Si[1])
      const o = (j * LENS_NR + i) * 2
      out[o] = phi
      out[o + 1] = q.s1 + inWater / N_WATER
    }
  }
  return out
}
