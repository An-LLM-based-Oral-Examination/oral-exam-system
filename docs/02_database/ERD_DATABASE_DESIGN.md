# BẢN THIẾT KẾ CƠ SỞ DỮ LIỆU & SƠ ĐỒ ERD (ENTITY RELATIONSHIP DIAGRAM v4.1 — 52 BẢNG 3NF)
## ĐỀ TÀI CAPSTONE FA26SE166 — KHOA KỸ THUẬT PHẦN MỀM — ĐẠI HỌC FPT TP.HCM (FPT SG)
### Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm
*(An LLM-based Oral Examination Practice and Assessment System for Software Engineering Major)*

---

> **Mã đề tài:** FA26SE166 | **Học kỳ:** Fall 2026 (FA26) | **Phiên bản Schema:** **`v4.1` (`2026-12-02` — 52 Bảng Thuần 3NF / `52 DbSet<>`)**  
> **Nhóm tác giả & Kỹ sư thực hiện (Đội ngũ 4 thành viên FA26SE166):**  
> - 🧑 **Nguyễn Quang Thành** — Team Leader & Lead BE Architect (BE `MF-01`/`MF-02`, Full-stack Admin `BE+FE`, BE+FE `MF-05`, Gói BE Khảo thí & Phúc khảo 5 bước `MF-04`, Báo cáo Excel/PDF ký số PKI, SignalR Hubs & VPS Production)  
> - 🧑 **Nguyễn Trọng Tốt** — BE Dev, AI Specialist & QA Lead (Dual Auth, `MF-03` Hai kho đề R8 & Multimodal AI, Đường truyền AI/STT Polly/DLQ, `OneWayLockInterceptor`, `ShiftMutationGuard` & Toàn bộ QA Suites xUnit / PostgreSQL Integration / NetArchTest)  
> - 🧑 **Phạm Nguyễn Đăng Hải** — DB Specialist & FE Dev (CSDL PostgreSQL 16 tiến hóa từ nền 38 bảng lên **52 bảng 3NF** theo `MF-04 v3 + v4.1`, `docker-compose.yml`, Khung `PortalChrome`, FE Student/Mock/DeptHead/Khảo thí; không code logic C# BE ngoài phạm vi Migration/DB khi chưa điều phối)  
> - 🧑 **Lê Vũ Hoàng** — Lead FE Architect & Fullstack Coordinator (Core FE React 19 SPA *Calm Academic Depth*, FE `MF-01`, Web Kiosk Prototype/Fallback & Desktop Kiosk `oral-exam-desktop-kiosk`, Giám thị `MF-04`, Evidence Panel, Auth UI, Notifications)  
> **Kiến trúc 2 Client & 3 SignalR Hubs:**  
> - **Client Tier:** (1) **Web SPA (`React 19 Vite`, Port `3000` — Đã hiện thực)** cho 6 roles; (2) **Desktop Kiosk (`oral-exam-desktop-kiosk` — Repo riêng, Electron 45 + React 19 + `Oes.WindowsAgent`, Windows 10/11 x64 BYOD, Contract `v2.0`)** cho phòng thi thật `MF-04` (khóa theo thiết bị `X-Device-Id` + `X-Kiosk-Session-Token`, bỏ ràng buộc cứng `ip_address`; trang Web `OfficialExamPage.tsx` đóng vai trò Web Kiosk Prototype/Fallback).  
> - **Realtime SignalR Hubs (3 Hubs):** `/hubs/practice` (`PracticeHub`), `/hubs/in-class-shift` (`InClassShiftHub`), `/hubs/anti-cheat` (`AntiCheatHub`).  
> **Lộ trình tiến hóa CSDL 3NF (`38 → 50 → 52` bảng — 2 Active EF Migrations):**  
> - **Nền tảng gốc (`38` bảng nghiệp vụ + `3` bảng bổ trợ = `41 DbSet`):** Định danh 6 roles, Chuỗi học thuật R5, Rubric 10.0, `MF-01/02/03/05` và lõi `MF-04`.  
> - **`MF-04 v3` Clean-Slate (`50` bảng 3NF — Migration `20261201144056_InitialCleanBaseline`):** Giữ ổn định `45` bảng, **-3 bảng thừa** (`exam_preparations` gộp vào `official_exam_sessions`, xóa `exam_structure_clos` & `exam_set_revisions`), **-8 cột trùng/chết** (`mock_exam_sessions.exam_set_id`, `student_exam_tickets.exam_set_id`, `exam_sets.session_id`, `exam_structures.slot_definitions`, và 4 cột MF-04 cũ trên `official_exam_sessions`), **+5 bảng 3NF mới** (`course_question_types`, `exam_structure_sections`, `exam_structure_slots`, `official_exam_session_sets`, `ticket_section_states`), nâng cấp 7 bảng hiện hữu + `9` Composite FK + `official_exam_candidates` + `exam_authoring_assignments` + `question_review_requests`/`items`.  
> - **`MF-04 v4.1` Đa Ngành (`52` bảng 3NF — Migration `20261202060757_AddMf04V4MultiArchetypeAndSlotTimers` — 100% additive):** Thêm đúng **`+2` bảng 3NF** (`exam_question_items`, `ticket_slot_states`), mở rộng additive `5` bảng v3, nâng tổng lên **`12` Composite FK**, khóa chống nộp trùng bằng **PG 16 `NULLS NOT DISTINCT`**, **State-Machine CHECK 2 nhánh**, **`WITH (fillfactor = 80)`** cho HOT updates, và **bỏ hoàn toàn public `audio_url`** (chỉ lưu private `audio_object_key` / `prompt_tts_audio_key` + cấp Presigned GET URL `TTL = 5 phút`).  
> **Sơ đồ ERD & Tài liệu liên kết:** Nhúng Mermaid ERD trực tiếp trong tài liệu này · [`KIEN_TRUC_HE_THONG.drawio`](../05_diagrams/KIEN_TRUC_HE_THONG.drawio) · [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v1.1`) · [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) (`v2.0`)  
> **Nguồn sự thật CSDL duy nhất (Single Source of Truth):** EF Core Code-First ([`backend/src/Infrastructure/Persistence/OralExamDbContext.cs`](../../backend/src/Infrastructure/Persistence/OralExamDbContext.cs) — `52 DbSet<>`), bộ đối soát lược đồ [`PostgresSchemaReconciler.cs`](../../backend/src/Infrastructure/Persistence/PostgresSchemaReconciler.cs) và 2 Migrations hoạt động ([`backend/src/Infrastructure/Migrations/`](../../backend/src/Infrastructure/Migrations/))

---

## 1. TỔNG QUAN KIẾN TRÚC DỮ LIỆU (7 BOUNDED CONTEXTS — 52 BẢNG THUẦN 3NF: `5 + 8 + 8 + 5 + 4 + 8 + 14 = 52 DbSet<>`)

Cơ sở dữ liệu được thiết kế bóc tách hoàn toàn giữa hai thế giới: **Kho tự luyện tập mở (`practice_questions` — dùng chung cho MF-01, MF-02, MF-05, Zero-R2)** và **Kho thi cử bảo mật (`exam_questions` + `exam_question_items` — cô lập tuyệt đối cho MF-04)**, giải quyết triệt để nguy cơ lộ đề thi và không phụ thuộc vòng lẫn nhau. Hệ thống hiện hành vận hành **đúng `52` bảng chuẩn hóa 3NF (`52 DbSet<>` trong `OralExamDbContext`)** chia thành **7 Bounded Contexts**:

| # | Bounded Context | Số bảng | Danh sách đầy đủ 52 bảng vật lý (`[v3]` · `[v4.1]`) |
| :-: | :--- | :-: | :--- |
| 1 | **Identity & Governance** | `5` | `users`, `refresh_tokens`, `system_configs`, `audit_logs`, `notifications` |
| 2 | **Academic Foundation (R5)** | `8` | `semesters`, `academic_programs`, `courses`, `course_offerings`, `course_clos`, `course_lecturers`, `classes`, `class_enrollments` |
| 3 | **Question Bank & Rubric (MF-03 / R8)** | `8` | **`course_question_types [v3+v4.1]`**, `rubrics`, `rubric_criteria`, `practice_questions`, **`exam_questions [v3+v4.1]`**, **`exam_question_items [v4.1 MỚI]`**, `question_review_requests`, `question_review_request_items` |
| 4 | **Practice & Mock (MF-01/02 — Zero-R2)** | `5` | `practice_sessions`, `practice_answers`, `mock_exam_quotas`, **`mock_exam_sessions [v3: gỡ exam_set_id]`**, `mock_exam_answers` |
| 5 | **In-Class Exam (MF-05 / R6 — Zero-R2)** | `4` | `in_class_exam_shifts`, `in_class_shift_passwords`, `in_class_shift_participants`, `in_class_exam_submissions` |
| 6 | **MF-04 Blueprint & Exam Set Bank** | `8` | **`exam_structures [v3 v1/v2]`**, **`exam_structure_sections [v3+v4.1]`**, **`exam_structure_slots [v3+v4.1]`**, **`exam_authoring_assignments [v3]`**, **`exam_sets [v3: gỡ session_id]`**, **`exam_set_questions [v3]`**, **`official_exam_session_sets [v3]`**, `official_exam_candidates` |
| 7 | **MF-04 Execution, Grading & Appeal** | `14` | **`official_exam_sessions [v3: gộp prep, gỡ 4 cột]`**, `real_exam_session_shifts`, **`student_exam_tickets [v3: session_set_id + candidate_id + device_id]`**, **`ticket_section_states [v3]`**, **`ticket_slot_states [v4.1 MỚI]`**, **`exam_question_submissions [v4.1: NULLS NOT DISTINCT + fillfactor=80]`**, `exam_anti_cheat_logs`, `grading_jobs`, `dead_letter_queues`, `ai_evaluations`, `ai_evaluation_details`, `lecturer_audits`, `lecturer_audit_details`, `appeal_requests` |
| — | **TỔNG CỘNG** | **`52`** | **52 bảng thuần 3NF = 52 `DbSet<>` (`2` active EF migrations + `PostgresSchemaReconciler` fail-closed)** |

### 1.1. Tóm tắt Quy hoạch Clean-Slate `v3` (`50` bảng) & Mở rộng Đa Ngành `v4.1` (`+2` $\to$ `52` bảng)

#### A. Bảng & cột đã xóa/gộp trong đợt Clean-Slate `v3` (`-3` bảng, `-8` cột — bảo toàn 100% MF-01/02/05/Auth/Academic)
- **3 bảng xóa/gộp:** (1) **`exam_preparations`** gộp `8` cột chuẩn bị đề (`required_set_count`, `reuse_percent`, `preparation_deadline`, `preparation_notes`, `preparation_requested_by`, `preparation_requested_at`, `handed_over_at`, `handed_over_by`) thẳng vào `official_exam_sessions` (khử quan hệ 1–1 thừa); (2) **`exam_structure_clos`** xóa (thay bằng `clo_id` chi tiết tới từng Slot trên `exam_structure_slots`); (3) **`exam_set_revisions`** xóa (gom lịch sử duyệt/trả về bộ đề vào `audit_logs` thống nhất).
- **8 cột trùng/chết đã gỡ:** `mock_exam_sessions.exam_set_id` (FK giả sang MF-04), `student_exam_tickets.exam_set_id` (thay bằng `session_set_id` thuần 3NF; JSON API vẫn giữ `examSetId` để 0% breaking change), `exam_sets.session_id` (bộ đề thuộc Ngân hàng theo Môn gắn qua `official_exam_session_sets`), `exam_structures.slot_definitions` (thay bằng 2 bảng 3NF `exam_structure_sections` & `exam_structure_slots`), và `4` cột MF-04 cũ trên `official_exam_sessions` (`exam_input_mode`, `transcript_buffer_seconds`, `has_follow_up`, `max_follow_up_questions` — chuyển xuống cấu hình theo từng **Slot** trên `exam_structure_slots`; vẫn giữ nguyên 4 cột fallback MF-01/02 trên `courses`).
- **Gom lịch sử Migration:** `54` migrations cũ $\to$ **`1` baseline sạch `20261201144056_InitialCleanBaseline`** (`50` bảng) + **`1` migration additive `20261202060757_AddMf04V4MultiArchetypeAndSlotTimers`** (`+2` bảng $\to$ `52` bảng); `PostgresSchemaReconciler` thu gọn còn fail-closed probes kiểm chứng toàn vẹn lược đồ.

#### B. Kiến trúc `v4.1` (`+2` bảng mới & mở rộng additive `5` bảng v3)
- **2 bảng mới (`+2`):**
  1. **`exam_question_items`** *(8 cột thuần 3NF, KHÔNG có `rubric_id` riêng, KHÔNG có timer riêng — giữ bất biến `1 ExamQuestion = 1 Rubric gốc ∑ = 10.0`)*: `id`, `exam_question_id`, `order_index`, `prompt_text`, `expected_answer`, `scoring_notes`, `internal_weight (> 0)`, `prompt_tts_audio_key` *(R2 private key cho riêng `AUDIO_PROMPT_ORAL`, các kiểu khác `NULL`)*.
  2. **`ticket_slot_states`** *(gộp đồng hồ cứng cấp Slot + bộ đếm lượt nghe Audio server-authoritative, bỏ nhu cầu tạo bảng `ticket_media_play_states` riêng)*: `id`, `ticket_id`, `section_state_id`, `slot_id`, `slot_order_in_section`, `status`, `allocated_seconds`, `carry_over_seconds`, `started_at`, `deadline_utc`, `completed_at`, `completion_reason`, `unused_seconds_carried_out`, `audio_play_count`, `max_audio_plays`, `last_audio_played_at`. Khóa bất biến bởi **`OneWayLockInterceptor`**.
- **Mở rộng additive `5` bảng sẵn có của v3:**
  - `course_question_types` (`+1`): `archetype_code` *(DEFAULT `'ORAL_STANDARD'`, CHECK 7 giá trị `QuestionArchetype`)*.
  - `exam_structure_sections` (`+2`): `has_strict_slot_timers` (`DEFAULT false`), `allow_slot_carry_over` (`DEFAULT false`) + `CHECK (has_strict_slot_timers = true OR allow_slot_carry_over = false)`. *(Tầng `Section` là đồng hồ cứng tuyệt đối `carry-over = 0` giữa các Section).*
  - `exam_structure_slots` (`+9`): `duration_seconds`, `prep_seconds`, `min_sub_items`, `max_sub_items`, `context_source_slot_id` *(Composite FK cùng `structure_id`, DAG `< global_order_index`)*, `grading_mode` (`TRANSCRIPT_RUBRIC | AUDIO_NATIVE_RUBRIC | TEXT_RUBRIC | CROSS_BLOCK_CHECK`), `max_audio_plays` (`1..5`), `allow_notepad`, `keep_stimulus_visible`.
  - `exam_questions` (`+2`): **`audio_object_key`** *(R2 private bucket — **KHÔNG lưu `audio_url` public** chống lộ đề!)*, **`authoring_config_json`** *(JSONB NULL, tối đa 8 KB)*.
  - `exam_question_submissions` (`+3`): `question_item_id` *(Composite FK `(question_item_id, exam_question_id)`)*, `written_answer_text` (`TEXT NULL`), `draft_version` (`INT DEFAULT 0`, cho phép `audio_object_key IS NULL` khi `written_answer_text IS NOT NULL`).

---

## 2. SƠ ĐỒ THỰC THỂ LIÊN KẾT (MERMAID ERD DIAGRAM — 52 BẢNG 3NF)

### 2.1. Sơ Đồ Cốt Lõi Cụm `MF-04 v3 + v4.1` (Blueprint 2 Tầng, Ngân Hàng Bộ Đề, 7 Archetypes & Đồng Hồ 2 Tầng)

```mermaid
erDiagram
    semesters ||--o{ official_exam_sessions : "to chuc ky thi FE/RE"
    courses ||--o{ course_clos : "chuan dau ra (UK id,course_id)"
    courses ||--o{ course_question_types : "7 QuestionArchetype [v3+v4.1]"
    courses ||--o{ exam_structures : "khung de MOCK/OFFICIAL v1..vN"
    courses ||--o{ exam_questions : "kho cau thi that (private audio_object_key)"
    courses ||--o{ exam_sets : "ngan hang bo de da hoc ky"
    courses ||--o{ exam_authoring_assignments : "giao soan kho/ky"

    exam_structures ||--o{ exam_structure_sections : "dong ho cung Section (carry-over=0)"
    exam_structure_sections ||--o{ exam_structure_slots : "Composite FK + strict slot timers"
    exam_structure_slots ||--o| exam_structure_slots : "Composite FK context_source_slot_id (DAG)"
    course_question_types ||--o{ exam_structure_slots : "archetype_code & grading_mode"
    course_question_types ||--o{ exam_questions : "Composite FK (question_type_id, course_id)"
    course_clos ||--o{ exam_structure_slots : "CLO muc tieu"
    course_clos ||--o{ exam_questions : "Composite FK (clo_id, course_id)"

    exam_questions ||--o{ exam_question_items : "BANG MOI v4.1 (8 cot 3NF + prompt_tts_audio_key)"
    exam_structures ||--o{ exam_sets : "Composite FK (structure_id, course_id)"
    exam_authoring_assignments ||--o{ exam_sets : "Composite FK (assignment_id, structure_id)"
    exam_sets ||--o{ exam_set_questions : "Paper Copy + clone items"
    exam_structure_slots ||--o{ exam_set_questions : "map 1-1 moi Slot"
    exam_questions ||--o{ exam_set_questions : "ban copy cau hoi"

    official_exam_sessions ||--o{ exam_authoring_assignments : "giao theo ky (nullable)"
    official_exam_sessions ||--o{ official_exam_candidates : "DSSV du thi FE/RE"
    official_exam_sessions ||--o{ official_exam_session_sets : "Composite FK ban giao"
    exam_sets ||--o{ official_exam_session_sets : "Composite FK cung version"
    official_exam_sessions ||--o{ real_exam_session_shifts : "chia ca / phong thi"

    real_exam_session_shifts ||--o{ student_exam_tickets : "phat ve theo phong (device_id BYOD)"
    official_exam_candidates ||--o| student_exam_tickets : "1-1 Composite FK (chong 2 phong/ky)"
    official_exam_session_sets ||--o{ student_exam_tickets : "1-N thuan 3NF (session_set_id)"

    student_exam_tickets ||--o{ ticket_section_states : "dong ho cung Section"
    exam_structure_sections ||--o{ ticket_section_states : "khoi tao theo Phan"
    ticket_section_states ||--o{ ticket_slot_states : "Composite FK (section_state_id, ticket_id)"
    student_exam_tickets ||--o{ ticket_slot_states : "BANG MOI v4.1 (dong ho Slot + audio_play_count)"
    exam_structure_slots ||--o{ ticket_slot_states : "Slot co gio cung hoac co Audio"

    student_exam_tickets ||--o{ exam_question_submissions : "NULLS NOT DISTINCT + fillfactor=80"
    exam_question_items ||--o{ exam_question_submissions : "Composite FK (question_item_id, exam_question_id)"
```

### 2.2. Sơ Đồ Tổng Quan Các Phân Hệ Nền Tảng (Identity, Academic, Practice, Mock, In-Class MF-05, Audit & Appeals)

```mermaid
erDiagram
    %% Identity, RBAC va Academic (R5)
    USERS ||--o{ REFRESH_TOKENS : "has sessions"
    USERS ||--o{ COURSES : "dept head in charge"
    SEMESTERS ||--o{ COURSES : "contains"
    SEMESTERS ||--o{ CLASSES : "schedules"
    COURSES ||--o{ CLASSES : "has classes"
    COURSES ||--o{ COURSE_CLOS : "defines CLOs"
    COURSES ||--o{ COURSE_LECTURERS : "assigns lecturers"
    USERS ||--o{ COURSE_LECTURERS : "assigned lecturer"
    SEMESTERS ||--o{ COURSE_LECTURERS : "applies semester"
    USERS ||--o{ CLASSES : "lectures"
    CLASSES ||--o{ CLASS_ENROLLMENTS : "enrolls"
    USERS ||--o{ CLASS_ENROLLMENTS : "attends"

    %% Rubric
    COURSES ||--o{ RUBRICS : "defines rubrics"
    RUBRICS ||--|{ RUBRIC_CRITERIA : "contains criteria"

    %% Practice MF-01 va Question Bank MF-03
    COURSES ||--o{ PRACTICE_QUESTIONS : "has practice questions"
    RUBRICS ||--o{ PRACTICE_QUESTIONS : "assesses question"
    USERS ||--o{ PRACTICE_QUESTIONS : "submits or approves"
    USERS ||--o{ PRACTICE_SESSIONS : "starts practice"
    COURSES ||--o{ PRACTICE_SESSIONS : "practices course"
    PRACTICE_SESSIONS ||--|{ PRACTICE_ANSWERS : "submits answers"
    PRACTICE_QUESTIONS ||--o{ PRACTICE_ANSWERS : "answered for"
    PRACTICE_ANSWERS ||--o| PRACTICE_ANSWERS : "follow-up parent"
    PRACTICE_ANSWERS ||--o| AI_EVALUATIONS : "evaluated by AI"
    AI_EVALUATIONS ||--|{ AI_EVALUATION_DETAILS : "breaks down criteria"
    RUBRIC_CRITERIA ||--o{ AI_EVALUATION_DETAILS : "benchmarks criterion"

    %% Mock exam MF-02 & Blueprint/Bank MF-03 (v3 + v4.1)
    COURSES ||--o{ EXAM_STRUCTURES : "defines matrix"
    USERS ||--o{ EXAM_STRUCTURES : "creates structure"
    EXAM_STRUCTURES ||--|{ EXAM_STRUCTURE_SECTIONS : "splits into hard-timed sections"
    EXAM_STRUCTURE_SECTIONS ||--|{ EXAM_STRUCTURE_SLOTS : "defines archetype & slot timers"
    EXAM_STRUCTURES ||--o{ EXAM_SETS : "governs reusable bank sets"
    COURSES ||--o{ EXAM_SETS : "belongs to course"
    USERS ||--o{ EXAM_SETS : "created by lecturer / approved by dept head"
    EXAM_SETS ||--|{ EXAM_SET_QUESTIONS : "maps questions to slots"
    EXAM_QUESTIONS ||--o{ EXAM_SET_QUESTIONS : "assigned in bank set"
    USERS ||--o{ MOCK_EXAM_QUOTAS : "enforces daily quota"
    COURSES ||--o{ MOCK_EXAM_QUOTAS : "quota per course"
    USERS ||--o{ MOCK_EXAM_SESSIONS : "takes mock exam"
    COURSES ||--o{ MOCK_EXAM_SESSIONS : "mocks course"
    EXAM_STRUCTURES ||--o{ MOCK_EXAM_SESSIONS : "samples by active structure"
    MOCK_EXAM_SESSIONS ||--|{ MOCK_EXAM_ANSWERS : "records answers"
    PRACTICE_QUESTIONS ||--o{ MOCK_EXAM_ANSWERS : "questions answered from practice pool"

    %% Official exam MF-04 (v3 + v4.1: 7 Archetypes, 2-Tier Clock, BYOD)
    COURSES ||--o{ EXAM_QUESTIONS : "has exam questions"
    RUBRICS ||--o{ EXAM_QUESTIONS : "assesses exam question"
    USERS ||--o{ EXAM_QUESTIONS : "approves question"
    EXAM_QUESTIONS ||--o{ EXAM_QUESTION_ITEMS : "sub-items (STIMULUS_MULTI_ORAL)"
    COURSES ||--o{ OFFICIAL_EXAM_SESSIONS : "schedules final/retake exam"
    USERS ||--o{ OFFICIAL_EXAM_SESSIONS : "created by examination officer"
    EXAM_STRUCTURES ||--o{ OFFICIAL_EXAM_SESSIONS : "governs blueprint & sections"
    OFFICIAL_EXAM_SESSIONS ||--o{ OFFICIAL_EXAM_CANDIDATES : "imports eligible candidates (FE/RE)"
    OFFICIAL_EXAM_SESSIONS ||--|{ OFFICIAL_EXAM_SESSION_SETS : "clones/assigns session sets"
    EXAM_SETS ||--o{ OFFICIAL_EXAM_SESSION_SETS : "source bank set"
    OFFICIAL_EXAM_SESSIONS ||--|{ REAL_EXAM_SESSION_SHIFTS : "divides into shifts"
    USERS ||--o{ REAL_EXAM_SESSION_SHIFTS : "proctors shift"
    USERS ||--o{ REAL_EXAM_SESSION_SHIFTS : "examiner audits shift"
    REAL_EXAM_SESSION_SHIFTS ||--|{ STUDENT_EXAM_TICKETS : "allocates seat & BYOD device"
    OFFICIAL_EXAM_CANDIDATES ||--o| STUDENT_EXAM_TICKETS : "links candidate to ticket"
    USERS ||--o{ STUDENT_EXAM_TICKETS : "ticket for candidate"
    USERS ||--o{ STUDENT_EXAM_TICKETS : "publishes grades by examination officer"
    OFFICIAL_EXAM_SESSION_SETS ||--o{ STUDENT_EXAM_TICKETS : "assigned unique session set"
    STUDENT_EXAM_TICKETS ||--|{ TICKET_SECTION_STATES : "tracks hard section clock (carry-over=0)"
    TICKET_SECTION_STATES ||--o{ TICKET_SLOT_STATES : "tracks optional strict slot timers"
    STUDENT_EXAM_TICKETS ||--|{ EXAM_QUESTION_SUBMISSIONS : "submits audio/writing answers"
    EXAM_QUESTIONS ||--o{ EXAM_QUESTION_SUBMISSIONS : "question submitted"
    STUDENT_EXAM_TICKETS ||--o| LECTURER_AUDITS : "audited by examiner"
    USERS ||--o{ LECTURER_AUDITS : "audited by lecturer"
    LECTURER_AUDITS ||--|{ LECTURER_AUDIT_DETAILS : "overrides criteria"
    RUBRIC_CRITERIA ||--o{ LECTURER_AUDIT_DETAILS : "rubric benchmark"
    STUDENT_EXAM_TICKETS ||--o| APPEAL_REQUESTS : "appealed by candidate"
    USERS ||--o{ APPEAL_REQUESTS : "assigned regrading lecturer"
    STUDENT_EXAM_TICKETS ||--o{ EXAM_ANTI_CHEAT_LOGS : "logs violations"
    REAL_EXAM_SESSION_SHIFTS ||--o{ EXAM_ANTI_CHEAT_LOGS : "tracks shift events"
    USERS ||--o{ EXAM_ANTI_CHEAT_LOGS : "violating student"

    %% In-Class Oral Exams MF-05 / R6
    CLASSES ||--o{ IN_CLASS_EXAM_SHIFTS : "schedules in-class exam"
    IN_CLASS_EXAM_SHIFTS ||--o{ IN_CLASS_SHIFT_PASSWORDS : "rotates passwords"
    IN_CLASS_EXAM_SHIFTS ||--o{ IN_CLASS_SHIFT_PARTICIPANTS : "enrolls students"
    IN_CLASS_EXAM_SHIFTS ||--o{ IN_CLASS_EXAM_SUBMISSIONS : "records submissions"
    USERS ||--o{ IN_CLASS_SHIFT_PARTICIPANTS : "participates"
    USERS ||--o{ IN_CLASS_EXAM_SUBMISSIONS : "submits spoken answer"

    %% Audit, DLQ va notification
    USERS ||--o{ DEAD_LETTER_QUEUES : "managed by admin / exam officer"
    USERS ||--o{ AUDIT_LOGS : "performed by user"
    USERS ||--o{ NOTIFICATIONS : "receives in-app notifications"
```

---

## 3. TỪ ĐIỂN DỮ LIỆU CHI TIẾT (DATA DICTIONARY — 52 BẢNG THUẦN 3NF TRONG 7 BOUNDED CONTEXTS = 52 DBSET<>)

### 3.1. Phân hệ 1: Định danh & Phân quyền (Identity & RBAC)

#### Bảng `users`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Định danh người dùng duy nhất toàn hệ thống |
| `email` | `varchar(255)` | NOT NULL, UNIQUE (`LOWER(email)`) | Email định danh toàn hệ thống (hỗ trợ đăng nhập qua Google OAuth 2.0 PKCE; không phân biệt hoa thường) |
| `full_name` | `varchar(150)` | NOT NULL | Họ và tên đầy đủ |
| `student_code` | `varchar(20)` | UNIQUE (`LOWER(student_code)`), NULLABLE | Mã sinh viên không phân biệt hoa thường (chỉ có với vai trò `student`, ví dụ: `SE170001`) |
| `username` | `varchar(32)` | UNIQUE (`LOWER(username)`), NULLABLE | Tên đăng nhập không phân biệt hoa thường do Nhà trường cấp phát (phục vụ xác thực kép Dual Auth) |
| `role` | `varchar(30)` | NOT NULL, CHECK in (`'admin'`, `'department_head'`, `'examination_officer'`, `'lecturer'`, `'proctor'`, `'student'`) | Vai trò người dùng (6 roles: `admin`: Quản trị user/học kỳ/quota, hỗ trợ CRUD `course_clos` trong code hiện tại & DLQ MF-01/02; `department_head`: Quản lý CLOs 3NF, cấu trúc đề, cấu hình Follow-up thi thật MF-04, duyệt câu hỏi & bàn giao `HANDED_OVER`, nhận thông báo in-app giám sát học thuật — **cắt bỏ hoàn toàn quyền DLQ & quyền giao/duyệt phúc khảo**; `examination_officer`: Tạo kỳ thi/ca thi `max_seats` 1–40, import DSSV, mở đề, công bố điểm One-Way Lock, điều phối 100% Phúc khảo 5 bước $\le 24$ bài/GV & replay DLQ MF-04; `lecturer`: Quản lý lớp & sở hữu ca thi lớp MF-05 `Class.LecturerId`, soạn đề, đóng vai **"Giám khảo"** hậu kiểm `examiner_user_id` *(không phải role đăng nhập độc lập thứ 7)* & chấm lại phúc khảo độc lập; `proctor`: Chỉ điểm danh `SeatNumber` `1..max_seats` & báo cáo vi phạm; `student`: Sinh viên) |
| `password_hash` | `varchar(256)` | NULLABLE | Mã băm mật khẩu chuẩn **`PBKDF2-SHA256`** cho tài khoản do Nhà trường cấp phát |
| `must_change_password` | `boolean` | NOT NULL, Default `false` | Cờ bắt buộc đổi mật khẩu trong lần đăng nhập đầu tiên (`POST /api/v1/auth/change-password`) |
| `auth_version` | `int` | NOT NULL, Default `1` | Phiên bản xác thực của người dùng: tăng tức thì khi đổi mật khẩu, khóa/mở tài khoản hoặc đổi role để thu hồi ngay lập tức mọi JWT / Refresh Token cũ |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái kích hoạt tài khoản |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo |
| `updated_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm cập nhật cuối |

- **Unique Indexes không phân biệt hoa thường (Case-Insensitive Identity):** `ix_users_email_lower` trên `LOWER(email)`, `ix_users_username_lower` trên `LOWER(username) WHERE username IS NOT NULL`, `ix_users_student_code_lower` trên `LOWER(student_code) WHERE student_code IS NOT NULL`.

#### Bảng `refresh_tokens`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Định danh refresh token |
| `user_id` | `uuid` | FK → `users(id)`, ON DELETE CASCADE | Người sở hữu token |
| `token_hash` | `varchar(128)` | NOT NULL, UNIQUE | SHA-256 hash của token gốc (không lưu bản rõ; gắn với HttpOnly cookie `oes_refresh_session` để khôi phục phiên an toàn khi mở tab mới) |
| `expires_at` | `timestamptz` | NOT NULL | Thời điểm hết hạn (7 ngày sau khi tạo) |
| `revoked_at` | `timestamptz` | NULLABLE | Thời điểm bị thu hồi (null = đang active) |
| `replaced_by_token_hash` | `varchar(128)` | NULLABLE | Hash của token mới thay thế (Token Rotation có khóa tương tranh transaction-scoped `pg_try_advisory_xact_lock` qua `BeginRefreshTokenLockScopeAsync`) |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo |

---

### 3.2. Phân hệ 2: Quản lý Đào tạo & Niên khóa (Academic Cohorts)

#### Bảng `semesters`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính học kỳ |
| `code` | `varchar(20)` | NOT NULL, UNIQUE | Mã học kỳ (FA26, SP26, SU26...) |
| `name` | `varchar(100)` | NOT NULL | Tên hiển thị học kỳ (Fall 2026) |
| `start_date` | `date` | NOT NULL | Ngày bắt đầu học kỳ |
| `end_date` | `date` | NOT NULL, CHECK `end_date >= start_date` | Ngày kết thúc học kỳ |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái học kỳ hiện hành |

#### Bảng `courses`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính môn học |
| `code` | `varchar(20)` | NOT NULL, UNIQUE | Mã môn học chuẩn (PRN231, SWD392...) |
| `name` | `varchar(200)` | NOT NULL | Tên môn học đầy đủ |
| `credits` | `int` | NOT NULL, CHECK `credits > 0` | Số tín chỉ của môn học |
| `description` | `text` | NULLABLE | Mô tả chi tiết nội dung và mục tiêu học phần |
| `semester_id` | `uuid` | NULLABLE, FK `semesters(id)` ON DELETE SET NULL | Học kỳ áp dụng |
| `department_head_user_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Trưởng Bộ Môn chịu trách nhiệm chuyên môn môn học do Admin chỉ định (R5) |
| `has_follow_up` | `boolean` | NOT NULL, Default `false` | Cờ bật/tắt hỏi xoáy Follow-up cho môn thi do Trưởng Bộ Môn cấu hình (R3) |
| `transcript_buffer_seconds` | `int` | NOT NULL, Default `60`, CHECK `transcript_buffer_seconds BETWEEN 10 AND 300` | Thời gian đệm hiệu đính phiên âm theo môn (10–300s, mặc định 60s) |
| `max_follow_up_questions` | `int` | NOT NULL, Default `2`, CHECK `max_follow_up_questions BETWEEN 1 AND 5` | Số câu hỏi phụ Follow-up tối đa (1–5 câu, mặc định 2 câu) |
| `max_mock_exams_per_day` | `int` | NOT NULL, Default `3`, CHECK `max_mock_exams_per_day >= 1` | Hạn ngạch thi thử tối đa trong ngày (GMT+7) do Admin cấu hình theo môn (`HTTP 429`) |
| `mock_exam_duration_minutes` | `int` | NOT NULL, Default `30`, CHECK `mock_exam_duration_minutes BETWEEN 5 AND 180` | Thời lượng làm bài thi thử mặc định của môn học (phút) do Trưởng Bộ Môn cấu hình (MF-02) |
| `mock_exam_total_questions` | `int` | NOT NULL, Default `5`, CHECK `mock_exam_total_questions BETWEEN 1 AND 20` | Tổng số câu hỏi mặc định của ca thi thử theo môn học do Trưởng Bộ Môn cấu hình (MF-02) |
| `mock_exam_bloom_distribution` | `jsonb` | NOT NULL, Default `'{}'::jsonb` | Phân bổ tỷ lệ mức độ nhận thức Bloom cho đề thi thử theo môn học (MF-02) |
| `allow_transcript_edit` | `boolean` | NOT NULL, Default `true` | Cho phép mở màn hình đệm sửa transcript sau khi phát biểu qua micro |
| `exam_input_mode` | `varchar(30)` | NOT NULL, Default `'VoiceWithTranscriptEdit'`, CHECK in (`'VoiceOnly'`, `'VoiceWithTranscriptEdit'`) | Phương thức trả lời bài thi theo môn (`VoiceOnly`: chỉ mic, khóa phím; `VoiceWithTranscriptEdit`: nói mic + mở đệm sửa transcript) |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái hoạt động |

#### Bảng `course_clos` (Chuẩn đầu ra Học phần - Course Learning Outcomes 3NF)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính chuẩn đầu ra CLO |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học trực thuộc |
| `clo_code` | `varchar(50)` | NOT NULL | Mã định danh chuẩn đầu ra (ví dụ: `CLO1`, `CLO2`, `CLO3`...) |
| `description` | `text` | NOT NULL | Mô tả chi tiết năng lực người học đạt được theo chuẩn đầu ra |
| `bloom_level` | `varchar(20)` | NOT NULL, Default `'Understand'`, CHECK in (`'Remember'`, `'Understand'`, `'Apply'`, `'Analyze'`, `'Evaluate'`, `'Create'`) | Cấp độ nhận thức tư duy Bloom tương ứng (mặc định `'Understand'`) |
| `order_index` | `int` | NOT NULL, Default `1` | Thứ tự sắp xếp hiển thị của CLO |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái hiệu lực áp dụng (chuyển sang `false` khi ngừng sử dụng CLO đã có tham chiếu) |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo chuẩn đầu ra |
| (UNIQUE) | `uq_course_clos_course_code` | UNIQUE `(course_id, clo_code)` | **Ràng buộc bất biến:** Trong cùng một môn học, mã chuẩn đầu ra CLO là duy nhất 100% |

- **Phân quyền CRUD CLO & Bảo vệ Toàn vẹn Tham chiếu khi xóa (`HTTP 409 Conflict`):**
  - Quyền quản lý CRUD CLO thuộc `department_head` của môn phụ trách và **code hiện tại cũng cho phép `admin` quản lý CLO** (`GET /api/v1/courses/managed-for-clos`, `POST /api/v1/courses/{id}/clos`, `PUT/DELETE /api/v1/courses/{id}/clos/{cloId}`).
  - **Chặn xóa cứng khi đã có tham chiếu:** CLO đã được câu hỏi (`practice_questions` / `exam_questions`) hoặc cấu trúc đề (`exam_structures` / `exam_structure_sections` / `exam_structure_slots`) tham chiếu **tuyệt đối không được xóa (trả `HTTP 409 Conflict`)**; khi cần ngừng sử dụng chỉ chuyển `is_active = false`.

#### Bảng `course_lecturers` (Phân công Giảng dạy Môn học N-N - R5)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi phân công |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học được phân công |
| `lecturer_id` | `uuid` | FK `users(id)` ON DELETE RESTRICT | Giảng viên được phân công giảng dạy (`lecturer_user_id` trong DbContext) |
| `semester_id` | `uuid` | FK `semesters(id)` ON DELETE RESTRICT | Học kỳ áp dụng phân công |
| `assigned_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm Trưởng Bộ Môn phân công |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái hiệu lực phân công |
| (UNIQUE) | `uq_course_lecturer_semester` | UNIQUE `(course_id, lecturer_id, semester_id)` | **Ràng buộc bất biến:** Mỗi Giảng viên chỉ được phân công tối đa một lần vào cùng một môn học trong một học kỳ |

#### Bảng `classes`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính lớp học |
| `code` | `varchar(50)` | NOT NULL, UNIQUE | Mã lớp học (SE1801-NET, SE1802-SWD) |
| `name` | `varchar(150)` | NOT NULL | Tên hiển thị lớp học phần |
| `join_code` | `varchar(20)` | NOT NULL, UNIQUE | Mã tham gia lớp học duy nhất (R5) |
| `join_password_hash` | `varchar(256)` | NULLABLE | Mật khẩu tham gia lớp học băm `PBKDF2-SHA256` do Giảng viên quản lý & cấp/reset (R5) |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE RESTRICT | Môn học trực thuộc (Giảng viên bắt buộc thuộc danh sách `course_lecturers`) |
| `semester_id` | `uuid` | FK `semesters(id)` ON DELETE RESTRICT | Học kỳ diễn ra lớp |
| `lecturer_id` | `uuid` | FK `users(id)` ON DELETE SET NULL | Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId` — người duy nhất có quyền tạo & điều khiển ca thi trong lớp MF-05) |
| `max_students` | `int` | NOT NULL, Default `35`, CHECK `max_students > 0` | Sĩ số tối đa (được bảo vệ bằng PostgreSQL advisory lock khi ghi danh) |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái lớp học |

- **Check Constraints:** `ck_classes_max_students` (`max_students > 0`).
- **Chỉ mục ESR:** `ix_classes_code` (`code` UNIQUE), `ix_classes_join_code` (`join_code` UNIQUE), `ix_classes_course` (`course_id`), `ix_classes_semester` (`semester_id`), `ix_classes_lecturer` (`lecturer_id`), `ix_classes_active_semester_course_created` trên `(is_active, semester_id, course_id, created_at DESC)` (R5).

#### Bảng `class_enrollments`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính ghi danh |
| `class_id` | `uuid` | FK `classes(id)` ON DELETE CASCADE | Lớp học tham gia |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên ghi danh |
| `enrolled_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm ghi danh |
| `joined_via_code` | `boolean` | NOT NULL, Default `false` | Đánh dấu sinh viên tự ghi danh qua mã lớp & mật khẩu |
| `join_method` | `varchar(30)` | NOT NULL, Default `'assigned'` | Phương thức ghi danh (`assigned`, `PASSWORD`, `ADMIN_ROSTER`) |
| `status` | `varchar(20)` | NOT NULL, CHECK in (`enrolled`, `dropped`, `completed`) | Trạng thái học tập |
| (UNIQUE) | `uq_class_enrollments` | UNIQUE `(class_id, student_id)` | Mỗi sinh viên chỉ có một bản ghi ghi danh trong cùng một lớp học |

- **Đồng nhất bản ghi, Khóa tương tranh sĩ số & Cổng Ghi Danh (R5 Enrollment Gate):**
  - Cả đường giảng viên thêm sinh viên trực tiếp vào lớp và đường sinh viên tự nhập mật khẩu tham gia lớp (`POST /api/v1/student/classes/join`) đều **lưu chung một dạng bản ghi chuẩn hóa trên `class_enrollments`** (`status = 'enrolled'`).
  - Khi sinh viên gọi `POST /api/v1/student/classes/join`, hệ thống lấy **PostgreSQL transaction-scoped advisory lock theo `class_id`** (`pg_advisory_xact_lock`) trước khi đếm sĩ số hiện hành để chặn tuyệt đối race condition vượt `classes.max_students`.
  - Sinh viên bắt buộc có bản ghi `status = 'enrolled'` thuộc lớp `is_active = true` của môn `is_active = true` mới được khởi tạo phiên luyện tập `MF-01` hoặc thi thử `MF-02` (`StudentCourseAccess` $\to$ trả **`HTTP 403 Forbidden`** nếu chưa ghi danh).

---

### 3.3. Phân hệ 3: Barem Đánh giá & Tiêu chuẩn Rubric (MF-03)

#### Bảng `rubrics`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính barem |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học áp dụng |
| `name` | `varchar(200)` | NOT NULL | Tên barem chấm điểm |
| `description` | `text` | NULLABLE | Mô tả mục tiêu đánh giá |
| `total_max_score` | `numeric(4,2)` | NOT NULL, Default `10.00`, CHECK `total_max_score = 10.00` | **Quy tắc sắt: Bắt buộc = 10.00đ** |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái sử dụng |

#### Bảng `rubric_criteria`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính tiêu chí |
| `rubric_id` | `uuid` | FK `rubrics(id)` ON DELETE CASCADE | Thuộc barem nào |
| `criterion_name` | `varchar(200)` | NOT NULL | Tên tiêu chí đánh giá |
| `description` | `text` | NULLABLE | Hướng dẫn chấm chi tiết |
| `max_score` | `numeric(4,2)` | NOT NULL, CHECK `max_score > 0` | Điểm tối đa của tiêu chí |
| `weight` | `numeric(3,2)` | NOT NULL, CHECK `weight > 0 AND weight <= 1` | Trọng số tiêu chí trong barem |
| `bloom_level` | `varchar(20)` | CHECK in (`Remember`, `Understand`, `Apply`, `Analyze`, `Evaluate`, `Create`) | Bậc nhận thức Bloom |
| `order_index` | `int` | NOT NULL, Default `1` | Thứ tự hiển thị |

---

### 3.4. Phân hệ 4: Kho Câu hỏi & Luyện tập Tự do (MF-01)

#### Bảng `practice_questions`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính câu hỏi luyện tập |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học trực thuộc |
| `rubric_id` | `uuid` | FK `rubrics(id)` ON DELETE RESTRICT | Barem đánh giá tương ứng |
| `clo_id` | `uuid` | NULLABLE, FK `course_clos(id)` ON DELETE SET NULL | Chuẩn đầu ra học phần (CLO 3NF) liên kết trực tiếp với câu hỏi luyện tập |
| `title` | `varchar(300)` | NOT NULL | Tiêu đề câu hỏi |
| `content` | `text` | NOT NULL | Nội dung đề bài |
| `sample_answer` | `text` | NULLABLE | Câu trả lời mẫu chuẩn mực (Model Answer >= 50 ký tự) hiển thị cho sinh viên học tập |
| `key_points` | `jsonb` | NOT NULL, Default `'[]'::jsonb` | Danh sách các ý chính bắt buộc phải có |
| `difficulty` | `varchar(20)` | NOT NULL, CHECK in (`easy`, `medium`, `hard`) | Độ khó câu hỏi |
| `bloom_level` | `varchar(20)` | NOT NULL, CHECK in 6 mức Bloom | Bậc nhận thức Bloom (1 đến 6) |
| `source` | `varchar(20)` | NOT NULL, Default `'manual'`, CHECK in (`'manual'`, `'ai_generated'`) | Nguồn gốc tạo câu hỏi: `'manual'` (soạn thủ công) hoặc `'ai_generated'` (sinh tự động bằng AI từ CLO môn học) |
| `approval_status` | `varchar(20)` | NOT NULL, Default `'DRAFT'`, CHECK in (`'DRAFT'`, `'SUBMITTED_FOR_REVIEW'`, `'APPROVED'`, `'NEEDS_REVISION'`, `'REJECTED'`) | Trạng thái thẩm định phê duyệt: Dự thảo, Đã gửi Bộ môn, Đã phê duyệt, Yêu cầu chỉnh sửa, Từ chối |
| `submitted_by` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Giảng viên đệ trình câu hỏi lên Bộ Môn thẩm định |
| `approved_by` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Trưởng Bộ Môn thẩm định và phê duyệt |
| `review_notes` | `text` | NULLABLE | Nhận xét, hướng dẫn chỉnh sửa hoặc căn cứ phê duyệt của Trưởng Bộ Môn |
| `has_follow_up` | `boolean` | NOT NULL, Default `false` | Cho phép hỏi xoáy thêm câu phụ |
| `follow_up_prompt` | `text` | NULLABLE | Nội dung gợi ý câu hỏi xoáy A2 |
| `image_url` | `varchar(1000)` | NULLABLE | URL hình ảnh / sơ đồ kỹ thuật (UML, ERD, Kiến trúc, UI) lưu trữ Cloudflare R2 / Server |
| `image_description` | `text` | NULLABLE | Mô tả chi tiết hình ảnh của Giảng viên phục vụ hỗ trợ AI Multimodal đối chiếu CoT và accessibility |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái hiển thị |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo câu hỏi |

#### Bảng `practice_sessions`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính phiên luyện tập |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên thực hiện |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học luyện tập |
| `practice_mode` | `varchar(20)` | NOT NULL, CHECK in (`per_question`, `full_session`) | Chế độ luyện từng câu (`per_question` On-Demand) hay cả đề tiến trình (`full_session`) |
| `started_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm bắt đầu phiên luyện tập |
| `completed_at` | `timestamptz` | NULLABLE | Thời điểm hoàn thành phiên |
| `status` | `varchar(20)` | NOT NULL, Default `'in_progress'`, CHECK in (`'in_progress'`, `'completed'`, `'abandoned'`, `'timed_out'`) | Trạng thái phiên: đang làm, đã hoàn thành, bỏ dở, hoặc quá hạn timeout không tương tác |
| `last_activity_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tương tác gần nhất của sinh viên (tạo phiên, bốc câu tiếp theo `POST /next-question`, nộp câu trả lời), phục vụ kiểm soát Lazy Timeout 5 phút không tương tác |
| `selected_difficulties` | `jsonb` | NOT NULL, Default `'[]'::jsonb` | Mảng JSON lưu trữ tổ hợp mức độ khó sinh viên đã chọn (ví dụ: `["easy"]`, `["easy", "medium"]`, `["easy", "medium", "hard"]`) phục vụ thuật toán bốc đề On-Demand chặn 3 câu liên tiếp cùng mức |
| `total_score` | `numeric(4,2)` | NULLABLE, CHECK `total_score IS NULL OR (total_score >= 0.00 AND total_score <= 10.00)` | Điểm trung bình tổng kết của phiên luyện tập (lưu trữ trực tiếp chuẩn 3NF giúp truy vấn lịch sử $O(1)$) |

#### Bảng `practice_answers`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính câu trả lời |
| `session_id` | `uuid` | FK `practice_sessions(id)` ON DELETE CASCADE | Phiên luyện tập |
| `question_id` | `uuid` | FK `practice_questions(id)` ON DELETE RESTRICT | Câu hỏi được trả lời |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên nộp bài |
| `answer_text` | `text` | NOT NULL | Văn bản câu trả lời sau Buffer (mặc định 60s cho MF-01 hoặc theo cấu hình môn, Zero-R2) |
| `order_index` | `int` | NOT NULL, Default `1`, CHECK `order_index >= 1` | Thứ tự câu hỏi / lượt trả lời trong phiên luyện tập (phục vụ thuật toán Anti-3-Consecutive và hiển thị lịch sử) |
| `is_follow_up` | `boolean` | NOT NULL, Default `false` | Có phải câu trả lời cho câu hỏi xoáy đào sâu |
| `parent_answer_id` | `uuid` | NULLABLE, FK `practice_answers(id)` ON DELETE SET NULL | Liên kết câu trả lời gốc nếu là câu phụ |
| `follow_up_index` | `int` | NOT NULL, Default `0`, CHECK `follow_up_index >= 0 AND follow_up_index <= 5` | Thứ tự lượt hỏi phụ (0 = câu chính, 1..5 = câu hỏi phụ đào sâu khi $4.0 \le \text{Score} \le 8.0$) |
| `prompt_text` / `follow_up_prompt` | `text` | NULLABLE | Nội dung câu hỏi phụ được hỏi tại lượt này |
| `status` | `varchar(20)` | NOT NULL, CHECK in (`pending`, `grading`, `graded`, `failed`) | Trạng thái chấm điểm |
| `submitted_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm nộp bài |

- **Partial Unique Indexes & Check Constraint chống nộp trùng câu chính / câu phụ (`MF-01`):**
  - `uq_practice_answers_main_per_question`: `UNIQUE (session_id, question_id) WHERE is_follow_up = false` — chặn nộp đúp câu trả lời chính cho cùng một câu hỏi trong phiên luyện tập.
  - `uq_practice_answers_followup_per_index`: `UNIQUE (parent_answer_id, follow_up_index) WHERE is_follow_up = true` — chặn nộp đúp cùng một chỉ mục câu hỏi phụ trên cùng câu chính.
  - `ck_practice_answers_follow_up_parent`: `CHECK ((is_follow_up = false AND parent_answer_id IS NULL) OR (is_follow_up = true AND parent_answer_id IS NOT NULL))` — khóa chặt tính toàn vẹn quan hệ cha–con 3NF giữa câu chính và câu hỏi phụ.

#### Bảng `ai_evaluations`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính đánh giá AI |
| `student_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Khóa ngoại trực diện tới sinh viên chủ sở hữu bản đánh giá (phục vụ truy xuất O(log N) trên Student Dashboard không cần multi-table OR JOIN) |
| `answer_type` | `varchar(20)` | NOT NULL, Default `'practice'`, CHECK in (`'practice'`, `'mock_exam'`, `'exam'`, `'in_class'`) | Phân định luồng đánh giá AI: Luyện tập (`practice`), Thi thử (`mock_exam`), Thi thật (`exam`), Ca thi trên lớp (`in_class`) |
| `practice_answer_id` | `uuid` | NULLABLE, FK `practice_answers(id)` ON DELETE CASCADE | Câu trả lời luyện tập (MF-01) |
| `mock_exam_answer_id` | `uuid` | NULLABLE, FK `mock_exam_answers(id)` ON DELETE CASCADE | Câu trả lời thi thử (MF-02) |
| `exam_submission_id` | `uuid` | NULLABLE, FK `exam_question_submissions(id)` ON DELETE CASCADE | Bài nộp câu hỏi thi thật (MF-04) |
| `in_class_submission_id` | `uuid` | NULLABLE, FK `in_class_exam_submissions(id)` ON DELETE CASCADE | Bài nộp câu hỏi ca thi trên lớp (MF-05) |
| `total_score` | `numeric(4,2)` | NOT NULL | Tổng điểm AI chấm theo barem 10.0đ |
| `feedback` | `text` | NOT NULL | Nhận xét sư phạm tổng thể |
| `confidence_score` | `numeric(3,2)` | NOT NULL, CHECK `confidence_score >= 0.00 AND confidence_score <= 1.00` | Hệ số tin cậy của AI |
| `cot_trace` | `text` | NOT NULL | Chuỗi tư duy suy luận Chain-of-Thought 3 bước của Gemini phục vụ Evidence Panel |
| `follow_up_prompt` | `text` | NULLABLE | Câu hỏi phụ tiếp theo do AI sinh động từ câu trả lời của sinh viên (nếu có) |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm đánh giá |
| (CHECK XOR) | `ck_ai_evaluations_xor` | CHECK `(practice_answer_id IS NOT NULL)::int + (mock_exam_answer_id IS NOT NULL)::int + (exam_submission_id IS NOT NULL)::int + (in_class_submission_id IS NOT NULL)::int = 1` | **Ràng buộc 3NF XOR 4 luồng:** Mỗi bản ghi đánh giá AI chỉ thuộc về duy nhất 1 trong 4 luồng (MF-01, MF-02, MF-04 hoặc MF-05) |

- **Check Constraints:** `ck_ai_evaluations_type` (`answer_type IN ('practice', 'mock_exam', 'exam', 'in_class')`), `ck_ai_evaluations_score` (`total_score BETWEEN 0.00 AND 10.00`), `ck_ai_evaluations_xor` (XOR 4 luồng).
- **Chỉ mục:** `ix_ai_evaluations_student` trên `(student_id)`, `ix_ai_evaluations_in_class_submission` trên `(in_class_submission_id)`, `ix_ai_evaluations_practice_answer` trên `(practice_answer_id)`, `uq_ai_evaluations_exam_submission` trên `(exam_submission_id) WHERE exam_submission_id IS NOT NULL`, `ix_ai_evaluations_mock_exam_answer` trên `(mock_exam_answer_id)`.

#### Bảng `ai_evaluation_details`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính chi tiết tiêu chí |
| `evaluation_id` | `uuid` | FK `ai_evaluations(id)` ON DELETE CASCADE | Đánh giá tổng thể trực thuộc |
| `criterion_id` | `uuid` | FK `rubric_criteria(id)` ON DELETE RESTRICT | Tiêu chí rubric đối chiếu |
| `score` | `numeric(4,2)` | NOT NULL, CHECK `score >= 0` | Điểm số đạt được |
| `comment` | `text` | NULLABLE | Nhận xét chi tiết cho tiêu chí |

---

### 3.5. Phân hệ 5: Ma trận Đề 2 Tầng, Ngân Hàng Bộ Đề Đa Học Kỳ, Hạn Ngạch & Thi Thử (`MF-02` & `MF-04 Blueprint/Bank`)

#### Bảng `course_question_types` *(MỚI `v3` + mở rộng `v4.1` — Danh mục Loại câu hỏi & 7 `QuestionArchetype`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()`, UNIQUE `(id, course_id)` | Khóa chính loại câu hỏi (đích Composite FK cùng môn) |
| `course_id` | `uuid` | NOT NULL, FK `courses(id)` ON DELETE RESTRICT | Môn học trực thuộc |
| `code` | `varchar(50)` | NULLABLE | Mã ngắn (VD: `THEORY`, `CODE_READ`, `CASE_STUDY`, `WRITING`) |
| `name` | `varchar(120)` | NOT NULL, UNIQUE `(course_id, lower(trim(name)))` | Tên hiển thị loại câu hỏi duy nhất trong cùng môn |
| `description` | `varchar(500)` | NULLABLE | Mô tả phạm vi sư phạm |
| `archetype_code` | `varchar(40)` | NOT NULL, Default `'ORAL_STANDARD'`, CHECK 7 giá trị | **`[v4.1]`** 1 trong **7 `QuestionArchetype`**: `ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `ORAL_CLOZE_READ_ALOUD`, `TEXT_WRITING`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL` (chặn đổi `409 QUESTION_TYPE_ARCHETYPE_IN_USE` khi đã tham chiếu) |
| `display_order` | `int` | NOT NULL, Default `1` | Thứ tự hiển thị |
| `is_active` | `boolean` | NOT NULL, Default `true` | Chặn xóa `409 QUESTION_TYPE_IN_USE` nếu đang bị `exam_questions`/`exam_structure_slots` tham chiếu (chỉ tắt `is_active = false`) |
| `created_by` | `uuid` | FK `users(id)` | Trưởng Bộ Môn tạo |
| `created_at` / `updated_at` | `timestamptz` | NOT NULL | Dấu thời gian kiểm toán UTC |

#### Bảng `exam_structures` *(NÂNG CẤP `v3` — Tách `MOCK` vs `OFFICIAL` & Auto-Versioning tuyến tính `v1 → v2`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()`, UNIQUE `(id, course_id)` | Khóa chính khung đề (đích Composite FK cùng môn) |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học áp dụng |
| `created_by` | `uuid` | FK `users(id)` ON DELETE RESTRICT | Trưởng Bộ Môn ban hành khung đề |
| `name` | `varchar(200)` | NOT NULL | Tên gọi cấu trúc đề |
| `structure_kind` | `varchar(20)` | NOT NULL, CHECK in (`'MOCK'`, `'OFFICIAL'`) | **`[v3]`** Cô lập hoàn toàn khung Thi thử `MF-02` (`MOCK`) khỏi Khung đề Thi thật `MF-04` (`OFFICIAL`) |
| `version` | `int` | NOT NULL, Default `1`, UNIQUE `(course_id, version)` (`OFFICIAL`) | **`[v3]`** Phiên bản khung đề (`v1 → v2` tự động khi đã bị bộ đề/phân công/kỳ thi tham chiếu) |
| `parent_structure_id` | `uuid` | NULLABLE, UNIQUE, FK `exam_structures(id)` | **`[v3]`** Chuỗi kế thừa tuyến tính chống rẽ nhánh |
| `easy_count` / `medium_count` / `hard_count` | `int` | NOT NULL, Default `0` | Tổng hợp phân bổ độ khó |
| `total_questions` | `int` | NOT NULL, CHECK `total_questions > 0` | Tổng số Slot câu hỏi |
| `duration_minutes` | `int` | NOT NULL, CHECK `duration_minutes > 0` | Tổng thời lượng làm bài (`= SUM(exam_structure_sections.duration_minutes)` với `OFFICIAL`) |
| `bloom_distribution` | `jsonb` | NOT NULL, Default `'{}'::jsonb` | Chỉ dùng cho `MOCK` (`MF-02`); **cột `slot_definitions` cũ đã bị xóa hẳn ở `v3`**, thay bằng 2 bảng 3NF `exam_structure_sections` & `exam_structure_slots` |
| `required_set_count` | `int` | NOT NULL, Default `5`, CHECK `required_set_count >= 1` | Số lượng bộ đề mục tiêu |
| `is_active` | `boolean` | NOT NULL, Default `true`, Partial UNIQUE 1 `OFFICIAL` active/môn | Chỉ duy nhất 1 bản `OFFICIAL` active cho mỗi môn tại 1 thời điểm |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo |

#### Bảng `exam_structure_sections` *(MỚI `v3` + mở rộng `v4.1` — Các Phần trong Khung đề & Đồng hồ cứng Section)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, structure_id)` | Khóa chính Phần thi (đích Composite FK cùng khung đề) |
| `structure_id` | `uuid` | NOT NULL, FK `exam_structures(id)` ON DELETE RESTRICT | Thuộc khung đề `OFFICIAL` nào |
| `order_index` | `int` | NOT NULL, UNIQUE `(structure_id, order_index)` | Thứ tự Phần (`1..M`) |
| `title` / `description` | `varchar` / `text` | `title` NOT NULL | Tên & hướng dẫn Phần thi |
| `duration_minutes` | `int` | NOT NULL, CHECK `BETWEEN 1 AND 180` | **Đồng hồ cứng tuyệt đối cấp Section (`carry-over = 0` giữa các Section ở `v4.1`)** |
| `has_strict_slot_timers` | `boolean` | NOT NULL, Default `false` | **`[v4.1]`** Bật đồng hồ cứng từng Slot bên trong Phần (mặc định `false` cho SE) |
| `allow_slot_carry_over` | `boolean` | NOT NULL, Default `false`, CHECK `(has_strict_slot_timers = true OR allow_slot_carry_over = false)` | **`[v4.1]`** Cho phép chuyển giây dư sang Slot kế tiếp **trong cùng Section** (chặn trần tại `section.deadline_utc`, không bao giờ tràn sang Phần sau) |

#### Bảng `exam_structure_slots` *(MỚI `v3` + mở rộng `v4.1` — Vị trí từng Câu, Trọng số `∑=10.00` & Quy chế thi theo Slot)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, structure_id)` | Khóa chính Slot |
| `section_id` / `structure_id` | `uuid` | Composite FK `(section_id, structure_id) → exam_structure_sections(id, structure_id)` | Gắn cứng Slot vào đúng Phần & Khung đề |
| `slot_order_in_section` / `global_order_index` | `int` | UNIQUE `(section_id, slot_order_in_section)` & UNIQUE `(structure_id, global_order_index)` | Thứ tự nội bộ Phần & toàn bài |
| `question_type_id` | `uuid` | NOT NULL, FK `course_question_types(id)` RESTRICT | Loại câu hỏi (mang theo `archetype_code`) |
| `clo_id` | `uuid` | NULLABLE, FK `course_clos(id)` RESTRICT | Chuẩn đầu ra CLO mục tiêu |
| `difficulty` / `bloom_level` | `varchar` | `difficulty IN ('easy','medium','hard')` | Độ khó & bậc Bloom mục tiêu |
| `max_points` | `numeric(4,2)` | NOT NULL, `SUM(max_points) = 10.00` toàn khung đề | Trọng số quy đổi điểm tối đa của Slot (khóa ở Validator & EF Interceptor) |
| `input_mode` / `transcript_buffer_seconds` | `varchar` / `int` | CHECK `VoiceOnly => NULL`; `VoiceWithTranscriptEdit => 10..300` | Phương thức trả lời & đệm sửa STT (đã chuyển 100% từ EO sang TBM tại cấp Slot) |
| `has_follow_up` / `max_follow_up_questions` | `boolean` / `int` | CHECK `false => 0`; `true => 1..5` (`TEXT_WRITING` bắt buộc `false`) | Cấu hình Follow-up theo từng Slot |
| `duration_seconds` / `prep_seconds` | `int` NULL | **`[v4.1]`** `>= 15` nếu Section bật strict timer ($\sum \le$ phút Phần); `prep_seconds` `0..600` | Đồng hồ cứng cấp Slot & thời gian đọc chuẩn bị |
| `min_sub_items` / `max_sub_items` | `int` | **`[v4.1]`** Default `0`, `0..20` (`STIMULUS_MULTI_ORAL` & `AUDIO_PROMPT_ORAL` bắt buộc `min >= 1`) | Hành lang số câu hỏi con TBM khóa cho GV |
| `context_source_slot_id` | `uuid` NULL | **`[v4.1]`** Composite FK `(context_source_slot_id, structure_id) → exam_structure_slots(id, structure_id)`, `<> id`, DAG `< global_order_index` | Trỏ tới Slot nguồn đứng trước để đối chiếu chéo (`ORAL_REPRODUCTION` / `CROSS_BLOCK_CHECK`, cấm vòng lặp) |
| `grading_mode` | `varchar(30)` | **`[v4.1]`** CHECK in (`TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC`, `TEXT_RUBRIC`, `CROSS_BLOCK_CHECK`) | Khóa cứng theo ma trận tương thích `archetype_code ↔ grading_mode` |
| `max_audio_plays` / `allow_notepad` / `keep_stimulus_visible` | `int` NULL / `boolean` | **`[v4.1]`** `max_audio_plays IN 1..5`; `allow_notepad` default `false`; `keep_stimulus_visible` default `true` | Giới hạn lượt nghe Audio (bắt buộc câu kho có `audio_object_key`), bật Notepad & giữ/ẩn ngữ liệu |

#### Bảng `exam_authoring_assignments` *(NÂNG CẤP `v3` — Phân công GV soạn đề bổ sung kho đầu kỳ hoặc gắn kỳ thi)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, structure_id)` | Khóa chính phân công soạn đề |
| `course_id` / `structure_id` | `uuid` | Composite FK `(structure_id, course_id) → exam_structures(id, course_id)` | Khóa cùng môn & cùng phiên bản khung đề |
| `session_id` | `uuid` NULL | FK `official_exam_sessions(id)` | `NULL` = giao soạn bổ sung kho đầu kỳ; `NOT NULL` = gắn kỳ thi cụ thể |
| `lecturer_id` / `assigned_by` | `uuid` | FK `users(id)` | Giảng viên được giao & Trưởng BM phân công |
| `set_count` / `deadline` / `notes` / `assigned_at` | `int` / `timestamptz` / `varchar` | `set_count >= 1` | Số bộ đề giao, hạn nộp và ghi chú |

#### Bảng `exam_sets` *(NÂNG CẤP `v3` — Ngân hàng Bộ Đề theo Môn, đã gỡ `session_id`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()`, UNIQUE `(id, structure_id, course_id)` | Khóa chính bộ đề trong Ngân hàng môn |
| `structure_id` / `course_id` | `uuid` | Composite FK `(structure_id, course_id) → exam_structures(id, course_id)` | Gắn chặt bộ đề với đúng phiên bản khung đề của môn (**đã xóa cột `session_id` cũ ở `v3`**, bàn giao vào kỳ qua `official_exam_session_sets`) |
| `assignment_id` | `uuid` NULL | Composite FK `(assignment_id, structure_id) → exam_authoring_assignments(id, structure_id)` | `NULL` = GV **chủ động soạn bộ đề** nạp thẳng vào Ngân hàng môn |
| `set_code` | `varchar(50)` | NOT NULL, Partial UNIQUE `(course_id, set_code)` active | Mã định danh bộ đề thi (ví dụ: `SWP391-SET-01`) |
| `status` | `varchar(30)` | NOT NULL, Default `'DRAFT'`, CHECK in (`'DRAFT'`, `'SUBMITTED_FOR_REVIEW'`, `'OFFICIAL'`, `'NEEDS_REVISION'`, `'REJECTED'`) | Vòng đời phê duyệt bộ đề vào Ngân hàng (`OFFICIAL` đủ điều kiện bàn giao qua `official_exam_session_sets`) |
| `created_by` / `approved_by` | `uuid` | FK `users(id)` | Giảng viên biên soạn & Trưởng BM thẩm định phê duyệt |
| `review_notes` / `submitted_at` / `approved_at` / `generated_at` | `text` / `timestamptz` | NULLABLE / NOT NULL | Nhận xét duyệt và dấu thời gian |
| `is_sample_set` | `boolean` | NOT NULL, Default `false`, Partial UNIQUE 1 active/structure (`uq_exam_sets_active_sample_structure`) | Bộ **Đề mẫu** do TBM ban hành; mọi câu trong đề mẫu luôn bị ẩn khỏi pool chọn |
| `is_active` | `boolean` | NOT NULL, Default `true` | Trạng thái hoạt động |

#### Bảng `exam_set_questions` *(NÂNG CẤP `v3` — Mapping 1–1 từng Paper Copy với đúng Slot)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính liên kết |
| `exam_set_id` | `uuid` | FK `exam_sets(id)` ON DELETE CASCADE | Bộ đề thi trực thuộc |
| `exam_question_id` | `uuid` | FK `exam_questions(id)` ON DELETE RESTRICT | Bản `PaperCopy` niêm phong (clone độc lập cả `exam_question_items` khi chọn từ ngân hàng read-only) |
| `structure_slot_id` | `uuid` | FK `exam_structure_slots(id)`, Partial UNIQUE `(exam_set_id, structure_slot_id)` | **`[v3]`** Gắn chặt 1–1 câu hỏi với đúng Slot để đọc `max_points`, `input_mode`, `grading_mode`, timer & follow-up |
| `source_question_id` / `is_bank_question` | `uuid` NULL / `boolean` | Tracking câu gốc | Dấu vết câu gốc trong ngân hàng (`is_bank_question = true` khóa read-only) |
| `order_index` | `int` | NOT NULL, UNIQUE `(exam_set_id, order_index)` | Thứ tự xuất hiện trong bộ đề |
| (Covering UNIQUE) | `uq_exam_set_questions` | UNIQUE `(exam_set_id, exam_question_id) INCLUDE (structure_slot_id, order_index)` | Chống trùng câu & tăng tốc Index-Only Scan khi tra cứu trọng số Slot |

#### Bảng `official_exam_session_sets` *(MỚI `v3` — Bàn giao & Thu hồi Bộ đề Đa học kỳ cho Kỳ thi `FE`/`RE`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi bàn giao (là đích FK 3NF của `student_exam_tickets.session_set_id`) |
| `session_id` / `semester_id` / `course_id` | `uuid` | Composite FK `(session_id, semester_id, course_id) → official_exam_sessions(id, semester_id, course_id)` | Khóa cứng chống bàn giao chéo môn / chéo học kỳ tại tầng PostgreSQL |
| `exam_set_id` / `structure_id` | `uuid` | Composite FK `(exam_set_id, structure_id, course_id) → exam_sets(id, structure_id, course_id)` | Khóa phiên bản khung đề đi cùng bộ đề |
| `source_type` | `varchar(20)` | NOT NULL, CHECK in (`'FROM_BANK'`, `'NEW_AUTHORED'`) | Phân biệt đề lấy từ kho cũ vs đề mới soạn |
| `handed_over_by` / `handed_over_at` | `uuid` / `timestamptz` | NOT NULL | Trưởng BM thực hiện bàn giao & thời điểm |
| `revoked_at` / `revoked_by` / `revoke_reason` | `timestamptz` / `uuid` / `varchar` | CHECK `(revoked_at IS NULL OR (revoked_at >= handed_over_at AND revoked_by IS NOT NULL AND length(trim(revoke_reason)) > 0))` | Audit thu hồi đề trước khi phát vé (`409 EXAM_SET_IN_USE_BY_TICKET` nếu đã phát vé) |
| (Partial UNIQUE) | `uq_session_sets_semester_exam_set` | UNIQUE `(semester_id, exam_set_id) WHERE revoked_at IS NULL` | **Chặn dùng trùng 1 bộ đề trong cùng học kỳ (`FE` vs `RE`)**; học kỳ khác được tái sử dụng có kiểm soát |

#### Bảng `mock_exam_quotas` (Hạn ngạch Thi Thử Ngày Theo Môn)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi hạn ngạch thi thử |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên thực hiện thi thử |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học thi thử áp dụng hạn ngạch |
| `quota_date` | `date` | NOT NULL | Ngày áp dụng hạn ngạch thi thử (GMT+7) |
| `used_count` | `int` | NOT NULL, Default `0`, CHECK `used_count >= 0` | Số lượt thi thử đã sử dụng trong ngày (đối chiếu `courses.max_mock_exams_per_day`, vượt trả `HTTP 429 QUOTA_EXCEEDED`) |
| `updated_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm cập nhật số lượt thi gần nhất |
| (UNIQUE) | `uq_mock_exam_quotas` | UNIQUE `(student_id, course_id, quota_date)` | Mỗi sinh viên chỉ có 1 bản ghi hạn ngạch cho mỗi môn trong một ngày |

#### Bảng `mock_exam_sessions` *(NÂNG CẤP `v3`: đã gỡ cột chết `exam_set_id`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính phiên thi thử |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên tham gia thi thử (bắt buộc đã `enrolled` lớp active của môn active $\to$ `HTTP 403`) |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học thi thử (bắt buộc đã có `exam_structures` `structure_kind = 'MOCK'` active $\to$ thiếu trả `HTTP 409`; câu hỏi bốc từ `practice_questions`, cô lập tuyệt đối `exam_questions`; **cột `exam_set_id` giả đã gỡ ở `v3`**) |
| `has_follow_up` | `boolean` | NOT NULL, Default `false` | Chế độ thi thử do sinh viên chủ động chọn (`true`: bù điểm qua `ComputeEffectiveQuestionScore`) |
| `started_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm bắt đầu (Server-Authoritative Master Timer) |
| `expires_at` / `expected_end_time` | `timestamptz` | NOT NULL | Thời điểm dự kiến kết thúc (cộng bù thời gian tạm dừng tối đa `15 phút`) |
| `paused_at` | `timestamptz` | NULLABLE | Thời điểm phiên thi thử đang tạm dừng đồng hồ (`POST .../pause` & `POST .../resume`) |
| `submitted_at` | `timestamptz` | NULLABLE | Thời điểm thực tế nộp bài |
| `total_score` | `numeric(4,2)` | NULLABLE | Tổng điểm thi thử đạt được |
| `scorecard_json` | `jsonb` | NULLABLE | Instant Feedback Scorecard chi tiết theo CLO & Rubric lưu Lịch sử thi |
| `status` | `varchar(20)` | NOT NULL, Default `'in_progress'`, CHECK in (`'in_progress'`, `'submitted'`, `'graded'`, `'abandoned'`) | Trạng thái phiên thi thử |

#### Bảng `mock_exam_answers`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính câu trả lời thi thử |
| `session_id` | `uuid` | FK `mock_exam_sessions(id)` ON DELETE CASCADE | Phiên thi thử trực thuộc |
| `question_id` | `uuid` | FK `practice_questions(id)` ON DELETE RESTRICT | Khóa ngoại trỏ sang kho câu hỏi luyện tập chung (`practice_questions`) |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên nộp câu trả lời |
| `answer_text` | `text` | NOT NULL | Văn bản câu trả lời sau màn hình đệm |
| `is_follow_up` | `boolean` | NOT NULL, Default `false` | Có phải câu hỏi phụ Follow-up theo ngữ cảnh |
| `status` | `varchar(20)` | NOT NULL, Default `'answered'`, CHECK in (`'answered'`, `'graded'`) | Trạng thái chấm điểm câu trả lời |
| `score` | `numeric(4,2)` | NULLABLE | Điểm câu hỏi thi thử |
| `submitted_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm nộp câu trả lời |

---

### 3.6. Phân hệ 6: Thi thật BYOD Desktop Kiosk (`v3 + v4.1`), Đồng hồ 2 Tầng & Thẩm định Giảng viên (`MF-04`)

#### Bảng `exam_questions` *(NÂNG CẤP `v3 + v4.1` — Kho câu hỏi thi bảo mật, Private R2 `audio_object_key`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính câu hỏi thi |
| `course_id` | `uuid` | FK `courses(id)` ON DELETE CASCADE | Môn học trực thuộc |
| `question_type_id` | `uuid` | NOT NULL, Composite FK `(question_type_id, course_id) → course_question_types(id, course_id)` | **`[v3]`** Loại câu hỏi thi thật (chặn gán chéo môn) |
| `clo_id` | `uuid` | NULLABLE, Composite FK `(clo_id, course_id) → course_clos(id, course_id)` | Chuẩn đầu ra học phần 3NF (chặn gán chéo môn) |
| `structure_id` | `uuid` | NULLABLE, FK `exam_structures(id)` ON DELETE SET NULL | Khung đề tham chiếu |
| `rubric_id` | `uuid` | FK `rubrics(id)` ON DELETE RESTRICT | **Bất biến `1 ExamQuestion = 1 Rubric gốc (∑ = 10.0)`** xuyên suốt cả 7 Archetypes |
| `is_paper_copy` / `origin_question_id` | `boolean` / `uuid` NULL | Bản sao niêm phong trong bộ đề | Khi chọn câu ngân hàng (`is_bank_question = true`), khóa cứng read-only và clone thành `PaperCopy` + clone toàn bộ `exam_question_items` |
| `title` / `content` / `sample_answer` / `key_points` | `varchar` / `text` / `jsonb` | `sample_answer >= 50` ký tự | Đề bài, ngữ liệu đọc/Case Study, đáp án mẫu bí mật & ý chính |
| `difficulty` / `bloom_level` / `source` | `varchar` | `manual` \| `ai_generated` | Độ khó, bậc Bloom, nguồn gốc |
| `approval_status` / `bank_curation_status` | `varchar(30)` | `BANK_READY \| PENDING_CURATION \| CURATED_INTO_BANK \| EXCLUDED_FROM_BANK` | Trạng thái duyệt câu & trạng thái tổng hợp lọc trùng `pg_trgm` (`70–79%` vàng / `≥ 80%` đỏ) nạp kho kỳ sau |
| `submitted_by` / `approved_by` / `approved_at` / `review_notes` | `uuid` / `timestamptz` / `text` | Audit duyệt đề UTC | Dấu vết gửi/duyệt câu hỏi (`GET /api/v1/questions/my-approved`) |
| `image_url` / `image_description` | `varchar` / `text` | Ảnh sơ đồ `<= 5MB` | Hình ảnh/sơ đồ kỹ thuật cho Gemini Multimodal CoT |
| `audio_object_key` | `varchar(500)` NULL | **`[v4.1]`** R2 Private Key (`exam-media/questions/...`) | **Bảo mật tuyệt đối: KHÔNG lưu cột public `audio_url` chống lộ đề!** Chỉ cấp Presigned GET URL `TTL = 5 phút` tại Lobby/Preview; bắt buộc `NOT NULL` khi lọc kho cho Slot bật `max_audio_plays` |
| `authoring_config_json` | `jsonb` NULL | **`[v4.1]`** Tối đa 8 KB | Tham số phụ theo Archetype (VD: Cloze blanks, Writing `minWords`/`maxWords`, Roleplay persona & `fallbackAssistantLines`) |
| `is_active` / `is_deleted` / `created_at` | `boolean` / `timestamptz` | Soft-delete bảo toàn lịch sử | Trạng thái hoạt động |

#### Bảng `exam_question_items` *(MỚI `+1` của `v4.1` — Câu hỏi con 8 cột thuần 3NF)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, exam_question_id)` | Khóa chính câu hỏi con (đích Composite FK từ `exam_question_submissions`) |
| `exam_question_id` | `uuid` | NOT NULL, FK `exam_questions(id)` ON DELETE RESTRICT | Câu hỏi gốc sở hữu (Index `ix_exam_question_items_question` tăng tốc lọc kho theo `COUNT(items) BETWEEN min AND max`) |
| `order_index` | `int` | NOT NULL, UNIQUE `(exam_question_id, order_index)`, CHECK `order_index >= 1` | Thứ tự câu hỏi con (`1..N`) |
| `prompt_text` | `text` | NOT NULL | Nội dung câu hỏi con |
| `expected_answer` | `text` | NULLABLE | Đáp án chuẩn gợi ý cho câu con |
| `scoring_notes` | `text` | NULLABLE | 1 dòng mô tả tiêu chí/bán phần bổ sung *(KHÔNG có `rubric_id` riêng, KHÔNG có timer riêng)* |
| `internal_weight` | `numeric(5,2)` | NOT NULL, Default `1.00`, CHECK `internal_weight > 0` | Trọng số nội bộ để tính điểm trung bình trọng số chính xác cao `OfficialExamScoreAggregator` |
| `prompt_tts_audio_key` | `varchar(500)` | NULLABLE | R2 private key chứa file audio TTS sinh sẵn 1 lần khi duyệt cho riêng `AUDIO_PROMPT_ORAL` (các kiểu khác `NULL`; cấp Presigned GET 5p tại Lobby) |

#### Bảng `official_exam_sessions` *(NÂNG CẤP `v3` — Gộp 8 cột từ `exam_preparations`, gỡ 4 cột MF-04 cũ)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, semester_id)`, UNIQUE `(id, semester_id, course_id)` | Khóa chính kỳ thi chính thức (đích Composite FK bàn giao bộ đề) |
| `course_id` / `semester_id` | `uuid` | FK `courses(id)`, `semesters(id)` | Môn học & học kỳ tổ chức thi |
| `exam_structure_id` | `uuid` | NULLABLE, FK `exam_structures(id)` | Phiên bản khung đề `OFFICIAL` áp dụng |
| `title` / `exam_date` / `status` | `varchar` / `date` | `status IN ('scheduled','in_progress','grading','auditing','concluded','cancelled')` | Tiêu đề, ngày thi và trạng thái kỳ thi |
| `exam_attempt_type` | `varchar(10)` | NOT NULL, Default `'FE'`, CHECK in (`'FE'`, `'RE'`), UNIQUE `(semester_id, course_id, exam_attempt_type)` | Phân tách 2 đợt độc lập `FE` (thi lần 1) và `RE` (thi lại) |
| `required_set_count` / `reuse_percent` | `int` | **`[v3 gộp từ exam_preparations]`** `reuse_percent IN 10..50` | Số bộ đề yêu cầu & giới hạn tỷ lệ tái sử dụng từ kho kỳ cũ |
| `preparation_deadline` / `preparation_notes` / `preparation_requested_by` / `preparation_requested_at` / `handed_over_at` / `handed_over_by` | `timestamptz` / `varchar` / `uuid` | **`[v3 gộp 8 cột chuẩn bị đề]`** | Một nguồn sự thật duy nhất cho yêu cầu chuẩn bị & bàn giao đề (**Strict Gate Q7:** yêu cầu $\ge 1$ ca thi active trước khi tạo yêu cầu chuẩn bị đề) |
| `created_by` / `created_at` | `uuid` / `timestamptz` | Khảo thí khởi tạo | *(4 cột `exam_input_mode`, `transcript_buffer_seconds`, `has_follow_up`, `max_follow_up_questions` đã gỡ khỏi bảng này ở `v3` và chuyển về `exam_structure_slots`)* |

#### Bảng `official_exam_candidates` (Danh sách Thí sinh đủ điều kiện dự thi theo Môn & Lần thi `FE`/`RE`)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, student_id)` | Khóa chính bản ghi thí sinh dự thi (đích Composite FK 1–1 từ `student_exam_tickets` chống 1 SV nhận 2 vé ở 2 phòng cùng kỳ `FE`) |
| `session_id` | `uuid` | NOT NULL, FK `official_exam_sessions(id)` ON DELETE CASCADE | Kỳ thi `(Course, Semester, FE/RE)` |
| `student_id` | `uuid` | NOT NULL, FK `users(id)` ON DELETE RESTRICT | Sinh viên đủ điều kiện dự thi được Khảo thí import từ Excel/CSV (chỉ cần `MSSV`) |
| `imported_by` / `imported_at` | `uuid` / `timestamptz` | Kiểm toán import | Cán bộ Khảo thí & thời điểm import |
| (UNIQUE) | `uq_official_exam_candidates_session_student` | UNIQUE `(session_id, student_id)` | Mỗi sinh viên chỉ xuất hiện tối đa 1 lần trong 1 đợt `(Môn, FE/RE)` |

#### Bảng `real_exam_session_shifts` (Kíp / Phòng thi chi tiết — `max_seats` chuẩn `24`, trần `1..40`)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính phòng/kíp thi |
| `session_id` | `uuid` | FK `official_exam_sessions(id)` ON DELETE CASCADE | Kỳ thi trực thuộc |
| `shift_name` / `room_lab` | `varchar(100)` / `varchar(50)` | NOT NULL | Tên ca thi & mã phòng thi |
| `max_seats` | `int` | NOT NULL, Default `24`, CHECK `max_seats BETWEEN 1 AND 40` | Chuẩn **24 SV/phòng**, trần vật lý 40, khóa bảo vệ `ShiftMutationGuard` |
| `start_time` / `end_time` | `timestamptz` | CHECK `end_time > start_time` | Khung giờ thi (`>= blueprintDurationMinutes`, ngược lại trả `422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT`) |
| `proctor_user_id` / `examiner_user_id` | `uuid` NULL | FK `users(id)`, `proctor <> examiner` | Giám thị coi thi & Giảng viên làm **"Giám khảo"** hậu kiểm (loại trừ 100% khi phân công phúc khảo) |
| `is_exam_published` / `published_at` / `status` / `certificate_hash` | `boolean` / `timestamptz` / `varchar` | `certificate_hash` SHA-256 QR PKI | Trạng thái mở đề, trạng thái ca thi & mã băm chứng thư bảng điểm PDF ký số PKI |

#### Bảng `student_exam_tickets` *(NÂNG CẤP `v3` — Thuần 3NF `session_set_id`, `candidate_id`, BYOD `device_id` & mốc thời gian server)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính vé thi |
| `shift_id` | `uuid` | FK `real_exam_session_shifts(id)` ON DELETE CASCADE | Phòng/ca thi |
| `student_id` | `uuid` | FK `users(id)`, UNIQUE `(shift_id, student_id)` | Thí sinh tham gia thi |
| `candidate_id` | `uuid` | **`[v3]`** UNIQUE `(candidate_id)` + Composite FK `(candidate_id, student_id) → official_exam_candidates(id, student_id)` | **Chặn tuyệt đối 1 SV nhận 2 vé ở 2 phòng khác nhau trong cùng kỳ `FE`/`RE`** |
| `session_set_id` | `uuid` NULL | **`[v3]`** FK `official_exam_session_sets(id)` RESTRICT, UNIQUE `(shift_id, session_set_id)` | **Thuần 3NF (thay `exam_set_id` cũ):** khử phụ thuộc bắc cầu & chống trùng đề trong ca *(JSON API vẫn trả `examSetId` đọc từ `SessionSet.ExamSetId` để 0% breaking change)* |
| `seat_number` | `int` | NOT NULL, UNIQUE `(shift_id, seat_number)`, CHECK `BETWEEN 1 AND 40` | Số thứ tự chỗ ngồi (`1..max_seats`) |
| `device_id` / `device_session_token_hash` / `device_unlock_count` / `last_device_unlocked_at` | `varchar` / `int` / `timestamptz` | Partial UNIQUE `(shift_id, device_id)` | **Khóa vé BYOD theo thiết bị (`oral-exam-desktop-kiosk`):** 1 thiết bị + 1 phiên active; đổi máy do Khảo thí gọi `unlock-device` |
| `ip_address` | `varchar(45)` | NULLABLE | Chỉ ghi kiểm toán (bỏ bắt buộc khớp IP vì BYOD Wi-Fi/NAT) |
| `exam_started_at` / `exam_deadline_utc` | `timestamptz` NULL | **`[v3]`** Trần thời gian tổng server-authoritative | Làm trần cứng cho mọi đồng hồ Section & Slot |
| `status` | `varchar(30)` | CHECK in (`'SCHEDULED'`, `'IN_PROGRESS'`, `'SUBMITTED'`, `'AI_GRADED'`, `'AUDITED'`, `'PUBLISHED'`, `'LOCKED'`) | Vòng đời vé thi 7 trạng thái viết HOA bất biến |
| `ai_confidence_score` / `is_suspicious` / `student_acknowledgement_status` / `is_locked` / `submitted_at` / `grades_published_at` / `checked_in_at` | numeric / boolean / varchar / timestamptz | `OneWayLock` khi `is_locked = true` | Doubt Guard, xác nhận điểm/phúc khảo, khóa một chiều và mốc công bố điểm (`grades_published_at` kiểm soát chống lộ điểm trước `publish-grades`) |

#### Bảng `ticket_section_states` *(MỚI `v3` — Đồng hồ Cứng cấp Section, `carry-over = 0` giữa các Section ở `v4.1`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, UNIQUE `(id, ticket_id)` | Khóa chính trạng thái Phần (đích Composite FK thứ 12 từ `ticket_slot_states`) |
| `ticket_id` | `uuid` | FK `student_exam_tickets(id)` ON DELETE CASCADE | Vé thi sở hữu (**Partial Covering Unique Index** `UNIQUE (ticket_id) INCLUDE (section_id, section_order_index, deadline_utc, allocated_seconds, carry_over_seconds) WHERE status = 'IN_PROGRESS'` — đúng 1 Phần đang mở & Index-Only Scan $O(1)$) |
| `section_id` / `section_order_index` | `uuid` / `int` | FK `exam_structure_sections(id)` RESTRICT, UNIQUE `(ticket_id, section_id)` & `(ticket_id, section_order_index)` | Phần thi tương ứng |
| `status` | `varchar(20)` | CHECK in (`'NOT_STARTED'`, `'IN_PROGRESS'`, `'COMPLETED'`, `'TIMED_OUT'`) | Trạng thái Phần (khóa tạm BYOD giữ nguyên `IN_PROGRESS` để Fast-Forward khi check-in lại) |
| `allocated_seconds` / `carry_over_seconds` / `unused_seconds_carried_out` | `int` | Ở `v4.1`, **`unused_seconds_carried_out = 0`** giữa các Section (`Section` đồng hồ cứng tuyệt đối!) | Thời lượng phân bổ của Phần |
| `started_at` / `deadline_utc` / `completed_at` / `completion_reason` | `timestamptz` / `varchar` | State-Machine CHECK tường minh + **`OneWayLockInterceptor`** | `MANUAL_NEXT \| SECTION_TIMEOUT \| EXAM_SUBMITTED \| TICKET_LOCKED`; ân hạn nộp bài `5s` |

#### Bảng `ticket_slot_states` *(MỚI `+2` của `v4.1` — Đồng hồ Cứng cấp Slot & Bộ đếm Lượt nghe Audio Server-Authoritative · `WITH (fillfactor = 80)`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính trạng thái Slot (gộp timer + audio counter, bỏ bảng `ticket_media_play_states` dư thừa) |
| `ticket_id` / `section_state_id` | `uuid` | **Composite FK `(section_state_id, ticket_id) → ticket_section_states(id, ticket_id) CASCADE`** | Khóa cứng Slot thuộc đúng Section & Ticket (Composite FK thứ 12) |
| `slot_id` / `slot_order_in_section` | `uuid` / `int` | FK `exam_structure_slots(id)` RESTRICT, UNIQUE `(ticket_id, slot_id)` | Slot trong khung đề |
| `status` | `varchar(20)` | CHECK in (`'NOT_STARTED'`, `'IN_PROGRESS'`, `'COMPLETED'`, `'TIMED_OUT'`) | Trạng thái Slot |
| `allocated_seconds` / `carry_over_seconds` / `unused_seconds_carried_out` | `int` NULL / `int` | `NULL` = Untimed Audio-Tracked only; `NOT NULL` = Strict Slot Timer (carry-over nội bộ Section khi `allow_slot_carry_over = true`, chặn trần `section.deadline_utc`) | Bộ đếm thời gian cấp Slot |
| `started_at` / `deadline_utc` / `completed_at` / `completion_reason` | `timestamptz` / `varchar` | **State-Machine CHECK 2 nhánh** (*Strict Timer* vs *Untimed Audio-Tracked*) + **`OneWayLockInterceptor`** | `MANUAL_NEXT \| SLOT_TIMEOUT \| SECTION_TIMEOUT \| EXAM_SUBMITTED \| TICKET_LOCKED`; ân hạn `5s` (`409 SLOT_LOCKED`) |
| `audio_play_count` / `max_audio_plays` / `last_audio_played_at` | `int` / `int` NULL / `timestamptz` | CHECK `(audio_play_count >= 0 AND (max_audio_plays IS NULL OR audio_play_count <= max_audio_plays))` | Cập nhật SQL nguyên tử chống double-click (`409 AUDIO_PLAY_LIMIT_EXCEEDED`); bảo toàn khi đổi máy BYOD |

- **Covering Index Hot-Path & HOT Updates:** `uq_ticket_slot_states_active_cover` (`UNIQUE (ticket_id) INCLUDE (slot_id, section_state_id, deadline_utc, allocated_seconds, carry_over_seconds, audio_play_count, max_audio_plays) WHERE status = 'IN_PROGRESS' AND allocated_seconds IS NOT NULL`) + **`WITH (fillfactor = 80)`**.

#### Bảng `exam_anti_cheat_logs` (Nhật ký vi phạm chống gian lận Realtime — 12 `AntiCheatEventType` + 4 loại Proctor)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính nhật ký vi phạm |
| `ticket_id` | `uuid` | FK `student_exam_tickets(id)` ON DELETE CASCADE | Vé thi của thí sinh vi phạm |
| `shift_id` | `uuid` | FK `real_exam_session_shifts(id)` ON DELETE CASCADE | Ca thi phòng thi |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Thí sinh có hành vi vi phạm |
| `event_type` | `varchar(50)` | NOT NULL | 12 loại Kiosk BYOD (`TAB_SWITCH`, `WINDOW_BLUR`, `FULLSCREEN_EXIT`, `MULTIPLE_FACES`, `VOICE_DETECTED`, `DEVICE_DISCONNECTION`, `DISALLOWED_PROCESS`, `MULTI_MONITOR`, `VM_DETECTED`, `REMOTE_CONTROL`, `AUDIO_TAMPER`, `HEARTBEAT_TIMEOUT`) + 4 loại biên bản Proctor (`VM_DETECTED`/`REMOTE_CONTROL`/`AUDIO_TAMPER` tự ép `CRITICAL`) |
| `severity` | `varchar(20)` | NOT NULL, Default `'LOW'`, CHECK in (`'LOW'`, `'MEDIUM'`, `'HIGH'`, `'CRITICAL'`) | Mức độ nghiêm trọng của vi phạm |
| `details` | `jsonb` | NOT NULL, Default `'{}'::jsonb` | Dữ liệu chi tiết sự kiện (tối đa 2000 ký tự, hỗ trợ `clientEventId` idempotent) |
| `violation_count` | `int` | NOT NULL, Default `1` | Số lần vi phạm lũy tiến (`blur > 3` tự khóa sang `LOCKED`) |
| `occurred_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm ghi nhận vi phạm |

#### Bảng `exam_question_submissions` *(NÂNG CẤP `v4.1` — Câu con, Writing Auto-Save, PG 16 `NULLS NOT DISTINCT` & `WITH (fillfactor = 80)`)*
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bài nộp |
| `ticket_id` / `exam_question_id` | `uuid` | FK `student_exam_tickets`, `exam_questions` | Vé thi & câu hỏi gốc |
| `question_item_id` | `uuid` NULL | **`[v4.1]`** **Composite FK `(question_item_id, exam_question_id) → exam_question_items(id, exam_question_id)`** | `NULL` với câu đơn; trỏ tới đúng câu con khi là `STIMULUS_MULTI_ORAL` / `AUDIO_PROMPT_ORAL` |
| `is_follow_up` / `parent_submission_id` / `follow_up_index` | `boolean` / `uuid` NULL / `int` | `follow_up_index` `0..5` | Chuỗi câu chính / câu phụ / lượt đối thoại |
| `audio_object_key` / `audio_hash_sha256` | `varchar` NULL / `varchar(64)` NULL | Cho phép `NULL` khi `written_answer_text IS NOT NULL` (`TEXT_WRITING`) | Khóa R2 private bài làm `STT_MSSV.webm` (+ `_I{itemOrder}` cho câu con) & mã băm SHA-256 (**không lưu public `audio_url`**) |
| `written_answer_text` / `draft_version` | `text` NULL / `int` Default `0` | **`[v4.1]`** Optimistic Concurrency `WHERE draft_version < @ver` (`409 STALE_DRAFT_VERSION`) | Bài viết `TEXT_WRITING` (auto-save 3s local / 45–60s DB sync khi đổi nội dung; explicit projection tách TOAST khi list) |
| `transcript_whisper` / `timestamps_whisper` / `transcript_edit_ratio` | `text` / `jsonb` / `numeric` | Bóc băng Whisper + tỷ lệ sửa đệm | Dữ liệu phiên âm & mốc thời gian phục vụ Evidence Panel |
| `ai_score` / `final_score` / `ai_confidence_score` / `is_suspicious` / `ai_feedback` / `grading_status` / `time_spent_seconds` / `submitted_at` | numeric / boolean / text / varchar / int / timestamptz | `grading_status`: `draft \| pending \| processing \| completed \| failed`; `OneWayLockInterceptor` | Điểm thang `0..10` (tự quy đổi trọng số `max_points` ở `OfficialExamScoreAggregator`) |
| (UNIQUE PG 16) | `uq_exam_submissions_ticket_q_item_fu` | **`UNIQUE (ticket_id, exam_question_id, question_item_id, follow_up_index) NULLS NOT DISTINCT`** | **Khóa chống nộp trùng 1 Index duy nhất cho cả câu đơn (`NULL`), nhiều câu con (`UUID`) & lượt follow-up/roleplay** + **`WITH (fillfactor = 80)`** |

#### Bảng `lecturer_audits` (Cổng Hậu kiểm & Thẩm định Điểm của Giảng viên)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính phiên hậu kiểm bài thi |
| `ticket_id` | `uuid` | UNIQUE, FK `student_exam_tickets(id)` ON DELETE CASCADE | Vé thi được thẩm định điểm (quan hệ 1-1) |
| `lecturer_id` | `uuid` | FK `users(id)` ON DELETE RESTRICT | Giảng viên thực hiện hậu kiểm và điều chỉnh điểm |
| `original_ai_score` | `numeric(4,2)` | NOT NULL, CHECK `original_ai_score >= 0` | Điểm số ban đầu do AI (Gemini) chấm tự động |
| `audited_score` | `numeric(4,2)` | NOT NULL, CHECK `audited_score >= 0` | Điểm số sau khi Giảng viên thẩm định/điều chỉnh |
| `override_reason` | `text` | NOT NULL | Lý do bắt buộc giải trình khi điều chỉnh điểm (bảo đảm minh bạch khảo thí) |
| `is_locked` | `boolean` | NOT NULL, Default `false` | Cờ khóa niêm phong một chiều (One-Way Lock) sau khi công bố điểm |
| `audited_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm Giảng viên hoàn tất hậu kiểm |

#### Bảng `lecturer_audit_details` (Chi tiết Điều chỉnh theo Từng Tiêu chí Rubric)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính chi tiết tiêu chí hậu kiểm |
| `audit_id` | `uuid` | FK `lecturer_audits(id)` ON DELETE CASCADE | Phiên hậu kiểm trực thuộc |
| `criterion_id` | `uuid` | FK `rubric_criteria(id)` ON DELETE RESTRICT | Tiêu chí Barem Rubric được can thiệp điều chỉnh |
| `ai_score` | `numeric(4,2)` | NOT NULL, CHECK `ai_score >= 0` | Điểm ban đầu AI chấm cho tiêu chí này |
| `audited_score` | `numeric(4,2)` | NOT NULL, CHECK `audited_score >= 0` | Điểm Giảng viên chấm lại cho tiêu chí này |
| `lecturer_comment` | `text` | NULLABLE | Nhận xét sư phạm chi tiết của Giảng viên cho tiêu chí |

#### Bảng `appeal_requests` (Phân hệ Phúc khảo bài thi nội bộ 5 bước - R7)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính đơn phúc khảo |
| `ticket_id` | `uuid` | UNIQUE, FK `student_exam_tickets(id)` ON DELETE CASCADE | Vé thi bài thi cần phúc khảo (quan hệ 1-1 tại một thời điểm) |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên nộp đơn phúc khảo (Bước 1) |
| `reason` | `text` | NOT NULL | Lý do chi tiết yêu cầu phúc khảo của sinh viên (tối thiểu 10 ký tự) |
| `desired_score` | `numeric(4,2)` | NULLABLE, CHECK `desired_score >= 0.00 AND desired_score <= 10.00` | Điểm số kỳ vọng của sinh viên khi nộp đơn |
| `regrade_lecturer_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Giảng viên chấm lại độc lập được phân công (tương ứng `assigned_lecturer_id` / `AssignedTo` trong Domain; NULL ban đầu, gán ở Bước 3) |
| `assigned_by_officer_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Cán bộ Khảo thí tiếp nhận thẩm tra và thực hiện phân công (Bước 2 & 3) |
| `assigned_at` | `timestamptz` | NULLABLE | Thời điểm Cán bộ Khảo thí phê duyệt phân công giảng viên |
| `lecturer_notes` | `text` | NULLABLE | Biên bản giải trình chi tiết của Giảng viên chấm lại trên Evidence Panel (Bước 4) |
| `proposed_score` | `numeric(4,2)` | NULLABLE, CHECK `proposed_score >= 0.00 AND proposed_score <= 10.00` | Điểm số do Giảng viên được phân công chấm lại đề xuất (Bước 4) |
| `decision_by_officer_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Cán bộ Khảo thí thẩm định & phê duyệt quyết định cuối cùng (Bước 5) |
| `decision_reason` | `text` | NULLABLE | Căn cứ pháp lý, nhận xét & lý do phê chuẩn/bác bỏ của Cán bộ Khảo thí |
| `final_score` | `numeric(4,2)` | NULLABLE, CHECK `final_score >= 0.00 AND final_score <= 10.00` | Điểm số chính thức sau phúc khảo (nếu APPROVED: mở One-Way Lock cập nhật vé thi) |
| `status` | `varchar(32)` | NOT NULL, Default `'SUBMITTED_TO_EXAM_OFFICE'`, CHECK in (`'SUBMITTED_TO_EXAM_OFFICE'`, `'ASSIGNED_TO_LECTURER'`, `'REGRADED_BY_LECTURER'`, `'APPROVED'`, `'REJECTED'`) | Trạng thái vòng đời chuẩn 5 bước của đơn phúc khảo nội bộ (R7) |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm sinh viên nộp đơn |
| `updated_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm cập nhật trạng thái đơn gần nhất |

- **5 Trạng thái Vòng đời Chuẩn (5 Standard Lifecycle Statuses - R7):**
  1. `SUBMITTED_TO_EXAM_OFFICE`: Sinh viên nộp đơn thành công (trong hạn **3 ngày** sau công bố điểm), hồ sơ chuyển tới Cán bộ Khảo thí (`examination_officer`) thẩm tra tính hợp lệ; Trưởng Bộ Môn (`department_head`) chỉ nhận thông báo in-app (FE-11) để theo dõi chuyên môn học thuật.
  2. `ASSIGNED_TO_LECTURER`: Cán bộ Khảo thí phê duyệt phân công Giảng viên chấm lại độc lập (qua `GET .../propose-allocation` và `POST .../assign-lecturer` / `batch-assign`, định mức $\le 24$ bài/GV, loại trừ 100% Giám khảo ban đầu `examiner_user_id`). Giảng viên nhận thông báo in-app.
  3. `REGRADED_BY_LECTURER`: Giảng viên chấm lại hoàn tất tái thẩm định trên Evidence Panel, nhập `proposed_score` và biên bản `lecturer_notes`.
  4. `APPROVED`: Cán bộ Khảo thí phê duyệt chấp thuận phúc khảo, kích hoạt ngoại lệ duy nhất của `OneWayLockInterceptor`, mở khóa cập nhật `final_score` vào `student_exam_tickets`.
  5. `REJECTED`: Cán bộ Khảo thí bác bỏ đơn phúc khảo, giữ nguyên điểm thi ban đầu, ghi nhận lý do tại `decision_reason`.
- **Check Constraints:**
  - `ck_appeal_requests_status`: `status IN ('SUBMITTED_TO_EXAM_OFFICE', 'ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED')`.
  - `ck_appeal_requests_desired_score`: `desired_score IS NULL OR (desired_score >= 0.00 AND desired_score <= 10.00)`.
  - `ck_appeal_requests_proposed_score`: `proposed_score IS NULL OR (proposed_score >= 0.00 AND proposed_score <= 10.00)`.
  - `ck_appeal_requests_final_score`: `final_score IS NULL OR (final_score >= 0.00 AND final_score <= 10.00)`.
- **Chỉ mục ESR & Khóa duy nhất:**
  - `uq_appeal_requests_ticket_id`: UNIQUE `(ticket_id)` — Ngăn chặn sinh viên nộp trùng lặp đơn phúc khảo khi vé thi đã có đơn đang xử lý.
  - `idx_appeal_requests_status_created`: Composite B-Tree `(status, created_at DESC)` — Hỗ trợ Cán bộ Khảo thí lọc đơn theo từng trạng thái xử lý và sắp xếp mới nhất.
  - `idx_appeal_requests_regrade_lecturer`: Composite B-Tree `(regrade_lecturer_id, status)` — Giảng viên tra cứu nhanh danh sách các bài thi được phân công chấm lại.
  - `idx_appeal_requests_student`: Composite B-Tree `(student_id, created_at DESC)` — Sinh viên tra cứu lịch sử phúc khảo trên Student Portal.
  - `idx_appeal_requests_officer_assigned`: B-Tree `(assigned_by_officer_id)`.
  - `idx_appeal_requests_officer_decided`: B-Tree `(decision_by_officer_id)`.

---

### 3.7. Phân hệ Bảo mật & Chịu lỗi: DLQ & Audit Logs

#### Bảng `dead_letter_queues` (Khu Cách ly Cứu hộ Tác vụ Lỗi — Zero Data Loss - R2)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi cách ly hàng đợi lỗi |
| `task_type` | `varchar(50)` | NOT NULL | Loại tác vụ nền gặp sự cố (ví dụ: `eval_grading`, `stt_transcription`) |
| `flow_type` | `varchar(30)` | NOT NULL, Default `'OFFICIAL_EXAM'`, CHECK in (`'PRACTICE'`, `'MOCK_EXAM'`, `'OFFICIAL_EXAM'`, `'IN_CLASS_EXAM'`) | Phân định luồng nghiệp vụ: `PRACTICE` (`MF-01`) & `MOCK_EXAM` (`MF-02`) do **`admin`** quản lý/replay; `OFFICIAL_EXAM` (`MF-04`) do **`examination_officer`** quản lý/replay; `IN_CLASS_EXAM` (`MF-05`) lưu vết cách ly khi retry lỗi (R2) |
| `managed_by_role` | `varchar(30)` | NOT NULL, Default `'examination_officer'`, CHECK in (`'admin'`, `'examination_officer'`, `'lecturer'`) | Vai trò quản trị & kích hoạt replay chuẩn hóa theo `AGENTS.md`: **`admin`** quản lý/replay DLQ `MF-01`/`MF-02`; **`examination_officer`** quản lý/replay DLQ `MF-04`; **`department_head` bị cắt bỏ hoàn toàn khỏi DLQ** (R2) |
| `payload_json` | `jsonb` | NOT NULL | Toàn bộ dữ liệu payload đầu vào của tác vụ dạng JSON để phục vụ replay |
| `error_message` | `text` | NOT NULL | Thông điệp lỗi chi tiết từ AI/STT (HTTP 429, Timeout, Circuit Breaker) |
| `retry_count` | `int` | NOT NULL, Default `0` | Số lần đã retry trong Background Worker (Polly tối đa 3 lần trước khi vào DLQ, tự quét 5 phút/lần) |
| `status` | `varchar(20)` | NOT NULL, Default `'pending'`, CHECK in (`'pending'`, `'resolved'`, `'abandoned'`) | Trạng thái xử lý DLQ: `pending` (chờ xử lý), `resolved` (đã chấm bù thành công), `abandoned` (đã hủy) |
| `resolved_by_user_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Người dùng (`admin` hoặc `examination_officer`) thực hiện xử lý/replay tác vụ |
| `resolution_notes` | `text` | NULLABLE | Ghi chú xử lý sự cố DLQ |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm cách ly tác vụ vào DLQ |
| `resolved_at` | `timestamptz` | NULLABLE | Thời điểm xử lý bù / phục hồi thành công |

#### Bảng `audit_logs` (Nhật ký Kiểm toán Hệ thống Không thể Chối bỏ)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi kiểm toán |
| `user_id` | `uuid` | NULLABLE, FK `users(id)` ON DELETE SET NULL | Người dùng thực hiện thao tác (NULL nếu do background worker) |
| `action` | `varchar(50)` | NOT NULL | Tên hành động nghiệp vụ (ví dụ: `PUBLISH_GRADES`, `OVERRIDE_SCORE`, `UPDATE_CONFIG`) |
| `entity_name` | `varchar(100)` | NOT NULL | Tên thực thể/bảng bị tác động (ví dụ: `student_exam_tickets`, `courses`) |
| `entity_id` | `uuid` | NULLABLE | Định danh bản ghi thực thể bị tác động |
| `old_values` | `jsonb` | NULLABLE | Trạng thái dữ liệu trước khi thay đổi (JSON) |
| `new_values` | `jsonb` | NULLABLE | Trạng thái dữ liệu sau khi thay đổi (JSON) |
| `ip_address` | `varchar(45)` | NULLABLE | Địa chỉ IP của máy trạm/máy khách thực hiện hành động |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm ghi nhận hành vi kiểm toán |

---

### 3.8. Phân hệ 8: Cấu hình Hệ thống Enterprise (System Configs)

#### Bảng `system_configs`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi cấu hình |
| `key` | `varchar(100)` | NOT NULL, UNIQUE | Mã định danh tham số cấu hình hệ thống (`SessionInactivityTimeoutMinutes`, `MinMixedPracticeQuestions`, `MaxMixedPracticeQuestions`, `TranscriptBufferSeconds`, `MaxPracticeQuestionsPerSession`, `MaxPracticeFollowUpQuestions`) |
| `value` | `varchar(500)` | NOT NULL | Giá trị thiết lập hiện hành (lưu dạng chuỗi, ứng dụng parse sang kiểu số nguyên/boolean tương ứng) |
| `description` | `text` | NULLABLE | Mô tả chi tiết mục đích và phạm vi áp dụng của cấu hình |
| `updated_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm cập nhật cuối |

##### Danh mục tham số cấu hình mặc định (Default System Configuration Seeds)
| Khóa cấu hình (`key`) | Giá trị mặc định (`value`) | Kiểu dữ liệu logic | Mô tả nghiệp vụ & Phạm vi áp dụng |
|:---|:---:|:---:|:---|
| `SessionInactivityTimeoutMinutes` | `5` | Số nguyên (Integer, phút) | **Thời gian timeout không tương tác của phiên luyện tập MF-01.** Nếu quá 5 phút sinh viên không có tương tác (bốc câu mới hoặc nộp bài), hệ thống tự động kết thúc phiên (`status = 'timed_out'`), trả `HTTP 410 Gone` và bảo toàn kết quả các câu đã làm. |
| `MaxPracticeQuestionsPerSession` | `10` | Số nguyên (Integer, câu) | Giới hạn số lượng câu hỏi luyện tập tối đa sinh viên có thể thực hiện trong một phiên luyện tập. |
| `MinMixedPracticeQuestions` | `3` | Số nguyên (Integer, câu) | Số lượng câu hỏi luyện tập tối thiểu cho chế độ Full-Session tự động phân bổ tiến trình từ Dễ đến Khó. |
| `MaxMixedPracticeQuestions` | `10` | Số nguyên (Integer, câu) | Số lượng câu hỏi luyện tập tối đa cho chế độ Full-Session tự động phân bổ tiến trình từ Dễ đến Khó. |
| `TranscriptBufferSeconds` | `60` | Số nguyên (Integer, giây) | Thời gian đệm hiệu đính transcript mặc định (từ 10–300s, mặc định 60s) cho màn hình đệm sửa lỗi phát âm kỹ thuật trước khi nộp bài. |
| `MaxPracticeFollowUpQuestions` | `2` | Số nguyên (Integer, câu) | Số lượng câu hỏi phụ Follow-up tối đa (từ 1–5 câu, mặc định 2 câu) khi điểm số câu trả lời rơi vào khoảng ranh giới 4.0–8.0đ ở chế độ Per-Question. |

---

### 3.9. Phân hệ 9: Hộp thư Thông báo trong Ứng dụng Chuẩn 3NF (In-App Notifications - FE-11)

#### Bảng `notifications`
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi thông báo |
| `user_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Người dùng nhận thông báo |
| `title` | `varchar(255)` | NOT NULL | Tiêu đề thông báo |
| `message` | `text` | NOT NULL | Nội dung chi tiết thông báo |
| `type` | `varchar(50)` | NOT NULL | Phân loại thông báo (`EXAM_SCHEDULE_PUBLISHED`, `EXAM_GRADE_PUBLISHED`, `APPEAL_LECTURER_ASSIGNED`, `QUESTION_REVIEW_SUBMITTED`, `QUESTION_NEEDS_REVISION`, `NEW_APPEAL_SUBMITTED`) |
| `is_read` | `boolean` | NOT NULL, Default `false` | Trạng thái đã đọc/chưa đọc |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm gửi thông báo |
| `read_at` | `timestamptz` | NULLABLE | Thời điểm người dùng ấn đọc thông báo |
| `related_entity_name` | `varchar(100)` | NULLABLE | Tên thực thể liên quan (`student_exam_tickets`, `appeal_requests`, `exam_questions`) |
| `related_entity_id` | `uuid` | NULLABLE | Khóa chính của thực thể liên quan |
| `metadata_json` | `text` | NULLABLE | Dữ liệu phụ trợ JSON đi kèm |

- **Chỉ mục ESR:** `IX_notifications_user_id_is_read_created_at` trên `(user_id, is_read, created_at DESC)` hỗ trợ truy vấn lọc thông báo chưa đọc $O(1)$.

---

### 3.10. Phân hệ 10: Ca Thi Vấn Đáp Tại Lớp Theo CLO/Độ Khó & Mật Khẩu Xoay Vòng Động (In-Class Oral Exams & TOTP - MF-05 / R6)

> **Trạng thái đồng bộ hợp đồng (`MF-05`):** Thiết kế chọn nguồn đề `MF-05 SELECTED_CLOS` + `selected_difficulties` + `pool-stats` đã được đồng bộ triển khai trên cả **Backend & Frontend**; các ca thi lịch sử cũ lưu `SELECTED_POOL` tiếp tục đọc và vận hành tương thích ngược an toàn.

#### Bảng `in_class_exam_shifts` (Ca thi Vấn đáp tại lớp — Chỉ `Class.LecturerId` sở hữu & điều khiển)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính ca thi tại lớp |
| `class_id` | `uuid` | FK `classes(id)` ON DELETE CASCADE | Lớp học phần trực thuộc |
| `lecturer_id` | `uuid` | FK `users(id)` ON DELETE RESTRICT | **Chỉ Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`)** mới được tạo, điều khiển, xem OTP/bài nộp, hậu kiểm và chốt điểm ca thi của lớp đó |
| `shift_name` | `varchar(150)` | NOT NULL | Tên hiển thị ca thi tại lớp (ví dụ: `"Viva Progress Assessment - Week 5"`) |
| `description` | `text` | NULLABLE | Mô tả nội dung bài kiểm tra do Giảng viên nhập |
| `question_pool_mode` | `varchar(30)` | NOT NULL, Default `'ALL_COURSE_BANK'`, CHECK in (`'ALL_COURSE_BANK'`, `'SELECTED_CLOS'`, `'SELECTED_POOL'`) | Nguồn câu hỏi: tạo ca mới dùng **`'ALL_COURSE_BANK'`** hoặc **`'SELECTED_CLOS'`** (kèm endpoint `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId=...`); giữ đọc tương thích ngược `'SELECTED_POOL'` cho ca lịch sử cũ |
| `selected_clo_ids` | `uuid[]` | NULLABLE, Default `'{}'` | Danh sách ID chuẩn đầu ra `course_clos` active khi chọn `'SELECTED_CLOS'` (chặn **`HTTP 422`** nếu `selected_clo_ids.Count > total_questions_per_student` hoặc thiếu câu `APPROVED` + `is_active` mà không tự bù ngoài CLO/mức đã chọn) |
| `selected_difficulties` | `varchar(20)[]` | NOT NULL, Default `ARRAY['easy','medium','hard']` | Mảng mức độ khó thuộc `['easy', 'medium', 'hard']` (Dễ / Trung bình / Khó) áp dụng khi bốc đề |
| `selected_question_ids` | `jsonb` / `uuid[]` | NULLABLE | Danh sách ID câu hỏi lẻ: **bỏ chọn từng câu lẻ khi tạo ca mới**, chỉ giữ đọc tương thích ngược cho các ca cũ `'SELECTED_POOL'` |
| `total_questions_per_student` | `int` | NOT NULL, Default `3`, CHECK `total_questions_per_student BETWEEN 1 AND 10` | Tổng số câu hỏi mỗi sinh viên phải thực hiện trong ca (bắt buộc `1–10` câu/SV) |
| `start_time` | `timestamptz` | NOT NULL | Thời điểm bắt đầu ca thi |
| `end_time` | `timestamptz` | NOT NULL, CHECK `end_time >= start_time` | Thời điểm kết thúc ca thi |
| `exam_duration_minutes` | `int` | NULLABLE, Default `15`, CHECK `exam_duration_minutes BETWEEN 1 AND 60` | Thời lượng làm bài tối đa của mỗi sinh viên (phút) |
| `rubric_id` | `uuid` | NULLABLE, FK `rubrics(id)` ON DELETE SET NULL | Barem Rubric tham chiếu (nếu có) |
| `has_follow_up` | `boolean` | NOT NULL, Default `false` | Bật/tắt câu hỏi phụ Follow-up đào sâu theo ngữ cảnh do Giảng viên cấu hình |
| `max_follow_up_questions` | `int` | NOT NULL, Default `2`, CHECK `max_follow_up_questions BETWEEN 0 AND 5` | Số câu hỏi phụ tối đa trên mỗi câu chính (`0` khi tắt follow-up, `1–5` mặc định `2` khi bật) |
| `is_auto_publish_grades` | `boolean` | NOT NULL, Default `true` | Điều phối cập nhật điểm chấm AI thời gian thực qua `/hubs/in-class-shift` lên Dashboard của **Giảng viên** để hậu kiểm (`AUDITED`); **Sinh viên khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có), còn con số điểm & nhận xét của Sinh viên chỉ hiện sau khi Giảng viên bấm Chốt điểm (`FINALIZED`, `is_locked = true`)** |
| `transcript_buffer_seconds` | `int` | NOT NULL, Default `60`, CHECK `transcript_buffer_seconds BETWEEN 10 AND 300` | Thời gian đệm nghe lại và chỉnh sửa transcript |
| `allow_transcript_edit` | `boolean` | NOT NULL, Default `true` | Cho phép sinh viên chỉnh sửa thuật ngữ trong transcript |
| `totp_secret_key` | `varchar(128)` | NOT NULL | Khóa bí mật Hex 64 ký tự dùng cho thuật toán TOTP RFC 6238 |
| `status` | `varchar(20)` | NOT NULL, Default `'SCHEDULED'`, CHECK in (`'SCHEDULED'`, `'IN_PROGRESS'`, `'FINALIZED'`, `'CLOSED'`) | Trạng thái vòng đời ca thi tại lớp |
| `is_locked` | `boolean` | NOT NULL, Default `false` | Cờ khóa một chiều One-Way Lock khi Giảng viên bấm Chốt điểm (`finalize-grades` $\to$ mở hiển thị điểm cho SV) |
| `finalized_at` | `timestamptz` | NULLABLE | Thời điểm Giảng viên hoàn tất hậu kiểm và chốt bảng điểm lớp |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm tạo ca thi |
| `updated_at` | `timestamptz` | NULLABLE | Thời điểm cập nhật ca thi |

- **Check Constraints:** `ck_in_class_exam_shifts_status` (`status IN ('SCHEDULED', 'IN_PROGRESS', 'FINALIZED', 'CLOSED')`), `ck_in_class_exam_shifts_time` (`end_time >= start_time`), `ck_in_class_exam_shifts_pool_mode` (`question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL')`), `ck_in_class_exam_shifts_total_questions` (`total_questions_per_student >= 1 AND total_questions_per_student <= 10`), `ck_in_class_exam_shifts_max_followup` (`max_follow_up_questions >= 0 AND max_follow_up_questions <= 5`), `ck_in_class_exam_shifts_exam_duration` (`exam_duration_minutes IS NULL OR (exam_duration_minutes BETWEEN 1 AND 60)`).
- **Chỉ mục ESR:** `ix_in_class_exam_shifts_class_status_created` trên `(class_id, status, created_at DESC)`, `ix_in_class_exam_shifts_lecturer` trên `(lecturer_id)`.

#### Bảng `in_class_shift_passwords` (Mật khẩu Xoay vòng Động 5 phút & Grace Period 60s - R6)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi mật khẩu |
| `shift_id` | `uuid` | FK `in_class_exam_shifts(id)` ON DELETE CASCADE | Ca thi tại lớp tương ứng |
| `plain_code` | `varchar(10)` | NOT NULL | Mã OTP 6 chữ số sinh từ TOTP RFC 6238 chiếu trên màn hình lớp học |
| `password_hash` | `varchar(255)` | NOT NULL | Mật khẩu xoay vòng băm an toàn |
| `valid_from` | `timestamptz` | NOT NULL | Thời điểm bắt đầu hiệu lực cửa sổ mật khẩu (chu kỳ 300 giây) |
| `valid_to` | `timestamptz` | NOT NULL | Thời điểm kết thúc cửa sổ mật khẩu chính thức (+300 giây) |
| `grace_until` | `timestamptz` | NOT NULL | Thời điểm kết thúc khoảng gia hạn an toàn (+30–60 giây sau `valid_to`) để xử lý độ trễ mạng và lệch đồng hồ |
| `created_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm ghi nhận mật khẩu |

- **Chỉ mục ESR & Unique:** `uq_in_class_shift_passwords_shift_valid_from` UNIQUE trên `(shift_id, valid_from)` (chống race condition khi polling mã OTP đồng thời), `ix_in_class_shift_passwords_shift_valid` trên `(shift_id, valid_from, grace_until)` tra cứu cửa sổ hiệu lực kèm 60s grace period tức thời (< 5ms).

#### Bảng `in_class_shift_participants` (Danh sách Sinh viên Tham gia Ca thi tại lớp)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bản ghi tham gia |
| `shift_id` | `uuid` | FK `in_class_exam_shifts(id)` ON DELETE CASCADE | Ca thi tại lớp tương ứng |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên tham gia ca thi |
| `assigned_question_id` | `uuid` | NULLABLE, FK `practice_questions(id)` ON DELETE SET NULL | Khóa ngoại chuẩn 3NF trỏ tới câu hỏi đầu tiên mà thuật toán Anti-Collision đã bốc cho sinh viên |
| `assigned_question_ids` | `jsonb` / `uuid[]` | NOT NULL, Default `'[]'` | Danh sách cố định $N$ ID câu hỏi (`1–10` câu) cân bằng theo CLO & độ khó theo thuật toán Anti-Collision (giữ nguyên bộ câu khi F5 refresh/resume) |
| `joined_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm nhập đúng mật khẩu xoay vòng vào ca |
| `total_ai_score` | `numeric(4,2)` | NULLABLE, CHECK `total_ai_score >= 0.00 AND total_ai_score <= 10.00` | Tổng điểm trung bình do AI chấm (ẩn đối với SV cho tới khi ca đạt `FINALIZED`) |
| `total_final_score` | `numeric(4,2)` | NULLABLE, CHECK `total_final_score >= 0.00 AND total_final_score <= 10.00` | Điểm thành phần cuối cùng mở cho SV xem sau khi Giảng viên bấm Chốt điểm (`FINALIZED`) |
| `status` | `varchar(20)` | NOT NULL, Default `'JOINED'`, CHECK in (`'JOINED'`, `'IN_PROGRESS'`, `'SUBMITTED'`, `'GRADED'`, `'FINALIZED'`, `'ABSENT'`) | Trạng thái vòng đời 6 mức chuẩn của sinh viên trong ca thi lớp |
| (UNIQUE) | `uq_in_class_shift_participants_shift_student` | UNIQUE `(shift_id, student_id)` | **Ràng buộc bất biến:** Mỗi sinh viên chỉ có một bản ghi tham gia trong một ca thi tại lớp |

- **Check Constraints:** `ck_in_class_shift_participants_status` (`status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT')`), `ck_in_class_shift_participants_scores` (`total_ai_score BETWEEN 0.00 AND 10.00`, `total_final_score BETWEEN 0.00 AND 10.00`).
- **Chỉ mục ESR:** `ix_in_class_shift_participants_student` trên `(student_id, shift_id)`.

#### Bảng `in_class_exam_submissions` (Bài nộp & Điểm số Ca thi tại lớp — KHÔNG LƯU AUDIO R2)
| Tên cột | Kiểu dữ liệu | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | PK, Default `gen_random_uuid()` | Khóa chính bài nộp tại lớp |
| `shift_id` | `uuid` | FK `in_class_exam_shifts(id)` ON DELETE CASCADE | Ca thi tại lớp tương ứng |
| `student_id` | `uuid` | FK `users(id)` ON DELETE CASCADE | Sinh viên nộp bài |
| `question_id` | `uuid` | FK `practice_questions(id)` ON DELETE RESTRICT | Câu hỏi vấn đáp được giao trong ca |
| `transcript` | `text` | NOT NULL | Toàn bộ văn bản phiên âm bài nói của sinh viên (thu từ Web Speech API hoặc client) |
| `is_follow_up` | `boolean` | NOT NULL, Default `false` | Đánh dấu câu trả lời cho lượt hỏi phụ follow-up (trả lời được bù điểm theo `ComputeEffectiveQuestionScore` $\ge$ điểm câu chính; bấm Bỏ qua giữ nguyên điểm câu chính) |
| `parent_submission_id` | `uuid` | NULLABLE, FK `in_class_exam_submissions(id)` ON DELETE CASCADE | Khóa ngoại liên kết tới bài nộp câu hỏi chính |
| `follow_up_index` | `int` | NOT NULL, Default `0`, CHECK `follow_up_index BETWEEN 0 AND 5` | Thứ tự câu hỏi phụ (0 = câu chính, 1..5 = câu phụ) |
| `follow_up_prompt` | `text` | NULLABLE | Nội dung câu hỏi phụ sinh theo ngữ cảnh (có cổng chống từ chối/đọc vẹt) |
| `ai_score` | `numeric(4,2)` | NULLABLE, CHECK `ai_score >= 0.00 AND ai_score <= 10.00` | Điểm số do AI (Gemini 1.5 Flash CoT) chấm song song `x12` qua BoundedChannel |
| `ai_feedback` | `text` | NULLABLE | Nhận xét chi tiết và phân tích Rubric từ AI (chỉ hiển thị cho SV sau khi ca `FINALIZED`) |
| `ai_confidence_score` | `numeric(3,2)` | NULLABLE, CHECK `ai_confidence_score >= 0.00 AND ai_confidence_score <= 1.00` | Điểm tự tin của AI đối với bài làm |
| `cot_trace` | `text` | NULLABLE | Chuỗi suy luận Chain-of-Thought từ Gemini |
| `final_score` | `numeric(4,2)` | NULLABLE, CHECK `final_score >= 0.00 AND final_score <= 10.00` | Điểm số chính thức sau khi Giảng viên phụ trách lớp (`Class.LecturerId`) hậu kiểm / điều chỉnh |
| `lecturer_notes` | `text` | NULLABLE | Ghi chú nhận xét sư phạm hoặc lý do điều chỉnh của Giảng viên |
| `status` | `varchar(20)` | NOT NULL, Default `'SUBMITTED'`, CHECK in (`'SUBMITTED'`, `'AI_GRADED'`, `'AUDITED'`) | Trạng thái bài nộp |
| `submitted_at` | `timestamptz` | NOT NULL, Default `CURRENT_TIMESTAMP` | Thời điểm nộp bài (Persist-First < 100ms) |
| `graded_at` | `timestamptz` | NULLABLE | Thời điểm AI hoặc Giảng viên hoàn tất chấm điểm |
| (UNIQUE) | `uq_in_class_exam_submissions_shift_student` | UNIQUE `(shift_id, student_id, question_id, follow_up_index)` | **Ràng buộc duy nhất:** Mỗi sinh viên chỉ nộp 1 lần cho mỗi câu hỏi và từng chỉ mục follow-up trong ca thi |

- **Cam kết Bất biến số 8 & 9:** **TUYỆT ĐỐI KHÔNG CÓ CỘT AUDIO R2**, chỉ lưu transcript văn bản; `GradingQueueWorker` (`x12`) đẩy tiến độ/điểm thời gian thực qua `/hubs/in-class-shift` cho **Giảng viên** hậu kiểm (`AUDITED`), trong khi **Sinh viên khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có), còn con số điểm & nhận xét của Sinh viên chỉ hiện sau khi Giảng viên bấm Chốt điểm (`FINALIZED`, `is_locked = true`)**.
- **Check Constraints:** `ck_in_class_exam_submissions_status` (`status IN ('SUBMITTED', 'AI_GRADED', 'AUDITED')`), `ck_in_class_exam_submissions_followup_index` (`follow_up_index >= 0 AND follow_up_index <= 5`).
- **Chỉ mục ESR:** `ix_in_class_exam_submissions_shift_student` trên `(shift_id, student_id, submitted_at DESC)`, `ix_in_class_exam_submissions_student` trên `(student_id, submitted_at DESC)`, `ix_in_class_exam_submissions_question` trên `(question_id)`.

---

## 4. CHIẾN LƯỢC CHỈ MỤC HIỆU NĂNG, 12 COMPOSITE FK & TỐI ƯU POSTGRESQL 16 (`v3 + v4.1`)

### 4.0. Năm Bảng Hạ Tầng & Duyệt Câu Hỏi Hoàn Thiện Đủ 52 Bảng (`52 DbSet<>`)
Bên cạnh các bảng chi tiết tại Mục 3.1–3.10, `OralExamDbContext` quản lý đủ 5 bảng 3NF sau để chốt trọn **52 bảng vật lý**:
1. **`academic_programs`** *(Ctx 2)*: Danh mục ngành đào tạo (VD: `SE`), liên kết `department_head_user_id` và `courses.academic_program_id`.
2. **`course_offerings`** *(Ctx 2)*: Đợt mở môn học theo học kỳ (`UNIQUE (course_id, semester_id)`, `is_enabled`), neo toàn vẹn cho `course_lecturers` và `classes`.
3. **`question_review_requests`** & **`question_review_request_items`** *(Ctx 3)*: Quản lý lô đề xuất duyệt câu hỏi giữa Giảng viên và Trưởng BM (`GET /api/v1/lecturer/question-review-requests/{id}`, tự động đóng item `PENDING` khi cascade duyệt bộ đề).
4. **`grading_jobs`** *(Ctx 7)*: Hàng đợi bền vững chấm bài thi thật (`submission_id` UNIQUE, `status`, `attempt_count`, `next_attempt_at`, `locked_until`), được `OfficialExamGradingDispatcher` claim bằng **`FOR UPDATE SKIP LOCKED`** cho phép scale đa node không bao giờ chấm trùng.

### 4.1. Sáu Tối Ưu PostgreSQL 16 & Mười Hai Composite FK Khóa Cứng Cụm `MF-04` (`v3 + v4.1`)

1. **Đủ 12 Composite Foreign Keys chống lệch dữ liệu chéo môn / chéo khung đề / chéo vé (`9` của `v3` + `3` của `v4.1`):**
   - `exam_structure_slots (section_id, structure_id)` $\to$ `exam_structure_sections (id, structure_id)`
   - `official_exam_session_sets (session_id, semester_id, course_id)` $\to$ `official_exam_sessions (id, semester_id, course_id)`
   - `official_exam_session_sets (exam_set_id, structure_id, course_id)` $\to$ `exam_sets (id, structure_id, course_id)`
   - `exam_sets (assignment_id, structure_id)` $\to$ `exam_authoring_assignments (id, structure_id)`
   - `exam_sets (structure_id, course_id)` $\to$ `exam_structures (id, course_id)`
   - `exam_authoring_assignments (structure_id, course_id)` $\to$ `exam_structures (id, course_id)`
   - `exam_questions (question_type_id, course_id)` $\to$ `course_question_types (id, course_id)`
   - `exam_questions (clo_id, course_id)` $\to$ `course_clos (id, course_id)`
   - `student_exam_tickets (candidate_id, student_id)` $\to$ `official_exam_candidates (id, student_id)` + `UNIQUE (candidate_id)`
   - **`[v4.1 #10]`** `exam_question_submissions (question_item_id, exam_question_id)` $\to$ `exam_question_items (id, exam_question_id)`
   - **`[v4.1 #11]`** `exam_structure_slots (context_source_slot_id, structure_id)` $\to$ `exam_structure_slots (id, structure_id)` *(DAG `< global_order_index`)*
   - **`[v4.1 #12]`** `ticket_slot_states (section_state_id, ticket_id)` $\to$ `ticket_section_states (id, ticket_id)`
2. **Khóa chống nộp trùng 1 Index duy nhất bằng PG 16 `NULLS NOT DISTINCT`:**
   - `UNIQUE (ticket_id, exam_question_id, question_item_id, follow_up_index) NULLS NOT DISTINCT` trên `exam_question_submissions` — khóa trùng cho cả câu đơn (`NULL`), nhiều câu con (`UUID`) lẫn các lượt follow-up/roleplay (`0..N`).
3. **Covering / Fast Indexes Hot-Path (`1.000+` Kiosk) & HOT Updates (`WITH (fillfactor = 80)`):**
   - `uq_ticket_section_states_active_cover`: `UNIQUE (ticket_id) INCLUDE (section_id, section_order_index, deadline_utc, allocated_seconds, carry_over_seconds) WHERE status = 'IN_PROGRESS'`.
   - `uq_ticket_slot_states_active_cover`: `UNIQUE (ticket_id) INCLUDE (slot_id, section_state_id, deadline_utc, allocated_seconds, carry_over_seconds, audio_play_count, max_audio_plays) WHERE status = 'IN_PROGRESS' AND allocated_seconds IS NOT NULL`.
   - `ix_exam_question_items_question` (`exam_question_id`) tăng tốc lọc Ngân hàng theo `COUNT(items) BETWEEN min AND max`.
   - Đặt **`WITH (fillfactor = 80)`** trên `ticket_slot_states` và `exam_question_submissions` kích hoạt HOT Updates giảm 50–70% I/O index & table bloat.
4. **Cập nhật nguyên tử, State-Machine CHECK 2 nhánh & Chịu tải Toàn Trường FPT:**
   - `audio_play_count`: SQL nguyên tử `UPDATE ticket_slot_states SET audio_play_count = audio_play_count + 1 ... WHERE ... AND (max_audio_plays IS NULL OR audio_play_count < max_audio_plays)` (miễn nhiễm double-click).
   - Writing auto-save: Optimistic Concurrency `WHERE draft_version < @ver` (`409 STALE_DRAFT_VERSION`), chỉ sync DB mỗi `45–60s` khi nội dung đổi (giảm 70–80% WAL).
   - **State-Machine CHECK 2 nhánh trên `ticket_slot_states`:** phân tách rõ *Strict Timer* (`allocated_seconds IS NOT NULL`) vs *Untimed Audio-Tracked* (`allocated_seconds IS NULL AND deadline_utc IS NULL AND carry_over_seconds = 0 AND unused_seconds_carried_out = 0`).
   - **Sharded Advisory Locks** (bỏ global lock `Guid.Empty`, khóa theo `courseId`, `(courseId, semesterId)`, `shiftId`, `ticketId`, `classId`), **`FOR UPDATE SKIP LOCKED`** cho multi-node grading, và **Campus NAT Rate Limit theo `userId` (JWT)**.
5. **Tách TOAST & Bảo mật Media R2 Private:**
   - Explicit projection khi truy vấn danh sách (không kéo `written_answer_text` / `cot_trace`).
   - **KHÔNG lưu public `audio_url`:** mọi audio đề/TTS giữ trong R2 private bucket qua `exam_questions.audio_object_key` & `exam_question_items.prompt_tts_audio_key`, chỉ cấp Presigned GET URL `TTL = 5 phút`.
6. **Chống phình DB khi soạn đề & Khóa One-Way Lock mở rộng:**
   - `ExamPaperRules.SetQuestions` giữ nguyên `PaperCopy` của các Slot không đổi khi `SaveDraft` (giảm ~80% rác DB).
   - **`OneWayLockInterceptor`** khóa cứng toàn bộ `student_exam_tickets`, `ticket_section_states`, `ticket_slot_states`, `exam_question_submissions` và `in_class_exam_shifts` khi `is_locked = true` (`HTTP 403`).

### 4.2. Bảng Chỉ Mục Hiệu Năng Trọng Yếu (Core Database Indexes)
| Tên chỉ mục | Bảng mục tiêu | Cột đánh chỉ mục | Loại chỉ mục | Mục đích tối ưu hiệu năng |
|:---|:---|:---|:---:|:---|
| `ix_users_role` | `users` | `(role) WHERE is_active = true` | Partial B-Tree | Tối ưu hóa truy vấn xác thực RBAC, lọc danh sách cán bộ theo vai trò (`department_head`, `examination_officer`, `lecturer`, `student`). |
| `ix_users_email_lower` | `users` | `(LOWER(email))` UNIQUE | Expression Unique B-Tree | Đăng nhập Dual Auth / Google OAuth PKCE không phân biệt hoa thường (< 10ms). |
| `ix_users_username_lower` | `users` | `(LOWER(username)) WHERE username IS NOT NULL` | Partial Expression Unique | Đảm bảo định danh tài khoản trường cấp duy nhất không phân biệt hoa thường. |
| `ix_users_student_code_lower` | `users` | `(LOWER(student_code)) WHERE student_code IS NOT NULL` | Partial Expression Unique | Đảm bảo mã số sinh viên duy nhất không phân biệt hoa thường. |
| `uq_course_clos_course_code` | `course_clos` | `(course_id, clo_code)` UNIQUE | Unique B-Tree | Bảo đảm tính duy nhất của mã chuẩn đầu ra CLO trong cùng một môn học. |
| `uq_course_lecturer_semester` | `course_lecturers` | `(course_id, lecturer_id, semester_id)` UNIQUE | Unique B-Tree | Bảo đảm tính duy nhất của phân công Giảng viên vào môn học theo kỳ (R5). |
| `ix_classes_join_code` | `classes` | `(join_code)` UNIQUE | Unique B-Tree | Tìm kiếm lớp học tức thì theo mã mời khi sinh viên ghi danh (R5). |
| `ix_practice_questions_course` | `practice_questions` | `(course_id, difficulty, is_active)` | Composite B-Tree | Lọc danh sách câu hỏi luyện tập theo môn học và độ khó. |
| `ix_practice_questions_source` | `practice_questions` | `(course_id, source)` | Composite B-Tree | Tối ưu tra cứu và phân loại câu hỏi sinh từ AI (`ai_generated`) so với soạn thủ công (`manual`). |
| `ix_practice_questions_rubric` | `practice_questions` | `(rubric_id)` | B-Tree | Join tức thời bảng Barem khi sinh scorecard luyện tập. |
| `ix_practice_sessions_last_activity` | `practice_sessions` | `(status, last_activity_at)` | Composite B-Tree | Tối ưu hóa truy vấn lọc các phiên đang mở (`status = 'in_progress'`) có `last_activity_at` vượt quá thời gian timeout (5 phút) để Lazy Validation và Background Worker quét dọn. |
| `uq_practice_answers_main_per_question` | `practice_answers` | `(session_id, question_id) WHERE is_follow_up = false` | Partial Unique B-Tree | Chống nộp trùng câu trả lời chính trong cùng phiên luyện tập MF-01. |
| `uq_practice_answers_followup_per_index` | `practice_answers` | `(parent_answer_id, follow_up_index) WHERE is_follow_up = true` | Partial Unique B-Tree | Chống nộp trùng cùng một lượt câu hỏi phụ trong phiên luyện tập MF-01. |
| `ix_exam_questions_course` | `exam_questions` | `(course_id, difficulty, is_active)` | Composite B-Tree | Bốc ngẫu nhiên câu hỏi theo cấu trúc ma trận đề thi MF-04. |
| `ix_exam_questions_source` | `exam_questions` | `(course_id, source)` | Composite B-Tree | Phân loại câu hỏi thi chính thức theo nguồn gốc (`ai_generated` / `manual`). |
| `ix_exam_questions_approved` | `exam_questions` | `(approved_by)` | B-Tree | Thống kê số lượng câu hỏi do Trưởng Bộ Môn phê duyệt. |
| `ix_exam_questions_rubric` | `exam_questions` | `(rubric_id)` | B-Tree | Nạp Barem Rubric đối chiếu chấm thi chính thức. |
| `ix_mock_exam_quotas_lookup` | `mock_exam_quotas` | `(student_id, course_id, quota_date)` | Unique B-Tree | Quota Guard kiểm tra hạn ngạch thi thử theo môn `max_mock_exams_per_day` theo GMT+7 (< 5ms). |
| `ix_student_exam_tickets_shift` | `student_exam_tickets` | `(shift_id, seat_number)` | Unique B-Tree | Gán duy nhất 1 sinh viên/vị trí thi (`1..max_seats`, chuẩn 24, tối đa 40) trong mỗi ca thi. |
| `uq_tickets_shift_session_set` | `student_exam_tickets` | `(shift_id, session_set_id) WHERE session_set_id IS NOT NULL` | Partial Unique B-Tree | **Bảo mật phòng thi (`v3`+`v4.1`):** Đảm bảo không có 2 thí sinh trùng bộ đề (`official_exam_session_sets`) trong cùng một ca thi. |
| `ix_anti_cheat_logs_ticket` | `exam_anti_cheat_logs` | `(ticket_id)` | B-Tree | Tra cứu lịch sử vi phạm gian lận theo vé thi. |
| `ix_anti_cheat_logs_shift` | `exam_anti_cheat_logs` | `(shift_id)` | B-Tree | Tra cứu toàn bộ sự kiện gian lận trong ca thi phục vụ Proctor/Khảo thí Console. |
| `ix_dead_letter_queues_lookup` | `dead_letter_queues` | `(managed_by_role, status, created_at)` | Composite B-Tree | Phân quyền quét DLQ: Admin quét luồng Practice/Mock/InClass (`MF-01`/`MF-02`/`MF-05`); Khảo thí quét luồng Official Exam (`MF-04`) (R2). |
| `ix_audit_logs_lookup` | `audit_logs` | `(entity_name, entity_id, created_at DESC)` | Composite B-Tree | Truy vết lịch sử sửa đổi điểm và cấu hình ngân hàng câu hỏi. |
| `uq_appeal_requests_ticket_id` | `appeal_requests` | `(ticket_id)` UNIQUE | Unique B-Tree | Chặn sinh viên nộp trùng lặp đơn phúc khảo khi vé thi đã có đơn đang xử lý. |
| `idx_appeal_requests_status_created` | `appeal_requests` | `(status, created_at DESC)` | ESR Composite B-Tree | Hỗ trợ Cán bộ Khảo thí lọc danh sách đơn theo 5 trạng thái chuẩn và sắp xếp thời gian nộp mới nhất. |
| `idx_appeal_requests_regrade_lecturer` | `appeal_requests` | `(regrade_lecturer_id, status)` | ESR Composite B-Tree | Giảng viên tra cứu nhanh danh sách các bài thi được phân công chấm lại độc lập theo định mức <= 24 bài/GV. |
| `idx_appeal_requests_student` | `appeal_requests` | `(student_id, created_at DESC)` | ESR Composite B-Tree | Sinh viên tra cứu lịch sử phúc khảo trên Student Portal $O(1)$ không cần Filesort. |
| `ix_in_class_shift_passwords_shift_valid` | `in_class_shift_passwords` | `(shift_id, valid_from, grace_until)` | ESR Composite B-Tree | Xác thực mật khẩu xoay vòng TOTP RFC 6238 tức thời (< 5ms) kèm kiểm tra cửa sổ 300s + 60s grace period (R6). |
| `ix_in_class_exam_submissions_shift_student` | `in_class_exam_submissions` | `(shift_id, student_id, submitted_at DESC)` | ESR Composite B-Tree | Lọc bài nộp ca thi tại lớp cho Giảng viên phụ trách lớp (`Class.LecturerId`) hậu kiểm và chốt điểm (R6). |
| `ix_system_configs_key` | `system_configs` | `(key)` UNIQUE | Unique B-Tree | Tra cứu tham số cấu hình hệ thống tức thì (< 2ms). |
| `IX_notifications_user_id_is_read_created_at` | `notifications` | `(user_id, is_read, created_at DESC)` | ESR Composite B-Tree | Lọc nhanh danh sách thông báo chưa đọc của người dùng trên thanh thông báo chuông (FE-11). |
| `ix_practice_sessions_student_started` | `practice_sessions` | `(student_id, started_at DESC)` | ESR Composite B-Tree | Tối ưu hóa truy vấn lịch sử luyện tập của sinh viên trên Student Portal và Dashboard ($O(\log N)$ không cần Filesort). |
| `ix_mock_exam_sessions_student_started` | `mock_exam_sessions` | `(student_id, started_at DESC)` | ESR Composite B-Tree | Tối ưu hóa truy vấn lịch sử thi thử có phân trang theo sinh viên và môn học. |
| `ix_practice_questions_review_queue` | `practice_questions` | `(course_id, approval_status, submitted_by)` | ESR Composite B-Tree | Tăng tốc hàng đợi duyệt đề của Trưởng Bộ Môn và danh sách câu hỏi `NEEDS_REVISION` trên Lecturer Dashboard. |
| `ix_exam_questions_review_queue` | `exam_questions` | `(course_id, approval_status, submitted_by)` | ESR Composite B-Tree | Tăng tốc hàng đợi duyệt câu hỏi thi thật MF-03/MF-04 theo môn học, trạng thái và giảng viên đệ trình. |
| `ix_practice_answers_session_order` | `practice_answers` | `(session_id, is_follow_up, order_index)` | ESR Composite B-Tree | Truy xuất tức thì các câu trả lời chính/phụ theo đúng thứ tự câu hỏi trong phiên luyện tập. |
| `ix_courses_dept_head` | `courses` | `(department_head_user_id)` | B-Tree | Tra cứu nhanh các môn học do một Trưởng Bộ Môn phụ trách trong chuỗi phân cấp học thuật R5. |
| `ix_ai_evaluations_student` | `ai_evaluations` | `(student_id)` | B-Tree | Tra cứu trực diện toàn bộ đánh giá AI và chi tiết tiêu chí CLO của một sinh viên trên Student Dashboard mà không cần OR JOIN 4 bảng. |
| `ix_ai_evaluations_in_class_submission` | `ai_evaluations` | `(in_class_submission_id)` | B-Tree | Join tức thời bảng đánh giá AI và chi tiết tiêu chí (`ai_evaluation_details`) cho bài nộp ca thi trên lớp (MF-05). |
| `uq_in_class_exam_submissions_shift_student` | `in_class_exam_submissions` | `(shift_id, student_id, question_id, follow_up_index)` UNIQUE | Unique B-Tree | Bảo đảm mỗi sinh viên chỉ nộp duy nhất 1 lần cho mỗi câu hỏi và từng lượt follow-up trong ca thi trên lớp ($O(\log N)$). |
| `ix_classes_active_semester_course_created` | `classes` | `(is_active, semester_id, course_id, created_at DESC)` | ESR Composite B-Tree | Tối ưu hóa truy vấn tìm kiếm và lọc lớp học phần đang mở theo học kỳ và môn học cho sinh viên (R5). |

*(Các chỉ mục chuyên sâu `v4.1` gồm `uq_submissions_ticket_slot_item` dùng `NULLS NOT DISTINCT`, Covering Index `INCLUDE`, `WITH (fillfactor = 80)` và Partial Index `ticket_slot_states`/`exam_question_items` được chi tiết hóa tại Mục 4.1 ở trên).*

### 4.3. Cơ Chế Điều Phối Lưu Trữ Phạm Vi Câu Hỏi (Storage Dispatching Policy — Cô Lập 2 Kho Đề R8)
Do kiến trúc bóc tách hoàn toàn giữa hai thế giới `practice_questions` (Kho mở) và `exam_questions` (Kho bảo mật), tham số `usageScope` trong các API tạo/duyệt câu hỏi (`POST /api/v1/questions/draft`, `POST /api/v1/questions/batch-approve`) được điều phối lưu trữ độc lập như sau:
1. **`usageScope == 'practice'`**:
   - Câu hỏi được INSERT trực tiếp và duy nhất vào bảng `practice_questions` (liên kết với `course_id`, `clo_id`, `rubric_id`, không gắn `structure_id`).
   - Sau khi được Trưởng Bộ Môn duyệt `APPROVED` + `is_active`, câu hỏi được dùng chung cho tự ôn luyện (`MF-01`), bốc đề thi thử tính giờ (`MF-02`) và ca thi trong lớp theo CLO/độ khó (`MF-05`).
2. **`usageScope == 'exam'`**:
   - Câu hỏi được INSERT trực tiếp và duy nhất vào bảng `exam_questions` (liên kết với `course_id`, `clo_id`, `rubric_id`, `question_archetype`, kèm `exam_question_items` nếu là `STIMULUS_MULTI_ORAL`, private `audio_object_key` nếu là `AUDIO_PROMPT_ORAL`/`ORAL_REPRODUCTION`).
   - Hệ thống tự động gán `approved_by = current_user_id` (Trưởng Bộ Môn phê duyệt).
   - Nội dung câu hỏi và đáp án mẫu được bảo mật tuyệt đối, chỉ phục vụ đóng gói vào `exam_sets` (`OFFICIAL` $\to$ `HANDED_OVER`), nạp vào `official_exam_session_sets` và bốc đề thi thật (`MF-04`).
3. **Từ chối các phạm vi gộp (`'both'`, `'shared'`, `'all'`)**:
   - Hệ thống từ chối mọi yêu cầu truyền `usageScope` gộp chung hai kho nhằm ngăn chặn rò rỉ đề thi thật sang luồng luyện tập/thi thử/thi trên lớp (R8).

### 4.4. Ràng Buộc Nghiệp Vụ Bất Biến (System Invariant Constraints)
- **Ràng buộc Xác thực Kép (Dual Auth) & 6 roles RBAC:** `users.role` có CHECK constraint `role IN ('admin', 'department_head', 'examination_officer', 'lecturer', 'proctor', 'student')`; mật khẩu băm `PBKDF2-SHA256`; cột `users.auth_version` tăng tức thì khi đổi mật khẩu, khóa user hoặc đổi role để vô hiệu hóa ngay token cũ; unique indexes không phân biệt hoa thường trên `LOWER(email)`, `LOWER(username)`, `LOWER(student_code)`; HttpOnly cookie `oes_refresh_session` kết hợp khóa tương tranh xoay vòng Refresh Token (`pg_try_advisory_xact_lock`).
- **Ràng buộc nguồn gốc câu hỏi & Private R2 Media (`v4.1`):** `practice_questions.source` và `exam_questions.source` có CHECK constraint `source IN ('manual', 'ai_generated')` (`manual` hỗ trợ ảnh `PNG/JPG/WEBP <= 5MB` kiểm tra Magic Bytes + `image_description` cho Gemini Multimodal CoT). Toàn bộ file nghe đề thi thật lưu bằng private `audio_object_key` (`MP3/WAV/OGG/M4A <= 25MB`, kiểm tra Magic Bytes `HTTP 413`/`415`, tuyệt đối không lưu `audio_url` công khai) và cấp qua Presigned GET URL (`TTL = 5 phút`).
- **Ràng buộc Barem Rubric 10.0 & Trọng số Blueprint (`v4.1`):** Tổng điểm các tiêu chí con trong bảng `rubrics` bắt buộc bằng đúng 10.00 ($\sum \text{criteria.max\_score} \equiv 10.00$, `HTTP 422`); tổng `weight` các `exam_structure_sections` và `exam_structure_slots` thuộc một Blueprint phải khớp đúng `10.00` (hoặc tỷ lệ chuẩn hóa của cấu trúc).
- **Ràng buộc Đáp án mẫu:** `sample_answer` (Model Answer) bắt buộc $\ge 50$ ký tự khi phê duyệt vào kho đề.
- **Ràng buộc Chuẩn đầu ra `course_clos` duy nhất & Chặn xóa `HTTP 409 Conflict`:** Bảng `course_clos` (`clo_code`, `description`, `bloom_level` mặc định `'Understand'`, `order_index`, `is_active`, `created_at`) có Unique constraint `(course_id, clo_code)`. Quyền CRUD thuộc `department_head` của môn phụ trách và code hiện tại cũng cho phép `admin` (`GET /api/v1/courses/managed-for-clos`, `POST/PUT/DELETE /api/v1/courses/{id}/clos/{cloId}`). CLO đã được câu hỏi (`practice_questions`/`exam_questions`) hoặc cấu trúc đề (`exam_structures`/`exam_structure_slots`) tham chiếu **bị chặn xóa cứng (`HTTP 409 Conflict`)**, chỉ chuyển `is_active = false`.
- **Ràng buộc Chống nộp trùng câu hỏi luyện tập (`MF-01`):** Bảng `practice_answers` áp dụng partial unique indexes trên câu chính (`uq_practice_answers_main_per_question`) và câu phụ (`uq_practice_answers_followup_per_index`), kèm check constraint `ck_practice_answers_follow_up_parent`.
- **Ràng buộc Cổng Ghi Danh, Cấu trúc Đề/Bloom, Hạn ngạch GMT+7 & Tạm dừng Đồng hồ (`MF-02`):** Sinh viên bắt buộc `enrolled` lớp active mới được khởi tạo `MF-01`/`MF-02` (`HTTP 403`); `MF-02` chọn câu hỏi theo cấu trúc đề/Bloom (`exam_structures`) active do Trưởng BM quản lý (**sinh viên không tự chọn độ khó**, thiếu cấu trúc trả `HTTP 409`); `mock_exam_quotas.used_count` đối chiếu động với `courses.max_mock_exams_per_day` theo GMT+7 (`HTTP 429`); bảng `mock_exam_sessions` có cột `paused_at` (`TIMESTAMPTZ NULL`) phục vụ tạm dừng/tiếp tục đồng hồ server-authoritative.
- **Ràng buộc Kỳ/Ca thi `FE`/`RE`, 2-Tier Clock, BYOD `device_id`, Không trùng đề & `ShiftMutationGuard` (`MF-04 v3 + v4.1`):** `official_exam_sessions` quản lý 2 đợt `FE`/`RE` độc lập và danh sách thí sinh `official_exam_candidates`; `real_exam_session_shifts` cấu hình sức chứa chuẩn `max_seats = 24` (trần vật lý `1–40`), phân công **"Giám khảo" (`examiner_user_id` là `lecturer`, không phải role đăng nhập thứ 7)**, áp dụng `Strict Gate Q7` (`HTTP 422 SHIFTS_REQUIRED_BEFORE_PREPARATION`) và `ShiftMutationGuard`; `student_exam_tickets` áp dụng `uq_tickets_shift_session_set` (`(shift_id, session_set_id)`), khóa vé theo thiết bị BYOD `device_id` + `kiosk_session_token_hash` (`oral-exam-desktop-kiosk` — repo riêng Windows 10/11 x64 Contract `v2.0`, bỏ ép khớp `ip_address` — chỉ ghi kiểm toán); `ticket_section_states` (cứng, `carry-over = 0`) & `ticket_slot_states` (tùy chọn, CHECK 2 nhánh + `fillfactor = 80`) kiểm soát đồng hồ 2 tầng ở cấp CSDL.
- **Ràng buộc Khóa điểm một chiều & Phúc khảo 5 bước:** Khi `student_exam_tickets.is_locked = true` (hoặc `in_class_exam_shifts.is_locked = true`), `OneWayLockInterceptor` chặn 100% `UPDATE`/`DELETE` trên `student_exam_tickets`, `ticket_section_states`, `ticket_slot_states`, `exam_question_submissions` và `in_class_exam_shifts` (`HTTP 403`), chỉ mở ngoại lệ duy nhất khi đơn `AppealRequest` (nộp trong hạn 3 ngày) được **`examination_officer`** điều phối 100% qua quy trình 5 bước ($\le 24$ bài/GV, loại trừ Giám khảo đầu) và phê duyệt `APPROVED` (R2/R7).
- **Ràng buộc Phương thức thi & Cấu hình Follow-up (R3):** `courses.exam_input_mode` và `real_exam_session_shifts.exam_input_mode` có CHECK `IN ('VoiceOnly', 'VoiceWithTranscriptEdit')`; cấu hình Follow-up thi thật MF-04 (`has_follow_up`, `1–5` câu mặc định `2`) thuộc độc quyền 100% của `department_head` (`examination_officer` tuyệt đối không được cấu hình follow-up).
- **Ràng buộc Giới hạn quyền Giám thị (R4):** Cán bộ coi thi (`proctor`) chỉ điểm danh thí sinh (`SeatNumber` `1..max_seats`, chuẩn 24, tối đa 40, thẻ SV/CCCD) và ghi nhận nhật ký vi phạm vào `exam_anti_cheat_logs` qua `/hubs/anti-cheat`. Cắt bỏ toàn bộ quyền mở/đóng ca thi, mở khóa thiết bị BYOD (`unlock-device`), import DSSV hay xem/sửa điểm.
- **Ràng buộc Vòng đời vé thi 7 bước & Phân nhóm Hậu kiểm:** `student_exam_tickets.status` có CHECK `IN ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED', 'LOCKED')`; bài thi có `is_suspicious == true` hoặc `ai_confidence_score < 0.70` tự động vào Nhóm 1 ưu tiên hậu kiểm trên Evidence Panel.
- **Ràng buộc Phê duyệt Bộ đề & Xác nhận điểm:** `exam_sets.status` có CHECK `IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'OFFICIAL', 'HANDED_OVER', 'REJECTED', 'ARCHIVED')` (chỉ đề `OFFICIAL`/`HANDED_OVER` được nạp vào `official_exam_session_sets`); `student_exam_tickets.student_acknowledgement_status` có CHECK `IN ('PENDING', 'ACKNOWLEDGED', 'APPEALED')`.
- **Ràng buộc Phân định Dead-Letter Queue (R2):** Bảng `dead_letter_queues` phân định rõ theo `flow_type` và `managed_by_role`: **`admin`** toàn quyền quản lý và kích hoạt replay DLQ cho **`MF-01`** (`PRACTICE`), **`MF-02`** (`MOCK_EXAM`) (và các tác vụ `MF-05` nội bộ); **`examination_officer`** toàn quyền quản lý và kích hoạt replay DLQ cho **`MF-04`** (`OFFICIAL_EXAM`); **`department_head` bị cắt bỏ hoàn toàn khỏi quyền quản lý/replay DLQ** (đồng bộ 100% với `AGENTS.md`).
- **Ràng buộc Phân cấp Học thuật, Đồng nhất `class_enrollments` & Khóa Tương tranh Sĩ số (R5):** Cột `courses.department_head_user_id` do Admin chỉ định; bảng `course_lecturers` liên kết N-N giữa Môn học và Giảng viên; cả đường giảng viên thêm sinh viên trực tiếp và sinh viên tự nhập mật khẩu tham gia lớp đều lưu chung một dạng bản ghi trên `class_enrollments` và sử dụng **PostgreSQL transaction-scoped advisory lock theo `class_id`** chống race condition vượt `classes.max_students`.
- **Ràng buộc Ca thi tại lớp theo CLO/Độ khó, TOTP 5 phút & Ẩn điểm SV trước khi Chốt (`MF-05` / R6):** Chỉ Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`) được sở hữu/điều khiển ca (`total_questions_per_student` `1–10`, `selected_difficulties` `['easy','medium','hard']`, `question_pool_mode` **`'ALL_COURSE_BANK'`** | **`'SELECTED_CLOS'`** kèm `selected_clo_ids` & `pool-stats` — đã đồng bộ BE `SELECTED_CLOS`, giữ đọc tương thích ngược ca cũ `SELECTED_POOL`, chặn `HTTP 422` khi thiếu câu mà không tự bù); mật khẩu TOTP 5 phút + 60s grace period lưu tại `in_class_shift_passwords` chuẩn 3NF; `in_class_shift_participants.status` chuẩn hóa 6 trạng thái (`JOINED`, `IN_PROGRESS`, `SUBMITTED`, `GRADED`, `FINALIZED`, `ABSENT`); bù điểm Follow-up theo `ComputeEffectiveQuestionScore`; `GradingQueueWorker` (`x12`) đẩy điểm thời gian thực qua `/hubs/in-class-shift` cho **Giảng viên** hậu kiểm (`AUDITED`), còn **Sinh viên khi thi chỉ thấy trạng thái `đã nộp / đang chấm / đã chấm` + câu hỏi phụ (nếu có), và con số điểm & nhận xét của Sinh viên chỉ hiện sau khi Giảng viên bấm Chốt điểm (`FINALIZED`, `is_locked = true`)**.
- **Ràng buộc Thời gian không tương tác (`SessionInactivityTimeoutMinutes` MF-01):** Mặc định `5` phút trong `system_configs`; quá 5 phút không tương tác (`last_activity_at`), phiên tự đóng bảo toàn điểm các câu đã làm và trả `HTTP 410 Gone` (RFC 7807) nếu gọi tiếp.
