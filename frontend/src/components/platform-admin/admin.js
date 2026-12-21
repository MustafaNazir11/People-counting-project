import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../../api'
import { daysInRange, kuwaitToday } from '../../utils/periods'

export const API = '/platform-admin'

export function useLoad(path, token) {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const reload = useCallback(() => {
    apiFetch(path, token).then(
      (d) => { setData(d); setError('') },
      (e) => setError(e.message)
    )
  }, [path, token])
  useEffect(reload, [reload])
  return [data, reload, error]
}

// Runs a mutation, reloads on success and returns a truthy result (undefined on error, which is shown).
export function useAction(reload) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const run = async (fn, success) => {
    setError('')
    setBusy(true)
    try {
      const result = await fn()
      reload()
      if (success) toast(success)
      return result ?? true
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }
  return [run, error, busy]
}

export const toast = (message) => window.dispatchEvent(new CustomEvent('admin:toast', { detail: message }))

// Labels for the backend's license_status (see account.license_status): informational, never enforced.
export const LICENSE = {
  active: { label: 'Active', tone: 'success' },
  expiring_soon: { label: 'Expiring soon', tone: 'warning' },
  expired: { label: 'Expired', tone: 'danger' },
  none: { label: 'Not set', tone: 'neutral' },
}

export const daysLeft = (end) => (end ? daysInRange(kuwaitToday(), end) - 1 : null)

export const formatDate = (d) =>
  d ? new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—'

export const initials = (name = '') =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?'
