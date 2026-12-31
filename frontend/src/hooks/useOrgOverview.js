import { useCallback, useEffect, useState } from 'react'
import { apiFetch, apiPost } from '../api'
import { footfallRequests, mergeFootfall } from '../utils/orgOverview'

const REFRESH_MS = 5 * 60 * 1000
// Server-local wall clock; only used when there is no report to read it from.
const kuwaitNow = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kuwait' }).replace(' ', 'T')

// Everything the organization Overview shows, from existing endpoints. `plan` is footfallPlan()'s result.
export default function useOrgOverview(token, plan) {
  const [refreshKey, setRefreshKey] = useState(0)
  const [base, setBase] = useState(null) // { directory, sensors, lines, logs, error, refreshKey }
  const [footfall, setFootfall] = useState(null) // { key, data, now, error, base }
  const planKey = JSON.stringify(plan)
  const refresh = useCallback(() => setRefreshKey((k) => k + 1), [])

  useEffect(() => {
    const id = setInterval(refresh, REFRESH_MS)
    return () => clearInterval(id)
  }, [refresh])

  useEffect(() => {
    const controller = new AbortController()
    const get = (path) => apiFetch(path, token, { signal: controller.signal })
    // One failing source must not blank the others.
    Promise.allSettled([get('/account/directory'), get('/sensors/'), get('/reports/lines'), get('/account/activity-logs?limit=200')])
      .then(([directory, sensors, lines, logs]) => {
        if (controller.signal.aborted) return
        setBase((prev) => ({
          refreshKey,
          directory: directory.value ?? prev?.directory ?? null,
          sensors: sensors.value ?? prev?.sensors ?? null,
          lines: lines.value?.lines ?? null,
          logs: logs.value?.logs ?? prev?.logs ?? null,
          logsError: logs.reason?.message ?? '',
          error: [directory, sensors, lines].find((r) => r.reason)?.reason.message ?? '',
        }))
      })
    return () => controller.abort()
  }, [token, refreshKey])

  useEffect(() => {
    if (!base?.lines) return
    const controller = new AbortController()
    const requests = footfallRequests(base.lines, JSON.parse(planKey))
    Promise.all(requests.map((body) => apiPost('/reports/preview', token, body, { signal: controller.signal })))
      .then((reports) => setFootfall({ key: planKey, base, data: mergeFootfall(reports), now: reports[0]?.generated_at_local ?? kuwaitNow(), error: '' }))
      .catch((err) => {
        // Keep the last good figures of the same period on screen, with the error above them.
        if (!controller.signal.aborted) setFootfall((prev) => ({ ...(prev?.key === planKey ? prev : { data: null, now: null }), key: planKey, base, error: err.message }))
      })
    return () => controller.abort()
  }, [token, base, planKey])

  const current = footfall?.key === planKey ? footfall : null
  const failed = !!base && !base.lines
  return {
    directory: base?.directory ?? null,
    sensors: base?.sensors ?? null,
    logs: base?.logs ?? null,
    logsError: base?.logsError ?? '',
    footfall: current?.data ?? null,
    now: current?.now ?? null,
    // False once an answer (or an error) for this period has arrived.
    pending: !current && !failed,
    refreshing: base?.refreshKey !== refreshKey || (!failed && (!current || current.base !== base)),
    error: base?.error || current?.error || '',
    refresh,
  }
}
