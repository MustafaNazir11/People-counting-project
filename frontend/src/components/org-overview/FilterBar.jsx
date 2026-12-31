import { useEffect, useRef, useState } from 'react'
import { Building2, ChevronRight, Cpu, ListTree, RotateCcw, Store, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { MAX_RANGE_DAYS, nodeState, toggleNode } from '../../utils/orgOverview'
import { daysInRange } from '../../utils/periods'
import { SearchInput, btn, btnSecondary, iconBtn, inputCls, selectCls } from '../platform-admin/ui'

const PRESETS = ['today', 'yesterday', 'last7days', 'last30days', 'thisMonth', 'previousMonth', 'custom']
const TYPE_LABEL = { country: 'org.country', location: 'org.location', store: 'common.store', sensor: 'common.sensor' }

function Checkbox({ state, label, onChange }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.indeterminate = state === 'partial' }, [state])
  return <input ref={ref} type="checkbox" checked={state === 'checked'} onChange={onChange} aria-label={label} className="h-4 w-4 shrink-0 accent-navy" />
}

// Counts under a node, shown as icons so no plural forms are needed.
function Counts({ tree, nodeKey }) {
  const { t } = useTranslation()
  const count = (key, type) => tree.nodes.get(key).children.reduce((n, c) => n + (tree.nodes.get(c).type === type ? 1 : count(c, type)), 0)
  const node = tree.nodes.get(nodeKey)
  if (node.type === 'sensor') return null
  const stores = node.type === 'store' ? null : count(nodeKey, 'store')
  return (
    <span className="ms-auto flex shrink-0 items-center gap-2.5 text-xs tabular-nums text-muted">
      {stores != null && <span className="inline-flex items-center gap-1" title={t('common.stores')}><Store size={12} aria-hidden="true" />{arNum(stores)}</span>}
      <span className="inline-flex items-center gap-1" title={t('org.sensors')}><Cpu size={12} aria-hidden="true" />{arNum(count(nodeKey, 'sensor'))}</span>
    </span>
  )
}

// filters: { range: { preset, from, to }, nodes: [hierarchy keys] }. tree: hierarchyTree().
export default function FilterBar({ organization, tree, filters, onChange, today }) {
  const { t } = useTranslation()
  const { range, nodes } = filters
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState(() => new Set())
  // Dates being typed, applied together with the button; dropped once the period changes elsewhere.
  const [edit, setEdit] = useState(null)
  const draft = edit?.base === range ? edit : range.preset === 'custom' ? range : null
  const setDraft = (next) => setEdit(next && { ...next, base: range })
  const setNodes = (next) => onChange({ ...filters, nodes: next })
  const selected = new Set(nodes)
  const chosen = nodes.filter((k) => tree.nodes.has(k))

  useEffect(() => {
    if (!open) return
    const close = (e) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])

  // Search keeps each match with its path, and opens that path.
  const q = query.trim().toLowerCase()
  const visible = q ? new Set() : null
  if (q) {
    for (const node of tree.nodes.values()) {
      if (!node.name.toLowerCase().includes(q)) continue
      for (let k = node.key; k; k = tree.nodes.get(k).parent) visible.add(k)
    }
  }
  const isOpen = (key) => (q ? tree.nodes.get(key).children.some((c) => visible.has(c)) : expanded.has(key))
  const flip = (key) => setExpanded((prev) => { const next = new Set(prev); next.has(key) ? next.delete(key) : next.add(key); return next })

  const draftError = !draft?.from || !draft?.to ? null
    : draft.to < draft.from ? t('common.endDateError')
      : draft.to > today ? t('org.futureDate')
        : daysInRange(draft.from, draft.to) > MAX_RANGE_DAYS ? t('org.rangeTooLong', { days: arNum(MAX_RANGE_DAYS) }) : null

  const renderNode = (key, depth) => {
    if (visible && !visible.has(key)) return null
    const node = tree.nodes.get(key)
    const name = node.name || t('directory.noLocation')
    const hasChildren = node.children.length > 0
    const shown = hasChildren && isOpen(key)
    return (
      <li key={key}>
        <div className="flex min-h-9 items-center gap-2 rounded-md pe-2 hover:bg-subtle" style={{ paddingInlineStart: depth * 20 + 4 }}>
          {hasChildren ? (
            <button type="button" className={`${iconBtn} h-7 w-7`} aria-expanded={shown} aria-label={t(shown ? 'org.collapse' : 'org.expand', { name })} onClick={() => flip(key)} disabled={!!q}>
              <ChevronRight size={15} className={`transition-transform ${shown ? 'rotate-90' : 'rtl:rotate-180'}`} aria-hidden="true" />
            </button>
          ) : <span className="w-7 shrink-0" aria-hidden="true" />}
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 text-sm">
            <Checkbox state={nodeState(tree.nodes, selected, key)} label={`${t(TYPE_LABEL[node.type])}: ${name}`} onChange={() => setNodes(toggleNode(tree, nodes, key))} />
            {node.type === 'country' && <span className="grid h-5 w-7 shrink-0 place-items-center rounded border border-line bg-subtle text-[10px] font-semibold text-body" aria-hidden="true">{node.id}</span>}
            <bdi className={`truncate ${node.type === 'country' ? 'font-medium text-ink' : 'text-body'}`}>{name}</bdi>
          </label>
          <Counts tree={tree} nodeKey={key} />
        </div>
        {shown && <ul>{node.children.map((c) => renderNode(c, depth + 1))}</ul>}
      </li>
    )
  }

  return (
    <section aria-label={t('common.filters')} className="rounded-xl border border-line bg-surface shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-navy text-white" aria-hidden="true"><Building2 size={17} strokeWidth={1.75} /></span>
          <span className="min-w-0">
            <span className="block text-xs text-muted">{t('org.organization')}</span>
            <bdi className="block truncate text-sm font-semibold text-ink">{organization ?? '…'}</bdi>
          </span>
        </span>

        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" aria-live="polite">
          {chosen.length === 0
            ? <span className="rounded-md bg-sand px-2.5 py-1 text-xs font-medium text-body">{t('org.entireOrganization')}</span>
            : chosen.map((k) => {
              const node = tree.nodes.get(k)
              const name = node.name || t('directory.noLocation')
              return (
                <span key={k} className="inline-flex max-w-full items-center gap-1 rounded-md border border-line bg-subtle py-0.5 ps-2.5 pe-1 text-xs text-body">
                  <span className="text-muted">{t(TYPE_LABEL[node.type])}:</span> <bdi className="truncate font-medium text-ink">{name}</bdi>
                  <button type="button" className="grid h-5 w-5 place-items-center rounded hover:bg-sand" aria-label={t('org.removeSelection', { name })} onClick={() => setNodes(toggleNode(tree, nodes, k))}>
                    <X size={12} aria-hidden="true" />
                  </button>
                </span>
              )
            })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="sr-only" htmlFor="org-range">{t('org.dateRange')}</label>
          <select
            id="org-range"
            className={selectCls}
            value={draft ? 'custom' : range.preset}
            onChange={(e) => {
              const preset = e.target.value
              if (preset === 'custom') return setDraft({ preset, from: '', to: '' })
              setDraft(null)
              onChange({ ...filters, range: { preset } })
            }}
          >
            {PRESETS.map((p) => <option key={p} value={p}>{t(p === 'previousMonth' ? 'org.previousMonth' : `analytics.presets.${p}`)}</option>)}
          </select>
          <button type="button" className={btnSecondary} aria-expanded={open} aria-controls="org-hierarchy" onClick={() => setOpen(!open)}>
            <ListTree size={15} aria-hidden="true" /> {t('org.chooseScope')}
          </button>
          {chosen.length > 0 && (
            <button type="button" className={btnSecondary} onClick={() => setNodes([])}>
              <RotateCcw size={15} aria-hidden="true" /> {t('org.reset')}
            </button>
          )}
        </div>
      </div>

      {draft && (
        <form className="flex flex-wrap items-end gap-3 border-t border-line px-4 py-3" onSubmit={(e) => { e.preventDefault(); if (!draftError) onChange({ ...filters, range: { preset: 'custom', from: draft.from, to: draft.to } }) }}>
          {['from', 'to'].map((field) => (
            <label key={field} className="block">
              <span className="mb-1 block text-xs font-medium text-muted">{t(`common.${field}`)}</span>
              <input type="date" required max={today} className={inputCls} value={draft[field]} onChange={(e) => setDraft({ ...draft, [field]: e.target.value })} />
            </label>
          ))}
          <button className={btn} disabled={!!draftError}>{t('common.applyDates')}</button>
          {draftError && <p role="alert" className="text-sm text-red-700">{draftError}</p>}
        </form>
      )}

      {open && (
        // Full-screen sheet on phones, an inline panel from md up.
        <div id="org-hierarchy" role="dialog" aria-label={t('org.chooseScope')} className="fixed inset-0 z-50 flex flex-col bg-surface md:static md:z-auto md:border-t md:border-line">
          <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3 md:border-b-0 md:pb-0">
            <h2 className="me-auto text-sm font-semibold text-ink md:sr-only">{t('org.chooseScope')}</h2>
            <SearchInput value={query} onChange={setQuery} placeholder={t('org.searchHierarchy')} className="order-last w-full md:order-none md:w-80" />
            <button type="button" className={btnSecondary} onClick={() => setNodes([])} disabled={chosen.length === 0}>{t('org.clearAll')}</button>
            <button type="button" className={btn} onClick={() => setOpen(false)}>{t('org.done')}</button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2 md:max-h-[420px] md:px-3">
            {tree.roots.length === 0
              ? <p className="px-3 py-8 text-center text-sm text-muted">{t('org.noStores')}</p>
              : visible?.size === 0
                ? <p className="px-3 py-8 text-center text-sm text-muted">{t('org.noMatches')}</p>
                : <ul>{tree.roots.map((k) => renderNode(k, 0))}</ul>}
          </div>
        </div>
      )}
    </section>
  )
}
