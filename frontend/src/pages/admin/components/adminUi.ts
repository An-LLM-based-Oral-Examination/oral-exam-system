import { ds } from '@/design/system'

/**
 * Hệ token giao diện Cổng Quản trị chuẩn hóa 100% theo Calm Academic Depth (`design/system.ts`).
 */
export const adminUi = {
  /** Khung nội dung chính (bảng, form card, panel chẩn đoán) */
  card: ds.section,
  cardPadded: `rounded-2xl border border-[#9EB7D2] bg-white p-5 ${ds.panelShadow}`,
  /** Khay nền sáng dịu tách nhẹ card con */
  cardWell: 'bg-[#F4F8FC] p-4 sm:p-5',
  subCard:
    'rounded-xl border border-[#9EB7D2] bg-white p-4 shadow-[0_2px_8px_rgba(15,40,84,0.06)] transition-colors duration-150 motion-reduce:transition-none',
  subCardInteractive:
    'rounded-xl border border-[#9EB7D2] bg-white p-4 shadow-[0_2px_8px_rgba(15,40,84,0.06)] transition duration-200 hover:-translate-y-0.5 hover:border-[#4988C4] hover:shadow-[0_12px_24px_rgba(15,40,84,0.14)] motion-reduce:transform-none motion-reduce:transition-none',
  mobileCard:
    'rounded-xl border border-[#9EB7D2] bg-white p-4 shadow-[0_2px_8px_rgba(15,40,84,0.06)]',
  insetBox: 'rounded-xl border border-[#9EB7D2] bg-[#EFF4F9]',
  innerCard: 'rounded-xl border border-[#9EB7D2] bg-white',

  /** Thanh tiêu đề phụ của section đồng nhất ds.sectionHeader */
  sectionBar:
    'flex flex-col gap-3 border-b border-[#9EB7D2] bg-[linear-gradient(180deg,#BDE8F5_0%,#E7F3FC_100%)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between',
  sectionTitle: 'text-base font-bold tracking-[-0.02em] text-[#0F2854]',
  sectionCount: ds.sectionBadge,

  /** Thanh công cụ lọc / tìm kiếm */
  toolbar:
    'flex flex-col gap-3 border-b border-[#CBD8E6] bg-[#F4F8FC] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:px-5',

  /** Bảng dữ liệu rõ nét */
  table: 'w-full text-left text-sm text-[#0F2854]',
  thead:
    'border-b border-[#9EB7D2] bg-[#E7F3FC] text-xs font-bold uppercase tracking-[0.03em] text-[#0F2854]',
  tbody: 'divide-y divide-[#CBD8E6] bg-white',
  tr: 'transition-colors duration-150 hover:bg-[#F4FBFD] motion-reduce:transition-none',

  /** Input / Select / Textarea sắc nét 40px đồng nhất ds.field */
  input:
    'h-10 min-h-10 w-full min-w-0 rounded-xl border border-[#6997C6] bg-white px-3 text-sm font-semibold text-[#0F2854] placeholder:font-medium placeholder:text-[#27476E] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:bg-[#EFF4F9] disabled:opacity-60',
  select:
    'h-10 min-h-10 w-full min-w-0 max-w-full cursor-pointer rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-semibold text-[#0F2854] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:bg-[#EFF4F9] disabled:opacity-60',
  textarea:
    'mt-1.5 min-h-20 w-full rounded-xl border border-[#4988C4] bg-white p-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30',
  filterButton:
    'h-10 min-h-10 rounded-xl border border-[#4988C4] bg-white text-sm font-semibold text-[#0F2854] hover:border-[#1C4D8D] hover:bg-[#F4FBFD] [&[aria-expanded=true]]:border-[#1C4D8D]',
  label: 'block text-sm font-semibold text-[#0F2854]',
  helperText: 'mt-1.5 text-xs leading-relaxed text-[#1E3A5F]',
  infoBox:
    'rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3.5 text-xs leading-relaxed text-[#0F2854]',

  /** Nút bấm phân cấp rõ ràng đồng bộ ds.* */
  btnPrimary: ds.primaryButton,
  btnSecondary:
    'inline-flex h-10 min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-4 text-sm font-bold text-[#1C4D8D] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#0F2854] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
  btnSubtle:
    'inline-flex h-10 min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-4 text-sm font-bold text-[#1C4D8D] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#0F2854] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',

  /** Nút thao tác trên hàng bảng */
  btnRowPrimary:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#4988C4] bg-[#E7F3FB] px-3 text-[13px] font-bold text-[#1C4D8D] transition-colors duration-150 not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#1C4D8D] not-disabled:hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50',
  btnRowNeutral:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-3 text-[13px] font-bold text-[#1C4D8D] transition-colors duration-150 not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E7F3FB] not-disabled:hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50',
  btnRowDanger:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#d45b66] bg-[#fff0f1] px-3 text-[13px] font-bold text-[#a32232] transition-colors duration-150 not-disabled:hover:border-[#a32232] not-disabled:hover:bg-[#ffe1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a32232] disabled:opacity-50',
  btnRowSuccess:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#b7e4cf] bg-[#e8f8f1] px-3 text-[13px] font-bold text-[#14765e] transition-colors duration-150 not-disabled:hover:border-[#14765e] not-disabled:hover:bg-[#d5f3e6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14765e] disabled:opacity-50',

  /** Nút mobile full-height (>= 44px touch target) */
  btnMobilePrimary:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#E7F3FB] px-3 text-sm font-bold text-[#1C4D8D] transition-colors duration-150 not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#1C4D8D] not-disabled:hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50',
  btnMobileNeutral:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-sm font-bold text-[#1C4D8D] transition-colors duration-150 not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E7F3FB] not-disabled:hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50',
  btnMobileDanger:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#d45b66] bg-[#fff0f1] px-3 text-sm font-bold text-[#a32232] transition-colors duration-150 not-disabled:hover:border-[#a32232] not-disabled:hover:bg-[#ffe1e5] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a32232] disabled:opacity-50',
  btnMobileSuccess:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#b7e4cf] bg-[#e8f8f1] px-3 text-sm font-bold text-[#14765e] transition-colors duration-150 not-disabled:hover:border-[#14765e] not-disabled:hover:bg-[#d5f3e6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14765e] disabled:opacity-50',

  /** Badge trạng thái đồng nhất ds.*Chip */
  badgeInfo:
    'inline-flex items-center gap-1 rounded-full border border-[#9EB7D2] bg-[#edf5fd] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D] tabular-nums',
  badgeSuccess: ds.successChip,
  badgeWarning:
    'inline-flex items-center gap-1 rounded-full border border-[#F1CE87] bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 tabular-nums',
  badgeDanger:
    'inline-flex items-center gap-1 rounded-full border border-[#f3c2c8] bg-rose-50 px-2.5 py-0.5 text-xs font-bold text-rose-800 tabular-nums',
  badgeNeutral: ds.mutedChip,

  /** Hiệu ứng mũi tên trượt mượt theo hover card/nút */
  arrowGlide:
    'transition-transform duration-150 group-hover:translate-x-1 motion-reduce:transform-none',
} as const
