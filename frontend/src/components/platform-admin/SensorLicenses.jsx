import { useState } from 'react'
import { CalendarClock } from 'lucide-react'
import { apiPost, apiSend } from '../../api'
import { addDays, kuwaitToday } from '../../utils/periods'
import { API, LICENSE, formatDate, useAction, useLoad } from './admin'
import {
  Alert, Badge, Card, ConfirmDialog, EmptyState, Field, Modal, ModalBody, ModalFooter, PageHeader, SkeletonRows, Table,
  btn, btnSecondary, inputCls, td,
} from './ui'

export function LicenseCell({ status, end }) {
  const license = LICENSE[status] ?? LICENSE.none
  return (
    <>
      <Badge tone={license.tone} dot={false}>{license.label}</Badge>
      {end && <p className="mt-0.5 whitespace-nowrap text-xs text-muted">{status === 'expired' ? 'Expired' : 'Expires'} {formatDate(end)}</p>}
    </>
  )
}

// sensor: { id, name, license_end_date } or null when closed. Saving also approves the sensor's pending request.
export function SensorLicenseModal({ sensor, token, reload, onClose }) {
  return (
    <Modal open={!!sensor} onClose={onClose} title={`License for ${sensor?.name}`} description="Renew after the service provider confirms payment. Saving approves any pending renewal request for this sensor.">
      {sensor && <LicenseForm key={sensor.id} sensor={sensor} token={token} reload={reload} onClose={onClose} />}
    </Modal>
  )
}

function LicenseForm({ sensor, token, reload, onClose }) {
  const [run, error, busy] = useAction(reload)
  const today = kuwaitToday()
  // A renewal continues from the current term, or starts today if there is none or it has ended.
  const [start, setStart] = useState(sensor.license_end_date >= today ? addDays(sensor.license_end_date, 1) : today)
  const [end, setEnd] = useState('')

  async function submit(e) {
    e.preventDefault()
    if (await run(() => apiSend('PATCH', `${API}/sensors/${sensor.id}/license`, token, { license_start_date: start, license_end_date: end }), `License saved for ${sensor.name}`)) onClose()
  }

  return (
    <form onSubmit={submit}>
      <ModalBody>
        <p className="text-sm text-body">Current expiry: <span className="font-medium text-ink">{formatDate(sensor.license_end_date)}</span></p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Start date"><input className={inputCls} type="date" required value={start} onChange={(e) => setStart(e.target.value)} /></Field>
          <Field label="Expiry date" hint="Last day the license is valid."><input className={inputCls} type="date" required min={start || undefined} value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
        </div>
        <Alert>{error}</Alert>
      </ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>Cancel</button>
        <button className={btn} disabled={busy}>{busy ? 'Saving…' : 'Save license'}</button>
      </ModalFooter>
    </form>
  )
}

// The columns both tables share: sensor, organization, service provider and license.
function SensorCells({ row: r }) {
  return (
    <>
      <td className={td}>
        <p className="font-medium text-ink">{r.sensor_name}</p>
        <p className="font-mono text-xs text-muted">{r.serial_number}</p>
      </td>
      <td className={td}>
        <p className="text-ink">{r.organization_name}</p>
        <p className="text-xs text-muted">{r.store_name}</p>
      </td>
      <td className={td}>
        <p className="text-ink">{r.service_provider_name || (r.service_provider_email ? '' : 'Not recorded')}</p>
        {r.service_provider_email && <a className="text-xs text-blue hover:underline" href={`mailto:${r.service_provider_email}`}>{r.service_provider_email}</a>}
      </td>
      <td className={td}><LicenseCell status={r.license_status} end={r.license_end_date} /></td>
    </>
  )
}

const HEAD = ['Sensor', 'Organization', 'Service provider', 'Current license']
const ACTIONS = { label: <span className="sr-only">Actions</span> }

// onChange: tells the sidebar to refresh its count of waiting requests.
export default function LicenseRequests({ token, onChange }) {
  const [data, reloadRequests, loadError] = useLoad(`${API}/license-requests`, token)
  const [due, reloadDue, dueError] = useLoad(`${API}/expiring-licenses`, token)
  const reload = () => { reloadRequests(); reloadDue(); onChange() }
  const [run, error] = useAction(reload)
  const [renewing, setRenewing] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const requests = data?.requests
  const renew = (r) => setRenewing({ id: r.sensor_id, name: r.sensor_name, license_end_date: r.license_end_date })

  const decline = (r) => setConfirm({
    title: `Decline renewal for ${r.sensor_name}?`,
    message: `${r.organization_name} will see that the request was declined. The sensor's current license does not change.`,
    confirmLabel: 'Decline request',
    danger: true,
    onConfirm: () => run(() => apiPost(`${API}/license-requests/${r.id}/decline`, token, {}), 'Request declined'),
  })

  return (
    <div className="space-y-6">
      <PageHeader title="Licenses" description="Sensor license renewals: what organizations asked for, and what is due." />
      <Alert>{loadError || dueError || error}</Alert>
      <Card title="Renewal requests" description="Sent by organization admins and waiting for your decision.">
        {requests?.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No requests waiting" description="To renew without a request, open the organization's Sensors tab and choose Set license." />
        ) : (
          <Table head={[...HEAD, 'Requested', ACTIONS]}>
            {!data && !loadError && <SkeletonRows cols={6} />}
            {requests?.map((r) => (
              <tr key={r.id}>
                <SensorCells row={r} />
                <td className={td}>
                  <p className="whitespace-nowrap text-body">{new Date(r.created_at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</p>
                  <p className="text-xs text-muted">{r.requested_by || 'Deleted user'}</p>
                </td>
                <td className={td}>
                  <div className="flex justify-end gap-2">
                    <button className={btnSecondary} onClick={() => decline(r)}>Decline</button>
                    <button className={btn} onClick={() => renew(r)}>Renew</button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Card title="Expiring and expired" description="Sensors in use with less than 10% of their license term left, or none. Expired sensors stop counting until they are renewed.">
        {due?.sensors.length === 0 ? (
          <EmptyState icon={CalendarClock} title="Nothing due" description="Sensors without license dates are not listed here." />
        ) : (
          <Table head={[...HEAD, ACTIONS]}>
            {!due && !dueError && <SkeletonRows cols={5} />}
            {due?.sensors.map((s) => (
              <tr key={s.sensor_id}>
                <SensorCells row={s} />
                <td className={td}>
                  <div className="flex items-center justify-end gap-2">
                    {requests?.some((r) => r.sensor_id === s.sensor_id) && <Badge tone="info" dot={false}>Requested</Badge>}
                    <button className={btnSecondary} onClick={() => renew(s)}>Renew</button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <SensorLicenseModal sensor={renewing} token={token} reload={reload} onClose={() => setRenewing(null)} />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
    </div>
  )
}
