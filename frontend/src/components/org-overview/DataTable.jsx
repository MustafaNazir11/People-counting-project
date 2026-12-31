import { useState } from 'react'
import { ArrowDown, ArrowUp, ChevronRight, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { arNum } from '../../utils/arNum'
import { SkeletonRows, iconBtn, th } from '../platform-admin/ui'

// Row indent by depth, lined up past the parent's name.
const INDENT = ['', 'ms-3.5 border-s-2 border-line ps-2 sm:ps-10', 'ms-3.5 border-s-2 border-line ps-6 sm:ps-17']
const compare = (a, b) => (typeof a === 'string' ? a.localeCompare(b) : a - b)

// Sortable table. columns: { key, label, render(row), value?(row) (makes it sortable), end?, hide? (classes) }.
// The first column is the row's link when onSelect is given.
// tree: { open (Set of row keys), toggle(row) } lets rows with `children` expand, up to two levels down; siblings sort among themselves.
export default function DataTable({ columns, rows, sort: initialSort, limit = 10, loading, empty, onSelect, rowClass, tree }) {
  const { t } = useTranslation()
  const [sort, setSort] = useState(initialSort)
  const [expanded, setExpanded] = useState(false)
  const column = columns.find((c) => c.key === sort.key)
  const sortRows = (list) => [...list].sort((a, b) => {
    const [x, y] = [column.value(a), column.value(b)]
    // Rows without a value stay last in both directions.
    if (x == null || y == null) return (x == null) - (y == null)
    return compare(x, y) * (sort.desc ? -1 : 1)
  })
  const sorted = sortRows(rows)
  const flatten = (list, depth = 0) => list.flatMap((row) => [{ ...row, depth }, ...(tree?.open.has(row.key) ? flatten(sortRows(row.children), depth + 1) : [])])
  const shown = flatten(expanded ? sorted : sorted.slice(0, limit))
  const cell = (c) => `px-4 py-2.5 align-middle ${c.end ? 'text-end tabular-nums' : 'text-start'} ${c.hide ?? ''}`

  const link = (c, row) => (
    <button type="button" className={`rounded text-start hover:underline focus-visible:outline-2 focus-visible:outline-blue ${row.depth ? 'text-body' : 'font-medium text-ink'}`} onClick={(e) => { e.stopPropagation(); onSelect(row) }}>{c.render(row)}</button>
  )

  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-subtle">
            <tr>
              {columns.map((c) => {
                const active = sort.key === c.key
                const Icon = !active ? ChevronsUpDown : sort.desc ? ArrowDown : ArrowUp
                return (
                  <th key={c.key} scope="col" aria-sort={active ? (sort.desc ? 'descending' : 'ascending') : undefined} className={`${th} ${c.end ? 'text-end' : 'text-start'} ${c.hide ?? ''}`}>
                    {c.value ? (
                      <button type="button" className="inline-flex items-center gap-1 rounded hover:text-ink focus-visible:outline-2 focus-visible:outline-blue" onClick={() => setSort({ key: c.key, desc: active ? !sort.desc : !!c.end })}>
                        {c.label}<Icon size={12} className={active ? 'text-ink' : 'text-faint'} aria-hidden="true" />
                      </button>
                    ) : c.label}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {loading ? <SkeletonRows cols={columns.length} /> : shown.map((row) => (
              <tr key={row.key} className={`${onSelect ? 'cursor-pointer' : ''} ${row.depth ? 'bg-subtle/60' : ''} transition-colors hover:bg-subtle ${rowClass?.(row) ?? ''}`} onClick={onSelect && (() => onSelect(row))}>
                {columns.map((c, i) => (
                  <td key={c.key} className={cell(c)}>
                    {i === 0 && tree
                      ? <span className={`flex items-center gap-1.5 ${INDENT[row.depth]}`}><Toggle row={row} tree={tree} />{link(c, row)}</span>
                      : i === 0 && onSelect ? link(c, row) : c.render(row)}
                  </td>
                ))}
              </tr>
            ))}
            {!loading && rows.length === 0 && <tr><td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-muted">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {!loading && rows.length > limit && (
        <button type="button" className="w-full border-t border-line px-4 py-2.5 text-sm font-medium text-body hover:bg-subtle" onClick={() => setExpanded(!expanded)}>
          {expanded ? t('org.showLess') : t('org.showAll', { total: arNum(rows.length) })}
        </button>
      )}
    </>
  )
}

// First cell of a hierarchy row; countries carry their code.
export function HierarchyName({ row }) {
  const { t } = useTranslation()
  if (!row.code) return <bdi>{row.name || t('directory.noLocation')}</bdi>
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className="grid h-6 w-8 shrink-0 place-items-center rounded border border-line bg-subtle text-[11px] font-semibold text-body" aria-hidden="true">{row.code}</span>
      <bdi>{row.name}</bdi>
    </span>
  )
}

function Toggle({ row, tree }) {
  const { t } = useTranslation()
  if (!row.children?.length) return <span className="w-8 shrink-0" aria-hidden="true" />
  const open = tree.open.has(row.key)
  return (
    <button type="button" className={`${iconBtn} shrink-0`} aria-expanded={open} aria-label={t(open ? 'org.collapse' : 'org.expand', { name: row.name || t('directory.noLocation') })} onClick={(e) => { e.stopPropagation(); tree.toggle(row) }}>
      <ChevronRight size={15} className={`transition-transform ${open ? 'rotate-90' : 'rtl:rotate-180'}`} aria-hidden="true" />
    </button>
  )
}
