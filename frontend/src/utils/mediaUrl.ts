export interface ResolvePublicAssetUrlOptions {
  /** Cho phép `blob:` URL cục bộ (mặc định tắt để chống scheme lạ). */
  allowBlob?: boolean
}

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Chuẩn hóa và kiểm tra whitelist đường dẫn tài nguyên công khai (`/uploads/...`, `http://`, `https://`).
 * Chặn tuyệt đối protocol-relative (`//`, `/\`), `data:` (kể cả SVG), `javascript:`, `vbscript:`, `file:` và `blob:` mặc định.
 */
export function resolvePublicAssetUrl(
  path?: string | null,
  options?: ResolvePublicAssetUrlOptions,
): string | null {
  const trimmed = path?.trim()
  if (!trimmed || hasControlChars(trimmed)) return null

  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return null
    }
    const apiBase = import.meta.env.VITE_API_BASE_URL
    if (typeof apiBase === 'string' && /^https?:\/\//i.test(apiBase)) {
      try {
        return `${new URL(apiBase).origin}${trimmed}`
      } catch {
        return trimmed
      }
    }
    return trimmed
  }

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return trimmed
      }
    } catch {
      return null
    }
    return null
  }

  if (options?.allowBlob === true && /^blob:/i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed)
      if (parsed.protocol === 'blob:') {
        return trimmed
      }
    } catch {
      return null
    }
  }

  return null
}
