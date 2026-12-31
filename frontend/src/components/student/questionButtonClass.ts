export function questionButtonClass(active: boolean, saved: boolean, draft = false) {
  return 'size-9 shrink-0 rounded-lg border text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 ' +
    (active ? 'border-[#1c4d8d] bg-[#1c4d8d] text-white'
      : saved ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
        : draft ? 'border-amber-300 bg-amber-50 text-amber-900'
          : 'border-[#cfdeef] hover:bg-blue-50')
}
