export const adminUi = {
  /** Khung nội dung chính (bảng, form card, panel chẩn đoán) */
  card: 'overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.06)]',
  cardPadded:
    'rounded-2xl border border-[#9EB7D2] bg-white p-5 shadow-[0_1px_3px_rgba(15,40,84,0.06)]',
  subCard: 'rounded-xl border border-[#94A3B8] bg-[#f7fafd] p-4',
  mobileCard: 'rounded-xl border border-[#94A3B8] bg-white p-4 shadow-[0_1px_2px_rgba(15,40,84,0.04)]',

  /** Thanh tiêu đề phụ của section (khi trang có >= 2 nhóm nội dung) */
  sectionBar:
    'flex flex-col gap-3 border-b border-[#9EB7D2] bg-[linear-gradient(180deg,#BDE8F5_0%,#E7F3FC_100%)] p-5 sm:flex-row sm:items-center sm:justify-between',
  sectionTitle: 'text-base font-bold tracking-[-0.01em] text-[#0F2854]',
  sectionCount:
    'inline-flex items-center rounded-full border border-[#9EB7D2] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D] tabular-nums',

  /** Thanh công cụ lọc / tìm kiếm */
  toolbar:
    'flex flex-col gap-3 border-b border-[#CBD8E6] bg-[#f8fbfe] p-5 sm:flex-row sm:flex-wrap sm:items-center',

  /** Bảng dữ liệu rõ nét */
  table: 'w-full text-left text-sm text-[#0F2854]',
  thead: 'border-b border-[#9EB7D2] bg-[#D7EAF8] text-xs font-semibold uppercase tracking-[0.03em] text-[#0F2854]',
  tbody: 'divide-y divide-[#CBD8E6] bg-white',
  tr: 'transition-colors duration-150 hover:bg-[#f2f8fe] motion-reduce:transition-none',

  /** Input / Select / Textarea sắc nét */
  input:
    'h-11 min-h-11 w-full min-w-0 rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-normal text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/20',
  textarea:
    'mt-1.5 min-h-20 w-full rounded-xl border border-[#4988C4] bg-white p-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#1C4D8D]/20',
  filterButton:
    'min-h-11 rounded-xl border border-[#4988C4] bg-white text-sm font-medium text-[#0F2854] hover:border-[#1C4D8D]',
  label: 'block text-sm font-semibold text-[#0F2854]',
  helperText: 'mt-1.5 text-xs leading-relaxed text-[#1E3A5F]',
  infoBox: 'rounded-xl border border-[#9EB7D2] bg-[#f4f8fc] p-3.5 text-xs leading-relaxed text-[#1E3A5F]',

  /** Nút bấm phân cấp rõ ràng */
  btnPrimary:
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnSecondary:
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-[#7290B0] bg-white px-3.5 text-sm font-medium text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#eef6fd] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnSubtle:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3.5 text-sm font-medium text-[#1E3A5F] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#eef6fd] hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',

  /** Nút thao tác trên hàng bảng */
  btnRowPrimary:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#4988C4] bg-[#E3F1FC] px-3 text-[13px] font-semibold text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#1C4D8D] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnRowNeutral:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-[#7290B0] bg-white px-3 text-[13px] font-medium text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#eef6fd] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnRowDanger:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-rose-500 bg-rose-50 px-3 text-[13px] font-semibold text-rose-700 transition-colors duration-150 hover:border-rose-600 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50 motion-reduce:transition-none',
  btnRowSuccess:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-50 px-3 text-[13px] font-semibold text-emerald-800 transition-colors duration-150 hover:border-emerald-700 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 motion-reduce:transition-none',

  /** Nút mobile full-height (>= 44px touch target) */
  btnMobilePrimary:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-[#E3F1FC] px-3 text-sm font-semibold text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#1C4D8D] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnMobileNeutral:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-sm font-medium text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#eef6fd] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transition-none',
  btnMobileDanger:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-rose-500 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition-colors duration-150 hover:border-rose-600 hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50 motion-reduce:transition-none',
  btnMobileSuccess:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 transition-colors duration-150 hover:border-emerald-700 hover:bg-emerald-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 motion-reduce:transition-none',

  /** Badge trạng thái (bo tròn pill để tách hẳn với nút bấm) */
  badgeInfo:
    'inline-flex items-center gap-1 rounded-full border border-[#94b8da] bg-[#edf5fd] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D]',
  badgeSuccess:
    'inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800',
  badgeWarning:
    'inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800',
  badgeDanger:
    'inline-flex items-center gap-1 rounded-full border border-rose-300 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800',
  badgeNeutral:
    'inline-flex items-center gap-1 rounded-full border border-[#B6C7DA] bg-[#F1F5FA] px-2.5 py-0.5 text-xs font-semibold text-[#1E3A5F]',
} as const
