import { Camera, TrendingUp, UserCheck, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import StatCard from '../StatCard'

export default function StatsGrid({ loading, sensorsLoading, todayIn, todayGrowth, occupancy, weekIn, weekGrowth, sensors }) {
  const { t } = useTranslation()
  const shown = (v) => (loading ? '—' : arNum(v))
  const online = sensors.filter((s) => String(s.status).toLowerCase() === 'online').length
  const offline = sensors.length - online

  return (
    <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
      <StatCard
        label={t('overview.statTodayVisitors')}
        value={shown(todayIn)}
        trend={loading ? undefined : todayGrowth}
        note={t('overview.vsYesterday')}
        icon={Users}
        accent="#526B91"
      />
      <StatCard
        label={t('overview.statInStoreNow')}
        value={shown(occupancy)}
        note={t('overview.statInStoreNote')}
        icon={UserCheck}
        accent="#A8853F" /* champagne: the live figure */
        highlight
      />
      <StatCard
        label={t('overview.statWeeklyVisitors')}
        value={shown(weekIn)}
        trend={loading ? undefined : weekGrowth}
        note={t('overview.vsLastWeek')}
        icon={TrendingUp}
        accent="#526B91"
      />
      <StatCard
        label={t('overview.statActiveSensors')}
        value={sensorsLoading ? '—' : `${arNum(online)} / ${arNum(sensors.length)}`}
        note={
          sensorsLoading ? t('common.loading')
            : !sensors.length ? t('overview.noSensors')
            : offline ? t('overview.statSensorsOffline', { count: arNum(offline) })
            : t('overview.statAllOnline')
        }
        icon={Camera}
        // Terracotta only when something needs attention
        accent={!sensorsLoading && offline ? '#D97965' : '#526B91'}
      />
    </div>
  )
}
