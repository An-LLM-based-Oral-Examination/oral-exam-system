export interface MockSlot {
  slotId: string
  globalOrderIndex: number
  questionId: string
  questionTypeName: string
  questionTypeCode?: string
  archetypeCode: string
  maxPoints: number
  inputModality: 'TEXT' | 'VOICE'
  maxAudioPlays?: number | null
  allowNotepad: boolean
  keepStimulusVisible: boolean
  title: string
  content: string
  imageUrl?: string
  imageDescription?: string
  audioPreviewUrl?: string
  authoringConfigJson?: string
  items: { id: string; orderIndex: number; promptText: string }[]
  answers: {
    answerId: string
    questionItemId?: string | null
    status: string
    transcript?: string | null
  }[]
}

export interface MockSection {
  endsAtRemainingSeconds?: number | null
  sectionId: string
  title: string
  orderIndex: number
  durationMinutes: number
  slots: MockSlot[]
}

export interface MockSectionScore {
  sectionId: string
  sectionTitle: string
  maxPoints: number
  earnedPoints: number
  slots: {
    slotId: string
    slotOrder?: number
    archetypeCode?: string | null
    questionTypeName: string
    maxPoints: number
    earnedPoints: number
    rawScore10: number
    feedback?: string
    itemBreakdowns: {
      hasClozeAudio?: boolean
      answerId: string
      inputModality?: string
      questionItemId?: string | null
      promptText: string
      transcript?: string
      score: number
      feedback?: string
    }[]
  }[]
}
