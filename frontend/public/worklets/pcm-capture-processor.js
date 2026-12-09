/**
 * AudioWorkletProcessor thu âm micro mono và resample tuyến tính về 16kHz Int16 PCM (~100ms/chunk)
 * phục vụ luồng phỏng vấn thời gian thực Gemini 3.8 Live (audio-only, Zero-R2).
 */
const TARGET_SAMPLE_RATE = 16000
const CHUNK_SAMPLES = 1600 // 100ms @ 16kHz

class PcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this._muted = false
    this._outBuffer = new Int16Array(CHUNK_SAMPLES)
    this._outIndex = 0
    this._rmsSumSq = 0
    this._rmsCount = 0
    this._ratio = sampleRate / TARGET_SAMPLE_RATE
    this._phase = 0
    this._prevSample = 0
    this._hasPrevSample = false
    this._mutedQuantaCounter = 0
    this._mutedLevelEveryQuanta = Math.max(1, Math.round(sampleRate / 1280))

    this.port.onmessage = (event) => {
      const data = event.data
      if (data && data.type === 'set-muted') {
        this._muted = Boolean(data.muted)
        if (this._muted) {
          this._outIndex = 0
          this._rmsSumSq = 0
          this._rmsCount = 0
        }
      }
    }
  }

  _pushTargetSample(sample) {
    const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample
    this._rmsSumSq += clamped * clamped
    this._rmsCount += 1
    this._outBuffer[this._outIndex++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)

    if (this._outIndex >= CHUNK_SAMPLES) {
      const chunk = this._outBuffer
      const rms = this._rmsCount > 0 ? Math.sqrt(this._rmsSumSq / this._rmsCount) : 0
      this._outBuffer = new Int16Array(CHUNK_SAMPLES)
      this._outIndex = 0
      this._rmsSumSq = 0
      this._rmsCount = 0
      this.port.postMessage(
        {
          type: 'pcm-chunk',
          buffer: chunk.buffer,
          rms: Math.min(1, rms),
        },
        [chunk.buffer],
      )
    }
  }

  process(inputs) {
    const inputChannel = inputs[0] && inputs[0][0]
    if (!inputChannel || inputChannel.length === 0) {
      return true
    }

    if (this._muted) {
      this._mutedQuantaCounter += 1
      if (this._mutedQuantaCounter >= this._mutedLevelEveryQuanta) {
        this._mutedQuantaCounter = 0
        this.port.postMessage({ type: 'level', rms: 0 })
      }
      this._prevSample = inputChannel[inputChannel.length - 1]
      this._hasPrevSample = true
      return true
    }

    if (Math.abs(this._ratio - 1) < 1e-6) {
      for (let i = 0; i < inputChannel.length; i += 1) {
        this._pushTargetSample(inputChannel[i])
      }
      this._prevSample = inputChannel[inputChannel.length - 1]
      this._hasPrevSample = true
      return true
    }

    const len = inputChannel.length
    let pos = this._phase

    while (pos < len) {
      const idx = Math.floor(pos)
      const frac = pos - idx
      let s0
      let s1
      if (idx < 0) {
        s0 = this._hasPrevSample ? this._prevSample : inputChannel[0]
        s1 = inputChannel[0]
      } else {
        s0 = inputChannel[idx]
        s1 = idx + 1 < len ? inputChannel[idx + 1] : s0
      }
      const interpolated = s0 + (s1 - s0) * frac
      this._pushTargetSample(interpolated)
      pos += this._ratio
    }

    this._phase = pos - len
    this._prevSample = inputChannel[len - 1]
    this._hasPrevSample = true
    return true
  }
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor)
