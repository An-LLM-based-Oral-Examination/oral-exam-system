# Oral Examination System (`05_Source_Code`)

Hệ thống luyện thi và đánh giá vấn đáp bằng LLM cho ngành Kỹ thuật phần mềm (Đồ án Capstone FA26SE166 — Đại học FPT TP.HCM). Hệ thống vận hành với **6 vai trò RBAC** (`admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student`), **`53` bảng CSDL chuẩn hóa 3NF** (`53 DbSet<>` trong `OralExamDbContext`: nền `38` $\to$ `MF-04 v3` `50` $\to$ `MF-04 v4.1` `52` $\to$ PR #61 `53` bảng trên PostgreSQL 16), bao phủ trọn bộ 5 luồng nghiệp vụ (`MF-01..MF-05`).

## Thành phần

| Phần | Công nghệ & Quy mô hiện hành | Hướng dẫn |
| --- | --- | --- |
| **API Backend** | .NET 8, Clean Architecture 4 tầng, EF Core 8 (`53 DbSet<>`, `3` active migrations), **`33` v1 Controllers** RFC 7807, **`3` SignalR Hubs**, **`5` Background Workers** | [backend/README.md](backend/README.md) |
| **Giao diện Web SPA** | React 19, TypeScript, Vite, Router DOM v7, Tailwind CSS v4 (*Calm Academic Depth*, 6 Roles RBAC + Web Kiosk Fallback `OfficialExamPage.tsx`) | [frontend/README.md](frontend/README.md) |
| **Desktop Kiosk (MF-04)** | Windows 10/11 x64 BYOD: Electron 45 + React 19 + `.NET 8` Native Sidecar (`Oes.WindowsAgent`), đăng nhập 2 trường, đồng bộ Contract `v2.0` (`v4.1` PR #3), cổng `X-Kiosk-Version` (`426`) & thoát khẩn cấp 1 lần | [oral-exam-desktop-kiosk](https://github.com/An-LLM-based-Oral-Examination/oral-exam-desktop-kiosk) |
| **Cơ sở dữ liệu** | PostgreSQL 16 trong Docker, **`53` bảng 3NF** (`12` Composite FKs, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`, `#53 kiosk_emergency_exit_challenges`, private R2 `audio_object_key` — không lưu public `audio_url`) | [backend/README.md](backend/README.md) |

Biến môi trường nằm ở một file `.env` trong thư mục này. Copy từ `.env.example` nếu chưa có. Không commit `.env`.

## Cấu trúc

```text
05_Source_Code/
├── .env                    # Postgres, JWT, Google, Gemini, R2 và biến VITE_ của frontend
├── docker-compose.yml      # Postgres 16 + API
├── backend/
│   ├── src/                # Domain (52 tệp Entity / 53 DbSet), Application, Infrastructure, API
│   └── tests/              # UnitTests, PostgreSQL Integration & Architecture Tests
├── frontend/
│   └── src/                # React 19 Vite SPA (6 roles RBAC, SignalR, Calm Academic Depth)
└── docs/                   # Tài liệu SSOT kiến trúc, ERD 53 bảng, Hợp đồng API v3/v4.1 + Kiosk Security
```

## Khởi chạy nhanh (Local)

Cần Docker Desktop. `.NET 8 SDK` chỉ cần khi build/test/tạo migration trực tiếp trên máy. Node.js cần khi chạy giao diện trên máy.

Từ thư mục `05_Source_Code/`:

```powershell
docker compose up --build -d
```

- API Swagger: `http://localhost:5000/swagger` · Health: `http://localhost:5000/health`
- Postgres trong container tự áp EF Core migrations lúc API khởi động. Nếu volume cũ gặp lỗi schema, xem hướng dẫn reset trong [backend/README.md](backend/README.md).

Khởi chạy Web SPA từ `frontend/`:

```powershell
npm install
npm run dev
```

Mở `http://localhost:5173` (hoặc cổng `3000` trên Docker). Vite đọc các biến `VITE_*` trong `.env` ở thư mục `05_Source_Code/` và proxy `/api`, `/hubs` tới cổng `5000`.

Dừng API và Postgres (giữ dữ liệu):

```powershell
docker compose down
```

## Demo trên VPS 2 CPU / 4 GB RAM

Cấu hình [docker-compose.demo.yml](docker-compose.demo.yml) dành cho 3–5 người thao tác chủ yếu lần lượt. File này phải được áp dụng sau cấu hình gốc và production để kế thừa HTTPS, health checks, volume và các tích hợp hiện có.

| Thành phần | Trần RAM | Điều chỉnh chính |
| --- | --- | --- |
| PostgreSQL | 1.024 MiB | `max_connections=80`, `shared_buffers=256MB`. |
| API | 1.536 MiB | Hai worker chấm cùng giới hạn 2 việc đồng thời; pool DB 10–40 kết nối. |
| Frontend/Nginx | 256 MiB | Giữ HTTPS và cấu hình proxy production. |

Tổng trần RAM container là 2.816 MiB. Đây là ngân sách khởi điểm để diễn tập; chưa phải bằng chứng hiệu năng trên VPS mới. File demo ghi đè mức song song 12 trong `.env` bằng 2 cho cả hai worker. Cấu hình production hai file ban đầu vẫn giữ nguyên.

Trên VPS, chuẩn bị `.env` thật, chứng thư HTTPS, cấu hình ký PDF và dữ liệu đã khôi phục. Chọn image BE/FE cùng phiên bản đã kiểm chứng bằng `BACKEND_IMAGE`/`FRONTEND_IMAGE` trong `.env`. Chạy từ thư mục `05_Source_Code`:

```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.demo.yml config --quiet
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.demo.yml pull web-api frontend
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.demo.yml up -d --no-build
docker compose -f docker-compose.yml -f docker-compose.prod.yml -f docker-compose.demo.yml ps
docker stats --no-stream
```

Lệnh `up` có thể khởi động lại PostgreSQL/API khi đổi giới hạn; sao lưu trước và thực hiện ngoài ca thi. Khi cập nhật hoặc vận hành môi trường demo, luôn dùng đủ ba file theo đúng thứ tự. Kiểm tra các script/CD đang dùng hai file trước khi cho phép chúng triển khai lên máy demo, vì chúng sẽ áp lại ngân sách production 6 GB. Chưa thay đổi đích VPS hoặc pipeline triển khai trong bước cấu hình này.

Ngưỡng giám sát ban đầu cho máy 4 GB có thể truyền vào script hiện có. Cấp `ORALEXAM_ADMIN_TOKEN` hợp lệ hoặc thông tin đăng nhập Admin qua môi trường an toàn theo yêu cầu script:

```bash
CHECK_HOST_RAM=true MAX_HOST_RAM_MB=3200 MAX_WORKING_SET_MB=1200 bash scripts/check_runtime_diagnostics.sh
```

Chạy đủ 5 workflow, lặp ba vòng và thử một đợt 5 tài khoản cùng nộp bài; theo dõi 60–90 phút để kiểm tra restart/OOM, RAM tăng liên tục, swap, độ trễ STT/AI và hàng đợi. Dữ liệu R2, PDF ký số, Google Login và bản Kiosk phải được kiểm tra trên môi trường thật trước buổi bảo vệ. Không build image trong buổi demo.

Kiểm tra hồi quy cấu hình trên máy phát triển/CI (chỉ dùng `.env.example` và dữ liệu kiểm tra, không đọc `.env` thật hoặc khởi động container):

```bash
python -X utf8 scripts/test_demo_compose.py
```

## Tài liệu cốt lõi (SSOT)

- [Kiến trúc tổng thể & Đặc tả 5 luồng nghiệp vụ (`Master Architecture`)](docs/01_architecture/MASTER_ARCHITECTURE.md)
- [Đề xuất thiết kế kỹ thuật R1–R8](docs/01_architecture/TECHNICAL_DESIGN_PROPOSAL_R1_R8.md)
- [Thiết kế cơ sở dữ liệu (`53` bảng 3NF — `v3 + v4.1` + `#53 Kiosk Exit`)](docs/02_database/ERD_DATABASE_DESIGN.md)
- [Hợp đồng API & Tích hợp (`Core`)](docs/03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md)
- [Hợp đồng API `MF-04 v4.1` hợp nhất (`Contract v2.0`, bao trùm `v3 / v1.1` — `52` bảng 3NF)](docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md)
- [Cẩm nang CI/CD, DevOps, Google Sign-In & VPS 120 SV](docs/04_devops_and_workflow/CICD_AND_DEVOPS_GUIDE.md)
- [Quy trình Git & Nhóm](docs/04_devops_and_workflow/GIT_AND_TEAM_WORKFLOW.md)
- [Mục lục toàn bộ tài liệu](docs/README.md)
