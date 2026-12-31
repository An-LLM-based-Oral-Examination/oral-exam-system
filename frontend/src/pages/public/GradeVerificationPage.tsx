import { formatViDateTime } from '@/lib/formatViDateTime'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  History,
  LoaderCircle,
  LockKeyhole,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { AuthContext } from '@/context/auth-context'
import { getRoleHomePath } from '@/routes/routeAccess'
import {
  GradeVerificationError,
  isValidCertificateHash,
  verifyGradeCertificate,
  type GradeCertificateVerification,
} from '@/services/gradeVerification.service'
import { ds } from '@/design/system'
import { toast } from '@/components/common/toastStore'
import { formatRoomLabLabel } from '@/components/examination-officer/eoFormatters'
import { NETWORK_ERROR_TOAST, userMessage } from '@/lib/userMessage'

const timeZone = 'Asia/Ho_Chi_Minh'

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : formatViDateTime(date, {
    timeZone, day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
}

function CertificateInfo({ result }: { result: GradeCertificateVerification }) {
  const start = new Date(result.shiftStartTime)
  const end = new Date(result.shiftEndTime)
  const day = new Intl.DateTimeFormat('vi-VN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' })
  const clock = new Intl.DateTimeFormat('vi-VN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const startDay = Number.isFinite(start.getTime()) ? day.format(start) : '—'
  const minutes = Math.round((end.getTime() - start.getTime()) / 60000)
  const schedule = minutes > 0
    ? `${clock.format(start)} – ${clock.format(end)}${day.format(end) === startDay ? '' : ' ngày ' + day.format(end)} (${minutes} phút)`
    : '—'
  const room = formatRoomLabLabel(result.roomLab)
  const suffix = ` - ${room}`
  const shiftName = result.shiftName?.trim()
  const fields = [
    ['Đơn vị phát hành', result.university],
    ['Kỳ thi', result.sessionTitle],
    ['Ca thi', result.roomLab && shiftName?.endsWith(suffix) ? shiftName.slice(0, -suffix.length) : shiftName],
    ['Phòng thi', room],
    ['Ngày thi', startDay],
    ['Khung giờ (giờ Việt Nam)', schedule],
    ['Thời điểm ký', formatDateTime(result.certificateSignedAt)],
    ['Thời điểm xác thực', formatDateTime(result.verifiedAtUtc)],
  ]
  if (!result.isPiiRedacted && result.proctorName?.trim()) fields.push(['Giám thị', result.proctorName])

  async function copyHash() {
    try {
      await navigator.clipboard.writeText(result.certificateHash)
      toast.success('Đã sao chép mã xác thực.')
    } catch {
      toast.warning('Không thể sao chép tự động. Vui lòng chọn mã và sao chép thủ công.')
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[#9EB7D2] bg-white p-5 text-sm text-[#0F2854] shadow-xs">
      <h3 className="text-base font-bold">Thông tin biên bản</h3>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs font-medium text-[#526D8F]">{label}</dt>
            <dd className="mt-0.5 font-semibold break-words">{value || '—'}</dd>
          </div>
        ))}
      </dl>
      <p className="flex items-center gap-2 font-semibold">
        {result.isFullyLocked ? <LockKeyhole className="size-4" aria-hidden="true" /> : <AlertTriangle className="size-4" aria-hidden="true" />}
        Đã khóa điểm {result.lockedTicketsCount}/{result.totalStudents} thí sinh{!result.isFullyLocked && result.totalStudents > 0 ? ' · Chưa khóa đủ' : ''}
      </p>
      <details className="space-y-2 border-t border-[#CBD8E6] pt-3">
        <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Thông tin kỹ thuật</summary>
        <p>Đơn vị ký số: {formatSignatureIssuer(result.digitalSignatureIssuer)}</p>
        {result.certificateThumbprint && (
          <p className="break-all">Dấu vân tay chứng thư: {result.certificateThumbprint}</p>
        )}
        <div className="flex items-center gap-2">
          Mã băm SHA-256
          <button type="button" aria-label="Sao chép mã xác thực" title="Sao chép mã xác thực"
            className="rounded-lg p-2 hover:bg-blue-50" onClick={copyHash}>
            <Copy className="size-4" aria-hidden="true" />
          </button>
        </div>
        <code className="block select-all break-all rounded-xl bg-[#F4FBFD] px-3 py-2 text-xs">{result.certificateHash}</code>
      </details>
    </section>
  )
}

function formatCertificateStatusLabel(status: string | null | undefined, isTampered: boolean): string {
  if (isTampered) return 'Bị thay đổi'
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'VALID') return 'Hợp lệ'
  if (normalized === 'SUPERSEDED') return 'Đã thay thế'
  if (normalized === 'TAMPERED') return 'Bị thay đổi'
  return 'Đã xác thực'
}

function formatSignatureIssuer(issuer: string | null | undefined): string {
  const trimmed = (issuer ?? '').trim()
  if (!trimmed) return '—'
  if (/FPTU Examination Board/i.test(trimmed)) {
    return trimmed.replace(/FPTU Examination Board/i, 'Hội đồng Khảo thí ĐH FPT · Niêm phong số').replace(/ Cryptographic Seal$/i, '')
  }
  return trimmed
}

export function GradeVerificationPage() {
  const { certificateHash: routeHash = '' } = useParams<{ certificateHash?: string }>()
  const location = useLocation()
  const navigate = useNavigate()
  const auth = useContext(AuthContext)
  const currentUser = auth?.user ?? null
  const [hashInput, setHashInput] = useState(routeHash)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<GradeCertificateVerification | null>(null)
  const verifyEpochRef = useRef(0)
  const abortControllerRef = useRef<AbortController | null>(null)

  const runVerification = useCallback(async (hash: string) => {
    abortControllerRef.current?.abort()
    const epoch = ++verifyEpochRef.current
    const trimmed = hash.trim()
    if (!trimmed) {
      setResult(null)
      setError('')
      setLoading(false)
      return
    }
    if (!isValidCertificateHash(trimmed)) {
      setResult(null)
      setError('Mã chứng thư số SHA-256 phải gồm đúng 64 ký tự thập lục phân (0–9, a–f).')
      setLoading(false)
      return
    }

    const controller = new AbortController()
    abortControllerRef.current = controller
    setLoading(true)
    setError('')
    setResult(null)
    try {
      const verified = await verifyGradeCertificate(trimmed, controller.signal)
      if (epoch !== verifyEpochRef.current || controller.signal.aborted) return
      setResult(verified)
    } catch (verifyError) {
      if (epoch !== verifyEpochRef.current || controller.signal.aborted) return
      setResult(null)
      if (verifyError instanceof GradeVerificationError) {
        setError(
          userMessage(
            verifyError.message,
            'Chứng thư bảng điểm không hợp lệ hoặc không tồn tại trên hệ thống.',
          ),
        )
      } else {
        toast.error(NETWORK_ERROR_TOAST)
      }
    } finally {
      if (epoch === verifyEpochRef.current && !controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setHashInput(routeHash)
      if (routeHash) {
        void runVerification(routeHash)
      } else {
        abortControllerRef.current?.abort()
        verifyEpochRef.current += 1
        setLoading(false)
        setResult(null)
        setError('')
      }
    }, 0)
    return () => {
      window.clearTimeout(timer)
      abortControllerRef.current?.abort()
      verifyEpochRef.current += 1
    }
  }, [routeHash, runVerification])

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmed = hashInput.trim().toLowerCase()
    if (!isValidCertificateHash(trimmed)) {
      abortControllerRef.current?.abort()
      verifyEpochRef.current += 1
      setLoading(false)
      setResult(null)
      setError('Mã chứng thư số SHA-256 phải gồm đúng 64 ký tự thập lục phân (0–9, a–f).')
      return
    }
    if (trimmed !== routeHash.trim().toLowerCase()) {
      navigate(`/verify/grades/${encodeURIComponent(trimmed)}`)
    } else {
      void runVerification(trimmed)
    }
  }

  const returnHref = currentUser ? getRoleHomePath(currentUser.role) : '/login'
  const returnLabel = currentUser ? 'Quay lại cổng làm việc' : 'Đăng nhập hệ thống'
  const normalizedResultStatus = (result?.status ?? '').trim().toUpperCase()
  const isResultTampered = Boolean(
    result && (result.isTampered || normalizedResultStatus === 'TAMPERED'),
  )
  const isResultSuperseded = Boolean(
    result && !isResultTampered && normalizedResultStatus === 'SUPERSEDED',
  )
  const latestCertificateHash = result?.supersededByCertificateHash?.trim() || null

  return (
    <div className="min-h-screen bg-[#EFF4F9] px-4 py-8 text-[#0F2854]">
      <div className="mx-auto max-w-4xl space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white px-6 py-5 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="grid size-11 place-items-center rounded-xl bg-[#0F2854] text-white">
              <ShieldCheck className="size-6" aria-hidden="true" />
            </div>
            <div>
              <p className="text-xs font-bold tracking-wider text-[#1C4D8D] uppercase">
                Xác thực chứng thư số PKI
              </p>
              <h1 className="text-xl font-extrabold text-[#0F2854]">
                Tra cứu tính toàn vẹn biên bản bảng điểm
              </h1>
            </div>
          </div>
          <Link
            to={returnHref}
            state={currentUser ? undefined : { from: location }}
            className={ds.outlineButton}
          >
            <ArrowLeft className="size-4" /> {returnLabel}
          </Link>
        </header>

        <section className="rounded-2xl border border-[#9EB7D2] bg-white p-6 shadow-xs">
          <form onSubmit={handleSubmit} className="space-y-3">
            <label htmlFor="certificate-hash-input" className="block text-sm font-bold text-[#0F2854]">
              Mã băm niêm phong SHA-256 (64 ký tự từ mã QR hoặc biên bản PDF)
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="certificate-hash-input"
                type="text"
                value={hashInput}
                onChange={(event) => setHashInput(event.target.value)}
                placeholder="Nhập mã SHA-256 gồm 64 ký tự thập lục phân..."
                className="flex-1 rounded-xl border border-[#4988C4] bg-white px-4 py-2.5 font-mono text-sm text-[#0F2854] placeholder:text-[#27476E] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/20 focus:outline-none"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={loading} className={ds.primaryButton}>
                {loading ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Search className="size-4" aria-hidden="true" />
                )}
                {loading ? 'Đang xác thực…' : 'Xác thực chứng thư'}
              </button>
            </div>
          </form>
        </section>

        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-center gap-3 rounded-2xl border border-[#9EB7D2] bg-white px-6 py-10 text-sm font-semibold text-[#1E3A5F] shadow-xs"
          >
            <LoaderCircle className="size-5 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            <span>Đang đối chiếu mã băm niêm phong và dữ liệu bảng điểm trên hệ thống…</span>
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-[#f3c2c8] bg-[#fdecec] px-5 py-4 text-sm font-semibold text-[#a43d4b]"
          >
            <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-bold">Xác thực không thành công</p>
              <p className="mt-1 font-medium">{error}</p>
            </div>
          </div>
        ) : null}

        {result ? (
          <section className="space-y-5">
            <div
              className={`rounded-2xl border px-6 py-5 ${
                isResultTampered
                  ? 'border-[#f3c2c8] bg-[#fdecec] text-[#a43d4b]'
                  : isResultSuperseded
                    ? 'border-[#F1CE87] bg-[#FFF8E7] text-[#0F2854]'
                    : 'border-[#b7e4cf] bg-[#effaf6] text-[#176f58]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3">
                  {isResultTampered ? (
                    <AlertTriangle className="size-7 shrink-0" aria-hidden="true" />
                  ) : isResultSuperseded ? (
                    <History className="size-7 shrink-0 text-[#885008]" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="size-7 shrink-0" aria-hidden="true" />
                  )}
                  <div>
                    <p
                      className={`text-xs font-bold tracking-wider uppercase ${
                        isResultSuperseded ? 'text-[#885008]' : ''
                      }`}
                    >
                      {isResultTampered
                        ? 'Cảnh báo dữ liệu bị thay đổi'
                        : isResultSuperseded
                          ? 'Chứng thư cũ — Đã cập nhật sau phúc khảo'
                          : 'Xác thực thành công'}
                    </p>
                    <h2 className="text-lg font-extrabold">
                      {result.courseCode} · {result.courseName} ({result.semesterCode})
                    </h2>
                  </div>
                </div>
                <span
                  className={
                    isResultTampered
                      ? ds.dangerChip
                      : isResultSuperseded
                        ? ds.warningChip
                        : ds.successChip
                  }
                >
                  {formatCertificateStatusLabel(result.status, isResultTampered)}
                </span>
              </div>

              {isResultSuperseded ? (
                <div
                  role="status"
                  className="mt-4 flex flex-col gap-3 rounded-xl border border-[#9EB7D2] bg-[#F4F9FD] px-4 py-3.5 text-sm text-[#1E3A5F] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="leading-relaxed">
                      Biên bản bản in gốc này được phát hành hợp lệ cho ca thi trước khi có quyết
                      định chấp thuận phúc khảo và cập nhật bảng điểm mới. Vui lòng đối chiếu chứng
                      thư mới nhất để xem kết quả hiện hành.
                    </p>
                    {result.supersededAtUtc ? (
                      <p className="text-xs font-medium text-[#1E3A5F]">
                        Cập nhật thay thế lúc:{' '}
                        <strong className="tabular-nums text-[#0F2854]">
                          {formatDateTime(result.supersededAtUtc)}
                        </strong>
                      </p>
                    ) : null}
                  </div>
                  {latestCertificateHash ? (
                    <Link
                      to={`/verify/grades/${encodeURIComponent(latestCertificateHash)}`}
                      className={`${ds.primaryButton} shrink-0 whitespace-nowrap`}
                    >
                      Xem chứng thư mới nhất
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>

            <CertificateInfo key={result.certificateHash} result={result} />

            <div className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD8E6] px-6 py-4">
                <h3 className="text-sm font-bold text-[#0F2854]">
                  {result.isPiiRedacted && result.studentScores.length === 0
                    ? 'Bảng điểm được bảo mật'
                    : `Bảng điểm đã niêm phong (${result.studentScores.length} thí sinh)`}
                </h3>
                {result.isPiiRedacted ? (
                  <span className={ds.infoChip}>Đã ẩn thông tin cá nhân</span>
                ) : null}
              </div>
              {result.isPiiRedacted && result.studentScores.length === 0 ? (
                <div className="space-y-3 px-6 py-5 text-sm text-[#1E3A5F]">
                  <p>Họ tên, MSSV và điểm thi chỉ hiển thị cho người có quyền xem.</p>
                  {!currentUser ? (
                    <Link
                      to="/login"
                      state={{ from: location }}
                      className={ds.outlineButton}
                    >
                      Đăng nhập để xem bảng điểm theo phân quyền
                    </Link>
                  ) : null}
                </div>
              ) : (
                <>
                  {result.isPiiRedacted ? (
                    <div className="border-b border-[#CBD8E6] bg-[#F4FBFD] px-6 py-2.5 text-xs font-medium text-[#1E3A5F]">
                      Chỉ hiển thị kết quả thuộc tài khoản của bạn để bảo vệ thông tin cá nhân thí sinh khác trong phòng thi.
                    </div>
                  ) : null}
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[600px] text-left text-sm">
                      <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
                        <tr>
                          <th className="px-5 py-3">Ghế</th>
                          <th className="px-5 py-3">MSSV</th>
                          <th className="px-5 py-3">Họ và tên</th>
                          <th className="px-5 py-3">Điểm chính thức</th>
                          <th className="px-5 py-3">Khóa</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#CBD8E6]">
                        {result.studentScores.map((row) => (
                          <tr key={`${row.seatNumber}-${row.studentCode}`}>
                            <td className="px-5 py-3 font-mono text-xs font-bold text-[#1E3A5F]">
                              #{row.seatNumber}
                            </td>
                            <td className="px-5 py-3 font-semibold text-[#0F2854]">{row.studentCode}</td>
                            <td className="px-5 py-3 text-[#0F2854]">{row.fullName}</td>
                            <td className="px-5 py-3 font-bold text-[#0F2854]">
                              {row.finalScore !== null ? row.finalScore.toFixed(2) : '—'}
                            </td>
                            <td className="px-5 py-3">
                              {row.isLocked ? (
                                <span className={ds.successChip}>Đã khóa</span>
                              ) : (
                                <span className={ds.infoChip}>Chưa khóa</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </section>
        ) : null}
      </div>
    </div>
  )
}
