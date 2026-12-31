import { Building2, Camera, Store, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { countryName } from '../../utils/hierarchy'
import { Badge, Card, btnSecondary } from '../platform-admin/ui'
import { formatInstant } from './format'

const ICONS = { store: Store, sensor: Camera, user: UserRound, organization: Building2 }

// events: managementEvents() of the activity log; null = still loading.
export default function RecentEvents({ events, error, onViewAll }) {
  const { t, i18n } = useTranslation()
  return (
    <Card title={t('org.recentEvents')} description={t('org.recentEventsDesc')} actions={<button type="button" className={btnSecondary} onClick={onViewAll}>{t('org.viewAllEvents')}</button>}>
      {!events || events.length === 0 ? (
        <p className="px-5 py-10 text-center text-sm text-muted">{error || (events ? t('org.noEvents') : t('common.loading'))}</p>
      ) : (
        <ul className="divide-y divide-line">
          {events.slice(0, 7).map((e) => {
            const Icon = ICONS[e.type]
            return (
              <li key={e.id} className="flex items-start gap-3 px-5 py-3">
                <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-md ${e.warning ? 'bg-amber-50 text-amber-700' : 'bg-sand text-body'}`} aria-hidden="true"><Icon size={14} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink">{t(`profile.actions.${e.action}`, e.action)}</p>
                  <p className="truncate text-xs text-body">
                    {[e.name, e.store, e.country && countryName(e.country, i18n.language)].filter(Boolean).map((part, i) => <span key={i}>{i > 0 && ' · '}<bdi>{part}</bdi></span>)}
                  </p>
                  <time dateTime={e.at} className="text-xs text-muted">{formatInstant(e.at)}</time>
                </div>
                <Badge tone={e.warning ? 'warning' : 'neutral'} dot={false}>{t(`org.eventType.${e.type}`)}</Badge>
              </li>
            )
          })}
        </ul>
      )}
      <p className="border-t border-line px-5 py-2.5 text-xs text-muted">{t('org.eventsNote')}</p>
    </Card>
  )
}
