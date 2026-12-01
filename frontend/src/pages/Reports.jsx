import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDownToLine,
  BarChart2,
  ChevronDown,
  FileText,
  Loader2,
  Mail,
  Sparkles,
  TableProperties,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { apiFetch, apiPost } from '../api'
import { arNum } from '../utils/arNum'
import i18next from '../i18n'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'

// ─── Festival / event configuration ────────────────────────────────────────
// Edit dates here each year. startDate / endDate are ISO YYYY-MM-DD strings.
export const FESTIVAL_EVENTS = [
  { id: 'eid_fitr',       name: 'Eid al-Fitr',     startDate: '2026-03-20', endDate: '2026-03-22' },
  { id: 'eid_adha',       name: 'Eid al-Adha',     startDate: '2026-05-27', endDate: '2026-05-29' },
  { id: 'diwali',         name: 'Diwali',           startDate: '2026-11-08', endDate: '2026-11-12' },
  { id: 'holi',           name: 'Holi',             startDate: '2026-03-03', endDate: '2026-03-03' },
  { id: 'christmas',      name: 'Christmas',        startDate: '2026-12-24', endDate: '2026-12-26' },
  { id: 'independence',   name: 'Independence Day', startDate: '2026-08-15', endDate: '2026-08-15' },
  { id: 'republic',       name: 'Republic Day',     startDate: '2026-01-26', endDate: '2026-01-26' },
  { id: 'custom',         name: 'Custom Event',     startDate: '',           endDate: '' },
]

// ─── Metric definitions ─────────────────────────────────────────────────────
// Ids and wording mirror the backend catalog (report_analytics.METRICS); labels live in reports.metrics.<id>.
export const METRIC_GROUPS = [
  { groupKey: 'metricGroupFootfall',  metrics: ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall', 'weekly_footfall'] },
  { groupKey: 'metricDemographics',   metrics: ['male', 'female_unclassified', 'group_arrivals'] }, // age_distribution hidden until validated
  { groupKey: 'metricGroupSecondary', metrics: ['exits', 'avg_entries_per_active_hour', 'in_vs_out', 'period_comparison'] },
]
const ALL_METRIC_IDS = METRIC_GROUPS.flatMap((g) => g.metrics)
const DEFAULT_METRICS = ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall', 'male', 'female_unclassified']

// ─── Static fallback rows (kept intact) ────────────────────────────────────
const STATIC_ROWS = [
  { timestamp: '2026-11-03T08:45:00Z', store: 'City Center', sensor: 'North Entry', entries: 188, exits: 104, male: 102, female: 86,  status: 'Healthy' },
  { timestamp: '2026-11-03T08:30:00Z', store: 'City Center', sensor: 'North Entry', entries: 176, exits: 109, male: 99,  female: 77,  status: 'Peak' },
  { timestamp: '2026-11-03T08:15:00Z', store: 'City Center', sensor: 'South Exit',  entries: 131, exits: 158, male: 76,  female: 55,  status: 'Stable' },
  { timestamp: '2026-11-03T08:00:00Z', store: 'City Center', sensor: 'North Entry', entries: 162, exits: 122, male: 88,  female: 74,  status: 'Healthy' },
  { timestamp: '2026-11-02T18:45:00Z', store: 'City Center', sensor: 'West Gate',   entries: 94,  exits: 87,  male: 52,  female: 42,  status: 'Low traffic' },
]

// ─── Helpers ────────────────────────────────────────────────────────────────
function today() {
  return new Date().toISOString().slice(0, 10)
}

function isoWeekBounds(dateStr) {
  const d = new Date(`${dateStr}T00:00:00`)
  const day = d.getDay() // 0=Sun
  const mon = new Date(d)
  mon.setDate(d.getDate() - ((day + 6) % 7))
  const sun = new Date(mon)
  sun.setDate(mon.getDate() + 6)
  return [mon.toISOString().slice(0, 10), sun.toISOString().slice(0, 10)]
}

function monthBounds(year, month) {
  const start = `${year}-${String(month).padStart(2, '0')}-01`
  const last = new Date(year, month, 0).getDate()
  const end = `${year}-${String(month).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  return [start, end]
}

function yearBounds(year) {
  return [`${year}-01-01`, `${year}-12-31`]
}

function formatDateTime(value) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(value))
}

function formatDateShort(isoStr) {
  if (!isoStr) return ''
  const [y, m, d] = isoStr.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(i18next.language === 'ar' ? 'ar-EG' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' })
}

function getStatusTone(status) {
  const l = status.toLowerCase()
  if (l.includes('peak'))   return 'bg-[#fff3d6] text-[#ab570a] border-[#f8ddb0]'
  if (l.includes('low'))    return 'bg-[#f3f4f6] text-[#4d4d4d] border-[#e5e7eb]'
  if (l.includes('stable')) return 'bg-[#e8f7ee] text-[#166534] border-[#bfe7cf]'
  return 'bg-[#e8f0ff] text-[#1d4ed8] border-[#bfd5ff]'
}

function quarterBounds(year, quarter) {
  return [monthBounds(year, quarter * 3 - 2)[0], monthBounds(year, quarter * 3)[1]]
}

function downloadBlob({ blob, filename }) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename || 'People_Counting_Visitor_Report'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

// Same palette as the PDF template.
const COLORS = { entries: '#0e9f6e', exits: '#ea8a0c', blue: '#2563eb', female: '#db2777', purple: '#7c3aed', teal: '#0d9488' }
const AGE_BUCKETS = ['4–12', '13–18', '19–27', '28–35', '36–45', '46–55', '55+', 'Unknown']

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #ebebeb',
  boxShadow: '0 2px 2px rgba(0,0,0,0.04), 0 8px 16px -4px rgba(0,0,0,0.08)',
  fontSize: 13,
  fontFamily: 'Geist, Inter, Arial, sans-serif',
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function SegmentedControl({ options, value, onChange }) {
  return (
    <div className="inline-flex rounded-lg border border-[#ebebeb] bg-[#fafafa] p-0.5">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
            value === opt.value
              ? 'bg-white text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
              : 'text-[#8f8f8f] hover:text-[#4d4d4d]'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

function FieldRow({ label, children }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-[#8f8f8f]">{label}</span>
      {children}
    </label>
  )
}

const inputCls = 'h-9 rounded-lg border border-[#ebebeb] bg-white px-3 text-sm text-[#171717] outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717]/10 disabled:bg-[#fafafa] disabled:text-[#a1a1a1] disabled:cursor-not-allowed'
const selectCls = inputCls + ' appearance-none pr-8'

function SelectWrapper({ value, onChange, disabled, children }) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={selectCls}
        style={{ minWidth: 0 }}
      >
        {children}
      </select>
      <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8f8f8f]" />
    </div>
  )
}

// Period date inputs ─────────────────────────────────────────────────────────

function PeriodInputs({ periodType, periodState, onChange }) {
  const { t } = useTranslation()
  const { day, weekDate, month, monthYear, quarter, quarterYear, year, customStart, customEnd } = periodState

  if (periodType === 'day') return (
    <FieldRow label={t('reports.date')}>
      <input type="date" value={day} max={today()} onChange={(e) => onChange({ day: e.target.value })} className={inputCls} />
    </FieldRow>
  )

  if (periodType === 'week') return (
    <FieldRow label={t('reports.anyDateInWeek')}>
      <input type="date" value={weekDate} max={today()} onChange={(e) => onChange({ weekDate: e.target.value })} className={inputCls} />
    </FieldRow>
  )

  if (periodType === 'month') return (
    <div className="flex flex-wrap gap-3">
      <FieldRow label={t('reports.month')}>
        <SelectWrapper value={month} onChange={(v) => onChange({ month: Number(v) })}>
          {['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].map((m, i) => (
            <option key={m} value={i + 1}>{m}</option>
          ))}
        </SelectWrapper>
      </FieldRow>
      <FieldRow label={t('reports.year')}>
        <SelectWrapper value={monthYear} onChange={(v) => onChange({ monthYear: Number(v) })}>
          {[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
        </SelectWrapper>
      </FieldRow>
    </div>
  )

  if (periodType === 'quarter') return (
    <div className="flex flex-wrap gap-3">
      <FieldRow label={t('reports.quarter')}>
        <SelectWrapper value={quarter} onChange={(v) => onChange({ quarter: Number(v) })}>
          {[1, 2, 3, 4].map((q) => <option key={q} value={q}>Q{q}</option>)}
        </SelectWrapper>
      </FieldRow>
      <FieldRow label={t('reports.year')}>
        <SelectWrapper value={quarterYear} onChange={(v) => onChange({ quarterYear: Number(v) })}>
          {[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
        </SelectWrapper>
      </FieldRow>
    </div>
  )

  if (periodType === 'year') return (
    <FieldRow label={t('reports.year')}>
      <SelectWrapper value={year} onChange={(v) => onChange({ year: Number(v) })}>
        {[2024, 2025, 2026, 2027].map((y) => <option key={y} value={y}>{y}</option>)}
      </SelectWrapper>
    </FieldRow>
  )

  if (periodType === 'custom') return (
    <div className="flex flex-wrap gap-3">
      <FieldRow label={t('common.from')}>
        <input type="date" value={customStart} max={customEnd || today()} onChange={(e) => onChange({ customStart: e.target.value })} className={inputCls} />
      </FieldRow>
      <FieldRow label={t('common.to')}>
        <input type="date" value={customEnd} min={customStart} max={today()} onChange={(e) => onChange({ customEnd: e.target.value })} className={inputCls} />
      </FieldRow>
    </div>
  )

  return null
}

// Metric selector ─────────────────────────────────────────────────────────────

function MetricSelector({ selected, onToggle }) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {METRIC_GROUPS.map((group) => (
        <div key={group.groupKey} className="rounded-xl border border-[#f2f2f2] bg-[#fafafa] p-4">
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[#a1a1a1]">{t(`reports.${group.groupKey}`)}</p>
          <div className="flex flex-wrap gap-2">
            {group.metrics.map((id) => {
              const active = selected.has(id)
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onToggle(id)}
                  aria-pressed={active}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'border-[#171717] bg-[#171717] text-white'
                      : 'border-[#ebebeb] bg-white text-[#4d4d4d] hover:border-[#d8d8d8]'
                  }`}
                >
                  {t(`reports.metrics.${id}`)}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

// Event selector ──────────────────────────────────────────────────────────────

function EventSelector({ eventId, eventDates, customName, onEventChange, onDatesChange, onCustomNameChange }) {
  const { t } = useTranslation()
  const event = FESTIVAL_EVENTS.find((e) => e.id === eventId)

  return (
    <div className="space-y-4">
      <FieldRow label={t('reports.event')}>
        <SelectWrapper value={eventId} onChange={onEventChange}>
          {FESTIVAL_EVENTS.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </SelectWrapper>
      </FieldRow>

      {eventId === 'custom' && (
        <FieldRow label={t('reports.eventName')}>
          <input
            type="text"
            value={customName}
            onChange={(e) => onCustomNameChange(e.target.value)}
            placeholder={t('reports.eventNamePlaceholder')}
            maxLength={80}
            className={inputCls}
          />
        </FieldRow>
      )}

      <div className="flex flex-wrap gap-3">
        <FieldRow label={t('reports.startDate')}>
          <input
            type="date"
            value={eventDates.start}
            onChange={(e) => onDatesChange({ start: e.target.value })}
            className={inputCls}
          />
        </FieldRow>
        <FieldRow label={t('reports.endDate')}>
          <input
            type="date"
            value={eventDates.end}
            min={eventDates.start}
            onChange={(e) => onDatesChange({ end: e.target.value })}
            className={inputCls}
          />
        </FieldRow>
      </div>

      {event && event.id !== 'custom' && (
        <p className="text-xs text-[#8f8f8f]">
          {t('reports.presetDatesNote')}
        </p>
      )}
    </div>
  )
}

// Report preview ──────────────────────────────────────────────────────────────

const num = (v) => (v == null ? '–' : arNum(v))
const pct = (v) => (v == null ? '–' : `${arNum(v)}%`)
const growth = (v) => (v == null ? '–' : `${v > 0 ? '+' : ''}${arNum(v)}%`)
const comparable = (r, m) => m.previous?.readings > 0 && !r.period_status

function Panel({ title, wide, children }) {
  return (
    <div className={`rounded-2xl border border-[#ebebeb] bg-white p-4 ${wide ? 'lg:col-span-2' : ''}`}>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8f8f8f]">{title}</p>
      {children}
    </div>
  )
}

function HBar({ label, value, max, color, suffix }) {
  return (
    <div className="mb-2 flex items-center gap-3 text-sm">
      <span className="w-36 shrink-0 text-[#4d4d4d]"><bdi>{label}</bdi></span>
      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#f2f2f2]">
        <div className="h-full rounded-full" style={{ width: `${max ? (100 * value) / max : 0}%`, background: color }} />
      </div>
      <span className="w-28 shrink-0 text-end tabular-nums text-[#171717]"><bdi>{num(value)}</bdi>{suffix && <bdi>{suffix}</bdi>}</span>
    </div>
  )
}

function FootfallBars({ data, xKey, xFormat, tipFormat }) {
  return (
    <div className="h-[200px] w-full" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#f2f2f2" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={xFormat} minTickGap={6} tickLine={false} axisLine={false} tick={{ fill: '#8f8f8f', fontSize: 11 }} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: '#8f8f8f', fontSize: 11 }} width={36} allowDecimals={false} tickFormatter={arNum} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v) => [arNum(v)]} labelFormatter={tipFormat} />
          <Bar dataKey="entries" fill={COLORS.blue} radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}

function KpiCards({ m, r }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const cards = []
  if ('entries' in m) cards.push([L('entries'), num(m.entries), `${num(m.readings)} ${t('reports.sensorReadings')}`, COLORS.entries])
  if ('peak_hour' in m) cards.push([L('peak_hour'), m.peak_hour?.label ?? '–', m.peak_hour ? `${num(m.peak_hour.entries)} ${L('entries')} · ${t('reports.timezone')}` : t('reports.noData'), COLORS.blue])
  if ('busiest_day' in m) cards.push([L('busiest_day'), m.busiest_day ? formatDateShort(m.busiest_day.date) : '–', m.busiest_day ? `${num(m.busiest_day.entries)} ${L('entries')}` : t('reports.noData'), COLORS.blue])
  if ('avg_entries_per_active_hour' in m) cards.push([L('avg_entries_per_active_hour'), num(m.avg_entries_per_active_hour), `${num(m.active_hours)} ${t('reports.activeHours')}`, COLORS.teal])
  if ('exits' in m) cards.push([L('exits'), num(m.exits), '', COLORS.exits])
  if ('group_arrivals' in m) cards.push([L('group_arrivals'), num(m.group_arrivals), '', COLORS.purple])
  if ('previous' in m) {
    const ok = comparable(r, m)
    cards.push([L('period_comparison'), ok ? growth(m.previous.entries_growth_pct) : t('reports.na'), `${t('reports.previous')}: ${ok ? num(m.previous.entries) : t('reports.na')}`, COLORS.purple])
  }
  if (!cards.length) return null
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map(([label, value, sub, color]) => (
        <div key={label} className="rounded-2xl border border-[#ebebeb] bg-white p-4" style={{ borderTop: `3px solid ${color}` }}>
          <p className="text-xs font-medium text-[#8f8f8f]">{label}</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-[#171717]"><bdi>{value}</bdi></p>
          {sub && <p className="mt-1 text-[11px] text-[#a1a1a1]">{sub}</p>}
        </div>
      ))}
    </div>
  )
}

function MetricPanels({ m, r }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const active = (m.hourly ?? []).filter((h) => h.entries)
  const hours = active.length ? m.hourly.slice(active[0].hour, active[active.length - 1].hour + 1) : []
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {'hourly' in m && (
        <Panel title={`${L('hourly_footfall')} · ${t('reports.timezone')}`}>
          {hours.length ? <FootfallBars data={hours} xKey="hour" xFormat={(h) => String(h).padStart(2, '0')}
              tipFormat={(h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`} />
            : <p className="py-8 text-center text-sm text-[#a1a1a1]">{t('reports.noData')}</p>}
        </Panel>
      )}
      {('male' in m || 'female_unclassified' in m) && (
        <Panel title={[('male' in m) && L('male'), ('female_unclassified' in m) && L('female_unclassified')].filter(Boolean).join(' / ')}>
          {'male' in m && <HBar label={L('male')} value={m.male} max={m.male + (m.female_unclassified ?? 0)} color={COLORS.blue} suffix={` · ${pct(m.male_pct)}`} />}
          {'female_unclassified' in m && <HBar label={`${L('female_unclassified')}*`} value={m.female_unclassified} max={(m.male ?? 0) + m.female_unclassified} color={COLORS.female} suffix={` · ${pct(m.female_unclassified_pct)}`} />}
          {'female_unclassified' in m && <p className="mt-2 text-[11px] text-[#8f8f8f]">* {t('reports.femaleNote')}</p>}
        </Panel>
      )}
      {'daily' in m && (
        <Panel title={`${L('daily_footfall')} · ${t('reports.timezone')}`} wide>
          <FootfallBars data={r.period_status ? m.daily.filter((d) => d.date <= r.today_local) : m.daily} xKey="date" xFormat={(d) => String(d).slice(m.daily.length <= 31 ? 8 : 5)} tipFormat={formatDateShort} />
        </Panel>
      )}
      {'exits' in m && 'entries' in m && (
        <Panel title={L('in_vs_out')}>
          <HBar label={L('entries')} value={m.entries} max={Math.max(m.entries, m.exits)} color={COLORS.entries} />
          <HBar label={L('exits')} value={m.exits} max={Math.max(m.entries, m.exits)} color={COLORS.exits} />
        </Panel>
      )}
      {'previous' in m && (
        <Panel title={L('period_comparison')}>
          <HBar label={t('reports.current')} value={m.entries} max={Math.max(m.entries, m.previous.entries)} color={COLORS.purple} />
          {comparable(r, m) && <HBar label={t('reports.previous')} value={m.previous.entries} max={Math.max(m.entries, m.previous.entries)} color="#c4b5fd" />}
          <p className="text-xs text-[#8f8f8f]">{t('reports.change')}: <span className="font-semibold text-[#171717]">{comparable(r, m) ? growth(m.previous.entries_growth_pct) : t('reports.na')}</span></p>
        </Panel>
      )}
      {'age_dist' in m && (
        <Panel title={L('age_distribution')}>
          {AGE_BUCKETS.map((b, i) => <HBar key={b} label={b} value={m.age_dist[i]} max={Math.max(...m.age_dist)} color={COLORS.teal} />)}
        </Panel>
      )}
      {'weekly' in m && (
        <Panel title={L('weekly_footfall')}>
          <table className="min-w-full text-sm">
            <thead><tr className="text-[11px] uppercase tracking-[0.1em] text-[#8f8f8f]">
              <th className="py-1.5 text-start font-semibold">{t('reports.weekStarting')}</th>
              <th className="py-1.5 text-end font-semibold">{L('entries')}</th>
              <th className="py-1.5 text-end font-semibold">{t('reports.days')}</th>
            </tr></thead>
            <tbody className="divide-y divide-[#f2f2f2]">
              {m.weekly.map((w) => (
                <tr key={w.week_start}>
                  <td className="py-1.5">{formatDateShort(w.week_start)}</td>
                  <td className="py-1.5 text-end tabular-nums">{num(w.entries)}</td>
                  <td className="py-1.5 text-end tabular-nums">{num(w.days_in_period)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
    </div>
  )
}

function ReportPreview({ result, onClearReport }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const { lines, combined } = result
  const stores = [...new Set(lines.map((l) => l.store_name))].join(', ')
  return (
    <div className="space-y-5 rounded-[20px] border border-[#0070f3]/20 bg-white p-5 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-[#0070f3]" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#0070f3]">{t('reports.previewTitle')}</p>
          </div>
          <h2 className="mt-1.5 text-xl font-semibold tracking-[-0.03em] text-[#171717]">{result.report_name}</h2>
          <p className="mt-1 text-sm text-[#8f8f8f]">
            {formatDateShort(result.start_date)} – {formatDateShort(result.end_date)} · {t('reports.timezone')}
            {stores && ` · ${stores}`}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8f8f8f]">
            {result.period_status && (
              <span className="rounded border border-[#0070f3] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#0070f3]">
                {t(result.period_status === 'month_to_date' ? 'reports.monthToDate' : 'reports.periodToDate')}
              </span>
            )}
            {t('reports.dataThrough')}: <bdi>{result.data_through ? result.data_through.replace('T', ' ').slice(0, 16) : t('reports.na')}</bdi>
          </p>
        </div>
        <button type="button" onClick={onClearReport}
          className="rounded-full border border-[#ebebeb] px-3 py-1.5 text-xs text-[#8f8f8f] hover:border-[#d8d8d8] hover:text-[#4d4d4d]">
          {t('reports.clear')}
        </button>
      </div>

      <div className="rounded-2xl border border-[#ebebeb] bg-[#fafafa] p-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8f8f8f]">{t('reports.insights')}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm text-[#171717]">
          {result.insights.map((s) => <li key={s}>{s}</li>)}
        </ul>
      </div>

      {combined && (
        <section className="space-y-3">
          <div className="rounded-xl border border-[#ddd6fe] bg-[#f5f3ff] px-4 py-3 text-sm text-[#4c1d95]">
            <span className="font-semibold">{t('reports.combinedLabel')}.</span> {t('reports.combinedNote')}
          </div>
          <div className="overflow-x-auto rounded-2xl border border-[#ebebeb]">
            <table className="min-w-full text-sm">
              <thead className="bg-[#fafafa] text-[11px] uppercase tracking-[0.1em] text-[#8f8f8f]">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('reports.lineSection')}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('common.sensor')}</th>
                  {'entries' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('entries')}</th>}
                  {'exits' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('exits')}</th>}
                  {'peak_hour' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('peak_hour')}</th>}
                  <th className="px-4 py-2.5 text-end font-semibold">{t('reports.sensorReadings')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2f2f2]">
                {[...lines, { line_uuid: 'combined', line_name: t('reports.combinedLabel'), sensor_name: '–', metrics: combined.metrics }].map((l) => (
                  <tr key={`${l.sensor_id}:${l.line_uuid}`} className={l.line_uuid === 'combined' ? 'bg-[#f5f3ff] font-semibold' : ''}>
                    <td className="px-4 py-2.5">{l.line_name}</td>
                    <td className="px-4 py-2.5 text-[#8f8f8f]">{l.sensor_name}</td>
                    {'entries' in combined.metrics && <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.entries)}</td>}
                    {'exits' in combined.metrics && <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.exits)}</td>}
                    {'peak_hour' in combined.metrics && <td className="px-4 py-2.5 text-end"><bdi>{l.metrics.peak_hour?.label ?? '–'}</bdi></td>}
                    <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.readings)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details open className="rounded-2xl border border-[#ddd6fe] p-4">
            <summary className="cursor-pointer text-sm font-semibold text-[#4c1d95]">{t('reports.combinedLabel')}</summary>
            <div className="mt-4 space-y-3"><KpiCards m={combined.metrics} r={result} /><MetricPanels m={combined.metrics} r={result} /></div>
          </details>
        </section>
      )}

      {lines.map((l, i) => (
        <details key={`${l.sensor_id}:${l.line_uuid}`} open className="rounded-2xl border border-[#ebebeb] p-4" style={{ borderInlineStart: `4px solid ${COLORS.blue}` }}>
          <summary className="cursor-pointer">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8f8f8f]">{t('reports.lineSection')} <bdi>{i + 1}/{lines.length}</bdi></span>
            <span className="ms-2 text-base font-semibold text-[#171717]">{l.line_name}</span>
            <span className="ms-2 text-xs text-[#a1a1a1]">{l.sensor_name} · {l.store_name}</span>
          </summary>
          <div className="mt-4 space-y-3"><KpiCards m={l.metrics} r={result} /><MetricPanels m={l.metrics} r={result} /></div>
        </details>
      ))}
    </div>
  )
}

// ─── Main component ──────────────────────────────────────────────────────────

export default function Reports({ token, onOpenAnalytics }) {
  const { t, i18n } = useTranslation()

  // ── Store / sensor / line ──────────────────────────────────────────────────
  const { stores, loading: storesLoading } = useStores(token)
  const { sensors, loading: sensorsLoading } = useSensors(token)
  const [selectedStoreId, setSelectedStoreId] = useState('all')
  const [selectedSensorId, setSelectedSensorId] = useState('all')
  // Lines are loaded per store/sensor scope; loading = the loaded scope is not the current one.
  const linesScope = `${selectedStoreId}|${selectedSensorId}`
  const [linesState, setLinesState] = useState({ scope: null, lines: [], error: '' })
  const lines = linesState.lines
  const linesLoading = Boolean(token) && linesState.scope !== linesScope
  const [selectedLines, setSelectedLines] = useState(new Set()) // line_uuids; empty = all in scope
  const [reportName, setReportName] = useState('')

  // Filter sensors by selected store
  const filteredSensors = useMemo(() => {
    if (selectedStoreId === 'all') return sensors
    return sensors.filter((s) => String(s.store_id) === String(selectedStoreId))
  }, [sensors, selectedStoreId])

  // Reset sensor when store changes
  useEffect(() => {
    setSelectedSensorId('all')
  }, [selectedStoreId])

  // Counting lines the user can access within the store / sensor scope
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    const qp = new URLSearchParams()
    if (selectedStoreId !== 'all') qp.append('store_id', selectedStoreId)
    if (selectedSensorId !== 'all') qp.append('sensor_id', selectedSensorId)
    const scope = `${selectedStoreId}|${selectedSensorId}`
    apiFetch(`/reports/lines?${qp}`, token, { signal: controller.signal })
      .then((data) => {
        setLinesState({ scope, lines: data.lines, error: '' })
        setSelectedLines(new Set())
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setLinesState({ scope, lines: [], error: err.message })
      })
    return () => controller.abort()
  }, [token, selectedStoreId, selectedSensorId])

  function toggleLine(uuid) {
    setSelectedLines((prev) => {
      const next = new Set(prev)
      if (next.has(uuid)) next.delete(uuid)
      else next.add(uuid)
      return next
    })
  }

  // ── Report mode ────────────────────────────────────────────────────────────
  // 'standard' or 'event'
  const [reportMode, setReportMode] = useState('standard')

  // ── Period state ───────────────────────────────────────────────────────────
  const [periodType, setPeriodType] = useState('month')
  const now = new Date()
  const [periodState, setPeriodStateRaw] = useState({
    day:         today(),
    weekDate:    today(),
    month:       now.getMonth() + 1,
    monthYear:   now.getFullYear(),
    quarter:     Math.floor(now.getMonth() / 3) + 1,
    quarterYear: now.getFullYear(),
    year:        now.getFullYear(),
    customStart: today(),
    customEnd:   today(),
  })

  function mergePeriod(patch) {
    setPeriodStateRaw((prev) => ({ ...prev, ...patch }))
  }

  // ── Metric ─────────────────────────────────────────────────────────────────
  const [selectedMetrics, setSelectedMetrics] = useState(new Set(DEFAULT_METRICS))

  function toggleMetric(id) {
    setSelectedMetrics((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // ── Event state ────────────────────────────────────────────────────────────
  const [eventId, setEventId] = useState('diwali')
  const [eventDates, setEventDatesRaw] = useState({
    start: FESTIVAL_EVENTS.find((e) => e.id === 'diwali')?.startDate ?? '',
    end:   FESTIVAL_EVENTS.find((e) => e.id === 'diwali')?.endDate   ?? '',
  })
  const [customEventName, setCustomEventName] = useState('')

  function handleEventIdChange(id) {
    setEventId(id)
    const ev = FESTIVAL_EVENTS.find((e) => e.id === id)
    if (ev) setEventDatesRaw({ start: ev.startDate, end: ev.endDate })
  }

  function mergeEventDates(patch) {
    setEventDatesRaw((prev) => ({ ...prev, ...patch }))
  }

  // ── Report generation ──────────────────────────────────────────────────────
  const [reportLoading, setReportLoading] = useState(false)
  const [reportError, setReportError]     = useState('')
  const [reportResult, setReportResult]   = useState(null)
  const [exporting, setExporting]         = useState(null) // 'pdf' | 'csv' | null
  const abortRef = useRef(null)

  // Compute the date range for the current filter state
  function resolveDateRange() {
    if (reportMode === 'event') {
      return [eventDates.start, eventDates.end]
    }
    switch (periodType) {
      case 'day':    return [periodState.day, periodState.day]
      case 'week':   return isoWeekBounds(periodState.weekDate)
      case 'month':  return monthBounds(periodState.monthYear, periodState.month)
      case 'quarter': return quarterBounds(periodState.quarterYear, periodState.quarter)
      case 'year':   return yearBounds(periodState.year)
      case 'custom': return [periodState.customStart, periodState.customEnd]
      default:       return [today(), today()]
    }
  }

  // Request body shared by preview and exports (validated again on the server)
  function buildRequest() {
    const [startDate, endDate] = resolveDateRange()
    if (!startDate || !endDate) {
      setReportError(t('reports.dateError'))
      return null
    }
    if (startDate > endDate) {
      setReportError(t('reports.startDateError'))
      return null
    }
    if (selectedMetrics.size === 0) {
      setReportError(t('reports.selectMetricError'))
      return null
    }
    let name = reportName.trim()
    if (!name && reportMode === 'event') {
      name = eventId === 'custom'
        ? (customEventName.trim() || 'Custom Event')
        : FESTIVAL_EVENTS.find((e) => e.id === eventId)?.name ?? ''
    }
    return {
      report_name: name || null,
      start_date: startDate,
      end_date: endDate,
      store_ids: selectedStoreId === 'all' ? [] : [Number(selectedStoreId)],
      sensor_ids: selectedSensorId === 'all' ? [] : [Number(selectedSensorId)],
      line_uuids: [...selectedLines],
      metrics: ALL_METRIC_IDS.filter((id) => selectedMetrics.has(id)),
      language: i18n.language === 'ar' ? 'ar' : 'en',
    }
  }

  async function handleGenerateReport() {
    setReportError('')
    const body = buildRequest()
    if (!body) return

    // Abort any previous in-flight request
    if (abortRef.current) abortRef.current.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setReportLoading(true)
    setReportResult(null)
    try {
      setReportResult(await apiPost('/reports/preview', token, body, { signal: controller.signal }))
    } catch (err) {
      if (err.name !== 'AbortError') setReportError(err.message || 'Failed to generate the report preview.')
    } finally {
      setReportLoading(false)
    }
  }

  async function handleExport(kind) {
    setReportError('')
    const body = buildRequest()
    if (!body) return
    setExporting(kind)
    try {
      downloadBlob(await apiPost(`/reports/export/${kind}`, token, body, { download: true }))
    } catch (err) {
      setReportError(err.message || 'Export failed.')
    } finally {
      setExporting(null)
    }
  }

  // ── Summary (uses live report data when available, static fallback otherwise) ─
  const summary = useMemo(() => {
    if (reportResult?.lines?.length) {
      const m = (reportResult.combined ?? reportResult.lines[0]).metrics
      return {
        totalEntries: m.entries,
        totalExits: m.exits,
        activeSensors: new Set(reportResult.lines.filter((l) => l.metrics.readings > 0).map((l) => l.sensor_id)).size,
        combined: Boolean(reportResult.combined),
      }
    }
    const totalEntries = STATIC_ROWS.reduce((s, r) => s + r.entries, 0)
    const totalExits   = STATIC_ROWS.reduce((s, r) => s + r.exits, 0)
    return {
      totalEntries,
      totalExits,
      activeSensors: new Set(STATIC_ROWS.map((r) => r.sensor)).size,
    }
  }, [reportResult])

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <section className="space-y-6" style={{ fontFamily: 'Geist, Inter, Arial, sans-serif' }}>

      {/* ── Existing header (unchanged) ── */}
      <header className="rounded-[20px] border border-[#ebebeb] bg-white p-6 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-7">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#8f8f8f]">{t('reports.title')}</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-[-0.06em] text-[#171717]">{t('reports.pageTitle')}</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-[#4d4d4d]">
              {t('reports.pageSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenAnalytics}
            className="inline-flex items-center justify-center rounded-full border border-[#171717] bg-[#171717] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#2b2b2b]"
          >
            {t('reports.openAnalytics')}
          </button>
        </div>
      </header>

      {/* ── Existing summary cards (unchanged) ── */}
      <div className="grid gap-4 md:grid-cols-3">
        {[
          { label: t('reports.totalEntries') + (summary.combined ? ` · ${t('reports.combinedLabel')}` : ''), value: num(summary.totalEntries) },
          { label: t('reports.totalExits') + (summary.combined ? ` · ${t('reports.combinedLabel')}` : ''),   value: num(summary.totalExits) },
          { label: t('reports.activeSensors'), value: arNum(summary.activeSensors) },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border border-[#ebebeb] bg-[#fafafa] p-5">
            <p className="text-sm text-[#8f8f8f]">{item.label}</p>
            <p className="mt-3 text-3xl font-semibold tracking-[-0.06em] text-[#171717] tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      {/* ── NEW: Report Filters ── */}
      <div className="rounded-[20px] border border-[#ebebeb] bg-white p-5 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
        {/* Card header */}
        <div className="mb-5 flex items-center gap-2">
          <BarChart2 size={18} className="text-[#8f8f8f]" />
          <div>
            <p className="text-sm font-semibold text-[#171717]">{t('reports.reportFilters')}</p>
            <p className="text-xs text-[#8f8f8f]">{t('reports.reportFiltersDesc')}</p>
          </div>
        </div>

        <div className="space-y-6">
          {/* ── Top row: Scope left | Period right ── */}
          <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">

            {/* Left — Store / Sensor / Line */}
            <div className="flex flex-col gap-4 lg:border-r lg:border-[#f2f2f2] lg:pr-8">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#a1a1a1]">{t('reports.scope')}</p>
              <FieldRow label={t('common.store')}>
                <SelectWrapper
                  value={selectedStoreId}
                  onChange={setSelectedStoreId}
                  disabled={storesLoading}
                >
                  <option value="all">{t('common.allStores')}</option>
                  {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                </SelectWrapper>
              </FieldRow>

              <FieldRow label={t('common.sensor')}>
                <SelectWrapper
                  value={selectedSensorId}
                  onChange={setSelectedSensorId}
                  disabled={sensorsLoading || filteredSensors.length === 0}
                >
                  <option value="all">{t('common.allSensors')}</option>
                  {filteredSensors.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                </SelectWrapper>
              </FieldRow>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-[#8f8f8f]">{t('reports.countingLines')}</span>
                  <div className="flex gap-3 text-xs">
                    <button type="button" onClick={() => setSelectedLines(new Set(lines.map((l) => l.line_uuid)))}
                      disabled={!lines.length} className="font-medium text-[#0070f3] hover:underline disabled:opacity-40">{t('reports.selectAll')}</button>
                    <button type="button" onClick={() => setSelectedLines(new Set())}
                      disabled={!selectedLines.size} className="font-medium text-[#8f8f8f] hover:underline disabled:opacity-40">{t('reports.clearAll')}</button>
                  </div>
                </div>
                <div className="max-h-44 space-y-0.5 overflow-y-auto rounded-lg border border-[#ebebeb] p-1.5">
                  {linesLoading ? (
                    <div className="flex justify-center py-3"><Loader2 size={16} className="animate-spin text-[#8f8f8f]" /></div>
                  ) : linesState.error ? (
                    <p role="alert" className="px-2 py-2 text-xs text-red-700">{linesState.error}</p>
                  ) : lines.length === 0 ? (
                    <p className="px-2 py-2 text-xs text-[#a1a1a1]">{t('reports.noLinesFound')}</p>
                  ) : lines.map((l) => (
                    <label key={`${l.sensor_id}:${l.line_uuid}`} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-[#fafafa]">
                      <input type="checkbox" checked={selectedLines.has(l.line_uuid)} onChange={() => toggleLine(l.line_uuid)}
                        className="h-4 w-4 accent-[#171717]" />
                      <span className="text-[#171717]">{l.line_name}</span>
                      <span className="ms-auto truncate text-xs text-[#a1a1a1]">{l.sensor_name}</span>
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-[11px] text-[#a1a1a1]">{t('reports.linesHint')}</p>
              </div>
            </div>

            {/* Right — Report type + period / event inputs */}
            <div className="flex flex-col gap-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#a1a1a1]">{t('reports.period')}</p>

              <FieldRow label={t('reports.reportName')}>
                <input type="text" value={reportName} onChange={(e) => setReportName(e.target.value)}
                  placeholder={t('reports.reportNamePlaceholder')} maxLength={120} className={inputCls} />
              </FieldRow>

              {/* Report mode toggle */}
              <div>
                <p className="mb-2 text-xs font-medium text-[#8f8f8f]">{t('reports.reportType')}</p>
                <SegmentedControl
                  options={[
                    { value: 'standard', label: t('reports.standardPeriod') },
                    { value: 'event',    label: t('reports.eventFestival') },
                  ]}
                  value={reportMode}
                  onChange={setReportMode}
                />
              </div>

              {/* Standard period inputs */}
              {reportMode === 'standard' && (
                <div className="flex flex-col gap-4">
                  <div>
                    <p className="mb-2 text-xs font-medium text-[#8f8f8f]">{t('reports.timePeriod')}</p>
                    <SegmentedControl
                      options={[
                        { value: 'day',    label: t('reports.day') },
                        { value: 'week',   label: t('reports.week') },
                        { value: 'month',  label: t('reports.month') },
                        { value: 'quarter', label: t('reports.quarter') },
                        { value: 'year',   label: t('reports.year') },
                        { value: 'custom', label: t('reports.custom') },
                      ]}
                      value={periodType}
                      onChange={setPeriodType}
                    />
                  </div>
                  <PeriodInputs
                    periodType={periodType}
                    periodState={periodState}
                    onChange={mergePeriod}
                  />
                </div>
              )}

              {/* Event inputs */}
              {reportMode === 'event' && (
                <EventSelector
                  eventId={eventId}
                  eventDates={eventDates}
                  customName={customEventName}
                  onEventChange={handleEventIdChange}
                  onDatesChange={mergeEventDates}
                  onCustomNameChange={setCustomEventName}
                />
              )}
            </div>
          </div>

          {/* Divider */}
          <div className="border-t border-[#f2f2f2]" />

          {/* ── Metric selector ── */}
          <div>
            <div className="mb-3 flex items-center gap-2">
              <p className="text-xs font-medium text-[#8f8f8f]">{t('reports.reportMetric')}</p>
              {selectedMetrics.size > 0 && (
                <span className="rounded-full bg-[#171717] px-2 py-0.5 text-[10px] font-semibold text-white">
                  {selectedMetrics.size} {t('reports.selected')}
                </span>
              )}
              <div className="ms-auto flex gap-3 text-xs">
                <button type="button" onClick={() => setSelectedMetrics(new Set(ALL_METRIC_IDS))}
                  className="font-medium text-[#0070f3] hover:underline">{t('reports.selectAll')}</button>
                <button type="button" onClick={() => setSelectedMetrics(new Set())}
                  className="font-medium text-[#8f8f8f] hover:underline">{t('reports.clearAll')}</button>
              </div>
            </div>
            <MetricSelector selected={selectedMetrics} onToggle={toggleMetric} />
          </div>

          {/* Divider */}
          <div className="border-t border-[#f2f2f2]" />

          {/* ── Generate button ── */}
          {reportError && (
            <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              <AlertCircle size={15} />
              {reportError}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleGenerateReport}
              disabled={reportLoading || !token}
              className="inline-flex items-center gap-2 rounded-full bg-[#171717] px-5 py-2.5 text-sm font-medium text-white transition hover:bg-[#2b2b2b] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {reportLoading ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
              {reportLoading ? t('reports.generating') : t('reports.generatePreview')}
            </button>

            {[['pdf', FileText, t('reports.downloadPdf')], ['csv', TableProperties, t('reports.exportCsv')]].map(([kind, Icon, text]) => (
              <button
                key={kind}
                type="button"
                onClick={() => handleExport(kind)}
                disabled={!token || exporting !== null}
                className="inline-flex items-center gap-2 rounded-full border border-[#171717] bg-white px-5 py-2.5 text-sm font-medium text-[#171717] transition hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {exporting === kind ? <Loader2 size={15} className="animate-spin" /> : <Icon size={15} />}
                {exporting === kind ? t('reports.downloading') : text}
              </button>
            ))}

            <button
              type="button"
              disabled={!reportResult || reportLoading}
              onClick={() => window.alert('Email delivery will be available soon.')}
              className="inline-flex items-center gap-2 rounded-full border border-[#ebebeb] bg-white px-5 py-2.5 text-sm font-medium text-[#4d4d4d] transition hover:border-[#d8d8d8] hover:bg-[#fafafa] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Mail size={15} />
              {t('reports.mailReport')}
            </button>

            {!token && (
              <p className="text-xs text-[#a1a1a1]">{t('reports.signInPrompt')}</p>
            )}
          </div>
        </div>
      </div>

      {/* ── Report Preview ── */}
      {reportResult && (
        <ReportPreview
          result={reportResult}
          onClearReport={() => setReportResult(null)}
        />
      )}

      {/* ── Existing: Recent readings table (unchanged) ── */}
      <div className="rounded-[20px] border border-[#ebebeb] bg-white p-4 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.03em] text-[#171717]">{t('reports.recentReadings')}</h2>
            <p className="mt-1 text-sm text-[#8f8f8f]">{t('reports.recentReadingsDesc')}</p>
          </div>
          <div className="rounded-full border border-[#ebebeb] bg-[#fafafa] px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[#4d4d4d]">
            {STATIC_ROWS.length} {t('reports.records')}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[#ebebeb] bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-[#ebebeb] text-left">
              <thead className="bg-[#fafafa]">
                <tr>
                  {[
                    t('reports.colTimestamp'),
                    t('reports.colStore'),
                    t('reports.colSensor'),
                    t('reports.colEntries'),
                    t('reports.colExits'),
                    t('reports.colMale'),
                    t('reports.colFemale'),
                    t('reports.colStatus'),
                  ].map((h) => (
                    <th key={h} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#8f8f8f]">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2f2f2] bg-white">
                {STATIC_ROWS.map((row) => (
                  <tr key={`${row.timestamp}-${row.sensor}`} className="transition-colors hover:bg-[#fafafa]">
                    <td className="px-4 py-3 text-sm text-[#171717]">{formatDateTime(row.timestamp)}</td>
                    <td className="px-4 py-3 text-sm text-[#171717]">{row.store}</td>
                    <td className="px-4 py-3 text-sm text-[#171717]">{row.sensor}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-[#171717]">{row.entries}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-[#171717]">{row.exits}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-[#171717]">{row.male}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-[#171717]">{row.female}</td>
                    <td className="px-4 py-3 text-sm">
                      <span className={`inline-flex rounded-full border px-2 py-1 text-[11px] font-medium ${getStatusTone(row.status)}`}>
                        {row.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── Existing: Bottom status strip (unchanged) ── */}
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-[#d9d9d9] bg-[#fafafa] p-4 text-sm text-[#4d4d4d]">
        <div className="flex items-center gap-2">
          <ArrowDownToLine size={16} className="text-[#8f8f8f]" />
          {reportResult
            ? t('reports.reportGenerated', { count: arNum(reportResult.lines.reduce((s, l) => s + l.metrics.readings, 0)) })
            : t('reports.readyToExport')}
        </div>
        <span className="text-[11px] uppercase tracking-[0.12em] text-[#8f8f8f]">
          {reportResult ? t('reports.liveData') : t('reports.dbSnapshot')}
        </span>
      </div>

    </section>
  )
}
