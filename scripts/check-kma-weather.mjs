// KMA_SERVICE_KEY must be set. Run from the repository root with Node 22.13+:
// node --experimental-transform-types --conditions=react-server scripts/check-kma-weather.mjs
import { lookupWeatherOrThrow, WeatherLookupError } from "../src/server/weather.ts";

const endpoint = "https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getUltraSrtFcst";
const seoulCityHall = { lat: 37.57, lon: 126.98 };
const report = { grid: [60, 127], match: false };

// Check the nearest usable forecast directly against KMA's temperature and condition codes.
function referenceForecast(items) {
  const wet = { 1: "rain", 2: "rain_snow", 3: "snow", 4: "shower", 5: "rain", 6: "rain_snow", 7: "snow" };
  const sky = { 1: "clear", 3: "cloudy", 4: "overcast" };
  const timestamp = row => row.fcstDate + " " + row.fcstTime;
  const temperatures = items.filter(row => row.category === "T1H").sort((a, b) => timestamp(a).localeCompare(timestamp(b)));
  for (const row of temperatures) {
    const time = timestamp(row);
    const raw = String(row.fcstValue ?? "").trim();
    if (!/^\d{8} (?:[01]\d|2[0-3])[0-5]\d$/.test(time) || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw) || Math.abs(Number(raw)) > 60) continue;
    const sameTime = items.filter(item => timestamp(item) === time);
    const value = category => sameTime.find(item => item.category === category)?.fcstValue;
    const pty = String(value("PTY") ?? "").trim(), cover = String(value("SKY") ?? "").trim();
    const weather = wet[pty] ?? sky[cover];
    if (typeof weather === "string") {
      return { timeKST: time, T1H: raw, PTY: /^[0-7]$/.test(pty) ? pty : null,
        SKY: /^[1-4]$/.test(cover) ? cover : null, weather, tempC: Math.round(Number(raw) * 10) / 10 };
    }
  }
  return null;
}

// Inspect the same response the application reads. Never print the credential-bearing URL.
const nativeFetch = globalThis.fetch;
let items = [];
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  const params = url.searchParams;
  if (url.origin + url.pathname !== endpoint || params.get("nx") !== "60" || params.get("ny") !== "127") {
    throw new Error("unexpected KMA request");
  }
  report.issueKST = params.get("base_date") + " " + params.get("base_time");
  const response = await nativeFetch(input, { ...init, redirect: "error" });
  report.http = response.status;
  const envelope = (await response.clone().json().catch(() => null))?.response;
  const code = envelope?.header?.resultCode;
  report.kmaCode = /^\d{2}$/.test(code) ? code : null;
  items = Array.isArray(envelope?.body?.items?.item) ? envelope.body.items.item : [];
  report.rows = items.length;
  report.totalCount = Number(envelope?.body?.totalCount) || null;
  return response;
};

try {
  report.application = await lookupWeatherOrThrow(seoulCityHall, new Date());
  report.source = referenceForecast(items);
  report.match = report.http === 200 && report.kmaCode === "00" && report.rows > 0 &&
    report.rows === report.totalCount && report.application.weather === report.source?.weather &&
    report.application.tempC === report.source?.tempC;
} catch (error) {
  report.error = error instanceof WeatherLookupError ? error.code : "check_failed";
} finally {
  globalThis.fetch = nativeFetch;
}
console.log(JSON.stringify(report));
if (!report.match) process.exitCode = 1;
