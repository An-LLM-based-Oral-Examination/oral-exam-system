/** Shared gradient, border and shadow palette for colored content cards. */
export const coloredCardTones = {
  blue: 'border-[#7AA9D8] bg-[linear-gradient(145deg,#e9f5fc_0%,#cae3f5_100%)] shadow-[0_8px_18px_rgba(28,77,141,0.14)]',
  green: 'border-[#6BBF9B] bg-[linear-gradient(145deg,#e8f7f1_0%,#c6ebd9_100%)] shadow-[0_8px_18px_rgba(22,131,106,0.13)]',
  violet: 'border-[#A990DC] bg-[linear-gradient(145deg,#f2eafc_0%,#ddcef7_100%)] shadow-[0_8px_18px_rgba(109,76,196,0.13)]',
  amber: 'border-[#D9AF5B] bg-[linear-gradient(145deg,#fff8e7_0%,#f8e4b2_100%)] shadow-[0_8px_18px_rgba(194,106,18,0.13)]',
  rose: 'border-[#DF8EB8] bg-[linear-gradient(145deg,#fff0f6_0%,#f8d5e5_100%)] shadow-[0_8px_18px_rgba(194,65,91,0.13)]',
} as const

/** Stronger backgrounds for selected cards; keep the shared border and shadow. */
export const selectedCardBackgrounds = {
  blue: 'bg-[linear-gradient(145deg,#d8ecfa_0%,#b4d7ef_100%)]',
  green: 'bg-[linear-gradient(145deg,#e0f4eb_0%,#b9e4d0_100%)]',
  violet: 'bg-[linear-gradient(145deg,#e9ddf9_0%,#cbb6ef_100%)]',
  amber: 'bg-[linear-gradient(145deg,#fff4db_0%,#f5dca0_100%)]',
  rose: 'bg-[linear-gradient(145deg,#fde8f1_0%,#f4c8dc_100%)]',
} as const
