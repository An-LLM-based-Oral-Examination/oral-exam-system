import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, LoaderCircle } from 'lucide-react'
import { eoUi } from '@/components/examination-officer/eoUi'
import { appealsService } from '@/services/appeals.service'
import { officialExamService } from '@/services/officialExam.service'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'

export function ExaminationOfficerAppealRedirectPage() {
  const { appealId = '' } = useParams<{ appealId: string }>()
  const navigate = useNavigate()
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    const resolve = async () => {
      setError('')
      try {
        const appeal = await appealsService.getById(appealId)
        if (!active) return
        let resolvedCourseId = appeal.courseId?.trim() || ''
        let resolvedSemesterId = appeal.semesterId?.trim() || ''
        if (!resolvedCourseId || !resolvedSemesterId) {
          const sessions = await officialExamService.getSessions()
          if (!active) return
          const session = sessions.find((candidate) => candidate.id === appeal.sessionId)
          resolvedCourseId = resolvedCourseId || session?.courseId?.trim() || ''
          resolvedSemesterId = resolvedSemesterId || session?.semesterId?.trim() || ''
        }
        if (!resolvedCourseId || !resolvedSemesterId) {
          setError('Không xác định được môn hoặc học kỳ của đơn này. Đơn được giữ ở danh sách chung để tránh mở nhầm môn.')
          return
        }
        navigate(
          `/examination-officer/appeals/courses/${encodeURIComponent(resolvedCourseId)}?semesterId=${encodeURIComponent(resolvedSemesterId)}&highlight=${encodeURIComponent(appeal.id)}`,
          { replace: true },
        )
      } catch (requestError) {
        if (active) setError(userMessage(requestError, 'Không mở được đơn phúc khảo. Vui lòng thử lại từ danh sách môn.'))
      }
    }
    void resolve()
    return () => {
      active = false
    }
  }, [appealId, navigate])

  if (error) {
    return (
      <div className={eoUi.page}>
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-4 text-sm text-amber-950">
          <p>{error}</p>
          <Link className={cn(eoUi.btnOutline, 'mt-3')} to="/examination-officer/appeals">
            <ArrowLeft className="size-4" aria-hidden="true" /> Về danh sách môn
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className={eoUi.page}>
      <p role="status" className="flex items-center justify-center gap-2 rounded-xl border border-[#A9C4E0] bg-white px-4 py-8 text-sm text-[#315E8D]">
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> Đang mở đơn phúc khảo...
      </p>
    </div>
  )
}
