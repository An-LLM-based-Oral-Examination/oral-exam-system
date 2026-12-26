# Frontend — Oral Examination Web SPA

Giao diện web cho hệ thống luyện tập và đánh giá vấn đáp (FA26SE166), xây dựng bằng React 19, TypeScript, Vite, React Router v7 và Tailwind CSS v4. Ứng dụng gọi API `.NET 8` ở cổng `5000`, xử lý lỗi chuẩn RFC 7807 `ProblemDetails`, phân quyền 6 vai trò và kết nối 3 SignalR hubs (`/hubs/practice`, `/hubs/in-class-shift`, `/hubs/anti-cheat`).

## Màn hình theo vai trò

| Vai trò / Nhóm | Đường dẫn & Chức năng chính |
| --- | --- |
| Công khai & Tài khoản | `/login` (Google OAuth hoặc tài khoản trường cấp), `/change-password`, `/profile` (hồ sơ cá nhân và đổi mật khẩu), `/verify/grades` (tra cứu xác thực chứng thư bảng điểm) |
| Sinh viên (`student`) | `/student/overview`, `/classes` (tham gia lớp học), `/in-class-exam` (ca kiểm tra trong lớp bằng mã OTP 5 phút), `/practice` (luyện tập theo từng câu và bộ câu hỏi tăng dần), `/practice/live` (phỏng vấn trực tiếp bằng giọng nói qua Gemini Live và AudioWorklet), `/mock-exam` (thi thử tính giờ có hạn mức ngày), `/exam` (hướng dẫn vào thi chính thức bằng ứng dụng Desktop Kiosk, xem lịch thi, kết quả và gửi phúc khảo) |
| Giảng viên (`lecturer`) | `/lecturer/dashboard`, `/lecturer/classes` (quản lý lớp và ca kiểm tra trong lớp), `/lecturer/question-bank` (soạn câu hỏi và rubric 10 điểm), `/lecturer/exam-authoring` (soạn bộ đề thi chính thức theo Phần → Slot), `/lecturer/audit` (hậu kiểm bài thi kèm audio & Azure PA1), `/lecturer/appeals` (chấm lại và chốt điểm trực tiếp đơn phúc khảo được phân công) |
| Trưởng bộ môn (`department_head`) | `/department-head/dashboard`, `/department-head/courses` (quản lý môn học, CLO, loại câu hỏi, khung đề 2 tầng và ngân hàng bộ đề), `/department-head/lecturer-assignments` (phân công giảng viên), `/department-head/question-review` (duyệt câu hỏi), `/department-head/exam-structures` (chuẩn bị và bàn giao bộ đề), `/department-head/audit` (xem hậu kiểm), `/department-head/ai-calibration` (theo dõi hiệu chuẩn điểm AI) |
| Cán bộ khảo thí (`examination_officer`) | `/examination-officer/dashboard`, `/examination-officer/exams` (danh sách đợt thi gộp 1 cấp, nhập danh sách thí sinh, xếp/tách/gộp nhóm ca và phân bổ phòng), `/examination-officer/monitor` (giám sát phòng thi & xử lý sự cố khôi phục), `/examination-officer/grades` (công bố điểm và xuất báo cáo Excel/PDF), `/examination-officer/appeals` (điều phối và phân công giảng viên chấm lại phúc khảo), `/examination-officer/dlq` (xử lý bài thi chấm lỗi) |
| Giám thị (`proctor`) | `/proctor`, `/proctor/attendance` (điểm danh theo số ghế, ghi nhận vi phạm phòng thi và báo cáo/chuyển tiếp sự cố phòng thi lên Khảo thí) |
| Quản trị viên (`admin`) | `/admin/dashboard`, `/admin/users`, `/admin/semesters`, `/admin/courses`, `/admin/configs` (tham số luyện tập và Gemini Live), `/admin/notifications`, `/admin/audit-logs`, `/admin/ai-calibration`, `/admin/dlq` (xử lý hàng đợi lỗi luồng luyện tập, thi thử và kiểm tra lớp) |

## Cấu trúc thư mục

```text
frontend/
├── Dockerfile
├── vite.config.ts           # Dev server cổng 5173, proxy /api và /hubs về cổng 5000
├── public/
│   └── worklets/            # AudioWorklet thu âm 16 kHz PCM cho phiên Gemini Live
├── e2e/                     # Kiểm thử E2E bằng Playwright (Chromium)
└── src/
    ├── layouts/             # Layout riêng cho cổng Admin và cổng Khảo thí
    ├── routes/              # Định tuyến và RBAC guards cho 6 vai trò
    ├── pages/               # Trang theo từng vai trò (auth, student, lecturer, department-head, examination-officer, proctor, admin)
    ├── components/          # UI dùng chung, layout, luyện tập, thi thử, thi thật, hậu kiểm, rubric, audio
    ├── context/             # AuthContext quản lý trạng thái đăng nhập và thông tin người dùng
    ├── services/            # Axios client (RFC 7807), dịch vụ gọi API và bộ điều khiển Gemini Live Audio
    ├── hooks/               # Custom hooks cho SignalR, speech, audio và truy vấn URL
    ├── lib/                 # Helpers nghiệp vụ, xử lý lỗi và lưu bản nháp bài viết
    ├── types/               # Định nghĩa kiểu TypeScript cho API và domain
    └── utils/               # Lưu trạng thái phiên tạm theo từng luồng luyện tập / thi
```

## Quản lý trạng thái

Ứng dụng không dùng store toàn cục nặng mà tách state theo phạm vi sử dụng:

- **Phiên đăng nhập:** Quản lý qua `src/context/AuthContext.tsx` kết hợp `src/services/browserAuthSession.ts`. Refresh token được giữ trong HttpOnly cookie phía backend, không lưu vào `localStorage`.
- **Thông báo nhanh (Toast):** Pub/sub store gọn nhẹ tại `src/components/common/toastStore.ts`.
- **Trạng thái phiên thi và luyện tập:** Cô lập theo từng luồng trong `sessionStorage` (`src/utils/*SessionStorage.ts`). Bản nháp bài viết lưu cục bộ qua IndexedDB mã hóa (`src/lib/writingDraftStore.ts`) và đồng bộ định kỳ lên server.
- **Dữ liệu API và realtime:** Gọi qua `src/services/*.ts` và các hook SignalR trong `src/hooks/`.

## Chạy giao diện local

Cần backend đang chạy tại `http://localhost:5000` (xem [../backend/README.md](../backend/README.md)).

Từ thư mục `frontend/`:

```powershell
npm install
npm run dev
```

Mở `http://localhost:5173`. Vite đọc các biến `VITE_*` từ file `.env` ở thư mục gốc của repo:

```env
VITE_API_BASE_URL=/api/v1
VITE_API_PROXY_TARGET=http://localhost:5000
VITE_SIGNALR_HUB_URL=/hubs/practice
VITE_GOOGLE_CLIENT_ID=<trung-voi-GOOGLE_OAUTH_CLIENT_ID>
```

## Kiểm thử và Build

Chạy kiểm tra mã nguồn, kiểu dữ liệu, unit test và build production:

```powershell
npm run lint
npx tsc -b
npx vitest run
npm run build
```

Chạy coverage và kiểm thử E2E bằng Playwright:

```powershell
npm ci
npx playwright install chromium
npm run test:coverage
npm run test:e2e
```

`npm run test:e2e` tự khởi động Vite tại `http://127.0.0.1:4173` kèm bộ mock API theo từng luồng.

## Build Docker image

`frontend/Dockerfile` nhận `VITE_API_BASE_URL`, `VITE_SIGNALR_HUB_URL` và `VITE_GOOGLE_CLIENT_ID` qua build args (`docker-compose.prod.yml` truyền Client ID từ `GOOGLE_OAUTH_CLIENT_ID`). Vì Vite nhúng các biến `VITE_*` trực tiếp vào bundle tĩnh lúc `npm run build`, cần build lại image mỗi khi thay đổi các giá trị này.
