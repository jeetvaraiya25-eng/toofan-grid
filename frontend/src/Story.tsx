import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  ClipboardCheck,
  Languages,
  Menu,
  MessageSquareText,
  Pause,
  Play,
  RadioTower,
  Route,
  ScanSearch,
  UserCheck,
  X,
} from 'lucide-react'
import '@fontsource/instrument-serif/400.css'
import '@fontsource/instrument-serif/400-italic.css'
import '@fontsource-variable/geist-mono'
import './landing.css'
import { Brand } from './Brand'
import { useApi, type S } from './api'
import { allocation, byId, edges, nodes } from './landing/geo'
import { originalTrips, revisedTrips, closure, startDirector } from './landing/director'
import evidence from './fixtures/evidence.json'

const Evidence = lazy(() => import('./landing/EvidenceScene'))
const repo = 'https://github.com/jeetvaraiya25-eng/toofan-grid'
const message = 'HELP | VILLAGE=Synthetic Ratnapur | KITS=20'
const o = allocation.original,
  r = allocation.revision

function Split({ text, className }: { text: string; className?: string }) {
  // Words rise through a mask with a stagger; screen readers get the plain line.
  return (
    <span className={'split ' + (className ?? '')}>
      <span className="sr">{text}</span>
      {text.split(' ').map((w, i) => (
        <span className="w" aria-hidden="true" key={i} style={{ '--i': i } as React.CSSProperties}>
          <span>{w}</span>{' '}
        </span>
      ))}
    </span>
  )
}

function MapLayer() {
  return (
    <svg className="lp-map" aria-hidden="true">
      <defs>
        <filter id="glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="3" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g className="edges">
        {edges.map((e) => (
          <path key={e.id} data-edge={e.id} className={e.id === closure ? 'bridge' : ''} />
        ))}
      </g>
      <g className="routes">
        {originalTrips.map((t, i) => (
          <path key={'o' + i} data-route={i} data-set="o" className="route" />
        ))}
        {revisedTrips.map((t, i) => (
          <path key={'r' + i} data-route={i} data-set="r" className="route rev" />
        ))}
      </g>
      <g className="kits">
        {[...originalTrips.map((t, i) => [i, t] as const), ...revisedTrips.map((t, i) => [originalTrips.length + i, t] as const)].flatMap(
          ([i, t]) =>
            Array.from({ length: Math.max(1, Math.round(t.kits / 5)) }, (_, k) => (
              <circle key={i + '-' + k} r="2.6" data-kit={i} data-phase={(k / Math.max(1, Math.round(t.kits / 5))).toFixed(3)} />
            )),
        )}
      </g>
      <g className="signal">
        <path data-wave className="wave" />
        <path data-wire className="wire" />
        <path data-link className="link" />
        <g data-tower className="tower">
          <path d="M0 -26L-9 6M0 -26L9 6M-6 -4H6M-4 -14H4" />
          <circle r="3" cy="-27" />
          <text y="22">Cell tower</text>
        </g>
        <g data-packet className="packet">
          <circle r="14" />
          <circle r="4.5" />
        </g>
      </g>
      <g className="nodes">
        {nodes.map((n) => {
          const v = allocation.villages.find((x) => x.name === n.name)
          const demand = o.village_coverage.find((c) => c.village_name === n.name)?.verified_demand_kits
          const store = o.warehouse_allocations.find((w) => w.warehouse_name === n.name)
          return (
            <g key={n.id} data-node={n.id} className={'node ' + n.kind + (v ? ' ' + v.contact_status : '')}>
              {n.kind === 'warehouse' ? (
                <>
                  <rect x="-7" y="-7" width="14" height="14" rx="2" />
                  {store && (
                    <g className="stock" transform={n.short === 'Puri Store' ? 'translate(-72 14)' : undefined}>
                      <rect x="12" y="-4" width="46" height="4" rx="2" className="cap" />
                      <rect
                        x="12"
                        y="-4"
                        width={(46 * store.kits_shipped) / store.inventory_kits}
                        height="4"
                        rx="2"
                        className="use"
                      />
                      <text x="12" y="12">
                        {store.inventory_kits} kits · {byFleet(n.name)}
                      </text>
                    </g>
                  )}
                </>
              ) : n.kind === 'junction' ? (
                <circle r="3" />
              ) : (
                <>
                  {demand ? <circle className="need" r={6 + Math.sqrt(demand) * 2.4} /> : null}
                  <circle className="ring" r="11" />
                  <circle r="4" />
                </>
              )}
              <text className="label" x={place(n.short)[0]} y={place(n.short)[1]} textAnchor={place(n.short)[2]}>
                {n.short}
                {demand ? <tspan className="qty"> {demand}</tspan> : null}
              </text>
            </g>
          )
        })}
      </g>
    </svg>
  )
}
// Hand-placed label anchors keep the dense Puri cluster legible.
const anchors: Record<string, [number, number, 'start' | 'end']> = {
  'Paradeep Store': [-11, -24, 'end'],
  'Puri Store': [-12, 4, 'end'],
  Ratnapur: [9, 15, 'start'],
  Kharodpur: [11, 4, 'start'],
  Balipara: [8, 18, 'start'],
  Alandpur: [-11, -6, 'end'],
  Danpur: [11, 13, 'start'],
  'Nilgiri Halt': [11, 3, 'start'],
  'Delta Junction': [-9, -7, 'end'],
  Belpadia: [10, -8, 'start'],
}
const place = (name: string) => anchors[name] ?? [10, -9, 'start']
function byFleet(name: string) {
  const w = allocation.warehouses.find((x) => x.name === name)!
  return `${w.vehicle_count} × ${w.vehicle_capacity_kits}-kit vehicles`
}

function Command() {
  const q = useApi<S['PublicOverview']>('public/overview')
  const d = q.data
  return (
    <p className="live">
      <i className={d ? 'on' : q.error ? 'off' : ''} />
      {d?.disaster_event
        ? `Connected · ${d.data_origin} · ${d.village_count} villages · ${d.verified_kit_demand} verified kits · ${d.verification_required_count} need a contact check`
        : q.error
          ? 'Not connected. The command centre is unavailable until the service responds.'
          : 'Checking the connection…'}
    </p>
  )
}

export default function Story() {
  const root = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const storyNav = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!menu) return
    const close = (event: Event) => {
      if (!storyNav.current?.contains(event.target as Node)) setMenu(false)
    }
    const links = storyNav.current?.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]')
    links?.forEach(link => {
      const bounds = document.querySelector(link.hash)?.getBoundingClientRect()
      if (bounds && bounds.top <= innerHeight / 2 && bounds.bottom > innerHeight / 2)
        link.setAttribute('aria-current', 'location')
      else link.removeAttribute('aria-current')
    })
    storyNav.current?.querySelector<HTMLElement>('nav a')?.focus({ preventScroll: true })
    document.addEventListener('pointerdown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
    }
  }, [menu])
  // The relay belongs to the signal chapter. Once the gateway has left the
  // viewport its connector should not run across the following review card.
  useEffect(() => {
    const story = root.current
    if (!story) return
    const signal = story.querySelector('#signal')
    if (!signal) return
    const relay = new IntersectionObserver(
      ([entry]) => story.classList.toggle('relay-visible', entry.isIntersecting),
      { rootMargin: '-84px 0px -60px 0px' },
    )
    relay.observe(signal)
    return () => relay.disconnect()
  }, [])
  const [reducedQuery] = useState(() => matchMedia('(prefers-reduced-motion: reduce)'))
  const [paused, setPaused] = useState(reducedQuery.matches)
  const pausedRef = useRef(paused)
  useEffect(() => {
    pausedRef.current = paused
  }, [paused])
  useEffect(() => {
    if (!root.current) return
    const stop = startDirector(root.current, {
      reduced: () => reducedQuery.matches,
      paused: () => pausedRef.current,
    })
    document.documentElement.classList.add('lp-doc')
    return () => {
      stop()
      document.documentElement.classList.remove('lp-doc')
    }
  }, [reducedQuery])
  const [force, setForce] = useState<'' | 'plan' | 'closed'>('')
  const choose = (v: 'plan' | 'closed') => {
    const next = force === v ? '' : v
    setForce(next)
    if (next) root.current?.setAttribute('data-force', next)
    else root.current?.removeAttribute('data-force')
  }
  useEffect(() => {
    // A deliberate choice holds until the visitor scrolls on past the allocation scene.
    const release = () => {
      const el = root.current
      const a = el?.querySelector<HTMLElement>('[data-ch="alloc"]')
      if (!el || !a || !el.hasAttribute('data-force')) return
      const r = a.getBoundingClientRect()
      if (r.bottom < innerHeight * 0.6 || r.top > innerHeight * 0.4) {
        el.removeAttribute('data-force')
        setForce('')
      }
    }
    addEventListener('scroll', release, { passive: true })
    return () => removeEventListener('scroll', release)
  }, [])
  const silent = allocation.villages.filter((v) => v.contact_status === 'verification_required').map((v) => v.name.replace('Synthetic ', ''))
  const bridge = edges.find((e) => e.id === closure)!
  return (
    <div ref={root} className={'lp' + (paused ? ' paused' : '')} onKeyDown={(e) => {
      if (menu && e.key === 'Escape') {
        setMenu(false)
        menuButton.current?.focus()
      }
    }}>
      <canvas className="lp-world" aria-hidden="true" />
      <div className="lp-still" aria-hidden="true" />
      <MapLayer />
      <a href="#descent" className="skip">
        Skip to story
      </a>
      <header ref={storyNav} className={'lp-nav' + (menu ? ' open' : '')} data-glass="30,0.9">
        <Brand />
        <nav id="story-menu" onClick={() => setMenu(false)} aria-label="Story">
          <a href="#signal">Signal</a>
          <a href="#chamber">Review</a>
          <a href="#alloc">Allocation</a>
          <a href="#evidence">Evidence</a>
          <a className="phone-command" href="/command">Command centre <ArrowUpRight size={16} /></a>
        </nav>
        <a className="cta" href="/command">
          Command centre <ArrowUpRight size={16} />
        </a>
        <button ref={menuButton} aria-controls="story-menu" className="burger" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          {menu ? <X size={18} /> : <Menu size={18} />}
        </button>
      </header>

      <main>
        <section data-ch="hero" className="ch hero">
          <div className="hero-copy">
            <p className="eyebrow">
              <span className="dot" /> Cyclone relief intelligence · Odisha
            </p>
            <h1>
              <Split text="When the network" />
              <Split text="goes silent," />
              <em>
                <Split text="relief must not." />
              </em>
            </h1>
            <p className="lede">
              Citizens text what they need. Officials verify it. A mathematical solver decides where scarce relief kits can
              actually go. Humans approve every plan.
            </p>
            <div className="actions">
              <a className="btn-solid" href="/command">
                Enter command centre <ArrowRight size={17} />
              </a>
              <a className="btn-line" href="#descent">
                Follow one message <ArrowDown size={16} />
              </a>
            </div>
          </div>
          <div className="reticle" aria-hidden="true">
            <svg viewBox="-200 -200 400 400">
              {Array.from({ length: 90 }, (_, i) => (
                <path key={i} d={'M0 -196V' + (i % 15 ? -190 : -178)} transform={'rotate(' + i * 4 + ')'} />
              ))}
              <circle r="150" className="sweep" />
              <circle r="62" className="inner" />
            </svg>
            <span className="tag t1">Eye · procedural</span>
            <span className="tag t2">Bay of Bengal · illustration</span>
          </div>
          <div className="hero-foot">
            <span>Scroll to descend</span>
            <button aria-label={paused ? 'Play motion' : 'Pause motion'} onClick={() => setPaused(!paused)}>
              {paused ? <Play size={14} /> : <Pause size={14} />}
              {paused ? 'Play' : 'Pause'} motion
            </button>
          </div>
        </section>

        <section data-ch="descent" id="descent" className="ch descent">
          <div className="stage">
            <p className="beat b1">
              <Split text="Roads flood." />
            </p>
            <p className="beat b2">
              <Split text="Mobile data drops." />
            </p>
            <p className="beat b3">
              <Split text="Ten villages." /> <em>Who hasn’t checked in?</em>
            </p>
            <div className="beat b4 note">
              <p className="mono">Contact check · {silent.length} villages</p>
              <h2>
                Silence is <em>not</em> demand.
              </h2>
              <p>
                {silent.join(', ')} have gone quiet. Each needs a contact check before anyone guesses what they need. A silent
                village adds no kits to a plan.
              </p>
            </div>
          </div>
        </section>

        <section data-ch="signal" id="signal" className="ch signal">
          <div className="stage">
            <div className="sig-copy">
              <p className="mono">01 · The signal</p>
              <h2>
                One ordinary text <em>gets through.</em>
              </h2>
              <p>
                With <b>cellular coverage</b>, a phone can send SMS even when mobile internet is down.
              </p>
              <ul className="legend">
                <li>
                  <svg width="44" height="10" aria-hidden="true">
                    <path d="M0 5Q5 0 10 5T20 5T30 5T40 5" />
                  </svg>
                  Cellular SMS
                </li>
                <li>
                  <svg width="44" height="10" aria-hidden="true">
                    <path d="M0 5H44" className="dash" />
                  </svg>
                  Internet · HTTPS
                </li>
              </ul>
            </div>
            <div className="sig-phone scroll-glass">
              <div className="ph-top">
                <span>Example SMS</span>
                <span className="signal-bars" aria-label="Cellular signal, no data">
                  <i />
                  <i />
                  <i />
                  <i /> <s>4G</s>
                </span>
              </div>
              <p className="typed" aria-label={message}>
                {message.split('').map((c, i) => (
                  <span key={i} style={{ '--c': i / message.length } as React.CSSProperties}>
                    {c}
                  </span>
                ))}
                <span className="caret" />
              </p>
              <p className="ph-foot">
                <span className="sent">Sent over SMS</span>
              </p>
            </div>
            <div className="sig-chain">
              <div className="sig-gateway scroll-glass">
                <span className="mono">Android SMS gateway</span>
                <strong>Receives the text</strong>
                <small>Needs internet to forward it</small>
              </div>
              <div className="sig-core scroll-glass">
                <img src="/mark.svg" width="26" height="26" alt="" />
                <span className="mono">Toofan Grid</span>
                <strong>Stored for review</strong>
                <small>Phone numbers are not stored</small>
              </div>
            </div>
          </div>
        </section>

        <section data-ch="chamber" id="chamber" className="ch chamber">
          <div className="stage">
            <div className="ch-copy">
              <p className="mono">02 · The review chamber</p>
              <h2>
                Words become <em>verified demand</em> only after a person checks them.
              </h2>
              <p>
                A parser reads structured SMS. AI can help extract requests from free text in Odia, Hindi or English. An operator checks the original message before any kits count as verified demand.
              </p>
            </div>
            <div className="slab scroll-glass">
              <p className="raw" aria-label={message}>
                <span className="tok k1">HELP</span>
                <span className="sep">|</span>
                <span className="tok k2">VILLAGE=Synthetic Ratnapur</span>
                <span className="sep">|</span>
                <span className="tok k3">KITS=20</span>
              </p>
              <svg className="threads" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
                <path d="M8 0C8 20 20 22 20 40" />
                <path d="M45 0C45 20 50 22 50 40" />
                <path d="M86 0C86 20 80 22 80 40" />
              </svg>
              <dl className="fields">
                <div className="f1">
                  <dt>Kind</dt>
                  <dd>Relief kits</dd>
                </div>
                <div className="f2">
                  <dt>Village</dt>
                  <dd>Synthetic Ratnapur</dd>
                </div>
                <div className="f3">
                  <dt>Kits requested</dt>
                  <dd>20</dd>
                </div>
                <div className="f4">
                  <dt>Method</dt>
                  <dd>Structured parser · no model</dd>
                </div>
                <div className="f5">
                  <dt>Duplicates</dt>
                  <dd>Linked only by a reviewed decision</dd>
                </div>
              </dl>
              <div className="verdict">
                <span className="await">Awaiting human review</span>
                <span className="ok">Verified by an operator</span>
                <span className="cursor" aria-hidden="true" />
              </div>
              <p className="slab-foot">Example walk-through of the review flow. The plan below uses the recorded synthetic seed.</p>
            </div>
          </div>
        </section>

        <section data-ch="alloc" id="alloc" className="ch alloc">
          <div className="stage">
            <div className="hud scroll-glass">
              <p className="mono">03 · Mathematical allocation</p>
              <h2>
                Where can a kit <em>actually go?</em>
              </h2>
              <p className="hud-lede">
                Google OR-Tools CP-SAT allocates only verified demand, within stock, vehicle capacity and open roads. <span className="objective-intro">It minimises, in strict order:</span>
              </p>
              <ol className="objective">
                <li>Critical unmet demand</li>
                <li>Weighted non-critical unmet demand</li>
                <li>Fairness shortfall</li>
                <li>Trip travel time</li>
              </ol>
              <div className="readout">
                <div>
                  <span className="mono">Allocated</span>
                  <b className="swap">
                    <span className="a">{o.total_allocated_kits}</span>
                    <span className="b">{r.total_allocated_kits}</span>
                  </b>
                  <small>of {o.total_verified_demand_kits} verified</small>
                </div>
                <div>
                  <span className="mono">Unmet</span>
                  <b className="swap">
                    <span className="a">{o.unmet_demand_kits}</span>
                    <span className="b crit">{r.unmet_demand_kits}</span>
                  </b>
                  <small>reported, never hidden</small>
                </div>
                <div>
                  <span className="mono">Solver</span>
                  <b className="swap">
                    <span className="a">{o.solver_runtime_ms} ms</span>
                    <span className="b">{r.solver_runtime_ms} ms</span>
                  </b>
                  <small>{o.solver_status} · {o.constraint_violations.length} violations</small>
                </div>
              </div>
              <div className="phase">
                <p className="ph1">
                  <b>Plan.</b> {originalTrips.length} trip groups from three stores. Every verified kit is covered.
                </p>
                <p className="ph2">
                  <b>Simulated bridge closure.</b> With no other open route to {byId[bridge.to_node_id].short}, the solver reassigns trips and flags {r.unmet_demand_kits} unmet kits.
                </p>
                <p className="ph3">
                  <b>Proposal, not dispatch.</b> A person approves. Approval does not move a vehicle or confirm a delivery.
                </p>
              </div>
              <div className="toggle" role="group" aria-label="Show recorded run">
                <button type="button" aria-pressed={force === 'plan'} onClick={() => choose('plan')}>
                  Plan
                </button>
                <button type="button" aria-pressed={force === 'closed'} onClick={() => choose('closed')}>
                  Bridge closed
                </button>
              </div>
              <p className="prov">Recorded CP-SAT runs on the frozen synthetic seed. Fictional names. Routes are shortest open paths.</p>
            </div>
          </div>
        </section>

        <section data-ch="evidence" id="evidence" className="ch evidence">
          <Suspense fallback={<p className="loading">Loading evidence…</p>}>
            <Evidence data={evidence} />
          </Suspense>
        </section>

        <section data-ch="reveal" className="ch reveal">
          <div className="stage">
            <div className="rv-copy">
              <p className="mono">04 · Command centre</p>
              <h2>
                The decision stays <em>human.</em>
              </h2>
              <p>Review reports, see which roads and fleet limits block relief, and compare plans before approval.</p>
              <a className="btn-solid" href="/command">
                Open the command centre <ArrowRight size={17} />
              </a>
              <Command />
            </div>
            <a className="device" href="/command" aria-label="Open the command centre">
              <span className="bezel">
                <img src="/overview.webp" width="1440" height="920" alt="Captured view of the command centre overview on demonstration data" loading="lazy" />
              </span>
              <span className="cap">Captured demonstration · synthetic data, not a live operation</span>
            </a>
          </div>
        </section>
      </main>

      <footer data-ch="finale" className="ch finale">
        <Edge />
        <div className="footer-glass scroll-glass" data-glass="24,0.85">
          <div className="fg-top">
            <div className="fg-identity">
              <Brand />
              <h2>
                Every signal matters.<em>Every village counts.</em>
              </h2>
              <p>Disaster relief intelligence, from the first community signal to the final human-approved decision.</p>
            </div>
            <nav aria-label="Platform">
              <h3>Platform</h3>
              <a href="/command">Command centre</a>
              <a href="/inbox">SMS inbox</a>
              <a href="/verification">Review desk</a>
              <a href="/allocation">Allocation</a>
              <a href="/roads">Road disruptions</a>
            </nav>
            <nav aria-label="Transparency">
              <h3>Transparency</h3>
              <a href="/evidence">Evidence Lab</a>
              <a href="/audit">Audit trail</a>
              <a href={repo + '/blob/main/docs/architecture.md'}>
                Architecture <ArrowUpRight size={14} />
              </a>
              <a href={repo}>
                GitHub <ArrowUpRight size={14} />
              </a>
            </nav>
          </div>
          <div className="fg-base">
            <span>SMS needs cellular service, not mobile internet. The receiving gateway needs internet.</span>
            <span>Research prototype for decision support · Not a deployed emergency system.</span>
          </div>
        </div>
      </footer>
    </div>
  )
}

// What sets Toofan Grid apart, with headline figures derived from the frozen
// benchmark fixture (the same formulas as the Evidence chapter), never typed in.
const caps = [
  [MessageSquareText, 'SMS, no data plan', 'Ordinary SMS works without mobile internet, while cellular service holds.'],
  [Languages, 'Multilingual extraction', 'AI helps extract requests from free text in Odia, Hindi or English.'],
  [UserCheck, 'Human verification', 'Nothing becomes demand until an official checks it.'],
  [Calculator, 'Mathematical allocation', 'OR-Tools CP-SAT plans kits within stock, fleet and roads.'],
  [Route, 'Road-aware replanning', 'Close a road and the plan is solved again on open paths.'],
  [
    ScanSearch,
    'Explainable bottlenecks',
    'Shows which warehouses ran out of stock or vehicles, and why villages went unmet.',
  ],
  [RadioTower, 'Silent-village checks', 'Villages that go quiet are flagged for contact. Silence is not zero need.'],
  [ClipboardCheck, 'Human approval', 'Every plan is approved by a person and recorded in the audit trail.'],
] as const
function Edge() {
  const t = evidence.historical.totals
  const crit = evidence.critical!
  const times = evidence.historical.times
  const gain = ((t.optimisation.allocated - t.urgency_greedy.allocated) / t.urgency_greedy.allocated) * 100
  const critCut = ((crit.urgency_greedy - crit.optimisation) / crit.urgency_greedy) * 100
  const median = (times[24] + times[25]) / 2
  const violations = Object.values(t).reduce((n, x) => n + x.violations, 0)
  const proof: [string, string][] = [
    [gain.toFixed(2) + '%', 'more kits allocated than urgency-first'],
    [critCut.toFixed(2) + '%', 'less critical unmet demand than urgency-first'],
    [t.optimisation.optimal + '/' + times.length, 'optimised runs proven optimal within their model'],
    [String(violations), 'hard-constraint violations in the benchmark suite'],
    [median.toFixed(1) + ' ms', 'median solver-only runtime'],
  ]
  return (
    <section className="edge" aria-labelledby="edge-title">
      <div className="edge-head">
        <p className="mono">Why Toofan Grid</p>
        <h2 id="edge-title">
          From a text message <em>to an accountable decision.</em>
        </h2>
      </div>
      <ul className="edge-caps">
        {caps.map(([Icon, title, line]) => (
          <li key={title}>
            <Icon size={18} aria-hidden />
            <b>{title}</b>
            <span>{line}</span>
          </li>
        ))}
      </ul>
      <div className="edge-proof">
        <dl>
          {proof.map(([v, k]) => (
            <div key={k}>
              <dt>{v}</dt>
              <dd>{k}</dd>
            </div>
          ))}
        </dl>
        <p>
          Synthetic benchmark: 50 shortage scenarios. These are model results, not real-world disaster outcomes.
          <a href="/evidence">
            Open Evidence Lab <ArrowRight size={15} />
          </a>
        </p>
      </div>
    </section>
  )
}
