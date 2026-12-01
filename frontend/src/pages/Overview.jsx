import { CalendarDays, Languages } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import CameraStatus from '../components/dashboard/CameraStatus'
import StatsGrid from '../components/dashboard/StatsGrid'
import VisitorActivity from '../components/dashboard/VisitorActivity'

export default function Overview() {
  const { t, i18n } = useTranslation()
  const isArabic = i18n.language === 'ar'

  function toggleLanguage() {
    const newLang = isArabic ? 'en' : 'ar'
    i18n.changeLanguage(newLang)
    localStorage.setItem('language', newLang)
    document.documentElement.dir = newLang === 'ar' ? 'rtl' : 'ltr'
    document.documentElement.lang = newLang
  }

  return (
    <>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-3xl font-extrabold tracking-wide text-[#1E8C86]">
            {t('overview.goodMorning')}
          </h3>
          <p className="mt-1 text-sm text-[#6B8A87]">
            {t('overview.subtitle')}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {/* Language toggle */}
          <button
            type="button"
            onClick={toggleLanguage}
            className="flex items-center gap-2 rounded-full border border-[#D6EEEC] bg-white px-4 py-2.5 text-sm font-bold text-[#3F5F5C] transition hover:bg-[#E8F6F5] active:scale-95"
            aria-label={t('common.switchLanguage')}
          >
            <Languages size={16} className="text-[#6B8A87]" />
            <span className={isArabic ? 'text-[#6B8A87]' : ''}>EN</span>
            <span className="text-[#BFE3E0]">/</span>
            <span className={!isArabic ? 'text-[#6B8A87]' : ''}>AR</span>
          </button>

          <button type="button" className="btn-gold py-2.5">
            <CalendarDays size={17} />
            {t('overview.today')}
          </button>
        </div>
      </div>

      <StatsGrid />

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <VisitorActivity />
        <CameraStatus />
      </div>

      <p className="mt-6 text-xs text-[#6B8A87]">
        {t('overview.demoNote')}
      </p>
    </>
  )
}
