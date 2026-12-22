import { cn } from '@/lib/utils'
import { ds } from './system'

const action = (base: string) =>
  cn(base, ds.listRowAction, 'gap-1.5 whitespace-nowrap [&>svg]:size-3.5 [&>svg]:shrink-0')

export const drawerButtons = {
  icon: cn(ds.outlineButton, 'size-9 min-h-9 shrink-0 rounded-xl p-0 disabled:opacity-35 [&>svg]:size-4'),
  primary: action(ds.primaryButton),
  secondary: action(ds.outlineButton),
  danger: action(ds.dangerOutlineButton),
  footer: 'flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#9EB7D2] bg-white px-4 py-3 sm:px-5',
}
