import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowDownToLine,
  CalendarDays,
  ChevronDown,
  FileText,
  Loader2,
  Mail,
  Pencil,
  Plus,
  Sparkles,
  TableProperties,
  X,
} from 'lucide-react'
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { useTranslation } from 'react-i18next'
import { apiFetch, apiPost, trackActivity } from '../api'
import useSavedEvents from '../hooks/useSavedEvents'
import { arNum } from '../utils/arNum'
import useStores from '../hooks/useStores'
import useSensors from '../hooks/useSensors'
import { COMPARE_COLOR, ENTRY_COLOR, EXIT_COLOR, FEMALE_COLOR, MALE_COLOR, X_AXIS_H, formatDateShort, xAxisLabel, yAxisLabel } from '../components/analytics/analyticsHelpers'
import { addDays, initialPeriodState, kuwaitToday, resolvePeriod } from '../utils/periods'
import { lineKeyOf, toLineKeys } from '../utils/compare'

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
  { groupKey: 'metricGroupFootfall',  metrics: ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall', 'weekly_footfall', 'traffic_distribution'] },
  { groupKey: 'metricDemographics',   metrics: ['male', 'female_unclassified', 'group_arrivals' /* Age hidden: , 'age_distribution' */] },
  { groupKey: 'metricGroupSecondary', metrics: ['exits', 'avg_entries_per_active_hour', 'in_vs_out', 'period_comparison'] },
]
export const ALL_METRIC_IDS = METRIC_GROUPS.flatMap((g) => g.metrics)
export const DEFAULT_METRICS = ['entries', 'peak_hour', 'busiest_day', 'hourly_footfall', 'daily_footfall', 'male', 'female_unclassified']

// ─── Static fallback rows (kept intact) ────────────────────────────────────
// ─── Helpers ────────────────────────────────────────────────────────────────
// Kuwait calendar day; toISOString() gave the UTC day (wrong 00:00–03:00 Kuwait).
const today = () => kuwaitToday()

function formatDateTime(value) {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(value))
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

const COLORS = { entries: ENTRY_COLOR, exits: EXIT_COLOR, blue: MALE_COLOR, female: FEMALE_COLOR, purple: MALE_COLOR, teal: ENTRY_COLOR, previous: COMPARE_COLOR }
const AGE_BUCKETS = ['4–12', '13–18', '19–27', '28–35', '36–45', '46–55', '55+', 'Unknown']

const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #E7E2D8',
  boxShadow: '0 4px 12px rgba(23,38,60,0.08)',
  fontSize: 13,
  fontFamily: 'Geist, Inter, Arial, sans-serif',
}

// ─── Sub-components ──────────────────────────────────────────────────────────

export function SegmentedControl({ options, value, onChange }) {
  return (
    // Phones: an even grid (every option visible, no hidden sideways scroll); sm+: one inline row.
    <div className={`grid ${options.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} rounded-lg border border-line bg-subtle p-0.5 sm:inline-flex sm:max-w-full sm:overflow-x-auto`}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          onClick={() => onChange(opt.value)}
          aria-pressed={value === opt.value}
          className={`shrink-0 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors sm:py-1.5 ${
            value === opt.value
              ? 'bg-white text-ink shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
              : 'text-muted hover:text-body'
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}

export function FieldRow({ label, children }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {children}
    </label>
  )
}

const inputCls = 'h-10 rounded-lg border border-line bg-white px-3 text-base sm:h-9 sm:text-sm text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink/10 disabled:bg-subtle disabled:text-faint disabled:cursor-not-allowed'
const selectCls = inputCls + ' w-full appearance-none pe-8'

export function SelectWrapper({ value, onChange, disabled, children }) {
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
      <ChevronDown size={14} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted" />
    </div>
  )
}

// Period date inputs ─────────────────────────────────────────────────────────

export function PeriodInputs({ periodType, periodState, onChange }) {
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
    <div className="grid grid-cols-2 gap-3">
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
    <div className="grid grid-cols-2 gap-3">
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
    <div className="grid grid-cols-2 gap-3">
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

// onGroup(ids, on) is optional: when given, each group gets its own select/clear toggle.
export function MetricSelector({ selected, onToggle, onGroup }) {
  const { t } = useTranslation()
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      {METRIC_GROUPS.map((group) => {
        const title = t(`reports.${group.groupKey}`)
        const count = group.metrics.filter((id) => selected.has(id)).length
        const all = count === group.metrics.length
        return (
          <div key={group.groupKey} role="group" aria-label={title} className="rounded-xl bg-subtle p-1.5">
            <div className="flex items-center gap-2 px-2 pb-1 pt-1.5">
              <span className="text-sm font-semibold text-ink">{title}</span>
              <span className="text-xs tabular-nums text-muted">{arNum(count)}/{arNum(group.metrics.length)}</span>
              {onGroup && (
                <button type="button" onClick={() => onGroup(group.metrics, !all)}
                  className="ms-auto text-xs font-medium text-blue hover:underline">
                  {t(all ? 'reports.clearAll' : 'reports.selectAll')}
                </button>
              )}
            </div>
            <div className="space-y-px">
              {group.metrics.map((id) => (
                <CheckRow key={id} checked={selected.has(id)} onChange={() => onToggle(id)}>{t(`reports.metrics.${id}`)}</CheckRow>
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// Report builder layout ───────────────────────────────────────────────────────

// One step of the report builder: numbered circle + connector rail on the start side, content on the other.
// The rail column stretches over the content's bottom margin, so the connector reaches the next circle.
function Step({ n, title, desc, actions, last, children }) {
  return (
    <section aria-labelledby={`step-${n}`} className="grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 sm:gap-x-6">
      <div className="flex flex-col items-center">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy text-xs font-semibold tabular-nums text-white ring-4 ring-gold-soft">{arNum(n)}</span>
        {!last && <span aria-hidden="true" className="mt-2 w-px flex-1 bg-gold-line" />}
      </div>
      <div className={last ? '' : 'mb-7 border-b border-line/70 pb-8'}>
        <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <h2 id={`step-${n}`} className="text-[15px] font-semibold text-ink">{title}</h2>
            <p className="text-xs text-muted">{desc}</p>
          </div>
          {actions}
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </section>
  )
}

function AllNone({ onAll, onClear, allDisabled, clearDisabled }) {
  const { t } = useTranslation()
  return (
    <div className="flex gap-3 text-xs">
      <button type="button" onClick={onAll} disabled={allDisabled} className="py-1 font-medium text-blue hover:underline disabled:opacity-40">{t('reports.selectAll')}</button>
      <button type="button" onClick={onClear} disabled={clearDisabled} className="py-1 font-medium text-muted hover:underline disabled:opacity-40">{t('reports.clearAll')}</button>
    </div>
  )
}

// Selectable row for lines, zones and metrics; sits on a bg-subtle well, selected rows lift to white.
function CheckRow({ checked, onChange, meta, children }) {
  return (
    <label className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm transition-colors ${
      checked ? 'bg-white font-medium text-ink shadow-[0_1px_2px_rgba(23,38,60,0.08)]' : 'text-body hover:bg-white/60'}`}>
      <input type="checkbox" checked={checked} onChange={onChange} className="h-4 w-4 shrink-0 accent-navy" />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {meta && <span className="max-w-[45%] shrink-0 truncate text-xs font-normal text-faint">{meta}</span>}
    </label>
  )
}

// Event selector ──────────────────────────────────────────────────────────────

const isSavedId = (id) => String(id).startsWith('saved:')
export const eventRange = (start, end) => (!start ? '' : start === end ? formatDateShort(start) : `${formatDateShort(start)} – ${formatDateShort(end)}`)

// Event list with each event's dates; saved events can be deleted from the list when onDelete is given.
// A custom listbox because a native <select> cannot hold a delete button per option.
function EventDropdown({ value, onChange, savedEvents, onDelete }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const presets = FESTIVAL_EVENTS.filter((e) => e.id !== 'custom').map((e) => ({ value: e.id, name: e.name, start: e.startDate, end: e.endDate }))
  const saved = savedEvents.map((e) => ({ value: `saved:${e.id}`, name: e.name, start: e.start_date, end: e.end_date, event: e }))
  const custom = { value: 'custom', name: FESTIVAL_EVENTS.find((e) => e.id === 'custom').name }
  const current = [...presets, ...saved, custom].find((o) => o.value === value) ?? custom
  const pick = (v) => { onChange(v); setOpen(false) }

  const row = (o) => (
    <div key={o.value} role="option" aria-selected={o.value === value}
      className={`flex items-center gap-1 rounded-md ${o.value === value ? 'bg-subtle' : 'hover:bg-subtle'}`}>
      <button type="button" onClick={() => pick(o.value)} className="flex min-w-0 flex-1 flex-col items-start px-2.5 py-1.5 text-start">
        <span className="truncate text-sm text-ink">{o.name}</span>
        {o.start && <span className="text-xs text-faint"><bdi>{eventRange(o.start, o.end)}</bdi></span>}
      </button>
      {onDelete && o.event && (
        <button type="button" onClick={() => { setOpen(false); onDelete(o.event) }}
          aria-label={t('reports.deleteEventLabel', { name: o.name })} title={t('reports.deleteEventLabel', { name: o.name })}
          className="me-1 rounded p-1.5 text-faint hover:bg-red-50 hover:text-red-700 focus-visible:outline-2 focus-visible:outline-blue">
          <X size={14} />
        </button>
      )}
    </div>
  )

  return (
    <div ref={ref} className="relative min-w-0 flex-1">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-haspopup="listbox" aria-expanded={open}
        className={`${selectCls} flex items-center gap-2 text-start`}>
        <span className="min-w-0 flex-1 truncate">
          {current.name}
          {current.start && <span className="ms-2 text-xs text-faint"><bdi>{eventRange(current.start, current.end)}</bdi></span>}
        </span>
        <ChevronDown size={14} className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-muted" />
      </button>
      {open && (
        <div role="listbox" className="absolute z-20 mt-1 max-h-80 w-full overflow-y-auto rounded-lg border border-line bg-white p-1 shadow-[0_8px_24px_rgba(23,38,60,0.12)]">
          {saved.length > 0 && (
            <>
              <p className="px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-faint">{t('reports.savedEvents')}</p>
              {saved.map(row)}
              <div className="my-1 border-t border-subtle" />
            </>
          )}
          {presets.map(row)}
          <div className="my-1 border-t border-subtle" />
          {row(custom)}
        </div>
      )}
    </div>
  )
}

// In-page confirmation (native <dialog>: backdrop, Escape and focus trap come built in).
// danger=false: neutral styling for non-destructive confirmations (e.g. language switch).
export function ConfirmDialog({ open, title, message, confirmLabel, onConfirm, onCancel, busy, danger = true }) {
  const { t } = useTranslation()
  const ref = useRef(null)
  const titleId = useId()  // several dialogs can be mounted at once
  useEffect(() => {
    const d = ref.current
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} onClose={onCancel} aria-labelledby={titleId}
      className="m-auto w-[min(92vw,420px)] rounded-2xl border border-line bg-white p-0 text-ink shadow-[0_16px_48px_rgba(23,38,60,0.2)] backdrop:bg-ink/40">
      <div className="flex gap-3 p-5">
        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${danger ? 'bg-red-50 text-red-700' : 'bg-subtle text-navy'}`}><AlertCircle size={18} /></span>
        <div className="min-w-0">
          <h2 id={titleId} className="text-base font-semibold text-ink">{title}</h2>
          <p className="mt-1 break-words text-sm text-body">{message}</p>
        </div>
      </div>
      <div className="flex justify-end gap-2 border-t border-subtle px-5 py-3">
        <button type="button" onClick={onCancel} disabled={busy} autoFocus
          className="rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-body hover:bg-subtle disabled:opacity-50">
          {t('common.cancel')}
        </button>
        <button type="button" onClick={onConfirm} disabled={busy}
          className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-sm font-medium text-white disabled:opacity-60 ${danger ? 'bg-red-700 hover:bg-red-800' : 'bg-navy hover:bg-navy-hover'}`}>
          {busy && <Loader2 size={14} className="animate-spin" />}{confirmLabel}
        </button>
      </div>
    </dialog>
  )
}

export function EventEditor({ mode, initial, onSave, onCancel, busy }) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState(initial)
  const valid = Boolean(draft.name.trim() && draft.start && draft.end && draft.start <= draft.end)
  return (
    <div className="space-y-3 rounded-lg border border-line bg-subtle p-3">
      <p className="text-xs font-semibold text-ink">{t(mode === 'edit' ? 'reports.editEvent' : 'reports.newEvent')}</p>
      <FieldRow label={t('reports.eventName')}>
        <input type="text" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          placeholder={t('reports.eventNamePlaceholder')} maxLength={120} className={inputCls} autoFocus />
      </FieldRow>
      <div className="grid grid-cols-2 gap-3">
        <FieldRow label={t('reports.startDate')}>
          <input type="date" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} className={inputCls} />
        </FieldRow>
        <FieldRow label={t('reports.endDate')}>
          <input type="date" value={draft.end} min={draft.start} onChange={(e) => setDraft({ ...draft, end: e.target.value })} className={inputCls} />
        </FieldRow>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => onSave({ name: draft.name.trim(), start_date: draft.start, end_date: draft.end })}
          disabled={busy || !valid} title={valid ? undefined : t('reports.eventNeedsNameDates')}
          className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-medium text-white hover:bg-navy-hover disabled:cursor-not-allowed disabled:opacity-50">
          {busy && <Loader2 size={13} className="animate-spin" />}
          {t(mode === 'edit' ? 'reports.saveChanges' : 'reports.saveEvent')}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}
          className="rounded-full border border-line bg-white px-4 py-2 text-xs font-medium text-body hover:bg-subtle disabled:opacity-50">
          {t('common.cancel')}
        </button>
      </div>
    </div>
  )
}

// savedEvents shows saved events; onDeleteEvent / onCreateClick / editor (Reports only) add management.
export function EventSelector({
  eventId, eventDates, customName, onEventChange, onDatesChange, onCustomNameChange,
  savedEvents = [], onDeleteEvent, onCreateClick, editor, onEditorSave, onEditorCancel, eventBusy = false, eventMessage = '',
}) {
  const { t } = useTranslation()
  const event = FESTIVAL_EVENTS.find((e) => e.id === eventId)

  return (
    <div className="space-y-4">
      <FieldRow label={t('reports.event')}>
        <div className="flex items-center gap-2">
          <EventDropdown value={eventId} onChange={onEventChange} savedEvents={savedEvents} onDelete={onDeleteEvent} />
          {onCreateClick && (
            <button type="button" onClick={onCreateClick} disabled={eventBusy}
              aria-label={t('reports.createEvent')} title={t('reports.createEvent')}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-white text-ink hover:bg-subtle disabled:opacity-50 sm:h-9 sm:w-9">
              <Plus size={16} />
            </button>
          )}
        </div>
      </FieldRow>

      {editor ? (
        <EventEditor key={`${editor.mode}:${editor.id ?? ''}`} mode={editor.mode} initial={editor.initial}
          onSave={onEditorSave} onCancel={onEditorCancel} busy={eventBusy} />
      ) : isSavedId(eventId) ? (
        <p className="flex items-center gap-2 text-sm text-body">
          <CalendarDays size={15} className="text-muted" aria-hidden="true" />
          <bdi>{eventRange(eventDates.start, eventDates.end)}</bdi>
        </p>
      ) : (
        <>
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

          <div className="grid grid-cols-2 gap-3">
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
            <p className="text-xs text-muted">
              {t('reports.presetDatesNote')}
            </p>
          )}
        </>
      )}
      {eventMessage && <p role="status" className="text-xs text-muted">{eventMessage}</p>}
    </div>
  )
}

// Report preview ──────────────────────────────────────────────────────────────

const num = (v) => (v == null ? '–' : arNum(v))
const pct = (v) => (v == null ? '–' : `${arNum(v)}%`)
const growth = (v) => (v == null ? '–' : `${v > 0 ? '+' : ''}${arNum(v)}%`)
// Period comparison is shown only like-for-like: complete period, previous data and a growth figure.
const comparable = (r, m) => m.previous?.readings > 0 && !r.period_status && m.previous.entries_growth_pct != null

export function Panel({ title, wide, children }) {
  return (
    <div className={`rounded-2xl border border-line bg-white p-4 ${wide ? 'lg:col-span-2' : ''}`}>
      <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{title}</p>
      {children}
    </div>
  )
}

export function HBar({ label, value, max, color, pct: pctLabel }) {
  const w = max ? (100 * value) / max : 0
  if (pctLabel != null) {
    // Label sits inside the fill at its end; too-narrow fills put it just past the end instead.
    const inside = w >= 18
    const tag = <bdi className={`whitespace-nowrap text-sm font-bold tabular-nums ${inside ? 'text-white' : 'ms-2 text-ink'}`}>{pctLabel}</bdi>
    return (
      <div className="mb-3 flex items-center gap-3 text-sm">
        <span className="w-24 shrink-0 truncate text-body sm:w-36"><bdi>{label}</bdi></span>
        <div className="flex h-8 flex-1 items-center overflow-hidden rounded-full bg-subtle">
          <div className={`flex h-full items-center justify-end rounded-full ${inside ? 'px-3' : ''}`} style={{ width: `${w}%`, background: color }}>{inside && tag}</div>
          {!inside && tag}
        </div>
        <span className="w-16 shrink-0 text-end tabular-nums text-ink sm:w-20"><bdi>{num(value)}</bdi></span>
      </div>
    )
  }
  return (
    <div className="mb-2 flex items-center gap-3 text-sm">
      <span className="w-24 shrink-0 truncate text-body sm:w-36"><bdi>{label}</bdi></span>
      <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full" style={{ width: `${max ? (100 * value) / max : 0}%`, background: color }} />
      </div>
      <span className="w-20 shrink-0 text-end tabular-nums text-ink sm:w-28"><bdi>{num(value)}</bdi></span>
    </div>
  )
}

// series: [{ key, name, color }]; the default is the single People In series used by reports.
export function FootfallBars({ data, xKey, xFormat, tipFormat, xLabel, yLabel, series = [{ key: 'entries', color: COLORS.blue }] }) {
  const multi = series.length > 1
  return (
    <div className="h-[240px] w-full" dir="ltr">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 20, right: 8, left: 0, bottom: 4 }} barGap={2}>
          <CartesianGrid stroke="#FAF8F3" vertical={false} />
          <XAxis dataKey={xKey} tickFormatter={xFormat} minTickGap={6} tickLine={false} axisLine={false} tick={{ fill: '#788394', fontSize: 11 }} height={X_AXIS_H} label={xAxisLabel(xLabel)} />
          <YAxis tickLine={false} axisLine={false} tick={{ fill: '#788394', fontSize: 11 }} width={56} allowDecimals={false} tickFormatter={arNum} label={yAxisLabel(yLabel)} />
          <Tooltip contentStyle={tooltipStyle} formatter={(v, name) => (multi ? [v == null ? '–' : arNum(v), name] : [arNum(v)])} labelFormatter={tipFormat} />
          {series.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={multi ? 18 : 36}><LabelList position="top" formatter={(v) => (v ? arNum(v) : '')} fill="#253247" fontSize={10} fontWeight={600} /></Bar>
          ))}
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
  if ('previous' in m && comparable(r, m)) {
    cards.push([L('period_comparison'), growth(m.previous.entries_growth_pct), `${t('reports.previous')}: ${num(m.previous.entries)}`, COLORS.purple])
  }
  if (!cards.length) return null
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {cards.map(([label, value, sub, color]) => (
        <div key={label} className="rounded-2xl border border-line bg-white p-4" style={{ borderTop: `3px solid ${color}` }}>
          <p className="text-xs font-medium text-muted">{label}</p>
          <p className="mt-2 text-2xl font-semibold tabular-nums tracking-tight text-ink"><bdi>{value}</bdi></p>
          {sub && <p className="mt-1 text-[11px] text-faint">{sub}</p>}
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
    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      {'hourly' in m && (
        <Panel title={`${L('hourly_footfall')} · ${t('reports.timezone')}`}>
          {hours.length ? <FootfallBars data={hours} xKey="hour" xFormat={(h) => String(h).padStart(2, '0')}
              xLabel={t('axis.hourKuwait')} yLabel={L('entries')}
              tipFormat={(h) => `${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`} />
            : <p className="py-8 text-center text-sm text-faint">{t('reports.noData')}</p>}
        </Panel>
      )}
      {('male' in m || 'female_unclassified' in m) && (
        <Panel title={[('male' in m) && L('male'), ('female_unclassified' in m) && L('female_unclassified')].filter(Boolean).join(' / ')}>
          <div className="mb-2 text-end text-xs font-medium text-faint">{t('reports.numberOfVisitors')}</div>
          {'male' in m && <HBar label={L('male')} value={m.male} max={m.male + (m.female_unclassified ?? 0)} color={COLORS.blue} pct={pct(m.male_pct)} />}
          {'female_unclassified' in m && <HBar label={L('female_unclassified')} value={m.female_unclassified} max={(m.male ?? 0) + m.female_unclassified} color={COLORS.female} pct={pct(m.female_unclassified_pct)} />}
          {'male' in m && 'female_unclassified' in m && (
            <div className="mt-1 flex items-center justify-between border-t border-subtle pt-3 text-sm font-semibold text-ink">
              <span>{t('reports.totalVisitors')}</span>
              <bdi className="tabular-nums">{num(m.male + m.female_unclassified)}</bdi>
            </div>
          )}
        </Panel>
      )}
      {'daily' in m && (
        <Panel title={`${L('daily_footfall')} · ${t('reports.timezone')}`} wide>
          <FootfallBars data={r.period_status ? m.daily.filter((d) => d.date <= r.today_local) : m.daily} xKey="date" xFormat={(d) => String(d).slice(m.daily.length <= 31 ? 8 : 5)} tipFormat={formatDateShort}
            xLabel={t('axis.date')} yLabel={L('entries')} />
        </Panel>
      )}
      {'exits' in m && 'entries' in m && (
        <Panel title={L('in_vs_out')}>
          <HBar label={L('entries')} value={m.entries} max={Math.max(m.entries, m.exits)} color={COLORS.entries} />
          <HBar label={L('exits')} value={m.exits} max={Math.max(m.entries, m.exits)} color={COLORS.exits} />
        </Panel>
      )}
      {'previous' in m && comparable(r, m) && (
        <Panel title={L('period_comparison')}>
          <HBar label={t('reports.current')} value={m.entries} max={Math.max(m.entries, m.previous.entries)} color={COLORS.purple} />
          <HBar label={t('reports.previous')} value={m.previous.entries} max={Math.max(m.entries, m.previous.entries)} color={COLORS.previous} />
          <p className="text-xs text-muted">{t('reports.change')}: <span className="font-semibold text-ink">{growth(m.previous.entries_growth_pct)}</span></p>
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
            <thead><tr className="text-[11px] uppercase tracking-[0.1em] text-muted">
              <th className="py-1.5 text-start font-semibold">{t('reports.week')}</th>
              <th className="py-1.5 text-end font-semibold">{L('entries')}</th>
              <th className="py-1.5 text-end font-semibold">{t('reports.days')}</th>
            </tr></thead>
            <tbody className="divide-y divide-subtle">
              {m.weekly.map((w) => (
                <tr key={w.week_start}>
                  <td className="py-1.5">{eventRange(w.week_start, addDays(w.week_start, w.days_in_period - 1))}</td>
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

const zoneKeyOf = (z) => `${z.sensor_id}:${z.region_uuid}`

// Zone visits are dwell sessions and occupancy is people-at-once: shown apart from line footfall, never summed into it.
function ZonePreview({ zones }) {
  const { t } = useTranslation()
  const dur = (s) => (s == null ? '–' : s >= 60 ? `${arNum(Math.floor(s / 60))}m ${arNum(s % 60)}s` : `${arNum(s)}s`)
  const at = (iso) => (iso ? `${formatDateShort(iso.slice(0, 10))} ${iso.slice(11, 16)}` : '–')
  return (
    <section className="space-y-3">
      <div className="rounded-xl border border-line bg-subtle px-4 py-3 text-sm text-body">
        <span className="font-semibold text-ink">{t('reports.zoneAnalysis')}.</span> {t('reports.zoneNote')}
      </div>
      <div className="overflow-x-auto rounded-2xl border border-line">
        <table className="min-w-full text-sm">
          <thead className="bg-subtle text-[11px] uppercase tracking-[0.1em] text-muted">
            <tr>
              <th className="px-4 py-2.5 text-start font-semibold">{t('reports.zoneCol')}</th>
              <th className="px-4 py-2.5 text-start font-semibold">{t('common.sensor')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.zoneVisits')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.avgDailyZoneVisits')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.peakOccupancy')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.peakOccupancyAt')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.busiestZoneHour')}</th>
              <th className="px-4 py-2.5 text-end font-semibold">{t('reports.avgDwell')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-subtle">
            {zones.map((z) => {
              const m = z.metrics
              return (
                <tr key={zoneKeyOf(z)}>
                  <td className="px-4 py-2.5 font-medium text-ink">{z.region_name}</td>
                  <td className="px-4 py-2.5 text-muted">{z.sensor_name}</td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{num(m.visits)}</td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{num(m.avg_daily_visits)}</td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{num(m.peak_occupancy)}</td>
                  <td className="px-4 py-2.5 text-end"><bdi>{at(m.peak_occupancy_at)}</bdi></td>
                  <td className="px-4 py-2.5 text-end"><bdi>{m.busiest_hour?.label ?? '–'}</bdi></td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{dur(m.avg_dwell_s)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">{t('reports.avgOccupancyNa')}</p>
    </section>
  )
}

function ReportPreview({ result, onClearReport }) {
  const { t } = useTranslation()
  const L = (id) => t(`reports.metrics.${id}`)
  const { lines, combined } = result
  const stores = [...new Set(lines.map((l) => l.store_name))].join(', ')
  return (
    <div className="space-y-5 rounded-[20px] border border-blue/20 bg-white p-5 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Sparkles size={16} className="text-blue" />
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-blue">{t('reports.previewTitle')}</p>
          </div>
          <h2 className="mt-1.5 break-words text-xl font-semibold tracking-[-0.03em] text-ink">{result.report_name}</h2>
          <p className="mt-1 text-sm text-muted">
            {formatDateShort(result.start_date)} – {formatDateShort(result.end_date)}
            {stores && ` · ${stores}`}
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
            {result.period_status && (
              <span className="rounded border border-blue px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-blue">
                {t(result.period_status === 'month_to_date' ? 'reports.monthToDate' : 'reports.periodToDate')}
              </span>
            )}
          </p>
        </div>
        <button type="button" onClick={onClearReport}
          className="shrink-0 rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:border-line hover:text-body">
          {t('reports.clear')}
        </button>
      </div>

      <div className="rounded-2xl border border-line bg-subtle p-4">
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{t('reports.insights')}</p>
        <ul className="list-disc space-y-1 ps-5 text-sm text-ink">
          {result.insights.map((s) => <li key={s}>{s}</li>)}
        </ul>
      </div>

      {combined && (
        <section className="space-y-3">
          <div className="overflow-x-auto rounded-2xl border border-line">
            <table className="min-w-full text-sm">
              <thead className="bg-subtle text-[11px] uppercase tracking-[0.1em] text-muted">
                <tr>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('reports.lineSection')}</th>
                  <th className="px-4 py-2.5 text-start font-semibold">{t('common.sensor')}</th>
                  {'entries' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('entries')}</th>}
                  {'exits' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('exits')}</th>}
                  {'peak_hour' in combined.metrics && <th className="px-4 py-2.5 text-end font-semibold">{L('peak_hour')}</th>}
                  <th className="px-4 py-2.5 text-end font-semibold">{t('reports.sensorReadings')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle">
                {[...lines, { line_uuid: 'combined', line_name: t('reports.combinedLabel'), sensor_name: '–', metrics: combined.metrics }].map((l) => (
                  <tr key={`${l.sensor_id}:${l.line_uuid}`} className={l.line_uuid === 'combined' ? 'bg-blue-soft font-semibold' : ''}>
                    <td className="px-4 py-2.5">{l.line_name}</td>
                    <td className="px-4 py-2.5 text-muted">{l.sensor_name}</td>
                    {'entries' in combined.metrics && <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.entries)}</td>}
                    {'exits' in combined.metrics && <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.exits)}</td>}
                    {'peak_hour' in combined.metrics && <td className="px-4 py-2.5 text-end"><bdi>{l.metrics.peak_hour?.label ?? '–'}</bdi></td>}
                    <td className="px-4 py-2.5 text-end tabular-nums">{num(l.metrics.readings)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details open className="rounded-2xl border border-blue-line p-4">
            <summary className="cursor-pointer text-sm font-semibold text-navy">{t('reports.combinedLabel')}</summary>
            <div className="mt-4 space-y-3"><KpiCards m={combined.metrics} r={result} /><MetricPanels m={combined.metrics} r={result} /></div>
          </details>
        </section>
      )}

      {result.zones?.length > 0 && <ZonePreview zones={result.zones} />}

      {lines.map((l, i) => (
        <details key={`${l.sensor_id}:${l.line_uuid}`} open className="rounded-2xl border border-line p-4" style={{ borderInlineStart: `4px solid ${COLORS.blue}` }}>
          <summary className="cursor-pointer">
            <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{t('reports.lineSection')} <bdi>{i + 1}/{lines.length}</bdi></span>
            <span className="ms-2 text-base font-semibold text-ink">{l.line_name}</span>
            <span className="ms-2 text-xs text-faint">{l.sensor_name} · {l.store_name}</span>
          </summary>
          <div className="mt-4 space-y-3"><KpiCards m={l.metrics} r={result} /><MetricPanels m={l.metrics} r={result} /></div>
        </details>
      ))}
    </div>
  )
}

// ─── Main component ──────────────────────────────────────────────────────────

// initialEvent: a saved event to open with (from the Events page).
export default function Reports({ token, initialEvent = null }) {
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
  const [selectedLines, setSelectedLines] = useState(new Set()) // lineKeyOf() values; empty = all in scope
  const [reportName, setReportName] = useState('')
  // Zones are opt-in (empty = no zone section); a zone is (sensor_id, region_uuid).
  const [zonesState, setZonesState] = useState({ scope: null, zones: [], error: '' })
  const zones = zonesState.zones
  const zonesLoading = Boolean(token) && zonesState.scope !== linesScope
  const [selectedZones, setSelectedZones] = useState(new Set())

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

  // Zones the user can access within the store / sensor scope
  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    const qp = new URLSearchParams()
    if (selectedStoreId !== 'all') qp.append('store_id', selectedStoreId)
    if (selectedSensorId !== 'all') qp.append('sensor_id', selectedSensorId)
    const scope = `${selectedStoreId}|${selectedSensorId}`
    apiFetch(`/reports/zones?${qp}`, token, { signal: controller.signal })
      .then((data) => {
        setZonesState({ scope, zones: data.zones, error: '' })
        setSelectedZones(new Set())
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setZonesState({ scope, zones: [], error: err.message })
      })
    return () => controller.abort()
  }, [token, selectedStoreId, selectedSensorId])

  function toggleZone(key) {
    setSelectedZones((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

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
  const [reportMode, setReportMode] = useState(initialEvent ? 'event' : 'standard')

  // ── Period state ───────────────────────────────────────────────────────────
  const [periodType, setPeriodType] = useState('month')
  const [periodState, setPeriodStateRaw] = useState(() => initialPeriodState())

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
  const [eventId, setEventId] = useState(initialEvent ? `saved:${initialEvent.id}` : 'diwali')
  const [eventDates, setEventDatesRaw] = useState(initialEvent
    ? { start: initialEvent.start_date, end: initialEvent.end_date }
    : {
      start: FESTIVAL_EVENTS.find((e) => e.id === 'diwali')?.startDate ?? '',
      end:   FESTIVAL_EVENTS.find((e) => e.id === 'diwali')?.endDate   ?? '',
    })
  const [customEventName, setCustomEventName] = useState(initialEvent?.name ?? '')

  // Saved events: named date ranges stored per organization (GET/POST/PUT/DELETE /reports/events).
  const savedEventsApi = useSavedEvents(token)
  const savedEvents = savedEventsApi.events
  const selectedSaved = savedEvents.find((e) => `saved:${e.id}` === eventId)
  const [eventEditor, setEventEditor] = useState(null) // null | { mode: 'create' | 'edit', id?, initial }
  const [eventBusy, setEventBusy] = useState(false)
  const [eventMessage, setEventMessage] = useState('')

  function selectSaved(ev) {
    setEventId(`saved:${ev.id}`)
    setEventDatesRaw({ start: ev.start_date, end: ev.end_date })
    setCustomEventName(ev.name)
  }

  function handleEventIdChange(id) {
    setEventId(id)
    setEventMessage('')
    setEventEditor(null)
    const saved = savedEvents.find((e) => `saved:${e.id}` === id)
    if (saved) return selectSaved(saved)
    if (id === 'custom') setCustomEventName('')
    const ev = FESTIVAL_EVENTS.find((e) => e.id === id)
    if (ev) setEventDatesRaw({ start: ev.startDate, end: ev.endDate })
  }

  async function runEventAction(action, doneMessage) {
    setEventBusy(true)
    setEventMessage('')
    try {
      await action()
      setEventMessage(doneMessage)
    } catch (err) {
      setEventMessage(err.message)
    } finally {
      setEventBusy(false)
    }
  }

  function openCreateEvent() {
    setEventMessage('')
    // Starting from a custom range pre-fills it, so it can be saved as is.
    const fromCustom = eventId === 'custom'
    setEventEditor({ mode: 'create', initial: {
      name: fromCustom ? customEventName : '', start: fromCustom ? eventDates.start : '', end: fromCustom ? eventDates.end : '',
    } })
  }

  function openEditEvent() {
    if (!selectedSaved) return
    setEventMessage('')
    setEventEditor({ mode: 'edit', id: selectedSaved.id,
      initial: { name: selectedSaved.name, start: selectedSaved.start_date, end: selectedSaved.end_date } })
  }

  const handleEditorSave = (body) => runEventAction(async () => {
    const ev = eventEditor.mode === 'edit'
      ? await savedEventsApi.update(eventEditor.id, body)
      : await savedEventsApi.create(body)
    selectSaved(ev)
    setEventEditor(null)
  }, t('reports.eventSaved'))

  const [pendingDelete, setPendingDelete] = useState(null) // event awaiting confirmation in the dialog

  function confirmDeleteEvent() {
    const ev = pendingDelete
    runEventAction(async () => {
      await savedEventsApi.remove(ev.id)
      if (eventId === `saved:${ev.id}`) {
        setEventId('custom')
        setCustomEventName('')
        setEventDatesRaw({ start: '', end: '' })
      }
      if (eventEditor?.id === ev.id) setEventEditor(null)
    }, t('reports.eventDeleted')).finally(() => setPendingDelete(null))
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
    return resolvePeriod(periodType, periodState)
  }

  const eventName = eventId === 'custom' || eventId.startsWith('saved:')
    ? (customEventName.trim() || 'Custom Event')
    : FESTIVAL_EVENTS.find((e) => e.id === eventId)?.name ?? ''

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
    return {
      report_name: reportName.trim() || defaultReportName,
      start_date: startDate,
      end_date: endDate,
      store_ids: selectedStoreId === 'all' ? [] : [Number(selectedStoreId)],
      sensor_ids: selectedSensorId === 'all' ? [] : [Number(selectedSensorId)],
      line_keys: toLineKeys(lines, selectedLines),
      zone_keys: zones.filter((z) => selectedZones.has(zoneKeyOf(z))).map((z) => ({ sensor_id: z.sensor_id, region_uuid: z.region_uuid })),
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

    trackActivity(token, 'report_generate', body)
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

  // Newest stored readings across the stores this user can access.
  const [recent, setRecent] = useState({ rows: null, error: '' })
  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/sensors/vs125/readings?order=desc&limit=10', token, { signal: controller.signal })
      .then((data) => setRecent({ rows: data.readings, error: '' }))
      .catch((err) => { if (err.name !== 'AbortError') setRecent({ rows: [], error: err.message }) })
    return () => controller.abort()
  }, [token])

  // ── Live totals for the current filters (shown until a report is generated) ─
  const [startDate, endDate] = resolveDateRange()
  // Used when the name field is left empty: base name · date range · event name (event reports only).
  const defaultReportName = [t('reports.reportNamePlaceholder'), eventRange(startDate, endDate), reportMode === 'event' && eventName]
    .filter(Boolean).join(' · ')
  const lineKeys = toLineKeys(lines, selectedLines)
  const totalsKey = JSON.stringify([startDate, endDate, selectedStoreId, selectedSensorId, lineKeys])
  const [liveTotals, setLiveTotals] = useState(null)

  useEffect(() => {
    if (!token || linesLoading) return
    const [start, end, storeId, sensorId, keys] = JSON.parse(totalsKey)
    if (!start || !end || start > end) return
    const controller = new AbortController()
    apiPost('/reports/preview', token, {
      start_date: start,
      end_date: end,
      store_ids: storeId === 'all' ? [] : [Number(storeId)],
      sensor_ids: sensorId === 'all' ? [] : [Number(sensorId)],
      line_keys: keys,
      metrics: ['entries', 'exits'],
      language: 'en',
    }, { signal: controller.signal })
      .then(setLiveTotals)
      .catch((err) => { if (err.name !== 'AbortError') setLiveTotals(null) })
    return () => controller.abort()
  }, [token, totalsKey, linesLoading])

  // ── Summary (generated report wins, else live totals for the current filters) ─
  const summary = useMemo(() => {
    const r = reportResult?.lines?.length ? reportResult : liveTotals
    if (!r?.lines?.length) return { totalEntries: 0, totalExits: 0, activeSensors: 0 }
    const m = (r.combined ?? r.lines[0]).metrics
    return {
      totalEntries: m.entries,
      totalExits: m.exits,
      activeSensors: new Set(r.lines.filter((l) => l.metrics.readings > 0).map((l) => l.sensor_id)).size,
      combined: Boolean(r.combined),
    }
  }, [reportResult, liveTotals])

  // ── Report summary (period and metric count live in the sticky bar) ─────────
  const storeLabel = selectedStoreId === 'all'
    ? t('common.allStores')
    : stores.find((s) => String(s.id) === selectedStoreId)?.name ?? '–'
  const sensorLabel = selectedSensorId === 'all' ? null : filteredSensors.find((s) => String(s.id) === selectedSensorId)?.name
  const reportSummary = [
    [t('reports.reportName'), reportName.trim() || defaultReportName],
    [t('common.store'), sensorLabel ? `${storeLabel} · ${sensorLabel}` : storeLabel],
    [t('reports.countingLines'), selectedLines.size ? t('reports.ofTotal', { count: arNum(selectedLines.size), total: arNum(lines.length) }) : t('reports.allLines')],
    [t('reports.zoneAnalysis'), selectedZones.size ? arNum(selectedZones.size) : t('reports.none')],
  ]

  // ─── Render ─────────────────────────────────────────────────────────────────
  return (
    <section className="space-y-6" style={{ fontFamily: 'Geist, Inter, Arial, sans-serif' }}>

      {/* ── Existing summary cards (unchanged) ── */}
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        {[
          { label: t('reports.totalEntries'), value: num(summary.totalEntries) },
          { label: t('reports.totalExits'),   value: num(summary.totalExits) },
          { label: t('reports.activeSensors'), value: arNum(summary.activeSensors) },
        ].map((item) => (
          <div key={item.label} className="min-w-0 rounded-2xl border border-line bg-subtle p-3 sm:p-5">
            <p className="text-xs text-muted sm:text-sm">{item.label}</p>
            <p className="mt-1.5 truncate text-xl font-semibold tracking-[-0.04em] text-ink tabular-nums sm:mt-3 sm:text-3xl sm:tracking-[-0.06em]">{item.value}</p>
          </div>
        ))}
      </div>

      {/* ── Report builder: three stacked steps, then summary + sticky actions ── */}
      <div className="rounded-[14px] border border-line bg-white shadow-[0_1px_2px_rgba(23,38,60,0.05)]">
        <div className="p-4 sm:p-7">

          {/* 1 — Report details */}
          <Step n={1} title={t('reports.detailsTitle')} desc={t('reports.detailsDesc')}>
            <div className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-2">
              <FieldRow label={t('reports.reportName')}>
                <div className="relative">
                  <input type="text" value={reportName} onChange={(e) => setReportName(e.target.value)}
                    placeholder={defaultReportName} maxLength={120}
                    className={`${inputCls} h-11 pe-24 font-medium sm:h-11 sm:text-base`} />
                  <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs text-faint">({t('reports.optional')})</span>
                </div>
              </FieldRow>

              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted">{t('reports.reportType')}</span>
                <div className="flex min-h-11 flex-wrap items-center gap-2">
                  <SegmentedControl
                    options={[
                      { value: 'standard', label: t('reports.standardPeriod') },
                      { value: 'event',    label: t('reports.eventFestival') },
                    ]}
                    value={reportMode}
                    onChange={setReportMode}
                  />
                  {reportMode === 'event' && (
                    <button type="button" onClick={openEditEvent} disabled={!selectedSaved || eventBusy}
                      title={selectedSaved ? undefined : t('reports.editEventHint')}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-blue hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-40">
                      <Pencil size={13} />
                      {t('reports.editEventDetails')}
                    </button>
                  )}
                </div>
              </div>

              {reportMode === 'standard' ? (
                <>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-xs font-medium text-muted">
                      {t('reports.timePeriod')} <span className="font-normal text-faint">· {t('reports.timezone')}</span>
                    </span>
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
                  <PeriodInputs periodType={periodType} periodState={periodState} onChange={mergePeriod} />
                </>
              ) : (
                <div className="lg:col-span-2 lg:max-w-[calc(50%-1rem)]">
                  <EventSelector
                    eventId={eventId}
                    eventDates={eventDates}
                    customName={customEventName}
                    onEventChange={handleEventIdChange}
                    onDatesChange={mergeEventDates}
                    onCustomNameChange={setCustomEventName}
                    savedEvents={savedEvents}
                    onDeleteEvent={setPendingDelete}
                    onCreateClick={openCreateEvent}
                    editor={eventEditor}
                    onEditorSave={handleEditorSave}
                    onEditorCancel={() => setEventEditor(null)}
                    eventBusy={eventBusy}
                    eventMessage={eventMessage || savedEventsApi.error}
                  />
                </div>
              )}
            </div>
          </Step>

          {/* 2 — Location & scope */}
          <Step n={2} title={t('reports.scopeTitle')} desc={t('reports.scopeDesc')}>
            <div className="flex flex-col gap-5">
              <div className="grid grid-cols-1 gap-x-8 gap-y-4 sm:grid-cols-2">
                <FieldRow label={t('common.store')}>
                  <SelectWrapper value={selectedStoreId} onChange={setSelectedStoreId} disabled={storesLoading}>
                    <option value="all">{t('common.allStores')}</option>
                    {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                  </SelectWrapper>
                </FieldRow>
                <FieldRow label={t('common.sensor')}>
                  <SelectWrapper value={selectedSensorId} onChange={setSelectedSensorId}
                    disabled={sensorsLoading || filteredSensors.length === 0}>
                    <option value="all">{t('common.allSensors')}</option>
                    {filteredSensors.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
                  </SelectWrapper>
                </FieldRow>
              </div>

              {/* Counting lines */}
              <div>
                <div className="mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs font-medium text-muted">{t('reports.countingLines')}</span>
                  {!linesLoading && lines.length > 0 && (
                    <span className="text-xs font-medium text-warning-dark">
                      {selectedLines.size
                        ? t('reports.ofTotalSelected', { count: arNum(selectedLines.size), total: arNum(lines.length) })
                        : t('reports.allLines')}
                    </span>
                  )}
                  <div className="ms-auto">
                    <AllNone onAll={() => setSelectedLines(new Set(lines.map(lineKeyOf)))} onClear={() => setSelectedLines(new Set())}
                      allDisabled={!lines.length} clearDisabled={!selectedLines.size} />
                  </div>
                </div>
                <div className="grid max-h-56 grid-cols-1 gap-px overflow-y-auto rounded-xl bg-subtle p-1.5">
                  {linesLoading ? (
                    <div className="col-span-full flex justify-center py-2"><Loader2 size={16} className="animate-spin text-muted" /></div>
                  ) : linesState.error ? (
                    <p role="alert" className="col-span-full px-2 py-1.5 text-xs text-red-700">{linesState.error}</p>
                  ) : lines.length === 0 ? (
                    <p className="col-span-full px-2 py-1.5 text-xs text-faint">{t('reports.noLinesFound')}</p>
                  ) : lines.map((l) => (
                    <CheckRow key={lineKeyOf(l)} checked={selectedLines.has(lineKeyOf(l))} onChange={() => toggleLine(lineKeyOf(l))} meta={l.sensor_name}>
                      {l.line_name}
                    </CheckRow>
                  ))}
                </div>
                <p className="mt-1.5 text-[11px] text-faint">{t('reports.linesHint')}</p>
              </div>

              {/* Zones — optional, collapsed by default */}
              <details className="group">
                <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg py-1 text-sm text-muted hover:text-body [&::-webkit-details-marker]:hidden">
                  <ChevronDown size={15} className="transition-transform group-open:rotate-180" />
                  <span className="font-medium">{t('reports.zoneAnalysis')}</span>
                  {selectedZones.size > 0
                    ? <span className="text-xs font-medium text-warning-dark">· {t('reports.zonesSelected', { count: arNum(selectedZones.size) })}</span>
                    : <span className="text-xs text-faint">· {t('reports.optional')}</span>}
                </summary>
                <div className="mt-2">
                  <div className="mb-1.5 flex items-start gap-3">
                    <p className="min-w-0 flex-1 text-[11px] text-faint">{t('reports.zonesHint')}</p>
                    <AllNone onAll={() => setSelectedZones(new Set(zones.map(zoneKeyOf)))} onClear={() => setSelectedZones(new Set())}
                      allDisabled={!zones.length} clearDisabled={!selectedZones.size} />
                  </div>
                  <div className="grid max-h-48 grid-cols-1 gap-px overflow-y-auto rounded-xl bg-subtle p-1.5 sm:grid-cols-2 xl:grid-cols-3">
                    {zonesLoading ? (
                      <div className="col-span-full flex justify-center py-2"><Loader2 size={16} className="animate-spin text-muted" /></div>
                    ) : zonesState.error ? (
                      <p role="alert" className="col-span-full px-2 py-1.5 text-xs text-red-700">{zonesState.error}</p>
                    ) : zones.length === 0 ? (
                      <p className="col-span-full px-2 py-1.5 text-xs text-faint">{t('reports.noZonesFound')}</p>
                    ) : zones.map((z) => (
                      <CheckRow key={zoneKeyOf(z)} checked={selectedZones.has(zoneKeyOf(z))} onChange={() => toggleZone(zoneKeyOf(z))} meta={z.sensor_name}>
                        {z.region_name}
                      </CheckRow>
                    ))}
                  </div>
                </div>
              </details>
            </div>
          </Step>

          {/* 3 — Report metrics */}
          <Step n={3} last title={t('reports.metricsTitle')} desc={t('reports.metricsDesc')}
            actions={(
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-xs font-medium text-warning-dark">
                  {t('reports.metricsOfTotal', { count: arNum(selectedMetrics.size), total: arNum(ALL_METRIC_IDS.length) })}
                </span>
                <AllNone onAll={() => setSelectedMetrics(new Set(ALL_METRIC_IDS))} onClear={() => setSelectedMetrics(new Set())}
                  allDisabled={selectedMetrics.size === ALL_METRIC_IDS.length} clearDisabled={!selectedMetrics.size} />
              </div>
            )}>
            <MetricSelector
              selected={selectedMetrics}
              onToggle={toggleMetric}
              onGroup={(ids, on) => setSelectedMetrics((prev) => {
                const next = new Set(prev)
                ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
                return next
              })}
            />
          </Step>
        </div>

        {/* Summary + exports */}
        <div className="flex flex-col gap-4 bg-ivory px-5 py-4 sm:px-7 lg:flex-row lg:items-center">
          <dl className="grid min-w-0 flex-1 grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {reportSummary.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted">{label}</dt>
                <dd className="mt-0.5 truncate text-sm font-medium text-ink" title={String(value)}><bdi>{value}</bdi></dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!reportResult || reportLoading}
              onClick={() => window.alert('Email delivery will be available soon.')}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg border border-line bg-white px-3.5 py-2 text-sm font-medium text-body transition hover:border-line-strong disabled:cursor-not-allowed disabled:opacity-40 sm:flex-none"
            >
              <Mail size={15} />
              {t('reports.mailReport')}
            </button>
          </div>
        </div>

        {/* Sticky action bar: pinned to the viewport bottom while the builder is on screen, then rests in place */}
        <div className="sticky bottom-0 z-10 rounded-b-[14px] border-t border-line bg-white/95 px-5 py-3 shadow-[0_-6px_16px_rgba(23,38,60,0.06)] backdrop-blur sm:px-7">
          {reportError && (
            <div role="alert" className="mb-3 flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
              <AlertCircle size={15} className="shrink-0" />
              {reportError}
            </div>
          )}
          {/* Phones: the info takes its own line above the buttons; sm+: one row */}
          <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
            <div className="min-w-0 basis-full text-sm sm:me-2 sm:basis-auto sm:flex-1">
              <p className="truncate font-medium text-ink">
                {t('reports.metricsOfTotal', { count: arNum(selectedMetrics.size), total: arNum(ALL_METRIC_IDS.length) })}
              </p>
              <p className="truncate text-xs text-muted">
                {!token ? t('reports.signInPrompt') : <bdi>{eventRange(startDate, endDate) || '–'}</bdi>}
              </p>
            </div>
            {/* Labels hide on phones so the bar stays one row; aria-label keeps the name */}
            {[['pdf', FileText, t('reports.downloadPdf')], ['csv', TableProperties, t('reports.exportCsv')]].map(([kind, Icon, text]) => (
              <button
                key={kind}
                type="button"
                onClick={() => handleExport(kind)}
                disabled={!token || exporting !== null}
                aria-label={text}
                title={text}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-line bg-white px-3 py-2.5 text-sm font-medium text-ink transition hover:border-line-strong hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50 sm:px-4"
              >
                {exporting === kind ? <Loader2 size={16} className="animate-spin" /> : <Icon size={16} />}
                <span className="hidden sm:inline">{exporting === kind ? t('reports.downloading') : text}</span>
              </button>
            ))}
            <button
              type="button"
              onClick={handleGenerateReport}
              disabled={reportLoading || !token}
              className="inline-flex flex-1 shrink-0 items-center justify-center gap-2 rounded-xl bg-navy px-5 py-2.5 text-sm font-semibold text-white shadow-[0_2px_8px_rgba(23,38,60,0.18)] transition hover:bg-navy-hover disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none sm:px-6"
            >
              {reportLoading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} className="text-gold" />}
              {reportLoading ? t('reports.generating') : t('reports.generate')}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={t('reports.deleteEventTitle')}
        message={pendingDelete ? t('reports.confirmDeleteEvent', { name: pendingDelete.name }) : ''}
        confirmLabel={t('reports.deleteEvent')}
        onConfirm={confirmDeleteEvent}
        onCancel={() => { if (!eventBusy) setPendingDelete(null) }}
        busy={eventBusy}
      />

      {/* ── Report Preview ── */}
      {reportResult && (
        <ReportPreview
          result={reportResult}
          onClearReport={() => setReportResult(null)}
        />
      )}

      {/* ── Recent readings table (newest stored readings) ── */}
      <div className="rounded-[20px] border border-line bg-white p-4 shadow-[0px_1px_1px_rgba(0,0,0,0.04)] sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.03em] text-ink">{t('reports.recentReadings')}</h2>
            <p className="mt-1 text-sm text-muted">{t('reports.recentReadingsDesc')}</p>
          </div>
          <div className="rounded-full border border-line bg-subtle px-3 py-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-body">
            {arNum(recent.rows?.length ?? 0)} {t('reports.records')}
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-line bg-white">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-line whitespace-nowrap text-left">
              <thead className="bg-subtle">
                <tr>
                  {[
                    t('reports.colTimestamp'),
                    t('reports.colStore'),
                    t('reports.colSensor'),
                    t('reports.colEntries'),
                    t('reports.colExits'),
                    t('reports.colMale'),
                    t('reports.colFemale'),
                  ].map((h) => (
                    <th key={h} className="px-4 py-3 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-subtle bg-white">
                {!recent.rows?.length ? (
                  <tr>
                    <td colSpan={7} className={`px-4 py-6 text-center text-sm ${recent.error ? 'text-red-700' : 'text-faint'}`} role={recent.error ? 'alert' : undefined}>
                      {recent.rows === null ? t('common.loading') : recent.error || t('common.noData')}
                    </td>
                  </tr>
                ) : recent.rows.map((row) => (
                  <tr key={row.id} className="transition-colors hover:bg-subtle">
                    <td className="px-4 py-3 text-sm text-ink">{row.recorded_at ? formatDateTime(row.recorded_at) : '–'}</td>
                    <td className="px-4 py-3 text-sm text-ink">{row.store_name}</td>
                    <td className="px-4 py-3 text-sm text-ink">{row.sensor_name}{row.line_name && <span className="text-muted"> · {row.line_name}</span>}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-ink">{arNum(row.individuals_in)}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-ink">{arNum(row.individuals_out)}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-ink">{arNum(row.male_in)}</td>
                    <td className="px-4 py-3 text-sm tabular-nums text-ink">{arNum(row.female_in)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ── Existing: Bottom status strip (unchanged) ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-dashed border-line bg-subtle p-4 text-sm text-body">
        <div className="flex items-center gap-2">
          <ArrowDownToLine size={16} className="text-muted" />
          {reportResult
            ? t('reports.reportGenerated', { count: arNum(reportResult.lines.reduce((s, l) => s + l.metrics.readings, 0)) })
            : t('reports.readyToExport')}
        </div>
        <span className="text-[11px] uppercase tracking-[0.12em] text-muted">
          {reportResult ? t('reports.liveData') : t('reports.dbSnapshot')}
        </span>
      </div>

    </section>
  )
}
