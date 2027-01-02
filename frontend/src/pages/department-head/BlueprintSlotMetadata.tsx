import { ds } from '@/design/system'
import { roleplayResponseLabels } from '@/lib/roleplayResponse'
import { DIFFICULTY_LABELS } from '@/lib/examPreparation'
import type { OfficialBlueprintDto, OfficialBlueprintSlotDto } from '@/types/mf04V3.types'
import {
  ARCHETYPE_BADGE_CLASSES,
  getArchetypeMeta,
  getGradingModeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
  requiresMandatoryVoiceOnly,
} from '@/lib/mf04V4Archetypes'
function resolveBlueprintContextSource(
  blueprint: OfficialBlueprintDto,
  slot: OfficialBlueprintSlotDto,
): string | null {
  if (slot.contextSourceGlobalOrderIndex == null && !slot.contextSourceSlotId) return null
  for (const sec of blueprint.sections) {
    for (const candidate of sec.slots) {
      if (
        (slot.contextSourceSlotId && candidate.id === slot.contextSourceSlotId) ||
        (slot.contextSourceGlobalOrderIndex != null &&
          candidate.globalOrderIndex === slot.contextSourceGlobalOrderIndex)
      ) {
        return `Phần ${sec.orderIndex} · Vị trí ${candidate.slotOrderInSection}`
      }
    }
  }
  return slot.contextSourceGlobalOrderIndex != null
    ? `Câu ${slot.contextSourceGlobalOrderIndex}`
    : null
}

export function BlueprintSlotMetadata({
  blueprint,
  slot,
  courseCode,
}: {
  blueprint: OfficialBlueprintDto
  slot: OfficialBlueprintSlotDto
  courseCode: string
}) {
  const slotArch = normalizeQuestionArchetype(slot.archetypeCode)
  const slotMeta = getArchetypeMeta(slotArch)
  const sourceRef = resolveBlueprintContextSource(blueprint, slot)
  const minSub = slot.minSubItems ?? 0
  const maxSub = slot.maxSubItems ?? 0

  return (
    <>
      {!isEnglishCourseCode(blueprint.courseCode || courseCode, blueprint.academicProgramCode) && (
        <p>
          {DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty} ·{' '}
          {slot.bloomLevel ?? 'Mức Bloom linh hoạt'} · {slot.cloCode ?? 'Bất kỳ CLO'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1">
        {slotMeta.shortLabel !== slot.questionTypeName && (
          <span className={ARCHETYPE_BADGE_CLASSES[slotMeta.badgeTone]}>{slotMeta.shortLabel}</span>
        )}
        {maxSub > 0 && (
          <span className={ds.infoChip}>
            {minSub === maxSub ? `${minSub} câu con` : `${minSub}–${maxSub} câu con`}
          </span>
        )}
        {slot.itemGroups?.map(group => (
          <span key={group.code} className={ds.infoChip}>
            {group.passageCount != null
              ? `${group.label} · ${group.passageCount} đoạn · ${group.count} từ`
              : `${group.label} · ${group.count} câu × ${group.weight}`}
          </span>
        ))}
        {slot.roleplayRules && (
          <span className={ds.infoChip}>
            Hai vai · {slot.roleplayRules.minCues}–{slot.roleplayRules.maxCues} gợi ý
          </span>
        )}
        {slotArch !== 'TEXT_WRITING' && !slot.roleplayRules?.responseMode && (
          <span className={ds.mutedChip}>
            Ghi lại {slot.maxReRecordings ?? 1} lần · {slot.allowRecordingPlayback === false ? 'Không nghe lại' : 'Được nghe lại'}
          </span>
        )}
        {slot.maxAudioPlays != null && (
          <span className={ds.infoChip}>Audio tối đa {slot.maxAudioPlays} lần</span>
        )}
        {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
        {!slotMeta.isSimpleStandard && slot.keepStimulusVisible === false && (
          <span className={ds.mutedChip}>Ẩn ngữ liệu khi trả lời</span>
        )}
        {sourceRef && <span className={ds.infoChip}>Đối chiếu từ {sourceRef}</span>}
        {slot.gradingMode &&
          (!slotMeta.isSimpleStandard || slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
            <span className={ds.mutedChip}>{getGradingModeMeta(slot.gradingMode).shortLabel}</span>
          )}
        {slotArch === 'TEXT_WRITING' ? (
          <span className={ds.successChip}>Không ghi âm</span>
        ) : (
          <span className={ds.mutedChip}>
            {requiresMandatoryVoiceOnly(slotArch, slot.gradingMode ?? slotMeta.defaultGradingMode)
              ? 'Bắt buộc ghi âm'
              : slot.inputMode === 'VoiceOnly'
                ? 'Chỉ ghi âm'
                : `Sửa nhận diện ${slot.transcriptBufferSeconds ?? 60}s`}
          </span>
        )}
        {slot.roleplayRules?.responseMode && (
          <span className={ds.infoChip}>AI · {roleplayResponseLabels[slot.roleplayRules.responseMode]}</span>
        )}
        {slotArch !== 'TEXT_WRITING' && !slot.roleplayRules?.responseMode && slot.hasFollowUp && (
          <span className={ds.infoChip}>Câu hỏi phụ tối đa {slot.maxFollowUpQuestions}</span>
        )}
      </div>
    </>
  )
}
