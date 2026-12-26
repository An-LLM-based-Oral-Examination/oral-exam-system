import { useCallback, useEffect, useState } from 'react'
import { HubConnectionState } from '@microsoft/signalr'
import type { PracticeAnswerDetail } from '@/types/practice.types'
import { createPracticeHubConnection } from '@/services/signalr.service'
import { ensureFreshAccessToken } from '@/services/api.client'
import { normalizePracticeAnswerDetail } from '@/services/practice.service'

export type PracticeHubStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'offline'

export interface PracticeGradingError {
  answerId: string
  message: string
}

const INITIAL_RETRY_DELAYS = [0, 2_000, 5_000]

function wait(delay: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, delay))
}

function isTransientSessionHubError(message: string): boolean {
  return /UNAUTHORIZED|AUTH_VERSION|PHIÊN ĐĂNG NHẬP|PHIÊN ĐÃ HẾT HIỆU LỰC|TOKEN|EXPIRED/i.test(
    message,
  )
}

function isPermanentHubSessionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '')
  if (!msg || isTransientSessionHubError(msg)) return false
  return /\b(NOT_FOUND|BAD_REQUEST)\b/i.test(msg) || /\bFORBIDDEN\s*:/i.test(msg)
}

export function useSignalR(
  sessionId: string | null,
  hubUrl: string = import.meta.env.VITE_SIGNALR_HUB_URL || '/hubs/practice',
) {
  const [status, setStatus] = useState<PracticeHubStatus>(sessionId ? 'connecting' : 'idle')
  const [gradingResults, setGradingResults] = useState<PracticeAnswerDetail[]>([])
  const [gradingErrors, setGradingErrors] = useState<PracticeGradingError[]>([])
  const [reconnectVersion, setReconnectVersion] = useState(0)

  const clearGradingResult = useCallback((answerId: string) => {
    setGradingResults((current) => current.filter((result) => result.answerId !== answerId))
    setGradingErrors((current) => current.filter((error) => error.answerId !== answerId))
  }, [])

  useEffect(() => {
    if (!sessionId) {
      const resetTimer = window.setTimeout(() => {
        setStatus('idle')
        setGradingResults([])
        setGradingErrors([])
      }, 0)
      return () => window.clearTimeout(resetTimer)
    }

    let disposed = false
    let isStarting = false
    let isJoiningGroup = false
    let restartTimer: number | undefined
    let rejoinTimer: number | undefined
    const connection = createPracticeHubConnection(
      hubUrl,
      () => ensureFreshAccessToken(90),
    )

    const resetTimer = window.setTimeout(() => {
      setStatus('connecting')
      setGradingResults([])
      setGradingErrors([])
    }, 0)

    connection.on('ReceiveGradingResult', (payload: unknown) => {
      let result: PracticeAnswerDetail
      try {
        result = normalizePracticeAnswerDetail(payload)
      } catch {
        setGradingErrors((current) => [
          ...current,
          {
            answerId: 'unknown',
            message: 'Backend trả về kết quả chấm không đúng định dạng.',
          },
        ])
        return
      }
      setGradingResults((current) => {
        const withoutDuplicate = current.filter((item) => item.answerId !== result.answerId)
        return [...withoutDuplicate, result]
      })
      setGradingErrors((current) => current.filter((item) => item.answerId !== result.answerId))
    })

    connection.on('ReceiveGradingError', (answerId: string, message: string) => {
      setGradingErrors((current) => [
        ...current.filter((item) => item.answerId !== answerId),
        { answerId, message },
      ])
    })

    connection.onreconnecting(() => {
      if (!disposed) setStatus('reconnecting')
    })

    const scheduleGroupRejoin = () => {
      if (disposed || rejoinTimer !== undefined) return
      rejoinTimer = window.setTimeout(() => {
        rejoinTimer = undefined
        void joinSessionGroup(true)
      }, 5_000)
    }

    let hasConnectedOnce = false

    const joinSessionGroup = async (isReconnect: boolean) => {
      if (disposed || isJoiningGroup || connection.state !== HubConnectionState.Connected) {
        return
      }

      isJoiningGroup = true
      try {
        await connection.invoke('JoinSession', sessionId)
        if (!disposed) {
          hasConnectedOnce = true
          setStatus('connected')
          if (isReconnect) setReconnectVersion((current) => current + 1)
        }
      } catch (joinError) {
        if (!disposed) {
          setStatus('offline')
          if (isPermanentHubSessionError(joinError)) {
            disposed = true
            setGradingErrors((current) => [
              ...current.filter((item) => item.answerId !== 'unknown'),
              {
                answerId: 'unknown',
                message: 'Phiên luyện tập không còn tồn tại hoặc đã hết hạn trên máy chủ. Vui lòng tạo phiên mới.',
              },
            ])
          } else {
            scheduleGroupRejoin()
          }
        }
      } finally {
        isJoiningGroup = false
      }
    }

    connection.onreconnected(() => {
      if (!disposed) void joinSessionGroup(true)
    })

    connection.onclose(() => {
      if (!disposed) {
        setStatus('offline')
        setReconnectVersion((current) => current + 1)
        scheduleConnectionRestart()
      }
    })

    const scheduleConnectionRestart = () => {
      if (disposed || restartTimer !== undefined) return
      void ensureFreshAccessToken(90)
        .then((token) => {
          if (disposed || restartTimer !== undefined) return
          if (!token) {
            setStatus('offline')
            return
          }
          restartTimer = window.setTimeout(() => {
            restartTimer = undefined
            if (!disposed) void startConnection()
          }, 10_000)
        })
        .catch(() => {
          if (!disposed) setStatus('offline')
        })
    }

    const startConnection = async () => {
      if (disposed || isStarting || connection.state !== HubConnectionState.Disconnected) return
      isStarting = true

      for (const delay of INITIAL_RETRY_DELAYS) {
        if (delay > 0) await wait(delay)
        if (disposed) {
          isStarting = false
          return
        }

        let connected = false
        try {
          await connection.start()
          connected = true
          if (disposed) {
            await connection.stop()
            isStarting = false
            return
          }
          await connection.invoke('JoinSession', sessionId)
          const wasPreviouslyConnected = hasConnectedOnce
          hasConnectedOnce = true
          setStatus('connected')
          if (wasPreviouslyConnected) {
            setReconnectVersion((current) => current + 1)
          }
          isStarting = false
          return
        } catch (startError) {
          if (connection.state !== HubConnectionState.Disconnected) {
            await connection.stop()
          }
          if (connected && isPermanentHubSessionError(startError)) {
            isStarting = false
            if (!disposed) {
              disposed = true
              setStatus('offline')
              setGradingErrors((current) => [
                ...current.filter((item) => item.answerId !== 'unknown'),
                {
                  answerId: 'unknown',
                  message: 'Phiên luyện tập không còn tồn tại hoặc đã hết hạn trên máy chủ. Vui lòng tạo phiên mới.',
                },
              ])
            }
            return
          }
        }
      }

      isStarting = false
      if (!disposed) {
        setStatus('offline')
        scheduleConnectionRestart()
      }
    }

    const handleSessionExpired = () => {
      disposed = true
      if (restartTimer !== undefined) {
        window.clearTimeout(restartTimer)
        restartTimer = undefined
      }
      if (rejoinTimer !== undefined) {
        window.clearTimeout(rejoinTimer)
        rejoinTimer = undefined
      }
      setStatus('offline')
      if (connection.state !== HubConnectionState.Disconnected) {
        void connection.stop().catch(() => undefined)
      }
    }
    window.addEventListener('auth:session-expired', handleSessionExpired)

    void startConnection()

    return () => {
      disposed = true
      window.removeEventListener('auth:session-expired', handleSessionExpired)
      window.clearTimeout(resetTimer)
      if (restartTimer !== undefined) window.clearTimeout(restartTimer)
      if (rejoinTimer !== undefined) window.clearTimeout(rejoinTimer)
      connection.off('ReceiveGradingResult')
      connection.off('ReceiveGradingError')

      const stopConnection = async () => {
        if (connection.state === HubConnectionState.Connected) {
          try {
            await connection.invoke('LeaveSession', sessionId)
          } catch {
            // Socket có thể đóng giữa lúc kiểm tra trạng thái và gọi LeaveSession.
          }
        }
        if (connection.state !== HubConnectionState.Disconnected) await connection.stop()
      }

      void stopConnection()
    }
  }, [hubUrl, sessionId])

  return {
    status,
    isConnected: status === 'connected',
    gradingResults,
    gradingErrors,
    reconnectVersion,
    clearGradingResult,
  }
}
