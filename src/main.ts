import { Engine, type Phase } from "./engine/engine"
import type { SceneId } from "./engine/scenes"

const SCENES: Record<SceneId, { name: string; alt: string }> = {
  cottage: {
    name: "Cottage",
    alt: "A snowy cottage with lit windows and a fir tree hung with lights, while snow falls slowly around it.",
  },
  village: {
    name: "Village",
    alt: "A white church with a tall steeple, lit stained-glass windows and a glowing belfry, among small lit houses, gas lamps and a lit tree, while snow falls slowly around them.",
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
  let drag: { id: number; x: number; y: number; x0: number; y0: number; t: number; vx: number; vy: number; moved: boolean } | null = null
  stage.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return
    if (drag) return
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t: e.timeStamp, vx: 0, vy: 0, moved: false }
    try {
      stage.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
    engine.dragging = true
    engine.yawVel = 0
  })
  stage.addEventListener("pointermove", (e) => {
    if (!drag || e.pointerId !== drag.id) return
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) >= 4) drag.moved = true
    const dt = Math.max(4, e.timeStamp - drag.t) / 1000
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    drag.x = e.clientX
    drag.y = e.clientY
    drag.t = e.timeStamp
    engine.turnBy(dx * turnPerPx())
    const a = 1 - Math.exp(-dt / 0.06)
    drag.vx += (dx / dt - drag.vx) * a
    drag.vy += (dy / dt - drag.vy) * a
    // a quick flick in any direction shakes it
    const size = Math.min(stage.clientWidth, stage.clientHeight)
    const speed = Math.hypot(drag.vx, drag.vy) / size
    if (speed > 2.4 && !reduce) engine.shake(Math.min(1.6, speed / 2.4))
  })
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.id) return
    engine.dragging = false
    const stale = e.timeStamp - drag.t > 80
    engine.yawVel = reduce || stale ? 0 : Math.max(-6, Math.min(6, drag.vx * turnPerPx()))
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
    },
  })
}
