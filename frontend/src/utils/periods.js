// Reporting periods as Kuwait calendar days (YYYY-MM-DD), matching the backend's REPORT_TIMEZONE.
// All date-only arithmetic runs in UTC so the browser's own timezone can never shift a day.

const KUWAIT_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kuwait' })
const utc = (day) => new Date(`${day}T00:00:00Z`)
const iso = (d) => d.toISOString().slice(0, 10)
const pad = (n) => String(n).padStart(2, '0')

export const kuwaitToday = (now = new Date()) => KUWAIT_DAY.format(now)

export function addDays(day, n) {
  const d = utc(day)
  d.setUTCDate(d.getUTCDate() + n)
  return iso(d)
}

export const daysInRange = (start, end) => Math.round((utc(end) - utc(start)) / 86400000) + 1

// Monday..Sunday (ISO week) containing `day`.
export function isoWeekBounds(day) {
  const monday = addDays(day, -((utc(day).getUTCDay() + 6) % 7))
  return [monday, addDays(monday, 6)]
}

export function monthBounds(year, month) {
  return [`${year}-${pad(month)}-01`, iso(new Date(Date.UTC(year, month, 0)))]
}

export const quarterBounds = (year, quarter) => [monthBounds(year, quarter * 3 - 2)[0], monthBounds(year, quarter * 3)[1]]

export const yearBounds = (year) => [`${year}-01-01`, `${year}-12-31`]

export function initialPeriodState(today = kuwaitToday()) {
  const [year, month] = today.split('-').map(Number)
  return {
    day: today, weekDate: today,
    month, monthYear: year,
    quarter: Math.ceil(month / 3), quarterYear: year,
    year,
    customStart: today, customEnd: today,
  }
}

// [startDate, endDate] for the period pickers' state.
export function resolvePeriod(periodType, p) {
  switch (periodType) {
    case 'day':     return [p.day, p.day]
    case 'week':    return isoWeekBounds(p.weekDate)
    case 'month':   return monthBounds(p.monthYear, p.month)
    case 'quarter': return quarterBounds(p.quarterYear, p.quarter)
    case 'year':    return yearBounds(p.year)
    case 'custom':  return [p.customStart, p.customEnd]
    // Rolling presets end today (Kuwait), as on Analytics.
    case 'today':      return [kuwaitToday(), kuwaitToday()]
    case 'last7days':  return [addDays(kuwaitToday(), -6), kuwaitToday()]
    case 'last30days': return [addDays(kuwaitToday(), -29), kuwaitToday()]
    default:        return [kuwaitToday(), kuwaitToday()]
  }
}
