# Chatly Desktop (Electron)

Bộ đóng gói **Chatly** thành ứng dụng máy tính kiểu **Zalo PC**:
- Chạy cửa sổ riêng, khóa 1 phiên bản (bấm lại icon sẽ focus cửa sổ đang mở).
- **Khay hệ thống (System Tray)**: bấm nút `X` sẽ ẩn xuống góc phải màn hình để vẫn nhận tin nhắn và cuộc gọi.
- **Tự khởi động cùng Windows/macOS** (bật/tắt ngay trong menu chuột phải ở khay hệ thống).
- Tự nhớ kích thước/vị trí cửa sổ, hỗ trợ Google Sign-In popup, quyền camera/micro cho gọi video.
- Màn hình cấu hình URL máy chủ lần đầu và màn hình thử kết nối lại khi Render đang thức dậy.
- Khi bạn deploy bản mới trên Render, **mọi app Desktop tự cập nhật giao diện và tính năng mới** ngay lập tức.

## 1. Điền địa chỉ Render của bạn (tùy chọn)
Mở `desktop/config.json` và điền link web Chatly của bạn:
```json
{
  "appUrl": "https://ten-app-cua-ban.onrender.com"
}
```
Nếu để trống, lần mở đầu tiên ứng dụng sẽ hiện màn hình cho bạn dán link và lưu lại.

## 2. Chạy thử trên máy tính
Yêu cầu đã cài Node.js 20+ trên máy:
```bash
cd desktop
npm install
npm start
```

## 3. Xuất file cài đặt `.exe` (Windows) / `.dmg` (macOS)
```bash
cd desktop
npm install
npm run build:win     # Xuất file cài Windows (.exe) trong desktop/release/
npm run build:mac     # Xuất file cài macOS (.dmg) trên máy Mac
npm run build:linux   # Xuất file AppImage trên Linux
```

## 4. Tự động build `.exe` trên GitHub (không cần cài gì nặng trên máy)
Dự án đã có sẵn file `.github/workflows/desktop-build.yml`.
1. Đẩy code lên GitHub.
2. Vào tab **Actions** → chọn **Build Chatly Desktop**.
3. Bấm **Run workflow** (có thể nhập `app_url`, `version`, `Build`, `headline`, `release_notes` — hoặc để trống để tự sinh hết).
4. Đợi vài phút, GitHub Actions sẽ tự tạo **GitHub Release** mới kèm file `build26120.53088_echatly_setup.exe`, `.blockmap`, file `.txt`, ghi lại lịch sử build để không trùng 5 số cuối trong tháng, và tự tạo ghi chú phát hành từ các commit gần nhất.
5. Vào **Admin → Tải về & Cập nhật**, bấm **Lấy bản mới từ GitHub** để tự điền hết **Link**, **Version**, **Build**, **Update headline**, **Release notes** rồi bấm **Lưu** (hoặc dán link GitHub Release và bấm **Lưu** luôn).

Quy ước đánh số phiên bản: `YY.MM.<số thứ tự bản phát hành trong tháng>` (ví dụ `v26.12.1`, bản tiếp theo trong tháng `v26.12.2`, sang tháng 1/2027 là `v27.1.1`). Dùng `npm run bump:version` trong thư mục `desktop` để tự động tăng số phiên bản.
Quy ước số **Build**: `YYMM0.<5 chữ số ngẫu nhiên>` (ví dụ `26120.32324`, sang tháng 1/2027 là `27010.13012`).
