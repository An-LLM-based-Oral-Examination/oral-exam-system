# Kế hoạch phân phối đề ENT và SE

Phạm vi gồm thi chính thức, từ yêu cầu chuẩn bị đề đến cấp vé. Giữ nguyên dữ liệu lịch sử, bài làm và các thay đổi khác trong workspace. Ô chưa đánh dấu còn bước nghiệm thu.

## Quyết định đã chốt

- Một đợt thi có nhiều ca. Mỗi ca có một hoặc nhiều phòng. ShiftId hiện tại đại diện bản ghi phòng thi, không đủ để nhận diện tất cả phòng của một ca.
- ENT dùng một bộ đề cho mọi phòng trong ca. Cùng thứ tự nội dung chính. Mỗi thí sinh có vé, số lượt, câu phụ theo phản hồi, dữ liệu làm bài và kết quả riêng.
- SE dùng các đề khác nhau trong một phòng, có thể dùng lại ở phòng khác cùng ca. Cả SE và ENT cấm dùng lại bộ đề giữa hai ca khác nhau. So sánh theo ExamSetId gốc, giữ chặn dùng lại giữa FE và RE cùng học kỳ.
- Khảo thí quyết định số đề gồm cả dự phòng. Được sửa trước bàn giao, ghi lịch sử và thông báo TBM. TBM được phân công dư để chọn lọc. Bàn giao đủ đúng số yêu cầu một lần, kiểm tra cả đề có sẵn từ kho. Không cộng số đã phân công vào số đã bàn giao.
- Chốt B về thời điểm khóa khi công bố. **Giai đoạn sau** mới hỗ trợ đổi bộ đề đã phân phối trước khi công bố. Hiện tại phát lại chỉ bổ sung vé chưa có đề, không ghi đè vé cũ. Không đổi sau công bố.
- Đã chốt 1-A, 2-A, 3-A. ENT tự chọn ngẫu nhiên một bộ đề cho mọi phòng cùng ca. Cùng đợt và cùng giờ bắt đầu, kết thúc gốc là cùng ca, gia hạn giữ nguyên nhóm. Bỏ trần 50, cho phép dự phòng. Chọn mã và đổi đề thủ công để sau.

## Hiện trạng đã rà

- Frontend officialExam.service.ts gửi allowRandomShuffle=true. DistributeShiftTickets chỉ trộn cho vé chưa có đề. AutoAllocateSessionStudents trộn riêng từng phòng. AssignExamTicket lấy đề khả dụng đầu tiên. Chưa có chức năng chọn mã đề cụ thể từ các luồng này.
- PostgreSQL uq_tickets_shift_session_set chặn dùng chung trong một phòng. Chưa chống trùng giữa ca. Không chỉ gỡ unique index.
- ExamPreparationWorkflow lấy số theo đợt. OfficialBlueprintEditorPanel mặc định 10 và lưu theo môn. Luồng yêu cầu cho phép 1–50, khung môn 1–20, phân công tối đa 30 mỗi lượt.
- Mã thử ENT402 thuộc chương trình ENT27, SWD393 thuộc SE27. Không suy diễn chính sách phát đề từ thiết lập nhận dạng giọng nói.

## Kế hoạch và tiêu chí nghiệm thu

- [x] 1. Chốt mô hình. Lưu phương thức theo đợt và nhóm phòng ổn định. Kiểm tra dữ liệu cũ trước migration. Không gán lại đề cho vé đã phát. Giữ khóa ngoại và kiểm soát đồng thời ngay tại DB.
- [x] 2. Tạo dịch vụ phân phối dùng chung cho cấp vé, import, chia phòng tự động, phát hàng loạt, cập nhật phòng và điểm danh. Ràng buộc một đề thuộc tối đa một ca trong đợt, ENT một đề mỗi ca, SE duy nhất mỗi phòng. Kiểm tra cả chuyển phòng, hủy, thu hồi, thi lại và gửi lặp.
- [x] 3. Tính nhu cầu tối thiểu ENT theo số ca, SE theo tổng số thí sinh phòng đông nhất từng ca. Trước khi có danh sách dùng sức chứa dự kiến, tách dự kiến với thực tế. Kiểm tra lại khi đổi lịch, thêm phòng, cấp vé. Thiếu đề phải báo rõ và hoàn tác toàn bộ giao dịch.
- [x] 4. Khảo thí quản lý yêu cầu theo đợt. TBM quản lý học thuật, không nhập số đề lần hai. Bảo toàn luồng khung độc lập và thi thử. Kiểm tra phân quyền, phiên bản, giới hạn dùng lại câu hỏi, số dư phân công, bàn giao đồng thời và thu hồi.
- [x] 5. Web Khảo thí, TBM, giảng viên dùng số theo đợt và hiển thị đúng chế độ. Loại bỏ cảnh báo thiếu đề theo số ghế cho ENT. Giữ đường dẫn có ngữ cảnh đợt. Kiểm tra hợp đồng Desktop.
- [ ] 6. Kiểm thử PostgreSQL, API, Web, Desktop. Hai ca có các phòng 20/15 và 12/10 cần ít nhất 2 đề ENT hoặc 32 đề SE. Phát đồng thời hai phòng, hai ca, bấm lại, thiếu một đề, dư một đề, chọn sai đề, khóa sau công bố. Xác minh hai tài khoản thi độc lập, cùng audio khác lượt nghe, bài nộp và chấm riêng. Báo cáo rõ kết quả thật và mô phỏng.

## Để làm sau

- [ ] Tối ưu phân phối đề SE khi chuyển phòng trước khi mở thi. Giữ nguyên cách chọn đề hiện tại. Khi xem lại, kiểm thử chuyển phòng cùng giờ và khác giờ, đối chiếu số bộ đề còn dùng được cho ca sau. Chưa chốt việc tự đổi đề để giải phóng bộ đề.

## Kết quả triển khai và kiểm tra

- Backend dùng ExamDistributionModes.Resolve khi tạo đợt đơn hoặc hàng loạt. Mã chương trình ENT, PEN có thể kèm chữ số. Nếu thiếu mã chương trình thì dùng mã môn. Các mã khác áp dụng quy tắc SE. Không đổi chính sách theo tên hiển thị hay ngôn ngữ.
- Migration 20261218160050_ShiftExamDistribution lưu giờ gốc theo giờ đang có và giữ LEGACY cho toàn bộ đợt đã có vé gắn đề. Không thể suy ngược giờ trước gia hạn chỉ từ giờ hiện tại. Trước khi quay lui cần kiểm tra vé chung đề vì chỉ mục cũ không chấp nhận vé trùng đề trong phòng.
- ExamSetAllocationPlan kiểm tra các vé đã gắn đề, giữ chỗ cho cả lô. PostgreSQL kiểm tra lại khi ghi. Phòng đã gắn đề bị chặn đổi khung giờ, gia hạn không thay đổi giờ gốc. Cấp lại không tự thay đề cũ.
- API yêu cầu số lượng theo đợt. Giới hạn 30 bộ mỗi lượt phân công cho một giảng viên vẫn độc lập với tổng số bộ Khảo thí yêu cầu. Chưa hỗ trợ chọn hay đổi mã đề thủ công.
- Web hiển thị số yêu cầu khi mở khung theo đợt. Kiosk đọc examDistributionMode từ vé trong ExamSessionInfo, không tự quyết định đề. Vé cũ thiếu trường này hoặc LEGACY không hiển thị nhãn mới.
- Đã chạy dotnet test nhóm OfficialExams (1083 đạt), vitest sáu tệp Web (112 đạt), tsc -b, npm run verify Desktop (239 đạt). Đã chạy migration trên bản sao oes_dist_sp27, sau đó đã sao lưu và migrate oes_takechoice_1218.
- PostgreSQL đã kiểm tra cùng và khác phòng, khác ca cho hai chế độ trên dữ liệu bản sao trong giao dịch hoàn tác. Chạy lại bằng psql -X -v ON_ERROR_STOP=1 -f tests/shift-exam-distribution.sql trên database đã migrate. Script dùng bảng tạm. Kiểm tra riêng hai giao dịch đồng thời trên schema thử nghiệm đã chặn đề ENT thứ hai trong cùng ca.
## E2E local ngày 19/12/2026

- Đợt FE có sẵn trên SP27. Đã điều chỉnh yêu cầu qua API Khảo thí. Đã thử riêng thao tác gửi yêu cầu mới trên giao diện Web cho hai đợt RE. Từ Web TBM lưu khung 10 phút, một câu nói chuẩn, phân công. Giảng viên soạn và gửi duyệt. TBM phê duyệt và bàn giao 2 đề ENT402, 3 đề SWD393.
- Để mở ca hiện tại, ngày bắt đầu học kỳ thử SP27 được chuyển từ 01/01/2027 về 18/12/2026 trong database local. Tạo tài khoản thử trong database, cấp vé, phát đề, mở phòng và điểm danh qua API. Hai phòng cùng giờ và một phòng khác giờ mỗi môn, 8 vé. ENT chung 1 đề ở hai phòng cùng giờ. SE phòng đầu dùng 2 đề khác nhau, phòng thứ hai dùng lại một trong hai. Ca khác dùng đề mới cho cả hai môn.
- API trả 422 khi giảm dưới số đề tối thiểu, 409 khi sửa sau bàn giao, dùng lại đề FE cho RE hoặc phát lại sau công bố. Phát lặp trước khi công bố giữ nguyên đề.
- Electron chạy lần lượt 4 hồ sơ riêng trên một máy, 2 sinh viên mỗi môn ở phòng đầu tiên. Mic mô phỏng, không khóa máy. Cả 4 lượt lưu đáp án HTTP 200, nộp HTTP 202, AI_GRADED. Đối chiếu đúng vé, đề, câu hỏi và 4 khóa audio khác nhau. Điểm 0 cho cả 4 lượt với giọng mẫu. Không đánh giá chất lượng mô hình bằng dữ liệu này.
- Đã sửa normalizeTicket để giữ examDistributionMode. Desktop verify đạt 240/240. Bằng chứng cục bộ ở tmp/pen-live-1216/d27-evidence.json tính từ gốc workspace.
- Còn kiểm thử hai máy vật lý, giọng thật, giới hạn lượt nghe và xác nhận điểm giảng viên. Các ca thử chỉ có một câu nói, không đại diện đủ các dạng câu hỏi PEN401.
