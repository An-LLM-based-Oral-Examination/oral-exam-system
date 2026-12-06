import { Clock3, Layers, Timer } from 'lucide-react'
import { cn } from '@/lib/utils'
import type {
  KioskExamSectionDto,
  KioskSectionStateDto,
  KioskSlotStateDto,
  TicketSlotStatus,
} from '@/types/kiosk.types'

function formatSectionStatusLabel(status: KioskSectionStateDto['status']): string {
  switch (status) {
    case 'IN_PROGRESS':
      return 'Đang làm'
    case 'COMPLETED':
      return 'Đã hoàn thành'
    case 'TIMED_OUT':
      return 'Hết giờ · Đã khóa'
    default:
      return 'Chưa mở'
  }
}

function formatSlotStatusLabel(status: TicketSlotStatus): string {
  switch (status) {
    case 'IN_PROGRESS':
      return 'Đang làm'
    case 'COMPLETED':
      return 'Đã xong'
    case 'TIMED_OUT':
      return 'Hết giờ'
    default:
      return 'Chưa mở'
  }
}

export interface KioskClockStepperBarProps {
  sections: KioskExamSectionDto[]
  sectionStates: KioskSectionStateDto[]
  activeSection: KioskExamSectionDto | null
  activeSectionRemainingSeconds: number | null
  totalExamRemainingSeconds: number | null
  hasStrictSlotTimers: boolean
  activeSlot: KioskSlotStateDto | null
  activeSectionSlots: KioskSlotStateDto[]
  activeSlotRemainingSeconds: number | null
  formatSectionHeading: (orderIndex: number, title?: string | null) => string
  formatDuration: (seconds: number) => string
}

/**
 * Thanh đồng hồ 2 tầng tối giản (đúng 2 đồng hồ chính, 0 rối mắt) + Bước Phần/Vị trí:
 * - Phần không bật giờ cứng Slot (SE ORAL_STANDARD / v3): hiện [Phần hiện tại] + [Tổng bài thi].
 * - Phần bật giờ cứng Slot (v4.1): hiện [Vị trí hiện tại (Slot)] + [Phần hiện tại], kèm chip phụ [Tổng đề].
 * Luật v4.1: Section là đồng hồ cứng tuyệt đối (không chuyển giờ dư sang Phần sau);
 * chỉ cộng dồn giây dư giữa các Slot trong cùng Phần khi allowSlotCarryOver === true.
 */
export function KioskClockStepperBar({
  sections,
  sectionStates,
  activeSection,
  activeSectionRemainingSeconds,
  totalExamRemainingSeconds,
  hasStrictSlotTimers,
  activeSlot,
  activeSectionSlots,
  activeSlotRemainingSeconds,
  formatSectionHeading,
  formatDuration,
}: KioskClockStepperBarProps) {
  const showStrictSlotClock = Boolean(
    hasStrictSlotTimers && activeSlot && activeSlotRemainingSeconds !== null,
  )
  const allowSlotCarryOver = Boolean(activeSection?.allowSlotCarryOver)

  return (
    <div className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2ECF5] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Layers className="size-4 text-[#1C4D8D]" aria-hidden="true" />
          <h3 className="text-sm font-bold text-[#0F2854]">
            Tiến trình theo Phần thi ({sections.length} Phần)
          </h3>
          {hasStrictSlotTimers && (
            <span className="rounded-full border border-[#bcd6ef] bg-[#E7F3FB] px-2.5 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
              Đồng hồ cứng từng vị trí
              {allowSlotCarryOver ? ' · Cộng dồn trong Phần' : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {showStrictSlotClock && activeSlot && activeSlotRemainingSeconds !== null && (
            <div
              aria-label="Đồng hồ Vị trí hiện tại"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold tabular-nums',
                activeSlotRemainingSeconds <= 15
                  ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                  : activeSlotRemainingSeconds <= 60
                    ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
                    : 'border-[#1C4D8D] bg-[#1C4D8D] text-white',
              )}
            >
              <Timer className="size-3.5 shrink-0" aria-hidden="true" />
              Vị trí {activeSlot.slotOrderInSection}:{' '}
              {formatDuration(activeSlotRemainingSeconds)}
            </div>
          )}

          {activeSectionRemainingSeconds !== null && activeSection && (
            <div
              aria-label="Đồng hồ Phần hiện tại"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold tabular-nums',
                activeSectionRemainingSeconds <= 15
                  ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                  : activeSectionRemainingSeconds <= 60
                    ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
                    : 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]',
              )}
            >
              <Timer className="size-3.5 shrink-0" aria-hidden="true" />
              Phần {activeSection.orderIndex}: {formatDuration(activeSectionRemainingSeconds)}
            </div>
          )}

          {totalExamRemainingSeconds !== null &&
            (showStrictSlotClock ? (
              <span
                aria-label="Đồng hồ Tổng đề (phụ)"
                className={cn(
                  'inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold tabular-nums',
                  totalExamRemainingSeconds <= 60
                    ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                    : 'border-[#CBD8E6] bg-[#F8FBFD] text-[#1E3A5F]',
                )}
              >
                <Clock3 className="size-3 shrink-0" aria-hidden="true" />
                Tổng đề: {formatDuration(totalExamRemainingSeconds)}
              </span>
            ) : (
              <div
                aria-label="Đồng hồ Tổng bài thi"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold tabular-nums',
                  totalExamRemainingSeconds <= 60
                    ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                    : 'border-[#CBD8E6] bg-[#F8FBFD] text-[#0F2854]',
                )}
              >
                <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                Tổng bài thi: {formatDuration(totalExamRemainingSeconds)}
              </div>
            ))}
        </div>
      </div>

      <ol
        aria-label="Danh sách Phần thi"
        className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
      >
        {sections.map((section) => {
          const st = sectionStates.find((item) => item.sectionId === section.sectionId)
          const status = st?.status ?? 'NOT_STARTED'
          const isCurrent = activeSection?.sectionId === section.sectionId
          return (
            <li
              key={section.sectionId}
              aria-current={isCurrent ? 'step' : undefined}
              className={cn(
                'rounded-xl border px-3 py-2.5 text-xs transition',
                isCurrent
                  ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white shadow-sm'
                  : status === 'COMPLETED'
                    ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                    : status === 'TIMED_OUT'
                      ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                      : 'border-[#CBD8E6] bg-[#F8FBFD] text-[#1E3A5F] opacity-75',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="truncate">
                  {formatSectionHeading(section.orderIndex, section.title)}
                </strong>
                <span className="shrink-0 font-mono text-[11px] font-bold">
                  {section.durationMinutes}p
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] font-semibold">
                <span>{formatSectionStatusLabel(status)}</span>
                {st && st.carryOverSeconds > 0 && (
                  <span>+{formatDuration(st.carryOverSeconds)} cộng dồn</span>
                )}
                {st && st.unusedSecondsCarriedOut > 0 && status === 'COMPLETED' && (
                  <span>Chuyển +{formatDuration(st.unusedSecondsCarriedOut)}</span>
                )}
              </div>
            </li>
          )
        })}
      </ol>

      {hasStrictSlotTimers && activeSectionSlots.length > 0 && (
        <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[#0F2854]">
              Các vị trí trong Phần {activeSection?.orderIndex} ({activeSectionSlots.length} vị trí)
            </span>
            <span className="text-[11px] font-medium text-[#1E3A5F]">
              {allowSlotCarryOver
                ? 'Chuyển vị trí sớm được cộng dồn giây dư sang vị trí kế tiếp trong cùng Phần (không vượt quá giờ Phần).'
                : 'Mỗi vị trí có đồng hồ cứng độc lập trong Phần.'}
            </span>
          </div>
          <ol
            aria-label="Danh sách Vị trí trong Phần"
            className="flex flex-wrap gap-2"
          >
            {activeSectionSlots.map((slot) => {
              const isCurrentSlot = activeSlot?.slotId === slot.slotId
              return (
                <li
                  key={slot.slotId}
                  aria-current={isCurrentSlot ? 'step' : undefined}
                  className={cn(
                    'flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold tabular-nums',
                    isCurrentSlot
                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                      : slot.status === 'COMPLETED'
                        ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                        : slot.status === 'TIMED_OUT'
                          ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                          : 'border-[#CBD8E6] bg-white text-[#1E3A5F]',
                  )}
                >
                  <span>Vị trí {slot.slotOrderInSection}</span>
                  {slot.allocatedSeconds !== null && (
                    <span className="font-mono text-[11px] opacity-90">
                      {formatDuration(slot.allocatedSeconds)}
                    </span>
                  )}
                  <span className="text-[11px] opacity-90">· {formatSlotStatusLabel(slot.status)}</span>
                  {slot.carryOverSeconds > 0 && (
                    <span className="rounded bg-white/20 px-1.5 py-0.5 text-[10px] font-bold">
                      +{formatDuration(slot.carryOverSeconds)} cộng dồn
                    </span>
                  )}
                  {slot.unusedSecondsCarriedOut > 0 && slot.status === 'COMPLETED' && (
                    <span className="rounded bg-[#14765e]/10 px-1.5 py-0.5 text-[10px] font-bold">
                      Chuyển +{formatDuration(slot.unusedSecondsCarriedOut)}
                    </span>
                  )}
                </li>
              )
            })}
          </ol>
        </div>
      )}

      {activeSection?.description && (
        <p className="text-xs text-[#1E3A5F]">
          <strong>Hướng dẫn Phần {activeSection.orderIndex}:</strong> {activeSection.description}
        </p>
      )}

      {showStrictSlotClock &&
        activeSlot &&
        activeSlotRemainingSeconds !== null &&
        activeSlotRemainingSeconds > 0 &&
        activeSlotRemainingSeconds <= 15 && (
          <p className="rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-semibold text-[#855209]">
            Còn dưới 15 giây cuối Vị trí {activeSlot.slotOrderInSection}: hãy hoàn tất lưu lượt trả
            lời trước khi vị trí tự động khóa (cửa sổ ân hạn 5 giây).
          </p>
        )}

      {activeSectionRemainingSeconds !== null &&
        activeSectionRemainingSeconds > 0 &&
        activeSectionRemainingSeconds <= 15 && (
          <p className="rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-semibold text-[#855209]">
            Còn dưới 15 giây cuối Phần {activeSection?.orderIndex}: hệ thống sẽ tự động bỏ qua sinh
            thêm câu hỏi phụ và khóa Phần khi hết giờ.
          </p>
        )}
    </div>
  )
}
