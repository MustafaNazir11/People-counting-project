import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, Languages, RefreshCw } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { apiFetch } from '../api'
import useSensors from '../hooks/useSensors'
import useStores from '../hooks/useStores'
import { dateKeyOf, dateLabel, kuwaitDateKey, timestampOf } from '../components/analytics/analyticsHelpers'
import DailyTrafficChart from '../components/analytics/DailyTrafficChart'
import CameraStatus from '../components/dashboard/CameraStatus'
import StatsGrid from '../components/dashboard/StatsGrid'
import { BusiestHours, TopStores, VisitorMix } from '../components/dashboard/TodayCards'

// Backend and dateKeyOf use Kuwait days, so "today" here is the Kuwait date too.
const utcDay = (offset = 0) => kuwaitDateKey(new Date(Date.now() + offset * 86400000))
const num = (v) => Number(v ?? 0)

function sumDays(rows, from, to) {
  const acc = { in: 0, out: 0, male: 0, female: 0, children: 0, groups: 0 }
  for (const row of rows) {
    const d = dateKeyOf(row)
    if (!d || d < from || d > to) continue
    acc.in       += num(row.individuals_in)
    acc.out      += num(row.individuals_out)
    acc.male     += num(row.male_in)
    acc.female   += num(row.female_in)
    acc.children += num(row.children_in)
    acc.groups   += num(row.group_in)
  }
  // Unclassified entries count as female, same as the Analytics page.
  acc.female += Math.max(0, acc.in - acc.male - acc.female)
  return acc
}

const growth = (cur, prev) => (prev ? Math.round(((cur - prev) / prev) * 100) : undefined)

export default function Overview({ token }) {
  const { t, i18n } = useTranslation()
  const isArabic = i18n.language === 'ar'
  const [readings, setReadings] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [liveOccupancy, setLiveOccupancy] = useState(null)
  const { sensors, loading: sensorsLoading, refresh: refreshSensors } = useSensors(token)
  const { stores } = useStores(token)

  const today = utcDay()
  const yesterday = utcDay(-1)
  const weekStart = utcDay(-6)
  const prevWeekStart = utcDay(-13)
  const prevWeekEnd = utcDay(-7)

  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      setLoading(true)
      setError('')
      try {
        const rows = []
        for (let offset = 0, more = true; more;) {
          const params = new URLSearchParams({ start_date: prevWeekStart, end_date: today, limit: '1000', offset: String(offset) })
          const data = await apiFetch(`/sensors/vs125/readings?${params}`, token, { signal: controller.signal })
          if (!Array.isArray(data?.readings)) throw new Error('The server returned an unexpected readings response.')
          rows.push(...data.readings)
          offset += data.readings.length
          more = data.has_more === true && data.readings.length > 0
        }
        if (!controller.signal.aborted) setReadings(rows.filter((r) => !r.is_correction))  // synthetic midnight-reset exits
      } catch (err) {
        if (err.name !== 'AbortError' && !controller.signal.aborted) setError(err.message || 'Could not load visitor data.')
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    load()
    return () => controller.abort()
  }, [token, refreshKey, today, prevWeekStart])

  // Live occupancy is persisted server-side per sensor and carries across days.
  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/sensors/vs125/occupancy', token, { signal: controller.signal })
      .then((data) => setLiveOccupancy(Array.isArray(data?.sensors) ? data.sensors : []))
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setLiveOccupancy([])
          setError((e) => e || err.message || 'Could not load occupancy.')
        }
      })
    return () => controller.abort()
  }, [token, refreshKey])

  // Same 5-minute auto-refresh as the Analytics page
  useEffect(() => {
    const id = setInterval(() => setRefreshKey((k) => k + 1), 5 * 60 * 1000)
    return () => clearInterval(id)
  }, [])

  const stats = useMemo(() => {
    const todayTotals = sumDays(readings, today, today)
    const latest = readings.reduce((max, r) => {
      const ts = timestampOf(r)
      return dateKeyOf(r) === today && ts && (!max || ts > max) ? ts : max
    }, null)
    return {
      today: todayTotals,
      yesterday: sumDays(readings, yesterday, yesterday),
      week: sumDays(readings, weekStart, today),
      prevWeek: sumDays(readings, prevWeekStart, prevWeekEnd),
      occupancy: liveOccupancy && liveOccupancy.reduce((sum, r) => sum + r.occupancy, 0),
      updatedAt: latest,
    }
  }, [readings, liveOccupancy, today, yesterday, weekStart, prevWeekStart, prevWeekEnd])

  const dailyData = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => utcDay(i - 6))
    return days.map((d) => {
      const s = sumDays(readings, d, d)
      return { date: d, label: dateLabel(d), entries: s.in, exits: s.out }
    })
  }, [readings])

  const hourly = useMemo(() => {
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, entries: 0 }))
    for (const row of readings) {
      if (dateKeyOf(row) !== today) continue
      const ts = row.period_start_at || timestampOf(row)
      if (ts) hours[new Date(ts).getHours()].entries += num(row.individuals_in)
    }
    return hours
  }, [readings, today])

  const storeRanking = useMemo(() => {
    const byStore = new Map(stores.map((s) => [String(s.id), { name: s.name || `Store ${s.id}`, total: 0 }]))
    for (const row of readings) {
      if (dateKeyOf(row) !== today) continue
      const id = String(row.store_id ?? '')
      const cur = byStore.get(id) ?? { name: row.store_name || `Store ${id}`, total: 0 }
      cur.total += num(row.individuals_in)
      byStore.set(id, cur)
    }
    return [...byStore.values()].sort((a, b) => b.total - a.total).slice(0, 5)
  }, [readings, stores, today])

  const hour = new Date().getHours()
  const greeting = hour < 12 ? t('overview.goodMorning') : hour < 18 ? t('overview.goodAfternoon') : t('overview.goodEvening')

  function toggleLanguage() {
    const newLang = isArabic ? 'en' : 'ar'
    i18n.changeLanguage(newLang)
    localStorage.setItem('language', newLang)
    document.documentElement.dir = newLang === 'ar' ? 'rtl' : 'ltr'
    document.documentElement.lang = newLang
  }

  function refresh() {
    setRefreshKey((k) => k + 1)
    refreshSensors()
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium leading-9 sm:text-[32px] sm:leading-10 tracking-[-1px] text-ink">{greeting}</h1>
          <p className="mt-1 text-sm text-muted">{t('overview.subtitle')}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-sm text-body">
            <span className={`h-2 w-2 shrink-0 rounded-full ${stats.updatedAt ? 'bg-emerald-500' : 'bg-faint'}`} aria-hidden="true" />
            {loading
              ? t('common.loading')
              : stats.updatedAt
                ? t('analytics.lastUpdated', { time: new Date(stats.updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) })
                : t('analytics.noDataYet')}
          </span>
          <button
            type="button"
            onClick={toggleLanguage}
            className="flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-sm font-medium text-body transition hover:bg-sand active:scale-95"
            aria-label={t('common.switchLanguage')}
          >
            <Languages size={16} className="text-muted" aria-hidden="true" />
            <span className={isArabic ? 'text-faint' : ''}>EN</span>
            <span className="text-line-strong">/</span>
            <span className={!isArabic ? 'text-faint' : ''}>AR</span>
          </button>
          <button type="button" onClick={refresh} disabled={loading} className="btn-primary h-10">
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            {t('common.refresh')}
          </button>
        </div>
      </header>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle size={16} aria-hidden="true" /> {error}
        </div>
      )}

      <StatsGrid
        loading={loading}
        sensorsLoading={sensorsLoading}
        todayIn={stats.today.in}
        todayGrowth={growth(stats.today.in, stats.yesterday.in)}
        occupancy={stats.occupancy}
        weekIn={stats.week.in}
        weekGrowth={growth(stats.week.in, stats.prevWeek.in)}
        sensors={sensors}
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="min-w-0 xl:col-span-2">
          <DailyTrafficChart data={dailyData} loading={loading} startDate={weekStart} endDate={today} />
        </div>
        <CameraStatus sensors={sensors} stores={stores} loading={sensorsLoading} />
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
        <VisitorMix totals={stats.today} loading={loading} />
        <BusiestHours data={hourly} loading={loading} />
        <TopStores data={storeRanking} loading={loading} />
      </div>
    </div>
  )
}
