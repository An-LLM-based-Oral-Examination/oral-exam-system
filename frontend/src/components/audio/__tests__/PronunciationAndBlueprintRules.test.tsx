import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PronunciationAssessmentCard } from '../PronunciationAssessmentCard'
import { SlotGuidelinesBanner } from '@/components/official-exams/SlotGuidelinesBanner'
import { getArchetypeMeta } from '@/lib/mf04V4Archetypes'
import { buildDefaultEnglishRubric } from '@/lib/examPaperAuthoring'
import type { PronunciationAssessmentEvidence } from '@/types/officialExam.types'

describe('PronunciationAssessmentCard & Blueprint Guidelines', () => {
  it('renders 4 metric bars in SCRIPTED mode, color-coded word chips, missing-ending badge, and seeks on word click', () => {
    const onSeekToMs = vi.fn()
    const assessment: PronunciationAssessmentEvidence = {
      provider: 'azure_speech',
      assessmentMode: 'SCRIPTED',
      locale: 'en-US',
      accuracyScore: 84.5,
      fluencyScore: 78.0,
      prosodyScore: 76.2,
      completenessScore: 80.0,
      pronunciationScore: 80.4,
      speechRateWpm: 118,
      pauseCount: 2,
      mispronouncedWordCount: 1,
      omissionCount: 1,
      assessedAt: '2026-12-17T08:00:00Z',
      words: [
        {
          word: 'green',
          offsetMs: 1200,
          durationMs: 380,
          accuracyScore: 92,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'cities',
          offsetMs: 2650,
          durationMs: 420,
          accuracyScore: 71,
          errorType: 'None',
          phonemeIssues: [{ phoneme: 'z', accuracyScore: 28 }],
          suspectedMissingEnding: true,
        },
        {
          word: 'sustainable',
          offsetMs: 4100,
          durationMs: 550,
          accuracyScore: 44,
          errorType: 'Mispronunciation',
          phonemeIssues: [{ phoneme: 's', accuracyScore: 40 }],
          suspectedMissingEnding: false,
        },
        {
          word: 'planned',
          offsetMs: 0,
          durationMs: 0,
          accuracyScore: 0,
          errorType: 'Omission',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
      ],
    }

    render(<PronunciationAssessmentCard assessment={assessment} onSeekToMs={onSeekToMs} />)

    expect(screen.getByText('Phân tích phát âm (Azure Speech)')).toBeTruthy()
    expect(screen.getByText(/80\.4\/100/)).toBeTruthy()
    expect(screen.getByText(/118 WPM/)).toBeTruthy()
    expect(screen.getByText(/2 khoảng lặng/)).toBeTruthy()
    expect(screen.getByText('Độ chính xác (Accuracy)')).toBeTruthy()
    expect(screen.getByText('Độ trôi chảy (Fluency)')).toBeTruthy()
    expect(screen.getByText('Ngữ điệu (Prosody)')).toBeTruthy()
    expect(screen.getByText('Độ đầy đủ (Completeness)')).toBeTruthy()

    const citiesBtn = screen.getByRole('button', { name: /cities/i })
    expect(citiesBtn.textContent).toContain('-s/-ed?')
    expect(citiesBtn.textContent).toContain('0.5đ')
    fireEvent.click(citiesBtn)
    expect(onSeekToMs).toHaveBeenCalledWith(2650)

    const greenBtn = screen.getByRole('button', { name: /green/i })
    expect(greenBtn.textContent).toContain('1.0đ')

    const sustainableBtn = screen.getByRole('button', { name: /sustainable/i })
    expect(sustainableBtn.textContent).toContain('0đ')
    fireEvent.click(sustainableBtn)
    expect(onSeekToMs).toHaveBeenCalledWith(4100)

    // Yellow alert banner lists suspected missing-ending words + phoneme score + 0.5đ rule
    const alertStrip = screen.getByRole('status')
    expect(alertStrip.textContent).toMatch(/nghi thiếu âm cuối -s\/-es\/-ed/i)
    expect(alertStrip.textContent).toContain('cities')
    expect(alertStrip.textContent).toContain('/z/ 28')
    expect(alertStrip.textContent).toContain('0.5đ')

    // Omission word is non-clickable strikethrough chip with 0đ hint
    const plannedChip = screen.getByText('planned').closest('span[title]')
    expect(plannedChip?.className).toContain('line-through')
    expect(plannedChip?.textContent).toContain('0đ')
    expect(screen.getByText('≥70 (1.0đ)')).toBeTruthy()
    expect(screen.getByText('45–69 / -s,-ed (0.5đ)')).toBeTruthy()
    expect(screen.getByText('<45 / Lỗi nặng (0đ)')).toBeTruthy()
  })

  it('matches backend ClassifyClozeTargetWordStatus boundary thresholds in SCRIPTED mode', () => {
    const assessment: PronunciationAssessmentEvidence = {
      provider: 'azure_speech',
      assessmentMode: 'SCRIPTED',
      locale: 'en-US',
      accuracyScore: 68,
      fluencyScore: 75,
      prosodyScore: 72,
      completenessScore: 100,
      pronunciationScore: 71,
      speechRateWpm: 110,
      pauseCount: 0,
      mispronouncedWordCount: 2,
      omissionCount: 0,
      assessedAt: '2026-12-17T08:00:00Z',
      words: [
        {
          word: 'clear',
          offsetMs: 500,
          durationMs: 300,
          accuracyScore: 70,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'moderate',
          offsetMs: 1200,
          durationMs: 300,
          accuracyScore: 69,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'borderline',
          offsetMs: 1900,
          durationMs: 300,
          accuracyScore: 45,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'softmis',
          offsetMs: 2600,
          durationMs: 300,
          accuracyScore: 55,
          errorType: 'Mispronunciation',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'hardmis',
          offsetMs: 3300,
          durationMs: 300,
          accuracyScore: 54,
          errorType: 'Mispronunciation',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'unclear',
          offsetMs: 4000,
          durationMs: 300,
          accuracyScore: 44,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
      ],
    }

    render(<PronunciationAssessmentCard assessment={assessment} onSeekToMs={vi.fn()} />)

    expect(screen.getByRole('button', { name: /^clear/i }).textContent).toContain('1.0đ')
    expect(screen.getByRole('button', { name: /^moderate/i }).textContent).toContain('0.5đ')
    expect(screen.getByRole('button', { name: /^borderline/i }).textContent).toContain('0.5đ')
    expect(screen.getByRole('button', { name: /^softmis/i }).textContent).toContain('0.5đ')
    expect(screen.getByRole('button', { name: /^hardmis/i }).textContent).toContain('0đ')
    expect(screen.getByRole('button', { name: /^unclear/i }).textContent).toContain('0đ')
  })

  it('hides seek instructions and tooltips when onSeekToMs is not provided', () => {
    const assessment: PronunciationAssessmentEvidence = {
      provider: 'azure_speech',
      assessmentMode: 'UNSCRIPTED',
      locale: 'en-US',
      accuracyScore: 86,
      fluencyScore: 82,
      prosodyScore: 80,
      completenessScore: null,
      pronunciationScore: 83,
      speechRateWpm: 120,
      pauseCount: 1,
      mispronouncedWordCount: 0,
      omissionCount: 0,
      assessedAt: '2026-12-17T08:00:00Z',
      words: [
        {
          word: 'architecture',
          offsetMs: 1500,
          durationMs: 500,
          accuracyScore: 88,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
      ],
    }

    render(<PronunciationAssessmentCard assessment={assessment} />)

    expect(screen.queryByText(/bấm vào từ để tua sóng âm/i)).toBeNull()
    expect(screen.queryByRole('button', { name: /architecture/i })).toBeNull()
    const chip = screen.getByText('architecture').closest('span[title]')
    expect(chip?.getAttribute('title')).not.toContain('Bấm để tua tới')
  })

  it('SlotGuidelinesBanner renders section and slot notes read-only and hides when empty', () => {
    const { container, rerender } = render(
      <SlotGuidelinesBanner
        sectionTitle="Part 1: Cloze"
        sectionScoringRuleNotes={null}
        sectionAuthoringGuidelineNotes={null}
      />,
    )
    expect(container.firstChild).toBeNull()

    rerender(
      <SlotGuidelinesBanner
        sectionTitle="Part 1: Cloze"
        sectionScoringRuleNotes="1.0 khi đọc đúng từ & rõ; 0.5 khi thiếu âm cuối -s/-es/-ed."
        sectionAuthoringGuidelineNotes="Difficulty mix: 3 easy, 4 average, 3 challenging."
        slotScoringRuleNotes="Chấm riêng 5 chỗ trống mục tiêu."
      />,
    )
    expect(screen.getByText(/Part 1: Cloze/)).toBeTruthy()
    expect(screen.getByText(/0\.5 khi thiếu âm cuối/)).toBeTruthy()
    expect(screen.getByText(/Difficulty mix: 3 easy/)).toBeTruthy()
    expect(screen.getByText(/Chấm riêng 5 chỗ trống mục tiêu/)).toBeTruthy()
  })

  it('mf04V4Archetypes uses clarified VoiceOnly wording for AUDIO_NATIVE_RUBRIC', () => {
    const meta = getArchetypeMeta('STIMULUS_MULTI_ORAL')
    expect(meta.kioskBehaviorSummary).toContain(
      'khóa chế độ Chỉ ghi âm (không sửa transcript) khi chấm Audio trực tiếp',
    )
  })

  it('buildDefaultEnglishRubric creates exact Part-specific PEN rubrics summing to 10.0', () => {
    const p1 = buildDefaultEnglishRubric('ORAL_CLOZE_READ_ALOUD')
    expect(p1.criteria).toHaveLength(2)
    expect(p1.criteria.reduce((s, c) => s + c.maxScore, 0)).toBeCloseTo(10, 5)
    expect(p1.criteria[0].maxScore).toBe(6)
    expect(p1.criteria[1].maxScore).toBe(4)

    const p2 = buildDefaultEnglishRubric('STIMULUS_MULTI_ORAL')
    expect(p2.criteria).toHaveLength(2)
    expect(p2.criteria.reduce((s, c) => s + c.maxScore, 0)).toBeCloseTo(10, 5)
    expect(p2.criteria[0].maxScore).toBe(7)
    expect(p2.criteria[1].maxScore).toBe(3)

    const p3 = buildDefaultEnglishRubric('TEXT_WRITING')
    expect(p3.criteria).toHaveLength(4)
    expect(p3.criteria.reduce((s, c) => s + c.maxScore, 0)).toBeCloseTo(10, 5)
    expect(p3.criteria.every((c) => c.maxScore === 2.5)).toBe(true)

    const p4 = buildDefaultEnglishRubric('AI_ROLEPLAY')
    expect(p4.criteria).toHaveLength(5)
    expect(p4.criteria.reduce((s, c) => s + c.maxScore, 0)).toBeCloseTo(10, 5)
    expect(p4.criteria.every((c) => c.maxScore === 2)).toBe(true)
  })

  it('scales scripted word point badges, legend, and missing-ending alert using maxWordPoints', () => {
    const assessment: PronunciationAssessmentEvidence = {
      provider: 'azure_speech',
      assessmentMode: 'SCRIPTED',
      locale: 'en-US',
      accuracyScore: 76,
      fluencyScore: 80,
      prosodyScore: null,
      completenessScore: 100,
      pronunciationScore: 78,
      speechRateWpm: 110,
      pauseCount: 0,
      mispronouncedWordCount: 1,
      omissionCount: 0,
      assessedAt: '2026-12-19T08:00:00Z',
      words: [
        {
          word: 'nature',
          offsetMs: 200,
          durationMs: 300,
          accuracyScore: 90,
          errorType: 'None',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
        {
          word: 'parks',
          offsetMs: 800,
          durationMs: 320,
          accuracyScore: 74,
          errorType: 'None',
          phonemeIssues: [{ phoneme: 's', accuracyScore: 30 }],
          suspectedMissingEnding: true,
        },
        {
          word: 'unclear',
          offsetMs: 1400,
          durationMs: 300,
          accuracyScore: 35,
          errorType: 'Mispronunciation',
          phonemeIssues: [],
          suspectedMissingEnding: false,
        },
      ],
    }

    render(
      <PronunciationAssessmentCard
        assessment={assessment}
        maxWordPoints={0.4}
        onSeekToMs={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: /^nature/i }).textContent).toContain('0.40đ')
    expect(screen.getByRole('button', { name: /^parks/i }).textContent).toContain('0.20đ')
    expect(screen.getByRole('button', { name: /^unclear/i }).textContent).toContain('0đ')
    expect(screen.getByRole('status').textContent).toContain('0.20đ')
    expect(screen.getByText(/≥70 \(0\.40đ\)/)).toBeTruthy()
  })
})
