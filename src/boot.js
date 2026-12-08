// Inlined into <head> by vite.config.ts so the first light moves before any
// bundle arrives. It owns the framing math the engine also uses, so the mote
// lands exactly where the WebGL collar will be drawn.
;(function () {
  var w = window
  document.documentElement.classList.add("js")
  var T0 = performance.now()
  var reduce = !!(w.matchMedia && w.matchMedia("(prefers-reduced-motion: reduce)").matches)
  var EL = (15 * Math.PI) / 180
  var FOV = (24 * Math.PI) / 180

  // How much of the screen the header and the dock take, once they are laid out.
  function band(H) {
    var d = document.querySelector(".dock"), h = document.querySelector(".top")
    if (!d || !h) return null
    var top = H
    for (var c = d.firstElementChild; c; c = c.nextElementSibling) {
      var r = c.getBoundingClientRect()
      if (r.height > 2) top = Math.min(top, r.top)
    }
    var hb = h.getBoundingClientRect().bottom
    if (top >= H || hb <= 0) return null
    return [hb + 12, H - top + 12]
  }

  // Camera that keeps the globe and base inside the space the controls leave.
  function frame(W, H) {
    var t = Math.tan(FOV / 2)
    var aspect = W / H
    var portrait = aspect < 0.9
    var b = band(H)
    var uiTop = b ? b[0] : portrait ? Math.min(80, H * 0.1) : Math.min(60, H * 0.08)
    var uiBot = b ? b[1] : portrait ? Math.min(140, H * 0.17) : Math.min(160, H * 0.18)
    var usable = (H - uiTop - uiBot) / H
    // the globe's top to the front of the base's foot, as the tilted camera sees it
    var objH = 2.72
    var objW = 2.1
    var d = Math.max(objH / (2 * t * usable * 0.94), objW / (2 * t * aspect * (portrait ? 0.94 : 0.8)))
    var shiftNdc = (uiBot - uiTop) / H
    var cy = -0.3 - shiftNdc * d * t
    var target = [0, cy, 0]
    var eye = [0, cy + d * Math.sin(EL), d * Math.cos(EL)]
    return { eye: eye, target: target, fov: FOV, d: d, portrait: portrait }
  }

  function project(f, W, H, p) {
    var ex = f.eye, tg = f.target
    var zx = ex[0] - tg[0], zy = ex[1] - tg[1], zz = ex[2] - tg[2]
    var zl = Math.hypot(zx, zy, zz)
    zx /= zl; zy /= zl; zz /= zl
    var xx = zz, xz = -zx
    var xl = Math.hypot(xx, xz)
    xx /= xl; xz /= xl
    var yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx
    var dx = p[0] - ex[0], dy = p[1] - ex[1], dz = p[2] - ex[2]
    var vx = dx * xx + dz * xz
    var vy = dx * yx + dy * yy + dz * yz
    var vz = dx * zx + dy * zy + dz * zz
    var t = Math.tan(f.fov / 2)
    var nx = vx / (-vz * t * (W / H))
    var ny = vy / (-vz * t)
    return [(nx * 0.5 + 0.5) * W, (0.5 - ny * 0.5) * H]
  }

  var LAND = 1.7
  var COLLAR = [0, -0.79, 0.64]
  function motePos(t, W, H) {
    var f = frame(W, H)
    var land = project(f, W, H, COLLAR)
    var s = Math.min(t / LAND, 1)
    var e = 1 - Math.pow(1 - s, 2.6)
    var x0 = W * 0.5 + Math.min(W, H) * 0.1
    var y0 = -10
    var sway = Math.sin(t * 2.4 + 0.6) * (1 - e) * Math.min(W, H) * 0.07
    var x = x0 + (land[0] - x0) * e + sway
    var y = y0 + (land[1] - y0) * e
    if (t > LAND) y += Math.sin((t - LAND) * 2.2) * 2.5
    return [x, y]
  }

  var gg = (w.__gg = {
    t0: T0,
    reduce: reduce,
    frame: frame,
    project: project,
    motePos: motePos,
    land: LAND,
    handoff: 0,
  })

  if (reduce) return
  var canvas, ctx, dpr
  function size() {
    dpr = Math.min(w.devicePixelRatio || 1, 2)
    canvas.width = Math.round(innerWidth * dpr)
    canvas.height = Math.round(innerHeight * dpr)
  }
  var trail = []
  function tick(now) {
    if (!canvas) {
      canvas = document.getElementById("mote")
      if (!canvas) return requestAnimationFrame(tick)
      ctx = canvas.getContext("2d")
      size()
      w.addEventListener("resize", size)
    }
    var t = (now - T0) / 1000
    var W = innerWidth, H = innerHeight
    var p = motePos(t, W, H)
    trail.unshift(p)
    if (trail.length > 9) trail.pop()
    var fade = gg.handoff ? Math.max(0, 1 - (t - gg.handoff) / 0.45) : 1
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, W, H)
    ctx.globalCompositeOperation = "lighter"
    var pulse = t > LAND ? 0.85 + 0.15 * Math.sin((t - LAND) * 3) : 1
    for (var i = trail.length - 1; i >= 0; i--) {
      var q = trail[i]
      var a = (1 - i / trail.length) * fade * (i ? 0.18 : 1) * pulse
      var r = i ? 7 : 16
      var g = ctx.createRadialGradient(q[0], q[1], 0, q[0], q[1], r)
      g.addColorStop(0, "rgba(255,244,214," + a + ")")
      g.addColorStop(0.18, "rgba(255,206,128," + a * 0.75 + ")")
      g.addColorStop(1, "rgba(255,170,70,0)")
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(q[0], q[1], r, 0, 6.2832)
      ctx.fill()
    }
    if (fade > 0) requestAnimationFrame(tick)
    else canvas.remove()
  }
  requestAnimationFrame(tick)
})()
