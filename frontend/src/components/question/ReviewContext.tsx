import type { AuditMainSubmissionItem } from '@/types/officialExam.types'
import { parsePaperKeyPoints } from '@/lib/examPaperAuthoring'

export function ReviewContext({ row, scope = 'all' }: { row?: AuditMainSubmissionItem | null; scope?: 'all' | 'question' | 'item' }) {
  if (!row) return null
  const main = scope !== 'item'
  const points = main ? parsePaperKeyPoints(row.keyPoints ?? undefined) : []
  const answer = scope === 'question' ? row.sampleAnswer : row.questionItemExpectedAnswer || (main ? row.sampleAnswer : null)
  const guidance = main && row.scoringGuidance
  const source = main && (row.sourcePrompt || row.sourceWriting)
  const panel = 'rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere'
  const summary = 'cursor-pointer font-bold text-[#1C4D8D]'
  const audio = [['Nghe đề bài', main ? row.questionAudioUrl : null], ['Nghe câu hỏi con', scope === 'question' ? null : row.itemAudioUrl]]
  if (!audio.some(([, url]) => url) && !answer && !points.length && !guidance && !source) return null
  return (
    <div className="mt-2 min-w-0 space-y-2 text-[#142B48]">
      {audio.map(([label, url]) => url && (
        <div key={label} className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-[#1C4D8D]">{label}</span>
          <audio controls preload="none" aria-label={label ?? undefined} src={url} className="h-10 min-w-0 flex-[1_1_16rem]" />
        </div>
      ))}
      {source && (
        <details className={panel}>
          <summary className={summary}>Xem nội dung nguồn</summary>
          {row.sourcePrompt && <p className="mt-2 font-semibold">{row.sourcePrompt}</p>}
          {row.sourceWriting && <p className="mt-2 border-t border-[#B7CBE0] pt-2"><strong>Bài viết của sinh viên</strong><br />{row.sourceWriting}</p>}
        </details>
      )}
      {(answer || points.length > 0 || guidance) && (
        <details className={panel}>
          <summary className={summary}>{scope === 'item' ? 'Đáp án của ý' : 'Đáp án và hướng dẫn chấm'}</summary>
          {answer && <p className="mt-2"><strong>Đáp án mẫu</strong><br />{answer}</p>}
          {!!points.length && <p className="mt-2"><strong>Ý chính</strong><br />{points.join(' · ')}</p>}
          {guidance && <p className="mt-2"><strong>Hướng dẫn chấm</strong><br />{row.scoringGuidance}</p>}
        </details>
      )}
    </div>
  )
}
