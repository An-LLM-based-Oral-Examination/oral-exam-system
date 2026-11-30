import React, { type HTMLAttributes } from 'react'
import { cn } from '@/utils/cn'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: 'default' | 'success' | 'warning' | 'danger' | 'info' | 'outline'
}

export const Badge: React.FC<BadgeProps> = ({
  className,
  variant = 'default',
  children,
  ...props
}) => {
  const baseStyles =
    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold'

  const variants = {
    default: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    success: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    warning: 'border-[#f3ddb0] bg-[#fff8eb] text-[#855209]',
    danger: 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]',
    info: 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
    outline: 'border-[#9EB7D2] bg-white text-[#1C4D8D]',
  }

  return (
    <span className={cn(baseStyles, variants[variant], className)} {...props}>
      {children}
    </span>
  )
}
