import { useCallback, useEffect, useState } from 'react'

type Take = { scope: string; key: string; blob: Blob; expires: number }
let database: Promise<IDBDatabase> | undefined

async function transaction(mode: IDBTransactionMode, apply: (store: IDBObjectStore) => void) {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('oral-word-drafts', 1)
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('takes', { keyPath: ['scope', 'key'] })
      store.createIndex('scope', 'scope')
      store.createIndex('expires', 'expires')
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => resolve(request.result)
  })
  const db = await database
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('takes', mode)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    apply(tx.objectStore('takes'))
  })
}

export function wordRecordingError(blob: Blob, stats?: { durationMs: number; peak: number | null }) {
  if (blob.size < 256 || (stats && stats.durationMs < 300)) return 'Hãy đọc một từ trong ít nhất 0,3 giây.'
  if (blob.size > 1048576) return 'Bản ghi vượt quá 1 MB. Hãy ghi lại một từ.'
  if (stats?.peak != null && stats.peak < 0.2) return 'Âm thanh quá nhỏ. Hãy nói gần micro hơn và ghi lại.'
  return ''
}

export function useWordDrafts(scope: string, enabled: boolean) {
  const [clips, setClips] = useState<Record<string, Blob>>({})
  const [warning, setWarning] = useState('')
  const [loaded, setLoaded] = useState('')
  const [failed, setFailed] = useState<Record<string, boolean>>({})
  const fail = useCallback(() => setWarning('Không thể lưu nháp trên thiết bị. Hãy đợi gửi thành công trước khi tải lại trang.'), [])
  useEffect(() => {
    if (!enabled || !scope) return
    let live = true
    const restored: Record<string, Blob> = {}
    void transaction('readwrite', store => {
      const expired = store.index('expires').openCursor(IDBKeyRange.upperBound(Date.now()))
      expired.onsuccess = () => {
        const cursor = expired.result
        if (cursor) { cursor.delete(); cursor.continue() }
      }
      const request = store.index('scope').getAll(scope)
      request.onsuccess = () => {
        for (const row of request.result as Take[]) {
          if (row.expires > Date.now()) restored[row.key] = row.blob
        }
      }
    }).catch(() => { if (live) fail() }).finally(() => {
      if (live) {
        setClips(restored)
        setLoaded(scope)
      }
    })
    return () => { live = false }
  }, [scope, enabled, fail])

  const save = useCallback((key: string, blob: Blob) => {
    setClips(old => ({ ...old, [key]: blob }))
    setFailed(old => ({ ...old, [key]: false }))
    void transaction('readwrite', store => {
      store.put({ scope, key, blob, expires: Date.now() + 4 * 3600_000 })
    }).catch(fail)
  }, [scope, fail])

  const remove = useCallback((key: string) => {
    setClips(old => {
      const next = { ...old }
      delete next[key]
      return next
    })
    setFailed(old => ({ ...old, [key]: false }))
    void transaction('readwrite', store => store.delete([scope, key])).catch(fail)
  }, [scope, fail])

  return { clips, warning, failed, save, remove, ready: !enabled || loaded === scope,
    markFailed: (key: string) => setFailed(old => ({ ...old, [key]: true })) }
}
