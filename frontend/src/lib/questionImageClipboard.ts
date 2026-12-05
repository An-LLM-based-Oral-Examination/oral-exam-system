import { useEffect, useRef, type ClipboardEvent as ReactClipboardEvent, type RefObject } from 'react'

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
}

function isEditableTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.isContentEditable) return true
  if (target.tagName === 'TEXTAREA') return true
  if (target.tagName === 'INPUT') {
    const inputType = (target as HTMLInputElement).type.toLowerCase()
    return ![
      'button',
      'checkbox',
      'file',
      'hidden',
      'image',
      'radio',
      'range',
      'reset',
      'submit',
    ].includes(inputType)
  }
  return false
}

function normalizePastedImageFile(file: File, fallbackMimeType?: string): File {
  const hasName = Boolean(file.name && file.name.trim().length > 0)
  const resolvedType = file.type || fallbackMimeType || 'image/png'
  if (hasName && file.type) {
    return file
  }
  const normalizedType = resolvedType.toLowerCase()
  const extension = EXTENSION_BY_MIME[normalizedType] ?? '.png'
  const resolvedName = hasName ? file.name : `pasted-image${extension}`
  return new File([file], resolvedName, {
    type: resolvedType,
    lastModified: file.lastModified || Date.now(),
  })
}

export function extractClipboardImageFile(
  event: Pick<ClipboardEvent | ReactClipboardEvent, 'clipboardData' | 'target'>,
): File | null {
  const clipboard = event.clipboardData
  if (!clipboard) return null

  const plainText = typeof clipboard.getData === 'function' ? clipboard.getData('text/plain') : ''
  if (plainText.trim().length > 0 && isEditableTextTarget(event.target)) {
    return null
  }

  if (clipboard.items && clipboard.items.length > 0) {
    for (let index = 0; index < clipboard.items.length; index += 1) {
      const item = clipboard.items[index]
      if (item && item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          return normalizePastedImageFile(file, item.type)
        }
      }
    }
  }

  if (clipboard.files && clipboard.files.length > 0) {
    for (let index = 0; index < clipboard.files.length; index += 1) {
      const file = clipboard.files[index]
      if (file && file.type.toLowerCase().startsWith('image/')) {
        return normalizePastedImageFile(file, file.type)
      }
    }
  }

  return null
}

function isTopmostActiveScope(container: HTMLElement): boolean {
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'))
  const ownDialog = container.closest<HTMLElement>('[role="dialog"]')
  if (ownDialog) {
    return dialogs.length > 0 && dialogs[dialogs.length - 1] === ownDialog
  }
  return dialogs.length === 0
}

export function useDocumentImagePaste(
  enabled: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onImageFile: (file: File) => void,
) {
  const callbackRef = useRef(onImageFile)
  useEffect(() => {
    callbackRef.current = onImageFile
  })

  useEffect(() => {
    if (!enabled) return
    const handleDocumentPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented) return
      const container = containerRef.current
      if (!container || !isTopmostActiveScope(container)) return
      const file = extractClipboardImageFile(event)
      if (!file) return
      event.preventDefault()
      callbackRef.current(file)
    }
    document.addEventListener('paste', handleDocumentPaste)
    return () => {
      document.removeEventListener('paste', handleDocumentPaste)
    }
  }, [enabled, containerRef])
}
