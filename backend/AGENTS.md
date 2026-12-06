# ⚙️ AGENTS.md — Ranh Giới Sở Hữu & Chuẩn Kỹ Thuật Backend (`05_Source_Code/backend`)

> **Phạm vi nạp tự động:** Chỉ kích hoạt khi mở/sửa tệp trong `05_Source_Code/backend/`. Kế thừa 100% bất biến nghiệp vụ từ [`D:\Đồ Án\AGENTS.md`](../../AGENTS.md) và Hợp đồng API [`MF04_API_CONTRACT_V4_1.md`](../docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v1.1`) + [`MF04_API_CONTRACT_V4_1.md`](../docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v2.0`, 100% additive).

## 1. Bản Đồ Sở Hữu Thư Mục Backend (Đồng Bộ SSOT `D:\Đồ Án\AGENTS.md`)
- **🧑 Nguyễn Quang Thành (Team Leader & Lead BE Architect — Chủ sở hữu trực tiếp):**
  - `src/API/` (**`33` v1 Controllers** RFC 7807, `Program.cs` đặt `UseCors("AllowFrontend")` **trước** `UseHttpsRedirection`/`UseStaticFiles`, **`3` SignalR Hubs**: `/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`, **`5` Background Workers**).
  - `src/Application/Features/{Practice,MockExams,InClassShifts,OfficialExams,Appeals,Admin}/` (MF-01, MF-02, BE MF-05 `InClassShifts`, Gói BE Khảo thí / Blueprint 2 tầng / Ngân hàng Bộ Đề / Kiosk Runtime `v3 + v4.1` & Phúc khảo 5 bước MF-04, Admin BE).
  - Báo cáo Khảo thí (`.xlsx` + PDF ký số PKI), vận hành VPS Production & điều phối kiến trúc tổng thể.
- **🧑 Nguyễn Trọng Tốt (BE Dev, AI Specialist & QA Lead — Chỉ đọc Contract khi chưa điều phối):**
  - `src/Infrastructure/{Services,Authentication}/` & `OneWayLockInterceptor`.
  - `src/Application/Features/{Auth,QuestionBank,AcademicCatalog,AcademicHierarchy,Courses,Semesters,Notifications,DeadLetterQueue,Speech}/` (Dual Auth `auth_version` + HttpOnly refresh session + Rate Limiting, MF-03 hai kho đề R8 + Audio R2 private & Multimodal AI, Polly `2s-4s-8s`/DLQ).
  - `tests/` (xUnit / PostgreSQL 16 Integration / `NetArchTest`).
- **🧑 Phạm Nguyễn Đăng Hải (DB Specialist):** Lược đồ PostgreSQL 16 3NF (`38 → 50 → 52 → 53` bảng: **`53 DbSet<>`**, `3` active EF migrations; **CẤM code logic C# BE ngoài phạm vi Migration/DB khi chưa điều phối**).

## 2. Kỷ Luật Clean Architecture 4 Tầng & Chuẩn `53` Bảng 3NF (`MF-04 v4.1` + Kiosk Security)
- **Chiều phụ thuộc cứng:** `Domain` (`52` tệp Entity / `53` bảng 3NF, 0 tham chiếu EF/ASP.NET) $\leftarrow$ `Application` (CQRS MediatR, FluentValidation, `Result<T>`) $\leftarrow$ `Infrastructure` (`OralExamDbContext` `53 DbSet<>`, `3` migrations `InitialCleanBaseline` + `AddMf04V4MultiArchetypeAndSlotTimers` + `AddKioskEmergencyExitChallenge`, `PostgresSchemaReconciler` fail-closed, `OneWayLockInterceptor`) $\leftarrow$ `API` (Controllers mỏng trả lỗi chuẩn **RFC 7807 `ProblemDetails`**).
- **Bất biến CSDL & Runtime `v4.1`:**
  - `+2` bảng mới thuần 3NF: `exam_question_items` (`8` cột, không `rubric_id`/timer riêng — giữ bất biến `1 ExamQuestion = 1 Rubric gốc ∑ = 10.0`) và `ticket_slot_states` (đồng hồ cứng cấp Slot + `audio_play_count` nguyên tử, CHECK state-machine 2 nhánh Strict Timer vs Untimed Audio-Tracked, khóa bởi `OneWayLockInterceptor`).
  - `12` Composite FKs, PG 16 `NULLS NOT DISTINCT` chống nộp trùng trên `exam_question_submissions`, `WITH (fillfactor = 80)` giảm WAL Writing auto-save, covering index `uq_ticket_slot_states_active_cover`.
  - **Bảo mật Media R2 Private:** Tuyệt đối **KHÔNG** lưu public `audio_url` trên DB/Entity; chỉ lưu `audio_object_key` / `prompt_tts_audio_key` và cấp Presigned GET URL `TTL = 5 phút`.
  - **Đồng hồ 2 tầng:** `Section` là đồng hồ cứng tuyệt đối (`carry-over = 0` giữa các Section); `Slot` tùy chọn strict + `allow_slot_carry_over` nội bộ Section (chặn trần `section.deadline_utc`), ân hạn `5 giây` (`409 SLOT_LOCKED` / `409 SECTION_LOCKED`).
- **Truy vấn & Kiểm chứng bắt buộc:** Luôn dùng `.AsNoTracking()` cho truy vấn đọc (explicit projection tránh kéo TOAST `written_answer_text`/`cot_trace`), truyền `CancellationToken` & `TimeProvider`, đồng bộ `Entity ↔ OralExamDbContext ↔ Migration` (cấm `[NotMapped]` RAM tạm). Trước khi dừng:
  ```powershell
  dotnet build "D:\Đồ Án\05_Source_Code\backend\OralExamination.sln" --configuration Release -warnaserror -nowarn:NU1900
  dotnet test "D:\Đồ Án\05_Source_Code\backend" --filter "Category!=Integration"
  ```
