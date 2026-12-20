# Tóm tắt sửa lỗi sau gộp PR #102 + PR #13 — Gửi Trọng Tốt

Chào Tốt, anh tóm tắt các điểm đã vá trên `05_Source_Code` (`bugfix/se-exam-demand-and-handover-guards`) và `oral-exam-desktop-kiosk` (`develop` @ `f095836`) để em nắm trước khi review.

## 1. Phục hồi phiên & Bù giờ
- **Chặn lùi giờ `45s` (`OfficialExamRules`, `SessionRecovery`):**
  - Áp trần lùi `45s` cả khi có `CaptureId != null`, vẫn giữ timestamp hợp lệ.
- **Trần bù `600s` & chống lấn ca (`SessionRecovery`):**
  - Tối đa `600s`/vé (10 phút).
  - Không cộng giờ lấn ca sau chưa hủy cùng phòng/giám thị/giám khảo (gồm 2p grace).
- **Khóa ghi đè & `EndFor(ticket)` (`ExamRecovery`, `ExamShiftWindow` + 7 handlers):**
  - `SESSION_INTERRUPTED` chỉ bổ sung metadata khi `OPEN`; đã `FORWARDED`/`APPROVED` trả `200 OK` no-op cho `awaitResume()`.
  - Đồng bộ `EndFor(ticket)`/`MaxEndForShift` ở submit, mở/khóa vé, đóng/chốt ca, đánh vắng, công bố; trả `CompensatedSeconds` về Kiosk.
- **Tháo kẹt đóng ca (`ExamRecovery`, `ExamRecoveryPanel.tsx`):**
  - `RecoveryGate.BlocksClose` chặn thêm `FORWARDED`/`APPROVED`/`LATE_ALLOWED`, chỉ tính nháp trên vé `IN_PROGRESS`.
  - Vé `ACTIVE` rớt mạng cuối giờ vào được `HOLD`; chặn `APPROVE_RESUME` quá hạn; `DENY_RESUME` đặt `Locked` (`BLOCKED`).
  - Bỏ chặn mở khóa máy khi mất cập nhật > 45s và map đủ 24 mã lỗi tiếng Việt.

## 2. Quyền Giám thị & `GRANT_RECORDING`
- **Phiên đang thi (`StartExamTicketCommand`, `RecordingPolicy`, FE & Desktop):**
  - Coi `ResumeState == null` và `"ACTIVE"` tương đương nhau.
  - `CanReplace` nhận diện lượt cấp mới chưa dùng và tắt cờ sau khi nộp thay thế.
- **Quyền Giám thị & chặn trùng (`ExamRecoveryController`, `ExamRecovery.cs`):**
  - Giám thị được report, `FORWARD` `SESSION_INTERRUPTED` và `GRANT_RECORDING` (≤ **2 lượt/SV/kỳ**, ≤ **1 lượt/câu**, vượt trả `422`; Khảo thí không giới hạn).
  - `ExamRecovery.cs` chặn `ANSWER_FINALIZED` cho cả `RECORDING_INTERRUPTED` và `RECORDING_REFUND` khi đã chốt (`GradingStatus != "draft" && RecordingFinalized`) hoặc vé khóa.
- **Take 2 & hoàn lượt (`GetMyWorkstationTicketQueryHandler.cs`, Desktop):**
  - Tại `GetMyWorkstationTicketQueryHandler.cs:445,469`, điều kiện lọc có giữ `|| s.SelectedTakeNumber == null` (kết hợp `s.RecordingFinalized`) để không mất dữ liệu vé cũ chưa có số lượt chọn, tránh bản nháp Take 1 khóa nhầm Take 2.
  - Desktop thêm `refundedCaptureId` và bỏ lỗi `4xx` vĩnh viễn khỏi `reportPending`.

## 3. Khóa `SYNC_ONLY` & Web Fallback
- **Chặn lách `HOLD` (`CheckInExamTicketCommandHandler`, `GetMyWorkstationTicketQueryHandler`):**
  - Chỉ vào `"SYNC_ONLY"` khi `PendingAnswerCount == 0` và xong hết section (hoặc vé cũ đã xác thực audio/nộp hết câu); còn dở giữ `"HOLD"`.
  - Đã bổ sung `requiresExamAccess: true` ở **8** handler mới (tổng **12** handler có cờ này) để khóa thao tác bài khi `"SYNC_ONLY"`.
- **Desktop `submitExam` & Web Fallback (`App.tsx`, `OfficialExamsController`):**
  - `submitExam` dùng `activeTicket = ticketOverride ?? ticketRef.current ?? ticket` (truyền `updatedTicket` khi vào `SYNC_ONLY`).
  - Xả `waitingSince` về `null` khi lỗi ở `pre-check` để bấm thử lại được, không kẹt modal chờ.
  - BE chỉ bật recovery khi có `X-Kiosk-Recovery: 2` để Web Fallback giữ `ResumeState = null` khi F5.

## 4. Guards lịch thi / bộ đề SE–ENT & Cloze
- **Cầu bộ đề & sửa ca (`GetExamPreparation`, `ExamPreparationWorkflow`, `UpdateExamShift`):**
  - Tính `MinimumRequiredSetCount`/`MaximumRequiredSetCount` và `HandOver` theo `OfficialExamCandidates`.
  - Cho nới `EndTime >= blueprintDuration` mà giữ nguyên `OriginalStart`/`OriginalEnd`.
- **Xóa ca (`DeleteExamShiftCommandHandler`):**
  - Kiểm tra định mức tối thiểu với mọi kỳ thi có `RequiredSetCount` (không phân biệt đã bàn giao hay chưa).
  - Dùng `requiredMinimum` (`Math.Max(demand.Minimum, demand.Suggested)` cho `UniquePerStudent` khi có `candidateCount > 0`) và kiểm tra `MaxAllowedSets` các ca còn lại.
- **Web FE sửa ca `< 45p` & Cloze (`ShiftTimeRangePicker`, `ExaminationOfficerExamDetailPage`, `OfficialBlueprintEditorPanel`):**
  - Sửa ca `< 45p` ẩn cảnh báo đỏ và cho lưu nếu giữ nguyên giờ gốc; đổi giờ vẫn chặn nếu `< 45p`.
  - Cloze khởi tạo từ `meta.defaultMinSubItems`, focus `slot-cloze-passageCount-...` khi lỗi và hiện số đoạn/từ ở preview.

## 5. Kết quả kiểm chứng & lưu ý DB/Git
- **DB & Git:**
  - Đã đưa toàn bộ thay đổi qua PR và gộp vào `develop` trên cả 2 repo (`oral-exam-system` và `oral-exam-desktop-kiosk`).
  - Hiện **chưa tạo migration CHECK/FK mới (giữ nguyên `24` migrations, `0` pending model changes)** trên `57` bảng 3NF để Tốt nắm.
- **Lệnh kiểm chứng (`--configuration Release` vì Debug `:5000` và Vite `:5173` đang chạy nền):**
```powershell
dotnet build "D:\Đồ Án\05_Source_Code\backend\OralExamination.sln" --configuration Release -warnaserror -nowarn:NU1900
dotnet test "D:\Đồ Án\05_Source_Code\backend\OralExamination.sln" --configuration Release --filter "Category!=Integration" --no-restore
dotnet ef migrations has-pending-model-changes --project "D:\Đồ Án\05_Source_Code\backend\src\Infrastructure\Infrastructure.csproj" --startup-project "D:\Đồ Án\05_Source_Code\backend\src\API\API.csproj" --configuration Release --no-build
Set-Location "D:\Đồ Án\05_Source_Code\frontend"; npm run lint; npx vitest run; npm run build
Set-Location "D:\Đồ Án\oral-exam-desktop-kiosk"; npm run verify
python -X utf8 "D:\Đồ Án\04_Scripts_Generators\test_anti_split_brain_integrity.py"
```
