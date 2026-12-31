import { useEffect, useMemo } from 'react'
import { Activity, CalendarDays, Radio, RefreshCw, Store, TrendingUp, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../utils/arNum'
import { countryName } from '../utils/hierarchy'
import {
  avgDailyPerStore, footfallPlan, genderRows, groupLocations, hierarchyTree, latestReading, managementEvents,
  minutesBetween, periodFigures, reportingCoverage, resolveOverviewPeriod, resolveScope, selectedRows, sensorState, storeDistribution,
} from '../utils/orgOverview'
import { kuwaitToday } from '../utils/periods'
import useOrgOverview from '../hooks/useOrgOverview'
import CountryPerformance, { CountryTable } from '../components/org-overview/CountryPerformance'
import FilterBar from '../components/org-overview/FilterBar'
import GenderAnalytics from '../components/org-overview/GenderAnalytics'
import Growth from '../components/org-overview/Growth'
import KpiCard from '../components/org-overview/KpiCard'
import RecentEvents from '../components/org-overview/RecentEvents'
import StorePerformance from '../components/org-overview/StorePerformance'
import UserSignins from '../components/org-overview/UserSignins'
import SystemHealth from '../components/org-overview/SystemHealth'
import WorldPresence from '../components/org-overview/WorldPresence'
import { formatLocalTime, formatRange } from '../components/org-overview/format'
import { Alert, btn } from '../components/platform-admin/ui'

const SYNC_DELAY_MIN = 15
const NONE = []
const scrollTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
const share = (part, total) => (total ? Math.round((part / total) * 1000) / 10 : null)

// Organization-wide dashboard for org admins. onNavigate(page, { storeId, sensorId }) opens an existing page.
export default function OrgOverview({ token, filters, onFilters, onNavigate, onIssues }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const nodes = filters.nodes ?? NONE
  const today = kuwaitToday()
  const period = useMemo(() => resolveOverviewPeriod(filters.range, today), [filters.range, today])
  const plan = useMemo(() => footfallPlan([period]), [period])
  const { directory, sensors: allSensors, logs, logsError, footfall, now, pending, refreshing, error, refresh } = useOrgOverview(token, plan)

  const registered = directory?.stores ?? NONE
  const storesById = useMemo(() => new Map(registered.map((s) => [s.id, s])), [registered])
  // Closed stores and disabled sensors are off on purpose: not a problem to report, but visitors they counted stay in the totals.
  const sensors = useMemo(() => (allSensors ?? NONE)
    .map((s) => ({ ...s, running: s.is_enabled !== false && !!storesById.get(s.store_id)?.is_active, state: sensorState(s, footfall, now), latest: footfall?.get(s.id)?.latest ?? null }))
    .filter((s) => storesById.has(s.store_id) && (s.running || footfall?.get(s.id)?.reported.size > 0)), [allSensors, storesById, footfall, now])
  const active = useMemo(() => {
    const counted = new Set(sensors.map((s) => s.store_id))
    return registered.filter((s) => s.is_active || counted.has(s.id))
  }, [registered, sensors])
  const countries = useMemo(() => groupLocations(active, locale), [active, locale])
  const tree = useMemo(() => hierarchyTree(countries, sensors), [countries, sensors])
  const scope = useMemo(() => resolveScope(tree, nodes), [tree, nodes])

  const issues = sensors.filter((s) => s.running && s.state !== 'online').length
  useEffect(() => { onIssues(issues) }, [onIssues, issues])

  const setNodes = (next) => onFilters({ ...filters, nodes: next })
  // Map, charts and tables focus one country, location or store; choosing it again returns to the whole organization.
  const isFocused = (key) => nodes.length === 1 && nodes[0] === key
  const focus = (key) => setNodes(isFocused(key) ? [] : [key])
  const focusCountry = (code) => focus(`c:${code}`)

  const view = useMemo(() => {
    const storeRow = (s, own) => {
      const ids = own.map((x) => x.id)
      const running = own.filter((x) => x.running)
      return {
        key: s.id, id: s.id, is_active: s.is_active, name: s.is_active ? s.name : `${s.name} (${t('directory.inactive')})`, location: s.location?.trim(), code: s.country_code, country: countryName(s.country_code, locale),
        sensorIds: ids, sensors: running.length, online: allSensors ? running.filter((x) => x.state === 'online').length : null,
        ...(footfall ? periodFigures(ids, period, footfall, now) : { current: null, previous: null, growth: null }),
      }
    }
    const rowsFor = (stores, sensorList) => {
      const byStore = new Map(stores.map((s) => [s.id, []]))
      for (const x of sensorList) byStore.get(x.store_id)?.push(x)
      return stores.map((s) => storeRow(s, byStore.get(s.id)))
    }
    // Countries and locations add up their stores' sensors, so they reconcile with the total and never overlap.
    const groupRows = (storeRows) => {
      const total = footfall ? storeRows.reduce((n, r) => n + r.current, 0) : null
      const byId = new Map(storeRows.map((r) => [r.id, r]))
      const groupRow = ({ key, name, stores }, code) => {
        const own = stores.map((s) => byId.get(s.id))
        const ids = own.flatMap((r) => r.sensorIds)
        const figures = footfall ? periodFigures(ids, period, footfall, now) : { current: null, growth: null }
        return {
          key, code, name, stores: own.filter((r) => r.is_active).length, current: figures.current, growth: figures.growth,
          avg: footfall ? avgDailyPerStore(own.map((r) => [r.id, r.sensorIds]), period, footfall) : null,
          share: share(figures.current, total),
        }
      }
      const groups = groupLocations(storeRows.map((r) => storesById.get(r.id)), locale)
      return {
        // A country whose stores have no location has nothing to expand to.
        countries: groups.map((c) => ({ ...groupRow(c, c.code), children: c.malls.some((m) => m.name) ? c.malls.map((m) => groupRow(m)) : [] })),
      }
    }

    const stores = active.filter((s) => scope.storeIds.has(s.id))
    const scoped = sensors.filter((s) => scope.sensorIds.has(s.id))
    const ids = scoped.map((s) => s.id)
    const running = scoped.filter((s) => s.running)
    const storeRows = rowsFor(stores, scoped)
    return {
      stores, running, storeRows,
      ...groupRows(storeRows),
      // The map always shows every country, with its whole-country figures.
      presence: scope.all ? null : groupRows(rowsFor(active, sensors)).countries,
      figures: footfall ? periodFigures(ids, period, footfall, now) : null,
      avg: footfall ? avgDailyPerStore(storeRows.map((r) => [r.id, r.sensorIds]), period, footfall) : null,
      distribution: footfall ? storeDistribution(storeRows.filter((r) => r.is_active)) : null,
      coverage: footfall ? reportingCoverage(running.map((s) => s.id), period, footfall, today) : null,
    }
  }, [active, scope, sensors, allSensors, storesById, footfall, now, period, today, locale, t])

  const gender = useMemo(() => genderRows(tree, scope, period, footfall), [tree, scope, period, footfall])
  const selectedCountries = useMemo(() => new Set(nodes.length ? view.stores.map((s) => s.country_code) : []), [nodes, view.stores])
  const events = useMemo(() => {
    if (!logs || !directory) return null
    const all = managementEvents(logs, storesById, new Map((allSensors ?? NONE).map((s) => [s.id, s])))
    return scope.all ? all : all.filter((e) => scope.storeIds.has(e.storeId) || nodes.includes(`c:${e.country}`))
  }, [logs, directory, storesById, allSensors, scope, nodes])
  // Org admins reach every store, so they belong to every scope.
  const users = useMemo(() => directory?.users.filter((u) => scope.all || u.role === 'org_admin' || u.store_ids.some((id) => scope.storeIds.has(id))), [directory, scope])

  const loadingBase = !directory || !allSensors
  const baseFailed = error && loadingBase ? t('org.unavailable') : ''
  const unavailable = !pending && !footfall ? t('org.unavailable') : ''
  const loadingRows = (loadingBase && !baseFailed) || pending
  const lastSync = footfall && latestReading(sensors.map((s) => s.id), footfall)
  const prevRange = formatRange({ start: period.prevStart, end: period.prevEnd })
  const { figures, distribution: dist, coverage } = view
  const liveIssues = view.running.filter((s) => s.state !== 'online').length

  return (
    <div className="mx-auto max-w-[1440px] space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
            <span className="inline-flex items-center gap-1.5"><CalendarDays size={14} aria-hidden="true" /> {formatRange(period)}</span>
            <span className="inline-flex items-center gap-1.5">
              <Radio size={14} aria-hidden="true" />
              {pending ? t('common.loading') : lastSync ? t('org.lastSync', { time: formatLocalTime(lastSync) }) : t('org.noSync')}
            </span>
          </p>
        </div>
        <button type="button" className={btn} onClick={refresh} disabled={refreshing}>
          <RefreshCw size={15} className={refreshing ? 'motion-safe:animate-spin' : ''} aria-hidden="true" /> {t('common.refresh')}
        </button>
      </div>

      <FilterBar organization={directory?.organization} tree={tree} filters={{ ...filters, nodes }} onChange={onFilters} today={today} />

      {error && <Alert><span>{t('org.loadError')} <bdi>{error}</bdi></span></Alert>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <KpiCard icon={Users} label={t(scope.all ? 'org.kpiFootfall' : 'org.kpiFootfallScope')} info={t('org.kpiFootfallInfo')} value={figures && arNum(figures.current)} unavailable={unavailable} onClick={() => scrollTo('country-performance')}>
          {figures && t('org.previousTotal', { n: arNum(figures.previous), range: prevRange })}
        </KpiCard>
        <KpiCard icon={TrendingUp} label={t(scope.all ? 'org.kpiGrowth' : 'org.kpiGrowthScope')} info={t('org.kpiGrowthInfo')} value={figures && (figures.growth == null ? '—' : <Growth value={figures.growth} />)} unavailable={unavailable} onClick={() => scrollTo('country-performance')}>
          {figures && (figures.growth == null
            ? t('org.insufficientHistory')
            : t('org.growthDetail', { range: prevRange, change: `${figures.current >= figures.previous ? '+' : '−'}${arNum(Math.abs(figures.current - figures.previous))}` }))}
        </KpiCard>
        <KpiCard icon={Store} label={t('org.kpiAvg')} info={t('org.kpiAvgInfo')} value={footfall && (view.avg == null ? '—' : arNum(view.avg))} unavailable={unavailable} onClick={() => scrollTo('country-performance')}>
          {view.avg == null ? t('org.noReportingStores') : t('org.kpiAvgHint')}
        </KpiCard>
        <KpiCard icon={Activity} label={t('org.kpiDistribution')} info={t('org.kpiDistributionInfo')} value={dist && <DistributionBar dist={dist} />} unavailable={unavailable} onClick={() => scrollTo('store-performance')}>
          {dist && <>
            <span className="text-emerald-700">{t('org.storesUp', { n: arNum(dist.up) })}</span>·
            <span className="text-rose-700">{t('org.storesDown', { n: arNum(dist.down) })}</span>·
            {dist.flat > 0 && <><span>{t('org.storesFlat', { n: arNum(dist.flat) })}</span>·</>}
            <span>{t('org.storesInsufficient', { n: arNum(dist.insufficient) })}</span>
          </>}
        </KpiCard>
        <KpiCard
          icon={Radio}
          tone={coverage && (coverage.gaps.length || liveIssues) ? 'bg-amber-50 text-amber-700' : 'bg-sand text-navy'}
          label={t('org.kpiReliability')} info={t('org.kpiReliabilityInfo')}
          value={footfall && (coverage ? `${arNum(coverage.pct)}%` : '—')}
          unavailable={unavailable || baseFailed}
          onClick={() => scrollTo('system-health')}
        >
          {coverage ? t('org.reliabilityDetail', { gaps: arNum(coverage.gaps.length), issues: arNum(liveIssues) }) : t('org.noSensors')}
        </KpiCard>
      </div>

      <div id="country-performance" className="grid scroll-mt-28 items-stretch gap-5 xl:grid-cols-2">
        <WorldPresence rows={view.presence ?? view.countries} selected={selectedCountries} loading={!directory && !baseFailed} onSelect={focusCountry} />
        <CountryPerformance rows={view.countries} selected={selectedCountries} loading={loadingRows} available={!!footfall || pending} onSelect={focusCountry} />
      </div>

      <div id="country-table">
        <CountryTable rows={view.countries} loading={loadingRows} isFocused={(code) => isFocused(`c:${code}`)} onSelect={focusCountry} onSelectLocation={(key) => focus(`l:${key}`)} />
      </div>

      <div id="gender-analytics">
        <GenderAnalytics rows={gender} pies={selectedRows(gender, tree, nodes)} loading={loadingRows} available={!!footfall} isFocused={isFocused} onSelect={focus} />
      </div>

      <div id="store-performance" className="scroll-mt-28">
        <StorePerformance rows={view.storeRows} loading={loadingRows} available={!!footfall} onSelect={(storeId) => onNavigate('Analytics', { storeId, range: { startDate: period.start, endDate: period.end } })} onViewAll={() => onNavigate('Stores')} />
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <div id="system-health" className="min-w-0 scroll-mt-28 xl:col-span-2">
          <SystemHealth
            rows={view.running.map((s) => ({ key: s.id, id: s.id, name: s.name || `#${s.id}`, storeId: s.store_id, store: storesById.get(s.store_id).name, country: countryName(storesById.get(s.store_id).country_code, locale), state: s.state, latest: s.latest }))}
            loading={loadingBase && !baseFailed}
            available={!!footfall}
            synced={!!lastSync && minutesBetween(lastSync, now) <= SYNC_DELAY_MIN}
            onSelect={(sensorId) => onNavigate('Sensors', { sensorId })}
          />
        </div>
        <RecentEvents events={events} error={logsError} onViewAll={() => onNavigate('Profile')} />
      </div>

      <UserSignins users={users} storesById={storesById} loading={!directory && !baseFailed} onViewAll={() => onNavigate('Team')} />
    </div>
  )
}

// Improving / declining / unchanged / not comparable, as one segmented bar.
function DistributionBar({ dist }) {
  const total = dist.up + dist.down + dist.flat + dist.insufficient
  const parts = [['up', 'bg-emerald-600'], ['down', 'bg-rose-600'], ['flat', 'bg-slate-400'], ['insufficient', 'bg-sand']]
  return (
    <span className="block pt-1.5">
      <span className="flex items-baseline gap-1.5">
        <span>{arNum(dist.up)}</span><span className="text-base font-normal text-muted">/ {arNum(total)}</span>
      </span>
      <span dir="ltr" className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-full bg-sand" aria-hidden="true">
        {total > 0 && parts.map(([k, cls]) => dist[k] > 0 && <span key={k} className={cls} style={{ width: `${(dist[k] / total) * 100}%` }} />)}
      </span>
    </span>
  )
}
