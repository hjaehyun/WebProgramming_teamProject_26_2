// Coordinates leave the browser rounded to 2 decimals (~1 km) for the weather lookup.

export const roundCoord = (v) => Math.round(v * 100) / 100;

const TIMEOUT_MS = 45_000;
const PERMISSION_AND_POSITION_TIMEOUT_MS = 120_000;
const MAX_AGE_MS = 10 * 60 * 1000; // a position from the last 10 minutes is good enough for weather

function locationError(code, message) {
  return Object.assign(new Error(message), { code });
}
const timeoutError = () => locationError("location_timeout", "위치를 확인하는 데 시간이 오래 걸렸어요.");

export function getCoarseCoords() {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.reject(locationError("geolocation_unsupported", "이 브라우저에서는 위치 확인을 지원하지 않아요."));
  }
  return new Promise((resolve, reject) => {
    // The native timeout starts after permission is granted. Allow time for the prompt,
    // while still making retry available on browsers which never deliver a callback.
    const done = setTimeout(() => reject(timeoutError()), PERMISSION_AND_POSITION_TIMEOUT_MS);
    const fail = (error) => {
      clearTimeout(done);
      if (error?.code === 1 || error?.name === "SecurityError") {
        reject(locationError("permission_denied", "위치 접근이 차단됐어요. 사이트의 위치 권한을 허용해 주세요."));
      } else if (error?.code === 3) {
        reject(timeoutError());
      } else {
        reject(locationError("location_unavailable", "기기가 위치를 찾지 못했어요. 기기의 위치 서비스를 확인해 주세요."));
      }
    };
    try {
      navigator.geolocation.getCurrentPosition(
        (p) => {
          clearTimeout(done);
          resolve({ lat: roundCoord(p.coords.latitude), lon: roundCoord(p.coords.longitude) });
        },
        fail,
        { enableHighAccuracy: false, timeout: TIMEOUT_MS, maximumAge: MAX_AGE_MS },
      );
    } catch (error) { fail(error); }
  });
}

/**
 * Runs fn after the pending save of the same fragment (if any) settles, so an edit or delete made
 * while the add is pending can't reach the server before the add.
 */
export function afterPending(pending, id, fn) {
  const before = pending.get(id);
  return before ? before.then(fn, fn) : fn();
}
