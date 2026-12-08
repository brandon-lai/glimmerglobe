import { type V3, rng } from "./math"

/** Interleaved vertex: pos3 nrm3 col3 mat1 key1 ao1 sub1 (depth under a snow surface, for light soaking in) */
export const STRIDE = 13
export const LAYOUT = [3, 3, 3, 1, 1, 1, 1]

export type Xf = (p: V3) => V3

export class Mesh {
  v: number[] = []
  idx: number[] = []
  get count() {
    return this.v.length / STRIDE
  }
  vert(p: V3, n: V3, c: V3, mat: number) {
    this.v.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], mat, 0, 1, 0)
    return this.count - 1
  }
  tri(a: number, b: number, c: number) {
    this.idx.push(a, b, c)
  }
  /** Applies a rigid transform (rotation + translation) to vertices added since `from`. */
  xform(from: number, rot: (v: V3) => V3, t: V3 = [0, 0, 0]) {
    for (let i = from; i < this.count; i++) {
      const o = i * STRIDE
      const p = rot([this.v[o], this.v[o + 1], this.v[o + 2]])
      const n = rot([this.v[o + 3], this.v[o + 4], this.v[o + 5]])
      this.v[o] = p[0] + t[0]
      this.v[o + 1] = p[1] + t[1]
      this.v[o + 2] = p[2] + t[2]
      this.v[o + 3] = n[0]
      this.v[o + 4] = n[1]
      this.v[o + 5] = n[2]
    }
  }
  /** Assigns the build-order key: parts reveal from k0 to k1 by height. */
  keys(from: number, k0: number, k1: number, jitter = 0.012, seed = 1, to = this.count) {
    let lo = Infinity
    let hi = -Infinity
    for (let i = from; i < to; i++) {
      const y = this.v[i * STRIDE + 1]
      lo = Math.min(lo, y)
      hi = Math.max(hi, y)
    }
    const r = rng(seed)
    for (let i = from; i < to; i++) {
      const o = i * STRIDE
      const f = hi > lo ? (this.v[o + 1] - lo) / (hi - lo) : 0
      this.v[o + 10] = Math.min(0.999, Math.max(0, k0 + (k1 - k0) * f + (r() - 0.5) * jitter))
    }
  }
  append(m: Mesh) {
    const base = this.count
    this.v.push(...m.v)
    for (const i of m.idx) this.idx.push(i + base)
  }
}

export const rotY = (a: number) => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return (v: V3): V3 => [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]]
}
export const rotX = (a: number) => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return (v: V3): V3 => [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]]
}
export const rotZ = (a: number) => {
  const c = Math.cos(a)
  const s = Math.sin(a)
  return (v: V3): V3 => [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]]
}
export const compose = (...fs: ((v: V3) => V3)[]) => (v: V3) => fs.reduce((a, f) => f(a), v)
const ident = (v: V3) => v

/**
 * Rounded box centred at the origin: a subdivided cube pushed onto the
 * surface of an inner box grown by radius r, so edges catch light like a
 * real miniature instead of reading as CG cubes.
 */
export function rbox(m: Mesh, size: V3, r: number, mat: number, col: V3, opts: { seg?: number; rot?: (v: V3) => V3; at?: V3; disp?: (p: V3, n: V3) => number; skipBottom?: boolean } = {}) {
  const from = m.count
  const hs: V3 = [size[0] / 2, size[1] / 2, size[2] / 2]
  const inner: V3 = [Math.max(hs[0] - r, 0), Math.max(hs[1] - r, 0), Math.max(hs[2] - r, 0)]
  const maxDim = Math.max(...size)
  const seg = opts.seg ?? Math.max(2, Math.min(14, Math.ceil(maxDim / 0.03)))
  const faces: [V3, V3, V3][] = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
    [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
    [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
    [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ]
  for (const [n, u, w] of faces) {
    if (opts.skipBottom && n[1] === -1) continue
    const base = m.count
    for (let j = 0; j <= seg; j++)
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * 2 - 1
        const b = (j / seg) * 2 - 1
        // distribute more vertices near the rounded edges
        const ea = Math.sign(a) * Math.pow(Math.abs(a), 0.7)
        const eb = Math.sign(b) * Math.pow(Math.abs(b), 0.7)
        const p: V3 = [
          (n[0] + u[0] * ea + w[0] * eb) * hs[0],
          (n[1] + u[1] * ea + w[1] * eb) * hs[1],
          (n[2] + u[2] * ea + w[2] * eb) * hs[2],
        ]
        const c: V3 = [Math.max(-inner[0], Math.min(inner[0], p[0])), Math.max(-inner[1], Math.min(inner[1], p[1])), Math.max(-inner[2], Math.min(inner[2], p[2]))]
        let d: V3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]]
        const dl = Math.hypot(d[0], d[1], d[2])
        d = dl > 1e-9 ? [d[0] / dl, d[1] / dl, d[2] / dl] : n
        let q: V3 = [c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r]
        if (opts.disp) {
          const k = opts.disp(q, d)
          q = [q[0] + d[0] * k, q[1] + d[1] * k, q[2] + d[2] * k]
        }
        m.vert(q, d, col, mat)
      }
    for (let j = 0; j < seg; j++)
      for (let i = 0; i < seg; i++) {
        const a = base + j * (seg + 1) + i
        m.tri(a, a + 1, a + seg + 2)
        m.tri(a, a + seg + 2, a + seg + 1)
      }
  }
  if (opts.disp) smoothNormals(m, from)
  m.xform(from, opts.rot ?? ident, opts.at ?? [0, 0, 0])
  return from
}

/** Surface of revolution about +Y. Profile points are [radius, y], ordered top to bottom. */
export function lathe(m: Mesh, prof: [number, number][], segs: number, mat: number | ((i: number) => number), col: V3 | ((i: number) => V3), opts: { rot?: (v: V3) => V3; at?: V3; arc?: number } = {}) {
  const from = m.count
  const arc = opts.arc ?? Math.PI * 2
  const nrm: [number, number][] = prof.map((_, i) => {
    const a = prof[Math.max(0, i - 1)]
    const b = prof[Math.min(prof.length - 1, i + 1)]
    const dr = b[0] - a[0]
    const dy = b[1] - a[1]
    const l = Math.hypot(dr, dy) || 1
    return [-dy / l, dr / l]
  })
  for (let i = 0; i < prof.length; i++) {
    const [r, y] = prof[i]
    const [nr, ny] = nrm[i]
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * arc
      const c = Math.cos(a)
      const sn = Math.sin(a)
      m.vert([r * sn, y, r * c], [nr * sn, ny, nr * c], typeof col === "function" ? col(i) : col, typeof mat === "function" ? mat(i) : mat)
    }
  }
  for (let i = 0; i < prof.length - 1; i++)
    for (let s = 0; s < segs; s++) {
      const a = from + i * (segs + 1) + s
      const b = a + segs + 1
      m.tri(a, b, a + 1)
      m.tri(a + 1, b, b + 1)
    }
  m.xform(from, opts.rot ?? ident, opts.at ?? [0, 0, 0])
  return from
}

export function sphere(m: Mesh, r: number, mat: number, col: V3, at: V3, seg = 10) {
  const prof: [number, number][] = []
  for (let i = 0; i <= seg; i++) {
    const a = Math.PI * (i / seg)
    prof.push([Math.sin(a) * r, Math.cos(a) * r])
  }
  return lathe(m, prof, seg * 2, mat, col, { at })
}

/** Recomputes normals for vertices from `from` by averaging face normals (same-position welding). */
export function smoothNormals(m: Mesh, from: number) {
  const key = (i: number) => {
    const o = i * STRIDE
    return `${Math.round(m.v[o] * 2e4)},${Math.round(m.v[o + 1] * 2e4)},${Math.round(m.v[o + 2] * 2e4)}`
  }
  const acc = new Map<string, V3>()
  for (let t = 0; t < m.idx.length; t += 3) {
    const [a, b, c] = [m.idx[t], m.idx[t + 1], m.idx[t + 2]]
    if (a < from) continue
    const P = (i: number): V3 => [m.v[i * STRIDE], m.v[i * STRIDE + 1], m.v[i * STRIDE + 2]]
    const pa = P(a), pb = P(b), pc = P(c)
    const e1: V3 = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]]
    const e2: V3 = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]]
    const n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]]
    for (const i of [a, b, c]) {
      const k = key(i)
      const s = acc.get(k) ?? [0, 0, 0]
      acc.set(k, [s[0] + n[0], s[1] + n[1], s[2] + n[2]])
    }
  }
  for (let i = from; i < m.count; i++) {
    const s = acc.get(key(i))
    if (!s) continue
    const l = Math.hypot(s[0], s[1], s[2]) || 1
    const o = i * STRIDE
    m.v[o + 3] = s[0] / l
    m.v[o + 4] = s[1] / l
    m.v[o + 5] = s[2] / l
  }
}

/**
 * Ambient occlusion baked into the vertex: voxelise the scene, then march a
 * few cosine-ish directions from each vertex. Gives the miniature contact
 * shadows under eaves, between branches and where things meet the snow.
 */
export function bakeAO(m: Mesh, bounds = 1, res = 56, reach = 0.22) {
  const grid = new Uint8Array(res * res * res)
  const cell = (2 * bounds) / res
  const at = (x: number, y: number, z: number) => {
    const i = Math.floor((x + bounds) / cell)
    const j = Math.floor((y + bounds) / cell)
    const k = Math.floor((z + bounds) / cell)
    if (i < 0 || j < 0 || k < 0 || i >= res || j >= res || k >= res) return -1
    return (k * res + j) * res + i
  }
  const P = (i: number): V3 => [m.v[i * STRIDE], m.v[i * STRIDE + 1], m.v[i * STRIDE + 2]]
  const r = rng(7)
  for (let t = 0; t < m.idx.length; t += 3) {
    const a = P(m.idx[t]), b = P(m.idx[t + 1]), c = P(m.idx[t + 2])
    const area = Math.hypot(
      (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]),
      (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]),
      (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]),
    ) / 2
    const n = Math.min(64, 1 + Math.ceil(area / (cell * cell * 0.25)))
    for (let s = 0; s < n; s++) {
      let u = r(), v = r()
      if (u + v > 1) { u = 1 - u; v = 1 - v }
      const x = a[0] + (b[0] - a[0]) * u + (c[0] - a[0]) * v
      const y = a[1] + (b[1] - a[1]) * u + (c[1] - a[1]) * v
      const z = a[2] + (b[2] - a[2]) * u + (c[2] - a[2]) * v
      const g = at(x, y, z)
      if (g >= 0) grid[g] = 1
    }
  }
  const dirs: V3[] = []
  const gr = rng(11)
  for (let i = 0; i < 14; i++) {
    const z = gr() * 2 - 1
    const a = gr() * Math.PI * 2
    const s = Math.sqrt(1 - z * z)
    dirs.push([s * Math.cos(a), z, s * Math.sin(a)])
  }
  const steps = Math.ceil(reach / (cell * 0.7))
  for (let i = 0; i < m.count; i++) {
    const o = i * STRIDE
    const p = P(i)
    const n: V3 = [m.v[o + 3], m.v[o + 4], m.v[o + 5]]
    let occ = 0
    let tot = 0
    for (const d0 of dirs) {
      let d = d0
      let dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
      if (dn < 0) { d = [-d[0], -d[1], -d[2]]; dn = -dn }
      const w = 0.3 + dn
      tot += w
      for (let s = 1; s <= steps; s++) {
        const t = cell * 1.1 + s * cell * 0.7
        const g = at(p[0] + d[0] * t + n[0] * cell * 0.8, p[1] + d[1] * t + n[1] * cell * 0.8, p[2] + d[2] * t + n[2] * cell * 0.8)
        if (g >= 0 && grid[g]) {
          occ += w * (1 - (s / steps) * 0.6)
          break
        }
      }
    }
    m.v[o + 11] = Math.max(0.18, 1 - occ / tot)
  }
}
