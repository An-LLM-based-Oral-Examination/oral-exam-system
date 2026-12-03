# BẢN ĐỀ XUẤT THIẾT KẾ KIẾN TRÚC & PHƯƠNG ÁN TRIỂN KHAI KỸ THUẬT (R1–R8)
## DỰ ÁN CAPSTONE FA26SE166 — HỆ THỐNG LUYỆN THI & ĐÁNH GIÁ VẤN ĐÁP BẰNG LLM

> [!IMPORTANT]
> **KHUNG CẬP NHẬT TRẠNG THÁI MỚI NHẤT (`MF-04 v3 + v4.1` · `2026-12-02`):**
> Tài liệu dưới đây **bảo lưu nguyên trạng bản đề xuất kỹ thuật lịch sử R1–R8 (`v6.3`, nền tảng 38 + 3 = `41 DbSet`, 27 Controllers)** nhằm phục vụ đối chiếu truy vết tiến hóa kiến trúc. Hệ thống hiện hành đã tiến hóa mở rộng **100% additive** lên mốc **`MF-04 v3 + v4.1`**:
> - **Cơ sở dữ liệu PostgreSQL 16 (52 bảng 3NF / `52 DbSet<>`):** Nâng cấp từ `v3` (`50` bảng Clean-Slate, migration `InitialCleanBaseline`) lên **`v4.1` (`52` bảng**, migration `AddMf04V4MultiArchetypeAndSlotTimers`: bổ sung `+2` bảng `exam_question_items`, `ticket_slot_states`, `12` Composite FK, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`, bảo mật media R2 bằng private `audio_object_key` + Presigned GET URL 5 phút — **không dùng public `audio_url`**). Xem chi tiết tại [**`ERD_DATABASE_DESIGN.md`**](../02_database/ERD_DATABASE_DESIGN.md).
> - **Kiến trúc & API hiện hành (`33` v1 Controllers, `3` SignalR Hubs, `5` Workers):** Hỗ trợ **7 `QuestionArchetype`**, Khung đề 2 tầng `Section → Slot` (`∑ max_points = 10.00`), **Luật Đồng hồ 2 tầng** (`Section` đồng hồ cứng tuyệt đối `carry-over = 0`; `Slot` tùy chọn strict timer + carry-over nội bộ Section, ân hạn `5s`), Ngân hàng Bộ Đề đa học kỳ, EO 5 bước chuẩn, và **Desktop Kiosk BYOD (`oral-exam-desktop-kiosk` — Electron 45 + `Oes.WindowsAgent`, Windows 10/11 x64, Contract `v2.0`, khóa theo `X-Device-Id` + `X-Kiosk-Session-Token` thay cho ràng buộc cứng IP)**. Xem chuẩn hiện hành tại [**`MASTER_ARCHITECTURE.md`**](./MASTER_ARCHITECTURE.md), [**`MF04_API_CONTRACT_V4_1.md`**](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v1.1`) và [**`MF04_API_CONTRACT_V4_1.md`**](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v2.0`).

> **Phiên bản đề xuất gốc:** 6.3 — Historical R1–R8 Baseline (Chuẩn Enterprise)  
> **Ngày cập nhật:** 16/11/2026  
> **Trạng thái:** Chuẩn hóa Kiến trúc & Hợp đồng Kỹ thuật SSOT v6.3 (Đồng bộ `AGENTS.md` & `OralExamDbContext`)  
> **Phạm vi mã nguồn & Kiến trúc 2 Client:**  
> - **Backend (.NET 8 Clean Architecture 4 Tầng):** `Domain` · `Application` · `Infrastructure` · `API` (27 Controllers RFC 7807, **3 SignalR Hubs**: `/hubs/practice` (`PracticeHub`), `/hubs/in-class-shift` (`InClassShiftHub`), `/hubs/anti-cheat` (`AntiCheatHub`), 5 Background Workers)  
> - **Cơ sở dữ liệu:** PostgreSQL 16+ (**38 bảng nghiệp vụ cốt lõi chuẩn 3NF** trong 7 Bounded Contexts + **3 bảng vật lý bổ trợ** `academic_programs`, `course_offerings`, `grading_jobs` = **41 `DbSet`**, kèm `PostgresSchemaReconciler` đối soát fail-closed)  
> - **Client Tier (2 Phân hệ):** (1) **Web SPA (`React 19 Vite`, Port `3000` — Đã hiện thực, chuẩn UI *Calm Academic Depth*)** cho 6 roles; (2) **Desktop Kiosk (`OralExamination.DesktopKiosk` — `[Target Design / Proposed — Chưa code, nghiệm thu riêng trước WAVE-02]`)** cho máy trạm phòng Lab thi thật `MF-04` (trang Web `OfficialExamPage.tsx` đóng vai trò giao diện giả lập/dự phòng kiểm thử)  
> **Nguyên tắc đọc tài liệu (Tách bạch Đặc tả Mục tiêu & Trạng thái Code Hiện tại — Cấm ngộ nhận Production-Ready):** Mô tả trong đặc tả thiết kế không đồng nghĩa mọi hạng mục đã hoàn tất trên production. Cụ thể: `OralExamination.DesktopKiosk` đang ở trạng thái **`[Target Design / Proposed — Chưa code, nghiệm thu riêng trước WAVE-02]`**; thiết kế nguồn đề `MF-05 SELECTED_CLOS` + `selected_difficulties` đang ở trạng thái **`[Target Contract — FE đã bắt đầu gửi SELECTED_CLOS/selectedCloIds/selectedDifficulties, BE đang nâng cấp từ ALL_COURSE_BANK/SELECTED_POOL, ca cũ SELECTED_POOL tiếp tục đọc và vận hành tương thích]`**.  
> **Đội ngũ 4 Kỹ sư thực hiện (FA26SE166):**  
> - 🧑 **Nguyễn Quang Thành (Team Leader & Lead BE Architect):** BE `MF-01`/`MF-02`, Full-stack Admin (`BE+FE`), BE+FE `MF-05`, Gói BE Khảo thí & Phúc khảo 5 bước (`MF-04`), Báo cáo Excel/PDF ký số PKI, SignalR Hubs & VPS Production.  
> - 🧑 **Nguyễn Trọng Tốt (BE Dev, AI Specialist & QA Lead):** Dual Auth, `MF-03` (Hai kho đề R8 & Multimodal AI), Đường truyền AI/STT Polly/DLQ, `OneWayLockInterceptor`, `ShiftMutationGuard` & Toàn bộ QA Suites (xUnit / PostgreSQL Integration / NetArchTest).  
> - 🧑 **Phạm Nguyễn Đăng Hải (DB Specialist & FE Dev):** 38 bảng PostgreSQL 16 3NF + 3 bảng vật lý bổ trợ, Khung `PortalChrome`, FE Student/Mock/DeptHead/Khảo thí.  
> - 🧑 **Lê Vũ Hoàng (Lead FE Architect & Fullstack Coordinator):** Core FE React 19 SPA (*Calm Academic Depth*), FE `MF-01`, Web Kiosk Prototype/Giám thị `MF-04`, Evidence Panel, Auth UI, Notifications.

---

## MỤC LỤC
1. [TỔNG QUAN ĐIỀU HÀNH & BỐI CẢNH KIẾN TRÚC (EXECUTIVE SUMMARY & ARCHITECTURE OVERVIEW)](#1-tổng-quan-điều-hành--bối-cảnh-kiến-trúc-executive-summary--architecture-overview)
2. [THIẾT KẾ CƠ SỞ DỮ LIỆU QUAN HỆ CHUẨN HÓA 3NF (POSTGRESQL 16 SCHEMA DESIGN)](#2-thiết-kế-cơ-sở-dữ-liệu-quan-hệ-chuẩn-hóa-3nf-postgresql-16-schema-design)
3. [ĐẶC TẢ HỢP ĐỒNG API RESTFUL & DTOS (API CONTRACTS & DTOS SPECIFICATION)](#3-đặc-tả-hợp-đồng-api-restful--dtos-api-contracts--dtos-specification)
4. [MA TRẬN PHÂN QUYỀN RBAC 6 ROLES (RBAC PERMISSION MATRIX)](#4-ma-trận-phân-quyền-rbac-6-roles-rbac-permission-matrix)
5. [CƠ CHẾ CA THI TRONG LỚP & MẬT KHẨU TỰ ĐỘNG XOAY VÒNG 5 PHÚT (IN-CLASS SHIFTS & ROTATING PASSWORD)](#5-cơ-chế-ca-thi-trong-lớp--mật-khẩu-tự-động-xoay-vòng-5-phút-in-class-shifts--rotating-password)
6. [QUY TRÌNH PHÚC KHẢO & MÁY TRẠNG THÁI (APPEALS WORKFLOW & STATE MACHINE)](#6-quy-trình-phúc-khảo--máy-trạng-thái-appeals-workflow--state-machine)
7. [BĂNG TẢI PHÂN TÁCH ĐỘC LẬP NGÂN HÀNG CÂU HỎI (QUESTION BANK SEPARATION BLUEPRINT)](#7-băng-tải-phân-tách-độc-lập-ngân-hàng-câu-hỏi-question-bank-separation-blueprint)
8. [KẾ HOẠCH TRIỂN KHAI & CỔNG KIỂM CHỨNG TOÀN DIỆN (IMPLEMENTATION & VERIFICATION PLAN)](#8-kế-hoạch-triển-khai--cổng-kiểm-chứng-toàn-diện-implementation--verification-plan)

---

## 1. TỔNG QUAN ĐIỀU HÀNH & BỐI CẢNH KIẾN TRÚC (EXECUTIVE SUMMARY & ARCHITECTURE OVERVIEW)

### 1.1. Bối cảnh dự án & Động lực tái kiến trúc
Dự án Capstone FA26SE166 xây dựng nền tảng Luyện thi & Đánh giá Vấn đáp bằng Mô hình Ngôn ngữ Lớn (LLM Oral Exam System) cho ngành Kỹ thuật Phần mềm tại Đại học FPT TP.HCM trên kiến trúc **2 Client** (**Web SPA `React 19 Vite` Port `3000` — Đã hiện thực** & **Desktop Kiosk `OralExamination.DesktopKiosk` — `[Target Design / Proposed — Chưa code]`** cho phòng Lab thi thật `MF-04`, với trang Web `OfficialExamPage.tsx` làm bản giả lập/dự phòng kiểm thử), **Xác thực Kép (Dual Auth)** (`PBKDF2-SHA256`, `users.auth_version`, unique indexes không phân biệt hoa thường trên `LOWER(email)`/`LOWER(username)`/`LOWER(student_code)`, HttpOnly cookie `oes_refresh_session` & khóa tương tranh xoay vòng Refresh Token) và **3 SignalR Hubs** (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`). Hệ thống bao gồm 5 luồng nghiệp vụ cốt lõi:
- **MF-01:** Luyện tập tương tác tự do (Interactive Practice — cổng ghi danh `StudentCourseAccess` bắt buộc `enrolled` lớp active `HTTP 403`; On-Demand Anti-3-Consecutive / Full-Session Progressive 3–10 câu; partial unique indexes chống nộp trùng câu chính/câu phụ + `ck_practice_answers_follow_up_parent`; Timeout 5 phút trả `HTTP 410 Gone`; SignalR `/hubs/practice`; Zero-R2).
- **MF-02:** Thi thử tính giờ có hạn ngạch (Timed Mock Exam — bắt buộc `enrolled` lớp active `HTTP 403`; câu hỏi thi thử bốc theo cấu trúc đề/Bloom `exam_structures` active do Trưởng BM quản lý chứ **sinh viên không tự chọn độ khó**, thiếu cấu trúc trả `HTTP 409`; Quota theo môn GMT+7 do Admin cấu hình qua `max_mock_exams_per_day` `HTTP 429`; Voice-First Gate; đồng hồ server-authoritative hỗ trợ tạm dừng/tiếp tục qua `paused_at`; bù điểm Follow-up theo `ComputeEffectiveQuestionScore`; Scorecard CLO; Zero-R2).
- **MF-03:** Quản trị Chuẩn đầu ra CLO 3NF (`course_clos`: `clo_code`, `description`, `bloom_level` mặc định `Understand`, `order_index`, `is_active`, `created_at` — CRUD thuộc `department_head` của môn phụ trách và code hiện tại cũng cho phép `admin` qua `GET /api/v1/courses/managed-for-clos`, `POST/PUT/DELETE /api/v1/courses/{id}/clos/{cloId}`; **CLO đã được câu hỏi hoặc cấu trúc đề tham chiếu bị chặn xóa `HTTP 409 Conflict`, chỉ chuyển `is_active = false`**) & Rubric Studio $\sum \equiv 10.0$đ (`HTTP 422`, Model Answer $\ge 50$ ký tự, hỗ trợ ảnh `manual <= 5MB` kiểm tra Magic Bytes + `image_description` Gemini Multimodal CoT); phân tách độc lập 2 kho đề (R8): `practice_questions` (dùng chung cho MF-01/02/05) và `exam_questions` (bám ma trận đề mẫu Trưởng BM ban hành cho MF-04).
- **MF-04:** Thi thật phòng Lab trên **Desktop Kiosk (`OralExamination.DesktopKiosk` — `[Target Design / Proposed — Chưa code, nghiệm thu riêng trước WAVE-02]`, trang Web `OfficialExamPage.tsx` là giao diện giả lập/dự phòng kiểm thử)**; ca thi có sức chứa động `max_seats` (`1–40`), import DSSV hàng loạt (Excel/CSV), `ShiftMutationGuard` chặn sửa/xóa ca đã phát sinh dữ liệu; **"Giám khảo" là `lecturer` được phân công chấm/hậu kiểm (`examiner_user_id`), không phải role đăng nhập độc lập thứ 7**; niêm phong audio Cloudflare R2 (`STT_MSSV.webm` + SHA-256), cảnh báo vi phạm qua `/hubs/anti-cheat`, Persist-First $< 100$ms + BoundedChannel 1,000 slots (`MaxDegreeOfParallelism = 12`), hậu kiểm Evidence Panel, One-Way Lock (`is_locked = true`), và quy trình Phúc khảo nội bộ 5 bước (hạn 3 ngày) 100% do Cán bộ Khảo thí (`examination_officer`) điều phối ($\le 24$ bài/GV, loại trừ Giám khảo đầu).
- **MF-05:** Ca thi trong lớp & Mật khẩu tự động xoay vòng 5 phút (In-Class Formative Assessment — **chỉ Giảng viên trực tiếp phụ trách lớp `Class.LecturerId`** được tạo/điều khiển; cấu hình `total_questions_per_student` `1–10`, `selected_difficulties` `['easy','medium','hard']`, `question_pool_mode` **`'ALL_COURSE_BANK'`** hoặc **`'SELECTED_CLOS'`** kèm `selected_clo_ids` & `GET .../pool-stats` — **`[Target Contract — FE đã bắt đầu gửi SELECTED_CLOS/selectedCloIds/selectedDifficulties, BE đang nâng cấp từ ALL_COURSE_BANK/SELECTED_POOL, ca cũ SELECTED_POOL tiếp tục đọc và vận hành tương thích]`**; Rotating TOTP 5 phút + Grace Period 30–60s; Zero-R2; `GradingQueueWorker` `x12` chấm song song đẩy điểm thời gian thực qua `/hubs/in-class-shift` cho **Giảng viên** theo dõi & hậu kiểm `AUDITED`, trong khi **Sinh viên khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có), còn con số điểm & nhận xét của Sinh viên chỉ hiện sau khi Giảng viên bấm Chốt điểm `FINALIZED`, `is_locked = true`**).

Qua khảo sát thực tế mã nguồn và tài liệu hiện hành, hệ thống bộc lộ các điểm nghẽn kiến trúc và mâu thuẫn nghiệp vụ cần được giải quyết triệt để:
1. **Thiếu chuỗi phân cấp quản lý học thuật thực tế (Academic Hierarchy):** Môn học chưa gắn với Trưởng bộ môn; Trưởng bộ môn chưa thể phân công nhiều giảng viên cùng giảng dạy môn học; Giảng viên chưa thể tự quản lý lớp học, cấp mật khẩu ghi danh chống vượt sĩ số (`max_students`) bằng khóa advisory lock và áp đặt cổng ghi danh (`Enrollment Gate`) trước khi sinh viên vào MF-01/MF-02.
2. **Chưa chuẩn hóa Ca thi trong lớp theo CLO/Độ khó & Quy tắc ẩn điểm trước khi chốt (MF-05):** Đánh giá quá trình ngay tại lớp học cần chọn nguồn đề theo CLO (`SELECTED_CLOS`) thay vì tích từng câu lẻ, kiểm soát hiện diện thể lý bằng TOTP 5 phút, và đảm bảo sinh viên không bị phân tâm hoặc khiếu nại giữa giờ bằng cách chỉ hiển thị điểm sau khi Giảng viên bấm Chốt sổ (`FINALIZED`).
3. **Mâu thuẫn và dồn việc quản lý Dead-Letter Queue (DLQ):** Tài liệu cũ gán việc giám sát và replay DLQ cho Trưởng bộ môn, gây quá tải và vi phạm ranh giới nghiệp vụ. Chuẩn hóa mới phân định dứt khoát: `admin` quản lý/replay DLQ `MF-01`/`MF-02`; `examination_officer` quản lý/replay DLQ `MF-04`; `department_head` bị cắt bỏ hoàn toàn khỏi DLQ.
4. **Mâu thuẫn thẩm quyền cấu hình câu hỏi phụ (Follow-up) thi thật & Bảo vệ ca thi:** Tính chất câu hỏi thi thật gắn liền chuẩn CLO nên thuộc thẩm quyền độc quyền 100% của Trưởng bộ môn (`1–5` câu, mặc định `2`); Cán bộ Khảo thí tổ chức ca thi với sức chứa động `max_seats` (`1–40`), import DSSV hàng loạt, phân công đồng thời `examiner_user_id` & `proctor_user_id` và khóa sửa/xóa ca đã phát sinh dữ liệu bằng `ShiftMutationGuard`.
5. **Quyền hạn Giám thị (Proctor) bị mở rộng quá mức:** Tài liệu cũ cho phép Giám thị mở ca thi, đóng ca thi, gỡ niêm phong IP máy trạm, dẫn đến nguy cơ sai lệch quy chế thi của nhà trường.
6. **Bỏ qua Cán bộ Khảo thí trong quy trình Phúc khảo:** Sinh viên nộp đơn gửi thẳng tới Trưởng bộ môn hoặc Trưởng BM trực tiếp phân công/phê duyệt là sai lệch quy chế khảo thí. Cán bộ Khảo thí (`examination_officer`) phải là đầu mối duy nhất tiếp nhận (trong hạn 3 ngày), phân công GV chấm lại độc lập ($\le 24$ bài/GV, loại trừ Giám khảo ca ban đầu) và phê duyệt quyết định cuối cùng mở One-Way Lock; Trưởng BM chỉ nhận thông báo in-app để giám sát học thuật.
7. **Trộn lẫn kho câu hỏi ôn tập và thi thật:** Cho phép Giảng viên tự do tích chọn đưa câu hỏi vào kho thi thật làm suy giảm tính bảo mật và phá vỡ cấu trúc ma trận đề thi mẫu (Blueprint/Slot Definitions) của Bộ môn.

### 1.2. Phân tích 8 Yêu cầu mới R1–R8 & Ranh giới tác động (Impact Boundary)
| Yêu cầu | Tôn chỉ nghiệp vụ cốt lõi | Ranh giới tác động CSDL | Ranh giới tác động API & DTOs | Ranh giới tác động RBAC & Client Tier |
|:---|:---|:---|:---|:---|
| **R1** | **Design-First & Spec-Locking**: Khóa đặc tả kiến trúc 2 Client (`React 19 SPA` + `OralExamination.DesktopKiosk`), 3 Hubs và 38 bảng nghiệp vụ 3NF (+ 3 bảng bổ trợ = 41 `DbSet`). | Đồng bộ tài liệu CSDL 3NF, `OralExamDbContext` & `PostgresSchemaReconciler` fail-closed. | Hợp đồng API Contracts RFC 7807, schema JSON đồng bộ. | Toàn bộ tài liệu kiến trúc, ERD và ma trận RBAC 6 roles. |
| **R2** | **Phân định quản lý DLQ theo luồng**: `admin` quản lý/replay DLQ `MF-01`/`MF-02`; `examination_officer` quản lý/replay DLQ `MF-04`. Cắt bỏ hoàn toàn `department_head` khỏi DLQ. | Bảng `dead_letter_queues` có `flow_type`, `managed_by_role`, `resolved_by_user_id`. | Tách 2 cổng API: `/api/v1/admin/dlq/*` (MF-01/02) và `/api/v1/examination-officer/dlq/*` (MF-04). | Xóa 100% quyền DLQ khỏi `department_head`; phân tách `admin` vs `examination_officer`. |
| **R3** | **Cấu hình Follow-up Thi thật do Trưởng BM độc quyền & Quản trị Ca thi Lab**: Trưởng BM cấu hình `has_follow_up` (1–5, mặc định 2); Khảo thí tạo ca (`max_seats` 1–40, `ShiftMutationGuard`, import DSSV) và gán `examiner_user_id` $\ne$ `proctor_user_id`. | `official_exam_sessions`, `courses`; `real_exam_session_shifts` (`max_seats`, `examiner_user_id`, `proctor_user_id`). | `PUT /api/v1/official-exams/sessions/{id}/follow-up-config`; `POST .../shifts` & import DSSV hàng loạt. | Khóa cấu hình follow-up thi thật cho `department_head`; quản trị ca/import DSSV thuộc `examination_officer`. |
| **R4** | **Giới hạn quyền hạn Giám thị (Proctor)**: CHỈ điểm danh STT (`SeatNumber` `1..max_seats`, tối đa 40) và báo cáo vi phạm phòng thi; cắt bỏ mở/đóng ca, đổi IP, xem/sửa điểm. | Bảng `exam_anti_cheat_logs` và `student_exam_tickets.checked_in_at`. | Chỉ giữ: `POST /api/v1/proctor/shifts/{id}/attendance` và `POST .../violations` (`/hubs/anti-cheat`). | Cắt bỏ 100% quyền can thiệp điểm thi, ca thi, niêm phong `ip_address` và bộ đề thi. |
| **R5** | **Chuỗi phân cấp học thuật 4 cấp, Advisory Lock Sĩ số & Enrollment Gate**: Admin $\to$ Dept Head $\to$ GV $\to$ SV nhập mật khẩu join lớp (advisory lock chống vượt `max_students`); SV bắt buộc `enrolled` mới vào MF-01/02 (`HTTP 403`). | `courses.department_head_user_id`, `course_lecturers`, `classes` (`join_code`, `join_password_hash`), `class_enrollments`. | `/api/v1/academic/*`, `/api/v1/lecturer/classes/*`, `/api/v1/student/classes/join` (`pg_advisory_xact_lock`). | Phân quyền 4 cấp độ + cổng `StudentCourseAccess` chặn `HTTP 403` trên MF-01/MF-02. |
| **R6** | **Ca thi trong lớp theo CLO/Độ khó, TOTP 5p & Ẩn điểm SV trước khi Chốt**: Chỉ `Class.LecturerId` sở hữu ca; chọn `ALL_COURSE_BANK \| SELECTED_CLOS` (`1–10` câu/SV); chấm song song `x12` đẩy điểm real-time cho GV hậu kiểm; SV chỉ xem điểm sau `FINALIZED`. | `in_class_exam_shifts` (`selected_clo_ids`, `selected_difficulties`), `in_class_shift_passwords`, `in_class_shift_participants` (6 trạng thái), `in_class_exam_submissions`. | `GET .../pool-stats`, `POST /api/v1/lecturer/in-class-shifts`, `/api/v1/student/in-class-shifts/{id}/join`, `POST .../finalize-grades`. | Chỉ `Class.LecturerId` điều hành/chốt sổ; `/hubs/in-class-shift` đẩy điểm cho GV, ẩn điểm SV trước `FINALIZED`. |
| **R7** | **Quy trình Phúc khảo 5 bước chuẩn FPTU**: SV nộp (hạn 3 ngày) $\to$ Khảo thí thẩm tra (Trưởng BM nhận in-app notif) $\to$ Khảo thí phân công GV độc lập ($\le 24$ bài/GV, loại trừ Giám khảo đầu) $\to$ GV chấm lại $\to$ Khảo thí duyệt mở One-Way Lock. | Bảng `appeal_requests` chuẩn 3NF với 5 trạng thái chuẩn (`SUBMITTED_TO_EXAM_OFFICE` $\to$ `APPROVED`/`REJECTED`). | `/api/v1/student/appeals`, `/api/v1/examination-officer/appeals/*` (`propose-allocation`, `assign-lecturer`, `batch-assign`, `decision`), `/api/v1/lecturer/appeals/{id}/regrade`. | 100% `examination_officer` điều phối & ra quyết định cuối; `department_head` chỉ nhận thông báo giám sát học thuật. |
| **R8** | **Phân tách độc lập 2 luồng tạo câu hỏi**: Kho `practice_questions` dùng chung cho MF-01/02/05 tạo độc lập từ `course_clos`; Kho `exam_questions` cho MF-04 bắt buộc bám sát Ma trận `exam_structures` của Trưởng BM. | Khóa ngoại `clo_id` trên cả 2 kho; `structure_id` trên `exam_questions`; `is_sample_set` trên `exam_sets`. | Tách 2 luồng API tạo/duyệt câu hỏi theo `usageScope` (`practice` vs `exam`). | Cô lập tuyệt đối đề thi thật MF-04 khỏi luồng luyện tập, thi thử và ca thi trong lớp. |

---

## 2. THIẾT KẾ CƠ SỞ DỮ LIỆU QUAN HỆ CHUẨN HÓA 3NF (POSTGRESQL 16 SCHEMA DESIGN)

### 2.1. Phân tích Chuẩn hóa Bậc 3 (3NF), Quy mô 38 + 3 Bảng (`41 DbSet`) & Cam kết Anti-Column-Stuffing
Tuân thủ Luật Sắt Bất Biến trong `RULE[user_global]` và `AGENTS.md`, toàn bộ thiết kế dữ liệu đạt chuẩn Bậc 3 (Third Normal Form - 3NF):
- **Quy mô CSDL chuẩn hóa:** Hệ thống vận hành trên **38 bảng nghiệp vụ cốt lõi chuẩn 3NF trong 7 Bounded Contexts** (Identity & RBAC `2` + Academic Cohorts `6` + Rubrics `2` + Practice MF-01 `5` + Mock Exam MF-02 `6` + Official Exam, Audit & Appeals MF-04 `9` + In-Class Shifts & TOTP MF-05 `4` + Resilience, Audit, Configs & Notifications `4` = **38 bảng nghiệp vụ**), kết hợp **3 bảng vật lý bổ trợ trong `OralExamDbContext`** (`academic_programs`, `course_offerings`, `grading_jobs` $\to$ tổng **41 `DbSet`** vật lý) và bộ đối soát lược đồ tự động fail-closed `PostgresSchemaReconciler`.
1. **Bảo toàn 1NF (Atomic Attributes):** Tuyệt đối không lưu mảng chuỗi ghép phân tách bằng dấu phẩy (ví dụ: cấm lưu danh sách giảng viên dưới dạng `"user1,user2"` trong `courses`; cấm lưu mật khẩu xoay vòng nối chuỗi). Mỗi thông tin là một giá trị nguyên tố.
2. **Bảo toàn 2NF (Full Functional Dependency):** Mọi thuộc tính không khóa đều phụ thuộc hoàn toàn vào toàn bộ khóa chính, loại bỏ sự phụ thuộc một phần trên các bảng quan hệ nhiều - nhiều (`course_lecturers`, `in_class_exam_submissions`).
3. **Bảo toàn 3NF (No Transitive Dependency):** Không tồn tại sự phụ thuộc bắc cầu qua các thuộc tính không khóa. Ví dụ: Tên trưởng bộ môn không lưu trong `courses`, mà truy xuất qua khóa ngoại `department_head_user_id` liên kết tới `users(id)`.
4. **Anti-Column-Stuffing & Cấm dùng RAM tạm:** 
   - Cơ chế mật khẩu xoay vòng 5 phút (R6) không nhồi vào cột text/json của bảng ca thi, không lưu biến static `ConcurrentDictionary` trên RAM máy chủ (gây mất dữ liệu khi restart hoặc lỗi khi scale nhiều pod). Mật khẩu xoay vòng được tách riêng thành bảng `in_class_shift_passwords` với các mốc thời gian `valid_from`, `valid_to`, `grace_until` độc lập, truy vấn $O(1)$ qua chỉ mục B-Tree.
   - Chuẩn đầu ra CLO được liên kết trực tiếp bằng khóa ngoại `clo_id UUID REFERENCES course_clos(id)`, chấm dứt việc lưu chuỗi ký tự CLO lỏng lẻo.

### 2.2. Kịch bản DDL SQL Hoàn Chỉnh PostgreSQL 16 (Executable DDL Migration)

```sql
-- =============================================================================
-- CAPSTONE FA26SE166: ENTERPRISE DATABASE SCHEMA MIGRATION SCRIPT (3NF — v6.3)
-- Scope: Dual Auth & Case-Insensitive Identity, MF-01/MF-02 Integrity & Pause,
--        Academic Hierarchy & Advisory Lock (R5), In-Class Shifts SELECTED_CLOS (R6),
--        DLQ Separation (R2), Shift max_seats & Appeals (R3/R7), Question Bank (R8)
-- Engine: PostgreSQL 16+ (38 Core 3NF Tables + 3 Auxiliary Physical Tables = 41 DbSet)
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. DUAL AUTH (USERS), ANTI-DUPLICATE (PRACTICE_ANSWERS) & PAUSE TIMER (MF-02)
-- -----------------------------------------------------------------------------
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS auth_version INT NOT NULL DEFAULT 1;

-- Mật khẩu tài khoản trường cấp băm bằng PBKDF2-SHA256; auth_version tăng tức thì khi
-- đổi mật khẩu, khóa/mở tài khoản hoặc đổi role để thu hồi ngay JWT & Refresh Token cũ
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email_lower
    ON users (LOWER(email));
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username_lower
    ON users (LOWER(username)) WHERE username IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_code_lower
    ON users (LOWER(student_code)) WHERE student_code IS NOT NULL;

COMMENT ON COLUMN users.password_hash IS 'Mã băm PBKDF2-SHA256 cho tài khoản trường cấp (Dual Auth)';
COMMENT ON COLUMN users.auth_version IS 'Phiên bản xác thực tăng ngay khi đổi mật khẩu, khóa user hoặc đổi role; kết hợp HttpOnly cookie oes_refresh_session & khóa xoay vòng pg_try_advisory_xact_lock';

-- Chống nộp trùng câu chính / câu phụ trong phiên luyện tập MF-01
ALTER TABLE practice_answers
    DROP CONSTRAINT IF EXISTS ck_practice_answers_follow_up_parent;
ALTER TABLE practice_answers
    ADD CONSTRAINT ck_practice_answers_follow_up_parent CHECK (
        (is_follow_up = false AND parent_answer_id IS NULL) OR
        (is_follow_up = true AND parent_answer_id IS NOT NULL)
    );

CREATE UNIQUE INDEX IF NOT EXISTS uq_practice_answers_main_per_question
    ON practice_answers (session_id, question_id)
    WHERE is_follow_up = false;

CREATE UNIQUE INDEX IF NOT EXISTS uq_practice_answers_followup_per_index
    ON practice_answers (parent_answer_id, order_index)
    WHERE is_follow_up = true;

-- Bổ sung paused_at cho đồng hồ server-authoritative của phiên thi thử MF-02
ALTER TABLE mock_exam_sessions
    ADD COLUMN IF NOT EXISTS paused_at TIMESTAMPTZ NULL;

COMMENT ON COLUMN mock_exam_sessions.paused_at IS 'Thời điểm tạm dừng đồng hồ server-authoritative (POST .../pause & .../resume); khởi tạo phiên bắt buộc có exam_structures active của Trưởng BM (HTTP 409) và enrolled lớp active (HTTP 403)';

-- -----------------------------------------------------------------------------
-- 1. BẢNG COURSES: Bổ sung Trưởng bộ môn phụ trách môn học (R5)
-- -----------------------------------------------------------------------------
ALTER TABLE courses
    ADD COLUMN department_head_user_id UUID NULL,
    ADD CONSTRAINT fk_courses_dept_head 
        FOREIGN KEY (department_head_user_id) REFERENCES users(id) ON DELETE RESTRICT;

CREATE INDEX ix_courses_department_head ON courses(department_head_user_id);

COMMENT ON COLUMN courses.department_head_user_id IS 'Trưởng bộ môn được Admin chỉ định chịu trách nhiệm nội dung môn học';

-- -----------------------------------------------------------------------------
-- 1b. BẢNG COURSE_CLOS: Chuẩn đầu ra 3NF & Bảo vệ toàn vẹn tham chiếu (HTTP 409)
-- -----------------------------------------------------------------------------
-- Các cột chuẩn: clo_code VARCHAR(50), description TEXT, bloom_level VARCHAR(20) DEFAULT 'Understand',
-- order_index INT DEFAULT 1, is_active BOOLEAN DEFAULT true, created_at TIMESTAMPTZ.
-- Lưu ý nghiệp vụ: Khi CLO đã được practice_questions, exam_questions hoặc exam_structures
-- (slot_definitions) tham chiếu, tầng Application chặn xóa cứng trả HTTP 409 Conflict;
-- người quản lý (department_head của môn hoặc admin) chỉ chuyển is_active = false.
COMMENT ON TABLE course_clos IS 'Chuẩn đầu ra học phần 3NF (bloom_level mặc định Understand, order_index, is_active): quản lý bởi department_head phụ trách môn và admin; chặn xóa HTTP 409 Conflict khi đang được câu hỏi/cấu trúc đề tham chiếu, chỉ chuyển is_active = false';

-- -----------------------------------------------------------------------------
-- 2. BẢNG MỚI COURSE_LECTURERS: Quan hệ N-N giữa Môn học và Giảng viên (R5)
-- -----------------------------------------------------------------------------
CREATE TABLE course_lecturers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_id UUID NOT NULL,
    lecturer_user_id UUID NOT NULL,
    assigned_by_user_id UUID NOT NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    
    CONSTRAINT fk_course_lecturers_course 
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    CONSTRAINT fk_course_lecturers_lecturer 
        FOREIGN KEY (lecturer_user_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_course_lecturers_assigned_by 
        FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT uq_course_lecturers 
        UNIQUE (course_id, lecturer_user_id)
);

CREATE INDEX ix_course_lecturers_course ON course_lecturers(course_id, is_active);
CREATE INDEX ix_course_lecturers_lecturer ON course_lecturers(lecturer_user_id, is_active);

COMMENT ON TABLE course_lecturers IS 'Bảng phân công giảng viên giảng dạy môn học do Trưởng bộ môn thiết lập';

-- -----------------------------------------------------------------------------
-- 3. BẢNG CLASSES: Tên lớp, Mã ghi danh và Mật khẩu lớp học (R5)
-- -----------------------------------------------------------------------------
ALTER TABLE classes
    ADD COLUMN name VARCHAR(150) NOT NULL DEFAULT '',
    ADD COLUMN join_code VARCHAR(20) NULL,
    ADD COLUMN join_password_hash VARCHAR(256) NULL,
    ADD COLUMN allow_self_enrollment BOOLEAN NOT NULL DEFAULT true;

-- Cập nhật dữ liệu mặc định cho các lớp học sẵn có để tránh vi phạm NOT NULL
UPDATE classes SET name = 'Lớp ' || code WHERE name = '';
UPDATE classes SET join_code = UPPER(SUBSTRING(MD5(id::text) FROM 1 FOR 8)) WHERE join_code IS NULL;

ALTER TABLE classes ALTER COLUMN join_code SET NOT NULL;
CREATE UNIQUE INDEX ix_classes_join_code ON classes(join_code);
CREATE INDEX ix_classes_active_semester_course_created ON classes(is_active, semester_id, course_id, created_at DESC);

COMMENT ON COLUMN classes.join_code IS 'Mã tham gia ngắn gọn do hệ thống cấp để sinh viên tìm kiếm lớp';
COMMENT ON COLUMN classes.join_password_hash IS 'Mã băm PBKDF2-SHA256 mật khẩu do giảng viên đặt để bảo vệ lớp';

-- -----------------------------------------------------------------------------
-- 4. BẢNG CLASS_ENROLLMENTS: Lưu vết ghi danh, Advisory Lock sĩ số & Cổng MF-01/02 (R5)
-- -----------------------------------------------------------------------------
ALTER TABLE class_enrollments
    ADD COLUMN joined_via_code BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN join_method VARCHAR(30) NOT NULL DEFAULT 'PASSWORD'
        CHECK (join_method IN ('PASSWORD', 'ADMIN_ROSTER', 'INVITATION', 'assigned'));

COMMENT ON TABLE class_enrollments IS 'Ghi danh lớp học phần đồng nhất: cả đường giảng viên thêm sinh viên trực tiếp và sinh viên tự nhập mật khẩu tham gia lớp đều lưu chung một dạng bản ghi trên class_enrollments; dùng PostgreSQL transaction-scoped advisory lock theo class_id chống vượt max_students; status = enrolled mở cổng Enrollment Gate (HTTP 403) cho MF-01/MF-02';

-- -----------------------------------------------------------------------------
-- 5. BẢNG MỚI IN_CLASS_EXAM_SHIFTS: Ca thi trong lớp theo CLO & Độ khó (MF-05 / R6)
-- [Target Contract — FE đã bắt đầu gửi SELECTED_CLOS/selectedCloIds/selectedDifficulties,
--  BE đang nâng cấp từ ALL_COURSE_BANK/SELECTED_POOL, ca cũ SELECTED_POOL tiếp tục đọc và vận hành tương thích]
-- -----------------------------------------------------------------------------
CREATE TABLE in_class_exam_shifts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    class_id UUID NOT NULL,
    lecturer_id UUID NOT NULL, -- Bắt buộc khớp classes.lecturer_id (Chỉ GV đứng lớp được sở hữu/điều khiển)
    shift_name VARCHAR(150) NOT NULL,
    description TEXT NULL,
    rubric_id UUID NULL,
    exam_duration_minutes INT NULL DEFAULT 15,
    start_time TIMESTAMPTZ NOT NULL,
    end_time TIMESTAMPTZ NOT NULL,
    status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED',
    
    -- Cấu hình nguồn câu hỏi theo CLO / Kho môn học & Độ khó (1-10 câu/SV)
    question_pool_mode VARCHAR(30) NOT NULL DEFAULT 'ALL_COURSE_BANK',
    selected_clo_ids UUID[] NULL DEFAULT '{}',
    selected_difficulties VARCHAR(20)[] NOT NULL DEFAULT ARRAY['easy', 'medium', 'hard'],
    selected_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb, -- Chỉ giữ đọc tương thích ngược cho ca cũ SELECTED_POOL
    total_questions_per_student INT NOT NULL DEFAULT 3,

    -- Cấu hình mật khẩu xoay vòng TOTP 5 phút
    totp_secret_key VARCHAR(128) NOT NULL,
    password_rotation_interval_seconds INT NOT NULL DEFAULT 300, -- 5 phút
    password_grace_period_seconds INT NOT NULL DEFAULT 60,       -- 30-60 giây gia hạn
    
    -- Cấu hình hình thức làm bài, follow-up & hiển thị điểm
    has_follow_up BOOLEAN NOT NULL DEFAULT false,
    max_follow_up_questions INT NOT NULL DEFAULT 2,
    is_auto_publish_grades BOOLEAN NOT NULL DEFAULT true,
    transcript_buffer_seconds INT NOT NULL DEFAULT 60,
    allow_transcript_edit BOOLEAN NOT NULL DEFAULT true,
    
    -- Trạng thái chốt điểm One-Way Lock (Mở hiển thị điểm cho Sinh viên)
    is_locked BOOLEAN NOT NULL DEFAULT false,
    finalized_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NULL DEFAULT CURRENT_TIMESTAMP,
    
    CONSTRAINT ck_in_class_exam_shifts_time CHECK (end_time >= start_time),
    CONSTRAINT ck_in_class_exam_shifts_exam_duration CHECK (exam_duration_minutes IS NULL OR (exam_duration_minutes BETWEEN 1 AND 60)),
    CONSTRAINT ck_in_class_exam_shifts_status CHECK (status IN ('SCHEDULED', 'IN_PROGRESS', 'FINALIZED', 'CLOSED')),
    CONSTRAINT ck_in_class_exam_shifts_pool_mode CHECK (question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL')),
    CONSTRAINT ck_in_class_exam_shifts_total_questions CHECK (total_questions_per_student BETWEEN 1 AND 10),
    CONSTRAINT ck_in_class_exam_shifts_buffer CHECK (transcript_buffer_seconds BETWEEN 10 AND 300),
    CONSTRAINT ck_in_class_exam_shifts_max_followup CHECK (max_follow_up_questions BETWEEN 0 AND 5),
    CONSTRAINT fk_in_class_shifts_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
    CONSTRAINT fk_in_class_shifts_lecturer FOREIGN KEY (lecturer_id) REFERENCES users(id) ON DELETE RESTRICT,
    CONSTRAINT fk_in_class_shifts_rubric FOREIGN KEY (rubric_id) REFERENCES rubrics(id) ON DELETE SET NULL
);

CREATE INDEX ix_in_class_exam_shifts_class_status_created ON in_class_exam_shifts(class_id, status, created_at DESC);
CREATE INDEX ix_in_class_exam_shifts_lecturer ON in_class_exam_shifts(lecturer_id);

COMMENT ON TABLE in_class_exam_shifts IS 'Ca thi đánh giá quá trình tổ chức tại lớp học: chỉ Class.LecturerId được tạo/điều khiển; tạo mới dùng ALL_COURSE_BANK hoặc SELECTED_CLOS (chặn HTTP 422 nếu thiếu câu); SV chỉ xem điểm sau khi GV bấm finalize-grades (FINALIZED, is_locked = true)';
COMMENT ON COLUMN in_class_exam_shifts.is_auto_publish_grades IS 'Đẩy điểm AI thời gian thực qua /hubs/in-class-shift lên bảng điều khiển của Giảng viên để hậu kiểm; Sinh viên chỉ xem được điểm/nhận xét sau khi Giảng viên bấm Chốt điểm (FINALIZED, is_locked = true)';

-- -----------------------------------------------------------------------------
-- 6. BẢNG MỚI IN_CLASS_SHIFT_PASSWORDS: Mật khẩu xoay vòng 5 phút chuẩn 3NF (R6)
-- -----------------------------------------------------------------------------
CREATE TABLE in_class_shift_passwords (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_id UUID NOT NULL,
    plain_code VARCHAR(10) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    valid_from TIMESTAMPTZ NOT NULL,
    valid_to TIMESTAMPTZ NOT NULL,
    grace_until TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    
    CONSTRAINT ck_shift_password_times CHECK (valid_to > valid_from AND grace_until >= valid_to),
    CONSTRAINT uq_in_class_shift_passwords_shift_valid_from UNIQUE (shift_id, valid_from),
    CONSTRAINT fk_shift_passwords_shift FOREIGN KEY (shift_id) REFERENCES in_class_exam_shifts(id) ON DELETE CASCADE
);

-- Chỉ mục B-Tree tối ưu cho truy vấn xác thực O(1)
CREATE INDEX ix_in_class_shift_passwords_shift_valid ON in_class_shift_passwords(shift_id, valid_from, grace_until);

COMMENT ON TABLE in_class_shift_passwords IS 'Lưu trữ lịch sử và mật khẩu hiện hành xoay vòng tự động mỗi 5 phút kèm khoảng gia hạn 30-60s';

-- -----------------------------------------------------------------------------
-- 7. BẢNG MỚI IN_CLASS_SHIFT_PARTICIPANTS: Sinh viên tham gia ca thi trong lớp (R6)
-- -----------------------------------------------------------------------------
CREATE TABLE in_class_shift_participants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_id UUID NOT NULL,
    student_id UUID NOT NULL,
    assigned_question_id UUID NULL,
    assigned_question_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status VARCHAR(20) NOT NULL DEFAULT 'JOINED',
    
    -- Tổng hợp điểm số ca thi
    total_ai_score NUMERIC(4,2) NULL,
    total_final_score NUMERIC(4,2) NULL,
    
    CONSTRAINT ck_in_class_shift_participants_status CHECK (status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT')),
    CONSTRAINT ck_participants_scores CHECK (
        (total_ai_score IS NULL OR (total_ai_score >= 0.00 AND total_ai_score <= 10.00)) AND
        (total_final_score IS NULL OR (total_final_score >= 0.00 AND total_final_score <= 10.00))
    ),
    CONSTRAINT fk_participants_shift FOREIGN KEY (shift_id) REFERENCES in_class_exam_shifts(id) ON DELETE CASCADE,
    CONSTRAINT fk_participants_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_participants_assigned_q FOREIGN KEY (assigned_question_id) REFERENCES practice_questions(id) ON DELETE SET NULL,
    CONSTRAINT uq_in_class_shift_participants_shift_student UNIQUE (shift_id, student_id)
);

CREATE INDEX ix_in_class_shift_participants_student ON in_class_shift_participants(student_id, shift_id);
CREATE INDEX ix_in_class_shift_participants_assigned_question ON in_class_shift_participants(assigned_question_id);

COMMENT ON TABLE in_class_shift_participants IS 'Quản lý sinh viên tham gia ca thi lớp: assigned_question_ids cố định bộ N câu Anti-Collision khi refresh/resume; điểm chỉ mở cho SV khi status/ca đạt FINALIZED';

-- -----------------------------------------------------------------------------
-- 8. BẢNG MỚI IN_CLASS_EXAM_SUBMISSIONS: Chi tiết câu trả lời & Điểm AI (R6)
-- -----------------------------------------------------------------------------
CREATE TABLE in_class_exam_submissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    shift_id UUID NOT NULL,
    student_id UUID NOT NULL,
    question_id UUID NOT NULL,
    transcript TEXT NOT NULL,
    
    -- Cấu trúc câu hỏi phụ Follow-up (bù điểm ComputeEffectiveQuestionScore >= câu chính)
    is_follow_up BOOLEAN NOT NULL DEFAULT false,
    parent_submission_id UUID NULL,
    follow_up_index INT NOT NULL DEFAULT 0,
    follow_up_prompt TEXT NULL,
    
    -- Kết quả AI đánh giá & Giảng viên hậu kiểm
    ai_score NUMERIC(4,2) NULL,
    ai_feedback TEXT NULL,
    ai_confidence_score NUMERIC(3,2) NULL,
    cot_trace TEXT NULL,
    final_score NUMERIC(4,2) NULL,
    lecturer_notes TEXT NULL,
    
    status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED',
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    graded_at TIMESTAMPTZ NULL,
    
    CONSTRAINT ck_in_class_exam_submissions_status CHECK (status IN ('SUBMITTED', 'AI_GRADED', 'AUDITED')),
    CONSTRAINT ck_in_class_exam_submissions_followup_index CHECK (follow_up_index BETWEEN 0 AND 5),
    CONSTRAINT ck_in_class_subs_scores CHECK (
        (ai_score IS NULL OR (ai_score >= 0.00 AND ai_score <= 10.00)) AND
        (final_score IS NULL OR (final_score >= 0.00 AND final_score <= 10.00)) AND
        (ai_confidence_score IS NULL OR (ai_confidence_score >= 0.00 AND ai_confidence_score <= 1.00))
    ),
    CONSTRAINT fk_in_class_subs_shift FOREIGN KEY (shift_id) REFERENCES in_class_exam_shifts(id) ON DELETE CASCADE,
    CONSTRAINT fk_in_class_subs_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_in_class_subs_question FOREIGN KEY (question_id) REFERENCES practice_questions(id) ON DELETE RESTRICT,
    CONSTRAINT fk_in_class_subs_parent FOREIGN KEY (parent_submission_id) REFERENCES in_class_exam_submissions(id) ON DELETE CASCADE,
    CONSTRAINT uq_in_class_exam_submissions_shift_student UNIQUE (shift_id, student_id, question_id, follow_up_index)
);

CREATE INDEX ix_in_class_exam_submissions_shift_student ON in_class_exam_submissions(shift_id, student_id, submitted_at DESC);
CREATE INDEX ix_in_class_exam_submissions_student ON in_class_exam_submissions(student_id, submitted_at DESC);
CREATE INDEX ix_in_class_exam_submissions_question ON in_class_exam_submissions(question_id);

COMMENT ON TABLE in_class_exam_submissions IS 'Lưu chi tiết câu trả lời, transcript, điểm AI (bù điểm Follow-up ComputeEffectiveQuestionScore) và điểm hậu kiểm của giảng viên trong ca thi lớp (Zero R2 Audio)';

-- -----------------------------------------------------------------------------
-- 8b. BẢNG AI_EVALUATIONS: Bổ sung student_id, in_class_submission_id, ck_ai_evaluations_type và XOR 4 luồng ([DB-01])
-- -----------------------------------------------------------------------------
ALTER TABLE ai_evaluations
    ADD COLUMN student_id UUID NULL,
    ADD COLUMN in_class_submission_id UUID NULL,
    ADD CONSTRAINT fk_ai_evaluations_student FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
    ADD CONSTRAINT fk_ai_evaluations_in_class FOREIGN KEY (in_class_submission_id) REFERENCES in_class_exam_submissions(id) ON DELETE CASCADE;

CREATE INDEX ix_ai_evaluations_student ON ai_evaluations(student_id);
CREATE INDEX ix_ai_evaluations_in_class_submission ON ai_evaluations(in_class_submission_id);

ALTER TABLE ai_evaluations DROP CONSTRAINT IF EXISTS ck_ai_evaluations_type;
ALTER TABLE ai_evaluations ADD CONSTRAINT ck_ai_evaluations_type 
    CHECK (answer_type IN ('practice', 'mock_exam', 'exam', 'in_class'));

ALTER TABLE ai_evaluations DROP CONSTRAINT IF EXISTS ck_ai_evaluations_xor;
ALTER TABLE ai_evaluations ADD CONSTRAINT ck_ai_evaluations_xor CHECK (
    (answer_type = 'practice' AND practice_answer_id IS NOT NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR
    (answer_type = 'mock_exam' AND mock_exam_answer_id IS NOT NULL AND practice_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR
    (answer_type = 'exam' AND exam_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND in_class_submission_id IS NULL) OR
    (answer_type = 'in_class' AND in_class_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL)
);

COMMENT ON COLUMN ai_evaluations.student_id IS 'Khóa ngoại trực diện tới sinh viên phục vụ truy xuất O(log N) trên Student Dashboard';
COMMENT ON COLUMN ai_evaluations.in_class_submission_id IS 'Khóa ngoại liên kết tới bài nộp ca thi trên lớp MF-05';

-- -----------------------------------------------------------------------------
-- 9. BỔ SUNG KHÓA NGOẠI CLO & CẤU TRÚC VÀO KHO CÂU HỎI (R8)
-- -----------------------------------------------------------------------------
ALTER TABLE practice_questions
    ADD COLUMN clo_id UUID NULL,
    ADD CONSTRAINT fk_practice_questions_clo FOREIGN KEY (clo_id) REFERENCES course_clos(id) ON DELETE SET NULL;

CREATE INDEX ix_practice_questions_clo ON practice_questions(clo_id);

ALTER TABLE exam_questions
    ADD COLUMN clo_id UUID NULL,
    ADD COLUMN structure_id UUID NULL,
    ADD CONSTRAINT fk_exam_questions_clo FOREIGN KEY (clo_id) REFERENCES course_clos(id) ON DELETE SET NULL,
    ADD CONSTRAINT fk_exam_questions_structure FOREIGN KEY (structure_id) REFERENCES exam_structures(id) ON DELETE SET NULL;

CREATE INDEX ix_exam_questions_clo ON exam_questions(clo_id);
CREATE INDEX ix_exam_questions_structure ON exam_questions(structure_id);

ALTER TABLE exam_sets
    ADD COLUMN is_sample_set BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX ix_exam_sets_sample ON exam_sets(course_id, is_sample_set);

COMMENT ON COLUMN exam_sets.is_sample_set IS 'Đánh dấu bộ đề thi mẫu do Trưởng bộ môn ban hành làm căn cứ sinh đề thi thật';

-- -----------------------------------------------------------------------------
-- 9b. BẢNG REAL_EXAM_SESSION_SHIFTS: Sức chứa động max_seats (1-40), Examiner & Proctor (R3 / MF-04)
-- -----------------------------------------------------------------------------
ALTER TABLE real_exam_session_shifts
    ADD COLUMN max_seats INT NOT NULL DEFAULT 40,
    ADD COLUMN examiner_user_id UUID NOT NULL,
    ADD COLUMN proctor_user_id UUID NOT NULL,
    ADD CONSTRAINT ck_shifts_max_seats CHECK (max_seats BETWEEN 1 AND 40),
    ADD CONSTRAINT fk_shifts_examiner FOREIGN KEY (examiner_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    ADD CONSTRAINT fk_shifts_proctor FOREIGN KEY (proctor_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    ADD CONSTRAINT ck_shifts_examiner_proctor_distinct CHECK (examiner_user_id <> proctor_user_id);

CREATE INDEX ix_shifts_examiner ON real_exam_session_shifts(examiner_user_id);
CREATE INDEX ix_shifts_proctor ON real_exam_session_shifts(proctor_user_id);

COMMENT ON COLUMN real_exam_session_shifts.max_seats IS 'Sức chứa động 1-40 máy trạm cho ca thi phòng Lab; kết hợp import DSSV hàng loạt và ShiftMutationGuard chặn sửa/xóa ca đã phát sinh dữ liệu';
COMMENT ON COLUMN real_exam_session_shifts.examiner_user_id IS 'Giảng viên chấm thi / hậu kiểm Evidence Panel bài thi phòng Lab (bị loại trừ 100% khi phân công phúc khảo)';
COMMENT ON COLUMN real_exam_session_shifts.proctor_user_id IS 'Cán bộ coi thi / giám thị điểm danh SeatNumber 1..max_seats và báo cáo vi phạm phòng Lab';

-- -----------------------------------------------------------------------------
-- 10. BẢNG APPEAL_REQUESTS: Mở rộng Cổng Khảo thí & Quy trình 5 Bước (R7)
-- -----------------------------------------------------------------------------
ALTER TABLE appeal_requests
    ADD COLUMN received_by_officer_id UUID NULL,
    ADD COLUMN officer_received_at TIMESTAMPTZ NULL,
    ADD COLUMN officer_notes TEXT NULL,
    ADD COLUMN assigned_lecturer_id UUID NULL,
    ADD COLUMN assigned_by_officer_at TIMESTAMPTZ NULL,
    ADD COLUMN regraded_at TIMESTAMPTZ NULL,
    ADD COLUMN proposed_score NUMERIC(4,2) NULL,
    ADD COLUMN regrade_reason TEXT NULL,
    ADD COLUMN decided_by_officer_id UUID NULL,
    ADD COLUMN decided_at TIMESTAMPTZ NULL,
    ADD COLUMN decision VARCHAR(16) NULL,
    ADD COLUMN decision_notes TEXT NULL,
    ADD CONSTRAINT fk_appeals_officer FOREIGN KEY (received_by_officer_id) REFERENCES users(id) ON DELETE SET NULL,
    ADD CONSTRAINT fk_appeals_lecturer FOREIGN KEY (assigned_lecturer_id) REFERENCES users(id) ON DELETE SET NULL,
    ADD CONSTRAINT fk_appeals_decided_officer FOREIGN KEY (decided_by_officer_id) REFERENCES users(id) ON DELETE SET NULL,
    ADD CONSTRAINT ck_appeals_regrade_score CHECK (proposed_score IS NULL OR (proposed_score >= 0.00 AND proposed_score <= 10.00)),
    ADD CONSTRAINT ck_appeals_final_decision CHECK (decision IS NULL OR decision IN ('APPROVED', 'REJECTED'));

-- Cập nhật CHECK constraint cho status của appeal_requests (chuẩn hóa 5 bước R7, 100% do examination_officer điều phối)
ALTER TABLE appeal_requests DROP CONSTRAINT IF EXISTS ck_appeal_requests_status;
ALTER TABLE appeal_requests DROP CONSTRAINT IF EXISTS appeal_requests_status_check;

ALTER TABLE appeal_requests ADD CONSTRAINT ck_appeal_requests_status CHECK (
    status IN (
        'SUBMITTED_TO_EXAM_OFFICE',  -- Bước 1: Sinh viên nộp đơn (hạn 3 ngày), chờ Cán bộ Khảo thí tiếp nhận & thẩm tra
        'ASSIGNED_TO_LECTURER',      -- Bước 3: Cán bộ Khảo thí phân công Giảng viên chấm lại độc lập (<= 24 bài/GV)
        'IN_REVIEW',                 -- Bước 4: Giảng viên mở Evidence Panel đối soát bài
        'REGRADED_BY_LECTURER',      -- Bước 4: Giảng viên hoàn tất chấm lại, gửi đề xuất điểm mới & biên bản giải trình
        'APPROVED',                  -- Bước 5: Cán bộ Khảo thí phê duyệt cập nhật điểm chính thức (mở One-Way Lock)
        'REJECTED',                  -- Bước 5: Cán bộ Khảo thí bác bỏ phúc khảo, giữ nguyên điểm ban đầu
        'CANCELLED'                  -- Sinh viên rút đơn
    )
);

CREATE INDEX ix_appeals_workflow_officer ON appeal_requests(received_by_officer_id, status);
CREATE INDEX ix_appeals_workflow_lecturer ON appeal_requests(assigned_lecturer_id, status);
CREATE INDEX ix_appeals_decided_officer ON appeal_requests(decided_by_officer_id, status);

COMMENT ON COLUMN appeal_requests.received_by_officer_id IS 'Cán bộ Khảo thí tiếp nhận & thẩm tra đơn phúc khảo đầu mối';
COMMENT ON COLUMN appeal_requests.assigned_lecturer_id IS 'Giảng viên chuyên môn độc lập được Khảo thí phân công chấm lại (định mức <= 24 bài/GV, loại trừ Giám khảo đầu)';
COMMENT ON COLUMN appeal_requests.decided_by_officer_id IS 'Cán bộ Khảo thí thẩm định & phê duyệt quyết định phúc khảo cuối cùng';

-- -----------------------------------------------------------------------------
-- 11. BẢNG DEAD_LETTER_QUEUES: Phân định Quản lý Admin (MF-01/02) vs Khảo thí (MF-04) (R2)
-- -----------------------------------------------------------------------------
ALTER TABLE dead_letter_queues
    ADD COLUMN flow_type VARCHAR(30) NOT NULL DEFAULT 'OFFICIAL_EXAM',
    ADD COLUMN managed_by_role VARCHAR(30) NOT NULL DEFAULT 'examination_officer',
    ADD COLUMN resolved_by_user_id UUID NULL,
    ADD COLUMN resolution_notes TEXT NULL,
    ADD CONSTRAINT ck_dlq_flow_type CHECK (flow_type IN ('PRACTICE', 'MOCK_EXAM', 'OFFICIAL_EXAM', 'IN_CLASS_EXAM')),
    ADD CONSTRAINT ck_dlq_managed_role CHECK (managed_by_role IN ('admin', 'examination_officer', 'lecturer')),
    ADD CONSTRAINT fk_dlq_resolved_by FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;

-- Đồng bộ phân quyền quản lý & replay DLQ theo chuẩn AGENTS.md:
-- admin phụ trách MF-01/MF-02; examination_officer phụ trách MF-04; department_head bị cắt bỏ hoàn toàn
UPDATE dead_letter_queues SET managed_by_role = 'admin' WHERE flow_type IN ('PRACTICE', 'MOCK_EXAM');
UPDATE dead_letter_queues SET managed_by_role = 'examination_officer' WHERE flow_type = 'OFFICIAL_EXAM';

CREATE INDEX ix_dead_letter_queues_flow_status ON dead_letter_queues(flow_type, status, created_at);
CREATE INDEX ix_dead_letter_queues_managed_role ON dead_letter_queues(managed_by_role, status);

COMMENT ON COLUMN dead_letter_queues.managed_by_role IS 'Vai trò chịu trách nhiệm giám sát và replay DLQ: admin (MF-01/MF-02), examination_officer (MF-04); department_head bị cắt bỏ hoàn toàn khỏi DLQ';

COMMIT;
```

---

## 3. ĐẶC TẢ HỢP ĐỒNG API RESTFUL & DTOS (API CONTRACTS & DTOS SPECIFICATION)

### 3.1. Quy chuẩn Thiết kế API & Xử lý Lỗi RFC 7807 ProblemDetails
Mọi API đều tuân thủ các quy tắc bất biến:
- URL chuẩn RESTful, sử dụng danh từ số nhiều, chữ thường, phân tách bằng dấu gạch ngang (`kebab-case`).
- Xác thực qua Bearer JWT Token (`Authorization: Bearer <token>`).
- Toàn bộ phản hồi lỗi tuân thủ chuẩn **RFC 7807 (ProblemDetails)** với định dạng:
```json
{
  "type": "https://errors.oralexam.edu.vn/validation-error",
  "title": "Dữ liệu yêu cầu không hợp lệ",
  "status": 400,
  "detail": "Số câu hỏi follow-up phải nằm trong khoảng từ 1 đến 5 câu.",
  "instance": "/api/v1/department-head/official-exams/shifts/7f8e9d0c/follow-up-config",
  "code": "INVALID_FOLLOW_UP_RANGE",
  "traceId": "00-84a1d82f7c0a4e76a6bfa9f6d7c71d6f-7b0b6c2d1e-01"
}
```

### 3.2. Danh mục Hợp đồng API & DTOs Chi Tiết

#### PHÂN HỆ 1: CHUỖI PHÂN CẤP QUẢN LÝ HỌC THUẬT (ACADEMIC HIERARCHY — R5)

##### 1.1. Admin tạo môn học và gán Trưởng bộ môn
- **HTTP Method:** `POST`
- **URI:** `/api/v1/admin/courses`
- **Quyền truy cập:** `admin`
- **Request Body (`CreateCourseWithDeptHeadRequest`):**
```json
{
  "code": "SWE301",
  "name": "Software Architecture and Design",
  "credits": 3,
  "semesterId": "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
  "departmentHeadUserId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "maxMockExamsPerDay": 3,
  "transcriptBufferSeconds": 60
}
```
- **Response `201 Created` (`CourseSummaryResponse`):**
```json
{
  "id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "code": "SWE301",
  "name": "Software Architecture and Design",
  "credits": 3,
  "semesterId": "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
  "departmentHeadUserId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "departmentHeadName": "TS. Tran Van A",
  "isActive": true,
  "createdAt": "2026-11-03T15:00:00Z"
}
```
- **Mã lỗi:** `400 Bad Request` (Dữ liệu sai), `404 Not Found` (Không tìm thấy Semester hoặc User), `409 Conflict` (Mã môn học đã tồn tại), `422 Unprocessable Entity` (User được gán không có role `department_head`).

##### 1.2. Trưởng bộ môn phân công Giảng viên giảng dạy môn học (N-N)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/department-head/courses/{courseId}/assign-lecturers`
- **Quyền truy cập:** `department_head` (Kiểm tra người dùng hiện tại là Trưởng BM của môn học này hoặc `admin`)
- **Request Body (`AssignLecturersToCourseRequest`):**
```json
{
  "lecturerUserIds": [
    "2c963f66-5717-4562-b3fc-3fa85f64afa6",
    "8d249f66-1234-4562-b3fc-4ba85f64afc1"
  ]
}
```
- **Response `200 OK` (`CourseLecturersAssignmentResponse`):**
```json
{
  "courseId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "totalAssigned": 2,
  "assignedLecturers": [
    {
      "lecturerId": "2c963f66-5717-4562-b3fc-3fa85f64afa6",
      "fullName": "ThS. Nguyen Van B",
      "email": "nguyenvanb@fe.edu.vn",
      "assignedAt": "2026-11-03T15:05:00Z"
    },
    {
      "lecturerId": "8d249f66-1234-4562-b3fc-4ba85f64afc1",
      "fullName": "TS. Le Thi C",
      "email": "lethic@fe.edu.vn",
      "assignedAt": "2026-11-03T15:05:00Z"
    }
  ]
}
```
- **Mã lỗi:** `403 Forbidden` (Người dùng không phải Trưởng BM của môn), `404 Not Found` (Môn học không tồn tại).

##### 1.2b. Trưởng bộ môn & Admin quản trị Chuẩn đầu ra Học phần (`course_clos` CRUD & Chặn xóa `HTTP 409`)
- **Các cổng API hiện hành:**
  - `GET /api/v1/courses/managed-for-clos` — Lấy danh sách môn học được phép quản lý CLO.
  - `POST /api/v1/courses/{id}/clos` — Tạo mới chuẩn đầu ra (`cloCode`, `description`, `bloomLevel` mặc định `Understand`, `orderIndex`, `isActive`).
  - `PUT /api/v1/courses/{id}/clos/{cloId}` — Cập nhật thông tin hoặc tắt hiệu lực (`isActive = false`).
  - `DELETE /api/v1/courses/{id}/clos/{cloId}` — Xóa chuẩn đầu ra chưa phát sinh liên kết.
- **Quyền truy cập:** `department_head` của môn phụ trách và **code hiện tại cũng cho phép `admin` quản lý CLO**.
- **Bảo vệ toàn vẹn tham chiếu khi xóa CLO (`HTTP 409 Conflict`):** CLO đã được câu hỏi (`practice_questions` / `exam_questions`) hoặc cấu trúc đề (`exam_structures` / `slot_definitions`) tham chiếu **tuyệt đối không được xóa (trả `HTTP 409 Conflict`)**; người quản lý chỉ chuyển `is_active = false` khi cần ngừng sử dụng.

##### 1.3. Giảng viên tạo Lớp học phần kèm Mật khẩu ghi danh
- **HTTP Method:** `POST`
- **URI:** `/api/v1/lecturer/classes`
- **Quyền truy cập:** `lecturer` (Hệ thống xác thực Giảng viên đã có bản ghi trong `course_lecturers` của môn này)
- **Request Body (`CreateClassByLecturerRequest`):**
```json
{
  "courseId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "semesterId": "1a2b3c4d-5e6f-7a8b-9c0d-1e2f3a4b5c6d",
  "classCode": "SE1701",
  "className": "Kiến trúc Phần mềm - Lớp SE1701",
  "maxStudents": 35,
  "joinPassword": "ClassSecret@2026"
}
```
- **Response `201 Created` (`ClassDetailResponse`):**
```json
{
  "id": "7f8e9d0c-1b2a-3c4d-5e6f-7a8b9c0d1e2f",
  "courseId": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "courseCode": "SWE301",
  "classCode": "SE1701",
  "className": "Kiến trúc Phần mềm - Lớp SE1701",
  "joinCode": "SE1701X8",
  "lecturerId": "2c963f66-5717-4562-b3fc-3fa85f64afa6",
  "maxStudents": 35,
  "currentStudentsCount": 0,
  "allowSelfEnrollment": true,
  "createdAt": "2026-11-03T15:10:00Z"
}
```

##### 1.4. Sinh viên tự ghi danh vào lớp bằng mã và mật khẩu (Khóa Tương Tranh Sĩ Số & Cổng MF-01/02)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/student/classes/join`
- **Quyền truy cập:** `student`
- **Cơ chế khóa tương tranh, Đồng nhất bản ghi & Enrollment Gate:** Cả đường giảng viên thêm sinh viên trực tiếp vào lớp và đường sinh viên tự nhập mật khẩu tham gia lớp đều **lưu chung một dạng bản ghi chuẩn hóa trên `class_enrollments`** (`status = 'enrolled'`). Handler khởi tạo transaction kèm **PostgreSQL transaction-scoped advisory lock theo `class_id`** (`pg_advisory_xact_lock`) để tuần tự hóa kiểm tra `COUNT(enrolled) < classes.max_students`, ngăn chặn tuyệt đối race condition vượt sĩ số. Sau khi có bản ghi `status = 'enrolled'` trong lớp active của môn active, sinh viên mới được phép khởi tạo phiên `MF-01` hoặc thi thử `MF-02` (`StudentCourseAccess` $\to$ `HTTP 403 Forbidden` nếu chưa ghi danh).
- **Request Body (`StudentJoinClassRequest`):**
```json
{
  "joinCode": "SE1701X8",
  "password": "ClassSecret@2026"
}
```
- **Response `200 OK` (`StudentJoinClassResponse`):**
```json
{
  "enrollmentId": "aa11bb22-33cc-44dd-55ee-66ff77889900",
  "classId": "7f8e9d0c-1b2a-3c4d-5e6f-7a8b9c0d1e2f",
  "classCode": "SE1701",
  "courseCode": "SWE301",
  "courseName": "Software Architecture and Design",
  "enrolledAt": "2026-11-03T15:12:00Z",
  "status": "enrolled"
}
```
- **Mã lỗi:** `400 Bad Request` (Mật khẩu lớp không đúng), `404 Not Found` (Mã tham gia không tồn tại), `409 Conflict` (Sinh viên đã tham gia lớp này rồi), `422 Unprocessable Entity` (Lớp học đã đủ sĩ số tối đa `max_students`).

---

#### PHÂN HỆ 2: CA THI TRONG LỚP THEO CLO/ĐỘ KHÓ & MẬT KHẨU XOAY VÒNG (IN-CLASS EXAM SHIFTS — MF-05 / R6)

> **Trạng thái đồng bộ hợp đồng (`[Target Contract]`):** Thiết kế chọn nguồn đề `MF-05 SELECTED_CLOS` + `selected_difficulties` đang ở trạng thái **`[Target Contract — FE đã bắt đầu gửi SELECTED_CLOS/selectedCloIds/selectedDifficulties, BE đang nâng cấp từ ALL_COURSE_BANK/SELECTED_POOL, ca cũ SELECTED_POOL tiếp tục đọc và vận hành tương thích]`**.

##### 2.0. Giảng viên tra cứu thống kê nguồn câu hỏi theo CLO & Độ khó trước khi tạo ca
- **HTTP Method:** `GET`
- **URI:** `/api/v1/lecturer/in-class-shifts/pool-stats?classId={classId}`
- **Quyền truy cập:** `lecturer` (**Chỉ Giảng viên trực tiếp phụ trách lớp `Class.LecturerId`**; từ chối `HTTP 403 Forbidden` đối với giảng viên khác)
- **Response `200 OK` (`InClassQuestionPoolStatsResponse`):** Trả về tổng số câu hỏi `practice_questions` (`approval_status = 'APPROVED'` và `is_active = true`) của môn học phân tách theo từng chuẩn đầu ra `course_clos` active và từng mức độ khó (`easy`, `medium`, `hard`) để Giảng viên cấu hình nguồn đề chính xác.

##### 2.1. Giảng viên tạo Ca thi trong lớp theo CLO & Độ khó
- **HTTP Method:** `POST`
- **URI:** `/api/v1/lecturer/in-class-shifts`
- **Quyền truy cập:** `lecturer` (**Bắt buộc là Giảng viên trực tiếp phụ trách lớp `Class.LecturerId`**)
- **Request Body (`CreateInClassExamShiftRequest`):**
```json
{
  "classId": "7f8e9d0c-1b2a-3c4d-5e6f-7a8b9c0d1e2f",
  "shiftName": "Kiểm tra vấn đáp giữa kỳ - Mẫu thiết kế phần mềm",
  "description": "Đánh giá quá trình 15 phút, mỗi sinh viên trả lời 3 câu hỏi cân bằng theo CLO và độ khó",
  "examDurationMinutes": 15,
  "startTime": "2026-11-03T15:30:00Z",
  "endTime": "2026-11-03T16:00:00Z",
  "questionPoolMode": "SELECTED_CLOS",
  "selectedCloIds": [
    "00000000-0000-0000-0000-000000000061",
    "00000000-0000-0000-0000-000000000062"
  ],
  "selectedDifficulties": ["easy", "medium", "hard"],
  "totalQuestionsPerStudent": 3,
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "isAutoPublishGrades": true,
  "transcriptBufferSeconds": 60,
  "allowTranscriptEdit": true
}
```
- **Quy tắc ràng buộc nguồn đề (`HTTP 422 Unprocessable Entity`):**
  - `totalQuestionsPerStudent`: bắt buộc `1–10` câu/sinh viên.
  - `questionPoolMode`: tạo ca mới chỉ nhận **`"ALL_COURSE_BANK"`** hoặc **`"SELECTED_CLOS"`** (bỏ chọn từng câu lẻ `selectedQuestionIds` trên form tạo mới; hệ thống chỉ giữ đọc tương thích ngược `"SELECTED_POOL"` / `selected_question_ids` cho các ca lịch sử cũ).
  - Chặn **`HTTP 422`** nếu `selectedCloIds.Count > totalQuestionsPerStudent` hoặc tổng câu `APPROVED` + `is_active` khớp CLO/độ khó không đủ (thông báo rõ CLO/mức thiếu, **tuyệt đối không tự bù câu ngoài CLO/mức đã chọn**).
- **Response `201 Created` (`InClassExamShiftResponse`):**
```json
{
  "id": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "classId": "7f8e9d0c-1b2a-3c4d-5e6f-7a8b9c0d1e2f",
  "classCode": "SE1701",
  "shiftName": "Kiểm tra vấn đáp giữa kỳ - Mẫu thiết kế phần mềm",
  "questionPoolMode": "SELECTED_CLOS",
  "selectedCloIds": [
    "00000000-0000-0000-0000-000000000061",
    "00000000-0000-0000-0000-000000000062"
  ],
  "selectedDifficulties": ["easy", "medium", "hard"],
  "totalQuestionsPerStudent": 3,
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "examDurationMinutes": 15,
  "status": "SCHEDULED",
  "isLocked": false,
  "createdAt": "2026-11-03T15:15:00Z"
}
```

##### 2.2. Giảng viên phát lệnh Bắt đầu ca thi (Kích hoạt Xoay vòng Mật khẩu)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/lecturer/in-class-shifts/{id}/activate` *(Alias: `/api/v1/lecturer/in-class-shifts/{id}/start`)*
- **Quyền truy cập:** `lecturer` (**Chỉ `Class.LecturerId`**)
- **Response `200 OK` (`StartInClassShiftResponse`):**
```json
{
  "shiftId": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "status": "IN_PROGRESS",
  "currentPassword": "849201",
  "validFrom": "2026-11-03T15:30:00Z",
  "validUntil": "2026-11-03T15:35:00Z",
  "graceUntil": "2026-11-03T15:36:00Z",
  "rotationIntervalSeconds": 300
}
```

##### 2.3. Giảng viên lấy Mật khẩu xoay vòng đang chiếu trên bảng
- **HTTP Method:** `GET`
- **URI:** `/api/v1/lecturer/in-class-shifts/{id}/active-password`
- **Quyền truy cập:** `lecturer` (**Chỉ `Class.LecturerId`**)
- **Response `200 OK` (`ActiveRotatingPasswordResponse`):**
```json
{
  "shiftId": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "currentPassword": "849201",
  "validUntil": "2026-11-03T15:35:00Z",
  "secondsRemaining": 184,
  "previousPassword": "612490",
  "graceUntil": "2026-11-03T15:31:00Z",
  "isGracePeriodActive": false
}
```

##### 2.4. Sinh viên nhập Mật khẩu xoay vòng để vào ca thi
- **HTTP Method:** `POST`
- **URI:** `/api/v1/student/in-class-shifts/{id}/join`
- **Quyền truy cập:** `student` (Bắt buộc đang `enrolled` trong lớp học)
- **Request Body (`JoinInClassShiftRequest`):**
```json
{
  "enteredPassword": "849201"
}
```
- **Response `200 OK` (`JoinInClassShiftResponse`):**
```json
{
  "participantId": "ee556677-8899-0011-2233-445566778899",
  "shiftId": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "status": "IN_PROGRESS",
  "durationMinutes": 15,
  "mustSubmitBefore": "2026-11-03T15:50:00Z",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "assignedQuestions": [
    {
      "questionId": "11223344-5566-7788-9900-aabbccddeeff",
      "orderIndex": 1,
      "title": "So sánh Factory Method & Abstract Factory",
      "content": "Hãy giải thích sự khác biệt giữa Factory Method và Abstract Factory?",
      "difficulty": "medium",
      "bloomLevel": "Analyze",
      "rubricCriteria": [
        { "name": "Hiểu bản chất Factory Method", "maxScore": 5.0 },
        { "name": "So sánh đúng tính đa hình và họ đối tượng", "maxScore": 5.0 }
      ]
    },
    {
      "questionId": "22334455-6677-8899-0011-bbccddeeff00",
      "orderIndex": 2,
      "title": "Nguyên lý Single Responsibility (SRP)",
      "content": "Trình bày nguyên lý SRP trong SOLID và đưa ví dụ vi phạm?",
      "difficulty": "easy",
      "bloomLevel": "Understand",
      "rubricCriteria": [
        { "name": "Định nghĩa chính xác một lý do thay đổi", "maxScore": 5.0 },
        { "name": "Đưa ví dụ minh họa hợp lý", "maxScore": 5.0 }
      ]
    },
    {
      "questionId": "33445566-7788-9900-1122-ccddeeff0011",
      "orderIndex": 3,
      "title": "Dependency Inversion Principle (DIP)",
      "content": "Phân tích cách áp dụng DIP trong kiến trúc Clean Architecture?",
      "difficulty": "hard",
      "bloomLevel": "Evaluate",
      "rubricCriteria": [
        { "name": "Giải thích phụ thuộc vào abstraction", "maxScore": 5.0 },
        { "name": "Sơ đồ phụ thuộc hướng tâm của Clean Architecture", "maxScore": 5.0 }
      ]
    }
  ]
}
```
- **Mã lỗi:** `401 Unauthorized` (Mật khẩu sai hoặc đã hết hạn ngoài khoảng grace period), `403 Forbidden` (Sinh viên không thuộc danh sách `enrolled` của lớp học này).

##### 2.5. Sinh viên nộp bài làm ca thi trong lớp
- **HTTP Method:** `POST`
- **URI:** `/api/v1/student/in-class-shifts/{id}/submit-answer`
- **Quyền truy cập:** `student`
- **Request Body (`SubmitInClassAnswerRequest`):**
```json
{
  "questionId": "11223344-5566-7788-9900-aabbccddeeff",
  "transcript": "Factory Method định nghĩa một interface tạo đối tượng nhưng để lớp con quyết định lớp nào được khởi tạo. Abstract Factory cung cấp một interface để tạo một họ các đối tượng có liên quan hoặc phụ thuộc lẫn nhau mà không cần chỉ định các lớp cụ thể của chúng.",
  "isFollowUp": false,
  "parentSubmissionId": null
}
```
- **Response `200 OK` (`SubmitInClassAnswerResponse`):**
```json
{
  "submissionId": "aabbccdd-1122-3344-5566-778899aabbcc",
  "status": "SUBMITTED",
  "message": "Đã lưu bài làm an toàn (< 100ms Persist-First). Hệ thống đang chấm AI song song qua BoundedChannel.",
  "submittedAt": "2026-11-03T15:42:00Z"
}
```
> **Lưu ý nghiệp vụ Invariant 8 & 9:** Ca thi trong lớp MF-05 **TUYỆT ĐỐI KHÔNG LƯU AUDIO R2**, chỉ lưu transcript văn bản. `GradingQueueWorker` (`MaxDegreeOfParallelism = 12`) chấm song song (`AI_GRADED`), bù điểm câu phụ theo `ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính; bấm Bỏ qua giữ nguyên điểm câu chính) và đẩy điểm thời gian thực qua `/hubs/in-class-shift` (`InClassShiftHub`) cho **Giảng viên** theo dõi & hậu kiểm (`AUDITED`). **Sinh viên** khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có), còn **con số điểm & nhận xét của Sinh viên chỉ hiện sau khi Giảng viên bấm Chốt điểm (`FINALIZED`, `is_locked = true`)**.

##### 2.6. Giảng viên xem bài nộp & kết quả AI chấm real-time
- **HTTP Method:** `GET`
- **URI:** `/api/v1/lecturer/in-class-shifts/{id}/submissions`
- **Quyền truy cập:** `lecturer` (**Chỉ `Class.LecturerId`**)
- **Response `200 OK` (`InClassShiftSubmissionsListResponse`):**
```json
{
  "shiftId": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "totalParticipants": 32,
  "submissions": [
    {
      "submissionId": "aabbccdd-1122-3344-5566-778899aabbcc",
      "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
      "studentRollNumber": "SE170123",
      "studentName": "Nguyen Van D",
      "transcript": "Factory Method định nghĩa một interface tạo đối tượng nhưng để lớp con quyết định lớp nào được khởi tạo.",
      "aiScore": 8.0,
      "aiFeedback": "Phân biệt chính xác họ đối tượng và cách mở rộng Open-Closed Principle.",
      "aiConfidenceScore": 0.92,
      "adjustedScore": null,
      "finalScore": 8.0,
      "status": "AI_GRADED"
    }
  ]
}
```

##### 2.7. Giảng viên hậu kiểm & điều chỉnh điểm thành phần (`AUDITED`)
- **HTTP Method:** `PUT`
- **URI:** `/api/v1/lecturer/in-class-shifts/submissions/{submissionId}/adjust-score`
- **Quyền truy cập:** `lecturer` (**Chỉ `Class.LecturerId`**)
- **Request Body (`AdjustInClassGradeRequest`):**
```json
{
  "adjustedScore": 9.0,
  "adjustmentReason": "Sinh viên bổ sung thêm ví dụ thực tế trong Spring Framework rất chuẩn xác."
}
```
- **Response `200 OK` (`AdjustInClassGradeResponse`):**
```json
{
  "submissionId": "aabbccdd-1122-3344-5566-778899aabbcc",
  "previousScore": 8.0,
  "finalScore": 9.0,
  "adjustedScore": 9.0,
  "adjustmentReason": "Sinh viên bổ sung thêm ví dụ thực tế trong Spring Framework rất chuẩn xác.",
  "reviewedAt": "2026-11-03T15:55:00Z",
  "status": "AUDITED"
}
```

##### 2.8. Giảng viên chốt bảng điểm thành phần (`FINALIZED` $\to$ One-Way Lock & Mở điểm cho Sinh viên)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/lecturer/in-class-shifts/{id}/finalize-grades`
- **Quyền truy cập:** `lecturer` (**Chỉ `Class.LecturerId`**)
- **Response `200 OK` (`FinalizeInClassGradesResponse`):**
```json
{
  "shiftId": "c1d2e3f4-a5b6-7c8d-9e0f-1a2b3c4d5e6f",
  "status": "FINALIZED",
  "isLocked": true,
  "finalizedAt": "2026-11-03T16:00:00Z",
  "totalGradedStudents": 32,
  "averageScore": 7.85
}
```

---

#### PHÂN HỆ 3: QUẢN LÝ DEAD-LETTER QUEUE (DLQ SEPARATION — R2)

> **Quy tắc bất biến R2:** `admin` toàn quyền quản lý & replay DLQ cho `MF-01` (`PRACTICE`) và `MF-02` (`MOCK_EXAM`); `examination_officer` toàn quyền quản lý & replay DLQ cho `MF-04` (`OFFICIAL_EXAM`); `department_head` bị **cắt bỏ hoàn toàn** khỏi quyền truy cập và replay `dead_letter_queues`.

##### 3.1. Admin xem tác vụ DLQ sự cố MF-01 & MF-02
- **HTTP Method:** `GET`
- **URI:** `/api/v1/admin/dlq/tasks`
- **Query Params:** `status=pending&flowType=PRACTICE,MOCK_EXAM&page=1&pageSize=20`
- **Quyền truy cập:** `admin`
- **Response `200 OK`:** Danh sách tác vụ DLQ của luồng luyện tập tự do (`MF-01`) và thi thử có hạn ngạch (`MF-02`).

##### 3.2. Admin Replay tác vụ lỗi MF-01 & MF-02
- **HTTP Method:** `POST`
- **URI:** `/api/v1/admin/dlq/tasks/{id}/replay`
- **Quyền truy cập:** `admin`
- **Response `200 OK`:** `{ "id": "d1000001-0000-4000-8000-000000000001", "status": "replaying", "replayedAt": "2026-11-03T15:20:00Z" }`

##### 3.3. Cán bộ Khảo thí xem tác vụ DLQ bài thi thật MF-04
- **HTTP Method:** `GET`
- **URI:** `/api/v1/examination-officer/dlq/tasks`
- **Query Params:** `status=pending&page=1&pageSize=20` (Mặc định lọc cứng `flow_type = 'OFFICIAL_EXAM'`)
- **Quyền truy cập:** `examination_officer`
- **Response `200 OK`:** Danh sách bài thi thật phòng lab gặp sự cố timeout LLM/Whisper.

##### 3.4. Cán bộ Khảo thí Replay tác vụ bài thi thật MF-04
- **HTTP Method:** `POST`
- **URI:** `/api/v1/examination-officer/dlq/tasks/{id}/replay`
- **Quyền truy cập:** `examination_officer`
- **Response `200 OK`:** `{ "id": "d1000002-0000-4000-8000-000000000002", "status": "replaying", "replayedBy": "examination_officer", "replayedAt": "2026-11-03T15:25:00Z" }`

---

#### PHÂN HỆ 4: CẤU HÌNH FOLLOW-UP THI THẬT & PHÂN BỔ NHÂN SỰ CA THI (R3)

##### 4.1. Trưởng bộ môn độc quyền cấu hình Follow-up cho Kỳ thi / Ca thi thật
- **HTTP Method:** `PUT`
- **URI:** `/api/v1/official-exams/sessions/{id}/follow-up-config` *(Alias: `/api/v1/department-head/official-exams/sessions/{id}/follow-up-config`)*
- **Quyền truy cập:** `department_head,admin` *(Khảo thí CẤM cấu hình)*
- **Request Body (`UpdateSessionFollowUpConfigRequest`):**
```json
{
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2
}
```
- **Response `200 OK` (`SessionFollowUpConfigResponse`):**
```json
{
  "sessionId": "4a5b6c7d-8e9f-0a1b-2c3d-4e5f6a7b8c9d",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "updatedAt": "2026-11-03T15:22:00Z"
}
```
- **Ràng buộc:** `maxFollowUpQuestions` trong khoảng $[1, 5]$ (mặc định 2). Nếu kỳ thi/ca thi đã mở xuất bản đề (`is_exam_published = true`) thì từ chối `HTTP 403 Forbidden`.

##### 4.2. Cán bộ Khảo thí tạo ca thi phòng Lab (`max_seats` 1–40, Examiner & Proctor, Import DSSV & `ShiftMutationGuard`)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/examination-officer/official-exams/sessions/{sessionId}/shifts` *(Alias: `/api/v1/official-exams/shifts`)*
- **Quyền truy cập:** `examination_officer,admin`
- **Request Body (`CreateShiftWithStaffRequest`):**
```json
{
  "shiftName": "Ca 1 - Kíp Sáng",
  "labRoom": "LAB-301",
  "maxSeats": 40,
  "proctorUserId": "11111111-0000-0000-0000-000000000001",
  "examinerUserId": "22222222-0000-0000-0000-000000000002",
  "scheduledStartTime": "2026-11-10T08:00:00Z",
  "scheduledEndTime": "2026-11-10T10:00:00Z"
}
```
- **Ràng buộc bất biến:**
  - `maxSeats`: Sức chứa động của ca thi từ `1` đến `40` chỗ ngồi; phục vụ import DSSV hàng loạt (Excel/CSV) phân bổ `SeatNumber` `1..max_seats` và phát đề không trùng (`uq_tickets_shift_exam_set`) từ kho `HANDED_OVER`.
  - `ShiftMutationGuard`: Chặn sửa cấu hình trọng yếu hoặc xóa ca thi khi ca đã phát sinh vé thi, bài nộp hoặc đã mở xuất bản đề (`is_exam_published = true`).
  - `proctorUserId != examinerUserId`: Nếu trùng nhau, hệ thống trả về mã lỗi `HTTP 422 Unprocessable Entity` (*"Giám thị và Giám khảo của cùng một ca thi phải là hai nhân sự độc lập"*).
  - `proctorUserId` phải có role `proctor` hoặc `lecturer`; `examinerUserId` bắt buộc phải có role `lecturer` (**"Giám khảo" là `lecturer` được phân công chấm/hậu kiểm `examiner_user_id` trong luồng thi thật, không phải một role đăng nhập độc lập thứ 7**; đồng thời nhân sự này bị loại trừ 100% khỏi danh sách chấm phúc khảo của ca thi).
- **Response `201 Created` (`CreateShiftResponse`):** Khởi tạo ca thi thành công ở trạng thái `scheduled`.

---

#### PHÂN HỆ 5: GIỚI HẠN QUYỀN HẠN GIÁM THỊ (PROCTOR BOUNDARIES — R4)

##### 5.1. Giám thị điểm danh sinh viên theo số ghế (`SeatNumber` `1..max_seats`, tối đa 40)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/proctor/shifts/{id}/attendance`
- **Quyền truy cập:** `proctor` (Chỉ giám thị được phân công cho ca thi này)
- **Request Body (`ProctorSeatAttendanceRequest`):**
```json
{
  "seatNumber": 12,
  "isPresent": true,
  "note": "Đã kiểm tra thẻ sinh viên SE170123 trùng khớp CMND/CCCD"
}
```
- **Response `200 OK`:** `{ "seatNumber": 12, "studentRollNumber": "SE170123", "checkedIn": true, "checkedInAt": "2026-11-03T15:25:00Z" }`

##### 5.2. Giám thị lập biên bản vi phạm an ninh phòng thi
- **HTTP Method:** `POST`
- **URI:** `/api/v1/proctor/shifts/{id}/violations`
- **Quyền truy cập:** `proctor`
- **Request Body (`ReportProctorViolationRequest`):**
```json
{
  "seatNumber": 12,
  "ticketId": "88aa99bb-00cc-11dd-22ee-33ff44aa55bb",
  "eventType": "UNAUTHORIZED_MATERIALS",
  "severity": "HIGH",
  "details": "Thí sinh mở tài liệu giấy giấu dưới bàn phím trong lúc máy Kiosk đang ghi âm"
}
```
- **Response `201 Created`:** Lưu bản ghi vào `exam_anti_cheat_logs` với `logged_by = 'PROCTOR'`, đồng thời broadcast cảnh báo realtime qua SignalR Hub `/hubs/anti-cheat`.

---

#### PHÂN HỆ 6: QUY TRÌNH PHÚC KHẢO NỘI BỘ 5 BƯỚC CHUẨN FPTU (APPEALS WORKFLOW — R7)

##### 6.1. Bước 1 — Sinh viên nộp đơn phúc khảo sau công bố điểm (trong hạn 3 ngày)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/student/appeals` *(Alias: `/api/v1/appeals`)*
- **Quyền truy cập:** `student`
- **Request Body (`SubmitAppealRequest`):**
```json
{
  "ticketId": "88aa99bb-00cc-11dd-22ee-33ff44aa55bb",
  "submissionId": "aabbccdd-1122-3344-5566-778899aabbcc",
  "reason": "Em đã trả lời đầy đủ 3 ý về Clean Architecture nhưng điểm AI chỉ ghi nhận 1 ý."
}
```
- **Response `201 Created`:** Khởi tạo đơn với `status = 'SUBMITTED_TO_EXAM_OFFICE'`. Hệ thống tự động phát thông báo chuông in-app đồng thời tới Cán bộ Khảo thí (`examination_officer`) để thụ lý và Trưởng Bộ Môn (`department_head`) để theo dõi chuyên môn học thuật.

##### 6.2. Bước 2 — Cán bộ Khảo thí tiếp nhận & Thẩm tra tính hợp lệ
- **HTTP Method:** `GET`
- **URI:** `/api/v1/examination-officer/appeals?status=SUBMITTED_TO_EXAM_OFFICE` *(Alias: `/api/v1/appeals?status=SUBMITTED_TO_EXAM_OFFICE`)*
- **Quyền truy cập:** `examination_officer,admin` *(Trưởng Bộ Môn chỉ nhận thông báo in-app giám sát học thuật, không phân công/phê duyệt)*
- **Response `200 OK`:** Danh sách đơn phúc khảo mới nộp. Cán bộ Khảo thí thẩm tra thời hạn nộp đơn (trong hạn **3 ngày** kể từ khi công bố điểm) và quy chế trước khi tiến hành phân công.

##### 6.3. Bước 3 — Cán bộ Khảo thí xem đề xuất phân bổ $\le 24$ bài/GV & Phân công Giảng viên chấm lại
- **API Đề xuất phân bổ tối ưu:** `GET /api/v1/examination-officer/appeals/allocation-proposal` *(Alias: `/api/v1/examination-officer/appeals/propose-allocation`)*
  - **Quyền truy cập:** `examination_officer,admin`
  - **Response `200 OK`:** Trả về danh sách phân bổ tự động theo giải thuật Greedy Min-Load Balancing với định mức trần trần $\le 24$ bài/GV, tự động loại trừ 100% Giám khảo ca thi ban đầu (`examiner_user_id`).
- **API Phân công chấm lại:** `POST /api/v1/examination-officer/appeals/batch-assign` *(hoặc `POST /api/v1/examination-officer/appeals/{id}/assign-lecturer`)*
  - **Quyền truy cập:** `examination_officer,admin`
  - **Request Body (`BatchAssignAppealsRequest`):**
```json
{
  "assignments": [
    {
      "appealId": "99aa88bb-11cc-22dd-33ee-44ff55aa66bb",
      "assignedLecturerId": "2c963f66-5717-4562-b3fc-3fa85f64afa6"
    }
  ]
}
```
  - **Response `200 OK`:** Cập nhật `status = 'ASSIGNED_TO_LECTURER'`, ghi nhận `assigned_lecturer_id` và `assigned_by_officer_at`.

##### 6.4. Bước 4 — Giảng viên chấm lại độc lập trên Evidence Panel & Gửi đề xuất điểm
- **HTTP Method:** `PUT`
- **URI:** `/api/v1/lecturer/appeals/{id}/regrade`
- **Quyền truy cập:** `lecturer` (Đúng Giảng viên độc lập được Cán bộ Khảo thí phân công)
- **Request Body (`RegradeAppealSubmissionRequest`):**
```json
{
  "proposedScore": 7.5,
  "regradeReason": "Đã nghe lại file audio niêm phong R2 trên Waveform Player đoạn 02:15-02:45. Sinh viên có phân tích đúng Dependency Inversion nhưng STT bị nhận diện sai từ khóa chuyên ngành SE."
}
```
- **Response `200 OK`:** Cập nhật `status = 'REGRADED_BY_LECTURER'`, ghi nhận `proposedScore` và `regraded_at`. Ràng buộc `regradeReason` bắt buộc $\ge 10$ ký tự (nếu thiếu trả về `HTTP 422 Unprocessable Entity`).

##### 6.5. Bước 5 — Cán bộ Khảo thí thẩm định & Phê duyệt quyết định cuối cùng mở One-Way Lock
- **HTTP Method:** `POST`
- **URI:** `/api/v1/examination-officer/appeals/{id}/decision`
- **Quyền truy cập:** `examination_officer,admin`
- **Request Body (`ReviewAppealDecisionRequest`):**
```json
{
  "decision": "APPROVED",
  "decisionNotes": "Chấp thuận đề xuất nâng điểm từ 5.0 lên 7.5 sau khi thẩm tra biên bản giải trình của Giảng viên chấm lại độc lập."
}
```
- **Response `200 OK`:** Cập nhật `status = 'APPROVED'` (hoặc `'REJECTED'`), `decided_by_officer_id = EO.Id`, `decision = 'APPROVED'`. Nếu `APPROVED`, hệ thống kích hoạt đường ngoại lệ hợp lệ duy nhất của `OneWayLockInterceptor`, cập nhật `final_score` mới vào `student_exam_tickets`, khóa lại DB an toàn. Xuất báo cáo điểm phúc khảo Excel (.xlsx) và PDF ký số. Gửi thông báo kết quả cho Sinh viên và Trưởng Bộ Môn.

---

#### PHÂN HỆ 7: PHÂN TÁCH ĐỘC LẬP NGÂN HÀNG CÂU HỎI (QUESTION BANK SEPARATION — R8)

##### 7.1. Sinh câu hỏi Luyện tập & Thi thử từ Chuẩn CLO (Độc lập)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/questions/practice/generate-from-clo`
- **Quyền truy cập:** `lecturer`, `department_head`
- **Bảng CSDL đích:** `practice_questions`

##### 7.2. Sinh câu hỏi Thi thật bám sát Ma trận Cấu trúc Đề (Exam Blueprint)
- **HTTP Method:** `POST`
- **URI:** `/api/v1/department-head/questions/official/generate-from-matrix`
- **Quyền truy cập:** `department_head`
- **Bảng CSDL đích:** `exam_questions` (Ràng buộc cứng `structure_id`, `clo_id`, barem $\sum \equiv 10.0$đ).

---

## 4. MA TRẬN PHÂN QUYỀN RBAC 6 ROLES (RBAC PERMISSION MATRIX)

Dưới đây là ma trận phân quyền chi tiết cho toàn bộ các tài nguyên và hành động trong hệ thống sau khi chuẩn hóa theo R1–R8 (v6.3):

| Phân hệ / Tài nguyên | Hành động / API Endpoint | `student` | `lecturer` | `department_head` | `examination_officer` | `proctor` | `admin` |
|:---|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| **Học kỳ (Semesters)** | Tạo / Chỉnh sửa học kỳ (`/api/v1/admin/semesters`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ (Toàn quyền)** |
| **Môn học (Courses)** | Tạo / Cập nhật môn học (`/api/v1/admin/courses`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ (Toàn quyền)** |
| **Trưởng bộ môn** | Chỉ định Trưởng BM vào môn (`/courses/{id}/assign-dept-head`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ (Duy nhất)** |
| **Chuẩn đầu ra (CLOs)** | Quản lý CRUD `course_clos` (`/courses/managed-for-clos`, `/courses/{id}/clos/{cloId}` — chặn xóa `409`) | ❌ | ❌ | **✅ (Chủ quản môn)** | ❌ | ❌ | **✅ (Code hiện tại hỗ trợ)** |
| **Phân công Môn** | Phân công nhiều GV vào môn (`/courses/{id}/assign-lecturers`) | ❌ | ❌ | **✅ (Chủ quản môn)** | ❌ | ❌ | **✅** |
| **Lớp học (Classes)** | Tạo lớp & Đổi mật khẩu lớp (`/api/v1/lecturer/classes`) | ❌ | **✅ (GV được gán)** | **✅** | ❌ | ❌ | **✅** |
| **Ghi danh Lớp** | Nhập mật khẩu tự tham gia lớp (`/classes/join` — advisory lock) | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Ca thi Lớp (In-Class)** | Thống kê `pool-stats`, Tạo, Bắt đầu, Đóng ca (`/lecturer/in-class-shifts`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **Mật khẩu xoay vòng** | Lấy mật khẩu xoay vòng chiếu bảng (`.../active-password`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **Vào ca thi Lớp** | Nhập mật khẩu xoay vòng làm bài (`/student/in-class-shifts/{id}/join`) | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Điểm thành phần** | Xem bài nộp real-time, hậu kiểm `AUDITED` (`.../adjust-score`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **Chốt điểm Lớp** | Khóa sổ `FINALIZED` (`is_locked = true`) & mở điểm cho SV (`.../finalize-grades`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **Cấu hình Follow-up** | Bật/tắt & chỉnh số câu follow-up thi thật (`.../follow-up-config`) | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | ❌ | ❌ |
| **Kỳ thi thật (Official)** | Tạo kỳ thi, ca thi lab (`max_seats` 1–40, import DSSV, `ShiftMutationGuard`) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | **✅** |
| **Phát lệnh Mở đề** | Mở xuất bản đề ca thi thật (`is_exam_published = true`) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | ❌ |
| **Điểm danh Phòng Lab** | Điểm danh `SeatNumber` `1..max_seats`, đối chiếu CCCD (`/proctor/.../attendance`) | ❌ | ❌ | ❌ | **✅** | **✅ (Phạm vi duy nhất)** | **✅** |
| **Báo cáo vi phạm Lab** | Ghi log vi phạm an ninh phòng thi (`/proctor/.../violations` + `/hubs/anti-cheat`) | ❌ | ❌ | ❌ | **✅** | **✅ (Phạm vi duy nhất)** | **✅** |
| **Công bố điểm Thi thật** | Bấm công bố điểm 1 lần duy nhất (`publish-grades` $\to$ One-Way Lock) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | ❌ |
| **DLQ MF-01 & MF-02** | Xem & Replay tác vụ lỗi Luyện tập / Thi thử (`/admin/dlq/*`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅ (Duy nhất)** |
| **DLQ MF-04** | Xem & Replay bài thi thật lỗi chấm AI (`/examination-officer/dlq/*`) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | ❌ |
| **Nộp Phúc khảo (B1)** | Nộp đơn phúc khảo trong hạn 3 ngày (`/student/appeals`) | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **Tiếp nhận Phúc khảo (B2)** | Tiếp nhận & thẩm tra hồ sơ (`/examination-officer/appeals`) | ❌ | ❌ | **🔔 (Chỉ nhận in-app notif)** | **✅ (Đầu mối)** | ❌ | **✅** |
| **Giao GV Chấm lại (B3)** | Xem đề xuất $\le 24$ bài/GV & phân công GV (`.../batch-assign`) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | **✅** |
| **Chấm lại Phúc khảo (B4)** | Nghe audio R2, đề xuất điểm mới (`/lecturer/appeals/.../regrade`) | ❌ | **✅ (GV độc lập được giao)** | ❌ | ❌ | ❌ | ❌ |
| **Duyệt Phúc khảo (B5)** | Phê duyệt quyết định & mở One-Way Lock (`.../decision`) | ❌ | ❌ | ❌ | **✅ (Duy nhất)** | ❌ | **✅** |
| **Kho câu hỏi Ôn tập** | Tạo/sinh câu hỏi dùng chung MF-01/02/05 (`/questions/practice/*`) | ❌ | **✅** | **✅** | ❌ | ❌ | **✅** |
| **Kho câu hỏi Thi thật** | Tạo câu hỏi gắn slot ma trận đề mẫu (`/questions/official/*`) | ❌ | **✅ (DRAFT)** | **✅ (Phê duyệt)** | ❌ | ❌ | ❌ |

---

## 5. CƠ CHẾ CA THI TRONG LỚP & MẬT KHẨU TỰ ĐỘNG XOAY VÒNG 5 PHÚT (IN-CLASS SHIFTS & ROTATING PASSWORD)

### 5.1. Đặc tả Thuật toán Xoay vòng Mật khẩu (Time-Window TOTP Algorithm)
Để đảm bảo sinh viên bắt buộc phải có mặt thể lý trong phòng học nhìn lên máy chiếu của Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`) mới lấy được mật khẩu, hệ thống triển khai cơ chế mật khẩu xoay vòng tự động mỗi 5 phút (300 giây) theo các nguyên tắc kỹ thuật sau:
1. **Thuật toán sinh mã OTP 6 số ngẫu nhiên an toàn (CSPRNG / TOTP RFC 6238):**
   - Mỗi chu kỳ 5 phút ($T = 300$ giây), máy chủ tính toán cửa sổ thời gian:
     $$\text{WindowIndex}(t) = \left\lfloor \frac{t - t_{\text{start}}}{300} \right\rfloor$$
   - Khi ca thi bắt đầu hoặc chuyển giao chu kỳ mới, hệ thống sinh một mã 6 ký tự số và ghi trực tiếp vào bảng `in_class_shift_passwords` (kèm ràng buộc `uq_in_class_shift_passwords_shift_valid_from` chống ghi đúp khi polling đồng thời):
     * `valid_from = T_current`
     * `valid_to = T_current + 300s`
     * `grace_until = valid_to + 60s` (Khoảng gia hạn 30–60 giây)
2. **Cơ chế Khoảng Gia hạn An toàn (Grace Period 30–60 giây):**
   - Khi sinh viên ngồi trong lớp bấm nút "Tham Gia" đúng vào giây thứ 299 hoặc 300, do độ trễ mạng (Network Latency) gói tin HTTP có thể đến máy chủ tại giây thứ 302 (thuộc chu kỳ mới).
   - Nhờ thuộc tính `grace_until = valid_to + 60s`, mật khẩu của chu kỳ trước đó vẫn được hệ thống chấp nhận hợp lệ trong vòng 60 giây sau khi chu kỳ mới bắt đầu.
3. **Truy vấn Xác thực $O(1)$ Không Lưu RAM (Zero-RAM Leakage):**
   - Khi sinh viên gửi mã $P$ tại thời điểm $T_{\text{now}}$, câu lệnh kiểm tra diễn ra trực tiếp qua chỉ mục B-Tree:
```sql
SELECT id, shift_id 
FROM in_class_shift_passwords
WHERE shift_id = @shiftId
  AND plain_code = @enteredPassword
  AND valid_from <= CURRENT_TIMESTAMP
  AND grace_until >= CURRENT_TIMESTAMP
LIMIT 1;
```
   - Câu truy vấn này quét chỉ mục `ix_in_class_shift_passwords_shift_valid` với thời gian thực thi $< 2$ms, tự động chấp nhận cả mật khẩu hiện hành và mật khẩu đang trong khoảng gia hạn, bảo đảm tính nhất quán trên cụm máy chủ nhiều node (Multi-Pod Cluster).

### 5.2. Pipeline Đánh giá AI Quá trình, Bù điểm Follow-up & Giao diện Hậu kiểm của Giảng viên
1. **Ghi nhận bài làm (Persist-First $< 100$ms):** Sinh viên phát biểu vấn đáp qua micro $\to$ hiệu đính transcript trong `transcript_buffer_seconds` $\to$ bấm nộp bài $\to$ bản ghi được lưu ngay lập tức vào `in_class_exam_submissions` với trạng thái `SUBMITTED` (**Zero-R2**).
2. **Đẩy hàng đợi BoundedChannel:** Task chấm điểm được đẩy vào kênh `BoundedChannel<GradingTask>(1000)` (`InClassGrading`) chạy song song trong `GradingQueueWorker` (`MaxDegreeOfParallelism = 12`).
3. **Gemini 1.5 Flash CoT Grading & Bù điểm Follow-up:** AI đối chiếu Transcript với Barem Rubric 10.0đ của câu hỏi, sinh điểm thành phần, nhận xét CoT và câu hỏi phụ theo ngữ cảnh (có cổng chống từ chối/đọc vẹt). Nếu sinh viên trả lời câu hỏi phụ, điểm hiệu dụng của câu hỏi được tính theo `ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính); nếu sinh viên bấm **Bỏ qua**, hệ thống giữ nguyên điểm câu chính.
4. **Màn hình Hậu kiểm Real-time của Giảng viên (`Class.LecturerId`):**
   - Chỉ Giảng viên trực tiếp phụ trách lớp mở bảng điều khiển ca thi nhận điểm AI thời gian thực qua `/hubs/in-class-shift` (`InClassShiftHub`): danh sách sinh viên hiển thị trực quan theo mức điểm và độ tự tin AI.
   - Giảng viên đọc transcript, đối chiếu CoT và hậu kiểm/điều chỉnh điểm (`final_score` / `AUDITED`) kèm lý do giải trình (`lecturer_notes`).
5. **Chốt điểm One-Way Lock & Mở điểm cho Sinh viên:** Sau khi hoàn tất rà soát cả lớp, Giảng viên bấm **"Chốt sổ điểm"** (`POST .../finalize-grades`) $\to$ chuyển ca và hồ sơ tham gia sang `FINALIZED`, kích hoạt `is_locked = true` (One-Way Lock) và **chính thức mở quyền xem điểm/nhận xét cho Sinh viên**.

### 5.3. Nguồn Đề Theo CLO/Độ Khó & Thuật Toán Tự Bốc Chống Trùng Lặp (Anti-Collision Algorithm)
1. **Cấu hình nguồn đề theo CLO & Độ khó (`question_pool_mode` — `[Target Contract — FE đã bắt đầu gửi SELECTED_CLOS/selectedCloIds/selectedDifficulties, BE đang nâng cấp từ ALL_COURSE_BANK/SELECTED_POOL, ca cũ SELECTED_POOL tiếp tục đọc và vận hành tương thích]`):**
   - Trước khi tạo ca, Giảng viên phụ trách lớp gọi `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId=...` để xem thống kê số câu `practice_questions` (`approval_status = 'APPROVED'` và `is_active = true`) theo từng CLO active và từng mức độ khó (`['easy', 'medium', 'hard']`).
   - Khi tạo ca mới (`total_questions_per_student` bắt buộc từ `1–10` câu/SV, kèm mảng `selected_difficulties`), Giảng viên chọn 1 trong 2 chế độ:
     - **`'ALL_COURSE_BANK'`**: Bốc cân bằng theo mức độ khó từ toàn bộ kho `practice_questions` (`APPROVED` + `is_active`) của môn học khớp `selected_difficulties`.
     - **`'SELECTED_CLOS'`**: Giảng viên chọn danh sách `selected_clo_ids UUID[]` active của môn; hệ thống phân bổ đều câu hỏi giữa các CLO và mức độ khó đã chọn (**bỏ chọn từng câu lẻ `selected_question_ids` khi tạo ca mới**, nhưng vẫn giữ đọc tương thích ngược `'SELECTED_POOL'` / `selected_question_ids` cho các ca lịch sử cũ).
   - **Chốt chặn `HTTP 422 Unprocessable Entity`:** Chặn ngay lập tức nếu `selected_clo_ids.Count > total_questions_per_student` hoặc thiếu câu `APPROVED` + `is_active` ở bất kỳ CLO/mức độ nào đã chọn (báo rõ CLO/mức thiếu, **tuyệt đối không tự bù câu ngoài CLO/mức đã chọn**).
2. **Thuật toán Least-Frequently-Assigned (LFA) kết hợp Hoán vị CSPRNG & Cố định Đề:**
   - Khi sinh viên $S_i$ nhập OTP tham gia ca thi, Backend truy vấn tần suất xuất hiện của từng câu hỏi trong tập nguồn dựa trên `in_class_shift_participants.assigned_question_ids` của ca hiện tại:
     $$\text{Freq}(Q_k) = \sum_{P \in \text{Participants}} \mathbb{I}(Q_k \in P.\text{assigned\_question\_ids})$$
   - Thuật toán cân bằng theo từng nhóm CLO / độ khó, ưu tiên các câu có $\text{Freq}(Q_k)$ thấp nhất và xáo trộn ngẫu nhiên mật mã (`RandomNumberGenerator.Shuffle`) để chọn đúng $N = \text{total\_questions\_per\_student}$ câu.
   - Bộ ID câu hỏi được lưu cố định vào `in_class_shift_participants.assigned_question_ids` (vòng đời `status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT')`), đảm bảo sinh viên F5 refresh hoặc kết nối lại vẫn nhận đúng bộ câu đã cấp, đồng thời chống nhìn bài / nhắc bài giữa các sinh viên ngồi cạnh nhau.
3. **Tối ưu hóa Bốc Đề 2 Pha Nhẹ Bộ Nhớ RAM (`EnterInClassShiftCommandHandler`):**
   - **Pha 1 (Lọc ID & Tính Tần Suất):** Chỉ truy vấn danh sách `Guid` câu hỏi (`CloId`, `Difficulty`) và mảng ID đã bốc trong ca từ CSDL để tính tần suất $O(K)$, không nạp toàn bộ nội dung đề bài và barem vào RAM.
   - **Pha 2 (Nạp Đầy Đủ $N$ Câu Đã Chọn):** Sau khi LFA chốt xong đúng $N$ câu hỏi, hệ thống mới nạp chi tiết đề bài của $N$ câu đó trả về cho Client sinh viên, tiết kiệm tới $90\%$ bộ nhớ RAM khi 120 sinh viên cùng nhập OTP đồng thời.

### 5.4. Pipeline Chấm Đa Luồng Song Song (`MaxDegreeOfParallelism = 12`) & Quy Tắc Hiển Thị Điểm `MF-05`
1. **Thiết kế Persist-First ($< 100$ms) & Hàng đợi Không Nghẽn (Zero Bottleneck):**
   - Khi 40–120 sinh viên cùng nộp bài, API lưu ngay bản ghi vào `in_class_exam_submissions` với trạng thái `SUBMITTED` trong $< 100$ms, trả `HTTP 200 OK` và đẩy tác vụ vào `BoundedChannel<GradingTask>(1000, BoundedChannelFullMode.Wait)`.
2. **Bộ Xử Lý Đa Luồng Song Song (`Parallel.ForEachAsync` — `MaxDegreeOfParallelism = 12`):**
   - Tiến trình nền `GradingQueueWorker` thực thi song song 12 tác vụ chấm điểm độc lập (tận dụng gói Gemini Billing Tier 1 — 1.000 RPM trên VPS 4 CPU / 6GB RAM): tải Barem Rubric 10.0đ $\to$ gọi Gemini 1.5 Flash CoT $\to$ Polly Retry 3 lần (`2s, 4s, 8s`) + Circuit Breaker $\to$ nếu lỗi kiệt quệ sẽ cô lập vào `dead_letter_queues` quét lại mỗi 5 phút (Zero Data Loss) $\to$ cập nhật `ai_score`, `ai_feedback`, `ai_confidence_score`, `cot_trace` và chuyển bài nộp sang `status = 'AI_GRADED'`.
3. **Đẩy Điểm Real-Time Cho Giảng Viên Hậu Kiểm & Ẩn Điểm Sinh Viên Trước Khi Chốt (`FINALIZED`):**
   - **Kênh Giảng viên (`/hubs/in-class-shift` — `InClassShiftHub`):** Ngay khi Worker AI hoàn tất chấm từng câu, tiến độ và điểm số (`AI_GRADED`) được đẩy thời gian thực lên màn hình điều khiển của **Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`)** để theo dõi và hậu kiểm (`AUDITED`).
   - **Kênh Sinh viên (Chống lộ điểm trước khi chốt sổ):** Trong suốt quá trình làm bài và khi ca chưa chốt, **Sinh viên khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ Follow-up (nếu có)**; **con số điểm & nhận xét của Sinh viên TUYỆT ĐỐI CHỈ hiện sau khi Giảng viên bấm Chốt điểm (`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` $\to$ `FINALIZED`, `is_locked = true`)** (cờ `is_auto_publish_grades` chỉ điều phối việc cập nhật điểm tự động lên Dashboard Giảng viên và mở công bố đồng loạt tại thời điểm `FINALIZED`, không bao giờ trả điểm sớm cho Sinh viên khi ca đang `IN_PROGRESS`/`CLOSED`).
4. **Tối Ưu Hóa Truy Vấn Bảng Điều Khiển Sinh Viên & Bộ Dữ Liệu Khởi Tạo FLM:**
   - **`GetStudentDashboardQueryHandler`:** Gom cụm cập nhật `SaveChangesAsync` 1 lần duy nhất và truy vấn `AiEvaluationDetails` trực tiếp qua `d.Evaluation.StudentId` ($O(\log N)$) tận dụng chỉ mục `ix_ai_evaluations_student`, loại bỏ triệt để OR JOIN 4 bảng.
   - **Bộ Dữ Liệu Seeder Chuẩn FLM:** Nạp sẵn dữ liệu chuẩn hóa các môn học FLM cùng ngân hàng câu hỏi chuẩn bám sát ma trận CLO 3NF và barem rubric 10.0đ.

---

## 6. QUY TRÌNH PHÚC KHẢO & MÁY TRẠNG THÁI (APPEALS WORKFLOW & STATE MACHINE)

### 6.1. Sơ đồ Tuần tự 5 Bước Phối Hợp Tác Chiến Chuẩn FPTU (Mermaid Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor SV as Sinh Viên (Student)
    actor EO as Cán Bộ Khảo Thí (Exam Officer)
    actor DH as Trưởng Bộ Môn (Dept Head)
    actor GV as Giảng Viên Chấm Lại Độc Lập (Lecturer)
    participant API as Backend API (.NET 8)
    participant DB as PostgreSQL 16 (3NF)

    Note over SV,API: Bước 1: Sinh viên nộp đơn trực tuyến (trong hạn 3 ngày sau công bố điểm)
    SV->>API: POST /api/v1/student/appeals (TicketId, Reason)
    API->>DB: INSERT INTO appeal_requests (status = 'SUBMITTED_TO_EXAM_OFFICE')
    API-->>SV: 201 Created (Đơn đã tiếp nhận tại Cổng Khảo thí)
    Note over API,DH: Hệ thống tự động bắn thông báo in-app cho Trưởng BM theo dõi chuyên môn học thuật

    Note over EO,DB: Bước 2: Khảo thí tiếp nhận & thẩm tra tính hợp lệ
    EO->>API: GET /api/v1/examination-officer/appeals?status=SUBMITTED_TO_EXAM_OFFICE
    API-->>EO: Danh sách đơn chờ thụ lý (Kiểm tra hạn 3 ngày sau công bố)
    EO->>API: Xác nhận hồ sơ hợp lệ tiếp nhận xử lý

    Note over EO,GV: Bước 3: Khảo thí xem đề xuất tối ưu <= 24 bài/GV & phân công Giảng viên
    EO->>API: GET /api/v1/examination-officer/appeals/allocation-proposal
    API-->>EO: Bảng đề xuất phân bổ tối ưu (Greedy Min-Load <= 24 bài/GV, loại trừ Giám khảo ca ban đầu)
    EO->>API: POST /api/v1/examination-officer/appeals/batch-assign (Assignments)
    API->>DB: UPDATE appeal_requests SET status = 'ASSIGNED_TO_LECTURER', assigned_lecturer_id = GV.Id
    API-->>EO: 200 OK (Đã giao bài cho Giảng viên chấm lại độc lập)

    Note over GV,DB: Bước 4: Giảng viên đối soát Evidence Panel & nộp điểm đề xuất
    GV->>API: GET /api/v1/lecturer/appeals/{id}
    API-->>GV: Evidence Panel (Audio R2 STT_MSSV.webm, Transcript Whisper gốc, Rubric 10.0, AI CoT)
    GV->>API: PUT /api/v1/lecturer/appeals/{id}/regrade (ProposedScore, RegradeReason >= 10 chars)
    API->>DB: UPDATE appeal_requests SET status = 'REGRADED_BY_LECTURER', proposed_score = 7.5, regrade_reason = 'Đã đối soát Waveform R2'
    API-->>GV: 200 OK (Đã nộp biên bản giải trình chấm lại)

    Note over EO,SV: Bước 5: Cán bộ Khảo thí thẩm định & phê duyệt quyết định cuối cùng
    EO->>API: POST /api/v1/examination-officer/appeals/{id}/decision (Decision: 'APPROVED', Notes)
    API->>DB: UPDATE appeal_requests SET status = 'APPROVED', decided_by_officer_id = EO.Id
    API->>DB: Kích hoạt ngoại lệ hợp lệ mở One-Way Lock cập nhật final_score trên student_exam_tickets
    API-->>EO: 200 OK (Phúc khảo hoàn tất, xuất báo cáo Excel/PDF ký số)
    API-->>SV: Thông báo cập nhật điểm chính thức thành công trên Student Portal
    API-->>DH: Thông báo kết quả phúc khảo để hoàn tất hồ sơ học thuật môn học
```

### 6.2. Thuật toán Phân bổ Bài Phúc khảo Định mức $\le 24$ bài/GV (R2 / R7)

Để đảm bảo tính khách quan học thuật và năng lực chấm thẩm định, quy trình phúc khảo áp dụng cơ chế phân bổ tự động kèm cổng điều chỉnh thủ công:
- **Định mức trần tuyệt đối:** Mỗi Giảng viên chấm lại tối đa 24 bài trong một đợt (`MaxRegradePapersPerLecturer = 24`).
- **Nguyên tắc phân định độc lập (Role Segregation):** Loại trừ 100% Giám khảo đã chấm thi ca ban đầu (`examiner_user_id` ghi nhận trên `real_exam_session_shifts`).
- **Tập tham số đầu vào:**
  - $N$: Tổng số đơn phúc khảo hợp lệ đang chờ phân công (`status = 'SUBMITTED_TO_EXAM_OFFICE'`).
  - $L = \{g_1, g_2, \dots, g_G\}$: Danh sách $G$ giảng viên thuộc bộ môn/môn học (từ `course_lecturers`) đủ tư cách và **không trùng** với Giám khảo ca ban đầu của bài thi.
  - $W(g_i)$: Số lượng bài phúc khảo hiện đang thụ lý của giảng viên $g_i$ ($0 \le W(g_i) \le 24$).
  - Dung lượng khả dụng của $g_i$: $C(g_i) = 24 - W(g_i)$.
  - Tổng dung lượng tiếp nhận toàn bộ môn: $C_{\text{total}} = \sum_{i=1}^G C(g_i)$.

#### 1. Trường hợp 1: Đủ dung lượng tiếp nhận ($N \le C_{\text{total}}$)
Hệ thống sử dụng giải thuật **Cân bằng tải Tham lam (Greedy Min-Load Balancing)** kết hợp **Ngưỡng chống chia lẻ (Anti-Micro-Allocation Threshold)**:
- **Phân bổ cơ bản:** Với mỗi đơn phúc khảo, hệ thống gán bài cho giảng viên $g^*$ có tải hiện tại thấp nhất:
  $$g^* = \arg\min_{g_i \in L, C(g_i) > 0} (W(g_i))$$
  Sau khi gán, cập nhật $W(g^*) \leftarrow W(g^*) + 1$ và $C(g^*) \leftarrow C(g^*) - 1$.
- **Quy tắc chống chia lẻ (Anti-Micro-Allocation):** Khi số lượng đơn $N$ nhỏ trong khi số lượng giảng viên $G$ lớn (ví dụ: $N = 3, G = 10$), việc chia lẻ mỗi giảng viên 1 bài gây phân mảnh công tác và khó kiểm soát tiến độ. Thuật toán thiết lập kích thước lô tối thiểu $B_{\min} = 3$ bài:
  - Số lượng giảng viên tối ưu tham gia đợt: $K = \min\left(G, \max\left(1, \left\lfloor \frac{N}{B_{\min}} \right\rfloor\right)\right)$.
  - Phân bổ tập trung cho $K$ giảng viên có tải thấp nhất, mỗi giảng viên nhận từ $\lfloor N/K \rfloor$ đến $\lceil N/K \rceil$ bài.
- **Cổng điều chỉnh thủ công (Manual Adjustment Gate):** API `GET /api/v1/examination-officer/appeals/allocation-proposal` trả về danh sách đề xuất. Cán bộ Khảo thí có toàn quyền xem xét và điều chỉnh thay đổi giảng viên cho từng bài thi trên giao diện trước khi bấm xác nhận `POST /batch-assign`.

#### 2. Trường hợp 2: Quá tải dung lượng tiếp nhận ($N > C_{\text{total}}$)
- Hệ thống phân bổ tối đa cho $G$ giảng viên đạt mức trần $W(g_i) = 24$ (tổng số bài phân bổ được là $C_{\text{total}}$).
- Số bài thặng dư $N_{\text{excess}} = N - C_{\text{total}}$ được giữ nguyên trạng thái `SUBMITTED_TO_EXAM_OFFICE` và gắn cờ `OVER_CAPACITY_PENDING`.
- Hệ thống tự động kích hoạt thông báo in-app gửi tới Cán bộ Khảo thí và Trưởng Bộ Môn để:
  1. Phân công bổ sung thêm Giảng viên vào môn học (`POST /api/v1/department-head/courses/{id}/lecturers`), hoặc
  2. Lập kế hoạch tổ chức chấm phúc khảo Đợt 2 ngay sau khi các bài Đợt 1 hoàn tất.

### 6.3. Đặc tả Máy trạng thái Đơn phúc khảo (Appeal State Machine)

Vòng đời đơn phúc khảo trải qua 5 trạng thái hợp chuẩn, bảo vệ bằng Check Constraint `ck_appeal_requests_status` và logic `OneWayLockInterceptor` (loại bỏ hoàn toàn trạng thái cũ lỗi thời `FORWARDED_TO_DEPT_HEAD`):
1. `SUBMITTED_TO_EXAM_OFFICE`: Sinh viên nộp đơn trên Student Portal (trong hạn 3 ngày sau khi ca thi công bố điểm). Đơn nằm tại hàng đợi tiếp nhận của Cán bộ Khảo thí. Thông báo in-app được gửi đồng thời tới Khảo thí và Trưởng Bộ Môn.
2. `ASSIGNED_TO_LECTURER`: Cán bộ Khảo thí phê chuẩn phân công Giảng viên chuyên môn độc lập chấm lại lần 2 (định mức $\le 24$ bài/GV, loại trừ Giám khảo ca ban đầu).
3. `IN_REVIEW`: Giảng viên mở Evidence Panel, nghe lại file ghi âm niêm phong `STT_MSSV.webm` trên Cloudflare R2 bằng Waveform Player, đối chiếu transcript và tiêu chí Barem Rubric 10.0.
4. `REGRADED_BY_LECTURER`: Giảng viên hoàn tất tái thẩm định, nộp điểm đề xuất mới (`proposed_score`) và biên bản giải trình bắt buộc $\ge 10$ ký tự (`regrade_reason`).
5. `APPROVED` / `REJECTED`: Cán bộ Khảo thí thẩm định kết quả và ra quyết định phê duyệt cuối cùng.
   - Nếu `APPROVED`: Kích hoạt ngoại lệ hợp lệ duy nhất của `OneWayLockInterceptor`, cập nhật điểm chính thức mới vào vé thi của sinh viên và khóa lại DB an toàn; xuất báo cáo Excel và PDF ký số PKI.
   - Nếu `REJECTED`: Bác bỏ phúc khảo, giữ nguyên điểm ban đầu của ca thi.
   - *(Trạng thái phụ `CANCELLED`: Sinh viên tự nguyện rút đơn khi đơn chưa được phân công).*

---

## 7. BĂNG TẢI PHÂN TÁCH ĐỘC LẬP NGÂN HÀNG CÂU HỎI (QUESTION BANK SEPARATION BLUEPRINT)

### 7.1. Sơ đồ Kiến trúc Băng tải Đôi (Dual-Track Question Pipeline)

```mermaid
graph TD
    subgraph Track1 ["LUỒNG 1: KHO CÂU HỎI MỞ DÙNG CHUNG (MF-01, MF-02 & MF-05)"]
        direction TB
        A1["Giảng viên / Trưởng BM"] -->|Soạn tay hoặc AI sinh từ CLO 3NF| B1["Tạo & Duyệt Câu Hỏi Ôn Luyện"]
        B1 -->|APPROVED + is_active| C1["practice_questions"]
        C1 -->|On-Demand Anti-3-Consecutive / Progressive| D1["MF-01: Luyện tập Tự do (Web SPA)"]
        C1 -->|Bốc theo ExamStructure + Quota GMT+7| D2["MF-02: Thi thử Tính giờ (paused_at)"]
        C1 -->|ALL_COURSE_BANK / SELECTED_CLOS Anti-Collision| D4["MF-05: Ca thi Trong lớp TOTP 5p"]
    end

    subgraph Track2 ["LUỒNG 2: KHO CÂU HỎI THI THẬT BẢO MẬT (MF-04)"]
        direction TB
        A2["Trưởng Bộ Môn"] -->|Quy định Tỷ lệ Bloom & Slot Definitions| B2["exam_structures"]
        B2 -->|Ban hành Bộ Đề Mẫu| C2["exam_sets: is_sample_set = true"]
        C2 -->|AI / GV soạn câu hỏi bám sát Slot Ma Trận| D3["exam_questions: status = DRAFT"]
        D3 -->|Thẩm định Barem Rubric = 10.0đ & CLO 3NF| E2{"Trưởng BM Duyệt?"}
        E2 -->|APPROVED| F2["exam_questions: status = APPROVED"]
        F2 -->|Đóng gói & Bàn giao Khảo thí| G2["exam_sets: status = HANDED_OVER"]
        G2 -->|Phát đề không trùng uq_tickets_shift_exam_set| H2["MF-04: OralExamination.DesktopKiosk (Proposed) / Web Fallback"]
    end

    style Track1 fill:#e6f7ff,stroke:#1890ff,stroke-width:2px
    style Track2 fill:#fff1f0,stroke:#f5222d,stroke-width:2px
```

### 7.2. Nguyên tắc Bất biến trong Phân tách Băng tải Soạn đề & Chống Trùng Bộ Đề Thi Thật
1. **Cô lập Dữ liệu Tuyệt đối:**
   - Kho mở (`practice_questions`) dùng chung cho tự luyện tập (`MF-01`), thi thử (`MF-02`) và ca thi trong lớp (`MF-05`), chỉ bốc các câu đã đạt `approval_status = 'APPROVED'` và `is_active = true`.
   - Kho thi thật (`exam_questions`) là tài sản khảo thí bảo mật cao chỉ phục vụ `MF-04`, sinh viên tuyệt đối không được truy cập API để xem trước câu hỏi.
2. **Khóa Ma trận Đề mẫu (Blueprint-Driven Constraint):**
   - Mọi câu hỏi thi thật bắt buộc phải có khóa ngoại tham chiếu tới `exam_structures(id)` và `course_clos(id)`.
   - Mỗi câu hỏi trong kho thi thật phải khớp chính xác với một vị trí `slot_definition` (Bloom Level, chuẩn đầu ra CLO, độ khó mục tiêu).
   - Tổng điểm các tiêu chí trong Rubric bắt buộc $\sum \equiv 10.0$ điểm (nếu lệch dù 0.1 điểm cũng bị chặn ngay tại tầng FluentValidation với mã lỗi `422 Unprocessable Entity`).
3. **Quy tắc Chống Trùng Khi GV Soạn $N$ Bộ Đề & Lọc Kho Kỳ Sau (`[Target Spec — Đã chốt, chờ thi công BE/DB/FE]`):**
   - **Ẩn câu Đề mẫu (`is_sample_set = true`):** Câu trong bộ Đề mẫu do Trưởng BM ban hành không xuất hiện trong danh sách chọn tạo bộ đề thi thật.
   - **Loại trừ nội bộ 1 GV:** Khi GV soạn bộ đề thứ $k$ ($1 \dots N$), các câu kho đã nằm trong bộ đề $1 \dots k-1$ của chính GV đó tự động bị loại khỏi danh sách chọn.
   - **Tranh chấp giữa nhiều GV (Nhãn vàng & Trần 70%):** Câu kho nằm trong bộ đề `SUBMITTED_FOR_REVIEW` của GV khác trong cùng đợt/cấu trúc đề được đánh dấu vàng (ẩn danh); GV khác chỉ được phép nộp nếu `số câu vàng / tổng số câu cả bộ đề <= 0.70` (vượt `> 70%` trả `HTTP 422`).
   - **Ẩn theo đợt sau khi duyệt & Cảnh báo đỏ cho TBM:** Khi TBM duyệt Đề 1 (`OFFICIAL` / `HANDED_OVER`), các câu kho trong Đề 1 ẩn hoàn toàn khỏi màn hình chọn của GV khác **trong cùng đợt thi / cấu trúc đề hiện tại** (mở lại bình thường ở kỳ sau). Nếu Đề 2 đang chờ duyệt có chung câu với Đề 1 vừa duyệt, TBM thấy **cảnh báo đỏ kèm `SetCode` trùng** để tự quyết định trả về thay câu hay vẫn duyệt.
   - **Vòng đời câu tạo tay nạp kho kỳ sau (70–80%):** Câu GV tự tạo tay cho bộ đề thi thật là riêng tư trong bộ đề, được phép duyệt đi thi bình thường kể cả lỡ trùng ý nhau để không tắc kỳ thi, nhưng gắn cờ `bank_curation_status = 'PENDING_CURATION'` (chưa nạp tự động vào pool chọn chung). TBM mở màn **Tổng hợp câu tạo tay nạp kho kỳ sau** bất kỳ lúc nào (trong hoặc cuối kỳ): hệ thống so độ giống văn bản, đánh dấu ngưỡng **`70%–79%` (vàng)** và **`>= 80%` (đỏ)** kèm đối chiếu 2 cột để TBM duyệt **Nạp kho (`CURATED_INTO_BANK`)** hoặc **Loại khỏi kho (`EXCLUDED_FROM_BANK`)** *(soft-exclude giữ nguyên lịch sử thi và phúc khảo)*.

---

## 8. KẾ HOẠCH TRIỂN KHAI & CỔNG KIỂM CHỨNG TOÀN DIỆN (IMPLEMENTATION & VERIFICATION PLAN)

### 8.1. Chiến lược Di chuyển Dữ liệu Không Gián đoạn (Zero Data Loss Migration)
1. **Thứ tự thực thi Migration & Đối soát `PostgresSchemaReconciler`:**
   - Bước 1: Tạo các cột mới (`auth_version`, `paused_at`, `max_seats`, `department_head_user_id`, `join_code`, `join_password_hash`, `selected_clo_ids`, `selected_difficulties`).
   - Bước 2: Chạy script dữ liệu nền (Data Seeding) gán mã `join_code` duy nhất và đồng bộ dữ liệu hiện hữu.
   - Bước 3: Áp dụng các ràng buộc `NOT NULL`, Unique Indexes không phân biệt hoa thường trên `users`, Partial Unique Indexes trên `practice_answers` và Foreign Key Constraints.
   - Bước 4: Khởi tạo và đối soát đủ **38 bảng nghiệp vụ 3NF + 3 bảng vật lý bổ trợ = 41 `DbSet`** qua `PostgresSchemaReconciler` fail-closed.
   - Bước 5: Cập nhật Check Constraints trên `in_class_exam_shifts`, `in_class_shift_participants`, `dead_letter_queues` và `appeal_requests` tương thích ngược dữ liệu lịch sử.

### 8.2. Kế hoạch Kiến trúc Backend (.NET 8) & 2 Client Tier
Triển khai phân tầng chuẩn mực theo cấu trúc Clean Architecture:
- **Tầng Domain & Infrastructure (`41 DbSet`):**
  * Thực thể cốt lõi: `User` (`AuthVersion`), `PracticeAnswer` (partial unique indexes), `MockExamSession` (`PausedAt`), `RealExamSessionShift` (`MaxSeats`), `InClassExamShift` (`SelectedCloIds`, `SelectedDifficulties`), `InClassShiftPassword`, `InClassShiftParticipant` (6 trạng thái), `InClassExamSubmission`, cùng 3 thực thể bổ trợ `AcademicProgram`, `CourseOffering`, `GradingJob`.
  * Chốt chặn toàn vẹn: `OneWayLockInterceptor`, `ShiftMutationGuard`, PostgreSQL advisory locks (`class_enrollments` sĩ số & `refresh_tokens` rotation) và `PostgresSchemaReconciler`.
- **Tầng API & 3 SignalR Hubs:**
  * 27 Controllers chuẩn RFC 7807 ProblemDetails; HttpOnly cookie `oes_refresh_session`.
  * **3 SignalR Hubs:** `/hubs/practice` (`PracticeHub`), `/hubs/in-class-shift` (`InClassShiftHub`), `/hubs/anti-cheat` (`AntiCheatHub`).
- **Tầng Client (2 Phân hệ):**
  * **Web SPA (`React 19 Vite`, Port `3000` — Đã hiện thực):** Giao diện *Calm Academic Depth* phục vụ 6 roles.
  * **Desktop Kiosk (`OralExamination.DesktopKiosk` — `[Target Design / Proposed — Chưa code, nghiệm thu riêng trước WAVE-02]`):** Ứng dụng chuyên biệt khóa mức OS cho máy phòng Lab thi thật `MF-04` (trang Web `OfficialExamPage.tsx` đóng vai trò giao diện giả lập/dự phòng kiểm thử).

### 8.3. Chiến lược Kiểm thử & Cổng Kiểm chứng Độc lập (Hard Verification Gates)
Mọi thay đổi mã nguồn phải vượt qua 4 Cổng Kiểm chứng Cứng:
1. **Cổng 1: Kiến trúc Phân tầng (NetArchTest):**
   - Đảm bảo tầng Domain không phụ thuộc vào Infrastructure, và các Controller không truy cập trực tiếp DbContext.
2. **Cổng 2: Kiểm thử Đơn vị & Biên (Unit & Boundary Tests):**
   - Test TOTP 5 phút + 60s grace period; test `Class.LecturerId` ownership, `SELECTED_CLOS` (`HTTP 422` khi thiếu câu) và ẩn điểm SV trước `FINALIZED`; test advisory lock sĩ số lớp & Enrollment Gate (`HTTP 403`).
3. **Cổng 3: Kiểm thử Tích hợp (Integration Tests with WebApplicationFactory / PostgreSQL):**
   - Mô phỏng trọn vẹn Phúc khảo 5 bước chuẩn Khảo thí (`SUBMITTED_TO_EXAM_OFFICE` $\to$ `ASSIGNED_TO_LECTURER` $\le 24$ bài/GV $\to$ `REGRADED_BY_LECTURER` $\to$ `APPROVED`/`REJECTED` mở ngoại lệ `OneWayLockInterceptor`).
4. **Cổng 4: Lệnh Kiểm chứng Thực tế (Exit Code = 0):**
```powershell
dotnet build "D:\Đồ Án\05_Source_Code\backend"
dotnet test "D:\Đồ Án\05_Source_Code\backend" --verbosity normal
cd "D:\Đồ Án\05_Source_Code\frontend"; npm run build; cd ..
python -X utf8 "D:\Đồ Án\04_Scripts_Generators\test_anti_split_brain_integrity.py"
```

---

## 9. KẾT LUẬN & ĐỀ NGHỊ PHÊ DUYỆT

Bản đề xuất thiết kế kiến trúc kỹ thuật này giải quyết triệt để 100% các yêu cầu từ R1 đến R8:
- Thiết lập chuỗi phân cấp học thuật 4 tầng minh bạch và thực tế (R5).
- Cung cấp giải pháp ca thi trong lớp với cơ chế mật khẩu xoay vòng 5 phút chuẩn 3NF, loại bỏ hoàn toàn rủi ro rò rỉ RAM (R6).
- Phân định rõ ràng trách nhiệm quản lý Dead-Letter Queue giữa Quản trị viên và Cán bộ Khảo thí (R2).
- Khóa thẩm quyền cấu hình câu hỏi tiếp nối thi thật cho Trưởng bộ môn (R3).
- Chuẩn hóa và giới hạn ranh giới an toàn cho Giám thị phòng thi (R4).
- Tái cấu trúc quy trình phúc khảo 5 bước bảo đảm tính pháp lý khảo thí FPTU (R7).
- Phân tách độc lập 2 băng tải câu hỏi ôn tập và thi thật (R8).

**Tổ Kỹ sư FA26SE166 trân trọng kính trình Người dùng / Master Orchestrator xem xét, phản biện và phê duyệt bản thiết kế để tiến hành giai đoạn lập trình mã nguồn.**
