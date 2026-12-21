import { Bell, LogOut, Menu } from 'lucide-react'
import { useTranslation } from 'react-i18next'

export default function Header({ activePage, user, onLogout, onMenu }) {
  const { t } = useTranslation()

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-ink/8 bg-white/70 px-4 py-3 backdrop-blur-md sm:px-5 md:px-8 md:py-4">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={onMenu}
          aria-label="Open menu"
          className="rounded-full border border-line bg-white p-2.5 text-body transition hover:bg-sand active:scale-95 md:hidden"
        >
          <Menu size={18} />
        </button>
        <div className="min-w-0">
          <p className="hidden text-sm text-muted sm:block">{t('common.storeWorkspace')} / {activePage}</p>
          <h2 className="truncate text-lg font-semibold text-ink sm:mt-1 sm:text-xl">{activePage}</h2>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <button
          aria-label="Notifications"
          className="rounded-full border border-line bg-white p-2.5 text-body transition hover:bg-sand active:scale-95"
        >
          <Bell size={18} />
        </button>
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="hidden h-9 w-9 shrink-0 place-items-center rounded-full bg-sand text-sm font-semibold text-navy sm:grid" aria-hidden="true">
            {user.name?.[0]?.toUpperCase()}
          </span>
          <div className="hidden text-start sm:block">
            <p className="text-sm font-medium text-ink">{user.name}</p>
            <p className="text-xs text-muted">{user.designation || t('common.storeManager')}</p>
          </div>

          <button
            onClick={onLogout}
            aria-label={t('common.logout')}
            className="flex items-center gap-2 rounded-full border border-line bg-white p-2.5 text-sm text-body transition hover:border-terracotta/40 hover:bg-terracotta/10 hover:text-terracotta-dark active:scale-95 sm:px-4 sm:py-2"
          >
            <LogOut size={16} />
            <span className="hidden sm:inline">{t('common.logout')}</span>
          </button>
        </div>
      </div>
    </header>
  )
}
