import { useEffect, useState } from 'react'
import { normalizeMicrophoneLevel, readMicrophoneLevel } from '@/utils/microphoneDiagnostics'

// Web Speech owns its input stream, so sample the microphone separately while it is listening.
export function useLiveMicrophoneLevel(enabled: boolean) {
  const [level, setLevel] = useState<number | null>(null)

  useEffect(() => {
    const AudioContextConstructor = window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!enabled || !AudioContextConstructor || !navigator.mediaDevices?.getUserMedia) return

    let stopped = false
    let stream: MediaStream | undefined
    let context: AudioContext | undefined
    let timer: number | undefined

    const release = () => {
      window.clearInterval(timer)
      timer = undefined
      stream?.getTracks().forEach((track) => track.stop())
      stream = undefined
      if (context) void context.close().catch(() => {})
      context = undefined
    }

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        })
        if (stopped) {
          release()
          return
        }

        const audioContext = new AudioContextConstructor()
        context = audioContext
        if (audioContext.state === 'suspended') await audioContext.resume()
        if (stopped) return

        const analyser = audioContext.createAnalyser()
        analyser.fftSize = 2048
        audioContext.createMediaStreamSource(stream).connect(analyser)
        const samples = new Uint8Array(analyser.fftSize)
        const sampleLevel = () => {
          analyser.getByteTimeDomainData(samples)
          setLevel(normalizeMicrophoneLevel(readMicrophoneLevel(samples)))
        }
        sampleLevel()
        timer = window.setInterval(sampleLevel, 80)
      } catch {
        release()
      }
    }

    void start()
    return () => {
      stopped = true
      release()
    }
  }, [enabled])

  return enabled ? level : null
}
