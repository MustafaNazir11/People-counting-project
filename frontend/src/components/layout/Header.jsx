import { Bell, LogOut } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export default function Header({ activePage, user, onLogout }) {
  const { t } = useTranslation()

  return (
    <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-4 border-b border-ink/8 bg-white/70 px-5 py-4 backdrop-blur-md md:px-8">
      <div>
        <p className="text-sm text-muted">{t('common.storeWorkspace')} / {activePage}</p>
        <h2 className="mt-1 text-xl font-semibold text-ink">{activePage}</h2>
      </div>

      <div className="flex items-center gap-3">
        <button
          aria-label="Notifications"
          className="rounded-full border border-line bg-white p-2.5 text-body transition hover:bg-sand active:scale-95"
        >
          <Bell size={18} />
        </button>
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sand text-sm font-semibold text-navy" aria-hidden="true">
            {user.name?.[0]?.toUpperCase()}
          </span>
          <div className="hidden text-start sm:block">
            <p className="text-sm font-medium text-ink">{user.name}</p>
            <p className="text-xs text-muted">{t('common.storeManager')}</p>
          </div>

          <button
            onClick={onLogout}
            className="flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-sm text-body transition hover:border-terracotta/40 hover:bg-terracotta/10 hover:text-terracotta-dark active:scale-95"
          >
            <LogOut size={16} />
            {t('common.logout')}
          </button>
        </div>
      </div>
    </header>
  )
}
