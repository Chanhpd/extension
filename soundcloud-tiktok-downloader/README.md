# Media Downloader Pro (YouTube, SoundCloud, TikTok & Facebook)

Extension trình duyệt (Manifest V3) dành cho Chrome / Edge / Brave giúp tải **YouTube** (MP4 HD, MP3, M4A, Phụ đề SRT/TXT + bộ công cụ YouTube Enhancer), **SoundCloud**, **TikTok** (MP4 không logo, Slideshow ZIP & MP3) và **Facebook** (Videos/Reels HD MP4 & MP3) 100% cục bộ ngay trong trình duyệt.

---

## Tính năng nổi bật (v1.4.0)

### 1. YouTube Downloader & YouTube Enhancer Toolkit
- **Tải Video MP4 HD (1080p / 720p / 480p / 360p)**: tự động ghép DASH H.264 + AAC chuẩn QuickTime/iOS (`mp4-muxer.js`), kết hợp tải phân mảnh 4MB chống bóp băng thông của `googlevideo.com` và tự fallback Progressive MP4.
- **Tải Âm thanh MP3 (192kbps + ID3v2 + Thumbnail HD)** và **M4A gốc (nhanh tức thì)**.
- **Tải Phụ đề / Transcript (`.srt` & `.txt`)** + **Ảnh bìa HD (`maxresdefault.jpg`)**: chọn ngôn ngữ phụ đề ngay trong Popup.
- **Hỗ trợ cả YouTube Watch, YouTube Shorts và YouTube Music** (nút nổi ngay trên video & Shorts).
- **Bộ công cụ YouTube Enhancer tích hợp ngay dưới video** (bật/tắt từng mục trong **Settings → YouTube**):
  - **Ẩn & Tự bỏ qua quảng cáo (3 lớp)**: lọc slot quảng cáo trong player response, ẩn banner/overlay/thẻ tài trợ, và tự tắt tiếng + bấm Skip / tua qua video quảng cáo rồi khôi phục đúng âm lượng & tốc độ cũ.
  - **Tốc độ phát nâng cao (`0.2x – 6.0x`, bước `0.1x`)** dạng slider popover giống YouTube + 8 nút chọn nhanh & tùy chọn ghi nhớ tốc độ.
  - **A-B Loop (Lặp đoạn A → B)**: đánh dấu điểm A và B để lặp lại bất kỳ đoạn nhạc/bài giảng nào.
  - **Volume Booster (`100% – 300%`) + Anti-Clip Limiter & EQ** (`Flat / Voice / Bass+ / Night`): khuếch đại âm thanh chống rè/vỡ tiếng qua Web Audio API.
  - **Chụp khung hình HD gốc (`Snap`)**, **Picture-in-Picture (`PiP`)** & **Focus Mode (`Focus`)**.
  - **Tự động chọn chất lượng cao nhất (`Auto Best Quality HD/1080p`)**, **Tự bỏ qua *"Continue watching?"***, **Hide Shorts** và **Redirect Shorts → Watch**.

### 2. TikTok (MP4 không logo, Photo Slideshow ZIP & MP3)
- **Nút tải nổi trực tiếp trên video TikTok** (`MP4` & `MP3`), tự động nhận video đang xem trên For You / Following / Profile.
- **Hỗ trợ TikTok Photo Slideshow**: xem dải ảnh thu nhỏ trong Popup, bấm từng ảnh tải lẻ hoặc **Save Photos (.zip)** đóng gói trọn bộ 1 file `.zip` kèm nhạc nền MP3.

### 3. Facebook (Videos & Reels HD/SD MP4 + MP3)
- **Nút tải nổi trên Feed, Watch, Reels và Group**, tự ghép DASH H.264 chuẩn QuickTime và tách MP3.

### 4. SoundCloud (MP3, M4A/AAC, Original & Playlist)
- **Nút Download tích hợp** trên trang bài hát, danh sách feed/tìm kiếm, Playbar và chọn lọc hàng loạt trong Playlist (có nút **Skip saved**).
- Hỗ trợ đầy đủ Progressive & HLS (`.m3u8`), giải mã AES-128 và nhúng ID3v2.3 Unicode + ảnh bìa `500x500`.

### 5. Công cụ UX chung
- **Batch URL Queue**: dán nhiều link YouTube / SoundCloud / TikTok / Facebook cùng lúc để đẩy hết vào hàng đợi.
- **Tự lọc `#hashtag` & Sửa nhanh tên file / ID3 Tag** trước khi tải.
- **Chống tải trùng (`✓ Saved`)**: lưu 250 mục lịch sử, hiển thị badge đã tải trên Popup, Playlist và nút nổi trên trang.
- **Menu chuột phải (Context Menu)** trên mọi link hỗ trợ & **Phím tắt** (`Alt+Shift+D` tải mặc định, `Alt+Shift+M` tải MP3).
- **Chế độ SFW (Hide Covers)** ẩn ảnh thu nhỏ trong Popup.

---

## Hướng dẫn cài đặt / cập nhật

1. Mở `chrome://extensions` (hoặc `edge://extensions`, `brave://extensions`).
2. Bật **Developer mode** (góc trên bên phải).
3. Nhấn **Load unpacked** → chọn thư mục `/Users/untitled folder/extension/soundcloud-tiktok-downloader` (hoặc bấm **Reload ↻** nếu đã cài trước đó).
4. **F5** lại các tab YouTube / SoundCloud / TikTok / Facebook đang mở để nạp quyền và script mới.

---

## Cập nhật tự động (Monorepo GitHub: `Chanhpd/extension`)

- **Check độc lập theo từng extension:** sử dụng tag prefix **`soundcloud-tiktok-downloader-v<version>`** nên sau này repo có thêm extension khác cũng không bị báo nhầm bản cập nhật.
- **Mặc định (In-App Update Checker + Auto-Reload):** Extension tự kiểm tra bản mới mỗi 12 tiếng từ GitHub Releases (có nút **Check** & **Reload** trong **Settings → General → Updates**), fallback đọc riêng `soundcloud-tiktok-downloader/manifest.json` trên `main`. Khi giải nén đè file mới, extension tự phát hiện `manifest.json` thay đổi và tự `chrome.runtime.reload()` (khi không có file nào đang tải).
- **Tùy chọn 1-click & tự động cập nhật ngầm mỗi 6 tiếng** (ở thư mục [`scripts/`](../scripts/)):
  - macOS: `update-mac.command` (1 click) / `enable-auto-update-mac.command` (bật/tắt `launchd`, 0 RAM khi chờ).
  - Windows: `update-win.bat` (1 click) / `enable-auto-update-win.bat` (bật/tắt `Task Scheduler`).
- **Tác giả phát hành bản mới:** tăng `version` trong `manifest.json` rồi chạy `./scripts/build-release.sh soundcloud-tiktok-downloader` (hoặc `--all`) để đóng gói `.zip` và nhận lệnh `gh release create` đúng tag.

---

## Cấu trúc thư mục

```text
soundcloud-tiktok-downloader/
├── manifest.json                # Manifest V3 + host_permissions (YT/SC/TT/FB/GitHub) + alarms + contextMenus
├── rules/
│   └── dnr-rules.json           # Tự gắn Referer cho TikTok, Facebook & YouTube googlevideo CDN
├── background.js                # Service Worker: hàng đợi, batch, context menu, shortcuts, update alarms
├── offscreen.html / .js         # Offscreen engine: tải MP4/MP3/M4A/HLS/DASH/ZIP, chunked YT fetch, ID3
├── content/
│   ├── youtube-bridge.js        # MAIN-world bridge bắt playerResponse + Auto Best Quality trên YouTube
│   ├── youtube-content.js/.css  # Thanh Download + YouTube Enhancer Toolkit + Shorts pill
│   ├── content.js / .css        # Nút Download + badge Saved trên soundcloud.com
│   ├── tiktok-bridge.js         # MAIN-world bridge cho tiktok.com
│   ├── tiktok-content.js / .css # Nút nổi MP4 / MP3 trên tiktok.com
│   ├── facebook-bridge.js       # MAIN-world bridge cho facebook.com
│   └── facebook-content.js/.css # Nút nổi MP4 / MP3 trên facebook.com
├── popup/
│   ├── popup.html / .css / .js  # Popup UI: YouTube, SoundCloud, TikTok, Facebook, Batch, Rename, Settings
├── lib/
│   ├── updater.js               # GitHub Releases / main manifest update checker & disk reload watcher
│   ├── youtube-api.js           # YouTube resolver (live + InnerTube + HTML), stream planner & SRT/TXT parser
│   ├── soundcloud-api.js        # SoundCloud API v2 & playlist hydration
│   ├── tiktok-api.js            # TikTok video & photo slideshow resolver
│   ├── facebook-api.js          # Facebook progressive & DASH H.264 resolver
│   ├── hls-downloader.js        # Bộ tải Progressive + HLS (.m3u8)
│   ├── ts-demuxer.js            # Tách audio từ MPEG-TS
│   ├── mp4-muxer.js             # Ghép DASH video + audio MP4 thuần JS chuẩn QuickTime
│   ├── mp4-audio-extractor.js   # Tách audio AAC từ file MP4
│   ├── mp3-encoder.js           # Chuyển đổi audio sang MP3 192kbps cục bộ (LAME)
│   ├── zip-writer.js            # Đóng gói ZIP (STORE + CRC32) thuần JS
│   ├── id3-writer.js            # Bộ ghi ID3v2.3 UTF-16LE + ảnh bìa thuần JS
│   └── utils.js                 # Chuẩn hóa URL (YT/SC/TT/FB), lọc #hashtag, batch parser, đặt tên file
└── icons/
    └── icon{16,32,48,128}.png
```
