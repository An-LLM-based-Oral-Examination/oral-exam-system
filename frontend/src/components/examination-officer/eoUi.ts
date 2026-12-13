import '@/styles/eoPortal.css'

/**
 * Hệ token giao diện đồng bộ khuôn màu học thuật OralExam AI (#0F2854 / #1C4D8D / #4988C4 / #D7F1F8 / #EFF4F9)
 * dành riêng cho Cổng Khảo thí & Phúc khảo: có điểm nhấn rõ ràng, bề mặt sáng sạch, số liệu tabular-nums và chuyển động GPU 60 FPS.
 */
export const eoUi = {
  page: 'space-y-4',

  /** Dải tiêu đề đầu trang gọn gàng hiện đại — viền sắc nét rõ ranh giới */
  pageHeader:
    'eo-header-strip relative isolate flex flex-col gap-2.5 overflow-hidden rounded-xl border-[1.5px] border-[#5E8EC2] px-4 py-2.5 text-[#0F2854] shadow-[0_1px_0_rgba(255,255,255,0.85)_inset,0_6px_18px_-10px_rgba(15,40,84,0.2)] sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:py-3',
  pageTitle: 'text-[15.5px] leading-snug font-bold tracking-[-0.015em] text-[#0F2854] sm:text-base',
  pageSubtitle: 'mt-0.5 text-xs leading-snug text-[#3A5A80]',
  bannerPill:
    'inline-flex items-center gap-1.5 rounded-full border border-[#6DA2DA] bg-[#D4E9FC] px-2.5 py-0.5 text-xs font-semibold text-[#113D75] tabular-nums',
  bannerBtnPrimary:
    'eo-btn-sheen inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-[linear-gradient(135deg,#1C4D8D_0%,#2463C9_100%)] px-3.5 text-xs font-semibold text-white shadow-[0_6px_14px_-4px_rgba(36,99,201,0.48)] transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:-translate-y-0.5 not-disabled:hover:bg-[linear-gradient(135deg,#0F2854_0%,#1C4D8D_100%)] not-disabled:hover:shadow-[0_10px_20px_-6px_rgba(15,40,84,0.45)] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',
  bannerBtnOutline:
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#5C8CC0] bg-white px-3 text-xs font-semibold text-[#154580] shadow-[0_1px_3px_rgba(15,40,84,0.06)] transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',

  /** Khối card cấp 1 sáng sạch nổi khối trên nền eo-canvas với viền 1.5px rõ ranh giới */
  card: 'overflow-hidden rounded-2xl border-[1.5px] border-[#6392C4] bg-white shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_8px_24px_-12px_rgba(15,40,84,0.16),0_2px_6px_rgba(15,40,84,0.06)]',
  cardPadded:
    'rounded-2xl border-[1.5px] border-[#6392C4] bg-white p-5 sm:p-6 shadow-[0_1px_0_rgba(255,255,255,0.9)_inset,0_8px_24px_-12px_rgba(15,40,84,0.16),0_2px_6px_rgba(15,40,84,0.06)]',
  /** Khay nền xanh băng sâu vừa để các thẻ item màu trắng bên trong bật rõ viền */
  cardGridWell: 'bg-[linear-gradient(180deg,#DFECF9_0%,#E8F2FC_100%)] p-4 sm:p-5',

  /** Header section ánh xanh băng dịu — phân cách rõ với thân card */
  cardHeader:
    'border-b-[1.5px] border-[#78A5D4] bg-[linear-gradient(180deg,#DFEEFC_0%,#EEF6FD_100%)] px-5 py-3.5',
  cardTitle: 'text-[15px] font-bold tracking-[-0.015em] text-[#0F2854]',
  cardHint: 'mt-0.5 text-xs font-normal text-[#3A5A80]',
  cardFooter: 'border-t-[1.5px] border-[#7FAAD6] bg-[#EDF5FD] px-5 py-3 text-xs text-[#2B476B]',

  /** Thẻ con bên trong card — viền 1.5px sắc nét, phân tách rõ từng mục */
  subCard:
    'rounded-xl border-[1.5px] border-[#6897C8] bg-white shadow-[0_2px_8px_rgba(15,40,84,0.09)] transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
  subCardInteractive:
    'eo-spotlight rounded-xl border-[1.5px] border-[#5F8FC2] bg-white shadow-[0_3px_10px_rgba(15,40,84,0.1),0_1px_3px_rgba(15,40,84,0.08)] transition-[border-color,background-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-[#1C4D8D] hover:ring-2 hover:ring-[#1C4D8D]/20 hover:shadow-[0_16px_30px_-10px_rgba(15,40,84,0.24)] active:translate-y-0 active:scale-[0.985] motion-reduce:transform-none motion-reduce:transition-none',

  /** Khối lồng nhau bên trong modal/panel: luân phiên Trắng ↔ Xanh băng ↔ Viền 1.5px sắc nét */
  modalSection:
    'rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#F1F7FD] shadow-[0_1px_3px_rgba(15,40,84,0.06)]',
  insetBox:
    'rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] shadow-[0_1px_2px_rgba(15,40,84,0.05)_inset]',
  innerCard:
    'rounded-xl border-[1.5px] border-[#6897C8] bg-white shadow-[0_2px_6px_rgba(15,40,84,0.08)]',
  innerDivider: 'divide-[#9ABCE0]',

  /** Thẻ chỉ số (KPI) có thể bấm — gọn gàng, khung viền 1.5px rõ nét + cursor spotlight 60 FPS */
  statCard:
    'eo-spotlight group flex flex-col justify-between rounded-xl border-[1.5px] border-[#6392C4] bg-[linear-gradient(180deg,#EDF6FE_0%,#FFFFFF_42%,#FFFFFF_100%)] px-4 py-3 shadow-[0_1px_0_#fff_inset,0_4px_14px_-4px_rgba(15,40,84,0.1)] transition-[border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-1 hover:border-[#1C4D8D] hover:ring-2 hover:ring-[#1C4D8D]/20 hover:shadow-[0_16px_30px_-10px_rgba(15,40,84,0.24)] active:translate-y-0 active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none',
  /** Thẻ chỉ số (KPI) tĩnh chỉ đọc — gọn gàng, giữ cùng khung viền sắc nét */
  statCardStatic:
    'flex flex-col justify-between rounded-xl border-[1.5px] border-[#6392C4] bg-[linear-gradient(180deg,#EDF6FE_0%,#FFFFFF_42%,#FFFFFF_100%)] px-4 py-3 shadow-[0_1px_0_#fff_inset,0_4px_14px_-4px_rgba(15,40,84,0.1)]',

  /** Trạng thái nhấn rõ đúng mục cần chú ý */
  focusReady: 'border-[#1C4D8D] ring-2 ring-[#2463C9]/22',
  focusWarn: 'border-amber-400 bg-amber-50/85',
  focusDanger: 'border-rose-400 bg-rose-50/85',
  focusSuccess: 'border-emerald-400 bg-emerald-50/75',

  /** Nút bấm phân cấp rõ ràng + hiệu ứng nhấn xúc giác (tương thích cả <button> lẫn <Link>) */
  btnPrimary:
    'eo-btn-sheen inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[linear-gradient(135deg,#1C4D8D_0%,#2463C9_100%)] px-4 text-sm font-semibold text-white shadow-[0_6px_16px_-4px_rgba(36,99,201,0.46)] transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:-translate-y-0.5 not-disabled:hover:bg-[linear-gradient(135deg,#0F2854_0%,#1C4D8D_100%)] not-disabled:hover:shadow-[0_10px_22px_-6px_rgba(15,40,84,0.45)] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',
  btnOutline:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#5C8CC0] bg-white px-3.5 text-sm font-semibold text-[#154580] shadow-[0_1px_2px_rgba(15,40,84,0.05)] transition-[border-color,background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-[#1C4D8D] not-disabled:hover:bg-[#E4F2FC] not-disabled:hover:text-[#0F2854] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',
  btnDangerSoft:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 text-sm font-semibold text-[#B8344B] transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-rose-300 not-disabled:hover:bg-rose-100/85 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',
  btnDanger:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-[#B8344B] px-4 text-sm font-semibold text-white shadow-[0_6px_14px_-4px_rgba(184,52,75,0.34)] transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:bg-[#9C2A3F] not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',
  btnDangerOutline:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-300/90 bg-white px-3 text-sm font-semibold text-[#B8344B] transition-[border-color,background-color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] not-disabled:hover:border-rose-400 not-disabled:hover:bg-rose-50 not-disabled:active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none motion-reduce:transition-none',

  /** Input, Textarea & Select 40px căn giữa dọc hoàn hảo, viền 1.5px sắc nét */
  inputField:
    'h-10 w-full min-w-0 max-w-full rounded-xl border-[1.5px] border-[#6997C6] bg-white px-3 text-sm font-medium text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] outline-none placeholder:font-normal placeholder:text-[#526D8F] transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22 disabled:cursor-not-allowed disabled:bg-[#F3F8FD] disabled:opacity-60',
  textareaField:
    'h-auto w-full min-w-0 max-w-full rounded-xl border-[1.5px] border-[#6997C6] bg-white px-3 py-2.5 text-sm font-normal text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] outline-none placeholder:text-[#526D8F] transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22 disabled:cursor-not-allowed disabled:bg-[#F3F8FD] disabled:opacity-60',
  selectField:
    'eo-styled-select h-10 w-full min-w-0 max-w-full cursor-pointer rounded-xl border-[1.5px] border-[#6997C6] bg-white pl-3 text-sm font-semibold text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] outline-none transition-[border-color,box-shadow,background-color] duration-150 hover:border-[#1C4D8D] hover:bg-[#F5FAFE] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#2463C9]/22 disabled:cursor-not-allowed disabled:bg-[#F3F8FD] disabled:opacity-60',
  filterButton:
    'h-10 min-h-10 rounded-xl border-[1.5px] border-[#6997C6] bg-white text-sm font-semibold text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] hover:border-[#1C4D8D] hover:bg-[#F5FAFE] [&[aria-expanded=true]]:border-[#1C4D8D]',

  /** Nhãn trạng thái bo gọn, tương phản tươi rõ phân biệt với nút bấm */
  pillNeutral:
    'inline-flex items-center gap-1 rounded-full border border-[#9BBCE0] bg-[#E2EEF9] px-2.5 py-0.5 text-xs font-semibold text-[#264266] tabular-nums',
  pillBrand:
    'inline-flex items-center gap-1 rounded-full border border-[#6DA3DC] bg-[#D8ECFD] px-2.5 py-0.5 text-xs font-semibold text-[#113D75] tabular-nums',
  pillTeal:
    'inline-flex items-center gap-1 rounded-full border border-[#62BAD2] bg-[#D8F3FA] px-2.5 py-0.5 text-xs font-semibold text-[#0B5A70] tabular-nums',
  pillSuccess:
    'inline-flex items-center gap-1 rounded-full border border-[#52BD95] bg-[#D5F5E7] px-2.5 py-0.5 text-xs font-semibold text-[#0A5E44] tabular-nums',
  pillWarning:
    'inline-flex items-center gap-1 rounded-full border border-[#E3A93E] bg-[#FDEEC9] px-2.5 py-0.5 text-xs font-semibold text-[#8B4B03] tabular-nums',
  pillDanger:
    'inline-flex items-center gap-1 rounded-full border border-[#E68A9C] bg-[#FCDDE3] px-2.5 py-0.5 text-xs font-semibold text-[#A61C34] tabular-nums',

  /** Bảng dữ liệu rõ ranh giới hàng & đầu bảng */
  tableHead: 'border-b-[1.5px] border-[#78A5D4] bg-[#E3F0FC] text-xs font-semibold text-[#153661]',
  tableBody: 'divide-y divide-[#B5D0EA] bg-white',
  tableRow: 'transition-colors duration-150 hover:bg-[#EEF6FE]',

  /** Hiệu ứng mũi tên trượt mượt theo hover card/nút */
  arrowGlide:
    'transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:translate-x-1.5 motion-reduce:transform-none motion-reduce:transition-none',
} as const
