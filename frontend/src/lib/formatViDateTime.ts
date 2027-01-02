const clock = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function formatViClock(value: string) {
  const time = Date.parse(value)
  return Number.isFinite(time) ? clock.format(time) : '—'
}

/** Preserve each screen's date precision and time zone. */
export function formatViDateTime(date: Date, options?: Intl.DateTimeFormatOptions) {
  if (!Number.isFinite(date.getTime())) return date.toLocaleString('vi-VN', options)
  const formatter = new Intl.DateTimeFormat('vi-VN', options ?? {
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  })
  const parts = formatter.formatToParts(date)
  const isClock = (type: string) => ['hour', 'minute', 'second', 'dayPeriod'].includes(type)
  return parts.map(({ type, value }, index) => {
    if (type === 'literal' && index > 0 && index < parts.length - 1 &&
        isClock(parts[index - 1].type) !== isClock(parts[index + 1].type)) {
      return ' · '
    }
    return value
  }).join('')
}
