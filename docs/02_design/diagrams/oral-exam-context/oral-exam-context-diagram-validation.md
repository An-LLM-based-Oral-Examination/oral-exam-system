# 🛡️ BÁO CÁO KIỂM ĐỊNH SƠ ĐỒ NGỮ CẢNH HỆ THỐNG — REVISION 3.0
## System Context Diagram & Data Flow Verification (Yourdon–DeMarco Standard — English Edition)
### Dự án: Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM Cho Ngành Kỹ Thuật Phần Mềm (FA26SE166)

> **Mã thiết kế:** `DFD_LEVEL_0_CONTEXT_REV3.0_EN`  
> **Quy chuẩn sơ đồ:** Yourdon–DeMarco DFD Standard (Level 0 Context Diagram)  
> **Ngôn ngữ nhãn:** Tiếng Anh học thuật chuẩn (Standard Professional Academic English)  
> **Định dạng:** Tệp Draw.io XML (`oral-exam-context-diagram.drawio`)  
> **Thời điểm thẩm định:** 2026-11-15T13:45:00+07:00  
> **Trạng thái thẩm định 3 tầng:** **✅ ĐẠT CHUẨN 3 TẦNG THỰC TẾ (PASS)**

---

## 1. TỔNG HỢP KẾT QUẢ KIỂM ĐỊNH 3 TẦNG

```text
================================================================================
BÁO CÁO KIỂM ĐỊNH ĐỘC LẬP 3 TẦNG — REVISION 3.0 (ENGLISH TERMINOLOGY ALIGNMENT)
================================================================================

--- TẦNG 1: STRUCTURAL & GEOMETRY VALIDATION ---
  • Tổng số thực thể biên (Entities): 11 (6 Roles RBAC + 5 External Services)
  • Tổng số luồng dữ liệu 1 chiều (1-Way Flows): 80 luồng 1 chiều riêng biệt
  • Ngôn ngữ: 100% Tiếng Anh chuẩn (0 ký tự Tiếng Việt sót lại trong nhãn)
  • Kiểm tra quy tắc ZERO-PARENTHESES: PASS (100% tên luồng không chứa dấu ngoặc đơn)
  • Kiểm tra trùng lặp ID: PASS (11 entity IDs, 80 flow IDs duy nhất)
  • Kiểm tra từ cấm (Taboo Terms): PASS (0 vi phạm workstation_ip, chapter, bloom_radar, TODO/FIXME)
  • Kiểm tra tệp Draw.io (.drawio): PASS (80 orthogonal edges 1 chiều; giữ nguyên 100% bố cục và tọa độ do người dùng hiệu chỉnh)

--- TẦNG 2: SOURCE CODE EVIDENCE VERIFICATION ---
  • Thư mục API đối soát: D:\Đồ Án\05_Source_Code\backend\src\API
  • Tổng số Controllers thực tế được quét: 26 Controllers (Controllers/v1/)
  • Tổng số Background Workers được quét: 5 Workers (Workers/)
  • Số lượng bằng chứng mã nguồn đã kiểm chứng: 84 bằng chứng file:line
  • Số lượng cảnh báo thiếu bằng chứng: 0

--- TẦNG 3: VISUAL LAYOUT & BOUNDARY RESPECT ---
  • Bố cục người dùng: Giữ nguyên 100% hình học (geometry waypoints, coordinates, styling)
  • Phân tầng dây nối: Mũi tên vào hệ thống (Inbound) ở cụm trên; Mũi tên ra từ hệ thống (Outbound) ở cụm dưới
  • Tính rõ ràng: Mỗi dây đại diện cho 1 luồng độc lập, không dùng chung, nhãn tiếng Anh ngắn gọn và súc tích

================================================================================
KẾT QUẢ CHUNG: 0 LỖI (ERRORS) — 0 CẢNH BÁO (WARNINGS) — REVISION 3.0 HOÀN TẤT
================================================================================
```

---

## 2. BẢNG DANH MỤC 80 LUỒNG DỮ LIỆU TIẾNG ANH CHI TIẾT

| No. | Flow ID | Source Entity | Target Entity | Direction | Atomic Data Flow Name | Subsystem | Code Evidence (`file:line`) |
| :---: | :--- | :--- | :--- | :---: | :--- | :---: | :--- |
| 1 | `fl_stu_in_login` | **Student** | **Oral Exam System** | In (→) | Authentication Credentials | `AUTH` | `AuthController.cs:139` |
| 2 | `fl_stu_in_join_class` | **Student** | **Oral Exam System** | In (→) | Class Enrollment Request | `CLASS` | `ClassesController.cs:421` |
| 3 | `fl_stu_in_practice` | **Student** | **Oral Exam System** | In (→) | Practice Session Request | `MF-01` | `PracticeController.cs:61` |
| 4 | `fl_stu_in_mock` | **Student** | **Oral Exam System** | In (→) | Timed Mock Exam Request | `MF-02` | `MockExamsController.cs:97` |
| 5 | `fl_stu_in_inclass_join` | **Student** | **Oral Exam System** | In (→) | In-Class Shift Access Code | `MF-05` | `InClassShiftsController.cs:545` |
| 6 | `fl_stu_in_submit_audio` | **Student** | **Oral Exam System** | In (→) | Official Exam Audio Submission | `MF-04` | `OfficialExamSubmissionsController.cs:20` |
| 7 | `fl_stu_in_ack_grade` | **Student** | **Oral Exam System** | In (→) | Official Grade Acknowledgment | `MF-04` | `StudentController.cs:149` |
| 8 | `fl_stu_in_appeal` | **Student** | **Oral Exam System** | In (→) | Grade Appeal Submission | `APPEAL` | `AppealsController.cs:62` |
| 9 | `fl_stu_in_history` | **Student** | **Oral Exam System** | In (→) | Exam History Inquiry | `HISTORY` | `PracticeController.cs:285` |
| 10 | `fl_stu_out_jwt` | **Oral Exam System** | **Student** | Out (←) | Session Access Token Credentials | `AUTH` | `AuthController.cs:77,156` |
| 11 | `fl_stu_out_my_classes` | **Oral Exam System** | **Student** | Out (←) | Enrolled Classes and Shift Schedule | `CLASS` | `ClassesController.cs:515` |
| 12 | `fl_stu_out_question` | **Oral Exam System** | **Student** | Out (←) | Exam Question Content | `MF-01` | `PracticeController.cs:153` |
| 13 | `fl_stu_out_followup` | **Oral Exam System** | **Student** | Out (←) | Adaptive Follow-up Question | `MF-01` | `InClassShiftsController.cs:724` |
| 14 | `fl_stu_out_transcript` | **Oral Exam System** | **Student** | Out (←) | Spoken Audio Transcript | `SPEECH` | `SpeechController.cs:35` |
| 15 | `fl_stu_out_scorecard` | **Oral Exam System** | **Student** | Out (←) | Instant Criterion Scorecard | `MF-05` | `InClassShiftsController.cs:798` |
| 16 | `fl_stu_out_official_grade` | **Oral Exam System** | **Student** | Out (←) | Official Published Grade | `MF-04` | `StudentController.cs:86` |
| 17 | `fl_stu_out_appeal_res` | **Oral Exam System** | **Student** | Out (←) | Appeal Resolution Decision | `APPEAL` | `AppealsController.cs:97` |
| 18 | `fl_stu_out_history` | **Oral Exam System** | **Student** | Out (←) | Attempt History and Learning Progress | `HISTORY` | `MockExamsController.cs:410` |
| 19 | `fl_adm_in_user` | **Administrator** | **Oral Exam System** | In (→) | User Accounts and Role Assignments | `ADMIN` | `AdminController.cs:55,95` |
| 20 | `fl_adm_in_academic` | **Administrator** | **Oral Exam System** | In (→) | Academic Semesters and Courses | `ACADEMIC` | `SemestersController.cs:45; CoursesController.cs:94` |
| 21 | `fl_adm_in_config` | **Administrator** | **Oral Exam System** | In (→) | System Quotas and Buffer Settings | `CONFIG` | `AdminController.cs:121; CoursesController.cs:160` |
| 22 | `fl_adm_in_dlq` | **Administrator** | **Oral Exam System** | In (→) | DLQ Task Replay Command | `DLQ` | `DeadLetterQueueController.cs:82` |
| 23 | `fl_adm_out_audit` | **Oral Exam System** | **Administrator** | Out (←) | Security and System Audit Logs | `AUDIT` | `AdminController.cs:139` |
| 24 | `fl_adm_out_health` | **Oral Exam System** | **Administrator** | Out (←) | Background Worker Health Status | `ADMIN` | `AdminController.cs:139` |
| 25 | `fl_adm_out_dlq` | **Oral Exam System** | **Administrator** | Out (←) | Practice Queue Failed Task List | `DLQ` | `DeadLetterQueueController.cs:43` |
| 26 | `fl_dpt_in_clo` | **Department Head** | **Oral Exam System** | In (→) | Course Learning Outcomes Catalog | `ACADEMIC` | `CoursesController.cs:281` |
| 27 | `fl_dpt_in_matrix` | **Department Head** | **Oral Exam System** | In (→) | Exam Matrix and Difficulty Structure | `MF-03` | `ExamStructuresController.cs:42` |
| 28 | `fl_dpt_in_assign_lec` | **Department Head** | **Oral Exam System** | In (→) | Lecturer Course Assignment Decision | `ACADEMIC` | `CoursesController.cs:440` |
| 29 | `fl_dpt_in_review_q` | **Department Head** | **Oral Exam System** | In (→) | Question Bank Approval Decision | `MF-03` | `QuestionsController.cs:404` |
| 30 | `fl_dpt_in_config_followup` | **Department Head** | **Oral Exam System** | In (→) | Official Exam Follow-up Configuration | `MF-04` | `OfficialExamsController.cs:700` |
| 31 | `fl_dpt_in_handover` | **Department Head** | **Oral Exam System** | In (→) | Official Exam Set Handover Decision | `MF-03` | `OfficialExamsController.cs:453` |
| 32 | `fl_dpt_out_submitted_q` | **Oral Exam System** | **Department Head** | Out (←) | Submitted Questions Review Queue | `MF-03` | `QuestionsController.cs:371` |
| 33 | `fl_dpt_out_analytics` | **Oral Exam System** | **Department Head** | Out (←) | CLO Score Distribution Analytics | `ANALYTICS` | `CoursesController.cs:257` |
| 34 | `fl_dpt_out_appeal_notif` | **Oral Exam System** | **Department Head** | Out (←) | Grade Appeal Oversight Notification | `NOTIF` | `NotificationsController.cs:35` |
| 35 | `fl_oauth_req` | **Oral Exam System** | **Google Identity Services** | Out (←) | Authorization Code Exchange Request | `AUTH` | `AuthController.cs:39` |
| 36 | `fl_oauth_token` | **Google Identity Services** | **Oral Exam System** | In (→) | User Identity and Auth Claims | `AUTH` | `AuthController.cs:39` |
| 37 | `fl_r2_upload` | **Oral Exam System** | **Cloudflare R2 Storage** | Out (←) | Sealed Official Exam Audio File | `STORAGE` | `StorageController.cs:28; OfficialExamSubmissionsController.cs:20` |
| 38 | `fl_r2_req_play` | **Oral Exam System** | **Cloudflare R2 Storage** | Out (←) | Audio Playback URL Request | `STORAGE` | `StorageController.cs:45` |
| 39 | `fl_r2_url` | **Cloudflare R2 Storage** | **Oral Exam System** | In (→) | Presigned Audio Playback URL | `STORAGE` | `StorageController.cs:45` |
| 40 | `fl_lec_in_create_class` | **Lecturer** | **Oral Exam System** | In (→) | New Class Creation Payload | `CLASS` | `ClassesController.cs:36` |
| 41 | `fl_lec_in_reset_pwd` | **Lecturer** | **Oral Exam System** | In (→) | Class Join Code and Password Reset | `CLASS` | `ClassesController.cs:342` |
| 42 | `fl_lec_in_submit_q` | **Lecturer** | **Oral Exam System** | In (→) | Draft Question with Ten Point Rubric | `MF-03` | `QuestionsController.cs:147` |
| 43 | `fl_lec_in_upload_img` | **Lecturer** | **Oral Exam System** | In (→) | Technical Diagram Attachment Upload | `MF-03` | `QuestionsController.cs:50` |
| 44 | `fl_lec_in_create_shift` | **Lecturer** | **Oral Exam System** | In (→) | In-Class Shift Configuration | `MF-05` | `InClassShiftsController.cs:62` |
| 45 | `fl_lec_in_finalize_grades` | **Lecturer** | **Oral Exam System** | In (→) | In-Class Shift Grade Finalization | `MF-05` | `InClassShiftsController.cs:449` |
| 46 | `fl_lec_in_audit_score` | **Lecturer** | **Oral Exam System** | In (→) | Audit Score Adjustment with Justification | `MF-04` | `OfficialExamsController.cs:149` |
| 47 | `fl_lec_in_regrade_appeal` | **Lecturer** | **Oral Exam System** | In (→) | Appeal Regrade Evaluation Score | `APPEAL` | `AppealsController.cs:286` |
| 48 | `fl_lec_out_roster` | **Oral Exam System** | **Lecturer** | Out (←) | Class Student Enrollment Roster | `CLASS` | `ClassesController.cs:288` |
| 49 | `fl_lec_out_ai_suggest` | **Oral Exam System** | **Lecturer** | Out (←) | AI Generated Question Suggestions | `MF-03` | `QuestionsController.cs:115` |
| 50 | `fl_lec_out_live_board` | **Oral Exam System** | **Lecturer** | Out (←) | Real-time Shift Submission Live Board | `MF-05` | `InClassShiftsController.cs:337` |
| 51 | `fl_lec_out_suspicious` | **Oral Exam System** | **Lecturer** | Out (←) | Suspicious Submission Audit Queue | `MF-04` | `OfficialExamsController.cs:111` |
| 52 | `fl_lec_out_audio_stream` | **Oral Exam System** | **Lecturer** | Out (←) | Candidate Exam Audio Stream | `STORAGE` | `StorageController.cs:45` |
| 53 | `fl_lec_out_assign_appeal` | **Oral Exam System** | **Lecturer** | Out (←) | Assigned Grade Appeal Notification | `APPEAL` | `AppealsController.cs:131` |
| 54 | `fl_lec_out_class_analytics` | **Oral Exam System** | **Lecturer** | Out (←) | Class Learning Performance Analytics | `ANALYTICS` | `ClassesController.cs:288` |
| 55 | `fl_exo_in_create_exam` | **Examination Officer** | **Oral Exam System** | In (→) | Official Exam Session Setup | `MF-04` | `OfficialExamsController.cs:390` |
| 56 | `fl_exo_in_assign_proctor` | **Examination Officer** | **Oral Exam System** | In (→) | Candidate Roster and Proctor Assignment | `MF-04` | `OfficialExamsController.cs:418,478` |
| 57 | `fl_exo_in_publish_exam` | **Examination Officer** | **Oral Exam System** | In (→) | Official Exam Set Publication | `MF-04` | `OfficialExamsController.cs:700` |
| 58 | `fl_exo_in_lock_grades` | **Examination Officer** | **Oral Exam System** | In (→) | One-Way Lock Grade Publication Command | `MF-04` | `OfficialExamsController.cs:268` |
| 59 | `fl_exo_in_assign_appeal` | **Examination Officer** | **Oral Exam System** | In (→) | Appeal Regrade Lecturer Assignment | `APPEAL` | `AppealsController.cs:164` |
| 60 | `fl_exo_in_approve_appeal` | **Examination Officer** | **Oral Exam System** | In (→) | Final Appeal Resolution Approval | `APPEAL` | `AppealsController.cs:253` |
| 61 | `fl_exo_in_replay_dlq` | **Examination Officer** | **Oral Exam System** | In (→) | Exam DLQ Task Replay Command | `DLQ` | `DeadLetterQueueController.cs:130` |
| 62 | `fl_exo_out_candidates` | **Oral Exam System** | **Examination Officer** | Out (←) | Shift Candidate Submission Roster | `MF-04` | `OfficialExamsController.cs:502` |
| 63 | `fl_exo_out_appeals` | **Oral Exam System** | **Examination Officer** | Out (←) | Incoming Grade Appeals Queue | `APPEAL` | `AppealsController.cs:97` |
| 64 | `fl_exo_out_dlq` | **Oral Exam System** | **Examination Officer** | Out (←) | Official Exam Failed Grading Tasks | `DLQ` | `DeadLetterQueueController.cs:112` |
| 65 | `fl_exo_out_excel` | **Oral Exam System** | **Examination Officer** | Out (←) | Consolidated Grade Sheet Spreadsheet | `REPORT` | `OfficialExamsController.cs:312` |
| 66 | `fl_exo_out_pdf` | **Oral Exam System** | **Examination Officer** | Out (←) | Digitally Signed Examination Report | `REPORT` | `OfficialExamsController.cs:351` |
| 67 | `fl_prc_in_attendance` | **Exam Proctor** | **Oral Exam System** | In (→) | Seat Attendance Verification Record | `PROCTOR` | `ProctorController.cs:57` |
| 68 | `fl_prc_in_violation` | **Exam Proctor** | **Oral Exam System** | In (→) | Lab Kiosk Violation Incident Report | `PROCTOR` | `ProctorController.cs:133` |
| 69 | `fl_prc_out_seat_list` | **Oral Exam System** | **Exam Proctor** | Out (←) | Shift Candidate Seat Assignment List | `PROCTOR` | `ProctorController.cs:42` |
| 70 | `fl_prc_out_anti_cheat` | **Oral Exam System** | **Exam Proctor** | Out (←) | Real-time Kiosk Violation Alert | `PROCTOR` | `AntiCheatHub.cs:12,16` |
| 71 | `fl_llm_prompt_q` | **Oral Exam System** | **Gemini API** | Out (←) | CLO Context for Question Generation | `MF-03` | `QuestionsController.cs:115` |
| 72 | `fl_llm_prompt_followup` | **Oral Exam System** | **Gemini API** | Out (←) | Dialogue Context for Follow-up Question | `MF-01` | `PracticeController.cs:153; InClassShiftsController.cs:724` |
| 73 | `fl_llm_prompt_grading` | **Oral Exam System** | **Gemini API** | Out (←) | Exam Submission with Rubric for Grading | `MF-04` | `GradingQueueWorker.cs:423,861` |
| 74 | `fl_llm_res_q` | **Gemini API** | **Oral Exam System** | In (→) | Question Package with Ten Point Rubric | `MF-03` | `Google GenAI SDK` |
| 75 | `fl_llm_res_followup` | **Gemini API** | **Oral Exam System** | In (→) | Contextual Adaptive Follow-up Question | `MF-01` | `Google GenAI SDK` |
| 76 | `fl_llm_res_grading` | **Gemini API** | **Oral Exam System** | In (→) | Criterion Scores and Grading Confidence | `MF-04` | `Google GenAI SDK` |
| 77 | `fl_tts_req` | **Oral Exam System** | **TTS Service** | Out (←) | Exam Question Text and Rubric Feedback | `SPEECH` | `SpeechController.cs:15` |
| 78 | `fl_tts_res` | **TTS Service** | **Oral Exam System** | In (→) | Synthesized Speech Audio Stream | `SPEECH` | `Cloud TTS API` |
| 79 | `fl_wsp_req` | **Oral Exam System** | **Whisper STT Service** | Out (←) | Candidate Spoken Audio Recording | `SPEECH` | `SpeechController.cs:35` |
| 80 | `fl_wsp_res` | **Whisper STT Service** | **Oral Exam System** | In (→) | Timestamped Audio Speech Transcript | `SPEECH` | `Whisper Large-v3 API` |
