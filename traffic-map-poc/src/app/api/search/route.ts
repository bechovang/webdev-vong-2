import { NextResponse } from 'next/server';
import { createReadStream } from 'fs';
import { existsSync } from 'fs';
import path from 'path';
import readline from 'readline';

interface SearchFeature {
  type: 'Feature';
  geometry: { coordinates: [number, number] };
  properties: {
    type: string;
    name: string;
    street?: string;
    city?: string;
    district?: string;
    county?: string;
    state?: string;
    country?: string;
    osm_key: string;
    osm_value: string;
    osm_type: string;
    osm_id: string;
  };
}

interface SearchResponse {
  features: SearchFeature[];
  source: 'nominatim' | 'local' | 'mixed';
}

interface LocalStreetEntry {
  streetName: string;
  normalizedName: string;
  lon: number;
  lat: number;
}

/** Well-known HCMC landmarks so users can search/chat common place names
 *  (chợ Bến Thành, sân bay, Vincom...) even when the external geocoder
 *  is unreachable. Coordinates are the main entrance / centroid. */
interface LandmarkPoi {
  name: string;
  aliases: string[];
  lon: number;
  lat: number;
}

const LANDMARK_POIS: LandmarkPoi[] = [
  { name: 'Chợ Bến Thành', aliases: ['ben thanh', 'cho ben thanh', 'ben thanh market'], lon: 106.6980, lat: 10.7725 },
  { name: 'Sân bay Tân Sơn Nhất', aliases: ['san bay tan son nhat', 'tan son nhat', 'san bay sai gon', 'sgn'], lon: 106.6520, lat: 10.8181 },
  { name: 'Vincom Center Đồng Khởi', aliases: ['vincom dong khoi', 'vincom center', 'vincom', 'vincom le thanh ton'], lon: 106.7033, lat: 10.7750 },
  { name: 'Vincom Mega Mall Thảo Điền', aliases: ['vincom thao dien', 'vincom mega mall thao dien'], lon: 106.7222, lat: 10.8008 },
  { name: 'Vinhomes Grand Park', aliases: ['vinhomes grand park', 'grand park'], lon: 106.8320, lat: 10.8447 },
  { name: 'Landmark 81', aliases: ['landmark 81', 'landmark81', 'vinhomes landmark'], lon: 106.7219, lat: 10.7956 },
  { name: 'Tòa nhà Bitexco', aliases: ['bitexco', 'bitexco financial tower', 'toa nha bitexco'], lon: 106.7038, lat: 10.7734 },
  { name: 'Nhà thờ Đức Bà', aliases: ['nha tho duc ba', 'nha tho sai gon', 'notre dame sai gon'], lon: 106.6991, lat: 10.7797 },
  { name: 'Dinh Độc Lập', aliases: ['dinh doc lap', 'cung doc lap', 'independence palace'], lon: 106.6965, lat: 10.7764 },
  { name: 'Bưu điện Thành phố', aliases: ['buu dien thanh pho', 'buu dien sai gon', 'buu dien'], lon: 106.7005, lat: 10.7796 },
  { name: 'Phố đi bộ Nguyễn Huệ', aliases: ['nguyen hue', 'pho di bo nguyen hue', 'duong di bo nguyen hue'], lon: 106.7016, lat: 10.7753 },
  { name: 'Phố đi bộ Phạm Ngũ Lão', aliases: ['pham ngu lao', 'pho di bo pham ngu lao', 'backpacker'], lon: 106.6926, lat: 10.7697 },
  { name: 'Chợ Tân Bình', aliases: ['cho tan binh'], lon: 106.6543, lat: 10.8049 },
  { name: 'Chợ Bình Tây', aliases: ['cho binh tay', 'cho lon'], lon: 106.6646, lat: 10.7565 },
  { name: 'Chợ Thủ Đức', aliases: ['cho thu duc'], lon: 106.7710, lat: 10.8530 },
  { name: 'Đầm Sen', aliases: ['dam sen', 'cong vien dam sen', 'khu du lich dam sen'], lon: 106.6869, lat: 10.7556 },
  { name: 'Suối Tiên', aliases: ['suoi tien', 'khu du lich suoi tien', 'cong vien suoi tien'], lon: 106.8048, lat: 10.8356 },
  { name: 'Thảo Cầm Viên (Sở thú)', aliases: ['thao cam vien', 'so thu', 'so thu thuoc vien', 'zoo'], lon: 106.7053, lat: 10.7874 },
  { name: 'Bệnh viện Chợ Rẫy', aliases: ['benh vien cho ray', 'cho ray'], lon: 106.6678, lat: 10.7787 },
  { name: 'Bệnh viện Nhân dân 115', aliases: ['benh vien 115', 'bv 115'], lon: 106.6656, lat: 10.7680 },
  { name: 'Đại học Bách Khoa', aliases: ['dai hoc bach khoa', 'dh bach khoa', 'buch khoa'], lon: 106.7040, lat: 10.7738 },
  { name: 'Đại học Kinh tế TP.HCM (A sau)', aliases: ['dai hoc kinh te', 'ueh', 'dh kinh te'], lon: 106.6901, lat: 10.7646 },
  { name: 'Đại học Khoa học Tự nhiên (ĐHQG-HCM)', aliases: ['truong khoa hoc tu nhien', 'khoa hoc tu nhien', 'dh khoa hoc tu nhien', 'khmt', 'us-hcmus'], lon: 106.8061, lat: 10.8752 },
  { name: 'Đại học Khoa học Xã hội & Nhân văn (ĐHQG-HCM)', aliases: ['truong khoa hoc xa hoi va nhan van', 'khoa hoc xa hoi', 'dh khoa hoc xa hoi va nhan van', 'ush'], lon: 106.8047, lat: 10.8731 },
  { name: 'Đại học Quốc gia TP.HCM', aliases: ['dai hoc quoc gia', 'dhqg', 'vnu hcm'], lon: 106.8026, lat: 10.8705 },
  { name: 'Đại học Y Dược TP.HCM', aliases: ['dai hoc y duoc', 'dh y duoc', 'y duoc'], lon: 106.7011, lat: 10.7759 },
  { name: 'Đại học Kỹ thuật (ĐH Quốc gia)', aliases: ['dai hoc ky thuat', 'dh ky thuat', 'hcmut'], lon: 106.7142, lat: 10.7802 },
  { name: 'Đại học Sư phạm Kỹ thuật TP.HCM', aliases: ['dai hoc su pham ky thuat', 'dh spkt', 'hcmute'], lon: 106.6827, lat: 10.8480 },
  { name: 'Đại học Kinh tế TP.HCM (UEH)', aliases: ['dai hoc kinh te', 'ueh', 'dh kinh te'], lon: 106.6901, lat: 10.7646 },
  { name: 'Đại học Luật TP.HCM', aliases: ['dai hoc luat', 'dh luat', 'uhl'], lon: 106.7100, lat: 10.7906 },
  { name: 'Đại học Kiến trúc TP.HCM', aliases: ['dai hoc kien truc', 'dh kien truc'], lon: 106.6907, lat: 10.7858 },
  { name: 'Đại học Nông Lâm TP.HCM', aliases: ['dai hoc nong lam', 'dh nong lam'], lon: 106.7604, lat: 10.8627 },
  { name: 'Ga Sài Gòn', aliases: ['ga sai gon', 'nha ga sai gon', 'ga sai gon moi'], lon: 106.6663, lat: 10.8062 },
  { name: 'Bến xe Miền Đông mới', aliases: ['ben xe mien dong', 'ben xe mien dong moi', 'mien dong'], lon: 106.7700, lat: 10.8481 },
  { name: 'Bến xe Miền Tây', aliases: ['ben xe mien tay', 'mien tay'], lon: 106.6255, lat: 10.7323 },
  { name: 'Crescent Mall (Phú Mỹ Hưng)', aliases: ['crescent mall', 'phu my hung', 'phu my hung quan 7'], lon: 106.7220, lat: 10.7330 },
  { name: 'SC VivoCity', aliases: ['vivicity', 'sc vivocity'], lon: 106.7148, lat: 10.7319 },
  { name: 'Aeon Mall Tân Phú', aliases: ['aeon mall tan phu', 'aeon tan phu'], lon: 106.6282, lat: 10.7970 },
  { name: 'Aeon Mall Bình Tân', aliases: ['aeon mall binh tan', 'aeon binh tan'], lon: 106.6006, lat: 10.7560 },
  { name: 'Công viên 23/9', aliases: ['cong vien 23 9', 'cv 23 9'], lon: 106.6915, lat: 10.7715 },
  { name: 'Hồ Bán Nguyệt (Phú Mỹ Hưng)', aliases: ['ho ban nguyet', 'the crescent'], lon: 106.7235, lat: 10.7317 },
  { name: 'Ngã tư Thủ Đức', aliases: ['nga tu thu duc', 'nga sau thu duc'], lon: 106.7741, lat: 10.8493 },
  { name: 'Ngã tư Hàng Xanh', aliases: ['nga tu hang xanh', 'hang xanh'], lon: 106.7111, lat: 10.8006 },
  { name: 'Cầu Sài Gòn', aliases: ['cau sai gon'], lon: 106.7185, lat: 10.8030 },
  { name: 'Cầu Phú Mỹ', aliases: ['cau phu my'], lon: 106.7355, lat: 10.7690 },
];

let localStreetIndexPromise: Promise<LocalStreetEntry[]> | null = null;

const LOCAL_SEARCH_LIMIT = 8;
// Nominatim (OSM) — full POI geocoder for VN, reachable from this network
// (Photon is blocked here). Free, no API key.
const NOMINATIM_API = 'https://nominatim.openstreetmap.org/search';
// Don't let a slow/blocked external geocoder stall the UX
const NOMINATIM_TIMEOUT_MS = 4000;
// If Nominatim is unreachable (timeout/network error), skip it entirely for a
// while so searches stay instant instead of paying the timeout every request
const NOMINATIM_COOLDOWN_MS = 60_000;
// Nominatim usage policy: max 1 request/second per client
const NOMINATIM_MIN_INTERVAL_MS = 1100;
// Simple result cache to avoid re-hitting the API for the same query
const RESULT_CACHE_TTL_MS = 60_000;

let nominatimCooldownUntil = 0;
let lastNominatimCallAt = 0;
const resultCache = new Map<string, { expiresAt: number; features: SearchFeature[] }>();

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = (searchParams.get('q') || '').trim();
  const lon = searchParams.get('lon');
  const lat = searchParams.get('lat');

  if (!query) {
    return NextResponse.json({ features: [], source: 'local' } satisfies SearchResponse);
  }

  // Serve cached external results instantly if we have them
  const cacheKey = `${query.toLowerCase()}|${lon ?? ''}|${lat ?? ''}`;
  const cached = resultCache.get(cacheKey);
  const externalResults =
    cached && cached.expiresAt > Date.now()
      ? cached.features
      : await fetchExternalResults(query);
  if (externalResults.length > 0 && !cached) {
    resultCache.set(cacheKey, {
      expiresAt: Date.now() + RESULT_CACHE_TTL_MS,
      features: externalResults,
    });
  }

  const localResults = await searchLocalStreetIndex(query);

  if (externalResults.length > 0 && localResults.length > 0) {
    return NextResponse.json({
      features: mergeResults(externalResults, localResults),
      source: 'mixed',
    } satisfies SearchResponse);
  }
  if (externalResults.length > 0) {
    return NextResponse.json({
      features: externalResults,
      source: 'nominatim',
    } satisfies SearchResponse);
  }
  return NextResponse.json({ features: localResults, source: 'local' } satisfies SearchResponse);
}

/** External geocoder call with timeout + rate limit + cooldown breaker. */
async function fetchExternalResults(query: string): Promise<SearchFeature[]> {
  if (Date.now() < nominatimCooldownUntil) return [];

  // Nominatim policy: max 1 req/s — briefly wait for the next slot instead of
  // dropping the query, so rapid follow-up searches still get POI results
  const waitMs = lastNominatimCallAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 1000)));
    if (Date.now() - lastNominatimCallAt < NOMINATIM_MIN_INTERVAL_MS) return [];
  }

  lastNominatimCallAt = Date.now();
  try {
    return await fetchNominatimResults(query);
  } catch {
    nominatimCooldownUntil = Date.now() + NOMINATIM_COOLDOWN_MS;
    return [];
  }
}

async function fetchNominatimResults(query: string): Promise<SearchFeature[]> {
  const url = new URL(NOMINATIM_API);
  url.searchParams.set('q', query);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('limit', String(LOCAL_SEARCH_LIMIT));
  url.searchParams.set('accept-language', 'vi');
  url.searchParams.set('countrycodes', 'vn');
  // Bias toward HCMC without excluding the rest of Vietnam
  url.searchParams.set('viewbox', '106.4,11.2,107.1,10.3');

  const res = await fetch(url.toString(), {
    headers: {
      Accept: 'application/json',
      'User-Agent': 'SmartRoute/1.0 (traffic map PoC; local dev)',
      'Accept-Language': 'vi',
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(NOMINATIM_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`Nominatim returned ${res.status}`);
  }

  interface NominatimPlace {
    lat?: string;
    lon?: string;
    name?: string;
    display_name?: string;
    type?: string;
    category?: string;
    addresstype?: string;
    address?: Record<string, string>;
    osm_type?: string;
    osm_id?: number;
  }

  const data = await res.json();
  const places: NominatimPlace[] = Array.isArray(data) ? data : [];

  return places
    .map((p) => {
      const nLat = Number(p.lat);
      const nLon = Number(p.lon);
      if (!Number.isFinite(nLat) || !Number.isFinite(nLon)) return null;
      const addr = p.address ?? {};
      const name =
        p.name || (p.display_name ?? '').split(',')[0].trim() || 'Không xác định';
      return {
        type: 'Feature' as const,
        geometry: { coordinates: [nLon, nLat] },
        properties: {
          type: p.addresstype || p.category || p.type || 'place',
          name,
          street: addr.road,
          city: addr.city || addr.town || addr.village,
          district: addr.suburb || addr.neighbourhood || addr.quarter,
          county: addr.city_district || addr.district,
          state: addr.state,
          country: addr.country,
          osm_key: p.category || 'place',
          osm_value: p.type || 'unknown',
          osm_type: p.osm_type || 'N',
          osm_id: p.osm_id != null ? String(p.osm_id) : `nom-${nLon},${nLat}`,
        },
      };
    })
    .filter((f): f is SearchFeature => f !== null);
}

/** External results first, local results after, deduped by normalized name. */
function mergeResults(external: SearchFeature[], local: SearchFeature[]): SearchFeature[] {
  const seen = new Set<string>();
  const merged: SearchFeature[] = [];
  for (const f of [...external, ...local]) {
    const key = normalizeVietnamese(f.properties.name || '');
    if (key && seen.has(key)) continue;
    seen.add(key);
    merged.push(f);
    if (merged.length >= LOCAL_SEARCH_LIMIT + 4) break;
  }
  return merged;
}

async function searchLocalStreetIndex(query: string): Promise<SearchFeature[]> {
  const normalizedQuery = normalizeVietnamese(query);
  if (!normalizedQuery) {
    return [];
  }

  // Landmarks first — exact/prefix alias matches beat street-name matches so
  // "cho ben thanh" resolves to the market, not a street containing those words
  const poiMatches: { feature: SearchFeature; score: number }[] = [];
  for (const poi of LANDMARK_POIS) {
    const names = [normalizeVietnamese(poi.name), ...poi.aliases];
    let bestScore = 0;
    for (const candidate of names) {
      const score = scorePoiMatch(candidate, normalizedQuery);
      if (score > bestScore) bestScore = score;
    }
    if (bestScore > 0) {
      poiMatches.push({
        score: bestScore,
        feature: {
          type: 'Feature',
          geometry: { coordinates: [poi.lon, poi.lat] },
          properties: {
            type: 'poi',
            name: poi.name,
            street: poi.name,
            city: 'Ho Chi Minh City',
            state: 'Ho Chi Minh City',
            country: 'Vietnam',
            osm_key: 'place',
            osm_value: 'point_of_interest',
            osm_type: 'N',
            osm_id: `poi-${normalizeVietnamese(poi.name)}`,
          },
        },
      });
    }
  }
  poiMatches.sort((a, b) => b.score - a.score);
  const topPois = poiMatches.slice(0, LOCAL_SEARCH_LIMIT).map((m) => m.feature);

  const index = await getLocalStreetIndex();
  const ranked = index
    .map((entry) => ({ entry, score: scoreStreetMatch(entry.normalizedName, normalizedQuery) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score || a.entry.streetName.localeCompare(b.entry.streetName))
    .slice(0, LOCAL_SEARCH_LIMIT);

  const streetFeatures = ranked.map(({ entry }, indexPosition) => ({
    type: 'Feature' as const,
    geometry: { coordinates: [entry.lon, entry.lat] },
    properties: {
      type: 'street',
      name: entry.streetName,
      street: entry.streetName,
      city: 'Ho Chi Minh City',
      state: 'Ho Chi Minh City',
      country: 'Vietnam',
      osm_key: 'highway',
      osm_value: 'road',
      osm_type: 'W',
      osm_id: `local-${indexPosition}-${entry.normalizedName}`,
    },
  }));

  return [...topPois, ...streetFeatures];
}

async function getLocalStreetIndex(): Promise<LocalStreetEntry[]> {
  if (!localStreetIndexPromise) {
    localStreetIndexPromise = buildLocalStreetIndex();
  }
  return localStreetIndexPromise;
}

async function buildLocalStreetIndex(): Promise<LocalStreetEntry[]> {
  const csvPath = resolveLocalCsvPath();
  const stream = createReadStream(csvPath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  const streets = new Map<string, LocalStreetEntry>();

  let isFirstLine = true;
  for await (const line of rl) {
    if (isFirstLine) {
      isFirstLine = false;
      continue;
    }

    const cols = line.split(',');
    if (cols.length < 18) {
      continue;
    }

    const streetName = cols[12]?.trim();
    const lonStart = Number(cols[14]);
    const latStart = Number(cols[15]);
    const lonEnd = Number(cols[16]);
    const latEnd = Number(cols[17]);

    if (!streetName || !Number.isFinite(lonStart) || !Number.isFinite(latStart) || !Number.isFinite(lonEnd) || !Number.isFinite(latEnd)) {
      continue;
    }

    const normalizedName = normalizeVietnamese(streetName);
    if (!normalizedName || streets.has(normalizedName)) {
      continue;
    }

    streets.set(normalizedName, {
      streetName,
      normalizedName,
      lon: (lonStart + lonEnd) / 2,
      lat: (latStart + latEnd) / 2,
    });
  }

  return Array.from(streets.values());
}

function resolveLocalCsvPath() {
  const candidatePaths = [
    path.join(process.cwd(), '..', 'traffic-api', 'data', 'research_train.csv'),
    path.join(process.cwd(), 'public', 'data', 'research_train.csv'),
  ];

  for (const candidate of candidatePaths) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  throw new Error('No local search dataset found');
}

function normalizeVietnamese(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Landmark scoring — higher weights than street scoring so POIs rank first */
function scorePoiMatch(candidate: string, query: string) {
  if (candidate === query) return 1200;
  if (candidate.startsWith(query) || query.startsWith(candidate)) return 950 - Math.abs(candidate.length - query.length);
  if (candidate.includes(query)) return 800;

  const queryParts = query.split(' ').filter(Boolean);
  const candidateTokens = candidate.split(' ');
  const matched = queryParts.filter((qp) =>
    candidateTokens.some((ct) => ct.startsWith(qp) || (qp.startsWith(ct) && qp.length - ct.length <= 2)),
  ).length;
  if (matched === queryParts.length) return 650;
  return 0;
}

function scoreStreetMatch(candidate: string, query: string) {
  if (candidate === query) return 1000;
  if (candidate.startsWith(query)) return 700 - Math.max(0, candidate.length - query.length);
  if (candidate.includes(query)) return 500 - Math.max(0, candidate.length - query.length);

  const queryParts = query.split(' ').filter(Boolean);
  if (queryParts.length === 0) return 0;

  // All query words present somewhere in the name (any order)
  const matchedParts = queryParts.filter((part) => candidate.includes(part)).length;
  if (matchedParts === queryParts.length) {
    return 300 - Math.max(0, candidate.length - query.length);
  }

  // Partial match: candidate tokens starting with each query token,
  // so slight typos on word endings still match ("nghe" ~ "nghe").
  const candidateTokens = candidate.split(' ');
  const matchedTokens = queryParts.filter((qp) =>
    candidateTokens.some((ct) => ct.startsWith(qp) || qp.startsWith(ct) && qp.length - ct.length <= 2),
  ).length;
  const ratio = matchedTokens / queryParts.length;
  if (ratio >= 0.5) {
    return Math.round(150 * ratio) - Math.max(0, candidate.length - query.length);
  }

  return 0;
}
