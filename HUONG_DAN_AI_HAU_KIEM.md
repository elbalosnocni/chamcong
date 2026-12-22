# AI hậu kiểm ảnh tự động (nhiều ngày)

Vị trí: trang `admin.html` → mục **3. Hậu kiểm hình ảnh nhân viên** → khung **AI hậu kiểm tự động**.

## Cập nhật cần làm
1. Sao lưu Google Sheet. Thay `Code.gs` trên Apps Script → **Triển khai → Quản lý bản triển khai → Chỉnh sửa → Phiên bản mới** (giữ URL `/exec`).
2. Thay `admin.html` trên GitHub Pages (giữ nguyên `config.js` đang dùng).
3. Sheet `HauKiemAnh` tự được thêm 3 cột: `Điểm AI (%)`, `Kết quả AI`, `Nguồn đánh giá`.

## Nguồn ảnh hồ sơ (ưu tiên từ cao xuống thấp)
| Nguồn | Cách dùng |
|---|---|
| Thư mục trên máy tính | Nút "Chọn thư mục ảnh trên máy tính". Tên file = Mã NV (`NV001.jpg`), có thể chứa thư mục con. |
| Google Sheet | (a) Thêm cột **Link ảnh** (hoặc `Ảnh`, `Hình ảnh`) vào sheet `NhanVien`; hoặc (b) dán link một Google Sheet riêng có cột `Mã NV` + `Link ảnh` rồi bấm "Kết nối Sheet". Ô chứa link Drive hoặc ID file. |
| Thư mục Google Drive | Nhập Folder ID, bấm "Kết nối Drive". Nay quét cả thư mục con (tối đa 3 cấp, 6000 file). |

Ảnh Drive/Sheet của công ty chỉ đọc được nếu nằm trong thư mục Drive ảnh điểm danh hoặc thư mục ảnh hồ sơ của chính công ty đó (chặn đọc ảnh công ty khác).

## Chạy
1. Chọn **Từ ngày – Đến ngày** (tối đa 31 ngày), bấm **Chạy AI tự động**. Giữ tab mở.
2. Tùy chọn **Kiểm tra chéo toàn bộ nhân viên**: so mỗi selfie với ảnh hồ sơ của mọi người, báo **Nghi chấm hộ** khi selfie giống người khác hơn chính chủ (chênh ≥ ngưỡng, mặc định 10%).
3. Xem bảng kết quả (mặc định chỉ hiện lượt cần xem, nghi chấm hộ lên đầu), bấm "Xem ảnh" để đối chiếu mắt thường.
4. **Lưu kết quả AI vào Sheet** (ghi theo lô, chỉ lưu lượt cần xem nếu bật) hoặc **Xuất CSV**.

## Kết quả AI
`Khớp cao` · `Cần xem` · `Không khớp (thấp)` · `Nghi chấm hộ` · `Không thấy mặt` · `Nhiều khuôn mặt` · `Thiếu ảnh hồ sơ` · `Thiếu ảnh điểm danh` · `Ảnh hồ sơ không dùng được` · `Lỗi xử lý`.

Dòng do AI ghi có `Nguồn đánh giá = AI` và **không ghi đè** quyết định của người hậu kiểm trong màn hình hậu kiểm từng ngày.

## Hiệu năng và riêng tư
- Ảnh và đặc trưng khuôn mặt xử lý trong trình duyệt; máy chủ chỉ nhận điểm số khi bấm Lưu.
- Đặc trưng khuôn mặt được lưu đệm (IndexedDB) trên máy quản trị nên lần chạy sau nhanh hơn nhiều. Xóa dữ liệu trang để xóa cache.
- Tải ảnh song song 2/4/6; phân tích tuần tự để không tràn RAM. Ảnh không bị giữ lại trong bộ nhớ sau khi phân tích.

## Hiệu chỉnh ngưỡng
Ngưỡng mặc định 70% / 50% là mức tham khảo của thư viện, chưa được hiệu chỉnh theo camera của bạn. Hãy chạy thử 1–2 ngày, đối chiếu mắt thường 30–50 lượt rồi chỉnh ngưỡng trước khi dùng kết quả để xử lý kỷ luật.
