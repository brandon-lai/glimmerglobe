export type V3 = [number, number, number]
export type M4 = Float32Array

export const v3 = {
  add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a: V3) => Math.hypot(a[0], a[1], a[2]),
  norm: (a: V3): V3 => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1
    return [a[0] / l, a[1] / l, a[2] / l]
  },
  lerp: (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
}

export function perspective(fovy: number, aspect: number, near: number, far: number): M4 {
  const f = 1 / Math.tan(fovy / 2)
  const nf = 1 / (near - far)
  const m = new Float32Array(16)
  m[0] = f / aspect
  m[5] = f
  m[10] = (far + near) * nf
  m[11] = -1
  m[14] = 2 * far * near * nf
  return m
}

export function lookAt(eye: V3, target: V3, up: V3 = [0, 1, 0]): M4 {
  const z = v3.norm(v3.sub(eye, target))
  const x = v3.norm(v3.cross(up, z))
  const y = v3.cross(z, x)
  const m = new Float32Array(16)
  m[0] = x[0]; m[4] = x[1]; m[8] = x[2]
  m[1] = y[0]; m[5] = y[1]; m[9] = y[2]
  m[2] = z[0]; m[6] = z[1]; m[10] = z[2]
  m[12] = -v3.dot(x, eye)
  m[13] = -v3.dot(y, eye)
  m[14] = -v3.dot(z, eye)
  m[15] = 1
  return m
}

export function mul(a: M4, b: M4): M4 {
  const o = new Float32Array(16)
  for (let i = 0; i < 4; i++)
    for (let j = 0; j < 4; j++) {
      let s = 0
      for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]
      o[i * 4 + j] = s
    }
  return o
}

export function invert(m: M4): M4 {
  const inv = new Float32Array(16)
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32
  const det = 1 / (b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06)
  inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det
  inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det
  inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det
  inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det
  inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det
  inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det
  inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det
  inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det
  inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det
  inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det
  inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det
  inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det
  inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det
  inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det
  inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det
  inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det
  return inv
}

export function transform(m: M4, p: V3): [number, number, number, number] {
  const x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]
  const y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]
  const z = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
  const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  return [x, y, z, w]
}

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x)
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** mulberry32: small seeded PRNG so every scene and grain layout is reproducible */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
