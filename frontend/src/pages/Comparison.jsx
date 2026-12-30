import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, ArrowLeftRight, ChevronDown, GitCompareArrows, Info, Loader2, Pencil, Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
// Age hidden: add AGE_BUCKET_KEYS to the analyticsHelpers import.
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { apiFetch, apiPost, trackActivity } from '../api'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'
import useSavedEvents from '../hooks/useSavedEvents'
import {
  ENTRY_COLOR, EXIT_COLOR, GENDER_PIE_COLORS, MALE_COLOR, PEAK_COLOR, X_AXIS_H, axisTick, formatDateShort, tooltipStyle, xAxisLabel,
} from '../components/analytics/analyticsHelpers'
import { arNum } from '../utils/arNum'
import { addDays, daysInRange, initialPeriodState, kuwaitToday, monthBounds, resolvePeriod } from '../utils/periods'
import { availability, combineGender, dayValue, difference, lineKeyOf, parseLineKey, peakHours, perDay, scopeMetrics } from '../utils/compare'
import { Donut } from '../components/analytics/TrafficDistribution'
import { formatDuration } from '../components/analytics/RegionAnalytics'
import {
  EventSelector, FESTIVAL_EVENTS, FieldRow, PeriodInputs, SegmentedControl, SelectWrapper,
} from './Reports'

// Each side is one /reports/preview request: the report engine does every calculation.
// Store-scoped modes (Store vs Store, Peak Time) can add sides up to ALL_SIDES; every other mode has exactly SIDES. A is the baseline.
const SIDES = ['a', 'b']
// shortcut: eight sides (one colour each); add a letter and a colour if more are needed.
const ALL_SIDES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const SIDE_COLOR = { a: ENTRY_COLOR, b: PEAK_COLOR, c: EXIT_COLOR, d: MALE_COLOR, e: '#6F8F72', f: '#8A6A8F', g: '#4F7C8A', h: '#9A6B4F' }
const sidesOf = (obj) => ALL_SIDES.filter((id) => id in obj)
const sideName = (t, id) => (id === 'a' ? t('comparison.sideA') : id === 'b' ? t('comparison.sideB') : t('comparison.side', { side: id.toUpperCase() }))
const METRICS = ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall',
  'male', 'female_unclassified', /* Age hidden: 'age_distribution', */ 'exits', 'avg_entries_per_active_hour']
const PRESET_TYPES = ['today', 'last7days', 'last30days']
const PERIOD_TYPES = [...PRESET_TYPES, 'day', 'week', 'month', 'quarter', 'year', 'custom']

// scope: who chooses what is counted ('shared' = once for both sides, else each side picks a store/sensor/line).
// period: who chooses the dates ('shared' = once for both sides, else per side and how).
const MODES = [
  { id: 'store', scope: 'store', period: 'shared' },
  { id: 'peak', scope: 'store', period: 'shared' },   // stores only (all their lines); results show hours
  { id: 'period', scope: 'shared', period: 'standard' },
  { id: 'sensor', scope: 'sensor', period: 'shared' },
  { id: 'line', scope: 'line', period: 'shared' },
  { id: 'day', scope: 'shared', period: 'day' },
  { id: 'zone', scope: 'zone', period: 'shared' },   // a zone = a sensor detection region (dwell sessions, not footfall)
  { id: 'region', unavailable: true },   // no grouping of stores into regions in the database
  { id: 'event', scope: 'shared', period: 'event' },
  { id: 'eventNormal', scope: 'shared', period: 'eventNormal' },
]
const modeOf = (id) => MODES.find((m) => m.id === id)
const nth = (list, id) => list[id === 'b' && list.length > 1 ? 1 : 0]
const zoneKeyOf = (z) => `${z.sensor_id}:${z.region_uuid}`

const fmt = (v) => (v == null ? '–' : arNum(v))
const pctFmt = (v) => (v == null ? '–' : `${arNum(v)}%`)

// Defaults: the two most recent complete months (B = last month, A = the month before).
function initialSide(monthsBack = 1) {
  const period = initialPeriodState()
  const index = period.monthYear * 12 + period.month - 1 - monthsBack
  return {
    storeId: 'all', sensorId: 'all', lines: new Set(), lineKey: null, zoneKey: null, hour: 'all',
    periodType: 'month', period: { ...period, monthYear: Math.floor(index / 12), month: (index % 12) + 1 },
    eventId: 'custom', eventDates: { start: '', end: '' }, customName: '',
  }
}

function eventFields(id, saved = []) {
  const s = saved.find((x) => `saved:${x.id}` === id)
  if (s) return { eventId: id, eventDates: { start: s.start_date, end: s.end_date }, customName: s.name }
  const e = FESTIVAL_EVENTS.find((x) => x.id === id)
  return { eventId: id, eventDates: { start: e.startDate, end: e.endDate }, customName: '' }
}

// Normal period: the same number of days just before the event (the report engine's previous-period rule).
function normalBefore({ start, end }, period) {
  if (!start || !end || start > end) return {}
  return { periodType: 'custom', period: { ...period, customStart: addDays(start, -daysInRange(start, end)), customEnd: addDays(start, -1) } }
}

function initialForm(modeId) {
  const mode = modeOf(modeId)
  const shared = initialSide(1), a = initialSide(2), b = initialSide(1)
  // null = default pick: the first item for A, the second (if any) for B.
  if (mode.scope === 'store') a.storeId = b.storeId = null
  if (mode.scope === 'sensor') a.sensorId = b.sensorId = null
  if (mode.scope === 'zone') return { mode: modeId, shared: initialSide(0), a, b }  // zone data is recent: this month to date
  if (modeId === 'day') {
    const yesterday = addDays(kuwaitToday(), -1)
    for (const [side, day] of [[a, addDays(yesterday, -7)], [b, yesterday]]) {
      side.periodType = 'day'
      side.period = { ...side.period, day }
    }
  }
  if (modeId === 'event') { Object.assign(a, eventFields('eid_fitr')); Object.assign(b, eventFields('eid_adha')) }
  if (modeId === 'eventNormal') { Object.assign(b, eventFields('diwali')); Object.assign(a, normalBefore(b.eventDates, a.period)) }
  return { mode: modeId, shared, a, b }
}

// Line vs Line: the shared store only narrows which lines the sides can pick.
const linesOfStore = (lines, storeId) => (storeId === 'all' ? lines : lines.filter((l) => String(l.store_id) === storeId))

// What side `id` actually compares: scope ids, lines, dates and (Hour vs Hour) the hour.
function resolveSide(form, id, lists) {
  const mode = modeOf(form.mode), side = form[id]
  const src = mode.scope === 'shared' ? form.shared : side
  const r = { storeId: src.storeId, sensorId: src.sensorId, lines: src.lines, lineKey: null }
  if (mode.scope === 'store') Object.assign(r, { storeId: side.storeId ?? String(nth(lists.stores, id)?.id ?? ''), sensorId: 'all' })
  if (mode.scope === 'sensor') Object.assign(r, { storeId: 'all', sensorId: side.sensorId ?? String(nth(lists.sensors, id)?.id ?? ''), lines: new Set() })
  if (mode.scope === 'line') {
    const lines = linesOfStore(lists.lines, form.shared.storeId)
    const key = side.lineKey ?? (lines.length ? lineKeyOf(nth(lines, id)) : '')
    Object.assign(r, { storeId: 'all', sensorId: 'all', lineKey: key, lines: key ? new Set([key]) : new Set() })
  }
  if (mode.scope === 'zone') r.zoneKey = side.zoneKey ?? (lists.zones.length ? zoneKeyOf(nth(lists.zones, id)) : '')
  const isEvent = mode.period === 'event' || (mode.period === 'eventNormal' && id === 'b')
  const p = mode.period === 'shared' ? form.shared : side
  const [start, end] = isEvent ? [side.eventDates.start, side.eventDates.end] : resolvePeriod(p.periodType, p.period)
  return { ...r, start, end, isEvent, hour: mode.period === 'day' && side.hour !== 'all' ? Number(side.hour) : null }
}

function periodLabel(start, end, lang) {
  if (start === end) return formatDateShort(start)
  const [y, m] = start.split('-').map(Number)
  if (start.endsWith('-01') && end === monthBounds(y, m)[1]) {
    return new Date(y, m - 1, 1).toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-US', { month: 'long', year: 'numeric' })
  }
  return `${formatDateShort(start)} – ${formatDateShort(end)}`
}

function SideBadge({ id }) {
  return (
    <span
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold ${id === 'b' ? 'text-navy' : 'text-white'}`}
      style={{ background: SIDE_COLOR[id] }}
      aria-hidden="true"
    >
      {id.toUpperCase()}
    </span>
  )
}

// ─── Setup fields ──────────────────────────────────────────────────────────────

// Store / sensor / counting lines, as in the Reports scope picker. storeOnly: one required store, no sensor.
function ScopeFields({ value, onChange, token, stores, sensors, storesLoading, sensorsLoading, storeOnly = false, noLines = false }) {
  const { t } = useTranslation()
  const scope = `${value.storeId}|${value.sensorId}`
  const [linesState, setLinesState] = useState({ scope: null, lines: [], error: '' })
  const linesLoading = linesState.scope !== scope
  const storeSensors = value.storeId === 'all' ? sensors : sensors.filter((s) => String(s.store_id) === value.storeId)
  const storeName = (sid) => stores.find((s) => s.id === sid)?.name

  // Same source as the Reports line picker: lines the user may access, latest names.
  useEffect(() => {
    if (!value.storeId || noLines) return
    const controller = new AbortController()
    const qp = new URLSearchParams()
    if (value.storeId !== 'all') qp.append('store_id', value.storeId)
    if (value.sensorId !== 'all') qp.append('sensor_id', value.sensorId)
    apiFetch(`/reports/lines?${qp}`, token, { signal: controller.signal })
      .then((data) => setLinesState({ scope, lines: data.lines, error: '' }))
      .catch((err) => { if (err.name !== 'AbortError') setLinesState({ scope, lines: [], error: err.message }) })
    return () => controller.abort()
  }, [token, scope, value.storeId, value.sensorId, noLines])

  function toggleLine(key) {
    const next = new Set(value.lines)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    onChange({ lines: next })
  }

  return (
    <div className="space-y-4">
      <div className={`grid gap-3 ${storeOnly ? '' : 'sm:grid-cols-2'}`}>
        <FieldRow label={t('common.store')}>
          <SelectWrapper value={value.storeId} disabled={storesLoading}
            onChange={(v) => onChange({ storeId: v, sensorId: 'all', lines: new Set() })}>
            {storeOnly
              ? !value.storeId && <option value="">{t('comparison.chooseStore')}</option>
              : <option value="all">{t('common.allStores')}</option>}
            {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </SelectWrapper>
        </FieldRow>
        {!storeOnly && (
          <FieldRow label={t('common.sensor')}>
            <SelectWrapper value={value.sensorId} disabled={sensorsLoading || storeSensors.length === 0}
              onChange={(v) => onChange({ sensorId: v, lines: new Set() })}>
              <option value="all">{t('common.allSensors')}</option>
              {storeSensors.map((s) => (
                <option key={s.id} value={String(s.id)}>
                  {value.storeId === 'all' && storeName(s.store_id) ? `${s.name} · ${storeName(s.store_id)}` : s.name}
                </option>
              ))}
            </SelectWrapper>
          </FieldRow>
        )}
      </div>

      {!noLines && <details className="group rounded-lg border border-line">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm text-body [&::-webkit-details-marker]:hidden">
          <span className="font-medium">{t('reports.countingLines')}</span>
          <span className="text-xs text-muted">· {value.lines.size ? t('comparison.selected', { n: arNum(value.lines.size) }) : t('comparison.allLines')}</span>
          <ChevronDown size={16} className="ms-auto text-muted transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="border-t border-line px-3 pb-3 pt-2">
        <div className="mb-1.5 flex justify-end gap-2">
          <div className="flex gap-3 text-xs">
            <button type="button" onClick={() => onChange({ lines: new Set(linesState.lines.map(lineKeyOf)) })}
              disabled={linesLoading || !linesState.lines.length} className="font-medium text-blue hover:underline disabled:opacity-40">
              {t('reports.selectAll')}
            </button>
            <button type="button" onClick={() => onChange({ lines: new Set() })}
              disabled={!value.lines.size} className="font-medium text-muted hover:underline disabled:opacity-40">
              {t('reports.clearAll')}
            </button>
          </div>
        </div>
        <div className="max-h-40 space-y-0.5 overflow-y-auto">
          {!value.storeId ? (
            <p className="px-2 py-1.5 text-xs text-faint">{t('comparison.chooseStore')}</p>
          ) : linesLoading ? (
            <div className="flex justify-center py-2"><Loader2 size={16} className="animate-spin text-muted" /></div>
          ) : linesState.error ? (
            <p role="alert" className="px-2 py-1.5 text-xs text-red-700">{linesState.error}</p>
          ) : linesState.lines.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-faint">{t('reports.noLinesFound')}</p>
          ) : linesState.lines.map((l) => (
            <label key={lineKeyOf(l)} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-subtle">
              <input type="checkbox" checked={value.lines.has(lineKeyOf(l))} onChange={() => toggleLine(lineKeyOf(l))} className="h-4 w-4 accent-ink" />
              <span className="truncate text-ink"><bdi>{l.line_name}</bdi></span>
              <span className="ms-auto truncate text-xs text-faint"><bdi>{l.sensor_name}</bdi></span>
            </label>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-faint">{t('reports.linesHint')}</p>
        </div>
      </details>}
    </div>
  )
}

// end: an extra control at the far end of the period-type row.
function StandardPeriod({ value, onChange, end }) {
  const { t, i18n } = useTranslation()
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="max-w-full overflow-x-auto">
          <SegmentedControl
            options={PERIOD_TYPES.map((p) => ({ value: p, label: t(PRESET_TYPES.includes(p) ? `analytics.presets.${p}` : `reports.${p}`) }))}
            value={value.periodType}
            onChange={(v) => onChange({ periodType: v })}
          />
        </div>
        {end}
      </div>
      {PRESET_TYPES.includes(value.periodType)
        ? <p className="text-sm text-body"><bdi>{periodLabel(...resolvePeriod(value.periodType, value.period), i18n.language)}</bdi> · {t('reports.timezone')}</p>
        : <PeriodInputs periodType={value.periodType} periodState={value.period}
          onChange={(patch) => onChange({ period: { ...value.period, ...patch } })} />}
    </div>
  )
}

function DayHour({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="flex flex-wrap items-end gap-3">
      <PeriodInputs periodType="day" periodState={value.period} onChange={(patch) => onChange({ period: { ...value.period, ...patch } })} />
      <FieldRow label={t('comparison.hour')}>
        <SelectWrapper value={String(value.hour)} onChange={(v) => onChange({ hour: v })}>
          <option value="all">{t('comparison.wholeDay')}</option>
          {Array.from({ length: 24 }, (_, h) => <option key={h} value={String(h)}>{hourLabel(h)}</option>)}
        </SelectWrapper>
      </FieldRow>
    </div>
  )
}

function EventFields({ value, onChange, savedEvents }) {
  return (
    <EventSelector
      eventId={value.eventId}
      eventDates={value.eventDates}
      customName={value.customName}
      onEventChange={(id) => onChange(eventFields(id, savedEvents))}
      savedEvents={savedEvents}
      onDatesChange={(patch) => onChange({ eventDates: { ...value.eventDates, ...patch } })}
      onCustomNameChange={(customName) => onChange({ customName })}
    />
  )
}

function SideColumn({ id, mode, side, resolved, onChange, onRemove, lists, common, lineStoreId }) {
  const { t } = useTranslation()
  const storeName = (sid) => lists.stores.find((s) => s.id === sid)?.name
  const normal = mode.period === 'eventNormal' && id === 'a'
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="mb-4 flex items-center gap-2 text-sm font-semibold text-ink">
        <SideBadge id={id} />
        {sideName(t, id)}
        {onRemove && (
          <button type="button" onClick={onRemove} className="rounded p-1 text-muted hover:bg-subtle hover:text-ink"
            aria-label={t('comparison.removeSide', { side: id.toUpperCase() })} title={t('comparison.removeSide', { side: id.toUpperCase() })}>
            <X size={14} aria-hidden="true" />
          </button>
        )}
        {mode.period === 'eventNormal' && <span className="font-normal text-muted">· {t(normal ? 'comparison.normalPeriod' : 'reports.event')}</span>}
      </legend>

      {mode.scope === 'store' && (
        <ScopeFields value={{ ...side, storeId: resolved.storeId, sensorId: 'all' }} onChange={onChange} storeOnly noLines={mode.id === 'peak'} {...common} />
      )}
      {mode.scope === 'sensor' && (
        <FieldRow label={t('common.sensor')}>
          <SelectWrapper value={resolved.sensorId} disabled={common.sensorsLoading} onChange={(v) => onChange({ sensorId: v })}>
            {!resolved.sensorId && <option value="">{t('comparison.chooseSensor')}</option>}
            {lists.sensors.map((s) => (
              <option key={s.id} value={String(s.id)}>{[s.name, storeName(s.store_id)].filter(Boolean).join(' · ')}</option>
            ))}
          </SelectWrapper>
        </FieldRow>
      )}
      {mode.scope === 'line' && (
        <FieldRow label={t('common.countingLine')}>
          <SelectWrapper value={resolved.lineKey} onChange={(v) => onChange({ lineKey: v })}>
            {!resolved.lineKey && <option value="">{t('comparison.chooseLine')}</option>}
            {linesOfStore(lists.lines, lineStoreId).map((l) => (
              <option key={lineKeyOf(l)} value={lineKeyOf(l)}>{`${l.line_name} · ${l.sensor_name} · ${l.store_name}`}</option>
            ))}
          </SelectWrapper>
        </FieldRow>
      )}

      {mode.scope === 'zone' && (
        <FieldRow label={t('comparison.zone')}>
          <SelectWrapper value={resolved.zoneKey} disabled={lists.zonesLoading} onChange={(v) => onChange({ zoneKey: v })}>
            {!resolved.zoneKey && <option value="">{t(lists.zonesLoading ? 'common.loading' : lists.zones.length ? 'comparison.chooseZone' : 'comparison.noZonesInPeriod')}</option>}
            {lists.zones.map((z) => <option key={zoneKeyOf(z)} value={zoneKeyOf(z)}>{`${z.region_name} · ${z.store_name}`}</option>)}
          </SelectWrapper>
        </FieldRow>
      )}

      {mode.period === 'standard' && <StandardPeriod value={side} onChange={onChange} />}
      {mode.period === 'day' && <DayHour value={side} onChange={onChange} />}
      {(mode.period === 'event' || (mode.period === 'eventNormal' && !normal)) && <EventFields value={side} onChange={onChange} savedEvents={lists.events} />}
      {normal && (
        <div className="space-y-2">
          <PeriodInputs periodType="custom" periodState={side.period} onChange={(patch) => onChange({ period: { ...side.period, ...patch } })} />
          <p className="text-xs text-muted">{t('comparison.normalHelp')}</p>
        </div>
      )}
    </fieldset>
  )
}

// ─── Results ───────────────────────────────────────────────────────────────────

function summarize(report) {
  const m = scopeMetrics(report)
  const av = availability(report, m)
  // A scope with no readings is "no data", not zero footfall: leave its figures empty.
  const has = Boolean(m && m.readings > 0)
  const v = (x) => (has ? x : null)
  return {
    report, m, av, has,
    lines: report.lines.length,
    readings: m?.readings ?? 0,
    entries: v(m?.entries),
    perDay: v(m && perDay(m.entries, av.withData)),
    peak: v(m?.peak_hour),
    busiest: v(m?.busiest_day),
    male: v(m?.male),
    female: v(m?.female_unclassified),
    malePct: v(m?.male_pct),
    femalePct: v(m?.female_unclassified_pct),
    ageDist: v(m?.age_dist),
    perActiveHour: v(m?.avg_entries_per_active_hour),
    exits: v(m?.exits),
    silentLines: report.lines.length > 1 ? report.lines.filter((l) => l.metrics.readings === 0).map((l) => l.line_name) : [],
  }
}

// B − A with its percentage; wording is neutral (higher/lower), never good/bad.
// quiet: an equal pair shows a plain 0 (the table), not the "No difference" label (the cards).
function Delta({ a, b, points = false, suffix = '', side = 'b', quiet = false }) {
  const { t } = useTranslation()
  const { diff, pct } = difference(a, b)
  if (diff == null) return <span className="text-faint">–</span>
  if (diff === 0) return quiet ? <span className="tabular-nums text-faint">0</span> : <span className="text-muted">{t('comparison.noDifference')}</span>
  const sign = diff > 0 ? '+' : '−'
  return (
    <span className="tabular-nums text-ink">
      <bdi>{sign}{arNum(Math.abs(Math.round(diff * 10) / 10))}{suffix}{points && ` ${t('comparison.points')}`}</bdi>
      {!points && (
        <span className="text-muted"> <bdi>({pct == null ? t('comparison.pctUndefined') : `${sign}${arNum(Math.abs(pct))}%`})</bdi></span>
      )}
      <span className="ms-1.5 text-xs text-muted">{t(diff > 0 ? 'comparison.higher' : 'comparison.lower', { side: side.toUpperCase() })}</span>
    </span>
  )
}

// Every other side against A, one line each.
function Deltas({ values, ...props }) {
  return sidesOf(values).slice(1).map((id) => (
    <span key={id} className="block"><Delta a={values.a} b={values[id]} side={id} {...props} /></span>
  ))
}

const pick = (s, get) => Object.fromEntries(sidesOf(s).map((id) => [id, get(s[id])]))

function SideSummary({ id, s, label }) {
  const { t } = useTranslation()
  const r = s.report
  const warnings = []
  if (!s.lines) warnings.push(t('comparison.noLines'))
  else if (!s.av.withData) warnings.push(t('comparison.noReadings'))
  if (s.silentLines.length) warnings.push(t('comparison.silentLines', { names: s.silentLines.join(', ') }))
  if (r.period_status) warnings.push(t('comparison.incomplete'))

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <SideBadge id={id} />
        <p className="min-w-0 truncate font-semibold text-ink"><bdi>{label}</bdi></p>
        {r.period_status && (
          <span className="rounded border border-blue px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-blue">
            {t(r.period_status === 'month_to_date' ? 'reports.monthToDate' : 'reports.periodToDate')}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-muted">
        <bdi>{r.start_date === r.end_date ? formatDateShort(r.start_date) : `${formatDateShort(r.start_date)} – ${formatDateShort(r.end_date)}`}</bdi> · {t('reports.timezone')} · {t('comparison.lineCount', { count: s.lines, n: arNum(s.lines) })}
        {r.data_through && <> · {t('reports.dataThrough')}: <bdi>{r.data_through.replace('T', ' ').slice(0, 16)}</bdi></>}
      </p>
      {warnings.length > 0 && (
        <ul className="mt-2 space-y-1">
          {warnings.map((w) => (
            <li key={w} className="flex items-start gap-1.5 text-xs text-warning-dark">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{w}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// Side colour at a given strength (0–1), for the hour heat strip.
const tint = (hex, strength) => `${hex}${Math.round(strength * 255).toString(16).padStart(2, '0')}`
const hourLabel = (h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`

function Card({ title, subtitle, children, footer, className = '' }) {
  return (
    <div className={`flex min-w-0 flex-col rounded-2xl border border-line bg-white p-5 ${className}`}>
      <p className="text-sm font-medium text-ink">{title}</p>
      {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
      <div className="mt-4 flex-1">{children}</div>
      {footer && <div className="mt-4 border-t border-subtle pt-3 text-xs">{footer}</div>}
    </div>
  )
}

// One headline figure: each side's value, then every side's difference against A.
function Kpi({ title, values, labels, detail, prominent = false, className = '' }) {
  return (
    <Card title={title} className={className} footer={<Deltas values={values} />}>
      <div className={prominent ? 'space-y-3' : 'space-y-2.5'}>
        {sidesOf(values).map((id) => (
          <div key={id} className="flex items-center gap-3">
            <SideBadge id={id} />
            <bdi className="min-w-0 flex-1 truncate text-sm text-muted" title={labels[id]}>{labels[id]}</bdi>
            <span className="shrink-0 text-end">
              <span className={`block font-semibold tabular-nums tracking-tight text-ink ${prominent ? 'text-3xl' : 'text-xl'}`}><bdi>{fmt(values[id])}</bdi></span>
              {detail?.(id) && <span className="block text-xs text-muted"><bdi>{detail(id)}</bdi></span>}
            </span>
          </div>
        ))}
      </div>
    </Card>
  )
}

// Two bars on one scale, value printed beside each (the B colour is too light to stand alone on white).
function HeadToHead({ title, values, labels, format = fmt, suffix = '' }) {
  const ids = sidesOf(values)
  const max = Math.max(0, ...ids.map((id) => values[id] ?? 0))
  return (
    <Card title={title} footer={<Deltas values={values} suffix={suffix} />}>
      <div className="space-y-2.5">
        {ids.map((id) => (
          <div key={id} className="flex items-center gap-3" title={`${labels[id]}: ${format(values[id])}`}>
            <SideBadge id={id} />
            <div className="h-7 min-w-0 flex-1 rounded-[4px] bg-subtle">
              {values[id] != null && (
                <div className="h-full rounded-[4px]" style={{ width: `${max ? Math.max(1.5, (100 * values[id]) / max) : 0}%`, background: SIDE_COLOR[id] }} />
              )}
            </div>
            <span className="w-20 shrink-0 text-end text-lg font-semibold tabular-nums tracking-tight text-ink"><bdi>{format(values[id])}</bdi></span>
          </div>
        ))}
      </div>
    </Card>
  )
}

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const peakText = (hours) => hours.map(hourLabel).join(', ')

// One side's 24 hourly bars; every hour tied for the maximum is a peak (accent colour, count above the bar).
function SideHours({ id, label, has, peak }) {
  const { t } = useTranslation()
  const tops = new Set(peak.hours)
  const data = HOURS.map((h) => ({ h, v: peak.values[h] ?? 0 }))
  const empty = !has ? t('comparison.noHourReadings') : !tops.size ? t('comparison.zeroTraffic') : null
  const topLabel = ({ x, y, width, index, value }) => (tops.has(index)
    ? <text key={index} x={x + width / 2} y={y - 4} textAnchor="middle" fontSize={10} fontWeight={600} fill="#17263C">{arNum(value)}</text>
    : null)
  return (
    <div className="min-w-0 rounded-xl border border-subtle p-3">
      <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
        <SideBadge id={id} /><bdi className="truncate" title={label}>{label}</bdi>
      </p>
      <p className="mt-1 min-h-[2rem] text-xs text-body">
        {empty ?? <bdi>{t('comparison.peakTraffic', { hours: peakText(peak.hours), n: arNum(peak.max) })}</bdi>}
      </p>
      <div className="relative h-[170px] w-full" dir="ltr" role="img"
        aria-label={`${label}: ${empty ?? t('comparison.peakTraffic', { hours: peakText(peak.hours), n: arNum(peak.max) })}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 16, right: 4, left: 0, bottom: 0 }} barCategoryGap="12%">
            <CartesianGrid stroke="#EFEBE3" vertical={false} />
            <XAxis dataKey="h" interval={2} tickLine={false} axisLine={{ stroke: '#E7E2D8' }} tick={axisTick}
              tickFormatter={(h) => String(h).padStart(2, '0')} />
            <YAxis tickLine={false} axisLine={false} tick={axisTick} width={36} allowDecimals={false} tickFormatter={arNum} />
            {has && <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#FAF8F3' }}
              labelFormatter={(h) => hourLabel(h)} formatter={(v) => [arNum(v), t('reports.metrics.entries')]} />}
            <Bar dataKey="v" radius={[2, 2, 0, 0]} isAnimationActive={false} label={topLabel}>
              {data.map((d) => <Cell key={d.h} fill={tops.has(d.h) ? PEAK_COLOR : ENTRY_COLOR} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        {empty && <p className="absolute inset-0 flex items-center justify-center text-center text-sm text-faint">{empty}</p>}
      </div>
    </div>
  )
}

// One hourly chart per side, each with its own peak; never one peak across sides.
function PeakHours({ s, labels, peaks, perDayNote }) {
  const { t } = useTranslation()
  const ids = sidesOf(s)
  return (
    <Card
      title={t('comparison.peakHourAnalysis')}
      subtitle={`${t('reports.metrics.hourly_footfall')} · ${t('reports.timezone')}${perDayNote ? ` · ${t('comparison.perDayWithData')}` : ''}`}
      footer={<span className="text-muted">{t('comparison.peakBarsNote')}</span>}
    >
      <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${ids.length > 2 ? 'xl:grid-cols-3' : ''}`}>
        {ids.map((id) => <SideHours key={id} id={id} label={labels[id]} has={s[id].has} peak={peaks[id]} />)}
      </div>
    </Card>
  )
}

// Male vs female pie (the house Donut) with counts and shares in the legend; hover a slice for the same.
function GenderPie({ g }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const total = (g.male ?? 0) + (g.female ?? 0)
  if (!g.has || !total) return <p className="py-10 text-center text-sm text-faint">{t('comparison.noHourReadings')}</p>
  const items = [
    { key: 'male', entries: g.male, percentage: g.malePct },
    { key: 'female_unclassified', entries: g.female, percentage: g.femalePct },
  ]
  return (
    <>
      <Donut items={items} colors={GENDER_PIE_COLORS} total={total} names={L} pct={pctFmt} centerLabel={t('comparison.visitors')} />
      <ul className="space-y-1 text-xs text-body">
        {items.map((d, i) => (
          <li key={d.key} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: GENDER_PIE_COLORS[i] }} />
            {L(d.key)}
            <span className="ms-auto tabular-nums text-ink"><bdi>{arNum(d.entries)} · {pctFmt(d.percentage)}</bdi></span>
          </li>
        ))}
      </ul>
    </>
  )
}

// Per side, or one pie for all sides combined (counts summed, % from the sums). keys: what each side counts, so a repeat counts once.
function GenderSplit({ s, labels, keys = {} }) {
  const { t } = useTranslation()
  const ids = sidesOf(s)
  const [view, setView] = useState('each')
  const combined = combineGender(ids.map((id) => ({ key: keys[id] ?? id, ...s[id] })))
  const included = ids.filter((id, i) => ids.findIndex((x) => (keys[x] ?? x) === (keys[id] ?? id)) === i)
  const all = view === 'all' && ids.length > 1
  return (
    <Card
      title={t('comparison.visitorComposition')}
      footer={!all && <><span className="text-muted">{t('comparison.femaleShare')}:</span><Deltas values={pick(s, (x) => x.femalePct)} points /></>}
    >
      {ids.length > 1 && (
        <div className="mb-4">
          <SegmentedControl value={view} onChange={setView}
            options={[{ value: 'each', label: t('comparison.genderEach') }, { value: 'all', label: t('comparison.genderAll') }]} />
        </div>
      )}
      {all ? (
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-2">
          <div className="mx-auto w-full max-w-sm"><GenderPie g={combined} /></div>
          <div className="min-w-0">
            <p className="mb-2 text-xs font-medium text-muted">{t('comparison.genderIncluded', { n: arNum(included.length) })}</p>
            <ul className="space-y-1.5 text-sm text-ink">
              {included.map((id) => (
                <li key={id} className="flex min-w-0 items-center gap-2">
                  <SideBadge id={id} /><bdi className="truncate">{labels[id]}</bdi>
                  <span className="ms-auto shrink-0 text-xs tabular-nums text-muted">
                    <bdi>{s[id].has ? `${arNum(s[id].male ?? 0)} / ${arNum(s[id].female ?? 0)}` : t('reports.noData')}</bdi>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : (
        <div className={`grid grid-cols-1 gap-3 ${ids.length > 1 ? 'sm:grid-cols-2' : ''} ${ids.length > 2 ? 'xl:grid-cols-3' : ''}`}>
          {ids.map((id) => (
            <div key={id} className="min-w-0 rounded-xl border border-subtle p-3">
              <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
                <SideBadge id={id} /><bdi className="truncate" title={labels[id]}>{labels[id]}</bdi>
              </p>
              <GenderPie g={s[id]} />
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/* Age hidden. To restore: remove this comment wrapper, then the other "Age hidden" comments in this file.
// Age groups per side as shares of that side's classified entries, so sides of different sizes compare.
function AgeSplit({ s }) {
  const { t } = useTranslation()
  const ids = sidesOf(s).filter((id) => s[id].ageDist?.some((n) => n > 0))
  const totals = Object.fromEntries(ids.map((id) => [id, s[id].ageDist.reduce((a, n) => a + n, 0)]))
  const rows = AGE_BUCKET_KEYS.map((key, i) => ({
    label: t(`analytics.ageBuckets.${key}`),
    ...Object.fromEntries(ids.flatMap((id) => [[id, Math.round((s[id].ageDist[i] * 1000) / totals[id]) / 10], [`n_${id}`, s[id].ageDist[i]]])),
  }))
  return (
    <Card title={t('reports.metrics.age_distribution')} subtitle={t('comparison.ageShareNote')}>
      {ids.length ? (
        <>
          <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-body">
            {ids.map((id) => <span key={id} className="inline-flex items-center gap-1.5"><SideBadge id={id} />{sideName(t, id)}</span>)}
          </div>
          <div className="h-[260px] w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 4 }} barCategoryGap="20%">
                <CartesianGrid stroke="#EFEBE3" vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: '#E7E2D8' }} tick={axisTick} height={X_AXIS_H} label={xAxisLabel(t('axis.ageGroup'))} />
                <YAxis tickLine={false} axisLine={false} tick={axisTick} width={44} tickFormatter={(v) => `${arNum(v)}%`} />
                <Tooltip contentStyle={tooltipStyle} cursor={{ fill: '#FAF8F3' }}
                  formatter={(v, id, item) => [`${pctFmt(v)} · ${arNum(item.payload[`n_${id}`])}`, sideName(t, id)]} />
                {ids.map((id) => <Bar key={id} dataKey={id} fill={SIDE_COLOR[id]} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />)}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      ) : <p className="py-6 text-center text-sm text-faint">{t('reports.noData')}</p>}
    </Card>
  )
}

*/

// Daily People In as lines; days without readings plot as 0. Ringed dot = each side's busiest day.
function DailyTrend({ daily, series, s, xFormat, tipFormat, xLabel }) {
  const { t } = useTranslation()
  const busiestAt = Object.fromEntries(series.map(({ key }) => [key, s[key].m?.daily.findIndex((d) => d.date === s[key].busiest?.date) ?? -1]))
  const dot = (key, color) => function DayDot({ cx, cy, index, payload }) {
    if (payload[key] == null || cy == null) return <g key={index} />
    if (index === busiestAt[key]) return <circle key={index} cx={cx} cy={cy} r={7} fill={color} stroke="#fff" strokeWidth={2} />
    return <circle key={index} cx={cx} cy={cy} r={5} fill={color} />  // same size as Analytics' daily chart
  }
  return (
    <div className="h-[300px] w-full sm:h-[340px]" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={daily} margin={{ top: 12, right: 12, left: 0, bottom: 4 }}>
          <CartesianGrid stroke="#EFEBE3" vertical={false} />
          <XAxis dataKey="i" tickFormatter={xFormat} minTickGap={20} tickLine={false} axisLine={{ stroke: '#E7E2D8' }} tick={axisTick} height={X_AXIS_H} label={xAxisLabel(xLabel)} />
          <YAxis tickLine={false} axisLine={false} tick={axisTick} width={52} allowDecimals={false} tickFormatter={arNum} />
          <Tooltip contentStyle={tooltipStyle} labelFormatter={tipFormat}
            formatter={(v, name) => [v == null ? t('comparison.dayNoReadings') : arNum(v), name]} />
          {series.map((x) => (
            <Line key={x.key} dataKey={x.key} name={x.name} stroke={x.color} strokeWidth={2.5} connectNulls={false}
              dot={dot(x.key, x.color)} activeDot={{ r: 7, strokeWidth: 0 }} isAnimationActive={false} />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

function SectionTitle({ children }) {
  return <h2 className="pt-2 text-base font-medium text-ink">{children}</h2>
}

export function Results({ results, peakOnly = false }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const { labels } = results
  const ids = sidesOf(results)
  const s = Object.fromEntries(ids.map((id) => [id, summarize(results[id])]))
  const series = ids.map((id) => ({ key: id, name: `${id.toUpperCase()} · ${labels[id]}`, color: SIDE_COLOR[id] }))
  const sameDates = ids.every((id) => results[id].start_date === results.a.start_date && results[id].end_date === results.a.end_date)
  // A side without lines has no period length; only two measured periods can differ in length.
  const unequal = new Set(ids.filter((id) => s[id].m).map((id) => s[id].av.days)).size > 1

  // Daily: aligned by position (day 1, day 2…) so different ranges line up.
  const dayCount = Math.max(...ids.map((id) => s[id].m?.daily.length ?? 0))
  const daily = Array.from({ length: dayCount }, (_, i) => ({
    i,
    ...Object.fromEntries(ids.flatMap((id) => [[id, dayValue(results[id], s[id].m, i)], [`date_${id}`, s[id].m?.daily[i]?.date]])),
  }))
  const dayTip = (i) => {
    const row = daily[i]
    if (!row) return ''
    if (sameDates) return formatDateShort(row.date_a)
    return ids.map((id) => `${id.toUpperCase()}: ${row[`date_${id}`] ? formatDateShort(row[`date_${id}`]) : '–'}`).join(' · ')
  }

  // Hour of day (Kuwait). Periods of different length compare per day with data.
  const hourValue = (x, h) => {
    if (!x.has) return null
    const v = x.m.hourly[h].entries
    return unequal ? perDay(v, x.av.withData) : v
  }
  const peaks = pick(s, (x) => {
    const values = HOURS.map((h) => hourValue(x, h))
    const top = peakHours(values)
    return { values, hours: top, max: top.length ? values[top[0]] : null }
  })

  // Second headline: the chosen hour (Hour vs Hour); for single days the peak hour, since per-day equals the total.
  const { hours } = results
  const second = hours
    ? [t('comparison.selectedHour', { hours: hours.a === hours.b ? hourLabel(hours.a) : `${hourLabel(hours.a)} · ${hourLabel(hours.b)}` }),
      { a: s.a.has ? s.a.m.hourly[hours.a].entries : null, b: s.b.has ? s.b.m.hourly[hours.b].entries : null }]
    : ids.every((id) => s[id].av.days <= 1)
      ? [t('comparison.peakEntries'), pick(s, (x) => x.peak?.entries ?? null)]
      : [t('comparison.perDay'), pick(s, (x) => x.perDay)]

  // Only what has no clearer picture stays in the table.
  const rows = [
    [L('entries'), (x) => fmt(x.entries), <Deltas values={pick(s, (x) => x.entries)} quiet />],
    [t('comparison.perDay'), (x) => fmt(x.perDay), <Deltas values={pick(s, (x) => x.perDay)} quiet />],
    [L('avg_entries_per_active_hour'), (x) => fmt(x.perActiveHour), <Deltas values={pick(s, (x) => x.perActiveHour)} quiet />],
    [L('busiest_day'), (x) => (x.busiest ? `${formatDateShort(x.busiest.date)} · ${arNum(x.busiest.entries)}` : '–'), <Deltas values={pick(s, (x) => x.busiest?.entries ?? null)} quiet />],
    [t('reports.countingLines'), (x) => arNum(x.lines), null],
    [t('reports.sensorReadings'), (x) => arNum(x.readings), null],
    [`${L('exits')} (${t('comparison.secondary')})`, (x) => fmt(x.exits), <Deltas values={pick(s, (x) => x.exits)} quiet />],
  ]
  const busiestDetail = (id) => s[id].busiest && formatDateShort(s[id].busiest.date)

  const notes = [
    results.identical && t(ids.length > 2 ? 'comparison.identicalSome' : 'comparison.identical'),
    unequal && t('comparison.differentLengths', { a: arNum(s.a.av.days), b: arNum(s.b.av.days) }),
    t('comparison.crossingsNote'),
  ].filter(Boolean)

  return (
    <section className="space-y-5" aria-live="polite">
      <div className="rounded-2xl border border-line bg-white px-5 py-4">
        {results.within && <p className="mb-3 text-sm text-body">{t('comparison.within', { scope: results.within })}</p>}
        <div className={`grid grid-cols-1 gap-x-8 gap-y-4 md:grid-cols-2 ${ids.length > 2 ? 'xl:grid-cols-3' : ''}`}>
          {ids.map((id) => <SideSummary key={id} id={id} s={s[id]} label={labels[id]} />)}
        </div>
      </div>

      {peakOnly ? (
        <div className="space-y-4">
          <PeakHours s={s} labels={labels} peaks={peaks} perDayNote={unequal} />
          <Kpi title={t('comparison.peakEntries')} values={pick(peaks, (p) => p.max)} labels={labels} detail={(id) => peakText(peaks[id].hours)} />
        </div>
      ) : <>
      <SectionTitle>{t('comparison.footfallOverview')}</SectionTitle>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Kpi title={L('entries')} values={pick(s, (x) => x.entries)} labels={labels} prominent className="md:col-span-2" />
        <Kpi title={second[0]} values={second[1]} labels={labels} />
        <Kpi title={t('comparison.busiestDay')} values={pick(s, (x) => x.busiest?.entries ?? null)} labels={labels} detail={busiestDetail} />
      </div>

      {dayCount > 1 && (
        <Card title={t('comparison.dailyTrend')} subtitle={`${L('entries')} · ${t('reports.timezone')}`}>
          {daily.some((r) => ids.some((id) => r[id] != null)) ? (
            <>
              <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-body">
                {series.map((x) => (
                  <span key={x.key} className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="w-4 shrink-0 rounded-full" style={{ background: x.color, height: 3 }} /><bdi className="truncate">{x.name}</bdi>
                  </span>
                ))}
                <span className="inline-flex items-center gap-1.5 text-muted">
                  <span className="h-2.5 w-2.5 rounded-full border-2 border-white bg-muted ring-1 ring-line-strong" />{t('comparison.busiestDay')}
                </span>
              </div>
              <DailyTrend daily={daily} series={series} s={s} tipFormat={dayTip}
                xLabel={sameDates ? t('axis.date') : t('axis.dayOfPeriod')}
                xFormat={(i) => (sameDates && daily[i]?.date_a ? formatDateShort(daily[i].date_a).replace(/[,،]?\s*[\d٠-٩]{4}$/, '') : arNum(i + 1))} />
              {!sameDates && <p className="mt-2 text-[11px] text-muted">{t('comparison.alignedByDay')}</p>}
            </>
          ) : <p className="py-8 text-center text-sm text-faint">{t('reports.noData')}</p>}
        </Card>
      )}

      <SectionTitle>{t('comparison.trafficInsights')}</SectionTitle>
      <PeakHours s={s} labels={labels} peaks={peaks} perDayNote={unequal} />
      <GenderSplit s={s} labels={labels} keys={results.keys} />
      {/* Age hidden: <AgeSplit s={s} /> */}

      <SectionTitle>{t('comparison.detailedMetrics')}</SectionTitle>
      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="min-w-full text-sm">
          <caption className="sr-only">{t('comparison.tableCaption')}</caption>
          <thead className="border-b border-line text-xs text-muted">
            <tr>
              <th scope="col" className="px-3 py-3 sm:px-5 text-start font-medium">{t('comparison.metric')}</th>
              {ids.map((id) => (
                <th key={id} scope="col" className="max-w-[14rem] px-3 py-3 sm:px-5 text-end font-medium">
                  <span className="inline-flex max-w-full items-center gap-1.5">
                    <SideBadge id={id} /><bdi className="truncate">{labels[id]}</bdi>
                  </span>
                </th>
              ))}
              <th scope="col" className="px-3 py-3 sm:px-5 text-end font-medium">{t('comparison.difference')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {rows.map(([label, value, delta]) => (
              <tr key={label}>
                <th scope="row" className="px-3 py-3.5 sm:px-5 text-start font-normal text-body">{label}</th>
                {ids.map((id) => <td key={id} className="whitespace-nowrap px-3 py-3.5 sm:px-5 text-end tabular-nums text-ink"><bdi>{value(s[id])}</bdi></td>)}
                <td className="whitespace-nowrap px-3 py-3.5 sm:px-5 text-end">{delta ?? <span className="text-faint">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>}

      <ul className="space-y-1 text-xs text-muted">
        {notes.map((n) => (
          <li key={n} className="flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{n}</li>
        ))}
      </ul>
    </section>
  )
}

// ─── Zone results (dwell sessions from /sensors/vs125/regions, not footfall) ──

const pct1 = (part, whole) => (whole ? Math.round((part * 1000) / whole) / 10 : null)

// Dwell time per side as a range bar (min → max) with a dot at the average, on one shared scale.
function DwellRange({ z, labels }) {
  const { t } = useTranslation()
  const A = (k) => t(`analytics.${k}`)
  const max = Math.max(1, ...SIDES.map((id) => z[id]?.max_dwell_s ?? 0))
  const at = (v) => `${(100 * v) / max}%`
  return (
    <Card title={`${A('avgDwell')} · ${A('minDwell')} – ${A('maxDwell')}`}
      footer={<><span className="me-1 text-muted">{A('avgDwell')}:</span><Delta a={z.a?.avg_dwell_s ?? null} b={z.b?.avg_dwell_s ?? null} suffix="s" /></>}>
      <div className="space-y-4">
        {SIDES.map((id) => {
          const r = z[id]
          const ok = r && r.avg_dwell_s != null
          return (
            <div key={id} className="flex items-start gap-3">
              <SideBadge id={id} />
              <div className="min-w-0 flex-1">
                {ok ? (
                  <>
                    <div dir="ltr" className="relative h-5" role="img"
                      aria-label={`${labels[id]}: ${A('minDwell')} ${formatDuration(r.min_dwell_s)}, ${A('avgDwell')} ${formatDuration(r.avg_dwell_s)}, ${A('maxDwell')} ${formatDuration(r.max_dwell_s)}`}>
                      <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-subtle" />
                      <div className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[4px]"
                        style={{ left: at(r.min_dwell_s ?? r.avg_dwell_s), width: `calc(${at((r.max_dwell_s ?? r.avg_dwell_s) - (r.min_dwell_s ?? r.avg_dwell_s))} + 2px)`, background: tint(SIDE_COLOR[id], 0.45) }} />
                      <div className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
                        style={{ left: at(r.avg_dwell_s), background: SIDE_COLOR[id] }} title={`${A('avgDwell')}: ${formatDuration(r.avg_dwell_s)}`} />
                    </div>
                    <p className="mt-1 flex justify-between gap-2 text-xs tabular-nums text-body">
                      <bdi>{A('minDwell')} {formatDuration(r.min_dwell_s)}</bdi>
                      <bdi className="font-medium text-ink">{A('avgDwell')} {formatDuration(r.avg_dwell_s)}</bdi>
                      <bdi>{A('maxDwell')} {formatDuration(r.max_dwell_s)}</bdi>
                    </p>
                  </>
                ) : <p className="text-xs text-faint">{t('reports.noData')}</p>}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

export function ZoneResults({ results }) {
  const { t } = useTranslation()
  const A = (k) => t(`analytics.${k}`)
  const { labels } = results
  const z = { a: results.a, b: results.b }
  const v = (k) => ({ a: z.a?.[k] ?? null, b: z.b?.[k] ?? null })
  // Same rule as footfall: female = visits − male.
  const gender = Object.fromEntries(SIDES.map((id) => {
    const r = z[id], visits = r?.visitors ?? 0, male = r?.visitors_male ?? 0
    return [id, { has: visits > 0, male, female: visits - male, malePct: pct1(male, visits), femalePct: pct1(visits - male, visits) }]
  }))
  const period = results.start === results.end
    ? formatDateShort(results.start) : `${formatDateShort(results.start)} – ${formatDateShort(results.end)}`
  const notes = [
    results.identical && t('comparison.identical'),
    A('zoneVisitsDef'), A('peakOccupancyDef'),
  ].filter(Boolean)

  return (
    <section className="space-y-4" aria-live="polite">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {SIDES.map((id) => (
          <div key={id} className="min-w-0 rounded-2xl border border-line bg-white p-4" style={{ borderTop: `3px solid ${SIDE_COLOR[id]}` }}>
            <div className="flex items-center gap-2">
              <SideBadge id={id} />
              <p className="min-w-0 truncate font-semibold text-ink"><bdi>{labels[id]}</bdi></p>
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted">
              <bdi>{period}</bdi> · {t('reports.timezone')}
              {results.end >= kuwaitToday() && (
                <span className="rounded border border-blue px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-blue">{t('reports.periodToDate')}</span>
              )}
            </p>
            {!z[id] && (
              <p className="mt-2 flex items-start gap-1.5 text-xs text-warning-dark">
                <AlertTriangle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{t('comparison.noZoneData')}
              </p>
            )}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <HeadToHead title={A('regionVisitors')} values={v('visitors')} labels={labels} />
        <HeadToHead title={A('peakOccupancy')} values={v('peak_occupancy')} labels={labels} />
        <DwellRange z={z} labels={labels} />
        <GenderSplit s={gender} labels={labels} keys={results.keys} />
      </div>

      <ul className="space-y-1 text-xs text-muted">
        {notes.map((n) => (
          <li key={n} className="flex items-start gap-1.5"><Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />{n}</li>
        ))}
      </ul>
    </section>
  )
}

// ─── Page ──────────────────────────────────────────────────────────────────────

export default function Comparison({ token }) {
  const { t, i18n } = useTranslation()
  const { stores, loading: storesLoading, error: storesError } = useStores(token)
  const { sensors, loading: sensorsLoading, error: sensorsError } = useSensors(token)
  const [form, setForm] = useState(() => initialForm('store'))
  const [state, setState] = useState({ loading: false, error: '', results: null })
  // With results on screen the setup folds to a one-line summary until "Edit comparison".
  const [editing, setEditing] = useState(true)
  const collapsed = Boolean(state.results) && !editing
  const [allLines, setAllLines] = useState([])
  const abortRef = useRef(null)
  const mode = modeOf(form.mode)
  // Zones with data in the shared period (Zone vs Zone); reloaded when the period changes.
  const [zones, setZones] = useState({ key: null, list: [] })
  const zoneRange = form.mode === 'zone' ? resolvePeriod(form.shared.periodType, form.shared.period).join('|') : null
  const zonesLoading = Boolean(zoneRange) && zones.key !== zoneRange
  const { events: savedEvents } = useSavedEvents(token)
  const lists = { stores, sensors, lines: allLines, zones: zones.list, zonesLoading, events: savedEvents }

  // Every accessible counting line, for Line vs Line.
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    apiFetch('/reports/lines', token, { signal: controller.signal })
      .then((data) => setAllLines(data.lines))
      .catch(() => {}) // the line picker then shows its "choose" placeholder; Compare reports the API error
    return () => controller.abort()
  }, [token])

  useEffect(() => {
    if (!token || !zoneRange) return
    const [start, end] = zoneRange.split('|')
    if (!start || !end || start > end) return
    const controller = new AbortController()
    fetchZones(start, end, controller.signal)
      .then((list) => setZones({ key: zoneRange, list }))
      .catch((err) => { if (err.name !== 'AbortError') setZones({ key: zoneRange, list: [] }) })
    return () => controller.abort()
  }, [token, zoneRange]) // eslint-disable-line react-hooks/exhaustive-deps -- fetchZones only closes over token

  async function fetchZones(start, end, signal) {
    const data = await apiFetch(`/sensors/vs125/regions?${new URLSearchParams({ start_date: start, end_date: end })}`, token, { signal })
    return [...(data.regions ?? [])].sort((x, y) => y.visitors - x.visitors)  // busiest first: default A, B
  }

  const ids = sidesOf(form)
  const resolved = Object.fromEntries(ids.map((id) => [id, resolveSide(form, id, lists)]))

  function changeMode(id) {
    abortRef.current?.abort()
    setForm(initialForm(id))
    setState({ loading: false, error: '', results: null })
  }

  const updateShared = (patch) => setForm((prev) => ({ ...prev, shared: { ...prev.shared, ...patch } }))
  const updateSide = (id) => (patch) => setForm((prev) => {
    const next = { ...prev, [id]: { ...prev[id], ...patch } }
    // Event vs Normal: the normal period follows the event until the user edits it.
    if (prev.mode === 'eventNormal' && id === 'b' && (patch.eventDates || patch.eventId)) {
      next.a = { ...prev.a, ...normalBefore(next.b.eventDates, prev.a.period) }
    }
    return next
  })

  // The new side starts on the first store not already picked, else on the "choose" placeholder.
  function addSide() {
    const used = new Set(ids.map((id) => resolved[id].storeId))
    const storeId = String(stores.find((x) => !used.has(String(x.id)))?.id ?? '')
    setForm((prev) => ({ ...prev, [ALL_SIDES[ids.length]]: { ...initialSide(), storeId } }))
  }

  // Later sides move up one letter so the sides stay A, B, C…
  function removeSide(id) {
    setForm((prev) => {
      const rest = sidesOf(prev).filter((x) => x !== id).map((x) => prev[x])
      const next = { mode: prev.mode, shared: prev.shared }
      rest.forEach((side, i) => { next[ALL_SIDES[i]] = side })
      return next
    })
  }

  // Picked lines may belong to another store, so both sides go back to their defaults.
  const changeLineStore = (storeId) => setForm((prev) => ({
    ...prev, shared: { ...prev.shared, storeId }, a: { ...prev.a, lineKey: null }, b: { ...prev.b, lineKey: null },
  }))

  function scopeText(r) {
    const store = r.storeId === 'all' ? t('common.allStores') : stores.find((s) => String(s.id) === r.storeId)?.name
    const sensor = r.sensorId !== 'all' && sensors.find((s) => String(s.id) === r.sensorId)?.name
    const lines = r.lines.size > 0 && t('comparison.lineCount', { n: arNum(r.lines.size) })
    return [store, sensor, lines].filter(Boolean).join(' · ')
  }

  // The label names what differs between the sides.
  function sideLabel(id) {
    const r = resolved[id], side = form[id]
    const storeName = (sid) => stores.find((s) => String(s.id) === String(sid))?.name
    if (mode.scope === 'store') return [storeName(r.storeId), r.lines.size > 0 && t('comparison.lineCount', { n: arNum(r.lines.size) })].filter(Boolean).join(' · ')
    if (mode.scope === 'sensor') {
      const sensor = sensors.find((s) => String(s.id) === r.sensorId)
      return [sensor?.name, storeName(sensor?.store_id)].filter(Boolean).join(' · ')
    }
    if (mode.scope === 'zone') {
      const zone = zones.list.find((z) => zoneKeyOf(z) === r.zoneKey)
      return zone ? `${zone.region_name} · ${zone.store_name}` : ''
    }
    if (mode.scope === 'line') {
      const line = allLines.find((l) => lineKeyOf(l) === r.lineKey)
      return line ? `${line.line_name} · ${line.sensor_name}` : ''
    }
    if (r.isEvent) return ((side.eventId === 'custom' || side.eventId.startsWith('saved:')) && side.customName.trim()) || FESTIVAL_EVENTS.find((e) => e.id === side.eventId)?.name
    if (mode.period === 'eventNormal') return t('comparison.normalPeriod')
    // The hour is not in the label: only the "People In · hour" card is hourly, the rest covers the whole day.
    return periodLabel(r.start, r.end, i18n.language)
  }

  function requestBody(r) {
    return {
      start_date: r.start, end_date: r.end,
      store_ids: r.storeId === 'all' ? [] : [Number(r.storeId)],
      sensor_ids: r.sensorId === 'all' ? [] : [Number(r.sensorId)],
      line_keys: [...r.lines].map(parseLineKey),
      metrics: METRICS,
      language: i18n.language === 'ar' ? 'ar' : 'en',
    }
  }

  function validate(id) {
    const r = resolved[id], side = id.toUpperCase()
    if (mode.scope === 'store' && !r.storeId) return t('comparison.needStore', { side })
    if (mode.scope === 'sensor' && !r.sensorId) return t('comparison.needSensor', { side })
    if (mode.scope === 'line' && !r.lineKey) return t('comparison.needLine', { side })
    if (mode.scope === 'zone' && !r.zoneKey) return t('comparison.needZone', { side })
    if (!r.start || !r.end || r.start > r.end) return t('comparison.dateError', { side })
    return ''
  }

  async function handleCompare() {
    const problem = ids.map(validate).find(Boolean)
    if (problem) {
      setState({ loading: false, results: null, error: problem })
      return
    }
    const bodies = Object.fromEntries(ids.map((id) => [id, requestBody(resolved[id])]))
    trackActivity(token, 'comparison_run', {
      scope: mode.scope,
      sides: Object.fromEntries(ids.map((id) => [id, { label: sideLabel(id), ...bodies[id] }])),
    })
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setState((prev) => ({ ...prev, loading: true, error: '' }))
    try {
      if (mode.scope === 'zone') {
        // Zones come from the region summary (dwell sessions), fetched fresh for the shared period.
        const list = await fetchZones(resolved.a.start, resolved.a.end, controller.signal)
        const row = (id) => list.find((z) => zoneKeyOf(z) === resolved[id].zoneKey) ?? null
        setState({
          loading: false, error: '',
          results: {
            kind: 'zone', a: row('a'), b: row('b'), start: resolved.a.start, end: resolved.a.end,
            labels: { a: sideLabel('a'), b: sideLabel('b') },
            identical: resolved.a.zoneKey === resolved.b.zoneKey,
            keys: { a: resolved.a.zoneKey, b: resolved.b.zoneKey },
          },
        })
        setEditing(false)
        return
      }
      const reports = await Promise.all(ids.map((id) =>
        apiPost('/reports/preview', token, bodies[id], { signal: controller.signal })
          .catch((err) => { err.side = id; throw err })))
      const hourA = resolved.a.hour ?? resolved.b.hour, hourB = resolved.b.hour ?? resolved.a.hour
      setState({
        loading: false, error: '',
        results: {
          ...Object.fromEntries(ids.map((id, i) => [id, reports[i]])),
          labels: Object.fromEntries(ids.map((id) => [id, sideLabel(id)])),
          within: mode.scope === 'shared' ? scopeText(resolved.a) : null,
          hours: hourA == null ? null : { a: hourA, b: hourB },
          identical: new Set(ids.map((id) => JSON.stringify(bodies[id]))).size < ids.length,
          keys: Object.fromEntries(ids.map((id) => [id, JSON.stringify(bodies[id])])),
        },
      })
      setEditing(false)
    } catch (err) {
      if (err.name !== 'AbortError') {
        const prefix = err.side ? `${sideName(t, err.side)}: ` : ''
        setState({ loading: false, results: null, error: prefix + (err.message || t('comparison.failed')) })
      }
    }
  }

  const common = { token, stores, sensors, storesLoading, sensorsLoading }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-medium leading-9 text-ink">{t('comparison.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t(`comparison.modeHelp.${form.mode}`)}</p>
        </div>
        <div className="flex w-full flex-wrap items-end justify-end gap-3 sm:w-auto">
          <div className="w-full sm:w-64">
            <FieldRow label={t('comparison.mode')}>
              <SelectWrapper value={form.mode} onChange={changeMode}>
                {MODES.map((m) => (
                  <option key={m.id} value={m.id}>
                    {t(`comparison.modes.${m.id}`)}{m.unavailable ? ` (${t('comparison.notAvailable')})` : ''}
                  </option>
                ))}
              </SelectWrapper>
            </FieldRow>
          </div>
          {mode.scope === 'store' && !collapsed && (
            <button type="button" onClick={addSide} disabled={storesLoading || ids.length >= ALL_SIDES.length} className="btn-secondary h-10">
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              {t('comparison.addStore')}
            </button>
          )}
        </div>
      </header>

      {mode.unavailable ? (
        <section className="card flex items-start gap-3">
          <Info size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-blue" aria-hidden="true" />
          <div className="space-y-2 text-sm text-body">
            <p className="font-medium text-ink">{t(`comparison.unavailable.${form.mode}.title`)}</p>
            <p>{t(`comparison.unavailable.${form.mode}.body`)}</p>
          </div>
        </section>
      ) : collapsed ? (
        <section className="card flex flex-wrap items-center gap-x-6 gap-y-3">
          {ids.map((id) => (
            <span key={id} className="inline-flex min-w-0 max-w-full items-center gap-2 text-sm text-ink">
              <SideBadge id={id} /><bdi className="truncate">{state.results.labels[id]}</bdi>
            </span>
          ))}
          {mode.period === 'shared' && (
            <span className="text-sm text-muted"><bdi>{periodLabel(resolved.a.start, resolved.a.end, i18n.language)}</bdi></span>
          )}
          <button type="button" onClick={() => setEditing(true)} className="btn-secondary ms-auto h-10">
            <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
            {t('comparison.editComparison')}
          </button>
        </section>
      ) : (
        <section className="card">
          {(mode.scope === 'shared' || mode.period === 'shared') && (
            <div className="mb-6 border-b border-subtle pb-6">
              <p className="mb-3 text-xs font-semibold text-muted">
                {t(mode.scope === 'shared' ? 'comparison.sharedScope' : 'comparison.sharedPeriod')}
              </p>
              <div className={mode.scope === 'line' ? '' : 'max-w-3xl'}>
                {mode.scope === 'shared'
                  ? <ScopeFields value={form.shared} onChange={updateShared} {...common} />
                  : <StandardPeriod value={form.shared} onChange={updateShared} end={mode.scope === 'line' && (
                    <label className="w-full sm:w-64">
                      <span className="sr-only">{t('common.store')}</span>
                      <SelectWrapper value={form.shared.storeId} disabled={storesLoading} onChange={changeLineStore}>
                        <option value="all">{t('common.allStores')}</option>
                        {stores.map((x) => <option key={x.id} value={String(x.id)}>{x.name}</option>)}
                      </SelectWrapper>
                    </label>
                  )} />}
              </div>
            </div>
          )}

          <div className={`grid grid-cols-1 ${ids.length > 2 ? 'gap-4 md:grid-cols-2 xl:grid-cols-3' : 'gap-x-8 gap-y-6 md:grid-cols-2'}`}>
            {ids.map((id) => (
              <div key={id} className={`min-w-0 ${ids.length > 2 ? 'rounded-lg border border-subtle p-4' : id === 'b' ? 'border-t border-subtle pt-6 md:border-t-0 md:border-s md:ps-8 md:pt-0' : ''}`}>
                <SideColumn id={id} mode={mode} side={form[id]} resolved={resolved[id]} onChange={updateSide(id)} lists={lists} common={common} lineStoreId={form.shared.storeId}
                  onRemove={ids.length > 2 ? () => removeSide(id) : undefined} />
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-subtle pt-5">
            <p className="me-auto text-xs text-muted">{t(ids.length > 2 ? 'comparison.formulaMulti' : 'comparison.formula')}</p>
            {ids.length === 2 && (
              <button type="button" onClick={() => setForm((prev) => ({ ...prev, a: prev.b, b: prev.a }))} className="btn-secondary h-11">
                <ArrowLeftRight size={16} strokeWidth={1.5} aria-hidden="true" />
                {t('comparison.swap')}
              </button>
            )}
            <button type="button" onClick={handleCompare} disabled={state.loading || !token} className="btn-primary h-11 px-8">
              {state.loading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <GitCompareArrows size={16} strokeWidth={1.5} aria-hidden="true" />}
              {state.loading ? t('comparison.comparing') : t('comparison.compare')}
            </button>
          </div>
        </section>
      )}

      {(state.error || storesError || sensorsError) && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            {state.error && <p>{state.error}</p>}
            {storesError && <p>{t('common.store')}: {storesError}</p>}
            {sensorsError && <p>{t('common.sensor')}: {sensorsError}</p>}
          </div>
        </div>
      )}

      {!mode.unavailable && (state.results
        ? (state.results.kind === 'zone' ? <ZoneResults results={state.results} /> : <Results results={state.results} peakOnly={form.mode === 'peak'} />)
        : !state.loading && <p className="text-sm text-muted">{t('comparison.empty')}</p>)}
    </div>
  )
}
