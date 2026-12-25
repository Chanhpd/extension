# Browser Extensions Collection

Kho lưu trữ các browser extension (Manifest V3 — tương thích Chrome, Edge, Brave, Opera, Arc, Cốc Cốc).

## Danh sách Extension

| Extension | Mô tả | Thư mục |
| :--- | :--- | :--- |
| **Media Downloader Pro (YT, SC, TT & FB)** | Tải YouTube (`HD MP4`, `MP3`, `M4A`, `SRT` + Enhancer & Ẩn quảng cáo), SoundCloud, TikTok (`No-WM MP4`, Slideshow `.zip` & `MP3`) và Facebook Reels/Video (`HD MP4` & `MP3`). | [`soundcloud-tiktok-downloader/`](./soundcloud-tiktok-downloader/) |

## Cài đặt nhanh (Load Unpacked)

1. Mở `chrome://extensions` (hoặc `edge://extensions`, `brave://extensions`).
2. Bật **Developer mode** ở góc trên bên phải.
3. Chọn **Load unpacked** → trỏ vào thư mục `soundcloud-tiktok-downloader/`.

## Cập nhật tự động từ GitHub Releases (`Chanhpd/extension`)

- **Mặc định (nhẹ, không cần chạy script nền):** Extension tự kiểm tra bản mới từ GitHub Releases mỗi **12 tiếng** (fallback `manifest.json` trên nhánh `main`). Khi có bản mới sẽ hiện badge **`NEW`** + banner tải về ngay trong Popup. Khi bạn giải nén đè bản mới vào thư mục cài, extension tự kiểm tra `manifest.json` trên đĩa (mỗi 5 phút) và tự gọi `chrome.runtime.reload()`.
- **Cập nhật 1 click (tùy chọn):**
  - macOS: mở [`scripts/update-mac.command`](./scripts/update-mac.command)
  - Windows: mở [`scripts/update-win.bat`](./scripts/update-win.bat)
- **Tự động cập nhật ngầm 100% (tùy chọn, chạy mỗi 6h, 0 RAM khi chờ):**
  - macOS (`launchd`): mở [`scripts/enable-auto-update-mac.command`](./scripts/enable-auto-update-mac.command) *(chạy lại để tắt)*.
  - Windows (`Task Scheduler`): mở [`scripts/enable-auto-update-win.bat`](./scripts/enable-auto-update-win.bat) *(chạy lại để tắt)*.
- **Đóng gói phát hành (dành cho tác giả):**
  ```bash
  ./scripts/build-release.sh
  ```
