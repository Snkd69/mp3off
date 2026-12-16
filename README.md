# Offline MP3 Player — PWA v1.5

Ứng dụng nghe MP3 cá nhân, chạy trên iPhone/iPad (Safari), Android và desktop. Không cần App Store, IPA, Xcode hay Apple Developer Program.

## Chức năng

- Import nhiều file `.mp3` từ Files trên iPhone hoặc file picker trên desktop.
- Bỏ qua file trùng nội dung nhị phân, kể cả đã đổi tên hoặc đã nhập từ phiên bản cũ. So sánh theo kích thước và từng khối 256 KiB; không nhận diện cùng một bản nhạc đã được mã hóa lại hoặc sửa tag ID3. Không tự xóa bản trùng đã tồn tại.
- Lưu MP3 và playlist trong IndexedDB trên thiết bị.
- Tạo, đổi tên, xóa playlist; thêm/xóa bài trong playlist.
- Xóa MP3 khỏi thư viện và mọi playlist bằng nút thùng rác, có xác nhận. Không xóa file gốc trong Files.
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

## Cập nhật v1.5 — Safari offline

Upload đủ 6 file chạy ứng dụng ở thư mục gốc, thay thế file trùng tên trên cùng URL hosting. Mở lại khi có Internet, đóng/mở lại nếu vẫn thấy nhãn cũ. Chỉ ngắt mạng sau khi thấy `Offline ready · v1.5`. Nếu dùng biểu tượng Home Screen, phải mở chính biểu tượng đó khi online để chuẩn bị cache. Không xóa dữ liệu Safari hoặc gỡ PWA nếu muốn giữ nhạc. IndexedDB giữ nguyên.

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

## Icon duy nhất

Cả `index.html`, `manifest.webmanifest`, `app.js` (ảnh mặc định Media Session) và `sw.js` đều dùng `./icon.png`. Ảnh PNG 512 × 512 được lấy từ bản v1.3. Có thể thay bằng PNG vuông 512 × 512 khác, giữ nguyên tên. Nếu thay ảnh sau này, tăng phiên bản cache trong cả app.js và sw.js để tải lại ảnh.

Không cần thư mục icons hoặc các manifest cũ. Trước khi xóa file cũ trên hosting, cập nhật đủ file mới và xác nhận app chạy. iOS có thể giữ biểu tượng cũ; không gỡ PWA đang có dữ liệu chỉ để đổi icon nếu chưa sao lưu nhạc và playlist. Một PWA mới có thể có kho dữ liệu riêng.

## File triển khai

`index.html`, `styles.css`, `app.js`, `sw.js`, `manifest.webmanifest`, `icon.png`. README.md và TEST-REPORT.md chỉ là tài liệu, không bắt buộc upload.

Xem TEST-REPORT.md để biết các kiểm thử đã chạy và giới hạn.
