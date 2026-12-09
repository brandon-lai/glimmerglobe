import { Engine, type Phase } from "./engine/engine"
import type { SceneId } from "./engine/scenes"

const SCENES: Record<SceneId, { name: string; alt: string }> = {
  cottage: {
    name: "Cottage",
    alt: "A snowy cottage with lit windows and a fir tree hung with lights, while snow falls slowly around it.",
  },
  village: {
    name: "Village",
    alt: "A white church with a snowy steeple, lit stained-glass windows and a glowing belfry, beside a frozen pond with two skaters, among small lit houses, lanterns, gas lamps and a lit tree, while snow falls slowly around them.",
  },
  grove: {
    name: "Grove",
    alt: "A tall fir lit with candles in a snowy wood, where a deer stands watching, while snow falls slowly around them.",
  },
}
const IDS = Object.keys(SCENES) as SceneId[]

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T
const root = document.documentElement
const stage = $("#stage")
const canvas = $<HTMLCanvasElement>("#gl")
const fadeCanvas = $<HTMLCanvasElement>("#fade")
const desc = $("#desc")
const live = $("#live")
const shakeBtn = $<HTMLButtonElement>("#shake")
const radios = [...document.querySelectorAll<HTMLInputElement>('input[name="scene"]')]
const gg = window.__gg

function say(msg: string) {
  live.textContent = ""
  requestAnimationFrame(() => (live.textContent = msg))
}

// Without WebGL2 the page shows a photograph of the resting cottage, with a
// portrait framing for tall screens. The images are only requested here, so
// visitors with WebGL never download them.
function fallback() {
  root.classList.add("no-gl")
  const still = $<HTMLImageElement>(".still")
  const tall = still.parentElement?.querySelector<HTMLSourceElement>("source")
  if (tall?.dataset.srcset && !tall.srcset) tall.srcset = tall.dataset.srcset
  if (still.dataset.src && !still.src) still.src = still.dataset.src
  stage.removeAttribute("tabindex")
  stage.setAttribute("aria-label", "Snow globe, shown as a still picture.")
  if (!gg.handoff) gg.handoff = Math.max(0.01, (performance.now() - gg.t0) / 1000)
}

const engine = Engine.create(canvas)
if (!engine) fallback()
else run(engine)

function run(engine: Engine) {
  const reduce = engine.reduce
  let ready = false
  // without motion there is no flick, so the hint stops offering one
  if (reduce) {
    $(".hint-fine").textContent = "Drag, or click a side, to turn it. Press S to shake."
    $(".hint-touch").textContent = "Drag, or tap a side, to turn it."
  }
  const setScene = (id: SceneId) => {
    for (const r of radios) r.checked = r.value === id
    desc.textContent = SCENES[id].alt
  }

  engine.hooks.firstFrame = () => root.classList.add("gl-on")
  engine.hooks.phase = (p: Phase) => {
    stage.dataset.phase = p
    shakeBtn.disabled = p === "arriving"
  }
  engine.hooks.scene = (id) => {
    setScene(id)
    say(`${SCENES[id].name}. ${SCENES[id].alt}`)
  }
  shakeBtn.disabled = !reduce

  // Reduced motion: no whirl, a short cross-fade between two still states.
  function crossFade(change: () => void | Promise<void>) {
    const ctx = fadeCanvas.getContext("2d")
    if (ctx) {
      fadeCanvas.width = canvas.width
      fadeCanvas.height = canvas.height
      engine.draw()
      ctx.drawImage(canvas, 0, 0)
      fadeCanvas.style.transition = "none"
      fadeCanvas.style.opacity = "1"
    }
    Promise.resolve(change()).then(() => {
      engine.invalidate()
      requestAnimationFrame(() => {
        fadeCanvas.style.transition = ""
        fadeCanvas.style.opacity = "0"
      })
    })
  }

  let reduceShakes = 0
  function shake(strength = 1): boolean {
    if (!ready) return false
    if (reduce) {
      crossFade(() => {
        engine.frozen = 40 + 7.3 * ++reduceShakes
      })
      return true
    }
    return engine.shake(strength)
  }

  // one step of turn, from an arrow key or a tap on either side
  function step(dir: number) {
    engine.hold()
    if (reduce) engine.turnBy(dir * 0.26)
    else engine.yawVel = Math.max(-3, Math.min(3, engine.yawVel + dir * 1.1))
  }

  let pending: SceneId | null = null
  function choose(id: SceneId) {
    if (!ready) {
      pending = id
      return
    }
    if (reduce) crossFade(() => engine.setScene(id))
    else engine.setScene(id)
  }

  for (const r of radios) r.addEventListener("change", () => r.checked && choose(r.value as SceneId))
  shakeBtn.addEventListener("click", () => {
    if (shake()) say("Shaken.")
  })

  // ---- turning and shaking by hand
  const turnPerPx = () => {
    const f = gg.frame(stage.clientWidth, stage.clientHeight)
    const globePx = stage.clientHeight / (2 * f.d * Math.tan(f.fov / 2))
    return 1.15 / globePx
  }
  // A flick is judged on the whole gesture: every sample from pointerdown on (coalesced ones
  // included) is kept, and the speed is the distance covered in the last 100 ms of samples. A
  // short flick is often only two to five move events, so it is judged again at pointerup, where
  // most flicks end. Touch needs less speed than a mouse: a thumb covers fewer pixels.
  type Sample = { t: number; x: number; y: number }
  type Drag = { id: number; touch: boolean; s: Sample[]; x0: number; y0: number; moved: boolean; moves: number; fast: { t: number; x: number; y: number } | null }
  let drag: Drag | null = null
  let lastGesture: Record<string, unknown> | null = null
  const RELEASE_MS = 100
  const MID_MS = 80
  const need = (touch: boolean) => {
    const size = Math.min(stage.clientWidth, stage.clientHeight) / 1000
    return touch ? Math.max(0.25, 0.55 * size) : Math.max(0.8, 1.1 * size)
  }
  const minDist = (touch: boolean) => (touch ? 30 : 40)
  // where the pointer was at time t, between samples
  function at(s: Sample[], t: number): [number, number] {
    if (t <= s[0].t) return [s[0].x, s[0].y]
    for (let i = 1; i < s.length; i++) {
      const b = s[i]
      if (t > b.t) continue
      const a = s[i - 1]
      const k = (t - a.t) / Math.max(1e-3, b.t - a.t)
      return [a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k]
    }
    const l = s[s.length - 1]
    return [l.x, l.y]
  }
  // velocity, in px/ms, over the last `win` ms of samples, or the whole gesture if it is shorter
  function velocity(s: Sample[], win: number) {
    const l = s[s.length - 1]
    const w = Math.min(win, l.t - s[0].t)
    if (w <= 0) return { vx: 0, vy: 0, v: 0, w: 0 }
    const [x, y] = at(s, l.t - w)
    const vx = (l.x - x) / w
    const vy = (l.y - y) / w
    return { vx, vy, v: Math.hypot(vx, vy), w }
  }
  const strength = (v: number, n: number) => Math.min(1.6, Math.max(1, 0.6 + (0.4 * v) / n))
  function addSample(d: Drag, t: number, x: number, y: number) {
    const l = d.s[d.s.length - 1]
    d.s.push({ t: Math.max(t, l.t + 0.5), x, y })
    while (d.s.length > 2 && d.s[1].t < t - 300) d.s.shift()
  }

  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return
    if (drag) return
    drag = { id: e.pointerId, touch: e.pointerType !== "mouse", s: [{ t: e.timeStamp, x: e.clientX, y: e.clientY }], x0: e.clientX, y0: e.clientY, moved: false, moves: 0, fast: null }
    try {
      stage.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    engine.dragging = true
    engine.yawVel = 0
    engine.hold()
  })
  stage.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return
    const l = drag.s[drag.s.length - 1]
    const dx = e.clientX - l.x
    drag.moves++
    const co = e.getCoalescedEvents?.() ?? []
    for (const c of co.length ? co : [e]) addSample(drag, c.timeStamp, c.clientX, c.clientY)
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) >= 4) drag.moved = true
    engine.turnBy(dx * turnPerPx())
    // Before the pointer lifts, only shaking it back and forth (a fast stroke that reverses the
    // one before) or a very fast stroke shakes it. A quick turn that stops before lifting does not.
    const m = velocity(drag.s, MID_MS)
    const n = need(drag.touch)
    if (!reduce && m.w >= 40 && m.v >= n && m.v * m.w >= minDist(drag.touch) / 2) {
      const ux = m.vx / m.v
      const uy = m.vy / m.v
      const t = drag.s[drag.s.length - 1].t
      const f = drag.fast
      if ((f && ux * f.x + uy * f.y < -0.5 && t - f.t < 400) || (m.v >= 4 * n && m.v * m.w >= minDist(drag.touch))) engine.shake(strength(m.v, n))
      drag.fast = { t, x: ux, y: uy }
    }
  })
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    engine.dragging = false
    const l = drag.s[drag.s.length - 1]
    if (e.type === "pointerup" && Math.hypot(e.clientX - l.x, e.clientY - l.y) > 0.5) {
      engine.turnBy((e.clientX - l.x) * turnPerPx())
      addSample(drag, e.timeStamp, e.clientX, e.clientY)
    }
    const last = drag.s[drag.s.length - 1]
    // a finger that stopped before it lifted is not a flick, and leaves the globe still
    const stale = e.timeStamp - last.t > 100
    const r = velocity(drag.s, RELEASE_MS)
    const n = need(drag.touch)
    const flick = e.type === "pointerup" && !stale && r.v >= n && r.v * r.w >= minDist(drag.touch)
    const shook = flick && !reduce && engine.shake(strength(r.v, n))
    lastGesture = { pointer: e.pointerType, v: +r.v.toFixed(3), need: +n.toFixed(3), dist: +(r.v * r.w).toFixed(1), ms: +(last.t - drag.s[0].t).toFixed(1), win: +r.w.toFixed(1), moves: drag.moves, stale, flick, shook }
    engine.yawVel = reduce || stale ? 0 : Math.max(-6, Math.min(6, r.vx * 1000 * turnPerPx()))
    // a tap on the left or right third turns it a step, for anyone who can't drag
    const tap = e.type === "pointerup" && !drag.moved && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 4
    drag = null
    if (tap) {
      const r = stage.getBoundingClientRect()
      const u = (e.clientX - r.left) / r.width
      if (u < 1 / 3) step(-1)
      else if (u > 2 / 3) step(1)
    }
  }
  stage.addEventListener("pointerup", end)
  stage.addEventListener("pointercancel", end)

  stage.addEventListener("keydown", (e) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      step(e.key === "ArrowLeft" ? -1 : 1)
      e.preventDefault()
    } else if (e.key === " " || e.key === "Enter") {
      if (shake()) say("Shaken.")
      e.preventDefault()
    }
  })
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
    if (e.key === "s" || e.key === "S") {
      if (shake()) say("Shaken.")
    } else if (e.key >= "1" && e.key <= "3") {
      const id = IDS[+e.key - 1]
      setScene(id)
      choose(id)
    }
  })

  // ---- lifecycle
  new ResizeObserver(() => engine.resize()).observe(canvas)
  document.addEventListener("visibilitychange", () => (document.hidden ? engine.stop() : engine.start()))
  engine
    .init()
    .then(() => {
      ready = true
      if (pending) choose(pending)
      if (!document.hidden) engine.start()
      // build the other scenes once the first is underway
      setTimeout(() => IDS.forEach((id) => engine.ensureScene(id)), reduce ? 0 : 6000)
    })
    .catch((err) => {
      console.error(err)
      engine.stop()
      root.classList.remove("gl-on")
      fallback()
    })

  // hooks for verification
  Object.assign(window, {
    __glimmer: {
      engine,
      freeze(t: number | null) {
        engine.frozen = t
        engine.invalidate()
        engine.draw()
      },
      stats: (n?: number) => engine.stats(n),
      shake: (s?: number) => engine.shake(s),
      scene: (id: SceneId) => {
        setScene(id)
        return engine.setScene(id)
      },
      time: () => engine.time(),
      get lastGesture() {
        return lastGesture
      },
    },
  })
}
