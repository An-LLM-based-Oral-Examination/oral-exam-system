import { sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'
import type {
  KioskMediaPreCacheItemDto,
  KioskWorkstationTicket,
} from '@/types/kiosk.types'

export interface KioskMediaDescriptor {
  objectKey: string
  downloadUrl: string
  questionId: string
  questionItemId: string | null
  mediaKind: KioskMediaPreCacheItemDto['mediaKind']
  expiresAt: string | null
}

export interface KioskMediaPreloadSummary {
  total: number
  loaded: number
  failedKeys: string[]
  urlByObjectKey: Record<string, string>
}

export interface KioskMediaPreloadOptions {
  signal?: AbortSignal
  force?: boolean
}

interface CachedMediaRecord {
  objectKey: string
  blobUrl: string
  isOwnedObjectUrl: boolean
  blob: Blob | null
  cachedAtMs: number
}

function normalizePreloadOptions(
  signalOrOptions?: AbortSignal | KioskMediaPreloadOptions,
): KioskMediaPreloadOptions {
  if (!signalOrOptions) return {}
  if (typeof AbortSignal !== 'undefined' && signalOrOptions instanceof AbortSignal) {
    return { signal: signalOrOptions }
  }
  return signalOrOptions as KioskMediaPreloadOptions
}

/**
 * Gom toàn bộ danh sách file Audio private (Stimulus + TTS câu con) cần tải trước ở Lobby.
 * Ưu tiên danh sách `mediaPreCache` từ BE và tự bổ sung từ trường presigned URL trên từng câu hỏi nếu thiếu.
 * Chặn tuyệt đối mọi URL không đạt `sanitizeSafeMediaUrl(..., { allowBlob: false })`.
 */
export function collectTicketMediaDescriptors(
  ticket: KioskWorkstationTicket | null | undefined,
): KioskMediaDescriptor[] {
  if (!ticket) return []
  const byKey = new Map<string, KioskMediaDescriptor>()

  const pushItem = (descriptor: KioskMediaDescriptor) => {
    const key = descriptor.objectKey.trim()
    const safeUrl = sanitizeSafeMediaUrl(descriptor.downloadUrl, { allowBlob: false })
    if (!key || !safeUrl) return
    if (!byKey.has(key)) {
      byKey.set(key, {
        ...descriptor,
        objectKey: key,
        downloadUrl: safeUrl,
      })
    }
  }

  for (const item of ticket.mediaPreCache ?? []) {
    pushItem({
      objectKey: item.objectKey,
      downloadUrl: item.downloadUrl,
      questionId: item.questionId,
      questionItemId: item.questionItemId ?? null,
      mediaKind: item.mediaKind,
      expiresAt: item.expiresAt ?? null,
    })
  }

  for (const question of ticket.questions ?? []) {
    if (question.audioObjectKey && question.audioPresignedUrl) {
      pushItem({
        objectKey: question.audioObjectKey,
        downloadUrl: question.audioPresignedUrl,
        questionId: question.questionId,
        questionItemId: null,
        mediaKind: 'STIMULUS_AUDIO',
        expiresAt: question.audioPresignedExpiresAt ?? null,
      })
    }
    for (const subItem of question.items ?? []) {
      if (subItem.promptTtsAudioKey && subItem.promptTtsPresignedUrl) {
        pushItem({
          objectKey: subItem.promptTtsAudioKey,
          downloadUrl: subItem.promptTtsPresignedUrl,
          questionId: question.questionId,
          questionItemId: subItem.id,
          mediaKind: 'ITEM_TTS_AUDIO',
          expiresAt: subItem.promptTtsPresignedExpiresAt ?? null,
        })
      }
    }
  }

  return Array.from(byKey.values())
}

export function descriptorsFromMediaPreCache(
  items: KioskMediaPreCacheItemDto[],
): KioskMediaDescriptor[] {
  const byKey = new Map<string, KioskMediaDescriptor>()
  for (const item of items) {
    const key = item.objectKey.trim()
    const safeUrl = sanitizeSafeMediaUrl(item.downloadUrl, { allowBlob: false })
    if (!key || !safeUrl || byKey.has(key)) continue
    byKey.set(key, {
      objectKey: key,
      downloadUrl: safeUrl,
      questionId: item.questionId,
      questionItemId: item.questionItemId ?? null,
      mediaKind: item.mediaKind,
      expiresAt: item.expiresAt ?? null,
    })
  }
  return Array.from(byKey.values())
}

/**
 * Bộ nhớ đệm Blob → ObjectURL cục bộ cho Audio đề thi MF-04 v4.1.
 * Tránh hết hạn Presigned GET URL (TTL 5p) và tránh buffering khi Wi-Fi phòng thi chập chờn.
 * Tự động gọi URL.revokeObjectURL cho mọi đối tượng đã tạo khi evict, khóa vé, unmount hoặc nộp bài.
 */
export class KioskMediaCache {
  private readonly entries = new Map<string, CachedMediaRecord>()
  private readonly inFlight = new Map<string, Promise<string | null>>()

  getObjectUrl(objectKey: string | null | undefined): string | null {
    const normalized = objectKey?.trim()
    if (!normalized) return null
    return this.entries.get(normalized)?.blobUrl ?? null
  }

  has(objectKey: string | null | undefined): boolean {
    const normalized = objectKey?.trim()
    if (!normalized) return false
    return this.entries.has(normalized)
  }

  snapshotUrlMap(): Record<string, string> {
    const map: Record<string, string> = {}
    for (const [key, entry] of this.entries.entries()) {
      map[key] = entry.blobUrl
    }
    return map
  }

  evictKeys(objectKeys: readonly string[]): void {
    const canRevoke = typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function'
    for (const rawKey of objectKeys) {
      const key = rawKey.trim()
      if (!key) continue
      const existing = this.entries.get(key)
      if (existing) {
        if (existing.isOwnedObjectUrl && canRevoke) {
          try {
            URL.revokeObjectURL(existing.blobUrl)
          } catch {
            // Bỏ qua lỗi thu hồi ObjectURL cũ.
          }
        }
        this.entries.delete(key)
      }
      this.inFlight.delete(key)
    }
  }

  async preloadOne(
    descriptor: KioskMediaDescriptor,
    signalOrOptions?: AbortSignal | KioskMediaPreloadOptions,
  ): Promise<string | null> {
    const { signal, force = false } = normalizePreloadOptions(signalOrOptions)
    const key = descriptor.objectKey.trim()
    const safeUrl = sanitizeSafeMediaUrl(descriptor.downloadUrl, { allowBlob: false })
    if (!key || !safeUrl) return null

    if (force) {
      this.evictKeys([key])
    } else {
      const existing = this.entries.get(key)
      if (existing) return existing.blobUrl

      const pending = this.inFlight.get(key)
      if (pending) return pending
    }

    let task: Promise<string | null> | null = null
    task = (async (): Promise<string | null> => {
      try {
        if (typeof fetch !== 'function') {
          return null
        }
        const response = await fetch(safeUrl, {
          method: 'GET',
          ...(signal ? { signal } : {}),
        })
        if (!response.ok) {
          return null
        }
        const blob = await response.blob()
        if (signal?.aborted) {
          return null
        }
        const canCreateObjectUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        const blobUrl = canCreateObjectUrl ? URL.createObjectURL(blob) : safeUrl
        const previous = this.entries.get(key)
        if (previous && previous.isOwnedObjectUrl && typeof URL !== 'undefined') {
          try {
            URL.revokeObjectURL(previous.blobUrl)
          } catch {
            // Bỏ qua lỗi giải phóng ObjectURL cũ.
          }
        }
        this.entries.set(key, {
          objectKey: key,
          blobUrl,
          isOwnedObjectUrl: canCreateObjectUrl,
          blob,
          cachedAtMs: Date.now(),
        })
        return blobUrl
      } catch {
        return null
      } finally {
        if (task && this.inFlight.get(key) === task) {
          this.inFlight.delete(key)
        }
      }
    })()

    this.inFlight.set(key, task)
    return task
  }

  async preloadDescriptors(
    descriptors: KioskMediaDescriptor[],
    signalOrOptions?: AbortSignal | KioskMediaPreloadOptions,
  ): Promise<KioskMediaPreloadSummary> {
    const { signal, force = false } = normalizePreloadOptions(signalOrOptions)
    if (descriptors.length === 0) {
      return {
        total: 0,
        loaded: 0,
        failedKeys: [],
        urlByObjectKey: this.snapshotUrlMap(),
      }
    }

    if (force) {
      this.evictKeys(descriptors.map((item) => item.objectKey))
    }

    const failedKeys: string[] = []
    let loaded = 0

    await Promise.all(
      descriptors.map(async (descriptor) => {
        const resolved = await this.preloadOne(descriptor, { signal, force })
        if (resolved) {
          loaded += 1
        } else {
          failedKeys.push(descriptor.objectKey)
        }
      }),
    )

    return {
      total: descriptors.length,
      loaded,
      failedKeys,
      urlByObjectKey: this.snapshotUrlMap(),
    }
  }

  revokeAll(): void {
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const entry of this.entries.values()) {
        if (!entry.isOwnedObjectUrl) continue
        try {
          URL.revokeObjectURL(entry.blobUrl)
        } catch {
          // Bỏ qua lỗi thu hồi ObjectURL.
        }
      }
    }
    this.entries.clear()
    this.inFlight.clear()
  }
}
