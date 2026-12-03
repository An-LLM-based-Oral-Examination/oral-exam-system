# 🏛️ TÀI LIỆU KIẾN TRÚC TỔNG THỂ HỆ THỐNG (MASTER SYSTEM ARCHITECTURE)
## HỆ THỐNG LUYỆN THI & ĐÁNH GIÁ VẤN ĐÁP BẰNG LLM CHO NGÀNH KỸ THUẬT PHẦN MỀM
### Đồ Án Tốt Nghiệp Capstone: FA26SE166 — Khoa Kỹ Thuật Phần Mềm — Đại Học FPT TP.HCM (FPT SG)

> [!NOTE]
> **THÔNG TIN DỰ ÁN & ĐỊNH DANH HỘI ĐỒNG:**
> - **Mã đề tài:** FA26SE166 | **Học kỳ:** Fall 2026 (FA26)
> - **Chuyên ngành:** Kỹ thuật Phần mềm (Software Engineering - SE) — Trường Đại học FPT TP.HCM (FPT SG)
> - **Giảng viên hướng dẫn:** ThS. Nguyễn Thị Cẩm Hương (`huongntc2@fpt.edu.vn`)
> - **Nhóm kỹ sư thực hiện & Ranh giới sở hữu (Core Engineering Team - 4 thành viên):**
>   - 🧑 **Nguyễn Quang Thành** — *Team Leader & Lead Backend Architect*: Full-stack Admin (`Admin BE + Admin FE`), BE `MF-01` & `MF-02`, BE + FE `MF-05` (`InClassShifts`), Gói BE Khảo thí & Phúc khảo 5 bước `MF-04`, Báo cáo Khảo thí Excel (`.xlsx`) & PDF ký số PKI, 3 SignalR Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`) & Vận hành VPS Production (`https://oralexam.io.vn`).
>   - 🧑 **Nguyễn Trọng Tốt** — *Backend Developer, AI Specialist & QA Lead*: AI/STT Pipeline (Gemini 1.5 Flash/Pro & Whisper), Dual Auth (`PBKDF2-SHA256`, `users.auth_version`, HttpOnly cookie `oes_refresh_session`, Rate Limiting), `MF-03` (Hai kho câu hỏi R8 & Multimodal AI), Polly/DLQ, `OneWayLockInterceptor` & Chiến lược kiểm thử toàn diện (xUnit / PostgreSQL Integration / NetArchTest).
>   - 🧑 **Phạm Nguyễn Đăng Hải** — *DB Specialist & Frontend Developer*: CSDL PostgreSQL 16 (nền tảng 38 bảng 3NF tiến hóa lên **52 bảng 3NF** theo `MF-04 v3 + v4.1`), `docker-compose.yml`, Khung Layout `PortalChrome` & FE Student Dashboard, Lớp học SV, Lịch sử, Thi thử `MF-02`, Trưởng BM `MF-03` và Khảo thí/Phúc khảo `MF-04`.
>   - 🧑 **Lê Vũ Hoàng** — *Lead Frontend Architect & Fullstack Coordinator*: Core React 19 SPA + Router DOM v7 Guards 6 roles + Tailwind CSS v4 (*Calm Academic Depth*) + React AuthContext (`BroadcastChannel` + Web Locks) + Axios RFC 7807, FE `MF-01`, Web Kiosk Prototype/Fallback (`OfficialExamPage.tsx` + `useKioskLockdown.ts`) & Desktop Kiosk (`oral-exam-desktop-kiosk`), Giám thị `MF-04`, Evidence Panel Wavesurfer.js, Auth UI & Notifications.
> - **Kiến trúc công nghệ chuẩn (`v3 + v4.1` · `2026-12-02`):**
>   - **Client Tier (2 phân hệ kết nối chung `.NET 8 API` Port `5000`):** (1) **Web Application (`React 19 Vite SPA` — Port `3000`, Đã hiện thực, chuẩn giao diện *Calm Academic Depth*)** phục vụ toàn bộ 6 vai trò RBAC (trong đó `OfficialExamPage.tsx` + `useKioskLockdown.ts` đóng vai trò **Web Kiosk Prototype/Fallback** kiểm thử tích hợp); (2) **Desktop Kiosk Application (`oral-exam-desktop-kiosk` — Repo riêng, Electron 45 + React 19 + `Oes.WindowsAgent`, Windows 10/11 x64 BYOD, Contract `v2.0`)** chuyên biệt cho luồng Thí sinh làm bài thi thật phòng thi có Giám thị `MF-04`.
>   - **Backend & Data Tier:** .NET 8 Clean Architecture 4 tầng (**33 v1 REST Controllers** chuẩn RFC 7807, **3 SignalR Hubs**, **5 Background Workers**) · PostgreSQL 16 (**52 bảng 3NF / `52 DbSet<>`** trong `OralExamDbContext`: `v3` Clean-Slate `50` bảng `InitialCleanBaseline` + `v4.1` `+2` bảng `exam_question_items`, `ticket_slot_states` `AddMf04V4MultiArchetypeAndSlotTimers`, `12` Composite FK, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`, `PostgresSchemaReconciler` fail-closed) · Google Gemini 1.5 Flash / Pro · Whisper Large-v3 STT · Cloudflare R2 Private Bucket (**không lưu/trả public `audio_url`**, dùng private `audio_object_key` / `prompt_tts_audio_key` + Presigned GET URL 5 phút cho đề thi và `STT_MSSV.webm` + SHA-256 cho bài nộp `MF-04`; Zero-R2 cho `MF-01`/`MF-02`/`MF-05`).
> - **Dòng dữ liệu học thuật xuyên suốt:** `Học kỳ → Môn học / Course Offering → Trưởng bộ môn → Giảng viên → CLO & Loại câu hỏi (7 Archetypes) → Khung đề 2 tầng (Section → Slot) → Câu hỏi APPROVED & Ngân hàng Bộ đề → Lớp → Sinh viên → Luyện tập / Thi thử / Kiểm tra trên lớp / Thi chính thức → Bài nộp → Chấm điểm → Hậu kiểm → Công bố / Lịch sử`.
> - **Lộ trình phát triển & phát hành:** `WAVE-01` (`RC-1..RC-3` Lớp học, `MF-01/02/03/05`) $\to$ `MF-04 v3` (`50` bảng 3NF, Khung đề nhiều Phần, Ngân hàng Bộ đề đa học kỳ, EO 5 bước, Desktop Kiosk BYOD — **Đã hoàn tất lõi BE/FE/Kiosk**) $\to$ **`MF-04 v4.1` (`52` bảng 3NF, 7 `QuestionArchetype`, đồng hồ 2 tầng Section cứng `carry-over = 0` + Slot carry-over nội bộ, Pre-Cache Audio R2 Private, Writing auto-save 2 lớp — Đang thi công/đồng bộ song song BE↔FE↔Kiosk)** $\to$ Đợt 2 `v4.2` (Audio-Native/Cross-Check/Pre-gen TTS) & Đợt 3 `v4.3` (AI Roleplay).
> - **Vị thế tài liệu:** **Bản Kiến Trúc Tối Thượng — Nguồn Sự Thật Duy Nhất (Single Source of Truth)** hợp nhất toàn bộ đặc tả hệ thống, dẫn chiếu chi tiết sang [ERD_DATABASE_DESIGN.md](../02_database/ERD_DATABASE_DESIGN.md), [API_CONTRACT_AND_INTEGRATION_GUIDE.md](../03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md), [MF04_API_CONTRACT_V4_1.md](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v1.1`) và [MF04_API_CONTRACT_V4_1.md](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v2.0`).

### 🧭 Nguyên Tắc Đọc Tài Liệu: Tách Bạch Đặc Tả Mục Tiêu & Trạng Thái Cổng Phát Hành Hiện Tại

> [!IMPORTANT]
> **CẤM NGỘ NHẬN PRODUCTION-READY — PHÂN TÁCH RÕ ĐẶC TẢ MỤC TIÊU VÀ HIỆN TRẠNG NGHIỆM THU (`2026-12-02`):**
> Tài liệu này định nghĩa **kiến trúc và đặc tả nghiệp vụ chuẩn (`v3 + v4.1`) mà hệ thống phải đạt**, tách biệt hoàn toàn với **trạng thái hiện thực và cổng nghiệm thu phát hành tại thời điểm hiện tại**:
> - **Đã hoàn tất & kiểm chứng thực tế trên nhánh hiện hành:**
>   1. **Backend `.NET 8` (`52 DbSet<>`, `33` v1 Controllers, `2` active EF migrations):** Đã hoàn thiện lõi `MF-01..05` + `MF-04 v3` (Khung đề 2 tầng, Ngân hàng Bộ đề, EO 5 bước, BYOD device binding) và triển khai nâng cấp additive `MF-04 v4.1` (`InitialCleanBaseline` + `AddMf04V4MultiArchetypeAndSlotTimers`); đạt Release build `0 Error / 0 Warning` và pass toàn bộ bộ unit test (xem báo cáo cập nhật tại [agent-coordination/CURRENT_TASK.md](../agent-coordination/CURRENT_TASK.md)).
>   2. **Web SPA (`frontend/`) & Desktop Kiosk (`oral-exam-desktop-kiosk`):** Web SPA (`React 19 Vite`) và Desktop Kiosk BYOD Windows 10/11 x64 (`Electron 45` + `Oes.WindowsAgent`) đã triển khai đầy đủ trên nền Contract `v1.1` (`v3`) và đang đồng bộ mở rộng additive theo Contract `v2.0` (`v4.1`).
> - **Đang tiếp tục hoàn thiện / Cổng vận hành trước Go-Live VPS:**
>   1. **Đồng bộ hoàn tất `MF-04 v4.1` (Đợt 1):** Hoàn thiện đầy đủ UI & E2E cho `STIMULUS_MULTI_ORAL`, `TEXT_WRITING` (auto-save 3s local / 45–60s DB), đồng hồ cứng Slot (`allow_slot_carry_over`), Pre-Cache Audio R2 Private `AES-256-GCM` tại Lobby.
>   2. **Đợt 2 (`v4.2`) & Đợt 3 (`v4.3`) là lộ trình mở rộng kế tiếp:** `ORAL_CLOZE_READ_ALOUD` (`AUDIO_NATIVE_RUBRIC`), `ORAL_REPRODUCTION` (`CROSS_BLOCK_CHECK`), `AUDIO_PROMPT_ORAL` (Pre-gen TTS R2) và `AI_ROLEPLAY` đã khóa schema/contract từ `v4.1`, sẽ hiện thực hóa runtime AI ở Đợt 2 & Đợt 3.
>   3. **Cổng hạ tầng VPS Production (`103.90.226.9` $\leftrightarrow$ `https://oralexam.io.vn`):** Yêu cầu pass trọn vẹn CI PostgreSQL 16 integration, pre-flight backup `pg_dump -Fc`, cấu hình `.env` PKI certificate và smoke test sau deploy cùng revision.

---

## 📑 MỤC LỤC TÀI LIỆU TOÀN DIỆN (8 PHẦN CỐT LÕI)

- [Phần 1: Tổng Quan Đề Tài & Bảng Khóa Thông Số Kỹ Thuật Bất Biến](#phan-1)
  - [1.1. Bối cảnh & Tuyên ngôn Kiến trúc Enterprise](#phan-11)
  - [1.2. Bảng Khóa Thông Số Nghiệp Vụ & Kỹ Thuật Bất Biến (System Invariants)](#phan-12)
  - [1.3. Ma Trận Ngăn Xếp Công Nghệ Đa Ngôn Ngữ (Polyglot Tech Stack)](#phan-13)
- [Phần 2: Sơ Đồ C4 Component & System Context](#phan-2)
  - [2.1. Sơ Đồ C4 System Context & Component (Mermaid)](#phan-21)
  - [2.2. Phân Tích Ranh Giới Kỹ Thuật & Nguyên Tắc Zero-Trust](#phan-22)
- [Phần 3: Sơ Đồ Kiến Trúc Hệ Thống Tổng Thể Theo Chiều Dọc (Top-to-Bottom Flowchart TD)](#phan-3)
  - [3.1. Sơ Đồ Kiến Trúc Hệ Thống 5 Tầng Chiều Dọc (Mermaid)](#phan-31)
  - [3.2. Phân Tích Kỹ Thuật Chuyên Sâu 5 Tầng Hệ Thống](#phan-32)
- [Phần 4: Kiến Trúc Phân Tầng Clean Architecture 4 Tầng & Hệ Sinh Thái 2 Client](#phan-4)
  - [4.1. Sơ Đồ Phân Tầng Clean Architecture (.NET 8 + React 19 SPA & Desktop Kiosk)](#phan-41)
  - [4.2. Ranh Giới 4 Tầng & Nguyên Lý Đảo Ngược Phụ Thuộc (DIP)](#phan-42)
- [Phần 5: Sơ Đồ Hạ Tầng Mạng & Triển Khai Docker/Nginx Topology](#phan-5)
  - [5.1. Sơ Đồ Mạng & Containerization Topology (Mermaid)](#phan-51)
  - [5.2. Bảng Phân Bổ Cổng Mạng, Vùng Cách Ly & Chính Sách Tường Lửa](#phan-52)
  - [5.3. Cấu Hình Reverse Proxy, Quy Trình CD An Toàn & Lộ Trình Phát Hành 2 Đợt](#phan-53)
- [Phần 6: Luồng Dữ Liệu Tương Tác Của 5 Main Flows (MF-01 → MF-05) & Bộ Quy Tắc Follow-up Phân Tầng](#phan-6)
  - [6.1. Sơ Đồ Tổng Quan Luồng Dữ Liệu 5 Main Flows (Mermaid)](#phan-61)
  - [6.2. Ma Trận So Sánh Toàn Diện 5 Main Flows](#phan-62)
  - [6.3. Đặc Tả Chuyên Sâu Cơ Chế Follow-up & Bộ Quy Tắc Kích Hoạt Follow-up Chuẩn Hóa](#phan-63)
  - [6.4. Đặc Tả Chi Tiết Từng Luồng Nghiệp Vụ, Phân Làn Trách Nhiệm & Sơ Đồ Thuật Toán (MF-01 → MF-04)](#phan-64)
  - [6.5. Sơ Đồ Tuần Tự Tương Tác Chi Tiết 4 Core Main Flows (Sequence Diagrams)](#phan-65)
    - [6.5.1. MF-01: Luyện Tập Vấn Đáp Tự Do (Interactive Practice)](#phan-651)
    - [6.5.2. MF-02: Thi Thử Vấn Đáp Bấm Giờ (Timed Mock Exam)](#phan-652)
    - [6.5.3. MF-03: Quản Lý Ngân Hàng Câu Hỏi & Barem Rubric 10.0 (Question Studio)](#phan-653)
    - [6.5.4. MF-04: Thi Thật Phòng Lab Desktop Kiosk, Công Bố Điểm & Phúc Khảo 5 Bước](#phan-654)
  - [6.6. Xử Lý 4 Cạnh Biên Nghiệp Vụ Đặc Thù (Edge-Cases Resolution)](#phan-66)
  - [6.7. Luồng Nghiệp Vụ Bổ Trợ: Phân Cấp Học Thuật 4 Tầng, Advisory Lock Sĩ Số & Enrollment Gate (R5)](#phan-67)
  - [6.8. Luồng Nghiệp Vụ MF-05: Ca Thi Trong Lớp Theo CLO/Độ Khó, Tự Bốc Chống Trùng, TOTP 5 Phút & Chốt Điểm FINALIZED (R6)](#phan-68)
- [Phần 7: Kiến Trúc Phòng Thủ 4 Tầng Chịu Tải & Chống Mất Dữ Liệu (Zero Data Loss)](#phan-7)
  - [7.1. Sơ Đồ Cơ Chế Phòng Thủ 4 Tầng Liên Hoàn (Mermaid)](#phan-71)
  - [7.2. Phân Tích Kỹ Thuật Từng Tầng Chống Chịu Sự Cố](#phan-72)
- [Phần 8: Ma Trận Cổng Mạng, Ranh Giới Bảo Mật & Danh Mục Mã Lỗi RFC 7807](#phan-8)
  - [8.1. Ma Trận Cổng Mạng & Ranh Giới Phân Vùng Bảo Mật](#phan-81)
  - [8.1.1. Ma Trận Phân Quyền Vai Trò Người Dùng (RBAC Authorization Matrix)](#phan-811)
  - [8.2. Danh Mục Mã Lỗi Chuẩn Hóa RFC 7807 (ProblemDetails Matrix)](#phan-82)
  - [8.3. Cam Kết Mức Độ Dịch Vụ & Mục Tiêu Hiệu Năng (SLA & Latency Targets)](#phan-83)

---

## <a id="phan-1"></a>📌 PHẦN 1: TỔNG QUAN ĐỀ TÀI & BẢNG KHÓA THÔNG SỐ KỸ THUẬT BẤT BIẾN

### <a id="phan-11"></a>1.1. Bối Cảnh & Tuyên Ngôn Kiến Trúc Enterprise
Thi vấn đáp (Oral Examination / Viva Voce) là hình thức đánh giá học thuật có độ tin cậy và giá trị sư phạm cao nhất trong ngành Kỹ thuật Phần mềm (Software Engineering), giúp kiểm tra trực tiếp phản xạ tư duy, khả năng lập luận kiến trúc và chiều sâu chuyên môn của sinh viên. Tuy nhiên, rào cản lớn nhất của hình thức này là sự tốn kém tài nguyên giảng viên, tính chủ quan trong quá trình đánh giá và áp lực tâm lý cho người học.

Đề tài **FA26SE166** giải quyết triệt để bài toán trên bằng cách xây dựng hệ thống luyện thi và khảo thí vấn đáp thông minh theo chuẩn công nghiệp:
1. **Chuẩn hóa khung đánh giá:** Ứng dụng mô hình tư duy Chain-of-Thought (CoT) của Google Gemini 1.5 Flash/Pro kết hợp Barem Rubric 10.0đ phân tách tiêu chí theo 6 mức độ nhận thức của thang đo Bloom.
2. **Kỹ thuật âm thanh kép:** Kết hợp nhận dạng giọng nói tức thời Client-side (< 0.5s) bằng Web Speech API cho giai đoạn tự luyện và bóc băng Server-side chính xác cao bằng OpenAI Whisper Large-v3 kèm mốc thời gian (timestamps) cho kỳ thi thật phòng Lab.
3. **Phòng thủ dữ liệu tuyệt đối (Zero Data Loss):** Kiến trúc phân tách tiếp nhận và xử lý (Decoupled Ingestion & Worker), ghi đĩa tức thời Persist-First (< 100ms), điều tiết bộ nhớ RAM qua Bounded Channel 1,000 slots, tự phục hồi qua Polly Retry và cách ly lỗi an toàn qua Dead-Letter Queue (DLQ).
4. **Bảo chứng pháp lý khảo thí:** Khóa điểm một chiều (One-Way Lock) bằng EF Core Database Interceptors ở cấp độ CSDL, niêm phong băng ghi âm `STT_MSSV.webm` bằng mã băm cryptographic SHA-256 trên Cloudflare R2 Zero-Egress.

### <a id="phan-12"></a>1.2. Bảng Khóa Thông Số Nghiệp Vụ & Kỹ Thuật Bất Biến (System Invariants)

Bảng dưới đây là **Cam kết Kỹ thuật Bất biến (Non-Negotiable System Invariants)** được nhóm kỹ sư trưởng khóa cứng trên toàn bộ hệ thống:

| STT | Tham số / Cơ chế kỹ thuật | Giá trị khóa cứng | Ý nghĩa nghiệp vụ & Hành vi kỹ thuật | Mã trạng thái / Mã lỗi phản hồi |
|:---:|:---|:---:|:---|:---:|
| 1 | **Frontend Web Port** | `3000` (Internal) | Nginx Reverse Proxy trỏ toàn bộ traffic trang chủ, static assets và SPA Router sang container Web SPA `React 19 Vite` (*Calm Academic Depth*, đã hiện thực cho 6 vai trò RBAC & Web Kiosk Prototype `OfficialExamPage.tsx`). | `HTTP 200 OK` |
| 2 | **Backend API Port** | `5000` (Internal) | Nginx chuyển hướng toàn bộ `/api/v1/*` (**33 v1 REST Controllers** RFC 7807) và nâng cấp giao thức WebSocket 3 Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`) sang ASP.NET Core 8 Kestrel Server. | `HTTP 200` / `202` / `WSS` |
| 3 | **Database Port & Schema** | `5432` (Internal) | Cổng nội bộ PostgreSQL 16 trong Docker network `oralexam-net` (**CẤM TUYỆT ĐỐI mở ra Internet**): **52 bảng 3NF (`52 DbSet<>`)** — nâng cấp từ nền 38 bảng $\to$ `v3` (`50` bảng Clean-Slate `InitialCleanBaseline`) $\to$ `v4.1` (`+2` bảng `exam_question_items`, `ticket_slot_states`), `12` Composite FK, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)` & `PostgresSchemaReconciler` fail-closed. | Npgsql TCP Pool |
| 4 | **Cổng Ghi Danh & Hạn Ngạch Thi Thử (MF-01/MF-02)** | `Enrollment Gate` + `max_mock_exams_per_day` (GMT+7) | SV bắt buộc đang `enrolled` vào lớp active của môn active mới được vào `MF-01`/`MF-02` (`StudentCourseAccess` $\to$ `HTTP 403`). `MF-02` bốc câu hỏi theo cấu trúc đề và ma trận Bloom (`ExamStructure` active) do Trưởng BM quản lý (**sinh viên không tự chọn độ khó**, thiếu cấu trúc trả `HTTP 409`), hỗ trợ tạm dừng đồng hồ (`paused_at`), và giới hạn lượt ngày theo môn `max_mock_exams_per_day` (GMT+7, không khóa cứng K=3) qua `PostgreSqlQuotaService`. | `HTTP 403` / `409` / `429` |
| 5 | **Khóa điểm 1 chiều (MF-04 & MF-05)** | `is_locked = true` | `MF-04`: Cán bộ Khảo thí bấm Công bố điểm (`POST /api/v1/official-exams/shifts/{shiftId}/publish-grades`); `MF-05`: Giảng viên đứng lớp bấm Chốt điểm (`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades`). `OneWayLockInterceptor` chặn 100% lệnh `UPDATE`/`DELETE` ở mức CSDL (`HTTP 403`). Ngoại lệ hợp lệ duy nhất ở `MF-04`: Phúc khảo 5 bước do Cán bộ Khảo thí điều phối ($\le 24$ bài/GV, độc lập Giám khảo đầu) và phê duyệt quyết định cuối cùng. | `HTTP 403 Forbidden` |
| 6 | **Quản lý CLO 3NF, Barem Rubric & Phê duyệt (MF-03)** | $\sum \text{Tiêu chí} \equiv 10.0\text{đ}$ & Chặn xóa CLO đang tham chiếu (`HTTP 409`) | `CourseClo` (`course_clos`: `clo_code`, `description`, `bloom_level`, `order_index`, `is_active`) do `department_head` quản lý CRUD trên môn phụ trách (code hiện tại cũng mở quyền cho `admin`); **CLO đã được câu hỏi hoặc cấu trúc đề tham chiếu bị chặn xóa cứng (`HTTP 409 Conflict`)**, chỉ chuyển `is_active = false` và FE bắt buộc giải thích rõ lỗi này. Tách 2 luồng câu hỏi R8 (`practice_questions` vs `exam_questions`), Model Answer $\ge 50$ ký tự, Barem $\sum \equiv 10.0\text{đ}$ (`HTTP 422`), Trưởng BM duyệt `APPROVED` $\to$ `OFFICIAL` $\to$ `HANDED_OVER`. | `HTTP 409` / `422` |
| 7 | **Dung lượng Bounded Channel & 5 Workers** | `1,000 slots` (`x12` Parallel) | Hàng đợi RAM trung chuyển (`BoundedChannelFullMode.Wait`) kết hợp **5 Background Workers** (`GradingQueueWorker` x12, `InClassShiftAutoCloseWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker`, `OfficialExamDlqReplayWorker`). | Backpressure Control |
| 8 | **Chính sách Polly Retry** | `2s → 4s → 8s` | Tự động thử lại cuộc gọi Gemini AI / Whisper STT khi gặp sự cố chập chờn mạng hoặc quá tải API (`HTTP 429`/`503`), tối đa 3 lần với hệ số mũ. | Exponential Backoff |
| 9 | **Tần suất quét Dead-Letter Queue** | `5 phút / lần` | Tiến trình nền `OfficialExamDlqReplayWorker` định kỳ 5 phút quét bảng `dead_letter_queues` để tự động chấm bù. Phân quyền: Admin quản trị & replay DLQ cho `MF-01`/`MF-02`; Cán bộ Khảo thí quản trị & replay DLQ cho `MF-04`; Trưởng Bộ Môn tuyệt đối KHÔNG can thiệp DLQ. | Zero Data Loss 100% |
| 10 | **Định danh & Bảo mật Media R2 (`MF-04`)** | `STT_MSSV.webm` + Private `audio_object_key` | Chỉ dành riêng cho thi thật `MF-04` (`Zero-R2` cho `MF-01`/`MF-02`/`MF-05`): bài làm lưu `STT_MSSV.webm` + SHA-256 (tách chỉ số `_I{itemOrder}` cho câu hỏi con); file audio ngữ liệu đề (`exam_questions.audio_object_key`, `exam_question_items.prompt_tts_audio_key`) giữ trong R2 **private bucket** (**không lưu/trả public `audio_url`**), chỉ cấp Presigned GET URL `TTL = 5 phút` tại Lobby. | SHA-256 Seal & Private Presigned URL |
| 11 | **Quy tắc Follow-up MF-01 (Luyện tập)** | `Admin cấu hình (1-5 câu, mặc định 2); Per-Q khi 4.0-8.0đ, Full-Session không` | Giảng viên KHÔNG cấu hình follow-up trong `MF-01`. Admin cấu hình qua `system_configs` (1–5 câu, mặc định 2; progressive 3–10; buffer 10–300s mặc định 60s). `[Per-Question]`: On-Demand + Anti-3-Consecutive, kích hoạt follow-up A2 khi $4.0 \le \text{Score} \le 8.0$. `[Full-Session]`: Progressive 3–10 câu Dễ $\to$ Khó, KHÔNG follow-up. Zero-R2. | Admin System Config & Score 4.0-8.0 Gate |
| 12 | **Quy tắc Follow-up MF-02, MF-04 & MF-05** | `MF-02: SV chọn; MF-04: 100% Trưởng BM theo Slot; MF-05: 100% GV đứng lớp` | `MF-02`: SV tự chọn Có/Không Follow-up (bù điểm theo `ComputeEffectiveQuestionScore`, không theo 4.0–8.0). `MF-04`: 100% Trưởng BM cấu hình trực tiếp trên từng **Slot** của Khung đề 2 tầng (`exam_structure_slots`: `has_follow_up`, `1–5` câu, `input_mode`, `transcript_buffer_seconds`; cắt bỏ hoàn toàn khỏi màn Khảo thí; bắt buộc `false` với `TEXT_WRITING`). `MF-05`: Chỉ GV trực tiếp phụ trách lớp (`Class.LecturerId`) cấu hình (`has_follow_up`, 1–5 câu, mặc định 2; bù điểm `ComputeEffectiveQuestionScore`, bấm Bỏ qua giữ điểm chính). | Ma trận Follow-up 3 bên |
| 13 | **Instant Feedback Thi Thử (MF-02)** | `Scorecard CLO & History` | Nộp bài thi thử trả về Instant Scorecard theo CLO & tiêu chí Rubric, lưu vĩnh viễn vào `mock_exam_sessions` (nguồn đề `practice_questions`). Hỗ trợ tạm dừng/tiếp tục đồng hồ (`paused_at`); hết giờ tự nộp, câu chưa làm bỏ trống không chấm. | `HTTP 200 OK` |
| 14 | **Desktop Kiosk BYOD, 7 Archetypes & Đồng hồ 2 Tầng (`MF-04 v3 + v4.1`)** | `oral-exam-desktop-kiosk` (Contract `v2.0`) + Section cứng (`carry-over = 0`) | Ứng dụng Windows 10/11 x64 BYOD **`oral-exam-desktop-kiosk`** (`Electron 45 + React 19 + Oes.WindowsAgent`; Web `OfficialExamPage.tsx` là bản dự phòng): khóa vé theo thiết bị (**`X-Device-Id` + `X-Kiosk-Session-Token`**, bỏ ràng buộc cứng `ip_address`, đổi máy qua `unlock-device` của Khảo thí + Fast-Forward 2 tầng `Section → Slot`), chống gian lận trong phạm vi app (12 `AntiCheatEventType`, `blur > 3` $\to$ `LOCKED`), hỗ trợ **7 `QuestionArchetype`**, Pre-Cache Audio R2 Private `AES-256-GCM` tại Lobby, Writing auto-save 2 lớp (`3s` local / `45–60s` DB), **Đồng hồ 2 tầng** (`Section` cứng tuyệt đối `carry-over = 0`; `Slot` tùy chọn strict + `allow_slot_carry_over` nội bộ Section, ân hạn `5s` $\to$ `409 SLOT_LOCKED`/`SECTION_LOCKED`). | BYOD Device Guard & 2-Tier Timer |
| 15 | **AI Chấm Ngầm, Publish Điểm & Phúc Khảo 5 Bước (MF-04)** | `0% điểm tại Kiosk`, `Publish`, `Appeal <= 24 bài/GV` | Nộp bài Persist-First $< 100\text{ms}$ (`SUBMITTED`, `HTTP 202 Accepted`), xóa dữ liệu tạm cục bộ & khóa Kiosk (**0% hiện điểm tại chỗ, 0% khiếu nại tại chỗ**); AI chấm ngầm chuyển Giám khảo hậu kiểm; Khảo thí (`ShiftMutationGuard`) mở xuất bản đề, import DSSV, bấm Công bố điểm 1 lần kích hoạt One-Way Lock, xuất báo cáo **Excel (`.xlsx`) & PDF ký số PKI**; Phúc khảo 5 bước (trong hạn 3 ngày) 100% do `examination_officer` điều phối ($\le 24$ bài/GV, loại trừ Giám khảo đầu). | `HTTP 200` / `202` |
| 16 | **Chốt chặn AI Doubt Guard & Evidence Panel (MF-04)** | `conf < 0.70 OR is_suspicious` | Cổng Hậu kiểm Giám khảo cung cấp Evidence Panel (`AudioURL` R2, Transcript Whisper gốc, AI CoT) và chia 2 nhóm: Nhóm 1 (`confidence_score < 0.70`, `is_suspicious == true` hoặc fail) bắt buộc nghe Waveform Player và nhập `override_reason` khi sửa điểm; Nhóm 2 rà soát nhanh. | Doubt Guard Priority Queue |
| 17 | **Timeout Không Tương Tác MF-01 (Inactivity Timeout)** | `5 phút (SessionInactivityTimeoutMinutes = 5)` | Cập nhật `last_activity_at` sau mỗi tương tác `MF-01`. Quá 5 phút không tương tác tự động đóng phiên (`status = 'completed'`), bảo toàn điểm câu đã làm (Progressive câu trống tính 0đ); gọi tiếp trả `HTTP 410 Gone`. | `HTTP 410 Gone` |
| 18 | **Hình ảnh đính kèm câu hỏi thủ công & Multimodal AI (MF-03)** | `PNG/JPG/WEBP <= 5MB, Magic Bytes, Manual-Only` | Chỉ câu hỏi `source == 'manual'` được đính kèm sơ đồ kỹ thuật qua `POST /api/v1/questions/upload-image` (kiểm tra Magic Bytes `HTTP 413`/`415`, kèm `image_description`) phục vụ `GeminiAiGradingService` suy luận đối chiếu thị giác Multimodal CoT. | `HTTP 200` / `413` / `415` |
| 19 | **Ca Thi Trong Lớp MF-05 (`SELECTED_CLOS` & Ẩn Điểm SV Trước `FINALIZED`)** | `Class.LecturerId`, `ALL_COURSE_BANK \| SELECTED_CLOS`, `FINALIZED` | Chỉ GV trực tiếp phụ trách lớp (`Class.LecturerId`) sở hữu ca; chọn `1–10` câu/SV, `selected_difficulties` (`easy|medium|hard`) và nguồn đề `ALL_COURSE_BANK` hoặc `SELECTED_CLOS` (`GET .../pool-stats`, đã triển khai BE & FE, chặn `HTTP 422` nếu `selected_clo_ids.Count > N` hoặc thiếu câu; giữ đọc tương thích ngược `SELECTED_POOL`); TOTP 6 ký tự 300s + Grace 30–60s; bốc đề cố định Anti-Collision; `GradingQueueWorker` (`x12`) đẩy điểm real-time qua `/hubs/in-class-shift` **chỉ cho GV**; khi làm bài **SV chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có)**, còn **con số điểm & nhận xét của SV chỉ hiện sau khi GV bấm Chốt điểm (`FINALIZED`, `is_locked = true`)**. | `HTTP 200` / `202` / `422` |
| 20 | **Xác Thực Kép (Dual Auth) & Khóa Sĩ Số Lớp** | `PBKDF2-SHA256`, `auth_version`, `Advisory Lock` | Google OAuth 2.0 PKCE hoặc Password `PBKDF2-SHA256` (`mustChangePassword = true`, cấm tự đăng ký công khai); `users.auth_version` thu hồi tức thì JWT/Refresh Token khi khóa user/đổi mật khẩu/đổi role; unique index không phân biệt hoa thường (`email`/`username`/`student_code`); HttpOnly cookie `oes_refresh_session`; Rate Limiting phân nhóm; PostgreSQL transaction-scoped advisory lock theo `classId` chống vượt sĩ số khi `classes/join`. | `HTTP 401` / `403` / `409` |

### <a id="phan-13"></a>1.3. Ma Trận Ngăn Xếp Công Nghệ Đa Ngôn Ngữ (Polyglot Tech Stack)

```mermaid
flowchart TD
    subgraph Presentation_Tier ["1. Tầng Trình Diễn & 2 Phân Hệ Client (Presentation & Dual-Client Tier)"]
        direction LR
        FE_Core["Web Application (Port 3000 - Đã hiện thực)<br><b>React 19 (Vite) · Router v7</b><br>Tailwind CSS v4 (Calm Academic Depth) · 6 Roles<br>Web Kiosk Prototype: OfficialExamPage.tsx"]
        Desktop_Kiosk["Desktop Kiosk App (Implemented — Repo riêng)<br><b>oral-exam-desktop-kiosk (Windows 10/11 x64 BYOD)</b><br>Electron 45 + Oes.WindowsAgent · Contract v2.0<br>Device Binding · AES-256-GCM Pre-Cache · 2-Tier Timer"]
        FE_Voice["Client Speech & Rich UI<br><b>Web Speech API (&lt; 0.5s STT/TTS)</b><br>React AuthContext (BroadcastChannel + Web Locks) · shadcn/ui · Wavesurfer.js"]
    end

    subgraph Backend_Tier ["2. Tầng Dịch Vụ Cốt Lõi (Core Backend Service Tier - Port 5000)"]
        direction LR
        BE_Core["Clean Architecture 4 Tầng<br><b>.NET 8 Web API (C# 12)</b><br>33 v1 Controllers RFC 7807 · 5 Workers"]
        BE_CQRS["Orchestration & Validation<br><b>MediatR 12 (CQRS)</b><br>FluentValidation 11 · Polly 8 (2-4-8s)"]
        BE_Queue["In-Memory Bounded Channel<br><b>System.Threading.Channels</b><br>1,000 Slots RAM · Worker Parallel x12"]
        BE_Realtime["Real-Time Engine (3 SignalR Hubs)<br><b>ASP.NET Core SignalR</b><br>/hubs/practice · /hubs/in-class-shift · /hubs/anti-cheat"]
    end

    subgraph Data_Tier ["3. Tầng Dữ Liệu & Lưu Trữ (Data Persistence & Storage Tier)"]
        direction LR
        DB_Relational[("PostgreSQL 16 (Port 5432 Internal)<br><b>Entity Framework Core 8</b><br>52 Bảng 3NF (52 DbSet · v3 50 + v4.1 +2)<br>12 Composite FK · NULLS NOT DISTINCT · fillfactor=80")]
        Storage_R2[("Cloudflare R2 Private Object Storage<br><b>S3 API Compatible (Zero Public audio_url)</b><br>Presigned GET 5m (Đề/TTS) · STT_MSSV.webm + SHA-256 (MF-04)")]
    end

    subgraph AI_Tier ["4. Cụm Trí Tuệ Nhân Tạo & Xử Lý Tiếng Nói (AI & Speech Intelligence)"]
        direction LR
        AI_LLM["Google Gemini AI Cluster<br><b>Gemini 1.5 Flash (CoT Rubric)</b><br>Gemini 1.5 Pro (Multimodal Lab)"]
        AI_STT["Server Speech-to-Text<br><b>OpenAI Whisper Large-v3</b><br>Word Timestamps · GPU Acceleration"]
    end

    subgraph Security_Tier ["5. Ranh Giới Bảo Mật & Ingress (Security & Network Ingress)"]
        direction LR
        Sec_Ingress["Ingress Reverse Proxy<br><b>Nginx 1.25 Alpine</b><br>https://oralexam.io.vn · HSTS · Route Split"]
        Sec_WAF["Edge Security & DDoS<br><b>Cloudflare Anycast WAF</b><br>TLS 1.3 · Tiered Rate Limiting"]
        Sec_Auth["Xác Thực Kép (Dual Auth)<br><b>Google OAuth 2.0 PKCE & PBKDF2-SHA256</b><br>users.auth_version · HttpOnly oes_refresh_session"]
    end

    Security_Tier --> Presentation_Tier
    Presentation_Tier --> Backend_Tier
    Backend_Tier --> Data_Tier
    Backend_Tier --> AI_Tier
```

---

## <a id="phan-2"></a>📐 PHẦN 2: SƠ ĐỒ C4 COMPONENT & SYSTEM CONTEXT

### <a id="phan-21"></a>2.1. Sơ Đồ C4 System Context & Component (Mermaid)

Sơ đồ mô hình hóa toàn diện các tác nhân con người, ranh giới hệ thống 2 Client, các khối thành phần cốt lõi và hệ thống dịch vụ ngoại vi:

```mermaid
flowchart TD
    subgraph Human_Actors ["Tác Nhân Người Dùng (Google OAuth 2.0 PKCE & Tài khoản Nhà trường cấp PBKDF2-SHA256)"]
        Student["Sinh viên SE (ACT-01 / student)<br>• Bắt buộc enrolled lớp active để vào MF-01 & MF-02 (HTTP 403)<br>• Vào Lớp bằng mật khẩu (advisory lock) & Thi trong lớp bằng TOTP 5m (chỉ xem điểm sau FINALIZED)<br>• Thi thật MF-04 trên oral-exam-desktop-kiosk (BYOD Contract v2.0) / Web Fallback & Phúc khảo 5 bước"]
        Instructor["Giảng viên / Giám khảo (ACT-02 / lecturer)<br>• Nhận phân công môn (course_lecturers), tạo Lớp & cấp mật khẩu lớp<br>• Chỉ GV phụ trách lớp (Class.LecturerId) điều khiển Ca thi MF-05 (ALL_COURSE_BANK | SELECTED_CLOS), xem điểm AI real-time & chốt sổ FINALIZED<br>• Soạn đề 2 kho độc lập R8 & Bộ đề (phân công + chủ động theo Phần->Slot); Hậu kiểm Evidence Panel & Chấm lại phúc khảo (&le; 24 bài/GV)"]
        DeptHead["Trưởng Bộ Môn (ACT-04 / department_head)<br>• Quản lý môn học, CLOs (course_clos 3NF), CourseQuestionType (7 Archetypes), Khung đề 2 tầng (Section->Slot, ∑=10.00) & Phân công GV<br>• Quản lý Ngân hàng Bộ đề đa học kỳ, Đề mẫu, Lọc trùng nạp kho kỳ sau (70-80%), duyệt & bàn giao HANDED_OVER<br>• 100% thẩm quyền cấu hình Follow-up, InputMode, Timer & Media Policy trên từng Slot MF-04 (Cắt bỏ DLQ & duyệt phúc khảo)"]
        ExamOfficer["Cán bộ Khảo thí (ACT-05 / examination_officer)<br>• EO 5 bước: Tạo kỳ FE/RE & Import DSSV -> Tạo ca (max_seats 24, trần 1-40, ShiftMutationGuard) -> Yêu cầu & nhận bàn giao đề (Strict Gate Q7)<br>• Random chia phòng cân bằng ca cuối, phát đề không trùng (session_set_id 3NF), mở khóa thiết bị BYOD, Công bố điểm One-Way Lock & Excel/PDF PKI<br>• Điều phối 100% Phúc khảo 5 bước (&le; 24 bài/GV, trừ Giám khảo đầu) & Giám sát/Replay DLQ MF-04"]
        Proctor["Giám thị coi thi (ACT-06 / proctor)<br>• Chỉ điểm danh STT (SeatNumber 1..max_seats, chuẩn 24, tối đa 40), đối chiếu thẻ SV/CCCD<br>• Báo cáo vi phạm an ninh vào exam_anti_cheat_logs + /hubs/anti-cheat<br>• (Cấm mở/đóng ca, xuất bản đề, mở khóa BYOD, reset máy, import DSSV hay xem/sửa điểm)"]
        Admin["Quản trị viên Hệ thống (ACT-03 / admin)<br>• Quản trị user (mustChangePassword=true, khóa/mở tăng auth_version, gán 6 roles)<br>• Chuỗi học thuật: Tạo/sửa Semester -> Tạo Course -> Gán Trưởng BM (department_head_user_id)<br>• Cấu hình MF-01 (system_configs), Quota MF-02 theo môn & Giám sát/Replay DLQ MF-01/02/05"]
    end

    subgraph Presentation_Tier ["Tầng Trình Diễn (Dual-Client Tier kết nối chung API Port 5000)"]
        WebPortal["1. Web Application (React 19 Vite SPA - Port 3000 - Đã hiện thực)<br>• Chuẩn giao diện Calm Academic Depth cho toàn bộ 6 vai trò RBAC<br>• Phục vụ MF-01, MF-02, MF-03, MF-05 & Quản trị/Khảo thí/Giám thị/Hậu kiểm/Portal MF-04<br>• Web Kiosk Prototype/Fallback: OfficialExamPage.tsx + useKioskLockdown.ts"]
        LabKiosk["2. Desktop Kiosk App (oral-exam-desktop-kiosk — Windows 10/11 x64 BYOD, Contract v2.0)<br>• Electron 45 + React 19 + Oes.WindowsAgent cài trên laptop cá nhân SV có Giám thị<br>• Khóa vé theo thiết bị (X-Device-Id + X-Kiosk-Session-Token), chống gian lận trong app (blur &gt; 3 -> LOCKED)<br>• Đồng hồ 2 tầng (Section cứng carry-over=0; Slot carry-over nội bộ), Pre-Cache R2 AES-256-GCM, Writing Auto-Save 3s/45-60s"]
        ClientSpeech["Web Speech Engine (Client STT / TTS)<br>• STT tiếng Việt độ trễ cực thấp dưới 0.5s<br>• TTS đọc to câu hỏi và nhận xét"]
    end

    subgraph Core_Backend ["Tầng Dịch Vụ Cốt Lõi (.NET 8 Clean Architecture API - Port 5000)"]
        APIGateway["ASP.NET Core 8 Web API Gateway (33 v1 Controllers RFC 7807)<br>• Dual Auth (auth_version, HttpOnly oes_refresh_session, Campus NAT Rate Limit theo userId)<br>• Enrollment Gate (StudentCourseAccess -> HTTP 403), ShiftMutationGuard & Sharded Advisory Locks<br>• Fail-closed JWT_SIGNING_KEY & CORS https://oralexam.io.vn"]
        SignalRHub["3 SignalR Core Hubs<br>• /hubs/practice (PracticeHub)<br>• /hubs/in-class-shift (InClassShiftHub - đẩy điểm real-time cho GV)<br>• /hubs/anti-cheat (AntiCheatHub - giám sát an ninh phòng thi)"]
        ValidationPipe["FluentValidation & Concurrency Guards<br>• Barem Rubric ∑=10.0đ, Khung đề ∑max_points=10.00, DAG context_source_slot, SELECTED_CLOS (HTTP 422)<br>• PostgreSQL Quota Guard GMT+7 (HTTP 429) & Advisory Lock Sĩ Số Lớp<br>• Non-Duplicate Guard: uq_tickets_shift_session_set & PG 16 NULLS NOT DISTINCT"]
        BoundedQueue["Bounded Channel In-Memory Queue<br>• Hàng đợi 1,000 slots phân tách Ingestion & Worker<br>• Chế độ Backpressure: BoundedChannelFullMode.Wait"]
        BgWorker["5 Background Hosted Workers (FOR UPDATE SKIP LOCKED)<br>• GradingQueueWorker (Parallel x12) & InClassShiftAutoCloseWorker<br>• OfficialExamGradingDispatcher & OfficialExamGradingWorker (x12, Oral + Writing)<br>• OfficialExamDlqReplayWorker (Quét chấm bù định kỳ 5 phút)"]
    end

    subgraph Persistence_Tier ["Tầng Lưu Trữ & Bền Vững (Data Persistence Tier)"]
        PostgresDB[("PostgreSQL 16 Relational DB (Port 5432 Internal)<br>• 52 Bảng 3NF (52 DbSet<>: v3 50 bảng + v4.1 +2 bảng exam_question_items & ticket_slot_states)<br>• 12 Composite FK · NULLS NOT DISTINCT · fillfactor=80 · 2 Active EF Migrations<br>• PostgresSchemaReconciler fail-closed & Tắt cứng seed trên Production<br>• OneWayLockInterceptor: Chặn UPDATE/DELETE trên tickets/sections/slots khi is_locked=true (HTTP 403)")]
        DLQ_Store[("Bảng Dead-Letter Queue (dead_letter_queues)<br>• Cách ly an toàn bài thi lỗi sau 3 lần Polly Retry (2-4-8s)<br>• Phân định quản lý: Admin (MF-01/02/05) vs Khảo thí (MF-04)")]
    end

    subgraph External_Cloud ["Dịch Vụ Ngoại Vi & Điện Toán Đám Mây"]
        OAuth["Dual Auth Identity<br>• Google OAuth 2.0 PKCE & Tài khoản trường cấp (PBKDF2-SHA256)"]
        GeminiAI["Google Gemini AI Cluster<br>• Gemini 1.5 Flash (CoT Rubric & Sinh đề theo CLO)<br>• Gemini 1.5 Pro (Multimodal & Chấm ngầm phòng thi MF-04)"]
        WhisperSTT["Whisper Large-v3 STT Engine<br>• Bóc băng Server-side kèm timestamps phát ngôn"]
        Cloudflare_R2["Cloudflare R2 Private Object Storage<br>• KHÔNG lưu public audio_url: dùng private audio_object_key + Presigned GET 5m (Lobby/Preview)<br>• Niêm phong Audio bài nộp STT_MSSV.webm + SHA-256 qua Presigned PUT (chỉ MF-04)"]
        FPT_Exam_System["Hệ Thống Khảo Thí FPT (Excel & PDF PKI Interchange)<br>• Import DSSV hàng loạt FE/RE (Excel/CSV)<br>• Export bảng điểm khảo thí Excel (.xlsx) & PDF ký số PKI"]
    end

    Student -->|Luyện tập, Thi thử, Vào lớp, Thi MF-05 & Portal| WebPortal
    Student -->|BYOD Laptop có Giám thị thi thật MF-04| LabKiosk
    Instructor -->|Quản lý lớp, Ca thi MF-05, Soạn đề & Hậu kiểm| WebPortal
    DeptHead -->|CLO, 7 Archetypes, Khung đề 2 tầng & Ngân hàng Bộ đề| WebPortal
    ExamOfficer -->|EO 5 bước, Mở khóa BYOD, Phúc khảo 5 bước, DLQ MF-04 & Công bố điểm| WebPortal
    Proctor -->|Điểm danh STT 1..max_seats & Báo cáo vi phạm an ninh| WebPortal
    Admin -->|Quản trị user, Semester->Course->DeptHead, Config & DLQ MF-01/02/05| WebPortal

    WebPortal <-->|Nhận diện giọng nói & Đọc đề| ClientSpeech
    LabKiosk <-->|Phần cứng tai nghe mic & Pre-Cache Audio| ClientSpeech
    WebPortal -->|HTTPS REST JSON & WSS| APIGateway
    WebPortal <-->|Real-time Events Push| SignalRHub
    LabKiosk -->|X-Device-Id + X-Kiosk-Session-Token, Heartbeat, SHA-256 & Nộp bài &lt; 100ms| APIGateway
    LabKiosk -->|Pre-Cache GET 5m & Stream trực tiếp STT_MSSV.webm qua Presigned PUT| Cloudflare_R2

    APIGateway -->|Xác thực Google PKCE / PBKDF2-SHA256| OAuth
    APIGateway --> ValidationPipe
    ValidationPipe -->|Ghi đĩa tức thời Persist-First dưới 100ms| PostgresDB
    ValidationPipe -->|Đẩy task chấm điểm non-blocking| BoundedQueue
    BoundedQueue -->|Rút task song song x12| BgWorker
    BgWorker -->|Gọi chấm Rubric CoT JSON Schema| GeminiAI
    BgWorker -->|Kéo audio ca thi bóc băng timestamps| WhisperSTT
    BgWorker -->|Đối chiếu file audio & kiểm tra SHA-256| Cloudflare_R2
    BgWorker -->|Cập nhật trạng thái AI_GRADED / Lưu điểm| PostgresDB
    BgWorker -->|Cách ly bài lỗi sau 3 lần thất bại| DLQ_Store
    BgWorker -->|Bắn sự kiện tới 3 SignalR Hubs| SignalRHub
    APIGateway -->|Import DSSV & Export Excel/PDF ký số PKI| FPT_Exam_System
```

### <a id="phan-22"></a>2.2. Phân Tích Ranh Giới Kỹ Thuật & Nguyên Tắc Zero-Trust
1. **Nguyên tắc Xác thực Kép Zero-Trust & Thu Hồi Phiên Tức Thì (`Dual Auth`):** Hệ thống không chấp nhận người dùng nặc danh và **cấm mở cổng tự đăng ký mật khẩu công khai**. Người dùng xác thực qua **Google OAuth 2.0 / GIS** (`POST /api/v1/auth/google-login`, theo chính sách R2 `AZ-C04`: `Authentication:GoogleAllowedDomains` mặc định không giới hạn tên miền, email Google hợp lệ chưa có tài khoản sẽ tự tạo role `student` và **không tự ghi danh** — quyền truy cập học phần kiểm soát qua `class_enrollments` / Enrollment Gate `HTTP 403`) hoặc **Tài khoản `username`/`password` do Nhà trường cấp sẵn** (`POST /api/v1/auth/password-login`, mật khẩu băm chuẩn **`PBKDF2-SHA256`**, bắt buộc đổi mật khẩu lần đầu `mustChangePassword = true` qua `POST /api/v1/auth/change-password`). Theo chính sách **No-SMTP R2 (`AZ-N18`)**, hệ thống không gửi email ngoài hay mở self-service `forgot-password`, sử dụng In-App Notification 3NF (`notifications`) và cơ chế Admin cấp lại mật khẩu tạm `POST /api/v1/admin/users/{id}/reset-password` (`mustChangePassword = true`). Phiên đăng nhập được kiểm soát chặt bằng `users.auth_version` (tự động tăng ngay khi khóa user, đổi mật khẩu, reset mật khẩu hoặc đổi vai trò để vô hiệu hóa tức thì mọi JWT/Refresh Token cũ), unique index không phân biệt hoa thường trên `email`/`username`/`student_code`, khóa tương tranh xoay vòng Refresh Token, HttpOnly cookie `oes_refresh_session` khôi phục phiên khi mở tab mới và Rate Limiting tách nhóm. Trên Production (`https://oralexam.io.vn`), Backend áp dụng cơ chế **fail-closed** cho `JWT_SIGNING_KEY`, khóa chặt CORS origin và tắt cứng seed dữ liệu mẫu (`DATABASE_ENABLE_DEVELOPMENT_SEED=false`).
2. **Phân tách Rạch Ròi Ingestion & Processing:** Tầng Web API chỉ đóng vai trò tiếp nhận, kiểm tra dữ liệu đầu vào (Validation), ghi nhận đĩa tức thì (Persist-First `< 100ms`) và trả về `HTTP 202 Accepted`. Mọi tác vụ nặng (gọi LLM, bóc băng giọng nói) đều được đẩy sang cụm **5 Background Workers** thông qua hàng đợi `BoundedChannel` (1,000 slots), giải phóng hoàn toàn các luồng xử lý của Kestrel Web Server.
3. **Phân Vùng Bền Vững Đa Cấp & Cổng Ghi Danh (`Enrollment Gate`):** Dữ liệu có cấu trúc lưu trữ tại PostgreSQL 16 (**52 bảng 3NF / `52 DbSet<>`** — `v3` `50` bảng Clean-Slate + `v4.1` `+2` bảng `exam_question_items`, `ticket_slot_states`, `12` Composite FK, PG 16 `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)` & `PostgresSchemaReconciler` fail-closed), bảo vệ sĩ số lớp bằng PostgreSQL transaction-scoped advisory lock theo `classId` và chặn sinh viên chưa ghi danh lớp active truy cập `MF-01`/`MF-02` (`StudentCourseAccess` $\to$ `HTTP 403`). File âm thanh thi thật `MF-04` (audio ngữ liệu private `audio_object_key` + audio bài làm `STT_MSSV.webm` + SHA-256) lưu trong **Cloudflare R2 private bucket** (**không dùng public `audio_url`**), chỉ cấp Presigned URL ngắn hạn cho `oral-exam-desktop-kiosk` (hoặc Web Kiosk Prototype) (`Zero-R2` cho `MF-01`/`MF-02`/`MF-05`).

---

## <a id="phan-3"></a>🧱 PHẦN 3: SƠ ĐỒ KIẾN TRÚC HỆ THỐNG TỔNG THỂ THEO CHIỀU DỌC (TOP-TO-BOTTOM FLOWCHART TD)

### <a id="phan-31"></a>3.1. Sơ Đồ Kiến Trúc Hệ Thống 5 Tầng Chiều Dọc (Mermaid)

Sơ đồ được thiết kế nghiêm ngặt theo chiều dọc (`flowchart TD`), thể hiện mạch lạc hành trình dữ liệu từ ngoài vào trong, loại bỏ hoàn toàn đan chéo rối dây:

```mermaid
flowchart TD
    %% =========================================================================
    %% TẦNG 1: TẦNG CLIENT 2 PHÂN HỆ (Web SPA Port 3000 & Desktop Kiosk MF-04)
    %% =========================================================================
    subgraph T1_Client ["1. TẦNG CLIENT 2 PHÂN HỆ (React 19 Vite SPA Port 3000 & oral-exam-desktop-kiosk BYOD)"]
        direction TB
        subgraph C_Actors ["Tác Nhân Người Dùng (Google OAuth 2.0 PKCE & Tài khoản Trường cấp PBKDF2-SHA256)"]
            direction LR
            Actor_SV["Sinh viên SE (ACT-01 / student)<br>• Enrolled lớp active -> MF-01 & MF-02 (HTTP 403 nếu chưa ghi danh)<br>• Vào Lớp (advisory lock) & Thi MF-05 bằng TOTP 5m (chỉ xem điểm sau FINALIZED)<br>• MF-04: Thi trên oral-exam-desktop-kiosk (BYOD Contract v2.0) & Phúc khảo 5 bước"]
            Actor_GV["Giảng viên (ACT-02 / lecturer)<br>• Nhận phân công môn (course_lecturers), Tạo Lớp & cấp mật khẩu lớp<br>• Chỉ GV đứng lớp (Class.LecturerId) mở Ca thi MF-05 (ALL_COURSE_BANK | SELECTED_CLOS), xem điểm AI real-time & chốt sổ FINALIZED<br>• MF-03: Soạn đề 2 kho R8 & Bộ đề Phần->Slot (phân công/chủ động); MF-04: Hậu kiểm & Chấm phúc khảo (&le; 24 bài/GV)"]
            Actor_DeptHead["Trưởng Bộ Môn (ACT-04 / department_head)<br>• Quản lý môn học, CLOs 3NF, 7 Archetypes (CourseQuestionType), Khung đề 2 tầng Section->Slot (∑=10.00) & Phân công GV<br>• Quản lý Ngân hàng Bộ đề đa học kỳ, Đề mẫu, Lọc trùng nạp kho kỳ sau (70-80%) & Bàn giao HANDED_OVER<br>• 100% thẩm quyền cấu hình Follow-up/InputMode/Timer theo từng Slot MF-04 (Cấm can thiệp DLQ/duyệt phúc khảo)"]
            Actor_ExamOfficer["Cán bộ Khảo thí (ACT-05 / examination_officer)<br>• MF-04 EO 5 bước: Tạo kỳ FE/RE & Import DSSV -> Tạo ca (max_seats 24, trần 1-40, ShiftMutationGuard) -> Yêu cầu & nhận bàn giao đề (Strict Gate Q7)<br>• MF-04: Random cân bằng ca cuối, phát đề (session_set_id 3NF), mở khóa BYOD, Công bố điểm One-Way Lock & Excel/PDF PKI<br>• MF-04: Điều phối 100% Phúc khảo 5 bước (&le; 24 bài/GV) & Replay DLQ thi thật"]
            Actor_Proctor["Cán bộ Coi thi / Giám thị (ACT-06 / proctor)<br>• MF-04: Chỉ điểm danh STT (SeatNumber 1..max_seats, chuẩn 24, tối đa 40) & đối chiếu CCCD/Thẻ SV<br>• MF-04: Báo cáo vi phạm an ninh vào exam_anti_cheat_logs + /hubs/anti-cheat<br>• (Cấm mở/đóng ca, xuất bản đề, mở khóa BYOD, reset máy, import DSSV hay xem/sửa điểm)"]
            Actor_Admin["Quản trị viên (ACT-03 / admin)<br>• Quản trị user (mustChangePassword=true, khóa/mở tăng auth_version, gán 6 roles)<br>• Chuỗi học thuật: Semester -> Course -> Gán Trưởng BM (department_head_user_id)<br>• Cấu hình MF-01, Quota MF-02 theo môn & Giám sát/Replay DLQ MF-01/02/05"]
        end

        subgraph C_Components ["Hai Phân Hệ Client Kết Nối Chung .NET 8 API (Port 5000)"]
            direction LR
            FE_Student["1. Web Application (React 19 Vite SPA - Port 3000 - Đã hiện thực)<br>• Chuẩn giao diện Calm Academic Depth phục vụ toàn bộ 6 vai trò RBAC<br>• MF-01, MF-02 (paused_at), MF-03 (Blueprint 2 tầng + Bank), MF-05 (SELECTED_CLOS) & Quản trị/Khảo thí/Giám thị/Hậu kiểm/Portal MF-04<br>• Web Kiosk Prototype/Fallback kiểm thử tích hợp: OfficialExamPage.tsx + useKioskLockdown.ts"]
            FE_KioskLockdown["2. Desktop Kiosk App (oral-exam-desktop-kiosk — Windows 10/11 x64 BYOD, Contract v2.0)<br>• Electron 45 + React 19 + Oes.WindowsAgent cài trên laptop cá nhân SV có Giám thị<br>• Khóa thiết bị X-Device-Id + X-Kiosk-Session-Token, App-Scoped Anti-Cheat (12 loại, blur &gt; 3 -> LOCKED)<br>• Đồng hồ 2 tầng (Section cứng carry-over=0; Slot carry-over nội bộ), Pre-Cache Audio R2 AES-256-GCM, Writing Auto-Save 3s/45-60s"]
        end
    end

    %% =========================================================================
    %% TẦNG 2: CỔNG KẾT NỐI, ĐỊNH TUYẾN & BẢO MẬT (Ingress, Gateway & Auth Tier)
    %% =========================================================================
    subgraph T2_Gateway ["2. CỔNG KẾT NỐI, ĐỊNH TUYẾN & BẢO MẬT (Ingress, Gateway & Auth Tier)"]
        direction TB
        Edge_Cloudflare["Cloudflare Edge Network (Global Anycast - https://oralexam.io.vn)<br>• DDoS Protection Layer 3 / 4 / 7 | WAF OWASP Top 10 | Quản lý DNS & SSL/TLS 1.3"]

        subgraph GW_Sub ["Định Tuyến, Xác Thực Kép & 3 Hubs Thời Gian Thực"]
            direction LR
            GW_Nginx["Nginx Reverse Proxy & Ingress<br>• Port 80 -> HTTPS 443 Redirect, SSL Offloading & HSTS<br>• Rate Limiting & CORS https://oralexam.io.vn<br>• Phân luồng: / -> :3000, /api/v1/* & /hubs/* -> :5000"]
            GW_Auth["Xác Thực Định Danh Kép (Dual Auth)<br>• Google OAuth 2.0 PKCE & Password PBKDF2-SHA256 (mustChangePassword)<br>• users.auth_version thu hồi tức thì JWT/Refresh Token<br>• HttpOnly cookie oes_refresh_session & Campus NAT Rate Limit theo userId"]
            GW_SignalR["3 SignalR Core Real-Time Hubs (WSS)<br>• /hubs/practice: Đẩy Scorecard tức thời (&lt; 100ms)<br>• /hubs/in-class-shift: Đẩy tiến độ & điểm real-time cho GV MF-05<br>• /hubs/anti-cheat: Cảnh báo an ninh phòng thi MF-04"]
        end
    end

    %% =========================================================================
    %% TẦNG 3: LÕI BACKEND (.NET 8 CLEAN ARCHITECTURE) - Port 5000
    %% =========================================================================
    subgraph T3_Backend ["3. LÕI BACKEND (.NET 8 CLEAN ARCHITECTURE) - Port 5000"]
        direction TB
        subgraph BE_API ["API Tier: 33 v1 REST Controllers & Middleware"]
            direction LR
            API_Controllers["33 v1 RESTful API Controllers chuẩn RFC 7807 (/api/v1/*)<br>• Auth, Admin, Semesters, AcademicPrograms, Courses, CourseOfferings, Classes (Advisory Lock)<br>• CourseQuestionTypes, OfficialBlueprints, ExamSetBank, ExamPreparations, OfficialExamCuration, Questions, Rubrics<br>• Practice, MockExams (paused_at), InClassShifts (SELECTED_CLOS, pool-stats, finalize-grades)<br>• OfficialExams, OfficialExamKiosk, OfficialExamSubmissions, Proctor, Appeals, Dlq, Verification, Notifications"]
            API_Middleware["Middleware Pipeline & Fail-Closed Guards<br>• RFC 7807 Global Exception Handler (ProblemDetails)<br>• UseCors đặt trước UseStaticFiles; Fail-closed JWT_SIGNING_KEY<br>• Enrollment Gate (StudentCourseAccess), BYOD DeviceGuard & One-Way Lock Guard"]
        end

        subgraph BE_AppCQRS ["Application Tier: MediatR CQRS & Business Services"]
            direction LR
            APP_MediatR["MediatR CQRS Pipeline Behaviors<br>• ValidationBehavior: Barem ∑=10.0đ, Blueprint ∑max_points=10.00, DAG Slot, SELECTED_CLOS (HTTP 422)<br>• LoggingBehavior & PerformanceTrackingBehavior (&gt; 500ms)<br>• Sharded Advisory Locks (courseId / shiftId / ticketId) & .AsNoTracking()"]
            APP_Services["Core Application Business Services<br>• PostgreSqlQuotaService (GMT+7 Quota Guard HTTP 429)<br>• OfficialExamScoreAggregator (Decimal độ chính xác cao, 10.0 -> 10.00) & ComputeEffectiveQuestionScore<br>• AudioVerificationService (Kiểm tra WebM/Magic Bytes & SHA-256)"]
        end

        subgraph BE_Resilience ["Cơ Chế Chịu Tải RAM & 5 Background Workers (Zero Data Loss)"]
            direction LR
            RAM_Queue["System.Threading.Channels Bounded Channel<br>• Dung lượng hàng đợi: 1,000 slots trong RAM<br>• Cơ chế Backpressure: BoundedChannelFullMode.Wait"]
            Worker_Grading["Cụm Chấm Song Song & Điều Phối Ca Thi (4 Workers)<br>• GradingQueueWorker (Parallel x12: MF-01, MF-02, MF-05)<br>• InClassShiftAutoCloseWorker (Tự đóng ca MF-05 hết hạn)<br>• OfficialExamGradingDispatcher (FOR UPDATE SKIP LOCKED) & OfficialExamGradingWorker (x12, Oral + Writing)"]
            Worker_DLQ["OfficialExamDlqReplayWorker (Worker thứ 5)<br>• Định kỳ 5 phút quét bảng dead_letter_queues<br>• Tự động kích hoạt chấm bù sau Polly Retry 2s-4s-8s"]
        end
    end

    %% =========================================================================
    %% TẦNG 4: TẦNG DỮ LIỆU & LƯU TRỮ (Data Persistence & Cloud Storage Tier)
    %% =========================================================================
    subgraph T4_Persistence ["4. TẦNG DỮ LIỆU & LƯU TRỮ (Persistence & Storage Tier)"]
        direction TB
        subgraph DB_PostgreSQL ["PostgreSQL 16 (Port 5432 Internal) - 52 Bảng 3NF (52 DbSet<> · v3 50 + v4.1 +2)"]
            direction TB
            DB_30Core["52 Bảng 3NF Theo 7 Bounded Contexts (2 Active EF Migrations: InitialCleanBaseline + AddMf04V4MultiArchetypeAndSlotTimers):<br>• [Ctx 1] Identity & Governance (5): users (auth_version), refresh_tokens, system_configs, audit_logs, notifications<br>• [Ctx 2] Academic Foundation (8): semesters, academic_programs, courses, course_offerings, course_clos, course_lecturers, classes, class_enrollments<br>• [Ctx 3] Question Bank & Rubric (8): course_question_types (7 Archetypes), rubrics, rubric_criteria (∑=10.00), practice_questions, exam_questions (private audio_object_key), exam_question_items [v4.1], question_review_requests, question_review_request_items<br>• [Ctx 4] Practice & Mock MF-01/02 (5): practice_sessions, practice_answers, mock_exam_quotas, mock_exam_sessions (paused_at), mock_exam_answers<br>• [Ctx 5] In-Class Exam MF-05 (4): in_class_exam_shifts, in_class_shift_passwords, in_class_shift_participants, in_class_exam_submissions<br>• [Ctx 6] MF-04 Blueprint & Exam Set Bank (8): exam_structures (v1/v2), exam_structure_sections, exam_structure_slots, exam_authoring_assignments, exam_sets, exam_set_questions, official_exam_session_sets, official_exam_candidates<br>• [Ctx 7] MF-04 Execution, Grading & Appeal (14): official_exam_sessions, real_exam_session_shifts, student_exam_tickets (session_set_id + candidate_id + device_id), ticket_section_states, ticket_slot_states [v4.1], exam_question_submissions (NULLS NOT DISTINCT + fillfactor=80), exam_anti_cheat_logs, grading_jobs, dead_letter_queues, ai_evaluations, ai_evaluation_details, lecturer_audits, lecturer_audit_details, appeal_requests"]
            DB_Interceptors["EF Core Enterprise Database Interceptors & PG 16 Hardening:<br>• OneWayLockInterceptor: Chặn UPDATE/DELETE trên tickets, ticket_section_states, ticket_slot_states, submissions khi is_locked=true (HTTP 403)<br>• 12 Composite FKs · PG 16 NULLS NOT DISTINCT · WITH (fillfactor=80) · AuditTrailInterceptor"]
        end

        subgraph Storage_R2 ["Cloudflare R2 Private Object Storage (S3-Compatible Zero-Egress)"]
            R2_AudioStore["Private Bucket: oral-exam-bucket (Chỉ MF-04; Zero-R2 cho MF-01/02/05; KHÔNG public audio_url)<br>• Audio đề thi & TTS: private audio_object_key / prompt_tts_audio_key -> Presigned GET TTL 5 phút (Lobby AES-256-GCM Pre-Cache)<br>• Audio bài làm: STT_MSSV.webm (+ _I{itemOrder} cho câu con) + SHA-256 qua Presigned PUT; Evidence Panel refresh Presigned GET 15 phút"]
        end
    end

    %% =========================================================================
    %% TẦNG 5: CỤM AI & VOICE SERVICES (External AI & Machine Learning Cluster)
    %% =========================================================================
    subgraph T5_AI ["5. CỤM AI & VOICE SERVICES (External AI & Machine Learning Cluster)"]
        direction TB
        subgraph AI_Engines ["Các Mô Hình Trí Tuệ Nhân Tạo & Bóc Băng Chuyên Trách"]
            direction LR
            AI_Whisper["Cloudflare Whisper Large-v3 STT Engine<br>• GPU Node bóc băng bài thi phòng Lab MF-04<br>• Nhận diện chuẩn xác tiếng Việt & thuật ngữ tiếng Anh<br>• Xuất timestamps_json chi tiết từng câu nói"]
            AI_GeminiFlash["Google Gemini 1.5 Flash API (1.8s - 2.5s)<br>• Phục vụ MF-01, MF-02, Simulator MF-03 & Ca thi lớp MF-05<br>• Chain-of-Thought (CoT) 3 bước xuất Structured JSON<br>• Chấm chi tiết tiêu chí Barem C1..Ck & tổng điểm 10.0đ"]
            AI_GeminiPro["Google Gemini 1.5 Pro API (Suy Luận Sâu)<br>• Chấm ngầm ca thi phòng Lab MF-04 & Multimodal CoT<br>• Phân tích sâu Barem 10.0đ & gắn Timestamp Citations"]
        end

        AI_FollowUpRules["Bộ Quy Tắc Kích Hoạt Follow-Up Phân Tầng<br>• MF-01: Admin cấu hình (1-5 câu, mặc định 2); Chỉ ở [Per-Question] khi 4.0 &le; Score &le; 8.0<br>• MF-02: SV tự chọn Có/Không; Hỏi theo ngữ cảnh & bù điểm ComputeEffectiveQuestionScore<br>• MF-04: 100% Trưởng BM cấu hình (1-5 câu, mặc định 2); Hỏi theo ngữ cảnh<br>• MF-05: 100% GV phụ trách lớp cấu hình (1-5 câu, mặc định 2); Hỏi theo ngữ cảnh & bù điểm ComputeEffectiveQuestionScore"]
    end

    %% =========================================================================
    %% LUỒNG KẾT NỐI XUYÊN TẦNG THEO CHIỀU DỌC THỐNG NHẤT (TOP-TO-BOTTOM)
    %% =========================================================================
    Actor_SV -->|Luyện tập, Thi thử, Lớp, MF-05 & Portal| FE_Student
    Actor_SV -->|Ngồi đúng SeatNumber máy thi Lab MF-04| FE_KioskLockdown
    Actor_GV -->|Quản lý lớp, Ca thi MF-05, Soạn đề & Hậu kiểm| FE_Student
    Actor_DeptHead -->|CLO, ExamStructure, Duyệt đề & Cấu hình Follow-up MF-04| FE_Student
    Actor_ExamOfficer -->|Kỳ/Ca thi, Import DSSV, Công bố điểm & Phúc khảo| FE_Student
    Actor_Proctor -->|Điểm danh STT 1..max_seats & Báo cáo vi phạm| FE_Student
    Actor_Admin -->|Quản trị hệ thống, Chuỗi học thuật & DLQ MF-01/02| FE_Student

    FE_Student -->|HTTPS REST & WSS Traffic| Edge_Cloudflare
    FE_KioskLockdown -->|HTTPS Kiosk Mode Traffic| Edge_Cloudflare
    FE_KioskLockdown -.->|Upload trực tiếp STT_MSSV.webm qua Presigned PUT| Storage_R2

    Edge_Cloudflare -->|Proxy mã hóa TLS 1.3| GW_Nginx
    GW_Nginx -->|Xác thực Dual Auth| GW_Auth
    GW_Nginx -->|Nâng cấp kết nối WSS 3 Hubs| GW_SignalR
    GW_Nginx -->|Định tuyến REST API /api/v1/*| API_Controllers

    API_Controllers --> API_Middleware
    API_Middleware --> APP_MediatR
    APP_MediatR --> APP_Services

    %% Ghi đĩa Persist-First & Hàng đợi RAM
    APP_MediatR -->|1. Persist-First: Ghi bản ghi SUBMITTED/PENDING &lt; 100ms| DB_PostgreSQL
    APP_MediatR -->|2. Đẩy task chấm điểm non-blocking| RAM_Queue
    RAM_Queue -->|3. Rút task song song x12| Worker_Grading
    Worker_DLQ -.->|Quét bản ghi lỗi định kỳ 5 phút| DB_PostgreSQL
    Worker_DLQ -.->|Tự động đẩy lại task cần chấm bù| RAM_Queue

    %% Kết nối từ Worker tới Dữ liệu & AI
    Worker_Grading -->|Lấy file audio & kiểm tra SHA-256 seal| Storage_R2
    Worker_Grading -->|Gửi audio bóc băng kèm timestamps| AI_Whisper
    Worker_Grading -->|Chấm Barem 10.0đ CoT cho MF-01, MF-02, MF-03, MF-05| AI_GeminiFlash
    Worker_Grading -->|Chấm ngầm phòng Lab MF-04| AI_GeminiPro
    AI_GeminiFlash --- AI_FollowUpRules
    AI_GeminiPro --- AI_FollowUpRules

    %% Lưu kết quả & Xử lý DLQ
    Worker_Grading -->|Cập nhật trạng thái AI_GRADED & Điểm số| DB_PostgreSQL
    Worker_Grading -->|Cách ly bài lỗi quá 3 lần vào dead_letter_queues| DB_PostgreSQL
```

### <a id="phan-32"></a>3.2. Phân Tích Kỹ Thuật Chuyên Sâu 5 Tầng Hệ Thống

#### 3.2.1. Tầng 1: Tầng Client 2 Phân Hệ — Web SPA & Desktop Kiosk Phòng Lab (`MF-04`)
Tầng Client được kiến trúc thành **2 phân hệ kết nối chung `.NET 8 API (Port 5000)`**, tách bạch rạch ròi trải nghiệm đa vai trò trên trình duyệt và môi trường khóa cứng cấp hệ điều hành tại phòng máy khảo thí:
- **Phân hệ Client 1 — Web Application (`React 19 Vite SPA` — Port `3000`, Đã hiện thực, chuẩn giao diện *Calm Academic Depth*):** Xây dựng trên **React 19 (Vite)**, **React Router DOM v7** (Guards bảo vệ 6 vai trò RBAC), **Tailwind CSS v4**, **shadcn/ui** và **React AuthContext (`BroadcastChannel` & Web Locks)**. Phục vụ toàn bộ 6 vai trò trên trình duyệt cho `MF-01`, `MF-02`, `MF-03`, `MF-05` cùng toàn bộ các màn hình Quản trị, Khảo thí, Giám thị, Hậu kiểm Giám khảo, Student Portal và Phúc khảo của `MF-04`. Riêng cặp tệp `OfficialExamPage.tsx` + `useKioskLockdown.ts` trên Web SPA hiện đóng vai trò là **giao diện giả lập/dự phòng trên trình duyệt (Web Kiosk Prototype/Fallback)** để kiểm thử tích hợp xuyên tầng khi chưa triển khai bản Desktop App.
  - **Chuẩn thiết kế chung toàn bộ Web Frontend (*Calm Academic Depth* & 7 Trạng thái UI bắt buộc):** Giao diện ưu tiên làm nổi bật nội dung học thuật chính, tiết chế bảng màu và độ sâu nhẹ; **màn hình làm bài và đồng hồ đếm ngược ưu tiên sự tập trung tuyệt đối, cấm hiệu ứng 3D / Three.js gây nhiễu thị giác**; thiết kế responsive hỗ trợ đầy đủ **desktop/mobile**, điều hướng **bàn phím (keyboard)** và tôn trọng `prefers-reduced-motion`. Mọi màn hình bắt buộc xử lý trọn vẹn **7 trạng thái UI**: (1) *đang tải*, (2) *chưa có dữ liệu*, (3) *lỗi RFC 7807 dễ hiểu*, (4) *đang lưu*, (5) *lưu thành công*, (6) *hết quyền / hết hạn (`401`/`403`/`410`/`429`)*, và (7) *khôi phục trạng thái an toàn sau khi refresh*. **Backend luôn là nơi quyết định cuối cùng về quyền hạn, tính hợp lệ và điểm số** (ẩn/khóa nút ở FE chỉ phục vụ UX, không phải hàng rào phân quyền).
- **Phân hệ Client 2 — Desktop Kiosk Application (`oral-exam-desktop-kiosk` — Repo riêng, Electron 45 + React 19 + `Oes.WindowsAgent`, Windows 10/11 x64 BYOD, Contract `v2.0`):** Ứng dụng Desktop cài trên laptop cá nhân sinh viên (BYOD) mang vào phòng thi có Giám thị cho luồng Thí sinh thi thật `MF-04` (tương thích ngược 100% Contract `v1.1`/`v3` + mở rộng additive `v4.1`).

Trên nền kiến trúc 2 Client đó, Tầng 1 vận hành 4 nhóm không gian nghiệp vụ chuyên sâu:
1. **Phân hệ Sinh viên trên Web SPA (`MF-01`, `MF-02`, Lớp học & `MF-05`):**
   - **Cổng Ghi Danh (`Enrollment Gate`) & Ghi Danh Lớp Học Toàn Vẹn:** Cả hai luồng **Giảng viên thêm sinh viên trực tiếp** và **Sinh viên tự tham gia bằng mật khẩu (`classes/join`)** đều ghi cùng một định dạng chuẩn vào `class_enrollments`, xử lý chặt chẽ toàn bộ ca biên: *lớp đầy sĩ số, mật khẩu sai hoặc mật khẩu cũ sau khi reset, sinh viên tham gia lại, sinh viên đã bị loại khỏi lớp, lớp hoặc môn học/offering ngừng hoạt động, và tranh chấp chỗ trống cuối cùng* (dưới **PostgreSQL transaction-scoped advisory lock theo `classId`**). Sinh viên bắt buộc đang `enrolled` trong lớp active của môn/offering active mới được vào `MF-01` hoặc `MF-02` (`StudentCourseAccess` trả `HTTP 403 Forbidden` nếu không hợp lệ).
   - **Xử lý âm thanh độ trễ thấp (< 0.5s) & Zero-R2:** Sử dụng Web Speech API native trên trình duyệt để nhận diện giọng nói tiếng Việt và đọc câu hỏi (TTS). Toàn bộ `MF-01`, `MF-02` và `MF-05` áp dụng chính sách **Zero-R2** (không lưu file âm thanh lên đám mây, chỉ lưu transcript và đánh giá AI trong PostgreSQL).
   - **Màn hình đệm hiệu đính Code-Switching (Cấu hình động bởi Admin: `transcript_buffer_seconds`, 10–300s, mặc định 60s):** Sau khi phát biểu, văn bản nháp hiển thị trong khoảng thời gian đệm đếm ngược để sinh viên chủ động sửa lỗi nhận diện thuật ngữ CNTT tiếng Anh (*Interface, Polymorphism, Dependency Injection, Asynchronous*) trước khi gửi chấm.
   - **Thi thử tính giờ có tạm dừng & Instant Feedback Scorecard (`MF-02`):** Câu hỏi được bốc tự động theo **cấu trúc đề và ma trận Bloom (`ExamStructure` `structure_kind = 'MOCK'` active) do Trưởng Bộ Môn quản lý — sinh viên tuyệt đối không tự chọn độ khó** (thiếu cấu trúc trả `HTTP 409 Conflict`, cấm tự sinh bằng quyền SV), kiểm tra hạn ngạch `max_mock_exams_per_day` theo múi giờ GMT+7 (`HTTP 429`), hỗ trợ tạm dừng/tiếp tục đồng hồ server-authoritative (`POST .../pause` & `POST .../resume`, cột `paused_at`, kẹp trần tạm dừng tối đa 15 phút), bù điểm câu hỏi phụ theo `ComputeEffectiveQuestionScore`, và trả Instant Scorecard chi tiết theo CLO lưu vào `mock_exam_sessions`.
   - **Ca thi trong lớp `MF-05`:** Sinh viên nhập TOTP 6 ký tự xoay vòng 5 phút nhận bộ $N$ câu cố định chống trùng; trong lúc làm bài **Sinh viên chỉ thấy trạng thái tiến trình (`đã nộp` / `đang chấm` / `đã chấm`) cùng câu hỏi phụ (nếu có)**, còn **con số điểm và nhận xét của Sinh viên chỉ hiển thị sau khi Giảng viên bấm Chốt điểm (`FINALIZED`)**.
2. **Phân hệ Trưởng Bộ Môn & Giảng viên (`CourseClos`, 7 Archetypes, Khung đề 2 tầng, Ngân hàng Bộ đề, `MF-05`, Audit & Appeals):**
   - **Quản trị Course CLOs 3NF & Loại Câu Hỏi (`course_question_types` — 7 `QuestionArchetype`):** Bảng `course_clos` 3NF chặn xóa cứng `HTTP 409 Conflict` khi đang tham chiếu (chỉ chuyển `is_active = false`). Trưởng Bộ Môn (`department_head`) quản lý danh mục `course_question_types` gắn 1 trong **7 `QuestionArchetype`** (`ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `ORAL_CLOZE_READ_ALOUD`, `TEXT_WRITING`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL`); chặn xóa `409 QUESTION_TYPE_IN_USE` hoặc đổi archetype khi đã tham chiếu (`409 QUESTION_TYPE_ARCHETYPE_IN_USE`).
   - **Khung đề Thi Thật 2 Tầng (`Section → Slot`, `v1 → v2` tự động) & Phân vai TBM–GV (`MF-03` / `MF-04 v3 + v4.1`):**
     - **TBM khóa quy chế ở Khung đề (`exam_structure_sections` & `exam_structure_slots`):** Chia nhiều Phần (`duration_minutes` cứng, `carry-over = 0` giữa các Section; tùy chọn `has_strict_slot_timers` + `allow_slot_carry_over` nội bộ Section), từng Slot quy định `max_points` ($\sum \equiv 10.00$), `question_type_id`, `min_sub_items..max_sub_items`, `context_source_slot_id` (DAG `< global_order_index`), `grading_mode`, `input_mode`, `transcript_buffer_seconds`, `has_follow_up` (`1–5`), `prep_seconds`, `max_audio_plays` (`1..5`), `allow_notepad`, `keep_stimulus_visible`. Khung đã tham chiếu tự sinh `v2` tuyến tính.
     - **GV soạn câu hỏi (Tách 2 kho R8) & Bộ đề (`exam_sets` phân công hoặc chủ động `assignment_id = null`):** Kho `practice_questions` phục vụ `MF-01/02/05`; kho `exam_questions` + `exam_question_items` (8 cột 3NF, không có rubric/timer riêng — bất biến **`1 ExamQuestion = 1 Rubric gốc ∑ = 10.0`**) phục vụ `MF-04`. Khi chọn từ Ngân hàng (lọc tự động theo loại, `min..max` câu con, và có `audio_object_key` nếu Slot bật Audio), câu bị khóa cứng `read-only` & clone độc lập `PaperCopy` + `items`. Hỗ trợ Đề mẫu (`is_sample_set = true`), nhãn vàng ẩn danh ($\le 70\%$, vượt chặn `422`), cảnh báo đỏ tại TBM, Ngân hàng Bộ Đề đa học kỳ (`official_exam_session_sets` chống trùng cùng học kỳ `FE`/`RE`, thu hồi kèm lý do trước khi phát vé), và màn **Tổng hợp lọc trùng văn bản nạp kho kỳ sau** (`70–79%` vàng / `≥ 80%` đỏ qua `pg_trgm`).
   - **Điều hành Ca thi trong lớp `MF-05` (`Class.LecturerId` — `ALL_COURSE_BANK | SELECTED_CLOS`):** Chỉ Giảng viên trực tiếp phụ trách lớp mới được tạo/điều khiển ca thi (`GET .../pool-stats?classId=...`; giữ đọc tương thích ngược `SELECTED_POOL`), theo dõi điểm AI real-time qua `/hubs/in-class-shift`, đánh dấu vắng mặt, hậu kiểm (`AUDITED`), xuất Excel và bấm Chốt sổ (`POST .../finalize-grades` $\to$ `FINALIZED`, `is_locked = true`) để mở hiển thị điểm cho sinh viên.
   - **Lecturer Audit Portal & Phúc khảo độc lập (`MF-04`):** Cung cấp **Evidence Panel** đa câu (`mainSubmissions[]` kèm Presigned GET Audio R2 refresh 15 phút, Transcript Whisper gốc + `timestampsWhisper`, `writtenAnswerText` nếu là `TEXT_WRITING`, `criterionDetails[]`, AI CoT, thông số Phần/Slot/`maxPoints`) và **Waveform Player**; Giám khảo (`examiner_user_id`) vẫn nhập điểm thang `0–10` cho từng câu và BE tự quy đổi trọng số chính xác cao (`OfficialExamScoreAggregator`), bắt buộc nhập `override_reason` khi sửa điểm.
3. **Phân hệ Cán bộ Khảo thí & Cán bộ Coi thi (`MF-04` — EO 5 Bước Chuẩn):**
   - **EO 5 Bước Chuẩn (`v3 + v4.1`):** (1) Tạo Kỳ thi `FE`/`RE` & Import DSSV (`official_exam_candidates`, chỉ cần `MSSV`); (2) Tạo Ca với $K$ phòng (`max_seats` chuẩn `24`, trần vật lý `1–40`, `ShiftMutationGuard`, chống trùng phòng/cán bộ); (3) Yêu cầu & nhận bàn giao Bộ đề (**Strict Gate Q7:** `422 SHIFTS_REQUIRED_BEFORE_PREPARATION` nếu chưa có ca; **gỡ bỏ hoàn toàn cấu hình VoiceOnly/Buffer/Follow-up khỏi màn EO**; cảnh báo nếu ca ngắn hơn `blueprintDurationMinutes`); (4) Phân bổ ngẫu nhiên (`CSPRNG`) cân bằng ca cuối (chênh $\le 1$ SV/phòng), cấp `SeatNumber`, phát bộ đề không trùng qua `session_set_id` thuần 3NF + `candidate_id` chống 2 phòng/kỳ, mở xuất bản đề (`is_exam_published = true`); (5) Giám sát, mở khóa thiết bị BYOD (`POST .../unlock-device`), bấm **"Công Bố Điểm"** (`publish-grades` $\to$ One-Way Lock), xuất **Excel (`.xlsx`) & PDF ký số PKI** (xác thực QR công khai `GET /api/v1/verification/grades/{certificateHash}`), điều phối 100% Phúc khảo 5 bước ($\le 24$ bài/GV) & quản lý/replay DLQ `MF-04`.
   - **Điểm danh & Giám sát Phòng thi (Giám thị `proctor`):** CHỈ điểm danh thí sinh theo `SeatNumber` (`1..max_seats`, chuẩn `24`, tối đa `40`), đối chiếu Thẻ SV/CCCD và báo cáo vi phạm vào `exam_anti_cheat_logs` qua `POST /api/v1/proctor/shifts/{shiftId}/violations` + `/hubs/anti-cheat`. CẤM mở/đóng ca, CẤM xuất bản đề, CẤM mở khóa thiết bị BYOD, CẤM import DSSV, CẤM xem/sửa điểm.
4. **Phân hệ Desktop Kiosk BYOD (`oral-exam-desktop-kiosk` — Windows 10/11 x64, Contract `v2.0`):**
   - **Khóa vé theo thiết bị BYOD (Không còn ràng buộc cứng `ip_address`):** Lần đầu Check-in (`POST .../check-in`), Kiosk gửi `X-Device-Id` (regex `^[A-Za-z0-9._:-]{16,128}$`) và nhận `X-Kiosk-Session-Token` (1 thiết bị + 1 phiên active; cột `ip_address` chỉ ghi log kiểm toán). Đổi sang laptop dự phòng do Cán bộ Khảo thí gọi `POST .../unlock-device`; check-in máy mới chạy **Fast-Forward 2 tầng (`Section → Slot`)** không dừng đồng hồ, bảo toàn `audio_play_count` và `savedWritingDraft`.
   - **Chống gian lận cấp App (`Oes.WindowsAgent` + 12 `AntiCheatEventType`):** Theo dõi `WINDOW_BLUR`, `TAB_SWITCH`, `FULLSCREEN_EXIT`, `MULTI_MONITOR`, `VM_DETECTED`, `REMOTE_CONTROL`, `AUDIO_TAMPER`, `HEARTBEAT_TIMEOUT`...; `blur > 3` tự chuyển vé sang `LOCKED` & đẩy cảnh báo lên `/hubs/anti-cheat`; Heartbeat định kỳ 15–30s đồng bộ đồng hồ server.
   - **Pre-Cache Audio R2 Private `AES-256-GCM` & Đồng hồ 2 Tầng:** Tại `LobbyScreen`, Backend cấp Presigned GET URL `TTL = 5 phút` (từ `audio_object_key` / `prompt_tts_audio_key`) để Kiosk tải sẵn toàn bộ audio vào cache mã hóa cục bộ (0% buffering lúc thi); mỗi lần phát gọi `POST .../consume-audio-play` nguyên tử (`409 AUDIO_PLAY_LIMIT_EXCEEDED`). Vận hành đồng hồ 2 tầng: **`Section` cứng tuyệt đối (`carry-over = 0`)**, **`Slot` tùy chọn strict + `allow_slot_carry_over` nội bộ Section** (chặn trần `section.deadline_utc`, ân hạn `5s` $\to$ `409 SLOT_LOCKED`/`SECTION_LOCKED`).
   - **Writing Auto-Save 2 Lớp & Niêm phong Audio R2 (`STT_MSSV.webm` + `SHA-256`):** Với `TEXT_WRITING`, lưu nháp cục bộ `AES-GCM` mỗi **3 giây** và sync nền `PUT .../writing-draft` mỗi **45–60 giây khi đổi nội dung** (Optimistic Concurrency `draftVersion`, `409 STALE_DRAFT_VERSION`). Với nhánh Oral, nén Opus `24–32 kbps`, upload trực tiếp lên R2 qua Presigned PUT URL (`..._Q{qOrder}_I{itemOrder}_F{followUp}.webm` nếu có câu con) kèm mã băm `SHA-256`, Persist-First `< 100ms` (`HTTP 202`), xóa sạch dữ liệu tạm và khóa Kiosk (**0% hiện điểm tại phòng thi**).

#### 3.2.2. Tầng 2: Cổng Kết Nối, Định Tuyến, Xác Thực Kép & 3 SignalR Hubs
1. **Cloudflare Edge Network:** Hoạt động tại lớp ngoài cùng qua mạng lưới Anycast toàn cầu cho tên miền chính thức `https://oralexam.io.vn`, bảo vệ DDoS Layer 3/4/7, WAF OWASP Top 10 và TLS 1.3.
2. **Nginx Reverse Proxy & Ingress Router:**
   - **Port 80 $\to$ 443:** Chuyển hướng `HTTP 301 Permanent Redirect`, SSL Offloading (Let's Encrypt) và gắn HSTS, `Referrer-Policy: strict-origin-when-cross-origin`, `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`.
   - **Bảng phân tuyến Upstream:** `/` $\rightarrow$ Container Web SPA (`:3000`); `/api/v1/*` $\rightarrow$ Container Backend .NET 8 (`:5000`); `/hubs/*` $\rightarrow$ WebSocket Upgrade WSS cho 3 SignalR Hubs (`:5000`).
3. **Cơ Chế Xác Thực Kép, Speech Auth & Quản Trị Phiên Tức Thì (`Dual Auth`, `R2` & `RBAC`):**
   - **Xác thực Kép & Chính sách Google OAuth / No-SMTP (R2):** Không chấp nhận truy cập nặc danh và **cấm mở tự đăng ký mật khẩu công khai**. Xác thực qua **Google OAuth 2.0 / GIS** (`POST /api/v1/auth/google-login`, `Authentication:GoogleAllowedDomains` mặc định không giới hạn tên miền — email mới tự tạo role `student` không tự ghi danh, quyền học phần kiểm soát qua `class_enrollments` / Enrollment Gate `HTTP 403`) hoặc **Tài khoản Nhà trường cấp** (`POST /api/v1/auth/password-login`, mật khẩu băm chuẩn **`PBKDF2-SHA256`**, ép đổi mật khẩu lần đầu `mustChangePassword = true` qua `POST /api/v1/auth/change-password`). Theo chính sách **No-SMTP R2 (`AZ-N18`)**, không gửi email ngoài hay self-service `forgot-password`; thông báo dùng In-App Notification 3NF (`notifications`) và cấp lại mật khẩu tạm qua Admin `POST /api/v1/admin/users/{id}/reset-password` (`mustChangePassword = true`).
   - **Thu hồi phiên tức thì & Campus NAT Rate Limiting:** Cột `users.auth_version` tăng ngay khi đổi mật khẩu, reset mật khẩu, khóa tài khoản hoặc đổi vai trò để vô hiệu hóa tức thì mọi JWT/Refresh Token cũ; kết hợp unique index không phân biệt hoa thường (`email`, `username`, `student_code`), khóa tương tranh xoay vòng Refresh Token, HttpOnly cookie `oes_refresh_session`, **Rate Limiting theo `userId` (JWT) cho route đã xác thực** (tránh khóa nhầm toàn bộ phòng thi cùng NAT IP trường FPT), và cơ chế **fail-closed** cho `JWT_SIGNING_KEY` & CORS `https://oralexam.io.vn`.
   - **6 vai trò RBAC chuẩn & Phân quyền Speech API (`AZ-B12`):** `student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin` *(lưu ý: **"Giám khảo"** là giảng viên `lecturer` được phân công chấm/hậu kiểm ca thi thật qua `examiner_user_id`, **không phải một role đăng nhập độc lập thứ 7**)*. Các endpoint `POST/GET /api/v1/speech/tts` và `POST /api/v1/speech/stt` bắt buộc xác thực JWT (`[Authorize]`), chỉ `GET /api/v1/speech/voices` là `[AllowAnonymous]`.
4. **Ba SignalR Core Hubs Chuẩn Hóa (Real-Time Communication):**
   - **`PracticeHub` (`/hubs/practice`):** Đẩy kết quả chấm điểm Scorecard và câu hỏi phụ cho luồng Luyện tập `MF-01` & Thi thử `MF-02` với độ trễ dưới 100ms.
   - **`InClassShiftHub` (`/hubs/in-class-shift`):** Phục vụ Ca thi trong lớp `MF-05` — đẩy tiến độ nộp bài, trạng thái chấm song song (`AI_GRADED`) và điểm AI thời gian thực về Dashboard của **Giảng viên đứng lớp**, đồng thời cập nhật trạng thái tiến trình (`đã nộp / đang chấm / đã chấm`) và thông báo sự kiện chốt sổ điểm (`FINALIZED`) mở hiển thị điểm cho Sinh viên.
   - **`AntiCheatHub` (`/hubs/anti-cheat`):** Đồng bộ cảnh báo vi phạm an ninh phòng thi (`exam_anti_cheat_logs`) và trạng thái giám sát thời gian thực cho `MF-04`.

#### 3.2.3. Tầng 3: Lõi Backend .NET 8 Clean Architecture (33 v1 Controllers & 5 Background Workers)
Vận hành tại cổng nội bộ `5000` theo kiến trúc 4 tầng chuẩn mực, bao gồm **33 v1 REST Controllers chuẩn RFC 7807**:
1. **Phân định trách nhiệm CQRS qua MediatR & Sharded Advisory Locks:** Commands bảo đảm giao dịch ACID kết hợp **Sharded PostgreSQL Advisory Locks** (khóa theo `courseId`, `(courseId, semesterId)`, `shiftId`, `ticketId`, `classId` — loại bỏ hoàn toàn global lock `Guid.Empty` để hàng chục môn và hàng trăm phòng chạy song song); Queries tối ưu đọc `.AsNoTracking()` và explicit projection (tách TOAST `written_answer_text` / `cot_trace` khi list).
2. **MediatR Pipeline Behaviors:** `ValidationBehavior` tích hợp `FluentValidation` chặn cứng các vi phạm nghiệp vụ (`HTTP 422` khi $\sum \text{Rubric} \neq 10.0\text{đ}$, Blueprint $\sum \text{max\_points} \neq 10.00$, lệch ma trận `archetypeCode ↔ gradingMode`, vòng lặp DAG `context_source_slot_id`, Model Answer $< 50$ ký tự, hoặc cấu hình `SELECTED_CLOS` vượt quá số câu/thiếu câu hỏi trong kho) cùng `Logging & PerformanceBehavior` ($> 500\text{ms}$).
3. **Hàng đợi Chịu tải RAM (`BoundedChannel` 1,000 slots):** Khởi tạo từ `System.Threading.Channels` với `BoundedChannelFullMode.Wait`, điều tiết áp lực ngược (Backpressure) khi sinh viên nộp bài đồng loạt.
4. **Năm Tiến Trình Chạy Nền (`5 Background Hosted Workers`):**
   - `GradingQueueWorker`: Xử lý song song đa luồng (`Parallel.ForEachAsync`, **`MaxDegreeOfParallelism = 12`**) chấm điểm cho `MF-01`, `MF-02` và `MF-05` kèm Polly Retry `2s-4s-8s` và chống chấm trùng in-flight.
   - `InClassShiftAutoCloseWorker`: Giám sát thời hạn mở ca của các ca thi trong lớp `MF-05` và tự động chuyển trạng thái đóng nhận bài khi hết giờ.
   - `OfficialExamGradingDispatcher`: Claim `grading_jobs` bằng **`FOR UPDATE SKIP LOCKED`** (hỗ trợ scale đa node không bao giờ chấm trùng) để nạp vào đường ống chấm thi thật `MF-04`.
   - `OfficialExamGradingWorker`: Xử lý song song (`MaxDegreeOfParallelism = 12`) cả nhánh Oral (`TRANSCRIPT_RUBRIC`, ghép ngữ cảnh `exam_question_items` vào 1 Rubric gốc `∑ = 10.0`) lẫn nhánh Writing (`TEXT_RUBRIC` bỏ qua R2/Whisper), tổng hợp điểm `OfficialExamScoreAggregator` độ chính xác `decimal` cao.
   - `OfficialExamDlqReplayWorker`: Định kỳ **5 phút / lần** quét bảng `dead_letter_queues` để tự động nạp lại và chấm bù các tác vụ lỗi mạng/quá tải.

#### 3.2.4. Tầng 4: Tầng Dữ Liệu & Lưu Trữ Bền Vững (52 Bảng Thuần 3NF / `52 DbSet<>` & R2 Private)
1. **Hệ Quản Trị Cơ Sở Dữ Liệu PostgreSQL 16 (Port 5432 Internal):**
   - Tiến hóa 100% chuẩn hóa Bậc 3 (**3NF**) từ nền 38 bảng $\to$ `v3` (`50` bảng Clean-Slate, migration `InitialCleanBaseline`) $\to$ **`v4.1` (`52` bảng / `52 DbSet<>` trong `OralExamDbContext`, migration `AddMf04V4MultiArchetypeAndSlotTimers`)** chia thành **7 Bounded Contexts** (`5 + 8 + 8 + 5 + 4 + 8 + 14 = 52` bảng — xem đầy đủ từ điển dữ liệu tại [ERD_DATABASE_DESIGN.md](../02_database/ERD_DATABASE_DESIGN.md)), kèm `PostgresSchemaReconciler` fail-closed, tắt cứng seed mẫu trên Production (`DATABASE_ENABLE_DEVELOPMENT_SEED=false`), và **6 tối ưu PostgreSQL 16**:
     - **`12` Composite FKs** khóa cứng ranh giới môn học, khung đề, bộ đề, câu con và trạng thái Section/Slot ngay tại tầng DB.
     - **PG 16 `NULLS NOT DISTINCT`** trên `exam_question_submissions (ticket_id, exam_question_id, question_item_id, follow_up_index)` chống nộp trùng cho cả câu đơn (`NULL`), câu con (`UUID`) và các lượt follow-up/roleplay.
     - **2 Covering / Fast Indexes Hot-Path** (`uq_ticket_slot_states_active_cover` & `ix_exam_question_items_question`) cùng State-Machine CHECK 2 nhánh tường minh trên `ticket_slot_states`.
     - **`WITH (fillfactor = 80)`** trên `ticket_slot_states` và `exam_question_submissions` kích hoạt HOT Updates giảm 50–70% I/O index & bloat.
   - **OneWayLockInterceptor:** Chặn cứng mọi lệnh `UPDATE`/`DELETE` bằng `ScoreSheetLockedException` (`HTTP 403 Forbidden`) khi `is_locked = true` trên toàn bộ `student_exam_tickets`, `ticket_section_states`, `ticket_slot_states`, `exam_question_submissions` (sau `publish-grades` ở `MF-04`) hoặc `in_class_exam_shifts` (`finalize-grades` ở `MF-05`), chỉ mở ngoại lệ duy nhất cho quyết định phê duyệt Phúc khảo 5 bước của Cán bộ Khảo thí.
   - **AuditTrailInterceptor:** Tự động ghi vết mọi thao tác điều chỉnh điểm kèm `override_reason` và lịch sử nộp/duyệt/thu hồi bộ đề vào `audit_logs`.
2. **Lưu Trữ Đối Tượng Đám Mây Cloudflare R2 Private (S3-Compatible Zero-Egress — Chỉ dành cho `MF-04`):**
   - Private bucket `oral-exam-bucket` (**KHÔNG dùng public `audio_url`**): (a) audio ngữ liệu đề (`exam_questions.audio_object_key`) và audio TTS câu con (`exam_question_items.prompt_tts_audio_key`) chỉ cấp **Presigned GET URL TTL 5 phút** tại `LobbyScreen` / màn soạn-duyệt đề; (b) audio bài nộp `STT_MSSV.webm` (+ `_I{itemOrder}` cho câu con) niêm phong SHA-256 qua Presigned PUT URL và cấp Presigned GET URL 15 phút cho Evidence Panel (`Zero-R2` cho `MF-01`, `MF-02`, `MF-05`).

#### 3.2.5. Tầng 5: Cụm AI & Voice Services (External AI & Voice Cluster)
1. **Cloudflare Whisper STT Engine (Whisper Large-v3 GPU Node):** Chuyên trách bóc băng các bài thi nói phòng Lab (`MF-04`), xuất `timestamps_json` chi tiết đến từng đoạn phát ngôn phục vụ đối chiếu trên Waveform Player.
2. **Google Gemini 1.5 Flash API (1.8s – 2.5s, Billing Tier 1 — 1,000 RPM):** Sử dụng cho `MF-01`, `MF-02`, AI Simulator `MF-03` và Ca thi trong lớp `MF-05` theo kỹ thuật **Chain-of-Thought (CoT) 3 bước** xuất Structured JSON bám sát Barem Rubric 10.0đ.
3. **Google Gemini 1.5 Pro API (Suy luận sâu & Multimodal):** Sử dụng cho chấm ngầm các ca thi phòng Lab `MF-04` và đối chiếu hình ảnh sơ đồ kỹ thuật kèm Timestamp Citations.
4. **Bộ Quy Tắc Kích Hoạt & Bù Điểm Follow-Up Phân Tầng (4 Luồng Vấn Đáp):**
   - **Luồng 1 (`MF-01` — Luyện tập):** Admin cấu hình (`1–5` câu, mặc định `2`); chỉ kích hoạt ở `[Per-Question]` khi $4.0 \le \text{Score} \le 8.0$ (`[Full-Session]` không có follow-up; Zero-R2).
   - **Luồng 2 (`MF-02` — Thi thử):** Sinh viên chủ động chọn Có/Không Follow-up; AI hỏi xoáy theo ngữ cảnh (`[Needs Follow-up]`, không theo mốc 4.0–8.0) và tính điểm hiệu dụng bù điểm theo `ComputeEffectiveQuestionScore` (Zero-R2).
   - **Luồng 4 (`MF-04` — Thi thật phòng Lab):** 100% Trưởng Bộ Môn cấu hình (`has_follow_up`, `1–5` câu, mặc định `2`); AI hỏi theo ngữ cảnh bài nói; ghi âm trọn vẹn vào `STT_MSSV.webm` trên R2.
   - **Luồng 5 (`MF-05` — Ca thi trong lớp):** 100% Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`) cấu hình (`has_follow_up`, `1–5` câu, mặc định `2`); câu phụ sinh theo ngữ cảnh (có cổng chống từ chối/đọc vẹt), trả lời được bù điểm theo `ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính), bấm Bỏ qua giữ nguyên điểm câu chính (Zero-R2).

---

## <a id="phan-4"></a>🏛️ PHẦN 4: KIẾN TRÚC PHÂN TẦNG CLEAN ARCHITECTURE 4 TẦNG & HỆ SINH THÁI 2 CLIENT

### <a id="phan-41"></a>4.1. Sơ Đồ Phân Tầng Clean Architecture (.NET 8 + React 19 SPA & Desktop Kiosk)

```mermaid
flowchart TD
    subgraph Layer_Client ["Presentation Layer — Dual-Client Tier (Web SPA Port 3000 & Desktop Kiosk BYOD MF-04)"]
        direction TB
        UI_Components["1. Web Application (React 19 Vite SPA - Port 3000 - Đã hiện thực)<br>• Calm Academic Depth · Router v7 Guards 6 Roles · PortalChrome<br>• Practice, MockExam (paused_at), InClassShift (SELECTED_CLOS)<br>• QuestionRubricStudio (7 Archetypes), DeptHeadPortal (CLOs, Blueprint 2 tầng, Bank, Curation)<br>• ExamOfficerConsole (EO 5 bước) & AdminPortal (DLQ Replay), LecturerAuditPortal (Wavesurfer.js)<br>• Web Kiosk Prototype/Fallback: OfficialExamPage.tsx + useKioskLockdown.ts"]
        UI_DesktopKiosk["2. Desktop Kiosk App (oral-exam-desktop-kiosk — Windows 10/11 x64 BYOD, Contract v2.0)<br>• Electron 45 + React 19 + Oes.WindowsAgent cài trên laptop cá nhân SV có Giám thị<br>• Khóa thiết bị X-Device-Id + X-Kiosk-Session-Token, App-Scoped Anti-Cheat (12 loại)<br>• Đồng hồ 2 tầng (Section cứng carry-over=0; Slot carry-over nội bộ), Pre-Cache R2 AES-256-GCM, Writing Auto-Save"]
        UI_Network["Client Network & Speech Adapters<br>• Axios RFC 7807 Client + HttpOnly oes_refresh_session<br>• SignalR Hub Clients (/hubs/practice, /hubs/in-class-shift, /hubs/anti-cheat)<br>• Web Speech STT/TTS (&lt; 0.5s) & Client Rubric Guard (Sum == 10.0)"]
    end

    subgraph Layer_API ["API Layer — Host & Entry Point (ASP.NET Core 8 Web API - Port 5000)"]
        direction TB
        API_Program["Program.cs (Composition Root)<br>• Dependency Injection Wire-up & Fail-closed JWT_SIGNING_KEY<br>• CORS Contract (UseCors trước UseStaticFiles, https://oralexam.io.vn)<br>• DATABASE_ENABLE_DEVELOPMENT_SEED=false trên Production"]
        API_Controllers["33 v1 RESTful API Controllers chuẩn RFC 7807 (/api/v1/*)<br>• AuthController (Dual Auth: Google OAuth PKCE + PBKDF2-SHA256, auth_version)<br>• Admin, Semesters, AcademicPrograms, Courses, CourseOfferings, Classes (Advisory Lock)<br>• CourseQuestionTypes, OfficialBlueprints, ExamSetBank, ExamPreparations, OfficialExamCuration, Questions, Rubrics<br>• Practice, MockExams, InClassShifts (SELECTED_CLOS, pool-stats, finalize-grades)<br>• OfficialExams, OfficialExamKiosk, OfficialExamSubmissions, Proctor, Appeals, Dlq, Verification, Notifications"]
        API_Middleware["Middlewares & Security Guards<br>• GlobalExceptionMiddleware (RFC 7807 ProblemDetails)<br>• JwtBearerAuthMiddleware (Check users.auth_version) & RBAC (6 Roles)<br>• Campus NAT RateLimiting theo userId (JWT)"]
        API_SignalR["3 SignalR Real-Time Hubs<br>• PracticeHub (/hubs/practice)<br>• InClassShiftHub (/hubs/in-class-shift)<br>• AntiCheatHub (/hubs/anti-cheat)"]
    end

    subgraph Layer_App ["Application Layer — Core Business Logic (MediatR CQRS)"]
        direction TB
        App_Commands["CQRS Commands & Handlers<br>• SubmitPracticeAnswerCommand & StartMockExamCommand (Enrollment Gate + Quota)<br>• CreateQuestionCommand, UploadQuestionAudioCommand & SaveOfficialBlueprintCommand (v1->v2)<br>• CreateExamSetCommand (PaperCopy + items), HandOverExamSetsCommand & DecideBankCurationCommand<br>• CompleteTicketSectionCommand (carry-over=0), CompleteTicketSlotCommand, ConsumeSlotAudioPlayCommand & SaveWritingDraftCommand<br>• CreateInClassShiftCommand (SELECTED_CLOS), FinalizeInClassGradesCommand, SubmitAppealCommand & PublishGradesCommand"]
        App_Queries["CQRS Queries & Handlers<br>• GetPracticeHistoryQuery, GetMockExamScorecardQuery & GetStudentDashboardQuery<br>• GetOfficialBlueprintQuery, GetExamSetBankQuery & GetAvailableQuestionsForSlotQuery<br>• GetInClassShiftPoolStatsQuery, GetInClassShiftSubmissionsQuery & GetActiveRotatingPasswordQuery<br>• GetExamAuditEvidenceQuery (mainSubmissions[]), ProposeAppealAllocationQuery & ExportExamGrades Excel/PKI PDF"]
        App_Pipeline["MediatR Pipeline Behaviors<br>• ValidationBehavior (FluentValidation: Rubric ∑=10.0, Blueprint ∑max_points=10.00, DAG Slot, SELECTED_CLOS HTTP 422)<br>• LoggingBehavior & PerformanceTrackingBehavior"]
        App_Interfaces["Application Interfaces (Contracts / Abstractions)<br>• IApplicationDbContext (Sharded Locks: ExecuteShiftAllocationAsync, ExecuteTicketDecisionAsync, BeginRefreshTokenLockScopeAsync)<br>• IGeminiService, IWhisperService, IR2StorageService (Private Presigned URLs), IQuotaService"]
    end

    subgraph Layer_Infra ["Infrastructure Layer — Adapters & External Concerns"]
        direction TB
        Infra_Persistence["Data Access & EF Core 8<br>• OralExamDbContext (52 bảng 3NF = 52 DbSet<> · 2 Active Migrations)<br>• PostgresSchemaReconciler fail-closed & Sharded PostgreSQL Advisory Locks<br>• 12 Composite FKs · PG 16 NULLS NOT DISTINCT · WITH (fillfactor = 80)"]
        Infra_Interceptors["Database Interceptors<br>• OneWayLockInterceptor (Chặn UPDATE/DELETE trên tickets/sections/slots/submissions khi is_locked=true -> HTTP 403)<br>• AuditTrailInterceptor (Ghi audit_logs)"]
        Infra_Channels["In-Memory Bounded Channels<br>• BoundedGradingQueueChannel (1,000 slots Capacity, FullMode.Wait)<br>• ChannelReader / ChannelWriter Thread-Safe Queue"]
        Infra_Workers["5 Background Hosted Services<br>• GradingQueueWorker (Parallel x12) & InClassShiftAutoCloseWorker<br>• OfficialExamGradingDispatcher (FOR UPDATE SKIP LOCKED) & OfficialExamGradingWorker (x12)<br>• OfficialExamDlqReplayWorker (Định kỳ 5 phút quét chấm bù)"]
        Infra_ExternalServices["External Service Adapters<br>• GeminiAiGradingService (Prompt CoT 3 bước, Multimodal & JSON Schema)<br>• WhisperTranscriptionService, R2StorageService (Private Presigned GET 5m / PUT + SHA-256)<br>• PostgreSqlQuotaService & PKI PDF / Excel Export Services"]
    end

    subgraph Layer_Domain ["Domain Layer — Enterprise Kernel (Pure C# POCO)"]
        direction TB
        Domain_Entities["52 Entities Thuần 3NF (= 52 DbSet<> · 7 Bounded Contexts)<br>• [1] User, RefreshToken, SystemConfig, AuditLog, Notification<br>• [2] Semester, AcademicProgram, Course, CourseOffering, CourseClo, CourseLecturer, Class, ClassEnrollment<br>• [3] CourseQuestionType, Rubric, RubricCriterion, PracticeQuestion, ExamQuestion, ExamQuestionItem [v4.1], QuestionReviewRequest, QuestionReviewRequestItem<br>• [4-5] Practice*/Mock*/InClass* (9 bảng Zero-R2)<br>• [6-7] ExamStructure/Section/Slot, ExamAuthoringAssignment, ExamSet/Question, OfficialExamSessionSet, OfficialExamCandidate, OfficialExamSession, RealExamSessionShift, StudentExamTicket, TicketSectionState, TicketSlotState [v4.1], ExamQuestionSubmission, ExamAntiCheatLog, GradingJob, DeadLetterQueue, AiEvaluation*, LecturerAudit*, AppealRequest"]
        Domain_Enums["Domain Enums & Value Objects<br>• UserRole (6 Roles), QuestionArchetype (7 kiểu), SlotGradingMode (4 chế độ), TicketSectionStatus/TicketSlotStatus<br>• BloomLevel, QuestionDifficulty, UsageScope, QuestionSource, ApprovalStatus<br>• TicketStatus (7 trạng thái HOA: SCHEDULED -> LOCKED), InClassPoolMode"]
        Domain_Exceptions["Domain Business Exceptions<br>• DomainValidationException, EntityNotFoundException<br>• ExamQuotaExceededException, ScoreSheetLockedException"]
    end

    %% Dependency Arrows
    UI_Components --> UI_Network
    UI_DesktopKiosk --> UI_Network
    UI_Network -->|Giao tiếp REST & WSS| API_Controllers
    UI_Network -.->|Lắng nghe sự kiện 3 Hubs| API_SignalR
    API_Controllers -->|Dispatch Commands| App_Commands
    API_Controllers -->|Dispatch Queries| App_Queries
    App_Commands -->|Pipeline qua ValidationBehavior| App_Pipeline
    Infra_Persistence -->|Implement| App_Interfaces
    Infra_ExternalServices -->|Implement| App_Interfaces
    App_Commands -->|Thao tác nghiệp vụ thực thể| Domain_Entities
    App_Queries -->|Truy vấn dữ liệu| Domain_Entities
    Infra_Persistence -->|Ánh xạ ORM CSDL| Domain_Entities
```

### <a id="phan-42"></a>4.2. Ranh Giới 4 Tầng & Nguyên Lý Đảo Ngược Phụ Thuộc (DIP)
- **Domain Layer (Hạt nhân bất biến):** Chứa 100% C# POCO thuần túy (**52 Entities chuẩn 3NF** tương ứng `52 DbSet<>`), tuyệt đối không phụ thuộc bất kỳ framework hay ORM nào. Nắm giữ các quy tắc bất biến: 7 trạng thái vé thi viết HOA (`SCHEDULED` $\to$ `LOCKED`), **7 `QuestionArchetype`**, `4` `SlotGradingMode`, phân loại Bloom, chế độ nguồn đề và ngoại lệ nghiệp vụ (`ScoreSheetLockedException`).
- **Application Layer (Điều phối nghiệp vụ):** Độc lập với cơ sở dữ liệu và công nghệ bên ngoài. Triển khai CQRS qua MediatR; kiểm soát tập trung Barem Rubric $\sum \equiv 10.0\text{đ}$, Blueprint $\sum \text{max\_points} \equiv 10.00$, DAG `context_source_slot_id`, ma trận `archetypeCode ↔ gradingMode`, cổng ghi danh `StudentCourseAccess`, quy tắc `SELECTED_CLOS`, thuật toán `OfficialExamScoreAggregator` & `ComputeEffectiveQuestionScore`, và khóa bảo vệ `ShiftMutationGuard`.
- **Infrastructure Layer (Triển khai kỹ thuật):** Thực thi các Interfaces của Application: kết nối PostgreSQL 16 qua EF Core 8 (`OralExamDbContext` **`52 DbSet<>`**, `2` active EF migrations, `PostgresSchemaReconciler` fail-closed, Sharded PostgreSQL advisory locks, `12` Composite FK, `NULLS NOT DISTINCT`, `WITH (fillfactor = 80)`), băm mật khẩu `PBKDF2-SHA256`, hàng đợi `BoundedChannel` 1,000 slots, **5 Background Workers** (`FOR UPDATE SKIP LOCKED`), giao tiếp Gemini/Whisper/R2 Private và khóa điểm bất biến bằng `OneWayLockInterceptor`.
- **API Layer (Cổng tiếp nhận & Host):** Khởi tạo Composition Root (`Program.cs`) với kiểm tra fail-closed cấu hình bảo mật, vận hành **33 v1 REST Controllers chuẩn RFC 7807 (`ProblemDetails`)** và duy trì kết nối thời gian thực trên **3 SignalR Hubs** (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`).

---

## <a id="phan-5"></a>🌐 PHẦN 5: SƠ ĐỒ HẠ TẦNG MẠNG & TRIỂN KHAI DOCKER/NGINX TOPOLOGY

### <a id="phan-51"></a>5.1. Sơ Đồ Mạng & Containerization Topology (Mermaid)

```mermaid
flowchart TD
    subgraph Client_Locations ["Phạm Vi Truy Cập 2 Phân Hệ Client (WAN & Phòng Thi BYOD Có Giám Thị)"]
        WAN_User["Người Dùng Web SPA (6 Vai trò RBAC)<br>• Web Browser (React 19 Vite SPA - Calm Academic Depth)<br>• Kết nối HTTPS/TLS 1.3 tới https://oralexam.io.vn"]
        Lab_Network["Phòng Thi Chính Thức Đại Học FPT (BYOD Laptop SV + Giám Thị, chuẩn 24 SV/phòng)<br>• oral-exam-desktop-kiosk (Windows 10/11 x64, Electron 45 + Oes.WindowsAgent, Contract v2.0)<br>• (Hoặc Web Kiosk Prototype OfficialExamPage.tsx khi kiểm thử)<br>• Whitelist https://oralexam.io.vn & R2 Private Presigned GET/PUT"]
    end

    subgraph Edge_Security ["Vành Đai An Ninh & Phân Phối (Edge & VPS Ingress 103.90.226.9)"]
        Cloudflare_Edge["Cloudflare Edge Network (Global Anycast)<br>• DDoS Protection Layer 3/4/7 & WAF OWASP Top 10<br>• DNS https://oralexam.io.vn & SSL/TLS 1.3"]
        Reverse_Proxy["Nginx Ingress / Reverse Proxy (Ubuntu 24.04 LTS Host)<br>• UFW chỉ mở 22 / 80 / 443; Port 80 -> 301 HTTPS 443<br>• SSL Let's Encrypt, HSTS & CORS https://oralexam.io.vn<br>• Upstream: / -> :3000, /api/v1/* & /hubs/* -> :5000"]
    end

    subgraph Production_Host ["VPS Production (Vietnix NVME LINUX 3: 4 CPU, 6GB RAM + 4GB Swap, /opt/oralexam)"]
        subgraph Docker_Engine ["Docker Compose Topology (oralexam-net)"]
            FE_Container["Container: oralexam-frontend<br>• React 19 (Vite) Production Build<br>• Internal Port: 3000"]
            BE_Container["Container: oralexam-backend (.NET 8 Kestrel - Port 5000)<br>• 33 v1 Controllers RFC 7807 & 3 SignalR Hubs<br>• BoundedChannel (1,000 slots) & 5 Background Workers (x12, SKIP LOCKED)<br>• Fail-closed JWT_SIGNING_KEY & DATABASE_ENABLE_DEVELOPMENT_SEED=false"]
            DB_Container["Container: oralexam-postgres (PostgreSQL 16 - Port 5432 Internal)<br>• 52 Bảng 3NF (52 DbSet<> · v3 50 + v4.1 +2 · CẤM mở ra Internet)<br>• max_connections = 220..300 · Npgsql MaxPoolSize = 200<br>• Automated Pre-Deploy Backup & Rollback Snapshot"]
        end
    end

    subgraph Cloud_Infrastructure ["Hạ Tầng Đám Mây & Dịch Vụ Ngoài (External Cloud & AI)"]
        Google_AI["Google Gemini AI (Billing Tier 1 - 1,000 RPM)<br>• Gemini 1.5 Flash & Gemini 1.5 Pro<br>• HTTPS REST API Endpoint"]
        Whisper_Service["Whisper STT Server Service<br>• OpenAI Whisper Large-v3 (GPU Worker Node)<br>• Server-side Audio Transcription kèm Timestamps"]
        Cloudflare_R2["Cloudflare R2 Private Object Storage<br>• S3-Compatible Zero-Egress (oral-exam-bucket — KHÔNG public audio_url)<br>• Presigned GET 5m (Audio đề/TTS Lobby) & Presigned PUT STT_MSSV.webm + SHA-256 (MF-04)"]
        Google_OAuth["Google Cloud OAuth 2.0 Provider<br>• Authorized JavaScript origins: https://oralexam.io.vn"]
        FPT_Exam_Portal["Hệ Thống Khảo Thí FPT<br>• Import DSSV FE/RE (Excel/CSV) & Export Excel (.xlsx) + PDF ký số PKI"]
    end

    %% Network Routes
    WAN_User -->|HTTPS 443 / WSS| Cloudflare_Edge
    Lab_Network -->|HTTPS 443 Kiosk BYOD Mode| Cloudflare_Edge
    Cloudflare_Edge -->|Proxy Encrypted Traffic| Reverse_Proxy

    Reverse_Proxy -->|Proxy Pass / và static assets| FE_Container
    Reverse_Proxy -->|Proxy Pass /api/v1/* và WSS 3 Hubs /hubs/*| BE_Container

    BE_Container -->|Internal TCP 5432 / Npgsql Pool (Max 200)| DB_Container

    %% Outbound Cloud Integrations
    BE_Container -->|REST HTTPS Call Outbound| Google_AI
    BE_Container -->|Dispatch Audio for Batch STT| Whisper_Service
    BE_Container -->|Generate Private Presigned GET/PUT & Verify SHA-256| Cloudflare_R2
    Lab_Network -->|Pre-Cache GET 5m & Direct Presigned PUT STT_MSSV.webm| Cloudflare_R2
    BE_Container -->|PKCE Token Verification| Google_OAuth
    BE_Container <-->|Import DSSV & Export .xlsx / PKI PDF| FPT_Exam_Portal
```

### <a id="phan-52"></a>5.2. Bảng Phân Bổ Cổng Mạng, Vùng Cách Ly & Chính Sách Tường Lửa

| Vùng mạng (Zone) | Thành phần hệ thống | Cổng tiếp nhận (Port) | Giao thức | Chính sách truy cập & Ranh giới bảo mật |
|:---|:---|:---:|:---:|:---|
| **Public Edge** | Cloudflare Edge Network | `80`, `443` | HTTP, HTTPS / TLS 1.3 | Tiếp nhận toàn bộ lưu lượng công cộng tới `https://oralexam.io.vn`, lọc DDoS Layer 3/4/7. |
| **Ingress Gateway** | Nginx Reverse Proxy (`103.90.226.9`) | `80`, `443` | HTTPS / WSS | UFW chỉ mở `22/80/443`, chuyển hướng 80 $\rightarrow$ 443, SSL Let's Encrypt, Rate Limiting, HSTS. |
| **Presentation Tier** | `oralexam-frontend` (React 19 SPA) | `3000` (Nội bộ) | HTTP | Chỉ lắng nghe từ Nginx trong mạng nội bộ Docker `oralexam-net`. |
| **Application Tier** | `oralexam-backend` (.NET 8 API) | `5000` (Nội bộ) | HTTP / WSS | **33 v1 Controllers** `/api/v1/*` và 3 SignalR Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`). |
| **Database Tier** | `oralexam-postgres` (PostgreSQL 16) | `5432` (Nội bộ) | TCP / PostgreSQL | **CẤM TUYỆT ĐỐI mở ra Internet**. **52 bảng 3NF**, Backend kết nối qua Npgsql Pool `MaxPoolSize=200`. |
| **Object Storage** | Cloudflare R2 (Private Bucket) | `443` | S3 API HTTPS | Zero-Egress, chỉ dùng cho `MF-04` (KHÔNG public `audio_url`): Presigned GET 5p (Audio đề/Lobby), Presigned PUT/GET 15p (bài làm `STT_MSSV.webm`). |
| **External AI** | Gemini 1.5 (Tier 1: 1,000 RPM) & Whisper | `443` | HTTPS REST | Gọi ra ngoài (Outbound Call) từ 5 Background Workers qua API Key bảo mật. |

### <a id="phan-53"></a>5.3. Cấu Hình Reverse Proxy, Quy Trình CD An Toàn & Lộ Trình Phát Triển Phân Kỳ

#### Cấu hình Nginx Upstream & SignalR WebSocket Upgrade (`nginx.conf`):
```nginx
upstream frontend_upstream {
    server oralexam-frontend:3000;
}

upstream backend_upstream {
    server oralexam-backend:5000;
}

server {
    listen 80;
    server_name oralexam.io.vn;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name oralexam.io.vn;

    ssl_certificate /etc/nginx/certs/fullchain.pem;
    ssl_certificate_key /etc/nginx/certs/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;

    # Security Headers
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    # Rate Limiting
    limit_req zone=api_limit burst=20 nodelay;

    # Frontend Route (React 19 Vite SPA - Port 3000)
    location / {
        proxy_pass http://frontend_upstream;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }

    # Backend API Route (33 v1 Controllers RFC 7807 - Port 5000)
    location /api/v1/ {
        proxy_pass http://backend_upstream;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # SignalR WebSocket Route (/hubs/practice, /hubs/in-class-shift, /hubs/anti-cheat)
    location /hubs/ {
        proxy_pass http://backend_upstream;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
        proxy_read_timeout 300s;
    }
}
```

#### Chiến lược CD Production (`https://oralexam.io.vn`) & Lộ trình Phát triển `v3 → v4.1 → v4.2 → v4.3`:
- **CD GitHub Actions kiểm soát chặt (`workflow_dispatch` gắn commit SHA):** Triển khai xuống `/opt/oralexam` trên VPS Ubuntu 24.04 LTS (`103.90.226.9`, 4 CPU, 6GB RAM + 4GB `/swapfile`, 50GB NVMe), tự động chụp bản sao lưu PostgreSQL (`pg_dump -Fc`) trước khi nâng cấp, kiểm tra sức khỏe container sau deploy và **rollback tự động** về image SHA liền trước nếu health-check thất bại.
- **Chốt chặn Fail-Closed Production:** Từ chối khởi động nếu thiếu/yếu `JWT_SIGNING_KEY`, khóa cứng `CORS` về `https://oralexam.io.vn`, tắt cứng bộ tạo dữ liệu mẫu (`DATABASE_ENABLE_DEVELOPMENT_SEED=false`), và cấu hình chứng thư PKI ký số PDF (`PDF_SIGNING_REQUIRE_CERTIFICATE=true`).
- **Lộ trình Phát triển Phân kỳ 4 Đợt (Zero-Risk Roadmap):**
  1. **Đợt 0 (`MF-04 v3` — Đã chốt lõi `50` bảng 3NF):** Hoàn thiện toàn bộ 6 roles RBAC, `MF-01..05`, Khung đề 2 tầng `Section → Slot`, Ngân hàng Bộ đề đa học kỳ, EO 5 bước và Desktop Kiosk BYOD `oral-exam-desktop-kiosk` (Windows 10/11 x64).
  2. **Đợt 1 (`MF-04 v4.1` — Đang triển khai đồng bộ `52` bảng 3NF, Contract `v2.0`):** `+2` bảng (`exam_question_items`, `ticket_slot_states`), hỗ trợ `STIMULUS_MULTI_ORAL` (Ngữ liệu + Audio R2 Private + Notepad + Nhiều câu con `min–max`) và `TEXT_WRITING` (Auto-Save 2 lớp `3s` local / `45–60s` DB), đồng hồ 2 tầng (`Section` cứng `carry-over = 0`, `Slot` tùy chọn strict + carry-over nội bộ Section).
  3. **Đợt 2 (`MF-04 v4.2` — Đa Phương Thức AI):** Hiện thực runtime cho `ORAL_CLOZE_READ_ALOUD` (`AUDIO_NATIVE_RUBRIC` + fallback Whisper gắn cờ `is_suspicious`), `ORAL_REPRODUCTION` (`CROSS_BLOCK_CHECK`), và `AUDIO_PROMPT_ORAL` (Pre-generated TTS trên `exam_question_items.prompt_tts_audio_key`).
  4. **Đợt 3 (`MF-04 v4.3` — Hội Thoại AI):** Hiện thực `AI_ROLEPLAY` (Multi-Turn + VAD 8s + R2 async + câu đệm cục bộ `fallbackAssistantLines[]` khi rớt mạng; định hướng tương lai Gemini Live API).

---

## <a id="phan-6"></a>🔄 PHẦN 6: LUỒNG DỮ LIỆU TƯƠNG TÁC CỦA 5 MAIN FLOWS (MF-01 → MF-05) & BỘ QUY TẮC FOLLOW-UP KÉP

### <a id="phan-61"></a>6.1. Sơ Đồ Tổng Quan Luồng Dữ Liệu 5 Main Flows (Mermaid)

```mermaid
flowchart TD
    subgraph MF01_Box ["MF-01: Luyện Tập Tự Do (Interactive Practice - Zero-R2)"]
        direction TB
        M1_Start["Enrollment Gate (StudentCourseAccess -> HTTP 403)<br>SV chọn Môn & Chế Độ:<br>• [Per-Question]: On-Demand + Anti-3-Consecutive<br>• [Full-Session]: Progressive 3-10 câu Dễ -> Khó"]
        M1_Speech["TTS đọc đề ↔ Micro thu âm / Gõ phím (Timeout 5m -> HTTP 410)"]
        M1_Buffer["Màn hình đệm hiệu đính Code-Switching (10-300s, mặc định 60s)"]
        M1_Queue["Hàng đợi 4 tầng Zero Data Loss<br>(Persist PENDING &lt; 100ms -> BoundedChannel -> Polly -> DLQ)"]
        M1_AI["Gemini 1.5 Flash CoT chấm Barem Rubric 10.0"]
        M1_A2["Kiểm tra điểm [Per-Question]: 4.0 &le; Score &le; 8.0<br>-> Kích hoạt câu hỏi đào sâu A2 (Admin cấu hình 1-5, mặc định 2)"]
        M1_Start --> M1_Speech --> M1_Buffer --> M1_Queue --> M1_AI --> M1_A2
    end

    subgraph MF02_Box ["MF-02: Thi Thử Bấm Giờ (Timed Mock Exam - Zero-R2)"]
        direction TB
        M2_Quota["Enrollment Gate (HTTP 403) + ExamStructure Active (HTTP 409)<br>Bốc đề theo cấu trúc/Bloom của Trưởng BM (SV không tự chọn độ khó)<br>PostgreSQL Quota Guard max_mock_exams_per_day GMT+7 (HTTP 429)"]
        M2_Timer["Đồng hồ server-authoritative hỗ trợ tạm dừng (paused_at)"]
        M2_Gate["Voice-First Gate: Khóa ô gõ phím,<br>bắt buộc phát biểu bằng giọng nói trước"]
        M2_FollowUp["Follow-up: SV tự chọn Có/Không; Hỏi theo ngữ cảnh<br>& Bù điểm theo ComputeEffectiveQuestionScore"]
        M2_Scorecard["Instant Feedback Scorecard theo CLO & Rubric<br>(Lưu vĩnh viễn vào mock_exam_sessions)"]
        M2_Quota --> M2_Timer --> M2_Gate --> M2_FollowUp --> M2_Scorecard
    end

    subgraph MF03_Box ["MF-03: Ngân Hàng Đề, 7 Archetypes, Khung Đề 2 Tầng & Ngân Hàng Bộ Đề (Hai Kho Độc Lập R8)"]
        direction TB
        M3_CLO["Kho Chuẩn Đầu Ra (course_clos 3NF) & Loại Câu Hỏi (course_question_types — 7 QuestionArchetype)<br>Chặn xóa CLO/Loại câu đang tham chiếu (HTTP 409 -> chuyển is_active=false)"]
        M3_AIGen["Gemini 1.5 Flash tự động sinh câu hỏi từ CLO:<br>• Bloom 1-6 & 1 Rubric gốc ∑=10.0đ bất biến<br>• Model Answer &ge; 50 ký tự & Tiêu chí chi tiết"]
        M3_Manual["Giảng viên biên soạn thủ công (source='manual')<br>Đính kèm ảnh &le; 5MB (Magic Bytes) / Audio R2 Private &le; 25MB + exam_question_items (8 cột 3NF)"]
        M3_DupCheck["Kiểm tra độ tương đồng ngữ nghĩa / pg_trgm<br>Nhãn vàng ẩn danh (&le; 70%) & Lọc trùng nạp kho kỳ sau (70-79% vàng / &ge; 80% đỏ)"]
        M3_Review["Giảng viên soạn Bộ đề Phần->Slot (Phân công & Chủ động)<br>Chọn Ngân hàng khóa cứng read-only (clone PaperCopy+items) hoặc Tạo tay -> Gửi duyệt"]
        M3_DeptApprove["Trưởng Bộ Môn thẩm định & Phê duyệt<br>(APPROVED, NEEDS_REVISION, REJECTED)"]
        M3_Blueprint["Khung đề 2 tầng OfficialBlueprint (v1->v2): Section (cứng carry-over=0) -> Slot (∑max_points=10.00)<br>Khóa hành lang min..max câu con, DAG context_source_slot, grading_mode, Voice/Follow-up"]
        M3_ExamSets["Ngân hàng Bộ đề đa học kỳ (exam_sets -> OFFICIAL)<br>Bàn giao có kiểm soát qua official_exam_session_sets (chống trùng cùng học kỳ FE/RE)"]
        M3_CLO --> M3_AIGen --> M3_DupCheck --> M3_Review
        M3_Manual --> M3_DupCheck
        M3_Review --> M3_DeptApprove --> M3_Blueprint --> M3_ExamSets
    end

    subgraph MF04_Box ["MF-04: Thi Thật BYOD Desktop Kiosk (v3 + v4.1), Đồng Hồ 2 Tầng, Công Bố & Phúc Khảo 5 Bước"]
        direction TB
        M4_P0["EO 5 bước: Tạo kỳ FE/RE & Import DSSV -> Tạo ca (max_seats 24, ShiftMutationGuard)<br>Yêu cầu đề (Strict Gate Q7 422) -> Random cân bằng ca cuối & phát đề (session_set_id 3NF)"]
        M4_P1["Giám thị điểm danh SeatNumber 1..max_seats & đối chiếu CCCD/Thẻ SV<br>oral-exam-desktop-kiosk (Windows 10/11 x64 BYOD, Contract v2.0): X-Device-Id + Pre-Cache R2 AES-256-GCM"]
        M4_P2["Làm bài theo 7 Archetypes & Đồng hồ 2 tầng (Section cứng carry-over=0; Slot carry-over nội bộ)<br>Oral: Upload R2 STT_MSSV.webm + SHA-256 | Writing: Auto-Save 3s local / 45-60s DB"]
        M4_P3["Nộp bài: Persist SUBMITTED &lt; 100ms, xóa dữ liệu tạm & khóa Kiosk (0% điểm liền)<br>OfficialExamGradingWorker (x12, SKIP LOCKED) chấm ngầm Oral & TEXT_RUBRIC"]
        M4_P4["Giám khảo hậu kiểm Evidence Panel đa câu (mainSubmissions[] & Waveform Player)<br>Chấm thang 0-10, BE tự quy đổi trọng số max_points chính xác cao (OfficialExamScoreAggregator)"]
        M4_Lock["Khảo thí Publish Điểm -> One-Way Lock (tickets/sections/slots is_locked=true) + Excel & PDF PKI<br>SV xem điểm Portal & Phúc khảo 5 bước do Khảo thí điều phối (&le; 24 bài/GV)"]
        M4_P0 --> M4_P1 --> M4_P2 --> M4_P3 --> M4_P4 --> M4_Lock
    end

    subgraph MF05_Box ["MF-05: Ca Thi Trong Lớp SELECTED_CLOS, Anti-Collision & Chốt Điểm FINALIZED"]
        direction TB
        M5_Start["Chỉ GV đứng lớp (Class.LecturerId) tạo ca: shift_name, N câu (1..10),<br>selected_difficulties (easy|medium|hard), Pool Mode (ALL_COURSE_BANK | SELECTED_CLOS)<br>Chặn HTTP 422 nếu selected_clo_ids &gt; N hoặc thiếu câu; Follow-up (1..5, mặc định 2)"]
        M5_OTP["TotpPasswordEngine sinh OTP 6 ký tự xoay vòng 5 phút + Grace 30-60s<br>Lưu in_class_shift_passwords 3NF (không dùng RAM tạm)"]
        M5_Join["SV đã ghi danh lớp nhập OTP -> Bốc cố định N câu Anti-Collision:<br>Cân bằng CLO & độ khó, ưu tiên tần suất thấp nhất (giữ nguyên khi resume)"]
        M5_Speak["SV trả lời câu chính + câu phụ ngữ cảnh (chống từ chối/đọc vẹt,<br>bù điểm ComputeEffectiveQuestionScore &ge; câu chính; Bỏ qua giữ điểm chính)<br>Persist-First &lt; 100ms vào in_class_exam_submissions (SUBMITTED, Zero-R2)"]
        M5_Queue["Đẩy task vào BoundedChannel (1,000 slots RAM)<br>GradingQueueWorker xử lý song song đa luồng (MaxDegreeOfParallelism = 12)"]
        M5_GradeGV["Gemini 1.5 Flash chấm Barem 10.0 (AI_GRADED) -> Đẩy điểm real-time qua /hubs/in-class-shift CHỈ CHO GV<br>(Khi làm bài SV chỉ thấy 'đã nộp / đang chấm / đã chấm' + câu phụ, ẩn con số điểm!)"]
        M5_Review["GV theo dõi real-time & hậu kiểm bài nộp trên Dashboard (AUDITED)"]
        M5_Lock["GV bấm Chốt Điểm (POST .../finalize-grades) -> FINALIZED & One-Way Lock (is_locked=true)<br>-> MỞ HIỂN THỊ ĐIỂM & NHẬN XÉT CHÍNH THỨC CHO SINH VIÊN"]
        M5_Start --> M5_OTP --> M5_Join --> M5_Speak --> M5_Queue --> M5_GradeGV --> M5_Review --> M5_Lock
    end

    subgraph Core_Shared_Data ["Tài Nguyên Dữ Liệu Dùng Chung (Shared Kernel)"]
        Shared_QB[("Ngân Hàng Câu Hỏi, 7 Archetypes, Khung Đề 2 Tầng & Bộ Đề<br>(course_clos, course_question_types, practice_questions, exam_questions, exam_question_items, exam_sets)")]
        Shared_Queue["Bounded Channel In-Memory Queue (1,000 slots)"]
        Shared_AI["Google Gemini 1.5 API (Flash / Pro CoT Engine)"]
        Shared_Audio["Cloudflare R2 Private Storage (KHÔNG public audio_url — Chỉ MF-04)"]
        Shared_DB[("PostgreSQL 16 — 52 Bảng Thuần 3NF (52 DbSet<> · v3 50 + v4.1 +2)")]
    end

    %% Cross-Flow Integrations
    M3_ExamSets -->|Bàn giao bộ đề official_exam_session_sets| M4_P0
    Shared_QB -.->|Cung cấp câu hỏi tự luyện practice_questions| M1_Start
    Shared_QB -.->|Bốc đề thi thử từ practice_questions| M2_Quota
    Shared_QB -.->|Cấp đề ca thi chính thức exam_questions + items| M4_P0
    Shared_QB -.->|Cấp câu hỏi ALL_COURSE_BANK / SELECTED_CLOS| M5_Start

    M1_Queue --> Shared_Queue
    M4_P3 --> Shared_Queue
    M5_Speak --> Shared_Queue
    Shared_Queue --> Shared_AI

    M4_P2 -->|Lưu trữ file âm thanh| Shared_Audio
    Shared_Audio -->|Kéo file bóc băng| M4_P3

    M1_AI --> Shared_DB
    M2_Scorecard --> Shared_DB
    M4_Lock --> Shared_DB
    M5_Lock --> Shared_DB
```

### <a id="phan-62"></a>6.2. Ma Trận So Sánh Toàn Diện 5 Main Flows (MF-01 → MF-05)

| Tiêu chí so sánh | MF-01: Luyện tập tự do | MF-02: Thi thử bấm giờ | MF-03: Ngân hàng đề, 7 Archetypes & Khung đề 2 tầng | MF-04: Thi thật BYOD Desktop Kiosk (`v3 + v4.1`) & Phúc khảo | MF-05: Ca thi trong lớp `SELECTED_CLOS` & Chốt điểm `FINALIZED` |
|:---|:---|:---|:---|:---|:---|
| **Tác nhân chính** | Sinh viên SE đã `enrolled` lớp active (`ACT-01 / student`) | Sinh viên SE đã `enrolled` lớp active (`ACT-01 / student`) | Giảng viên (`ACT-02 / lecturer`) & Trưởng Bộ Môn (`ACT-04 / department_head`) | Khảo thí (`ACT-05`), Giám thị (`ACT-06`), Giảng viên/Giám khảo (`ACT-02`), Sinh viên (`ACT-01`), Trưởng Bộ Môn (`ACT-04`) | **Chỉ Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`)** & Sinh viên đã ghi danh lớp (`ACT-01 / student`) |
| **Mục tiêu sư phạm** | Formative Assessment (Rèn luyện phản xạ) | Mock Pressure (Tập dượt áp lực thời gian) | Governance & Accreditation (CLOs, 7 Archetypes, Blueprint 2 tầng & Ngân hàng Bộ đề) | Summative Assessment (Đánh giá kết thúc môn lấy điểm chính thức đa ngành) | Formative Assessment (Đánh giá quá trình: Quiz / Progress Test trực tiếp tại lớp) |
| **Cơ chế kiểm soát** | Cổng ghi danh `StudentCourseAccess` (`HTTP 403`). `[Per-Question]`: On-Demand + Anti-3-Consecutive. `[Full-Session]`: Progressive 3–10 câu Dễ $\to$ TB $\to$ Khó, KHÔNG follow-up. Timeout 5 phút (`SessionInactivityTimeoutMinutes=5`, `HTTP 410 Gone`), bảo toàn điểm. DLQ do Admin quản lý. | Cổng ghi danh (`HTTP 403`), câu hỏi chọn theo `ExamStructure MOCK` active do Trưởng BM quản lý (**SV không tự chọn độ khó**, thiếu trả `HTTP 409`), Daily Quota Guard GMT+7 (`max_mock_exams_per_day`, `HTTP 429 QUOTA_EXCEEDED`), Voice-First Gate, đồng hồ server-authoritative hỗ trợ tạm dừng (`paused_at`, tối đa 15p), Instant Scorecard theo CLO. DLQ do Admin quản lý. | Quản lý `course_clos` 3NF (`HTTP 409` bảo vệ tham chiếu) & `course_question_types` (**7 `QuestionArchetype`**); Khung đề 2 tầng `Section → Slot` (`∑ max_points = 10.00`, `v1 → v2` tuyến tính, hành lang `min..max` câu con, DAG `context_source_slot_id`); Tách 2 kho R8 (`practice_questions` vs `exam_questions` + `exam_question_items` 8 cột 3NF); `1 ExamQuestion = 1 Rubric gốc ∑ = 10.0` (`HTTP 422`); Đề mẫu + nhãn vàng $\le 70\%$ + Ngân hàng Bộ đề đa học kỳ (`official_exam_session_sets`) + Lọc trùng `pg_trgm` (`70–79%`/`≥ 80%`). | `oral-exam-desktop-kiosk` (Windows 10/11 x64 BYOD, Electron 45 + `Oes.WindowsAgent`, Contract `v2.0`; Web `OfficialExamPage.tsx` là bản fallback): khóa thiết bị `X-Device-Id` + `X-Kiosk-Session-Token` (bỏ ép khớp `ip_address`), đổi máy qua `unlock-device` + Fast-Forward 2 tầng, 12 `AntiCheatEventType` (`blur > 3` $\to$ `LOCKED`), **Đồng hồ 2 tầng** (`Section` cứng `carry-over = 0`, `Slot` tùy chọn strict + carry-over nội bộ, ân hạn `5s`), Pre-Cache Audio R2 Private `AES-256-GCM`, Writing Auto-Save `3s`/`45–60s`, Persist-First `< 100ms` (0% điểm liền), Hậu kiểm quy đổi trọng số, EO 5 bước (`publish-grades` $\to$ One-Way Lock + Excel/PDF PKI), Phúc khảo 5 bước ($\le 24$ bài/GV) & DLQ do Khảo thí quản lý. | Quyền sở hữu độc quyền `Class.LecturerId`; cấu hình `shift_name`, `total_questions_per_student` (`1..10`), `selected_difficulties` (`easy\|medium\|hard`), `question_pool_mode` (**`ALL_COURSE_BANK` \| `SELECTED_CLOS`** qua `selected_clo_ids` + `GET .../pool-stats`, chặn `HTTP 422` khi thiếu câu; giữ đọc tương thích ngược `SELECTED_POOL`); TOTP 6 ký tự 300s + `grace_until` 60s; Anti-Collision cố định $N$ câu; `GradingQueueWorker` (`x12`) đẩy điểm real-time qua `/hubs/in-class-shift` **chỉ cho GV**; điểm & nhận xét của SV chỉ hiện sau **`FINALIZED`** (`is_locked = true`). |
| **Xử lý âm thanh & văn bản** | Web Speech STT/TTS (dưới 0.5s) | Voice-First Gate (Bắt buộc nói qua mic) | Text Rubric, Multimodal Image (`<= 5MB`), Audio ngữ liệu R2 Private (`<= 25MB`) | Whisper Large-v3 STT + Pre-Cache Audio R2 Private + `TEXT_WRITING` (`TEXT_RUBRIC`) | Web Speech STT/TTS hoặc gõ hiệu đính transcript |
| **Lưu trữ âm thanh** | **Zero-R2** (Chỉ lưu transcript) | **Zero-R2** (Chỉ lưu transcript) | R2 Private `audio_object_key` / `prompt_tts_audio_key` (**KHÔNG public `audio_url`**) | **Cloudflare R2 Private** (`STT_MSSV.webm` + SHA-256; Writing bỏ qua R2) | **Zero-R2** (Chỉ lưu transcript & đánh giá CSDL) |
| **Mô hình AI** | Gemini 1.5 Flash (CoT 3 bước) | Gemini 1.5 Flash (Dual-Path) | Gemini 1.5 Flash (Sinh từ CLO & AI Simulator) | Gemini 1.5 Pro (Chấm ngầm Oral/Writing & Doubt Guard) | Gemini 1.5 Flash (CoT Rubric song song `x12`) |
| **Quy tắc Follow-up** | **Admin cấu hình (`1–5` câu, mặc định `2`); `[Per-Question]` khi $4.0 \le \text{Score} \le 8.0$, `[Full-Session]` KHÔNG có** | **SV tự chọn Có/Không; AI hỏi ngữ cảnh & bù điểm theo `ComputeEffectiveQuestionScore`** | Không áp dụng | **100% Trưởng Bộ Môn cấu hình theo từng Slot (`exam_structure_slots`: `1–5` câu; `TEXT_WRITING` bắt buộc `false`; cắt khi Phần còn `< 15s`)** | **100% GV phụ trách lớp cấu hình (`1–5` câu, mặc định `2`); bù điểm `ComputeEffectiveQuestionScore` ($\ge$ câu chính), Bỏ qua giữ điểm chính** |
| **Tính năng độc bản** | Đệm sửa Code-Switching (`10–300s`, mặc định `60s`); Enrollment Gate (`HTTP 403`); Inactivity Timeout 5m (`HTTP 410`); Zero-R2 | Nguồn `practice_questions`, bốc theo `ExamStructure MOCK` (`HTTP 409`), tạm dừng đồng hồ (`paused_at` max 15p), Instant Scorecard CLO; Zero-R2 | 7 `QuestionArchetype`; Khung đề 2 tầng `Section → Slot` (`v1 → v2`); `exam_question_items` 8 cột 3NF; Ngân hàng Bộ đề đa học kỳ & Lọc trùng `pg_trgm` | `oral-exam-desktop-kiosk` BYOD Contract `v2.0`, Đồng hồ 2 tầng (`Section` cứng `carry-over = 0`), Pre-Cache Audio `AES-256-GCM`, Writing Auto-Save 2 lớp, EO 5 bước (`Strict Gate Q7`), Evidence Panel đa câu, Excel/PDF PKI & Phúc khảo 5 bước | Quyền sở hữu `Class.LecturerId`; Nguồn đề `ALL_COURSE_BANK` \| `SELECTED_CLOS`; TOTP 5p + `grace_until` 60s; Anti-Collision cố định bộ đề; Đánh dấu vắng mặt + Xuất Excel; Ẩn điểm SV trước `FINALIZED` |

### <a id="phan-63"></a>6.3. Đặc Tả Chuyên Sâu Cơ Chế Follow-up & Bộ Quy Tắc Kích Hoạt Follow-up Chuẩn Hóa

#### 1. Định nghĩa Cơ Chế Follow-up trong Cơ Sở Dữ Liệu Lược Đồ 3NF
* **Khái niệm:** Câu hỏi phụ / câu hỏi phản biện do AI Gemini tự động sinh ra sau khi phân tích câu trả lời của sinh viên.
* **Liên kết dữ liệu chuẩn hóa trong CSDL lược đồ 3NF:**
  - Trong **MF-01 (Luyện tập — Zero-R2)**: Thực hiện qua cơ chế **Self-Referencing** trong bảng `practice_answers` (`is_follow_up = true`, `parent_answer_id` trỏ `practice_answers.id`, khóa chống nộp trùng bằng partial unique indexes & `ck_practice_answers_follow_up_parent`). Kết quả chấm AI lưu vào `ai_evaluations`.
  - Trong **MF-02 (Thi thử — Zero-R2)**: Lưu cờ tùy chọn của sinh viên tại `mock_exam_sessions.has_follow_up` và câu trả lời tại `mock_exam_answers`. Khi bật, AI phân tích ngữ cảnh bài nói (`[Needs Follow-up]`) và tính điểm hiệu dụng bù điểm theo `ComputeEffectiveQuestionScore`.
  - Trong **MF-04 (Thi thật — Cloudflare R2)**: Áp dụng cấu hình do Trưởng Bộ Môn thiết lập 100%: `has_follow_up = true` và `max_follow_up_questions` (`1–5` câu, mặc định `2` câu; Khảo thí không được can thiệp). Bản nộp lưu tại `exam_question_submissions` kèm tệp âm thanh `STT_MSSV.webm` + mã băm SHA-256 trên Cloudflare R2 và dữ liệu bóc băng Whisper.
  - Trong **MF-05 (Ca thi trong lớp — Zero-R2)**: Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`) cấu hình trên `in_class_exam_shifts`: `has_follow_up` (`true`/`false`) và `max_follow_up_questions` (`1–5` câu, mặc định `2` câu khi bật, hoặc `0` khi tắt). Khi bật, câu hỏi phụ sinh theo ngữ cảnh (có cổng chống từ chối/đọc vẹt); sinh viên trả lời được bù điểm theo `ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính), hoặc bấm **Bỏ qua** để giữ nguyên điểm câu chính. Khi làm bài, **Sinh viên chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` cùng câu hỏi phụ (nếu có), còn con số điểm và nhận xét được ẩn hoàn toàn cho đến khi Giảng viên bấm Chốt điểm (`FINALIZED`)**.

#### 2. Bộ Quy Tắc Kích Hoạt Follow-up Chuẩn Hóa (R1, R2, R4, R6):
- 🎯 **Đối với Luồng 1 — Luyện tập tự do (MF-01):**
  - **Cổng Ghi Danh (`Enrollment Gate`):** Sinh viên bắt buộc đang `enrolled` vào lớp active của môn active (`HTTP 403` nếu chưa ghi danh).
  - **Admin cấu hình hệ thống (`system_configs`):** Giảng viên KHÔNG cấu hình follow-up trong MF-01. Admin cấu hình `max_follow_up_questions` (`1–5`, mặc định **2 câu**), `MinMixedPracticeQuestions = 3`, `MaxMixedPracticeQuestions = 10`, `TranscriptBufferSeconds` (`10–300s`, mặc định `60s`) và `SessionInactivityTimeoutMinutes = 5`.
  - **Quy tắc chi tiết theo 2 chế độ làm bài:**
    1. **Luyện từng câu theo yêu cầu (`[Per-Question On-Demand]`):** Chọn mức đơn/tổ hợp (`easy`, `medium`, `hard`), cấp câu 1 rồi bốc tiếp qua `POST /api/v1/practice/sessions/{id}/next-question` theo thuật toán **Anti-3-Consecutive** (tối đa 2 câu cùng mức trong 3 câu liên tiếp, `Id NOT IN (...)`, hết câu trả `hasMoreQuestions: false`). Kích hoạt câu hỏi đào sâu A2 khi **$4.0 \le \text{Score} \le 8.0$**; ngoài khoảng mở Scorecard ngay.
    2. **Luyện trọn gói theo tiến trình (`[Full-Session Progressive]`):** Chọn 3–10 câu chia đều Dễ $\to$ Trung bình $\to$ Khó bốc trọn gói (thiếu câu trả `HTTP 400`). **TUYỆT ĐỐI KHÔNG có câu hỏi follow-up**.
    3. **Cơ chế Timeout 5 phút không tương tác (`last_activity_at`):** Quá 5 phút tự động hoàn tất phiên (`status = 'completed'`), bảo toàn điểm câu đã làm (Full-Session câu chưa làm tính 0đ); gọi tiếp trả **`HTTP 410 Gone`**. **Zero-R2**.
- ⏱️ **Đối với Luồng 2 — Thi thử tính giờ (MF-02):**
  - Sinh viên đã `enrolled` lớp active (`HTTP 403`) chọn môn học (câu hỏi bốc theo cấu trúc đề/Bloom `ExamStructure` active do Trưởng BM quản lý — **sinh viên không tự chọn độ khó**, thiếu cấu trúc trả `HTTP 409`) và tự chọn **`Có Follow-up`** hoặc **`Không Follow-up`**.
  - Hạn ngạch `max_mock_exams_per_day` theo môn tính theo GMT+7 (`HTTP 429`), đồng hồ server-authoritative hỗ trợ tạm dừng (`POST .../pause` & `POST .../resume`, cột `paused_at`). Nếu chọn có follow-up, AI hỏi xoáy theo ngữ cảnh và bù điểm theo `ComputeEffectiveQuestionScore` (không ràng buộc mốc 4.0–8.0). **Zero-R2**.
- 🏛️ **Đối với Luồng 4 — Thi thật phòng Lab Desktop Kiosk (MF-04):**
  - **100% Thẩm Quyền Cấu Hình Follow-up Thuộc Về Trưởng Bộ Môn (`department_head`):** Thiết lập `has_follow_up` và `max_follow_up_questions` (`1–5` câu, mặc định `2` câu); Cán bộ Khảo thí tuyệt đối không được can thiệp.
  - **Quy tắc hỏi phụ:** Kích hoạt khi `has_follow_up = true` VÀ AI phát hiện luận điểm cần đào sâu phản biện trong transcript (`[Needs Follow-up]`), không phụ thuộc điểm số; ghi âm vào `STT_MSSV.webm` trên Cloudflare R2.
- 🏫 **Đối với Luồng 5 — Ca thi trong lớp `SELECTED_CLOS` & Chốt điểm `FINALIZED` (MF-05 / R6):**
  - **100% Thẩm Quyền Thuộc Về Giảng Viên Trực Tiếp Phụ Trách Lớp (`Class.LecturerId`):** Khi tạo ca thi (`POST /api/v1/lecturer/in-class-shifts`), chỉ Giảng viên đứng lớp đó mới được cấu hình `has_follow_up` (`true` / `false`) và `max_follow_up_questions` (`1–5` câu, mặc định **2 câu** khi bật; `0` khi tắt).
  - **Quy tắc kích hoạt & Bù điểm:** Câu hỏi phụ sinh theo ngữ cảnh câu trả lời chính, đi kèm cổng chống từ chối/đọc vẹt; sinh viên trả lời câu phụ được tính điểm hiệu dụng bù điểm theo **`ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính)**, nếu bấm **Bỏ qua** thì giữ nguyên điểm câu chính. Khi làm bài, Sinh viên chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` cùng câu hỏi phụ (nếu có), còn con số điểm và nhận xét chỉ được mở sau khi Giảng viên bấm Chốt điểm (`FINALIZED`). **Zero-R2**.

---

### <a id="phan-64"></a>6.4. Đặc Tả Chi Tiết Từng Luồng Nghiệp Vụ, Phân Làn Trách Nhiệm & Sơ Đồ Thuật Toán (MF-01 $\to$ MF-04)

> Toàn bộ đặc tả chi tiết 4 luồng nghiệp vụ cốt lõi (`MF-01..MF-04`), phân làn trách nhiệm (Swimlanes), bảng giải nghĩa từng bước quy trình (Node Glossary), sơ đồ hoạt động liên làn (OMG UML 2.5 Swimlane Activity Diagrams), lưu đồ thuật toán chuyên sâu (Backend Algorithmic Flowcharts) và vòng đời trạng thái (State Machine Diagrams) được hợp nhất trực tiếp dưới đây và đồng bộ 100% với bộ 5 tệp sơ đồ `.drawio` tại [`docs/05_diagrams/`](../05_diagrams/) (Master file: [`CAPSTONE_FA26SE166_4_MAINFLOWS_ACTIVITY_DIAGRAMS.drawio`](../05_diagrams/CAPSTONE_FA26SE166_4_MAINFLOWS_ACTIVITY_DIAGRAMS.drawio)). Mỗi luồng nghiệp vụ được trình bày thống nhất gồm 6 mục:
> - **Mục 1 — Mục Tiêu Nghiệp Vụ & Danh Mục Tính Năng Cốt Lõi:** Đặc tả chi tiết các chế độ vận hành, quy tắc cấu hình động, ranh giới dữ liệu 3NF và chốt chặn kỹ thuật.
> - **Mục 2 — Phân Làn Trách Nhiệm (Swimlanes):** Phân định rõ trách nhiệm của từng vai trò (`student`, `lecturer`, `proctor`, `examination_officer`, `department_head`, `admin`) và từng tầng hệ thống (React 19 UI, .NET 8 API/Hub, Gemini AI Worker).
> - **Mục 3 — Diễn Giải Quy Trình Theo Từng Bước (Tên Đỉnh : Mục Đích):** Giải thích tường minh ý nghĩa nghiệp vụ và kỹ thuật của từng đỉnh hành động và nút quyết định trên sơ đồ.
> - **Mục 4 (Phần A) — Sơ Đồ Hoạt Động Liên Làn (OMG UML 2.5 Swimlane Activity Diagram):** Biểu diễn luồng tương tác liên làn theo chuẩn OMG UML 2.5.
> - **Mục 5 (Phần B) — Lưu Đồ Thuật Toán Chuyên Sâu (Algorithmic Flowchart):** Bóc tách chi tiết từng bước thuật toán, rẽ nhánh điều kiện bảo vệ (guards), mã HTTP phản hồi và xử lý ngoại lệ Zero Data Loss.
> - **Mục 6 (Phần C) — Vòng Đời Trạng Thái (State Machine Diagram):** Định nghĩa tường minh các trạng thái thực thể trong CSDL từ khi khởi tạo đến khi hoàn tất/niêm phong kết thúc.

#### <a id="phan-641"></a>6.4.1. MF-01: Luyện Tập Tương Tác Tự Do (Interactive Practice)

* **Tài nguyên trực quan:** [Tệp sơ đồ Draw.io](../05_diagrams/MF01_Interactive_Practice.drawio) (4 Phân làn, 43 đỉnh, 48 cạnh, 5 nút kết thúc)

##### 1. Mục Tiêu Nghiệp Vụ & Danh Mục Tính Năng Cốt Lõi (MF-01)
Giúp sinh viên chủ động luyện phản xạ thi vấn đáp 1-1 với trợ lý ảo AI (Google Gemini 1.5 Flash). Sinh viên bắt buộc đang ở trạng thái **`enrolled` trong lớp học active của môn học active (`StudentCourseAccess` $\to$ `HTTP 403 Forbidden` nếu chưa ghi danh)**. Hệ thống hỗ trợ linh hoạt cả hai phương thức trả lời (nói qua micro hoặc gõ phím), cung cấp màn hình đệm do Admin cấu hình (`transcript_buffer_seconds`, từ 10–300s, mặc định 60s) để sinh viên sửa lỗi nhận diện thuật ngữ CNTT tiếng Anh (*Code-Switching*), và trao quyền chọn chế độ làm bài linh hoạt ngay từ đầu:
- **Luyện từng câu theo yêu cầu [Per-Question On-Demand]:** Sinh viên chọn mức độ đơn lẻ (Dễ, Trung bình, Khó) HOẶC bất kỳ tổ hợp nào (ví dụ: `["easy", "medium"]`, `["easy", "hard"]`, `["medium", "hard"]`, `["easy", "medium", "hard"]`). Phiên luyện tập cấp câu hỏi đầu tiên (Câu 1) khi bắt đầu, sau đó sinh viên trả lời và gọi API lấy câu tiếp theo theo nhu cầu (On-Demand qua `POST /api/v1/practice/sessions/{id}/next-question`), không bắt buộc chốt trước số lượng câu hỏi. Áp dụng **thuật toán ngẫu nhiên có ràng buộc (Anti-3-Consecutive)**: trong bất kỳ chuỗi 3 câu hỏi chính liên tiếp nào, tối đa chỉ có 2 câu chung mức độ (khi 2 câu liền trước cùng độ khó, lần bốc tiếp theo bắt buộc chuyển sang mức khác trong danh sách đã chọn). Không lặp lại câu hỏi sinh viên đã làm trong phiên (`Id NOT IN (...)`). Sau mỗi câu trả lời, kích hoạt câu hỏi chuyên sâu đào sâu (A2) khi điểm số thuộc khoảng ranh giới $4.0 \le \text{Score} \le 8.0$ theo cấu hình hệ thống của Admin (`max_follow_up_questions`, từ 1–5 câu, mặc định 2 câu; nếu điểm $< 4.0$ hoặc $> 8.0$ thì mở Scorecard ngay).
- **Luyện trọn gói theo tiến trình [Full-Session Progressive]:** Sinh viên nhập số lượng câu hỏi muốn làm từ 3 đến 10 câu (ràng buộc bởi `MinMixedPracticeQuestions = 3` và `MaxMixedPracticeQuestions = 10` do Admin cấu hình trong `system_configs`). Hệ thống tự động chia theo tiến trình từ Dễ đến Khó: chia đều số câu cho 3 mức (Dễ, Trung bình, Khó), bốc trọn gói toàn bộ câu hỏi ngay khi khởi tạo phiên và sắp xếp thứ tự phát vấn tăng dần từ Dễ $\to$ Trung bình $\to$ Khó (nếu kho đề không đủ câu cho bất kỳ mức nào, trả `HTTP 400 Bad Request` tiếng Việt rõ ràng, không tạo phiên rác). Chế độ này trả lời liền mạch không bị ngắt quãng, **TUYỆT ĐỐI KHÔNG có câu hỏi follow-up**, hỗ trợ nộp từng câu hoặc nộp trọn gói qua `batch-answers` để AI chấm tổng thể và trả bảng điểm tổng kết.
- **Cơ chế Timeout 5 phút không tương tác (Session Inactivity Timeout):** Cấu hình động qua bảng `system_configs` (`SessionInactivityTimeoutMinutes = 5`, mặc định 5 phút). Hệ thống cập nhật thời điểm `last_activity_at` (TIMESTAMPTZ) sau mỗi tương tác của sinh viên (khởi tạo phiên, lấy câu tiếp theo, nộp câu trả lời). Áp dụng cho cả 2 chế độ: nếu sinh viên không có bất kỳ tương tác nào trong hơn 5 phút, hệ thống tự động kết thúc phiên an toàn (`status = "completed"`), bảo toàn 100% dữ liệu và điểm số các câu đã làm (với Full-Session: các câu chưa làm tính là bỏ trống 0 điểm). Mọi thao tác gọi API tiếp theo sẽ nhận mã lỗi **HTTP 410 Gone** (Session Timed Out).
- **Lưu trữ & Lịch sử:** Luyện tập **KHÔNG lưu audio**, chỉ lưu bản transcript đã sửa vào `practice_answers`. Sinh viên xem lại lịch sử luyện tập trên Student Portal (FE-02) cùng màn hình với lịch sử thi thử.

##### 2. Bốn Phân Làn Trách Nhiệm (4 Swimlanes) (MF-01)
1. **Lane 1: Student (Sinh viên)**:
   - Chọn môn, chế độ làm bài (`[Per-Question On-Demand]` chọn đơn/tổ hợp độ khó, cấp câu 1 và lấy tiếp On-Demand không ép chốt trước số câu; hoặc `[Full-Session Progressive]` 3–10 câu chia đều Dễ $\to$ Khó) $\to$ Trả lời bằng giọng nói hoặc gõ phím $\to$ Rà soát và chỉnh sửa transcript trên màn hình đệm do Admin cấu hình (`transcript_buffer_seconds`, mặc định 60s) $\to$ Bấm xác nhận nộp $\to$ Xem bảng điểm Scorecard $\to$ Quyết định trả lời câu hỏi chuyên sâu đào sâu (nếu chọn `[Per-Question]`, tối đa theo cấu hình Admin `max_follow_up_questions`, 1–5 câu, mặc định 2 câu) hoặc gọi lấy câu mới On-Demand / kết thúc phiên. Chú ý tương tác trong vòng 5 phút để tránh Inactivity Timeout.
2. **Lane 2: React 19 Client UI & Audio/STT Engine (Giao diện Web & Xử lý Âm thanh)**:
   - Đọc to câu hỏi bằng Web Speech TTS $\to$ Thu âm và nhận diện giọng nói STT thời gian thực $\to$ Mở màn hình đệm kèm đồng hồ đếm ngược (do Admin cấu hình chung qua `system_configs` `TranscriptBufferSeconds`, từ 10–300s, mặc định 60s) $\to$ Điều hướng câu hỏi tiếp theo $\to$ Mở modal Scorecard và TTS đọc nhận xét phản hồi; hiển thị thông báo và scorecard bảo toàn điểm khi nhận HTTP 410 Gone.
3. **Lane 3: .NET 8 Backend API & PracticeHub (Backend API & Hàng đợi Chịu lỗi)**:
   - Tiếp nhận khởi tạo phiên, quản lý `last_activity_at`, bốc câu 1 cho Per-Question hoặc chia đều 3–10 câu cho Full-Session $\to$ Xử lý `POST /next-question` On-Demand với thuật toán Anti-3-Consecutive $\to$ Kiểm tra Lazy Inactivity Timeout (5 phút quá hạn tự hoàn tất phiên an toàn và trả HTTP 410 Gone) $\to$ Lưu bài nộp tức thì xuống PostgreSQL với `status = 'PENDING'` ($< 100$ms) $\to$ Đẩy task vào hàng đợi in-memory BoundedChannel (1000 slots) $\to$ Điều phối Polly Retry ($2^n$) và Dead-Letter Queue (DLQ) chấm bù $\to$ Cập nhật điểm chính thức và phát realtime qua SignalR PracticeHub.
4. **Lane 4: Gemini AI Grading & Worker Queue (Dịch vụ Chấm điểm AI)**:
   - Gemini 1.5 Flash phân tích câu trả lời theo barem Rubric 10.0 qua chuỗi suy luận CoT $\to$ Ép khuôn đầu ra JSON Schema $\to$ Trả về vector điểm tiêu chí, nhận xét định tính và sinh câu hỏi chuyên sâu đào sâu (trong chế độ `[Per-Question]`).

##### 3. Diễn Giải Quy Trình Theo Từng Bước (Tên : Mục Đích) (MF-01)
* **Start Practice (`INIT`)**: Khởi đầu quy trình luyện tập vấn đáp từ trang môn học.
* **Select Subject & Config Upfront (`A01`)**: Sinh viên chọn Môn học và chế độ làm bài Upfront (`[Per-Question]` chọn mức độ, hoặc `[Full-Session Progressive]` chọn 3–10 câu).
* **Initialize Practice Session (`A02`)**: Giao diện gửi request khởi tạo phiên lên Backend và kết nối SignalR `/hubs/practice`.
* **Query Question Pool (`A03`)**: Backend truy vấn kho câu hỏi `practice_questions`, thiết lập `last_activity_at = NOW()`.
* **Pool Sufficient? (`D01`)**: Kiểm tra kho câu hỏi: nếu thiếu câu cho Full-Session $\to$ trả `HTTP 400 Bad Request` (`A04`) và kết thúc luồng (`F01`); nếu đủ $\to$ nạp câu hỏi (`A05`).
* **Display Question Card & TTS (`A05`)**: Hiển thị thẻ câu hỏi trên màn hình và đọc to qua Web Speech TTS.
* **Input Modality? (`D02`)**: Sinh viên lựa chọn phát biểu qua Micro (`A06`) hoặc gõ phím trực tiếp (`M01`).
* **Transcribe Stream Realtime (`A08`)**: Web Speech STT nhận diện tức thì dưới 0.5s không lưu file âm thanh.
* **Review Transcript Buffer (`A09`)**: Màn hình đệm 10–300s (mặc định 60s) cho phép rà soát và chỉnh sửa thuật ngữ CNTT tiếng Anh (Code-Switching).
* **Confirm Submission (`A10`)**: Sinh viên xác nhận nộp câu trả lời.
* **Session Mode? (`D03`)**: Phân nhánh: nếu `[Full-Session]` $\to$ lưu tạm vào state client (`A11`); nếu `[Per-Question]` $\to$ Persist-First ghi DB trạng thái `PENDING` dưới 100ms (`A12`).
* **Questions Done? (`D04`)**: Kiểm tra tiến độ Full-Session: nếu còn câu $\to$ chuyển câu tiếp theo (`A05`); nếu hết câu $\to$ nộp toàn bài batch-answers (`A26`).
* **Enqueue EvaluationTask (`A13`)**: Đưa tác vụ chấm vào BoundedChannel 1,000 slots RAM (`FullMode.Wait`).
* **Polly Status? (`D05`)**: Worker gọi Gemini 1.5 Flash: nếu retry thất bại quá 3 lần $\to$ cách ly DLQ (`A15`) và kết thúc nhánh (`F02`); nếu thành công $\to$ chấm Rubric CoT (`A16`).
* **Save GRADED Status (`A17`)**: Cập nhật điểm vào CSDL và phát sự kiện qua SignalR `/hubs/practice`.
* **Score in 4.0-8.0? (`D06`)**: Kiểm tra điều kiện câu hỏi phụ ở Per-Question: nếu điểm $4.0 \le \text{Score} \le 8.0$ $\to$ gợi ý câu hỏi đào sâu A2 (`A18`); nếu ngoài khoảng $\to$ mở Scorecard (`A19`).
* **Accept A2? (`D07`)**: Sinh viên chọn chấp nhận đào sâu $\to$ quay lại trả lời (`A05`); nếu từ chối $\to$ mở Scorecard (`A19`).
* **Next Step? (`D08`)**: Sau khi xem Scorecard (`A20`), sinh viên chọn lấy câu tiếp theo $\to$ kiểm tra Inactivity Timeout (`D09`); hoặc bấm hoàn tất phiên (`A25`) $\to$ kết thúc toàn bộ (`F04`).
* **Inactive > 5m? (`D09`)**: Kiểm tra thời gian không tương tác: nếu quá 5 phút $\to$ tự động đóng phiên, trả `HTTP 410 Gone` (`A23`) và kết thúc luồng (`F03`); nếu trong hạn 5 phút $\to$ bốc câu tiếp theo theo luật Anti-3-Consecutive (`A24`) $\to$ quay lại phát vấn (`A05`).
* **Save Batch Results & Summary (`A27`, `A28`, `A29`)**: Với Full-Session, lưu điểm tổng thể, hiển thị phân tích năng lực và kết thúc tại `F05`.

##### 4. Phần A — Sơ Đồ Hoạt Động Liên Làn (OMG UML 2.5 Swimlane Activity Diagram - 4 Phân Làn, 43 Đỉnh)

```mermaid
flowchart TD
    subgraph Lane1 ["Lane 1: Student"]
        INIT((●))
        A01(["Select Subject & Config Upfront\n(Per-Question vs Progressive 3-10)"])
        D02{"Input Modality?"}
        A06(["Speak Voice Answer\ninto Microphone"])
        A09(["Review Transcript Buffer (10-300s)\n(Edit SE Code-Switching Terms)"])
        M01{"◇"}
        A10(["Confirm Submission of Answer"])
        A26(["Submit Batch All Answers\n(POST /batch-answers, Update Activity)"])
        D07{"Accept A2?"}
        A20(["Review Rubric Feedback\n& Gap Analysis"])
        D08{"Next Step?"}
        A25(["Complete Practice Session\n(Update Status = COMPLETED)"])
        F04(((◉)))
        A29(["Review Full Progressive Session\n& Access Student Portal History"])
        F05(((◉)))
    end

    subgraph Lane2 ["Lane 2: React 19 Client UI & Audio/STT"]
        A02(["Initialize Practice Session\n(Connect SignalR /hubs/practice)"])
        A05(["Display Question Card\n& Web Speech TTS Audio"])
        A08(["Transcribe Stream Realtime\n(Web Speech STT < 0.5s, No Audio)"])
        D03{"Session Mode?"}
        A11(["Cache Answer Locally\n(Advance question index i = i + 1)"])
        D04{"Questions Done?"}
        D06{"Score in 4.0-8.0?"}
        A18(["Prompt Deep-Dive Follow-up A2\n(Target Lowest Rubric Criterion)"])
        A19(["Open Modal Scorecard\n& Web Speech TTS AI Feedback"])
        A28(["Render Batch Summary\n& Full Rubric Analytics"])
    end

    subgraph Lane3 ["Lane 3: .NET 8 Backend API & PracticeHub"]
        A03(["Query Question Pool\n(Set last_activity_at = NOW())"])
        D01{"Pool Sufficient?"}
        A04(["Return HTTP 400 Bad Request\n(Pool Insufficient for Progressive)"])
        F01((⊗))
        A12(["Persist-First PENDING (< 100ms)\n(HTTP 202 Accepted, Zero Audio)"])
        OBJ_PENDING["[practice_answers: PENDING]"]
        M02{"◇"}
        A13(["Enqueue EvaluationTask\n(BoundedChannel 1,000 Slots RAM)"])
        D05{"Polly Status?"}
        A15(["Isolate to Dead-Letter Queue\n(dead_letter_queues, 5m Auto-Retry)"])
        F02((⊗))
        A17(["Save GRADED Status\n& Broadcast via /hubs/practice"])
        D09{"Inactive > 5m?"}
        A23(["Auto-Complete Session\n& Return HTTP 410 Gone"])
        F03((⊗))
        A24(["Fetch Next Anti-3-Consecutive\n(Max 2 same diff in 3, Id NOT IN)"])
        A27(["Save Batch Results\n& Broadcast Complete SignalR"])
    end

    subgraph Lane4 ["Lane 4: Gemini AI Grading & Worker Queue"]
        A16(["Gemini AI Grade CoT\n(Check Rubric 10.0, Extract CoT)"])
    end

    INIT --> A01
    A01 --> A02
    A02 --> A03
    A03 --> D01
    D01 -->|"[Insufficient Questions]"| A04
    D01 -->|"[Questions Ready]"| A05
    A04 --> F01
    A05 --> D02
    D02 -->|"[Speak Voice]"| A06
    D02 -->|"[Type Text]"| M01
    A06 --> A08
    A08 --> A09
    A09 --> M01
    M01 --> A10
    A10 --> D03
    D03 -->|"[Per-Question On-Demand]"| A12
    D03 -->|"[Full-Session Progressive]"| A11
    A12 --> OBJ_PENDING
    OBJ_PENDING --> M02
    A11 --> D04
    D04 -->|"[More Questions (i < N)]"| A05
    D04 -->|"[All Answered (i == N)]"| A26
    A26 --> M02
    M02 --> A13
    A13 --> D05
    D05 -->|"[Retry Failed > 3]"| A15
    D05 -->|"[Polly Success]"| A16
    A15 --> F02
    A16 --> A17
    A17 --> D06
    D06 -->|"[4.0 <= Score <= 8.0 & Count < Max]"| A18
    D06 -->|"[Score < 4.0 or > 8.0 or Max Reached]"| A19
    A18 --> D07
    D07 -->|"[Accept Deep-Dive]"| A05
    D07 -->|"[Skip Follow-up]"| A19
    A19 --> A20
    A20 --> D08
    D08 -->|"[Next Question]"| D09
    D08 -->|"[Finish Practice]"| A25
    D09 -->|"[Timeout > 5m]"| A23
    D09 -->|"[Active <= 5m]"| A24
    A23 --> F03
    A24 --> A05
    A25 --> F04
    A17 --> A27
    A27 --> A28
    A28 --> A29
    A29 --> F05
```

##### 5. Phần B — Lưu Đồ Thuật Toán Chuyên Sâu (Algorithmic Flowchart)

```mermaid
flowchart TD
    M1_Req(["Nhận HTTP Request tại PracticeController"]) --> M1_CheckSession{"Phiên đã tồn tại trong DB?"}

    M1_CheckSession -- "Tạo phiên mới (POST /sessions)" --> M1_CheckMode{"isFullSession == true?"}
    M1_CheckMode -- "Đúng (Full-Session Progressive)" --> M1_ValidCount{"3 <= questionCount <= 10 (Min/MaxMixedPracticeQuestions)?"}
    M1_ValidCount -- "Sai" --> M1_Err400(["Trả HTTP 400 Bad Request: Số câu phải từ 3 đến 10"])
    M1_ValidCount -- "Đúng" --> M1_DrawProg["Chia đều số câu theo 3 bậc: Easy -> Medium -> Hard từ kho practice_questions (status = APPROVED)"]
    M1_DrawProg --> M1_CheckEnough{"Kho đủ số lượng câu hỏi cho cả 3 bậc?"}
    M1_CheckEnough -- "Thiếu câu hỏi" --> M1_Err400
    M1_CheckEnough -- "Đủ câu hỏi" --> M1_CreateFull["INSERT practice_sessions (is_full_session = true, has_follow_up = false, last_activity_at = NOW())"]
    M1_CreateFull --> M1_ReturnInit(["Trả HTTP 200 OK kèm danh sách 3-10 câu hỏi tăng dần"])

    M1_CheckMode -- "Sai (Per-Question On-Demand)" --> M1_DrawFirst["Bốc ngẫu nhiên Câu 1 từ practice_questions theo tập độ khó SV chọn (easy / medium / hard)"]
    M1_DrawFirst --> M1_CreatePerQ["INSERT practice_sessions (is_full_session = false, last_activity_at = NOW())"]
    M1_CreatePerQ --> M1_ReturnInit

    M1_CheckSession -- "Thao tác trên phiên đang mở" --> M1_CheckInactivity{"NOW() - session.last_activity_at > 5 phút (SessionInactivityTimeoutMinutes)?"}
    M1_CheckInactivity -- "Đúng (Quá hạn 5 phút)" --> M1_CloseSession["UPDATE practice_sessions SET status = completed (Bảo toàn điểm câu đã làm; câu chưa làm Full-Session tính 0đ)"]
    M1_CloseSession --> M1_Err410(["Trả HTTP 410 Gone (Session Timed Out)"])

    M1_CheckInactivity -- "Sai (Trong hạn 5 phút)" --> M1_Touch["UPDATE practice_sessions SET last_activity_at = NOW()"]
    M1_Touch --> M1_ActionType{"Phân loại Endpoint gọi vào?"}

    M1_ActionType -- "POST /sessions/{id}/next-question" --> M1_GetLast2["Truy vấn 2 câu hỏi chính liền trước trong phiên (is_follow_up == false)"]
    M1_GetLast2 --> M1_IsSameDiff{"Cả 2 câu liền trước cùng độ khó D và SV chọn > 1 độ khó?"}
    M1_IsSameDiff -- "Đúng (Vi phạm ngưỡng 3 câu liên tiếp)" --> M1_ExcludeDiff["Loại trừ độ khó D khỏi candidate pool (Thuật toán Anti-3-Consecutive)"]
    M1_IsSameDiff -- "Sai" --> M1_KeepDiff["Giữ nguyên tập độ khó đang chọn"]
    M1_ExcludeDiff --> M1_QueryPool["SELECT từ practice_questions WHERE CourseId = @cid AND Id NOT IN (AnsweredIds) AND Difficulty IN (AllowedDiffs)"]
    M1_KeepDiff --> M1_QueryPool
    M1_QueryPool --> M1_PoolEmpty{"Tìm thấy câu hỏi ở mức độ ưu tiên?"}
    M1_PoolEmpty -- "Cạn mức ưu tiên" --> M1_FallbackPool["Fallback: Tìm trong các mức độ khó còn lại chưa làm (WHERE Id NOT IN AnsweredIds)"]
    M1_PoolEmpty -- "Tìm thấy" --> M1_RetNext(["Trả HTTP 200 OK (question, hasMoreQuestions = true)"])
    M1_FallbackPool --> M1_StillEmpty{"Vẫn hết sạch câu hỏi trong kho?"}
    M1_StillEmpty -- "Còn câu" --> M1_RetNext
    M1_StillEmpty -- "Hết sạch kho" --> M1_RetNoMore(["Trả HTTP 200 OK (question = null, hasMoreQuestions = false)"])

    M1_ActionType -- "POST /submit hoặc /batch-answers" --> M1_Tier1["Tầng 1 (Persist-First < 100ms): INSERT practice_answers (status = pending, chỉ lưu transcript, KHÔNG lưu audio)"]
    M1_Tier1 --> M1_Tier2["Tầng 2 (RAM Queue): Enqueue vào BoundedChannel 1,000 slots (FullMode.Wait) & Trả HTTP 202 Accepted"]
    M1_Tier2 --> M1_Tier3{"Tầng 3 (Polly Retry): Gọi Gemini 1.5 Flash chấm Rubric 10.0 (Retry 2s -> 4s -> 8s)"}
    M1_Tier3 -- "Lỗi sau 3 lần thử" --> M1_Tier4["Tầng 4 (DLQ): INSERT dead_letter_queues (status = PENDING_RETRY, DlqReplayWorker quét lại sau 5 phút)"]
    M1_Tier3 -- "Chấm thành công" --> M1_EvalFU{"!session.IsFullSession VÀ 4.0 <= TotalScore <= 8.0 VÀ FollowUpCount < MaxFollowUp?"}
    M1_EvalFU -- "Thỏa mãn" --> M1_Weakest["Tìm RubricCriterion có tỷ lệ (EarnedScore / MaxScore) thấp nhất -> Sinh câu hỏi phụ A2 xoáy sâu"]
    M1_Weakest --> M1_BroadcastFU(["Lưu ai_evaluations & Bắn SignalR Scorecard kèm Follow-up A2"])
    M1_EvalFU -- "Không thỏa mãn" --> M1_BroadcastDone(["Lưu ai_evaluations & Bắn SignalR Scorecard hoàn chỉnh"])
```

##### 6. Phần C — Vòng Đời Trạng Thái (State Machine Diagram)

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: Tạo phiên (Per-Question hoặc Full-Session 3..10 câu)
    ACTIVE --> BUFFER_EDITING: SV dừng nói -> Đếm ngược TranscriptBufferSeconds (10-300s, mặc định 60s)
    BUFFER_EDITING --> ANSWER_PENDING: Nộp transcript (Persist-First < 100ms vào practice_answers)
    ANSWER_PENDING --> AI_GRADING: GradingQueueWorker rút task từ BoundedChannel 1,000 slots
    AI_GRADING --> PENDING_RETRY_DLQ: Lỗi API sau 3 lần Polly Retry (2s, 4s, 8s)
    PENDING_RETRY_DLQ --> AI_GRADING: DlqReplayWorker chấm bù sau 5 phút
    AI_GRADING --> FOLLOW_UP_REQUIRED: Per-Question & 4.0 <= Score <= 8.0 (Sinh câu hỏi A2 theo weakestCriterion)
    FOLLOW_UP_REQUIRED --> BUFFER_EDITING: SV trả lời câu hỏi phụ A2
    AI_GRADING --> QUESTION_COMPLETED: Ngoài khoảng [4.0..8.0] hoặc đã hết lượt Follow-up hoặc chế độ Full-Session
    QUESTION_COMPLETED --> ACTIVE: Bấm Câu tiếp theo (POST /next-question, kiểm tra Anti-3-Consecutive)
    ACTIVE --> TIMED_OUT_410: Quá 5 phút không tương tác (last_activity_at) -> Trả HTTP 410 Gone
    QUESTION_COMPLETED --> TIMED_OUT_410: Quá 5 phút mới bấm Câu tiếp theo -> Trả HTTP 410 Gone
    TIMED_OUT_410 --> COMPLETED: Tự động đóng phiên & Bảo toàn điểm các câu đã làm
    QUESTION_COMPLETED --> COMPLETED: SV bấm Kết thúc hoặc hết câu hỏi (hasMoreQuestions = false)
    COMPLETED --> [*]
```

---

#### <a id="phan-642"></a>6.4.2. MF-02: Thi Thử Vấn Đáp Bấm Giờ (Timed Mock Exam)

* **Tài nguyên trực quan:** [Tệp sơ đồ Draw.io](../05_diagrams/MF02_Timed_Mock_Exam.drawio) (4 Phân làn, 45 đỉnh, 50 cạnh, 3 nút kết thúc)

##### 1. Mục Tiêu Nghiệp Vụ & Danh Mục Tính Năng Cốt Lõi (MF-02)
Mô phỏng áp lực phòng thi vấn đáp chính thức có giới hạn thời gian nghiêm ngặt trên nguồn đề `practice_questions` (`APPROVED` + `is_active`, cô lập 100% với `exam_questions`). Áp dụng bốn chốt chặn cốt lõi: (1) **Enrollment Gate (`StudentCourseAccess` $\to$ `HTTP 403 Forbidden`)** bắt buộc sinh viên đang `enrolled` lớp active của môn active; (2) **ExamStructure Active Gate (`HTTP 409 Conflict`)** bắt buộc môn học đã có cấu trúc đề active do Trưởng Bộ Môn quản lý — **câu hỏi được bốc tự động theo cấu trúc đề và ma trận Bloom của Trưởng Bộ Môn, tuyệt đối không phải sinh viên tự chọn độ khó** (cấm tự sinh bằng quyền sinh viên); (3) **Daily Quota Guard theo GMT+7** (`max_mock_exams_per_day` do Admin cấu hình theo môn, không khóa cứng K=3, vượt trả `HTTP 429 Too Many Requests`); và (4) **Voice-First Gate + Đồng hồ Server-Authoritative có tạm dừng** (bắt buộc phát biểu qua micro trước khi sửa đệm, đồng hồ chủ hỗ trợ tạm dừng/tiếp tục qua `POST .../pause` & `POST .../resume` lưu cột `paused_at`). Nếu sinh viên chọn Có Follow-up, câu hỏi phụ được hỏi theo ngữ cảnh và tính điểm hiệu dụng bù điểm theo `ComputeEffectiveQuestionScore` (không ràng buộc mốc 4.0–8.0). Hệ thống áp dụng **Zero-R2** và trả về **Instant Feedback Scorecard chi tiết theo CLO** lưu vĩnh viễn trong **Lịch sử thi** (`mock_exam_sessions`).

##### 2. Bốn Phân Làn Trách Nhiệm (4 Swimlanes) (MF-02)
1. **Lane 1: Student (Sinh viên)**:
   - Chọn môn thi thử $\to$ Chủ động tự chọn chế độ: Có Follow-up hoặc Không Follow-up $\to$ Xác nhận thông báo nếu đã hết lượt $\to$ Phát biểu qua micro $\to$ Chỉnh sửa từ vựng trên ô đệm $\to$ Bấm lưu từng câu $\to$ Bấm nộp bài thi $\to$ Xem Instant Feedback Scorecard chi tiết (tiêu chí Rubric, ưu điểm, lỗ hổng kiến thức, gợi ý cải thiện) hoặc xem lại bất cứ lúc nào trong Lịch sử thi.
2. **Lane 2: React 19 Client UI & Voice-First Gate (Giao diện Web & Đồng hồ Đếm ngược)**:
   - Kiểm tra hạn ngạch $\to$ Bật đồng hồ đếm ngược $\to$ Hiển thị câu hỏi và khóa ô gõ phím $\to$ Bóc băng giọng nói STT $\to$ Mở khóa ô đệm sau khi nói $\to$ Tự động thu bài khi hết giờ (`00:00`) $\to$ Gửi bài nộp $\to$ Mở modal hiển thị Instant Feedback Scorecard chi tiết kèm biểu đồ năng lực.
3. **Lane 3: .NET 8 Backend API & Quota Handler (Backend & Đồng hồ Chủ Server)**:
   - Truy vấn hạn ngạch trong PostgreSQL $\to$ Trừ 1 lượt thi và bốc ngẫu nhiên $N$ câu hỏi từ kho `practice_questions` $\to$ Kích hoạt Server Master Timer (chống gian lận sửa giờ máy trạm) $\to$ Lưu bài nộp `PENDING` $\to$ Điều phối chấm nhanh Fast-Path hoặc đưa vào hàng đợi nền Async Fallback $\to$ Lưu trữ kết quả và Scorecard vào bảng `mock_exam_sessions` phục vụ tra cứu Lịch sử thi.
4. **Lane 4: Gemini AI Grading Engine (Dịch vụ Chấm điểm AI)**:
   - Gemini 1.5 Flash chấm toàn bộ $N$ câu trả lời theo Barem Rubric 10.0 qua chuỗi CoT và trả về điểm số tổng hợp kèm vector điểm tiêu chí, phân tích ưu điểm (strengths), thiếu sót kiến thức (weaknesses) và gợi ý cải thiện hành động (actionable suggestions) cho từng câu.

##### 3. Diễn Giải Quy Trình Theo Từng Bước (Tên : Mục Đích) (MF-02)
* **Start Mock Exam (`M_INIT`)**: Khởi đầu quy trình thi thử vấn đáp bấm giờ.
* **Select Subject & Follow-up Mode (`M01`)**: Sinh viên chọn môn học và chủ động chọn Có/Không Follow-up (AI hỏi chuyên sâu theo ngữ cảnh, không chọn topic/độ khó).
* **Request Daily Quota Check (`M02`)**: Gửi yêu cầu kiểm tra hạn ngạch thi thử trong ngày lên Backend API.
* **Check Daily Quota Limit (`M03`)**: Backend truy vấn hạn ngạch kiểm tra đối chiếu `Course.MaxMockExamsPerDay`.
* **Quota Available? (`MD01`)**: Phân nhánh: nếu hết hạn ngạch $\to$ hiển thị cảnh báo giới hạn lượt thi (`Display Quota Limit Alert` - `M04`), sinh viên xác nhận chuyển sang luyện tập (`Confirm Alert & Switch to Practice` - `M06`) và kết thúc luồng (`MF01`); nếu còn lượt $\to$ trừ 1 lượt và bốc đề (`Deduct Quota & Fetch Question Set` - `M07`).
* **Fork Timers (`FORK_TIMERS`)**: Kích hoạt thanh đồng bộ song song khởi chạy đồng thời `Start Countdown Timer` (`M09`) và `Start Server Master Timer` (`M08`).
* **Join Timers (`JOIN_TIMERS`)**: Hội tụ đồng bộ đồng hồ thi.
* **Display Question & Lock Text Input (`M10`)**: Hiển thị câu hỏi và khóa cứng 100% bàn phím (Voice-First Gate), bắt buộc phải trả lời qua micro.
* **Speak Voice Answer (`M11`)**: Sinh viên phát biểu câu trả lời qua micro tai nghe.
* **Transcribe Voice Stream (`M12`)**: Web Speech STT bóc băng thời gian thực dưới 0.5s không lưu file âm thanh.
* **Unlock Transcript Edit Buffer & Edit Technical Terms (`M13`, `M14`)**: Mở khóa ô đệm trong 10–300s (mặc định 60s) để sinh viên sửa lỗi Code-Switching.
* **Confirm & Save Answer Transcript (`M15`)**: Ghi nhận câu trả lời vào `mock_exam_answers`.
* **Has Follow-up? (`MD02`)**: Nếu sinh viên chọn Có Follow-up $\to$ phân tích ngữ cảnh (`Evaluate Answer Context` - `M16`); nếu Không $\to$ chuyển sang kiểm tra tiến độ (`MD05`).
* **AI Needs Follow-up? (`MD03`)**: Nếu AI phát hiện luận điểm cần đào sâu $\to$ phát câu hỏi phụ (`Play Follow-up Question Audio` - `M17`), sinh viên trả lời micro (`Speak Follow-up Answer` - `M18`), bóc băng (`Transcribe Follow-up Stream` - `M19`), sửa đệm (`Unlock Follow-up Edit Buffer` - `M20`, `Edit & Confirm Follow-up Transcript` - `M21`); nếu đã rõ ý $\to$ bỏ qua.
* **Follow-up < Max? (`MD04`)**: Đảm bảo số câu hỏi phụ không vượt quá giới hạn Trưởng BM cấu hình $\to$ hội tụ tại `M_MERGE_DONE`.
* **Exam Progress? (`MD05`)**: Nếu còn câu $\to$ chuyển câu tiếp theo; nếu hết câu $\to$ sinh viên chủ động nộp bài (`Submit Mock Exam` - `M22`); nếu hết giờ $\to$ tự động thu bài khi chạm 00:00 (`Auto-Submit Exam on Timeout` - `M23`). **Câu chưa làm tính là bỏ trống, không chấm**.
* **Send Exam Submission (`M24`)**: Client gửi gói bài nộp lên Backend.
* **Save Pending Exam Submission (`M25`)**: Lưu DB trạng thái `PENDING` trong $< 100$ms, trả `HTTP 202 Accepted`.
* **System Load? (`MD06`)**: Điều phối tải:
  - Nhánh Fast-Path ($< 10$s): Chấm tức thì theo Rubric (`Grade Answers by Rubric` - `M26`) $\to$ lưu điểm và phát SignalR (`Save Graded Results & Broadcast` - `M27`) $\to$ hiển thị bảng điểm CLO (`Display Instant CLO Scorecard` - `M28`) $\to$ sinh viên xem điểm (`Review CLO Scorecard & History` - `M29`) $\to$ kết thúc toàn bộ (`MF02_FINAL`).
  - Nhánh Async Fallback (Khi tải cao): Đẩy vào hàng đợi chấm ngầm (`Enqueue Background Grading Task` - `M30`) $\to$ hiện thông báo chấm nền (`Display Async Grading Notice` - `M31`) $\to$ sinh viên xác nhận thoát (`Acknowledge Notice & Exit` - `M32`) $\to$ kết thúc nhánh (`MF02_ASYNC`).

##### 4. Phần A — Sơ Đồ Hoạt Động Liên Làn (OMG UML 2.5 Swimlane Activity Diagram - 4 Phân Làn, 45 Đỉnh)

```mermaid
flowchart TD
    subgraph Lane1 ["Lane 1: Student"]
        M_INIT((●))
        M01(["Select Subject & Follow-up Mode\n(No topic selection; Time longer if Follow-up)"])
        M06(["Confirm Limit & Redirect\n(Go to Student Portal or MF-01)"])
        MF01((⊗))
        M11(["Speak Viva Voice Answer\ninto Headset Microphone"])
        M14(["Fix Code-Switching SE Terms\n(Software Engineering Vocabulary)"])
        M15(["Save Answer Transcript Record\n(into mock_exam_answers, Zero Audio)"])
        M18(["Speak Follow-up Answer\ninto Microphone"])
        M21(["Fix Follow-up Terms & Confirm"])
        M22(["Active Submit Exam\n(Student Clicks Submit All)"])
        M32(["Acknowledge Notice & Exit Exam"])
        MF02_ASYNC((⊗))
        M29(["Review Scorecard & Insights\n(Saved to Exam History FE-02)"])
        MF02_FINAL(((◉)))
    end

    subgraph Lane2 ["Lane 2: React 19 Client UI & Voice-First Gate"]
        M02(["Request Quota Check\n(POST /api/v1/mock-exams/check-quota)"])
        M04(["Return HTTP 429 Too Many Requests\n(Daily Quota Limit Reached Modal)"])
        FORK_TIMERS["═════ FORK BAR (Khởi chạy đồng hồ kép song song) ═════"]
        M09(["Start Client Countdown Timer"])
        JOIN_TIMERS["═════ JOIN BAR (Đồng bộ đồng hồ đếm ngược) ═════"]
        M10(["Voice-First Gate: Lock Keyboard 100%\n(Enforce Microphone Answer Only)"])
        M12(["Transcribe Stream Realtime\n(Web Speech STT < 0.5s, No Audio R2)"])
        M13(["Unlock Buffer Review (10-300s, def 60s)\n(Countdown & Enable Keyword Edit)"])
        M17(["Web Speech TTS Plays\nContextual Follow-up Question"])
        M19(["Transcribe Follow-up Stream\n(No Audio Recording)"])
        M20(["Unlock Buffer for Follow-up\n(TranscriptBufferSeconds)"])
        M_MERGE_DONE{"◇"}
        MD05{"Exam Progress?"}
        M23(["AutoSubmitGuard on 00:00\n(Unanswered questions left blank, unrated)"])
        M_MERGE_SUB{"◇"}
        M24(["Send Submission Package\n(POST /mock-exams/sessions/{id}/submit)"])
        M31(["Display Submission Sealed Notice\n(Scorecard available in Exam History FE-02)"])
        M28(["Open Modal Instant Scorecard\n(Rubric CLO Breakdown & Guidance)"])
    end

    subgraph Lane3 ["Lane 3: .NET 8 Backend API & Quota Handler"]
        M03(["Query mock_exam_quotas\n(Check Course.MaxMockExamsPerDay)"])
        MD01{"Quota Available?"}
        M07(["Deduct Quota (K = K + 1)\n& Fetch Bloom from practice_questions"])
        M08(["Start Server Master Timer\n(Anti-Tampering Record)"])
        MD02{"Has Follow-up?"}
        MD03{"AI Needs Follow-up?"}
        MD04{"Follow-up < Max?"}
        M25(["Persist-First PENDING < 100ms\n(HTTP 202 Accepted, Zero Audio)"])
        MD06{"System Load?"}
        M30(["Enqueue Async Background Task\n(GradingQueueWorker Channel)"])
        M27(["Save GRADED Status & CLO Scorecard\n& Broadcast via SignalR"])
    end

    subgraph Lane4 ["Lane 4: Gemini AI Grading Engine"]
        M16(["Gemini AI Contextual Probe\n(Evaluate Context, Not bound to 4.0-8.0)"])
        M26(["Gemini AI Instant Grading CoT\n(Grade all answered Qs on Rubric 10.0)"])
    end

    M_INIT --> M01
    M01 --> M02
    M02 --> M03
    M03 --> MD01
    MD01 -->|"[Quota Exceeded (HTTP 429)]"| M04
    MD01 -->|"[Quota Available (K < Limit)]"| M07
    M04 --> M06
    M06 --> MF01
    M07 --> FORK_TIMERS
    FORK_TIMERS --> M09
    FORK_TIMERS --> M08
    M09 --> JOIN_TIMERS
    M08 --> JOIN_TIMERS
    JOIN_TIMERS --> M10
    M10 --> M11
    M11 --> M12
    M12 --> M13
    M13 --> M14
    M14 --> M15
    M15 --> MD02
    MD02 -->|"[HasFollowUp == true]"| M16
    MD02 -->|"[HasFollowUp == false]"| M_MERGE_DONE
    M16 --> MD03
    MD03 -->|"[Needs Follow-up (Contextual Probe)]"| M17
    MD03 -->|"[Good Answer - No Follow-up]"| M_MERGE_DONE
    M17 --> M18
    M18 --> M19
    M19 --> M20
    M20 --> M21
    M21 --> MD04
    MD04 -->|"[Count < Max]"| M_MERGE_DONE
    MD04 -->|"[Count >= Max]"| M_MERGE_DONE
    M_MERGE_DONE --> MD05
    MD05 -->|"[More Questions]"| M10
    MD05 -->|"[All Answered]"| M22
    MD05 -->|"[Timer 00:00]"| M23
    M22 --> M_MERGE_SUB
    M23 --> M_MERGE_SUB
    M_MERGE_SUB --> M24
    M24 --> M25
    M25 --> MD06
    MD06 -->|"[Fast-Path: Low Load (< 10s)]"| M26
    MD06 -->|"[Async Fallback: High Load]"| M30
    M26 --> M27
    M27 --> M28
    M28 --> M29
    M29 --> MF02_FINAL
    M30 --> M31
    M31 --> M32
    M32 --> MF02_ASYNC
```

##### 5. Phần B — Lưu Đồ Thuật Toán Chuyên Sâu (Algorithmic Flowchart)

```mermaid
flowchart TD
    M2_Start(["Sinh viên gửi POST /api/v1/mock-exams/sessions { courseId, hasFollowUp }"]) --> M2_Enroll{"StudentCourseAccess: Đã enrolled lớp active của môn?"}
    M2_Enroll -- "Chưa ghi danh" --> M2_Block403(["Trả HTTP 403 Forbidden"])
    M2_Enroll -- "Hợp lệ" --> M2_StructGate{"Môn học đã có ExamStructure active (Trưởng BM)?"}
    M2_StructGate -- "Chưa cấu hình" --> M2_Block409(["Trả HTTP 409 Conflict (Chưa có cấu trúc đề thi thử)"])
    M2_StructGate -- "Đã có ExamStructure" --> M2_ReadCfg["Truy vấn Course.MaxMockExamsPerDay & bảng mock_exam_quotas theo GMT+7"]
    M2_ReadCfg --> M2_QuotaCheck{"used_attempts >= Course.MaxMockExamsPerDay?"}

    M2_QuotaCheck -- "Đúng (Vượt hạn ngạch ngày)" --> M2_Block429(["Trả HTTP 429 Too Many Requests -> Giao diện khóa nút thi thử & Điều hướng sang MF-01"])
    M2_QuotaCheck -- "Sai (Còn lượt hợp lệ)" --> M2_SamplePool["Rút ngẫu nhiên N câu từ kho practice_questions (APPROVED + is_active, cô lập 100% với exam_questions)"]
    M2_SamplePool --> M2_InitSession["Tăng used_attempts + 1; INSERT mock_exam_sessions (status = in_progress, has_follow_up, paused_at = NULL)"]

    M2_InitSession --> M2_QuestionLoop["Duyệt qua từng câu hỏi i (1 <= i <= N) (hỗ trợ POST .../pause & .../resume qua paused_at)"]
    M2_QuestionLoop --> M2_LockInput["VOICE-FIRST GATE: Khóa cứng ô nhập liệu Textarea (disabled = true)"]
    M2_LockInput --> M2_HasAudio{"Trình duyệt phát hiện luồng thu âm Micro hợp lệ & STT trả transcript?"}
    M2_HasAudio -- "Chưa thu âm" --> M2_CheckTimer1{"Đồng hồ chạm mốc expected_end_time?"}
    M2_CheckTimer1 -- "Chưa hết giờ" --> M2_LockInput
    M2_CheckTimer1 -- "Hết giờ làm bài" --> M2_AutoSubmit["Kích hoạt Auto-Submit: Thu bài tự động ngay lập tức"]

    M2_HasAudio -- "Đã thu âm xong" --> M2_UnlockEdit["Mở khóa Textarea trong khoảng TranscriptBufferSeconds (10-300s, mặc định 60s do Admin cấu hình)"]
    M2_UnlockEdit --> M2_CheckFUFlag{"session.has_follow_up == true?"}
    M2_CheckFUFlag -- "Đúng (SV chọn Có Follow-up)" --> M2_ContextCheck{"AI đánh giá nhanh ngữ cảnh: Luận điểm cần đào sâu phản biện [Needs Follow-up]?"}
    M2_ContextCheck -- "Cần phản biện (Tối đa 1-5 câu, mặc định 2)" --> M2_AskContextFU["Phát câu hỏi phụ qua TTS -> SV trả lời qua Micro -> Lưu transcript phụ (Bù điểm ComputeEffectiveQuestionScore)"]
    M2_ContextCheck -- "Trả lời đã rõ ý" --> M2_SaveTemp["Ghi nhận câu trả lời i vào bộ nhớ phiên (Zero-R2)"]
    M2_CheckFUFlag -- "Sai (SV chọn Không Follow-up)" --> M2_SaveTemp
    M2_AskContextFU --> M2_SaveTemp

    M2_SaveTemp --> M2_MoreQ{"Còn câu hỏi tiếp theo VÀ chưa hết giờ?"}
    M2_MoreQ -- "Còn câu & Còn giờ" --> M2_QuestionLoop
    M2_MoreQ -- "Đã làm xong hoặc Hết giờ" --> M2_AutoSubmit

    M2_AutoSubmit --> M2_FilterAns["Persist-First (< 100ms): Lưu mock_exam_answers (Câu chưa trả lời đánh dấu bỏ trống, tuyệt đối KHÔNG đưa vào chấm AI)"]
    M2_FilterAns --> M2_Dispatch{"Dual-Path Grading Dispatcher: Kiểm tra độ trễ AI (< 10s)?"}
    M2_Dispatch -- "Fast-Path (Phản hồi trong 10s)" --> M2_SyncGrade["Gemini 1.5 Flash chấm theo Rubric 10.0 + ComputeEffectiveQuestionScore -> Tổng hợp Scorecard theo CLO"]
    M2_SyncGrade --> M2_PushLive(["UPDATE mock_exam_sessions (status = completed) & Đẩy Instant Scorecard qua SignalR"])
    M2_Dispatch -- "Async Fallback (Quá 10s / Hàng đợi bận)" --> M2_QueueGrade["Đẩy vào BoundedChannel 1,000 slots + Polly Retry (2-4-8s) + DLQ -> Chấm ngầm hoàn tất"]
    M2_QueueGrade --> M2_SaveHistory(["UPDATE mock_exam_sessions (status = completed) & Lưu vĩnh viễn vào Lịch sử thi (GET /api/v1/mock-exams/history)"])
```

##### 6. Phần C — Vòng Đời Trạng Thái (State Machine Diagram)

```mermaid
stateDiagram-v2
    [*] --> ACCESS_AND_QUOTA_CHECK: SV bấm Bắt đầu thi thử (POST /sessions)
    ACCESS_AND_QUOTA_CHECK --> BLOCKED_403_409: Chưa enrolled lớp active (HTTP 403) hoặc thiếu ExamStructure (HTTP 409)
    ACCESS_AND_QUOTA_CHECK --> QUOTA_BLOCKED_429: used_attempts >= Course.MaxMockExamsPerDay GMT+7 (Chặn HTTP 429)
    BLOCKED_403_409 --> [*]
    QUOTA_BLOCKED_429 --> [*]: Điều hướng sang MF-01 hoặc Student Portal
    ACCESS_AND_QUOTA_CHECK --> IN_PROGRESS: Hợp lệ (Trừ quota, bật Server-Authoritative Timer)
    IN_PROGRESS --> PAUSED: Tạm dừng phiên (POST .../pause -> ghi paused_at)
    PAUSED --> IN_PROGRESS: Tiếp tục phiên (POST .../resume -> bù thời gian & xóa paused_at)
    IN_PROGRESS --> VOICE_LOCKED: Hiển thị câu hỏi i, khóa phím 100%
    VOICE_LOCKED --> BUFFER_EDITING: Phát biểu xong -> Mở đệm sửa Code-Switching (10-300s)
    BUFFER_EDITING --> CONTEXT_FOLLOW_UP: has_follow_up == true & AI yêu cầu đào sâu
    CONTEXT_FOLLOW_UP --> BUFFER_EDITING: Trả lời câu hỏi phụ (Bù điểm ComputeEffectiveQuestionScore)
    BUFFER_EDITING --> QUESTION_SAVED: Lưu transcript vào mock_exam_answers (Zero-R2)
    QUESTION_SAVED --> VOICE_LOCKED: Chuyển câu tiếp theo
    QUESTION_SAVED --> SUBMITTED: Sinh viên bấm nộp bài hoặc Hết giờ 00:00 (Auto-Submit)
    VOICE_LOCKED --> SUBMITTED: Hết giờ 00:00 (Câu chưa làm tính bỏ trống, không chấm)
    SUBMITTED --> FAST_PATH_GRADING: Chấm nhanh AI (< 10s)
    SUBMITTED --> ASYNC_FALLBACK_QUEUE: Hệ thống tải cao -> Đẩy BoundedChannel 1000 slots
    FAST_PATH_GRADING --> COMPLETED: Đẩy Instant Scorecard qua SignalR
    ASYNC_FALLBACK_QUEUE --> COMPLETED: Chấm ngầm xong -> Lưu vào Lịch sử thi FE-02
    COMPLETED --> [*]
```

---

#### <a id="phan-643"></a>6.4.3. MF-03: Quản Lý Ngân Hàng Câu Hỏi, Chuẩn Đầu Ra CLO & Đóng Gói Bộ Đề ExamSets (Question Studio)

* **Tài nguyên trực quan:** [Tệp sơ đồ Draw.io](../05_diagrams/MF03_Question_Bank_Rubric.drawio) (5 Phân làn tách riêng GV và Trưởng BM, 60 đỉnh, 68 cạnh, 2 nút kết thúc)

##### 1. Mục Tiêu Nghiệp Vụ & Danh Mục Tính Năng Cốt Lõi (MF-03)
Cung cấp công cụ chuyên biệt cho **Giảng viên (`lecturer`)** và **Trưởng Bộ Môn (`department_head`)** thiết kế, quản lý ngân hàng câu hỏi vấn đáp và barem chấm điểm Rubric theo **chuẩn thang điểm 10.0 bắt buộc ($\sum \equiv 10.0$đ)**.

Đặc biệt, hệ thống hỗ trợ hai phương thức khởi tạo:
1. **Quản trị Chuẩn đầu ra môn học (`course_clos` 3NF) & Sinh câu hỏi tự động bằng AI:** Chuẩn hóa danh mục CLO trực tiếp trong CSDL qua thực thể `CourseClo` (`course_clos`: `clo_code`, `description`, `bloom_level`, `order_index`, `is_active`), loại bỏ hoàn toàn phụ thuộc vào hệ thống ngoại vi FLM. **Trưởng Bộ Môn (`department_head`)** tạo/sửa/xóa CLO của môn mình phụ trách, đồng thời **code hiện tại cũng mở quyền cho `admin` quản lý CLO**. **Mọi CLO đã được câu hỏi hoặc cấu trúc đề tham chiếu tuyệt đối không được xóa (`HTTP 409 Conflict`)**; hệ thống chỉ cho phép chuyển sang trạng thái ngừng hoạt động (`is_active = false`) và **Frontend bắt buộc giải thích rõ lỗi này cho Trưởng Bộ Môn / Admin**. Khi soạn đề, Giảng viên và Trưởng BM chọn CLO active, cấu hình mức Bloom (1-6), độ khó và số lượng câu $\to$ Gemini 1.5 Flash tự động sinh Đề bài, Barem Rubric $\sum \equiv 10.0$đ và Model Answer $\ge 50$ ký tự qua `POST /api/v1/questions/generate-from-clo`, kèm xem trước (Preview) và kiểm thử qua AI Calibration Simulator.
2. **Soạn câu hỏi thủ công (`source == "manual"`):** Hỗ trợ đính kèm sơ đồ kỹ thuật (UML, ERD, Kiến trúc Clean Architecture, UI Mockup) định dạng `PNG/JPG/WEBP` $\le 5$MB. Hệ thống kiểm tra chữ ký Magic Bytes chặt chẽ (chặn `HTTP 413 Payload Too Large` nếu $> 5$MB, `HTTP 415 Unsupported Media Type` nếu sai định dạng), stream trực tiếp lên Cloudflare R2 qua `POST /api/v1/questions/upload-image`, lưu `image_url` và bắt buộc nhập `image_description` để Gemini 1.5 Flash chấm đa phương thức (Multimodal CoT) chuẩn xác.

* **Phân tách Ngân hàng Câu hỏi & Mục đích sinh đề (R8):**
  - **Kho câu hỏi Luyện tập & Thi thử (`practice_questions`):** Được sinh độc lập theo từng chuẩn đầu ra CLO môn học (`course_clos`) hoặc soạn thủ công để phục vụ sinh viên tự luyện tập (MF-01) và thi thử (MF-02), không bắt buộc phải khớp cứng với cấu trúc đề thi chính thức.
  - **Kho câu hỏi Thi thật (`exam_questions`):** Bắt buộc phải được sinh và tổ chức tuân thủ nghiêm ngặt theo ma trận cấu trúc đề thi mẫu 2 tầng (`exam_structures` $\to$ `exam_structure_sections` $\to$ `exam_structure_slots`, `course_clos`) do Trưởng Bộ Môn ban hành để bảo đảm tính chuẩn hóa học thuật và công bằng tuyệt đối cho kỳ thi tập trung (`MF-04`).
* **Kiểm soát Trùng lặp, Quy trình Soạn $N$ Bộ Đề Theo Đề Mẫu & Lọc Kho Kỳ Sau (Đã triển khai BE `v3` + `v4.1`):**
  1. **Ban hành Đề mẫu (`IsSampleSet = true`):** Trưởng Bộ Môn tạo ma trận cấu trúc đề 2 tầng (`exam_structures` $\to$ `exam_structure_sections` $\to$ `exam_structure_slots`, `bloom_distribution`, `required_set_count = N`) kèm 1 bộ **Đề mẫu (`exam_sets.is_sample_set = true`)** để GV bám chuẩn. Các câu thuộc Đề mẫu **luôn bị ẩn** khỏi danh sách chọn khi GV tạo bộ đề thi thật.
  2. **GV soạn lần lượt $N$ bộ đề (loại trừ nội bộ + tạo tay riêng tư):** Với mỗi slot theo Đề mẫu, GV có thể chọn câu từ kho `exam_questions` khả dụng hoặc **tạo tay câu mới** (barem $\sum \equiv 10.0$đ, Model Answer $\ge 50$ ký tự). Mọi câu kho mà chính GV đó đã chọn ở đề $1 \dots k-1$ sẽ **không xuất hiện lại** ở đề $k$. Câu tạo tay gắn riêng vào bộ đề của GV đó và không hiển thị sang GV khác.
  3. **Chống tranh chấp giữa nhiều GV bằng Nhãn vàng & Trần 70%:** Khi GV A nộp bộ đề chờ duyệt (`SUBMITTED_FOR_REVIEW`), các câu kho trong đề đó được **đánh dấu vàng** (*"Đã có người chọn, đang chờ duyệt"*, ẩn danh GV A) trên màn hình chọn của các GV khác. Khi GV B gửi duyệt bộ đề, Backend tính tỷ lệ `số câu vàng / tổng số câu cả bộ đề`: nếu **`\le 70%`** (ví dụ 3/5 = 60%) thì vẫn cho phép nộp; nếu **`> 70%`** (ví dụ 4/5 = 80%) thì **chặn nộp (`HTTP 422 Unprocessable Entity`)**.
  4. **Ẩn sau khi duyệt & Cảnh báo đỏ khi TBM thẩm định:** Ngay khi Trưởng BM duyệt một bộ đề (`OFFICIAL` $\to$ `HANDED_OVER`), toàn bộ câu kho trong bộ đề đó **biến mất (ẩn hoàn toàn)** khỏi màn hình chọn của các GV khác **trong cùng đợt thi / cấu trúc đề hiện tại** (sang học kỳ sau mở lại bình thường). Nếu một bộ đề đang chờ duyệt khác của GV B có chung câu vàng với bộ đề vừa được duyệt của GV A, khi Trưởng BM mở bộ đề của GV B sẽ thấy **cảnh báo đỏ kèm mã bộ đề trùng (`SetCode`)** và tự quyết định **Trả về GV B thay câu** hoặc **vẫn bấm Duyệt** nếu chấp nhận trùng nhẹ.
  5. **Chấp nhận câu tạo tay đi thi & Tổng hợp lọc trùng văn bản 70–80% cho kho kỳ sau:** Ở kỳ hiện tại, bộ đề chứa câu tạo tay (kể cả lỡ giống ý nhau giữa các GV) vẫn được duyệt đi thi bình thường để bảo đảm tiến độ thi, nhưng câu tạo tay mang cờ **`bank_curation_status = 'PENDING_CURATION'`** (chưa tự động vào kho chọn chung). Trưởng BM có thể mở màn hình **Tổng hợp câu tạo tay nạp kho kỳ sau** bất kỳ lúc nào (trong hoặc cuối kỳ): hệ thống chạy so độ giống văn bản (normalized text / `pg_trgm`) giữa các câu tạo tay với kho `exam_questions` hiện có và với nhau, đánh dấu nhóm **`70%–79%` (cảnh báo vàng)** và **`\ge 80%` (cảnh báo đỏ)** kèm bảng đối chiếu 2 cột để Trưởng BM chọn **Nạp kho kỳ sau (`CURATED_INTO_BANK`, lẻ/hàng loạt)** hoặc **Loại / Xóa khỏi kho (`EXCLUDED_FROM_BANK`)** *(ẩn vĩnh viễn khỏi pool nhưng giữ bản ghi mềm để bảo toàn lịch sử bài thi và phúc khảo)*.
* **Tick chọn 2 kho câu hỏi:** Giảng viên chọn lưu câu hỏi vào `practice_questions` (phục vụ MF-01, MF-02 và MF-05) hoặc `exam_questions` (cô lập tuyệt đối cho MF-04). Sau khi hoàn thiện câu hỏi lẻ, Giảng viên ấn **Gửi lên cho Bộ Môn (`POST /api/v1/questions/batch-submit-review`)**, chuyển trạng thái sang `SUBMITTED_FOR_REVIEW`.
* **Quy trình Phê duyệt & Đóng gói Bộ đề (ExamSets):** **Trưởng Bộ Môn (`department_head`)** là người duy nhất có thẩm quyền thẩm định câu hỏi (`APPROVED`, `NEEDS_REVISION` kèm `review_notes` $\ge 10$ ký tự, `REJECTED`), duyệt bộ đề thi (`DRAFT` $\to$ `SUBMITTED_FOR_REVIEW` $\to$ `OFFICIAL` $\to$ `HANDED_OVER`) và bàn giao chính thức cho Cán bộ Khảo thí (`examination_officer`).

##### 2. Năm Phân Làn Trách Nhiệm (5 Swimlanes) (MF-03)
1. **Lane 1: Lecturer (Question Author - Giảng viên Tác giả đề)**:
   - Truy cập Question Studio, chọn phương thức khởi tạo (tra cứu catalog, sửa câu hỏi cũ/bị yêu cầu sửa, soạn thủ công đính kèm ảnh kỹ thuật $\le 5$MB, hoặc sinh tự động từ CLO môn học) $\to$ Thiết kế tiêu chí Rubric chuẩn $\sum \equiv 10.0$đ, Model Answer $\ge 50$ ký tự $\to$ Tick chọn 2 kho (`practice_questions` / `exam_questions`) $\to$ Chạy AI Simulator thử nghiệm độ nhạy $\to$ Bấm "Gửi lên cho Bộ Môn" (`POST /batch-submit-review`). Nhận thông báo chỉnh sửa khi Trưởng BM yêu cầu `NEEDS_REVISION`.
2. **Lane 2: Question & Rubric Studio UI (Giao diện Studio Quản trị & Preview)**:
   - Render giao diện danh mục câu hỏi, form biên soạn, modal xem trước Preview Studio và cây chuẩn đầu ra CLOs từ CSDL 3NF $\to$ Real-time Client Guard tính tổng điểm: tính $\sum \text{MaxScore}_j$, hiển thị cảnh báo đỏ và khóa cứng nút Lưu/Gửi duyệt nếu lệch 10.0đ hoặc Model Answer $< 50$ ký tự $\to$ Hiển thị kết quả AI Simulator $\to$ Hiển thị thông báo phê duyệt thành công.
3. **Lane 3: .NET 8 Backend API & R2 (Cổng Kiểm định Backend & Lưu Trữ)**:
   - Xác thực quyền RBAC qua JWT Claims $\to$ Cung cấp endpoint trích xuất chuẩn đầu ra `course_clos` (3NF) $\to$ Tiếp nhận upload ảnh kỹ thuật (kiểm tra Magic Bytes PNG/JPG/WEBP $\le 5$MB, trả HTTP 413/415) và stream lên Cloudflare R2 $\to$ Kiểm tra độ tương đồng ngữ nghĩa và gắn cờ `isFlagged = true` nếu trùng lặp $\to$ Thẩm định độc lập tổng điểm $\sum = 10.0$đ và Model Answer $\ge 50$ ký tự qua FluentValidation (chặn HTTP 422 nếu vi phạm) $\to$ ACID Transaction ghi nhận Questions, Rubrics, RubricCriteria và AuditLog vào PostgreSQL $\to$ Cập nhật trạng thái duyệt đề và vô hiệu hóa cache khi được phê duyệt.
4. **Lane 4: Gemini AI Generator & Simulator (Dịch vụ AI Sinh Đề & Hiệu Chuẩn)**:
   - Gemini 1.5 Flash phân tích dữ liệu CLO từ `course_clos`, tự động sinh câu hỏi, barem rubric $\sum = 10.0$đ và Model Answer $\ge 50$ ký tự $\to$ Chấm thử nghiệm câu trả lời giả định trong AI Calibration Simulator để giúp Giảng viên hiệu chuẩn trọng số tiêu chí.
5. **Lane 5: Department Head (Approver - Trưởng Bộ Môn Phê duyệt)**:
   - Mở Cổng Thẩm Định (Approval Studio), xem danh sách câu hỏi `SUBMITTED_FOR_REVIEW`, rà soát các câu hỏi bị gắn cờ trùng lặp `isFlagged = true` $\to$ Đối chiếu đề bài, ảnh sơ đồ kỹ thuật, Model Answer và Barem 10.0đ với chuẩn đầu ra CLO $\to$ Ra quyết định thẩm định (`POST /questions/{id}/review-decision`): Phê duyệt chính thức (`APPROVED`), Yêu cầu chỉnh sửa (`NEEDS_REVISION` kèm `review_notes`), hoặc Từ chối loại hẳn (`REJECTED` kèm `review_notes`) $\to$ Đóng gói bộ đề `exam_sets` đạt chuẩn `OFFICIAL` và bàn giao `HANDED_OVER` cho Khảo thí.

##### 3. Diễn Giải Quy Trình Theo Từng Bước (Tên : Mục Đích) (MF-03)
* **Access Studio (`Q01`, `Q02`, `Q03`, `Q04`)**: Giảng viên truy cập Question Studio, hệ thống xác thực RBAC claims và render không gian làm việc.
* **Select Authoring Mode? (`D_AuthorMode`)**: Lựa chọn 1 trong 4 nhánh tác vụ:
  - *Nhánh 1 [Browse / Filter]:* Lọc catalog theo môn, Bloom, độ khó, trạng thái duyệt (`Q_Browse_Filter` $\to$ `Q_Browse_Query` $\to$ `Q_Browse_Render`).
  - *Nhánh 2 [Edit Existing]:* Chọn câu hỏi cần sửa (`Q_Edit_Select` $\to$ `Q_Edit_Fetch` $\to$ `Q_Edit_Form`).
  - *Nhánh 3 [Manual Authoring]:* Soạn đề bài, tick chọn 2 kho (`Q_Man_Start`), kiểm tra đính kèm ảnh (`D_Man_Image`). Nếu có ảnh $\to$ kiểm tra Magic Bytes $\le 5$MB, upload R2 (`Q_Man_Upload`, `Obj_R2_Image`), gắn `image_url` và bắt buộc nhập `image_description` (`Q_Man_Attach`).
  - *Nhánh 4 [Generate from Course CLO]:* Chọn môn và lấy chuẩn đầu ra CLO từ bảng `course_clos` 3NF (`Q_CLO_Req`, `Q_CLO_Fetch`, `Q_CLO_RenderTree`) $\to$ cấu hình tham số (`Q_CLO_Config`) $\to$ gửi yêu cầu sinh đề (`Q_CLO_Dispatch`) $\to$ Gemini 1.5 Flash sinh câu hỏi, Rubric 10.0 và Model Answer (`Q_CLO_AIGen`) $\to$ mở Draft Preview Studio (`Q_CLO_Preview`) $\to$ Giảng viên tùy chỉnh Barem và tick chọn 2 kho (`Q_CLO_Customize`).
* **Calculate & Check Rubric Sum (`Q_Rubric_Calc`, `D_Rubric_Sum`)**: Client Guard tính $\sum \text{MaxScore}_j$: nếu lệch 10.0đ $\to$ cảnh báo đỏ, khóa nút gửi duyệt (`Q_Rubric_Warn`) và yêu cầu sửa lại (`Q_Rubric_Adjust`); nếu chuẩn 10.0đ $\to$ mở khóa.
* **Run AI Simulator? (`D_Simulator`)**: Tùy chọn chạy AI Calibration Simulator: nhập câu trả lời giả định (`Q_Sim_Input`) $\to$ Gemini chấm thử và trích xuất CoT (`Q_Sim_Dispatch`, `Q_Sim_AI`) $\to$ hiển thị Scorecard (`Q_Sim_Show`) $\to$ đánh giá Barem (`D_Sim_Check`).
* **Submit to Department Head (`Q_Submit_Review`)**: Giảng viên bấm nút gửi duyệt Bộ Môn qua `POST /batch-submit-review`.
* **Duplicate Check & Backend FluentValidation (`Q_Dup_Check`, `Q_Val_Backend`, `D_Val_Backend`)**: Backend so khớp độ tương đồng ngữ nghĩa (gắn `isFlagged = true` nếu trùng lặp) và kiểm tra độc lập $\sum \equiv 10.0$đ cùng Model Answer $\ge 50$ ký tự: nếu vi phạm $\to$ chặn trả `HTTP 422 Unprocessable Entity` (`Q_Val_422`); nếu hợp lệ $\to$ lưu CSDL trạng thái `SUBMITTED_FOR_REVIEW` (`Q_Persist_Review`, `Obj_State_Review`).
* **Department Head Decision (`Q_Dept_Open`, `Q_Dept_Inspect`, `D_Dept_Decision`)**: Trưởng Bộ Môn mở Approval Studio thẩm định và rà soát cờ cảnh báo trùng lặp:
  - *Nhánh NEEDS_REVISION:* Nhập `review_notes` $\ge 10$ ký tự (`Q_Dept_Revise`) $\to$ lưu CSDL (`Q_DB_Revise`) $\to$ thông báo phản hồi về cho Giảng viên (`Q_UI_Revise`) $\to$ Giảng viên mở lại form sửa (`Q_Lec_Revise`).
  - *Nhánh REJECTED:* Nhập lý do (`Q_Dept_Reject`) $\to$ cập nhật CSDL loại khỏi ngân hàng đề (`Q_DB_Reject`) $\to$ kết thúc luồng (`End_Reject`).
  - *Nhánh APPROVED:* Bấm phê duyệt (`Q_Dept_Approve`) $\to$ ACID Transaction commit câu hỏi vào kho đã tick (`practice_questions` / `exam_questions`), xóa cache (`Q_DB_Approve`, `Obj_State_Approved`) $\to$ hiển thị banner thành công (`Q_Sync_UI`) $\to$ xem catalog đã cập nhật (`Q_Catalog_View`) $\to$ kết thúc toàn bộ (`Q_End_Final`).

##### 4. Phần A — Sơ Đồ Hoạt Động Liên Làn (OMG UML 2.5 Swimlane Activity Diagram - 5 Phân Làn Tách Biệt, 60 Đỉnh)

```mermaid
flowchart TD
    subgraph Lane1 ["Lane 1: Lecturer (Question Author)"]
        Q01((●))
        Q02(["Access Question Bank & Rubric Studio"])
        Q_Browse_Filter(["Apply Filters (Course, Bloom 1-6, Difficulty, Approval Status)"])
        Q_Edit_Select(["Select Question to Edit (DRAFT or NEEDS_REVISION)"])
        Q_Man_Start(["Enter Question Content & Select Target Pools (practice/exam)"])
        D_Man_Image{"Attach Technical Diagram?"}
        M_Man_Img{"◇"}
        Q_CLO_Req(["Select Course & Target CLOs from course_clos (3NF)"])
        Q_CLO_Config(["Select Target CLOs, Bloom 1-6, Difficulty & Question Count"])
        Q_CLO_Customize(["Customize Rubric, Refine Model Ans & Tick Target Pools"])
        M_Author_Done{"◇"}
        Q_Rubric_Adjust(["Adjust Criteria Points to exactly 10.0"])
        D_Simulator{"Run AI Calibration Simulator?"}
        Q_Sim_Input(["Input Test Student Answer (High / Medium / Low)"])
        D_Sim_Check{"Criteria Weights Satisfactory?"}
        M_Sim_Done{"◇"}
        Q_Submit_Review(["Lecturer Submits Batch (POST /batch-submit-review)"])
        Q_Lec_Revise(["Lecturer Re-opens Question Form to Revise"])
        Q_Catalog_View(["View Updated Question Catalog (Ready for MF-01/02/04)"])
        Q_End_Final(((◉)))
    end

    subgraph Lane2 ["Lane 2: Question & Rubric Studio UI"]
        Q04(["Render Question Studio Workspace"])
        M_Studio{"◇"}
        D_AuthorMode{"Select Authoring Mode?"}
        Q_Browse_Render(["Display Paginated Question Grid & Details Modal"])
        Q_Edit_Form(["Populate Question Form & Revision Feedback"])
        Q_Man_Attach(["Attach Image URL & Description for Gemini Multimodal CoT"])
        Q_CLO_RenderTree(["Render Course CLO Tree & Target CLO Selector"])
        Q_CLO_Preview(["Render Draft Preview Studio & Side-by-Side Comparison"])
        Q_Rubric_Calc(["Calculate Real-time Total Points (∑ MaxScore_j)"])
        D_Rubric_Sum{"∑ == 10.0?"}
        Q_Rubric_Warn(["Show Red Invariant Warning & Disable Submit Actions"])
        Q_Sim_Show(["Display Calibration Scorecard & Feedback Analysis"])
        Q_Val_422(["Display 422 Validation Error Alert"])
        Q_UI_Revise(["Notify Lecturer with Revision Feedback (review_notes)"])
        Q_Sync_UI(["Display Approval Success Banner & Update Bank Catalog"])
    end

    subgraph Lane3 ["Lane 3: .NET 8 Backend API & R2"]
        Q03(["Verify RBAC Claims (Role in [lecturer, department_head])"])
        Q_Browse_Query(["Query Question Catalog & Rubrics (GET /api/v1/questions)"])
        Q_Edit_Fetch(["Fetch Question, Rubric & Revision Notes from DB"])
        Q_Man_Upload(["POST /upload-image: Check Magic Bytes (413/415) & Stream R2"])
        Obj_R2_Image["[Diagram Sealed on Cloudflare R2: image_url + image_desc]"]
        Q_CLO_Fetch(["GET /api/v1/courses/{courseId}/clos (Fetch CLOs from 3NF DB)"])
        Q_CLO_Dispatch(["POST /api/v1/questions/generate-from-clo (Dispatch Request)"])
        Q_Sim_Dispatch(["POST /api/v1/questions/simulate-grading"])
        Q_Dup_Check(["Semantic Duplicate Check: Flag isFlagged = true if duplicate"])
        Q_Val_Backend(["Backend FluentValidation: Validate ∑==10.0 & Ans>=50"])
        D_Val_Backend{"Valid ∑==10.0 & Ans>=50?"}
        Q_Persist_Review(["ACID Persist: Save DRAFT & Set Status = SUBMITTED_FOR_REVIEW"])
        Obj_State_Review["[Question & Rubric: SUBMITTED_FOR_REVIEW (isFlagged evaluated)]"]
        Q_DB_Revise(["Update Status = NEEDS_REVISION & Record review_notes in DB"])
        Q_DB_Reject(["Update Status = REJECTED, Save AuditLog & Discard Question"])
        End_Reject((⊗))
        Q_DB_Approve(["ACID: Status = APPROVED, Commit Target Pools & Invalidate Cache"])
        Obj_State_Approved["[Question & Rubric: APPROVED in Target Banks]"]
    end

    subgraph Lane4 ["Lane 4: Gemini AI Generator & Simulator"]
        Q_CLO_AIGen(["Gemini 1.5 Flash: Auto-Gen Questions, Model Ans & Rubric (∑=10.0) from CLO"])
        Q_Sim_AI(["Gemini 1.5 Flash: Grade Test Answer against Rubric & Trace CoT"])
    end

    subgraph Lane5 ["Lane 5: Department Head (Approver)"]
        Q_Dept_Open(["Open Approval Studio: View Pending (SUBMITTED_FOR_REVIEW)"])
        Q_Dept_Inspect(["Inspect Question Content, Duplicate Flags (isFlagged), Diagram, Model Ans & Rubric 10.0"])
        D_Dept_Decision{"Dept Head Decision?"}
        Q_Dept_Revise(["Enter Revision Notes (review_notes >= 10 chars) & Request"])
        Q_Dept_Reject(["Enter Rejection Reason (>= 10 chars) & Reject Question"])
        Q_Dept_Approve(["Approve Question Batch (POST /review-decision)"])
    end

    Q01 --> Q02
    Q02 --> Q03
    Q03 --> Q04
    Q04 --> M_Studio
    M_Studio --> D_AuthorMode
    D_AuthorMode -->|"[Browse / Filter Catalog]"| Q_Browse_Filter
    D_AuthorMode -->|"[Edit Existing Question]"| Q_Edit_Select
    D_AuthorMode -->|"[Manual Authoring]"| Q_Man_Start
    D_AuthorMode -->|"[Generate from Course CLO]"| Q_CLO_Req
    Q_Browse_Filter --> Q_Browse_Query
    Q_Browse_Query --> Q_Browse_Render
    Q_Browse_Render --> M_Studio
    Q_Edit_Select --> Q_Edit_Fetch
    Q_Edit_Fetch --> Q_Edit_Form
    Q_Edit_Form --> M_Author_Done
    Q_Man_Start --> D_Man_Image
    D_Man_Image -->|"[Attach Diagram]"| Q_Man_Upload
    D_Man_Image -->|"[No Diagram]"| M_Man_Img
    Q_Man_Upload --> Obj_R2_Image
    Obj_R2_Image --> Q_Man_Attach
    Q_Man_Attach --> M_Man_Img
    M_Man_Img --> M_Author_Done
    Q_CLO_Req --> Q_CLO_Fetch
    Q_CLO_Fetch --> Q_CLO_RenderTree
    Q_CLO_RenderTree --> Q_CLO_Config
    Q_CLO_Config --> Q_CLO_Dispatch
    Q_CLO_Dispatch --> Q_CLO_AIGen
    Q_CLO_AIGen --> Q_CLO_Preview
    Q_CLO_Preview --> Q_CLO_Customize
    Q_CLO_Customize --> M_Author_Done
    M_Author_Done --> Q_Rubric_Calc
    Q_Rubric_Calc --> D_Rubric_Sum
    D_Rubric_Sum -->|"[Sum != 10.0 (Invalid)]"| Q_Rubric_Warn
    D_Rubric_Sum -->|"[Sum == 10.0 (Valid)]"| D_Simulator
    Q_Rubric_Warn --> Q_Rubric_Adjust
    Q_Rubric_Adjust --> Q_Rubric_Calc
    D_Simulator -->|"[Run AI Simulator]"| Q_Sim_Input
    D_Simulator -->|"[Skip Simulator]"| M_Sim_Done
    Q_Sim_Input --> Q_Sim_Dispatch
    Q_Sim_Dispatch --> Q_Sim_AI
    Q_Sim_AI --> Q_Sim_Show
    Q_Sim_Show --> D_Sim_Check
    D_Sim_Check -->|"[Need Weight Adjustment]"| M_Author_Done
    D_Sim_Check -->|"[Weights Satisfactory]"| M_Sim_Done
    M_Sim_Done --> Q_Submit_Review
    Q_Submit_Review --> Q_Dup_Check
    Q_Dup_Check --> Q_Val_Backend
    Q_Val_Backend --> D_Val_Backend
    D_Val_Backend -->|"[Validation Failed (HTTP 422)]"| Q_Val_422
    D_Val_Backend -->|"[Validation Passed]"| Q_Persist_Review
    Q_Val_422 --> M_Author_Done
    Q_Persist_Review --> Obj_State_Review
    Obj_State_Review --> Q_Dept_Open
    Q_Dept_Open --> Q_Dept_Inspect
    Q_Dept_Inspect --> D_Dept_Decision
    D_Dept_Decision -->|"[NEEDS_REVISION]"| Q_Dept_Revise
    D_Dept_Decision -->|"[REJECTED]"| Q_Dept_Reject
    D_Dept_Decision -->|"[APPROVED]"| Q_Dept_Approve
    Q_Dept_Revise --> Q_DB_Revise
    Q_DB_Revise --> Q_UI_Revise
    Q_UI_Revise --> Q_Lec_Revise
    Q_Lec_Revise --> M_Studio
    Q_Dept_Reject --> Q_DB_Reject
    Q_DB_Reject --> End_Reject
    Q_Dept_Approve --> Q_DB_Approve
    Q_DB_Approve --> Obj_State_Approved
    Obj_State_Approved --> Q_Sync_UI
    Q_Sync_UI --> Q_Catalog_View
    Q_Catalog_View --> Q_End_Final
```

##### 5. Phần B — Lưu Đồ Thuật Toán Chuyên Sâu (Algorithmic Flowchart)

```mermaid
flowchart TD
    M3_Init(["Khởi tạo tác vụ trong Question Studio (Role: lecturer hoặc department_head)"]) --> M3_Source{"Phương thức khởi tạo (source)?"}

    M3_Source -- "1. source == 'ai_generated'" --> M3_ReadCLO["Lấy danh sách CLOs của Course từ course_clos (3NF CSDL)"]
    M3_ReadCLO --> M3_CallGemini["Gọi Gemini 1.5 Flash sinh Draft Question + Rubric (Sum = 10.0) + SampleAnswer (>= 50 ký tự) qua POST /generate-from-clo"]
    M3_CallGemini --> M3_DupCheck["Tự động so khớp tương đồng ngữ nghĩa: nếu trùng lặp -> gắn cờ isFlagged = true"]
    M3_DupCheck --> M3_SelectBanks

    M3_Source -- "2. source == 'manual'" --> M3_InputManual["Giảng viên nhập nội dung câu hỏi, Bloom Level, CLO & SampleAnswer"]
    M3_InputManual --> M3_HasImg{"Có đính kèm file ảnh/sơ đồ kỹ thuật?"}
    M3_HasImg -- "Không đính kèm" --> M3_SelectBanks
    M3_HasImg -- "Có đính kèm (POST /upload-image)" --> M3_CheckSize{"Kích thước file <= 5MB?"}
    M3_CheckSize -- "Vượt quá 5MB" --> M3_Ret413(["Chặn & Trả HTTP 413 Payload Too Large"])
    M3_CheckSize -- "Hợp lệ (<= 5MB)" --> M3_CheckMagic{"Kiểm tra Header Magic Bytes có đúng PNG / JPG / WEBP?"}
    M3_CheckMagic -- "Sai chữ ký nhị phân (Giả mạo đuôi file)" --> M3_Ret415(["Chặn & Trả HTTP 415 Unsupported Media Type"])
    M3_CheckMagic -- "Đúng Magic Bytes" --> M3_UploadR2["Lưu ảnh lên Cloudflare R2 -> Trả về image_url & Yêu cầu nhập image_description (phục vụ Gemini Multimodal CoT)"]
    M3_UploadR2 --> M3_SelectBanks

    M3_SelectBanks["Chọn kho lưu trữ đích riêng biệt (R8): practice_questions (practice) hoặc exam_questions (exam)"] --> M3_CheckRubric{"Kiểm tra Barem & Đáp án mẫu: Sum(Criteria.MaxScore) == 10.00 VÀ SampleAnswer.Length >= 50?"}
    M3_CheckRubric -- "Sai lệch (Sum != 10.0 hoặc Sample < 50 ký tự)" --> M3_Ret422(["Chặn lưu/gửi duyệt & Trả HTTP 422 Unprocessable Entity"])
    M3_CheckRubric -- "Hợp lệ (Sum == 10.00)" --> M3_OptSim{"Chạy AI Calibration Simulator?"}
    M3_OptSim -- "Có" --> M3_SimRun["POST /api/v1/questions/simulate-grading: Chấm thử câu trả lời mẫu & Tinh chỉnh lại trọng số tiêu chí"]
    M3_SimRun --> M3_CheckRubric
    M3_OptSim -- "Không (Sẵn sàng nộp)" --> M3_SaveDraft["Lưu bản nháp (approval_status = DRAFT)"]

    M3_SaveDraft --> M3_BatchSubmit["Giảng viên bấm Gửi duyệt Bộ Môn: POST /api/v1/questions/batch-submit-review"]
    M3_BatchSubmit --> M3_SetPending["Chuyển trạng thái sang SUBMITTED_FOR_REVIEW"]
    M3_SetPending --> M3_HeadReview{"Trưởng Bộ Môn thẩm định (POST /api/v1/questions/{id}/review-decision)"}

    M3_HeadReview -- "decision == 'NEEDS_REVISION'" --> M3_ToRev["Cập nhật status = NEEDS_REVISION kèm review_notes -> Trả về Giảng viên sửa"]
    M3_ToRev --> M3_SelectBanks
    M3_HeadReview -- "decision == 'REJECTED'" --> M3_ToRej(["Cập nhật status = REJECTED kèm review_notes -> Loại khỏi ngân hàng đề"])
    M3_HeadReview -- "decision == 'APPROVED'" --> M3_ToApp(["Cập nhật status = APPROVED -> Kích hoạt chính thức trong kho practice_questions / exam_questions"])
```

##### 6. Phần C — Vòng Đời Trạng Thái Câu Hỏi Ngân Hàng Đề (Question State Machine)

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Giảng viên hoặc Trưởng BM khởi tạo (AI CLO hoặc Manual + Ảnh <= 5MB)
    DRAFT --> DRAFT: Hiệu chỉnh Rubric (Sum == 10.0đ), SampleAnswer (>= 50 ký tự), chạy AI Simulator
    DRAFT --> SUBMITTED_FOR_REVIEW: Gửi Trưởng Bộ Môn duyệt (POST /api/v1/questions/batch-submit-review)
    SUBMITTED_FOR_REVIEW --> APPROVED: Trưởng BM phê duyệt (decision = APPROVED) -> Vào kho practice_questions / exam_questions
    SUBMITTED_FOR_REVIEW --> NEEDS_REVISION: Trưởng BM yêu cầu sửa (decision = NEEDS_REVISION kèm review_notes)
    SUBMITTED_FOR_REVIEW --> REJECTED: Trưởng BM từ chối loại bỏ (decision = REJECTED kèm review_notes)
    NEEDS_REVISION --> DRAFT: Giảng viên chỉnh sửa lại nội dung câu hỏi / Barem 10.0 / Ảnh kỹ thuật
    NEEDS_REVISION --> SUBMITTED_FOR_REVIEW: Giảng viên gửi duyệt lại sau khi hoàn tất chỉnh sửa
    APPROVED --> [*]
    REJECTED --> [*]
```

---

#### <a id="phan-644"></a>6.4.4. MF-04: Thi Thật Phòng Lab Desktop Kiosk BYOD (`v3` + `v4.1`), Công Bố Điểm & Phúc Khảo 5 Bước (Lab Exam & Audit)

* **Tài nguyên trực quan & Hợp đồng chuẩn:** [Tệp sơ đồ Draw.io](../05_diagrams/MF04_Lab_Exam_Audit.drawio) · [MF04_API_CONTRACT_V4_1.md (`v1.1`)](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) · [MF04_API_CONTRACT_V4_1.md (`v2.0`)](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md)

##### 1. Mục Tiêu Nghiệp Vụ & Danh Mục Tính Năng Cốt Lõi (MF-04 `v3` + `v4.1`)
Tổ chức kỳ thi đánh giá kết thúc môn chính thức đa định dạng (**7 `QuestionArchetype`**: `ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `ORAL_CLOZE_READ_ALOUD`, `TEXT_WRITING`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL`) tại phòng thi có Giám thị trên laptop cá nhân sinh viên (**BYOD** — `oral-exam-desktop-kiosk`). Quy trình xuất phát từ **Pha 0 (Đã hiện thực BE `v3` + `v4.1`): Cán bộ Khảo thí (`examination_officer`) vận hành quy trình 5 bước gắn Cổng Kiểm Soát Chặt (`Strict Gate Q7`)**:
- **Bước 0.1 — Tạo Kỳ thi & Chọn các Môn thi theo đợt `FE`/`RE`:** Khảo thí khởi tạo Kỳ thi thuộc Học kỳ hiện hành (`Semester`) và tích chọn các Môn thi mở trong kỳ (`GET .../semesters/{semesterId}/eligible-courses`, `POST .../sessions/batch`). Mỗi Môn trong kỳ có **2 đợt / lần thi độc lập**: **`FE`** *(Final Exam — thi lần 1)* và **`RE`** *(Retake Exam — thi lại)* (`official_exam_sessions.exam_attempt_type IN ('FE', 'RE')`), kế thừa **Blueprint 2 tầng** (`exam_structures` $\to$ `exam_structure_sections` $\to$ `exam_structure_slots`, có thể gán đồng hồ 2 tầng) và cấu hình Follow-up do Trưởng Bộ Môn thiết lập 100% (`has_follow_up`, `1–5` câu, mặc định `2`; Khảo thí CẤM tự ý cấu hình follow-up).
- **Bước 0.2 — Chọn Lần thi (`FE`/`RE`) & Import DSSV dự thi (Excel/CSV):** Do không phải 100% sinh viên `enrolled` đều đủ điều kiện dự thi (cấm thi ở `FE` hoặc chỉ nhóm thi lại ở `RE`), Khảo thí import DSSV dự thi (`POST .../sessions/{sessionId}/candidates/import/preview|commit`) vào bảng 3NF **`official_exam_candidates`** (chỉ cần cột `MSSV`, đối chiếu tài khoản `student` hợp lệ, báo lỗi dòng trùng/không tồn tại).
- **Bước 0.3 — Ước tính phòng (`max_seats = 24`) & Tạo Ca thi $K$ phòng (`Strict Gate Q7`):** Hệ thống đếm tổng thí sinh $S$ từ `official_exam_candidates`, đề xuất $\lceil S / 24 \rceil$ phòng (**chuẩn 24 SV/phòng**, trần vật lý `1..40`). Khảo thí tạo Ca với $K$ phòng nguyên tử (`POST .../sessions/{sessionId}/shifts/batch`, gán `RoomLab`, Giám thị `proctor_user_id` & Giám khảo `examiner_user_id`, khóa `ShiftMutationGuard`). **Cổng `Strict Gate Q7`:** Bắt buộc tạo ít nhất 1 ca thi trước khi bước sang chuẩn bị đề (vi phạm trả `HTTP 422 SHIFTS_REQUIRED_BEFORE_PREPARATION`).
- **Bước 0.4 — Chuẩn bị bộ đề cho kỳ thi (`exam_sets` $\to$ `official_exam_session_sets`):** Từ kho bộ đề tái sử dụng **`exam_sets`** (`APPROVED` / `HANDED_OVER` của Trưởng BM), Khảo thí chọn/rút ngẫu nhiên bộ đề vào phiên thi (ghi `official_exam_session_sets`), gắn `ExamInputMode` (`VoiceOnly` | `VoiceWithTranscriptEdit`) & `TranscriptBufferSeconds` (`10–300s`).
- **Bước 0.5 — Chia Ngẫu nhiên (`CSPRNG`) & Cân bằng Ca cuối, Phát đề & Mở Ca:** Hệ thống xáo trộn ngẫu nhiên toàn bộ thí sinh trong `official_exam_candidates` chưa có vé, lấp đầy tối đa `24` SV/phòng ở các ca đầu và **cân bằng đều trên toàn bộ $K_{\text{last}}$ phòng ở ca cuối** (chênh $\le 1$ SV/phòng; `POST .../sessions/{sessionId}/auto-allocate-students`), tự cấp `SeatNumber` `1..24`, gán bộ đề không trùng theo ca (`uq_tickets_shift_session_set`), và mở xuất bản đề (`is_exam_published = true`). Hai đợt `FE` & `RE` vận hành ca, công bố điểm và phúc khảo 5 bước độc lập nhau.

Tại phòng thi có Giám thị, thí sinh làm bài trên **`oral-exam-desktop-kiosk` (Repo riêng, Electron 45 + React 19 + `Oes.WindowsAgent`, Windows 10/11 x64 BYOD, Contract `v2.0`, 0% breaking change với `v3`; Web `OfficialExamPage.tsx` đóng vai trò bản dự phòng/kiểm thử)**:
- **Khóa vé theo thiết bị BYOD (`device_id` 3NF, bỏ ép khớp IP):** Khi mở vé lần đầu, Kiosk gửi cặp Header `X-Device-Id` + `X-Kiosk-Session-Token` (lưu `student_exam_tickets.device_id` + `kiosk_session_token_hash`), khóa cứng **1 thiết bị + 1 phiên active** (lệch thiết bị trả `HTTP 409 DEVICE_MISMATCH`). Cột `ip_address` chỉ dùng ghi kiểm toán Wi-Fi/NAT — **không còn khóa/chặn theo IP**. Đổi máy giữa ca do Cán bộ Khảo thí gọi `POST .../tickets/{ticketId}/unlock-device` (Giám thị không có quyền) và kích hoạt **Fast-Forward 2 tầng (`Section` $\to$ `Slot`)** khôi phục chính xác phần/câu còn lại.
- **Đồng hồ 2 tầng Server-Authoritative (`v4.1`):**
  1. **Tầng 1 — `Section` cứng (`carry-over = 0`):** Mỗi `ticket_section_states` có `deadline_utc` bất biến; nộp sớm phần trước **tuyệt đối không cộng dồn** thời gian sang phần sau. Quá hạn (+ `5s` grace) trả `HTTP 409 SECTION_LOCKED`.
  2. **Tầng 2 — `Slot` tùy chọn (`ticket_slot_states`):** Khi section bật `has_strict_slot_timers = true`, từng slot có `slot_deadline_utc` riêng (`409 SLOT_LOCKED` khi hết hạn); nếu bật `allow_slot_carry_over = true`, thời gian dư nội bộ được cộng vào slot kế tiếp cùng Section và kẹp trần tại `section.deadline_utc`.
- **Pre-Cache Audio R2 Private, Writing Auto-Save 2 tầng & Anti-Cheat trong phạm vi App:**
  - **Private R2 Media (`audio_object_key` — KHÔNG có `audio_url` công khai):** Toàn bộ file nghe đề (`AUDIO_PROMPT_ORAL`, `ORAL_REPRODUCTION`) là private object; Kiosk tải về qua Presigned GET URL (`TTL = 5 phút`), mã hóa **`AES-256-GCM`** cục bộ trong `LocalJournal`, kiểm soát `audio_play_count <= max_audio_replays` (`409 AUDIO_PLAY_LIMIT_EXCEEDED`).
  - **Writing Auto-Save 2 tầng (`TEXT_WRITING`):** Lưu nháp cục bộ mỗi `3s` + đồng bộ DB (`PUT .../draft`) mỗi `45–60s` với Optimistic Locking (`draft_version` $\to$ `409 STALE_DRAFT_VERSION`).
  - **Anti-Cheat & Mic-Check:** Giám sát toàn màn hình trong phạm vi app (`blur > 3` tự khóa sang `LOCKED`, phát hiện đa màn hình/VM/remote desktop, ghi `exam_anti_cheat_logs` + `/hubs/anti-cheat`), `SeatNumber` `1..max_seats`, Mic-Check 30s $\ge 60\text{dB}$, upload 2 bước tệp âm thanh bất biến **`STT_MSSV.webm`** + **`SHA-256`** qua Presigned PUT URL lên Cloudflare R2.

Quy trình chấm điểm, hậu kiểm và công bố điểm tuân thủ nghiêm ngặt quy chế Khảo thí Đại học FPT:
1. **Persist-First `< 100ms`, Xóa Dữ Liệu Tạm & Kiosk KHÔNG CÓ ĐIỂM LIỀN:** Khi hết giờ hoặc bấm nộp bài, Backend lưu `exam_question_submissions` & vé thi `SUBMITTED` trong `< 100ms` (`HTTP 202 Accepted`); `oral-exam-desktop-kiosk` xóa sạch `LocalJournal` cục bộ và khóa cứng màn hình (**0% hiện điểm tại chỗ, 0% khiếu nại tại chỗ**). Thí sinh ký biên bản nộp bài giấy và ra về.
2. **AI chấm điểm ngầm & Hậu kiểm Phân loại 2 Nhóm (AI Doubt Guard):** `OfficialExamGradingDispatcher` & `OfficialExamGradingWorker` (`x12`) bóc băng Whisper STT (hoặc đọc trực tiếp bài viết `TEXT_WRITING`) + gọi Gemini 1.5 Pro chấm theo Barem Rubric 10.0, trích xuất CoT (`ai_chain_of_thought`), tính `confidence_score` và cờ `is_suspicious`:
   - *Nhóm 1 (Cần xem lại / Fail / Đáng nghi ngờ):* `is_suspicious == true`, `confidence_score < 0.70` hoặc bài thi fail/điểm liệt. Giám khảo bắt buộc mở Evidence Panel (Presigned Audio R2, Transcript Whisper gốc/Bài viết, AI CoT), nghe lại trên Waveform Player (`1.0x–1.5x`, tua theo timestamp citations) và nhập `override_reason` bắt buộc khi điều chỉnh điểm.
   - *Nhóm 2 (Độ tin cậy cao):* `confidence_score >= 0.70` và `is_suspicious == false`, Giám khảo rà soát nhanh trên Evidence Panel.
3. **Cán bộ Khảo thí Công Bố Điểm 1 Lần (`Publish Grades`) & Báo Cáo PKI:** Chỉ sau khi Giám khảo đã hậu kiểm dứt điểm đảm bảo **100% thí sinh trong ca thi đã có điểm hoàn chỉnh**, **Cán bộ Khảo thí (`examination_officer`)** mới bấm nút **"Công Bố Điểm"** (`POST /api/v1/official-exams/shifts/{shiftId}/publish-grades`) một lần duy nhất, kích hoạt **One-Way Lock (`PUBLISHED` $\to$ `LOCKED`, `is_locked = true` $\to$ `HTTP 403 Forbidden`)** và xuất bảng điểm chuẩn FPT cả **Excel (`.xlsx`) lẫn PDF ký số PKI**.
4. **Sinh viên ở nhà nhận điểm & Phúc khảo nội bộ 5 bước (100% do `examination_officer` điều phối — R2/R7):** Sinh viên xem điểm trên Student Portal; nếu đồng ý thì xác nhận (`POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade` $\to$ `ACKNOWLEDGED`), nếu khiếu nại (trong hạn 3 ngày) thì nộp đơn Phúc khảo 5 bước:
   - **Bước 1 (Sinh viên):** Nộp đơn `POST /api/v1/student/appeals` (`AppealRequest`, trạng thái `SUBMITTED_TO_EXAM_OFFICE`).
   - **Bước 2 (Khảo thí & Trưởng BM):** Thông báo in-app gửi đồng thời tới Cán bộ Khảo thí và Trưởng Bộ Môn; Khảo thí tiếp nhận & thẩm tra thời hạn/quy chế.
   - **Bước 3 (Cán bộ Khảo thí):** Xem đề xuất phân bổ tự động (`GET /api/v1/examination-officer/appeals/propose-allocation`) với định mức $\le 24$ bài/GV (loại trừ 100% Giám khảo chấm đầu `examiner_user_id`) và phân công Giảng viên độc lập (`POST .../batch-assign` hoặc `POST .../assign-lecturer` $\to$ `ASSIGNED_TO_LECTURER`).
   - **Bước 4 (Giảng viên được phân công):** Chấm lại độc lập trên Evidence Panel và nộp đề xuất điểm kèm giải trình (`PUT /api/v1/lecturer/appeals/{id}/regrade` $\to$ `REGRADED_BY_LECTURER`).
   - **Bước 5 (Cán bộ Khảo thí):** Phê duyệt quyết định cuối cùng (`POST /api/v1/examination-officer/appeals/{id}/decision`: `APPROVED` | `REJECTED`), mở ngoại lệ hợp lệ duy nhất qua One-Way Lock cập nhật điểm chính thức và khóa lại an toàn.

##### 2. Năm Phân Làn Trách Nhiệm (5 Swimlanes) (MF-04)
1. **Lane 1: Student (Examinee - Thí sinh)**:
   - Ngồi đúng vị trí theo STT (`SeatNumber 1..max_seats`, chuẩn 24, tối đa 40) với laptop cá nhân BYOD $\to$ Chạy Mic-Check 30s $\ge 60\text{dB}$ & Pre-Cache audio R2 $\to$ Chờ lệnh mở đề $\to$ Làm bài đa định dạng qua 7 `QuestionArchetype` theo đồng hồ 2 tầng (`Section` cứng + `Slot` nội bộ, kèm follow-up 1–5 câu nếu bật) $\to$ Nộp bài $\to$ Kiosk xóa `LocalJournal` & khóa màn hình an toàn, ký biên bản giấy ra về (**0% điểm liền, 0% khiếu nại tại chỗ**) $\to$ Xem điểm tại nhà trên Student Portal $\to$ Bấm Xác nhận điểm (`ACKNOWLEDGED`) hoặc Nộp đơn phúc khảo trong hạn 3 ngày (`POST /api/v1/student/appeals`).
2. **Lane 2: Desktop Kiosk Application (`oral-exam-desktop-kiosk` — Windows 10/11 x64 BYOD, Contract `v2.0` / Web Fallback `OfficialExamPage.tsx`)**:
   - Gửi `X-Device-Id` + `X-Kiosk-Session-Token` gắn khóa vé 1 thiết bị + 1 phiên (`HTTP 409 DEVICE_MISMATCH` nếu mở trên máy khác; `ip_address` chỉ ghi kiểm toán) $\to$ Kích hoạt chế độ toàn màn hình & chống gian lận trong phạm vi app (`Oes.WindowsAgent`, `blur > 3` tự khóa sang `LOCKED`, gửi vi phạm về `exam_anti_cheat_logs` + `/hubs/anti-cheat`) $\to$ Đo micro 30s $\ge 60\text{dB}$ & Pre-Cache private audio đề từ R2 (`AES-256-GCM`) $\to$ Chạy đồng hồ 2 tầng `Section`/`Slot`, Auto-Save Writing 2 tầng (`3s` cục bộ / `45–60s` DB), ghi `LocalJournal` `AES-256-GCM` $\to$ Đóng gói âm thanh bất biến `STT_MSSV.webm` + `SHA-256` upload lên R2 qua Presigned PUT URL $\to$ Nhận `HTTP 202 Accepted` (`SUBMITTED` $< 100\text{ms}$), xóa sạch `LocalJournal` và khóa cứng màn hình.
3. **Lane 3: .NET 8 Backend API & 5 Workers (Hạ tầng Backend, BoundedChannel & AI Worker)**:
   - Khởi tạo kỳ/ca thi (`SCHEDULED`, `max_seats = 24`, `ShiftMutationGuard`, `Strict Gate Q7`), import `official_exam_candidates`, chọn bộ đề từ `exam_sets` $\to$ `official_exam_session_sets`, phân bổ CSPRNG cân bằng ca cuối không trùng đề (`uq_tickets_shift_session_set`) $\to$ Quản trị `ticket_section_states` & `ticket_slot_states` (2-tier clock + Fast-Forward khi đổi máy) $\to$ Persist-First `< 100ms` (`SUBMITTED`, `HTTP 202`) $\to$ Đẩy `BoundedChannel` 1,000 slots $\to$ `OfficialExamGradingDispatcher` & `OfficialExamGradingWorker` (`x12`, Polly 2s-4s-8s, `OfficialExamDlqReplayWorker` 5m) $\to$ Chấm Rubric 10.0 (`AI_GRADED`) & AI Doubt Guard $\to$ Hậu kiểm (`AUDITED`) $\to$ Khảo thí kích hoạt One-Way Lock (`PUBLISHED` $\to$ `LOCKED`, `HTTP 403`) + Excel/PKI PDF $\to$ Mở ngoại lệ One-Way Lock khi Khảo thí duyệt `APPROVED` phúc khảo.
4. **Lane 4: Proctor & Examiner (Cán bộ Coi thi & Giảng viên Chấm thi/Hậu kiểm)**:
   - **Cán bộ Coi thi (`proctor`):** Chỉ điểm danh Thẻ SV/CCCD theo `SeatNumber` (`1..max_seats`, chuẩn 24, tối đa 40) và báo cáo vi phạm vào `exam_anti_cheat_logs` qua `POST /api/v1/proctor/shifts/{shiftId}/violations` + `/hubs/anti-cheat`. Cấm mở/đóng ca, cấm xuất bản đề, cấm mở khóa thiết bị BYOD (`unlock-device`), cấm import DSSV, cấm xem/sửa điểm.
   - **Giảng viên Chấm thi (`examiner`):** Hậu kiểm Nhóm 1 (bắt buộc nghe Waveform Player qua Presigned GET URL & nhập `override_reason` $\ge 10$ ký tự khi sửa điểm) và Nhóm 2 trên Evidence Panel; chấm lại độc lập bài phúc khảo khi được Khảo thí phân công ($\le 24$ bài/GV, khác Giám khảo đầu).
5. **Lane 5: Examination Officer & Dept Head (Cán bộ Khảo thí & Trưởng Bộ Môn)**:
   - **Cán bộ Khảo thí (`examination_officer`):** Lập kỳ thi `FE`/`RE`, import `official_exam_candidates`, tạo ca $K$ phòng (`max_seats = 24`, `ShiftMutationGuard`, `Strict Gate Q7`), chuẩn bị đề từ `exam_sets`, random cân bằng ca cuối & mở xuất bản (`is_exam_published = true`), mở khóa thiết bị BYOD (`unlock-device`) khi laptop SV gặp sự cố, quản lý/replay DLQ `MF-04`, bấm "Công Bố Điểm" (`publish-grades` $\to$ One-Way Lock), xuất Excel/PDF ký số PKI và điều phối 100% Phúc khảo 5 bước ($\le 24$ bài/GV). Cắt bỏ quyền cấu hình follow-up.
   - **Trưởng Bộ Môn (`department_head`):** Thiết kế Blueprint 2 tầng (`Sections`/`Slots` & 7 `QuestionArchetype`), quản trị ngân hàng bộ đề `exam_sets` & `HANDED_OVER`, nắm 100% thẩm quyền cấu hình Follow-up thi thật (`has_follow_up`, 1–5 câu, mặc định 2); nhận thông báo in-app khi có đơn phúc khảo (cắt bỏ quyền DLQ và quyền phân công/phê duyệt phúc khảo).

##### 3. Diễn Giải Quy Trình Theo Từng Bước (Tên : Mục Đích) (MF-04)
* **Create Exam Session, Import Candidates & Shifts (`E01`, `E02`, `E03`)**: Khảo thí tạo kỳ thi (`FE`/`RE`), import `official_exam_candidates`, tạo ca $K$ phòng (`max_seats = 24`, `ShiftMutationGuard`, `Strict Gate Q7`), nạp đề từ `exam_sets` vào `official_exam_session_sets`, random cân bằng ca cuối không trùng đề (`uq_tickets_shift_session_set`) và mở xuất bản (`is_exam_published = true`). Trưởng Bộ Môn ban hành Blueprint 2 tầng & Follow-up (1–5 câu, mặc định 2).
* **Initialize Ticket & BYOD Device Binding (`E04`, `Obj_Shift_Scheduled`)**: Backend khởi tạo vé thi trạng thái `SCHEDULED`, gắn `candidate_id` và `session_set_id` (3NF); `device_id` được niêm phong khi thí sinh đăng nhập lần đầu trên `oral-exam-desktop-kiosk`.
* **Check-in, Device Binding & App-Scoped Anti-Cheat (`E05`..`E09`)**: Giám thị điểm danh đối chiếu thẻ SV/CCCD theo `SeatNumber 1..max_seats`. Thí sinh đăng nhập trên `oral-exam-desktop-kiosk`, gửi `X-Device-Id` + `X-Kiosk-Session-Token` (lệch thiết bị trả `HTTP 409 DEVICE_MISMATCH`; `ip_address` chỉ ghi kiểm toán); bật khóa toàn màn hình cấp ứng dụng (`Oes.WindowsAgent`), `blur > 3` lần tự khóa và đình chỉ vé thi sang `LOCKED`, ghi `exam_anti_cheat_logs`.
* **Mic-Check 30s & Audio Pre-Cache (`E10`, `E11`, `D_Mic_Check`)**: Thí sinh thử mic 30s ($\ge 60\text{dB}$) và tải trước private audio đề từ R2 (`AES-256-GCM`); nếu máy cá nhân lỗi phần cứng, Giám thị báo Cán bộ Khảo thí gọi `POST .../tickets/{ticketId}/unlock-device` để SV đổi máy dự phòng (`Fast-Forward 2 tầng`).
* **Broadcast Start Shift & 2-Tier Timers (`E12`..`Join_Timers`)**: Cán bộ Khảo thí mở ca thi đồng bộ (`IN_PROGRESS`). Khởi chạy **Đồng hồ 2 tầng Server-Authoritative**: `Section` cứng (`carry-over = 0`, `ticket_section_states`) và `Slot` tùy chọn (`ticket_slot_states`, carry-over nội bộ kẹp trần `section.deadline_utc`, grace `5s`).
* **7 QuestionArchetypes, ExamInputMode & Follow-up (`D_InputMode`, `E15`..`D_Followup_Limit`)**: Thi qua 7 định dạng (`ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `ORAL_CLOZE_READ_ALOUD`, `TEXT_WRITING` có auto-save 2 tầng `3s`/`45–60s`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL` kiểm soát `max_audio_replays`), áp dụng `VoiceOnly` hoặc `VoiceWithTranscriptEdit` (đệm 10–300s), sinh follow-up ngữ cảnh 1–5 câu nếu Trưởng BM bật.
* **Package Audio, 2-Step R2 Upload & SHA-256 Hash Seal (`E18`, `E19`, `E20`)**: Đóng gói tệp âm thanh bất biến `STT_MSSV.webm` (với câu nói), upload lên Cloudflare R2 private bucket qua Presigned PUT URL kèm mã băm SHA-256 (`audio_object_key`, không có `audio_url` công khai).
* **Persist-First Ingestion < 100ms (`E21`, `E22`, `Obj_Ticket_Submitted`)**: Lưu DB trạng thái `SUBMITTED` dưới 100ms (`HTTP 202 Accepted`).
* **Fork Post Submit (`Fork_Post_Submit`)**:
  - Luồng 1 (Phòng thi): Kiosk xóa sạch `LocalJournal` cục bộ và khóa cứng màn hình (**0% hiện điểm tại chỗ, 0% khiếu nại tại chỗ**, `E23_Kiosk_Lock`) $\to$ thí sinh ký biên bản giấy ra về (`E24_Student_Leave`).
  - Luồng 2 (Chấm ngầm): Đẩy vào `BoundedChannel` 1,000 slots $\to$ `OfficialExamGradingWorker` (`x12`) gọi Whisper STT + Gemini 1.5 Pro kèm Polly Retry 2s-4s-8s & DLQ 5m $\to$ cập nhật `AI_GRADED` (`E27_Save_AI_Graded`).
* **Lecturer Audit & AI Doubt Guard (`E28_Close_Shift`..`Obj_Shift_Audited`)**: Giám khảo hậu kiểm Nhóm 1 (bắt buộc nghe Waveform Player qua Presigned GET URL 5m & nhập `override_reason`) và Nhóm 2 $\to$ `AUDITED`.
* **Publish Grades & One-Way Lock (`E31_Publish`..`E34_Export_Reports`)**: Khi 100% thí sinh có điểm, **Cán bộ Khảo thí** bấm "Công Bố Điểm" 1 lần duy nhất $\to$ One-Way Lock (`PUBLISHED` $\to$ `LOCKED`, `is_locked = true`, `HTTP 403`) $\to$ xuất báo cáo Excel (`.xlsx`) & PDF ký số PKI.
* **Student View & Internal Appeal (`E35_Student_Portal`..`E_End_Final`)**: Sinh viên xem điểm trên Student Portal, xác nhận `ACKNOWLEDGED` hoặc nộp Phúc khảo 5 bước (trong hạn 3 ngày) do Cán bộ Khảo thí điều phối ($\le 24$ bài/GV).

##### 4. Phần A — Sơ Đồ Hoạt Động Liên Làn (OMG UML 2.5 Swimlane Activity Diagram - 5 Phân Làn Tách Biệt, Tinh Gọn 26 Đỉnh)

```mermaid
flowchart TD
    %% ==========================================
    %% 5 PHÂN LÀN TRÁCH NHIỆM (5 SWIMLANES)
    %% ==========================================

    subgraph Lane_EO ["Phân Làn 1: Cán Bộ Khảo Thí (Examination Officer)"]
        EO_CreateShift(["1. Lập Kỳ thi FE/RE, Import DSSV, Tạo Ca K phòng (Strict Gate Q7), Chọn đề Bank & Chia đều ca cuối"])
        EO_StartShift(["2. Mở xuất bản đề & Phát lệnh mở ca thi đồng loạt cả phòng thi"])
        EO_PublishGrades(["3. Bấm 'Công Bố Điểm' 1 lần duy nhất khi 100% SV có điểm (One-Way Lock + Excel/PKI PDF)"])
        EO_ValidateAppeal(["4. Tiếp nhận & Thẩm tra đơn phúc khảo (Phát thông báo in-app cho Trưởng BM)"])
        EO_AssignLecturer(["5. Xem đề xuất tự động & Phân công GV chấm lại độc lập (&le; 24 bài/GV, trừ Giám khảo đầu)"])
        EO_ApproveDecision(["6. Thẩm định & Phê duyệt quyết định phúc khảo (APPROVED mở One-Way Lock / REJECTED)"])
    end

    subgraph Lane_Proctor ["Phân Làn 2: Giám Thị Phòng Thi (Proctor)"]
        P_CheckIn(["7. Điểm danh Thẻ SV/CCCD theo SeatNumber 1..max_seats (chuẩn 24, tối đa 40)"])
        P_MonitorAntiCheat(["8. Giám sát an ninh phòng thi & ghi vi phạm vào exam_anti_cheat_logs + /hubs/anti-cheat"])
    end

    subgraph Lane_Student ["Phân Làn 3: Thí Sinh trên oral-exam-desktop-kiosk (BYOD Windows x64)"]
        S_MicLockdown(["9. Gửi X-Device-Id khóa 1 máy BYOD, Mic-Check 30s (&ge; 60dB), Pre-Cache R2 & Lockdown cấp app"])
        S_VivaExam(["10. Làm bài 7 Archetypes theo Đồng hồ 2 tầng (Section cứng + Slot nội bộ, Auto-Save, Follow-up)"])
        S_Submit(["11. Nộp bài Persist-First &lt; 100ms -> Xóa LocalJournal & Khóa Kiosk (0% điểm liền, 0% khiếu nại)"])
        S_ViewPortal(["12. Xem điểm chính thức & CLO Scorecard tại nhà trên Student Portal"])
        S_Decision{"13. Đồng ý điểm số?"}
        S_AckGrade(["14. Xác nhận nhận điểm (POST /acknowledge-grade -> ACKNOWLEDGED)"])
        S_SubmitAppeal(["15. Nộp đơn AppealRequest (trong hạn 3 ngày) trên Student Portal"])
        S_End((("16. Kết thúc quy trình")))
    end

    subgraph Lane_Worker ["Phân Làn 4: Hạ Tầng Backend API & 5 Background Workers / DLQ"]
        W_R2Upload(["17. Upload audio STT_MSSV.webm + SHA-256 lên R2 private bucket qua Presigned PUT"])
        W_PersistFirst(["18. Persist-First (&lt; 100ms): Lưu exam_question_submissions (SUBMITTED, HTTP 202)"])
        W_BoundedChannel(["19. Đẩy task vào BoundedChannel (1,000 slots RAM, FullMode.Wait)"])
        W_GeminiGrading(["20. OfficialExamGradingWorker (x12) gọi Whisper + Gemini 1.5 Pro (Polly 2-4-8s, DLQ 5m)"])
        W_DoubtGuard(["21. AI Doubt Guard phân loại: Nhóm 1 (Nghi ngờ/Fail/Conf &lt; 0.70) vs Nhóm 2 (Tin cậy cao)"])
        W_OneWayLock(["22. Kích hoạt One-Way Lock (is_locked = true, chặn UPDATE/DELETE bằng HTTP 403)"])
        W_UpdateAppeal(["23. Ngoại lệ One-Way Lock: Cập nhật điểm chính thức sau khi Khảo thí duyệt đơn"])
    end

    subgraph Lane_Examiner ["Phân Làn 5: Giám Khảo Chấm Thi & GV Phúc Khảo (Examiner)"]
        Ex_OpenAudit(["24. Mở Evidence Panel: Nghe Audio R2 (Presigned GET 5m), Transcript Whisper/Bài viết & AI CoT"])
        Ex_AuditOverride(["25. Bắt buộc nghe Waveform Player Nhóm 1, sửa điểm kèm override_reason &ge; 10 ký tự"])
        Ex_RegradeAppeal(["26. Giảng viên được phân công chấm lại độc lập trên Evidence Panel, nộp đề xuất điểm"])
    end

    %% ==========================================
    %% ĐIỀU PHỐI LUỒNG TƯƠNG TÁC XUYÊN PHÂN LÀN
    %% ==========================================

    %% Pha 1: Chuẩn bị & Vào phòng thi
    EO_CreateShift --> P_CheckIn
    P_CheckIn --> S_MicLockdown
    S_MicLockdown -.->|Ghi nhận an ninh| P_MonitorAntiCheat
    S_MicLockdown --> EO_StartShift

    %% Pha 2: Thi & Nộp bài
    EO_StartShift --> S_VivaExam
    S_VivaExam --> S_Submit
    S_Submit --> W_R2Upload
    W_R2Upload --> W_PersistFirst

    %% Pha 3: Chấm ngầm Zero Data Loss & Phân loại
    W_PersistFirst --> W_BoundedChannel
    W_BoundedChannel --> W_GeminiGrading
    W_GeminiGrading --> W_DoubtGuard

    %% Pha 4: Hậu kiểm Giám khảo & Công bố điểm One-Way Lock
    W_DoubtGuard --> Ex_OpenAudit
    Ex_OpenAudit --> Ex_AuditOverride
    Ex_AuditOverride --> EO_PublishGrades
    EO_PublishGrades --> W_OneWayLock
    W_OneWayLock --> S_ViewPortal

    %% Pha 5: Xem điểm tại nhà & Phúc khảo nội bộ 5 bước
    S_ViewPortal --> S_Decision
    S_Decision -->|Đồng ý điểm| S_AckGrade
    S_AckGrade --> S_End
    S_Decision -->|Khiếu nại điểm| S_SubmitAppeal
    S_SubmitAppeal --> EO_ValidateAppeal
    EO_ValidateAppeal --> EO_AssignLecturer
    EO_AssignLecturer --> Ex_RegradeAppeal
    Ex_RegradeAppeal --> EO_ApproveDecision
    EO_ApproveDecision -->|Chấp thuận| W_UpdateAppeal
    W_UpdateAppeal --> S_End
    EO_ApproveDecision -->|Bác bỏ| S_End
```

##### 5. Phần B — Lưu Đồ Thuật Toán Chuyên Sâu (Algorithmic Flowchart)

```mermaid
flowchart TD
    M4_Start(["Khởi chạy Ca thi thật BYOD (RealExamSessionShift: max_seats 24, Strict Gate Q7, ShiftMutationGuard)"]) --> M4_CheckIn["Proctor điểm danh Thẻ SV/CCCD theo SeatNumber (1..max_seats) -> Vé thi SCHEDULED"]
    M4_CheckIn --> M4_DeviceCheck{"oral-exam-desktop-kiosk gửi X-Device-Id + X-Kiosk-Session-Token: Khớp device_id?"}
    M4_DeviceCheck -- "Lệch thiết bị / Phiên khác" --> M4_WrongDevice(["Chặn & Trả HTTP 409 DEVICE_MISMATCH (ip_address chỉ ghi kiểm toán)"])
    M4_DeviceCheck -- "Hợp lệ / Gắn máy lần đầu" --> M4_KioskGuard["Khóa toàn màn hình cấp ứng dụng (Oes.WindowsAgent): Giám sát blur, đa màn hình, VM, remote desktop"]
    M4_KioskGuard --> M4_MicTest{"Mic-Check 30s >= 60dB & Pre-Cache Private Audio R2 (AES-256-GCM)?"}
    M4_MicTest -- "Laptop SV lỗi phần cứng" --> M4_SwapDevice["Báo Giám thị -> Cán bộ Khảo thí gọi POST /tickets/{id}/unlock-device -> Đổi máy & Fast-Forward 2 tầng"]
    M4_SwapDevice --> M4_MicTest
    M4_MicTest -- "Đạt chuẩn (>= 60dB)" --> M4_InProg["Vé thi -> IN_PROGRESS, bật LocalJournal AES-256-GCM & Khởi chạy Đồng hồ 2 tầng (Section cứng + Slot)"]

    M4_InProg --> M4_BlurCheck{"Giám sát cửa sổ: blur_count > 3 lần?"}
    M4_BlurCheck -- "Vi phạm (> 3 lần mất focus)" --> M4_Suspend(["Tự khóa Kiosk, đình chỉ vé thi sang LOCKED & bắn cảnh báo /hubs/anti-cheat"])
    M4_BlurCheck -- "An toàn (<= 3 lần)" --> M4_ClockCheck{"Kiểm tra 2-Tier Clock & 7 QuestionArchetypes?"}

    M4_ClockCheck -- "Section/Slot hết giờ (+5s grace)" --> M4_LockErr["Trả HTTP 409 SECTION_LOCKED / SLOT_LOCKED -> Chốt cứng Section/Slot hiện tại"]
    M4_ClockCheck -- "Câu nói (Oral / Roleplay / Audio Prompt)" --> M4_OralFlow["VoiceOnly hoặc VoiceWithTranscriptEdit (10-300s) + Follow-up 1-5 câu nếu bật + Giới hạn max_audio_replays"]
    M4_ClockCheck -- "Câu viết (TEXT_WRITING)" --> M4_WriteFlow["Auto-Save 2 tầng (3s cục bộ + 45-60s PUT /draft Optimistic Lock draft_version)"]
    M4_LockErr --> M4_SealR2
    M4_OralFlow --> M4_SealR2
    M4_WriteFlow --> M4_SealR2

    M4_SealR2["Đóng gói STT_MSSV.webm + SHA-256 upload R2 private (Presigned PUT) hoặc chốt bài viết"] --> M4_Persist["Persist-First (< 100ms): INSERT exam_question_submissions & UPDATE student_exam_tickets SET status = SUBMITTED (HTTP 202)"]
    M4_Persist --> M4_LockKiosk["Xóa sạch LocalJournal cục bộ & Khóa màn hình Kiosk tức thì (0% hiện điểm tại chỗ, 0% khiếu nại tại chỗ); SV ký biên bản giấy ra về"]
    M4_Persist --> M4_Queue["Đẩy task vào BoundedChannel 1,000 slots RAM -> OfficialExamGradingWorker (x12) rút xử lý"]

    M4_Queue --> M4_Retry{"Gọi Whisper STT + Gemini 1.5 Pro chấm Rubric 10.0 (Polly Retry 2s -> 4s -> 8s)?"}
    M4_Retry -- "Thất bại cả 3 lần" --> M4_DLQ["Cách ly vào dead_letter_queues (OfficialExamDlqReplayWorker quét 5m/lần hoặc Khảo thí Replay)"]
    M4_DLQ --> M4_Retry
    M4_Retry -- "Chấm thành công" --> M4_SetGraded["Cập nhật vé thi status = AI_GRADED (Lưu ai_score, confidence_score, is_suspicious)"]

    M4_SetGraded --> M4_Doubt{"AI Doubt Guard: is_suspicious == true HOẶC confidence_score < 0.70 HOẶC điểm liệt?"}
    M4_Doubt -- "Đúng (Nhóm 1: Cần hậu kiểm bắt buộc)" --> M4_Group1["Đẩy lên đầu ưu tiên: Giám khảo nghe Waveform Audio R2 (Presigned GET 5m), đối soát Transcript/Bài viết & AI CoT"]
    M4_Doubt -- "Sai (Nhóm 2: Độ tin cậy cao >= 0.70)" --> M4_Group2["Giám khảo rà soát nhanh trên Evidence Panel"]
    M4_Group1 --> M4_Override{"Giám khảo có điều chỉnh điểm so với AI?"}
    M4_Override -- "Có sửa điểm" --> M4_ReqReason["BẮT BUỘC nhập lý do giải trình (override_reason) -> Lưu trạng thái AUDITED"]
    M4_Override -- "Giữ nguyên điểm AI" --> M4_SetAudited["Lưu trạng thái vé thi = AUDITED"]
    M4_Group2 --> M4_SetAudited
    M4_ReqReason --> M4_SetAudited

    M4_SetAudited --> M4_CheckAll{"Cán bộ Khảo thí bấm Công Bố Điểm: 100% SV trong ca thi đã có điểm hoàn chỉnh?"}
    M4_CheckAll -- "Chưa đủ 100% (Còn bài chưa chấm/hậu kiểm)" --> M4_Err422Pub(["Chặn công bố điểm & Trả HTTP 422 Unprocessable Entity"])
    M4_CheckAll -- "Đủ 100% SV" --> M4_Publish["POST /api/v1/official-exams/shifts/{shiftId}/publish-grades (1 lần duy nhất): Chuyển PUBLISHED -> LOCKED (is_locked = true)"]
    M4_Publish --> M4_Export["Xuất báo cáo khảo thí kép: File Excel (.xlsx) & File PDF ký số PKI"]
    M4_Publish --> M4_OneWay{"Phát sinh lệnh UPDATE / DELETE trên vé thi đã khóa (is_locked == true)?"}
    M4_OneWay -- "Can thiệp trực tiếp / Trái phép" --> M4_Block403(["OneWayLockInterceptor chặn cứng -> Trả HTTP 403 Forbidden"])

    M4_Publish --> M4_PortalView{"Sinh viên xem điểm trên Student Portal: Đồng ý kết quả?"}
    M4_PortalView -- "Đồng ý" --> M4_Ack(["POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade -> ACKNOWLEDGED"])
    M4_PortalView -- "Không đồng ý (Phúc khảo trong 3 ngày)" --> M4_Step1Appeal["Bước 1: SV gửi POST /api/v1/student/appeals tạo AppealRequest (SUBMITTED_TO_EXAM_OFFICE)"]
    M4_Step1Appeal --> M4_Step2Forward["Bước 2: Thông báo in-app gửi đồng thời Khảo thí & Trưởng BM; Khảo thí thẩm tra đơn hợp lệ"]
    M4_Step2Forward --> M4_Step3Assign["Bước 3: Khảo thí xem đề xuất phân bổ (<= 24 bài/GV, trừ Giám khảo đầu) & giao GV qua POST /assign-lecturer (ASSIGNED_TO_LECTURER)"]
    M4_Step3Assign --> M4_Step4Regrade["Bước 4: GV được giao gọi PUT /regrade trên Evidence Panel đề xuất điểm (REGRADED_BY_LECTURER)"]
    M4_Step4Regrade --> M4_Step5Decision["Bước 5: Khảo thí gọi POST /decision (APPROVED / REJECTED) -> Cập nhật điểm chính thức & Khóa lại One-Way Lock"]
```

##### 6. Phần C — Vòng Đời 7 Trạng Thái Vé Thi Viết HOA Bất Biến & Vòng Đời Phúc Khảo (Ticket State Machine)

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED: Khảo thí lập Kỳ/Ca (max_seats 24), chia đề session_set_id & Giám thị điểm danh SeatNumber
    SCHEDULED --> IN_PROGRESS: Thí sinh gắn X-Device-Id (BYOD), vượt Mic-Check 30s (>= 60dB), Pre-Cache R2 & mở Section 1
    IN_PROGRESS --> LOCKED: Vi phạm mất tiêu điểm blur > 3 lần -> Tự khóa Kiosk & Đình chỉ thi
    IN_PROGRESS --> SUBMITTED: Persist-First (< 100ms, HTTP 202) lưu DB + Audio R2 private (STT_MSSV.webm + SHA-256), xóa LocalJournal & Khóa Kiosk
    SUBMITTED --> AI_GRADED: OfficialExamGradingWorker (x12, Whisper STT + Gemini 1.5 Pro) chấm xong 100% câu hỏi/slots
    AI_GRADED --> AUDITED: Giám khảo hậu kiểm qua Evidence Panel & Waveform Audio Player (nhập override_reason nếu sửa điểm)
    AUDITED --> PUBLISHED: Cán bộ Khảo thí bấm Công Bố Điểm 1 lần duy nhất (Khi 100% SV trong ca đã có điểm)
    PUBLISHED --> LOCKED: Kích hoạt One-Way Lock (is_locked = true, OneWayLockInterceptor chặn mọi UPDATE/DELETE trái phép -> HTTP 403)

    state LOCKED {
        [*] --> GRADE_FINALIZED: Bảng điểm niêm phong & Xuất Excel (.xlsx) + PDF ký số PKI
        GRADE_FINALIZED --> ACKNOWLEDGED: Sinh viên bấm Xác nhận đồng ý điểm (POST /acknowledge-grade)
        GRADE_FINALIZED --> APPEAL_SUBMITTED: Sinh viên nộp đơn phúc khảo trong hạn 3 ngày (POST /api/v1/student/appeals)
        APPEAL_SUBMITTED --> APPEAL_ASSIGNED: Khảo thí thẩm tra & phân công Giảng viên chấm lại (<= 24 bài/GV, độc lập Giám khảo đầu)
        APPEAL_ASSIGNED --> APPEAL_REGRADED: Giảng viên chấm lại qua Evidence Panel (PUT /regrade)
        APPEAL_REGRADED --> APPEAL_RESOLVED: Khảo thí phê duyệt kết quả phúc khảo (POST /decision: APPROVED / REJECTED)
        APPEAL_RESOLVED --> GRADE_FINALIZED: Cập nhật điểm phúc khảo chính thức & Khóa lại One-Way Lock
    }
```

---

### <a id="phan-65"></a>6.5. Sơ Đồ Tuần Tự Tương Tác Chi Tiết 4 Core Main Flows (Sequence Diagrams)

#### <a id="phan-651"></a>6.5.1. Sơ Đồ Tuần Tự MF-01: Luyện Tập Vấn Đáp Tự Do (Interactive Practice Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor SV as Sinh viên (Student)
    participant UI as Giao diện Web (React 19)
    participant Speech as Web Speech API (TTS & STT)
    participant API as Ingestion API Gateway (.NET 8)
    participant DB as CSDL PostgreSQL 16
    participant Queue as Bounded Channel Queue (1,000 slots)
    participant Worker as Background Worker
    participant LLM as Gemini 1.5 Flash (Rubric CoT)
    participant Hub as SignalR PracticeHub

    Note over SV,UI: PHA 1: KHỞI TẠO PHIÊN LUYỆN TẬP (PER-QUESTION ON-DEMAND / FULL-SESSION PROGRESSIVE)
    SV->>UI: Chọn Môn học, chế độ làm bài & độ khó
    alt Chế độ Per-Question On-Demand
        UI->>API: POST /api/v1/practice/sessions { courseId, difficulties: ["easy","medium"], isFullSession: false }
        API->>DB: Bốc câu 1 theo độ khó đã chọn, INSERT practice_sessions (last_activity_at = NOW())
        DB-->>API: Câu 1 kèm Barem 10.0đ
    else Chế độ Full-Session Progressive
        UI->>API: POST /api/v1/practice/sessions { courseId, questionCount: 6, isFullSession: true }
        API->>DB: Bốc trọn gói 3-10 câu chia đều Dễ -> TB -> Khó, INSERT practice_sessions (last_activity_at = NOW())
        DB-->>API: Danh sách câu hỏi kèm Barem 10.0đ
    end
    API-->>UI: HTTP 200 OK (Session Data & Question)
    UI->>Speech: Đọc to câu hỏi qua Web Speech TTS
    Speech-->>SV: Giọng đọc mô phỏng giám khảo viva

    Note over SV,UI: PHA 2: TRẢ LỜI & MÀN HÌNH ĐỆM HIỆU ĐÍNH CODE-SWITCHING (MẶC ĐỊNH 60S)
    SV->>UI: Bấm Bật Micro phát biểu (hoặc gõ phím)
    UI->>Speech: Khởi tạo Web Speech STT (vi-VN)
    SV->>Speech: Trả lời câu hỏi
    Speech-->>UI: Stream văn bản transcript thời gian thực (< 0.5s)
    SV->>UI: Bấm Hoàn thành nói
    UI->>UI: Mở màn hình đệm hiệu đính Code-Switching (mặc định 60s theo Admin)
    opt Sửa lỗi chính tả thuật ngữ tiếng Anh
        SV->>UI: Sửa trực tiếp từ ngữ (ví dụ: API, Polymorphism, SQL)
    end

    Note over UI,Worker: PHA 3: NỘP BÀI & CƠ CHẾ PHÒNG THỦ PERSIST-FIRST
    SV->>UI: Bấm Nộp bài chấm điểm
    UI->>API: POST /api/v1/practice/submit
    API->>DB: INSERT practice_answers (status='pending') & UPDATE last_activity_at = NOW() < 100ms
    DB-->>API: Disk Committed
    API-->>UI: HTTP 202 Accepted
    UI->>Hub: Kết nối lắng nghe kết quả qua SignalR

    API->>Queue: Đẩy task chấm bài vào Bounded Channel
    Queue->>Worker: Worker rút task tuần tự
    Worker->>LLM: Gửi Prompt CoT 3 bước + Rubric 10.0 + Transcript
    LLM-->>Worker: JSON Scorecard (Điểm tiêu chí, Điểm tổng, Feedback)

    Note over Worker,Hub: PHA 4: KIỂM TRA CHẾ ĐỘ FOLLOW-UP & ĐẨY SCORECARD
    alt Chế độ Luyện từng câu [Per-Question] & Điểm 4.0 <= Score <= 8.0 (Admin cấu hình 1-5 câu, mặc định 2 câu)
        Worker->>LLM: Yêu cầu sinh câu hỏi phụ đào sâu A2 (khi 4.0 <= Score <= 8.0)
        LLM-->>Worker: Trả về câu hỏi phụ A2
        Worker->>DB: Ghi nhận thông tin câu hỏi phụ vào phiên luyện tập
    else Chế độ Luyện trọn gói [Full-Session]
        Worker->>DB: Không kích hoạt follow-up, hoàn thành phiên và tổng hợp Scorecard
    end

    Worker->>DB: UPDATE practice_answers (status='graded') & INSERT ai_evaluations
    Worker->>Hub: Broadcast SendScorecard(scorecardPayload)
    Hub-->>UI: Đẩy Scorecard hiển thị tức thì trên màn hình (kèm câu hỏi phụ A2 nếu có)

    opt Sinh viên trả lời câu hỏi phụ A2 (khi ở chế độ [Per-Question])
        SV->>UI: Bật Micro hoặc gõ phím trả lời phản biện A2
        UI->>API: POST /api/v1/practice/followup/submit
        API->>DB: INSERT practice_answers (is_follow_up=true, parent_answer_id) & UPDATE last_activity_at = NOW()
        API->>LLM: Chấm điểm & nhận xét câu phản biện A2
        LLM-->>API: Điểm bổ sung & Model Answer hoàn chỉnh
        API-->>UI: Hiển thị nhận xét tổng kết câu hỏi A2
    end

    Note over SV,API: PHA 5: VÒNG LẶP ON-DEMAND HOẶC TIMEOUT 5 PHÚT
    opt Sinh viên bấm "Câu tiếp theo" trong chế độ Per-Question
        SV->>UI: Bấm "Câu tiếp theo" (On-Demand)
        UI->>API: POST /api/v1/practice/sessions/{id}/next-question
        alt Quá 5 phút không tương tác (Inactivity Timeout)
            API->>DB: UPDATE practice_sessions SET status = 'completed'
            API-->>UI: HTTP 410 Gone (Session Timed Out)
            UI-->>SV: Thông báo phiên hết hạn an toàn & hiển thị Scorecard bảo toàn điểm
        else Còn thời hạn hợp lệ
            API->>DB: Áp dụng thuật toán Anti-3-Consecutive (loại trừ mức nếu 2 câu liền trước cùng độ khó)
            API->>DB: UPDATE practice_sessions SET last_activity_at = NOW()
            DB-->>API: Câu hỏi tiếp theo
            API-->>UI: HTTP 200 OK (question, hasMoreQuestions)
            UI->>Speech: Đọc to câu hỏi tiếp theo
        end
    end
```

#### <a id="phan-652"></a>6.5.2. Sơ Đồ Tuần Tự MF-02: Thi Thử Vấn Đáp Bấm Giờ (Timed Mock Exam Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor SV as Sinh viên (Student)
    participant UI as Giao diện Web (React 19)
    participant Guard as Daily Quota Guard (PostgreSQL)
    participant Speech as Web Speech API (TTS & STT)
    participant Timer as Dynamic Countdown Timer
    participant API as MockExam API Gateway (.NET 8)
    participant DB as CSDL PostgreSQL
    participant Queue as Bounded Channel Queue
    participant Worker as Background Worker
    participant LLM as Gemini 1.5 Flash (Scorecard)
    participant Hub as SignalR PracticeHub

    Note over SV,Guard: GIAI ĐOẠN 1: CHỌN MÔN HỌC, CHỌN CHẾ ĐỘ FOLLOW-UP & KIỂM TRA HẠN NGẠCH NGÀY
    SV->>UI: Chọn "Thi thử vấn đáp", Chọn Môn học & Chủ động chọn chế độ: [Có Follow-up] hoặc [Không Follow-up]
    UI->>API: POST /api/v1/mock-exams/sessions (StudentId, CourseId, HasFollowUp)
    API->>Guard: Kiểm tra hạn ngạch thi thử trong ngày theo môn (used_attempts vs courses.max_mock_exams_per_day do Admin cấu hình)
    
    alt Đã chạm trần hạn ngạch ngày (used_attempts >= max_mock_exams_per_day)
        Guard-->>API: Quota Exceeded (used_attempts >= max_mock_exams_per_day)
        API-->>UI: HTTP 429 Too Many Requests ("Bạn đã hết lượt thi thử trong ngày cho môn học này (used_attempts/max_mock_exams_per_day). Hãy chuyển sang Luyện tập tự do MF-01")
        UI-->>SV: Khóa nút làm bài, hiển thị cảnh báo đỏ và nút chuyển hướng sang MF-01
    else Còn lượt thi thử hợp lệ (used_attempts < max_mock_exams_per_day)
        Guard-->>API: Quota Available (used_attempts < max_mock_exams_per_day)
        API->>DB: Bốc ngẫu nhiên N câu hỏi từ kho practice_questions (Môn học, Bloom, Barem 10.0)
        API->>DB: INSERT INTO mock_exam_sessions (has_follow_up=true/false, status='in_progress')
        DB-->>API: Khởi tạo phiên thi thử thành công
        API-->>UI: HTTP 200 OK (SessionId, Danh sách câu hỏi, Chế độ Follow-up)
        UI-->>SV: Hiển thị giao diện phòng thi thử, thanh tiến trình "Câu 1 / N"
    end

    Note over SV,Timer: GIAI ĐOẠN 2: LÀM TỪNG CÂU VỚI KỶ LUẬT VOICE-FIRST GATE & TÙY CHỌN FOLLOW-UP
    loop Cho từng câu hỏi thứ i (1 <= i <= N)
        UI->>UI: Nạp nội dung câu hỏi thứ i
        UI->>UI: KÍCH HOẠT VOICE-FIRST GATE: Ô soạn thảo Textarea bị KHÓA CỨNG (disabled)
        UI->>Timer: Kích hoạt đồng hồ đếm ngược cho câu thứ i (ví dụ: 120s)
        
        SV->>UI: Bắt buộc nhấp icon Micro để bật mic
        UI->>Speech: Bật Web Speech STT streaming
        SV->>Speech: Phát biểu câu trả lời kỹ thuật bằng giọng nói
        Speech-->>UI: Hiển thị transcript thời gian thực dưới mic
        
        SV->>UI: Bấm "Hoàn thành nói / Dừng mic"
        UI->>Speech: Dừng thu âm
        UI->>UI: MỞ KHÓA ô Textarea (enabled) & nạp transcript vừa nói vào
        
        opt Sinh viên sửa lại các từ nhận diện sai hoặc nói vấp
            SV->>UI: Nhấp vào ô Textarea sửa lại từ ngữ kỹ thuật
        end

        opt Sinh viên đã chọn chế độ Có Follow-up ([mock_exam_sessions.has_follow_up == true])
            UI->>API: Phân tích nhanh ngữ cảnh transcript câu i
            API->>LLM: Kiểm tra luận điểm cần phản biện ([Needs Follow-up] vs [Good Answer])
            alt Luận điểm cần đào sâu phản biện [Needs Follow-up]
                LLM-->>API: Trả về câu hỏi phụ ngữ cảnh (Follow-up Question)
                API-->>UI: Cấp câu hỏi phụ thời gian thực
                UI->>Speech: Web Speech TTS đọc câu hỏi phụ qua tai nghe
                SV->>Speech: Trả lời câu hỏi phụ bằng micro (Voice-First)
                Speech-->>UI: Ghi nhận transcript câu trả lời phụ vào phiên thi
            end
        end
        
        SV->>UI: Bấm "Lưu câu trả lời"
        UI->>UI: Lưu tạm câu thứ i vào bộ nhớ phiên & cập nhật tiến độ (i+1)/N
    end

    Note over SV,Worker: GIAI ĐOẠN 3: NỘP BÀI TOÀN BỘ ĐỀ & ĐIỀU PHỐI CHẤM AI 2 PHA (DUAL-PATH)
    SV->>UI: Bấm "Nộp toàn bộ bài thi thử" (hoặc AutoSubmit khi hết giờ tổng)
    UI->>API: POST /api/v1/mock-exams/submit (SessionId, ListOfAnswers)
    
    Note over API,DB: [PERSIST-FIRST < 100ms] Ghi đĩa CSDL an toàn trước khi điều phối AI
    API->>DB: INSERT INTO mock_exam_answers (status='answered')
    DB-->>API: Disk Committed (< 100ms)
    API-->>UI: HTTP 202 Accepted (submission_id)

    alt Nhánh Fast-Path: Hệ thống rảnh, AI phản hồi nhanh (< 10s)
        Note over API,LLM: [FAST-PATH] Chấm tức thì và trả điểm trực tiếp trên màn hình
        API->>Worker: Dispatch task chấm điểm trực tiếp
        Worker->>LLM: Gọi Gemini 1.5 Flash chấm bóc tách tiêu chí N câu
        LLM-->>Worker: HTTP 200 OK (Instant Feedback Scorecard: Rubric scores, strengths, weaknesses, improvement suggestions)
        Worker->>DB: UPDATE mock_exam_answers SET status='graded' & UPDATE mock_exam_sessions (total_score, scorecard_json)
        Worker->>Hub: Push sự kiện "MockExamGraded" (Instant Feedback Scorecard)
        Hub-->>UI: WebSocket push Scorecard tới Client
        UI-->>SV: Hiển thị Instant Feedback Scorecard chi tiết từng câu (Rubric, Strengths, Weaknesses, Suggestions)!
    else Nhánh Async Fallback: Hệ thống bận / tải cao / AI nghẽn
        Note over API,SV: [ASYNC FALLBACK] Báo lưu an toàn & chấm ngầm trong nền
        API->>Queue: Đẩy task vào Bounded Channel Queue chờ xử lý
        UI-->>SV: Thông báo: Đã lưu bài thi (#Mã bài), hệ thống đang tải cao sẽ xử lý ngầm, kết quả và Instant Feedback Scorecard sẽ lưu vào mục Lịch sử thi
        
        Queue->>Worker: Background Worker rút task khi có tài nguyên
        Worker->>LLM: Gọi Gemini 1.5 Flash chấm batch
        LLM-->>Worker: HTTP 200 OK (Instant Feedback Scorecard đầy đủ)
        Worker->>DB: UPDATE mock_exam_answers SET status='graded' & UPDATE mock_exam_sessions & lưu vĩnh viễn vào Lịch sử thi
        Note over Worker,DB: CSDL cập nhật hoàn tất - sinh viên tra cứu chi tiết tại GET /api/v1/mock-exams/history
    end
```

#### <a id="phan-653"></a>6.5.3. Sơ Đồ Tuần Tự MF-03: Quản Lý Ngân Hàng Câu Hỏi, AI Sinh Đề & Duyệt Bộ Môn (Question Studio Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor GV as Giảng viên (Instructor)
    actor DH as Trưởng Bộ Môn (Dept Head)
    participant UI as Portal Web (React 19)
    participant Guard as Client Rubric Guard
    participant API as Question & Review API (.NET 8)
    participant DB as CSDL PostgreSQL & AuditLog
    participant AI as Gemini 1.5 Flash (AI Engine)

    Note over GV,DB: GIAI ĐOẠN 1: GIẢNG VIÊN SỬ DỤNG AI SINH CÂU HỎI TỪ CLO MÔN HỌC (3NF)
    GV->>UI: Đăng nhập JWT Role lecturer & Mở Question Studio
    GV->>UI: Chọn môn học (CourseId) cần soạn đề
    UI->>API: GET /api/v1/courses/{courseId}/clos
    API->>DB: Truy vấn bảng course_clos (3NF) theo course_id
    DB-->>API: Danh sách chuẩn đầu ra CLO (mã CLO, mô tả, bloom_level)
    API-->>UI: HTTP 200 OK (Danh sách CLOs môn học)
    UI-->>GV: Hiển thị cây chuẩn đầu ra CLOs
    GV->>UI: Chọn CLO mục tiêu, cấu hình số câu, phân bổ độ khó & Bloom 1-6; tick chọn kho practice_questions và/hoặc exam_questions
    GV->>UI: Bấm "Kích hoạt AI Sinh Câu Hỏi"
    UI->>API: POST /api/v1/questions/generate-from-clo (CourseId, SelectedCLOs, Distribution)
    API->>AI: Gửi Prompt CoT + Chuẩn đầu ra CLOs từ course_clos
    AI-->>API: JSON Structured Questions (Đề bài, Bloom 1-6, Barem Rubric ∑=10.0đ, Model Answer >= 50 chars, Key points)
    API-->>UI: HTTP 200 OK (Danh sách Draft Questions & Rubrics)
    UI-->>GV: Hiển thị Draft Preview Studio: Cho phép Giảng viên tự thiết kế theo Barem riêng
    
    Note over GV,Guard: GIAI ĐOẠN 2: TINH CHỈNH BAREM RIÊNG, CLIENT GUARD & AI SIMULATOR
    GV->>UI: Tùy chỉnh nội dung câu hỏi, điều chỉnh tiêu chí Barem riêng & Model Answer
    loop Kiểm tra tính toàn vẹn tổng điểm tức thời (Real-time Client Guard)
        UI->>Guard: Tính tổng điểm: S = Sum(criteria_max_score)
        alt Tổng điểm lệch S != 10.0đ
            Guard-->>UI: Khóa nút "Gửi lên cho Bộ Môn", cảnh báo đỏ: Tổng điểm phải = 10.0đ
        else Tổng điểm hợp lệ S == 10.0đ
            Guard-->>UI: Mở khóa nút "Gửi lên cho Bộ Môn" & mở nút "Chạy AI Simulator"
        end
    end

    opt Giảng viên kiểm chứng Barem qua AI Calibration Simulator
        GV->>UI: Nhập câu trả lời giả định & Bấm "Chạy AI Simulator"
        UI->>API: POST /api/v1/questions/simulate-grading (Question, ModelAnswer, Rubric, SimulatedAnswer)
        API->>AI: Gemini Flash chấm thử nghiệm theo Barem
        AI-->>API: JSON Scorecard & phản biện độ nhạy Barem
        API-->>UI: HTTP 200 OK (Báo cáo thẩm định giả lập)
        UI-->>GV: Hiển thị kết quả chấm thử để GV tinh chỉnh lại nếu cần
    end

    Note over GV,DH: GIAI ĐOẠN 3: GIẢNG VIÊN GỬI LÊN CHO BỘ MÔN (SUBMIT TO DEPT HEAD)
    GV->>UI: Bấm nút "Gửi lên cho Bộ Môn" (Submit to Department Head)
    UI->>API: POST /api/v1/questions/batch-submit-review (SubmittedQuestionsDto[])
    API->>API: FluentValidation kiểm tra ∑ Barem == 10.0đ & Model Answer >= 50 chars
    API->>API: Semantic Duplicate Check: So khớp tương đồng ngữ nghĩa -> Gắn cờ isFlagged = true nếu trùng lặp
    API->>DB: INSERT / UPDATE questions (approval_status='SUBMITTED_FOR_REVIEW', is_flagged, submitted_by=GV_id)
    DB-->>API: Ghi thành công trạng thái chờ duyệt
    API-->>UI: HTTP 200 OK (Submitted For Review Successfully)
    UI-->>GV: Thông báo: "Đã gửi câu hỏi lên Trưởng Bộ Môn thẩm định và phê duyệt!"

    Note over DH,DB: GIAI ĐOẠN 4: TRƯỞNG BỘ MÔN THẨM ĐỊNH & PHÊ DUYỆT / YÊU CẦU CHỈNH SỬA
    DH->>UI: Đăng nhập JWT Role department_head & Mở Cổng Thẩm định (Approval Studio)
    UI->>API: GET /api/v1/questions/pending-review?courseId={courseId}
    API->>DB: Query các câu hỏi có approval_status='SUBMITTED_FOR_REVIEW'
    DB-->>API: Danh sách câu hỏi chờ duyệt
    API-->>UI: HTTP 200 OK (Danh sách câu hỏi kèm Barem riêng và Model Answer)
    UI-->>DH: Hiển thị chi tiết từng câu hỏi để Trưởng Bộ Môn đánh giá
    
    alt Trưởng Bộ Môn chấp thuận (Phê duyệt chính thức)
        DH->>UI: Bấm "Phê duyệt" (Approve)
        UI->>API: POST /api/v1/questions/{id}/review-decision (decision='APPROVED')
        API->>DB: UPDATE questions SET approval_status='APPROVED', approved_by=DH_id
        API->>DB: INSERT INTO audit_logs (dh_id, action='APPROVE_QUESTION', timestamp)
        DB-->>API: Commit Transaction thành công
        API-->>UI: HTTP 200 OK
        UI-->>DH: Thông báo: "Câu hỏi đã được phê duyệt chính thức vào Ngân hàng Đề!"
    else Trưởng Bộ Môn yêu cầu chỉnh sửa (Request Revision)
        DH->>UI: Bấm "Yêu cầu chỉnh sửa" & nhập góp ý (review_notes)
        UI->>API: POST /api/v1/questions/{id}/review-decision (decision='NEEDS_REVISION', reviewNotes)
        API->>DB: UPDATE questions SET approval_status='NEEDS_REVISION', review_notes=reviewNotes
        DB-->>API: Ghi nhận trạng thái yêu cầu chỉnh sửa
        API-->>UI: HTTP 200 OK
        UI-->>DH: Thông báo: "Đã gửi yêu cầu chỉnh sửa kèm góp ý về cho Giảng viên!"
        API-->>GV: Gửi thông báo cho Giảng viên mở lại câu hỏi để sửa và gửi lại
    else Trưởng Bộ Môn từ chối loại hẳn (Reject)
        DH->>UI: Bấm "Từ chối" & nhập lý do (review_notes)
        UI->>API: POST /api/v1/questions/{id}/review-decision (decision='REJECTED', reviewNotes)
        API->>DB: UPDATE questions SET approval_status='REJECTED', review_notes=reviewNotes
        DB-->>API: Ghi nhận trạng thái loại hẳn khỏi ngân hàng đề
        API-->>UI: HTTP 200 OK
        UI-->>DH: Thông báo: "Đã loại hẳn câu hỏi khỏi danh sách đề!"
    end
```

#### <a id="phan-654"></a>6.5.4. Sơ Đồ Tuần Tự MF-04: Thi Thật Phòng Lab Desktop Kiosk, Công Bố Điểm & Phúc Khảo 5 Bước (Lab Exam Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor DH as Trưởng Bộ Môn (Department Head)
    actor EO as Cán bộ Khảo thí (Examination Officer)
    actor PR as Cán bộ Coi thi (Proctor)
    actor GV as Giảng viên (Giám khảo / Hậu kiểm)
    actor SV as Thí sinh (Laptop BYOD Kiosk)
    participant Kiosk as oral-exam-desktop-kiosk (Windows x64)
    participant Cloud as Cloudflare R2 Private Bucket
    participant API as Backend Exam API (.NET 8)
    participant DB as CSDL PostgreSQL 16 (52 Bảng 3NF)
    participant Worker as OfficialExamGradingWorker (x12)
    participant AuditUI as Lecturer Audit & EO Console
    participant Portal as Student Portal (Web SPA)

    Note over DH,DB: PHA 0: BLUEPRINT 2 TẦNG, EXAM SET BANK & THIẾT LẬP KỲ/CA (STRICT GATE Q7)
    DH->>API: Tạo Blueprint 2 tầng (7 Archetypes, 2-Tier Clock), duyệt ExamSetBank (HANDED_OVER) & Follow-up (1-5 câu)
    EO->>API: POST /api/v1/official-exams/sessions/batch (Kỳ thi FE/RE) & Import DSSV (official_exam_candidates)
    EO->>API: Tạo Ca K phòng (max_seats=24, Strict Gate Q7, ShiftMutationGuard), chọn đề Bank & auto-allocate cân bằng ca cuối
    API->>DB: INSERT official_exam_sessions, candidates, shifts, session_sets, tickets (uq_tickets_shift_session_set)
    DB-->>API: Khởi tạo kỳ/ca thi & phân bổ bộ đề không trùng thành công
    API-->>EO: HTTP 201 Created

    Note over PR,Kiosk: PHA 1: ĐIỂM DANH STT, KHÓA THIẾT BỊ BYOD, MIC-CHECK 30S & PRE-CACHE R2
    PR->>API: Điểm danh thí sinh theo STT (SeatNumber 1..max_seats, chuẩn 24) & đối chiếu thẻ SV/CCCD
    EO->>API: Mở xuất bản đề ca thi (POST /publish-exam -> is_exam_published = true)
    SV->>Kiosk: Đăng nhập MSSV trên laptop BYOD (Web OfficialExamPage.tsx dùng dự phòng/kiểm thử)
    Kiosk->>API: Gửi X-Device-Id + X-Kiosk-Session-Token (khóa 1 máy + 1 phiên; trả 409 DEVICE_MISMATCH nếu máy khác; ip_address chỉ ghi kiểm toán)
    Kiosk->>Kiosk: Lockdown cấp ứng dụng (Oes.WindowsAgent: blur > 3 -> LOCKED, đa màn hình/VM/remote)
    Kiosk->>Cloud: Mic-Check 30s (>= 60dB) & Pre-Cache Private Audio đề qua Presigned GET URL 5m (mã hóa AES-256-GCM trong LocalJournal)

    Note over EO,Kiosk: PHA 2: THI ĐA ĐỊNH DẠNG (7 ARCHETYPES), ĐỒNG HỒ 2 TẦNG & NIÊM PHONG AUDIO R2
    EO->>API: Phát lệnh mở ca thi đồng bộ toàn phòng thi
    API->>Kiosk: Mở Section 1 (ticket_section_states carry-over=0) & Slot (ticket_slot_states nếu bật strict slot timer)
    loop Cho từng Section & Slot (7 QuestionArchetype)
        Kiosk->>Kiosk: Phát đề (Audio Prompt giới hạn max_audio_replays / Text / Roleplay) & chạy Đồng hồ 2 tầng (+5s grace)
        alt Câu nói (Oral / Cloze / Reproduction / Roleplay / Audio Prompt)
            SV->>Kiosk: Phát biểu qua micro (VoiceOnly hoặc VoiceWithTranscriptEdit 10-300s) + Follow-up ngữ cảnh 1-5 câu nếu bật
            Kiosk->>Cloud: Upload trực tiếp STT_MSSV.webm + SHA-256 lên R2 private bucket qua Presigned PUT URL
            Kiosk->>API: Gửi metadata âm thanh (audio_object_key) & SHA-256 niêm phong câu hỏi
        else Câu viết (TEXT_WRITING)
            SV->>Kiosk: Soạn bài viết (Auto-Save 3s cục bộ + 45-60s PUT /draft với Optimistic Lock draft_version)
        end
        API->>DB: Ghi nhận bài làm & cập nhật ticket_section_states / ticket_slot_states
    end

    Note over SV,Kiosk: PHA 3: PERSIST-FIRST (<100ms), XÓA LOCAL JOURNAL & KIOSK KHÓA AN TOÀN
    SV->>Kiosk: Bấm nút xác nhận nộp toàn bài (hoặc hết giờ Section cuối tự thu bài)
    Kiosk->>API: POST /api/v1/official-exams/submissions (Hoàn tất bài thi)
    Note over API,DB: Persist-First Ingestion (< 100ms)
    API->>DB: INSERT exam_question_submissions & UPDATE student_exam_tickets SET status='SUBMITTED'
    API-->>Kiosk: HTTP 202 Accepted
    Kiosk->>Kiosk: Xóa sạch LocalJournal cục bộ & Khóa màn hình Kiosk (0% hiện điểm tại chỗ, 0% khiếu nại tại chỗ)
    SV->>Kiosk: Ký biên bản giấy tại bàn giám thị và trật tự rời phòng thi

    API->>Worker: Enqueue vào BoundedChannel 1,000 slots RAM (FullMode.Wait)
    Worker->>Worker: Whisper STT (câu nói) + Gemini 1.5 Pro chấm Rubric 10.0, tính conf & is_suspicious (Polly 2-4-8s, DLQ 5m)
    Worker->>DB: UPDATE student_exam_tickets SET status='AI_GRADED', ai_score=score, ai_confidence_score=conf, is_suspicious=suspicious

    Note over GV,AuditUI: PHA 4: CỔNG HẬU KIỂM GIÁM KHẢO & PHÂN LOẠI BÀI NGHI NGỜ (AI DOUBT GUARD)
    GV->>AuditUI: Đăng nhập Cổng Hậu kiểm, chọn ca thi cần thẩm định
    AuditUI->>API: GET /api/v1/audit/submissions?shiftId={shiftId}
    API->>DB: Truy vấn dữ liệu ca thi
    DB-->>API: Danh sách bài thi kèm chỉ số AI chấm
    API-->>AuditUI: Phân loại Nhóm 1 (is_suspicious==true, conf < 0.70 hoặc fail) & Nhóm 2 (Tin cậy cao)

    loop Giám khảo thẩm định các bài trong ca thi
        GV->>AuditUI: Nghe lại STT_MSSV.webm qua Presigned GET URL 5m trên Waveform Player (1.0x-1.5x) / Đọc bài viết
        alt Giám khảo giữ nguyên điểm AI
            GV->>AuditUI: Xác nhận điểm đề xuất
        else Giám khảo điều chỉnh điểm tiêu chí
            GV->>AuditUI: Điều chỉnh điểm & Bắt buộc nhập lý do giải trình (override_reason)
        end
        AuditUI->>API: POST /api/v1/exam-audit/save-audit (status='AUDITED')
    end

    Note over EO,Portal: PHA 5: KHẢO THÍ CÔNG BỐ ĐIỂM (PUBLISH), ONE-WAY LOCK, BÁO CÁO PKI & PHÚC KHẢO 5 BƯỚC
    EO->>AuditUI: Khi 100% thí sinh đã có điểm, bấm nút "Công Bố Điểm" (Publish Grades)
    AuditUI->>API: POST /api/v1/official-exams/shifts/{shiftId}/publish-grades
    Note over API: Kiểm tra 100% sinh viên ca thi đã có điểm hoàn chỉnh (HTTP 422 nếu thiếu)
    API->>DB: BEGIN TRANSACTION -> UPDATE tickets/session (PUBLISHED -> LOCKED, is_locked=true) & INSERT audit_logs -> COMMIT
    Note over API,DB: OneWayLockInterceptor kích hoạt vĩnh viễn (HTTP 403 Forbidden; chỉ mở ngoại lệ cho Phúc khảo 5 bước)

    par Xuất bảng điểm pháp lý cho Phòng Khảo thí
        API->>AuditUI: Xuất file bảng điểm Excel (.xlsx) chuẩn FPT & PDF ký số PKI
        AuditUI-->>EO: Lưu trữ hồ sơ khảo thí chính thức
    and Sinh viên xem điểm trên Student Portal
        SV->>Portal: Đăng nhập Student Portal xem bảng điểm chính thức do Khảo thí công bố
        Portal->>API: GET /api/v1/student/official-exams/{ticketId}/grade
        API-->>Portal: Bảng điểm chính thức: Tổng điểm, điểm chi tiết rubric, nhận xét
        Portal-->>SV: Hiển thị bảng điểm chính thức
        alt Sinh viên chấp nhận điểm
            SV->>Portal: Bấm nút "Xác Nhận Nhận Điểm"
            Portal->>API: POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade
            API->>DB: UPDATE student_exam_tickets SET student_acknowledgement_status='ACKNOWLEDGED'
        else Sinh viên nộp Phúc khảo 5 Bước (trong hạn 3 ngày - R7)
            SV->>Portal: Nộp đơn phúc khảo kèm lý do
            Portal->>API: POST /api/v1/student/appeals (TicketId, Reason)
            API->>DB: INSERT INTO appeal_requests (status='SUBMITTED_TO_EXAM_OFFICE')
            API-->>Portal: HTTP 201 Created
            Note over EO,DH: BƯỚC 2: THÔNG BÁO IN-APP GỬI ĐỒNG THỜI KHẢO THÍ & TRƯỞNG BỘ MÔN; KHẢO THÍ THẨM TRA
            Note over EO,GV: BƯỚC 3: KHẢO THÍ PHÂN CÔNG GV CHẤM LẠI ĐỘC LẬP (<= 24 BÀI/GV, LOẠI TRỪ GIÁM KHẢO ĐẦU)
            EO->>API: GET /api/v1/examination-officer/appeals/propose-allocation & POST .../assign-lecturer (/batch-assign)
            API->>DB: UPDATE appeal_requests SET assigned_lecturer_id=assigned_lecturer_id, status='ASSIGNED_TO_LECTURER'
            Note over GV,API: BƯỚC 4: GIẢNG VIÊN CHẤM LẠI ĐỘC LẬP TRÊN EVIDENCE PANEL
            GV->>API: PUT /api/v1/lecturer/appeals/{id}/regrade (ProposedScore, ReviewNotes)
            API->>DB: UPDATE appeal_requests SET status='REGRADED_BY_LECTURER'
            Note over EO,DB: BƯỚC 5: KHẢO THÍ PHÊ DUYỆT QUYẾT ĐỊNH CUỐI CÙNG & MỞ NGOẠI LỆ ONE-WAY LOCK
            EO->>API: POST /api/v1/examination-officer/appeals/{id}/decision (APPROVED | REJECTED)
            API->>DB: UPDATE appeal_requests & Cập nhật điểm chính thức vào vé thi (Khóa lại One-Way Lock)
        end
    end
```

### <a id="phan-66"></a>6.6. Xử Lý 4 Cạnh Biên Nghiệp Vụ Đặc Thù (Edge-Cases Resolution)

Để bảo đảm tính ổn định tuyệt đối của hệ thống trong môi trường thi thật và thi thử, 4 cạnh biên nghiệp vụ sau đã được thiết kế và giải quyết triệt để:

1. **[Session Resumption, AES-256-GCM LocalJournal & Writing Auto-Save 2 Tầng] Phục hồi phiên thi khi rớt mạng / sập nguồn laptop BYOD (MF-04 `v4.1`):**
   - **Giải pháp:** `oral-exam-desktop-kiosk` mã hóa nhật ký cục bộ **`AES-256-GCM` (`LocalJournal`)** cho bản ghi âm, file nghe Pre-Cache từ R2 và bản nháp viết (auto-save cục bộ mỗi `3s` + đồng bộ DB mỗi `45–60s` với Optimistic Lock `draft_version`), kết hợp **Checkpoint / Heartbeat** trên `ticket_section_states` & `ticket_slot_states`. Khi có mạng trở lại, Kiosk kích hoạt **Fast-Forward 2 tầng (`Section` $\to$ `Slot`)** khớp chính xác mốc thời gian server mà không mất câu đã làm; ngay sau `SUBMITTED` (`< 100ms`, `HTTP 202`), `LocalJournal` bị xóa sạch.

2. **[R2 Private Direct Upload & Pre-Cache] Giải quyết nút thắt cổ chai băng thông khi thi đồng loạt (MF-04 `v4.1`):**
   - **Giải pháp:** Kiến trúc **Presigned URL 2 chiều** trên Cloudflare R2 Private Bucket (tuyệt đối không dùng `audio_url` công khai): Kiosk Pre-Cache audio đề trước giờ mở ca qua Presigned GET URL (`TTL = 5 phút`) để chống rớt mạng giữa giờ, và upload trực tiếp tệp âm thanh bất biến `STT_MSSV.webm` qua Presigned PUT URL kèm mã băm `SHA-256` (lưu `audio_object_key`), giảm 99% tải băng thông cho máy chủ `.NET 8`.

3. **[BYOD Device Swap & Fast-Forward 2 Tầng] Xử lý đổi laptop cá nhân do hỏng phần cứng / lỗi Micro giữa ca (MF-04 `v4.1`):**
   - **Giải pháp:** Khi laptop BYOD của thí sinh không vượt qua Mic-Check (`< 60dB`) hoặc sập nguồn giữa giờ, thí sinh báo Giám thị lập biên bản và báo Cán bộ Khảo thí. Duy nhất **Cán bộ Khảo thí (`examination_officer`)** gọi `POST /api/v1/official-exams/tickets/{ticketId}/unlock-device` để giải phóng `device_id` + `kiosk_session_token_hash` (Giám thị tuyệt đối không có quyền). Thí sinh đăng nhập trên máy dự phòng để gắn `X-Device-Id` mới và hệ thống tự động **Fast-Forward 2 tầng (`Section` $\to$ `Slot`)** đưa về đúng phần/câu đang thi mà không mất bài đã nộp.

4. **[Token Rotation, Cookie Session & Instant Revocation] Quản lý phiên kéo dài & thu hồi tức thì (`Dual Auth`):**
   - **Giải pháp:** Kết hợp **HttpOnly cookie `oes_refresh_session`** (khôi phục phiên liền mạch khi mở tab mới) với cơ chế **Silent Refresh Token** có khóa tương tranh xoay vòng (`BeginRefreshTokenLockScopeAsync`) chống race-condition khi nhiều request hết hạn cùng lúc; đồng thời kiểm tra `users.auth_version` để thu hồi tức thì mọi JWT/Refresh Token cũ ngay khi tài khoản bị khóa, đổi mật khẩu hoặc thay đổi vai trò RBAC.

### <a id="phan-67"></a>6.7. Luồng Nghiệp Vụ Bổ Trợ: Phân Cấp Học Thuật 4 Tầng, Advisory Lock Sĩ Số & Enrollment Gate (R5)

Để quản lý đào tạo chặt chẽ theo chuẩn phân cấp của Đại học FPT TP.HCM, hệ thống thiết lập chuỗi phân cấp học thuật 4 tầng gắn kết trực tiếp vào **dòng chảy dữ liệu học thuật xuyên suốt toàn hệ thống**:
> `Học kỳ → Môn học / Course Offering → Trưởng bộ môn → Giảng viên → CLO → Câu hỏi APPROVED → Lớp → Sinh viên → Luyện tập / Thi thử / Kiểm tra trên lớp / Thi chính thức → Bài nộp → Chấm điểm → Hậu kiểm → Công bố / Lịch sử`

```mermaid
flowchart TD
    subgraph T1 ["Tầng 1: Quản Trị Viên (Admin)"]
        A["Admin"] -->|1. Tạo/sửa học kỳ (không xóa)| B["Bảng semesters"]
        A -->|2. Tạo môn học / Course Offering & max_mock_exams_per_day| C["Bảng courses & course_offerings"]
        A -->|3. Gán Trưởng Bộ Môn| D["courses.department_head_user_id"]
    end

    subgraph T2 ["Tầng 2: Trưởng Bộ Môn (Department Head)"]
        DH["Trưởng Bộ Môn"] -->|4. Phân công giảng dạy N-N| E["Bảng course_lecturers"]
        DH -->|5. CRUD CLO 3NF (HTTP 409 nếu đang tham chiếu)| F["Bảng course_clos"]
        DH -->|6. Ban hành cấu trúc đề & Follow-up MF-04| G["Bảng exam_structures"]
    end

    subgraph T3 ["Tầng 3: Giảng Viên (Lecturer)"]
        L["Giảng Viên được phân công"] -->|7. Tạo Lớp học phần (Class.LecturerId)| H["Bảng classes"]
        H -->|Sinh join_code & join_password_hash| I["Mật khẩu & Mã lớp"]
        L -->|8. Thêm SV trực tiếp / Reset mật khẩu lớp & Mở ca MF-05| J["Bảng class_enrollments (status = enrolled)"]
    end

    subgraph T4 ["Tầng 4: Sinh Viên (Student)"]
        S["Sinh Viên"] -->|9. classes/join (PostgreSQL Advisory Lock theo classId)| J
        J -->|10. StudentCourseAccess Gate (HTTP 403 nếu không hợp lệ)| K["Mở quyền vào MF-01, MF-02 & Ca thi lớp MF-05"]
    end

    T1 --> T2
    T2 --> T3
    T3 --> T4
```

#### Quy tắc nghiệp vụ Phân cấp học thuật, Khóa sĩ số & Cổng ghi danh (R5):
1. **Admin (Tầng 1):** Tạo và cập nhật học kỳ (`semesters` — không cho phép xóa), tạo môn học (`courses` / `course_offerings`), cấu hình hạn ngạch thi thử theo môn (`max_mock_exams_per_day`) và chỉ định Trưởng Bộ Môn chịu trách nhiệm chuyên môn qua cột `courses.department_head_user_id` *(đồng thời code hiện tại cũng mở quyền cho `admin` quản lý CRUD `course_clos`)*.
2. **Trưởng Bộ Môn (Tầng 2):** Phân công một hoặc nhiều Giảng viên phụ trách giảng dạy môn học qua bảng trung gian 3NF `course_lecturers`, quản lý chuẩn đầu ra `course_clos` (`clo_code`, `description`, `bloom_level`, `order_index`, `is_active` — **chặn xóa `HTTP 409 Conflict` khi đã được câu hỏi hoặc cấu trúc đề tham chiếu**, chỉ chuyển `is_active = false`) và ban hành cấu trúc đề `exam_structures`.
3. **Giảng Viên (Tầng 3):** Chỉ Giảng viên được phân công trong `course_lecturers` mới được tạo Lớp học (`classes`) của môn đó (`Class.LecturerId`), sinh/reset `join_code` & `join_password_hash`, thêm/xóa sinh viên và độc quyền điều khiển các ca thi trong lớp `MF-05` của lớp mình phụ trách.
4. **Ghi Danh Lớp Đồng Nhất, Xử Lý Đủ 6 Ca Biên & Enrollment Gate (Tầng 4):** Cả hai con đường **Giảng viên thêm sinh viên trực tiếp** và **Sinh viên tự tham gia bằng mật khẩu (`POST /api/v1/classes/join`)** đều ghi **cùng một dạng bản ghi chuẩn vào `class_enrollments`**. Backend xử lý đầy đủ toàn bộ các trường hợp biên: **lớp đầy sĩ số, mật khẩu sai hoặc mật khẩu cũ sau khi Giảng viên reset, sinh viên tham gia lại (re-join), sinh viên đã bị loại khỏi lớp, lớp hoặc môn học/offering ngừng hoạt động (`is_active = false`), và tranh chấp chỗ trống cuối cùng** (bằng **PostgreSQL transaction-scoped advisory lock theo `classId`**). Chỉ sinh viên có quyền học hợp lệ (`enrolled` vào lớp active thuộc môn/offering active) mới vượt qua **`StudentCourseAccess` Enrollment Gate** để vào `MF-01` và `MF-02` (ngược lại trả `HTTP 403 Forbidden`).

### <a id="phan-68"></a>6.8. Luồng Nghiệp Vụ MF-05: Ca Thi Trong Lớp Theo CLO/Độ Khó, Tự Bốc Chống Trùng, TOTP 5 Phút & Chốt Điểm `FINALIZED` (R6)

Bên cạnh kỳ thi tập trung phòng Lab (`MF-04` do Cán bộ Khảo thí chủ trì), hệ thống hỗ trợ Giảng viên tổ chức các ca thi vấn đáp trực tiếp trên lớp học phần phục vụ đánh giá quá trình (Progress Test / Assignment / Quiz vấn đáp lấy điểm thành phần).

#### 1. Quyền Sở Hữu Độc Quyền & Cấu Hình Ca Thi Theo CLO / Độ Khó (`ALL_COURSE_BANK` | `SELECTED_CLOS`):
1. **Quyền sở hữu ca thi nghiêm ngặt (`Class.LecturerId`):** Chỉ **Giảng viên trực tiếp phụ trách lớp học đó (`Class.LecturerId`)** mới có quyền tạo, kích hoạt, đóng ca, xem mã TOTP/danh sách bài nộp, hậu kiểm sửa điểm và bấm chốt điểm ca thi của lớp mình (hệ thống **bỏ hoàn toàn fallback cho giảng viên cùng môn nhưng khác lớp**, trả `HTTP 403 Forbidden` nếu vi phạm).
2. **Thông tin định danh & Quy mô câu hỏi:**
   - `shift_name` (`VARCHAR(150)`, bắt buộc) và `description` (`TEXT`, tùy chọn) định danh bài kiểm tra theo tuần/chuyên đề.
   - `total_questions_per_student`: bắt buộc từ **`1` đến `10` câu hỏi chính / sinh viên**.
   - `selected_difficulties`: Giảng viên chọn một hoặc nhiều mức độ khó từ tập **`easy | medium | hard`** (Dễ / Trung bình / Khó).
3. **Nguồn câu hỏi tạo ca mới (`question_pool_mode`, bỏ chọn câu lẻ trên UI mới):**
   - Thay thế chế độ chọn từng câu hỏi lẻ (`SELECTED_POOL` / `selectedQuestionIds`) trên biểu mẫu tạo ca mới bằng 2 chế độ chuẩn hóa học thuật *(đã đồng bộ triển khai trên cả Backend & Frontend; các ca thi cũ `SELECTED_POOL` tiếp tục đọc và vận hành tương thích ngược)*:
     - **`ALL_COURSE_BANK`**: Lấy từ toàn bộ ngân hàng `practice_questions` (`approval_status = 'APPROVED'` và `is_active = true`) của môn học khớp với các mức độ trong `selected_difficulties`.
     - **`SELECTED_CLOS`**: Giảng viên chọn một hoặc nhiều chuẩn đầu ra CLO đang active của môn học (`selected_clo_ids`), đi kèm API thống kê trực quan số câu khả dụng theo từng CLO & mức độ `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId=...`.
   - **Chốt chặn thẩm định nguồn câu hỏi (`HTTP 422 Unprocessable Entity`):** Hệ thống chặn cứng `HTTP 422` nếu `selected_clo_ids.Count > total_questions_per_student` (để bảo đảm mỗi sinh viên nhận ít nhất 1 câu hỏi cho mỗi CLO được kiểm tra) hoặc nếu ngân hàng thiếu câu hỏi ở bất kỳ CLO/mức độ nào đã chọn (trả thông báo chỉ rõ chính xác CLO/mức độ đang thiếu, **tuyệt đối không tự động bù câu hỏi ngoài CLO hoặc ngoài mức độ đã chọn**). Các ca thi lịch sử cũ đã lưu `SELECTED_POOL` bắt buộc tiếp tục đọc và vận hành tương thích ngược an toàn.
4. **Cấu hình Câu hỏi phụ & Cơ chế Bù Điểm (`has_follow_up` & `ComputeEffectiveQuestionScore`):**
   - Giảng viên phụ trách lớp toàn quyền bật/tắt `has_follow_up` (`true` / `false`) và chọn `max_follow_up_questions` từ **`1` đến `5` câu** (mặc định **`2` câu** khi bật; `0` khi tắt).
   - Câu hỏi phụ được sinh theo ngữ cảnh câu trả lời chính của sinh viên (tích hợp cổng chống từ chối trả lời hoặc đọc vẹt lặp lại đề bài). Khi sinh viên trả lời câu hỏi phụ, điểm câu hỏi được tính bù điểm theo công thức **`ComputeEffectiveQuestionScore` ($\ge$ điểm câu chính)**; nếu sinh viên bấm **Bỏ qua**, hệ thống giữ nguyên điểm câu chính. Toàn bộ luồng áp dụng **Zero-R2** (không lưu file âm thanh lên Cloudflare R2).

#### 2. Mật Khẩu Xoay Vòng TOTP 5 Phút & Phân Bổ Đề Cố Định Chống Trùng (Anti-Collision):
- **TOTP 6 ký tự xoay vòng 300s + Grace Period 30–60s:** Mã OTP tự động xoay vòng mỗi **5 phút (300 giây)** kèm khoảng ân hạn `grace_until` **30–60 giây** lưu chuẩn 3NF trong bảng `in_class_shift_passwords` (tuyệt đối cấm lưu RAM tạm `[NotMapped]`), hiển thị trên máy chiếu lớp học cho sinh viên tại phòng nhập vào ca.
- **Anti-Collision cân bằng CLO & Độ khó (`POST /api/v1/student/in-class-shifts/{id}/join`):** Khi sinh viên đã ghi danh lớp nhập OTP hợp lệ, hệ thống phân bổ cố định bộ $N$ câu hỏi cân bằng đều giữa các CLO mục tiêu và các mức độ khó đã chọn, ưu tiên các câu có tần suất xuất hiện thấp nhất trong ca thi (bốc 2 pha nhẹ RAM), rồi lưu cố định vào `in_class_shift_participants.assigned_question_ids`. Khi sinh viên tải lại trang (refresh) hoặc vào lại phiên đang dở (resume), hệ thống giữ nguyên 100% bộ câu hỏi đã cấp. Vòng đời người tham gia (`in_class_shift_participants.status`) tuân thủ tập trạng thái: **`'JOINED' | 'IN_PROGRESS' | 'SUBMITTED' | 'GRADED' | 'FINALIZED' | 'ABSENT'`**.

#### 3. Chấm Song Song Đa Luồng (`x12`), Ẩn Điểm Sinh Viên Trước Khi Chốt & Finalize One-Way Lock:
- **Persist-First Ingestion (`< 100ms`):** Bài nộp của sinh viên được ghi ngay vào `in_class_exam_submissions` ở trạng thái `SUBMITTED` trong `< 100ms` (`HTTP 202 Accepted`) và đẩy vào `BoundedChannel<GradingTask>` (`InClassGrading`, 1,000 slots RAM, `BoundedChannelFullMode.Wait`). Tiến trình `InClassShiftAutoCloseWorker` tự động đóng nhận bài khi ca thi hết thời lượng mở.
- **Chấm song song `x12` & Hiển thị Real-time Dành Riêng Cho Giảng Viên:** `GradingQueueWorker` (`MaxDegreeOfParallelism = 12`) chấm song song bằng Gemini 1.5 Flash CoT (Polly Retry `2s-4s-8s` $\to$ DLQ 5m), cập nhật trạng thái `AI_GRADED` và đẩy tiến độ chấm cùng điểm số chi tiết theo thời gian thực qua **`InClassShiftHub` (`/hubs/in-class-shift`)** về Dashboard của **Giảng viên đứng lớp** để theo dõi và hậu kiểm điều chỉnh điểm (`AUDITED`).
- **Quy tắc Ẩn Điểm Sinh Viên Trước Khi Chốt Sổ (`FINALIZED` Gate):** Trong suốt thời gian làm bài và trước khi ca thi được chốt sổ (`OPEN` / `CLOSED`), **Sinh viên chỉ nhìn thấy trạng thái tiến trình (`đã nộp` / `đang chấm` / `đã chấm`) cùng câu hỏi phụ (nếu có), tuyệt đối chưa xem được con số điểm hay nhận xét chấm điểm**. Chỉ sau khi Giảng viên phụ trách lớp hoàn tất rà soát và bấm **"Chốt Bảng Điểm Ca Thi"** (`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` $\to$ chuyển trạng thái ca & người tham gia sang **`FINALIZED`**, bật **`is_locked = true`** kích hoạt `OneWayLockInterceptor` chặn sửa/xóa `HTTP 403`), hệ thống mới chính thức mở quyền hiển thị con số điểm và nhận xét chi tiết cho Sinh viên.

#### 4. Bộ 3 Sơ Đồ Kiến Trúc Hoàn Chỉnh Cho MF-05

##### Sơ Đồ 1: Lưu Đồ Thuật Toán Toàn Diện MF-05 (Algorithmic Flowchart)

```mermaid
flowchart TD
    subgraph Phase1_Config ["Pha 1: Giảng Viên Đứng Lớp (Class.LecturerId) Cấu Hình Ca Thi"]
        direction TB
        C0{"Kiểm tra quyền sở hữu:<br>User == Class.LecturerId?"}
        C0_Deny["Chặn HTTP 403 Forbidden<br>(Bỏ fallback GV cùng môn khác lớp)"]
        C1["Nhập shift_name (VARCHAR 150), description,<br>total_questions_per_student N (1..10) & selected_difficulties (easy|medium|hard)"]
        C2{"Chọn Nguồn Câu Hỏi<br>(question_pool_mode)?"}
        C2A["ALL_COURSE_BANK:<br>Toàn bộ practice_questions APPROVED + is_active khớp độ khó"]
        C2B["SELECTED_CLOS:<br>Chọn selected_clo_ids active (kèm GET .../pool-stats?classId=...)"]
        C_Val{"Kiểm tra kho đề:<br>selected_clo_ids.Count &le; N VÀ đủ câu mỗi CLO/độ khó?"}
        C_422["Chặn HTTP 422 Unprocessable Entity<br>(Báo rõ CLO/mức thiếu, cấm tự bù câu ngoài phạm vi)"]
        C4{"Cấu hình Follow-up<br>(has_follow_up)?"}
        C4_Yes["Bật has_follow_up = true<br>max_follow_up_questions (1..5, mặc định 2)"]
        C4_No["Tắt has_follow_up = false<br>(max_follow_up_questions = 0)"]
        C5["Lưu in_class_exam_shifts (DRAFT -> OPEN; giữ đọc tương thích SELECTED_POOL cho ca cũ)"]

        C0 -->|Sai GV| C0_Deny
        C0 -->|Đúng Class.LecturerId| C1 --> C2
        C2 -->|ALL_COURSE_BANK| C2A --> C_Val
        C2 -->|SELECTED_CLOS| C2B --> C_Val
        C_Val -->|Vi phạm / Thiếu câu| C_422
        C_Val -->|Đủ câu hợp lệ| C4
        C4 -->|Có Follow-up| C4_Yes --> C5
        C4 -->|Không Follow-up| C4_No --> C5
    end

    subgraph Phase2_Join ["Pha 2: Mật Khẩu TOTP 5 Phút & Phân Bổ Đề Cố Định Anti-Collision"]
        direction TB
        T1["TotpPasswordEngine sinh OTP 6 ký tự xoay vòng 300s"]
        T2["Lưu in_class_shift_passwords 3NF (valid_from, valid_to 5p, grace_until +30..60s)"]
        T3["Chiếu OTP lên máy chiếu -> SV đã enrolled lớp gửi POST /in-class-shifts/{id}/join"]
        T5{"Kiểm tra enrollment & OTP trong cửa sổ hiệu lực / grace?"}
        T5_Fail["Từ chối truy cập (HTTP 400 / 403)"]
        T6["Anti-Collision: Bốc cố định N câu cân bằng CLO & độ khó, ưu tiên tần suất thấp nhất"]
        T7["Lưu assigned_question_ids vào in_class_shift_participants (status = JOINED -> IN_PROGRESS; giữ nguyên khi resume)"]

        T1 --> T2 --> T3 --> T5
        T5 -->|Không hợp lệ| T5_Fail
        T5 -->|Hợp lệ| T6 --> T7
    end

    subgraph Phase3_Exam ["Pha 3: Làm Bài Bù Điểm Follow-up, Chấm Song Song x12 & Ẩn Điểm SV Trước Khi Chốt"]
        direction TB
        E1["SV trả lời câu chính (Micro / Web Speech STT, Zero-R2)"]
        E2{"Ca bật has_follow_up & Ngữ cảnh cần đào sâu?"}
        E2_Yes["Sinh câu phụ ngữ cảnh (cổng chống từ chối/đọc vẹt) -> Hiển thị cho SV khi đang làm bài"]
        E2_Choice{"SV trả lời hay Bỏ qua câu phụ?"}
        E2_Ans["Trả lời câu phụ -> Bù điểm theo ComputeEffectiveQuestionScore (&ge; câu chính)"]
        E2_Skip["Bấm Bỏ qua -> Giữ nguyên điểm câu chính"]
        E3["Persist-First &lt; 100ms lưu in_class_exam_submissions (SUBMITTED, HTTP 202)"]
        E4["BoundedChannel (1,000 slots) -> GradingQueueWorker song song (MaxDegreeOfParallelism = 12)"]
        E5["Gemini 1.5 Flash chấm Barem 10.0 (Polly 2-4-8s -> DLQ 5m) -> Cập nhật AI_GRADED"]
        E6["Đẩy điểm real-time qua /hubs/in-class-shift CHỈ CHO DASHBOARD GIẢNG VIÊN<br>(SV chỉ thấy 'đã nộp / đang chấm / đã chấm' + câu phụ, ẩn con số điểm & nhận xét!)"]

        E1 --> E2
        E2 -->|Có câu phụ| E2_Yes --> E2_Choice
        E2_Choice -->|Trả lời| E2_Ans --> E3
        E2_Choice -->|Bỏ qua| E2_Skip --> E3
        E2 -->|Không có câu phụ| E3
        E3 --> E4 --> E5 --> E6
    end

    subgraph Phase4_Audit ["Pha 4: Giảng Viên Hậu Kiểm & Chốt Điểm FINALIZED Mở Hiển Thị Cho Sinh Viên"]
        direction TB
        A1["GV theo dõi real-time trên Dashboard (InClassShiftAutoCloseWorker tự đóng ca khi hết giờ)"]
        A2{"GV có điều chỉnh điểm?"}
        A2_Yes["GV nhập final_score kèm lecturer_comment (status = AUDITED)"]
        A2_No["Giữ nguyên điểm AI tính toán"]
        A3["GV bấm Chốt Bảng Điểm (POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades)"]
        A4["Cập nhật ca & participants -> FINALIZED, is_locked = true (One-Way Lock chặn HTTP 403)"]
        A5["MỞ HIỂN THỊ ĐIỂM & NHẬN XÉT CHÍNH THỨC TRÊN CỔNG SINH VIÊN"]

        A1 --> A2
        A2 -->|Có điều chỉnh| A2_Yes --> A3
        A2 -->|Giữ nguyên| A2_No --> A3
        A3 --> A4 --> A5
    end

    Phase1_Config --> Phase2_Join
    Phase2_Join --> Phase3_Exam
    Phase3_Exam --> Phase4_Audit
```

##### Sơ Đồ 2: Sơ Đồ Tuần Tự Tương Tác Giữa Các Tác Nhân & Hệ Thống (Sequence Diagram)

```mermaid
sequenceDiagram
    autonumber
    actor L as Giảng Viên Đứng Lớp (Class.LecturerId)
    actor S as Sinh Viên Đã Ghi Danh (Student)
    participant Web as React 19 Web SPA
    participant API as InClassShiftsController (.NET 8)
    participant TOTP as TotpPasswordEngine
    participant DB as PostgreSQL 16 (52 Bảng 3NF)
    participant CH as BoundedChannel (1000 slots)
    participant W as GradingQueueWorker (x12)
    participant Hub as InClassShiftHub (/hubs/in-class-shift)
    participant AI as Gemini 1.5 Flash API

    %% 1. Cấu hình & Khởi tạo ca thi
    Note over L,DB: 1. Giảng viên trực tiếp phụ trách lớp (Class.LecturerId) thống kê kho CLO & tạo ca thi
    L->>Web: Chọn lớp, xem thống kê câu hỏi theo CLO & độ khó
    Web->>API: GET /api/v1/lecturer/in-class-shifts/pool-stats?classId={classId}
    API->>DB: Đếm practice_questions (APPROVED, is_active) theo CLO & easy/medium/hard
    DB-->>API: Thống kê khả dụng theo từng CLO & mức độ
    API-->>Web: HTTP 200 OK (Pool Stats)
    L->>Web: Nhập shift_name, N (1..10), selected_difficulties, pool_mode (ALL_COURSE_BANK | SELECTED_CLOS), has_follow_up
    Web->>API: POST /api/v1/lecturer/in-class-shifts
    Note over API: Kiểm tra Class.LecturerId (HTTP 403) & selected_clo_ids.Count <= N + đủ câu (HTTP 422)
    API->>DB: INSERT in_class_exam_shifts (shift_name, pool_mode, selected_clo_ids, selected_difficulties, total_q, follow_up)
    API-->>Web: HTTP 201 Created

    %% 2. Mật khẩu TOTP xoay vòng
    Note over L,TOTP: 2. Kích hoạt ca thi & Mật khẩu TOTP xoay vòng 5 phút (300s + Grace 30-60s)
    loop Mỗi chu kỳ 5 phút (300s)
        TOTP->>DB: INSERT in_class_shift_passwords (valid_from, valid_to, grace_until +30..60s)
        TOTP-->>Web: Hiển thị OTP 6 ký tự trên màn hình máy chiếu của Giảng viên
    end

    %% 3. Sinh viên vào ca thi & Anti-Collision
    Note over S,DB: 3. Sinh viên nhập OTP & Nhận cố định N câu cân bằng CLO / độ khó (Anti-Collision)
    S->>Web: Nhập mã OTP hiển thị trên bảng
    Web->>API: POST /api/v1/student/in-class-shifts/{shiftId}/join
    API->>DB: Verify enrollment + OTP -> Phân bổ cố định assigned_question_ids (status = 'JOINED' -> 'IN_PROGRESS')
    API-->>Web: HTTP 200 OK (Danh sách N câu hỏi cố định, giữ nguyên khi refresh/resume)

    %% 4. Trả lời & Nộp bài
    Note over S,CH: 4. Trả lời câu chính + Follow-up bù điểm (Zero-R2) & Persist-First < 100ms
    S->>Web: Trả lời câu chính + câu phụ ngữ cảnh (hoặc bấm Bỏ qua giữ điểm chính)
    Web->>API: POST /api/v1/student/in-class-shifts/{shiftId}/submissions
    API->>DB: INSERT in_class_exam_submissions (status = 'SUBMITTED', Persist-First < 100ms)
    API->>CH: Đẩy GradingTask (InClassGrading) vào BoundedChannel (1,000 slots RAM)
    API-->>Web: HTTP 202 Accepted (SV chỉ thấy 'đã nộp / đang chấm' + câu phụ, CHƯA hiện điểm!)

    %% 5. Chấm song song & Đẩy tiến độ cho riêng Giảng viên
    Note over CH,Hub: 5. Hàng đợi chấm song song (x12) & Báo điểm thời gian thực cho RIÊNG Giảng viên
    CH->>W: Worker (1 trong 12 luồng) rút GradingTask
    W->>AI: Gọi Gemini 1.5 Flash chấm Rubric 10.0 + ComputeEffectiveQuestionScore (Polly 2-4-8s)
    AI-->>W: JSON Scorecard (criteria_scores, effective_score, ai_feedback)
    W->>DB: Cập nhật ai_score, ai_feedback, status = 'AI_GRADED' (participant -> 'GRADED')
    W->>Hub: Push điểm AI tới Lecturer; chỉ báo trạng thái 'đã chấm' (ẩn con số điểm) cho Student
    Hub-->>L: Giảng viên thấy điểm & transcript thời gian thực trên Dashboard
    Hub-->>S: Sinh viên thấy trạng thái 'đã chấm' (ẩn con số điểm & nhận xét trước khi chốt sổ!)

    %% 6. Giảng viên hậu kiểm & Chốt bảng điểm mở điểm cho SV
    Note over L,S: 6. Giảng viên hậu kiểm & Chốt sổ điểm (FINALIZED -> Mở điểm cho Sinh viên + One-Way Lock)
    opt Giảng viên điều chỉnh điểm hậu kiểm
        L->>Web: Nhập điểm điều chỉnh & nhận xét
        Web->>API: PUT /api/v1/lecturer/in-class-shifts/{shiftId}/submissions/{id}/grade
        API->>DB: Cập nhật final_score, lecturer_comment, status = 'AUDITED'
    end
    L->>Web: Bấm "Chốt Bảng Điểm Ca Thi" (Finalize Grades)
    Web->>API: POST /api/v1/lecturer/in-class-shifts/{shiftId}/finalize-grades
    API->>DB: UPDATE in_class_exam_shifts & participants (status = 'FINALIZED', is_locked = true)
    API->>Hub: Thông báo ca thi đã chốt điểm (FINALIZED)
    Hub-->>S: Mở khóa hiển thị con số điểm & nhận xét chính thức cho Sinh viên!
```

##### Sơ Đồ 3: Cỗ Máy Trạng Thái Vòng Đời Ca Thi, Người Tham Gia & Bài Nộp (State Machine Diagram)

```mermaid
stateDiagram-v2
    [*] --> InClassShiftLifecycle

    state InClassShiftLifecycle {
        [*] --> DRAFT : Class.LecturerId tạo ca (ALL_COURSE_BANK | SELECTED_CLOS, 1..10 câu, easy|medium|hard)
        DRAFT --> OPEN : Mở ca thi, kích hoạt TOTP 5 phút + Grace 30-60s (Ẩn con số điểm đối với SV)
        OPEN --> CLOSED : Giảng viên đóng ca hoặc InClassShiftAutoCloseWorker tự đóng khi hết giờ
        CLOSED --> FINALIZED : Giảng viên bấm finalize-grades (is_locked = true -> One-Way Lock HTTP 403 & Mở điểm cho SV)
        FINALIZED --> [*]
    }

    state InClassParticipantLifecycle {
        [*] --> JOINED : SV nhập đúng OTP, nhận cố định assigned_question_ids
        JOINED --> IN_PROGRESS : Làm bài (chỉ thấy câu hỏi phụ ngữ cảnh & tiến trình nộp/chấm)
        JOINED --> ABSENT : Kết thúc ca không nộp bài
        IN_PROGRESS --> SUBMITTED : Đã nộp (SV thấy trạng thái 'đã nộp / đang chấm', ẩn điểm)
        SUBMITTED --> GRADED : Worker x12 chấm xong (GV thấy điểm; SV chỉ thấy 'đã chấm', ẩn điểm)
        GRADED --> FINALIZED : GV chốt sổ finalize-grades -> SV xem được điểm & nhận xét
        FINALIZED --> [*]
        ABSENT --> [*]
    }

    state InClassSubmissionLifecycle {
        [*] --> SUBMITTED : Persist-First < 100ms, đẩy vào BoundedChannel (Zero-R2)
        SUBMITTED --> PENDING_RETRY : Lỗi AI sau 3 lần Polly Retry (2s-4s-8s)
        PENDING_RETRY --> SUBMITTED : OfficialExamDlqReplayWorker nạp lại task sau 5 phút
        SUBMITTED --> AI_GRADED : Worker x12 chấm xong (+ ComputeEffectiveQuestionScore), báo điểm cho GV (SV chỉ thấy 'đã chấm')
        AI_GRADED --> AUDITED : Giảng viên hậu kiểm điều chỉnh điểm & nhận xét trên Dashboard
        AI_GRADED --> LOCKED_FINALIZED : Giảng viên bấm finalize-grades (giữ nguyên điểm AI, mở điểm cho SV)
        AUDITED --> LOCKED_FINALIZED : Giảng viên bấm finalize-grades (lấy điểm hậu kiểm, mở điểm cho SV)
        LOCKED_FINALIZED --> [*]
    }
```

---

## <a id="phan-7"></a>🛡️ PHẦN 7: KIẾN TRÚC PHÒNG THỦ 4 TẦNG CHỊU TẢI & CHỐNG MẤT DỮ LIỆU (ZERO DATA LOSS)

### <a id="phan-71"></a>7.1. Sơ Đồ Cơ Chế Phòng Thủ 4 Tầng Liên Hoàn (Mermaid)

```mermaid
flowchart TD
    subgraph Defense_Tier1 ["TẦNG 1: PERSIST-FIRST INGESTION (< 100ms)"]
        direction TB
        Client_Req["Request Nộp Bài (MF-01 / MF-02 / MF-04 / MF-05)<br>• Transcript / Writing / Audio R2 Private Key (MF-04)"]
        API_Gate["33 v1 REST API Controllers (.NET 8 Web API)<br>• Nhận Payload, kiểm tra Model State & Quyền RBAC"]
        DB_Persist["Ghi Ngay Vào PostgreSQL 16 Dưới 100ms (Persist First)<br>• MF-04 / MF-05: Lưu submissions với status = 'SUBMITTED'<br>• MF-01 / MF-02: Lưu answers với status = 'pending'<br>• Bản ghi được bảo vệ an toàn trên đĩa cứng"]
        HTTP_Ack["Trả Mã Phản Hồi Tức Thì: HTTP 202 Accepted<br>• Giải phóng HTTP Worker & Khóa Kiosk an toàn (MF-04)"]

        Client_Req --> API_Gate --> DB_Persist --> HTTP_Ack
    end

    subgraph Defense_Tier2 ["TẦNG 2: IN-MEMORY BOUNDED CHANNEL (1,000 SLOTS) & 5 WORKERS"]
        direction TB
        Channel_Enqueue["Đẩy Tác Vụ Vào Bounded Channel<br>• System.Threading.Channels.ChannelWriter<br>• Gói gọn task: submission_id, flow_type, criteria"]
        Channel_Buffer["Hàng Đợi Bộ Nhớ RAM 1,000 Slots<br>• Chế độ: BoundedChannelFullMode.Wait<br>• Tự động Backpressure khi 120 SV nộp đồng loạt, chống OOM"]
        Worker_Dequeue["GradingQueueWorker & OfficialExamGradingWorker (Parallel x12)<br>• Background Hosted Services xử lý song song đa luồng<br>• Kèm OfficialExamGradingDispatcher & InClassShiftAutoCloseWorker"]

        HTTP_Ack -.->|Non-blocking dispatch| Channel_Enqueue --> Channel_Buffer --> Worker_Dequeue
    end

    subgraph Defense_Tier3 ["TẦNG 3: POLLY EXPONENTIAL BACKOFF RETRY"]
        direction TB
        AI_Call["Gọi API Dịch Vụ AI Đám Mây<br>• Whisper STT bóc băng hoặc Gemini 1.5 Flash/Pro chấm Barem"]
        Check_AI_Status{"Kết Quả Cuộc Gọi AI?"}
        AI_Success["Thành Công (HTTP 200 OK)<br>• Trả kết quả JSON Structured Scorecard"]
        Polly_Retry["Kích Hoạt Chính Sách Polly Retry<br>• Áp dụng khi gặp lỗi: HTTP 429, HTTP 503, Network Timeout<br>• Thử lại 3 lần với khoảng cách giãn: 2s -> 4s -> 8s"]
        Check_Retry_Count{"Đã Đạt Giới Hạn 3 Lần Thử Lại?"}

        Worker_Dequeue --> AI_Call --> Check_AI_Status
        Check_AI_Status -- Thành công --> AI_Success
        Check_AI_Status -- Lỗi kết nối / Quá tải --> Polly_Retry --> Check_Retry_Count
        Check_Retry_Count -- Còn lượt thử lại --> AI_Call
    end

    subgraph Defense_Tier4 ["TẦNG 4: DEAD-LETTER QUEUE (DLQ) & TỰ ĐỘNG CHẤM BÙ"]
        direction TB
        DLQ_Save["Cách Ly Vào Bảng dead_letter_queues<br>• Lưu toàn bộ submission_id, stack_trace, payload gốc, error_message<br>• Phân định flow_type: PRACTICE_MOCK vs OFFICIAL_EXAM<br>• Đặt status = 'PENDING_RETRY'"]
        Dlq_Worker["OfficialExamDlqReplayWorker (Worker thứ 5)<br>• Định kỳ 5 phút quét các bản ghi trong dead_letter_queues<br>• Kiểm tra sức khỏe dịch vụ AI (Circuit Breaker)"]
        Admin_DLQ_Action["Cổng Giám Sát Của Quản Trị Viên (Admin Portal)<br>• Theo dõi lỗi & Replay thủ công DLQ MF-01, MF-02 (và MF-05)"]
        ExamOfficer_DLQ_Action["Cổng Giám Sát Của Khảo Thí (Exam Officer Console)<br>• Theo dõi lỗi & Replay thủ công DLQ thi thật MF-04"]
        Replay_Success["Chấm Bù Thành Công<br>• Cập nhật status = 'AI_GRADED' / 'GRADED'<br>• Đóng bản ghi chờ xử lý DLQ"]

        Check_Retry_Count -- Thất bại cả 3 lần --> DLQ_Save
        DLQ_Save --> Dlq_Worker
        DLQ_Save -.-> Admin_DLQ_Action
        DLQ_Save -.-> ExamOfficer_DLQ_Action
        Admin_DLQ_Action -->|Thủ công Replay MF-01/02/05| Channel_Enqueue
        ExamOfficer_DLQ_Action -->|Thủ công Replay MF-04| Channel_Enqueue
        Dlq_Worker -->|Tự động đẩy lại vào hàng đợi| Channel_Enqueue
        AI_Success --> Replay_Success
    end
```

### <a id="phan-72"></a>7.2. Phân Tích Kỹ Thuật Từng Tầng Chống Chịu Sự Cố

1. **Tầng 1: Persist-First Ingestion (`< 100ms`):**
   - Khi bài nộp từ Client gửi lên Backend (`MF-01`, `MF-02`, `MF-04`, `MF-05`), Controller không gọi AI đồng bộ trên luồng tiếp nhận mà validate dữ liệu đầu vào rồi ghi ngay bản ghi vào PostgreSQL 16 với trạng thái **`SUBMITTED`** (`MF-04`/`MF-05`) hoặc `pending` (`MF-01`/`MF-02`) trong **`< 100ms`**, trả mã `HTTP 202 Accepted`. Trên `oral-exam-desktop-kiosk` (`MF-04`), ứng dụng lập tức xóa dữ liệu tạm `LocalJournal` và khóa màn hình an toàn.
2. **Tầng 2: In-Memory Bounded Channel (`1,000 Slots`) & Cụm 5 Background Workers (`x12`):**
   - Sử dụng `System.Threading.Channels` dung lượng cố định **1,000 tasks** với `BoundedChannelFullMode.Wait` chống tràn RAM (OOM).
   - Cụm **5 Background Workers** (`GradingQueueWorker` `x12`, `InClassShiftAutoCloseWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker` `x12`, `OfficialExamDlqReplayWorker`) xử lý song song đa luồng không nghẽn cổ chai ở quy mô 120 sinh viên thi đồng thời.
3. **Tầng 3: Polly Exponential Backoff Retry & Quy Chuẩn Timeout Hai Tầng:**
   - Tự động thử lại tối đa 3 lần khi gặp `HTTP 429` / `503` / Timeout với khoảng giãn mũ: **2 giây $\rightarrow$ 4 giây $\rightarrow$ 8 giây**.
   - **Quy tắc phân định Timeout hai tầng (Two-Tier Timeout Separation):** *Attempt Timeout* (`15s` cho Whisper STT, `30s` cho Gemini AI) tách độc lập với *Total Request Timeout* (`45s` cho Whisper STT, `90s` cho Gemini AI) qua `ResiliencePipelineBuilder` (tuyệt đối cấm gán cứng `HttpClient.Timeout = 10s` toàn cục).
4. **Tầng 4: Dead-Letter Queue (DLQ) & Tự Động Chấm Bù Định Kỳ (Phân định theo R2):**
   - Nếu thất bại cả 3 lần retry, tác vụ được cách ly vào `dead_letter_queues` (`PENDING_RETRY`) để `OfficialExamDlqReplayWorker` quét lại định kỳ **5 phút / lần**.
   - **Phân định trách nhiệm quản lý:** `admin` giám sát & replay DLQ cho `MF-01`/`MF-02` (và các tác vụ `MF-05` nội bộ); `examination_officer` giám sát & replay DLQ cho `MF-04`; `department_head` bị cắt bỏ hoàn toàn khỏi quyền quản lý DLQ.

---

## <a id="phan-8"></a>🌐 PHẦN 8: MA TRẬN CỔNG MẠNG, RANH GIỚI BẢO MẬT & DANH MỤC MÃ LỖI RFC 7807

### <a id="phan-81"></a>8.1. Ma Trận Cổng Mạng & Ranh Giới Phân Vùng Bảo Mật

```mermaid
flowchart TD
    subgraph Zone_Public ["Phân Vùng Công Cộng & Phòng Thi BYOD (Dual-Client Access)"]
        direction LR
        Client_Home["Web Application Users (6 Roles)<br>(React 19 Vite SPA - Calm Academic Depth)"]
        Client_Lab["Laptop BYOD Phòng Thi (SeatNumber 1..max_seats)<br>(oral-exam-desktop-kiosk Windows x64 / Web Fallback)"]
    end

    subgraph Zone_Edge ["Phân Vùng An Ninh Biên (Cloudflare Anycast Edge - https://oralexam.io.vn)"]
        CF_WAF["Cloudflare Anycast WAF / DDoS Filter<br>• Anycast DNS · TLS 1.3 Termination<br>• Rate Limiting & Bot Management"]
    end

    subgraph Zone_Ingress ["Phân Vùng Ingress Host (VPS 103.90.226.9 - Ubuntu 24.04 LTS)"]
        Nginx["Nginx 1.25 Ingress Reverse Proxy<br>• UFW mở TCP 22 / 80 / 443<br>• SSL Let's Encrypt · HSTS · WebSocket Upgrade"]
    end

    subgraph Zone_AppNet ["Phân Vùng Mạng Nội Bộ Docker (Docker Network: oralexam-net)"]
        Frontend["oralexam-frontend<br>• Cổng nội bộ: TCP 3000 (HTTP)<br>• React 19 Vite SPA · Static Assets"]
        Backend["oralexam-backend<br>• Cổng nội bộ: TCP 5000 (HTTP / WSS)<br>• 33 v1 Controllers RFC 7807 · 5 Workers<br>• 3 Hubs (/hubs/practice, /hubs/in-class-shift, /hubs/anti-cheat)"]
    end

    subgraph Zone_Isolated ["Phân Vùng Dữ Liệu Cách Ly & Đám Mây Ngoại Vi (Isolated Tier)"]
        Postgres[("oralexam-postgres<br>• Cổng nội bộ: TCP 5432 (max_connections=300, Pool=200)<br>• PostgreSQL 16: 52 Bảng thuần 3NF (52 DbSet<>)<br>• ⚠️ CẤM MỞ RA NGOÀI INTERNET!")]
        ExternalCloud["Dịch Vụ Đám Mây Ngoại Vi (Outbound HTTPS 443)<br>• Google Gemini 1.5 Flash / Pro (Tier 1: 1,000 RPM)<br>• OpenAI Whisper Large-v3 STT Engine<br>• Cloudflare R2 Private Bucket (Presigned PUT/GET 5m - Chỉ MF-04)<br>• Dual Auth: Google OAuth 2.0 PKCE & PBKDF2-SHA256"]
    end

    Client_Home -->|HTTPS 443 / WSS| CF_WAF
    Client_Lab -->|HTTPS 443 / WSS| CF_WAF
    CF_WAF -->|Proxy-Pass HTTPS / TLS 1.3| Nginx

    Nginx -->|Proxy Pass / (Static & Routes)| Frontend
    Nginx -->|Proxy Pass /api/v1/* & /hubs/*| Backend

    Backend -->|Npgsql TCP Pool :5432 (Internal Only)| Postgres
    Backend -->|HTTPS Outbound :443 (TLS Encrypted)| ExternalCloud
```

### <a id="phan-811"></a>8.1.1. Ma Trận Phân Quyền Vai Trò Người Dùng (RBAC Authorization Matrix - 6 Vai Trò)

Hệ thống thiết lập cơ chế phân quyền Role-Based Access Control (RBAC) nghiêm ngặt với **đúng 6 vai trò đăng nhập** được mã hóa trong JWT Claims và kiểm chứng tức thì qua `users.auth_version` (**Backend luôn là nơi quyết định cuối cùng về quyền hạn, tính hợp lệ và điểm số**; ẩn/khóa nút ở FE không phải phân quyền). Ghi chú định danh: **"Giám khảo"** là giảng viên (`lecturer`) được Cán bộ Khảo thí phân công chấm/hậu kiểm bài thi trong luồng thi thật `MF-04` (`examiner_user_id`), **không phải một role đăng nhập độc lập thứ 7**:

| Tính Năng / Phân Hệ Nghiệp Vụ | `student`<br>(Sinh viên) | `lecturer`<br>(Giảng viên) | `department_head`<br>(Trưởng Bộ Môn) | `examination_officer`<br>(Cán bộ Khảo thí) | `proctor`<br>(Giám thị) | `admin`<br>(Quản trị viên) |
|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| **Chuỗi học thuật:** Tạo/sửa Học kỳ (không xóa) & Tạo Môn học | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| **Chuỗi học thuật:** Gán Trưởng BM vào Môn học (`courses.department_head_user_id`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| **Chuỗi học thuật:** Phân công nhiều Giảng viên vào môn học (`course_lecturers`) | ❌ | ❌ | **✅ (Chủ quản môn)** | ❌ | ❌ | **✅** |
| **Chuỗi học thuật:** Tạo Lớp học phần, Thêm SV & Sinh/Reset mật khẩu lớp (`Class.LecturerId`) | ❌ | **✅ (GV được giao)** | **✅** | ❌ | ❌ | **✅** |
| **Chuỗi học thuật:** Nhập mật khẩu tự tham gia lớp (`classes/join` có Advisory Lock) | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **MF-05:** Tạo, kích hoạt, đóng & xem OTP ca thi lớp (`ALL_COURSE_BANK \| SELECTED_CLOS`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **MF-05:** Nhập OTP 5m làm bài (Chỉ thấy `đã nộp/đang chấm/đã chấm` + câu phụ; ẩn điểm trước `FINALIZED`) | **✅ (Đã ghi danh lớp)** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **MF-05:** Xem điểm AI real-time, hậu kiểm & Chốt sổ (`finalize-grades` $\to$ `FINALIZED`) | ❌ | **✅ (Chỉ `Class.LecturerId`)** | ❌ | ❌ | ❌ | ❌ |
| **MF-01:** Luyện tập vấn đáp tương tác (Bắt buộc SV `enrolled` lớp active $\to$ `403`) | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ |
| **MF-02:** Thi thử bấm giờ (SV `enrolled` `403`, bốc theo `ExamStructure`/Bloom `409`, Quota `429`) | ✅ | ✅ | ✅ | ❌ | ❌ | ✅ |
| **MF-03:** Quản lý CRUD chuẩn đầu ra CLOs (`course_clos` 3NF — chặn xóa `409` khi đang tham chiếu) | ❌ | ✅ (Đọc CLO active) | **✅ (CRUD môn phụ trách)** | ❌ | ❌ | **✅ (CRUD)** |
| **MF-03:** Soạn câu hỏi ôn luyện độc lập (`practice_questions`) | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ |
| **MF-03:** Soạn câu hỏi thi thật đa định dạng (7 Archetypes, `exam_questions` + `exam_question_items`) | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ |
| **MF-03:** Gửi câu hỏi duyệt Bộ môn (`POST /batch-submit-review`) | ❌ | **✅** | ❌ | ❌ | ❌ | **✅** |
| **MF-03:** Thẩm định & Phê duyệt câu hỏi (`POST /review-decision`) | ❌ | ❌ | **✅** | ❌ | ❌ | **✅** |
| **MF-03:** Thiết kế Blueprint 2 tầng (Sections/Slots, 2-Tier Clock) & Đóng gói `ExamSetBank` (`DRAFT` $\to$ `OFFICIAL` $\to$ `HANDED_OVER`) | ❌ | ✅ (Soạn bộ đề) | **✅ (Ban hành & Duyệt)** | ❌ | ❌ | **✅** |
| **MF-04:** Cấu hình Follow-up thi thật (`has_follow_up`, 1–5 câu, mặc định 2) | ❌ | ❌ | **✅ (Duy nhất 100%)** | ❌ | ❌ | ❌ |
| **MF-04:** Lập kỳ thi `FE`/`RE`, Import DSSV (`official_exam_candidates`), Tạo Ca $K$ phòng (`Strict Gate Q7`, max 24 SV), Chọn đề Bank, Chia đều ca cuối, Mở khóa thiết bị BYOD (`unlock-device`) & Xuất bản đề | ❌ | ❌ | ❌ | **✅ (Chuyên trách)** | ❌ | **✅** |
| **MF-04:** Điểm danh STT (`SeatNumber 1..max_seats`, CCCD) & Báo cáo vi phạm an ninh | ❌ | ❌ | ❌ | **✅** | **✅ (Phạm vi duy nhất)** | **✅** |
| **MF-04:** Ghi nhật ký chống gian lận thời gian thực (`exam_anti_cheat_logs`) | ✅ (Kiosk) | ❌ | ❌ | **✅** | **✅** | **✅** |
| **MF-04:** Hậu kiểm Evidence Panel & sửa điểm có lý do (`override_reason`) | ❌ | **✅ (`examiner_user_id`)** | **✅** | ❌ | ❌ | **✅** |
| **MF-04:** Công bố điểm ca thi (`publish-grades` $\to$ One-Way Lock) & Xuất Excel/PDF PKI | ❌ | ❌ | ❌ | **✅ (Chuyên trách)** | ❌ | **✅** |
| **MF-04:** Xem điểm Student Portal, xác nhận điểm hoặc nộp `AppealRequest` (hạn 3 ngày) | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| **MF-04:** Phân công GV chấm lại ($\le 24$ bài/GV) & Phê duyệt quyết định phúc khảo cuối | ❌ | ❌ | ❌ | **✅ (100% điều phối)** | ❌ | **✅** |
| **MF-04:** Nhận thông báo in-app đơn phúc khảo để giám sát chuyên môn học thuật | ❌ | ❌ | **✅** | **✅** | ❌ | **✅** |
| **MF-04:** Chấm lại độc lập bài phúc khảo trên Evidence Panel (`PUT .../regrade`) | ❌ | **✅ (GV được giao)** | ❌ | ❌ | ❌ | ❌ |
| **DLQ:** Giám sát & Replay Dead-Letter Queue MF-01, MF-02 (và MF-05 nội bộ) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| **DLQ:** Giám sát & Replay Dead-Letter Queue MF-04 thi thật | ❌ | ❌ | ❌ | **✅** | ❌ | ❌ |
| Quản trị user (`mustChangePassword`, `auth_version`, `reset-password` No-SMTP), `notifications` 3NF, `system_configs` & Audit Logs | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |

> [!IMPORTANT]
> **Quy trình Phân quyền Tác chiến Chuẩn hóa 6 Vai Trò (Canonical RBAC v6.4):**
> 1. **Quyền hạn Giảng viên (`lecturer`) & Vai trò "Giám khảo":** Nhận phân công môn học (`course_lecturers`) và đọc CLO active; Tạo Lớp học phần, thêm/xóa SV và sinh/reset mật khẩu lớp; **Chỉ Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`)** mới được tạo/điều khiển Ca thi trong lớp `MF-05` (`ALL_COURSE_BANK | SELECTED_CLOS`, TOTP 5 phút + Grace 30–60s, xem điểm AI real-time qua `/hubs/in-class-shift`, hậu kiểm `AUDITED` và bấm Chốt sổ `finalize-grades` $\to$ `FINALIZED` mở hiển thị điểm cho SV); Soạn đề tách 2 kho R8 và soạn bộ đề `ExamSetBank` (theo 7 Archetypes); Đóng vai trò **"Giám khảo"** khi được phân công `examiner_user_id` để hậu kiểm bài thi `MF-04` trên Evidence Panel (*"Giám khảo" không phải một role đăng nhập thứ 7*), hoặc chấm lại phúc khảo độc lập ($\le 24$ bài/GV, khác Giám khảo đầu).
> 2. **Thẩm quyền của Trưởng Bộ Môn (`department_head`):** Quản trị đầy đủ CRUD `course_clos` 3NF (`clo_code`, `description`, `bloom_level`, `order_index`, `is_active` — *code hiện tại cũng mở quyền cho `admin`*; **CLO đã được câu hỏi hoặc cấu trúc đề tham chiếu bị chặn xóa `HTTP 409 Conflict`**, chỉ chuyển `is_active = false`), thiết kế Blueprint 2 tầng (`exam_structures` $\to$ `Sections`/`Slots`, đồng hồ 2 tầng, 7 Archetypes) và phân công GV (`course_lecturers`); Nắm 100% thẩm quyền cấu hình Follow-up thi thật `MF-04` (`has_follow_up`, 1–5 câu, mặc định 2); Duyệt câu hỏi (`APPROVED`/`NEEDS_REVISION`/`REJECTED`) và duyệt/bàn giao `ExamSetBank` (`OFFICIAL` $\to$ `HANDED_OVER`); Nhận thông báo in-app khi có phúc khảo để giám sát học thuật. **Cắt bỏ hoàn toàn quyền quản lý DLQ và quyền phân công/phê duyệt phúc khảo.**
> 3. **Thẩm quyền của Cán bộ Khảo thí (`examination_officer`):** Vận hành 5 bước kỳ thi `FE`/`RE` (`official_exam_candidates`, tạo ca $K$ phòng `max_seats = 24` với `Strict Gate Q7` & `ShiftMutationGuard`, chọn đề `exam_sets` $\to$ `official_exam_session_sets`, random cân bằng ca cuối không trùng đề `uq_tickets_shift_session_set`, mở xuất bản `is_exam_published = true`), mở khóa thiết bị BYOD (`POST .../tickets/{id}/unlock-device`) khi thí sinh đổi máy dự phòng, bấm **"Công Bố Điểm"** (`publish-grades` $\to$ One-Way Lock) & xuất báo cáo Excel (`.xlsx`) + PDF ký số PKI; Điều phối 100% quy trình Phúc khảo 5 bước ($\le 24$ bài/GV, loại trừ Giám khảo đầu, duyệt quyết định cuối mở ngoại lệ One-Way Lock); Giám sát & replay DLQ `MF-04`. **Cắt bỏ thẩm quyền cấu hình Follow-up.**
> 4. **Thẩm quyền của Cán bộ Coi thi / Giám thị (`proctor`):** Giới hạn nghiêm ngặt trong 2 nhiệm vụ: (1) Điểm danh thí sinh theo `SeatNumber` (`1..max_seats`, chuẩn 24, tối đa 40) đối chiếu thẻ SV/CCCD; (2) Báo cáo vi phạm an ninh vào `exam_anti_cheat_logs` qua `POST /api/v1/proctor/shifts/{shiftId}/violations` + `/hubs/anti-cheat`. **Cấm mở/đóng ca, cấm xuất bản đề, cấm mở khóa thiết bị BYOD (`unlock-device`), cấm import DSSV, cấm xem/sửa điểm.**

### <a id="phan-82"></a>8.2. Danh Mục Mã Lỗi Chuẩn Hóa RFC 7807 (ProblemDetails Matrix)

Tất cả các phản hồi lỗi từ **33 v1 REST Controllers** đều tuân thủ nghiêm ngặt định dạng chuẩn công nghiệp **RFC 7807 (`application/problem+json`)**:

```json
{
  "type": "https://oralexam.io.vn/errors/quota-exceeded",
  "title": "Daily Mock Exam Quota Exceeded",
  "status": 429,
  "detail": "Bạn đã hoàn thành tối đa số lượt thi thử trong ngày (GMT+7) đối với môn học này do Admin quy định. Vui lòng chuyển sang chế độ Luyện tập tự do hoặc quay lại vào ngày mai.",
  "instance": "/api/v1/mock-exams/sessions"
}
```

#### Bảng Tra Cứu Mã Trạng Thái & Lỗi Hệ Thống:

| Mã HTTP | Tên mã lỗi | Trường hợp kích hoạt trong hệ thống | Hướng xử lý phía Client UI |
|:---:|:---|:---|:---|
| **`400`** | `Bad Request` | Dữ liệu đầu vào sai định dạng, thiếu trường bắt buộc, mật khẩu hiện tại sai (`CURRENT_PASSWORD_WRONG`), kho câu hỏi không đủ cho Progressive 3–10 câu (`MF-01`), hoặc mã OTP ca thi lớp / mật khẩu lớp không hợp lệ. | Hiển thị thông báo lỗi tiếng Việt cụ thể tại trường nhập tương ứng. |
| **`401`** | `Unauthorized` | Token JWT hết hạn, sai chữ ký, thiếu `Authorization: Bearer <token>`, hoặc `users.auth_version` đã tăng (tài khoản vừa đổi mật khẩu/bị khóa/đổi role). | Xoay vòng qua HttpOnly cookie `oes_refresh_session` hoặc điều hướng về màn hình đăng nhập. |
| **`403`** | `Forbidden` | **1.** Không đủ quyền RBAC (6 vai trò) hoặc Giảng viên không phải `Class.LecturerId` cố thao tác ca thi `MF-05`.<br>**2.** Sinh viên chưa `enrolled` vào lớp active của môn/offering active (hoặc đã bị loại khỏi lớp) khi gọi `MF-01`/`MF-02` (`StudentCourseAccess`).<br>**3.** Can thiệp sửa/xóa bản ghi đã khóa một chiều (`is_locked=true` kích hoạt `OneWayLockInterceptor` trên vé thi, `ticket_section_states`, `ticket_slot_states`, bài nộp hoặc ca thi lớp). | Hiển thị cảnh báo từ chối truy cập tương ứng ngữ cảnh (*"Chưa ghi danh lớp học phần"* hoặc *"Bảng điểm đã khóa một chiều"*). |
| **`404`** | `Not Found` | Không tìm thấy môn học, chuẩn đầu ra CLO, câu hỏi, Blueprint/Section/Slot, ca thi hoặc vé thi trong CSDL. | Hiển thị trạng thái 404 Not Found kèm điều hướng an toàn. |
| **`409`** | `Conflict` | **1.** Cố xóa `CourseClo` (`course_clos`) đang được câu hỏi hoặc cấu trúc đề tham chiếu.<br>**2.** Sinh viên khởi tạo `MF-02` khi môn học chưa có `ExamStructure` active.<br>**3.** Vi phạm `ShiftMutationGuard` (`ShiftMutationErrors`) khi sửa/xóa ca đã có vé/bài làm, hoặc lớp đã đầy sĩ số dưới PostgreSQL advisory lock.<br>**4.** Vi phạm runtime `MF-04 v4.1`: lệch thiết bị BYOD (`DEVICE_MISMATCH`), hết giờ Section/Slot quá 5s grace (`SECTION_LOCKED`, `SLOT_LOCKED`), vượt lượt nghe audio (`AUDIO_PLAY_LIMIT_EXCEEDED`), xung đột phiên bản lưu nháp Writing (`STALE_DRAFT_VERSION`). | Giải thích rõ nguyên nhân xung đột; với lỗi đồng hồ/thiết bị `v4.1` tự đồng bộ trạng thái Fast-Forward hoặc hướng dẫn liên hệ Khảo thí `unlock-device`. |
| **`410`** | `Gone` | **Inactivity Timeout:** Phiên luyện tập `MF-01` vượt quá 5 phút không tương tác (`SessionInactivityTimeoutMinutes = 5`) hoặc phiên thi đã hết thời hạn hiệu lực. | Thông báo phiên đã tự động đóng an toàn và mở bảng tổng kết bảo toàn điểm các câu đã làm. |
| **`413`** | `Payload Too Large` | **Media Size Guard:** Ảnh minh họa (`upload-image`) vượt trần **5MB** (`5,242,880 bytes`) hoặc file audio đề thi thật (`upload-audio`) vượt trần **25MB**. | Cảnh báo đỏ yêu cầu nén tệp nhỏ hơn ngưỡng tối đa (5MB ảnh / 25MB audio) trước khi tải lên. |
| **`415`** | `Unsupported Media Type` | **Magic Bytes Guard:** Tệp tải lên không khớp chữ ký nhị phân (Magic Bytes) của ảnh (`PNG`, `JPG/JPEG`, `WEBP`) hoặc audio đề (`MP3`, `WAV`, `OGG`, `M4A`). | Cảnh báo định dạng tệp không hợp lệ, yêu cầu định dạng ảnh/audio chuẩn. |
| **`422`** | `Unprocessable Entity` | **FluentValidation & Domain Gate:** **1.** Barem Rubric $\sum \text{Tiêu chí} \neq 10.0\text{đ}$, Model Answer $< 50$ ký tự, thiếu `override_reason`, tổng trọng số Blueprint Sections/Slots $\neq 10.00$, lỗi DAG `AI_ROLEPLAY`, hoặc tỷ lệ trùng vàng vượt $> 70\%$.<br>**2.** `Strict Gate Q7`: chuẩn bị đề khi chưa tạo ca thi (`SHIFTS_REQUIRED_BEFORE_PREPARATION`).<br>**3.** Tạo ca `MF-05` chế độ `SELECTED_CLOS` có `selected_clo_ids.Count > total_questions_per_student` hoặc thiếu câu (báo rõ CLO/mức thiếu).<br>**4.** Công bố điểm khi chưa đủ 100% thí sinh có điểm. | Đánh dấu trực tiếp tiêu chí/CLO/Blueprint bị thiếu hoặc sai lệch để Giảng viên / Trưởng BM / Khảo thí điều chỉnh chính xác. |
| **`429`** | `Too Many Requests` | **Quota & Rate Limit Guard:** Sinh viên vượt hạn ngạch thi thử ngày theo môn `max_mock_exams_per_day` (GMT+7) hoặc vượt ngưỡng Rate Limiting bảo vệ API. | Hiển thị thông báo hết lượt thi thử trong ngày kèm nút chuyển nhanh sang Luyện tập tự do `MF-01`. |
| **`500`** | `Internal Server Error` | Lỗi máy chủ không mong muốn hoặc sự cố cơ sở dữ liệu nghiêm trọng. | Kích hoạt cơ chế cách ly DLQ bảo vệ bài làm và hiển thị mã tra cứu kỹ thuật. |
| **`502`** | `Bad Gateway` | Dịch vụ ngoại vi (Gemini AI, Whisper STT) lỗi kết nối hoặc sai JSON Schema sau 3 lần Polly Retry (`2s, 4s, 8s`). | Thông báo dịch vụ ngoại vi gián đoạn tạm thời; bài nộp đã được bảo toàn chờ chấm bù tự động. |
| **`503`** | `Service Unavailable` | Thiếu chứng thư số PKI PKCS#12 khi xuất biên bản PDF ký số (`PDF_SIGNING_CERT_MISSING`) hoặc dịch vụ đang bảo trì. | Thông báo rõ nguyên nhân cho Khảo thí/Admin để cấu hình chứng thư số PKI hoặc thử lại sau. |
| **`504`** | `Gateway Timeout` | Dịch vụ AI/STT vượt quá *Total Request Timeout* (`45s` Whisper / `90s` Gemini) sau chu trình Polly Retry. | Thông báo quá thời gian chờ phản hồi AI; bài làm được đẩy vào `dead_letter_queues` chấm bù định kỳ 5 phút. |


### <a id="phan-83"></a>8.3. Cam Kết Mức Độ Dịch Vụ & Mục Tiêu Hiệu Năng (SLA & Latency Targets — Quy Mô 120 SV Đồng Thời)

Nhóm phát triển cam kết các chỉ số hiệu năng kỹ thuật định lượng (Service Level Agreements):
- **Độ trễ nhận diện giọng nói Client (Web Speech STT):** $\le 500\text{ms}$ (phản xạ tức thì).
- **Thời gian ghi nhận bài thi xuống đĩa (Persist-First Database Write):** $\le 100\text{ms}$ (trả `HTTP 202 Accepted`).
- **Thông lượng chấm song song hàng đợi (`GradingQueueWorker` & `OfficialExamGradingWorker`):** `MaxDegreeOfParallelism = 12` kết hợp PostgreSQL `max_connections = 300`, Npgsql `Maximum Pool Size = 200` và Gemini Billing Tier 1 (`1,000 RPM`), đáp ứng 120 sinh viên thi đồng thời.
- **Thời gian phản hồi chấm điểm AI (Gemini 1.5 Flash):** $1.8\text{s} - 2.5\text{s}$ (Trần Fast-Path $\le 10\text{s}$).
- **Thời gian đẩy sự kiện qua 3 SignalR Core Hubs:** $\le 100\text{ms}$ sau khi Worker hoàn tất xử lý.
- **Cam kết toàn vẹn dữ liệu (Zero Data Loss Guarantee):** $100\%$ bài nộp được Persist-First trên đĩa cứng và tự động chấm bù qua `OfficialExamDlqReplayWorker` (5 phút/lần) khi gặp sự cố mạng ngoài.
- **Cam kết pháp lý khảo thí & bảo mật điểm số:** $100\%$ ca thi thật `MF-04` (`oral-exam-desktop-kiosk` 0% điểm liền, private R2 `audio_object_key`) và ca thi lớp `MF-05` (ẩn điểm SV trước `FINALIZED`) được bảo vệ khóa một chiều bằng `OneWayLockInterceptor` ở cấp độ CSDL.

---
*Tài liệu kiến trúc hệ thống chính thức duy nhất (Single Source of Truth) phục vụ báo cáo Hội đồng chấm tốt nghiệp Đồ án Capstone FA26SE166 — Khoa Kỹ Thuật Phần Mềm — Đại học FPT TP.HCM (FPT SG).*
