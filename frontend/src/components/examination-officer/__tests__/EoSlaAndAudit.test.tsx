import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PronunciationAssessmentCard } from '@/components/audio/PronunciationAssessmentCard'
import type { ExamShift, PronunciationAssessmentEvidence } from '@/types/officialExam.types'
import { OverdueSlaBadge } from '../OverdueSlaBadge'
import { isPreOpenShift } from '../shiftStaffHelpers'

describe('Khảo thí: khóa phòng, quá hạn xử lý và điểm phát âm rỗng', () => {
  it('chỉ mở danh sách phòng trước giờ bắt đầu và khi chưa mở đề', () => {
    vi.useRealTimers()
    const now = Date.parse('2026-12-31T08:00:00Z')
    const shift = { status: 'scheduled', isExamPublished: false, startTime: '2026-12-31T08:00:01Z' } as ExamShift
    expect(isPreOpenShift(shift, now)).toBe(true)
    expect(isPreOpenShift({ ...shift, startTime: '2026-12-31T08:00:00Z' }, now)).toBe(false)
    expect(isPreOpenShift({ ...shift, isExamPublished: true }, now)).toBe(false)
    expect(isPreOpenShift({ ...shift, status: 'in_progress' }, now)).toBe(false)
  })

  it('hiện huy hiệu đỏ chỉ khi máy chủ báo quá hạn', () => {
    const { rerender } = render(<OverdueSlaBadge isOverdue pendingHours={49.5} />)
    expect(screen.getByText('Quá hạn xử lý (> 48h)')).toHaveAttribute('title', 'Đã chờ xử lý 49,5 giờ')
    rerender(<OverdueSlaBadge isOverdue={false} pendingHours={47} />)
    expect(screen.queryByText(/Quá hạn/)).not.toBeInTheDocument()
  })

  it('không biến điểm phát âm rỗng thành 0', () => {
    const assessment = {
      provider: 'azure_speech',
      assessmentMode: 'SCRIPTED',
      locale: 'en-US',
      accuracyScore: null,
      fluencyScore: null,
      prosodyScore: null,
      completenessScore: null,
      pronunciationScore: null,
      speechRateWpm: null,
      pauseCount: 0,
      mispronouncedWordCount: 0,
      omissionCount: 0,
      words: [{ word: 'cat', offsetMs: 0, durationMs: 100, accuracyScore: null, errorType: 'None' }],
      assessedAt: '',
    } satisfies PronunciationAssessmentEvidence
    const { container } = render(<PronunciationAssessmentCard assessment={assessment} />)
    expect(screen.getByText(/Tổng phát âm: Chưa có điểm/)).toBeInTheDocument()
    expect(container.textContent).not.toMatch(/(^|\D)0(\.0)?\/100/)
    expect(container.textContent).not.toContain('0.0')
  })
})
