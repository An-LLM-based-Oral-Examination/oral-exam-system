import type { ComponentPropsWithoutRef } from 'react'
import { cn } from '@/lib/utils'

export function ProgressBar({ className, ...props }: ComponentPropsWithoutRef<'progress'>) {
  return (
    <progress
      {...props}
      className={cn(
        'block w-full appearance-none overflow-hidden rounded-full border-0 progress-track',
        className,
      )}
    />
  )
}
