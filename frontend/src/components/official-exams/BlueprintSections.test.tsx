import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { OfficialBlueprintDto } from '@/types/mf04V3.types'
import { BlueprintSections } from './BlueprintSections'

afterEach(cleanup)

function preview(notes: string[], guidelines: string[] = []) {
  const blueprint = {
    sections: [{
      id: 'sec', title: 'Speaking', scoringRuleNotes: 'Chung',
      authoringGuidelineNotes: 'Soạn chung',
      slots: notes.map((scoringRuleNotes, i) => ({
        authoringGuidelineNotes: guidelines[i],
        id: String(i), globalOrderIndex: i + 1, maxPoints: 5, scoringRuleNotes,
      })),
    }],
  } as unknown as OfficialBlueprintDto
  render(<BlueprintSections blueprint={blueprint} />)
}

it('hides the shared guideline when every question has its own', () => {
  preview(['', ''], ['Riêng A', 'Riêng B'])
  expect(screen.queryByText('Soạn chung')).toBeNull()
  expect(screen.getByText('Riêng A')).toBeInTheDocument()
  expect(screen.getByText('Riêng B')).toBeInTheDocument()
})

it('keeps the shared guideline if one question has only whitespace', () => {
  preview(['A', 'B'], ['Riêng A', '  '])
  expect(screen.getByText('Soạn chung')).toBeInTheDocument()
})

it('hides common scoring when all questions have their own rules', () => {
  preview(['A', 'B'])
  expect(screen.queryByText('Chung')).toBeNull()
  expect(screen.getByText('A')).toBeInTheDocument()
})

it('shows shared scoring only on questions without overrides in mixed sections', () => {
  preview(['A', ''])
  const rows = screen.getAllByRole('listitem')
  expect(within(rows[1]).getByText('Chung')).toBeInTheDocument()
  expect(screen.getAllByText('Chung')).toHaveLength(1)
})

it('shows common scoring once when no question overrides it', () => {
  preview(['', ''])
  expect(screen.getByText('Chung').closest('li')).toBeNull()
})
