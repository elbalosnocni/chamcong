# Tạo và triển khai agent.exe

## Bạn (người quản trị) làm một lần
1. Sao lưu, thay `Code.gs` bằng bản mới, **triển khai Phiên bản mới** của Web App.
2. Chạy `inKhoaAgentCongTy` trong Apps Script, xem Execution log. Gửi cho mỗi công ty **đúng khóa của họ**. Không gửi khóa tổng.
3. Trên máy Windows có Python 64-bit: mở thư mục `sql-agent`, chạy `build_exe.bat`. File nằm ở `dist\agent.exe`, dùng chung cho mọi công ty.

## Mỗi công ty làm
1. Sao lưu database PMCC. Chép `agent.exe` vào thư mục ghi được (ví dụ `C:\AgentQR`).
2. Mở, nhập URL, Mã công ty, khóa riêng, thông tin SQL.
3. Bấm: Thử Apps Script, Thử SQL, Chạy thử, rồi Bắt đầu ghi.
4. Tự chạy khi đăng nhập Windows: `Win+R`, `shell:startup`, tạo shortcut tới `agent.exe` và thêm ` --auto` vào cuối Target.

## Lưu ý
- Tắt cửa sổ là agent ngừng. Chỉ chạy một agent cho mỗi công ty, và tắt `agent.py` chung cũ.
- Bỏ chọn "lượt VÀO/RA": sự kiện loại đó được đánh dấu đã xử lý và **không gửi lại**.
- Xóa chỉ tác động SQL (dòng có Số máy QR), không xóa trong Google Sheet.
- Nhiều công ty chung database và chung Số máy: khi xóa phải nhập Mã AC, hoặc đặt Số máy riêng cho từng công ty.
- `config.json` chứa mật khẩu SQL dạng chữ thường: giới hạn quyền thư mục, dùng tài khoản SQL quyền tối thiểu.
