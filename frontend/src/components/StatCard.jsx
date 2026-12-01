export default function StatCard({ label, value, change, icon: Icon, accent = '#3CC4BD' }) {
  return (
    <article className="card" style={{ borderInlineStartColor: accent }}>
      <div className="flex items-center justify-between">
        <p className="text-sm font-bold text-[#3F5F5C]">{label}</p>
        <span className="grid h-9 w-9 place-items-center rounded-full" style={{ background: `${accent}26`, color: accent }}>
          <Icon size={18} aria-hidden="true" />
        </span>
      </div>
      <p className="mt-4 text-3xl font-extrabold tabular-nums text-[#1F3B3A]">{value}</p>
      <p className="mt-2 text-xs text-[#6B8A87]">{change}</p>
    </article>
  )
}