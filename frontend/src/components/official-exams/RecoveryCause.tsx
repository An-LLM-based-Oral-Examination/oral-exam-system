const signals: Record<string, string> = {
  APP_CRASH: 'Ứng dụng dừng bất thường',
  EMERGENCY_EXIT: 'Thoát khẩn cấp',
  DEVICE_POWER: 'Thiết bị tạm ngừng hoạt động',
  NETWORK_LOSS: 'Gián đoạn kết nối',
}

export function RecoveryCause({ cause, evidenceCode, compact }: {
  cause?: string | null
  evidenceCode?: string | null
  compact?: boolean
}) {
  const label = cause === 'SYSTEM' ? 'Lỗi hệ thống' :
    cause === 'PERSONAL' ? 'Thoát ứng dụng đã xác nhận' : 'Chưa xác định nguyên nhân'
  if (compact) return <span className="block text-xs font-normal text-slate-600">{label}</span>
  return (
    <div className="rounded-lg bg-sky-50 px-3 py-2">
      <strong>{label}</strong>
      <p>{cause === 'SYSTEM' ? 'Bù theo thời gian gián đoạn và lịch ca sau, tối đa 5 phút cộng dồn cho cả bài.' : 'Không bù giờ.'}</p>
      {evidenceCode && signals[evidenceCode] && <p className="text-xs text-slate-600">Máy thi báo · {signals[evidenceCode]}</p>}
    </div>
  )
}
