// Dev-only: converts the Poly Haven HDRI (CC0) into the bundled room map.
// Output: src/assets/room.webp (log2-encoded RGB, decoded in a shader) and
// src/engine/envdata.ts (encoding range, SH9 irradiance, key light).
// Usage: node tools/env.mjs [path/to/christmas_photo_studio_01_2k.hdr]
import { execFileSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const root = path.resolve(import.meta.dirname, "..")
const src = process.argv[2] ?? "/tmp/cps01_2k.hdr"
const W = 1024
const H = 512
const LO = -11
const HI = 7

function readHdr(file) {
  const buf = readFileSync(file)
  let p = 0
  const line = () => {
    let s = ""
    while (buf[p] !== 0x0a) s += String.fromCharCode(buf[p++])
    p++
    return s
  }
  let l
  while ((l = line()) !== "") void l
  const m = /-Y (\d+) \+X (\d+)/.exec(line())
  const h = +m[1]
  const w = +m[2]
  const out = new Float32Array(w * h * 3)
  const scan = new Uint8Array(w * 4)
  for (let y = 0; y < h; y++) {
    if (buf[p] !== 2 || buf[p + 1] !== 2) throw new Error("only new-style RLE supported")
    p += 4
    for (let c = 0; c < 4; c++) {
      let x = 0
      while (x < w) {
        let n = buf[p++]
        if (n > 128) {
          n -= 128
          const v = buf[p++]
          while (n--) scan[x++ * 4 + c] = v
        } else {
          while (n--) scan[x++ * 4 + c] = buf[p++]
        }
      }
    }
    for (let x = 0; x < w; x++) {
      const e = scan[x * 4 + 3]
      const f = e ? Math.pow(2, e - 136) : 0
      const o = (y * w + x) * 3
      out[o] = scan[x * 4] * f
      out[o + 1] = scan[x * 4 + 1] * f
      out[o + 2] = scan[x * 4 + 2] * f
    }
  }
  return { w, h, data: out }
}

const hdr = readHdr(src)
const k = hdr.w / W
const img = new Float32Array(W * H * 3)
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++)
    for (let c = 0; c < 3; c++) {
      let s = 0
      for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) s += hdr.data[((y * k + j) * hdr.w + x * k + i) * 3 + c]
      img[(y * W + x) * 3 + c] = s / (k * k)
    }

// direction for texel centre; u=0.5 looks down -Z, matching dirToEquirect() in GLSL
const dirOf = (x, y) => {
  const u = (x + 0.5) / W
  const v = (y + 0.5) / H
  const phi = (u - 0.5) * 2 * Math.PI
  const th = v * Math.PI
  return [Math.sin(th) * Math.sin(phi), Math.cos(th), -Math.sin(th) * Math.cos(phi)]
}

const lum = []
const sh = Array.from({ length: 9 }, () => [0, 0, 0])
let key = { l: 0, d: [0, 1, 0], c: [0, 0, 0] }
const keyAcc = [0, 0, 0]
let keyW = 0
for (let y = 0; y < H; y++) {
  const th = ((y + 0.5) / H) * Math.PI
  const dw = ((2 * Math.PI) / W) * (Math.PI / H) * Math.sin(th)
  for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3
    const r = img[o]
    const g = img[o + 1]
    const b = img[o + 2]
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b
    lum.push(L)
    const [dx, dy, dz] = dirOf(x, y)
    const basis = [
      0.282095,
      0.488603 * dy,
      0.488603 * dz,
      0.488603 * dx,
      1.092548 * dx * dy,
      1.092548 * dy * dz,
      0.315392 * (3 * dz * dz - 1),
      1.092548 * dx * dz,
      0.546274 * (dx * dx - dy * dy),
    ]
    for (let i = 0; i < 9; i++) {
      sh[i][0] += r * basis[i] * dw
      sh[i][1] += g * basis[i] * dw
      sh[i][2] += b * basis[i] * dw
    }
    if (L > key.l) key = { l: L, d: [dx, dy, dz], c: [r, g, b] }
    if (L > 20) {
      keyAcc[0] += dx * L * dw
      keyAcc[1] += dy * L * dw
      keyAcc[2] += dz * L * dw
      keyW += L * dw
    }
  }
}
// convolve SH with the clamped-cosine lobe (Ramamoorthi & Hanrahan) so the shader evaluates irradiance/pi
const A = [Math.PI, (2 * Math.PI) / 3, (2 * Math.PI) / 3, (2 * Math.PI) / 3, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4, Math.PI / 4]
const shIrr = sh.map((c, i) => c.map((v) => (v * A[i]) / Math.PI))

lum.sort((a, b) => a - b)
const pct = (q) => lum[Math.floor(q * (lum.length - 1))]
console.log("lum p1 %s p50 %s p99 %s max %s", pct(0.01).toFixed(4), pct(0.5).toFixed(3), pct(0.99).toFixed(2), pct(1).toFixed(1))
const kl = Math.hypot(...keyAcc) || 1
const keyDir = keyAcc.map((v) => v / kl)
console.log("key dir", keyDir.map((v) => v.toFixed(3)).join(","), "solid-angle power", keyW.toFixed(3), "peak", key.d.map((v) => v.toFixed(2)).join(","))

const ppm = Buffer.alloc(W * H * 3)
for (let i = 0; i < W * H * 3; i++) {
  const v = Math.max(img[i], 1e-9)
  ppm[i] = Math.round(Math.min(1, Math.max(0, (Math.log2(v) - LO) / (HI - LO))) * 255)
}
const cache = path.join(root, "tools/.cache")
mkdirSync(cache, { recursive: true })
const ppmPath = path.join(cache, "room.ppm")
writeFileSync(ppmPath, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), ppm]))
mkdirSync(path.join(root, "src/assets"), { recursive: true })
const out = path.join(root, "src/assets/room.webp")
execFileSync("cwebp", ["-quiet", "-q", "90", "-m", "6", "-sharp_yuv", ppmPath, "-o", out])
console.log("wrote", out, readFileSync(out).length, "bytes")

const f = (v) => +v.toFixed(5)
writeFileSync(
  path.join(root, "src/engine/envdata.ts"),
  `// Generated by tools/env.mjs from Poly Haven "Christmas Photo Studio 01" (CC0). Do not edit.
export const ENV_LO = ${LO}
export const ENV_HI = ${HI}
/** SH9 irradiance / pi, linear RGB, order: L00, L1-1, L10, L11, L2-2, L2-1, L20, L21, L22 */
export const ENV_SH: number[] = ${JSON.stringify(shIrr.flat().map(f))}
/** brightness-weighted direction of the strip lights (world, before yaw) */
export const ENV_KEY_DIR: [number, number, number] = ${JSON.stringify(keyDir.map(f))}
export const ENV_KEY_POWER = ${f(keyW)}
`,
)
