import '@/styles/eoPortal.css'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  Armchair,
  CalendarClock,
  CheckCircle2,
  DoorOpen,
  Radio,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UsersRound,
} from 'lucide-react'
import { proctorService } from '@/services/proctor.service'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'
import { useAntiCheatHub } from '@/hooks/useAntiCheatHub'
import type { ExamAntiCheatLog, ExamShift } from '@/types/officialExam.types'
import type {
  ProctorSeatItem,
  RecordProctorViolationRequest,
  ShiftAttendanceMonitor,
} from '@/types/proctor.types'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { Button } from '@/components/common/Button'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { LoadingState } from '@/components/common/LoadingState'
import { toast } from '@/components/common/toastStore'
import { eoUi } from '@/components/examination-officer/eoUi'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import { ProctorDirectVerificationDialog } from '@/components/proctor/ProctorDirectVerificationDialog'
import { ProctorSeatDetailPanel } from '@/components/proctor/ProctorSeatDetailPanel'
import { ProctorSeatGrid } from '@/components/proctor/ProctorSeatGrid'
import { ProctorViolationDialog } from '@/components/proctor/ProctorViolationDialog'
import {
  type SeatFilterMode,
  WIDE_ROOM_QUERY,
  alertKey,
  buildRoomSeats,
  createClientEventId,
  formatHeaderTime,
  formatShiftStatusLabel,
  isAssignedSeat,
  isLockTriggeringAlert,
  isShiftActiveStatus,
  isShiftScheduledStatus,
  sortProctorShiftsByPriority,
} from '@/components/proctor/proctorUi'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { attendanceRoles } from '@/lib/task09Permissions'
import { userMessage } from '@/lib/userMessage'
import { canonicalRole } from '@/routes/routeAccess'

function readIsWideRoom(): boolean {
  if (typeof window === 'undefined') return true
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia(WIDE_ROOM_QUERY).matches
  }
  return window.innerWidth >= 1024
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không thể hoàn tất yêu cầu. Vui lòng thử lại.')
}

export function ProctorAttendancePage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [loadingShifts, setLoadingShifts] = useState(false)
  const [shiftsError, setShiftsError] = useState('')
  const [shiftId, setShiftId] = useState('')
  const [monitor, setMonitor] = useState<ShiftAttendanceMonitor | null>(null)
  const [historicalLogs, setHistoricalLogs] = useState<ExamAntiCheatLog[]>([])
  const [selectedSeatNumber, setSelectedSeatNumber] = useState<number | null>(null)
  const [seatSheetOpen, setSeatSheetOpen] = useState(false)
  const [isWideRoom, setIsWideRoom] = useState<boolean>(readIsWideRoom)
  const [seatFilter, setSeatFilter] = useState<SeatFilterMode>('all')
  const [seatSearch, setSeatSearch] = useState('')
  /** ticketId → alert key đã xem; cảnh báo mới hơn sẽ hiện lại trên thẻ. */
  const [acknowledgedAlertByTicket, setAcknowledgedAlertByTicket] = useState<
    Record<string, string>
  >({})
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const [directVerificationTarget, setDirectVerificationTarget] = useState<ProctorSeatItem | null>(
    null,
  )
  const [directVerificationNote, setDirectVerificationNote] = useState('')
  const [violationEventType, setViolationEventType] = useState('PROCTOR_REPORTED_VIOLATION')
  const [violationSeverity, setViolationSeverity] = useState('HIGH')
  const [violationDetails, setViolationDetails] = useState('')
  const [violationDetailsError, setViolationDetailsError] = useState('')
  const [violationDialogOpen, setViolationDialogOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const loadEpochRef = useRef(0)
  const shiftsEpochRef = useRef(0)
  const loadingShiftIdRef = useRef<string | null>(null)
  const monitorShiftIdRef = useRef<string | null>(null)
  const actionPendingRef = useRef(false)
  const attendanceRefreshInFlightRef = useRef(false)

  const userId = user?.id
  const normalizedRole = user ? canonicalRole(user.role) : null
  const canView = Boolean(normalizedRole && attendanceRoles.includes(normalizedRole))
  const canRecordAttendance = normalizedRole === 'Proctor'
  const urlShiftId = searchParams.get('shiftId') ?? ''
  const initialUrlShiftIdRef = useRef<string>(
    urlShiftId ||
      (typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('shiftId') || ''
        : ''),
  )

  const resetViolationForm = useCallback(() => {
    setViolationEventType('PROCTOR_REPORTED_VIOLATION')
    setViolationSeverity('HIGH')
    setViolationDetails('')
    setViolationDetailsError('')
  }, [])

  const resetDirectVerificationForm = useCallback(() => {
    setDirectVerificationTarget(null)
    setDirectVerificationNote('')
  }, [])

  const loadAttendanceFor = useCallback(
    async (targetShiftId: string, options?: { force?: boolean }) => {
      if (!canView) return
      const trimmed = targetShiftId.trim()
      if (!trimmed) return
      if (!options?.force && loadingShiftIdRef.current === trimmed) return
      const epoch = ++loadEpochRef.current
      loadingShiftIdRef.current = trimmed
      setLoading(true)
      try {
        const logsPromise =
          typeof officialExamService.getAntiCheatLogs === 'function'
            ? officialExamService.getAntiCheatLogs(trimmed)
            : Promise.resolve([] as ExamAntiCheatLog[])
        const [attendanceResult, logsResult] = await Promise.allSettled([
          proctorService.getShiftAttendance(trimmed),
          logsPromise,
        ])
        if (epoch !== loadEpochRef.current) return
        if (attendanceResult.status === 'fulfilled' && attendanceResult.value) {
          if (monitorShiftIdRef.current !== attendanceResult.value.shiftId) {
            setAcknowledgedAlertByTicket({})
            setSelectedSeatNumber(null)
            setSeatSheetOpen(false)
            setSeatFilter('all')
            setSeatSearch('')
            setPhotoTarget(null)
            setViolationDialogOpen(false)
            resetViolationForm()
            resetDirectVerificationForm()
          }
          setMonitor(attendanceResult.value)
          monitorShiftIdRef.current = attendanceResult.value.shiftId
          setHistoricalLogs(logsResult.status === 'fulfilled' ? logsResult.value : [])
        } else if (attendanceResult.status === 'rejected') {
          setMonitor(null)
          monitorShiftIdRef.current = null
          setHistoricalLogs([])
          setSeatSheetOpen(false)
          setPhotoTarget(null)
          setViolationDialogOpen(false)
          resetViolationForm()
          resetDirectVerificationForm()
          toast.error(getErrorMessage(attendanceResult.reason))
        }
      } finally {
        if (epoch === loadEpochRef.current) {
          loadingShiftIdRef.current = null
          setLoading(false)
        }
      }
    },
    [canView, resetDirectVerificationForm, resetViolationForm],
  )

  const refreshAttendanceQuietly = useCallback(async (targetShiftId: string) => {
    if (!targetShiftId || attendanceRefreshInFlightRef.current) return
    attendanceRefreshInFlightRef.current = true
    try {
      const latest = await proctorService.getShiftAttendance(targetShiftId)
      if (monitorShiftIdRef.current === targetShiftId) {
        setMonitor(latest)
      }
    } catch {
      // Giữ dữ liệu hiện tại; chu kỳ làm mới kế tiếp sẽ đồng bộ lại.
    } finally {
      attendanceRefreshInFlightRef.current = false
    }
  }, [])

  const antiCheatHub = useAntiCheatHub(monitor?.shiftId ?? null, {
    enabled: Boolean(canView && monitor?.shiftId),
    onAlert: (alert) => {
      const activeId = monitorShiftIdRef.current
      const isDirectVerificationRequest =
        alert.eventType?.trim().toUpperCase() === 'CAMERA_UNAVAILABLE_AT_CHECKIN'
      if (activeId && (isLockTriggeringAlert(alert) || isDirectVerificationRequest)) {
        void refreshAttendanceQuietly(activeId)
      }
    },
    onFallbackSync: (logs) => {
      if (logs.length > 0) {
        setHistoricalLogs(logs)
      }
    },
  })

  const loadAvailableShifts = useCallback(
    async (initialShiftId?: string) => {
      if (typeof officialExamService.getShifts !== 'function') return
      const epoch = ++shiftsEpochRef.current
      setLoadingShifts(true)
      setShiftsError('')
      try {
        const query = normalizedRole === 'Proctor' && userId ? { proctorUserId: userId } : undefined
        const list = await officialExamService.getShifts(query)
        if (epoch !== shiftsEpochRef.current) return
        const normalizedList = Array.isArray(list) ? sortProctorShiftsByPriority(list) : []
        setAvailableShifts(normalizedList)
        if (!initialShiftId && normalizedList.length > 0) {
          const priorityShiftId = normalizedList[0].id
          setShiftId(priorityShiftId)
          void loadAttendanceFor(priorityShiftId)
        }
      } catch (loadShiftsError) {
        if (epoch !== shiftsEpochRef.current) return
        setShiftsError(
          userMessage(
            loadShiftsError,
            'Không thể tải danh sách ca thi được phân công. Vui lòng thử lại.',
          ),
        )
      } finally {
        if (epoch === shiftsEpochRef.current) {
          setLoadingShifts(false)
        }
      }
    },
    [loadAttendanceFor, normalizedRole, userId],
  )

  useEffect(() => {
    if (!canView) return
    const timer = window.setTimeout(() => {
      const targetShiftId =
        urlShiftId || new URLSearchParams(window.location.search).get('shiftId') || ''
      if (targetShiftId) {
        setShiftId(targetShiftId)
        void loadAttendanceFor(targetShiftId)
      }
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
      loadingShiftIdRef.current = null
    }
  }, [canView, loadAttendanceFor, urlShiftId])

  useEffect(() => {
    if (!canView) return
    const timer = window.setTimeout(() => {
      const initialShiftId =
        initialUrlShiftIdRef.current || new URLSearchParams(window.location.search).get('shiftId') || ''
      void loadAvailableShifts(initialShiftId)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      shiftsEpochRef.current += 1
    }
  }, [canView, loadAvailableShifts])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(WIDE_ROOM_QUERY)
    const syncViewport = () => {
      setIsWideRoom(media.matches)
      if (media.matches) setSeatSheetOpen(false)
    }
    syncViewport()
    media.addEventListener('change', syncViewport)
    return () => media.removeEventListener('change', syncViewport)
  }, [])

  const mergedAlerts = useMemo(() => {
    const activeShiftId = monitor?.shiftId
    const seen = new Map<string, ExamAntiCheatLog>()
    for (const item of [...antiCheatHub.alerts, ...historicalLogs]) {
      if (activeShiftId && item.shiftId && item.shiftId !== activeShiftId) continue
      const key = item.clientEventId || item.id
      if (!seen.has(key)) seen.set(key, item)
    }
    return Array.from(seen.values()).sort(
      (left, right) => (Date.parse(right.occurredAt) || 0) - (Date.parse(left.occurredAt) || 0),
    )
  }, [antiCheatHub.alerts, historicalLogs, monitor?.shiftId])

  const liveViolationCountByTicket = useMemo(() => {
    const map = new Map<string, number>()
    for (const alert of mergedAlerts) {
      if (!alert.ticketId) continue
      if (alert.eventType?.toUpperCase() === 'CAMERA_UNAVAILABLE_AT_CHECKIN') continue
      const prev = map.get(alert.ticketId) ?? 0
      map.set(alert.ticketId, Math.max(prev, alert.violationCount))
    }
    return map
  }, [mergedAlerts])

  const latestAlertByTicket = useMemo(() => {
    const map = new Map<string, ExamAntiCheatLog>()
    for (const alert of mergedAlerts) {
      if (!alert.ticketId || map.has(alert.ticketId)) continue
      map.set(alert.ticketId, alert)
    }
    return map
  }, [mergedAlerts])

  const renderedSeats: ProctorSeatItem[] = useMemo(
    () => (monitor ? buildRoomSeats(monitor) : []),
    [monitor],
  )

  const unreadAlertSeats = useMemo(() => {
    return renderedSeats.filter((seat) => {
      if (!seat.ticketId) return false
      const latest = latestAlertByTicket.get(seat.ticketId)
      if (!latest) return false
      return acknowledgedAlertByTicket[seat.ticketId] !== alertKey(latest)
    })
  }, [acknowledgedAlertByTicket, latestAlertByTicket, renderedSeats])

  const pendingDirectVerificationSeats = useMemo(
    () =>
      renderedSeats.filter(
        (seat) => Boolean(seat.ticketId) && seat.directCheckInVerificationStatus === 'PENDING',
      ),
    [renderedSeats],
  )

  const unreadAlertTicketCount = unreadAlertSeats.length

  const selectedSeat =
    renderedSeats.find((seat) => seat.seatNumber === selectedSeatNumber && isAssignedSeat(seat)) ??
    renderedSeats.find(isAssignedSeat) ??
    null
  const showSeatSheet = seatSheetOpen && selectedSeat?.seatNumber === selectedSeatNumber

  const selectedSeatAlerts = useMemo(() => {
    if (!selectedSeat?.ticketId) return []
    return mergedAlerts.filter((alert) => alert.ticketId === selectedSeat.ticketId)
  }, [mergedAlerts, selectedSeat])

  const selectedSeatViolations = selectedSeat
    ? Math.max(
        selectedSeat.violationCount ?? 0,
        selectedSeat.ticketId ? (liveViolationCountByTicket.get(selectedSeat.ticketId) ?? 0) : 0,
      )
    : 0

  const acknowledgeSeatAlerts = useCallback(
    (ticketId: string | null | undefined) => {
      if (!ticketId) return
      const latest = latestAlertByTicket.get(ticketId)
      if (!latest) return
      const key = alertKey(latest)
      setAcknowledgedAlertByTicket((prev) =>
        prev[ticketId] === key ? prev : { ...prev, [ticketId]: key },
      )
    },
    [latestAlertByTicket],
  )

  const handleSelectSeat = useCallback(
    (seat: ProctorSeatItem) => {
      setSelectedSeatNumber(seat.seatNumber)
      resetViolationForm()
      resetDirectVerificationForm()
      acknowledgeSeatAlerts(seat.ticketId)
      setSeatSheetOpen(!readIsWideRoom())
    },
    [acknowledgeSeatAlerts, resetDirectVerificationForm, resetViolationForm],
  )

  const handleSwitchShift = (nextShiftId: string) => {
    if (!nextShiftId || nextShiftId === shiftId || busy || loading) return
    setShiftId(nextShiftId)
    setSearchParams({ shiftId: nextShiftId }, { replace: true })
  }

  const updateSeat = async (seat: ProctorSeatItem, present: boolean) => {
    if (!seat.ticketId || !canRecordAttendance || actionPendingRef.current || busy) return
    const targetShiftId = monitor?.shiftId || shiftId
    actionPendingRef.current = true
    setBusy(true)
    try {
      await proctorService.updateTicketAttendance(seat.ticketId, {
        isPresent: present,
      })
      toast.success(
        present
          ? `Đã điểm danh ghế ${seat.seatNumber}.`
          : `Đã ghi nhận ghế ${seat.seatNumber} vắng.`,
      )
      if (monitorShiftIdRef.current === targetShiftId) {
        await loadAttendanceFor(targetShiftId, { force: true })
      }
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const reportViolation = async () => {
    if (
      !monitor?.shiftId ||
      !selectedSeat?.ticketId ||
      !canRecordAttendance ||
      actionPendingRef.current ||
      busy
    ) {
      return
    }
    if (violationDetails.trim().length < 5) {
      setViolationDetailsError('Chi tiết biên bản vi phạm cần ít nhất 5 ký tự.')
      return
    }
    const targetShiftId = monitor.shiftId
    actionPendingRef.current = true
    setViolationDetailsError('')
    setBusy(true)
    try {
      const payload: RecordProctorViolationRequest & { clientEventId: string } = {
        ticketId: selectedSeat.ticketId,
        eventType: violationEventType,
        severity: violationSeverity,
        details: violationDetails.trim(),
        clientEventId: createClientEventId(),
      }
      await proctorService.recordViolation(targetShiftId, payload)
      toast.success(
        `Đã ghi nhận biên bản vi phạm tại ghế #${selectedSeat.seatNumber} vào nhật ký giám sát phòng thi.`,
      )
      resetViolationForm()
      setViolationDialogOpen(false)
      if (monitorShiftIdRef.current === targetShiftId) {
        await loadAttendanceFor(targetShiftId, { force: true })
      }
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const openViolationDialog = () => {
    setViolationDetailsError('')
    setViolationDialogOpen(true)
  }

  const closeViolationDialog = () => {
    if (busy) return
    setViolationDialogOpen(false)
    resetViolationForm()
  }

  const openDirectVerificationDialog = useCallback(
    (seat: ProctorSeatItem) => {
      if (!seat.ticketId || !canRecordAttendance || busy) return
      setDirectVerificationTarget(seat)
      setDirectVerificationNote('')
    },
    [busy, canRecordAttendance],
  )

  const closeDirectVerificationDialog = () => {
    if (actionPendingRef.current || busy) return
    resetDirectVerificationForm()
  }

  const confirmDirectVerification = async () => {
    const seat = directVerificationTarget
    if (!seat?.ticketId || !canRecordAttendance || actionPendingRef.current || busy) return
    const targetShiftId = monitor?.shiftId || shiftId
    actionPendingRef.current = true
    setBusy(true)
    try {
      await proctorService.confirmDirectCheckInVerification(
        seat.ticketId,
        directVerificationNote.trim(),
      )
      toast.success(`Đã xác nhận đối chiếu trực tiếp cho ghế ${seat.seatNumber}.`)
      resetDirectVerificationForm()
      if (monitorShiftIdRef.current === targetShiftId) {
        await loadAttendanceFor(targetShiftId, { force: true })
      }
    } catch (actionError) {
      toast.error(getErrorMessage(actionError))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const handleOpenPhoto = useCallback((seat: ProctorSeatItem) => {
    if (!seat.ticketId) return
    setPhotoTarget({
      ticketId: seat.ticketId,
      studentCode: seat.studentCode,
      fullName: seat.fullName,
      seatNumber: seat.seatNumber,
      capturedAtUtc: seat.checkInPhotoCapturedAtUtc ?? null,
    })
  }, [])

  if (!canView) {
    return <div role="alert">Chỉ Giám thị được phân công và Khảo thí được truy cập ca thi.</div>
  }

  const currentShift = availableShifts.find((item) => item.id === shiftId) ?? null
  const shiftHeaderName =
    monitor?.shiftName ??
    currentShift?.shiftName ??
    (shiftId ? 'Đang tải thông tin ca…' : 'Phòng thi')
  const shiftHeaderRoom = monitor?.roomLab ?? currentShift?.roomLab ?? ''
  const shiftHeaderStart = monitor?.startTime ?? currentShift?.startTime ?? ''
  const shiftHeaderEnd = monitor?.endTime ?? currentShift?.endTime ?? ''
  const shiftHeaderStatus = monitor?.shiftStatus ?? currentShift?.status ?? ''

  const statusBadge = isShiftActiveStatus(shiftHeaderStatus) ? (
    <span className={eoUi.pillSuccess}>
      <span className="size-1.5 rounded-full bg-[#10B981]" aria-hidden="true" />
      {formatShiftStatusLabel(shiftHeaderStatus)}
    </span>
  ) : isShiftScheduledStatus(shiftHeaderStatus) ? (
    <span className={eoUi.pillBrand}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
  ) : shiftHeaderStatus ? (
    <span className={eoUi.pillTeal}>{formatShiftStatusLabel(shiftHeaderStatus)}</span>
  ) : null

  const shiftSwitcherOptions = availableShifts.map((item) => ({
    value: item.id,
    label: item.shiftName,
    description: `${item.roomLab} · ${formatHeaderTime(item.startTime)} – ${formatHeaderTime(item.endTime)}`,
  }))

  return (
    <div lang="vi" className="space-y-3 pb-6 sm:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BackLink to="/proctor">Ca coi thi</BackLink>
        {availableShifts.length > 1 ? (
          <div className="w-full sm:w-72">
            <FilterDropMenu
              label="Chuyển nhanh ca coi thi"
              disabled={busy || loading}
              value={shiftId}
              options={shiftSwitcherOptions}
              onChange={handleSwitchShift}
              menuMinWidth={ds.filterMenuMinWidth}
              buttonClassName="h-9 rounded-xl border border-[#B8CDE3] text-xs font-semibold sm:text-sm"
            />
          </div>
        ) : null}
      </div>

      <section
        className="overflow-hidden rounded-2xl border border-[#C2D3E6] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.05)]"
        aria-labelledby="proctor-shift-title"
      >
        <div className="space-y-2.5 bg-white px-4 py-3.5 sm:px-5">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex min-w-0 items-start gap-3">
              <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-[#C6DAEE] bg-[#EDF5FD] text-[#1C4D8D]">
                <UserCheck className="size-4.5" strokeWidth={1.85} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <h1
                  id="proctor-shift-title"
                  className="text-base leading-snug font-semibold tracking-[-0.015em] break-words text-[#0F2854] sm:text-lg"
                >
                  {shiftHeaderName}
                </h1>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-medium text-[#3B5575] tabular-nums sm:text-sm">
                  {shiftHeaderRoom ? (
                    <span className="inline-flex items-center gap-1 text-[#1E3A5F]">
                      <DoorOpen className="size-3.5 shrink-0 text-[#4988C4]" strokeWidth={1.75} aria-hidden="true" />
                      <span>{shiftHeaderRoom}</span>
                    </span>
                  ) : null}
                  {shiftHeaderRoom && shiftHeaderStart && shiftHeaderEnd ? (
                    <span className="text-[#B8CDE3]" aria-hidden="true">
                      ·
                    </span>
                  ) : null}
                  {shiftHeaderStart && shiftHeaderEnd ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="size-3.5 shrink-0 text-[#4988C4]" strokeWidth={1.75} aria-hidden="true" />
                      <span>
                        {formatHeaderTime(shiftHeaderStart)} – {formatHeaderTime(shiftHeaderEnd)}
                      </span>
                    </span>
                  ) : null}
                </p>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              className="min-h-9 shrink-0 border-[#B8CDE3] px-3 text-xs shadow-none hover:shadow-none sm:min-h-10 sm:px-3.5 sm:text-sm"
              disabled={loading || !shiftId}
              onClick={() => void loadAttendanceFor(monitor?.shiftId || shiftId, { force: true })}
            >
              <RefreshCw
                className={cn(
                  'size-3.5 shrink-0',
                  loading && 'animate-spin motion-reduce:animate-none',
                )}
                aria-hidden="true"
              />
              Làm mới
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {statusBadge}
            <span
              className={
                antiCheatHub.status === 'connected'
                  ? eoUi.pillSuccess
                  : antiCheatHub.status === 'reconnecting'
                    ? eoUi.pillWarning
                    : eoUi.pillNeutral
              }
            >
              <Radio className="size-3.5 shrink-0" aria-hidden="true" />
              {antiCheatHub.status === 'connected'
                ? 'Giám sát trực tiếp'
                : antiCheatHub.status === 'reconnecting'
                  ? 'Đang kết nối lại'
                  : 'Đồng bộ dự phòng'}
            </span>
          </div>
        </div>

        {monitor ? (
          <div className="grid grid-cols-2 divide-x divide-y divide-[#D5E1EE] border-t border-[#D5E1EE] bg-[#F8FAFD] tabular-nums sm:grid-cols-5 sm:divide-y-0">
            <span className="inline-flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-[#3A5A80] sm:px-4">
              <span className="inline-flex items-center gap-1.5">
                <UsersRound className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                Điểm danh
              </span>{' '}
              <strong className="text-sm font-bold text-[#0F2854]">
                {monitor.checkedInCount}/{monitor.assignedTicketsCount}
              </strong>
            </span>

            <span className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-[#3A5A80] sm:px-4">
              Đang chờ{' '}
              <strong className="text-sm font-bold text-[#0A5E44]">
                {monitor.waitingToStartCount ?? 0}
              </strong>
            </span>

            <span className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-[#3A5A80] sm:px-4">
              Đang làm bài{' '}
              <strong className="text-sm font-bold text-[#1C4D8D]">
                {monitor.inProgressCount}
              </strong>
            </span>

            <span className="inline-flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold text-[#3A5A80] sm:px-4">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="size-3.5 shrink-0 text-[#0E7490]" aria-hidden="true" />
                Đã nộp
              </span>{' '}
              <strong className="text-sm font-bold text-[#0B5A70]">
                {monitor.submittedCount}
              </strong>
            </span>

            <span
              className={cn(
                'col-span-2 inline-flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs font-semibold sm:col-span-1 sm:px-4',
                unreadAlertTicketCount > 0 ? 'bg-[#FFF5F7] text-[#A61C34]' : 'text-[#3A5A80]',
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                Cảnh báo
              </span>{' '}
              <strong
                className={cn(
                  'text-sm font-bold',
                  unreadAlertTicketCount > 0 ? 'text-[#A61C34]' : 'text-[#0F2854]',
                )}
              >
                {unreadAlertTicketCount}
              </strong>
            </span>
          </div>
        ) : null}
      </section>

      {pendingDirectVerificationSeats.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E3A93E] bg-[#FFFBF0] px-3.5 py-2.5 text-xs text-[#7A4400]">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <UserCheck className="size-4 shrink-0" aria-hidden="true" />
            Ghế chờ đối chiếu trực tiếp ({pendingDirectVerificationSeats.length}):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {pendingDirectVerificationSeats.map((seat) => (
              <button
                key={seat.seatNumber}
                type="button"
                onClick={() => {
                  setSeatFilter('all')
                  setSeatSearch('')
                  handleSelectSeat(seat)
                }}
                className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border border-[#E3A93E] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#8B4B03] tabular-nums transition-colors hover:border-[#B45309] hover:bg-[#FFF5DC] focus-visible:outline-2 focus-visible:outline-[#B45309]"
              >
                Ghế {seat.seatNumber}
                {seat.studentCode ? ` · ${seat.studentCode}` : ''}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {unreadAlertSeats.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border-[1.5px] border-[#E68A9C] bg-[#FFF4F6] px-3.5 py-2.5 text-xs text-[#A61C34] shadow-[0_2px_8px_rgba(184,52,75,0.1)]">
          <span className="inline-flex items-center gap-1.5 font-bold">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            Ghế có cảnh báo mới ({unreadAlertSeats.length}):
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {unreadAlertSeats.map((seat) => (
              <button
                key={seat.seatNumber}
                type="button"
                onClick={() => {
                  setSeatFilter('all')
                  setSeatSearch('')
                  handleSelectSeat(seat)
                }}
                className="inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-lg border border-[#E68A9C] bg-white px-2.5 py-1 text-[11px] font-bold text-[#A61C34] tabular-nums transition hover:border-[#C8233F] hover:bg-[#FDECEF] focus-visible:outline-2 focus-visible:outline-[#A61C34]"
              >
                Ghế {seat.seatNumber}
                {seat.studentCode ? ` · ${seat.studentCode}` : ''}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {shiftsError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-[1.5px] border-rose-500 bg-[#FFF4F6] px-4 py-3 text-sm font-semibold text-[#A61C34]"
        >
          <span>{shiftsError}</span>
          <Button
            type="button"
            variant="outline"
            disabled={loadingShifts}
            onClick={() => void loadAvailableShifts(shiftId)}
            className="min-h-10 border-[1.5px] border-rose-400 text-[#A61C34]"
          >
            <RefreshCw
              className={cn(
                'size-4 shrink-0',
                loadingShifts && 'animate-spin motion-reduce:animate-none',
              )}
              aria-hidden="true"
            />
            Thử lại
          </Button>
        </div>
      ) : null}

      {loading && !monitor ? (
        <LoadingState label="Đang tải sơ đồ phòng thi…" className="min-h-48" />
      ) : !shiftId ? (
        <EmptyState
          icon={Armchair}
          title="Chưa chọn ca thi"
          description="Quay lại danh sách ca của tôi và chọn một ca để mở sơ đồ ghế phòng thi."
          action={
            <BackLink
              to="/proctor"
              className={cn(eoUi.btnPrimary, 'no-underline hover:no-underline')}
            >
              Về danh sách ca
            </BackLink>
          }
        />
      ) : !monitor ? (
        <EmptyState
          icon={Armchair}
          title="Không tải được sơ đồ ca"
          description="Thử làm mới trang hoặc quay lại danh sách ca để chọn lại."
        />
      ) : (
        <div
          className={cn(
            'grid gap-4 lg:items-start',
            selectedSeat && isAssignedSeat(selectedSeat) && !showSeatSheet
              ? 'lg:grid-cols-[minmax(0,1fr)_minmax(21rem,34%)]'
              : 'grid-cols-1',
          )}
        >
          {renderedSeats.length === 0 ? (
            <EmptyState
              icon={Armchair}
              title="Chưa có thí sinh được xếp ghế"
              description="Ca này chưa có vé/ghế được phân cho sinh viên."
              compact
            />
          ) : (
            <ProctorSeatGrid
              seats={renderedSeats}
              seatFilter={seatFilter}
              onSeatFilterChange={setSeatFilter}
              searchQuery={seatSearch}
              onSearchQueryChange={setSeatSearch}
              selectedSeatNumber={selectedSeat?.seatNumber ?? null}
              isWideRoom={isWideRoom}
              seatSheetOpen={seatSheetOpen}
              liveViolationCountByTicket={liveViolationCountByTicket}
              latestAlertByTicket={latestAlertByTicket}
              acknowledgedAlertByTicket={acknowledgedAlertByTicket}
              onSelectSeat={handleSelectSeat}
            />
          )}

          {selectedSeat && isAssignedSeat(selectedSeat) && !showSeatSheet ? (
            <aside
              aria-label="Chi tiết thí sinh"
              className="hidden flex-col overflow-hidden rounded-2xl border border-[#C2D3E6] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.05)] lg:sticky lg:top-[88px] lg:flex lg:max-h-[calc(100dvh-104px)]"
            >
              <ProctorSeatDetailPanel
                seat={selectedSeat}
                inSheet={false}
                canRecordAttendance={canRecordAttendance}
                busy={busy}
                violationCount={selectedSeatViolations}
                alerts={selectedSeatAlerts}
                onMarkAttendance={(seat, present) => void updateSeat(seat, present)}
                onOpenViolation={openViolationDialog}
                onOpenDirectVerification={openDirectVerificationDialog}
                onOpenPhoto={handleOpenPhoto}
              />
            </aside>
          ) : null}
        </div>
      )}

      <FormDialog
        open={showSeatSheet && Boolean(selectedSeat && isAssignedSeat(selectedSeat))}
        title="Chi tiết thí sinh"
        icon={Armchair}
        size="md"
        variant="calm"
        headerClassName="border-b border-[#D5E1EE] bg-[#F8FAFD] px-4 py-3"
        spacing="custom"
        bodyClassName="p-0 pb-[env(safe-area-inset-bottom)]"
        busy={busy}
        onClose={() => setSeatSheetOpen(false)}
      >
        {selectedSeat && isAssignedSeat(selectedSeat) ? (
          <ProctorSeatDetailPanel
            seat={selectedSeat}
            inSheet
            canRecordAttendance={canRecordAttendance}
            busy={busy}
            violationCount={selectedSeatViolations}
            alerts={selectedSeatAlerts}
            onMarkAttendance={(seat, present) => void updateSeat(seat, present)}
            onOpenViolation={openViolationDialog}
            onOpenDirectVerification={openDirectVerificationDialog}
            onOpenPhoto={handleOpenPhoto}
          />
        ) : null}
      </FormDialog>

      <ProctorDirectVerificationDialog
        seat={directVerificationTarget}
        nested={showSeatSheet}
        busy={busy}
        note={directVerificationNote}
        onNoteChange={setDirectVerificationNote}
        onClose={closeDirectVerificationDialog}
        onConfirm={() => void confirmDirectVerification()}
      />

      <ProctorViolationDialog
        open={violationDialogOpen}
        nested={showSeatSheet}
        busy={busy}
        seat={selectedSeat}
        eventType={violationEventType}
        severity={violationSeverity}
        details={violationDetails}
        detailsError={violationDetailsError}
        onEventTypeChange={setViolationEventType}
        onSeverityChange={setViolationSeverity}
        onDetailsChange={(value) => {
          setViolationDetails(value)
          if (violationDetailsError) setViolationDetailsError('')
        }}
        onClose={closeViolationDialog}
        onSubmit={() => void reportViolation()}
      />

      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'proctor-photo-closed'}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />
    </div>
  )
}
