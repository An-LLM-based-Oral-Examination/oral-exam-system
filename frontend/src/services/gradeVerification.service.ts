import axios from 'axios'
import { apiClient, ensureFreshAccessToken } from '@/services/api.client'

export interface VerifiedStudentScoreSummary {
  seatNumber: number
  studentCode: string
  fullName: string
  finalScore: number | null
  isLocked: boolean
}

export type GradeCertificateVerificationStatus = 'VALID' | 'TAMPERED' | 'SUPERSEDED'

export interface GradeCertificateVerification {
  status: GradeCertificateVerificationStatus | string
  university: string
  digitalSignatureIssuer: string
  certificateHash: string
  certificateThumbprint: string | null
  certificateSignedAt: string | null
  isTampered: boolean
  supersededByCertificateHash?: string | null
  supersededAtUtc?: string | null
  shiftId: string
  shiftName: string
  roomLab: string
  sessionTitle: string
  courseCode: string
  courseName: string
  semesterCode: string
  examDate: string
  shiftStartTime: string
  shiftEndTime: string
  proctorName: string
  totalStudents: number
  lockedTicketsCount: number
  isFullyLocked: boolean
  isPiiRedacted?: boolean
  verifiedAtUtc: string
  studentScores: VerifiedStudentScoreSummary[]
}

export class GradeVerificationError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'GradeVerificationError'
    this.status = status
  }
}

const SHA256_HEX_REGEX = /^[0-9a-fA-F]{64}$/

export function isValidCertificateHash(value: string): boolean {
  return SHA256_HEX_REGEX.test(value.trim())
}

export async function verifyGradeCertificate(
  certificateHash: string,
  signal?: AbortSignal,
): Promise<GradeCertificateVerification> {
  const normalized = certificateHash.trim().toLowerCase()
  if (!isValidCertificateHash(normalized)) {
    throw new GradeVerificationError(
      'Mã chứng thư số SHA-256 phải gồm đúng 64 ký tự thập lục phân (0–9, a–f).',
      400,
    )
  }

  await ensureFreshAccessToken(30)

  let rawData: unknown
  try {
    const response = await apiClient.get<unknown>(
      `/verification/grades/${encodeURIComponent(normalized)}`,
      {
        signal,
        headers: { Accept: 'application/json' },
        suppressNetworkToast: true,
        _silentAuthFailure: true,
      },
    )
    rawData = response.data
  } catch (error: unknown) {
    if (
      axios.isCancel(error) ||
      (error instanceof Error && (error.name === 'CanceledError' || error.name === 'AbortError')) ||
      (typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: unknown }).code === 'ERR_CANCELED')
    ) {
      throw error
    }

    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'ERR_NETWORK'
    ) {
      throw error
    }

    if (typeof error === 'object' && error !== null && 'status' in error) {
      const problem = error as { status?: unknown; detail?: unknown; title?: unknown }
      const status = typeof problem.status === 'number' ? problem.status : 500
      if (status === 429) {
        throw new GradeVerificationError(
          'Bạn đang tra cứu quá nhanh. Vui lòng đợi ít phút rồi thử lại.',
          429,
        )
      }
      const detail =
        (typeof problem.detail === 'string' && problem.detail.trim()) ||
        (typeof problem.title === 'string' && problem.title.trim()) ||
        'Chứng thư bảng điểm không hợp lệ hoặc không tồn tại trên hệ thống.'
      throw new GradeVerificationError(detail, status)
    }

    throw error
  }

  const payload =
    typeof rawData === 'object' && rawData !== null && !Array.isArray(rawData)
      ? (rawData as Record<string, unknown>)
      : null

  if (!payload) {
    throw new GradeVerificationError('Phản hồi xác thực từ máy chủ không hợp lệ.', 500)
  }

  const rawScores = Array.isArray(payload.studentScores) ? payload.studentScores : []
  const studentScores: VerifiedStudentScoreSummary[] = rawScores.map((item) => {
    const row = (item ?? {}) as Record<string, unknown>
    return {
      seatNumber: typeof row.seatNumber === 'number' ? row.seatNumber : 0,
      studentCode: typeof row.studentCode === 'string' ? row.studentCode : '',
      fullName: typeof row.fullName === 'string' ? row.fullName : '',
      finalScore: typeof row.finalScore === 'number' ? row.finalScore : null,
      isLocked: row.isLocked === true,
    }
  })

  const supersededByCertificateHash =
    typeof payload.supersededByCertificateHash === 'string' &&
    payload.supersededByCertificateHash.trim()
      ? payload.supersededByCertificateHash.trim()
      : null
  const supersededAtUtc =
    typeof payload.supersededAtUtc === 'string' && payload.supersededAtUtc.trim()
      ? payload.supersededAtUtc.trim()
      : null

  return {
    status: typeof payload.status === 'string' && payload.status.trim() ? payload.status.trim() : 'VALID',
    university: typeof payload.university === 'string' ? payload.university : '',
    digitalSignatureIssuer:
      typeof payload.digitalSignatureIssuer === 'string' ? payload.digitalSignatureIssuer : '',
    certificateHash: typeof payload.certificateHash === 'string' ? payload.certificateHash : normalized,
    certificateThumbprint:
      typeof payload.certificateThumbprint === 'string' ? payload.certificateThumbprint : null,
    certificateSignedAt:
      typeof payload.certificateSignedAt === 'string' ? payload.certificateSignedAt : null,
    isTampered: payload.isTampered === true,
    supersededByCertificateHash,
    supersededAtUtc,
    shiftId: typeof payload.shiftId === 'string' ? payload.shiftId : '',
    shiftName: typeof payload.shiftName === 'string' ? payload.shiftName : '',
    roomLab: typeof payload.roomLab === 'string' ? payload.roomLab : '',
    sessionTitle: typeof payload.sessionTitle === 'string' ? payload.sessionTitle : '',
    courseCode: typeof payload.courseCode === 'string' ? payload.courseCode : '',
    courseName: typeof payload.courseName === 'string' ? payload.courseName : '',
    semesterCode: typeof payload.semesterCode === 'string' ? payload.semesterCode : '',
    examDate: typeof payload.examDate === 'string' ? payload.examDate : '',
    shiftStartTime: typeof payload.shiftStartTime === 'string' ? payload.shiftStartTime : '',
    shiftEndTime: typeof payload.shiftEndTime === 'string' ? payload.shiftEndTime : '',
    proctorName: typeof payload.proctorName === 'string' ? payload.proctorName : '',
    totalStudents: typeof payload.totalStudents === 'number' ? payload.totalStudents : studentScores.length,
    lockedTicketsCount:
      typeof payload.lockedTicketsCount === 'number' ? payload.lockedTicketsCount : 0,
    isFullyLocked: payload.isFullyLocked === true,
    isPiiRedacted: payload.isPiiRedacted === true,
    verifiedAtUtc: typeof payload.verifiedAtUtc === 'string' ? payload.verifiedAtUtc : '',
    studentScores,
  }
}
