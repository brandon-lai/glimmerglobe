import { COLLAR_Y, GROUND_Y, N_GLASS, N_WATER, R, RI, TABLE_Y, WATER_Y, baseRadiusAt } from "./globe"
import { type V3, v3 } from "./math"

/** Table area the caustic texture covers, centred under the globe. */
export const CAUSTIC_EXTENT = 6

function refract(i: V3, n: V3, eta: number): V3 | null {
  const c = v3.dot(n, i)
  const k = 1 - eta * eta * (1 - c * c)
  if (k < 0) return null
  const s = eta * c + Math.sqrt(k)
  return [eta * i[0] - s * n[0], eta * i[1] - s * n[1], eta * i[2] - s * n[2]]
}
function hit(o: V3, d: V3, r: number): [number, number] | null {
  const b = v3.dot(o, d)
  const h = b * b - v3.dot(o, o) + r * r
  if (h < 0) return null
  const s = Math.sqrt(h)
  return [-b - s, -b + s]
}
const schlick = (c: number, f0: number) => f0 + (1 - f0) * Math.pow(1 - Math.min(Math.abs(c), 1), 5)

/**
 * Traces the key light through the globe on to the table: parallel rays
 * refract into the glass, through the water and out again, and land
 * concentrated in a bright, slightly dispersed spot inside the globe's
 * shadow. Returns RGBA floats, as extra irradiance relative to the key.
 */
export function buildCaustic(keyDir: V3, size = 256, rays = 560) {
  const L = v3.norm(keyDir)
  const d = v3.scale(L, -1)
  const e1 = v3.norm(v3.cross(d, [0, 1, 0]))
  const e2 = v3.cross(e1, d)
  const acc = new Float32Array(size * size * 3)
  const cellA = (2 / rays) ** 2
  const texA = (CAUSTIC_EXTENT / size) ** 2
  const disp: [number, number][] = [
    [N_GLASS - 0.008, N_WATER - 0.004],
    [N_GLASS, N_WATER],
    [N_GLASS + 0.012, N_WATER + 0.006],
  ]
  for (let ch = 0; ch < 3; ch++) {
    const [ng, nw] = disp[ch]
    for (let j = 0; j < rays; j++)
      for (let i = 0; i < rays; i++) {
        const u = -1 + ((i + 0.5) * 2) / rays
        const v = -1 + ((j + 0.5) * 2) / rays
        if (u * u + v * v >= 1) continue
        const o: V3 = [u * e1[0] + v * e2[0] - d[0] * 3, u * e1[1] + v * e2[1] - d[1] * 3, u * e1[2] + v * e2[2] - d[2] * 3]
        const h1 = hit(o, d, R)
        if (!h1) continue
        const P1 = v3.add(o, v3.scale(d, h1[0]))
        if (P1[1] < COLLAR_Y) continue
        const n1 = v3.scale(P1, 1 / R)
        let T = 1 - schlick(v3.dot(n1, d), 0.04)
        const t1 = refract(d, n1, 1 / ng)
        if (!t1) continue
        let P: V3
        let dir: V3
        const h2 = hit(P1, t1, RI)
        if (h2 && h2[0] > 0) {
          const P2 = v3.add(P1, v3.scale(t1, h2[0]))
          const n2 = v3.scale(P2, 1 / RI)
          const water = P2[1] < WATER_Y
          const t2 = refract(t1, n2, ng / (water ? nw : 1))
          if (!t2) continue
          T *= 1 - schlick(v3.dot(n2, t1), water ? 0.004 : 0.04)
          const h3 = hit(P2, t2, RI)
          if (!h3) continue
          const P3 = v3.add(P2, v3.scale(t2, h3[1]))
          // the snow floor of the miniature stops anything that reaches it
          if (P3[1] < GROUND_Y + 0.03 || P2[1] < GROUND_Y + 0.03) continue
          const n3 = v3.scale(P3, -1 / RI)
          const t3 = refract(t2, n3, (water ? nw : 1) / ng)
          if (!t3) continue
          T *= 1 - schlick(v3.dot(n3, t2), water ? 0.004 : 0.04)
          const h4 = hit(P3, t3, R)
          if (!h4) continue
          P = v3.add(P3, v3.scale(t3, h4[1]))
          dir = t3
        } else {
          const h4 = hit(P1, t1, R)
          if (!h4) continue
          P = v3.add(P1, v3.scale(t1, h4[1]))
          dir = t1
        }
        if (P[1] < COLLAR_Y) continue
        const n4 = v3.scale(P, -1 / R)
        const t4 = refract(dir, n4, ng)
        if (!t4 || t4[1] >= 0) continue
        T *= 1 - schlick(v3.dot(n4, dir), 0.04)
        const tt = (TABLE_Y - P[1]) / t4[1]
        let blocked = false
        for (let k = 1; k <= 12 && !blocked; k++) {
          const q = v3.add(P, v3.scale(t4, (tt * k) / 12))
          if (q[1] < COLLAR_Y && Math.hypot(q[0], q[2]) < baseRadiusAt(q[1])) blocked = true
        }
        if (blocked) continue
        const qx = P[0] + t4[0] * tt
        const qz = P[2] + t4[2] * tt
        const fx = (qx / CAUSTIC_EXTENT + 0.5) * size - 0.5
        const fz = (qz / CAUSTIC_EXTENT + 0.5) * size - 0.5
        const ix = Math.floor(fx), iz = Math.floor(fz)
        if (ix < 0 || iz < 0 || ix >= size - 1 || iz >= size - 1) continue
        const ax = fx - ix, az = fz - iz
        const w = (T * cellA) / texA
        acc[(iz * size + ix) * 3 + ch] += w * (1 - ax) * (1 - az)
        acc[(iz * size + ix + 1) * 3 + ch] += w * ax * (1 - az)
        acc[((iz + 1) * size + ix) * 3 + ch] += w * (1 - ax) * az
        acc[((iz + 1) * size + ix + 1) * 3 + ch] += w * ax * az
      }
  }
  // two passes of a small binomial blur take out the sampling grain
  const k = [1, 4, 6, 4, 1]
  const tmp = new Float32Array(acc.length)
  for (let pass = 0; pass < 2; pass++) {
    for (const [src, dst, dx, dy] of [[acc, tmp, 1, 0], [tmp, acc, 0, 1]] as const)
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          for (let c = 0; c < 3; c++) {
            let s = 0
            for (let q = -2; q <= 2; q++) {
              const xx = Math.min(size - 1, Math.max(0, x + q * dx))
              const yy = Math.min(size - 1, Math.max(0, y + q * dy))
              s += src[(yy * size + xx) * 3 + c] * k[q + 2]
            }
            dst[(y * size + x) * 3 + c] = s / 16
          }
  }
  const out = new Float32Array(size * size * 4)
  for (let p = 0; p < size * size; p++) {
    out[p * 4] = acc[p * 3]
    out[p * 4 + 1] = acc[p * 3 + 1]
    out[p * 4 + 2] = acc[p * 3 + 2]
    out[p * 4 + 3] = 1
  }
  return out
}
