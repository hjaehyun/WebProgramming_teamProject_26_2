import React from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

// Run the real provider's actions through persistent hook cells, without a DOM.
// Re-rendering exposes the next Context value just as a mounted consumer sees it.
const hooks = vi.hoisted(() => ({ cells: [] as unknown[], cursor: 0 }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.cells)) hooks.cells[index] = typeof initial === "function" ? initial() : initial;
    return [hooks.cells[index], (next: unknown) => { hooks.cells[index] = typeof next === "function" ? next(hooks.cells[index]) : next; }];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.cells)) hooks.cells[index] = { current: initial };
    return hooks.cells[index];
  },
  useMemo: (factory: () => unknown) => factory(),
  useCallback: (callback: unknown) => callback,
  useEffect: () => {},
}));
import { StoreProvider } from "../src/lib/store";
import { todayKey } from "../src/lib/date";

const date = "2026-11-24";
const fetchMock = vi.fn<typeof fetch>();
function dashboard(id: string) {
  return { account: { id, email: `${id}@example.com` }, profile: { nick: id }, drafts: {}, artworks: {}, exhibition: { dates: [] }, capabilities: {} };
}
function response(value: unknown) { return new Response(JSON.stringify(value), { status: 200 }); }
function renderStore() {
  hooks.cursor = 0;
  return StoreProvider({ children: null }).props.value;
}
beforeEach(() => {
  hooks.cells = []; hooks.cursor = 0; fetchMock.mockReset();
  vi.stubGlobal("React", React); vi.stubGlobal("fetch", fetchMock);
});

describe("entry weather after a successful save", () => {
  const weather = { weather: "rain", tempC: 9 };
  const coords = { latitude: 37.56654, longitude: 126.97796 };
  const getPosition = vi.fn();
  let owner: string;
  beforeEach(() => {
    vi.useFakeTimers();
    owner = "account-a";
    getPosition.mockReset();
    vi.stubGlobal("navigator", { geolocation: { getCurrentPosition: getPosition } });
    fetchMock.mockImplementation(async (url, options) => {
      const path = String(url);
      if (path === "/api/me") return response({ ...dashboard(owner), capabilities: { weather: true } });
      if (path === "/api/me/entries") return response({ entry: JSON.parse(String(options?.body)).entry });
      if (path.endsWith("/weather")) return response({ entry: { id: path.split("/").at(-2), weather } });
      return response({ ok: true });
    });
  });
  afterEach(() => vi.useRealTimers());

  test("a slow location does not delay saving or editing and a duplicate retry shares the lookup", async () => {
    const today = todayKey();
    getPosition.mockImplementation((success) => setTimeout(() => success({ coords }), 8_000));
    await renderStore().refresh();
    const entry = renderStore().addEntry(today, "원래 조각");
    await renderStore().flushEntries();
    expect(renderStore().entryWeatherStates[entry.id].status).toBe("locating");
    await renderStore().retryEntryWeather(today, entry.id);
    expect(getPosition).toHaveBeenCalledTimes(1);
    const save = fetchMock.mock.calls.find(([url]) => url === "/api/me/entries");
    expect(JSON.parse(String(save?.[1]?.body))).toEqual({ date: today, entry });
    await renderStore().editEntry(today, entry.id, "수정한 조각");
    await vi.advanceTimersByTimeAsync(8_000);
    const weatherPost = fetchMock.mock.calls.find(([url]) => String(url).endsWith("/weather"));
    expect(JSON.parse(String(weatherPost?.[1]?.body))).toEqual({ lat: 37.57, lon: 126.98 });
    expect(renderStore().db.drafts[today][0]).toMatchObject({ id: entry.id, text: "수정한 조각", weather });
    expect(renderStore().entryWeatherStates).toEqual({});
  });

  test("permission denial gives a reason and the next attempt can update the same saved entry", async () => {
    const today = todayKey();
    getPosition.mockImplementationOnce((_success, failure) => failure({ code: 1 }));
    getPosition.mockImplementationOnce(success => success({ coords }));
    await renderStore().refresh();
    const entry = renderStore().addEntry(today, "조각");
    await renderStore().flushEntries();
    await vi.advanceTimersByTimeAsync(0);
    expect(renderStore().entryWeatherStates[entry.id]).toMatchObject({ status: "error", code: "permission_denied" });
    await renderStore().retryEntryWeather(today, entry.id);
    expect(renderStore().db.drafts[today][0]).toMatchObject({ id: entry.id, weather });
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/me/entries")).toHaveLength(1);
  });

  test("a stalled location becomes retryable and a late location cannot cross an account change", async () => {
    const today = todayKey();
    getPosition.mockImplementationOnce(() => {});
    getPosition.mockImplementationOnce(success => setTimeout(() => success({ coords }), 8_000));
    await renderStore().refresh();
    const entry = renderStore().addEntry(today, "첫 계정의 조각");
    await renderStore().flushEntries();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(renderStore().entryWeatherStates[entry.id].code).toBe("location_timeout");
    const retry = renderStore().retryEntryWeather(today, entry.id);
    owner = "account-b";
    await renderStore().refresh();
    await vi.advanceTimersByTimeAsync(8_000);
    await retry;
    expect(renderStore().entryWeatherStates).toEqual({});
    expect(renderStore().db.drafts).toEqual({});
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith("/weather"))).toBe(false);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("journal composer login-session boundary", () => {
  test("a route remount and same-account refresh retain separate drafts and editing IDs by date", async () => {
    fetchMock.mockImplementation(async () => response(dashboard("account-a")));
    await renderStore().refresh();
    const first = renderStore();
    first.setJournalComposer(date, { draft: "나의 미완성 글", editingId: "entry-a" });
    first.setJournalComposer("2026-11-23", { draft: "전날의 미완성 글" });
    await renderStore().refresh();
    expect(renderStore().journalComposers).toEqual({
      [date]: { draft: "나의 미완성 글", editingId: "entry-a" },
      "2026-11-23": { draft: "전날의 미완성 글" },
    });
  });

  test("logout clears every draft and rejects a late callback from the old account", async () => {
    fetchMock.mockImplementation(async (_url, options) => response(options?.method === "POST" ? {} : dashboard("account-a")));
    await renderStore().refresh();
    const old = renderStore();
    old.setJournalComposer(date, { draft: "비공개 글", saving: true });
    await old.signOut();
    old.setJournalComposer(date, { draft: "늦은 저장 콜백", saving: false });
    expect(renderStore().journalComposers).toEqual({});
    expect(old.isCurrentSession()).toBe(false);
    expect(renderStore().authed).toBe(false);
  });

  test("a cookie changed by another tab clears drafts before exposing the new account", async () => {
    fetchMock.mockResolvedValueOnce(response(dashboard("account-a"))).mockResolvedValueOnce(response(dashboard("account-b")));
    await renderStore().refresh();
    const old = renderStore();
    old.setJournalComposer(date, { draft: "A 계정의 개인 글", saving: true });
    await old.refresh();
    const next = renderStore();
    expect(next.db.account.id).toBe("account-b");
    expect(next.journalComposers).toEqual({});
    expect(old.isCurrentSession()).toBe(false);
    old.setJournalComposer(date, { draft: "A 계정의 늦은 콜백" });
    expect(renderStore().journalComposers).toEqual({});
    next.setJournalComposer(date, { draft: "B 계정의 새 글" });
    expect(renderStore().journalComposers[date].draft).toBe("B 계정의 새 글");
  });

  test("successful save clears only its date, leaving another day's unfinished text available", async () => {
    fetchMock.mockResolvedValue(response(dashboard("account-a")));
    await renderStore().refresh();
    const store = renderStore();
    store.setJournalComposer(date, { draft: "저장할 글" });
    store.setJournalComposer("2026-11-23", { draft: "계속 쓸 글" });
    store.setJournalComposer(date, null);
    expect(renderStore().journalComposers).toEqual({ "2026-11-23": { draft: "계속 쓸 글" } });
  });

  test("an old profile save handler cannot send the previous account's details after a login change", async () => {
    fetchMock.mockResolvedValueOnce(response(dashboard("account-a"))).mockResolvedValueOnce(response(dashboard("account-b")));
    await renderStore().refresh();
    const old = renderStore();
    await old.refresh();
    await expect(old.setProfile({ nick: "A 계정의 이름" })).rejects.toThrow("로그인 상태가 바뀌었어요");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(renderStore().db.profile.nick).toBe("account-b");
  });
});
