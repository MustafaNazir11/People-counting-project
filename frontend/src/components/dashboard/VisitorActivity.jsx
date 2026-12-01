import { useTranslation } from 'react-i18next'

export default function VisitorActivity() {
  const { t } = useTranslation()

  return (
    <section className="card xl:col-span-2">
      <h3 className="text-lg font-extrabold text-[#1E8C86]">{t('overview.visitorActivity')}</h3>
      <p className="mt-1 text-sm text-[#6B8A87]">
        {t('overview.visitorActivityDesc')}
      </p>
      <div className="mt-6 flex h-64 items-center justify-center rounded-2xl border-2 border-dashed border-[#BFE3E0] bg-[#E8F6F5] text-sm text-[#6B8A87]">
        {t('overview.analyticsChartNext')}
      </div>
    </section>
  )
}
