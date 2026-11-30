import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const dependencies = vi.hoisted(() => ({ adminClient: vi.fn(), aiConfigured: vi.fn(), illustrate: vi.fn(), selectCartoonNews: vi.fn(), planCartoonNews: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("../src/server/core/supabase/server", () => ({ adminClient: dependencies.adminClient }));
vi.mock("../src/server/core/ai", () => ({ aiConfigured: dependencies.aiConfigured, illustrate: dependencies.illustrate }));
vi.mock("../src/server/cartoon-news", () => ({ selectCartoonNews: dependencies.selectCartoonNews, planCartoonNews: dependencies.planCartoonNews }));
import { CARTOON_BUCKET, processDailyCartoon } from "../src/server/cartoons";

const date = "2026-11-25";
const now = new Date(`${date}T13:00:00Z`);
const news = { headline: "공개 뉴스 제목", summary: "확인한 공개 뉴스의 요약", selectionReason: "여러 출처에서 확인한 소식", selectedAt: now.toISOString(), cutoff: now.toISOString(), sources: [
  { title: "출처 기사", publisher: "연합뉴스", url: "https://www.yna.co.kr/view/AKR20261125000100001", publishedAt: now.toISOString() },
  { title: "확인 기사", publisher: "한겨레", url: "https://www.hani.co.kr/arti/society/society_general/1234567.html", publishedAt: now.toISOString() },
] };
const plan = { caption: "만평 해설", imagePrompt: "An editorial illustration" };
const audit = { version: "2", date, cutoff: now.toISOString(), selectedAt: now.toISOString(), selectedIssueId: "issue-1", discoveredIssues: [{ id: "issue-1", title: "공개 사건" }], eligibleIssues: [{ id: "issue-1", title: "공개 사건" }], ranking: [], durationMs: 1000 };
type Row = Record<string, unknown> & { cartoon_date: string; status: string; claim_token: string; image_path: string | null; image_prompt: string | null; attempts: number };
type Options = {
  resumed?: boolean;
  noClaim?: boolean;
  finalWrite?: "lost-response" | "rejected" | "pending";
  stateReadFails?: boolean;
  failureResponseLost?: boolean;
  selectionResponseLost?: boolean;
  beforeSelection?: (row: Row) => void;
  beforeCheckpoint?: (row: Row) => void;
  beforeFailureWrite?: (row: Row, uploadedPath: string) => void;
};

function fixture(options: Options = {}) {
  const row: Row = { cartoon_date: date, status: "processing", claim_token: "claim-1", image_path: null,
    image_prompt: options.resumed ? "Saved editorial prompt" : null, attempts: 1, stage: "searching", sources: [] };
  const objects = new Set<string>();
  let uploadedPath = "";
  let delayedFinalWrite: (() => boolean) | undefined;
  const remove = vi.fn(async (paths: string[]) => { paths.forEach(path => objects.delete(path)); return { error: null }; });
  const upload = vi.fn(async (path: string) => { uploadedPath = path; objects.add(path); return { error: null }; });
  class Query {
    changes?: Record<string, unknown>;
    filters: Array<[string, unknown]> = [];
    update(changes: Record<string, unknown>) { this.changes = changes; return this; }
    select(_columns: string) { return this; }
    eq(key: string, value: unknown) { this.filters.push([key, value]); return this; }
    async maybeSingle() {
      const matches = () => this.filters.every(([key, value]) => row[key] === value);
      const apply = () => { if (!matches()) return false; Object.assign(row, this.changes); return true; };
      if (!this.changes) {
        if (options.stateReadFails) return { data: null, error: new Error("Read unavailable") };
        return { data: matches() ? { ...row } : null, error: null };
      }
      if (this.changes.selection_audit && this.changes.headline) options.beforeSelection?.(row);
      if (this.changes.stage === "drawing") options.beforeCheckpoint?.(row);
      if (this.changes.status === "ready") {
        if (options.finalWrite === "pending") delayedFinalWrite = apply;
        else if (options.finalWrite !== "rejected") {
          if (!apply()) return { data: null, error: null };
        }
        if (options.finalWrite) return { data: null, error: new Error("Write response lost") };
      } else {
        if (this.changes.status === "failed") options.beforeFailureWrite?.(row, uploadedPath);
        if (!apply()) return { data: null, error: null };
        if (this.changes.selection_audit && this.changes.headline && options.selectionResponseLost) return { data: null, error: new Error("Selection response lost") };
        if (this.changes.status === "failed" && options.failureResponseLost) return { data: null, error: new Error("Failure response lost") };
      }
      return { data: { ...row }, error: null };
    }
  }
  const db = {
    rpc: vi.fn(async () => ({ data: options.noClaim ? [] : [{ ...row }], error: null })),
    from: vi.fn((table: string) => { if (table !== "daily_cartoons") throw new Error("Unexpected private table"); return new Query(); }),
    storage: { from: vi.fn(() => ({ upload, remove })) },
  };
  dependencies.adminClient.mockReturnValue(db);
  return { row, db, objects, upload, remove, completeDelayedWrite: () => delayedFinalWrite?.() };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  vi.stubEnv("DAILY_CARTOON_ENABLED", "true");
  dependencies.aiConfigured.mockReturnValue(true);
  dependencies.illustrate.mockResolvedValue(Buffer.from("test PNG bytes"));
  dependencies.selectCartoonNews.mockResolvedValue({ selection: news, audit });
  dependencies.planCartoonNews.mockResolvedValue(plan);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("shared cartoon worker and fenced persistence", () => {
  test("an early direct worker call stops before a claim, including explicit reselection", async () => {
    const f = fixture();
    vi.setSystemTime(new Date(now.getTime() - 1));
    expect(await processDailyCartoon(date)).toEqual({ processed: false, status: "not_due" });
    expect(await processDailyCartoon(date, true)).toEqual({ processed: false, status: "not_due" });
    expect(dependencies.adminClient).not.toHaveBeenCalled(); expect(f.db.rpc).not.toHaveBeenCalled();
    expect(dependencies.selectCartoonNews).not.toHaveBeenCalled(); expect(dependencies.illustrate).not.toHaveBeenCalled();
  });

  test("past editions can still be processed before today's opening", async () => {
    const f = fixture();
    vi.setSystemTime(new Date("2026-11-26T00:00:00Z"));
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(f.db.rpc).toHaveBeenCalledWith("claim_daily_cartoon", { p_date: date });
  });

  test("broadcast prominence metadata is preserved at the news checkpoint", async () => {
    const f = fixture();
    const sources = [{ title: "방송 첫 보도", publisher: "SBS", url: "https://news.sbs.co.kr/news/endPage.do?news_id=N1000001", publishedAt: now.toISOString(),
      prominence: { kind: "broadcast_running_order", program: "SBS 8뉴스", editionDate: date, rank: 1,
        url: "https://news.sbs.co.kr/news/programMain.do?broad_date=20261125&prog_cd=R1" } }, news.sources[0]];
    dependencies.selectCartoonNews.mockResolvedValue({ selection: { ...news, sources }, audit });
    dependencies.planCartoonNews.mockRejectedValueOnce(new Error("Planning unavailable"));
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(f.row.sources).toEqual(sources);
    Object.assign(f.row, { status: "processing", attempts: 2, claim_token: "claim-2" });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(f.row.sources).toEqual(sources);
    expect(dependencies.selectCartoonNews).toHaveBeenCalledTimes(1);
    expect(dependencies.planCartoonNews).toHaveBeenLastCalledWith({ ...news, sources }, now.getTime() + 100_000);
  });

  test("selects public news, checkpoints it, then stores one image in its token-specific path", async () => {
    const f = fixture();
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(f.db.rpc).toHaveBeenCalledWith("claim_daily_cartoon", { p_date: date });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledWith(date, now, now.getTime() + 100_000, undefined);
    expect(dependencies.planCartoonNews).toHaveBeenCalledWith(news, now.getTime() + 100_000);
    expect(dependencies.illustrate).toHaveBeenCalledWith(plan.imagePrompt);
    expect(f.row).toMatchObject({ status: "ready", stage: "drawing", headline: news.headline, sources: news.sources,
      image_prompt: plan.imagePrompt, image_path: `${date}/claim-1.png`, retry_after: null, selection_audit: audit });
    expect(f.db.storage.from).toHaveBeenCalledWith(CARTOON_BUCKET);
    expect(f.upload).toHaveBeenCalledWith(`${date}/claim-1.png`, expect.any(Buffer), { contentType: "image/png", upsert: false });
    expect(f.objects.has(f.row.image_path!)).toBe(true);
    expect(f.remove).not.toHaveBeenCalled();
  });

  test("no verifiable news becomes unavailable with a 15-minute retry cooldown and no image charge", async () => {
    const f = fixture(); dependencies.selectCartoonNews.mockResolvedValue({ selection: null, audit: { ...audit, selectedIssueId: null } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unavailable" });
    expect(f.row.status).toBe("unavailable");
    expect(f.row.selection_audit).toMatchObject({ selectedIssueId: null });
    expect(f.row.retry_after).toBe(new Date(now.getTime() + 30_000).toISOString());
    expect(dependencies.planCartoonNews).not.toHaveBeenCalled(); expect(dependencies.illustrate).not.toHaveBeenCalled(); expect(f.upload).not.toHaveBeenCalled();
  });

  test.each([3, 19])("an unavailable edition remains retryable below twenty attempts (%i used)", async attempts => {
    const f = fixture(); f.row.attempts = attempts;
    dependencies.selectCartoonNews.mockResolvedValue({ selection: null, audit: { ...audit, selectedIssueId: null } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unavailable" });
    expect(f.row.retry_after).toBe(new Date(now.getTime() + 30_000).toISOString());
    expect(f.row.attempts).toBe(attempts);
  });

  test("the last unavailable attempt has no further retry deadline", async () => {
    const f = fixture(); f.row.attempts = 20;
    dependencies.selectCartoonNews.mockResolvedValue({ selection: null, audit: { ...audit, selectedIssueId: null } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unavailable" });
    expect(f.row.retry_after).toBeNull();
    expect(f.row.attempts).toBe(20);
    expect(dependencies.illustrate).not.toHaveBeenCalled();
  });

  test("explicit reselection requests opt in at the atomic claim before a fresh search", async () => {
    const f = fixture();
    expect(await processDailyCartoon(date, true)).toEqual({ processed: true, status: "ready" });
    expect(f.db.rpc).toHaveBeenCalledWith("claim_daily_cartoon", { p_date: date, p_retry_unavailable: true });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledWith(date, now, now.getTime() + 100_000, undefined);
  });

  test("an explicit unavailable retry passes only its claimed private audit to the bounded news retry", async () => {
    const f = fixture();
    const previous = { ...audit, selectedIssueId: null, abstentionReason: "incomplete_priority_lead_evidence",
      rejected: [{ url: news.sources[0].url, reason: "fetch-unavailable" }] };
    Object.assign(f.row, { attempts: 2, selection_audit: previous });
    expect(await processDailyCartoon(date, true)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledWith(date, now, now.getTime() + 100_000, previous);
    expect(f.row.selection_audit).toEqual(audit);
  });

  test("an automatic worker does not turn a stored unavailable audit into retry URL input", async () => {
    const f = fixture();
    f.row.selection_audit = { ...audit, selectedIssueId: null, abstentionReason: "insufficient_priority_lead_evidence" };
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledWith(date, now, now.getTime() + 100_000, undefined);
  });

  test("resuming a saved prompt does not repeat news selection", async () => {
    const f = fixture({ resumed: true });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.selectCartoonNews).not.toHaveBeenCalled();
    expect(dependencies.planCartoonNews).not.toHaveBeenCalled();
    expect(dependencies.illustrate).toHaveBeenCalledWith("Saved editorial prompt");
    expect(f.row.image_prompt).toBe("Saved editorial prompt");
  });

  test("a zero-row claim incurs no news, image or storage calls", async () => {
    const f = fixture({ noClaim: true });
    expect(await processDailyCartoon(date)).toEqual({ processed: false });
    expect(dependencies.selectCartoonNews).not.toHaveBeenCalled(); expect(dependencies.illustrate).not.toHaveBeenCalled();
    expect(f.db.storage.from).not.toHaveBeenCalled();
  });

  test("disabled generation does not access the database", async () => {
    vi.stubEnv("DAILY_CARTOON_ENABLED", "false");
    expect(await processDailyCartoon(date)).toEqual({ processed: false, status: "disabled" });
    expect(dependencies.adminClient).not.toHaveBeenCalled();
    expect(dependencies.selectCartoonNews).not.toHaveBeenCalled(); expect(dependencies.illustrate).not.toHaveBeenCalled();
  });

  test("a lost lease at the plan checkpoint stops before drawing", async () => {
    const f = fixture({ beforeCheckpoint: row => { row.claim_token = "claim-2"; } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "superseded" });
    expect(f.row.claim_token).toBe("claim-2"); expect(f.row.image_prompt).toBeNull();
    expect(dependencies.illustrate).not.toHaveBeenCalled(); expect(f.upload).not.toHaveBeenCalled();
  });

  test("a lost lease at the editorial checkpoint stops before paid planning", async () => {
    const f = fixture({ beforeSelection: row => { row.claim_token = "claim-2"; } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "superseded" });
    expect(f.row.selection_audit).toBeUndefined();
    expect(dependencies.planCartoonNews).not.toHaveBeenCalled();
    expect(dependencies.illustrate).not.toHaveBeenCalled();
  });

  test("planning failure resumes the committed editorial choice without repeating discovery or ranking", async () => {
    const f = fixture();
    dependencies.planCartoonNews.mockImplementationOnce(async () => {
      expect(f.row).toMatchObject({ headline: news.headline, selection_audit: audit, image_prompt: null });
      throw new Error("Planning unavailable");
    });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(f.row).toMatchObject({ headline: news.headline, selected_at: news.selectedAt, selection_audit: audit, image_prompt: null });
    expect(dependencies.illustrate).not.toHaveBeenCalled();
    Object.assign(f.row, { status: "processing", attempts: 2, claim_token: "claim-2" });
    vi.setSystemTime(new Date(now.getTime() + 16 * 60_000));
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledTimes(1);
    expect(dependencies.planCartoonNews).toHaveBeenLastCalledWith(news, now.getTime() + 16 * 60_000 + 100_000);
    expect(f.row.selected_at).toBe(news.selectedAt);
  });

  test("a committed selection survives a lost checkpoint response", async () => {
    const f = fixture({ selectionResponseLost: true });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(dependencies.planCartoonNews).not.toHaveBeenCalled();
    expect(f.row.selection_audit).toEqual(audit);
    Object.assign(f.row, { status: "processing", attempts: 2, claim_token: "claim-2" });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.selectCartoonNews).toHaveBeenCalledTimes(1);
    expect(dependencies.planCartoonNews).toHaveBeenCalledWith(news, now.getTime() + 100_000);
  });

  test("ranking and planning receive the same deadline even after slow discovery", async () => {
    fixture();
    dependencies.selectCartoonNews.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + 95_000));
      return { selection: news, audit };
    });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(dependencies.planCartoonNews).toHaveBeenCalledWith(news, now.getTime() + 100_000);
  });

  test("an exhausted shared deadline preserves the editorial checkpoint and starts no plan or image", async () => {
    const f = fixture();
    dependencies.selectCartoonNews.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + 100_000));
      return { selection: news, audit };
    });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(f.row).toMatchObject({ headline: news.headline, selection_audit: audit, image_prompt: null });
    expect(dependencies.planCartoonNews).not.toHaveBeenCalled();
    expect(dependencies.illustrate).not.toHaveBeenCalled();
  });

  test("a stale worker cannot publish over a new token and cleans only its own image", async () => {
    const f = fixture({ resumed: true });
    f.objects.add(`${date}/claim-2.png`);
    dependencies.illustrate.mockImplementation(async () => { f.row.claim_token = "claim-2"; f.row.image_path = `${date}/claim-2.png`; return Buffer.from("png"); });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "superseded" });
    expect(f.row.image_path).toBe(`${date}/claim-2.png`);
    expect([...f.objects]).toEqual([`${date}/claim-2.png`]);
    expect(f.remove).toHaveBeenCalledWith([`${date}/claim-1.png`]);
  });

  test("a committed ready row survives a lost success response", async () => {
    const f = fixture({ finalWrite: "lost-response" });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "ready" });
    expect(f.objects.has(f.row.image_path!)).toBe(true); expect(f.remove).not.toHaveBeenCalled();
  });

  test("an unknown database state leaves the uploaded image untouched", async () => {
    const f = fixture({ finalWrite: "lost-response", stateReadFails: true });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unknown" });
    expect(f.row.status).toBe("ready"); expect(f.objects.has(f.row.image_path!)).toBe(true);
    expect(f.remove).not.toHaveBeenCalled();
  });

  test("a confirmed failure waits 30 seconds and removes its unreferenced upload", async () => {
    const f = fixture({ finalWrite: "rejected" });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(f.row.retry_after).toBe(new Date(now.getTime() + 30_000).toISOString());
    expect(f.row.error_message).toContain("30초 뒤");
    expect(f.row.image_path).toBeNull(); expect(f.objects.size).toBe(0);
  });

  test("a lost failure response preserves an upload whose database outcome is uncertain", async () => {
    const f = fixture({ finalWrite: "rejected", failureResponseLost: true });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unknown" });
    expect(f.objects.size).toBe(1); expect(f.remove).not.toHaveBeenCalled();
  });

  test("a completion racing the failure transition is neither overwritten nor deleted", async () => {
    const f = fixture({ finalWrite: "rejected", beforeFailureWrite: (row, path) => { row.status = "ready"; row.image_path = path; } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unknown" });
    expect(f.row.status).toBe("ready"); expect(f.objects.has(f.row.image_path!)).toBe(true);
    expect(f.remove).not.toHaveBeenCalled();
  });

  test("a failure cannot overwrite a newer worker's claim", async () => {
    const f = fixture({ finalWrite: "rejected", beforeFailureWrite: row => { row.claim_token = "claim-2"; } });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "unknown" });
    expect(f.row).toMatchObject({ status: "processing", claim_token: "claim-2" });
    expect(f.remove).not.toHaveBeenCalled();
  });

  test("a delayed final update cannot publish an image already removed after failure", async () => {
    const f = fixture({ finalWrite: "pending" });
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(f.completeDelayedWrite()).toBe(false); expect(f.objects.size).toBe(0);
    expect(f.row).toMatchObject({ status: "failed", image_path: null });
  });

  test.each([3, 19, 20])("provider failures distinguish retryable attempts from the twenty-attempt cap (%i used)", async attempts => {
    const f = fixture(); f.row.attempts = attempts;
    dependencies.selectCartoonNews.mockRejectedValue(new Error("provider failure"));
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    if (attempts < 20) expect(f.row.error_message).toContain("30초 뒤");
    else expect(f.row.error_message).toContain("횟수를 모두 사용");
  });

  test("provider failures expose only a fixed error and safe log metadata", async () => {
    const f = fixture();
    dependencies.selectCartoonNews.mockRejectedValue(new Error("private-provider-response-and-secret"));
    expect(await processDailyCartoon(date)).toEqual({ processed: true, status: "failed" });
    expect(String(f.row.error_message)).not.toContain("private-provider");
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private-provider");
    expect(dependencies.illustrate).not.toHaveBeenCalled(); expect(f.upload).not.toHaveBeenCalled();
  });
});
