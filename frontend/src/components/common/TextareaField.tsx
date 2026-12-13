import { useId, type ComponentPropsWithRef, type ReactNode } from 'react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FieldError } from './formField'
import { fieldInvalidClass, fieldLabelClass } from './formFieldClasses'

type TextareaFieldProps = ComponentPropsWithRef<'textarea'> & {
  label: ReactNode
  labelAction?: ReactNode
  error?: string
  wrapperClassName?: string
}

export function TextareaField({
  label,
  labelAction,
  id,
  error,
  wrapperClassName,
  className,
  'aria-describedby': describedBy,
  ...props
}: TextareaFieldProps) {
  const errorId = useId()
  const generatedId = useId()
  const textareaId = id ?? generatedId
  const descriptionIds = [describedBy, error ? errorId : undefined].filter(Boolean).join(' ')
  return (
    <div className={cn('min-w-0', wrapperClassName)}>
      <div className={cn(labelAction && 'flex flex-wrap items-center justify-between gap-2')}>
        <label htmlFor={textareaId} className={fieldLabelClass(Boolean(error))}>{label}</label>
        {labelAction}
      </div>
      <textarea
        {...props}
        id={textareaId}
        aria-invalid={error ? true : props['aria-invalid']}
        aria-describedby={descriptionIds || undefined}
        className={cn(
          ds.field,
          'mt-1.5 block min-h-24 max-w-full min-w-0 resize-y py-2.5 leading-relaxed font-normal',
          className,
          error && fieldInvalidClass,
        )}
      />
      {error && (
        <div id={errorId} role="alert">
          <FieldError message={error} />
        </div>
      )}
    </div>
  )
}
