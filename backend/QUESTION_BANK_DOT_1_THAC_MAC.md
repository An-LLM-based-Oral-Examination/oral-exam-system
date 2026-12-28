# Thắc mắc Đợt 1 • Question Bank

Chỉ xét lúc giảng viên gửi câu hỏi thi thật **chưa chọn khung đề** cho Trưởng bộ môn duyệt. Lưu nháp được phép thiếu thông tin. Khi có khung, dùng quy tắc của khung.

## 01 • Đóng vai có cần gợi ý không? — Chờ trao đổi

Ví dụ sinh viên là khách, AI là lễ tân. Đề đã ghi rõ hai vai và tình huống đặt phòng. Giảng viên không liệt kê các việc như “hỏi giá”, “chọn ngày nhận phòng”. Có cho gửi duyệt không?

Gợi ý là các việc để sinh viên triển khai hội thoại. Hai vai và danh sách gợi ý là các trường riêng. Web hiện mặc định 0–10 gợi ý khi thiếu cấu hình (frontend/src/lib/paperPresentation.ts, roleplay validation). Chưa quyết định nâng mức tối thiểu lên 1.

## 02 • Bài đọc nhiều câu có cần chia nhóm không? — Chờ trao đổi

Ví dụ có một đoạn văn và 4 câu hỏi đánh số 1–4, mỗi câu đã có trọng số. Có cần đặt tên nhóm như “Ý chính” (1 câu) và “Chi tiết” (3 câu) trước khi gửi duyệt không?

Nhóm chỉ mô tả cách chia câu. Dù có bắt buộc đặt tên nhóm hay không, khi đã chia thì số câu, thứ tự và trọng số phải hợp lệ. Web lưu tên và số câu trong presentation.groups, trọng số ở từng câu con. Slot định nghĩa trọng số chuẩn của từng nhóm.

## 03 • Nhiều Slot cùng loại — Đã chốt

Trong khung được chọn, chỉ cần khớp trọn vẹn ít nhất một Slot cùng loại. Nếu không có Slot phù hợp thì chặn gửi duyệt. Không ghép điều kiện của hai Slot hoặc tự chọn khung mới nhất.
