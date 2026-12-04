import { useEffect, useMemo, useState } from 'react'
import { AlertCircle, CalendarDays, RefreshCw, Store } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { apiFetch, apiPost } from '../api'
import useSensors from '../hooks/useSensors'
import useStores from '../hooks/useStores'
import {
  PRESETS,
  dateKeyOf,
  dateLabel,
  defaultRange,
  getPreviousRange,
  inputDate,
  lineKey,
} from '../components/analytics/analyticsHelpers'
import TrafficCards from '../components/analytics/TrafficCards'
import {
  AgeDistribution,
  ChildrenAnalytics,
  GenderDistribution,
  StoreComparisonChart,
} from '../components/analytics/DemographicsCharts'
import DailyTrafficChart from '../components/analytics/DailyTrafficChart'
import HourlyVisitorChart from '../components/analytics/HourlyVisitorChart'
import RegionAnalytics from '../components/analytics/RegionAnalytics'
import TrafficDistribution from '../components/analytics/TrafficDistribution'

// shortcut: age charts hidden while the sensor's age classification is unreliable (4–12 bucket); set true after validation.
const SHOW_AGE_CHARTS = false

function FilterSelect({ label, value, onChange, children, disabled = false }) {
  return (
    <label className="grid min-w-0 gap-2 text-xs font-medium text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className="h-10 min-w-0 rounded-lg border border-line bg-ivory px-3 text-sm font-normal text-ink outline-none focus:border-blue focus:ring-4 focus:ring-blue/15 disabled:cursor-not-allowed disabled:bg-subtle disabled:text-faint"
      >
        {children}
      </select>
    </label>
  )
}

export default function Analytics({ token }) {
  const { t } = useTranslation()
  const [draftRange, setDraftRange]     = useState(defaultRange)
  const [dateRange, setDateRange]       = useState(defaultRange)
  const [rangeError, setRangeError]     = useState('')
  const [activePreset, setActivePreset] = useState('Today')
  const [showCustom, setShowCustom]     = useState(false)
  const [readings, setReadings]         = useState([])
  const [loading, setLoading]           = useState(true)
  const [loadError, setLoadError]       = useState('')
  const [refreshKey, setRefreshKey]     = useState(0)
  const [regions, setRegions]           = useState([])
  const [regionsLoading, setRegionsLoading] = useState(true)
  const [liveOccupancy, setLiveOccupancy] = useState(null)

  const [storeId, setStoreId]           = useState('all')
  const [sensorId, setSensorId]         = useState('all')
  const [selectedLine, setSelectedLine] = useState('all')

  const { stores,  loading: storesLoading,  error: storesError  } = useStores(token)
  const { sensors, loading: sensorsLoading, error: sensorsError } = useSensors(token)
  const previousRange = useMemo(() => getPreviousRange(dateRange), [dateRange])

  // ── Data fetch ──────────────────────────────────────────────────────────────
  useEffect(() => {
    const controller = new AbortController()

    async function loadReadings() {
      setLoading(true)
      setLoadError('')
      try {
        const allRows = []
        let offset = 0
        let hasMore = true
        while (hasMore) {
          const params = new URLSearchParams({
            start_date: previousRange.startDate,
            end_date:   dateRange.endDate,
            limit:  '1000',
            offset: String(offset),
          })
          const data = await apiFetch(
            `/sensors/vs125/readings?${params}`,
            token,
            { signal: controller.signal },
          )
          if (Array.isArray(data)) {
            allRows.push(...data)
            hasMore = false
          } else if (data && Array.isArray(data.readings) && typeof data.has_more === 'boolean') {
            allRows.push(...data.readings)
            hasMore = data.has_more === true
            if (hasMore && data.readings.length === 0) {
              throw new Error('The server indicated more readings but returned an empty page.')
            }
            offset += data.readings.length
          } else {
            throw new Error('The server returned an unexpected readings response.')
          }
        }
        if (!controller.signal.aborted) setReadings(allRows)
      } catch (err) {
        if (err.name !== 'AbortError' && !controller.signal.aborted) {
          setLoadError(err.message || 'Could not load sensor readings.')
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }

    loadReadings()
    return () => controller.abort()
  }, [token, dateRange, previousRange, refreshKey])

  useEffect(() => {
    const controller = new AbortController()
    setRegionsLoading(true)
    const params = new URLSearchParams({ start_date: dateRange.startDate, end_date: dateRange.endDate })
    apiFetch(`/sensors/vs125/regions?${params}`, token, { signal: controller.signal })
      .then((data) => setRegions(Array.isArray(data?.regions) ? data.regions : []))
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setRegions([])
          setLoadError((e) => e || err.message || 'Could not load region data.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setRegionsLoading(false) })
    return () => controller.abort()
  }, [token, dateRange, refreshKey])

  // Live occupancy is persisted server-side per sensor and carries across days.
  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/sensors/vs125/occupancy', token, { signal: controller.signal })
      .then((data) => setLiveOccupancy(Array.isArray(data?.sensors) ? data.sensors : []))
      .catch((err) => {
        if (err.name !== 'AbortError') {
          setLiveOccupancy([])
          setLoadError((e) => e || err.message || 'Could not load occupancy.')
        }
      })
    return () => controller.abort()
  }, [token, refreshKey])

  // Traffic distribution is aggregated server-side by the report service, so it matches the PDF exactly.
  // The selected line is resolved to its (sensor_id, line_uuid) key, the backend's line identity.
  const selectedLineId = useMemo(() => {
    if (selectedLine === 'all') return ''
    const row = readings.find((r) => lineKey(r) === selectedLine)
    return row ? JSON.stringify({ sensor_id: row.sensor_id, line_uuid: row.line_uuid }) : ''
  }, [readings, selectedLine])
  const distKey = JSON.stringify({
    start_date: dateRange.startDate,
    end_date:   dateRange.endDate,
    store_ids:  storeId  === 'all' ? [] : [Number(storeId)],
    sensor_ids: sensorId === 'all' ? [] : [Number(sensorId)],
    line_keys:  selectedLineId ? [JSON.parse(selectedLineId)] : [],
    metrics:    ['traffic_distribution'],
  })
  const [distribution, setDistribution] = useState({ key: null })
  // A weekday split needs a week or more: 7-day / 30-day / month presets, or a custom range of 7+ days.
  const rangeDays = Math.round((new Date(dateRange.endDate) - new Date(dateRange.startDate)) / 86400000) + 1
  const showDistribution = ['Last 7 days', 'Last 30 days', 'This month'].includes(activePreset)
    || (activePreset === 'Custom' && rangeDays >= 7)

  useEffect(() => {
    if (!showDistribution) return
    if (selectedLine !== 'all' && !selectedLineId) return  // line key known once readings load
    const controller = new AbortController()
    apiPost('/reports/preview', token, JSON.parse(distKey), { signal: controller.signal })
      .then((rep) => {
        const base = rep.combined ?? rep.lines?.[0]
        setDistribution({ key: distKey, data: base?.metrics?.traffic_distribution ?? null })
      })
      .catch((err) => {
        if (err.name !== 'AbortError') setDistribution({ key: distKey, error: err.message || 'Could not load traffic distribution.' })
      })
    return () => controller.abort()
  }, [token, distKey, showDistribution, selectedLine, selectedLineId, refreshKey])
  // Results for other filters are never shown; a same-filter refresh keeps the current figures.
  const distributionReady = distribution.key === distKey

  // Auto-refresh every minute (the sensor posts about once a minute)
  useEffect(() => {
    const id = setInterval(() => setRefreshKey((k) => k + 1), 60 * 1000)
    return () => clearInterval(id)
  }, [])

  // ── Derived data ────────────────────────────────────────────────────────────
  const availableSensors = useMemo(
    () => storeId === 'all' ? sensors : sensors.filter((s) => String(s.store_id) === storeId),
    [sensors, storeId],
  )

  const lineOptions = useMemo(() => {
    const scoped = readings.filter((row) =>
      (storeId  === 'all' || String(row.store_id)  === storeId) &&
      (sensorId === 'all' || String(row.sensor_id) === sensorId),
    )
    const lines = new Map()
    for (const row of scoped) {
      const key = lineKey(row)
      if (!lines.has(key)) {
        lines.set(key, {
          key,
          name: row.line_name || `Line ${row.line_id}`,
          sensor: sensors.find((s) => String(s.id) === String(row.sensor_id))?.name || `Sensor ${row.sensor_id}`,
        })
      }
    }
    return [...lines.values()].sort((a, b) => a.name.localeCompare(b.name))
  }, [readings, sensors, storeId, sensorId])

  const filteredReadings = useMemo(
    () => readings.filter((row) =>
      !row.is_correction &&  // synthetic midnight-reset exits, excluded like in reports
      (storeId      === 'all' || String(row.store_id)  === storeId) &&
      (sensorId     === 'all' || String(row.sensor_id) === sensorId) &&
      (selectedLine === 'all' || lineKey(row)          === selectedLine),
    ),
    [readings, storeId, sensorId, selectedLine],
  )

  const selectedReadings = useMemo(
    () => filteredReadings.filter((row) => {
      const d = dateKeyOf(row)
      return d && d >= dateRange.startDate && d <= dateRange.endDate
    }),
    [filteredReadings, dateRange],
  )

  const previousReadings = useMemo(
    () => filteredReadings.filter((row) => {
      const d = dateKeyOf(row)
      return d && d >= previousRange.startDate && d <= previousRange.endDate
    }),
    [filteredReadings, previousRange],
  )

  const totals = useMemo(() => {
    let individualIn = 0, maleIn = 0, femaleIn = 0
    let individualOut = 0, maleOut = 0
    let groupIn = 0, groupOut = 0, childrenIn = 0, childrenOut = 0
    const ageDist = new Array(8).fill(0)

    for (const row of selectedReadings) {
      individualIn  += Number(row.individuals_in  ?? 0)
      maleIn        += Number(row.male_in         ?? 0)
      femaleIn      += Number(row.female_in       ?? 0)
      individualOut += Number(row.individuals_out ?? 0)
      maleOut       += Number(row.male_out        ?? 0)
      groupIn       += Number(row.group_in        ?? 0)
      groupOut      += Number(row.group_out       ?? 0)
      childrenIn    += Number(row.children_in     ?? 0)
      childrenOut   += Number(row.children_out    ?? 0)
      if (Array.isArray(row.age_dist)) {
        for (let i = 0; i < 8; i++) ageDist[i] += Number(row.age_dist[i] ?? 0)
      }
    }

    const femaleInTotal = femaleIn + Math.max(0, individualIn - maleIn - femaleIn)
    // Exits are counted independently of entries: people inside before the period may leave during it.
    // Male + female exits must add up to the exit total, as they do for entries.
    const totalOut = individualOut
    const maleOutShown = Math.max(totalOut - femaleInTotal, Math.min(maleOut, maleIn, totalOut))
    return {
      totalIn: individualIn,
      maleIn,
      femaleIn: femaleInTotal,
      totalOut,
      maleOut: maleOutShown,
      femaleOut: totalOut - maleOutShown,
      groupIn, groupOut: Math.min(groupOut, groupIn),
      childrenIn, childrenOut: Math.min(childrenOut, childrenIn), ageDist,
    }
  }, [selectedReadings])

  const previousTotals = useMemo(() => {
    const acc = previousReadings.reduce((acc, row) => ({
      totalIn:  acc.totalIn  + Number(row.individuals_in  ?? 0),
      totalOut: acc.totalOut + Number(row.individuals_out ?? 0),
    }), { totalIn: 0, totalOut: 0 })
    return acc
  }, [previousReadings])

  const dailyData = useMemo(() => {
    const byDate = new Map()
    for (const row of selectedReadings) {
      const d = dateKeyOf(row)
      if (!d) continue
      const cur = byDate.get(d) ?? { entries: 0, exits: 0 }
      cur.entries += Number(row.individuals_in  ?? 0)
      cur.exits   += Number(row.individuals_out ?? 0)
      byDate.set(d, cur)
    }
    const result = []
    const day  = new Date(`${dateRange.startDate}T00:00:00`)
    const last = new Date(`${dateRange.endDate}T00:00:00`)
    while (day <= last) {
      const d = inputDate(day)
      result.push({ date: d, label: dateLabel(d), ...(byDate.get(d) ?? { entries: 0, exits: 0 }) })
      day.setDate(day.getDate() + 1)
    }
    return result
  }, [selectedReadings, dateRange])

  const storeComparisonData = useMemo(() => {
    const byStore = new Map()
    for (const store of stores) {
      byStore.set(String(store.id), { name: store.name || `Store ${store.id}`, total: 0 })
    }
    for (const row of selectedReadings) {
      const sid = String(row.store_id ?? '')
      if (!sid) continue
      const cur = byStore.get(sid) ?? { name: `Store ${sid}`, total: 0 }
      cur.total += Number(row.individuals_in ?? 0)
      byStore.set(sid, cur)
    }
    return [...byStore.values()].sort((a, b) => b.total - a.total)
  }, [selectedReadings, stores])

  const occupancy = useMemo(() => {
    // Occupancy is stored per sensor, so a selected line shows its sensor's figure (lineKey starts with sensor_id).
    const lineSensorId = selectedLine === 'all' ? null : selectedLine.split(':')[0]
    const rows = (liveOccupancy ?? []).filter((r) =>
      (storeId  === 'all' || String(r.store_id)  === storeId) &&
      (sensorId === 'all' || String(r.sensor_id) === sensorId) &&
      (lineSensorId === null || String(r.sensor_id) === lineSensorId))
    if (!rows.length) return { total: null, updatedAt: null }
    return {
      total: rows.reduce((sum, r) => sum + r.occupancy, 0),
      updatedAt: rows.reduce((latest, r) => (!latest || r.updated_at > latest ? r.updated_at : latest), null),
    }
  }, [liveOccupancy, storeId, sensorId, selectedLine])

  const filteredRegions = useMemo(
    () => regions.filter((r) =>
      (storeId  === 'all' || String(r.store_id)  === storeId) &&
      (sensorId === 'all' || String(r.sensor_id) === sensorId),
    ),
    [regions, storeId, sensorId],
  )

  const regionAgeDist = useMemo(
    () => filteredRegions.reduce((acc, r) => acc.map((v, i) => v + Number(r.age_dist?.[i] ?? 0)), new Array(8).fill(0)),
    [filteredRegions],
  )

  // ── Status indicator ────────────────────────────────────────────────────────
  const selectedSensors = availableSensors.filter(
    (s) => sensorId === 'all' || String(s.id) === sensorId,
  )
  const onlineCount = selectedSensors.filter(
    (s) => String(s.status || '').toLowerCase() === 'online',
  ).length

  // ── Handlers ────────────────────────────────────────────────────────────────
  function applyRange(e) {
    e.preventDefault()
    if (draftRange.endDate < draftRange.startDate) {
      setRangeError(t('common.endDateError'))
      return
    }
    setRangeError('')
    setDateRange({ ...draftRange })
  }

  function applyPreset(preset) {
    if (preset.label === 'Custom') {
      setShowCustom(true)
      setActivePreset('Custom')
      return
    }
    const range = preset.range()
    setDraftRange(range)
    setDateRange(range)
    setRangeError('')
    setActivePreset(preset.label)
    setShowCustom(false)
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div className="mx-auto max-w-[1440px] space-y-10">
      {/* Header */}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium leading-9 sm:text-[32px] sm:leading-10 text-ink">{t('analytics.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('analytics.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-sm text-body">
          <span className={`h-2 w-2 shrink-0 rounded-full ${onlineCount > 0 ? 'bg-emerald-500' : 'bg-faint'}`} />
          {loading
            ? t('common.loading')
            : occupancy.updatedAt
              ? t('analytics.lastUpdated', { time: new Date(occupancy.updatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }) })
              : t('analytics.noDataYet')}
        </div>
      </header>

      {/* Filters */}
      <section className="card">
        <div className="mb-4 flex items-center gap-2 text-sm font-medium text-ink">
          <Store size={16} strokeWidth={1.5} className="text-muted" aria-hidden="true" />
          {t('common.filters')}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <FilterSelect label={t('common.store')} value={storeId} onChange={(v) => { setStoreId(v); setSensorId('all'); setSelectedLine('all') }} disabled={storesLoading}>
            <option value="all">{t('common.allStores')}</option>
            {stores.map((s) => <option key={s.id} value={String(s.id)}>{s.name}</option>)}
          </FilterSelect>
          <FilterSelect label={t('common.sensor')} value={sensorId} onChange={(v) => { setSensorId(v); setSelectedLine('all') }} disabled={sensorsLoading}>
            <option value="all">{t('common.allSensors')}</option>
            {availableSensors.map((s) => <option key={s.id} value={String(s.id)}>{s.name || `Sensor ${s.id}`}</option>)}
          </FilterSelect>
          <FilterSelect label={t('common.countingLine')} value={selectedLine} onChange={setSelectedLine} disabled={loading || lineOptions.length === 0}>
            <option value="all">{t('common.allLines')}</option>
            {lineOptions.map((line) => (
              <option key={line.key} value={line.key}>
                {sensorId === 'all' ? `${line.sensor} · ${line.name}` : line.name}
              </option>
            ))}
          </FilterSelect>
        </div>

        <div className="my-4 border-t border-ink/8" />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => applyPreset(preset)}
                className={`h-9 rounded-lg border px-4 text-xs font-medium transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue ${
                  activePreset === preset.label
                    ? 'border-navy bg-navy text-white'
                    : 'border-line bg-white text-body hover:bg-subtle'
                }`}
              >
                {t(preset.labelKey)}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setRefreshKey((k) => k + 1)}
            disabled={loading}
            aria-label="Refresh analytics"
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-navy px-4 text-sm font-medium text-white transition-[background-color,transform] duration-150 ease-out hover:bg-navy active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw size={16} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
            {t('common.refresh')}
          </button>
        </div>

        {showCustom && (
          <div className="mt-4 border-t border-sand pt-4">
            <form onSubmit={applyRange} className="flex flex-wrap items-end gap-3">
              <label className="grid gap-2 text-xs font-medium text-muted">
                {t('common.from')}
                <input type="date" value={draftRange.startDate} onChange={(e) => setDraftRange((r) => ({ ...r, startDate: e.target.value }))} required className="h-10 rounded-lg border border-line bg-ivory px-3 text-sm text-ink outline-none focus:border-blue focus:ring-4 focus:ring-blue/15" />
              </label>
              <label className="grid gap-2 text-xs font-medium text-muted">
                {t('common.to')}
                <input type="date" value={draftRange.endDate} onChange={(e) => setDraftRange((r) => ({ ...r, endDate: e.target.value }))} required className="h-10 rounded-lg border border-line bg-ivory px-3 text-sm text-ink outline-none focus:border-blue focus:ring-4 focus:ring-blue/15" />
              </label>
              <button type="submit" className="btn-primary h-10">
                <CalendarDays size={16} strokeWidth={1.5} aria-hidden="true" />
                {t('common.applyDates')}
              </button>
              {rangeError && <p role="alert" className="basis-full text-xs text-danger">{rangeError}</p>}
            </form>
          </div>
        )}
      </section>

      {/* Errors */}
      {(loadError || storesError || sensorsError) && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <AlertCircle size={16} strokeWidth={1.5} className="mt-0.5 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            {loadError    && <p>{loadError}</p>}
            {storesError  && <p>{t('common.store')}  {storesError}</p>}
            {sensorsError && <p>{t('common.sensor')} {sensorsError}</p>}
          </div>
        </div>
      )}

      {/* Sections */}
      <TrafficCards
        loading={loading}
        totals={totals}
        previousTotals={previousTotals}
        previousRange={previousRange}
        occupancyLoading={loading}
        occupancyError={loadError}
        occupancy={occupancy}
        occupancyUpdatedAt={occupancy.updatedAt}
        occupancyDisabled={selectedLine === 'all'}
      />

      <section className="space-y-4">
        <p className="eyebrow">{t('analytics.groupTrends')}</p>
        {(selectedLine === 'all' || selectedLineId) && <HourlyVisitorChart
          token={token}
          scopeKey={distKey}
          zones={filteredRegions}
          refreshKey={refreshKey}
        />}
        <DailyTrafficChart
          data={dailyData}
          loading={loading}
          startDate={dateRange.startDate}
          endDate={dateRange.endDate}
        />
        <TrafficDistribution
          disabled={!showDistribution}
          data={distributionReady ? distribution.data : null}
          error={distributionReady ? distribution.error : ''}
          loading={!distributionReady}
        />
        <StoreComparisonChart data={storeComparisonData} loading={loading} />
      </section>

      <section className="space-y-4">
        <p className="eyebrow">{t('analytics.groupDemographics')}</p>
        <GenderDistribution totals={totals} loading={loading} />
        <div className={`grid items-start gap-4 ${SHOW_AGE_CHARTS ? 'xl:grid-cols-3' : ''}`}>
          {SHOW_AGE_CHARTS && (
            <div className="min-w-0 xl:col-span-2">
              <AgeDistribution ageDist={totals.ageDist} loading={loading} />
            </div>
          )}
          <ChildrenAnalytics loading={loading} totals={totals} />
        </div>
      </section>

      <section className="space-y-4">
        <p className="eyebrow">{t('analytics.groupRegions')}</p>
        <div className={`grid items-start gap-4 ${SHOW_AGE_CHARTS ? '2xl:grid-cols-2' : ''}`}>
          <RegionAnalytics regions={filteredRegions} loading={regionsLoading} />
          {SHOW_AGE_CHARTS && (
            <AgeDistribution
              ageDist={regionAgeDist}
              loading={regionsLoading}
              title={t('analytics.regionAgeDistribution')}
              description={t('analytics.regionAgeDistributionDesc')}
              countLabel={t('analytics.regionVisitors')}
              note={(count) => t('analytics.regionAgeDistNote', { count })}
            />
          )}
        </div>
      </section>
    </div>
  )
}
