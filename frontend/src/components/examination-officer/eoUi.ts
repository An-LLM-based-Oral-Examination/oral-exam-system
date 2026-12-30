import { ds } from '@/design/system'

/**
 * Hệ token giao diện chuẩn hóa theo Calm Academic Depth của hệ thống (`design/system.ts`):
 * #0F2854 / #1C4D8D / #4988C4 / #BDE8F5 / #D7F1F8 / #EFF4F9, viền 1px #9EB7D2, nút chính đặc #1C4D8D.
 */
export const eoUi = {
  page: ds.page,

  /** Dải tiêu đề đầu trang đồng nhất ds.banner (navy Calm Academic Depth) */
  pageHeader: `${ds.banner} flex flex-col gap-3 px-5 py-4 text-white sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5`,
  pageTitle: 'text-lg leading-snug font-bold tracking-[-0.02em] text-white sm:text-xl',
  pageSubtitle: 'mt-1 text-xs leading-relaxed text-[#E2F1FA] sm:text-sm',
  bannerPill:
    'inline-flex items-center gap-1.5 rounded-full border border-white/45 bg-white/12 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums',
  bannerBtnPrimary:
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-bold text-[#0F2854] shadow-[0_6px_14px_rgba(15,40,84,0.2)] transition duration-150 not-disabled:hover:-translate-y-0.5 not-disabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
  bannerBtnOutline:
    'inline-flex h-9 items-center justify-center gap-1.5 rounded-xl border border-white/45 bg-white/10 px-3 text-xs font-bold text-white transition duration-150 not-disabled:hover:border-white not-disabled:hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none',

  /** Header xanh nhạt đồng bộ với các trang nghiệp vụ trong cổng. */
  contentPageHeader: `${ds.sectionHeader} rounded-2xl border border-[#9EB7D2] ${ds.panelShadow} flex flex-col gap-2.5 text-[#0F2854] sm:flex-row sm:items-center sm:justify-between`,
  contentPageTitle: ds.sectionTitle,
  contentPageSubtitle: ds.sectionHint,
  contentPagePill: ds.sectionBadge,
  contentPageIconWrap: ds.sectionIconWrap,
  contentPageIcon: ds.sectionIcon,
  contentPageActionPrimary: ds.primaryButton,
  contentPageActionOutline: ds.outlineButton,

  /** Khối card cấp 1 chuẩn ds.section (viền 1px #9EB7D2, nền trắng, shadow học thuật) */
  card: ds.section,
  cardPadded: `rounded-2xl border border-[#9EB7D2] bg-white p-5 sm:p-6 ${ds.panelShadow}`,
  /** Khay nền sáng dịu tách nhẹ card con */
  cardGridWell: 'bg-[#F4F8FC] p-4 sm:p-5',

  /** Header section đồng bộ 100% ds.sectionHeader (#BDE8F5 -> #E7F3FC) */
  cardHeader: ds.sectionHeader,
  cardTitle: 'text-base font-bold tracking-[-0.02em] text-[#0F2854] sm:text-lg',
  cardHint: 'mt-0.5 text-xs font-medium text-[#1E3A5F] sm:text-sm',
  cardFooter: 'border-t border-[#CBD8E6] bg-[#F4F8FC] px-5 py-3 text-xs text-[#1E3A5F]',

  /** Thẻ con bên trong card — viền 1px #9EB7D2 đồng nhất */
  subCard:
    'rounded-xl border border-[#9EB7D2] bg-white shadow-[0_2px_8px_rgba(15,40,84,0.06)] transition-colors duration-150 motion-reduce:transition-none',
  subCardInteractive:
    'rounded-xl border border-[#9EB7D2] bg-white shadow-[0_2px_8px_rgba(15,40,84,0.06)] transition duration-200 hover:-translate-y-0.5 hover:border-[#4988C4] hover:shadow-[0_12px_24px_rgba(15,40,84,0.14)] motion-reduce:transform-none motion-reduce:transition-none',

  /** Bề mặt card mềm đồng bộ với card môn/lớp ở các role khác. */
  softCard: ds.softCard,
  softCardShadow: ds.panelShadow,
  softCardHover: ds.softCardHover,
  softCardAccentWrap: ds.softCardAccentWrap,
  softCardAccentGlow: ds.softCardAccentGlow,
  softCardAccentLine: ds.softCardAccentLine,

  /** Khối lồng nhau bên trong modal/panel */
  modalSection: 'rounded-xl border border-[#9EB7D2] bg-[#F8FBFD]',
  insetBox: 'rounded-xl border border-[#9EB7D2] bg-[#EFF4F9]',
  innerCard: 'rounded-xl border border-[#9EB7D2] bg-white',
  innerDivider: 'divide-[#CBD8E6]',

  /** Thẻ chỉ số (KPI) — viền 1px #9EB7D2 chuẩn Calm Academic Depth */
  statCard:
    'group flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3.5 shadow-[0_1px_0_#fff_inset,0_4px_12px_rgba(15,40,84,0.08)] transition duration-200 hover:-translate-y-0.5 hover:border-[#4988C4] hover:shadow-[0_12px_24px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none',
  statCardStatic:
    'flex flex-col justify-between rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3.5 shadow-[0_1px_0_#fff_inset,0_4px_12px_rgba(15,40,84,0.08)]',

  /** Trạng thái nhấn rõ đúng mục cần chú ý */
  focusReady: 'border-[#1C4D8D] ring-2 ring-[#4988C4]/25',
  focusWarn: 'border-[#F1CE87] bg-[#FFF5DE]/75',
  focusDanger: 'border-[#f3c2c8] bg-[#fdecec]/80',
  focusSuccess: 'border-[#b7e4cf] bg-[#e8f8f1]/75',

  /** Nút bấm đồng bộ ds.primaryButton / ds.outlineButton / ds.dangerButton */
  btnPrimary: ds.primaryButton,
  btnOutline: ds.outlineButton,
  btnDangerSoft: ds.dangerOutlineButton,
  btnDanger: ds.dangerButton,
  btnDangerOutline: ds.dangerOutlineButton,

  /** Input, Textarea & Select đồng bộ ds.field (viền 1px #4988C4) */
  inputField:
    'h-10 w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-semibold text-[#0F2854] outline-none placeholder:font-medium placeholder:text-[#27476E] transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:bg-[#EFF4F9] disabled:opacity-60',
  textareaField:
    'h-auto w-full min-w-0 max-w-full rounded-xl border border-[#4988C4] bg-white px-3 py-2.5 text-sm font-normal text-[#0F2854] outline-none placeholder:text-[#27476E] transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:bg-[#EFF4F9] disabled:opacity-60',
  selectField:
    'h-10 w-full min-w-0 max-w-full cursor-pointer rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-semibold text-[#0F2854] outline-none transition-[border-color,box-shadow] duration-150 hover:border-[#1C4D8D] focus:border-[#1C4D8D] focus:ring-2 focus:ring-[#4988C4]/30 disabled:cursor-not-allowed disabled:bg-[#EFF4F9] disabled:opacity-60',
  filterButton:
    'h-10 min-h-10 rounded-xl border border-[#4988C4] bg-white text-sm font-semibold text-[#0F2854] hover:border-[#1C4D8D] hover:bg-[#F4FBFD] [&[aria-expanded=true]]:border-[#1C4D8D]',

  /** Nhãn trạng thái đồng bộ ds.*Chip */
  pillNeutral: ds.mutedChip,
  pillBrand: ds.infoChip,
  pillTeal: ds.infoChip,
  pillSuccess:
    'inline-flex items-center gap-1 rounded-full border border-[#b7e4cf] bg-[#D5F5E7] px-2.5 py-1 text-xs font-bold text-[#14765e] tabular-nums',
  pillWarning: ds.warningChip,
  pillDanger:
    'inline-flex items-center gap-1 rounded-full border border-[#f3c2c8] bg-[#FCDDE3] px-2.5 py-1 text-xs font-bold text-[#b8344b] tabular-nums',

  /** Bảng dữ liệu rõ ranh giới hàng & đầu bảng */
  tableHead: 'border-b border-[#9EB7D2] bg-[#E7F3FC] text-xs font-bold text-[#0F2854]',
  tableBody: 'divide-y divide-[#CBD8E6] bg-white',
  tableRow: 'transition-colors duration-150 hover:bg-[#F4FBFD]',

  /** Hiệu ứng mũi tên trượt mượt theo hover card/nút */
  arrowGlide:
    'transition-transform duration-150 group-hover:translate-x-1 motion-reduce:transform-none',
} as const
