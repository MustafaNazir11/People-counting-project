import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { CHILD_COLOR, FEMALE_COLOR, MALE_COLOR, NEUTRAL_FILL, PEAK_COLOR, X_AXIS_H, axisTick, kFormat, tooltipStyle, xAxisLabel, yAxisLabel } from '../analytics/analyticsHelpers'
import SectionHeading from '../analytics/SectionHeading'

function Empty({ children }) {
  return (
    <div className="flex h-[200px] items-center justify-center rounded-lg border border-dashed border-line px-4 text-center text-sm text-muted">
      {children}
    </div>
  )
}

function Meter({ label, value, total, color }) {
  const pct = total ? Math.round((value / total) * 100) : 0
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm">
        <span className="text-body">{label}</span>
        <span className="tabular-nums text-ink">
          {arNum(value)} <span className="text-xs text-muted">· <bdi dir="ltr">{arNum(pct)}%</bdi></span>
        </span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  )
}

export function VisitorMix({ totals, loading }) {
  const { t } = useTranslation()
  return (
    <section className="card">
      <SectionHeading title={t('overview.visitorMix')} description={t('overview.visitorMixDesc')} />
      {loading || !totals.in ? (
        <Empty>{loading ? t('common.loading') : t('overview.noTrafficToday')}</Empty>
      ) : (
        <div className="space-y-5">
          <Meter label={t('analytics.male')}     value={totals.male}     total={totals.in} color={MALE_COLOR} />
          <Meter label={t('analytics.female')}   value={totals.female}   total={totals.in} color={FEMALE_COLOR} />
          <Meter label={t('analytics.children')} value={totals.children} total={totals.in} color={CHILD_COLOR} />
          <p className="border-t border-line pt-4 text-sm text-muted">
            {t('overview.groupsToday', { count: arNum(totals.groups) })}
          </p>
        </div>
      )}
    </section>
  )
}

const hourLabel = (h) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, { hour: 'numeric' })

export function BusiestHours({ data, loading }) {
  const { t } = useTranslation()
  const peak = data.reduce((best, d) => (d.entries > best.entries ? d : best), data[0])
  return (
    <section className="card">
      <SectionHeading
        title={t('overview.busiestHours')}
        description={peak?.entries ? t('overview.peakAt', { hour: hourLabel(peak.hour) }) : t('overview.busiestHoursDesc')}
      />
      {loading || !peak?.entries ? (
        <Empty>{loading ? t('common.loading') : t('overview.noTrafficToday')}</Empty>
      ) : (
        <div className="h-[200px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 20, right: 12, left: 0, bottom: 0 }}>
              <XAxis dataKey="hour" tickLine={false} axisLine={false} tick={axisTick} tickFormatter={hourLabel} interval={5} height={X_AXIS_H} label={xAxisLabel(t('axis.hour'))} />
              <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} allowDecimals={false} width={60} label={yAxisLabel(t('analytics.entries'))} />
              <Tooltip
                contentStyle={tooltipStyle}
                cursor={{ fill: '#FAF8F3' }}
                labelFormatter={hourLabel}
                formatter={(v) => [arNum(v), t('analytics.entries')]}
              />
              <Bar dataKey="entries" radius={[3, 3, 0, 0]}>
                {data.map((d) => <Cell key={d.hour} fill={d.hour === peak.hour ? PEAK_COLOR : NEUTRAL_FILL} />)}
                <LabelList position="top" formatter={(v) => (v ? arNum(v) : '')} fill="#253247" fontSize={10} fontWeight={600} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  )
}

export function TopStores({ data, loading }) {
  const { t } = useTranslation()
  const max = data[0]?.total || 0
  return (
    <section className="card">
      <SectionHeading title={t('overview.topStores')} description={t('overview.topStoresDesc')} />
      {loading || !max ? (
        <Empty>{loading ? t('common.loading') : t('overview.noTrafficToday')}</Empty>
      ) : (
        <ol className="space-y-4">
          {data.map((store, i) => (
            <li key={store.name} className="flex items-center gap-3">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-medium tabular-nums ${i === 0 ? 'bg-gold-soft text-gold-dark' : 'bg-subtle text-body'}`}>
                {arNum(i + 1)}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate text-ink">{store.name}</span>
                  <span className="shrink-0 tabular-nums text-body">{arNum(store.total)}</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-subtle">
                  <div className="h-full rounded-full" style={{ width: `${(store.total / max) * 100}%`, background: i === 0 ? PEAK_COLOR : NEUTRAL_FILL }} />
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
