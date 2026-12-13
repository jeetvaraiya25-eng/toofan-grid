import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, CornerDownLeft, MapPin, Search, Zap, type LucideIcon } from 'lucide-react'
import { useApi, type S } from '../api'
import { navigate } from './router'

type Item = { label: string; hint: string; href: string; group: string; icon?: LucideIcon }

export function Palette({ pages, open, onClose }: { pages: Item[]; open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  const villages = useApi<S['VillagePage']>(open ? 'villages?limit=200' : null)
  const items = useMemo(() => {
    const all: Item[] = [
      ...pages,
      { label: 'New allocation recommendation', hint: 'Allocation', href: '/allocation', group: 'Actions', icon: Zap },
      { label: 'Record a road disruption', hint: 'Road disruptions', href: '/roads', group: 'Actions', icon: Zap },
      {
        label: 'Duplicate review',
        hint: 'Verification',
        href: '/verification?tab=duplicates',
        group: 'Actions',
        icon: Zap,
      },
      {
        label: 'Contact checks',
        hint: 'Verification',
        href: '/verification?tab=contacts',
        group: 'Actions',
        icon: Zap,
      },
      ...(villages.data?.data ?? []).map((v) => ({
        label: v.name.replace(/^Synthetic /, ''),
        hint: v.verified_kit_demand + ' verified kits · ' + v.contact_status.replaceAll('_', ' '),
        href: '/villages?id=' + v.id,
        group: 'Villages',
        icon: MapPin,
      })),
    ]
    const t = q.trim().toLowerCase()
    if (!t) return all
    // Rank: label starts with the query, then label contains it, then the description does.
    const score = (x: Item) => {
      const l = x.label.toLowerCase().replace(/^synthetic /, '')
      return l.startsWith(t) ? 0 : x.label.toLowerCase().includes(t) ? 1 : x.hint.toLowerCase().includes(t) ? 2 : 9
    }
    return all
      .map((x) => [score(x), x] as const)
      .filter(([n]) => n < 9)
      .sort((a, b) => a[0] - b[0])
      .map(([, x]) => x)
  }, [pages, villages.data, q])

  useEffect(() => {
    if (open) {
      setQ('')
      setI(0)
      requestAnimationFrame(() => input.current?.focus())
    }
  }, [open])
  if (!open) return null
  const go = (it?: Item) => {
    if (!it) return
    onClose()
    navigate(it.href)
  }
  let last = ''
  return (
    <div className="palette-veil" onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Go to"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onClose()
          else if (e.key === 'ArrowDown') {
            e.preventDefault()
            setI((x) => Math.min(items.length - 1, x + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setI((x) => Math.max(0, x - 1))
          } else if (e.key === 'Enter') go(items[i])
        }}
      >
        <label className="palette-in">
          <Search size={18} aria-hidden />
          <input
            ref={input}
            value={q}
            onChange={(e) => {
              setQ(e.target.value)
              setI(0)
            }}
            placeholder="Go to a page, village or action"
            aria-label="Search pages, villages and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={items[i] ? 'pal-' + i : undefined}
          />
        </label>
        <ul id="palette-list" role="listbox">
          {items.map((it, n) => {
            const head = it.group !== last
            last = it.group
            return (
              <li key={it.group + it.href + it.label} role="presentation">
                {head && <div className="palette-group">{it.group}</div>}
                <div
                  id={'pal-' + n}
                  role="option"
                  aria-selected={n === i}
                  className="palette-item"
                  onMouseEnter={() => setI(n)}
                  onClick={() => go(it)}
                >
                  <span className="pi-ico" aria-hidden>
                    {it.icon ? <it.icon size={15} /> : <Search size={15} />}
                  </span>
                  <span className="pi-t">
                    <span>{it.label}</span>
                    <small title={it.hint}>{it.hint}</small>
                  </span>
                  <CornerDownLeft size={14} className="pi-go" aria-hidden />
                </div>
              </li>
            )
          })}
          {!items.length && <li className="palette-none">No match</li>}
        </ul>
        <div className="palette-foot" aria-hidden>
          <span>
            <kbd>
              <ArrowUp size={11} />
            </kbd>
            <kbd>
              <ArrowDown size={11} />
            </kbd>{' '}
            Navigate
          </span>
          <span>
            <kbd>
              <CornerDownLeft size={11} />
            </kbd>{' '}
            Open
          </span>
          <span>
            <kbd>Esc</kbd> Close
          </span>
        </div>
      </div>
    </div>
  )
}
