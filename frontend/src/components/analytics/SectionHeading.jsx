export default function SectionHeading({ title, description, action }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-medium text-[#1F3B3A]">{title}</h2>
        <p className="mt-1 text-sm text-[#6B8A87]">{description}</p>
      </div>
      {action}
    </div>
  )
}
