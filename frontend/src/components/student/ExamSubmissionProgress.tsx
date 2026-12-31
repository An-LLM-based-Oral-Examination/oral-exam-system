import { Check, FileCheck2, LoaderCircle } from 'lucide-react'

export function ExamSubmissionProgress({ sending = false, inClass = false }: { sending?: boolean; inClass?: boolean }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-gradient-to-b from-[#e4f4fc] to-[#f5f8fc] p-5 text-[#102f55]">
      <section role="status" aria-live="polite" aria-atomic="true"
        className="w-full max-w-md rounded-3xl border border-[#c9deed] bg-white px-6 py-8 text-center shadow-xl shadow-blue-950/5 sm:px-9">
        <div className="relative mx-auto mb-5 grid size-16 place-items-center rounded-full bg-sky-50 text-[#1c4d8d]">
          <FileCheck2 aria-hidden="true" size={30} />
          <span className="absolute inset-0 rounded-full border-[3px] border-sky-100 border-t-[#2464a6] motion-safe:animate-spin" />
        </div>
        <h1 className="text-xl font-bold">{inClass ? 'Đang nộp bài kiểm tra' : 'Đang nộp bài thi thử'}</h1>
        <p className="mt-2 text-sm leading-6 text-slate-600">Vui lòng giữ trang này mở cho đến khi hệ thống xác nhận đã nhận bài.</p>
        <ol className="mt-5 space-y-3 rounded-2xl bg-[#f3f8fe] p-4 text-left text-sm font-medium">
          <li className="flex items-center gap-3">
            {sending ? <Check className="size-5 text-emerald-700" /> : <LoaderCircle className="size-5 motion-safe:animate-spin" />}
            {sending ? 'Đã hoàn tất bước lưu bài' : 'Đang lưu câu trả lời'}
          </li>
          <li className={'flex items-center gap-3 ' + (sending ? '' : 'text-slate-500')}>
            {sending ? <LoaderCircle className="size-5 motion-safe:animate-spin" /> : <span className="mx-1 size-3 rounded-full border-2 border-slate-300" />}
            {sending ? 'Đang chờ xác nhận nộp bài' : 'Xác nhận nộp bài'}
          </li>
        </ol>
      </section>
    </main>
  )
}
