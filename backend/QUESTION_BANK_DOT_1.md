# Đợt 1 • Backend Question Bank • Nguyễn Trọng Tốt

Nhánh fix/question-bank-validation, nền 8961a0c4. Theo [kế hoạch nhóm §4](../docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md) và [các câu hỏi nghiệp vụ](QUESTION_BANK_DOT_1_THAC_MAC.md). Đường dẫn bên dưới tính từ backend/src/Application/Features/QuestionBank.

| ID | Điểm sửa hoặc đối chiếu | Tiêu chí nghiệm thu |
|---|---|---|
| D1-01 | Commands/CreateDraftQuestion/CreateDraftQuestionCommandHandler.cs | Chấp nhận cấu trúc còn thiếu, từ chối giá trị sai. Lưu Draft. |
| D1-02 | Commands/MutateQuestion/MutateQuestionCommand.cs | Kiểm tra cả dữ liệu giữ lại lẫn trường sửa trước khi xóa câu con cũ. |
| D1-03 | Commands/BatchSubmitQuestionsForReview/BatchSubmitQuestionsForReviewCommandHandler.cs | Kiểm tra đầy đủ trước khi tạo phiếu. Một câu lỗi thì không chuyển trạng thái. |
| D1-04 | Commands/ReviewQuestionDecision/ReviewQuestionDecisionCommandHandler.cs và ReviewRequests/QuestionReviewRequestService.cs | Duyệt đơn và theo phiếu đều kiểm lại. Vẫn có thể trả về chỉnh sửa. |
| D1-05 | QuestionPresentationValidator.cs và ../OfficialExams/Common/SlotPresentationRules.cs (chỉ đọc) | Nhóm khớp tên, số lượng, thứ tự từ 1, trọng số. Khớp một Slot trong đúng khung đã chọn. |
| D1-06 | QuestionPresentationValidator.cs | Đủ hai vai khi gửi, tối đa 150 ký tự mỗi vai. Mỗi gợi ý tối đa 300 ký tự, số lượng theo Slot. |
| D1-07 | QuestionPresentationValidator.cs | Marker [n:hint] liên tiếp, khớp từ, đáp án, số đoạn và số câu. |
| D1-08 | Commands/BatchApproveQuestions/BatchApproveQuestionsCommandHandler.cs | Lô luyện tập lưu BandDescriptorsJson theo từng tiêu chí qua NormalizeRawJson. Cho phép thiếu. |
| D1-09 | Cùng handler và dịch vụ duyệt phiếu | Gom lỗi theo câu trước khi ghi. Kiểm tra quyền và xung đột trước khi trả lỗi nội dung. |
| D1-10 | backend/tests/OralExamination.UnitTests/Features/QuestionBank và OralExamination.IntegrationTests/Persistence/QuestionApprovalPostgresTests.cs | Chạy test đích, regression Release và PostgreSQL cô lập. Đọc lại DB sau cả thành công và lỗi. |

Không migration, cập nhật hàng loạt dữ liệu cũ, thay đổi đề phát hành, Frontend hoặc Recovery. Khi đưa câu vào đề mới, ExamPaperRules.cs thuộc Thành kiểm tra Slot đích. Cần phối hợp nếu đổi quy tắc ở đường này.

Nghiệm thu Web cùng Hoàng bằng tài khoản GV và TBM. Lưu nháp thiếu vai, thử gửi, bổ sung và gửi lại. Thử hai Slot cùng loại khác cấu hình. Duyệt lô có một Band trùng rồi sửa và duyệt lại, mở từng tiêu chí đối chiếu.

## Quy tắc tích hợp

- Câu thi thật lưu StructureId và QuestionTypeId. Khi lưu nháp mà chưa có Slot cùng loại thì kiểm tra chung. Khi gửi hoặc duyệt mà có StructureId thì khung phải còn hoạt động, đúng môn và có ít nhất một Slot cùng loại thỏa đồng thời các điều kiện. Không lấy khung mới nhất. Với môn tiếng Anh, áp dụng ngoại lệ độ khó và Bloom như ExamPaperRules.
- Web gửi authoringConfigJson với presentation.version = 1. Nhóm ở presentation.groups gồm label và count. Từng câu con giữ orderIndex và internalWeight. Hai vai và cues thuộc presentation. Khi chưa có cấu hình, tạm giữ 0–10 gợi ý và nhóm tùy chọn, xem ghi chú riêng.
- Với Cloze, ví dụ [1:h____] khớp hello. PromptText và ExpectedAnswer cùng là hello khi hoàn chỉnh. Kiểm tra từ, gợi ý, trọng số 1 và số đoạn. Không đính audio TTS riêng cho từ.
- Lô tạo và duyệt trực tiếp chỉ dành cho practice. Lỗi chỉ rõ index câu và tiêu chí tính từ 0. Phiếu duyệt hỗn hợp trả lỗi theo QuestionId. Lỗi quyền hoặc xung đột phiên bản được xử lý riêng. Khi dữ liệu thiếu, vẫn cho phép trả về chỉnh sửa.
- Bản nháp tiếp tục tuân thủ ràng buộc nền về nội dung, Model Answer và Rubric. Quyền lưu chưa hoàn chỉnh áp dụng cho phần cấu trúc bổ sung trong P1-3.

## Kiểm chứng

Chạy từ Git root với .NET Release, PostgreSQL riêng cho bộ UnitTests và Docker cho Testcontainers. Không dùng khóa Gemini của máy khi chạy test mô phỏng xoay khóa. Các lệnh dưới đây dùng thư mục đầu ra mặc định.

~~~powershell
dotnet build backend/OralExamination.sln -c Release --no-restore -warnaserror -nowarn:NU1900
dotnet test backend/tests/OralExamination.UnitTests -c Release --no-build --filter "FullyQualifiedName~QuestionBank"
dotnet test backend/tests/OralExamination.UnitTests -c Release --no-build --filter "Category!=Integration"
powershell -File backend/scripts/Test-PostgresIntegration.ps1 -Iterations 1 -Configuration Release -NoRestore
~~~
