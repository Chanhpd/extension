# SoundCloud & TikTok Downloader Pro (Chrome / Edge / Brave Extension)

Extension trình duyệt (Manifest V3) hỗ trợ tải nhạc/playlist từ **SoundCloud** và tải video **TikTok không logo (MP4)** + **nhạc nền (MP3)** chỉ với 1 click.

---

## Tính năng nổi bật

### 1. TikTok (MP4 không logo & MP3)
- **Nút tải nổi trực tiếp trên video TikTok**: tự động hiển thị cặp nút **MP4** (đỏ) và **MP3** (xanh) ở góc trên phải mỗi video trên Trang chủ (*For You / Following*), Trang cá nhân, Tìm kiếm và Trang chi tiết video.
- **Tải video MP4 không logo (No-Watermark HD)**: tự động lấy luồng video chất lượng cao nhất (`playAddr` / `bitrateInfo` H.264) ngay trong phiên duyệt web của bạn, không qua web trung gian.
- **Tải âm thanh MP3**: ưu tiên tải trực tiếp file nhạc gốc (`music.playUrl`) kèm nhúng thẻ ID3v2 + ảnh bìa; nếu bài không có link nhạc rời sẽ tự động tách audio trực tiếp từ luồng MP4 bằng bộ giải mã JS thuần ([mp4-audio-extractor.js](lib/mp4-audio-extractor.js)).
- **Hỗ trợ dán link nhanh trong Popup**: hỗ trợ cả link đầy đủ (`tiktok.com/@user/video/...`) lẫn link chia sẻ rút gọn (`vt.tiktok.com/...`, `vm.tiktok.com/...`), tự động nhận video đang xem ngay cả khi đang lướt bảng tin For You.

### 2. SoundCloud (MP3, M4A/AAC, Original & Playlist)
- **Nút Download tích hợp trực tiếp trên SoundCloud**: trên trang bài hát, danh sách feed/tìm kiếm, từng bài trong playlist, nút **Download Playlist** và nút tải nhanh ngay thanh phát nhạc **Playbar**.
- **Hỗ trợ đầy đủ Progressive & HLS (`.m3u8`)**: tự động bắt `client_id` & `OAuth token`, ghép phân đoạn HLS MP3/M4A/AAC/Opus, hỗ trợ giải mã AES-128 và tải chọn lọc hàng loạt bài trong playlist.
- **Tự động nhúng ID3v2.3 Unicode**: ghi đầy đủ Tên bài, Nghệ sĩ, Album, Thể loại, Năm và Ảnh bìa `500x500` vào file MP3 (hiển thị chuẩn tiếng Việt có dấu).

### 3. Quản lý tải nền (Manifest V3 Offscreen)
- Tải song song nhiều file, đóng popup vẫn tiếp tục tải bình thường.
- Hàng đợi tải trực quan có thanh tiến trình `%`, nút **Cancel / Retry** và nút **Folder** mở thẳng thư mục chứa file (`Downloads/MediaDownloader/TikTok` và `Downloads/MediaDownloader/SoundCloud`).

---

## Hướng dẫn cài đặt / cập nhật

1. Mở `chrome://extensions` (hoặc `edge://extensions`, `brave://extensions`).
2. Bật **Developer mode** (góc trên bên phải).
3. Nếu cài mới: nhấn **Load unpacked** → chọn thư mục `/Users/untitled folder/extension/soundcloud-tiktok-downloader`.
   Nếu đã cài bản trước: nhấn biểu tượng **Reload (↻)** trên thẻ extension để nạp quyền và script TikTok mới.
4. Mở [tiktok.com](https://www.tiktok.com) hoặc [soundcloud.com](https://soundcloud.com) và tải ngay!

---

## Cấu trúc thư mục

```text
soundcloud-tiktok-downloader/
├── manifest.json                # Cấu hình Manifest V3 + host_permissions + DNR
├── rules/
│   └── dnr-rules.json           # Tự gắn Referer cho CDN TikTok tránh lỗi 403
├── background.js                # Service Worker: điều phối hàng đợi SoundCloud & TikTok
├── offscreen.html / .js         # Offscreen engine: tải MP4/MP3/HLS, tách audio, ghi ID3
├── content/
│   ├── content.js / .css        # Nút Download trên soundcloud.com
│   ├── tiktok-bridge.js         # MAIN-world bridge bắt metadata video/nhạc từ tiktok.com
│   └── tiktok-content.js / .css # Nút nổi MP4 / MP3 trực tiếp trên video TikTok
├── popup/
│   ├── popup.html / .css / .js  # Giao diện Popup hỗ trợ cả SoundCloud & TikTok
├── lib/
│   ├── soundcloud-api.js        # SoundCloud API v2 & playlist hydration
│   ├── tiktok-api.js            # TikTok hydration parser, cache & stream planner
│   ├── hls-downloader.js        # Bộ tải Progressive + HLS (.m3u8)
│   ├── ts-demuxer.js            # Tách audio từ MPEG-TS
│   ├── mp4-audio-extractor.js   # Tách audio AAC từ file MP4 khi thiếu link nhạc rời
│   ├── id3-writer.js            # Bộ ghi ID3v2.3 UTF-16LE + ảnh bìa thuần JS
│   └── utils.js                 # Chuẩn hóa URL, phát hiện nền tảng, đặt tên file
└── icons/
    └── icon{16,32,48,128}.png
```
