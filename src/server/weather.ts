import "server-only";
import { z } from "zod";

// Weather at the moment a fragment is written, from the KMA ultra-short-term forecast (초단기예보).
// The browser sends coordinates rounded to ~1 km; they are used for this lookup only and are never
// stored or logged. KMA receives only the 5 km grid cell (nx, ny). Any failure means "no weather".

export type WeatherCode = "clear" | "cloudy" | "overcast" | "rain" | "rain_snow" | "snow" | "shower";
export type EntryWeather = { weather: WeatherCode; tempC: number };
type Item = { category: string; fcstDate: string; fcstTime: string; fcstValue: unknown };

const ENDPOINT = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtFcst";
const TIMEOUT_MS = 8000;

export class WeatherLookupError extends Error {
  constructor(public code: string, message: string, public status = 503) { super(message); }
}

/** The feature is on only when the server has a KMA key. Apply the entry_weather migration before setting it. */
export function weatherEnabled() { return Boolean(process.env.KMA_SERVICE_KEY?.trim()); }

// KMA only covers Korea; anything else (or malformed input) is treated as "no location".
const coordsSchema = z.object({ lat: z.number().min(32).max(39.5), lon: z.number().min(124).max(132) });
export function readCoords(input: unknown) {
  const r = coordsSchema.safeParse(input);
  return r.success ? { lat: Math.round(r.data.lat * 100) / 100, lon: Math.round(r.data.lon * 100) / 100 } : null;
}

/** KMA Lambert conformal conic grid (5 km cells). Seoul City Hall -> (60, 127). */
export function toGrid(lat: number, lon: number) {
  const RE = 6371.00877 / 5, rad = Math.PI / 180;
  const slat1 = 30 * rad, slat2 = 60 * rad, olon = 126 * rad, olat = 38 * rad;
  const sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(Math.tan(Math.PI / 4 + slat2 / 2) / Math.tan(Math.PI / 4 + slat1 / 2));
  const sf = (Math.pow(Math.tan(Math.PI / 4 + slat1 / 2), sn) * Math.cos(slat1)) / sn;
  const ro = (RE * sf) / Math.pow(Math.tan(Math.PI / 4 + olat / 2), sn);
  const ra = (RE * sf) / Math.pow(Math.tan(Math.PI / 4 + lat * rad / 2), sn);
  let theta = lon * rad - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return { nx: Math.floor(ra * Math.sin(theta) + 43 + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + 136 + 0.5) };
}

/** Forecasts are issued at HH:30 (KST) and served from about HH:45; before that, use the previous hour's. */
export function baseTime(now: Date) {
  const kst = new Date(now.getTime() + 9 * 3600_000);
  if (kst.getUTCMinutes() < 45) kst.setUTCHours(kst.getUTCHours() - 1);
  const iso = kst.toISOString();
  return { base_date: iso.slice(0, 10).replaceAll("-", ""), base_time: iso.slice(11, 13) + "30" };
}

const PRECIPITATION: Record<string, WeatherCode> = { "1": "rain", "2": "rain_snow", "3": "snow", "4": "shower", "5": "rain", "6": "rain_snow", "7": "snow" };
const SKY: Record<string, WeatherCode> = { "1": "clear", "3": "cloudy", "4": "overcast" };

function temperature(value: unknown): number | undefined {
  const tempC = typeof value === "string" && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim()) ? Number(value) : value;
  if (typeof tempC !== "number") return;
  if (Number.isFinite(tempC) && tempC >= -60 && tempC <= 60) return Math.round(tempC * 10) / 10;
}

/** Use the earliest slot with both a temperature and a condition. Within it, precipitation wins. */
export function toWeather(items: readonly Item[]): EntryWeather | null {
  type Slot = { tempC?: number; precipitation?: WeatherCode; sky?: WeatherCode };
  const slots = new Map<string, Slot>();
  for (const item of items) {
    if (!item || typeof item.fcstDate !== "string" || typeof item.fcstTime !== "string") continue;
    if (!/^\d{8}$/.test(item.fcstDate) || !/^(?:[01]\d|2[0-3])[0-5]\d$/.test(item.fcstTime)) continue;
    const { category, fcstValue } = item;
    if (category !== "T1H" && category !== "PTY" && category !== "SKY") continue;
    const key = item.fcstDate + item.fcstTime;
    const slot = slots.get(key) ?? {};
    if (category === "T1H") {
      slot.tempC ??= temperature(fcstValue);
    } else {
      const code = typeof fcstValue === "number" || typeof fcstValue === "string" ? String(fcstValue).trim() : "";
      if (category === "PTY" && Object.hasOwn(PRECIPITATION, code)) slot.precipitation ??= PRECIPITATION[code];
      if (category === "SKY" && Object.hasOwn(SKY, code)) slot.sky ??= SKY[code];
    }
    slots.set(key, slot);
  }
  for (const key of [...slots.keys()].sort()) {
    const { tempC, precipitation, sky } = slots.get(key)!;
    const weather = precipitation ?? sky;
    if (tempC !== undefined && weather) return { weather, tempC };
  }
  return null;
}

// One KMA call per grid cell and forecast issue, shared by everyone writing nearby.
const cache = new Map<string, Promise<EntryWeather>>();

export function lookupWeather(coords: { lat: number; lon: number }, now = new Date()): Promise<EntryWeather | null> {
  return lookupWeatherOrThrow(coords, now).catch(() => null);
}

export async function lookupWeatherOrThrow(coords: { lat: number; lon: number }, now: Date): Promise<EntryWeather> {
  const key = process.env.KMA_SERVICE_KEY?.trim();
  if (!key) throw new WeatherLookupError("weather_disabled", "날씨 서비스 연결 설정이 필요해요.");
  const { nx, ny } = toGrid(coords.lat, coords.lon), base = baseTime(now);
  const id = `${base.base_date}${base.base_time}:${nx}:${ny}`;
  const hit = cache.get(id);
  if (hit) return hit;
  if (cache.size >= 300) cache.clear();
  const pending = request(key, base, nx, ny).catch((error: unknown) => {
    if (cache.get(id) === pending) cache.delete(id);
    if (error instanceof WeatherLookupError) throw error;
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
      throw new WeatherLookupError("provider_timeout", "기상청 응답이 늦어졌어요. 잠시 후 다시 확인해 주세요.", 504);
    throw new WeatherLookupError("provider_unavailable", "기상청에 연결하지 못했어요. 잠시 후 다시 확인해 주세요.");
  });
  cache.set(id, pending);
  return pending;
}

async function request(key: string, base: { base_date: string; base_time: string }, nx: number, ny: number) {
  // data.go.kr issues the same key in an already URL-encoded form too; don't encode that one twice.
  const serviceKey = key.includes("%") ? key : encodeURIComponent(key);
  const query = new URLSearchParams({ pageNo: "1", numOfRows: "100", dataType: "JSON", ...base, nx: String(nx), ny: String(ny) });
  const response = await fetch(`${ENDPOINT}?serviceKey=${serviceKey}&${query}`, { cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });
  const data = response.ok ? await response.json() : null;
  const code = data?.response?.header?.resultCode;
  if (response.status === 429 || code === "22")
    throw new WeatherLookupError("provider_quota", "기상청 조회 한도에 도달했어요. 잠시 후 다시 확인해 주세요.", 429);
  if (code === "03")
    throw new WeatherLookupError("forecast_missing", "기상청에 이 위치와 시각의 예보가 없어요.");
  if (!response.ok || code !== "00")
    throw new WeatherLookupError("provider_unavailable", "기상청이 날씨 요청을 처리하지 못했어요. 잠시 후 다시 확인해 주세요.");
  const items = data.response.body?.items?.item;
  const weather = Array.isArray(items) ? toWeather(items) : null;
  if (!weather) throw new WeatherLookupError("forecast_missing", "기상청에 이 위치와 시각의 예보가 없어요.");
  return weather;
}
