import apiClient from './api.client'

export async function advancePart(kind: 'mock' | 'class', id: string, number: number) {
  const path = kind === 'mock' ? 'mock-exams/sessions' : 'student/in-class-shifts'
  const { data } = await retryUpload(() => apiClient.post<{ remainingSeconds: number }>(
    `/${path}/${id}/parts/${number}/advance`,
  ))
  if (!Number.isInteger(data.remainingSeconds) || data.remainingSeconds <= 0) {
    throw new Error('Chưa xác nhận được thời gian phần tiếp theo.')
  }
  return data.remainingSeconds
}

export function partWarning(completed: number, total: number) {
  return `Đã trả lời ${completed}/${total} câu trong phần này. Bạn không thể quay lại. Thời gian còn dư sẽ không được cộng sang phần tiếp theo.`
}

// Only transport failures are retryable. Never retry validation or authorization errors.
export async function retryUpload<T>(send: () => Promise<T>) {
  try {
    return await send()
  } catch (error) {
    const failure = error as { status?: number; response?: { status?: number } } | null
    const status = failure?.response?.status ?? failure?.status
    if (status && status < 500) throw error
    await new Promise(resolve => window.setTimeout(resolve, 350))
    return send()
  }
}
