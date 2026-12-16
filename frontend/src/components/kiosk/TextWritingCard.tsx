import { CheckCircle2, Cloud, CloudOff, LoaderCircle, Lock, PenLine, Send } from 'lucide-react'
import { countWords, parseAuthoringConfig } from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'
import type { WorkstationExamQuestion } from '@/types/kiosk.types'

export interface WritingAutoSaveStatus {
  localSavedAt: string | null
  serverSavedAt: string | null
  serverVersion: number
  isDirtyForServer: boolean
  isSyncing: boolean
  syncError: string | null
}

export interface TextWritingItemRuntimeState {
  value: string
  isSavedFinal: boolean
  isSubmittingAnswer: boolean
  saveStatus: WritingAutoSaveStatus
}

export interface TextWritingCardProps {
  question: WorkstationExamQuestion
  displayNumber: number
  difficultyLabel: string
  imageUrl: string | null
  value: string
  isSavedFinal: boolean
  isExamSessionActive: boolean
  isSubmitted: boolean
  isTurnLocked: boolean
  isInGraceWindow: boolean
  busy: boolean
  completingScope: boolean
  isSubmittingAnswer: boolean
  saveStatus: WritingAutoSaveStatus
  onChangeText: (nextText: string) => void
  onSyncDraftNow: () => void
  onSubmitWritingAnswer: () => void
  getItemState?: (questionItemId: string) => TextWritingItemRuntimeState
  onChangeItemText?: (questionItemId: string, nextText: string) => void
  onSyncItemDraftNow?: (questionItemId: string) => void
  onSubmitItemWritingAnswer?: (questionItemId: string, itemOrderIndex: number) => void
}

function formatShortTime(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

/**
 * Thẻ câu hỏi MF-04 v4.1 cho dạng TEXT_WRITING (TEXT_RUBRIC):
 * - Soạn thảo văn bản thuần, 0 yêu cầu micro / Whisper / R2 audio.
 * - Đếm số từ realtime kèm chỉ báo ngưỡng `minWords`/`maxWords` (từ `authoringConfigJson`).
 * - Hiển thị trạng thái Auto-Save 2 lớp (IndexedDB mỗi 3s + đồng bộ máy chủ mỗi 45s chỉ khi nội dung đổi).
 */
export function TextWritingCard({
  question,
  displayNumber,
  difficultyLabel,
  imageUrl,
  value,
  isSavedFinal,
  isExamSessionActive,
  isSubmitted,
  isTurnLocked,
  isInGraceWindow,
  busy,
  completingScope,
  isSubmittingAnswer,
  saveStatus,
  onChangeText,
  onSyncDraftNow,
  onSubmitWritingAnswer,
  getItemState,
  onChangeItemText,
  onSyncItemDraftNow,
  onSubmitItemWritingAnswer,
}: TextWritingCardProps) {
  const authoringConfig = parseAuthoringConfig(question.authoringConfigJson)
  const sortedItems = [...(question.items ?? [])].sort((a, b) => a.orderIndex - b.orderIndex)
  const hasSubItems = Boolean(sortedItems.length > 0 && getItemState && onChangeItemText)
  const minWords =
    typeof authoringConfig.minWords === 'number' && authoringConfig.minWords > 0
      ? authoringConfig.minWords
      : null
  const maxWords =
    typeof authoringConfig.maxWords === 'number' && authoringConfig.maxWords > 0
      ? authoringConfig.maxWords
      : null
  const wordCount = countWords(value)

  const isUnderMin = minWords !== null && wordCount > 0 && wordCount < minWords
  const isOverMax = maxWords !== null && wordCount > maxWords
  const isWithinBounds =
    (minWords === null || wordCount >= minWords) &&
    (maxWords === null || wordCount <= maxWords) &&
    wordCount > 0

  const isEditorDisabled =
    !isExamSessionActive || isSubmitted || isSavedFinal || (isTurnLocked && !isInGraceWindow)

  const wordRangeLabel =
    minWords !== null && maxWords !== null
      ? `Yêu cầu ${minWords}–${maxWords} từ`
      : minWords !== null
        ? `Tối thiểu ${minWords} từ`
        : maxWords !== null
          ? `Tối đa ${maxWords} từ`
          : null

  return (
    <article className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#14765e] text-sm font-bold text-white">
          {displayNumber}
        </span>
        <div className="min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="select-none text-xs font-bold text-[#14765e]">
                {question.title || `Câu hỏi ${displayNumber}`}
                {difficultyLabel ? ` · ${difficultyLabel}` : ''}
              </p>
              {question.questionTypeName && (
                <span className={ds.infoChip}>{question.questionTypeName}</span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-[#b7e4cf] bg-[#eaf8f1] px-2 py-0.5 text-[11px] font-bold text-[#14765e]">
                <PenLine className="size-3" aria-hidden="true" />
                Viết luận · Không dùng micro
              </span>
              {typeof question.maxPoints === 'number' && (
                <span className={ds.successChip}>{question.maxPoints.toFixed(2)} đ</span>
              )}
              {isSavedFinal && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#9fd9c0] bg-[#e3f7ee] px-2.5 py-0.5 text-[11px] font-bold text-[#0f6852]">
                  <Lock className="size-3" aria-hidden="true" />
                  Đã chốt bài viết (không thể chỉnh sửa)
                </span>
              )}
            </div>

            {!hasSubItems &&
              isExamSessionActive &&
              !isSubmitted &&
              !isSavedFinal &&
              (!isTurnLocked || isInGraceWindow) && (
                <div className="flex flex-col items-end gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        completingScope ||
                        isSubmittingAnswer ||
                        saveStatus.isSyncing ||
                        !value.trim()
                      }
                      onClick={onSyncDraftNow}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] disabled:opacity-50"
                    >
                      {saveStatus.isSyncing ? (
                        <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                      ) : (
                        <Cloud className="size-3.5" aria-hidden="true" />
                      )}
                      Lưu nháp máy chủ
                    </button>
                    <button
                      type="button"
                      disabled={busy || completingScope || isSubmittingAnswer || !value.trim()}
                      onClick={onSubmitWritingAnswer}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#16836a] px-3 py-1.5 text-xs font-bold text-white transition enabled:hover:bg-[#106c55] disabled:opacity-50"
                    >
                      {isSubmittingAnswer ? (
                        <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                      ) : (
                        <Send className="size-3.5" aria-hidden="true" />
                      )}
                      Chốt bài viết
                    </button>
                  </div>
                  <span className="text-[11px] font-medium text-[#1E3A5F]">
                    Sau khi chốt sẽ khóa chỉnh sửa
                  </span>
                </div>
              )}
          </div>

          <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-white p-3.5">
            <h3 className="select-none text-sm font-bold leading-relaxed whitespace-pre-line text-[#0F2854]">
              {question.content}
            </h3>
            {imageUrl && (
              <img
                src={imageUrl}
                alt={question.imageDescription || question.title || 'Hình ảnh đề viết luận'}
                draggable={false}
                className="max-h-72 w-full select-none rounded-xl border border-[#9EB7D2] bg-white object-contain"
              />
            )}
            {question.imageDescription && (
              <p className="select-none text-xs italic text-[#1E3A5F]">
                {question.imageDescription}
              </p>
            )}
          </div>

          {hasSubItems ? (
            <div className="space-y-3">
              {sortedItems.map((item) => {
                const itemState = getItemState!(item.id)
                const itemWordCount = countWords(itemState.value)
                const itemUnderMin = minWords !== null && itemWordCount > 0 && itemWordCount < minWords
                const itemOverMax = maxWords !== null && itemWordCount > maxWords
                const itemWithinBounds =
                  (minWords === null || itemWordCount >= minWords) &&
                  (maxWords === null || itemWordCount <= maxWords) &&
                  itemWordCount > 0
                const itemDisabled =
                  !isExamSessionActive ||
                  isSubmitted ||
                  itemState.isSavedFinal ||
                  (isTurnLocked && !isInGraceWindow)
                return (
                  <div key={item.id} className="space-y-2 rounded-xl border border-[#bcd6ef] bg-white p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#14765e] px-1.5 text-xs font-bold text-white">
                          Ý {item.orderIndex}
                        </span>
                        {itemState.isSavedFinal && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#9fd9c0] bg-[#e3f7ee] px-2.5 py-0.5 text-[11px] font-bold text-[#0f6852]">
                            <Lock className="size-3" aria-hidden="true" />
                            Đã chốt ý {item.orderIndex}
                          </span>
                        )}
                      </div>
                      {isExamSessionActive &&
                        !isSubmitted &&
                        !itemState.isSavedFinal &&
                        (!isTurnLocked || isInGraceWindow) && (
                          <div className="flex flex-wrap items-center gap-2">
                            {onSyncItemDraftNow && (
                              <button
                                type="button"
                                disabled={
                                  busy ||
                                  completingScope ||
                                  itemState.isSubmittingAnswer ||
                                  itemState.saveStatus.isSyncing ||
                                  !itemState.value.trim()
                                }
                                onClick={() => onSyncItemDraftNow(item.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] disabled:opacity-50"
                              >
                                {itemState.saveStatus.isSyncing ? (
                                  <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                                ) : (
                                  <Cloud className="size-3.5" aria-hidden="true" />
                                )}
                                Lưu nháp máy chủ
                              </button>
                            )}
                            {onSubmitItemWritingAnswer && (
                              <button
                                type="button"
                                disabled={
                                  busy ||
                                  completingScope ||
                                  itemState.isSubmittingAnswer ||
                                  !itemState.value.trim()
                                }
                                onClick={() => onSubmitItemWritingAnswer(item.id, item.orderIndex)}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#16836a] px-3 py-1.5 text-xs font-bold text-white transition enabled:hover:bg-[#106c55] disabled:opacity-50"
                              >
                                {itemState.isSubmittingAnswer ? (
                                  <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                                ) : (
                                  <Send className="size-3.5" aria-hidden="true" />
                                )}
                                Chốt ý {item.orderIndex}
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                    {item.promptText && (
                      <p className="select-none text-sm font-semibold leading-relaxed whitespace-pre-line text-[#0F2854]">
                        {item.promptText}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          aria-live="polite"
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-bold tabular-nums',
                            itemOverMax
                              ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                              : itemUnderMin
                                ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
                                : itemWithinBounds
                                  ? 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e]'
                                  : 'border-[#CBD8E6] bg-white text-[#1E3A5F]',
                          )}
                        >
                          {itemWordCount} từ
                        </span>
                        {wordRangeLabel && (
                          <span className="font-semibold text-[#1E3A5F]">{wordRangeLabel}</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                        {itemState.saveStatus.localSavedAt && (
                          <span className="text-[#1E3A5F]">
                            Lưu cục bộ: {formatShortTime(itemState.saveStatus.localSavedAt)}
                          </span>
                        )}
                        {itemState.saveStatus.isSyncing ? (
                          <span className="inline-flex items-center gap-1 text-[#1C4D8D]">
                            <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
                            Đang đồng bộ máy chủ...
                          </span>
                        ) : itemState.saveStatus.syncError ? (
                          <span className="inline-flex items-center gap-1 text-[#b33d52]">
                            <CloudOff className="size-3" aria-hidden="true" />
                            Chưa đồng bộ máy chủ (đã giữ bản cục bộ)
                          </span>
                        ) : itemState.saveStatus.serverVersion > 0 && !itemState.saveStatus.isDirtyForServer ? (
                          <span className="inline-flex items-center gap-1 text-[#14765e]">
                            <CheckCircle2 className="size-3" aria-hidden="true" />
                            Đã đồng bộ máy chủ (v{itemState.saveStatus.serverVersion})
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <textarea
                      aria-label={`Bài viết luận câu ${displayNumber} ý ${item.orderIndex}`}
                      value={itemState.value}
                      readOnly={itemDisabled}
                      disabled={itemDisabled}
                      spellCheck={false}
                      onChange={(event) => {
                        if (itemDisabled) return
                        onChangeItemText!(item.id, event.target.value)
                      }}
                      placeholder={`Nhập nội dung trả lời cho Ý ${item.orderIndex}...`}
                      className="min-h-36 w-full resize-y rounded-xl border border-[#4988C4] bg-white p-3 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:bg-[#f0f3f7]"
                    />
                    {itemState.saveStatus.syncError && (
                      <p role="alert" className="text-xs font-semibold text-[#b33d52]">
                        {itemState.saveStatus.syncError}
                      </p>
                    )}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    aria-live="polite"
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-bold tabular-nums',
                      isOverMax
                        ? 'border-[#f3bdc9] bg-[#fff1f3] text-[#9f1239]'
                        : isUnderMin
                          ? 'border-[#efd092] bg-[#fff8eb] text-[#855209]'
                          : isWithinBounds
                            ? 'border-[#b7e4cf] bg-[#eaf8f1] text-[#14765e]'
                            : 'border-[#CBD8E6] bg-white text-[#1E3A5F]',
                    )}
                  >
                    {wordCount} từ
                  </span>
                  {wordRangeLabel && (
                    <span className="font-semibold text-[#1E3A5F]">{wordRangeLabel}</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  {saveStatus.localSavedAt && (
                    <span className="text-[#1E3A5F]">
                      Lưu cục bộ: {formatShortTime(saveStatus.localSavedAt)}
                    </span>
                  )}
                  {saveStatus.isSyncing ? (
                    <span className="inline-flex items-center gap-1 text-[#1C4D8D]">
                      <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
                      Đang đồng bộ máy chủ...
                    </span>
                  ) : saveStatus.syncError ? (
                    <span className="inline-flex items-center gap-1 text-[#b33d52]">
                      <CloudOff className="size-3" aria-hidden="true" />
                      Chưa đồng bộ máy chủ (đã giữ bản cục bộ)
                    </span>
                  ) : saveStatus.serverVersion > 0 && !saveStatus.isDirtyForServer ? (
                    <span className="inline-flex items-center gap-1 text-[#14765e]">
                      <CheckCircle2 className="size-3" aria-hidden="true" />
                      Đã đồng bộ máy chủ (v{saveStatus.serverVersion}
                      {saveStatus.serverSavedAt ? ` · ${formatShortTime(saveStatus.serverSavedAt)}` : ''}
                      )
                    </span>
                  ) : !isSavedFinal && saveStatus.isDirtyForServer && value.trim() ? (
                    <span className="text-[#855209]">
                      Tự động đồng bộ máy chủ sau mỗi 45 giây khi có thay đổi
                    </span>
                  ) : null}
                </div>
              </div>

              <textarea
                aria-label={`Bài viết luận câu ${displayNumber}`}
                value={value}
                readOnly={isEditorDisabled}
                disabled={isEditorDisabled}
                spellCheck={false}
                onChange={(event) => {
                  if (isEditorDisabled) return
                  onChangeText(event.target.value)
                }}
                placeholder="Nhập bài viết của bạn tại đây. Hệ thống tự động lưu cục bộ mỗi 3 giây và đồng bộ lên máy chủ mỗi 45 giây khi nội dung thay đổi..."
                className="min-h-56 w-full resize-y rounded-xl border border-[#4988C4] bg-white p-3.5 text-sm leading-relaxed text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:bg-[#f0f3f7]"
              />

              {saveStatus.syncError && (
                <p role="alert" className="text-xs font-semibold text-[#b33d52]">
                  {saveStatus.syncError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </article>
  )
}
