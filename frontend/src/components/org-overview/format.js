import i18n from '../../i18n'
import { arNum } from '../../utils/arNum'

const locale = () => (i18n.language === 'ar' ? 'ar-EG' : 'en-GB')

// Server-local values carry no zone, so they are formatted as UTC to print unchanged.
export const formatDay = (day, options = { day: 'numeric', month: 'short', year: 'numeric' }) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(locale(), { ...options, timeZone: 'UTC' })

export const formatLocalTime = (value) =>
  new Date(`${value.slice(0, 19)}Z`).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })

export const formatInstant = (value, options) =>
  new Date(value).toLocaleString(locale(), { ...options, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kuwait' })

export const formatRange = ({ start, end }) => (start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`)

export const hourLabel = (h) => `${arNum(h)}:${i18n.language === 'ar' ? '٠٠' : '00'}`

export const orDash = (value) => (value == null ? '—' : arNum(value))
