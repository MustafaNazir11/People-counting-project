
import { useTranslation } from 'react-i18next'
import {
  LayoutDashboard,
  Store,
  Camera,
  CalendarDays,
  ChartNoAxesCombined,
  FileText,
  GitCompareArrows,
  UserRound,
  UsersRound,
} from 'lucide-react'
import LanguageToggle from './LanguageToggle'

export default function Sidebar({ activePage, setActivePage, role, disabled = [] }) {
  const { t } = useTranslation()
  const isOrgAdmin = role === 'org_admin'

  const navigation = [
    { label: 'Overview',       labelKey: 'common.overview',      icon: LayoutDashboard },
    { label: 'Analytics',      labelKey: 'common.analytics',     icon: ChartNoAxesCombined },
    { label: 'Comparison',     labelKey: 'common.comparison',    icon: GitCompareArrows },
    { label: 'Stores',         labelKey: 'common.stores',        icon: Store },
    { label: 'Sensors',        labelKey: 'common.sensors',       icon: Camera },
    { label: 'Reports',        labelKey: 'common.reports',       icon: FileText },
    { label: 'Events',         labelKey: 'common.events',        icon: CalendarDays },
    // Display only; GET /account/directory enforces org_admin on the server.
    ...(isOrgAdmin ? [{ label: 'Team', labelKey: 'common.team', icon: UsersRound }] : []),
    { label: 'Profile',        labelKey: 'common.profile',       icon: UserRound },
  ].filter(({ label }) => !disabled.includes(label)) // pages the org admin switched off for this user

  return (
    <>
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col overflow-y-auto border-e border-white/5 bg-navy p-5 text-white">
        <div className="mb-10 flex items-center gap-3">
          {/* White tile: the logo file has a white background. */}
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white">
            <img src="/logo.png" alt="" width="28" height="28" />
          </div>
          <div>
            <h1 className="font-semibold text-white">{t('common.peopleCounting')}</h1>
            <p className="text-xs text-white/55">{t(isOrgAdmin ? 'org.management' : 'common.storeManagement')}</p>
          </div>
        </div>

        <p className="mb-3 px-3 text-xs font-semibold uppercase tracking-wider text-white/40">
          {t('common.workspace')}
        </p>

        <nav className="flex-1 space-y-1">
          {navigation.map(({ label, labelKey, icon: Icon }) => (
            <button
              key={label}
              onClick={() => setActivePage(label)}
              className={`relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-colors duration-150 ${
                activePage === label
                  ? 'bg-gold/12 font-medium text-white before:absolute before:inset-y-2 before:start-0 before:w-[3px] before:rounded-full before:bg-gold'
                  : 'text-white/65 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon size={18} strokeWidth={1.75} className={activePage === label ? 'text-gold' : 'text-white/45'} aria-hidden="true" />
              <span className="flex-1 text-start">{t(labelKey)}</span>
            </button>
          ))}
        </nav>

        <LanguageToggle dark className="mt-6 justify-center" />

        <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-4">
          <p className="text-sm font-medium">{t(isOrgAdmin ? 'org.workspace' : 'common.storeWorkspace')}</p>
          <p className="mt-1 text-xs leading-5 text-white/55">
            {t(isOrgAdmin ? 'org.workspaceHint' : 'common.monitorSensors')}
          </p>
        </div>
      </aside>
    </>
  )
}
