import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Bot, Pause, Play, SkipBack, SkipForward, UserRound } from 'lucide-react'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import type { WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { formatTimelineTime } from '@/lib/evidenceTimeline'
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
    player.audio.onended = player.audio.onerror = player.audio.ontimeupdate = player.audio.onloadedmetadata = null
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
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [speed, setSpeed] = useState(1)
  const rate = useRef(1)
  const player = useRef<Player | null>(null)
  const cache = useRef(new Map<string, Promise<Blob>>())
  const controller = useRef<AbortController | null>(null)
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
    setDuration(0)
    setPosition(0)
  }

  async function play(clip: Clip, list: Clip[], offset = 0) {
    reset()
    const session: Player = { clip, queue: list }
    player.current = session
    const next = list[list.indexOf(clip) + 1]
    setCurrent(clip.id)
    setPhase('loading')
    elements.current.get(clip.id)?.scrollIntoView?.({ block: 'nearest' })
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
        if (Number.isFinite(audio.duration)) setDuration(audio.duration)
        if (offset > 0) audio.currentTime = offset
      }
      audio.ontimeupdate = () => setPosition(audio.currentTime)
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
    void play(clips[0], [clips[0]], request.timeSec)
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
      <div className="sticky top-0 z-10 space-y-2 rounded-xl border border-[#ADCDEE] bg-[#F3F9FF] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="mr-auto font-bold text-[#0F2854]">Hội thoại nhập vai</h3>
          <select className={button} aria-label="Người nói" value={mode} onChange={event => {
            reset()
            const choice = event.target.value === 'both' ? 'both' : 'student'
            setMode(choice)
            try { sessionStorage.setItem(preferenceKey, choice) } catch { /* Optional preference. */ }
          }}>
            <option value="student">Chỉ sinh viên</option>
            <option value="both">Cả hai phía</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} aria-label="Lượt trước" disabled={index <= 0}
            onClick={() => void play(queue[index - 1], queue)}><SkipBack size={16} /></button>
          <button type="button" className={button} onClick={toggle}>
            {phase === 'playing' ? <Pause size={16} /> : <Play size={16} />}
            {phase === 'loading' ? 'Dừng' : phase === 'playing' ? 'Tạm dừng' : phase === 'paused' ? 'Tiếp tục' : 'Nghe liên tục'}
          </button>
          <button type="button" className={button} aria-label="Lượt sau" disabled={index < 0 || index >= queue.length - 1}
            onClick={() => void play(queue[index + 1], queue)}><SkipForward size={16} /></button>
          <select className={button} aria-label="Tốc độ phát" value={speed} onChange={event => {
            rate.current = Number(event.target.value)
            setSpeed(rate.current)
            if (player.current?.audio) player.current.audio.playbackRate = rate.current
          }}>
            {[0.75, 1, 1.25, 1.5].map(value => <option key={value} value={value}>{value}×</option>)}
          </select>
          <span role="status" className="text-xs font-semibold text-[#365579]">{phase === 'loading' ? 'Đang tải…' :
            formatTimelineTime(position) + ' / ' + formatTimelineTime(duration)}</span>
          <input type="range" className="min-w-24 flex-1" aria-label="Tua bản ghi" min={0} max={duration}
            step={0.1} value={Math.min(position, duration)} disabled={!duration} onChange={event => {
              if (player.current?.audio) player.current.audio.currentTime = Number(event.target.value)
              setPosition(Number(event.target.value))
            }} />
        </div>
      </div>
      {clips.map(clip => {
        const { id, row, ai, text, turn } = clip
        const label = ai ? aiLabel : studentLabel
        const active = current === id
        const pronunciation = row.pronunciationAssessment || (row.pronunciationAssessmentStatus && row.pronunciationAssessmentStatus !== 'NOT_ENABLED')
        return <article key={id} ref={el => { if (el) elements.current.set(id, el); else elements.current.delete(id) }}
          aria-current={active || undefined}
          className={cn('w-[92%] scroll-mt-36 space-y-2 rounded-xl border p-3 text-sm text-[#142B48]',
            ai ? 'mr-auto border-[#A6DCCD] bg-[#EFFBF6]' : 'ml-auto border-[#ADCDEE] bg-[#EFF7FF]',
            active && 'ring-2 ring-[#1C4D8D]')}>
          <div className="flex flex-wrap items-center justify-between gap-1.5">
            <strong className={cn('flex items-center gap-1.5', ai ? 'text-[#117560]' : 'text-[#1C4D8D]')}>
              {ai ? <Bot size={16} /> : <UserRound size={16} />}{label} · Lượt {turn}
            </strong>
            <button type="button" className={button} aria-label={(active ? 'Dừng ' : 'Nghe riêng ') + label + ' lượt ' + turn}
              onClick={() => active ? reset() : void play(clip, [clip])}>
              {active ? 'Dừng' : 'Nghe riêng'}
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
          {!ai && turn > 1 && row.cotTrace && <details><summary className="cursor-pointer font-semibold">Nhận xét của AI cho lượt này</summary>
            <p className="whitespace-pre-wrap">{row.cotTrace}</p>
          </details>}
        </article>
      })}
    </section>
  )
}
