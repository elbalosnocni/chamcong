# Điểm danh nhiều công ty – 1 QR chung

## Cách hoạt động

- **1 QR / 1 link `index.html`** cho tất cả. Nhân viên chọn công ty rồi nhập mã NV. Có thể in QR riêng kèm công ty chọn sẵn: `index.html?c=MA_CONG_TY`.
- **Mỗi công ty có Google Sheet riêng** (sheet `NhanVien` do công ty tự thêm/sửa; script tự tạo `ChamCong`, `DaHuy`, `HauKiemAnh`) và **thư mục Google Drive riêng** để lưu ảnh selfie. Công ty chỉ gửi bạn 2 link.
- Vì dữ liệu tách theo Sheet nên **trùng Mã NV, họ tên giữa các công ty không bao giờ lẫn**. Dữ liệu điểm danh chảy thẳng vào Google Sheet của từng công ty, không cần bước xuất riêng.
- **Mã chấm công (Machamcong)** chỉ cần khác nhau giữa các công ty **cùng một database PMCC** (cùng "Nhóm SQL"). Hệ thống tự phát hiện trùng và **chặn ghi** các lượt trùng (trạng thái `TRUNG_AC`) thay vì ghi nhầm người.
- **Admin công ty** chỉ thấy dữ liệu công ty mình (kể cả ảnh). **Super admin** thấy tất cả: tổng quan, từng công ty, xuất PMCC/ATTLOG và bốc thăm toàn bộ.
- **Vị trí điểm danh**: một vị trí chung; công ty nào cần điểm khác thì super admin bật "vị trí riêng".
- **Bốc thăm**: theo công ty đang chọn, hoặc chọn "★ Tất cả công ty" để bốc toàn bộ (mã NV trùng giữa các công ty được coi là người khác nhau).
- Chưa đăng ký công ty nào thì hệ thống chạy y như bản cũ.

## Cài đặt (làm một lần)

1. **Sao lưu** Spreadsheet và Apps Script hiện tại.
2. Thay nội dung `Code.gs`, `admin.html`, `index.html`, `sql-agent/agent.py` bằng bản trong gói này, rồi **triển khai Phiên bản mới** của Web App.
3. **Đổi mật khẩu super admin**: sửa rồi chạy `setAdminCredentials()` trong Apps Script. Chế độ nhiều công ty không cho đăng nhập super admin bằng mật khẩu mặc định `Admin123`.
4. Chạy `setup()` một lần (tạo sheet `CongTy` trong Spreadsheet chính).
5. Đăng nhập `admin.html` bằng super admin, mở khung **Quản lý công ty**.

## Đăng ký một công ty

Công ty làm:
1. Tạo Google Sheet, thêm sheet `NhanVien` với dòng tiêu đề: `Mã NV | Họ tên | Phòng ban | Bộ phận | Chức vụ | Mã chấm công`. Cột Mã chấm công định dạng văn bản nếu có số 0 đầu.
2. Tạo một thư mục Drive để lưu ảnh.
3. **Chia sẻ quyền Chỉnh sửa** cả Sheet và thư mục cho tài khoản chạy Apps Script (email hiển thị trong khung Quản lý công ty), rồi gửi bạn 2 link.

Bạn làm: nhập mã công ty, tên, 2 link, tài khoản và mật khẩu admin công ty (≥ 8 ký tự), nhóm SQL → **Lưu & kiểm tra kết nối**. Hệ thống báo: quyền truy cập Sheet/Drive, số nhân viên, Mã NV trùng, Mã chấm công trùng trong công ty hoặc với công ty khác cùng nhóm.

Công ty sửa danh sách nhân viên thì có hiệu lực trong tối đa 10 phút (bộ nhớ đệm). Muốn có ngay: bấm **Kiểm tra** ở dòng công ty đó.

## Sheet `CongTy` (Spreadsheet chính)

| Cột | Ý nghĩa |
|---|---|
| Mã công ty / Tên | Mã dùng trong link `?c=`, tên hiện cho nhân viên chọn |
| Link Google Sheet / Link thư mục Drive ảnh | Do công ty gửi |
| Tài khoản admin / Mật khẩu (đã băm) | Mật khẩu lưu dạng băm; đặt/đổi qua khung Quản lý công ty |
| Vị trí riêng (CO/KHONG), Vĩ độ, Kinh độ | Dùng vị trí riêng thay vì vị trí chung |
| Đẩy SQL/PMCC (CO/KHONG) | KHONG: công ty chỉ ghi vào Google Sheet |
| Nhóm SQL | Công ty cùng database PMCC dùng chung một nhóm (mặc định `MAIN`) |
| Trạng thái (BAT/TAT) | TAT: tạm ngưng, nhân viên không còn thấy công ty này |

## Chuyển dữ liệu cũ sang chế độ mới

Đăng ký công ty đầu tiên (ví dụ `LWW`) với **link của chính Spreadsheet chính** và thư mục ảnh hiện tại (`FOLDER_ID` trong Script Properties). Dữ liệu `ChamCong`/`NhanVien` cũ dùng tiếp, không phải chép.

## SQL Server / PMCC (agent)

- Sự kiện trong `HangDoiSQL` giờ mang `companyId` và `sqlGroup`. Mã chấm công được tra theo danh sách của **đúng công ty**.
- **Cùng một database PMCC cho mọi công ty**: không cần đổi `config.json`. Chỉ cần Mã chấm công khác nhau giữa các công ty và **đã có trong bảng `Employees` của PMCC**.
- **Mỗi nhóm một database khác nhau**: dùng `sql-agent/config.multi.example.json`, khai báo mục `groups` (tên nhóm trùng cột "Nhóm SQL"). Nhóm chưa khai báo thì sự kiện báo lỗi; nhóm mất kết nối thì sự kiện chờ và không ảnh hưởng nhóm khác. Lệnh `probe`/`rollback` thêm `--group TEN_NHOM`.
- Trạng thái mới trong `HangDoiSQL`: `TRUNG_AC` (Mã chấm công trùng giữa các công ty, tự thử lại khi đã sửa), `TAT_SQL` (công ty tắt đẩy SQL; chạy `retrySqlFailed()` nếu bật lại).
- Xuất thủ công (Script SQL / ATTLOG.DAT): chọn công ty hoặc "Tất cả công ty". Có cảnh báo khi trùng Mã chấm công hoặc khi các công ty thuộc nhiều nhóm SQL.

## Lưu ý

- Apps Script chạy bằng tài khoản của bạn: mọi Sheet/Thư mục công ty phải chia sẻ **Chỉnh sửa** cho tài khoản đó; ảnh do tài khoản đó tạo nên tính dung lượng Drive của tài khoản đó.
- Công ty có quyền sửa chính Google Sheet của họ, kể cả `ChamCong`. Nếu cần chống chỉnh sửa, hãy giữ Sheet ở Drive của bạn và chỉ cấp quyền xem/ sửa riêng sheet `NhanVien`.
- Đăng nhập sai 8 lần (cùng tên tài khoản) bị khóa tạm 15 phút. Admin công ty tự đổi mật khẩu bằng nút "Đổi mật khẩu"; super admin dùng `setAdminCredentials()`.
- Chế độ **push** (`sql-sync/receiver`, .NET) **chưa được cập nhật** theo công ty: bảng `AttendanceEvent` chưa có cột CompanyId. Dùng chế độ **pull + agent.py** (đã hỗ trợ). 
- Mọi người dùng chung một `ScriptLock`: nhiều công ty quét cùng lúc sẽ ghi lần lượt. Vài trăm người ổn; hàng nghìn người cùng lúc nên thử tải trước.
- Mỗi lần điểm danh Apps Script phải mở thêm Google Sheet của công ty nên chậm hơn bản cũ khoảng vài trăm ms.

## Kiểm thử đã chạy

Thư mục `kiem_thu/` chạy được bằng Node (`node test_multi.js`, `node test_ui.js` sau `npm i jsdom`) và Python (`python test_agent.py`). Các bài này dùng **mô phỏng** dịch vụ Google và SQL, không thay thế việc thử thật trên Apps Script/PMCC của bạn: hãy thử với 2 công ty thử nghiệm và `python agent.py run --once` (chạy thử, không ghi) trước khi ghi thật.
