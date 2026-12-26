import { formatViDateTime } from '@/lib/formatViDateTime'
import { useEffect, useState } from 'react'
import { ArrowRight, History } from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { CompactPagination } from '@/components/common/CompactPagination'
import { ProgressBar } from '@/components/common/ProgressBar'
import { courseCodeTone } from '@/lib/courseCodeTone'
import {
  questionReviewRequestService,
  type ReviewRequestPage,
} from '@/services/questionReviewRequest.service'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'

const sentDate = (date: Date) => formatViDateTime(date, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
  timeZone: 'Asia/Ho_Chi_Minh',
})

const statuses = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'PENDING', label: 'Chưa xử lý' },
  { value: 'IN_PROGRESS', label: 'Đang xử lý' },
  { value: 'COMPLETED', label: 'Đã xử lý' },
]

export function SentReviewRequestsDialog({
  courses,
  onClose,
  onRevise,
}: {
  courses: FilterDropMenuOption[]
  onClose: () => void
  onRevise: (courseId: string) => void
}) {
  const [courseId, setCourseId] = useState('')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState<ReviewRequestPage>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    void questionReviewRequestService
      .listMine(
        { courseId: courseId || undefined, status: status || undefined, page },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setData(result)
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted)
          setError(userMessage(failure, 'Không tải được lịch sử yêu cầu.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [courseId, status, page, reload])
  return (
    <FormDialog
      titleId="sent-review-requests-title"
      title="Yêu cầu đã gửi"
      eyebrow="Câu hỏi của tôi"
      icon={History}
      size="xl"
      align="center"
      bodyClassName="bg-white p-0"
      maxHeight="max-h-[min(88vh,720px)]"
      onClose={onClose}
      headerExtra={
        !loading && !error ? (
          <span className={cn(ds.sectionBadge, 'whitespace-nowrap')}>
            {data?.totalCount ?? 0} yêu cầu
          </span>
        ) : undefined
      }
      footer={
        !loading && !error && data?.items.length ? (
          <DialogFooter className="justify-center bg-white sm:justify-center">
            <CompactPagination
              label="Phân trang yêu cầu đã gửi"
              page={data.page}
              pageCount={Math.max(1, Math.ceil(data.totalCount / data.pageSize))}
              onPageChange={(value) => {
                if (value !== data.page) {
                  setLoading(true)
                  setError('')
                  setPage(value)
                }
              }}
            />
          </DialogFooter>
        ) : undefined
      }
      beforeBody={
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#9EB7D2] bg-white px-5 py-3">
          <FilterDropMenu
            label="Lọc môn trong lịch sử"
            value={courseId}
            options={[
              { value: '', label: 'Tất cả môn' },
              ...courses.filter((course) => course.value),
            ]}
            onChange={(value) => {
              if (value !== courseId) {
                setLoading(true)
                setError('')
                setCourseId(value)
                setPage(1)
              }
            }}
            className="w-full min-w-0 flex-1 basis-56 sm:max-w-96"
            menuMinWidth={0}
            wrapOptions
          />
          <FilterDropMenu
            label="Lọc trạng thái yêu cầu đã gửi"
            value={status}
            options={statuses}
            onChange={(value) => {
              if (value !== status) {
                setLoading(true)
                setError('')
                setStatus(value)
                setPage(1)
              }
            }}
            className="w-full min-w-0 sm:w-44"
            menuMinWidth={0}
          />
        </div>
      }
    >
      <div className="px-5">
        {loading ? (
          <LoadingState className="py-8" />
        ) : error ? (
          <div role="alert" className="space-y-3 py-6 text-center">
            <p className="text-sm text-[#a93d48]">{error}</p>
            <button
              type="button"
              className={ds.outlineButton}
              onClick={() => {
                setLoading(true)
                setError('')
                setReload((value) => value + 1)
              }}
            >
              Thử lại
            </button>
          </div>
        ) : !data?.items.length ? (
          <EmptyState
            icon={History}
            compact
            className="my-3.5"
            title="Chưa có yêu cầu phù hợp"
            description={
              courseId || status
                ? 'Thử thay đổi bộ lọc để xem các yêu cầu đã gửi.'
                : 'Các lần gửi câu hỏi duyệt sẽ hiển thị tại đây.'
            }
          />
        ) : (
          <ul className="divide-y divide-[#9EB7D2]">
            {data.items.map((request) => (
              <li
                key={request.id}
                className="relative min-w-0 space-y-2.5 bg-white py-4 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)]"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'rounded-md px-2 py-0.5 text-xs font-black',
                          courseCodeTone(request.courseCode),
                        )}
                      >
                        {request.courseCode}
                      </span>
                      <span
                        className={cn(
                          ds.infoChip,
                          request.status === 'COMPLETED'
                            ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                            : request.status === 'PENDING'
                              ? 'border-[#efdbaf] bg-[#fff8e8] text-[#925812]'
                              : 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]',
                        )}
                      >
                        {statuses.find((item) => item.value === request.status)?.label ??
                          request.status}
                      </span>
                      {request.submittedAt && Number.isFinite(Date.parse(request.submittedAt)) && (
                        <time className="text-sm text-[#1E3A5F]" dateTime={request.submittedAt}>
                          {sentDate(new Date(request.submittedAt))}
                        </time>
                      )}
                    </div>
                    <h3 className="mt-1.5 text-sm font-bold wrap-anywhere text-[#0F2854]">
                      {request.courseName}
                    </h3>
                    {request.notes?.trim() && (
                      <p className="mt-1 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                        {request.notes}
                      </p>
                    )}
                  </div>
                  {request.needsRevision > 0 && (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      onClick={() => onRevise(request.courseId)}
                    >
                      Đi tới chỉnh sửa <ArrowRight className="size-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-xs text-[#1E3A5F]">
                    <span>Tiến độ duyệt</span>
                    <span className="font-bold text-[#1C4D8D] tabular-nums">
                      {request.total - request.pending}/{request.total} câu đã xử lý
                    </span>
                  </div>
                  <ProgressBar
                    aria-label={`Tiến độ duyệt ${request.courseCode}`}
                    value={request.total - request.pending}
                    max={Math.max(1, request.total)}
                  />
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold tabular-nums">
                  {request.pending > 0 && (
                    <span className="text-[#925812]">{request.pending} chờ duyệt</span>
                  )}
                  {request.approved > 0 && (
                    <span className="text-[#14765e]">{request.approved} đã duyệt</span>
                  )}
                  {request.needsRevision > 0 && (
                    <span className="text-[#1C4D8D]">{request.needsRevision} cần chỉnh sửa</span>
                  )}
                  {request.rejected > 0 && (
                    <span className="text-[#a93d48]">{request.rejected} từ chối</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormDialog>
  )
}
