import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { renderTtsFormattedPrompt } from '../ttsPromptFormat'

describe('renderTtsFormattedPrompt', () => {
  it('renders **keyword** as <strong> and strips || and <short pause> cleanly without raw markers', () => {
    render(
      <p data-testid="prompt">
        {renderTtsFormattedPrompt(
          'Phân biệt **Transient** || và <short pause> **Scoped** trong ASP.NET Core.',
        )}
      </p>,
    )

    const paragraph = screen.getByTestId('prompt')
    expect(paragraph.textContent).toBe('Phân biệt Transient và Scoped trong ASP.NET Core.')
    expect(paragraph.textContent).not.toContain('**')
    expect(paragraph.textContent).not.toContain('||')
    expect(paragraph.textContent).not.toContain('short pause')

    const strongs = paragraph.querySelectorAll('strong')
    expect(strongs).toHaveLength(2)
    expect(strongs[0]?.textContent).toBe('Transient')
    expect(strongs[1]?.textContent).toBe('Scoped')
  })

  it('preserves line breaks and does not interpret HTML tags as raw DOM', () => {
    render(
      <p data-testid="prompt-safe">
        {renderTtsFormattedPrompt('Line 1 <script>alert(1)</script>\nLine 2 **safe**')}
      </p>,
    )

    const paragraph = screen.getByTestId('prompt-safe')
    expect(paragraph.querySelector('script')).toBeNull()
    expect(paragraph.textContent).toContain('<script>alert(1)</script>')
    expect(paragraph.textContent).toContain('\nLine 2 safe')
    expect(paragraph.querySelector('strong')?.textContent).toBe('safe')
  })
})
