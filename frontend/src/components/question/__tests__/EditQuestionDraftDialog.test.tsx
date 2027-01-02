import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EditQuestionDraftDialog } from '../EditQuestionDraftDialog'
import { courseCloService } from '@/services/courseClo.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { questionService } from '@/services/question.service'
import type { QuestionDetail } from '@/types/rubric.types'

vi.mock('@/services/courseClo.service', () => ({
  courseCloService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/courseQuestionType.service', () => ({
  courseQuestionTypeService: {
    list: vi.fn(),
  },
}))

vi.mock('@/services/question.service', () => ({
  questionService: {
    updateDraft: vi.fn(),
    uploadQuestionImage: vi.fn(),
  },
}))

const COURSE_UUID = '11111111-1111-4111-8111-111111111111'
const CLO1_UUID = '22222222-2222-4222-8222-222222222221'
const CLO2_UUID = '22222222-2222-4222-8222-222222222222'

function makeQuestion(overrides: Partial<QuestionDetail> = {}): QuestionDetail {
  return {
    id: 'question-1',
    courseId: COURSE_UUID,
    courseCode: 'PRN231',
    cloId: CLO1_UUID,
    cloCode: 'CLO1',
    rubricId: 'rubric-1',
    title: 'Clean Architecture DIP',
    content: 'Giải thích Dependency Inversion Principle và lợi ích khi kiểm thử.',
    sampleAnswer:
      'Module cấp cao không phụ thuộc trực tiếp module cấp thấp; cả hai phụ thuộc vào abstraction thông qua interface.',
    keyPoints: ['Phụ thuộc abstraction', 'Giảm coupling'],
    difficulty: 'medium',
    bloomLevel: 'Analyze',
    source: 'manual',
    approvalStatus: 'DRAFT',
    submittedBy: 'lecturer-1',
    submittedByName: 'Giảng viên A',
    approvedBy: null,
    approvedByName: null,
    reviewNotes: null,
    isActive: true,
    createdAt: '2026-11-20T00:00:00Z',
    rubric: {
      id: 'rubric-1',
      name: 'Rubric 10.0',
      description: 'Chuẩn chấm 10đ',
      totalMaxScore: 10,
      criteria: [
        {
          id: 'crit-1',
          criterionName: 'Định nghĩa đúng',
          description: 'Trình bày chính xác',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Understand',
          orderIndex: 1,
        },
        {
          id: 'crit-2',
          criterionName: 'Ví dụ áp dụng',
          description: 'Liên hệ .NET 8',
          maxScore: 5,
          weight: 0.5,
          bloomLevel: 'Analyze',
          orderIndex: 2,
        },
      ],
    },
    ...overrides,
  }
}

const activeClos = [
  {
    id: CLO1_UUID,
    courseId: COURSE_UUID,
    cloCode: 'CLO1',
    description: 'Áp dụng Clean Architecture',
    bloomLevel: 'Apply' as const,
    orderIndex: 1,
    isActive: true,
    createdAt: '2026-09-01T00:00:00Z',
  },
  {
    id: CLO2_UUID,
    courseId: COURSE_UUID,
    cloCode: 'CLO2',
    description: 'Thiết kế REST API chuẩn RFC 7807',
    bloomLevel: 'Analyze' as const,
    orderIndex: 2,
    isActive: true,
    createdAt: '2026-09-01T00:00:00Z',
  },
]

describe('EditQuestionDraftDialog — MF-05 SELECTED_CLOS CLO guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([])
    vi.mocked(questionService.updateDraft).mockResolvedValue({
      questionId: 'question-1',
      rubricId: 'rubric-1',
      approvalStatus: 'DRAFT',
    } as never)
  })

  afterEach(cleanup)

  it('does not offer a null "Chưa gắn CLO" option when active CLOs exist and keeps a valid CLO selected', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ cloId: CLO1_UUID, cloCode: 'CLO1' })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    const cloTrigger = await screen.findByRole('button', { name: 'Chọn chuẩn đầu ra CLO' })
    await waitFor(() => expect(cloTrigger).toBeEnabled())
    expect(cloTrigger).toHaveTextContent('CLO1 · Áp dụng Clean Architecture')

    fireEvent.click(cloTrigger)
    expect(await screen.findByRole('option', { name: /CLO1/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /CLO2/ })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'Chưa gắn CLO' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('option', { name: /CLO2/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          cloId: CLO2_UUID,
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('blocks saving a question with cloId=null when the course has active CLOs until a valid CLO is selected', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ cloId: null, cloCode: null })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    const cloTrigger = await screen.findByRole('button', { name: 'Chọn chuẩn đầu ra CLO' })
    await waitFor(() => expect(cloTrigger).toBeEnabled())

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    expect(
      await screen.findByText('Vui lòng chọn chuẩn đầu ra (CLO) đang hoạt động của môn học.'),
    ).toBeInTheDocument()
    expect(questionService.updateDraft).not.toHaveBeenCalled()

    fireEvent.click(cloTrigger)
    fireEvent.click(await screen.findByRole('option', { name: /CLO1/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          cloId: CLO1_UUID,
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('still permits saving when the course has no active CLOs configured', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue([])
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ cloId: null, cloCode: null })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          cloId: null,
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('uploads an image and description for manual questions and forwards them to updateDraft', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/diagram.png',
      objectKey: 'questions/202611/diagram.png',
      fileName: 'diagram.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    })
    const onSaved = vi.fn()

    const { container } = render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ source: 'manual', imageUrl: null, imageDescription: null })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement
    const file = new File(['png-bytes'], 'diagram.png', { type: 'image/png' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() =>
      expect(questionService.uploadQuestionImage).toHaveBeenCalledWith(file, ''),
    )

    const descInput = await screen.findByLabelText('Mô tả ảnh')
    fireEvent.change(descInput, { target: { value: 'Sơ đồ kiến trúc 4 tầng' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          imageUrl: '/uploads/questions/202611/diagram.png',
          imageDescription: 'Sơ đồ kiến trúc 4 tầng',
          clearImage: false,
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('allows clearing only imageDescription ("") while preserving imageUrl, and clearing the whole image with clearImage=true', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const onSaved = vi.fn()

    const { rerender } = render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          source: 'manual',
          imageUrl: '/uploads/questions/202611/existing.png',
          imageDescription: 'Mô tả cũ',
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    const descInput = screen.getByLabelText('Mô tả ảnh')
    expect(descInput).toHaveValue('Mô tả cũ')

    fireEvent.change(descInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          imageUrl: '/uploads/questions/202611/existing.png',
          imageDescription: '',
          clearImage: false,
        }),
      ),
    )

    vi.clearAllMocks()
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    vi.mocked(questionService.updateDraft).mockResolvedValue({ questionId: 'question-2' } as never)

    rerender(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          id: 'question-2',
          source: 'manual',
          imageUrl: '/uploads/questions/202611/existing.png',
          imageDescription: 'Mô tả cũ',
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Xóa ảnh' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Xóa ảnh' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-2',
        expect.objectContaining({
          imageUrl: null,
          imageDescription: null,
          clearImage: true,
        }),
      ),
    )
  })

  it('disables image upload for non-manual questions and allows clearing legacy stale images via clearImage=true', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const onSaved = vi.fn()

    const { container } = render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          source: 'flm_api',
          imageUrl: '/uploads/questions/202611/legacy.png',
          imageDescription: 'Legacy AI image',
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    expect(container.querySelector('input[type="file"]')).toBeNull()
    expect(screen.queryByRole('button', { name: /Thêm ảnh|Thay ảnh/ })).toBeNull()
    expect(
      screen.getByText('Chỉ câu hỏi tạo thủ công mới hỗ trợ đính kèm hình ảnh.'),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    expect(
      await screen.findByText(
        'Chỉ câu hỏi tạo thủ công mới hỗ trợ đính kèm hình ảnh. Vui lòng bấm "Bỏ ảnh" trước khi lưu.',
      ),
    ).toBeInTheDocument()
    expect(questionService.updateDraft).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh' }))
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          imageUrl: null,
          imageDescription: null,
          clearImage: true,
        }),
      ),
    )
  })

  it('validates rubric name <= 200, criterion name <= 200, score <= 10 and 2-decimal precision, and imageDescription <= 2000', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          source: 'manual',
          imageUrl: '/uploads/questions/202611/existing.png',
          imageDescription: 'a'.repeat(2001),
          rubric: {
            id: 'rubric-1',
            name: 'R'.repeat(201),
            description: null,
            totalMaxScore: 10,
            criteria: [
              {
                id: 'crit-1',
                criterionName: 'C'.repeat(201),
                description: '',
                maxScore: 3.333,
                weight: 0.3333,
                bloomLevel: 'Understand',
                orderIndex: 1,
              },
              {
                id: 'crit-2',
                criterionName: 'Tiêu chí 2',
                description: '',
                maxScore: 6.667,
                weight: 0.6667,
                bloomLevel: 'Analyze',
                orderIndex: 2,
              },
            ],
          },
        })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    expect(
      await screen.findByText('Mô tả ảnh không được vượt quá 2000 ký tự.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Tên Barem Rubric không được vượt quá 200 ký tự.'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Tên tiêu chí không được vượt quá 200 ký tự.'),
    ).toBeInTheDocument()
    expect(
      screen.getAllByText('Điểm tiêu chí chỉ hỗ trợ tối đa 2 chữ số thập phân.'),
    ).toHaveLength(2)
    expect(questionService.updateDraft).not.toHaveBeenCalled()
  })

  it('shows "Bỏ ảnh" recovery when a non-manual question has orphan imageDescription without imageUrl', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          source: 'flm_api',
          imageUrl: null,
          imageDescription: 'Mô tả ảnh bị sót lại từ nguồn AI',
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    const clearButton = screen.getByRole('button', { name: 'Bỏ ảnh' })
    expect(clearButton).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    expect(
      await screen.findByText(
        'Chỉ câu hỏi tạo thủ công mới hỗ trợ đính kèm hình ảnh. Vui lòng bấm "Bỏ ảnh" trước khi lưu.',
      ),
    ).toBeInTheDocument()
    expect(questionService.updateDraft).not.toHaveBeenCalled()

    fireEvent.click(clearButton)
    expect(screen.queryByRole('button', { name: 'Bỏ ảnh' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))
    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          imageUrl: null,
          imageDescription: null,
          clearImage: true,
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('rejects 1e-9 (< 0.01) and 5.000000001 criterion scores so maxScore=0 is never submitted', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion()}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )

    const scoreInputs = screen.getAllByLabelText('Điểm tối đa')
    fireEvent.change(scoreInputs[0], { target: { value: '1e-9' } })
    fireEvent.change(scoreInputs[1], { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    expect(await screen.findByText('Điểm tiêu chí phải từ 0.01 đến 10.')).toBeInTheDocument()
    expect(questionService.updateDraft).not.toHaveBeenCalled()

    fireEvent.change(scoreInputs[0], { target: { value: '5' } })
    fireEvent.change(scoreInputs[1], { target: { value: '5.000000001' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    expect(
      await screen.findByText('Điểm tiêu chí chỉ hỗ trợ tối đa 2 chữ số thập phân.'),
    ).toBeInTheDocument()
    expect(questionService.updateDraft).not.toHaveBeenCalled()
  })

  it('uploads image pasted via Ctrl+V for manual drafts and ignores paste for AI drafts', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const pastedFile = new File(['png-bytes'], 'clipboard.png', { type: 'image/png' })
    vi.mocked(questionService.uploadQuestionImage).mockResolvedValue({
      imageUrl: '/uploads/questions/202611/clipboard.png',
      objectKey: 'questions/202611/clipboard.png',
      fileName: 'clipboard.png',
      contentType: 'image/png',
      sizeBytes: 1024,
    })

    const { rerender } = render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ source: 'flm_api', imageUrl: null, imageDescription: null })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )

    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()

    rerender(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ source: 'manual', imageUrl: null, imageDescription: null })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )

    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    })

    await waitFor(() =>
      expect(questionService.uploadQuestionImage).toHaveBeenCalledWith(pastedFile, ''),
    )
    expect(await screen.findByLabelText('Mô tả ảnh')).toBeInTheDocument()
  })

  it('rejects unsupported pasted MIME and recovers upload lock after failure in EditQuestionDraftDialog', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    const gifFile = new File(['gif'], 'bad.gif', { type: 'image/gif' })
    const pngFile = new File(['png'], 'good.png', { type: 'image/png' })

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ source: 'manual', imageUrl: null, imageDescription: null })}
        onClose={vi.fn()}
        onSaved={vi.fn()}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )

    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/gif', getAsFile: () => gifFile }],
        files: [gifFile],
      },
    })
    expect(
      await screen.findByText('Định dạng tệp không được hỗ trợ. Chỉ chấp nhận PNG, JPG hoặc WebP.'),
    ).toBeInTheDocument()
    expect(questionService.uploadQuestionImage).not.toHaveBeenCalled()

    vi.mocked(questionService.uploadQuestionImage)
      .mockRejectedValueOnce(new Error('Network failed'))
      .mockResolvedValueOnce({
        imageUrl: '/uploads/questions/202611/good.png',
        objectKey: 'questions/202611/good.png',
        fileName: 'good.png',
        contentType: 'image/png',
        sizeBytes: 512,
      })

    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
        files: [pngFile],
      },
    })
    await waitFor(() => expect(questionService.uploadQuestionImage).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Thêm ảnh' })).toBeEnabled())

    fireEvent.paste(screen.getByLabelText('Nội dung câu hỏi'), {
      clipboardData: {
        getData: () => '',
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => pngFile }],
        files: [pngFile],
      },
    })
    await waitFor(() => expect(questionService.uploadQuestionImage).toHaveBeenCalledTimes(2))
    expect(await screen.findByLabelText('Mô tả ảnh')).toBeInTheDocument()
  })

  it('Wave 1B: blocks saving when courseCloService.list fails so cloId=null cannot bypass validation', async () => {
    vi.mocked(courseCloService.list).mockRejectedValueOnce(new Error('Không thể tải CLO'))
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({ cloId: null, cloCode: null })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    expect(await screen.findByRole('button', { name: 'Tải lại CLO' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    expect(questionService.updateDraft).not.toHaveBeenCalled()
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('clears stale authoringConfigJson when switching exam question from TEXT_WRITING to ORAL_STANDARD', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-writing',
        courseId: COURSE_UUID,
        code: 'WRITING',
        name: 'Viết luận',
        archetypeCode: 'TEXT_WRITING',
        description: null,
        displayOrder: 1,
        isActive: true,
        usageCount: 1,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 'qt-oral',
        courseId: COURSE_UUID,
        code: 'ORAL',
        name: 'Vấn đáp chuẩn',
        archetypeCode: 'ORAL_STANDARD',
        description: null,
        displayOrder: 2,
        isActive: true,
        usageCount: 1,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          usageScope: 'exam',
          questionTypeId: 'qt-writing',
          questionTypeName: 'Viết luận',
          authoringConfigJson: JSON.stringify({ minWords: 120, maxWords: 200 }),
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    const qtTrigger = await screen.findByRole('button', { name: 'Chọn Loại câu hỏi thi thật' })
    await waitFor(() => expect(qtTrigger).toBeEnabled())

    fireEvent.click(qtTrigger)
    fireEvent.click(await screen.findByRole('option', { name: /Vấn đáp chuẩn/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({
          questionTypeId: 'qt-oral',
          authoringConfigJson: '',
        }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })

  it('saves an incomplete official Cloze question as a draft without sending empty placeholder items', async () => {
    vi.mocked(courseCloService.list).mockResolvedValue(activeClos)
    vi.mocked(courseQuestionTypeService.list).mockResolvedValue([
      {
        id: 'qt-cloze',
        courseId: COURSE_UUID,
        code: 'CLOZE',
        name: 'Đọc từ khuyết',
        archetypeCode: 'ORAL_CLOZE_READ_ALOUD',
        description: null,
        displayOrder: 1,
        isActive: true,
        usageCount: 0,
        createdBy: 'head-1',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      },
    ])
    const onSaved = vi.fn()

    render(
      <EditQuestionDraftDialog
        open
        question={makeQuestion({
          usageScope: 'exam',
          questionTypeId: 'qt-cloze',
          questionTypeName: 'Đọc từ khuyết',
          content: 'A passage is still being drafted.',
          items: [],
        })}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Lưu bản nháp' })).toBeEnabled(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }))

    await waitFor(() =>
      expect(questionService.updateDraft).toHaveBeenCalledWith(
        'question-1',
        expect.objectContaining({ items: [] }),
      ),
    )
    expect(onSaved).toHaveBeenCalledWith('question-1')
  })
})
