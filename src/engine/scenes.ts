import { GROUND_Y, RI } from "./globe"
import { type V3, clamp, mix, rng, smoothstep, v3 } from "./math"

const { norm, cross, sub } = v3
import { Mesh, STRIDE, bakeAO, compose, lathe, rbox, rotX, rotY, rotZ, smoothNormals, sphere } from "./mesh"

/** Material ids shared with the interior shader. */
export const M = {
  snow: 0, siding: 1, roof: 2, brick: 3, trim: 4, window: 5, needles: 6, wood: 7,
  bauble: 8, bulb: 9, star: 10, door: 11, iron: 12, rock: 13, ice: 14, lamp: 15, paint: 16, flame: 17, pond: 18,
} as const

export type SceneId = "cottage" | "village" | "grove"

export interface SceneLight {
  pos: V3
  col: V3
  power: number
  /** build key at which it switches on */
  on: number
  /** how far a candle's light dips as it flickers, 0 to 1 */
  flicker?: number
}

export interface Scene {
  id: SceneId
  mesh: Mesh
  lights: SceneLight[]
  /** grain targets, five floats each: x y z key kind (0 settles, 1 stays lit, 2 sparkle, 3 drifts) */
  targets: Float32Array
  /** a frozen pond, drawn as a mirror: its ice height, and index counts (not vertices) where the
   * ground and its bank end, where what the ice can reflect ends, and where the ice itself starts */
  pond?: Pond
}

export interface Pond {
  y: number
  groundEnd: number
  start: number
  /** x, z round the ice's outer edge, to bound on screen where its reflection can show */
  outline: number[]
}

// ---------- noise ----------
function hash2(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
function vnoise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y)
  const fx = x - ix, fy = y - iy
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy)
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1)
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy
}
const fbm = (x: number, y: number) => vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.3 + vnoise(x * 4.3 + 9.1, y * 4.3 + 3.7) * 0.15
/** Soft lumps on the upward faces of snow, so it reads as fallen rather than moulded. */
const lumpy = (amp: number, f = 38) => (p: V3, n: V3) => (n[1] > -0.2 ? amp * (fbm(p[0] * f + p[1] * 7, p[2] * f) - 0.5) : 0)

const SNOW: V3 = [0.9, 0.93, 0.97]
/** A clump of snow on a bough: domed on top and tapering to its ends, so it never reads as a brick. */
const pillow = (w: number, l: number, hh: number) => {
  const lp = lumpy(0.0022, 110)
  return (p: V3, n: V3) => {
    const ex = Math.min(1, Math.abs(p[0]) / (w / 2)), ez = Math.min(1, Math.abs(p[2]) / (l / 2))
    const dome = n[1] > 0 ? hh * 0.6 * (1 - ex * ex) * (1 - ez * ez) * n[1] : 0
    return lp(p, n) + dome - hh * 0.4 * Math.max(ex, ez) ** 4
  }
}
/** A thin patch of snow whose corners melt away, so from above it is a rounded drift rather than a tile. */
const blob = (w: number, l: number) => {
  const lp = lumpy(0.0009, 160)
  return (p: V3, n: V3) => {
    const ex = Math.min(1, Math.abs(p[0]) / (w / 2)), ez = Math.min(1, Math.abs(p[2]) / (l / 2))
    return lp(p, n) - Math.min(w, l) * 0.42 * (ex * ez) ** 1.5
  }
}
type Height = (x: number, z: number) => number

function setKeys(m: Mesh, from: number, to: number, f: (p: V3, mat: number) => number) {
  for (let i = from; i < to; i++) {
    const o = i * STRIDE
    m.v[o + 10] = clamp(f([m.v[o], m.v[o + 1], m.v[o + 2]], m.v[o + 9]), 0, 0.999)
  }
}

// ---------- ground ----------
/**
 * Snow floor out to the glass. Near the wall it rises into a low, soft drift whose top meets the glass
 * along an uneven, lumpy line; below that a skirt pressed against the inner wall runs down into the
 * base. Skirt vertices carry their depth under that line, so the shader can soak light from above down
 * into it. `front` is the angle (atan2(x, z)) of a scene's best side, where the drift stays lowest so
 * the floor in front of the scene can be seen over it.
 */
function ground(m: Mesh, h: Height, k0: number, k1: number, seed = 3, front?: number) {
  const from = m.count
  const rings = 64
  const segs = 256
  const skirt = 10
  const pr = rng(seed)
  const ph = [pr() * 6.283, pr() * 6.283, pr() * 6.283, pr() * 6.283, pr() * 40, pr() * 40]
  const low = (a: number) => (front === undefined ? 1 : 1 - 0.7 * Math.exp(-((Math.atan2(Math.sin(a - front), Math.cos(a - front)) / 0.8) ** 2)))
  const drift = (a: number) =>
    low(a) * Math.max(0.006, 0.024 + 0.014 * Math.sin(2 * a + ph[0]) + 0.008 * Math.sin(5 * a + ph[1]) + 0.004 * Math.sin(11 * a + ph[2]) + 0.002 * Math.sin(23 * a + ph[3]))
  // loose lumps in the drift, so it never reads as one flat plane or meets the glass along a ruled line
  const lump = (x: number, z: number) => 0.012 * (fbm(x * 6 + ph[4], z * 6 + ph[5]) - 0.5)
  const rise = (f: number) => {
    const t = clamp((f - 0.7) / 0.3, 0, 1)
    return t * t * (3 - 2 * t)
  }
  const at = (a: number, r: number) => {
    const x = Math.sin(a) * r, z = Math.cos(a) * r
    return h(x, z) + (drift(a) + lump(x, z)) * rise(r / 0.84)
  }
  const edgeR = (a: number) => {
    let r = 0.8
    for (let i = 0; i < 8; i++) r = Math.sqrt(Math.max(RI * RI - at(a, r) ** 2, 0)) - 0.004
    return r
  }
  for (let i = 0; i <= rings + skirt; i++)
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2
      const edge = edgeR(a)
      const top = at(a, edge)
      let r: number, y: number
      if (i <= rings) {
        r = edge * Math.pow(i / rings, 0.75)
        y = at(a, r)
      } else {
        y = top + (-0.84 - top) * Math.pow((i - rings) / skirt, 1.4)
        r = Math.sqrt(Math.max(RI * RI - y * y, 0)) - 0.004
      }
      const v = m.vert([Math.sin(a) * r, y, Math.cos(a) * r], [0, 1, 0], SNOW, M.snow)
      m.v[v * STRIDE + 12] = Math.max(0, top - y)
    }
  for (let i = 0; i < rings + skirt; i++)
    for (let s = 0; s < segs; s++) {
      const a = from + i * (segs + 1) + s
      const b = a + segs + 1
      m.tri(a, b, a + 1)
      m.tri(a + 1, b, b + 1)
    }
  smoothNormals(m, from)
  const r = rng(seed)
  setKeys(m, from, m.count, (p) => k0 + (k1 - k0) * Math.min(1, Math.hypot(p[0], p[2]) / 0.8) + (r() - 0.5) * 0.01)
}

// ---------- extrusion of a convex polygon given in the (z, y) plane, along x ----------
function extrudeZY(m: Mesh, poly: [number, number][], x0: number, x1: number, mat: number, col: V3, seg = 8) {
  const from = m.count
  for (let e = 0; e < poly.length; e++) {
    const [z0, y0] = poly[e]
    const [z1, y1] = poly[(e + 1) % poly.length]
    const dz = z1 - z0, dy = y1 - y0
    const l = Math.hypot(dz, dy)
    const n: V3 = [0, -dz / l, dy / l]
    const base = m.count
    for (let j = 0; j <= seg; j++)
      for (let i = 0; i <= seg; i++) {
        const u = i / seg, v = j / seg
        m.vert([x0 + (x1 - x0) * u, y0 + dy * v, z0 + dz * v], n, col, mat)
      }
    for (let j = 0; j < seg; j++)
      for (let i = 0; i < seg; i++) {
        const q = base + j * (seg + 1) + i
        m.tri(q, q + seg + 1, q + 1)
        m.tri(q + 1, q + seg + 1, q + seg + 2)
      }
  }
  // end caps, in rings so the lens mapping can bend them
  for (const [x, sgn] of [[x1, 1], [x0, -1]] as const) {
    const cz = poly.reduce((a, p) => a + p[0], 0) / poly.length
    const cy = poly.reduce((a, p) => a + p[1], 0) / poly.length
    const rings = 6
    const per = poly.length * 4
    const base = m.vert([x, cy, cz], [sgn, 0, 0], col, mat)
    for (let ring = 1; ring <= rings; ring++)
      for (let e = 0; e < poly.length; e++) {
        const [pz0, py0] = poly[e]
        const [pz1, py1] = poly[(e + 1) % poly.length]
        for (let k = 0; k < 4; k++) {
          const t = k / 4, f = ring / rings
          m.vert([x, cy + (py0 + (py1 - py0) * t - cy) * f, cz + (pz0 + (pz1 - pz0) * t - cz) * f], [sgn, 0, 0], col, mat)
        }
      }
    for (let i = 0; i < per; i++) {
      const a = base + 1 + i, b = base + 1 + ((i + 1) % per)
      sgn > 0 ? m.tri(base, b, a) : m.tri(base, a, b)
    }
    for (let ring = 1; ring < rings; ring++)
      for (let i = 0; i < per; i++) {
        const a = base + 1 + (ring - 1) * per + i, b = base + 1 + (ring - 1) * per + ((i + 1) % per)
        const c = a + per, d = b + per
        if (sgn > 0) { m.tri(a, b, d); m.tri(a, d, c) } else { m.tri(a, d, b); m.tri(a, c, d) }
      }
  }
  return from
}

/** Flat outline in x-y extruded along z, centred on the origin. */
function prism(m: Mesh, pts: [number, number][], depth: number, mat: number, col: V3, bulge = 0.004) {
  const n = pts.length
  for (const sgn of [1, -1]) {
    const c = m.vert([0, 0, sgn * (depth / 2 + bulge)], [0, 0, sgn], col, mat)
    const ring = pts.map((p) => m.vert([p[0], p[1], (sgn * depth) / 2], [0, 0, sgn], col, mat))
    for (let i = 0; i < n; i++) sgn > 0 ? m.tri(c, ring[i], ring[(i + 1) % n]) : m.tri(c, ring[(i + 1) % n], ring[i])
  }
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    const dx = b[0] - a[0], dy = b[1] - a[1]
    const l = Math.hypot(dx, dy)
    const nn: V3 = [dy / l, -dx / l, 0]
    const q0 = m.vert([a[0], a[1], depth / 2], nn, col, mat)
    const q1 = m.vert([b[0], b[1], depth / 2], nn, col, mat)
    const q2 = m.vert([b[0], b[1], -depth / 2], nn, col, mat)
    const q3 = m.vert([a[0], a[1], -depth / 2], nn, col, mat)
    m.tri(q0, q2, q1)
    m.tri(q0, q3, q2)
  }
}

// ---------- fir ----------
interface FirOpts {
  at: V3
  height: number
  radius: number
  tiers: number
  seed: number
  k0: number
  k1: number
  snowy: number
  /** needles per twig, relative; background trees get fewer */
  density?: number
  decorate?: {
    lights: SceneLight[]
    bulb: V3
    /** candles and apples instead of a spiral of bulbs and glass baubles */
    candles?: boolean
    nbulb?: number
    /** scales every light the tree gives */
    power?: number
    star?: V3
  }
}

/**
 * A miniature fir: a dense dark core, tiers of drooping fronds with snow
 * lying on their upper faces, and optionally baubles, a spiral garland of
 * bulbs and a star. Built bottom tier first so the fill climbs the tree.
 */
function fir(m: Mesh, o: FirOpts) {
  const r = rng(o.seed)
  const H = o.height, Rb = o.radius
  const from = m.count
  lathe(m, [[0.005, H * 0.9], [0.01, H * 0.45], [Rb * 0.1, 0.03], [Rb * 0.12, -0.05]], 10, M.wood, [0.15, 0.085, 0.05], { at: o.at })
  const core: [number, number][] = []
  for (let i = 0; i <= 12; i++) {
    const t = i / 12
    core.push([0.004 + Rb * 0.45 * Math.pow(t, 1.05), H * (0.95 - 0.87 * t)])
  }
  lathe(m, core, 28, M.needles, [0.018, 0.05, 0.03], { at: o.at })
  const tips: { p: V3; t: number; c: V3 }[] = []
  for (let k = 0; k < o.tiers; k++) {
    const t = k / (o.tiers - 1)
    const y = H * (0.07 + 0.84 * t)
    const rk = Rb * Math.pow(1 - t, 0.95) + 0.024
    const nb = Math.max(5, Math.round((5 + 11 * (1 - t)) * Math.pow(Rb / 0.2, 0.7)))
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * Math.PI * 2 + k * 0.61 + (r() - 0.5) * 0.4
      const len = rk * (0.84 + r() * 0.26)
      const droop = (0.06 * len) / 0.22 + 0.008
      const lift = 0.016
      const scale = 0.6 + (0.5 * len) / 0.22
      const yAt = (u: number) => y + lift * u - droop * u * u
      const dAt = (u: number) => 0.01 + u * len
      const base = m.count
      // bottle-brush: fine needles all round a drooping twig, longest near the trunk and swept toward the tip
      const nn = Math.round((18 + 100 * (len / 0.22)) * (o.density ?? 1))
      for (let j = 0; j < nn; j++) {
        const u = 0.02 + 0.98 * r()
        const ty = lift - 2 * droop * u
        const tl = Math.hypot(ty, len)
        const T: V3 = [0, ty / tl, len / tl]
        const Up: V3 = [0, T[2], -T[1]]
        const phi = r() * Math.PI * 2
        const sx = Math.cos(phi), su = Math.sin(phi) * 0.75 + 0.3
        const d = norm([sx, Up[1] * su + T[1] * 0.6, Up[2] * su + T[2] * 0.6])
        const L = (0.019 + 0.013 * r()) * scale * (1 - 0.45 * u)
        const c: V3 = [0, yAt(u), dAt(u)]
        const tip: V3 = [c[0] + d[0] * L, c[1] + d[1] * L, c[2] + d[2] * L]
        const p1 = norm(cross(d, T[1] * T[1] + T[2] * T[2] > 0 ? T : [1, 0, 0]))
        const p2 = norm(cross(d, p1))
        const nrm = norm([d[0] * 0.6, 0.35 + d[1] * 0.6, 0.45 + d[2] * 0.6])
        const sh = 0.7 + r() * 0.6
        const cb: V3 = [0.016 * sh, 0.048 * sh, 0.028 * sh]
        const ct: V3 = [0.045 * sh, 0.125 * sh, 0.07 * sh]
        const w = 0.0013
        for (const q of [p1, p2]) {
          const v0 = m.vert([c[0] - q[0] * w, c[1] - q[1] * w, c[2] - q[2] * w], nrm, cb, M.needles)
          m.vert([c[0] + q[0] * w, c[1] + q[1] * w, c[2] + q[2] * w], nrm, cb, M.needles)
          m.vert(tip, nrm, ct, M.needles)
          m.tri(v0, v0 + 1, v0 + 2)
        }
      }
      if (r() < o.snowy && t < 0.92) {
        // snow settles in soft pillows along the top of the needles, smaller toward the tip
        const nPillow = 1 + Math.floor(r() * 2.5)
        for (let q = 0; q < nPillow; q++) {
          const u = 0.3 + (q + r() * 0.6) * (0.5 / nPillow)
          const slope = (lift - 2 * droop * u) / len
          const hh = 0.0065 + r() * 0.003
          const pw = (0.028 + r() * 0.012) * scale * (1.1 - u * 0.5), pl = len * (0.2 + r() * 0.1)
          rbox(m, [pw, hh, pl], hh * 0.48, M.snow, SNOW, {
            seg: 4,
            disp: pillow(pw, pl, hh),
            rot: rotX(Math.atan2(-slope * len, len)),
            at: [(r() - 0.5) * 0.008, yAt(u) + 0.011 * scale * (1 - 0.4 * u), dAt(u)],
          })
        }
      }
      m.xform(base, rotY(a), o.at)
      tips.push({
        p: [o.at[0] + Math.sin(a) * (dAt(1) + 0.004), o.at[1] + yAt(1) - 0.012, o.at[2] + Math.cos(a) * (dAt(1) + 0.004)],
        t,
        c: [o.at[0] + Math.sin(a) * dAt(0.8), o.at[1] + yAt(0.8) + 0.006 * scale, o.at[2] + Math.cos(a) * dAt(0.8)],
      })
    }
  }
  const span = o.k1 - o.k0
  setKeys(m, from, m.count, (p, mat) => {
    const f = (p[1] - o.at[1]) / H
    const j = (r() - 0.5) * 0.02
    if (mat === M.wood) return o.k0 + 0.05 * f
    if (mat === M.snow) return o.k0 + 0.07 + (span - 0.12) * f + j
    return o.k0 + 0.03 + (span - 0.12) * f + j
  })
  if (!o.decorate) return
  const dec = o.decorate
  const pw = dec.power ?? 1
  const fk = (y: number) => o.k0 + 0.08 + (span - 0.12) * ((y - o.at[1]) / H)
  const cols: V3[] = dec.candles ? APPLES : [[0.6, 0.03, 0.04], [0.82, 0.55, 0.2], [0.6, 0.03, 0.04], [0.72, 0.74, 0.78], [0.05, 0.22, 0.5]]
  let ci = 0
  for (const q of tips) {
    if (q.t > 0.86 || r() > 0.3) continue
    const s = sphere(m, 0.0115 + r() * 0.005, dec.candles ? M.paint : M.bauble, cols[ci++ % cols.length], q.p, 8)
    setKeys(m, s, m.count, () => fk(q.p[1]) + 0.02)
  }
  if (dec.candles) {
    // a candle clipped upright on the top of many branches; the flames light last, bottom to top
    for (const q of tips) {
      if (q.t > 0.9 || r() > 0.5) continue
      const c = candle(m, q.c, 0.011 + r() * 0.005)
      setKeys(m, c.from, c.flame, () => fk(q.c[1]) + 0.03)
      setKeys(m, c.flame, m.count, () => 0.9 + 0.06 * q.t)
    }
    for (let k = 0; k < 6; k++) {
      const f = 0.12 + k * 0.13
      const a = 0.6 + k * 2.4
      const rr = (Rb * Math.pow(1 - f, 0.95) + 0.024) * 1.08
      dec.lights.push({
        pos: [o.at[0] + Math.sin(a) * rr, o.at[1] + H * f, o.at[2] + Math.cos(a) * rr],
        col: [1, 0.66, 0.32],
        power: 0.032 * (1.2 - f * 0.6) * pw,
        on: 0.9 + 0.06 * f,
        flicker: 0.16,
      })
    }
  } else {
    const nbulb = dec.nbulb ?? 84
    for (let i = 0; i < nbulb; i++) {
      const u = 0.03 + (i / nbulb) * 0.86
      const yy = H * (0.07 + 0.84 * u) - 0.004
      const rr = (Rb * Math.pow(1 - u, 0.95) + 0.024) * 0.97
      const a = u * Math.PI * 2 * 5 + 0.4
      const b = dec.bulb
      const v = 0.85 + 0.3 * r()
      const c: V3 = [b[0], b[1] * v, b[2] * v]
      const s = sphere(m, 0.0042, M.bulb, c, [o.at[0] + Math.sin(a) * rr, o.at[1] + yy, o.at[2] + Math.cos(a) * rr], 5)
      setKeys(m, s, m.count, () => o.k1 - 0.06 + 0.06 * u)
    }
    for (const f of [0.2, 0.45, 0.7])
      dec.lights.push({ pos: [o.at[0], o.at[1] + H * f, o.at[2]], col: dec.bulb, power: 0.05 * (1.15 - f) * pw, on: o.k1 - 0.04 + 0.04 * f })
  }
  const sf = m.count
  const pts: [number, number][] = []
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    const rr = i % 2 ? 0.016 : 0.038
    pts.push([Math.sin(a) * rr, Math.cos(a) * rr])
  }
  prism(m, pts, 0.01, M.star, dec.star ?? [1, 0.8, 0.42])
  m.xform(sf, rotY(0.5), [o.at[0], o.at[1] + H * 0.97 + 0.03, o.at[2]])
  setKeys(m, sf, m.count, () => o.k1 + 0.01)
  dec.lights.push({ pos: [o.at[0], o.at[1] + H * 0.97 + 0.03, o.at[2]], col: [1, 0.8, 0.45], power: 0.02 * pw, on: o.k1 + 0.01 })
}

const APPLES: V3[] = [[0.5, 0.04, 0.03], [0.58, 0.09, 0.04], [0.46, 0.03, 0.05], [0.62, 0.16, 0.05]]
/** Bottom to top: a flame's orange tip, its white heart, and the blue at its root. */
const FLAME: V3[] = [[1, 0.46, 0.16], [1, 0.62, 0.26], [1, 0.84, 0.52], [1, 0.9, 0.66], [0.8, 0.64, 0.56], [0.36, 0.4, 0.72]]

/** A clip-on candle standing on a branch: a gilt cup, a cream wax stick and its flame. */
function candle(m: Mesh, at: V3, hgt: number) {
  const from = m.count
  lathe(m, [[0.0042, 0.0014], [0.0046, 0.0004], [0.0022, -0.0026]], 8, M.bauble, [0.8, 0.6, 0.26], { at })
  lathe(m, [[0, hgt + 0.0004], [0.0024, hgt], [0.0027, hgt - 0.0012], [0.0027, 0]], 8, M.paint, [0.86, 0.82, 0.7], { at })
  const flame = m.count
  lathe(m, [[0, 0.0155], [0.0015, 0.012], [0.0031, 0.0076], [0.0036, 0.0046], [0.0028, 0.0015], [0, 0]], 8, M.flame, (i) => FLAME[i], { at: [at[0], at[1] + hgt + 0.0012, at[2]] })
  return { from, flame }
}

// ---------- cottage ----------
const TRIM: V3 = [0.84, 0.79, 0.68]

/** A four-pane window facing +z with a frame, muntins, a sill and a ledge of snow; s scales the woodwork. */
function windowUnit(m: Mesh, w: number, h: number, s = 1) {
  const t = 0.011 * s
  rbox(m, [w, h, 0.006], 0.0015, M.window, [1, 0.62, 0.3], { seg: 3, at: [0, 0, 0] })
  rbox(m, [w + t * 2, t, 0.014 * s], 0.003 * s, M.trim, TRIM, { at: [0, h / 2 + t / 2, 0.004 * s] })
  rbox(m, [w + t * 2, t, 0.014 * s], 0.003 * s, M.trim, TRIM, { at: [0, -h / 2 - t / 2, 0.004 * s] })
  rbox(m, [t, h, 0.014 * s], 0.003 * s, M.trim, TRIM, { at: [w / 2 + t / 2, 0, 0.004 * s] })
  rbox(m, [t, h, 0.014 * s], 0.003 * s, M.trim, TRIM, { at: [-w / 2 - t / 2, 0, 0.004 * s] })
  rbox(m, [0.0045 * s, h, 0.008 * s], 0.0015 * s, M.trim, TRIM, { at: [0, 0, 0.004 * s] })
  rbox(m, [w, 0.0045 * s, 0.008 * s], 0.0015 * s, M.trim, TRIM, { at: [0, h * 0.06, 0.004 * s] })
  rbox(m, [w + 0.036 * s, 0.009 * s, 0.026 * s], 0.003 * s, M.trim, TRIM, { at: [0, -h / 2 - t - 0.003 * s, 0.012 * s] })
  rbox(m, [w + 0.03 * s, 0.015 * s, 0.022 * s], 0.007 * s, M.snow, SNOW, { seg: 4, disp: lumpy(0.0025 * s, 120 / s), at: [0, -h / 2 - t + 0.007 * s, 0.014 * s] })
}

export function cottage(grains: number): Scene {
  const m = new Mesh()
  const lights: SceneLight[] = []
  const hx = -0.16, hz = -0.13, ry = 0.38
  const hr = rotY(ry)
  const path = (x: number, z: number) => {
    const px = hx + Math.sin(ry) * 0.24 + (z - 0.1) * 0.3
    return z > 0.02 ? Math.exp(-Math.pow((x - px) / 0.045, 2)) * 0.01 : 0
  }
  const h: Height = (x, z) => {
    const r = Math.hypot(x, z)
    return GROUND_Y + 0.03 * (1 - (r / 0.8) ** 2) + 0.028 * (fbm(x * 3.2 + 4, z * 3.2) - 0.5) - path(x, z)
  }
  ground(m, h, 0, 0.16)
  const HT: V3 = [hx, h(hx, hz) - 0.022, hz]
  const HX = (p: V3): V3 => {
    const q = hr(p)
    return [q[0] + HT[0], q[1] + HT[1], q[2] + HT[2]]
  }
  const W = 0.46, D = 0.34, Hw = 0.27, Hr = 0.17, ov = 0.045
  const front = D / 2 + 0.002
  const part = (k0: number, k1: number, seed: number, build: () => void, house = true, jitter = 0.02) => {
    const f = m.count
    build()
    if (house) m.xform(f, hr, HT)
    m.keys(f, k0, k1, jitter, seed, m.count)
  }

  // walls, corner boards, plinth
  part(0.16, 0.36, 5, () => {
    extrudeZY(m, [[-D / 2, 0], [D / 2, 0], [D / 2, Hw], [0, Hw + Hr], [-D / 2, Hw]], -W / 2, W / 2, M.siding, [0.38, 0.05, 0.04], 10)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.02, Hw, 0.02], 0.004, M.trim, TRIM, { at: [(sx * W) / 2, Hw / 2, (sz * D) / 2] })
    rbox(m, [W + 0.024, 0.034, D + 0.024], 0.006, M.brick, [0.24, 0.22, 0.21], { at: [0, 0.017, 0] })
    for (const sz of [-1, 1]) rbox(m, [W + 0.03, 0.014, 0.014], 0.004, M.trim, TRIM, { at: [0, Hw - 0.006, (sz * D) / 2 + 0.004] })
  })

  // window frames go up with the walls; the panes come last and light up
  part(0.28, 0.4, 9, () => {
    for (const sx of [-1, 1]) {
      const f = m.count
      windowUnit(m, 0.084, 0.1)
      m.xform(f, (v) => v, [sx * W * 0.29, Hw * 0.52, front])
    }
    // both gable ends get a pair of windows and a round window under the peak; the back gets a pair too
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const f = m.count
        windowUnit(m, 0.07, 0.09)
        m.xform(f, rotY((sx * Math.PI) / 2), [sx * (W / 2 + 0.002), Hw * 0.52, sz * D * 0.2])
      }
      const g = m.count
      lathe(m, [[0, 0.003], [0.03, 0.003], [0.03, -0.003]], 24, M.window, [1, 0.6, 0.28])
      lathe(m, [[0.03, 0.009], [0.041, 0.009], [0.043, 0.0], [0.041, -0.009], [0.03, -0.009]], 24, M.trim, TRIM)
      m.xform(g, (v) => rotY(Math.PI / 2)(rotX(Math.PI / 2)(v)), [sx * (W / 2 + 0.004), Hw + 0.07, 0])
      const b = m.count
      windowUnit(m, 0.07, 0.09)
      m.xform(b, rotY(Math.PI), [sx * W * 0.27, Hw * 0.52, -front])
    }
    // door, its frame, knob, step, wreath and lamp
    rbox(m, [0.078, 0.148, 0.012], 0.003, M.door, [0.035, 0.11, 0.075], { at: [0, 0.034 + 0.074, front + 0.002] })
    for (let i = 0; i < 2; i++) rbox(m, [0.05, 0.05, 0.004], 0.002, M.door, [0.03, 0.095, 0.065], { at: [0, 0.07 + i * 0.065, front + 0.009] })
    rbox(m, [0.1, 0.012, 0.018], 0.004, M.trim, TRIM, { at: [0, 0.188, front + 0.006] })
    for (const sx of [-1, 1]) rbox(m, [0.012, 0.158, 0.018], 0.004, M.trim, TRIM, { at: [sx * 0.046, 0.034 + 0.078, front + 0.006] })
    sphere(m, 0.0045, M.bauble, [0.85, 0.6, 0.25], [0.026, 0.1, front + 0.011], 6)
    rbox(m, [0.13, 0.03, 0.06], 0.005, M.brick, [0.3, 0.28, 0.26], { at: [0, 0.015, front + 0.03] })
    rbox(m, [0.12, 0.016, 0.052], 0.0075, M.snow, SNOW, { seg: 4, disp: lumpy(0.003), at: [0, 0.033, front + 0.03] })
    const wr: [number, number][] = []
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2
      wr.push([0.02 + Math.cos(a) * 0.0075, Math.sin(a) * 0.0075])
    }
    const wf = m.count
    lathe(m, wr, 20, M.needles, [0.03, 0.11, 0.05])
    m.xform(wf, rotX(Math.PI / 2), [0, 0.15, front + 0.018])
    sphere(m, 0.006, M.bauble, [0.66, 0.03, 0.04], [0, 0.13, front + 0.026], 6)
    rbox(m, [0.004, 0.004, 0.022], 0.001, M.iron, [0.05, 0.05, 0.05], { at: [0.072, 0.168, front + 0.01] })
    sphere(m, 0.0085, M.lamp, [1, 0.72, 0.4], [0.072, 0.156, front + 0.022], 8)
  })
  // the panes come last and light up as they land
  for (let i = 0; i < m.count; i++) if (m.v[i * STRIDE + 9] === M.window) m.v[i * STRIDE + 10] = 0.93 + 0.02 * ((i * 0.618) % 1)
  for (const sx of [-1, 1]) lights.push({ pos: HX([sx * W * 0.29, Hw * 0.5, front + 0.06]), col: [1, 0.55, 0.22], power: 0.036, on: 0.93 })
  for (const sx of [-1, 1]) lights.push({ pos: HX([sx * (W / 2 + 0.06), Hw * 0.5, 0]), col: [1, 0.55, 0.22], power: 0.022, on: 0.94 })
  lights.push({ pos: HX([0, Hw * 0.5, -front - 0.06]), col: [1, 0.55, 0.22], power: 0.018, on: 0.95 })
  lights.push({ pos: HX([0.072, 0.15, front + 0.06]), col: [1, 0.62, 0.3], power: 0.024, on: 0.9 })

  // roof slabs with thick snow, a snow ridge, icicles on the front eave, a chimney
  const L = Math.hypot(D / 2, Hr)
  const pitch = Math.atan2(Hr, D / 2)
  const dvec: V3 = [0, -Hr / L, D / 2 / L]
  const nvec: V3 = [0, D / 2 / L, Hr / L]
  const ridge: V3 = [0, Hw + Hr, 0]
  const along = (s: number, off: number): V3 => [0, ridge[1] + dvec[1] * s + nvec[1] * off, ridge[2] + dvec[2] * s + nvec[2] * off]
  const th = 0.022, st = 0.044
  const sc = (L + ov) / 2
  part(0.38, 0.5, 13, () => {
    for (const side of [0, 1]) {
      const f = m.count
      rbox(m, [W + ov * 2, th, L + ov], 0.004, M.roof, [0.1, 0.08, 0.07], { rot: rotX(pitch), at: along(sc, th / 2) })
      if (side) m.xform(f, rotY(Math.PI))
    }
    const cx = W * 0.26, cz = -D * 0.22, cTop = Hw + Hr + 0.075
    rbox(m, [0.068, 0.2, 0.068], 0.004, M.brick, [0.34, 0.14, 0.1], { at: [cx, cTop - 0.1, cz] })
    rbox(m, [0.086, 0.018, 0.086], 0.004, M.brick, [0.24, 0.22, 0.21], { at: [cx, cTop, cz] })
    lights.push({ pos: HX([cx, cTop + 0.06, cz]), col: [1, 0.5, 0.2], power: 0, on: 2 })
  })
  part(0.5, 0.58, 15, () => {
    for (const side of [0, 1]) {
      const f = m.count
      rbox(m, [W + ov * 2 - 0.01, st, L + ov - 0.004], 0.02, M.snow, SNOW, { seg: 36, disp: lumpy(0.007, 15), rot: rotX(pitch), at: along(sc + 0.006, th + st * 0.4) })
      if (side) m.xform(f, rotY(Math.PI))
    }
    rbox(m, [W + ov * 2 - 0.004, 0.05, 0.056], 0.024, M.snow, SNOW, { seg: 8, disp: lumpy(0.006, 30), at: [0, Hw + Hr + th + 0.012, 0] })
    rbox(m, [0.082, 0.032, 0.082], 0.015, M.snow, SNOW, { seg: 6, disp: lumpy(0.005, 60), at: [W * 0.26, Hw + Hr + 0.075 + 0.022, -D * 0.22] })
    const r = rng(21)
    const eave = along(L + ov - 0.006, 0.002)
    for (let i = 0; i < 17; i++) {
      const x = -W / 2 - ov + 0.025 + (i / 16) * (W + ov * 2 - 0.05) + (r() - 0.5) * 0.01
      const len = 0.01 + r() * r() * 0.05
      lathe(m, [[0.003, 0.004], [0.005, 0], [0.0035, -len * 0.3], [0.0004, -len]], 6, M.ice, [0.86, 0.92, 1], { at: [x, eave[1], eave[2]] })
    }
  })

  // drifts banked against the walls
  part(0.16, 0.24, 32, () => {
    const dr = rng(31)
    const spots: [V3, number][] = [
      [[W * 0.36, 0.008, front + 0.035], 0], [[-W * 0.4, 0.008, front + 0.03], 0], [[W / 2 + 0.035, 0.008, -D * 0.25], 1],
      [[-W / 2 - 0.035, 0.008, D * 0.1], 1], [[0.05, 0.008, -D / 2 - 0.035], 0], [[-W / 2 - 0.03, 0.008, -D * 0.3], 1],
    ]
    for (const [p, side] of spots) rbox(m, [0.13 + dr() * 0.07, 0.05, 0.07], 0.024, M.snow, SNOW, { seg: 6, disp: lumpy(0.008, 30), at: p, rot: rotY(side ? Math.PI / 2 : 0) })
  })

  // a split-rail fence on the left, capped with snow
  part(0.22, 0.32, 42, () => {
    const fr = rng(41)
    const posts: V3[] = []
    for (let i = 0; i < 6; i++) {
      const x = -0.62 + i * 0.082
      const z = 0.34 + Math.sin(i * 0.7) * 0.03
      posts.push([x, h(x, z), z])
    }
    for (const p of posts) {
      rbox(m, [0.016, 0.085, 0.016], 0.003, M.wood, [0.2, 0.15, 0.11], { at: [p[0], p[1] + 0.03, p[2]], rot: rotY(fr() * 0.3) })
      rbox(m, [0.022, 0.016, 0.022], 0.0075, M.snow, SNOW, { seg: 3, at: [p[0], p[1] + 0.077, p[2]] })
    }
    for (let i = 0; i < posts.length - 1; i++) {
      const a = posts[i], b = posts[i + 1]
      const mid: V3 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]
      const len = Math.hypot(b[0] - a[0], b[2] - a[2])
      const ang = Math.atan2(b[0] - a[0], b[2] - a[2])
      for (const hh of [0.024, 0.054]) rbox(m, [0.008, 0.012, len], 0.002, M.wood, [0.22, 0.16, 0.12], { at: [mid[0], mid[1] + hh, mid[2]], rot: rotY(ang) })
      rbox(m, [0.012, 0.01, len - 0.012], 0.0045, M.snow, SNOW, { seg: 3, at: [mid[0], mid[1] + 0.064, mid[2]], rot: rotY(ang) })
    }
  }, false)

  // a lamp post by the path
  const lp: V3 = [0.12, h(0.12, 0.44), 0.44]
  part(0.3, 0.42, 43, () => {
    lathe(m, [[0.005, 0.27], [0.0055, 0.04], [0.011, 0.02], [0.013, 0]], 10, M.iron, [0.035, 0.035, 0.04], { at: lp })
    for (const sx of [-1, 1]) rbox(m, [0.003, 0.038, 0.003], 0.001, M.iron, [0.035, 0.035, 0.04], { at: [lp[0] + sx * 0.014, lp[1] + 0.29, lp[2] + 0.014] })
    rbox(m, [0.024, 0.032, 0.024], 0.002, M.lamp, [1, 0.72, 0.4], { at: [lp[0], lp[1] + 0.29, lp[2]] })
    lathe(m, [[0.0, 0.02], [0.03, 0.0], [0.026, -0.004]], 12, M.iron, [0.035, 0.035, 0.04], { at: [lp[0], lp[1] + 0.316, lp[2]] })
    rbox(m, [0.042, 0.016, 0.042], 0.008, M.snow, SNOW, { seg: 3, at: [lp[0], lp[1] + 0.335, lp[2]] })
  }, false)
  for (let i = 0; i < m.count; i++) if (m.v[i * STRIDE + 9] === M.lamp) m.v[i * STRIDE + 10] = Math.max(m.v[i * STRIDE + 10], 0.9)
  lights.push({ pos: [lp[0], lp[1] + 0.29, lp[2]], col: [1, 0.66, 0.34], power: 0.03, on: 0.9 })

  // two plain snowy firs behind, then the decorated tree
  fir(m, { at: [-0.5, h(-0.5, -0.4) - 0.02, -0.4], height: 0.34, radius: 0.1, tiers: 8, seed: 51, snowy: 0.6, k0: 0.4, k1: 0.62 })
  fir(m, { at: [0.14, h(0.14, -0.56) - 0.02, -0.56], height: 0.3, radius: 0.09, tiers: 7, seed: 52, snowy: 0.6, k0: 0.42, k1: 0.64 })
  fir(m, { at: [0.33, h(0.33, 0.15) - 0.02, 0.15], height: 0.74, radius: 0.215, tiers: 13, seed: 53, snowy: 0.35, k0: 0.58, k1: 0.92, decorate: { lights, bulb: [1, 0.5, 0.16] } })

  bakeAO(m)
  return { id: "cottage", mesh: m, lights, targets: sampleTargets(m, grains, 77) }
}

// ---------- village ----------
const IRON: V3 = [0.035, 0.035, 0.04]
const BOARD: V3 = [0.72, 0.7, 0.64]
const SLATE: V3 = [0.085, 0.085, 0.095]
/** The spire's slate, a weathered grey a little lighter than the roofs, so its faces never sink into a dark room. */
const SPIRE: V3 = [0.15, 0.155, 0.17]
const LEAD: V3 = [0.2, 0.2, 0.22]
const STONE: V3 = [0.26, 0.25, 0.24]
const GILT: V3 = [0.85, 0.62, 0.25]
/** Leaded glass: mostly amber and gold, with some ruby, a few blues and a green. */
const GLASS: V3[] = [[1, 0.72, 0.34], [1, 0.72, 0.34], [1, 0.62, 0.26], [0.95, 0.3, 0.14], [0.3, 0.42, 1], [1, 0.82, 0.5], [0.45, 0.8, 0.4], [1, 0.66, 0.3]]
/** Stands a lathe (built about +Y) up as a disc or ring facing +z. */
const faceZ = (v: V3): V3 => [v[2], v[0], v[1]]

/** The round head of an arched frame: half a ring of radius R in the x-y plane, facing +z. */
function archHead(m: Mesh, R: number, t: number, d: number, mat: number, col: V3, at: V3) {
  const f = lathe(m, [[R, d], [R + t, d], [R + t, -d], [R, -d], [R, d]], 14, mat, col, { arc: Math.PI })
  m.xform(f, faceZ, at)
}

/** A tall arched window of leaded coloured glass facing +z, centred on the origin. */
function archWindow(m: Mesh, w: number, h: number, seed: number) {
  const r = rng(seed)
  const R = w / 2
  const hs = h - R
  const y0 = -h / 2
  rbox(m, [w, hs, 0.003], 0.001, M.iron, IRON, { seg: 2, at: [0, y0 + hs / 2, -0.0015] })
  const lead = lathe(m, [[0, 0.0015], [R, 0.0015], [R, -0.0015], [0, -0.0015]], 12, M.iron, IRON, { arc: Math.PI })
  m.xform(lead, faceZ, [0, y0 + hs, -0.0015])
  const cols = 2, rows = 4
  const gw = w / cols, gh = hs / rows
  for (let i = 0; i < cols; i++)
    for (let j = 0; j < rows; j++)
      rbox(m, [gw - 0.0024, gh - 0.0024, 0.003], 0.0006, M.window, GLASS[Math.floor(r() * GLASS.length)], { seg: 2, at: [-w / 2 + gw * (i + 0.5), y0 + gh * (j + 0.5), 0.0005] })
  const head = lathe(m, [[0, 0.0015], [R - 0.0018, 0.0015], [R - 0.0018, -0.0015], [0, -0.0015]], 12, M.window, GLASS[0], { arc: Math.PI })
  m.xform(head, faceZ, [0, y0 + hs + 0.0012, 0.0005])
  const t = 0.007
  for (const sx of [-1, 1]) rbox(m, [t, hs, 0.01], 0.002, M.trim, TRIM, { at: [sx * (R + t / 2), y0 + hs / 2, 0.003] })
  archHead(m, R, t, 0.005, M.trim, TRIM, [0, y0 + hs, 0.003])
  rbox(m, [w + 0.022, 0.007, 0.018], 0.0025, M.trim, TRIM, { at: [0, y0 - 0.0035, 0.008] })
  rbox(m, [w + 0.018, 0.011, 0.016], 0.005, M.snow, SNOW, { seg: 3, disp: lumpy(0.002, 120), at: [0, y0 + 0.002, 0.01] })
}

/** A square pyramid with flat, subdivided faces; base centred on the origin at y = 0. */
function pyramid(m: Mesh, half: number, height: number, mat: number, col: V3, seg = 10) {
  const apex: V3 = [0, height, 0]
  const cs: V3[] = [[half, 0, half], [half, 0, -half], [-half, 0, -half], [-half, 0, half]]
  for (let e = 0; e < 4; e++) {
    const a = cs[e], b = cs[(e + 1) % 4]
    const n = norm(cross(sub(b, a), sub(apex, a)))
    const id: number[][] = []
    for (let j = 0; j <= seg; j++) {
      id.push([])
      for (let i = 0; i <= seg - j; i++) {
        const u = i / seg, w = j / seg
        id[j].push(m.vert([a[0] + (b[0] - a[0]) * u + (apex[0] - a[0]) * w, a[1] + (apex[1] - a[1]) * w, a[2] + (b[2] - a[2]) * u + (apex[2] - a[2]) * w], n, col, mat))
      }
    }
    for (let j = 0; j < seg; j++)
      for (let i = 0; i < seg - j; i++) {
        m.tri(id[j][i], id[j][i + 1], id[j + 1][i])
        if (i < seg - j - 1) m.tri(id[j][i + 1], id[j + 1][i + 1], id[j + 1][i])
      }
  }
}

/** Roof slabs on a gable whose ridge runs along x, snow lying thick on both, a snow ridge and icicles on both eaves. */
function gableRoof(m: Mesh, o: { W: number; D: number; Hw: number; Hr: number; ov: number; col: V3; seed: number; th?: number; st?: number; seg?: number; icicles?: number }) {
  const { W, D, Hw, Hr, ov } = o
  const th = o.th ?? 0.016, st = o.st ?? 0.032
  const L = Math.hypot(D / 2, Hr)
  const pitch = Math.atan2(Hr, D / 2)
  const along = (s: number, off: number): V3 => [0, Hw + Hr + (-Hr / L) * s + (D / 2 / L) * off, (D / 2 / L) * s + (Hr / L) * off]
  const sc = (L + ov) / 2
  const slabs = m.count
  for (const side of [0, 1]) {
    const f = m.count
    rbox(m, [W + ov * 2, th, L + ov], 0.003, M.roof, o.col, { rot: rotX(pitch), at: along(sc, th / 2) })
    if (side) m.xform(f, rotY(Math.PI))
  }
  const snow = m.count
  for (const side of [0, 1]) {
    const f = m.count
    rbox(m, [W + ov * 2 - 0.008, st, L + ov - 0.004], Math.min(0.015, st * 0.45), M.snow, SNOW, { seg: o.seg ?? 24, disp: lumpy(0.006, 17), rot: rotX(pitch), at: along(sc + 0.005, th + st * 0.4) })
    if (side) m.xform(f, rotY(Math.PI))
  }
  rbox(m, [W + ov * 2 - 0.004, st * 1.1, st * 1.3], st * 0.5, M.snow, SNOW, { seg: 6, disp: lumpy(0.004, 30), at: [0, Hw + Hr + th + st * 0.28, 0] })
  const r = rng(o.seed)
  const n = o.icicles ?? 10
  for (const sz of [1, -1]) {
    const eave = along(L + ov - 0.006, 0.002)
    for (let i = 0; i < n; i++) {
      if (r() < 0.25) continue
      const x = -W / 2 - ov + 0.02 + (i / (n - 1)) * (W + ov * 2 - 0.04) + (r() - 0.5) * 0.01
      const len = 0.008 + r() * r() * 0.04
      lathe(m, [[0.0028, 0.004], [0.0045, 0], [0.003, -len * 0.3], [0.0004, -len]], 6, M.ice, [0.86, 0.92, 1], { at: [x, eave[1], sz * eave[2]] })
    }
  }
  return { slabs, snow }
}

function wreath(m: Mesh, at: V3, R: number) {
  const ring: [number, number][] = []
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2
    ring.push([R + Math.cos(a) * R * 0.38, Math.sin(a) * R * 0.38])
  }
  const f = m.count
  lathe(m, ring, 18, M.needles, [0.03, 0.11, 0.05])
  m.xform(f, rotX(Math.PI / 2), at)
  sphere(m, R * 0.3, M.bauble, [0.66, 0.03, 0.04], [at[0], at[1] - R, at[2] + R * 0.4], 6)
}

interface HouseOpts { W: number; D: number; Hw: number; Hr: number; wall: V3; door: V3; roof: V3; chimney: boolean; seed: number; k0: number }

/** A small village house in its own frame: front at +z, ground at y = 0, ridge along x. */
function house(m: Mesh, o: HouseOpts) {
  const { W, D, Hw, Hr, k0 } = o
  const front = D / 2 + 0.002
  let f = m.count
  extrudeZY(m, [[-D / 2, 0], [D / 2, 0], [D / 2, Hw], [0, Hw + Hr], [-D / 2, Hw]], -W / 2, W / 2, M.siding, o.wall, 8)
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.016, Hw, 0.016], 0.003, M.trim, TRIM, { at: [(sx * W) / 2, Hw / 2, (sz * D) / 2] })
  rbox(m, [W + 0.02, 0.026, D + 0.02], 0.005, M.brick, STONE, { at: [0, 0.013, 0] })
  for (const sz of [-1, 1]) rbox(m, [W + 0.024, 0.011, 0.011], 0.003, M.trim, TRIM, { at: [0, Hw - 0.005, (sz * D) / 2 + 0.003] })
  m.keys(f, k0, k0 + 0.16, 0.02, o.seed)
  f = m.count
  const ww = 0.048, wh = 0.06, wy = Hw * 0.56
  const place = (build: () => void, rot: (v: V3) => V3, at: V3) => {
    const g = m.count
    build()
    m.xform(g, rot, at)
  }
  for (const sx of [-1, 1]) place(() => windowUnit(m, ww, wh, 0.72), (v) => v, [sx * W * 0.29, wy, front])
  for (const sx of [-1, 1]) place(() => windowUnit(m, ww * 0.9, wh * 0.9, 0.72), rotY((sx * Math.PI) / 2), [sx * (W / 2 + 0.002), wy, 0])
  for (const sx of [-1, 1]) place(() => windowUnit(m, 0.032, 0.04, 0.6), rotY((sx * Math.PI) / 2), [sx * (W / 2 + 0.002), Hw + Hr * 0.36, 0])
  for (const sx of [-1, 1]) place(() => windowUnit(m, ww, wh, 0.72), rotY(Math.PI), [sx * W * 0.24, wy, -front])
  const dh = Hw * 0.6, dw = 0.046
  rbox(m, [dw, dh, 0.01], 0.003, M.door, o.door, { at: [0, 0.026 + dh / 2, front + 0.002] })
  rbox(m, [dw + 0.02, 0.01, 0.014], 0.003, M.trim, TRIM, { at: [0, 0.026 + dh + 0.005, front + 0.005] })
  for (const sx of [-1, 1]) rbox(m, [0.009, dh + 0.004, 0.014], 0.003, M.trim, TRIM, { at: [sx * (dw / 2 + 0.0045), 0.026 + dh / 2, front + 0.005] })
  sphere(m, 0.0033, M.bauble, [0.85, 0.6, 0.25], [dw * 0.3, 0.026 + dh * 0.48, front + 0.009], 6)
  rbox(m, [dw + 0.04, 0.026, 0.044], 0.005, M.brick, [0.3, 0.28, 0.26], { at: [0, 0.013, front + 0.022] })
  rbox(m, [dw + 0.034, 0.012, 0.038], 0.0055, M.snow, SNOW, { seg: 4, disp: lumpy(0.0025), at: [0, 0.027, front + 0.022] })
  wreath(m, [0, 0.026 + dh * 0.74, front + 0.01], 0.012)
  m.keys(f, k0 + 0.1, k0 + 0.24, 0.02, o.seed + 1)
  f = m.count
  const rf = gableRoof(m, { W, D, Hw, Hr, ov: 0.026, col: o.roof, seed: o.seed + 2, st: 0.03, seg: 22, icicles: Math.round(W * 50) })
  m.keys(rf.slabs, k0 + 0.2, k0 + 0.28, 0.02, o.seed + 3, rf.snow)
  m.keys(rf.snow, k0 + 0.28, k0 + 0.34, 0.02, o.seed + 4)
  if (o.chimney) {
    f = m.count
    const cx = W * 0.27, cz = -D * 0.2, top = Hw + Hr + 0.05
    rbox(m, [0.046, 0.14, 0.046], 0.003, M.brick, [0.34, 0.14, 0.1], { at: [cx, top - 0.07, cz] })
    rbox(m, [0.058, 0.014, 0.058], 0.003, M.brick, STONE, { at: [cx, top, cz] })
    rbox(m, [0.056, 0.024, 0.056], 0.011, M.snow, SNOW, { seg: 5, disp: lumpy(0.004, 60), at: [cx, top + 0.016, cz] })
    m.keys(f, k0 + 0.22, k0 + 0.34, 0.02, o.seed + 5)
  }
  return { wy, front }
}

/** A gas lamp on an iron post, its glass lit, its cap under snow. */
function lampPost(m: Mesh, lp: V3) {
  lathe(m, [[0.005, 0.27], [0.0055, 0.04], [0.011, 0.02], [0.013, 0]], 10, M.iron, IRON, { at: lp })
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.003, 0.034, 0.003], 0.001, M.iron, IRON, { at: [lp[0] + sx * 0.013, lp[1] + 0.29, lp[2] + sz * 0.013] })
  rbox(m, [0.022, 0.03, 0.022], 0.002, M.lamp, [1, 0.78, 0.5], { at: [lp[0], lp[1] + 0.29, lp[2]] })
  lathe(m, [[0.0, 0.02], [0.03, 0.0], [0.026, -0.004]], 12, M.iron, IRON, { at: [lp[0], lp[1] + 0.314, lp[2]] })
  rbox(m, [0.042, 0.016, 0.042], 0.008, M.snow, SNOW, { seg: 3, at: [lp[0], lp[1] + 0.333, lp[2]] })
}

/** A small iron lantern set down in the snow: lit glass between corner posts, a pyramid cap, snow on top. */
function lantern(m: Mesh, at: V3, ry: number) {
  const f = m.count, GLOW: V3 = [0.3, 0.11, 0.02]
  rbox(m, [0.018, 0.003, 0.018], 0.001, M.iron, IRON, { at: [0, 0.0015, 0] })
  rbox(m, [0.012, 0.017, 0.012], 0.0015, M.lamp, GLOW, { at: [0, 0.0115, 0] })
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.0024, 0.019, 0.0024], 0.0007, M.iron, IRON, { at: [sx * 0.0068, 0.0115, sz * 0.0068] })
  lathe(m, [[0.0, 0.008], [0.0128, 0.0], [0.0112, -0.0016]], 4, M.iron, IRON, { at: [0, 0.0222, 0], rot: rotY(Math.PI / 4) })
  rbox(m, [0.012, 0.0045, 0.012], 0.002, M.snow, SNOW, { seg: 2, at: [0, 0.0262, 0] })
  m.xform(f, rotY(ry), at)
}

/** A slatted park bench with snow on its seat, facing +z. */
function bench(m: Mesh) {
  const W = 0.1, wood: V3 = [0.22, 0.12, 0.06]
  for (let i = 0; i < 3; i++) rbox(m, [W, 0.004, 0.009], 0.0015, M.wood, wood, { at: [0, 0.032, -0.011 + i * 0.011] })
  for (let i = 0; i < 2; i++) rbox(m, [W, 0.009, 0.004], 0.0015, M.wood, wood, { rot: rotX(-0.2), at: [0, 0.05 + i * 0.013, -0.021 - i * 0.0026] })
  for (const sx of [-1, 1]) {
    rbox(m, [0.004, 0.032, 0.03], 0.0015, M.iron, IRON, { at: [sx * W * 0.4, 0.016, -0.002] })
    rbox(m, [0.004, 0.04, 0.004], 0.0015, M.iron, IRON, { rot: rotX(-0.2), at: [sx * W * 0.4, 0.052, -0.022] })
  }
  rbox(m, [W - 0.006, 0.008, 0.03], 0.0038, M.snow, SNOW, { seg: 4, disp: lumpy(0.002, 90), at: [0, 0.037, 0] })
  rbox(m, [W - 0.01, 0.006, 0.006], 0.0028, M.snow, SNOW, { seg: 3, at: [0, 0.072, -0.026] })
}

/**
 * A white clapboard church in its own frame (ground at y = 0): a nave along x with tall leaded
 * windows down both sides and a rose window in its far gable, and at its +x end a tower with a
 * lit fanlight over the door, clocks, an open belfry with a bell and a lamp, and a slate spire.
 */
function church(m: Mesh, X: (p: V3) => V3, lights: SceneLight[]) {
  const NL = 0.34, ND = 0.19, NH = 0.19, NR = 0.11
  const T = 0.118, tx = NL / 2 + T / 2 - 0.014, TH = 0.33
  const by = TH + 0.008, bh = 0.1
  const keyed = (k0: number, k1: number, seed: number, build: () => void) => {
    const f = m.count
    build()
    m.keys(f, k0, k1, 0.02, seed, m.count)
  }
  const place = (build: () => void, rot: (v: V3) => V3, at: V3) => {
    const g = m.count
    build()
    m.xform(g, rot, at)
  }
  keyed(0.15, 0.34, 61, () => {
    extrudeZY(m, [[-ND / 2, 0], [ND / 2, 0], [ND / 2, NH], [0, NH + NR], [-ND / 2, NH]], -NL / 2, NL / 2, M.siding, BOARD, 10)
    for (const sz of [-1, 1]) rbox(m, [0.02, NH, 0.02], 0.004, M.trim, TRIM, { at: [-NL / 2, NH / 2, (sz * ND) / 2] })
    rbox(m, [NL + 0.024, 0.03, ND + 0.024], 0.006, M.brick, STONE, { at: [0, 0.015, 0] })
    for (const sz of [-1, 1]) rbox(m, [NL + 0.03, 0.013, 0.013], 0.004, M.trim, TRIM, { at: [0, NH - 0.006, (sz * ND) / 2 + 0.004] })
  })
  keyed(0.24, 0.38, 62, () => {
    for (const sz of [-1, 1])
      for (let i = 0; i < 3; i++)
        place(() => archWindow(m, 0.046, 0.12, 70 + i + (sz > 0 ? 0 : 5)), rotY(sz > 0 ? 0 : Math.PI), [-NL / 2 + (NL * (i + 0.5)) / 3 - 0.014, NH * 0.5, sz * (ND / 2 + 0.002)])
    place(
      () => {
        const gold = GLASS[0], ruby = GLASS[3], blue = GLASS[4]
        lathe(m, [[0, 0.003], [0.011, 0.003], [0.012, 0.003], [0.022, 0.003], [0.023, 0.003], [0.034, 0.003], [0.034, -0.003]], 24, M.window, (i) => (i < 2 ? gold : i < 4 ? ruby : blue))
        for (let k = 0; k < 4; k++) rbox(m, [0.068, 0.008, 0.0022], 0.0008, M.iron, IRON, { rot: rotY((k * Math.PI) / 4) })
        lathe(m, [[0.034, 0.008], [0.044, 0.008], [0.046, 0], [0.044, -0.008], [0.034, -0.008]], 24, M.trim, TRIM)
      },
      (v) => rotY(Math.PI / 2)(rotX(Math.PI / 2)(v)),
      [-NL / 2 - 0.004, NH + 0.046, 0],
    )
  })
  const rf = gableRoof(m, { W: NL, D: ND, Hw: NH, Hr: NR, ov: 0.026, col: SLATE, seed: 63, st: 0.026, seg: 28, icicles: 16 })
  m.keys(rf.slabs, 0.36, 0.46, 0.02, 64, rf.snow)
  m.keys(rf.snow, 0.46, 0.54, 0.02, 65)
  keyed(0.17, 0.5, 66, () => {
    rbox(m, [T, TH, T], 0.004, M.siding, BOARD, { at: [tx, TH / 2, 0], seg: 12 })
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.018, TH, 0.018], 0.004, M.trim, TRIM, { at: [tx + (sx * T) / 2, TH / 2, (sz * T) / 2] })
    rbox(m, [T + 0.03, 0.016, T + 0.03], 0.005, M.trim, TRIM, { at: [tx, TH, 0] })
    rbox(m, [T + 0.014, 0.01, T + 0.014], 0.003, M.trim, TRIM, { at: [tx, TH * 0.58, 0] })
    rbox(m, [T + 0.02, 0.03, T + 0.02], 0.006, M.brick, STONE, { at: [tx, 0.015, 0] })
  })
  keyed(0.3, 0.5, 67, () => {
    // the west door, under a lit fanlight, with a wreath; a step swept of snow
    place(
      () => {
        const dh = 0.11, dw = 0.058, y0 = 0.03
        rbox(m, [dw, dh, 0.012], 0.003, M.door, [0.3, 0.05, 0.04], { at: [0, y0 + dh / 2, 0] })
        rbox(m, [0.003, dh, 0.004], 0.001, M.door, [0.18, 0.03, 0.025], { at: [0, y0 + dh / 2, 0.007] })
        const fan = lathe(m, [[0, 0.003], [dw / 2, 0.003], [dw / 2, -0.003], [0, -0.003]], 12, M.window, [1, 0.72, 0.36], { arc: Math.PI })
        m.xform(fan, faceZ, [0, y0 + dh + 0.002, 0])
        for (const sx of [-1, 1]) rbox(m, [0.01, dh + 0.004, 0.016], 0.003, M.trim, TRIM, { at: [sx * (dw / 2 + 0.005), y0 + dh / 2, 0.003] })
        archHead(m, dw / 2, 0.01, 0.008, M.trim, TRIM, [0, y0 + dh + 0.002, 0.003])
        wreath(m, [0, y0 + dh * 0.66, 0.012], 0.013)
        rbox(m, [dw + 0.05, 0.03, 0.05], 0.005, M.brick, [0.3, 0.28, 0.26], { at: [0, 0.015, 0.024] })
        rbox(m, [dw + 0.044, 0.012, 0.012], 0.0055, M.snow, SNOW, { seg: 4, disp: lumpy(0.0025), at: [0, 0.03, 0.042] })
      },
      rotY(Math.PI / 2),
      [tx + T / 2 + 0.002, 0, 0],
    )
    // a small arched window above the door, and clocks on the three faces clear of the nave roof
    place(() => archWindow(m, 0.034, 0.07, 79), rotY(Math.PI / 2), [tx + T / 2 + 0.002, TH * 0.44, 0])
    for (let k = 0; k < 3; k++) {
      const dir: V3 = [[0, 0, 1], [1, 0, 0], [0, 0, -1]][k] as V3
      place(
        () => {
          lathe(m, [[0, 0.002], [0.027, 0.002], [0.027, -0.002]], 24, M.window, [1, 0.94, 0.8])
          lathe(m, [[0.027, 0.0045], [0.032, 0.0045], [0.0335, 0], [0.032, -0.0045], [0.027, -0.0045]], 24, M.iron, IRON)
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2
            rbox(m, [0.004, 0.0016, 0.002], 0.0006, M.iron, IRON, { rot: rotY(a), at: [Math.cos(a) * 0.022, 0.0026, -Math.sin(a) * 0.022] })
          }
          // five to midnight
          rbox(m, [0.019, 0.0016, 0.0024], 0.0007, M.iron, IRON, { rot: rotY(Math.PI / 6), at: [0.866 * 0.0085, 0.0034, -0.5 * 0.0085] })
          rbox(m, [0.013, 0.0016, 0.003], 0.0008, M.iron, IRON, { rot: rotY(0.044), at: [0.0057, 0.0042, -0.00025] })
        },
        (v) => rotY(Math.atan2(dir[0], dir[2]))(faceZ(v)),
        [tx + dir[0] * (T / 2 + 0.003), TH - 0.062, dir[2] * (T / 2 + 0.003)],
      )
    }
  })
  keyed(0.5, 0.6, 68, () => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) rbox(m, [0.02, bh, 0.02], 0.004, M.trim, TRIM, { at: [tx + sx * (T / 2 - 0.012), by + bh / 2, sz * (T / 2 - 0.012)] })
    const R = (T - 0.044) / 2
    for (let k = 0; k < 4; k++) {
      const a = (k * Math.PI) / 2
      place(() => archHead(m, R, 0.009, 0.006, M.trim, TRIM, [0, 0, 0]), rotY(a), [tx + Math.sin(a) * (T / 2 - 0.012), by + bh - R - 0.012, Math.cos(a) * (T / 2 - 0.012)])
    }
    rbox(m, [T - 0.006, 0.012, T - 0.006], 0.003, M.trim, TRIM, { at: [tx, by + 0.006, 0] })
    rbox(m, [T + 0.026, 0.014, T + 0.026], 0.005, M.trim, TRIM, { at: [tx, by + bh + 0.007, 0] })
    lathe(m, [[0, 0.03], [0.009, 0.029], [0.012, 0.022], [0.014, 0.01], [0.019, 0.0], [0.0185, -0.003]], 16, M.bauble, [0.62, 0.42, 0.16], { at: [tx, by + 0.03, 0] })
    rbox(m, [0.006, 0.006, T - 0.03], 0.002, M.wood, [0.2, 0.13, 0.08], { at: [tx, by + 0.064, 0] })
  })
  keyed(0.9, 0.92, 69, () => sphere(m, 0.0075, M.lamp, [1, 0.78, 0.46], [tx, by + 0.078, 0], 8))
  const sy = by + bh + 0.014
  const SH = 0.3, sh = T / 2 - 0.006, BAND = 0.4
  // the outward horizontal of each face, and the angle its normal leans out from straight up
  const faceDir = (k: number): V3 => [Math.sin((k * Math.PI) / 2), 0, Math.cos((k * Math.PI) / 2)]
  const fe = Math.atan2(SH, sh)
  keyed(0.6, 0.78, 70, () => {
    place(() => pyramid(m, sh, SH, M.roof, SPIRE, 12), (v) => v, [tx, sy, 0])
    // a band of lead flashing part way up, which holds a ledge of snow
    const w = sh * (1 - BAND) + 0.002
    for (let k = 0; k < 4; k++) {
      const d = faceDir(k)
      rbox(m, [w * 2 + 0.006, 0.007, 0.007], 0.0022, M.trim, LEAD, { rot: rotY((k * Math.PI) / 2), at: [tx + d[0] * w, sy + SH * BAND, d[2] * w] })
    }
    sphere(m, 0.0075, M.bauble, GILT, [tx, sy + 0.302, 0], 8)
    lathe(m, [[0, 0.05], [0.0016, 0.0], [0.0026, -0.004]], 6, M.bauble, GILT, { at: [tx, sy + 0.308, 0] })
  })
  keyed(0.74, 0.86, 72, () => {
    // Snow caught along the four hips, on the band and in patches on the slates. The hips are the
    // spire's outline from every side, so snow there keeps it standing out against a dark room.
    const e = Math.atan2(SH, sh * Math.SQRT2)
    const L = Math.hypot(SH, sh * Math.SQRT2)
    const r = rng(73)
    for (let k = 0; k < 4; k++) {
      const phi = Math.PI / 4 + (k * Math.PI) / 2
      const rot = compose(rotX(e), rotY(phi))
      const across = rot([1, 0, 0])
      const n = 10
      for (let i = 0; i < n - 1; i++) {
        if (r() < 0.05 || (i === n - 2 && r() < 0.5)) continue
        const s = (i + 0.5) / n
        const w = mix(0.011, 0.004, s) * (0.6 + r() * 0.8)
        const t = w * (0.5 + r() * 0.3)
        const len = (L / n) * (0.95 + r() * 0.45)
        const rad = (1 - s) * sh * Math.SQRT2
        const out = t * 0.05
        const side = (r() - 0.5) * w * 0.5
        const at: V3 = [tx + Math.sin(phi) * (rad + Math.sin(e) * out) + across[0] * side, sy + s * SH + Math.cos(e) * out, Math.cos(phi) * (rad + Math.sin(e) * out) + across[2] * side]
        rbox(m, [w, t, len], t * 0.48, M.snow, SNOW, { seg: 5, disp: lumpy(0.0014, 160), rot, at })
      }
    }
    for (let k = 0; k < 4; k++) {
      const d = faceDir(k)
      const tan: V3 = [d[2], 0, -d[0]]
      const rot = compose(rotX(fe), rotY((k * Math.PI) / 2))
      const nf: V3 = [d[0] * Math.sin(fe), Math.cos(fe), d[2] * Math.sin(fe)]
      // the band's ledge, broken where the snow has slid off
      const wb = sh * (1 - BAND) + 0.003
      let u = -wb - 0.002
      while (u < wb) {
        const len = 0.014 + r() * 0.03
        const gap = r() < 0.35 ? 0.006 + r() * 0.01 : 0
        const l = Math.min(len, wb + 0.003 - u)
        const c = u + l / 2
        rbox(m, [l, 0.005 + r() * 0.002, 0.008], 0.0024, M.snow, SNOW, { seg: 4, disp: lumpy(0.0012, 140), rot: rotY((k * Math.PI) / 2), at: [tx + d[0] * (wb + 0.001) + tan[0] * c, sy + SH * BAND + 0.005, d[2] * (wb + 0.001) + tan[2] * c] })
        u += len + gap
      }
      // drifts banked against the slates just above the eave and the band, where the snow can rest
      for (let j = 0; j < 4; j++) {
        const s = (j < 2 ? 0.012 : BAND + 0.014) + r() * 0.02
        const half = sh * (1 - s)
        const lat = (j % 2 ? 1 : -1) * (0.15 + r() * 0.5) * half
        const pw = (0.012 + r() * 0.014) * (1 - s * 0.6), pl = 0.006 + r() * 0.006, pt = 0.0035
        const at: V3 = [tx + d[0] * half + tan[0] * lat + nf[0] * pt * 0.15, sy + s * SH + nf[1] * pt * 0.15, d[2] * half + tan[2] * lat + nf[2] * pt * 0.15]
        rbox(m, [pw, pt, pl], pt * 0.48, M.snow, SNOW, { seg: 6, disp: blob(pw, pl), rot, at })
      }
    }
  })
  keyed(0.56, 0.66, 71, () => {
    rbox(m, [T + 0.02, 0.014, T + 0.02], 0.0065, M.snow, SNOW, { seg: 6, disp: lumpy(0.003, 60), at: [tx, by + bh + 0.019, 0] })
    rbox(m, [T + 0.026, 0.012, T + 0.026], 0.0055, M.snow, SNOW, { seg: 6, disp: lumpy(0.003, 60), at: [tx, TH + 0.012, 0] })
  })
  lights.push({ pos: X([-0.014, NH * 0.5, ND / 2 + 0.06]), col: [1, 0.6, 0.28], power: 0.03, on: 0.93 })
  lights.push({ pos: X([-0.014, NH * 0.5, -ND / 2 - 0.06]), col: [1, 0.6, 0.28], power: 0.016, on: 0.94 })
  lights.push({ pos: X([tx, by + 0.05, 0]), col: [1, 0.72, 0.4], power: 0.022, on: 0.92 })
  lights.push({ pos: X([tx + T / 2 + 0.06, 0.1, 0]), col: [1, 0.62, 0.3], power: 0.01, on: 0.93 })
}

/** Flips the triangles added since index t0 if their first one faces down, so a flat sheet's normals point up. */
function faceUp(m: Mesh, t0: number) {
  const P = (i: number): V3 => [m.v[i * STRIDE], m.v[i * STRIDE + 1], m.v[i * STRIDE + 2]]
  const a = P(m.idx[t0]), b = P(m.idx[t0 + 1]), c = P(m.idx[t0 + 2])
  if (cross(sub(b, a), sub(c, a))[1] >= 0) return
  for (let t = t0; t < m.idx.length; t += 3) {
    const x = m.idx[t + 1]
    m.idx[t + 1] = m.idx[t + 2]
    m.idx[t + 2] = x
  }
}

const SKIN: V3 = [0.8, 0.6, 0.48]

/**
 * A skater in their own frame: gliding towards -x, blades on y = 0, about .08 tall. Iron blades under
 * white boots, dark legs with the free one pushed back, a coat flared at the hem, a scarf whose end
 * streams behind, a knitted hat with a bobble, and arms held out for balance.
 */
function skater(m: Mesh, o: { coat: V3; scarf: V3; hat: V3; legs: V3; glide: number; scale: number }) {
  const from = m.count
  const BOOT: V3 = [0.86, 0.84, 0.8]
  const lean = (y: number) => -(y - 0.03) * 0.16
  for (const sz of [-1, 1]) {
    const back = sz > 0 ? o.glide : 0
    // the standing foot under the hips, the free one pushed back and lifted with its toe down
    const foot: V3 = [0.002 + back * 0.03, back * 0.011, sz * 0.0058]
    const tilt = rotZ(back * 0.5)
    const top = tilt([0.0005, 0.0115, 0])
    const knee: V3 = [mix(-0.004, 0.012, back), 0.02 + back * 0.003, sz * 0.0056]
    const hip: V3 = [lean(0.036) + 0.002, 0.036, sz * 0.0046]
    tube(m, curve([hip, knee, [foot[0] + top[0], foot[1] + top[1], foot[2]]], 3), along([0.0047, 0.0036, 0.0029], 3), 8, M.paint, () => o.legs)
    const b = m.count
    rbox(m, [0.016, 0.012, 0.0074], 0.0032, M.paint, BOOT, { at: [-0.002, 0.0078, 0] })
    rbox(m, [0.026, 0.0016, 0.0011], 0.0005, M.iron, IRON, { at: [-0.002, 0.0009, 0] })
    m.xform(b, tilt, foot)
  }
  // the coat: flared at the hem, nipped at the waist, leaning into the glide
  const rings: V3[][] = []
  const prof: [number, number, number][] = [
    [0.027, 0.0108, 0.0118], [0.032, 0.0092, 0.0102], [0.038, 0.0074, 0.0084], [0.044, 0.0062, 0.0073],
    [0.05, 0.0068, 0.0084], [0.055, 0.0064, 0.0089], [0.0585, 0.0045, 0.0062], [0.0608, 0.0026, 0.003],
  ]
  for (const [y, rx, rz] of prof) {
    const ring: V3[] = []
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2
      ring.push([lean(y) + Math.cos(a) * rx, y, Math.sin(a) * rz])
    }
    rings.push(ring)
  }
  loft(m, rings, M.paint, () => o.coat)
  // arms out for balance, in mittens
  for (const sz of [-1, 1]) {
    const arm = curve([[lean(0.055), 0.0555, sz * 0.008], [lean(0.052) - 0.001, 0.0515, sz * 0.018], [lean(0.048) - 0.004, 0.047, sz * 0.027]], 3)
    tube(m, arm, along([0.0029, 0.0025, 0.0021], 3), 7, M.paint, () => o.coat)
    sphere(m, 0.0027, M.paint, o.scarf, [lean(0.048) - 0.0045, 0.0465, sz * 0.0295], 6)
  }
  // the scarf round the neck, its end streaming back
  const loop: V3[] = []
  for (let i = 0; i <= 12; i++) {
    const a = (i / 12) * Math.PI * 2
    loop.push([lean(0.06) + Math.cos(a) * 0.0036, 0.0598, Math.sin(a) * 0.0038])
  }
  tube(m, loop, loop.map(() => 0.0017), 6, M.paint, () => o.scarf)
  tube(m, curve([[lean(0.06) + 0.0035, 0.0596, 0.0015], [0.011, 0.0575, 0.003], [0.02, 0.0552, 0.0015], [0.027, 0.0545, 0.0035]], 3), along([0.0016, 0.0015, 0.0014, 0.0012], 3), 6, M.paint, () => o.scarf, 0.45)
  // head, hat and bobble
  const hx = lean(0.068)
  sphere(m, 0.0062, M.paint, SKIN, [hx, 0.0675, 0], 8)
  lathe(m, [[0, 0.0079], [0.0032, 0.0072], [0.0056, 0.0052], [0.0067, 0.0026], [0.0069, 0], [0.0062, -0.0004]], 12, M.paint, o.hat, { at: [hx + 0.0004, 0.069, 0] })
  sphere(m, 0.0023, M.paint, o.hat, [hx + 0.0004, 0.0775, 0], 6)
  if (o.scale !== 1) m.xform(from, (v) => [v[0] * o.scale, v[1] * o.scale, v[2] * o.scale])
  smoothNormals(m, from)
  return from
}

export function village(grains: number): Scene {
  const m = new Mesh()
  const lights: SceneLight[] = []
  const h0: Height = (x, z) => {
    const r = Math.hypot(x, z)
    return GROUND_Y + 0.028 * (1 - (r / 0.8) ** 2) + 0.024 * (fbm(x * 3 + 7.3, z * 3 + 1.9) - 0.5)
  }
  // The pond lies in front of the church, as seen from the village's best side (yaw -0.45). It is an
  // ellipse in that view's frame: u across the view, v towards the viewer.
  const cy = Math.cos(0.45), sy = Math.sin(0.45)
  const fromUV = (u: number, v: number): [number, number] => [cy * u + sy * v, -sy * u + cy * v]
  const PU = -0.14, PV = 0.33, PA = 0.36, PB = 0.27
  const pe = (x: number, z: number) => Math.hypot((cy * x - sy * z - PU) / PA, (sy * x + cy * z - PV) / PB)
  const rim = (e: number, a: number) => fromUV(PU + PA * e * Math.cos(a), PV + PB * e * Math.sin(a))
  let ICE_Y = 0
  for (let i = 0; i < 64; i++) ICE_Y += h0(...rim(1, (i / 64) * Math.PI * 2)) / 64
  ICE_Y -= 0.004
  // the ground flattens towards the pond and dips into a basin under the ice
  const h: Height = (x, z) => {
    const e = pe(x, z)
    return mix(ICE_Y - 0.012, mix(ICE_Y + 0.003, h0(x, z), smoothstep(1.15, 1.9, e)), smoothstep(1, 1.08, e))
  }
  // lowest towards the village's best side, so the square and the pond show over it
  ground(m, h, 0, 0.14, 7, 0.45)

  // the bank: snow heaped round the ice, its lip low at the front so the ice shows over it from there
  {
    const f = m.count, t0 = m.idx.length
    const NA = 192, NE = 14
    for (let i = 0; i <= NE; i++) {
      const e = 0.965 + (1.32 - 0.965) * (i / NE)
      for (let s = 0; s <= NA; s++) {
        const a = (s / NA) * Math.PI * 2
        const [x, z] = rim(e, a)
        const lip = 0.0075 - 0.004 * Math.max(0, Math.sin(a)) ** 1.5
        const lump = 0.0024 * (fbm(x * 42 + 3.1, z * 42 + 8.7) - 0.5) * Math.sin(Math.PI * (i / NE))
        const y = e < 1.07 ? ICE_Y - 0.004 + (lip + 0.004) * smoothstep(0.965, 1.07, e) : mix(ICE_Y + lip, h(x, z) - 0.0015, smoothstep(1.07, 1.32, e))
        m.vert([x, y + lump, z], [0, 1, 0], SNOW, M.snow)
      }
    }
    for (let i = 0; i < NE; i++)
      for (let s = 0; s < NA; s++) {
        const a = f + i * (NA + 1) + s, b = a + NA + 1
        m.tri(a, a + 1, b)
        m.tri(a + 1, b + 1, b)
      }
    faceUp(m, t0)
    smoothNormals(m, f)
    const r = rng(17)
    setKeys(m, f, m.count, (p) => 0.14 * Math.min(1, Math.hypot(p[0], p[2]) / 0.8) + (r() - 0.5) * 0.01)
  }
  const groundEnd = m.idx.length

  // the church, turned so its tower and long side both face the square
  const cr = rotY(-0.42)
  const CT: V3 = [-0.3, h(-0.3, -0.24) - 0.018, -0.24]
  const CX = (p: V3): V3 => {
    const q = cr(p)
    return [q[0] + CT[0], q[1] + CT[1], q[2] + CT[2]]
  }
  {
    const f = m.count
    church(m, CX, lights)
    m.xform(f, cr, CT)
  }
  // a bench on the far bank, facing the ice
  {
    const f = m.count
    bench(m)
    const [x, z] = fromUV(-0.15, -0.045)
    m.xform(f, rotY(0.45), [x, h(x, z) - 0.004, z])
    m.keys(f, 0.2, 0.3, 0.02, 133)
  }
  // iron lanterns along the far bank, low enough to double in the ice. Two of them carry a light inside,
  // as the gas lamps do: a light beside a lantern would wash its glass out to cream
  {
    const f = m.count
    const ps = [-138, -110, -70, -56].map((d) => rim(1.18, (d * Math.PI) / 180))
    ps.forEach(([x, z], i) => lantern(m, [x, h(x, z) - 0.002, z], 0.45 + 0.3 * i))
    m.keys(f, 0.3, 0.36, 0.02, 137)
    for (const i of [1, 2]) {
      const [x, z] = ps[i]
      lights.push({ pos: [x, h(x, z) + 0.0095, z], col: [1, 0.62, 0.3], power: 0.009, on: 0.9, flicker: 0.12 })
    }
  }
  // two skaters on the ice, gliding opposite ways and turned a little towards the front
  for (const [u, v, dir, o] of [
    [-0.37, 0.42, 1, { coat: [0.45, 0.06, 0.05], scarf: [0.86, 0.8, 0.68], hat: [0.86, 0.8, 0.68], legs: [0.05, 0.05, 0.06], glide: 1, scale: 1.25 }],
    [0.05, 0.27, -1, { coat: [0.06, 0.2, 0.13], scarf: [0.62, 0.07, 0.06], hat: [0.62, 0.07, 0.06], legs: [0.05, 0.06, 0.12], glide: 0.35, scale: 1.02 }],
  ] as const) {
    const f = skater(m, { ...o, coat: [...o.coat], scarf: [...o.scarf], hat: [...o.hat], legs: [...o.legs] })
    const t = (25 * Math.PI) / 180
    const [dx, dz] = fromUV(dir * Math.cos(t), Math.sin(t))
    const [x, z] = fromUV(u, v)
    m.xform(f, rotY(Math.atan2(dz, -dx)), [x, ICE_Y, z])
    m.keys(f, 0.32, 0.5, 0.02, 139 + dir)
  }
  // the village tree, hung with warm white lights, on the near bank, where its lights double in the ice
  fir(m, { at: [0.25, h(0.25, 0.02) - 0.02, 0.02], height: 0.32, radius: 0.095, tiers: 8, seed: 145, snowy: 0.4, k0: 0.5, k1: 0.86, decorate: { lights, bulb: [1, 0.8, 0.52], nbulb: 40, power: 0.4, star: [1, 0.86, 0.56] } })

  // houses round the square
  const homes: [number, number, number, HouseOpts][] = [
    [0.37, -0.39, -0.5, { W: 0.22, D: 0.16, Hw: 0.15, Hr: 0.1, wall: [0.15, 0.25, 0.42], door: [0.45, 0.06, 0.05], roof: [0.1, 0.08, 0.07], chimney: true, seed: 101, k0: 0.18 }],
    [0.57, -0.02, -1.15, { W: 0.18, D: 0.15, Hw: 0.17, Hr: 0.11, wall: [0.5, 0.33, 0.12], door: [0.05, 0.16, 0.1], roof: [0.12, 0.09, 0.08], chimney: false, seed: 111, k0: 0.2 }],
    [-0.6, 0.1, 1.15, { W: 0.18, D: 0.14, Hw: 0.13, Hr: 0.095, wall: [0.42, 0.09, 0.06], door: [0.06, 0.16, 0.1], roof: [0.1, 0.08, 0.07], chimney: true, seed: 121, k0: 0.22 }],
  ]
  for (const [x, z, ry, o] of homes) {
    const f = m.count
    const hw = house(m, o)
    const at: V3 = [x, h(x, z) - 0.016, z]
    const rot = rotY(ry)
    m.xform(f, rot, at)
    const p = rot([0, hw.wy, hw.front + 0.1])
    lights.push({ pos: [p[0] + at[0], p[1] + at[1], p[2] + at[2]], col: [1, 0.55, 0.22], power: 0.018, on: 0.93 })
  }

  // gas lamps by the pond
  for (const [x, z] of [[-0.345, 0.666], [0.43, 0.27]] as const) {
    const lp: V3 = [x, h(x, z) - 0.004, z]
    const f = m.count
    lampPost(m, lp)
    m.keys(f, 0.3, 0.42, 0.02, 131)
    lights.push({ pos: [lp[0], lp[1] + 0.29, lp[2]], col: [1, 0.7, 0.4], power: 0.026, on: 0.9 })
  }

  // plain firs at the edges
  fir(m, { at: [-0.58, h(-0.58, -0.29) - 0.02, -0.29], height: 0.34, radius: 0.1, tiers: 8, seed: 141, snowy: 0.65, k0: 0.36, k1: 0.6 })
  fir(m, { at: [0.08, h(0.08, -0.62) - 0.02, -0.62], height: 0.38, radius: 0.1, tiers: 8, seed: 142, snowy: 0.65, k0: 0.38, k1: 0.62 })
  fir(m, { at: [0.58, h(0.58, -0.3) - 0.02, -0.3], height: 0.44, radius: 0.075, tiers: 9, seed: 143, snowy: 0.65, k0: 0.4, k1: 0.62 })
  fir(m, { at: [-0.4, h(-0.4, 0.46) - 0.02, 0.46], height: 0.22, radius: 0.07, tiers: 6, seed: 144, snowy: 0.65, k0: 0.32, k1: 0.52 })

  for (let i = 0; i < m.count; i++) {
    const o = i * STRIDE
    if (m.v[o + 9] === M.window) m.v[o + 10] = 0.92 + 0.03 * ((i * 0.618) % 1)
    if (m.v[o + 9] === M.lamp) m.v[o + 10] = Math.max(m.v[o + 10], 0.9)
  }

  // the ice, last, so it can be drawn on its own: a flat disc a little under the bank, carrying how far
  // out each point lies (1 at the shore) for the shader's frost
  const start = m.idx.length
  const outline: number[] = []
  {
    const f = m.count, NR = 8, NA = 96
    const ICE: V3 = [0.55, 0.66, 0.78]
    const [cx, cz] = fromUV(PU, PV)
    m.vert([cx, ICE_Y, cz], [0, 1, 0], ICE, M.pond)
    for (let i = 1; i <= NR; i++)
      for (let s = 0; s < NA; s++) {
        const e = (1.03 * i) / NR
        const [x, z] = rim(e, (s / NA) * Math.PI * 2)
        m.v[m.vert([x, ICE_Y, z], [0, 1, 0], ICE, M.pond) * STRIDE + 12] = e
        if (i === NR) outline.push(x, z)
      }
    const ring = (i: number, s: number) => f + 1 + (i - 1) * NA + (s % NA)
    for (let s = 0; s < NA; s++) m.tri(f, ring(1, s + 1), ring(1, s))
    for (let i = 1; i < NR; i++)
      for (let s = 0; s < NA; s++) {
        m.tri(ring(i, s), ring(i, s + 1), ring(i + 1, s))
        m.tri(ring(i, s + 1), ring(i + 1, s + 1), ring(i + 1, s))
      }
    faceUp(m, start)
    const r = rng(19)
    setKeys(m, f, m.count, (p) => 0.05 + 0.02 * pe(p[0], p[2]) + (r() - 0.5) * 0.01)
  }
  bakeAO(m)
  return { id: "village", mesh: m, lights, targets: sampleTargets(m, grains, 78), pond: { y: ICE_Y, groundEnd, start, outline } }
}

// ---------- grove ----------
const COAT: V3 = [0.25, 0.14, 0.07]
const BELLY: V3 = [0.62, 0.52, 0.4]
const HOOF: V3 = [0.045, 0.035, 0.03]
const ANTLER: V3 = [0.55, 0.46, 0.33]
const BARK: V3 = [0.16, 0.1, 0.065]

/** Flips the triangles added since index t0 if they enclose negative volume, so normals face out. */
function orient(m: Mesh, t0: number) {
  const P = (i: number): V3 => [m.v[i * STRIDE], m.v[i * STRIDE + 1], m.v[i * STRIDE + 2]]
  const c: V3 = [0, 0, 0]
  let n = 0
  for (let t = t0; t < m.idx.length; t++) {
    const p = P(m.idx[t])
    c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; n++
  }
  if (!n) return
  c[0] /= n; c[1] /= n; c[2] /= n
  let vol = 0
  for (let t = t0; t < m.idx.length; t += 3) {
    const a = sub(P(m.idx[t]), c), b = sub(P(m.idx[t + 1]), c), d = sub(P(m.idx[t + 2]), c)
    vol += v3.dot(a, cross(b, d))
  }
  if (vol >= 0) return
  for (let t = t0; t < m.idx.length; t += 3) {
    const x = m.idx[t + 1]
    m.idx[t + 1] = m.idx[t + 2]
    m.idx[t + 2] = x
  }
}

/** Skins closed rings of equal point count into a capped tube. Normals are left for smoothNormals. */
function loft(m: Mesh, rings: V3[][], mat: number, col: (j: number, p: V3) => V3) {
  const from = m.count
  const t0 = m.idx.length
  const n = rings[0].length
  for (let j = 0; j < rings.length; j++) for (const p of rings[j]) m.vert(p, [0, 1, 0], col(j, p), mat)
  for (let j = 0; j < rings.length - 1; j++)
    for (let i = 0; i < n; i++) {
      const a = from + j * n + i, b = from + j * n + ((i + 1) % n)
      m.tri(a, b, a + n)
      m.tri(b, b + n, a + n)
    }
  for (const j of [0, rings.length - 1]) {
    const ctr = rings[j].reduce<V3>((s, p) => [s[0] + p[0] / n, s[1] + p[1] / n, s[2] + p[2] / n], [0, 0, 0])
    const tip = m.vert(ctr, [0, 1, 0], col(j, ctr), mat)
    for (let i = 0; i < n; i++) {
      const a = from + j * n + i, b = from + j * n + ((i + 1) % n)
      if (j) m.tri(a, b, tip)
      else m.tri(b, a, tip)
    }
  }
  orient(m, t0)
}

/** A tube along a polyline, rings carried along by parallel transport; radii per point. */
function tube(m: Mesh, path: V3[], radii: number[], n: number, mat: number, col: (j: number, p: V3) => V3, flat = 1) {
  const rings: V3[][] = []
  let ref: V3 = [0, 1, 0]
  for (let j = 0; j < path.length; j++) {
    const a = path[Math.max(0, j - 1)], b = path[Math.min(path.length - 1, j + 1)]
    const T = norm(sub(b, a))
    if (Math.abs(v3.dot(ref, T)) > 0.95) ref = Math.abs(T[0]) < 0.9 ? [1, 0, 0] : [0, 0, 1]
    const U = norm(cross(T, cross(ref, T)))
    const W = cross(T, U)
    ref = U
    const ring: V3[] = []
    for (let i = 0; i < n; i++) {
      const th = (i / n) * Math.PI * 2
      const cu = Math.cos(th) * radii[j], sw = Math.sin(th) * radii[j] * flat
      ring.push([path[j][0] + U[0] * cu + W[0] * sw, path[j][1] + U[1] * cu + W[1] * sw, path[j][2] + U[2] * cu + W[2] * sw])
    }
    rings.push(ring)
  }
  loft(m, rings, mat, col)
}

/** A Catmull-Rom resampling of a few control points, so limbs and antlers bend smoothly. */
function curve(pts: V3[], per = 4): V3[] {
  const out: V3[] = []
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)]
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t
      out.push([0, 1, 2].map((c) => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)) as V3)
    }
  }
  out.push(pts[pts.length - 1])
  return out
}
const along = (rs: number[], per: number) => {
  const out: number[] = []
  for (let i = 0; i < rs.length - 1; i++) for (let k = 0; k < per; k++) out.push(mix(rs[i], rs[i + 1], k / per))
  out.push(rs[rs.length - 1])
  return out
}

/**
 * A red deer stag in its own frame: facing -x, hooves on y = 0, shoulder about .12, antlers to about .3.
 * A lofted body, neck and head, legs with a knee and a hock, ears, a tail, glossy eyes and three-tined antlers.
 */
function deer(m: Mesh) {
  const from = m.count
  const coat = (pale: number): V3 => [mix(COAT[0], BELLY[0], pale), mix(COAT[1], BELLY[1], pale), mix(COAT[2], BELLY[2], pale)]
  // body
  const rings: V3[][] = []
  const X0 = 0.07, E = 0.024, N = 18
  for (let j = 0; j <= 22; j++) {
    const u = j / 22
    const x = mix(X0, -X0, u)
    const top = 0.117 + 0.007 * u * u
    const bot = 0.08 - 0.018 * smoothstep(0.25, 0.8, u) + 0.006 * smoothstep(0.85, 1, u)
    const hw = 0.022 + 0.004 * Math.sin(Math.PI * u)
    const d = Math.max(0, Math.abs(x) - (X0 - E)) / E
    const s = Math.sqrt(Math.max(0.02, 1 - d * d))
    const cy = (top + bot) / 2, hh = ((top - bot) / 2) * s
    const ring: V3[] = []
    for (let i = 0; i < N; i++) {
      const th = (i / N) * Math.PI * 2
      // a deeper keel under the chest, and a narrower spine than belly
      const c = Math.cos(th)
      const w = hw * s * (1 - 0.18 * Math.max(0, c))
      ring.push([x, cy + hh * c, Math.sin(th) * w])
    }
    rings.push(ring)
  }
  loft(m, rings, M.paint, (_, p) => coat(smoothstep(0.084, 0.07, p[1]) * 0.85))
  // neck, rising from the withers; pale at the throat
  const neck = curve([[-0.044, 0.104, 0], [-0.058, 0.128, 0], [-0.07, 0.148, 0], [-0.077, 0.163, 0]], 3)
  tube(m, neck, along([0.023, 0.019, 0.015, 0.0125], 3), 14, M.paint, (_, p) => coat(0.7 * smoothstep(0.004, -0.012, p[0] + 0.056 + (p[1] - 0.128) * -0.5) * smoothstep(0.16, 0.115, p[1])))
  // head: skull to muzzle
  const head = curve([[-0.072, 0.175, 0], [-0.087, 0.17, 0], [-0.105, 0.16, 0], [-0.123, 0.149, 0]], 3)
  tube(m, head, along([0.0145, 0.0135, 0.01, 0.0072], 3), 14, M.paint, (j, p) => (j >= 8 ? HOOF : coat(0.55 * smoothstep(0.186, 0.176, p[1]))))
  for (const sz of [-1, 1]) {
    sphere(m, 0.0035, M.bauble, [0.02, 0.015, 0.012], [-0.091, 0.174, sz * 0.0105], 6)
    // ears: a flattened leaf, tilted out and back
    const e = m.count
    sphere(m, 0.01, M.paint, coat(0.2), [0, 0, 0], 6)
    m.xform(e, (v) => [v[0] * 0.45, v[1] * 1.5, v[2] * 0.22])
    m.xform(e, compose(rotX(sz * -0.9), rotZ(-0.5)), [-0.071, 0.186, sz * 0.016])
    // antler: a beam sweeping up, out and back, with three tines reaching forward
    const beam = curve([[-0.079, 0.184, sz * 0.008], [-0.072, 0.21, sz * 0.026], [-0.06, 0.236, sz * 0.044], [-0.05, 0.262, sz * 0.05], [-0.046, 0.284, sz * 0.04]], 3)
    tube(m, beam, along([0.005, 0.0043, 0.0036, 0.0028, 0.0014], 3), 7, M.paint, () => ANTLER)
    for (const [k, dx, dy, dz] of [[1, -0.024, 0.008, 0.002], [5, -0.022, 0.014, 0.008], [9, -0.018, 0.02, -0.002]] as const) {
      const b = beam[k]
      const tine = curve([b, [b[0] + dx * 0.5, b[1] + dy * 0.4 + 0.004, b[2] + sz * dz * 0.5], [b[0] + dx, b[1] + dy + 0.006, b[2] + sz * dz]], 2)
      tube(m, tine, along([0.0032, 0.0024, 0.001], 2), 6, M.paint, () => ANTLER)
    }
    // legs: front with a knee, hind with a hock; dark hooves
    const fl = curve([[-0.042, 0.088, sz * 0.013], [-0.045, 0.05, sz * 0.013], [-0.044, 0.02, sz * 0.012], [-0.043, 0.003, sz * 0.012]], 3)
    tube(m, fl, along([0.012, 0.0062, 0.0045, 0.005], 3), 9, M.paint, (_, p) => (p[1] < 0.012 ? HOOF : coat(0.25)))
    const hl = curve([[0.042, 0.094, sz * 0.014], [0.05, 0.066, sz * 0.014], [0.058, 0.044, sz * 0.013], [0.05, 0.02, sz * 0.012], [0.047, 0.003, sz * 0.012]], 3)
    tube(m, hl, along([0.017, 0.011, 0.006, 0.0045, 0.005], 3), 9, M.paint, (_, p) => (p[1] < 0.012 ? HOOF : coat(0.25)))
  }
  tube(m, curve([[0.068, 0.114, 0], [0.078, 0.106, 0], [0.082, 0.096, 0]], 2), along([0.007, 0.006, 0.003], 2), 8, M.paint, () => coat(0.6))
  smoothNormals(m, from)
  return from
}

/** A snow-capped boulder half sunk in the snow. */
function boulder(m: Mesh, at: V3, s: number, seed: number) {
  const r = rng(seed)
  const f = m.count
  rbox(m, [s, s * 0.62, s * 0.8], s * 0.3, M.rock, [0.3, 0.3, 0.32], { seg: 6, disp: (p) => s * 0.12 * (fbm(p[0] * 22 + seed, p[2] * 22 + p[1] * 9) - 0.5), rot: rotY(r() * 6.28), at: [at[0], at[1] + s * 0.12, at[2]] })
  rbox(m, [s * 0.86, s * 0.22, s * 0.66], s * 0.1, M.snow, SNOW, { seg: 5, disp: lumpy(s * 0.05, 40), rot: rotY(r() * 6.28), at: [at[0], at[1] + s * 0.44, at[2]] })
  return f
}

export function grove(grains: number): Scene {
  const m = new Mesh()
  const lights: SceneLight[] = []
  const h: Height = (x, z) => {
    const r = Math.hypot(x, z)
    return GROUND_Y + 0.02 * (1 - (r / 0.8) ** 2) + 0.035 * Math.exp(-(x * x + (z + 0.08) ** 2) / 0.08) + 0.035 * (fbm(x * 2.6 + 3.1, z * 2.6 + 8.4) - 0.5)
  }
  ground(m, h, 0, 0.15, 5)

  // the wood behind: snow-laden firs, building from the sides inward
  const wood: [number, number, number, number][] = [
    [-0.42, -0.42, 0.52, 0.13], [0.44, -0.4, 0.48, 0.125], [-0.12, -0.62, 0.42, 0.11], [0.2, -0.6, 0.44, 0.115],
    [-0.62, -0.08, 0.36, 0.1], [0.63, -0.1, 0.38, 0.1], [-0.5, 0.36, 0.24, 0.075], [0.56, 0.32, 0.2, 0.065],
  ]
  wood.forEach(([x, z, H, R], i) =>
    fir(m, { at: [x, h(x, z) - 0.02, z], height: H, radius: R, tiers: Math.round(6 + 10 * H), seed: 201 + i, snowy: 0.65, density: 0.38, k0: 0.2 + 0.03 * i, k1: 0.5 + 0.03 * i }),
  )

  // rocks and a fallen log at the front left
  for (const [x, z, s, sd] of [[-0.36, 0.3, 0.075, 211], [-0.27, 0.4, 0.05, 212], [0.5, 0.06, 0.06, 213]] as const) {
    const f = boulder(m, [x, h(x, z) - 0.02, z], s, sd)
    m.keys(f, 0.15, 0.26, 0.02, sd)
  }
  {
    const f = m.count
    const L = 0.22, R = 0.021
    lathe(m, [[0, L / 2 + 0.001], [R * 0.85, L / 2 + 0.001], [R, L / 2 - 0.002], [R * 1.05, 0], [R, -L / 2 + 0.002], [R * 0.85, -L / 2 - 0.001], [0, -L / 2 - 0.001]], 14, M.wood, (i) => (i === 0 || i === 6 ? [0.42, 0.3, 0.18] : BARK))
    lathe(m, [[0.006, 0.02], [0.0075, 0], [0.006, -0.02]], 8, M.wood, BARK, { rot: rotZ(1.2), at: [R * 0.9, 0.03, 0] })
    rbox(m, [0.03, 0.01, L * 0.86], 0.0048, M.snow, SNOW, { seg: 6, disp: lumpy(0.0025, 80), at: [0, R * 0.92, 0] })
    m.xform(f, compose(rotX(Math.PI / 2), rotY(0.9)), [-0.22, h(-0.22, 0.18) + R * 0.55 - 0.012, 0.18])
    m.keys(f, 0.2, 0.3, 0.02, 214)
  }

  // the stag, watching the tree
  {
    const S = 1.35
    const f = deer(m)
    const at: V3 = [0.29, h(0.29, 0.2) - 0.004, 0.2]
    m.xform(f, (v) => rotY(0.28)([v[0] * S, v[1] * S, v[2] * S]), at)
    m.keys(f, 0.3, 0.55, 0.02, 215)
  }

  // the tree: tall, snow on its lower boughs, apples, and candles that light last
  fir(m, { at: [0, h(0, -0.08) - 0.02, -0.08], height: 0.8, radius: 0.22, tiers: 14, seed: 221, snowy: 0.3, k0: 0.52, k1: 0.9, decorate: { lights, bulb: [1, 0.7, 0.36], candles: true, power: 1.4, star: [1, 0.86, 0.5] } })

  for (let i = 0; i < m.count; i++) {
    const o = i * STRIDE
    if (m.v[o + 9] === M.flame) m.v[o + 10] = Math.max(m.v[o + 10], 0.9)
  }
  bakeAO(m)
  return { id: "grove", mesh: m, lights, targets: sampleTargets(m, grains, 91) }
}

export function buildScene(id: SceneId, grains: number): Scene {
  switch (id) {
    case "village":
      return village(grains)
    case "grove":
      return grove(grains)
    default:
      return cottage(grains)
  }
}

const LIGHT_MATS = new Set<number>([M.bulb, M.star, M.window, M.lamp, M.flame])

/**
 * Grain targets on the miniature, area weighted. Light-giving parts take
 * extra grains, and those grains stay lit after they land.
 */
export function sampleTargets(m: Mesh, n: number, seed: number) {
  const r = rng(seed)
  const cum = new Float64Array(m.idx.length / 3)
  let total = 0
  const P = (i: number, k: number) => m.v[i * STRIDE + k]
  for (let t = 0, j = 0; t < m.idx.length; t += 3, j++) {
    const a = m.idx[t], b = m.idx[t + 1], c = m.idx[t + 2]
    const e1x = P(b, 0) - P(a, 0), e1y = P(b, 1) - P(a, 1), e1z = P(b, 2) - P(a, 2)
    const e2x = P(c, 0) - P(a, 0), e2y = P(c, 1) - P(a, 1), e2z = P(c, 2) - P(a, 2)
    let area = Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x) / 2
    const mat = P(a, 9)
    if (LIGHT_MATS.has(mat)) area *= 6
    if (P(a, 1) < -0.6) area *= 0.1
    total += area
    cum[j] = total
  }
  const out = new Float32Array(n * 5)
  for (let i = 0; i < n; i++) {
    const x = r() * total
    let lo = 0, hi = cum.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (cum[mid] < x) lo = mid + 1
      else hi = mid
    }
    const t = lo * 3
    const ia = m.idx[t], ib = m.idx[t + 1], ic = m.idx[t + 2]
    let u = r(), v = r()
    if (u + v > 1) { u = 1 - u; v = 1 - v }
    const w = 1 - u - v
    const o = i * 5
    for (let k = 0; k < 3; k++) out[o + k] = P(ia, k) * w + P(ib, k) * u + P(ic, k) * v
    out[o + 3] = P(ia, 10) * w + P(ib, 10) * u + P(ic, 10) * v
    const mat = P(ia, 9)
    out[o + 4] = LIGHT_MATS.has(mat) ? 1 : r() < 0.06 ? 2 : 0
    if (r() < DRIFT) {
      // some light never lands: it stays drifting in the water above the miniature
      const y = 0.3 + 0.34 * r()
      const rm = Math.sqrt(RI * RI - y * y) - 0.1
      const rr = rm * Math.sqrt(r())
      const a = r() * Math.PI * 2
      out[o] = rr * Math.sin(a)
      out[o + 1] = y
      out[o + 2] = rr * Math.cos(a)
      out[o + 3] = 0.2 + 0.75 * r()
      out[o + 4] = 3
    }
  }
  return out
}
const DRIFT = 0.015
