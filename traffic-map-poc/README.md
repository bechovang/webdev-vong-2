# SmartRoute - Nền tảng web hỗ trợ dự đoán tình trạng giao thông và gợi ý lộ trình tối ưu

SmartRoute là một ứng dụng web bản đồ giao thông thông minh cho TP. Hồ Chí Minh, kết hợp khả năng tìm đường, phân tích rủi ro ùn tắc và gợi ý thời điểm xuất phát tối ưu.

## 🎯 Tính năng chính

### Bản đồ & Tìm kiếm
- **Bản đồ nền**: MapLibre GL với OpenStreetMap tiles, tự động fit về TP. Hồ Chí Minh
- **Viewport-based loading**: Chỉ tải road segments trong vùng đang xem để tối ưu hiệu năng
- **Tìm kiếm địa điểm**: Nominatim (OSM) làm nguồn chính — đầy đủ POI Việt Nam (trường học, bệnh viện, chợ, tòa nhà...), kết hợp dữ liệu địa phương (84K tên đường + ~45 landmark TP.HCM với alias không dấu) làm fallback tức thì. Có cache 60s, rate-limit 1 req/s đúng policy Nominatim, cooldown breaker khi API lỗi
- **Traffic overlay**: Tô màu segments theo mức độ LOS (Level of Service A-F)

### Chỉ đường & Phân tích
- **Routing engine**: Tích hợp GraphHopper API để tính lộ trình
- **Route analysis**: Phân tích mức độ ùn tắc dọc theo tuyến đường
- **Departure recommendation**: Gợi ý thời điểm xuất phát tốt nhất (now, +15, +30, +60 phút)
- **Route metrics**: Hiển thị quãng đường, ETA, các bước chỉ đường và chỉ số rủi ro

### Dự đoán giao thông
- **XGBoost inference thật**: Backend FastAPI chạy model đã train (23 features, lag/rolling stats) dự báo LOS cho từng segment
- **Heuristic fallback**: Segments không có dữ liệu XGBoost (~88%) dự đoán theo giờ/ngày/cấp đường
- **Realtime adjustment**: LOS của segment gần hotspot được điều chỉnh theo feed realtime
- **Time-based prediction**: Xem dự đoán theo các mốc thời gian khác nhau (bây giờ, +15/+30/+60 phút, chọn giờ cụ thể)

### Chatbot SmartRoute Assistant
- **Rule-based orchestrator + LLM**: Intent detection (tư vấn giờ đi, so sánh tuyến, giải thích, hotspot, tóm tắt) trả về dữ liệu số liệu thật, LLM (OpenRouter) chỉ diễn giải lại câu chữ
- **Tự tạo tuyến từ chat**: Hiểu các mẫu câu "từ X đến Y", "X đi Y", "X đến Y" — có dấu hoặc không dấu ("vincom đi chợ bến thành", "102 Đặng Văn Bi đi ĐH KHTN") — tự điền 2 điểm, tự tính route và **báo kết quả vào chat**
- **Tư vấn giờ xuất phát**: So sánh 4 mốc giờ (bây giờ/+15/+30/+60) với trễ, rủi ro, điểm kẹt; khuyên đi ngay hay đợi, kèm action tự đổi đồng hồ dự báo trên bản đồ

## 🚀 Quick Start

### Yêu cầu
- Node.js 18+
- npm hoặc yarn
- Python 3.11+ (cho backend FastAPI — xem [traffic-api/README.md](../traffic-api/README.md))

### 1. Chạy backend (traffic-api)

```bash
cd traffic-api
pip install -r requirements.txt
python scripts/seed_db.py        # Nạp dữ liệu CSV vào SQLite (chạy 1 lần)
python scripts/train_model.py    # Train model XGBoost (chạy 1 lần)
python -m uvicorn main:app --port 8000
```

### 2. Chạy frontend

```bash
cd traffic-map-poc

# Install dependencies
npm install

# Copy environment file
cp .env.example .env.local
```

### Cấu hình Environment Variables

```bash
# GraphHopper API Key (lấy từ https://www.graphhopper.com/)
GRAPHHOPPER_API_KEY=your_api_key_here

# URL của backend FastAPI (mặc định http://localhost:8000)
TRAFFIC_API_URL=http://localhost:8000

# OpenRouter API Key cho chatbot LLM (tùy chọn — không có thì chat vẫn chạy rule-based)
OPENROUTER_API_KEY=your_api_key_here
OPENROUTER_MODEL=qwen/qwen3.6-flash
```

### Chạy development server

```bash
npm run dev
```

Mở http://localhost:3000 trên trình duyệt.

### Build cho production

```bash
npm run build
npm start
```

## 📁 Cấu trúc dự án

```
SmartRoute/
├── public/
│   └── data/                    # Dữ liệu road segments
│       ├── segments.csv         # Metadata road segments
│       └── nodes.csv            # Tọa độ các điểm giao lộ
├── src/
│   ├── app/
│   │   ├── page.tsx            # Trang chính
│   │   ├── layout.tsx          # Root layout
│   │   ├── globals.css         # Global styles
│   │   └── api/                # API routes
│   │       ├── segments-hcmc/  # Endpoint segments theo viewport
│   │       ├── route/          # Endpoint routing
│   │       └── route/
│   │           └── recommend-departure/  # Endpoint gợi ý giờ đi
│   ├── components/
│   │   ├── Map/                # Bản đồ MapLibre
│   │   ├── TrafficOverlay/     # Lớp hiển thị traffic
│   │   ├── SearchBox/          # Tìm kiếm địa điểm
│   │   ├── RouteLayer/         # Hiển thị tuyến đường
│   │   ├── RouteSummaryPanel/  # Panel thông tin route
│   │   └── TimePicker/         # Chọn mốc thời gian
│   └── lib/
│       ├── routing.ts          # Type definitions
│       ├── useTrafficSegments.ts  # Hook quản lý segments
│       ├── useRouteState.ts    # Hook quản lý route state
│       ├── useTrafficPredictionCache.ts  # Cache prediction
│       └── server/
│           ├── trafficData.ts         # Đọc CSV data
│           ├── graphhopper.ts         # GraphHopper integration
│           ├── routePredictionAnalysis.ts   # Phân tích traffic dọc route
│           └── departureRecommendation.ts  # Gợi ý giờ xuất phát
├── .env.example               # Environment variables template
├── next.config.js            # Next.js configuration
├── package.json              # Dependencies
├── tsconfig.json             # TypeScript configuration
└── README.md                 # This file
```

## 🎨 Architecture Overview

```
┌─────────────────┐
│   Browser UI     │
│  (Next.js App)   │
└────────┬─────────┘
         │
    ┌────┴──────┐
    │ API Routes │  (Next.js server)
    └────┬──────┘
         │
    ┌────┴─────────────────────────────┐
    │                                  │
┌───▼──────────┐              ┌────────▼────────┐
│ FastAPI      │              │  External APIs  │
│ traffic-api  │              │                 │
│ (port 8000)  │              │  GraphHopper    │
│  - /segments │              │  Nominatim (OSM)│
│  - /predict  │              │  OpenRouter LLM │
│  - /hotspots │              └─────────────────┘
│  SQLite +    │
│  XGBoost     │
└──────────────┘
```

**Tìm kiếm địa điểm** (`src/app/api/search/route.ts`): cache → local index (tên đường + landmark, trả ngay) → Nominatim (rate-limit 1 req/s, timeout 4s) → merge & dedupe. Khi Nominatim lỗi/mất mạng, cooldown breaker tạm ngắt 60s và search vẫn hoạt động với dữ liệu local.

## 📊 Nguồn dữ liệu

Dữ liệu road segments được lấy từ **HCM Traffic Data 2025** (data.veronlabs.com):
- **Đơn vị cung cấp**: Sở Giao thông Vận tải TP. Hồ Chí Minh
- **Số lượng**: 33,441 quan sát giao thông, 10,027 road segments
- **Khoảng thời gian**: 2020-07-03 đến 2021-04-22
- **Độ phân giải**: 30 phút
- **Đầu ra**: Level of Service (LOS A-F)

Dataset này được sử dụng trong dự án research "Research Traffic AI" với mô hình XGBoost đạt 97.78% accuracy.

## 🔬 PoC Notes

| Chức năng | Ý tưởng ban đầu | Hiện tại |
|-----------|-----------------|--------------|
| AI Prediction | XGBoost model inference thật | ✅ XGBoost inference thật qua FastAPI + heuristic fallback |
| Backend | FastAPI riêng | ✅ FastAPI (`traffic-api/`) + Next.js API routes làm BFF |
| Geocoding | Pelias self-hosted | Nominatim public (fallback local index tự dựng) |
| Routing | Valhalla self-hosted | GraphHopper API |
| Bản đồ nền | Vector tiles tự host | Raster tiles OSM |
| Chatbot | LLM orchestration | ✅ Rule-based intent + LLM diễn giải (OpenRouter) |
| Realtime | Feed trực tiếp | 2 hotspot demo có feed realtime |

## 🛠️ Tech Stack

- **Framework**: Next.js 15 với React 19
- **Language**: TypeScript
- **Map**: MapLibre GL JS 5
- **Routing**: GraphHopper API
- **Geocoding**: Nominatim (OSM) + local street/landmark index
- **Backend ML**: FastAPI + XGBoost + SQLite
- **Chatbot LLM**: OpenRouter (model tùy chọn qua `OPENROUTER_MODEL`)
- **Styling**: CSS Modules

## 📈 Tính năng đang phát triển

- [x] Tích hợp model XGBoost inference thật
- [x] Chatbot hỗ trợ tương tác (tư vấn giờ đi, tự tạo tuyến từ chat)
- [x] Real-time traffic updates cho hotspot demo
- [ ] Self-hosted geocoding với Pelias/Nominatim
- [ ] Self-hosted routing với Valhalla
- [ ] Vector tiles từ OSM data
- [ ] Mở rộng feed realtime toàn thành phố

## 🤝 Đóng góp

Contributions, issues và feature requests đều được chào đón!

## 📝 License

MIT License - xem file LICENSE để biết chi tiết.

## 🔗 Liên kết

- **Live Demo**: [coming soon]
- **API Docs**: [coming soon]
- **Technical Report**: xem file `latex/traffic_map_poc_technical_report.pdf`

---

**Đội ngũ phát triển**: Underrated - WebDev Adventure 2026
