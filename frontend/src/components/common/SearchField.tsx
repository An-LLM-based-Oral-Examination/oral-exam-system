import { Search } from 'lucide-react'
import type { ComponentPropsWithRef } from 'react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'

const EXPLICIT_LEFT_PADDING_PATTERN = /(?:^|\s)(?:pl|ps)-\S+/

export function SearchField({
  className,
  hideNativeClear = false,
  ...props
}: ComponentPropsWithRef<'input'> & { hideNativeClear?: boolean }) {
  const hasExplicitPaddingLeft =
    typeof className === 'string' && EXPLICIT_LEFT_PADDING_PATTERN.test(className)

  return (
    <>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1E3A5F]"
        aria-hidden="true"
      />
      <input
        type="search"
        {...props}
        className={cn(
          ds.field,
          'h-10 rounded-full pr-3 pl-9',
          className,
          !hasExplicitPaddingLeft && 'pl-9',
          hideNativeClear && '[&::-webkit-search-cancel-button]:hidden',
        )}
      />
    </>
  )
}
