# Frontend — Oral Examination Web SPA

Giao diện React 19 (Vite + TypeScript + Router DOM v7 + Tailwind CSS v4 *Calm Academic Depth*) cho hệ thống luyện thi và đánh giá vấn đáp (FA26SE166). Ứng dụng gọi API `.NET 8` ở cổng `5000` (chuẩn RFC 7807 `ProblemDetails`), phân quyền **6 vai trò RBAC** (`admin`, `department_head`, `examination_officer`, `lecturer`, `proctor`, `student`) và kết nối **3 SignalR Hubs** (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`).

## Màn hình theo 6 Roles RBAC

| Nhóm | Đường dẫn & Chức năng chính |
| --- | --- |
| **Đăng nhập** | `/login` (Xác thực kép: Google Identity Services ID-Token + Nonce qua `/auth/google-challenge` hoặc tài khoản `username`/`password` do Nhà trường cấp kèm đổi mật khẩu lần đầu; không mở tự đăng ký công khai) |
| **Sinh viên (`student`)** | `/student/overview`, `/practice` (MF-01 On-Demand & Progressive), `/mock-exam` (MF-02 có quota theo môn GMT+7), tham gia lớp bằng mật khẩu (`classes/join`), tham gia ca thi trong lớp MF-05 bằng TOTP 5p (`in-class-shifts`, xem điểm sau `FINALIZED`), `/exam` (**Web Kiosk Fallback** `OfficialExamPage.tsx` hỗ trợ đồng hồ 2 tầng `Section → Slot`, Writing auto-save & Pre-Cache Audio R2 Private — thi thật chính thức dùng **`oral-exam-desktop-kiosk`** Windows 10/11 x64 BYOD Contract `v2.0`), `/results` (xem/xác nhận điểm hoặc nộp đơn phúc khảo hạn 3 ngày lên Cán bộ Khảo thí) |
| **Giảng viên (`lecturer`)** | Quản lý lớp học phần (`course_lecturers`) & mật khẩu lớp; tổ chức Ca thi trong lớp MF-05 (`ALL_COURSE_BANK` \| `SELECTED_CLOS`, TOTP 5p, hậu kiểm real-time & chốt điểm `FINALIZED`); soạn câu hỏi (`CreateQuestionPage.tsx` đã nối `cloId` cho `practice_questions`, bắt buộc `questionTypeId` cho `exam_questions`, 1 Rubric gốc $\sum = 10.0$, ảnh `<= 5MB`, audio R2 Private `<= 25MB`); soạn Bộ đề thi thật theo **Phần → Slot** (phân công & chủ động nạp Kho môn; chọn kho khóa read-only hoặc tạo tay 4 ô/câu con); hậu kiểm Evidence Panel + Waveform theo trọng số (nhập thang `0–10`, BE tính tổng trọng số); chấm lại phúc khảo khi **Cán bộ Khảo thí** phân công ($\le 24$ bài/GV) |
| **Trưởng Bộ Môn (`department_head`)** | Quản lý 5 tab môn học (`Giảng viên`, `CLO 3NF`, `Loại câu hỏi` gắn **7 `QuestionArchetype`**, `Khung đề thi thật 2 tầng Section → Slot` auto-versioning `v1 → v2` & chính sách Follow-up/Timer/Audio/Notepad, `Ngân hàng Bộ Đề` tái sử dụng đa kỳ chống trùng cùng kỳ); cấu hình đề thi thử MF-02 (`MOCK`); duyệt câu hỏi (`APPROVED`/`NEEDS_REVISION`/`REJECTED`), duyệt & lọc trùng câu tạo tay 70–80%, bàn giao (`HANDED_OVER`) & thu hồi bộ đề trước khi phát vé; nhận thông báo in-app phúc khảo *(không phân công/duyệt phúc khảo, không xử lý DLQ)* |
| **Cán bộ Khảo thí (`examination_officer`)** | Vận hành **5 bước chuẩn MF-04**: (1) Tạo Kỳ thi + Chọn Môn (`FE`/`RE`) + Import DSSV (`official_exam_candidates`); (2) Tạo Ca thi phòng lab (`RealExamSessionShift`, chuẩn 24 SV/phòng); (3) Yêu cầu & Nhận bàn giao Bộ đề (`422 SHIFTS_REQUIRED_BEFORE_PREPARATION`, đã gỡ cấu hình Follow-up/VoiceOnly khỏi màn EO); (4) Phân bổ ngẫu nhiên (`CSPRNG`) cân bằng ca cuối & phát đề không trùng; (5) Giám sát, công bố điểm 1 lần (`One-Way Lock`), xuất `.xlsx`/PDF ký số PKI, điều phối **Phúc khảo 5 bước** ($\le 24$ bài/GV, phê duyệt mở ngoại lệ One-Way Lock) & replay DLQ MF-04 |
| **Giám thị (`proctor`)** | **CHỈ** điểm danh thí sinh theo STT (`SeatNumber` `1..max_seats`, chuẩn 24, tối đa 40, đối chiếu thẻ SV/CCCD) và báo cáo vi phạm trực tiếp tại phòng thi vào `exam_anti_cheat_logs` + `/hubs/anti-cheat` *(cấm mở/đóng ca, cấm xuất bản đề, cấm mở khóa/reset vé-thiết bị BYOD, cấm xem/sửa/công bố điểm)* |
| **Quản trị viên (`admin`)** | Quản trị user (khóa/mở tăng `auth_version`, gán 6 roles); Học kỳ $\to$ Môn học $\to$ gán Trưởng BM (`department_head_user_id`); cấu hình `system_configs` MF-01 & `max_mock_exams_per_day` MF-02; replay DLQ MF-01/02; xem Audit Logs & Abuse Diagnostics |

## Cấu trúc

```text
frontend/
├── Dockerfile
├── vite.config.ts          # Dev server cổng 5173, proxy /api và /hubs tới cổng 5000
└── src/
    ├── routes/             # Route và RBAC guards cho 6 roles
    ├── pages/              # auth, student, lecturer, department-head, examination-officer, proctor, admin
    ├── components/         # layout, practice, exam, official-exams, kiosk, appeals, rubric, audio, common
    ├── context/            # AuthContext quản lý xác thực và hồ sơ người dùng toàn cục
    ├── services/           # Tầng gọi API Axios chuẩn hóa RFC 7807 (kể cả v3 + v4.1) & đồng bộ phiên đa tab
    ├── hooks/              # SignalR, speech, kiosk, audio
    ├── lib/                # Guards, mf04V4Archetypes, writingDraftStore, helpers hiển thị
    ├── types/              # TypeScript strict contracts (kể cả mf04V3.types.ts, kiosk.types.ts)
    └── utils/              # Session storage cô lập theo từng luồng thi/luyện tập
```

## Quản lý trạng thái (Frontend State Architecture)

Ứng dụng **không dùng Zustand**, quản lý trạng thái tách bạch theo ranh giới nghiệp vụ:

- **Xác thực & Phiên người dùng toàn cục:** React Context tại `src/context/AuthContext.tsx` kết hợp `src/services/browserAuthSession.ts` (không lưu refresh token vào localStorage; dùng HttpOnly cookie `oes_refresh_session`).
- **Thông báo giao diện (Toast UI):** Pub/sub store gọn nhẹ tại `src/components/common/toastStore.ts`.
- **Trạng thái phiên theo luồng:** Cô lập tại `src/utils/practiceSessionStorage.ts` (MF-01), `src/utils/mockExamSessionStorage.ts` (MF-02) và `src/utils/inClassExamSessionStorage.ts` (MF-05). Riêng nhánh `TEXT_WRITING` trên Web Kiosk Fallback sử dụng `src/lib/writingDraftStore.ts` (IndexedDB mã hóa `AES-GCM`, lưu mỗi `3s` local & sync DB mỗi `45–60s` kèm `draftVersion`); không lưu PII/danh sách thí sinh/JWT trên browser storage.
- **Dữ liệu Server & Realtime:** Quản lý qua `src/services/*.ts` (RFC 7807 `ProblemDetails`) và custom hooks SignalR (`src/hooks/`).

## Chạy giao diện

Backend cần đang chạy tại `http://localhost:5000` (xem [`../backend/README.md`](../backend/README.md)).

Từ thư mục `05_Source_Code/frontend/`:

```powershell
npm install
npm run dev
```

Mở `http://localhost:5173`. Vite đọc biến `VITE_*` từ file `.env` ở thư mục `05_Source_Code/` (chỉ các biến bắt đầu bằng `VITE_` mới đi vào bundle trình duyệt):

```env
VITE_API_BASE_URL=/api/v1
VITE_API_PROXY_TARGET=http://localhost:5000
VITE_SIGNALR_HUB_URL=/hubs/practice
VITE_GOOGLE_CLIENT_ID=<cùng giá trị với GOOGLE_OAUTH_CLIENT_ID>
```

Kiểm tra lint, typecheck, unit test và build production:

```powershell
npm run lint
npx tsc -b
npx vitest run
npm run build
```

## Kiểm thử E2E (Playwright)

Sau khi clone hoặc pull thay đổi frontend có Playwright:

```powershell
npm ci
npx playwright install chromium
npm run test:coverage
npm run test:e2e
```

`test:e2e` tự khởi động Vite tại `http://127.0.0.1:4173` với mock API fixtures theo từng luồng; GitHub Actions tự cài Chromium trên CI.

## Image Docker

`frontend/Dockerfile` nhận `VITE_API_BASE_URL`, `VITE_SIGNALR_HUB_URL` và `VITE_GOOGLE_CLIENT_ID` lúc build (`docker-compose.prod.yml` truyền Client ID từ `GOOGLE_OAUTH_CLIENT_ID`). Sau khi đổi biến `VITE_*`, cần build lại image vì Vite nhúng giá trị vào bundle tĩnh lúc `npm run build`.
