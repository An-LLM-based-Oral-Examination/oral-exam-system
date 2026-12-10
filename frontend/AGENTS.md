# 🎨 AGENTS.md — Ranh Giới Sở Hữu & Chuẩn Kỹ Thuật Frontend (`05_Source_Code/frontend`)

> **Phạm vi nạp tự động:** Chỉ kích hoạt khi mở/sửa tệp trong `05_Source_Code/frontend/`. Kế thừa 100% bất biến nghiệp vụ từ [`D:\Đồ Án\AGENTS.md`](../../AGENTS.md) và Hợp đồng API [`MF04_API_CONTRACT_V4_1.md`](../docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v1.1`) + [`MF04_API_CONTRACT_V4_1.md`](../docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v2.0`, 100% additive).

## 1. Bản Đồ Sở Hữu Màn Hình & Thư Mục Frontend (Đồng Bộ SSOT `D:\Đồ Án\AGENTS.md`)
- **🧑 Nguyễn Quang Thành (Team Leader — Chủ sở hữu trực tiếp phần FE được giao):**
  - Full-stack **Admin FE** & **FE MF-05 (`InClassShifts` — Ca thi trong lớp `ALL_COURSE_BANK | SELECTED_CLOS`, TOTP 5p, điều khiển ca, hậu kiểm & chốt điểm `FINALIZED`)**.
- **🧑 Lê Vũ Hoàng (Lead FE Architect & Fullstack Coordinator):**
  - Kiến trúc lõi `src/*`: React 19 Vite SPA + Router DOM v7 Guards 6 roles + Tailwind v4 (*Calm Academic Depth*) + `AuthContext` (`src/context/AuthContext.tsx`) + lightweight stores/hooks (`toastStore.ts`, `writingDraftStore.ts`) + Axios RFC 7807 Interceptor.
  - Màn hình nghiệp vụ: FE MF-01 (Luyện tập), **Web Kiosk Fallback (`OfficialExamPage.tsx`) & Giám thị MF-04** *(Desktop Kiosk tại `D:\Đồ Án\oral-exam-desktop-kiosk` là repo riêng Windows 10/11 x64 BYOD)*, Evidence Panel Wavesurfer.js (`AuditEvidencePage.tsx`, `AppealRegradeEvidenceDrawer.tsx`), Auth UI, Notification in-app FE-11.
- **🧑 Phạm Nguyễn Đăng Hải (DB Specialist & FE Dev):**
  - Khung Layout chung (`PortalChrome`), FE Student Dashboard (FE-10), Lớp học SV, Lịch sử (FE-02), Thi thử MF-02, Trưởng BM (5 tab môn học: Giảng viên, CLO 3NF, Loại câu hỏi 7 Archetypes, Khung đề 2 tầng `Section → Slot`, Ngân hàng Bộ Đề; duyệt đề/lọc kho), Giảng viên soạn đề (`CreateQuestionPage.tsx`, `ExamAuthoringPage.tsx`), Khảo thí (EO 5 bước chuẩn — đã gỡ cấu hình Follow-up/VoiceOnly khỏi màn EO) & Phúc khảo MF-04.
- *(Ranh giới phối hợp)*: Ngoài phạm vi được phân công, không tự ý sửa đè UI của thành viên khác khi chưa điều phối — bám cứng Hợp đồng API `v1.1` / `v2.0`.

## 2. Quy Ước Nghiệp Vụ `MF-04 v3 + v4.1` Trên Web SPA
- **Trưởng BM (`CourseQuestionTypesPanel.tsx`, `OfficialBlueprintEditorPanel.tsx`, `PaperBankDialog.tsx`):** Quản lý 7 `QuestionArchetype`, Khung đề 2 tầng (`Section` đồng hồ cứng `carry-over = 0`; `Slot` tùy chọn strict + `allowSlotCarryOver` nội bộ Section, `∑ maxPoints = 10.00`, `min..max` câu con, `contextSourceGlobalOrderIndex` DAG), Ngân hàng Bộ Đề (khóa mờ đề trùng cùng kỳ, badge cam kỳ cũ, thu hồi trước khi phát vé).
- **Giảng viên (`CreateQuestionPage.tsx`, `ExamPaperAuthoringDialog.tsx`, `AuditEvidencePage.tsx`):** `CreateQuestionPage.tsx` gắn `cloId` (practice) hoặc bắt buộc `questionTypeId` (exam) + upload audio R2 private (`upload-audio`, xem trước qua `audio-preview-url` Presigned GET 5p — không dùng public `audioUrl`). Khi soạn Bộ đề theo Phần $\to$ Slot: chọn từ Ngân hàng **khóa cứng read-only**; Tạo tay gồm **1 Rubric gốc (`∑ = 10.0`)** + mỗi câu con 4 ô gọn (`promptText`, `expectedAnswer`, `scoringNotes`, `internalWeight`, không có timer riêng từng câu con). Evidence Panel nhập điểm thang `0–10` bên cạnh hiển thị Phần/Slot/Trọng số (`maxPoints`) & điểm quy đổi.
- **Khảo thí (`ExaminationOfficerExamDetailPage.tsx`):** Đúng 5 bước chuẩn (`DSSV FE/RE` $\to$ `Tạo ca` $\to$ `Yêu cầu & Nhận bàn giao Bộ đề` bắt lỗi `422 SHIFTS_REQUIRED_BEFORE_PREPARATION` $\to$ `Phân bổ & Phát đề` $\to$ `Giám sát, Công bố & Phúc khảo`); không hiển thị cấu hình Follow-up/VoiceOnly ở màn EO.
- **Web Kiosk Fallback (`OfficialExamPage.tsx`, `KioskClockStepperBar.tsx`, `StimulusMultiOralCard.tsx`, `writingDraftStore.ts`):** Đồng hồ 2 tầng (Section cứng `carry-over = 0` + Slot), xử lý `409 SLOT_LOCKED` / `409 SECTION_LOCKED` / `409 AUDIO_PLAY_LIMIT_EXCEEDED`, Writing auto-save `3s` IndexedDB `AES-GCM` / `45–60s` sync DB `PUT .../writing-draft` (`draftVersion`).

## 3. Kỷ Luật React 19 Vite SPA & TypeScript Strict
- **Thuần Vite SPA (`vite.config.ts`):** **CẤM TUYỆT ĐỐI** đặt `'use client'`; dùng `import.meta.env.VITE_*` (không dùng `process.env`); cấu hình token Tailwind v4 qua `@theme` trong CSS gốc. **Không dùng Zustand** (dùng `AuthContext`, `toastStore.ts`, session/draft storage cô lập theo luồng).
- **Chất lượng Type & Lifecycle:** Cấm `any`, cấm `@ts-nocheck`; xử lý đủ 7 trạng thái UI; dọn sạch SignalR (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`), `AudioContext`, Web Speech và timers trong cleanup `useEffect`.
- **Kiểm chứng bắt buộc trước khi dừng:** Tại `05_Source_Code/frontend`:
  ```powershell
  npm run lint
  npx tsc -b
  npx vitest run
  npm run build
  ```

## 4. Quy Ước Cô Lập Cổng Khảo Thí / Admin & Chuẩn UI/Motion
- **Cô lập tuyệt đối 4 vai trò còn lại:** Mọi tùy biến giao diện của Cổng Khảo thí và Admin đóng gói riêng tại `src/styles/eoPortal.css`, `src/components/examination-officer/{eoUi,eoMotion,useGlidingPill,PortalCommandPalette,PortalVipPrimitives,usePortalSidebarBadges}.*`, `src/pages/admin/components/adminUi.ts`, `src/layouts/{ExaminationOfficerLayout,AdminLayout}.tsx`. **KHÔNG** chỉnh sửa `AppLayout.tsx`, `Sidebar.tsx`, `Navbar.tsx`, `PortalChrome.tsx`, `index.css`, `FilterDropMenu.tsx` hay nhánh `variant="tabs"` của `StatusTabs.tsx` khi làm UI riêng cho Khảo thí/Admin.
- **Độ rõ ranh giới & mật độ Tổng quan:** Duy trì khung viền `1.5px` phân tách rõ giữa Canvas (`#E3EDF8`) ↔ Card trắng (`#FFFFFF`) ↔ Khay nền (`#DFECF9`) ↔ Thẻ con/Modal; mọi danh sách trên màn Tổng quan mặc định giới hạn **3 mục** kèm nút `Xem thêm / Thu gọn` và link `Xem tất cả`; mục `Hồ sơ & Đổi mật khẩu` (`/profile`) hiển thị trực tiếp trên Sidebar (điều phối layout qua `ProfileRouteLayout.tsx`).
- **Kỷ luật Dropdown (`<select>` & `FilterDropMenu`):** Không ghép `ds.field` chung với `eoUi.selectField` / `adminUi.select` trên thẻ `<select>`; luôn truyền `wrapOptions` khi dùng `FilterDropMenu` với nhãn môn học/học kỳ dài.
- **Chuyển động GPU & An toàn kiểm thử:** Hiệu ứng trượt mục liền kề dùng `useGlidingPill` (thuần GPU FLIP `transform`/`opacity` + `data-gliding-ready`, cấm `setState` đồng bộ trong `useLayoutEffect`, tôn trọng `prefers-reduced-motion`). Các hook `useAnimatedNumber` và `usePortalSidebarBadges` bắt buộc short-circuit khi `import.meta.env.MODE === 'test'`; thành phần trang trí (`RoleAvatar`) gắn `aria-hidden="true"`, skeleton gắn `role="status"` + `sr-only`.
