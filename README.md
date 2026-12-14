# JP TikTok Sub Studio

Tool chạy local tạo video **TikTok 9:16 (1080×1920)** từ video tiếng Nhật với:
- Tự động nghe thoại & tách từ đồng bộ theo giây bằng **Gemini 3.5 Transcribe** (`word_info`) + **Gemini 4 Hydrogen**
- Phụ đề tiếng Nhật kèm **Furigana** trên đầu Kanji, **Romaji**, và **dịch tiếng Việt**
- 3 kiểu highlight đồng bộ thoại: **Karaoke Pill nổi**, **Karaoke Tô màu chạy chữ**, **Shadow Reading** (gạch chân + xem trước câu tiếp theo)
- 3 bố cục (`Khung kem IPPO`, `Toàn màn hình 9:16`, `Chia đôi trên/dưới`) và 3 bảng màu (`Kem ấm`, `Tối hiện đại`, `Hồng Sakura`)
- Tùy chỉnh Logo góc trên, tên kênh, cỡ chữ, tốc độ đọc chậm (`0.85x` Shadow Reading), khung an toàn TikTok, xuất **MP4 1080×1920** & file phụ đề **.SRT**.

## Cách chạy

1. Cài đặt (đã cài sẵn nếu chạy trong thư mục dự án):
   ```powershell
   npm install
   ```
2. Khởi động server local:
   ```powershell
   npm start
   ```
3. Mở trình duyệt tại: `http://localhost:3456`
4. Nhấn **Cài đặt Gemini API Key** ở góc trên phải để lưu `GEMINI_API_KEY` (hoặc tạo file `.env` với `GEMINI_API_KEY=...`).
5. Kéo thả video tiếng Nhật vào khung xem trước → bấm **✨ Tự động nghe, gắn Furigana & dịch** → chỉnh sửa nếu cần → bấm **Xuất Video TikTok (MP4 1080×1920)**.
