# Task QuangThanh — PEN401 từ bài làm đến chốt điểm

**Việc cần Thanh bàn giao trước** là kết quả Azure Speech cho từng từ trên bản ghi sinh viên đã chọn, kèm phản hồi API hậu kiểm đã ẩn danh. Backend đã có mã tích hợp. Chưa có bằng chứng trong lần bàn giao này rằng Azure đã chấm đúng bản ghi thật từ đầu đến cuối. Điểm đối chiếu nội dung và trạng thái `AI_GRADED` đều chưa đủ để xác nhận điều đó.

## Phạm vi và thứ tự làm việc

1. Thanh đối chiếu cấu trúc đề, dữ liệu từng mục và quy tắc chấm với Backend. Ưu tiên Part 1 và xác nhận hành vi hội thoại Part 4B. Không gắn quy tắc vào số thứ tự Part hay mã đề mẫu.
2. Thanh kiểm tra Azure với giọng thật được phép sử dụng, thống nhất hợp đồng và gửi bằng chứng theo mục nghiệm thu bên dưới. Dùng cấu hình F0 đã thống nhất. Không đưa khóa, liên kết audio có chữ ký hoặc thông tin thí sinh vào PR.
3. Sau khi có phản hồi mẫu, phía Web tích hợp kết quả vào giao diện hậu kiểm từng từ. Phía Desktop đối chiếu lại bản ghi đã chọn và chỉ điều chỉnh hợp đồng nếu cần. Giảng viên quyết định điểm cuối.
4. Nhóm phụ trách Desktop tiếp tục kiểm thử chống mất bài, phục hồi và vận hành. Các việc này không giao cho Thanh. Chưa thay đổi nghiệp vụ chuyển phòng hoặc yêu cầu đề hàng loạt trong đợt bàn giao này.

## Backend — đọc theo đường đi của một bản ghi

Các đường dẫn dưới đây tính từ `backend/src/`. Tên thư mục `OfficialExams/` trong bảng viết gọn cho `Application/Features/OfficialExams/`.

| Điểm kiểm tra | Đã có | Cần xác nhận hoặc bổ sung |
| --- | --- | --- |
| `Domain/Entities/ExamStructureSlot.cs`, `OfficialExams/OfficialBlueprints/OfficialBlueprintsFeature.cs` | Khung cấu hình theo mục, giới hạn ghi lại và dữ liệu từ cần đọc. `MaxReRecordings` đếm số lần **ghi lại**. Giá trị 0 cho một lượt tổng cộng, mặc định 1 cho tối đa hai lượt. | Kiểm tra khung mới, đề cũ đọc cả đoạn, danh sách ít và nhiều từ. Đảm bảo từ mục tiêu, thứ tự và ID đi xuyên suốt từ khung tới vé. |
| `OfficialExams/Commands/SubmitOfficialQuestionAnswer/`, `OfficialExams/Common/RecordingPolicy.cs` | Nhận số lượt cục bộ và lượt được chọn, chốt đáp án, vẫn hỗ trợ vé cũ có nhiều bản trên máy chủ. | Với hai lượt khác nhau, chọn lượt đầu và xác minh chỉ bản đã chốt được chấm. Kiểm tra khi tác vụ chạy lại, tránh trả kết quả cũ cho cùng submission. |
| `API/Workers/OfficialExamGradingWorker.cs`, `Infrastructure/Services/AzurePronunciationAssessmentService.cs` | Worker kiểm tra chế độ chấm âm thanh và điều kiện bật dịch vụ theo môn. Khi chấm từng từ, truyền `wordTarget` làm văn bản tham chiếu. Có thể dùng kết quả Azure để phục hồi transcript trống. | Kiểm tra điều kiện `shouldRunPronunciation`, cấu hình môn, định dạng audio, chế độ Scripted cho từng từ và dữ liệu lưu trong `PronunciationAssessments`. Phân biệt không bật dịch vụ, đang chờ, lỗi dịch vụ và không nhận được giọng nói. |
| `OfficialExams/Common/WordReadingPolicy.cs` | Đối chiếu transcript với từ mục tiêu. Đúng nội dung có thể được gợi ý 10, sai 0, không đủ căn cứ có thể để trống. Worker đánh dấu cần giảng viên duyệt. | Chốt ý nghĩa, thang điểm và cách quy đổi theo trọng số từng từ. Không cộng trùng điểm nội dung với phát âm. Không tự quy lỗi dịch vụ thành điểm 0. |
| `OfficialExams/Common/AuditEvidenceItemBuilder.cs`, `API/Controllers/v1/OfficialExamsController.cs` | Có DTO phát âm, API chứng cứ hậu kiểm và API chốt điểm ca. | Kiểm tra liên kết đúng từng từ, cách thể hiện thiếu kết quả, quyền chỉnh điểm và điều kiện chốt khi còn từ cần duyệt. |

### Thanh cần gửi gì cho Web và Desktop?

- Phản hồi đã ẩn danh từ `GET /api/v1/official-exams/shifts/{shiftId}/audit-evidence`. Giữ liên kết giữa `submissionId`, `questionItemId`, từ mục tiêu, transcript và `mainSubmissions[].pronunciationAssessment`. Dùng ID thay thế nhất quán. Đối chiếu từng mục với bản sinh viên thực sự chọn.
- Mẫu có và thiếu kết quả. Xác nhận thang điểm, giá trị null, ý nghĩa của `accuracyScore`, `pronunciationScore`, `words[].errorType` và `words[].phonemeIssues`. Nếu API chưa phân biệt được nguyên nhân thiếu dữ liệu, đề xuất trường trạng thái và cách tương thích với vé cũ.
- Thống nhất bên chuyển mã lỗi thành nhận xét ngắn. Chỉ nêu lỗi âm cụ thể khi có bằng chứng. Xác định điểm nào là gợi ý và điểm nào giảng viên đã duyệt.
- Ghi lại phiên bản Backend, Desktop, loại câu, cấu hình số lượt, kết quả mong đợi và thực tế. Dùng tệp mẫu đã được phép nếu thử dịch vụ thật. Đánh dấu riêng những lượt dùng mic mô phỏng.

## Frontend Web

| Vai trò | Đã có trong `frontend/src/` | Còn thiếu hoặc chờ |
| --- | --- | --- |
| Trưởng bộ môn | `components/official-exams/OfficialBlueprintEditorPanel.tsx` cho sửa tên phần và cấu hình bài. Số bộ đề theo yêu cầu Khảo thí. | Đối chiếu khung với vé thực nhận, nhất là số lần ghi lại, loại câu, thời gian phần và các mục con. |
| Giảng viên soạn đề | `components/official-exams/ClozePassagesEditor.tsx`, `PaperQuestionFields.tsx` và `pages/lecturer/ExamAuthoringDetailPage.tsx` hỗ trợ nội dung theo loại câu. | Kiểm tra từ đầy đủ, đoạn đọc, câu nghe, vai giám khảo và sinh viên, tình huống, gợi ý và giới hạn câu phụ trên đề đã bàn giao. |
| Giảng viên hậu kiểm | `pages/lecturer/ReviewAnswer.tsx` tách phần đọc từng từ sang `WordReadingReview.tsx`, đã gắn `PronunciationAssessmentPanel` + `PronunciationAssessmentCard` (chế độ từ đơn `singleWordMode` ẩn Fluency/WPM/khoảng lặng) kèm nghe bản thu, tua theo từ và chỉnh điểm. | Nghiệm thu hiển thị thực tế với mẫu API giọng thật Azure F0, giữ màn hình gọn, xác nhận rõ các trạng thái bỏ trống, không có giọng nói, chờ duyệt và lỗi dịch vụ. |
| Chốt điểm | `pages/lecturer/AuditEvidencePage.tsx` và `services/officialExam.service.ts` xử lý hậu kiểm. | Kiểm thử lưu, tải lại, tổng hợp điểm, chốt qua `POST /api/v1/official-exams/shifts/{shiftId}/finalize-grading` rồi kiểm tra quyền công bố của Khảo thí. |

## Desktop — repo oral-exam-desktop-kiosk

Đọc `docs/NoteToDiscuss.md`, đặc biệt mục Azure Speech Part 1 và quyết định cuối về lưu bản ghi. Quyết định mới ưu tiên bản sinh viên **xác nhận**, kể cả khi đó là lượt đầu.

| Phần | Đã có | Còn nghiệm thu |
| --- | --- | --- |
| Đọc từ | `src/screens/ExamScreen.tsx`, `src/components/VoiceAnswerPanel.tsx`, `RecordingReview.tsx`, `src/utils/recording-policy.ts`. Một lượt tự gửi, nhiều lượt cho chọn trước khi chốt. | Kiểm tra tự chuyển từ, trạng thái chờ chốt, tích xanh sau khi API xác nhận, kết thúc phần và hết giờ. Không hiển thị điểm tại Kiosk. |
| Reading và Listening | Chọn câu tại thẻ, nghe có giới hạn, đánh dấu và ghi chú trong phần. | Kiểm tra lượt nghe sau khi đổi bài hoặc khởi động lại, âm thanh thật và liên kết đáp án với đúng câu. |
| Writing | Nút lưu nháp, Undo/Redo theo từng bài trong phần, tối đa 10 bước. | Kiểm tra hai bài luân phiên, phục hồi bản nháp, nội dung cuối cùng được nộp. Lịch sử Undo chỉ ở bộ nhớ. |
| Speaking | Có trình bày lại, vai và tình huống hội thoại, câu hỏi bằng audio. | Thử Part 4B với dịch vụ thật. Chỉ sinh câu phụ từ lượt đã gửi, đúng vai và giới hạn. Kiểm tra khi AI chậm hoặc lỗi và khi quay lại bài. |
| Đồng bộ | `src/services/offline-draft.ts`, `turn-sync.ts`, `api.ts` lưu nháp mã hóa và đồng bộ. Với VoiceOnly, các lượt chưa chốt ở máy. Luồng cần STT có thể gửi audio sớm để nhận dạng. | Nhóm Desktop kiểm tra crash khi thu lại, mất mạng qua hạn, phục hồi cùng vé, gửi lại không trùng và tải đồng thời. Không coi lượt đã lưu cục bộ là đáp án server đã nhận. |

## Checklist nghiệm thu chung — chưa đánh dấu đạt

- [ ] Tạo khung mới trên Web, soạn và bàn giao đủ các phần PEN401, cấp vé rồi thi bằng bản Desktop tương ứng. Không sửa trực tiếp dữ liệu để thay cho bước tạo khung.
- [ ] Đọc đúng, đọc sai từ và đọc đúng từ nhưng phát âm chưa chuẩn. So sánh bản thu, transcript, điểm nội dung, dữ liệu phát âm và điểm giảng viên.
- [ ] Thu hai lượt khác nhau, chọn lần 1 rồi thử ca khác chọn lần 2. Nghe lại trên Web và đối chiếu kết quả theo đúng mục.
- [ ] Bỏ trống một từ. Không gọi dịch vụ chấm cho mục trống, hiển thị bỏ trống và tính 0. Với bản thu có thật nhưng Azure lỗi, vẫn nghe được và duyệt thủ công.
- [ ] Hoàn tất Part 4B, kiểm tra câu phụ thật và kết quả từng lượt. Sau khi nộp, kiểm tra điểm từng phần, duyệt các từ, chốt ca và kiểm tra kết quả sau công bố.

Lượt ENT/SE kiểm tra phân phối trước đây dùng một câu Standard và mic mô phỏng. Kết quả đó không xác nhận Azure, chất lượng phát âm hoặc toàn bộ PEN401. Xem thêm [kế hoạch phân phối](../backend/ENT_SE_DISTRIBUTION_PLAN.md).
