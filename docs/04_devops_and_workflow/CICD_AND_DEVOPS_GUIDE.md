# CẨM NANG VẬN HÀNH CI/CD & DEVOPS ENTERPRISE (CI/CD & DEVOPS OPERATIONS HANDBOOK)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm (LLM Oral Exam System)  
> **Mã đề tài:** FA26SE166 — Học kỳ Fall 2026 (FA26) — Đại học FPT TP.HCM  
> **Đội ngũ kỹ sư tác chiến (FA26SE166):**  
> - **Nguyễn Quang Thành:** Team Leader & Lead Backend Architect  
> - **Nguyễn Trọng Tốt:** Backend Developer, AI Engineer & QA Lead  
> - **Phạm Nguyễn Đăng Hải:** DB Specialist (**52 bảng 3NF** — `v3 + v4.1`) & Frontend Developer  
> - **Lê Vũ Hoàng:** Lead Frontend Architect & Fullstack Coordinator  
> **Repository:** `05_Source_Code` (+ `oral-exam-desktop-kiosk` repo riêng cho Desktop Kiosk BYOD) | **Git Branch chính tích hợp:** `develop`  
> **Tiêu chuẩn chất lượng:** Enterprise Level · Zero-Defect Delivery · Zero Trust Architecture · CIS Benchmark Non-Root Containers  
> *(Ghi chú cập nhật `2026-12-02`: CSDL đã nâng cấp additive từ nền 38 bảng ban đầu lên **52 bảng 3NF** (`v3` 50 + `v4.1` +2), Backend đạt **33 v1 Controllers** & **3.300+ unit tests**; các đoạn kịch bản bảo vệ ghi mốc `542 tests` là số liệu đợt thiết lập CI ban đầu).*

---

## MỤC LỤC TỔNG QUAN

1. [PHẦN 1: TỔNG QUAN KIẾN TRÚC CI/CD & CONTAINERIZATION](#phần-1-tổng-quan-kiến-trúc-cicd--containerization)
   - 1.1. [Triết lý Thiết kế: Shift-Left Quality Gates & Zero-Downtime Delivery](#11-triết-lý-thiết-kế-shift-left-quality-gates--zero-downtime-delivery)
   - 1.2. [Sơ đồ Luồng Kiểm soát Chất lượng Tự động (CI Quality Gate Workflow)](#12-sơ-đồ-luồng-kiểm-soát-chất-lượng-tự-động-ci-quality-gate-workflow)
   - 1.3. [Sơ đồ Luồng Đóng gói & Triển khai Tự động (CD Deployment Workflow)](#13-sơ-đồ-luồng-đóng-gói--triển-khai-tự-động-cd-deployment-workflow)
   - 1.4. [Sơ đồ Cấu trúc Mạng & Container Topology Nội bộ (Network & Container Topology)](#14-sơ-đồ-cấu-trúc-mạng--container-topology-nội-bộ-network--container-topology)
2. [PHẦN 2: DANH MỤC GITHUB SECRETS & QUẢN TRỊ BẢO MẬT (SECRETS CATALOG)](#phần-2-danh-mục-github-secrets--quản-trị-bảo-mật-secrets-catalog)
   - 2.1. [Bảng Ma Trận Phân Loại GitHub Secrets Toàn Diện](#21-bảng-ma-trận-phân-loại-github-secrets-toàn-diện)
   - 2.2. [Mô Tả Chi Tiết Mục Đích & Hướng Dẫn Sinh Giá Trị An Toàn](#22-mô-tả-chi-tiết-mục-đích--hướng-dẫn-sinh-giá-trị-an-toàn)
   - 2.3. [Quy Trình Cấu Hình Secrets Trên Giao Diện GitHub Repository](#23-quy-trình-cấu-hình-secrets-trên-giao-diện-github-repository)
   - 2.4. [Mẫu Tệp Biến Môi Trường Máy Chủ Production (.env.production.example)](#24-mẫu-tệp-biến-môi-trường-máy-chủ-production-envproductionexample)
3. [PHẦN 3: HƯỚNG DẪN KIỂM THỬ CI/CD CỤC BỘ (LOCAL TESTING & VALIDATION GUIDE)](#phần-3-hướng-dẫn-kiểm-thử-cicd-cục-bộ-local-testing--validation-guide)
   - 3.1. [Chạy Thử Nghiệm GitHub Actions Cục Bộ Bằng Nektos Act](#31-chạy-thử-nghiệm-github-actions-cục-bộ-bằng-nektos-act)
   - 3.2. [Xác Thực Cú Pháp & Khởi Chạy Docker Compose Production Cục Bộ](#32-xác-thực-cú-pháp--khởi-chạy-docker-compose-production-cục-bộ)
   - 3.3. [Bộ Lệnh Kiểm Chứng Cục Bộ Dành Cho Lập Trình Viên Trước Khi Mở PR](#33-bộ-lệnh-kiểm-chứng-cục-bộ-dành-cho-lập-trình-viên-trước-khi-mở-pr)
4. [PHẦN 4: KỊCH BẢN BẢO VỆ ĐỒ ÁN TRƯỚC HỘI ĐỒNG TỐT NGHIỆP FPT (DEFENSE DEMO SCRIPT)](#phần-4-kịch-bản-bảo-vệ-đồ-án-trước-hội-đồng-tốt-nghiệp-fpt-defense-demo-script)
   - 4.1. [Bảng Phân Vai Thuyết Trình Của Nhóm 4 Kỹ Sư FA26SE166](#41-bảng-phân-vai-thuyết-trình-của-nhóm-4-kỹ-sư-fa26se166)
   - 4.2. [Phần Mở Đầu: Tuyên Ngôn Kiến Trúc DevOps Cấp Enterprise (2 phút)](#42-phần-mở-đầu-tuyên-ngôn-kiến-trúc-devops-cấp-enterprise-2-phút)
   - 4.3. [Demo 1: Cơ Chế Commit Linter Chặn Đứng Commit Sai Quy Cách (3 phút)](#43-demo-1-cơ-chế-commit-linter-chặn-đứng-commit-sai-quy-cách-3-phút)
   - 4.4. [Demo 2: Tab GitHub Actions Với CI Quality Gate Song Song (4 phút)](#44-demo-2-tab-github-actions-với-ci-quality-gate-song-song-4-phút)
   - 4.5. [Demo 3: CD Pipeline, Đóng Gói Multi-Stage & Mạng Cách Ly (4 phút)](#45-demo-3-cd-pipeline-đóng-gói-multi-stage--mạng-cách-ly-4-phút)
   - 4.6. [Bộ Thẻ Phản Biện Các Câu Hỏi Hóc Búa Của Hội Đồng (Q&A Battlecard)](#46-bộ-thẻ-phản-biện-các-câu-hỏi-hóc-búa-của-hội-đồng-qa-battlecard)
5. [PHẦN 5: CẤU HÌNH GOOGLE SIGN-IN & AUTHORIZED ORIGINS (LOCAL & VPS PRODUCTION)](#phần-5-cấu-hình-google-sign-in--authorized-origins-local--vps-production)
6. [PHẦN 6: TELEMETRY BỘ NHỚ VPS & TỐI ƯU HÓA RUNTIME 120 SINH VIÊN](#phần-6-telemetry-bộ-nhớ-vps--tối-ưu-hóa-runtime-120-sinh-viên)

---

# PHẦN 1: TỔNG QUAN KIẾN TRÚC CI/CD & CONTAINERIZATION

## 1.1. Triết lý Thiết kế: Shift-Left Quality Gates & Zero-Downtime Delivery

Hệ thống **LLM Oral Exam System (FA26SE166)** là nền tảng tổ chức và chấm thi vấn đáp chuyên sâu phục vụ đánh giá năng lực sinh viên ngành Kỹ thuật Phần mềm (SE) tại Đại học FPT. Mọi sai sót trong quá trình vận hành phòng thi — từ độ trễ mạng, mất kết nối âm thanh, lỗi mã nguồn chưa bắt ngoại lệ, cho đến lộ cơ sở dữ liệu — đều có thể làm gián đoạn kỳ thi thật (MF-04) và ảnh hưởng nghiêm trọng đến tính toàn vẹn pháp lý của kết quả tốt nghiệp.

Do đó, hạ tầng DevOps của dự án được thiết kế theo 3 trụ cột kỹ thuật bất biến:

1. **Shift-Left Quality Gate (Chặn lỗi ngay từ cửa ngõ):**  
   Mọi dòng mã nguồn được đẩy lên repository bắt buộc phải vượt qua hàng rào kiểm định tự động đa tầng:
   - **Cam kết 0 Compiler Warning (`-warnaserror`):** Ngăn chặn triệt để nguy cơ tiềm ẩn gây lỗi runtime (đặc biệt là cảnh báo dereference null `CS8602` và non-nullable property `CS8618`).
   - **Bảo toàn 100% Kiểm thử Tự động:** Bộ 542 unit tests kiểm thử logic miền lõi Domain và Application bắt buộc phải đạt Exit Code 0.
   - **Quét Lỗ hổng Bảo mật Gói phụ thuộc:** Quét tự động các gói NuGet có lỗ hổng bảo mật đã biết (`--vulnerable`).
   - **Kiểm định Cú pháp & Kiểu Tĩnh Frontend:** Kiểm tra bằng Oxlint (linter hiệu năng cao viết bằng Rust) và TypeScript composite strict compiler (`tsc -b`).
   - **Chuẩn hóa Thông điệp Commit:** Bắt buộc tuân thủ 100% quy ước Conventional Commits v1.0.0 thông qua Commitlint.

2. **Immutable Containerization & Least Privilege:**  
   - Ứng dụng Backend .NET 8 được đóng gói dưới dạng container Alpine Linux siêu nhẹ (~110MB runtime so với ~800MB SDK ban đầu).
   - Thiết lập người dùng không có đặc quyền root (`appuser`, UID `10001`) theo chuẩn bảo mật CIS Docker Benchmark.
   - Cơ sở dữ liệu PostgreSQL 16 được cô lập hoàn toàn bên trong mạng nội bộ Docker bridge (`oralexam-network`), không mở cổng 5432 ra Internet công cộng.

3. **Zero-Downtime Rolling Deployment via SSH & GHCR:**  
   - Pipeline phát hành tự động (CD) xây dựng Docker image và lưu trữ an toàn tại GitHub Container Registry (`ghcr.io`).
   - Triển khai máy chủ thông qua kết nối mã hóa SSH (`appleboy/ssh-action`), kéo image mới trước khi khởi động lại dịch vụ ngầm, bảo đảm không gián đoạn kết nối phòng thi.

---

## 1.2. Sơ đồ Luồng Kiểm soát Chất lượng Tự động (CI Quality Gate Workflow)

Quy trình CI Quality Gate được điều phối bởi tệp `.github/workflows/ci.yml`. Luồng kiểm thử được kích hoạt tự động mỗi khi có sự kiện `push` hoặc tạo `pull_request` vào các nhánh `develop`, `main`, hoặc các nhánh tính năng `feature/**`. Ba jobs được thực thi song song nhằm tối ưu hóa thời gian chạy.

```mermaid
flowchart TD
    subgraph Trigger [1. Kích Hoạt CI Workflow]
        A1[Developer Push Commit / Tạo PR] --> B1{Nhánh Đích}
        B1 -->|develop / main / feature/**| C1[GitHub Actions Runner: ubuntu-latest]
        C1 --> C2[Concurrency Manager: cancel-in-progress=true]
    end

    subgraph Parallel_Jobs [2. Thực Thi Song Song 3 Quality Gates]
        direction TB

        subgraph Job_Backend [Job 1: Backend Quality Gate .NET 8]
            BE1[actions/checkout@v4] --> BE2[actions/setup-dotnet@v4: .NET 8.0.x]
            BE2 --> BE3[Cache NuGet ~/.nuget/packages hash csproj]
            BE3 --> BE4[dotnet restore OralExamination.sln]
            BE4 --> BE5[dotnet build Release -warnaserror -nowarn:NU1900]
            BE5 --> BE6[dotnet test Release --no-build: 542 Tests + Coverage]
            BE6 --> BE7[dotnet list package --vulnerable --include-transitive]
        end

        subgraph Job_Frontend [Job 2: Frontend Quality Gate React 19]
            FE1[actions/checkout@v4] --> FE2[actions/setup-node@v4: Node.js 22 LTS]
            FE2 --> FE3[Cache npm dependencies]
            FE3 --> FE4[npm ci]
            FE4 --> FE5[npm run lint: oxlint 74ms]
            FE5 --> FE6[npx tsc -b: TypeScript Strict Zero Errors]
            FE6 --> FE7[npm run build: Vite Production Bundle]
        end

        subgraph Job_Commitlint [Job 3: Commit Message Linter]
            CL1{Sự kiện Pull Request?}
            CL1 -->|Đúng| CL2[actions/checkout@v4: fetch-depth=0]
            CL1 -->|Sai| CL6[Bỏ qua Job]
            CL2 --> CL3[wagoid/commitlint-github-action@v6]
            CL3 --> CL4[Kiểm tra commitlint.config.js]
            CL4 --> CL5[Xác thực 11 Types & 9 Bounded Context Scopes]
        end
    end

    subgraph Gate_Decision [3. Cổng Thẩm Định & Quyết Định]
        BE7 --> GD{Tất Cả 3 Jobs Đỗ?}
        FE7 --> GD
        CL5 --> GD
        GD -->|Thành công: Exit Code 0| PASS[CI Quality Gate: PASS -> Cho Phép Code Review & Merge]
        GD -->|Thất bại: Exit Code != 0| FAIL[CI Quality Gate: BLOCKED -> Chặn Đứng PR, Báo Lỗi Developer]
    end

    classDef passStyle fill:#28a745,stroke:#1e7e34,color:#ffffff,font-weight:bold;
    classDef failStyle fill:#dc3545,stroke:#bd2130,color:#ffffff,font-weight:bold;
    classDef jobStyle fill:#f8f9fa,stroke:#6c757d,color:#212529;

    class PASS passStyle;
    class FAIL failStyle;
    class Job_Backend,Job_Frontend,Job_Commitlint jobStyle;
```

---

## 1.3. Sơ đồ Luồng Đóng gói & Triển khai Tự động (CD Deployment Workflow)

Quy trình CD Deployment được điều phối bởi tệp `.github/workflows/cd.yml`. Pipeline tự động kích hoạt khi có commit được merge vào nhánh `main` hoặc khi gắn thẻ phát hành phiên bản mới (Release Tag dạng `v*.*.*`).

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Kỹ Sư Lead (Nguyễn Quang Thành)
    participant GH as GitHub Repository (Main Branch)
    participant GHA as GitHub Actions Runner
    participant GHCR as GitHub Container Registry (ghcr.io)
    participant VPS as Máy Chủ Triển Khai (Production VPS)
    participant Docker as Docker Daemon VPS (Compose Engine)

    Dev->>GH: Merge PR vào nhánh main / Gắn Tag v1.0.0
    GH->>GHA: Kích hoạt Workflow cd.yml

    rect rgb(240, 248, 255)
        note over GHA,GHCR: Giai đoạn 1: Build & Push Images (Job: build-and-push)
        GHA->>GHA: Checkout mã nguồn & Khởi tạo Docker Buildx
        GHA->>GHCR: Đăng nhập ghcr.io bằng GITHUB_TOKEN
        GHA->>GHA: Build Backend Multi-stage (mcr.microsoft.com/dotnet/sdk:8.0-alpine -> aspnet:8.0-alpine)
        GHA->>GHCR: Push ghcr.io/.../backend:latest & :${GITHUB_SHA}
        GHA->>GHA: Build Frontend Multi-stage (node:22-alpine -> nginx:1.27-alpine)
        GHA->>GHCR: Push ghcr.io/.../frontend:latest & :${GITHUB_SHA}
    end

    rect rgb(255, 250, 240)
        note over GHA,Docker: Giai đoạn 2: Remote Deployment via SSH (Job: deploy)
        GHA->>VPS: Kết nối SSH an toàn qua appleboy/ssh-action (SERVER_SSH_KEY)
        VPS->>GHCR: Đăng nhập ghcr.io bằng GitHub Token
        VPS->>GHCR: docker compose -f docker-compose.prod.yml pull
        GHCR-->>VPS: Tải các Docker layers mới nhất về máy chủ
        VPS->>Docker: docker compose -f docker-compose.prod.yml up -d --remove-orphans
        Docker->>Docker: Khởi động postgres (healthcheck pg_isready)
        Docker->>Docker: Khởi động backend (.NET 8 non-root UID 10001, port 5000)
        Docker->>Docker: Khởi động frontend (Nginx 1.27 reverse proxy, port 80)
        VPS->>Docker: docker image prune -f (Dọn sạch dangling images)
        Docker-->>VPS: Hệ thống hoạt động ổn định
        VPS-->>GHA: Trả về trạng thái Deployment Completed (Exit Code 0)
    end

    GHA-->>Dev: Thông báo triển khai thành công trên GitHub Actions
```

---

## 1.4. Sơ đồ Cấu trúc Mạng & Container Topology Nội bộ (Network & Container Topology)

Hệ thống triển khai sản xuất sử dụng tệp `docker-compose.prod.yml` gồm 3 services được gắn kết trên mạng bridge biệt lập `oralexam-network`. Nginx đóng vai trò Edge Reverse Proxy đón nhận toàn bộ lưu lượng người dùng, phân tách các yêu cầu tĩnh SPA, các lời gọi REST API `/api/` và luồng thời gian thực SignalR WebSocket `/hubs/`.

```mermaid
graph TB
    subgraph Internet_Zone [Môi Trường Bên Ngoài / Internet]
        Browser[Client Browser: 6 Roles RBAC - Admin / Trưởng BM / Khảo Thí / Giảng Viên / Giám Thị / Sinh Viên]
        Mic[Microphone Hardware: Thu Âm Vấn Đáp]
    end

    subgraph Host_Machine [Máy Chủ Production VPS / Docker Host Engine]
        subgraph Ports_Mapping [Cổng Mở Ra Máy Chủ Host]
            HostPort80["Cổng Host :80 (HTTP)"]
        end

        subgraph Docker_Network ["Mạng Nội Bộ Biệt Lập: oralexam-network (Bridge Driver)"]
            subgraph Container_Frontend ["Container: oralexam-frontend-prod (Nginx 1.27-alpine)"]
                NginxEdge[Nginx Reverse Proxy & Static Server]
                SPAFiles[Static Assets: HTML, JS, CSS, Media /usr/share/nginx/html]
            end

            subgraph Container_Backend ["Container: oralexam-backend-prod (ASP.NET 8 Alpine)"]
                AppUser[User: appuser - UID 10001 non-root]
                Kestrel[Kestrel Web Server: Port 5000 internal]
                SignalRHub[3 SignalR Hubs: /hubs/practice, /hubs/in-class-shift, /hubs/anti-cheat]
                RestControllers[33 v1 REST Controllers: /api/v1/...]
                HealthProbe[Healthcheck Endpoint: /health]
            end

            subgraph Container_Database ["Container: oralexam-postgres-prod (PostgreSQL 16-alpine)"]
                PGServer[PostgreSQL Database Engine: Port 5432 internal]
                PGData[(Volume: postgres_prod_data)]
                EFCoreMigrations[EF Core Code-First Migrations: 52 tables 3NF - v3 + v4.1]
            end
        end
    end

    subgraph External_Cloud [Dịch Vụ Đám Mây Ngoài]
        CloudGemini[Google Gemini 1.5 Flash/Pro AI: Đánh Giá & Follow-up]
        CloudR2[Cloudflare R2 Object Storage: Niêm Phong Audio STT_MSSV.webm]
    end

    Browser -->|HTTP Port 80| HostPort80
    Mic --> Browser
    HostPort80 --> NginxEdge

    NginxEdge -->|Phục vụ file tĩnh SPA try_files| SPAFiles
    NginxEdge -->|Reverse Proxy /api/ HTTP 1.1| Kestrel
    NginxEdge -->|Reverse Proxy /hubs/ WebSocket Upgrade Timeout 300s| SignalRHub
    NginxEdge -->|Reverse Proxy /health Probe| HealthProbe

    Kestrel --> RestControllers
    RestControllers -->|Nội bộ: Host=postgres Port=5432| PGServer
    SignalRHub -->|Truy vấn dữ liệu| PGServer
    PGServer --- PGData
    PGServer --- EFCoreMigrations

    RestControllers -->|HTTPS API Key| CloudGemini
    RestControllers -->|S3 API Hashing SHA-256| CloudR2

    classDef edgeStyle fill:#007bff,stroke:#0056b3,color:#ffffff,font-weight:bold;
    classDef beStyle fill:#28a745,stroke:#1e7e34,color:#ffffff,font-weight:bold;
    classDef dbStyle fill:#6f42c1,stroke:#59359a,color:#ffffff,font-weight:bold;
    classDef cloudStyle fill:#fd7e14,stroke:#d35400,color:#ffffff,font-weight:bold;

    class NginxEdge edgeStyle;
    class Kestrel,SignalRHub,RestControllers,AppUser beStyle;
    class PGServer,PGData dbStyle;
    class CloudGemini,CloudR2 cloudStyle;
```

### Các Đặc Tính Kỹ Thuật Nổi Bật Của Cấu Hình Nginx (`frontend/nginx.conf`):
1. **Hỗ trợ SPA React Routing:** Chỉ thị `try_files $uri $uri/ /index.html;` xử lý triệt để bài toán tải lại trang (F5) khi người dùng đang ở các route của React Router DOM (như `/student/practice`, `/kiosk/room`).
2. **WebSocket Upgrade Cho SignalR:** Sử dụng biến ánh xạ `map $http_upgrade $connection_upgrade` kết hợp các header `Upgrade $http_upgrade` và `Connection $connection_upgrade`. Thiết lập `proxy_read_timeout 300s` và `proxy_send_timeout 300s` bảo đảm kết nối âm thanh không bị gián đoạn giữa chừng trong suốt 5 phút sinh viên phát biểu.
3. **Bộ Tiêu Chuẩn Security Headers:**
   - `X-Frame-Options "SAMEORIGIN"`: Chống tấn công Clickjacking.
   - `X-Content-Type-Options "nosniff"`: Chống giả mạo định dạng MIME type.
   - `Referrer-Policy "strict-origin-when-cross-origin"`: Kiểm soát bảo vệ thông tin referrer.
   - `Permissions-Policy "microphone=(self), camera=(), geolocation=()"`: Cấp quyền truy cập micro cho tính năng thu âm thi vấn đáp Web Speech API, đồng thời vô hiệu hóa toàn bộ camera và định vị GPS.
4. **Bộ Đệm & Nén Tối Ưu:** Nén gzip mức độ 6 cho toàn bộ assets văn bản; lưu cache 1 năm đối với các tệp tĩnh đóng gói (`max-age=31536000, immutable`).

---

# PHẦN 2: DANH MỤC GITHUB SECRETS & QUẢN TRỊ BẢO MẬT (SECRETS CATALOG)

## 2.1. Bảng Ma Trận Phân Loại GitHub Secrets Toàn Diện

Mọi thông tin nhạy cảm (thông tin đăng nhập máy chủ, mật khẩu cơ sở dữ liệu, khóa API AI, khóa lưu trữ đám mây) **tuyệt đối không được lưu trực tiếp trong mã nguồn hoặc tệp cấu hình Git**. Hệ thống quản trị tập trung toàn bộ biến bảo mật qua cơ chế GitHub Secrets.

| STT | Tên Secret | Phạm Vi Sử Dụng | Mức Độ Nhạy Cảm | Định Dạng / Giá Trị Mẫu | Mô Tả Mục Đích Kỹ Thuật |
|:---:|:---|:---|:---:|:---|:---|
| 1 | `SERVER_HOST` | CD Workflow (`cd.yml`) | 🔴 Nghiêm ngặt | `103.179.188.45` hoặc `vps.oralexam.edu.vn` | Địa chỉ IP công cộng IPv4 hoặc tên miền máy chủ VPS production để thực hiện kết nối SSH. |
| 2 | `SERVER_USER` | CD Workflow (`cd.yml`) | 🟡 Trung bình | `deployer` hoặc `ubuntu` | Tên tài khoản người dùng Linux trên VPS có quyền thực thi lệnh Docker (thuộc nhóm `docker`). |
| 3 | `SERVER_SSH_KEY` | CD Workflow (`cd.yml`) | 🔴 Nghiêm ngặt | Chuỗi PEM khóa riêng tư `-----BEGIN OPENSSH PRIVATE KEY-----...` | Khóa bảo mật riêng tư SSH (Ed25519 hoặc RSA 4096-bit) dùng để xác thực không cần mật khẩu. |
| 4 | `SERVER_PORT` | CD Workflow (`cd.yml`) | 🟢 Tiêu chuẩn | `22` (hoặc cổng tùy chỉnh ví dụ `2222`) | Cổng dịch vụ daemon SSH trên máy chủ VPS. Mặc định là cổng 22. |
| 5 | `POSTGRES_PASSWORD` | Docker Compose / Backend | 🔴 Nghiêm ngặt | `Exam_F@ll2026_SecureP@ssw0rd!#99x` | Mật khẩu siêu quản trị của PostgreSQL 16 (yêu cầu độ dài $\ge 24$ ký tự, độ hỗn loạn entropy cao). |
| 6 | `GEMINI_API_KEY` | Backend (.NET 8) | 🔴 Nghiêm ngặt | `<GEMINI_API_KEY>` (tiền tố `AIza...`) | API Key của Google Gemini AI Studio phục vụ tính năng sinh đề thi MF-03 và chấm điểm viva CoT MF-04. |
| 7 | `R2_ACCOUNT_ID` | Backend (.NET 8) | 🟡 Trung bình | `9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d` | Mã định danh tài khoản Cloudflare Account ID để điều hướng các API calls về dịch vụ Cloudflare R2. |
| 8 | `R2_ACCESS_KEY_ID` | Backend (.NET 8) | 🔴 Nghiêm ngặt | `a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6` | Access Key ID (tương thích AWS S3 API) có quyền ghi vào Cloudflare R2 bucket. |
| 9 | `R2_SECRET_ACCESS_KEY` | Backend (.NET 8) | 🔴 Nghiêm ngặt | `f8e7d6c5b4a3...` (chuỗi hex 64 ký tự) | Secret Access Key tương ứng của Cloudflare R2 để ký mã hóa các request S3 lưu trữ audio. |
| 10 | `R2_BUCKET` | Backend (.NET 8) | 🟢 Tiêu chuẩn | `oral-exam-bucket` | Tên vùng chứa (bucket) lưu trữ vĩnh viễn các tệp ghi âm niêm phong `STT_MSSV.webm`. |
| 11 | `GHCR_PAT` | VPS Deploy / Runner | 🔴 Nghiêm ngặt | `<GHCR_PAT>` (Personal Access Token) | Personal Access Token của GitHub (quyền `read:packages`, `write:packages`) phục vụ pull ảnh từ xa. |

---

## 2.2. Mô Tả Chi Tiết Mục Đích & Hướng Dẫn Sinh Giá Trị An Toàn

### 1. `SERVER_SSH_KEY` (Khóa Riêng Tư SSH Máy Chủ)
- **Mục đích:** Cho phép GitHub Actions Runner kết nối vào VPS thực hiện lệnh cập nhật dịch vụ mà không yêu cầu nhập mật khẩu tương tác.
- **Cách sinh khóa an toàn trên máy trạm:**
  ```bash
  ssh-keygen -t ed25519 -C "github-actions-deployer@oralexam" -f ./id_ed25519_deployer
  ```
- **Cấu hình trên VPS:** Thêm nội dung tệp công khai `id_ed25519_deployer.pub` vào tệp `~/.ssh/authorized_keys` của tài khoản `deployer`.
- **Cấu hình trên GitHub:** Sao chép toàn bộ nội dung tệp riêng tư `id_ed25519_deployer` dán vào secret `SERVER_SSH_KEY`.

### 2. `POSTGRES_PASSWORD` (Mật Khẩu Cơ Sở Dữ Liệu)
- **Mục đích:** Khởi tạo tài khoản quản trị PostgreSQL trong container `oralexam-postgres-prod` và cung cấp chuỗi kết nối an toàn cho Backend .NET 8.
- **Cách sinh mật khẩu an toàn ngẫu nhiên:**
  ```bash
  openssl rand -base64 32
  ```

### 3. `GEMINI_API_KEY` (Khóa Tích Hợp Google Gemini AI)
- **Mục đích:** Cấp phép cho module AI Service gọi các model `gemini-1.5-flash` và `gemini-1.5-pro` thực hiện bóc tách Rubric & Course CLOs (MF-03), hỏi follow-up ngữ cảnh và chấm điểm chuỗi suy luận Chain-of-Thought (CoT) trong MF-04.
- **Khuyến nghị an toàn:** Thiết lập hạn mức ngân sách (Spending Limit) và giới hạn API Key chỉ sử dụng cho Gemini API trên Google Cloud Console.

### 4. `R2_ACCESS_KEY_ID` & `R2_SECRET_ACCESS_KEY` (Cloudflare R2 Object Storage)
- **Mục đích:** Cấp quyền cho Backend stream trực tiếp file âm thanh WebM thu từ máy trạm Kiosk lên Cloudflare R2 với tên file bất biến `STT_MSSV.webm` kèm mã băm SHA-256. R2 miễn phí phí truyền tải dữ liệu (Zero Egress Fee), tối ưu chi phí lưu trữ âm thanh cho kỳ thi.

---

## 2.3. Quy Trình Cấu Hình Secrets Trên Giao Diện GitHub Repository

Để đưa các secrets vào hệ thống GitHub an toàn, Trưởng nhóm (Nguyễn Quang Thành) thực hiện theo 4 bước sau:

1. **Truy cập Cài đặt Kho lưu trữ:**  
   Mở trình duyệt truy cập kho mã nguồn: `https://github.com/An-LLM-based-Oral-Examination/oral-exam-system` $\to$ Chọn tab **Settings**.
2. **Điều hướng mục Secrets:**  
   Tại thanh điều hướng bên trái, chọn **Secrets and variables** $\to$ Chọn **Actions**.
3. **Thêm Secret Mới:**  
   Bấm nút xanh **New repository secret**.
4. **Nhập Tên & Giá Trị:**  
   - Ô **Name:** Nhập chính xác tên viết hoa (Ví dụ: `SERVER_SSH_KEY`).
   - Ô **Secret:** Dán giá trị bí mật tương ứng (Lưu ý: Không để thừa khoảng trắng hoặc dòng trống không cần thiết).
   - Bấm **Add secret**.

> **⚠️ Nguyên Tắc Bất Biến (Zero-Leak Mandate):**  
> GitHub Actions tự động che mặt nạ (`***`) các giá trị secrets trong toàn bộ logs thực thi. Tuyệt đối không viết lệnh `echo $SECRET` hoặc debug in giá trị secrets ra màn hình điều khiển.

---

## 2.4. Mẫu Tệp Biến Môi Trường Máy Chủ Production (.env.production.example)

Tại thư mục làm việc trên máy chủ VPS (`/opt/oral-exam-system`), tạo tệp `.env` kế thừa từ mẫu sau:

```bash
# ==============================================================================
# Production Environment Configuration — LLM Oral Exam System (FA26SE166)
# ==============================================================================

# 1. Cấu hình Cơ sở dữ liệu PostgreSQL 16
POSTGRES_USER=oralexam
POSTGRES_PASSWORD=Exam_F@ll2026_SecureP@ssw0rd!#99x
POSTGRES_DB=oralexam

# 2. Cổng dịch vụ Web bên ngoài (Nginx Reverse Proxy)
FRONTEND_PORT=80

# 3. Khóa tích hợp AI Google Gemini
GEMINI_API_KEY=<YOUR_GEMINI_PRODUCTION_API_KEY>

# 4. Cấu hình Lưu trữ Âm thanh Cloudflare R2
CLOUDFLARE_ACCOUNT_ID=9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d
CLOUDFLARE_API_TOKEN=cf-token-production-sample
STORAGE_ACCESS_KEY=a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6
STORAGE_SECRET_KEY=f8e7d6c5b4a39281726354453627182930495867
STORAGE_SERVICE_URL=https://9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d.r2.cloudflarestorage.com
STORAGE_BUCKET_NAME=oral-exam-bucket
# Lưu ý v4.1: Bucket R2 cho audio đề thi & bài nộp MF-04 phải ở chế độ PRIVATE (KHÔNG cấp public audio_url; Backend cấp Presigned GET URL TTL 5 phút cho Lobby/Preview và Presigned PUT/GET cho STT_MSSV.webm).
# STORAGE_PUBLIC_URL_PREFIX chỉ dùng (nếu có) cho static asset công khai không nhạy cảm.
```

---

# PHẦN 3: HƯỚNG DẪN KIỂM THỬ CI/CD CỤC BỘ (LOCAL TESTING & VALIDATION GUIDE)

## 3.1. Chạy Thử Nghiệm GitHub Actions Cục Bộ Bằng Nektos Act

`act` (`nektos/act`) là công cụ tiêu chuẩn ngành cho phép lập trình viên chạy giả lập môi trường GitHub Actions Runner cục bộ trên máy trạm thông qua Docker. Điều này giúp phát hiện và khắc phục lỗi cấu hình pipeline trước khi push lên repository.

### 1. Cài Đặt Công Cụ `act`
- **Trên Windows (qua WinGet hoặc Chocolatey):**
  ```powershell
  winget install nektos.act
  # hoặc
  choco install act-cli
  ```
- **Trên macOS:**
  ```bash
  brew install act
  ```
- **Trên Linux:**
  ```bash
  curl --proto '=https' --tlsv1.2 -sSf https://raw.githubusercontent.com/nektos/act/master/install.sh | sudo bash
  ```

### 2. Các Lệnh Thực Thi Kiểm Thử Workflow Cục Bộ

1. **Liệt kê danh sách các Jobs có trong Pipeline:**
   ```bash
   act -l -W 05_Source_Code/.github/workflows/ci.yml
   ```
   *Kết quả hiển thị:* Danh sách 3 jobs: `backend-ci`, `frontend-ci`, `commitlint`.

2. **Chạy giả lập sự kiện Pull Request kiểm thử Backend Quality Gate:**
   ```bash
   act pull_request -j backend-ci -W 05_Source_Code/.github/workflows/ci.yml -P ubuntu-latest=catthehacker/ubuntu:act-latest
   ```
   *Hành vi:* Khởi động container Ubuntu, cài đặt .NET 8 SDK, tải NuGet packages vào cache, biên dịch sạch sẽ không warning và chạy toàn bộ 542 unit tests.

3. **Chạy giả lập sự kiện Pull Request kiểm thử Frontend Quality Gate:**
   ```bash
   act pull_request -j frontend-ci -W 05_Source_Code/.github/workflows/ci.yml -P ubuntu-latest=catthehacker/ubuntu:act-latest
   ```
   *Hành vi:* Khởi động container Node.js 22 LTS, cài dependencies sạch qua `npm ci`, chạy `oxlint`, kiểm tra kiểu tĩnh `tsc -b`, và đóng gói Vite production bundle.

4. **Chạy giả lập kiểm tra Commitlint:**
   ```bash
   act pull_request -j commitlint -W 05_Source_Code/.github/workflows/ci.yml -P ubuntu-latest=catthehacker/ubuntu:act-latest
   ```

---

## 3.2. Xác Thực Cú Pháp & Khởi Chạy Docker Compose Production Cục Bộ

### 1. Kiểm Tra Tính Hợp Lệ Của Cấu Hình Compose (Dry-run Config)
Lệnh phân tích và biên dịch cấu hình khai báo biến mà không khởi động container:
```powershell
docker compose -f 05_Source_Code/docker-compose.prod.yml config
```
*Điều kiện thành công:* Lệnh trả về Exit Code 0, xuất ra cấu trúc YAML chuẩn hóa đầy đủ 3 services (`postgres`, `backend`, `frontend`), mạng `oralexam-network` và volume `postgres_prod_data`.

### 2. Khởi Động Toàn Bộ Cụm Dịch Vụ Production Cục Bộ
```powershell
# Khởi động ở chế độ chạy nền (-d) kèm build lại images nếu có thay đổi (--build)
docker compose -f 05_Source_Code/docker-compose.prod.yml up -d --build
```

### 3. Kiểm Tra Trạng Thái & Liveness Healthcheck Của Các Containers
```powershell
# Xem bảng trạng thái các container và chỉ số Health status
docker compose -f 05_Source_Code/docker-compose.prod.yml ps
```

*Bảng trạng thái kỳ vọng:*
| Name | Image / Service | Command | State | Ports | Health |
|---|---|---|---|---|---|
| `oralexam-postgres-prod` | `postgres:16-alpine` | `docker-entrypoint.sh...` | Up | 5432/tcp (internal) | `healthy` |
| `oralexam-backend-prod` | `05_source_code-backend` | `dotnet OralExamination.API.dll` | Up | 5000/tcp (internal) | `healthy` |
| `oralexam-frontend-prod` | `05_source_code-frontend` | `nginx -g daemon off;` | Up | 0.0.0.0:80->80/tcp | `healthy` |

### 4. Kiểm Thử Trực Tiếp Endpoints Bằng Curl
```powershell
# 1. Kiểm tra Liveness Probe của Backend qua Nginx Reverse Proxy
curl -i http://localhost/health
# Kỳ vọng: HTTP/1.1 200 OK, Body: Healthy

# 2. Kiểm tra Phục vụ Trang Chủ Frontend React SPA
curl -i http://localhost/
# Kỳ vọng: HTTP/1.1 200 OK, Content-Type: text/html

# 3. Kiểm tra Security Headers trả về từ Nginx
curl -I http://localhost/
# Kỳ vọng xuất hiện các header:
# X-Frame-Options: SAMEORIGIN
# X-Content-Type-Options: nosniff
# Permissions-Policy: microphone=(self), camera=(), geolocation=()
```

### 5. Dừng Và Dọn Dẹp Cụm Container
```powershell
docker compose -f 05_Source_Code/docker-compose.prod.yml down
```

---

## 3.3. Bộ Lệnh Kiểm Chứng Cục Bộ Dành Cho Lập Trình Viên Trước Khi Mở PR

Trước khi thực hiện lệnh tạo commit và mở Pull Request, mỗi thành viên trong nhóm 4 kỹ sư bắt buộc phải chạy bộ lệnh sau trên máy trạm để đảm bảo không vi phạm CI Quality Gate:

```powershell
# ==============================================================================
# BỘ LỆNH KIỂM CHỨNG TRƯỚC KHI TẠO PULL REQUEST (PRE-FLIGHT VERIFICATION)
# ==============================================================================

# 1. Kiểm chứng Backend (.NET 8 Clean Architecture)
Write-Host "=== 1. Kiểm chứng Backend ===" -ForegroundColor Cyan
dotnet restore "05_Source_Code/backend/OralExamination.sln"
dotnet build "05_Source_Code/backend/OralExamination.sln" --configuration Release --no-restore -warnaserror -nowarn:NU1900
dotnet test "05_Source_Code/backend/OralExamination.sln" --configuration Release --no-build

# 2. Kiểm chứng Frontend (React 19 & Vite)
Write-Host "=== 2. Kiểm chứng Frontend ===" -ForegroundColor Cyan
cd "05_Source_Code/frontend"
npm run lint
npx tsc -b
npm run build
cd ../..

# 3. Kiểm chứng Cú pháp Dockerfile & Docker Compose
Write-Host "=== 3. Kiểm chứng Containerization ===" -ForegroundColor Cyan
docker compose -f "05_Source_Code/docker-compose.prod.yml" config > $null
Write-Host "Docker Compose YAML hợp lệ 100%!" -ForegroundColor Green

# 4. Kiểm chứng Thông Điệp Commit Thử Nghiệm
Write-Host "=== 4. Kiểm chứng Commit Message ===" -ForegroundColor Cyan
echo "feat(practice): implement session timeout and anti-consecutive question logic" | npx --prefix 05_Source_Code commitlint
Write-Host "Commit message đúng chuẩn Conventional Commits v1.0.0!" -ForegroundColor Green
```

---

# PHẦN 4: KỊCH BẢN BẢO VỆ ĐỒ ÁN TRƯỚC HỘI ĐỒNG TỐT NGHIỆP FPT (DEFENSE DEMO SCRIPT)

## 4.1. Bảng Phân Vai Thuyết Trình Của Nhóm 4 Kỹ Sư FA26SE166

Kịch bản demo được thiết kế nhịp nhàng, liền mạch trong thời lượng **15 phút trình diễn kỹ thuật** trước Hội đồng chấm tốt nghiệp Đại học FPT TP.HCM:

| Thành Viên | Vai Trò Chính | Nhiệm Vụ Thuyết Trình & Thao Tác Trực Tiếp |
|---|---|---|
| **Nguyễn Quang Thành** | Team Leader & Lead Backend Architect | **Chủ trì phần thi & Mở đầu:** Giới thiệu tổng quan hệ thống, triết lý Shift-Left DevOps bảo vệ tính toàn vẹn kỳ thi vấn đáp; demo luồng CD Deployment, Containerization và điều phối phần Q&A phản biện. |
| **Nguyễn Trọng Tốt** | Backend Developer, AI Engineer & QA Lead | **Demo 2 (Phần Backend):** Trình diễn tab GitHub Actions với bộ 542 unit tests đỗ 100%, biên dịch 0 warning (`-warnaserror`), tích hợp kiểm tra an ninh packages và luồng chấm thi AI CoT. |
| **Lê Vũ Hoàng** | Lead Frontend Architect & Fullstack Coordinator | **Demo 1 (Commit Linter) & Demo 2 (Phần Frontend):** Trình diễn cơ chế chặn commit sai quy cách tại PR; trình diễn tốc độ Oxlint (74ms), strict TypeScript composite typecheck (`tsc -b`) và đóng gói Vite. |
| **Phạm Nguyễn Đăng Hải** | DB Specialist & Frontend Developer | **Demo 3 (Hạ Tầng & Reverse Proxy):** Trình diễn mô hình mạng nội bộ `oralexam-network` cô lập **52 bảng 3NF** PostgreSQL 16 (7 Bounded Contexts, 6 roles RBAC); giải thích cơ chế Nginx Reverse Proxy xử lý mượt mà 3 SignalR WebSocket Hubs `/hubs/`. |

---

## 4.2. Phần Mở Đầu: Tuyên Ngôn Kiến Trúc DevOps Cấp Enterprise (2 phút)

**Người trình bày: Nguyễn Quang Thành (Team Leader)**

> *"Kính thưa quý Thầy Cô trong Hội đồng chấm tốt nghiệp!*  
> *Một hệ thống thi vấn đáp bằng AI (Oral Exam System) phục vụ kỳ thi thật và cấp bằng cử nhân đòi hỏi những tiêu chuẩn kỹ thuật khắt khe hơn rất nhiều so với các ứng dụng web thông thường. Chúng em không thể chấp nhận rủi ro hệ thống bị rớt kết nối WebSocket khi thí sinh đang nói, không thể chấp nhận cơ sở dữ liệu bị lộ cổng ra ngoài Internet, và càng không thể chấp nhận mã nguồn có lỗi tiềm ẩn gây crash phòng thi.*  
>  
> *Chính vì vậy, ngay từ ngày đầu tiên xây dựng dự án, nhóm FA26SE166 đã thiết lập một hệ thống **Hạ tầng CI/CD & Containerization chuẩn Enterprise**. Toàn bộ mã nguồn trước khi chạm đến môi trường thực tế đều phải đi qua **Cổng kiểm soát chất lượng tự động Shift-Left Quality Gate** — nơi mà quy ước commit được chuẩn hóa bằng máy, 542 bài unit tests phải đỗ trọn vẹn 100%, không cho phép tồn tại dù chỉ một cảnh báo compiler warning nhỏ nhất, và mọi dịch vụ đều được đóng gói trong container bảo mật non-root.*  
>  
> *Sau đây, nhóm chúng em xin phép được chứng minh thực tế năng lực vận hành của hệ thống qua 3 kịch bản demo trực tiếp!"*

---

## 4.3. Demo 1: Cơ Chế Commit Linter Chặn Đứng Commit Sai Quy Cách (3 phút)

**Người thực hiện & Thuyết minh: Lê Vũ Hoàng**

### Các bước thao tác trực tiếp trên màn hình:
1. **Bước 1: Giả lập một lập trình viên tạo commit vi phạm quy cách.**  
   Lê Vũ Hoàng mở terminal và thực hiện commit một thay đổi nhỏ nhưng đặt commit message tùy tiện:
   ```bash
   git commit -m "Update practice logic."
   ```
2. **Bước 2: Đẩy lên nhánh tính năng và mở Pull Request trên GitHub.**  
   Mở giao diện GitHub, tạo Pull Request gộp nhánh tính năng vào `develop`.
3. **Bước 3: Chỉ ra hành vi bảo vệ của GitHub Actions.**  
   - Sau 5 giây, GitHub Actions kích hoạt Job **`Commit Message Linter (Conventional Commits v1.0.0)`**.
   - Pipeline ngay lập tức chuyển sang màu **ĐỎ (Failed)**.
   - Bấm vào chi tiết log của `wagoid/commitlint-github-action@v6`, màn hình chỉ rõ 3 lỗi vi phạm:
     * ❌ `type-empty`: Thiếu tiền tố loại commit hợp lệ (`feat`, `fix`, `docs`,...).
     * ❌ `subject-case`: Chữ cái đầu dòng viết hoa ('U' trong 'Update').
     * ❌ `subject-full-stop`: Đặt dấu chấm (.) ở cuối dòng tiêu đề.
   - Nút **Merge pull request** bị khóa cứng màu xám (Blocked).

4. **Bước 4: Sửa lại commit message đúng chuẩn và xác thực mở khóa.**  
   Hoàng quay lại terminal sửa lại thông điệp bằng `git commit --amend`:
   ```bash
   git commit --amend -m "feat(practice): implement anti-consecutive difficulty logic"
   git push -f
   ```
   - Workflow Commitlint chạy lại và chuyển sang màu **XANH LỤC (Passed)** trong 12 giây!

**Lời bình thuyết minh của Hoàng:**  
> *"Thưa Thầy Cô, cơ chế Commitlint kết hợp với 9 Bounded Contexts của dự án (`practice`, `mock-exam`, `official-exam`, `rubric`, `auth`, `kiosk`, `db`, `api`, `storage`) đảm bảo toàn bộ lịch sử Git của nhóm luôn sạch sẽ, minh bạch và có khả năng truy vết lỗi lập tức nếu phát sinh sự cố trong tương lai."*

---

## 4.4. Demo 2: Tab GitHub Actions Với CI Quality Gate Song Song (4 phút)

**Người thực hiện: Nguyễn Trọng Tốt & Lê Vũ Hoàng**

### 1. Trình diễn Backend Quality Gate (.NET 8 Clean Architecture) — Nguyễn Trọng Tốt
Tốt mở tab **Actions** trên GitHub và bấm vào lần chạy thành công gần nhất của workflow `ci.yml`:
- **Chỉ số NuGet Cache:** Chỉ ra bước `Cache NuGet Packages` với cache key dựa trên hash của toàn bộ file `.csproj`. Thời gian khôi phục thư viện giảm từ 45 giây xuống còn **1.8 giây**.
- **Kỷ luật Zero Warning:** Mở chi tiết bước `dotnet build -warnaserror -nowarn:NU1900`:
  > *"Thưa Thầy Cô, dự án của chúng em áp dụng cờ `-warnaserror`. Trong C# 12 và .NET 8, bất kỳ biến nào có nguy cơ gây `NullReferenceException` (cảnh báo `CS8602`, `CS8618`) đều bị compiler coi là LỖI NGHIÊM TRỌNG và dừng quá trình build ngay lập tức. Toàn bộ 5 projects trong solution của chúng em đạt con số tuyệt đối: **0 Warning, 0 Error**."*
- **Kiểm thử tự động 542 Tests:** Mở bước `dotnet test`:
  > *"Trên màn hình là kết quả thực thi tự động của toàn bộ **542 / 542 Unit Tests** bao phủ các quy tắc nghiệp vụ khắt khe nhất: từ thuật toán chống lặp câu hỏi 3 lần liên tiếp trong MF-01, cơ chế trừ quota thi thử MF-02, ràng buộc barem điểm rubric bằng đúng 10.0đ trong MF-03, cho đến khóa điểm một chiều One-Way Lock MF-04. Tất cả đều đạt Exit Code 0."*
- **Quét an ninh Packages:** Mở bước `Scan Vulnerable NuGet Packages`: Chứng minh 0 thư viện bên thứ 3 nào có lỗ hổng bảo mật chưa được vá.

### 2. Trình diễn Frontend Quality Gate (React 19 & Vite) — Lê Vũ Hoàng
Hoàng chuyển sang kiểm tra Job `frontend-ci`:
- **Hiệu năng Oxlint:**
  > *"Thay vì dùng ESLint truyền thống mất hàng chục giây, chúng em tích hợp **Oxlint** viết bằng Rust. Toàn bộ mã nguồn TypeScript của giao diện Frontend được quét sạch trong vỏn vẹn **74 mili-giây**."*
- **Strict TypeScript Composite (`tsc -b`):** Chứng minh toàn bộ các component React 19 và các lời gọi API DTO đều đạt chuẩn kiểu tĩnh nghiêm ngặt, không sử dụng kiểu dữ liệu `any` vô căn cứ.
- **Vite Production Bundler:** Đóng gói tĩnh hoàn hảo vào thư mục `dist/` sẵn sàng phục vụ trên Nginx.

---

## 4.5. Demo 3: CD Pipeline, Đóng Gói Multi-Stage & Mạng Cách Ly (4 phút)

**Người thực hiện: Nguyễn Quang Thành & Phạm Nguyễn Đăng Hải**

### 1. Triển Khai CD Tự Động Qua GHCR & SSH VPS — Nguyễn Quang Thành
Thành chuyển sang workflow `cd.yml`:
- Mở quy trình đóng gói Multi-stage:
  > *"Trong `backend/Dockerfile`, chúng em sử dụng SDK .NET 8 để build nhưng runtime chỉ sử dụng `mcr.microsoft.com/dotnet/aspnet:8.0-alpine`. Kích thước image giảm từ **840MB** xuống chỉ còn **112MB**.*  
  > *Đặc biệt, container không chạy dưới quyền `root`. Chúng em khởi tạo riêng `appuser` với UID `10001` theo khuyến nghị của CIS Benchmark. Ngay cả khi container bị tấn công khai thác, kẻ tấn công cũng không thể leo thang đặc quyền để can thiệp vào máy chủ host."*
- Mở bước SSH Deploy qua `appleboy/ssh-action`:
  > *"Khi mã nguồn được merge vào `main`, GitHub Actions tự động đẩy image lên GitHub Container Registry (`ghcr.io`), sau đó kết nối SSH vào VPS, thực hiện lệnh `docker compose pull` và `up -d` để cập nhật dịch vụ ngầm mà không làm rớt các phiên thi đang diễn ra."*

### 2. Kiến Trúc Mạng Biệt Lập & Nginx Reverse Proxy — Phạm Nguyễn Đăng Hải
Hải mở giao diện dòng lệnh trên máy chủ hoặc mô hình topology:
- **Cô lập Database PostgreSQL 16:**
  > *"Kính thưa Thầy Cô, cơ sở dữ liệu lưu trữ **52 bảng 3NF** của đồ án hoàn toàn **không mở cổng 5432 ra Internet**. Cổng 5432 chỉ lắng nghe bên trong mạng bridge nội bộ `oralexam-network`. Hacker bên ngoài quét IP máy chủ sẽ hoàn toàn không thấy cổng cơ sở dữ liệu, loại bỏ 100% các cuộc tấn công brute-force mật khẩu từ Internet."*
- **Nginx Reverse Proxy & SignalR WebSocket:**
  > *"Nginx 1.27 đóng vai trò cổng chặn duy nhất ở Port 80. Khi sinh viên trả lời vấn đáp, Nginx định tuyến luồng `/hubs/practice` sang Kestrel Backend với cấu hình `Connection: Upgrade` và timeout kéo dài **300 giây (5 phút)**. Chúng em đã kiểm thử thực tế: sinh viên có thể trả lời liên tục mà không bao giờ bị ngắt kết nối WebSocket giữa chừng."*

---

## 4.6. Bộ Thẻ Phản Biện Các Câu Hỏi Hóc Búa Của Hội Đồng (Q&A Battlecard)

Dưới đây là 5 câu hỏi kỹ thuật chuyên sâu mà các Thầy Cô trong Hội đồng thường chất vấn và câu trả lời sắc bén chuẩn kỹ sư của nhóm:

### ❓ Câu hỏi 1: "Tại sao nhóm phải đặt Nginx làm Reverse Proxy phía trước mà không mở thẳng cổng Kestrel của .NET 8 ra ngoài Internet?"
> **Kỹ sư trả lời (Nguyễn Quang Thành):**  
> *"Dạ kính thưa Thầy Cô, việc đặt Nginx phía trước Kestrel mang lại 4 lợi ích sống còn cho môi trường Production:  
> 1. **Bảo mật & Ẩn danh kiến trúc (Defense in Depth):** Nginx che giấu hoàn toàn thông tin chi tiết về Kestrel và phiên bản .NET backend thông qua `server_tokens off;`, đồng thời gắn các Security Headers bắt buộc (`X-Frame-Options`, `X-Content-Type-Options`).  
> 2. **Hiệu năng phục vụ File tĩnh & Gzip:** Nginx phục vụ trực tiếp bundle React SPA (HTML, JS, CSS) với bộ đệm cache 1 năm (`immutable`) và nén gzip cấp độ 6. Kestrel không phải tốn tài nguyên CPU/RAM để phục vụ các file tĩnh này mà dồn 100% tài nguyên cho việc xử lý logic chấm thi và AI.  
> 3. **Single Origin & Tránh lỗi CORS:** Cả giao diện Frontend và API Backend đều phục vụ chung trên cùng một domain/origin (API nằm ở `/api/`, Hub nằm ở `/hubs/`). Điều này loại bỏ hoàn toàn các vấn đề phức tạp và lỗ hổng liên quan đến Cross-Origin Resource Sharing (CORS).  
> 4. **Quản lý quyền Micro (Permissions-Policy):** Nginx thiết lập rõ `Permissions-Policy: microphone=(self)` cho phép máy trạm gọi Web Speech API ghi âm vấn đáp an toàn."*

---

### ❓ Câu hỏi 2: "SignalR sử dụng kết nối WebSocket kéo dài. Nếu proxy qua Nginx, làm thế nào nhóm đảm bảo kết nối không bị đứt giữa chừng khi sinh viên đang trả lời bài thi?"
> **Kỹ sư trả lời (Phạm Nguyễn Đăng Hải & Nguyễn Quang Thành):**  
> *"Dạ thưa Thầy Cô, Nginx mặc định có `proxy_read_timeout` là 60 giây. Nếu sinh viên im lặng suy nghĩ hoặc câu trả lời kéo dài quá 60 giây mà không có dữ liệu trao đổi, Nginx mặc định sẽ tự động ngắt kết nối TCP và làm hỏng bài thi!  
> Để giải quyết triệt để vấn đề này, nhóm em đã cấu hình 3 tầng bảo vệ trong `nginx.conf`:  
> 1. Thiết lập `proxy_read_timeout 300s;` và `proxy_send_timeout 300s;` cho riêng khối `location /hubs/`, cho phép kết nối duy trì liên tục trong tối đa 5 phút.  
> 2. Sử dụng cấu trúc ánh xạ chuẩn RFC 6455: `map $http_upgrade $connection_upgrade { default upgrade; '' close; }` cùng với `proxy_set_header Upgrade $http_upgrade` và `proxy_set_header Connection $connection_upgrade` để đảm bảo cơ chế nâng cấp từ HTTP lên giao thức nhị phân WebSocket được giữ nguyên vẹn.  
> 3. Ở phía Backend .NET 8, SignalR Hub duy trì cơ chế `KeepAliveInterval = TimeSpan.FromSeconds(15)`. Mỗi 15 giây, một gói tin ping rỗng được gửi ngầm qua socket, đảm bảo Nginx luôn nhận biết kết nối đang hoạt động (Alive) và không bao giờ bị ngắt."*

---

### ❓ Câu hỏi 3: "Việc nhóm cấu hình `-warnaserror` trong pipeline CI có bị quá khắt khe không? Nếu một thành viên chỉ cần sửa giao diện hoặc thêm chú thích mà dính một cảnh báo nhỏ thì sao?"
> **Kỹ sư trả lời (Nguyễn Trọng Tốt):**  
> *"Dạ thưa Thầy Cô, đây là quyết định kiến trúc có chủ đích của nhóm em nhằm thực thi triết lý **Zero-Defect Delivery**.  
> Trong C# 12 và .NET 8 với tính năng `Nullable Reference Types` được kích hoạt, các cảnh báo như `CS8602` (Possible dereference of a null reference) hoặc `CS8618` (Non-nullable property uninitialized) chính là nguyên nhân hàng đầu dẫn đến lỗi crash hệ thống `NullReferenceException` ngoài môi trường thực tế.  
> Nếu chúng ta nhân nhượng cho phép 'chỉ 1 cảnh báo nhỏ', thì theo thời gian dự án sẽ tích tụ hàng trăm cảnh báo và không ai còn quan tâm sửa chúng nữa. Bằng cách khóa cứng `-warnaserror`, mọi lập trình viên đều có trách nhiệm kiểm tra null chặt chẽ bằng Guard Clauses trước khi gọi phương thức. Kết quả thực tế là toàn bộ 5 projects của backend hiện tại đạt con số **0 Error, 0 Warning** tuyệt đối."*

---

### ❓ Câu hỏi 4: "Cơ sở dữ liệu của nhóm lưu trữ câu hỏi thi và điểm số nhạy cảm. Nhóm bảo vệ PostgreSQL trong container như thế nào nếu máy chủ bị quét cổng?"
> **Kỹ sư trả lời (Phạm Nguyễn Đăng Hải):**  
> *"Dạ thưa Thầy Cô, trong tệp `docker-compose.prod.yml`, Thầy Cô có thể thấy service `postgres` hoàn toàn **không khai báo khối `ports:`** (không có cú pháp `5432:5432`).  
> Thay vào đó, service `postgres` chỉ nằm trong mạng nội bộ `networks: - oralexam-network` với driver là `bridge`.  
> Điều này có nghĩa là cổng 5432 chỉ lắng nghe trên giao diện mạng ảo của Docker. Kẻ tấn công quét IP public của máy chủ VPS từ Internet sẽ thấy cổng 5432 bị đóng hoàn toàn (Closed/Filtered). Chỉ có duy nhất container `backend` nằm chung trong mạng `oralexam-network` mới có thể phân giải DNS nội bộ `postgres` và kết nối vào CSDL thông qua mật khẩu entropy cao được cấp qua biến môi trường."*

---

### ❓ Câu hỏi 5: "Nếu một bản cập nhật mới trên nhánh `main` bị lỗi không khởi động được, pipeline CD của nhóm có làm sập toàn bộ hệ thống đang chạy không?"
> **Kỹ sư trả lời (Nguyễn Quang Thành):**  
> *"Dạ thưa Thầy Cô, hệ thống của nhóm em được bảo vệ bởi **cơ chế Healthcheck và Phụ thuộc 2 tầng**:  
> 1. Trong `docker-compose.prod.yml`, mỗi service đều có khối `healthcheck` riêng: `postgres` kiểm tra qua `pg_isready`, `backend` kiểm tra qua `/health`, và `frontend` kiểm tra qua HTTP 200 trang chủ. Service `backend` khai báo `depends_on: postgres: condition: service_healthy`.  
> 2. Khi chạy lệnh `docker compose up -d --remove-orphans`, Docker Compose áp dụng cơ chế khởi động song song: container cũ vẫn tiếp tục tiếp nhận traffic cho đến khi container mới khởi động thành công và vượt qua kiểm tra Healthcheck ban đầu (`start-period`).  
> 3. Nếu container mới bị lỗi (ví dụ không kết nối được database và bị crash), Docker Compose sẽ đánh dấu trạng thái `unhealthy` và pipeline CD của GitHub Actions (`appleboy/ssh-action`) sẽ phát hiện Exit Code khác 0 để gửi cảnh báo thất bại. Nhóm em có sẵn quy trình rollback bằng lệnh `docker compose rollback` hoặc kích hoạt lại image tag ổn định trước đó (`${{ github.sha }}`) chỉ trong 10 giây!"*

---

## TỔNG KẾT & CHỈ SỐ NGHIỆM THU ĐẠT ĐƯỢC

Toàn bộ hạ tầng CI/CD & DevOps của dự án **LLM Oral Exam System (FA26SE166)** đã được chuẩn hóa và sẵn sàng 100% cho ngày bảo vệ chính thức trước Hội đồng chấm tốt nghiệp Đại học FPT:

- ✅ **3 Jobs CI Quality Gate:** Backend (.NET 8, 542 unit tests đỗ 100%, 0 warning), Frontend (Node 22, Oxlint 74ms, `tsc -b` 0 lỗi, Vite bundle), Commitlint (Conventional Commits v1.0.0).
- ✅ **CD Pipeline Tự Động:** Đóng gói Multi-stage Docker Alpine siêu nhẹ, lưu trữ GHCR (`ghcr.io`), tự động hóa triển khai SSH VPS với `appleboy/ssh-action`.
- ✅ **Bảo Mật Container CIS:** Chạy non-root user `appuser` (UID 10001), cô lập mạng nội bộ `oralexam-network`, che giấu hoàn toàn cổng 5432 của PostgreSQL.
- ✅ **Nginx Reverse Proxy Thông Minh:** Hỗ trợ SPA routing fallback, giải quyết triệt để WebSocket SignalR timeout 300s cho kỳ thi vấn đáp, tích hợp đầy đủ Security Headers.
- ✅ **Cẩm Nang & Kịch Bản Bảo Vệ Hoàn Chỉnh:** Hướng dẫn chi tiết 11 GitHub Secrets, hướng dẫn chạy thử nghiệm `act` cục bộ, phân vai 4 kỹ sư và bộ thẻ phản biện 5 câu hỏi xuất sắc trước Hội đồng.

---

## PHẦN 5: CẤU HÌNH GOOGLE SIGN-IN & AUTHORIZED ORIGINS (LOCAL & VPS PRODUCTION)

> *(Hợp nhất trọn vẹn từ `GOOGLE_SIGN_IN_PRODUCTION_SETUP.md` vào Cẩm nang DevOps & Production SSOT).*

> **Mã đề tài:** Đồ Án Tốt Nghiệp SEP490 (FA26SE166) — Đại học FPT TP.HCM  
> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm (LLM Oral Exam System)  
> **Môi trường:** Local Dev (`http://localhost:3000`, `http://localhost:5173`) & VPS Production (`https://oralexam.io.vn` — IP: `103.90.226.9`)  
> **Tài liệu tham chiếu:** [MASTER_ARCHITECTURE.md](../01_architecture/MASTER_ARCHITECTURE.md) · [TECHNICAL_DESIGN_PROPOSAL_R1_R8.md](../01_architecture/TECHNICAL_DESIGN_PROPOSAL_R1_R8.md)  
> **Quy chuẩn an ninh:** Google Identity Services (GIS) — RFC 6749 OAuth 2.0 Client Security  
> *(Tài liệu hợp nhất duy nhất — đã gộp `GOOGLE_SIGNIN_ORIGIN_SETUP.md` vào tệp này để loại bỏ trùng lặp).*

---

### 1. Mục Đích & Chính Sách Xác Thực Kép (Dual Auth)

Hệ thống Oral Exam hỗ trợ cơ chế Xác Thực Kép (**Dual Auth**):
1. **Google OAuth 2.0 / GIS** (`POST /api/v1/auth/google-challenge` $\to$ `POST /api/v1/auth/google-login`):
   - Theo quyết định chính sách **R2 (`AZ-C04`)**, cấu hình `Authentication:GoogleAllowedDomains` mặc định để trống/không giới hạn tên miền (hỗ trợ cả email `@fpt.edu.vn`, `@fe.edu.vn` và Gmail cá nhân đã xác thực).
   - Tài khoản Google hợp lệ chưa có trong CSDL sẽ tự động khởi tạo vai trò `student` (`isActive = true`, `mustChangePassword = false`) và **không tự ghi danh lớp**; quyền truy cập học phần (`MF-01` / `MF-02` / `MF-05`) bắt buộc đi qua ghi danh `class_enrollments` (**Enrollment Gate `HTTP 403`**).
   - Tài khoản giảng viên/cán bộ đã cấp sẵn trong CSDL giữ nguyên vai trò DB khi đăng nhập Google.
2. **Tài khoản Nhà trường cấp** (`POST /api/v1/auth/password-login`, băm `PBKDF2-SHA256`):
   - Dành cho cán bộ, khảo thí, giám thị, admin và sinh viên dự phòng (kèm cờ bắt buộc đổi mật khẩu lần đầu `mustChangePassword = true` qua `POST /api/v1/auth/change-password`).
   - Áp dụng chính sách **No-SMTP R2 (`AZ-N18`)**: không gửi email ngoài hay self-service `forgot-password`; cấp lại mật khẩu tạm qua Admin `POST /api/v1/admin/users/{id}/reset-password` (`mustChangePassword = true`, tăng ngay `users.auth_version`).

Khi chạy trên trình duyệt, thư viện **Google Identity Services** (`https://accounts.google.com/gsi/client`) trích xuất `window.location.origin` và đối chiếu với danh sách **Authorized JavaScript origins** trên Google Cloud Console. Nếu origin chưa được cấp phép, Google chặn render nút Google Sign-In và chỉ ghi log nội bộ:

```text
[GSI_LOGGER]: The given origin is not allowed for the given client ID.
```

---

### 2. Bảng Thông Số Cấu Hình Chuẩn (Local Dev & VPS Production)

| Tham Số | Giá Trị Môi Trường Production | Giá Trị Môi Trường Local Dev | Ghi Chú |
| :--- | :--- | :--- | :--- |
| **Google Cloud Project** | `oralexam-fa26se166` *(hoặc Project chứa OAuth Client ID)* | Dùng chung Project | Chọn đúng Project quản trị của đồ án |
| **Client Type** | `Web application` | `Web application` | Loại ứng dụng Web |
| **OAuth 2.0 Client ID** | `GOOGLE_OAUTH_CLIENT_ID` (BE)<br>`VITE_GOOGLE_CLIENT_ID` (FE) | Khớp cùng Client ID trong `.env` local | Định dạng `*.apps.googleusercontent.com` |
| **Authorized JavaScript origins** | `https://oralexam.io.vn`<br>`https://www.oralexam.io.vn` | `http://localhost:3000`<br>`http://localhost:5173`<br>`http://localhost` | **KHÔNG** dấu `/` cuối, **KHÔNG** subpath |
| **Authorized redirect URIs** | `https://oralexam.io.vn`<br>`https://oralexam.io.vn/login` | `http://localhost:3000`<br>`http://localhost:5173` | Dành cho luồng callback nếu cần |

> [!WARNING]
> **Lưu ý cấu hình Backend (`Authentication:GoogleAllowedDomains` — R2):** Mặc định bỏ trống / không khai báo biến môi trường để cho phép tài khoản Google hợp lệ tự tạo `student`. **Tuyệt đối không** gán `Authentication__GoogleAllowedDomains__0=""` vì phần tử rỗng sẽ khiến `GoogleIdTokenValidator.cs` từ chối mọi lượt đăng nhập Google. Chỉ khai báo danh sách tên miền nếu có chủ trương thu hẹp phạm vi về sau.

---

### 3. Quy Trình Cấu Hình Chi Tiết Trên Google Cloud Console

#### Bước 1: Truy cập trang quản trị Google Cloud Credentials
1. Mở trình duyệt và truy cập: **[Google Cloud Console — APIs & Services — Credentials](https://console.cloud.google.com/apis/credentials)**.
2. Đăng nhập bằng tài khoản Google nắm quyền Owner / Editor của dự án Capstone FA26SE166.
3. Tại thanh chọn dự án trên cùng (**Select a project**), chọn đúng Project của hệ thống (ví dụ: `Oral Examination System`).

#### Bước 2: Định vị OAuth 2.0 Client ID cho Web Application
1. Vào **APIs & Services** $\rightarrow$ **Credentials** $\rightarrow$ bảng **OAuth 2.0 Client IDs**.
2. Chọn Client ID loại **Web application** khớp với `GOOGLE_OAUTH_CLIENT_ID` (BE) và `VITE_GOOGLE_CLIENT_ID` (FE).

#### Bước 3: Khai báo Authorized JavaScript origins
1. Cuộn xuống mục **Authorized JavaScript origins** $\rightarrow$ bấm **+ ADD URI**.
2. Thêm đầy đủ các origin **Production**:
   ```text
   https://oralexam.io.vn
   https://www.oralexam.io.vn
   ```
3. Giữ nguyên đầy đủ các origin **Local Development** để cả 4 thành viên debug cục bộ:
   ```text
   http://localhost:3000
   http://localhost:5173
   http://localhost
   ```
4. **Quy tắc cú pháp bắt buộc của Google:**
   - **CẤM** đặt dấu gạch chéo `/` ở cuối (`https://oralexam.io.vn/` là **SAI**).
   - **CẤM** chứa subpath (`/login`, `/auth`...) trong mục JavaScript origins.
   - **CẤM** dùng `http://` cho tên miền production public (`http://oralexam.io.vn` là **SAI**).

#### Bước 4: Khai báo Authorized redirect URIs
1. Cuộn xuống mục **Authorized redirect URIs** $\rightarrow$ bấm **+ ADD URI** và thêm:
   ```text
   https://oralexam.io.vn
   https://oralexam.io.vn/login
   http://localhost:3000
   http://localhost:5173
   ```

#### Bước 5: Lưu thay đổi
1. Cuộn xuống cuối trang và bấm **SAVE**.
2. Chờ xác nhận `Credentials updated`.

---

### 4. Thời Gian Truyền Bá (Propagation Delay), Cache & Nginx Headers

1. **Độ trễ truyền bá của Google:** Sau khi bấm **SAVE**, Google cần từ **5 đến 10 phút** (giờ cao điểm có thể tới 30–60 phút) để đồng bộ OAuth Client ID tới toàn bộ edge servers toàn cầu.
2. **Làm mới bộ nhớ đệm trình duyệt:** Kiểm tra bằng cửa sổ ẩn danh (**`Ctrl + Shift + N`**) hoặc tải lại xóa cache cứng (**`Ctrl + F5`**).
3. **Security & Referrer Headers trên Nginx VPS (`05_Source_Code/frontend/nginx.prod.conf`):**
   Đảm bảo reverse proxy trên VPS luôn gửi đúng `Referrer-Policy` để trình duyệt truyền nguyên vẹn `origin` (`https://oralexam.io.vn`) trong handshake GIS:
   ```nginx
   # Security Headers cho Google Identity Services & SPA
   add_header Referrer-Policy "strict-origin-when-cross-origin" always;
   add_header X-Content-Type-Options "nosniff" always;
   add_header X-Frame-Options "SAMEORIGIN" always;
   ```

---

### 5. Cơ Chế Tự Phục Hồi Khi GSI Gặp Sự Cố (`LoginPage.tsx` Resilience Watchdog)

Tại `05_Source_Code/frontend/src/pages/auth/LoginPage.tsx`, Frontend tích hợp cơ chế dự phòng đa tầng đảm bảo Zero-Disruption khi origin chưa đồng bộ hoặc mạng phòng thi chặn script Google:

1. **Hàm `safeSerialize` chống lỗi Circular JSON:** Tuần tự hóa an toàn khi chặn log `console.error` / `console.warn`, loại bỏ rủi ro `TypeError: Converting circular structure to JSON` từ browser extensions.
2. **Bộ lọc `[GSI_LOGGER]` không phân biệt hoa thường:** Phát hiện các thông điệp `[gsi_logger]`, `origin is not allowed`, `not allowed for the given client id` để chuyển sang trạng thái dự phòng (`googleOriginError = true`).
3. **Bắt lỗi nạp script (`script.onerror`):** Kích hoạt fallback ngay nếu adblocker, tường lửa hoặc mạng nội bộ chặn tải `accounts.google.com/gsi/client`.
4. **Watchdog DOM Timeout:** Nếu sau ngưỡng chờ khởi tạo mà container nút Google Sign-In vẫn rỗng (`childElementCount === 0`), hiển thị banner hổ phách (amber alert) hướng dẫn chuyển sang Form tài khoản Nhà trường cấp.
5. **Đăng nhập dự phòng không gián đoạn:** Form `username` / `password` (`POST /api/v1/auth/password-login`) luôn sẵn sàng 100% cho cả 6 vai trò RBAC.

---

### 6. Danh Mục Kiểm Tra Xác Nhận (Verification Checklist)

| STT | Hạng Mục Kiểm Tra | Hành Động | Kết Quả Đạt Chuẩn |
| :---: | :--- | :--- | :--- |
| 1 | **Origins Production** | Thêm `https://oralexam.io.vn` & `https://www.oralexam.io.vn` vào Authorized JavaScript origins | Google Cloud Console lưu thành công |
| 2 | **Origins Local Dev** | Giữ nguyên `http://localhost:3000`, `http://localhost:5173`, `http://localhost` | Dev cục bộ & công cụ `google-id-token.html` hoạt động bình thường |
| 3 | **Redirect URIs** | Khai báo `https://oralexam.io.vn`, `https://oralexam.io.vn/login` cùng URI local | Google Cloud Console lưu thành công |
| 4 | **Nginx Headers** | Kiểm tra `Referrer-Policy: strict-origin-when-cross-origin` trong `nginx.prod.conf` | Header có mặt trong response HTTPS |
| 5 | **Kiểm thử Ẩn danh** | Đợi 5–10 phút, mở ẩn danh truy cập `https://oralexam.io.vn/login` | Nút Google Sign-In hiển thị bình thường, 0 lỗi `[GSI_LOGGER]` |
| 6 | **Kiểm thử Đăng nhập Google** | Đăng nhập bằng tài khoản Google hợp lệ (mới $\to$ tự tạo `student`, kiểm soát lớp qua `class_enrollments`) | `POST /api/v1/auth/google-login` trả `200 OK`, điều hướng đúng Dashboard theo Role |
| 7 | **Kiểm thử Dự phòng** | Đăng nhập bằng Form tài khoản trường cấp (`POST /api/v1/auth/password-login`) | Trả `200 OK`, xử lý đúng `mustChangePassword` nếu bật |

---

## PHẦN 6: TELEMETRY BỘ NHỚ VPS & TỐI ƯU HÓA RUNTIME 120 SINH VIÊN

> *(Hợp nhất trọn vẹn từ `VPS_MEMORY_TELEMETRY_AND_OPTIMIZATION_ADVISORY.md` vào Cẩm nang DevOps & Production SSOT).*

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm (LLM Oral Exam System)  
> **Mã đề tài:** FA26SE166 — Học kỳ Fall 2026 (FA26) — Đại học FPT TP.HCM  
> **Máy chủ mục tiêu:** Vietnix `VPS NVME LINUX 3` | **Địa chỉ IP:** `103.90.226.9` | **Tên miền:** `https://oralexam.io.vn`  
> **Cấu hình máy chủ:** Ubuntu 24.04 LTS x64 · 4 vCPUs AMD EPYC · 6.0 GiB Physical RAM · 4.0 GiB Swap (`/swapfile`) · 50 GiB NVMe SSD  
> **Đối tượng áp dụng:** Kỹ sư DevOps, Trưởng nhóm Hạ tầng, Kỹ sư Backend & Giám sát Hệ thống  
> **Mức độ khẩn cấp & Tác động:** Technical Advisory / P2 Optimization (Hoàn toàn an toàn, không có nguy cơ OOM)

---

### 📑 MỤC LỤC TỔNG QUAN

1. [TÓM TẮT ĐIỀU HÀNH (EXECUTIVE SUMMARY)](#1-tóm-tắt-điều-hành-executive-summary)
2. [PHẦN 1: PHÂN TÍCH KỸ THUẬT VI PHÂN BỘ NHỚ & BẢN CHẤT LINUX PAGE CACHE](#phần-1-phân-tích-kỹ-thuật-vi-phân-bộ-nhớ--bản-chất-linux-page-cache)
   - 1.1. [Cơ Chế Đo Lường Của Hypervisor (Virtualizor / KVM / QEMU) Và Sai Số Đo Đạc](#11-cơ-chế-đo-lường-của-hypervisor-virtualizor--kvm--qemu-và-sai-số-đo-đạc)
   - 1.2. [Phân Biệt Rạch Ròi: Process RSS vs Anonymous Memory vs Linux Page Cache](#12-phân-biệt-rạch-ròi-process-rss-vs-anonymous-memory-vs-linux-page-cache)
   - 1.3. [Dấu Vết Chuỗi Thao Tác Docker Build Cục Bộ (`npm ci`, `dotnet publish`, `overlay2`)](#13-dấu-vết-chuỗi-thao-tác-docker-build-cục-bộ-npm-ci-dotnet-publish-overlay2)
   - 1.4. [Đánh Giá Nguy Cơ Out-Of-Memory (OOM Killer) & Container Eviction](#14-đánh-giá-nguy-cơ-out-of-memory-oom-killer--container-eviction)
3. [PHẦN 2: BỘ LỆNH CHẨN ĐOÁN & TELEMETRY KHÔNG GÂY HẠI (NON-DESTRUCTIVE SSH SUITE)](#phần-2-bộ-lệnh-chẩn-đoán--telemetry-không-gây-hại-non-destructive-ssh-suite)
   - 2.1. [Chẩn Đoán Bộ Nhớ Kernel Tầng Host (`free -h`, `/proc/meminfo`)](#21-chẩn-đoán-bộ-nhớ-kernel-tầng-host-free--h-procmeminfo)
   - 2.2. [Giám Sát Process RSS & Container Cgroup v2 (`ps aux`, `docker stats`)](#22-giám-sát-process-rss--container-cgroup-v2-ps-aux-docker-stats)
   - 2.3. [Phân Tích Hoạt Động Tráo Trang & Trạng Thái Swap (`swapon`, `vmstat`)](#23-phân-tích-hoạt-động-tráo-trang--trạng-thái-swap-swapon-vmstat)
   - 2.4. [Đo Đạc Dung Lượng Docker Build Cache & Dangling Images (`docker system df`)](#24-đo-đạc-dung-lượng-docker-build-cache--dangling-images-docker-system-df)
4. [PHẦN 3: ĐẶC TẢ TỐI ƯU HÓA TÀI NGUYÊN CONTAINER & RUNTIME CHO 120 SINH VIÊN](#phần-3-đặc-tả-tối-ưu-hóa-tài-nguyên-container--runtime-cho-120-sinh-viên)
   - 3.1. [Ma Trận Phân Bổ Ngân Sách Bộ Nhớ (Memory Budget Allocation Matrix)](#31-ma-trận-phân-bổ-ngân-sách-bộ-nhớ-memory-budget-allocation-matrix)
   - 3.2. [Cấu Hình Garbage Collector Cho .NET 8 Web API (ServerGC vs WorkstationGC)](#32-cấu-hình-garbage-collector-cho-net-8-web-api-servergc-vs-workstationgc)
   - 3.3. [Tinh Chỉnh Tham Số Bộ Nhớ & Hiệu Năng Cho PostgreSQL 16](#33-tinh-chỉnh-tham-số-bộ-nhớ--hiệu-năng-cho-postgresql-16)
   - 3.4. [Quy Trình Dọn Dẹp Cache & Cảnh Báo An Toàn Tuyệt Đối (Zero-Data-Loss)](#34-quy-trình-dọn-dẹp-cache--cảnh-báo-an-toàn-tuyệt-đối-zero-data-loss)
5. [PHẦN 4: HƯỚNG DẪN TRIỂN KHAI VÀ ÁP DỤNG THỰC TẾ](#phần-4-hướng-dẫn-triển-khai-và-áp-dụng-thực-tế)

---

## 1. TÓM TẮT ĐIỀU HÀNH (EXECUTIVE SUMMARY)

#### Bối cảnh hiện trường:
Trên cổng quản trị Virtualizor của nhà cung cấp máy chủ Vietnix đối với VPS `103.90.226.9` (tên miền production `https://oralexam.io.vn`), hệ thống ghi nhận thông số giám sát tài nguyên bộ nhớ ở mức báo động màu đỏ:
$$\mathbf{4.95\text{ GiB} / 6.00\text{ GiB} \quad (82.5\%)}$$

Hiện tượng này dễ khiến kỹ sư vận hành và ban quản trị hiểu lầm rằng 3 container dịch vụ (`oralexam-postgres`, `oralexam-api`, `oralexam-frontend`) đang tiêu thụ ngốn cạn kiệt RAM và hệ thống đang cận kề ngưỡng sập do tràn bộ nhớ (Out-Of-Memory - OOM).

#### Kết luận kỹ thuật độc lập (First-Principles Verdict):
1. **[HOÀN TOÀN AN TOÀN — KHÔNG CÓ NGUY CƠ OOM]:** Trạng thái hiện tại của VPS hoàn toàn lành mạnh. Hệ thống không hề gặp rò rỉ bộ nhớ (memory leak) và không đối mặt với bất kỳ nguy cơ kích hoạt Linux OOM Killer hay trục xuất container nào.
2. **Bản chất của con số 4.95 GiB:** Hơn **3.5 GiB** trong tổng số 4.95 GiB hiển thị thực chất là **Linux Page Cache (`buff/cache`)**, bao gồm `Cached`, `Buffers` và `SReclaimable`. Tổng bộ nhớ thực tế (Resident Set Size - RSS / Anonymous Memory) mà toàn bộ các tiến trình hệ điều hành và 3 container Docker đang thực sự nắm giữ chỉ dao động trong khoảng **1.0 GiB đến 1.4 GiB**.
3. **Nguyên nhân tích tụ Page Cache:** Hoạt động thực thi lệnh `docker compose ... up -d --build` trực tiếp trên VPS gần đây đã kích hoạt hàng loạt tác vụ I/O đĩa khổng lồ: giải nén hàng ngàn gói npm (`npm ci`), tải và biên dịch hàng trăm thư viện NuGet/assemblies (`dotnet publish`), và giải nén các lớp Docker image (Docker layer extraction) qua driver `overlay2`. Theo triết lý bất biến của Linux Kernel: *"A free page of memory is a wasted page of memory"*, nhân Linux chủ động giữ lại toàn bộ các trang dữ liệu này trên RAM để tăng tốc I/O.
4. **Cơ chế thu hồi tức thì:** Khi các tiến trình ứng dụng cần thêm RAM, nhân Linux sẽ tự động thu hồi (evict/reclaim) các trang Page Cache này trong thời gian **vài micro giây (sub-microsecond)** mà hoàn toàn không gây gián đoạn hay ảnh hưởng tới ứng dụng. Đồng thời, máy chủ đã được thiết lập sẵn **4.0 GiB Swap (`/swapfile`)**, tạo ra tấm lá chắn bảo vệ hai lớp chống sập nguồn tuyệt đối.

---

## PHẦN 1: PHÂN TÍCH KỸ THUẬT VI PHÂN BỘ NHỚ & BẢN CHẤT LINUX PAGE CACHE

### 1.1. Cơ Chế Đo Lường Của Hypervisor (Virtualizor / KVM / QEMU) Và Sai Số Đo Đạc

Hạ tầng VPS của Vietnix vận hành trên nền tảng ảo hóa **KVM (Kernel-based Virtual Machine)** kết hợp trình quản lý ảo hóa **QEMU** và bảng điều khiển **Virtualizor**. Để hiển thị thanh phần trăm RAM trên web portal, Virtualizor thu thập số liệu qua một trong hai cơ chế sau:

```mermaid
flowchart TD
    subgraph Host_Node [Máy Chủ Vật Lý Host Node - KVM/QEMU]
        H1[QEMU Process: qemu-system-x86_64]
        H2[Host Kernel cgroup / KVM Memory Slot]
        H3[Virtualizor Monitoring Daemon]
        H1 --> H2
        H2 --> H3
    end

    subgraph Guest_VPS [Máy Chủ Ảo Guest VPS - 103.90.226.9]
        G1[Linux Kernel 6.8+ Ubuntu 24.04]
        G2[Process RSS: 1.2 GiB]
        G3[Linux Page Cache: 3.75 GiB]
        G4[MemFree: 1.05 GiB]
        G1 --> G2
        G1 --> G3
        G1 --> G4
    end

    H3 -.->|Truy vấn trực tiếp không qua Guest Agent| M1["Công thức Ngây Thơ (Naive):<br/>Used = Total - Free<br/>= 6.0 - 1.05 = 4.95 GiB (82.5%)<br/>🔴 BÁO ĐỘNG ẢO"]
    G1 -.->|Chỉ số Thực Tế qua MemAvailable| M2["Chỉ số Thật (Linux MemAvailable):<br/>Available = Free + Reclaimable Cache - Watermarks<br/>= 1.05 + 3.65 - 0.1 = 4.60 GiB (76.7% Khả Dụng)<br/>🟢 HOÀN TOÀN KHỎE MẠNH"]
```

#### Chi tiết kỹ thuật về cơ chế lấy mẫu:
1. **Góc nhìn Host-Level (Host Memory Accounting):** Khi máy ảo Guest (VPS) đọc hoặc ghi dữ liệu lên đĩa, nhân Linux bên trong máy ảo yêu cầu các trang nhớ vật lý từ hypervisor. QEMU cấp phát các trang này thông qua lời gọi hàm `mmap()` trên host. Sau khi tác vụ I/O hoàn tất, Guest giữ các trang này làm Page Cache. Vì driver VirtIO Balloon (`virtio_balloon`) không kích hoạt co giãn chủ động (deflation/inflation) khi chưa có áp lực thiếu RAM ở host node, KVM Host vẫn ghi nhận rằng các trang này đã được Guest "chạm vào" (dirty/allocated).
2. **Công thức tính toán giản lược của Virtualizor:** Cổng web portal sử dụng công thức kế thừa từ lệnh `free` cổ điển:
   $$\text{Used} = \text{MemTotal} - \text{MemFree}$$
3. **Lỗ hổng logic của phép đo:**
   - Trong Linux, `MemFree` chỉ đại diện cho các trang bộ nhớ vật lý **hoàn toàn trống rỗng** (chưa từng ghi dữ liệu hoặc đã bị zeroed out).
   - Linux không bao giờ để RAM rảnh rỗi. Mọi byte RAM chưa dùng đến đều được nhân Linux phân bổ tự động làm **Page Cache** và **Dentry/Inode Cache** để tăng tốc độ phản hồi hệ thống tệp.
   - Khi Virtualizor lấy `MemTotal - MemFree`, nó đã **đánh đồng toàn bộ Page Cache (vốn là bộ nhớ đệm có thể tái sử dụng ngay lập tức) với bộ nhớ tiến trình không thể giải phóng**. Do đó, chỉ số 4.95 GiB phản ánh tổng của `Process RSS + Page Cache`, chứ không phải dung lượng RAM bị chiếm giữ cố định.

---

### 1.2. Phân Biệt Rạch Ròi: Process RSS vs Anonymous Memory vs Linux Page Cache

Để chẩn đoán chính xác tình trạng bộ nhớ, bắt buộc phải mổ xẻ cấu trúc `/proc/meminfo` của nhân Linux thành 3 nhóm thuộc tính riêng biệt:

| Phân Loại Bộ Nhớ | Thuộc Tính Kernel (`/proc/meminfo`) | Bản Chất Kỹ Thuật | Khả Năng Thu Hồi Khi Cần (Reclaimability) |
| :--- | :--- | :--- | :--- |
| **Anonymous Memory (Anon RSS)** | `Active(anon)`, `Inactive(anon)` | Bộ nhớ được cấp phát qua `malloc()`, `brk()`, `mmap(MAP_ANONYMOUS)`. Dùng cho Stack, Heap, runtime objects của tiến trình .NET, bộ đệm kết nối PostgreSQL. Không gắn liền với tệp nào trên đĩa. | **KHÔNG THỂ THU HỒI TỰ DO**. Chỉ có thể giải phóng bằng cách hủy tiến trình hoặc đẩy ra đĩa thông qua cơ chế tráo trang (`/swapfile`). |
| **File-backed Page Cache** | `Active(file)`, `Inactive(file)`, `Cached`, `Buffers` | Bộ nhớ đệm lưu nội dung tệp tin đọc/ghi từ đĩa NVMe SSD. Bao gồm mã nhị phân thư viện (`.so`, `.dll`), tệp cấu hình, Docker image layers, gói mã nguồn. | **THU HỒI TỨC THÌ (SUB-MICROSECOND)**. Nhân Linux chỉ cần hủy bảng trang (page table mapping) đối với các trang sạch (clean pages) mà không cần ghi xuống đĩa. |
| **Slab Reclaimable** | `SReclaimable` | Cấu trúc dữ liệu nội bộ của kernel VFS lưu thông tin siêu dữ liệu tệp: thư mục (`dentry cache`) và chỉ mục tệp (`inode cache`). | **CÓ THỂ THU HỒI DỄ DÀNG**. Kernel gọi hàm `shrink_slab()` để thu dọn khi phát hiện áp lực bộ nhớ. |
| **Chỉ Số Vàng: MemAvailable** | `MemAvailable` | Chỉ số chuẩn mực do nhân Linux cung cấp (từ Kernel 3.14+). Tính toán chính xác lượng RAM có thể cấp phát ngay lập tức cho ứng dụng mới mà **không gây tráo trang (swapping)**. | $\text{MemAvailable} \approx \text{MemFree} + \text{Page Cache} + \text{SReclaimable} - \text{Watermarks}$ |

#### Cơ chế hoạt động của kswapd và Direct Reclaim:
Nhân Linux quản lý bộ nhớ thông qua 3 ngưỡng (Watermarks): `min`, `low`, và `high`:
1. Khi bộ nhớ khả dụng cao hơn ngưỡng `low`, tiến trình cấp phát RAM bình thường.
2. Khi bộ nhớ khả dụng tụt xuống dưới ngưỡng `low`, tiến trình nền của nhân `kswapd` được đánh thức. `kswapd` quét qua danh sách `Inactive(file)` và âm thầm giải phóng các trang Page Cache sạch để đưa mức RAM trống trở lại ngưỡng `high`. Toàn bộ quá trình này diễn ra hoàn toàn vô hình, không gây bất kỳ độ trễ nào cho ứng dụng.
3. Chỉ khi tốc độ cấp phát của ứng dụng vượt quá khả năng dọn dẹp của `kswapd` và chạm ngưỡng `min`, cơ chế `Direct Reclaim` mới kích hoạt (tiến trình cấp phát phải tự dừng lại để giải phóng RAM). Nếu Direct Reclaim thất bại và Swap đầy, OOM Killer mới xuất hiện.

---

### 1.3. Dấu Vết Chuỗi Thao Tác Docker Build Cục Bộ (`npm ci`, `dotnet publish`, `overlay2`)

Con số 4.95 GiB xuất hiện ngay sau khi kỹ sư thực thi quy trình xây dựng image và triển khai production trực tiếp trên VPS (`docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build`). Chuỗi sự kiện I/O dồn dập đã nạp đầy Page Cache như sau:

```mermaid
sequenceDiagram
    autonumber
    participant DevOps as Kỹ Sư Triển Khai
    participant Docker as Docker BuildKit Engine
    participant VFS as Linux VFS & Page Cache
    participant NVMe as Ổ Cứng NVMe SSD

    DevOps->>Docker: docker compose up -d --build
    Note over Docker,VFS: Giai đoạn 1: Frontend Build (Node.js 22 Alpine)
    Docker->>VFS: npm ci (Đọc/ghi >30.000 files trong node_modules)
    VFS->>NVMe: Lưu tệp tin xuống đĩa NVMe
    VFS-->>VFS: Giữ lại toàn bộ 30.000 files trong Inactive(file) Cache (~1.2 GiB)
    Docker->>VFS: npm run build (Vite biên dịch và xuất /app/dist)
    
    Note over Docker,VFS: Giai đoạn 2: Backend Build (.NET 8 SDK Alpine)
    Docker->>VFS: dotnet restore (Giải nén hàng trăm gói NuGet .nupkg)
    VFS-->>VFS: Giữ lại DLLs/metadata trong Inactive(file) Cache (~1.1 GiB)
    Docker->>VFS: dotnet publish -c Release (Biên dịch IL assemblies, PDB files)
    
    Note over Docker,VFS: Giai đoạn 3: Docker Storage Driver (overlay2)
    Docker->>VFS: Bung các lớp image: dotnet/sdk, node:22, postgres:16, nginx:1.27
    VFS-->>VFS: Giữ lại toàn bộ các layers un-tar trong Page Cache (~1.3 GiB)
    
    Note over VFS: Tổng Page Cache tích tụ: ~3.6 GiB<br/>Linux KHÔNG xóa vì RAM vẫn chưa bị đòi hỏi bởi tác vụ khác!
```

**Bằng chứng khoa học:** Linux không chủ động giải phóng Page Cache sau khi một tiến trình (như `npm` hay `dotnet`) kết thúc. Nhân Linux giữ lại các trang này trong bộ nhớ để phòng trường hợp cùng các tệp đó lại được đọc lần nữa (ví dụ: chạy lại build hoặc phân tích log). Do đó, thanh RAM trên Virtualizor neo ở mức 4.95 GiB là kết quả hoàn toàn tự nhiên và đúng đắn của một hệ điều hành Unix-like hoạt động hiệu quả.

---

### 1.4. Đánh Giá Nguy Cơ Out-Of-Memory (OOM Killer) & Container Eviction

Dựa trên cấu trúc phân bổ bộ nhớ thực tế, chúng tôi thiết lập bảng đánh giá mức độ rủi ro đối với 4 kịch bản sập nguồn phổ biến:

| Kịch Bản Rủi Ro | Xác Suất | Mức Độ Nghiêm Trọng | Cơ Chế Phòng Vệ Của Hệ Thống Hiện Tại |
| :--- | :---: | :---: | :--- |
| **Linux Kernel OOM Killer** | **0%** | Nghiêm Trọng | Kernel có sẵn hơn **3.6 GiB Page Cache sạch** có thể drop ngay lập tức. Ngoài ra, máy chủ sở hữu **4.0 GiB Swap (`/swapfile`)** đang sẵn sàng tiếp nhận các trang anonymous lạnh. OOM Killer không thể bị kích hoạt trong điều kiện này. |
| **Docker Container Eviction** | **0%** | Trung Bình | Trước thời điểm áp dụng bản vá cấu hình, các container không bị gán cứng giới hạn cgroup `mem_limit`, do đó Docker daemon không thể đưa ra phán quyết trục xuất (evict) container. Khi áp dụng bản vá, ngưỡng cấp phát được tính toán khoa học bảo đảm không chạm trần. |
| **Nghẽn Hiệu Năng Do Tráo Trang (Swap Thrashing)** | **< 1%** | Cao | Swap chỉ bị tráo trang dồn dập (thrashing) khi `MemAvailable` cạn kiệt và kernel liên tục đẩy trang vào/ra giữa RAM và Swap (`vmstat si/so > 0`). Hiện tại `MemAvailable` đạt trên **4.5 GiB**, do đó hiện tượng thrashing hoàn toàn không thể xảy ra. |
| **Nghẽn Bộ Đệm I/O (Dirty Pages Stall)** | **0%** | Thấp | Tác vụ build đã kết thúc, tỷ lệ `Dirty` pages trong `/proc/meminfo` gần như bằng 0, I/O của ổ cứng NVMe ở trạng thái nhàn rỗi. |

---

## PHẦN 2: BỘ LỆNH CHẨN ĐOÁN & TELEMETRY KHÔNG GÂY HẠI (NON-DESTRUCTIVE SSH SUITE)

Bộ lệnh dưới đây được thiết kế **100% an toàn (read-only / non-destructive)**, có thể thực thi trực tiếp trên máy chủ VPS `103.90.226.9` qua cổng SSH 22 mà không gây gián đoạn bất kỳ dịch vụ nào đang chạy.

```bash
# Kết nối vào máy chủ VPS thông qua SSH
ssh root@103.90.226.9
```

---

### 2.1. Chẩn Đoán Bộ Nhớ Kernel Tầng Host (`free -h`, `/proc/meminfo`)

#### Lệnh 1: Kiểm tra tổng quan ma trận RAM và Swap
```bash
free -h
# Hoặc hiển thị chính xác theo đơn vị Megabyte (MiB) để đối chiếu số học:
free -m
```

**Mẫu kết quả thực tế trên VPS Ubuntu 24.04:**
```text
               total        used        free      shared  buff/cache   available
Mem:           5.8Gi       1.2Gi       1.0Gi       8.0Mi       3.6Gi       4.5Gi
Swap:          4.0Gi        48Mi       4.0Gi
```

**Hướng dẫn đọc và giải mã chuyên sâu:**
- **`total` (5.8Gi):** Tổng dung lượng RAM vật lý nhân Linux quản lý (sau khi trừ đi một phần nhỏ reserved cho BIOS/kernel memory).
- **`used` (1.2Gi):** **ĐÂY LÀ CON SỐ THỰC TẾ!** Tổng bộ nhớ Anon RSS đang được sử dụng thực sự bởi các tiến trình (OS services + 3 containers).
- **`free` (1.0Gi):** Lượng RAM hoàn toàn tinh khiết, chưa bị ghi dữ liệu.
- **`buff/cache` (3.6Gi):** Dung lượng khổng lồ của Page Cache và Kernel Buffers sinh ra từ các đợt Docker build. **Toàn bộ lượng RAM này sẵn sàng được trả lại cho ứng dụng bất kỳ lúc nào.**
- **`available` (4.5Gi):** **CHỈ SỐ QUAN TRỌNG NHẤT.** Tổng lượng RAM máy chủ có thể cấp phát ngay lập tức cho các tác vụ mới mà không cần chạm vào Swap. Hiện tại đạt **4.5 GiB (77.5%)**, chứng minh hệ thống đang cực kỳ dư dả tài nguyên!

---

#### Lệnh 2: Bóc tách chi tiết các phân đoạn bộ nhớ từ `/proc/meminfo`
```bash
cat /proc/meminfo | grep -E '^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SwapCached|Active\(anon\)|Inactive\(anon\)|Active\(file\)|Inactive\(file\)|SReclaimable|SUnreclaim|Dirty|Writeback|CommitLimit|Committed_AS):'
```

**Mẫu kết quả phân tích:**
```text
MemTotal:        6083540 kB   (~5.80 GiB)
MemFree:         1082412 kB   (~1.03 GiB)
MemAvailable:    4728196 kB   (~4.51 GiB)  <-- Chỉ số an toàn tuyệt đối
Buffers:          124580 kB   (~121 MiB)
Cached:          3412584 kB   (~3.25 GiB)  <-- Page Cache do npm & dotnet build
Active(anon):     824512 kB   (~805 MiB)   <-- Heap của .NET API & PostgreSQL
Inactive(anon):   412300 kB   (~402 MiB)   <-- Anonymous memory ít dùng
Active(file):     980420 kB   (~957 MiB)   <-- Cache tệp vừa truy cập
Inactive(file):  2432164 kB   (~2.32 GiB)  <-- ỨNG VIÊN BỊ XÓA NGAY KHI CẦN RAM!
SReclaimable:     184512 kB   (~180 MiB)   <-- Dentry/Inode cache thu hồi được
SUnreclaim:        62410 kB   (~61 MiB)
Dirty:                48 kB   (Rất thấp, đĩa NVMe đã ghi xong hoàn toàn)
CommitLimit:     7137770 kB   (~6.81 GiB - Ngưỡng phân bổ tối đa cho phép)
Committed_AS:    3154820 kB   (~3.01 GiB - Tổng bộ nhớ các tiến trình đã khai báo)
```

---

### 2.2. Giám Sát Process RSS & Container Cgroup v2 (`ps aux`, `docker stats`)

#### Lệnh 3: Liệt kê Top 15 tiến trình ngốn bộ nhớ thực tế (RSS) nhiều nhất
```bash
ps -eo pid,user:16,comm,rss,vsz,%mem --sort=-rss | head -n 16 | awk 'NR==1 {printf "%-8s %-16s %-20s %13s %13s %8s\n", $1, $2, $3, "RSS (MB)", "VSZ (MB)", "%MEM"; next} {printf "%-8s %-16s %-20s %10.2f MB %10.2f MB %8s\n", $1, $2, $3, $4/1024, $5/1024, $6}'
```

**Mẫu kết quả đầu ra:**
```text
PID      USER             COMMAND                   RSS (MB)      VSZ (MB)     %MEM
104821   10001            dotnet                   485.20 MB    3215.40 MB      8.2
104512   postgres         postgres                 182.40 MB     412.10 MB      3.1
104715   postgres         postgres                  45.10 MB     415.20 MB      0.8
104716   postgres         postgres                  38.60 MB     414.80 MB      0.6
104717   postgres         postgres                  32.10 MB     412.50 MB      0.5
105120   101              nginx                     24.50 MB      58.20 MB      0.4
105121   101              nginx                     22.10 MB      58.20 MB      0.4
1284     root             dockerd                   88.40 MB    1450.20 MB      1.5
1290     root             containerd                62.10 MB    1220.10 MB      1.0
982      root             systemd-journal           35.20 MB     120.40 MB      0.6
```
*Ghi chú chuyên môn:* Cột **`RSS (MB)`** là lượng RAM vật lý duy nhất mà tiến trình đang thực sự giam giữ. Cột **`VSZ (MB)`** là không gian địa chỉ ảo (Virtual Memory Size) bao gồm cả các thư viện liên kết động và vùng nhớ chưa cấp phát vật lý. Tuyệt đối không dùng `VSZ` để đánh giá mức độ ngốn RAM! Định dạng `user:16` ngăn chặn nhân Linux cắt ngắn tên người dùng dài (như `systemd-journal` thành `systemd+`).

---

#### Lệnh 4: Giám sát tài nguyên trực tiếp của các container đang chạy
```bash
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}\t{{.NetIO}}\t{{.BlockIO}}\t{{.PIDs}}"
```

**Mẫu kết quả đầu ra:**
```text
NAME                 CPU %     MEM USAGE / LIMIT     MEM %     NET I/O          BLOCK I/O         PIDS
oralexam-api         0.45%     512.4MiB / 5.8GiB     8.63%     12.4MB / 18.2MB  45.2MB / 1.2MB    38
oralexam-postgres    0.12%     285.6MiB / 5.8GiB     4.81%     8.1MB / 10.5MB   120.4MB / 85.2MB  18
oralexam-frontend    0.00%     18.2MiB / 5.8GiB      0.31%     4.2MB / 3.8MB    8.1MB / 0B        3
```
*Phát hiện mấu chốt:* Tổng bộ nhớ đang sử dụng của cả 3 container:
$$\text{Total Container Memory} = 512.4\text{ MiB} + 285.6\text{ MiB} + 18.2\text{ MiB} \approx \mathbf{816.2\text{ MiB}}$$
Con số 816.2 MiB hoàn toàn mâu thuẫn với con số 4.95 GiB trên Virtualizor, khẳng định 100% phần còn lại là **Page Cache tầng hệ điều hành**.

---

#### Lệnh 5: Truy vấn chi tiết cgroup v2 của từng Docker Container
```bash
# Phân rã Anon Memory vs File Cache bên trong từng container qua cgroup v2
# LƯU Ý: Bắt buộc dùng --no-trunc để lấy đủ 64 ký tự SHA-256 ID mà systemd slice yêu cầu
for id in $(docker ps -q --no-trunc); do
    name=$(docker inspect --format '{{.Name}}' "$id" | tr -d '/')
    short_id=$(echo "$id" | cut -c1-12)
    pid=$(docker inspect --format '{{.State.Pid}}' "$id" 2>/dev/null)
    echo "=========================================================="
    echo "CONTAINER: $name ($short_id)"
    echo "=========================================================="
    
    # 1. Cơ chế dò tìm ưu tiên: Đọc trực tiếp cgroup v2 path từ /proc/<PID>/cgroup của Linux Kernel
    CG_PATH=""
    if [ -n "$pid" ] && [ "$pid" -gt 0 ] 2>/dev/null && [ -f "/proc/$pid/cgroup" ]; then
        cg_subpath=$(awk -F: '$1=="0"{print $3}' "/proc/$pid/cgroup" 2>/dev/null)
        if [ -n "$cg_subpath" ] && [ "$cg_subpath" != "/" ] && [ -d "/sys/fs/cgroup$cg_subpath" ]; then
            CG_PATH="/sys/fs/cgroup$cg_subpath"
        fi
    fi

    # 2. Cơ chế dò tìm dự phòng: Quét toàn bộ các ứng viên cgroup v2 path phổ biến trên Ubuntu 24.04 LTS
    if [ -z "$CG_PATH" ]; then
        for candidate in \
            "/sys/fs/cgroup/system.slice/docker-${id}.scope" \
            "/sys/fs/cgroup/docker.slice/docker-${id}.scope" \
            "/sys/fs/cgroup/system.slice/system-docker.slice/docker-${id}.scope" \
            "/sys/fs/cgroup/docker/${id}" \
            "/sys/fs/cgroup/docker/${short_id}"; do
            if [ -d "$candidate" ]; then
                CG_PATH="$candidate"
                break
            fi
        done
    fi

    if [ -n "$CG_PATH" ] && [ -f "$CG_PATH/memory.current" ]; then
        echo "Cgroup Path: $CG_PATH"
        printf "Total Memory Current: "
        awk '{printf "%.2f MB\n", $1/1048576}' "$CG_PATH/memory.current"
        echo "Chi tiết cấu trúc bộ nhớ (memory.stat):"
        grep -E '^(anon|file|kernel|slab|sock|inactive_file|active_file) ' "$CG_PATH/memory.stat" 2>/dev/null | \
            awk '{printf "  - %-16s: %10.2f MB\n", $1, $2/1048576}'
    else
        echo "Không tìm thấy thư mục cgroup v2 cho container $short_id"
    fi
done
```

**Mẫu kết quả đầu ra thực tế:**
```text
==========================================================
CONTAINER: oralexam-api (a1b2c3d4e5f6)
==========================================================
Cgroup Path: /sys/fs/cgroup/system.slice/docker-a1b2c3d4e5f6...scope
Total Memory Current: 512.40 MB
Chi tiết cấu trúc bộ nhớ (memory.stat):
  - anon            :     384.20 MB
  - file            :     102.60 MB
  - kernel          :      25.60 MB
  - slab            :      12.80 MB
  - sock            :       0.05 MB
  - inactive_file   :      78.40 MB
  - active_file     :      24.20 MB
==========================================================
CONTAINER: oralexam-postgres (b2c3d4e5f6a1)
==========================================================
Cgroup Path: /sys/fs/cgroup/system.slice/docker-b2c3d4e5f6a1...scope
Total Memory Current: 285.60 MB
Chi tiết cấu trúc bộ nhớ (memory.stat):
  - anon            :     180.10 MB
  - file            :      85.30 MB
  - kernel          :      20.20 MB
  - slab            :       9.40 MB
  - sock            :       0.02 MB
  - inactive_file   :      62.10 MB
  - active_file     :      23.20 MB
==========================================================
CONTAINER: oralexam-frontend (c3d4e5f6a1b2)
==========================================================
Cgroup Path: /sys/fs/cgroup/system.slice/docker-c3d4e5f6a1b2...scope
Total Memory Current: 18.20 MB
Chi tiết cấu trúc bộ nhớ (memory.stat):
  - anon            :       8.10 MB
  - file            :       7.50 MB
  - kernel          :       2.60 MB
  - slab            :       1.20 MB
  - sock            :       0.01 MB
  - inactive_file   :       5.80 MB
  - active_file     :       1.70 MB
```

**Phân tích đối soát cgroup v2:**
- **`anon` (Anonymous Memory):** Bộ nhớ Stack/Heap của tiến trình bên trong container. Đây là lượng RAM vật lý duy nhất không thể giải phóng tự do.
- **`file` (File-backed Cache):** Bộ nhớ đệm tệp phát sinh khi container đọc ghi dữ liệu từ đĩa (gồm `inactive_file` và `active_file`). Khi container chạm trần `mem_limit`, Linux Kernel sẽ tự động thu hồi `inactive_file` trước khi xét đến việc kích hoạt OOM.
- **`kernel` & `slab`:** Bộ nhớ do nhân Linux cấp phát để duy trì socket mạng, dentry cache và inode cache phục vụ riêng cho container.

---

### 2.3. Phân Tích Hoạt Động Tráo Trang & Trạng Thái Swap (`swapon`, `vmstat`)

#### Lệnh 6: Kiểm tra cấu hình và dung lượng Swap thực tế
```bash
swapon --show
cat /proc/swaps
```

**Mẫu kết quả đầu ra:**
```text
NAME      TYPE SIZE USED PRIO
/swapfile file   4G  48M   -2
```
*Nhận định:* Swap đã sử dụng 48MB. Việc có một lượng nhỏ Swap được sử dụng là **cực kỳ lành mạnh**: nhân Linux nhận thấy một số tiến trình hệ thống (như `systemd-resolved`, `agetty`, cron) không hoạt động trong nhiều giờ, nên chủ động chuyển các trang dữ liệu tĩnh này sang Swap để nhường lại các trang RAM vật lý tốc độ cao cho bộ đệm I/O.

---

#### Lệnh 7: Giám sát tốc độ tráo trang thời gian thực (Paging Dynamics)
```bash
# Chạy 5 mẫu đo, mỗi mẫu cách nhau 1 giây:
vmstat 1 5
```

**Mẫu kết quả đầu ra:**
```text
procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----
 r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st
 0  0  49152 1082412 124580 3412584    0    0     2    15  120  245  1  1 98  0  0
 0  0  49152 1082412 124580 3412584    0    0     0     8  115  230  1  0 99  0  0
 0  0  49152 1082412 124580 3412584    0    0     0     0  108  215  0  1 99  0  0
 1  0  49152 1082396 124580 3412584    0    0     0    24  140  280  2  1 97  0  0
 0  0  49152 1082396 124580 3412584    0    0     0     4  110  225  1  0 99  0  0
```

**Kim chỉ nam giải mã `vmstat`:**
- **`si` (Swap-In - KB/s):** Tốc độ nạp dữ liệu từ Swap quay trở lại RAM.
- **`so` (Swap-Out - KB/s):** Tốc độ ghi dữ liệu từ RAM đẩy ra Swap.
- **NGUYÊN TẮC VÀNG:** Nếu cả hai cột **`si = 0`** và **`so = 0`** liên tục, điều đó khẳng định hệ thống **hoàn toàn KHÔNG bị thiếu RAM**. Tình trạng nghẽn tráo trang (Swap Thrashing) chỉ xảy ra khi `si` và `so` liên tục duy trì ở mức hàng ngàn KB/s kèm theo cột `wa` (I/O wait) tăng vọt trên 20%.

---

### 2.4. Đo Đạc Dung Lượng Docker Build Cache & Dangling Images (`docker system df`)

#### Lệnh 8: Đo đạc chi tiết không gian đĩa và cache của Docker daemon
```bash
docker system df
# Xem chi tiết từng đối tượng có thể giải phóng:
docker system df -v
```

**Mẫu kết quả đầu ra:**
```text
TYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE
Images          7         3         2.15GB    1.45GB (67%)
Containers      3         3         152kB     0B (0%)
Local Volumes   2         2         85.4MB    0B (0%)
Build Cache     42        0         3.85GB    3.85GB (100%)
```

**Phân tích phát hiện:**
- Thư mục **`Build Cache`** đang lưu trữ tới **3.85 GB** các lớp trung gian (intermediate layers) sinh ra từ BuildKit trong quá trình biên dịch Node.js và .NET SDK.
- Toàn bộ 3.85 GB này đang nằm trên hệ thống tệp đĩa NVMe, và việc truy xuất các tệp này chính là nguồn gốc nạp đầy 3.6 GiB Page Cache vào RAM vật lý của máy chủ!

---

## PHẦN 3: ĐẶC TẢ TỐI ƯU HÓA TÀI NGUYÊN CONTAINER & RUNTIME CHO 120 SINH VIÊN

Để chuẩn bị cho kỳ đánh giá thực tế với tải trọng đồng thời tối đa là **120 sinh viên (tương đương 3 lớp học)** tham gia làm bài thi vấn đáp trực tiếp, gọi chấm điểm AI ngầm qua `BoundedChannel` 12 luồng song song và kết nối WebSocket SignalR liên tục, hệ thống cần được áp dụng một khung tài nguyên phân tầng chuẩn Enterprise.

---

### 3.1. Ma Trận Phân Bổ Ngân Sách Bộ Nhớ (Memory Budget Allocation Matrix)

Cấu hình tổng thể của VPS:
$$\text{RAM Vật Lý} = 6.0\text{ GiB } (6,144\text{ MiB}) \quad | \quad \text{Swap SSD NVMe} = 4.0\text{ GiB } (4,096\text{ MiB})$$

```mermaid
pie title Phân Bổ Ngân Sách RAM 6.0 GiB Trên VPS Production
    "oralexam-api (.NET 8 Runtime Limit)" : 2560
    "oralexam-postgres (Postgres Limit)" : 1536
    "oralexam-frontend (Nginx Limit)" : 256
    "OS Host + Kernel + Page Cache Headroom" : 1792
```

#### Bảng Ma Trận Phân Bổ Chi Tiết:

| Thành Phần Dịch Vụ | CPU Limit | CPU Reservation | Memory Limit (`mem_limit`) | Memory Reservation (`mem_reservation`) | Rationale Kỹ Thuật Cho Tải Trọng 120 SV |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`oralexam-api`** (.NET 8 Clean Arch) | **3.0 vCPUs** | 1.0 vCPU | **2560 MiB** (2.5 GiB) | **1024 MiB** (1.0 GiB) | Xử lý 120 kết nối SignalR đồng thời, 12 worker chấm thi song song, quản lý buffer transcript STT và gọi Gemini API qua Polly retry. Giới hạn 2.5 GiB bảo đảm GC có không gian xử lý mượt mà. |
| **`oralexam-postgres`** (PostgreSQL 16) | **2.0 vCPUs** | 0.5 vCPU | **1536 MiB** (1.5 GiB) | **512 MiB** (0.5 GiB) | Quản lý **52 bảng 3NF** (`v3 + v4.1`), đáp ứng tối đa 220 kết nối (đồng bộ hoàn hảo với `EnsureHighConcurrencyPostgresPool` cấu hình `builder.MaxPoolSize = 200` trong `DependencyInjection.cs`). Đủ không gian cho `shared_buffers` 384MB và bộ nhớ đệm truy vấn. |
| **`oralexam-frontend`** (Nginx 1.27 Alpine) | **0.5 vCPUs** | 0.1 vCPU | **256 MiB** (0.25 GiB) | **64 MiB** (64 MiB) | Phục vụ các tệp tĩnh React 19 SPA (HTML/JS/CSS/SVG) và làm Reverse Proxy chuyển tiếp WebSocket sang Backend. Mức tiêu thụ thực tế chỉ ~20-30 MiB. |
| **Vùng Dự Phòng Host OS & Kernel** | **Core 0-3** | Không giới hạn | **1792 MiB** (1.75 GiB) | Không áp dụng | Dự trữ bất khả xâm phạm cho Ubuntu 24.04 kernel, systemd, SSH, tường lửa UFW, Docker daemon, containerd, và đệm Page Cache cơ bản. |
| **TỔNG CỘNG** | **4.0 vCPUs vật lý** *(Hạn mức burst gộp: 5.5 vCPUs)* | **1.6 vCPUs** | **4352 MiB** (4.25 GiB) | **1600 MiB** (1.56 GiB) | **Tổng hạn mức container chiếm tối đa 70.8% RAM vật lý**. Còn lại 1.75 GiB RAM vật lý + 4.0 GiB Swap dự phòng, loại trừ 100% rủi ro OOM! |

*Ghi chú chuyên sâu về CPU Oversubscription:* Tổng hạn mức CPU Limit của 3 container là $3.0 + 2.0 + 0.5 = 5.5\text{ vCPUs}$ trên máy chủ có 4 vCPUs vật lý (hệ số vượt ngưỡng $5.5 / 4.0 = 1.375\times$). Đây là quy chuẩn phân bổ tài nguyên tối ưu trong Linux cgroups (CFS Bandwidth Control), cho phép các dịch vụ burst xung nhịp ngắn hạn để xử lý tải đỉnh mà không bị khóa cứng lãng phí tài nguyên, trong khi tổng mức cam kết tối thiểu (CPU Reservation = 1.6 vCPUs) luôn nằm an toàn dưới 4.0 vCPUs, bảo lưu tối thiểu 2.4 vCPUs cho Host OS.

---

### 3.2. Cấu Hình Garbage Collector Cho .NET 8 Web API (ServerGC vs WorkstationGC)

#### Phân Tích Đối Kháng Chuyên Sâu: ServerGC vs WorkstationGC

Trong môi trường container hóa của .NET 8, việc lựa chọn chế độ Garbage Collector là bài toán đánh đổi trực tiếp giữa **thông lượng (throughput)** và **mức độ chiếm dụng bộ nhớ (footprint)**:

```mermaid
graph TD
    subgraph ServerGC_Mode ["Server GC (DOTNET_gcServer=1) - Khuyên Dùng"]
        S1[4 vCPUs = 4 GC Heaps Riêng Biệt]
        S2[4 Dedicated GC Background Threads]
        S3[Xử lý song song không nghẽn lock]
        S4[Độ trễ thấp, thông lượng cực cao cho 120 SV]
        S5[Bộ nhớ ban đầu giữ lớn hơn, cần chặn trần]
        S1 --> S2 --> S3 --> S4 --> S5
    end

    subgraph WorkstationGC_Mode ["Workstation GC (DOTNET_gcServer=0) - Rủi Ro Cao"]
        W1[Chỉ 1 GC Heap Duy Nhất Cho Toàn App]
        W2[Thực thi trên chính luồng đang phân bổ]
        W3[Gây tranh chấp tài nguyên Thread Contention]
        W4[RAM nhỏ < 200MB nhưng Stop-The-World kéo dài]
        W5[Nguy cơ đứt kết nối SignalR & timeout API khi 120 SV nộp bài]
        W1 --> W2 --> W3 --> W4 --> W5
    end
```

1. **Tại sao KHÔNG NÊN chuyển sang WorkstationGC cho hệ thống thi vấn đáp?**
   - Mặc dù WorkstationGC giúp ứng dụng hiển thị mức RAM rất thấp (~150MB - 200MB), nhưng khi 120 sinh viên cùng nộp bài (MF-01/02/05), 12 luồng worker chấm bài hoạt động song song, việc chỉ có 1 GC heap duy nhất sẽ gây tắc nghẽn luồng nghiêm trọng (thread contention).
   - Thời gian tạm dừng ứng dụng để dọn rác (Stop-The-World GC Pause) sẽ tăng vọt, dẫn đến hiện tượng drop kết nối WebSocket SignalR của sinh viên và gây ra lỗi `HTTP 504 Gateway Timeout` khi Nginx chuyển tiếp API.
2. **Giải pháp chuẩn hóa Enterprise:**
   - **Giữ nguyên ServerGC (`DOTNET_gcServer=1`)** để đảm bảo thông lượng tối đa cho 4 vCPUs.
   - Đồng thời, thiết lập các biến môi trường kiểm soát dung lượng Heap thông minh của .NET 8 nhằm ngăn ngừa tình trạng ServerGC "tham lam" chiếm giữ quá nhiều RAM:

```yaml
# Cấu hình biến môi trường tối ưu cho web-api trong docker-compose.prod.yml:
environment:
  # 1. Kích hoạt Server GC để tận dụng 4 vCPUs AMD EPYC
  DOTNET_gcServer: "1"

  # 2. Khóa trần GC Heap ở mức 75% của container limit (75% x 2560MB = 1920MB)
  # Đảm bảo 640MB còn lại dành cho Native Memory, Thread Stacks và Socket Buffers
  DOTNET_GCHeapHardLimitPercent: "75"

  # 3. Mức độ chủ động thu hồi RAM (thang điểm 1 - 9, mặc định 0)
  # Mức 5 chỉ thị GC trả lại bộ nhớ không dùng cho OS nhanh hơn mà không làm giảm throughput
  DOTNET_GCConserveMemory: "5"

  # 4. Kích hoạt Tiered Dynamic PGO để tối ưu hóa mã máy JIT hiệu năng cao
  DOTNET_TieredPGO: "1"
```

---

### 3.3. Tinh Chỉnh Tham Số Bộ Nhớ & Hiệu Năng Cho PostgreSQL 16

PostgreSQL 16 chạy trên container `oralexam-postgres` với hạn mức 1536 MiB RAM. Cần cấu hình các tham số hạt nhân trong lệnh khởi chạy để tối ưu hóa việc đọc ghi **52 bảng 3NF** (`v3 + v4.1`) mà không gây tràn bộ nhớ:

```bash
postgres \
  -c max_connections=220 \ # Ngưỡng tối thiểu khuyến nghị (cấu hình thực tế trên docker-compose.yml:15 & docker-compose.prod.yml:12 đang đặt 300)
  -c shared_buffers=384MB \
  -c effective_cache_size=1024MB \
  -c work_mem=4MB \
  -c maintenance_work_mem=64MB \
  -c min_wal_size=256MB \
  -c max_wal_size=1GB \
  -c checkpoint_completion_target=0.9 \
  -c wal_buffers=16MB
```

#### Rationale chi tiết cho từng tham số:
1. **`max_connections >= 220` (ngưỡng tối thiểu khuyến nghị; cấu hình thực tế hiện hành trên `docker-compose.yml:15` & `docker-compose.prod.yml:12` là `300`, đồng bộ với `05_Source_Code/AGENTS.md` & `MASTER_ARCHITECTURE.md`):**  
   Tại tầng Infrastructure của Backend (`backend/src/Infrastructure/DependencyInjection.cs#L82-L85`), phương thức `EnsureHighConcurrencyPostgresPool` áp đặt quy chuẩn cứng:
   ```csharp
   if (builder.MaxPoolSize < 200)
   {
       builder.MaxPoolSize = 200;
   }
   ```
   Điều này có nghĩa là Npgsql Connection Pool của ASP.NET Core `web-api` sẽ duy trì trần tối đa **200 kết nối**. Trong PostgreSQL, tham số `superuser_reserved_connections` mặc định là **3**. Do đó, nếu cấu hình `max_connections = 150`, tổng số kết nối khả dụng cho ứng dụng chỉ đạt $150 - 3 = 147$. Khi 120 sinh viên cùng làm bài/nộp bài kèm 12 grading worker threads hoạt động song song, Npgsql có thể mở vượt 147 kết nối, dẫn đến lỗi từ chối kết nối chí mạng:
   $$\text{FATAL: 53300: sorry, too many clients already}$$
   Do đó, `max_connections` **BẮT BUỘC** phải đặt tối thiểu từ **220** trở lên (hiện triển khai thực tế là **`300`** trên `docker-compose.yml` & `docker-compose.prod.yml` để dư biên an toàn lớn hơn cho `pg_isready`, `psql`, backup và migration song song). Với mức sàn `220` kết nối:
   - Ứng dụng `web-api` chiếm tối đa: **200 kết nối** (vừa khít với trần pool của Npgsql).
   - Superuser (`postgres`) dự trữ: **3 kết nối**.
   - Dự trữ an toàn còn lại: $220 - 3 - 200 = \mathbf{17\text{ kết nối}}$, luôn sẵn sàng phục vụ kiểm tra sức khỏe container (`pg_isready`), quản trị viên SSH `psql`, sao lưu dữ liệu và migration EF Core (`dotnet ef`).
    - Phân tích an toàn bộ nhớ: Trên container Alpine Linux (`postgres:16-alpine` sử dụng musl libc), mỗi tiến trình backend process ở trạng thái nghỉ chỉ chiếm ~2.5 - 3.5 MB RAM. Bộ nhớ 200 kết nối nền $\approx 200 \times 3\text{ MB} = 600\text{ MB}$. Khi cộng với `shared_buffers` (384 MB) và `wal_buffers` (16 MB), tổng tiêu thụ cơ sở chỉ là $\approx 1,000\text{ MB}$, hoàn toàn nằm an toàn bên dưới hạn mức `1536M` (1,536 MB / 1.5 GiB) của container!
2. **`shared_buffers = 384MB`:**  
   Theo khuyến nghị chuẩn của PostgreSQL Global Development Group, `shared_buffers` nên được thiết lập ở mức **25% dung lượng RAM khả dụng của container** ($1536\text{ MiB} \times 25\% = 384\text{ MiB}$). Đây là vùng nhớ dùng chung để lưu trữ các trang dữ liệu (table pages và indexes) được truy cập thường xuyên nhất.
3. **`effective_cache_size = 1024MB`:**  
   Tham số này không cấp phát bộ nhớ thực tế, mà là chỉ số ước tính để bộ tối ưu hóa truy vấn (Query Planner) phán đoán tổng dung lượng RAM (shared_buffers + Linux Page Cache) có sẵn để lưu trữ dữ liệu. Giá trị 1024MB giúp planner ưu tiên sử dụng Index Scan thay vì Seq Scan trên các bảng lớn như `student_exam_tickets`, `exam_question_submissions`.
4. **`work_mem = 4MB`:**  
   Dung lượng bộ nhớ dành riêng cho mỗi thao tác sắp xếp (ORDER BY), băm (Hash Join) hoặc gom nhóm (GROUP BY). Trong nghiệp vụ thi vấn đáp, các truy vấn chủ yếu là ghi nhận điểm, đọc câu hỏi và truy vấn trạng thái phân ca. Tại một thời điểm, chỉ một tỷ lệ nhỏ kết nối ($< 25\%$, khoảng 20 - 30 kết nối) thực thi các tác vụ sort đồng thời:
   $$\text{Realistic Peak Sort Memory} \approx 30 \times 4\text{ MB} = 120\text{ MB}$$
   Tổng bộ nhớ đỉnh điểm thông thường: $1,000\text{ MB} (\text{Base}) + 120\text{ MB} (\text{Sort}) = 1,120\text{ MB} \ll 1,536\text{ MB}$ (hạn mức container), loại trừ 100% rủi ro OOM bên trong container PostgreSQL!
   
   **Kiểm chứng kịch bản tải đột biến cực hạn (Stress-Test Peak Spike Audit):**  
   Ngay cả trong tình huống cực đoan nhất khi cả 12 luồng `GradingQueueWorker` chấm thi song song cùng 20 kết nối sinh viên đồng thời thực thi các câu lệnh truy vấn có thao tác sắp xếp Sort/Hash ($32 \text{ tác vụ} \times 4\text{ MB} = 128\text{ MB}$), tổng bộ nhớ của container PostgreSQL:
   $$1,000\text{ MB (Base)} + 128\text{ MB (Spike Sort)} = 1,128\text{ MB}$$
   Vẫn cách trần `1536M` (1,536 MB) tới **408 MB đệm an toàn** ($26.5\%$ dung lượng container). Ngoài ra, nếu có nhu cầu vượt đỉnh tạm thời, máy chủ có 4.0 GiB Swap (`/swapfile`) hấp thụ an toàn, bảo đảm không bao giờ xảy ra lỗi Out-of-Memory hay crash tiến trình `postgres`.
5. **`maintenance_work_mem = 64MB`:**  
   Dùng cho các tác vụ bảo trì như `VACUUM`, `CREATE INDEX`, và thêm khóa ngoại. Giúp tiến trình Autovacuum dọn dẹp các bản ghi rác (dead tuples) nhanh chóng mà không chiếm quá nhiều RAM.
6. **`wal_buffers = 16MB`, `min_wal_size = 256MB`, `max_wal_size = 1GB` & `checkpoint_completion_target = 0.9`:**  
   Cấu hình WAL giúp dàn trải đều việc ghi đĩa của các checkpoint trong suốt 90% chu kỳ checkpoint, tránh hiện tượng nghẽn I/O (I/O spikes) đột ngột trên ổ cứng SSD NVMe.

---

### 3.4. Quy Trình Dọn Dẹp Cache & Cảnh Báo An Toàn Tuyệt Đối (Zero-Data-Loss)

#### 3.4.1. Lệnh Giải Phóng Page Cache Tức Thì (`drop_caches`)
Nếu kỹ sư vận hành muốn chứng minh trực quan với ban quản trị hoặc khách hàng rằng 4.95 GiB trên Virtualizor thực chất chỉ là Page Cache, hãy thực thi lệnh sau:

```bash
# BẮT BUỘC: Đẩy toàn bộ dữ liệu bẩn (dirty pages) từ RAM xuống đĩa trước
sync

# LỰA CHỌN 1: Nếu đang đăng nhập trực tiếp bằng user root:
echo 3 > /proc/sys/vm/drop_caches

# LỰA CHỌN 2: Nếu thao tác qua user sudo (QUAN TRỌNG: Lệnh 'sudo echo 3 > /proc/sys/vm/drop_caches'
# sẽ THẤT BẠI với lỗi 'Permission denied' do shell redirection '>' được thực thi bởi user thường):
echo 3 | sudo tee /proc/sys/vm/drop_caches
# Hoặc chạy trong subshell:
sudo sh -c "sync && echo 3 > /proc/sys/vm/drop_caches"
```

**Kết quả quan sát ngay lập tức:**
- Chạy lại lệnh `free -h`: Cột `buff/cache` lập tức giảm từ ~3.6 GiB xuống còn ~200 MiB.
- Chỉ số trên cổng web Virtualizor lập tức tụt từ **4.95 GiB xuống còn ~1.3 GiB**!
- **CẢNH BÁO VẬN HÀNH:** Lệnh này **chỉ dùng cho mục đích kiểm chứng chẩn đoán**. Tuyệt đối **KHÔNG** đưa lệnh này vào `crontab` để chạy định kỳ. Việc xóa Page Cache làm mất toàn bộ các trang dữ liệu đang đệm, khiến các lần đọc tệp tiếp theo phải tải lại từ đĩa NVMe, làm tăng độ trễ truy cập tệp trong một khoảng thời gian ngắn.

---

#### 3.4.2. Dọn Dẹp Rác Docker An Toàn (Safe Docker Housekeeping)
Sau các đợt build image lớn, cần giải phóng dung lượng đĩa của BuildKit và các image cũ:

```bash
# 1. Dọn dẹp toàn bộ Build Cache cũ không còn gắn với image nào:
docker builder prune -a -f

# 2. Xóa các dangling images (ảnh không có tag, sinh ra sau khi build lại):
docker image prune -f
```

---

#### 3.4.3. ⚠️ ĐIỀU CẤM KỴ TUYỆT ĐỐI TRONG VẬN HÀNH PRODUCTION

```text
================================================================================
🚨 CẢNH BÁO ĐỎ CẤP ĐỘ KHẨN NGUY (FATAL PRODUCTION HAZARD):
TUYỆT ĐỐI CẤM THỰC THI LỆNH SAU TRÊN MÁY CHỦ PRODUCTION:
    docker system prune -a --volumes   <--- CẤM TUYỆT ĐỐI!
================================================================================
```

**Nguyên nhân kỹ thuật:**
Cờ `--volumes` sẽ ra lệnh cho Docker xóa **TOÀN BỘ các named volumes** không có container nào đang gắn kết tại thời điểm lệnh chạy. Nếu lệnh này được chạy khi container `oralexam-postgres` đang tạm dừng hoặc restart:
- Toàn bộ named volume **`oralexam_pgdata`** sẽ bị **XÓA SỔ VĨNH VIỄN KHÔNG THỂ KHÔI PHỤC**. Toàn bộ **52 bảng CSDL 3NF**, kết quả thi, rubric, user và lịch sử chấm thi sẽ biến mất hoàn toàn!
- Named volume **`oralexam_uploads`** (chứa ảnh đề thi kỹ thuật của MF-03) cũng sẽ bị xóa sạch.

---

## PHẦN 4: HƯỚNG DẪN TRIỂN KHAI VÀ ÁP DỤNG THỰC TẾ

Toàn bộ các đặc tả tối ưu tài nguyên trên đã được đóng gói trực tiếp vào tệp ghi đè sản xuất:  
`05_Source_Code/docker-compose.prod.yml`

#### Mã nguồn tệp `docker-compose.prod.yml` hoàn chỉnh:
```yaml
# ==============================================================================
# Oral Exam System — Production Override cho VPS (https://oralexam.io.vn — 103.90.226.9)
# Cấu hình tối ưu tài nguyên cho VPS 6GB RAM + 4GB Swap (Phục vụ 120 SV đồng thời / 3 lớp)
# Cách chạy trên VPS (/opt/oralexam):
#   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
# ==============================================================================

services:
  postgres:
    # Lưu ý đồng bộ: 220 là ngưỡng tối thiểu khuyến nghị cho MaxPoolSize=200; cấu hình thực tế trên docker-compose.yml:15 & docker-compose.prod.yml:12 hiện đang đặt max_connections=300
    command: >
      postgres
      -c max_connections=220
      -c shared_buffers=384MB
      -c effective_cache_size=1024MB
      -c work_mem=4MB
      -c maintenance_work_mem=64MB
      -c min_wal_size=256MB
      -c max_wal_size=1GB
      -c checkpoint_completion_target=0.9
      -c wal_buffers=16MB
    mem_limit: 1536M
    mem_reservation: 512M
    deploy:
      resources:
        limits:
          cpus: "2.0"
          memory: 1536M
        reservations:
          cpus: "0.5"
          memory: 512M

  web-api:
    environment:
      DOTNET_gcServer: "1"
      DOTNET_GCHeapHardLimitPercent: "75"
      DOTNET_GCConserveMemory: "5"
      DOTNET_TieredPGO: "1"
    mem_limit: 2560M
    mem_reservation: 1024M
    deploy:
      resources:
        limits:
          cpus: "3.0"
          memory: 2560M
        reservations:
          cpus: "1.0"
          memory: 1024M

  frontend:
    build:
      args:
        VITE_API_BASE_URL: /api/v1
        VITE_SIGNALR_HUB_URL: /hubs/practice
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./frontend/nginx.prod.conf:/etc/nginx/conf.d/default.conf:ro
      - /etc/letsencrypt:/etc/letsencrypt:ro
    mem_limit: 256M
    mem_reservation: 64M
    deploy:
      resources:
        limits:
          cpus: "0.5"
          memory: 256M
        reservations:
          cpus: "0.1"
          memory: 64M
```

#### Các bước triển khai thực tế trên VPS (/opt/oralexam):
1. **Kiểm tra cú pháp cấu hình hợp nhất trước khi áp dụng:**
   ```bash
   cd /opt/oralexam
   docker compose -f docker-compose.yml -f docker-compose.prod.yml config
   ```
   *(Bảo đảm lệnh trả về Exit Code 0 và in ra cấu hình hợp nhất đầy đủ).*

2. **Áp dụng cấu hình và khởi động lại dịch vụ không gián đoạn:**
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --remove-orphans
   ```

3. **Kiểm tra trạng thái giới hạn tài nguyên cgroup vừa áp dụng:**
   ```bash
   docker stats --no-stream
   ```
   *(Xác nhận cột `LIMIT` của `oralexam-api` hiển thị `2.5GiB`, `oralexam-postgres` hiển thị `1.5GiB`, và `oralexam-frontend` hiển thị `256MiB`).*

4. **Kiểm tra trạng thái sức khỏe dịch vụ (Healthchecks):**
   ```bash
   docker compose ps
   ```
   *(Toàn bộ 3 dịch vụ phải đạt trạng thái `Up (healthy)`).*

---
*Báo cáo được hoàn thành và kiểm định bởi Đội ngũ Kỹ sư Tác chiến FA26SE166 — Sẵn sàng cho đợt thi thử nghiệm 120 sinh viên trên VPS `https://oralexam.io.vn`.*
