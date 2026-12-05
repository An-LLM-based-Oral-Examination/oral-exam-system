import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

export const CHUNK_RELOAD_STORAGE_KEY = 'oralexam:chunk-reload-attempted'

export function handleVitePreloadError(event: Event): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false
  }
  try {
    if (window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY) === '1') {
      return false
    }
    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, '1')
  } catch {
    return false
  }
  event.preventDefault()
  window.location.reload()
  return true
}

window.addEventListener('vite:preloadError', handleVitePreloadError)

const rootElement = document.getElementById('root')
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}
