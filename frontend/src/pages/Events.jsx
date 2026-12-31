import { useState } from 'react'
import { AlertCircle, CalendarDays, FileText, Loader2, Mail, Pencil, Plus, Send, Trash2, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { apiPost } from '../api'
import useSavedEvents from '../hooks/useSavedEvents'
import { arNum } from '../utils/arNum'
import { daysInRange } from '../utils/periods'
import {
  ALL_METRIC_IDS, ConfirmDialog, DEFAULT_METRICS, EventEditor, FieldRow, MetricSelector, SegmentedControl, eventRange,
} from './Reports'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_RECIPIENTS = 10 // same limit as the server

// Emails one event's report (all stores) with the chosen metrics as PDF or CSV.
function EmailPanel({ event, token, onClose }) {
  const { t, i18n } = useTranslation()
  const [to, setTo] = useState('')
  const [attachment, setAttachment] = useState('pdf')
  const [metrics, setMetrics] = useState(new Set(DEFAULT_METRICS))
  const [state, setState] = useState({ busy: false, error: '', sent: null })

  const recipients = [...new Set(to.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))]
  const bad = recipients.filter((r) => !EMAIL_RE.test(r))

  function toggle(id) {
    setMetrics((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function send() {
    const error = !recipients.length ? t('events.needRecipient')
      : bad.length ? t('events.badEmail', { list: bad.join(', ') })
        : recipients.length > MAX_RECIPIENTS ? t('events.tooManyRecipients', { n: MAX_RECIPIENTS })
          : !metrics.size ? t('reports.selectMetricError') : ''
    if (error) return setState({ busy: false, error, sent: null })
    setState({ busy: true, error: '', sent: null })
    try {
      const res = await apiPost('/reports/email', token, {
        report_name: event.name,
        start_date: event.start_date,
        end_date: event.end_date,
        metrics: ALL_METRIC_IDS.filter((id) => metrics.has(id)),
        language: i18n.language === 'ar' ? 'ar' : 'en',
        recipients,
        attachment,
      })
      setState({ busy: false, error: '', sent: res.sent_to })
    } catch (err) {
      setState({ busy: false, error: err.message || t('events.sendFailed'), sent: null })
    }
  }

  return (
    <div className="space-y-4 border-t border-subtle bg-subtle/60 p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm font-semibold text-ink">{t('events.emailTitle', { name: event.name })}</p>
        <button type="button" onClick={onClose} aria-label={t('common.cancel')} className="rounded p-1 text-muted hover:bg-white hover:text-ink">
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_auto]">
        <FieldRow label={t('events.recipients')}>
          <input type="text" inputMode="email" value={to} onChange={(e) => setTo(e.target.value)}
            placeholder={t('events.recipientsPlaceholder')}
            className="h-10 rounded-lg border border-line bg-white px-3 text-base text-ink outline-none focus:border-ink focus:ring-1 focus:ring-ink/10 sm:h-9 sm:text-sm" />
        </FieldRow>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">{t('events.format')}</p>
          <SegmentedControl options={[{ value: 'pdf', label: 'PDF' }, { value: 'csv', label: 'CSV' }]} value={attachment} onChange={setAttachment} />
        </div>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <p className="text-xs font-medium text-muted">{t('events.attributes')}</p>
          <div className="ms-auto flex gap-3 text-xs">
            <button type="button" onClick={() => setMetrics(new Set(ALL_METRIC_IDS))} className="font-medium text-blue hover:underline">{t('reports.selectAll')}</button>
            <button type="button" onClick={() => setMetrics(new Set())} className="font-medium text-muted hover:underline">{t('reports.clearAll')}</button>
          </div>
        </div>
        <MetricSelector selected={metrics} onToggle={toggle} />
      </div>

      {state.error && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{state.error}
        </p>
      )}
      {state.sent && <p role="status" className="text-sm text-success-dark">{t('events.sent', { list: state.sent.join(', ') })}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={send} disabled={state.busy} className="btn-primary h-10">
          {state.busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Send size={16} strokeWidth={1.5} aria-hidden="true" />}
          {state.busy ? t('events.sending') : t('events.send')}
        </button>
        <p className="text-xs text-muted">{t('events.scopeNote')}</p>
      </div>
    </div>
  )
}

// onOpenReport is null when this user cannot open Reports.
export default function Events({ token, onOpenReport }) {
  const { t } = useTranslation()
  const { events, error: loadError, create, update, remove } = useSavedEvents(token)
  const [editor, setEditor] = useState(null) // null | { mode: 'create' | 'edit', id?, initial }
  const [emailFor, setEmailFor] = useState(null) // event id with the email panel open
  const [pendingDelete, setPendingDelete] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState({ text: '', error: false })

  async function run(action, done) {
    setBusy(true)
    setMessage({ text: '', error: false })
    try {
      await action()
      setMessage({ text: done, error: false })
    } catch (err) {
      setMessage({ text: err.message, error: true })
    } finally {
      setBusy(false)
    }
  }

  const save = (body) => run(async () => {
    if (editor.mode === 'edit') await update(editor.id, body)
    else await create(body)
    setEditor(null)
  }, t('reports.eventSaved'))

  const confirmDelete = () => run(async () => {
    await remove(pendingDelete.id)
    if (emailFor === pendingDelete.id) setEmailFor(null)
    if (editor?.id === pendingDelete.id) setEditor(null)
  }, t('reports.eventDeleted')).finally(() => setPendingDelete(null))

  const iconBtn = 'inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-white px-2.5 text-xs font-medium text-ink hover:bg-subtle disabled:opacity-50'

  return (
    <div className="mx-auto max-w-[1440px] space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-medium leading-9 text-ink sm:text-[32px] sm:leading-10">{t('events.title')}</h1>
          <p className="mt-1 text-sm text-muted">{t('events.subtitle')}</p>
        </div>
        <button type="button" onClick={() => { setMessage({ text: '', error: false }); setEditor({ mode: 'create', initial: { name: '', start: '', end: '' } }) }}
          disabled={busy} className="btn-primary h-10">
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          {t('events.add')}
        </button>
      </header>

      {editor && (
        <div className="max-w-xl">
          <EventEditor key={`${editor.mode}:${editor.id ?? ''}`} mode={editor.mode} initial={editor.initial}
            onSave={save} onCancel={() => setEditor(null)} busy={busy} />
        </div>
      )}

      {(message.text || loadError) && (
        <p role={message.error || loadError ? 'alert' : 'status'}
          className={`text-sm ${message.error || loadError ? 'text-red-700' : 'text-success-dark'}`}>
          {message.text || loadError}
        </p>
      )}

      <section className="overflow-hidden rounded-2xl border border-line bg-white">
        {events.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <CalendarDays size={22} className="text-faint" aria-hidden="true" />
            <p className="text-sm text-muted">{t('events.empty')}</p>
          </div>
        ) : (
          <ul className="divide-y divide-subtle">
            {events.map((ev) => (
              <li key={ev.id}>
                <div className="flex flex-wrap items-center gap-3 p-4 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-ink"><bdi>{ev.name}</bdi></p>
                    <p className="mt-0.5 text-xs text-muted">
                      <bdi>{eventRange(ev.start_date, ev.end_date)}</bdi> · {t('events.days', { count: daysInRange(ev.start_date, ev.end_date), n: arNum(daysInRange(ev.start_date, ev.end_date)) })}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {onOpenReport && (
                      <button type="button" onClick={() => onOpenReport(ev)} className={iconBtn}>
                        <FileText size={14} aria-hidden="true" />{t('events.report')}
                      </button>
                    )}
                    <button type="button" onClick={() => setEmailFor(emailFor === ev.id ? null : ev.id)} aria-expanded={emailFor === ev.id} className={iconBtn}>
                      <Mail size={14} aria-hidden="true" />{t('events.email')}
                    </button>
                    <button type="button" disabled={busy}
                      onClick={() => { setMessage({ text: '', error: false }); setEditor({ mode: 'edit', id: ev.id, initial: { name: ev.name, start: ev.start_date, end: ev.end_date } }) }}
                      aria-label={t('events.editLabel', { name: ev.name })} title={t('events.editLabel', { name: ev.name })} className={iconBtn}>
                      <Pencil size={14} aria-hidden="true" />
                    </button>
                    <button type="button" disabled={busy} onClick={() => setPendingDelete(ev)}
                      aria-label={t('reports.deleteEventLabel', { name: ev.name })} title={t('reports.deleteEventLabel', { name: ev.name })}
                      className={`${iconBtn} hover:border-red-200 hover:bg-red-50 hover:text-red-700`}>
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {emailFor === ev.id && <EmailPanel event={ev} token={token} onClose={() => setEmailFor(null)} />}
              </li>
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={t('events.deleteTitle')}
        message={pendingDelete ? t('events.deleteMessage', { name: pendingDelete.name }) : ''}
        confirmLabel={t('events.delete')}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
        busy={busy}
      />
    </div>
  )
}
