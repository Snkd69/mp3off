# Báo cáo kiểm thử Offline MP3 PWA v1.5

## Kiểm tra cấu trúc

- PASS: Cú pháp app.js và sw.js (Node.js --check).
- PASS: Manifest JSON và đường dẫn tài nguyên trong HTML.
- PASS: Một file PNG duy nhất, 512 × 512 pixel, không thư mục con.
- PASS: Không còn tham chiếu icons/ hoặc manifest-v14; phiên bản cache đồng bộ.
- DB_NAME và DB_VERSION giữ nguyên từ v1.3.

## Chromium — 18 kiểm thử

```text
PASS: real app HTML/CSS/JS initializes in Chromium
PASS: imports two MP3 fixtures and reads ID3 title tags
PASS: skips existing MP3 duplicates with original or renamed filenames
PASS: accepts distinct content of equal name and size, skips duplicates within a new batch
PASS: deleted file can be imported again
PASS: queued successive imports do not add a second copy
PASS: HTMLAudioElement decodes MP3 and playback time advances
PASS: pause control pauses audio
PASS: Media Session metadata is populated for the selected track
PASS: Shuffle and Repeat controls change state
PASS: preloaded playlist queue auto-advances to the next MP3 in Chromium
PASS: creates playlist and adds/removes items through UI
PASS: removes a track from a playlist without deleting the library file
PASS: re-adds track to playlist
PASS: adding a track preserves existing playlist entries
PASS: library search filters track list
INFO: Chromium media API support: {"supported": true, "audioSession": false}
PASS: 390px mobile layout has no horizontal overflow
PASS: cancel deletion, then remove current MP3 from library and playlist and clear playback
RESULT: ALL BROWSER SMOKE TESTS PASSED
```

## Service Worker — 5 kiểm thử mô phỏng

```text
PASS optional icon 404 does not block core cache or activation
PASS offline navigation root, index, query
PASS missing core cache detected and repaired online
PASS missing offline navigation returns explicit fallback
PASS core failure blocks activation
```

## Giới hạn

Chromium phát MP3 thật nhưng sử dụng IndexedDB mô phỏng; Service Worker kiểm thử trong Node.js với Cache Storage và mạng mô phỏng. Chưa xác nhận mở lại offline, dữ liệu lưu bền vững, icon Home Screen hoặc phát nền trên iPhone/Android thật. Chưa kiểm thử trên URL GitHub Pages của người dùng. Dùng duy nhất PNG 512 × 512 cho mọi khai báo icon; khả năng cài đặt và hiển thị phụ thuộc trình duyệt.
