export function ItemGroupLabel({ label }: { label?: string | null }) {
  const name = label?.trim()
  if (!name) return null
  return (
    <span className="ml-2 inline-block max-w-full rounded-full border border-[#B7CBE0] bg-[#EFF7FF] px-2 py-0.5 align-middle text-xs font-semibold whitespace-normal wrap-anywhere text-[#1C4D8D]" title={name}>
      {name}
    </span>
  )
}
