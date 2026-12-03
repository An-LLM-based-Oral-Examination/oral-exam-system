# 📚 CỔNG TÀI LIỆU KỸ THUẬT, KIẾN TRÚC & HƯỚNG DẪN TÁC CHIẾN (MASTER ARCHITECTURE & DEV HUB)
## ĐỒ ÁN TỐT NGHIỆP CAPSTONE: FA26SE166 — ĐẠI HỌC FPT TP.HCM (FPT SG)
### Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm
*(An LLM-based Oral Examination Practice and Assessment System for Software Engineering Major)*

---

> [!IMPORTANT]
> **TRUNG TÂM KIẾN TRÚC & TÀI LIỆU HỆ THỐNG (SINGLE SOURCE OF TRUTH — SSOT `v4.1` · `2026-12-02`):**  
> Toàn bộ tài liệu kiến trúc, hợp đồng API (**`33` v1 Controllers**, **`3` SignalR Hubs**, **`5` Background Workers**), thiết kế CSDL **52 bảng thuần 3NF (`52 DbSet<>` — `v3` `50` bảng + `v4.1` `+2` bảng `exam_question_items`, `ticket_slot_states`)**, đặc tả **7 `QuestionArchetype`**, **Đồng hồ 2 tầng** (`Section` đồng hồ cứng tuyệt đối `carry-over = 0`; `Slot` tùy chọn strict + carry-over nội bộ Section), bảo mật media **R2 Private** (`audio_object_key` + Presigned GET URL 5 phút — **không dùng public `audio_url`**), **Desktop Kiosk Windows 10/11 x64 BYOD (`oral-exam-desktop-kiosk`, Contract `v2.0`)**, và 6 Roles RBAC được quy hoạch sạch gọn theo cấu trúc thư mục dưới đây.

---

## 🧭 BẢN ĐỒ ĐIỀU HƯỚNG TÀI LIỆU (`05_Source_Code/docs/`)

```text
docs/
├── 01_architecture/          # Kiến trúc hệ thống (v3 + v4.1) & Đề xuất R1–R8
├── 02_database/              # Thiết kế CSDL 52 bảng PostgreSQL 16 (3NF) & ERD
├── 02_design/diagrams/       # Sơ đồ Ngữ cảnh (Context Diagram), 4 bộ ERD 52 bảng & Use Case
├── 03_api_and_contracts/     # Hợp đồng Core API & Hợp đồng hợp nhất MF-04 v4.1 (Contract v2.0 + v1.1)
├── 04_devops_and_workflow/   # Cẩm nang CI/CD, Google Sign-In, VPS Telemetry & Git Workflow
├── 05_diagrams/              # Thư viện sơ đồ luồng Draw.io master và chi tiết 4 Main Flows
├── agent-coordination/       # Điều phối tác chiến hiện hành (README, CURRENT_TASK, DECISIONS)
└── README.md                 # Trang chủ điều hướng tài liệu kỹ thuật toàn hệ thống
```

---

### 🏛️ Nhóm 1: Kiến Trúc Hệ Thống ([`01_architecture/`](./01_architecture/))
| STT | Tài liệu kỹ thuật | Phạm vi nội dung cốt lõi | Đối tượng chính |
| :---: | :--- | :--- | :---: |
| 1 | [**`MASTER_ARCHITECTURE.md`**](./01_architecture/MASTER_ARCHITECTURE.md) | **Bản Kiến Trúc Tối Thượng (SSOT `v3 + v4.1`):** C4, 2 Client (`React 19 Vite SPA` & Desktop Kiosk Windows 10/11 x64 BYOD `oral-exam-desktop-kiosk` Contract `v2.0`), Clean Architecture 4 tầng (`33` v1 Controllers, `3` Hubs, `5` Workers, `52` bảng 3NF), 7 `QuestionArchetype`, đồng hồ 2 tầng (`Section` cứng `carry-over = 0`, `Slot` carry-over nội bộ), R2 Private `audio_object_key`, 6 Roles RBAC, đặc tả `MF-01..MF-05` & Phòng thủ 4 tầng Zero Data Loss. | Cả 4 thành viên & Hội đồng |
| 2 | [**`TECHNICAL_DESIGN_PROPOSAL_R1_R8.md`**](./01_architecture/TECHNICAL_DESIGN_PROPOSAL_R1_R8.md) | **Đề xuất thiết kế kỹ thuật R1–R8 (Hồ sơ nền lịch sử kèm khung cập nhật `v3 + v4.1`):** Chuỗi học thuật 4 cấp (R5), Ca thi lớp TOTP 5 phút (R6), Phúc khảo 5 bước qua Khảo thí (R7), Cô lập 2 kho câu hỏi (R8) & Phân tách DLQ (R2). | Cả 4 thành viên & Hội đồng |

---

### 💾 Nhóm 2: Cơ Sở Dữ Liệu PostgreSQL 16 — 52 Bảng 3NF ([`02_database/`](./02_database/))
| STT | Tài liệu kỹ thuật | Phạm vi nội dung cốt lõi | Đối tượng chính |
| :---: | :--- | :--- | :---: |
| 3 | [**`ERD_DATABASE_DESIGN.md`**](./02_database/ERD_DATABASE_DESIGN.md) | **Thiết kế CSDL 52 bảng thuần 3NF (`52 DbSet<>` — 7 Bounded Contexts, 2 active EF migrations):** Đầy đủ lộ trình `38 → v3 (50) → v4.1 (52)`, cụm `MF-04` Blueprint 2 tầng / Ngân hàng Bộ đề / `official_exam_session_sets` / `ticket_section_states` và `+2` bảng `v4.1` (`exam_question_items`, `ticket_slot_states`), `12` Composite FKs, PG 16 `NULLS NOT DISTINCT`, State-Machine CHECK 2 nhánh, `WITH (fillfactor = 80)` và bảo mật R2 Private `audio_object_key` (không public `audio_url`). | Hải (DB & FE), Thành & Tốt (BE) |

---

### 🔌 Nhóm 3: Hợp Đồng Giao Tiếp API & Tích Hợp Client ([`03_api_and_contracts/`](./03_api_and_contracts/))
| STT | Tài liệu kỹ thuật | Phạm vi nội dung cốt lõi | Đối tượng chính |
| :---: | :--- | :--- | :---: |
| 4 | [**`API_CONTRACT_AND_INTEGRATION_GUIDE.md`**](./03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md) | **Hợp đồng giao tiếp API tổng hợp (SSOT `v6.4` — 33 v1 Controllers):** Ánh xạ 6 Roles BE↔FE (`lecturer` ↔ `Instructor`), chuẩn lỗi RFC 7807 (gồm 12 mã `409 ShiftMutationErrors`, `400 CURRENT_PASSWORD_WRONG`, `413/415` 25MB audio, `503 PDF_SIGNING_CERT_MISSING`), Dual Auth, 3 SignalR Hubs, chi tiết `MF-01..MF-05` & Hardening PR1/PR2. | Cả 4 thành viên |
| 5 | [**`MF04_API_CONTRACT_V4_1.md`**](./03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) | **Hợp đồng Handoff Hợp Nhất `MF-04 v4.1` (`Contract v2.0`, bao trùm `v3 / v1.1` — `52` bảng 3NF):** Hợp nhất trọn vẹn `CourseQuestionTypes` (7 `QuestionArchetype`), `OfficialBlueprints` 2 tầng (`Section → Slot`, `v1 → v2`), `ExamSetBank` đa học kỳ, EO 5 bước, `exam_question_items`, `ticket_slot_states`, Đồng hồ 2 tầng (`Section` cứng `carry-over = 0`, `Slot` carry-over nội bộ + ân hạn `5s`), Audio R2 Private Presigned URL (`POST /questions/upload-audio`, `/media-urls`, `/consume-audio-play`) & Writing Auto-Save (`PUT /writing-draft`). | BE, FE Web SPA & Desktop Kiosk |

---

### ⚙️ Nhóm 4: Vận Hành, CI/CD Pipeline, VPS, Google Sign-In & Git ([`04_devops_and_workflow/`](./04_devops_and_workflow/))
| STT | Tài liệu kỹ thuật | Phạm vi nội dung cốt lõi | Đối tượng chính |
| :---: | :--- | :--- | :---: |
| 6 | [**`CICD_AND_DEVOPS_GUIDE.md`**](./04_devops_and_workflow/CICD_AND_DEVOPS_GUIDE.md) | **Cẩm nang DevOps, Production & Vận hành Hợp Nhất:** Multi-stage Dockerfile (.NET 8 non-root + Vite/Nginx), Docker Compose Production, GitHub Actions CI/CD, kịch bản bảo vệ, **Cấu hình Google Sign-In / OAuth 2.0 Origins** (Phần 5) và **Telemetry RAM VPS `103.90.226.9` & Tối ưu 120 SV** (Phần 6). | Cả 4 thành viên |
| 7 | [**`GIT_AND_TEAM_WORKFLOW.md`**](./04_devops_and_workflow/GIT_AND_TEAM_WORKFLOW.md) | **Quy trình GitFlow & PR Review:** Quy ước nhánh `develop`/`main`, Conventional Commits v1.0.0 theo 9 scopes, quy tắc review duyệt chéo và bàn giao. | Cả 4 thành viên |

---

### 🖼️ Nhóm 5: Thư Viện Sơ Đồ Kỹ Thuật Draw.io ([`05_diagrams/`](./05_diagrams/) & [`02_design/diagrams/`](./02_design/diagrams/))
> [!TIP]
> Mở trực tiếp các tệp **`.drawio`** bằng tiện ích **Draw.io Integration** trên VS Code hoặc [app.diagrams.net](https://app.diagrams.net).

- **Sơ đồ Ngữ cảnh (System Context Level 0):** [oral-exam-context-diagram.drawio](./02_design/diagrams/oral-exam-context/oral-exam-context-diagram.drawio) · [Đặc tả kiểm định](./02_design/diagrams/oral-exam-context/oral-exam-context-diagram-validation.md)
- **Bộ Sơ đồ ERD Conceptual & Logical (`52` bảng 3NF — `MF-04 v3 + v4.1`, đủ `.drawio`/`.svg`/`.png`):**
  - Conceptual ERD lõi (`44` Core + `6` Roles): [oral-exam-conceptual-erd-simplified.drawio](./02_design/diagrams/oral-exam-erd/oral-exam-conceptual-erd-simplified.drawio) · [PNG](./02_design/diagrams/oral-exam-erd/oral-exam-conceptual-erd-simplified.png)
  - Conceptual ERD toàn hệ thống (`52` Bảng + `6` Roles): [oral-exam-conceptual-erd.drawio](./02_design/diagrams/oral-exam-erd/oral-exam-conceptual-erd.drawio) · [PNG](./02_design/diagrams/oral-exam-erd/oral-exam-conceptual-erd.png)
  - Logical ERD lõi cô đọng (`44` Core Entities): [oral-exam-logical-erd.drawio](./02_design/diagrams/oral-exam-erd/oral-exam-logical-erd.drawio) · [PNG](./02_design/diagrams/oral-exam-erd/oral-exam-logical-erd.png)
  - Logical ERD đầy đủ thuộc tính (`52/52` Bảng, `630` cột PG16): [oral-exam-logical-erd-full-attrs.drawio](./02_design/diagrams/oral-exam-erd/oral-exam-logical-erd-full-attrs.drawio) · [PNG](./02_design/diagrams/oral-exam-erd/oral-exam-logical-erd-full-attrs.png)
- **Sơ đồ Use Case Tổng thể 6 Roles:** [oral-exam-usecase-diagram.drawio](./02_design/diagrams/oral-exam-usecase/oral-exam-usecase-diagram.drawio) · [Đặc tả Use Case](./02_design/diagrams/oral-exam-usecase/oral-exam-usecase-specification.md)
- **Sơ đồ Master 4 Luồng (4 Tabs):** [CAPSTONE_FA26SE166_4_MAINFLOWS_ACTIVITY_DIAGRAMS.drawio](./05_diagrams/CAPSTONE_FA26SE166_4_MAINFLOWS_ACTIVITY_DIAGRAMS.drawio)
- **MF-01 Luyện tập tự do:** [MF01_Interactive_Practice.drawio](./05_diagrams/MF01_Interactive_Practice.drawio)
- **MF-02 Thi thử bấm giờ:** [MF02_Timed_Mock_Exam.drawio](./05_diagrams/MF02_Timed_Mock_Exam.drawio)
- **MF-03 Ngân hàng câu hỏi & Rubric 10.0:** [MF03_Question_Bank_Rubric.drawio](./05_diagrams/MF03_Question_Bank_Rubric.drawio)
- **MF-04 Thi thật Kiosk, Hậu kiểm & Phúc khảo:** [MF04_Lab_Exam_Audit.drawio](./05_diagrams/MF04_Lab_Exam_Audit.drawio)
- **Kiến trúc hệ thống tổng thể:** [KIEN_TRUC_HE_THONG.drawio](./05_diagrams/KIEN_TRUC_HE_THONG.drawio)

---

### 📅 Nhóm 6: Điều Phối Tác Chiến Hiện Hành ([`agent-coordination/`](./agent-coordination/))
- [**`agent-coordination/README.md`**](./agent-coordination/README.md) — Quy ước phối hợp 3 lane (`Code` BE, `Đệ của "Code"` FE, Team Desktop) & Local-First.
- [**`agent-coordination/CURRENT_TASK.md`**](./agent-coordination/CURRENT_TASK.md) — Hiện trạng `MF-04 v3` + `MF-04 v4.1` (`52` bảng 3NF, Contract `v2.0`) và cổng phát hành.
- [**`agent-coordination/DECISIONS.md`**](./agent-coordination/DECISIONS.md) — Các quyết định kiến trúc chốt cuối `DEC-01..DEC-06` (`52` bảng, đồng hồ 2 tầng, R2 private, Desktop Kiosk BYOD).

*(Hồ sơ báo cáo nộp trường gồm `Review 2` và `Task Daily` đã được tách gọn sang [`../../02_Bao_cao_Reports/`](../../02_Bao_cao_Reports/README.md) để `05_Source_Code/docs/` thuần tài liệu kỹ thuật).*

---

## 👥 PHÂN CÔNG TRÁCH NHIỆM 4 THÀNH VIÊN (FA26SE166)

| Thành viên | Vai trò | Trách nhiệm chính |
| :--- | :--- | :--- |
| 🧑 **Nguyễn Quang Thành** | Team Leader & Lead BE Architect | Chủ trì Backend `MF-01` / `MF-02` + **Full-stack Admin (`Admin BE + Admin FE`)** + **BE & FE Ca thi trong lớp `MF-05`** (`ALL_COURSE_BANK \| SELECTED_CLOS`, TOTP 5p + `grace_until`, `InClassShiftHub`, `FINALIZED`) + **Gói BE Khảo thí, Blueprint/Bank/Kiosk `v3 + v4.1` & Phúc khảo 5 bước `MF-04`** (EO 5 bước, Báo cáo Excel `.xlsx` & PDF ký số PKI, 3 SignalR Hubs) + Vận hành VPS Production `https://oralexam.io.vn` & kiến trúc tổng thể. |
| 🧑 **Nguyễn Trọng Tốt** | Backend Developer, AI Specialist & QA Lead | Dual Auth (Google OAuth 2.0 PKCE + `PBKDF2-SHA256`, `users.auth_version`, HttpOnly `oes_refresh_session`, Rate Limiting) + Backend `MF-03` (2 kho đề R8, Rubric 10.0, Multimodal AI) + AI/STT Resilience (Gemini CoT, Whisper STT, Cloudflare R2 Private, Polly Retry 2s–4s–8s, DLQ, `OneWayLockInterceptor`, `ShiftMutationGuard`) + Chuỗi học thuật nền (`course_lecturers`, `Classes`) + Toàn bộ QA Suites (xUnit / PostgreSQL Integration / NetArchTest). |
| 🧑 **Phạm Nguyễn Đăng Hải** | DB Specialist & Frontend Developer | Quản trị CSDL PostgreSQL 16 (**52 bảng thuần 3NF** — `v3` 50 + `v4.1` +2, Migrations, Docker Compose — không code logic C# BE ngoài phạm vi Migration/DB khi chưa điều phối); Khung Layout `PortalChrome`, FE Student Dashboard, Lớp học SV, Lịch sử, Thi thử `MF-02`, Trưởng BM quản lý CLO/7 Archetypes/Khung đề 2 tầng/Ngân hàng Bộ đề `MF-03`, Giao diện Khảo thí & Phúc khảo 5 bước `MF-04`. |
| 🧑 **Lê Vũ Hoàng** | Lead Frontend Architect & Fullstack Coordinator | Kiến trúc Frontend Core (`React 19 Vite SPA`, Tailwind CSS v4 *Calm Academic Depth*, Router DOM v7 Guards 6 roles, Axios RFC 7807, React AuthContext) + FE `MF-01` + Web Kiosk Prototype/Fallback (`OfficialExamPage.tsx`) & **Desktop Kiosk BYOD (`oral-exam-desktop-kiosk` Windows 10/11 x64, Contract `v2.0`)** + Giám thị `MF-04` + Evidence Panel Wavesurfer.js + Auth UI & Notification in-app FE-11. |

---

## ⚡ BỘ LỆNH KIỂM CHỨNG CỤC BỘ (ONE-CLICK COMMANDS)

```powershell
# 1. Khởi động Cơ sở dữ liệu PostgreSQL 16 bằng Docker (tại thư mục 05_Source_Code)
docker compose up -d postgres

# 2. Biên dịch & chạy Unit Tests Backend (.NET 8 Clean Architecture)
dotnet build backend --configuration Release
dotnet test backend --configuration Release --filter "Category!=Integration" --verbosity minimal

# 3. Kiểm chứng Frontend (React 19 Vite)
cd frontend; npm run lint; npx tsc -b; npx vitest run; npm run build; cd ..

# 4. Kiểm định chống Split-Brain, Draw.io XML, Broken Links & Taboo
python -X utf8 "D:\Đồ Án\04_Scripts_Generators\test_anti_split_brain_integrity.py"
```
