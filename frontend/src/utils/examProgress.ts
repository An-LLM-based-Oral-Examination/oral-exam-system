export type AnswerState = 'saved' | 'draft' | 'missing'

export function examSummary(states: AnswerState[]) {
  const missing = states.flatMap((state, index) => state === 'missing' ? [index + 1] : [])
  const pending = states.filter(state => state === 'draft').length
  return [
    'Đã lưu ' + (states.length - missing.length - pending) + '/' + states.length + ' câu.',
    pending ? 'Chưa đồng bộ: ' + pending + ' câu.' : '',
    missing.length ? 'Chưa hoàn thành câu ' + missing.join(', ') + '.' : '',
    'Sau khi nộp, bạn không thể chỉnh sửa bài làm.',
  ].filter(Boolean).join(' ')
}

// Session storage survives reloads but never stores audio or access tokens.
export function readProgress<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem('exam-progress:' + key)
    return raw ? JSON.parse(raw) ?? fallback : fallback
  } catch { return fallback }
}

export function saveProgress(key: string, value: unknown) {
  try {
    if (value == null) sessionStorage.removeItem('exam-progress:' + key)
    else sessionStorage.setItem('exam-progress:' + key, JSON.stringify(value))
  } catch { /* The live room still works when storage is unavailable. */ }
}
