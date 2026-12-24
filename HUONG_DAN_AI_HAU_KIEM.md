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

## Ảnh hồ sơ cũ (10–20 năm) hoặc chưa cắt thẻ
Bản này xử lý riêng cho trường hợp ảnh hồ sơ cũ/khác góc/ảnh bán thân–toàn thân:
1. **Tự cắt khuôn mặt từ ảnh hồ sơ**: phân tích ở độ phân giải cao, tìm mặt lớn nhất, ảnh dọc không thấy mặt thì thử vùng đầu phía trên; mặt nhỏ so với khung thì cắt sát mặt rồi phân tích lại.
2. **Khớp theo xếp hạng** (bật "Kiểm tra chéo toàn bộ nhân viên"): nếu ảnh điểm danh giống ảnh hồ sơ của chính chủ **nhất trong toàn công ty** và đạt "Điểm tối thiểu theo xếp hạng" (mặc định 30%) thì xếp **Khớp theo xếp hạng** dù điểm tuyệt đối thấp. Hạng 2–3 xếp "Cần xem". Bảng hiển thị "hạng x/N".
3. **Ảnh chuẩn bổ sung**: ở "Xem ảnh", sau khi bạn xem và chắc chắn đúng chủ, bấm "Dùng ảnh điểm danh này làm ảnh chuẩn bổ sung" (tối đa 3 ảnh/nhân viên). Từ lần chạy sau AI so với cả ảnh hồ sơ lẫn ảnh chuẩn bổ sung. Dữ liệu này lưu trên trình duyệt/máy đang dùng (không lên Sheet); bấm "Xóa ảnh chuẩn bổ sung" nếu thêm nhầm. Không thêm ảnh khi chưa chắc chắn, vì sẽ làm AI chấp nhận nhầm người.

Cache đặc trưng khuôn mặt đã đổi phiên bản, nên lần chạy đầu sau khi cập nhật sẽ phân tích lại toàn bộ ảnh.

## Chỉ đối chiếu nhân viên đang làm
Ô **"Chỉ đối chiếu nhân viên đang làm"** (mặc định bật) giới hạn thư viện kiểm tra chéo theo sheet `NhanVien`:
- Chỉ giữ mã có trong `NhanVien`; ảnh của mã không có trong sheet (ví dụ người đã xóa khỏi danh sách) bị bỏ qua.
- Nếu `NhanVien` có cột **Ngày nghỉ** (có giá trị = đã nghỉ) hoặc cột **Trạng thái / Tình trạng** ghi "Nghỉ việc / Thôi việc" thì mã đó cũng bị loại.
- Không cần xóa file trong thư mục 4115 ảnh. Nếu `NhanVien` chưa có danh sách thì không lọc.
Cách đơn giản nhất: thêm cột "Trạng thái" vào `NhanVien` và ghi "Nghỉ việc" cho người đã nghỉ (hoặc xóa người nghỉ khỏi sheet).

## Lỗi #ERROR! ở cột Số giờ / Ảnh vào / Ảnh ra (Sheet dùng dấu ;)
Google Sheet đặt khu vực dùng dấu `;` có thể báo `#ERROR!` với công thức viết dấu `,`.
- Từ bản này `Code.gs` tự kiểm tra sau khi ghi công thức, nếu lỗi thì thử cú pháp dấu `;` và nhớ cách đúng cho từng Sheet.
- Sửa các dòng đã bị lỗi: vào trang quản trị → khu "Khu vực điểm danh" → bấm **"Sửa lỗi công thức #ERROR! trong sheet chấm công"** (làm cho công ty đang chọn). Hoặc trong Apps Script chạy hàm `suaCongThucTatCaCongTy` để sửa mọi công ty.

**Lưu ý:** không tự sửa dấu trong hàm `hoursFormula_` của `Code.gs`. Nếu chỉ đổi một phần dấu `,` thành `;` (ví dụ còn sót `ROUND(...,2)`), Sheet dùng dấu thập phân `,` sẽ hiểu `60,2` là một số và làm tròn giờ về số nguyên (2 phút 36 giây hiện `0,00`). Hãy dùng nguyên bản `Code.gs` mới. Nút sửa lỗi cũng sửa các dòng Số giờ sai kiểu này (so lại với Giờ vào/Giờ ra), không chỉ ô báo #ERROR!.

## Tăng tốc điểm danh và chịu tải nhiều người cùng lúc (bản v6)
**Cần thay 3 file:** `Code.gs` (triển khai Phiên bản mới), `index.html`, `api.js` (upload GitHub Pages, Ctrl+F5). `config.js` giữ nguyên.

**Cài trigger một lần:** trong Apps Script chọn hàm `setupTriggers` → Chạy (cấp quyền nếu được hỏi). Trigger ghi sổ các lượt đang chờ mỗi phút.

Những gì thay đổi:
1. **Ghi sổ nhanh hơn.** Mỗi lượt chỉ đọc 5 cột (trước đọc 23 cột), ghi gộp vài lệnh thay vì hơn chục lệnh, định dạng cột đặt một lần.
2. **Không còn nghẽn do đồng bộ SQL.** `syncSqlQueue` trước đây giữ khóa chung trong lúc gọi mạng nên chặn điểm danh mỗi phút; nay dùng cờ riêng.
3. **Danh sách nhân viên lớn.** Trên khoảng 800–1000 nhân viên, danh sách không cache được nên mỗi lượt đọc lại sheet NhanVien; nay cache chia khúc.
4. **Khi hệ thống quá đông** (chờ khóa quá 8 giây), lượt điểm danh được lưu vào sheet `HangDoiGhi` và báo "đã ghi nhận, sẽ cập nhật trong ít phút" thay vì báo lỗi; trigger ghi vào `ChamCong` sau. Lượt nào bị từ chối khi ghi sổ (ví dụ vào ca trùng) có lý do ở cột "Kết quả" của `HangDoiGhi`. Nên xem sheet này định kỳ.
5. **Gửi lại không ghi trùng.** Trang gửi kèm mã yêu cầu `reqId`; nếu mạng chậm phải tự thử lại (tối đa 2 lần) thì máy chủ trả kết quả cũ, không ghi thêm dòng.
6. **Trang nhân viên:** GPS chạy nền ngay khi mở camera nên lúc bấm Gửi không phải chờ lấy vị trí; khi mất mạng sẽ tự tải lại trạng thái ca và báo "có thể đã được ghi".
7. **Ảnh Drive:** tự thử lại 3 lần khi Drive báo lỗi tạm thời.

Lưu ý thay đổi hành vi: cảnh báo "Thiết bị này đã điểm danh cho N mã khác hôm nay" nay dựa trên bộ nhớ đệm theo ngày (thay vì quét lại sổ), nên trong ngày đầu cập nhật chỉ tính từ các lượt sau khi cập nhật, và có thể bỏ sót nếu bộ nhớ đệm bị Google xóa sớm.
