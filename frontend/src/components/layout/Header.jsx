import { Bell, ChevronDown, LogOut, Menu, UserRound, UsersRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { Menu as ActionMenu } from '../platform-admin/ui'

export default function Header({ activePage, user, onLogout, onMenu, onNavigate, issueCount }) {
  const { t } = useTranslation()
  const isOrgAdmin = user.role === 'org_admin'
  const page = t(`common.${activePage.toLowerCase()}`, activePage)

  function openIssues() {
    onNavigate('Overview')
    // After React has rendered the page.
    setTimeout(() => document.getElementById('system-health')?.scrollIntoView({ behavior: 'smooth' }))
  }

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-ink/8 bg-white/70 px-4 py-3 backdrop-blur-md sm:px-5 md:px-8 md:py-4">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={onMenu}
          aria-label="Open menu"
          className="rounded-full border border-line bg-white p-2.5 text-body transition hover:bg-sand active:scale-95 lg:hidden"
        >
          <Menu size={18} />
        </button>
        <div className="min-w-0">
          <p className="hidden text-sm text-muted sm:block">{t(isOrgAdmin ? 'org.workspace' : 'common.storeWorkspace')} / {page}</p>
          <h2 className="truncate text-lg font-semibold text-ink sm:mt-1 sm:text-xl">{isOrgAdmin && activePage === 'Overview' ? t('org.title') : page}</h2>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-3">
        <button
          aria-label={isOrgAdmin && issueCount ? t('org.openIssues', { n: arNum(issueCount) }) : t('org.notifications')}
          onClick={isOrgAdmin ? openIssues : undefined}
          className="relative rounded-full border border-line bg-white p-2.5 text-body transition hover:bg-sand active:scale-95"
        >
          <Bell size={18} />
          {isOrgAdmin && issueCount > 0 && (
            <span className="absolute -end-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-semibold tabular-nums text-white" aria-hidden="true">{arNum(issueCount)}</span>
          )}
        </button>
        {isOrgAdmin ? (
          <ActionMenu
            label={t('org.accountMenu')}
            triggerClass="flex items-center gap-2.5 rounded-lg p-1 text-start transition hover:bg-sand focus-visible:outline-2 focus-visible:outline-blue"
            trigger={<>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-sand text-sm font-semibold text-navy" aria-hidden="true">{user.name?.[0]?.toUpperCase()}</span>
              <span className="hidden sm:block">
                <span className="block text-sm font-medium text-ink">{user.name}</span>
                <span className="block text-xs text-muted">{user.designation || t('profile.roles.org_admin')}</span>
              </span>
              <ChevronDown size={15} className="hidden text-muted sm:block" aria-hidden="true" />
            </>}
            items={[
              { label: t('common.profile'), icon: UserRound, onSelect: () => onNavigate('Profile') },
              { label: t('common.team'), icon: UsersRound, onSelect: () => onNavigate('Team') },
              { label: t('common.logout'), icon: LogOut, divider: true, danger: true, onSelect: onLogout },
            ]}
          />
        ) : <div className="flex items-center gap-2 sm:gap-3">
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
        </div>}
      </div>
    </header>
  )
}
