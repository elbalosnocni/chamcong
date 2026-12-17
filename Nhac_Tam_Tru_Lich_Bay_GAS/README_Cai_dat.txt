HE THONG NHAC KHAI BAO TAM TRU - GOOGLE APPS SCRIPT

Cau hinh da dat:
- Sheet nguon: Lich
- Sheet danh sach: Danh_Sach (khong can doc de tao nhac)
- Email HR: vutruongcong2010@gmail.com
- Calendar: lich mac dinh cua tai khoan chay Apps Script
- Nhac: truoc ETR 1 ngay, ngay ETR, sau ETR 1 ngay; sau do moi ngay cho den khi HR danh dau Da khai bao.
- Mui gio: Asia/Ho_Chi_Minh
- Trigger: dong bo hang ngay khoang 07:00.

CAI DAT
1. Mo Google Sheets lich bay.
2. Chon Extensions > Apps Script.
3. Xoa code mau va dan toan bo noi dung Code.gs trong goi nay.
4. Bam Save.
5. Chay ham setupTravelReminder lan dau, chap nhan cac quyen Google Sheets, Calendar va gui loi moi.
6. Quay lai Sheet, tai lai trang. Menu "Nhac tam tru" se xuat hien.
7. Mo tab Tam_Tru de theo doi. Khi HR xac nhan da hoan tat, doi cot "Temporary Residence Status" thanh "Da khai bao".
8. Bat thong bao Google Calendar tren dien thoai va kiem tra loi moi gui den vutruongcong2010@gmail.com.

QUAN TRONG VE QUYEN CALENDAR
- Su kien duoc tao tren lich mac dinh cua tai khoan dang chay Apps Script.
- Neu tai khoan nay khac vutruongcong2010@gmail.com, HR duoc them lam khach moi va nhan loi moi.
- De su kien nam truc tiep tren lich hien tai cua HR, tot nhat mo Apps Script bang tai khoan HR; hoac chia se lich mac dinh cua tai khoan chay script cho HR va chap nhan loi moi.
- Viec nhan thong bao push phu thuoc cai dat thong bao Google Calendar tren dien thoai va tai khoan HR chap nhan su kien.

CAU TRUC DU LIEU
- Sheet Lich duoc doc theo ten cot. Theo anh chup: A=FULL NAME, D=ETD, E=ETR, G=Flight Requirements / Details, H=chi tiet chuyen bay ve.
- Neu cot chi tiet chuyen bay ve khong nam o H, sua cot inboundCol fallback trong ham readTrips_ cho dung.
- Tu dong tao Tam_Tru va Reminder_Log, khong xoa/sua du lieu tren Lich va Danh_Sach.

LUU Y NGHIEP VU
- ETR la ngay du kien theo lich bay, khong phai xac nhan nhap canh thuc te.
- HR phai xac nhan ngay nhap canh va noi luu tru thuc te. Script chi tao lich nhac, khong tu dong khai bao tren cong dich vu cong.
- Neu khai bao xong, danh dau "Da khai bao" trong cot Temporary Residence Status de dung nhac tiep theo.
- De tranh nhac sai, chi danh dau hoan tat sau khi da kiem tra viec khai bao.
