import { RI } from "./globe"
import { clamp, mix, rng } from "./math"

// Mirrors GRAIN_PATH in shaders.ts exactly. The GPU draws every grain from
// these closed-form paths; the CPU evaluates the same paths only when an
// event needs to know where grains are, and for the handful that light the
// scene.
export const A_BLEND = 0.8
/** the first pour spreads out of the nozzle more slowly, so each jet draws an arm */
export const POUR_BLEND = 1.8
export const SETTLE = 1.3
/** Shortest flight a path may have, so it never starts already settling. */
export const MIN_FLIGHT = SETTLE + 0.15

const TAU = Math.PI * 2

export const Fw = (tau: number) => {
  tau = Math.max(tau, 0)
  return tau < SETTLE ? (tau * tau) / (2 * SETTLE) : tau - 0.5 * SETTLE
}
const sstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Height range of a scene and the lift delay its surface uses (REVEAL.liftDelay). */
export type HR = [number, number]
export function liftDelay(x: number, y: number, z: number, hr: HR) {
  const h = clamp((y - hr[0]) / (hr[1] - hr[0]), 0, 1)
  return 0.9 * (1 - h) + 0.12 * (Math.sin(x * 23 + z * 17) * 0.5 + 0.5)
}

export interface Interval {
  r: number
  fill: number
  d: number
}

export class Grains {
  n: number
  seed: Float32Array
  w0: Float32Array
  A: Float32Array
  B: Float32Array
  C: Float32Array
  /** which target each grain heads for, as an offset into the scene's list */
  shift = 0
  /** 1 while time runs, 0 under reduced motion (uDrift) */
  drift = 1
  private p = new Float32Array(3)

  constructor(n: number, seedValue = 7) {
    this.n = n
    const r = rng(seedValue)
    this.seed = new Float32Array(n * 4)
    this.w0 = new Float32Array(n)
    this.A = new Float32Array(n * 4)
    this.B = new Float32Array(n * 4)
    this.C = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const rw = Math.max(0.12, 0.72 * Math.sqrt(r()))
      const o = i * 4
      this.seed[o] = rw
      this.seed[o + 1] = -0.32 + 1.04 * r()
      this.seed[o + 2] = r()
      this.seed[o + 3] = r()
      this.w0[i] = (0.8 + 0.6 * r()) * (1.3 - (0.7 * rw) / 0.72)
    }
  }

  /** Position at time t into out; returns 0 waiting, 1 airborne, 2 landed. */
  path(i: number, t: number, lag: number, out: Float32Array) {
    const o = i * 4
    const A = this.A, B = this.B, C = this.C, sd = this.seed
    if (t < A[o + 3]) {
      out[0] = A[o]
      out[1] = A[o + 1]
      out[2] = A[o + 2]
      return C[o + 2] > 0.5 ? 2 : 0
    }
    const a = sstep(A[o + 3], A[o + 3] + (C[o + 3] > 0.5 ? POUR_BLEND : A_BLEND), t)
    const b = sstep(B[o + 3] - SETTLE, B[o + 3], t)
    const f = a * (1 - b)
    const th = Math.atan2(B[o], B[o + 2]) - C[o] * Fw(B[o + 3] - t) + lag * f
    const yw = sd[o + 1] + 0.07 * Math.sin(t * 0.9 + sd[o + 2] * 6.2832)
    let r = mix(mix(Math.hypot(A[o], A[o + 2]), sd[o], a), Math.hypot(B[o], B[o + 2]), b)
    let y = mix(mix(A[o + 1], yw, a), B[o + 1], b)
    const ph = sd[o + 2] * 6.2832
    const k = 0.025 * f
    const tx = Math.sin(t * 1.3 + ph * 3) * k
    const ty = 0.6 * Math.sin(t * 1.1 + ph * 5) * k
    const tz = Math.sin(t * 1.7 + ph * 7) * k
    y += ty
    r = Math.min(r, Math.sqrt(Math.max(RI * RI - y * y, 0)) - 0.035 * f)
    out[0] = r * Math.sin(th) + tx
    out[1] = y
    out[2] = r * Math.cos(th) + tz
    if (C[o + 1] > 2.5 && t > B[o + 3]) {
      const s = t - B[o + 3]
      const ang = Math.atan2(B[o], B[o + 2]) + this.drift * (0.05 + 0.08 * sd[o + 3]) * Fw(s)
      const yy = B[o + 1] + this.drift * 0.06 * (1 - Math.cos(s * (0.11 + 0.12 * sd[o + 2])))
      const rr = Math.min(Math.hypot(B[o], B[o + 2]), Math.sqrt(Math.max(RI * RI - yy * yy, 0)) - 0.04)
      out[0] = rr * Math.sin(ang)
      out[1] = yy
      out[2] = rr * Math.cos(ang)
    }
    return t < B[o + 3] ? 1 : 2
  }

  /** Brightness, mirroring grainGlow. */
  glow(i: number, t: number, state: number) {
    const o = i * 4
    const A = this.A, B = this.B, C = this.C, sd = this.seed
    const kind = C[o + 1]
    const tw = 0.75 + 0.25 * Math.sin(t * (3 + sd[o + 2] * 4) + sd[o + 2] * 40)
    if (state < 0.5) return 0
    if (state < 1.5) {
      let g = C[o + 3] > 0.5 ? sstep(A[o + 3], A[o + 3] + 0.4, t) : 1
      if (C[o + 2] > 0.5) g = mix(restBase(C[o + 2] - 1), 1, sstep(A[o + 3], A[o + 3] + 0.25, t))
      return g * (0.8 + 0.2 * tw) * (1 + 0.6 * sstep(B[o + 3] - 0.4, B[o + 3], t))
    }
    if (t < A[o + 3]) return restGlow(C[o + 2] - 1, tw, 99)
    if (kind > 2.5) {
      const sl = 0.5 + 0.5 * Math.sin(t * (0.5 + 0.8 * sd[o + 2]) + sd[o + 2] * 40)
      const rest = 0.3 + 0.5 * sl * sl
      return rest + (1.5 - rest) * Math.exp(-(t - B[o + 3]) * 1.5)
    }
    return restGlow(kind, tw, t - B[o + 3])
  }

  /** Angular speed that ends exactly on the target and stays near the grain's own pace. */
  private omega(i: number) {
    const o = i * 4
    const F = Fw(this.B[o + 3] - this.A[o + 3])
    const th0 = Math.atan2(this.A[o], this.A[o + 2])
    const thT = Math.atan2(this.B[o], this.B[o + 2])
    let d = (thT - th0) % TAU
    if (d < 0) d += TAU
    const w0 = this.w0[i]
    let k = Math.round((w0 * F - d) / TAU)
    k = Math.max(k, Math.ceil((0.6 * w0 * F - d) / TAU), 0)
    this.C[o] = (d + TAU * k) / F
  }

  private setTarget(i: number, T: Float32Array, R: number, fill: number) {
    const nT = T.length / 5
    const j = ((i + this.shift) % nT) * 5
    const o = i * 4
    this.B[o] = T[j]
    this.B[o + 1] = T[j + 1]
    this.B[o + 2] = T[j + 2]
    this.B[o + 3] = R + T[j + 3] * fill
    this.C[o + 1] = T[j + 4]
  }

  /** The first fill: light pours in at the top and every grain finds its place. */
  pour(T: Float32Array, p0: number, pourLen: number, R: number, fill: number) {
    const r = rng(19)
    for (let i = 0; i < this.n; i++) {
      const o = i * 4
      this.setTarget(i, T, R, fill)
      this.A[o + 3] = Math.min(p0 + pourLen * r(), this.B[o + 3] - MIN_FLIGHT)
      // three jets from a slowly turning nozzle, so the pour arrives as arms of light rather than a spray
      const a = (Math.floor(r() * 3) * TAU) / 3 + 1.1 * this.A[o + 3] + (r() - 0.5) * 0.5
      const rr = 0.02 + 0.05 * Math.sqrt(r())
      this.A[o] = rr * Math.sin(a)
      this.A[o + 1] = 0.79 - 0.03 * r()
      this.A[o + 2] = rr * Math.cos(a)
      this.C[o + 2] = 0
      this.C[o + 3] = 1
      this.omega(i)
    }
  }

  /** Everything already in place: used under reduced motion. */
  settle(T: Float32Array) {
    for (let i = 0; i < this.n; i++) {
      const o = i * 4
      this.setTarget(i, T, -1e6, 0)
      this.A[o] = this.B[o]
      this.A[o + 1] = this.B[o + 1]
      this.A[o + 2] = this.B[o + 2]
      this.A[o + 3] = -1e6 - 10
      this.C[o] = 0
      this.C[o + 2] = 0
      this.C[o + 3] = 0
    }
  }

  /**
   * A shake or a change of scene at time E: grains resting on the old surface
   * lift from the top down as it dissolves, grains in flight carry on from
   * where they are, and all of them head for new places in T.
   */
  event(E: number, lag: number, T: Float32Array, hrOld: HR, R: number, fill: number) {
    const p = this.p
    this.shift = (this.shift + 1 + Math.floor(Math.random() * (T.length / 5 - 1))) % (T.length / 5)
    for (let i = 0; i < this.n; i++) {
      const o = i * 4
      const A = this.A, B = this.B, C = this.C
      const waiting = E < A[o + 3]
      if (waiting && C[o + 2] > 0.5) {
        // already waiting to lift from an earlier event: keep its moment
      } else if (waiting) {
        // still queued in the first pour
      } else if (E >= B[o + 3] && C[o + 1] < 2.5) {
        const kind = C[o + 1]
        A[o] = B[o]
        A[o + 1] = B[o + 1]
        A[o + 2] = B[o + 2]
        A[o + 3] = E + liftDelay(B[o], B[o + 1], B[o + 2], hrOld)
        C[o + 2] = 1 + kind
        C[o + 3] = 0
      } else {
        this.path(i, E, lag, p)
        A[o] = p[0]
        A[o + 1] = p[1]
        A[o + 2] = p[2]
        A[o + 3] = E
        C[o + 2] = 0
        C[o + 3] = 0
      }
      this.setTarget(i, T, R, fill)
      if (B[o + 3] - A[o + 3] < MIN_FLIGHT) A[o + 3] = B[o + 3] - MIN_FLIGHT
      this.omega(i)
    }
  }
}

function restBase(kind: number) {
  return kind > 1.5 ? 0.15 : kind > 0.5 ? 0.6 : 0
}
function restGlow(kind: number, tw: number, since: number) {
  if (kind > 1.5) return 0.12 * tw * tw + 1.4 * Math.exp(-since * 3)
  if (kind > 0.5) return 0.55 * tw + 1.2 * Math.exp(-since * 2)
  return 1.6 * Math.exp(-since * 3)
}

/** On-factor of a part keyed at `key` and placed at p, under a list of build intervals. */
export function onFactor(ivs: Interval[], key: number, p: [number, number, number], hr: HR, t: number) {
  let v = 0
  for (const iv of ivs) {
    const rt = iv.r + key * iv.fill
    const dt = iv.d + liftDelay(p[0], p[1], p[2], hr)
    v = Math.max(v, sstep(rt - 0.1, rt + 0.35, t) * (1 - sstep(dt - 0.25, dt + 0.1, t)))
  }
  return v
}
