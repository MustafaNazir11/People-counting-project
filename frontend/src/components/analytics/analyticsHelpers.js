import { arNum } from '../../utils/arNum'
import i18n from '../../i18n'

// ─── Chart colours (semantic; mirror the tokens in index.css) ───────────────
export const ENTRY_COLOR = '#17263C'    // navy
export const EXIT_COLOR = '#D97965'     // terracotta
export const MALE_COLOR = '#526B91'     // dusty blue
export const FEMALE_COLOR = '#D97965'
export const CHILD_COLOR = '#C6A15B'    // champagne
export const GENDER_PIE_COLORS = [MALE_COLOR, FEMALE_COLOR]
export const PEAK_COLOR = '#C6A15B'     // busiest / largest value
export const COMPARE_COLOR = '#AEB9C9'  // previous period
// Neutral bars/slices; the largest one is drawn in PEAK_COLOR instead
export const NEUTRAL_FILL = '#C9D3E2'
// Traffic distribution, keyed like the backend's DAY_KEYS (Sunday first). Mirror DAY_COLORS / WEEKPART_COLORS
// in backend pdf_service.py so a weekday has the same colour on the Analytics page and in the PDF.
export const DAY_COLORS = ['#6a4ce2', '#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17']
export const WEEKPART_COLORS = ['#17263C', '#C6A15B'] // weekdays, weekend
// One colour per AGE_BUCKET_KEYS entry (8): the day palette plus slate.
export const AGE_COLORS = [...DAY_COLORS, '#5b6475']

// Shared chart axis styling
export const axisTick = { fill: '#788394', fontSize: 11 }
// Axis titles: pair xAxisLabel with XAxis height={X_AXIS_H} and yAxisLabel with a YAxis width of 60+.
export const X_AXIS_H = 44
export const xAxisLabel = (value) => ({ value, position: 'insideBottom', offset: 0, fill: '#788394', fontSize: 11 })
export const yAxisLabel = (value) => ({ value, angle: -90, position: 'insideLeft', fill: '#788394', fontSize: 11, style: { textAnchor: 'middle' } })
export const kFormat =(v) => v >= 1000 ? `${arNum((v / 1000).toFixed(1))}k` : arNum(v)

// Age bucket order must match the backend INTEGER[] slot order:
// [0] age_4_12, [1] age_13_18, [2] age_19_27, [3] age_28_35,
// [4] age_36_45, [5] age_46_55, [6] age_gt_55, [7] age_unknown
export const AGE_BUCKET_KEYS = [
  'age_4_12', 'age_13_18', 'age_19_27', 'age_28_35',
  'age_36_45', 'age_46_55', 'age_gt_55', 'age_unknown',
]

export const tooltipStyle = {
  borderRadius: 12,
  border: '1px solid #E7E2D8',
  background: '#FBF8F2',
  boxShadow: '0 4px 12px rgba(23,38,60,0.08)',
  fontSize: 13,
  color: '#253247',
  fontFamily: 'var(--font-sans)',
}

// Presets count in Kuwait days even when the browser is in another timezone (e.g. India, 2.5 h ahead).
const kuwaitToday = () => new Date(`${kuwaitDateKey(new Date())}T00:00:00`)

export const PRESETS = [
  {
    label: 'Today',
    labelKey: 'analytics.presets.today',
    range: () => { const d = inputDate(kuwaitToday()); return { startDate: d, endDate: d } },
  },
  {
    label: 'Yesterday',
    labelKey: 'analytics.presets.yesterday',
    range: () => {
      const y = kuwaitToday(); y.setDate(y.getDate() - 1)
      const d = inputDate(y); return { startDate: d, endDate: d }
    },
  },
  {
    label: 'Last 7 days',
    labelKey: 'analytics.presets.last7days',
    range: () => {
      const end = kuwaitToday(); const start = new Date(end)
      start.setDate(start.getDate() - 6)
      return { startDate: inputDate(start), endDate: inputDate(end) }
    },
  },
  {
    label: 'Last 30 days',
    labelKey: 'analytics.presets.last30days',
    range: () => {
      const end = kuwaitToday(); const start = new Date(end)
      start.setDate(start.getDate() - 29)
      return { startDate: inputDate(start), endDate: inputDate(end) }
    },
  },
  {
    label: 'This month',
    labelKey: 'analytics.presets.thisMonth',
    range: () => {
      const end = kuwaitToday()
      return {
        startDate: inputDate(new Date(end.getFullYear(), end.getMonth(), 1)),
        endDate: inputDate(end),
      }
    },
  },
  { label: 'Custom', labelKey: 'analytics.presets.custom', range: null },
]

// ─── Date helpers ─────────────────────────────────────────────────────────────
export function inputDate(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// Opens on today after every login (range state is not persisted).
export function defaultRange() {
  return PRESETS[0].range()
}

// Label of the preset covering exactly this range, else 'Custom'.
export const presetOf = ({ startDate, endDate }) => PRESETS.find((p) => {
  const r = p.range?.()
  return r?.startDate === startDate && r.endDate === endDate
})?.label ?? 'Custom'

export function dateLabel(value) {
  const [y, m, d] = value.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

export function timestampOf(row) {
  return row.recorded_at || row.received_at || row.timestamp || null
}

// en-CA formats as YYYY-MM-DD; the zone matches the backend's REPORT_TIMEZONE.
const kuwaitDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuwait' })

export const kuwaitDateKey = (date) => kuwaitDate.format(date)

// Kuwait calendar day of a reading (timestamps arrive in UTC).
export function dateKeyOf(row) {
  const ts = timestampOf(row)
  return ts ? kuwaitDateKey(new Date(ts)) : null
}

export function getPreviousRange({ startDate, endDate }) {
  const start = new Date(`${startDate}T00:00:00`)
  const end = new Date(`${endDate}T00:00:00`)
  const length = Math.round((end - start) / 86400000) + 1
  const previousEnd = new Date(start)
  previousEnd.setDate(previousEnd.getDate() - 1)
  const previousStart = new Date(previousEnd)
  previousStart.setDate(previousStart.getDate() - length + 1)
  return { startDate: inputDate(previousStart), endDate: inputDate(previousEnd) }
}

export function lineKey(row) {
  return `${row.sensor_id}:${row.line_id}:${row.line_name || ''}`
}

// "1 Nov 2026" (Arabic digits in Arabic) for a YYYY-MM-DD day.
export function formatDateShort(isoStr) {
  if (!isoStr) return ''
  const [y, m, d] = isoStr.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(i18n.language === 'ar' ? 'ar-EG' : 'en-US', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function formatUpdatedAt(value) {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString()
}
