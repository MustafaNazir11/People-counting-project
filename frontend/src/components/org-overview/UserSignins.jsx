import { useTranslation } from 'react-i18next'
import { Badge, Card, btnSecondary } from '../platform-admin/ui'
import DataTable from './DataTable'
import { formatInstant } from './format'

// users: /account/directory users in scope. Longest-idle accounts matter most, so the table can sort either way.
export default function UserSignins({ users = [], storesById, loading, onViewAll }) {
  const { t } = useTranslation()
  const role = (u) => t(`profile.roles.${u.role}`, u.role)
  const stores = (u) => (u.role === 'org_admin' ? t('directory.allStores')
    : u.store_ids.map((id) => storesById.get(id)?.name).filter(Boolean).join(', ') || t('directory.noAssignedStores'))

  const columns = [
    { key: 'name', label: t('directory.user'), value: (u) => u.name, render: (u) => <><bdi className="font-medium text-ink">{u.name}</bdi><span className="block text-xs text-muted"><bdi>{u.email}</bdi></span></> },
    { key: 'role', label: t('directory.role'), hide: 'hidden md:table-cell', value: role, render: (u) => <>{role(u)}{u.designation && <span className="block text-xs text-muted"><bdi>{u.designation}</bdi></span>}</> },
    { key: 'stores', label: t('directory.stores'), hide: 'hidden lg:table-cell', render: (u) => <span className="block max-w-72 truncate" title={stores(u)}><bdi>{stores(u)}</bdi></span> },
    { key: 'status', label: t('org.account'), hide: 'hidden sm:table-cell', value: (u) => Number(u.is_active), render: (u) => <Badge tone={u.is_active ? 'success' : 'neutral'}>{t(u.is_active ? 'directory.active' : 'directory.inactive')}</Badge> },
    { key: 'last', label: t('directory.lastSignIn'), end: true, value: (u) => u.last_login_at, render: (u) => (u.last_login_at
      ? <time dateTime={u.last_login_at} className="whitespace-nowrap">{formatInstant(u.last_login_at, { year: 'numeric' })}</time>
      : <span className="text-muted">{t('directory.neverSignedIn')}</span>) },
  ]

  return (
    <Card title={t('org.signIns')} description={t('org.signInsDesc')} actions={<button type="button" className={btnSecondary} onClick={onViewAll}>{t('common.team')}</button>}>
      <DataTable columns={columns} rows={users.map((u) => ({ ...u, key: u.id }))} loading={loading} limit={8} sort={{ key: 'last', desc: true }} empty={t('directory.noUsers')} />
      <p className="border-t border-line px-5 py-2.5 text-xs text-muted">{t('org.signInsNote')}</p>
    </Card>
  )
}
