import { Eye } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

export function ViewSubmissionButton({ viewing, onOpen }: { viewing: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={viewing}
      onClick={(event) => {
        event.stopPropagation()
        onOpen()
      }}
      className={cn(
        ds.outlineButton,
        ds.listRowAction,
        viewing
          ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white enabled:hover:bg-[#0F2854]'
          : 'text-[#1E3A5F]',
      )}
    >
      <Eye className="size-4" aria-hidden="true" />
      {viewing ? 'Đang xem' : 'Xem bài'}
    </button>
  )
}
