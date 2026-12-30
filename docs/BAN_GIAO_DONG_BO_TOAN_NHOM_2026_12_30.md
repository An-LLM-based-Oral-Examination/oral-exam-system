# Bàn Giao Đồng Bộ Toàn Nhóm & Hợp Đồng API Đợt 1–4 (`30/12/2026`)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM (SEP490 — **FA26SE166**, Đại học FPT TP.HCM)  
> **Người ban hành:** Nguyễn Quang Thành (Team Leader & Lead BE Architect)  
> **Gửi tới:** **Lê Vũ Hoàng**, **Phạm Nguyễn Đăng Hải**, **Nguyễn Trọng Tốt** cùng AI Coding Agent trên máy từng thành viên  
> **Mốc đồng bộ Git:** `origin/develop` @ **`a28ea889`+** (CI GitHub Actions xanh 100% cả 7 cổng) · `oral-exam-desktop-kiosk` @ **`18dbdb6`** (`v0.3.0`)

---

## 0. Tóm Tắt Hiện Trạng & Việc Cần Làm Ngay Khi Kéo Code

### 0.1. Những gì đã có sẵn trên `origin/develop` (Thành đã hoàn tất 100%)
Toàn bộ phần **Backend Đợt 1 → Đợt 4**, **CSDL Migration `#34`** (`57 → 60` bảng 3NF / `34` migrations + bộ đối soát khởi động PG16 + dữ liệu mẫu Tiếng Anh `Part 1–2–3` & Khung đề `MOCK`) và **trọn gói Backend + Giao diện Ca thi trên lớp `MF-05` (`CT-5` + `CT-7`)** đã lên `origin/develop` và vượt qua toàn bộ bộ kiểm thử (`5,070` Unit + `220 × 3` PostgreSQL 16 Integration + `1,781` Vitest + `115` Playwright E2E + Docker Prod):

| Nhóm đã hoàn thành trên `origin/develop` | Nội dung sẵn sàng cho nhóm nối giao diện & Desktop |
| :--- | :--- |
| **Đợt 1 + `FIX-SYNC` (Backend)** | Đủ `P0-1..P0-6`, `P1-1..P1-3`, `P1-5..P1-8`, `P2-1`, đồng bộ biên nhận `AUDITED`/`LOCKED`, ghim `KioskSecurity:RequiredVersion = "0.3.0"`, khóa an toàn chấm từ đơn `PEN401` khi STT rỗng, sửa xáo trộn `MockExam` & fallback `Appeals`. |
| **Đợt 2 (`CT-1`, `CT-2` BE, `CT-8` BE)** | Migration `#34` (`AddEnglishPracticeBankAndMockBlueprints`, `60` bảng 3NF), CRUD Kho Luyện tập Tiếng Anh `Part 1–2–3` (khóa cứng `Part 4`), API gỡ băng ngữ liệu nghe `POST /api/v1/questions/transcribe-stimulus-audio` + AI sinh đề từ học liệu gốc (`SE` & `ENT/PEN`), và gói API Khảo thí Phần 1 (khóa danh sách theo từng phòng tại `StartTime` bỏ khóa `00:00`, chống trùng giờ 2 môn, thu hồi mở đề, hủy cả phòng sự cố `cancel-system-fault` bỏ `KT-12`, lọc Ngành/Kỳ, lấy danh sách thi lại từ `FE`, công bố & xuất Excel toàn đợt). |
| **Đợt 3 (`CT-3` BE, `CT-4` BE, `CT-5` BE+FE)** | Backend Luyện tập Tiếng Anh `MF-01` (`Part 1–2–3`, Điền khuyết `TEXT` + `VOICE`, `0` gọi Azure PA1), Backend Thi thử Tiếng Anh `MF-02` theo Khung đề `MOCK` 2 tầng `Part 1 → 2 → 3` thang `10.00`, và trọn gói Backend + Giao diện Web `MF-05` chọn Loại câu hỏi + số bài + giỏ câu vừa học. |
| **Đợt 4 (`CT-6` BE, `CT-7` BE+FE, `CT-9` BE)** | Trọn 5 gói Backend `MF-04` (điểm danh `[-15p, +10p]` khóa 2 chiều & che Lobby an toàn, đóng băng đồng hồ mọi ca văng Desktop App `HOLD` kẹp trần `Shift.EndTime` + `#6, #9`, mở tự retry gói bài đã khóa tới `Shift.EndTime + 2p`, đổi máy chết nguồn trước `Shift.EndTime`, biên nhận `requiredAnswers` 3 trạng thái & cổng đối soát `05-A`), trọn gói Cảnh báo an ninh `MF-05` (`CT-7`), và API lưu xác nhận hậu kiểm không khóa sớm (`confirm-audit`) + gợi ý chấm chéo + cảnh báo quá hạn SLA `> 48h` (`CT-9`). |

### 0.2. Lệnh kéo code & cập nhật CSDL trên máy từng thành viên
```powershell
git checkout develop
git pull origin develop
```
- Khi chạy Backend (hoặc Docker PG16), hệ thống tự áp Migration `#34` lên `60` bảng và nạp sẵn dữ liệu mẫu Tiếng Anh `Part 1–2–3` + Khung đề `MOCK`.
- **Lưu ý đặc biệt cho Hải:** Migration `#34` đã hoàn tất trên `develop` — **tuyệt đối không chạy `dotnet ef migrations add` tạo migration mới**; Hải tập trung 100% vào phần Giao diện Trưởng bộ môn và Thi thử `MF-02`.

### 0.3. Ranh giới khóa tệp chống xung đột Git (`Zero Git-Conflict File Lock`)

| Thành viên | Khu vực tệp ĐỘC QUYỀN chỉnh sửa | Khu vực CẤM chạm để không đụng Git |
| :--- | :--- | :--- |
| **Lê Vũ Hoàng** | `frontend/src/pages/examination-officer/**`, `frontend/src/components/examination-officer/**`, `shiftGroups.ts`, `ExamRecoveryPanel.tsx`, `IncidentCenter.tsx`, `AuditEvidencePage.tsx`, `CreateQuestionPage.tsx`, `EditQuestionDraftDialog.tsx`, `ExamAuthoringPage.tsx`, `PaperPresentationFields.tsx`, `paperPresentation.ts`, `Practice*.tsx`, `officialExam.service.ts` *(giữ cô lập `eoPortal.css`)* | Không sửa `backend/**`, màn Trưởng BM / `ExamPaperAuthoringDialog.tsx` / `MockExam*.tsx` của Hải, hay `InClassShift*.tsx` / `admin/**` của Thành. |
| **Phạm Nguyễn Đăng Hải** | `frontend/src/pages/department-head/**`, `ExamPreparationDetailPage.tsx`, `ExamBankDeliverySelector.tsx`, `CourseBankCurationPanel.tsx`, `OfficialBlueprintEditorPanel.tsx`, `ExamPaperAuthoringDialog.tsx`, `frontend/src/lib/examPaperAuthoring.ts`, `MockExam*.tsx` | Không sửa `backend/**` (kể cả `Migrations/`), không sửa màn Khảo thí / `ExamAuthoringPage.tsx` / `Practice*.tsx` của Hoàng. |
| **Nguyễn Trọng Tốt** | Toàn bộ repo **`oral-exam-desktop-kiosk`** (`App.tsx`, `ExamScreen.tsx`, `offline-draft.ts`, `submission-receipts.ts`, `api.ts`, `section-runtime.ts`) + phối hợp chốt hợp đồng ngoại lệ `AI_ROLEPLAY` `15–30s` với Thành | Không tự sửa đè `05_Source_Code/backend/**` trước khi hai bên chốt xong hợp đồng API Mục `3.6`. |
| **Nguyễn Quang Thành** | `05_Source_Code/backend/**`, `frontend/src/pages/admin/**`, `InClassShift*.tsx`, `StudentInClassExamPage.tsx`, điều phối review PR, nghiệm thu giọng thật `PEN401` & vận hành VPS | Không chạm `oral-exam-desktop-kiosk` của Tốt và các trang giao diện của Hoàng & Hải. |

### 0.4. Câu lệnh Copy-Paste giao thẳng cho AI Agent trên máy từng bạn

- **Trên máy Lê Vũ Hoàng:**
  > *"Đọc kỹ `AGENTS.md`, `frontend/AGENTS.md` và `docs/BAN_GIAO_DONG_BO_TOAN_NHOM_2026_12_30.md` (Phần 0 & Phần 1 dành cho Lê Vũ Hoàng). Backend Đợt 1–4 và Migration #34 đã có sẵn trên `develop`. Hãy kiểm tra phạm vi tệp độc quyền của tôi, giữ cô lập `eoPortal.css`, không chạm `backend/` hay màn Trưởng BM/Thi thử của Hải, rồi triển khai lần lượt các gói giao diện trong Phần 1 kèm kiểm chứng `npm run lint`, `npx tsc -b`, `npx vitest run`, `npm run build` xanh 100%."*
- **Trên máy Phạm Nguyễn Đăng Hải:**
  > *"Đọc kỹ `AGENTS.md`, `frontend/AGENTS.md` và `docs/BAN_GIAO_DONG_BO_TOAN_NHOM_2026_12_30.md` (Phần 0 & Phần 2 dành cho Phạm Nguyễn Đăng Hải). Migration #34 và toàn bộ Backend đã có sẵn trên `develop`, tuyệt đối không tạo thêm migration hay sửa C# Backend, không chạm màn Khảo thí/`ExamAuthoringPage.tsx` của Hoàng. Hãy triển khai trọn gói giao diện Trưởng bộ môn Đợt 1 (Mục 2.1) và giao diện Khung đề `MOCK` + Thi thử Tiếng Anh `MF-02` (Mục 2.2), chạy đủ `npm run lint`, `npx tsc -b`, `npx vitest run`, `npm run build` xanh 100%."*
- **Trên máy Nguyễn Trọng Tốt:**
  > *"Đọc kỹ `05_Source_Code/docs/BAN_GIAO_DONG_BO_TOAN_NHOM_2026_12_30.md` (Phần 0 & Phần 3 dành cho Nguyễn Trọng Tốt) và đồng bộ trên repo `oral-exam-desktop-kiosk` @ `18dbdb6`. Toàn bộ 5 gói Backend `MF-04` (`CT-6`) đã lên `05_Source_Code` `develop`. Không sửa đè `05_Source_Code/backend/**` khi chưa chốt hợp đồng ngoại lệ `AI_ROLEPLAY` 15–30s với Thành; hãy kiểm tra nhánh `feat/roleplay-conversation`, gửi đề xuất API ngoại lệ 15–30s, đồng thời triển khai các mục Desktop Kiosk tại Phần 3."*

---

## PHẦN 1 — BÀN GIAO CHO LÊ VŨ HOÀNG (FE KHO CÂU HỎI AI, LUYỆN TẬP `MF-01`, KHẢO THÍ & HẬU KIỂM)

### 1.1. Gói FE Đợt 1 cần hoàn tất (`7` mục nhỏ)
1. **`P0-2` (`ExaminationOfficerExamDetailPage.tsx`):** Mở lại nút cập nhật tăng `RequiredSetCount` khi phát sinh thêm thí sinh hoặc tách ca sau lần bàn giao đầu (`newRequiredSetCount > activeDeliveredSetCount`).
2. **`P0-5` (`shiftGroups.ts`):** Gom nhóm ca Tiếng Anh `SHARED_PER_SHIFT` theo `(originalStartTime ?? startTime, originalEndTime ?? endTime)` và đồng bộ hộp thoại kéo dài giờ kết thúc cho cả nhóm ca.
3. **`P0-6` (`KT-01, KT-02`):** Trong `SingleShiftDialog.tsx` và `RequestSemesterPreparationDialog.tsx`, chỉ cho phép chọn Học kỳ đang mở & chưa qua `endDate` (bộ lọc tra cứu vẫn giữ kỳ cũ kèm nhãn `(Đã đóng)`). Trên `ExaminationOfficerExamDetailPage.tsx`, chuyển Bước 1–4 sang **Chỉ xem (Read-only)** khi đợt thi `concluded`, `cancelled` hoặc thuộc học kỳ đã đóng.
4. **`P1-1` (`ExamAuthoringPage.tsx`):** Ẩn nhãn đỏ *"Quá hạn"* cho phân công thuộc đợt thi đã bàn giao đủ hoặc đã chuyển sang Khung đề `v2`.
5. **`P1-3` (`CreateQuestionPage.tsx`, `EditQuestionDraftDialog.tsx`, `PaperPresentationFields.tsx`, `paperPresentation.ts`):** Đồng bộ kiểm tra và lưu `itemGroups`, vai diễn/gợi ý `AI_ROLEPLAY` (`0..10` `cues[]` khi chưa gắn khung cụ thể), và đoạn văn đục lỗ `ORAL_CLOZE_READ_ALOUD`.
6. **`P1-5` (`ExaminationOfficerExamDetailPage.tsx`):** Hiển thị cảnh báo `bufferWarning` trả về từ `GET /shifts` và hộp thoại Tạo/Sửa ca khi thời lượng ca ngắn hơn Khung đề hoặc thiếu khoảng đệm `15–30 phút`.
7. **`P1-6` & `FIX-SYNC` (`ExaminationOfficerGradePublicationPage.tsx`, `officialExam.service.ts`):** Đọc `gradingStatus` / `gradingFailureCode` (`AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE`, `409 AI_ROLEPLAY_OUTAGE_REVIEW_REQUIRED`) để hiện đúng trạng thái *"Chờ Giám khảo chấm xác nhận bài gặp sự cố AI"*; dùng `readNullableNumber` cho điểm phát âm rỗng (`null`) để không biến thành `0` giả trên màn hậu kiểm.

### 1.2. Kho câu hỏi Luyện tập Tiếng Anh & Sinh câu hỏi AI từ Học liệu gốc (`CT-1`, `CT-2`)
1. **CRUD Kho câu hỏi Luyện tập (`usageScope = "practice"`, `/api/v1/questions`):**
   - `POST /api/v1/questions/draft` & `PUT /api/v1/questions/{id}` nhận thêm: `questionTypeId` *(bắt buộc cho môn Tiếng Anh `ENT/PEN/ENG`)*, `audioObjectKey` *(khóa R2 private `<= 25MB` từ `/upload-audio`, cấm lưu URL public)*, `authoringConfigJson` (`<= 8192` bytes), `items[]` (`{ orderIndex, promptText, expectedAnswer?, scoringNotes?, internalWeight?, promptTtsAudioKey? }`).
   - Chặn cứng 3 loại `Part 4` (`ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL`) khỏi Kho Luyện tập với `422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK`.
   - `GET /api/v1/questions` hỗ trợ lọc `questionTypeId?`, `archetypeCode?`, trả thêm `questionTypeId`, `questionTypeCode`, `questionTypeName`, `archetypeCode`, `hasAudio`, `itemCount`, `audioObjectKey`, `authoringConfigJson`. Nghe thử qua `GET /api/v1/questions/{id}/audio-preview-url` (link tạm 5 phút).
2. **Gỡ băng ngữ liệu nghe trước khi sinh AI (`POST /api/v1/questions/transcribe-stimulus-audio`):**
   - **Request:** `{ "courseId": "<guid>", "audioObjectKey": "<r2-private-key>" }`
   - **Response (`200 OK`):** `{ "courseId", "audioObjectKey", "transcript", "rawTranscript", "provider", "usedFallback", "confidenceScore" }` (dùng STT nội bộ, `0` gọi Azure Speech PA1). Hiển thị `transcript` lên ô soạn thảo cho Giảng viên rà sửa tên riêng trước khi bấm Sinh AI.
3. **Sinh câu hỏi AI (`POST /api/v1/questions/generate-from-clo`):**
   - Giữ nguyên luồng môn `SE` (Tiếng Việt theo `CLO + Bloom + Độ khó + Chủ đề`).
   - Mở thêm các trường cho Tiếng Anh (`ENT/PEN`, sinh 100% Tiếng Anh):
     ```json
     {
       "courseId": "<guid>",
       "targetBank": "PRACTICE",
       "usageScope": "practice",
       "questionTypeId": "<guid>",
       "cefrLevel": "B1",
       "topic": " Workplace Communication ",
       "numberOfQuestions": 1,
       "subItemCount": 5,
       "sourcePassage": "Đoạn văn gốc GV dán sẵn (tùy chọn cho Cloze / Reading)...",
       "audioObjectKey": "<bắt buộc với bài Nghe Part 2.2 / Part 4C>",
       "verifiedTranscript": "<bản chữ GV đã rà soát sau bước gỡ băng>",
       "imageObjectKey": "<khóa ảnh R2 tùy chọn>"
     }
     ```
   - Bài Nghe thiếu audio/transcript trả `422 AUDIO_SOURCE_REQUIRED`; chọn `targetBank = "PRACTICE"` với loại câu Part 4 trả `422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK`.

### 1.3. Giao diện Luyện tập `MF-01` Tiếng Anh (`CT-3` — `PracticePage.tsx` & `PracticeSessionPage.tsx`)
- `POST /api/v1/practice/sessions`: truyền thêm `questionTypeIds?: string[]` (chỉ hiển thị & cho tích chọn các loại câu thuộc `Part 1–2–3`; giữ nguyên môn `SE` và phòng *Live Voice AI*).
- Dữ liệu câu hỏi trong `StartSession` & `NextQuestion` trả thêm: `questionTypeId`, `questionTypeCode`, `questionTypeName`, `archetypeCode`, `audioPreviewUrl` (link nghe tạm 5 phút cho `Part 2.2`), `authoringConfigJson`, `items?: { id, orderIndex, promptText, internalWeight }[]`.
- `POST /api/v1/practice/sessions/{sessionId}/answers` & `/batch-submit` nhận thêm `questionItemId?: string`, `inputModality?: "VOICE" | "TEXT"`:
  - **Điền khuyết (`ORAL_CLOZE_READ_ALOUD`):** Cho sinh viên chuyển đổi linh hoạt **`Gõ từ vào ô trống (TEXT)`** ↔ **`Bấm Mic đọc to (VOICE)`** (nộp thống nhất theo 1 kiểu trên cùng 1 câu, trộn cả bài + từng ô trả `409 MIXED_SUBMISSION_GRANULARITY`).
  - **Đọc / Nghe nhiều ý (`STIMULUS_MULTI_ORAL`):** Dùng `VOICE` + `questionItemId`.
  - **Viết luận (`TEXT_WRITING`):** Dùng khung soạn bài luận `TEXT` (`questionItemId = null`).

### 1.4. Toàn bộ Hợp đồng API Cổng Khảo thí, Giám thị & Hậu kiểm (`CT-8`, `CT-6`, `CT-9` — `0` Migration)
1. **Khóa thao tác theo từng phòng thi (bỏ khóa cả đợt lúc `00:00`) & Thu hồi mở đề (`KT-03`):**
   - Trong ngày thi vẫn mở được ca mới miễn `startTime > now` (`<= now` trả `400 SHIFT_START_IN_PAST`).
   - Từng phòng tự khóa danh sách thí sinh ngay khi: `startTime <= now`, HOẶC `isExamPublished == true`, HOẶC `status !== "scheduled"` (`409 SHIFT_LOCKED_AFTER_START_OR_PUBLISH`). Nếu phòng chưa mở đề nhưng trễ giờ bắt đầu, dời `startTime` sang tương lai (`PUT /api/v1/official-exams/shifts/{id}`) sẽ tự mở lại.
   - Công thức `isPreOpenShift` chuẩn trên FE:
     ```ts
     const isPreOpenShift =
       shift.status === 'scheduled' &&
       !shift.isExamPublished &&
       new Date(shift.startTime).getTime() > Date.now()
     ```
   - **Thu hồi mở đề bấm nhầm:** `POST /api/v1/official-exams/shifts/{shiftId}/unpublish` (chỉ thành công khi phòng vẫn `scheduled` và `0` vé điểm danh/gắn máy; ngược lại trả `409 SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS`).
2. **Chống xếp 1 sinh viên thi trùng giờ 2 môn:** Mọi API xếp/chuyển/nhập vé và dời giờ phòng trả `409 STUDENT_SHIFT_TIME_CONFLICT` (riêng `auto-allocate-students` và `shifts/reorganize` tự động né sang phòng khác giờ nếu còn chỗ).
3. **Hủy khẩn cấp cả phòng do sự cố hệ thống (thay thế hoàn toàn `reschedule-makeup` `KT-12` đã xóa):**
   - `POST /api/v1/official-exams/shifts/{id}/cancel-system-fault` với body `{ "reason": "15..500 ký tự" }` (`422 SYSTEM_FAULT_REASON_TOO_SHORT`, `403 SHIFT_HAS_LOCKED_OR_PUBLISHED_TICKETS`, `409 SHIFT_HAS_APPEALS`).
   - Tự chụp bằng chứng vào `AuditLogs`, xóa vé phòng lỗi để trả thí sinh về danh sách chờ đợt thi (`unallocatedCount` tăng lại) và **khóa chống lộ bộ đề** (`409 EXPOSED_EXAM_SET_ASSIGNED`, `409 EXAM_SET_ALREADY_EXPOSED_IN_SEMESTER`).
4. **Lọc Ngành/Học kỳ, Đối chiếu DSSV `FE/RE` & Công bố/Xuất Excel toàn đợt (`KT-04..07`):**
   - `OfficialExamSessionResponse`, `SemesterEligibleExamCourseDto`, `AppealResponseDto` đã có `academicProgramId`, `academicProgramCode`, `academicProgramName`; `GET /sessions` & `GET /shifts` nhận `semesterId?`, `academicProgramId?`. Gắn lọc **Ngành** trên 4 trang Khảo thí, thêm nút chuyển `Xem theo Môn học (gom FE + RE)` ↔ `Xem theo Đợt thi`, và mặc định Dashboard theo Học kỳ đang mở.
   - DSSV `FE` hiện cảnh báo vàng `unenrolledWarningCodes[]`; DSSV `RE` hiện cảnh báo đỏ `passedInFeCodes[]` và nối `GET /api/v1/official-exams/sessions/{reSessionId}/retake-candidates-from-fe` (đọc thêm `unpublishedFeTicketCount` và `warningMessage` để hiện banner nhắc công bố nốt điểm `FE`).
   - Công bố toàn đợt: `POST /api/v1/official-exams/sessions/{sessionId}/publish-grades` (công bố lẻ phòng khi còn ca chưa kết thúc có cờ xác nhận `confirmEarlyPartialPublish`); Xuất Excel tổng hợp cả đợt: `GET /api/v1/official-exams/sessions/{sessionId}/export-excel`.
5. **Điểm danh Giám thị `[StartTime - 15p, StartTime + 10p]` khóa 2 chiều (`CT-6` Gói 1):**
   - `GET /api/v1/proctor/shifts/{shiftId}/attendance` trả thêm `attendanceOpensAtUtc`, `attendanceClosesAtUtc`, `isAttendanceWindowOpen`, `isAttendanceLocked`.
   - Mã lỗi: `409 ATTENDANCE_WINDOW_NOT_OPEN` (trước `-15p`), `409 ATTENDANCE_WINDOW_CLOSED` (khóa cả tích mới lẫn bỏ tích sau `+10p`), `409 CANNOT_REVOKE_ATTENDANCE_AFTER_EXAM_START` (khi thí sinh đã bấm Bắt đầu).
6. **Đóng băng mọi ca văng app (`HOLD`) & Mở khóa đổi máy chết nguồn trước `Shift.EndTime` (`CT-6` Gói 2 & 4):**
   - Trên `ExamRecoveryPanel.tsx` / `IncidentCenter.tsx`: mọi phiếu `SESSION_INTERRUPTED` khi bấm `APPROVE_RESUME` đều áp `recoveryMode = "FREEZE"` đóng băng giờ tại `DetectedAt` trong trần `Shift.EndTime` (không còn chia `0s` vs `300s`).
   - `POST /api/v1/official-exams/tickets/{ticketId}/unlock-device`: chặn sau `Shift.EndTime` (`409 SHIFT_ALREADY_ENDED_FOR_DEVICE_SWITCH`); bổ sung hộp kiểm `forceDeadDeviceReplacement: true` (`reason` `15..500` ký tự) khi máy cũ sập nguồn chết hẳn (response trả thêm `deadDeviceReplaced`, `freezeApplied`, `reconciliation05ARequired`, `recoveryIncidentId`).
7. **Đối soát & Chặn công bố khi còn hồ sơ `05-A` (`CT-6` Gói 5):**
   - `GET /api/v1/official-exams/shifts/{id}/overview` trả `summary.pending05AReconciliationCount` và `students[i].hasPending05AReconciliation`.
   - Khi còn vé vướng `05-A`, cả 4 cổng khóa/công bố trả `409 UNRESOLVED_05A_RECONCILIATION`.
   - Nối hộp thoại xử lý `POST /api/v1/official-exams/tickets/{ticketId}/resolve-reconciliation` với `{ "resolutionDecision": "GRADE_AS_IS" | "FORCE_ZERO", "reason": "15..500 ký tự" }`.
8. **Hậu kiểm không khóa sớm, Gợi ý chấm chéo, Đổi nhân sự nhanh & Cảnh báo SLA `> 48h` (`CT-9`):**
   - Trên `AuditEvidencePage.tsx`, tách nút **"Lưu xác nhận hậu kiểm"** gọi `POST /api/v1/official-exams/tickets/{ticketId}/confirm-audit` (đặt `Status = "AUDITED"`, giữ `isLocked = false` để sửa lại được nếu gõ nhầm) với nút **"Hoàn tất & Khóa sổ toàn ca"** (`POST .../shifts/{shiftId}/finalize-grading` kèm hộp đối chiếu tóm tắt điểm cả phòng).
   - Hiển thị cảnh báo nhẹ chấm chéo lớp từ `teachingClassOverlapCount` / `hasTeachingClassOverlap` (trên danh sách gợi ý nhân sự) và `examinerTeachingOverlapCount` (trên phòng thi); gắn nút đổi nhanh Giám thị/Giám khảo trên màn Giám sát (`PUT /api/v1/official-exams/shifts/{shiftId}/staff`); hiển thị `operationalStage` và huy hiệu đỏ quá hạn SLA `> 48h` từ `pendingHours` / `isOverdueSla`.

---

## PHẦN 2 — BÀN GIAO CHO PHẠM NGUYỄN ĐĂNG HẢI (FE TRƯỞNG BỘ MÔN & THI THỬ `MF-02`)

### 2.1. Gói FE Trưởng bộ môn & Soạn bộ đề Đợt 1 (`7` mục)
1. **`P0-2` (`ExamPreparationDetailPage.tsx`, `ExamBankDeliverySelector.tsx`):** Mở thao tác giao soạn bổ sung / chọn thêm bộ đề từ Kho cho phần thiếu `remainingNeeded > 0` sau lần bàn giao đầu.
2. **`P0-3` (`CourseBankCurationPanel.tsx`):** Hiển thị danh sách câu hỏi con (`items[]`), huy hiệu tệp âm thanh (`hasAudio`) và nút nghe thử 5 phút trên bảng đối chiếu lọc kho.
3. **`P0-4` (Màn Trưởng BM & Soạn đề):** Gỡ toàn bộ nút tạo, nhãn và hộp thoại *"Bộ đề mẫu"* (`isSampleSet`).
4. **`P1-1` (`ExamPreparationDetailPage.tsx`):** Thêm thao tác chốt đóng số lượng (`SetCount`) phân công khung `v1` cũ về đúng số bộ đã nộp sau khi đợt thi nâng lên Khung đề `v2`.
5. **`P1-2` (`frontend/src/lib/examPaperAuthoring.ts`, `ExamPaperAuthoringDialog.tsx`):** Trong `savedQuestion(q)`, với câu tự soạn (`!q.fromBank`), truyền `id: q.sourceQuestionId ?? q.questionId` thay vì mã bản sao `PaperCopy` để chấm dứt lỗi `404` tạo câu hỏi mồ côi.
6. **`P1-7` (Màn nạp Kho bộ đề TBM):** Hiển thị rõ cảnh báo lý do khóa nạp câu tự soạn đợt `FE` vào kho chung khi cùng học kỳ vẫn còn đợt `RE` chưa kết thúc.
7. **`P1-8` (`OfficialBlueprintEditorPanel.tsx`):** Lọc dropdown `contextSourceGlobalOrderIndex` của `ORAL_REPRODUCTION` chỉ cho phép chọn các Slot thuộc **Phần (`Section`) đứng trước** (`sourceSection.orderIndex < targetSection.orderIndex`).

### 2.2. Giao diện Khung đề `MOCK` Trưởng BM & Thi thử `MF-02` Tiếng Anh (`CT-4`)
1. **Quản lý Khung đề Thi thử `MOCK` (`/api/v1/exam-structures`):**
   - Môn `SE`: giữ nguyên `sections = null` như hiện hành (`0%` thay đổi).
   - Môn Tiếng Anh (`ENT/PEN`): cấu hình 2 tầng `sections[]` gồm `Part 1 (Cloze) → Part 2 (2.1 Đọc + 2.2 Nghe) → Part 3 (Viết luận)`:
     ```ts
     sections: Array<{
       orderIndex: number
       title: string
       description?: string
       durationMinutes: number
       slots: Array<{
         slotOrderInSection: number
         questionTypeId: string
         cloId?: string
         difficulty: string
         bloomLevel?: string
         maxPoints: number
         inputMode?: string
         transcriptBufferSeconds?: number
         hasFollowUp: boolean
         maxFollowUpQuestions: number
         minSubItems: number
         maxSubItems: number
         maxAudioPlays?: number
         allowNotepad: boolean
         keepStimulusVisible: boolean
         gradingMode?: string
         itemGroups?: string
       }>
     }>
     ```
   - Ẩn hoàn toàn 3 loại câu `Part 4` trên màn cấu hình `MOCK` (`422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK`); kiểm tra tổng `maxPoints` bằng đúng `10.00` (`422 BLUEPRINT_POINTS_SUM_INVALID`), Cloze & Writing đặt `hasFollowUp = false`. Khi sửa khung đã có bài thi thử tham chiếu, Backend tự nâng `version + 1`.
2. **Luồng Sinh viên Thi thử `MF-02` (`MockExamPage.tsx`, `MockExamSessionPage.tsx`, `/api/v1/mock-exams`):**
   - `POST /api/v1/mock-exams/start`, `GET /sessions/{id}/resume`, `GET /sessions/{id}` giữ `questions[]` cho môn `SE` và trả thêm cây `sections[]` (mỗi `slot` có `archetypeCode`, `maxPoints`, `inputModality: "VOICE" | "TEXT"`, `maxAudioPlays`, `allowNotepad`, `keepStimulusVisible`, `audioPreviewUrl` 5 phút, `authoringConfigJson`, `items[]`, `answers[]`). Nếu kho câu hỏi chưa đủ lắp đề sẽ trả `409 MOCK_BANK_INSUFFICIENT` (không bị trừ lượt thi thử trong ngày).
   - `POST /api/v1/mock-exams/sessions/{id}/answers` (`multipart/form-data`): truyền thêm `questionItemId?` và `inputModality` (`"VOICE"` thu Mic cho `Part 1` & `Part 2`; `"TEXT"` gửi kèm `transcript` bài luận cho `Part 3`, không cần file audio). Giữ không giám sát anti-cheat, có `pause/resume` (trần pause `15 phút`).
   - `POST /api/v1/mock-exams/sessions/{id}/submit` & `GET /sessions/{id}`: hiển thị bảng điểm theo từng Phần từ `sectionBreakdowns[]` (`maxPoints`, `earnedPoints`, `slots[].rawScore10`, `itemBreakdowns[]`).

---

## PHẦN 3 — BÀN GIAO CHO NGUYỄN TRỌNG TỐT (`oral-exam-desktop-kiosk` & `AI_ROLEPLAY` RUNTIME)

Toàn bộ 5 gói Backend `MF-04` theo phiếu chốt ngày `29–30/12/2026` đã hoạt động trên `05_Source_Code` (`origin/develop`). Dưới đây là hợp đồng JSON thực tế để Tốt ráp phía `oral-exam-desktop-kiosk` (`v0.3.0`, nền `18dbdb6`):

1. **Điểm danh `[-15p, +10p]` & Tương thích màn chờ Lobby:**
   - Cửa sổ điểm danh khóa cứng 2 chiều sau `StartTime + 10 phút` theo giờ server. Nếu quá `+10 phút` mà vé chưa có `checkedInAt`, Desktop Lobby hiển thị trạng thái **Vắng thi**: *"Đã hết thời gian điểm danh. Bạn không thể tham gia ca thi này."* kèm nút Đóng ứng dụng (không có nút xin vào muộn).
   - Trước khi bấm Bắt đầu (`examStartedAt == null`), `GET /api/v1/official-exams/workstation/my-ticket` vẫn trả mảng placeholder `questions` (`questions.length > 0`, `title = "Nội dung đang chờ bắt đầu"`, `content = ""`, `items = []`) để không làm khóa nút Bắt đầu trên Desktop v2.0, nhưng **`mediaPreCache` luôn rỗng `[]`** cho tới khi bấm Bắt đầu thành công (và ngừng trả đề khi `now >= shiftEndTimeUtc`).
2. **Đóng băng đồng hồ mọi ca văng khỏi Desktop App (`HOLD`) kẹp trần `Shift.EndTime`:**
   - Cả `workstation/my-ticket` và `GET /api/v1/official-exams/tickets/{ticketId}/state` đều trả:
     - `recoveryMode`: `"FREEZE"` cho mọi sự cố `SESSION_INTERRUPTED` được duyệt `APPROVE_RESUME`.
     - `frozenRemainingSeconds`: số giây còn lại của Phần/Vé đã kẹp trần theo `shiftEndTimeUtc`.
     - `frozenRemainingSlotSeconds`: số giây còn lại của Slot (nếu Slot có đồng hồ riêng), đã kẹp trần.
     - `shiftEndTimeUtc`: mốc đóng ca cứng tuyệt đối (`UTC`).
   - Nếu sinh viên **không văng khỏi app** (chỉ rớt Wi-Fi tạm thời khi đang làm Writing/thu âm trong app) thì đồng hồ vẫn chạy thực bình thường. Không thêm bộ đếm ngầm 60 giây sau `RESUME_READY`.
   - Mục `#6` & `#9` trên Backend đã mở sẵn: `AttachSessionEvidence` nhận chứng cứ thiết bị lần đầu cả khi Giám thị đã bấm `FORWARD` trước đó; lỗi `AI_UNAVAILABLE` ở `RequestNextFollowUp` đã được ghi nhận vào cửa sổ lỗi dịch vụ hợp lệ.
3. **Hết giờ bài làm tự đóng & Tự retry xuyên ca tới `Shift.EndTime + 2 phút` (`03-B`):**
   - Khi hết giờ Phần/Slot/Bài mà `now < shiftEndTimeUtc`, Desktop khóa thu âm/soạn thêm của phần đó và tự động retry đẩy gói ghi âm niêm phong / nháp Writing đã khóa trước hạn lên server suốt thời gian ca còn mở cộng `2 phút` ân hạn (`now <= shiftEndTimeUtc + 120s`, Backend đã gỡ trần chặn `120s` giữa ca).
   - **Ngay khi chạm `shiftEndTimeUtc`:** Dù đồng hồ bài làm trên máy vẫn còn giây, Desktop **cắt quyền làm bài ngay lập tức, tự đóng phiên và tự nộp toàn bộ phần bài đã làm** trong cửa sổ `2 phút` ân hạn kỹ thuật cuối ca (sau `shiftEndTimeUtc + 120s` hoặc khi ca `completed`, server từ chối hoàn toàn).
4. **Đổi máy chết nguồn & Hủy phòng sự cố (`TicketId` mới):**
   - Khi máy cũ chết nguồn và Khảo thí mở khóa với `forceDeadDeviceReplacement = true` trước `shiftEndTimeUtc`, vé trên server đã tự ở `resumeState = "RESUME_READY"` kèm phiếu `SESSION_INTERRUPTED` `APPROVED` và `deviceUnlockCount` tăng lên — máy dự phòng đăng nhập gọi khôi phục phiên là thi tiếp ngay từ mốc giờ đóng băng.
   - Khi phòng bị hủy sự cố (`cancel-system-fault`), ca thi lại mới luôn cấp **`ticketId` mới + `shiftId` mới + `storageNamespace` mới**, Desktop không bao giờ bị đè dữ liệu cũ (giữ dữ liệu cục bộ 10 ngày sau khi đã đối soát biên nhận xong).
5. **Đối chiếu biên nhận nộp bài `requiredAnswers` (`RequiredAnswerReceipt`):**
   - Trả về trên `POST /api/v1/official-exams/tickets/{ticketId}/submit` và `GET /api/v1/official-exams/tickets/{ticketId}/submission-status` (sau khi đã nộp):
     ```json
     {
       "questionId": "<guid>",
       "questionItemId": "<guid | null>",
       "followUpIndex": 0,
       "state": "RECEIVED",
       "submissionId": "<guid | null>",
       "sha256": "<hash | null>",
       "answerKind": "AUDIO | WRITING | null"
     }
     ```
   - `state` gồm 3 giá trị: `"RECEIVED"`, `"UNANSWERED"`, `"MISSING_EVIDENCE"`. Các câu có `state = "UNANSWERED"` (sinh viên chủ động bỏ trống, không có gói chờ kẹt ở máy) là **hợp lệ** — Desktop hiển thị hoàn tất nộp bài bình thường, không giữ màn hình treo chờ.
6. **Việc riêng trên Desktop & Chốt hợp đồng ngoại lệ `AI_ROLEPLAY` `15–30 giây`:**
   - Vá `#8B` trên `src/screens/ExamScreen.tsx`: khóa nút *"Nghe câu hỏi"* khi `remainingAudioPlays === 0` và bọc `.catch(...)` ở `onClick`.
   - Kiểm thử trên máy thật mục `#7` (`queueExpiredTakes` chạm `00:00` ở màn chọn lượt thu: có ít nhất 1 bản hoàn chỉnh thì tự chốt nộp bản hoàn chỉnh gần nhất, chỉ gửi `evidenceOnly` khi đang thu dở chưa có bản hoàn chỉnh nào).
   - **Phối hợp `AI_ROLEPLAY` với Thành (Mục `2.5`):** Kiểm tra nhánh `feat/roleplay-conversation` (liệt kê nếu có tệp chạm `05_Source_Code`) và gửi Thành đề xuất hợp đồng API retry/log cho **duy nhất ngoại lệ gọi model AI không phản hồi quá `15–30` giây** sau khi lượt nói của sinh viên đã lưu an toàn (hội thoại bình thường vẫn khóa cứng không cho nhảy phần).

---

## PHẦN 4 — QUY TẮC TÁCH NHÁNH, COMMIT & KIỂM CHỨNG TRƯỚC KHI MỞ PR

1. **Tên nhánh & Chuẩn Conventional Commits (`commitlint.config.mjs` chặn cứng trên PR):**
   - Tách nhánh từ `develop` mới nhất: `feat/wave2-4-hoang-eo-practice-ui`, `feat/wave1-3-hai-tbm-mock-ui`...
   - Cú pháp commit: `<type>(<scope>): <short description>` — **chữ thường đầu câu `description`, không dấu chấm cuối, tối đa `100` ký tự**, viết tiếng Anh trực diện tự nhiên, cấm `--no-verify`.
   - **Chỉ dùng đúng 1 trong 16 `scope` hợp lệ sau:** `practice`, `mock-exam`, `official-exam`, `in-class-shifts`, `rubric`, `auth`, `kiosk`, `db`, `api`, `ui`, `storage`, `admin`, `courses`, `notifications`, `ci`, `deps`.
2. **Cổng kiểm chứng bắt buộc đạt `Exit Code = 0` trước khi push mở PR (chạy tại gốc `05_Source_Code`):**
   ```powershell
   Set-Location frontend
   npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   npx tsc -b; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   npx vitest run; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
   Set-Location ..
   ```
3. **Nghiệm thu thực địa song song của nhóm sau khi ráp giao diện & Desktop:**
   - Thành chạy bộ giọng đọc thật `PEN401` với gói Azure Speech `F0` và gửi mẫu JSON ẩn danh `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence` theo [Task QuangThanh.md](./Task%20QuangThanh.md) để Hoàng & Tốt đối chiếu hiển thị từng từ.
   - Cả nhóm chạy nghiệm thu E2E trên **2 máy laptop Windows thật** (2 ca `ENT` & `SE` độc lập) theo Step 6 của [ENT_SE_DISTRIBUTION_PLAN.md](../backend/ENT_SE_DISTRIBUTION_PLAN.md) và đẩy bản hoàn chỉnh lên VPS Demo (`https://oralexam.io.vn`).
