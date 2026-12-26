# Backend — Oral Examination API

Backend API cho hệ thống luyện tập và đánh giá vấn đáp (FA26SE166), xây dựng bằng `.NET 8` theo Clean Architecture 4 tầng, sử dụng PostgreSQL 16 qua EF Core 8 (`57` bảng 3NF — `56` file entity / `56 DbSet<>` + `RecordingTake`, `30` migrations), phân quyền 6 vai trò (`admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student`), `37` REST controllers dưới `/api/v1` (chuẩn lỗi RFC 7807 `ProblemDetails`), `3` SignalR hubs và `8` background workers.

## Các nhóm API chính

| Nhóm chức năng | Mô tả chính |
| --- | --- |
| Xác thực & Phân quyền | Đăng nhập Google OAuth (ID-Token kèm nonce qua `/auth/google-challenge`) hoặc tài khoản trường cấp (`PBKDF2-SHA256`, bắt buộc đổi mật khẩu lần đầu). Refresh token lưu trong HttpOnly cookie `oes_refresh_session`, hỗ trợ thu hồi phiên tức thì qua `auth_version` và rate limiting theo nhóm. Có luồng riêng `/auth/kiosk/*` kiểm tra `X-Device-Id` và `X-Kiosk-Version`. |
| Học vụ & Lớp học | Quản lý học kỳ, chương trình đào tạo, môn học, CLO theo môn (chặn xóa khi đã được tham chiếu), phân công giảng viên và lớp học có mật khẩu cùng khóa tương tranh sĩ số. |
| Luyện tập & Phỏng vấn trực tiếp | Yêu cầu đã ghi danh lớp đang hoạt động. Hỗ trợ chế độ hỏi đáp từng câu (chống lặp 3 câu liên tiếp, câu hỏi phụ khi điểm trong khoảng 4.0–8.0), bộ câu hỏi tăng dần (3–10 câu), timeout 5 phút và chế độ phỏng vấn trực tiếp Gemini Live (`/api/v1/practice/live-sessions/*` cấp ephemeral token, hoàn lượt nếu hủy sớm <= 15 giây chưa có lượt trả lời). |
| Thi thử | Bốc đề từ kho câu hỏi luyện tập theo cấu trúc đề của môn, kiểm soát hạn mức ngày theo múi giờ GMT+7, đồng hồ phía server hỗ trợ tạm dừng và tiếp tục. |
| Ngân hàng câu hỏi & Bộ đề | Tách riêng kho `practice_questions` và `exam_questions` + `exam_question_items`. Mỗi câu hỏi gắn rubric có tổng trọng số bằng 10.0, câu trả lời mẫu >= 50 ký tự, hỗ trợ ảnh <= 5 MB và audio ngữ liệu private <= 25 MB trên R2 (lưu object key, nghe trước qua presigned URL 5 phút). Trưởng bộ môn quản lý loại câu hỏi, khung đề 2 tầng (Phần → Slot), duyệt câu hỏi và ngân hàng bộ đề đa học kỳ. |
| Kỳ thi chính thức, Hậu kiểm & Phúc khảo | Nhập danh sách thí sinh (`FE`/`RE`), tạo ca thi và chia phòng ngẫu nhiên cân bằng theo `ExamDistributionModes` (`SHARED_PER_SHIFT` cho `ENT*/PEN*`, `UNIQUE_PER_STUDENT` cho `SE`), runtime Kiosk hỗ trợ đồng hồ 2 tầng (Phần cứng không cộng dồn, Slot linh hoạt trong Phần, ân hạn 5 giây), chọn/chốt lượt ghi âm (`recording_takes`), tự động lưu bài viết có kiểm soát phiên bản, phục hồi phiên V2 (`exam_recovery_incidents`), chấm phát âm Azure Speech PA1 (`pronunciation_assessments`), khóa điểm một chiều khi công bố, xác thực chứng thư QR (`/verification/grades/{certificateHash}`), xuất Excel và PDF ký số. Phúc khảo 3 bước do phòng khảo thí điều phối, giảng viên độc lập chấm lại và chốt điểm trực tiếp (`<= 12` SV/môn/kỳ & `<= 24` đơn toàn hệ thống, khác giám khảo ban đầu). |
| Giám thị | Điểm danh thí sinh theo số ghế (`1..max_seats`), ghi nhận vi phạm phòng thi vào `exam_anti_cheat_logs` kèm đồng bộ `/hubs/anti-cheat`, báo cáo sự cố gián đoạn phòng thi (cá nhân hoặc nhóm `>= 2` sinh viên) và chuyển tiếp (`FORWARD`) lên Khảo thí. |
| Kiểm tra trong lớp | Chỉ giảng viên phụ trách lớp được tạo và điều khiển ca. Mã OTP 6 ký tự xoay vòng mỗi 5 phút kèm thời gian ân hạn, tự bốc câu chống trùng, chấm nền song song qua `/hubs/in-class-shift`, sinh viên chỉ xem điểm sau khi giảng viên chốt sổ. |
| Hàng đợi chấm lỗi, Thông báo & Hiệu chuẩn AI | Worker tự quét hàng đợi lỗi mỗi 5 phút (`admin` xử lý luồng luyện tập/thi thử/kiểm tra lớp, `examination_officer` xử lý luồng thi chính thức); cung cấp thông báo trong ứng dụng, nhật ký kiểm toán và thống kê hiệu chuẩn điểm AI. |

- REST prefix: `/api/v1` (mọi lỗi trả về theo định dạng RFC 7807 `ProblemDetails`).
- SignalR hubs (`3`): `/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`.
- Background workers (`8`): `GradingQueueWorker`, `InClassShiftAutoCloseWorker`, `OfficialExamDlqReplayWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker`, `OfficialExamShiftAutoCloseWorker`, `OfficialExamShiftAutoStartWorker`, `RecordingCleanupWorker`.

## Cấu trúc thư mục

```text
backend/
├── OralExamination.sln
├── Dockerfile
├── scripts/               # Script chạy integration test với PostgreSQL 16
├── src/
│   ├── Domain/            # 56 file entity (57 bảng 3NF), enums và interfaces
│   ├── Application/       # CQRS (MediatR), DTOs, FluentValidation và options
│   ├── Infrastructure/    # OralExamDbContext (56 DbSet<> + RecordingTake), 30 EF migrations, interceptor, Gemini, Whisper, Azure PA1, R2, ký số PDF
│   └── API/               # 37 v1 Controllers, 3 SignalR Hubs, 8 Workers, middleware, Program.cs
└── tests/
    ├── OralExamination.UnitTests/         # Unit tests và Architecture tests
    └── OralExamination.IntegrationTests/  # Integration tests với PostgreSQL 16 (Testcontainers)
```

## Chạy server local

API và PostgreSQL được cấu hình sẵn trong `docker-compose.yml` ở thư mục gốc của repo.

1. Tạo file `.env` từ `.env.example` và điền các biến tối thiểu:

```env
POSTGRES_USER=oralexam
POSTGRES_PASSWORD=<mat-khau>
POSTGRES_DB=oralexam_db
POSTGRES_PORT=5432
JWT_SIGNING_KEY=<chuoi-toi-thieu-32-ky-tu>
GOOGLE_OAUTH_CLIENT_ID=
```

`JWT_SIGNING_KEY` là bắt buộc; API sẽ dừng khởi động nếu thiếu hoặc ngắn hơn 32 ký tự. Các khóa Gemini, Cloudflare STT và R2 có thể để trống khi chỉ kiểm tra các API cơ bản không gọi AI/media.

2. Khởi chạy từ thư mục gốc của repo:

```powershell
docker compose up --build -d postgres web-api
docker compose ps
docker compose logs -f web-api
```

Khi khởi động, API tự áp EF Core migrations và kiểm tra tính nhất quán schema trước khi nhận request. Nếu volume PostgreSQL cũ trên máy bị lệch schema, có thể reset sạch dữ liệu local bằng `docker compose down -v` rồi chạy lại `docker compose up --build -d postgres web-api`.

| Dịch vụ / Endpoint | Địa chỉ local |
| --- | --- |
| Swagger UI | `http://localhost:5000/swagger` |
| Health check | `http://localhost:5000/health` |
| SignalR Practice | `http://localhost:5000/hubs/practice` |
| SignalR In-Class Shift | `http://localhost:5000/hubs/in-class-shift` |
| SignalR Anti-Cheat | `http://localhost:5000/hubs/anti-cheat` |
| PostgreSQL (loopback) | `127.0.0.1:5432` |

## Kiểm thử và quản lý Migration

Chạy từ thư mục `backend/`:

```powershell
dotnet build OralExamination.sln --configuration Release -warnaserror -nowarn:NU1900
dotnet test OralExamination.sln --filter "Category!=Integration"
./scripts/Test-PostgresIntegration.ps1 -Iterations 1 -Configuration Release
```

Khi thay đổi schema cơ sở dữ liệu (đồng bộ Entity, `OralExamDbContext` và Migration):

```powershell
dotnet tool install --global dotnet-ef
dotnet ef migrations add TenMigrationMoi -p src/Infrastructure -s src/API
```

Không chỉnh sửa trực tiếp các migration đã áp dụng trên môi trường khác; tạo migration mới cho mỗi lần thay đổi. Với migration mới tạo chưa áp dụng, có thể gỡ bằng:

```powershell
dotnet ef migrations remove -p src/Infrastructure -s src/API
```

## Xử lý sự cố thường gặp

- Cổng `5000` hoặc `5432` đang được sử dụng: dừng tiến trình đang giữ cổng hoặc đổi `POSTGRES_PORT` trong `.env`.
- Lỗi `relation ... already exists` khi khởi động DB local: volume đang chứa schema cũ, chạy `docker compose down -v` rồi `docker compose up --build -d`.
- Lỗi thiếu `JWT_SIGNING_KEY`: điền chuỗi dài >= 32 ký tự vào `.env` rồi chạy lại `docker compose up -d web-api`.
