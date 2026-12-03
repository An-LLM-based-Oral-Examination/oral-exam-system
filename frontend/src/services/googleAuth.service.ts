declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string
            callback: (response: { credential: string }) => void
            auto_select?: boolean
            itp_support?: boolean
            nonce?: string
          }) => void
          renderButton: (element: HTMLElement, options: Record<string, string | number>) => void
          cancel: () => void
        }
      }
    }
  }
}

export type GoogleCredentialResponse = { credential: string }
export type GoogleCredentialCallback = (response: GoogleCredentialResponse) => void

let isInitialized = false
let currentClientId: string | null = null
let currentNonce: string | null = null
let activeCallback: GoogleCredentialCallback | null = null

export const googleAuthManager = {
  /**
   * Khởi tạo Google Identity Services theo mô hình Singleton duy nhất.
   * Cùng ClientId và nonce chỉ cập nhật callback; challenge mới cần initialize lại.
   */
  initialize(clientId: string, callback: GoogleCredentialCallback, nonce: string): boolean {
    if (!nonce || nonce.length < 32 || nonce.length > 128) throw new Error('Thiếu phiên đăng nhập Google hợp lệ.')
    const googleId = typeof window !== 'undefined' ? window.google?.accounts?.id : undefined
    if (!googleId || typeof googleId.initialize !== 'function') {
      return false
    }

    // Cập nhật callback mới nhất để tránh stale closures từ React component
    activeCallback = callback

    // Một challenge chỉ initialize một lần; nonce mới vô hiệu hóa callback cũ.
    if (isInitialized && currentClientId === clientId && currentNonce === nonce) {
      return true
    }

    try {
      googleId.initialize({
        client_id: clientId,
        callback: (response) => {
          if (currentNonce === nonce && currentClientId === clientId) activeCallback?.(response)
        },
        auto_select: false,
        itp_support: true,
        nonce,
      })
    } catch {
      return false
    }

    isInitialized = true
    currentClientId = clientId
    currentNonce = nonce
    return true
  },

  /**
   * Render nút đăng nhập Google vào phần tử HTML chỉ định.
   */
  renderButton(element: HTMLElement, options?: Record<string, string | number>): boolean {
    const googleId = typeof window !== 'undefined' ? window.google?.accounts?.id : undefined
    if (!googleId || typeof googleId.renderButton !== 'function') return false
    element.replaceChildren()
    try {
      googleId.renderButton(element, {
        theme: 'outline',
        size: 'large',
        width: '320',
        text: 'signin_with',
        shape: 'rectangular',
        ...options,
      })
      return true
    } catch {
      return false
    }
  },

  /**
   * Kiểm tra SDK Google Identity đã nạp và sẵn sàng chưa.
   */
  isLoaded(): boolean {
    const googleId = typeof window !== 'undefined' ? window.google?.accounts?.id : undefined
    return Boolean(
      googleId &&
        typeof googleId.initialize === 'function' &&
        typeof googleId.renderButton === 'function',
    )
  },

  /**
   * Trạng thái đã khởi tạo singleton.
   */
  isInitialized(): boolean {
    return isInitialized
  },

  /**
   * Hủy phiên prompt Google Identity đang mở (nếu có) khi rời trang đăng nhập.
   */
  cancel(): void {
    const googleId = typeof window !== 'undefined' ? window.google?.accounts?.id : undefined
    if (!googleId || typeof googleId.cancel !== 'function') return
    try {
      googleId.cancel()
    } catch {
      // Bỏ qua lỗi khi SDK bên ngoài chưa sẵn sàng hoặc đã bị chặn.
    }
  },

  /**
   * Reset trạng thái singleton khi cần (dành cho kiểm thử hoặc đổi clientId).
   */
  reset(): void {
    isInitialized = false
    currentClientId = null
    currentNonce = null
    activeCallback = null
  },
}
