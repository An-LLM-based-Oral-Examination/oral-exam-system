# Sổ Quyết Định Kiến Trúc & Vận Hành (`DECISIONS`) — FA26SE166

> Tổng hợp cô đọng các quyết định kiến trúc, nghiệp vụ và kỷ luật vận hành còn hiệu lực cho toàn hệ thống **Oral Examination System (FA26SE166)**. Mọi chi tiết bảng/cột xem tại [`ERD_DATABASE_DESIGN.md`](../02_database/ERD_DATABASE_DESIGN.md); chi tiết endpoint xem tại [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md).

---

## DEC-01 — Kiến Trúc CSDL 52 Bảng 3NF (`v3` 50 Bảng + `v4.1` +2 Bảng, 100% Additive)

- **Quyết định:** Chuẩn hóa CSDL PostgreSQL 16 lên **52 bảng 3NF** (`52 DbSet<>`), gồm nền tảng 38 bảng $\to$ `MF-04 v3` (`50` bảng, `InitialCleanBaseline`) $\to$ `MF-04 v4.1` (`+2` bảng `exam_question_items`, `ticket_slot_states`, migration `AddMf04V4MultiArchetypeAndSlotTimers`).
- **Quy tắc bất biến:**
  - `100%` additive từ `v3` lên `v4.1` (`0` `DropTable`, `0` `DropColumn`, `0%` breaking change cho `MF-01/02/03/05` và Desktop Kiosk).
  - Khóa toàn vẹn dữ liệu bằng **`12` Composite FKs**, chống nộp trùng bằng PostgreSQL 16 **`UNIQUE (...) NULLS NOT DISTINCT`**, đặt **`WITH (fillfactor = 80)`** cho `ticket_slot_states` & `exam_question_submissions` để tối ưu HOT Updates.
  - Giữ bất biến **`1 ExamQuestion = 1 Rubric gốc (∑ = 10.0)`**; bảng `exam_question_items` chỉ gồm 8 cột thuần 3NF (không `rubric_id` riêng, không timer riêng từng câu con).
  - Bảo vệ bất biến điểm & trạng thái thi bằng **`OneWayLockInterceptor`** (mở ngoại lệ duy nhất qua Phúc khảo 5 bước của Khảo thí).

---

## DEC-02 — Phân Vai Sắc Nét TBM – GV – Khảo Thí & 7 Question Archetypes (`MF-03` & `MF-04`)

- **Trưởng Bộ Môn (`department_head`):**
  - Sở hữu `CourseQuestionType` gắn **7 `QuestionArchetype`**: `ORAL_STANDARD`, `STIMULUS_MULTI_ORAL`, `ORAL_CLOZE_READ_ALOUD`, `TEXT_WRITING`, `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL` (khóa đổi archetype khi đã tham chiếu `409 QUESTION_TYPE_ARCHETYPE_IN_USE`).
  - Sở hữu **Khung đề 2 tầng (`Section → Slot`)** với `∑ max_points = 10.00`, hành lang `min_sub_items..max_sub_items`, `context_source_slot_id` (DAG không trỏ ngược/vòng lặp), `grading_mode` (`TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC`, `TEXT_RUBRIC`, `CROSS_BLOCK_CHECK`), chế độ trả lời, Follow-up, `prep_seconds`, `max_audio_plays (1..5)`, `allow_notepad`, `keep_stimulus_visible`.
  - Quản lý **Ngân hàng Bộ Đề** đa kỳ (chống trùng cùng kỳ, cho phép thu hồi trước khi phát vé) và CRUD `course_clos` 3NF (chặn xóa `HTTP 409` khi đang tham chiếu, hướng dẫn `is_active = false`).
- **Giảng Viên (`lecturer`):**
  - Soạn bộ đề theo `Section → Slot` (được phân công hoặc chủ động nạp Kho môn): chọn từ Ngân hàng bị khóa cứng `read-only` (clone thành `PaperCopy` niêm phong, tự lọc theo loại + `min..max` + bắt buộc có `audio_object_key` nếu Slot dùng Audio), hoặc Tạo tay (1 Rubric gốc `∑ = 10.0` + câu con trong đúng `min..max`).
  - Sở hữu lớp học & Ca kiểm tra tại lớp **`MF-05`** (`Class.LecturerId`): chọn nguồn `ALL_COURSE_BANK` hoặc `SELECTED_CLOS` (giữ tương thích đọc `SELECTED_POOL` cũ), TOTP 5 phút + grace, xem điểm AI real-time và chốt sổ `FINALIZED` (SV chỉ thấy điểm & nhận xét sau `FINALIZED`).
  - Tham gia vai trò **"Giám khảo"** (`examiner_user_id`, không phải role thứ 7) hậu kiểm Waveform/Evidence hoặc chấm lại phúc khảo ($\le 24$ bài/GV, khác Giám khảo đầu).
- **Cán Bộ Khảo Thí (`examination_officer`) & Giám Thị (`proctor`):**
  - **EO 5 bước chuẩn:** (1) Kỳ thi `FE`/`RE` & Import DSSV (`official_exam_candidates`) $\to$ (2) Tạo ca/phòng (`max_seats` chuẩn `24`, trần `40`) $\to$ (3) Yêu cầu & nhận bàn giao bộ đề (`SHIFTS_REQUIRED_BEFORE_PREPARATION`) $\to$ (4) Phân bổ ngẫu nhiên cân bằng ca cuối (chênh $\le 1$ SV/phòng) & phát đề $\to$ (5) Công bố điểm One-Way Lock, xuất Excel/PDF ký số PKI & điều phối Phúc khảo 5 bước. Đã loại bỏ cấu hình học thuật/Follow-up khỏi màn EO.
  - **Proctor:** Chỉ điểm danh `SeatNumber` `1..max_seats` và ghi nhận vi phạm vào `exam_anti_cheat_logs` (`/hubs/anti-cheat`); cấm can thiệp ca thi, vé/thiết bị hay điểm số.

---

## DEC-03 — Luật Đồng Hồ 2 Tầng (`Section` Cứng Tuyệt Đối + `Slot` Nội Bộ)

- **Tầng `Section`:** **Đồng hồ cứng tuyệt đối — `carry-over = 0`** giữa các Section (`unusedSecondsCarriedOut = 0`, `carryOverSeconds = 0`). Hết giờ Section lập tức khóa toàn bộ Slot còn lại của Section đó.
- **Tầng `Slot` trong cùng 1 `Section`:**
  - Nếu `has_strict_slot_timers = false` (mặc định cho môn SE): toàn Section dùng chung 1 đồng hồ Section.
  - Nếu `has_strict_slot_timers = true` (vd `PEN401`): mọi Slot có `duration_seconds >= 15` ($\sum \le \text{section.durationMinutes} \times 60$); chỉ chuyển thời gian dư sang Slot kế tiếp **trong cùng Section** khi `allow_slot_carry_over = true` và luôn chặn trần tại `section.deadline_utc`.
- **Ân hạn nộp bài (`Grace`):** `5 giây` phía server cho cả Slot và Section; quá hạn trả **`409 SLOT_LOCKED`** hoặc **`409 SECTION_LOCKED`** (chỉ chuyển bước kế tiếp, không khóa nhầm cả vé).
- **Tầng Câu hỏi con (`exam_question_items`):** Không có đồng hồ riêng; dùng chung đồng hồ của Slot/Section.

---

## DEC-04 — Bảo Mật Media R2 Private & Chống Chịu Sự Cố Phòng Thi

- **Không dùng public `audio_url`:** Cấm tuyệt đối lưu hay trả URL công khai cho audio đề thi. DB chỉ lưu private key **`audio_object_key`** (trên `exam_questions`) và **`prompt_tts_audio_key`** (trên `exam_question_items`, sinh sẵn 1 lần khi `APPROVED` — cấm gọi TTS live trong giờ thi).
- **Presigned GET URL ngắn hạn:** Backend cấp Presigned GET URL (`TTL = 5 phút`) khi thí sinh vào `LobbyScreen` (hoặc lúc GV/TBM xem trước đề).
- **Zero-R2 cho `MF-01/02/05`:** Chỉ `MF-04` lưu audio bài làm (`STT_MSSV.webm` + SHA-256) trên Cloudflare R2.
- **Writing Auto-Save 2 lớp:** Lưu cục bộ mã hóa `AES-256-GCM` vào IndexedDB mỗi **3 giây**; đồng bộ nền `PUT .../writing-draft` lên PostgreSQL mỗi **45–60 giây** khi nội dung đổi (kèm `contentHash` + `draftVersion` chống ghi đè ngược, giảm 70–80% tải WAL).

---

## DEC-05 — Desktop Kiosk Windows 10/11 x64 BYOD (`oral-exam-desktop-kiosk`, Contract `v2.0`)

- **Nền tảng mục tiêu:** Ứng dụng Desktop **Windows 10/11 x64** cài trên laptop cá nhân sinh viên (BYOD) tại phòng thi có Giám thị (`Electron 45 + React 19 + Oes.WindowsAgent`); Web Kiosk trên SPA chỉ là bản giả lập/dự phòng kiểm thử.
- **Khóa vé theo Thiết bị & Phiên:** Mỗi vé thi khóa chặt **1 thiết bị (`X-Device-Id`) + 1 phiên active**; **không dùng `ip_address` để từ chối thi** (Wi-Fi/NAT đổi IP — chỉ ghi kiểm toán). Đổi máy dự phòng do Khảo thí mở khóa có lý do (`UnlockExamTicketDevice`), chạy Fast-Forward đồng hồ 2 tầng và bảo toàn `audio_play_count` + `writing-draft`.
- **Chống gian lận trong phạm vi app & Pre-Cache:** Chống gian lận giới hạn trung thực trong phạm vi ứng dụng và Windows Agent (không hứa khóa cấp OS vượt quyền); Pre-Cache toàn bộ audio đề thi mã hóa `AES-256-GCM` tại Lobby để phát 100% cục bộ không phụ thuộc Wi-Fi trong lúc làm bài.

---

## DEC-06 — Phân Công Sở Hữu, UI Chuẩn & Kỷ Luật Phát Hành

- **Phân công sở hữu (đồng bộ 100% [`D:\Đồ Án\AGENTS.md`](../../../AGENTS.md) & [`frontend/AGENTS.md`](../../frontend/AGENTS.md)):**
  - **Nguyễn Quang Thành (Team Leader & Lead BE Architect):** `API/`, `Features/{Practice,MockExams,InClassShifts,OfficialExams,Appeals,Admin}`, Full-stack **Admin (`Admin BE + FE`)**, **BE + FE `MF-05` (`InClassShifts`)**, **BE Khảo thí & Phúc khảo 5 bước (`MF-04`)**, SignalR Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`), Báo cáo Khảo thí (`.xlsx` + PDF ký số PKI), `MF-01/02`, VPS Production & kiến trúc tổng thể / Go-No-Go.
  - **Nguyễn Trọng Tốt (BE Dev, AI Specialist & QA Lead):** `Infrastructure/{Services,Authentication}/`, `Features/{Auth,QuestionBank,AcademicCatalog,AcademicHierarchy,Courses,Semesters,Notifications,DeadLetterQueue,Speech}`, `tests/`, Dual Auth (`auth_version`, HttpOnly refresh session, Rate Limiting), `MF-03` (Hai kho đề R8 & Multimodal AI), AI/STT/TTS/R2 Polly & DLQ, `OneWayLockInterceptor`, kiểm thử xUnit / PostgreSQL Integration / `NetArchTest`.
  - **Phạm Nguyễn Đăng Hải (DB Specialist & FE Dev):** `docker-compose.yml`, lược đồ PostgreSQL 16 3NF (`38 → 50 → 52` bảng & Migrations; cấm code logic C# BE ngoài Migration/DB khi chưa điều phối); `PortalChrome`, FE Student Dashboard (FE-10), Lớp học SV, Lịch sử (FE-02), Thi thử `MF-02`, Trưởng BM (CLO 3NF / phân công GV / Loại câu hỏi 7 Archetypes / Khung đề 2 tầng / duyệt đề / Ngân hàng Bộ Đề `MF-03`), Giảng viên soạn đề (`CreateQuestionPage.tsx`, `ExamAuthoringPage.tsx`), Khảo thí (EO 5 bước) & Phúc khảo `MF-04`.
  - **Lê Vũ Hoàng (Lead FE Architect & Fullstack Coordinator):** Kiến trúc lõi `frontend/src/*` (React 19 Vite SPA + Router v7 Guards 6 roles + Tailwind v4 *Calm Academic Depth* + `AuthContext` + lightweight stores/hooks + Axios RFC 7807); FE `MF-01` (Luyện tập), Web Kiosk Fallback (`OfficialExamPage.tsx`) & Giám thị `MF-04`, Evidence Panel Wavesurfer.js (`AuditEvidencePage.tsx`, `AppealRegradeEvidenceDrawer.tsx`), Auth UI, Notification in-app FE-11.
- **Chuẩn UI & Thông báo:** Toàn bộ Web SPA theo hướng *Calm Academic Depth* đủ **7 trạng thái UI** (tải, trống, lỗi RFC 7807, đang lưu, thành công, hết quyền/hết hạn, khôi phục sau refresh), cấm 3D/Three.js gây nhiễu khi thi. Thông báo chính thức sử dụng **In-App `notifications` 3NF** (không dùng SMTP ngoài).
- **Kỷ luật dữ liệu & Git:** Giữ nguyên `PRF192`, `CSD201`, `DBI202`, `ENT*`; các thao tác purge dữ liệu cũ (`PRN231`/`SWD392`/`SWR302`) chỉ từng chạy dry-run `ROLLBACK`, chưa xóa thật. Không tự ý `git commit`, `git push`, `merge` hay `deploy` khi chưa có lệnh rõ của Team Leader.
