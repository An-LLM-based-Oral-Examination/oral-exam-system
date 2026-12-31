import { useRef, useState } from 'react'
import { Pause, Play, RefreshCw } from 'lucide-react'
import { formatTimelineTime } from '@/lib/evidenceTimeline'

export function ListeningPrompt({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [duration, setDuration] = useState(0)
  const [time, setTime] = useState(0)

  function toggle() {
    const audio = ref.current
    if (!audio) return
    if (!audio.paused) return audio.pause()
    if (failed) {
      setFailed(false)
      audio.load()
    }
    void audio.play().catch(error => {
      if (error.name !== 'AbortError') setFailed(true)
    })
  }

  const action = failed ? 'Thử lại' : playing ? 'Tạm dừng' : 'Nghe đề bài'
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] p-2 text-sm text-[#174785]">
      <audio ref={ref} src={src} preload="metadata" aria-label="Audio đề bài"
        onDurationChange={e => setDuration(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)}
        onTimeUpdate={e => setTime(e.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { setPlaying(false); setFailed(true) }} />
      <button type="button" onClick={toggle} aria-label={action} title={action}
        className="inline-flex size-9 shrink-0 items-center justify-center gap-2 rounded-lg border border-[#ADCDEE] bg-white px-2 font-semibold hover:bg-[#EFF7FF]">
        {failed ? <RefreshCw size={16} /> : playing ? <Pause size={16} /> : <Play size={16} fill="currentColor" />}
      </button>
      {failed ? <span role="alert">Không thể phát đề bài.</span> : <>
        <input type="range" aria-label="Tua audio đề bài" min={0} max={duration} step={0.1}
          disabled={!duration} value={Math.min(time, duration)} className="min-w-20 flex-1 accent-[#1C4D8D]"
          onChange={event => {
            const next = event.currentTarget.valueAsNumber
            if (ref.current) ref.current.currentTime = next
            setTime(next)
          }} />
        <span className="text-xs font-semibold tabular-nums">{formatTimelineTime(time)} / {duration ? formatTimelineTime(duration) : '–:–'}</span>
      </>}
    </div>
  )
}
