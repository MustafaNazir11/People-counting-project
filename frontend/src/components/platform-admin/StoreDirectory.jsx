import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, Globe2, MapPin, Store as StoreIcon, Users } from 'lucide-react'
import { countryName, filterUsers, userCountsByStore } from '../../utils/hierarchy'
import { groupLocations } from '../../utils/orgOverview'
import { formatInstant } from '../org-overview/format'
import { Alert, Avatar, Badge, Card, EmptyState, Menu, SearchInput, SkeletonRows, Table, iconBtn, selectCls, td } from './ui'

// Country > Location > Store > User browser. Read-only unless rowMenu is given; the data is
// already scoped to one organization by the API, so this only groups and filters it.
// location: { key, name, storeIds } of the open location.
const ALL = { country: null, location: null, storeId: null }

export default function StoreDirectory({ title, description, actions, orgName, stores, users, error, rowMenu }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const [sel, setSel] = useState(ALL)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('all')
  const [multiOnly, setMultiOnly] = useState(false)

  const loading = !stores || !users
  const storesById = new Map((stores ?? []).map((s) => [s.id, s]))
  const groups = groupLocations(stores ?? [], locale)
  const counts = userCountsByStore(users ?? [])
  const rows = loading ? [] : filterUsers(users, { query, status, multiOnly, country: sel.country, storeIds: sel.location?.storeIds, storeId: sel.storeId }, storesById)
  const store = storesById.get(sel.storeId)
  const filtered = query || status !== 'all' || multiOnly
  const cols = rowMenu ? 7 : 6

  const toggle = (code) => setCollapsed((prev) => {
    const next = new Set(prev)
    next.has(code) ? next.delete(code) : next.add(code)
    return next
  })

  return (
    <Card title={title} description={description} actions={actions}>
      {error && <div className="px-5 pt-4"><Alert>{error}</Alert></div>}
      <div className="grid lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label={t('directory.hierarchy')} className="border-b border-line p-3 lg:max-h-[42rem] lg:overflow-y-auto lg:border-b-0 lg:border-e">
          <TreeItem icon={Users} label={t('directory.allUsers')} meta={users?.length} active={!sel.country && sel.storeId == null} onClick={() => setSel(ALL)} />
          {loading && !error && <div className="mt-3 space-y-2 px-2" aria-hidden="true">{[1, 2, 3].map((i) => <div key={i} className="h-4 rounded bg-sand motion-safe:animate-pulse" />)}</div>}
          {!loading && groups.length === 0 && <p className="px-2 py-3 text-sm text-muted">{t('directory.noStores')}</p>}
          {groups.map((g) => {
            const open = !collapsed.has(g.code)
            return (
              <div key={g.code} className="mt-1">
                <div className="flex items-center gap-0.5">
                  <button type="button" className={iconBtn} aria-expanded={open} aria-label={t(open ? 'directory.collapse' : 'directory.expand', { name: g.name })} onClick={() => toggle(g.code)}>
                    {open ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} className="rtl:rotate-180" aria-hidden="true" />}
                  </button>
                  <TreeItem icon={Globe2} label={g.name} meta={t('directory.storeCount', { count: g.stores.length })} active={sel.country === g.code && !sel.location} onClick={() => setSel({ ...ALL, country: g.code })} />
                </div>
                {open && (
                  <ul className="ms-4 mt-0.5 space-y-0.5 border-s border-line ps-2">
                    {g.malls.map((m) => {
                      const shown = !collapsed.has(m.key)
                      const name = m.name || t('directory.noLocation')
                      const location = { key: m.key, name, storeIds: new Set(m.stores.map((s) => s.id)) }
                      return (
                        <li key={m.key}>
                          <div className="flex items-center gap-0.5">
                            <button type="button" className={iconBtn} aria-expanded={shown} aria-label={t(shown ? 'directory.collapse' : 'directory.expand', { name })} onClick={() => toggle(m.key)}>
                              {shown ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} className="rtl:rotate-180" aria-hidden="true" />}
                            </button>
                            <TreeItem icon={MapPin} label={name} meta={m.stores.length} metaLabel={t('directory.storeCount', { count: m.stores.length })} active={sel.location?.key === m.key && sel.storeId == null} onClick={() => setSel({ country: g.code, location, storeId: null })} />
                          </div>
                          {shown && (
                            <ul className="ms-4 mt-0.5 space-y-0.5 border-s border-line ps-3">
                              {m.stores.map((s) => (
                                <li key={s.id}>
                                  <TreeItem
                                    icon={StoreIcon}
                                    label={s.name}
                                    inactive={!s.is_active && t('directory.inactive')}
                                    meta={counts.get(s.id) ?? 0}
                                    metaLabel={t('directory.userCount', { count: counts.get(s.id) ?? 0 })}
                                    active={sel.storeId === s.id}
                                    onClick={() => setSel({ country: g.code, location, storeId: s.id })}
                                  />
                                </li>
                              ))}
                            </ul>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}
        </nav>

        <div className="min-w-0">
          <div className="space-y-3 border-b border-line px-4 py-3">
            <nav aria-label={t('directory.breadcrumb')}>
              <ol className="flex flex-wrap items-center gap-1 text-sm">
                <Crumb current={!sel.country} onClick={() => setSel(ALL)}>{orgName || t('directory.organization')}</Crumb>
                {sel.country && <Crumb current={!sel.location} onClick={() => setSel({ ...ALL, country: sel.country })}>{countryName(sel.country, locale)}</Crumb>}
                {sel.location && <Crumb current={!store} onClick={() => setSel({ ...sel, storeId: null })}>{sel.location.name}</Crumb>}
                {store && <Crumb current>{store.name}</Crumb>}
              </ol>
            </nav>
            {store && (
              <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
                <span>{store.location || t('directory.noLocation')}</span>
                <Badge tone={store.is_active ? 'success' : 'neutral'}>{store.is_active ? t('directory.active') : t('directory.inactive')}</Badge>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput value={query} onChange={setQuery} placeholder={t('directory.search')} />
              <select className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t('directory.status')}>
                <option value="all">{t('directory.allStatuses')}</option>
                <option value="active">{t('directory.active')}</option>
                <option value="inactive">{t('directory.inactive')}</option>
              </select>
              <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-sm text-ink hover:bg-subtle">
                <input type="checkbox" className="accent-navy" checked={multiOnly} onChange={(e) => setMultiOnly(e.target.checked)} />
                {t('directory.multiOnly')}
              </label>
            </div>
          </div>

          {!loading && users.length === 0 ? (
            <EmptyState icon={Users} title={t('directory.noUsers')} description={t('directory.noUsersHint')} />
          ) : (
            <Table head={[t('directory.user'), t('directory.email'), t('directory.role'), t('directory.stores'), t('directory.status'), t('directory.lastSignIn'), ...(rowMenu ? [{ label: <span className="sr-only">{t('directory.actions')}</span>, className: 'sticky end-0 w-12 bg-subtle' }] : [])]}>
              {loading && !error && <SkeletonRows cols={cols} />}
              {rows.map((u) => (
                <tr key={u.id} className="transition-colors hover:bg-subtle">
                  <td className={td}>
                    <div className="flex items-center gap-3">
                      <Avatar name={u.name} />
                      <div className="min-w-0">
                        <p className="font-medium text-ink">{u.name}</p>
                        {u.designation && <p className="text-xs text-muted">{u.designation}</p>}
                      </div>
                    </div>
                  </td>
                  <td className={`${td} text-body`}>{u.email}</td>
                  <td className={td}><Badge tone={u.role === 'org_admin' ? 'info' : 'neutral'} dot={false}>{t(`profile.roles.${u.role}`, u.role)}</Badge></td>
                  <td className={td}><StoresCell user={u} storesById={storesById} locale={locale} t={t} /></td>
                  <td className={td}><Badge tone={u.is_active ? 'success' : 'neutral'}>{u.is_active ? t('directory.active') : t('directory.inactive')}</Badge></td>
                  <td className={`${td} whitespace-nowrap text-body`}>{u.last_login_at ? formatInstant(u.last_login_at, { year: 'numeric' }) : <span className="text-muted">{t('directory.neverSignedIn')}</span>}</td>
                  {rowMenu && <td className={`${td} sticky end-0 bg-surface text-end`}>{rowMenu(u).length > 0 && <Menu label={t('directory.actionsFor', { name: u.name })} items={rowMenu(u)} />}</td>}
                </tr>
              ))}
              {!loading && rows.length === 0 && (
                <tr><td colSpan={cols} className="px-4 py-10 text-center text-sm text-muted">
                  {filtered ? t('directory.noMatches') : t(store ? 'directory.noStoreUsers' : sel.location ? 'directory.noLocationUsers' : 'directory.noCountryUsers')}
                </td></tr>
              )}
            </Table>
          )}
          {sel.country && !loading && (
            <p className="border-t border-line px-4 py-2.5 text-xs text-muted">{t('directory.adminsNote')}</p>
          )}
        </div>
      </div>
    </Card>
  )
}

function TreeItem({ icon: Icon, label, meta, metaLabel, inactive, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'true' : undefined}
      className={`flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-start text-sm transition-colors ${active ? 'bg-navy/[0.06] font-medium text-ink' : 'text-body hover:bg-subtle'}`}
    >
      <Icon size={15} strokeWidth={1.75} className={active ? 'text-navy' : 'text-faint'} aria-hidden="true" />
      <span className={`min-w-0 flex-1 truncate ${inactive ? 'text-muted line-through decoration-faint' : ''}`}>{label}</span>
      {inactive && <span className="sr-only">({inactive})</span>}
      {meta != null && (
        <span className="shrink-0 text-xs tabular-nums text-muted" aria-label={metaLabel}>{meta}</span>
      )}
    </button>
  )
}

function Crumb({ current, onClick, children }) {
  return (
    <li className="flex items-center gap-1">
      {current
        ? <span aria-current="page" className="font-medium text-ink">{children}</span>
        : <button type="button" className="text-muted hover:text-ink hover:underline" onClick={onClick}>{children}</button>}
      {!current && <ChevronRight size={14} className="text-faint rtl:rotate-180" aria-hidden="true" />}
    </li>
  )
}

function StoresCell({ user, storesById, locale, t }) {
  if (user.role === 'org_admin') return <span className="text-sm text-muted">{t('directory.allStores')}</span>
  const assigned = user.store_ids.map((id) => storesById.get(id)).filter(Boolean)
  if (assigned.length === 0) return <Badge tone="warning">{t('directory.noAssignedStores')}</Badge>
  if (assigned.length === 1) {
    const [s] = assigned
    return (
      <span className="text-sm">
        <span className={s.is_active ? 'text-ink' : 'text-muted line-through'}>{s.name}</span>
        <span className="text-muted"> · {countryName(s.country_code, locale)}</span>
      </span>
    )
  }
  const label = assigned.map((s) => `${s.name} (${countryName(s.country_code, locale)})`).join(', ')
  return (
    <div className="min-w-0" title={label}>
      <Badge tone="info" dot={false}>{t('directory.storeCount', { count: assigned.length })}</Badge>
      <p className="mt-0.5 max-w-56 truncate text-xs text-muted">{label}</p>
    </div>
  )
}
