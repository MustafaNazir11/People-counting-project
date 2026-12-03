import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { DAY_COLORS, WEEKPART_COLORS, tooltipStyle } from './analyticsHelpers'
import SectionHeading from './SectionHeading'

// Percentages and totals come from the backend (same figures as the PDF); this only renders them.
function DonutPanel({ title, items, colors, total, footer }) {
  const { t } = useTranslation()
  const name = (key) => t(`analytics.dayNames.${key}`)
  const pct = (p) => `${arNum(p.toFixed(1))}%`

  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-line bg-white p-5">
      <p className="text-sm font-medium text-body">{title}</p>
      <div className="relative mx-auto my-2 h-[200px] w-full max-w-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={items}
              dataKey="entries"
              nameKey="key"
              innerRadius="62%"
              outerRadius="95%"
              startAngle={90}
              endAngle={-270}
              stroke="#fff"
              strokeWidth={2}
              isAnimationActive={false}
            >
              {items.map((d, i) => <Cell key={d.key} fill={colors[i]} />)}
            </Pie>
            <Tooltip
              wrapperStyle={{ zIndex: 10 }}  // above the centre total overlay
              content={({ active, payload }) => {
                const d = active && payload?.[0]?.payload
                if (!d) return null
                return (
                  <div style={tooltipStyle} className="px-3 py-2">
                    <p className="font-medium text-ink">{name(d.key)}</p>
                    <p className="tabular-nums">{t('analytics.entriesCount', { count: arNum(d.entries) })}</p>
                    <p className="tabular-nums text-muted">{t('analytics.shareOfEntries', { pct: arNum(d.percentage.toFixed(1)) })}</p>
                  </div>
                )
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-medium tabular-nums text-ink">{arNum(total)}</span>
          <span className="text-xs text-muted">{t('analytics.entries')}</span>
        </div>
      </div>
      <ul className={`grid gap-x-6 gap-y-1.5 text-sm ${items.length > 2 ? 'sm:grid-cols-2' : ''}`}>
        {items.map((d, i) => (
          <li key={d.key} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: colors[i] }} aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-body">{name(d.key)}</span>
            <span className="font-medium tabular-nums text-ink">{pct(d.percentage)}</span>
            <span className="w-14 text-end tabular-nums text-muted">{arNum(d.entries)}</span>
          </li>
        ))}
      </ul>
      {footer && <p className="mt-3 text-xs text-muted">{footer}</p>}
    </div>
  )
}

export default function TrafficDistribution({ data, multi, loading, error }) {
  const { t } = useTranslation()
  const hasData = !loading && !error && data?.total_entries > 0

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
              footer={t('analytics.weekendDaysNote', { days: data.weekend_days.map((d) => t(`analytics.dayNames.${d}`)).join(' · ') })}
            />
            <DonutPanel
              title={t('analytics.byDayOfWeek')}
              items={data.day_of_week}
              colors={DAY_COLORS}
              total={data.total_entries}
            />
          </div>
          {multi && <p className="mt-4 text-xs text-muted">{t('analytics.trafficDistributionMultiNote')}</p>}
        </>
      )}
    </section>
  )
}
