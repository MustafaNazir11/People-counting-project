
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  LayoutDashboard,
  Store,
  Camera,
  ChartNoAxesCombined,
  FileText,
  GitCompareArrows,
} from 'lucide-react'

export default function Sidebar({ activePage, setActivePage }) {
  const { t } = useTranslation()
  const [showComingSoon, setShowComingSoon] = useState(false)

  const navigation = [
    { label: 'Overview',       labelKey: 'common.overview',      icon: LayoutDashboard },
    { label: 'Analytics',      labelKey: 'common.analytics',     icon: ChartNoAxesCombined },
    { label: 'Store vs Store', labelKey: 'common.storeVsStore',  icon: GitCompareArrows, comingSoon: true },
    { label: 'Stores',         labelKey: 'common.stores',        icon: Store },
    { label: 'Sensors',        labelKey: 'common.sensors',       icon: Camera },
    { label: 'Reports',        labelKey: 'common.reports',       icon: FileText },
  ]

  return (
    <>
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col overflow-y-auto border-e border-white/5 bg-navy p-5 text-white">
        <div className="mb-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-gold/40 bg-white/5 text-sm font-semibold tracking-wide text-gold">
            HM
          </div>
          <div>
            <h1 className="font-semibold text-white">{t('common.peopleCounting')}</h1>
            <p className="text-xs text-white/55">{t('common.storeManagement')}</p>
          </div>
        </div>

        <p className="mb-3 px-3 text-xs font-semibold uppercase tracking-wider text-white/40">
          {t('common.workspace')}
        </p>

        <nav className="flex-1 space-y-1">
          {navigation.map(({ label, labelKey, icon: Icon, comingSoon }) => (
            <button
              key={label}
              onClick={() => comingSoon ? setShowComingSoon(true) : setActivePage(label)}
              className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors duration-150 ${
                !comingSoon && activePage === label
                  ? 'bg-gold/12 font-medium text-white before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-gold'
                  : 'text-white/65 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon size={18} strokeWidth={1.75} className={!comingSoon && activePage === label ? 'text-gold' : 'text-white/45'} aria-hidden="true" />
              <span className="flex-1 text-start">{t(labelKey)}</span>
              {comingSoon && (
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white/50">
                  {t('common.soon')}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="mt-8 rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="text-sm font-medium">{t('common.storeWorkspace')}</p>
          <p className="mt-1 text-xs leading-5 text-white/55">
            {t('common.monitorSensors')}
          </p>
        </div>
      </aside>

      {/* Coming-soon modal */}
      {showComingSoon && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('comingSoon.storeVsStore.title')}
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy/40 backdrop-blur-sm"
          onClick={() => setShowComingSoon(false)}
        >
          <div
            className="mx-4 w-full max-w-sm rounded-2xl border border-line bg-white p-6 text-ink shadow-[0_8px_32px_rgba(23,38,60,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-sand">
              <GitCompareArrows size={20} className="text-blue" />
            </div>
            <h2 className="text-base font-semibold text-ink">{t('comingSoon.storeVsStore.title')}</h2>
            <p className="mt-2 text-sm leading-relaxed text-body">
              {t('comingSoon.storeVsStore.description')}
            </p>
            <button
              type="button"
              onClick={() => setShowComingSoon(false)}
              className="btn-primary mt-5 h-10 w-full"
            >
              {t('comingSoon.storeVsStore.gotIt')}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
