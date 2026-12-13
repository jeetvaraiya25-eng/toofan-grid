import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import type { S, useApi } from '../api'

export const SummaryContext = createContext<ReturnType<typeof useApi<S['DashboardSummary']>> | null>(null)
export function useSummary() {
  const query = useContext(SummaryContext)
  if (!query) throw new Error('Dashboard summary provider missing')
  return query
}

// Display the reported value immediately. Only highlight actual changes.
export function Num({ value, format }: { value: number | null | undefined; format?: (n: number) => string }) {
  const [dir, setDir] = useState<'' | 'up' | 'down'>('')
  const previous = useRef(value)
  useEffect(() => {
    const start = previous.current
    previous.current = value
    if (start == null || value == null || start === value) {
      setDir('')
      return
    }
    setDir(value > start ? 'up' : 'down')
    const timer = window.setTimeout(() => setDir(''), 1600)
    return () => clearTimeout(timer)
  }, [value])
  if (value == null) return <span className="num">—</span>
  return (
    <span className="num" data-dir={dir || undefined}>
      {format ? format(value) : value.toLocaleString('en-IN')}
    </span>
  )
}

export function Pill({ value, children }: { value: string; children?: ReactNode }) {
  return (
    <span className="tag ops-status" data-value={value}>
      {children ?? value.replaceAll('_', ' ')}
    </span>
  )
}

/** Horizontal proportion bar. Values are drawn to scale against `max`. */
export function Bar({
  value,
  max,
  tone = 'signal',
  label,
  mark,
}: {
  value: number
  max: number
  tone?: 'signal' | 'warn' | 'crit' | 'info' | 'mute'
  label?: string
  mark?: number
}) {
  const w = max > 0 ? Math.min(100, (100 * value) / max) : 0
  return (
    <span className={'cbar ' + tone} role={label ? 'img' : undefined} aria-label={label}>
      {mark != null && max > 0 && <b className="mk" style={{ left: Math.min(100, (100 * mark) / max) + '%' }} />}
      <i style={{ width: w + '%' }} />
    </span>
  )
}

export function Skeleton({ rows = 3, h = 14 }: { rows?: number; h?: number }) {
  return (
    <div className="skel" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} style={{ height: h, width: 100 - ((i * 17) % 40) + '%' }} />
      ))}
    </div>
  )
}

export function Section({
  title,
  aside,
  children,
  className = '',
  id,
}: {
  title: ReactNode
  aside?: ReactNode
  children: ReactNode
  className?: string
  id?: string
}) {
  return (
    <section className={'panel ' + className} id={id}>
      <header className="sec-head">
        <h2>{title}</h2>
        {aside && <div className="sec-aside">{aside}</div>}
      </header>
      {children}
    </section>
  )
}

/**
 * Segmented meter: `n` capsules, filled in proportion to value / max, drawn to scale.
 * An optional mark shows a reference value (for example verified demand) on the same scale.
 */
export function Seg({
  value,
  max,
  n = 28,
  tone = 'signal',
  mark,
  markLabel,
  label,
}: {
  value: number
  max: number
  n?: number
  tone?: 'signal' | 'warn' | 'crit' | 'info' | 'mute'
  mark?: number
  /** Name of the reference the mark shows; rendered as a tooltip on the mark. */
  markLabel?: string
  label?: string
}) {
  const filled = max > 0 ? Math.round((Math.min(value, max) / max) * n) : 0
  // The reference mark sits at its exact fraction of the scale, not snapped to a segment.
  const markPct = mark != null && max > 0 ? Math.min(100, (mark / max) * 100) : null
  return (
    <span className={'meter ' + tone} role="img" aria-label={label ?? value + ' of ' + max}>
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < filled ? 'on' : ''} style={{ ['--i' as string]: i }} />
      ))}
      {markPct != null && <b className="meter-mark" style={{ left: markPct + '%' }} data-tip={markLabel} aria-hidden />}
    </span>
  )
}

/** Page header slot: pages render page-specific metrics or actions into the shared header. */
export const HeadSlot = createContext<HTMLElement | null>(null)
export function HeadExtra({ children }: { children: ReactNode }) {
  const el = useContext(HeadSlot)
  return el ? createPortal(children, el) : null
}

/** Radial gauge with rounded caps. The arc is drawn to scale (value / max of a 270° sweep). */
export function Ring({
  value,
  max,
  size = 168,
  stroke = 12,
  tone = 'signal',
  children,
  label,
}: {
  value: number
  max: number
  size?: number
  stroke?: number
  tone?: 'signal' | 'warn' | 'crit' | 'info'
  children?: ReactNode
  label?: string
}) {
  const r = (size - stroke) / 2 - 6
  const c = 2 * Math.PI * r
  const sweep = 0.75
  const k = max > 0 ? Math.min(1, value / max) : 0
  const ticks = 45
  return (
    <div className={'ring ' + tone} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden>
        <defs>
          <linearGradient id={'rg-' + tone} x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="var(--ring-a)" />
            <stop offset="1" stopColor="var(--ring-b)" />
          </linearGradient>
        </defs>
        <g transform={`rotate(135 ${size / 2} ${size / 2})`}>
          {Array.from({ length: ticks + 1 }, (_, i) => {
            const a = (i / ticks) * sweep * 2 * Math.PI
            const r1 = size / 2 - 2,
              r2 = size / 2 - (i % 5 ? 5 : 8)
            return (
              <line
                key={i}
                x1={size / 2 + Math.cos(a) * r1}
                y1={size / 2 + Math.sin(a) * r1}
                x2={size / 2 + Math.cos(a) * r2}
                y2={size / 2 + Math.sin(a) * r2}
                className={i / ticks <= k ? 'tk on' : 'tk'}
              />
            )
          })}
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            className="ring-track"
            strokeWidth={stroke}
            strokeDasharray={`${c * sweep} ${c}`}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            className="ring-fill"
            stroke={`url(#rg-${tone})`}
            strokeWidth={stroke}
            strokeDasharray={`${c * sweep * k} ${c}`}
          />
        </g>
      </svg>
      <div className="ring-c">{children}</div>
    </div>
  )
}

/**
 * Capsule columns: one per item, outer capsule = reference value (for example verified demand),
 * inner fill = achieved value (for example allocated kits). Heights share one linear scale.
 */
export function Capsules({
  items,
  unit = 'kits',
  height = 150,
}: {
  items: { id: string; label: string; total: number; part?: number; tone?: string; href?: string; note?: string }[]
  unit?: string
  height?: number
}) {
  const [hover, setHover] = useState<string | null>(null)
  const max = Math.max(1, ...items.map((i) => Math.max(i.total, i.part ?? 0)))
  return (
    <div className="caps" style={{ ['--h' as string]: height + 'px', ['--n' as string]: items.length }}>
      {items.map((it) => {
        const h = (it.total / max) * 100
        const p = it.part != null && it.total > 0 ? (Math.min(it.part, it.total) / it.total) * 100 : 0
        const body = (
          <>
            <span className="cap-val mono">
              {it.total === 0 ? '—' : it.part != null ? it.part + '/' + it.total : it.total}
            </span>
            <span className="cap-track">
              <span
                className={'cap ' + (it.tone ?? '') + (it.total === 0 ? ' zero' : '')}
                style={{
                  height: Math.max(h, it.total > 0 ? 6 : 0) + '%',
                  ['--w' as string]: Math.max(h, it.total > 0 ? 4 : 0) + '%',
                }}
              >
                {it.part != null && (
                  <span className="cap-fill" style={{ height: p + '%', ['--p' as string]: p + '%' }} />
                )}
              </span>
            </span>
            <span className="cap-label" title={it.label}>
              {it.label}
            </span>
            {hover === it.id && (
              <span className="cap-tip" role="tooltip">
                <b>{it.label}</b>
                {it.part != null && it.total === 0 ? (
                  <>No verified need recorded</>
                ) : it.part != null ? (
                  <>
                    {it.part} of {it.total} {unit} planned
                    <br />
                    {it.total - Math.min(it.part, it.total)} unmet
                  </>
                ) : it.total === 0 ? (
                  <>No verified need recorded</>
                ) : (
                  <>
                    {it.total} {unit}
                  </>
                )}
                {it.note && (
                  <>
                    <br />
                    <small>{it.note}</small>
                  </>
                )}
              </span>
            )}
          </>
        )
        const props = {
          key: it.id,
          className: 'cap-col',
          onPointerEnter: () => setHover(it.id),
          onPointerLeave: () => setHover(null),
          onFocus: () => setHover(it.id),
          onBlur: () => setHover(null),
          'aria-label': it.label + ': ' + (it.part != null ? it.part + ' of ' + it.total : it.total) + ' ' + unit,
        }
        return it.href ? (
          <a {...props} href={it.href}>
            {body}
          </a>
        ) : (
          <div {...props} tabIndex={0}>
            {body}
          </div>
        )
      })}
    </div>
  )
}
