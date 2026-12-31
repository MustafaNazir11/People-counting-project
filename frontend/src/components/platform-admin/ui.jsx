import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, CheckCircle2, MoreHorizontal, Search, X } from 'lucide-react'
import { initials } from './admin'

const focusRing = 'outline-none focus-visible:ring-2 focus-visible:ring-navy/30 focus-visible:ring-offset-1'
const btnBase = `inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`
export const btn = `${btnBase} bg-navy text-white shadow-sm hover:bg-navy-hover`
export const btnSecondary = `${btnBase} border border-line bg-surface text-ink shadow-sm hover:bg-subtle`
export const btnDanger = `${btnBase} bg-danger text-white shadow-sm hover:bg-red-800`
export const iconBtn = `inline-grid h-8 w-8 place-items-center rounded-md text-muted transition-colors hover:bg-sand hover:text-ink ${focusRing}`
const fieldBase = 'h-9 min-w-0 rounded-lg border border-line bg-surface px-3 text-sm text-ink shadow-sm outline-none transition placeholder:text-faint focus:border-navy/40 focus:ring-2 focus:ring-navy/10 disabled:bg-subtle'
export const inputCls = `w-full ${fieldBase}`
export const selectCls = `w-auto ${fieldBase}`
export const th = 'h-10 px-4 text-xs font-medium text-muted whitespace-nowrap'
export const td = 'px-4 py-3 align-middle'

const TONES = {
  success: ['bg-emerald-50 text-emerald-700 ring-emerald-700/15', 'bg-emerald-500'],
  warning: ['bg-amber-50 text-amber-700 ring-amber-700/20', 'bg-amber-500'],
  danger: ['bg-red-50 text-red-700 ring-red-700/15', 'bg-danger'],
  neutral: ['bg-sand text-muted ring-line-strong/70', 'bg-faint'],
  info: ['bg-blue-soft text-navy ring-blue/20', 'bg-blue'],
}

export function Badge({ tone = 'neutral', dot = true, children }) {
  const [cls, dotCls] = TONES[tone]
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${dotCls}`} aria-hidden="true" />}
      {children}
    </span>
  )
}

export function Card({ title, description, actions, children, className = '' }) {
  return (
    <section className={`overflow-hidden rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)] ${className}`}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function PageHeader({ title, description, actions, children }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {children}
        <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
        {description && <p className="mt-1 text-sm text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function MetricCard({ icon: Icon, label, value, hint }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium text-muted">{label}</p>
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-sand text-navy" aria-hidden="true">
          <Icon size={16} strokeWidth={1.75} />
        </span>
      </div>
      <div className="mt-2 min-h-8 text-2xl font-semibold tabular-nums text-ink">
        {value ?? <span className="block h-7 w-14 rounded bg-sand motion-safe:animate-pulse" aria-label="Loading" />}
      </div>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  )
}

export function Alert({ children }) {
  if (!children) return null
  return (
    <p role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-sm text-red-800">
      <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      {children}
    </p>
  )
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="grid h-10 w-10 place-items-center rounded-full bg-sand text-muted" aria-hidden="true">
        <Icon size={18} strokeWidth={1.75} />
      </span>
      <p className="mt-3 text-sm font-medium text-ink">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function SkeletonRows({ cols, rows = 4 }) {
  return Array.from({ length: rows }, (_, i) => (
    <tr key={i} aria-hidden="true">
      {Array.from({ length: cols }, (_, j) => (
        <td key={j} className="px-4 py-4">
          <div className={`h-3.5 rounded bg-sand motion-safe:animate-pulse ${j === 0 ? 'w-3/5' : 'w-2/5'}`} />
        </td>
      ))}
    </tr>
  ))
}

export function Avatar({ name }) {
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-navy/8 text-xs font-semibold text-navy" aria-hidden="true">
      {initials(name)}
    </span>
  )
}

export function SearchInput({ value, onChange, placeholder, className = 'w-full sm:w-64' }) {
  return (
    <div className={`relative ${className}`}>
      <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-faint" aria-hidden="true" />
      <input type="search" className={`${inputCls} ps-9`} placeholder={placeholder} aria-label={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

export function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  )
}

export function Table({ head, children }) {
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line bg-subtle">
          <tr>{head.map((h, i) => <th key={i} className={`${th} ${h?.align === 'end' ? 'text-end' : 'text-start'} ${h?.className ?? ''}`}>{h?.label ?? h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  )
}

export function Tabs({ tabs, value, onChange, label }) {
  // Roving focus: arrow keys move between tabs, as in the WAI-ARIA tabs pattern.
  function onKeyDown(e) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]
    if (!step) return
    const i = (tabs.findIndex((t) => t.id === value) + step + tabs.length) % tabs.length
    onChange(tabs[i].id)
    e.currentTarget.querySelectorAll('[role="tab"]')[i].focus()
  }
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKeyDown} className="flex gap-6 overflow-x-auto border-b border-line">
      {tabs.map(({ id, label: text, icon: Icon, count }) => {
        const active = id === value
        return (
          <button
            key={id}
            role="tab"
            id={`tab-${id}`}
            aria-selected={active}
            aria-controls={`panel-${id}`}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(id)}
            className={`-mb-px flex items-center gap-2 whitespace-nowrap border-b-2 px-0.5 pb-3 pt-1 text-sm font-medium transition-colors ${focusRing} ${
              active ? 'border-navy text-ink' : 'border-transparent text-muted hover:border-line-strong hover:text-ink'
            }`}
          >
            {Icon && <Icon size={16} strokeWidth={1.75} aria-hidden="true" className={active ? 'text-navy' : 'text-faint'} />}
            {text}
            {count != null && (
              <span className={`rounded-full px-1.5 py-px text-xs tabular-nums ${active ? 'bg-navy text-white' : 'bg-sand text-muted'}`}>{count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export function TabPanel({ id, children }) {
  return <div role="tabpanel" id={`panel-${id}`} aria-labelledby={`tab-${id}`} tabIndex={-1} className="outline-none">{children}</div>
}

// Contextual action menu ("..." button unless `trigger` content is given). A popover sits in the top layer, so table scroll containers cannot clip it.
export function Menu({ items, label = 'More actions', trigger, triggerClass = iconBtn }) {
  const id = useId()
  const ref = useRef(null)
  const btnRef = useRef(null)

  useEffect(() => {
    const el = ref.current
    const place = (e) => {
      if (e.newState !== 'open') return
      const r = btnRef.current.getBoundingClientRect()
      const up = r.bottom + 240 > window.innerHeight
      Object.assign(el.style, {
        right: `${window.innerWidth - r.right}px`,
        top: up ? 'auto' : `${r.bottom + 4}px`,
        bottom: up ? `${window.innerHeight - r.top + 4}px` : 'auto',
      })
    }
    const focusFirst = (e) => e.newState === 'open' && el.querySelector('button:not(:disabled)')?.focus()
    const close = (e) => el.matches(':popover-open') && !(e.target instanceof Node && el.contains(e.target)) && el.hidePopover()
    el.addEventListener('beforetoggle', place)
    el.addEventListener('toggle', focusFirst)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      el.removeEventListener('beforetoggle', place)
      el.removeEventListener('toggle', focusFirst)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [])

  function onKeyDown(e) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const all = [...ref.current.querySelectorAll('button:not(:disabled)')]
    all[(all.indexOf(document.activeElement) + step + all.length) % all.length]?.focus()
  }

  return (
    <>
      <button ref={btnRef} type="button" popoverTarget={id} aria-label={label} title={label} className={triggerClass} onClick={(e) => e.stopPropagation()}>
        {trigger ?? <MoreHorizontal size={16} aria-hidden="true" />}
      </button>
      <div
        ref={ref}
        id={id}
        popover="auto"
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        style={{ position: 'fixed', inset: 'auto', margin: 0 }}
        className="min-w-48 rounded-lg border border-line bg-surface p-1 text-sm shadow-lg"
      >
        {items.filter(Boolean).map(({ label: text, icon: Icon, onSelect, danger, disabled, divider }) => (
          <div key={text}>
            {divider && <div className="my-1 h-px bg-line" />}
            <button
              type="button"
              disabled={disabled}
              onClick={() => { ref.current.hidePopover(); onSelect() }}
              className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-start outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                danger ? 'text-red-700 hover:bg-red-50 focus-visible:bg-red-50' : 'text-ink hover:bg-sand focus-visible:bg-sand'
              }`}
            >
              {Icon && <Icon size={15} strokeWidth={1.75} aria-hidden="true" className={danger ? '' : 'text-muted'} />}
              {text}
            </button>
          </div>
        ))}
      </div>
    </>
  )
}

export function Modal({ open, onClose, title, description, children, size = 'max-w-lg' }) {
  const { t } = useTranslation()
  const ref = useRef(null)
  const titleId = useId()
  useEffect(() => {
    const d = ref.current
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={`m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] ${size} overflow-y-auto rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-navy/40`}
    >
      {open && (
        <>
          <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
            <div>
              <h2 id={titleId} className="text-base font-semibold text-ink">{title}</h2>
              {description && <p className="mt-0.5 text-sm text-muted">{description}</p>}
            </div>
            <button type="button" className={iconBtn} onClick={onClose} aria-label={t('manage.close')}><X size={16} aria-hidden="true" /></button>
          </header>
          {children}
        </>
      )}
    </dialog>
  )
}

export function ModalBody({ children }) {
  return <div className="space-y-4 px-5 py-5">{children}</div>
}

export function ModalFooter({ children }) {
  return <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-subtle px-5 py-3">{children}</div>
}

// request: { title, message, confirmLabel, danger, onConfirm } or null when closed.
export function ConfirmDialog({ request, onClose }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  async function confirm() {
    setBusy(true)
    await request.onConfirm()
    setBusy(false)
    onClose()
  }
  return (
    <Modal open={!!request} onClose={onClose} title={request?.title} size="max-w-md">
      <ModalBody><p className="text-sm text-body">{request?.message}</p></ModalBody>
      <ModalFooter>
        <button type="button" className={btnSecondary} onClick={onClose} disabled={busy}>{t('common.cancel')}</button>
        <button type="button" className={request?.danger ? btnDanger : btn} onClick={confirm} disabled={busy} autoFocus>
          {busy ? t('manage.saving') : request?.confirmLabel}
        </button>
      </ModalFooter>
    </Modal>
  )
}

export function Toaster() {
  const [message, setMessage] = useState(null)
  useEffect(() => {
    let timer
    const show = (e) => {
      setMessage(e.detail)
      clearTimeout(timer)
      timer = setTimeout(() => setMessage(null), 3500)
    }
    window.addEventListener('admin:toast', show)
    return () => { window.removeEventListener('admin:toast', show); clearTimeout(timer) }
  }, [])
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed bottom-5 end-5 z-50">
      {message && (
        <div className="flex items-center gap-2.5 rounded-lg bg-navy px-4 py-3 text-sm font-medium text-white shadow-lg">
          <CheckCircle2 size={16} className="text-gold" aria-hidden="true" />
          {message}
        </div>
      )}
    </div>
  )
}
