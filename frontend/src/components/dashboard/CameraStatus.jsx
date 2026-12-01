import { Camera } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export default function CameraStatus() {
  const { t } = useTranslation()

  const sensorStatuses = [
    [t('overview.sensorFrontEntrance'), 'Online'],
    [t('overview.sensorMainFloor'),     'Online'],
    [t('overview.sensorBackEntrance'),  'Offline'],
    [t('overview.sensorWarehouse'),     'Online'],
  ]

  return (
    <section className="card">
      <h3 className="text-lg font-extrabold text-[#1E8C86]">{t('overview.sensorStatus')}</h3>
      <p className="mt-1 text-sm text-[#6B8A87]">
        {t('overview.sensorConnectivity')}
      </p>

      <div className="mt-6 space-y-5">
        {sensorStatuses.map(([name, status]) => (
          <div key={name} className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Camera size={18} className="text-[#2BA8A2]" />
              <span className="text-sm">{name}</span>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                status === 'Online' ? 'bg-[#27AE60]/15 text-[#1E7D45]' : 'bg-[#EF6C4A]/15 text-[#D45233]'
              }`}
            >
              {status === 'Online' ? t('overview.online') : t('overview.offline')}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
