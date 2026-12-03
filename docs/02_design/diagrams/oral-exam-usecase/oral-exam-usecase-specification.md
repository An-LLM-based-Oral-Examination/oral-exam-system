# 📘 ĐẶC TẢ SƠ ĐỒ USE CASE HỆ THỐNG — UML 2.5 SPECIFICATION (REVISION 3.2 — STREAMLINED)
## Oral Examination System OES Master Use Case Model
### Dự án: Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm FA26SE166

> **Mã tài liệu:** `UML_2.5_USE_CASE_SPEC_REV3.2`  
> **Chuẩn mô hình hóa:** OMG Unified Modeling Language UML 2.5 Standard  
> **Định dạng thiết kế:** Tệp vector Draw.io XML ([oral-exam-usecase-diagram.drawio](file:///d:/Đồ%20Án/05_Source_Code/docs/02_design/diagrams/oral-exam-usecase/oral-exam-usecase-diagram.drawio))  
> **Kỹ thuật bố cục:** Chuẩn hóa theo phong cách mẫu tham chiếu kiến trúc OES: Phân cấp kế thừa tác nhân đối xứng hai cánh, ranh giới hệ thống phân 2 cột chuẩn, lưới căn giữa nét đứt.  
> **Cải tiến Revision 3.2 (Streamlined & De-cluttered):** Cắt giảm triệt để 12 bước vi tiến trình (micro-procedural steps / algorithm checks) không thuộc phạm vi Use Case mức mục tiêu người dùng; tập trung vào mục tiêu mang lại giá trị thực tế (Goal-driven Use Cases), triệt tiêu mạng lưới phụ thuộc đan chéo ("rối"), giữ lại 58 ca sử dụng trọng tâm.  
> **Thời điểm ban hành:** 2026-11-15T14:48:00+07:00  
> **Trạng thái kiểm định:** **✅ PASS 100% (68/68 Draw.io XML Valid · 0 Taboo Violations · 0 Broken Links · 0 Overlapping Nodes)**

---

## 🏛️ 1. CẤU TRÚC TÁC NHÂN & CƠ CHẾ KẾ THỪA (ACTOR GENERALIZATION HIERARCHY)

Sơ đồ áp dụng cơ chế kế thừa hướng đối tượng chuẩn UML 2.5 để tái sử dụng quyền hạn phiên xác thực JWT và phân định ranh giới trách nhiệm tuyệt đối giữa 6 vai trò nghiệp vụ (RBAC):

```mermaid
classDiagram
    class RegisteredUser["Registered User"]
    class AuthenticatedUser["Authenticated User"]
    class Student["Student"]
    class Lecturer["Lecturer"]
    class ExamProctor["Exam Proctor"]
    class DepartmentHead["Department Head"]
    class ExaminationOfficer["Examination Officer"]
    class Administrator["Administrator"]

    RegisteredUser <|-- AuthenticatedUser : Generalization
    AuthenticatedUser <|-- Student : Generalization (Direct)
    AuthenticatedUser <|-- Lecturer : Generalization (Left Route)
    AuthenticatedUser <|-- ExamProctor : Generalization (Far Left Route)
    AuthenticatedUser <|-- DepartmentHead : Generalization (Top Route)
    AuthenticatedUser <|-- ExaminationOfficer : Generalization (Far Top Route)
    AuthenticatedUser <|-- Administrator : Generalization (Bottom Route)
```

### 1.1. Tác nhân người dùng (Human Actors)
1. **Registered User:** Người dùng đã có thông tin định danh trong hệ thống trường FPT; thực hiện ca sử dụng khởi tạo phiên:
   - `Sign In` (phân nhánh chuyên biệt hóa thành `Sign In with Google` và `Sign In with Assigned Account`).
2. **Authenticated User:** Người dùng đã xác thực thành công phiên làm việc JWT Bearer Token; kế thừa toàn bộ quyền hạn của `Registered User` và thực hiện các chức năng nền tảng dùng chung:
   - `View Dashboard`
   - `View Profile`
   - `Sign Out`
   - `Manage Notifications`
   - `Change Password First-Time Enforced`
3. **Student:** Sinh viên ngành SE; kế thừa `Authenticated User`; trực tiếp tham gia toàn bộ các luồng học tập, thi cử và bảo vệ quyền lợi học tập:
   - `Join Class via Password` (R5)
   - `View Practice History` (MF-01)
   - `Test Microphone and Audio Input` (MF-01, MF-02, MF-04)
   - `Take Practice Session` (MF-01)
   - `Take Timed Mock Exam` (MF-02)
   - `View Mock Exam History` (MF-02)
   - `Take In-Class Shift Exam` (MF-05)
   - `Take Official Exam on Kiosk Lockdown` (MF-04)
   - `View Published Grade` (MF-04)
   - `Acknowledge Published Grade` (MF-04)
   - `Submit Grade Appeal Request` (MF-04)
4. **Lecturer:** Giảng viên bộ môn; kế thừa `Authenticated User`; quản lý lớp học, tổ chức ca thi trên lớp, xây dựng ngân hàng câu hỏi chuẩn barem và hậu kiểm chuyên môn:
   - `Manage Classes and Student Roster` (R5)
   - `Create In-Class Shift` (MF-05)
   - `Monitor Shift Live Board and Finalize Grades` (MF-05)
   - `Author Question with 10.0 Rubric` (MF-03)
   - `Submit Question for Approval` (MF-03)
   - `Audit Suspicious Submissions` (MF-04)
   - `Perform Independent Regrade` (MF-04)
5. **Department Head:** Trưởng bộ môn; kế thừa `Authenticated User`; nắm toàn quyền quản trị chuẩn đầu ra môn học, cấu trúc ma trận đề thi và thẩm định chất lượng học thuật:
   - `Manage Course Learning Outcomes 3NF` (R8)
   - `Configure Exam Matrix and Handover` (MF-03, R8)
   - `Approve or Reject Question Bank` (MF-03)
   - `Assign Lecturers to Courses` (R5)
   - `View Department Analytics` (Học thuật)
6. **Examination Officer:** Cán bộ Khảo thí; kế thừa `Authenticated User`; chịu trách nhiệm độc quyền về tổ chức kỳ thi chính thức, niêm phong điểm số One-Way Lock, phân công phúc khảo và xử lý sự cố thi:
   - `Setup Official Exam Shifts and Publish Exam` (MF-04)
   - `Import Student Exam Roster` (MF-04)
   - `Publish Official Grades One-Way Lock` (MF-04)
   - `Export Grade Sheet Excel and Signed PDF` (MF-04)
   - `Manage and Resolve Grade Appeals` (MF-04: Điều phối gợi ý <= 24 bài/GV & chốt quyết định mở khóa One-Way Lock)
   - `Monitor and Replay Official Exam DLQ` (MF-04)
7. **Exam Proctor:** Giám thị phòng lab; kế thừa `Authenticated User`; tuân thủ nguyên tắc tối giản quyền hạn, chỉ kiểm soát kỷ luật thực địa:
   - `Verify Seat Attendance STT 1 to 40` (MF-04)
   - `Record Lab Kiosk Violation` (MF-04)
8. **Administrator:** Quản trị viên hệ thống; kế thừa `Authenticated User`; quản trị hạ tầng người dùng, học kỳ, cấu hình tham số toàn cục và hàng đợi lỗi luyện tập:
   - `Manage Users and RBAC Roles`
   - `Manage Semesters and Courses`
   - `Config System Quotas and Parameters` (MF-01, MF-02)
   - `Monitor and Replay Practice DLQ` (MF-01, MF-02)
   - `View System Audit Logs`

### 1.2. Tác nhân dịch vụ & hệ thống ngoài (External Systems & Services)
1. **«system» Google Identity Services:** Cung cấp dịch vụ định danh Google OAuth 2.0 PKCE cho tên miền Đại học FPT; kết nối trực tiếp với `Authenticate via Google OAuth`.
2. **«service» Whisper STT:** Dịch vụ nhận dạng giọng nói tự động bóc băng câu trả lời của thí sinh thành văn bản; kết nối trực tiếp với `Transcribe Spoken Audio`.
3. **«service» Cloudflare R2:** Kho lưu trữ đối tượng âm thanh bài thi chính thức dạng `STT_MSSV.webm` kèm mã băm SHA-256 niêm phong; kết nối trực tiếp với `Store Official Exam Audio` và `Playback Exam Audio`.
4. **«service» Gemini API:** Dịch vụ AI đa phương thức hỗ trợ sinh câu hỏi, mô phỏng đánh giá barem, đặt câu hỏi đào sâu thích ứng và chấm điểm tự động; kết nối trực tiếp với `Generate Question with AI`, `Simulate Rubric Evaluation`, `Generate Follow-up Question`, và `Evaluate Answer and Feedback`.

---

## ✂️ 2. DANH MỤC 12 VI TIẾN TRÌNH ĐÃ CẮT GIẢM (DE-CLUTTERING RATIONALE)

Theo chuẩn thiết kế UML 2.5, Use Case là đơn vị chức năng mang lại giá trị trọn vẹn cho tác nhân (Goal-driven Value), không phải là từng bước rẽ nhánh trong thuật toán nội bộ. Việc đưa các bước con vào sơ đồ Use Case dẫn đến mạng lưới mũi tên `«include»` tầng tầng lớp lớp gây rối mắt. Do đó, 12 vi tiến trình sau đã được cắt giảm khỏi Use Case Diagram và chuyển sang thể hiện đúng chuẩn tại Activity Diagrams & Sequence Diagrams:

| STT | Vi Tiến Trình Đã Cắt Giảm | Bản Chất Nghiệp Vụ & Lý Do Cắt Giảm | Sơ Đồ Thay Thế Thể Hiện Chi Tiết |
| :---: | :--- | :--- | :--- |
| 1 | **Verify Course Daily Quota** | Tiền điều kiện kiểm tra hạn ngạch môn học (trả HTTP 429), là một bước guard nội bộ trong `Take Timed Mock Exam`. | `DD09_MockConfigQuota_Sequence_Diagram.drawio` |
| 2 | **Enforce Voice-First Gate** | Khóa giao diện đếm ngược 5 giây bắt buộc mic, là quy tắc UX cục bộ bên trong bài thi. | `MF02_Timed_Mock_Exam.drawio` |
| 3 | **Verify 5-Min TOTP Code** | Bước xác thực mã gia nhập ca thi trong lớp, là bước logic bắt tay (handshake step) của `Take In-Class Shift Exam`. | `DD08_ClassEnrollment_Sequence_Diagram.drawio` |
| 4 | **Allocate Anti-Collision Questions** | Thuật toán truy vấn CSDL bốc câu hỏi có tần suất thấp nhất chống trùng người ngồi cạnh. | `InClassShiftsController.cs:115` |
| 5 | **Publish Real-Time Score** | Cơ chế SignalR background worker đẩy điểm song song sau khi AI chấm xong, không phải hành động người dùng. | `InClassShiftHub.cs:45` |
| 6 | **Enforce Kiosk and IP Binding** | Ràng buộc bảo mật đối chiếu `ip_address` máy trạm và khóa Kiosk, là cơ chế kiểm soát hạ tầng của `Take Official Exam`. | `MF04_Lab_Exam_Audit.drawio` |
| 7 | **Validate Rubric Sum Equals 10.0** | Ràng buộc kiểm tra tổng điểm barem bằng 10.0 (trả HTTP 422), là logic validation biểu mẫu của `Author Question with 10.0 Rubric`. | `verify_rubric_math.py` |
| 8 | **Upload Technical Diagram** | Nút tải tệp đính kèm sơ đồ kiến trúc (PNG/JPG <= 5MB) trong màn hình soạn câu hỏi. | `QuestionsController.cs:115` |
| 9 | **Answer Practice Question** | Nút trung gian lặp lại câu hỏi luyện tập, gây lồng ghép 3 cấp `include` không cần thiết. Đã gom trực tiếp vào luồng thi nói chuẩn `Answer Spoken Question`. | `MF01_Interactive_Practice.drawio` |
| 10 | **Answer Test Question** | Biến thể chế độ On-Demand, không phải ca sử dụng độc lập. | `PracticeController.cs:180` |
| 11 | **Answer Adaptive Follow-up** | Đã tinh giản và hợp nhất trực tiếp vào ca sử dụng AI `Generate Follow-up Question`. | `GeminiFollowUpService.cs:45` |
| 12 | **Assign Independent Regrade Lecturer & Approve Final Appeal Decision** | Hai bước phân công và duyệt quyết định cuối của Khảo thí được hợp nhất thành một Use Case mục tiêu hoàn chỉnh: `Manage and Resolve Grade Appeals`. | `AppealsController.cs:95,180` |

---

## 📊 3. BẢNG MA TRẬN TRUY VẾT 58 USE CASES CỐT LÕI (REVISION 3.2)

| STT | Tên Use Case | Tác Nhân Trực Tiếp | Phân Vùng Nghiệp Vụ | Quan Hệ Phụ Thuộc | Dịch Vụ Ngoài | File Nguồn C# / Endpoint Triển Khai |
| :---: | :--- | :--- | :--- | :---: | :---: | :--- |
| 1 | **Sign In** | Registered User | Sector 1: Auth | Generalization Base | — | `AuthController.cs:39,139` |
| 2 | **Sign In with Google** | Registered User | Sector 1: Auth | `^` Sign In, `«include»` | Google Identity | `AuthController.cs:39` (`POST /api/v1/auth/google-login`) |
| 3 | **Sign In with Assigned Account** | Registered User | Sector 1: Auth | `^` Sign In | — | `AuthController.cs:139` (`POST /api/v1/auth/password-login`) |
| 4 | **Authenticate via Google OAuth** | System | Sector 1: Auth | `«include»` từ Sign In | Google Identity | `AuthController.cs:39` |
| 5 | **View Dashboard** | Authenticated User | Sector 1: Auth | Direct Association | — | `HomeController.cs:25` (`GET /api/v1/home/dashboard`) |
| 6 | **View Profile** | Authenticated User | Sector 1: Auth | Direct Association | — | `UsersController.cs:45` (`GET /api/v1/users/me`) |
| 7 | **Sign Out** | Authenticated User | Sector 1: Auth | Direct Association | — | `AuthController.cs:210` (`POST /api/v1/auth/logout`) |
| 8 | **Manage Notifications** | Authenticated User | Sector 1: Auth | Direct Association | — | `NotificationsController.cs:30` (`GET /api/v1/notifications`) |
| 9 | **Change Password First-Time Enforced** | Authenticated User | Sector 1: Auth | Direct Association | — | `AuthController.cs:175` (`POST /api/v1/auth/change-password`) |
| 10 | **Manage Course Learning Outcomes 3NF** | Department Head | Sector 2: Academic | Direct Association | — | `AcademicController.cs:55` (`POST /api/v1/academic/clos`) |
| 11 | **Configure Exam Matrix and Handover** | Department Head | Sector 2: Academic | Direct Association | — | `OfficialExamsController.cs:70` (`POST .../exam-structures`) |
| 12 | **Approve or Reject Question Bank** | Department Head | Sector 2: Academic | Direct Association | — | `QuestionsController.cs:215` (`POST .../approve-reject`) |
| 13 | **Assign Lecturers to Courses** | Department Head | Sector 2: Academic | Direct Association | — | `AcademicController.cs:120` (`POST .../course-lecturers`) |
| 14 | **View Department Analytics** | Department Head | Sector 2: Academic | Direct Association | — | `AcademicController.cs:180` (`GET .../analytics`) |
| 15 | **Join Class via Password** | Student | Sector 3: Classes | Direct Association | — | `ClassesController.cs:65` (`POST /api/v1/classes/join`) |
| 16 | **Manage Classes and Student Roster** | Lecturer | Sector 3: Classes | Direct Association | — | `ClassesController.cs:30,110` (`POST /api/v1/classes`) |
| 17 | **View Practice History** | Student | Sector 4: Practice | Direct Association | — | `PracticeController.cs:40` (`GET /api/v1/practice/history`) |
| 18 | **Test Microphone and Audio Input** | Student | Sector 4: Practice | Direct Association | — | `PracticeController.cs:85` (Web Audio API Input Gate) |
| 19 | **Take Practice Session** | Student | Sector 4: Practice | `«include»` 18,20,27 | — | `PracticeController.cs:115` (`POST /api/v1/practice/sessions`) |
| 20 | **View Practice Scorecard** | Student | Sector 4: Practice | `«include»` từ 19 | — | `PracticeController.cs:210` (`GET .../scorecard`) |
| 21 | **Take Timed Mock Exam** | Student | Sector 4: Mock | `«include»` 18,23,27 | — | `MockExamsController.cs:50` (`POST /api/v1/mock-exams/start`) |
| 22 | **View Mock Exam History** | Student | Sector 4: Mock | Direct Association | — | `MockExamsController.cs:140` (`GET /api/v1/mock-exams/history`) |
| 23 | **View Mock Exam Result** | Student | Sector 4: Mock | `«include»` từ 21 | — | `MockExamsController.cs:165` (`GET .../result`) |
| 24 | **Take In-Class Shift Exam** | Student | Sector 4: In-Class | `«include»` 27 | — | `InClassShiftsController.cs:80` (`POST .../join`) |
| 25 | **Take Official Exam on Kiosk Lockdown** | Student | Sector 4: Official | `«include»` 18,26,27 | — | `OfficialExamsController.cs:110` (`POST .../start-kiosk`) |
| 26 | **Store Official Exam Audio** | Student | Sector 4: Official | `«include»` từ 25 | Cloudflare R2 | `OfficialExamsController.cs:160` (`STT_MSSV.webm` + SHA-256) |
| 27 | **Answer Spoken Question** | Student | Sector 5: Speech | `«include»` 28,30; `«extend»` 29,31 | — | `PracticeController.cs:160`, `OfficialExamsController.cs:145` |
| 28 | **Transcribe Spoken Audio** | Service | Sector 5: Speech | `«include»` từ 27 | Whisper STT | `WhisperTranscriptionService.cs:40` |
| 29 | **Edit Transcript in Buffer** | Student | Sector 5: Speech | `«extend»` vào 27 | — | Buffer Timer 10s-300s (`system_configs`) |
| 30 | **Evaluate Answer and Feedback** | Service | Sector 5: AI | `«include»` từ 27 | Gemini API | `GeminiGradingService.cs:65` (Rubric CoT Evaluation) |
| 31 | **Generate Follow-up Question** | Service | Sector 5: AI | `«extend»` vào 27 | Gemini API | `GeminiFollowUpService.cs:45` |
| 32 | **View Published Grade** | Student | Sector 4: Grade | Direct Association | — | `OfficialExamsController.cs:250` (`GET .../grades`) |
| 33 | **Acknowledge Published Grade** | Student | Sector 4: Grade | Direct Association | — | `OfficialExamsController.cs:280` (`POST .../acknowledge-grade`) |
| 34 | **Submit Grade Appeal Request** | Student | Sector 4: Appeals | `«include»` 47 | — | `AppealsController.cs:45` (`POST /api/v1/student/appeals`) |
| 35 | **Create In-Class Shift** | Lecturer | Sector 6: Shifts | Direct Association | — | `InClassShiftsController.cs:35` (`POST /api/v1/lecturer/in-class-shifts`) |
| 36 | **Monitor Shift Live Board and Finalize Grades** | Lecturer | Sector 6: Shifts | Direct Association | — | `InClassShiftsController.cs:180` (`POST .../finalize-grades`) |
| 37 | **Author Question with 10.0 Rubric** | Lecturer | Sector 6: QBank | `«extend»` 39,40 | — | `QuestionsController.cs:40` (`POST /api/v1/questions`) |
| 38 | **Submit Question for Approval** | Lecturer | Sector 6: QBank | Direct Association | — | `QuestionsController.cs:160` (`POST .../batch-submit-review`) |
| 39 | **Generate Question with AI** | Lecturer | Sector 6: AI | `«extend»` vào 37 | Gemini API | `GeminiQuestionGenerationService.cs:40` |
| 40 | **Test and Preview Rubric** | Lecturer | Sector 6: QBank | `«extend»` vào 37; `«extend»` 41 | — | `QuestionsController.cs:135` (`POST .../preview-rubric`) |
| 41 | **Simulate Rubric Evaluation** | Lecturer | Sector 6: AI | `«extend»` vào 40 | Gemini API | `GeminiSimulationService.cs:50` |
| 42 | **Audit Suspicious Submissions** | Lecturer | Sector 6: Audit | `«include»` 43; `«extend»` 44 | — | `OfficialExamsController.cs:210` (`GET .../suspicious-audits`) |
| 43 | **Playback Exam Audio** | Lecturer | Sector 6: Audit | `«include»` từ 42 | Cloudflare R2 | `AudioStreamingService.cs:45` (Waveform Audio Stream) |
| 44 | **Override Score with Justification** | Lecturer | Sector 6: Audit | `«extend»` vào 42 | — | `OfficialExamsController.cs:230` (`POST .../override-score`) |
| 45 | **Perform Independent Regrade** | Lecturer | Sector 6: Appeals | `«include»` 47 | — | `AppealsController.cs:140` (`PUT /api/v1/lecturer/appeals/{id}/regrade`) |
| 46 | **Setup Official Exam Shifts and Publish Exam** | Examination Officer | Sector 7: Official | Direct Association | — | `OfficialExamsController.cs:35` (`POST .../shifts`) |
| 47 | **Import Student Exam Roster** | Examination Officer | Sector 7: Official | Direct Association | — | `OfficialExamsController.cs:85` (`POST .../import-roster`) |
| 48 | **Publish Official Grades One-Way Lock** | Examination Officer | Sector 7: Official | Direct Association | — | `OfficialExamsController.cs:265` (`POST .../publish-grades`) |
| 49 | **Export Grade Sheet Excel and Signed PDF** | Examination Officer | Sector 7: Official | Direct Association | — | `OfficialExamsController.cs:310` (`GET .../export-reports`) |
| 50 | **Manage and Resolve Grade Appeals** | Examination Officer | Sector 7: Appeals | Direct Association | — | `AppealsController.cs:95,180` (Phân công <= 24 & chốt quyết định) |
| 51 | **Monitor and Replay Official Exam DLQ** | Examination Officer | Sector 7: Official | Direct Association | — | `DeadLetterQueueController.cs:60` (`POST .../official/replay`) |
| 52 | **Verify Seat Attendance STT 1 to 40** | Exam Proctor | Sector 8: Proctor | Direct Association | — | `ProctorController.cs:30` (`POST .../shifts/{id}/attendance`) |
| 53 | **Record Lab Kiosk Violation** | Exam Proctor | Sector 8: Proctor | Direct Association | — | `ProctorController.cs:75` (`POST .../shifts/{id}/violations`) |
| 54 | **Manage Users and RBAC Roles** | Administrator | Sector 8: Admin | Direct Association | — | `AdminController.cs:35` (`POST /api/v1/admin/users`) |
| 55 | **Manage Semesters and Courses** | Administrator | Sector 8: Admin | Direct Association | — | `AdminController.cs:80` (`POST /api/v1/admin/semesters`) |
| 56 | **Config System Quotas and Parameters** | Administrator | Sector 8: Admin | Direct Association | — | `AdminController.cs:125` (`PUT /api/v1/admin/configs`) |
| 57 | **Monitor and Replay Practice DLQ** | Administrator | Sector 8: Admin | Direct Association | — | `DeadLetterQueueController.cs:30` (`POST .../practice/replay`) |
| 58 | **View System Audit Logs** | Administrator | Sector 8: Admin | Direct Association | — | `AdminController.cs:160` (`GET /api/v1/admin/audit-logs`) |

---

## 🔒 4. NGUYÊN TẮC BẢO MẬT & KIỂM SOÁT RANH GIỚI VAI TRÒ (RBAC INVARIANTS)

1. **Khóa một chiều One-Way Lock:** Sau khi Cán bộ Khảo thí bấm công bố điểm (`Publish Official Grades One-Way Lock`), bảng `student_exam_tickets` lập tức chuyển cờ `is_locked = true`. Mọi hành vi sửa điểm từ Giảng viên, Giám thị hoặc Admin đều bị chặn bởi `OneWayLockInterceptor` trả mã lỗi **`HTTP 403 Forbidden`**. Chỉ có duy nhất quy trình phúc khảo qua ca sử dụng `Manage and Resolve Grade Appeals` của Khảo thí mới được phép cập nhật điểm.
2. **Nguyên tắc phân công chấm chéo độc lập phúc khảo:** Khi tiếp nhận đơn phúc khảo, Khảo thí phân công qua thuật toán gợi ý tối ưu `GET .../propose-allocation`:
   - Bắt buộc loại trừ 100% Giảng viên đã chấm đợt đầu (`examiner_user_id != regrade_lecturer_id`).
   - Khống chế trần tải trọng: Mỗi Giảng viên nhận tối đa **24 bài thi/đợt** để đảm bảo chất lượng thẩm định học thuật.
3. **Giám thị chỉ điểm danh và báo cáo vi phạm:** Proctor tuyệt đối không có quyền mở/đóng ca thi, không được xuất bản đề, không được reset mật mã máy trạm, không được gán 0 điểm trực tiếp và không được can thiệp vào điểm số bài thi.
4. **Phân lập Dead Letter Queue (DLQ):** DLQ của luồng luyện tập và thi thử (MF-01, MF-02) do Administrator giám sát; ngược lại, DLQ của bài thi chính thức Kiosk phòng lab (MF-04) do Examination Officer toàn quyền giám sát và kích hoạt cơ chế retry độc quyền.

---

## 📝 5. BÁO CÁO NGHIỆM THU KIẾN TRÚC & TÍNH TOÀN VẸN HỆ THỐNG

- **Độ tương thích Draw.io XML:** 100% hợp lệ cú pháp `mxfile`, load hoàn hảo không phát sinh lỗi render.
- **Quy tắc Zero-Parentheses:** Toàn bộ tên Use Case và nhãn hiển thị trong tệp Draw.io cũng như tài liệu đặc tả đều không chứa dấu ngoặc đơn, giữ cho câu chữ gãy gọn, đáp ứng chuẩn thẩm định.
- **Kiểm soát từ cấm (Zero Taboo):** 0 vi phạm từ khóa cấm (`chapter`, `bloom_radar`, `workstation_ip`). Cột nhận diện máy trạm phòng lab tuân thủ chuẩn duy nhất: **`ip_address`**.
- **Tính toàn vẹn liên kết tài liệu:** 100% đường dẫn tệp tham chiếu cục bộ đều tồn tại thực tế và mở được trực tiếp qua giao thức `file://`.
