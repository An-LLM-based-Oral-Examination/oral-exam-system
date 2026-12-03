# Trạng Thái Triển Khai Hiện Hành (`CURRENT_TASK`) — FA26SE166

> **Cập nhật:** `2026-12-03` | **Nguyên tắc:** Tách bạch rõ **Spec đã chốt** với **Trạng thái thi công & cổng phát hành thực tế**. Không coi tài liệu đặc tả là đã nghiệm thu production.

---

## 1. Bảng Điều Khiển Hiện Tại

| Thuộc tính | Giá trị hiện hành |
| :--- | :--- |
| **Giai đoạn đã hoàn tất** | **Đợt 1 (`MF-04 v4.1` — Lõi Đa Dạng · 52 bảng 3NF)** trên nền `MF-04 v3` (50 bảng) + 10/10 E2E trực tiếp 6 vai trò + 3 đợt tinh chỉnh UI/UX |
| **Nhánh làm việc (`05_Source_Code`)** | `feat/mf04-v4-1-fullstack-sync` *(đã đẩy lên remote để team review & đồng bộ; **chưa merge vào `main`**)* |
| **Repo Desktop Kiosk** | `D:\Đồ Án\oral-exam-desktop-kiosk` (Windows 10/11 x64 BYOD · Electron 45 + React 19 + `Oes.WindowsAgent`, tương thích ngược `v3` + đã bàn giao Contract `v2.0`) |
| **Hợp đồng API nguồn** | [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) *(bản hợp nhất trọn vẹn `v1.1` + `v2.0`, 52 bảng 3NF)* |
| **Số liệu kiểm chứng mới nhất** | BE: Release `0W/0E`, **`3,640/3,640`** Unit/Arch + **`149/149`** PG16 Integration PASS · FE: Lint `0/0`, **`1,080/1,080`** Vitest PASS, Build `index-D-l7VGsv.js` · E2E: **10/10 PASS** (`0` lỗi 🔴, `0` lỗi BE API) · Docs: `test_anti_split_brain_integrity.py` **PASS (`8/8` SSOT, `60/60` XML, `0` broken links)** |
| **Trạng thái tổng thể** | `MF-04 v3+v4.1 WEB_AND_API_VERIFIED` · `DESKTOP_V2_SYNC_PENDING` · `PRODUCTION_RELEASE_PENDING` |

---

## 2. Kiểm Đếm Thực Tế Nền Tảng Hiện Hành

- **Cơ sở dữ liệu PostgreSQL 16 (`52` bảng 3NF / `52 DbSet<>` trong `OralExamDbContext`):**
  - Lộ trình tiến hóa: nền tảng `38` bảng $\to$ `MF-04 v3` (`50` bảng, Clean-Slate `20261201144056_InitialCleanBaseline`) $\to$ **`MF-04 v4.1` (`52` bảng 3NF**, migration `20261202060757_AddMf04V4MultiArchetypeAndSlotTimers`).
  - `+2` bảng mới của `v4.1`: **`exam_question_items`** (8 cột thuần 3NF, giữ bất biến `1 ExamQuestion = 1 Rubric gốc ∑ = 10.0`, không timer riêng từng câu con) và **`ticket_slot_states`** (gộp đồng hồ cứng cấp Slot + bộ đếm `audio_play_count` server-authoritative, CHECK 2 nhánh, bảo vệ bởi `OneWayLockInterceptor`).
  - Ràng buộc & tối ưu PostgreSQL 16: **`12` Composite FKs**, unique index chống nộp trùng bằng **`NULLS NOT DISTINCT`**, **`WITH (fillfactor = 80)`** cho bảng hot-path, và **cấm lưu public `audio_url`** (chỉ lưu private `audio_object_key` / `prompt_tts_audio_key` trên R2 private bucket + cấp **Presigned GET URL TTL 5 phút** khi vào Lobby).
- **Backend `.NET 8` Clean Architecture 4 tầng:** `33` v1 Controllers (RFC 7807 `ProblemDetails`), `3` SignalR Hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`), `5` Background Workers (`GradingQueueWorker`, `InClassShiftAutoCloseWorker`, `OfficialExamDlqReplayWorker`, `OfficialExamGradingDispatcher`, `OfficialExamGradingWorker`).
- **Phân quyền & Quy chuẩn:** Đủ **6 Roles RBAC** (`student`, `lecturer`, `department_head`, `examination_officer`, `proctor`, `admin`), **12 Invariants** và tuân thủ nghiêm **14 Taboos** tại [`05_Source_Code/AGENTS.md`](../../AGENTS.md).

---

## 3. Hiện Trạng Theo Phân Hệ & Lộ Trình `MF-04 v3 → v4.x`

| Phân hệ / Đợt | Phạm vi cốt lõi | Trạng thái thực tế |
| :--- | :--- | :--- |
| **Nền tảng + `MF-01`, `MF-02`, `MF-05`** | Dual Auth (`auth_version`, HttpOnly refresh cookie), Chuỗi học thuật 4 cấp, Lớp học advisory lock, `MF-01` (On-Demand + Progressive + Timeout 5p `410`), `MF-02` (Quota `429`, Bloom, Pause/Resume), `MF-05` (`SELECTED_CLOS`, TOTP 5p + grace, chỉ hiện điểm SV sau `FINALIZED`). | **Đã hoàn tất & PASS E2E (`E2E-01` → `E2E-06`, `E2E-10`)**; còn HTTP load `120` SV thật qua Nginx & diễn tập VPS. |
| **Đợt 0 — `MF-04 v3` (`50` bảng 3NF)** | `CourseQuestionType`, Khung đề 2 tầng (`Section → Slot`, `∑ max_points = 10.00`), Ngân hàng Bộ Đề đa kỳ (thu hồi trước khi phát vé), EO 5 bước chuẩn (DSSV → Tạo ca → Yêu cầu/nhận bàn giao `SHIFTS_REQUIRED_BEFORE_PREPARATION` → Phân bổ/phát đề → Công bố & Phúc khảo 5 bước $\le 24$ bài/GV), Kiosk nhiều phần. | **Đã hoàn tất DB/BE/FE Web SPA & PASS E2E (`E2E-07` → `E2E-09`)**. |
| **Đợt 1 — `MF-04 v4.1` (`52` bảng 3NF)** | **Hoàn tất BE + FE Web SPA (`Contract v2.0`):** `+2` bảng (`exam_question_items`, `ticket_slot_states`), **7 `QuestionArchetype`**, **Đồng hồ 2 tầng** (`Section` đồng hồ cứng tuyệt đối `carry-over = 0`; `Slot` tùy chọn strict + `allow_slot_carry_over` nội bộ Section chặn trần `section.deadline_utc`, ân hạn `5s`), Audio R2 Private Presigned URL + Pre-Cache `AES-256-GCM`, Writing auto-save 2 lớp (`3s` local / `45–60s` DB sync) + 3 đợt sửa lỗi UI/UX (`1440×900`, `1280×800`, `375×812`). | **BE + FE Web SPA đã hoàn tất & PASS E2E** (`3,640` BE unit, `149` PG16, `1,080` FE Vitest, `10/10` E2E); chờ Team Desktop App đồng bộ additive `v2.0`. |
| **Desktop Kiosk (`oral-exam-desktop-kiosk`)** | Windows 10/11 x64 BYOD (Electron 45 + `Oes.WindowsAgent`), khóa vé theo 1 thiết bị + 1 phiên (không khóa cứng IP), đăng nhập 2 trường, Pre-Cache Audio `AES-256-GCM`, tương thích ngược 100% `v3` + additive `v4.1` (Contract `v2.0`). | **Đã có repo triển khai độc lập**; cần nghiệm thu bản cài đặt Windows thật, vá release packaging & BYOD E2E trước Go-Live. |
| **Đợt 2 (`v4.2`) & Đợt 3 (`v4.3`)** | `v4.2`: `ORAL_CLOZE_READ_ALOUD` (Gemini Audio-Native + fallback Whisper), `ORAL_REPRODUCTION` (`CROSS_BLOCK_CHECK`), `AUDIO_PROMPT_ORAL` (pre-gen TTS vào `prompt_tts_audio_key`). `v4.3`: `AI_ROLEPLAY` (Multi-Turn + VAD 8s + fallback cục bộ). | **Đã chốt kiến trúc & schema sẵn trong `52` bảng**; chưa mở thi công trước khi Đợt 1 xanh toàn diện. |

---

## 4. Cổng Kiểm Chứng & Điều Kiện Chặn Phát Hành (Release Blockers)

Chỉ công bố **Production-Ready** trên `https://oralexam.io.vn` (`VPS 103.90.226.9`) khi **tất cả** cổng sau đều đạt **`Exit Code = 0`** trên **cùng một release SHA**:

1. **Backend & Database:** `dotnet build -c Release` (`0` warning/error), toàn bộ UnitTests (`Category!=Integration`), PostgreSQL 16 Integration/Testcontainers (bao gồm `InitialCleanBaseline` + `AddMf04V4MultiArchetypeAndSlotTimers` và kiểm định `has-pending-model-changes`).
2. **Frontend Web SPA:** `npm run build`, Vitest suite và lint sạch trong `05_Source_Code/frontend`, tuân thủ UI *Calm Academic Depth* (đủ 7 trạng thái, không hiệu ứng 3D gây nhiễu khi thi).
3. **Desktop Kiosk Windows x64:** Bản cài đặt NSIS đóng gói thành công, khóa chặt `KIOSK_API_BASE_URL` ở bản packaged, xử lý ổn định cold-start `Oes.WindowsAgent` không gây `409 DEVICE_MISMATCH`, và E2E thật qua R2 private Presigned URL.
4. **Hạ tầng VPS & E2E tải thực:** Chứng thư ký số PDF PKI (`PDF_SIGNING_CERTIFICATE_BASE64` / `.pfx`) trên `/opt/oralexam/.env`, Playwright E2E xuyên 6 roles & 5 luồng `MF-01..05`, HTTP load test `120` SV đồng thời qua Nginx, diễn tập backup/restore PostgreSQL & rollback N-1.
5. **Toàn vẹn tài liệu:** `python -X utf8 "D:\Đồ Án\04_Scripts_Generators\test_anti_split_brain_integrity.py"` đạt `Exit Code = 0` (`0` split-brain, `0` XML lỗi, `0` broken links, `0` taboo).
6. **Quy tắc Git:** Giữ nguyên working tree cục bộ; **không tự ý `git commit`, `git push`, `merge` hay `deploy`** khi chưa có xác nhận rõ của Team Leader.
