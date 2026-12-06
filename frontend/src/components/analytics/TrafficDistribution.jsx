import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { DAY_COLORS, WEEKPART_COLORS } from './analyticsHelpers'
import SectionHeading from './SectionHeading'

// Same layout as the PDF (pdf_service.donut / donut_labels): labels outside the ring on thin elbow lines.
// Labels sorted by y on each side are pushed apart by at least `gap` and kept inside [lo, hi].
function spread(ys, gap, lo, hi) {
  const out = []
  for (const y of ys) out.push(out.length ? Math.max(y, out[out.length - 1] + gap) : Math.max(y, lo))
  if (out.length && out[out.length - 1] > hi) {
    out[out.length - 1] = hi
    for (let i = out.length - 2; i >= 0; i--) out[i] = Math.min(out[i], out[i + 1] - gap)
  }
  return out
}

function donutLabels(fracs, cx, cy, R, gap, lo, hi) {
  let a0 = 0
  const labels = fracs.map((f, i) => {
    const m = a0 + Math.PI * f  // mid-angle, clockwise from 12 o'clock
    a0 += 2 * Math.PI * f
    const s = Math.sin(m), c = Math.cos(m)
    return { i, right: s >= -1e-9, ax: cx + (R + 1) * s, ay: cy - (R + 1) * c, ex: cx + (R + 9) * s, y: cy - (R + 9) * c }
  }).filter((l) => fracs[l.i])  // no slice, no label; the legend still lists zero days
  for (const right of [true, false]) {
    const side = labels.filter((l) => l.right === right).sort((p, q) => p.y - q.y)
    spread(side.map((l) => l.y), gap, lo, hi).forEach((y, k) => { side[k].y = y })
  }
  return labels
}

const FONT = 11, R = 56, r = 36, H = 164

export function Donut({ items, colors, total, names, pct, centerLabel }) {
  const texts = items.map((d) => [names(d.key), pct(d.percentage)])
  // Wide enough for the longest label on either side, so nothing is cut off.
  const labelW = Math.max(...texts.map(([n, p]) => n.length + p.length + 1)) * FONT * 0.56
  const cx = Math.round(Math.max(160, R + 25 + labelW + 4)), cy = H / 2
  const pt = (a, rad) => [cx + rad * Math.sin(a), cy - rad * Math.cos(a)]
  const slices = []
  let a0 = 0
  items.forEach((d, i) => {
    const frac = d.entries / total
    if (!frac) return
    const a1 = a0 + 2 * Math.PI * frac
    const big = frac > 0.5 ? 1 : 0
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = [pt(a0, R), pt(a1, R), pt(a1, r), pt(a0, r)]
    const tip = `${texts[i][0]} · ${texts[i][1]} · ${arNum(d.entries)}`
    slices.push(frac > 0.9999
      ? <circle key={d.key} cx={cx} cy={cy} r={(R + r) / 2} fill="none" stroke={colors[i]} strokeWidth={R - r}><title>{tip}</title></circle>
      : <path key={d.key} d={`M${x0},${y0} A${R},${R} 0 ${big} 1 ${x1},${y1} L${x2},${y2} A${r},${r} 0 ${big} 0 ${x3},${y3} Z`}
          fill={colors[i]} stroke="#fff" strokeWidth={1.5}><title>{tip}</title></path>)
    a0 = a1
  })
  const labels = donutLabels(items.map((d) => d.entries / total), cx, cy, R, 13, 9, H - 6)
  return (
    <svg viewBox={`0 0 ${2 * cx} ${H}`} className="mx-auto my-2 h-auto w-full max-w-[460px]" direction="ltr" role="img"
      aria-label={texts.map(([n, p]) => `${n} ${p}`).join(', ')}>
      {slices}
      {labels.map((l) => {
        const sign = l.right ? 1 : -1, xEnd = cx + sign * (R + 22)
        return (
          <g key={items[l.i].key}>
            <polyline points={`${l.ax},${l.ay} ${l.ex},${l.y} ${xEnd},${l.y}`} fill="none" stroke="#94A3B8" strokeWidth={0.6} />
            <text x={xEnd + sign * 3} y={l.y + 3} textAnchor={l.right ? 'start' : 'end'} fontSize={FONT}>
              {/* FSI..PDI isolates an Arabic name so the percentage stays beside it */}
              <tspan fontWeight={600} fill="#1E293B">{`⁨${texts[l.i][0]}⁩`}</tspan>
              <tspan fontWeight={600} fill="#1E293B">{` ${texts[l.i][1]}`}</tspan>
            </text>
          </g>
        )
      })}
      <text x={cx} y={cy + 3} textAnchor="middle" fontSize={Math.min(19, Math.floor(100 / String(arNum(total)).length))} fontWeight={600} fill="#17263C">{arNum(total)}</text>
      <text x={cx} y={cy + 14} textAnchor="middle" fontSize={7.5} fill="#64748B">{centerLabel}</text>
    </svg>
  )
}

// Percentages and totals come from the backend (same figures as the PDF); this only renders them.
function DonutPanel({ title, items, colors, total, footer, legend = false, aside }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-line bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-sm font-medium text-body">{title}</p>
        {aside}
      </div>
      <Donut items={items} colors={colors} total={total} names={(key) => t(`analytics.dayNames.${key}`)}
        pct={(p) => `${arNum(p.toFixed(1))}%`} centerLabel={t('analytics.entries')} />
      {legend && (
        <ul className="mt-auto grid grid-cols-2 gap-x-4 gap-y-2 pt-2 text-sm font-medium text-ink">
          {items.map((d, i) => (
            <li key={d.key} className="flex min-w-0 items-center gap-1.5">
              <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colors[i] }} aria-hidden="true" />
              <span className="truncate">{t(`analytics.dayNames.${d.key}`)} = {t('analytics.entriesCount', { count: arNum(d.entries) })}</span>
            </li>
          ))}
        </ul>
      )}
      {footer && <div className="mt-auto grid grid-cols-2 gap-3 pt-3 text-center text-sm text-body">{footer}</div>}
    </div>
  )
}

export default function TrafficDistribution({ data, loading, error, disabled }) {
  const { t } = useTranslation()
  // Shorter ranges keep the section in place, greyed out, so users know it exists.
  if (disabled) {
    return (
      <section className="card" aria-disabled="true">
        <div className="pointer-events-none select-none opacity-50 grayscale">
          <SectionHeading title={t('analytics.trafficDistribution')} description={t('analytics.trafficDistributionDesc')} />
        </div>
        <div className="relative">
          {/* Skeleton of the two donut panels; static (no pulse) since nothing is loading. */}
          <div className="grid gap-4 lg:grid-cols-2" aria-hidden="true">
            {[t('analytics.weekdayWeekend'), t('analytics.byDayOfWeek')].map((title) => (
              <div key={title} className="flex flex-col rounded-lg border border-line bg-white p-5">
                <p className="text-sm font-medium text-faint">{title}</p>
                <svg viewBox="0 0 320 164" className="mx-auto my-2 h-auto w-full max-w-[460px]">
                  <circle cx="160" cy="82" r="46" fill="none" stroke="#EFEAE0" strokeWidth="20" />
                  <rect x="40" y="40" width="56" height="8" rx="4" fill="#EFEAE0" />
                  <rect x="224" y="116" width="56" height="8" rx="4" fill="#EFEAE0" />
                </svg>
                <div className="mx-auto mt-auto h-2.5 w-2/3 rounded-full bg-subtle" />
              </div>
            ))}
          </div>
          <div className="absolute inset-0 flex items-center justify-center p-4">
            <p className="max-w-md rounded-lg border border-line bg-white/95 px-4 py-3 text-center text-sm text-muted shadow-[0_1px_2px_rgba(23,38,60,0.08)]">
              {t('analytics.distributionMinDays')}
            </p>
          </div>
        </div>
      </section>
    )
  }
  const hasData = !loading && !error && data?.total_entries > 0
  // Ties are all named, like the PDF.
  const peak = hasData ? Math.max(...data.day_of_week.map((d) => d.entries)) : 0

  return (
    <section className="card">
      <SectionHeading title={t('analytics.trafficDistribution')} description={t('analytics.trafficDistributionDesc')} />
      {loading ? (
        <div className="flex h-[200px] items-center justify-center text-sm text-muted">{t('common.loading')}</div>
      ) : error ? (
        <p role="alert" className="flex h-[200px] items-center justify-center text-sm text-danger">{error}</p>
      ) : !hasData ? (
        <div className="flex h-[200px] items-center justify-center text-sm text-muted">{t('analytics.noEntriesRange')}</div>
      ) : (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <DonutPanel
              title={t('analytics.weekdayWeekend')}
              items={data.weekday_weekend}
              colors={WEEKPART_COLORS}
              total={data.total_entries}
              footer={data.weekday_weekend.map((part, i) => (
                <div key={part.key} className="min-w-0">
                  <p className="mb-1 flex items-center justify-center gap-1.5 font-semibold text-ink">
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: WEEKPART_COLORS[i] }} aria-hidden="true" />
                    {t(`analytics.dayNames.${part.key}`)} = {t('analytics.entriesCount', { count: arNum(part.entries) })}
                  </p>
                  <p className="text-balance">
                    {data.day_of_week
                      .filter((d) => data.weekend_days.includes(d.key) === (part.key === 'weekend'))
                      .map((d) => t(`analytics.dayNames.${d.key}`)).join(' · ')}
                  </p>
                </div>
              ))}
            />
            <DonutPanel
              title={t('analytics.byDayOfWeek')}
              items={data.day_of_week}
              colors={DAY_COLORS}
              legend
              aside={(
                  <div className="ms-auto flex flex-wrap items-center justify-end gap-1.5 text-xs">
                    <span className="text-muted">{t('analytics.busiestDow')}</span>
                    {data.day_of_week.map((d, i) => d.entries === peak && (
                      <span key={d.key} className="inline-flex items-center gap-1.5 rounded-full border border-gold-line bg-gold-soft px-2.5 py-0.5 font-semibold text-ink">
                        <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: DAY_COLORS[i] }} aria-hidden="true" />
                        {t(`analytics.dayNames.${d.key}`)}
                      </span>
                    ))}
                  </div>
                )}
              total={data.total_entries}
            />
          </div>
        </>
      )}
    </section>
  )
}
