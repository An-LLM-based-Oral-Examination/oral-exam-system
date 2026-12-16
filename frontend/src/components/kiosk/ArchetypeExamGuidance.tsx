import { useEffect, useState } from 'react'
import {
  BookOpenText,
  CheckCircle2,
  EyeOff,
  MessagesSquare,
  Timer,
} from 'lucide-react'
import {
  parseRoleplayCueCard,
  renderClozeFormattedContent,
} from '@/lib/archetypeExamFormatting'
import { normalizeQuestionArchetype } from '@/lib/mf04V4Archetypes'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { cn } from '@/lib/utils'
import type { QuestionArchetype } from '@/types/mf04V3.types'

function getMonotonicMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

export function ArchetypeBadge({ archetype }: { archetype?: QuestionArchetype | null }) {
  const normalized = normalizeQuestionArchetype(archetype)
  if (normalized === 'ORAL_CLOZE_READ_ALOUD') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#efd092] bg-[#fff8eb] px-2.5 py-0.5 text-[11px] font-bold text-[#855209]">
        <BookOpenText className="size-3" aria-hidden="true" />
        Đọc to điền khuyết
      </span>
    )
  }
  if (normalized === 'ORAL_REPRODUCTION') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#c8bee8] bg-[#f4f1fc] px-2.5 py-0.5 text-[11px] font-bold text-[#4c3582]">
        <EyeOff className="size-3" aria-hidden="true" />
        Trình bày lại · Đối chiếu chéo
      </span>
    )
  }
  if (normalized === 'AI_ROLEPLAY') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#e8bdd0] bg-[#fdf2f7] px-2.5 py-0.5 text-[11px] font-bold text-[#8c2352]">
        <MessagesSquare className="size-3" aria-hidden="true" />
        Nhập vai đối thoại AI (Cue Card)
      </span>
    )
  }
  return null
}

interface ServerAnchoredPrepState {
  configuredPrepSeconds: number
  hasServerPrepClock: boolean
  remainingSeconds: number
  isPrepActive: boolean
}

function computeServerAnchoredPrepState(params: {
  prepSeconds?: number | null
  slotStartedAt?: string | null
  sectionStartedAt?: string | null
  serverNowMs: number
  isSubmitted?: boolean
  isTurnLocked?: boolean
}): ServerAnchoredPrepState {
  const configuredPrepSeconds =
    typeof params.prepSeconds === 'number' &&
    Number.isFinite(params.prepSeconds) &&
    params.prepSeconds > 0
      ? Math.trunc(params.prepSeconds)
      : 0
  const prepAnchor = params.slotStartedAt ?? params.sectionStartedAt ?? null
  const prepStartMs = Date.parse(prepAnchor ?? '')
  const hasServerPrepClock = Number.isFinite(prepStartMs)
  const remainingSeconds =
    hasServerPrepClock &&
    configuredPrepSeconds > 0 &&
    !params.isSubmitted &&
    !params.isTurnLocked
      ? Math.max(
          0,
          configuredPrepSeconds -
            Math.floor(Math.max(0, params.serverNowMs - prepStartMs) / 1000),
        )
      : 0
  const isPrepActive =
    hasServerPrepClock &&
    configuredPrepSeconds > 0 &&
    !params.isSubmitted &&
    !params.isTurnLocked &&
    remainingSeconds > 0
  return {
    configuredPrepSeconds,
    hasServerPrepClock,
    remainingSeconds,
    isPrepActive,
  }
}

export interface ArchetypePrepCountdownProps {
  archetype?: QuestionArchetype | null
  prepSeconds: number
  slotStartedAt?: string | null
  sectionStartedAt?: string | null
  serverUtcNow?: string | null
  serverNowMs?: number | null
  isExamSessionActive: boolean
  isSubmitted: boolean
  isTurnLocked?: boolean
  formatDuration: (seconds: number) => string
}

export function ArchetypePrepCountdown({
  archetype,
  prepSeconds,
  slotStartedAt,
  sectionStartedAt,
  serverUtcNow,
  serverNowMs,
  isSubmitted,
  isTurnLocked = false,
  formatDuration,
}: ArchetypePrepCountdownProps) {
  const parsedServerUtcMs =
    typeof serverUtcNow === 'string' ? Date.parse(serverUtcNow) : Number.NaN
  const propServerNowMs =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs)
      ? serverNowMs
      : Number.isFinite(parsedServerUtcMs)
        ? parsedServerUtcMs
        : null
  const [fallbackWallNowMs, setFallbackWallNowMs] = useState<number>(() => Date.now())
  const clockAnchorKey =
    typeof serverNowMs === 'number' && Number.isFinite(serverNowMs)
      ? `ms:${serverNowMs}`
      : Number.isFinite(parsedServerUtcMs)
        ? `utc:${parsedServerUtcMs}`
        : 'wall'
  const [liveServerClock, setLiveServerClock] = useState<{
    anchorKey: string
    serverMs: number
  } | null>(null)

  const effectiveServerNowMs =
    liveServerClock && liveServerClock.anchorKey === clockAnchorKey
      ? liveServerClock.serverMs
      : (propServerNowMs ?? fallbackWallNowMs)

  const prepState = computeServerAnchoredPrepState({
    prepSeconds,
    slotStartedAt,
    sectionStartedAt,
    serverNowMs: effectiveServerNowMs,
    isSubmitted,
    isTurnLocked,
  })

  useEffect(() => {
    if (!prepState.isPrepActive) {
      return
    }
    const baseServerMs = propServerNowMs ?? Date.now()
    const basePerfMs = getMonotonicMs()
    const timer = window.setInterval(() => {
      const elapsedMs = Math.max(0, getMonotonicMs() - basePerfMs)
      const nextServerMs = baseServerMs + elapsedMs
      if (propServerNowMs === null) {
        setFallbackWallNowMs(nextServerMs)
      }
      setLiveServerClock({
        anchorKey: clockAnchorKey,
        serverMs: nextServerMs,
      })
    }, 500)
    return () => window.clearInterval(timer)
  }, [clockAnchorKey, prepState.isPrepActive, propServerNowMs])

  if (!prepState.isPrepActive) {
    return null
  }

  const normalized = normalizeQuestionArchetype(archetype)
  const prepLabel =
    normalized === 'ORAL_CLOZE_READ_ALOUD'
      ? 'Thời gian đọc thầm chuẩn bị'
      : normalized === 'ORAL_REPRODUCTION'
        ? 'Thời gian chuẩn bị trình bày từ trí nhớ'
        : normalized === 'AI_ROLEPLAY'
          ? 'Thời gian đọc thẻ tình huống nhập vai'
          : 'Thời gian chuẩn bị'

  return (
    <div
      role="status"
      className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#bcd6ef] bg-[#E7F3FB] px-3.5 py-2 text-xs font-semibold text-[#1C4D8D]"
    >
      <span className="inline-flex items-center gap-1.5 tabular-nums">
        <Timer className="size-4 shrink-0" aria-hidden="true" />
        {prepLabel}: {formatDuration(prepState.remainingSeconds)}
      </span>
      <span className="text-[11px] font-medium text-[#1E3A5F]">
        Tự động mở khóa thu âm sau khi hết thời gian chuẩn bị.
      </span>
    </div>
  )
}

export interface ArchetypePromptBlockProps {
  archetype?: QuestionArchetype | null
  content: string
}

export function ArchetypePromptBlock({ archetype, content }: ArchetypePromptBlockProps) {
  const normalized = normalizeQuestionArchetype(archetype)

  if (normalized === 'ORAL_CLOZE_READ_ALOUD') {
    return (
      <div className="mt-2.5 space-y-2">
        <p
          role="note"
          className="flex items-start gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-semibold text-[#855209]"
        >
          <BookOpenText className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>Đọc thầm hoàn thành từ khuyết, sau đó đọc to toàn bộ đoạn văn.</span>
        </p>
        <div className="rounded-xl border border-[#CBD8E6] bg-white p-3.5">
          <p className="select-none text-[15px] leading-8 font-medium whitespace-pre-line text-[#0F2854]">
            {renderClozeFormattedContent(content)}
          </p>
        </div>
      </div>
    )
  }

  if (normalized === 'ORAL_REPRODUCTION') {
    return (
      <div className="mt-2.5 space-y-2">
        <p
          role="note"
          className="flex items-start gap-2 rounded-xl border border-[#c8bee8] bg-[#f4f1fc] px-3 py-2 text-xs font-semibold text-[#4c3582]"
        >
          <EyeOff className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính từ trí nhớ.</span>
        </p>
        <div className="rounded-xl border border-[#CBD8E6] bg-white p-3.5">
          <h3 className="select-none text-sm font-bold leading-relaxed whitespace-pre-line text-[#0F2854]">
            {renderTtsFormattedPrompt(content)}
          </h3>
        </div>
      </div>
    )
  }

  if (normalized === 'AI_ROLEPLAY') {
    const cueCard = parseRoleplayCueCard(content)
    return (
      <div className="mt-2.5 space-y-2">
        <section
          aria-label="Thẻ tình huống nhập vai (Cue Card)"
          className="rounded-xl border border-[#d7c6dc] bg-white p-3.5 shadow-[0_2px_8px_rgba(15,40,84,0.05)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece3ef] pb-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wide text-[#8c2352] uppercase">
              <MessagesSquare className="size-3.5" aria-hidden="true" />
              Thẻ tình huống nhập vai (Cue Card)
            </span>
            <span className="text-[11px] font-medium text-[#1E3A5F]">
              Đối thoại nhiều lượt cùng Giám khảo AI
            </span>
          </div>
          {cueCard.heading && (
            <h3 className="mt-2.5 select-none text-sm font-bold leading-relaxed text-[#0F2854]">
              {renderTtsFormattedPrompt(cueCard.heading)}
            </h3>
          )}
          {cueCard.entries.length > 0 ? (
            <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[#0F2854]">
              {cueCard.entries.map((entry, idx) => (
                <li
                  key={`cue-${idx}`}
                  className={cn(
                    'select-none',
                    entry.isBullet && 'flex items-start gap-2',
                  )}
                >
                  {entry.isBullet && (
                    <span
                      className="mt-2 size-1.5 shrink-0 rounded-full bg-[#8c2352]"
                      aria-hidden="true"
                    />
                  )}
                  <span className="min-w-0 flex-1">
                    {entry.label ? (
                      <>
                        <strong className="font-bold text-[#1C4D8D]">{entry.label}: </strong>
                        {renderTtsFormattedPrompt(entry.text)}
                      </>
                    ) : (
                      renderTtsFormattedPrompt(entry.text)
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <h3 className="mt-2 select-none text-sm font-bold leading-relaxed whitespace-pre-line text-[#0F2854]">
              {renderTtsFormattedPrompt(content)}
            </h3>
          )}
        </section>
      </div>
    )
  }

  return (
    <h3 className="mt-1 select-none text-sm font-bold leading-relaxed text-[#0F2854]">
      {renderTtsFormattedPrompt(content)}
    </h3>
  )
}

export interface RoleplayDialogueTrackerProps {
  mainRecorded: boolean
  followUps: ReadonlyArray<{
    followUpIndex: number
    prompt: string
    recorded: boolean
  }>
  maxFollowUpQuestions: number
}

export function RoleplayDialogueTracker({
  mainRecorded,
  followUps,
  maxFollowUpQuestions,
}: RoleplayDialogueTrackerProps) {
  const totalTurns = Math.max(1 + followUps.length, 1 + Math.max(0, maxFollowUpQuestions))
  const completedCount = (mainRecorded ? 1 : 0) + followUps.filter((item) => item.recorded).length
  const currentTurn = Math.min(totalTurns, completedCount + 1)

  const turnSteps = Array.from({ length: totalTurns }, (_, idx) => {
    const turnNumber = idx + 1
    if (turnNumber === 1) {
      return {
        turnNumber,
        label: 'Lượt 1 · Mở đầu',
        done: mainRecorded,
        active: !mainRecorded,
      }
    }
    const followUp = followUps.find((item) => item.followUpIndex === turnNumber - 1)
    const done = Boolean(followUp?.recorded)
    const active = mainRecorded && !done && currentTurn === turnNumber
    return {
      turnNumber,
      label: `Lượt ${turnNumber} · Giám khảo AI`,
      done,
      active,
    }
  })

  return (
    <div
      aria-label="Tiến độ đối thoại nhập vai"
      className="mt-3 rounded-xl border border-[#d7c6dc] bg-[#fdf9fc] px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-bold text-[#8c2352]">
          <MessagesSquare className="size-3.5" aria-hidden="true" />
          Hội thoại nhập vai với Giám khảo AI
        </span>
        <span className="font-semibold text-[#1E3A5F] tabular-nums">
          Hoàn thành {completedCount}/{totalTurns} lượt
        </span>
      </div>
      <ol className="mt-2 flex flex-wrap gap-1.5">
        {turnSteps.map((step) => (
          <li
            key={step.turnNumber}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
              step.done
                ? 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e]'
                : step.active
                  ? 'border-[#8c2352] bg-[#8c2352] text-white'
                  : 'border-[#CBD8E6] bg-white text-[#4A6788]',
            )}
          >
            {step.done && <CheckCircle2 className="size-3" aria-hidden="true" />}
            {step.label}
          </li>
        ))}
      </ol>
    </div>
  )
}
