import React from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Compass } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/common/Card'

export const NotFoundPage: React.FC = () => {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#EFF4F9] p-4">
      <Card className="w-full max-w-md p-6 text-center shadow-xl">
        <CardHeader className="items-center border-none pb-2">
          <div className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-[#E7F3FB] text-[#1C4D8D]">
            <Compass className="h-8 w-8" />
          </div>
          <CardTitle className="text-xl text-[#0F2854]">404 — Không tìm thấy trang</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-[#1E3A5F]">
            Đường dẫn bạn truy cập không tồn tại hoặc đã được di chuyển. Vui lòng quay về bảng điều
            khiển chính để tiếp tục.
          </p>
          <Link
            to="/"
            className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-4 text-sm font-bold text-white shadow-[0_8px_16px_rgba(28,77,141,0.22)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
          >
            <ArrowLeft className="h-4 w-4" />
            Quay lại trang chủ
          </Link>
        </CardContent>
      </Card>
    </main>
  )
}
