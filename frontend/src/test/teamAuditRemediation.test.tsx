import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ClozePassagesEditor } from '@/components/official-exams/ClozePassagesEditor'
import { OfficialBlueprintEditorPanel } from '@/components/official-exams/OfficialBlueprintEditorPanel'
import { synthesizeClozeSampleAnswer } from '@/lib/examPaperAuthoring'
import { isLanguageCourse } from '@/lib/courseLanguage'
import { isShiftEndedForAudit, parseSuspiciousReasons } from '@/pages/lecturer/auditStatus'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { ExamShift } from '@/types/officialExam.types'

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: { list: vi.fn() },
}))
vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: { list: vi.fn() },
}))
vi.mock('@/services/examPreparation.service', () => ({
  examPreparationService: { papers: vi.fn() },
}))
vi.mock('@/services/officialBlueprint.service', () => ({
  officialBlueprintService: {
    getActive: vi.fn(),
    listVersions: vi.fn(),
    save: vi.fn(),
  },
}))

describe('Team Audit Remediation Regressions (FE)', () => {
  it('H-03: synthesizeClozeSampleAnswer replaces [Keys:...] and strips stale key blocks when blanks are cleared', () => {
    const updated = synthesizeClozeSampleAnswer(
      'Passage [Part1 Keys: (1) old, (2) stale] extra [Key: (1) dup]',
      [
        { orderIndex: 1, promptText: 'customs', expectedAnswer: 'customs', scoringNotes: '', internalWeight: 1 },
        { orderIndex: 2, promptText: 'respect', expectedAnswer: 'respect', scoringNotes: '', internalWeight: 1 },
      ],
    )
    expect(updated).toContain('[Key: (1) customs, (2) respect]')
    expect(updated).not.toContain('old')
    expect(updated).not.toContain('dup')

    const cleared = synthesizeClozeSampleAnswer(updated, [])
    expect(cleared).not.toContain('[Key:')
    expect(cleared).not.toContain('customs')
    expect(cleared).toBe('Passage extra')
  })

  it('H-04: ClozePassagesEditor blocks destructive raw edits on [n:___] markers without dropping items', () => {
    const onChange = vi.fn()
    render(
      <ClozePassagesEditor
        passages={1}
        total={2}
        content="Learn [1:cus____] and show [2:re_____]."
        items={[
          { orderIndex: 1, promptText: 'customs', expectedAnswer: 'customs', scoringNotes: 'Note 1', internalWeight: 1 },
          { orderIndex: 2, promptText: 'respect', expectedAnswer: 'respect', scoringNotes: 'Note 2', internalWeight: 1 },
        ]}
        disabled={false}
        onChange={onChange}
      />,
    )

    const textarea = screen.getByLabelText(/Nội dung câu hỏi · Đoạn 1/i)

    // Corrupting [1:cus____] -> [1:cus____ must NOT drop item #1
    fireEvent.change(textarea, { target: { value: 'Learn [1:cus____ and show [2:re_____].' } })
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText(/Không sửa trực tiếp ký hiệu/i)).toBeInTheDocument()

    // Editing prose around intact markers works cleanly and keeps both items
    fireEvent.change(textarea, { target: { value: 'Always learn [1:cus____] and show [2:re_____]!' } })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls[0][1]).toHaveLength(2)
  })

  it('H-05: OfficialBlueprintEditorPanel rejects half-filled or duplicate Band rows instead of silently dropping them', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue([])
    vi.mocked(examPreparationService.papers).mockResolvedValue([])
    vi.mocked(officialBlueprintService.listVersions).mockResolvedValue([])
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-oral',
        courseId: 'c-ent',
        code: 'READING_MULTI_ORAL',
        name: 'Reading Oral',
        description: null,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        displayOrder: 1,
        isActive: true,
        usageCount: 0,
        createdBy: 'head-1',
        createdAt: '2026-09-01T00:00:00Z',
        updatedAt: '2026-09-01T00:00:00Z',
      },
    ])
    vi.mocked(officialBlueprintService.getActive).mockResolvedValue({
      hasBlueprint: true,
      blueprint: {
        id: 'bp-1',
        courseId: 'c-ent',
        courseCode: 'ENT403',
        academicProgramCode: 'PEN',
        name: 'Khung ENT403',
        structureKind: 'OFFICIAL',
        version: 1,
        parentStructureId: null,
        totalQuestions: 1,
        easyCount: 0,
        mediumCount: 1,
        hardCount: 0,
        durationMinutes: 15,
        requiredSetCount: 1,
        isActive: true,
        isReferenced: false,
        createdBy: 'head-1',
        createdAt: '2026-09-01T00:00:00Z',
        sections: [
          {
            id: 'sec-1',
            orderIndex: 1,
            title: 'Part 2',
            description: null,
            durationMinutes: 15,
            rubric: {
              id: 'rub-1',
              name: 'Speaking Rubric',
              description: null,
              totalMaxScore: 10,
              criteria: [
                {
                  id: 'crit-1',
                  criterionName: 'Range',
                  description: null,
                  maxScore: 5,
                  weight: 0.5,
                  bloomLevel: null,
                  orderIndex: 1,
                  bandDescriptors: [
                    { band: '10', descriptor: 'Broad range' },
                    { band: '8', descriptor: '' },
                  ],
                },
                {
                  id: 'crit-2',
                  criterionName: 'Accuracy',
                  description: null,
                  maxScore: 5,
                  weight: 0.5,
                  bloomLevel: null,
                  orderIndex: 2,
                  bandDescriptors: null,
                },
              ],
            },
            slots: [
              {
                id: 'slot-1',
                sectionId: 'sec-1',
                slotOrderInSection: 1,
                globalOrderIndex: 1,
                questionTypeId: 'qt-oral',
                questionTypeName: 'Reading Oral',
                questionTypeCode: 'READING_MULTI_ORAL',
                archetypeCode: 'STIMULUS_MULTI_ORAL',
                cloId: null,
                cloCode: null,
                difficulty: 'medium',
                bloomLevel: null,
                maxPoints: 10,
                inputMode: 'VoiceOnly',
                transcriptBufferSeconds: null,
                hasFollowUp: false,
                maxFollowUpQuestions: 0,
                minSubItems: 3,
                maxSubItems: 3,
                gradingMode: 'AUDIO_NATIVE_RUBRIC',
              },
            ],
          },
        ],
      },
    })

    render(<OfficialBlueprintEditorPanel courseId="c-ent" courseCode="ENT403" academicProgramCode="PEN" />)
    expect(await screen.findByText(/Tổng trọng số: 10\.00 \/ 10\.00 đ/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Lưu Khung đề thi thật/i }))
    expect(await screen.findByText(/chưa nhập đủ nhãn Band và mô tả/i)).toBeInTheDocument()
    expect(officialBlueprintService.save).not.toHaveBeenCalled()
  })

  it('H-07: parseSuspiciousReasons splits pipe-delimited reasons and translates internal tags', () => {
    const reasons = parseSuspiciousReasons(
      'AI confidence 0.55 is below 0.75. | [AZURE_PRONUNCIATION_DELTA] Lệch phát âm 0.80đ | [AZURE_PA_AUDIO_OVERSIZED] | [DUAL_MODEL_DEGRADED] Chấm 1 mô hình',
    )
    expect(reasons).toEqual([
      'AI confidence 0.55 is below 0.75.',
      'Lệch phát âm 0.80đ',
      'Tệp ghi âm vượt ngưỡng dung lượng phân tích phát âm tự động — vui lòng nghe trực tiếp bản ghi âm.',
      'Chấm 1 mô hình',
    ])
  })

  it('M-04 & M-08: isLanguageCourse matches edge-case English codes and isShiftEndedForAudit respects extendedEndTime', () => {
    expect(isLanguageCourse('ENT401A')).toBe(true)
    expect(isLanguageCourse('ENG_SPEAK')).toBe(true)
    expect(isLanguageCourse('ENTERPRISE101')).toBe(false)

    const now = Date.now()
    const shift: ExamShift = {
      id: 'shift-1',
      sessionId: 'sess-1',
      shiftName: 'Ca 1',
      roomLab: 'Lab 101',
      startTime: new Date(now - 65 * 60_000).toISOString(),
      endTime: new Date(now - 5 * 60_000).toISOString(),
      extendedEndTime: new Date(now + 10 * 60_000).toISOString(),
      proctorUserId: null,
      examinerUserId: null,
      examinerName: null,
      proctorName: null,
      status: 'in_progress',
    }
    expect(isShiftEndedForAudit(shift)).toBe(false)
    expect(isShiftEndedForAudit({ ...shift, extendedEndTime: new Date(now - 3 * 60_000).toISOString() })).toBe(true)
  })
})
