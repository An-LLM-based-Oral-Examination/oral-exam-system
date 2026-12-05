import { Link } from 'react-router-dom'
import { Bell, BookOpen, BookOpenCheck, ClipboardList, Compass, Database, Library } from 'lucide-react'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { EXAM_PREPARATION_PATH } from '@/lib/examPreparation'
import { ROUTE_PATHS } from '@/routes/routePaths'

export function DepartmentHeadDashboardPage() {
  return (
    <div className={ds.page}>
      <PageBanner
        eyebrow="TRƯỞNG BỘ MÔN"
        title="Điều hành học thuật"
        description="Quản lý môn học, duyệt câu hỏi và chuẩn bị đề thi cho các môn phụ trách."
      />
      <section className={ds.section} aria-labelledby="department-head-workspace-title">
        <SectionHeader
          icon={Compass}
          title={<span id="department-head-workspace-title">Không gian nghiệp vụ</span>}
          hint="Mỗi thao tác được giới hạn theo vai trò Trưởng bộ môn"
        />
        <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
          <Link to={ROUTE_PATHS.departmentHead.questionReview} className={ds.outlineButton}>
            <BookOpenCheck className="size-4 shrink-0" aria-hidden="true" />
            Duyệt câu hỏi và đề
          </Link>
          <Link to={EXAM_PREPARATION_PATH} className={ds.outlineButton}>
            <ClipboardList className="size-4 shrink-0" aria-hidden="true" />
            Chuẩn bị đề thi
          </Link>
          <Link to={ROUTE_PATHS.departmentHead.courses} className={ds.outlineButton}>
            <BookOpen className="size-4 shrink-0" aria-hidden="true" />
            Quản lý môn học &amp; Phân công giảng viên
          </Link>
          <Link to={`${EXAM_PREPARATION_PATH}?view=curation`} className={ds.outlineButton}>
            <Database className="size-4 shrink-0" aria-hidden="true" />
            Lọc kho kỳ sau
          </Link>
          <Link to={ROUTE_PATHS.departmentHead.questionBank} className={ds.outlineButton}>
            <Library className="size-4 shrink-0" aria-hidden="true" />
            Ngân hàng câu hỏi
          </Link>
        </div>
        <div className="mx-5 mb-5 flex items-start gap-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-4 py-3 text-xs font-medium text-[#1E3A5F]">
          <Bell className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
          <p>
            Thông báo phát sinh đơn phúc khảo trong môn phụ trách được gửi tự động về hộp thư Thông
            báo trên thanh tiêu đề; quyền phân công và quyết định phúc khảo thuộc Cán bộ Khảo thí.
          </p>
        </div>
      </section>
    </div>
  )
}
