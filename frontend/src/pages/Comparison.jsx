import { useEffect, useRef, useState } from 'react'
import { AlertCircle, AlertTriangle, ArrowLeftRight, GitCompareArrows, Info, Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { apiFetch, apiPost } from '../api'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'
import useSavedEvents from '../hooks/useSavedEvents'
import { ENTRY_COLOR, FEMALE_COLOR, MALE_COLOR, PEAK_COLOR, formatDateShort } from '../components/analytics/analyticsHelpers'
import { arNum } from '../utils/arNum'
import { addDays, daysInRange, initialPeriodState, kuwaitToday, monthBounds, resolvePeriod } from '../utils/periods'
import { availability, dayValue, difference, lineKeyOf, parseLineKey, perDay, scopeMetrics } from '../utils/compare'
import { formatDuration } from '../components/analytics/RegionAnalytics'
import {
  EventSelector, FESTIVAL_EVENTS, FieldRow, FootfallBars, Panel, PeriodInputs, SegmentedControl, SelectWrapper,
} from './Reports'

// Each side is one /reports/preview request: the report engine does every calculation.
const SIDES = ['a', 'b']
const SIDE_COLOR = { a: ENTRY_COLOR, b: PEAK_COLOR }
const METRICS = ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall',
  'male', 'female_unclassified', 'exits', 'avg_entries_per_active_hour']
const PERIOD_TYPES = ['day', 'week', 'month', 'quarter', 'year', 'custom']

// scope: who chooses what is counted ('shared' = once for both sides, else each side picks a store/sensor/line).
// period: who chooses the dates ('shared' = once for both sides, else per side and how).
const MODES = [
  { id: 'store', scope: 'store', period: 'shared' },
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

// What side `id` actually compares: scope ids, lines, dates and (Hour vs Hour) the hour.
function resolveSide(form, id, lists) {
  const mode = modeOf(form.mode), side = form[id]
  const src = mode.scope === 'shared' ? form.shared : side
  const r = { storeId: src.storeId, sensorId: src.sensorId, lines: src.lines, lineKey: null }
  if (mode.scope === 'store') Object.assign(r, { storeId: side.storeId ?? String(nth(lists.stores, id)?.id ?? ''), sensorId: 'all' })
  if (mode.scope === 'sensor') Object.assign(r, { storeId: 'all', sensorId: side.sensorId ?? String(nth(lists.sensors, id)?.id ?? ''), lines: new Set() })
  if (mode.scope === 'line') {
    const key = side.lineKey ?? (lists.lines.length ? lineKeyOf(nth(lists.lines, id)) : '')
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
      className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold ${id === 'a' ? 'text-white' : 'text-navy'}`}
      style={{ background: SIDE_COLOR[id] }}
      aria-hidden="true"
    >
      {id.toUpperCase()}
    </span>
  )
}

// ─── Setup fields ──────────────────────────────────────────────────────────────

// Store / sensor / counting lines, as in the Reports scope picker. storeOnly: one required store, no sensor.
function ScopeFields({ value, onChange, token, stores, sensors, storesLoading, sensorsLoading, storeOnly = false }) {
  const { t } = useTranslation()
  const scope = `${value.storeId}|${value.sensorId}`
  const [linesState, setLinesState] = useState({ scope: null, lines: [], error: '' })
  const linesLoading = linesState.scope !== scope
  const storeSensors = value.storeId === 'all' ? sensors : sensors.filter((s) => String(s.store_id) === value.storeId)
  const storeName = (sid) => stores.find((s) => s.id === sid)?.name

  // Same source as the Reports line picker: lines the user may access, latest names.
  useEffect(() => {
    if (!value.storeId) return
    const controller = new AbortController()
    const qp = new URLSearchParams()
    if (value.storeId !== 'all') qp.append('store_id', value.storeId)
    if (value.sensorId !== 'all') qp.append('sensor_id', value.sensorId)
    apiFetch(`/reports/lines?${qp}`, token, { signal: controller.signal })
      .then((data) => setLinesState({ scope, lines: data.lines, error: '' }))
      .catch((err) => { if (err.name !== 'AbortError') setLinesState({ scope, lines: [], error: err.message }) })
    return () => controller.abort()
  }, [token, scope, value.storeId, value.sensorId])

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

      <div>
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted">{t('reports.countingLines')}</span>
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
        <div className="max-h-32 space-y-0.5 overflow-y-auto rounded-lg border border-line p-1.5">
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
    </div>
  )
}

function StandardPeriod({ value, onChange }) {
  const { t } = useTranslation()
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto">
        <SegmentedControl
          options={PERIOD_TYPES.map((p) => ({ value: p, label: t(`reports.${p}`) }))}
          value={value.periodType}
          onChange={(v) => onChange({ periodType: v })}
        />
      </div>
      <PeriodInputs periodType={value.periodType} periodState={value.period}
        onChange={(patch) => onChange({ period: { ...value.period, ...patch } })} />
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

function SideColumn({ id, mode, side, resolved, onChange, lists, common }) {
  const { t } = useTranslation()
  const storeName = (sid) => lists.stores.find((s) => s.id === sid)?.name
  const normal = mode.period === 'eventNormal' && id === 'a'
  return (
    <fieldset className="min-w-0 space-y-4">
      <legend className="mb-4 flex items-center gap-2 text-sm font-semibold text-ink">
        <SideBadge id={id} />
        {t(id === 'a' ? 'comparison.sideA' : 'comparison.sideB')}
        {mode.period === 'eventNormal' && <span className="font-normal text-muted">· {t(normal ? 'comparison.normalPeriod' : 'reports.event')}</span>}
      </legend>

      {mode.scope === 'store' && (
        <ScopeFields value={{ ...side, storeId: resolved.storeId, sensorId: 'all' }} onChange={onChange} storeOnly {...common} />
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
            {lists.lines.map((l) => (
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
    perActiveHour: v(m?.avg_entries_per_active_hour),
    exits: v(m?.exits),
    silentLines: report.lines.length > 1 ? report.lines.filter((l) => l.metrics.readings === 0).map((l) => l.line_name) : [],
  }
}

// B − A with its percentage; wording is neutral (higher/lower), never good/bad.
function Delta({ a, b, points = false, suffix = '' }) {
  const { t } = useTranslation()
  const { diff, pct } = difference(a, b)
  if (diff == null) return <span className="text-faint">–</span>
  if (diff === 0) return <span className="text-muted">{t('comparison.noDifference')}</span>
  const sign = diff > 0 ? '+' : '−'
  return (
    <span className="tabular-nums text-ink">
      <bdi>{sign}{arNum(Math.abs(Math.round(diff * 10) / 10))}{suffix}{points && ` ${t('comparison.points')}`}</bdi>
      {!points && (
        <span className="text-muted"> <bdi>({pct == null ? t('comparison.pctUndefined') : `${sign}${arNum(Math.abs(pct))}%`})</bdi></span>
      )}
      <span className="ms-1.5 text-xs text-muted">{t(diff > 0 ? 'comparison.bHigher' : 'comparison.bLower')}</span>
    </span>
  )
}

function SideSummary({ id, s, label }) {
  const { t } = useTranslation()
  const r = s.report
  const warnings = []
  if (!s.lines) warnings.push(t('comparison.noLines'))
  else if (!s.av.withData) warnings.push(t('comparison.noReadings'))
  else if (s.av.missing) warnings.push(t('comparison.missingDays', { missing: arNum(s.av.missing), days: arNum(s.av.days) }))
  if (s.silentLines.length) warnings.push(t('comparison.silentLines', { names: s.silentLines.join(', ') }))
  if (r.period_status) warnings.push(t('comparison.incomplete'))

  return (
    <div className="min-w-0 rounded-2xl border border-line bg-white p-4" style={{ borderTop: `3px solid ${SIDE_COLOR[id]}` }}>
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

function Card({ title, children, footer, wide = false }) {
  return (
    <div className={`min-w-0 rounded-2xl border border-line bg-white p-4 ${wide ? 'lg:col-span-2' : ''}`}>
      <p className="text-xs font-medium text-muted">{title}</p>
      <div className="mt-3">{children}</div>
      {footer && <div className="mt-3 border-t border-subtle pt-2 text-xs">{footer}</div>}
    </div>
  )
}

// Two bars on one scale, value printed beside each (the B colour is too light to stand alone on white).
function HeadToHead({ title, values, labels, format = fmt, suffix = '' }) {
  const max = Math.max(values.a ?? 0, values.b ?? 0)
  return (
    <Card title={title} footer={<Delta a={values.a} b={values.b} suffix={suffix} />}>
      <div className="space-y-2.5">
        {SIDES.map((id) => (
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

// Hour of day as a heat strip: one row per side, one shared scale, each side's peak outlined.
function HourStrip({ rows, s, labels, perDayNote }) {
  const { t } = useTranslation()
  const max = Math.max(1, ...rows.flatMap((r) => [r.a ?? 0, r.b ?? 0]))
  const cols = { gridTemplateColumns: `2rem repeat(${rows.length}, minmax(0, 1fr))` }
  return (
    <Card
      title={`${t('reports.metrics.peak_hour')} · ${t('reports.timezone')}${perDayNote ? ` · ${t('comparison.perDayWithData')}` : ''}`}
      footer={
        <div className="space-y-1">
          {SIDES.map((id) => (
            <p key={id} className="flex items-center gap-2 text-body">
              <SideBadge id={id} />
              <bdi>{s[id].peak ? `${s[id].peak.label} · ${arNum(s[id].peak.entries)}` : t('reports.noData')}</bdi>
            </p>
          ))}
          <p><span className="me-1 text-muted">{t('comparison.peakEntries')}:</span><Delta a={s.a.peak?.entries} b={s.b.peak?.entries} /></p>
        </div>
      }
    >
      {rows.length ? (
        <div dir="ltr" className="space-y-1">
          {SIDES.map((id) => (
            <div key={id} className="grid items-center gap-[2px]" style={cols} role="img"
              aria-label={`${labels[id]}: ${s[id].peak ? s[id].peak.label : t('reports.noData')}`}>
              <SideBadge id={id} />
              {rows.map((r) => {
                const v = r[id]
                const peak = s[id].peak?.hour === r.hour
                return (
                  <div key={r.hour} title={`${id.toUpperCase()} · ${hourLabel(r.hour)} · ${v == null ? '–' : arNum(v)}`}
                    className={`h-8 rounded-[3px] ${peak ? 'outline-2 outline-offset-1 outline-ink' : ''}`}
                    style={{ background: v ? tint(SIDE_COLOR[id], 0.15 + (0.85 * v) / max) : 'var(--color-subtle)' }} />
                )
              })}
            </div>
          ))}
          <div className="grid gap-[2px] pt-1 text-center font-mono text-[10px] text-muted" style={cols}>
            <span />
            {rows.map((r, i) => <span key={r.hour}>{i % 2 === 0 ? String(r.hour).padStart(2, '0') : ''}</span>)}
          </div>
          <p className="pt-1 text-[11px] text-muted">{t('comparison.heatScale')}</p>
        </div>
      ) : <p className="py-6 text-center text-sm text-faint">{t('reports.noData')}</p>}
    </Card>
  )
}

// 100% bar per side: male vs female / unclassified, 2px gap between segments.
function GenderSplit({ s, labels }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const parts = [['male', MALE_COLOR, 'male', 'malePct'], ['female_unclassified', FEMALE_COLOR, 'female', 'femalePct']]
  return (
    <Card
      title={`${L('male')} / ${L('female_unclassified')}*`}
      footer={<><span className="me-1 text-muted">{t('comparison.femaleShare')}:</span><Delta a={s.a.femalePct} b={s.b.femalePct} points /></>}
    >
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-body">
        {parts.map(([id, color]) => (
          <span key={id} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} />{L(id)}{id === 'female_unclassified' && '*'}</span>
        ))}
      </div>
      <div className="space-y-3">
        {SIDES.map((id) => (
          <div key={id}>
            <div className="flex items-center gap-3">
              <SideBadge id={id} />
              {s[id].has ? (
                <div className="flex h-7 min-w-0 flex-1 gap-[2px]" role="img"
                  aria-label={`${labels[id]}: ${L('male')} ${pctFmt(s[id].malePct)}, ${L('female_unclassified')} ${pctFmt(s[id].femalePct)}`}>
                  {parts.map(([part, color, count, pct]) => s[id][count] > 0 && (
                    <div key={part} className="h-full rounded-[4px]" style={{ width: `${s[id][pct]}%`, background: color }}
                      title={`${L(part)}: ${arNum(s[id][count])} · ${pctFmt(s[id][pct])}`} />
                  ))}
                </div>
              ) : <p className="text-xs text-faint">{t('reports.noData')}</p>}
            </div>
            {s[id].has && (
              <p className="mt-1 flex justify-between gap-3 ps-8 text-xs tabular-nums text-body">
                <bdi>{pctFmt(s[id].malePct)} · {arNum(s[id].male)}</bdi>
                <bdi>{pctFmt(s[id].femalePct)} · {arNum(s[id].female)}</bdi>
              </p>
            )}
          </div>
        ))}
      </div>
    </Card>
  )
}

// One square per day: filled = readings recorded, hollow = none, dashed = not yet happened.
function Coverage({ results, s }) {
  const { t } = useTranslation()
  return (
    <div className="mt-4 space-y-1.5 border-t border-subtle pt-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <span className="font-medium text-body">{t('comparison.dataCoverage')}</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] bg-muted" />{t('comparison.dayWithReadings')}</span>
        <span className="inline-flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-[2px] border border-line-strong bg-white" />{t('comparison.dayNoReadings')}</span>
      </div>
      {SIDES.map((id) => {
        const r = results[id]
        const days = s[id].m?.daily ?? []
        return (
          <div key={id} className="flex items-center gap-3">
            <SideBadge id={id} />
            <div dir="ltr" className="grid min-w-0 flex-1 gap-[2px]" style={{ gridTemplateColumns: `repeat(${Math.max(days.length, 1)}, minmax(0, 1fr))` }}>
              {days.map((d) => {
                const future = r.period_status && d.date > r.today_local
                return (
                  <span key={d.date} title={`${formatDateShort(d.date)} · ${future ? t('comparison.dayFuture') : d.readings ? t('comparison.dayWithReadings') : t('comparison.dayNoReadings')}`}
                    className={`h-3 rounded-[2px] ${future ? 'border border-dashed border-line' : d.readings ? '' : 'border border-line-strong bg-white'}`}
                    style={!future && d.readings ? { background: SIDE_COLOR[id] } : undefined} />
                )
              })}
            </div>
            <span className="w-24 shrink-0 text-end text-[11px] tabular-nums text-muted">
              {s[id].m ? t('comparison.coverage', { n: arNum(s[id].av.withData), days: arNum(s[id].av.days) }) : t('comparison.noLinesShort')}
            </span>
          </div>
        )
      })}
    </div>
  )
}

export function Results({ results }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const { labels } = results
  const s = { a: summarize(results.a), b: summarize(results.b) }
  const series = SIDES.map((id) => ({ key: id, name: `${id.toUpperCase()} · ${labels[id]}`, color: SIDE_COLOR[id] }))
  const sameDates = results.a.start_date === results.b.start_date && results.a.end_date === results.b.end_date
  // A side without lines has no period length; only two measured periods can differ in length.
  const unequal = Boolean(s.a.m && s.b.m) && s.a.av.days !== s.b.av.days

  // Daily: aligned by position (day 1, day 2…) so different ranges line up; gaps = no readings.
  const dayCount = Math.max(s.a.m?.daily.length ?? 0, s.b.m?.daily.length ?? 0)
  const daily = Array.from({ length: dayCount }, (_, i) => ({
    i, a: dayValue(results.a, s.a.m, i), b: dayValue(results.b, s.b.m, i),
    dateA: s.a.m?.daily[i]?.date, dateB: s.b.m?.daily[i]?.date,
  }))
  const dayTip = (i) => {
    const row = daily[i]
    if (!row) return ''
    if (sameDates) return formatDateShort(row.dateA)
    return SIDES.map((id) => `${id.toUpperCase()}: ${row[`date${id.toUpperCase()}`] ? formatDateShort(row[`date${id.toUpperCase()}`]) : '–'}`).join(' · ')
  }

  // Hour of day (Kuwait). Periods of different length compare per day with data.
  const hourValue = (x, h) => {
    if (!x.has) return null
    const v = x.m.hourly[h].entries
    return unequal ? perDay(v, x.av.withData) : v
  }
  const allHours = Array.from({ length: 24 }, (_, h) => ({ hour: h, a: hourValue(s.a, h), b: hourValue(s.b, h) }))
  const activeHours = allHours.filter((r) => r.a || r.b)
  const hourly = activeHours.length ? allHours.slice(activeHours[0].hour, activeHours[activeHours.length - 1].hour + 1) : []

  // Second headline: the chosen hour (Hour vs Hour); for single days the peak hour, since per-day equals the total.
  const { hours } = results
  const second = hours
    ? [t('comparison.selectedHour', { hours: hours.a === hours.b ? hourLabel(hours.a) : `${hourLabel(hours.a)} · ${hourLabel(hours.b)}` }),
      { a: s.a.has ? s.a.m.hourly[hours.a].entries : null, b: s.b.has ? s.b.m.hourly[hours.b].entries : null }]
    : s.a.av.days <= 1 && s.b.av.days <= 1
      ? [t('comparison.peakEntries'), { a: s.a.peak?.entries ?? null, b: s.b.peak?.entries ?? null }]
      : [t('comparison.perDay'), { a: s.a.perDay, b: s.b.perDay }]

  // Only what has no clearer picture stays in the table.
  const rows = [
    [L('avg_entries_per_active_hour'), (x) => fmt(x.perActiveHour), <Delta a={s.a.perActiveHour} b={s.b.perActiveHour} />],
    [`${L('exits')} (${t('comparison.secondary')})`, (x) => fmt(x.exits), <Delta a={s.a.exits} b={s.b.exits} />],
    [L('busiest_day'), (x) => (x.busiest ? `${formatDateShort(x.busiest.date)} · ${arNum(x.busiest.entries)}` : '–'), null],
    [t('reports.countingLines'), (x) => arNum(x.lines), null],
    [t('reports.sensorReadings'), (x) => arNum(x.readings), null],
  ]

  const notes = [
    results.identical && t('comparison.identical'),
    unequal && t('comparison.differentLengths', { a: arNum(s.a.av.days), b: arNum(s.b.av.days) }),
    t('comparison.crossingsNote'),
    `* ${t('reports.femaleNote')}`,
  ].filter(Boolean)

  return (
    <section className="space-y-4" aria-live="polite">
      {results.within && <p className="text-sm text-body">{t('comparison.within', { scope: results.within })}</p>}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {SIDES.map((id) => <SideSummary key={id} id={id} s={s[id]} label={labels[id]} />)}
      </div>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <HeadToHead title={L('entries')} values={{ a: s.a.entries, b: s.b.entries }} labels={labels} />
        <HeadToHead title={second[0]} values={second[1]} labels={labels} />

        {dayCount > 1 && <Panel title={`${L('daily_footfall')} · ${t('reports.timezone')}`} wide>
          {daily.some((r) => r.a != null || r.b != null) ? (
            <>
              <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-body">
                {series.map((x) => (
                  <span key={x.key} className="inline-flex min-w-0 items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: x.color }} /><bdi className="truncate">{x.name}</bdi>
                  </span>
                ))}
              </div>
              <FootfallBars data={daily} xKey="i" series={series} tipFormat={dayTip}
                xFormat={(i) => (sameDates && daily[i]?.dateA ? daily[i].dateA.slice(dayCount <= 31 ? 8 : 5) : arNum(i + 1))} />
              <p className="mt-2 text-[11px] text-muted">
                {t('comparison.gapsNote')}{!sameDates && ` ${t('comparison.alignedByDay')}`}
              </p>
            </>
          ) : <p className="py-8 text-center text-sm text-faint">{t('reports.noData')}</p>}
          <Coverage results={results} s={s} />
        </Panel>}

        <HourStrip rows={hourly} s={s} labels={labels} perDayNote={unequal} />
        <GenderSplit s={s} labels={labels} />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-line bg-white">
        <table className="min-w-full text-sm">
          <caption className="sr-only">{t('comparison.tableCaption')}</caption>
          <thead className="bg-subtle text-[11px] uppercase tracking-[0.1em] text-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 text-start font-semibold">{t('comparison.metric')}</th>
              {SIDES.map((id) => (
                <th key={id} scope="col" className="max-w-[14rem] px-4 py-2.5 text-end font-semibold">
                  <span className="inline-flex max-w-full items-center gap-1.5 normal-case tracking-normal">
                    <SideBadge id={id} /><bdi className="truncate">{labels[id]}</bdi>
                  </span>
                </th>
              ))}
              <th scope="col" className="px-4 py-2.5 text-end font-semibold">{t('comparison.difference')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {rows.map(([label, value, delta]) => (
              <tr key={label}>
                <th scope="row" className="px-4 py-2.5 text-start font-normal text-body">{label}</th>
                {SIDES.map((id) => <td key={id} className="whitespace-nowrap px-4 py-2.5 text-end tabular-nums text-ink"><bdi>{value(s[id])}</bdi></td>)}
                <td className="whitespace-nowrap px-4 py-2.5 text-end">{delta ?? <span className="text-faint">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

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
  // Same rule as footfall: female / unclassified = visits − male.
  const gender = Object.fromEntries(SIDES.map((id) => {
    const r = z[id], visits = r?.visitors ?? 0, male = r?.visitors_male ?? 0
    return [id, { has: visits > 0, male, female: visits - male, malePct: pct1(male, visits), femalePct: pct1(visits - male, visits) }]
  }))
  const period = results.start === results.end
    ? formatDateShort(results.start) : `${formatDateShort(results.start)} – ${formatDateShort(results.end)}`
  const notes = [
    results.identical && t('comparison.identical'),
    A('regionAnalyticsDesc'), A('zoneVisitsDef'), A('peakOccupancyDef'), `* ${t('reports.femaleNote')}`,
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
        <GenderSplit s={gender} labels={labels} />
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

  const resolved = { a: resolveSide(form, 'a', lists), b: resolveSide(form, 'b', lists) }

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
    const problem = SIDES.map(validate).find(Boolean)
    if (problem) {
      setState({ loading: false, results: null, error: problem })
      return
    }
    const bodies = { a: requestBody(resolved.a), b: requestBody(resolved.b) }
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
          },
        })
        return
      }
      const [a, b] = await Promise.all(SIDES.map((id) =>
        apiPost('/reports/preview', token, bodies[id], { signal: controller.signal })
          .catch((err) => { err.side = id; throw err })))
      const hourA = resolved.a.hour ?? resolved.b.hour, hourB = resolved.b.hour ?? resolved.a.hour
      setState({
        loading: false, error: '',
        results: {
          a, b,
          labels: { a: sideLabel('a'), b: sideLabel('b') },
          within: mode.scope === 'shared' ? scopeText(resolved.a) : null,
          hours: hourA == null ? null : { a: hourA, b: hourB },
          identical: JSON.stringify(bodies.a) === JSON.stringify(bodies.b),
        },
      })
    } catch (err) {
      if (err.name !== 'AbortError') {
        const prefix = err.side ? `${t(err.side === 'a' ? 'comparison.sideA' : 'comparison.sideB')}: ` : ''
        setState({ loading: false, results: null, error: prefix + (err.message || t('comparison.failed')) })
      }
    }
  }

  const common = { token, stores, sensors, storesLoading, sensorsLoading }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-medium leading-9 sm:text-[32px] sm:leading-10 text-ink">{t('comparison.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t(`comparison.modeHelp.${form.mode}`)}</p>
        </div>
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
      </header>

      {mode.unavailable ? (
        <section className="card flex items-start gap-3">
          <Info size={18} strokeWidth={1.5} className="mt-0.5 shrink-0 text-blue" aria-hidden="true" />
          <div className="space-y-2 text-sm text-body">
            <p className="font-medium text-ink">{t(`comparison.unavailable.${form.mode}.title`)}</p>
            <p>{t(`comparison.unavailable.${form.mode}.body`)}</p>
          </div>
        </section>
      ) : (
        <section className="card">
          {(mode.scope === 'shared' || mode.period === 'shared') && (
            <div className="mb-6 border-b border-subtle pb-6">
              <p className="mb-3 text-xs font-semibold text-muted">
                {t(mode.scope === 'shared' ? 'comparison.sharedScope' : 'comparison.sharedPeriod')}
              </p>
              <div className="max-w-3xl">
                {mode.scope === 'shared'
                  ? <ScopeFields value={form.shared} onChange={updateShared} {...common} />
                  : <StandardPeriod value={form.shared} onChange={updateShared} />}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-x-8 gap-y-6 lg:grid-cols-2">
            {SIDES.map((id) => (
              <div key={id} className={`min-w-0 ${id === 'b' ? 'border-t border-subtle pt-6 lg:border-t-0 lg:border-s lg:ps-8 lg:pt-0' : ''}`}>
                <SideColumn id={id} mode={mode} side={form[id]} resolved={resolved[id]} onChange={updateSide(id)} lists={lists} common={common} />
              </div>
            ))}
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-subtle pt-5">
            <button type="button" onClick={handleCompare} disabled={state.loading || !token} className="btn-primary h-10">
              {state.loading ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <GitCompareArrows size={16} strokeWidth={1.5} aria-hidden="true" />}
              {state.loading ? t('comparison.comparing') : t('comparison.compare')}
            </button>
            <button type="button" onClick={() => setForm((prev) => ({ ...prev, a: prev.b, b: prev.a }))} className="btn-secondary h-10">
              <ArrowLeftRight size={16} strokeWidth={1.5} aria-hidden="true" />
              {t('comparison.swap')}
            </button>
            <p className="text-xs text-muted">{t('comparison.formula')}</p>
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
        ? (state.results.kind === 'zone' ? <ZoneResults results={state.results} /> : <Results results={state.results} />)
        : !state.loading && <p className="text-sm text-muted">{t('comparison.empty')}</p>)}
    </div>
  )
}
