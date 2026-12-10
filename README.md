# Đăng ký môn học — QLĐT

Tool web hỗ trợ xem lịch, chọn nhóm môn học và phát hiện trùng lịch.

## Chạy web (`serve.py`)

`serve.py` vừa host giao diện web, vừa có API để upload và lưu `data.txt`.

```bash
cd dang-ky
python3 serve.py
```

Mở trình duyệt: **http://localhost:8765**

Đổi port (mặc định `8765`):

```bash
PORT=9000 python3 serve.py
```

### API

| Endpoint | Method | Mô tả |
|----------|--------|--------|
| `/` | GET | Giao diện web (`index.html`) |
| `/courses.json` | GET | Dữ liệu môn học |
| `/api/update-data` | POST | Upload nội dung `data.txt`, lưu file + tạo lại `courses.json |

**Ví dụ upload bằng curl:**

```bash
curl -X POST http://localhost:8765/api/update-data \
  -H "Content-Type: text/plain; charset=utf-8" \
  --data-binary @data.txt
```

Response thành công: `{"ok": true, "count": 151, "failed": 0}`

> Không dùng `python3 -m http.server` nếu cần lưu file — server đó không có API upload.

## Upload `data.txt` (trên web)

Cách nhanh nhất để cập nhật lịch học mà không cần chạy `convert.py` thủ công.

### Các bước

1. Export danh sách môn từ **QLĐT** → file `.txt` (tab-separated, cùng định dạng `data.txt`)
2. Chạy `python3 serve.py`
3. Trên web, bấm **Cập nhật data.txt** (góc phải header) → chọn file
4. Đợi thông báo xanh: *"Đã lưu data.txt — N nhóm"*

### Server làm gì khi upload

1. Parse nội dung file (cùng logic `convert.py`)
2. Ghi đè `data.txt`
3. Tạo lại `courses.json`
4. Refresh danh sách môn trên web

Lựa chọn môn đã chọn **vẫn giữ** nếu id nhóm còn trong dữ liệu mới.

### Nếu không chạy `serve.py`

Upload vẫn **đọc và hiển thị** lịch tạm trên trình duyệt, nhưng **không ghi** `data.txt` / `courses.json` ra disk. Thông báo: *"chưa lưu — dùng python3 serve.py"*.

### Cách thủ công (không qua web)

```bash
cd dang-ky
python3 convert.py -i data.txt -o courses.json
```

Rồi refresh trang (hoặc restart `serve.py`).

## Cách sử dụng

### 1. Chọn môn

- Bấm vào **nhóm** trong danh sách bên trái để chọn / bỏ chọn.
- Mỗi **mã môn** chỉ giữ **1 nhóm** (chọn nhóm mới sẽ thay nhóm cũ cùng môn).
- Lựa chọn được **lưu tự động** — refresh trang không mất.

### 2. Lọc & sắp xếp

| Bộ lọc | Chức năng |
|--------|-----------|
| Tìm kiếm | Mã môn, tên môn, nhóm, giáo viên |
| Mã - Tên | Lọc theo môn |
| Giáo viên | Lọc theo GV (khi đã chọn môn → chỉ hiện GV của môn đó) |
| Sắp xếp | Mã MH, tên, TC, số chỗ còn lại |
| Chỉ hiện nhóm còn chỗ | Ẩn nhóm đã hết chỗ |

### 3. Disable tự động

Khi đã chọn môn, các nhóm khác sẽ bị khóa nếu:

- **Cùng môn** — đã chọn nhóm khác
- **Trùng lịch** — trùng ngày + tiết + khoảng thời gian với môn đã chọn
- **Hết chỗ** — `Còn lại = 0`

### 4. Thời khóa biểu

Tab **Thời khóa biểu** hiển thị lịch theo tuần:

- Tự detect **ngày đầu / cuối** từ dữ liệu
- Cột: Thứ 2 → Thứ 7 (kèm ngày)
- Hàng: tiết 1 → 16 (tiết 1 = 7h, mỗi tiết +1h)
- **Tiết 6** = nghỉ trưa (màu cam)
- Ô đỏ = 2 môn trùng cùng ngày + tiết
- Hiển thị **mã môn**, **nhóm**, **giáo viên**

### 5. Môn đã chọn

Tab **Môn đã chọn** liệt kê các nhóm đang đăng ký (mã, nhóm, tổ, TC, GV) và chi tiết trùng lịch.

### 6. Export & xóa

- **Export TXT** — tải file tóm tắt: `Mã MH | Tên | Nhóm | Tổ | Giáo viên`
- **Xóa lịch đã chọn** — reset toàn bộ lựa chọn

## Quy trình vận hành chuẩn (Web Preview + Chrome Extension)

### Bước 1: Chuẩn bị trước giờ mở cổng (trên Web Preview)
1. Chạy `python3 serve.py` và mở `http://localhost:8765`.
2. Lọc giảng viên, xem trước lưới TKB theo tuần và chốt danh sách môn không trùng lịch, sau đó bấm **Export TXT** (hoặc dùng sẵn các file trong `exports/`).

### Bước 2: Cài đặt Chrome Extension (`extension/`)
1. Mở `chrome://extensions/` (Chrome / Edge / Cốc Cốc) → bật **Developer mode (Chế độ dành cho nhà phát triển)**.
2. Bấm **Load unpacked (Tải tiện ích đã giải nén)** → chọn thư mục `extension/`.
3. Mở `https://dkmh.ptit.edu.vn/` trước giờ mở cổng **10–15 phút**, đăng nhập sẵn để trình duyệt tải trước giao diện.

### Bước 3: Nạp danh sách & kiểm tra trước trên `dkmh.ptit.edu.vn`
1. Bấm nút **🎓 DKMH Helper** ở góc trên bên phải.
2. Copy nội dung file Export TXT (khuyên dùng `exports/00_FULL_7_mon_theo_bang_GV.txt`) dán vào ô nhập nhanh → bấm **Nhập nhanh danh sách trên**.
3. Kiểm tra các thẻ môn và thứ tự `NV1, NV2, NV3...` (dùng nút `↑ / ↓` hoặc `+ NV` nếu cần).
4. Chỉnh **số dòng/trang của bảng trường lên mức cao nhất** (hoặc lọc theo mã môn) để toàn bộ lớp cần đăng ký hiển thị trên cùng trang.
5. Bật **"Chỉ hiện các lớp khớp danh sách"** và **"Tự động tránh trùng lịch với môn đã tick"** để kiểm tra trước:
   - **Xanh lá**: Còn slot & không trùng lịch → sẵn sàng tick.
   - **Vàng**: Hết slot hoặc đang khóa (*Ngoài thời gian cho phép đăng ký*).
   - **Đỏ**: Trùng lịch với môn đã tick.

### Bước 4: Lúc mở cổng (Giờ G)
- Bấm **Tick lớp khớp** (hoặc bật sẵn **Tự động tick ngay khi mở đăng ký**).
- Tool sẽ tick theo vòng **`NV1` của tất cả các môn trước → `NV2` → `NV3`**, giãn cách `350ms` giữa mỗi lần tick và tự bỏ qua lớp trùng lịch với các môn đã tick trước đó.

## Cấu trúc thư mục

```
dkmh_ptit_preview/
├── data.txt        # Dữ liệu gốc từ QLĐT
├── courses.json    # Dữ liệu cho web (tạo bởi convert.py)
├── convert.py      # data.txt → courses.json
├── serve.py        # Web server + API upload data.txt
├── export.py       # a.xlsx → courses.json (nếu có file Excel)
├── index.html      # Giao diện web preview TKB
├── extension/      # Chrome Extension PTIT DKMH Helper
├── exports/        # Các bộ lịch đã kiểm tra 0 trùng lịch (NV1 & backup)
└── README.md
```
