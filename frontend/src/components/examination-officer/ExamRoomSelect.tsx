import { useMemo, useState } from 'react'
import { AlertTriangle, List } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { normalizeRoomKey } from './shiftStaffHelpers'

interface ExamRoomGroup {
  label: string
  rooms: readonly string[]
}

const STANDARD_EXAM_ROOM_GROUPS: readonly ExamRoomGroup[] = [
  {
    label: 'Tầng 1',
    rooms: [
      'Phòng 101',
      'Phòng 102',
      'Phòng 103',
      'Phòng 104',
      'Phòng 105',
      'Phòng 106',
      'Phòng 107',
      'Phòng 108',
    ],
  },
  {
    label: 'Tầng 2',
    rooms: [
      'Phòng 201',
      'Phòng 202',
      'Phòng 203',
      'Phòng 204',
      'Phòng 205',
      'Phòng 206',
      'Phòng 207',
      'Phòng 208',
    ],
  },
  {
    label: 'Tầng 3',
    rooms: [
      'Phòng 301',
      'Phòng 302',
      'Phòng 303',
      'Phòng 304',
      'Phòng 305',
      'Phòng 306',
      'Phòng 307',
      'Phòng 308',
    ],
  },
  {
    label: 'Phòng Lab',
    rooms: ['Lab 401', 'Lab 402', 'Lab 403', 'Lab 404', 'Lab 405', 'Lab 406'],
  },
]

const CUSTOM_ROOM_SENTINEL = '__custom_exam_room__'

export interface ExamRoomSelectProps {
  id?: string
  value: string
  onChange: (nextRoom: string) => void
  /** Danh sách tên phòng đã từng xuất hiện trong hệ thống (tự gộp vào danh sách chọn) */
  existingRooms?: readonly string[]
  /** Các phòng đã chọn ở dòng phòng khác trong cùng ca đang soạn */
  sameShiftRooms?: readonly string[]
  /** Các key phòng đã chuẩn hóa (lowercase) đang bận ở ca thi khác trùng khung giờ */
  busyRoomKeys?: ReadonlySet<string>
  /** Map roomKey -> mô tả ca đang bận */
  busyRoomLabels?: ReadonlyMap<string, string>
  disabled?: boolean
  required?: boolean
  className?: string
  ariaLabel?: string
  placeholder?: string
}

export function ExamRoomSelect({
  id,
  value,
  onChange,
  existingRooms = [],
  sameShiftRooms = [],
  busyRoomKeys,
  busyRoomLabels,
  disabled = false,
  required = false,
  className,
  ariaLabel,
  placeholder = 'VD: Phòng 501 hoặc Lab 202',
}: ExamRoomSelectProps) {
  const [customMode, setCustomMode] = useState(false)

  const { standardKeys, extraExistingRooms } = useMemo(() => {
    const stdKeys = new Set<string>()
    for (const group of STANDARD_EXAM_ROOM_GROUPS) {
      for (const room of group.rooms) {
        stdKeys.add(normalizeRoomKey(room))
      }
    }

    const extraSeen = new Set<string>()
    const extras: string[] = []
    for (const raw of existingRooms) {
      const trimmed = raw.trim()
      if (!trimmed) continue
      const key = normalizeRoomKey(trimmed)
      if (stdKeys.has(key) || extraSeen.has(key)) continue
      extraSeen.add(key)
      extras.push(trimmed)
    }
    extras.sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }))
    return { standardKeys: stdKeys, extraExistingRooms: extras }
  }, [existingRooms])

  const sameShiftKeySet = useMemo(() => {
    const set = new Set<string>()
    for (const room of sameShiftRooms) {
      const key = normalizeRoomKey(room)
      if (key) set.add(key)
    }
    return set
  }, [sameShiftRooms])

  const trimmedValue = value.trim()
  const valueKey = normalizeRoomKey(trimmedValue)

  const isKnownOption = useMemo(() => {
    if (!trimmedValue) return true
    if (standardKeys.has(valueKey)) return true
    return extraExistingRooms.some((room) => normalizeRoomKey(room) === valueKey)
  }, [extraExistingRooms, standardKeys, trimmedValue, valueKey])

  // Nếu giá trị hiện tại đã nằm trong danh sách chuẩn (hoặc đã dùng) và khác viết hoa/thường, chuẩn hóa về đúng option
  const resolvedSelectValue = useMemo(() => {
    if (!trimmedValue) return ''
    for (const group of STANDARD_EXAM_ROOM_GROUPS) {
      const found = group.rooms.find((room) => normalizeRoomKey(room) === valueKey)
      if (found) return found
    }
    const foundExtra = extraExistingRooms.find((room) => normalizeRoomKey(room) === valueKey)
    if (foundExtra) return foundExtra
    return trimmedValue
  }, [extraExistingRooms, trimmedValue, valueKey])

  const isBusyInOtherShift = Boolean(valueKey && busyRoomKeys?.has(valueKey))
  const busyOtherShiftDetail = valueKey ? busyRoomLabels?.get(valueKey) : undefined
  const isDuplicateInSameShift = Boolean(valueKey && sameShiftKeySet.has(valueKey))

  const formatOptionLabel = (room: string) => {
    const key = normalizeRoomKey(room)
    const tags: string[] = []
    if (sameShiftKeySet.has(key)) tags.push('Đã chọn trong ca')
    if (busyRoomKeys?.has(key)) tags.push('Bận khung giờ này')
    return tags.length > 0 ? `${room} (${tags.join(' · ')})` : room
  }

  if (customMode) {
    return (
      <div className="min-w-0 space-y-1">
        <div className="flex items-center gap-1.5">
          <input
            id={id}
            type="text"
            autoFocus
            required={required}
            disabled={disabled}
            aria-label={ariaLabel}
            className={cn(ds.field, 'min-w-0 flex-1', className)}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={placeholder}
            maxLength={100}
          />
          <button
            type="button"
            disabled={disabled}
            onClick={() => setCustomMode(false)}
            className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[#9EB7D2] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#EAF4FB] disabled:opacity-50"
            title="Chọn lại từ danh sách phòng"
          >
            <List className="size-3.5" aria-hidden="true" />
            Danh sách
          </button>
        </div>
        {isDuplicateInSameShift ? (
          <p className="flex items-center gap-1 text-[11px] font-semibold text-[#a43d4b]">
            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
            Phòng này đã được chọn ở một dòng khác trong cùng ca.
          </p>
        ) : isBusyInOtherShift ? (
          <p className="flex items-center gap-1 text-[11px] font-semibold text-[#9a630a]">
            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
            Phòng đang bận cùng khung giờ{busyOtherShiftDetail ? ` (${busyOtherShiftDetail})` : ''}.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-1">
      <select
        id={id}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        className={cn(
          ds.field,
          isDuplicateInSameShift && 'border-[#c84b61] bg-[#fff8f9]',
          !isDuplicateInSameShift && isBusyInOtherShift && 'border-[#d49a2a] bg-[#fffdf5]',
          className,
        )}
        value={resolvedSelectValue}
        onChange={(event) => {
          const next = event.target.value
          if (next === CUSTOM_ROOM_SENTINEL) {
            setCustomMode(true)
            return
          }
          onChange(next)
        }}
      >
        <option value="">Chọn phòng thi</option>
        {!isKnownOption && trimmedValue ? (
          <option value={trimmedValue}>{formatOptionLabel(trimmedValue)}</option>
        ) : null}
        {extraExistingRooms.length > 0 ? (
          <optgroup label="Phòng đã dùng trong hệ thống">
            {extraExistingRooms.map((room) => (
              <option key={`existing-${room}`} value={room}>
                {formatOptionLabel(room)}
              </option>
            ))}
          </optgroup>
        ) : null}
        {STANDARD_EXAM_ROOM_GROUPS.map((group) => (
          <optgroup key={group.label} label={group.label}>
            {group.rooms.map((room) => (
              <option key={room} value={room}>
                {formatOptionLabel(room)}
              </option>
            ))}
          </optgroup>
        ))}
        <option value={CUSTOM_ROOM_SENTINEL}>+ Nhập tên phòng khác…</option>
      </select>
      {isDuplicateInSameShift ? (
        <p className="flex items-center gap-1 text-[11px] font-semibold text-[#a43d4b]">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          Trùng phòng trong cùng ca thi.
        </p>
      ) : isBusyInOtherShift ? (
        <p className="flex items-center gap-1 text-[11px] font-semibold text-[#9a630a]">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          Đang bận cùng khung giờ{busyOtherShiftDetail ? ` (${busyOtherShiftDetail})` : ''}.
        </p>
      ) : null}
    </div>
  )
}
