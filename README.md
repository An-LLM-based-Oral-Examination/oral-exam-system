# Oral Examination System

Hệ thống luyện tập và tổ chức thi vấn đáp ứng dụng LLM cho sinh viên ngành Kỹ thuật Phần mềm (Đồ án tốt nghiệp SEP490 — FA26SE166, Đại học FPT TP.HCM). Hệ thống hỗ trợ sinh viên luyện nói chủ động có chấm điểm theo rubric, giúp giảng viên tổ chức kiểm tra tại lớp và hỗ trợ phòng khảo thí vận hành kỳ thi chính thức có giám sát.

> **Dành cho thành viên nhóm & AI Coding Agents (cập nhật 26/12/2026):**
> - Quy chuẩn tổng thể, 6 Roles RBAC, 12 Invariants & Giao thức điều phối AI Agent của Team Leader: [AGENTS.md](AGENTS.md) · [backend/AGENTS.md](backend/AGENTS.md) · [frontend/AGENTS.md](frontend/AGENTS.md).
> - Kế hoạch chia việc 4 Đợt (11 mục sửa lỗi + 7 mục nâng cấp), bối cảnh/bằng chứng đối chiếu PR #121/#21 và Prompt mẫu cho từng thành viên: [docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md](docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md).

## Tính năng chính

- **Luyện tập vấn đáp (MF-01):** Hỗ trợ hỏi đáp từng câu có câu hỏi phụ theo mức điểm, bộ câu hỏi tăng dần độ khó (3–10 câu) và chế độ phỏng vấn trực tiếp bằng giọng nói thời gian thực qua Gemini Live (`/practice/live`).
- **Thi thử bấm giờ (MF-02):** Đề thi sinh theo cấu trúc môn học, giới hạn lượt làm mỗi ngày theo từng môn (GMT+7), đồng hồ tính giờ phía server có hỗ trợ tạm dừng và trả bảng điểm theo CLO.
- **Ngân hàng câu hỏi và khung đề (MF-03):** Tách riêng kho câu hỏi luyện tập và kho thi chính thức, mỗi câu gắn rubric tổng 10 điểm, hỗ trợ ảnh và audio ngữ liệu lưu private trên Cloudflare R2. Trưởng bộ môn quản lý loại câu hỏi, khung đề 2 tầng (Phần → Slot), duyệt câu hỏi và ngân hàng bộ đề đa học kỳ.
- **Kỳ thi chính thức, hậu kiểm và phúc khảo (MF-04):** Hỗ trợ nhập danh sách thí sinh, xếp ca và chia phòng ngẫu nhiên, thi trên Desktop Kiosk (Windows 10/11) với đồng hồ 2 tầng và tự động lưu bài viết, giám khảo hậu kiểm kèm audio bài thi, khóa điểm một chiều khi công bố, xuất bảng điểm Excel/PDF ký số và xử lý phúc khảo qua phòng khảo thí.
- **Kiểm tra vấn đáp tại lớp (MF-05):** Giảng viên tạo ca thi theo lớp bằng mã OTP xoay vòng mỗi 5 phút, tự động bốc đề chống trùng, chấm nền song song và chỉ mở điểm cho sinh viên sau khi giảng viên chốt sổ.

## Thành phần hệ thống

| Thành phần | Công nghệ & Quy mô | Tài liệu |
| --- | --- | --- |
| Backend API | .NET 8, Clean Architecture 4 tầng, EF Core 8 (`57` bảng 3NF, `30` migrations), `37` REST controllers (`/api/v1`), `3` SignalR hubs, `8` background workers | [backend/README.md](backend/README.md) |
| Web SPA | React 19, TypeScript, Vite, React Router v7, Tailwind CSS v4, `@google/genai` (AudioWorklet), phân quyền 6 vai trò | [frontend/README.md](frontend/README.md) |
| Desktop Kiosk | Ứng dụng thi chính thức trên Windows 10/11 (Electron + React + `.NET 8` sidecar `Oes.WindowsAgent`, `v0.3.0`) | [oral-exam-desktop-kiosk](https://github.com/An-LLM-based-Oral-Examination/oral-exam-desktop-kiosk) |
| Cơ sở dữ liệu & Lưu trữ | PostgreSQL 16, Google Gemini, Cloudflare Whisper STT, Azure Speech PA1, Cloudflare R2 (media private qua presigned URL) | [infra/r2/README.md](infra/r2/README.md) |

## Cấu trúc thư mục

```text
.
├── backend/                  # Solution .NET 8 (Domain, Application, Infrastructure, API, tests)
├── frontend/                 # Ứng dụng web React 19 + TypeScript + Vite
├── infra/                    # Cấu hình CORS và lifecycle cho Cloudflare R2
├── ops/                      # Script SQL và shell phục vụ bảo trì dữ liệu
├── scripts/                  # Script triển khai VPS, sao lưu DB và kiểm tra CI
├── tests/                    # Kịch bản kiểm thử chịu tải k6
├── docker-compose.yml        # Chạy local full-stack (Postgres 16, API, Frontend Nginx)
├── docker-compose.prod.yml   # Cấu hình bổ sung cho môi trường production HTTPS
├── docker-compose.demo.yml   # Cấu hình giới hạn tài nguyên cho máy demo 4 GB RAM
└── .env.example              # Mẫu biến môi trường (copy thành .env, không commit)
```

## Khởi chạy local

Yêu cầu cài sẵn Docker Desktop. Cài thêm Node.js (20+) nếu chạy frontend ở chế độ dev, và `.NET 8 SDK` nếu cần build, chạy test hoặc tạo migration trực tiếp trên máy.

1. Tạo file biến môi trường từ mẫu và điền tối thiểu cấu hình PostgreSQL cùng `JWT_SIGNING_KEY` (tối thiểu 32 ký tự):

```powershell
Copy-Item .env.example .env
```

2. Khởi chạy toàn bộ stack bằng Docker Compose:

```powershell
docker compose up --build -d
```

- API Swagger: `http://localhost:5000/swagger`
- Health check: `http://localhost:5000/health`
- Web SPA (Nginx trong Docker): `http://localhost`

Nếu muốn phát triển giao diện với hot-reload (chỉ cần chạy `postgres` và `web-api` trong Docker):

```powershell
docker compose up --build -d postgres web-api
cd frontend
npm install
npm run dev
```

Giao diện dev chạy tại `http://localhost:5173`, tự proxy `/api` và `/hubs` về `http://localhost:5000`.

3. Dừng container nhưng vẫn giữ dữ liệu trong volume:

```powershell
docker compose down
```

## Triển khai (Production và Demo)

- **Production VPS:** Ghép `docker-compose.yml` với `docker-compose.prod.yml` để bật HTTPS Nginx và giới hạn tài nguyên production (`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d`).
- **Môi trường demo 2 vCPU / 4 GB RAM:** Chồng thêm `docker-compose.demo.yml` sau hai file trên (tổng trần RAM khoảng 2.8 GB, giới hạn 2 worker chấm song song). Kiểm tra cấu hình không cần bật container bằng `python -X utf8 scripts/test_demo_compose.py`.

## Nhóm thực hiện

| Thành viên | Phụ trách chính |
| --- | --- |
| Nguyễn Quang Thành | Kiến trúc hệ thống, Backend API (Luyện tập, Thi thử, Kiểm tra lớp, Khảo thí, Phúc khảo), cổng Admin, FE kiểm tra lớp và triển khai VPS |
| Nguyễn Trọng Tốt | Xác thực & phân quyền, Ngân hàng câu hỏi, tích hợp AI/STT/Azure PA1/R2, hàng đợi chấm lỗi, kiểm thử tự động Backend và ứng dụng Desktop Kiosk (`oral-exam-desktop-kiosk`) |
| Phạm Nguyễn Đăng Hải | Thiết kế cơ sở dữ liệu PostgreSQL 16 (`57` bảng 3NF), Docker Compose và giao diện Sinh viên, Thi thử, Trưởng bộ môn |
| Lê Vũ Hoàng | Kiến trúc Frontend React SPA, luồng Luyện tập, Kho câu hỏi AI, Khảo thí/Giám thị, hậu kiểm audio và thông báo |
