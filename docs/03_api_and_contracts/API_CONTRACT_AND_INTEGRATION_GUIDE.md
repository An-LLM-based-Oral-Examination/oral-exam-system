# QUY ƯỚC GIAO TIẾP VÀ TÍCH HỢP FE - BE (API CONTRACT & INTEGRATION GUIDE v6.4 — 33 v1 Controllers & MF-04 v3 + v4.1)
**Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm (FA26SE166) — Đại học FPT TP.HCM (FPT SG)  
**Tài liệu này là Hợp đồng Giao tiếp Chuẩn (Canonical Truth Contract v6.4) quy định bắt buộc (Mandatory) giữa hệ thống Client (2 phân hệ) và Backend (.NET 8 Clean Architecture) cho 4 thành viên:**  
- 🧑 **Nguyễn Quang Thành (Team Leader & Lead BE Architect):** BE `MF-01` (`Practice`) / `MF-02` (`MockExams`), Full-stack Admin (`Admin BE + Admin FE`), BE + FE `MF-05` (`InClassShifts`), Gói BE Khảo thí & Phúc khảo 5 bước `MF-04` (`OfficialExams`, `Appeals`), Báo cáo Khảo thí (`.xlsx` + PDF ký số PKI), 3 SignalR Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`), vận hành VPS Production & điều phối kiến trúc tổng thể.  
- 🧑 **Nguyễn Trọng Tốt (BE Dev, AI Specialist & QA Lead):** Dual Auth (`users.auth_version`, HttpOnly cookie `oes_refresh_session`, Rate Limiting), `MF-03` (Hai kho câu hỏi độc lập R8 & Multimodal AI Gemini 1.5 Flash/Pro CoT + Whisper STT, Barem Rubric $\sum \equiv 10.0$), Resilience Pipeline Polly/DLQ, `OneWayLockInterceptor`, `ShiftMutationGuard` và toàn bộ chiến lược kiểm thử QA Suites (xUnit, PostgreSQL Integration, NetArchTest).  
- 🧑 **Phạm Nguyễn Đăng Hải (DB Specialist & FE Dev):** Thiết kế & vận hành CSDL PostgreSQL 16+ gồm **52 bảng thuần 3NF (`52 DbSet<>` — tiến hóa từ nền 38 bảng $\to$ `v3` 50 bảng $\to$ `v4.1` 52 bảng)** (không code logic C# BE ngoài phạm vi Migration/DB khi chưa điều phối); Khung Layout chung (`PortalChrome`), FE Student Dashboard (`FE-10`), Lớp học Sinh viên, Lịch sử (`FE-02`), Thi thử `MF-02`, Trưởng BM quản lý CLO/7 Archetypes/Khung đề 2 tầng/Ngân hàng Bộ đề `MF-03`, và FE Khảo thí/Phúc khảo `MF-04`.  
- 🧑 **Lê Vũ Hoàng (Lead FE Architect & Fullstack Coordinator):** Core React 19 SPA (Vite + Router DOM v7 Guards 6 roles + Tailwind CSS v4 *Calm Academic Depth* + React AuthContext + BroadcastChannel + Web Locks + Axios RFC 7807), FE `MF-01`, Web Kiosk Prototype/Fallback (`OfficialExamPage.tsx`) & Desktop Kiosk BYOD (`oral-exam-desktop-kiosk`), Giám thị `MF-04`, Evidence Panel Wavesurfer.js, Auth UI và Hộp thư thông báo in-app (`FE-11`).  

> [!IMPORTANT]
> **CHUẨN HỢP ĐỒNG HIỆN HÀNH (`2026-12-02` — `MF-04 v3 + v4.1` & HỢP NHẤT SỔ TAY TÍCH HỢP FE):**
> - **Đặc tả chi tiết chuẩn mới nhất cho `MF-03` / `MF-04` (Nguồn Sự Thật Duy Nhất, 0% breaking change):**
>   1. [**`MF04_API_CONTRACT_V4_1.md`**](./MF04_API_CONTRACT_V4_1.md) (**`v1.1`** — `50` bảng 3NF): `CourseQuestionTypes`, `OfficialBlueprints` 2 tầng (`Section → Slot`, `∑ max_points = 10.00`, auto-versioning `v1 → v2`), `ExamSetBank` đa học kỳ, EO 5 bước (`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`, bỏ cấu hình Voice/Buffer/Follow-up khỏi màn EO), Kiosk nhiều Phần và Hậu kiểm quy đổi trọng số.
>   2. [**`MF04_API_CONTRACT_V4_1.md`**](./MF04_API_CONTRACT_V4_1.md) (**`v2.0`** — `52` bảng 3NF, 100% additive trên `v1.1`): **7 `QuestionArchetype`**, bảng con `exam_question_items` (8 cột 3NF, giữ bất biến 1 Rubric gốc `∑ = 10.0`) & `ticket_slot_states`, **Luật Đồng hồ 2 Tầng** (`Section` đồng hồ cứng tuyệt đối `carry-over = 0`; `Slot` tùy chọn strict timer + `allow_slot_carry_over` nội bộ Section, ân hạn `5s` $\to$ `409 SLOT_LOCKED`/`SECTION_LOCKED`), **Bảo mật Media R2 Private** (`POST /api/v1/questions/upload-audio`, `GET .../audio-preview-url`, `POST .../media-urls` cấp Presigned GET URL 5 phút — **KHÔNG dùng public `audio_url`**), `POST .../slots/{slotId}/complete`, `POST .../consume-audio-play` (`409 AUDIO_PLAY_LIMIT_EXCEEDED`), và `PUT .../writing-draft` (`409 STALE_DRAFT_VERSION`).
> - **Desktop Kiosk BYOD (`oral-exam-desktop-kiosk` — Windows 10/11 x64, Electron 45 + `Oes.WindowsAgent`, Contract `v2.0`):** Đã triển khai ở repo riêng cho luồng thí sinh `MF-04` (khóa vé theo `X-Device-Id` + `X-Kiosk-Session-Token`, **bỏ kiểm tra khớp cứng `ip_address`** — cột `ip_address` chỉ lưu kiểm toán; đổi máy qua `POST .../unlock-device` + Fast-Forward 2 tầng `Section → Slot`; Heartbeat 15–30s; 12 `AntiCheatEventType`; Pre-Cache Audio R2 Private `AES-256-GCM`; Writing auto-save `3s` local / `45–60s` DB). Trang Web `OfficialExamPage.tsx` trên SPA đóng vai trò Web Kiosk Prototype/Fallback.
> - **Đã hợp nhất 100% nội dung còn giá trị** từ sổ tay tích hợp FE cũ (`FE_AGENT_BACKEND_INTEGRATION_HANDBOOK.md`), `QUESTION_APPROVAL_API.md` và `SHIFT_MANAGEMENT_API.md` (Ánh xạ 6 Roles BE↔FE, 12 mã `409 ShiftMutationErrors`, `GET /api/v1/questions/my-approved`, Hardening PR1/PR2 `CURRENT_PASSWORD_WRONG`, `413/415` 25MB audio magic bytes, `503 PDF_SIGNING_CERT_MISSING`, `GET /api/v1/practice/config`, CORS Exposed Headers, Evidence Panel `mainSubmissions[]` & `audio-playback-url`) trực tiếp vào tài liệu này (Mục 3, 4.3, 5.3, 5.7 và 6.3).

**Kiến trúc Tổng thể & Quy chuẩn Bất biến (Canonical Invariants v6.4):**  
- **Kiến trúc 2 Client tích hợp API:**  
  1. **Web SPA (`React 19 Vite`, Port `3000` / dev `:5173` — Đã hiện thực):** Giao diện chuẩn *Calm Academic Depth* (xử lý đủ 7 trạng thái UI, không dùng hiệu ứng 3D/Three.js gây nhiễu) phục vụ toàn bộ 6 vai trò (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`).  
  2. **Desktop Kiosk (`oral-exam-desktop-kiosk` — Windows 10/11 x64 BYOD, Contract `v2.0`):** Ứng dụng chuyên biệt cài đặt trên laptop cá nhân sinh viên mang vào phòng thi có Giám thị (`MF-04`), khóa vé theo thiết bị (`X-Device-Id` + `X-Kiosk-Session-Token`), chống gian lận cấp app (`Oes.WindowsAgent`, 12 `AntiCheatEventType`), đồng hồ 2 tầng (`Section` cứng `carry-over = 0`, `Slot` carry-over nội bộ), Pre-Cache Audio R2 Private `AES-256-GCM`, Writing Auto-Save 2 lớp. Trang Web `OfficialExamPage.tsx` đóng vai trò **Web Kiosk Prototype/Fallback**.  
- **Quy mô thành phần Backend thực tế (Port `5000`):** **33 v1 REST Controllers** chuẩn RFC 7807 `ProblemDetails`, **5 Background Workers** (`GradingQueueWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker`, `OfficialExamDlqReplayWorker`, `InClassShiftAutoCloseWorker`), **52 bảng thuần 3NF (`52 DbSet<>`, `2` active EF migrations `InitialCleanBaseline` + `AddMf04V4MultiArchetypeAndSlotTimers`)**, và **3 SignalR Hubs** chính thức:  
  - `/hubs/practice` (`PracticeHub` — Luyện tập tự do `MF-01`)  
  - `/hubs/in-class-shift` (`InClassShiftHub` — Ca thi trong lớp `MF-05`)  
  - `/hubs/anti-cheat` (`AntiCheatHub` — Cảnh báo vi phạm phòng thi `MF-04`)  
- **Cô lập tuyệt đối 2 Kho Đề (Quy chuẩn R8):**  
  - Kho câu hỏi luyện tập **`practice_questions`** (`APPROVED` + `isActive`) dùng chung cho **3 phân hệ đánh giá quá trình**: Luyện tập tự do (`MF-01`: `practice_*`), Thi thử bấm giờ (`MF-02`: `mock_exam_*`) và Ca thi trong lớp (`MF-05`: `in_class_*`), thực thi chính sách **Zero-R2** (chỉ lưu văn bản `transcript`, tuyệt đối không lưu audio lên Cloudflare R2).  
  - Tuyệt đối tách biệt 100% với kho câu hỏi thi cử bảo mật **`exam_questions` + `exam_question_items`** chỉ dành riêng cho **Kỳ thi thật `MF-04`** (lưu audio ngữ liệu trong R2 private bucket qua `audio_object_key` / `prompt_tts_audio_key`, **không có public `audio_url`**).  
- **Enrollment Gate & Đồng nhất `class_enrollments`:** Bản ghi `class_enrollments` hoàn toàn đồng nhất giữa đường Giảng viên thêm trực tiếp và đường Sinh viên tự nhập mật khẩu `join` (có PostgreSQL advisory lock chống vượt sĩ số). Sinh viên bắt buộc đang ghi danh (`enrolled`) vào lớp active của môn active mới được vào `MF-01` / `MF-02` (`HTTP 403 Forbidden`). Màn hình đệm cấu hình động 10–300 giây (mặc định 60s đọc qua `GET /api/v1/practice/config`) cho phép nghe TTS, thu âm STT và hiệu đính thuật ngữ Code-Switching trước khi nộp.  
- **Quota Guard & Đồng hồ Server-Authoritative (`MF-02`):** Đếm trực tiếp từ PostgreSQL theo hạn ngạch môn học `max_mock_exams_per_day` tính theo múi giờ GMT+7 (`HTTP 429` kèm `errorCode = "QUOTA_EXCEEDED"`), câu hỏi bốc tự động theo cấu trúc đề `MOCK` & ma trận Bloom `ExamStructure` active của Trưởng BM (`HTTP 409` nếu thiếu — sinh viên không tự chọn độ khó), hỗ trợ tạm dừng/tiếp tục qua cột `paused_at` (kẹp trần tối đa `15 phút`) và bù điểm Follow-up theo `ComputeEffectiveQuestionScore`.  
- **Hàng đợi RAM, `FOR UPDATE SKIP LOCKED` & Chấm song song:** `BoundedChannel` 1,000 slots (`FullMode.Wait`) kết hợp Persist-First $< 100$ms, Worker đa luồng (`MaxDegreeOfParallelism = 12`), Polly Retry (2s–4s–8s) và cứu hộ `dead_letter_queues` định kỳ 5 phút/lần (`admin`: MF-01/02/05; `examination_officer`: MF-04).  
- **Thi thật phòng thi & Phúc khảo 5 bước (`MF-04`):** Upload Cloudflare R2 tệp bất biến `STT_MSSV.webm` (+ `_I{itemOrder}` cho câu con) + niêm phong SHA-256 (nhánh `TEXT_WRITING` cho phép `audioObjectKey = null`), Kiosk 0% hiện điểm tại phòng thi, công bố điểm kích hoạt Khóa một chiều `OneWayLockInterceptor` (`HTTP 403`), và quy trình Phúc khảo 5 bước (nộp trong hạn 3 ngày) do **100% `examination_officer` điều phối** ($\le 24$ bài/GV, loại trừ Giám khảo đầu).

---

## 1. QUY ƯỚC CHUNG VỀ API (RESTFUL)
- **Base URL:** Tất cả REST API phải bắt đầu bằng tiền tố `/api/v1/`.
- **Định dạng dữ liệu:** Bắt buộc giao tiếp bằng `application/json` (UTF-8), ngoại trừ các API upload tệp dùng `multipart/form-data`.
- **Quy tắc Naming Convention & Vai trò Đăng nhập:**
  - URL luôn dùng chữ thường và dấu gạch ngang (kebab-case). Ví dụ: `/api/v1/official-exams/shifts` (KHÔNG DÙNG: `/api/v1/OfficialExams` hay `/api/v1/exam_sessions`).
  - Response JSON từ Backend trả về bắt buộc định dạng **camelCase** (ví dụ: `studentId`, `totalScore`, `roomLab`, `seatNumber`, `ipAddress`) để Client ánh xạ thẳng vào TypeScript Interface / DTO.
  - Phân quyền RBAC nghiêm ngặt theo đúng **6 vai trò đăng nhập (User Roles)**: `admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student` (Backend luôn là nơi quyết định cuối cùng về quyền, tính hợp lệ và điểm số; việc ẩn nút trên UI không thay thế kiểm tra phân quyền tại Backend).
  - **Làm rõ thuật ngữ "Giám khảo":** Trong luồng thi thật `MF-04`, **"Giám khảo"** là vai trò nghiệp vụ của Giảng viên (`lecturer`) được phân công chấm/hậu kiểm ca thi (`examiner_user_id`) hoặc chấm lại phúc khảo độc lập (`regrade_lecturer_id`), **tuyệt đối không phải role đăng nhập độc lập thứ 7**.

---

## 2. QUY CHUẨN XỬ LÝ LỖI (GLOBAL EXCEPTION - RFC 7807)
Backend tuyệt đối KHÔNG trả về chuỗi text thô. Mọi lỗi nghiệp vụ và hệ thống (`400`, `401`, `403`, `404`, `409`, `410`, `413`, `415`, `422`, `429`, `500`, `502`, `504`) đều phải bọc trong định dạng `ProblemDetails` theo chuẩn RFC 7807:

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.21",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "Tổng điểm Rubric phải bằng chính xác 10.00.",
  "errors": {
    "Criteria": [
      "Tổng điểm hiện tại đang là 9.50, còn thiếu 0.50 điểm để đạt 10.00"
    ]
  }
}
```

**Quy ước cho Frontend:**
- Cấu hình Axios Interceptor chặn HTTP Responses.
- Khi `status >= 400`: Đọc chuỗi `detail` để hiển thị thông báo lỗi tiếng Việt rõ ràng dễ hiểu cho người dùng.
- Nếu có object `errors`: Tự động highlight viền đỏ và hiển thị thông điệp lỗi dưới từng input tương ứng.

---

## 3. QUY ƯỚC MÃ HTTP STATUS CODE
- `200 OK`: Truy vấn hoặc cập nhật dữ liệu thành công.
- `201 Created`: Tạo mới tài nguyên thành công (kèm Header `Location` nếu có).
- `202 Accepted`: Tiếp nhận bài nộp bất đồng bộ Persist-First (`< 100ms`), đưa tác vụ chấm điểm vào hàng đợi bộ nhớ `BoundedChannel` (1,000 slots).
- `204 No Content`: Cập nhật hoặc xóa tài nguyên thành công không kèm nội dung trả về (ví dụ: sửa/xóa ca thi hợp lệ qua `ShiftMutationGuard` hoặc xóa CLO chưa từng được tham chiếu).
- `400 Bad Request`: Payload gửi lên sai cấu trúc cú pháp JSON, thiếu tham số bắt buộc, `CURRENT_PASSWORD_WRONG` (sai mật khẩu hiện tại ở `POST /api/v1/auth/change-password` — KHÔNG trả `401` để tránh interceptor hiểu nhầm hết hạn JWT), `X-Device-Id` sai regex `^[A-Za-z0-9._:-]{16,128}$`, `audioLevelDb` ngoài `[0..150]`.
- `401 Unauthorized`: Chưa đăng nhập, Token JWT hết hạn / sai chữ ký, hoặc `users.auth_version` trong DB đã tăng khiến JWT / Refresh Token cũ bị thu hồi tức thì.
- `403 Forbidden`: Bị từ chối quyền truy cập theo RBAC hoặc ranh giới sở hữu tài nguyên (ví dụ: Sinh viên chưa `enrolled` lớp active cố vào `MF-01`/`MF-02` [Enrollment Gate]; Giảng viên không trực tiếp phụ trách lớp `Class.LecturerId` cố tạo/điều khiển ca thi `MF-05`; `mustChangePassword = true` kèm `errorCode = "MUST_CHANGE_PASSWORD"`; hoặc cố tình sửa bài thi/section/slot đã bị Khóa điểm một chiều `is_locked = true`).
- `404 Not Found`: Không tìm thấy tài nguyên theo ID.
- `409 Conflict`: Xung đột trạng thái, tính duy nhất hoặc tham chiếu khóa ngoại nghiệp vụ:
  - Xóa `CourseClo` / `Rubric` / `CourseQuestionType` đang được tham chiếu (`QUESTION_TYPE_IN_USE`, `QUESTION_TYPE_ARCHETYPE_IN_USE`);
  - Trùng định danh `email`/`username`/`studentCode` không phân biệt hoa thường; trùng Đề mẫu duy nhất (`uq_exam_sets_active_sample_structure`); trùng bộ đề trong cùng học kỳ (`EXAM_SET_ALREADY_USED_IN_SEMESTER`); thu hồi đề đã có vé (`EXAM_SET_IN_USE_BY_TICKET`);
  - Môn học chưa có `ExamStructure` (`MOCK`) active khi bắt đầu thi thử `MF-02`; phiên `MF-01` đã hoàn tất hợp lệ (`completed`); nộp bài `MF-02` khi phiên đang tạm dừng;
  - Kiosk BYOD & Đồng hồ 2 tầng `v4.1`: `DEVICE_MISMATCH`, `ACTIVE_SESSION_CONFLICT`, `DEVICE_IN_USE_OTHER_TICKET`, `TICKET_LOCKED`, **`SLOT_LOCKED`**, **`SECTION_LOCKED`**, **`AUDIO_PLAY_LIMIT_EXCEEDED`**, **`STALE_DRAFT_VERSION`**, `SLOT_NOT_STARTED`, `SLOT_NOT_TIMED_OUT`, `UNANSWERED_QUESTIONS_IN_SLOT`;
  - Bảo vệ ca thi (`ShiftMutationGuard` — **12 mã `ShiftMutationErrors`**): `SHIFT_EXAM_PUBLISHED`, `SHIFT_NOT_SCHEDULED`, `SHIFT_ALREADY_STARTED`, `SHIFT_LOCKED`, `SHIFT_GRADES_FINALIZED`, `SHIFT_HAS_TICKETS`, `SHIFT_HAS_USED_TICKETS`, `SHIFT_HAS_SUBMISSIONS`, `SHIFT_HAS_ANTI_CHEAT_LOGS`, `SHIFT_HAS_PARTICIPANTS`, `SHIFT_HAS_PASSWORDS`, `SHIFT_CAPACITY_BELOW_ALLOCATION`;
  - Xung đột xoay vòng Refresh Token / `sign-out` (BE không xóa cookie `oes_refresh_session` ở nhánh `409`); replay DLQ đang chạy trong vòng 2 phút; `MarkInClassParticipantAbsent` khi ca còn `SCHEDULED` hoặc SV đã nộp bài.
- `410 Gone`: Phiên luyện tập `MF-01` tự động đóng do quá 5 phút không tương tác (`SessionInactivityTimeoutMinutes = 5`, bảo toàn nguyên vẹn điểm các câu đã làm) hoặc nộp câu trả lời `MF-02` khi đã hết hạn đồng hồ phiên thi.
- `413 Payload Too Large`: Tệp ảnh câu hỏi vượt quá **`5MB`** (`5,242,880 bytes`) hoặc tệp âm thanh (`/api/v1/questions/upload-audio`, `/api/v1/speech/stt`, `/api/v1/storage/upload-audio`) vượt quá **`25MB`** (`PAYLOAD_TOO_LARGE`).
- `415 Unsupported Media Type`: Tệp ảnh không khớp Magic Bytes `PNG`/`JPG`/`WEBP`, hoặc tệp âm thanh không khớp Magic Bytes 16 byte đầu của `WebM`/`WAV`/`OGG`/`MP3`/`MP4-M4A`/`FLAC` (`UNSUPPORTED_AUDIO_MEDIA_TYPE`).
- `422 Unprocessable Entity`: Vi phạm quy tắc nghiệp vụ bất biến: Rubric $\sum \neq 10.00$ hoặc vượt 2 chữ số thập phân; Blueprint $\sum \text{maxPoints} \neq 10.00$ (`BLUEPRINT_POINTS_SUM_INVALID`); `SHIFTS_REQUIRED_BEFORE_PREPARATION` (Strict Gate Q7); `SHIFT_DURATION_SHORTER_THAN_BLUEPRINT`; lỗi kiểm định `v4.1` (`SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS`, `SLOT_TIMER_REQUIRED`, `SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED`, `SLOT_TIMER_EXCEEDS_SECTION_DURATION`, `INVALID_SUB_ITEMS_CORRIDOR`, `ARCHETYPE_GRADING_MODE_MISMATCH`, `CONTEXT_SOURCE_SLOT_REQUIRED`, `SLOT_DAG_CYCLE_OR_BACKWARD_REF`, `SUB_ITEMS_COUNT_OUT_OF_RANGE`, `QUESTION_AUDIO_REQUIRED_FOR_SLOT`, `WRITING_NOT_ALLOWED_FOR_SLOT`); `YELLOW_OVERLAP_THRESHOLD_EXCEEDED` (`> 70%`); `QUESTION_TYPE_REQUIRED`; `REVOKE_REASON_REQUIRED`; `Model Answer < 50` ký tự; quá hạn 3 ngày nộp phúc khảo; hoặc `MF-05` có `selectedCloIds.length > totalQuestionsPerStudent` / thiếu câu trong pool.
- `429 Too Many Requests`: Hết hạn ngạch thi thử theo môn GMT+7 (`errorCode = "QUOTA_EXCEEDED"`) hoặc vượt ngưỡng Rate Limiting (`errorCode = "RATE_LIMITED"`, theo `userId` JWT trên route đã xác thực, kèm `Retry-After`).
- `500 Internal Server Error`: Lỗi máy chủ chưa được xử lý.
- `502 Bad Gateway`: Lỗi kết nối hoặc phản hồi không hợp lệ từ dịch vụ upstream bên thứ 3 (Cloudflare Whisper STT, Google Gemini AI, TTS) sau Polly Retry (`BAD_GATEWAY`).
- `503 Service Unavailable`: Dịch vụ chưa sẵn sàng hoặc thiếu/lỗi chứng thư PKI ký số PDF trên Production (`PDF_SIGNING_CERT_MISSING` / `SERVICE_UNAVAILABLE`).
- `504 Gateway Timeout`: Quá thời gian chờ phản hồi từ dịch vụ ngoại vi sau chu trình Polly Retry (3 lần: 2s, 4s, 8s — Attempt Timeout: 15s Whisper / 30s Gemini; Total Request Timeout: 45s Whisper / 90s Gemini — `GATEWAY_TIMEOUT`).

### 3.1. Bảng Ánh Xạ Vai Trò BE ↔ FE (6 Roles RBAC) & Hardening Auth / CORS
> **Cực kỳ quan trọng cho Frontend (`frontend/src/context/AuthContext.tsx`):** Backend phát JWT claim `role` theo `snake_case`, còn React `AuthContext` ánh xạ sang `PascalCase` (đặc biệt lưu ý `lecturer` ↔ `Instructor`):

| Backend JWT / DB `role` | Frontend `AuthContext` Role | Route mặc định FE (`AppRoutes.tsx`) | Phạm vi nghiệp vụ cốt lõi |
| :--- | :--- | :--- | :--- |
| `student` | `Student` | `/student/overview` | Lớp học, MF-01, MF-02, MF-05, Thi thật MF-04 (`/exam` & Desktop Kiosk), Lịch sử & Phúc khảo (`/results`) |
| `lecturer` | **`Instructor`** | `/lecturer/dashboard` | Lớp học & MF-05 (`Class.LecturerId`), Soạn câu hỏi & Bộ đề MF-03 (phân công & chủ động), Giám khảo hậu kiểm & chấm phúc khảo |
| `department_head` | `DepartmentHead` | `/department-head/dashboard` | CLO 3NF, 7 Archetypes (`CourseQuestionTypes`), Khung đề 2 tầng (`OfficialBlueprints`), Ngân hàng Bộ đề, Đề mẫu & Lọc trùng kho kỳ sau |
| `examination_officer` | `ExaminationOfficer` | `/examination-officer/dashboard` | EO 5 bước `FE`/`RE`, Import DSSV, Tạo Ca, Mở khóa BYOD, Công bố điểm + Excel/PDF PKI, Điều phối Phúc khảo 5 bước, DLQ MF-04 |
| `proctor` | `Proctor` | `/proctor/attendance` | **CHỈ** điểm danh ghế `1..maxSeats`, kiểm tra thẻ SV/CCCD và báo cáo vi phạm lên `AntiCheatHub` |
| `admin` | `Admin` | `/admin/dashboard` | Users (bulk import, `reset-password` No-SMTP, đổi role nhận `studentCode` tùy chọn), Học kỳ/Ngành/Môn/Offerings, `system_configs`, Quota MF-02, Audit Logs, Diagnostics, DLQ MF-01/02/05 |

- **CORS Exposed Headers (Dev `:5173` / Prod `:3000` / Desktop Kiosk):** Backend expose đầy đủ `Content-Disposition`, `X-Certificate-Hash`, `X-Signature-Thumbprint`, `Retry-After`, `X-Correlation-ID`, `X-STT-Confidence`, `X-STT-Provider`, `X-TTS-Provider`, `X-TTS-Voice`, `X-TTS-Rate`, `X-TTS-Fallback`, `X-TTS-Cache`.

---

## 4. BẢO MẬT & XÁC THỰC KÉP (DUAL AUTHENTICATION, `auth_version` & COOKIE SESSION CONTRACT)

### 4.1. Đăng nhập hệ thống, Quản trị Tài khoản & Cơ chế Thu hồi Phiên Tức thì

#### 4.1.1. Đăng nhập Google OAuth 2.0 / GIS Nonce Challenge
- **Bước chuẩn bị Nonce (Chống Replay ID-Token):** `POST /api/v1/auth/google-challenge` (Public, Rate Limited) $\to$ trả `200 OK` `{ "nonce": "...", "expiresIn": 300 }` và gắn HttpOnly cookie dùng một lần.
- **Endpoint đăng nhập chính:** `POST /api/v1/auth/google-login`
- **Quyền truy cập:** Public (Áp dụng Rate Limiting nhóm `auth-login`, vượt ngưỡng trả `429 Too Many Requests`)
- **Request Body:**
```json
{
  "idToken": "eyJhbGciOiJSUzI1NiIsImtpZCI6Ij..."
}
```
- **Hành vi bảo mật:** Xác thực chữ ký & `nonce` của Google ID-Token, đối chiếu `email` không phân biệt hoa thường trong bảng `users` (theo chính sách R2 `AZ-C04`, `Authentication:GoogleAllowedDomains` mặc định không giới hạn tên miền — hỗ trợ cả email FPT Workspace và Gmail cá nhân hợp lệ để tự tạo tài khoản `student` với `isActive = true, mustChangePassword = false` và không tự ghi danh lớp; các tài khoản đã tồn tại giữ nguyên `role` và `mustChangePassword` trong CSDL; tài khoản bị khóa trả `403 Forbidden`; quyền truy cập học phần `MF-01`/`MF-02`/`MF-05` bắt buộc đi qua ghi danh `class_enrollments` — Enrollment Gate `HTTP 403`). Thiết lập **HttpOnly cookie `oes_refresh_session`** (`SameSite=Strict`, `Path=/api/v1/auth`, `HttpOnly=true`, `Secure` trên HTTPS) để tự động duy trì/khôi phục phiên khi mở tab mới.
- **Response 200 OK (`BrowserGoogleLoginResponse`):**
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "user": {
    "id": "e4c5b2a1-0001-4000-8000-000000000004",
    "email": "hoanglvse170001@fpt.edu.vn",
    "fullName": "Lê Vũ Hoàng",
    "studentCode": "SE170001",
    "role": "student"
  }
}
```

#### 4.1.2. Đăng nhập bằng Tài khoản & Mật khẩu do Nhà trường cấp
- **Endpoint:** `POST /api/v1/auth/password-login`
- **Quyền truy cập:** Public (Áp dụng Rate Limiting nhóm `auth-login` + chống brute-force tạm khóa trả `429 Too Many Requests` kèm `Retry-After`)
- **Request Body (`PasswordLoginRequest`):**
```json
{
  "username": "SE170001",
  "password": "SchoolProvisionedPassword123!"
}
```
*(Hỗ trợ tra cứu không phân biệt hoa thường theo `username`, `email` hoặc `studentCode`; mật khẩu được kiểm chứng bằng chuẩn băm **`PBKDF2-SHA256`**).*
- **Response 200 OK (`BrowserPasswordLoginResponse`):** Thiết lập HttpOnly cookie `oes_refresh_session` và trả về `{ "accessToken", "tokenType": "Bearer", "expiresIn": 900, "mustChangePassword": true, "user": { ... } }`. Sai mật khẩu trả `401 Unauthorized`; không tìm thấy tài khoản trả `404`/`401` theo chính sách Auth; tài khoản bị khóa (`is_active = false`) trả `403 Forbidden`.

#### 4.1.3. Đổi mật khẩu lần đầu / định kỳ & Tăng `users.auth_version`
- **Endpoint:** `POST /api/v1/auth/change-password`
- **Quyền truy cập:** Authenticated (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`)
- **Request Body (`ChangePasswordRequest`):**
```json
{
  "currentPassword": "SchoolProvisionedPassword123!",
  "newPassword": "NewStrongPassword456!"
}
```
- **Hành vi bảo mật bất biến:** Băm mật khẩu mới bằng **`PBKDF2-SHA256`** (`PBKDF2 with HMAC-SHA256`, 100,000 iterations, 32 bytes salt), cập nhật `must_change_password = false`, `password_changed_at = UTC_NOW`, **tăng ngay cột `users.auth_version = auth_version + 1`** để thu hồi tức thì toàn bộ JWT Access Token và Refresh Token cũ trên các thiết bị/tab khác, đồng thời xoay vòng cấp mới HttpOnly cookie `oes_refresh_session` và `accessToken` mới cho phiên hiện tại.
- **Response 200 OK (`BrowserChangePasswordResponse`):**
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.new_ver...",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "mustChangePassword": false
}
```

#### 4.1.4. Lấy hồ sơ người dùng hiện tại (`GET /api/v1/auth/me`)
- **Endpoint:** `GET /api/v1/auth/me`
- **Quyền truy cập:** Authenticated (`Cache-Control: no-store`)
- **Mô tả:** Đối chiếu danh tính JWT (`sub` và `auth_version`) trực tiếp với CSDL và trả về hồ sơ `CurrentUserDto` mới nhất. Nếu tài khoản vừa bị Admin khóa, đổi quyền hoặc đổi mật khẩu làm lệch `auth_version`, trả ngay `401 Unauthorized` / `403 Forbidden`.
- **Response 200 OK (`CurrentUserDto`):**
```json
{
  "id": "e4c5b2a1-0001-4000-8000-000000000004",
  "email": "hoanglvse170001@fpt.edu.vn",
  "username": "se170001",
  "fullName": "Lê Vũ Hoàng",
  "studentCode": "SE170001",
  "department": "Software Engineering",
  "role": "student",
  "isActive": true,
  "mustChangePassword": false
}
```

#### 4.1.5. Quản trị viên cấp phát & cập nhật trạng thái/vai trò tài khoản (`/api/v1/admin/users`)
- **Cấp tài khoản mới:** `POST /api/v1/admin/users` (Role: `admin`)
  - Tạo tài khoản cho 6 vai trò (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`). Mật khẩu khởi tạo băm chuẩn **`PBKDF2-SHA256`**, mặc định bật **`mustChangePassword = true`** bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên, khởi tạo `auth_version = 1`.
  - **Ràng buộc Unique không phân biệt hoa thường:** Bảng `users` áp dụng unique indexes không phân biệt hoa thường (`LOWER(...)`) trên cả 3 định danh **`email`**, **`username`** và **`student_code`**. Trùng bất kỳ trường nào trả `409 Conflict`.
- **Khóa/Mở tài khoản, Đổi vai trò & Cấp lại mật khẩu tạm (Thu hồi phiên tức thì qua `users.auth_version`):**
  - `PUT /api/v1/admin/users/{id}/status` (Alias `PATCH`): cập nhật `isActive = false/true` kèm `reason`. Khi khóa tài khoản (`isActive = false`), hệ thống **tăng ngay `users.auth_version`** và thu hồi toàn bộ Refresh Token đang hoạt động $\to$ mọi JWT/Refresh Token cũ bị từ chối tức thì (`401 Unauthorized` / `403 Forbidden`).
  - `PUT /api/v1/admin/users/{id}/role` (Alias `PATCH`): cập nhật `role` trong 6 vai trò hợp lệ và **tăng ngay `users.auth_version`** $\to$ buộc phiên hiện tại nhận lại quyền mới, chặn đứng việc dùng tiếp JWT mang claim `role` cũ (`401 Unauthorized`).
  - `POST /api/v1/admin/users/{id}/reset-password` (Role: `admin` — Chính sách No-SMTP R2 `AZ-N18`): nhận body `{ "temporaryPassword": "...", "reason": "..." }`, băm bằng `PBKDF2-SHA256`, đặt **`mustChangePassword = true`**, **tăng ngay `users.auth_version`**, thu hồi toàn bộ Refresh Token đang hoạt động, ghi nhật ký `AuditLog` (`USER_PASSWORD_RESET`) và trả về `AdminUserItemDto` (`mustChangePassword: true`). Hệ thống không gửi email SMTP ngoài và không mở self-service `forgot-password`; thông báo người dùng đi qua `notifications` 3NF hoặc cán bộ/Admin bàn giao mật khẩu tạm trực tiếp.
- **Request Body (`POST /api/v1/admin/users`):**
```json
{
  "email": "teacher.an@fpt.edu.vn",
  "fullName": "Nguyễn Văn An",
  "password": "InitialPassword123!",
  "role": "lecturer",
  "studentCode": null,
  "department": "Software Engineering"
}
```
- **Response 201 Created:**
```json
{
  "id": "e4c5b2a1-0001-4000-8000-000000000010",
  "email": "teacher.an@fpt.edu.vn",
  "fullName": "Nguyễn Văn An",
  "role": "lecturer",
  "studentCode": null,
  "department": "Software Engineering",
  "isActive": true,
  "mustChangePassword": true,
  "createdAt": "2026-11-05T08:00:00Z"
}
```
- **Response 409 Conflict:** Nếu `email`, `username` hoặc `studentCode` (không phân biệt hoa thường) đã tồn tại.
- **Response 400 / 422:** Nếu `role` không thuộc 6 vai trò hợp lệ hoặc mật khẩu không đạt chuẩn độ mạnh (tối thiểu 8 ký tự, có chữ hoa, chữ thường, chữ số và ký tự đặc biệt).

#### Cơ chế Xác thực Kép, Khóa Tương Tranh Refresh Token & Khôi phục Phiên Tab Mới
- **Cấm tự đăng ký công khai:** Hệ thống đóng hoàn toàn form tự đăng ký mật khẩu công khai; tài khoản trường cấp do Admin khởi tạo sẵn (băm `PBKDF2-SHA256`).
- **Cấp lại Access Token & Khôi phục phiên khi mở tab mới (`POST /api/v1/auth/refresh-token`):**
  - **Quyền truy cập:** Public (Áp dụng Rate Limiting nhóm `auth-refresh`, vượt ngưỡng trả `429 Too Many Requests`).
  - **Cơ chế Cookie ưu tiên:** Trình duyệt gửi kèm **HttpOnly cookie `oes_refresh_session`** (`withCredentials: true`, không cần truyền body) giúp ứng dụng React 19 khôi phục phiên đăng nhập an toàn ngay khi người dùng F5 hoặc **mở tab trình duyệt mới** mà không lưu bất kỳ token nhạy cảm nào vào `localStorage`. Vẫn hỗ trợ fallback đọc `{ "refreshToken": "..." }` từ Request Body cho công cụ tích hợp/kiểm thử.
  - **Khóa tương tranh PostgreSQL (`BeginRefreshTokenLockScopeAsync`):** Backend khóa đồng bộ theo mã băm Refresh Token ngay trong transaction PostgreSQL khi thực hiện Token Rotation, đối chiếu `users.auth_version`, thu hồi token cũ, phát hành cookie `oes_refresh_session` mới và trả về `BrowserRefreshTokenResponse`:
```json
{
  "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.new...",
  "tokenType": "Bearer",
  "expiresIn": 900
}
```

#### Đăng xuất (Thu hồi Refresh Token & Xóa Cookie `oes_refresh_session`)
- **Endpoint:** `POST /api/v1/auth/sign-out`
- **Quyền truy cập:** Public
- **Hành vi:** Đọc token từ HttpOnly cookie `oes_refresh_session` (hoặc `refreshToken` trong body), đặt `revoked_at` trong CSDL và xóa sạch cookie `oes_refresh_session` khỏi trình duyệt. Endpoint đảm bảo tính **idempotent** (`200 OK`: `{ "message": "Đăng xuất thành công." }`).

### 4.2. Quy ước lưu trữ Token trên Client & Rate Limiting
- **Zero-LocalStorage:** Frontend chỉ giữ `accessToken` (JWT ngắn hạn 15 phút chứa `sub`, `role`, `auth_version`) và `user_profile` trong **`React AuthContext` cùng `sessionStorage` cô lập theo tab** (đồng bộ đăng nhập/đăng xuất và khóa làm mới phiên đa tab qua **`BroadcastChannel('oes-auth')` & Web Locks**, tuyệt đối không lưu `localStorage` hay `refreshToken` phía client); phiên dài hạn 7 ngày do trình duyệt tự quản lý an toàn qua **HttpOnly cookie `oes_refresh_session`** (`SameSite=Strict`, chống XSS đọc trộm token).
- Mọi request cần xác thực đính kèm Header `Authorization: Bearer <accessToken>` và bật `withCredentials: true` trên Axios instance.
- Khi gặp `401 Unauthorized`, Axios Interceptor tự động gọi `POST /api/v1/auth/refresh-token` một lần duy nhất (single-flight queue) để lấy `accessToken` mới; nếu refresh trả `401`/`403` (do token hết hạn hoặc `auth_version` đã tăng), chuyển hướng về trang Đăng nhập.
- **Rate Limiting phân nhóm (`HTTP 429`):** Tách biệt hạn ngạch cho `auth-login`, `auth-refresh` và API chung; Admin theo dõi thống kê chặn lạm dụng qua `GET /api/v1/diagnostics/abuse` (`AbuseDiagnosticsController`).

### 4.3. Ma trận Phân quyền (RBAC Matrix) & JWT Claims
Hệ thống xác thực người dùng dựa trên JWT Bearer token đối chiếu `role` và `auth_version`. Bảng ma trận phân quyền chi tiết cho 6 vai trò:

| Phân hệ / Endpoint API | `student` | `lecturer` | `department_head` | `examination_officer` | `proctor` | `admin` |
|:---|:---:|:---:|:---:|:---:|:---:|:---:|
| Xác thực, Hồ sơ hiện tại & Khôi phục phiên (`/api/v1/auth/*`, `GET /api/v1/auth/me`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Quản lý Học thuật (`/api/v1/academic/*`) | ✅ (xem) | ✅ (xem) | ✅ (xem) | ✅ (xem) | ✅ (xem) | **✅** (CRUD) |
| Chương trình đào tạo: Xem danh mục (`GET /api/v1/academic-programs`) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Chương trình đào tạo: Admin gán Trưởng BM cấp ngành (`PUT /api/v1/academic-programs/{id}/department-head`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| Môn học theo kỳ: Lấy danh mục & Đồng bộ môn mở (`GET/PUT /api/v1/semesters/{id}/course-offerings`) | ❌ | ❌ | **✅** (xem) | ❌ | ❌ | **✅** |
| Phân công giảng viên dạy môn theo kỳ (`GET/PUT /api/v1/course-offerings/{id}/lecturers`) | ❌ | **✅** (xem) | **✅** | ❌ | ❌ | **✅** |
| Giảng viên xem môn học mình được phân công (`GET /api/v1/lecturer/course-offerings`) | ❌ | **✅** | ❌ | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): Admin gán Trưởng BM vào môn (`PUT /api/v1/admin/courses/{id}/assign-department-head`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): Trưởng BM phân công nhiều GV vào môn (`POST /api/v1/department-head/courses/{id}/lecturers`) | ❌ | ❌ | **✅** | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): Tạo lớp, quản lý SV trong lớp & mật khẩu lớp (`POST /api/v1/lecturer/classes`, `POST /api/v1/classes/{id}/reset-password`, `POST/DELETE .../students`) | ❌ | **✅** (lớp mình) | **✅** | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): Tìm kiếm & duyệt lớp học mở (`GET /api/v1/student/classes/search`, `GET /api/v1/classes/available`) | **✅** | **✅** | **✅** | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): Xem chi tiết lớp học (`GET /api/v1/classes/{id}`) | **✅** (ẩn SV) | **✅** (lớp mình) | **✅** | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): SV nhập mật khẩu tự tham gia lớp có PostgreSQL Advisory Lock (`POST /api/v1/student/classes/join`, `POST /api/v1/classes/{classId}/join`) | **✅** | ❌ | ❌ | ❌ | ❌ | **✅** |
| Chuỗi học thuật 4 cấp (R5): SV xem danh sách lớp của tôi (`GET /api/v1/student/classes/my-classes`) | **✅** | ❌ | ❌ | ❌ | ❌ | **✅** |
| Luyện tập tự do MF-01 (`/api/v1/practice/*` — bắt buộc `enrolled` lớp active `403`) | **✅** | ✅ | ✅ | ❌ | ❌ | ✅ |
| Thi thử bấm giờ MF-02 (`/api/v1/mock-exams/*` — bắt buộc `enrolled` `403`, `ExamStructure` active `409`, `pause`/`resume`) | **✅** | ✅ | ✅ | ❌ | ❌ | ✅ |
| Chuẩn đầu ra CLOs 3NF (`GET /api/v1/courses/managed-for-clos` & `POST/PUT/DELETE /api/v1/courses/{id}/clos/*` cho Trưởng BM & Admin — chặn xóa `409 Conflict` nếu CLO đã được sử dụng; `GET /api/v1/courses/{id}/clos?activeOnly=true` mở cho GV được phân công môn/lớp) | ❌ | **✅** (đọc CLO active) | **✅** (CRUD) | ❌ | ❌ | **✅** (CRUD) |
| Phân tách 2 luồng tạo câu hỏi (R8): Kho `practice_questions` phục vụ MF-01 / MF-02 / MF-05 (`/api/v1/practice/questions`) | ❌ | **✅** | **✅** | ❌ | ❌ | **✅** |
| Phân tách 2 luồng tạo câu hỏi (R8): Kho `exam_questions` phục vụ riêng MF-04 bám ma trận `exam_structures` (`/api/v1/official-exams/questions`) | ❌ | **✅** | **✅** | ❌ | ❌ | **✅** |
| Soạn câu hỏi & Barem Rubric $\sum \equiv 10.0$đ (`/api/v1/questions`, `/api/v1/rubrics`) | ❌ | ✅ | ✅ | ❌ | ❌ | ✅ |
| Kích hoạt AI sinh câu hỏi từ CLO (`POST /api/v1/questions/generate-from-clo`) | ❌ | **✅** | **✅** | ❌ | ❌ | **✅** |
| Giảng viên gửi câu hỏi duyệt Bộ môn (`POST /api/v1/questions/batch-submit-review`) | ❌ | **✅** | ❌ | ❌ | ❌ | **✅** |
| Trưởng Bộ Môn thẩm định câu hỏi (`POST /api/v1/questions/{id}/review-decision`) | ❌ | ❌ | **✅** | ❌ | ❌ | **✅** |
| Đóng gói, Duyệt `OFFICIAL` & Bàn giao `HANDED_OVER` bộ đề (`/api/v1/official-exams/exam-sets/*`) | ❌ | ✅ (tạo/gửi) | **✅** (duyệt/bàn giao) | ✅ (nhận đề) | ❌ | **✅** |
| Kỳ thi & Ca thi Phòng Lab MF-04 (`/api/v1/official-exams/*`): Khảo thí tạo kỳ/ca (`maxSeats` 1–40, `ShiftMutationGuard`), import DSSV Excel/CSV, mở đề; Trưởng BM độc quyền cấu hình Follow-up thi thật (`1–5` câu, mặc định `2`) | ❌ | ❌ | **✅** (Follow-up) | **✅** (Kỳ/Ca/Import/Mở đề) | ❌ | **✅** |
| Giám thị Phòng Lab (`/api/v1/proctor/*`): CHỈ điểm danh ghế `1..maxSeats` (tối đa 40) & ghi biên bản vi phạm (`POST /api/v1/proctor/shifts/{id}/violations`) | ❌ | ❌ | ❌ | ❌ | **✅** | **✅** |
| Ghi nhật ký chống gian lận thời gian thực (`POST /api/v1/official-exams/anti-cheat/log` + `/hubs/anti-cheat`) | **✅** | ❌ | ✅ (xem log) | **✅** | **✅** | **✅** |
| Thẩm định điểm (Evidence Panel), sửa điểm có `overrideReason` MF-04 | ❌ | **✅** | **✅** | ✅ (xem) | ❌ | **✅** |
| Công bố điểm ca thi (`POST /api/v1/official-exams/shifts/{shiftId}/publish-grades`) kích hoạt One-Way Lock & Xuất Excel/PDF PKI | ❌ | ✅ (xuất báo cáo) | ✅ (xuất báo cáo) | **✅** (Publish & Xuất) | ❌ | **✅** |
| Sinh viên xem điểm Student Portal & Xác nhận điểm (`acknowledge-grade`) | **✅** | ❌ | ❌ | ❌ | ❌ | **✅** |
| Phúc khảo nội bộ 5 bước MF-04 (nộp trong hạn 3 ngày — **100% `examination_officer` điều phối**): SV nộp (`POST /api/v1/student/appeals`) $\to$ Khảo thí xem gợi ý & phân công GV độc lập $\le 24$ bài/GV (`propose-allocation`, `assign-lecturer`, `batch-assign`) $\to$ GV chấm lại (`regrade`) $\to$ Khảo thí ra quyết định cuối mở One-Way Lock (`decision`) | **✅** (Bước 1) | **✅** (Bước 4) | ❌ *(chỉ nhận notif giám sát)* | **✅** (Bước 2, 3, 5) | ❌ | **✅** |
| Ca thi trong lớp MF-05 (`Class.LecturerId` độc quyền): thống kê `pool-stats`, tạo ca `ALL_COURSE_BANK \| SELECTED_CLOS`, mở/đóng, TOTP 5m, xem điểm real-time `/hubs/in-class-shift`, hậu kiểm & chốt sổ `finalize-grades` (`FINALIZED`, `isLocked = true`) | ❌ | **✅** (`Class.LecturerId`) | ❌ | ❌ | ❌ | ❌ *(chỉ xem/hỗ trợ hệ thống)* |
| Ca thi trong lớp MF-05 (Sinh viên lớp đó): nhập TOTP 5m (`join`/`enter`), `resume` cố định đề, trả lời/bỏ qua câu phụ, **chỉ xem điểm sau khi GV chốt `FINALIZED`** | **✅** | ❌ | ❌ | ❌ | ❌ | ❌ |
| Quản trị hệ thống, người dùng, `system_configs`, Audit Logs & Abuse Diagnostics (`/api/v1/admin/*`, `/api/v1/diagnostics/abuse`) | ❌ | ❌ | ❌ | ❌ | ❌ | **✅** |
| DLQ Replay (MF-01/02): Giám sát & kích hoạt replay luồng Luyện tập & Thi thử (`/api/v1/admin/dlq/*`) | ❌ | ❌ | **❌** | ❌ | ❌ | **✅** |
| DLQ Replay (MF-04): Giám sát & kích hoạt replay luồng Thi thật phòng Lab (`/api/v1/examination-officer/dlq/*`) | ❌ | ❌ | **❌** | **✅** | ❌ | ❌ |

*Ghi chú quan trọng:* Tính năng AI sinh câu hỏi từ CLO môn học (`POST /api/v1/questions/generate-from-clo`) mở cho cả **Giảng viên (`lecturer`)** được phân công môn và **Trưởng Bộ Môn (`department_head`)**. Kho `practice_questions` phục vụ chung MF-01, MF-02 và MF-05; kho `exam_questions` phục vụ riêng MF-04 bám ma trận Blueprint 2 tầng `exam_structures` $\to$ `exam_structure_sections` $\to$ `exam_structure_slots` (R8). Giảng viên thiết kế Barem Rubric $\sum \equiv 10.0$đ, gửi duyệt (`SUBMITTED_FOR_REVIEW`) để Trưởng Bộ Môn thẩm định (`APPROVED`, `NEEDS_REVISION`, `REJECTED`), đóng gói `exam_sets` (`DRAFT` $\to$ `OFFICIAL` $\to$ `HANDED_OVER`) bàn giao cho Cán bộ Khảo thí (`examination_officer`) (R3). Trưởng Bộ Môn nắm 100% quyền cấu hình Follow-up thi thật (`1–5` câu, mặc định `2`). Cán bộ Khảo thí tạo kỳ thi, ca thi (`maxSeats` 1–40, khóa bảo vệ `ShiftMutationGuard`), import DSSV hàng loạt (Excel/CSV) tự động bốc đề không trùng từ kho `HANDED_OVER` (`uq_tickets_shift_session_set`), xuất bản đề và công bố điểm (`OneWayLock`). Giám thị (`proctor`) chỉ điểm danh ghế `1..maxSeats` và báo cáo vi phạm phòng thi (R4). Về DLQ Replay (R2): `/api/v1/admin/dlq/*` (MF-01/02/05) thuộc `admin` và `/api/v1/examination-officer/dlq/*` (MF-04) thuộc `examination_officer`; cắt bỏ hoàn toàn quyền DLQ khỏi `department_head`. Về Phúc khảo nội bộ 5 bước (R7): nộp trong hạn 3 ngày kể từ khi công bố điểm, do **100% `examination_officer` điều phối** ($\le 24$ bài/GV độc lập, loại trừ Giám khảo đầu, duyệt quyết định cuối mở ngoại lệ `OneWayLock`); `department_head` chỉ nhận thông báo in-app giám sát học thuật. Về Ca thi trong lớp MF-05 (R6): chỉ Giảng viên trực tiếp phụ trách lớp (`Class.LecturerId`) được tạo/điều khiển ca (`ALL_COURSE_BANK | SELECTED_CLOS`), nhận điểm AI real-time qua `/hubs/in-class-shift`, còn Sinh viên chỉ xem được điểm sau khi Giảng viên bấm Chốt điểm (`FINALIZED`).

---

## 5. DANH MỤC API CHI TIẾT THEO TÍNH NĂNG & PHÂN HỆ

#### Bảng Mục Lục API Nhanh (Quick Navigation Index)
| STT | Phân hệ API | Tiền tố Endpoint | Vai trò chính |
|:---:|:---|:---|:---|
| 5.1 | Quản lý Học thuật | `/api/v1/academic/*`, `/api/v1/courses/*`, `/api/v1/semesters/*` | Admin, Department Head, Lecturer, Student |
| 5.2 | Quản lý Barem Rubric | `/api/v1/rubrics/*` | Lecturer, Department Head |
| 5.3 | Ngân hàng Câu hỏi & Đóng gói Bộ đề | `/api/v1/questions/*`, `/api/v1/official-exams/exam-sets/*` | Lecturer, Department Head |
| 5.4 | Chuẩn đầu ra CLO 3NF & AI Gen | `/api/v1/courses/{id}/clos`, `/api/v1/questions/generate-from-clo` | Lecturer (đọc CLO active & AI Gen), Department Head |
| 5.5 | Luyện tập tự do MF-01 | `/api/v1/practice/*` + `/hubs/practice` | Student (đã `enrolled` lớp active) |
| 5.6 | Thi thử bấm giờ MF-02 | `/api/v1/mock-exams/*` (`quota`, `sessions`, `pause`, `resume`, `submit`) | Student (đã `enrolled` lớp active) |
| 5.7 | Kỳ thi, Ca thi Phòng Lab & Kiosk MF-04 | `/api/v1/official-exams/*` + `/hubs/anti-cheat` | Examination Officer, Department Head (Follow-up), Student (Desktop Kiosk / Web Prototype) |
| 5.8 | Hậu kiểm, Công bố điểm & Báo cáo PKI | `/api/v1/official-exams/shifts/*`, `/api/v1/audit/*` | Lecturer (Hậu kiểm), Examination Officer (Publish Grades & Xuất Excel/PDF) |
| 5.9 | Quản trị DLQ, Audit Logs & Abuse Diagnostics | `/api/v1/admin/dlq/*`, `/api/v1/examination-officer/dlq/*`, `/api/v1/admin/*`, `/api/v1/diagnostics/abuse` | Admin, Examination Officer |
| 5.10 | Phúc khảo nội bộ 5 bước MF-04 (hạn 3 ngày) | `/api/v1/student/appeals`, `/api/v1/examination-officer/appeals/*`, `/api/v1/lecturer/appeals/*` | Student, Examination Officer (điều phối 100%), Lecturer |
| 5.11 | Thông báo trong ứng dụng FE-11 | `/api/v1/notifications/*` | All 6 Roles |
| 5.12 | Giám thị Phòng Lab (`/api/v1/proctor/*`) & Dashboard GV | `/api/v1/proctor/shifts/{id}/attendance`, `/api/v1/proctor/shifts/{id}/violations`, `/api/v1/lecturer/dashboard` | Proctor (ghế `1..maxSeats` & vi phạm), Lecturer, Department Head |
| 5.13 | Chuỗi phân cấp học thuật 4 cấp & Advisory Lock Sĩ số (R5) | `/api/v1/admin/courses/{id}/assign-department-head`, `/api/v1/department-head/courses/{id}/lecturers`, `/api/v1/lecturer/classes`, `/api/v1/student/classes/join` | Admin, Department Head, Lecturer, Student |
| 5.14 | Ca thi trong lớp `SELECTED_CLOS`, TOTP 5m & Điểm `FINALIZED` (R6 - MF-05) | `/api/v1/lecturer/in-class-shifts/*` (`pool-stats`), `/api/v1/student/in-class-shifts/*` + `/hubs/in-class-shift` | Lecturer (`Class.LecturerId`), Student |
| 5.15 | Phân tách 2 kho câu hỏi (R8) & Dịch vụ Giọng nói STT/TTS | `/api/v1/practice/questions`, `/api/v1/official-exams/questions`, `/api/v1/speech/*` | Lecturer, Department Head, Authenticated (TTS/STT) & Public (Voices) |

### 5.1. Quản lý Học thuật: Chương trình đào tạo, Môn mở theo kỳ, Học kỳ, Môn học, Lớp học & Danh sách Sinh viên
*(Phân hệ CSDL: `academic_programs`, `semesters`, `course_offerings`, `courses`, `classes`, `class_enrollments`)*

#### 5.1.1. Quản lý Chương trình Đào tạo (Academic Programs — AcademicProgramsController.cs)

##### Lấy danh mục chương trình đào tạo
- **Endpoint:** `GET /api/v1/academic-programs`
- **Quyền:** `student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`
- **Query Params:** `isActive` (`bool?`, tùy chọn)
- **Mô tả:** Trả về danh mục các ngành/chương trình đào tạo (SE, IA, GD...) kèm tổng số môn học và thông tin Trưởng BM phụ trách.
- **Response 200 OK:**
```json
[
  {
    "id": "11112222-0000-0000-0000-000000000001",
    "code": "SE",
    "name": "Kỹ thuật phần mềm (Software Engineering)",
    "description": "Chương trình đào tạo Kỹ sư Kỹ thuật Phần mềm chuẩn quốc tế.",
    "isActive": true,
    "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005",
    "departmentHeadFullName": "Nguyễn Quang Thành",
    "departmentHeadEmail": "thanhnq@fe.edu.vn",
    "totalCourses": 12,
    "createdAt": "2026-09-01T08:00:00Z"
  }
]
```

##### Admin gán Trưởng Bộ Môn cấp ngành đào tạo
- **Endpoint:** `PUT /api/v1/academic-programs/{id}/department-head`
- **Quyền:** `admin`
- **Request Body:**
```json
{
  "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005"
}
```
- **Response 200 OK:**
```json
{
  "id": "11112222-0000-0000-0000-000000000001",
  "code": "SE",
  "name": "Kỹ thuật phần mềm",
  "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005",
  "departmentHeadFullName": "Nguyễn Quang Thành",
  "message": "Đã gán Trưởng Bộ Môn phụ trách ngành đào tạo thành công."
}
```

#### 5.1.2. Quản lý Mở môn học theo kỳ & Phân công Giảng viên dạy môn theo kỳ (Course Offerings — CourseOfferingsController.cs & SemestersController.cs)

##### Lấy danh mục môn học mở trong học kỳ kèm cờ chọn
- **Endpoint:** `GET /api/v1/semesters/{id}/course-offerings`
- **Quyền:** `admin`, `department_head`
- **Query Params:** `includeInactive` (`bool`, mặc định `false`)
- **Response 200 OK:**
```json
[
  {
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "courseOfferingId": "44445555-0000-0000-0000-000000000001",
    "isOffered": true,
    "isEnabled": true,
    "totalClasses": 3,
    "totalLecturers": 2
  }
]
```

##### Admin đồng bộ danh sách môn học mở trong học kỳ
- **Endpoint:** `PUT /api/v1/semesters/{id}/course-offerings`
- **Quyền:** `admin`
- **Request Body:**
```json
{
  "selectedCourseIds": [
    "22222222-0000-0000-0000-000000000001",
    "22222222-0000-0000-0000-000000000002"
  ]
}
```
- **Response 200 OK:**
```json
{
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "syncedCount": 2,
  "message": "Đồng bộ danh sách môn học mở trong học kỳ thành công."
}
```

##### Trưởng BM / Admin phân công danh sách giảng viên dạy môn theo kỳ
- **Endpoint:** `PUT /api/v1/course-offerings/{id}/lecturers`
- **Quyền:** `department_head`, `admin`
- **Request Body:**
```json
{
  "lecturerUserIds": [
    "e4c5b2a1-0001-4000-8000-000000000002",
    "e4c5b2a1-0001-4000-8000-000000000003"
  ]
}
```
- **Response 200 OK:**
```json
{
  "courseOfferingId": "44445555-0000-0000-0000-000000000001",
  "assignedCount": 2,
  "lecturers": [
    {
      "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
      "fullName": "Nguyễn Trọng Tốt",
      "email": "totnt@fe.edu.vn"
    }
  ],
  "message": "Đã phân công giảng viên dạy môn theo học kỳ thành công."
}
```

##### Xem danh sách giảng viên phụ trách môn theo kỳ
- **Endpoint:** `GET /api/v1/course-offerings/{id}/lecturers`
- **Quyền:** `department_head`, `admin`, `lecturer`
- **Query Params:** `includeInactive` (`bool`, mặc định `false`)
- **Response 200 OK:** Danh sách đối tượng `CourseLecturerDto`.

##### Giảng viên xem các môn học mình được phân công trong các kỳ
- **Endpoint:** `GET /api/v1/lecturer/course-offerings`
- **Quyền:** `lecturer`, `admin`
- **Query Params:** `lecturerId` (`Guid?`, chỉ dành cho admin), `includeInactive` (`bool`)
- **Response 200 OK:**
```json
[
  {
    "courseOfferingId": "44445555-0000-0000-0000-000000000001",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "semesterCode": "FA26",
    "totalClasses": 2,
    "assignedAt": "2026-09-02T08:00:00Z"
  }
]
```

#### 5.1.3. Học kỳ (SemestersController.cs)

##### Lấy danh sách học kỳ
- **Endpoint:** `GET /api/v1/academic/semesters`
- **Quyền:** `student`, `lecturer`, `department_head`, `proctor`, `admin`
- **Response 200 OK:**
```json
[
  {
    "id": "11111111-0000-0000-0000-000000000001",
    "code": "FA26",
    "name": "Fall 2026",
    "startDate": "2026-09-01T00:00:00Z",
    "endDate": "2026-12-31T23:59:59Z",
    "isActive": true
  }
]
```

#### Tạo mới học kỳ (FE-08)
- **Endpoint:** `POST /api/v1/academic/semesters`
- **Quyền:** `admin`
- **Request Body:**
```json
{
  "code": "SP27",
  "name": "Spring 2027",
  "startDate": "2027-01-05T00:00:00Z",
  "endDate": "2027-05-15T23:59:59Z",
  "isActive": true
}
```
- **Response 201 Created:**
```json
{
  "id": "11111111-0000-0000-0000-000000000002",
  "code": "SP27",
  "name": "Spring 2027",
  "startDate": "2027-01-05T00:00:00Z",
  "endDate": "2027-05-15T23:59:59Z",
  "isActive": true,
  "createdAt": "2026-10-10T08:00:00Z"
}
```
- **Response 400 Bad Request:** Nếu mã học kỳ `code` đã tồn tại hoặc `endDate <= startDate`.

#### Cập nhật học kỳ (FE-08)
- **Endpoint:** `PUT /api/v1/academic/semesters/{id}`
- **Quyền:** `admin`
- **Request Body:**
```json
{
  "name": "Spring 2027 (Điều chỉnh)",
  "startDate": "2027-01-10T00:00:00Z",
  "endDate": "2027-05-20T23:59:59Z",
  "isActive": true
}
```
- **Response 200 OK:**
```json
{
  "id": "11111111-0000-0000-0000-000000000002",
  "code": "SP27",
  "name": "Spring 2027 (Điều chỉnh)",
  "startDate": "2027-01-10T00:00:00Z",
  "endDate": "2027-05-20T23:59:59Z",
  "isActive": true,
  "updatedAt": "2026-10-10T08:30:00Z"
}
```
- **Response 404 Not Found:** Nếu không tìm thấy học kỳ tương ứng.


#### Lấy danh sách môn học
- **Endpoint:** `GET /api/v1/courses` (Alias: `GET /api/v1/academic/courses`)
- **Quyền:** `student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`
- **Response 200 OK (`List<CourseDto>`):**
```json
[
  {
    "id": "22222222-0000-0000-0000-000000000001",
    "code": "PRN231",
    "name": "Building Cross-Platform Back-End Applications with .NET",
    "credits": 3,
    "description": "Phát triển ứng dụng Backend đa nền tảng với .NET 8, RESTful Web API và Clean Architecture",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005",
    "hasFollowUp": true,
    "transcriptBufferSeconds": 60,
    "maxFollowUpQuestions": 2,
    "maxMockExamsPerDay": 3,
    "mockExamDurationMinutes": 30,
    "mockExamTotalQuestions": 5,
    "mockExamBloomDistribution": "{"Understand": 2, "Apply": 2, "Analyze": 1}",
    "examInputMode": "VoiceWithTranscriptEdit",
    "isActive": true
  }
]
```

#### Tạo mới & Cập nhật môn học (Admin — Chuỗi học thuật R5)
- **Tạo mới:** `POST /api/v1/courses` (Alias: `POST /api/v1/admin/courses`)
- **Cập nhật:** `PUT /api/v1/courses/{id}` (Alias: `PUT /api/v1/admin/courses/{id}`)
- **Quyền:** `admin`
- **Request Body (`CreateCourseRequestDto` / `UpdateCourseRequestDto`):**
```json
{
  "code": "PRN231",
  "name": "Building Cross-Platform Back-End Applications with .NET",
  "credits": 3,
  "description": "Phát triển ứng dụng Backend đa nền tảng với .NET 8",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005",
  "maxMockExamsPerDay": 3,
  "mockExamDurationMinutes": 30,
  "mockExamTotalQuestions": 5,
  "isActive": true
}
```

#### Lấy & Cập nhật cấu hình động môn học (Admin / Trưởng Bộ Môn)
- **Lấy cấu hình:** `GET /api/v1/courses/{id}/configurations` (Alias: `GET /api/v1/courses/{id}/exam-config`)
- **Cập nhật cấu hình:** `PUT /api/v1/courses/{id}/configurations` (Alias: `PUT /api/v1/courses/{id}/exam-config`)
- **Quyền:** `department_head`, `admin` (Giảng viên `lecturer` bị chặn `HTTP 403 Forbidden`; riêng trường `maxMockExamsPerDay` chỉ `admin` được phép truyền cập nhật).
- **Mô tả:** Trưởng Bộ Môn cấu hình tính năng hỏi xoáy Follow-up (`hasFollowUp`, `maxFollowUpQuestions` 1–5 câu), thời gian đệm hiệu đính (`transcriptBufferSeconds` 10–300s), phương thức làm bài (`examInputMode`) và cấu hình đề thi thử mặc định của môn học (`mockExamDurationMinutes` 5–180 phút, `mockExamTotalQuestions` 1–20 câu, `mockExamBloomDistribution`).
- **Request Body (`UpdateCourseConfigRequestDto`):**
```json
{
  "hasFollowUp": true,
  "transcriptBufferSeconds": 60,
  "maxFollowUpQuestions": 2,
  "examInputMode": "VoiceWithTranscriptEdit",
  "mockExamDurationMinutes": 30,
  "mockExamTotalQuestions": 5,
  "mockExamBloomDistribution": "{"Understand": 2, "Apply": 2, "Analyze": 1}",
  "maxMockExamsPerDay": 3
}
```
- **Response 200 OK (`CourseConfigurationDto`):**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "code": "PRN231",
  "name": "Building Cross-Platform Back-End Applications with .NET",
  "transcriptBufferSeconds": 60,
  "maxFollowUpQuestions": 2,
  "hasFollowUp": true,
  "examInputMode": "VoiceWithTranscriptEdit",
  "maxMockExamsPerDay": 3,
  "mockExamDurationMinutes": 30,
  "mockExamTotalQuestions": 5,
  "mockExamBloomDistribution": "{"Understand": 2, "Apply": 2, "Analyze": 1}"
}
```
- **Response 422 Unprocessable Entity:** Nếu `transcriptBufferSeconds` ngoài khoảng 10–300s, `maxFollowUpQuestions` ngoài khoảng 1–5 câu, `mockExamDurationMinutes` ngoài khoảng 5–180 phút, hoặc `mockExamTotalQuestions` ngoài khoảng 1–20 câu.

#### Quản lý lớp học & sinh viên trong lớp
- **Endpoint:** `GET /api/v1/academic/classes?courseId={courseId}`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Response 200 OK:**
```json
[
  {
    "id": "33333333-0000-0000-0000-000000000001",
    "code": "SE1801-NET",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
    "lecturerName": "Nguyễn Trọng Tốt",
    "maxStudents": 35,
    "enrolledStudentsCount": 32
  }
]
```

---

### 5.2. Quản lý Barem Đánh giá (Rubrics & Criteria $\sum = 10.0$đ) — MF-03
*(Phân hệ CSDL: `rubrics`, `rubric_criteria`)*

#### Tạo Rubric mới (ACID Transaction)
- **Endpoint:** `POST /api/v1/rubrics`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Quy tắc bất biến:** Tổng `maxScore` của mảng `criteria` bắt buộc bằng 10.00. Nếu khác 10.00 $\rightarrow$ Trả `422 Unprocessable Entity`.
- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "name": "Barem Vấn đáp Clean Architecture & Dependency Inversion",
  "description": "Đánh giá hiểu biết về Clean Architecture 4 tầng và nguyên lý DIP",
  "criteria": [
    {
      "criterionName": "Định nghĩa và bản chất nguyên lý DIP",
      "maxScore": 3.00,
      "weight": 0.30,
      "bloomLevel": "Understand",
      "description": "Nêu rõ high-level modules không phụ thuộc low-level modules, cả hai phụ thuộc abstraction."
    },
    {
      "criterionName": "Áp dụng DIP vào Clean Architecture trong .NET",
      "maxScore": 4.00,
      "weight": 0.40,
      "bloomLevel": "Apply",
      "description": "Chỉ rõ cách Interface đặt ở Application/Domain, triển khai ở Infrastructure qua Dependency Injection."
    },
    {
      "criterionName": "Lợi ích Unit Testing và Loose Coupling",
      "maxScore": 3.00,
      "weight": 0.30,
      "bloomLevel": "Analyze",
      "description": "Khả năng mock Interface để test độc lập, thay đổi database không ảnh hưởng nghiệp vụ lõi."
    }
  ]
}
```
- **Response 201 Created:**
```json
{
  "id": "44444444-0000-0000-0000-000000000001",
  "name": "Barem Vấn đáp Clean Architecture & Dependency Inversion",
  "totalMaxScore": 10.00,
  "criteriaCount": 3,
  "createdAt": "2026-10-01T08:30:00Z"
}
```

---

### 5.3. Ngân hàng Câu hỏi Luyện tập & Câu hỏi Thi cử (Bóc tách riêng R8 + Nâng cấp `v3` & `v4.1`)
*(Phân hệ CSDL: `practice_questions` vs `exam_questions` + `exam_question_items` + `course_question_types`)*

> [!NOTE]
> **Bổ sung chuẩn `MF-03` / `MF-04 v3 + v4.1` & Hardening (Đọc kèm [`MF04_API_CONTRACT_V4_1.md`](./MF04_API_CONTRACT_V4_1.md)):**
> - **Bắt buộc `questionTypeId` cho kho thi thật (`usageScope = "exam" | "official_exam"`):** Thiếu `questionTypeId` hoặc sai môn trả `422 QUESTION_TYPE_REQUIRED`.
> - **Upload & Xem trước Audio ngữ liệu R2 Private (`v4.1` — KHÔNG dùng public `audio_url`):**
>   - `POST /api/v1/questions/upload-audio` (`lecturer, department_head`, `multipart/form-data`, `<= 25MB`, kiểm tra Magic Bytes `413`/`415`) $\to$ lưu R2 private key `audioObjectKey` và trả `previewUrl` (Presigned GET URL `TTL = 5 phút`).
>   - `GET /api/v1/questions/{id}/audio-preview-url?itemId=...` (`lecturer, department_head, admin`) $\to$ làm mới Presigned GET URL 5 phút cho `audioObjectKey` hoặc `promptTtsAudioKey` của câu con.
> - **Câu hỏi con `items[]` (`exam_question_items` 8 cột 3NF) & `authoringConfigJson` (<= 8 KB):** Hỗ trợ trên `POST/PUT /api/v1/questions/*` và `inlineManualQuestions` trong bộ đề; giữ bất biến `1 ExamQuestion = 1 Rubric gốc ∑ = 10.0`.
> - **Danh sách câu hỏi tôi đã duyệt (`GET /api/v1/questions/my-approved`):** Dành cho `department_head` / `admin` đang hoạt động; BE tự khóa `ApprovedBy = actorId` và `ApprovalStatus = APPROVED` (chặn ghi đè qua query string), sắp theo `approvedAt` UTC giảm dần (nullable, ghi tại thời điểm duyệt).
> - **Ngưỡng nhãn vàng soạn bộ đề (`OfficialExamCurationController`):** `ExamSetDto` trả cả `yellowOverlapRatio` (`0.0000..1.0000`, ngưỡng chặn `> 0.7000`) và `yellowOverlapPercent` (`0.0..100.0`, làm tròn 1 chữ số thập phân, ngưỡng chặn `> 70.0`); `GET .../bank-curation-candidates?band=RED|YELLOW|CLEAR|ALL` hỗ trợ lọc trùng văn bản `pg_trgm` (`70–79%` vàng / `≥ 80%` đỏ).

#### 1. Tạo câu hỏi Luyện tập (Kho mở — Sinh viên xem được đáp án mẫu & ý chính sau khi làm)
- **Endpoint:** `POST /api/v1/practice/questions`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Ràng buộc nghiệp vụ (Invariants):**
  1. `sampleAnswer` (Đáp án mẫu): **Bắt buộc $\ge 50$ ký tự**. Vi phạm bị chặn bởi FluentValidation với mã `HTTP 422 Unprocessable Entity`.
  2. `rubricId`: Phải trỏ tới Barem Rubric hợp lệ có $\sum \text{maxScore} \equiv 10.00$đ.
  3. `source`: Cố định `'manual'` khi tạo thủ công (hoặc `'ai_generated'` khi sinh từ AI).

##### Bảng đặc tả DTO Yêu cầu (`CreatePracticeQuestionRequestDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | FK tồn tại trong `courses` | Môn học trực thuộc |
| `rubricId` | `uuid` | Bắt buộc (Non-null) | FK tồn tại trong `rubrics` | Barem Rubric $\sum = 10.0$đ |
| `title` | `string` | Bắt buộc (Non-null) | Tối đa 300 ký tự | Tiêu đề câu hỏi |
| `content` | `string` | Bắt buộc (Non-null) | Không rỗng | Nội dung đề bài chi tiết |
| `sampleAnswer` | `string` | Bắt buộc (Non-null) | **Độ dài $\ge 50$ ký tự** | Đáp án mẫu chuẩn mực |
| `keyPoints` | `List<string>` | Bắt buộc (Non-null) | Tối thiểu 1 ý chính | Các luận điểm then chốt |
| `difficulty` | `string` | Bắt buộc (Non-null) | `easy` \| `medium` \| `hard` | Độ khó câu hỏi |
| `bloomLevel` | `string` | Bắt buộc (Non-null) | 6 mức Bloom | Bậc nhận thức Bloom (1 đến 6) |
| `source` | `string` | Bắt buộc (Non-null) | Cố định `'manual'` | Nguồn gốc tạo đề |
| `hasFollowUp` | `bool` | Bắt buộc (Non-null) | `true` \| `false` | Cờ bật hỏi xoáy Follow-up |
| `followUpPrompt`| `string` | Nullable | Tuỳ chọn | Gợi ý câu hỏi phụ phản biện |
| `imageUrl` | `string` | Nullable | Tối đa 1000 ký tự; chỉ hợp lệ khi `source == "manual"` | Đường dẫn ảnh/sơ đồ kỹ thuật minh họa câu hỏi (UML, ERD, Sequence, Kiến trúc) đã tải lên qua `POST /api/v1/questions/upload-image` |
| `imageDescription` | `string` | Nullable | Tuỳ chọn | Mô tả chi tiết nội dung sơ đồ/hình ảnh để cung cấp ngữ cảnh chấm thi đa phương thức (Multimodal AI Grading) |

- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "rubricId": "44444444-0000-0000-0000-000000000001",
  "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
  "content": "Hãy giải thích nguyên lý Dependency Inversion (DIP) và minh họa cách áp dụng trong Clean Architecture .NET.",
  "sampleAnswer": "Dependency Inversion Principle (DIP) là nguyên lý chữ D trong SOLID. High-level modules không nên phụ thuộc vào low-level modules; cả hai phải phụ thuộc vào abstractions (Interface). Trong Clean Architecture, tầng Application/Domain định nghĩa abstraction và tầng Infrastructure hiện thực hóa nó thông qua cơ chế Dependency Injection trong IoC Container.",
  "keyPoints": [
    "High-level không phụ thuộc low-level",
    "Cùng phụ thuộc vào abstraction (Interface)",
    "Domain/Application khai báo Interface",
    "Infrastructure hiện thực hóa qua IoC Container"
  ],
  "difficulty": "medium",
  "bloomLevel": "Analyze",
  "source": "manual",
  "hasFollowUp": true,
  "followUpPrompt": "Nếu cần thay đổi thư viện ngoài từ Entity Framework sang Dapper, tầng nào bị ảnh hưởng?"
}
```
- **Response 201 Created:**
```json
{
  "id": "55555555-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "rubricId": "44444444-0000-0000-0000-000000000001",
  "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
  "source": "manual",
  "isActive": true,
  "createdAt": "2026-10-02T10:00:00Z"
}
```

---

#### 2. Tạo câu hỏi Thi cử chính thức (Kho bảo mật — Yêu cầu `approved_by`, đáp án mẫu được bảo mật)
- **Endpoint:** `POST /api/v1/official-exams/questions`
- **Quyền:** `department_head`, `admin`
- **Ràng buộc nghiệp vụ (Invariants):**
  1. `sampleAnswer` (Đáp án chuẩn đối chiếu): **Bắt buộc $\ge 50$ ký tự**, được bảo mật tuyệt đối, chỉ phục vụ cho AI CoT chấm thi trong kỳ thi thật phòng Lab MF-04.
  2. Bắt buộc ghi nhận `approvedBy` là User ID của cán bộ thẩm định (Trưởng Bộ Môn hoặc Admin).
  3. `rubricId`: Barem Rubric bắt buộc có $\sum \text{maxScore} \equiv 10.00$đ.

- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "rubricId": "44444444-0000-0000-0000-000000000001",
  "title": "Thiết kế Middleware thẩm định JWT trong ASP.NET Core 8",
  "content": "Hãy phân tích chu trình Request Pipeline và cách thức đăng ký JwtBearerHandler bảo đảm kiểm tra quyền RBAC.",
  "sampleAnswer": "Quy trình xác thực JWT trong ASP.NET Core 8 được thực hiện qua chuỗi Middleware. JwtBearerHandler giải mã token từ Authorization Header, kiểm tra tính hợp lệ của chữ ký HMAC/RSA, kiểm tra thời hạn exp, và trích xuất danh sách Claims (Role, UserId) gán vào HttpContext.User.ClaimsPrincipal để các Authorization Policies kiểm soát quyền truy cập.",
  "keyPoints": [
    "Giải mã header Authorization Bearer",
    "Xác thực chữ ký số HMAC/RSA và hạn exp",
    "Nạp ClaimsPrincipal vào HttpContext.User"
  ],
  "difficulty": "hard",
  "bloomLevel": "Evaluate",
  "source": "manual",
  "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005"
}
```
- **Response 201 Created:**
```json
{
  "id": "66666666-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "rubricId": "44444444-0000-0000-0000-000000000001",
  "title": "Thiết kế Middleware thẩm định JWT trong ASP.NET Core 8",
  "source": "manual",
  "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005",
  "isActive": true,
  "createdAt": "2026-10-02T10:00:00Z"
}
```


---

#### 3. Tải lên Hình ảnh / Sơ đồ Minh họa cho Câu hỏi Thủ công (Question Image Upload — Multimodal Support)
- **Endpoint chính:** `POST /api/v1/questions/upload-image`
- **Endpoint bí danh (Alias tương thích):** `POST /api/v1/storage/upload-question-image`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Content-Type:** `multipart/form-data`
- **Form Data Fields:**
  - `file` (`IFormFile`, bắt buộc): Tệp hình ảnh sơ đồ kỹ thuật (`PNG`, `JPG/JPEG`, `WEBP`), dung lượng tối đa **5MB** (`5,242,880 bytes`).
  - `description` (hoặc `imageDescription`, `string`, tùy chọn): Mô tả nội dung sơ đồ/hình ảnh để hỗ trợ AI chấm điểm đa phương thức (Multimodal AI Grading).
- **Ràng buộc bảo mật & Lưu trữ:**
  1. Kiểm tra dung lượng `<= 5MB` (vượt ngưỡng trả `HTTP 413 Payload Too Large`).
  2. Kiểm tra chữ ký nhị phân (Magic Bytes: `PNG` `89 50 4E 47 0D 0A 1A 0A`, `JPG/JPEG` `FF D8 FF`, `WEBP` `RIFF....WEBP`). Sai định dạng trả `HTTP 415 Unsupported Media Type`.
  3. Lưu trữ kép: Lưu bản tĩnh tại `wwwroot/uploads/questions/{yyyyMM}/{guid}.{ext}` (phục vụ qua `/uploads/questions/{yyyyMM}/{guid}.{ext}`) đồng thời đồng bộ lên Cloudflare R2 (`objectKey = questions/{yyyyMM}/{guid}.{ext}`).
  4. **Quy tắc nghiệp vụ:** Chỉ câu hỏi biên soạn thủ công (`source == "manual"`) mới được đính kèm `imageUrl`. Trường `imageUrl` và `imageDescription` được lưu trữ cô lập theo từng kho (`practice_questions` hoặc `exam_questions`) phục vụ Gemini Multimodal CoT Grading.
- **Response 200 OK:**
```json
{
  "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
  "objectKey": "questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
  "r2PublicUrl": "https://r2.oralexam.edu.vn/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
  "contentType": "image/png",
  "sizeBytes": 245120,
  "sha256Hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture thể hiện hướng mũi tên phụ thuộc hướng vào tầng Domain trung tâm.",
  "uploadedAt": "2026-10-21T07:00:00Z"
}
```

---

### 5.4. Quản lý Chuẩn đầu ra (Course CLOs 3NF — `CoursesController`) & Sinh Câu Hỏi Tự Động Bằng AI (AI Generator) — MF-03
*(Phân hệ CSDL: `courses`, `course_clos`, `rubrics`, `rubric_criteria`, `practice_questions`, `exam_questions`, `exam_structures`, `exam_sets`)*

#### 1a. Lấy danh sách các môn học được phép quản trị CLO (`GET /api/v1/courses/managed-for-clos`)
- **Endpoint:** `GET /api/v1/courses/managed-for-clos`
- **Quyền truy cập:** `department_head`, `admin`
- **Mô tả:** Trả về danh sách các môn học mà Trưởng Bộ Môn đang trực tiếp phụ trách (`courses.department_head_user_id == current_user_id`, hoặc toàn bộ môn học đối với `admin`) kèm số lượng CLO hiện có, phục vụ bộ chọn môn trên màn hình Quản lý Chuẩn đầu ra CLO.
- **Response 200 OK:**
```json
[
  {
    "courseId": "22222222-0000-0000-0000-000000000001",
    "code": "PRN231",
    "name": "Building Cross-Platform Back-End Applications with .NET",
    "credits": 3,
    "isActive": true,
    "totalClos": 4,
    "activeClosCount": 4
  }
]
```

#### 1b. Lấy danh sách Chuẩn đầu ra CLOs của môn học từ CSDL 3NF (`GET /api/v1/courses/{id:guid}/clos`)
- **Endpoint:** `GET /api/v1/courses/{id:guid}/clos?activeOnly=true`
- **Quyền truy cập:** `department_head`, `admin`, và **`lecturer` được phân công giảng dạy môn học (`course_lecturers`) hoặc đang trực tiếp phụ trách lớp học phần active của môn đó (`classes.lecturer_id`)** (Giảng viên không thuộc môn bị chặn `HTTP 403 Forbidden`).
- **Mô tả:** Trích xuất danh sách Chuẩn đầu ra CLOs (Course Learning Outcomes) được lưu trữ chuẩn hóa 3NF trong bảng `course_clos` của môn học phục vụ Trưởng Bộ Môn quản trị CLO, Giảng viên biên soạn câu hỏi `MF-03` và chọn nguồn CLO khi tạo Ca thi trong lớp `MF-05` (`SELECTED_CLOS`).
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh duy nhất của môn học trong hệ thống.
- **Query Parameters (Lọc & Phân trang CLOs):**
  - `activeOnly` (`bool?`, tuỳ chọn, khuyên dùng `true` cho Giảng viên): Khi `activeOnly=true`, chỉ trả về các chuẩn đầu ra đang hoạt động (`is_active == true`) của môn học.
  - `pageNumber` (`int`, tuỳ chọn, mặc định: `1`, ràng buộc: $\ge 1$): Số thứ tự trang danh mục CLO.
  - `pageSize` (`int`, tuỳ chọn, mặc định: `20`, ràng buộc: $1 \le \text{pageSize} \le 100$): Số lượng CLO trên mỗi trang.
  - `search` (`string`, tuỳ chọn): Chuỗi từ khóa tìm kiếm theo mã hoặc mô tả CLO.
  - `bloomLevel` (`string`, tuỳ chọn): Mức nhận thức Bloom mục tiêu (`Remember`, `Understand`, `Apply`, `Analyze`, `Evaluate`, `Create`).

##### Bảng đặc tả DTO Phản hồi (`CourseClosResponseDto` / `IReadOnlyList<CourseCloDto>`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | UUID hợp lệ | Định danh môn học |
| `courseCode` | `string` | Bắt buộc (Non-null) | Mã môn chuẩn (vd: `PRN231`, `PRN211`, `SWP391`) | Mã môn học chuẩn FPTU |
| `courseName` | `string` | Bắt buộc (Non-null) | Tối đa 200 ký tự | Tên đầy đủ của môn học |
| `totalClos` | `int` | Bắt buộc (Non-null) | $\ge 0$ | Tổng số CLOs của môn học |
| `clos` | `List<CourseCloDto>` | Bắt buộc (Non-null) | Danh sách CLOs | Danh sách chuẩn đầu ra chi tiết |

*Chi tiết `CourseCloDto`:*
- `id` (`uuid`, Non-null): Khóa chính chuẩn đầu ra trong bảng `course_clos`.
- `courseId` (`uuid`, Non-null): Khóa ngoại liên kết môn học.
- `cloCode` (`string`, Non-null): Mã chuẩn đầu ra (vd: `CLO1`, `CLO2`, `CLO3`, `CLO4`).
- `description` (`string`, Non-null): Nội dung diễn giải chi tiết chuẩn đầu ra kiến thức/kỹ năng.
- `bloomLevel` (alias `targetBloomLevel`, `string`, Non-null): Mức nhận thức Bloom mục tiêu (`Remember`, `Understand`, `Apply`, `Analyze`, `Evaluate`, `Create`).
- `orderIndex` (`int`, Non-null): Thứ tự sắp xếp hiển thị của CLO trong đề cương môn học.
- `isActive` (`bool`, Non-null): Trạng thái hoạt động của chuẩn đầu ra (`true` đang áp dụng; `false` đã ngừng sử dụng nhưng vẫn giữ lịch sử tham chiếu).
- `createdAt` (`DateTime`, Non-null): Thời điểm tạo UTC.

- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Back-End Applications with .NET",
  "totalClos": 4,
  "clos": [
    {
      "id": "33333333-0000-0000-0000-000000000001",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "cloCode": "CLO1",
      "description": "Hiểu và giải thích các nguyên lý Clean Architecture, SOLID và Design Patterns trong .NET",
      "bloomLevel": "Understand",
      "orderIndex": 1,
      "isActive": true,
      "createdAt": "2026-10-01T08:00:00Z"
    },
    {
      "id": "33333333-0000-0000-0000-000000000002",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "cloCode": "CLO2",
      "description": "Áp dụng Entity Framework Core và Dapper để xây dựng tầng Data Access Layer tối ưu",
      "bloomLevel": "Apply",
      "orderIndex": 2,
      "isActive": true,
      "createdAt": "2026-10-01T08:00:00Z"
    },
    {
      "id": "33333333-0000-0000-0000-000000000003",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "cloCode": "CLO3",
      "description": "Phân tích và thiết kế Web API chuẩn RESTful, tích hợp Authentication JWT và RBAC",
      "bloomLevel": "Analyze",
      "orderIndex": 3,
      "isActive": true,
      "createdAt": "2026-10-01T08:00:00Z"
    },
    {
      "id": "33333333-0000-0000-0000-000000000004",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "cloCode": "CLO4",
      "description": "Đánh giá và tối ưu hiệu năng ứng dụng, xử lý Concurrency và Resilient Messaging",
      "bloomLevel": "Evaluate",
      "orderIndex": 4,
      "isActive": true,
      "createdAt": "2026-10-01T08:00:00Z"
    }
  ]
}
```

##### Phản hồi lỗi chuẩn hóa RFC 7807 (`GET /api/v1/courses/{id:guid}/clos`)
- **401 Unauthorized:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Yêu cầu xác thực Bearer Token hợp lệ để truy cập danh sách CLO môn học.",
  "instance": "/api/v1/courses/22222222-0000-0000-0000-000000000001/clos"
}
```
- **403 Forbidden:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/forbidden",
  "title": "Forbidden",
  "status": 403,
  "detail": "Bạn không có quyền truy cập chuẩn đầu ra môn học này. Chỉ Trưởng Bộ Môn, Admin hoặc Giảng viên được phân công môn học (course_lecturers) / phụ trách lớp active của môn mới được phép đọc CLO.",
  "instance": "/api/v1/courses/22222222-0000-0000-0000-000000000001/clos"
}
```
- **404 Not Found:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/course-not-found",
  "title": "Course Not Found",
  "status": 404,
  "detail": "Không tìm thấy môn học tương ứng với courseId đã cung cấp.",
  "instance": "/api/v1/courses/22222222-0000-0000-0000-000000000001/clos"
}
```

---

#### 1c. Thêm mới Chuẩn đầu ra CLO vào CSDL 3NF (`POST /api/v1/courses/{id:guid}/clos`)
- **Endpoint:** `POST /api/v1/courses/{id:guid}/clos`
- **Quyền truy cập:** `department_head` (phụ trách đúng môn học `id`), `admin`
- **Mô tả:** Trưởng Bộ Môn hoặc Quản trị viên tạo chuẩn đầu ra mới cho môn học trong bảng `course_clos` (`Unique(course_id, clo_code)`).
- **Request Body (`CreateCourseCloRequest`):**
```json
{
  "cloCode": "CLO5",
  "description": "Vận dụng kiểm thử tự động xUnit, Moq và NetArchTest để khóa ranh giới kiến trúc Clean Architecture",
  "bloomLevel": "Apply",
  "orderIndex": 5
}
```
- **Response 201 Created (`CourseCloDto`):**
```json
{
  "id": "33333333-0000-0000-0000-000000000005",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "cloCode": "CLO5",
  "description": "Vận dụng kiểm thử tự động xUnit, Moq và NetArchTest để khóa ranh giới kiến trúc Clean Architecture",
  "bloomLevel": "Apply",
  "orderIndex": 5,
  "isActive": true,
  "createdAt": "2026-10-01T08:30:00Z"
}
```
- **Response 403 Forbidden:** Nếu `department_head` không phải Trưởng Bộ Môn được gán phụ trách môn `id`.
- **Response 409 Conflict:** Khi mã CLO (`cloCode`) đã tồn tại trong môn học.

#### 1d. Cập nhật Chuẩn đầu ra CLO & Chuyển trạng thái `isActive` (`PUT /api/v1/courses/{id:guid}/clos/{cloId:guid}`)
- **Endpoint:** `PUT /api/v1/courses/{id:guid}/clos/{cloId:guid}`
- **Quyền truy cập:** `department_head` (phụ trách đúng môn học `id`), `admin`
- **Mô tả:** Cập nhật nội dung, mức nhận thức `bloomLevel`, thứ tự `orderIndex` hoặc bật/tắt trạng thái hoạt động `isActive` của chuẩn đầu ra. Khi một CLO không còn áp dụng cho kỳ mới nhưng đã từng được gắn vào câu hỏi/cấu trúc đề, Trưởng Bộ Môn đặt **`isActive = false`** để ẩn khỏi danh sách tạo đề mới mà vẫn giữ toàn vẹn dữ liệu lịch sử 3NF.
- **Request Body (`UpdateCourseCloRequest`):**
```json
{
  "cloCode": "CLO5",
  "description": "Vận dụng kiểm thử tự động xUnit và NetArchTest để khóa ranh giới kiến trúc Clean Architecture",
  "bloomLevel": "Apply",
  "orderIndex": 5,
  "isActive": false
}
```
- **Response 200 OK (`CourseCloDto`):** Trả về đối tượng CLO sau khi cập nhật.
- **Response 403 / 404 / 409 / 422:** Chuẩn RFC 7807 `ProblemDetails`.

#### 1e. Xóa Chuẩn đầu ra CLO & Quy tắc Chặn Xóa `HTTP 409 Conflict` (`DELETE /api/v1/courses/{id:guid}/clos/{cloId:guid}`)
- **Endpoint:** `DELETE /api/v1/courses/{id:guid}/clos/{cloId:guid}`
- **Quyền truy cập:** `department_head` (phụ trách đúng môn học `id`), `admin`
- **Quy tắc Toàn vẹn Tham chiếu Bất biến:**
  - **Response `204 No Content`:** Xóa cứng thành công khi CLO chưa từng được bất kỳ câu hỏi (`practice_questions`, `exam_questions`) hoặc cấu trúc đề (`exam_structures`) nào tham chiếu.
  - **Response `409 Conflict` (RFC 7807 — BẮT BUỘC):** Nếu CLO đã được ít nhất một câu hỏi hoặc cấu trúc đề sử dụng, Backend **bắt buộc chặn xóa cứng và trả về `HTTP 409 Conflict`**.
  - **Hướng dẫn xử lý UX bắt buộc cho Frontend:** Khi nhận `HTTP 409 Conflict` từ `DELETE .../clos/{cloId}`, màn hình Quản trị CLO phải hiển thị thông báo rõ ràng giải thích cho Trưởng Bộ Môn rằng *"CLO này đã được câu hỏi hoặc cấu trúc đề tham chiếu nên không thể xóa vĩnh viễn"*, đồng thời gợi ý / cung cấp thao tác nhanh chuyển CLO sang trạng thái **Ngừng hoạt động (`isActive = false`)** qua endpoint `PUT /api/v1/courses/{id}/clos/{cloId}`.
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Conflict",
  "status": 409,
  "detail": "CONFLICT: Chuẩn đầu ra CLO này đã được sử dụng trong ngân hàng câu hỏi hoặc cấu trúc đề thi nên không thể xóa. Vui lòng chuyển trạng thái sang Ngừng hoạt động (isActive = false)."
}
```

---

#### 2. Kích hoạt AI sinh câu hỏi từ dữ liệu CLOs (Kèm kiểm tra cờ trùng lặp isFlagged)
- **Endpoint:** `POST /api/v1/questions/generate-from-clo`
- **Quyền:** `department_head`, `admin`. **Giảng viên sử dụng AI sinh câu hỏi theo barem của mình**, kích hoạt Gemini AI Engine phân tích chuẩn đầu ra `course_clos` để sinh bộ câu hỏi vấn đáp kèm Barem Rubric riêng 10.0đ và Model Answer $\ge 50$ ký tự, tự do chỉnh sửa trước khi gửi lên Bộ Môn thẩm định (`SUBMITTED_FOR_REVIEW`). Hệ thống tự động so khớp độ tương đồng ngữ nghĩa với ngân hàng câu hỏi hiện có; nếu phát hiện câu hỏi tương đồng cao, hệ thống tự động gắn cờ cảnh báo trùng lặp `isFlagged: true` kèm lý do `flagReason`. Trưởng bộ môn (`department_head`) và Quản trị viên (`admin`) cũng có quyền thực hiện. Nếu người dùng mang vai trò khác (`proctor`, `student`, `examination_officer`), hệ thống chặn ngay lập tức và trả về `HTTP 403 Forbidden`.
- **Mô tả:** Giảng viên hoặc Trưởng bộ môn chọn môn học, chọn CLOs/chủ đề cần tạo câu hỏi. Hệ thống gửi thông tin sang Gemini AI Engine để sinh bộ câu hỏi vấn đáp kèm Barem Rubric $\sum = 10.0$đ và Đáp án mẫu chuẩn (Model Answer $\ge 50$ ký tự).

##### Bảng đặc tả DTO Yêu cầu (`GenerateQuestionsFromCloRequestDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | Khóa ngoại tồn tại trong `courses` | Môn học cần sinh câu hỏi |
| `selectedCloCodes` | `List<string>` | Bắt buộc (Non-null) | Ít nhất 1 CLO hợp lệ trong `course_clos` | Danh sách CLOs cần bao phủ |
| `topics` | `List<string>` | Bắt buộc (Non-null) | Ít nhất 1 chủ đề kiến thức | Danh sách chủ đề bài học |
| `numberOfQuestions` | `int` | Bắt buộc (Non-null) | $1 \le \text{count} \le 10$ | Số lượng câu hỏi cần sinh trong 1 mẻ |
| `usageScope` | `string` | Bắt buộc (Non-null) | `practice` \| `exam` | Phạm vi sử dụng riêng biệt (kho luyện tập hoặc kho thi thật) |
| `targetBloomLevels` | `List<string>` | Bắt buộc (Non-null) | 1-6 mức: `Remember` đến `Create` | Các bậc Bloom mục tiêu phân bổ |
| `difficultyDistribution` | `DifficultyDistributionDto` | Bắt buộc (Non-null) | Tổng số câu `easy + medium + hard == numberOfQuestions` | Phân bổ tỷ lệ độ khó câu hỏi |

*Chi tiết `DifficultyDistributionDto`:*
- `easy` (`int`, Non-null): Số câu dễ ($\ge 0$).
- `medium` (`int`, Non-null): Số câu trung bình ($\ge 0$).
- `hard` (`int`, Non-null): Số câu khó ($\ge 0$).
- *Validation Rule:* `easy + medium + hard == numberOfQuestions` (nếu không bằng $\to$ `400 Bad Request`).

- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "selectedCloCodes": ["CLO1", "CLO3"],
  "topics": [
    "Clean Architecture & Dependency Injection",
    "Web API Security, JWT & RBAC Authorization"
  ],
  "numberOfQuestions": 2,
  "usageScope": "practice",
  "targetBloomLevels": ["Understand", "Analyze"],
  "difficultyDistribution": {
    "easy": 0,
    "medium": 1,
    "hard": 1
  }
}
```

##### Bảng đặc tả DTO Phản hồi (`GenerateQuestionsFromCloResponseDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | UUID | Môn học |
| `courseCode` | `string` | Bắt buộc (Non-null) | Mã môn | Mã môn học |
| `generatedCount` | `int` | Bắt buộc (Non-null) | Bằng số câu yêu cầu | Số câu hỏi thực tế AI đã sinh thành công |
| `source` | `string` | Bắt buộc (Non-null) | Cố định `'ai_generated'` | Nguồn gốc câu hỏi |
| `questions` | `List<GeneratedQuestionDraftDto>` | Bắt buộc (Non-null) | Danh sách câu hỏi dự thảo | Danh sách câu hỏi kèm barem, đáp án và cờ trùng lặp |

*Chi tiết `GeneratedQuestionDraftDto`:*
- `tempId` (`string`, Non-null): Định danh tạm thời trong phiên preview (vd: `draft-clo-001`).
- `cloCode` (`string`, Non-null): Mã CLO mà câu hỏi đáp ứng.
- `title` (`string`, Non-null): Tiêu đề tóm tắt nội dung câu hỏi.
- `content` (`string`, Non-null): Nội dung đề bài câu hỏi vấn đáp chi tiết.
- `difficulty` (`string`, Non-null): Độ khó (`easy`, `medium`, `hard`).
- `bloomLevel` (`string`, Non-null): Mức Bloom (`Remember` đến `Create`).
- `source` (`string`, Non-null): Cố định `'ai_generated'`.
- `usageScope` (`string`, Non-null): `'practice'` hoặc `'exam'`.
- `modelAnswer` (`string`, Non-null): Câu trả lời mẫu chuẩn mực, **bắt buộc $\ge 50$ ký tự**.
- `keyPoints` (`List<string>`, Non-null): Danh sách các ý chính bắt buộc phải có trong câu trả lời.
- `hasFollowUp` (`bool`, Non-null): Cờ cho phép hỏi câu phụ chuyên sâu.
- `followUpPrompt` (`string`, Nullable): Nội dung gợi mở câu hỏi xoáy phản biện (nếu có).
- `isFlagged` (`bool`, Non-null): Cờ đánh dấu câu hỏi có dấu hiệu trùng lặp ngữ nghĩa với câu hỏi đã có.
- `flagReason` (`string`, Nullable): Diễn giải lý do gắn cờ trùng lặp (ví dụ: *"Trùng lặp 88% nội dung với câu hỏi ID 55555555-0000-0000-0000-000000000001"*).
- `rubric` (`RubricDraftDto`, Non-null): Barem đánh giá tương ứng.

*Chi tiết `RubricDraftDto`:*
- `name` (`string`, Non-null): Tên Barem đánh giá.
- `totalMaxScore` (`decimal`, Non-null): **Khóa cứng bất biến $10.00$**.
- `criteria` (`List<RubricCriterionDraftDto>`, Non-null): Tối thiểu 2 tiêu chí con, **$\sum \text{maxScore} \equiv 10.00$**.

*Chi tiết `RubricCriterionDraftDto`:*
- `criterionName` (`string`, Non-null): Tên tiêu chí đánh giá con.
- `maxScore` (`decimal`, Non-null): Điểm tối đa của tiêu chí ($> 0$).
- `weight` (`decimal`, Non-null): Trọng số tiêu chí ($0 < \text{weight} < 1$, $\sum \text{weight} \equiv 1.0$).
- `bloomLevel` (`string`, Non-null): Mức Bloom tương ứng tiêu chí.
- `description` (`string`, Non-null): Mô tả hướng dẫn cán bộ chấm và căn cứ đối chiếu AI.

- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "generatedCount": 2,
  "source": "ai_generated",
  "questions": [
    {
      "tempId": "draft-clo-001",
      "cloCode": "CLO1",
      "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
      "content": "Hãy giải thích nguyên lý Dependency Inversion (DIP) và minh họa cách tổ chức các tầng trong Clean Architecture .NET để tuân thủ nguyên lý này.",
      "difficulty": "medium",
      "bloomLevel": "Understand",
      "source": "ai_generated",
      "usageScope": "practice",
      "modelAnswer": "Dependency Inversion Principle (DIP) là nguyên lý chữ D trong SOLID. Nguyên lý phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp, cả hai nên phụ thuộc vào abstractions (Interface). Trong Clean Architecture, Domain và Application đóng vai trò module cấp cao khai báo các interfaces (như IApplicationDbContext, IUserRepository), trong khi tầng Infrastructure đóng vai trò module cấp thấp hiện thực hóa các interfaces đó. Nhờ cơ chế Dependency Injection trong Program.cs, luồng điều khiển phụ thuộc từ ngoài vào trong, đảm bảo tính độc lập và khả năng unit test.",
      "keyPoints": [
        "Module cấp cao không phụ thuộc module cấp thấp",
        "Cả hai phụ thuộc vào abstraction (Interface)",
        "Application/Domain định nghĩa abstraction, Infrastructure hiện thực hóa",
        "Dependency Injection IoC Container quản lý vòng đời phụ thuộc"
      ],
      "hasFollowUp": true,
      "followUpPrompt": "Nếu cần thay đổi cơ chế ORM từ EF Core sang Dapper thì tầng Application có cần sửa đổi code không? Vì sao?",
      "isFlagged": false,
      "flagReason": null,
      "rubric": {
        "name": "Barem Rubric CLO1 - Clean Architecture & DIP",
        "totalMaxScore": 10.00,
        "criteria": [
          {
            "criterionName": "Khái niệm và bản chất nguyên lý DIP",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Understand",
            "description": "Nêu rõ high-level và low-level modules đều phụ thuộc vào abstractions; abstractions không phụ thuộc chi tiết."
          },
          {
            "criterionName": "Hiện thực hóa DIP trong Clean Architecture",
            "maxScore": 4.00,
            "weight": 0.40,
            "bloomLevel": "Apply",
            "description": "Minh họa vị trí đặt Interface ở Application/Domain và Implementation ở Infrastructure; đăng ký qua IoC Service Collection."
          },
          {
            "criterionName": "Phân tích lợi ích kiến trúc và khả năng kiểm thử",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Analyze",
            "description": "Giải thích khả năng cô lập lỗi, mock interface trong Unit Testing và bảo vệ nghiệp vụ lõi khi thay đổi hạ tầng."
          }
        ]
      }
    },
    {
      "tempId": "draft-clo-002",
      "cloCode": "CLO3",
      "title": "Thiết kế cơ chế xác thực JWT và phân quyền RBAC trong ASP.NET Core Web API",
      "content": "Hãy phân tích quy trình xác thực người dùng bằng JWT Bearer Token kết hợp phân quyền Role-based Access Control (RBAC) trong Clean Architecture ASP.NET Core 8.",
      "difficulty": "hard",
      "bloomLevel": "Analyze",
      "source": "ai_generated",
      "usageScope": "practice",
      "modelAnswer": "Quy trình xác thực JWT Bearer trong ASP.NET Core 8 gồm 3 bước chính: Đầu tiên, Client gửi thông tin đăng nhập lên AuthController; Server xác thực qua IdP và ký phát sinh Access Token (chứa các Claims: sub, email, role) kèm hạn sử dụng ngắn (15 phút) cùng Refresh Token. Thứ hai, Middleware JwtBearerHandler giải mã, xác minh chữ ký HMAC SHA-256 hoặc RSA của token trên mỗi request và nạp ClaimsPrincipal vào HttpContext.User. Thứ ba, tầng API áp dụng AuthorizeAttribute kết hợp Roles hoặc Policies (ví dụ: department_head, lecturer) để kiểm soát quyền truy cập chi tiết tại từng Controller/Action.",
      "keyPoints": [
        "Xác thực qua IdP và phát sinh Access Token chứa Claims",
        "Middleware JwtBearerHandler giải mã và xác minh chữ ký cryptographic",
        "Nạp ClaimsPrincipal vào HttpContext.User",
        "Áp dụng AuthorizeAttribute lọc quyền theo RBAC Matrix"
      ],
      "hasFollowUp": true,
      "followUpPrompt": "Làm thế nào để thu hồi ngay lập tức một Access Token chưa hết hạn khi tài khoản người dùng bị khóa khẩn cấp?",
      "isFlagged": false,
      "flagReason": null,
      "rubric": {
        "name": "Barem Rubric CLO3 - Web API JWT & RBAC",
        "totalMaxScore": 10.00,
        "criteria": [
          {
            "criterionName": "Cấu trúc và quy trình ký phát sinh JWT Token",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Understand",
            "description": "Nêu rõ 3 phần Header, Payload, Signature; quy trình phát sinh Access Token kèm Claims và Refresh Token."
          },
          {
            "criterionName": "Cấu hình xác thực Middleware trong ASP.NET Core",
            "maxScore": 4.00,
            "weight": 0.40,
            "bloomLevel": "Apply",
            "description": "Chỉ rõ thứ tự AddAuthentication, AddJwtBearer, UseAuthentication trước UseAuthorization trong Program.cs."
          },
          {
            "criterionName": "Phân tích phân quyền RBAC và an ninh bảo mật",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Analyze",
            "description": "Phân tích cơ chế gán role qua ClaimTypes.Role, phòng chống rò rỉ token và thu hồi token qua Blacklist / Invalidation."
          }
        ]
      }
    }
  ]
}
```

##### Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/questions/generate-from-clo`)
- **400 Bad Request (Tham số đầu vào không hợp lệ):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/invalid-parameters",
  "title": "Invalid Generation Parameters",
  "status": 400,
  "detail": "Tổng phân bổ độ khó (easy: 0 + medium: 1 + hard: 2 = 3) không khớp với số câu yêu cầu (numberOfQuestions: 2).",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **401 Unauthorized:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Thiếu hoặc token JWT đã hết hạn.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **403 Forbidden (Yêu cầu vai trò Giảng viên hoặc Trưởng Bộ Môn):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/forbidden",
  "title": "Forbidden - Lecturer Or Department Head Required",
  "status": 403,
  "detail": "Tính năng kích hoạt AI sinh câu hỏi từ CLO yêu cầu vai trò Giảng viên ('lecturer') hoặc Trưởng Bộ Môn ('department_head'). Vai trò của bạn không được phép truy cập.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **404 Not Found:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/course-not-found",
  "title": "Course Not Found",
  "status": 404,
  "detail": "Không tìm thấy môn học tương ứng với courseId đã cung cấp.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **422 Unprocessable Entity:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/clo-not-found-in-course",
  "title": "CLO Not In Course",
  "status": 422,
  "detail": "Mã chuẩn đầu ra 'CLO99' không tồn tại trong danh mục course_clos của môn học.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **502 Bad Gateway (Gemini AI Service Error / Malformed JSON Output sau 3 lần Polly Retry):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/ai-bad-gateway",
  "title": "AI Generator Bad Gateway",
  "status": 502,
  "detail": "Dịch vụ Google Gemini AI gặp sự cố kết nối hoặc trả về cấu trúc dữ liệu không hợp lệ (sai JSON Schema chuẩn câu hỏi/rubric) sau 3 lần thử lại tự động theo cấp số nhân (Polly 2s, 4s, 8s). Vui lòng thử lại sau.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```
- **504 Gateway Timeout (Gemini AI Timeout sau 3 lần Polly Retry):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/ai-generator-timeout",
  "title": "AI Generator Service Timeout",
  "status": 504,
  "detail": "Dịch vụ Google Gemini AI không hoàn tất sinh câu hỏi trong thời hạn quy định (Attempt Timeout 30s / Total Request Timeout 90s) sau 3 lần thử lại tự động theo cấp số nhân (Polly 2s, 4s, 8s). Vui lòng thử lại với số lượng câu hỏi ít hơn.",
  "instance": "/api/v1/questions/generate-from-clo"
}
```


---

#### 3. Giảng viên gửi mẻ câu hỏi vấn đáp lên Bộ Môn thẩm định
- **Endpoint:** `POST /api/v1/questions/batch-submit-review`
- **Quyền:** `lecturer`, `admin`
- **Mô tả:** Giảng viên sau khi thiết kế câu hỏi theo Barem riêng ($\sum \equiv 10.0$đ), tùy chỉnh nội dung câu hỏi, tiêu chí barem và Model Answer ($\ge 50$ ký tự), bấm nút **"Gửi lên cho Bộ Môn"** (`Submit to Department Head`). Hệ thống kiểm tra hợp lệ toàn diện và cập nhật trạng thái các câu hỏi từ `DRAFT` thành `SUBMITTED_FOR_REVIEW`, gán `submitted_by = current_user_id`.
- **Invariants:**
  1. Từng câu hỏi trong danh sách bắt buộc có Barem Rubric đạt chuẩn $\sum \text{maxScore} \equiv 10.00$đ.
  2. Đáp án mẫu Model Answer bắt buộc $\ge 50$ ký tự.
  3. Nếu có bất kỳ câu hỏi nào không thỏa mãn, hệ thống từ chối toàn bộ mẻ và trả về `422 Unprocessable Entity`.

##### Bảng đặc tả DTO Yêu cầu (`BatchSubmitQuestionsForReviewRequestDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | FK tồn tại trong `courses` | Môn học trực thuộc |
| `questionIds` | `List<uuid>` | Bắt buộc (Non-null) | Tối thiểu 1 câu hỏi | Danh sách ID các câu hỏi dự thảo gửi thẩm định |
| `submissionNotes` | `string` | Nullable | Tối đa 1000 ký tự | Ghi chú của Giảng viên gửi kèm cho Trưởng Bộ Môn |

- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "questionIds": [
    "55555555-0000-0000-0000-000000000001",
    "55555555-0000-0000-0000-000000000002"
  ],
  "submissionNotes": "Kính gửi Trưởng Bộ Môn thẩm định bộ câu hỏi vấn đáp Clean Architecture & Bảo mật Web API chuẩn bị cho kỳ bảo vệ FA26."
}
```

##### Bảng đặc tả DTO Phản hồi (`BatchSubmitQuestionsForReviewResponseDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | UUID | Môn học |
| `submittedCount` | `int` | Bắt buộc (Non-null) | Số câu gửi thành công | Tổng số câu hỏi đã gửi thẩm định |
| `approvalStatus` | `string` | Bắt buộc (Non-null) | Cố định `'SUBMITTED_FOR_REVIEW'` | Trạng thái phê duyệt mới |
| `submittedBy` | `uuid` | Bắt buộc (Non-null) | UUID Giảng viên | Người đệ trình |
| `submittedAt` | `DateTime` | Bắt buộc (Non-null) | ISO 8601 UTC | Thời điểm gửi thẩm định |
| `message` | `string` | Bắt buộc (Non-null) | Thông báo | Thông điệp phản hồi người dùng |

- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "submittedCount": 2,
  "approvalStatus": "SUBMITTED_FOR_REVIEW",
  "submittedBy": "e4c5b2a1-0001-4000-8000-000000000004",
  "submittedAt": "2026-10-02T10:30:00Z",
  "message": "Đã gửi thành công 2 câu hỏi lên Trưởng Bộ Môn để thẩm định và phê duyệt."
}
```

##### Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/questions/batch-submit-review`)
- **400 Bad Request:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/empty-submission-batch",
  "title": "Empty Submission Batch",
  "status": 400,
  "detail": "Danh sách câu hỏi đệ trình không được để trống.",
  "instance": "/api/v1/questions/batch-submit-review"
}
```
- **403 Forbidden:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/forbidden",
  "title": "Forbidden - Lecturer Role Required",
  "status": 403,
  "detail": "Chỉ Giảng viên ('lecturer') hoặc Quản trị viên ('admin') mới có quyền đệ trình câu hỏi lên Bộ Môn.",
  "instance": "/api/v1/questions/batch-submit-review"
}
```
- **422 Unprocessable Entity:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/question-review-invariant-violation",
  "title": "Question Review Invariant Violation",
  "status": 422,
  "detail": "Câu hỏi '55555555-0000-0000-0000-000000000002' có Model Answer ngắn hơn 50 ký tự hoặc tổng điểm Barem lệch 10.00đ. Vui lòng hoàn thiện trước khi gửi thẩm định.",
  "instance": "/api/v1/questions/batch-submit-review"
}
```

---

#### 4. Trưởng Bộ Môn thẩm định & Phê duyệt / Yêu cầu chỉnh sửa câu hỏi
- **Endpoint:** `POST /api/v1/questions/{id}/review-decision`
- **Quyền:** `department_head`, `admin`
- **Mô tả:** Trưởng Bộ Môn truy cập Cổng Thẩm định Đề thi, rà soát từng câu hỏi do Giảng viên đệ trình (nội dung, mức Bloom, đáp án mẫu, tiêu chí Barem). Ra quyết định:
  - Phê duyệt chính thức (`APPROVED`): Câu hỏi chính thức gia nhập ngân hàng đề (phân bổ vào `practice_questions` hoặc `exam_questions` theo `usageScope`), gán `approved_by = current_user_id`.
  - Yêu cầu sửa đổi (`NEEDS_REVISION`): Trả lại cho Giảng viên kèm lý do thẩm định chi tiết (`reviewNotes`) để Giảng viên chỉnh sửa và nộp lại.
  - Từ chối loại hẳn (`REJECTED`): Bác bỏ và loại hẳn câu hỏi khỏi ngân hàng đề kèm lý do thẩm định chi tiết (`reviewNotes`).

##### Bảng đặc tả DTO Yêu cầu (`QuestionReviewDecisionRequestDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `decision` | `string` | Bắt buộc (Non-null) | `APPROVED` \| `REJECTED` \| `NEEDS_REVISION` | Quyết định thẩm định của Trưởng Bộ Môn |
| `reviewNotes` | `string` | Bắt buộc (Non-null) | Độ dài $\ge 10$ ký tự | Lý do nhận xét, chỉ dẫn sửa đổi hoặc căn cứ phê duyệt |
| `targetUsageScope` | `string` | Nullable | `practice` \| `exam` | Phạm vi sử dụng chính thức khớp với kho đề của câu hỏi |

- **Request Body:**
```json
{
  "decision": "APPROVED",
  "reviewNotes": "Đề tài bám sát chuẩn đầu ra CLO1 và CLO3, Barem điểm phân bổ hợp lý, câu hỏi phụ phản biện có tính phân loại cao.",
  "targetUsageScope": "exam"
}
```

##### Bảng đặc tả DTO Phản hồi (`QuestionReviewDecisionResponseDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `questionId` | `uuid` | Bắt buộc (Non-null) | UUID | Khóa chính câu hỏi |
| `approvalStatus` | `string` | Bắt buộc (Non-null) | `APPROVED` \| `REJECTED` \| `NEEDS_REVISION` | Trạng thái thẩm định mới |
| `reviewedBy` | `uuid` | Bắt buộc (Non-null) | UUID Trưởng Bộ Môn | Cán bộ thẩm định |
| `reviewedAt` | `DateTime` | Bắt buộc (Non-null) | ISO 8601 UTC | Thời điểm thẩm định |
| `reviewNotes` | `string` | Bắt buộc (Non-null) | Chuỗi nhận xét | Ghi chú thẩm định |
| `message` | `string` | Bắt buộc (Non-null) | Thông báo | Thông điệp phản hồi |

- **Response 200 OK:**
```json
{
  "questionId": "55555555-0000-0000-0000-000000000001",
  "approvalStatus": "APPROVED",
  "reviewedBy": "e4c5b2a1-0001-4000-8000-000000000005",
  "reviewedAt": "2026-10-02T11:00:00Z",
  "reviewNotes": "Đề tài bám sát chuẩn đầu ra CLO1 và CLO3, Barem điểm phân bổ hợp lý, câu hỏi phụ phản biện có tính phân loại cao.",
  "message": "Câu hỏi đã được Trưởng Bộ Môn phê duyệt chính thức và đưa vào ngân hàng đề thi."
}
```

##### Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/questions/{id}/review-decision`)
- **400 Bad Request:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/invalid-review-decision",
  "title": "Invalid Review Decision",
  "status": 400,
  "detail": "Quyết định thẩm định 'INVALID_STATUS' không hợp lệ. Chỉ chấp nhận APPROVED, REJECTED hoặc NEEDS_REVISION.",
  "instance": "/api/v1/questions/55555555-0000-0000-0000-000000000001/review-decision"
}
```
- **403 Forbidden:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/forbidden",
  "title": "Forbidden - Department Head or Admin Required",
  "status": 403,
  "detail": "Chỉ Trưởng Bộ Môn ('department_head') hoặc Quản trị viên ('admin') mới có quyền thẩm định và phê duyệt câu hỏi.",
  "instance": "/api/v1/questions/55555555-0000-0000-0000-000000000001/review-decision"
}
```
- **404 Not Found:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/question-not-found",
  "title": "Question Not Found",
  "status": 404,
  "detail": "Không tìm thấy câu hỏi với ID được cung cấp.",
  "instance": "/api/v1/questions/55555555-0000-0000-0000-000000000001/review-decision"
}
```
- **422 Unprocessable Entity:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/review-notes-required",
  "title": "Review Notes Required",
  "status": 422,
  "detail": "Ghi chú thẩm định 'reviewNotes' bắt buộc đạt tối thiểu 10 ký tự khi đưa ra quyết định thẩm định đề thi.",
  "instance": "/api/v1/questions/55555555-0000-0000-0000-000000000001/review-decision"
}
```

---

#### 5. Phê duyệt lưu hàng loạt câu hỏi vào ngân hàng đề chính thức
- **Endpoint:** `POST /api/v1/questions/batch-approve`
- **Quyền:** `department_head`, `admin`
- **Mô tả:** Trưởng bộ môn hoặc Quản trị viên thẩm định danh sách câu hỏi do Giảng viên đệ trình (hoặc do Trưởng Bộ Môn trực tiếp tạo), rà soát nội dung/tiêu chí Barem, và bấm Phê duyệt lưu hàng loạt vào CSDL trong một ACID Transaction duy nhất.
- **Quy tắc điều phối lưu trữ theo `usageScope` (Storage Dispatching Policy — Cô lập 2 kho đề R8):**
  - Khi `usageScope == 'practice'`: Bản ghi được ghi độc lập vào bảng `practice_questions` (Kho câu hỏi dùng chung cho Luyện tập tự do MF-01, Thi thử bấm giờ MF-02 và Ca thi trong lớp MF-05 theo chuẩn đầu ra CLO).
  - Khi `usageScope == 'exam'` (hoặc `'official_exam'`): Bản ghi được ghi độc lập vào bảng `exam_questions` (Kho đề thi thật MF-04 gắn với `structure_id`, gán `approved_by = current_user_id`, đáp án mẫu được bảo mật tuyệt đối).
  - Hệ thống từ chối các giá trị gộp (`'both'`, `'shared'`, `'all'`) nhằm bảo đảm cô lập 100% giữa hai kho câu hỏi.
- **Quy tắc bất biến (Invariants):**
  1. Mỗi câu hỏi bắt buộc có Barem Rubric với tổng điểm $\sum \text{MaxScore}_j \equiv 10.00$đ.
  2. Mỗi câu hỏi bắt buộc có Model Answer $\ge 50$ ký tự.
  3. Nếu bất kỳ câu hỏi nào trong lô vi phạm $\to$ toàn bộ Transaction bị Rollback và trả về `HTTP 422 Unprocessable Entity`.

##### Bảng đặc tả DTO Yêu cầu (`BatchApproveQuestionsRequestDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | FK tồn tại trong `courses` | Môn học trực thuộc |
| `questions` | `List<ApprovedQuestionItemDto>` | Bắt buộc (Non-null) | Tối thiểu 1 câu hỏi | Danh sách câu hỏi phê duyệt |

*Chi tiết `ApprovedQuestionItemDto`:*
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Validation | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `title` | `string` | Bắt buộc (Non-null) | Tối đa 300 ký tự | Tiêu đề câu hỏi |
| `content` | `string` | Bắt buộc (Non-null) | Không rỗng | Nội dung đề bài |
| `difficulty` | `string` | Bắt buộc (Non-null) | `easy` \| `medium` \| `hard` | Độ khó câu hỏi |
| `bloomLevel` | `string` | Bắt buộc (Non-null) | 6 mức Bloom | Bậc nhận thức |
| `usageScope` | `string` | Bắt buộc (Non-null) | `practice` \| `exam` | Phạm vi lưu kho riêng biệt (R8) |
| `source` | `string` | Bắt buộc (Non-null) | `manual` \| `ai_generated` | Nguồn gốc câu hỏi |
| `modelAnswer` | `string` | Bắt buộc (Non-null) | **Độ dài $\ge 50$ ký tự** | Đáp án mẫu chuẩn |
| `keyPoints` | `List<string>` | Bắt buộc (Non-null) | Tối thiểu 1 ý chính | Các luận điểm then chốt |
| `hasFollowUp` | `bool` | Bắt buộc (Non-null) | `true` \| `false` | Cờ hỏi xoáy |
| `followUpPrompt`| `string` | Nullable | Tuỳ chọn | Gợi ý câu phụ |
| `rubric` | `RubricDraftDto` | Bắt buộc (Non-null) | **$\sum \text{maxScore} \equiv 10.00$** | Barem Rubric 10.0 |

- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "questions": [
    {
      "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
      "content": "Hãy giải thích nguyên lý Dependency Inversion (DIP) và minh họa cách tổ chức các tầng trong Clean Architecture .NET để tuân thủ nguyên lý này.",
      "difficulty": "medium",
      "bloomLevel": "Understand",
      "usageScope": "exam",
      "source": "ai_generated",
      "modelAnswer": "Dependency Inversion Principle (DIP) là nguyên lý chữ D trong SOLID. Nguyên lý phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp, cả hai nên phụ thuộc vào abstractions (Interface)...",
      "keyPoints": [
        "Module cấp cao không phụ thuộc module cấp thấp",
        "Cả hai phụ thuộc vào abstraction (Interface)",
        "Application/Domain định nghĩa abstraction, Infrastructure hiện thực hóa"
      ],
      "hasFollowUp": true,
      "followUpPrompt": "Nếu cần thay đổi cơ chế ORM từ EF Core sang Dapper thì tầng Application có cần sửa đổi code không? Vì sao?",
      "rubric": {
        "name": "Barem Rubric CLO1 - Clean Architecture & DIP",
        "totalMaxScore": 10.00,
        "criteria": [
          {
            "criterionName": "Khái niệm và bản chất nguyên lý DIP",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Understand",
            "description": "Nêu rõ high-level và low-level modules đều phụ thuộc vào abstractions."
          },
          {
            "criterionName": "Hiện thực hóa DIP trong Clean Architecture",
            "maxScore": 4.00,
            "weight": 0.40,
            "bloomLevel": "Apply",
            "description": "Minh họa vị trí đặt Interface ở Application/Domain và Implementation ở Infrastructure."
          },
          {
            "criterionName": "Phân tích lợi ích kiến trúc và khả năng kiểm thử",
            "maxScore": 3.00,
            "weight": 0.30,
            "bloomLevel": "Analyze",
            "description": "Giải thích khả năng cô lập lỗi, mock interface trong Unit Testing."
          }
        ]
      }
    }
  ]
}
```

##### Bảng đặc tả DTO Phản hồi (`BatchApproveQuestionsResponseDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `courseId` | `uuid` | Bắt buộc (Non-null) | UUID | Môn học |
| `totalApproved` | `int` | Bắt buộc (Non-null) | Số câu lưu thành công | Tổng số câu hỏi đã phê duyệt |
| `approvedQuestions` | `List<ApprovedQuestionResultDto>` | Bắt buộc (Non-null) | Danh sách kết quả | Chi tiết câu hỏi đã lưu |

*Chi tiết `ApprovedQuestionResultDto`:*
- `questionId` (`uuid`, Non-null): Khóa chính câu hỏi vừa tạo trong CSDL.
- `rubricId` (`uuid`, Non-null): Khóa chính Barem Rubric tương ứng.
- `title` (`string`, Non-null): Tiêu đề câu hỏi.
- `usageScope` (`string`, Non-null): `'practice'` hoặc `'exam'`.
- `source` (`string`, Non-null): `'ai_generated'` hoặc `'manual'`.
- `status` (`string`, Non-null): Cố định `'active'`.
- `approvedBy` (`uuid`, Non-null): User ID của cán bộ phê duyệt.
- `createdAt` (`DateTime`, Non-null): Thời điểm lưu trữ UTC.

- **Response 201 Created:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "totalApproved": 1,
  "approvedQuestions": [
    {
      "questionId": "55555555-0000-0000-0000-000000000002",
      "rubricId": "44444444-0000-0000-0000-000000000002",
      "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
      "usageScope": "exam",
      "source": "ai_generated",
      "status": "active",
      "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005",
      "createdAt": "2026-10-02T10:00:00Z"
    }
  ]
}
```

##### Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/questions/batch-approve`)
- **400 Bad Request:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/empty-batch",
  "title": "Empty Questions Batch",
  "status": 400,
  "detail": "Danh sách câu hỏi phê duyệt không được rỗng.",
  "instance": "/api/v1/questions/batch-approve"
}
```
- **401 Unauthorized:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/unauthorized",
  "title": "Unauthorized",
  "status": 401,
  "detail": "Thiếu token hoặc token xác thực không hợp lệ.",
  "instance": "/api/v1/questions/batch-approve"
}
```
- **403 Forbidden:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/forbidden",
  "title": "Forbidden",
  "status": 403,
  "detail": "Chỉ 'department_head' hoặc 'admin' mới có quyền phê duyệt lưu hàng loạt câu hỏi.",
  "instance": "/api/v1/questions/batch-approve"
}
```
- **404 Not Found:**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/course-not-found",
  "title": "Course Not Found",
  "status": 404,
  "detail": "Môn học không tồn tại trong hệ thống.",
  "instance": "/api/v1/questions/batch-approve"
}
```
- **422 Unprocessable Entity (Vi phạm ràng buộc Barem hoặc Model Answer):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/rubric-score-invariant-violation",
  "title": "Rubric Total Score Or Model Answer Invariant Violation",
  "status": 422,
  "detail": "Câu hỏi tại vị trí index [0] ('Phân tích nguyên lý DIP') có tổng điểm Barem Rubric là 9.50đ (lệch so với 10.00đ bắt buộc) hoặc Model Answer ngắn hơn 50 ký tự. Toàn bộ transaction phê duyệt bị hủy bỏ.",
  "instance": "/api/v1/questions/batch-approve"
}
```

---

#### 5b. Tra cứu danh sách câu hỏi có phân trang & lọc theo kho (`GET /api/v1/questions`)
- **Endpoint:** `GET /api/v1/questions`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Query Parameters (`GetQuestionsQuery`):**
  - `courseId` (`uuid`, tùy chọn): Lọc theo môn học.
  - `approvalStatus` (`string`, tùy chọn): Lọc theo trạng thái duyệt (`DRAFT`, `SUBMITTED_FOR_REVIEW`, `APPROVED`, `NEEDS_REVISION`, `REJECTED`).
  - `difficulty` (`string`, tùy chọn): `easy` | `medium` | `hard`.
  - `bloomLevel` (`string`, tùy chọn): `Remember` | `Understand` | `Apply` | `Analyze` | `Evaluate` | `Create`.
  - `source` (`string`, tùy chọn): `manual` | `ai_generated`.
  - `usageScope` (`string`, tùy chọn): `"practice"` (chỉ lấy kho luyện tập `practice_questions`), `"exam"` (chỉ lấy kho thi thật `exam_questions`), hoặc bỏ trống (truy vấn danh sách câu hỏi từ cả 2 kho).
  - `pageNumber` (`int`, mặc định `1`): Trang hiện tại (phân trang trực tiếp tại SQL Server-side).
  - `pageSize` (`int`, mặc định `20`, tối đa `100`): Số bản ghi mỗi trang.
- **Response 200 OK (`GetQuestionsResponseDto`):**
```json
{
  "totalCount": 42,
  "pageNumber": 1,
  "pageSize": 20,
  "items": [
    {
      "id": "55555555-0000-0000-0000-000000000001",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "courseCode": "PRN231",
      "rubricId": "44444444-0000-0000-0000-000000000001",
      "rubricName": "Barem Vấn đáp Clean Architecture & DIP",
      "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
      "difficulty": "medium",
      "bloomLevel": "Analyze",
      "source": "manual",
      "approvalStatus": "APPROVED",
      "usageScope": "exam",
      "submittedBy": "e4c5b2a1-0001-4000-8000-000000000002",
      "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005",
      "reviewNotes": "Đề bài chuẩn mực, bám sát CLO1.",
      "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
      "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
      "cloId": "33333333-0000-0000-0000-000000000001",
      "cloCode": "CLO1",
      "structureId": "44444444-1111-2222-3333-444444444444",
      "isActive": true,
      "createdAt": "2026-10-02T10:00:00Z"
    }
  ]
}
```

#### 5c. Xem chi tiết câu hỏi kèm Barem Rubric, CLO & Ma trận Đề (`GET /api/v1/questions/{id}`)
- **Endpoint:** `GET /api/v1/questions/{id}`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Mô tả:** Truy xuất chi tiết câu hỏi từ kho `exam_questions` (`usageScope = "exam"`) hoặc `practice_questions` (`usageScope = "practice"`), nạp kèm chuẩn đầu ra `cloCode`, `structureId` cùng toàn bộ tiêu chí Barem Rubric 10.0đ.
- **Response 200 OK (`QuestionDetailDto`):**
```json
{
  "id": "55555555-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "title": "Phân tích nguyên lý Dependency Inversion trong Clean Architecture",
  "content": "Hãy giải thích nguyên lý Dependency Inversion (DIP) và minh họa cách áp dụng trong Clean Architecture .NET.",
  "sampleAnswer": "Dependency Inversion Principle (DIP) là nguyên lý chữ D trong SOLID. High-level modules không nên phụ thuộc vào low-level modules; cả hai phải phụ thuộc vào abstractions...",
  "keyPoints": [
    "High-level không phụ thuộc low-level",
    "Cùng phụ thuộc vào abstraction (Interface)"
  ],
  "difficulty": "medium",
  "bloomLevel": "Analyze",
  "source": "manual",
  "approvalStatus": "APPROVED",
  "usageScope": "exam",
  "submittedBy": "e4c5b2a1-0001-4000-8000-000000000002",
  "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005",
  "reviewNotes": "Đề bài chuẩn mực, bám sát CLO1.",
  "hasFollowUp": true,
  "followUpPrompt": "Nếu thay đổi EF Core sang Dapper thì tầng nào bị ảnh hưởng?",
  "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
  "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
  "cloId": "33333333-0000-0000-0000-000000000001",
  "cloCode": "CLO1",
  "structureId": "44444444-1111-2222-3333-444444444444",
  "isActive": true,
  "createdAt": "2026-10-02T10:00:00Z",
  "rubric": {
    "id": "44444444-0000-0000-0000-000000000001",
    "name": "Barem Vấn đáp Clean Architecture & DIP",
    "description": "Đánh giá hiểu biết về Clean Architecture 4 tầng và nguyên lý DIP",
    "totalMaxScore": 10.00,
    "criteria": [
      {
        "id": "aaaaaaaa-0000-0000-0000-000000000001",
        "criterionName": "Định nghĩa và bản chất nguyên lý DIP",
        "description": "Nêu rõ high-level modules không phụ thuộc low-level modules.",
        "maxScore": 3.00,
        "weight": 0.30,
        "bloomLevel": "Understand",
        "orderIndex": 1
      },
      {
        "id": "aaaaaaaa-0000-0000-0000-000000000002",
        "criterionName": "Áp dụng DIP vào Clean Architecture trong .NET",
        "description": "Chỉ rõ cách Interface đặt ở Application/Domain, triển khai ở Infrastructure.",
        "maxScore": 4.00,
        "weight": 0.40,
        "bloomLevel": "Apply",
        "orderIndex": 2
      },
      {
        "id": "aaaaaaaa-0000-0000-0000-000000000003",
        "criterionName": "Lợi ích Unit Testing và Loose Coupling",
        "description": "Khả năng mock Interface để test độc lập.",
        "maxScore": 3.00,
        "weight": 0.30,
        "bloomLevel": "Analyze",
        "orderIndex": 3
      }
    ]
  }
}
```

---

#### 6. Giảng viên gửi bộ đề thi lên Trưởng Bộ Môn thẩm định
- **Endpoint:** `POST /api/v1/exam-sets/{id}/submit-review` *(alias hiện hành: `POST /api/v1/official-exams/exam-sets/{id}/submit-review`)*
- **Quyền:** `lecturer`, `admin`
- **Mô tả:** Giảng viên sau khi tạo và chọn lọc các câu hỏi vào bộ đề thi `exam_sets` (tuân thủ cấu trúc khung `exam_structures`, có thể kết hợp câu từ kho khả dụng và câu tạo tay riêng tư), gửi bộ đề lên Trưởng Bộ Môn thẩm định.
  - **Quy tắc chống trùng khi chọn & gửi duyệt (Đã triển khai BE `v3` — Chi tiết tại [`MF04_API_CONTRACT_V4_1.md`](./MF04_API_CONTRACT_V4_1.md)):**
    1. **Ẩn câu Đề mẫu (`is_sample_set = true`) & loại trừ nội bộ GV:** Câu trong Đề mẫu của TBM và câu kho mà chính GV đó đã dùng ở các bộ đề trước ($1 \dots k-1$) không xuất hiện trong pool chọn.
    2. **Nhãn vàng chờ duyệt & ngưỡng $\le 70\%$:** Câu kho đang thuộc bộ đề `SUBMITTED_FOR_REVIEW` của GV khác trong cùng đợt/cấu trúc đề được đánh dấu **vàng** (ẩn danh GV kia). Khi bấm gửi duyệt, Backend kiểm tra atomic theo công thức `yellowQuestionCount / totalQuestionCount <= 0.70` *(tính trên tổng số câu cả bộ đề, bao gồm cả câu tạo tay)*: nếu $\le 70\%$ → hợp lệ; nếu $> 70\%$ → chặn nộp trả **`HTTP 422 Unprocessable Entity`**.
    3. **Ẩn sau khi duyệt:** Mọi câu kho thuộc bộ đề đã `OFFICIAL` / `HANDED_OVER` của GV khác **trong cùng đợt thi / cấu trúc đề hiện tại** đều bị ẩn khỏi danh sách chọn (mở lại bình thường ở kỳ sau).
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh duy nhất của bộ đề thi.
- **Request Body (`SubmitExamSetReviewRequestDto`):**
```json
{
  "notes": "Kính gửi Trưởng Bộ Môn thẩm định bộ đề thi số 01 cho môn PRF192 kỳ FA26."
}
```
- **Response 200 OK (`SubmitExamSetReviewResponseDto`):**
```json
{
  "examSetId": "66666666-0000-0000-0000-000000000001",
  "status": "SUBMITTED_FOR_REVIEW",
  "submittedAt": "2026-10-05T09:00:00Z",
  "yellowQuestionCount": 2,
  "totalQuestionCount": 5,
  "yellowRatio": 0.4,
  "message": "Bộ đề thi đã được gửi lên Trưởng Bộ Môn để thẩm định thành công."
}
```
- **Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/exam-sets/{id}/submit-review`):**
  - `400 Bad Request`: Bộ đề thi không có câu hỏi nào hoặc thiếu số lượng câu hỏi theo `exam_structures`.
  - `403 Forbidden`: Người dùng không có vai trò Giảng viên hoặc Quản trị viên.
  - `404 Not Found`: Không tìm thấy bộ đề thi với ID cung cấp.
  - `422 Unprocessable Entity`: Tỷ lệ câu hỏi đánh dấu vàng vượt quá `70%` tổng số câu của bộ đề (`yellowQuestionCount / totalQuestionCount > 0.70`), hoặc chứa câu đã bị khóa/ẩn trong cùng đợt thi (`OFFICIAL` / `HANDED_OVER` / `IsSampleSet`).

---

#### 7. Trưởng Bộ Môn thẩm định & Phê duyệt / Từ chối bộ đề thi
- **Endpoint:** `PUT /api/v1/exam-sets/{id}/review-decision` *(alias hiện hành: `POST /api/v1/official-exams/exam-sets/{id}/approve`)*
- **Quyền:** `department_head`, `admin`
- **Mô tả:** Trưởng Bộ Môn rà soát toàn bộ câu hỏi và cấu trúc của bộ đề thi `exam_sets`.
  - **Cảnh báo đỏ khi duyệt chéo (Đã triển khai BE `v3`):** Nếu một câu kho trong bộ đề đang xem đã nằm trong bộ đề `OFFICIAL` / `HANDED_OVER` khác vừa được duyệt trước đó trong cùng đợt thi, màn hình chi tiết hiển thị **cảnh báo đỏ kèm danh sách mã bộ đề trùng (`duplicateInSets`)**; Trưởng BM có quyền chọn **Trả về (`REJECTED` / `NEEDS_REVISION`)** để GV thay câu **HOẶC vẫn bấm Phê duyệt (`OFFICIAL`)** nếu chấp nhận trùng nhẹ.
  - **Xử lý câu hỏi tạo tay khi duyệt bộ đề:** Các câu tạo tay trong bộ đề vẫn được duyệt cho bộ đề đi thi bình thường (kể cả lỡ giống ý với câu tạo tay của GV khác), nhưng **không tự động đổ vào kho chọn chung** mà mang cờ **`bankCurationStatus = "PENDING_CURATION"`** để TBM lọc trùng văn bản 70–80% cho kho kỳ sau tại Mục `8b`.
  - Quyết định:
    - Phê duyệt chính thức (`OFFICIAL`): Bộ đề thi đạt chuẩn, các câu kho trong bộ đề bị ẩn khỏi GV khác trong đợt thi hiện tại, sẵn sàng bàn giao cho Khảo thí.
    - Từ chối (`REJECTED`): Trả lại bộ đề kèm lý do nhận xét chi tiết (`reviewNotes`).
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh duy nhất của bộ đề thi.
- **Request Body (`ExamSetReviewDecisionRequestDto`):**
```json
{
  "decision": "OFFICIAL",
  "reviewNotes": "Bộ đề thi đảm bảo ma trận Bloom, đủ chuẩn đầu ra CLO1-CLO4 và phân bố thời gian hợp lý."
}
```
- **Response 200 OK (`ExamSetReviewDecisionResponseDto`):**
```json
{
  "examSetId": "66666666-0000-0000-0000-000000000001",
  "status": "OFFICIAL",
  "approvedBy": "e4c5b2a1-0001-4000-8000-000000000005",
  "reviewedAt": "2026-10-05T10:00:00Z",
  "hasDuplicates": false,
  "duplicateQuestionCount": 0,
  "duplicateWarnings": [],
  "pendingBankCurationCount": 2,
  "message": "Bộ đề thi đã được phê duyệt chính thức (OFFICIAL)."
}
```
- **Phản hồi lỗi chuẩn hóa RFC 7807 (`PUT /api/v1/exam-sets/{id}/review-decision`):**
  - `400 Bad Request`: Quyết định phê duyệt không hợp lệ (chỉ chấp nhận `OFFICIAL` hoặc `REJECTED`).
  - `403 Forbidden`: Người dùng không có vai trò Trưởng Bộ Môn hoặc Quản trị viên.
  - `404 Not Found`: Không tìm thấy bộ đề thi tương ứng.

---

#### 8. Trưởng Bộ Môn bàn giao bộ đề thi chính thức cho Cán bộ Khảo thí
- **Endpoint:** `POST /api/v1/exam-sets/{id}/hand-over` *(alias hiện hành: `POST /api/v1/official-exams/exam-sets/{id}/hand-over`)*
- **Quyền:** `department_head`, `admin`
- **Mô tả:** Trưởng Bộ Môn bàn giao bộ đề thi đã được phê duyệt `OFFICIAL` sang cho Cán bộ Khảo thí (`examination_officer`). Chuyển trạng thái bộ đề từ `OFFICIAL` sang `HANDED_OVER`. Bộ đề ở trạng thái `HANDED_OVER` là điều kiện tiên quyết để Khảo thí có thể phân bổ vào các ca thi (`distribute-tickets` / `auto-allocate-students` với ràng buộc `uq_tickets_shift_session_set`).
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh duy nhất của bộ đề thi.
- **Request Body (`HandOverExamSetRequestDto`):**
```json
{
  "targetSessionId": "77777777-0000-0000-0000-000000000001",
  "notes": "Bàn giao bộ đề chính thức cho kỳ thi vấn đáp kết thúc môn FA26."
}
```
- **Response 200 OK (`HandOverExamSetResponseDto`):**
```json
{
  "examSetId": "66666666-0000-0000-0000-000000000001",
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "status": "HANDED_OVER",
  "handedOverAt": "2026-10-06T08:00:00Z",
  "message": "Bộ đề thi đã được bàn giao thành công cho Cán bộ Khảo thí."
}
```
- **Phản hồi lỗi chuẩn hóa RFC 7807 (`POST /api/v1/exam-sets/{id}/hand-over`):**
  - `400 Bad Request`: Bộ đề thi chưa được phê duyệt `OFFICIAL` (không thể bàn giao đề ở trạng thái `DRAFT` hoặc `REJECTED`).
  - `403 Forbidden`: Chỉ Trưởng Bộ Môn hoặc Quản trị viên mới có quyền bàn giao đề.
  - `404 Not Found`: Không tìm thấy bộ đề thi hoặc kỳ thi tương ứng.

---

#### 8b. Trưởng Bộ Môn tổng hợp & lọc trùng văn bản (70–80%) câu tạo tay để nạp kho kỳ sau (Đã triển khai BE `v3` — Route chuẩn hóa tại `OfficialExamCurationController` & [`MF04_API_CONTRACT_V4_1.md`](./MF04_API_CONTRACT_V4_1.md))
- **Endpoints đề xuất:**
  - `GET /api/v1/department-head/courses/{courseId}/exam-questions/curation-queue?minSimilarity=0.70` — Lấy danh sách câu tạo tay đang ở trạng thái `PENDING_CURATION` kèm điểm giống văn bản (`maxSimilarity`, danh sách cặp đối chiếu `similarMatches[]` từ kho hiện có và từ chính hàng đợi). Phân loại hiển thị: `< 0.70` (*Sạch*), `0.70–0.79` (*Cảnh báo vàng*), `>= 0.80` (*Cảnh báo đỏ*).
  - `POST /api/v1/department-head/exam-questions/curation-decisions` — Ra quyết định đơn lẻ hoặc hàng loạt cho câu tạo tay:
    - `decision: "CURATED_INTO_BANK"` — Duyệt nạp vào kho `exam_questions` để các học kỳ sau sử dụng.
    - `decision: "EXCLUDED_FROM_BANK"` — Loại / xóa khỏi kho chọn kỳ sau *(soft-exclude, tuyệt đối không `DELETE` vật lý bản ghi để bảo toàn khóa ngoại lịch sử bài thi và phúc khảo)*.
- **Quyền:** `department_head` (chủ quản môn học).
- **Request Body mẫu (`CurationDecisionsRequestDto`):**
```json
{
  "items": [
    { "questionId": "99999999-0000-0000-0000-000000000001", "decision": "CURATED_INTO_BANK", "notes": "Câu mới rõ ràng, không trùng." },
    { "questionId": "99999999-0000-0000-0000-000000000002", "decision": "EXCLUDED_FROM_BANK", "notes": "Trùng 84% nội dung với câu đã có trong kho." }
  ]
}
```

---

### 5.5. Luyện tập Tương tác Tự do (Interactive Practice) — MF-01
*(Phân hệ CSDL: `practice_questions`, `practice_sessions`, `practice_answers`, `ai_evaluations`, `ai_evaluation_details` — **Zero-R2**)*

#### 1. Khởi tạo phiên luyện tập (Kèm Cổng Ghi Danh Enrollment Gate `403`)
- **Endpoint:** `POST /api/v1/practice/sessions`
- **Quyền:** `student` (bắt buộc đã ghi danh lớp active)
- **Cổng Ghi Danh Bất Biến (`Enrollment Gate` — `StudentCourseAccess`):** Sinh viên bắt buộc đang ghi danh (`class_enrollments.status == 'enrolled'`) vào ít nhất một lớp học phần đang hoạt động (`classes.is_active == true`) thuộc môn học đang hoạt động (`courses.is_active == true`). Nếu chưa ghi danh hoặc lớp/môn đã đóng, hệ thống chặn ngay và trả về **`HTTP 403 Forbidden`** chuẩn RFC 7807.
- **Mô tả:** Khởi tạo phiên luyện tập bốc đề từ kho `practice_questions` (`APPROVED` + `is_active`) cho cả 2 chế độ `[Per-Question On-Demand]` và `[Full-Session Progressive]`. Hỗ trợ chọn độ khó cố định/tổ hợp (`easy`, `medium`, `hard`) hoặc tăng dần từ Dễ đến Khó (`progressive` với 3 đến 10 câu hỏi, cấu hình động qua `system_configs`).
- **Request Body:**
```json
{
  "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "difficulties": ["easy", "medium"],
  "isFullSession": false,
  "topic": "Clean Architecture & CQRS",
  "questionCount": null
}
```
- **Bảng Đặc tả Tham số Request:**
| Tên trường | Kiểu | Ràng buộc | Mô tả |
|:---|:---|:---:|:---|
| `courseId` | `uuid` | Bắt buộc | ID môn học sinh viên muốn luyện tập (bắt buộc sinh viên đang `enrolled` lớp active của môn) |
| `difficulties` | `string[]` | Tùy chọn (Khuyên dùng) | Mảng các mức độ khó muốn luyện tập, ví dụ: `["easy"]`, `["easy", "medium"]`, `["easy", "hard"]`, `["medium", "hard"]`, hoặc `["easy", "medium", "hard"]` |
| `difficulty` | `string` | Tùy chọn (Tương thích ngược) | Mức độ khó đơn lẻ: `"easy"`, `"medium"`, `"hard"`, hoặc `"progressive"` (ngẫu nhiên từ Dễ $\to$ Khó, tự động chia đều cả 3 mức `["easy", "medium", "hard"]`) |
| `questionCount` | `int?` | Tùy chọn / Bắt buộc | **Chế độ [Per-Question]:** Tùy chọn (không bắt buộc truyền hoặc để `null`, cấp ngay Câu 1 khi khởi tạo và sinh viên lấy câu tiếp theo on-demand). <br>**Chế độ [Full-Session] hoặc khi chọn progressive:** Bắt buộc từ 3 đến 10 câu (do `MinMixedPracticeQuestions = 3` và `MaxMixedPracticeQuestions = 10` trong `system_configs` quy định) |
| `isFullSession` | `bool` | Tùy chọn | Mặc định `false`: `false` cho chế độ `[Per-Question On-Demand]` (luyện từng câu có follow-up khi điểm 4.0–8.0), `true` cho chế độ `[Full-Session Progressive]` (luyện trọn gói từ Dễ $\to$ Khó không follow-up) |
| `topic` | `string?` | Tùy chọn | Chủ đề hoặc từ khóa bài học muốn tập trung ôn luyện |
| `studentId` | `uuid` | Tùy chọn | ID tài khoản sinh viên (mặc định tự động lấy từ JWT Claims nếu để trống) |

- **Response 201 Created (hoặc 200 OK):**
```json
{
  "sessionId": "b4a3c2d1-9876-4abc-9def-0123456789ab",
  "transcriptBufferSeconds": 60,
  "questions": [
    {
      "questionId": "11111111-2222-3333-4444-555555555555",
      "content": "Giải thích nguyên lý Dependency Inversion Principle (DIP) trong SOLID và cho ví dụ áp dụng trong .NET 8.",
      "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
      "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
      "rubricCriteria": [
        "Định nghĩa chính xác DIP (High-level không phụ thuộc Low-level)",
        "Mô tả vai trò của Interface/Abstraction",
        "Ví dụ triển khai Dependency Injection trong C# / .NET 8"
      ]
    },
    {
      "questionId": "66666666-7777-8888-9999-000000000000",
      "content": "Phân biệt sự khác nhau giữa CQRS Command và CQRS Query.",
      "rubricCriteria": [
        "Mục đích Command làm thay đổi trạng thái (State change)",
        "Mục đích Query chỉ đọc dữ liệu (Read-only, AsNoTracking)",
        "Lợi ích tách biệt hai mô hình"
      ]
    }
  ]
}
```
- **Response 403 Forbidden (Chưa ghi danh vào lớp active của môn học):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/enrollment-required",
  "title": "Forbidden",
  "status": 403,
  "detail": "FORBIDDEN: Sinh viên phải đang ghi danh (enrolled) vào một lớp học phần đang hoạt động của môn học này mới được phép luyện tập."
}
```
- **Response 400 Bad Request:** Nếu kho đề không đủ câu hỏi cho các mức độ yêu cầu (kèm thông báo tiếng Việt rõ ràng) hoặc `questionCount` vi phạm ngưỡng cấu hình:
```json
{
  "type": "https://tools.ietf.org/html/rfc7231#section-6.5.1",
  "title": "Dữ liệu đầu vào không hợp lệ.",
  "status": 400,
  "detail": "Kho đề hiện tại chỉ có 2 câu hỏi mức Khó, không đủ để tạo phiên với 5 câu hỏi."
}
```

#### 2. Lấy thông tin chi tiết phiên luyện tập
- **Endpoint:** `GET /api/v1/practice/sessions/{sessionId}`
- **Quyền:** `student`, `lecturer`, `admin`
- **Mô tả:** Lấy thông tin chi tiết phiên luyện tập và danh sách câu trả lời đã nộp (kèm điểm số nếu đã chấm xong).
- **Response 200 OK:**
```json
{
  "sessionId": "b4a3c2d1-9876-4abc-9def-0123456789ab",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "studentName": "Lê Vũ Hoàng",
  "practiceMode": "per_question",
  "status": "in_progress",
  "transcriptBufferSeconds": 60,
  "startedAt": "2026-10-10T08:00:00Z",
  "endedAt": null,
  "questions": [
    {
      "questionId": "11111111-2222-3333-4444-555555555555",
      "content": "Giải thích nguyên lý Dependency Inversion Principle (DIP)...",
      "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
      "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
      "rubricCriteria": [
        "Định nghĩa chính xác DIP",
        "Mô tả vai trò Interface/Abstraction",
        "Ví dụ triển khai DI trong .NET 8"
      ]
    }
  ],
  "answers": [
    {
      "answerId": "77777777-0000-0000-0000-000000000001",
      "questionId": "11111111-2222-3333-4444-555555555555",
      "answerText": "Theo em Dependency Inversion phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp...",
      "isFollowUp": false,
      "parentAnswerId": null,
      "status": "graded",
      "submittedAt": "2026-10-10T08:00:05Z",
      "totalScore": 8.50,
      "feedback": "Bạn nắm vững lý thuyết DIP, đối chiếu chính xác giữa Domain và Infrastructure.",
      "confidenceScore": 0.94,
      "isSuspicious": false,
      "needsFollowUp": false,
      "followUpPrompt": null,
      "criteriaScores": [
        {
          "criterionId": "aaaaaaaa-0000-0000-0000-000000000001",
          "criterionName": "Định nghĩa và bản chất nguyên lý DIP",
          "score": 3.00,
          "comment": "Chính xác, định nghĩa chuẩn mực"
        },
        {
          "criterionId": "aaaaaaaa-0000-0000-0000-000000000002",
          "criterionName": "Áp dụng DIP vào Clean Architecture trong .NET",
          "score": 3.50,
          "comment": "Giải thích tốt, cần lưu ý thêm về DI Lifetime"
        },
        {
          "criterionId": "aaaaaaaa-0000-0000-0000-000000000003",
          "criterionName": "Lợi ích Unit Testing và Loose Coupling",
          "score": 2.00,
          "comment": "Đã nêu được mock nhưng chưa nhấn mạnh isolation"
        }
      ]
    }
  ]
}
```

#### 3. Lấy câu hỏi tiếp theo theo yêu cầu [Per-Question On-Demand]
- **Endpoint:** `POST /api/v1/practice/sessions/{sessionId}/next-question` (hoặc `POST /api/v1/practice/sessions/{sessionId}/next-question?studentId={GUID}`)
- **Quyền:** `student`
- **Request Headers:**
  * `Authorization: Bearer <JWT_ACCESS_TOKEN>`
- **Path Parameters:**
  * `sessionId` (*uuid*, bắt buộc): ID phiên luyện tập.
- **Query Parameters:**
  * `studentId` (*uuid*, tùy chọn): ID tài khoản sinh viên (mặc định tự lấy từ JWT Claims).
- **Request Body:** Không có (Empty Body).
- **Mô tả nghiệp vụ:**
  * Cấp câu hỏi tiếp theo cho sinh viên trong chế độ `[Per-Question]` theo nhu cầu (On-Demand).
  * **Thuật toán Anti-3-Consecutive Randomizer:** Kiểm tra 2 câu hỏi chính liền trước. Nếu cả 2 câu có cùng độ khó $D$ và sinh viên chọn từ 2 mức trở lên, loại trừ mức $D$ để bốc mức khác (đảm bảo tối đa 2 câu cùng mức trong 3 câu liên tiếp).
  * **Không lặp câu đã làm:** Loại trừ toàn bộ câu hỏi đã làm trong phiên (`Id NOT IN (...)`).
  * **Lazy Inactivity Timeout:** Kiểm tra nếu thời gian không tương tác vượt quá `SessionInactivityTimeoutMinutes` (5 phút), tự động kết thúc phiên (`status = "completed"`) và trả về mã lỗi HTTP 410 Gone.
  * Tự động cập nhật `last_activity_at = DateTime.UtcNow` khi bốc câu hỏi thành công.
- **Response 200 OK (Khi còn câu hỏi khả dụng):**
```json
{
  "hasMoreQuestions": true,
  "message": null,
  "question": {
    "id": "77777777-8888-9999-aaaa-bbbbbbbbbbbb",
    "content": "Giải thích cách hoạt động của Pattern Matching trong C# 12 và so sánh với switch-case truyền thống.",
    "difficulty": "medium",
    "questionOrder": 2,
    "imageUrl": null,
    "imageDescription": null,
    "rubricCriteria": [
      "Khái niệm Pattern Matching và các dạng pattern",
      "Tính an toàn kiểu dữ liệu so với switch-case",
      "Ví dụ minh họa code C#"
    ]
  }
}
```
- **Response 200 OK (Khi đã hoàn thành toàn bộ câu hỏi theo các mức đã chọn):**
```json
{
  "hasMoreQuestions": false,
  "message": "Đã hoàn thành toàn bộ câu hỏi khả dụng theo mức độ đã chọn.",
  "question": null
}
```
- **Response 410 Gone (Session Timed Out RFC 7807):**
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Session Timed Out",
  "status": 410,
  "detail": "Phiên luyện tập đã kết thúc tự động do không có tương tác trong hơn 5 phút."
}
```
- **Response 404 Not Found (Session Not Found RFC 7807):**
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Session Not Found",
  "status": 404,
  "detail": "Phiên luyện tập không tồn tại hoặc không thuộc về sinh viên này."
}
```
- **Response 400 Bad Request (Yêu cầu không hợp lệ RFC 7807):**
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Yêu cầu không hợp lệ",
  "status": 400,
  "detail": "Tính năng bốc câu hỏi theo yêu cầu chỉ áp dụng cho chế độ [Per-Question]."
}
```

#### 4. Nộp câu trả lời luyện tập (Phòng thủ 4 tầng, Chống nộp trùng & Hàng đợi Bounded Channel 1,000 slots)
- **Endpoint:** `POST /api/v1/practice/sessions/{sessionId}/answers`
- **Quyền:** `student`
- **Cơ chế & Ràng buộc toàn vẹn chống nộp trùng:**
  1. Ghi DB `PENDING` (`< 100ms`), đẩy vào `BoundedChannel` (1,000 slots), phản hồi ngay `202 Accepted`.
  2. **Khóa chống nộp trùng câu chính / câu phụ ở tầng CSDL:** Bảng `practice_answers` áp dụng **partial unique indexes** (mỗi câu chính `(session_id, question_id) WHERE is_follow_up = false` chỉ được nộp 1 lần duy nhất; mỗi lượt câu phụ gắn `parent_answer_id` duy nhất) kết hợp CHECK constraint **`ck_practice_answers_follow_up_parent`** (`is_follow_up = false AND parent_answer_id IS NULL` đối với câu chính; `is_follow_up = true AND parent_answer_id IS NOT NULL` đối với câu phụ). Nộp trùng lặp hoặc truyền sai quan hệ `isFollowUp`/`parentAnswerId` bị chặn ngay với **`HTTP 409 Conflict`** hoặc **`HTTP 422 Unprocessable Entity`** chuẩn RFC 7807.
- **Request Body:**
```json
{
  "questionId": "55555555-0000-0000-0000-000000000001",
  "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "answerText": "Theo em Dependency Inversion phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp...",
  "isFollowUp": false,
  "parentAnswerId": null
}
```
- **Response 202 Accepted:**
```json
{
  "answerId": "77777777-0000-0000-0000-000000000001"
}
```
- **Response 409 Conflict / 422 Unprocessable Entity:** Khi sinh viên gửi trùng câu chính/câu phụ đã nộp trong phiên hoặc vi phạm `ck_practice_answers_follow_up_parent`.
- **Response 410 Gone (Khi phiên bị timeout quá 5 phút không tương tác):**
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Session Timed Out",
  "status": 410,
  "detail": "Phiên luyện tập đã kết thúc tự động do không có tương tác trong hơn 5 phút."
}
```

#### 5. Nộp câu trả lời hàng loạt (Batch Submit cho Full-Session)
- **Endpoint:** `POST /api/v1/practice/sessions/{sessionId}/batch-answers` (Alias tương thích: `POST /api/v1/practice/sessions/{sessionId}/batch-submit`)
- **Quyền:** `student`
- **Mô tả:** Dùng cho chế độ `[Full-Session Progressive]` khi sinh viên hoàn thành các câu hỏi và bấm nộp trọn gói (tuyệt đối không có follow-up trong chế độ này; tuân thủ cùng ràng buộc partial unique index chống nộp trùng câu hỏi).
- **Request Body:**
```json
{
  "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "answers": [
    {
      "questionId": "55555555-0000-0000-0000-000000000001",
      "answerText": "Theo em Dependency Inversion..."
    },
    {
      "questionId": "55555555-0000-0000-0000-000000000002",
      "answerText": "Sự khác biệt giữa Command và Query..."
    }
  ]
}
```
- **Response 202 Accepted:** Không có response body (Empty body với status `202 Accepted`). Toàn bộ câu trả lời được đưa vào hàng đợi chấm điểm ngầm.
- **Response 410 Gone (Khi phiên bị timeout quá 5 phút không tương tác):**
```json
{
  "type": "https://tools.ietf.org/html/rfc7807",
  "title": "Session Timed Out",
  "status": 410,
  "detail": "Phiên luyện tập đã kết thúc tự động do không có tương tác trong hơn 5 phút."
}
```

#### 6. Hoàn tất phiên luyện tập (CompleteSession)
- **Endpoint:** `POST /api/v1/practice/sessions/{sessionId}/complete`
- **Quyền:** `student`
- **Mô tả:** Gọi khi sinh viên hoàn thành phiên luyện tập hoặc muốn kết thúc phiên để cập nhật trạng thái `status = "completed"` và ghi nhận `ended_at = DateTime.UtcNow`.
- **Request Headers:**
  * `Authorization: Bearer <JWT_ACCESS_TOKEN>`
- **Response 200 OK:**
```json
{
  "message": "Phiên luyện tập đã kết thúc thành công."
}
```

#### 7. Lấy danh sách lịch sử luyện tập (GetStudentHistory)
- **Endpoint:** `GET /api/v1/practice/student/history`
- **Quyền:** `student`
- **Query Params:**
  * `studentId`: (*uuid*, optional - nếu không truyền sẽ lấy từ JWT token của sinh viên đang đăng nhập).
- **Mô tả:** Lấy toàn bộ lịch sử các phiên luyện tập của sinh viên để hiển thị lên Tab Luyện Tập của trang Lịch sử (FE-02) trên Student Portal.
- **Response 200 OK:**
```json
[
  {
    "sessionId": "e2a3b4c5-6789-0123-4567-89abcdef0123",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "practiceMode": "per_question",
    "status": "completed",
    "startedAt": "2026-10-08T03:00:00Z",
    "endedAt": "2026-10-08T03:25:30Z",
    "totalQuestions": 5,
    "answeredQuestions": 6,
    "averageScore": 7.80
  }
]
```

#### 8. Tải lên âm thanh nhận diện Whisper STT (Upload Audio Stream)
- **Endpoint:** `POST /api/v1/storage/upload-audio`
- **Quyền:** `student`
- **Content-Type:** `multipart/form-data`
- **Mô tả:** Stream âm thanh nhận diện qua Whisper STT server-side để nhận diện và trả về văn bản bóc băng (`transcript`) cho màn hình đệm. MF-01 KHÔNG lưu audio vào Cloudflare R2 hay CSDL.
- **Response 200 OK:**
```json
{
  "transcript": "Theo em Dependency Inversion phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp...",
  "durationSeconds": 14.5
}
```

#### 9. Kết nối thời gian thực SignalR Hub
- **Hub URL:** `/hubs/practice`
- **Client Invokes:** `JoinSession(sessionId)`, `LeaveSession(sessionId)`
- **Sự kiện Realtime Backend phát về Client:**
  * 🎯 `ReceiveGradingResult`: Kích hoạt khi AI hoàn tất chấm điểm:
```json
{
  "answerId": "77777777-0000-0000-0000-000000000001",
  "questionId": "55555555-0000-0000-0000-000000000001",
  "answerText": "Theo em Dependency Inversion phát biểu rằng...",
  "isFollowUp": false,
  "parentAnswerId": null,
  "status": "graded",
  "submittedAt": "2026-10-10T08:00:05Z",
  "totalScore": 8.50,
  "feedback": "Bạn nắm vững lý thuyết DIP, đối chiếu chính xác giữa Domain và Infrastructure.",
  "confidenceScore": 0.94,
  "isSuspicious": false,
  "needsFollowUp": false,
  "followUpPrompt": null,
  "criteriaScores": [
    {
      "criterionId": "aaaaaaaa-0000-0000-0000-000000000001",
      "criterionName": "Định nghĩa và bản chất nguyên lý DIP",
      "score": 3.00,
      "comment": "Chính xác, định nghĩa chuẩn mực"
    },
    {
      "criterionId": "aaaaaaaa-0000-0000-0000-000000000002",
      "criterionName": "Áp dụng DIP vào Clean Architecture trong .NET",
      "score": 3.50,
      "comment": "Giải thích tốt, cần lưu ý thêm về DI Lifetime"
    },
    {
      "criterionId": "aaaaaaaa-0000-0000-0000-000000000003",
      "criterionName": "Lợi ích Unit Testing và Loose Coupling",
      "score": 2.00,
      "comment": "Đã nêu được mock nhưng chưa nhấn mạnh isolation"
    }
  ]
}
```
  * ⚠️ `ReceiveGradingError`: `(Guid answerId, string error)` - Phát thông báo khi tác vụ chấm điểm nền gặp lỗi xử lý.

---

### 5.6. Thi Thử Bấm Giờ (Mock Exam & Voice-First) — MF-02
*(Phân hệ CSDL: `courses`, `exam_structures`, `practice_questions`, `mock_exam_quotas`, `mock_exam_sessions`, `mock_exam_answers`, `ai_evaluations`, `ai_evaluation_details` — **Zero-R2**)*  
*(Xem chi tiết hướng dẫn tạm dừng & khôi phục phiên Frontend React 19 tại Mục 6.7 bên dưới)*

#### 1. Tra cứu hạn ngạch thi thử trong ngày (Dynamic Daily Quota GMT+7 & Enrollment Gate `403`)
- **Endpoint:** `GET /api/v1/mock-exams/quota?courseId={courseId}`
- **Quyền:** `student` (bắt buộc đã `enrolled` lớp active của môn active $\to$ nếu chưa ghi danh trả **`HTTP 403 Forbidden`**), `lecturer`, `department_head`, `admin`
- **Mô tả:** Kiểm tra số lượt thi thử sinh viên đã dùng và còn lại trong ngày hôm nay (tính chính xác theo múi giờ Việt Nam **GMT+7**) đối với môn học `courseId`. Hạn ngạch tối đa mỗi ngày (`max_mock_exams_per_day`) do Admin cấu hình động trên từng môn học (không đóng cứng $K = 3$).
- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "studentId": "3fa85f64-5717-4562-b3fc-2c963f66afa6",
  "quotaDate": "2026-10-14",
  "usedCount": 1,
  "remainingCount": 2,
  "maxDailyQuota": 3,
  "canStartExam": true
}
```

#### 2. Khởi tạo ca thi thử (Bốc đề từ `practice_questions` theo `ExamStructure` active của Trưởng BM)
- **Endpoint:** `POST /api/v1/mock-exams/sessions`
- **Quyền:** `student` (bắt buộc đã `enrolled` lớp active của môn active)
- **Ràng buộc nghiệp vụ bất biến:**
  1. **Enrollment Gate (`HTTP 403 Forbidden`):** Sinh viên chưa ghi danh vào lớp active của môn active bị từ chối ngay (`StudentCourseAccess`).
  2. **Bắt buộc `ExamStructure` active & Ma trận Bloom do Trưởng Bộ Môn cấu hình (`HTTP 409 Conflict`):** Hệ thống bốc câu hỏi tự động bám theo cấu trúc đề thi và tỷ lệ nhận thức Bloom trong `ExamStructure` đang active của môn học do `department_head` thiết lập (**sinh viên KHÔNG tự chọn mức độ khó trên giao diện MF-02**, chỉ chọn môn học và tùy chọn `hasFollowUp`; đồng thời tuyệt đối KHÔNG tự động khởi tạo cấu trúc đề bằng quyền `student`). Nếu môn học chưa có `ExamStructure` active, trả ngay **`HTTP 409 Conflict`** chuẩn RFC 7807.
  3. **Quota Guard (`HTTP 429 Too Many Requests`):** Kiểm tra và trừ 1 lượt hạn ngạch `max_mock_exams_per_day` theo ngày GMT+7.
  4. **Cô lập 100% kho đề & Follow-up bù điểm:** Bốc đề ngẫu nhiên chỉ từ kho **`practice_questions`** (`APPROVED` + `is_active`, tuyệt đối cô lập khỏi `exam_questions`). Khi sinh viên chọn `hasFollowUp: true`, câu hỏi phụ được sinh theo ngữ cảnh câu trả lời chính (không giới hạn khoảng 4.0–8.0) và bù điểm theo công thức **`ComputeEffectiveQuestionScore`**.
- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "hasFollowUp": true
}
```
- **Response 200 OK:**
```json
{
  "sessionId": "88888888-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "hasFollowUp": true,
  "durationMinutes": 45,
  "startedAt": "2026-10-14T14:00:00Z",
  "expiresAt": "2026-10-14T14:45:00Z",
  "usedQuota": 2,
  "remainingQuota": 1,
  "maxDailyQuota": 3,
  "questions": [
    {
      "id": "99999999-0000-0000-0000-000000000001",
      "orderIndex": 1,
      "title": "Phân tích nguyên lý DIP trong Clean Architecture",
      "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
      "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
      "content": "Hãy phân tích trách nhiệm và quy tắc phụ thuộc của 4 phân tầng trong Clean Architecture.",
      "bloomLevel": "Analyze",
      "difficulty": "medium",
      "rubricCriteria": [
        { "name": "Hiểu rõ 4 phân tầng", "maxScore": 5.0 },
        { "name": "Quy tắc phụ thuộc một chiều", "maxScore": 5.0 }
      ]
    }
  ]
}
```
- **Response 403 Forbidden:** Sinh viên chưa `enrolled` lớp active của môn học.
- **Response 409 Conflict (Môn học chưa có `ExamStructure` active do Trưởng BM ban hành):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/missing-exam-structure",
  "title": "Conflict",
  "status": 409,
  "detail": "CONFLICT: Môn học này chưa được Trưởng Bộ Môn cấu hình khung đề thi (ExamStructure) đang hoạt động."
}
```
- **Response 429 Too Many Requests (Khi vượt quá hạn ngạch thi thử trong ngày GMT+7):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/quota-exceeded",
  "title": "Too Many Requests",
  "status": 429,
  "detail": "Bạn đã sử dụng hết hạn ngạch thi thử trong ngày (3/3 lượt) cho môn học này."
}
```

#### 3. Nộp câu trả lời Voice-First qua Micro (Stream Whisper STT — Zero-R2)
- **Endpoint:** `POST /api/v1/mock-exams/sessions/{id}/answers`
- **Quyền:** `student`
- **Content-Type:** `multipart/form-data`
- **Form Data Fields:**
  - `QuestionId` (`Guid`, bắt buộc): Mã câu hỏi trong đề thi.
  - `AnswerId` (`Guid?`, tùy chọn): Mã bản ghi câu trả lời/câu phụ tương ứng (nếu nộp lượt follow-up).
  - `File` (`IFormFile`, bắt buộc nếu không truyền `Transcript`): File âm thanh `.webm`, `.mp3`, `.wav`, `.ogg` (tối đa 25MB).
  - `TimeTakenSeconds` (`int`, bắt buộc): Thời gian trả lời câu hỏi (giây).
  - `Transcript` (`string`, tùy chọn): Bản văn bản hiệu đính.
- **Quy tắc bất biến:** Stream trực tiếp vào Whisper STT trong RAM, **tuyệt đối KHÔNG lưu file audio lên Cloudflare R2**, chỉ lưu transcript vào `mock_exam_answers` (`audio_url = null`). Nếu quá hạn đồng hồ server-authoritative (`ExpiresAt + 10s`), trả về `HTTP 410 Gone`.
- **Response 200 OK:**
```json
{
  "answerId": "123e4567-e89b-12d3-a456-426614174000",
  "questionId": "99999999-0000-0000-0000-000000000001",
  "transcript": "Clean Architecture có 4 tầng chính: Domain chứa entities, Application điều phối use case...",
  "status": "answered",
  "answeredAt": "2026-10-14T14:15:30Z"
}
```

#### 4. Nộp bài thi thử chính thức & Nhận Instant Feedback Scorecard (Bù điểm `ComputeEffectiveQuestionScore`)
- **Endpoint:** `POST /api/v1/mock-exams/sessions/{id}/submit`
- **Quyền:** `student`
- **Quy tắc:** Kiểm tra đồng hồ Server-Authoritative (`DateTime.UtcNow <= ExpiresAt + 10s`, đã tính bù khoảng tạm dừng `paused_at` nếu có). Khi hết giờ tự động nộp, các câu chưa làm để trống không chấm. Chấm đồng thời qua Gemini 1.5 Flash theo Barem Rubric 10.0đ CLO; đối với các câu có trả lời Follow-up, điểm hiệu dụng của câu hỏi được tổng hợp theo công thức bù điểm **`ComputeEffectiveQuestionScore`** ($\ge$ điểm câu chính, tối đa `10.00`đ) và trả về Instant Scorecard theo CLO.
- **Response 200 OK:**
```json
{
  "sessionId": "88888888-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "totalScore": 8.75,
  "classification": "Giỏi",
  "totalQuestions": 5,
  "answeredQuestions": 5,
  "durationMinutes": 45,
  "isOverdue": false,
  "startedAt": "2026-10-14T14:00:00Z",
  "submittedAt": "2026-10-14T14:28:30Z",
  "questions": [
    {
      "questionId": "99999999-0000-0000-0000-000000000001",
      "orderIndex": 1,
      "title": "Phân tích nguyên lý DIP trong Clean Architecture",
      "imageUrl": "/uploads/questions/202610/a1b2c3d4e5f6478980123456789abcde.png",
      "imageDescription": "Sơ đồ 4 vòng tròn đồng tâm Clean Architecture.",
      "content": "Hãy phân tích trách nhiệm và quy tắc phụ thuộc của 4 phân tầng trong Clean Architecture.",
      "bloomLevel": "Analyze",
      "difficulty": "medium",
      "transcript": "Clean Architecture có 4 tầng chính...",
      "score": 8.75,
      "feedback": "Nắm vững nguyên lý Dependency Inversion, liên hệ chính xác với tầng Infrastructure.",
      "confidenceScore": 0.96,
      "criteriaScores": [
        {
          "criterionId": "912ec803-b7b4-4b55-8855-467f5fe00111",
          "criterionName": "Hiểu rõ 4 phân tầng",
          "bloomLevel": "Understand",
          "maxScore": 5.0,
          "score": 4.5,
          "comment": "Liệt kê chính xác trách nhiệm của cả 4 tầng."
        },
        {
          "criterionId": "912ec803-b7b4-4b55-8855-467f5fe00222",
          "criterionName": "Quy tắc phụ thuộc một chiều",
          "bloomLevel": "Apply",
          "maxScore": 5.0,
          "score": 4.25,
          "comment": "Nêu đúng Dependency Rule hướng tâm."
        }
      ]
    }
  ]
}
```

#### 5. Tra cứu danh sách lịch sử thi thử (Student Portal — FE-02)
- **Endpoint:** `GET /api/v1/mock-exams/history?courseId={guid}&pageIndex=1&pageSize=10`
- **Quyền:** `student`
- **Query Params:** `courseId` (UUID, optional), `pageIndex` (default 1), `pageSize` (default 10), `status` (optional)
- **Response 200 OK:**
```json
{
  "items": [
    {
      "sessionId": "88888888-0000-0000-0000-000000000001",
      "courseId": "22222222-0000-0000-0000-000000000001",
      "courseCode": "PRN231",
      "courseName": "Building Cross-Platform Applications with .NET",
      "startedAt": "2026-10-14T14:00:00Z",
      "durationMinutes": 45,
      "totalScore": 8.75,
      "status": "graded",
      "answeredQuestions": 5,
      "totalQuestions": 5
    }
  ],
  "pageIndex": 1,
  "pageSize": 10,
  "totalCount": 1,
  "totalPages": 1
}
```

#### 6. Xem lại chi tiết bài thi thử & Scorecard trong quá khứ
- **Endpoint:** `GET /api/v1/mock-exams/history/{sessionId}`
- **Quyền:** `student`, `lecturer`, `department_head`, `admin`
- **Mô tả:** Trả về toàn bộ đề thi, transcript câu trả lời và Scorecard nhận xét chi tiết của AI cho bài thi thử `sessionId` (cấu trúc JSON giống hệt `MockExamScorecardDto` ở mục 4).

#### 7. Tạm dừng & Tiếp tục đồng hồ ca thi thử Server-Authoritative (`pause` & `resume` qua `paused_at`)

##### 7a. Tạm dừng đồng hồ ca thi thử (`POST /api/v1/mock-exams/sessions/{id}/pause`)
- **Endpoint:** `POST /api/v1/mock-exams/sessions/{id}/pause`
- **Quyền:** `student` (chính chủ phiên thi đang `in_progress`)
- **Mô tả:** Ghi nhận mốc thời gian tạm dừng vào cột **`mock_exam_sessions.paused_at`** theo đồng hồ server-authoritative để đóng băng thời gian làm bài còn lại. Nếu phiên đã nộp, đã hết giờ hoặc không ở trạng thái hợp lệ, trả về `HTTP 409 Conflict` chuẩn RFC 7807.
- **Response 200 OK:**
```json
{
  "remainingSeconds": 1820
}
```

##### 7b. Tiếp tục / Khôi phục ca thi thử dở dang (`POST /api/v1/mock-exams/sessions/{id}/resume`)
- **Endpoint:** `POST /api/v1/mock-exams/sessions/{id}/resume`
- **Quyền:** `student` (chính chủ phiên thi)
- **Mô tả:** Khôi phục phiên thi thử đang `in_progress` (hoặc vừa tạm dừng qua `paused_at`, hoặc sau khi F5 / mất kết nối mạng) mà không tạo ca thi mới và không bị trừ thêm hạn ngạch `max_mock_exams_per_day`. Nếu `paused_at != null`, Server tự động cộng bù khoảng thời gian đã tạm dừng vào `expires_at`, đặt lại `paused_at = null` và trả về `remainingSeconds` chính xác tuyệt đối theo đồng hồ Server-Authoritative.
- **Response 200 OK:**
```json
{
  "sessionId": "88888888-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "durationMinutes": 45,
  "totalQuestions": 5,
  "startedAt": "2026-10-14T14:00:00Z",
  "expiresAt": "2026-10-14T14:48:15Z",
  "remainingSeconds": 1820,
  "status": "in_progress",
  "currentQuestionIndex": 2,
  "hasFollowUp": true,
  "questions": [
    {
      "questionId": "99999999-0000-0000-0000-000000000001",
      "content": "Phân tích nguyên lý Clean Architecture và Dependency Rule.",
      "bloomLevel": "Analyze",
      "orderIndex": 1,
      "isAnswered": true,
      "transcript": "Clean Architecture gồm 4 tầng, dependencies hướng tâm...",
      "timeTakenSeconds": 120
    },
    {
      "questionId": "99999999-0000-0000-0000-000000000002",
      "content": "So sánh Scoped vs Singleton trong .NET Core DI.",
      "bloomLevel": "Understand",
      "orderIndex": 2,
      "isAnswered": false,
      "transcript": null,
      "timeTakenSeconds": 0
    }
  ]
}
```

---

### 5.7. Thi Thật BYOD Desktop Kiosk, EO 5 Bước & Hợp Đồng `MF-04 v3 + v4.1`
*(Phân hệ CSDL: `course_question_types`, `exam_structures`, `exam_structure_sections`, `exam_structure_slots`, `exam_authoring_assignments`, `exam_sets`, `exam_set_questions`, `official_exam_session_sets`, `official_exam_candidates`, `official_exam_sessions`, `real_exam_session_shifts`, `student_exam_tickets`, `ticket_section_states`, `ticket_slot_states`, `exam_question_items`, `exam_question_submissions`, `exam_anti_cheat_logs`)*  

> [!IMPORTANT]
> **HỢP ĐỒNG CHÍNH THỨC CHO `MF-03` / `MF-04` (`v3` + `v4.1` — ƯU TIÊN ĐỌC TRƯỚC KHI TÍCH HỢP):**
> Mọi endpoint mới, JSON Request/Response (`camelCase`) và mã lỗi RFC 7807 của thiết kế **MF-04 Redesign (`v3`)** và **MF-04 Đa Ngành (`v4.1`)** được khóa cứng tại 2 tài liệu Handoff chuẩn dưới đây (tương thích ngược 100%, 0% breaking change với các route nền tảng bên dưới):
> 1. [**`MF04_API_CONTRACT_V4_1.md`**](./MF04_API_CONTRACT_V4_1.md) (**`v1.1`** — `50` bảng 3NF): `CourseQuestionTypesController`, `OfficialBlueprintsController` 2 tầng `Section → Slot` (`v1 → v2`), `ExamSetBankController`, `ExamPreparationsController` (EO 5 bước + Strict Gate Q7 `422 SHIFTS_REQUIRED_BEFORE_PREPARATION`, đã gỡ cấu hình VoiceOnly/Buffer/Follow-up khỏi màn EO), `POST .../sections/{sectionId}/complete` và Hậu kiểm quy đổi trọng số `maxPoints`.
> 2. [**`MF04_API_CONTRACT_V4_1.md`**](./MF04_API_CONTRACT_V4_1.md) (**`v2.0`** — `52` bảng 3NF, 100% additive): **7 `QuestionArchetype`**, `POST /api/v1/questions/upload-audio` & `GET /api/v1/questions/{id}/audio-preview-url` (R2 Private — **KHÔNG public `audio_url`**), `exam_question_items`, **Đồng hồ 2 tầng** (`Section` đồng hồ cứng `carry-over = 0`; `Slot` tùy chọn strict + `allow_slot_carry_over` nội bộ Section, ân hạn `5s`), `POST .../slots/{slotId}/complete`, `POST .../slots/{slotId}/consume-audio-play` (`409 AUDIO_PLAY_LIMIT_EXCEEDED`), `PUT .../writing-draft` (`409 STALE_DRAFT_VERSION`), `POST .../media-urls`, và `submittedQuestionItemIds[]`.
> - **Desktop Kiosk BYOD (`oral-exam-desktop-kiosk` — Windows 10/11 x64, Electron 45 + `Oes.WindowsAgent`, Contract `v2.0`):** Khóa vé theo thiết bị (**3 headers: `X-Device-Id`, `X-Kiosk-Session-Token`, `X-Kiosk-Version`**; bỏ bắt buộc khớp `ip_address` — `ip_address` chỉ ghi kiểm toán; đổi máy qua `POST /api/v1/official-exams/tickets/{ticketId}/unlock-device` + Fast-Forward 2 tầng `Section → Slot`; Heartbeat 15–30s qua `POST .../heartbeat`; 12 `AntiCheatEventType`; Pre-Cache Audio R2 Private `AES-256-GCM` tại Lobby). Trang Web `OfficialExamPage.tsx` đóng vai trò **Web Kiosk Prototype/Fallback**.
> - **Bổ sung Hardening & CRUD vận hành (`OfficialExamsController` & `ShiftMutationGuard`):**
>   - **CRUD Kỳ thi & Vé thi:** `PUT|DELETE /api/v1/official-exams/sessions/{id}`, `POST /api/v1/official-exams/tickets` (chấp nhận `studentId` **hoặc** `studentCode`), `DELETE /api/v1/official-exams/tickets/{ticketId}`, mẫu import phòng thi `GET /api/v1/official-exams/tickets/import/template?format=xlsx|csv` (3 cột `studentCode, seatNumber, ipAddress`).
>   - **Evidence Panel đa câu & Refresh Audio R2:** `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence` và `GET /api/v1/appeals/{appealId}/evidence` trả đầy đủ `mainSubmissions[]` (`audioHashSha256`, `transcriptWhisper`, `timestampsWhisper`, `criterionDetails[]`, `writtenAnswerText`, `questionItem*`), kết hợp `GET /api/v1/official-exams/tickets/{ticketId}/audio-playback-url?submissionId=...` làm mới Presigned GET URL 15 phút.
>   - **Xử lý vé auto-lock `WINDOW_BLUR > 3` & Bảo mật công bố điểm:** Vé bị tự khóa chống gian lận (`Status = LOCKED`, `IsLocked = false`, `GradesPublishedAt = null`) cho phép Giám khảo/TBM `override-score` hoặc Khảo thí `suspend` 0đ để không chặn `publish-grades`; điểm chỉ lộ cho `student` khi `Status == PUBLISHED` hoặc `(Status == LOCKED && GradesPublishedAt != null)`.
>   - **Cập nhật / Xóa Ca thi (`PUT|DELETE /api/v1/official-exams/shifts/{id}` & `/api/v1/in-class-shifts/{id}` — `204 No Content`):** `PUT` thay thế toàn bộ cấu hình (không có ngữ nghĩa PATCH; giữ nguyên `maxSeats` nếu bỏ qua); chặn bằng **12 mã `HTTP 409 ShiftMutationErrors`** đã liệt kê tại Mục 3.

#### 0. Quy trình Nền tảng Khảo thí `FE`/`RE` & Phân bổ Cân bằng Ca Cuối (Đã tích hợp & nâng cấp theo `MF04_API_CONTRACT_V4_1.md`)

> [!NOTE]
> **Quy chuẩn Nghiệp vụ Khảo thí ĐH FPT (`MF-04` — Tách biệt đợt `FE` và `RE`, nguồn sĩ số từ DSSV Import):**
> 1. **Bước 1 (Tạo Kỳ thi & Chọn các Môn thi trong kỳ):** Khảo thí tạo Kỳ thi thuộc `semesterId`, xem danh sách môn mở trong kỳ và chọn các môn tổ chức thi. Mỗi môn trong kỳ có **2 đợt độc lập: `FE` (thi lần 1) và `RE` (thi lại)** (`examAttemptType: "FE" | "RE"` trên `OfficialExamSession`).
> 2. **Bước 2 (Vào từng Môn → Chọn `FE`/`RE` & Import DSSV Excel/CSV):** Khảo thí import danh sách `MSSV` đủ điều kiện dự thi cho đúng đợt `FE` hoặc `RE` đó (đã trừ sinh viên cấm thi ở `FE` hoặc lọc đúng SV thi lại ở `RE`; file **không cần số ghế hay IP**). Hệ thống kiểm tra tài khoản `student` hợp lệ, chống trùng và lưu vào `official_exam_candidates`.
> 3. **Bước 3 (Ước tính Số phòng từ DSSV đã Import):** Dựa trên đúng tổng số thí sinh hợp lệ $S$ vừa import cho đợt `(Course, FE/RE)` trong `official_exam_candidates`, hệ thống đề xuất tổng số phòng thi chuẩn $N = \lceil S / 24 \rceil$ (**tối đa `24` sinh viên / 1 phòng thi chuẩn**, khớp `OfficialExamRules.DefaultShiftCapacity = 24`).
> 4. **Bước 4 (Tạo Ca thi & Sinh hàng loạt $K$ Phòng trong Ca — `Strict Gate Q7`):** Khảo thí tạo ca thi theo khung giờ (`startTime` – `endTime`) và nhập số lượng phòng $K$ mở trong ca đó; giao diện hiển thị $K$ dòng nhập mã phòng (`roomLab`, gán `proctorUserId`, `examinerUserId`, `maxSeats` mặc định `24` và $\le 24$), Backend tạo nguyên tử $K$ bản ghi `RealExamSessionShift` dùng chung khung giờ ca (bắt buộc tạo ít nhất 1 ca trước khi bước sang chuẩn bị đề, vi phạm trả `HTTP 422 SHIFTS_REQUIRED_BEFORE_PREPARATION`).
> 5. **Bước 5 (Random Sinh viên đã Import vào Phòng & Cân bằng Sĩ số Ca Cuối):** Hệ thống xáo trộn ngẫu nhiên (`CSPRNG`) toàn bộ danh sách sinh viên trong `official_exam_candidates` chưa có vé của `sessionId`, lấp đầy các ca đầu tối đa `24` SV/phòng và **tự động chia đều cân bằng lượng sinh viên còn lại $R$ cho toàn bộ $K_{\text{last}}$ phòng của ca cuối cùng** (`base = R / K_last`, `R % K_last` phòng đầu nhận `base + 1`, các phòng còn lại nhận `base`, chênh lệch $\le 1$ SV/phòng), tự cấp `SeatNumber` `1..24` và phát bộ đề `HANDED_OVER` từ `official_exam_session_sets` không trùng trong từng phòng (`uq_tickets_shift_session_set`).
> 6. **Bước 6 (Độc lập `FE` vs `RE`):** Mỗi đợt `FE` và `RE` có bộ ca thi, điểm, công bố điểm (One-Way Lock), xuất Excel/PDF và phúc khảo 5 bước độc lập nhau.

##### 0.2b. Import Danh sách Thí sinh dự thi cấp Môn theo Lần thi `FE`/`RE` (Đã đồng bộ BE `v3` — Chi tiết tại [`MF04_API_CONTRACT_V4_1.md`](./MF04_API_CONTRACT_V4_1.md))
- **Endpoints đề xuất:**
  - `POST /api/v1/official-exams/sessions/{sessionId}/candidates/import/preview` — Upload file Excel/CSV (chỉ yêu cầu cột `studentCode` / `MSSV`, tùy chọn `fullName`, `classCode`; **không yêu cầu `seatNumber` hay `ipAddress`**). Trả về số dòng hợp lệ, danh sách lỗi (MSSV không tồn tại, trùng MSSV trong file/đã import) và `recommendedTotalRooms = ceil(validCount / 24)`.
  - `POST /api/v1/official-exams/sessions/{sessionId}/candidates/import/commit` — Ghi nguyên tử danh sách thí sinh hợp lệ vào `official_exam_candidates` cho phiên `(Course, FE/RE)` đó (hỗ trợ chế độ bổ sung hoặc thay thế toàn bộ trước khi mở phòng/phát vé).
  - `GET /api/v1/official-exams/sessions/{sessionId}/candidates` — Xem danh sách thí sinh đã import của đợt `FE`/`RE` kèm trạng thái đã xếp phòng hay chưa.
- **Quyền:** `examination_officer`.

##### 0.1. Lấy danh sách Môn mở trong Học kỳ kèm Sĩ số Ghi danh & Đề xuất Số phòng (`GET /api/v1/official-exams/semesters/{semesterId}/eligible-courses`)
- **Endpoint:** `GET /api/v1/official-exams/semesters/{semesterId}/eligible-courses`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Liệt kê toàn bộ các môn học mở trong học kỳ `semesterId` (`course_offerings.is_enabled == true` hoặc `courses.semester_id == semesterId && courses.is_active == true`), thống kê số lớp active, tổng số sinh viên duy nhất đang `enrolled` hợp lệ ($S$), số phòng thi đề xuất $\lceil S / 24 \rceil$, trạng thái cấu trúc đề active / số bộ đề `HANDED_OVER` và thông tin `OfficialExamSession` nếu môn đó đã được tạo kỳ thi trong học kỳ.
- **Response 200 OK (`IReadOnlyList<SemesterEligibleExamCourseDto>`):**
```json
[
  {
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "DBI202",
    "courseName": "Introduction to Databases",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "semesterCode": "FA26",
    "activeClassCount": 4,
    "eligibleStudentCount": 122,
    "maxStudentsPerRoom": 24,
    "recommendedRoomCount": 6,
    "activeExamStructureId": "44444444-0000-0000-0000-000000000001",
    "activeExamStructureName": "Cấu trúc Đề thi Vấn đáp Cuối kỳ DBI202 (FA26)",
    "handedOverExamSetCount": 24,
    "hasFollowUp": true,
    "maxFollowUpQuestions": 2,
    "existingSessionId": null,
    "existingSessionTitle": null,
    "existingSessionStatus": null
  }
]
```

##### 0.2. Khởi tạo Hàng loạt Kỳ thi cho các Môn được chọn trong Học kỳ (`POST /api/v1/official-exams/semesters/{semesterId}/sessions/batch`)
- **Endpoint:** `POST /api/v1/official-exams/semesters/{semesterId}/sessions/batch`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Khảo thí chọn 1 hoặc nhiều môn học trong học kỳ `semesterId` để tạo các bản ghi `OfficialExamSession` trong một ACID Transaction. Hệ thống tự động kế thừa `examStructureId` active cùng cấu hình `hasFollowUp` & `maxFollowUpQuestions` của môn học do Trưởng Bộ Môn thiết lập (Khảo thí không truyền và không được ghi đè Follow-up). Nếu môn học đã có `OfficialExamSession` đang mở trong kỳ, trả `409 Conflict` (hoặc bỏ qua an toàn khi `skipExisting = true`).
- **Request Body (`BatchCreateOfficialExamSessionsRequest`):**
```json
{
  "examDate": "2026-12-15",
  "examInputMode": "VoiceWithTranscriptEdit",
  "transcriptBufferSeconds": 60,
  "skipExisting": false,
  "courses": [
    {
      "courseId": "22222222-0000-0000-0000-000000000001",
      "title": "Kỳ thi Vấn đáp Cuối kỳ FA26 - DBI202"
    },
    {
      "courseId": "22222222-0000-0000-0000-000000000002",
      "title": "Kỳ thi Vấn đáp Cuối kỳ FA26 - CSD201"
    }
  ]
}
```
- **Response 201 Created (`BatchCreateOfficialExamSessionsResponse`):** Trả về `{ "semesterId", "createdCount", "sessions": [ /* OfficialExamSessionResponse */ ] }`.

##### 0.3. Ước tính Sĩ số Sinh viên & Đề xuất Số phòng thi cho Kỳ thi Môn học (`GET /api/v1/official-exams/sessions/{sessionId}/enrollment-estimate`)
- **Endpoint:** `GET /api/v1/official-exams/sessions/{sessionId}/enrollment-estimate`
- **Quyền:** `examination_officer`, `department_head`, `admin`
- **Mô tả:** Khi Khảo thí mở chi tiết kỳ thi của một môn để chia ca/phòng, API tính toán chính xác tập sinh viên `enrolled` hợp lệ của môn trong học kỳ, khấu trừ số sinh viên đã được cấp vé `StudentExamTicket` trong `sessionId` (trên tất cả các ca thuộc kỳ thi đó) và trả về đề xuất số phòng cần tạo theo định mức trần **24 sinh viên / phòng**.
- **Response 200 OK (`OfficialExamEnrollmentEstimateDto`):**
```json
{
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "DBI202",
  "courseName": "Introduction to Databases",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "semesterCode": "FA26",
  "eligibleStudentCount": 122,
  "allocatedStudentCount": 0,
  "unallocatedStudentCount": 122,
  "maxStudentsPerRoom": 24,
  "recommendedTotalRooms": 6,
  "recommendedAdditionalRooms": 6,
  "currentShiftRoomCount": 0,
  "currentTotalCapacity": 0,
  "currentAvailableSeats": 0,
  "handedOverExamSetCount": 24
}
```

##### 0.4. Tạo Ca thi & Sinh Hàng loạt $K$ Phòng thi trong Ca (`POST /api/v1/official-exams/sessions/{sessionId}/shifts/batch`)
- **Endpoint:** `POST /api/v1/official-exams/sessions/{sessionId}/shifts/batch`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Khảo thí nhập tên ca thi (`shiftGroupName`, ví dụ `"Ca 1 - Sáng"`), khung giờ (`startTime`, `endTime`) và số lượng phòng thi $K$ mở trong ca đó; giao diện render $K$ ô nhập phòng máy (`rooms` có độ dài $K \ge 1$). Backend kiểm tra `endTime > startTime`, kiểm tra `1 <= maxSeats <= 24` (mặc định `24`), chặn trùng tên `roomLab` trong cùng request và chặn đụng lịch phòng `roomLab` / Giám thị `proctorUserId` / Giám khảo `examinerUserId` với các ca thi active khác có giao thoa thời gian (`409 Conflict`), sau đó tạo nguyên tử $K$ bản ghi `RealExamSessionShift` (`shiftName = "{shiftGroupName} - {roomLab}"`) trong 1 ACID Transaction.
- **Request Body (`BatchOpenExamShiftsRequest`):**
```json
{
  "shiftGroupName": "Ca 1 - Sáng (07:30 - 09:30)",
  "startTime": "2026-12-15T00:30:00Z",
  "endTime": "2026-12-15T02:30:00Z",
  "rooms": [
    {
      "roomLab": "LAB-301",
      "maxSeats": 24,
      "proctorUserId": "55555555-0000-0000-0000-000000000005",
      "examinerUserId": "33333333-0000-0000-0000-000000000002"
    },
    {
      "roomLab": "LAB-302",
      "maxSeats": 24,
      "proctorUserId": null,
      "examinerUserId": null
    },
    {
      "roomLab": "LAB-303",
      "maxSeats": 24,
      "proctorUserId": null,
      "examinerUserId": null
    }
  ]
}
```
- **Response 201 Created (`BatchOpenExamShiftsResponse`):** Trả về `{ "sessionId", "shiftGroupName", "createdRoomCount": 3, "totalCapacityCreated": 72, "shifts": [ /* ExamShiftResponse */ ] }`.

##### 0.5. Phân bổ Ngẫu nhiên Sinh viên vào các Phòng & Cân bằng Sĩ số Ca Cuối (`POST /api/v1/official-exams/sessions/{sessionId}/auto-allocate-students`)
- **Endpoint:** `POST /api/v1/official-exams/sessions/{sessionId}/auto-allocate-students`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả & Thuật toán bất biến:**
  1. Khóa tương tranh theo phiên thi bằng PostgreSQL transaction-scoped advisory lock (`oes:official-session-alloc:{sessionId:N}`).
  2. Truy vấn toàn bộ sinh viên `enrolled` hợp lệ của môn trong kỳ chưa có `StudentExamTicket` thuộc bất kỳ ca nào của `sessionId` ($U$). Nếu $|U| == 0$, trả `422 Unprocessable Entity`.
  3. Lấy danh sách các phòng thi đích (`status == "scheduled"`, `isExamPublished == false`, lọc theo `shiftIds` nếu truyền) và gom nhóm theo khung giờ ca `(startTime, endTime)` tăng dần thành các ca $G_1, G_2, \dots, G_M$. Sức chứa trống mỗi phòng là $c_{g,j} = \min(24, \text{maxSeats}) - \text{existingTicketCount}$. Nếu tổng ghế trống $< |U|$, trả **`422 Unprocessable Entity`** nêu rõ số ghế thiếu và số phòng cần mở thêm ($\lceil \text{missingSeats} / 24 \rceil$), tuyệt đối không phân bổ một phần.
  4. Xáo trộn ngẫu nhiên đồng đều danh sách $U$ sinh viên bằng bộ sinh số ngẫu nhiên mật mã học (`RandomNumberGenerator.GetInt32`).
  5. Duyệt tuần tự từng ca $G_1 \dots G_M$ với số sinh viên còn lại $R$ (khởi đầu $R = |U|$):
     - **Các ca trước ca cuối ($R > \sum_{j=1}^{K_g} c_{g,j}$):** Lấp đầy toàn bộ các phòng trong ca $G_g$ tới tối đa `24` SV/phòng ($c_{g,j}$).
     - **Ca cuối cùng nhận sinh viên ($R \le \sum_{j=1}^{K_g} c_{g,j}$):** Phân bổ cân bằng $R$ sinh viên vào toàn bộ $K_g$ phòng của ca đó theo nguyên lý *Water-Filling / Quotient-Remainder* (`base = R / K_g`, `R % K_g` phòng đầu nhận `base + 1`, các phòng còn lại nhận `base` — ví dụ còn `50` SV cho `3` phòng ở ca cuối sẽ chia thành **`17, 17, 16`** thay vì `24, 24, 2`), bảo đảm độ chênh lệch sĩ số giữa các phòng trong ca cuối **$\le 1$ sinh viên** và không vượt quá `24`.
  6. Cấp phát `StudentExamTicket` (`status = "SCHEDULED"`, `seatNumber` tăng dần `1..count` trên các ghế trống của từng phòng). Nếu `assignHandedOverExamSets == true`, kiểm tra kho đề `HANDED_OVER` trong `official_exam_session_sets` đủ cho sĩ số phòng lớn nhất và bốc ngẫu nhiên không trùng `sessionSetId` trong từng phòng (`uq_tickets_shift_session_set`); nếu `assignHandedOverExamSets == false`, để trống để Khảo thí phát đề sau qua `POST .../shifts/{id}/distribute-tickets`. Nếu `dryRun == true`, trả kết quả mô phỏng mà không ghi DB.
- **Request Body (`AutoAllocateSessionStudentsRequest`):**
```json
{
  "shiftIds": null,
  "assignHandedOverExamSets": false,
  "dryRun": false
}
```
- **Response 200 OK (`AutoAllocateSessionStudentsResponse`):**
```json
{
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "dryRun": false,
  "totalEligibleStudents": 122,
  "previouslyAllocatedCount": 0,
  "newlyAllocatedCount": 122,
  "shiftGroups": [
    {
      "startTime": "2026-12-15T00:30:00Z",
      "endTime": "2026-12-15T02:30:00Z",
      "isFinalBalancedShift": false,
      "totalAssignedInGroup": 72,
      "rooms": [
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000001", "roomLab": "LAB-301", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 24, "totalAfter": 24 },
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000002", "roomLab": "LAB-302", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 24, "totalAfter": 24 },
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000003", "roomLab": "LAB-303", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 24, "totalAfter": 24 }
      ]
    },
    {
      "startTime": "2026-12-15T03:00:00Z",
      "endTime": "2026-12-15T05:00:00Z",
      "isFinalBalancedShift": true,
      "totalAssignedInGroup": 50,
      "rooms": [
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000004", "roomLab": "LAB-301", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 17, "totalAfter": 17 },
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000005", "roomLab": "LAB-302", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 17, "totalAfter": 17 },
        { "shiftId": "bbbbbbbb-0000-0000-0000-000000000006", "roomLab": "LAB-303", "maxSeats": 24, "assignedBefore": 0, "assignedNow": 16, "totalAfter": 16 }
      ]
    }
  ]
}
```

#### 0a. Khởi tạo đơn lẻ kỳ thi & Cấu hình môn thi (Cán bộ Khảo thí — API hiện có)
- **Endpoint:** `POST /api/v1/official-exams/sessions`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Cán bộ Khảo thí (`examination_officer`) khởi tạo kỳ thi (`OfficialExamSession` / Exam Season), gán môn thi vào kỳ thi, thiết lập `examInputMode` (`VoiceOnly`, `VoiceWithTranscriptEdit`) cùng `transcriptBufferSeconds` (10..300s). Riêng cấu hình Follow-up thi thật (`hasFollowUp: boolean`, `maxFollowUpQuestions` từ `1–5` câu, mặc định `2`) thuộc 100% thẩm quyền của Trưởng Bộ Môn (`department_head`) (R3).
- **Request Body:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "examStructureId": "44444444-0000-0000-0000-000000000001",
  "title": "Kỳ thi Vấn đáp Kết thúc môn FA26 - PRN231",
  "examDate": "2026-11-15",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 1,
  "examInputMode": "VoiceOnly",
  "transcriptBufferSeconds": 60
}
```
- **Response 201 Created:**
```json
{
  "id": "77777777-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "examStructureId": "44444444-0000-0000-0000-000000000001",
  "title": "Kỳ thi Vấn đáp Kết thúc môn FA26 - PRN231",
  "examDate": "2026-11-15",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 1,
  "examInputMode": "VoiceOnly",
  "transcriptBufferSeconds": 60,
  "createdBy": "11111111-0000-0000-0000-000000000004",
  "status": "scheduled",
  "createdAt": "2026-10-10T08:00:00Z"
}
```

#### 0b. Cấu hình tính năng Follow-up cho kỳ thi thật (Trưởng Bộ Môn độc quyền — R3)
- **Endpoint:** `PUT /api/v1/official-exams/sessions/{id}/follow-up-config`
- **Quyền:** `department_head`, `admin`
- **Mô tả (R3):** Trưởng Bộ Môn (`department_head`) nắm 100% thẩm quyền cấu hình tính năng hỏi phụ (Follow-up) cho kỳ thi thật (`OfficialExamSession`). Cán bộ Khảo thí (`examination_officer`) bị chặn với mã lỗi `403 Forbidden`. Hỗ trợ bật/tắt `hasFollowUp` và giới hạn số câu hỏi phụ `maxFollowUpQuestions` (hoặc `followUpCount`) từ 1–5 câu (mặc định 2 câu).
- **Request Body DTO (`ConfigureOfficialExamFollowUpRequest`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `hasFollowUp` | `boolean` | Bắt buộc | `true` / `false` | Bật hoặc tắt tính năng hỏi phụ trong kỳ thi thật |
| `maxFollowUpQuestions` | `int` | Bắt buộc | `1 <= value <= 5`, mặc định `2` | Số lượng câu hỏi phụ tối đa sinh viên phải trả lời khi kích hoạt Follow-up (alias `followUpCount`) |

```json
{
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2
}
```
- **Response 200 OK:**
```json
{
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "configuredAt": "2026-11-15T07:30:00Z",
  "configuredBy": "22222222-0000-0000-0000-000000000002"
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `maxFollowUpQuestions` nằm ngoài khoảng 1–5 câu:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
      "title": "Bad Request",
      "status": 400,
      "detail": "Số câu hỏi phụ Follow-up thi thật phải từ 1 đến 5 câu."
    }
    ```
  - `403 Forbidden`: Cán bộ Khảo thí (`examination_officer`) hoặc người dùng không phải Trưởng Bộ Môn phụ trách môn thi:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
      "title": "Forbidden",
      "status": 403,
      "detail": "Chỉ Trưởng Bộ Môn (department_head) hoặc Admin mới có thẩm quyền cấu hình Follow-up cho kỳ thi thật. Cán bộ Khảo thí không được phép can thiệp."
    }
    ```
  - `404 Not Found`: Không tìm thấy kỳ thi chính thức theo `id`:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.5",
      "title": "Not Found",
      "status": 404,
      "detail": "Kỳ thi chính thức không tồn tại hoặc đã bị xóa."
    }
    ```

#### 1. Mở, Cập nhật & Xóa ca thi phòng Lab (`maxSeats` 1–40 & Khóa bảo vệ `ShiftMutationGuard`)
- **Endpoint tạo mới:** `POST /api/v1/official-exams/shifts` (Alias: `POST /api/v1/official-exams/seasons/{sessionId}/shifts`)
- **Endpoint cập nhật:** `PUT /api/v1/official-exams/shifts/{id}` (Trả `204 No Content`)
- **Endpoint xóa ca thi:** `DELETE /api/v1/official-exams/shifts/{id}` (Trả `204 No Content`)
- **Quyền:** `examination_officer` (và `admin`; Giám thị `proctor` tuyệt đối KHÔNG có quyền tạo, sửa hay xóa ca thi — R4).
- **Mô tả:** Cán bộ Khảo thí khởi tạo ca thi (kíp thi) phòng Lab trực thuộc kỳ thi chính thức, thiết lập phòng máy Lab, khung giờ bắt đầu/kết thúc, **sức chứa động `maxSeats` từ `1` đến `40` ghế** (mặc định `40`), và **phân công đồng thời 2 cán bộ**: Cán bộ Giám thị coi thi (`proctorUserId`) và Cán bộ Giảng viên làm Giám khảo chấm thi / hậu kiểm (`examinerUserId`).
- **Khóa bảo vệ sửa/xóa ca thi (`ShiftMutationGuard`):** Mọi thao tác `PUT` hoặc `DELETE` trên ca thi đều đi qua `ShiftMutationGuard`:
  - Chặn xóa hoặc sửa đổi bất hợp lệ với mã **`HTTP 409 Conflict`** chuẩn RFC 7807 khi ca thi đã xuất bản đề (`is_exam_published == true`), đang diễn ra / đã kết thúc, hoặc đã phát sinh vé thi (`student_exam_tickets`) / bài nộp / nhật ký chống gian lận.
  - Khi cập nhật `maxSeats`, nếu giá trị mới nằm ngoài `1..40` trả `400`/`422`; nếu nhỏ hơn số ghế lớn nhất đã cấp phát trong ca trả `409 Conflict`.
- **DTO Yêu cầu (`OpenExamShiftRequest` / `UpdateExamShiftRequest`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Định dạng | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `sessionId` | `uuid` | Bắt buộc (khi tạo) | UUID kỳ thi | Định danh kỳ thi chính thức (`official_exam_sessions.id`) |
| `shiftName` | `string` | Bắt buộc | Tối đa 100 ký tự | Tên ca thi / kíp thi phòng Lab (ví dụ: `"Ca 1 - Sáng (07:30 - 09:30)"`) |
| `roomLab` | `string` | Bắt buộc | Tối đa 50 ký tự | Phòng máy Lab (ví dụ: `"LAB-302"`, `"LAB-305"`) |
| `startTime` | `timestamptz` | Bắt buộc | ISO 8601 UTC | Thời điểm bắt đầu ca thi |
| `endTime` | `timestamptz` | Bắt buộc | ISO 8601 UTC, `endTime > startTime` | Thời điểm kết thúc ca thi |
| `maxSeats` | `int` | Tùy chọn / Bắt buộc | **`1 <= maxSeats <= 40`** (mặc định `40`) | Sức chứa ghế ngồi động của phòng máy trong ca thi |
| `proctorUserId` | `uuid` | Bắt buộc | UUID cán bộ role `proctor` | Cán bộ Giám thị coi thi phòng Lab (chỉ điểm danh ghế `1..maxSeats` và ghi log vi phạm) |
| `examinerUserId` | `uuid` | Bắt buộc | UUID cán bộ role `lecturer` | Cán bộ Giảng viên làm Giám khảo chấm thi & hậu kiểm trên Evidence Panel |

- **Request Body mẫu:**
```json
{
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "shiftName": "Ca 1 - Sáng (07:30 - 09:30)",
  "roomLab": "LAB-302",
  "startTime": "2026-11-15T07:30:00Z",
  "endTime": "2026-11-15T09:30:00Z",
  "maxSeats": 32,
  "proctorUserId": "55555555-0000-0000-0000-000000000005",
  "examinerUserId": "33333333-0000-0000-0000-000000000002"
}
```

- **DTO Phản hồi 200 OK (`ExamShiftResponse`):**
| Thuộc tính | Kiểu dữ liệu | Nullable | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|
| `id` | `uuid` | Không | Định danh duy nhất của ca thi vừa tạo (`real_exam_session_shifts.id`) |
| `sessionId` | `uuid` | Không | Định danh kỳ thi chính thức trực thuộc |
| `shiftName` | `string` | Không | Tên hiển thị ca thi phòng Lab |
| `roomLab` | `string` | Không | Tên phòng máy Lab |
| `startTime` | `timestamptz` | Không | Thời điểm bắt đầu ca thi |
| `endTime` | `timestamptz` | Không | Thời điểm kết thúc ca thi |
| `maxSeats` | `int` | Không | Sức chứa tối đa của ca thi (`1..40`) |
| `proctorUserId` | `uuid` | Có | Định danh Cán bộ Giám thị coi thi |
| `proctorName` | `string` | Có | Họ và tên Cán bộ Giám thị coi thi |
| `examinerUserId` | `uuid` | Có | Định danh Giảng viên làm Giám khảo chấm thi |
| `examinerName` | `string` | Có | Họ và tên Giảng viên làm Giám khảo chấm thi |
| `status` | `string` | Không | Trạng thái kíp thi (`"scheduled"`, `"in_progress"`, `"completed"`, `"cancelled"`) |

```json
{
  "id": "bbbbbbbb-0000-0000-0000-000000000001",
  "sessionId": "77777777-0000-0000-0000-000000000001",
  "shiftName": "Ca 1 - Sáng (07:30 - 09:30)",
  "roomLab": "LAB-302",
  "startTime": "2026-11-15T07:30:00Z",
  "endTime": "2026-11-15T09:30:00Z",
  "maxSeats": 32,
  "proctorUserId": "55555555-0000-0000-0000-000000000005",
  "proctorName": "Cán bộ Giám thị Nguyễn Văn A",
  "examinerUserId": "33333333-0000-0000-0000-000000000002",
  "examinerName": "ThS. Nguyễn Trọng Tốt",
  "status": "scheduled"
}
```

- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `endTime <= startTime` hoặc `maxSeats` ngoài khoảng `1..40`:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
      "title": "Bad Request",
      "status": 400,
      "detail": "Thời gian kết thúc ca thi phải lớn hơn thời gian bắt đầu (endTime > startTime) và maxSeats phải thuộc khoảng 1..40."
    }
    ```
  - `403 Forbidden`: Người dùng không có quyền mở/sửa/xóa ca thi phòng Lab (Giám thị `proctor` cố tình gọi API sẽ bị từ chối ngay lập tức):
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
      "title": "Forbidden",
      "status": 403,
      "detail": "Người dùng không có quyền thao tác ca thi phòng Lab. Giám thị (proctor) chỉ có quyền điểm danh và báo cáo vi phạm."
    }
    ```
  - `404 Not Found`: Không tìm thấy kỳ thi chính thức `sessionId`, ca thi `id` hoặc tài khoản cán bộ phân công.
  - `409 Conflict` (`ShiftMutationGuard`): Cố tình sửa/xóa ca thi đã xuất bản đề, đang diễn ra hoặc đã có vé thi / bài làm của thí sinh.
  - `422 Unprocessable Entity`: Cán bộ được phân công không đúng vai trò chuyên môn (`examinerUserId` không phải `lecturer`).

#### 1a. Import danh sách thí sinh hàng loạt (Excel / CSV) & Tự động bốc bộ đề không trùng từ kho `HANDED_OVER`
- **Endpoint Xem trước (Dry-run Preview — không ghi DB):** `POST /api/v1/official-exams/shifts/{shiftId}/tickets/import/preview`
- **Endpoint Xác nhận nhập toàn khối ACID:** `POST /api/v1/official-exams/shifts/{shiftId}/tickets/import/commit` (Alias tương thích: `POST /api/v1/official-exams/shifts/{id}/import-roster`, hoặc cấp lẻ qua `POST /api/v1/official-exams/tickets`)
- **Quyền:** `examination_officer` (và `admin`; Giám thị `proctor` tuyệt đối KHÔNG có quyền import danh sách thí sinh).
- **Content-Type:** `multipart/form-data` (tệp `.xlsx` hoặc `.csv`, giới hạn `1MB`, gồm các cột chuẩn: `studentCode`, `seatNumber` thuộc `1..maxSeats`, `ipAddress` ánh xạ vào cột `ip_address`).
- **Cơ chế Kiểm tra Toàn khối & Tự động Bốc đề Không trùng (`HANDED_OVER`):**
  1. Ở bước `preview`, Backend kiểm tra từng dòng (tồn tại MSSV, không vượt `maxSeats`, không trùng `seatNumber` hoặc `ipAddress` trong tệp và trong ca thi) và trả danh sách lỗi chi tiết nếu có.
  2. Ở bước `commit`, hệ thống chỉ ghi dữ liệu trong một ACID Transaction khi 100% dòng đều hợp lệ, đồng thời **tự động rút ngẫu nhiên bộ đề không trùng lặp từ kho bộ đề đã được Trưởng Bộ Môn bàn giao (`status == 'HANDED_OVER'`, liên kết qua `official_exam_session_sets`)** gán cho từng vé thi `student_exam_tickets` (khóa cứng bởi unique index **`uq_tickets_shift_session_set`**). Nếu kho đề `HANDED_OVER` không đủ số lượng bộ đề cho tổng số thí sinh trong ca, trả `409`/`422` RFC 7807.
- **Response 200 OK (`commit`):**
```json
{
  "shiftId": "bbbbbbbb-0000-0000-0000-000000000001",
  "roomLab": "LAB-302",
  "courseCode": "PRN231",
  "maxSeats": 32,
  "allowTranscriptEdit": false,
  "examInputMode": "VoiceOnly",
  "totalImported": 30,
  "assignedTickets": [
    { "ticketId": "cccccccc-0000-0000-0000-000000000001", "studentCode": "SE170001", "fullName": "Lê Vũ Hoàng", "seatNumber": 1, "ipAddress": "192.168.1.101", "examSetId": "66666666-0000-0000-0000-000000000001" },
    { "ticketId": "cccccccc-0000-0000-0000-000000000002", "studentCode": "SE170002", "fullName": "Phạm Nguyễn Đăng Hải", "seatNumber": 2, "ipAddress": "192.168.1.102", "examSetId": "66666666-0000-0000-0000-000000000002" }
  ]
}
```

#### 1b. Phân bổ đề thi không trùng lặp cho ca thi (Ràng buộc uq_tickets_shift_session_set)
- **Endpoint:** `POST /api/v1/official-exams/shifts/{id}/distribute-tickets`
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Cán bộ Khảo thí kích hoạt phân bổ (hoặc phân bổ bổ sung) các bộ đề thi đã bàn giao (`HANDED_OVER`, liên kết qua `official_exam_session_sets`) cho từng thí sinh chưa có đề trong ca thi. Ràng buộc toàn vẹn CSDL `uq_tickets_shift_session_set` đảm bảo không có hai thí sinh nào trong cùng một ca thi nhận cùng một bộ đề (`session_set_id`).
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh duy nhất của ca thi (`shiftId`).
- **Request Body:**
```json
{
  "allowRandomShuffle": true
}
```
- **Response 200 OK:**
```json
{
  "shiftId": "bbbbbbbb-0000-0000-0000-000000000001",
  "totalDistributed": 30,
  "message": "Đã phân bổ thành công bộ đề thi từ kho HANDED_OVER, đảm bảo không trùng lặp đề trong ca thi.",
  "distributedTickets": [
    {
      "ticketId": "cccccccc-0000-0000-0000-000000000001",
      "studentCode": "SE170001",
      "seatNumber": 1,
      "examSetId": "66666666-0000-0000-0000-000000000001"
    },
    {
      "ticketId": "cccccccc-0000-0000-0000-000000000002",
      "studentCode": "SE170002",
      "seatNumber": 2,
      "examSetId": "66666666-0000-0000-0000-000000000002"
    }
  ]
}
```

#### 1c. Xuất bản đề thi ca thi phòng Lab
- **Endpoint:** `POST /api/v1/official-exams/shifts/{id}/publish` (Alias tương thích: `POST /api/v1/official-exams/shifts/{id}/publish-exam`)
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Cán bộ Khảo thí mở xuất bản đề thi cho ca thi (`is_exam_published = true`). Các máy trạm Desktop Kiosk (hoặc Web Kiosk Prototype) trong phòng thi chỉ được phép tải nội dung câu hỏi về máy sau khi đề thi ca thi đã được xuất bản chính thức.
- **Path Parameters:**
  - `id` (`uuid`, bắt buộc): Định danh ca thi (`shiftId`).
- **Response 200 OK:**
```json
{
  "shiftId": "bbbbbbbb-0000-0000-0000-000000000001",
  "isExamPublished": true,
  "publishedAt": "2026-11-15T07:30:00Z",
  "message": "Đề thi ca thi đã được xuất bản thành công. Các máy trạm Kiosk có thể tải đề thi."
}
```

#### 1d. Ghi nhật ký chống gian lận thời gian thực (Realtime Anti-Cheat Logging)
- **Endpoint:** `POST /api/v1/official-exams/anti-cheat/log`
- **Quyền:** `student` (từ Kiosk máy thi), `proctor`, `examination_officer`, `admin`
- **Mô tả:** Máy trạm Kiosk hoặc Giám thị gửi log vi phạm an ninh phòng thi theo thời gian thực để lưu vết vào bảng `exam_anti_cheat_logs`. Hệ thống tự động đếm số lần mất tiêu điểm (`WINDOW_BLUR > 3` lần $\to$ đình chỉ thi).
- **Request Body (`LogAntiCheatEventRequestDto`):**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "eventType": "WINDOW_BLUR",
  "severity": "HIGH",
  "details": "Thí sinh chuyển đổi cửa sổ ứng dụng (Alt+Tab hoặc click chuột ra ngoài cửa sổ Kiosk) lần 2/3.",
  "ipAddress": "192.168.1.101"
}
```
- **Response 200 OK:**
```json
{
  "logId": "aaaa1111-0000-0000-0000-000000000001",
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "eventType": "WINDOW_BLUR",
  "severity": "HIGH",
  "recordedAt": "2026-11-15T08:15:30Z",
  "blurCount": 2,
  "isSuspended": false,
  "message": "Nhật ký an ninh đã được ghi nhận."
}
```

#### 2. Quy trình 2 bước tải âm thanh bài thi lên Cloudflare R2

##### Bước 1: Yêu cầu ủy quyền tải lên âm thanh (Presigned Upload Authorization)
- **Endpoint:** `POST /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/audio-upload-authorizations`
- **Quyền:** `student`, `proctor`
- **Request Body:**
```json
{
  "fileName": "01_SE170001.webm",
  "contentType": "audio/webm",
  "expectedSizeBytes": 1548290
}
```
- **Response 200 OK:**
```json
{
  "uploadUrl": "https://r2.oralexam.edu.vn/exams/FA26/PRN231/01_SE170001.webm?X-Amz-Signature=...",
  "storageKey": "exams/FA26/PRN231/01_SE170001.webm",
  "expiresIn": 900
}
```

##### Bước 2: Xác nhận và niêm phong âm thanh bài thi
- **Endpoint:** `PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/audio`
- **Quyền:** `student`, `proctor`
- **Request Body:**
```json
{
  "audioR2Url": "https://r2.oralexam.edu.vn/exams/FA26/PRN231/01_SE170001.webm",
  "audioHashSha256": "3a7acb4f9e1d84f85e8a71917f85897f26792617f6946028a36809cf525ee821",
  "durationSeconds": 240
}
```
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "questionId": "99999999-0000-0000-0000-000000000001",
  "status": "AUDIO_ATTACHED",
  "audioHashSha256": "3a7acb4f9e1d84f85e8a71917f85897f26792617f6946028a36809cf525ee821",
  "message": "File âm thanh đã được niêm phong và liên kết với bài nộp câu hỏi thành công."
}
```

#### 3. Nộp bài thi thật & Khóa màn hình Kiosk lưu an toàn (AI Instant Grading ngầm)
- **Endpoint:** `POST /api/v1/official-exams/submissions`
- **Quyền:** `student`
- **Request Body:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "examQuestionId": "99999999-0000-0000-0000-000000000001",
  "audioR2Url": "https://r2.oralexam.edu.vn/exams/FA26/PRN231/01_SE170001.webm",
  "audioHashSha256": "3a7acb4f9e1d84f85e8a71917f85897f26792617f6946028a36809cf525ee821",
  "timeSpentSeconds": 240
}
```
- **Response 200 OK — Khóa an toàn máy Kiosk (Không trả điểm về Kiosk):**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "status": "SUBMITTED",
  "submittedAt": "2026-10-25T14:40:00Z",
  "kioskLockNotice": "Bài thi của bạn đã được ghi nhận an toàn và nộp thành công vào hệ thống. Điểm số chính thức sẽ do Giảng viên thẩm định và công bố trên Cổng thông tin Sinh viên (Student Portal). Thí sinh vui lòng giữ trật tự và rời khỏi phòng thi theo hiệu lệnh của Cán bộ coi thi.",
  "isKioskLocked": true
}
```
- **Cơ chế Persist First, Hàng đợi chịu tải & Chấm ngầm:**
  1. **Persist-First Ingestion (< 100ms):** Dữ liệu bài thi nộp từ Kiosk được lưu ngay vào CSDL bảng `exam_question_submissions`, cập nhật `student_exam_tickets` với trạng thái **`SUBMITTED` trong $< 100$ms** kèm mã băm SHA-256 niêm phong audio Cloudflare R2 (`STT_MSSV.webm`). Máy trạm Kiosk khóa cứng bảo mật tức thì, tuyệt đối không hiển thị điểm và không tiếp nhận khiếu nại tại phòng thi.
  2. **Hàng đợi BoundedChannel 1,000 slots RAM (`FullMode.Wait`):** Non-blocking dispatch tác vụ chấm điểm sang hàng đợi bộ nhớ, cách ly tải khi 40 máy nộp bài đồng thời.
  3. **Chấm ngầm & AI Doubt Guard:** Gemini 1.5 Pro rút task từ hàng đợi chấm Rubric ngầm chỉ dựa trên bản transcript, trích xuất `totalScore`, `aiConfidenceScore`, `isSuspicious` (`true` nếu `aiConfidenceScore < 0.70` hoặc phát hiện dị thường), cập nhật vé thi sang `AI_GRADED`.
  4. **Chống quá tải Polly Retry & DLQ 5 phút:** Nếu AI quá tải (HTTP 429) hoặc timeout, Polly tự động retry 3 lần (2s $\to$ 4s $\to$ 8s). Nếu thất bại sau 3 lần, bài nộp chuyển vào bảng `dead_letter_queues` (`PENDING_RETRY`), tiến trình nền `DlqReplayWorker` định kỳ 5 phút quét và chấm bù tự động, cam kết Zero Data Loss 100%.

#### 4. Tra cứu điểm thi chính thức trên Student Portal & Hướng dẫn phúc khảo nội bộ
- **Endpoint:** `GET /api/v1/student/official-exams/{ticketId}/grade`
- **Quyền:** `student` (chính chủ sở hữu vé thi)
- **Mô tả:** Sau khi Giảng viên hoàn tất hậu kiểm và Cán bộ Khảo thí bấm **"Công Bố Điểm"** (`PUBLISHED`), sinh viên đăng nhập Student Portal để tra cứu bảng điểm chi tiết. Nếu đồng ý, sinh viên bấm xác nhận nhận điểm (`acknowledge-grade`). Nếu không đồng ý, sinh viên được nộp đơn Phúc khảo nội bộ **trong hạn 3 ngày kể từ khi công bố điểm** qua `POST /api/v1/student/appeals` để **Cán bộ Khảo thí (`examination_officer`) điều phối 100%** quy trình phúc khảo 5 bước.
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentCode": "SE170001",
  "fullName": "Lê Vũ Hoàng",
  "courseCode": "PRN231",
  "status": "PUBLISHED",
  "isLocked": true,
  "totalScore": 8.50,
  "publishedAt": "2026-10-25T16:00:00Z",
  "publishedBy": "Cán bộ Khảo thí FPT SG",
  "studentAcknowledgementStatus": "PENDING",
  "detailedScorecard": [
    {
      "questionId": "99999999-0000-0000-0000-000000000001",
      "score": 8.50,
      "criteriaScores": [
        { "criterionName": "Hiểu đúng bản chất kiến trúc", "score": 3.00, "maxScore": 3.00, "comment": "Nắm vững lý thuyết" },
        { "criterionName": "Liên hệ thực tiễn dự án", "score": 3.50, "maxScore": 4.00, "comment": "Giải thích rõ ràng" },
        { "criterionName": "Phản biện câu hỏi phụ", "score": 2.00, "maxScore": 3.00, "comment": "Đạt yêu cầu" }
      ],
      "strengths": "Phát âm rõ ràng, luận điểm mạch lạc, đúng trọng tâm đề bài.",
      "weaknesses": "Phần câu hỏi phụ trả lời hơi ngắn.",
      "improvementSuggestions": "Cần tự tin hơn khi giải thích các edge cases."
    }
  ],
  "internalAppeal": {
    "canAppeal": true,
    "instruction": "Trường hợp không đồng ý với kết quả điểm thi vấn đáp đã công bố, sinh viên có thể nộp đơn Phúc khảo nội bộ trong vòng 3 ngày kể từ thời điểm công bố điểm trực tiếp trên Student Portal kèm lý do chi tiết. Đơn phúc khảo do Cán bộ Khảo thí tiếp nhận, phân công Giảng viên độc lập chấm lại (tối đa 24 bài/GV, loại trừ Giám khảo đầu) và phê duyệt quyết định cuối cùng.",
    "appealDeadlineDays": 3,
    "appealEndpoint": "POST /api/v1/student/appeals"
  }
}
```

#### 5. Sinh viên xác nhận nhận điểm trên Student Portal
- **Endpoint:** `POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade`
- **Quyền:** `student` (chính chủ sở hữu vé thi)
- **Request Body:**
```json
{
  "acknowledgement": true,
  "notes": "Em đồng ý với kết quả đánh giá vấn đáp của Hội đồng thi."
}
```
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentAcknowledgementStatus": "ACKNOWLEDGED",
  "acknowledgedAt": "2026-10-25T16:30:00Z",
  "message": "Sinh viên đã xác nhận đồng ý với điểm số chính thức thành công."
}
```

#### 6. Lấy trạng thái vé thi Kiosk (Khôi phục kết nối mạng / Reload bảo vệ)
- **Endpoint:** `GET /api/v1/official-exams/tickets/{ticketId}`
- **Quyền:** `student`, `proctor`, `lecturer`
- **Mục đích:** Hỗ trợ ứng dụng Desktop Kiosk (hoặc Web Kiosk Prototype) khôi phục lại trạng thái làm bài nếu bị rớt mạng tạm thời. Nếu bài thi đã nộp, Kiosk lập tức duy trì màn hình khóa an toàn bảo mật, tuyệt đối không để lộ điểm thi.
##### Bảng đặc tả DTO Phản hồi (`GetExamTicketResponseDto`)
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `ticketId` | `uuid` | Bắt buộc | UUID | Định danh vé thi |
| `seatNumber` | `int` | Bắt buộc | `1..maxSeats` ($\le 40$) | Số thứ tự máy trạm trong ca thi |
| `studentCode` | `string` | Bắt buộc | Format MSSV | Mã số sinh viên |
| `fullName` | `string` | Bắt buộc | Max 150 chars | Họ và tên sinh viên |
| `status` | `string` | Bắt buộc | Enum 7 bước HOA | Trạng thái vé thi (`SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, `AI_GRADED`, `AUDITED`, `PUBLISHED`, `LOCKED`) |
| `isKioskLocked` | `boolean` | Bắt buộc | Boolean | Trạng thái khóa màn hình Kiosk |
| `kioskLockNotice` | `string` | Nullable | Text | Thông báo hiển thị trên màn hình khóa Kiosk |
| `allowTranscriptEdit` | `boolean` | Bắt buộc | Boolean | Cờ cấu hình môn: Cho phép mở màn hình đệm sửa transcript |
| `examInputMode` | `string` | Bắt buộc | Enum 2 chế độ | Phương thức làm bài của môn (`VoiceOnly`, `VoiceWithTranscriptEdit`) để Kiosk thiết lập khóa cứng bàn phím |

- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "seatNumber": 1,
  "studentCode": "SE170001",
  "fullName": "Lê Vũ Hoàng",
  "status": "SUBMITTED",
  "isKioskLocked": true,
  "kioskLockNotice": "Bài thi đã được nộp thành công và đang được lưu trữ an toàn.",
  "allowTranscriptEdit": false,
  "examInputMode": "VoiceOnly"
}
```

---

### 5.8. Hậu Kiểm Giảng Viên, Sửa Điểm Thẩm Định, Khóa Một Chiều & Xuất Báo Cáo Khảo Thí PKI
*(Phân hệ CSDL: `lecturer_audits`, `lecturer_audit_details`)*

#### 1. Lấy danh sách bài thi cần thẩm định theo Ca thi / Phòng Lab (Tự động phân 2 nhóm & Evidence Panel)
- **Endpoint:** `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence` (Aliases: `GET /api/v1/audit/submissions?shiftId={shiftId}&filter={filter}`, `GET /api/v1/official-exams/shifts/{shiftId}/audit-submissions`)
- **Quyền:** `lecturer`, `department_head`, `examination_officer`, `admin`
- **Query Params:**
  - `shiftId`: UUID ca thi phòng Lab bắt buộc.
  - `filter`: 
    - `"suspicious"`: **Nhóm 1 — Đáng nghi ngờ & Độ tin cậy thấp** (`is_suspicious == true` hoặc `ai_confidence_score < 0.70` hoặc bài dưới trung bình). Được ưu tiên hiển thị đầu danh sách để Giám khảo đối soát Evidence Panel và thẩm định trước.
    - `"trusted"`: **Nhóm 2 — Độ tin cậy cao** (`is_suspicious == false` và `ai_confidence_score >= 0.70`).
    - `"all"`: Toàn bộ danh sách bài thi trong ca.
- **Evidence Panel:** Cung cấp đầy đủ 3 thành phần chứng cứ pháp lý gồm: `audioR2Url` (kèm `audioHashSha256`), `transcriptWhisper` (bản bóc băng gốc) và `aiChainOfThought` (chuỗi tư duy suy luận 3 bước của AI).
- **Response 200 OK:**
```json
[
  {
    "ticketId": "cccccccc-0000-0000-0000-000000000002",
    "studentCode": "SE170002",
    "fullName": "Phạm Nguyễn Đăng Hải",
    "seatNumber": 2,
    "status": "AI_GRADED",
    "audioR2Url": "https://r2.oralexam.edu.vn/exams/FA26/PRN231/02_SE170002.webm",
    "audioHashSha256": "4b8bdb50af2e95a96f9b82028a969a8037803728f7a57139b47910da636ff932",
    "transcriptWhisper": "Về kiến trúc Clean Architecture, tầng Domain chứa...",
    "aiChainOfThought": "1. Khảo sát Transcript: Thí sinh trình bày đúng định nghĩa DIP nhưng thiếu minh họa Service Lifetime.\n2. Barem Rubric: Tiêu chí 1 đạt 2.5/3.0đ, Tiêu chí 2 đạt 2.0/4.0đ, Tiêu chí 3 đạt 2.0/3.0đ.\n3. Kết luận: Tổng điểm 6.5đ, độ tin cậy 0.65 do tạp âm môi trường.",
    "aiScore": 6.50,
    "aiConfidenceScore": 0.65,
    "isSuspicious": true,
    "suspiciousReason": "Độ tin cậy AI < 0.70 và phát hiện tạp âm môi trường tại giây 01:15 - 01:40",
    "timestampsCitations": [
      { "start": "00:15", "end": "00:45", "claim": "Nêu khái niệm Domain Entity", "isVerified": true },
      { "start": "01:15", "end": "01:40", "claim": "Phân tích IoC Container", "isVerified": false }
    ],
    "finalScore": null,
    "isLocked": false,
    "auditedBy": null,
    "overrideReason": null
  },
  {
    "ticketId": "cccccccc-0000-0000-0000-000000000001",
    "studentCode": "SE170001",
    "fullName": "Lê Vũ Hoàng",
    "seatNumber": 1,
    "status": "AI_GRADED",
    "audioR2Url": "https://r2.oralexam.edu.vn/exams/FA26/PRN231/01_SE170001.webm",
    "audioHashSha256": "3a7acb4f9e1d84f85e8a71917f85897f26792617f6946028a36809cf525ee821",
    "transcriptWhisper": "Em xin trình bày về nguyên lý Dependency Inversion...",
    "aiChainOfThought": "1. Khảo sát Transcript: Trình bày trọn vẹn khái niệm DIP và tách tầng Clean Arch.\n2. Barem Rubric: Tiêu chí 1 đạt 3.0/3.0đ, Tiêu chí 2 đạt 3.0/4.0đ, Tiêu chí 3 đạt 2.0/3.0đ.\n3. Kết luận: Tổng điểm 8.0đ, độ tin cậy 0.92.",
    "aiScore": 8.00,
    "aiConfidenceScore": 0.92,
    "isSuspicious": false,
    "suspiciousReason": null,
    "timestampsCitations": [
      { "start": "00:10", "end": "01:20", "claim": "Định nghĩa DIP và tách tầng Clean Architecture", "isVerified": true },
      { "start": "01:25", "end": "02:10", "claim": "Minh họa DI IoC ServiceCollection", "isVerified": true }
    ],
    "finalScore": 8.00,
    "isLocked": false,
    "auditedBy": null,
    "overrideReason": null
  }
]
```

#### 2. Giảng viên sửa điểm thẩm định (Bắt buộc kèm lý do giải trình)
- **Endpoint:** `PUT /api/v1/official-exams/tickets/{ticketId}/override-score` (Alias: `PUT /api/v1/audit/override`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Quy tắc:** Chỉ được phép gọi khi bài thi chưa bị khóa (`is_locked == false`). Giảng viên sử dụng Waveform Audio Player nghe lại các đoạn âm thanh nghi ngờ (được AI gắn nhãn timestamps citations) để chấm lại điểm từng tiêu chí barem. Trường `overrideReason` bắt buộc $\ge 10$ ký tự để lưu vết kiểm toán pháp lý.
- **Request Body:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000002",
  "auditedScore": 7.50,
  "overrideReason": "Đã nghe lại Waveform đoạn 01:15-01:40, sinh viên có giải thích đúng bản chất IoC Container dù giọng nói hơi nhỏ do micro phòng Lab.",
  "criteriaScores": [
    { "criterionId": "crit-01", "auditedScore": 3.00, "comment": "Hiểu rõ khái niệm" },
    { "criterionId": "crit-02", "auditedScore": 2.50, "comment": "Cộng 1.0 điểm sau khi nghe lại đoạn 01:15" },
    { "criterionId": "crit-03", "auditedScore": 2.00, "comment": "Đạt yêu cầu phản biện" }
  ]
}
```
- **Response 200 OK:** Cập nhật điểm thẩm định thành công, chuyển trạng thái vé thi sang `AUDITED` và tự động ghi log vào `audit_logs`.
- **Response 422 / 400:** Nếu để trống hoặc lý do giải trình $< 10$ ký tự.

#### 3. Công Bố Điểm ca thi & Kích hoạt Khóa điểm một chiều (One-Way Lock — Cán bộ Khảo thí)
- **Endpoint:** `POST /api/v1/official-exams/shifts/{shiftId}/publish-grades`
- **Quyền:** `examination_officer` (và `admin`)
- **Cơ chế:** 
  1. **Điều kiện tiên quyết bất biến:** Kiểm tra ca thi đã kết thúc và **100% sinh viên trong ca thi đã có điểm hoàn chỉnh** (không còn vé thi nào chưa chấm). Nếu chưa đủ điều kiện, hệ thống từ chối với `HTTP 409 Conflict` / `422 Unprocessable Entity`.
  2. **Cán bộ Khảo thí (`examination_officer`)** bấm nút **"Công Bố Điểm"**.
  3. Hệ thống chuyển trạng thái toàn bộ vé thi trong ca sang `PUBLISHED`.
  4. Kích hoạt vĩnh viễn cơ chế **Khóa một chiều (One-Way Lock)**: thiết lập `is_locked = true` trên toàn bộ vé thi của ca, kích hoạt `OneWayLockInterceptor`. Sau thời điểm này, mọi thao tác sửa điểm trực tiếp đều bị chặn và trả về `HTTP 403 Forbidden` (ngoại trừ duy nhất đường hợp lệ qua quy trình Phúc khảo 5 bước do **100% Cán bộ Khảo thí điều phối**, phân công Giảng viên độc lập $\le 24$ bài/GV và phê duyệt quyết định cuối cùng).
  5. Mở quyền cho sinh viên tra cứu điểm trên Student Portal và kích hoạt đồng hồ thời hạn nộp phúc khảo **3 ngày**.
- **Request Body:** `{}`
- **Response 200 OK:**
```json
{
  "shiftId": "bbbbbbbb-0000-0000-0000-000000000001",
  "publishedCount": 30,
  "status": "PUBLISHED",
  "isLocked": true,
  "publishedAt": "2026-10-25T16:00:00Z",
  "publishedBy": "Cán bộ Khảo thí FPT SG",
  "message": "Đã công bố điểm chính thức cho toàn bộ ca thi phòng Lab. Cơ chế Khóa một chiều (One-Way Lock) đã kích hoạt thành công."
}
```
- **Response 409 / 422 (Nếu chưa hoàn tất điểm 100% thí sinh):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/incomplete-shift-grades",
  "title": "Incomplete Shift Grades",
  "status": 422,
  "detail": "Không thể công bố điểm: Vẫn còn 2 sinh viên trong ca thi chưa có điểm hoàn chỉnh. Vui lòng hoàn tất thẩm định điểm toàn bộ sinh viên trước khi công bố.",
  "uncompletedTickets": [
    { "ticketId": "cccccccc-0000-0000-0000-000000000003", "studentCode": "SE170003", "fullName": "Trần Văn A", "status": "SUBMITTED" },
    { "ticketId": "cccccccc-0000-0000-0000-000000000015", "studentCode": "SE170015", "fullName": "Lê Thị B", "status": "SUBMITTED" }
  ]
}
```
- **Response 403 Forbidden (Nếu cố tình sửa đổi sau khi ca thi đã công bố điểm):**
```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
  "title": "Forbidden - One-Way Lock Activated",
  "status": 403,
  "detail": "Ca thi và bài thi này đã được Cán bộ Khảo thí công bố điểm và khóa một chiều (One-Way Lock). Hồ sơ khảo thí đã niêm phong vĩnh viễn, tuyệt đối không được phép chỉnh sửa trực tiếp (ngoại trừ quy trình chấm lại phúc khảo 5 bước hợp lệ do Cán bộ Khảo thí điều phối)."
}
```

#### 4. Khóa điểm riêng lẻ từng vé thi (One-Way Lock từng bài thi)
- **Endpoint:** `POST /api/v1/official-exams/tickets/{ticketId}/lock` (Alias: `POST /api/v1/audit/lock`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Request Body:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001"
}
```
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "isLocked": true,
  "lockedAt": "2026-10-25T15:00:00Z",
  "message": "Điểm bài thi đã được khóa một chiều thành công. Hồ sơ khảo thí đã được niêm phong vĩnh viễn (chỉ mở đường cập nhật điểm khi có quyết định phê duyệt phúc khảo 5 bước từ Cán bộ Khảo thí)."
}
```

#### 5. Xuất Báo cáo Bảng điểm Khảo thí Excel (`.xlsx`) & PDF Ký Số PKI (`X-Certificate-Hash`)
- **Xuất Excel chuẩn FPT:** `GET /api/v1/official-exams/shifts/{shiftId}/export-excel` (Alias: `GET /api/v1/audit/export-excel?shiftId={shiftId}`) $\to$ File `.xlsx` (`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`) kèm Header `X-Certificate-Hash`.
- **Xuất PDF ký số PKI & mã QR xác thực:** `GET /api/v1/official-exams/shifts/{shiftId}/export-pdf` (Alias: `GET /api/v1/audit/export-pdf?shiftId={shiftId}`) $\to$ File `.pdf` (`application/pdf`) đính kèm mã băm chữ ký số `X-Certificate-Hash` đối chiếu công khai qua `GET /api/v1/verification/grades/{certificateHash}`.
- **Quyền:** `examination_officer`, `lecturer`, `department_head`, `admin`.

---

### 5.9. Cứu hộ Dead-Letter Queue (DLQ Replay), Quản trị Audit Logs & Chẩn Đoán Abuse
*(Phân hệ CSDL: `dead_letter_queues`, `audit_logs`)*

#### Tra cứu danh sách task lỗi trong Dead-Letter Queue
- **Endpoint:** `GET /api/v1/admin/dlq/tasks?status=pending` (luồng Luyện tập `MF-01` & Thi thử `MF-02`) và `GET /api/v1/examination-officer/dlq/tasks?status=pending` (luồng Thi thật phòng Lab `MF-04`) (Alias tương thích theo role: `GET /api/v1/dlq/tasks?status=pending`)
- **Quyền (Phân định nghiêm ngặt R2):**
  - `/api/v1/admin/dlq/*` thuộc **`admin`**: giám sát & replay DLQ cho `MF-01` và `MF-02` (tuyệt đối cấm Admin can thiệp DLQ thi thật `MF-04`).
  - `/api/v1/examination-officer/dlq/*` thuộc **`examination_officer`**: giám sát & replay DLQ cho kỳ thi thật phòng Lab `MF-04` (Giảng viên bị cấm quản lý DLQ thi thật).
  - **Cắt bỏ hoàn toàn 100% quyền quản lý/replay DLQ khỏi `department_head` (`❌`)**.
- **Response 200 OK:**
```json
[
  {
    "id": "dddddddd-0000-0000-0000-000000000001",
    "taskType": "practice_grading",
    "errorMessage": "Gemini API Gateway Timeout (504) after 3 retries",
    "retryCount": 3,
    "status": "pending",
    "createdAt": "2026-10-15T10:30:00Z"
  }
]
```

#### Kích hoạt cứu hộ chấm bù bài thi (DLQ Replay & Resolve)
- **Endpoint:** `POST /api/v1/admin/dlq/tasks/{id}/replay` (`MF-01`/`MF-02` — Role `admin`) và `POST /api/v1/examination-officer/dlq/tasks/{id}/replay` (`MF-04` — Role `examination_officer`) (kèm endpoint đánh dấu xử lý `POST .../resolve`). **Cắt bỏ hoàn toàn quyền DLQ khỏi `department_head` (`❌`)**.
- **Response 200 OK:**
```json
{
  "dlqId": "dddddddd-0000-0000-0000-000000000001",
  "status": "requeued",
  "message": "Đã đẩy bài thi trở lại hàng đợi Bounded Channel để Worker tiến hành chấm bù thành công."
}
```

#### Tra cứu nhật ký kiểm toán hệ thống (Audit Logs) & Chẩn đoán Lạm dụng (Abuse Diagnostics)
- **Audit Logs:** `GET /api/v1/admin/audit-logs?entityName=student_exam_tickets` (Role: `admin`) $\to$ Trả danh sách vết kiểm toán bất biến (`OVERRIDE_SCORE`, `PUBLISH_GRADES`, `UPDATE_USER_ROLE`, `UPDATE_USER_STATUS`, v.v.).
- **Abuse Diagnostics (`AbuseDiagnosticsController`):** `GET /api/v1/diagnostics/abuse` (Role: `admin`) $\to$ Trả về số liệu thống kê chặn Rate Limiting (`HTTP 429`), tần suất đăng nhập sai tạm khóa và chỉ số an ninh trên các nhóm endpoint Auth/API.

### 5.10. Phân Hệ Phúc Khảo Nội Bộ 5 Bước (Internal Appeal Requests) — MF-04 (Quy Chuẩn R2 / R7)
*(Phân hệ CSDL: `appeal_requests`, `student_exam_tickets`, `notifications`)*

> **Nguyên tắc Quản trị Bất biến:** Quy trình Phúc khảo nội bộ 5 bước bắt buộc nộp **trong thời hạn 3 ngày kể từ khi công bố điểm (`published_at`)** và do **100% Cán bộ Khảo thí (`examination_officer`) điều phối xuyên suốt**. Trưởng Bộ Môn (`department_head`) **bị cắt bỏ hoàn toàn quyền phân công giảng viên và quyền phê duyệt quyết định phúc khảo**, chỉ nhận thông báo chuông in-app (`FE-11`) để giám sát chất lượng học thuật.

#### Quy trình Phúc khảo Nội bộ 5 Bước Chuẩn (R2 / R7):
```
[Sinh viên xem điểm trên Student Portal sau khi PUBLISHED]
         │ (Nếu không đồng ý kết quả — trong hạn <= 3 ngày)
         ▼
[Bước 1/5]: POST /api/v1/student/appeals (Tạo AppealRequest: SUBMITTED_TO_EXAM_OFFICE)
         │ (Tự động gửi in-app notification tới Khảo thí điều phối & Trưởng BM giám sát học thuật)
         ▼
[Bước 2/5]: GET /api/v1/examination-officer/appeals/propose-allocation (100% Khảo thí thẩm tra & xem đề xuất Greedy <= 24 bài/GV)
         │ (Loại trừ 100% Giám khảo chấm ban đầu examiner_user_id)
         ▼
[Bước 3/5]: POST /api/v1/examination-officer/appeals/batch-assign hoặc .../assign-lecturer (100% Khảo thí phân công GV độc lập: ASSIGNED_TO_LECTURER)
         │ (Bắn in-app notification tới Giảng viên được phân công)
         ▼
[Bước 4/5]: PUT /api/v1/lecturer/appeals/{id}/regrade (GV độc lập chấm lại trên Evidence Panel & nhập proposedScore: REGRADED_BY_LECTURER)
         │ (Ghi biên bản giải trình sư phạm chi tiết lecturerNotes >= 10 ký tự)
         ▼
[Bước 5/5]: POST /api/v1/examination-officer/appeals/{id}/decision (100% Khảo thí phê duyệt quyết định cuối: APPROVED / REJECTED)
         │ (Nếu APPROVED: Mở ngoại lệ duy nhất của OneWayLockInterceptor, cập nhật finalScore vào vé thi)
         ▼
[Kết thúc]: Sinh viên nhận điểm chính thức mới và in-app notification; Trưởng BM nhận thông báo giám sát học thuật.
```

#### 1. Bước 1/5 — Sinh viên nộp đơn phúc khảo trong hạn 3 ngày (`POST /api/v1/student/appeals`)
- **Endpoint:** `POST /api/v1/student/appeals` (Alias tương thích: `POST /api/v1/appeals`)
- **Quyền:** `student` (chính chủ sở hữu vé thi đã công bố điểm `PUBLISHED`)
- **Mô tả:** Trong vòng **3 ngày (72 giờ)** kể từ thời điểm ca thi được công bố điểm (`published_at`), nếu sinh viên không đồng ý với kết quả đánh giá, sinh viên nộp đơn phúc khảo trực tiếp trên Student Portal kèm lý do cụ thể và điểm kỳ vọng. Hệ thống tạo bản ghi `appeal_requests` ở trạng thái `SUBMITTED_TO_EXAM_OFFICE`, tự động gửi thông báo chuông (`FE-11`) tới Cán bộ Khảo thí (`examination_officer` — đơn vị thụ lý & điều phối) và Trưởng Bộ Môn (`department_head` — giám sát học thuật).
- **Request Body DTO (`CreateAppealRequest`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Định dạng | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `ticketId` | `uuid` | Bắt buộc | UUID vé thi hợp lệ | Vé thi đã công bố điểm cần khiếu nại phúc khảo (còn trong hạn 3 ngày) |
| `reason` | `text` | Bắt buộc | Tối thiểu 10 ký tự, tối đa 2000 ký tự | Lý do chi tiết yêu cầu phúc khảo của sinh viên |
| `desiredScore` | `numeric(4,2)` | Nullable | `0.00 <= value <= 10.00` | Điểm số kỳ vọng của sinh viên khi nộp đơn phúc khảo |

```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "reason": "Em xin phúc khảo câu 2 phần Dependency Injection: Em đã giải thích đúng cơ chế phân biệt giữa Scoped và Transient Lifetime nhưng bị chấm trừ điểm.",
  "desiredScore": 9.00
}
```
- **Response 201 Created (`AppealDetailResponse`):**
```json
{
  "id": "dddddddd-0000-0000-0000-000000000001",
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentId": "aaaaaaa1-0000-0000-0000-000000000001",
  "reason": "Em xin phúc khảo câu 2 phần Dependency Injection: Em đã giải thích đúng cơ chế phân biệt giữa Scoped và Transient Lifetime nhưng bị chấm trừ điểm.",
  "desiredScore": 9.00,
  "regradeLecturerId": null,
  "status": "SUBMITTED_TO_EXAM_OFFICE",
  "createdAt": "2026-10-26T08:30:00Z",
  "updatedAt": "2026-10-26T08:30:00Z"
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `reason` dưới 10 ký tự hoặc `desiredScore` ngoài khoảng `0.00–10.00`:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
      "title": "Bad Request",
      "status": 400,
      "detail": "Lý do phúc khảo phải có độ dài tối thiểu 10 ký tự."
    }
    ```
  - `403 Forbidden`: Sinh viên nộp đơn không phải là chủ sở hữu của vé thi:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
      "title": "Forbidden",
      "status": 403,
      "detail": "Bạn không có quyền nộp đơn phúc khảo cho vé thi của thí sinh khác."
    }
    ```
  - `409 Conflict`: Sinh viên đã nộp đơn phúc khảo trước đó cho vé thi này và đơn đang được thụ lý:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.10",
      "title": "Conflict",
      "status": 409,
      "detail": "Vé thi này đã có đơn phúc khảo đang được xử lý, không thể nộp đơn trùng lặp."
    }
    ```
  - `422 Unprocessable Entity`: Vé thi chưa ở trạng thái công bố điểm (`PUBLISHED`) **hoặc đã quá thời hạn 3 ngày kể từ khi công bố điểm**:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.21",
      "title": "Unprocessable Entity",
      "status": 422,
      "detail": "Chỉ có thể nộp đơn phúc khảo trong vòng 3 ngày kể từ thời điểm điểm thi được Cán bộ Khảo thí công bố chính thức (trạng thái PUBLISHED)."
    }
    ```

#### 2. Tra cứu danh sách đơn phúc khảo (`GET /api/v1/appeals`)
- **Endpoint:** `GET /api/v1/appeals` (Alias: `GET /api/v1/examination-officer/appeals`)
- **Quyền:** `student`, `lecturer`, `examination_officer`, `department_head`, `admin`
- **Query Params:**
  - `status`: `"SUBMITTED_TO_EXAM_OFFICE"` | `"ASSIGNED_TO_LECTURER"` | `"REGRADED_BY_LECTURER"` | `"APPROVED"` | `"REJECTED"`
  - `sessionId`: UUID kỳ thi (tùy chọn)
  - `studentId`: UUID sinh viên (tùy chọn, `student` chỉ được xem đơn của chính mình)
  - `regradeLecturerId`: UUID giảng viên chấm lại (tùy chọn)
- **Response 200 OK:** Danh sách `IReadOnlyList<AppealDetailResponse>` chi tiết.

#### 3. Bước 2/5 — Cán bộ Khảo thí lấy gợi ý phân bổ chấm lại định mức $\le 24$ bài/GV (`GET /api/v1/examination-officer/appeals/propose-allocation`)
- **Endpoint:** `GET /api/v1/examination-officer/appeals/propose-allocation` (Aliases: `GET /api/v1/examination-officer/appeals/allocation-proposal`, `GET /api/v1/appeals/allocation-proposal`)
- **Quyền:** `examination_officer`, `admin`
- **Mô tả & Thuật toán Phân bổ Tham lam (Greedy Min-Load Balancing — R2/R7):**
  1. **Định mức trần bất biến:** Mỗi giảng viên nhận tối đa không quá 24 bài phúc khảo (`MaxRegradePapersPerLecturer = 24`).
  2. **Loại trừ Giám khảo ban đầu:** Tuyệt đối không phân công giảng viên đã tham gia chấm ca thi ban đầu (`real_exam_session_shifts.examiner_user_id`) để bảo đảm tính độc lập, khách quan 100%.
  3. **Thuật toán Cân bằng Tải:**
     - *Trường hợp 1 (Đủ định mức: $N \le G \times 24$):* Lấy danh sách giảng viên đủ điều kiện thuộc bộ môn, sắp xếp tăng dần theo số bài phúc khảo đang thụ lý (`currentWorkload`). Lần lượt gán đơn cho giảng viên có tải thấp nhất cho đến khi hết đơn.
     - *Trường hợp 2 (Vượt định mức: $N > G \times 24$):* Phân bổ tối đa 24 bài cho mỗi giảng viên có sẵn, các đơn vượt ngưỡng được giữ lại trong danh sách chờ (`unassignedAppealsCount`), đồng thời hệ thống gửi cảnh báo yêu cầu Cán bộ Khảo thí phối hợp Trưởng Bộ Môn bổ sung thêm Giảng viên chuyên môn.
     - *Chống chia lẻ vụn vặt:* Thuật toán ưu tiên gom cụm tối thiểu $\ge 3$ bài/GV để giảng viên tập trung thẩm định, tránh phân tán lắt nhắt 1 bài/người (trừ khi tổng số đơn tồn $< 3$).
- **Query Params:** `sessionId`: UUID kỳ thi (tùy chọn), `courseId`: UUID môn học (tùy chọn).
- **Response 200 OK:**
```json
{
  "totalPendingAppeals": 12,
  "eligibleLecturersCount": 4,
  "maxQuotaPerLecturer": 24,
  "unassignedAppealsCount": 0,
  "proposedAssignments": [
    {
      "appealId": "dddddddd-0000-0000-0000-000000000001",
      "ticketId": "cccccccc-0000-0000-0000-000000000001",
      "studentCode": "SE170001",
      "studentName": "Lê Vũ Hoàng",
      "recommendedLecturerId": "33333333-0000-0000-0000-000000000002",
      "recommendedLecturerName": "ThS. Nguyễn Trọng Tốt",
      "currentWorkload": 3,
      "maxQuota": 24,
      "reason": "Giảng viên bộ môn SE, không tham gia chấm ban đầu của ca thi này, tải công việc thấp nhất (3/24 bài)."
    }
  ]
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `403 Forbidden`: Người dùng không có vai trò `examination_officer` hoặc `admin`.

#### 4. Bước 3/5 — Cán bộ Khảo thí phân công Giảng viên chấm lại hàng loạt hoặc đơn lẻ
- **Endpoint phân công hàng loạt:** `POST /api/v1/examination-officer/appeals/batch-assign` (Alias: `POST /api/v1/appeals/batch-assign`)
- **Endpoint phân công đơn lẻ:** `POST /api/v1/examination-officer/appeals/{id}/assign-lecturer` (Alias: `PUT /api/v1/appeals/{id}/assign-lecturer`)
- **Quyền:** `examination_officer`, `admin`
- **Mô tả:** Cán bộ Khảo thí duyệt danh sách phân công (từ gợi ý tự động hoặc điều chỉnh tay) và xác nhận phân công Giảng viên chấm lại. Hệ thống kiểm tra ràng buộc quota $\le 24$ bài/GV, loại trừ giám khảo chấm ban đầu, chuyển trạng thái đơn sang `ASSIGNED_TO_LECTURER`, và tự động gửi thông báo in-app (FE-11) tới Giảng viên được phân công.
- **Request Body DTO (`BatchAssignAppealRequest` — hỗ trợ đồng thời `lecturerId` hoặc `regradeLecturerId`):**
```json
{
  "assignments": [
    {
      "appealId": "dddddddd-0000-0000-0000-000000000001",
      "lecturerId": "33333333-0000-0000-0000-000000000002",
      "regradeLecturerId": "33333333-0000-0000-0000-000000000002"
    }
  ]
}
```
- **Response 200 OK (`BatchAssignAppealResponse`):**
```json
{
  "assignedCount": 1,
  "failedCount": 0,
  "assignedAppeals": [
    {
      "appealId": "dddddddd-0000-0000-0000-000000000001",
      "ticketId": "cccccccc-0000-0000-0000-000000000001",
      "status": "ASSIGNED_TO_LECTURER",
      "regradeLecturerId": "33333333-0000-0000-0000-000000000002",
      "assignedByOfficerId": "11111111-0000-0000-0000-000000000004",
      "assignedAt": "2026-10-26T09:30:00Z"
    }
  ]
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: Danh sách phân công `assignments` rỗng.
  - `403 Forbidden`: Người gọi không có vai trò `examination_officer` hoặc `admin`.
  - `422 Unprocessable Entity`: Vi phạm quy chế khảo thí (Giảng viên được phân công vượt quá định mức 24 bài, hoặc Giảng viên được chọn chính là Giám khảo đã chấm ca thi ban đầu):
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.21",
      "title": "Unprocessable Entity",
      "status": 422,
      "detail": "Không thể phân công Giảng viên đã tham gia chấm ca thi ban đầu (examinerUserId) để bảo đảm tính độc lập khách quan."
    }
    ```

#### 5. Bước 4/5 — Giảng viên được phân công chấm lại độc lập trên Evidence Panel (`PUT /api/v1/lecturer/appeals/{id}/regrade`)
- **Endpoint:** `PUT /api/v1/lecturer/appeals/{id}/regrade` (Alias: `PUT /api/v1/appeals/{id}/regrade`)
- **Quyền:** `lecturer` (chính xác là giảng viên được phân công `regrade_lecturer_id`)
- **Mô tả:** Giảng viên mở Evidence Panel trên Lecturer Dashboard, nghe lại file ghi âm bất biến `STT_MSSV.webm` trên Cloudflare R2 bằng Waveform Player (1.0x–1.5x), đối chiếu bản bóc băng Whisper STT gốc và nhập điểm đề xuất mới (`proposedScore`) kèm biên bản giải trình chi tiết (`lecturerNotes` $\ge 10$ ký tự). Chuyển trạng thái đơn sang `REGRADED_BY_LECTURER`.
- **Request Body DTO (`RegradeAppealRequest` — hỗ trợ đồng thời `newScore` / `proposedScore` và `reviewNotes` / `lecturerNotes`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `newScore` (Alias: `proposedScore`) | `numeric(4,2)` | Bắt buộc | `0.00 <= value <= 10.00` | Điểm số do Giảng viên chấm lại đề xuất sau khi nghe lại audio R2 |
| `reviewNotes` (Alias: `lecturerNotes`) | `text` | Bắt buộc | Tối thiểu 10 ký tự | Biên bản giải trình căn cứ điều chỉnh/giữ nguyên điểm số |

```json
{
  "newScore": 9.00,
  "proposedScore": 9.00,
  "reviewNotes": "Sau khi nghe lại đoạn âm thanh 01:25-02:10 trên Waveform Player, sinh viên đã giải thích chính xác cơ chế Scoped Service Provider trong ASP.NET Core. Đề xuất tăng 0.5 điểm cho tiêu chí 2.",
  "lecturerNotes": "Sau khi nghe lại đoạn âm thanh 01:25-02:10 trên Waveform Player, sinh viên đã giải thích chính xác cơ chế Scoped Service Provider trong ASP.NET Core. Đề xuất tăng 0.5 điểm cho tiêu chí 2."
}
```
- **Response 200 OK:**
```json
{
  "id": "dddddddd-0000-0000-0000-000000000001",
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "status": "REGRADED_BY_LECTURER",
  "proposedScore": 9.00,
  "lecturerNotes": "Sau khi nghe lại đoạn âm thanh 01:25-02:10 trên Waveform Player...",
  "updatedAt": "2026-10-26T15:30:00Z"
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `lecturerNotes` dưới 10 ký tự hoặc `proposedScore` nằm ngoài khoảng `0.00–10.00`.
  - `403 Forbidden`: Giảng viên gọi API không phải người được Cán bộ Khảo thí phân công thụ lý đơn này:
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
      "title": "Forbidden",
      "status": 403,
      "detail": "Bạn không phải Giảng viên được phân công chấm lại đơn phúc khảo này."
    }
    ```
  - `404 Not Found`: Không tìm thấy đơn phúc khảo theo `id`.
  - `422 Unprocessable Entity`: Đơn phúc khảo không ở trạng thái `ASSIGNED_TO_LECTURER`.

#### 6. Bước 5/5 — Cán bộ Khảo thí thẩm định & phê duyệt quyết định phúc khảo cuối cùng (`POST /api/v1/examination-officer/appeals/{id}/decision`)
- **Endpoint:** `POST /api/v1/examination-officer/appeals/{id}/decision` (Aliases: `PUT /api/v1/examination-officer/appeals/{id}/decision`, `POST /api/v1/appeals/{id}/decision`, `PUT /api/v1/appeals/{id}/decision`)
- **Quyền:** `examination_officer`, `admin`
- **Mô tả (R2/R7):** Cán bộ Khảo thí xem xét biên bản chấm lại và đề xuất điểm của Giảng viên (`REGRADED_BY_LECTURER`), đối soát Evidence Panel để đưa ra phán quyết cuối cùng:
  - Nếu `decision = "APPROVED"`: Chấp thuận phúc khảo. Cập nhật trạng thái đơn thành `APPROVED`. Kích hoạt **đường ngoại lệ hợp lệ duy nhất của `OneWayLockInterceptor`**, mở khóa ghi điểm mới `finalScore` vào vé thi `student_exam_tickets`, chuyển trạng thái vé sang `AUDITED`, tự động gửi thông báo in-app cho Sinh viên và Trưởng Bộ Môn để giám sát chuyên môn.
  - Nếu `decision = "REJECTED"`: Bác bỏ yêu cầu phúc khảo, giữ nguyên điểm thi ban đầu, ghi nhận lý do tại `decisionReason`, trạng thái đơn thành `REJECTED`.
- **Request Body DTO (`DecideAppealRequest` — hỗ trợ đồng thời `reviewNotes` / `decisionReason` và `proposedScore` / `finalScore`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Giá trị | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `decision` | `string` | Bắt buộc | `"APPROVED"` hoặc `"REJECTED"` | Phán quyết của Cán bộ Khảo thí |
| `reviewNotes` (Alias: `decisionReason`) | `text` | Bắt buộc | Tối thiểu 10 ký tự | Nhận xét, căn cứ pháp lý & lý do phê chuẩn/bác bỏ |
| `proposedScore` (Alias: `finalScore`) | `numeric(4,2)` | Bắt buộc nếu APPROVED | `0.00 <= value <= 10.00` | Điểm số chính thức sau phúc khảo ghi đè vào vé thi |

```json
{
  "decision": "APPROVED",
  "reviewNotes": "Đồng ý với biên bản giải trình của ThS. Tốt sau khi kiểm tra file ghi âm R2 và đối soát Evidence Panel. Chấp thuận điều chỉnh điểm chính thức.",
  "decisionReason": "Đồng ý với biên bản giải trình của ThS. Tốt sau khi kiểm tra file ghi âm R2 và đối soát Evidence Panel. Chấp thuận điều chỉnh điểm chính thức.",
  "proposedScore": 9.00,
  "finalScore": 9.00
}
```
- **Response 200 OK:**
```json
{
  "id": "dddddddd-0000-0000-0000-000000000001",
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "status": "APPROVED",
  "decisionByOfficerId": "11111111-0000-0000-0000-000000000004",
  "decisionReason": "Đồng ý với biên bản giải trình của ThS. Tốt...",
  "finalScore": 9.00,
  "isOneWayLockUnlocked": true,
  "updatedAt": "2026-10-27T09:15:00Z"
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `decision` không phải `"APPROVED"` hoặc `"REJECTED"`, hoặc thiếu `finalScore` khi `APPROVED`.
  - `403 Forbidden`: Người gọi không có vai trò `examination_officer` hoặc `admin`.
  - `404 Not Found`: Không tìm thấy đơn phúc khảo theo `id`.
  - `422 Unprocessable Entity`: Đơn phúc khảo chưa được Giảng viên chấm lại (không ở trạng thái `REGRADED_BY_LECTURER`):
    ```json
    {
      "type": "https://tools.ietf.org/html/rfc9110#section-15.5.21",
      "title": "Unprocessable Entity",
      "status": 422,
      "detail": "Đơn phúc khảo phải được Giảng viên hoàn tất chấm lại (trạng thái REGRADED_BY_LECTURER) trước khi Cán bộ Khảo thí ra quyết định."
    }
    ```

#### 7. Sinh viên xác nhận nhận điểm trên Student Portal
- **Endpoint:** `POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade`
- **Quyền:** `student` (chính chủ sở hữu vé thi)
- **Mô tả:** Sau khi điểm thi được công bố, sinh viên xem chi tiết điểm và ấn "Xác nhận nhận điểm" nếu đồng ý với kết quả, chuyển trạng thái vé sang `ACKNOWLEDGED`. Nếu không đồng ý, sinh viên nộp đơn phúc khảo nội bộ qua Bước 1 (`POST /api/v1/student/appeals`).
- **Request Body:**
```json
{
  "acknowledgement": true,
  "notes": "Em đồng ý với kết quả đánh giá vấn đáp của Giảng viên."
}
```
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentAcknowledgementStatus": "ACKNOWLEDGED",
  "acknowledgedAt": "2026-10-25T16:30:00Z",
  "message": "Sinh viên đã xác nhận đồng ý với điểm số chính thức thành công."
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `403 Forbidden`: Sinh viên không phải là chủ sở hữu vé thi.
  - `422 Unprocessable Entity`: Vé thi chưa ở trạng thái công bố điểm `PUBLISHED`.

---

### 5.11. Hộp thư Thông báo trong Ứng dụng (In-App Notifications) — FE-11
*(Phân hệ CSDL: `notifications`)*

Hộp thư thông báo trong ứng dụng phục vụ hiển thị chuông thông báo (Bell Icon) cho 6 vai trò người dùng (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`) — **chốt R2 No-SMTP (`AZ-N18`):** thay thế hoàn toàn gửi email ngoài (kể cả thông báo đặt lại mật khẩu tạm `mustChangePassword = true` do Admin xử lý qua `POST /api/v1/admin/users/{id}/reset-password`), hỗ trợ 5 nhóm sự kiện chính:
1. `EXAM_SCHEDULE_PUBLISHED`: Lịch thi và danh sách ca thi được công bố.
2. `EXAM_GRADE_PUBLISHED`: Điểm thi chính thức của môn thi được Giảng viên công bố.
3. `APPEAL_LECTURER_ASSIGNED`: Giảng viên được Cán bộ Khảo thí phân công chấm lại đơn phúc khảo.
4. `QUESTION_REVIEW_SUBMITTED`: Trưởng Bộ Môn nhận được câu hỏi dự thảo do Giảng viên gửi duyệt.
5. `QUESTION_NEEDS_REVISION`: Giảng viên nhận được yêu cầu hiệu chỉnh câu hỏi từ Trưởng Bộ Môn.

#### 1. Lấy danh sách thông báo của người dùng
- **Endpoint:** `GET /api/v1/notifications`
- **Quyền:** Authenticated (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`)
- **Query Params:**
  - `unreadOnly`: `boolean` (mặc định `false`, nếu `true` chỉ lấy thông báo chưa đọc).
  - `page`: `int` (mặc định 1).
  - `pageSize`: `int` (mặc định 20, tối đa 50).
- **Response 200 OK:**
```json
{
  "totalCount": 5,
  "unreadCount": 2,
  "page": 1,
  "pageSize": 20,
  "items": [
    {
      "id": "eeeeeeee-0000-0000-0000-000000000001",
      "title": "Điểm thi vấn đáp đã được công bố",
      "message": "Điểm thi môn PRN231 - Ca 1 Sáng đã được Giảng viên công bố chính thức. Sinh viên vui lòng kiểm tra và xác nhận điểm hoặc gửi đơn phúc khảo trong vòng 3 ngày.",
      "type": "EXAM_GRADE_PUBLISHED",
      "isRead": false,
      "metadata": {
        "ticketId": "cccccccc-0000-0000-0000-000000000001",
        "courseCode": "PRN231",
        "shiftId": "bbbbbbbb-0000-0000-0000-000000000001"
      },
      "createdAt": "2026-10-25T15:00:00Z",
      "readAt": null
    },
    {
      "id": "eeeeeeee-0000-0000-0000-000000000002",
      "title": "Phân công chấm lại đơn phúc khảo",
      "message": "Cán bộ Khảo thí đã phân công bạn thẩm định lại đơn phúc khảo của sinh viên Lê Vũ Hoàng (SE170001) môn PRN231.",
      "type": "APPEAL_LECTURER_ASSIGNED",
      "isRead": false,
      "metadata": {
        "appealId": "dddddddd-0000-0000-0000-000000000001",
        "ticketId": "cccccccc-0000-0000-0000-000000000001"
      },
      "createdAt": "2026-10-26T10:00:00Z",
      "readAt": null
    }
  ]
}
```

#### 2. Đánh dấu một thông báo đã đọc
- **Endpoint:** `PUT /api/v1/notifications/{id}/read`
- **Quyền:** Authenticated (chính chủ sở hữu thông báo)
- **Response 200 OK:**
```json
{
  "id": "eeeeeeee-0000-0000-0000-000000000001",
  "isRead": true,
  "readAt": "2026-10-25T15:05:00Z"
}
```
- **Response 404 Not Found:** Nếu không tìm thấy thông báo hoặc thông báo không thuộc người dùng hiện tại.

#### 3. Đánh dấu tất cả thông báo đã đọc
- **Endpoint:** `PUT /api/v1/notifications/read-all`
- **Quyền:** Authenticated
- **Response 200 OK:**
```json
{
  "updatedCount": 2,
  "message": "Đã đánh dấu tất cả thông báo là đã đọc."
}
```

---

### 5.12. Giám thị Phòng Lab (`/api/v1/proctor/*` — R4) & Dashboard Giảng viên
*(Phân hệ CSDL: `student_exam_tickets`, `exam_anti_cheat_logs`)*

#### 1. Tra cứu sơ đồ ghế ngồi phòng Lab theo `maxSeats` (`GET /api/v1/proctor/shifts/{id}/attendance`)
- **Endpoint:** `GET /api/v1/proctor/shifts/{id}/attendance` (Alias: `GET /api/v1/proctor/shifts/{id}/seats`)
- **Quyền:** `proctor`, `lecturer`, `department_head`, `admin`
- **Mô tả:** Giám thị phòng Lab tra cứu sơ đồ ghế ngồi thời gian thực của ca thi (`1..maxSeats`, tối đa 40 máy), bao gồm thông tin thí sinh, trạng thái vé thi (`SCHEDULED`, `IN_PROGRESS`, `SUBMITTED`, v.v.), địa chỉ `ip_address` máy trạm và trạng thái có mặt (`isPresent`).

#### 2. Điểm danh ghế ngồi `1..maxSeats` phòng Lab (`PUT /api/v1/proctor/tickets/{id}/attendance`)
- **Endpoint:** `PUT /api/v1/proctor/tickets/{id}/attendance` (Aliases: `POST /api/v1/proctor/tickets/{id}/check-in`, `POST /api/v1/proctor/shifts/{shiftId}/attendance`)
- **Quyền:** `proctor`, `admin`
- **Mô tả (R4):** Giám thị phòng Lab (`proctor`) CHỈ có quyền điểm danh số thứ tự ghế (`SeatNumber` thuộc `1..maxSeats`, tối đa 40) đối chiếu thẻ Sinh viên / CCCD thực tế tại phòng thi. Hệ thống kiểm tra chống trùng số ghế trong cùng ca thi (`409 Conflict` / `Proctor.SeatConflict` nếu ghế đã có thí sinh khác). **Cắt bỏ hoàn toàn các quyền hạn dư thừa:** CẤM mở/đóng ca thi, CẤM xuất bản đề, CẤM gỡ niêm phong IP máy trạm, CẤM reset máy trạm, CẤM import danh sách sinh viên, CẤM đình chỉ gán 0đ vào `LecturerAudit`, CẤM xem điểm AI hay sửa điểm.
- **Request Body:**
```json
{
  "isPresent": true,
  "seatNumber": 1,
  "ipAddress": "192.168.1.101",
  "note": "Đã đối chiếu thẻ SV và CCCD khớp thông tin tại ghế số 01."
}
```
- **Response 200 OK:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "seatNumber": 1,
  "isPresent": true,
  "ipAddress": "192.168.1.101",
  "note": "Đã đối chiếu thẻ SV và CCCD khớp thông tin tại ghế số 01."
}
```

#### 3. Báo cáo vi phạm an ninh phòng thi (`POST /api/v1/proctor/shifts/{id}/violations` + `AntiCheatHub`)
- **Endpoint:** `POST /api/v1/proctor/shifts/{id}/violations`
- **Quyền:** `proctor`, `admin`
- **Mô tả (R4):** Giám thị ghi nhận trực tiếp các hành vi vi phạm an ninh phòng thi vào bảng `exam_anti_cheat_logs` và phát cảnh báo thời gian thực qua **`/hubs/anti-cheat` (`AntiCheatHub`)** (thí sinh mang điện thoại, nhìn bài người khác, không tuân thủ chỉ dẫn, v.v.). Biên bản được lưu trữ vĩnh viễn phục vụ Hội đồng kỷ luật và đối soát phúc khảo.
- **Request Body:**
```json
{
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentId": "aaaaaaa1-0000-0000-0000-000000000001",
  "eventType": "MANUAL_PROCTOR_REPORT",
  "severity": "HIGH",
  "details": "Thí sinh có hành vi sử dụng điện thoại di động trong giờ thi tại vị trí ghế 01."
}
```
- **Response 201 Created:**
```json
{
  "logId": "ffffffff-0000-0000-0000-000000000001",
  "shiftId": "bbbbbbbb-0000-0000-0000-000000000001",
  "ticketId": "cccccccc-0000-0000-0000-000000000001",
  "studentId": "aaaaaaa1-0000-0000-0000-000000000001",
  "eventType": "MANUAL_PROCTOR_REPORT",
  "severity": "HIGH",
  "details": "Thí sinh có hành vi sử dụng điện thoại di động...",
  "loggedAt": "2026-11-15T08:15:00Z"
}
```
- **Mã lỗi RFC 7807 Problem Details:**
  - `400 Bad Request`: `eventType` hoặc `severity` không hợp lệ (`severity` phải là `LOW`, `MEDIUM`, `HIGH`, `CRITICAL`).
  - `403 Forbidden`: Người dùng không có vai trò `proctor` hoặc `admin`.
  - `404 Not Found`: Không tìm thấy ca thi (`shiftId`) hoặc vé thi (`ticketId`).
  - `422 Unprocessable Entity`: Mô tả vi phạm `details` để trống.

#### 4. Phân định quyền đình chỉ thi (`POST /api/v1/proctor/tickets/{id}/suspend`)
- **Endpoint:** `POST /api/v1/proctor/tickets/{id}/suspend`
- **Quyền:** `examination_officer,admin` (GIÁM THỊ BỊ CHẶN 403 FORBIDDEN — R4)
- **Mô tả:** Quyết định đình chỉ thi một thí sinh là quyết định pháp lý của Hội đồng thi, chỉ thuộc thẩm quyền của Cán bộ Khảo thí (`examination_officer`) hoặc Quản trị viên (`admin`). Giám thị phát hiện vi phạm chỉ được phép báo cáo qua endpoint `/violations`.
- **Response 403 Forbidden (khi Giám thị gọi):**
```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.4",
  "title": "Forbidden",
  "status": 403,
  "detail": "Giám thị phòng thi (proctor) không có thẩm quyền đình chỉ thi thí sinh. Vui lòng lập biên bản vi phạm qua POST /api/v1/proctor/shifts/{id}/violations để Cán bộ Khảo thí xem xét."
}
```

---

### 5.13. Chuỗi Phân Cấp Học Thuật 4 Cấp & Tự Tham Gia Lớp Học Phần Có Khóa Tương Tranh (R5)
*(Phân hệ CSDL: `semesters`, `courses`, `course_lecturers`, `classes`, `class_enrollments`)*

#### 1. Cấp 1 — Admin gán Trưởng Bộ Môn vào quản lý môn học (`PUT /api/v1/admin/courses/{id}/assign-department-head`)
- **Endpoint:** `PUT /api/v1/admin/courses/{id}/assign-department-head`
- **Quyền:** `admin`
- **Mô tả:** Sau khi tạo Học kỳ (`semesters`) và Môn học (`courses`), Admin gán một Trưởng Bộ Môn (`department_head`) phụ trách chuyên môn cho môn học (`courses.department_head_user_id`).
- **Request Body:**
```json
{
  "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005"
}
```
- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "departmentHeadUserId": "e4c5b2a1-0001-4000-8000-000000000005",
  "updatedAt": "2026-10-01T08:00:00Z",
  "message": "Đã gán Trưởng Bộ Môn phụ trách môn học thành công."
}
```

#### 2. Cấp 2 — Trưởng Bộ Môn phân công nhiều Giảng viên vào môn học (`POST /api/v1/department-head/courses/{id}/lecturers`)
- **Endpoint:** `POST /api/v1/department-head/courses/{id}/lecturers`
- **Quyền:** `department_head`, `admin`
- **Mô tả:** Trưởng Bộ Môn phân công một hoặc nhiều Giảng viên (`lecturer`) vào giảng dạy và biên soạn câu hỏi cho môn học thông qua bảng liên kết chuẩn 3NF `course_lecturers` (mở quyền cho các giảng viên này đọc danh sách CLO active `GET /api/v1/courses/{id}/clos?activeOnly=true`).
- **Request Body:**
```json
{
  "lecturerUserIds": [
    "e4c5b2a1-0001-4000-8000-000000000002",
    "e4c5b2a1-0001-4000-8000-000000000003"
  ]
}
```
- **Response 200 OK:**
```json
{
  "courseId": "22222222-0000-0000-0000-000000000001",
  "assignedCount": 2,
  "lecturerUserIds": [
    "e4c5b2a1-0001-4000-8000-000000000002",
    "e4c5b2a1-0001-4000-8000-000000000003"
  ],
  "message": "Đã phân công danh sách Giảng viên vào môn học (bảng course_lecturers) thành công."
}
```

#### 3. Cấp 3 — Giảng viên tạo Lớp học phần & Quản lý Danh sách Sinh viên (ClassesController.cs)

##### Tạo Lớp học phần mới
- **Endpoint:** `POST /api/v1/lecturer/classes` (Alias: `POST /api/v1/classes`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Mô tả:** Giảng viên được phân công trong môn học hoặc Trưởng BM / Admin tạo Lớp học phần mới. Hệ thống kiểm tra chống mạo danh giảng viên khác (chặn `403 Forbidden` nếu GV truyền `lecturerId` khác tài khoản đăng nhập). Mật khẩu lớp băm chuẩn `PBKDF2-SHA256` (`join_password_hash`). Nếu bỏ trống `joinCode`, hệ thống tự sinh mã 8 ký tự.
- **Request Body (`CreateClassRequest`):**
```json
{
  "code": "SE1801-NET",
  "name": "Lớp PRN231 SE1801 sáng Thứ 2",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "joinCode": "PRN231-SE1801",
  "password": "ClassSecret2026!",
  "maxStudents": 35,
  "allowSelfEnrollment": true,
  "isJoinEnabled": true,
  "courseOfferingId": null
}
```
- **Response 201 Created (`CreateClassResponseDto`):**
```json
{
  "id": "33333333-0000-0000-0000-000000000001",
  "code": "SE1801-NET",
  "name": "Lớp PRN231 SE1801 sáng Thứ 2",
  "joinCode": "PRN231-SE1801",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "hasPassword": true,
  "isJoinEnabled": true,
  "allowSelfEnrollment": true,
  "courseOfferingId": null,
  "createdAt": "2026-10-02T08:00:00Z"
}
```

##### Tạo Lớp học phần gắn với Course Offering
- **Endpoint:** `POST /api/v1/lecturer/course-offerings/{courseOfferingId}/classes`
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Request Body (`CreateCourseOfferingClassRequest`):**
```json
{
  "code": "SE1801-NET",
  "name": "Lớp PRN231 SE1801",
  "password": "ClassSecret2026!",
  "maxStudents": 35,
  "allowSelfEnrollment": true,
  "isJoinEnabled": true
}
```

##### Giảng viên tra cứu, thêm & xóa Sinh viên trong Lớp học phần (Đồng nhất `class_enrollments`)
- **Tra cứu Sinh viên trước khi thêm:** `GET /api/v1/lecturer/classes/students/lookup?q={studentCodeOrEmail}` (Role: `lecturer,department_head,admin`).
- **Thêm Sinh viên vào lớp:** `POST /api/v1/lecturer/classes/{classId}/students` (Alias: `POST /api/v1/classes/{classId}/students`, kiểm tra sĩ số `maxStudents` dưới khóa tương tranh PostgreSQL). Bản ghi ghi danh tạo ra trong bảng **`class_enrollments`** (`status = "enrolled"`) hoàn toàn đồng nhất về cấu trúc và hiệu lực quyền `StudentCourseAccess` với đường Sinh viên tự nhập mật khẩu `POST /api/v1/student/classes/join`.
- **Xóa Sinh viên khỏi lớp:** `DELETE /api/v1/lecturer/classes/{classId}/students/{studentId}` (Alias: `DELETE /api/v1/classes/{classId}/students/{studentId}`).

##### Giảng viên xem danh sách các lớp do mình phụ trách
- **Endpoint:** `GET /api/v1/lecturer/classes` (Alias: `GET /api/v1/classes`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Query Params:** `keyword` (string), `courseId` (Guid?), `semesterId` (Guid?), `courseOfferingId` (Guid?), `lecturerId` (Guid?, dành cho admin/head)
- **Response 200 OK:**
```json
[
  {
    "id": "33333333-0000-0000-0000-000000000001",
    "code": "SE1801-NET",
    "name": "Lớp PRN231 SE1801 sáng Thứ 2",
    "joinCode": "PRN231-SE1801",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "semesterCode": "FA26",
    "courseOfferingId": null,
    "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
    "lecturerName": "Nguyễn Trọng Tốt",
    "enrolledCount": 32,
    "shiftsCount": 2,
    "maxStudents": 35,
    "hasPassword": true,
    "isJoinEnabled": true,
    "allowSelfEnrollment": true,
    "isActive": true,
    "createdAt": "2026-10-02T08:00:00Z"
  }
]
```

##### Sinh viên tìm kiếm & duyệt lớp học phần đang mở
- **Endpoint:** `GET /api/v1/student/classes/search` (Alias: `GET /api/v1/classes/available`, `GET /api/v1/classes/search`)
- **Quyền:** `student`, `lecturer`, `department_head`, `admin`
- **Query Params:** `keyword` (string), `courseId` (Guid?), `semesterId` (Guid?), `courseOfferingId` (Guid?), `lecturerId` (Guid?), `onlyAvailableToJoin` (bool)
- **Mô tả:** Hệ thống tự động tính toán hai trường cờ `isAlreadyEnrolled` và `canJoin = (isActive && isJoinEnabled && allowSelfEnrollment && enrolledCount < maxStudents && !isAlreadyEnrolled)`.
- **Response 200 OK:**
```json
[
  {
    "classId": "33333333-0000-0000-0000-000000000001",
    "classCode": "SE1801-NET",
    "className": "Lớp PRN231 SE1801",
    "joinCode": "PRN231-SE1801",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "semesterCode": "FA26",
    "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
    "lecturerName": "Nguyễn Trọng Tốt",
    "enrolledCount": 28,
    "maxStudents": 35,
    "requiresPassword": true,
    "isJoinEnabled": true,
    "allowSelfEnrollment": true,
    "isActive": true,
    "isAlreadyEnrolled": false,
    "canJoin": true,
    "createdAt": "2026-10-02T08:00:00Z"
  }
]
```

##### Xem chi tiết Lớp học phần (Class Detail)
- **Endpoint:** `GET /api/v1/classes/{id}` (Alias: `GET /api/v1/lecturer/classes/{id}`, `GET /api/v1/student/classes/{id}`)
- **Quyền:** `lecturer`, `student`, `department_head`, `admin`
- **Quy tắc bảo mật 3 lớp:**
  - Nếu caller là `student`: trường `enrolledStudents` bị ẩn tuyệt đối (trả về mảng rỗng `[]`) để bảo vệ dữ liệu cá nhân sinh viên. Ca thi trong lớp (`shifts`) chỉ hiển thị khi sinh viên đã ghi danh (`isAlreadyEnrolled == true`).
  - Nếu caller là `lecturer` nhưng không phải chủ nhiệm lớp và không phải admin/head: chặn `403 Forbidden` ("FORBIDDEN: Giảng viên chỉ được phép xem chi tiết lớp học phần do chính mình phụ trách.").
  - Nếu caller là Giảng viên phụ trách, Trưởng BM hoặc Admin: hiển thị đầy đủ danh sách sinh viên `enrolledStudents` và toàn bộ ca thi `shifts`.
- **Response 200 OK (`ClassDetailDto`):**
```json
{
  "classId": "33333333-0000-0000-0000-000000000001",
  "code": "SE1801-NET",
  "name": "Lớp PRN231 SE1801 sáng Thứ 2",
  "joinCode": "PRN231-SE1801",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "semesterCode": "FA26",
  "courseOfferingId": null,
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "lecturerName": "Nguyễn Trọng Tốt",
  "enrolledCount": 32,
  "maxStudents": 35,
  "hasPassword": true,
  "isJoinEnabled": true,
  "allowSelfEnrollment": true,
  "isActive": true,
  "isAlreadyEnrolled": true,
  "createdAt": "2026-10-02T08:00:00Z",
  "shifts": [
    {
      "id": "77778888-0000-0000-0000-000000000001",
      "shiftName": "Progress Test 1",
      "startTime": "2026-10-15T08:00:00Z",
      "endTime": "2026-10-15T08:30:00Z",
      "status": "scheduled",
      "isLocked": false,
      "participantsCount": 32,
      "submissionsCount": 0,
      "createdAt": "2026-10-14T10:00:00Z"
    }
  ],
  "enrolledStudents": []
}
```

##### Đặt lại mật khẩu lớp hoặc đổi JoinCode
- **Endpoint:** `POST /api/v1/classes/{id}/reset-password` (Alias: `PUT /api/v1/lecturer/classes/{id}/password`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Request Body (`ResetClassPasswordRequest`):**
```json
{
  "newPassword": "NewSecret2026!",
  "newJoinCode": "PRN231-NEW",
  "isJoinEnabled": true
}
```
- **Response 200 OK (`ResetClassPasswordResponseDto`):**
```json
{
  "classId": "33333333-0000-0000-0000-000000000001",
  "code": "SE1801-NET",
  "joinCode": "PRN231-NEW",
  "isJoinEnabled": true,
  "hasPassword": true,
  "updatedAt": "2026-10-15T09:00:00Z",
  "message": "Cập nhật mật khẩu và mã tham gia lớp học phần thành công."
}
```

#### 4. Cấp 4 — Sinh viên tự tham gia Lớp học phần (Có PostgreSQL Advisory Lock Chống Vượt Sĩ Số)

##### Sinh viên tự tham gia Lớp học phần
- **Endpoint:** `POST /api/v1/student/classes/join` (Aliases: `POST /api/v1/classes/join`, `POST /api/v1/classes/{classId}/join`)
- **Quyền:** `student`, `admin`
- **Mô tả & Khóa Tương Tranh Sĩ Số:** Sinh viên tham gia lớp bằng `classId` (khi chọn từ danh sách tìm kiếm) hoặc mã `joinCode` kèm `password` nếu lớp yêu cầu mật khẩu. Để chống race condition khi 100+ sinh viên bấm ghi danh cùng lúc tại phòng học, Backend thực thi **PostgreSQL transaction-scoped advisory lock (`pg_advisory_xact_lock`) định danh theo `classId`** trước khi đếm `enrolledCount` và ghi bản ghi `class_enrollments` (đồng nhất cùng một chuẩn bản ghi `class_enrollments` với đường Giảng viên thêm trực tiếp `POST /api/v1/lecturer/classes/{classId}/students`), cam kết tuyệt đối không bao giờ vượt quá ngưỡng `maxStudents` (khi lớp đã đầy trả lỗi RFC 7807 tức thì). Việc ghi danh thành công vào lớp active đồng thời mở khóa **Enrollment Gate** cho sinh viên truy cập `MF-01` và `MF-02` của môn học.
- **Request Body (`JoinClassRequest`):**
```json
{
  "joinCode": "PRN231-SE1801",
  "password": "ClassSecret2026!",
  "classId": "33333333-0000-0000-0000-000000000001"
}
```
- **Response 200 OK (`JoinClassResponseDto`):**
```json
{
  "classId": "33333333-0000-0000-0000-000000000001",
  "classCode": "SE1801-NET",
  "className": "Lớp PRN231 SE1801 sáng Thứ 2",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseName": "Building Cross-Platform Applications with .NET",
  "semesterId": "11111111-0000-0000-0000-000000000001",
  "semesterCode": "FA26",
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "lecturerName": "Nguyễn Trọng Tốt",
  "enrolledAt": "2026-10-02T09:00:00Z",
  "status": "enrolled",
  "joinMethod": "PASSWORD",
  "courseOfferingId": null
}
```

##### Sinh viên xem danh sách các lớp đã tham gia (My Classes)
- **Endpoint:** `GET /api/v1/student/classes/my-classes` (Alias: `GET /api/v1/classes/my-classes`)
- **Quyền:** `student`, `admin`
- **Query Params:** `studentId` (`Guid?`, chỉ dành cho admin)
- **Response 200 OK:**
```json
[
  {
    "classId": "33333333-0000-0000-0000-000000000001",
    "classCode": "SE1801-NET",
    "className": "Lớp PRN231 SE1801",
    "courseId": "22222222-0000-0000-0000-000000000001",
    "courseCode": "PRN231",
    "courseName": "Building Cross-Platform Applications with .NET",
    "semesterId": "11111111-0000-0000-0000-000000000001",
    "semesterCode": "FA26",
    "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
    "lecturerName": "Nguyễn Trọng Tốt",
    "enrolledAt": "2026-10-02T09:00:00Z",
    "status": "enrolled"
  }
]
```

---

### 5.14. Ca Thi Trong Lớp Theo CLO/Độ Khó, TOTP 5 Phút & Chốt Điểm `FINALIZED` (In-Class Formative Exam Shifts — R6 / MF-05)
*(Phân hệ CSDL: `in_class_exam_shifts`, `in_class_shift_passwords`, `in_class_shift_participants`, `in_class_exam_submissions` — **Zero-R2**)*

> [!IMPORTANT]
> **Trạng thái Đồng bộ Hợp đồng `MF-05`:**
> Hợp đồng `SELECTED_CLOS` + `selectedDifficulties` + `GET .../pool-stats` dưới đây đã đồng bộ triển khai trên cả **Backend & Frontend**; các ca thi lịch sử cũ lưu `SELECTED_POOL` tiếp tục đọc và vận hành tương thích ngược an toàn.

#### Quy chuẩn Kiến trúc Bất biến của Ca Thi Trong Lớp (MF-05 v6.4):
1. **Quyền sở hữu độc quyền của Giảng viên phụ trách lớp (`Class.LecturerId == actorId`):** Chỉ **Giảng viên trực tiếp đứng lớp (`classes.lecturer_id == actorId`)** mới được phép xem thống kê nguồn đề, tạo, cập nhật, xóa, kích hoạt, đóng, lấy mã OTP, xem bài nộp, hậu kiểm sửa điểm và chốt sổ điểm cho ca thi của lớp đó. Giảng viên khác — kể cả cùng dạy môn học đó trong `course_lecturers` — đều bị từ chối với mã **`HTTP 403 Forbidden`** chuẩn RFC 7807.
2. **Thiết kế nguồn đề theo CLO & Độ khó (`ALL_COURSE_BANK | SELECTED_CLOS`):** Chỉ bốc câu hỏi từ kho **`practice_questions`** (`approvalStatus == "APPROVED"` và `isActive == true`, cô lập 100% khỏi `exam_questions`). Trên form/API tạo ca mới **bỏ hoàn toàn việc chọn từng câu hỏi lẻ (`selectedQuestionIds`)**; các ca thi lịch sử cũ lưu `"SELECTED_POOL"` trong CSDL vẫn được giữ đọc và vận hành tương thích ngược bình thường.
3. **Mật khẩu TOTP 6 ký tự xoay vòng 5 phút (300 giây) & Anti-Collision:** Mã 6 ký tự xoay vòng mỗi 300s kèm Grace Period 30–60s (`in_class_shift_passwords`). Khi sinh viên nhập OTP thành công, hệ thống phân bổ cố định `totalQuestionsPerStudent` (`1..10`) câu cân bằng đều giữa các CLO & độ khó đã chọn, ưu tiên tần suất xuất hiện thấp nhất trong ca (**Anti-Collision**), lưu vào `in_class_shift_participants.assigned_question_ids` (gọi `resume` giữ nguyên bộ câu cố định).
4. **Zero-R2 & Bù điểm Follow-up `ComputeEffectiveQuestionScore`:** Tuyệt đối không lưu file âm thanh lên Cloudflare R2. Câu hỏi phụ sinh theo ngữ cảnh (có cổng chống từ chối trả lời / chống đọc vẹt); trả lời câu phụ được bù điểm theo **`ComputeEffectiveQuestionScore`** ($\ge$ điểm câu chính), bấm **Bỏ qua** giữ nguyên điểm câu chính.
5. **Chấm Song Song `x12` & Quy tắc Hiển thị Điểm `MF-05` Cho Sinh Viên Trước/Sau `FINALIZED` (CỰC KỲ QUAN TRỌNG):**
   - `GradingQueueWorker` (`MaxDegreeOfParallelism = 12`) chấm song song (`AI_GRADED`) và đẩy điểm thời gian thực qua **`/hubs/in-class-shift` (`InClassShiftHub`)** cho **Giảng viên phụ trách lớp** theo dõi trực tiếp và hậu kiểm (`AUDITED`).
   - Đối với **Sinh viên**: khi đang thi (khi ca thi chưa chốt sổ `status != "FINALIZED"`, `isLocked == false`), Sinh viên **chỉ thấy tiến trình trạng thái `đã nộp / đang chấm / đã chấm` (`SUBMITTED` / `GRADING` / `AI_GRADED`) + câu hỏi phụ (nếu có)**, còn con số điểm **`aiScore`, `finalScore` và nhận xét của Sinh viên bắt buộc ẩn (`null`)** và **chỉ hiển thị sau khi Giảng viên bấm Chốt điểm** (`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` $\to$ `status == "FINALIZED"`, `isLocked = true`).

#### 0. Thống kê nguồn câu hỏi hợp lệ trước khi tạo ca (`GET /api/v1/lecturer/in-class-shifts/pool-stats`)
- **Endpoint:** `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId={classId}` (Alias: `GET /api/v1/in-class-shifts/pool-stats?classId={classId}`)
- **Quyền:** `lecturer` (**bắt buộc `Class.LecturerId == actorId`**; giảng viên khác bị chặn `403 Forbidden`)
- **Mô tả:** Cung cấp số lượng câu hỏi khả dụng theo từng mức độ khó (`easy`, `medium`, `hard`, `total`) của toàn ngân hàng môn học và của từng chuẩn đầu ra `CourseClo` active thuộc môn học của lớp `classId`. Chỉ đếm các bản ghi trong `practice_questions` thỏa đồng thời `approvalStatus == "APPROVED"` và `isActive == true`; danh sách `clos` chỉ gồm các `CourseClo` đang active (`is_active == true`) của môn.
- **Response 200 OK (`InClassQuestionPoolStatsResponse`):**
```json
{
  "classId": "33333333-0000-0000-0000-000000000001",
  "courseId": "22222222-0000-0000-0000-000000000001",
  "courseCode": "PRN231",
  "courseBankCounts": {
    "easy": 14,
    "medium": 16,
    "hard": 10,
    "total": 40
  },
  "clos": [
    {
      "cloId": "33333333-0000-0000-0000-000000000001",
      "cloCode": "CLO1",
      "description": "Hiểu và giải thích các nguyên lý Clean Architecture, SOLID và Design Patterns trong .NET",
      "counts": {
        "easy": 5,
        "medium": 6,
        "hard": 3,
        "total": 14
      }
    },
    {
      "cloId": "33333333-0000-0000-0000-000000000002",
      "cloCode": "CLO2",
      "description": "Áp dụng Entity Framework Core và CQRS để xây dựng tầng Data Access tối ưu",
      "counts": {
        "easy": 4,
        "medium": 5,
        "hard": 4,
        "total": 13
      }
    }
  ]
}
```

#### 1. Giảng viên tạo, cập nhật, kích hoạt & đóng Ca thi trong lớp (`POST /api/v1/lecturer/in-class-shifts`)
- **Endpoint tạo mới:** `POST /api/v1/lecturer/in-class-shifts` (Alias: `POST /api/v1/in-class-shifts`)
- **Endpoint cập nhật / xóa (trước khi có SV tham gia — bảo vệ bởi `ShiftMutationGuard`):** `PUT /api/v1/lecturer/in-class-shifts/{id}` & `DELETE /api/v1/lecturer/in-class-shifts/{id}` (`204 No Content`, vi phạm trả `409 Conflict`)
- **Endpoint kích hoạt chiếu OTP / đóng ca:** `POST /api/v1/lecturer/in-class-shifts/{id}/activate` & `POST /api/v1/lecturer/in-class-shifts/{id}/close`
- **Quyền:** `lecturer` (**chỉ Giảng viên trực tiếp phụ trách lớp `Class.LecturerId == actorId`**; giảng viên khác bị chặn `HTTP 403 Forbidden`)
- **Bảng Đặc tả DTO Tạo Ca Mới (`CreateInClassShiftRequest`):**
| Thuộc tính | Kiểu dữ liệu | Bắt buộc / Nullable | Ràng buộc / Enum | Mô tả nghiệp vụ |
|:---|:---|:---:|:---|:---|
| `classId` | `Guid` | Bắt buộc | Lớp active do `actorId` phụ trách | Định danh lớp học phần (`classes.id`) |
| `shiftName` | `string` | Bắt buộc | `1..150` ký tự | Tên ca kiểm tra vấn đáp trong lớp |
| `description` | `string?` | Nullable | Tùy chọn | Ghi chú hướng dẫn làm bài |
| `startTime` | `DateTime` | Bắt buộc | ISO 8601 UTC | Thời điểm mở ca |
| `endTime` | `DateTime` | Bắt buộc | `endTime > startTime` | Thời điểm đóng ca |
| `examDurationMinutes` | `int` | Bắt buộc / Tùy chọn | Mặc định `20` phút (alias `durationMinutes`) | Thời gian làm bài cá nhân của từng sinh viên |
| `questionPoolMode` | `string` | Bắt buộc | **`"ALL_COURSE_BANK" \| "SELECTED_CLOS"`** | Chế độ nguồn đề (bỏ truyền `selectedQuestionIds` khi tạo ca mới; ca cũ `"SELECTED_POOL"` chỉ giữ tương thích ngược khi đọc) |
| `totalQuestionsPerStudent` | `int` | Bắt buộc | **`1 <= value <= 10`** | Số câu hỏi chính cố định phân bổ cho mỗi sinh viên |
| `selectedDifficulties` | `string[]` | Bắt buộc | Mảng không rỗng $\subseteq$ **`["easy", "medium", "hard"]`** | Các mức độ khó được phép bốc đề |
| `selectedCloIds` | `Guid[]` | Theo chế độ | **Bắt buộc không rỗng khi `"SELECTED_CLOS"`** | Danh sách ID `CourseClo` active cần kiểm tra (khi `"ALL_COURSE_BANK"` truyền `[]` hoặc `null`) |
| `hasFollowUp` | `bool` | Bắt buộc | `true` \| `false` | Bật/tắt hỏi câu phụ theo ngữ cảnh |
| `maxFollowUpQuestions` | `int` | Khi `hasFollowUp` | **`1 <= value <= 5`**, mặc định `2` | Số câu hỏi phụ tối đa trên mỗi câu chính |
| `transcriptBufferSeconds` | `int` | Tùy chọn | `10..300`, mặc định `60` | Thời gian đệm hiệu đính transcript |
| `allowTranscriptEdit` | `bool` | Tùy chọn | Mặc định `true` | Cho phép sinh viên sửa thuật ngữ STT trước khi nộp |

- **Ràng buộc Nghiệp vụ trả `422 Unprocessable Entity` (RFC 7807):**
  1. Khi `questionPoolMode == "SELECTED_CLOS"` nhưng **`selectedCloIds.length > totalQuestionsPerStudent`** (số câu mỗi sinh viên nhỏ hơn số CLO bắt buộc phải phủ).
  2. Khi kho `practice_questions` (`APPROVED` + `isActive`) **thiếu câu hỏi hợp lệ ở bất kỳ CLO hoặc mức độ khó nào đã chọn** — Backend trả `422 Unprocessable Entity` **báo cụ thể mã CLO / mức độ khó đang thiếu câu, tuyệt đối KHÔNG tự ý bốc câu ngoài CLO hoặc ngoài mức độ khó đã chọn để bù**.

- **Request Body mẫu (`SELECTED_CLOS`):**
```json
{
  "classId": "33333333-0000-0000-0000-000000000001",
  "shiftName": "Progress Test 1 - Clean Architecture & EF Core",
  "description": "Kiểm tra vấn đáp giữa kỳ theo CLO1 và CLO2",
  "startTime": "2026-10-15T08:00:00Z",
  "endTime": "2026-10-15T09:00:00Z",
  "examDurationMinutes": 15,
  "questionPoolMode": "SELECTED_CLOS",
  "totalQuestionsPerStudent": 4,
  "selectedDifficulties": ["easy", "medium", "hard"],
  "selectedCloIds": [
    "33333333-0000-0000-0000-000000000001",
    "33333333-0000-0000-0000-000000000002"
  ],
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "transcriptBufferSeconds": 60,
  "allowTranscriptEdit": true
}
```
- **Response 201 Created (`InClassExamShiftResponse`):**
```json
{
  "id": "77778888-0000-0000-0000-000000000001",
  "classId": "33333333-0000-0000-0000-000000000001",
  "classCode": "SE1801-NET",
  "className": "Lớp PRN231 SE1801",
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "lecturerName": "Nguyễn Trọng Tốt",
  "shiftName": "Progress Test 1 - Clean Architecture & EF Core",
  "description": "Kiểm tra vấn đáp giữa kỳ theo CLO1 và CLO2",
  "startTime": "2026-10-15T08:00:00Z",
  "endTime": "2026-10-15T09:00:00Z",
  "examDurationMinutes": 15,
  "questionPoolMode": "SELECTED_CLOS",
  "totalQuestionsPerStudent": 4,
  "selectedDifficulties": ["easy", "medium", "hard"],
  "selectedCloIds": [
    "33333333-0000-0000-0000-000000000001",
    "33333333-0000-0000-0000-000000000002"
  ],
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "transcriptBufferSeconds": 60,
  "allowTranscriptEdit": true,
  "status": "ACTIVE",
  "isLocked": false,
  "finalizedAt": null,
  "createdAt": "2026-10-15T07:55:00Z",
  "participantsCount": 0,
  "submissionsCount": 0
}
```
- **Response 422 Unprocessable Entity (Ví dụ thiếu câu ở CLO/mức độ hoặc `selectedCloIds.length > totalQuestionsPerStudent`):**
```json
{
  "type": "https://oralexam.fpt.edu.vn/errors/insufficient-in-class-question-pool",
  "title": "Unprocessable Entity",
  "status": 422,
  "detail": "Không đủ câu hỏi hợp lệ (APPROVED & active) cho CLO2 ở mức độ 'hard' (hiện có 0 câu, cần tối thiểu 1 câu). Hệ thống không tự bù câu ngoài CLO hoặc mức độ đã chọn."
}
```

#### 2. Tra cứu chi tiết Ca thi trong lớp (`GET /api/v1/in-class-shifts/{id}`)
- **Endpoint:** `GET /api/v1/in-class-shifts/{id}` (Aliases: `GET /api/v1/lecturer/in-class-shifts/{id}`, `GET /api/v1/student/in-class-shifts/{id}`)
- **Quyền:** `lecturer` (`Class.LecturerId == actorId`), `student` (đã `enrolled` lớp học phần)
- **Quy tắc bảo mật dữ liệu theo vai trò:**
  - Nếu caller là **Giảng viên phụ trách lớp**: trả về toàn bộ danh sách `participants` (`JOINED | IN_PROGRESS | SUBMITTED | GRADED | FINALIZED | ABSENT`) và đầy đủ điểm `aiScore`, `finalScore`, `aiFeedback`, `cotTrace` trong `submissions` theo thời gian thực.
  - Nếu caller là **Sinh viên**: chỉ thấy thông tin lượt làm bài của chính mình; khi ca thi chưa chốt sổ (`status != "FINALIZED"`, `isLocked == false`), các trường `aiScore`, `finalScore`, `aiFeedback` và `lecturerNotes` trong `submissions` **bắt buộc trả `null`** (chỉ trả `followUpPrompt` khi đang làm câu phụ). Các ca thi lịch sử cũ có `questionPoolMode == "SELECTED_POOL"` vẫn được trả về tương thích ngược bình thường.
- **Response 200 OK (`InClassShiftDetailResponse` — góc nhìn Giảng viên khi ca đang chạy):**
```json
{
  "id": "77778888-0000-0000-0000-000000000001",
  "classId": "33333333-0000-0000-0000-000000000001",
  "classCode": "SE1801-NET",
  "className": "Lớp PRN231 SE1801",
  "lecturerId": "e4c5b2a1-0001-4000-8000-000000000002",
  "lecturerName": "Nguyễn Trọng Tốt",
  "shiftName": "Progress Test 1 - Clean Architecture & EF Core",
  "questionPoolMode": "SELECTED_CLOS",
  "totalQuestionsPerStudent": 4,
  "selectedDifficulties": ["easy", "medium", "hard"],
  "selectedCloIds": [
    "33333333-0000-0000-0000-000000000001",
    "33333333-0000-0000-0000-000000000002"
  ],
  "startTime": "2026-10-15T08:00:00Z",
  "endTime": "2026-10-15T09:00:00Z",
  "status": "ACTIVE",
  "isLocked": false,
  "finalizedAt": null,
  "createdAt": "2026-10-15T07:55:00Z",
  "participants": [
    {
      "id": "66667777-0000-0000-0000-000000000001",
      "shiftId": "77778888-0000-0000-0000-000000000001",
      "studentId": "e4c5b2a1-0002-4000-8000-000000000001",
      "studentName": "Nguyễn Quang Thành",
      "studentEmail": "thanhnq@fpt.edu.vn",
      "status": "JOINED",
      "joinedAt": "2026-10-15T08:05:00Z",
      "assignedQuestionIds": [
        "55555555-0000-0000-0000-000000000001",
        "55555555-0000-0000-0000-000000000002",
        "55555555-0000-0000-0000-000000000003",
        "55555555-0000-0000-0000-000000000004"
      ]
    }
  ],
  "submissions": []
}
```

#### 3. Lấy mật khẩu TOTP 6 ký tự xoay vòng 5 phút (`GET /api/v1/lecturer/in-class-shifts/{id}/current-password`)
- **Endpoint:** `GET /api/v1/lecturer/in-class-shifts/{id}/current-password` (Aliases: `GET /api/v1/in-class-shifts/{id}/current-password`, `GET /api/v1/in-class-shifts/{id}/active-password`)
- **Quyền:** `lecturer` (`Class.LecturerId == actorId`; giảng viên khác bị chặn `403 Forbidden`)
- **Response 200 OK (`ActiveShiftPasswordResponse`):**
```json
{
  "shiftId": "77778888-0000-0000-0000-000000000001",
  "currentPassword": "A8F3K9",
  "remainingSeconds": 245,
  "validFrom": "2026-10-15T08:05:00Z",
  "validTo": "2026-10-15T08:10:00Z"
}
```

#### 4. Sinh viên nhập TOTP 5 phút vào thi, Resume cố định đề & Kết thúc bài (`/join`, `/resume`, `/finish`)
- **Endpoint vào ca bằng OTP:** `POST /api/v1/student/in-class-shifts/{id}/join` (Aliases: `POST /api/v1/student/in-class-shifts/{id}/enter`, `POST /api/v1/in-class-shifts/{id}/join`, `POST /api/v1/in-class-shifts/{id}/enter`)
- **Endpoint vào lại khi F5 / mất mạng (không cần OTP, giữ nguyên bộ câu hỏi & đồng hồ cá nhân):** `POST /api/v1/student/in-class-shifts/{id}/resume` (Alias: `POST /api/v1/in-class-shifts/{id}/resume`)
- **Endpoint hoàn tất bài thi của sinh viên:** `POST /api/v1/student/in-class-shifts/{id}/finish` (Alias: `POST /api/v1/in-class-shifts/{id}/finish`)
- **Quyền:** `student` (bắt buộc đã `enrolled` vào lớp học phần của ca thi)
- **Mô tả & Thuật toán Anti-Collision Cân Bằng CLO/Độ Khó:** Sinh viên thuộc lớp nhập mã OTP 6 ký tự (chấp nhận cả mã hiện hành 300s và mã chu kỳ liền trước trong khoảng gia hạn 30–60s). Khi hợp lệ, hệ thống phân bổ cố định đúng `totalQuestionsPerStudent` câu hỏi **cân bằng đều giữa các CLO (`selectedCloIds`) và các mức độ khó (`selectedDifficulties`)**, ưu tiên các câu có tần suất xuất hiện thấp nhất trong ca thi hiện tại (**Anti-Collision**), lưu cố định vào `in_class_shift_participants.assigned_question_ids`. Khi sinh viên gọi `resume`, hệ thống trả lại nguyên vẹn bộ câu hỏi cố định đã giao.
- **Request Body (`EnterInClassShiftRequest`):**
```json
{
  "otpCode": "A8F3K9"
}
```
- **Response 200 OK (`JoinInClassShiftResponse`):**
```json
{
  "shiftId": "77778888-0000-0000-0000-000000000001",
  "participantId": "66667777-0000-0000-0000-000000000001",
  "studentId": "e4c5b2a1-0002-4000-8000-000000000001",
  "shiftName": "Progress Test 1 - Clean Architecture & EF Core",
  "status": "JOINED",
  "joinedAt": "2026-10-15T08:06:12Z",
  "durationMinutes": 15,
  "mustSubmitBefore": "2026-10-15T08:21:12Z",
  "hasFollowUp": true,
  "maxFollowUpQuestions": 2,
  "assignedQuestions": [
    {
      "questionId": "55555555-0000-0000-0000-000000000001",
      "orderIndex": 1,
      "title": "Dependency Inversion Principle (DIP)",
      "content": "Trình bày nguyên lý Dependency Inversion Principle (DIP) trong SOLID và cách áp dụng trong Clean Architecture.",
      "bloomLevel": "apply",
      "difficulty": "medium",
      "imageUrl": null,
      "imageDescription": null,
      "rubricCriteria": [
        { "name": "Định nghĩa DIP và nguyên lý phụ thuộc Abstraction", "maxScore": 5.0 },
        { "name": "Áp dụng Interface trong Core/Domain/Application", "maxScore": 5.0 }
      ]
    },
    {
      "questionId": "55555555-0000-0000-0000-000000000002",
      "orderIndex": 2,
      "title": "Entity Framework Core No-Tracking & Split Queries",
      "content": "Phân tích khi nào cần sử dụng AsNoTracking() và AsSplitQuery() trong EF Core 8 để tối ưu hiệu năng truy vấn.",
      "bloomLevel": "analyze",
      "difficulty": "hard",
      "imageUrl": null,
      "imageDescription": null,
      "rubricCriteria": [
        { "name": "Cơ chế Change Tracker và lợi ích RAM của AsNoTracking", "maxScore": 5.0 },
        { "name": "Giải quyết bùng nổ tích Đề-các bằng AsSplitQuery", "maxScore": 5.0 }
      ]
    }
  ]
}
```

#### 5. Sinh viên nộp câu trả lời, Sinh câu hỏi phụ & Bù điểm `ComputeEffectiveQuestionScore`
- **Endpoint nộp câu trả lời (câu chính hoặc câu phụ):** `POST /api/v1/student/in-class-shifts/{id}/submit-answer` (Alias: `POST /api/v1/in-class-shifts/{id}/submit-answer`)
- **Endpoint yêu cầu sinh câu hỏi phụ theo ngữ cảnh:** `POST /api/v1/student/in-class-shifts/{id}/submissions/{submissionId}/next-followup` (Alias: `POST /api/v1/in-class-shifts/{id}/submissions/{submissionId}/next-followup`)
- **Quyền:** `student`
- **Mô tả & Cơ chế Bù điểm Follow-up:**
  1. **Persist-First (`< 100ms`, Zero-R2):** Lưu bản ghi `in_class_exam_submissions` ở trạng thái `SUBMITTED` (chỉ lưu `transcript`, không lưu audio R2), trả phản hồi ngay không bắt sinh viên chờ AI chấm, và đẩy task `InClassGrading` vào `BoundedChannel<GradingTask>(1000)` để `GradingQueueWorker` (`MaxDegreeOfParallelism = 12`) chấm song song (`AI_GRADED`).
  2. **Cổng sinh câu hỏi phụ & Chống đọc vẹt:** Khi ca thi bật `hasFollowUp == true`, câu hỏi phụ được sinh dựa trên ngữ cảnh câu trả lời chính của sinh viên (có cổng lọc chống từ chối trả lời / chống đọc vẹt lại đề bài).
  3. **Bù điểm `ComputeEffectiveQuestionScore`:** Nếu sinh viên trả lời câu hỏi phụ, điểm hiệu dụng của câu hỏi được tổng hợp bù điểm theo công thức **`ComputeEffectiveQuestionScore`** ($\ge$ điểm câu chính, tối đa `10.00`đ). Nếu sinh viên bấm **Bỏ qua (Skip)** câu hỏi phụ, hệ thống giữ nguyên điểm câu chính đã đạt mà không trừ điểm.
- **Request Body (`SubmitInClassAnswerRequest` — hỗ trợ đồng thời `transcriptText` hoặc `transcript`):**
```json
{
  "questionId": "55555555-0000-0000-0000-000000000001",
  "transcriptText": "Nguyên lý DIP phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp, cả hai nên phụ thuộc vào abstraction...",
  "transcript": "Nguyên lý DIP phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp, cả hai nên phụ thuộc vào abstraction...",
  "followUpIndex": 0,
  "isFollowUp": false,
  "parentSubmissionId": null
}
```
- **Response 200 OK (`SubmitInClassAnswerResponse` — không lộ điểm cho SV):**
```json
{
  "submissionId": "88889999-0000-0000-0000-000000000001",
  "shiftId": "77778888-0000-0000-0000-000000000001",
  "studentId": "e4c5b2a1-0002-4000-8000-000000000001",
  "questionId": "55555555-0000-0000-0000-000000000001",
  "status": "SUBMITTED",
  "submittedAt": "2026-10-15T08:20:00Z",
  "isFollowUp": false,
  "parentSubmissionId": null,
  "followUpIndex": 0
}
```

#### 5.1. Sự kiện SignalR Real-Time trên `/hubs/in-class-shift` (`InClassShiftHub` — Phân Tách Quyền Điểm Số)
- **Hub Route chính thức:** **`/hubs/in-class-shift`** (`InClassShiftHub`; Client gọi `JoinShift(shiftId)` hoặc `JoinInClassShiftGroup(shiftId)` và rời nhóm bằng `LeaveShift(shiftId)`).
- **Cơ chế phân nhóm quyền bảo mật điểm số trên Hub:**
  1. **Nhóm Giảng viên (`inclass:{shiftId}:staff`):** Ngay khi Worker `x12` chấm xong câu nào (`AI_GRADED`) hoặc khi Giảng viên sửa điểm (`AUDITED`), Server phát sự kiện `InClassSubmissionGraded` chứa **đầy đủ `aiScore`, `finalScore`, `aiFeedback`** về Dashboard Giảng viên theo thời gian thực để theo dõi tiến độ cả lớp và hậu kiểm tức thì.
  2. **Nhóm Sinh viên cá nhân (`inclass:{shiftId}:student:{studentId}`):** Server chỉ phát trạng thái tiến trình (`đã nộp / đang chấm / đã chấm`) và câu hỏi phụ (`followUpQuestion` nếu có), **tuyệt đối KHÔNG phát con số điểm (`aiScore`, `finalScore`) hay nhận xét (`aiFeedback`, `lecturerNotes`) cho Sinh viên khi ca thi chưa chốt điểm (`FINALIZED`)**.
  3. **Nhóm Toàn ca (`inclass:{shiftId}:audience`):** Khi Giảng viên bấm Chốt điểm (`POST .../finalize-grades`), Server phát sự kiện **`InClassShiftGradesFinalized`** (`status: "FINALIZED"`, `isLocked: true`) thông báo cho Client Sinh viên tải bảng điểm chính thức.
- **Payload sự kiện `InClassSubmissionGraded` gửi riêng tới Nhóm Giảng viên (`inclass:{shiftId}:staff`):**
```json
{
  "shiftId": "77778888-0000-0000-0000-000000000001",
  "submissionId": "88889999-0000-0000-0000-000000000001",
  "studentId": "e4c5b2a1-0002-4000-8000-000000000001",
  "questionId": "55555555-0000-0000-0000-000000000001",
  "aiScore": 8.50,
  "aiFeedback": "Phân tích xuất sắc nguyên lý DIP và liên hệ chính xác với Core Interfaces.",
  "status": "AI_GRADED",
  "followUpQuestion": {
    "prompt": "Em hãy cho biết trong Clean Architecture, Interface nên đặt ở tầng nào?",
    "followUpIndex": 1
  }
}
```

#### 6. Giảng viên tra cứu danh sách bài làm & điểm AI thời gian thực (`GET /api/v1/lecturer/in-class-shifts/{id}/submissions`)
- **Endpoint:** `GET /api/v1/lecturer/in-class-shifts/{id}/submissions` (Alias: `GET /api/v1/in-class-shifts/{id}/submissions`)
- **Quyền:** `lecturer` (`Class.LecturerId == actorId`; giảng viên khác bị chặn `403 Forbidden`)
- **Response 200 OK:** Danh sách `IReadOnlyList<InClassExamSubmissionResponse>` hiển thị đầy đủ điểm `aiScore`, điểm bù `ComputeEffectiveQuestionScore`, `finalScore` và `cotTrace` để Giảng viên hậu kiểm:
```json
[
  {
    "id": "88889999-0000-0000-0000-000000000001",
    "shiftId": "77778888-0000-0000-0000-000000000001",
    "studentId": "e4c5b2a1-0002-4000-8000-000000000001",
    "studentName": "Nguyễn Quang Thành",
    "studentEmail": "thanhnq@fpt.edu.vn",
    "questionId": "55555555-0000-0000-0000-000000000001",
    "questionTitle": "Nguyên lý Đảo ngược Phụ thuộc (DIP) trong Clean Architecture",
    "questionContent": "Hãy phân tích nguyên lý Dependency Inversion Principle (DIP) và cách triển khai trong .NET 8 Clean Architecture.",
    "transcript": "Nguyên lý DIP phát biểu rằng các module cấp cao không nên phụ thuộc vào module cấp thấp...",
    "aiScore": 8.00,
    "aiFeedback": "Phân tích rõ ràng nguyên lý DIP và áp dụng đúng trong Clean Architecture.",
    "finalScore": 8.50,
    "lecturerNotes": "Sinh viên trả lời đúng ý chính về IoC Container trên lớp, cộng thêm 0.5 điểm.",
    "status": "AUDITED",
    "submittedAt": "2026-10-15T08:20:00Z",
    "gradedAt": "2026-10-15T08:20:30Z",
    "isFollowUp": false,
    "parentSubmissionId": null,
    "followUpIndex": 0,
    "followUpPrompt": "Em hãy cho biết trong Clean Architecture, Interface nên đặt ở tầng nào?",
    "aiConfidenceScore": 0.92,
    "cotTrace": "Sinh viên trình bày đúng định nghĩa DIP và liên hệ chính xác với tầng Application/Domain."
  }
]
```

#### 7. Giảng viên hậu kiểm điều chỉnh điểm thành phần (`PUT /api/v1/lecturer/in-class-shifts/{id}/submissions/{submissionId}/grade`)
- **Endpoint:** `PUT /api/v1/lecturer/in-class-shifts/{id}/submissions/{submissionId}/grade` (Aliases: `PUT /api/v1/in-class-shifts/{id}/submissions/{submissionId}/grade`, `PUT .../audit`, `PUT .../submissions/{submissionId}/adjust-score`)
- **Quyền:** `lecturer` (**chỉ `Class.LecturerId == actorId`**, và chỉ khi ca thi chưa chốt sổ `isLocked == false`; nếu đã chốt hoặc khác giảng viên trả `403 Forbidden`)
- **Request Body (`AdjustSubmissionScoreRequest`):**
```json
{
  "finalScore": 8.50,
  "lecturerNotes": "Sinh viên trả lời đúng ý chính về IoC Container trên lớp, cộng thêm 0.5 điểm."
}
```
- **Response 200 OK (`InClassExamSubmissionResponse`):** Chuyển trạng thái bài nộp sang `AUDITED`.

#### 8. Giảng viên chốt sổ bảng điểm & Mở hiển thị điểm cho Sinh viên (`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades`)
- **Endpoint:** `POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` (Alias: `POST /api/v1/in-class-shifts/{id}/finalize-grades`)
- **Quyền:** `lecturer` (**chỉ `Class.LecturerId == actorId`**; giảng viên khác hoặc ca đã chốt bị chặn `403 Forbidden`)
- **Mô tả:** Chốt điểm thành phần của toàn bộ ca thi trong lớp (`status = "FINALIZED"`), kích hoạt **One-Way Lock (`is_locked = true`)** khóa cứng bảng điểm chống sửa đổi về sau, đồng thời **chính thức mở quyền hiển thị `aiScore`, `finalScore` và nhận xét cho toàn bộ Sinh viên tham gia ca thi** (phát sự kiện `InClassShiftGradesFinalized` trên `/hubs/in-class-shift`).
- **Response 200 OK (`FinalizeInClassGradesResponse`):**
```json
{
  "shiftId": "77778888-0000-0000-0000-000000000001",
  "shiftName": "Progress Test 1 - Clean Architecture & EF Core",
  "status": "FINALIZED",
  "isLocked": true,
  "finalizedAt": "2026-10-15T09:15:00Z"
}
```

#### 9. Tra cứu danh sách ca thi theo Lớp học phần & Ca thi của Sinh viên (`by-class` & `my`)
- **Theo Lớp học phần:** `GET /api/v1/in-class-shifts/by-class/{classId}` (Aliases: `GET /api/v1/lecturer/in-class-shifts/by-class/{classId}`, `GET /api/v1/student/in-class-shifts/by-class/{classId}`) — Role: `lecturer`, `student` (đã `enrolled` lớp).
- **Danh sách ca kiểm tra của Sinh viên trên tất cả lớp đang học:** `GET /api/v1/student/in-class-shifts/my` (Alias: `GET /api/v1/in-class-shifts/my`) — Role: `student`.
- **Response 200 OK:** Danh sách `IReadOnlyList<InClassExamShiftResponse>`.

#### 10. Sinh viên xem lại bài làm, câu hỏi phụ & điểm số sau khi `FINALIZED` (`/my-submission` & `/my-submissions`)
- **Endpoint đơn lẻ (hỗ trợ lọc câu hỏi & lượt follow-up):** `GET /api/v1/student/in-class-shifts/{id}/my-submission?questionId={guid}&followUpIndex={int}` (Alias: `GET /api/v1/in-class-shifts/{id}/my-submission`)
- **Endpoint danh sách toàn bộ lượt nộp trong ca thi ($N$ câu chính + các câu phụ):** `GET /api/v1/student/in-class-shifts/{id}/my-submissions` (Aliases: `GET /api/v1/in-class-shifts/{id}/my-submissions`, `GET .../results`)
- **Quyền:** `student`
- **Quy tắc Hiển thị Điểm Bất biến cho Sinh viên:**
  - **Khi ca thi CHƯA chốt điểm (`status != "FINALIZED"`, `isLocked == false`):** Sinh viên khi thi chỉ thấy trạng thái **`đã nộp / đang chấm / đã chấm`** (`status`: `SUBMITTED` / `GRADING` / `AI_GRADED`), đề bài, `transcript` đã nộp và câu hỏi phụ `followUpPrompt` (nếu có); con số điểm **`aiScore = null`**, **`finalScore = null`** và nhận xét (**`aiFeedback = null`**, **`lecturerNotes = null`**, `cotTrace = null`) bị ẩn hoàn toàn để đảm bảo tính khách quan khi Giảng viên chưa hậu kiểm xong.
  - **Chỉ SAU KHI Giảng viên bấm Chốt điểm (`POST .../finalize-grades` $\to$ `status == "FINALIZED"`, `isLocked == true`):** Các API `/my-submission` và `/my-submissions` mới mở hiển thị đầy đủ con số điểm (`aiScore`, `finalScore` đã tính bù Follow-up theo `ComputeEffectiveQuestionScore` hoặc điểm hậu kiểm của Giảng viên) cùng nhận xét (`aiFeedback`, `lecturerNotes`).

---

### 5.15. Phân Tách 2 Luồng Tạo Câu Hỏi (R8) & Dịch Vụ Giọng Nói AI Đa Tầng (Speech STT / TTS)

#### 0. Quy tắc Phân tách Độc lập 2 Luồng Tạo Câu hỏi (R8)
- **Luồng 1 — Luyện tập, Thi thử & Ca thi trong lớp (`MF-01` / `MF-02` / `MF-05`):** Tạo độc lập từ Chuẩn đầu ra CLO (`course_clos` 3NF) hoặc Giảng viên soạn tay, lưu trực tiếp vào bảng **`practice_questions`** (`POST /api/v1/practice/questions` hoặc `POST /api/v1/questions/draft` với `usageScope: "practice"`), phê duyệt `APPROVED` + `isActive` trước khi đưa vào vận hành. Thực thi chính sách **Zero-R2**.
- **Luồng 2 — Thi thật (`MF-04`):** Bắt buộc bám sát Đề thi mẫu / Blueprint 2 tầng (`exam_structures` $\to$ `exam_structure_sections` $\to$ `exam_structure_slots`, 7 `QuestionArchetype`) do Trưởng Bộ Môn ban hành, lưu vào bảng bảo mật **`exam_questions`** (`POST /api/v1/official-exams/questions` hoặc `POST /api/v1/questions/draft` với `usageScope: "exam"`), gửi Trưởng Bộ Môn duyệt (`APPROVED`) trước khi đóng gói vào `exam_sets` (`OFFICIAL` $\to$ `HANDED_OVER`) chỉ dành riêng cho kỳ thi thật (`MF-04`).

#### 1. Danh sách giọng đọc AI Giám khảo (`GET /api/v1/speech/voices`)
- **Quyền:** Public (`AllowAnonymous`)
- **Response 200 OK:** Danh sách 2 giọng chuẩn tiếng Việt (`vi-VN-HoaiMyNeural` - Nữ, `vi-VN-NamMinhNeural` - Nam).

#### 2. Tổng hợp giọng đọc câu hỏi giám khảo — Text-to-Speech (`POST /api/v1/speech/tts` & `GET /api/v1/speech/tts`)
- **Quyền:** Authenticated (Tất cả 6 vai trò đã đăng nhập — `[Authorize]` trên `SpeechController`)
- **Request Body (`POST`):** `{ "text": "...", "voiceName": "vi-VN-HoaiMyNeural", "speakingRate": 1.0 }`
- **Response 200 OK:** Stream âm thanh `audio/mpeg` kèm các Headers chẩn đoán (`X-TTS-Provider`, `X-TTS-Voice`, `X-TTS-Fallback`, `X-TTS-Cache`). Tự động chuẩn hóa phát âm từ viết tắt Kỹ thuật Phần mềm (`SeTerminologyNormalizer.PrepareTextForTts`) và chuyển đổi dự phòng 3 tầng (Edge Neural TTS $\to$ Google Translate TTS $\to$ Offline WAV Synth).

#### 3. Bóc băng giọng nói sinh viên — Speech-to-Text (`POST /api/v1/speech/stt`)
- **Quyền:** Authenticated (Tất cả 6 vai trò đã đăng nhập — `[Authorize]` trên `SpeechController`), `multipart/form-data` (`file`, `vocabularyHint`, `clientTranscript`)
- **Response 200 OK:** Trả về `transcript` đã khử ảo giác âm thanh câm (Whisper `no_speech_prob` / `avg_logprob`), chuẩn hóa thuật ngữ SE (Code-Switching Việt - Anh) và tự động dự phòng sang Gemini Multimodal STT khi cần.

#### 4. Bảng Ánh Xạ Nhanh Các Endpoint Thực Thi Trên Backend (Cập nhật đồng bộ `v6.4` — `MF-04 v3 + v4.1`)
| Chức năng | Phương thức & Đường dẫn chính xác trên Backend | Ghi chú tích hợp Client |
| :--- | :--- | :--- |
| **Xác thực Kép, `auth_version` & Cookie Session** | `POST /api/v1/auth/google-challenge`<br>`POST /api/v1/auth/google-login`<br>`POST /api/v1/auth/password-login`<br>`POST /api/v1/auth/change-password`<br>`POST /api/v1/auth/refresh-token`<br>`GET /api/v1/auth/me` | Mật khẩu `PBKDF2-SHA256`, `mustChangePassword = true`, HttpOnly cookie `oes_refresh_session` khôi phục phiên tab mới, tăng `users.auth_version` thu hồi token tức thì (`401`), `CURRENT_PASSWORD_WRONG` (`400`), Rate Limiting (`429`) |
| **Tải lên Ảnh (`5MB`) & Audio đề thi (`25MB`) (MF-03 `v4.1`)** | `POST /api/v1/questions/upload-image`<br>`POST /api/v1/storage/upload-question-image`<br>`POST /api/v1/questions/upload-audio` | `multipart/form-data`; Magic Bytes ảnh (`PNG`, `JPG/JPEG`, `WEBP` $\le 5\text{MB}$) và audio đề (`MP3`, `WAV`, `OGG`, `M4A` $\le 25\text{MB}$, trả private `audioObjectKey`, không dùng `audioUrl` công khai); trả `413` / `415` nếu vi phạm |
| **Tạo câu hỏi nháp 2 kho & 7 Archetypes (MF-03 `v4.1` - R8)** | `POST /api/v1/questions/draft`<br>`GET /api/v1/questions/my-approved` | Cô lập `usageScope: "practice" \| "exam"` (từ chối `"both"`/`"shared"`), hỗ trợ **7 `QuestionArchetype`**, `items[]` (`STIMULUS_MULTI_ORAL`), `audioObjectKey`, `imageUrl`/`imageDescription` |
| **Gửi duyệt, Tranh chấp Vàng & Blueprint/Bank (MF-03 `v3 + v4.1`)** | `POST /api/v1/questions/batch-submit-review`<br>`POST /api/v1/questions/{id}/review-decision`<br>Blueprint 2 tầng & `ExamSetBank` (xem [`MF04_V3`](./MF04_API_CONTRACT_V4_1.md) & [`MF04_V4`](./MF04_API_CONTRACT_V4_1.md)) | Cô lập 2 kho R8 (`practice_questions` vs `exam_questions`), đánh dấu vàng (`yellowOverlapRatio` $\le 70\%$, vượt trả `422`), quản trị Blueprint `Sections`/`Slots` & `ExamSetBank` (`HANDED_OVER`) |
| **Thi thử bấm giờ, Pause & Resume (MF-02)** | `GET /api/v1/mock-exams/quota`<br>`POST /api/v1/mock-exams/sessions`<br>`POST /api/v1/mock-exams/sessions/{id}/pause`<br>`POST /api/v1/mock-exams/sessions/{id}/resume`<br>`POST /api/v1/mock-exams/sessions/{id}/submit` | Enrollment Gate (`403`), bắt buộc có `ExamStructure`/Bloom active của Trưởng BM (`409` — SV không tự chọn độ khó), quota GMT+7 (`429`), đồng hồ server-authoritative cột `paused_at`, bù điểm `ComputeEffectiveQuestionScore` |
| **Kỳ thi `FE`/`RE`, Import DSSV & Tạo ca `Strict Gate Q7` (MF-04 `v3`)** | `GET /api/v1/official-exams/semesters/{semesterId}/eligible-courses`<br>`POST /api/v1/official-exams/sessions/batch`<br>`POST /api/v1/official-exams/sessions/{id}/candidates/import/preview\|commit`<br>`POST /api/v1/official-exams/sessions/{id}/shifts/batch`<br>`PUT\|DELETE /api/v1/official-exams/shifts/{id}` | Sức chứa chuẩn `maxSeats = 24` (trần `1–40`), bắt buộc tạo ca trước chuẩn bị đề (`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`), khóa sửa/xóa ca `ShiftMutationGuard` (12 mã `409`), Trưởng BM độc quyền `follow-up-config` |
| **Phát đề Bank & Chia phòng Cân bằng Ca cuối (MF-04 `v3`)** | `POST /api/v1/official-exams/sessions/{id}/auto-allocate-students`<br>`POST /api/v1/official-exams/shifts/{shiftId}/tickets/import/preview\|commit`<br>`POST /api/v1/official-exams/tickets` | Xáo trộn `CSPRNG` cân bằng ca cuối (chênh $\le 1$ SV/phòng), tự động cấp `seatNumber` & bộ đề không trùng từ `official_exam_session_sets` (`uq_tickets_shift_session_set`) |
| **Desktop Kiosk BYOD (`v2.0`) & Đồng hồ 2 tầng (MF-04 `v4.1`)** | `GET /api/v1/official-exams/tickets/current`<br>`POST /api/v1/official-exams/tickets/{ticketId}/check-in`<br>`POST /api/v1/official-exams/tickets/{ticketId}/unlock-device`<br>`POST .../audio-upload-authorizations` · `PUT .../audio` · `PUT .../draft` · `PUT .../submission` | `oral-exam-desktop-kiosk` (Windows 10/11 x64 BYOD, Contract `v2.0` — chi tiết tại [`MF04_API_CONTRACT_V4_1.md`](./MF04_API_CONTRACT_V4_1.md); Web `OfficialExamPage.tsx` làm dự phòng): `X-Device-Id` + `X-Kiosk-Session-Token` (`409 DEVICE_MISMATCH`), 2-Tier Clock (`409 SECTION_LOCKED`/`SLOT_LOCKED`), Private R2 `STT_MSSV.webm` + SHA-256, Persist-First $< 100$ms (`SUBMITTED`), 0% hiện điểm |
| **Hậu kiểm, Công bố điểm & Báo cáo PKI (MF-04)** | `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence`<br>`GET /api/v1/official-exams/tickets/{ticketId}/audio-playback-url`<br>`POST /api/v1/official-exams/shifts/{shiftId}/publish-grades`<br>`GET .../export-excel` & `GET .../export-pdf`<br>`GET /api/v1/verification/grades/{certificateHash}` | Khảo thí công bố điểm kích hoạt `OneWayLockInterceptor` (`HTTP 403`), làm mới Presigned GET URL audio R2, xuất `.xlsx` & PDF ký số PKI kèm `X-Certificate-Hash` (`503 PDF_SIGNING_CERT_MISSING` nếu thiếu PKCS#12) |
| **Phúc khảo 5 bước hạn 3 ngày (MF-04 - R2/R7)** | `POST /api/v1/student/appeals`<br>`GET /api/v1/examination-officer/appeals/propose-allocation`<br>`POST /api/v1/examination-officer/appeals/batch-assign`<br>`PUT /api/v1/lecturer/appeals/{id}/regrade`<br>`POST /api/v1/examination-officer/appeals/{id}/decision` | Nộp trong hạn 3 ngày; **100% `examination_officer` điều phối** ($\le 24$ bài/GV độc lập, loại trừ Giám khảo đầu, mở ngoại lệ `OneWayLock`); Trưởng BM chỉ nhận notif in-app |
| **DLQ Replay phân tách & Abuse Diagnostics** | `/api/v1/admin/dlq/*` (MF-01/02/05)<br>`/api/v1/examination-officer/dlq/*` (MF-04)<br>`GET /api/v1/diagnostics/abuse` | Admin quản lý DLQ MF-01/02 (và MF-05 nội bộ) & Abuse Diagnostics; Khảo thí quản lý DLQ MF-04; cắt bỏ Trưởng BM khỏi DLQ |
| **Giám thị Phòng Thi (R4)** | `GET/POST /api/v1/proctor/shifts/{id}/attendance`<br>`POST /api/v1/proctor/shifts/{id}/violations` | Chỉ điểm danh ghế `1..maxSeats` ($\le 40$) & ghi vi phạm vào `exam_anti_cheat_logs` + `/hubs/anti-cheat` (cấm `unlock-device` hay xem/sửa điểm) |
| **Chuỗi học thuật 4 cấp, CRUD CLO 3NF & Advisory Lock Sĩ số (R5)** | `PUT /api/v1/admin/courses/{id}/assign-department-head`<br>`GET /api/v1/courses/managed-for-clos`<br>`GET /api/v1/courses/{id}/clos?activeOnly=true`<br>`POST/PUT/DELETE /api/v1/courses/{id}/clos/*`<br>`POST /api/v1/department-head/courses/{id}/lecturers`<br>`POST /api/v1/lecturer/classes`<br>`POST /api/v1/student/classes/join` | `DELETE .../clos/{cloId}` trả `204` hoặc **`409 Conflict`** nếu đã tham chiếu ($\to$ FE gợi ý `isActive = false` qua `PUT`); `class_enrollments` đồng nhất giữa GV thêm & SV tự join (PostgreSQL advisory lock chống vượt `maxStudents`) |
| **Ca thi trong lớp `SELECTED_CLOS` & Điểm `FINALIZED` (MF-05)** | `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId={classId}`<br>`POST /api/v1/lecturer/in-class-shifts`<br>`GET .../current-password`<br>`POST /api/v1/student/in-class-shifts/{id}/join`<br>`POST .../resume` & `POST .../submit-answer`<br>`POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` | Đã đồng bộ BE `SELECTED_CLOS` (giữ đọc tương thích ca cũ `SELECTED_POOL`); chỉ `Class.LecturerId` tạo/điều khiển (`403`); TOTP 5m; đẩy điểm real-time `/hubs/in-class-shift` cho GV; SV chỉ thấy `đã nộp / đang chấm / đã chấm` + câu phụ, **điểm & nhận xét chỉ hiện sau `FINALIZED`** |

---

## 6. BẢNG TỔNG HỢP MASTER API MATRIX & HƯỚNG DẪN TÍCH HỢP CLIENT (WEB SPA & DESKTOP KIOSK)

### 6.1. Cấu hình Kết nối Chuẩn Cho Client (`.env`, Axios `withCredentials` & 3 SignalR Hubs)

```env
# File .env tại thư mục frontend/ (Port 3000 -> Backend Port 5000)
VITE_API_BASE_URL=http://localhost:5000/api/v1
VITE_BACKEND_ORIGIN=http://localhost:5000
VITE_GOOGLE_CLIENT_ID=<GOOGLE_OAUTH_CLIENT_ID_CUA_TRUONG>
```

#### Quy tắc Kết nối HTTP (`Axios`) & WebSocket (`3 SignalR Hubs`):
1. **REST API (`Axios`):**
   - Base URL: `${import.meta.env.VITE_API_BASE_URL}` (`http://localhost:5000/api/v1`).
   - Đính kèm header `Authorization: Bearer ${accessToken}` (lấy từ `React AuthContext` và `sessionStorage` theo tab, đồng bộ đa tab qua `BroadcastChannel` & Web Locks — không lưu `localStorage` hay `refreshToken`).
   - **Bắt buộc bật `withCredentials: true`** trên Axios instance để trình duyệt tự động gửi và nhận **HttpOnly cookie `oes_refresh_session`** (`Path=/api/v1/auth`, `SameSite=Strict`) giúp khôi phục phiên đăng nhập liền mạch khi người dùng F5 hoặc mở tab mới. Backend cấu hình CORS `"AllowFrontend"` đặt trước `UseStaticFiles()`, bật `AllowCredentials()` và expose đầy đủ các headers âm thanh/báo cáo (`X-STT-Confidence`, `X-STT-Provider`, `X-TTS-Provider`, `X-TTS-Voice`, `X-TTS-Rate`, `X-TTS-Fallback`, `X-TTS-Cache`, `X-Certificate-Hash`).
   - Lưu ý `MustChangePasswordMiddleware` & `auth_version`: Nếu tài khoản trường cấp có `mustChangePassword == true`, mọi API nghiệp vụ ngoài nhóm `/api/v1/auth/*` sẽ trả `HTTP 403 Forbidden` yêu cầu đổi mật khẩu lần đầu. Nếu `users.auth_version` đã tăng do đổi mật khẩu / khóa user / đổi role, token cũ trả ngay `HTTP 401 Unauthorized`.
2. **3 Realtime SignalR Hubs Chính Thức (`@microsoft/signalr`):**
   - Tất cả 3 SignalR Hubs xác thực JWT qua `accessTokenFactory: () => getInMemoryAccessToken() ?? ''` (truyền `?access_token=<JWT>` khi bắt tay WebSocket):
     - **Hub 1 — Luyện tập Tự do MF-01 (`PracticeHub`):** `http://localhost:5000/hubs/practice`
       - Methods Client gọi lên Server: `JoinSession(sessionId: string)`, `LeaveSession(sessionId: string)`
       - Events Server bắn về Client: `ReceiveGradingResult(payload: PracticeAnswerDetailDto)`, `ReceiveGradingError(answerId: string, error: string)`
     - **Hub 2 — Ca thi Trong lớp MF-05 (`InClassShiftHub`):** `http://localhost:5000/hubs/in-class-shift`
       - Methods Client gọi lên Server: `JoinShift(shiftId: string)` (alias `JoinInClassShiftGroup(shiftId: string)`), `LeaveShift(shiftId: string)` (alias `LeaveInClassShiftGroup(shiftId: string)`)
       - Events Server bắn về Client (phân tách quyền theo Group trên Hub):
         - Nhóm Giảng viên (`inclass:{shiftId}:staff`): nhận `InClassSubmissionGraded(payload)` kèm đầy đủ điểm `aiScore`, `finalScore`, `aiFeedback` theo thời gian thực để theo dõi & hậu kiểm.
         - Nhóm Sinh viên (`inclass:{shiftId}:student:{studentId}`): chỉ nhận trạng thái tiến trình (`đã nộp / đang chấm / đã chấm`) và câu hỏi phụ (nếu có), **ẩn tuyệt đối con số điểm & nhận xét trước khi chốt sổ**.
         - Nhóm Toàn ca (`inclass:{shiftId}:audience`): nhận `InClassShiftGradesFinalized(payload: FinalizeInClassGradesResponse)` ngay khi Giảng viên bấm Chốt điểm (`FINALIZED`, `isLocked = true`) để Client Sinh viên tải bảng điểm chính thức.
     - **Hub 3 — Giám sát An ninh & Chống Gian lận Phòng Lab MF-04 (`AntiCheatHub`):** `http://localhost:5000/hubs/anti-cheat`
       - Methods Client gọi lên Server: `JoinShift(shiftId: string)`, `LeaveShift(shiftId: string)`
       - Events Server bắn về Client: `ReceiveAntiCheatAlert(alert: ExamAntiCheatLogDto)`

---

### 6.1b. Chuẩn Tích Hợp Chung Cho Toàn Bộ Frontend (*Calm Academic Depth* & 7 Trạng Thái UI Bắt Buộc)

Toàn bộ các màn hình trên Web SPA (`React 19 Vite` + Tailwind CSS v4) của 4 thành viên bắt buộc tuân thủ thống nhất bộ quy chuẩn tích hợp giao diện sau trước khi nghiệm thu:

1. **Ngôn ngữ thiết kế *Calm Academic Depth*:**
   - Ưu tiên làm nổi bật nội dung học thuật chính, bảng màu tiết chế ít màu, tạo chiều sâu phân lớp nhẹ nhàng, hạn chế hiệu ứng chuyển động thừa.
   - **Cấm tuyệt đối hiệu ứng 3D / Three.js gây nhiễu** trên màn hình làm bài và đồng hồ đếm ngược (`MF-01`, `MF-02`, `MF-04`, `MF-05`) để giữ sự tập trung tối đa cho thí sinh.
   - Hỗ trợ responsive đầy đủ cho cả `desktop` và `mobile`, điều hướng bàn phím (`keyboard navigation`, focus ring rõ ràng) và tôn trọng cấu hình hệ điều hành `prefers-reduced-motion`.
2. **Bắt buộc xử lý đủ 7 Trạng thái UI trên mọi màn hình tích hợp API:**
   - **(1) Đang tải (`loading`):** Skeleton hoặc chỉ báo tải trang nhã, không giật bố cục (CLS).
   - **(2) Chưa có dữ liệu (`empty`):** Empty state rõ nghĩa kèm hướng dẫn bước tiếp theo phù hợp với vai trò người dùng.
   - **(3) Lỗi RFC 7807 dễ hiểu (`error`):** Đọc `ProblemDetails.detail` và `ProblemDetails.errors` từ Backend để giải thích rõ nguyên nhân bằng tiếng Việt (ví dụ: khi xóa CLO nhận `409 Conflict` phải giải thích rõ CLO đang được tham chiếu và gợi ý chuyển `isActive = false`).
   - **(4) Đang lưu / Đang nộp (`saving`):** Khóa nút bấm chống double-submit (`disabled` + spinner) trong suốt thời gian chờ HTTP/STT.
   - **(5) Lưu thành công (`saved`):** Phản hồi xác nhận rõ ràng và đồng bộ lại dữ liệu thật từ Server.
   - **(6) Hết quyền / Phiên hết hạn / Bị khóa (`401` / `403` / `410` / `429`):** Xử lý đúng ngữ cảnh từng mã HTTP (`401` silent refresh hoặc đăng xuất khi `auth_version` đổi; `403` Enrollment Gate / `mustChangePassword` / `OneWayLock`; `410` phiên hết hạn bảo toàn kết quả đã nộp; `429` thông báo hết quota thi thử GMT+7 hoặc Rate Limit).
   - **(7) Khôi phục trạng thái sau khi tải lại trang / rớt mạng (`restored`):** Phục hồi phiên qua HttpOnly cookie `oes_refresh_session` (`POST /api/v1/auth/refresh-token` + `GET /api/v1/auth/me`) và các endpoint `resume` (`MF-01`, `MF-02`, `MF-05`) hoặc kết nối lại SignalR Hub.
3. **Cấm dữ liệu giả trong luồng Production & Backend là Nơi Quyết Định Cuối Cùng:**
   - Tuyệt đối không cài cắm dữ liệu giả (`mock data` / `hardcoded fallback`) che giấu lỗi API trong luồng vận hành thật.
   - **Backend luôn là nguồn chân lý quyết định cuối cùng** về phân quyền RBAC, tính hợp lệ nghiệp vụ và điểm số; việc ẩn/khóa nút bấm trên Frontend chỉ nhằm hỗ trợ trải nghiệm người dùng (UX), **không bao giờ thay thế kiểm tra phân quyền tại Backend**.
4. **Ba Làm Rõ Nghiệp Vụ Cốt Lõi Khi Tích Hợp UI:**
   - **"Giám khảo" không phải role đăng nhập thứ 7:** Hệ thống chỉ có đúng 6 roles đăng nhập; **"Giám khảo"** là vai trò nghiệp vụ của Giảng viên (`lecturer`) được phân công chấm/hậu kiểm ca thi thật (`examiner_user_id`) hoặc chấm lại phúc khảo độc lập (`regrade_lecturer_id`) trong `MF-04`.
   - **`MF-02` không cho Sinh viên tự chọn độ khó:** Câu hỏi thi thử được Backend bốc tự động theo cấu trúc đề và ma trận nhận thức Bloom (`ExamStructure`) do Trưởng Bộ Môn ban hành (`HTTP 409` nếu môn chưa có cấu trúc active); UI Sinh viên chỉ chọn môn học và bật/tắt câu hỏi phụ (`hasFollowUp`).
   - **Đồng nhất bản ghi `class_enrollments`:** Dữ liệu ghi danh trong `class_enrollments` đồng nhất một chuẩn duy nhất giữa đường Giảng viên thêm sinh viên trực tiếp vào lớp và đường Sinh viên tự nhập mật khẩu `join` lớp.

---

### 6.2. Đặc tả API Dashboard Sinh Viên & Giảng Viên (FE-10)

#### 1. Bảng điều khiển Sinh viên (`GET /api/v1/student/dashboard`)
- **Endpoint:** `GET /api/v1/student/dashboard` (Tùy chọn cho GV/Admin xem hộ: `?studentId={guid}`)
- **Quyền:** `student`, `lecturer`, `department_head`, `admin`
- **Response 200 OK (`StudentDashboardDto`):**
  - Tổng hợp số liệu luyện tập MF-01 (`totalPracticeSessions`, `completedPracticeSessions`, `averagePracticeScore`, `recentPracticeSessions`), thi thử MF-02 (`totalMockExams`, `averageMockExamScore`, `recentMockExams`), hạn ngạch thi thử hôm nay theo từng môn (`courseQuotas` tính theo GMT+7), độ thông thạo tiêu chí CLO/Rubric (`criterionMasteries`), và danh sách vé thi thật phòng Lab sắp tới / đã công bố điểm (`upcomingAndRecentOfficialExams`).

#### 2. Bảng điều khiển Giảng viên & Trưởng Bộ Môn (`GET /api/v1/lecturer/dashboard`)
- **Endpoint:** `GET /api/v1/lecturer/dashboard` (Alias: `GET /api/v1/dashboard/lecturer`, hỗ trợ lọc `?courseId={guid}`)
- **Quyền:** `lecturer`, `department_head`, `admin`
- **Response 200 OK (`LecturerDashboardDto`):**
  - Trả về thống kê nhanh (`pendingQuestionsCount`, `suspiciousTicketsCount`, `assignedAppealsCount`, `questionsNeedingRevisionCount`), danh sách ca thi được phân công hậu kiểm (`assignedShifts`), danh sách đơn phúc khảo được Khảo thí giao chấm lại (`assignedAppeals`), và danh sách câu hỏi cần chỉnh sửa (`questionsNeedingRevision` — bao gồm cả câu hỏi thuộc kho `exam_questions` lẫn kho `practice_questions` có trạng thái `NEEDS_REVISION`).

---

### 6.3. Bảng Tra Cứu Toàn Bộ 33 v1 REST Controllers & Endpoints Trên Backend (`v3 + v4.1`)

> **Lưu ý kiểm đếm thực tế (`05_Source_Code/backend/src/API/Controllers/v1/`):** Toàn hệ thống hiện có **33 v1 REST Controllers** đang hoạt động (tăng từ 27 Controllers ban đầu sau khi bổ sung nhóm `MF-03`/`MF-04 v3 + v4.1`: `CourseQuestionTypesController`, `OfficialBlueprintsController`, `ExamSetBankController`, `ExamPreparationsController`, `OfficialExamCurationController`, `OfficialExamKioskController`, `QuestionReviewRequestsController`, `LecturerQuestionReviewRequestsController`; riêng `OfficialExamCheckInController` cũ đã hợp nhất route vào `OfficialExamsController`).

| # | Controller | HTTP Method & Route Chuẩn | Roles Được Phép | Chức Năng Nghiệp Vụ |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `AuthController` | `POST /api/v1/auth/google-challenge`<br>`POST /api/v1/auth/google-login`<br>`POST /api/v1/auth/password-login`<br>`POST /api/v1/auth/change-password` (`400 CURRENT_PASSWORD_WRONG`)<br>`POST /api/v1/auth/refresh-token`<br>`POST /api/v1/auth/sign-out` (`409` giữ cookie)<br>`GET /api/v1/auth/me` | Public / Authenticated | Xác thực kép (Google OAuth 2.0 Nonce & Tài khoản trường cấp `PBKDF2-SHA256`), đổi mật khẩu tăng `users.auth_version`, khóa tương tranh xoay vòng Refresh Token qua HttpOnly cookie `oes_refresh_session`, Rate Limiting (`429`) và hồ sơ `CurrentUserDto` |
| 2 | `SemestersController` | `GET /api/v1/semesters` (`/api/v1/academic/semesters`)<br>`POST /api/v1/semesters`<br>`PUT /api/v1/semesters/{id}`<br>`GET /api/v1/semesters/{id}/course-offerings`<br>`PUT /api/v1/semesters/{id}/course-offerings`<br>`GET /api/v1/semesters/classes` | All Roles (GET)<br>`admin` (POST/PUT/Sync) | Danh sách học kỳ, tạo mới và cập nhật học kỳ (FE-08, không xóa), tra cứu và đồng bộ danh mục môn mở trong kỳ |
| 3 | `CoursesController` | `GET /api/v1/courses` · `GET /api/v1/admin/courses`<br>`POST /api/v1/courses` · `PUT /api/v1/courses/{id}`<br>`GET/PUT /api/v1/courses/{id}/configurations`<br>`GET /api/v1/courses/managed-for-clos`<br>`GET/POST/PUT/DELETE /api/v1/courses/{id:guid}/clos/*`<br>`PUT /api/v1/admin/courses/{id}/assign-department-head`<br>`GET/POST /api/v1/courses/{id}/lecturers` | Authenticated (GET môn)<br>`lecturer` (GET CLOs active)<br>`admin` (Môn, TBM, Quota)<br>`department_head,admin` (CRUD CLOs 3NF `409` chống xóa, Phân công GV) | Quản lý môn học, cấu hình động môn học, quản trị đầy đủ CRUD `course_clos` 3NF (`409 Conflict` nếu đang tham chiếu $\to$ chuyển `isActive = false`) và phân công giảng viên `course_lecturers` (R5) |
| 4 | `AcademicProgramsController` | `GET /api/v1/academic-programs`<br>`POST/PUT /api/v1/academic-programs/*`<br>`PUT /api/v1/academic-programs/{id}/department-head` | Authenticated (GET)<br>`admin` (POST/PUT) | Quản trị chương trình đào tạo học thuật và phân công Trưởng bộ môn phụ trách ngành (R5) |
| 5 | `CourseOfferingsController` | `GET/PUT /api/v1/course-offerings/{id}/lecturers`<br>`GET /api/v1/course-offerings/{id}/lecturer-directory`<br>`GET /api/v1/lecturer/course-offerings` | `department_head,admin` (PUT/GET)<br>`lecturer,department_head,admin` (GET) | Quản lý đợt mở môn học theo học kỳ và phân công danh sách giảng viên phụ trách từng đợt mở môn |
| 6 | `ClassesController` | `GET/POST /api/v1/lecturer/classes` · `PUT/DELETE .../classes/{id}`<br>`POST /api/v1/lecturer/course-offerings/{id}/classes`<br>`GET /api/v1/student/classes/available` (`/search`) · `GET /api/v1/classes/{id}`<br>`PUT /api/v1/lecturer/classes/{id}/password` (`/reset-password`)<br>`POST /api/v1/student/classes/join` (`pg_advisory_xact_lock`)<br>`GET /api/v1/student/classes/my-classes`<br>`GET /api/v1/lecturer/classes/students/lookup` · `POST/DELETE .../students` | `lecturer,department_head,admin`<br>`student` (Tìm/Join/My-Classes) | Quản lý lớp học phần, thêm/xóa SV, đổi mật khẩu lớp và sinh viên tự ghi danh dưới khóa tương tranh PostgreSQL `pg_advisory_xact_lock` chống vượt `maxStudents` (R5) |
| 7 | `RubricsController` | `GET /api/v1/rubrics?courseId={id}` · `GET /api/v1/rubrics/{id}`<br>`POST /api/v1/rubrics` · `PUT /api/v1/rubrics/{id}` · `DELETE /api/v1/rubrics/{id}` | `lecturer,department_head,admin` | CRUD Barem Rubric chuẩn hóa $\sum \equiv 10.00$đ (`HTTP 422`, đúng 2 chữ số thập phân); khóa sửa/xóa `409 Conflict` nếu đang bị bộ đề/bài làm tham chiếu (MF-03) |
| 8 | `CourseQuestionTypesController` | `GET /api/v1/courses/{courseId}/question-types`<br>`POST/PUT/DELETE /api/v1/courses/{courseId}/question-types/*` | `admin,department_head,lecturer,examination_officer` (GET)<br>`department_head` (Write) | **`[v3 + v4.1]`** Quản lý danh mục Loại câu hỏi theo môn gắn **7 `QuestionArchetype`** (`409 QUESTION_TYPE_IN_USE`, `409 QUESTION_TYPE_ARCHETYPE_IN_USE`). Chi tiết tại [MF04_V3](./MF04_API_CONTRACT_V4_1.md) & [MF04_V4](./MF04_API_CONTRACT_V4_1.md) |
| 9 | `OfficialBlueprintsController` | `GET/PUT /api/v1/courses/{courseId}/official-blueprint`<br>`GET /api/v1/courses/{courseId}/official-blueprint/versions`<br>`GET /api/v1/courses/{courseId}/official-blueprint/versions/{structureId}` | `admin,department_head,lecturer,examination_officer` (GET)<br>`department_head` (PUT) | **`[v3 + v4.1]`** Khung đề thi thật 2 tầng `Section → Slot` (`∑ maxPoints = 10.00`, auto-versioning `v1 → v2`, `hasStrictSlotTimers`, `allowSlotCarryOver`, `min..max` câu con, `contextSourceSlotId` DAG, ma trận `archetype ↔ gradingMode`) |
| 10 | `ExamStructuresController` | `GET /api/v1/exam-structures?courseId=...&mockOnly=true`<br>`GET /api/v1/exam-structures/{id}`<br>`POST/PUT /api/v1/exam-structures/*` | Authenticated (GET)<br>`department_head,admin` (Write) | Quản lý ma trận cấu trúc đề thi thử `MOCK` (MF-02) và tương thích ngược tra cứu cấu trúc đề |
| 11 | `QuestionsController` | `POST /api/v1/questions/upload-image` (`<= 5MB`)<br>**`POST /api/v1/questions/upload-audio`** (`<= 25MB`, R2 private)<br>**`GET /api/v1/questions/{id}/audio-preview-url`** (Presigned GET 5p)<br>`POST /api/v1/questions/generate-from-clo`<br>`GET/POST/PUT /api/v1/questions/*` (`items[]`, `audioObjectKey`, `authoringConfigJson`)<br>**`GET /api/v1/questions/my-approved`** (`approvedAt` UTC)<br>`POST /api/v1/questions/batch-submit-review` · `POST .../review-decision` · `batch-approve` | `lecturer,department_head,admin` (`my-approved`, `review-decision`, `batch-approve`: `department_head,admin`) | Quản trị 2 kho câu hỏi cô lập R8 (`practice_questions` vs `exam_questions` + `exam_question_items`), bắt buộc `questionTypeId` cho kho `exam`, upload ảnh `<= 5MB` & audio R2 private `<= 25MB` (KHÔNG public `audio_url`), AI sinh câu từ CLO và danh sách câu đã duyệt |
| 12 | `QuestionReviewRequestsController` | `GET/POST /api/v1/question-review-requests/*` | `department_head,admin` | Quản lý hàng đợi lô đề xuất duyệt câu hỏi phía Trưởng Bộ Môn |
| 13 | `LecturerQuestionReviewRequestsController` | `GET /api/v1/lecturer/question-review-requests` · `GET .../{id}` | `lecturer` | Giảng viên xem danh sách & chi tiết các lô đề xuất duyệt câu hỏi do chính mình gửi |
| 14 | `ExamSetBankController` | `GET /api/v1/courses/{courseId}/exam-set-bank`<br>`POST /api/v1/courses/{courseId}/authoring-assignments` | `department_head,lecturer,examination_officer` (GET)<br>`department_head` (POST) | **`[v3]`** Tra cứu Ngân hàng Bộ Đề đa học kỳ (phân trang, đánh dấu trùng cùng kỳ / badge kỳ cũ) và phân công GV soạn đề kho đầu kỳ hoặc gắn kỳ thi |
| 15 | `ExamPreparationsController` | `POST /api/v1/official-exams/sessions/{sessionId}/preparation` (`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`)<br>`GET /api/v1/official-exams/preparations`<br>`POST .../preparation/hand-over` · `DELETE .../handed-over-sets/{examSetId}` | `examination_officer` (Yêu cầu)<br>`department_head` (Bàn giao/Thu hồi) | **`[v3]`** Luồng yêu cầu chuẩn bị đề Strict Gate Q7, bàn giao bổ sung từ Ngân hàng đề & thu hồi bộ đề có lý do trước khi phát vé (`409 EXAM_SET_IN_USE_BY_TICKET`) |
| 16 | `OfficialExamCurationController` | `GET /api/v1/official-exams/structures/{structureId}/available-questions`<br>`GET/POST/PUT/DELETE /api/v1/official-exams/exam-sets/*`<br>`POST .../submit-review` · `approve` · `return-for-revision`<br>`GET .../courses/{courseId}/bank-curation-candidates`<br>`POST .../courses/{courseId}/bank-curation/decide` | `lecturer,department_head` (Curation & Approve: `department_head`) | **`[v3 + v4.1]`** Soạn bộ đề Phần → Slot (phân công & chủ động `assignmentId=null`, lọc kho theo `min..max` items & có Audio, khóa cứng read-only clone `PaperCopy` + `items`), Đề mẫu, nhãn vàng (`yellowOverlapRatio` `0..1` & `yellowOverlapPercent` `0..100` chặn `> 70%`), lọc trùng `pg_trgm` (`70–79%` vàng / `≥ 80%` đỏ) nạp/loại kho kỳ sau |
| 17 | `PracticeController` | **`GET /api/v1/practice/config`** · `POST /api/v1/practice/sessions`<br>`GET /api/v1/practice/sessions/{id}` · `POST .../next-question`<br>`POST .../answers` · `batch-answers` · `complete`<br>`GET /api/v1/practice/student/history` | `student` (`enrolled` — `403`), `lecturer,department_head,admin` | Luồng Luyện tập tự do MF-01 (Zero-R2): đọc cấu hình động, Anti-3-Consecutive, chống nộp trùng (`409`), Timeout 5 phút (`410 Gone`) |
| 18 | `MockExamsController` | `GET /api/v1/mock-exams/quota` (`429 QUOTA_EXCEEDED`)<br>`POST /api/v1/mock-exams/sessions` · `answers` · `pause` (max 15p) · `resume` · `submit`<br>`GET /api/v1/mock-exams/history` · `history/{sessionId}` | `student` (`enrolled` — `403`), `lecturer,department_head,admin` | Luồng Thi thử bấm giờ MF-02 (Zero-R2): `ExamStructure MOCK` active (`409`), quota ngày GMT+7 (`429`), `pause`/`resume`, bù điểm `ComputeEffectiveQuestionScore` |
| 19 | `OfficialExamsController` | `GET/POST/PUT/DELETE /api/v1/official-exams/sessions/*` (`FE`/`RE`, `eligible-courses`, `sessions/batch`)<br>`GET/POST .../candidates/import/*` · `enrollment-estimate`<br>`GET/POST/PUT/DELETE .../shifts/*` (`shifts/batch`, `auto-allocate-students`, `publish`, `ShiftMutationGuard`)<br>`POST/DELETE .../tickets/*` · `GET .../tickets/import/template` · `POST .../tickets/import/*`<br>`GET .../tickets/current` · `POST .../tickets/{id}/check-in` · `unlock-device`<br>`GET .../shifts/{shiftId}/audit-evidence` (`mainSubmissions[]`) · `GET .../tickets/{id}/audio-playback-url`<br>`PUT .../override-score` · `POST .../publish-grades` · `GET .../export-excel` & `export-pdf` (`503 PDF_SIGNING_CERT_MISSING`) | `examination_officer` (EO 5 bước, Mở khóa BYOD, Publish & Export)<br>`lecturer,department_head` (Hậu kiểm)<br>`student` (Check-in BYOD) | Quản lý toàn bộ vòng đời Kỳ thi/Ca thi EO 5 bước, phát vé không trùng (`session_set_id` 3NF, `candidate_id`), Check-in khóa thiết bị BYOD, Evidence Panel đa câu & Refresh Audio R2 15p, Công bố điểm `OneWayLock` và xuất Excel/PDF ký số PKI |
| 20 | `OfficialExamKioskController` | `POST /api/v1/official-exams/tickets/{ticketId}/heartbeat`<br>**`POST /api/v1/official-exams/tickets/{ticketId}/sections/{sectionId}/complete`** (`carry-over = 0`)<br>**`POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/complete`** (carry-over nội bộ Section)<br>**`POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/consume-audio-play`** (`409 AUDIO_PLAY_LIMIT_EXCEEDED`)<br>**`PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/writing-draft`** (`409 STALE_DRAFT_VERSION`)<br>**`POST /api/v1/official-exams/tickets/{ticketId}/media-urls`** (Refresh Presigned GET 5p)<br>`POST /api/v1/official-exams/anti-cheat/log` (12 `AntiCheatEventType`) | `student` (yêu cầu headers `X-Device-Id`, `X-Kiosk-Session-Token`, `X-Kiosk-Version`) | **`[v3 + v4.1 — Contract v2.0]`** Kiosk Runtime 2 tầng đồng hồ, Pre-Cache Audio R2 Private, đếm lượt nghe nguyên tử, Writing Auto-Save Optimistic Concurrency, Heartbeat 15–30s và Anti-Cheat BYOD |
| 21 | `OfficialExamSubmissionsController` | `POST .../tickets/{id}/questions/{qid}/audio-upload-authorizations` (`+ questionItemId`)<br>`PUT .../tickets/{id}/questions/{qid}/answers` (`+ questionItemId`, `writtenAnswerText`, `draftVersion`, `409 SLOT_LOCKED`/`SECTION_LOCKED`)<br>`POST .../tickets/{id}/submissions/{subId}/next-followup`<br>`PUT .../tickets/{id}/submission` · `GET .../tickets/{id}/submission` | `student`, `lecturer`, `department_head`, `examination_officer`, `admin` | Cấp Presigned PUT tải audio `STT_MSSV.webm` (+ `_I{itemOrder}`), nộp câu trả lời từng lượt (Oral + Writing `TEXT_RUBRIC`), chốt bản nháp writing-draft và nộp toàn bài Persist-First `< 100ms` |
| 22 | `ProctorController` | `GET /api/v1/proctor/shifts/{id}/attendance`<br>`PUT /api/v1/proctor/tickets/{id}/attendance`<br>`POST /api/v1/proctor/shifts/{id}/violations` (16 loại = 12 Kiosk + 4 Proctor) | `proctor,admin` | Giám thị CHỈ điểm danh ghế `1..maxSeats` đối chiếu thẻ SV/CCCD và ghi biên bản vi phạm vào `exam_anti_cheat_logs` + `/hubs/anti-cheat` (R4) |
| 23 | `AppealsController` | `POST /api/v1/student/appeals` · `GET /api/v1/appeals` · `GET /api/v1/appeals/{id}/evidence`<br>`GET /api/v1/examination-officer/appeals/propose-allocation` (`existingActiveCount`, `remainingQuota`)<br>`POST .../assign-lecturer` · `batch-assign`<br>`PUT /api/v1/lecturer/appeals/{id}/regrade`<br>`POST /api/v1/examination-officer/appeals/{id}/decision` | `student` (B1, hạn 3 ngày)<br>`examination_officer` (B2, B3 $\le 24$ bài/GV, B5)<br>`lecturer` (B4) | Quy trình Phúc khảo nội bộ 5 bước do **100% Khảo thí điều phối**, loại trừ Giám khảo đầu, mở ngoại lệ `OneWayLockInterceptor` khi `APPROVED` (R7) |
| 24 | `DeadLetterQueueController` | `GET /api/v1/admin/dlq/tasks` · `POST .../replay` (`409` trong 2p) · `resolve`<br>`GET /api/v1/examination-officer/dlq/tasks` · `POST .../replay` · `resolve` | `admin` (MF-01/02/05)<br>`examination_officer` (MF-04)<br>`department_head`: **❌ Cắt bỏ** | Giám sát và kích hoạt replay hàng đợi lỗi `dead_letter_queues` phân tách độc lập theo luồng (R2) |
| 25 | `AdminController` | `GET/POST/PUT /api/v1/admin/users/*` · `GET/POST .../users/import/{template,preview,commit}`<br>`PUT/PATCH .../users/{id}/status` · `role` (`+ studentCode` tùy chọn)<br>`POST .../users/{id}/reset-password` (No-SMTP)<br>`GET/POST/DELETE .../notifications/*` · `GET/PUT .../system-configs/*`<br>`GET .../audit-logs` · `GET .../diagnostics/runtime` | `admin` | Quản trị người dùng (bulk import, cấp tài khoản `PBKDF2-SHA256`, thu hồi tức thì `auth_version`), `system_configs`, `notifications` 3NF, `audit_logs` và `runtime diagnostics` |
| 26 | `StudentController` | `GET /api/v1/student/dashboard`<br>`GET /api/v1/student/official-exams/{ticketId}/grade` (chỉ mở sau `publish-grades`)<br>`POST /api/v1/student/official-exams/{ticketId}/acknowledge-grade` | `student` (Dashboard hỗ trợ GV/Admin xem) | Bảng điều khiển sinh viên (chỉ lớp `enrolled` trên môn/offering active), xem bảng điểm thi thật sau công bố và xác nhận điểm `ACKNOWLEDGED` |
| 27 | `LecturerController` | `GET /api/v1/lecturer/dashboard` (`/api/v1/dashboard/lecturer`)<br>`GET /api/v1/lecturer/courses` | `lecturer,department_head,admin` | Bảng điều khiển giảng viên & Trưởng BM: câu hỏi chờ duyệt, cần sửa (`NEEDS_REVISION`), ca thi hậu kiểm và đơn phúc khảo |
| 28 | `NotificationsController` | `GET /api/v1/notifications`<br>`PUT/POST/PATCH /api/v1/notifications/{id}/read`<br>`PUT/POST /api/v1/notifications/read-all` | Authenticated (All 6 Roles) | Hộp thư thông báo chuông trong ứng dụng (FE-11) thay thế SMTP (No-SMTP R2) |
| 29 | `SpeechController` | `GET /api/v1/speech/voices` (Public)<br>`GET/POST /api/v1/speech/tts` · `POST /api/v1/speech/stt` (`<= 25MB`, Magic Bytes `413`/`415`)<br>`GET/POST /api/v1/speech/edge-cooldown/{status,reset}` | `voices`: Public<br>`tts`/`stt`: Authenticated<br>`cooldown`: `admin,department_head` | Tổng hợp giọng đọc Giám khảo AI (TTS dự phòng) và nhận diện giọng nói sinh viên (Resilient STT Gemini + Cloudflare Whisper) |
| 30 | `StorageController` | `POST /api/v1/storage/upload-audio` (`<= 25MB`, Magic Bytes `413`/`415`)<br>`POST /api/v1/storage/upload-question-image` | `student,lecturer,department_head,admin` | Stream âm thanh bóc băng nhanh Zero-R2 cho màn hình đệm và alias tải ảnh câu hỏi MF-03 |
| 31 | `VerificationController` | `GET /api/v1/verification/grades/{certificateHash}` | Public (`AllowAnonymous`, Rate Limited) | Xác thực công khai chữ ký số SHA-256 trên báo cáo bảng điểm PDF ký số PKI qua mã QR |
| 32 | `InClassShiftsController` | `GET /api/v1/in-class-shifts/pool-stats` · `POST/PUT/DELETE .../in-class-shifts/*`<br>`POST .../{id}/{activate,close}` · `GET .../{id}/current-password` (TOTP 5p + `grace_until` 60s)<br>`POST .../{id}/{join,resume,submit-answer,finish}` (`202 Accepted`)<br>`POST .../{id}/submissions/{subId}/next-followup`<br>`GET .../{id}/submissions` · `PUT .../grade`<br>**`POST .../{id}/participants/{studentId}/absent`** (`409` nếu `SCHEDULED`/đã nộp)<br>`POST .../{id}/finalize-grades` (`FINALIZED` + One-Way Lock)<br>**`GET .../{id}/export`** (`.xlsx`) · `GET .../{id}/results` | `lecturer` (`Class.LecturerId` độc quyền — GV khác `403`)<br>`student` (Vào thi OTP, `resume`, **chỉ xem điểm sau `FINALIZED`**) | Ca thi trong lớp MF-05 (Zero-R2): nguồn đề `ALL_COURSE_BANK \| SELECTED_CLOS`, TOTP 5m + `grace_until` 60s, Anti-Collision, đánh dấu vắng mặt, xuất Excel `.xlsx`, đẩy điểm real-time `/hubs/in-class-shift` cho GV & khóa One-Way Lock `FINALIZED` (R6) |
| 33 | `AbuseDiagnosticsController` | `GET /api/v1/diagnostics/abuse` | `admin` | Chẩn đoán an ninh, thống kê tần suất chặn Rate Limiting (`HTTP 429`) và brute-force trên nhóm Auth/API |

---
### 6.4. Mẫu Code Tích Hợp Frontend React 19 (Dual Auth Cookie Session, MF-01 & MF-05 SignalR Hubs)

#### 1. Đăng nhập Kép, Khôi phục Phiên Tab Mới (`oes_refresh_session`) & Thu hồi `auth_version`
- **Biến môi trường `.env`:** `VITE_GOOGLE_CLIENT_ID=<google-oauth-client-id>.apps.googleusercontent.com`
- **Luồng Google Login:** Gọi `POST /api/v1/auth/google-challenge` lấy `nonce` $\to$ dùng Google Identity Services lấy `idToken` gắn `nonce` $\to$ gọi `POST /api/v1/auth/google-login` với `{ idToken }` (`withCredentials: true`).
- **Luồng Tài khoản Trường cấp (`username`/`password`):** Gọi `POST /api/v1/auth/password-login` với `{ username, password }` (`PBKDF2-SHA256`). Nếu response trả về `mustChangePassword: true`, điều hướng bắt buộc sang màn hình `POST /api/v1/auth/change-password` trước khi vào các trang nghiệp vụ.
- **Khôi phục phiên khi mở tab mới & Silent Refresh:** Khi khởi tạo tab mới (`accessToken` trong `AuthContext`/`sessionStorage` của tab đang rỗng) hoặc khi Axios nhận `HTTP 401 Unauthorized`, gọi `POST /api/v1/auth/refresh-token` với `withCredentials: true` (phối hợp khóa đa tab qua `BroadcastChannel` & Web Locks) để trình duyệt gửi HttpOnly cookie `oes_refresh_session` lên Server nhận lại `accessToken` mới, sau đó gọi `GET /api/v1/auth/me` nạp `CurrentUserDto`. Nếu tài khoản vừa đổi mật khẩu / bị khóa / đổi role làm tăng `users.auth_version`, endpoint trả `401`/`403` và Client xóa trạng thái đăng nhập ngay lập tức.

#### 2. Hook SignalR cho `MF-01` (`/hubs/practice`) & `MF-05` (`/hubs/in-class-shift`)
- **MF-01 (`usePracticeHub.ts`):** Kết nối tới `${import.meta.env.VITE_BACKEND_ORIGIN}/hubs/practice` kèm `accessTokenFactory: () => getAccessToken() ?? ''` (tuyệt đối không lưu token ở `localStorage`), gọi `JoinSession(sessionId)` và lắng nghe `ReceiveGradingResult`:
  - Nếu `result.needsFollowUp === true` và `result.followUpPrompt`: Hiển thị thẻ câu hỏi phụ ngay trong phiên.
  - Nếu `result.needsFollowUp === false`: Mở Scorecard hiển thị điểm tổng và chi tiết từng tiêu chí Rubric.
  - Khi nhận `HTTP 410 Gone` (quá 5 phút không tương tác): Thông báo phiên đã tự động đóng và hiển thị bảng tổng kết điểm các câu đã làm.
- **MF-05 (`useInClassShiftHub.ts`):** Kết nối tới **`${import.meta.env.VITE_BACKEND_ORIGIN}/hubs/in-class-shift`**, gọi `JoinShift(shiftId)`:
  - **Dashboard Giảng viên (`Class.LecturerId`):** Lắng nghe `InClassSubmissionGraded` để cập nhật điểm `aiScore` / `finalScore` thời gian thực của cả lớp khi Worker `x12` chấm song song.
  - **Màn hình Sinh viên:** Chỉ lắng nghe trạng thái tiến trình (`đã nộp / đang chấm / đã chấm`), câu hỏi phụ (nếu có) và sự kiện **`InClassShiftGradesFinalized`**; chỉ sau khi Giảng viên bấm Chốt điểm (`FINALIZED`, `isLocked === true`) mới gọi `GET /api/v1/student/in-class-shifts/{id}/my-submissions` để hiển thị con số điểm & nhận xét.

---

### 6.5. Hướng Dẫn Tích Hợp Chuỗi Phân Cấp Học Thuật 4 Cấp (R5) Cho Frontend

Chuỗi nghiệp vụ phân cấp học thuật bảo đảm tính phân quyền theo quy chế ĐH FPT TP.HCM:
1. **Admin khởi tạo Danh mục & Gán Trưởng Bộ Môn:**
   - Tạo học kỳ: `POST /api/v1/semesters` (FE-08, không xóa).
   - Tạo chương trình đào tạo & gán Trưởng BM: `PUT /api/v1/academic-programs/{id}/department-head`.
   - Tạo môn học & gán Trưởng BM phụ trách môn: `POST /api/v1/courses` và `PUT /api/v1/admin/courses/{id}/assign-department-head`.
   - Mở đợt giảng dạy môn học trong kỳ: `PUT /api/v1/semesters/{id}/course-offerings`.
2. **Trưởng Bộ Môn quản trị CLO 3NF & Phân công Giảng viên giảng dạy:**
   - Lấy danh sách môn học được phép quản trị CLO: `GET /api/v1/courses/managed-for-clos`.
   - Thiết lập đầy đủ CRUD danh mục chuẩn đầu ra `course_clos`: `POST /api/v1/courses/{id}/clos`, `PUT /api/v1/courses/{id}/clos/{cloId}` và `DELETE /api/v1/courses/{id}/clos/{cloId}` (nếu CLO đã được câu hỏi hoặc cấu trúc đề sử dụng, Backend trả **`HTTP 409 Conflict`**; Frontend giải thích rõ cho Trưởng Bộ Môn và gợi ý chuyển `isActive = false` qua `PUT`).
   - Phân công danh sách giảng viên phụ trách môn: `POST /api/v1/department-head/courses/{id}/lecturers` và `PUT /api/v1/course-offerings/{id}/lecturers`.
3. **Giảng viên đọc CLO active, tạo Lớp học phần & Quản lý mật khẩu lớp:**
   - Đọc danh sách CLO đang hoạt động của môn mình dạy: `GET /api/v1/courses/{id}/clos?activeOnly=true`.
   - Tạo lớp học phần: `POST /api/v1/lecturer/classes` (hoặc `POST /api/v1/lecturer/course-offerings/{id}/classes`) kèm `code`, `name`, `maxStudents`, `allowSelfEnrollment`, `password`.
   - Đổi mật khẩu tham gia lớp: `POST /api/v1/classes/{id}/reset-password`; thêm/xóa SV thủ công qua `POST/DELETE /api/v1/lecturer/classes/{classId}/students/*` (ghi cùng một chuẩn bản ghi `class_enrollments` như khi SV tự join).
4. **Sinh viên tra cứu & Tự ghi danh vào Lớp học phần (Mở cổng Enrollment Gate):**
   - Tìm kiếm lớp mở: `GET /api/v1/student/classes/search?keyword=PRN231&onlyAvailableToJoin=true`.
   - Nhập mật khẩu lớp để ghi danh: `POST /api/v1/student/classes/join` kèm `{ "classId": "...", "joinCode": "...", "password": "..." }` (đồng nhất bản ghi `class_enrollments` với đường GV thêm trực tiếp và được bảo vệ bởi PostgreSQL transaction-scoped advisory lock chống vượt `maxStudents`). Sau khi `status == "enrolled"`, sinh viên mới đủ điều kiện vượt qua **Enrollment Gate (`HTTP 403`)** để vào `MF-01` và `MF-02`.

---

### 6.6. Hướng Dẫn Tích Hợp Ca Thi Trong Lớp (MF-05 / R6) — Pool Stats, Projector View & Chốt Điểm `FINALIZED`

*(Lưu ý đồng bộ: Hợp đồng `SELECTED_CLOS` + `selectedDifficulties` + `pool-stats` đã đồng bộ triển khai trên cả **Backend & Frontend**; các ca thi lịch sử cũ `SELECTED_POOL` tiếp tục đọc và vận hành tương thích ngược an toàn).*

Quy trình tổ chức kiểm tra vấn đáp lấy điểm quá trình trực tiếp tại lớp học (chỉ dành cho Giảng viên trực tiếp phụ trách lớp `Class.LecturerId == actorId`):
1. **Bước chuẩn bị & Tạo Ca thi theo CLO/Độ khó (`ALL_COURSE_BANK | SELECTED_CLOS`):**
   - Khi Giảng viên chọn lớp học phần trên Form tạo ca, gọi `GET /api/v1/lecturer/in-class-shifts/pool-stats?classId={classId}` để hiển thị trực quan số câu hỏi hợp lệ (`APPROVED` + `isActive`) theo từng mức `easy/medium/hard` của toàn môn (`courseBankCounts`) và của từng `CourseClo` active (`clos`).
   - Giảng viên chọn `totalQuestionsPerStudent` (`1..10`), `selectedDifficulties` (`["easy", "medium", "hard"]`), và `questionPoolMode` (`"ALL_COURSE_BANK"` hoặc `"SELECTED_CLOS"` kèm `selectedCloIds` — không chọn từng câu hỏi lẻ). Nếu chọn nhiều CLO hơn số câu mỗi SV hoặc thiếu câu ở bất kỳ CLO/mức độ nào, xử lý lỗi `422 Unprocessable Entity` hiển thị rõ CLO/mức thiếu.
2. **Màn hình Máy chiếu của Giảng viên (Projector View — TOTP 5 phút):**
   - Kích hoạt ca thi `POST /api/v1/lecturer/in-class-shifts/{id}/activate` và polling `GET /api/v1/lecturer/in-class-shifts/{id}/current-password` theo `remainingSeconds` để hiển thị mã OTP 6 ký tự xoay vòng mỗi 300 giây (kèm Grace Period 30–60 giây chống trễ mạng).
3. **Màn hình Làm bài của Sinh viên (Zero-R2 & Ẩn điểm trước `FINALIZED`):**
   - Sinh viên thuộc lớp nhập OTP tại `POST /api/v1/student/in-class-shifts/{id}/join` nhận cố định $N$ câu cân bằng CLO/độ khó (nếu F5/rớt mạng gọi `POST .../resume` nhận lại đúng bộ câu đó).
   - Sinh viên thu âm giọng nói $\to$ STT lấy `transcript` $\to$ nộp bài `POST /api/v1/student/in-class-shifts/{id}/submit-answer` (Zero-R2). Nếu có câu hỏi phụ (`next-followup`), sinh viên có thể trả lời để được bù điểm `ComputeEffectiveQuestionScore` hoặc bấm **Bỏ qua** để giữ nguyên điểm câu chính.
   - **Quy tắc UI Sinh viên bất biến:** Khi đang thi, Sinh viên chỉ thấy trạng thái **`đã nộp / đang chấm / đã chấm`** + câu hỏi phụ (nếu có); con số điểm (`aiScore`, `finalScore`) và nhận xét từ Backend đều là `null` và **chỉ hiển thị sau khi Giảng viên bấm Chốt điểm (`FINALIZED`)**.
4. **Màn hình Hậu kiểm Real-Time & Chốt Bảng Điểm của Giảng viên (`/hubs/in-class-shift`):**
   - Giảng viên kết nối `/hubs/in-class-shift` (`JoinShift(shiftId)`) và gọi `GET /api/v1/lecturer/in-class-shifts/{id}/submissions` để xem điểm AI chấm song song (`x12`) cập nhật trực tiếp theo thời gian thực.
   - Điều chỉnh điểm hậu kiểm: `PUT /api/v1/lecturer/in-class-shifts/{id}/submissions/{submissionId}/grade` (`AUDITED`).
   - Bấm **Chốt điểm**: `POST /api/v1/lecturer/in-class-shifts/{id}/finalize-grades` $\to$ kích hoạt `status = "FINALIZED"`, `isLocked = true` (One-Way Lock `HTTP 403`), đồng thời mở khóa cho toàn bộ Sinh viên xem điểm và nhận xét chính thức.

---

### 6.7. Hướng Dẫn Tạm Dừng & Tiếp Tục Phiên Thi Thử Server-Authoritative (`pause` & `resume` — MF-02)

Nhằm đảm bảo đồng hồ thi thử (MF-02) chính xác tuyệt đối từ phía máy chủ và không bị gián đoạn khi sinh viên tạm dừng hoặc tải lại trang:
1. **Khởi tạo Phiên & Kiểm tra Điều kiện:**
   - Gọi `POST /api/v1/mock-exams/sessions` với `{ courseId, hasFollowUp }`. Xử lý rõ 3 mã lỗi nghiệp vụ: `403 Forbidden` (chưa ghi danh lớp active), `409 Conflict` (Trưởng BM chưa cấu hình `ExamStructure` active cho môn), và `429 Too Many Requests` (hết hạn ngạch `max_mock_exams_per_day` theo GMT+7).
2. **Tạm dừng Đồng hồ (`POST /api/v1/mock-exams/sessions/{id}/pause`):**
   - Khi sinh viên bấm nút Tạm dừng hợp lệ, gọi `POST /api/v1/mock-exams/sessions/{id}/pause`. Server lưu mốc `paused_at` và trả về `{ remainingSeconds }` đã đóng băng.
3. **Tiếp tục Phiên / Khôi phục Sau Khi F5 (`POST /api/v1/mock-exams/sessions/{id}/resume`):**
   - Khi sinh viên bấm Tiếp tục hoặc khi component mount lại sau khi F5 / mất kết nối mạng, gọi **`POST /api/v1/mock-exams/sessions/{id}/resume`** (không tạo ca mới, không trừ thêm quota).
   - Server tính bù khoảng thời gian tạm dừng dựa trên cột `paused_at`, xóa `paused_at = null` và trả về `remainingSeconds` chuẩn xác từ đồng hồ Server-Authoritative cùng danh sách `questions`, `currentQuestionIndex` và các câu trả lời đã lưu.

---

### 6.8. Danh Mục Dữ Liệu Test Đã Seed Sẵn Xuống CSDL (6 Môn Học — 186+ Câu Hỏi Chuẩn FLM)

Hệ thống đã tự động nạp sẵn (qua cả `DevelopmentDataSeeder` trong C# khi khởi động API/chạy `--seed-only` lẫn `infra/postgres/init/02_seed.sql`) đầy đủ **6 môn học Kỹ thuật Phần mềm**, bao gồm **3 môn cốt lõi** (`PRN231`, `SWD392`, `SWR302`) và **3 môn đã gen sẵn bộ câu hỏi chuẩn FLM** (`PRF192`, `CSD201`, `DBI202` — tổng cộng **24 CLOs, 108 câu hỏi Luyện tập/Thi thử/Thi trên lớp `practice_questions` + 78 câu hỏi Thi thật `exam_questions` = 186 câu hỏi**, kèm Rubrics $\sum = 10.0$, ExamStructures, ExamSets, AcademicProgram `SE`, CourseOfferings, Classes và InClassExamShifts):

| Mã Môn | Tên Môn Học | Course ID (`courses.id`) | Mã Lớp (`classes.code`) | Mã Ghi Danh (`joinCode`) | Mật Khẩu Lớp (`password`) | Ca Thi Trong Lớp Mẫu (`in_class_exam_shifts.id`) | Số Câu Hỏi Đã Seed (`APPROVED`) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **PRF192** | Programming Fundamentals | `22222222-0000-0000-0000-000000000004` | `SE1804-PRF` | `SE1804PRF` | `123456` | `77778888-0000-0000-0000-000000000004` | **62 câu** (36 Practice + 26 Exam) / 8 CLOs |
| **CSD201** | Data Structures and Algorithms | `22222222-0000-0000-0000-000000000005` | `SE1805-CSD` | `SE1805CSD` | `123456` | `77778888-0000-0000-0000-000000000005` | **62 câu** (36 Practice + 26 Exam) / 8 CLOs |
| **DBI202** | Introduction to Databases | `22222222-0000-0000-0000-000000000006` | `SE1806-DBI` | `SE1806DBI` | `123456` | `77778888-0000-0000-0000-000000000006` | **62 câu** (36 Practice + 26 Exam) / 8 CLOs |
| **PRN231** | Building Cross-Platform Back-End Application With .NET | `22222222-0000-0000-0000-000000000001` | `SE1801-NET` | `SE1801NET` | `123456` | `77778888-0000-0000-0000-000000000001` | Có sẵn CLOs, Rubrics, ExamSet & Questions |
| **SWD392** | Software Architecture and Design | `22222222-0000-0000-0000-000000000002` | `SE1802-ARC` | `SE1802ARC` | `123456` | `77778888-0000-0000-0000-000000000002` | Có sẵn CLOs, Rubrics, ExamSet & Questions |
| **SWR302** | Software Requirements | `22222222-0000-0000-0000-000000000003` | `SE1803-REQ` | `SE1803REQ` | `123456` | `77778888-0000-0000-0000-000000000003` | Có sẵn CLOs, Rubrics, ExamSet & Questions |

---
*(Hợp đồng giao diện API Contract v6.4 này là tài liệu pháp lý kỹ thuật bất biến giữa hệ thống 2 Client [Web SPA + Desktop Kiosk] và Backend .NET 8 Clean Architecture, bảo đảm tính toàn vẹn 100% khi tích hợp hệ thống).*


