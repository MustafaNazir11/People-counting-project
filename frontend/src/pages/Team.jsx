import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiFetch } from '../api'
import StoreDirectory from '../components/platform-admin/StoreDirectory'

// Read-only for org admins: user management stays with the Platform Admin.
export default function Team({ token }) {
  const { t } = useTranslation()
  const [state, setState] = useState({ data: null, error: '' })

  useEffect(() => {
    const controller = new AbortController()
    apiFetch('/account/directory', token, { signal: controller.signal })
      .then((data) => setState({ data, error: '' }))
      .catch((err) => err.name !== 'AbortError' && setState({ data: null, error: err.message }))
    return () => controller.abort()
  }, [token])

  const { data, error } = state
  return (
    <div>
      <h3 className="text-2xl font-semibold">{t('team.title')}</h3>
      <p className="mt-1 text-sm text-slate-500">{t('team.subtitle')}</p>
      <div className="mt-6">
        <StoreDirectory
          title={t('team.directory')}
          description={t('team.readOnly')}
          orgName={data?.organization}
          stores={data?.stores}
          users={data?.users}
          error={error}
        />
      </div>
    </div>
  )
}
