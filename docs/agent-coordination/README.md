# Điều Phối Kỹ Thuật Đa Phiên AI & Đội Ngũ — FA26SE166

> Không gian điều phối vận hành cho đồ án **Oral Examination System (FA26SE166)** trong `05_Source_Code`.
> Tài liệu trong thư mục này **không thay thế** đặc tả nghiệp vụ và quy chuẩn nguồn sự thật duy nhất (SSOT) tại [`05_Source_Code/AGENTS.md`](../../AGENTS.md) và [`docs/01_architecture/MASTER_ARCHITECTURE.md`](../01_architecture/MASTER_ARCHITECTURE.md).

---

## 1. Cấu Trúc Tinh Gọn (3 Tệp Cốt Lõi)

| Tệp | Mục đích | Đối tượng đọc chính |
| :--- | :--- | :--- |
| [**`CURRENT_TASK.md`**](CURRENT_TASK.md) | Trạng thái triển khai thực tế (`MF-04 v3` + `MF-04 v4.1` 52 bảng 3NF), phân công ranh giới song song, kết quả kiểm chứng và cổng phát hành còn mở. | Mọi phiên AI (BE, FE, Desktop, QA) trước khi sửa mã nguồn |
| [**`DECISIONS.md`**](DECISIONS.md) | Sổ quyết định kiến trúc, phân vai TBM–GV–EO, quy chuẩn DB 52 bảng 3NF, đồng hồ 2 tầng, bảo mật R2 private, Desktop Kiosk Windows x64 và quy tắc phát hành. | Lead Architect, BE/FE/Desktop Devs, Reviewer |
| [**`README.md`**](README.md) | Quy ước phối hợp, ranh giới sở hữu thư mục, và kỷ luật kiểm chứng / Local-First. | Điều phối chung |

---

## 2. Quy Ước Phối Hợp & Ranh Giới Sở Hữu Song Song

1. **Tách bạch Đặc tả vs Hiện trạng:** Không suy diễn một tính năng đã khóa trong Contract/Spec là đã đạt production. Chỉ cập nhật trạng thái hoàn tất khi có bằng chứng thực thi (`Exit Code = 0`, số test pass `> 0`, môi trường kiểm chứng).
2. **Ranh giới sở hữu theo phiên thi công (`MF-04 v4.1`):**
   - **Lane DB + BE (`Code`):** `05_Source_Code/backend/**`, Migrations, và tài liệu contract handoff [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md).
   - **Lane FE Web SPA (`Đệ của "Code"`):** `05_Source_Code/frontend/**` (tiêu thụ Contract `v1.1` + `v2.0`, không sửa BE).
   - **Lane Desktop Kiosk (Repo riêng):** `oral-exam-desktop-kiosk/**` (Windows 10/11 x64 BYOD Electron 45 + `Oes.WindowsAgent`, tương thích ngược 100% `v3` + additive `v4.1`).
3. **Kỷ luật Contract-First:** Mọi thay đổi API/DTO giữa BE và FE/Desktop phải khóa rõ trong [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md) hoặc [`API_CONTRACT_AND_INTEGRATION_GUIDE.md`](../03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md).
4. **An toàn hiện trường (Local-First):**
   - Thư mục `05_Source_Code/docs/` nằm trong `.gitignore` của repo mã nguồn; tài liệu chia sẻ qua filesystem cục bộ.
   - Cấm tự ý `git commit`, `git push`, `merge`, purge dữ liệu hay `deploy` khi Team Leader (**Nguyễn Quang Thành**) chưa chỉ đạo rõ ràng.
   - Không chạy đồng thời hai lệnh `dotnet build`/`dotnet test` chung thư mục đầu ra (`bin`/`obj`) để tránh lỗi khóa file `CS2012`.

---

## 3. Liên Kết SSOT Nhanh

- **Sổ tay kho mã nguồn & 14 Taboos:** [`05_Source_Code/AGENTS.md`](../../AGENTS.md)
- **Kiến trúc tổng thể:** [`MASTER_ARCHITECTURE.md`](../01_architecture/MASTER_ARCHITECTURE.md)
- **Thiết kế CSDL 52 bảng 3NF:** [`ERD_DATABASE_DESIGN.md`](../02_database/ERD_DATABASE_DESIGN.md)
- **Hợp đồng API tổng hợp:** [`API_CONTRACT_AND_INTEGRATION_GUIDE.md`](../03_api_and_contracts/API_CONTRACT_AND_INTEGRATION_GUIDE.md)
- **Handoff MF-04 v3 (`v1.1`, 50 bảng):** [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md)
- **Handoff MF-04 v4.1 (`v2.0`, 52 bảng):** [`MF04_API_CONTRACT_V4_1.md`](../03_api_and_contracts/MF04_API_CONTRACT_V4_1.md)
