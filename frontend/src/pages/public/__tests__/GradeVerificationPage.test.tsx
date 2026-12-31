import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AxiosHeaders, type AxiosResponse } from 'axios'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { AuthContext, type AuthContextType } from '@/context/auth-context'
import { GradeVerificationPage } from '@/pages/public/GradeVerificationPage'
import { apiClient } from '@/services/api.client'

const VALID_HASH = 'a'.repeat(64)

function buildOkResponse(data: unknown): AxiosResponse<unknown> {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: new AxiosHeaders({ 'content-type': 'application/json' }),
    config: { headers: new AxiosHeaders() },
  }
}

function LoginStateEcho() {
  const location = useLocation()
  const from = (location.state as { from?: { pathname?: string } } | null)?.from
  return <div data-testid="login-return-from">{from?.pathname ?? 'none'}</div>
}

describe('GradeVerificationPage (Public MF-04 QR PKI Verification)', () => {
  beforeEach(() => {
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  afterEach(() => {
    sessionStorage.clear()
    vi.restoreAllMocks()
  })

  it('auto-verifies a 64-char SHA-256 hash from route params and renders sealed scores', async () => {
    vi.spyOn(apiClient, 'get').mockResolvedValue(
      buildOkResponse({
        status: 'VALID',
        university: 'Trường Đại học FPT - Phân hiệu TP.HCM',
        digitalSignatureIssuer: 'FPTU Examination Board PAdES-B-B X.509 & SHA-256 Cryptographic Seal',
        certificateHash: VALID_HASH,
        certificateThumbprint: 'THUMB123456',
        certificateSignedAt: '2026-11-25T08:00:00Z',
        isTampered: false,
        shiftId: 'shift-1',
        shiftName: 'Ca 1 - 402',
        roomLab: '402',
        sessionTitle: 'ENT001 · FA26',
        courseCode: 'ENT001',
        courseName: 'Entrepreneurship',
        semesterCode: 'FA26',
        examDate: '2026-11-25',
        shiftStartTime: '2026-11-25T07:00:00Z',
        shiftEndTime: '2026-11-25T08:00:00Z',
        proctorName: 'Hoàng Đức Anh',
        totalStudents: 1,
        lockedTicketsCount: 1,
        isFullyLocked: true,
        verifiedAtUtc: '2026-11-25T08:10:00Z',
        studentScores: [
          {
            seatNumber: 1,
            studentCode: 'SE990001',
            fullName: 'Nguyễn Văn A',
            finalScore: 8.5,
            isLocked: true,
          },
        ],
      }),
    )

    render(
      <MemoryRouter initialEntries={[`/verify/grades/${VALID_HASH}`]}>
        <Routes>
          <Route path="/verify/grades/:certificateHash" element={<GradeVerificationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Xác thực thành công')).toBeInTheDocument()
    })
    expect(screen.getByText(/SE990001/)).toBeInTheDocument()
    expect(screen.getByText('8.50')).toBeInTheDocument()
    expect(screen.getByText('Hợp lệ')).toBeInTheDocument()
    expect(screen.getByText('Đã khóa')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Thông tin kỹ thuật'))
    expect(screen.getByText(/Dấu vân tay chứng thư: THUMB123456/)).toBeVisible()
    expect(screen.queryByText('VALID')).not.toBeInTheDocument()
    expect(screen.queryByText('LOCKED')).not.toBeInTheDocument()
    expect(screen.queryByText(/Thumbprint:/)).not.toBeInTheDocument()
  })

  it('links authenticated users back to their role portal instead of /login', () => {
    const authValue = {
      user: {
        id: 'eo-1',
        email: 'eo@fpt.edu.vn',
        fullName: 'Cán bộ Khảo thí',
        role: 'ExaminationOfficer',
      },
      isAuthenticated: true,
      isLoading: false,
    } as unknown as AuthContextType

    render(
      <AuthContext.Provider value={authValue}>
        <MemoryRouter initialEntries={['/verify/grades']}>
          <Routes>
            <Route path="/verify/grades" element={<GradeVerificationPage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>,
    )

    const backLink = screen.getByRole('link', { name: /Quay lại cổng làm việc/i })
    expect(backLink).toHaveAttribute('href', '/examination-officer/dashboard')
  })

  it('rejects invalid hash format inline without calling backend API', async () => {
    const getSpy = vi.spyOn(apiClient, 'get')
    const user = userEvent.setup()

    render(
      <MemoryRouter initialEntries={['/verify/grades']}>
        <Routes>
          <Route path="/verify/grades" element={<GradeVerificationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    const input = screen.getByLabelText(/Mã băm niêm phong SHA-256/i)
    await user.type(input, 'not-a-valid-hash')
    await user.click(screen.getByRole('button', { name: /Xác thực chứng thư/i }))

    expect(screen.getByRole('alert')).toHaveTextContent(/64 ký tự thập lục phân/)
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('renders clear error message on 404 or tampered certificate', async () => {
    vi.spyOn(apiClient, 'get').mockRejectedValue({
      status: 404,
      title: 'Chứng thư bảng điểm không hợp lệ hoặc không tồn tại.',
      detail: 'Không tìm thấy chứng thư bảng điểm hợp lệ.',
    })

    render(
      <MemoryRouter initialEntries={[`/verify/grades/${VALID_HASH}`]}>
        <Routes>
          <Route path="/verify/grades/:certificateHash" element={<GradeVerificationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/Không tìm thấy chứng thư bảng điểm hợp lệ/)
    })
  })

  it.each(['VALID', 'TAMPERED'])('protects private grades and preserves the login return path for %s', async (status) => {
    const user = userEvent.setup()
    vi.spyOn(apiClient, 'get').mockResolvedValue(
      buildOkResponse({
        status,
        university: 'Trường Đại học FPT - Phân hiệu TP.HCM',
        digitalSignatureIssuer: 'FPTU Examination Board SHA-256 Cryptographic Seal',
        certificateHash: VALID_HASH,
        certificateThumbprint: null,
        certificateSignedAt: '2026-11-25T08:00:00Z',
        isTampered: status === 'TAMPERED',
        shiftId: 'shift-1',
        shiftName: 'Ca 1 - Phòng 402',
        roomLab: 'Phòng 402',
        sessionTitle: 'ENT001 · FA26',
        courseCode: 'ENT001',
        courseName: 'Entrepreneurship',
        semesterCode: 'FA26',
        examDate: '2026-11-25',
        shiftStartTime: '2026-11-25T16:25:00Z',
        shiftEndTime: '2026-11-25T17:25:00Z',
        proctorName: '',
        totalStudents: 24,
        lockedTicketsCount: status === 'VALID' ? 24 : 23,
        isFullyLocked: status === 'VALID',
        isPiiRedacted: true,
        verifiedAtUtc: '2026-11-25T08:10:00Z',
        studentScores: [],
      }),
    )

    render(
      <MemoryRouter initialEntries={[`/verify/grades/${VALID_HASH}`]}>
        <Routes>
          <Route path="/verify/grades/:certificateHash" element={<GradeVerificationPage />} />
          <Route path="/login" element={<LoginStateEcho />} />
        </Routes>
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Đã ẩn thông tin cá nhân')).toBeInTheDocument()
    })
    expect(screen.getByText('Phòng 402')).toBeVisible()
    expect(screen.getByText('Ca 1')).toBeVisible()
    expect(screen.queryByText(/Giám thị/)).not.toBeInTheDocument()
    expect(screen.getByText('23:25 – 00:25 ngày 26/11/2026 (60 phút)')).toBeVisible()
    if (status === 'TAMPERED') {
      expect(screen.getByText('Cảnh báo dữ liệu bị thay đổi')).toBeVisible()
      expect(screen.queryByText(/Xác thực thành công|đã được xác thực toàn vẹn/i)).not.toBeInTheDocument()
      expect(screen.getByText(/23\/24 thí sinh · Chưa khóa đủ/)).toBeVisible()
    } else {
      expect(screen.getByText('Đã khóa điểm 24/24 thí sinh')).toBeVisible()
      await user.click(screen.getByText('Thông tin kỹ thuật'))
      await user.click(screen.getByRole('button', { name: 'Sao chép mã xác thực' }))
      expect(await navigator.clipboard.readText()).toBe(VALID_HASH)
    }
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    const loginLink = screen.getByRole('link', { name: /Đăng nhập để xem bảng điểm theo phân quyền/i })
    await user.click(loginLink)
    expect(await screen.findByTestId('login-return-from')).toHaveTextContent(
      `/verify/grades/${VALID_HASH}`,
    )
  })

  it('D3: renders Calm Academic Depth SUPERSEDED banner (not tampered error), shows supersededAtUtc, and links to latest certificate', async () => {
    const user = userEvent.setup()
    const OLD_HASH = 'b'.repeat(64)
    const LATEST_HASH = 'c'.repeat(64)

    const getSpy = vi.spyOn(apiClient, 'get').mockImplementation(async (url) => {
      if (url === `/verification/grades/${OLD_HASH}`) {
        return buildOkResponse({
          status: 'SUPERSEDED',
          university: 'Trường Đại học FPT - Phân hiệu TP.HCM',
          digitalSignatureIssuer: 'FPTU Examination Board SHA-256 Cryptographic Seal',
          certificateHash: OLD_HASH,
          certificateThumbprint: 'THUMB-OLD',
          certificateSignedAt: '2026-11-25T08:00:00Z',
          isTampered: false,
          supersededByCertificateHash: LATEST_HASH,
          supersededAtUtc: '2026-11-27T09:30:00Z',
          shiftId: 'shift-1',
          shiftName: 'Ca 1 - 402',
          roomLab: '402',
          sessionTitle: 'ENT001 · FA26',
          courseCode: 'ENT001',
          courseName: 'Entrepreneurship',
          semesterCode: 'FA26',
          examDate: '2026-11-25',
          shiftStartTime: '2026-11-25T07:00:00Z',
          shiftEndTime: '2026-11-25T08:00:00Z',
          proctorName: 'Hoàng Đức Anh',
          totalStudents: 1,
          lockedTicketsCount: 1,
          isFullyLocked: true,
          isPiiRedacted: false,
          verifiedAtUtc: '2026-11-28T10:00:00Z',
          studentScores: [
            {
              seatNumber: 1,
              studentCode: 'SE990001',
              fullName: 'Nguyễn Văn A',
              finalScore: 7.5,
              isLocked: true,
            },
          ],
        })
      }
      return buildOkResponse({
        status: 'VALID',
        university: 'Trường Đại học FPT - Phân hiệu TP.HCM',
        digitalSignatureIssuer: 'FPTU Examination Board SHA-256 Cryptographic Seal',
        certificateHash: LATEST_HASH,
        certificateThumbprint: 'THUMB-LATEST',
        certificateSignedAt: '2026-11-27T09:30:00Z',
        isTampered: false,
        supersededByCertificateHash: null,
        supersededAtUtc: null,
        shiftId: 'shift-1',
        shiftName: 'Ca 1 - 402',
        roomLab: '402',
        sessionTitle: 'ENT001 · FA26',
        courseCode: 'ENT001',
        courseName: 'Entrepreneurship',
        semesterCode: 'FA26',
        examDate: '2026-11-25',
        shiftStartTime: '2026-11-25T07:00:00Z',
        shiftEndTime: '2026-11-25T08:00:00Z',
        proctorName: 'Hoàng Đức Anh',
        totalStudents: 1,
        lockedTicketsCount: 1,
        isFullyLocked: true,
        isPiiRedacted: false,
        verifiedAtUtc: '2026-11-28T10:01:00Z',
        studentScores: [
          {
            seatNumber: 1,
            studentCode: 'SE990001',
            fullName: 'Nguyễn Văn A',
            finalScore: 8.5,
            isLocked: true,
          },
        ],
      })
    })

    render(
      <MemoryRouter initialEntries={[`/verify/grades/${OLD_HASH}`]}>
        <Routes>
          <Route path="/verify/grades/:certificateHash" element={<GradeVerificationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('Chứng thư cũ — Đã cập nhật sau phúc khảo'),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Cảnh báo dữ liệu bị thay đổi/)).not.toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByText('Đã thay thế')).toBeInTheDocument()
    expect(screen.queryByText('SUPERSEDED')).not.toBeInTheDocument()
    expect(
      screen.getByText(/Biên bản bản in gốc này được phát hành hợp lệ cho ca thi/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Cập nhật thay thế lúc:/i)).toBeInTheDocument()

    const latestLink = screen.getByRole('link', { name: /Xem chứng thư mới nhất/i })
    expect(latestLink).toHaveAttribute('href', `/verify/grades/${LATEST_HASH}`)

    await user.click(latestLink)

    await waitFor(() => {
      expect(screen.getByText('Xác thực thành công')).toBeInTheDocument()
    })
    expect(screen.getByText('8.50')).toBeInTheDocument()
    expect(getSpy).toHaveBeenCalledWith(
      `/verification/grades/${LATEST_HASH}`,
      expect.objectContaining({ headers: { Accept: 'application/json' } }),
    )
  })

  it('D3: renders SUPERSEDED cleanly without broken link when supersededByCertificateHash and supersededAtUtc are null', async () => {
    const OLD_HASH = 'd'.repeat(64)
    vi.spyOn(apiClient, 'get').mockResolvedValue(
      buildOkResponse({
        status: 'SUPERSEDED',
        university: 'Trường Đại học FPT - Phân hiệu TP.HCM',
        digitalSignatureIssuer: 'FPTU Examination Board SHA-256 Cryptographic Seal',
        certificateHash: OLD_HASH,
        certificateThumbprint: null,
        certificateSignedAt: '2026-11-25T08:00:00Z',
        isTampered: false,
        supersededByCertificateHash: null,
        supersededAtUtc: null,
        shiftId: 'shift-1',
        shiftName: 'Ca 1 - 402',
        roomLab: '402',
        sessionTitle: 'ENT001 · FA26',
        courseCode: 'ENT001',
        courseName: 'Entrepreneurship',
        semesterCode: 'FA26',
        examDate: '2026-11-25',
        shiftStartTime: '2026-11-25T07:00:00Z',
        shiftEndTime: '2026-11-25T08:00:00Z',
        proctorName: 'Hoàng Đức Anh',
        totalStudents: 24,
        lockedTicketsCount: 24,
        isFullyLocked: true,
        isPiiRedacted: true,
        verifiedAtUtc: '2026-11-28T10:00:00Z',
        studentScores: [],
      }),
    )

    render(
      <MemoryRouter initialEntries={[`/verify/grades/${OLD_HASH}`]}>
        <Routes>
          <Route path="/verify/grades/:certificateHash" element={<GradeVerificationPage />} />
        </Routes>
      </MemoryRouter>,
    )

    expect(
      await screen.findByText('Chứng thư cũ — Đã cập nhật sau phúc khảo'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Xem chứng thư mới nhất/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/Cập nhật thay thế lúc:/i)).not.toBeInTheDocument()
    expect(screen.getByText('Đã ẩn thông tin cá nhân')).toBeInTheDocument()
    expect(screen.queryByText(/đã được xác thực toàn vẹn/i)).not.toBeInTheDocument()
  })
})
