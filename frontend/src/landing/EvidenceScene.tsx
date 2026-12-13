import { useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import type fixture from '../fixtures/evidence.json'

type Data = typeof fixture
const fmt = (n: number) => n.toLocaleString('en-IN')

// Counts up once when the figure first becomes visible. Reduced motion shows the value.
function Count({ to, decimals = 0, suffix = '' }: { to: number; decimals?: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  const [v, set] = useState(reduced ? to : 0)
  useEffect(() => {
    if (reduced) return
    const el = ref.current!
    let raf = 0
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return
        io.disconnect()
        const start = performance.now()
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / 1600)
          set(to * (1 - Math.pow(1 - t, 4)))
          if (t < 1) raf = requestAnimationFrame(step)
        }
        raf = requestAnimationFrame(step)
      },
      { threshold: 0.4 },
    )
    io.observe(el)
    return () => {
      io.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [to, reduced])
  return (
    <span ref={ref} className="count">
      {decimals ? v.toFixed(decimals) : fmt(Math.round(v))}
      {suffix}
    </span>
  )
}

export default function EvidenceScene({ data }: { data: Data }) {
  const t = data.historical.totals
  const demand = t.optimisation.demand
  const rows = [
    { key: 'opt', name: 'Optimised allocation', note: 'OR-Tools CP-SAT', v: t.optimisation.allocated },
    { key: 'urg', name: 'Urgency first', note: 'Greedy by urgency', v: t.urgency_greedy.allocated },
    { key: 'fcfs', name: 'First come, first served', note: 'Arrival order', v: t.first_come_first_served.allocated },
    { key: 'rev', name: 'Proportional · revised', note: 'Revised baseline file', v: data.revised },
    { key: 'his', name: 'Proportional · historical', note: 'Original benchmark', v: t.proportional.allocated },
  ]
  const max = Math.max(...rows.map((r) => r.v))
  const gain = t.optimisation.allocated - t.urgency_greedy.allocated
  const pct = (gain / t.urgency_greedy.allocated) * 100
  const crit = data.critical!
  const critPct = ((crit.urgency_greedy - crit.optimisation) / crit.urgency_greedy) * 100
  const times = data.historical.times
  const median = (times[24] + times[25]) / 2
  const violations = Object.values(t).reduce((n, s) => n + s.violations, 0)
  const results = Object.keys(t).length * times.length
  const logX = (ms: number) => (Math.log10(Math.max(ms, 1)) / Math.log10(600)) * 100
  return (
    <div className="ev">
      <header className="ev-head">
        <p className="mono">05 · Evidence · synthetic benchmark</p>
        <h2>
          Count the kits. <em>Check the gaps.</em>
        </h2>
        <p>
          Fifty synthetic shortage scenarios, {fmt(demand)} kits requested in total, the same stock and fleet for every rule. Hard
          constraints were checked independently for every result.
        </p>
      </header>

      <div className="ev-hero">
        <div className="big">
          <span className="num">
            <Count to={t.optimisation.allocated} />
          </span>
          <span className="unit">kits allocated by the optimiser</span>
        </div>
        <div className="delta">
          <b>
            +<Count to={pct} decimals={2} suffix="%" />
          </b>
          <span>
            more kits than urgency first (+{fmt(gain)})
          </span>
        </div>
      </div>

      <ol className="bars" aria-label="Kits allocated across 50 scenarios, by rule">
        {rows.map((r, i) => (
          <li key={r.key} className={r.key} style={{ '--w': r.v / max, '--i': i } as React.CSSProperties}>
            <span className="name">
              {r.name}
              <small>{r.note}</small>
            </span>
            <span className="track">
              <span className="fill" />
            </span>
            <span className="val">{fmt(r.v)}</span>
          </li>
        ))}
      </ol>
      <p className="foot">
        The historical and revised proportional results come from separate benchmark files and are not interchangeable. The
        revised baseline visits larger quotas first.
      </p>

      <div className="ev-grid">
        <figure className="crit">
          <figcaption>
            <span className="mono">Critical unmet demand</span>
            <b>
              −<Count to={critPct} decimals={2} suffix="%" />
            </b>
            <span>versus urgency first, revised suite</span>
          </figcaption>
          <div className="dots" aria-label={`Urgency first ${crit.urgency_greedy} kits unmet, optimised ${crit.optimisation}`}>
            <div>
              <span className="lbl">Urgency first · {crit.urgency_greedy}</span>
              <span className="row">
                {Array.from({ length: Math.round(crit.urgency_greedy / 4) }, (_, i) => (
                  <i key={i} style={{ '--i': i } as React.CSSProperties} />
                ))}
              </span>
            </div>
            <div>
              <span className="lbl">Optimised · {crit.optimisation}</span>
              <span className="row opt">
                {Array.from({ length: Math.round(crit.optimisation / 4) }, (_, i) => (
                  <i key={i} style={{ '--i': i } as React.CSSProperties} />
                ))}
              </span>
            </div>
            <small>Each dot is four kits of critical demand left unmet.</small>
          </div>
        </figure>

        <figure className="runtime">
          <figcaption>
            <span className="mono">Solver-only runtime</span>
            <b>
              <Count to={median} decimals={1} /> ms
            </b>
            <span>median across {times.length} optimised runs</span>
          </figcaption>
          <div className="strip" aria-label={`Runtimes from ${times[0]} to ${times[times.length - 1]} milliseconds`}>
            {times.map((ms, i) => (
              <i key={i} style={{ left: logX(ms) + '%', '--i': i } as React.CSSProperties} />
            ))}
            <span className="median" style={{ left: logX(median) + '%' }}>
              median
            </span>
            <span className="axis">
              <span style={{ left: '0%' }}>1 ms</span>
              <span style={{ left: logX(10) + '%' }}>10</span>
              <span style={{ left: logX(100) + '%' }}>100</span>
              <span style={{ left: '100%' }}>600 ms</span>
            </span>
          </div>
        </figure>

        <ul className="facts">
          <li>
            <b>
              {t.optimisation.optimal}/{times.length}
            </b>
            <span>optimised runs proven optimal within their model</span>
          </li>
          <li>
            <b>{violations}</b>
            <span>hard-constraint violations across {results} strategy results, original benchmark</span>
          </li>
          {data.carrier && (
            <li>
              <b>2 SMS</b>
              <span>
                Carrier tests with synthetic requests. <a href="/evidence?tab=carrier">Published record and owner’s retest ↗</a>
              </span>
            </li>
          )}
        </ul>
      </div>
      <p className="caveat">
        Synthetic scenarios test the model, not the field. These results do not show performance in a real cyclone. An independent
        constraint certificate is a check, not a formal proof of every property.
        <a href="/evidence">
          Open Evidence Lab <ArrowRight size={15} />
        </a>
      </p>
    </div>
  )
}
