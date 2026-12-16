# Offline MP3 Player — PWA

Ứng dụng nghe MP3 cá nhân, chạy trên iPhone/iPad (Safari), Android và desktop. Không cần App Store, IPA, Xcode hay Apple Developer Program.

## Chức năng

- Import nhiều file `.mp3` từ Files trên iPhone hoặc file picker trên desktop.
- Lưu MP3 và playlist trong IndexedDB trên thiết bị.
- Tạo, đổi tên, xóa playlist; thêm/xóa bài trong playlist.
- Tìm kiếm bài hát; đọc các tag ID3 cơ bản (title, artist, album, ảnh bìa APIC).
- Play/Pause, Previous/Next, seek, Shuffle, Repeat playlist/Repeat one.
- Media Session metadata và các lệnh media của hệ điều hành nếu trình duyệt hỗ trợ.
- Service worker cache app shell để mở lại ứng dụng khi offline sau lần truy cập đầu tiên.

## Chạy thử trên máy tính

Cần Python 3 hoặc một web server tĩnh. Từ thư mục chứa `index.html`:

```powershell
py -m http.server 8080
```

Mở `http://localhost:8080` trên Chrome/Edge. Service worker hoạt động trên `localhost`.

## Đưa lên GitHub Pages

1. Tạo một repository GitHub **public** nếu đang dùng GitHub Free. GitHub Pages trên gói Free yêu cầu repository public; mã nguồn PWA sẽ hiển thị công khai, nhưng file MP3 của bạn không được upload lên GitHub. [Xem chính sách GitHub Pages](https://docs.github.com/en/pages/quickstart).
2. Upload toàn bộ nội dung thư mục này lên nhánh `main`.
3. Vào **Settings → Pages**.
4. Chọn **Deploy from a branch**, branch `main`, folder `/ (root)`, rồi Save.
5. Chờ GitHub Pages cấp URL HTTPS, thường có dạng `https://<username>.github.io/<repository>/`.

Không cần sửa đường dẫn vì ứng dụng sử dụng URL tương đối.

## Cài trên iPhone

1. Mở URL GitHub Pages bằng **Safari** (không phải trình duyệt bên trong Facebook/Zalo).
2. Nhấn **Share** → **Add to Home Screen**.
3. Bật **Open as Web App** nếu tùy chọn xuất hiện, sau đó nhấn **Add**.
4. Mở biểu tượng Offline MP3 từ Home Screen.
5. Nhấn **Import MP3** → chọn file trong Files. Chờ thông báo nhập xong.
6. Chọn bài hát trong Thư viện để nạp bài, sau đó nhấn Play.
7. Có thể bật chế độ máy bay để kiểm tra dữ liệu MP3 đã lưu offline.

## Phát nhạc nền trên iOS — giới hạn cần biết

- Player dùng trực tiếp một phần tử `<audio>` HTML5. Không dùng Web Audio API/AudioContext.
- Trên Safari iOS 16.4+, ứng dụng thử đặt `navigator.audioSession.type = 'playback'` khi khởi tạo và trước khi phát.
- Ứng dụng đăng ký Media Session metadata và các action handlers (play/pause/next/previous/seek) khi trình duyệt hỗ trợ.
- Safari/iOS quản lý việc phát nền và Lock Screen. PWA không thể cấu hình `AVAudioSession` hoặc Background Modes như ứng dụng native. Vì vậy không thể cam kết hành vi giống Apple Music trên mọi phiên bản iOS.
- Không vuốt tắt/force-quit PWA trong khi nghe. Force-quit có thể chấm dứt phát nhạc.
- Auto-next khi màn hình khóa phụ thuộc cách iOS/WebKit xử lý sự kiện `ended` và Media Session. Ứng dụng preload bài kế tiếp để giảm nguy cơ chờ IndexedDB trong lúc chạy nền.

## Dữ liệu và quyền riêng tư

- File MP3 và playlist lưu cục bộ trong IndexedDB của trình duyệt/PWA.
- Không upload MP3 lên server; GitHub Pages chỉ host file ứng dụng tĩnh.
- Xóa dữ liệu website hoặc gỡ ứng dụng có thể làm mất thư viện cục bộ. Nên giữ bản gốc MP3 ở Files/iCloud/PC.
- Dung lượng lưu trữ thực tế phụ thuộc iOS và dung lượng trống. Trình duyệt có quyền quản lý/xóa dữ liệu theo chính sách hệ thống.

## Kết quả kiểm thử trong môi trường phát triển

Đã chạy kiểm thử tự động với Chromium headless:

- Tải và khởi tạo HTML/CSS/JavaScript của ứng dụng.
- Import hai file MP3 thử nghiệm, đọc tag ID3 title/artist.
- Phát MP3 bằng HTMLAudioElement thật trong Chromium; xác nhận `currentTime` tăng.
- Pause, Media Session metadata, Shuffle và các chế độ Repeat.
- Tạo playlist, thêm/xóa bài hát, xác nhận thêm một bài không làm mất các bài đã có.
- Tìm kiếm bài hát và kiểm tra bố cục ở viewport rộng 390 px không tràn ngang.
- Kiểm tra cú pháp JavaScript của `app.js` và `sw.js`, JSON manifest và các file icon.

**Giới hạn của kiểm thử:** môi trường kiểm thử chặn Chromium truy cập local HTTP và không cấp origin bảo mật cho trang `about:blank`. Vì vậy, browser smoke test dùng IndexedDB shim trong bộ nhớ. Test này kiểm tra luồng giao diện và audio, nhưng không chứng minh dữ liệu IndexedDB còn nguyên sau khi reload và cũng không chạy được service worker thực tế trong browser. Service worker đã được kiểm tra cú pháp và danh sách cache tĩnh; cần kiểm tra offline sau khi deploy qua HTTPS.

**Chưa kiểm thử trên iPhone thật:** Safari iOS, Add to Home Screen, phát khi khóa màn hình, Lock Screen controls, Bluetooth headset và tự chuyển bài khi PWA chạy nền. Các tính năng này phụ thuộc phiên bản iOS/WebKit và cần xác nhận trên iPhone đích.

Có thể chạy lại browser smoke test trong môi trường có Python Playwright và Chromium:

```powershell
python tests/browser_smoke_test.py
```

Test này dùng MP3 tổng hợp đặt trong `tests/`, không chứa nhạc có bản quyền.
