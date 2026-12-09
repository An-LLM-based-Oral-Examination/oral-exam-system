/**
 * Bộ token giao diện Soft Precision Tech (v5) dành riêng cho Cổng Khảo thí & Phúc khảo.
 * Giữ viền xanh kính rõ khối, bo góc mềm mại (rounded-2xl / rounded-xl / rounded-full),
 * chiều sâu ánh sáng tinh tế và focus halo đúng điểm cần thao tác — 0 vạch line trang trí 3px.
 */
export const eoUi = {
  page: 'space-y-5',

  /** Khối card cấp 1 nổi mềm trên nền canvas xanh nhạt */
  card: 'overflow-hidden rounded-2xl border border-[#4988C4]/30 bg-white/97 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_1px_2px_rgba(15,40,84,0.04),0_8px_24px_-10px_rgba(28,77,141,0.11)]',
  cardPadded:
    'rounded-2xl border border-[#4988C4]/30 bg-white/97 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_1px_2px_rgba(15,40,84,0.04),0_8px_24px_-10px_rgba(28,77,141,0.11)]',

  /** Header section rửa xanh dịu đồng bộ nhận diện hệ thống */
  cardHeader:
    'border-b border-[#4988C4]/18 bg-[linear-gradient(180deg,rgba(235,246,253,0.62)_0%,rgba(255,255,255,0.96)_100%)] px-5 py-4',
  cardTitle: 'text-[15px] font-semibold tracking-[-0.01em] text-[#0F2854]',
  cardHint: 'mt-0.5 text-xs font-normal text-[#526D8F]',
  cardFooter:
    'border-t border-[#4988C4]/16 bg-[#F5F9FE] px-5 py-3 text-xs text-[#223E66]',

  /** Thẻ con bên trong card (phòng thi, điều kiện, tóm tắt) */
  subCard:
    'rounded-xl border border-[#4988C4]/25 bg-[linear-gradient(180deg,#FFFFFF_0%,#F9FCFF_100%)] shadow-[0_1px_3px_rgba(15,40,84,0.04)] transition duration-200 motion-reduce:transition-none',
  subCardInteractive:
    'rounded-2xl border border-[#4988C4]/28 bg-[linear-gradient(180deg,#FFFFFF_0%,#F9FCFF_100%)] shadow-[0_1px_3px_rgba(15,40,84,0.04)] transition duration-200 hover:-translate-y-0.5 hover:border-[#1C4D8D]/48 hover:bg-white hover:shadow-[0_10px_24px_-10px_rgba(28,77,141,0.18)] motion-reduce:transform-none',

  /** Thẻ chỉ số (KPI) sạch sẽ — không nền màu cầu vồng */
  statCard:
    'group flex flex-col justify-between rounded-2xl border border-[#4988C4]/30 bg-white/97 px-5 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.96),0_1px_2px_rgba(15,40,84,0.04),0_8px_24px_-10px_rgba(28,77,141,0.11)] transition duration-200 hover:-translate-y-0.5 hover:border-[#1C4D8D]/45 hover:shadow-[inset_0_1px_0_#fff,0_4px_12px_rgba(15,40,84,0.05),0_14px_28px_-10px_rgba(28,77,141,0.16)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none',

  /** Focus Halo tiết chế cho đúng mục cần chú ý / thao tác */
  focusReady:
    'border-[#1C4D8D]/48 shadow-[inset_0_1px_0_#fff,0_0_0_3px_rgba(28,77,141,0.09),0_12px_26px_-10px_rgba(28,77,141,0.18)]',
  focusWarn:
    'border-amber-500/45 bg-[linear-gradient(180deg,#FFFDF5_0%,#FFF6E0_100%)] shadow-[0_0_0_3px_rgba(217,119,6,0.09),0_6px_16px_-6px_rgba(180,114,15,0.16)]',
  focusDanger:
    'border-rose-500/35 bg-[linear-gradient(180deg,#FFF7F8_0%,#FDECEF_100%)]',
  focusSuccess:
    'border-emerald-600/35 bg-[linear-gradient(180deg,#F2FCF7_0%,#E7F7EF_100%)] shadow-[0_0_0_3px_rgba(20,118,94,0.08)]',

  /** Nút bấm mềm mại có chiều sâu ánh sáng */
  btnPrimary:
    'inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-[#18437B] bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] px-4 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_3px_10px_-2px_rgba(28,77,141,0.34)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[linear-gradient(180deg,#1C4D8D_0%,#143A6B_100%)] enabled:hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_6px_14px_-3px_rgba(15,40,84,0.34)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
  btnOutline:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4]/40 bg-white px-4 text-sm font-medium text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.04)] transition duration-200 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F1F7FD] enabled:hover:text-[#1C4D8D] enabled:hover:shadow-[0_2px_8px_rgba(28,77,141,0.10)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
  btnDangerSoft:
    'inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-rose-500/32 bg-[linear-gradient(180deg,#FFF5F6_0%,#FDECEF_100%)] px-4 text-sm font-semibold text-[#B8344B] shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] transition duration-200 enabled:hover:border-rose-500/55 enabled:hover:bg-[#FADCE0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none',

  /** Input & Select mềm mại (tương thích native <select> kèm chevron SVG) */
  inputField:
    'min-h-10 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4]/40 bg-white px-3.5 text-sm font-medium text-[#0F2854] shadow-[0_1px_2px_rgba(15,40,84,0.03)] outline-none placeholder:font-normal placeholder:text-[#526D8F] transition duration-200 hover:border-[#1C4D8D]/60 focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#1C4D8D]/12 disabled:cursor-not-allowed disabled:opacity-50',
  selectField:
    'min-h-10 w-full min-w-0 max-w-full cursor-pointer appearance-none rounded-xl border border-[#4988C4]/40 bg-white py-2 pr-9 pl-3.5 text-sm font-medium text-[#0F2854] shadow-[inset_0_1px_0_rgba(255,255,255,0.9),0_1px_3px_rgba(15,40,84,0.04)] outline-none transition duration-200 hover:border-[#1C4D8D]/65 hover:bg-[#F8FBFF] focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#1C4D8D]/12 disabled:cursor-not-allowed disabled:opacity-50',

  /** Nhãn trạng thái dạng pill bo tròn tách hẳn với nút bấm */
  pillNeutral:
    'inline-flex items-center gap-1 rounded-full border border-[#4988C4]/22 bg-[#F1F6FB] px-2.5 py-0.5 text-xs font-medium text-[#314C70]',
  pillBrand:
    'inline-flex items-center gap-1 rounded-full border border-[#1C4D8D]/24 bg-[#EAF4FD] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D]',
  pillSuccess:
    'inline-flex items-center gap-1 rounded-full border border-emerald-600/26 bg-[#E9F8F1] px-2.5 py-0.5 text-xs font-semibold text-[#126E57]',
  pillWarning:
    'inline-flex items-center gap-1 rounded-full border border-amber-500/32 bg-[#FFF7E6] px-2.5 py-0.5 text-xs font-semibold text-[#8A5307]',
  pillDanger:
    'inline-flex items-center gap-1 rounded-full border border-rose-500/28 bg-[#FDF0F2] px-2.5 py-0.5 text-xs font-semibold text-[#B8344B]',

  /** Bảng dữ liệu mềm gọn */
  tableHead:
    'border-b border-[#4988C4]/22 bg-[#F4F8FD] text-xs font-semibold text-[#526D8F]',
  tableBody: 'divide-y divide-[#4988C4]/15 bg-white',
  tableRow: 'transition-colors duration-150 hover:bg-[#F6FAFE]',
} as const
