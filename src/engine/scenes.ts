import { GROUND_Y, RI } from "./globe"
import { type V3, clamp, rng, v3 } from "./math"

const { norm, cross } = v3
import { Mesh, STRIDE, bakeAO, lathe, rbox, rotX, rotY, smoothNormals, sphere } from "./mesh"

/** Material ids shared with the interior shader. */
export const M = {
  snow: 0, siding: 1, roof: 2, brick: 3, trim: 4, window: 5, needles: 6, wood: 7,
  bauble: 8, bulb: 9, star: 10, door: 11, iron: 12, rock: 13, ice: 14, lamp: 15, paint: 16,
} as const

export type SceneId = "cottage" | "lighthouse" | "grove"

export interface SceneLight {
  pos: V3
  col: V3
  power: number
  /** build key at which it switches on */
  on: number
}

export interface Scene {
  id: SceneId
  mesh: Mesh
  lights: SceneLight[]
  /** grain targets, five floats each: x y z key kind (0 settles, 1 stays lit, 2 sparkle, 3 drifts) */
  targets: Float32Array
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
type Height = (x: number, z: number) => number

function setKeys(m: Mesh, from: number, to: number, f: (p: V3, mat: number) => number) {
  for (let i = from; i < to; i++) {
    const o = i * STRIDE
    m.v[o + 10] = clamp(f([m.v[o], m.v[o + 1], m.v[o + 2]], m.v[o + 9]), 0, 0.999)
  }
}

// ---------- ground ----------
/**
 * Snow floor out to the glass. Near the wall it rises into drifts whose top meets the glass along an
 * uneven line; below that a skirt pressed against the inner wall runs down into the base. Skirt
 * vertices carry their depth under that line, so the shader can soak light from above down into it.
 */
function ground(m: Mesh, h: Height, k0: number, k1: number, seed = 3) {
  const from = m.count
  const rings = 48
  const segs = 160
  const skirt = 9
  const pr = rng(seed)
  const ph = [pr() * 6.283, pr() * 6.283, pr() * 6.283]
  const drift = (a: number) => Math.max(0, 0.028 + 0.02 * Math.sin(2 * a + ph[0]) + 0.013 * Math.sin(5 * a + ph[1]) + 0.007 * Math.sin(11 * a + ph[2]))
  const rise = (f: number) => {
    const t = clamp((f - 0.6) / 0.4, 0, 1)
    return t * t * (3 - 2 * t)
  }
  const edgeR = (a: number) => {
    let r = 0.8
    for (let i = 0; i < 8; i++) {
      const y = h(Math.sin(a) * r, Math.cos(a) * r) + drift(a)
      r = Math.sqrt(Math.max(RI * RI - y * y, 0)) - 0.004
    }
    return r
  }
  for (let i = 0; i <= rings + skirt; i++)
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI * 2
      const edge = edgeR(a)
      const top = h(Math.sin(a) * edge, Math.cos(a) * edge) + drift(a)
      let r: number, y: number
      if (i <= rings) {
        r = edge * Math.pow(i / rings, 0.8)
        y = h(Math.sin(a) * r, Math.cos(a) * r) + drift(a) * rise(r / edge)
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
  decorate?: { lights: SceneLight[]; bulb: V3 }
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
  const tips: { p: V3; t: number }[] = []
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
      const nn = Math.round(18 + 100 * (len / 0.22))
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
          rbox(m, [(0.028 + r() * 0.012) * scale * (1.1 - u * 0.5), hh, len * (0.2 + r() * 0.1)], hh * 0.48, M.snow, SNOW, {
            seg: 4,
            disp: lumpy(0.0022, 110),
            rot: rotX(Math.atan2(-slope * len, len)),
            at: [(r() - 0.5) * 0.008, yAt(u) + 0.011 * scale * (1 - 0.4 * u), dAt(u)],
          })
        }
      }
      m.xform(base, rotY(a), o.at)
      tips.push({ p: [o.at[0] + Math.sin(a) * (dAt(1) + 0.004), o.at[1] + yAt(1) - 0.012, o.at[2] + Math.cos(a) * (dAt(1) + 0.004)], t })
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
  const fk = (y: number) => o.k0 + 0.08 + (span - 0.12) * ((y - o.at[1]) / H)
  const cols: V3[] = [[0.6, 0.03, 0.04], [0.82, 0.55, 0.2], [0.6, 0.03, 0.04], [0.72, 0.74, 0.78], [0.05, 0.22, 0.5]]
  let ci = 0
  for (const q of tips) {
    if (q.t > 0.86 || r() > 0.3) continue
    const s = sphere(m, 0.0115 + r() * 0.005, M.bauble, cols[ci++ % cols.length], q.p, 8)
    setKeys(m, s, m.count, () => fk(q.p[1]) + 0.02)
  }
  const nbulb = 84
  for (let i = 0; i < nbulb; i++) {
    const u = 0.03 + (i / nbulb) * 0.86
    const yy = H * (0.07 + 0.84 * u) - 0.004
    const rr = (Rb * Math.pow(1 - u, 0.95) + 0.024) * 0.97
    const a = u * Math.PI * 2 * 5 + 0.4
    const b = o.decorate.bulb
    const v = 0.85 + 0.3 * r()
    const c: V3 = [b[0], b[1] * v, b[2] * v]
    const s = sphere(m, 0.0042, M.bulb, c, [o.at[0] + Math.sin(a) * rr, o.at[1] + yy, o.at[2] + Math.cos(a) * rr], 5)
    setKeys(m, s, m.count, () => o.k1 - 0.06 + 0.06 * u)
  }
  const sf = m.count
  const pts: [number, number][] = []
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2
    const rr = i % 2 ? 0.016 : 0.038
    pts.push([Math.sin(a) * rr, Math.cos(a) * rr])
  }
  prism(m, pts, 0.01, M.star, [1, 0.8, 0.42])
  m.xform(sf, rotY(0.5), [o.at[0], o.at[1] + H * 0.97 + 0.03, o.at[2]])
  setKeys(m, sf, m.count, () => o.k1 + 0.01)
  for (const f of [0.2, 0.45, 0.7])
    o.decorate.lights.push({ pos: [o.at[0], o.at[1] + H * f, o.at[2]], col: o.decorate.bulb, power: 0.05 * (1.15 - f), on: o.k1 - 0.04 + 0.04 * f })
  o.decorate.lights.push({ pos: [o.at[0], o.at[1] + H * 0.97 + 0.03, o.at[2]], col: [1, 0.8, 0.45], power: 0.02, on: o.k1 + 0.01 })
}

// ---------- cottage ----------
const TRIM: V3 = [0.84, 0.79, 0.68]

/** A four-pane window facing +z with a frame, muntins, a sill and a ledge of snow. */
function windowUnit(m: Mesh, w: number, h: number) {
  const t = 0.011
  rbox(m, [w, h, 0.006], 0.0015, M.window, [1, 0.62, 0.3], { seg: 3, at: [0, 0, 0] })
  rbox(m, [w + t * 2, t, 0.014], 0.003, M.trim, TRIM, { at: [0, h / 2 + t / 2, 0.004] })
  rbox(m, [w + t * 2, t, 0.014], 0.003, M.trim, TRIM, { at: [0, -h / 2 - t / 2, 0.004] })
  rbox(m, [t, h, 0.014], 0.003, M.trim, TRIM, { at: [w / 2 + t / 2, 0, 0.004] })
  rbox(m, [t, h, 0.014], 0.003, M.trim, TRIM, { at: [-w / 2 - t / 2, 0, 0.004] })
  rbox(m, [0.0045, h, 0.008], 0.0015, M.trim, TRIM, { at: [0, 0, 0.004] })
  rbox(m, [w, 0.0045, 0.008], 0.0015, M.trim, TRIM, { at: [0, h * 0.06, 0.004] })
  rbox(m, [w + 0.036, 0.009, 0.026], 0.003, M.trim, TRIM, { at: [0, -h / 2 - t - 0.003, 0.012] })
  rbox(m, [w + 0.03, 0.015, 0.022], 0.007, M.snow, SNOW, { seg: 4, disp: lumpy(0.0025, 120), at: [0, -h / 2 - t + 0.007, 0.014] })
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
    return GROUND_Y + 0.03 * (1 - (r / 0.8) ** 2) + 0.028 * (fbm(x * 3.2 + 4, z * 3.2) - 0.5) + 0.06 * Math.max(0, (r - 0.6) / 0.2) ** 2 - path(x, z)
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

export function buildScene(id: SceneId, grains: number): Scene {
  switch (id) {
    default:
      return cottage(grains)
  }
}

const LIGHT_MATS = new Set<number>([M.bulb, M.star, M.window, M.lamp])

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
