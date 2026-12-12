import { useEffect, useState, lazy, Suspense } from 'react'
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  ChartNoAxesColumn,
  Pause,
  Play,
  Menu,
  X,
  SatelliteDish,
  Signal,
  Check,
  Smartphone,
  RadioTower,
  Box,
  Route,
} from 'lucide-react'
import { Brand } from './Brand'
import { useApi, type S, State } from './api'
import './story.css'
const Chart = lazy(() => import('./Evidence').then((m) => ({ default: m.BenchmarkChart })))
const repo = 'https://github.com/jeetvaraiya25-eng/toofan-grid'
function Enter() {
  return (
    <a className="pill bright" href="/command">
      Enter command centre <ArrowRight size={19} />
    </a>
  )
}
function NetworkArt() {
  const [closed, set] = useState(false)
  return (
    <figure className="terrain">
      <svg viewBox="0 0 550 350" aria-label="Illustrative depot, two road branches and villages" role="img">
        <g fill="none" stroke="#487d8a" opacity=".5">
          {Array.from({ length: 36 }, (_, i) => (
            <path
              key={i}
              transform={'translate(0 ' + (i * 10 - 98) + ')'}
              d={'M-10 140 Q60 ' + (40 - i) + ' 145 110 T320 ' + (85 + i * 3) + ' T560 65'}
            />
          ))}
        </g>
        <path
          d="M60 180L160 100L315 120L468 59M160 100L245 241L380 270L468 59M245 241L114 298M380 270L500 245"
          stroke="#547e89"
          strokeWidth="4"
          fill="none"
        />
        <path
          d={closed ? 'M60 180L160 100L245 241L380 270L468 59' : 'M60 180L160 100L315 120L468 59'}
          fill="none"
          stroke="var(--teal)"
          strokeWidth="5"
          strokeDasharray="12 5"
          className="flow"
        />
        {closed && <path d="M160 100L315 120" stroke="var(--red)" strokeWidth="5" strokeDasharray="5" />}
        {[
          [114, 298],
          [468, 59],
          [500, 245],
          [160, 100],
          [245, 241],
          [380, 270],
        ].map(([x, y]) => (
          <circle key={x} cx={x} cy={y} r="8" fill="#0b2431" stroke="white" strokeWidth="3" />
        ))}
        <rect x="47" y="167" width="26" height="26" fill="var(--teal)" />
        <g fill="white" fontSize="17" fontFamily="monospace">
          <text x="24" y="222">
            DEPOT
          </text>
          <text x="400" y="34">
            VILLAGE
          </text>
          {closed && (
            <text fill="var(--red)" x="195" y="85">
              CLOSED
            </text>
          )}
        </g>
      </svg>
      <figcaption>
        <span>Illustrative route</span>
        <button onClick={() => set(!closed)}>
          <Route size={17} />
          {closed ? 'Reopen road' : 'Close road'}
        </button>
      </figcaption>
    </figure>
  )
}
function Preview() {
  const q = useApi<S['PublicOverview']>('public/overview')
  const health = useApi<S['Health']>('health')
  const d = q.data
  return (
    <section className="preview scene" id="preview">
      <div className="reveal">
        <div className="kicker">06 / Command centre</div>
        <h2>
          The decision stays <em>human.</em>
        </h2>
        <State q={q} />
        <State q={health} />
        {health.data &&
          d &&
          (d.disaster_event ? (
            <p>
              {d.data_origin} · {d.village_count} villages · {d.verified_kit_demand} verified kits requested ·{' '}
              {d.verification_required_count} requiring contact verification
            </p>
          ) : (
            <p>No active event</p>
          ))}
        <Enter />
      </div>
      <a href="/command" className="screen reveal">
        <img
          loading="lazy"
          src="/overview.webp"
          width="1440"
          height="920"
          alt="Open the command centre. Screenshot of the isolated demonstration overview."
        />
      </a>
      <small>Recorded demo view · Approval does not dispatch vehicles or confirm delivery.</small>
    </section>
  )
}
export default function Story() {
  const [menu, setMenu] = useState(false)
  const [paused, pause] = useState(matchMedia('(prefers-reduced-motion: reduce)').matches)
  useEffect(() => {
    const observer = new IntersectionObserver(
      (rows) =>
        rows.forEach((row) => {
          row.target.classList.toggle('visible', row.isIntersecting)
          if (row.isIntersecting) row.target.classList.add('seen')
        }),
      { threshold: 0.06 },
    )
    document.querySelectorAll('.scene,.reveal').forEach((el) => observer.observe(el))
    function scroll() {
      const bar = document.querySelector<HTMLElement>('.top')
      bar?.toggleAttribute('data-scrolled', scrollY > 36)
      bar?.style.setProperty(
        '--read',
        String(
          Math.max(
            0,
            Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight)),
          ),
        ),
      )
    }
    scroll()
    window.addEventListener('scroll', scroll, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('scroll', scroll)
    }
  }, [])
  return (
    <div
      className={'story ' + (paused ? 'paused' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setMenu(false)
      }}
    >
      <a href="#story" className="skip">
        Skip to story
      </a>
      <header className={'top ' + (menu ? 'expanded' : '')}>
        <Brand />
        <nav onClick={() => setMenu(false)}>
          <a href="#story">The challenge</a>
          <a href="#signal">How it works</a>
          <a href="#proof">Evidence</a>
          <a href={repo}>
            GitHub <ArrowUpRight size={14} />
          </a>
        </nav>
        <a className="access" href="/command">
          Command centre <ArrowUpRight size={17} />
        </a>
        <button className="toggle" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          {menu ? <X /> : <Menu />}
        </button>
      </header>
      <main>
        <section className="hero scene">
          <div className="storm">
            <div className="eye">
              <span />
              <i />
              <b />
              <div>Storm eye</div>
            </div>
          </div>
          <div className="intro">
            <div className="kicker">
              <RadioTower size={17} /> Cyclone relief intelligence
            </div>
            <h1>
              When the network
              <br />
              goes silent,
              <br />
              <em>relief must not.</em>
            </h1>
            <p>Toofan Grid helps officials plan cyclone relief across Odisha using verified SMS reports.</p>
            <div className="actions">
              <Enter />
              <a href="#proof" className="pill outline">
                <ChartNoAxesColumn size={18} />
                Explore evidence
              </a>
            </div>
          </div>
          <div className="herofoot">
            <a href="#story">
              <span>
                <ArrowDown size={16} />
              </span>
              Scroll to explore
            </a>
            <div>
              <span className="locator">Bay of Bengal &nbsp; / &nbsp; Illustration</span>
              <button aria-label={paused ? 'Play motion' : 'Pause motion'} onClick={() => pause(!paused)}>
                {paused ? <Play size={15} /> : <Pause size={15} />}
              </button>
            </div>
          </div>
        </section>
        <section className="coast scene" id="story">
          <div className="reveal">
            <div className="kicker">01 / The communication gap</div>
            <h2>
              Who hasn’t
              <br />
              <em>checked in?</em>
            </h2>
            <p>
              Flooded roads cut off villages. Mobile data drops out. Reports reach the control room in
              fragments.
            </p>
            <p>
              When cellular coverage fails too, a silent village needs a contact check. Silence alone adds no
              kits to a plan.
            </p>
          </div>
        </section>
        <section className="journey scene" id="signal">
          <div className="reveal">
            <div className="kicker">02 / SMS intelligence</div>
            <h2>
              One text can <em>get through.</em>
            </h2>
          </div>
          <div className="relay reveal">
            <div className="phone">
              <div>
                <Smartphone size={20} /> Synthetic SMS <Signal size={18} />
              </div>
              <blockquote>Synthetic Nilgiri Halt needs 6 relief kits</blockquote>
              <small>
                Cellular service required
                <br />
                No mobile internet needed
              </small>
            </div>
            <div className="wire">SMS</div>
            <div className="station relay-hub">
              <SatelliteDish />
              <strong>Android gateway</strong>
              <small>Needs internet access</small>
            </div>
            <div className="wire">HTTPS</div>
            <div className="station relay-end">
              <img src="/mark.svg" width="64" height="64" alt="" />
              <strong>Toofan Grid</strong>
              <small>Awaiting review</small>
            </div>
          </div>
        </section>
        <section className="duo scene extract">
          <div className="record reveal">
            <div className="kicker">
              <Box size={16} />
              Illustrative extraction
            </div>
            <blockquote>
              “Synthetic Nilgiri Halt needs <mark>6 relief kits</mark>”
            </blockquote>
            {[
              'Village|Synthetic Nilgiri Halt',
              'Requested kits|6',
              'Urgency|Unknown',
              'Safety|Unknown',
              'Confidence|Unscored',
              'Source|Synthetic example',
            ].map((s, i) => (
              <div className="field" key={s} style={{ transitionDelay: i * 0.09 + 's' }}>
                {s.split('|')[0]}
                <strong>{s.split('|')[1]}</strong>
              </div>
            ))}
            <div className="pending">Pending human review</div>
          </div>
          <div className="reveal">
            <div className="kicker">03 / Human verification</div>
            <h2>
              Read between
              <br />
              <em>the lines.</em>
            </h2>
            <p>
              A parser or language model can identify a place and quantity. An operator checks the original
              words, resolves possible duplicates and verifies the request.
            </p>
            <p>Only verified kits enter the allocation model.</p>
            <a href="/verification">
              Open verification <ArrowRight />
            </a>
          </div>
        </section>
        <section className="duo scene solve" id="model">
          <div className="reveal">
            <div className="kicker">04 / Mathematical allocation</div>
            <h2>
              Where can a kit <em>actually go?</em>
            </h2>
            <p>
              Google OR-Tools checks stock, vehicle capacity and open roads. Try closing a road in the
              illustration.
            </p>
            <ol>
              {[
                'Critical unmet demand',
                'Weighted noncritical unmet demand',
                'Fairness shortfalls',
                'Trip travel time',
              ].map((s) => (
                <li key={s}>
                  <Check size={16} />
                  {s}
                </li>
              ))}
            </ol>
            <p>The solver minimises each in order. Fairness can’t override a higher priority.</p>
          </div>
          <NetworkArt />
        </section>
        <section className="duo scene proof" id="proof">
          <div className="reveal">
            <div className="kicker">05 / Synthetic benchmarks</div>
            <h2>
              Count the kits.
              <br />
              <em>Check the gaps.</em>
            </h2>
            <p>
              How much relief can the same fleet carry under different allocation rules? Compare stored runs
              under shared constraints.
            </p>
            <p>These scenarios test the model in simulation. Field performance remains unknown.</p>
            <a href="/evidence">
              Open Evidence Lab <ArrowRight />
            </a>
          </div>
          <div className="reveal">
            <Suspense fallback="Loading comparison…">
              <Chart />
            </Suspense>
          </div>
        </section>
        <Preview />
      </main>
      <footer className="scene">
        <div className="glass reveal">
          <div>
            <h2>
              Every signal matters.
              <br />
              <em>Every village counts.</em>
            </h2>
            <nav>
              <a href="/command">Command centre</a>
              <a href="/inbox">SMS intelligence</a>
              <a href="/allocation">Mathematical allocation</a>
            </nav>
            <nav>
              <a href="/evidence">Evidence Lab</a>
              <a href={repo + '/blob/main/docs/architecture.md'}>Architecture ↗</a>
              <a href={repo}>GitHub ↗</a>
            </nav>
          </div>
          <strong>TOOFAN GRID</strong>
          <small>HackOdisha 6.0 &nbsp; / &nbsp; Research prototype for human decision support</small>
        </div>
      </footer>
    </div>
  )
}
