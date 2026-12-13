// Scroll director. Native scrolling only: no hijacking, no smoothing library.
// Every frame it reads the scroll position once, derives a continuous story
// time T, then drives the WebGL camera, CSS progress variables and the SVG
// map overlay from the same numbers, so the scene and the DOM never drift.
import { createWorld, type Camera, type Light, type Pane } from './world'
import { allocation, byId, edges, nodes, region, shortestPath, villageNode, warehouseNode, type Vec, contact } from './geo'

const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
const ease = (x: number) => x * x * (3 - 2 * x)
const band = (x: number, a: number, b: number) => clamp((x - a) / (b - a))
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
type Key = { t: number } & Camera

export type Trip = { id: string; from: string; to: string; kits: number; trips: number; path: string[] }
function trips(run: { vehicle_trips: typeof allocation.original.vehicle_trips }, closed: Set<string>): Trip[] {
  return run.vehicle_trips.map((t, i) => {
    const a = warehouseNode(t.warehouse_id).id,
      b = villageNode(t.village_id).id
    return { id: i + ':' + a + b, from: a, to: b, kits: t.kits, trips: t.trips, path: shortestPath(a, b, closed)!.path }
  })
}
export const closure = allocation.closure.road_edge_id
export const originalTrips = trips(allocation.original, new Set())
export const revisedTrips = trips(allocation.revision, new Set([closure]))
export const unreachable = new Set(allocation.revision.unreachable_villages.map((v) => villageNode(v.village_id).id))

export function startDirector(root: HTMLElement, opts: { reduced: () => boolean; paused: () => boolean }) {
  const canvas = root.querySelector<HTMLCanvasElement>('.lp-world')!
  const world = (() => {
    try {
      return createWorld(canvas)
    } catch (error) {
      console.warn('WebGL unavailable, using the still image', error)
      return null
    }
  })()
  root.classList.toggle('no-webgl', !world)
  const svg = root.querySelector<SVGSVGElement>('.lp-map')!
  const chapters = [...root.querySelectorAll<HTMLElement>('[data-ch]')]
  const q = <T extends Element>(s: string) => root.querySelector<T>(s)
  let tops: number[] = [],
    heights: number[] = [],
    vw = innerWidth,
    vh = innerHeight
  function measure() {
    vw = innerWidth
    vh = innerHeight
    tops = chapters.map((c) => c.getBoundingClientRect().top + scrollY)
    heights = chapters.map((c) => c.offsetHeight)
  }
  // Phones and portrait tablets share the stacked composition (see landing.css).
  const compactQuery = matchMedia('(max-width: 760px), (max-aspect-ratio: 4/5) and (max-width: 1100px)')
  const compact = () => compactQuery.matches
  const index = (name: string) => chapters.findIndex((c) => c.dataset.ch === name)

  // Fit the synthetic district into a target rectangle of the viewport.
  function fit(rect: [number, number, number, number], pad = compact() ? 0.17 : 0.07) {
    const [x0, y0, x1, y1] = rect
    const rw = (region.max[0] - region.min[0]) * (1 + pad * 2),
      rh = (region.max[1] - region.min[1]) * (1 + pad * 2)
    const tw = (x1 - x0) * vw,
      th = (y1 - y0) * vh
    const s = Math.max(rw / tw, rh / th)
    const cx = (region.min[0] + region.max[0]) / 2,
      cy = (region.min[1] + region.max[1]) / 2
    const tcx = ((x0 + x1) / 2) * vw,
      tcy = ((y0 + y1) / 2) * vh
    return { x: cx - (tcx - vw / 2) * s, y: cy + (tcy - vh / 2) * s, half: (s * vh) / 2 }
  }
  function frame(half: number, at: Vec, ex: number, ey: number) {
    const s = (half * 2) / vh
    return { x: at[0] - (ex - 0.5) * vw * s, y: at[1] + (ey - 0.5) * vh * s, half }
  }
  function keys(): Key[] {
    const mobile = compact()
    const hero = mobile ? frame(0.5, [0, 0], 0.62, 0.3) : frame(0.62, [0, 0], 0.7, 0.5)
    const right = fit(mobile ? [0.16, 0.09, 0.98, 0.52] : [0.36, 0.1, 0.98, 0.95])
    const left = fit(mobile ? [0.16, 0.09, 0.98, 0.52] : [0.02, 0.12, 0.62, 0.95])
    const aloft = frame(mobile ? 0.6 : 0.5, [-0.18, 0.12], 0.5, 0.5)
    const k = (t: number, c: { x: number; y: number; half: number }, clouds: number, terrain: number, dim = 0, surge = 0) =>
      ({ t, ...c, clouds, terrain, dim, surge }) as Key
    const at = (name: string, frac: number) => index(name) - 1 + frac
    return [
      k(0, hero, 1, 0),
      k(at('descent', 0.2), hero, 1, 0),
      k(at('descent', 0.42), frame(0.1, [0.004, -0.002], 0.5, 0.5), 1, 0.1),
      k(at('descent', 0.55), frame(0.05, [0.0, 0.0], 0.5, 0.5), 0.85, 0.3),
      k(at('descent', 0.8), right, 0.3, 1, 0.06, 0.6),
      k(at('signal', 0.25), left, 0.16, 1, 0.12, 0.7),
      k(at('signal', 0.9), left, 0.16, 1, 0.15, 0.7),
      k(at('chamber', 0.2), left, 0.35, 1, 0.55, 0.7),
      k(at('chamber', 0.9), right, 0.3, 1, 0.5, 0.7),
      k(at('alloc', 0.2), right, 0.1, 1, 0.14, 0.8),
      k(at('alloc', 0.95), right, 0.1, 1, 0.14, 0.8),
      k(at('evidence', 0.25), aloft, 0.8, 0.6, 0.62, 0.4),
      k(at('reveal', 0.6), aloft, 0.85, 0.5, 0.5, 0.3),
      k(at('finale', 0.3), hero, 1, 0.2, 0.08),
      k(99, hero, 1, 0.2, 0.08),
    ]
  }
  let keyframes: Key[] = []
  function camera(T: number): Camera {
    let i = 0
    while (i < keyframes.length - 2 && keyframes[i + 1].t <= T) i++
    const a = keyframes[i],
      b = keyframes[i + 1]
    const t = ease(clamp((T - a.t) / Math.max(1e-6, b.t - a.t)))
    // Zoom interpolates in log space so a dive keeps a constant apparent speed.
    const half = Math.exp(lerp(Math.log(a.half), Math.log(b.half), t))
    // Interpolate the projected eye during the dive so the nonlinear zoom
    // cannot pull it sideways before bringing it back to centre.
    const dive = T < index('descent') - 1 + 0.55
    return {
      x: dive ? half * lerp(a.x / a.half, b.x / b.half, t) : lerp(a.x, b.x, t),
      y: dive ? half * lerp(a.y / a.half, b.y / b.half, t) : lerp(a.y, b.y, t),
      half,
      clouds: lerp(a.clouds, b.clouds, t),
      terrain: lerp(a.terrain, b.terrain, t),
      dim: lerp(a.dim, b.dim, t),
      surge: lerp(a.surge, b.surge, t),
    }
  }

  // Map overlay elements, created once by React and addressed by data attributes.
  const edgeEls = new Map([...svg.querySelectorAll<SVGPathElement>('[data-edge]')].map((e) => [e.dataset.edge!, e]))
  const nodeEls = new Map([...svg.querySelectorAll<SVGGElement>('[data-node]')].map((e) => [e.dataset.node!, e]))
  const routeEls = [...svg.querySelectorAll<SVGPathElement>('[data-route]')]
  const lengths = new Float64Array(routeEls.length)
  const kitEls = [...svg.querySelectorAll<SVGCircleElement>('[data-kit]')]
  const signalGroup = q<SVGGElement>('.lp-map .signal')
  const wave = q<SVGPathElement>('[data-wave]')
  const wire = q<SVGPathElement>('[data-wire]')
  const packet = q<SVGGElement>('[data-packet]')
  const tower = q<SVGGElement>('[data-tower]')
  const phone = q<HTMLElement>('.sig-phone')
  const gateway = q<HTMLElement>('.sig-gateway')
  const core = q<HTMLElement>('.sig-core')
  const glassEls = () => [...root.querySelectorAll<HTMLElement>('[data-glass]')]
  let glassList = glassEls()

  let cam: Camera = keyframes[0] ?? { x: 0, y: 0, half: 0.6, clouds: 1, terrain: 0, dim: 0, surge: 0 }
  const toScreen = (p: Vec): Vec => {
    const s = (cam.half * 2) / vh
    return [(p[0] - cam.x) / s + vw / 2, vh / 2 - (p[1] - cam.y) / s]
  }
  const sender = villageNode(allocation.villages.find((v) => v.name.endsWith('Ratnapur'))!.id)
  // Illustrative tower position near the sender; not a surveyed site.
  const towerWorld: Vec = [sender.p[0] + 0.012, sender.p[1] - 0.026]

  let pointer: [number, number] = [0, 0],
    pointerTo: [number, number] = [0, 0]
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'mouse') pointerTo = [(e.clientX / vw) * 2 - 1, 1 - (e.clientY / vh) * 2]
    root.style.setProperty('--mx', (e.clientX / vw).toFixed(3))
    root.style.setProperty('--my', (e.clientY / vh).toFixed(3))
  }
  let raf = 0,
    last = 0,
    time = 0,
    routesVisible = false,
    routeCamera = '',
    paneTick = 0,
    paneScroll = -1,
    paneCache: Pane[] = []
  function tick(now: number) {
    if (document.hidden) {
      raf = 0
      return
    }
    raf = requestAnimationFrame(tick)
    const mobile = compact()
    // On compact devices save power while idle, but sample the camera at
    // the same cadence as the scrolling document whenever it moves.
    const y = scrollY
    const minGap = mobile && paneScroll === y ? 1000 / 32 : 1000 / 62
    if (last && now - last < minGap - 1) return
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
    last = now
    const still = opts.reduced() || opts.paused()
    if (!still) {
      time += dt
      pointer = [lerp(pointer[0], pointerTo[0], dt * 4), lerp(pointer[1], pointerTo[1], dt * 4)]
    }

    // Enter-based story time drives the camera; sticky progress drives scenes.
    let T = 0
    chapters.forEach((c, i) => {
      const enter = clamp((y + vh - tops[i]) / heights[i])
      const sticky = clamp((y - tops[i]) / Math.max(1, heights[i] - vh))
      c.style.setProperty('--p', sticky.toFixed(4))
      c.style.setProperty('--e', enter.toFixed(4))
      if (y + vh > tops[i]) T = i + enter
    })
    T = Math.max(0, T - 1) // chapter 0 enters before any scroll
    const heroOut = clamp(y / vh)
    root.style.setProperty('--hero', heroOut.toFixed(4))
    const camT = opts.reduced() ? Math.round(T * 2) / 2 : T
    cam = camera(camT)

    const p = (name: string) => {
      const i = index(name)
      return i < 0 ? 0 : clamp((y - tops[i]) / Math.max(1, heights[i] - vh))
    }
    const descent = p('descent'),
      signal = p('signal'),
      alloc = p('alloc')
    const inSignal = T > index('signal') - 1 && T < index('chamber') + 0.2
    const mapShown = band(T, index('descent') - 1 + 0.72, index('descent') - 1 + 0.9) * (1 - band(T, index('evidence') - 1 + 0.04, index('evidence') - 1 + 0.16))
    const allocOn = T > index('alloc') - 1 + 0.25 && T < index('evidence') - 1 + 0.5
    const force = root.dataset.force
    const closed = allocOn && (force ? force === 'closed' : alloc > 0.52)
    svg.style.opacity = mapShown.toFixed(3)
    root.style.setProperty('--map', mapShown.toFixed(3))

    // Edges and nodes in screen space.
    for (const e of edges) {
      const el = edgeEls.get(e.id)
      if (!el) continue
      const a = toScreen(byId[e.from_node_id].p),
        b = toScreen(byId[e.to_node_id].p)
      el.setAttribute('d', `M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`)
      el.classList.toggle('closed', e.id === closure && closed)
    }
    const lights: Light[] = []
    const lit = band(descent, 0.6, 0.72)
    const quiet = band(descent, 0.82, 0.92)
    for (const n of nodes) {
      const el = nodeEls.get(n.id)
      if (!el) continue
      const [sx, sy] = toScreen(n.p)
      el.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`)
      const silent = contact[n.name] === 'verification_required'
      el.classList.toggle('silent', silent && quiet > 0.5 && !allocOn)
      el.classList.toggle('cut', unreachable.has(n.id) && closed)
      const pulse = 0.75 + 0.25 * Math.sin(time * 3 + sx)
      if (n.kind === 'warehouse') lights.push({ id: n.id, on: (allocOn ? 1 : 0.35) * lit, tone: 1 })
      else if (n.kind === 'village')
        lights.push({
          id: n.id,
          on: lit * (unreachable.has(n.id) && closed ? pulse : silent && !allocOn ? lerp(1, 0.55 * pulse, quiet) : 0.8),
          tone: unreachable.has(n.id) && closed ? 2 : silent && quiet > 0.5 && !allocOn ? 1 : 0,
        })
    }

    // Allocation replay: recorded CP-SAT trips drawn along their shortest paths.
    const draw = (list: Trip[], from: number, to: number) => band(alloc, from, to)
    const originalDraw = !allocOn ? 0 : force ? Number(force === 'plan') : draw(originalTrips, 0.12, 0.4) * (1 - band(alloc, 0.5, 0.56))
    const revisedDraw = !allocOn ? 0 : force ? Number(force === 'closed') : draw(revisedTrips, 0.6, 0.82)
    // Clear on exit once. Hidden routes otherwise force synchronous SVG layout.
    if (allocOn || routesVisible) {
      routesVisible = allocOn
      const projection = [cam.x, cam.y, cam.half, vw, vh].join(',')
      const changed = routeCamera !== projection
      routeCamera = projection
      if (changed) {
        routeEls.forEach((el) => {
          const set = el.dataset.set === 'r' ? revisedTrips : originalTrips
          const trip = set[Number(el.dataset.route)]
          const d = trip.path
            .map((id, i) => {
              const [sx, sy] = toScreen(byId[id].p)
              return (i ? 'L' : 'M') + sx.toFixed(1) + ' ' + sy.toFixed(1)
            })
            .join('')
          el.setAttribute('d', d)
        })
        // Batch geometry reads after all writes. Stationary routes keep their lengths.
        routeEls.forEach((el, i) => {
          lengths[i] = el.getTotalLength()
        })
      }
      routeEls.forEach((el, i) => {
        const amount = el.dataset.set === 'r' ? revisedDraw : originalDraw
        const len = lengths[i]
        el.style.strokeDasharray = `${len} ${len}`
        el.style.strokeDashoffset = String(len * (1 - amount))
        el.style.opacity = amount > 0 ? '1' : '0'
      })
      kitEls.forEach((k) => {
        const route = routeEls[Number(k.dataset.kit)]
        const amount = route.dataset.set === 'r' ? revisedDraw : originalDraw
        const len = lengths[Number(k.dataset.kit)]
        if (amount < 0.98 || !len) {
          k.style.opacity = '0'
          return
        }
        const phase = (time * 0.16 + Number(k.dataset.phase)) % 1
        const pt = route.getPointAtLength(phase * len)
        k.setAttribute('cx', pt.x.toFixed(1))
        k.setAttribute('cy', pt.y.toFixed(1))
        k.style.opacity = String(Math.sin(phase * Math.PI) ** 0.5)
      })
    }
    root.classList.toggle('closed', closed)
    root.classList.toggle('alloc-on', allocOn)

    // Signal path: cellular radio wave to a tower, then internet to the gateway.
    if (signalGroup) signalGroup.style.visibility = inSignal ? 'visible' : 'hidden'
    if (inSignal && wave && wire && packet && tower && phone && gateway && core) {
      const s = toScreen(sender.p),
        t = toScreen(towerWorld)
      tower.setAttribute('transform', `translate(${t[0].toFixed(1)} ${t[1].toFixed(1)})`)
      phone.style.transform = mobile
        ? `translate(${Math.max(12, Math.min(vw - 250, vw / 2 - 120)).toFixed(0)}px, ${(vh * 0.56).toFixed(0)}px)`
        : `translate(${(s[0] + 90).toFixed(0)}px, ${(s[1] - 300).toFixed(0)}px)`
      const g = gateway.getBoundingClientRect(),
        c = core.getBoundingClientRect()
      const ga: Vec = [g.left + g.width / 2, g.bottom]
      const gb: Vec = [c.left + c.width / 2, c.top]
      // A sine carrier between village and tower makes radio visibly distinct.
      const steps = 40
      let d = ''
      const dx = t[0] - s[0],
        dy = t[1] - s[1],
        L = Math.hypot(dx, dy) || 1
      for (let i = 0; i <= steps; i++) {
        const f = i / steps
        const amp = 7 * Math.sin(f * Math.PI)
        const o = Math.sin(f * 22 - time * 6) * amp
        d += (i ? 'L' : 'M') + (s[0] + dx * f - (dy / L) * o).toFixed(1) + ' ' + (s[1] + dy * f + (dx / L) * o).toFixed(1)
      }
      const mid: Vec = [(t[0] + ga[0]) / 2, Math.min(t[1], ga[1]) - 120]
      wave.setAttribute('d', d)
      wire.setAttribute(
        'd',
        `M${t[0].toFixed(1)} ${t[1].toFixed(1)}Q${mid[0].toFixed(1)} ${mid[1].toFixed(1)} ${ga[0].toFixed(1)} ${ga[1].toFixed(1)}`,
      )
      q<SVGPathElement>('[data-link]')?.setAttribute('d', `M${ga[0]} ${g.bottom}L${gb[0]} ${gb[1]}`)
      const sent = band(signal, 0.34, 0.5),
        relayed = band(signal, 0.52, 0.7)
      const waveLength = wave.getTotalLength()
      let pt: Vec = s
      if (sent > 0 && sent < 1) {
        const tp = waveLength * sent
        const a = wave.getPointAtLength(tp)
        pt = [a.x, a.y]
      } else if (sent >= 1) {
        const tp = wire.getTotalLength() * relayed
        const a = wire.getPointAtLength(tp)
        pt = [a.x, a.y]
      }
      packet.setAttribute('transform', `translate(${pt[0].toFixed(1)} ${pt[1].toFixed(1)})`)
      packet.style.opacity = inSignal && sent > 0 && relayed < 1 ? '1' : '0'
      wave.style.strokeDashoffset = String(waveLength * (1 - band(signal, 0.3, 0.5)))
      wave.style.strokeDasharray = String(waveLength)
      wire.style.strokeDasharray = `6 7`
      wire.style.clipPath = ''
      wire.style.opacity = String(band(signal, 0.5, 0.56) * (inSignal ? 1 : 0))
      wire.style.strokeDashoffset = String(-time * 30)
      tower.style.opacity = String(band(signal, 0.15, 0.3) * (inSignal ? 1 : 0))
    }

    // Glass panes for the composite pass. Layout is read on scroll and every third frame.
    paneTick++
    if (y !== paneScroll || paneTick % 3 === 0) {
      paneScroll = y
      const next: Pane[] = []
      for (const el of glassList) {
        const r = el.getBoundingClientRect()
        if (r.bottom < -40 || r.top > vh + 40 || r.width < 4) continue
        const op = Number(getComputedStyle(el).opacity)
        if (op < 0.05) continue
        const [radius, strength] = (el.dataset.glass || '24,1').split(',').map(Number)
        next.push({ x: r.left, y: r.top, w: r.width, h: r.height, r: radius, k: strength * op })
      }
      paneCache = next
    }
    const panes = paneCache
    if (world) {
      const ratio = Math.min(devicePixelRatio || 1, mobile ? 1.25 : 1.35)
      const w = Math.round(vw * ratio),
        h = Math.round(vh * ratio)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      world.render({ time: time + 40, camera: cam, pointer, lights, panes, width: w, height: h, ratio, compact: mobile })
      canvas.classList.add('ready')
    }
  }
  function resize() {
    measure()
    keyframes = keys()
    glassList = glassEls()
  }
  resize()
  const ro = new ResizeObserver(resize)
  ro.observe(document.body)
  addEventListener('resize', resize)
  addEventListener('pointermove', move, { passive: true })
  const wake = () => {
    if (!document.hidden && !raf) raf = requestAnimationFrame(tick)
  }
  document.addEventListener('visibilitychange', wake)
  const lost = (e: Event) => {
    e.preventDefault()
    cancelAnimationFrame(raf)
    root.classList.add('no-webgl')
  }
  canvas.addEventListener('webglcontextlost', lost)
  raf = requestAnimationFrame(tick)
  return () => {
    cancelAnimationFrame(raf)
    ro.disconnect()
    removeEventListener('resize', resize)
    removeEventListener('pointermove', move)
    document.removeEventListener('visibilitychange', wake)
    canvas.removeEventListener('webglcontextlost', lost)
    world?.dispose()
  }
}
