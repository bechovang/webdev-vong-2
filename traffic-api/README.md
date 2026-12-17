# Traffic API — Backend FastAPI cho SmartRoute

Backend phục vụ dự đoán giao thông TP.HCM: lưu trữ dữ liệu road segments trong SQLite, chạy mô hình XGBoost dự báo LOS (Level of Service A–F) theo khung giờ, và điều chỉnh realtime theo hotspot.

## 🚀 Quick Start

```bash
cd traffic-api

# 1. Cài dependencies (khuyến nghị Python 3.11)
pip install -r requirements.txt

# 2. Nạp dữ liệu CSV vào SQLite (chạy 1 lần, ~1 phút)
python scripts/seed_db.py

# 3. Train model XGBoost (chạy 1 lần, output accuracy ~97.6%)
python scripts/train_model.py

# 4. Chạy server
python -m uvicorn main:app --port 8000
```

Kiểm tra sức khỏe: http://localhost:8000/health

> ⚠️ Lưu ý trên Windows + Git Bash: `python` mặc định có thể trỏ tới bản MSYS không có deps. Dùng đường dẫn Python đầy đủ, ví dụ `C:/Python311/python.exe -m uvicorn main:app --port 8000`.

## 📦 Dữ liệu

Thư mục `data/` chứa bộ **HCM Traffic Data 2025** (data.veronlabs.com, Sở GTVT TP.HCM):

| File | Nội dung | Số dòng |
|------|----------|---------|
| `nodes.csv` | Tọa độ giao lộ | 577,967 |
| `segments.csv` | Đoạn đường (node đầu/cuối, cấp đường, tốc độ) | 84,633 |
| `research_train.csv` | Quan sát giao thông + LOS (đầu vào train model) | 33,441 (10,027 segments) |
| `hotspots.json` | Danh sách hotspot demo có feed realtime | 2 |

## 🗄️ Database

SQLite tại `artifacts/traffic.db` (WAL mode), 4 bảng:

- `nodes` — 577K giao lộ
- `segments` — 84K đoạn đường, cột `has_xgboost_data` đánh dấu segment có dữ liệu train (11.8%)
- `traffic_history` — 33K quan sát LOS theo ngày/giờ
- `historical_stats` — mean LOS tổng hợp theo (segment, giờ, thứ)

## 🌱 Seed (`scripts/seed_db.py`)

Nạp 3 CSV trên vào DB. Script được viết theo kiểu **streaming** (module `csv` + batch insert 10K dòng) thay vì nạp cả DataFrame pandas vào RAM — an toàn với máy ít RAM (phiên bản cũ dùng pandas bị lỗi `ArrayMemoryError` với 577K nodes). Idempotent: chạy lại sẽ bỏ qua phần đã seed.

## 🧠 Model (`scripts/train_model.py`)

- XGBoost classifier đa lớp (LOS A–F), 500 cây / max_depth 6, early stopping
- 23 features: thời gian (giờ, phút, thứ, tháng), thuộc tính đường (cấp, chiều dài, tốc độ), lag LOS (1/2/3/48/96/336 kỳ), rolling mean/mode/std, same-hour & same-weekday mean
- Split theo thời gian; test accuracy **~97.6%**
- Artifacts lưu tại `artifacts/`:
  - `xgboost_traffic.model` — model weights
  - `xgboost_traffic.json` — metadata (feature count, params)
  - `street_type_map.json`, `velocity_medians.json` — preprocessing maps

## 🔌 API Endpoints

| Endpoint | Mô tả |
|----------|-------|
| `GET /health` | Trạng thái model + số dòng DB |
| `GET /model-info` | Feature count, params của model |
| `GET /segments?minLat&minLng&maxLat&maxLng` | Segments trong viewport + dự báo LOS. Tham số thêm: `hour`, `minute`, `weekday`, `streetLevelMax`, `includePrediction` |
| `POST /predict` | `{segment_ids: [int], hour, weekday}` → LOS dự báo từng segment |
| `GET /hotspots` | Hotspot + trạng thái realtime (tốc độ hiện tại, speed_ratio, delay_ratio, severity) |

Chi tiết schema: mở http://localhost:8000/docs (Swagger UI tự sinh).

### Logic dự báo trong `/segments`

1. Query segments theo bbox (index trên lat/long 2 đầu node)
2. Model `predict_viewport` dự báo batch cho segments có `has_xgboost_data=1`; còn lại dùng heuristic theo giờ/cấp đường (`prediction_source: "heuristic"`)
3. Segment nằm trong bán kính hotspot được điều chỉnh LOS theo severity realtime (`prediction_source: "xgboost_realtime"`)

## 📁 Cấu trúc

```
traffic-api/
├── main.py               # FastAPI app, CORS, load model lúc startup
├── routers/
│   ├── health.py         # /health, /model-info
│   ├── segments.py       # /segments (viewport + dự báo + realtime)
│   ├── predict.py        # /predict (batch theo segment_ids)
│   └── hotspots.py       # /hotspots
├── models/
│   ├── xgboost_model.py  # Load/save + predict_viewport
│   └── realtime.py       # Hotspot realtime + điều chỉnh LOS
├── db/database.py        # SQLite schema, connection, LOS encoding
├── schemas/              # Pydantic request/response
├── scripts/
│   ├── seed_db.py        # Nạp CSV → SQLite (streaming, idempotent)
│   └── train_model.py    # Train XGBoost
├── data/                 # CSV nguồn + hotspots.json
└── artifacts/            # traffic.db, model, metadata (git-ignored trừ .gitkeep)
```

## 🔗 Tích hợp với frontend

`traffic-map-poc` gọi qua biến môi trường `TRAFFIC_API_URL` (mặc định `http://localhost:8000`):
- Bản đồ → `GET /segments` theo viewport + giờ dự báo đang chọn
- Hotspot panel → `GET /hotspots`
- Route analysis → `POST /predict` cho các segment dọc tuyến
