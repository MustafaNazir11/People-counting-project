// Whether a sensor may count, and if not, why. sensor: a /sensors/ row; the server decides and enforces `activation`.
// Returns { key, tone }: key names the texts manage.state.<key> and manage.why.<key>.
export function sensorOperation(sensor, store) {
  if (store && !store.is_active) return { key: 'storeInactive', tone: 'neutral' }
  if (sensor.activation === 'active') return { key: 'active', tone: 'success' }
  if (sensor.activation === 'ready') return { key: 'ready', tone: 'info' }
  const key = { expired: 'expired', scheduled: 'scheduled' }[sensor.license_status] ?? 'unlicensed'
  return { key, tone: key === 'expired' ? 'danger' : 'warning' }
}
