# Oral Examination System (`05_Source_Code`)

Hệ thống luyện thi và đánh giá vấn đáp bằng LLM cho ngành Kỹ thuật phần mềm (Đồ án Capstone FA26SE166 — Đại học FPT TP.HCM). Hệ thống vận hành với **6 vai trò RBAC** (`admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student`), **`52` bảng CSDL chuẩn hóa 3NF** (`52 DbSet<>` trong `OralExamDbContext`: nền `38` $\to$ `MF-04 v3` `50` $\to$ `MF-04 v4.1` `52` bảng trên PostgreSQL 16), bao phủ trọn bộ 5 luồng nghiệp vụ (`MF-01..MF-05`).

## Thành phần

| Phần | Công nghệ & Quy mô hiện hành | Hướng dẫn |
| --- | --- | --- |
| **API Backend** | .NET 8, Clean Architecture 4 tầng, EF Core 8 (`52 DbSet<>`, `2` active migrations), **`33` v1 Controllers** RFC 7807, **`3` SignalR Hubs**, **`5` Background Workers** | [backend/README.md](backend/README.md) |
| **Giao diện Web SPA** | React 19, TypeScript, Vite, Router DOM v7, Tailwind CSS v4 (*Calm Academic Depth*, 6 Roles RBAC + Web Kiosk Fallback `OfficialExamPage.tsx`) | [frontend/README.md](frontend/README.md) |
| **Desktop Kiosk (MF-04)** | Windows 10/11 x64 BYOD: Electron 45 + React 19 + `.NET 8` Native Sidecar (`Oes.WindowsAgent`), đăng nhập 2 trường, đồng bộ Contract `v2.0` (0% breaking change với `v3`), phát hành NSIS `.exe` tại repo riêng | [oral-exam-desktop-kiosk](https://github.com/An-LLM-based-Oral-Examination/oral-exam-desktop-kiosk) |
| **Cơ sở dữ liệu** | PostgreSQL 16 trong Docker, **`52` bảng 3NF** (`12` Composite FKs, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`, private R2 `audio_object_key` — không lưu public `audio_url`) | [backend/README.md](backend/README.md) |

Biến môi trường nằm ở một file `.env` trong thư mục này. Copy từ `.env.example` nếu chưa có. Không commit `.env`.

## Cấu trúc

```text
05_Source_Code/
├── .env                    # Postgres, JWT, Google, Gemini, R2 và biến VITE_ của frontend
├── docker-compose.yml      # Postgres 16 + API
├── backend/
│   ├── src/                # Domain (51 tệp Entity / 52 DbSet), Application, Infrastructure, API
│   └── tests/              # UnitTests, PostgreSQL Integration & Architecture Tests
├── frontend/
│   └── src/                # React 19 Vite SPA (6 roles RBAC, SignalR, Calm Academic Depth)
└── docs/                   # Tài liệu SSOT kiến trúc, ERD 52 bảng, Hợp đồng API v3/v4.1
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

## Tài liệu cốt lõi (SSOT)

- [Kiến trúc tổng thể & Đặc tả 5 luồng nghiệp vụ (`Master Architecture`)](docs/01_architecture/MASTER_ARCHITECTURE.md)
- [Đề xuất thiết kế kỹ thuật R1–R8](docs/01_architecture/TECHNICAL_DESIGN_PROPOSAL_R1_R8.md)
- [Thiết kế cơ sở dữ liệu (`52` bảng 3NF — `v3 + v4.1`)](docs/02_database/ERD_DATABASE_DESIGN.md)
- [Hợp đồng API & Tích hợp (`Core`)](docs/03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md)
- [Hợp đồng API `MF-04 v4.1` hợp nhất (`Contract v2.0`, bao trùm `v3 / v1.1` — `52` bảng 3NF)](docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md)
- [Cẩm nang CI/CD, DevOps, Google Sign-In & VPS 120 SV](docs/04_devops_and_workflow/CICD_AND_DEVOPS_GUIDE.md)
- [Quy trình Git & Nhóm](docs/04_devops_and_workflow/GIT_AND_TEAM_WORKFLOW.md)
- [Mục lục toàn bộ tài liệu](docs/README.md)
