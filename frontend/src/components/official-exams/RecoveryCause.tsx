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
  const policy = 'Khi duyệt, đồng hồ đóng băng từ lúc phát hiện gián đoạn. Thời gian làm bài không vượt giờ kết thúc ca.'
  const label = cause === 'ROOM_INFRASTRUCTURE' ? 'Sự cố hạ tầng phòng thi' : cause === 'SYSTEM' ? 'Lỗi hệ thống' :
    cause === 'PERSONAL' ? 'Thoát ứng dụng đã xác nhận' : 'Chưa xác định nguyên nhân'
  if (compact) return <span className="block text-xs font-normal text-slate-600">{label} · {policy}</span>
  return (
    <div className="rounded-lg bg-sky-50 px-3 py-2">
      <strong>{label}</strong>
      <p>{policy}</p>
      {evidenceCode && signals[evidenceCode] && <p className="text-xs text-slate-600">Máy thi báo · {signals[evidenceCode]}</p>}
    </div>
  )
}
