# Hợp Đồng API & DTO Hợp Nhất — `MF-04 v4.1` (`Contract v2.0`, bao trùm `v3 / v1.1`)

> **Trạng thái tài liệu:** Bản hợp nhất SSOT duy nhất (đã gộp trọn vẹn `MF04_V4_API_CONTRACT_HANDOFF.md` và `MF04_V3_API_CONTRACT_HANDOFF.md`, bảo toàn 100% nội dung kỹ thuật).
> **CSDL tương ứng:** [ERD_DATABASE_DESIGN.md](../02_database/ERD_DATABASE_DESIGN.md) (`52` bảng 3NF / `52 DbSet<>`) · **Hợp đồng Core API:** [API_CONTRACT_AND_INTEGRATION_GUIDE.md](./API_CONTRACT_AND_INTEGRATION_GUIDE.md)
> **Mục lục nhanh:**
> - [PHẦN I: ĐẶC TẢ MỞ RỘNG `MF-04 v4.1` (`Contract v2.0` — 52 bảng 3NF, 7 Archetypes, Đồng hồ 2 tầng, R2 Private Pre-Cache & Writing Auto-Save)](#phần-i-đặc-tả-mở-rộng-mf-04-v41-contract-v20--52-bảng-3nf)
> - [PHẦN II: NỀN TẢNG HỢP ĐỒNG `MF-04 v3` (`Contract v1.1` — 50 bảng 3NF, Blueprint 2 tầng, Ngân hàng Bộ Đề, EO 5 bước & Kiosk đa phần)](#phần-ii-nền-tảng-hợp-đồng-mf-04-v3-contract-v11--50-bảng-3nf)

---

## PHẦN I: ĐẶC TẢ MỞ RỘNG `MF-04 v4.1` (`Contract v2.0` — 52 bảng 3NF)

> **Phiên bản Contract:** `v2.0` (`2026-12-02` — Đợt 1 `MF-04 v4.1`)  
> **Kế thừa & Tương thích ngược:** 100% additive trên nền [Phần II — Nền tảng MF-04 v3 (Contract v1.1)](#phần-ii-nền-tảng-hợp-đồng-mf-04-v3-contract-v11--50-bảng-3nf) (`v1.1`, `50` bảng 3NF). Mọi route v3, câu `ORAL_STANDARD`, và payload JSON cho **Team Desktop App (`oral-exam-desktop-kiosk`)** đều giữ nguyên **0% breaking change**.  
> **Kiến trúc nguồn sự thật:** `52` bảng 3NF (`+2` bảng `exam_question_items`, `ticket_slot_states`; mở rộng additive `5` bảng v3; `12` Composite FK; PG 16 `NULLS NOT DISTINCT`; `WITH (fillfactor = 80)`).

---

### 0. Quy Ước Cốt Lõi & Ranh Giới Sở Hữu

| Bên phụ trách | Thư mục được phép sửa | Thư mục CẤM đụng |
| :--- | :--- | :--- |
| **Chat 1 (`Code` — DB + BE)** | `05_Source_Code/backend/**` · `docs/03_api_and_contracts/MF04_API_CONTRACT_V4_1.md` | `05_Source_Code/frontend/**` · `oral-exam-desktop-kiosk/**` |
| **Chat 2 (`Đệ của " Code "` — FE)** | `05_Source_Code/frontend/**` | `05_Source_Code/backend/**` · `oral-exam-desktop-kiosk/**` |
| **Team Desktop App** | `oral-exam-desktop-kiosk/**` | Tương thích ngược 100% v3 + nhận trường additive v4.1 |

**4 Luật Sắt Xuyên Suốt v4.1:**
1. **Bảo mật Media R2 Private:** Tuyệt đối **KHÔNG** lưu hay trả `audioUrl` public trên DB/Entity. DB chỉ lưu `audio_object_key` / `prompt_tts_audio_key` (private R2 key); Backend cấp **Presigned GET URL ngắn hạn (`TTL = 5 phút`)** khi vào Lobby Kiosk (hoặc xem trước lúc soạn/duyệt đề).
2. **Luật Đồng Hồ 2 Tầng:**
   - **Tầng `Section`:** **ĐỒNG HỒ CỨNG TUYỆT ĐỐI — `carry-over = 0` giữa các Section** (`unusedSecondsCarriedOut = 0`, `carryOverSeconds = 0`).
   - **Tầng `Slot` trong cùng `Section`:** Khi `section.hasStrictSlotTimers === true`, mọi Slot trong Section phải có `durationSeconds >= 15` ($\sum \le \text{section.durationMinutes} \times 60$). Chỉ chuyển giây dư sang Slot kế tiếp **trong cùng Section** khi `section.allowSlotCarryOver === true`, chặn trần tại `section.deadlineUtc`.
   - **Ân hạn nộp bài (`Grace`):** `5 giây` cho cả Section và Slot; trễ hơn trả **`409 SLOT_LOCKED`** hoặc **`409 SECTION_LOCKED`**.
3. **1 ExamQuestion = 1 Rubric gốc (`∑ = 10.0`):** `exam_question_items` không có `rubricId` riêng và không có thời lượng riêng; mỗi câu con chỉ có 8 cột thuần 3NF (`orderIndex`, `promptText`, `expectedAnswer`, `scoringNotes`, `internalWeight > 0`, `promptTtsAudioKey`).
4. **JSON & RFC 7807:** `camelCase`, ISO-8601 UTC (`timestamptz`), mã lỗi máy đặt trong `ProblemDetails.extensions.errorCode` và `ProblemDetails.type`, `detail` là thông điệp tiếng Việt sạch.

---

### 1. Enum & Ma Trận Kiểm Định Dùng Chung (BE ↔ FE)

```ts
export type QuestionArchetype =
  | 'ORAL_STANDARD'          // Vấn đáp chuẩn (mặc định ~80% môn FPT)
  | 'STIMULUS_MULTI_ORAL'    // Bài đọc / Case Study / Audio / Notepad + Nhiều câu hỏi con
  | 'ORAL_CLOZE_READ_ALOUD'  // Đọc to đoạn văn có từ khuyết (nền cho Đợt 2)
  | 'TEXT_WRITING'           // Gõ bài luận văn bản thuần, không bắt buộc audio R2
  | 'ORAL_REPRODUCTION'      // Ẩn bài làm ở Slot trước, nạp AI đối chiếu (nền cho Đợt 2)
  | 'AI_ROLEPLAY'            // Nhập vai đối thoại nhiều lượt (nền cho Đợt 3)
  | 'AUDIO_PROMPT_ORAL'      // Nghe AI đọc từng câu hỏi TTS rồi trả lời miệng (nền cho Đợt 2)

export type SlotGradingMode =
  | 'TRANSCRIPT_RUBRIC'      // Whisper STT + Rubric (+ expectedAnswer/scoringNotes từng câu con)
  | 'AUDIO_NATIVE_RUBRIC'    // Gemini Multimodal Audio + fallback Whisper (Đợt 2)
  | 'TEXT_RUBRIC'            // Chấm trực tiếp writtenAnswerText bằng Rubric (0 Whisper, 0 R2 audio)
  | 'CROSS_BLOCK_CHECK'      // Đối chiếu chéo với bài làm tại contextSourceSlotId (Đợt 2)

export type TicketSlotStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'

export type SlotCompletionReason =
  | 'MANUAL_NEXT'
  | 'SLOT_TIMEOUT'
  | 'SECTION_TIMEOUT'
  | 'EXAM_SUBMITTED'
  | 'TICKET_LOCKED'
```

#### Ma trận tương thích `archetypeCode ↔ gradingMode` & quy tắc Slot (`422`)
| `archetypeCode` | `gradingMode` hợp lệ (mặc định đứng đầu) | `minSubItems..maxSubItems` | Ràng buộc bổ sung |
| :--- | :--- | :--- | :--- |
| `ORAL_STANDARD` | `TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC` | `0..0` (mặc định) hoặc `0..20` | — |
| `STIMULUS_MULTI_ORAL` | `TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC` | **`1..20`** (`min >= 1`) | Hỗ trợ `maxAudioPlays` (`1..5`), `allowNotepad`, `keepStimulusVisible` |
| `TEXT_WRITING` | **`TEXT_RUBRIC`** *(bắt buộc)* | `0..20` (mặc định `0..0`) | Bắt buộc `hasFollowUp = false, maxFollowUpQuestions = 0` |
| `ORAL_CLOZE_READ_ALOUD` | `AUDIO_NATIVE_RUBRIC`, `TRANSCRIPT_RUBRIC` | `0..20` | — |
| `ORAL_REPRODUCTION` | **`CROSS_BLOCK_CHECK`** *(bắt buộc)* | `0..20` | **Bắt buộc `contextSourceSlotId` / `contextSourceGlobalOrderIndex` < vị trí hiện tại (DAG)** |
| `AI_ROLEPLAY` | `TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC` | `0..20` | — |
| `AUDIO_PROMPT_ORAL` | `TRANSCRIPT_RUBRIC`, `AUDIO_NATIVE_RUBRIC` | **`1..20`** (`min >= 1`) | Mỗi câu con dùng `promptTtsAudioKey` |

---

### 2. Danh Mục Loại Câu Hỏi (`CourseQuestionTypesController`)

**Base route:** `/api/v1/courses/{courseId}/question-types` *(giữ nguyên 100% route v3)*

- **Trường bổ sung (additive) trên `CourseQuestionTypeDto`:**
  - `archetypeCode: QuestionArchetype` *(mặc định `'ORAL_STANDARD'`)*.
- **Request `POST` & `PUT`:** bổ sung optional `archetypeCode?: QuestionArchetype` *(mặc định `'ORAL_STANDARD'` khi tạo mới; giữ nguyên giá trị cũ nếu bỏ qua khi `PUT`)*.
- **Bảo vệ bất biến:** Đổi `archetypeCode` trên Loại câu hỏi đang có `ExamQuestions` hoặc `ExamStructureSlots` tham chiếu trả **`409 QUESTION_TYPE_ARCHETYPE_IN_USE`**.

---

### 3. Khung Đề Thi Thật 2 Tầng (`OfficialBlueprintsController`)

**Base route:** `/api/v1/courses/{courseId}/official-blueprint` *(giữ nguyên 100% route v3)*

#### 3.1. Trường bổ sung (additive) trên `OfficialBlueprintSectionDto` & `SaveOfficialBlueprintSectionInput`
```ts
hasStrictSlotTimers: boolean   // default: false
allowSlotCarryOver: boolean    // default: false (bắt buộc false nếu hasStrictSlotTimers === false)
```

#### 3.2. Trường bổ sung (additive) trên `OfficialBlueprintSlotDto`
```ts
archetypeCode: QuestionArchetype             // đọc từ QuestionType.ArchetypeCode
durationSeconds: number | null               // null nếu Section không bật strict slot timer; >= 15 nếu bật
prepSeconds: number | null                   // 0..600 giây chuẩn bị đọc ngữ liệu
minSubItems: number                          // default 0 (0..20)
maxSubItems: number                          // default 0 (minSubItems..20)
contextSourceSlotId: string | null           // Composite FK (context_source_slot_id, structure_id)
contextSourceGlobalOrderIndex: number | null // 1-based globalOrderIndex của Slot nguồn (tiện cho UI & v1->v2)
gradingMode: SlotGradingMode                 // default 'TRANSCRIPT_RUBRIC' (hoặc mặc định theo archetype)
maxAudioPlays: number | null                 // null hoặc 1..5
allowNotepad: boolean                        // default false
keepStimulusVisible: boolean                 // default true
```

#### 3.3. Trường bổ sung (additive) trên `SaveOfficialBlueprintSlotInput` (`PUT /official-blueprint`)
```ts
durationSeconds?: number | null
prepSeconds?: number | null
minSubItems?: number                         // default 0
maxSubItems?: number                         // default 0
contextSourceSlotId?: string | null          // optional khi cập nhật tại chỗ
contextSourceGlobalOrderIndex?: number | null // KHUYÊN DÙNG khi tạo mới / lên v2 (1 <= idx < currentGlobalOrderIndex)
gradingMode?: SlotGradingMode | null         // nếu null -> BE tự điền mặc định theo archetypeCode
maxAudioPlays?: number | null                // null hoặc 1..5
allowNotepad?: boolean                       // default false
keepStimulusVisible?: boolean                // default true
```
*(Khi lưu `PUT`, nếu client gửi `contextSourceGlobalOrderIndex`, BE ánh xạ trực tiếp sang `Slot.Id` mới tạo trong cùng transaction — an toàn tuyệt đối cho cả tạo mới lẫn auto-versioning `v1 -> v2`!)*

#### 3.4. Mã lỗi kiểm định mới (`HTTP 422`)
- `SLOT_CARRY_OVER_REQUIRES_STRICT_TIMERS`: bật `allowSlotCarryOver` khi `hasStrictSlotTimers = false`.
- `SLOT_TIMER_REQUIRED`: `hasStrictSlotTimers = true` nhưng có Slot thiếu `durationSeconds` (`< 15s`).
- `SLOT_TIMER_FORBIDDEN_WHEN_SECTION_UNTIMED`: `hasStrictSlotTimers = false` nhưng Slot truyền `durationSeconds != null`.
- `SLOT_TIMER_EXCEEDS_SECTION_DURATION`: `SUM(slot.durationSeconds) > section.durationMinutes * 60`.
- `INVALID_PREP_SECONDS`: `prepSeconds` ngoài khoảng `0..600`.
- `INVALID_SUB_ITEMS_CORRIDOR`: `minSubItems < 0` hoặc `maxSubItems < minSubItems` hoặc `maxSubItems > 20` hoặc thiếu `minSubItems >= 1` cho `STIMULUS_MULTI_ORAL`/`AUDIO_PROMPT_ORAL`.
- `INVALID_MAX_AUDIO_PLAYS`: `maxAudioPlays` ngoài khoảng `1..5`.
- `ARCHETYPE_GRADING_MODE_MISMATCH`: lệch ma trận `archetypeCode ↔ gradingMode` (hoặc `TEXT_WRITING` bật `hasFollowUp`).
- `CONTEXT_SOURCE_SLOT_REQUIRED`: `ORAL_REPRODUCTION` / `CROSS_BLOCK_CHECK` thiếu `contextSourceSlot`.
- `SLOT_DAG_CYCLE_OR_BACKWARD_REF`: `contextSourceSlot` trỏ về chính nó hoặc Slot có `globalOrderIndex >= currentGlobalOrderIndex`.

---

### 4. Câu Hỏi Con (`exam_question_items`), Audio R2 Private & Soạn Bộ Đề

#### 4.1. Upload & Xem trước Audio Ngữ Liệu R2 Private (`QuestionsController`)
- **`POST /api/v1/questions/upload-audio`** (`lecturer, department_head`)
  - `multipart/form-data` (Form DTO `UploadQuestionAudioFormRequest`: `file` — tối đa `25 MB`, kiểm tra Magic Bytes nghiêm ngặt: WebM, MP3 4-byte MPEG Layer III / ID3, WAV, OGG, MP4/M4A audio-safe `ftyp`, FLAC; **bắt buộc `courseId`** hợp lệ thuộc quyền phụ trách của actor để cô lập namespace R2 theo môn, chặn tuyệt đối IDOR chéo môn / `official-exams/`).
  - Lưu vào R2 **private bucket** dưới khóa bắt buộc theo môn `exam-media/questions/{courseId}/{uuid32hex}.{ext}` (**KHÔNG** dùng thư mục `general` dùng chung, **KHÔNG** tạo public URL). Mọi lệnh tạo/sửa câu hỏi, inline bộ đề và cấp Presigned GET URL đều xác thực chặt tiền tố `exam-media/questions/{courseId}/`.
  - **Response `200 OK`:**
    ```json
    {
      "audioObjectKey": "exam-media/questions/00000000-.../a1b2c3.mp3",
      "previewUrl": "https://...presigned-get...",
      "expiresAt": "2026-12-02T06:05:00Z",
      "contentType": "audio/mpeg",
      "sizeBytes": 1245184
    }
    ```
  - **Lỗi:** `413 PAYLOAD_TOO_LARGE`, `415 UNSUPPORTED_AUDIO_MEDIA_TYPE`, `422 COURSE_ID_REQUIRED`, `403`, `404`, `400`.
- **`GET /api/v1/questions/{id}/audio-preview-url`** (`lecturer, department_head, admin`)
  - Cấp Presigned GET URL (`TTL = 5 phút`) cho `audioObjectKey` (hoặc `?itemId={uuid}` cho `promptTtsAudioKey` của câu con) để GV/TBM nghe lại lúc soạn/duyệt đề.
  - **Response `200 OK`:** `{ "audioObjectKey": "...", "downloadUrl": "...", "expiresAt": "..." }`.

#### 4.2. DTO Câu Hỏi Con (`ExamQuestionItemDto` / `ExamQuestionItemInput`)
```ts
export interface ExamQuestionItemInput {
  orderIndex: number                 // >= 1, duy nhất trong câu hỏi
  promptText: string                 // bắt buộc, không rỗng
  expectedAnswer?: string | null     // đáp án chuẩn gợi ý cho câu con
  scoringNotes?: string | null       // 1 dòng hướng dẫn bán phần / tiêu chí bổ sung
  internalWeight?: number            // > 0, mặc định 1.00
  promptTtsAudioKey?: string | null  // chỉ dùng cho AUDIO_PROMPT_ORAL, còn lại null
}

export interface ExamQuestionItemDto {
  id: string
  orderIndex: number
  promptText: string
  expectedAnswer: string | null
  scoringNotes: string | null
  internalWeight: number
  promptTtsAudioKey: string | null
}
```

#### 4.3. Trường bổ sung (additive) trên Câu hỏi & Soạn Bộ Đề
- **`CreateDraftQuestionRequestDto`, `UpdateQuestionDraftRequestDto`, `CreateInlineExamQuestionDto`:**
  - `audioObjectKey?: string | null` *(trên `PUT /api/v1/questions/{id}`, truyền `clearAudio: true` hoặc `audioObjectKey: ""` để gỡ audio; bỏ qua hoặc `null` giữ nguyên giá trị cũ)*
  - `clearAudio?: boolean`, `clearAuthoringConfig?: boolean` *(tùy chọn trên `UpdateQuestionDraftRequestDto` để xóa tường minh)*
  - `authoringConfigJson?: string | null` *(JSON hợp lệ, tối đa 8 KB; vd `{"minWords":150,"maxWords":300}` cho `TEXT_WRITING`; truyền `clearAuthoringConfig: true` hoặc `""` để gỡ)*
  - `items?: ExamQuestionItemInput[] | null`
  - `structureSlotId?: string | null` *(tùy chọn trên `CreateInlineExamQuestionDto` để gắn đích danh câu tạo tay vào đúng Slot trên Blueprint đa Archetype)*
- **`QuestionDetailDto`, `ExamSetQuestionDto` (PaperQuestion):**
  - `archetypeCode?: QuestionArchetype`
  - `audioObjectKey: string | null`
  - `hasAudio: boolean`
  - `authoringConfigJson: string | null`
  - `itemCount: number`
  - `items: ExamQuestionItemDto[]`
- **`QuestionSummaryDto`, `AvailablePaperQuestionDto` (Danh sách — KHÔNG kéo TOAST nặng):**
  - `archetypeCode: QuestionArchetype`
  - `hasAudio: boolean`
  - `itemCount: number`
- **Lọc kho theo Slot (`GET /api/v1/official-exams/structures/{structureId}/available-questions?slotId=...`):**
  - Khi có `slotId`, BE tự lọc thêm:
    1. `itemCount` nằm trong `[slot.minSubItems .. slot.maxSubItems]`.
    2. Nếu `slot.maxAudioPlays != null` $\Rightarrow$ **bắt buộc `audioObjectKey IS NOT NULL`**.
- **Luật khóa khi Soạn Bộ Đề (`POST /exam-sets`, `PUT /exam-sets/{id}`):**
  - **Chọn từ Ngân hàng (`isBankQuestion = true`):** Khóa cứng read-only (FE hiển thị read-only, không cho chỉnh); BE clone độc lập `PaperCopy` + **clone toàn bộ `exam_question_items`** sang `PaperCopy` mới.
  - **Tạo tay (`inlineManualQuestions`):** GV tự nhập ngữ liệu + 1 Rubric gốc (`∑ = 10.0`) + danh sách `items[]` trong đúng `[slot.minSubItems .. slot.maxSubItems]` + `audioObjectKey` (bắt buộc nếu `slot.maxAudioPlays != null`).
  - **Lỗi `422`:** `SUB_ITEMS_COUNT_OUT_OF_RANGE`, `QUESTION_AUDIO_REQUIRED_FOR_SLOT`, `INVALID_QUESTION_ITEMS`, `INVALID_AUTHORING_CONFIG_JSON`.

---

### 5. Kiosk Runtime v4.1 (Đồng Hồ 2 Tầng, Pre-Cache Audio, Đếm Lượt Nghe & Writing Auto-Save)

> Mọi endpoint Kiosk dưới đây đều yêu cầu role `student` + headers `X-Device-Id`, `X-Kiosk-Session-Token` (giống v3).

#### 5.1. DTO Kiosk mới (additive)
```ts
export interface KioskQuestionItemDto {
  id: string
  orderIndex: number
  promptText: string
  internalWeight: number
  promptTtsAudioKey: string | null
  promptTtsPresignedUrl: string | null
  promptTtsPresignedExpiresAt: string | null
  savedWritingDraft?: KioskWritingDraftStateDto | null // bản nháp riêng của từng câu con TEXT_WRITING (additive)
}

export interface KioskWritingDraftStateDto {
  submissionId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  savedAt: string
  isSubmitted?: boolean // true nếu bài viết đã nộp chính thức (pending/ai_graded), giúp FE phân biệt với bản nháp 'draft'
  isFinalized?: boolean // alias đồng bộ FE Web Kiosk/Desktop Kiosk (= isSubmitted)
}

export interface KioskMediaPreCacheItemDto {
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  downloadUrl: string
  expiresAt: string
}

export interface KioskSlotStateDto {
  slotStateId: string
  sectionStateId: string
  slotId: string
  sectionId: string
  slotOrderInSection: number
  status: TicketSlotStatus
  allocatedSeconds: number | null     // null = Untimed Audio-Tracked only
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SlotCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number            // 0 nếu untimed hoặc không IN_PROGRESS
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null  // null nếu không giới hạn; Math.max(0, max - count)
  lastAudioPlayedAt: string | null
}
```

#### 5.2. Trường bổ sung (additive) trên các DTO Kiosk v3 sẵn có
- **`KioskExamSectionDto`:** `+ hasStrictSlotTimers: boolean`, `+ allowSlotCarryOver: boolean`, `+ slotIds: string[]`.
- **`WorkstationExamQuestionDto`:**
  - `+ archetypeCode: QuestionArchetype`
  - `+ gradingMode: SlotGradingMode`
  - `+ durationSeconds: number | null`
  - `+ prepSeconds: number | null`
  - `+ minSubItems: number`, `+ maxSubItems: number`
  - `+ contextSourceSlotId: string | null`
  - `+ maxAudioPlays: number | null`
  - `+ allowNotepad: boolean`, `+ keepStimulusVisible: boolean`
  - `+ audioObjectKey: string | null`
  - `+ audioPresignedUrl: string | null`, `+ audioPresignedExpiresAt: string | null`
  - `+ authoringConfigJson: string | null`
  - `+ items: KioskQuestionItemDto[]`
  - `+ savedWritingDraft: KioskWritingDraftStateDto | null`
- **`StudentWorkstationTicketResponse` (`GET /tickets/current`), `ExamTicketResponse` (`POST /check-in`), `OfficialExamTicketStateResponse` (`GET /tickets/{id}`), `KioskHeartbeatResponse` (`POST /heartbeat`), `CompleteTicketSectionResponse` (`POST /sections/{sectionId}/complete`):**
  - `+ activeSlotId: string | null`
  - `+ activeSlotDeadlineUtc: string | null`
  - `+ activeSlotRemainingSeconds: number`
  - `+ slotStates: KioskSlotStateDto[]`
  - `+ mediaPreCache?: KioskMediaPreCacheItemDto[]` *(có mặt trên `GET /tickets/current` & `POST /tickets/{id}/check-in`)*
  - `+ submittedQuestionItemIds?: string[]` *(100% additive trên `GET /tickets/current` & `GET /tickets/{id}`, mặc định `[]` — danh sách `questionItemId` đã nộp chính thức `grading_status != 'draft' && follow_up_index == 0`, giúp Kiosk hydrate chính xác từng ý `STIMULUS_MULTI_ORAL` sau F5 / đổi máy BYOD)*
  - **Cập nhật hành vi `CompleteTicketSection`:**
    - `unusedSecondsCarriedOut` luôn **`0`** giữa các Section (`Section` là đồng hồ cứng tuyệt đối!).
    - Đóng toàn bộ `ticket_slot_states` còn mở thuộc Section cũ (`SECTION_TIMEOUT` hoặc `MANUAL_NEXT`) và tự động kích hoạt Slot 1 (nếu Section kế tiếp bật `hasStrictSlotTimers = true`).
    - Fast-Forward khi Check-in lại / đổi máy BYOD chạy **2 tầng `Section → Slot`**, bảo toàn nguyên trạng `audioPlayCount` và `savedWritingDraft`.

#### 5.3. Bốn Endpoint Kiosk Mới
1. **Hoàn thành Slot (`POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/complete`):**
   - **Request:** `{ "reason": "MANUAL_NEXT" | "SLOT_TIMEOUT", "confirmUnanswered": false }`
   - **Response `200 OK` (`CompleteTicketSlotResponse`):** *(Idempotent 100% nếu Slot đã `COMPLETED` hoặc `TIMED_OUT`)*
     ```json
     {
       "ticketId": "uuid",
       "completedSlot": { "...KioskSlotStateDto..." },
       "nextSlot": { "...KioskSlotStateDto | null..." },
       "unusedSecondsCarriedOver": 35,
       "activeSlotId": "uuid | null",
       "activeSectionId": "uuid | null",
       "allSlotsInSectionFinished": false,
       "serverUtcNow": "2026-12-02T06:10:00Z",
       "sectionStates": [ "...KioskSectionStateDto[]" ],
       "slotStates": [ "...KioskSlotStateDto[]" ]
     }
     ```
   - **Quy tắc:** `unusedSecondsCarriedOver > 0` **chỉ khi** `reason === "MANUAL_NEXT"` (chưa quá hạn server) **VÀ** `section.hasStrictSlotTimers && section.allowSlotCarryOver` **VÀ** có Slot kế tiếp trong **cùng Section**, đồng thời `nextSlot.deadlineUtc = min(now + next.allocated + carry, section.deadlineUtc)`.
   - **Lỗi:** `409 SLOT_NOT_STARTED`, `409 SLOT_NOT_TIMED_OUT`, `409 UNANSWERED_QUESTIONS_IN_SLOT`, `409 SECTION_LOCKED`, `404 SLOT_NOT_FOUND`.

2. **Tiêu thụ 1 lượt nghe Audio nguyên tử (`POST /api/v1/official-exams/tickets/{ticketId}/slots/{slotId}/consume-audio-play`):**
   - **Request (tùy chọn):** `{ "clientAttemptId": "uuid | null" }` *(trường dự phòng tương thích Đợt 2 `v4.2` cho khử trùng retry rớt mạng sau commit DB; Đợt 1 đã miễn nhiễm double-click / race song song bằng `ExecuteTicketDecisionAsync` + SQL `WHERE audio_play_count < max_audio_plays`)*
   - **Cơ chế DB:** Khóa `ExecuteTicketDecisionAsync(ticketId)` + SQL nguyên tử `UPDATE ticket_slot_states SET audio_play_count = audio_play_count + 1, last_audio_played_at = @now WHERE ticket_id = @tid AND slot_id = @sid AND (max_audio_plays IS NULL OR audio_play_count < max_audio_plays)` (miễn nhiễm double-click / 2 request song song).
   - **Response `200 OK` (`ConsumeSlotAudioPlayResponse`):**
     ```json
     {
       "ticketId": "uuid",
       "slotId": "uuid",
       "audioPlayCount": 1,
       "maxAudioPlays": 2,
       "remainingAudioPlays": 1,
       "lastAudioPlayedAt": "2026-12-02T06:02:11Z"
     }
     ```
   - **Lỗi:** **`409 AUDIO_PLAY_LIMIT_EXCEEDED`** (`type: "https://oralexam.fpt.edu.vn/errors/audio-play-limit-exceeded"`), `409 SLOT_LOCKED`, `409 SECTION_LOCKED`, `422 SLOT_AUDIO_NOT_CONFIGURED`.

3. **Lưu nháp bài viết tự động (`PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/writing-draft`):**
   - **Request (`SaveWritingDraftRequest`):**
     ```json
     {
       "questionItemId": null,
       "writtenAnswerText": "In modern software engineering...",
       "draftVersion": 4,
       "timeSpentSeconds": 620,
       "contentHash": "optional-sha256-hex"
     }
     ```
   - **Quy tắc Optimistic Concurrency:**
     - `draftVersion` bắt buộc `>= 1`.
     - Chưa có bản ghi $\to$ `INSERT` với `audio_object_key = NULL`, `grading_status = 'draft'`.
     - `draftVersion > current` $\to$ SQL nguyên tử `UPDATE exam_question_submissions SET written_answer_text = @text, draft_version = @ver, time_spent_seconds = @sec, submitted_at = @now WHERE id = @id AND draft_version < @ver`.
     - `draftVersion == current` $\to$ Idempotent `200 OK` (`idempotentReplay: true`).
     - `draftVersion < current` $\to$ **`409 STALE_DRAFT_VERSION`** (`type: "https://oralexam.fpt.edu.vn/errors/stale-draft-version"`, `extensions.currentDraftVersion`).
   - **Response `200 OK` (`SaveWritingDraftResponse`):**
     ```json
     {
       "submissionId": "uuid",
       "ticketId": "uuid",
       "questionId": "uuid",
       "questionItemId": null,
       "draftVersion": 4,
       "wordCount": 248,
       "savedAt": "2026-12-02T06:12:00Z",
       "idempotentReplay": false
     }
     ```
   - **Lỗi:** `409 STALE_DRAFT_VERSION`, `409 SLOT_LOCKED`, `409 SECTION_LOCKED`, `422 WRITING_NOT_ALLOWED_FOR_SLOT`.

4. **Làm mới Presigned GET URL Media cho Lobby / Reconnect (`POST /api/v1/official-exams/tickets/{ticketId}/media-urls`):**
   - **Response `200 OK`:** `{ "ticketId": "uuid", "serverUtcNow": "...", "mediaPreCache": [ "...KioskMediaPreCacheItemDto[]" ] }`.

#### 5.4. Nâng cấp Endpoint Nộp Câu Trả Lời Từng Lượt (`OfficialExamSubmissionsController`)
- **`POST /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/audio-upload-authorizations`:**
  - Request bổ sung optional `questionItemId?: string | null`.
  - Khi `questionItemId != null`, xác thực `questionItemId` thuộc đúng `questionId`, sinh R2 object key có tách chỉ số câu con (`..._Q{qOrder}_I{itemOrder}_F{followUp}.webm`). Khi `questionItemId == null`, giữ nguyên khóa v3 (`..._Q{qOrder}_F{followUp}.webm`).
- **`PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/answers`:**
  - Request bổ sung optional: `questionItemId?: string | null`, `writtenAnswerText?: string | null`, `draftVersion?: number | null`.
  - **Nhánh `TEXT_RUBRIC` (`TEXT_WRITING`):** `audioObjectKey` & `audioHashSha256` được phép `null`/bỏ qua; chấp nhận & chốt `writtenAnswerText` (nếu đã có bản nháp `writing-draft` cho cùng `(ticketId, questionId, questionItemId)` thì cập nhật sang `grading_status = 'pending'` sẵn sàng chấm!).
  - **Nhánh Oral (`TRANSCRIPT_RUBRIC` / `AUDIO_NATIVE_RUBRIC`):** Giữ nguyên quy trình xác minh R2 + SHA-256; nếu Slot có `exam_question_items` thì `questionItemId` bắt buộc thuộc đúng `questionId`.
  - **Kiểm tra khóa 2 tầng (Grace `5s`):** Trả **`409 SLOT_LOCKED`** (`type: "https://oralexam.fpt.edu.vn/errors/slot-locked"`) nếu Slot có đồng hồ cứng đã quá hạn `deadlineUtc + 5s`, hoặc **`409 SECTION_LOCKED`** nếu Section đã quá hạn.
  - **Response `200 OK`:** Giữ nguyên toàn bộ trường v3 + bổ sung `questionItemId?: string | null`, `writtenAnswerText?: string | null`.
- **`PUT /api/v1/official-exams/tickets/{ticketId}/submission` (`SubmitOfficialExam`):**
  - Chốt cả các bản nháp `writing-draft` (`grading_status = 'draft' -> 'pending'`) đưa vào `grading_jobs` & đóng mọi `ticket_section_states` + `ticket_slot_states` với `completionReason = 'EXAM_SUBMITTED'`.

---

### 6. Chấm Điểm AI, Tổng Hợp Điểm Chính Xác Cao & Evidence Panel

1. **Chấm câu hỏi con & bài viết (`OfficialExamGradingWorker`):**
   - `TRANSCRIPT_RUBRIC`: Khi `submission.QuestionItemId != null`, Worker nạp `ExamQuestionItem` (`PromptText`, `ExpectedAnswer`, `ScoringNotes`) ghép vào ngữ cảnh đề bài + **1 Rubric gốc (`∑ = 10.0`)** của `ExamQuestion`.
   - `TEXT_RUBRIC`: Khi `writtenAnswerText != null && audioObjectKey == null`, bỏ qua bước tải R2 & Whisper STT, chuyển thẳng `writtenAnswerText` vào `IAiGradingService` theo Rubric gốc của câu hỏi.
2. **Tổng hợp điểm chính xác cao (`OfficialExamScoreAggregator`):**
   - Với câu có `N` câu con (`exam_question_items`):
     $$\text{rawQuestionScore} = \frac{\sum_{i=1}^{N} (\text{effectiveItemScore}_i \times \text{internalWeight}_i)}{\sum_{i=1}^{N} \text{internalWeight}_i}$$
     *(tính trên `decimal` độ chính xác cao, câu con bỏ trống = `0m`; chỉ làm tròn `2` chữ số `MidpointRounding.AwayFromZero` ở tổng câu gốc hiển thị và tổng vé $\sum (\text{rawQuestionScore} \times \frac{\text{maxPoints}}{10})$ $\Rightarrow$ mọi câu con `10.0` cho tổng vé $\equiv \mathbf{10.00}$ tuyệt đối).*
3. **Trường bổ sung (additive) trên Evidence Panel & Student Grade:**
   - `AuditMainSubmissionEvidenceItemDto` & `StudentOfficialExamQuestionScorecardDto` bổ sung:
     - `archetypeCode?: QuestionArchetype | null`, `gradingMode?: SlotGradingMode | null`
     - `questionItemId?: string | null`, `questionItemOrderIndex?: number | null`, `questionItemPrompt?: string | null`, `questionItemWeight?: number | null`
     - `writtenAnswerText?: string | null`
   - Riêng `StudentOfficialExamQuestionScorecardDto` bổ sung thêm `submissionId?: string | null` (hỗ trợ nộp phúc khảo đích danh từng câu / từng câu con từ Student Scorecard).
   - Riêng `AuditMainSubmissionEvidenceItemDto` (chỉ dành cho Giám khảo/Phúc khảo, không lộ sang màn thi SV) bổ sung thêm:
     - `questionItemExpectedAnswer?: string | null`
     - `questionItemScoringNotes?: string | null`
     - `effectiveMaxPoints?: number | null` *(điểm tối đa quy đổi chính xác 2 chữ số thập phân của từng câu con theo trọng số trong Slot)*
   - `AuditEvidenceItemDto`: giữ nguyên toàn bộ cấu trúc v3, `mainSubmissions[]` trả đầy đủ từng submission (câu đơn hoặc từng câu con `questionItemId` kèm `writtenAnswerText`, `questionItemExpectedAnswer`, `questionItemScoringNotes`).

---

## PHẦN II: NỀN TẢNG HỢP ĐỒNG `MF-04 v3` (`Contract v1.1` — 50 bảng 3NF)

> **Phiên bản Contract:** `v1.1` (`2026-12-01`)  
> **Đặc tả DB tương ứng:** [ERD_DATABASE_DESIGN.md](../02_database/ERD_DATABASE_DESIGN.md) *(50 bảng 3NF Clean-Slate)*  
> **Mục đích:** Khóa cứng 100% route, JSON Request/Response (`camelCase`), phân trang và mã lỗi RFC 7807 giữa **Chat 1 (`DB + BE`)**, **Chat 2 (`FE Web SPA`)** và **Team Desktop App** để các bên làm song song không lệch Contract.

---

### Changelog Contract
- **`v1.1 (2026-12-01 — Đồng bộ Chat 1 ↔ Chat 2)`:** Chuẩn hóa 5 route Kiosk/Publish theo route hiện hữu trên `OfficialExamsController` & `OfficialExamSubmissionsController` (`GET /tickets/current`, `GET /tickets/{ticketId}`, `PUT /tickets/{ticketId}/questions/{questionId}/answers`, `POST /tickets/{ticketId}/submissions/{submissionId}/next-followup`, `PUT /tickets/{ticketId}/submission`, `POST /shifts/{shiftId}/publish`, giữ alias `my-workstation-ticket`, `tickets/{ticketId}/state`, `publish-exam`); xác nhận `lecturer` xem được bộ đề chủ động do mình tạo qua `/exam-set-bank` & `/exam-sets/{id}`.
- **`v1.0 (2026-12-01)`:** Chốt toàn bộ endpoint mới (`CourseQuestionTypes`, `OfficialBlueprints`, `ExamSetBank`, `CompleteTicketSection`), nâng cấp `ExamPreparations`/`OfficialExams`/`Questions`/`Kiosk` và đảm bảo tương thích ngược JSON `examSetId` cho Desktop App.

---

### 0. Ranh Giới Sở Hữu 3 Bên (BẮT BUỘC TUÂN THỦ)

| Bên phụ trách | Thư mục được phép sửa | Thư mục CẤM đụng |
| :--- | :--- | :--- |
| **Chat 1 (`DB + BE`)** | `05_Source_Code/backend/**` *(+ dọn `TestResults/` & root `node_modules/`)* | `05_Source_Code/frontend/**` · `oral-exam-desktop-kiosk/**` |
| **Chat 2 (`FE Web SPA`)** | `05_Source_Code/frontend/**` | `05_Source_Code/backend/**` · `oral-exam-desktop-kiosk/**` |
| **Team Desktop App** | `oral-exam-desktop-kiosk/**` | Tích hợp theo **Mục 6** bên dưới |

**Quy ước chung toàn API:**
- Base URL: `/api/v1` (Axios `apiClient` trong `frontend/src/services/api.client.ts` đã gắn sẵn `/api/v1`).
- JSON serialization: `camelCase`, ngày giờ ISO-8601 UTC (`timestamptz`).
- Phân trang chuẩn (`PagedResult<T>`): `{ items: T[], totalCount: number, pageNumber: number, pageSize: number, totalPages: number }`.
- Lỗi chuẩn **RFC 7807 `ProblemDetails`**: `{ type, title, status, detail }` — FE đọc `status` và prefix mã lỗi trong `detail` (hoặc `type`).

---

### 1. Danh Mục Loại Câu Hỏi Theo Môn (`CourseQuestionTypesController`)

**Base route:** `/api/v1/courses/{courseId}/question-types`

#### 1.1. Lấy danh sách loại câu hỏi của môn
- `GET /api/v1/courses/{courseId}/question-types?includeInactive=false`
- **Roles:** `admin, department_head, lecturer, examination_officer`
- **Response `200 OK`:** `CourseQuestionTypeDto[]`
```json
[
  {
    "id": "uuid",
    "courseId": "uuid",
    "code": "THEORY",
    "name": "Lý thuyết cốt lõi",
    "description": "Câu hỏi giải thích khái niệm và nguyên lý",
    "displayOrder": 1,
    "isActive": true,
    "usageCount": 14,
    "createdBy": "uuid",
    "createdAt": "2026-12-01T10:00:00Z",
    "updatedAt": "2026-12-01T10:00:00Z"
  }
]
```

#### 1.2. Tạo mới loại câu hỏi
- `POST /api/v1/courses/{courseId}/question-types`
- **Roles:** `department_head`
- **Request:**
```json
{
  "code": "CODE_READ",
  "name": "Đọc hiểu mã nguồn",
  "description": "Phân tích đoạn code ngắn",
  "displayOrder": 2
}
```
- **Response:** `201 Created` (`CourseQuestionTypeDto`)
- **Lỗi:** `409 QUESTION_TYPE_NAME_EXISTS` (trùng `lower(trim(name))` trong cùng môn), `403 FORBIDDEN`, `404 COURSE_NOT_FOUND`, `422` (tên trống / vượt 120 ký tự).

#### 1.3. Cập nhật loại câu hỏi (đổi tên, mô tả, thứ tự, bật/tắt `isActive`)
- `PUT /api/v1/courses/{courseId}/question-types/{id}`
- **Roles:** `department_head`
- **Request:**
```json
{
  "code": "CODE_READ",
  "name": "Đọc hiểu & phân tích mã nguồn",
  "description": "string | null",
  "displayOrder": 2,
  "isActive": true
}
```
- **Response:** `200 OK` (`CourseQuestionTypeDto`)
- **Lỗi:** `404 QUESTION_TYPE_NOT_FOUND`, `409 QUESTION_TYPE_NAME_EXISTS`.

#### 1.4. Xóa loại câu hỏi
- `DELETE /api/v1/courses/{courseId}/question-types/{id}`
- **Roles:** `department_head`
- **Response:** `204 No Content`
- **Lỗi:** **`409 QUESTION_TYPE_IN_USE`** nếu đang bị `exam_questions` hoặc `exam_structure_slots` tham chiếu *(FE hiển thị thông báo rõ và gợi ý chuyển `isActive = false`)*.

---

### 2. Khung Đề Thi Thật Nhiều Phần & Version (`OfficialBlueprintsController`)

**Base route:** `/api/v1/courses/{courseId}/official-blueprint`

#### 2.1. Lấy Khung đề `OFFICIAL` đang hoạt động của môn
- `GET /api/v1/courses/{courseId}/official-blueprint`
- **Roles:** `admin, department_head, lecturer, examination_officer`
- **Response `200 OK`:** *(trả `hasBlueprint: false, blueprint: null` nếu môn chưa cấu hình, tránh lỗi 404 gây nhiễu UI)*
```json
{
  "hasBlueprint": true,
  "blueprint": {
    "id": "uuid",
    "courseId": "uuid",
    "courseCode": "SWP391",
    "name": "Khung đề thi vấn đáp chính thức SWP391",
    "structureKind": "OFFICIAL",
    "version": 2,
    "parentStructureId": "uuid | null",
    "totalQuestions": 4,
    "easyCount": 1,
    "mediumCount": 2,
    "hardCount": 1,
    "durationMinutes": 20,
    "requiredSetCount": 10,
    "isActive": true,
    "isReferenced": false,
    "createdBy": "uuid",
    "createdAt": "2026-12-01T10:00:00Z",
    "sections": [
      {
        "id": "uuid",
        "orderIndex": 1,
        "title": "Phần 1: Khởi động lý thuyết",
        "description": "Kiểm tra nền tảng",
        "durationMinutes": 8,
        "slots": [
          {
            "id": "uuid",
            "sectionId": "uuid",
            "slotOrderInSection": 1,
            "globalOrderIndex": 1,
            "questionTypeId": "uuid",
            "questionTypeName": "Lý thuyết cốt lõi",
            "cloId": "uuid | null",
            "cloCode": "CLO1",
            "difficulty": "easy",
            "bloomLevel": "Understand",
            "maxPoints": 2.00,
            "inputMode": "VoiceOnly",
            "transcriptBufferSeconds": null,
            "hasFollowUp": false,
            "maxFollowUpQuestions": 0
          }
        ]
      }
    ]
  }
}
```

#### 2.2. Lưu / Nâng cấp Khung đề `OFFICIAL` (`v1 -> v2` tự động)
- `PUT /api/v1/courses/{courseId}/official-blueprint`
- **Roles:** `department_head`
- **Request:**
```json
{
  "name": "Khung đề thi vấn đáp chính thức SWP391",
  "requiredSetCount": 10,
  "sections": [
    {
      "orderIndex": 1,
      "title": "Phần 1: Lý thuyết cốt lõi",
      "description": "string | null",
      "durationMinutes": 8,
      "slots": [
        {
          "slotOrderInSection": 1,
          "questionTypeId": "uuid",
          "cloId": "uuid | null",
          "difficulty": "easy",
          "bloomLevel": "Understand",
          "maxPoints": 2.00,
          "inputMode": "VoiceOnly",
          "transcriptBufferSeconds": null,
          "hasFollowUp": false,
          "maxFollowUpQuestions": 0
        },
        {
          "slotOrderInSection": 2,
          "questionTypeId": "uuid",
          "cloId": "uuid | null",
          "difficulty": "medium",
          "bloomLevel": "Apply",
          "maxPoints": 3.00,
          "inputMode": "VoiceWithTranscriptEdit",
          "transcriptBufferSeconds": 60,
          "hasFollowUp": true,
          "maxFollowUpQuestions": 2
        }
      ]
    }
  ]
}
```
- **Response `200 OK`:**
```json
{
  "blueprint": { "...OfficialBlueprintDto..." },
  "createdNewVersion": false,
  "previousStructureId": null
}
```
- **Quy tắc kiểm định (`422`):**
  - Ít nhất `1` section; mỗi section ít nhất `1` slot; `durationMinutes` trong `1..180`.
  - Tổng `maxPoints` của mọi slot toàn đề **bắt buộc `== 10.00`** (`BLUEPRINT_POINTS_SUM_INVALID`).
  - `inputMode === "VoiceOnly"` $\Rightarrow$ `transcriptBufferSeconds` phải `null`; `"VoiceWithTranscriptEdit"` $\Rightarrow$ `10..300`.
  - `hasFollowUp === false` $\Rightarrow$ `maxFollowUpQuestions === 0`; `true` $\Rightarrow$ `1..5`.
  - Mọi `questionTypeId` và `cloId` phải thuộc đúng `courseId` và đang `isActive = true`.
- **Quy tắc Versioning:** Nếu bản hiện tại chưa bị bộ đề / phân công / kỳ thi nào tham chiếu $\to$ cập nhật tại chỗ (`createdNewVersion: false`). Nếu đã tham chiếu $\to$ tự hạ `v1.isActive = false` và tạo `v2` (`parentStructureId = v1.id`, `createdNewVersion: true`).

#### 2.3. Lịch sử phiên bản Khung đề
- `GET /api/v1/courses/{courseId}/official-blueprint/versions` $\to$ `OfficialBlueprintVersionSummaryDto[]` (`id`, `courseId`, `name`, `version`, `parentStructureId`, `totalQuestions`, `durationMinutes`, `sectionCount`, `requiredSetCount`, `isActive`, `isReferenced`, `createdAt`).
- `GET /api/v1/courses/{courseId}/official-blueprint/versions/{structureId}` $\to$ `OfficialBlueprintDto` đầy đủ để xem lại bản cũ.
- **MF-02 isolation:** `GET /api/v1/exam-structures?courseId=...&mockOnly=true` chỉ trả `structureKind === "MOCK"` (giữ nguyên cho màn cấu trúc thi thử MF-02).

---

### 3. Ngân Hàng Bộ Đề, Phân Công Kho/Kỳ & Bàn Giao (`ExamSetBankController` + `ExamPreparationsController`)

#### 3.1. Tra cứu Ngân hàng Bộ Đề của Môn (có phân trang)
- `GET /api/v1/courses/{courseId}/exam-set-bank`
- **Query params:** `structureId?`, `status?`, `sessionId?` *(truyền vào khi TBM đang chọn bàn giao cho 1 kỳ thi cụ thể để BE đánh dấu trạng thái trùng cùng kỳ)*, `search?`, `pageNumber=1`, `pageSize=20`
- **Roles:** `department_head, lecturer, examination_officer`
- **Response `200 OK`:** `PagedResult<ExamSetBankItemDto>`
```json
{
  "items": [
    {
      "id": "uuid",
      "courseId": "uuid",
      "structureId": "uuid",
      "structureVersion": 1,
      "assignmentId": "uuid | null",
      "setCode": "SWP391-SET-01",
      "status": "OFFICIAL",
      "isSampleSet": false,
      "isActive": true,
      "createdBy": "uuid",
      "createdByName": "Nguyễn Văn A",
      "approvedBy": "uuid | null",
      "approvedAt": "2026-12-01T08:00:00Z",
      "questionCount": 4,
      "usedInCurrentSemester": false,
      "currentSemesterSessionTitle": null,
      "pastUsageCount": 1,
      "pastSemesterCodes": ["SP26"],
      "handedOverToCurrentSession": false,
      "sessionSetId": null,
      "canRevokeFromCurrentSession": false
    }
  ],
  "totalCount": 12,
  "pageNumber": 1,
  "pageSize": 20,
  "totalPages": 1
}
```
*(Gợi ý UI FE: nếu `usedInCurrentSemester === true && !handedOverToCurrentSession` $\to$ khóa mờ checkbox kèm lý do `"Đã dùng trong cùng học kỳ (currentSemesterSessionTitle)"`; nếu `pastUsageCount > 0` $\to$ gắn badge cam `"Đã dùng: SP26"`).*

#### 3.2. Phân công GV soạn đề bổ sung kho đầu kỳ (hoặc gắn kỳ thi)
- `POST /api/v1/courses/{courseId}/authoring-assignments`
- **Roles:** `department_head`
- **Request:**
```json
{
  "structureId": "uuid",
  "sessionId": null,
  "lecturers": [
    { "lecturerId": "uuid", "setCount": 3 }
  ],
  "deadline": "2026-12-15T17:00:00Z",
  "notes": "Soạn bổ sung ngân hàng đề kỳ mới"
}
```
- **Response `200 OK`:** `{ "count": 1, "ids": ["uuid"] }`
- *(Các endpoint cũ `/api/v1/official-exams/sessions/{sessionId}/preparation/assignments[/batch]` vẫn giữ nguyên hoạt động và tự gán `sessionId`).*

#### 3.3. Yêu cầu chuẩn bị đề từ Khảo thí — Strict Gate Q7
- `POST /api/v1/official-exams/sessions/{sessionId}/preparation`
- **Roles:** `examination_officer`
- **Request:** `{ "requiredSetCount": 12, "deadline": "2026-12-10T17:00:00Z", "notes": "string | null" }`
- **Response `200 OK`:** `{ "id": "sessionId", "sessionId": "uuid", "requiredSetCount": 12, "suggestedRequiredSetCount": 12, "deadline": "2026-12-10T17:00:00Z" }`
- **Lỗi cứng Q7:** **`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`** nếu kỳ thi chưa có $\ge 1$ ca thi active (`real_exam_session_shifts`).
- `GET /api/v1/official-exams/preparations?sessionId=...` trả `ExamPreparationDto[]` giữ toàn bộ trường cũ + bổ sung:
  - `suggestedRequiredSetCount: number`
  - `activeShiftCount: number`
  - `maxShiftSeats: number`
  - `blueprintVersion: number | null`
  - `blueprintDurationMinutes: number | null`
  - `hasShiftDurationMismatch: boolean`
  - `handedOverSets: SessionHandedOverSetDto[]` (`sessionSetId`, `examSetId`, `setCode`, `structureId`, `structureVersion`, `sourceType`, `handedOverAt`, `ticketCount`, `canRevoke`)

#### 3.4. Bàn giao & Thu hồi bộ đề cho Kỳ thi
- **Bàn giao (lần đầu hoặc bổ sung thêm đề):**
  - `POST /api/v1/official-exams/sessions/{sessionId}/preparation/hand-over` (`department_head`)
  - **Request:** `{ "examSetIds": ["uuid", "..."] }`
  - **Response `200 OK`:**
  ```json
  {
    "sessionId": "uuid",
    "handedOverCount": 4,
    "totalActiveHandedOverCount": 10,
    "handedOverSets": [
      {
        "sessionSetId": "uuid",
        "examSetId": "uuid",
        "setCode": "SWP391-SET-01",
        "structureId": "uuid",
        "structureVersion": 1,
        "sourceType": "FROM_BANK",
        "handedOverAt": "2026-12-01T11:00:00Z",
        "ticketCount": 0,
        "canRevoke": true
      }
    ],
    "reuseWarnings": []
  }
  ```
  - **Lỗi:** `409 EXAM_SET_ALREADY_USED_IN_SEMESTER`, `422 REUSE_PERCENT_EXCEEDED`, `422 EXAM_SET_NOT_OFFICIAL`.
- **Thu hồi bộ đề đã bàn giao (trước khi có vé sử dụng):**
  - `DELETE /api/v1/official-exams/sessions/{sessionId}/handed-over-sets/{examSetId}` (`department_head`)
  - **Request body:** `{ "reason": "Cập nhật thay thế bằng bộ đề mới" }` *(bắt buộc không rỗng; cũng hỗ trợ fallback query `?reason=...`)*
  - **Response `200 OK`:** `{ "sessionSetId": "uuid", "examSetId": "uuid", "revokedAt": "2026-12-01T11:10:00Z" }`
  - **Lỗi:** **`409 EXAM_SET_IN_USE_BY_TICKET`** (đã phát vé cho thí sinh), `422 REVOKE_REASON_REQUIRED`.

---

### 4. Tạo Câu Hỏi, Soạn Bộ Đề (Phân Công & Chủ Động) & Hậu Kiểm Trọng Số

#### 4.1. Tạo / Sửa / Lọc câu hỏi (`QuestionsController` — `/api/v1/questions`)
- Thêm trường **`questionTypeId?: string | null`** và **`questionTypeName?: string | null`** vào:
  - `CreateDraftQuestionRequest` (`POST /api/v1/questions`)
  - `UpdateQuestionDraftRequest` (`PUT /api/v1/questions/{id}`)
  - `QuestionSummary` & `QuestionDetail` (`GET /api/v1/questions`, `GET /api/v1/questions/{id}`)
  - `QuestionFilters` (`GET /api/v1/questions?questionTypeId=...`)
- **Quy tắc:** Khi `usageScope === "exam"` hoặc `"official_exam"` $\to$ **`questionTypeId` BẮT BUỘC (`422 QUESTION_TYPE_REQUIRED`)** và thuộc đúng `courseId`. Khi `usageScope === "practice"` $\to$ `questionTypeId = null`.
- `InlineExamQuestionInput` (khi tạo câu tay trực tiếp trong bộ đề): bổ sung `questionTypeId: string`.

#### 4.2. Soạn bộ đề theo Phần $\to$ Slot (Cả Phân công & GV Chủ động)
- `POST /api/v1/official-exams/exam-sets` (`lecturer, department_head`):
  ```json
  {
    "courseId": "uuid",
    "structureId": "uuid",
    "assignmentId": null,
    "isSampleSet": false,
    "setCode": "SWP391-PRO-01",
    "slotAssignments": [
      { "structureSlotId": "uuid", "questionId": "uuid" }
    ],
    "questionIds": ["uuid"],
    "inlineManualQuestions": []
  }
  ```
  - `assignmentId: null` $\to$ GV tạo **bộ đề chủ động** nạp thẳng vào Ngân hàng môn.
  - Ưu tiên gửi `slotAssignments[]`; nếu chỉ gửi `questionIds[]` thì BE map tuần tự theo `globalOrderIndex`.
- `PUT /api/v1/official-exams/exam-sets/{id}/draft` (`lecturer`):
  - Request hỗ trợ `{ "slotAssignments": [{ "structureSlotId": "uuid", "questionId": "uuid" }], "questionIds": ["uuid"] }`.
- `POST /api/v1/official-exams/exam-sets/{id}/submit-review` (`lecturer`): nộp 1 bộ đề chủ động (hoặc bộ đề đơn) lên TBM duyệt; áp luật **nhãn vàng $\le 70\%$** (`422 YELLOW_OVERLAP_THRESHOLD_EXCEEDED`).
- `GET /api/v1/official-exams/structures/{structureId}/available-questions`
  - Query params mới (tùy chọn): `sessionId?`, `excludeExamSetId?`, `slotId?`, `questionTypeId?`, `difficulty?`, `cloId?`.
  - Mỗi `AvailablePaperQuestion` bổ sung: `questionTypeId: string`, `questionTypeName: string`, `bankUsageCount: number` *(badge số đề trong kho đang dùng câu này)*, giữ nguyên `isYellowPendingByOtherLecturer`, `yellowWarningLabel`, `yellowThresholdPercent` (`70`).
- `PaperQuestion` (trả trong `ExamPaper`) bổ sung: `structureSlotId: string | null`, `sectionId: string | null`, `sectionOrderIndex: number | null`, `sectionTitle: string | null`, `slotOrderInSection: number | null`, `questionTypeId: string | null`, `questionTypeName: string | null`, `maxPoints: number | null`.

#### 4.3. Hậu kiểm Evidence Panel (`AuditEvidenceItem`)
- `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence`: giữ toàn bộ trường hiện có + bổ sung:
  - `sectionId?: string | null`, `sectionOrderIndex?: number | null`, `sectionTitle?: string | null`
  - `questionTypeName?: string | null`
  - `maxPoints?: number | null` *(trọng số tối đa của Slot, VD `2.50`)*
  - `weightedAiScore?: number | null` *(điểm quy đổi = `aiScore * maxPoints / 10`)*
  - `weightedFinalScore?: number | null` *(điểm quy đổi = `finalScore * maxPoints / 10`)*
  - `ticketTotalAiScore?: number | null`, `ticketTotalFinalScore?: number | null` *(tổng quy đổi trên thang `10.00`)*
- `PUT /api/v1/official-exams/tickets/{ticketId}/override-score`: **Giám khảo vẫn nhập thang `0–10` cho từng câu hỏi** (không đổi UX chấm); BE tự tính lại tổng trọng số của vé.

---

### 5. Kỳ Thi & Ca Thi Khảo Thí (`OfficialExamsController` — EO 5 Bước Chuẩn)

- `POST /api/v1/official-exams/sessions` và `POST /api/v1/official-exams/sessions/batch`:
  - **Bỏ bắt buộc** `hasFollowUp`, `maxFollowUpQuestions`, `examInputMode`, `transcriptBufferSeconds` trên màn tạo kỳ của EO *(BE chấp nhận optional/bỏ qua nếu client cũ vẫn gửi để không lỗi `400`)*.
- `OfficialExamSession` trả thêm: `requiredSetCount?: number | null`, `reusePercent?: number | null`, `preparationDeadline?: string | null`, `preparationStatus?: string | null`, `handedOverSetCount?: number`, `activeShiftCount?: number`, `blueprintDurationMinutes?: number | null`, `hasShiftDurationMismatch?: boolean`.
- `POST /api/v1/official-exams/shifts/{shiftId}/publish` *(và alias `POST .../publish-exam`)*: nếu độ dài ca thi `< blueprintDurationMinutes` $\to$ **`422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT`**.
- `ExamTicket` trả thêm:
  - `sessionSetId: string | null` *(khóa chính 3NF mới)*
  - `examSetId: string | null` *(**giữ nguyên** đọc từ `SessionSet.ExamSetId`)*
  - `candidateId: string`
  - `examStartedAt: string | null`
  - `examDeadlineUtc: string | null`

---

### 6. Hợp Đồng Kiosk Nhiều Phần (Dùng Chung Cho Web Fallback & Team Desktop App)

> **Cam kết tương thích ngược cho Team Desktop App:** 100% trường JSON hiện đang dùng (`examSetId`, `examSetCode`, `examInputMode`, `transcriptBufferSeconds`, `hasFollowUp`, `maxFollowUpQuestions`, `questions[]`, `followUps[]`, `remainingShiftSeconds`, `deviceId`, `activeSessionToken`) **được giữ nguyên**. Toàn bộ cấu trúc Phần/Slot dưới đây là trường **bổ sung (additive)**.

#### 6.1. DTO mới dùng chung cho Kiosk
```ts
export interface KioskExamSectionDto {
  sectionId: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  questionIds: string[]
}

export type TicketSectionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'
export type SectionCompletionReason = 'MANUAL_NEXT' | 'SECTION_TIMEOUT' | 'EXAM_SUBMITTED' | 'TICKET_LOCKED'

export interface KioskSectionStateDto {
  sectionStateId: string
  sectionId: string
  sectionOrderIndex: number
  status: TicketSectionStatus
  allocatedSeconds: number
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SectionCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
}
```

#### 6.2. Nâng cấp `WorkstationExamQuestion` (mỗi câu trong `questions[]`)
Giữ nguyên các trường cũ (`questionId`, `orderIndex`, `title`, `content`, `bloomLevel`, `difficulty`, `imageUrl`, `imageDescription`) và bổ sung:
- `structureSlotId: string | null`
- `sectionId: string | null`
- `sectionOrderIndex: number`
- `slotOrderInSection: number`
- `questionTypeName: string | null`
- `maxPoints: number`
- `inputMode: 'VoiceOnly' | 'VoiceWithTranscriptEdit'`
- `transcriptBufferSeconds: number | null`
- `hasFollowUp: boolean`
- `maxFollowUpQuestions: number`

#### 6.3. Nâng cấp 4 Endpoint Kiosk hiện có
1. **`GET /api/v1/official-exams/tickets/current`** *(và alias `GET /api/v1/official-exams/my-workstation-ticket`)* (`KioskWorkstationTicket`): bổ sung `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `sections: KioskExamSectionDto[]`, `sectionStates: KioskSectionStateDto[]`.
2. **`POST /api/v1/official-exams/tickets/{ticketId}/check-in`** (`KioskCheckInResponse`): khởi tạo Phần 1 `IN_PROGRESS` (hoặc chạy **fast-forward** đóng `TIMED_OUT` các Phần quá hạn khi khôi phục/đổi máy sau mở khóa thiết bị); bổ sung `sessionSetId`, `examStartedAt`, `examDeadlineUtc`, `activeSectionId`, `sectionStates`, `autoSubmittedOnTimeout: boolean`.
3. **`GET /api/v1/official-exams/tickets/{ticketId}`** *(và alias `GET /api/v1/official-exams/tickets/{ticketId}/state`)* (`KioskTicketState`) & **`POST /api/v1/official-exams/tickets/{ticketId}/heartbeat`** (`KioskHeartbeatResponse`): bổ sung `examDeadlineUtc`, `remainingExamSeconds`, `activeSectionId`, `activeSectionDeadlineUtc`, `activeSectionRemainingSeconds`, `sectionStates`.
4. **`PUT /api/v1/official-exams/tickets/{ticketId}/submission`** *(và alias `POST /api/v1/official-exams/tickets/{ticketId}/submit`)* (`SubmitOfficialExamResponse`): tự đóng mọi Phần đang mở (`completionReason = "EXAM_SUBMITTED"`) khi nộp bài.

#### 6.4. Endpoint mới — Hoàn thành Phần & Cộng dồn giây dư (Carry-Over)
- `POST /api/v1/official-exams/tickets/{ticketId}/sections/{sectionId}/complete`
- **Roles:** `student` (yêu cầu headers `X-Device-Id`, `X-Kiosk-Session-Token` giống các endpoint Kiosk khác).
- **Request:**
```json
{
  "reason": "MANUAL_NEXT",
  "confirmUnanswered": true
}
```
- **Response `200 OK`:** *(Idempotent nếu Phần đã `COMPLETED` hoặc `TIMED_OUT` trước đó)*
```json
{
  "ticketId": "uuid",
  "completedSection": { "...KioskSectionStateDto..." },
  "nextSection": { "...KioskSectionStateDto | null..." },
  "unusedSecondsCarriedOver": 142,
  "activeSectionId": "uuid | null",
  "allSectionsFinished": false,
  "serverUtcNow": "2026-12-01T11:20:00Z",
  "sectionStates": [ "...KioskSectionStateDto[]..." ]
}
```
- **Quy tắc thời gian & khóa Phần trên Backend:**
  - `reason === "MANUAL_NEXT"` khi còn thời gian $\to$ cộng toàn bộ `unusedSeconds` sang `carryOverSeconds` của Phần kế tiếp (trần `min(examDeadlineUtc, shift.endTime)`).
  - `SECTION_TIMEOUT` $\to$ `unusedSecondsCarriedOut = 0`.
  - **Khóa tạm BYOD (`blur > 3` chờ đổi máy) vs Nộp sớm:** Khóa tạm BYOD **không** đóng `TicketSectionState` (giữ `IN_PROGRESS` để vòng lặp fast-forward khi check-in lại xử lý thời gian trôi qua); `EXAM_SUBMITTED` (hoặc kỷ luật vĩnh viễn `TICKET_LOCKED`) đóng cả Phần đang mở lẫn Phần `NOT_STARTED` về `COMPLETED` với `unusedSecondsCarriedOut = 0`.
  - **Grace `5s` nộp audio cuối Phần:** `PUT /api/v1/official-exams/tickets/{ticketId}/questions/{questionId}/answers` chấp nhận tối đa `section.deadlineUtc + 5s`; trễ hơn hoặc Phần không `IN_PROGRESS` trả **`409 SECTION_LOCKED`** (`type: "https://oralexam.fpt.edu.vn/errors/section-locked"`).
  - **Cắt follow-up cuối Phần:** `POST /api/v1/official-exams/tickets/{ticketId}/submissions/{submissionId}/next-followup` nếu `slot.hasFollowUp === false` hoặc Phần hiện tại còn **`< 15s`** $\to$ trả `200 OK { hasMoreFollowUp: false, ... }` (client tự chuyển câu tiếp theo, không chờ LLM).

---

### 7. Checklist Thi Công Dành Riêng Cho Chat 2 (`05_Source_Code/frontend/**`)

#### Bước 1 — Dọn Dead Code Frontend (`Pha 0`)
- Xóa **2 trang chết** không có route (`1.443` dòng) + gỡ export trong `frontend/src/routes/AppRoutePages.tsx` + dọn test riêng của chúng:
  - `frontend/src/pages/lecturer/OfficialExamManagementPage.tsx`
  - `frontend/src/pages/examination-officer/ExaminationOfficerTicketAssignmentPage.tsx`
- Xóa **6 component chết** (0 nơi dùng production) + dọn test riêng của chúng:
  - `frontend/src/components/examination-officer/CourseAttemptTabs.tsx`
  - `frontend/src/components/examination-officer/ExamCampaignSetupStep.tsx`
  - `frontend/src/components/examination-officer/RoomEstimateBanner.tsx`
  - `frontend/src/components/official-exams/OfficialFollowUpDialog.tsx`
  - `frontend/src/components/admin/AbuseMetricsPanel.tsx`
  - `frontend/src/components/admin/RuntimeDiagnosticsPanel.tsx`

#### Bước 2 — Services, Types & 4 Vai Trò Web SPA (`Pha 4`)
- **Services & Types mới:** `courseQuestionType.service.ts`, `officialBlueprint.service.ts`, `examSetBank.service.ts`; cập nhật `officialExam.types.ts`, `examPreparation.types.ts`, `kiosk.types.ts`, `rubric.types.ts`, `examPreparation.service.ts`, `officialExam.service.ts`, `kioskExam.service.ts`.
- **Trưởng Bộ Môn:**
  - `DepartmentCourseDetailPage.tsx`: mở rộng **5 tabs** (`Giảng viên`, `CLO`, `Loại câu hỏi`, `Khung đề thi thật`, `Ngân hàng Bộ Đề`).
  - `ExamPreparationDetailPage.tsx`: bổ sung `ExamBankDeliverySelector.tsx` chọn bàn giao từ Ngân hàng đề (khóa mờ đề trùng cùng kỳ, badge cam kỳ cũ, rút đề kèm lý do, bàn giao bổ sung, giao thêm GV).
- **Giảng viên:**
  - `ExamAuthoringPage.tsx`: thêm tab *"Bộ đề chủ động vào Kho môn"* (tạo & nộp duyệt với `assignmentId = null`).
  - `ExamAuthoringDetailPage.tsx` + `ExamPaperAuthoringDialog.tsx`: bố cục **Phần $\to$ Slot** (lọc theo Loại câu / Độ khó / CLO, nhãn vàng $\le 70\%$, badge số đề đang dùng trong kho).
  - `CreateQuestionPage.tsx`: bắt buộc chọn **Loại câu hỏi** (`questionTypeId`) khi tạo câu thuộc kho thi thật (`exam` / `official_exam`).
  - `AuditEvidencePage.tsx`: hiển thị thêm Phần / Loại câu / Trọng số (`maxPoints`) + điểm quy đổi bên cạnh ô nhập điểm thang `0–10`.
- **Khảo thí (EO):**
  - `ExaminationOfficerExamDetailPage.tsx`: khóa đúng trình tự **Bước 1 DSSV $\to$ Bước 2 Tạo Ca $\to$ Bước 3 Yêu cầu & Nhận bàn giao Bộ đề** (hiện gợi ý `suggestedRequiredSetCount`, bắt lỗi `422 SHIFTS_REQUIRED_BEFORE_PREPARATION`, **gỡ cấu hình `VoiceOnly/Buffer/Follow-up` khỏi màn EO**, cảnh báo lệch độ dài ca với Blueprint) $\to$ **Bước 4 Phân bổ & Phát đề** $\to$ **Bước 5 Giám sát & Công bố**.
- **Web Kiosk dự phòng:**
  - `OfficialExamPage.tsx`: Section Stepper nhiều Phần, **2 đồng hồ** (Phần hiện tại + Tổng đề), khóa Phần hết giờ, modal xác nhận khi chuyển Phần sớm còn câu chưa trả lời (`= 0đ`), đọc `inputMode`/`transcriptBufferSeconds`/`hasFollowUp` theo từng câu (`currentQuestion`), hỗ trợ `409 SECTION_LOCKED`.
- **Cổng kiểm chứng bắt buộc cho Chat 2 (`Exit Code 0`):**
  ```powershell
  cd "D:\Đồ Án\05_Source_Code\frontend"
  npm run lint
  npx vitest run
  npm run build
  ```
