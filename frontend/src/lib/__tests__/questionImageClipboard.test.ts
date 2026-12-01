import { describe, expect, it } from 'vitest'
import { extractClipboardImageFile } from '../questionImageClipboard'

function createMockClipboardData(options: {
  plainText?: string
  items?: Array<{ kind: string; type: string; file: File | null }>
  files?: File[]
}) {
  const items = (options.items ?? []).map((entry) => ({
    kind: entry.kind,
    type: entry.type,
    getAsFile: () => entry.file,
  }))

  return {
    getData: (type: string) => (type === 'text/plain' ? (options.plainText ?? '') : ''),
    items,
    files: options.files ?? [],
  } as unknown as DataTransfer
}

describe('extractClipboardImageFile', () => {
  it('extracts PNG image from clipboardData.items when pasting into a textarea with empty plain text', () => {
    const textarea = document.createElement('textarea')
    const file = new File(['png-bytes'], 'snip.png', { type: 'image/png' })
    const clipboardData = createMockClipboardData({
      plainText: '',
      items: [{ kind: 'file', type: 'image/png', file }],
    })

    const result = extractClipboardImageFile({ clipboardData, target: textarea })
    expect(result).toBe(file)
  })

  it('normalizes empty filename on pasted image blob to pasted-image.<ext>', () => {
    const div = document.createElement('div')
    const namelessFile = new File(['webp-bytes'], '', { type: 'image/webp' })
    const clipboardData = createMockClipboardData({
      items: [{ kind: 'file', type: 'image/webp', file: namelessFile }],
    })

    const result = extractClipboardImageFile({ clipboardData, target: div })
    expect(result).not.toBeNull()
    expect(result?.name).toBe('pasted-image.webp')
    expect(result?.type).toBe('image/webp')
  })

  it('falls back to clipboardData.files when items list is empty', () => {
    const textarea = document.createElement('textarea')
    const file = new File(['jpg-bytes'], 'diagram.jpg', { type: 'image/jpeg' })
    const clipboardData = createMockClipboardData({
      files: [file],
    })

    const result = extractClipboardImageFile({ clipboardData, target: textarea })
    expect(result).toBe(file)
  })

  it('does not hijack text paste inside editable text inputs when clipboard has both plain text and preview image', () => {
    const textarea = document.createElement('textarea')
    const companionImage = new File(['excel-preview'], 'image.png', { type: 'image/png' })
    const clipboardData = createMockClipboardData({
      plainText: 'O(n log n)',
      items: [
        { kind: 'string', type: 'text/plain', file: null },
        { kind: 'file', type: 'image/png', file: companionImage },
      ],
    })

    expect(extractClipboardImageFile({ clipboardData, target: textarea })).toBeNull()
  })

  it('still extracts image when target is a non-text container even if plain text exists', () => {
    const section = document.createElement('section')
    const file = new File(['img'], 'chart.png', { type: 'image/png' })
    const clipboardData = createMockClipboardData({
      plainText: 'chart.png',
      items: [{ kind: 'file', type: 'image/png', file }],
    })

    expect(extractClipboardImageFile({ clipboardData, target: section })).toBe(file)
  })

  it('returns null for null clipboard or text-only paste', () => {
    const textarea = document.createElement('textarea')
    expect(extractClipboardImageFile({ clipboardData: null, target: textarea })).toBeNull()

    const textOnly = createMockClipboardData({
      plainText: 'Hello Big-O',
      items: [{ kind: 'string', type: 'text/plain', file: null }],
    })
    expect(extractClipboardImageFile({ clipboardData: textOnly, target: textarea })).toBeNull()
  })

  it('preserves item MIME type (e.g. image/gif) when getAsFile returns an empty file.type', () => {
    const section = document.createElement('section')
    const typelessGif = new File(['gif-bytes'], '', { type: '' })
    const clipboardData = createMockClipboardData({
      items: [{ kind: 'file', type: 'image/gif', file: typelessGif }],
    })

    const result = extractClipboardImageFile({ clipboardData, target: section })
    expect(result).not.toBeNull()
    expect(result?.type).toBe('image/gif')
    expect(result?.name).toBe('pasted-image.gif')
  })
})
