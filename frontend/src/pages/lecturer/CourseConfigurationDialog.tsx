import { useEffect, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { ErrorState } from '@/components/common/ErrorState'
import { MockBlueprint } from '@/components/mock-exam/MockBlueprint'
import { FormDialog } from '@/design/overlays'
import { userMessage } from '@/lib/userMessage'
import { courseService } from '@/services/course.service'

export function CourseConfigurationDialog({
  courseId,
  courseCode,
  onClose,
}: {
  courseId: string
  courseCode?: string
  onClose: () => void
}) {
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  const [saving, setSaving] = useState(false)
  const [config, setConfig] = useState<Awaited<ReturnType<typeof courseService.getConfiguration>>>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    // Legacy courses store question counts, difficulty and duration outside the blueprint.
    let active = true
    void courseService.getConfiguration(courseId).then(
      (data) => {
        if (active) setConfig(data)
      },
      (failure) => {
        if (active) setError(userMessage(failure, 'Không tải được cấu hình thi thử.'))
      },
    )
    return () => {
      active = false
    }
  }, [courseId, retry])

  const current = config?.courseId === courseId ? config : undefined
  return (
    <FormDialog
      title="Cấu hình thi thử"
      eyebrow={courseCode || current?.courseCode}
      icon={Settings2}
      size="xl-wide"
      align="center"
      maxHeight="max-h-[92dvh]"
      bodyClassName="bg-[#F5F9FD]"
      busy={saving}
      onClose={onClose}
      footer={<div className="w-full" ref={setFooter} />}
    >
      {current ? (
        <MockBlueprint
          key={courseId}
          courseId={courseId}
          academicProgramCode={current.academicProgramCode}
          courseCode={courseCode || current.courseCode}
          embedded
          footerTarget={footer}
          legacy={current}
          onSaving={setSaving}
          onClose={onClose}
        />
      ) : error ? (
        <ErrorState
          title={error}
          onRetry={() => {
            setError('')
            setRetry((value) => value + 1)
          }}
        />
      ) : (
        <p role="status">Đang tải cấu hình thi thử…</p>
      )}
    </FormDialog>
  )
}
