import '@/styles/eoPortal.css'

/**
 * Hệ token giao diện đồng bộ khuôn màu học thuật OralExam AI (#0F2854 / #1C4D8D / #2463C9 / #4988C4)
 * dành riêng cho Cổng Quản trị viên: viền 1.5px sắc nét, bề mặt nổi khối, số liệu tabular-nums và chuyển động GPU 60 FPS.
 */
export const adminUi = {
  /** Khung nội dung chính (bảng, form card, panel chẩn đoán) */
  card: 'overflow-hidden rounded-2xl border-[1.5px] border-[#6392C4] bg-white shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_8px_24px_-12px_rgba(15,40,84,0.16),0_2px_6px_rgba(15,40,84,0.06)]',
  cardPadded:
    'rounded-2xl border-[1.5px] border-[#6392C4] bg-white p-5 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_8px_24px_-12px_rgba(15,40,84,0.16),0_2px_6px_rgba(15,40,84,0.06)]',
  /** Khay nền xanh băng dịu để các thẻ item màu trắng bên trong bật rõ viền */
  cardWell: 'bg-[linear-gradient(180deg,#DFECF9_0%,#E8F2FC_100%)] p-4 sm:p-5',
  subCard:
    'rounded-xl border-[1.5px] border-[#6897C8] bg-white p-4 shadow-[0_2px_8px_rgba(15,40,84,0.08)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
  subCardInteractive:
    'eo-spotlight rounded-xl border-[1.5px] border-[#5F8FC2] bg-white p-4 shadow-[0_3px_10px_rgba(15,40,84,0.09)] transition-[border-color,background-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:ring-2 hover:ring-[#1C4D8D]/20 hover:shadow-[0_14px_26px_-10px_rgba(15,40,84,0.22)] active:translate-y-0 active:scale-[0.99] motion-reduce:transform-none motion-reduce:transition-none',
  mobileCard:
    'rounded-xl border-[1.5px] border-[#6897C8] bg-white p-4 shadow-[0_2px_8px_rgba(15,40,84,0.08)]',
  insetBox:
    'rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] shadow-[0_1px_2px_rgba(15,40,84,0.05)_inset]',
  innerCard:
    'rounded-xl border-[1.5px] border-[#6897C8] bg-white shadow-[0_2px_6px_rgba(15,40,84,0.08)]',

  /** Thanh tiêu đề phụ của section (khi trang có >= 2 nhóm nội dung) */
  sectionBar:
    'flex flex-col gap-3 border-b-[1.5px] border-[#78A5D4] bg-[linear-gradient(180deg,#DFEEFC_0%,#EEF6FD_100%)] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between',
  sectionTitle: 'text-[15px] font-bold tracking-[-0.015em] text-[#0F2854]',
  sectionCount:
    'inline-flex items-center rounded-full border border-[#6DA3DC] bg-[#D8ECFD] px-2.5 py-0.5 text-xs font-semibold text-[#113D75] tabular-nums',

  /** Thanh công cụ lọc / tìm kiếm */
  toolbar:
    'flex flex-col gap-3 border-b-[1.5px] border-[#7EAAD6] bg-[#F4F9FD] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:px-5',

  /** Bảng dữ liệu rõ nét */
  table: 'w-full text-left text-sm text-[#0F2854]',
  thead:
    'border-b-[1.5px] border-[#78A5D4] bg-[#E3F0FC] text-xs font-semibold uppercase tracking-[0.03em] text-[#153661]',
  tbody: 'divide-y divide-[#B5D0EA] bg-white',
  tr: 'transition-colors duration-150 hover:bg-[#EEF6FE] motion-reduce:transition-none',

  /** Input / Select / Textarea sắc nét 40px đồng nhất với FilterDropMenu */
  input:
    'h-10 min-h-10 w-full min-w-0 rounded-xl border-[1.5px] border-[#6997C6] bg-white px-3 text-sm font-medium text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] placeholder:font-normal placeholder:text-[#526D8F] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22 disabled:cursor-not-allowed disabled:bg-[#F3F8FD] disabled:opacity-60',
  select:
    'eo-styled-select h-10 min-h-10 w-full min-w-0 max-w-full cursor-pointer rounded-xl border-[1.5px] border-[#6997C6] bg-white pl-3 text-sm font-semibold text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] outline-none transition-[border-color,box-shadow,background-color] duration-150 hover:border-[#1C4D8D] hover:bg-[#F5FAFE] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22 disabled:cursor-not-allowed disabled:bg-[#F3F8FD] disabled:opacity-60',
  textarea:
    'mt-1.5 min-h-20 w-full rounded-xl border-[1.5px] border-[#6997C6] bg-white p-3 text-sm text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] placeholder:text-[#526D8F] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22',
  filterButton:
    'h-10 min-h-10 rounded-xl border-[1.5px] border-[#6997C6] bg-white text-sm font-semibold text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] hover:border-[#1C4D8D] hover:bg-[#F5FAFE] [&[aria-expanded=true]]:border-[#1C4D8D]',
  label: 'block text-sm font-semibold text-[#0F2854]',
  helperText: 'mt-1.5 text-xs leading-relaxed text-[#3A5A80]',
  infoBox:
    'rounded-xl border-[1.5px] border-[#7EAAD6] bg-[#EDF5FD] p-3.5 text-xs leading-relaxed text-[#1E3A5F]',

  /** Nút bấm phân cấp rõ ràng + hiệu ứng sheen & nhấn xúc giác */
  btnPrimary:
    'eo-btn-sheen inline-flex h-10 min-h-10 items-center justify-center gap-2 rounded-xl bg-[linear-gradient(135deg,#1C4D8D_0%,#2463C9_100%)] px-4 text-sm font-semibold text-white shadow-[0_6px_16px_-4px_rgba(36,99,201,0.46)] transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:-translate-y-0.5 not-disabled:hover:bg-[linear-gradient(135deg,#0F2854_0%,#1C4D8D_100%)] not-disabled:hover:shadow-[0_10px_22px_-6px_rgba(15,40,84,0.45)] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnSecondary:
    'inline-flex h-10 min-h-10 items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#7290B0] bg-white px-3.5 text-sm font-semibold text-[#154580] shadow-[0_1px_2px_rgba(15,40,84,0.05)] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnSubtle:
    'inline-flex h-10 min-h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#7290B0] bg-white px-3.5 text-sm font-semibold text-[#1E3A5F] shadow-[0_1px_2px_rgba(15,40,84,0.04)] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',

  /** Nút thao tác trên hàng bảng */
  btnRowPrimary:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-[#4988C4] bg-[#E3F1FC] px-3 text-[13px] font-semibold text-[#0F2854] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#1C4D8D] not-disabled:hover:text-white not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnRowNeutral:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-[#7290B0] bg-white px-3 text-[13px] font-semibold text-[#154580] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnRowDanger:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-rose-500 bg-rose-50 px-3 text-[13px] font-semibold text-rose-700 transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-rose-600 not-disabled:hover:bg-rose-100 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnRowSuccess:
    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border-[1.5px] border-emerald-600 bg-emerald-50 px-3 text-[13px] font-semibold text-emerald-800 transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-emerald-700 not-disabled:hover:bg-emerald-100 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',

  /** Nút mobile full-height (>= 44px touch target) */
  btnMobilePrimary:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#4988C4] bg-[#E3F1FC] px-3 text-sm font-semibold text-[#0F2854] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#1C4D8D] not-disabled:hover:text-white not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnMobileNeutral:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#7290B0] bg-white px-3 text-sm font-semibold text-[#154580] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnMobileDanger:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-rose-500 bg-rose-50 px-3 text-sm font-semibold text-rose-700 transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-rose-600 not-disabled:hover:bg-rose-100 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',
  btnMobileSuccess:
    'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-emerald-600 bg-emerald-50 px-3 text-sm font-semibold text-emerald-800 transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-emerald-700 not-disabled:hover:bg-emerald-100 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700 disabled:opacity-50 motion-reduce:transform-none motion-reduce:transition-none',

  /** Badge trạng thái (bo tròn pill sắc nét, tách hẳn với nút bấm) */
  badgeInfo:
    'inline-flex items-center gap-1 rounded-full border border-[#6DA3DC] bg-[#edf5fd] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D] tabular-nums',
  badgeSuccess:
    'inline-flex items-center gap-1 rounded-full border border-[#52BD95] bg-[#D5F5E7] px-2.5 py-0.5 text-xs font-semibold text-[#0A5E44] tabular-nums',
  badgeWarning:
    'inline-flex items-center gap-1 rounded-full border border-[#E3A93E] bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 tabular-nums',
  badgeDanger:
    'inline-flex items-center gap-1 rounded-full border border-[#E68A9C] bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-800 tabular-nums',
  badgeNeutral:
    'inline-flex items-center gap-1 rounded-full border border-[#9BBCE0] bg-[#E2EEF9] px-2.5 py-0.5 text-xs font-semibold text-[#264266] tabular-nums',

  /** Hiệu ứng mũi tên trượt mượt theo hover card/nút */
  arrowGlide:
    'transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:translate-x-1.5 motion-reduce:transform-none motion-reduce:transition-none',
} as const
