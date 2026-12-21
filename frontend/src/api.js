
const API_URL = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')

export async function apiFetch(path, token, { signal } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal,
  });

  await ensureOk(response)
  return response.json();
}

async function ensureOk(response) {
  if (response.status === 401) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('auth:expired'))
    }
    throw new Error("Session expired. Please log in again.");
  }

  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    // FastAPI validation errors (422) return a list of {msg} objects.
    const detail = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join('; ') : data.detail
    throw new Error(
      detail ||
      (response.status === 403
        ? 'You are not authorized to access this resource.'
        : `Request failed (HTTP ${response.status}).`)
    )
  }
}

// POST JSON; with { download: true } returns { blob, filename } for file responses.
export async function apiPost(path, token, body, { signal, download = false } = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: download ? '*/*' : 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    signal,
  })
  await ensureOk(response)
  if (!download) return response.json()
  const filename = /filename="([^"]+)"/.exec(response.headers.get('Content-Disposition') || '')?.[1]
  return { blob: await response.blob(), filename }
}

// PUT / DELETE JSON; returns the parsed body, or null for 204 No Content.
export async function apiSend(method, path, token, body) {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  await ensureOk(response)
  return response.status === 204 ? null : response.json()
}

// Audit-log a UI action for org admins; never blocks or breaks the action itself.
export function trackActivity(token, action, details) {
  apiSend('POST', '/account/activity', token, { action, details }).catch(() => {})
}

export async function loginManager(email, password, path = '/auth/login') {
  const formData = new URLSearchParams()
  formData.set('username', email)
  formData.set('password', password)

  const response = await fetch(`${API_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: formData,
  })

  const data = await response.json().catch(() => ({}))

  if (!response.ok) {
    throw new Error(
      response.status === 401
        ? 'Invalid email or password.'
        : data.detail || 'Unable to sign in. Please try again.'
    )
  }

  if (!data.access_token || !(data.user || data.admin)) {
    throw new Error('The server returned an unexpected login response.')
  }

  return data
}
