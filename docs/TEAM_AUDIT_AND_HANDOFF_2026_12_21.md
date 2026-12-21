# Báo Cáo Rà Soát & Bàn Giao Nhánh `feat/blueprint-rubrics-cloze-and-team-audit`

> **Ngày cập nhật:** 21/12/2026
> **Nền tích hợp:** `develop` @ `1f36e067` (đã gồm PR #106 `feat/official-exam-runtime-integration`), đối chiếu hợp đồng với `oral-exam-desktop-kiosk` (`develop` @ `c7fa314`, PR #18 `0.3.0`).
> **Mục đích:** Gửi team (Trọng Tốt, Đăng Hải, Vũ Hoàng) toàn bộ mã nguồn đã triển khai cho Khung đề 4 Phần (`PEN`/`SE`), Barem CEFR Band `10 -> <2`, Soạn đề Cloze & sửa lỗi TTS/STT/Azure PA/Hậu kiểm, cùng danh sách **27 điểm rà soát còn lại** (`0 CRITICAL · 10 HIGH · 12 MEDIUM · 5 LOW`) để team đọc và cùng chia việc xử lý tiếp.

---

## 1. Tóm Tắt Các Hạng Mục Đã Triển Khai Trên Nhánh Này

1. **CSDL 3NF — Migration #25 (`AddBlueprintRubricsAndBandDescriptors`) & Schema Reconciler:**
   - Tệp chính: `backend/src/Infrastructure/Migrations/20261221065440_AddBlueprintRubricsAndBandDescriptors.cs`, `backend/src/Domain/Entities/{ExamStructureSection,ExamStructureSlot,RubricCriterion}.cs`, `backend/src/Infrastructure/Persistence/PostgresSchemaReconciler.cs`.
   - Bổ sung `exam_structure_sections.rubric_id`, `exam_structure_slots.rubric_id`, `rubric_criteria.band_descriptors_json` (`jsonb`) cùng 2 FK index; `dotnet ef migrations has-pending-model-changes` trả `0`.
2. **Khung đề 4 Phần (`PEN` / `SE`), Barem CEFR `Band 10 -> <2` & Nhập Excel `.xlsx`:**
   - Tệp chính: `backend/src/Application/Features/OfficialExams/OfficialBlueprints/{OfficialBlueprintsFeature,SpeakingRubricExcelParser}.cs`, `backend/src/Application/Common/RubricBandDescriptors.cs`, `frontend/src/components/official-exams/{OfficialBlueprintEditorPanel,BlueprintSectionRubricEditor}.tsx`, `frontend/src/lib/speakingRubricTemplates.ts`.
   - Hỗ trợ gắn Barem Rubric cấp Phần và cấp Vị trí (bảo toàn `slot.rubric` khi lưu), mẫu Speaking Monologue 4 tiêu chí / Interactive 5 tiêu chí / PEN Writing 4 tiêu chí kèm Band `10 -> <2`, nhập Rubric từ `.xlsx`, khóa `maxReRecordings = 0` cho `TEXT_WRITING` và `AI_ROLEPLAY`, và nút 1-click **"Áp mẫu PEN chuẩn (4 Phần · 8 Vị trí · 60p)"**.
3. **Soạn đề Cloze & Script đồng bộ CSDL idempotent:**
   - Tệp chính: `backend/src/Application/Common/ClozeSampleAnswerHelper.cs`, `frontend/src/components/official-exams/{ClozePassagesEditor,PaperQuestionFields,ExamPaperAuthoringDialog,SamplePaperDialogs}.tsx`, `ops/sql/sync_official_exam_pen_and_bank.sql`.
   - Double-click chọn từ trong `ClozePassagesEditor` tự cắt khoảng trắng thừa và chuẩn hóa thứ tự `[1:hint]` từ trái sang phải.
   - `ops/sql/sync_official_exam_pen_and_bank.sql` chuẩn hóa `156/156` câu `READ_ALOUD_CLOZE` sang `[1:hint]..[5:hint]` + đúng 5 `exam_question_items` (khớp `SlotPresentationRules.CheckQuestion`), gắn Barem CEFR/Writing cho 6 môn `ENT001..ENT503` & 4 môn `SE`, và đồng bộ `max_re_recordings`.
4. **Cải tiến TTS / STT / Chấm điểm Hội đồng 2 Model / Azure Speech PA1 / Hậu kiểm:**
   - Tệp chính: `backend/src/Infrastructure/Services/{ResilientTextToSpeechService,AzurePronunciationAssessmentService,DualModelGradingOrchestrator,GeminiAiGradingService}.cs`, `backend/src/API/Workers/OfficialExamGradingWorker.cs`, `backend/src/Application/Features/OfficialExams/Common/{AuditEvidenceItemBuilder,WordReadingPolicy,PronunciationAssessmentStatuses}.cs`, `frontend/src/pages/lecturer/{AuditEvidencePage,WordReadingReview,ReviewAnswer}.tsx`, `frontend/src/components/audio/{PronunciationAssessmentPanel,PronunciationAssessmentCard}.tsx`.
   - Gộp sạch với PR #106 (`shiftBlocksAudit`, `OfflineCompletedAtUtc`, `[DesktopExam]`, `SERVICE_ERROR` wording, `userMessage.ts`).

### Kết quả Baseline kiểm chứng trước khi đẩy nhánh
- `dotnet build backend/OralExamination.sln --configuration Release -warnaserror -nowarn:NU1900`: **PASS** (`0` warning, `0` error).
- `dotnet ef migrations has-pending-model-changes`: **PASS** (`0` pending changes).
- Backend Unit Tests (`Category!=Integration`): **PASS** (`4,559 / 4,559`).
- Backend PG16 Integration Tests (`Test-PostgresIntegration.ps1` gọi trực tiếp `&`): **PASS** (`189 / 189`, gồm kiểm chứng chạy `sync_official_exam_pen_and_bank.sql` 2 lần liên tiếp và 156 câu Cloze).
- Frontend: `npm run lint` **PASS**, `npm run build` (`tsc -b && vite build`) **PASS**; `npx vitest run` pass `1,587/1,587` khi chạy lẻ `Mf04V3DepartmentHead.test.tsx` (xem ghi chú `L-01` về timeout khi chạy song song toàn bộ).
- Desktop Kiosk (`oral-exam-desktop-kiosk` @ `c7fa314`): `npm run typecheck` + `npm test` **PASS** (`286 / 286`).

---

## 2. Danh Sách 27 Điểm Rà Soát Để Team Đọc & Phối Hợp Xử Lý

> **Tổng cộng:** `0 CRITICAL` · `10 HIGH` · `12 MEDIUM` · `5 LOW` (rà soát chéo toàn bộ mã nguồn `05_Source_Code` + `oral-exam-desktop-kiosk` PR #18 + kiểm tra `SELECT` read-only trên `oralexam_db`).

### A. Nhóm Mức Cao (`HIGH` — 10 mục)

#### [H-01] `ops/sql/sync_official_exam_pen_and_bank.sql` rò rỉ PaperCopy Rubric sang Blueprint & khóa sửa Rubric Ngân hàng
- **Vị trí:** `ops/sql/sync_official_exam_pen_and_bank.sql` (`L56-134`, `L136-153`, `L525-549`, `L581`, `L1447`, `L1472`, `L1750-1751`, `L1777-1785`, `L4585`); đối chiếu `backend/src/Infrastructure/Persistence/OralExamDbContext.ExamPaperProtection.cs` (`L376-378`).
- **Nguyên nhân:** `pg_temp.ensure_course_rubric` không loại trừ rubric đang bị tham chiếu bởi `exam_questions.is_paper_copy = TRUE` (nhánh SE thiếu `ORDER BY`). Các PaperCopy Writing của ENT dùng chung trực tiếp `rubric_id` gốc thay vì bản clone riêng.
- **Tác động:**
  - 6 môn ENT (`ENT001..ENT503`): 6 section blueprint Phần 3, 60 câu ngân hàng và 36 PaperCopy trỏ chung 1 `rubric_id` → bị `ExamPaperProtection` chặn sửa (`423 LOCKED`).
  - 4 môn SE (`PRN231`, `SWD392`, `SWR302`, `SWT301`): 8 `exam_structure_sections.rubric_id` và câu ngân hàng mới bị gán nhầm rubric clone `... (MAU-*-ORAL Q1)`, tạo tên clone lồng nhau.
- **Hướng xử lý gợi ý (Hải / Thành):** Loại trừ `EXISTS (SELECT 1 FROM exam_questions eq WHERE eq.rubric_id = r.id AND eq.is_paper_copy = TRUE)` trong `ensure_course_rubric`, thêm `ORDER BY r.created_at, r.id`, tách riêng rubric gốc và clone cho PaperCopy rồi chạy lại script idempotent.

#### [H-02] Thiếu khóa bất biến (Immutability Lock) & kiểm tra cùng môn học cho `ExamStructureSection.RubricId` / `ExamStructureSlot.RubricId`
- **Vị trí:** `backend/src/Infrastructure/Persistence/OralExamDbContext.ExamPaperProtection.cs` (`L337-378`, `L804-873`), `backend/src/Application/Features/QuestionBank/Commands/UpdateRubric/UpdateRubricCommandHandler.cs` (`L138-248`), `backend/src/Infrastructure/Persistence/OralExamDbContext.OfficialBlueprint.cs` (`L156-160`, `L288-291`).
- **Nguyên nhân:** `UpdateRubricCommandHandler` và `ExamPaperProtection` chưa kiểm tra `Rubric` đang gắn vào `ExamStructureSections.RubricId` / `ExamStructureSlots.RubricId`; `ValidateCrossTableIntegrityAsync` chưa ép `Rubric.CourseId == Blueprint.CourseId`.
- **Tác động:** Có thể sửa trực tiếp tiêu chí/điểm/band của rubric đang gắn vào khung đề đã khóa/đã tham chiếu qua `UpdateRubric`, hoặc gắn nhầm rubric khác môn học.
- **Hướng xử lý gợi ý (Tốt / Thành):** Chặn sửa/xóa `Rubric` & `RubricCriterion` khi đang gắn với blueprint đã tham chiếu (hoặc mọi blueprint active), và kiểm tra khớp `CourseId` trong `ValidateCrossTableIntegrityAsync`.

#### [H-03] Lệch regex `[Key:...]` vs `[Keys?:...]` và giữ lại `[Key:...]` cũ khi xóa hết chỗ trống Cloze
- **Vị trí:** `backend/src/Application/Common/ClozeTargetWordsExtractor.cs` (`L26`), `backend/src/Application/Common/ClozeSampleAnswerHelper.cs` (`L15`, `L34-50`), `frontend/src/lib/examPaperAuthoring.ts` (`L352`), `frontend/src/components/official-exams/PaperQuestionFields.tsx`.
- **Nguyên nhân:** `ClozeTargetWordsExtractor` nhận `[Keys?:...]` và tiền tố (`[Part1 Key: ...]`), còn `ClozeSampleAnswerHelper` & `examPaperAuthoring.ts` chỉ khớp `[Key:...]`. Khi sửa câu có `[Keys: ...]` cũ sẽ chèn thêm khối mới phía sau trong khi extractor vẫn đọc khối cũ ở đầu; khi xóa hết từ khuyết (`items.length === 0`) khối `[Key: ...]` cũ không bị xóa.
- **Tác động:** AI/Azure PA có thể chấm theo đáp án cũ sau khi giảng viên sửa hoặc xóa blank Cloze.
- **Hướng xử lý gợi ý (Thành / Hoàng):** Thống nhất regex `\[(?:[^\]]*?\b)?Keys?:\s*[^\]]*\]` ở cả BE & FE, và khi `items.length === 0` thì xóa sạch khối `[Key:...]` cũ.

#### [H-04] `ClozePassagesEditor.tsx` sửa văn bản tự do làm lệch hoặc rụng sub-item `[n:hint]`
- **Vị trí:** `frontend/src/components/official-exams/ClozePassagesEditor.tsx` (`L58-69`, `L164-168`).
- **Nguyên nhân:** Khi gõ trực tiếp trong `<textarea>`, hàm `save()` quét lại regex `/\[([1-9]\d?):([A-Za-z'-]*_+)\]/g` để dựng mảng `items`. Nếu người soạn lỡ làm hỏng cú pháp `[1:c___]` (xóa `]` hoặc đổi `_`), marker mất match nên sub-item (cùng `expectedAnswer`, `scoringNotes`, `internalWeight`) bị xóa âm thầm và các ô sau bị đánh số lại.
- **Tác động:** Mất dữ liệu đáp án/trọng số câu con Cloze ngoài ý muốn khi soạn thảo.
- **Hướng xử lý gợi ý (Hoàng / Hải):** So khớp theo vị trí ổn định hoặc báo cảnh báo cú pháp hỏng thay vì âm thầm xóa `items` khi số lượng marker thay đổi bất thường trong lúc gõ.

#### [H-05] `OfficialBlueprintEditorPanel` & `BlueprintSectionRubricEditor` thiếu validation khớp BE và âm thầm bỏ band nhập dở
- **Vị trí:** `frontend/src/components/official-exams/BlueprintSectionRubricEditor.tsx` (`L300-312`, `L329-344`, `L354-358`), `frontend/src/components/official-exams/OfficialBlueprintEditorPanel.tsx` (`validateAndSanitizeBlueprintRubric`); đối chiếu `backend/src/Application/Features/OfficialExams/OfficialBlueprints/OfficialBlueprintsFeature.cs` & `backend/src/Application/Common/RubricBandDescriptors.cs` (`L13-15`, `L55-84`).
- **Nguyên nhân:** FE thiếu kiểm tra các giới hạn BE (`<= 10` tiêu chí, `<= 500` ký tự mô tả rubric/tiêu chí, `<= 15` bands, `<= 20` ký tự nhãn band, `<= 1500` ký tự mô tả band, trùng nhãn band không phân biệt hoa thường) và dùng `.filter((b) => Boolean(b.band && b.descriptor))` làm mất âm thầm dòng band nhập dở.
- **Tác động:** Trưởng BM mất dữ liệu band nhập dở không báo trước hoặc bấm lưu mới nhận `400`/`422` từ BE.
- **Hướng xử lý gợi ý (Hoàng / Hải):** Đồng bộ toàn bộ rule validation lên FE và báo lỗi chỉ rõ dòng band bị thiếu nhãn/mô tả hoặc trùng nhãn thay vì âm thầm lọc bỏ.

#### [H-06] `SpeakingRubricExcelParser.cs` bỏ qua âm thầm header > 200 ký tự, thiếu trần 10 tiêu chí & dồn sai số làm tròn trọng số vào tiêu chí cuối
- **Vị trí:** `backend/src/Application/Features/OfficialExams/OfficialBlueprints/SpeakingRubricExcelParser.cs` (`L109`, `L199-208`), `backend/src/Application/Features/QuestionBank/RubricNormalization.cs` (`L16`).
- **Nguyên nhân:** (1) `cleanedHeader.Length > 200` bị `continue` bỏ qua âm thầm; (2) không chặn `criterionCols.Count > 10`; (3) làm tròn `Weight` 2 chữ số rồi gán `1.00m - runningWeightSum` cho tiêu chí cuối (vd 8 tiêu chí `1.25đ` thành 7×`0.13` + 1×`0.09`, lệch ~30%).
- **Tác động:** File Excel import bị sai trọng số tiêu chí cuối, mất cột âm thầm hoặc import xong không lưu được blueprint.
- **Hướng xử lý gợi ý (Thành / Tốt):** Trả lỗi rõ ràng khi header > 200 ký tự hoặc > 10 tiêu chí; tính `Weight` theo 4 chữ số thập phân (hoặc `RubricNormalization.NormalizeWeight`) khớp schema.

#### [H-07] `AuditEvidencePage.tsx` tách `suspiciousReason` bằng `'\n'` thay vì `' | '`, làm rớt cảnh báo phụ và lộ raw tag
- **Vị trí:** `frontend/src/pages/lecturer/AuditEvidencePage.tsx` (`L182`, `L690-697`), `frontend/src/pages/lecturer/WordReadingReview.tsx` (`L187`), `frontend/src/pages/lecturer/ReviewAnswer.tsx` (`L361`) vs `backend/src/API/Workers/OfficialExamGradingWorker.cs` (`L784-786`, `L1179-1193`, `L2983-3015`), `backend/src/Infrastructure/Services/DualModelGradingOrchestrator.cs` (`L1060-1073`), `backend/src/Application/Features/OfficialExams/Common/AuditEvidenceItemBuilder.cs` (`L810-814`).
- **Nguyên nhân:** BE nối nhiều lý do bất thường bằng `" | "`, còn FE tách bằng `'\n'`. Chuỗi kiểu `"AI confidence ... | [AZURE_PRONUNCIATION_DELTA] ..."` bị bộ lọc đầu dòng loại bỏ nguyên cả chuỗi; đồng thời UI chỉ lọc tag `[AZURE_PA_SERVICE_ERROR]`, để lộ `[AZURE_PA_AUDIO_OVERSIZED]`, `[WHISPER_EMPTY_AUDIO_NATIVE_FALLBACK]`, `[AZURE_PRONUNCIATION_DELTA]`, `[DUAL_MODEL_DEGRADED]`.
- **Tác động:** Giảng viên hậu kiểm mất các cảnh báo quan trọng phía sau cảnh báo độ tin cậy AI và thấy mã nội bộ thô trên giao diện.
- **Hướng xử lý gợi ý (Hoàng / Thành):** Tách bằng `/\r?\n|\s*\|\s*/` và map toàn bộ internal tags sang nhãn tiếng Việt sạch.

#### [H-08] `GeminiAiGradingService` fallback sang text-only với transcript rỗng khi Gemini từ chối payload audio trên bài `AUDIO_NATIVE_RUBRIC` / `CROSS_BLOCK_CHECK`
- **Vị trí:** `backend/src/Infrastructure/Services/DualModelGradingOrchestrator.cs` (`L88-117`), `backend/src/Infrastructure/Services/GeminiAiGradingService.cs` (`L579-644`, `L1595-1625`).
- **Nguyên nhân:** Khi Whisper transcript rỗng trên bài chấm audio trực tiếp, orchestrator giao cho `GradeAudioNativeAsync`. Nếu Gemini từ chối payload audio (`IsMultimodalAudioRejection`), service gỡ `inlineAudio = null` và gọi lại prompt text với `<student_transcript></student_transcript>` rỗng.
- **Tác động:** Bài có audio hợp lệ nhưng gặp lỗi MIME/payload bị chấm `0.0đ` như không nói gì thay vì ném lỗi để Polly retry / đẩy DLQ.
- **Hướng xử lý gợi ý (Tốt):** Khi `string.IsNullOrWhiteSpace(request.StudentTranscript)` và `IsMultimodalAudioRejection` xảy ra trên bài audio-native, ném exception rõ ràng để retry/DLQ (không chấm text rỗng thành `0.0`).

#### [H-09] Kiosk `SECTION_TIMEOUT` offline replay bỏ qua flush audio/writing draft trước khi khóa section (`409 SECTION_LOCKED`)
- **Vị trí:** `oral-exam-desktop-kiosk/src/App.tsx` (`L1596-1628`, `L1639-1655`, `L5171-5187`), `backend/src/Application/Features/OfficialExams/Commands/CompleteTicketSection/CompleteTicketSectionCommandHandler.cs` (`L255-274`, `L294-303`), `backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialQuestionAnswer/SubmitOfficialQuestionAnswerCommandHandler.cs` (`L529-538`).
- **Nguyên nhân:** Khi mất mạng và hết giờ phần (`SECTION_TIMEOUT`), `completeActiveSection` không ghi `offlineCompletedAtUtc` (chỉ ghi cho `MANUAL_NEXT`). Lúc có mạng lại, `replayParts` bỏ qua bước `flushActiveWritingDraftBeforeTransition` / `flushPendingTurnDrafts` và gửi thẳng `sections/{id}/complete` (`TIMED_OUT`), sau đó `recoveryTick` mới đẩy draft lên.
- **Tác động:** Câu trả lời audio/writing thí sinh làm hợp lệ trước lúc hết giờ phần khi rớt mạng bị server chặn `409 SECTION_LOCKED`, đẩy sang sự cố `SYNC_TIMEOUT` cần Khảo thí duyệt trễ.
- **Hướng xử lý gợi ý (Tốt — kho `oral-exam-desktop-kiosk`):** Ghi nhận thời điểm hết giờ/flush đủ pending writing & turn drafts trước khi gọi `sections/{id}/complete` cho cả `SECTION_TIMEOUT` và `MANUAL_NEXT`.

#### [H-10] Split-brain hợp đồng giữa Backend PR #106 và Desktop Kiosk PR #18 về `canUseGrant` / `GRANT_RECORDING` & `allowRecordingPlayback`
- **Vị trí:** `backend/src/Application/Features/OfficialExams/Common/ExamRecovery.cs` (`L81-83`, `L291-296`), `backend/src/Application/Features/OfficialExams/Common/RecordingPolicy.cs` (`L243-253`), `backend/src/Application/Features/OfficialExams/Commands/SubmitOfficialQuestionAnswer/SubmitOfficialQuestionAnswerCommandHandler.cs` (`L133-141`, `L301-310`), và `oral-exam-desktop-kiosk/src/{services/session-resume.ts:L14-20,services/recording-recovery.ts:L12-25,components/RecordingRecoveryPanel.tsx:L28-55,App.tsx:L2748,L2786-2792,L5785-5793}`.
- **Nguyên nhân:** PR #106 đã bỏ cơ chế `GRANT_RECORDING` khỏi `RecordingPolicy.CanReplace` (siết cứng `recordingCount <= slot.MaxReRecordings`), nhưng `ExamRecovery.cs` vẫn trả `canUseGrant = true` trên `SESSION_INTERRUPTED` khi `RESUMED`. Kiosk PR #18 đọc `canUseGrant === true` thành `restoredAttempt`, làm: (1) mở khóa `allowPlayback` bất chấp blueprint tắt `allowRecordingPlayback = false`; (2) cho ghi thêm lượt ngoài `MaxReRecordings` rồi bị BE trả `422`/`409` lúc nộp.
- **Cần team chốt 1 trong 2 hướng (Tốt & Thành):**
  - *Hướng A (khuyến nghị theo PR #106):* Bỏ hẳn `canUseGrant` trên `ExamRecovery.cs` và Kiosk (không tự mở khóa `allowPlayback` sai blueprint, tuân thủ `MaxReRecordings`).
  - *Hướng B:* Nếu vẫn muốn giữ luồng cấp thêm lượt `GRANT_RECORDING`, phải khôi phục nhất quán lại trong `RecordingPolicy.CanReplace` nhưng vẫn tôn trọng cờ `allowRecordingPlayback` của blueprint.

---

### B. Nhóm Mức Trung Bình (`MEDIUM` — 12 mục)

- **[M-01] `ExamStructureSlot.MaxReRecordings` / `AllowRecordingPlayback` lệch default EF vs DB & thiếu `CHECK (0..2)`:** `backend/src/Domain/Entities/ExamStructureSlot.cs` (`L48-49`), `backend/src/Infrastructure/Persistence/OralExamDbContext.OfficialBlueprint.cs` (`L231-232`), `backend/src/Infrastructure/Migrations/20261217144432_RecordingPolicyAndDeferredGrading.cs` (`L21-32`). (Ghi nhận thêm nợ kỹ thuật tên cột PascalCase của bảng `exam_recovery_incidents` tại `20261219061907_ExamRecovery.cs:L27-60`).
- **[M-02] `PostgresSchemaReconciler.cs` chưa probe 2 FK `rubric_id` & kiểu `jsonb` của Migration #25:** `backend/src/Infrastructure/Persistence/PostgresSchemaReconciler.cs` (`L678-692`, `L758-759`, `L1011-1013`) cần bổ sung kiểm tra `convalidated = true` cho `FK_exam_structure_sections_rubrics_rubric_id`, `FK_exam_structure_slots_rubrics_rubric_id` và `data_type = 'jsonb'` cho `rubric_criteria.band_descriptors_json`.
- **[M-03] Lệch kiểm tra Slot Cloze cũ (`min=0, max=0`) giữa `SamplePaperDialogs.tsx` và BE / `examPaperAuthoring.ts`:** `SamplePaperDialogs.tsx` chặn 0 item còn `ExamSetStructureValidator.cs`, `GetAvailableExamSetQuestionsQueryHandler.cs` và `frontend/src/lib/examPaperAuthoring.ts` (`L627-680`) vẫn cho qua `itemCount === 0` khi `minSubItems === 0`.
- **[M-04] `ExamSetDto` / `GetExamSetsQueryHandler` thiếu `AcademicProgramCode` & Section/Slot notes + lệch regex ngôn ngữ mã môn:** `ExamSetDtos.cs` (`L10-37`), `GetExamSetsQueryHandler.cs`, `ExamPaperRules.cs` (`L46-49`), `CreateDraftQuestionCommandValidator.cs` (`L135-138`), `GetAvailableExamSetQuestionsQueryHandler.cs` (`L100-104`), `frontend/src/lib/courseLanguage.ts` (`L1`), `frontend/src/lib/mf04V4Archetypes.ts` (`L480`).
- **[M-05] `MutateQuestionCommand` giữ rubric cũ khi đổi sang `READ_ALOUD_CLOZE`; form tạo/sửa câu hỏi thiếu editor Band Descriptor; `InClassShiftHubPage` ép `SELECTED_POOL` về `ALL_COURSE_BANK`:** `backend/src/Application/Features/QuestionBank/Commands/MutateQuestion/MutateQuestionCommand.cs`, `frontend/src/components/question/EditQuestionDraftDialog.tsx` (`L141-155`, `L818-833`), `frontend/src/pages/lecturer/CreateQuestionPage.tsx`, `frontend/src/pages/lecturer/InClassShiftHubPage.tsx` (`L329-331`, `L666-674`).
- **[M-06] Chuẩn hóa điểm single-model Gemini chưa theo thang lai (`BandPercent` / bước `0.5`) và hardcode `maxOutputTokens`:** `backend/src/Infrastructure/Services/GeminiAiGradingService.cs` (`L548`, `L1144-1146`, `L2636-2679`) vs `AiGradingReliabilityEvaluator.cs` (`L807-860`).
- **[M-07] `PronunciationAssessmentStatuses.Resolve` phân loại nhầm Azure `NoSpeech` thành `SERVICE_ERROR` khi Whisper sinh text tạp âm:** `backend/src/Application/Features/OfficialExams/Common/PronunciationAssessmentStatuses.cs` (`L77-91`), `AuditEvidenceItemBuilder.cs` (`L386-397`).
- **[M-08] `isShiftEndedForAudit` (`auditStatus.ts`) chỉ tính `shift.endTime + 2m`, bỏ qua thời gian bù phục hồi (`ExtendedEndTime`):** `frontend/src/pages/lecturer/auditStatus.ts` (`L17-33`), `AuditEvidencePage.tsx` (`L435-446`, `L760-780`) vs `LockExamTicketCommandHandler.cs` (`L122-129`), `FinalizeShiftGradingCommandHandler.cs` (`L77-81`).
- **[M-09] `ResilientTextToSpeechService.TrySynthesizeWindowsOneCoreMaleVoice` chưa gọi `Marshal.ReleaseComObject`, bỏ qua `CancellationToken` và không cache RAM:** `backend/src/Infrastructure/Services/ResilientTextToSpeechService.cs` (`L570-589`, `L992-1119`).
- **[M-10] Lệch tiêu chí `Slot.Rubric` vs `ExamQuestion.Rubric` làm rơi `BandDescriptorsJson` trong AI prompt và Evidence Panel:** `backend/src/API/Workers/OfficialExamGradingWorker.cs` (`L257-262`, `L1059-1102`), `AuditEvidenceItemBuilder.cs` (`L133-187`), `ExamPaperRules.cs` (`L852-869`).
- **[M-11] Thiếu `[DesktopExam]` trên `OfficialExamsController.LogAntiCheat` và thiếu `CheckMinimumKioskVersion()` trên `UploadCheckInPhoto`:** `backend/src/API/Controllers/v1/OfficialExamsController.cs` (`L1858-1891`), `backend/src/API/Controllers/v1/OfficialExamKioskController.cs` (`L358-449`).
- **[M-12] `GET /official-exams/tickets/{ticketId}` thiếu `resumeState` & `compensatedSeconds`; SignalR `IncidentQueueChanged` broadcast dư & thiếu push về nhóm Proctor; edge case retry `localRecordingCount` trên vé dở dang tiền-PR #18:** `OfficialExamDtos.cs` (`L974-1007`), `GetOfficialExamTicketStateQueryHandler.cs` (`L151-178`), `backend/src/API/Hubs/IncidentQueueNotification.cs` (`L11-21`), `ExamRecoveryController.cs` (`L17-22`), `ProctorController.cs` (`L169-203`), `SubmitOfficialQuestionAnswerCommandHandler.cs` (`L309-310`).

---

### C. Nhóm Mức Thấp / Test Stability / Tooling (`LOW` — 5 mục)

- **[L-01] `Mf04V3DepartmentHead.test.tsx:384` timeout `30000ms` khi chạy song song toàn bộ `npx vitest run`:** Render 21 section trong `OfficialBlueprintEditorPanel` trên JSDOM tốn ~19.3s khi chạy lẻ và vượt 30s khi tranh chấp CPU song song (`frontend/src/test/Mf04V3DepartmentHead.test.tsx:L384`).
- **[L-02] `backend/scripts/Test-PostgresIntegration.ps1:L8` lỗi khi gọi `powershell -File` trên đường dẫn Unicode (`D:\Đồ Án`):** Windows PowerShell 5.1 để `$PSScriptRoot` rỗng trong block `param(...)`; chạy bằng `& "./backend/scripts/Test-PostgresIntegration.ps1"` thì hoạt động bình thường.
- **[L-03] Khoảng trống cấu hình mẫu trong `appsettings.json` & `DualModelGradingOptions`:** `backend/src/API/appsettings.json` (`L22-61`) thiếu section mẫu `Gemini` và `AzureSpeech:SecondaryRegion` so với `appsettings.Production.json`; `DualModelGradingOptions` (`DualModelGradingOrchestrator.cs:L769-813`) chưa có alias `FeedbackModel`.
- **[L-04] Tàn dư Web Kiosk sau khi xóa `OfficialExamPage.tsx` (PR #106):** `frontend/src/services/kioskExam.service.ts`, `frontend/src/components/kiosk/{CheckInPhotoPreCheckCard,StimulusMultiOralCard}.tsx`, `frontend/src/pages/student/__tests__/OfficialExamPageKioskFixes.test.tsx` (không gãy build/route, có thể dọn gọn sau khi chốt hẳn).
- **[L-05] Độ phủ test & React key:** `BlueprintSectionRubricEditor.tsx` (`L354-358`) dùng `key={idx}`; `r1AuthoringFixes.test.tsx` (`L20-26`) đang stub `ClozePassagesEditor`; `R1AuthoringAndBandDescriptorsRegressionTests.cs` (`L475`) dùng InMemory EF nên chưa bắt được sai số làm tròn `numeric(3,2)`.

---

## 3. Hướng Dẫn Chạy Nhanh Cho Team Khi Kéo Nhánh Này

```powershell
# 1. Kéo nhánh và cập nhật DB cục bộ (Migration #25)
git fetch origin
git checkout feat/blueprint-rubrics-cloze-and-team-audit
dotnet ef database update --project backend/src/Infrastructure/Infrastructure.csproj --startup-project backend/src/API/API.csproj

# 2. (Tùy chọn trên DB local/dev) Đồng bộ lại bộ đề PEN 4 Phần + 156 câu Cloze + Barem CEFR
Get-Content -Raw -Encoding UTF8 ops/sql/sync_official_exam_pen_and_bank.sql | docker exec -i oralexam-postgres psql -v ON_ERROR_STOP=1 -U oralexam -d oralexam_db

# 3. Cổng kiểm chứng đầy đủ
dotnet build backend/OralExamination.sln --configuration Release -warnaserror -nowarn:NU1900
dotnet ef migrations has-pending-model-changes --project backend/src/Infrastructure/Infrastructure.csproj --startup-project backend/src/Infrastructure/Infrastructure.csproj --configuration Release --no-build
dotnet test backend/tests/OralExamination.UnitTests/OralExamination.UnitTests.csproj --configuration Release --no-build --filter "Category!=Integration"
& "./backend/scripts/Test-PostgresIntegration.ps1" -Iterations 1 -Configuration Release -NoBuild
Set-Location frontend; npm run lint; npx vitest run; npm run build
```
