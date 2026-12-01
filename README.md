# A little day — Birthday website

Thiệp sinh nhật tĩnh, chạy trực tiếp trên GitHub Pages.

## Nhạc nền

Trình phát sử dụng ba MP3 mặc định theo thứ tự:

1. Hãy đến đây bên anh trong một chiều mùa thu
2. Thế giới của anh
3. Để dành cho em

Các đường dẫn được cấu hình sẵn trong `index.html` và trỏ tới:

```
assets/audio/track-01-chieu-mua-thu.mp3
assets/audio/track-02-the-gioi-cua-anh.mp3
assets/audio/track-03-de-danh-cho-em.mp3
```

Đặt thư mục `assets/audio` ở cùng cấp với `index.html`. Trình phát có hàng đợi, phát/tạm dừng, tua, âm lượng, bài trước/bài tiếp theo, phát ngẫu nhiên và tự chuyển bài khi bài hiện tại kết thúc.

## Giao diện

- Hỗ trợ giao diện sáng/tối và lưu lựa chọn trên trình duyệt.
- Tối ưu bố cục desktop và mobile.
- Trình phát nổi có thể thu gọn.
- Nội dung thiệp và danh sách nhạc được giữ khi chỉnh sửa.

## Triển khai

Bật GitHub Pages từ nhánh `main`, thư mục `/ (root)`. Sau khi thêm đủ ba tệp MP3 vào đúng thư mục trên, tải lại website để kiểm tra phát nhạc.
