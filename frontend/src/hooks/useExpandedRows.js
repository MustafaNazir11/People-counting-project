import { useState } from 'react'

// Which rows of a DataTable are expanded: its `tree` prop, and a setter for one row.
export default function useExpandedRows() {
  const [open, setOpen] = useState(() => new Set())
  const setRow = (key, expand) => setOpen((prev) => { const next = new Set(prev); if (expand) next.add(key); else next.delete(key); return next })
  return [{ open, toggle: (row) => setRow(row.key, !open.has(row.key)) }, setRow]
}
