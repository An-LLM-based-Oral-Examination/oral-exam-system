export const signals: Record<string, string> = {
  APP_CRASH: 'Ứng dụng dừng bất thường',
  EMERGENCY_EXIT: 'Thoát khẩn cấp',
  DEVICE_POWER: 'Thiết bị tạm ngừng hoạt động',
  NETWORK_LOSS: 'Gián đoạn kết nối',
}

export function recoveryCauseLabel(cause?: string | null) {
  return cause === 'ROOM_INFRASTRUCTURE'
    ? 'Sự cố hạ tầng phòng thi'
    : cause === 'SYSTEM'
      ? 'Lỗi hệ thống'
      : cause === 'PERSONAL'
        ? 'Thoát ứng dụng đã xác nhận'
        : 'Chưa xác định nguyên nhân'
}
