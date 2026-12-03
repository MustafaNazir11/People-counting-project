import { useCallback, useEffect, useState } from 'react'
import { apiFetch, apiPost, apiSend } from '../api'

// Saved report events (named date ranges) shared by the user's organization.
export default function useSavedEvents(token) {
  const [events, setEvents] = useState([])
  const [error, setError] = useState('')

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    apiFetch('/reports/events', token, { signal: controller.signal })
      .then((data) => setEvents(data.events))
      .catch((err) => { if (err.name !== 'AbortError') setError(err.message) })
    return () => controller.abort()
  }, [token])

  const create = useCallback(async (body) => {
    const ev = await apiPost('/reports/events', token, body)
    setEvents((prev) => [ev, ...prev])
    return ev
  }, [token])

  const update = useCallback(async (id, body) => {
    const ev = await apiSend('PUT', `/reports/events/${id}`, token, body)
    setEvents((prev) => prev.map((e) => (e.id === id ? ev : e)))
    return ev
  }, [token])

  const remove = useCallback(async (id) => {
    await apiSend('DELETE', `/reports/events/${id}`, token)
    setEvents((prev) => prev.filter((e) => e.id !== id))
  }, [token])

  return { events, error, create, update, remove }
}
