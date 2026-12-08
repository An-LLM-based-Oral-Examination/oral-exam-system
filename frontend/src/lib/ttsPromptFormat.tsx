import type { ReactNode } from 'react'

/**
 * Hiển thị nội dung câu hỏi có cú pháp nhấn giọng TTS (`**từ khóa**` và `||` / `<short pause>`)
 * dưới dạng React elements thuần (không dùng `dangerouslySetInnerHTML`, an toàn XSS):
 * - `**từ khóa**` -> `<strong>từ khóa</strong>`
 * - `||` và `<short pause>` -> ẩn đi (thay bằng khoảng trắng đơn, giữ nguyên xuống dòng)
 */
export function renderTtsFormattedPrompt(content?: string | null): ReactNode {
  if (!content) return content ?? ''
  const normalized = content
    .replace(/[ \t]*<\s*short\s+pause\s*>[ \t]*/gi, ' ')
    .replace(/[ \t]*\|\|[ \t]*/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()

  if (!normalized.includes('**')) {
    return normalized
  }

  const parts = normalized.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-extrabold text-[#0A1F44]">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return part
  })
}
