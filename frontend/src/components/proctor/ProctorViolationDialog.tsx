import { LoaderCircle, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { TextareaField } from '@/components/common/TextareaField'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { SeatIdentity } from './ProctorSeatDetailPanel'
import { VIOLATION_SEVERITY_OPTIONS, VIOLATION_TYPE_OPTIONS } from './proctorUi'

interface ProctorViolationDialogProps {
  open: boolean
  nested: boolean
  busy: boolean
  seat: ProctorSeatItem | null
  eventType: string
  severity: string
  details: string
  detailsError: string
  onEventTypeChange: (value: string) => void
  onSeverityChange: (value: string) => void
  onDetailsChange: (value: string) => void
  onClose: () => void
  onSubmit: () => void
}

export function ProctorViolationDialog({
  open,
  nested,
  busy,
  seat,
  eventType,
  severity,
  details,
  detailsError,
  onEventTypeChange,
  onSeverityChange,
  onDetailsChange,
  onClose,
  onSubmit,
}: ProctorViolationDialogProps) {
  return (
    <FormDialog
      open={open && Boolean(seat?.ticketId)}
      titleId="proctor-violation-title"
      title="Báo cáo vi phạm"
      icon={ShieldAlert}
      size="sm"
      variant="calm"
      headerClassName="border-b border-[#D5E1EE] bg-[#F8FAFD] px-4 py-3.5"
      nested={nested}
      busy={busy}
      onClose={onClose}
      footer={
        <DialogFooter variant="calm">
          <Button
            type="button"
            variant="outline"
            onClick={onClose}
            disabled={busy}
            className="min-h-11 border-[1.5px] border-[#5C8CC0]"
          >
            Hủy
          </Button>
          <Button
            type="submit"
            form="proctor-violation-form"
            disabled={busy || !seat?.ticketId}
            className="min-h-11 bg-[#1C4D8D] shadow-none hover:bg-[#143B6E] hover:shadow-none"
          >
            {busy ? (
              <LoaderCircle
                className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
            ) : (
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            )}
            {busy ? 'Đang gửi…' : 'Gửi biên bản'}
          </Button>
        </DialogFooter>
      }
    >
      <form
        id="proctor-violation-form"
        className="grid gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        {seat ? (
          <div className="rounded-xl border border-[#C8D8E8] bg-[#F8FAFD] p-3">
            <SeatIdentity seat={seat} />
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid min-w-0 gap-1.5">
            <span className={fieldLabelClass()}>Loại vi phạm</span>
            <FilterDropMenu
              label="Loại vi phạm"
              disabled={busy}
              value={eventType}
              options={VIOLATION_TYPE_OPTIONS}
              onChange={onEventTypeChange}
              menuMinWidth={ds.filterMenuMinWidth}
              buttonClassName="min-h-11 rounded-xl border-[1.5px] border-[#6997C6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
            />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <span className={fieldLabelClass()}>Mức độ</span>
            <FilterDropMenu
              label="Mức độ"
              disabled={busy}
              value={severity}
              options={VIOLATION_SEVERITY_OPTIONS}
              onChange={onSeverityChange}
              menuMinWidth={ds.filterMenuMinWidth}
              buttonClassName="min-h-11 rounded-xl border-[1.5px] border-[#6997C6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
            />
          </div>
        </div>

        <TextareaField
          label="Nội dung biên bản"
          rows={4}
          required
          disabled={busy}
          error={detailsError}
          className="border-[1.5px] border-[#6997C6] text-base sm:text-sm"
          value={details}
          onChange={(event) => onDetailsChange(event.target.value)}
          placeholder="Mô tả hành vi vi phạm trong phòng thi..."
        />
      </form>
    </FormDialog>
  )
}
