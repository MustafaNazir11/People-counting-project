import { AlertCircle, ArrowDownRight, ArrowUpRight, Baby, Mars, Users, Venus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { formatUpdatedAt } from './analyticsHelpers'

function Trend({ value }) {
  const { t } = useTranslation()
  if (value === undefined) return <p className="mb-6 mt-2 h-5 text-sm text-faint">—</p>
  const positive = value >= 0
  const Icon = positive ? ArrowUpRight : ArrowDownRight
  return (
    <p className="mb-6 mt-2 flex h-5 items-center gap-1 text-sm text-muted">
      <span className={`inline-flex items-center gap-0.5 font-medium tabular-nums ${positive ? 'text-emerald-700' : 'text-rose-700'}`}>
        <Icon size={14} strokeWidth={1.5} aria-hidden="true" />
        <bdi dir="ltr">{arNum(Math.abs(value))}%</bdi>
      </span>
      {t('analytics.vsPrevious')}
    </p>
  )
}

function Metric({ icon: Icon, label, value, loading }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-2 text-sm text-muted">
        <Icon size={16} strokeWidth={1.5} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <p className="mt-1 ps-6 text-lg font-medium tabular-nums text-ink">
        {loading ? '—' : arNum(value)}
      </p>
    </div>
  )
}

function CardHeader({ label, icon: Icon, live = false }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-body">
        {live && <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden="true" />}
        {label}
      </h3>
      <Icon size={16} strokeWidth={1.5} className="text-faint rtl:-scale-x-100" aria-hidden="true" />
    </div>
  )
}

const figure = 'mt-4 text-5xl font-medium leading-none tracking-[-1px] text-ink tabular-nums'

export default function TrafficCards({ loading, totals, previousTotals, occupancyLoading, occupancyError, occupancy, occupancyUpdatedAt }) {
  const { t } = useTranslation()
  const growthIn = previousTotals.totalIn
    ? Math.round(((totals.totalIn - previousTotals.totalIn) / previousTotals.totalIn) * 100)
    : undefined
  const growthOut = previousTotals.totalOut
    ? Math.round(((totals.totalOut - previousTotals.totalOut) / previousTotals.totalOut) * 100)
    : undefined
  const shown = (value) => loading ? '—' : arNum(value)

  // Errors show in the alert above the figure, so the figure itself stays a dash
  const occupancyValue = occupancyLoading || occupancyError || occupancy.total === null
    ? '—'
    : arNum(occupancy.total)
  const isLive = !occupancyLoading && !occupancyError && occupancy.total !== null

  const cardClass = 'card flex h-full min-h-[264px] flex-col'
  // The live occupancy card is the one bright element: solid cream with a gold hairline
  const liveCard = '!border-gold !bg-ivory'
  const breakdown = (male, female, children) => (
    <div className="mt-auto grid grid-cols-3 gap-4 border-t border-line pt-4">
      <Metric icon={Mars}  label={t('analytics.male')}     value={male}     loading={loading} />
      <Metric icon={Venus} label={t('analytics.female')}   value={female}   loading={loading} />
      <Metric icon={Baby}  label={t('analytics.children')} value={children} loading={loading} />
    </div>
  )

  return (
    <section aria-label="Visitor totals" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow">{t('analytics.trafficOverview')}</p>
        {occupancyUpdatedAt && (
          <span className="font-mono text-xs text-muted">
            {t('common.snapshot')} · {formatUpdatedAt(occupancyUpdatedAt)}
          </span>
        )}
      </div>

      <div className="grid items-stretch gap-4 md:grid-cols-2 xl:grid-cols-[5fr_5fr_4fr_4fr]">
        <article className={cardClass}>
          <CardHeader label={t('analytics.cardIn')} icon={ArrowDownRight} />
          <p className={figure}>{shown(totals.totalIn)}</p>
          <Trend value={growthIn} />
          {breakdown(totals.maleIn, totals.femaleIn, totals.childrenIn)}
        </article>

        <article className={cardClass}>
          <CardHeader label={t('analytics.cardOut')} icon={ArrowUpRight} />
          <p className={figure}>{shown(totals.totalOut)}</p>
          <Trend value={growthOut} />
          {breakdown(totals.maleOut, totals.femaleOut, totals.childrenOut)}
        </article>

        <article className={cardClass}>
          <CardHeader label={t('analytics.cardGroup')} icon={Users} />
          <p className={figure}>{shown(totals.groupIn)}</p>
          <p className="mt-2 text-sm text-muted">{t('analytics.groupIn')}</p>
          <p className="mt-auto border-t border-line pt-4 text-sm leading-relaxed text-muted">
            {t('analytics.groupCountNote')}
          </p>
        </article>

        <article className={`${cardClass} ${liveCard}`}>
          <CardHeader label={t('analytics.cardNow')} icon={Users} live={isLive} />
          {occupancyError && (
            <div role="alert" className="mt-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertCircle size={14} strokeWidth={1.5} aria-hidden="true" /> {occupancyError}
            </div>
          )}
          <p className={figure}>{occupancyValue}</p>
          <p className="mt-2 text-sm text-muted">{t('analytics.currentOccupancy')}</p>
          <p className="mt-auto border-t border-line pt-4 text-sm text-muted">
            {t('analytics.sensorReportedOccupancy')}
          </p>
        </article>
      </div>
    </section>
  )
}
