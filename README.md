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

## Cập nhật tự động theo từng Extension (Monorepo `Chanhpd/extension`)

Repo dùng quy ước tag riêng **`<ten-thu-muc>-v<version>`** (ví dụ `soundcloud-tiktok-downloader-v1.4.0`) để mỗi extension kiểm tra & cập nhật **độc lập**, không bao giờ báo nhầm bản của extension khác.

- **Mặc định (nhẹ, không cần chạy script nền):** Mỗi extension tự kiểm tra GitHub Releases theo đúng prefix tag của nó mỗi **12 tiếng** (fallback `<ten-thu-muc>/manifest.json` trên nhánh `main`). Có bản mới sẽ hiện badge **`NEW`** + banner tải về trong Popup; sau khi giải nén đè, extension tự phát hiện `manifest.json` trên đĩa (mỗi 5 phút) và tự `chrome.runtime.reload()`.
- **Cập nhật 1 click (tùy chọn, hỗ trợ `--ext <folder>`):**
  - macOS: mở [`scripts/update-mac.command`](./scripts/update-mac.command)
  - Windows: mở [`scripts/update-win.bat`](./scripts/update-win.bat)
- **Tự động cập nhật ngầm 100% (tùy chọn, chạy mỗi 6h, 0 RAM khi chờ):**
  - macOS (`launchd`): mở [`scripts/enable-auto-update-mac.command`](./scripts/enable-auto-update-mac.command) *(chạy lại để tắt)*.
  - Windows (`Task Scheduler`): mở [`scripts/enable-auto-update-win.bat`](./scripts/enable-auto-update-win.bat) *(chạy lại để tắt)*.
- **Đóng gói phát hành (dành cho tác giả):**
  ```bash
  ./scripts/build-release.sh soundcloud-tiktok-downloader   # 1 extension
  ./scripts/build-release.sh --all                          # tất cả extension
  ```
