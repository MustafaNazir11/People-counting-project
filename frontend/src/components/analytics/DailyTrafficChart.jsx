import { useState } from 'react'
import { BarChart2, TrendingUp } from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { ENTRY_COLOR, EXIT_COLOR, X_AXIS_H, axisTick, kFormat, tooltipStyle, xAxisLabel, yAxisLabel } from './analyticsHelpers'
import { ViewToggle } from './DemographicsCharts'
import SectionHeading from './SectionHeading'

export default function DailyTrafficChart({ data, loading, startDate, endDate }) {
  const { t } = useTranslation()
  // A trend over days reads best as a line; bars stay one click away
  const [chartType, setChartType] = useState('line')

  function dateLabel(value) {
    const [y, m, d] = value.split('-').map(Number)
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  }

  const seriesName = (name) => name === 'entries' ? t('analytics.entries') : t('analytics.exits')
  const sharedXAxis = <XAxis dataKey="label" tickLine={false} axisLine={false} tick={axisTick} interval="preserveStartEnd" minTickGap={16} height={X_AXIS_H} label={xAxisLabel(t('axis.date'))} />
  const sharedYAxis = <YAxis tickLine={false} axisLine={false} tick={axisTick} tickFormatter={kFormat} width={60} allowDecimals={false} label={yAxisLabel(t('axis.lineCrossings'))} />
  const sharedTooltip = <Tooltip contentStyle={tooltipStyle} cursor={chartType === 'bar' ? { fill: '#FAF8F3' } : { stroke: '#E7E2D8' }} labelStyle={{ color: '#4E5A6B', fontWeight: 500, marginBottom: 4 }} formatter={(value, name) => [arNum(value), seriesName(name)]} />
  const sharedLegend = <Legend align="right" verticalAlign="top" iconType="circle" iconSize={8} height={32} formatter={seriesName} wrapperStyle={{ fontSize: 12, color: '#788394' }} />
  const margin = { top: 20, right: 8, left: 0, bottom: 0 }

  return (
    <section className="card">
      <SectionHeading
        title={t('analytics.dailyTraffic')}
        description={t('analytics.dailyTrafficDesc', { start: dateLabel(startDate), end: dateLabel(endDate) })}
        action={
          <ViewToggle
            value={chartType}
            onChange={setChartType}
            options={[
              { key: 'line', icon: TrendingUp, label: t('analytics.line') },
              { key: 'bar',  icon: BarChart2,  label: t('analytics.bar') },
            ]}
          />
        }
      />
      {!loading && data.length > 0 ? (
        <div className="h-[360px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            {chartType === 'bar' ? (
              <BarChart data={data} margin={margin} barGap={2}>
                <CartesianGrid stroke="#F1ECE2" vertical={false} />
                {sharedXAxis}{sharedYAxis}{sharedTooltip}{sharedLegend}
                <Bar dataKey="entries" name="entries" fill={ENTRY_COLOR} radius={[4, 4, 0, 0]} maxBarSize={24}><LabelList position="top" formatter={(v) => (v ? arNum(v) : '')} fill="#253247" fontSize={10} fontWeight={600} /></Bar>
                <Bar dataKey="exits"   name="exits"   fill={EXIT_COLOR}  radius={[4, 4, 0, 0]} maxBarSize={24}><LabelList position="top" formatter={(v) => (v ? arNum(v) : '')} fill="#253247" fontSize={10} fontWeight={600} /></Bar>
              </BarChart>
            ) : (
              <LineChart data={data} margin={margin}>
                <CartesianGrid stroke="#F1ECE2" vertical={false} />
                {sharedXAxis}{sharedYAxis}{sharedTooltip}{sharedLegend}
                <Line type="monotone" dataKey="exits"   name="exits"   stroke={EXIT_COLOR}  strokeWidth={1.5} strokeDasharray="4 4" dot={{ r: 5, strokeWidth: 0, fill: EXIT_COLOR }} activeDot={{ r: 7, strokeWidth: 0 }} />
                <Line type="monotone" dataKey="entries" name="entries" stroke={ENTRY_COLOR} strokeWidth={2}   dot={{ r: 5, strokeWidth: 0, fill: ENTRY_COLOR }} activeDot={{ r: 7, strokeWidth: 0 }} />
              </LineChart>
            )}
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="flex h-[360px] items-center justify-center rounded-lg border border-dashed border-line text-sm text-muted">
          {loading ? t('analytics.loadingReadings') : t('analytics.noDatesAvailable')}
        </div>
      )}
    </section>
  )
}
