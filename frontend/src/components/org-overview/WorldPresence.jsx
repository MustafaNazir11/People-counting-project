import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { boxSize, countryBox, fitBoxes } from '../../utils/mapViewport'
import { Card } from '../platform-admin/ui'
import Growth from './Growth'
import { orDash } from './format'

const LAND = '#E2E5E8'
const PRESENT = '#8DA2C0'
const ACTIVE = '#17263C'
const TIP_WIDTH = 224 // px, w-56

// rows: [{ code, name, stores, current, avg, growth }] for every country with stores; selected: Set of codes.
// The view fits those countries, not the selection, so filtering never moves the map.
export default function WorldPresence({ rows, selected, loading, onSelect }) {
  const { t } = useTranslation()
  // ~570 KB of shapes (215 KB gzipped), loaded only with this section.
  const [map, setMap] = useState(null)
  const [hover, setHover] = useState(null) // { code, x, y, w } in px within the map; x null = keyboard focus
  useEffect(() => { import('./worldMap').then(setMap) }, [])

  const byCode = new Map(rows.map((r) => [r.code, r]))
  const fill = (code) => (selected.has(code) ? ACTIVE : byCode.has(code) ? PRESENT : LAND)
  const track = (code) => (e) => {
    const box = e.currentTarget.ownerSVGElement.parentElement.getBoundingClientRect()
    setHover({ code, x: e.clientX - box.left, y: e.clientY - box.top, w: box.width })
  }
  const interactive = (code) => byCode.has(code) && {
    role: 'button', tabIndex: 0, className: 'cursor-pointer outline-none focus-visible:stroke-blue focus-visible:[stroke-width:2]',
    'aria-label': byCode.get(code).name, 'aria-pressed': selected.has(code),
    onClick: () => onSelect(code),
    onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(code) } },
    onMouseMove: track(code), onMouseLeave: () => setHover(null),
    onFocus: () => setHover({ code, x: null }), onBlur: () => setHover(null),
  }
  const { view, dots } = useMemo(() => {
    if (!map) return { dots: [] }
    const boxes = rows.flatMap(({ code }) => {
      const at = map.COUNTRY_POINTS[code]
      const box = map.COUNTRY_PATHS[code] ? countryBox(map.COUNTRY_PATHS[code]) : at && [...at, ...at]
      return box ? [[code, box]] : []
    })
    const [x0, y0, x1, y1] = fitBoxes(boxes.map(([, box]) => box), map.WORLD)
    const span = Math.max(x1 - x0, (y1 - y0) * 2) // the map is about twice as wide as it is high
    return {
      view: { box: `${x0} ${y0} ${x1 - x0} ${y1 - y0}`, dot: span * 0.01 },
      // Dots for countries too small to see or point at in this view.
      dots: boxes.filter(([, box]) => boxSize(box) < span * 0.02).map(([code, [a, b, c, d]]) => [code, [(a + c) / 2, (b + d) / 2]]),
    }
  }, [map, rows])
  const dotted = new Set(dots.map(([code]) => code))
  const tip = hover && byCode.get(hover.code)

  return (
    <Card title={t('org.presenceTitle')} description={t('org.presenceDesc')} className="flex h-full flex-col">
      <div className="relative flex-1 p-4">
        {/* Geography does not mirror in RTL. */}
        <div dir="ltr" className="relative">
          {map && !loading ? (
            // The browser centres the view in the box and fills the rest with the surrounding land, at any aspect ratio.
            <svg viewBox={view.box} className="aspect-[4/3] w-full sm:aspect-[1000/480]" role="group" aria-label={t('org.presenceTitle')}>
              {Object.entries(map.COUNTRY_PATHS).map(([code, d]) => (
                <path key={code} d={d} fill={fill(code)} stroke="#FFFFFF" strokeWidth={0.75} vectorEffect="non-scaling-stroke" {...(!dotted.has(code) && interactive(code))} />
              ))}
              {dots.map(([code, [cx, cy]]) => (
                <circle key={code} cx={cx} cy={cy} r={view.dot} fill={fill(code)} stroke="#FFFFFF" strokeWidth={1} vectorEffect="non-scaling-stroke" {...interactive(code)} />
              ))}
            </svg>
          ) : <div className="aspect-[4/3] w-full sm:aspect-[1000/480] rounded-lg bg-subtle motion-safe:animate-pulse" />}
          {tip && (
            <div
              role="tooltip"
              dir="auto"
              className="pointer-events-none absolute z-10 w-56 rounded-lg border border-line bg-surface p-3 text-xs shadow-lg"
              style={hover.x == null ? { left: 8, top: 8 } : { left: Math.max(0, Math.min(hover.x > hover.w / 2 ? hover.x - 12 - TIP_WIDTH : hover.x + 12, hover.w - TIP_WIDTH)), top: hover.y + 12 }}
            >
              <p className="mb-1.5 text-sm font-semibold text-ink"><bdi>{tip.name}</bdi></p>
              <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-body">
                <dt>{t('common.stores')}</dt><dd className="text-end tabular-nums">{arNum(tip.stores)}</dd>
                <dt>{t('org.visitorsPeriod')}</dt><dd className="text-end tabular-nums">{orDash(tip.current)}</dd>
                <dt>{t('org.avgDailyStore')}</dt><dd className="text-end tabular-nums">{orDash(tip.avg)}</dd>
                <dt>{t('org.change')}</dt><dd className="text-end"><Growth value={tip.growth} /></dd>
              </dl>
            </div>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: PRESENT }} aria-hidden="true" />{t('org.hasStores')}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: ACTIVE }} aria-hidden="true" />{t('org.inScope')}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: LAND }} aria-hidden="true" />{t('org.noStoresLegend')}</span>
        </div>
        {/* Also reachable without the map, and for countries too small to point at. */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {rows.map((r) => (
            <button key={r.code} type="button" aria-pressed={selected.has(r.code)} onClick={() => onSelect(r.code)}
              className={`rounded-md border px-2 py-1 text-xs font-medium transition-colors ${selected.has(r.code) ? 'border-navy bg-navy text-white' : 'border-line bg-surface text-body hover:bg-subtle'}`}>
              <bdi>{r.name}</bdi> <span className="tabular-nums opacity-70">{arNum(r.stores)}</span>
            </button>
          ))}
        </div>
      </div>
    </Card>
  )
}
