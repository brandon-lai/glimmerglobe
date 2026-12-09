import roomUrl from "../assets/room.webp?url"
import type { BuildRequest, BuiltMesh, BuiltScene } from "./build.worker"
import { ENV_HI, ENV_KEY_DIR, ENV_KEY_POWER, ENV_LO, ENV_SH } from "./envdata"
import { type GL, type MSTarget, type MeshGL, type Pending, type Program, type Target, type UVal, compile, depthTarget, finish, freeMS, freeTarget, meshVAO, msSamples, msTarget, ready, resolveMS, setU, target, texture } from "./gl"
import { Grains, type HR, type Interval, onFactor } from "./grains"
import { R, RI } from "./globe"
import { LENS_NR, LENS_NT } from "./lens"
import { type M4, type V3, clamp, invert, lookAt, mix, mul, perspective, rng, smoothstep } from "./math"
import { LAYOUT } from "./mesh"
import type { Pond, SceneId } from "./scenes"
import * as S from "./shaders"

export type Phase = "arriving" | "filling" | "resting" | "whirling"

interface Gg {
  t0: number
  reduce: boolean
  land: number
  handoff: number
  frame(W: number, H: number): { eye: V3; target: V3; fov: number; d: number; portrait: boolean }
}
declare global {
  interface Window {
    __gg: Gg
  }
}

interface SceneGL {
  id: SceneId
  mesh: MeshGL
  lights: BuiltScene["lights"]
  targets: Float32Array
  hr: HR
  pond?: Pond
}

export interface Tier {
  phone: boolean
  grains: number
  flakes: number
  dprMax: number
  shadow: number
  /** most MSAA samples to ask for */
  msaa: number
}

export function pickTier(): Tier {
  const coarse = matchMedia("(pointer: coarse)").matches
  const small = Math.min(screen.width, screen.height) < 700
  const phone = coarse && small
  return phone
    ? { phone, grains: 18000, flakes: 700, dprMax: 1.75, shadow: 512, msaa: 4 }
    : { phone, grains: 48000, flakes: 1300, dprMax: 2, shadow: 1024, msaa: 4 }
}

/** Show timings, in seconds after the hand-off from the falling mote. */
export const SHOW = {
  pour: 2.0,
  pourLen: 2.4,
  build: 3.6,
  fill: 9,
  shakeDelay: 2.5,
  shakeFill: 5.5,
  changeDelay: 2.7,
  changeFill: 6.5,
}

/**
 * The side each scene is built to be met from, as a globe yaw. A new scene turns round to it while
 * its light is whirling; a shake keeps whatever side the visitor turned to.
 */
const BEST_YAW: Record<SceneId, number> = { cottage: 0.35, village: -0.45, grove: 0.8 }

const KEY_COL: V3 = [1.0, 0.86, 0.7]
const GRAIN_COL: V3 = [1.0, 0.6, 0.28]
const BLOOM_LEVELS = 5

function ortho(l: number, r: number, b: number, t: number, n: number, f: number): M4 {
  const m = new Float32Array(16)
  m[0] = 2 / (r - l)
  m[5] = 2 / (t - b)
  m[10] = -2 / (f - n)
  m[12] = -(r + l) / (r - l)
  m[13] = -(t + b) / (t - b)
  m[14] = -(f + n) / (f - n)
  m[15] = 1
  return m
}

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r))

export class Engine {
  readonly gl: GL
  readonly canvas: HTMLCanvasElement
  readonly tier: Tier
  readonly reduce: boolean
  readonly gg: Gg
  hooks: { phase?(p: Phase): void; scene?(id: SceneId): void; ready?(): void; firstFrame?(): void } = {}

  /** knobs for look development; the shipped values live here */
  k = {
    expo: 1.15,
    bloomK: 0.14,
    thresh: 1.6,
    bloomFalloff: 0.55,
    key: 0.55,
    room: 0.42,
    bg: 0.55,
    bgLift: 0.18,
    bgBlur: 0.016,
    bgLod: 1.5,
    grainSize: 0.0042,
    /** total light of every grain in flight at full glow, in the scene lights' units */
    grainPower: 2.4,
    glow: 0.2,
    sceneLight: 1,
    focus: -0.55,
    aperture: 0.022,
    maxR: 9,
    flakeSize: 0.009,
  }

  private worker: Worker
  private calls = new Map<number, (v: unknown) => void>()
  private seq = 0
  private p!: Record<string, Program>
  private pext: KHR_parallel_shader_compile | null
  private empty: WebGLVertexArrayObject
  private envTex!: WebGLTexture
  private bgT!: Target
  private lensTex: WebGLTexture
  private lensD = 0
  private lensLut: Float32Array | null = null
  private caustic: WebGLTexture
  private shadowT: Target
  private intT?: Target
  private extT?: Target
  /** multisampled stand-in for intT while drawing geometry; absent where the device has none */
  private msT?: MSTarget
  /** the same for the room and the base, where the pixel ratio is low enough to want it */
  private msE?: MSTarget
  private samples = -1
  private hdrT?: Target
  private dofT?: Target
  private bloom: Target[] = []
  private base!: MeshGL
  scenes = new Map<SceneId, SceneGL>()
  private building = new Map<SceneId, Promise<SceneGL>>()
  private ivs = new Map<SceneId, Interval[]>()
  current: SceneId = "cottage"
  private grains!: Grains
  private grainVAO!: WebGLVertexArrayObject
  private grainBufs: WebGLBuffer[] = []
  private flakeVAO!: WebGLVertexArrayObject
  private kicks = new Float32Array(16)
  private swirl0 = 0
  private sample: Int32Array

  W = 1
  H = 1
  dpr = 1
  private cam = { eye: [0, 0, 6] as V3, target: [0, 0, 0] as V3, fov: 0.4, d: 6 }
  private VP: M4 = new Float32Array(16)
  private invVP: M4 = new Float32Array(16)
  /** the water is drawn only inside the glass's box on screen: x, y, w, h in drawing-buffer pixels */
  private iR: [number, number, number, number] = [0, 0, 1, 1]
  /** VP carried into that box */
  private VPi: M4 = new Float32Array(16)
  private SVP: M4 = new Float32Array(16)

  yaw = BEST_YAW.cottage
  yawVel = 0
  /** a turn the globe makes by itself, in show time, to bring a new scene round to its best side */
  private turn: { from: number; by: number; t0: number; t1: number } | null = null
  lag = 0
  private lagVel = 0
  handoff = Infinity
  private readyAt = 0
  frozen: number | null = null
  private want: SceneId = "cottage"
  phase: Phase = "arriving"
  private running = false
  private raf = 0
  private dirty = true
  private lastNow = 0
  private lastShake = -10
  frameTimes: number[] = []
  private slow = 0
  started = false

  static create(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, premultipliedAlpha: false, powerPreference: "high-performance" })
    if (!gl) return null
    if (!gl.getExtension("EXT_color_buffer_float")) return null
    return new Engine(canvas, gl)
  }

  private constructor(canvas: HTMLCanvasElement, gl: GL) {
    this.canvas = canvas
    this.gl = gl
    this.gg = window.__gg
    this.reduce = this.gg.reduce
    this.tier = pickTier()
    this.pext = gl.getExtension("KHR_parallel_shader_compile")
    gl.getExtension("EXT_float_blend")
    this.worker = new Worker(new URL("./build.worker.ts", import.meta.url), { type: "module" })
    this.worker.onmessage = (e: MessageEvent<{ id: number; result: unknown }>) => {
      this.calls.get(e.data.id)?.(e.data.result)
      this.calls.delete(e.data.id)
    }
    this.empty = gl.createVertexArray()!
    this.lensTex = texture(gl, LENS_NR, LENS_NT, gl.RG32F, gl.RG, gl.FLOAT, gl.NEAREST)
    this.caustic = texture(gl, 1, 1, gl.RGBA16F, gl.RGBA, gl.FLOAT, gl.LINEAR, new Float32Array(4))
    this.shadowT = depthTarget(gl, this.tier.shadow)
    gl.bindTexture(gl.TEXTURE_2D, this.shadowT.tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
    const K = this.tier.phone ? 192 : 320
    this.sample = new Int32Array(K)
    for (let j = 0; j < K; j++) this.sample[j] = Math.floor(((j + 0.5) * this.tier.grains) / K)
  }

  private call<T>(req: BuildRequest): Promise<T> {
    const id = ++this.seq
    return new Promise<T>((res) => {
      this.calls.set(id, res as (v: unknown) => void)
      this.worker.postMessage({ id, req })
    })
  }

  // ---------------------------------------------------------------- setup

  async init() {
    const gl = this.gl
    const P: Record<string, [string, string]> = {
      mesh: [S.MESH_VS, S.MESH_FS],
      shadow: [S.SHADOW_VS, S.SHADOW_FS],
      grain: [S.GRAIN_VS, S.GRAIN_FS],
      flake: [S.FLAKE_VS, S.FLAKE_FS],
      bokeh: [S.FULL_VS, S.BOKEH_FS],
      bg: [S.FULL_VS, S.BG_FS],
      base: [S.BASE_VS, S.BASE_FS],
      glass: [S.FULL_VS, S.GLASS_FS],
      down: [S.FULL_VS, S.DOWN_FS],
      up: [S.FULL_VS, S.UP_FS],
      dof: [S.FULL_VS, S.DOF_FS],
      final: [S.FULL_VS, S.FINAL_FS],
      far: [S.FAR_VS, S.FAR_FS],
    }
    const pend: Record<string, Pending> = {}
    for (const k in P) pend[k] = compile(gl, P[k][0], P[k][1], k)
    this.resize()
    const baseP = this.call<BuiltMesh>({ kind: "base" })
    const sceneP = this.ensureScene("cottage")
    const lensP = this.requestLens()
    const envP = this.loadEnv()
    while (!ready(gl, this.pext, Object.values(pend))) await nextFrame()
    const p: Record<string, Program> = {}
    for (const k in pend) p[k] = finish(gl, pend[k])
    this.p = p
    const base = await baseP
    this.base = meshVAO(gl, base.v, LAYOUT, base.idx)
    await Promise.all([sceneP, lensP, envP])
    this.makeGrains()
    this.makeFlakes()
    this.prerenderBg()
    this.readyAt = (performance.now() - this.gg.t0) / 1000
    if (this.reduce) {
      this.handoff = this.readyAt
      this.grains.settle(this.scenes.get(this.current)!.targets)
      this.uploadGrains()
      this.ivs.set(this.current, [{ r: -1e6, fill: 0, d: 1e9 }])
      this.setPhase("resting")
    } else {
      this.handoff = Math.max(this.gg.land, this.readyAt + 0.35)
      const sh = SHOW
      this.grains.pour(this.scenes.get(this.current)!.targets, sh.pour, sh.pourLen, sh.build, sh.fill)
      this.uploadGrains()
      this.ivs.set(this.current, [{ r: sh.build, fill: sh.fill, d: 1e9 }])
    }
    this.call<Float32Array>({ kind: "caustic", keyDir: ENV_KEY_DIR }).then((c) => {
      gl.bindTexture(gl.TEXTURE_2D, this.caustic)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, 256, 256, 0, gl.RGBA, gl.FLOAT, c)
      this.dirty = true
    })
    this.hooks.ready?.()
  }

  private async loadEnv() {
    const gl = this.gl
    const blob = await (await fetch(roomUrl)).blob()
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: "none", premultiplyAlpha: "none" })
    const c = document.createElement("canvas")
    c.width = bmp.width
    c.height = bmp.height
    const ctx = c.getContext("2d", { willReadFrequently: true })!
    ctx.drawImage(bmp, 0, 0)
    const px = ctx.getImageData(0, 0, c.width, c.height).data
    const f = new Float32Array(c.width * c.height * 4)
    const span = ENV_HI - ENV_LO
    const lut = new Float32Array(256)
    for (let i = 0; i < 256; i++) lut[i] = Math.pow(2, (i / 255) * span + ENV_LO)
    for (let i = 0; i < c.width * c.height; i++) {
      f[i * 4] = lut[px[i * 4]]
      f[i * 4 + 1] = lut[px[i * 4 + 1]]
      f[i * 4 + 2] = lut[px[i * 4 + 2]]
      f[i * 4 + 3] = 1
    }
    const t = texture(gl, c.width, c.height, gl.RGBA16F, gl.RGBA, gl.FLOAT, gl.LINEAR_MIPMAP_LINEAR, f)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.generateMipmap(gl.TEXTURE_2D)
    this.envTex = t
  }

  ensureScene(id: SceneId): Promise<SceneGL> {
    const have = this.scenes.get(id)
    if (have) return Promise.resolve(have)
    let b = this.building.get(id)
    if (!b) {
      b = this.call<BuiltScene>({ kind: "scene", scene: id, grains: this.tier.grains }).then((s) => {
        const sg: SceneGL = { id, mesh: meshVAO(this.gl, s.v, LAYOUT, s.idx), lights: s.lights, targets: s.targets, hr: s.hr, pond: s.pond }
        this.scenes.set(id, sg)
        return sg
      })
      this.building.set(id, b)
    }
    return b
  }

  private async requestLens() {
    const D = this.cam.d
    if (Math.abs(D - this.lensD) < 0.004 * D) return
    this.lensD = D
    const lut = await this.call<Float32Array>({ kind: "lens", D })
    if (D !== this.lensD) return
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.lensTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, LENS_NR, LENS_NT, 0, gl.RG, gl.FLOAT, lut)
    this.lensLut = lut
    this.dirty = true
  }

  private makeGrains() {
    const gl = this.gl
    const g = (this.grains = new Grains(this.tier.grains))
    g.drift = this.reduce ? 0 : 1
    this.grainVAO = gl.createVertexArray()!
    gl.bindVertexArray(this.grainVAO)
    ;[g.seed, g.A, g.B, g.C].forEach((data, i) => {
      const b = gl.createBuffer()!
      gl.bindBuffer(gl.ARRAY_BUFFER, b)
      gl.bufferData(gl.ARRAY_BUFFER, data, i === 0 ? gl.STATIC_DRAW : gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 0, 0)
      gl.vertexAttribDivisor(i, 1)
      this.grainBufs.push(b)
    })
    gl.bindVertexArray(null)
  }

  private uploadGrains() {
    const gl = this.gl
    const g = this.grains
    ;[g.A, g.B, g.C].forEach((data, i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.grainBufs[i + 1])
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data)
    })
  }

  private makeFlakes() {
    const gl = this.gl
    const n = this.tier.flakes
    const r = rng(23)
    const F = new Float32Array(n * 8)
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2
      const rr = 0.86 * Math.sqrt(r())
      F[i * 8] = rr * Math.sin(a)
      F[i * 8 + 1] = rr * Math.cos(a)
      F[i * 8 + 2] = -0.52 + 1.32 * r()
      F[i * 8 + 3] = 0.016 + 0.026 * r()
      F[i * 8 + 4] = r() * 6.2832
      F[i * 8 + 5] = 0.5 + 1.6 * r() * r() * r()
      F[i * 8 + 6] = 0.5 + 1.8 * r()
    }
    this.flakeVAO = gl.createVertexArray()!
    gl.bindVertexArray(this.flakeVAO)
    const b = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, F, gl.STATIC_DRAW)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
  }

  private prerenderBg() {
    const gl = this.gl
    this.bgT ??= target(gl, 512, 256)
    gl.bindTexture(gl.TEXTURE_2D, this.bgT.tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.bgT.fb)
    gl.viewport(0, 0, 512, 256)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    const p = this.p.bokeh
    gl.useProgram(p.prog)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.envTex)
    setU(gl, p, { uEnv: 0, uRoom: 1, uSH: ENV_SH, uRad: this.k.bgBlur, uLod: this.k.bgLod })
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  // ---------------------------------------------------------------- size

  resize() {
    const cssW = Math.max(1, this.canvas.clientWidth)
    const cssH = Math.max(1, this.canvas.clientHeight)
    const dpr = Math.min(window.devicePixelRatio || 1, this.tier.dprMax, this.dprCap)
    const W = Math.round(cssW * dpr)
    const H = Math.round(cssH * dpr)
    const f = this.gg.frame(cssW, cssH)
    this.cam = { eye: f.eye, target: f.target, fov: f.fov, d: Math.hypot(...f.eye) }
    const proj = perspective(f.fov, cssW / cssH, 0.1, 80)
    this.VP = mul(proj, lookAt(f.eye, f.target))
    this.invVP = invert(this.VP)
    if (this.p) this.requestLens()
    this.dirty = true
    const iR = this.glassBox(W, H)
    const S = new Float32Array(16)
    S[0] = W / iR[2]
    S[5] = H / iR[3]
    S[10] = 1
    S[15] = 1
    S[12] = (W - 2 * iR[0] - iR[2]) / iR[2]
    S[13] = (H - 2 * iR[1] - iR[3]) / iR[3]
    this.VPi = mul(S, this.VP)
    const same = W === this.W && H === this.H && this.intT && iR.every((v, i) => v === this.iR[i])
    this.iR = iR
    if (same) return
    this.W = W
    this.H = H
    this.dpr = dpr
    this.canvas.width = W
    this.canvas.height = H
    const gl = this.gl
    for (const t of [this.intT, this.extT, this.hdrT, this.dofT, ...this.bloom]) freeTarget(gl, t)
    freeMS(gl, this.msT)
    freeMS(gl, this.msE)
    if (this.samples < 0) this.samples = msSamples(gl, this.tier.msaa)
    this.msT = msTarget(gl, iR[2], iR[3], this.samples)
    this.intT = target(gl, iR[2], iR[3], { stencil: !this.msT })
    this.msE = this.msT && dpr < 1.5 ? msTarget(gl, W, H, this.samples) : undefined
    this.extT = target(gl, W, H, { depth: !this.msE })
    this.hdrT = target(gl, W, H)
    this.dofT = target(gl, Math.ceil(W / 2), Math.ceil(H / 2))
    this.bloom = []
    for (let i = 0; i < BLOOM_LEVELS; i++) this.bloom.push(target(gl, Math.max(1, Math.ceil(W / 2 ** (i + 1))), Math.max(1, Math.ceil(H / 2 ** (i + 1)))))
  }
  dprCap = 2

  /**
   * The glass's outline on screen, with a margin. Everything inside the water is drawn through the lens,
   * so it all lands within this box; the rest of the screen needs no multisampled interior, which at a
   * pixel ratio of 2 cost more than the whole miniature.
   */
  private glassBox(W: number, H: number): [number, number, number, number] {
    const e = this.cam.eye
    const D = Math.hypot(e[0], e[1], e[2])
    const z: V3 = [e[0] / D, e[1] / D, e[2] / D]
    // two directions across the line of sight
    const a: V3 = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]
    const ux: V3 = [a[1] * z[2] - a[2] * z[1], a[2] * z[0] - a[0] * z[2], a[0] * z[1] - a[1] * z[0]]
    const ul = Math.hypot(ux[0], ux[1], ux[2])
    const u: V3 = [ux[0] / ul, ux[1] / ul, ux[2] / ul]
    const v: V3 = [z[1] * u[2] - z[2] * u[1], z[2] * u[0] - z[0] * u[2], z[0] * u[1] - z[1] * u[0]]
    // the circle where sight lines graze the outer sphere
    const off = (R * R) / D, rad = R * Math.sqrt(Math.max(0, 1 - (R * R) / (D * D)))
    const M = this.VP
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < 96; i++) {
      const t = (i / 96) * 2 * Math.PI, c = Math.cos(t) * rad, s = Math.sin(t) * rad
      const P = [z[0] * off + u[0] * c + v[0] * s, z[1] * off + u[1] * c + v[1] * s, z[2] * off + u[2] * c + v[2] * s]
      const w = M[3] * P[0] + M[7] * P[1] + M[11] * P[2] + M[15]
      const x = ((M[0] * P[0] + M[4] * P[1] + M[8] * P[2] + M[12]) / w * 0.5 + 0.5) * W
      const y = ((M[1] * P[0] + M[5] * P[1] + M[9] * P[2] + M[13]) / w * 0.5 + 0.5) * H
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    const m = Math.ceil(0.02 * H) + 8
    const X0 = clamp(Math.floor(x0) - m, 0, W - 1), Y0 = clamp(Math.floor(y0) - m, 0, H - 1)
    const X1 = clamp(Math.ceil(x1) + m, X0 + 1, W), Y1 = clamp(Math.ceil(y1) + m, Y0 + 1, H)
    return [X0, Y0, X1 - X0, Y1 - Y0]
  }

  /** The room and the base are soft and partly out of focus, so at a high pixel ratio they
   * need no multisampling; skipping it there saves several milliseconds a frame. */
  private extMS() {
    return this.msE
  }

  /**
   * A frozen pond as a true mirror: the ground and its bank, then the ice marks the stencil where it
   * shows; there the depth goes back to the far plane, the whole scene but the ice is drawn again turned
   * upside down about the ice, and the ice blends over it by its Fresnel. Everything else comes after.
   */
  private drawPond(mesh: MeshGL, pond: Pond, p: Program) {
    const gl = this.gl
    const I = 4
    const ice = mesh.count - pond.start
    gl.drawElements(gl.TRIANGLES, pond.groundEnd, gl.UNSIGNED_INT, 0)
    // the reflection is the whole scene again, so it is held to the ice's own box on screen; drawn
    // unbounded, its rasterising alone pushed the busiest frames of a shake past 16.7 ms
    const box = this.pondBox(pond)
    if (box) {
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(box[0], box[1], box[2], box[3])
    }
    gl.enable(gl.STENCIL_TEST)
    gl.stencilFunc(gl.ALWAYS, 1, 0xff)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
    gl.depthMask(false)
    setU(gl, p, { uMode: 1, uIceY: pond.y })
    gl.drawElements(gl.TRIANGLES, ice, gl.UNSIGNED_INT, pond.start * I)
    gl.stencilFunc(gl.EQUAL, 1, 0xff)
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
    gl.depthMask(true)
    gl.depthFunc(gl.ALWAYS)
    gl.colorMask(false, false, false, false)
    gl.useProgram(this.p.far.prog)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.colorMask(true, true, true, true)
    gl.depthFunc(gl.LESS)
    gl.useProgram(p.prog)
    gl.bindVertexArray(mesh.vao)
    setU(gl, p, { uMode: 2 })
    gl.drawElements(gl.TRIANGLES, pond.start, gl.UNSIGNED_INT, 0)
    setU(gl, p, { uMode: 3 })
    gl.depthFunc(gl.ALWAYS)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.SRC_ALPHA, gl.ZERO, gl.ONE)
    gl.drawElements(gl.TRIANGLES, ice, gl.UNSIGNED_INT, pond.start * I)
    gl.disable(gl.BLEND)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.STENCIL_TEST)
    gl.disable(gl.SCISSOR_TEST)
    setU(gl, p, { uMode: 0 })
    gl.drawElements(gl.TRIANGLES, pond.start - pond.groundEnd, gl.UNSIGNED_INT, pond.groundEnd * I)
  }

  /** Where a point in the water shows on the interior target, through the glass and the water: lensMap in the shaders. */
  private lensPoint(P: V3): [number, number] | null {
    const lut = this.lensLut
    if (!lut) return null
    const e = this.cam.eye
    const D = Math.hypot(e[0], e[1], e[2])
    const ez: V3 = [e[0] / D, e[1] / D, e[2] / D]
    const z = P[0] * ez[0] + P[1] * ez[1] + P[2] * ez[2]
    const pp: V3 = [P[0] - z * ez[0], P[1] - z * ez[1], P[2] - z * ez[2]]
    const r = Math.hypot(pp[0], pp[1], pp[2])
    const u: V3 = r > 1e-6 ? [pp[0] / r, pp[1] / r, pp[2] / r] : [1, 0, 0]
    const x = clamp(Math.hypot(P[0], P[1], P[2]) / RI, 0, 1) * (LENS_NR - 1)
    const y = (Math.atan2(r, z) / Math.PI) * (LENS_NT - 1)
    const i0 = clamp(Math.floor(x), 0, LENS_NR - 2), j0 = clamp(Math.floor(y), 0, LENS_NT - 2)
    const fx = x - i0, fy = y - j0
    const at = (i: number, j: number, c: number) => lut[(j * LENS_NR + i) * 2 + c]
    const L = [0, 1].map((c) => mix(mix(at(i0, j0, c), at(i0 + 1, j0, c), fx), mix(at(i0, j0 + 1, c), at(i0 + 1, j0 + 1, c), fx), fy))
    const sn = Math.sin(L[0]), cs = Math.cos(L[0])
    const d: V3 = [R * (sn * u[0] + cs * ez[0]) - e[0], R * (sn * u[1] + cs * ez[1]) - e[1], R * (sn * u[2] + cs * ez[2]) - e[2]]
    const ds = Math.hypot(d[0], d[1], d[2])
    const f = (ds + L[1]) / ds
    const Q: V3 = [e[0] + d[0] * f, e[1] + d[1] * f, e[2] + d[2] * f]
    const M = this.VP
    const w = M[3] * Q[0] + M[7] * Q[1] + M[11] * Q[2] + M[15]
    return [((M[0] * Q[0] + M[4] * Q[1] + M[8] * Q[2] + M[12]) / w * 0.5 + 0.5) * this.W, ((M[1] * Q[0] + M[5] * Q[1] + M[9] * Q[2] + M[13]) / w * 0.5 + 0.5) * this.H]
  }

  /** The ice's box on the interior target (x, y, w, h, within glassBox), or null before the lens is known. */
  private pondBox(pond: Pond): [number, number, number, number] | null {
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (let i = 0; i < pond.outline.length; i += 2) {
      const lx = pond.outline[i], lz = pond.outline[i + 1]
      const q = this.lensPoint([c * lx + s * lz, pond.y, -s * lx + c * lz])
      if (!q) return null
      x0 = Math.min(x0, q[0])
      x1 = Math.max(x1, q[0])
      y0 = Math.min(y0, q[1])
      y1 = Math.max(y1, q[1])
    }
    const [ox, oy, w, h] = this.iR
    const X0 = clamp(Math.floor(x0) - 3 - ox, 0, w), Y0 = clamp(Math.floor(y0) - 3 - oy, 0, h)
    const X1 = clamp(Math.ceil(x1) + 3 - ox, 0, w), Y1 = clamp(Math.ceil(y1) + 3 - oy, 0, h)
    return [X0, Y0, Math.max(0, X1 - X0), Math.max(0, Y1 - Y0)]
  }

  // ---------------------------------------------------------------- timeline

  /** seconds since the hand-off */
  time(now = performance.now()) {
    if (this.frozen !== null) return this.frozen
    if (this.reduce) return 40
    return (now - this.gg.t0) / 1000 - this.handoff
  }

  private setPhase(p: Phase) {
    if (p === this.phase) return
    this.phase = p
    this.hooks.phase?.(p)
  }

  /** time at which every surface interval of the current scene has finished building */
  private restAt() {
    const iv = this.ivs.get(this.current)
    if (!iv?.length) return Infinity
    const last = iv[iv.length - 1]
    return last.r + last.fill + 1.2
  }

  canPlay(t = this.time()) {
    return t > SHOW.pour + 0.4
  }

  /** Shake: everything lifts and the same scene settles again. */
  shake(strength = 1) {
    const t = this.time()
    if (this.reduce || !this.canPlay(t) || t - this.lastShake < 0.35) return false
    this.lastShake = t
    this.event(t, this.current, SHOW.shakeDelay, SHOW.shakeFill, strength)
    this.lagVel += (Math.random() < 0.5 ? -1 : 1) * 2.4 * strength
    return true
  }

  /** Change scene: the light lifts and settles as the next one. */
  async setScene(id: SceneId) {
    this.want = id
    if (id === this.current) return
    const sg = await this.ensureScene(id)
    let t = this.time()
    if (this.want !== id || id === this.current) return
    if (!this.reduce && !this.canPlay(t) && this.frozen === null) {
      if (t < SHOW.pour - 0.05) {
        // nothing has poured yet, so the light pours into the new scene instead
        this.current = id
        this.grains.pour(sg.targets, SHOW.pour, SHOW.pourLen, SHOW.build, SHOW.fill)
        this.uploadGrains()
        this.ivs.clear()
        this.ivs.set(id, [{ r: SHOW.build, fill: SHOW.fill, d: 1e9 }])
        this.face(id, t, t + 1.6)
        this.dirty = true
        this.hooks.scene?.(id)
        return
      }
      // the first light is already falling: let it land, then whirl
      await new Promise((r) => setTimeout(r, (SHOW.pour + 0.45 - t) * 1000))
      t = this.time()
      if (this.want !== id || id === this.current) return
    }
    if (this.reduce || !this.canPlay(t)) {
      this.current = id
      this.grains.settle(sg.targets)
      this.uploadGrains()
      this.ivs.clear()
      this.ivs.set(id, [{ r: this.reduce ? -1e6 : t, fill: this.reduce ? 0 : 0.01, d: 1e9 }])
      this.face(id, t, t + 1.5)
      this.dirty = true
      this.hooks.scene?.(id)
      return
    }
    this.event(t, id, SHOW.changeDelay, SHOW.changeFill, 1)
    // the globe comes round to the new scene's best side while its light is in the air
    this.face(id, t + 0.25, t + SHOW.changeDelay - 0.2)
    this.hooks.scene?.(id)
  }

  /** the yaw a scene is best met from */
  bestYaw(id: SceneId) {
    return BEST_YAW[id]
  }

  /** Turns the shorter way round to a scene's best side between show times t0 and t1. */
  private face(id: SceneId, t0: number, t1: number) {
    const TAU = Math.PI * 2
    let d = (BEST_YAW[id] - this.yaw) % TAU
    if (d > Math.PI) d -= TAU
    else if (d < -Math.PI) d += TAU
    this.turn = null
    if (Math.abs(d) < 0.1) return
    this.yawVel = 0
    // without motion, or before there is anything to see, the new side is simply there
    if (this.reduce || !Number.isFinite(t0)) {
      this.yaw += d
      return
    }
    this.turn = { from: this.yaw, by: d, t0, t1 }
  }

  /** The visitor has taken hold of the globe, so it stops turning by itself. */
  hold() {
    this.turn = null
  }

  private event(E: number, next: SceneId, delay: number, fill: number, strength: number) {
    const prev = this.scenes.get(this.current)!
    const sg = this.scenes.get(next)!
    // the old surface dissolves from now
    const old = this.ivs.get(this.current) ?? []
    for (const iv of old) iv.d = Math.min(iv.d, E)
    this.ivs.set(this.current, old.filter((iv) => iv.r < iv.d + 1.05))
    const R = E + delay
    this.grains.event(E, this.lag, sg.targets, prev.hr, R, fill)
    this.uploadGrains()
    const list = (this.ivs.get(next) ?? []).filter((iv) => iv.r < iv.d + 1.05 && iv.d + 1.3 > E)
    list.push({ r: R, fill, d: 1e9 })
    while (list.length > 4) list.shift()
    this.ivs.set(next, list)
    this.current = next
    // the snow whirls too
    let slot = 0
    let oldest = Infinity
    for (let i = 0; i < 4; i++) {
      const at = this.kicks[i * 4]
      if (this.kicks[i * 4 + 1] <= 0) {
        slot = i
        oldest = -Infinity
        break
      }
      if (at < oldest) {
        oldest = at
        slot = i
      }
    }
    this.swirl0 += this.kicks[slot * 4 + 1] * 2.2
    this.kicks[slot * 4] = E
    this.kicks[slot * 4 + 1] = 0.6 * strength
    this.setPhase("whirling")
    this.dirty = true
  }

  // ---------------------------------------------------------------- loop

  start() {
    if (this.running) return
    this.running = true
    this.lastNow = performance.now()
    const loop = (now: number) => {
      if (!this.running) return
      this.raf = requestAnimationFrame(loop)
      this.tick(now)
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop() {
    this.running = false
    cancelAnimationFrame(this.raf)
  }

  invalidate() {
    this.dirty = true
  }

  private tick(now: number) {
    const dt = Math.min(0.05, (now - this.lastNow) / 1000)
    this.lastNow = now
    // turning: inertia, and the water lagging behind the glass
    if (this.turn && (this.dragging || this.yawVel !== 0)) this.turn = null
    const tr = this.turn
    const moving = tr !== null || Math.abs(this.yawVel) > 1e-4 || Math.abs(this.lag) > 1e-4 || Math.abs(this.lagVel) > 1e-4
    if (tr) {
      const u = smoothstep(tr.t0, tr.t1, this.time(now))
      this.turnBy(tr.from + tr.by * u - this.yaw)
      if (u >= 1) this.turn = null
    } else if (!this.dragging) {
      this.yaw += this.yawVel * dt
      this.yawVel *= Math.exp(-dt * 3.2)
      if (Math.abs(this.yawVel) < 1e-4) this.yawVel = 0
    }
    const kS = 7, cS = 2 * Math.sqrt(kS) * 0.55
    this.lagVel += (-kS * this.lag - cS * this.lagVel) * dt
    this.lag += this.lagVel * dt
    this.lag = clamp(this.lag, -2.5, 2.5)
    if (this.reduce && !this.dirty && !moving && !this.dragging) return
    this.dirty = false
    this.draw(now)
    if (this.started) {
      this.frameTimes.push(dt * 1000)
      if (this.frameTimes.length > 2400) this.frameTimes.splice(0, 1200)
      this.govern(dt)
    } else {
      this.started = true
      this.hooks.firstFrame?.()
    }
  }

  /** turning, driven by input; the water inside does not turn at once */
  dragging = false
  turnBy(d: number) {
    this.yaw += d
    this.lag -= d * 0.85
    this.dirty = true
  }

  private govern(dt: number) {
    if (this.reduce || this.frozen !== null) return
    this.slow = dt > 0.0205 ? this.slow + 1 : Math.max(0, this.slow - 0.5)
    if (this.slow > 45 && this.dprCap > 1) {
      this.dprCap = Math.max(1, Math.min(this.dpr, this.dprCap) - 0.25)
      this.slow = 0
      this.resize()
    }
  }

  // ---------------------------------------------------------------- draw

  draw(now = performance.now()) {
    const gl = this.gl
    const t = this.time(now)
    const k = this.k
    const tg = (now - this.gg.t0) / 1000
    if (this.handoff !== Infinity && tg >= this.handoff && !this.gg.handoff) this.gg.handoff = this.handoff
    const sh = SHOW
    // arrival
    const room = this.reduce ? 1 : mix(0.2, 1, smoothstep(-0.2, 2.6, t))
    const weave = this.reduce ? 1 : smoothstep(0.2, 2.15, t)
    const ring: [number, number] = this.reduce ? [0, 0] : [Math.PI * smoothstep(0, 0.8, t), smoothstep(-0.05, 0.12, t) * (1 - smoothstep(1.1, 2.6, t)) * 0.7]
    // phase
    if (!this.reduce) {
      if (t < sh.pour) this.setPhase("arriving")
      else if (this.phase === "arriving") this.setPhase("filling")
      else if (t > this.restAt()) this.setPhase("resting")
    }
    const flakes = this.reduce ? 1 : smoothstep(sh.build + 0.55 * sh.fill, sh.build + sh.fill + 1.5, t)

    // orientation
    const c = Math.cos(this.yaw), s = Math.sin(this.yaw)
    const rot = new Float32Array([c, 0, -s, 0, 1, 0, s, 0, c])
    const toWorld = (p: V3 | Float32Array): V3 => [c * p[0] + s * p[2], p[1], -s * p[0] + c * p[2]]

    // lights: the scene's own, and the grains in flight, gathered into a few clusters
    const L: { pos: V3; col: V3; p: number }[] = []
    let glowSum: V3 = [0, 0, 0]
    for (const [id, sg] of this.scenes) {
      const iv = this.ivs.get(id)
      if (!iv?.length) continue
      for (const l of sg.lights) {
        if (l.power <= 0) continue
        const on = onFactor(iv, l.on, l.pos, sg.hr, t)
        if (on <= 0.001) continue
        // candlelight breathes: two slow sines per flame, out of step with each other and with their neighbours
        const fl = l.flicker ? 1 - l.flicker * (0.5 + 0.25 * Math.sin(t * 7.3 + l.pos[0] * 41) + 0.25 * Math.sin(t * 11.7 + l.pos[2] * 53)) : 1
        const pw = l.power * on * k.sceneLight * fl
        L.push({ pos: toWorld(l.pos), col: l.col, p: pw })
        glowSum = [glowSum[0] + l.col[0] * pw, glowSum[1] + l.col[1] * pw, glowSum[2] + l.col[2] * pw]
      }
    }
    const g = this.grains
    const bins = new Float32Array(8 * 4)
    const tmp = new Float32Array(3)
    let grainSum = 0
    for (let j = 0; j < this.sample.length; j++) {
      const i = this.sample[j]
      const st = g.path(i, t, this.lag, tmp)
      if (st === 0) continue
      let b = g.glow(i, t, st)
      // light resting on a surface is already in the surface's glow; drifting light still lights its surroundings
      if (st === 2 && g.C[i * 4 + 1] < 2.5) b = Math.max(0, b - 0.6)
      if (b <= 0.01) continue
      const a = Math.atan2(tmp[0], tmp[2])
      const bin = ((Math.floor(((a + Math.PI) / (2 * Math.PI)) * 8) % 8) + 8) % 8
      bins[bin * 4] += tmp[0] * b
      bins[bin * 4 + 1] += tmp[1] * b
      bins[bin * 4 + 2] += tmp[2] * b
      bins[bin * 4 + 3] += b
      grainSum += b
    }
    const scaleG = k.grainPower / (1.6 * this.sample.length)
    for (let b = 0; b < 8; b++) {
      const w = bins[b * 4 + 3]
      if (w <= 0) continue
      const pw = w * scaleG
      if (pw < 0.0004) continue
      L.push({ pos: toWorld([bins[b * 4] / w, bins[b * 4 + 1] / w, bins[b * 4 + 2] / w]), col: GRAIN_COL, p: pw })
    }
    const gs = grainSum * scaleG
    glowSum = [glowSum[0] + GRAIN_COL[0] * gs, glowSum[1] + GRAIN_COL[1] * gs, glowSum[2] + GRAIN_COL[2] * gs]
    L.sort((a, b) => b.p - a.p)
    const NL = Math.min(16, L.length)
    const lights = new Float32Array(32 * 4)
    for (let i = 0; i < NL; i++) {
      const l = L[i]
      lights.set([l.pos[0], l.pos[1], l.pos[2], 0, l.col[0] * l.p, l.col[1] * l.p, l.col[2] * l.p, 0], i * 8)
    }
    const glow: V3 = [glowSum[0] * k.glow, glowSum[1] * k.glow, glowSum[2] * k.glow]

    // shadow camera along the key light
    const kd = ENV_KEY_DIR
    this.SVP = mul(ortho(-1.05, 1.05, -1.05, 1.05, 0.5, 7), lookAt([kd[0] * 3.5, kd[1] * 3.5, kd[2] * 3.5], [0, -0.1, 0]))

    const W = this.W, H = this.H
    const pxPerUnit = H / (2 * this.cam.d * Math.tan(this.cam.fov / 2))
    const keyCol: V3 = [KEY_COL[0] * ENV_KEY_POWER * k.key * room, KEY_COL[1] * ENV_KEY_POWER * k.key * room, KEY_COL[2] * ENV_KEY_POWER * k.key * room]
    const U: Record<string, UVal> = {
      uTime: t,
      uEye: this.cam.eye,
      uC: [0, 0, 0],
      uRot: rot,
      uVP: this.VP,
      uInvVP: this.invVP,
      uSVP: this.SVP,
      uSH: ENV_SH,
      uRoom: room * k.room,
      uLights: lights,
      uNL: NL,
      uKeyDir: kd,
      uKeyCol: keyCol,
      uLightsOn: 1,
      uLag: this.lag,
      uDrift: this.reduce ? 0 : 1,
      uPx: [2 / W, 2 / H],
      uFadeAll: 1,
      uGlow: glow,
      uRing: ring,
      uWeave: weave,
      uRes: [W, H],
      uIntR: [this.iR[0] / W, this.iR[1] / H, this.iR[2] / W, this.iR[3] / H],
      uBgLift: k.bgLift,
      uFocus: this.cam.d + k.focus,
      uEnv: 0,
      uLens: 1,
      uShadow: 2,
      uCaustic: 3,
      uBg: 4,
      uExt: 5,
      uInt: 6,
      uSrc: 7,
      uDof: 8,
      uBloom: 9,
    }
    const bind = (unit: number, tex: WebGLTexture) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, tex)
    }
    bind(0, this.envTex)
    bind(1, this.lensTex)
    bind(3, this.caustic)
    bind(4, this.bgT.tex)
    for (let u = 5; u < 10; u++) bind(u, null as unknown as WebGLTexture)

    const visible: SceneGL[] = []
    for (const [id, sg] of this.scenes) {
      const iv = this.ivs.get(id)
      if (!iv?.length) continue
      if (iv.every((x) => x.d + 1.3 < t || x.r > x.d + 1.05)) continue
      visible.push(sg)
    }
    const ivU = (id: SceneId) => {
      const a = new Float32Array(16).fill(0)
      const iv = this.ivs.get(id) ?? []
      for (let i = 0; i < 4; i++) {
        const x = iv[i]
        if (x) a.set([x.r, x.fill, x.d, 0], i * 4)
        else a.set([1e9, 0, 0, 0], i * 4)
      }
      return a
    }

    // 1. key-light shadow of the miniature
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowT.fb)
    gl.viewport(0, 0, this.shadowT.w, this.shadowT.h)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(1.5, 2)
    let p = this.p.shadow
    gl.useProgram(p.prog)
    setU(gl, p, U)
    for (const sg of visible) {
      setU(gl, p, { uIv: ivU(sg.id), uHR: sg.hr })
      gl.bindVertexArray(sg.mesh.vao)
      gl.drawElements(gl.TRIANGLES, sg.mesh.count, gl.UNSIGNED_INT, 0)
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    bind(2, this.shadowT.tex)

    // 2. inside the water: the miniature, the snow, the grains, all drawn through the lens
    const it = this.intT!
    const ms = this.msT
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms ? ms.fb : it.fb)
    gl.viewport(0, 0, it.w, it.h)
    // the water's own box: projection and pixel size carried into it
    const Ui = { uVP: this.VPi, uPx: [2 / it.w, 2 / it.h] }
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)
    if (weave > 0.3) {
      p = this.p.mesh
      gl.useProgram(p.prog)
      setU(gl, p, U)
      setU(gl, p, Ui)
      // a scene with a pond goes first, so its ice can clear the depth under itself for the reflection
      for (const sg of [...visible].sort((a, b) => Number(!!b.pond) - Number(!!a.pond))) {
        setU(gl, p, { uIv: ivU(sg.id), uHR: sg.hr, uMode: 0 })
        gl.bindVertexArray(sg.mesh.vao)
        if (sg.pond) this.drawPond(sg.mesh, sg.pond, p)
        else gl.drawElements(gl.TRIANGLES, sg.mesh.count, gl.UNSIGNED_INT, 0)
      }
      gl.depthMask(false)
      gl.enable(gl.BLEND)
      if (flakes > 0.001) {
        p = this.p.flake
        gl.useProgram(p.prog)
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
        setU(gl, p, U)
        setU(gl, p, Ui)
        setU(gl, p, { uSize: k.flakeSize * pxPerUnit, uAmount: flakes, uKick: this.kicks, uSwirl0: this.swirl0, uFlakeDof: [this.cam.d + k.focus, k.aperture * H] })
        gl.bindVertexArray(this.flakeVAO)
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.tier.flakes)
      }
      p = this.p.grain
      gl.useProgram(p.prog)
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
      setU(gl, p, U)
      setU(gl, p, Ui)
      setU(gl, p, { uSize: Math.max(1.2, k.grainSize * pxPerUnit) })
      gl.bindVertexArray(this.grainVAO)
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, g.n)
      gl.disable(gl.BLEND)
      gl.depthMask(true)
    }
    if (ms) resolveMS(gl, ms, it)

    // 3. outside: the table and the room, then the turned base
    const et = this.extT!
    const ems = this.extMS()
    gl.bindFramebuffer(gl.FRAMEBUFFER, ems ? ems.fb : et.fb)
    gl.viewport(0, 0, W, H)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.depthFunc(gl.ALWAYS)
    p = this.p.bg
    gl.useProgram(p.prog)
    setU(gl, p, U)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.depthFunc(gl.LESS)
    p = this.p.base
    gl.useProgram(p.prog)
    setU(gl, p, U)
    gl.bindVertexArray(this.base.vao)
    gl.drawElements(gl.TRIANGLES, this.base.count, gl.UNSIGNED_INT, 0)
    gl.disable(gl.DEPTH_TEST)
    if (ems) resolveMS(gl, ems, et)

    // 4. the glass, composited over both
    bind(5, et.tex)
    bind(6, it.tex)
    const ht = this.hdrT!
    gl.bindFramebuffer(gl.FRAMEBUFFER, ht.fb)
    p = this.p.glass
    gl.useProgram(p.prog)
    setU(gl, p, U)
    gl.bindVertexArray(this.empty)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    bind(5, null as unknown as WebGLTexture)
    bind(6, null as unknown as WebGLTexture)

    // 5. tight bloom
    bind(7, ht.tex)
    p = this.p.down
    gl.useProgram(p.prog)
    let src = ht
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      const dst = this.bloom[i]
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb)
      gl.viewport(0, 0, dst.w, dst.h)
      bind(7, src.tex)
      setU(gl, p, { uSrc: 7, uTexel: [1 / src.w, 1 / src.h], uThresh: i === 0 ? k.thresh : 0 })
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      src = dst
    }
    p = this.p.up
    gl.useProgram(p.prog)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE)
    gl.blendColor(k.bloomFalloff, k.bloomFalloff, k.bloomFalloff, 1)
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      const dst = this.bloom[i]
      const from = this.bloom[i + 1]
      gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fb)
      gl.viewport(0, 0, dst.w, dst.h)
      bind(7, from.tex)
      setU(gl, p, { uSrc: 7, uTexel: [1 / from.w, 1 / from.h] })
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.disable(gl.BLEND)

    // 6. depth of field at half resolution
    const focus = this.cam.d + k.focus
    const aperture = k.aperture * this.dofT!.h
    const maxR = k.maxR * (this.dofT!.h / 900)
    bind(7, ht.tex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.dofT!.fb)
    gl.viewport(0, 0, this.dofT!.w, this.dofT!.h)
    p = this.p.dof
    gl.useProgram(p.prog)
    setU(gl, p, { uSrc: 7, uTexel: [1 / this.dofT!.w, 1 / this.dofT!.h], uFocus: focus, uAperture: aperture, uMaxR: maxR })
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    // 7. to the screen
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, W, H)
    bind(8, this.dofT!.tex)
    bind(9, this.bloom[0].tex)
    p = this.p.final
    gl.useProgram(p.prog)
    setU(gl, p, { uSrc: 7, uDof: 8, uBloom: 9, uBloomK: k.bloomK, uExpo: k.expo, uFocus: focus, uAperture: aperture * 2, uMaxR: maxR * 2, uRes: [W, H] })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
  }

  /** frame-time summary over the last n frames, in milliseconds */
  stats(n = 1200) {
    const a = this.frameTimes.slice(-n).sort((x, y) => x - y)
    if (!a.length) return null
    const q = (f: number) => a[Math.min(a.length - 1, Math.floor(f * a.length))]
    return { frames: a.length, median: q(0.5), p95: q(0.95), worst: a[a.length - 1], dpr: this.dpr, W: this.W, H: this.H }
  }
}
