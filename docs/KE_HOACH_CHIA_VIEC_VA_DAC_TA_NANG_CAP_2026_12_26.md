# Kế Hoạch Chia Việc, Toàn Bộ Bối Cảnh & Đặc Tả Kỹ Thuật Nâng Cấp Hệ Thống (26/12/2026)

> **Dự án:** Hệ Thống Luyện Thi & Đánh Giá Vấn Đáp Bằng LLM (SEP490 — FA26SE166, Đại học FPT TP.HCM)  
> **Ngày ban hành:** 26/12/2026 *(Cập nhật bổ sung gói vận hành thực tế Khảo thí `KT-01..KT-16`: 27/12/2026)* · **Ban hành bởi:** Nguyễn Quang Thành (Team Leader & Lead BE Architect)<br>
> **Đối tượng đọc bắt buộc:** Toàn bộ 4 thành viên (**Nguyễn Quang Thành**, **Nguyễn Trọng Tốt**, **Phạm Nguyễn Đăng Hải**, **Lê Vũ Hoàng**) cùng **AI Coding Agent** trên máy từng thành viên.  
> **Mốc hiện trạng `origin/develop` (đã merge & CI xanh):**
> - Repo Web & Backend (`oral-exam-system` / `05_Source_Code`): **`87c78b39` / `c2dcad82`** (sau PR #114–#123 và cập nhật danh sách đợt thi Khảo thí gộp 1 cấp `dab2f4b4`) — **`57` bảng 3NF** (`56 DbSet<>` + `RecordingTake`), **`30` active EF migrations**, **`37` v1 Controllers**, **`3` SignalR Hubs**, **`8` Background Workers**.
> - Repo Desktop Kiosk (`oral-exam-desktop-kiosk` — **Nguyễn Trọng Tốt phụ trách**): **`adfd08e`** (`v0.3.0`, sau PR #21).
> - **Tách bạch Hiện trạng vs Kế hoạch:** Toàn bộ 12 hạng mục sửa lỗi & khóa an toàn (**Đợt 1**: `P0-1..P2-1` + `P0-6`) và 9 hạng mục nâng cấp (**Đợt 2–4**: `CT-1..CT-9`, gồm Migration #31 mở rộng 3NF Kho Luyện tập và trọn gói **16 nghiệp vụ thực tế Cổng Khảo thí `KT-01..KT-16` hoàn toàn `0 Migration DB`**) dưới đây là **đặc tả thi công mới**, chưa áp dụng lên `origin/develop`.
> - **Tài liệu theo dõi chính thức trên Git:** [AGENTS.md](../AGENTS.md) · [backend/AGENTS.md](../backend/AGENTS.md) · [frontend/AGENTS.md](../frontend/AGENTS.md) · [backend/ENT_SE_DISTRIBUTION_PLAN.md](../backend/ENT_SE_DISTRIBUTION_PLAN.md) · [docs/Task QuangThanh.md](./Task%20QuangThanh.md).

---

## PHẦN 0 — LÀM MỚI NGỮ CẢNH AI AGENT (`CONTEXT RESET`) & PROMPT MẪU CHO 4 THÀNH VIÊN

### 0.1. Bảng Đối Chiếu Chuyển Đổi Ngữ Cảnh Cũ → Mới (`Context Supersession & Why We Switched`)

> **CHỈ THỊ BẮT BUỘC CHO AI AGENT ĐANG CÓ BỘ NHỚ / HỘI THOẠI CŨ:**  
> Nếu AI Agent của thành viên đang chạy tiếp trong một phiên chat cũ, hoặc có lưu `learned_patterns.md`, project memory, hay tài liệu trước ngày `26/12/2026` (`V3_RECOVERY_7_PHASES.md`, `EXAM_RECOVERY_V2_CONTRACT.md` mục trần `300s`, `sendtoTot.md`, `TEAM_AUDIT_AND_HANDOFF_2026_12_21.md`...) mâu thuẫn với bảng dưới đây, thì **tất cả các quy ước ở cột "Cũ" đã chính thức HẾT HIỆU LỰC (`SUPERSEDED`)**. Agent bắt buộc **cập nhật lại bộ nhớ/context theo cột "Chốt mới 26/12/2026"**, giải thích thống nhất theo đúng lý do chuyển đổi, và **tuyệt đối không trộn lẫn 2 cơ chế cũ–mới**.

| # | Ngữ cảnh / Quy ước CŨ trong Memory Agent (`HẾT HIỆU LỰC`) | Quyết định CHUẨN MỚI chốt `26/12/2026` (`BẮT BUỘC ÁP DỤNG`) | Lý do kỹ thuật & nghiệp vụ TẠI SAO chuyển đổi (và thời điểm áp dụng) |
| :---: | :--- | :--- | :--- |
| 1 | **Khôi phục ca thi `MF-04`:** Lịch sử `Không trần (PR #109)` → `Trần 600s (PR #114)` → `Trần 300s cộng vào mốc hạn cũ vượt Shift.EndTime (PR #121 / V3_RECOVERY_7_PHASES.md)` | **Chuyển sang "Đóng băng số giây còn lại ngay trong lòng Ca thi cố định `Shift.EndTime`"** (ca luôn có đệm `15–30p` + `2p` gửi file riêng; đóng băng khi `SYSTEM` hoặc EO tích xác nhận sự cố phòng thi kèm lý do audit; `PERSONAL` vẫn trôi giờ thực) | Mô hình cũ cộng giây bù vào hạn cũ vượt `Shift.EndTime` gây 5 lỗi lớn: chờ duyệt > 5p chết oan Phần 1 & cụt Phần 2; sập server/DB/R2 thật mất dấu lỗi (`0s`); 1 request lẻ hồi phục trước `FORWARD` xóa bằng chứng (`0s`); rớt Wi-Fi phòng Lab bị ép `0s`; 2 ca cách 15p chuẩn bị trừ 17p còn `0s`. *(Chỉ áp dụng ở **Đợt 4 `CT-6`**; Đợt 1–3 giữ nguyên `SessionRecovery.cs` để không gây xung đột sớm).* |
| 2 | **Số lượt ghi âm `AI_ROLEPLAY`:** Lịch sử `PR #112 mở 0..2` → `PR #118 ép cứng = 0` → `PR #121 (88985726)` mở lại `0..2` theo từng lượt | **GIỮ NGUYÊN cơ chế PR #121 cho phép TBM cấu hình `MaxReRecordings 0..2` theo từng lượt** (**cấm** quay lại ép `= 0` của PR #118), chỉ sửa 2 lỗi phụ `#7` & `#8` | Tránh sinh viên rớt mạng hoặc vấp lỗi mic giữa lượt nói mất trắng câu đối đáp; đồng thời ở Đợt 4 vá `#7` (hết giờ ở màn chọn lượt phải tự chốt nộp bản thu hoàn chỉnh gần nhất thay vì `evidenceOnly` gây `0đ`) và `#8` (không ép tắt sửa transcript 35% + đồng bộ `RecordingPolicy.CanReplace`). |
| 3 | **Nhảy sang Task khác lúc chờ AI Roleplay phản hồi** *(mục dự kiến trong `V3_RECOVERY_7_PHASES.md`)* | **Hủy bỏ / Hoãn hoàn toàn** — giữ thí sinh chờ AI phản hồi dứt điểm tại câu hội thoại | Chuyển Task giữa chừng khi AI đang trả lời + trừ chéo thời gian đồng hồ Task khác gây race condition mic thu âm & lệch đồng hồ rất rủi ro sát ngày nghiệm thu; chờ vài giây tại câu đối đáp tự nhiên như thi vấn đáp thật. |
| 4 | **Bộ đề mẫu (`IsSampleSet = true`)** trong Blueprint & Seeder | **Gỡ bỏ theo Mức 2 ngay ở Đợt 1 (`P0-4`):** xóa khỏi code, UI và Seeder; bỏ `!IsSampleSet` trong `IsReferencedAsync`; giữ cột DB `is_sample_set = false` ngủ yên | Nghiệp vụ không cần ép TBM tạo Đề mẫu, và chính 2 dòng loại trừ `!IsSampleSet` trong `IsReferencedAsync` gây crash PostgreSQL FK `23503` (`HTTP 500`) khi lưu chỉnh sửa Khung đề. Giữ cột ngủ yên để Đợt 1 tuyệt đối `0 Migration`. |
| 5 | **Khóa cứng sau bàn giao lần đầu** (`HandedOverAt != null` chặn tăng `RequiredSetCount` & chặn bàn giao thêm) | **Mở bàn giao nối tiếp (`Incremental Handover` — `P0-2` Đợt 1)** cho phép tăng `RequiredSetCount` và giao bổ sung phần thiếu `remainingNeeded > 0` | Khi EO nhập thêm thí sinh muộn hoặc tách ca thi (`SPLIT_TO_NEW_SHIFT`), khóa cứng cũ làm bế tắc buộc phải hủy vé phòng đã sắp xếp. Mở bàn giao nối tiếp vẫn giữ nguyên toàn bộ bộ đề & vé các phòng trước. |
| 6 | **Kho Luyện tập `practice_questions` phẳng** chỉ theo `CLO + Độ khó` cho tất cả các môn | **Giữ nguyên 100% cho môn `SE`; mở rộng 3NF (`Migration #31` Đợt 2 `CT-1`) cho môn Tiếng Anh (`ENT / PEN`) gồm `Part 1–2–3`, khóa cứng 3 loại `Part 4` khỏi `MF-01/02/05`** | Trước đây SV Tiếng Anh luyện tập/thi thử không giống đề thi thật 4 Phần nên mất ý nghĩa ôn thi. Tách mở `Part 1–2–3` cho Web và giữ riêng 3 dạng `Part 4` cho Kiosk `MF-04` giúp luyện tập bám sát kỳ thi mà không lộ đề/nặng tải Web. |
| 7 | **Sinh câu hỏi AI tự viết chay từ Chủ đề** | **Chuyển sang "Đưa học liệu gốc lên trước" (`CT-2` Đợt 2):** bài Nghe bắt buộc upload `.mp3/.wav` thật → gọi `transcribe-stimulus-audio` → GV rà transcript → AI mới sinh câu hỏi con + Rubric 10.0 | LLM không tự tạo được file âm thanh thật cho bài Nghe và tự bịa đoạn văn dễ lệch giáo trình. Bám học liệu gốc giúp 100% câu hỏi con & đáp án khớp băng nghe/bài đọc thật của Giảng viên. |
| 8 | **Chấm nói trên Web `MF-01/02/05`** (rủi ro gọi Azure Speech PA1 hoặc ép 100% thu âm ở Điền khuyết) | **Cấm tuyệt đối gọi Azure Speech PA1 trên Web `MF-01/02/05`**, giữ `Zero-R2` bài làm SV; riêng **Điền khuyết `MF-01` mở cả Gõ chữ (`TEXT`) và Mic (`VOICE`)** | Bảo vệ hạn ngạch Azure Speech Free `F0` dành trọn cho kỳ thi thật `MF-04`, đồng thời giúp SV tự học từ vựng/điền khuyết thuận tiện ngay cả ở nơi ồn. |
| 9 | **Giám sát gian lận `MF-02` vs `MF-05` & cấu hình đề `MF-05`** | **`MF-02` giữ 100% không giám sát** (chỉ quota ngày `429`); **`MF-05` Đợt 3 cho GV chọn Loại câu hỏi + số bài từ kho đã duyệt (không sửa Khung đề TBM)** + **Đợt 4 bổ sung 4 chốt cảnh báo xác minh (không tự khóa oan)** | `MF-02` là tự luyện không tính điểm nên không gây phiền bởi anti-cheat; ngược lại `MF-05` có chốt điểm khóa một chiều nên cần kiểm soát đổi tab/sai OTP/đổi thiết bị/khóa tạm thủ công, nhưng vẫn giữ quyền sở hữu Khung đề gốc cho Trưởng BM. |
| 10 | **Khóa cứng chuyển ca / dời giờ ca / xếp thi bù** ngay khi gắn đề nháp hoặc bấm Mở đề | **Mở linh hoạt an toàn 4 tình huống phòng thi thật (`KT-03, KT-12, KT-15` — `0 Migration`):** (a) dời `StartTime/EndTime/ExamDate` khi chưa Mở đề; (b) thu hồi Mở đề khi `0` vé check-in/gắn máy; (c) chuyển ca cho vé `SCHEDULED` chưa thi kể cả khi phòng nguồn đã Mở đề; (d) hủy biên bản vé sự cố giữa bài & cấp lại vé thi bù ca sau khác bộ đề | Ngày thi thật luôn phát sinh cúp điện/dời lịch trước giờ mở đề, bấm Mở đề sớm nhầm, thí sinh kẹt xe xin đổi ca, hoặc sập AI `0/3` lượt / ngất xỉu giữa bài cần thi bù ca chiều. Kiểm tra Kiosk xác nhận vé `SCHEDULED` chưa gắn máy chưa lộ câu hỏi; tái sử dụng dòng vé `1:1` kèm snapshot `AuditLog` bảo toàn `uq_tickets_candidate` mà không cần thêm bảng/cột DB. |
| 11 | **Khóa một chiều từng vé sớm làm bẫy gõ nhầm & Chốt vắng Khảo thí để `IsLocked = false`** | **Bảo toàn 100% `OneWayLockInterceptor` nhưng tách bước Xác nhận hậu kiểm (`AUDITED`, `IsLocked = false`) với bước Khóa sổ một chiều (`FinalizeShiftGrading`); chặn chốt hàng loạt bài `AI_ROLEPLAY` lỗi giữa chừng chưa xác nhận; khóa đồng bộ phiếu vắng `0đ` của Khảo thí (`P1-6, KT-10, KT-14`)** | Giúp Giám khảo sửa được lỗi gõ nhầm (`1.0` vs `10.0`) trong lúc chấm phòng trước khi bấm khóa sổ toàn ca mà không phải đục lỗ `OneWayLockInterceptor`; đồng thời chấm dứt lỗi Khảo thí bấm chốt vắng xong vẫn bị kẹt không công bố điểm được và không để lọt bài hội thoại AI đứt mạng giữa chừng chưa xác nhận. |
| 12 | **Cổng Khảo thí chưa khóa học kỳ đóng, thiếu lọc Ngành/Học kỳ, công bố lẻ từng phòng & kẹt Phúc khảo môn 1 GV** | **Khóa chiều thiết lập mới trên học kỳ đóng/quá hạn (giữ mở chiều hậu kiểm/công bố/phúc khảo ca đã thi), lọc Ngành + gom theo Môn, đối chiếu DSSV `FE/RE`, Công bố & Xuất Excel toàn đợt, fallback TBM/GV bộ môn cho Phúc khảo môn 1 GV & cảnh báo SLA 48h (`KT-01..09, KT-11, KT-13, KT-16`)** | Khớp 100% quy trình phòng Khảo thí đại học: học kỳ kết thúc vẫn phải chấm/công bố/phúc khảo được các ca cuối kỳ nhưng cấm mở ca mới vào kỳ cũ; môn 20 phòng xuất 1 file Excel tổng hợp; môn `FE` chỉ cảnh báo SV bảo lưu ngoài lớp (không chặn cứng), môn `RE` cảnh báo đỏ SV đã Đạt `FE`; môn chỉ 1 GV dạy không bị treo chết đơn phúc khảo. |

### 0.2. 4 Câu Lệnh Mẫu (Copy-Paste) Giao Việc Cho AI Agent Trên Máy Từng Thành Viên

Sau khi chạy `git checkout develop && git pull origin develop`, AI Agent mở repo `oral-exam-system` sẽ **tự động nạp** `AGENTS.md`, `backend/AGENTS.md` và `frontend/AGENTS.md`. Mỗi thành viên chỉ cần dán đúng câu lệnh mẫu dưới đây để Agent **tự làm mới ngữ cảnh cũ** và thi công chính xác không xung đột:

- **Nguyễn Trọng Tốt (BE QuestionBank / AI, QA & Desktop Kiosk):**
  > *"Hãy đọc kỹ `AGENTS.md` (Mục 0), `backend/AGENTS.md` và `docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md` (đặc biệt Mục 0.1 để cập nhật/ghi đè toàn bộ ngữ cảnh cũ từ `V3_RECOVERY_7_PHASES.md` & PR #121, Mục 1C, Mục 2.3 khóa chống đụng file và Gói 2 của Nguyễn Trọng Tốt). Xác nhận ngắn gọn các quy ước đã cập nhật rồi triển khai đúng các hạng mục Đợt 1 của tôi (`P1-3` BE, `P2-1`); sau đó chờ tôi duyệt mới sang Đợt 2 (`CT-2`) và Đợt 4 (Desktop `#7, #8` & đồng bộ `CT-6`). Không sửa các tệp thuộc `Features/OfficialExams` của Thành."*
- **Phạm Nguyễn Đăng Hải (DB Specialist & FE Trưởng BM / Thi thử `MF-02`):**
  > *"Hãy đọc kỹ `AGENTS.md` (Mục 0), `frontend/AGENTS.md` và `docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md` (đặc biệt Mục 0.1 cập nhật ngữ cảnh mới, Mục 2.3 khóa chống đụng file và Gói 3 của Phạm Nguyễn Đăng Hải). Xác nhận ngắn gọn các thay đổi quy ước (bỏ Đề mẫu Mức 2, mở bàn giao nối tiếp, Đợt 1 tuyệt đối 0 Migration DB) rồi triển khai trọn gói FE Đợt 1 của tôi (`P0-2` TBM, `P0-3`, `P0-4`, `P1-1` TBM, `P1-2` `savedQuestion`, `P1-7`, `P1-8`). Tuyệt đối không sửa `ExaminationOfficerExamDetailPage.tsx` hay `ExamAuthoringPage.tsx` của Hoàng. Xong Đợt 1 mới sang thiết kế Migration #31 (`CT-1`) Đợt 2."*
- **Lê Vũ Hoàng (Lead FE — Kho câu hỏi AI, Khảo thí & Luyện tập `MF-01`):**
  > *"Hãy đọc kỹ `AGENTS.md` (Mục 0), `frontend/AGENTS.md` và `docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md` (đặc biệt Mục 0.1 dòng #1–#12 cập nhật ngữ cảnh mới, Mục 1E gói vận hành thực tế Khảo thí `KT-01..KT-16`, Mục 2.3 khóa chống đụng file và Gói 4 của Lê Vũ Hoàng). Xác nhận ngắn gọn phạm vi tệp độc quyền của tôi rồi triển khai lần lượt: Đợt 1 (`P0-2` nút EO, `P0-5` `shiftGroups.ts`, `P0-6` khóa UI học kỳ đóng/đợt đã kết thúc `KT-01/02`, `P1-1` `ExamAuthoringPage.tsx`, `P1-3` `CreateQuestionPage`/`EditQuestionDraftDialog`, `P1-5` cảnh báo ca ngắn/đệm, `P1-6` `ExaminationOfficerGradePublicationPage.tsx`) → Đợt 2 (`CT-2` AI học liệu gốc + `CT-8` UI vận hành thực tế Khảo thí Phần 1: `KT-03..07, KT-12`) → Đợt 3 (`CT-3` FE `MF-01` Tiếng Anh) → Đợt 4 (`CT-6` hộp kiểm sự cố phòng thi, `CT-7` review UI `MF-05`, `CT-9` UI Khảo thí & Hậu kiểm Phần 2: `KT-08, 09, 11, 14, 16`). Tuyệt đối không sửa màn TBM / `ExamPaperAuthoringDialog.tsx` của Hải; giữ cô lập `eoPortal.css` và chạy đủ lint / tsc / vitest / build."*
- **Nguyễn Quang Thành (Team Leader & Lead BE):**
  > *"Đọc `AGENTS.md`, `backend/AGENTS.md` và `docs/KE_HOACH_CHIA_VIEC_VA_DAC_TA_NANG_CAP_2026_12_26.md` (Mục 0.1 dòng #1–#12, Mục 1E, Mục 2.3 & Gói 1 của Nguyễn Quang Thành). Triển khai lần lượt từ Đợt 1 (BE `P0-1..P0-6`, `P1-1`, `P1-2` dọn mồ côi, `P1-5..P1-8`, gồm các chốt BE `KT-01, 02, 10, 13, 15`) → Đợt 2 (review Migration #31 + BE `CT-8` nghiệp vụ thực tế Khảo thí Phần 1: `KT-03..07, KT-12`) → Đợt 3 (BE `MF-01/02/05` Tiếng Anh + FE `MF-05`) → Đợt 4 (`CT-6` đóng băng trong ca + `#6, #8-BE, #9`, `CT-7` an ninh `MF-05`, và BE `CT-9` Khảo thí Phần 2: `KT-08, 11, 14, 16`)."*

---

## PHẦN 1 — BỐI CẢNH ĐẦY ĐỦ & LÝ DO QUYẾT ĐỊNH KIẾN TRÚC CỦA LEADER ("TẠI SAO LÀM NHƯ VẬY")

Phần này ghi lại toàn bộ lập luận, bằng chứng mã nguồn thực tế và quyết định đã chốt để mọi thành viên và AI Agent hiểu tận gốc **tại sao phải sửa như vậy**, tuyệt đối không hiểu nhầm hoặc quay ngược lại thiết kế cũ.

### 1A. Tại sao tái cấu trúc Kho Luyện tập & `MF-01, MF-02, MF-05` cho Tiếng Anh (`ENT / PEN`), giữ nguyên `SE` & khóa `Part 4`?
- **Vấn đề cũ:** Ở kỳ thi thật (`MF-04`), các môn Tiếng Anh (`ENT / PEN`) đã có cấu trúc học thuật đầy đủ theo 4 Phần (`Part 1` Điền khuyết đọc to, `Part 2.1` Đọc & trả lời nhiều ý, `Part 2.2` Nghe băng & trả lời nhiều ý, `Part 3` Viết luận, `Part 4` Trình bày lại / Hội thoại đóng vai `AI_ROLEPLAY` / Nghe câu hỏi mở rộng). Tuy nhiên trên Web (`MF-01` Luyện tập, `MF-02` Thi thử, `MF-05` Thi trên lớp), hệ thống vẫn đang dùng kho `practice_questions` phẳng 1 câu hỏi đơn theo `CLO + Độ khó` của ngành `SE`. Hậu quả là sinh viên Tiếng Anh luyện tập và thi thử không giống dạng bài thi thật, mất ý nghĩa ôn tập.
- **Quyết định kiến trúc đã chốt:**
  1. **Giữ nguyên 100% các môn `SE`:** Mọi môn chuyên ngành Kỹ thuật Phần mềm (`PRN231`, `SWD392`, `SWR302`, `SWT301`...) tiếp tục chạy theo `CLO + Độ khó` như cũ, 0% thay đổi phá vỡ.
  2. **Mở rộng 3NF Kho Luyện tập (`Migration #31` ở Đợt 2) cho Tiếng Anh nhưng khóa cứng 3 loại `Part 4`:** Chỉ mở các loại thuộc **Part 1 – Part 2 – Part 3** (*Điền khuyết đọc to*, *Đọc & Trả lời miệng*, *Nghe & Trả lời miệng*, *Viết luận*) vào `practice_questions` + bảng con mới `practice_question_items`. Khóa tuyệt đối `ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL` (Part 4) dành riêng cho Kho Thi thật `exam_questions` (`MF-04`) để bảo vệ tính mới và không làm nặng hạ tầng Web.
  3. **Nguồn dữ liệu Kho Luyện tập:** Giảng viên soạn tay hoặc dùng AI sinh từ học liệu gốc rồi gửi Trưởng bộ môn duyệt đưa vào Kho Luyện tập chung của môn (Trưởng BM tự soạn vào kho luyện tập thì được tự duyệt thẳng như PR #116).
  4. **Luyện tập (`MF-01`) chọn theo Loại câu hỏi & mở gõ chữ cho Điền khuyết:** Sinh viên được tích chọn **1 hoặc nhiều Loại câu hỏi** mình còn yếu (không ép tích theo tên Part cứng). Riêng bài **Điền khuyết** trong `MF-01` cho chuyển linh hoạt giữa **`Gõ từ vào ô trống (Text)`** và **`Bấm Mic đọc to (Voice)`** vì 2 lý do thực tế: (a) sinh viên tự học ở thư viện/quán cà phê vẫn luyện được từ vựng/ngữ pháp bằng bàn phím; (b) chấm đọc từ trên Web dùng STT + đối chiếu từ mục tiêu (`ClozeTargetWordsExtractor` / `WordReadingPolicy`), **tuyệt đối không gọi Azure Speech PA1** để bảo vệ hạn ngạch gói Free `F0` dành cho phòng thi thật `MF-04`.
  5. **Thi thử (`MF-02`) không giám sát, lắp đề chuẩn `Part 1 → Part 2 → Part 3`:** Thi thử là tự luyện của sinh viên nên giữ **không giám sát anti-cheat** (chỉ khóa hạn ngạch lượt/ngày GMT+7 `429` và đồng hồ server). Trưởng BM thiết lập Khung đề `MOCK` gồm `Part 1 → Part 2 (2.1 + 2.2) → Part 3` quy chuẩn thang `10.00`, hệ thống tự lắp ngẫu nhiên 1 đề hoàn chỉnh mỗi lượt từ Kho Luyện tập.
  6. **Thi trên lớp (`MF-05`) có kiểm soát & Giảng viên chỉ chọn Loại câu hỏi + số bài:** Vì điểm `MF-05` có chốt sổ khóa một chiều (`FINALIZED`), nên ở Đợt 3 Giảng viên được chọn **Loại câu hỏi (`Part 1–2–3`) + số bài mỗi loại + thời lượng** (tùy chọn lọc trong giỏ câu đã duyệt của bài vừa dạy) nhưng **KHÔNG được sửa Khung đề gốc của Trưởng BM** và **KHÔNG phát câu nháp chưa duyệt**; đồng thời Đợt 4 bổ sung 4 chốt cảnh báo an ninh phòng học (đổi tab/mất focus, sai OTP nhiều lần, đổi thiết bị khi `/resume`, nút GV tạm khóa thủ công — chỉ cảnh báo xác minh, không tự đình chỉ oan).

### 1B. Tại sao Sinh câu hỏi AI bắt buộc "Đưa học liệu gốc lên trước"?
- **Vấn đề thực tế:** LLM văn bản không thể tự sinh ra tệp âm thanh `.mp3/.wav` bài Nghe thật cho sinh viên nghe, và nếu để AI tự bịa đoạn văn đọc hiểu/điền khuyết tràn lan thì rất dễ lệch giáo trình của Giảng viên.
- **Quyết định đã chốt (`CT-2`):**
  - Môn **`SE`**: Giữ sinh 100% Tiếng Việt theo `CLO + Bloom + Độ khó + Chủ đề` (+ đọc ảnh sơ đồ nếu GV tải lên trước).
  - Môn **`ENT / PEN`**: Sinh **100% bằng Tiếng Anh** cho cả Kho Luyện tập (`Part 1–2–3`) và Kho Thi thật (`Part 1–4`) theo `CEFR (A1..B2) + CourseQuestionType + Hướng dẫn của Trưởng BM + Chủ đề`:
    - **Bài Nghe (`Part 2.2`, `Part 4C`):** Bắt buộc GV tải tệp `.mp3/.wav` thật lên R2 private trước → Backend chạy gỡ băng (`POST /api/v1/questions/transcribe-stimulus-audio`) → FE hiện transcript cho GV kiểm tra/sửa tên riêng → AI sinh trọn bộ câu hỏi con + đáp án mẫu + Rubric 10.0 bám sát 100% lời băng nghe.
    - **Bài Đọc (`Part 2.1`), Điền khuyết (`Part 1`) & Ảnh:** Nếu GV dán đoạn văn hoặc tải ảnh lên trước, AI bám đúng học liệu gốc đó để đục lỗ `[1:h___]..[5:h___]` hoặc đặt câu hỏi con (chỉ tự soạn đoạn văn mới khi GV cố tình để trống và nhập Chủ đề).

### 1C. Toàn bộ bằng chứng đối chiếu `PR #121` & `PR #21` (Bối cảnh trực tiếp cho Nguyễn Trọng Tốt & Agent bên Tốt)

Để đồng bộ 100% giữa Backend (`05_Source_Code` @ `87c78b39`) và Desktop Kiosk (`oral-exam-desktop-kiosk` @ `adfd08e`), toàn bộ kết quả đối chiếu mã nguồn thực tế từ đợt rà soát ngày 26/12/2026 được chốt chính thức ngay tại đây:

#### (i) 6 bằng chứng mã nguồn xác nhận code PR #121 hiện ĐANG cộng giờ bù vào đồng hồ làm bài (`ACTIVE`) vượt `Shift.EndTime` gốc
1. `backend/src/Application/Features/OfficialExams/Common/SessionRecovery.cs` (`L216-245`): Cộng thẳng `seconds` vào cả `ticket.ExamDeadlineUtc`, `section.DeadlineUtc` (đang `InProgress`) và `slot.DeadlineUtc` (đang `InProgress`), rồi đặt `ticket.ResumeState = newTicketDeadline <= now ? "SEALED_SYNC" : "ACTIVE"` (mở lại làm bài tiếp, không phải chỉ nộp file).
2. `backend/src/Application/Features/OfficialExams/Commands/GenerateOfficialExamFollowUp/GenerateOfficialExamFollowUpCommandHandler.cs` (`L1248-1280`): Luồng chờ AI câu hỏi phụ cũng cộng trực tiếp `compensatedSeconds` vào 3 đồng hồ làm bài.
3. `backend/src/Application/Features/OfficialExams/Common/TicketSectionClockHelper.cs` (`L54-59`) & `ExamShiftWindow.cs` (`L74-76, L83-115`): Khi `ticket.CompensatedSeconds > 0`, `ExamShiftWindow.EndFor(ticket, shift)` trả `ticket.ExamDeadlineUtc` kể cả khi lớn hơn `shift.EndTime` gốc, mở toàn bộ API làm bài mới (`SaveWritingDraft`, `SubmitOfficialQuestionAnswer`, `SelectRecording`, `RefreshTicketMediaUrls`, `ConsumeSlotAudioPlay`, `CompleteTicketSection`).
4. `ExamShiftWindow.cs` (`L21, L78-81, L134-138`): `SubmissionGracePeriod = 2 phút` luôn cộng thêm **phía sau** mốc giờ làm bài đã bù.
5. Phía Desktop Kiosk `oral-exam-desktop-kiosk/src/utils/section-runtime.ts` (`L32-39`) & `src/App.tsx` (`L4766, L5057-5063`): Khi `compensatedSeconds > 0`, `getExamDeadlineMs` lấy thẳng `examDeadlineUtc` để đếm ngược và mở mic/editor.
6. Chính Unit Test `ResumeAndClozeTests.Compensation.cs` (`L73-76`) & `ResumeAndClozeTests.cs` (`L429-432`) kiểm chứng `ExamDeadlineUtc == end.AddSeconds(expectedSeconds)` và `ResumeState == "ACTIVE"`.

#### (ii) 5 bất cập của cơ chế cộng trần `300s` vào mốc hạn cũ & Bảng đối chiếu với phương án mới ("Đóng băng trong lòng Ca thi" — `CT-6`)
1. **Chờ duyệt > 5 phút làm khóa chết Phần đang thi & cụt Phần sau:** Vì cộng tối đa `300s` vào mốc hạn cũ đã trôi qua, nếu lỗi + Giám thị `FORWARD` + Khảo thí duyệt mất 10 phút thì toàn bộ `300s` bị đốt sạch lúc chờ; khi SV vừa vào lại Phần 1 đã `TimedOut` ngay và Phần 2 bị ăn cụt 3 phút (`SessionRecovery.cs:210-226`, `TicketSectionClockHelper.cs:250-289`).
2. **Server / PostgreSQL / Cloudflare R2 sập thật không ghi được `SERVICE_FAILURE` → bù `0 giây`:** VPS treo hoặc Nginx `502`/`504` không vào middleware .NET; PostgreSQL nghẽn pool khiến `ExamServiceFaultMiddleware.RecordAsync` (`L57-87`) ghi `AuditLog` vào chính DB đang lỗi rồi nuốt lỗi; R2 tải/upload trực tiếp qua Presigned URL nên Backend chỉ thấy `201`; whitelist dòng `17-19` chỉ canh 7 endpoint (bỏ sót `SaveWritingDraft`, `RequestNextFollowUp`, `SealAudio`, `Submit`, `Heartbeat`) và khóa `ticket.ResumeState == "ACTIVE"` (`L71`).
3. **1 request lẻ hồi phục trước lúc Giám thị kịp bấm `FORWARD` xóa sạch dấu lỗi (`SERVICE_RECOVERED`):** Khi server sống lại 15 giây trước lúc Giám thị bấm `FORWARD`, 1 request nền thành công ghi `SERVICE_RECOVERED` làm điều kiện `a.CreatedAt > recovered` (`SessionRecovery.cs:36-44`) sai → phán `UNKNOWN` (`0 giây`).
4. **Mất Wi-Fi / mất điện phòng Lab bị ép `0 giây`:** Máy chủ trên Internet vẫn khỏe nên không có `ExamSystemFault`, còn Khảo thí lại không có hộp kiểm xác nhận lỗi hạ tầng phòng thi (`ExamRecoveryPanel.tsx:288-290`).
5. **Xếp 2 ca cách nhau đúng 15 phút chuẩn làm trần bù về `0 giây`:** `OfficialExamRules.cs:9` đặt chuẩn cách ca `15 phút`, nhưng `SessionRecovery.cs:278-280` trừ lùi `15 phút + 2 phút gửi = 17 phút` → Ca 1 bị ép trần `0 giây`.

| Tình huống thực tế | Cách cũ PR #121 (cộng trần 300s vào hạn cũ) | Cách chốt Đợt 4 `CT-6` (Đóng băng trong lòng ca thi) |
| :--- | :--- | :--- |
| Lỗi hệ thống khi Phần 1 còn 2p; mất 10p mới duyệt & vào lại | Đốt sạch 5p lúc chờ → **chết ngay Phần 1**, Phần 2 cụt 3p | Chạy tiếp từ mốc vào lại → **giữ đủ 2p Phần 1**, Phần 2–3 nguyên vẹn |
| Rớt Wi-Fi / mất điện phòng Lab 4 phút | Máy chủ không hỏng → cả phòng **`0 giây`** | Khảo thí tích xác nhận sự cố phòng thi (+ lý do audit) → cả phòng **giữ đủ giờ làm bài trong ca** |
| Server nghẽn 6p rồi sống lại 15s trước lúc Giám thị bấm `FORWARD` | Ghi đè `SERVICE_RECOVERED` → **`0 giây`** | Giữ cửa sổ bằng chứng đợt lỗi vừa xảy ra (+ EO xác nhận được) → **bảo toàn đủ giờ** |
| SV gặp câu khó cố tình tắt nguồn laptop 7 phút để suy nghĩ | Bù **`0 giây`** | Sự cố `PERSONAL` không đóng băng → **đồng hồ vẫn trôi thực**, chặn gian lận tuyệt đối |
| Ca 1 (`08:00–09:00`) & Ca 2 (`09:15–10:15`) cách nhau 15 phút | Trừ lùi 17p → trần bù **`0 giây`** | Ca 1 có sẵn đệm 15–30p bên trong và **cố định trần `Shift.EndTime = 09:00`** → **không bao giờ đụng Ca 2** |

#### (iii) 4 lỗi phối hợp Backend ↔ Desktop Kiosk (`#6, #7, #8, #9`) cần xử lý đồng bộ
- **Mục `#6` `[Thành — BE (Đợt 4 `CT-6`)]`:** Khi Giám thị bấm `FORWARD` trước lúc Kiosk kịp gửi `POST /recovery`, `AttachSessionEvidence` (`SessionRecovery.cs:63, 108-121, 143-148`) và `ExamRecovery.cs:250-256` kiểm tra `if (item.Status != "OPEN") return;` làm mất sạch `CaptureId`, `QuestionId`, `DetectedAt` và `EvidenceCode` máy thi gửi lên sau đó. **Cách sửa:** Cho phép đính kèm chứng cứ thiết bị lần đầu cả khi incident đang ở trạng thái `FORWARDED` (chưa chốt `APPROVED` / `DENIED`).
- **Mục `#7` `[Nguyễn Trọng Tốt — Desktop Kiosk `oral-exam-desktop-kiosk`]`:** Tại `src/App.tsx` (`L3568-3575, L5040-5055, L5236-5251, L5369-5383, L5531-5536`) và `src/services/offline-draft.ts` (`L232-285`), nếu sinh viên đã thu âm xong hoàn chỉnh Bản 1 và đang đứng nghe lại ở màn chọn lượt (`reviewing: true`) thì hết giờ `00:00`, `archiveUnconfirmedTakes` đánh `evidenceOnly: true` không nộp chấm → thí sinh bị `0 điểm` oan. **Cách sửa đã chốt:** Chỉ giữ `evidenceOnly` cho bản đang thu dở bị ngắt ngang; nếu đã có ít nhất 1 bản thu hoàn chỉnh khi chạm `00:00` thì tự chốt nộp bản hoàn chỉnh gần nhất.
- **Mục `#8` `[Desktop Kiosk: Nguyễn Trọng Tốt | BE RecordingPolicy.cs: Nguyễn Quang Thành — tách rõ file chống xung đột]`:**
  - *(8a)* Tại Desktop `oral-exam-desktop-kiosk/src/App.tsx:3489` (**Tốt sửa**), khi môn học bật `VoiceWithTranscriptEdit` và TBM cấu hình `maxReRecordings >= 1` cho `AI_ROLEPLAY`, điều kiện `isVoiceOnly = questionPolicy.inputMode === 'VoiceOnly' || policy.reviewBeforeSending` ép tắt màn sửa transcript 35% và gửi `TranscriptWhisper = ""`; đồng thời ở BE `backend/src/Application/Features/OfficialExams/Common/RecordingPolicy.cs:34, 40` (**Thành sửa** trên `05_Source_Code` để không đụng file cùng Tốt), đồng bộ `RecordingPolicy.CanReplace` cho phép thay thế đúng giới hạn từng lượt `AI_ROLEPLAY` theo PR #121.
  - *(8b)* Nút `"Nghe câu hỏi"` tại Desktop `oral-exam-desktop-kiosk/src/screens/ExamScreen.tsx:776-782` (**Tốt sửa**) thiếu điều kiện `remainingAudioPlays === 0` trong `disabled` và thiếu `.catch(...)` ở `onClick`.
  - *(8c — Chốt cắt gọn phạm vi)* **Cắt bỏ / hoãn hẳn** ý tưởng cho sinh viên nhảy sang làm Task khác trong lúc câu `AI_ROLEPLAY` đang chờ AI phản hồi (và trừ chéo đồng hồ Task khác), vì dễ phát sinh race condition mic thu âm & đồng hồ chéo sát ngày nghiệm thu; giữ thí sinh đợi phản hồi dứt điểm vài giây tại câu đối đáp như thi vấn đáp thật.
- **Mục `#9` `[Thành — BE (Đợt 4 `CT-6`)]`:** Đưa `RequestNextFollowUp` / `AI_UNAVAILABLE` (`ExamSystemFault.cs:10-21`, `GenerateOfficialExamFollowUpCommandHandler.cs:1011-1015, 1223-1249`) vào bằng chứng lỗi dịch vụ hợp lệ của cửa sổ sự cố (thay vì `"Informational only"` dẫn tới `UNKNOWN / 0s`), và bỏ sự bất nhất về quỹ `300s` khi chuyển sang cơ chế đóng băng trong lòng ca.

### 1D. Tại sao giữ phân Giám khảo theo Phòng thi, không chặn chấm tay câu AI lỗi (`P0-1`), và bỏ Bộ đề mẫu (`P0-4`)?
- **Hậu kiểm theo Phòng thi (`P0-1`):** Trong thi thật `MF-04`, thí sinh từ nhiều lớp học phần khác nhau được xếp trộn `CSPRNG` vào phòng thi, nên Giám khảo luôn phân theo `RealExamSessionShift.ExaminerUserId` (1 Giảng viên chấm được nhiều phòng bất đồng bộ) và bắt buộc chấm khóa đủ 100% vé + bấm hoàn tất hậu kiểm phòng mới cho Công bố điểm. Khi AI/DLQ bị lỗi một câu, tuyệt đối không được khóa nút chấm tay của Giám khảo để tránh kẹt cứng cả phòng thi; ngược lại nếu Giám khảo chưa chấm tay câu đó mà DLQ chấm bù thành công thì worker phải tự đồng bộ lại `LecturerAudit.AuditedScore`.
- **Dọn sạch Bộ đề mẫu Mức 2 (`P0-4`):** Thực tế vận hành Trưởng BM không cần bắt buộc tạo "Đề mẫu" và 2 nhánh loại trừ `!IsSampleSet` trong `OfficialBlueprintsFeature.cs` lại chính là nguyên nhân gây crash PostgreSQL `23503` (`HTTP 500`) khi lưu Khung đề. Dọn sạch ở code/UI/seeder và giữ cột `exam_sets.is_sample_set = false` ngủ yên giúp sửa tận gốc lỗi `500` mà không tốn 1 Migration phá hủy cột.

### 1E. Gói 16 Nghiệp Vụ Thực Tế Vận Hành Phòng Khảo Thí Đại Học (`KT-01 .. KT-16` — 100% `0 Migration DB`)
Qua rà soát toàn diện hành trình thực tế của Cán bộ Khảo thí tại trường đại học (từ đầu học kỳ → ngày thi thật có sự cố bất ngờ → hậu kiểm/công bố 20–30 phòng → phúc khảo môn ít giảng viên), Leader chốt bổ sung **16 hạng mục vận hành thực tế (`KT-01 .. KT-16`)** phân bổ gọn vào **Đợt 1 (`P0-6`)**, **Đợt 2 (`CT-8`)** và **Đợt 4 (`CT-9`)** mà **không phát sinh bất kỳ Migration CSDL nào** và **không phá vỡ 12 Invariants**:
1. **4 Lan can thiết kế bắt buộc để không hở đề và không làm kẹt học vụ:**
   - **Tách chiều Thiết lập mới vs chiều Hậu kiểm/Công bố/Phúc khảo khi Học kỳ kết thúc (`KT-01`):** Cuối mỗi học kỳ, các ca thi sát ngày `EndDate` luôn được chấm hậu kiểm, công bố điểm và xử lý phúc khảo 3 ngày **sau mốc `EndDate`**. Do đó chỉ khóa chiều *Tạo/Sửa đợt thi, Mở/Sửa/Tách-Gộp ca, Nhập/Thêm/Xóa DSSV, Chia phòng, Yêu cầu chuẩn bị đề mới* khi học kỳ `!IsActive` hoặc `todayVn > EndDate`; **giữ mở 100%** chiều *Hậu kiểm, Chốt vắng, Công bố điểm, Xuất biên bản Excel/PDF và Phúc khảo* cho các ca đã mở hợp lệ trong kỳ!
   - **Cảnh báo linh hoạt ở `FE`, đối chiếu chặt ở `RE` (`KT-06`):** Kỳ thi `FE` thực tế luôn có sinh viên bảo lưu quay lại thi, chuyển cơ sở hoặc thi đặc cách không nằm trong lớp học phần thường kỳ — **cấm chặn cứng ở `FE`**, chỉ gắn nhãn cảnh báo vàng *"Ngoài danh sách lớp học phần"*. Ngược lại ở `RE` (Thi lại), tự động gắn **cảnh báo đỏ** nếu sinh viên đã thi Đạt (`>= 5.0` và không bị đình chỉ) ở đợt `FE` cùng môn/cùng kỳ, đồng thời cung cấp nút/API **"Lấy tự động danh sách SV Vắng thi / Chưa đạt từ đợt FE"**.
   - **Xếp thi bù ca sau trong cùng đợt thi bảo toàn khóa `1:1` `uq_tickets_candidate` (`KT-12`):** Bảng `student_exam_tickets` có khóa duy nhất `uq_tickets_candidate` (`1:1` với `official_exam_candidates`) và `7` trạng thái chuẩn. Khi thí sinh đã vào thi ở Ca 1 nhưng gặp lỗi hệ thống `AI_ROLEPLAY` `0/3` lượt hoặc sự cố y tế/phần cứng được lập biên bản cho thi bù ở Ca sau của cùng đợt thi (khi vé chưa khóa một chiều/chưa công bố điểm), lệnh **`RescheduleTicketForMakeup`** chụp toàn bộ bằng chứng Ca 1 vào `audit_logs` (`OFFICIAL_TICKET_VOIDED_FOR_MAKEUP`), dọn sạch dòng bài nộp/đồng hồ dở dang của lượt lỗi, đặt lại chính dòng vé đó về `SCHEDULED` sang Ca đích và **bắt buộc cấp `SessionSetId` khác bộ đề Ca 1** (`0 Migration`, tuân thủ 100% `validate_exam_distribution()`).
   - **Chống bẫy Giám khảo gõ nhầm điểm nhưng bảo toàn tuyệt đối `OneWayLockInterceptor` (`KT-14`):** Tuyệt đối **không** sửa `OneWayLockInterceptor.cs` cho phép mở khóa `IsLocked: true → false`. Thay vào đó, tách rõ thao tác **"Lưu xác nhận hậu kiểm" (`Status = AUDITED`, `IsLocked = false`)** — kể cả khi xác nhận giữ nguyên điểm AI tham khảo cho bài nghi vấn / `AI_ROLEPLAY` lỗi giữa chừng — để Giám khảo vẫn sửa lại được lỗi gõ nhầm trong suốt quá trình chấm phòng; chỉ niêm phong cứng `IsLocked = true` khi Giám khảo xem bảng đối chiếu điểm và bấm **"Hoàn tất hậu kiểm & Khóa sổ toàn ca" (`FinalizeShiftGrading`)** (hoặc chủ động chọn niêm phong cứng vé lẻ có hộp xác nhận điểm rõ ràng).
2. **Tháo các điểm kẹt vận hành còn lại (`KT-02..05, KT-07..11, KT-13, KT-15, KT-16`):** Khóa chỉ xem Bước 1–4 khi đợt thi `concluded/cancelled` (`KT-02`); chuyển ca cho vé `SCHEDULED` chưa thi & thu hồi Mở đề khi `0` vé điểm danh/gắn máy (`KT-03`); lọc **Ngành (`AcademicProgram`)** trên 4 trang Khảo thí + chuyển đổi chế độ xem `Theo Môn học (gom FE/RE)` ↔ `Theo Đợt thi` giữ tương thích commit `dab2f4b4` (`KT-04`); Dashboard Khảo thí mặc định theo Học kỳ đang mở (`KT-05`); Công bố điểm & Xuất `.xlsx` tổng hợp toàn đợt thi (`KT-07`); cảnh báo nhẹ chấm chéo lớp không chặn cứng môn 1 GV (`KT-08`); đổi Giám thị/Giám khảo nhanh trên màn Giám sát (`KT-09`); đồng bộ khóa phiếu chốt vắng `0đ` của Khảo thí (`KT-10`); đồng bộ nhãn trạng thái đợt thi đã hết giờ làm bài (`KT-11`); mở fallback TBM hoặc GV cùng bộ môn kỳ trước khi môn trong kỳ chỉ có 1 GV làm kẹt đơn Phúc khảo (`KT-13`); cho dời `StartTime/EndTime/ExamDate` trước khi Mở đề kể cả khi vé nháp đã gắn đề (`KT-15`); và cảnh báo quá hạn SLA `> 48h` cho Hậu kiểm phòng thi / Phúc khảo (`KT-16`).

---

## PHẦN 2 — YÊU CẦU CHUNG & KỶ LUẬT PHỐI HỢP BẮT BUỘC TOÀN TEAM

### 2.1. Mốc Đồng Bộ Git, Tách Nhánh & Chuẩn Commit

1. **Kéo nền mới nhất trước khi mở nhánh:**
   ```powershell
   git checkout develop
   git pull origin develop
   ```
   Xác nhận `HEAD` tối thiểu ở **`87c78b39`** (hoặc mới hơn sau khi merge bản tài liệu này) trước khi tách nhánh. Với repo `oral-exam-desktop-kiosk`, chỉ **Nguyễn Trọng Tốt** thao tác từ nền **`adfd08e`**.
2. **Quy ước đặt tên nhánh theo từng đợt:**
   - Đợt 1 (0 Migration DB): `fix/wave1-<ten>-<chu-de>` (vd: `fix/wave1-thanh-mf04-audit-handover`, `fix/wave1-tot-question-bank-rules`, `fix/wave1-hai-tbm-authoring-ui`, `fix/wave1-hoang-eo-shift-question-ui`).
   - Đợt 2–4: `feat/wave<2|3|4>-<ten>-<chu-de>`.
3. **Chuẩn Commit tự nhiên như người thật (Conventional Commits v1.0.0):**
   - Cú pháp: `<type>(<scope>): <short description>` (100% tiếng Anh, chữ thường sau dấu `:`, không dấu chấm cuối, dài `35–65` ký tự).
   - `<type>`: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `chore`, `style`.
   - `<scope>`: `practice`, `mock-exam`, `rubric`, `official-exam`, `in-class-exam`, `auth`, `kiosk`, `api`, `db`, `storage`.
   - Dùng động từ trực diện quen thuộc (`add`, `fix`, `update`, `remove`, `handle`, `sync`, `clean up`, `allow`, `block`). Tránh từ sáo rỗng AI (`harden`, `streamline`, `comprehensive`, `robust`, `orchestrate`, `enhance`, `leverage`), cấm `--no-verify`.
4. **Quy tắc Pull Request:** Không push thẳng vào `develop`/`main`; mọi PR phải xanh toàn bộ **8 jobs CI** và có ít nhất **1 thành viên khác review & Approve**. Mọi thay đổi DTO hợp đồng hoặc DB Migration phải báo nhóm trước khi merge.

### 2.2. Mười Nguyên Tắc Kỹ Thuật Chung Bất Biến

1. **Toàn vẹn CSDL 3NF xuyên chuỗi (Đợt 2 trở đi):** Đồng bộ `Domain Entity ↔ OralExamDbContext ↔ EF Migration ↔ PostgresSchemaReconciler ↔ Seeder ↔ Integration Tests`; `dotnet ef migrations has-pending-model-changes` phải trả `0`; cấm nhồi mảng/JSON vào 1 cột trốn bảng con 3NF; cấm `[NotMapped]` + biến static RAM.
2. **Bảo toàn 100% môn `SE`:** Môn `SE` giữ nguyên `CLO + Độ khó`; mọi logic Tiếng Anh (`ENT / PEN`) rẽ nhánh tường minh theo cấu hình môn / `CourseQuestionType`, 0% hồi quy `SE`.
3. **Cô lập 2 Kho đề (R8) & Khóa Part 4 khỏi Kho Luyện tập:** `practice_questions` + `practice_question_items` chỉ nhận `ORAL_STANDARD`, `ORAL_CLOZE_READ_ALOUD`, `STIMULUS_MULTI_ORAL`, `TEXT_WRITING`; trả `422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK` với 3 loại Part 4 (`ORAL_REPRODUCTION`, `AI_ROLEPLAY`, `AUDIO_PROMPT_ORAL`).
4. **Media R2 Private, `Zero-R2` Web & Bảo vệ quota Azure `F0`:** Audio đề nghe GV lưu private `audio_object_key` + Presigned GET 5p (**cấm lưu/trả public `audio_url`**). Bài nói SV ở `MF-01/02/05` giữ `Zero-R2` và **không gọi Azure Speech PA1**.
5. **Chuẩn lỗi RFC 7807 `ProblemDetails`:** Trả `extensions.errorCode` cố định (in hoa snake_case), cấm so khớp chuỗi thông báo tiếng Việt thô.
6. **Cô lập giao diện Khảo thí & Admin:** Giữ nguyên quy ước đóng gói `eoPortal.css`, `eoUi`, `adminUi`, `ExaminationOfficerLayout`, `AdminLayout` — cấm sửa phá `AppLayout.tsx`, `PortalChrome.tsx`, `Sidebar.tsx`, `FilterDropMenu.tsx`.
7. **Frontend React 19 + TypeScript Strict:** Đủ 7 trạng thái UI, cấm `any`/`@ts-nocheck`/`'use client'`/`process.env`, dọn sạch SignalR / `AudioContext` / Web Speech / timer trong cleanup `useEffect`.
8. **Không bypass `OneWayLockInterceptor` & dùng `TimeProvider`:** Không dùng `DateTime.UtcNow` cứng trong handler; luôn dùng `.AsNoTracking()` cho truy vấn chỉ đọc.
9. **Zero Placeholder & Anti-Test-Tampering:** Cấm `TODO`/`FIXME`/mock giả trong production; cấm xóa assertion hoặc `.skip` test để ép xanh.
10. **Cổng Kiểm Chứng Cứng Bắt Buộc (`Exit Code = 0`, chạy từ thư mục gốc repo `05_Source_Code` trên mọi máy):**
    ```powershell
    # 1. Backend Build Release sạch cảnh báo + Unit Tests (bắt buộc khi sửa backend/)
    dotnet build backend/OralExamination.sln --configuration Release -warnaserror -nowarn:NU1900; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    dotnet test backend/OralExamination.sln --configuration Release --filter "Category!=Integration" --verbosity minimal; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    # 2. Backend PostgreSQL 16 Integration Tests (bắt buộc khi sửa DB / Migration / OfficialExams / QuestionBank)
    powershell -File backend/scripts/Test-PostgresIntegration.ps1 -Iterations 1 -Configuration Release; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    # 3. Frontend Lint + TypeCheck + Vitest + Build (bắt buộc khi sửa frontend/)
    Set-Location frontend; npm run lint; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx tsc -b; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npx vitest run; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }; Set-Location ..
    ```

### 2.3. Ma Trận Khóa Độc Quyền Tệp Dùng Chung Chống Xung Đột Giữa 4 Agent (`Zero Git-Conflict File Lock`)

Với mọi hạng mục có nhiều thành viên phối hợp, **mỗi tệp trong một Đợt chỉ có duy nhất 1 người được quyền chỉnh sửa** để 4 Agent chạy song song trên 4 máy tuyệt đối không tạo xung đột Git khi mở PR:

| Nhóm tệp / Đường dẫn nhạy cảm | Đợt áp dụng | Chủ sở hữu DUY NHẤT được sửa | Quy tắc khóa đối với 3 thành viên còn lại |
| :--- | :---: | :--- | :--- |
| `backend/src/Application/Features/{OfficialExams,Appeals}/**` & `backend/src/API/Controllers/v1/{OfficialExams,OfficialExam*,ExamPreparations,OfficialBlueprints,Appeals}*` (gồm `ExamPreparationWorkflow.cs`, `OfficialBlueprintsFeature.cs`, `SessionRecovery.cs`, `RecordingPolicy.cs`, `OfficialExamGradingWorker.cs`) | Đợt 1, 2, 4 | **Nguyễn Quang Thành** | Tốt, Hải, Hoàng **không sửa**; riêng `SessionRecovery.cs` giữ nguyên ở Đợt 1–3, chỉ sửa từ Đợt 4 (`CT-6`) |
| `backend/src/Application/Features/QuestionBank/**` & `Infrastructure/Services/GeminiQuestionGenerationService.cs` | Đợt 1, 2 | **Nguyễn Trọng Tốt** | Thành, Hải, Hoàng **không sửa** trong lúc Tốt làm `P1-3`, `P2-1`, `CT-2` (và giữ nguyên `OneWayLockInterceptor.cs`) |
| `backend/src/Domain/Entities/**`, `OralExamDbContext*`, `Migrations/**`, `PostgresSchemaReconciler.cs` | Đợt 1: **KHÓA CẢ 4**<br>Đợt 2A: **Hải** | **Đợt 1: CẤM AI SỬA (0 Migration)**<br>**Đợt 2A: Phạm Nguyễn Đăng Hải** | Đợi Hải merge PR Migration #31 (`CT-1`) xong vào `develop` thì Tốt (`CT-2`) và Thành (Đợt 3) mới rebase viết handler trên bảng mới |
| `frontend/src/pages/examination-officer/**`, `frontend/src/components/examination-officer/**`, `frontend/src/lib/shiftGroups.ts`, `ExamRecoveryPanel.tsx`, `IncidentCenter.tsx`, `frontend/src/pages/lecturer/AuditEvidencePage.tsx` | Đợt 1, 2, 4 | **Lê Vũ Hoàng** | Hải & Thành **không sửa** (trong `P0-2`, `P0-6`, `CT-8`, `CT-9`, Hoàng sửa toàn bộ UI Cổng Khảo thí & Evidence Panel, Hải chỉ sửa màn TBM) |
| `frontend/src/pages/department-head/**`, `ExamPreparationDetailPage.tsx`, `ExamBankDeliverySelector.tsx`, `CourseBankCurationPanel.tsx`, `OfficialBlueprintEditorPanel.tsx`, `ExamPaperAuthoringDialog.tsx`, `frontend/src/lib/examPaperAuthoring.ts`, `MockExam*.tsx` | Đợt 1, 3 | **Phạm Nguyễn Đăng Hải** | Hoàng & Thành **không sửa** (trong `P1-1` & `P1-2`, Hải sửa `ExamPaperAuthoringDialog.tsx` + `examPaperAuthoring.ts`, Hoàng chỉ sửa `ExamAuthoringPage.tsx`) |
| `frontend/src/pages/lecturer/{CreateQuestionPage,ExamAuthoringPage}.tsx`, `EditQuestionDraftDialog.tsx`, `PaperPresentationFields.tsx`, `paperPresentation.ts`, `Practice*.tsx` | Đợt 1, 2, 3 | **Lê Vũ Hoàng** | Hải & Thành **không sửa** |
| `frontend/src/pages/lecturer/InClassShiftHubPage.tsx`, `StudentInClassExamPage.tsx`, `backend/src/Application/Features/InClassShifts/**` | Đợt 3, 4 | **Nguyễn Quang Thành** | Hoàng chỉ review UI, không sửa song song cùng nhánh Thành |
| Toàn bộ repo `oral-exam-desktop-kiosk/**` (`App.tsx`, `ExamScreen.tsx`, `offline-draft.ts`, `section-runtime.ts`) | Mọi đợt | **Nguyễn Trọng Tốt** | Thành, Hải, Hoàng **tuyệt đối không chạm** repo Desktop |

---

## PHẦN 3 — BẢNG PHÂN CÔNG TỔNG THỂ CHO 4 THÀNH VIÊN & LỘ TRÌNH 4 ĐỢT

### 3.1. Ma Trận 21 Hạng Mục Theo 4 Đợt Triển Khai

| Đợt | Mã mục | Tên hạng mục | Chủ trì BE / DB | Chủ trì FE / Desktop | Phụ thuộc |
| :---: | :---: | :--- | :--- | :--- | :--- |
| **Đợt 1** | `P0-1` | Đồng bộ điểm Hậu kiểm theo Phòng thi khi DLQ chấm bù AI xong | **Thành** | *(Không đổi UI)* | Nền `87c78b39` |
| **Đợt 1** | `P0-2` | Mở khóa tăng `RequiredSetCount` & bàn giao bộ đề bổ sung nối tiếp | **Thành** | **Hải** (TBM) · **Hoàng** (EO) | Nền `87c78b39` |
| **Đợt 1** | `P0-3` | Đưa câu hỏi con (`Items`) & khóa Audio vào bộ đo độ trùng + lọc kho | **Thành** | **Hải** (TBM) | Nền `87c78b39` |
| **Đợt 1** | `P0-4` | Dọn sạch "Bộ đề mẫu" (`IsSampleSet`) Mức 2 & sửa lỗi `500` lưu Khung đề | **Thành** | **Hải** (TBM) | Nền `87c78b39` |
| **Đợt 1** | `P0-5` | Đồng bộ mốc giờ gom nhóm ca Tiếng Anh (`SHARED_PER_SHIFT`) khi kéo giờ | **Thành** | **Hoàng** (EO) | Nền `87c78b39` |
| **Đợt 1** | `P0-6` | Khóa an toàn học kỳ đóng/đợt kết thúc, chốt vắng khóa vé, fallback Phúc khảo môn 1 GV & dời lịch trước mở đề (`KT-01, 02, 10, 13, 15`) | **Thành** | **Hoàng** (EO Read-only `KT-01/02`) | Nền `87c78b39` |
| **Đợt 1** | `P1-1` | Xử lý phân công soạn đề cũ khi đợt thi nâng Khung đề `v1 → v2` | **Thành** | **Hải** (TBM) · **Hoàng** (GV) | Nền `87c78b39` |
| **Đợt 1** | `P1-2` | Chặn đẻ câu hỏi mồ côi khi sửa Bộ đề nháp | **Thành** | **Hải** (GV soạn đề) | Nền `87c78b39` |
| **Đợt 1** | `P1-3` | Đồng bộ kiểm tra cấu trúc câu lẻ ngoài Kho đề (`itemGroups`, Roleplay, Cloze) | **Tốt** | **Hoàng** (Kho câu hỏi) | Nền `87c78b39` |
| **Đợt 1** | `P1-5` | Cảnh báo & chặn sớm khi thời lượng Ca thi ngắn hơn Khung đề (+ đệm ca trên `GET /shifts`) | **Thành** | **Hoàng** (EO) | Nền `87c78b39` |
| **Đợt 1** | `P1-6` | Chấm phần đã nói & chặn tự khóa ca khi `AI_ROLEPLAY` lỗi AI giữa chừng chưa xác nhận | **Thành** | **Hoàng** (EO Công bố) | Nền `87c78b39` |
| **Đợt 1** | `P1-7` | Chống lặp câu hỏi xuyên suốt `FE + RE` cùng học kỳ & khóa nạp kho trong kỳ | **Thành** | **Hải** (TBM) | Nền `87c78b39` |
| **Đợt 1** | `P1-8` | Khóa Slot nguồn `ORAL_REPRODUCTION` thuộc Phần trước & chờ nguồn STT | **Thành** | **Hải** (TBM Blueprint) | Nền `87c78b39` |
| **Đợt 1** | `P2-1` | Lưu đủ `BandDescriptorsJson` khi TBM duyệt lô câu hỏi | **Tốt** | *(Hoàng kiểm tra hiển thị)* | Nền `87c78b39` |
| **Đợt 2** | `CT-1` | Mở rộng DB 3NF Kho Luyện tập (Migration #31 + Reconciler + Seeder ENT) | **Hải** (DB) · **Thành/Tốt** (Review) | *(Đầu vào cho Đợt 3)* | Sau Đợt 1 |
| **Đợt 2** | `CT-2` | Sinh câu hỏi AI "Đưa học liệu gốc lên trước" (Audio/STT, Đoạn văn, Ảnh — `SE` + `ENT`) | **Tốt** (BE AI) | **Hoàng** (FE Tạo câu hỏi) | Song song / sau `CT-1` |
| **Đợt 2** | `CT-8` | Nghiệp vụ thực tế Khảo thí Phần 1: Chuyển ca, Thi bù, Thu hồi mở đề, Lọc Ngành/Kỳ, DSSV `FE/RE`, Công bố & Excel toàn đợt (`KT-03..07, KT-12` — 0 Migration) | **Thành** (BE) | **Hoàng** (FE EO) | Sau Đợt 1 (độc lập `CT-1`) |
| **Đợt 3** | `CT-3` | Luyện tập `MF-01` Tiếng Anh tích chọn Loại câu hỏi + Điền khuyết Text/Voice | **Thành** (BE) | **Hoàng** (FE MF-01) | Sau `CT-1` |
| **Đợt 3** | `CT-4` | Thi thử `MF-02` Tiếng Anh theo Khung đề `Part 1 → Part 2 → Part 3` | **Thành** (BE) | **Hải** (FE TBM + MF-02) | Sau `CT-1` |
| **Đợt 3** | `CT-5` | Thi trên lớp `MF-05` Tiếng Anh tích chọn Loại câu hỏi + số bài mỗi loại | **Thành** (BE) | **Thành** (FE MF-05) | Sau `CT-1` |
| **Đợt 4** | `CT-6` | Khôi phục phiên thi thật `MF-04` "Đóng băng trong lòng Ca thi" + Mục `#6–#9` | **Thành** (BE) | **Hoàng** (FE EO) · **Tốt** (Desktop `#7/#8` & sync) | Sau Đợt 1 |
| **Đợt 4** | `CT-7` | Ràng buộc & Cảnh báo an ninh Thi trên lớp `MF-05` (+ dọn nhẹ `MF-02`/PR #120) | **Thành** (BE) | **Thành** (FE MF-05) · **Hoàng** (Review UI) | Sau `CT-5` |
| **Đợt 4** | `CT-9` | Nghiệp vụ thực tế Khảo thí Phần 2: Xác nhận hậu kiểm không khóa sớm, Chấm chéo, Đổi nhân sự nhanh & Cảnh báo SLA 48h (`KT-08, 09, 11, 14, 16` — 0 Migration) | **Thành** (BE) | **Hoàng** (FE EO & Evidence) | Sau `CT-8` |

### 3.2. Thứ Tự Ghép Nhánh (Merge Order) Chống Xung Đột

1. **Đợt 1 (4 nhánh làm song song ngay trên nền `87c78b39`, 0 Migration DB):** BE Thành (`Features/{OfficialExams,Appeals}`) và BE Tốt (`Features/QuestionBank`) không trùng tệp; FE Hải (màn TBM & `ExamPaperAuthoringDialog`) và FE Hoàng (Kho câu hỏi & Khảo thí/GV) không trùng tệp → ghép mượt vào `develop`.
2. **Đợt 2 (Hải merge Migration #31 `CT-1` · Tốt & Hoàng ghép `CT-2` · Thành & Hoàng ghép `CT-8` Khảo thí Phần 1):** Hải mở PR **Migration #31 (`CT-1`)**, Thành & Tốt review 3NF rồi merge; song song Thành hoàn tất BE **`CT-8`** (0 Migration, chỉ nằm trong `Features/OfficialExams` nên không chờ `CT-1`) và Hoàng nối FE Khảo thí `CT-8` ngay sau `CT-2`.
3. **Đợt 3 (3 luồng Web chạy song song sau `CT-1`):** Thành hoàn thiện 3 gói BE (`MF-01/02/05`) + FE `MF-05`; Hoàng làm FE `MF-01` (`CT-3`); Hải làm FE TBM `MOCK` Blueprint + SV `MF-02` (`CT-4`).
4. **Đợt 4:** Thành + Hoàng + Tốt triển khai đồng bộ `CT-6` (đóng băng trong ca + sửa 4 lỗi chéo `#6, #7, #8, #9`); song song Thành chốt `CT-7` (an ninh `MF-05` + dọn nhẹ) và Thành + Hoàng chốt `CT-9` (hậu kiểm không khóa sớm, chấm chéo, đổi Giám thị nhanh, SLA 48h).

### 3.3. Checklist Việc Riêng Của Từng Thành Viên (4 Gói Độc Lập)

#### Gói 1 — Nguyễn Quang Thành (Team Leader & Lead BE Architect)
- **Đợt 1 (Sửa lỗi BE `OfficialExams`, `Appeals` & Seeder — 0 Migration):**
  - [ ] `P0-1`: Đồng bộ `LecturerAudit.AuditedScore` trong `OfficialExamGradingWorker.cs` khi DLQ chấm bù AI thành công trên vé chưa khóa và câu chưa bị chấm tay đè.
  - [ ] `P0-2`: Mở khóa `UpdateRequest` tăng `RequiredSetCount` và bàn giao nối tiếp trong `ExamPreparationWorkflow.cs`, `GetExamPreparation.cs`, `ExamSetBankFeature.cs` (xóa `HandedOverAt` khi đợt thi quay về thiếu đề và cập nhật lại `HandedOverAt` khi bàn giao nối tiếp đủ số lượng); sửa `!scheduleChanged` ở `UpdateExamShiftCommandHandler.cs` (`L235`) và thêm `CheckDemandAsync` trong `UpdateExamTicketCommandHandler.cs`.
  - [ ] `P0-3`: Đưa `ExamQuestion.Items` + dấu vân tay `AudioObjectKey` vào `ExamSimilarityRules.cs`, `PaperBankRules.cs`, `GetBankCurationCandidatesQueryHandler.cs` và trả thêm `items[]` + `hasAudio`/`audioObjectKey` ở cả cột ứng viên trái và cột đối chiếu phải (`BankCurationCandidateDto` & `BankCurationSimilarityMatchDto`).
  - [ ] `P0-4`: Xóa 2 điều kiện `!IsSampleSet` trong `OfficialBlueprintsFeature.cs` (`L291-303`, `L1238-1254`) và dọn sạch Mức 2 các nhánh tạo/seed Đề mẫu ở BE & `DevelopmentDataSeeder*` (giữ cột DB ngủ yên `false`).
  - [ ] `P0-5`: Đồng bộ `OriginalEndTime` cho cả nhóm ca `SHARED_PER_SHIFT` khi kéo dài giờ kết thúc trong `UpdateExamShiftCommandHandler.cs`.
  - [ ] `P0-6` (`KT-01, KT-02, KT-10, KT-13, KT-15` BE): Chặn các thao tác thiết lập mới/mở ca/nhập SV/yêu cầu đề trên Học kỳ đã đóng hoặc đã qua `EndDate` (giữ mở chiều hậu kiểm/công bố/phúc khảo ca đã thi — `KT-01`); khóa đồng bộ Bước 1–4 khi đợt thi `concluded/cancelled` (`KT-02`); đồng bộ khóa vé vắng `[ABSENT] 0đ` trong `MarkAbsentTicketsCommandHandler.cs` để Khảo thí bấm chốt vắng không bị kẹt bước công bố (`KT-10`); mở fallback phân công Phúc khảo cho Trưởng BM hoặc GV cùng bộ môn kỳ trước khi môn trong kỳ chỉ có 1 GV (`KT-13`); cho phép dời `StartTime/EndTime` của ca chưa mở đề (`!IsExamPublished`) và `ExamDate` đợt thi kể cả khi vé nháp đã gắn đề (`KT-15`).
  - [ ] `P1-1`: Đưa `ExamAuthoringAssignments` vào `IsStructureReferencedAsync`, chặn lưu nháp/nộp/duyệt đề `v1` sau khi `SwitchBlueprint` sang `v2` (`409 ASSIGNMENT_BLUEPRINT_OUTDATED`), cho TBM đóng `SetCount` phân công `v1` cũ hoặc xóa phân công `v1` có `0` bộ đã nộp (tự lưu trữ mềm nháp tồn đọng).
  - [ ] `P1-2` (BE): Dọn/vô hiệu hóa câu gốc riêng lẻ mồ côi (kể cả câu tự soạn có `StructureId == null`) khi sửa thay thế hoặc xóa bộ đề nháp trong `ExamPaperRules.cs`.
  - [ ] `P1-5`: Kiểm tra `ShiftDuration < BlueprintDuration` (+ cảnh báo đệm `15–30p`) sớm ngay tại Handover, Tạo/Sửa ca, `AutoAllocateSessionStudents`, `GetExamShiftsQueryHandler` và `GetExamPreparation` (trả cảnh báo tham chiếu khung đề môn đang hoạt động ở Bước 2 chưa gắn khung đề, không mất cảnh báo sau khi reload danh sách ca).
  - [ ] `P1-6`: Khi `AI_ROLEPLAY` gặp `SKIPPED_SYSTEM_ERROR`, vẫn cho `OfficialExamGradingWorker.cs` chạy STT + chấm tham khảo các lượt đã nói, bật `IsSuspicious = true` + trả `GradingStatus`/`GradingFailureCode` sạch trên `AuditEvidence`, và chặn `FinalizeShiftGradingCommandHandler` tự khóa hàng loạt bài hội thoại AI lỗi giữa chừng khi chưa được Giám khảo chấm tay hoặc xác nhận riêng.
  - [ ] `P1-7`: Mở rộng `ExamReuseRules.cs` đếm độ lặp xuyên suốt `FE + RE` cùng `SemesterId` (chỉ kiểm tra trên các câu thực sự có mặt trong đợt đang cấu hình/bàn giao để không khóa oan đợt `RE` dùng câu mới); chặn nạp câu tự soạn `FE` vào kho dùng chung trong lúc học kỳ còn `RE`.
  - [ ] `P1-8`: Siết `context_source_slot_id` của `ORAL_REPRODUCTION` trong `OfficialBlueprintsFeature.cs` phải thuộc Section đứng trước hoàn toàn (`sourceSection.OrderIndex < currentSection.OrderIndex`, trả đúng mã `SLOT_DAG_CYCLE_OR_BACKWARD_REF`) và đợi nguồn STT xong trước khi chấm chéo.
- **Đợt 2:** Review PR Migration #31 (`CT-1`) của Hải; cập nhật Seeder câu luyện tập Tiếng Anh `Part 1–2–3` & Khung đề `MOCK`; triển khai **BE `CT-8` (Vận hành thực tế Khảo thí Phần 1 — 0 Migration)**: chuyển ca cho vé `SCHEDULED` chưa thi + API thu hồi Mở đề an toàn (`KT-03`), API hủy biên bản vé sự cố & cấp vé thi bù ca sau khác bộ đề (`KT-12`), trả thông tin Ngành `AcademicProgram` & lọc `SemesterId` trên `GetExamShifts` (`KT-04, KT-05`), cảnh báo ngoài lớp `FE` + cảnh báo SV đã Đạt `FE` ở `RE` + API lấy tự động danh sách SV Vắng/Chưa đạt từ `FE` (`KT-06`), API Công bố điểm toàn đợt & Xuất `.xlsx` tổng hợp toàn đợt (`KT-07`).
- **Đợt 3:** Triển khai BE `MF-01` (`CT-3`), BE `MF-02` (`CT-4`), Full-stack BE + FE `MF-05` (`CT-5`).
- **Đợt 4:** Triển khai BE đóng băng trong ca `MF-04` + Mục `#6` (`AttachSessionEvidence` nhận chứng cứ khi `FORWARDED`) + Mục `#8-BE` (đồng bộ `RecordingPolicy.CanReplace` cho từng turn `AI_ROLEPLAY`) + Mục `#9` (`RequestNextFollowUp`/`AI_UNAVAILABLE` nuôi bằng chứng sự cố) (`CT-6`); triển khai BE + FE cảnh báo an ninh `MF-05` + dọn nhẹ `MockExamsController`/`ReorganizeSessionShiftsCommandHandler` (`CT-7`); triển khai **BE `CT-9` (Vận hành thực tế Khảo thí Phần 2 — 0 Migration)**: API lưu xác nhận hậu kiểm `AUDITED` không khóa sớm `IsLocked = false` bảo toàn `OneWayLockInterceptor` (`KT-14`), dữ liệu cảnh báo chấm chéo lớp & gợi ý Giám khảo (`KT-08`), cờ trạng thái đợt thi đã hết giờ làm bài & dọn sạch mã tiếng Anh lẻ (`KT-11`), chỉ số quá hạn SLA `> 48h` cho Hậu kiểm/Phúc khảo (`KT-16`).

#### Gói 2 — Nguyễn Trọng Tốt (BE QuestionBank / AI, QA Lead & Desktop Kiosk Owner)
- **Đợt 1 (Sửa lỗi BE `QuestionBank`):**
  - [ ] `P1-3` (BE): Bắt buộc chạy `SlotPresentationRules.CheckQuestion` (`itemGroups`, `AI_ROLEPLAY` roles/cues, `ORAL_CLOZE_READ_ALOUD` có marker `[n:hint]` hợp lệ và khớp số câu con) tại `CreateDraftQuestionCommandHandler.cs`, `MutateQuestionCommand.cs` và `QuestionReviewRequestService.cs`.
  - [ ] `P2-1` (BE): Bổ sung ánh xạ và lưu `BandDescriptorsJson` trong `BatchApproveQuestionsCommandHandler.cs` (`L363-379`).
- **Đợt 2 (Trọng tâm — Sinh câu hỏi AI từ Học liệu gốc `CT-2`):**
  - [ ] Review PR Migration #31 (`CT-1`) của Hải về tương thích `QuestionBank` & `IntegrationTests`.
  - [ ] Xây dựng `POST /api/v1/questions/transcribe-stimulus-audio` (đọc private `audioObjectKey` từ R2, dùng `ResilientSpeechToTextService` / Gemini Multimodal trả bản chữ cho GV rà soát).
  - [ ] Nâng cấp dịch vụ sinh câu hỏi AI (`GeminiQuestionGenerationService` & `QuestionGenerationPrompt`) cho `SE` (Tiếng Việt theo `CLO + Bloom + Độ khó + Ảnh tùy chọn`) và `ENT / PEN` (100% Tiếng Anh theo `CEFR A1..B2 + CourseQuestionType + TBM Guidelines + Học liệu gốc Audio/Đoạn văn/Ảnh`) cho cả `PRACTICE` (`Part 1–2–3`, chặn Part 4) và `OFFICIAL` (`Part 1–4`).
  - [ ] Bổ sung Unit Test + PostgreSQL 16 Integration Test cho bộ sinh AI & kiểm định Kho câu hỏi.
- **Đợt 3:** Hỗ trợ kiểm tra chất lượng chấm STT/AI trên 4 dạng Tiếng Anh Web (xác nhận `MF-01/02/05` 0 gọi Azure Speech PA1).
- **Đợt 4 (Đồng bộ Backend ↔ Desktop Kiosk `oral-exam-desktop-kiosk` từ nền `adfd08e`):**
  - [ ] Cùng Thành chốt payload JSON đóng băng trong ca (`CT-6`) và đồng bộ hiển thị đồng hồ sau `RESUME_READY` + lý do `SYSTEM / ROOM_INFRASTRUCTURE / PERSONAL` trên Desktop Kiosk.
  - [ ] Sửa Mục `#7` (Desktop `App.tsx` / `offline-draft.ts`): Khi chạm `00:00` ở màn chọn lượt (`reviewing: true`), tự chốt nộp bản thu hoàn chỉnh gần nhất thay vì đánh `evidenceOnly: true` gây `0đ` oan.
  - [ ] Sửa Mục `#8` (phía Desktop `oral-exam-desktop-kiosk` — `App.tsx:3489`, `ExamScreen.tsx:776-782`): Không ép tắt bước sửa transcript 35% khi Roleplay `maxReRecordings >= 1` trên môn `VoiceWithTranscriptEdit`; thêm check `remainingAudioPlays === 0` + `.catch(...)` cho nút `"Nghe câu hỏi"`; cắt bỏ/hoãn ý tưởng nhảy sang làm Task khác lúc chờ AI Roleplay *(phần BE `RecordingPolicy.CanReplace` do Thành sửa ở `05_Source_Code` để không đụng file)*.

#### Gói 3 — Phạm Nguyễn Đăng Hải (DB Specialist & FE Trưởng BM / Thi thử `MF-02`)
- **Đợt 1 (Sửa lỗi FE Trưởng BM & Soạn đề — 0 Migration):**
  - [ ] `P0-2` (FE TBM): Mở lại thao tác bàn giao bổ sung / chọn thêm đề từ Kho cho phần `remainingNeeded > 0` trong `ExamPreparationDetailPage.tsx` (`L788-797`, `L874-883`) và `ExamBankDeliverySelector.tsx` (`L69-71`, `L253`).
  - [ ] `P0-3` (FE TBM): Hiển thị danh sách câu hỏi con (`items[]`) và huy hiệu tệp âm thanh (`hasAudio`) trên bảng đối chiếu lọc kho `CourseBankCurationPanel.tsx` (`L653-705`).
  - [ ] `P0-4` (FE TBM): Gỡ bỏ toàn bộ nút tạo, nhãn và hộp thoại "Bộ đề mẫu" (`IsSampleSet`) trên các màn hình Trưởng BM / Soạn đề.
  - [ ] `P1-1` (FE TBM): Thêm thao tác cho TBM chốt đóng số lượng (`SetCount`) phân công `v1` cũ sau khi đợt thi nâng lên Khung đề `v2` trên `ExamPreparationDetailPage.tsx`.
  - [ ] `P1-2` (FE Soạn đề): Sửa `savedQuestion(q)` trong `frontend/src/lib/examPaperAuthoring.ts` (`L827-833`) và `ExamPaperAuthoringDialog.tsx` (`L479-535`) truyền đúng `q.sourceQuestionId ?? q.questionId` cho câu tự soạn để chấm dứt lỗi `404` tạo câu mồ côi.
  - [ ] `P1-7` & `P1-8` (FE TBM): Hiển thị cảnh báo lý do khóa nạp kho trong cùng học kỳ (còn đợt `RE`), và lọc dropdown `contextSourceGlobalOrderIndex` trong `OfficialBlueprintEditorPanel.tsx` (`L1639-1662`) chỉ cho chọn các Slot thuộc **Phần (Section) đứng trước**.
- **Đợt 2 (Trọng tâm — Thiết kế & Tạo Migration #31 3NF `CT-1`):**
  - [ ] Triển khai trọn chuỗi `Entity ↔ OralExamDbContext ↔ EF Migration #31 ↔ PostgresSchemaReconciler` cho Kho Luyện tập Tiếng Anh 3NF (Mục 5.1), `0` pending model changes và pass full `Test-PostgresIntegration.ps1`.
- **Đợt 3 (FE Khung đề Thi thử & Luồng Thi thử `MF-02` Tiếng Anh `CT-4`):**
  - [ ] Cập nhật màn cấu hình Khung đề `MOCK` của Trưởng BM cho môn Tiếng Anh (`Part 1`, `Part 2.1`, `Part 2.2`, `Part 3`, tổng điểm `10.00`, ẩn hoàn toàn `Part 4`).
  - [ ] Nâng cấp `MockExamPage.tsx` và `MockExamSessionPage.tsx` hỗ trợ đủ 4 dạng Tiếng Anh (`Cloze` nói Mic, `Reading` nhiều ý nói Mic, `Listening` phát audio đề R2 private + nói Mic, `Writing` gõ luận) và giữ nguyên 100% giao diện môn `SE`.

#### Gói 4 — Lê Vũ Hoàng (Lead FE — Kho câu hỏi AI, Khảo thí, Luyện tập `MF-01` & Cảnh báo)
- **Đợt 1 (Sửa lỗi FE Kho câu hỏi, Khảo thí & GV):**
  - [ ] `P0-2` (FE EO): Mở lại nút cập nhật tăng `RequiredSetCount` trên `ExaminationOfficerExamDetailPage.tsx` (`L2458-2469`) khi phát sinh thêm thí sinh / tách ca sau đợt bàn giao đầu.
  - [ ] `P0-5` (FE EO): Đồng bộ gom nhóm ca trên `frontend/src/lib/shiftGroups.ts` (`L22-48`) và hộp thoại kéo dài giờ kết thúc cho nhóm ca `SHARED_PER_SHIFT` (`ENT/PEN`) khớp hoàn toàn với Backend.
  - [ ] `P0-6` (FE EO `KT-01, KT-02`): Trong hộp thoại Tạo đợt thi (`SingleShiftDialog.tsx`) và Yêu cầu đề theo kỳ (`RequestSemesterPreparationDialog.tsx`), chỉ cho phép chọn Học kỳ đang mở & chưa qua ngày kết thúc (bộ lọc tra cứu danh sách vẫn giữ học kỳ cũ kèm nhãn `(Đã đóng)`); trên `ExaminationOfficerExamDetailPage.tsx`, chuyển toàn bộ Bước 1–4 sang chế độ **Chỉ xem (Read-only)** khi đợt thi đã `concluded`, `cancelled` hoặc thuộc học kỳ đã đóng.
  - [ ] `P1-1` (FE GV): Cập nhật `ExamAuthoringPage.tsx` (`L284-293`, `L476-495`) ẩn badge đỏ *"Quá hạn"* cho phân công thuộc đợt thi đã bàn giao đủ hoặc đã đổi Khung đề `v2`.
  - [ ] `P1-3` (FE Kho câu hỏi): Đồng bộ kiểm tra và lưu `itemGroups`, vai diễn/gợi ý `AI_ROLEPLAY`, và đoạn văn `ORAL_CLOZE_READ_ALOUD` hợp lệ trên `CreateQuestionPage.tsx` (`L881-914`, `L1245-1255`), `EditQuestionDraftDialog.tsx` (`L697-717`, `L1189-1240`), `PaperPresentationFields.tsx` (`L37-53`) và `paperPresentation.ts` (`L52-62`).
  - [ ] `P1-5` (FE EO): Hiển thị cảnh báo sớm (`bufferWarning`) ngay trên `ExaminationOfficerExamDetailPage.tsx` (`L711-713`, `L1844-1873`) và hộp thoại Tạo/Sửa ca khi thời lượng ca ngắn hơn Khung đề hoặc thiếu khoảng đệm `15–30 phút`.
  - [ ] `P1-6` (FE EO Công bố): Cập nhật `ExaminationOfficerGradePublicationPage.tsx` (`L244-254`, `L388-398`) dựa trên trường `gradingStatus` / `gradingFailureCode` có cấu trúc để hiển thị đúng trạng thái *"Chờ Giám khảo chấm xác nhận bài gặp sự cố AI"* (hoặc gợi ý xếp thi bù khi `0` lượt nói) cho bài `AI_ROLEPLAY` đứt mạng AI giữa chừng.
- **Đợt 2 (FE Tạo câu hỏi AI từ Học liệu gốc `CT-2` & FE Vận hành thực tế Khảo thí Phần 1 `CT-8`):**
  - [ ] `CT-2`: Nâng cấp `CreateQuestionPage.tsx` & hộp thoại Sinh câu hỏi AI: chọn kho Luyện tập / Thi thật, chọn bậc `CEFR (A1..B2)` + `CourseQuestionType` cho Tiếng Anh (chặn 3 loại Part 4 khi chọn Kho Luyện tập), và luồng **"Đưa học liệu gốc lên trước"** (upload `.mp3/.wav` → gọi gỡ băng → hiện transcript cho GV rà sửa → bấm Sinh AI; hoặc dán bài đọc / tải ảnh trước khi sinh).
  - [ ] `CT-8` (`KT-03..07, KT-12`): Trên Cổng Khảo thí (`eoPortal.css` cô lập): (a) hộp thoại chuyển ca cho SV `SCHEDULED` chưa thi, nút *Thu hồi mở đề* khi phòng chưa ai điểm danh/gắn máy (`KT-03`), và thao tác *Hủy vé sự cố & Xếp thi bù sang ca sau* (`KT-12`); (b) bộ lọc **Ngành** đồng bộ trên 4 trang Khảo thí + chuyển đổi chế độ xem `Theo Môn học (gom FE/RE)` ↔ `Theo Đợt thi` (`KT-04`) và mặc định Dashboard theo Học kỳ đang mở (`KT-05`); (c) nhãn cảnh báo ngoài lớp ở `FE`, cảnh báo đỏ SV đã Đạt `FE` & nút *Lấy tự động SV Vắng/Chưa đạt từ đợt FE* ở `RE` (`KT-06`); (d) nút *Công bố điểm toàn đợt thi* & *Xuất Excel tổng hợp cả đợt* kèm cảnh báo khi công bố lẻ lúc còn ca chưa thi xong (`KT-07`).
- **Đợt 3 (FE Luyện tập `MF-01` Tiếng Anh `CT-3`):**
  - [ ] Nâng cấp `PracticePage.tsx` và `PracticeSessionPage.tsx`: tích chọn 1 hoặc nhiều **Loại câu hỏi** (`Part 1–2–3`); riêng **Điền khuyết** mở chuyển đổi **`Gõ từ vào ô trống (Text)`** ↔ **`Bấm Mic đọc to (Voice)`**; phát audio đề `Part 2.2` qua Presigned GET 5p; gõ bài luận `Part 3`; giữ nguyên môn `SE` và phòng *Live Voice AI*.
- **Đợt 4 (FE Khôi phục ca thi `CT-6`, Review UI `CT-7` & FE Khảo thí/Hậu kiểm Phần 2 `CT-9`):**
  - [ ] `CT-6` & `CT-7`: Bổ sung hộp kiểm *"Sự cố hạ tầng phòng thi / hệ thống"* (kèm ô nhập lý do bắt buộc `>= 15` ký tự và giải thích trực quan chế độ đóng băng vs giờ thực) trên `ExamRecoveryPanel.tsx` / `IncidentCenter.tsx`; review nhất quán UI cảnh báo `MF-05` cùng Thành.
  - [ ] `CT-9` (`KT-08, 09, 11, 14, 16`): Trên `AuditEvidencePage.tsx` tách rõ nút *"Lưu xác nhận hậu kiểm"* (`AUDITED`, sửa lại được) với nút *"Hoàn tất & Khóa sổ toàn ca"* có hộp đối chiếu điểm (`KT-14`); hiển thị nhãn cảnh báo chấm chéo lớp khi chọn Giám khảo (`KT-08`); gắn nút *Đổi Giám thị / Giám khảo* trực tiếp trên màn Giám sát phòng thi (`KT-09`); đồng bộ nhãn trạng thái *"Chờ hậu kiểm / Chờ công bố điểm"* & cảnh báo quá hạn SLA `> 48h` trên Dashboard/Công bố/Phúc khảo (`KT-11, KT-16`).

---

## PHẦN 4 — ĐẶC TẢ KỸ THUẬT CHI TIẾT 12 HẠNG MỤC SỬA LỖI & KHÓA AN TOÀN (ĐỢT 1 — 0 MIGRATION DB)

### `P0-1` — Đồng bộ điểm Hậu kiểm theo Phòng thi khi DLQ chấm bù AI xong câu lỗi
- **Phụ trách:** Nguyễn Quang Thành (BE).
- **Tọa độ:** `backend/src/Application/Features/OfficialExams/Commands/OverrideExamScore/OverrideExamScoreCommandHandler.cs` (`L189-209`, `L438-473`), `backend/src/API/Workers/OfficialExamGradingWorker.cs` (`L1344-1353`, `L1664-1748`), `frontend/src/pages/lecturer/AuditEvidencePage.tsx` (`L761-885`).
- **Nguyên nhân gốc:** Khi vé có 1 câu `failed` (chờ DLQ) và Giám khảo chấm tay sớm câu khác trên cùng vé, `OverrideExamScoreCommandHandler` tạo `LecturerAudit` tính câu `failed` là `0m`. Lúc DLQ chạy lại chấm AI thành công câu `failed`, worker chỉ cập nhật `submission.AiScore`/`GradingStatus = "ai_graded"` mà không tính lại `ticket.LecturerAudit.AuditedScore`.
- **Cách sửa:** Không chặn Giám khảo chấm tay câu `failed`. Tại `OfficialExamGradingWorker.PersistGradedSubmissionUnderTicketLockAsync`, sau khi lưu điểm AI cho câu vừa chấm bù xong, nếu `ticket.LecturerAudit != null && !ticket.IsLocked` và bài nộp chưa bị chấm tay đè (`submission.GradingStatus != "audited"`), gọi lại `OfficialExamScoreAggregator.ComputeWeightedTicketFinalScore(..., treatEmptyAsZero: true)` cập nhật `ticket.LecturerAudit.AuditedScore` và `OriginalAiScore`.
- **Kiểm thử nghiệm thu:** Vé 2 câu (`Câu 1` chấm tay, `Câu 2` ban đầu `failed` → `AuditedScore` giảm) → chạy lại worker chấm `Câu 2` thành công → `AuditedScore` tự tăng chuẩn theo trọng số; nếu `Câu 2` đã bị chấm tay đè hoặc vé đã `IsLocked = true` thì giữ nguyên không ghi đè.

### `P0-2` — Mở khóa tăng `RequiredSetCount` & bàn giao bộ đề bổ sung nối tiếp
- **Phụ trách:** Nguyễn Quang Thành (BE) · Phạm Nguyễn Đăng Hải (FE TBM) · Lê Vũ Hoàng (FE EO).
- **Tọa độ:** `ExamPreparationWorkflow.cs` (`L83-88`, `L583-585`, `L857-860`), `GetExamPreparation.cs` (`L376-377`), `ExamSetBankFeature.cs` (`L759-765`, `L943-961`), `UpdateExamShiftCommandHandler.cs` (`L235`), `UpdateExamTicketCommandHandler.cs` (`L294-398`), `ExaminationOfficerExamDetailPage.tsx` (`L2458-2469`), `ExamPreparationDetailPage.tsx` (`L788-797`, `L874-883`), `ExamBankDeliverySelector.tsx` (`L69-71`, `L253`).
- **Cách sửa:**
  1. Cho phép EO `UpdateRequest` tăng `RequiredSetCount` khi `newRequiredSetCount > activeDeliveredSetCount` (mở lại nhu cầu bàn giao bổ sung `remainingNeeded = RequiredSetCount - activeDeliveredSetCount`, xóa mốc `session.HandedOverAt = null` khi đợt thi quay về trạng thái chưa giao đủ đề, giữ nguyên các bộ đề đã bàn giao đợt trước, cấm giảm thấp hơn số bộ đang bàn giao/đã gắn vé).
  2. Cho phép TBM giao soạn thêm hoặc chọn thêm bộ đề từ Kho bàn giao nối tiếp đúng phần `remainingNeeded > 0` (vẫn chống trùng cùng kỳ); khi tổng số đề đang bàn giao đạt đủ `RequiredSetCount` thì cập nhật lại `session.HandedOverAt = now` (ngược lại khi `RevokeHandedOverSessionSet` thu hồi làm `activeDeliveredCount < RequiredSetCount` thì đặt `session.HandedOverAt = null`).
  3. Sửa dấu `!scheduleChanged` → `scheduleChanged` tại `UpdateExamShiftCommandHandler.cs#L235`; thêm kiểm tra `ExamSetAllocationPlan.CheckDemandAsync` trong `UpdateExamTicketCommandHandler.cs`.
  4. Mở khóa nút cập nhật tăng số bộ đề trên màn EO và khu vực bàn giao bổ sung trên màn TBM khi `remainingNeeded > 0`.

### `P0-3` — Đưa danh sách câu hỏi con (`Items`) & khóa Audio vào bộ đo độ trùng Bộ đề / Lọc kho
- **Phụ trách:** Nguyễn Quang Thành (BE) · Phạm Nguyễn Đăng Hải (FE TBM).
- **Tọa độ:** `ExamSimilarityRules.cs` (`L18-32`, `L49-67`, `L118-129`), `PaperBankRules.cs` (`L14-38`), `GetBankCurationCandidatesQueryHandler.cs` (`L58-75`, `L145-148`, `L244-265`), `CourseBankCurationPanel.tsx` (`L653-705`).
- **Cách sửa:** Eager-load `.Include(q => q.Items)` và ghép theo thứ tự `OrderIndex` toàn bộ `Item.PromptText` + `Item.ExpectedAnswer` cùng dấu vân tay `AudioObjectKey` vào chuỗi so khớp trigram (tránh báo đỏ giả 100% ở bài Nghe chung lời dẫn và bắt trúng câu chép toàn bộ 5 câu con). Trả thêm `items[]` + `hasAudio`/`audioObjectKey` trong `BankCurationCandidateDto` và hiển thị bảng đối chiếu câu con + nút nghe thử qua `audio-preview-url` 5p trên `CourseBankCurationPanel.tsx`.

### `P0-4` — Dọn sạch "Bộ đề mẫu" (`IsSampleSet`) Mức 2 & Dứt điểm lỗi `500` (`23503`) lưu Khung đề
- **Phụ trách:** Nguyễn Quang Thành (BE & Seeder) · Phạm Nguyễn Đăng Hải (FE TBM).
- **Tọa độ:** `OfficialBlueprintsFeature.cs` (`L291-303`, `L1238-1254`), `ExamPreparationWorkflow.cs` (`L1087-1095`), `CreateExamSetCommandHandler.cs` (`L37`), `ExamSetDtos.cs`, `DevelopmentDataSeeder*.cs` và các UI Đề mẫu trên FE.
- **Cách sửa:** Xóa 2 điều kiện loại trừ `!x.IsSampleSet` trong `OfficialBlueprintHelpers.IsReferencedAsync` (đảm bảo mọi bộ đề tham chiếu đều kích hoạt auto-version `v1 → v2` an toàn, chấm dứt lỗi FK `23503`). Dọn sạch các nhánh tạo mới/lọc/hiển thị/seed Đề mẫu ở BE, Seeder và FE; giữ nguyên cột vật lý `exam_sets.is_sample_set = false` ngủ yên để không đẻ Migration xóa cột ở Đợt 1.

### `P0-5` — Đồng bộ mốc giờ gom nhóm ca Tiếng Anh (`SHARED_PER_SHIFT`) khi kéo dài giờ phòng thi
- **Phụ trách:** Nguyễn Quang Thành (BE) · Lê Vũ Hoàng (FE Khảo thí).
- **Tọa độ:** `UpdateExamShiftCommandHandler.cs` (`L194-260`), `BatchOpenExamShiftsCommandHandler.cs` (`L285-308`), `ExamSetAllocationPlan.cs` (`L58-93`), `frontend/src/lib/shiftGroups.ts` (`L22-48`).
- **Cách sửa:** Với đợt thi `SHARED_PER_SHIFT`, khi kéo dài `EndTime` trước lúc mở thi (`SCHEDULED`), đồng bộ cập nhật cả `EndTime` và `OriginalEndTime` cho toàn bộ phòng thuộc cùng nhóm ca `(OriginalStartTime, OriginalEndTime)` (kèm kiểm tra trùng lịch giám thị/giám khảo và giãn cách ca kế tiếp). Đồng bộ `shiftGroups.ts` gom theo `(originalStartTime ?? startTime, originalEndTime ?? endTime)`.

### `P0-6` — Khóa an toàn Học kỳ đóng / Đợt đã kết thúc, Chốt vắng khóa vé, Fallback Phúc khảo môn 1 GV & Dời lịch trước Mở đề (`KT-01, KT-02, KT-10, KT-13, KT-15`)
- **Phụ trách:** Nguyễn Quang Thành (BE `OfficialExams` & `Appeals`) · Lê Vũ Hoàng (FE EO Read-only `KT-01, KT-02`).
- **Tọa độ:** `OfficialExamSchedulingHelper.cs` (`L63-94`), `CreateOfficialExamSessionCommandHandler.cs` (`L96-118`), `UpdateOfficialExamSessionCommandHandler.cs` (`L64-112`), `UpdateExamShiftCommandHandler.cs` (`L297-310`), `CommitSessionCandidateImportCommandHandler.cs`, `ManualSessionCandidatesFeature.cs`, `AutoAllocateSessionStudentsCommandHandler.cs`, `ExamPreparationWorkflow.cs`, `MarkAbsentTicketsCommandHandler.cs` (`L139-160`), `AssignAppealLecturerCommandHandler.cs` (`L60-125`), `BatchAssignAppealsCommandHandler.cs`, `GetAppealAllocationProposalQueryHandler.cs` (`L125-210`), `SingleShiftDialog.tsx`, `RequestSemesterPreparationDialog.tsx`, `ExaminationOfficerExamDetailPage.tsx`.
- **Cách sửa (0 Migration DB):**
  1. **`KT-01` (Khóa chiều thiết lập mới trên Học kỳ đã đóng / đã qua `EndDate`, giữ mở chiều chấm & phúc khảo):** Bổ sung helper kiểm tra học kỳ mở cho các thao tác thiết lập mới (`semester.IsActive && todayVn <= semester.EndDate`, trả `422 SEMESTER_CLOSED_OR_ENDED`) áp dụng cho *Tạo/Sửa đợt thi, Mở/Sửa/Tách-Gộp ca, Nhập/Thêm/Xóa DSSV, Chia phòng, Gán/Sửa vé và Yêu cầu chuẩn bị đề mới*. **Tuyệt đối KHÔNG chặn** *Hậu kiểm, Chốt vắng, Công bố điểm, Xuất biên bản `.xlsx`/PDF và Phúc khảo* của các ca đã thi trong học kỳ vừa khép ngày `EndDate`. Trên UI, hộp thoại tạo mới chỉ liệt kê học kỳ đang mở & chưa hết hạn; bộ lọc tra cứu giữ đủ học kỳ cũ kèm nhãn `(Đã đóng)`.
  2. **`KT-02` (Khóa đồng bộ Bước 1–4 khi đợt thi đã kết thúc hoặc đã hủy):** Chặn đồng bộ `409 SESSION_CONCLUDED_OR_CANCELLED` trên mọi lệnh ghi Bước 1–4 ở Backend và chuyển toàn bộ Bước 1–4 trên `ExaminationOfficerExamDetailPage.tsx` sang chế độ **Chỉ xem (Read-only)** khi `session.Status is "concluded" or "cancelled"` hoặc học kỳ đã đóng.
  3. **`KT-10` (Chốt Vắng thi `0đ` không làm kẹt bước khóa vé/công bố):** Trong `MarkAbsentTicketsCommandHandler.cs`, khi ca thi đã kết thúc ân hạn nộp bài và Cán bộ Khảo thí (hoặc Giám khảo) bấm chốt vắng cho các vé `SCHEDULED` không có bài làm, đồng thời khóa luôn phiếu vắng (`ticket.IsLocked = true`, `ticket.Status = ExamTicketStatus.Locked`, `audit.IsLocked = true`) để Khảo thí không bị kẹt cứng phải gọi lại Giảng viên chỉ để khóa vé vắng trước lúc công bố điểm.
  4. **`KT-13` (Mở fallback phân công Phúc khảo ở môn chỉ có 1 Giảng viên trong học kỳ):** Trong `GetAppealAllocationProposalQueryHandler`, `AssignAppealLecturerCommandHandler` và `BatchAssignAppealsCommandHandler`, giữ ưu tiên số 1 cho Giảng viên độc lập dạy môn đó trong cùng học kỳ; **khi môn trong kỳ không còn giảng viên độc lập thứ 2 (`0` ứng viên cùng kỳ)**, cho phép phân công **(a) Trưởng bộ môn phụ trách môn/ngành đó** hoặc **(b) Giảng viên đang hoạt động từng được phân công môn đó ở các học kỳ trước**, miễn người đó **không trùng** Giám khảo ca thi (`Shift.ExaminerUserId`) và **không trùng** người hậu kiểm vé ban đầu (`LecturerAudit.LecturerId`).
  5. **`KT-15` (Cho phép dời ngày/giờ ca thi trước khi Mở đề kể cả khi vé nháp đã gắn sẵn đề):** Trong `UpdateExamShiftCommandHandler.cs`, bỏ chặn đổi `StartTime` do `hasPapers` khi phòng thi vẫn `SCHEDULED`, **chưa mở đề (`!IsExamPublished && !PublishedAt.HasValue`)** và chưa có bất kỳ hoạt động dự thi nào (`!HasProtectedTicketActivityAsync`); với môn `SHARED_PER_SHIFT` đồng bộ mốc `(OriginalStartTime, OriginalEndTime)` cho cả nhóm phòng cùng ca (kèm kiểm tra trùng lịch tất cả phòng anh em). Trong `UpdateOfficialExamSessionCommandHandler.cs`, cho phép cập nhật `ExamDate` khi đợt thi chưa có ca nào mở đề hoặc bắt đầu thi.

### `P1-1` — Xử lý phân công soạn đề cũ khi đợt thi nâng Khung đề `v1 → v2`
- **Phụ trách:** Nguyễn Quang Thành (BE) · Phạm Nguyễn Đăng Hải (FE TBM) · Lê Vũ Hoàng (FE GV).
- **Tọa độ:** `ExamPreparationWorkflow.cs` (`L283-327`, `L454-475`, `L522-556`, `L653-665`, `L1343-1346`, `L1399-1408`), `SubmitExamAssignmentCommand.cs` (`L36-56`), `ApproveExamSetCommandHandler.cs` (`L42-131`), `ExamAuthoringPage.tsx` (`L284-293`, `L476-495`), `ExamPaperAuthoringDialog.tsx` (`L411-567`).
- **Cách sửa:** Đưa `ExamAuthoringAssignments` vào `IsStructureReferencedAsync`; sau khi `SwitchBlueprint` (`v1 → v2`), chặn nộp/duyệt mới trên phân công `v1` bằng `409 ASSIGNMENT_BLUEPRINT_OUTDATED`, cho phép TBM chốt đóng `SetCount` phân công `v1` về đúng số đề đã nộp trước đó, và gỡ badge đỏ *"Quá hạn"* giả trên `ExamAuthoringPage.tsx`.

### `P1-2` — Chặn đẻ câu hỏi mồ côi khi sửa Bộ đề nháp
- **Phụ trách:** Phạm Nguyễn Đăng Hải (FE Soạn đề) · Nguyễn Quang Thành (BE).
- **Tọa độ:** `frontend/src/lib/examPaperAuthoring.ts` (`L827-833`), `ExamPaperAuthoringDialog.tsx` (`L479-535`), `ExamPaperRules.cs` (`L951-977`).
- **Cách sửa:** Trong `savedQuestion(q)`, với câu tự soạn (`!q.fromBank`), gán `id: q.sourceQuestionId ?? q.questionId` thay vì ID bản `PaperCopy` để gọi đúng `updateDraft`. Ở BE (`ExamPaperRules.cs`), khi thay thế câu hoặc xóa bộ đề nháp, tự động dọn/vô hiệu hóa câu gốc riêng lẻ mồ côi không còn bộ đề nào tham chiếu.

### `P1-3` & `P2-1` — Đồng bộ kiểm định câu lẻ ngoài Kho đề & Lưu đủ `BandDescriptorsJson` khi duyệt lô
- **Phụ trách:** Nguyễn Trọng Tốt (BE `QuestionBank`) · Lê Vũ Hoàng (FE Kho câu hỏi).
- **Tọa độ:** `CreateQuestionPage.tsx` (`L881-914`, `L1245-1255`), `EditQuestionDraftDialog.tsx` (`L697-717`, `L1189-1240`), `PaperPresentationFields.tsx` (`L37-53`), `paperPresentation.ts` (`L52-62`), `CreateDraftQuestionCommandHandler.cs`, `MutateQuestionCommand.cs`, `QuestionReviewRequestService.cs`, `BatchApproveQuestionsCommandHandler.cs` (`L363-379`).
- **Cách sửa:** Áp dụng đủ `SlotPresentationRules.CheckQuestion` (`itemGroups`, vai diễn/cues `AI_ROLEPLAY`, marker `[n:hint]` hợp lệ cho `ORAL_CLOZE_READ_ALOUD`) ngay lúc soạn/sửa/gửi duyệt câu lẻ ngoài Kho đề ở cả BE và FE; bổ sung lưu `BandDescriptorsJson` trong `BatchApproveQuestionsCommandHandler.cs` (`L363-379`).

### `P1-5` — Cảnh báo & chặn sớm khi thời lượng Ca thi ngắn hơn Khung đề (+ khoảng đệm ca)
- **Phụ trách:** Nguyễn Quang Thành (BE) · Lê Vũ Hoàng (FE Khảo thí).
- **Tọa độ:** `PublishExamShiftCommandHandler.cs` (`L89-99`), `ExamPreparationWorkflow.cs` (`L815-922`), `AutoAllocateSessionStudentsCommandHandler.cs` (`L194-275`), `ImportExamRosterHandlers.cs` (`L66-69`), `GetExamShiftsQueryHandler.cs` (`L155-205`), `GetExamPreparation.cs` (`L325-340`), `ExaminationOfficerExamDetailPage.tsx` (`L711-713`, `L1844-1873`).
- **Cách sửa:** Kiểm tra sớm `ShiftDuration >= BlueprintTotalMinutes` ngay tại Tạo/Sửa ca, Bàn giao và `AutoAllocateSessionStudents` (khi đợt đã gắn Khung đề/Bộ đề → trả `422 SHIFT_DURATION_SHORTER_THAN_BLUEPRINT`; khi mở ca sớm ở Bước 2 chưa gắn Khung đề → đối chiếu Khung đề chính thức đang hoạt động của môn để trả cảnh báo tư vấn không chặn); bổ sung `bufferWarning` khi `ShiftDuration < BlueprintTotalMinutes + 15` (khuyến nghị đệm `15–30 phút`) trên cả kết quả Tạo/Tách ca, `GetExamShiftsQueryHandler` (không bị mất cảnh báo sau khi reload hoặc sửa ca) và `GetExamPreparation` (kể cả khi ca tạo sớm ngắn hơn khung đề).

### `P1-6` — Xử lý công bằng khi `AI_ROLEPLAY` lỗi mạng AI giữa chừng (`SKIPPED_SYSTEM_ERROR`)
- **Phụ trách:** Nguyễn Quang Thành (BE) · Lê Vũ Hoàng (FE Khảo thí).
- **Tọa độ:** `GenerateOfficialExamFollowUpCommandHandler.cs` (`L1201-1221`), `OfficialExamGradingWorker.cs` (`L1310-1370`), `AuditEvidenceItemBuilder.cs`, `FinalizeShiftGradingCommandHandler.cs` (`L184-215`), `GetShiftOverviewQueryHandler.cs` (`L301-321`), `ExaminationOfficerGradePublicationPage.tsx` (`L244-254`, `L388-398`).
- **Cách sửa:** Không đóng sớm `GradingJob = "completed"` với `AiScore = null`. Để `OfficialExamGradingWorker` chạy Whisper STT và chấm AI tham khảo trên các lượt đã nói hợp lệ, bật `IsSuspicious = true` với nhãn `[LỖI AI HỆ THỐNG: Mới thực hiện X/Y lượt hội thoại — Cần Giám khảo chấm xác nhận]` (0 lượt nói thì giữ trạng thái `failed` với mã cấu trúc `GradingFailureCode = "AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE"` gợi ý xếp thi bù). Chặn `FinalizeShiftGradingCommandHandler` tự động khóa hàng loạt bài hội thoại AI lỗi giữa chừng (`409 AI_ROLEPLAY_OUTAGE_REVIEW_REQUIRED`) cho tới khi Giám khảo mở bài đó chấm tay hoặc khóa xác nhận riêng. Trên `ExaminationOfficerGradePublicationPage.tsx`, đọc trường cấu trúc `gradingStatus`/`gradingFailureCode` để hiển thị đúng trạng thái chờ Giám khảo xác nhận thay vì *"Đợi hàng đợi AI / DLQ"*.

### `P1-7` & `P1-8` — Chống lặp câu xuyên suốt `FE + RE` cùng học kỳ & Khóa Slot nguồn `ORAL_REPRODUCTION` ở Phần trước
- **Phụ trách:** Nguyễn Quang Thành (BE) · Phạm Nguyễn Đăng Hải (FE TBM).
- **Tọa độ:** `ExamReuseRules.cs` (`L61-97`, `L166-255`), `CurateExamQuestionBankCommandHandler.cs` (`L77-127`), `OfficialBlueprintsFeature.cs` (`L1096-1144`), `OfficialBlueprintEditorPanel.tsx` (`L1639-1662`), `SubmitOfficialQuestionAnswerCommandHandler.cs` (`L729-741`), `OfficialExamGradingWorker.cs`.
- **Cách sửa:** (`P1-7`) Đếm tỷ lệ lặp câu trên tất cả đợt `FE` + `RE` đã bàn giao trong cùng `CourseId + SemesterId`, và chặn nạp câu tự soạn đợt `FE` vào kho dùng chung khi học kỳ còn đợt `RE` chưa xong. (`P1-8`) Bắt buộc `contextSourceSlotId` của `ORAL_REPRODUCTION` (`CROSS_BLOCK_CHECK`) thuộc Phần (`Section`) đứng trước hoàn toàn (`sourceSection.OrderIndex < targetSection.OrderIndex`) và worker chấm chéo đợi câu nguồn gỡ băng xong mới chấm.

---

## PHẦN 5 — ĐẶC TẢ KỸ THUẬT CHI TIẾT 9 HẠNG MỤC CẢI TIẾN & NÂNG CẤP (ĐỢT 2 → ĐỢT 4)

### `CT-1` (Đợt 2) — Mở rộng CSDL 3NF Kho Luyện tập cho Hệ sinh thái Tiếng Anh (`Migration #31`)
- **Phụ trách:** Phạm Nguyễn Đăng Hải (DB Specialist) — Thành & Tốt review trước khi merge.
- **Lược đồ chi tiết chuẩn 3NF (1 Migration tiến lên duy nhất `#31`, 0 phá vỡ môn `SE`):**
  1. **Mở rộng `practice_questions` (`+3` cột additive):**
     - `question_type_id UUID NULL` — Composite FK `(question_type_id, course_id)` → `course_question_types(id, course_id)` (`ON DELETE RESTRICT`).
     - `audio_object_key VARCHAR(512) NULL` — private R2 key cho băng nghe GV (`Part 2.2`, cấm URL public).
     - `authoring_config_json JSONB NULL` — `CHECK (authoring_config_json IS NULL OR octet_length(authoring_config_json::text) <= 8192)`.
     - Giữ `clo_id` + `CHECK (clo_id IS NOT NULL OR question_type_id IS NOT NULL)` (môn `SE` bắt buộc `clo_id`, môn `ENT/PEN` bắt buộc `question_type_id` thuộc `Part 1–2–3`; chặn cứng 3 loại Part 4 bằng `422 PART4_ARCHETYPE_NOT_ALLOWED_IN_PRACTICE_BANK`).
  2. **Tạo bảng con 3NF mới `practice_question_items` (Bảng #58):**
     - `id UUID PK`, `practice_question_id UUID NOT NULL REFERENCES practice_questions(id) ON DELETE CASCADE`, `order_index INT NOT NULL CHECK (order_index >= 1)`, `prompt_text TEXT NOT NULL`, `expected_answer TEXT NOT NULL`, `scoring_notes TEXT NULL`, `internal_weight NUMERIC(6,4) NOT NULL DEFAULT 1.0000 CHECK (internal_weight > 0)`, `created_at TIMESTAMPTZ NOT NULL`, `updated_at TIMESTAMPTZ NOT NULL`.
     - `UNIQUE (practice_question_id, order_index)` và `UNIQUE (id, practice_question_id)` (phục vụ Composite FK). Không có `rubric_id` riêng (giữ bất biến `1 PracticeQuestion = 1 Rubric gốc ∑ = 10.0`).
  3. **Mở rộng 3 bảng bài nộp Web (`practice_answers`, `mock_exam_answers`, `in_class_exam_submissions`):**
     - Thêm `question_item_id UUID NULL` + Composite FK `(question_item_id, question_id)` → `practice_question_items(id, practice_question_id)` (`ON DELETE RESTRICT`).
     - Thêm `input_modality VARCHAR(16) NOT NULL DEFAULT 'VOICE' CHECK (input_modality IN ('VOICE', 'TEXT'))`.
     - Cập nhật unique index chống nộp trùng sang PG 16 `NULLS NOT DISTINCT` kèm `question_item_id`.
  4. **Khung đề `MOCK` 2 tầng & Bảng con 3NF cho `MF-05` Tiếng Anh:**
     - `exam_structures` (`structure_kind = 'MOCK'`) tái sử dụng `exam_structure_sections` + `exam_structure_slots` (chỉ `Part 1–2–3`, tổng điểm `10.00`).
     - Tạo `in_class_shift_type_allocations` (`id UUID PK`, `shift_id UUID NOT NULL REFERENCES in_class_exam_shifts(id) ON DELETE CASCADE`, `question_type_id UUID NOT NULL REFERENCES course_question_types(id) ON DELETE RESTRICT`, `question_count INT NOT NULL CHECK (question_count BETWEEN 1 AND 10)`, `UNIQUE (shift_id, question_type_id)`) và `in_class_shift_selected_questions` (`shift_id UUID NOT NULL`, `practice_question_id UUID NOT NULL`, `PRIMARY KEY (shift_id, practice_question_id)`).
     - Mở rộng CHECK `pool_mode` trên `in_class_exam_shifts` thêm giá trị `'QUESTION_TYPES'`.
  5. **Đồng bộ bắt buộc:** `OralExamDbContext.cs`, `PostgresSchemaReconciler.cs` (probe đầy đủ bảng/cột/FK mới), và `DevelopmentDataSeeder` (seed câu hỏi `ENT` `Part 1–2–3` + Khung đề `MOCK`).

### `CT-2` (Đợt 2) — Sinh câu hỏi AI "Đưa học liệu gốc lên trước" (`SE` + `ENT-Đầy đủ`)
- **Phụ trách:** Nguyễn Trọng Tốt (BE AI & QuestionBank) · Lê Vũ Hoàng (FE `CreateQuestionPage`).
- **Hợp đồng API & Luồng:**
  - `SE`: Giữ nguyên sinh 100% Tiếng Việt (`CLO + Bloom + Độ khó + Chủ đề + Ảnh sơ đồ tùy chọn`).
  - `ENT / PEN`: Sinh **100% Tiếng Anh** cho cả `targetBank = "PRACTICE"` (chặn Part 4) và `targetBank = "OFFICIAL"` (`Part 1–4`), đầu vào gồm `courseId`, `targetBank`, `questionTypeId`, `cefrLevel` (`A1 | A2 | B1 | B2`), `topic`, `subItemCount`, `sourcePassage?`, `audioObjectKey?`, `verifiedTranscript?`, `imageObjectKey?` + tự nạp `AuthoringGuidelineNotes`/`ScoringRuleNotes` của Trưởng BM.
  - **Bài Nghe (`Part 2.2`, `Part 4C`):** Upload `.mp3/.wav` (`POST /api/v1/questions/upload-audio`) → gọi **`POST /api/v1/questions/transcribe-stimulus-audio`** `{ courseId, audioObjectKey }` (dùng `ResilientSpeechToTextService` / Gemini Multimodal) → hiện transcript cho GV rà sửa → bấm Sinh AI kèm `(audioObjectKey, verifiedTranscript)` (thiếu trả `422 AUDIO_SOURCE_REQUIRED`).
  - **Bài Đọc / Điền khuyết / Ảnh:** Bám tuyệt đối `sourcePassage` / `imageObjectKey` nếu GV cung cấp (Cloze sinh đúng `[1:h___]..[5:h___]` khớp `items[]`); chỉ tự viết đoạn văn mới khi để trống học liệu và nhập Chủ đề.
  - **Viết luận & `AI_ROLEPLAY` (chỉ Kho Thi thật):** Sinh đầy đủ `authoringConfigJson` (`studentRole`, `examinerRole`, `cues[]`) khớp kiểm định `P1-3` + Rubric Band CEFR `10.0`.

### `CT-3` (Đợt 3) — Luyện tập `MF-01` Tiếng Anh chọn Loại câu hỏi & Điền khuyết Text / Mic
- **Phụ trách:** Nguyễn Quang Thành (BE `Practice`) · Lê Vũ Hoàng (FE `PracticePage` / `PracticeSessionPage`).
- **Đặc tả:** Sinh viên tích chọn `questionTypeIds[]` thuộc `Part 1–2–3` (ẩn Part 4). Riêng **Điền khuyết** có nút đổi **`Gõ từ (TEXT)`** ↔ **`Bấm Mic đọc to (VOICE)`**: `TEXT` chấm đối chiếu từ chuẩn hóa không cần STT; `VOICE` dùng STT hiện có đối chiếu từ mục tiêu (`Zero-R2`, **0 gọi Azure Speech PA1**). `Part 2.1` / `Part 2.2` (nghe audio đề qua Presigned GET 5p) dùng Mic `Zero-R2`; `Part 3` dùng khung gõ bài luận (`TEXT_RUBRIC`); phòng *Live Voice AI* giữ song song.

### `CT-4` (Đợt 3) — Thi thử `MF-02` Tiếng Anh theo Khung đề `Part 1 → Part 2 → Part 3`
- **Phụ trách:** Nguyễn Quang Thành (BE `MockExams`) · Phạm Nguyễn Đăng Hải (FE TBM & `MF-02`).
- **Đặc tả:** TBM cấu hình Khung đề `MOCK` Tiếng Anh gồm `Part 1 (Cloze) → Part 2 (2.1 Đọc + 2.2 Nghe) → Part 3 (Viết luận)` tổng `10.00` (chặn Part 4). `StartMockExam` giữ Enrollment `403`, hạn ngạch ngày GMT+7 `429`, **không giám sát anti-cheat**, tự lắp 1 bộ đề ngẫu nhiên từ `practice_questions` + `practice_question_items` (thiếu trả `409 MOCK_BANK_INSUFFICIENT`). Cloze & Phần 2 bắt buộc Mic (`Zero-R2`, 0 gọi Azure `F0`), Phần 3 gõ bài luận; trả Scorecard chi tiết theo Phần / Loại câu hỏi.

### `CT-5` (Đợt 3) — Thi trên lớp `MF-05` Tiếng Anh theo Loại câu hỏi & Số lượng
- **Phụ trách:** Nguyễn Quang Thành (Full-stack BE + FE `InClassShifts`).
- **Đặc tả:** Chỉ `Class.LecturerId` tạo ca. Mở `poolMode = "QUESTION_TYPES"` cho môn Tiếng Anh: GV tích chọn Loại câu hỏi (`Part 1–2–3`) + số bài mỗi loại (`in_class_shift_type_allocations`) + thời lượng (tùy chọn lọc giỏ câu đã duyệt `in_class_shift_selected_questions`), **không sửa Khung đề TBM** và **không phát câu nháp chưa duyệt**. `pool-stats` kiểm tra đủ câu theo từng loại (`422` nếu thiếu); SV vào ca bằng TOTP 5p được bốc chống trùng, Persist First `< 100ms` (`Zero-R2`), chấm ngầm `x12` qua `InClassShiftHub`, GV hậu kiểm và bấm `finalize-grades` (`FINALIZED`, `is_locked = true`).

### `CT-6` (Đợt 4) — Khôi phục phiên thi thật `MF-04` kiểu "Đóng băng trong lòng Ca thi" + Mục `#6–#9`
- **Phụ trách:** Nguyễn Quang Thành (BE) · Lê Vũ Hoàng (FE EO) · Nguyễn Trọng Tốt (Desktop `oral-exam-desktop-kiosk` `#7/#8` & đồng bộ hợp đồng).
- **Đặc tả:**
  1. **Trần cứng `Shift.EndTime` + Đệm trong ca `15–30p`:** Giờ đóng ca cố định, không bao giờ lấn sang ca sau (giữ riêng 2 phút ân hạn đẩy file cuối ca).
  2. **Đóng băng khi `SYSTEM` hoặc `ROOM_INFRASTRUCTURE`:** Nâng cấp `ExamServiceFaultMiddleware` giữ cửa sổ bằng chứng đợt lỗi gần nhất (không xóa sạch chỉ vì 1 request lẻ thông trước lúc `FORWARD`; bao gồm `RequestNextFollowUp`/`AI_UNAVAILABLE` — Mục `#9`). Bổ sung `isRoomInfrastructureFault: boolean` + `reason` (`>= 15` ký tự lưu `audit_logs`) trên API `APPROVE_RESUME` và UI `ExamRecoveryPanel.tsx`/`IncidentCenter.tsx`. Khi đủ điều kiện, tính `frozenRemainingSectionSeconds = max(0, section.DeadlineUtc - detectedAt)` (và `frozenRemainingSlotSeconds` nếu bật strict slot timer) → lúc `ResumeSession` tại `resumeUtc`, đặt `newSectionDeadlineUtc = min(resumeUtc + frozenRemainingSectionSeconds, shift.EndTime)`, thay thế trần cộng `300s` vào hạn cũ.
  3. **Sự cố `PERSONAL`:** Cho `APPROVE_RESUME` vào làm tiếp nhưng đồng hồ vẫn trôi theo giờ thực.
  4. **Đồng bộ chéo:** Sửa Mục `#6` (BE `AttachSessionEvidence` nhận chứng cứ thiết bị cả khi `FORWARDED`), Mục `#7` (Desktop tự chốt nộp bản thu hoàn chỉnh gần nhất lúc chạm `00:00` ở màn chọn lượt), Mục `#8` (Desktop + BE `RecordingPolicy` đồng bộ Roleplay nhiều lượt & check nút nghe audio), giữ tương thích ngược trường JSON `resumeState`, `deadlineUtc`, `compensatedSeconds` + thêm trường additive `frozenRemainingSeconds`, `recoveryMode`.

### `CT-7` (Đợt 4) — Ràng buộc & Cảnh báo an ninh Thi trên lớp `MF-05` (+ dọn nhẹ `MF-02` & PR #120)
- **Phụ trách:** Nguyễn Quang Thành (BE + FE `MF-05` & BE `MF-02`/PR #120) · Lê Vũ Hoàng (review chuẩn UI).
- **Đặc tả:**
  1. Cảnh báo realtime đổi tab / mất focus (`>= 3` lần hoặc `> 10s`) qua `IInClassShiftClient` trên `/hubs/in-class-shift` cho GV (**chỉ cảnh báo, không tự khóa oan**).
  2. Đếm sai mã OTP theo `(shiftId, studentId)` trong bộ nhớ, đạt `>= 5` lần đẩy cảnh báo cho GV.
  3. Ghi mã thiết bị + IP kiểm toán ở lần vào đầu; `/resume` từ thiết bị khác đẩy cảnh báo xác minh cho GV.
  4. Thêm nút & endpoint tạm khóa / mở khóa thủ công bài làm 1 sinh viên của `Class.LecturerId`.
  5. Dọn nhẹ: không lưu chuỗi rõ `InClassShiftPassword.PlainCode`; đổi bắt lỗi `MockExamsController.cs` từ so khớp chuỗi tiếng Việt sang `errorCode` cố định; kiểm tra trần tổng thời gian `pause` ở `MF-02`; sửa 2 thông báo giãn cách ca trong `ReorganizeSessionShiftsCommandHandler.cs` in `.EffectiveOccupiedEndUtc` thay vì `.EndTime`.

### `CT-8` (Đợt 2 — 0 Migration DB) — Mở Rộng Nghiệp Vụ Thực Tế Cổng Khảo Thí Phần 1 (`KT-03..KT-07, KT-12`)
- **Phụ trách:** Nguyễn Quang Thành (BE `OfficialExams`) · Lê Vũ Hoàng (FE Cổng Khảo thí — nối UI sau `CT-2`, giữ cô lập `eoPortal.css`).
- **Đặc tả chi tiết từng nghiệp vụ (0 thêm bảng/cột CSDL):**
  1. **`KT-03` — Chuyển ca cho thí sinh chưa dự thi & Thu hồi thao tác bấm nhầm "Mở đề":**
     - *Chuyển ca / bổ sung vé ngày thi thật:* Mở khóa `UpdateExamTicketCommandHandler` và `AssignExamTicketCommandHandler` cho phép rút thí sinh từ Ca nguồn đã Mở đề hoặc đang diễn ra chuyển sang Ca đích còn ghế trống và chưa kết thúc **khi và chỉ khi** vé ở Ca nguồn vẫn ở trạng thái `SCHEDULED` và `0` hoạt động dự thi (`!HasProtectedTicketActivityAsync`, `0` bài nộp, `0` anti-cheat log). Tự động cấp lại `SessionSetId` + `ExamCode` hợp lệ theo chế độ phân phối đề của Ca đích (`SHARED_PER_SHIFT` dùng đề Ca đích, `UNIQUE_PER_STUDENT` cấp đề không trùng trong Ca đích) và ghi `AuditLog` kèm lý do.
     - *Thu hồi Mở đề (`POST /api/v1/official-exams/shifts/{shiftId}/unpublish`):* Chỉ cho phép Cán bộ Khảo thí hạ `IsExamPublished = false, PublishedAt = null` khi phòng thi vẫn `SCHEDULED`, chưa tới/chưa mở ca `in_progress` **và 100% vé trong phòng chưa có ai điểm danh, chưa gắn thiết bị hay tải gói đệm** (nếu đã có dù chỉ 1 vé hoạt động → chặn `409 SHIFT_HAS_CHECKED_IN_OR_BOUND_TICKETS`).
  2. **`KT-12` — Hủy kết quả vé sự cố giữa bài & Cấp vé thi bù sang ca sau trong cùng đợt thi (`POST /api/v1/official-exams/tickets/{ticketId}/reschedule-makeup`):**
     - Dành cho trường hợp thí sinh đã vào thi ở Ca trước nhưng gặp lỗi hệ thống `AI_ROLEPLAY` `0` lượt nói (`AI_ROLEPLAY_ZERO_TURNS_REQUIRES_RESCHEDULE`) hoặc sự cố y tế/phần cứng được lập biên bản cho thi bù ở Ca dự phòng sau của **cùng đợt thi** (chỉ áp dụng khi vé **chưa khóa một chiều `!ticket.IsLocked` và chưa công bố điểm**).
     - Bảo toàn khóa `1:1` `uq_tickets_candidate` không cần Migration: chụp nguyên trạng vé & danh sách bài nộp/mã R2/sự cố của Ca cũ vào `AuditLog` (`OFFICIAL_TICKET_VOIDED_FOR_MAKEUP`, bắt buộc nhập `reason >= 15` ký tự), đóng các phiếu sự cố mở của lượt cũ, dọn sạch các dòng `ExamQuestionSubmissions` / `TicketSectionStates` / `TicketSlotStates` chưa khóa và đưa bản thu mồ côi vào `pending_recording_deletions`, đặt lại vé về `SCHEDULED` (`DeviceId = null`, `ExamStartedAt = null`, `SubmittedAt = null`, `LecturerAudit = null`, `CompensatedSeconds = 0`, `ResumeState = "ACTIVE"`) sang `targetShiftId` + ghế trống, đồng thời **bắt buộc cấp `SessionSetId != previousSessionSetId`** để thí sinh không bao giờ gặp lại đề đã thấy ở Ca cũ (nếu Ca đích không có bộ đề khác hợp lệ → trả `422 MAKEUP_REQUIRES_DISTINCT_EXAM_SET` hướng dẫn bàn giao thêm đề).
  3. **`KT-04` & `KT-05` — Bộ lọc Ngành (`AcademicProgram`), Chuyển chế độ xem `Theo Môn học ↔ Theo Đợt thi` & Dashboard theo Học kỳ hiện hành:**
     - Bổ sung `AcademicProgramId`, `AcademicProgramCode`, `AcademicProgramName` vào `OfficialExamSessionResponse`, `SemesterEligibleExamCourseDto` và `AppealResponseDto`; bổ sung tham số lọc tùy chọn `Guid? SemesterId = null, Guid? AcademicProgramId = null` trên `GetExamShiftsQuery` và `GetOfficialExamSessionsQuery`.
     - Trên FE: gắn bộ lọc **Ngành** đồng bộ trên cả 4 trang (**Kỳ thi chính thức**, **Giám sát phòng thi**, **Công bố điểm**, **Phúc khảo**); trên trang **Kỳ thi chính thức** thêm nút chuyển nhanh **`Xem theo Môn học (gom FE + RE)` ↔ `Xem theo Đợt thi (1 cấp)`**; trên **Dashboard Khảo thí** mặc định neo theo Học kỳ đang mở hiện tại (có dropdown đổi học kỳ ở góc trên).
  4. **`KT-06` — Đối chiếu thực tế danh sách thí sinh `FE` vs `RE` & Lấy tự động danh sách Thi lại:**
     - *Ở `FE` (Thi lần 1):* Giữ nguyên **không chặn cứng** sinh viên ngoài lớp học phần (phục vụ SV bảo lưu/học ghép/đặc cách), nhưng trả thêm cờ cảnh báo `unenrolledWarningCodes[]` cả trên API thêm tay `AddSessionCandidates` lẫn `PreviewImport` để UI hiện nhãn vàng *"Ngoài danh sách lớp học phần kỳ này"*.
     - *Ở `RE` (Thi lại):* Tự động đối chiếu với đợt `FE` không bị hủy của cùng `(CourseId, SemesterId)` để gắn cảnh báo đỏ `passedInFeCodes[]` cho sinh viên **đã có kết quả Đạt (`>= 5.00` và không bị đình chỉ) ở đợt `FE`**; đồng thời mở API **`GET /api/v1/official-exams/sessions/{reSessionId}/retake-candidates-from-fe`** (và nút *"Lấy tự động SV Vắng thi / Chưa đạt từ đợt FE"*) trả danh sách MSSV vắng thi, bị đình chỉ hoặc điểm `< 5.00` ở đợt `FE` đã công bố để Khảo thí nạp vào `RE` trong 1 thao tác.
  5. **`KT-07` — Công bố điểm toàn đợt thi & Xuất bảng điểm Excel (`.xlsx`) tổng hợp cả đợt:**
     - Giữ nguyên xuất biên bản PDF ký số PKI theo từng phòng thi (`shiftId`).
     - Bổ sung **`GET /api/v1/official-exams/sessions/{sessionId}/export-excel`** xuất 1 tệp `.xlsx` tổng hợp toàn bộ phòng không bị hủy của đợt thi (gồm sheet Tổng hợp toàn đợt + thông tin Ca, Phòng, STT ghế, MSSV, Họ tên, Mã đề, Điểm AI, Điểm chốt, Trạng thái vắng/đình chỉ, Giám thị, Giám khảo).
     - Bổ sung **`POST /api/v1/official-exams/sessions/{sessionId}/publish-grades`** công bố đồng loạt toàn bộ các phòng đã hoàn tất hậu kiểm của đợt thi (yêu cầu 100% phòng hoạt động trong đợt đều đủ điều kiện công bố); đồng thời khi Khảo thí gọi công bố lẻ 1 phòng (`PublishGradesCommand`) trong lúc đợt thi vẫn còn phòng khác chưa kết thúc giờ thi, trả cờ cảnh báo/yêu cầu xác nhận `confirmEarlyPartialPublish` để tránh lộ sớm phổ điểm ngoài ý muốn.

### `CT-9` (Đợt 4 — 0 Migration DB) — Mở Rộng Nghiệp Vụ Thực Tế Cổng Khảo Thí & Hậu Kiểm Phần 2 (`KT-08, KT-09, KT-11, KT-14, KT-16`)
- **Phụ trách:** Nguyễn Quang Thành (BE `OfficialExams` & `Appeals`) · Lê Vũ Hoàng (FE Cổng Khảo thí & `AuditEvidencePage.tsx`).
- **Đặc tả chi tiết từng nghiệp vụ (0 thêm bảng/cột CSDL, 0 chạm `OneWayLockInterceptor`):**
  1. **`KT-14` — Xác nhận hậu kiểm an toàn không khóa sớm (`AUDITED`, `IsLocked = false`), chống bẫy Giám khảo gõ nhầm trước lúc chốt sổ phòng:**
     - Bảo toàn tuyệt đối bất biến `OneWayLockInterceptor` (`is_locked = true` không bao giờ gỡ về `false`).
     - Mở hỗ trợ trên `OverrideExamScoreCommand` (hoặc `ConfirmTicketAuditCommand` không bắt buộc đổi điểm so với `AiScore`) để Giám khảo bấm **"Lưu xác nhận hậu kiểm"** cho vé nghi vấn / vé `AI_ROLEPLAY` lỗi giữa chừng → vé chuyển sang `Status = AUDITED`, tạo/cập nhật `LecturerAudit` với **`IsLocked = false`** (Giám khảo vẫn sửa lại điểm thoải mái nếu phát hiện gõ nhầm `1.0` thay vì `10.0` trong lúc đang chấm phòng đó!).
     - Trên `AuditEvidencePage.tsx`, đặt **"Lưu xác nhận hậu kiểm"** làm thao tác chính từng bài, còn bước niêm phong một chiều `IsLocked = true` dồn về nút **"Hoàn tất hậu kiểm & Khóa sổ toàn ca" (`FinalizeShiftGrading`)** kèm hộp thoại đối chiếu tóm tắt điểm cả phòng (điểm cao nhất/thấp nhất, số bài `0đ`, số bài chỉnh điểm) trước khi niêm phong vĩnh viễn.
  2. **`KT-08` — Ưu tiên gợi ý Giám khảo "Chấm chéo lớp" (chỉ cảnh báo, không chặn cứng):**
     - Khi gợi ý/kiểm tra danh sách Giám khảo của phòng thi, đối chiếu `classes` + `class_enrollments` trong học kỳ: ưu tiên xếp các giảng viên thuộc bộ môn **không trực tiếp đứng lớp giảng dạy các thí sinh trong phòng đó** lên đầu danh sách gợi ý, và trả trường cảnh báo nhẹ `teachingClassOverlapCount` nếu phòng thi có sinh viên thuộc lớp học phần do chính Giám khảo đó dạy (**tuyệt đối không chặn cứng** để các môn chỉ có 1 giảng viên phụ trách vẫn phân công bình thường).
  3. **`KT-09` — Đổi Giám thị / Giám khảo khẩn cấp ngay trên màn Giám sát phòng thi:**
     - Bổ sung nút **"Đổi Giám thị / Giám khảo"** ngay trên thẻ/chi tiết phòng của màn **Giám sát phòng thi**, nối trực tiếp vào API sẵn có `PUT /api/v1/official-exams/shifts/{shiftId}/staff` (`ReassignExamShiftStaffCommand`) để xử lý sự cố nhân sự sát giờ/giữa ca hoặc đổi Giám khảo hậu kiểm sau ca ngay tại chỗ.
  4. **`KT-11` & `KT-16` — Đồng bộ giai đoạn hiển thị đợt thi, dọn thông báo kỹ thuật & Cảnh báo quá hạn SLA (`> 48h`) cho Hậu kiểm / Phúc khảo:**
     - Trả thêm trường giai đoạn vận hành tính toán `operationalStage` trên `OfficialExamSessionResponse` (`PREPARING | READY | IN_PROGRESS | AWAITING_AUDIT | AWAITING_PUBLISH | CONCLUDED | CANCELLED`) để khi 100% ca của đợt đã qua giờ kết thúc nhưng chưa công bố hết điểm, cả trang Danh sách lẫn trang Chi tiết đều hiển thị thống nhất *"Chờ hậu kiểm / Chờ công bố điểm"*; đồng thời Việt hóa sạch các mã tiếng Anh còn sót trong thông báo lỗi `OfficialExams`.
     - Tính toán tuổi chờ xử lý (`pendingHours`, `isOverdueSla` với ngưỡng mặc định `48 giờ` sau `shift.EndTime` cho phòng chưa hoàn tất hậu kiểm/công bố và `48 giờ` sau khi sinh viên gửi/phân công đơn Phúc khảo chưa chấm xong) để ghim huy hiệu cảnh báo đỏ **"Quá hạn xử lý (> 48h)"** lên đầu Dashboard Khảo thí, màn Công bố điểm và màn Phúc khảo.

---

## PHẦN 6 — NGHIỆM THU MỖI ĐỢT & HẠNG MỤC THỰC ĐỊA SONG SONG

1. **Sau mỗi Đợt (1 → 4):** Chạy đủ bộ lệnh kiểm chứng ở Mục 2.2 (`Exit Code = 0`) trên hệ sinh thái mình sửa, mở PR vào `develop` với mô tả gọn các mục đã hoàn thành và bằng chứng test; Team Leader chạy rà soát đối kháng độc lập trước khi chốt đợt.
2. **Nghiệm thu thực địa song song:** Hoàn tất Step 6 của [backend/ENT_SE_DISTRIBUTION_PLAN.md](../backend/ENT_SE_DISTRIBUTION_PLAN.md) (2 máy vật lý, giọng thật, đủ dạng PEN401) và kiểm thử giọng thật Azure Speech PA1 gói `F0` + 5 checklist PEN401 trong [docs/Task QuangThanh.md](./Task%20QuangThanh.md).
