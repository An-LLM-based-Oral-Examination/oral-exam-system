import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Bot, Pause, Play, SkipBack, SkipForward, Square, UserRound, Volume2 } from 'lucide-react'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import type { WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { cn } from '@/lib/utils'
import { officialExamService } from '@/services/officialExam.service'
import type { AuditFollowUpEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'

type Answer = AuditMainSubmissionItem | AuditFollowUpEvidenceItem
type Clip = { id: string; row: Answer; ai: boolean; text: string; turn: number }
type Mode = 'both' | 'student'
type Player = { clip: Clip; queue: Clip[]; audio?: HTMLAudioElement; url?: string; timer?: number }
const preferenceKey = 'oes:review:roleplay:speakers'
const button = 'inline-flex items-center justify-center gap-1 rounded-lg border border-[#AFC9E2] bg-white px-2 py-1.5 text-sm font-semibold text-[#174785] hover:bg-blue-50 disabled:opacity-50'

function initialMode(rows: Answer[]): Mode {
  try {
    const preference = sessionStorage.getItem(preferenceKey)
    if (preference === 'both' || preference === 'student') return preference
  } catch { /* Storage may be disabled. */ }
  return rows.some(row => row.roleplayHasOriginalAudio) ? 'both' : 'student'
}

function stop(player: Player | null) {
  if (!player) return
  window.clearTimeout(player.timer)
  if (player.audio) {
    player.audio.onended = player.audio.onerror = player.audio.onloadedmetadata = null
    player.audio.pause()
    player.audio.removeAttribute('src')
  }
  if (player.url) URL.revokeObjectURL(player.url)
}


interface RoleplayReviewProps {
  ticketId: string
  first: AuditMainSubmissionItem
  turns: AuditFollowUpEvidenceItem[]
  studentLabel: string
  aiLabel: string
  maximum: number | null
  seek: WaveformSeekRequest | null
  onSeekHandled: (nonce: number) => void
}

export function RoleplayReview({
  ticketId, first, turns, studentLabel, aiLabel, maximum, seek, onSeekHandled,
}: RoleplayReviewProps) {
  // Each submitted answer owns the AI reply that followed it, including an unanswered last reply.
  const rows = [first, ...turns]
  const clips = rows.flatMap((row, index): Clip[] => {
    const turn = index + 1
    const items = [{ id: row.submissionId, row, ai: false, text: row.transcriptWhisper?.trim() || 'Chưa có bản chép lời.', turn }]
    if (row.roleplayReplyText?.trim()) items.push({
      id: 'ai:' + row.submissionId, row, ai: true, text: row.roleplayReplyText.trim(), turn,
    })
    return items
  })
  const [mode, setMode] = useState(() => initialMode(rows))
  const queue = clips.filter(clip => !clip.ai || mode === 'both')
  const [current, setCurrent] = useState('')
  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing' | 'paused'>('idle')
  const [failed, setFailed] = useState<Set<string>>(new Set())
  const [speed, setSpeed] = useState(1)
  const rate = useRef(1)
  const player = useRef<Player | null>(null)
  const cache = useRef(new Map<string, Promise<Blob>>())
  const controller = useRef<AbortController | null>(null)
  const controls = useRef<HTMLDivElement>(null)
  const elements = useRef(new Map<string, HTMLElement>())
  const index = queue.findIndex(clip => clip.id === current)

  useEffect(() => {
    const requests = new AbortController()
    controller.current = requests
    const blobs = cache.current
    return () => {
      stop(player.current)
      player.current = null
      requests.abort()
      blobs.clear()
    }
  }, [])

  function load(clip: Clip) {
    const blobs = cache.current
    const hit = blobs.get(clip.id)
    if (hit) return hit
    const signal = controller.current!.signal
    const request = clip.ai
      ? officialExamService.getRoleplayReviewAudio(ticketId, clip.row.submissionId, signal)
      : officialExamService.getAudioStreamBlob(ticketId, clip.row.submissionId, signal)
    blobs.set(clip.id, request)
    // Keep at most the current and upcoming files in the browser.
    if (blobs.size > 2) blobs.delete(blobs.keys().next().value!)
    void request.catch(() => { if (blobs.get(clip.id) === request) blobs.delete(clip.id) })
    return request
  }

  function reset() {
    stop(player.current)
    player.current = null
    setPhase('idle')
    setCurrent('')
  }

  async function play(clip: Clip, list: Clip[], offset = 0) {
    reset()
    const session: Player = { clip, queue: list }
    player.current = session
    const next = list[list.indexOf(clip) + 1]
    setCurrent(clip.id)
    setPhase('loading')
    const card = elements.current.get(clip.id)
    if (card && controls.current) {
      card.style.scrollMarginTop = 'calc(var(--review-navigation-height, 0px) + ' + (controls.current.offsetHeight + 16) + 'px)'
      card.scrollIntoView?.({
        block: 'start',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      })
    }
    function advance(error: boolean) {
      if (player.current !== session || session.timer !== undefined) return
      if (error) setFailed(previous => new Set(previous).add(clip.id))
      if (!next) return reset()
      setPhase('loading')
      session.timer = window.setTimeout(() => { void play(next, list) }, 500)
    }
    try {
      const blob = await load(clip)
      if (player.current !== session) return
      session.url = URL.createObjectURL(blob)
      const audio = new Audio(session.url)
      session.audio = audio
      audio.playbackRate = rate.current
      audio.onloadedmetadata = () => {
        if (offset > 0) audio.currentTime = offset
      }
      audio.onended = () => advance(false)
      audio.onerror = () => advance(true)
      await audio.play()
      if (player.current !== session || session.timer !== undefined) return
      setFailed(previous => {
        const updated = new Set(previous)
        updated.delete(clip.id)
        return updated
      })
      setPhase('playing')
      if (next) void load(next).catch(() => undefined)
    } catch { advance(true) }
  }

  const playMarker = useEffectEvent((request: WaveformSeekRequest) => {
    const target = clips.find(clip => !clip.ai)
    if (target) void play(target, [target], request.timeSec)
    onSeekHandled(request.nonce)
  })
  useEffect(() => { if (seek) playMarker(seek) }, [seek])

  function toggle() {
    const session = player.current
    if (!session) return void play(queue[0], queue)
    if (!session.audio || phase === 'loading') return reset()
    if (phase === 'playing') {
      session.audio.pause()
      setPhase('paused')
    } else {
      void session.audio.play().then(() => {
        if (player.current === session) setPhase('playing')
      }).catch(() => { if (player.current === session) reset() })
    }
  }

  return (
    <section aria-label="Hội thoại nhập vai" className="min-w-0 space-y-3">
      <div ref={controls} className="@container sticky top-[var(--review-navigation-height,0px)] z-10 space-y-2 rounded-xl border border-[#ADCDEE] bg-[#F3F9FF] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto font-bold text-[#0F2854]">Hội thoại nhập vai</h3>
          <FilterDropMenu label="Người nói" value={mode} className="w-40 max-w-full"
            options={[{ value: 'both', label: 'Cả hai phía' }, { value: 'student', label: 'Chỉ sinh viên' }]}
            onChange={value => {
              if (value === mode) return
              reset()
              const choice = value === 'both' ? 'both' : 'student'
              setMode(choice)
              try { sessionStorage.setItem(preferenceKey, choice) } catch { /* Optional preference. */ }
            }} />
        </div>
        <div className="grid max-w-[344px] grid-cols-[2.5rem_minmax(7.75rem,1fr)_2.5rem] @min-[316px]:grid-cols-[2.5rem_minmax(0,1fr)_2.5rem_6rem] items-center gap-2">
          <button type="button" className={cn(button, 'size-10 shrink-0 justify-center p-0')} aria-label="Lượt trước" disabled={index <= 0}
            onClick={() => void play(queue[index - 1], queue)}><SkipBack size={16} /></button>
          <button type="button" className={cn(button, 'h-10 min-w-0 justify-center whitespace-nowrap px-1 [&>svg]:shrink-0')} onClick={toggle}>
            {phase === 'playing' ? <Pause size={16} /> : <Play size={16} />}
            {phase === 'loading' ? 'Dừng' : phase === 'playing' ? 'Tạm dừng' : phase === 'paused' ? 'Tiếp tục' : 'Nghe liên tục'}
          </button>
          <button type="button" className={cn(button, 'size-10 shrink-0 justify-center p-0')} aria-label="Lượt sau" disabled={index < 0 || index >= queue.length - 1}
            onClick={() => void play(queue[index + 1], queue)}><SkipForward size={16} /></button>
          <FilterDropMenu label="Tốc độ phát" value={String(speed)} className="col-span-full w-24 @min-[316px]:col-span-1" menuMinWidth={112}
            options={['0.75', '1', '1.25', '1.5'].map(value => ({ value, label: value + '×' }))}
            onChange={value => {
              rate.current = Number(value)
              setSpeed(rate.current)
              if (player.current?.audio) player.current.audio.playbackRate = rate.current
            }} />
          <span role="status" className="sr-only">{phase === 'loading' ? 'Đang tải…' : ''}</span>
        </div>
      </div>
      {clips.map(clip => {
        const { id, row, ai, text, turn } = clip
        const label = ai ? aiLabel : studentLabel
        const active = current === id
        const pronunciation = row.pronunciationAssessment || (row.pronunciationAssessmentStatus && row.pronunciationAssessmentStatus !== 'NOT_ENABLED')
        return <article key={id} ref={el => { if (el) elements.current.set(id, el); else elements.current.delete(id) }}
          aria-current={active || undefined}
          className={cn('w-[92%] motion-safe:transition-shadow motion-safe:duration-200 space-y-2 rounded-xl border p-3 text-sm text-[#142B48]',
            ai ? 'mr-auto border-[#A6DCCD] bg-[#EFFBF6]' : 'ml-auto border-[#ADCDEE] bg-[#EFF7FF]',
            active && 'ring-2 ring-[#1C4D8D]')}>
          <div className="flex items-center justify-between gap-1.5">
            <strong className={cn('flex min-w-0 items-center gap-1.5 wrap-anywhere [&>svg]:shrink-0', ai ? 'text-[#117560]' : 'text-[#1C4D8D]')}>
              {ai ? <Bot size={16} /> : <UserRound size={16} />}{label} · Lượt {turn}
            </strong>
            <button type="button" className={cn(button, 'size-9 shrink-0 justify-center p-0')} title={active ? 'Dừng' : 'Nghe riêng'} aria-label={(active ? 'Dừng ' : 'Nghe riêng ') + label + ' lượt ' + turn}
              onClick={() => active ? reset() : void play(clip, [clip])}>
              {active ? <Square size={15} fill="currentColor" /> : <Volume2 size={18} />}
            </button>
          </div>
          <p className="text-[15px] leading-relaxed whitespace-pre-wrap wrap-anywhere">{text}</p>
          {ai && !row.roleplayHasOriginalAudio && <p className="text-xs text-[#365579]">Giọng đọc hỗ trợ hậu kiểm</p>}
          {failed.has(id) && <p role="alert" className="font-semibold text-amber-800">
            {ai ? 'Không phát được giọng AI. Có thể xem lời thoại ở trên.' : 'Không phát được bản ghi sinh viên. Hãy thử nghe riêng.'}
          </p>}
          {!ai && row.followUpGenerationStatus === 'SKIPPED_SYSTEM_ERROR' &&
            <p className="font-semibold text-amber-800">AI gặp sự cố khi phản hồi. Cần kiểm tra lượt này.</p>}
          {!ai && pronunciation && <details><summary className="cursor-pointer font-semibold">Phân tích phát âm</summary>
            <PronunciationAssessmentPanel compact assessment={row.pronunciationAssessment} status={row.pronunciationAssessmentStatus}
              maxWordPoints={maximum} onSeekToMs={ms => void play(clip, [clip], ms / 1000)} />
          </details>}

        </article>
      })}
    </section>
  )
}
