export type GL = WebGL2RenderingContext

export interface Program {
  prog: WebGLProgram
  u: Record<string, WebGLUniformLocation | null>
  t: Record<string, number>
}

export type UVal = number | boolean | ArrayLike<number>

const HEADER = "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\n"

/** Compiles without blocking; call link() once KHR_parallel_shader_compile reports done. */
export function compile(gl: GL, vs: string, fs: string, label: string) {
  const mk = (type: number, src: string) => {
    const s = gl.createShader(type)!
    gl.shaderSource(s, HEADER + src)
    gl.compileShader(s)
    return s
  }
  const v = mk(gl.VERTEX_SHADER, vs)
  const f = mk(gl.FRAGMENT_SHADER, fs)
  const prog = gl.createProgram()!
  gl.attachShader(prog, v)
  gl.attachShader(prog, f)
  gl.linkProgram(prog)
  return { prog, v, f, label }
}

export type Pending = ReturnType<typeof compile>

export function finish(gl: GL, p: Pending): Program {
  if (!gl.getProgramParameter(p.prog, gl.LINK_STATUS)) {
    const log = [gl.getShaderInfoLog(p.v), gl.getShaderInfoLog(p.f), gl.getProgramInfoLog(p.prog)].filter(Boolean).join("\n")
    throw new Error(`shader ${p.label}: ${log}`)
  }
  const u: Record<string, WebGLUniformLocation | null> = {}
  const t: Record<string, number> = {}
  const n = gl.getProgramParameter(p.prog, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p.prog, i)!
    const name = info.name.replace(/\[0\]$/, "")
    u[name] = gl.getUniformLocation(p.prog, info.name)
    t[name] = info.type
  }
  return { prog: p.prog, u, t }
}

/** Sets whichever of these uniforms the program actually uses. */
export function setU(gl: GL, p: Program, vals: Record<string, UVal>) {
  for (const k in vals) {
    const loc = p.u[k]
    if (!loc) continue
    const v = vals[k]
    const a = v as ArrayLike<number>
    switch (p.t[k]) {
      case gl.FLOAT:
        if (typeof v === "number") gl.uniform1f(loc, v)
        else gl.uniform1fv(loc, a as Float32Array)
        break
      case gl.FLOAT_VEC2: gl.uniform2fv(loc, a as Float32Array); break
      case gl.FLOAT_VEC3: gl.uniform3fv(loc, a as Float32Array); break
      case gl.FLOAT_VEC4: gl.uniform4fv(loc, a as Float32Array); break
      case gl.FLOAT_MAT3: gl.uniformMatrix3fv(loc, false, a as Float32Array); break
      case gl.FLOAT_MAT4: gl.uniformMatrix4fv(loc, false, a as Float32Array); break
      default: gl.uniform1i(loc, typeof v === "boolean" ? +v : (v as number))
    }
  }
}

export function ready(gl: GL, ext: KHR_parallel_shader_compile | null, ps: Pending[]) {
  if (!ext) return true
  return ps.every((p) => gl.getProgramParameter(p.prog, ext.COMPLETION_STATUS_KHR))
}

export interface Target {
  fb: WebGLFramebuffer
  tex: WebGLTexture
  depth?: WebGLTexture
  w: number
  h: number
}

export function texture(gl: GL, w: number, h: number, internal: number, format: number, type: number, filter: number = gl.LINEAR, data: ArrayBufferView | null = null) {
  const t = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter === gl.LINEAR_MIPMAP_LINEAR ? gl.LINEAR : filter)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return t
}

export function target(gl: GL, w: number, h: number, opts: { float?: boolean; depth?: boolean; stencil?: boolean; filter?: number; rg?: boolean } = {}): Target {
  const internal = opts.rg ? gl.RG16F : opts.float === false ? gl.RGBA8 : gl.RGBA16F
  const format = opts.rg ? gl.RG : gl.RGBA
  const type = opts.float === false ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT
  const tex = texture(gl, w, h, internal, format, type, opts.filter ?? gl.LINEAR)
  const fb = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
  let depth: WebGLTexture | undefined
  if (opts.stencil) {
    depth = texture(gl, w, h, gl.DEPTH24_STENCIL8, gl.DEPTH_STENCIL, gl.UNSIGNED_INT_24_8, gl.NEAREST)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
  } else if (opts.depth) {
    depth = texture(gl, w, h, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  return { fb, tex, depth, w, h }
}

export function depthTarget(gl: GL, size: number): Target {
  const depth = texture(gl, size, size, gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, gl.NEAREST)
  const tex = depth
  const fb = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
  gl.drawBuffers([gl.NONE])
  gl.readBuffer(gl.NONE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  return { fb, tex, depth, w: size, h: size }
}

export function freeTarget(gl: GL, t: Target | undefined) {
  if (!t) return
  gl.deleteFramebuffer(t.fb)
  gl.deleteTexture(t.tex)
  if (t.depth && t.depth !== t.tex) gl.deleteTexture(t.depth)
}

/** A multisampled half-float colour and depth-stencil pair, resolved into a texture target with blit(). */
export interface MSTarget {
  fb: WebGLFramebuffer
  color: WebGLRenderbuffer
  depth: WebGLRenderbuffer
  w: number
  h: number
}

/** The most samples (up to max) the device offers for half-float colour; 0 means no multisampling. */
export function msSamples(gl: GL, max = 4) {
  const s = gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES) as Int32Array | null
  if (!s || !s.length) return 0
  const fit = Array.from(s).filter((n) => n <= max)
  return fit.length ? Math.max(...fit) : 0
}

export function msTarget(gl: GL, w: number, h: number, samples: number): MSTarget | undefined {
  if (samples < 2) return undefined
  const fb = gl.createFramebuffer()!
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb)
  const color = gl.createRenderbuffer()!
  gl.bindRenderbuffer(gl.RENDERBUFFER, color)
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA16F, w, h)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
  const depth = gl.createRenderbuffer()!
  gl.bindRenderbuffer(gl.RENDERBUFFER, depth)
  gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH24_STENCIL8, w, h)
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, depth)
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  gl.bindRenderbuffer(gl.RENDERBUFFER, null)
  const t = { fb, color, depth, w, h }
  if (!ok) {
    freeMS(gl, t)
    return undefined
  }
  return t
}

export function freeMS(gl: GL, t: MSTarget | undefined) {
  if (!t) return
  gl.deleteFramebuffer(t.fb)
  gl.deleteRenderbuffer(t.color)
  gl.deleteRenderbuffer(t.depth)
}

/** Resolves the multisampled colour into dst; depth and stencil are thrown away. */
export function resolveMS(gl: GL, ms: MSTarget, dst: Target) {
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.fb)
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fb)
  gl.blitFramebuffer(0, 0, ms.w, ms.h, 0, 0, dst.w, dst.h, gl.COLOR_BUFFER_BIT, gl.NEAREST)
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.fb)
  gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_STENCIL_ATTACHMENT])
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null)
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null)
}

export interface MeshGL {
  vao: WebGLVertexArrayObject
  count: number
  index: boolean
}

/** Interleaved float attributes; layout lists component counts in location order. */
export function meshVAO(gl: GL, data: Float32Array, layout: number[], indices?: Uint32Array): MeshGL {
  const vao = gl.createVertexArray()!
  gl.bindVertexArray(vao)
  const buf = gl.createBuffer()!
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
  const stride = layout.reduce((a, b) => a + b, 0) * 4
  let off = 0
  layout.forEach((n, i) => {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, n, gl.FLOAT, false, stride, off)
    off += n * 4
  })
  let count = data.length / (stride / 4)
  if (indices) {
    const ib = gl.createBuffer()!
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW)
    count = indices.length
  }
  gl.bindVertexArray(null)
  return { vao, count, index: !!indices }
}
