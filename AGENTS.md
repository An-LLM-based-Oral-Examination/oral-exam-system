# 🤖 AGENTS.md — KIẾN TRÚC KHO MÃ NGUỒN, TRẠNG THÁI `v4.1` & VPS 120 SV (`05_Source_Code`)

> **SSOT & Phân tách Đặc tả / Hiện trạng:** Kế thừa toàn bộ 6 Roles RBAC, 5 Luồng `MF-01..05` (`MF-04 v3 + v4.1`), 12 Invariants từ [`D:\Đồ Án\AGENTS.md`](../AGENTS.md) cùng [`oral-exam-pipeline`](../.agents/skills/oral-exam-pipeline/SKILL.md). Tuyệt đối không ngộ nhận đặc tả đã chốt là đã hoàn tất production; đối chiếu trạng thái vận hành & quyết định kiến trúc tại [`docs/agent-coordination/CURRENT_TASK.md`](./docs/agent-coordination/CURRENT_TASK.md), [`docs/agent-coordination/DECISIONS.md`](./docs/agent-coordination/DECISIONS.md) và [`docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md`](./docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md).

---

## 1. Chuẩn UI FE (*Calm Academic Depth*) & 14 Điều Cấm Kỵ Đặc Thù (14 Taboos)
* **Chuẩn UI FE (*Calm Academic Depth*):** Nội dung chính nổi bật, ít màu, tiết chế hiệu ứng (**cấm 3D/Three.js gây nhiễu** trên màn thi/đồng hồ); responsive, hỗ trợ bàn phím & `prefers-reduced-motion`. Xử lý đủ **7 trạng thái**: *đang tải, chưa có dữ liệu, lỗi RFC 7807 dễ hiểu, đang lưu, lưu thành công, hết quyền/hết hạn (`401/403/409/410/429`), và khôi phục sau refresh*.
* **14 Taboos:** ❌ Cấm bảng/cột `chapter` & `bloom_radar`; ❌ Cấm tên cột `workstation_ip` (dùng **`ip_address`** chỉ để ghi kiểm toán, bỏ ép khớp IP ở BYOD); ❌ Cấm hardcode buffer/follow-up/quota & cấm Khảo thí chỉnh Follow-up/học thuật thi thật; ❌ Cấm bỏ bước Trưởng BM duyệt đề/khung đề; ❌ Cấm vé thi chữ thường (7 trạng thái HOA: `SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, `AI_GRADED`, `AUDITED`, `PUBLISHED`, `LOCKED`); ❌ Cấm phúc khảo/hiện điểm tại Kiosk; ❌ Cấm placeholder; ❌ Cấm mock/dữ liệu giả trong production; ❌ Cấm đặt `UseCors("AllowFrontend")` sau `UseHttpsRedirection`/`UseStaticFiles`; ❌ Cấm tự ý `git commit`/`git push`; ❌ Cấm sửa mù chưa đọc file & AST Graph; ❌ Cấm sai Conventional Commits; ❌ Cấm nhồi cột / `[NotMapped]` RAM tạm & cấm lưu public `audio_url` trên đề thi (bắt buộc private `audio_object_key` + Presigned GET URL 5p); ❌ Cấm `proctor` lạm quyền ngoài điểm danh STT `1..max_seats` & báo cáo vi phạm.

---

## 2. Kiến Trúc 2 Client & Clean Architecture 4 Tầng (`05_Source_Code/`)
* **Client Tier (2 Phân hệ kết nối chung `.NET 8 API` Port `5000`):**
  1. **Web SPA (`frontend/src/*` — `React 19 Vite`, Port `3000`):** Chuẩn *Calm Academic Depth*, đủ 7 trạng thái UI, kết nối 3 Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`) cho 6 roles RBAC; `OfficialExamPage.tsx` là Web Kiosk Fallback cho MF-04 (`v3 + v4.1`). Ranh giới sở hữu xem tại [`frontend/AGENTS.md`](./frontend/AGENTS.md).
  2. **Desktop Kiosk (`D:\Đồ Án\oral-exam-desktop-kiosk` — Windows 10/11 x64 BYOD, Electron 45 + React 19 + `Oes.WindowsAgent`):** Đăng nhập 2 trường (`username`/`password`), khóa vé 1 thiết bị (`X-Device-Id`) + 1 phiên, chống gian lận trong phạm vi app (`blur > 3` $\to$ `LOCKED`), Contract `v2.0` (0% breaking change với `v3`; Pre-Cache Audio R2 Private `AES-256-GCM` tại Lobby, Writing auto-save `3s` local / `45–60s` DB sync, đồng hồ 2 tầng Section cứng `carry-over = 0` + Slot carry-over nội bộ).
* **Backend 4 Tầng (`backend/src/` & `backend/tests/`):** `Domain` (`51` tệp Entity / `52` lớp 3NF) $\leftarrow$ `Application` (CQRS MediatR, FluentValidation) $\leftarrow$ `Infrastructure` (`OralExamDbContext` **`52 DbSet<>`** gồm `38` nền $\to$ `50` v3 $\to$ `52` v4.1 với `+2` bảng `exam_question_items`, `ticket_slot_states`; `2` active EF migrations: `InitialCleanBaseline` + `AddMf04V4MultiArchetypeAndSlotTimers`; `12` Composite FKs, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`, `PostgresSchemaReconciler` fail-closed, `OneWayLockInterceptor`, Gemini/Whisper/R2) $\leftarrow$ `API` (**`33` v1 Controllers** RFC 7807, **`3` Hubs**, **`5` Background Workers**). Xem chi tiết tại [`backend/AGENTS.md`](./backend/AGENTS.md) và [`docs/01_architecture/MASTER_ARCHITECTURE.md`](./docs/01_architecture/MASTER_ARCHITECTURE.md).

---

## 3. Trạng Thái Thực Tế (`2026-12-03` — `MF-04 v4.1` Hoàn Tất Fullstack & E2E Xanh) & Cổng Kiểm Chứng Cứng
* **Tóm tắt 6 Roles RBAC & 5 Luồng (`MF-01..MF-05` — cho đồng đội/Agent chỉ clone `05_Source_Code`):**
  - **6 Roles:** `student` (Enrollment Gate `HTTP 403`, MF-01/02/05, MF-04 Kiosk, xem điểm & nộp phúc khảo hạn 3 ngày) · `lecturer` (gán môn `course_lecturers`, tạo Lớp & ca MF-05, soạn câu hỏi/bộ đề MF-03, làm Giám khảo `examiner_user_id` hậu kiểm & chấm lại phúc khảo $\le 24$ bài/GV) · `department_head` (CRUD CLO 3NF chặn xóa `409`, phân công GV, sở hữu toàn quyền học thuật MF-03/04: 7 `QuestionArchetype`, Khung đề 2 tầng `Section → Slot` `v1 → v2` `∑ max_points = 10.00`, duyệt câu hỏi, Ngân hàng Bộ Đề đa kỳ & bàn giao `HANDED_OVER`) · `examination_officer` (EO 5 bước MF-04: Import DSSV `FE`/`RE` $\to$ Tạo ca 24 SV/phòng $\to$ Yêu cầu/nhận bộ đề `422 SHIFTS_REQUIRED_BEFORE_PREPARATION` [không cấu hình Follow-up/học thuật] $\to$ Phân bổ `CSPRNG` & mở thi $\to$ Công bố điểm One-Way Lock, xuất `.xlsx`/PDF ký số PKI, điều phối Phúc khảo 5 bước & DLQ MF-04) · `proctor` (CHỈ điểm danh STT `1..max_seats` & báo cáo vi phạm vào `exam_anti_cheat_logs`) · `admin` (User/6 roles, Học kỳ/Môn/TBM, `system_configs` MF-01, `max_mock_exams_per_day` MF-02, DLQ MF-01/02, Audit logs).
  - **5 Luồng lõi:** `MF-01` Luyện tập (On-Demand + Progressive 3–10 câu, timeout 5p `410`, Zero-R2, `/hubs/practice`) · `MF-02` Thi thử (Quota GMT+7 `429`, `MOCK` structure `409`, Voice-First Gate, Pause/Resume, Zero-R2) · `MF-03` 2 kho đề R8 (`practice_questions` vs `exam_questions` + `exam_question_items`, Rubric gốc $\sum = 10.0$, Audio R2 private `audio_object_key` + Presigned GET 5p) · `MF-04 v3 + v4.1` Thi thật BYOD Desktop Kiosk (`oral-exam-desktop-kiosk` Contract `v2.0`) & Web Kiosk Fallback (`/exam`), đồng hồ 2 tầng (`Section` cứng `carry-over = 0`, `Slot` carry-over nội bộ, ân hạn `5s`), Pre-Cache Audio `AES-256-GCM`, Writing auto-save `3s`/`45–60s`, Persist-First $< 100$ms, One-Way Lock & Phúc khảo 5 bước · `MF-05` Ca thi trong lớp (`ALL_COURSE_BANK` | `SELECTED_CLOS`, `pool-stats`, TOTP 6 ký tự 5p + grace 30–60s, `/hubs/in-class-shift`, chỉ hiện điểm SV sau `FINALIZED`).
* **Trạng thái nghiệm thu thực tế (`2026-12-03`):**
  - *Đã hoàn tất & kiểm chứng cứng Full-Stack (`MF-01..MF-05` gồm Đợt 1 `MF-04 v4.1` — `52` bảng 3NF, 7 `QuestionArchetype`):*
    - **Backend (`.NET 8`):** Release build `0W/0E`, **3,640/3,640** Unit & NetArchTest PASS, **149/149** PostgreSQL 16 Integration Tests PASS (gồm tải 120 SV), `red-team-auditor: PASS`, `oralexam-api :5000` `healthy`.
    - **Frontend (`React 19 Vite`):** `npm run lint` `0/0`, **1,080/1,080** Vitest PASS, `npm run build` PASS (`0` `.env` leaks), đã hoàn tất **10/10 kịch bản E2E trực tiếp trên trình duyệt** (`E2E-01` → `E2E-10`, đủ 6 vai trò, `1440×900` / `1280×800` / `375×812`) + 3 đợt sửa lỗi UI/UX (`0` lỗi 🔴, `0` lỗi BE API).
    - **Desktop Kiosk (`oral-exam-desktop-kiosk`):** Repo riêng giữ tương thích ngược 100% `v3` và đã bàn giao đặc tả tích hợp Contract `v2.0` (`MF04_API_CONTRACT_V4_1.md`).
  - *Đợt tiếp theo & cổng Go-Live còn lại:* Đợt 2 (`v4.2`: Audio-Native Cloze, Cross-Block 4A→3, Pre-gen TTS 4C), Đợt 3 (`v4.3`: AI Roleplay), đóng gói NSIS & E2E Desktop Kiosk Windows thật, diễn tập backup/rollback & smoke VPS production (`https://oralexam.io.vn`).
* **Cổng Kiểm Chứng Cứng (`Exit Code = 0` — hoặc chạy trọn gói [`verify_ci_mirror.ps1`](../04_Scripts_Generators/verify_ci_mirror.ps1)):**
  ```powershell
  dotnet build "D:\Đồ Án\05_Source_Code\backend\OralExamination.sln" --configuration Release -warnaserror -nowarn:NU1900
  dotnet test "D:\Đồ Án\05_Source_Code\backend" --filter "Category!=Integration" --verbosity normal
  # Integration PG16: ./backend/scripts/Test-PostgresIntegration.ps1 -Iterations 1 -Configuration Release
  cd "D:\Đồ Án\05_Source_Code\frontend"; npm run lint; npx vitest run; npm run build; cd ..
  python -X utf8 "D:\Đồ Án\04_Scripts_Generators\test_anti_split_brain_integrity.py"
  ```

---

## 4. Hạ Tầng VPS Production (`103.90.226.9` $\leftrightarrow$ `https://oralexam.io.vn`)
* **Cấu hình máy chủ:** Vietnix `VPS NVME LINUX 3`, Ubuntu 24.04 LTS, 4 CPU, 6GB RAM + 4GB Swap `/swapfile`, 50GB NVMe, Docker Compose tại `/opt/oralexam`, UFW mở `22/80/443` & khóa `5432` nội bộ, SSL Let's Encrypt.
* **Checklist chịu tải 120+ SV đồng thời:** (1) `ClassesController` (advisory lock sĩ số) & `InClassShiftsController` (`SELECTED_CLOS`); (2) `GradingQueueWorker` `MaxDegreeOfParallelism = 12` & `FOR UPDATE SKIP LOCKED`; (3) PostgreSQL `max_connections=300`, `Maximum Pool Size=200`, `WITH (fillfactor = 80)` giảm WAL Writing auto-save; (4) Gemini Billing **Tier 1 (1.000 RPM)** + Google Cloud OAuth *Authorized JavaScript origins* `https://oralexam.io.vn`.
