import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRightLeft, Pencil, Power, Trash2 } from 'lucide-react'
import { apiSend } from '../../api'
import { useAction } from '../platform-admin/admin'
import { ConfirmDialog, Modal } from '../platform-admin/ui'
import { CredentialsModal, MoveSensorForm, SensorModal } from './forms'

const BASE = '/organization'

// An org admin's sensor actions, for the Sensors page and a store's sensor list.
// Returns { add, menuFor(sensor), dialogs, error }.
export default function useSensorActions({ token, stores, store, reload }) {
  const { t } = useTranslation()
  const [run, error] = useAction(reload)
  const [adding, setAdding] = useState(false)
  const [created, setCreated] = useState(null)
  const [editing, setEditing] = useState(null)
  const [moving, setMoving] = useState(null)
  const [confirm, setConfirm] = useState(null)

  const setEnabled = (s, on) => run(() => apiSend('PATCH', `${BASE}/sensors/${s.id}/status`, token, { is_enabled: on }), t(on ? 'manage.sensorActivated' : 'manage.sensorDeactivated', { name: s.name }))
  const deactivate = (s) => setConfirm({
    title: t('manage.deactivateNamed', { name: s.name }),
    message: t(['active', 'expiring_soon'].includes(s.license_status) ? 'manage.deactivateSensorHint' : 'manage.deactivateUnlicensedHint'),
    confirmLabel: t('manage.deactivate'), danger: true, onConfirm: () => setEnabled(s, false),
  })
  const remove = (s) => setConfirm({
    title: t('manage.deleteNamed', { name: s.name }), message: t('manage.deleteSensorHint'),
    confirmLabel: t('manage.delete'), danger: true,
    onConfirm: () => run(() => apiSend('DELETE', `${BASE}/sensors/${s.id}`, token), t('manage.deleted', { name: s.name })),
  })

  return {
    error,
    add: () => setAdding(true),
    menuFor: (s) => [
      { label: t('common.edit'), icon: Pencil, onSelect: () => setEditing(s) },
      { label: t('manage.moveSensor'), icon: ArrowRightLeft, onSelect: () => setMoving(s) },
      s.is_enabled
        ? { label: t('manage.deactivate'), icon: Power, onSelect: () => deactivate(s) }
        : { label: t('manage.activate'), icon: Power, disabled: s.activation !== 'ready', onSelect: () => setEnabled(s, true) },
      { label: t('manage.delete'), icon: Trash2, danger: true, divider: true, onSelect: () => remove(s) },
    ],
    dialogs: (
      <>
        <SensorModal open={adding} onClose={() => setAdding(false)} token={token} base={BASE} store={store} stores={stores} reload={reload} onCreated={setCreated} />
        <SensorModal open={!!editing} sensor={editing} onClose={() => setEditing(null)} token={token} base={BASE} reload={reload} />
        <Modal open={!!moving} onClose={() => setMoving(null)} title={t('manage.moveNamed', { name: moving?.name })}>
          {moving && <MoveSensorForm token={token} base={BASE} sensor={moving} stores={stores} reload={reload} onClose={() => setMoving(null)} />}
        </Modal>
        <CredentialsModal created={created} onClose={() => setCreated(null)} />
        <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      </>
    ),
  }
}
