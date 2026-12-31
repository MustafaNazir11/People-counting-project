import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Eye, KeyRound, Pencil, Plus, SlidersHorizontal, Store, Trash2, UserCheck, UserX } from 'lucide-react'
import { apiSend } from '../api'
import { AddUserForm, ChangePasswordForm, EditAccessForm, EditUserForm } from '../components/management/forms'
import { formatInstant } from '../components/org-overview/format'
import { useAction, useLoad } from '../components/platform-admin/admin'
import StoreDirectory from '../components/platform-admin/StoreDirectory'
import { Alert, Badge, ConfirmDialog, Modal, ModalBody, ModalFooter, Toaster, btn, btnSecondary } from '../components/platform-admin/ui'
import { FEATURES } from '../utils/features'
import { countryName } from '../utils/hierarchy'

const BASE = '/organization'

// Org admins manage their organization's users. userId: the signed-in admin, who cannot deactivate or delete themselves.
export default function Team({ token, userId }) {
  const { t } = useTranslation()
  const [data, reload, error] = useLoad('/account/directory', token)
  const [run, actionError] = useAction(reload)
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState(null) // { form, user }: the dialog shown for a user
  const [confirm, setConfirm] = useState(null)
  const close = () => setOpen(null)
  const show = (form, user) => () => setOpen({ form, user })
  const stores = data?.stores

  const toggle = (u) => {
    const send = () => run(() => apiSend('PATCH', `${BASE}/managers/${u.id}/status`, token, { is_active: !u.is_active }), t(u.is_active ? 'manage.userDeactivated' : 'manage.userActivated', { name: u.name }))
    if (!u.is_active) return send()
    setConfirm({ title: t('manage.deactivateNamed', { name: u.name }), message: t('manage.deactivateUserHint', { email: u.email }), confirmLabel: t('manage.deactivate'), danger: true, onConfirm: send })
  }
  const remove = (u) => setConfirm({
    title: t('manage.deleteNamed', { name: u.name }), message: t('manage.deleteUserHint'), confirmLabel: t('manage.delete'), danger: true,
    onConfirm: () => run(() => apiSend('DELETE', `${BASE}/managers/${u.id}`, token), t('manage.deleted', { name: u.name })),
  })
  const menuFor = (u) => {
    const storeUser = u.role === 'store_user'
    return [
      { label: t('manage.viewDetails'), icon: Eye, onSelect: show('details', u) },
      { label: t('common.edit'), icon: Pencil, onSelect: show('edit', u) },
      storeUser && { label: t('manage.assignStores'), icon: Store, onSelect: show('stores', u) },
      storeUser && { label: t('team.editAccess'), icon: SlidersHorizontal, onSelect: show('pages', u) },
      storeUser && { label: t('manage.changePassword'), icon: KeyRound, onSelect: show('password', u) },
      u.id !== userId && { label: t(u.is_active ? 'manage.deactivate' : 'manage.activate'), icon: u.is_active ? UserX : UserCheck, divider: true, onSelect: () => toggle(u) },
      u.id !== userId && { label: t('manage.delete'), icon: Trash2, danger: true, onSelect: () => remove(u) },
    ].filter(Boolean)
  }
  const user = open?.user
  const dialogs = {
    details: { title: user?.name, description: user?.email },
    edit: { title: t('manage.editNamed', { name: user?.name }) },
    stores: { title: t('manage.storesFor', { name: user?.name }), description: t('manage.storesForHint') },
    pages: { title: t('team.accessTitle', { name: user?.name }), description: t('team.accessHint') },
    password: { title: t('manage.changePassword'), description: t('manage.changePasswordHint', { name: user?.name, email: user?.email }) },
  }
  const form = { token, base: BASE, user, reload, onClose: close }

  return (
    <div>
      <h3 className="text-2xl font-semibold">{t('team.title')}</h3>
      <p className="mt-1 text-sm text-slate-500">{t('team.subtitle')}</p>
      <div className="mt-6">
        <StoreDirectory
          title={t('team.directory')}
          description={t('team.hint')}
          orgName={data?.organization}
          stores={stores}
          actions={<button className={btn} disabled={!data} onClick={() => setAdding(true)}><Plus size={16} aria-hidden="true" /> {t('manage.addUser')}</button>}
          users={data?.users}
          error={error || actionError}
          rowMenu={menuFor}
        />
      </div>
      <Modal open={adding} onClose={() => setAdding(false)} title={t('manage.addUser')} description={t('manage.addUserHint')}>
        <AddUserForm token={token} createPath={`${BASE}/managers`} stores={stores} defaultRole="store_user" reload={reload} onClose={() => setAdding(false)} />
      </Modal>
      <Modal open={!!open} onClose={close} {...dialogs[open?.form]}>
        {open?.form === 'details' && <UserDetails user={user} stores={stores} />}
        {open?.form === 'edit' && <EditUserForm {...form} />}
        {open?.form === 'stores' && <EditAccessForm {...form} stores={stores} />}
        {open?.form === 'pages' && <PageAccessForm {...form} />}
        {open?.form === 'password' && <ChangePasswordForm {...form} />}
      </Modal>
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      <Toaster />
    </div>
  )
}

function UserDetails({ user, stores }) {
  const { t, i18n } = useTranslation()
  const isAdmin = user.role === 'org_admin'
  const own = stores.filter((s) => user.store_ids.includes(s.id))
  const rows = [
    [t('directory.role'), t(`profile.roles.${user.role}`)],
    [t('profile.designation'), user.designation || '—'],
    [t('directory.status'), <Badge key="status" tone={user.is_active ? 'success' : 'neutral'}>{t(user.is_active ? 'directory.active' : 'directory.inactive')}</Badge>],
    [t('directory.lastSignIn'), user.last_login_at ? formatInstant(user.last_login_at, { year: 'numeric' }) : t('directory.neverSignedIn')],
    [t('directory.stores'), isAdmin ? t('profile.allStoresAccess') : own.length === 0 ? t('directory.noAssignedStores') : (
      <ul key="stores" className="space-y-1">
        {own.map((s) => <li key={s.id}><bdi>{s.name}</bdi> <span className="text-muted">· {[s.location, countryName(s.country_code, i18n.language)].filter(Boolean).join(' · ')}{!s.is_active && ` · ${t('directory.inactive')}`}</span></li>)}
      </ul>
    )],
    !isAdmin && [t('manage.blockedPages'), user.disabled_features.map((f) => t(`common.${f.toLowerCase()}`)).join(', ') || t('manage.none')],
  ].filter(Boolean)
  return (
    <ModalBody>
      <dl className="grid gap-x-4 gap-y-3 text-sm sm:grid-cols-[9rem_1fr]">
        {rows.map(([label, value]) => <div key={label} className="contents"><dt className="text-muted">{label}</dt><dd className="text-ink">{value}</dd></div>)}
      </dl>
    </ModalBody>
  )
}

function PageAccessForm({ token, user, reload, onClose }) {
  const { t } = useTranslation()
  const [run, error, busy] = useAction(reload)
  const [disabled, setDisabled] = useState(user.disabled_features)
  const toggle = (f) => setDisabled(disabled.includes(f) ? disabled.filter((x) => x !== f) : [...disabled, f])

  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PUT', `/account/users/${user.id}/features`, token, { disabled_features: disabled }), t('team.accessSaved', { name: user.name }))) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <div className="divide-y divide-line rounded-lg border border-line">
          {FEATURES.map((f) => (
            <label key={f} className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm text-ink hover:bg-subtle">
              <input type="checkbox" className="accent-navy" checked={!disabled.includes(f)} onChange={() => toggle(f)} />
              {t(`common.${f.toLowerCase()}`)}
            </label>
          ))}
        </div>
        <p className="text-xs text-muted">{t('team.alwaysOn')}</p>
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
        <button className={btn} disabled={busy}>{t('common.save')}</button>
      </ModalFooter>
    </form>
  )
}
