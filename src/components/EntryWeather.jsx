"use client";
import { useStore } from "@/lib/store";
import Weather from "./Weather";
import styles from "./EntryWeather.module.css";

const pending = {
  saving: "조각을 저장하는 중…",
  locating: "날씨를 위해 위치를 확인하는 중…",
  loading: "기상청 예보를 불러오는 중…",
};

export default function EntryWeather({ entry, date, isToday }) {
  const { db, entryWeatherStates, retryEntryWeather } = useStore();
  if (Number.isFinite(entry.weather?.tempC)) {
    return <div className={styles.weather} role="status" aria-label="작성 시각의 기상청 날씨">
      <Weather weather={entry.weather} at={entry.at} />
    </div>;
  }
  if (!db.capabilities?.weather) return null;
  if (!isToday) return <div className={styles.weather}>작성 당시 날씨가 저장되지 않았어요. 날씨는 작성 당일에 다시 확인할 수 있어요.</div>;
  const state = entryWeatherStates?.[entry.id];
  const progress = pending[state?.status];
  const reason = state?.message || (state?.status === "error" ? "날씨를 확인하지 못했어요." : "저장된 날씨가 없어요.");
  return <div className={styles.weather}>
    <span role="status">{progress || reason}</span>
    {!progress && <button type="button" onClick={() => retryEntryWeather(date, entry.id)}>날씨 다시 확인</button>}
  </div>;
}
