import * as recorder from '@/hooks/useAudioRecorder'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import api from '@/services/api.client'
import { mockExamService } from '@/services/mockExam.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { MockTimeLeft } from '../MockTimeLeft'
import { EnglishMockRoom } from '../EnglishMockRoom'
import { MockBlueprint } from '../MockBlueprint'
import type { MockSection } from '@/types/mockEnglish'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  sessionStorage.clear()
  vi.restoreAllMocks()
})
it('keeps the draft when changing parts and jumps back to an unanswered question from review', () => {
  const first = structuredClone(sections[0])
  first.title = 'Part 1'
  first.sectionId = 'first'
  first.orderIndex = 1
  first.slots[0].slotId = 'slot-1'
  first.slots[0].answers[0].answerId = 'turn-1'
  first.slots[0].inputModality = 'VOICE'
  render(
    <MemoryRouter>
      <EnglishMockRoom session={session} sections={[first, ...sections]} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Tăng cỡ chữ' }))
  expect(screen.getByText('115%')).toBeInTheDocument()
  const strip = within(screen.getByRole('navigation', { name: 'Câu hỏi' }))
  expect(strip.getAllByRole('button')).toHaveLength(1)
  expect(strip.getByRole('button', { name: '1' })).toHaveAttribute('aria-current', 'step')
  fireEvent.click(screen.getByRole('button', { name: /Part 3/ }))
  expect(strip.getAllByRole('button')).toHaveLength(1)
  expect(strip.getByRole('button', { name: '2' })).toHaveAttribute('aria-current', 'step')
  fireEvent.change(screen.getByLabelText('Bài luận'), { target: { value: 'Draft' } })
  expect(screen.getByText('1/5 từ')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Nộp bài'))
  expect(within(screen.getByRole('dialog')).getByText(/Còn thiếu 4 từ/)).toBeInTheDocument()
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '1' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByText('Ghi âm')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Câu tiếp'))
  expect(screen.getByLabelText('Bài luận')).toHaveValue('Draft')
})
const id = '11111111-1111-4111-8111-111111111111'
function timedSections(): MockSection[] {
  return [840, 420, 0].map((end, i) => {
    const part = structuredClone(sections[0])
    part.sectionId = 'part-' + i
    part.orderIndex = i + 1
    part.title = 'Part ' + (i + 1)
    part.endsAtRemainingSeconds = end
    part.durationMinutes = i === 0 ? 6 : 7
    part.slots[0].answers[0].answerId = 'answer-' + i
    return part
  })
}
it('counts down to expiry outside the exam room', () => {
  vi.useFakeTimers()
  render(<MockTimeLeft expiresAt={new Date(Date.now() + 2000).toISOString()} />)
  expect(screen.getByText('Còn 00:02')).toBeVisible()
  act(() => { vi.advanceTimersByTime(2000) })
  expect(screen.getByText('Đã hết giờ')).toBeVisible()
})

it('keeps the English mock clock running while confirming departure', async () => {
  vi.useFakeTimers()
  const post = vi.spyOn(api, 'post')
  render(
    <MemoryRouter>
      <EnglishMockRoom session={{ ...session, remainingSeconds: 1200 }} sections={timedSections()} />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Rời phòng' }))
  expect(screen.getByText(/vẫn tiếp tục chạy/)).toBeVisible()
  await act(async () => { vi.advanceTimersByTime(2000) })
  fireEvent.click(screen.getByText('Tiếp tục thi'))
  expect(screen.getByText('19:58')).toBeVisible()
  expect(post).not.toHaveBeenCalled()
})


it('advances only after confirmation and locks the completed part without submitting', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { remainingSeconds: 840 } })
  render(
    <MemoryRouter>
      <EnglishMockRoom session={{ ...session, remainingSeconds: 1200 }} sections={timedSections()} />
    </MemoryRouter>,
  )
  expect(screen.queryByRole('button', { name: 'Nộp bài' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Chuyển phần' }))
  expect(screen.getByText(/không thể quay lại/)).toBeVisible()
  await act(async () => { fireEvent.click(screen.getByText('Xác nhận chuyển phần')) })
  expect(post).toHaveBeenCalledWith(expect.stringMatching(/parts\/1\/advance$/))
  expect(screen.getByRole('button', { name: /Part 1/ })).toBeDisabled()
  expect(screen.getByRole('timer')).toHaveTextContent('07:00')
})

it('counts both clocks from server time, warns, auto-saves and locks other parts', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const parts = timedSections()
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      answerId: id,
      questionId: id,
      transcript: 'Draft',
      status: 'answered',
      answeredAt: new Date().toISOString(),
    },
  })
  const view = render(
    <MemoryRouter>
      <EnglishMockRoom session={{ ...session, remainingSeconds: 1200 }} sections={parts} />
    </MemoryRouter>,
  )
  expect(screen.getByRole('timer')).toHaveTextContent('06:00')
  expect(screen.getByText('Câu tiếp')).toBeDisabled()
  expect(screen.getByRole('button', { name: /Part 2/ })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Bài luận'), { target: { value: 'Draft' } })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300000)
  })
  expect(screen.getByRole('timer')).toHaveClass('text-orange-800')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000)
  })
  expect(screen.getByRole('timer')).toHaveClass('text-rose-800')
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30000)
  })
  expect(screen.getByRole('timer')).toHaveTextContent('07:00')
  expect(screen.getByRole('button', { name: /Part 1/ })).toBeDisabled()
  expect(screen.getByText('Câu trước')).toBeDisabled()
  expect(post).toHaveBeenCalledTimes(1)
  expect((post.mock.calls[0][1] as FormData).get('SectionAutoSave')).toBe('true')
  view.unmount()
  render(
    <MemoryRouter>
      <EnglishMockRoom session={{ ...session, remainingSeconds: 405 }} sections={parts} />
    </MemoryRouter>,
  )
  expect(screen.getByRole('timer')).toHaveTextContent('06:45')
  expect(screen.getByRole('button', { name: /Part 3/ })).toHaveAttribute('aria-pressed', 'true')
})

it('automatically submits once when the final part expires', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
  const submit = vi.spyOn(mockExamService, 'submitSession').mockRejectedValue(new Error('Offline'))
  render(
    <MemoryRouter>
      <EnglishMockRoom session={{ ...session, remainingSeconds: 2 }} sections={timedSections()} />
    </MemoryRouter>,
  )
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5000)
  })
  expect(submit).toHaveBeenCalledTimes(1)
  expect(screen.getByRole('timer')).toHaveTextContent('00:00')
  expect(screen.getByLabelText('Bài luận')).toBeDisabled()
})
it('counts Part 2.1 as a single question and keeps its reading passage separate from the answers', () => {
  const parts = structuredClone(sections)
  const slot = parts[0].slots[0]
  slot.inputModality = 'VOICE'
  slot.archetypeCode = 'STIMULUS_MULTI_ORAL'
  slot.questionTypeCode = 'READING_MULTI_ORAL'
  slot.content = 'Reading passage'
  slot.items = [1, 2, 3].map(orderIndex => ({ orderIndex, id: String(orderIndex), promptText: 'Prompt ' + orderIndex }))
  slot.answers = slot.items.map(i => ({ questionItemId: i.id, answerId: i.id, status: 'pending' }))
  render(<MemoryRouter><EnglishMockRoom session={session} sections={parts} /></MemoryRouter>)
  expect(within(screen.getByRole('navigation', { name: 'Câu hỏi' })).getAllByRole('button')).toHaveLength(1)
  const answers = within(screen.getByRole('region', { name: 'Phần trả lời' }))
  expect(answers.getAllByText(/^Prompt /)).toHaveLength(3)
  fireEvent.click(answers.getByText('Prompt 3'))
  expect(answers.getByText('Phần trả lời · Ý 3')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Đề bài' })).getByText('Reading passage')).toBeVisible()
  expect(screen.getByText('Câu tiếp')).toBeDisabled()
})
it('refreshes private audio and shares the listening limit across items after remount', async () => {
  const listening = structuredClone(sections)
  const slot = listening[0].slots[0]
  slot.inputModality = 'VOICE'
  slot.questionTypeCode = 'LISTENING_SPEAKING'
  slot.audioPreviewUrl = 'https://example.org/fresh.wav'
  slot.maxAudioPlays = 1
  slot.items = [
    { id: 'a', orderIndex: 1, promptText: 'First' },
    { id: 'b', orderIndex: 2, promptText: 'Second' },
  ]
  slot.answers = slot.items.map((it) => ({
    questionItemId: it.id,
    answerId: it.id,
    status: 'pending',
  }))
  const refresh = vi
    .spyOn(mockExamService, 'resumeSession')
    .mockResolvedValue({ ...session, sections: listening })
  const play = vi
    .spyOn(HTMLMediaElement.prototype, 'play')
    .mockRejectedValueOnce(new Error('network'))
    .mockResolvedValue(undefined)
  const room = (
    <MemoryRouter>
      <EnglishMockRoom session={session} sections={listening} />
    </MemoryRouter>
  )
  const view = render(room)
  const strip = within(screen.getByRole('navigation', { name: 'Câu hỏi' }))
  expect(strip.getAllByRole('button')).toHaveLength(1)
  expect(screen.getByText('First')).toBeVisible()
  expect(within(screen.getByRole('region', { name: 'Phần trả lời' })).getByText('Second')).toBeVisible()
  expect(screen.getByText('Câu tiếp')).toBeDisabled()
  fireEvent.click(screen.getByText('Nghe đề'))
  fireEvent.click(await screen.findByText('Thử lại'))
  await waitFor(() => expect(play).toHaveBeenCalledTimes(2))
  expect(refresh).toHaveBeenCalledTimes(2)
  const audio = view.container.querySelector('audio')!
  Object.defineProperty(audio, 'duration', { value: 80 })
  fireEvent.durationChange(audio)
  audio.currentTime = 21
  fireEvent.timeUpdate(audio)
  const bar = screen.getByRole('progressbar', { name: 'Tiến độ nghe đề' })
  expect(bar).toHaveAttribute('aria-valuenow', '21')
  expect(screen.getByText('01:20')).toBeVisible()
  fireEvent.click(screen.getByText('Second'))
  expect(screen.getByText('Phần trả lời · Ý 2')).toBeVisible()
  expect(view.container.querySelector('audio')).toBe(audio)
  expect(audio.currentTime).toBe(21)
  expect(play).toHaveBeenCalledTimes(2)
  fireEvent.ended(audio)
  expect(bar).toHaveAttribute('aria-valuenow', '80')
  expect(screen.getByText('First')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Nghe đề' })).toBeDisabled()
  view.unmount()
  render(room)
  expect(screen.getByRole('button', { name: 'Nghe đề' })).toBeDisabled()
})
const sections: MockSection[] = [
  {
    sectionId: id,
    title: 'Part 3',
    orderIndex: 3,
    durationMinutes: 10,
    slots: [
      {
        slotId: id,
        questionId: id,
        globalOrderIndex: 1,
        questionTypeName: 'Writing',
        archetypeCode: 'TEXT_WRITING',
        authoringConfigJson: '{"minWords":5,"maxWords":10}',
        maxPoints: 3.5,
        inputModality: 'TEXT',
        allowNotepad: true,
        keepStimulusVisible: true,
        title: 'Essay',
        content: 'Write an essay',
        items: [],
        answers: [{ answerId: id, status: 'pending' }],
      },
    ],
  },
]
const session = {
  sessionId: id,
  courseId: id,
  courseCode: 'ENT001',
  courseName: 'English',
  durationMinutes: 20,
  startedAt: new Date().toISOString(),
  expiresAt: new Date(Date.now() + 1200000).toISOString(),
  usedQuota: 1,
  remainingQuota: 1,
  maxDailyQuota: 2,
  hasFollowUp: false,
  questions: [],
  answers: [],
  sections,
}

it.each([false, true])('advances a failed cloze word only after success (record again: %s)', async (again) => {
  const part = structuredClone(sections[0])
  const slot = part.slots[0]
  slot.content = 'A [1:b___] and [2:p___]'
  slot.inputModality = 'VOICE'
  slot.archetypeCode = 'ORAL_CLOZE_READ_ALOUD'
  slot.items = [1, 2].map(orderIndex => ({ id: 'word-' + orderIndex, orderIndex, promptText: 'Word' }))
  slot.answers = slot.items.map(item => ({ answerId: 'a-' + item.id, questionItemId: item.id, status: 'pending' }))
  const blob = new Blob([new Uint8Array(2048)], { type: 'audio/webm' })
  const replacement = new Blob([new Uint8Array(3000)], { type: 'audio/webm' })
  let take = 0
  let recording = false
  vi.spyOn(recorder, 'useAudioRecorder').mockImplementation(() => ({
    isRecording: recording, inputLevel: 0, startRecording: async () => { recording = true },
    stopRecording: async () => { recording = false; return take++ ? replacement : blob },
  } as ReturnType<typeof recorder.useAudioRecorder>))
  const submit = vi.spyOn(mockExamService, 'submitAnswer').mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ answerId: 'a-word-2', transcript: 'pear', status: 'answered' } as Awaited<ReturnType<typeof mockExamService.submitAnswer>>)
  render(<MemoryRouter><EnglishMockRoom session={session} sections={[part]} /></MemoryRouter>)
  const nav = within(screen.getByRole('navigation', { name: 'Câu hỏi' }))
  expect(nav.getAllByRole('button')).toHaveLength(1)
  expect(screen.getByText('Câu tiếp')).toBeDisabled()
  const second = screen.getByText('(2) p___')
  await waitFor(() => expect(second).toBeEnabled())
  fireEvent.click(second)
  fireEvent.click(screen.getByRole('button', { name: 'Bắt đầu ghi âm' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Dừng ghi âm' }))
  const retry = await screen.findByRole('button', { name: 'Thử gửi lại' })
  expect(screen.getByRole('button', { name: 'Ghi lại' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Xác nhận và lưu' })).toBeNull()
  expect(screen.queryByLabelText('Nghe lại bản ghi')).toBeNull()
  if (again) {
    fireEvent.click(screen.getByRole('button', { name: 'Ghi lại' }))
    const stop = await screen.findByRole('button', { name: 'Dừng ghi âm' })
    expect(stop.querySelectorAll('svg line')).toHaveLength(36)
    expect(screen.queryByRole('button', { name: 'Thử gửi lại' })).toBeNull()
    fireEvent.click(stop)
  } else fireEvent.click(retry)
  await waitFor(() => expect(screen.getByText('(1) b___')).toHaveAttribute('aria-current', 'step'))
  expect(nav.getByText(/Đã lưu 0\/1/)).toBeInTheDocument()
  expect(screen.getByText('1/2 từ đã lưu')).toBeVisible()
  expect(submit).toHaveBeenCalledTimes(2)
  for (const [i, [, payload]] of submit.mock.calls.entries()) {
    expect(payload.questionItemId).toBe('word-2')
    expect(payload.file).toBe(i && again ? replacement : blob)
  }
})

it('restores the sections from the API and sends writing as text without a recording', async () => {
  const post = vi
    .spyOn(api, 'post')
    .mockResolvedValueOnce({ data: session })
    .mockResolvedValueOnce({
      data: {
        answerId: id,
        questionId: id,
        transcript: 'My essay',
        status: 'answered',
        answeredAt: new Date().toISOString(),
      },
    })
  const resumed = await mockExamService.resumeSession(id)
  expect(resumed.sections).toEqual(sections)
  render(
    <MemoryRouter>
      <EnglishMockRoom session={resumed} sections={sections} />
    </MemoryRouter>,
  )
  expect(screen.queryByText('Ghi âm')).toBeNull()
  fireEvent.change(screen.getByLabelText('Bài luận'), { target: { value: 'My essay' } })
  fireEvent.click(screen.getByText('Lưu bài luận'))
  expect(await screen.findByText('Đã lưu câu trả lời')).toBeInTheDocument()
  const form = post.mock.calls[1][1] as FormData
  expect(form.get('InputModality')).toBe('TEXT')
  expect(form.get('Transcript')).toBe('My essay')
  expect(form.has('File')).toBe(false)
  expect(form.has('QuestionItemId')).toBe(false)
})
it('sends the exact item and answer IDs for a spoken subquestion, leaving SE fields absent', async () => {
  const post = vi.spyOn(api, 'post').mockResolvedValue({
    data: {
      answerId: id,
      questionId: id,
      status: 'answered',
      answeredAt: new Date().toISOString(),
    },
  })
  const payload = {
    questionId: id,
    timeTakenSeconds: 12,
    file: new Blob(['audio'], { type: 'audio/webm' }),
  }
  await mockExamService.submitAnswer(id, {
    ...payload,
    answerId: id,
    questionItemId: 'item-2',
    inputModality: 'VOICE',
  })
  await mockExamService.submitAnswer(id, payload)
  const [en, se] = post.mock.calls.map((call) => call[1] as FormData)
  expect(en.get('QuestionItemId')).toBe('item-2')
  expect(en.get('AnswerId')).toBe(id)
  expect(en.get('InputModality')).toBe('VOICE')
  expect(en.has('File')).toBe(true)
  expect(se.has('QuestionItemId')).toBe(false)
  expect(se.has('InputModality')).toBe(false)
})
it('starts with three English sections and requires exactly ten points', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] })
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { version: 1 } })
  const codes = [
    'READ_ALOUD_CLOZE',
    'READING_MULTI_ORAL',
    'LISTENING_SPEAKING',
    'ENGLISH_WRITING',
    'AI_ROLEPLAY',
  ]
  vi.spyOn(courseQuestionTypeService, 'list').mockResolvedValue(
    codes.map((code) => ({
      code,
      id: code,
      name: code,
      courseId: id,
      displayOrder: 1,
      isActive: true,
      description: null,
      usageCount: 0,
      createdBy: null,
      createdAt: '',
      updatedAt: '',
    })),
  )
  render(
    <MemoryRouter>
      <MockBlueprint courseId={id} courseCode="PEN401" />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('Khung đề thi thử tiếng Anh'))
  const points = await screen.findAllByLabelText('Điểm')
  expect(points).toHaveLength(5)
  const save = screen.getByRole('button', { name: 'Lưu khung đề' })
  fireEvent.change(points[0], { target: { value: '1.01' } })
  expect(save).toBeDisabled()
  fireEvent.change(points[0], { target: { value: '1' } })
  fireEvent.click(save)
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
  expect(post).toHaveBeenCalledWith(
    '/exam-structures',
    expect.objectContaining({ totalQuestions: 5, durationMinutes: 20 }),
  )
  expect(JSON.stringify(post.mock.calls[0][1])).not.toContain('AI_ROLEPLAY')
  expect(post.mock.calls[0][1]).toMatchObject({
    sections: [expect.anything(), expect.anything(), {
      slots: [{ inputMode: 'VoiceOnly', transcriptBufferSeconds: null }],
    }],
  })
})

it('edits an oral SE mock without English subitems and preserves the total time', async () => {
  vi.spyOn(api, 'get').mockResolvedValue({ data: [] })
  const post = vi.spyOn(api, 'post').mockResolvedValue({ data: { version: 1 } })
  vi.spyOn(courseQuestionTypeService, 'list').mockResolvedValue([{
    code: 'MOCK_STD', id, name: 'Vấn đáp', courseId: id, displayOrder: 1, isActive: true,
    description: null, usageCount: 0, createdBy: null, createdAt: '', updatedAt: '',
  }])
  render(<MemoryRouter><MockBlueprint courseId={id} courseCode="SWD392" /></MemoryRouter>)
  fireEvent.click(screen.getByText('Khung đề thi thử vấn đáp'))
  expect(await screen.findAllByLabelText('Điểm')).toHaveLength(5)
  expect(screen.queryByLabelText('Số ý')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Lưu khung đề' }))
  await waitFor(() => expect(post).toHaveBeenCalledWith('/exam-structures',
    expect.objectContaining({ durationMinutes: 30, totalQuestions: 5 })))
  expect(post.mock.calls.at(-1)?.[1]).toMatchObject({
    sections: [
      { durationMinutes: 15, slots: Array(3).fill(expect.objectContaining({ questionTypeId: id, maxSubItems: 0 })) },
      { durationMinutes: 15, slots: Array(2).fill(expect.objectContaining({ questionTypeId: id, maxSubItems: 0 })) },
    ],
  })
})

it('waits for the newest essay before submitting even when an older autosave is pending', async () => {
  vi.useFakeTimers()
  type Response = Awaited<ReturnType<typeof mockExamService.submitAnswer>>
  let resolveOld!: (response: Response) => void
  let resolveLatest!: (response: Response) => void
  const save = vi.spyOn(mockExamService, 'submitAnswer')
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveOld = resolve }))
    .mockImplementationOnce(() => new Promise<Response>(resolve => { resolveLatest = resolve }))
  const submit = vi.spyOn(mockExamService, 'submitSession').mockRejectedValue(new Error('offline'))
  render(<MemoryRouter><EnglishMockRoom session={session} sections={sections} /></MemoryRouter>)
  const essay = screen.getByLabelText('Bài luận')
  fireEvent.change(essay, { target: { value: 'First draft' } })
  await act(async () => { await vi.advanceTimersByTimeAsync(1100) })
  expect(save).toHaveBeenCalledTimes(1)
  expect(essay).toBeEnabled()
  fireEvent.change(essay, { target: { value: 'Final draft' } })
  fireEvent.click(screen.getByText('Nộp bài'))
  fireEvent.click(screen.getByText('Xác nhận nộp bài'))
  expect(submit).not.toHaveBeenCalled()
  await act(async () => { resolveOld({ answerId: id, transcript: 'First draft' } as Response) })
  expect(essay).toHaveValue('Final draft')
  expect(save.mock.calls.map(([, payload]) => payload.transcript)).toEqual(['First draft', 'Final draft'])
  expect(submit).not.toHaveBeenCalled()
  await act(async () => { resolveLatest({ answerId: id, transcript: 'Final draft' } as Response) })
  expect(submit).toHaveBeenCalledTimes(1)
})

it('keeps the latest writing draft and does not submit if saving it fails', async () => {
  const submit = vi.spyOn(mockExamService, 'submitSession')
  vi.spyOn(mockExamService, 'submitAnswer').mockRejectedValue(new Error('offline'))
  render(<MemoryRouter><EnglishMockRoom session={session} sections={sections} /></MemoryRouter>)
  fireEvent.change(screen.getByLabelText('Bài luận'), { target: { value: 'Latest' } })
  fireEvent.click(screen.getByText('Nộp bài'))
  await act(async () => { fireEvent.click(screen.getByText('Xác nhận nộp bài')) })
  expect(screen.getByLabelText('Bài luận')).toHaveValue('Latest')
  expect(screen.getByLabelText('Bài luận')).toBeEnabled()
  expect(submit).not.toHaveBeenCalled()
})

it('waits for submission confirmation and returns to the mock exam lobby', async () => {
  type Result = Awaited<ReturnType<typeof mockExamService.submitSession>>
  let resolveSubmit!: (result: Result) => void
  const pending = new Promise<Result>(resolve => { resolveSubmit = resolve })
  const submit = vi.spyOn(mockExamService, 'submitSession').mockReturnValue(pending)
  render(
    <MemoryRouter initialEntries={['/mock-exam/session']}>
      <Routes>
        <Route path="/mock-exam/session" element={<EnglishMockRoom session={session} sections={sections} />} />
        <Route path="/mock-exam" element={<p>Phòng chờ thi thử</p>} />
      </Routes>
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByText('Nộp bài'))
  fireEvent.click(screen.getByText('Xác nhận nộp bài'))
  expect(await screen.findByText('Đang chờ xác nhận nộp bài')).toBeInTheDocument()
  expect(screen.queryByRole('button')).toBeNull()
  await act(async () => { resolveSubmit({ totalScore: 8 } as Result) })
  expect(await screen.findByText('Phòng chờ thi thử')).toBeInTheDocument()
  expect(submit).toHaveBeenCalledTimes(1)
})

it.each(['ENT104', 'SWT301'])('edits question types and section timing with SE-only difficulty in %s', async course => {
  const code = course === 'ENT104' ? 'LISTENING_SPEAKING' : 'THEORY'
  const slot = {
    questionTypeId: id, questionTypeCode: code, difficulty: 'hard', maxPoints: 10,
    minSubItems: 3, maxSubItems: 3, maxAudioPlays: 2, allowNotepad: true,
    keepStimulusVisible: true, inputMode: 'VoiceOnly', hasFollowUp: false,
  }
  vi.spyOn(courseQuestionTypeService, 'list').mockResolvedValue([{
    id, name: code, code, courseId: id, displayOrder: 1, isActive: true,
    description: null, usageCount: 0, createdBy: null, createdAt: '', updatedAt: '',
  }])
  vi.spyOn(api, 'get').mockResolvedValue({ data: [{
    id, name: 'Khung cũ', sections: [{title: 'Phần 1', durationMinutes: 15, slots: [slot]}],
  }] })
  const put = vi.spyOn(api, 'put').mockResolvedValue({ data: {} })
  render(<MockBlueprint embedded courseCode={course} courseId={id} />)
  const title = await screen.findByLabelText('Tên phần 1')
  expect(screen.getByRole('button', {name: 'Loại câu hỏi 1.1'})).toHaveTextContent(course === 'ENT104' ? 'Nghe hiểu' : 'Lý thuyết')
  if (course === 'ENT104') expect(screen.queryByRole('button', {name:/Độ khó/})).toBeNull()
  else {
    fireEvent.click(screen.getByRole('button', {name:'Độ khó 1.1'}))
    fireEvent.click(screen.getByRole('option', {name:'Dễ'}))
  }
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.getAllByRole('spinbutton')).toHaveLength(2)
  fireEvent.change(title, {target: {value: 'Mở đầu'}})
  fireEvent.change(screen.getByLabelText('Phút'), {target: {value: '12'}})
  fireEvent.click(screen.getByLabelText('Thêm câu sau câu 1.1'))
  expect(screen.getAllByLabelText('Phút')).toHaveLength(1)
  fireEvent.click(screen.getByLabelText('Xóa câu 1.2'))
  fireEvent.click(screen.getByRole('button', {name:'Thêm phần'}))
  expect(screen.getAllByLabelText('Phút')).toHaveLength(2)
  screen.getAllByLabelText('Điểm').forEach(field => fireEvent.change(field, {target: {value: '5'}}))
  fireEvent.submit(document.getElementById('mock-config')!)
  await waitFor(() => expect(put).toHaveBeenCalledTimes(1))
  expect(put.mock.calls[0][1]).toMatchObject({
    name:'Khung cũ',durationMinutes:17, sections:[
      {title:'Mở đầu',durationMinutes:12,slots:[{questionTypeId:id,maxPoints:5,difficulty:course === 'ENT104' ? 'hard' : 'easy',maxAudioPlays:2,allowNotepad:true}]},
      {durationMinutes:5,slots:[{questionTypeId:id,maxPoints:5}]},
    ],
  })
  expect(JSON.stringify(put.mock.calls[0][1])).not.toContain('durationSeconds')
})

it('keeps edits after insufficient questions and clears incompatible listening options on type change', async () => {
  vi.spyOn(api,'get').mockResolvedValue({data:[]})
  vi.spyOn(courseQuestionTypeService,'list').mockResolvedValue(
    ['READ_ALOUD_CLOZE','READING_MULTI_ORAL','LISTENING_SPEAKING','ENGLISH_WRITING','AI_ROLEPLAY'].map(code => ({
      id:code,name:code,code,courseId:id,displayOrder:1,isActive:true,description:null,usageCount:0,createdBy:null,createdAt:'',updatedAt:'',
    })))
  const post = vi.spyOn(api,'post').mockRejectedValue({response:{status:409,data:{
    code:'MOCK_BANK_INSUFFICIENT',detail:'Viết luận có 1/2 câu, thiếu 1 câu.'
  }}})
  render(<MockBlueprint embedded courseCode="ENT104" courseId={id} />)
  const select = await screen.findByRole('button',{name:'Loại câu hỏi 2.2'})
  fireEvent.click(select)
  expect(screen.queryByRole('option',{name:'AI_ROLEPLAY'})).toBeNull()
  fireEvent.click(screen.getByRole('option',{name:'Viết luận'}))
  fireEvent.submit(document.getElementById('mock-config')!)
  expect(await screen.findByRole('alert')).toHaveTextContent('thiếu 1 câu')
  expect(select).toHaveTextContent('Viết luận')
  expect(post.mock.calls[0][1]).toMatchObject({sections:[expect.anything(),{slots:[
    {minSubItems:1,maxSubItems:20},{questionTypeId:'ENGLISH_WRITING',maxAudioPlays:null,minSubItems:0,maxSubItems:0},
  ]},expect.anything()]})
})
