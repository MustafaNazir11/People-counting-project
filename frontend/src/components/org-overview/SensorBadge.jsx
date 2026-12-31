import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { Badge } from '../platform-admin/ui'

// Online / total sensors of a store, location or country.
export default function SensorBadge({ online, sensors }) {
  const { t } = useTranslation()
  if (online == null) return '—'
  if (!sensors) return <Badge>{t('org.noSensors')}</Badge>
  return (
    <Badge tone={online === sensors ? 'success' : online ? 'warning' : 'danger'}>
      <bdi dir="ltr">{arNum(online)}/{arNum(sensors)}</bdi> {t('org.online')}
    </Badge>
  )
}
