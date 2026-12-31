import { useEffectEvent } from 'react'
import { mockRoomStyles } from '@/components/mock-exam/mockRoomStyles'
import { readProgress, saveProgress } from '@/utils/examProgress'
import { questionButtonClass } from '@/components/student/questionButtonClass'
import { ExamQuestionNav, ExamReaderControls, ExamTitle } from '@/components/student/ExamNavigation'
import { useWordDrafts, wordRecordingError } from '@/hooks/useWordDrafts'
import { AnswerItems } from '@/components/student/AnswerItems'
import { RecordingMicButton } from '@/components/audio/RecordingMicButton'
import { ClozePassage, WordAnswer } from '@/components/common/ClozeWord'
import { advancePart, retryUpload } from '@/services/examParts'
import { toast } from '@/components/common/toastStore'
import { WritingWordCounter } from '@/components/WritingWordCounter'
import { writingWordLimit } from '@/lib/writingWordLimit'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Mic,
  LogOut,
  PenLine,
  Send,
  Play, Volume2,
} from 'lucide-react'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { ExamActionDialog } from '@/components/student/ExamActionDialog'
import { ds } from '@/design/system'
import { sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import { getMockExamErrorDetail, mockExamService as service } from '@/services/mockExam.service'
import {
  clearMockExamSession,
  saveMockExamAnswer,
  resolveInitialMockExamSeconds,
} from '@/utils/mockExamSessionStorage'
import type { MockSection, MockSlot } from '@/types/mockEnglish'
import type { StoredMockExamSession } from '@/types/mockExam.types'
import { ExamSubmissionProgress } from '@/components/student/ExamSubmissionProgress'

function safeUrl(url?: string) {
  return url ? sanitizeSafeMediaUrl(url, { allowBlob: false }) : null
}

function hasListeningTrack(slot: MockSlot) {
  return !!slot.audioPreviewUrl || slot.questionTypeCode === 'LISTENING_SPEAKING'
}

function hasSharedPrompt(slot: MockSlot) {
  return slot.archetypeCode === 'STIMULUS_MULTI_ORAL' || slot.questionTypeCode === 'READING_MULTI_ORAL' || hasListeningTrack(slot)
}

function Listening({
  sessionId,
  slot,
  disabled,
}: {
  sessionId: string
  slot: MockSlot
  disabled: boolean
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const key = 'mock-plays:' + sessionId + ':' + slot.slotId
  const [plays, setPlays] = useState(() => Number(sessionStorage.getItem(key)) || 0)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [duration, setDuration] = useState(0)
  const clock = (time: number) => [Math.floor(time / 60), Math.floor(time % 60)]
    .map(n => String(n).padStart(2, '0')).join(':')
  const limit = slot.maxAudioPlays ?? Infinity
  async function listen() {
    const el = audio.current
    if (!el || playing || disabled || plays >= limit) return
    setElapsed(0)
    setDuration(0)
    setPlaying(true)
    setError(false)
    try {
      // URLs expire after five minutes, often before the student reaches Part 2.
      const fresh = await service.resumeSession(sessionId)
      const source = safeUrl(
        fresh.sections?.flatMap((p) => p.slots).find((s) => s.slotId === slot.slotId)
          ?.audioPreviewUrl,
      )
      if (!source || audio.current !== el) throw Error()
      el.src = source
      await el.play()
      setPlays(plays + 1)
      sessionStorage.setItem(key, String(plays + 1))
    } catch {
      setPlaying(false)
      setError(true)
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-blue-200 bg-sky-50 px-3 py-2.5 text-[#153b69]">
      <audio
        ref={audio}
        onDurationChange={({ currentTarget }) => setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0)}
        onTimeUpdate={({ currentTarget }) => setElapsed(currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false)
          if (duration) setElapsed(duration)
        }}
        onError={() => {
          setPlaying(false)
          setError(true)
        }}
      />
      <button
        type="button"
        title={playing ? 'Đang phát…' : error ? 'Thử lại' : plays >= limit ? 'Đã hết lượt nghe' : 'Nghe đề'}
        className="grid size-10 shrink-0 place-items-center rounded-full bg-[#1C4D8D] text-white enabled:hover:bg-[#143866] disabled:cursor-default disabled:opacity-80"
        disabled={disabled || playing || plays >= limit}
        onClick={() => void listen()}
      >
        {playing ? <Volume2 className="size-5" /> : <Play className="ml-0.5 size-4" fill="currentColor" />}
        <span className="sr-only">{playing ? 'Đang phát…' : error ? 'Thử lại' : 'Nghe đề'}</span>
      </button>
      <div className="flex min-w-40 flex-1 items-center gap-2 text-xs font-semibold tabular-nums">
        <span>{clock(elapsed)}</span>
        <div role="progressbar" aria-label="Tiến độ nghe đề" aria-valuemin={0}
          aria-valuemax={duration || 100} aria-valuenow={duration ? Math.min(elapsed, duration) : undefined}
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-blue-200">
          <div className="h-full rounded-full bg-[#1C4D8D] transition-[width] duration-200"
            style={{ width: (duration ? Math.min(100, elapsed / duration * 100) : 0) + '%' }} />
        </div>
        <span>{duration ? clock(duration) : '--:--'}</span>
      </div>
      {Number.isFinite(limit) && (
        <span className="text-sm">
          Còn {Math.max(0, limit - plays)}/{limit} lượt nghe
        </span>
      )}
      {error && (
        <span role="alert" className="text-rose-700">
          Không tải được âm thanh.
        </span>
      )}
    </div>
  )
}

type Props = { session: StoredMockExamSession; sections: MockSection[] }
export function EnglishMockRoom({ session, sections }: Props) {
  const navigate = useNavigate()
  const id = session.sessionId
  const turns = sections.flatMap((part) =>
    part.slots.flatMap((slot) =>
      slot.answers.map((answer) => ({
        part,
        slot,
        answer,
        item: slot.items.find((it) => it.id === answer.questionItemId),
      })),
    ),
  )
  const [seconds, setSeconds] = useState(() => resolveInitialMockExamSeconds(session))
  const timed = sections.every((p) => typeof p.endsAtRemainingSeconds === 'number')
  const active = timed
    ? (sections.find((p) => seconds > (p.endsAtRemainingSeconds ?? 0)) ??
      sections[sections.length - 1])
    : undefined
  const progressKey = 'ent:' + id
  const [previous] = useState(() => readProgress(progressKey, {
    answerId: '', drafts: {} as Record<string, string>, notes: {} as Record<string, string>,
  }))
  const [index, setIndex] = useState(() => {
    const last = turns.findIndex(t => t.answer.answerId === previous.answerId && (!active || t.part === active))
    if (last >= 0) return last
    const pending = turns.findIndex(
      (t) => (!active || t.part === active) && t.answer.status.toLowerCase() === 'pending',
    )
    return pending >= 0
      ? pending
      : Math.max(
          0,
          turns.findIndex((t) => t.part === active),
        )
  })
  const { part, slot, answer, item } = turns[index]
  const writing = slot.inputModality === 'TEXT'
  const [saved, setSaved] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      turns
        .filter((t) => t.answer.status.toLowerCase() !== 'pending')
        .map((t) => [t.answer.answerId, t.answer.transcript ?? '']),
    ),
  )
  const [drafts, setDrafts] = useState<Record<string, string>>(previous.drafts)
  const writingQueue = useRef(new Map<string, Promise<void>>())
  const persisted = useRef({ ...saved })
  const [saving, setSaving] = useState<Record<string, boolean>>({})
  const [saveFailed, setSaveFailed] = useState<Record<string, boolean>>({})
  const [notes, setNotes] = useState<Record<string, string>>(previous.notes)
  const words = useWordDrafts(progressKey, turns.some(t => t.slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && !!t.item))
  const [otherClips, setClips] = useState<Record<string, Blob>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [scale, setScale] = useState(100)
  const promptPane = useRef<HTMLElement>(null)
  const answerPane = useRef<HTMLElement>(null)
  const [confirm, setConfirm] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [submission, setSubmission] = useState<'saving' | 'sending' | null>(null)
  const {
    startRecording,
    stopRecording, getCaptureStats,
    isRecording,
    error: micError,
    inputLevel, inputSpectrum,
  } = useAudioRecorder({ monitorInputLevel: true, preserveFullTurnAudio: true })
  const partSeconds = Math.max(0, seconds - (part.endsAtRemainingSeconds ?? 0))
  const changing = !!active && active !== part
  const [notice, setNotice] = useState('')
  const [deadline, setDeadline] = useState(() => Date.now() + seconds * 1000)
  const [started, setStarted] = useState(seconds)
  const lock = useRef(false)
  const [auto, setAuto] = useState(false)
  const word = slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && item
  const aid = answer.answerId
  // Each shared prompt has one question number and separate uploads per item.
  const groups: number[][] = []
  const questionOf = turns.map((t, i) => {
    if (!i || turns[i - 1].slot !== t.slot ||
        (t.slot.archetypeCode !== 'ORAL_CLOZE_READ_ALOUD' && !hasSharedPrompt(t.slot)))
      groups.push([])
    groups[groups.length - 1].push(i)
    return groups.length - 1
  })
  const currentQuestion = questionOf[index]
  const showItemList = hasSharedPrompt(slot) && !word && slot.items.length > 0
  const writingWarnings = confirm ? turns.flatMap((turn, index) => {
    if (turn.slot.inputModality !== 'TEXT') return []
    const key = turn.answer.answerId
    if (timed && turn.part !== part) return []
    const value = (drafts[key] ?? saved[key] ?? '').trim()
    if (!value.trim()) return key in saved ? ['Câu ' + (questionOf[index] + 1) + ' đã có bài lưu. Hãy nhập lại nội dung trước khi nộp.'] : []
    const { count, target, warning } = writingWordLimit(value, turn.slot.authoringConfigJson)
    return warning ? [`Câu ${questionOf[index] + 1} · Writing · ${count}/${target} từ. ${warning}`] : []
  }) : []
  const text = drafts[aid] ?? saved[aid] ?? ''
  const { clips: wordDrafts, remove: removeWord } = words
  const clips = { ...otherClips, ...words.clips }
  useEffect(() => {
    for (const key of Object.keys(wordDrafts)) if (key in saved) removeWord(key)
  }, [saved, wordDrafts, removeWord])
  const wordTurns = turns.filter(t => word && t.slot.slotId === slot.slotId && t.item)
  const cells = wordTurns.map(t => {
    const key = t.answer.answerId
    return { order: t.item!.orderIndex, saved: key in saved, draft: !!clips[key], failed: !!words.failed[key] }
  })
  function selectWord(order: number) {
    const target = wordTurns.find(t => t.item?.orderIndex === order)
    if (target) move(turns.indexOf(target))
  }
  async function sendWord(blob: Blob) {
    if (aid in saved) return
    await send(turns[index], blob)
    const i = wordTurns.indexOf(turns[index])
    const next = [...wordTurns.slice(i + 1), ...wordTurns.slice(0, i)].find(t => !(t.answer.answerId in saved))
    if (next) navigateTurn(turns.indexOf(next))
  }
  const locked = !words.ready || busy || isRecording || seconds === 0 || changing
  const available = (n: number) => !!turns[n] && (!active || turns[n].part === active)
  useEffect(() => {
    saveProgress(progressKey, { answerId: aid, drafts, notes })
  }, [aid, drafts, notes, progressKey])
  const turnStates = turns.map(({ answer }) => {
    const key = answer.answerId
    if (clips[key] || (drafts[key] !== undefined && drafts[key] !== saved[key])) return 'draft'
    return key in saved ? 'saved' : 'missing'
  })
  const questions = groups.map((members, number) => {
    const first = turns[members[0]]
    const complete = members.every(i => turnStates[i] === 'saved')
    const partial = members.some(i => turnStates[i] !== 'missing')
    const target = members.find(i => turnStates[i] !== 'saved') ?? members[0]
    return { number, members, first, target, complete, partial }
  })
  const visibleQuestions = questions.filter(q => q.first.part === part)
  const adjacent = (delta: number) => questions[currentQuestion + delta]?.target ?? -1
  const image = safeUrl(slot.imageUrl)
  useEffect(() => {
    if (submission) return
    const tick = () => setSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [deadline, submission])

  function jumpTo(target: number) {
    return () => move(target)
  }
  function move(next: number) {
    if (locked || next === index || !available(next)) return
    const writing = drafts[aid]?.trim()
    const ready = writing && writing !== saved[aid] && !writingWordLimit(writing, slot.authoringConfigJson).warning
    if (!word && (clips[aid] || ready)) {
      void run(async () => {
        await send(turns[index], clips[aid])
        navigateTurn(next)
      })
    } else navigateTurn(next)
  }
  function navigateTurn(next: number) {
    if (!available(next)) return
    if (turns[next].slot.slotId !== slot.slotId && promptPane.current)
      promptPane.current.scrollTop = 0
    if (questionOf[next] !== currentQuestion && answerPane.current) answerPane.current.scrollTop = 0
    setIndex(next)
    setStarted(seconds)
    setError('')
    setConfirm(false)
  }
  // Serialize writes per essay, including the final flush before advancing or submitting.
  async function send(turn: (typeof turns)[number], file?: Blob, sectionAutoSave = false) {
    if (turn.slot.inputModality !== 'TEXT') return upload(turn, file, sectionAutoSave)
    const key = turn.answer.answerId
    const value = drafts[key]
    const previousWrite = writingQueue.current.get(key)
    const task = (async () => {
      if (previousWrite) await previousWrite.catch(() => undefined)
      if (value === undefined) return
      if (!value.trim()) {
        if (key in persisted.current) throw new Error('Bài viết đã lưu không thể để trống. Hãy nhập nội dung trước khi nộp.')
        return
      }
      if (persisted.current[key] !== value) {
        await upload(turn, undefined, sectionAutoSave)
        persisted.current[key] = value
      }
      setDrafts(prev => {
        if (prev[key] !== value) return prev
        const next = { ...prev }
        delete next[key]
        return next
      })
    })()
    writingQueue.current.set(key, task)
    setSaving(prev => ({ ...prev, [key]: true }))
    try {
      await task
      setSaveFailed(prev => ({ ...prev, [key]: false }))
    } catch (error) {
      setSaveFailed(prev => ({ ...prev, [key]: true }))
      throw error
    } finally {
      if (writingQueue.current.get(key) === task) {
        writingQueue.current.delete(key)
        setSaving(prev => ({ ...prev, [key]: false }))
      }
    }
  }

  const saveEssay = useEffectEvent(() => {
    if (!lock.current) void send(turns[index]).catch(() => { /* Retain the draft for retry. */ })
  })
  const essayDraft = writing ? drafts[aid] : undefined
  useEffect(() => {
    if (!essayDraft?.trim() || locked || submission) return
    const timer = window.setTimeout(() => {
      saveEssay()
    }, 1000)
    return () => window.clearTimeout(timer)
  }, [aid, essayDraft, locked, submission])

  async function upload(turn: (typeof turns)[number], file?: Blob, sectionAutoSave = false) {
    const key = turn.answer.answerId
    const timeTakenSeconds = Math.max(1, started - seconds)
    const response = await service.submitAnswer(id, {
      answerId: key,
      questionId: turn.slot.questionId,
      questionItemId: turn.answer.questionItemId,
      inputModality: turn.slot.inputModality,
      sectionAutoSave,
      file,
      transcript: file ? undefined : drafts[key]?.trim(),
      timeTakenSeconds,
    }).catch(error => {
      if (turn.slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && turn.item) words.markFailed(key)
      throw error
    })
    saveMockExamAnswer({ ...response, timeTakenSeconds }, id)
    setSaved(prev => ({ ...prev, [key]: turn.slot.inputModality === 'TEXT' ? drafts[key] : response.transcript || '' }))
    setClips((prev) => {
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }
  async function run(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setSubmission(null)
      setError(getMockExamErrorDetail(e, 'Không thể hoàn tất thao tác. Vui lòng thử lại.'))
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  async function stop(finishing = false) {
    const stats = getCaptureStats?.()
    const blob = await stopRecording()
    if (word) {
      const problem = wordRecordingError(blob, stats)
      if (problem) { setError(problem); return }
      words.save(aid, blob)
      if (finishing) await send(turns[index], blob, seconds === 0)
      else await sendWord(blob)
      return
    }
    if (!blob.size) throw new Error('Bản ghi trống. Vui lòng ghi lại.')
    setClips((prev) => ({ ...prev, [aid]: blob }))
    await send(turns[index], blob)
  }
  const partNumber = sections.indexOf(part) + 1
  const beforeLast = timed && partNumber < sections.length
  const inPart = turns.filter(t => t.part === part)
  const missingWords = (timed ? inPart : turns).filter(t =>
    t.slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && t.item &&
    !(t.answer.answerId in saved) && !clips[t.answer.answerId]).length


  async function finish(leave = false) {
    if (!leave && (!beforeLast || !seconds)) setSubmission('saving')
    if (isRecording) await stop(true)
    for (const turn of turns) {
      if (timed && turn.part !== part) continue
      const key = turn.answer.answerId
      if ((isRecording && key === aid) || (leave && words.clips[key])) continue
      if (turn.slot.inputModality === 'TEXT' || clips[key]) await send(turn, clips[key], timed && seconds === 0)
    }
    if (leave) {
      navigate('/mock-exam', { replace: true })
      return
    }
    if (beforeLast && seconds > 0) {
      const remaining = await advancePart('mock', id, partNumber)
      setDeadline(() => Date.now() + remaining * 1000)
      setSeconds(remaining)
      const next = sections.find(p => remaining > (p.endsAtRemainingSeconds ?? 0))
      setIndex(turns.findIndex(t => t.part === next))
      setStarted(remaining)
      toast.info('Đã chuyển sang phần tiếp theo.')
      return
    }
    await submit()
  }
  async function submit() {
    setSubmission('sending')
    await service.submitSession(id)
    saveProgress(progressKey, null)
    clearMockExamSession(id)
    for (const p of sections)
      for (const s of p.slots) sessionStorage.removeItem('mock-plays:' + id + ':' + s.slotId)
    toast.success('Đã nộp bài thi thử. Bạn có thể xem kết quả trong lịch sử.')
    navigate('/mock-exam', { replace: true })
  }
  async function closePart() {
    if (!seconds) setSubmission('saving')
    setLeaving(false)
    setConfirm(false)
    const uploads = turns
      .filter((t) => t.part === part)
      .map(async (turn) => {
        const key = turn.answer.answerId
        const stats = getCaptureStats?.()
        const clip = isRecording && key === aid ? await stopRecording() : clips[key]
        if (clip || turn.slot.inputModality === 'TEXT') {
          if (clip && isRecording && key === aid && word) {
            const problem = wordRecordingError(clip, stats)
            if (problem) throw new Error(problem)
            words.save(key, clip)
          } else if (clip && !words.clips[key]) setClips(prev => ({ ...prev, [key]: clip }))
          await retryUpload(() => send(turn, clip, true))
        }
      })
    const results = await Promise.allSettled(uploads)
    const writingFailed = results.some((r, i) => r.status === 'rejected' && inPart[i].slot.inputModality === 'TEXT')
    if (writingFailed && !seconds) {
      setSubmission(null)
      setNotice('Chưa lưu được bài viết mới nhất. Hãy thử nộp lại.')
      return
    }
    const failed = results.some((r) => r.status === 'rejected')
    const message =
      'Phần ' + part.orderIndex + ' đã hết giờ.' + (failed ? ' Có câu trả lời chưa lưu được.' : '')
    if (failed) setNotice(message)
    else if (seconds) toast.info(message + ' Đã chuyển sang phần tiếp theo.')
    if (!seconds) {
      await submit()
      return
    }
    const next = turns.findIndex((t) => t.part === active)
    if (promptPane.current) promptPane.current.scrollTop = 0
    if (answerPane.current) answerPane.current.scrollTop = 0
    setIndex(next)
    setStarted(seconds)
  }
  useEffect(() => {
    if (busy || submission || lock.current || auto) return
    if (seconds && !changing) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || lock.current) return
      if (!seconds) setAuto(true)
      void run(timed ? closePart : () => finish())
    })
    return () => {
      cancelled = true
    }
  })
  if (submission) return <ExamSubmissionProgress sending={submission === 'sending'} />

  const review = beforeLast ? visibleQuestions : questions
  const hasDraft = (q: (typeof questions)[number]) => available(q.target) && q.members.every(i =>
    turnStates[i] === 'saved' || clips[turns[i].answer.answerId] || drafts[turns[i].answer.answerId]?.trim())

  const readerStyle = { fontSize: scale + '%' }
  return (
    <main className="flex min-h-dvh flex-col bg-white text-[#0f2854] md:h-dvh md:overflow-hidden">
      <header className={mockRoomStyles.header}>
        <ExamTitle id="english-session-title" title={[session.courseCode, session.courseName].filter(Boolean).join(' · ')}>
          Thi thử / Phần {part.orderIndex} / Câu {currentQuestion + 1} trên {questions.length}
        </ExamTitle>
        <div className="flex items-center gap-2 rounded-xl bg-[#102f62]/45 px-3 py-1.5">
          <Clock3 size={20} />
          <span className="hidden text-xs lg:inline">Còn lại</span>
          <strong
            aria-label="Thời gian còn lại"
            className={'text-2xl font-bold tabular-nums ' + (seconds < 60 ? 'text-amber-200' : '')}
          >
            {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
          </strong>
        </div>
        <ExamReaderControls scale={scale} onChange={setScale} />
        <button
          className={mockRoomStyles.leave}
          title="Rời phòng thi"
          disabled={locked}
          onClick={() => setLeaving(true)}
        >
          <LogOut size={16} />
          Rời phòng
        </button>
      </header>
      <nav
        aria-label="Các phần thi"
        className="flex shrink-0 flex-wrap items-end gap-1 bg-[#e7effa] px-3 pt-2 md:px-6"
      >
        {sections.map((p) => {
          const inPart = questions.filter(q => q.first.part === p)
          const completed = inPart.filter(q => q.complete).length
          const target = inPart.find(q => !q.complete) ?? inPart[0]
          return (
            <button
              key={p.sectionId}
              aria-label={p.title + ' · ' + completed + '/' + inPart.length}
              disabled={locked || (!!active && p !== active)}
              title={
                active && p !== active
                  ? p.orderIndex < active.orderIndex
                    ? 'Đã hết giờ'
                    : 'Chưa đến giờ'
                  : p.title
              }
              aria-pressed={p === part}
              onClick={() => move(target.target)}
              className={
                'flex flex-1 items-center justify-center gap-1 rounded-t-xl px-1 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-65 lg:flex-none lg:gap-2 lg:px-4 ' +
                (p === part
                  ? 'bg-white text-[#184682] shadow-sm'
                  : 'text-[#425f85] hover:bg-white/60')
              }
            >
              <span className="hidden sm:inline">{p.title}</span>
              <span className="sm:hidden">Phần {p.orderIndex}</span>
              <span
                className={
                  'rounded-full px-2 py-0.5 text-xs ' +
                  (completed === inPart.length
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-blue-100 text-[#184682]')
                }
              >
                {completed}/{inPart.length}
              </span>
            </button>
          )
        })}
        {timed && (
          <div
            role="timer"
            aria-label="Thời gian còn lại của phần"
            className={
              'order-first mb-1 ml-auto flex w-full items-center justify-center gap-2 rounded-xl border px-3 py-1 text-sm font-semibold lg:order-last lg:w-auto ' +
              (partSeconds <= 30
                ? 'border-rose-300 bg-rose-50 text-rose-800'
                : partSeconds <= 60
                  ? 'border-orange-300 bg-orange-50 text-orange-800'
                  : 'border-blue-200 bg-white text-[#184682]')
            }
          >
            <Clock3 size={16} />
            Phần {part.orderIndex}
            <strong className="font-mono text-lg tabular-nums">
              {String(Math.floor(partSeconds / 60)).padStart(2, '0')}:
              {String(partSeconds % 60).padStart(2, '0')}
            </strong>
          </div>
        )}
      </nav>
      {notice && (
        <div
          role="status"
          className="flex items-center justify-between bg-sky-50 px-6 py-1 text-sm"
        >
          {notice}
          <button type="button" onClick={() => setNotice('')}>
            Đóng
          </button>
        </div>
      )}
      <ExamQuestionNav count={visibleQuestions.filter(q => q.complete).length} total={visibleQuestions.length} current={currentQuestion}>
        {visibleQuestions.map(({ first, number, target, complete, partial }) => (
          <button
            key={first.answer.answerId}
            disabled={locked || !available(target)}
            aria-current={currentQuestion === number ? 'step' : undefined}
            title={first.slot.questionTypeName + ' · ' + (complete ? 'Đã lưu' : partial ? 'Chưa hoàn tất' : 'Chưa lưu')}
            onClick={() => move(target)}
            className={questionButtonClass(number === currentQuestion, complete, !complete && partial)}
          >
            {number + 1}
          </button>
        ))}
      </ExamQuestionNav>
      <div className="grid min-h-0 flex-1 md:grid-cols-[1.04fr_1fr] md:grid-rows-[minmax(0,1fr)]">
        <section
          ref={promptPane}
          aria-label="Đề bài"
          className="min-w-0 space-y-3 border-[#cfdeef] p-3 break-words md:overflow-y-auto md:border-r md:p-5"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[#184682]">
            <span className="rounded-full bg-[#eaf4fc] px-3 py-1">{slot.questionTypeName}</span>
            <span>{slot.maxPoints} điểm</span>
            <span className="ml-auto text-xs text-slate-600">
              {timed ? 'Phần' : 'Gợi ý phần'} {part.orderIndex} · {part.durationMinutes} phút
            </span>
          </div>
          <div style={readerStyle} className="space-y-4">
            <h2 className="text-[1.45em] leading-snug font-bold">{slot.title}</h2>
            {(word || !isRecording || slot.keepStimulusVisible) && (
              <>
                <p lang="en" className="text-[1.1em] leading-[1.85] whitespace-pre-wrap">
                  {word ? <ClozePassage text={slot.content} current={word.orderIndex} cells={cells} onSelect={selectWord} locked={locked} /> : slot.content.split(/(\b[A-Za-z]?_{2,})/g).map((s, i) =>
                    i % 2 ? (
                      <mark
                        key={i}
                        className="rounded-md border border-blue-200 bg-[#eaf4fc] px-1 text-blue-900"
                      >
                        {s}
                      </mark>
                    ) : (
                      s
                    ),
                  )}
                </p>
                {image && (
                  <img
                    src={image}
                    alt={slot.imageDescription || 'Hình minh họa'}
                    className="max-h-72 max-w-full"
                  />
                )}
              </>
            )}
          </div>
          {hasListeningTrack(slot) && (
            <Listening key={slot.slotId} sessionId={id} slot={slot} disabled={locked} />
          )}
          {slot.allowNotepad && (
            <textarea
              className="w-full rounded-xl border border-blue-200 p-3"
              aria-label="Ghi chú"
              placeholder="Ghi chú riêng trong phiên"
              value={notes[slot.slotId] ?? ''}
              onChange={(e) => setNotes({ ...notes, [slot.slotId]: e.target.value })}
            />
          )}
        </section>
        <section
          ref={answerPane}
          aria-label="Phần trả lời"
          className="flex min-w-0 flex-col gap-2 bg-[#f3f8fe] p-3 md:overflow-y-auto md:px-5 md:pt-5 md:pb-2"
        >
          <div className="mb-1 flex min-h-7 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <h2 className="flex items-center gap-1.5 text-base leading-6 font-bold">
            {writing ? <PenLine size={18} /> : <Mic size={18} />}{' '}
            {writing ? 'Bài viết của bạn' : showItemList && item ? 'Phần trả lời · Ý ' + item.orderIndex : 'Phần trả lời'}
            </h2>
            {!word && aid in saved && !drafts[aid] && !clips[aid] && !isRecording && (
              <span className="inline-flex items-center gap-1 text-sm font-medium text-emerald-700">
                <Check className="size-4" />
                Đã lưu câu trả lời
              </span>
            )}
          </div>
          {showItemList && (
            <AnswerItems locked={locked} scale={scale} items={slot.items.map(sub => {
              const target = groups[currentQuestion].find(i => turns[i].item?.id === sub.id)
              return {
                id: sub.id, order: sub.orderIndex, prompt: sub.promptText, selected: sub.id === item?.id,
                saved: target !== undefined && turnStates[target] === 'saved',
                draft: target !== undefined && turnStates[target] === 'draft',
                select: target === undefined ? undefined : () => move(target),
              }
            })} />
          )}
          {!word && !showItemList && (item || slot.items.length > 0) && <div className="space-y-2" style={readerStyle}>
            {item ? (
              <p
                lang="en"
                className="rounded-xl border border-[#c1d7eb] bg-white px-4 py-3 text-[1.125em] leading-snug font-semibold break-words shadow-sm"
              >
                {'Ý ' + item.orderIndex + ' · ' + item.promptText}
              </p>
            ) : (
              slot.items.length > 0 && (
                <ol className="grid gap-2 sm:grid-cols-2 md:grid-cols-1 xl:grid-cols-2">
                  {slot.items.map((it) => (
                    <li
                      key={it.id}
                      className="flex items-center gap-3 rounded-xl border border-blue-100 bg-white p-3"
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-blue-50 text-sm font-bold text-blue-900">
                        {it.orderIndex}
                      </span>
                      <span className="min-w-0 text-[1.0625em] leading-snug break-words">{it.promptText}</span>
                    </li>
                  ))}
                </ol>
              )
            )}
          </div>}
          {word ? <WordAnswer current={word.orderIndex} cells={cells} onSelect={selectWord}
            locked={busy || changing || !seconds || !words.ready} recording={isRecording}
            level={inputLevel} spectrum={inputSpectrum} clip={clips[aid]} warning={words.warning}
            toggle={() => void run(async () => { if (isRecording) await stop(); else await startRecording() })}
            retry={() => void run(() => sendWord(clips[aid]))} /> : writing ? (
            <div className="flex flex-auto flex-col gap-2">
              <textarea
                style={readerStyle}
                className="min-h-32 w-full flex-auto rounded-xl border border-[#c1d7eb] bg-white px-3 py-2 leading-relaxed focus:ring-2 focus:ring-[#4988C4]/30"
                disabled={locked}
                aria-label="Bài luận"
                placeholder="Write your essay here…"
                value={text}
                onChange={(e) => {
                  const value = e.target.value
                  setDrafts(prev => ({ ...prev, [aid]: value }))
                  setSaveFailed(prev => ({ ...prev, [aid]: false }))
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <WritingWordCounter text={text} config={slot.authoringConfigJson} />
                <span role="status" className={saveFailed[aid] ? 'text-sm text-amber-800' : 'text-sm text-slate-600'}>
                  {saving[aid] ? 'Đang lưu…' : saveFailed[aid] ? 'Chưa lưu được, vui lòng thử lại.' :
                    essayDraft !== undefined && !essayDraft.trim() && aid in saved ? 'Bài đã lưu không thể để trống.' :
                    essayDraft?.trim() ? 'Đang chờ lưu…' : aid in saved ? 'Đã lưu tự động' : 'Tự động lưu khi nhập'}
                </span>
                <button
                  className={ds.outlineButton}
                  disabled={locked || saving[aid] || !drafts[aid]?.trim()}
                  onClick={() => void run(() => send(turns[index]))}
                >
                  Lưu bài luận
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-auto flex-col items-center justify-center gap-1">
              <RecordingMicButton
                recording={isRecording}
                processing={false}
                level={inputLevel}
                spectrum={inputSpectrum}
                elapsedLabel="Dừng và gửi"
                startLabel={aid in saved ? 'Ghi lại' : undefined}
                disabled={busy || !seconds || changing}
                onClick={() => void run(async () => {
                  if (isRecording) await stop()
                  else await startRecording()
                })}
              />
              {clips[aid] && !isRecording && (
                <button type="button" disabled={locked}
                  onClick={() => void run(() => send(turns[index], clips[aid]))}
                  className="rounded-lg border border-blue-200 bg-white px-3 py-1.5 text-sm font-semibold text-[#1C4D8D] hover:bg-blue-50 disabled:opacity-60">
                  Gửi lại bản ghi
                </button>
              )}
            </div>
          )}
          {(error || micError) && (
            <p role="alert" className="text-rose-700">
              {error || micError}
            </p>
          )}
        </section>
      </div>
      <footer className={mockRoomStyles.footer}>
        <button
          className={ds.outlineButton}
          disabled={locked || !available(adjacent(-1))}
          onClick={() => move(adjacent(-1))}
        >
          <ChevronLeft size={16} />
          Câu trước
        </button>
        <button
          className={ds.outlineButton}
          disabled={locked || !available(adjacent(1))}
          onClick={() => move(adjacent(1))}
        >
          Câu tiếp
          <ChevronRight size={16} />
        </button>
        {busy && <p role="status">Đang xử lý…</p>}
        <button
          className={ds.primaryButton + ' ml-auto'}
          disabled={locked && (seconds > 0 || busy || !auto)}
          onClick={() => setConfirm(true)}
        >
          <Send size={16} />
          {!seconds && !busy ? 'Thử nộp lại' : beforeLast ? 'Chuyển phần' : 'Nộp bài'}
        </button>
      </footer>
      {(confirm || (leaving && !changing && seconds > 0)) && (
        <ExamActionDialog
          mode={leaving ? 'leave' : beforeLast ? 'advance' : 'submit'}
          title={leaving ? 'Rời phòng thi?' : beforeLast ? 'Chuyển sang phần tiếp theo?' : 'Nộp bài thi thử?'}
          confirmLabel={leaving ? 'Rời phòng' : beforeLast ? 'Xác nhận chuyển phần' : 'Xác nhận nộp bài'}
          cancelLabel={leaving ? 'Tiếp tục thi' : 'Làm tiếp'}
          scope={beforeLast ? 'Phần ' + part.orderIndex : 'Toàn bài'}
          busy={busy}
          items={review.map(q => ({
            number: q.number + 1, section: q.first.part.title,
            state: q.complete ? 'saved' : hasDraft(q) ? 'draft' : 'missing',
            jump: !locked && available(q.target) ? jumpTo(q.target) : undefined,
          }))}
          warnings={[
            ...writingWarnings,
            ...(missingWords ? ['Còn ' + missingWords + ' ô chưa ghi âm.'] : []),
            ...(!leaving && Object.keys(words.clips).length ? ['Các ô đã ghi âm sẽ được gửi và khóa khi tiếp tục.'] : []),
          ]}
          onCancel={() => { setLeaving(false); setConfirm(false) }}
          onConfirm={() => {
            setConfirm(false)
            setLeaving(false)
            void run(() => finish(leaving))
          }}
        />
      )}
    </main>
  )
}
