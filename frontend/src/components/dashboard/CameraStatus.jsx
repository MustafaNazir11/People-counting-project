import { Camera } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import SectionHeading from '../analytics/SectionHeading'

export default function CameraStatus({ sensors, stores, loading }) {
  const { t } = useTranslation()
  const storeName = (id) => stores.find((s) => s.id === id)?.name
  // Offline sensors first: they're the ones that need action
  const sorted = [...sensors].sort((a, b) =>
    (String(a.status).toLowerCase() === 'online') - (String(b.status).toLowerCase() === 'online'))

  return (
    <section className="card flex flex-col">
      <SectionHeading title={t('overview.sensorStatus')} description={t('overview.sensorConnectivity')} />
      {loading || !sensors.length ? (
        <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-line py-10 text-sm text-muted">
          {loading ? t('common.loading') : t('overview.noSensors')}
        </div>
      ) : (
        <ul className="-mx-2 max-h-[360px] space-y-1 overflow-y-auto">
          {sorted.map((sensor) => {
            const online = String(sensor.status).toLowerCase() === 'online'
            return (
              <li key={sensor.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-2.5 hover:bg-subtle">
                <div className="flex min-w-0 items-center gap-3">
                  <Camera size={18} strokeWidth={1.75} className={online ? 'shrink-0 text-blue' : 'shrink-0 text-terracotta'} aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate text-sm text-ink">{sensor.name || `${t('common.sensor')} ${sensor.id}`}</p>
                    {storeName(sensor.store_id) && <p className="truncate text-xs text-muted">{storeName(sensor.store_id)}</p>}
                  </div>
                </div>
                <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-medium ${online ? 'bg-success/15 text-success-dark' : 'bg-terracotta/15 text-terracotta-dark'}`}>
                  {online ? t('overview.online') : t('overview.offline')}
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
