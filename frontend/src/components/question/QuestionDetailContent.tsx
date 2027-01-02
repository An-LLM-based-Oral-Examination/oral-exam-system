import { ExamPrompt } from '@/components/question/ExamPrompt'
import { useEffect, useRef, useState } from 'react'
import { Headphones, LoaderCircle, RefreshCw, Volume2 } from 'lucide-react'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ds } from '@/design/system'
import { sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { questionService } from '@/services/question.service'

const INVALID_AUDIO_PREVIEW_URL_MESSAGE =
  'Liên kết nghe trước âm thanh không hợp lệ hoặc không an toàn.'

export interface QuestionDetailSubItem {
  id?: string
  orderIndex: number
  promptText: string
  scoringNotes?: string | null
  expectedAnswer?: string | null
  promptTtsAudioKey?: string | null
}

export interface QuestionDetailContentProps {
  imageInPopup?: boolean
  sampleAnswerBeforeRubric?: boolean
  questionId?: string | null
  audioObjectKey?: string | null
  question: {
    id?: string | null
    audioObjectKey?: string | null
    items?: QuestionDetailSubItem[] | null
    content: string
    archetypeCode?: string | null
    authoringConfigJson?: string | null
    imageUrl?: string | null
    imageAlt?: string | null
    imageDescription?: string | null
    sampleAnswer?: string | null
    rubric: {
      name?: string
      totalMaxScore: number
      criteria: Array<{
        id: string
        criterionName: string
        maxScore: number
        description?: string | null
      }>
    }
  }
}

interface AudioPreviewLoadState {
  key: string
  url: string | null
  loading: boolean
  error: string
}

interface SubItemAudioLoadState {
  url: string | null
  loading: boolean
  error: string
}

export function QuestionDetailContent({
  question,
  imageInPopup = false,
  sampleAnswerBeforeRubric = false,
  questionId,
  audioObjectKey,
}: QuestionDetailContentProps) {
  const effectiveQuestionId = (questionId ?? question.id ?? '').trim() || null
  const effectiveAudioObjectKey = (audioObjectKey ?? question.audioObjectKey ?? '').trim() || null
  const canFetchAudioPreview = typeof questionService.getQuestionAudioPreviewUrl === 'function'
  const stimulusAudioScopeKey =
    effectiveQuestionId && effectiveAudioObjectKey
      ? `${effectiveQuestionId}::${effectiveAudioObjectKey}`
      : ''

  const [stimulusRefreshTick, setStimulusRefreshTick] = useState(0)
  const [stimulusAudioState, setStimulusAudioState] = useState<AudioPreviewLoadState>({
    key: '',
    url: null,
    loading: false,
    error: '',
  })
  const [subItemAudioByKey, setSubItemAudioByKey] = useState<Record<string, SubItemAudioLoadState>>(
    {},
  )
  const subItemControllersRef = useRef<Map<string, AbortController>>(new Map())

  useEffect(() => {
    const controllers = subItemControllersRef.current
    return () => {
      for (const controller of controllers.values()) {
        controller.abort()
      }
      controllers.clear()
    }
  }, [effectiveQuestionId])

  useEffect(() => {
    if (!effectiveQuestionId || !effectiveAudioObjectKey || !canFetchAudioPreview) {
      return
    }
    const controller = new AbortController()
    const scopeKey = `${effectiveQuestionId}::${effectiveAudioObjectKey}`
    const timer = window.setTimeout(() => {
      setStimulusAudioState((current) => ({
        key: scopeKey,
        url: current.key === scopeKey ? current.url : null,
        loading: true,
        error: '',
      }))
      void questionService
        .getQuestionAudioPreviewUrl(effectiveQuestionId, null, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return
          const safeUrl = sanitizeSafeMediaUrl(result.downloadUrl, { allowBlob: false })
          if (!safeUrl) {
            setStimulusAudioState({
              key: scopeKey,
              url: null,
              loading: false,
              error: INVALID_AUDIO_PREVIEW_URL_MESSAGE,
            })
            return
          }
          setStimulusAudioState({
            key: scopeKey,
            url: safeUrl,
            loading: false,
            error: '',
          })
        })
        .catch((failure: unknown) => {
          if (controller.signal.aborted) return
          setStimulusAudioState({
            key: scopeKey,
            url: null,
            loading: false,
            error: userMessage(
              failure,
              'Không tải được liên kết nghe trước âm thanh ngữ liệu. Vui lòng thử làm mới.',
            ),
          })
        })
    }, 0)

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [
    canFetchAudioPreview,
    effectiveAudioObjectKey,
    effectiveQuestionId,
    stimulusRefreshTick,
  ])

  const loadSubItemAudioPreview = async (itemId: string, itemAudioKey: string) => {
    if (!effectiveQuestionId || !itemId || !itemAudioKey || !canFetchAudioPreview) return
    const stateKey = `${effectiveQuestionId}::${itemId}::${itemAudioKey}`
    subItemControllersRef.current.get(stateKey)?.abort()
    const controller = new AbortController()
    subItemControllersRef.current.set(stateKey, controller)
    setSubItemAudioByKey((current) => ({
      ...current,
      [stateKey]: {
        url: current[stateKey]?.url ?? null,
        loading: true,
        error: '',
      },
    }))
    try {
      const result = await questionService.getQuestionAudioPreviewUrl(
        effectiveQuestionId,
        itemId,
        controller.signal,
      )
      if (controller.signal.aborted) return
      const safeUrl = sanitizeSafeMediaUrl(result.downloadUrl, { allowBlob: false })
      if (!safeUrl) {
        setSubItemAudioByKey((current) => ({
          ...current,
          [stateKey]: {
            url: null,
            loading: false,
            error: INVALID_AUDIO_PREVIEW_URL_MESSAGE,
          },
        }))
        return
      }
      setSubItemAudioByKey((current) => ({
        ...current,
        [stateKey]: {
          url: safeUrl,
          loading: false,
          error: '',
        },
      }))
    } catch (failure: unknown) {
      if (controller.signal.aborted) return
      setSubItemAudioByKey((current) => ({
        ...current,
        [stateKey]: {
          url: null,
          loading: false,
          error: userMessage(
            failure,
            'Không lấy được liên kết âm thanh cho câu hỏi con. Vui lòng thử lại.',
          ),
        },
      }))
    } finally {
      if (subItemControllersRef.current.get(stateKey) === controller) {
        subItemControllersRef.current.delete(stateKey)
      }
    }
  }

  const handleRefreshStimulusAudio = () => {
    if (!stimulusAudioScopeKey) return
    setStimulusAudioState((current) => ({
      key: stimulusAudioScopeKey,
      url: current.key === stimulusAudioScopeKey ? current.url : null,
      loading: true,
      error: '',
    }))
    setStimulusRefreshTick((tick) => tick + 1)
  }

  const activeStimulusAudio =
    stimulusAudioScopeKey && stimulusAudioState.key === stimulusAudioScopeKey
      ? stimulusAudioState
      : {
          key: stimulusAudioScopeKey,
          url: null,
          loading: Boolean(stimulusAudioScopeKey && canFetchAudioPreview),
          error: '',
        }

  const sampleAnswer = (
    <section className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}>
      <p className="text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">
        Câu trả lời mẫu
      </p>
      <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#1E3A5F]">
        {question.sampleAnswer || 'Chưa có câu trả lời mẫu.'}
      </p>
    </section>
  )

  return (
    <>
      <section
        className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}
      >
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">
            Nội dung câu hỏi
          </p>
          {imageInPopup && (
            <QuestionImage
              key={question.imageUrl}
              imageUrl={question.imageUrl}
              imageAlt={question.imageAlt ?? question.imageDescription}
              triggerLabel="Xem ảnh"
            />
          )}
        </div>
        {!imageInPopup && (
          <QuestionImage
            imageUrl={question.imageUrl}
            imageAlt={question.imageAlt ?? question.imageDescription}
            className="mt-3"
          />
        )}
        <div
          className={cn(
            'text-[15px] leading-relaxed font-medium whitespace-pre-wrap wrap-anywhere text-[#0F2854]',
            !imageInPopup && question.imageUrl ? 'mt-4' : 'mt-3',
          )}
        >
          <ExamPrompt type={question.archetypeCode} text={question.content} config={question.authoringConfigJson} />
        </div>

        {effectiveQuestionId && effectiveAudioObjectKey && (
          <div className="mt-3 space-y-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFE] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                <Headphones className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                <span>Âm thanh ngữ liệu (R2 Private)</span>
              </div>
              {canFetchAudioPreview && (
                <button
                  type="button"
                  disabled={activeStimulusAudio.loading}
                  onClick={handleRefreshStimulusAudio}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {activeStimulusAudio.loading ? (
                    <LoaderCircle
                      className="size-3.5 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : (
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                  )}
                  Làm mới liên kết (5 phút)
                </button>
              )}
            </div>

            {activeStimulusAudio.loading && !activeStimulusAudio.url ? (
              <p
                role="status"
                className="flex items-center gap-2 text-xs font-medium text-[#1E3A5F]"
              >
                <LoaderCircle
                  className="size-3.5 animate-spin text-[#1C4D8D] motion-reduce:animate-none"
                  aria-hidden="true"
                />
                Đang tải liên kết nghe trước âm thanh...
              </p>
            ) : activeStimulusAudio.error ? (
              <p
                role="alert"
                className="rounded-lg border border-[#f3bdc9] bg-[#fff1f3] px-3 py-2 text-xs font-semibold text-[#9f1239]"
              >
                {activeStimulusAudio.error}
              </p>
            ) : activeStimulusAudio.url ? (
              <div className="space-y-1">
                <audio
                  controls
                  preload="metadata"
                  src={activeStimulusAudio.url}
                  aria-label="Âm thanh ngữ liệu (R2 Private)"
                  className="h-9 w-full"
                />
                <p className="text-[11px] text-[#1E3A5F]">
                  Liên kết nghe trước tạm thời có hiệu lực trong 5 phút.
                </p>
              </div>
            ) : null}
          </div>
        )}

        {question.items?.length ? (
          <ol className={cn(ds.rowList, 'mt-3 border-t border-[#B7CBE0]')}>
            {[...question.items]
              .sort((a, b) => a.orderIndex - b.orderIndex)
              .map((item, idx) => {
                const trimmedItemAudioKey = item.promptTtsAudioKey?.trim() || ''
                const canPreviewItemAudio = Boolean(
                  effectiveQuestionId && item.id && trimmedItemAudioKey && canFetchAudioPreview,
                )
                const itemAudioStateKey =
                  effectiveQuestionId && item.id && trimmedItemAudioKey
                    ? `${effectiveQuestionId}::${item.id}::${trimmedItemAudioKey}`
                    : ''
                const itemAudioState = itemAudioStateKey
                  ? subItemAudioByKey[itemAudioStateKey]
                  : undefined
                return (
                  <li
                    key={item.id ?? `item-${item.orderIndex}-${idx}`}
                    className="space-y-1.5 py-3 text-sm whitespace-pre-wrap wrap-anywhere last:pb-0"
                  >
                    <p className="font-semibold text-[#0F2854]">
                      <strong className="text-[#1C4D8D]">{question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Ý'} {item.orderIndex} · </strong>
                      {item.promptText}
                    </p>
                    {canPreviewItemAudio && item.id && (
                      <div className="space-y-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFE] p-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          {!itemAudioState?.url ? (
                            <button
                              type="button"
                              disabled={Boolean(itemAudioState?.loading)}
                              onClick={() =>
                                void loadSubItemAudioPreview(item.id!, trimmedItemAudioKey)
                              }
                              className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {itemAudioState?.loading ? (
                                <LoaderCircle
                                  className="size-3.5 animate-spin motion-reduce:animate-none"
                                  aria-hidden="true"
                                />
                              ) : (
                                <Volume2 className="size-3.5" aria-hidden="true" />
                              )}
                              {itemAudioState?.loading
                                ? 'Đang tải âm thanh...'
                                : 'Nghe âm thanh câu con'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(itemAudioState.loading)}
                              onClick={() =>
                                void loadSubItemAudioPreview(item.id!, trimmedItemAudioKey)
                              }
                              className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2 text-[11px] font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                            >
                              {itemAudioState.loading ? (
                                <LoaderCircle
                                  className="size-3 animate-spin motion-reduce:animate-none"
                                  aria-hidden="true"
                                />
                              ) : (
                                <RefreshCw className="size-3" aria-hidden="true" />
                              )}
                              Làm mới liên kết (5 phút)
                            </button>
                          )}
                        </div>
                        {itemAudioState?.error && (
                          <p
                            role="alert"
                            className="rounded-md border border-[#f3bdc9] bg-[#fff1f3] px-2.5 py-1.5 text-xs font-semibold text-[#9f1239]"
                          >
                            {itemAudioState.error}
                          </p>
                        )}
                        {itemAudioState?.url && (
                          <audio
                            controls
                            preload="metadata"
                            src={itemAudioState.url}
                            aria-label={`Âm thanh câu con ${item.orderIndex}`}
                            className="h-8 w-full max-w-md"
                          />
                        )}
                      </div>
                    )}
                    {item.expectedAnswer && (
                      <p>
                        <strong>Đáp án mẫu · </strong>
                        {item.expectedAnswer}
                      </p>
                    )}
                    {item.scoringNotes && (
                      <p className="text-[#1E3A5F]">
                        <strong>Hướng dẫn chấm bổ sung · </strong>
                        {item.scoringNotes}
                      </p>
                    )}
                  </li>
                )
              })}
          </ol>
        ) : null}
      </section>

      {sampleAnswerBeforeRubric && sampleAnswer}

      <section
        className={cn('rounded-2xl border border-[#9EB7D2] bg-white p-4', ds.panelShadow)}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold tracking-[0.07em] text-[#1E3A5F] uppercase">
              Barem Rubric
            </p>
            <h3 className="mt-1 text-sm font-bold wrap-anywhere text-[#0F2854]">
              {question.rubric.name}
            </h3>
          </div>
          <span
            className={cn(
              'shrink-0 rounded-xl px-3 py-2 text-sm font-black whitespace-nowrap',
              question.rubric.totalMaxScore === 10
                ? 'bg-[#eaf9f4] text-[#14765c]'
                : 'bg-[#fff0f1] text-[#ae3945]',
            )}
          >
            {question.rubric.totalMaxScore.toFixed(1)} / 10
          </span>
        </div>
        <div className="mt-4 space-y-3">
          {question.rubric.criteria.map((criterion, index) => {
            const ratio = Math.min(100, Math.max(0, (criterion.maxScore / 10) * 100))
            return (
              <div
                key={criterion.id}
                className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD]/40 p-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="min-w-0 text-sm font-bold wrap-anywhere text-[#0F2854]">
                    {index + 1}. {criterion.criterionName}
                  </p>
                  <span className="shrink-0 font-mono text-xs font-black text-[#1C4D8D]">
                    {criterion.maxScore.toFixed(1)}đ
                  </span>
                </div>
                <div className="mt-2 overflow-hidden rounded-full progress-track">
                  <div
                    className="h-full rounded-full progress-fill"
                    style={{ width: `${ratio}%` }}
                  />
                </div>
                {criterion.description && (
                  <p className="mt-2 text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#1E3A5F]">
                    {criterion.description}
                  </p>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {!sampleAnswerBeforeRubric && sampleAnswer}
    </>
  )
}
