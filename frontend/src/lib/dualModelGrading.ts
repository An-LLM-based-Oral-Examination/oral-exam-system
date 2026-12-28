import type {
  DualModelGradingStatusCode,
  DualModelGradingSummary,
} from '@/types/officialExam.types'

const SUPPORTED_STATUS_CODES = new Set<string>([
  'COUNCIL_R1_AGREEMENT',
  'COUNCIL_ESCALATED',
  'COUNCIL_R2_CONVERGED',
  'COUNCIL_R2_DIVERGED',
  'ROUND2_PARTIAL_FAILURE',
  'DUAL_MODEL_DEGRADED',
  'DUAL_MODEL_DEGRADED_GEMINI_DOWN',
])

const HEADER_REGEX = /^\[([A-Z0-9_]+)\]\s+JudgeA=([^,|]+),\s*JudgeB=([^|]+)/
const R1_REGEX =
  /R1\(\s*A=(N\/A|\d+(?:[.,]\d+)?),\s*B=(N\/A|\d+(?:[.,]\d+)?)(?:,\s*(?:Δ1|Delta1)=(\d+(?:[.,]\d+)?))?\s*\)/
const R2_REGEX =
  /R2\(\s*A=(\d+(?:[.,]\d+)?),\s*B=(\d+(?:[.,]\d+)?),\s*(?:Δ2|Delta2)=(\d+(?:[.,]\d+)?)(?:,\s*ShiftA=([+-]?\d+(?:[.,]\d+)?),\s*ShiftB=([+-]?\d+(?:[.,]\d+)?))?\s*\)/
const WEIGHTS_REGEX = /Weights\(\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*\)/
const FINAL_SCORE_REGEX = /FinalScore=(\d+(?:[.,]\d+)?)/
const CONFIDENCE_REGEX = /Confidence=(\d+(?:[.,]\d+)?)/

function parseNumber(raw?: string | null): number | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || /^N\/A$/i.test(trimmed)) return null
  const parsed = Number(trimmed.replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

function clamp(value: number | null, min: number, max: number): number | null {
  if (value == null) return null
  return Math.min(max, Math.max(min, Math.round(value * 100) / 100))
}

function normalizeModelName(raw?: string | null): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (!trimmed || /^(UNAVAILABLE|N\/A)$/i.test(trimmed)) return null
  return trimmed
}

function stripFollowUpPromptLine(body: string): string {
  return body
    .split('\n')
    .filter((line) => !line.trimStart().toUpperCase().startsWith('[FOLLOW_UP_PROMPT]:'))
    .join('\n')
    .trim()
}

function extractJudgeReasonings(
  body: string,
  statusCode: string,
  judgeAModel: string | null,
  judgeBModel: string | null,
): { judgeAReasoning: string | null; judgeBReasoning: string | null } {
  const cleaned = stripFollowUpPromptLine(body)
  if (!cleaned) return { judgeAReasoning: null, judgeBReasoning: null }

  const judgeALines: string[] = []
  const judgeBLines: string[] = []
  let target: 0 | 1 | 2 = 0

  for (const rawLine of cleaned.split('\n')) {
    const trimmedStart = rawLine.trimStart()
    if (/^\[JudgeA\]/i.test(trimmedStart)) {
      target = 1
      const rest = trimmedStart.slice('[JudgeA]'.length).trim()
      if (rest) judgeALines.push(rest)
      continue
    }
    if (/^\[JudgeB\]/i.test(trimmedStart)) {
      target = 2
      const rest = trimmedStart.slice('[JudgeB]'.length).trim()
      if (rest) judgeBLines.push(rest)
      continue
    }
    if (target === 1) judgeALines.push(rawLine)
    else if (target === 2) judgeBLines.push(rawLine)
  }

  if (judgeALines.length === 0 && judgeBLines.length === 0) {
    if (statusCode === 'DUAL_MODEL_DEGRADED' && judgeAModel) {
      return { judgeAReasoning: cleaned, judgeBReasoning: null }
    }
    if (statusCode === 'DUAL_MODEL_DEGRADED_GEMINI_DOWN' && judgeBModel) {
      return { judgeAReasoning: null, judgeBReasoning: cleaned }
    }
  }

  const aText = judgeALines.join('\n').trim()
  const bText = judgeBLines.join('\n').trim()
  return {
    judgeAReasoning: aText || null,
    judgeBReasoning: bText || null,
  }
}

// Older evidence APIs return the pass markers without a structured summary.
function parseGeminiPasses(trace: string): DualModelGradingSummary | null {
  const first = /^\[GEMINI_PASS\] Model=(\S+) Score=([\d.,]+)$/m.exec(trace)
  const check = /^\[DUAL_PASS\] Lượt 1: ([\d.,]+), Lượt 2: ([\d.,]+), Δ=([\d.,]+)\.(?: Model=(\S+))?$/m.exec(trace)
  const skipped = /^\[DUAL_PASS_SKIPPED\]/m.test(trace)
  if (!first && !check && !skipped) return null
  const score = parseNumber(check?.[1] ?? first?.[2])
  const verification = parseNumber(check?.[2])
  return {
    statusCode: check ? 'DUAL_PASS' : skipped ? 'DUAL_PASS_SKIPPED' : 'GEMINI_PASS',
    judgeAModel: normalizeModelName(first?.[1]),
    judgeBModel: normalizeModelName(check?.[4]),
    judgeARound1Score: score, judgeBRound1Score: verification, round1Delta: parseNumber(check?.[3]),
    hasRound2: false, judgeARound2Score: null, judgeBRound2Score: null, round2Delta: null,
    judgeAShift: null, judgeBShift: null, judgeAFinalScore: score, judgeBFinalScore: verification,
    judgeAWeight: null, judgeBWeight: null, finalScore: score, confidenceScore: null,
    isDegradedSingleModel: false, judgeAReasoning: null, judgeBReasoning: null,
  }
}

export function parseDualModelGradingFromCotTrace(
  cotTrace?: string | null,
): DualModelGradingSummary | null {
  if (!cotTrace || !cotTrace.trim()) return null
  const normalized = cotTrace.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const firstBreak = normalized.indexOf('\n')
  const headerLine = (firstBreak >= 0 ? normalized.slice(0, firstBreak) : normalized).trim()
  const headerMatch = HEADER_REGEX.exec(headerLine)
  if (!headerMatch) return parseGeminiPasses(normalized)

  const statusCode = headerMatch[1].trim().toUpperCase()
  if (!SUPPORTED_STATUS_CODES.has(statusCode)) return null

  const judgeAModel = normalizeModelName(headerMatch[2])
  const judgeBModel = normalizeModelName(headerMatch[3])

  const models = /R1Models\(A=([^,|]+), B=([^)]+)\)/.exec(headerLine)
  const r1Match = R1_REGEX.exec(headerLine)
  const judgeARound1Score = r1Match ? clamp(parseNumber(r1Match[1]), 0, 10) : null
  const judgeBRound1Score = r1Match ? clamp(parseNumber(r1Match[2]), 0, 10) : null
  let round1Delta = r1Match ? clamp(parseNumber(r1Match[3]), 0, 10) : null
  if (round1Delta == null && judgeARound1Score != null && judgeBRound1Score != null) {
    round1Delta = Math.round(Math.abs(judgeARound1Score - judgeBRound1Score) * 100) / 100
  }

  const r2Match = R2_REGEX.exec(headerLine)
  const judgeARound2Score = r2Match ? clamp(parseNumber(r2Match[1]), 0, 10) : null
  const judgeBRound2Score = r2Match ? clamp(parseNumber(r2Match[2]), 0, 10) : null
  const round2Delta = r2Match ? clamp(parseNumber(r2Match[3]), 0, 10) : null
  const judgeAShift = r2Match ? parseNumber(r2Match[4]) : null
  const judgeBShift = r2Match ? parseNumber(r2Match[5]) : null
  const hasRound2 = judgeARound2Score != null || judgeBRound2Score != null

  const weightsMatch = WEIGHTS_REGEX.exec(headerLine)
  let judgeAWeight = weightsMatch ? clamp(parseNumber(weightsMatch[1]), 0, 1) : null
  let judgeBWeight = weightsMatch ? clamp(parseNumber(weightsMatch[2]), 0, 1) : null

  const isDegradedSingleModel =
    statusCode === 'DUAL_MODEL_DEGRADED' || statusCode === 'DUAL_MODEL_DEGRADED_GEMINI_DOWN'
  if (
    statusCode === 'DUAL_MODEL_DEGRADED_GEMINI_DOWN' &&
    judgeAModel == null &&
    judgeBModel != null &&
    judgeAWeight === 1 &&
    judgeBWeight === 0
  ) {
    judgeAWeight = 0
    judgeBWeight = 1
  }

  const finalScoreMatch = FINAL_SCORE_REGEX.exec(headerLine)
  const confidenceMatch = CONFIDENCE_REGEX.exec(headerLine)
  const finalScore = finalScoreMatch ? clamp(parseNumber(finalScoreMatch[1]), 0, 10) : null
  const confidenceScore = confidenceMatch ? clamp(parseNumber(confidenceMatch[1]), 0, 1) : null

  const body = firstBreak >= 0 ? normalized.slice(firstBreak + 1) : ''
  const { judgeAReasoning, judgeBReasoning } = extractJudgeReasonings(
    body,
    statusCode,
    judgeAModel,
    judgeBModel,
  )

  return {
    statusCode: statusCode as DualModelGradingStatusCode,
    judgeAModel,
    judgeBModel,
    judgeARound1Model: normalizeModelName(models?.[1]),
    judgeBRound1Model: normalizeModelName(models?.[2]),
    judgeARound1Score,
    judgeBRound1Score,
    round1Delta,
    hasRound2,
    judgeARound2Score,
    judgeBRound2Score,
    round2Delta,
    judgeAShift,
    judgeBShift,
    judgeAFinalScore: judgeARound2Score ?? judgeARound1Score,
    judgeBFinalScore: judgeBRound2Score ?? judgeBRound1Score,
    judgeAWeight,
    judgeBWeight,
    finalScore,
    confidenceScore,
    isDegradedSingleModel,
    judgeAReasoning,
    judgeBReasoning,
  }
}

export function resolveDualModelGrading(
  summary?: DualModelGradingSummary | null,
  cotTrace?: string | null,
): DualModelGradingSummary | null {
  if (summary && summary.statusCode) {
    return summary
  }
  return parseDualModelGradingFromCotTrace(cotTrace)
}

/**
 * Loại bỏ dòng header kỹ thuật `[COUNCIL_...] JudgeA=...` và các khối `[JudgeA]` / `[JudgeB]`
 * khi thẻ đối chiếu 2 mô hình đã được hiển thị trực quan cho Giám khảo.
 */
export function stripDualModelHeaderFromCotTrace(cotTrace?: string | null): string {
  if (!cotTrace || !cotTrace.trim()) return ''
  const normalized = cotTrace.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const firstBreak = normalized.indexOf('\n')
  const headerLine = (firstBreak >= 0 ? normalized.slice(0, firstBreak) : normalized).trim()
  const headerMatch = HEADER_REGEX.exec(headerLine)
  if (!headerMatch || !SUPPORTED_STATUS_CODES.has(headerMatch[1].trim().toUpperCase())) {
    return normalized.split('\n')
      .filter(line => !/^\[(?:GEMINI_PASS|DUAL_PASS|DUAL_PASS_SKIPPED)\]/.test(line.trimStart()))
      .join('\n').trim()
  }

  const body = firstBreak >= 0 ? normalized.slice(firstBreak + 1) : ''
  if (!body.trim()) return ''

  const kept: string[] = []
  let inJudgeBlock = false
  for (const rawLine of body.split('\n')) {
    const trimmed = rawLine.trimStart()
    if (/^\[(JudgeA|JudgeB)\]/i.test(trimmed)) {
      inJudgeBlock = true
      continue
    }
    if (/^\[FOLLOW_UP_PROMPT\]:/i.test(trimmed)) {
      continue
    }
    if (!inJudgeBlock) {
      kept.push(rawLine)
    }
  }

  const statusCode = headerMatch[1].trim().toUpperCase()
  if (
    statusCode === 'DUAL_MODEL_DEGRADED' ||
    statusCode === 'DUAL_MODEL_DEGRADED_GEMINI_DOWN'
  ) {
    return ''
  }

  return kept.join('\n').trim()
}

export interface DualModelStatusMeta {
  label: string
  className: string
}

export function getDualModelStatusMeta(statusCode: string): DualModelStatusMeta {
  switch (statusCode.trim().toUpperCase()) {
    case 'COUNCIL_R1_AGREEMENT':
      return {
        label: 'Đồng thuận Vòng 1',
        className: 'border-[#a6dccd] bg-[#eaf9f4] text-[#0f684f]',
      }
    case 'COUNCIL_R2_CONVERGED':
      return {
        label: 'Hội tụ Vòng 2',
        className: 'border-[#9ec5e8] bg-[#eaf4fd] text-[#174785]',
      }
    case 'COUNCIL_ESCALATED':
      return {
        label: 'Chênh lệch lớn · Cần hậu kiểm',
        className: 'border-[#f0a7ae] bg-[#fff0f2] text-[#9f2335]',
      }
    case 'COUNCIL_R2_DIVERGED':
      return {
        label: 'Chưa hội tụ Vòng 2 · Cần hậu kiểm',
        className: 'border-[#f0a7ae] bg-[#fff0f2] text-[#9f2335]',
      }
    case 'ROUND2_PARTIAL_FAILURE':
      return {
        label: 'Vòng 2 gián đoạn · Giữ Vòng 1',
        className: 'border-[#e8c67e] bg-[#fff8e6] text-[#855209]',
      }
    case 'DUAL_MODEL_DEGRADED':
      return {
        label: 'Chấm dự phòng 1 mô hình (OpenAI gián đoạn)',
        className: 'border-[#e8c67e] bg-[#fff8e6] text-[#855209]',
      }
    case 'DUAL_MODEL_DEGRADED_GEMINI_DOWN':
      return {
        label: 'Chấm dự phòng 1 mô hình (Gemini gián đoạn)',
        className: 'border-[#e8c67e] bg-[#fff8e6] text-[#855209]',
      }
    default:
      return {
        label: 'Hội đồng 2 mô hình',
        className: 'border-[#cbd8e6] bg-[#f4f8fc] text-[#1e3a5f]',
      }
  }
}
