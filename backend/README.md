# Backend — Oral Examination API

API của hệ thống luyện thi và đánh giá vấn đáp (FA26SE166). Solution `.NET 8` theo Clean Architecture 4 tầng, PostgreSQL 16 (**`53` bảng 3NF / `53 DbSet<>`**: nền `38` $\to$ `MF-04 v3` `50` $\to$ `MF-04 v4.1` `52` $\to$ `#53 kiosk_emergency_exit_challenges`) qua EF Core 8 Code First, phân quyền **6 vai trò RBAC** (`admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student`), xác thực kép (Google Identity Services ID-Token + Nonce và tài khoản trường cấp `PBKDF2-SHA256`) kèm JWT & HttpOnly Refresh Session.

## Quy mô & Chức năng chính (`33` v1 Controllers · `3` SignalR Hubs · `5` Workers)

| Nhóm | Việc API thực hiện |
| --- | --- |
| **Auth & RBAC** | Đăng nhập Google Identity Services (ID-Token + Nonce qua `/auth/google-challenge`) hoặc tài khoản trường cấp (`username`/`password`, `mustChangePassword`), luồng Desktop Kiosk `/auth/kiosk/{password-login,refresh-token}` (`X-Device-Id` + `X-Kiosk-Version` trả `426 KIOSK_UPGRADE_REQUIRED`), thu hồi phiên tức thì qua `users.auth_version`, xoay vòng HttpOnly cookie `oes_refresh_session`, Rate Limiting phân nhóm |
| **Academic & Classes (R5)** | Chuỗi 4 cấp: Admin tạo Học kỳ & Môn học, gán Trưởng BM (`department_head_user_id`) $\to$ TBM quản lý CLO (`course_clos`, chặn xóa `409`) & phân công GV (`course_lecturers`) $\to$ GV tạo Lớp & mật khẩu (`classes.join_password_hash`) $\to$ SV tự join (`classes/join`, PostgreSQL advisory lock chống vượt sĩ số) |
| **Practice (MF-01)** | Enrollment Gate (`403`), `Per-Question On-Demand` (Anti-3-Consecutive, follow-up 1–5 khi $4.0 \le \text{Score} \le 8.0$) & `Full-Session Progressive` (3–10 câu, không follow-up), timeout 5p (`410 Gone`), Zero-R2, SignalR `/hubs/practice` |
| **Mock Exams (MF-02)** | Enrollment Gate (`403`), bốc từ `practice_questions` theo `ExamStructure` (`structureKind = "MOCK"`, `409`), quota ngày GMT+7 theo môn (`max_mock_exams_per_day` $\to$ `429`), đồng hồ server hỗ trợ `pause`/`resume`, Zero-R2 |
| **Question Bank, Blueprint & Exam Set Bank (MF-03 / `v3 + v4.1`)** | Tách 2 kho đề (R8): `practice_questions` (gắn `cloId`) & `exam_questions` + `exam_question_items` (bắt buộc `questionTypeId`, 1 Rubric gốc $\sum = 10.0$ `422`, Model Answer $\ge 50$ ký tự, ảnh `<= 5MB`, audio ngữ liệu R2 Private `<= 25MB` lưu **`audio_object_key`** + Presigned GET 5p — **không lưu public `audio_url`**). TBM quản lý **7 `QuestionArchetype`** (`CourseQuestionTypesController`), **Khung đề 2 tầng `Section → Slot`** (`OfficialBlueprintsController`, auto-versioning `v1 → v2`, `∑ max_points = 10.00`, `min..max` câu con, `context_source_slot_id` DAG), **Ngân hàng Bộ Đề** (`ExamSetBankController`: chống trùng cùng kỳ, tái sử dụng đa kỳ, bàn giao/thu hồi) & lọc trùng câu tạo tay 70–80% (`OfficialExamCurationController`) |
| **Official Exams & Kiosk Runtime (MF-04 / `v3 + v4.1`)** | **EO 5 bước:** DSSV (`FE`/`RE`, `official_exam_candidates`) $\to$ Tạo ca (`RealExamSessionShift`, chuẩn 24 SV/phòng, trần 1–40, `ShiftMutationGuard`) $\to$ Yêu cầu & nhận bàn giao bộ đề (`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`, đã gỡ cấu hình Follow-up/VoiceOnly khỏi EO) $\to$ Chia phòng `CSPRNG` cân bằng ca cuối & phát đề không trùng (`uq_tickets_shift_session_set`) $\to$ Công bố điểm (`OneWayLockInterceptor`) & xuất `.xlsx`/PDF ký số PAdES. **Kiosk Runtime `v4.1`:** đồng hồ 2 tầng (`Section` cứng `carry-over = 0`; `Slot` tùy chọn strict + carry-over nội bộ Section, ân hạn `5s`), `POST .../slots/{slotId}/complete`, `POST .../consume-audio-play` nguyên tử, `PUT .../writing-draft` (Optimistic Concurrency), `POST .../media-urls` (Presigned GET 5p), tổng hợp điểm `decimal` chính xác cao (`OfficialExamScoreAggregator`) |
| **Proctor** | CHỈ điểm danh ghế (`SeatNumber` `1..max_seats`) và báo cáo vi phạm (`exam_anti_cheat_logs` + `/hubs/anti-cheat`); không có quyền thao tác ca/vé/điểm |
| **In-Class Shifts (MF-05 / R6)** | Chỉ `Class.LecturerId` tạo/điều khiển ca (`ALL_COURSE_BANK` \| `SELECTED_CLOS`, TOTP 6 ký tự xoay vòng 5p + grace 30–60s), chống trùng câu, chấm song song `x12` qua `/hubs/in-class-shift`, GV hậu kiểm & chốt sổ `FINALIZED` (`One-Way Lock`), Zero-R2 |
| **Appeals (R7 — 5 Bước)** | **100% Cán bộ Khảo thí điều phối:** SV nộp đơn (hạn 3 ngày) $\to$ thông báo Khảo thí & TBM $\to$ Khảo thí phân công GV độc lập ($\le 24$ bài/GV, loại trừ Giám khảo đầu) $\to$ GV chấm lại trên Evidence Panel $\to$ Khảo thí phê duyệt quyết định cuối (`APPROVED`/`REJECTED`) mở ngoại lệ `OneWayLockInterceptor` |
| **DeadLetterQueue (R2)** | Quét tự động 5p/lần (`OfficialExamDlqReplayWorker`): `admin` replay DLQ MF-01/02; `examination_officer` replay DLQ MF-04; cắt bỏ `department_head` khỏi DLQ |
| **Storage & Media R2** | Whisper STT stream tạm (Zero-R2 cho MF-01/02/05), upload ảnh câu hỏi (`<= 5MB`), upload audio ngữ liệu R2 Private (`<= 25MB`, `audio_object_key` + Presigned GET 5p), và audio phòng thi MF-04 (`STT_MSSV.webm` + SHA-256) |

- Prefix REST: `/api/v1` (chuẩn lỗi **RFC 7807 `ProblemDetails`**).
- SignalR Hubs (`3`): `/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`.
- Background Workers (`5`): `GradingQueueWorker` (`x12`), `InClassShiftAutoCloseWorker`, `OfficialExamDlqReplayWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker`.

## Cấu trúc

```text
backend/
├── OralExamination.sln
├── Dockerfile
├── src/
│   ├── Domain/            # 52 tệp Entity (53 DbSet 3NF), enums, interfaces
│   ├── Application/       # Use cases (CQRS MediatR), DTOs, FluentValidation, KioskSecurityOptions
│   ├── Infrastructure/    # OralExamDbContext (53 DbSet<>), 3 Migrations, PostgresSchemaReconciler, OneWayLockInterceptor, Gemini, Whisper, R2, PKI
│   └── API/               # 33 v1 Controllers, 3 SignalR Hubs, 5 Workers, Middleware, Program.cs
└── tests/                 # UnitTests, PostgreSQL 16 IntegrationTests, NetArchTest
```

Schema nằm ở `Domain/Entities/` và Fluent API trong `Infrastructure/Persistence/OralExamDbContext.cs` (`12` Composite FKs, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`). Ba active migrations hiện hành tại `Infrastructure/Migrations/`: `20261201144056_InitialCleanBaseline.cs`, `20261202060757_AddMf04V4MultiArchetypeAndSlotTimers.cs` và `20261204173942_AddKioskEmergencyExitChallenge.cs`.

## Chạy server

API và Postgres chạy bằng Docker Compose ở thư mục `05_Source_Code/` (nơi có `docker-compose.yml` và `.env`).

Cần Docker Desktop đang chạy và file `.env` (copy từ `.env.example` nếu chưa có). `.NET 8 SDK` chỉ cần khi build/test hoặc tạo migration trên máy.

Trong `.env` cần có ít nhất:

```env
POSTGRES_USER=oralexam
POSTGRES_PASSWORD=<mật-khẩu>
POSTGRES_DB=oralexam_db
POSTGRES_PORT=5432
JWT_SIGNING_KEY=<chuỗi tối thiểu 32 ký tự>
GOOGLE_OAUTH_CLIENT_ID=
```

`JWT_SIGNING_KEY` bắt buộc. API từ chối khởi động nếu thiếu hoặc ngắn hơn 32 ký tự. Khóa Gemini, Cloudflare và R2 là tùy chọn khi chỉ chạy local cơ bản; thiếu thì tính năng AI/STT/R2 chưa gọi được. Không commit `.env`.

Khởi chạy container (lần đầu hoặc sau khi thêm migration):

```powershell
docker compose up --build -d
```

Nếu volume Postgres local còn schema cũ xung đột, reset sạch volume (xóa dữ liệu local):

```powershell
docker compose down -v
docker compose up --build -d
```

Postgres khởi chạy qua healthcheck; API áp migration tự động và chạy `PostgresSchemaReconciler` (fail-closed) trước khi nhận request:

```powershell
docker compose ps
docker compose logs -f web-api
```

| Dịch vụ / Endpoint | Địa chỉ |
| --- | --- |
| Swagger | `http://localhost:5000/swagger` |
| Health | `http://localhost:5000/health` |
| SignalR Practice | `http://localhost:5000/hubs/practice` |
| SignalR In-Class Shift | `http://localhost:5000/hubs/in-class-shift` |
| SignalR Anti-Cheat | `http://localhost:5000/hubs/anti-cheat` |
| Postgres từ máy host | `localhost:5432` |

## Kiểm thử & Đổi schema

Chạy build và test từ thư mục `05_Source_Code/backend/`:

```powershell
dotnet build OralExamination.sln --configuration Release -warnaserror -nowarn:NU1900
dotnet test OralExamination.sln --filter "Category!=Integration"
# Integration PostgreSQL 16:
./scripts/Test-PostgresIntegration.ps1 -Iterations 1 -Configuration Release
```

Khi cần thêm thay đổi schema 3NF, đồng bộ `Entity ↔ OralExamDbContext ↔ Migration`:

```powershell
dotnet tool install --global dotnet-ef
dotnet ef migrations add TenThayDoi -p src/Infrastructure -s src/API
cd ..
docker compose up --build -d
```

Migration đã apply thì không sửa trực tiếp; tạo migration kế tiếp cho lần đổi mới. Xóa migration mới tạo chưa apply bằng:

```powershell
dotnet ef migrations remove -p src/Infrastructure -s src/API
```

## Khắc phục sự cố nhanh

- Cổng `5000` hoặc `5432` đang bị chiếm: dừng process giữ cổng hoặc đổi `POSTGRES_PORT` trong `.env`.
- Log `relation ... already exists`: volume chứa schema cũ $\to$ `docker compose down -v && docker compose up --build -d`.
- Log thiếu `JWT_SIGNING_KEY`: điền chuỗi $\ge 32$ ký tự vào `.env` rồi `docker compose up -d`.
