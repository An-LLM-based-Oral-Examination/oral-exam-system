import { Check, Headphones, Pencil } from 'lucide-react'
import { WaveformPlayer } from '@/components/audio/WaveformPlayer'
import { ds } from '@/design/system'
import { resolveSubItemMaxPointsFromGroup } from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { answerScore } from './reviewWeights'

interface WordReviewProps {
  candidate: AuditEvidenceItem
  words: AuditMainSubmissionItem[]
  selected: AuditMainSubmissionItem
  onSelect: (id: string) => void
  onEdit?: (id: string) => void
  enableKeyboardShortcuts: boolean
}

export function WordReadingReview({ candidate, words, selected, onSelect, onEdit, enableKeyboardShortcuts }: WordReviewProps) {
  return (
    <section aria-label="Chấm từng từ" className="divide-y divide-[#D7E4F4] overflow-hidden rounded-xl border border-[#C6DCF6]">
      {words.map((word, index) => {
        const active = word.submissionId === selected.submissionId
        const blank = word.answerStatus === 'UNRECORDED' || word.answerStatus === 'MISSING'
        const label = word.questionItemPrompt || `Từ ${index + 1}`
        const max = resolveSubItemMaxPointsFromGroup(word, words)
        const final = !word.requiresPronunciationReview && word.finalScore != null
        const { points } = answerScore(word, max, final)
        const score = points == null ? '—' : points.toFixed(2)
        return (
          <div key={word.submissionId} className={cn(active && !blank && 'bg-[#F2F7FF]')}>
            <div className="flex flex-wrap items-center gap-2 px-3 py-3">
              <button type="button" disabled={blank} aria-pressed={active && !blank}
                onClick={() => onSelect(word.submissionId)}
                className="flex min-w-36 flex-1 items-center gap-3 rounded-lg text-left enabled:hover:text-[#215BC4]">
                <span className="text-xs font-bold tabular-nums text-[#526D8F]">{index + 1}</span>
                <span className="min-w-0 wrap-anywhere">
                  <strong className="block text-base text-[#0F2854]">{label}</strong>
                  <span className="text-sm text-[#435F80]">{blank ? 'Bỏ trống' : 'Nhận dạng: ' + (word.transcriptWhisper || '—')}</span>
                </span>
                {!blank && <Headphones aria-hidden="true" className="ml-auto size-4 text-[#215BC4]" />}
              </button>
              <div className="min-w-24 text-right text-sm tabular-nums">
                {!blank && <span className="block text-xs text-[#526D8F]">{final ? 'Đã chấm' : 'Đối chiếu từ'}</span>}
                <strong className="text-[#0F2854]">{score}{max != null && ' / ' + max.toFixed(2)}</strong>
              </div>
              {onEdit && !blank && (
                <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'min-w-24')}
                  aria-label={(final ? 'Sửa điểm ' : 'Chấm điểm ') + label} onClick={() => onEdit(word.submissionId)}>
                  {final ? <Check className="size-4" /> : <Pencil className="size-4" />}
                  {final ? 'Sửa điểm' : 'Chấm điểm'}
                </button>
              )}
            </div>
            {active && !blank && (
              <div className="px-3 pb-3">
                {word.isSuspicious && word.suspiciousReason && <p role="status">{word.suspiciousReason}</p>}
                <WaveformPlayer compact audioUrl={word.audioR2Url ?? null} hashSha256={word.audioHashSha256 ?? null}
                  studentCode={candidate.studentCode} seatNumber={candidate.seatNumber} ticketId={candidate.ticketId}
                  submissionId={word.submissionId} enableKeyboardShortcuts={enableKeyboardShortcuts} />
              </div>
            )}
          </div>
        )
      })}
    </section>
  )
}
