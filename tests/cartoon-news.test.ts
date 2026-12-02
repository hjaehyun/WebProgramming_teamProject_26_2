import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../src/server/cartoon-headlines", () => ({ loadBroadcastHeadlines: vi.fn() }));
vi.mock("../src/server/cartoon-evidence", async importOriginal => ({
  ...await importOriginal<typeof import("../src/server/cartoon-evidence")>(),
  inspectNewsArticles: vi.fn(), collectHomepageSignals: vi.fn(),
}));
import { selectCartoonNews, planCartoonNews, type CartoonSelection } from "../src/server/cartoon-news";
import { inspectNewsArticles, collectHomepageSignals, normalizeNewsArticleUrl, type ArticleInspection } from "../src/server/cartoon-evidence";
import { loadBroadcastHeadlines, type BroadcastHeadline } from "../src/server/cartoon-headlines";

const day = "2026-11-25", now = new Date("2026-11-25T10:00:00.000Z");
const message = "오늘의 뉴스 근거를 확인하지 못했어요. 잠시 뒤 다시 시도해 주세요.";
const urls = ["https://news.sbs.co.kr/news/endPage.do?news_id=N1008863001", "https://www.hani.co.kr/arti/economy/economy_general/1234567.html"];
const mbcUrl = "https://imnews.imbc.com/replay/2026/nwdesk/article/6867906_37005.html";
function broadcast(url = urls[0], rank = 1): BroadcastHeadline {
  const normalized = normalizeNewsArticleUrl(url)!;
  const sbs = normalized.domain === "news.sbs.co.kr";
  return { ...normalized, title: "방송에서 확인한 첫 보도", prominence: { kind: "broadcast_running_order", editionDate: day,
    program: sbs ? "SBS 8뉴스" : "MBC 뉴스데스크", rank, url: sbs
      ? "https://news.sbs.co.kr/news/programMain.do?broad_date=20261125&prog_cd=R1"
      : "https://imnews.imbc.com/replay/2026/nwdesk/6867905_36999.html" } };
}
const bodies = [
  "BODY_PRIVATE_SENTINEL 대중교통 지원 정책의 적용 대상과 예산 규모를 취재했다. 시청 관계자는 버스와 지하철을 이용하는 시민들의 비용 부담을 줄이기 위해 새로운 제도를 마련했다고 설명했다. 시행 전 의회 심의를 거쳐야 하며 해당 안건은 다음 회의에서 논의될 예정이다. 주민 설명회에서는 신청 방법과 이용 횟수에 대한 질의가 이어졌다.",
  "독립 취재진이 국회의 재정 심의 일정을 확인하고 운수업계의 의견을 들었다. 정기 이용권 보유자와 신규 승객 사이의 차이를 검토하는 과정에서 추가 지원 기준이 제시됐다. 전문가들은 실제 이용자 수와 재원 배분을 검증할 필요가 있다고 지적했다. 현장 인터뷰에서는 출퇴근 시간대의 혼잡과 환승 편의가 별도 과제로 거론됐다.",
  "과학자들이 관측 장비에서 얻은 자료를 공개하고 새로운 연구 결과를 설명했다. 국제 공동 연구소의 분석에는 여러 나라의 독립 실험이 포함됐다. 검증 과정에서 발견된 측정 오차와 연구의 한계를 함께 발표했으며 추가 관측 일정도 제시했다. 지역 대학은 교육 자료를 배포하고 공개 강연을 열겠다고 밝혔다.",
  "해외 특파원은 긴급 회담에 참석한 당국자들의 발표를 비교해 보도했다. 협상 초안에는 국경 지역의 주민 보호와 물자 운송에 관한 구체적인 절차가 담겼다. 현지 구호단체는 필요한 지원 규모를 조사하고 통행 허가를 요청했다. 합의 내용의 이행 여부는 다음 주 독립 감시단이 확인할 계획이다.",
];
function evidence(url = urls[0], body = bodies[0], overrides: Record<string, unknown> = {}): ArticleInspection {
  const normalized = normalizeNewsArticleUrl(url)!;
  return { status: "verified", ...normalized, title: `직접 확인한 ${normalized.publisher} 기사 제목`, body,
    publishedAt: "2026-11-25T01:00:00.000Z", modifiedAt: null, byline: "취재 기자", origin: normalized.domain,
    fetchedAt: now.toISOString(), ...overrides } as ArticleInspection;
}
const issue = (id = "transport", issueUrls = urls) => ({ id, title: "교통 지원 정책 발표", category: "society", urls: issueUrls });
const editorialFacts = (overrides: Record<string, unknown> = {}) => ({ consequence: "substantial_development",
  certainty: "occurred_or_decided", reach: "broad", urgency: "near_term", ...overrides });
const rank = (id = "transport", sourceUrls = urls, overrides: Record<string, unknown> = {}) => ({
  issueId: id, sameEvent: true, hasNewDevelopment: true, importance: "high", newDevelopment: "새 지원안의 적용 대상이 발표됐다.",
  publicImpact: "대중교통 이용자의 비용과 지방 예산에 영향을 준다.", urgency: "시행 전 예산 심의가 필요하다.",
  koreanRelevance: "국내 통근자의 생활과 관련된다.", rationale: "당일 발표의 영향 범위와 시행 조건을 비교했다.", editorialFacts: editorialFacts(), sourceUrls, ...overrides,
});
const choiceRank = (sourceChoiceId: unknown, id = "transport", overrides: Record<string, unknown> = {}) => {
  const { sourceUrls: _urls, ...entry } = rank(id);
  return { ...entry, sourceChoiceId, ...overrides };
};
const selection = (id = "transport") => ({ issueId: id, headline: "대중교통 지원안, 발표에서 실행까지", summary: "지원 대상이 발표됐으며 예산 심의가 남아 있다.", selectionReason: "시민의 교통비와 공공 예산에 영향을 주는 새로운 결정이다." });
const copies = (items: ReturnType<typeof selection>[]) => Object.fromEntries(items.map(({ issueId, ...copy }) => [issueId, copy]));
const assessments = <T extends { issueId: string }>(items: T[]) => Object.fromEntries(items.map(({ issueId, ...entry }) => [issueId, entry]));
const plan = { caption: "만평 해석: 약속과 실행 사이의 거리를 다리로 표현했다.", imagePrompt: "A single-panel ink cartoon of an unfinished bridge between a bus stop and a coin, anonymous commuters waiting, no text." };
const fetchMock = vi.fn<typeof fetch>();
const inspectMock = vi.mocked(inspectNewsArticles), homepageMock = vi.mocked(collectHomepageSignals);
const headlineMock = vi.mocked(loadBroadcastHeadlines);
const inspectedUrls = () => inspectMock.mock.calls.flatMap(([requested]) => requested);
const previousAbstention = (rejected: unknown[], overrides: Record<string, unknown> = {}) => ({ version: "2", date: day,
  selectedIssueId: null, abstentionReason: "incomplete_priority_lead_evidence", rejected, ...overrides });
const previousFetch = (url: string, fetchDiagnostic?: unknown) => ({ url, reason: "fetch-unavailable", ...(fetchDiagnostic ? { fetchDiagnostic } : {}) });
let articles: ArticleInspection[];
function completed(value: unknown) {
  return { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] };
}
function discovery(issues: unknown[] = [issue()], observed = urls, leadAssignments?: unknown[]) {
  return { status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", sources: observed.map(url => ({ type: "url", url })) } },
    { type: "message", content: [{ type: "output_text", text: JSON.stringify({ issues, ...(leadAssignments ? { leadAssignments } : {}) }) }] },
  ] };
}
function corroboration(issues: { issueId: string; urls: string[] }[], observed = issues.flatMap(issue => issue.urls)) {
  return { status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", sources: observed.map(url => ({ type: "url", url })) } },
    { type: "message", content: [{ type: "output_text", text: JSON.stringify({ issues }) }] },
  ] };
}
function respond(found: unknown = discovery(), ranked: unknown = { ranking: [rank()], selection: selection() }) {
  fetchMock.mockResolvedValueOnce(Response.json(found)).mockResolvedValueOnce(Response.json(completed(ranked)));
}
const sent = (index: number) => JSON.parse(fetchMock.mock.calls[index][1]!.body as string);
const input = (index: number) => JSON.parse(sent(index).input);
const chosen = (): CartoonSelection => ({ ...selection(), sources: [], selectedAt: now.toISOString(), cutoff: now.toISOString() });
type Choice = { id: string; sourceUrls: string[] };
const exactResponses = new WeakSet<Response>();
const exactResponse = (value: unknown) => { const response = Response.json(value); exactResponses.add(response); return response; };
type FixtureRank = { issueId: string; sourceUrls?: string[]; sourceChoiceId?: string } & Record<string, unknown>;
type FixturePayload = { issues?: { id: string; urls?: string[] }[]; leadAssignments?: unknown;
  ranking?: FixtureRank[] | Record<string, Omit<FixtureRank, "issueId">>;
  selection?: ReturnType<typeof selection> | null; selections?: unknown };
let automaticEmptyCorroboration = true;
const automaticCorroborationRequests: unknown[] = [];
/** Keep old scenario fixtures readable; exactResponse always bypasses the compatibility adapter. */
const fixtureFetch: typeof fetch = async (url, options) => {
  const request = JSON.parse(options!.body as string);
  // Existing no-evidence scenarios get a bounded unsuccessful rescue. Dedicated rescue tests disable this stub.
  if (automaticEmptyCorroboration && request.text?.format?.name === "daily_news_corroboration") {
    automaticCorroborationRequests.push(request);
    const ledger = JSON.parse(request.input) as { issues: { issueId: string }[] };
    return Response.json(completed({ issues: ledger.issues.map(issue => ({ issueId: issue.issueId, urls: [] })) }));
  }
  const response = await fetchMock(url, options);
  if (!response.ok || exactResponses.has(response)) return response;
  try {
    const ledger = JSON.parse(request.input) as { requiredLeads?: { leadId: string; url: string }[];
      issues?: { id: string; sourceChoices: Choice[]; selectionEligible?: boolean }[] };
    const data = await response.clone().json() as { output?: { content?: { type: string; text?: string }[] }[] };
    const content = data.output?.flatMap(item => item.content ?? []).find(item => item.type === "output_text");
    if (!content?.text) return response;
    const payload = JSON.parse(content.text) as FixturePayload;
    if (Array.isArray(payload.issues) && !("leadAssignments" in payload)) {
      payload.leadAssignments = (ledger.requiredLeads ?? []).flatMap(lead => payload.issues!.filter(issue =>
        issue.urls?.some(raw => normalizeNewsArticleUrl(raw)?.url === lead.url)).map(issue => ({ leadId: lead.leadId, issueId: issue.id })));
    }
    if (Array.isArray(payload.ranking)) payload.ranking = payload.ranking.map(entry => {
      if ("sourceChoiceId" in entry || !Array.isArray(entry.sourceUrls)) return entry;
      const normalized = entry.sourceUrls.map(raw => normalizeNewsArticleUrl(raw)?.url ?? raw);
      const choice = ledger.issues?.find(issue => issue.id === entry.issueId)?.sourceChoices.find(choice =>
        choice.sourceUrls.length === normalized.length && choice.sourceUrls.every(url => normalized.includes(url)));
      const { sourceUrls: _urls, ...rest } = entry;
      return { ...rest, sourceChoiceId: choice?.id ?? "fixture-invalid-choice" };
    });
    if ("selection" in payload) {
      const original = payload.selection;
      const eligibleIds = ledger.issues?.filter(issue => issue.selectionEligible).map(issue => issue.id) ?? [];
      const validIds = (Array.isArray(payload.ranking) ? payload.ranking : []).filter(entry => entry.sameEvent && entry.hasNewDevelopment && entry.importance !== "low"
        && ledger.issues?.some(issue => issue.id === entry.issueId && issue.selectionEligible)).map(entry => entry.issueId);
      payload.selections = { ...Object.fromEntries(eligibleIds.map(id => [id, original != null && validIds.includes(id)
        ? copies([selection(id)])[id] : null])), ...(original == null ? {} : copies([original])) };
      delete payload.selection;
    }
    // Duplicate arrays remain invalid instead of silently overwriting a repeated candidate key.
    if (Array.isArray(payload.ranking) && new Set(payload.ranking.map(entry => entry.issueId)).size === payload.ranking.length) {
      payload.ranking = assessments(payload.ranking);
    }
    content.text = JSON.stringify(payload);
    return Response.json(data, { status: response.status, headers: response.headers });
  } catch { return response; } // Malformed, oversized and refusal fixtures must reach production unchanged.
};

beforeEach(() => {
  automaticEmptyCorroboration = true;
  automaticCorroborationRequests.length = 0;
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  articles = [evidence(urls[0], bodies[0]), evidence(urls[1], bodies[1])];
  headlineMock.mockReset().mockResolvedValue([broadcast()]);
  fetchMock.mockReset().mockRejectedValue(new Error("unexpected provider call"));
  inspectMock.mockReset().mockImplementation(async requested => articles.filter(a => requested.includes(a.url)));
  homepageMock.mockReset().mockImplementation(async (_urls, options) => [
    { domain: "news.sbs.co.kr", status: options.historical ? "historical" : "observed", observedAt: options.historical ? null : now.toISOString(), linkedUrls: options.historical ? [] : [urls[0]] },
    { domain: "hani.co.kr", status: options.historical ? "historical" : "unavailable", observedAt: null, linkedUrls: [] },
  ]);
  vi.stubGlobal("fetch", fixtureFetch); vi.stubEnv("OPENAI_API_KEY", " secret-test-key "); vi.stubEnv("OPENAI_TEXT_MODEL", " gpt-6-luna ");
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("daily cartoon candidate discovery and editorial ranking", () => {
  test("a private abstention retry rechecks an old missing article with leads and reuses only its verified body", async () => {
    articles[1] = evidence(urls[1], bodies[1] + " PRIVATE_RETRY_BODY");
    respond(discovery([issue()], [urls[0]]));
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, previousAbstention([previousFetch(urls[1])]));
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(inspectMock).toHaveBeenCalledTimes(1);
    expect(inspectMock).toHaveBeenCalledWith(urls, { deadline: now.getTime() + 4000, maxArticles: 2 });
    expect(input(0).recoveredArticles).toEqual([expect.objectContaining({ url: urls[1], body: bodies[1] + " PRIVATE_RETRY_BODY" })]);
    expect(result.audit.retryEvidence).toEqual({ attemptedUrls: [urls[1]], recoveredUrls: [urls[1]], refusedUrls: [] });
    expect(JSON.stringify(result.audit)).not.toContain("PRIVATE_RETRY_BODY");
    expect(JSON.stringify(result.audit)).not.toContain("secret-test-key");
  });
  test.each([{ version: "1" }, { date: "2026-11-24" }, { selectedIssueId: "already-selected" },
    { selectedIssueId: undefined }, { abstentionReason: "" }])("ignores a history that is not a same-date v2 abstention: %j", async overrides => {
    respond();
    await selectCartoonNews(day, now, now.getTime() + 100_000, previousAbstention([previousFetch(urls[1])], overrides));
    expect(inspectMock.mock.calls[0][0]).toEqual([urls[0]]);
    expect(input(0).recoveredArticles).toEqual([]);
  });
  test("retry hints reject unsupported addresses, deduplicate publishers, and cap preflight additions at two", async () => {
    const secondHani = "https://www.hani.co.kr/arti/society/society_general/8888888.html";
    const yna = "https://www.yna.co.kr/view/AKR20261125000100001", khan = "https://www.khan.co.kr/article/202611250002001";
    articles.push(evidence(yna, bodies[2]), evidence(khan, bodies[3]));
    respond();
    const history = previousAbstention(["http://127.0.0.1/a", "https://evil.test/story", "file:///tmp/secret", urls[0], urls[1], secondHani, yna, khan].map(url => previousFetch(url)));
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, history);
    expect(inspectMock.mock.calls[0][0]).toEqual([urls[0], urls[1], yna]);
    expect(inspectedUrls()).toEqual([urls[0], urls[1], yna]);
    expect(result.audit.retryEvidence.attemptedUrls).toEqual([urls[1], yna]);
    expect(input(0).recoveredArticles.map((article: { url: string }) => article.url)).toEqual([urls[1], yna]);
    // The model did not assign YNA to an event; merely recovering it cannot attach it or create a candidate.
    expect(result.audit.articles.map(article => article.url)).toEqual(urls);
  });
  test.each([401, 403, 429])("a fresh HTTP %i retry result excludes the publisher from discovery and avoids another fetch", async httpStatus => {
    const alternative = "https://www.khan.co.kr/article/202611250002001";
    const diagnostic = { code: "http_status", phase: "headers", httpStatus, durationMs: 100 } as const;
    articles = [evidence(urls[0]), { status: "unavailable", url: urls[1], reason: "fetch-unavailable", fetchDiagnostic: diagnostic }, evidence(alternative, bodies[2])];
    respond(discovery([issue("transport", [...urls, alternative])], [...urls, alternative]), { ranking: [rank("transport", [urls[0], alternative])], selection: selection() });
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, previousAbstention([previousFetch(urls[1])]));
    expect(sent(0).tools[0].filters.allowed_domains).not.toContain("hani.co.kr");
    expect(input(0).recoveredArticles).toEqual([]);
    expect(inspectedUrls()).toEqual([urls[0], urls[1], alternative]);
    expect(result.audit.retryEvidence.refusedUrls).toEqual([{ url: urls[1], code: "http_status", httpStatus }]);
    expect(result.selection?.sources.map(source => source.url)).toEqual([urls[0], alternative]);
  });
  test("a previously known denial is remembered without another optional request across unavailable audits", async () => {
    const prior = previousAbstention([previousFetch(urls[1], { code: "http_status", phase: "headers", httpStatus: 403, durationMs: 100 })]);
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    const first = await selectCartoonNews(day, now, now.getTime() + 100_000, prior);
    expect(first.selection).toBeNull(); expect(inspectedUrls()).toEqual([urls[0]]);
    expect(sent(0).tools[0].filters.allowed_domains).not.toContain("hani.co.kr");
    expect(automaticCorroborationRequests).toHaveLength(1);
    expect((automaticCorroborationRequests[0] as { tools: { filters: { allowed_domains: string[] } }[] }).tools[0].filters.allowed_domains).not.toContain("hani.co.kr");
    inspectMock.mockClear(); fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    const second = await selectCartoonNews(day, now, now.getTime() + 100_000, first.audit);
    expect(inspectedUrls()).toEqual([urls[0]]);
    expect(second.audit.retryEvidence.refusedUrls).toEqual(first.audit.retryEvidence.refusedUrls);
  });
  test("mandatory leads are always rechecked and a newly readable lead clears its previous refusal", async () => {
    respond();
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000,
      previousAbstention([previousFetch(urls[0], { code: "http_status", phase: "headers", httpStatus: 403, durationMs: 100 })]));
    expect(result.selection).not.toBeNull(); expect(inspectedUrls()).toEqual(urls);
    expect(sent(0).tools[0].filters.allowed_domains).toContain("news.sbs.co.kr");
    expect(result.audit.retryEvidence.refusedUrls).toEqual([]);
  });
  test("one current readable article keeps its publisher available but does not retry an older denied URL", async () => {
    const denied = "https://news.sbs.co.kr/news/endPage.do?news_id=N1001234567";
    respond(discovery([issue("transport", [...urls, denied])], [...urls, denied]));
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000,
      previousAbstention([previousFetch(denied, { code: "http_status", phase: "headers", httpStatus: 403, durationMs: 100 })]));
    expect(result.selection).not.toBeNull(); expect(inspectedUrls()).toEqual(urls);
    expect(sent(0).tools[0].filters.allowed_domains).toContain("news.sbs.co.kr");
    expect(result.audit.retryEvidence.refusedUrls).toEqual([{ url: denied, code: "http_status", httpStatus: 403 }]);
  });
  test.each([
    { code: "network", phase: "request", durationMs: 100 },
    { code: "timeout", phase: "request", durationMs: 3000 },
    { code: "stream_read", phase: "body", httpStatus: 200, durationMs: 100 },
    { code: "http_status", phase: "headers", httpStatus: 503, durationMs: 100 },
  ])("rechecks a transient previous failure %j without increasing the shared deadline", async diagnostic => {
    inspectMock.mockImplementationOnce(async requested => {
      vi.setSystemTime(new Date(now.getTime() + 3500));
      return articles.filter(article => requested.includes(article.url));
    });
    respond();
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, previousAbstention([previousFetch(urls[1], diagnostic)]));
    expect(result.selection).not.toBeNull(); expect(inspectedUrls()).toEqual(urls);
    expect(inspectMock.mock.calls[0][1].deadline).toBe(now.getTime() + 4000);
    expect(vi.mocked(console.info).mock.calls.find(([label, info]) => label === "[cartoon-news] provider started" && (info as { phase: string }).phase === "discovery")?.[1])
      .toMatchObject({ timeoutMs: 40500, remainingMs: 96500 });
  });
  test("a non-HTTP diagnostic cannot turn a status-like value into a publisher access refusal", async () => {
    respond();
    await selectCartoonNews(day, now, now.getTime() + 100_000,
      previousAbstention([previousFetch(urls[1], { code: "content_type", phase: "headers", httpStatus: 403, durationMs: 100 })]));
    expect(inspectMock.mock.calls[0][0]).toEqual([urls[0]]);
    expect(sent(0).tools[0].filters.allowed_domains).toContain("hani.co.kr");
  });
  test("recovered metadata must still satisfy the current cutoff before becoming a discovery clue", async () => {
    articles[1] = evidence(urls[1], bodies[1], { modifiedAt: "2026-11-25T10:00:01.000Z" });
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, previousAbstention([previousFetch(urls[1])]));
    expect(result.selection).toBeNull(); expect(input(0).recoveredArticles).toEqual([]);
    expect(inspectedUrls()).toEqual(urls);
    expect(result.audit.rejected).toContainEqual({ url: urls[1], reason: "outside_cutoff_or_background_window" });
    expect(result.audit.retryEvidence.recoveredUrls).toEqual([]);
  });
  test("missing or unusable broadcast listings fall back to directly verified same-day reporting", async () => {
    for (const headlines of [[], [{ ...broadcast(), prominence: { ...broadcast().prominence, editionDate: "2026-11-24" } }], [broadcast(urls[0], 2)]]) {
      headlineMock.mockResolvedValue(headlines);
      respond();
      const result = await selectCartoonNews(day, now);
      expect(result).toMatchObject({ audit: { selectionMethod: "verified_news", abstentionReason: null, strongestLeadCount: 0, selectedIssueId: "transport" } });
      expect(result.selection?.sources.map(source => source.url)).toEqual([...urls].sort());
    }
    expect(fetchMock).toHaveBeenCalledTimes(6);
    for (const index of [0, 2, 4]) expect(input(index).requiredLeads).toEqual([]);
  });
  test("a common broadcast lead excludes a separately corroborated generic market story", async () => {
    const marketUrls = ["https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(mbcUrl, bodies[2]), evidence(marketUrls[0], bodies[2]), evidence(marketUrls[1], bodies[3]));
    const leadUrls = [...urls, mbcUrl], observed = [...leadUrls, ...marketUrls];
    respond(discovery([issue("transport", leadUrls), issue("market", marketUrls)], observed), {
      ranking: [rank("market", marketUrls, { editorialFacts: editorialFacts({ consequence: "acute_emergency" }) }), rank()], selection: selection(),
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit).toMatchObject({ strongestLeadCount: 2, selectionMethod: "broadcast_lead",
      leadIssues: [{ issueId: "transport", leadingPublishers: ["news.sbs.co.kr", "imnews.imbc.com"] }] });
    expect(input(1).issues.map((event: { id: string; selectionEligible: boolean }) => [event.id, event.selectionEligible])).toEqual([["transport", true], ["market", true]]);
    expect(result.audit.eligibleIssues.map(event => event.id)).toEqual(["transport", "market"]);
    expect(result.audit.comparisonIssues.map(event => event.id)).toEqual(["transport", "market"]);
    expect(result.audit.ranking.map(event => event.issueId)).toEqual(["market", "transport"]);
    expect(input(1).issues[0].officialBroadcastHeadlines).toHaveLength(2);
    expect(input(0).requiredLeads.map((lead: { leadId: string; verifiedArticle: { body: string } }) => [lead.leadId, lead.verifiedArticle.body]))
      .toEqual([["lead-1", bodies[0]], ["lead-2", bodies[2]]]);
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(result.selection?.sources[0].prominence).toEqual(broadcast().prominence);
    expect(inspectMock.mock.calls[0][0].slice(0, 2)).toEqual([urls[0], mbcUrl]);
    expect(result.audit.broadcastHeadlines.every(headline => headline.sourceId && !("url" in headline))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("an uncorroborated common lead falls back to independently verified same-day major news", async () => {
    const marketUrls = ["https://www.yna.co.kr/view/AKR20261125000100001", urls[1]];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles = [evidence(urls[0], bodies[0]), evidence(mbcUrl, bodies[1], { origin: "news.sbs.co.kr" }),
      evidence(marketUrls[0], bodies[2]), evidence(marketUrls[1], bodies[3])];
    respond(discovery([issue("transport", [urls[0], mbcUrl]), issue("market", marketUrls)], [urls[0], mbcUrl, ...marketUrls]), {
      ranking: [rank("market", marketUrls)], selection: selection("market"),
    });
    const result = await selectCartoonNews(day, now);
    expect(result).toMatchObject({ audit: { strongestLeadCount: 2, selectedIssueId: "market", selectionMethod: "verified_news",
      eligibleIssues: [{ id: "market" }], abstentionReason: null } });
    expect(result.selection?.sources.map(source => source.url)).toEqual([...marketUrls].sort());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("a refused publisher is replaced by verified independent evidence in the same targeted search", async () => {
    automaticEmptyCorroboration = false;
    const additional = "https://www.khan.co.kr/article/202611250002001";
    const refused = "https://www.news1.kr/politics/assembly/6000001";
    const samePublisher = "https://www.news1.kr/politics/assembly/6000002";
    const fetchDiagnostic = { code: "http_status", phase: "headers", httpStatus: 403, durationMs: 200 } as const;
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(mbcUrl, bodies[2]), evidence(additional, bodies[3]));
    articles.push({ status: "unavailable", url: refused, reason: "fetch-unavailable", fetchDiagnostic });
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", [mbcUrl, refused])], [...urls, mbcUrl, refused],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockResolvedValueOnce(exactResponse(corroboration([{ issueId: "international", urls: [samePublisher, additional] }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const entries = ledger.issues.map((entry: { id: string; sourceChoices: Choice[] }) => choiceRank(entry.sourceChoices[0].id, entry.id, {
        editorialFacts: editorialFacts({ consequence: entry.id === "international" ? "acute_emergency" : "routine_or_prospective" }),
      }));
      return exactResponse(completed({ ranking: assessments(entries), selections: copies([selection(), selection("international")]) }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit).toMatchObject({ selectedIssueId: "international", strongestLeadCount: 1,
      corroboration: { status: "searched", targetIssueIds: ["international"], addedUrls: [additional] } });
    expect(result.audit.eligibleIssues.map(entry => entry.id).sort()).toEqual(["international", "transport"]);
    expect(input(1).issues).toHaveLength(1);
    expect(input(1).issues[0]).toMatchObject({ issueId: "international", leadArticles: [{ url: mbcUrl }] });
    expect(input(1).cutoff).toBe(input(0).cutoff);
    expect(sent(1)).toMatchObject({ max_tool_calls: 3, text: { format: { name: "daily_news_corroboration" } },
      tools: [{ type: "web_search", search_context_size: "medium" }] });
    expect(input(1).issues[0].rejectedArticles).toEqual([{ url: refused, reason: "fetch-unavailable" }]);
    expect(sent(1).tools[0].filters.allowed_domains).not.toContain("news1.kr");
    expect(result.audit.rejected).toContainEqual({ url: refused, reason: "fetch-unavailable", fetchDiagnostic });
    expect(inspectedUrls()).toEqual([urls[0], mbcUrl, urls[1], refused, additional]);
    expect(inspectMock.mock.calls[2][1].deadline).toBe(now.getTime() + 6000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result.selection?.sources.map(source => source.url)).toEqual([mbcUrl, additional]);
  });
  test.each(["empty", "same_publisher", "unobserved", "wire_copy", "old_publication", "late_modification"])(
    "an unsuccessful rescue (%s) retains diagnostics and selects the independently verified competing lead", async kind => {
      automaticEmptyCorroboration = false;
      const independent = "https://www.khan.co.kr/article/202611250002001";
      const samePublisher = "https://imnews.imbc.com/replay/2026/nwdesk/article/6867907_37005.html";
      const proposed = kind === "same_publisher" ? samePublisher : independent;
      headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
      articles.push(evidence(mbcUrl, bodies[2]), evidence(proposed, bodies[3], kind === "wire_copy" ? { origin: "imnews.imbc.com" }
        : kind === "old_publication" ? { publishedAt: "2026-11-24T03:00:00.000Z" }
        : kind === "late_modification" ? { modifiedAt: "2026-11-25T10:00:01.000Z" } : {}));
      fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", [mbcUrl])], [...urls, mbcUrl],
        [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
      fetchMock.mockResolvedValueOnce(exactResponse(corroboration([{ issueId: "international", urls: kind === "empty" ? [] : [proposed] }],
        kind === "unobserved" ? [] : [proposed])));
      fetchMock.mockResolvedValueOnce(Response.json(completed({ ranking: [rank()], selection: selection() })));
      const result = await selectCartoonNews(day, now);
      expect(result).toMatchObject({ audit: { abstentionReason: null, selectedIssueId: "transport", selectionMethod: "available_lead",
        corroboration: { status: "searched", targetIssueIds: ["international"] } } });
      expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
      expect(result.audit.eligibleIssues.map(entry => entry.id)).toEqual(["transport"]);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(inspectedUrls().filter(url => url === proposed)).toHaveLength(["empty", "same_publisher", "unobserved"].includes(kind) ? 0 : 1);
    },
  );
  test.each(["unknown", "duplicate", "missing"])("discards %s corroboration issue IDs without changing discovery assignments", async kind => {
    automaticEmptyCorroboration = false;
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", [urls[0]])], [urls[0]], [{ leadId: "lead-1", issueId: "transport" }])));
    const proposal = { issueId: "transport", urls: [urls[1]] };
    fetchMock.mockResolvedValueOnce(exactResponse(corroboration(kind === "unknown" ? [{ ...proposal, issueId: "invented" }]
      : kind === "duplicate" ? [proposal, proposal] : [])));
    const result = await selectCartoonNews(day, now);
    expect(result).toMatchObject({ selection: null, audit: { selectedIssueId: null, abstentionReason: "insufficient_verified_news_evidence",
      corroboration: { status: "failed", addedUrls: [] } } });
    expect(inspectedUrls()).toEqual([urls[0]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test.each(["http_500", "timeout", "incomplete", "malformed"])(
    "optional corroboration %s failure preserves a verified fallback and the ranking budget", async failure => {
      automaticEmptyCorroboration = false;
      const timeout = vi.spyOn(AbortSignal, "timeout");
      headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
      articles.push(evidence(mbcUrl, bodies[2]));
      fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("other", [mbcUrl])], [...urls, mbcUrl])));
      if (failure === "timeout") fetchMock.mockImplementationOnce(async () => {
        vi.setSystemTime(new Date(now.getTime() + 20_000));
        throw new DOMException("PRIVATE_PROVIDER_TIMEOUT", "TimeoutError");
      });
      else if (failure === "http_500") fetchMock.mockResolvedValueOnce(Response.json({ error: "PRIVATE_PROVIDER_ERROR" }, { status: 500 }));
      else if (failure === "incomplete") fetchMock.mockResolvedValueOnce(exactResponse({ status: "incomplete", output: [] }));
      else fetchMock.mockResolvedValueOnce(exactResponse({ status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: "{" }] }] }));
      fetchMock.mockResolvedValueOnce(Response.json(completed({ ranking: [rank()], selection: selection() })));
      const result = await selectCartoonNews(day, now, now.getTime() + 100_000);
      expect(result).toMatchObject({ audit: { selectedIssueId: "transport", selectionMethod: "available_lead", abstentionReason: null,
        corroboration: { status: "failed", targetIssueIds: ["other"], addedUrls: [] } } });
      expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([44_000, 20_000, 20_000]);
      expect(inspectedUrls()).toEqual([urls[0], mbcUrl, urls[1]]);
      expect(JSON.stringify(result)).not.toContain("PRIVATE_PROVIDER");
      expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_PROVIDER");
    });
  test("corroboration cannot attach another event's assigned official lead as independent evidence", async () => {
    automaticEmptyCorroboration = false;
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(mbcUrl, bodies[2]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", [mbcUrl])], [...urls, mbcUrl],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockResolvedValueOnce(exactResponse(corroboration([{ issueId: "international", urls: [urls[0]] }])));
    fetchMock.mockResolvedValueOnce(Response.json(completed({ ranking: [rank()], selection: selection() })));
    const result = await selectCartoonNews(day, now);
    expect(result).toMatchObject({ audit: { abstentionReason: null, selectedIssueId: "transport", selectionMethod: "available_lead",
      corroboration: { status: "searched", targetIssueIds: ["international"], addedUrls: [] } } });
    expect(result.audit.articles.filter(article => article.groups.some(group => group.issueId === "international")).map(article => article.url)).toEqual([mbcUrl]);
    expect(inspectedUrls()).toEqual([urls[0], mbcUrl, urls[1]]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  test.each([false, true])("initial attempts including retry probes (%s) leave exactly four of 24 slots for targeted corroboration", async retry => {
    automaticEmptyCorroboration = false;
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    const candidateUrls = Array.from({ length: 10 }, (_, index) => [
      `https://www.yna.co.kr/view/AKR20261125${String(index).padStart(7, "0")}`,
      `https://www.hani.co.kr/arti/economy/economy_general/${2000000 + index}.html`,
      `https://www.khan.co.kr/article/20261125${String(index).padStart(7, "0")}`,
      `https://news.sbs.co.kr/news/endPage.do?news_id=N${1000000 + index}`,
    ]);
    const extra = [["https://www.khan.co.kr/article/202611250002001", "https://news.kbs.co.kr/news/view.do?ncd=8123456"],
      ["https://news.sbs.co.kr/news/endPage.do?news_id=N1008863333", "https://www.hani.co.kr/arti/economy/economy_general/3000000.html"]];
    const failedUrl = candidateUrls[7][1];
    articles = [evidence(urls[0], bodies[0]), evidence(mbcUrl, bodies[3]),
      ...candidateUrls.flatMap((eventUrls, eventIndex) => eventUrls.map((url, index) => url === failedUrl
        ? { status: "unavailable" as const, url, reason: "fetch-unavailable" }
        : evidence(url, bodies[index], eventIndex < 2 ? { origin: eventIndex === 0 ? "news.sbs.co.kr" : "imnews.imbc.com" } : {}))),
      ...extra[0].map((url, index) => evidence(url, bodies[index + 2])),
      ...extra[1].map((url, index) => evidence(url, bodies[index]))];
    const events = candidateUrls.map((eventUrls, index) => issue(`event_${index}`, eventUrls));
    fetchMock.mockResolvedValueOnce(Response.json(discovery(events, candidateUrls.flat(),
      [{ leadId: "lead-1", issueId: "event_0" }, { leadId: "lead-2", issueId: "event_1" }])));
    fetchMock.mockResolvedValueOnce(exactResponse(corroboration(extra.map((eventUrls, index) => ({ issueId: `event_${index}`, urls: eventUrls })))));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[]; selectionEligible: boolean }[] };
      expect(ledger.issues.every(entry => entry.sourceChoices.every(choice => choice.sourceUrls.length >= 2 && choice.sourceUrls.length <= 4))).toBe(true);
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id))),
        selections: copies(ledger.issues.filter(entry => entry.selectionEligible).map(entry => selection(entry.id))) }));
    });
    const probes = retry ? [failedUrl, candidateUrls[9][0]] : [];
    const result = await selectCartoonNews(day, now, now.getTime() + 100_000, retry ? previousAbstention(probes.map(url => previousFetch(url))) : undefined), inspected = inspectedUrls();
    expect(result.selection).not.toBeNull();
    expect(inspected).toHaveLength(24); expect(new Set(inspected).size).toBe(24);
    expect(inspected).toContain(failedUrl);
    expect(inspectMock.mock.calls[0][0]).toEqual([urls[0], mbcUrl, ...probes]);
    expect(inspectMock.mock.calls[1][0]).toHaveLength(18 - probes.length);
    expect(inspectMock.mock.calls[1][1].maxArticles).toBe(18 - probes.length);
    expect(inspectMock.mock.calls[2][0]).toHaveLength(4);
    expect(inspectMock.mock.calls[2][1]).toEqual({ deadline: now.getTime() + 6000, maxArticles: 4 });
    expect(result.audit.corroboration.addedUrls.sort()).toEqual(extra.flat().sort());
    expect(result.audit.eligibleIssues.map(entry => entry.id).sort()).toEqual(result.audit.comparisonIssues.map(entry => entry.id).sort());
    expect(result.audit.selectedIssueId).toMatch(/^event_[01]$/);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  test.each([
    { elapsedMs: 20000, repairMs: 20000 }, { elapsedMs: 41000, repairMs: 11000 },
    { elapsedMs: 42000, repairMs: 10000 }, { elapsedMs: 43000, repairMs: 0 },
  ])("corroboration reserves 48 seconds and runs at most once: %j", async ({ elapsedMs, repairMs }) => {
    automaticEmptyCorroboration = false;
    const timeout = vi.spyOn(AbortSignal, "timeout"), deadline = now.getTime() + 100000;
    fetchMock.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + elapsedMs));
      return Response.json(discovery([issue("transport", [urls[0]])], [urls[0]], [{ leadId: "lead-1", issueId: "transport" }]));
    });
    if (repairMs) fetchMock.mockResolvedValueOnce(exactResponse(corroboration([{ issueId: "transport", urls: [] }])));
    const result = await selectCartoonNews(day, now, deadline);
    expect(result).toMatchObject({ selection: null, audit: { abstentionReason: "insufficient_verified_news_evidence",
      corroboration: { status: repairMs ? "searched" : "budget_unavailable", targetIssueIds: ["transport"] } } });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual(repairMs ? [44000, repairMs] : [44000]);
    expect(fetchMock).toHaveBeenCalledTimes(repairMs ? 2 : 1);
    if (repairMs) expect(elapsedMs + repairMs + 6000 + 20000 + 20000 + 2000).toBeLessThanOrEqual(100000);
  });
  test("a highly ranked generic issue remains a fallback while a viable broadcast lead wins", async () => {
    const genericUrls = ["https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001"];
    articles.push(evidence(genericUrls[0], bodies[2]), evidence(genericUrls[1], bodies[3]));
    respond(discovery([issue(), issue("generic", genericUrls)], [...urls, ...genericUrls]), {
      ranking: [rank("generic", genericUrls, { editorialFacts: editorialFacts({ consequence: "acute_emergency" }) }), rank()], selection: selection("generic"),
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit).toMatchObject({ selectedIssueId: "transport", selectionMethod: "broadcast_lead" });
    expect(result.audit.ranking[0].issueId).toBe("generic");
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
  });
  test.each([{ sameEvent: false }, { hasNewDevelopment: false }, { importance: "low" }])(
    "verified major news remains selectable when a stronger joint broadcast event is unsuitable: %j", async rejection => {
      const generic = ["https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001"];
      headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
      articles.push(evidence(mbcUrl, bodies[2]), evidence(generic[0], bodies[2]), evidence(generic[1], bodies[3]));
      respond(discovery([issue("transport", [...urls, mbcUrl]), issue("generic", generic)], [...urls, mbcUrl, ...generic]), {
        ranking: [rank("transport", urls, rejection), rank("generic", generic)], selection: selection("generic"),
      });
      const result = await selectCartoonNews(day, now);
      expect(result.audit).toMatchObject({ strongestLeadCount: 2, selectedIssueId: "generic", selectionMethod: "verified_news", abstentionReason: null });
      expect(result.selection?.sources.map(source => source.url)).toEqual([...generic].sort());
      expect(result.selection?.sources.every(source => !source.prominence)).toBe(true);
    });
  test("a November 1 archive keeps a verified lead when the other broadcaster lacks independent corroboration", async () => {
    const archiveDay = "2026-11-01", publishedAt = "2026-11-01T10:00:00.000Z";
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)].map(lead => ({ ...lead,
      prominence: { ...lead.prominence, editionDate: archiveDay } })));
    articles = [evidence(urls[0], bodies[0], { publishedAt }), evidence(urls[1], bodies[1], { publishedAt }),
      evidence(mbcUrl, bodies[2], { publishedAt })];
    respond(discovery([issue(), issue("other", [mbcUrl])], [...urls, mbcUrl]), {
      ranking: [rank()], selection: selection(),
    });
    const result = await selectCartoonNews(archiveDay, now);
    expect(result.audit).toMatchObject({ date: archiveDay, cutoff: "2026-11-01T14:59:59.999Z", selectedIssueId: "transport",
      selectionMethod: "available_lead", corroboration: { targetIssueIds: ["other"] }, abstentionReason: null });
    expect(result.selection?.sources.map(source => source.publishedAt)).toEqual([publishedAt, publishedAt]);
    expect(input(0).homepageLinks).toEqual([]);
  });
  test.each(["one_source", "wire_copy", "wrong_day", "unobserved"])(
    "fallback without broadcast evidence still rejects %s sources", async invalid => {
      headlineMock.mockResolvedValue([]);
      if (invalid === "one_source") articles = [evidence()];
      if (invalid === "wire_copy") articles[1] = evidence(urls[1], bodies[1], { origin: "news.sbs.co.kr" });
      if (invalid === "wrong_day") articles[1] = evidence(urls[1], bodies[1], { publishedAt: "2026-11-24T01:00:00.000Z" });
      fetchMock.mockResolvedValueOnce(Response.json(discovery([issue()], invalid === "unobserved" ? [urls[0]] : urls)));
      const result = await selectCartoonNews(day, now);
      expect(result).toMatchObject({ selection: null, audit: { selectionMethod: null, selectedIssueId: null,
        abstentionReason: "insufficient_verified_news_evidence" } });
      if (invalid === "unobserved") expect(inspectedUrls()).not.toContain(urls[1]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  test.each([false, true])("server facts determine the selected event and its own copy regardless of model order (reversed=%s)", async reversed => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    const acuteCopy = { ...selection(), headline: "발생한 긴급 사건의 제목", summary: "긴급 사건의 확인된 피해와 대응.", selectionReason: "현재 피해에 대한 대응이 필요하다." };
    const prospectiveCopy = { ...selection("international"), headline: "다른 후보의 전망 제목", summary: "아직 확정되지 않은 별도 전망.", selectionReason: "장기 전망에 관한 논의다." };
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const choice = (id: string) => ledger.issues.find((entry: { id: string }) => entry.id === id).sourceChoices[0].id;
      const entries = [choiceRank(choice("international"), "international", { editorialFacts: editorialFacts({
        consequence: "routine_or_prospective", certainty: "proposal_or_risk", reach: "limited", urgency: "not_immediate",
      }) }), choiceRank(choice("transport"), "transport", { editorialFacts: editorialFacts({
        consequence: "acute_emergency", certainty: "occurred_or_decided", reach: "broad", urgency: "ongoing_or_imminent",
      }) })];
      return exactResponse(completed({ ranking: assessments(reversed ? entries.reverse() : entries), selections: copies([prospectiveCopy, acuteCopy]) }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit.selectedIssueId).toBe("transport");
    expect(result.audit.ranking[0].issueId).toBe("transport");
    expect(result.selection).toMatchObject({ headline: acuteCopy.headline, summary: acuteCopy.summary, selectionReason: acuteCopy.selectionReason });
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(result.selection?.summary).not.toContain(prospectiveCopy.summary);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test.each(["missing", "duplicate_array", "unknown", "omitted_other_eligible"])("rejects %s keyed story copies at the response schema", async kind => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const ranking = ledger.issues.map((entry: { id: string; sourceChoices: Choice[] }) => choiceRank(entry.sourceChoices[0].id, entry.id));
      const selections = kind === "missing" ? {} : kind === "duplicate_array" ? [selection(), selection()]
        : kind === "unknown" ? copies([selection(), selection("international"), selection("unknown")]) : copies([selection()]);
      return exactResponse(completed({ ranking: assessments(ranking), selections }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test.each(["redundant_drafts", "null_values"])("all locally rejected eligible events abstain with %s", async copyMode => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      return exactResponse(completed({
        ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id, { sameEvent: false }))),
        selections: copyMode === "null_values" ? { transport: null, international: null }
          : copies([selection(), { ...selection("international"), summary: "REJECTED_DRAFT_SENTINEL" }]),
      }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result).toMatchObject({ selection: null, audit: { selectedIssueId: null, abstentionReason: "editorial_abstention" } });
    expect(result.audit.eligibleIssues).toHaveLength(2);
    expect(result.audit.ranking).toHaveLength(2);
    expect(result.audit.ranking.every(entry => entry.sameEvent === false)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("REJECTED_DRAFT_SENTINEL");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(console.warn).not.toHaveBeenCalled();
  });
  test.each([{ sameEvent: false }, { hasNewDevelopment: false }, { importance: "low" }])(
    "ignores a higher-ordered rejected event's draft and uses only the viable event's copy: %j", async rejection => {
      const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
      headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
      articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
      fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
        [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
      const validCopy = { ...selection("international"), headline: "유효한 별도 사건의 제목", summary: "유효한 사건에서만 확인한 내용.", selectionReason: "당일 확인된 독립적인 변화다." };
      fetchMock.mockImplementationOnce(async (_url, options) => {
        const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
        return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id,
          entry.id === "transport" ? { ...rejection, editorialFacts: editorialFacts({ consequence: "acute_emergency" }) } : {}))),
          selections: copies([{ ...selection(), summary: "REJECTED_DRAFT_SENTINEL" }, validCopy]) }));
      });
      const result = await selectCartoonNews(day, now);
      expect(result.audit.ranking[0].issueId).toBe("transport");
      expect(result.audit.selectedIssueId).toBe("international");
      expect(result.selection).toMatchObject({ headline: validCopy.headline, summary: validCopy.summary, selectionReason: validCopy.selectionReason });
      expect(result.selection?.sources.map(source => source.url)).toEqual(other);
      expect(JSON.stringify(result)).not.toContain("REJECTED_DRAFT_SENTINEL");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  test.each(["unknown", "missing_fallback", "duplicate_array"])("rejects %s drafts even when no eligible event remains viable", async kind => {
    const genericUrls = ["https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001"];
    articles.push(evidence(genericUrls[0], bodies[2]), evidence(genericUrls[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("generic", genericUrls)], [...urls, ...genericUrls])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      const selections = kind === "duplicate_array" ? [selection(), selection()]
        : kind === "missing_fallback" ? { transport: null } : { transport: null, generic: null, ...copies([selection("unknown")]) };
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id, { sameEvent: false }))),
        selections }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  test("a rejected eligible draft cannot stand in for a missing viable event's copy", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id,
        entry.id === "transport" ? { sameEvent: false } : {}))), selections: { ...copies([selection()]), international: null } }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "ranking_copies_invalid" });
  });
  test("the response schema requires an explicit nullable copy key for every verified fallback and broadcast issue", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    const generic = ["https://www.yna.co.kr/view/AKR20261125000100001", urls[1]];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]), evidence(generic[0], bodies[2]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other), issue("generic", generic)],
      [...urls, ...other, ...generic], [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id,
        entry.id === "international" ? { sameEvent: false } : {}))), selections: { ...copies([selection(), selection("generic")]), international: null } }));
    });
    const result = await selectCartoonNews(day, now);
    const rankingSchema = sent(1).text.format.schema.properties.ranking;
    expect(rankingSchema.type).toBe("object");
    expect(rankingSchema.additionalProperties).toBe(false);
    expect(new Set(rankingSchema.required)).toEqual(new Set(["transport", "international", "generic"]));
    expect(Object.keys(rankingSchema.properties).sort()).toEqual(["generic", "international", "transport"]);
    for (const event of input(1).issues as { id: string; sourceChoices: Choice[] }[]) {
      const assessment = rankingSchema.properties[event.id];
      expect(assessment.additionalProperties).toBe(false);
      expect(assessment.properties).not.toHaveProperty("issueId");
      expect(assessment.properties.sourceChoiceId.enum).toEqual(event.sourceChoices.map(choice => choice.id));
      expect(assessment.required).toContain("editorialFacts");
    }
    const schema = sent(1).text.format.schema.properties.selections;
    expect(schema.type).toBe("object");
    expect(schema.additionalProperties).toBe(false);
    expect(new Set(schema.required)).toEqual(new Set(["transport", "international", "generic"]));
    expect(Object.keys(schema.properties).sort()).toEqual(["generic", "international", "transport"]);
    for (const field of Object.values(schema.properties) as { anyOf: { type: string; required?: string[]; properties?: object; additionalProperties?: boolean }[] }[]) {
      expect(field.anyOf).toContainEqual({ type: "null" });
      const copySchema = field.anyOf.find(option => option.type === "object")!;
      expect(copySchema.additionalProperties).toBe(false);
      expect(copySchema.required?.sort()).toEqual(["headline", "selectionReason", "summary"]);
      expect(copySchema.properties).not.toHaveProperty("issueId");
    }
    expect(result.audit.selectedIssueId).toBe("transport");
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test.each(["transport", "international"])("a viable %s issue requires a non-null copy even when another viable copy exists", async missingId => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id))),
        selections: { ...copies([selection(), selection("international")]), [missingId]: null } }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "ranking_copies_invalid" });
  });
  test("ranking scopes sameEvent to each issue's chosen sources and assigned leads, not to different candidates", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    respond(discovery([issue(), issue("international", other)], [...urls, ...other]), {
      ranking: [rank(), rank("international", other)], selection: selection(),
    });
    const result = await selectCartoonNews(day, now);
    const ledger = input(1) as { issues: { id: string; officialBroadcastHeadlines: BroadcastHeadline[]; sourceChoices: Choice[] }[] };
    for (const [id, expectedUrls] of [["transport", urls], ["international", other]] as const) {
      const entry = ledger.issues.find(entry => entry.id === id)!;
      expect(entry.officialBroadcastHeadlines.map(lead => lead.url)).toEqual([expectedUrls[0]]);
      expect(entry.sourceChoices).toHaveLength(1);
      expect(new Set(entry.sourceChoices[0].sourceUrls)).toEqual(new Set(expectedUrls));
    }
    const instructions = sent(1).instructions as string;
    expect(instructions).toMatch(/sameEvent[^\n]*within ONE issue/);
    expect(instructions).toMatch(/chosen sourceChoiceId articles and ALL of its assigned officialBroadcastHeadlines/);
    expect(instructions).toMatch(/does NOT ask whether this issue matches other candidates/);
    expect(result.selection).not.toBeNull();
    expect(result.audit.ranking.every(entry => entry.sameEvent)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test.each(["legacy_array", "duplicate_array", "missing", "extra", "embedded_issue_id", "cross_event_choice"])(
    "rejects a raw %s assessment response without repairing it in the fixture adapter", async kind => {
      const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
      headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
      articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
      fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
        [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
      fetchMock.mockImplementationOnce(async (_url, options) => {
        const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
        const entries = ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id));
        const keyed = assessments(entries);
        let malformed: unknown = keyed;
        if (kind === "legacy_array") malformed = entries;
        if (kind === "duplicate_array") malformed = [entries[0], entries[0]];
        if (kind === "missing") delete keyed.international;
        if (kind === "extra") malformed = { ...keyed, unknown: keyed.transport };
        if (kind === "embedded_issue_id") malformed = { ...keyed, transport: { ...keyed.transport, issueId: "international" } };
        if (kind === "cross_event_choice") keyed.transport.sourceChoiceId = keyed.international.sourceChoiceId;
        return exactResponse(completed({ ranking: malformed, selections: copies([selection(), selection("international")]) }));
      });
      await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });
  test("medium importance remains eligible and the explicit editorial policy chooses between equally placed broadcasts", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    respond(discovery([issue(), issue("international", other)], [...urls, ...other]), {
      ranking: [rank("international", other), rank("transport", urls, {
        importance: "medium", editorialFacts: editorialFacts({ consequence: "acute_emergency" }),
      })], selection: selection("international"),
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit.selectedIssueId).toBe("transport");
    expect(result.audit.ranking[0]).toMatchObject({ issueId: "transport", importance: "medium" });
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
  });
  test("certainty instructions distinguish disclosure of a past action from an explicitly evidenced new action today", async () => {
    respond();
    await selectCartoonNews(day, now);
    const instructions = sent(1).instructions as string;
    expect(instructions).toMatch(/In newDevelopment, state when that action occurred and what became new on the requested day/);
    expect(instructions).toMatch(/resolve relative dates against that source's publication date and stated timezone/);
    expect(instructions).toMatch(/Publication of video, images, an investigative report, witness testimony, an official announcement or a clarification about an earlier event is a DISCLOSURE/);
    expect(instructions).toMatch(/If all material actions predate the requested day and only their disclosure is new, use newly_confirmed/);
    expect(instructions).toMatch(/new rescue, sanction, response operation or decision actually taken today[^\n]*only with evidence of that new action and its timing/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(1)).not.toHaveProperty("tools");
  });
  test("the new ranking contract does not silently accept a legacy single selection", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      return exactResponse(completed({ ranking: assessments([choiceRank(ledger.issues[0].sourceChoices[0].id)]), selection: selection() }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test.each(["missing", "missing_consequence", "missing_certainty", "missing_reach", "missing_urgency",
    "invalid_consequence", "invalid_certainty", "invalid_reach", "invalid_urgency"])("rejects %s editorial facts in an explicit new response", async kind => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const full = choiceRank(ledger.issues[0].sourceChoices[0].id);
      const { editorialFacts: _facts, ...withoutFacts } = full;
      const facts: Record<string, unknown> = editorialFacts();
      const [operation, field] = kind.split("_");
      if (field && operation === "missing") delete facts[field];
      if (field && operation === "invalid") facts[field] = "invented_score";
      const entry = kind === "missing" ? withoutFacts : { ...full, editorialFacts: facts };
      return exactResponse(completed({ ranking: assessments([entry]), selections: copies([selection()]) }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test("explicit unknown fact values stay valid and rank below evidenced categories", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("international", other)], [...urls, ...other],
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "international" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input) as { issues: { id: string; sourceChoices: Choice[] }[] };
      return exactResponse(completed({ ranking: assessments(ledger.issues.map(entry => choiceRank(entry.sourceChoices[0].id, entry.id,
        entry.id === "international" ? { editorialFacts: editorialFacts({ consequence: "unknown", certainty: "unknown", reach: "unknown", urgency: "unknown" }) } : {}))),
        selections: copies([selection(), selection("international")]) }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit.selectedIssueId).toBe("transport");
    expect(result.audit.ranking.map(entry => entry.issueId)).toEqual(["transport", "international"]);
    expect(result.audit.ranking[1].editorialFacts).toEqual({ consequence: "unknown", certainty: "unknown", reach: "unknown", urgency: "unknown" });
  });
  test("cannot silently omit or ambiguously group a competing broadcaster's first report", async () => {
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(mbcUrl, bodies[2]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "lead_assignments_invalid" });
    headlineMock.mockResolvedValue([broadcast()]);
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("duplicate", urls)])));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "lead_assignments_invalid" });
    expect(fetchMock).toHaveBeenCalledTimes(4); expect(inspectedUrls()).toEqual([urls[0], mbcUrl, urls[0]]);
  });
  test.each([
    [], [{ leadId: "unknown-lead", issueId: "transport" }], [{ leadId: "lead-1", issueId: "unknown-issue" }],
    [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-1", issueId: "transport" }],
  ])("rejects missing, unknown or duplicate required-lead assignments: %j", async (...assignments) => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue()], urls, assignments)));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "lead_assignments_invalid" });
    expect(inspectedUrls()).toEqual([urls[0]]); expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("lead assignment is a required response field", async () => {
    fetchMock.mockResolvedValueOnce(exactResponse(completed({ issues: [issue()] })));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid",
      schemaIssues: [{ path: "leadAssignments", code: "invalid_type" }] });
    expect(inspectedUrls()).toEqual([urls[0]]);
  });
  test("the server attaches an assigned lead even when only corroboration URLs are repeated", async () => {
    respond(discovery([issue("transport", [urls[1]])], [urls[1]], [{ leadId: "lead-1", issueId: "transport" }]));
    expect((await selectCartoonNews(day, now)).selection?.sources.map(source => source.url)).toEqual(urls);
    expect(input(0).requiredLeads).toEqual([{ ...broadcast(), leadId: "lead-1", verifiedArticle: {
      title: "직접 확인한 SBS 기사 제목", body: bodies[0], bodyTruncated: false,
      publishedAt: "2026-11-25T01:00:00.000Z", modifiedAt: null,
    } }]);
    expect(input(1).issues[0].officialBroadcastHeadlines).toEqual([broadcast()]);
  });
  test("discovery gets each verified lead's own event facts by exact URL even when inspections return in reverse order", async () => {
    const corroboration = "https://www.yna.co.kr/view/AKR20261125000100001";
    const entranceBody = "SBS_LEAD_BODY_PRIVATE 서울 가온대학교가 입학 논술시험에서 인공지능 답변을 이용했는지 조사하기 시작했다. 대학 입학처는 고사장에 반입된 무선 장치의 사용 기록을 확인한다고 밝혔다. 이번 조사는 해당 대학의 지원자를 대상으로 하며 채점위원회가 별도의 심사 일정을 안내했다. 입시 결과에 관한 결정은 아직 나오지 않았다.";
    const qualificationBody = "MBC_LEAD_BODY_PRIVATE 부산 다온자격원은 기술사 국가자격시험에서 외부 도움을 받은 응시자의 자격을 취소했다. 감독기관은 시험장 밖 서버의 접속 기록과 통신 장비 분석 결과를 발표했다. 재발 방지를 위한 감독 인력 배치와 장비 점검 절차도 공개했다. 해당 기관은 자격증 취득 절차를 관리하며 대학 입학 전형을 주관하지 않는다.";
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles = [
      evidence(mbcUrl, qualificationBody, { title: "국가자격시험 부정행위 확인", publishedAt: "2026-11-25T02:00:00.000Z", modifiedAt: "2026-11-25T03:00:00.000Z" }),
      evidence(urls[0], entranceBody, { title: "대학 논술시험 의심 사례 조사", publishedAt: "2026-11-25T01:00:00.000Z", modifiedAt: "2026-11-25T04:00:00.000Z" }),
      evidence(corroboration, bodies[3]), evidence(urls[1], bodies[1]),
    ];
    // The response fixture deliberately assigns separate events; this tests evidence wiring, not model semantics.
    respond(discovery([issue("entrance", urls), issue("qualification", [mbcUrl, corroboration])], [...urls, mbcUrl, corroboration]), {
      ranking: [rank("qualification", [mbcUrl, corroboration]), rank("entrance")], selection: selection("qualification"),
    });
    const result = await selectCartoonNews(day, now);
    expect(input(0).requiredLeads).toEqual([
      { ...broadcast(), leadId: "lead-1", verifiedArticle: { title: "대학 논술시험 의심 사례 조사", body: entranceBody, bodyTruncated: false,
        publishedAt: "2026-11-25T01:00:00.000Z", modifiedAt: "2026-11-25T04:00:00.000Z" } },
      { ...broadcast(mbcUrl), leadId: "lead-2", verifiedArticle: { title: "국가자격시험 부정행위 확인", body: qualificationBody, bodyTruncated: false,
        publishedAt: "2026-11-25T02:00:00.000Z", modifiedAt: "2026-11-25T03:00:00.000Z" } },
    ]);
    expect(input(0).officialBroadcastHeadlines).toEqual([broadcast(), broadcast(mbcUrl)]);
    expect(JSON.stringify(input(0).requiredLeads)).not.toContain("fetchedAt");
    expect(JSON.stringify(input(0).requiredLeads)).not.toContain(bodies[1]);
    expect(JSON.stringify(input(0).requiredLeads)).not.toContain(bodies[3]);
    expect(result.audit).toMatchObject({ strongestLeadCount: 1, selectedIssueId: "qualification" });
    expect(result.audit.eligibleIssues.map(entry => entry.id).sort()).toEqual(["entrance", "qualification"]);
    expect(result.selection?.sources.map(source => source.url)).toEqual([mbcUrl, corroboration]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(inspectedUrls().filter(url => url === urls[0])).toHaveLength(1);
    expect(inspectedUrls().filter(url => url === mbcUrl)).toHaveLength(1);
    expect(JSON.stringify(result.audit)).not.toContain("LEAD_BODY_PRIVATE");
  });
  test.each([
    { length: 6000, upstreamTruncated: false, expectedTruncated: false },
    { length: 6001, upstreamTruncated: false, expectedTruncated: true },
    { length: 400, upstreamTruncated: true, expectedTruncated: true },
  ])("lead evidence is bounded consistently for discovery and ranking: %j", async ({ length, upstreamTruncated, expectedTruncated }) => {
    const body = bodies[0].padEnd(length, "가");
    articles[0] = evidence(urls[0], body, { bodyTruncated: upstreamTruncated });
    respond();
    const result = await selectCartoonNews(day, now);
    const discoveryArticle = input(0).requiredLeads[0].verifiedArticle;
    const rankingArticle = input(1).issues[0].articles.find((article: { url: string }) => article.url === urls[0]);
    expect(discoveryArticle.body).toBe(body.slice(0, 6000));
    expect(discoveryArticle.body).toHaveLength(Math.min(length, 6000));
    expect(discoveryArticle.bodyTruncated).toBe(expectedTruncated);
    expect(rankingArticle.body).toBe(discoveryArticle.body);
    expect(rankingArticle.bodyTruncated).toBe(expectedTruncated);
    expect(discoveryArticle).not.toHaveProperty("fetchedAt");
    expect(JSON.stringify(result.audit)).not.toContain("BODY_PRIVATE_SENTINEL");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("repeated lead URLs in another event cannot override the explicit assignment", async () => {
    const other = ["https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001"];
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    respond(discovery([issue(), issue("other", [urls[0], ...other])], [...urls, ...other], [{ leadId: "lead-1", issueId: "transport" }]), {
      ranking: [rank("other", other), rank()], selection: selection(),
    });
    const result = await selectCartoonNews(day, now);
    expect(result.audit.eligibleIssues.map(issue => issue.id)).toEqual(["transport", "other"]);
    expect(result.audit).toMatchObject({ selectedIssueId: "transport", selectionMethod: "broadcast_lead" });
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    const comparisonOnly = input(1).issues.find((issue: { id: string }) => issue.id === "other");
    expect(comparisonOnly.officialBroadcastHeadlines).toEqual([]);
    expect(comparisonOnly.articles.map((article: { url: string }) => article.url)).not.toContain(urls[0]);
  });
  test.each([3, 4])("two assigned leads plus %i additional articles remain valid candidates with bounded final choices", async count => {
    const additional = [urls[1], "https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001",
      "https://news.kbs.co.kr/news/view.do?ncd=8123456"].slice(0, count);
    const extraBodies = [bodies[2], bodies[3],
      "농업 현장에서는 가뭄에 대응하는 저수지 관리 방안을 논의했다. 영농조합은 관개 설비 점검 결과를 발표하고 농가별 급수 일정을 안내했다. 주민들은 작물 피해 조사와 보상 기준 마련을 요청했으며 담당 부서는 피해 신고를 접수하기로 했다. 장기적인 수자원 확보 대책도 회의 의제로 다뤄졌다.",
      "도서관은 어린이 독서 교육을 위한 새로운 운영 계획을 공개했다. 사서들은 연령별 추천 도서와 방학 중 체험 프로그램을 소개했다. 참여 신청은 다음 달부터 시작되며 보호자와 함께하는 낭독회도 마련된다. 지역 작가들은 창작 과정을 설명하는 공개 수업에 참여할 예정이다."];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles = [evidence(urls[0], bodies[0]), evidence(mbcUrl, bodies[1]), ...additional.map((url, index) => evidence(url, extraBodies[index]))];
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", additional)], additional,
      [{ leadId: "lead-1", issueId: "transport" }, { leadId: "lead-2", issueId: "transport" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const choices = ledger.issues[0].sourceChoices as Choice[];
      expect(ledger.issues[0].articles).toHaveLength(count + 2);
      expect(choices.every(choice => choice.sourceUrls.length >= 2 && choice.sourceUrls.length <= 4)).toBe(true);
      expect(choices.some(choice => choice.sourceUrls.length === 4)).toBe(true);
      const choice = choices.find(choice => choice.sourceUrls.length === 2 && choice.sourceUrls.includes(urls[0]) && choice.sourceUrls.includes(additional[0]))!;
      return exactResponse(completed({ ranking: assessments([choiceRank(choice.id)]), selections: copies([selection()]) }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result.selection?.sources.map(source => source.url)).toEqual([urls[0], additional[0]]);
    expect(inspectMock).toHaveBeenNthCalledWith(1, [urls[0], mbcUrl], expect.objectContaining({ maxArticles: 2 }));
    expect(inspectMock).toHaveBeenNthCalledWith(2, additional, expect.objectContaining({ maxArticles: 18 }));
    expect(inspectedUrls()).toEqual([urls[0], mbcUrl, ...additional]);
    expect(result.audit.articles).toHaveLength(count + 2);
  });
  test("the model still cannot provide more than four additional URLs", async () => {
    const additional = [urls[1], mbcUrl, "https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001",
      "https://news.kbs.co.kr/news/view.do?ncd=8123456"];
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", additional)], additional, [{ leadId: "lead-1", issueId: "transport" }])));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid",
      schemaIssues: [{ path: "issues.0.urls", code: "too_big", maximum: 4 }] });
    expect(inspectedUrls()).toEqual([urls[0]]);
  });
  test("unexpected assigned leads cannot expand an issue beyond six candidate articles", async () => {
    const extraLead = "https://news.sbs.co.kr/news/endPage.do?news_id=N1008863002";
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl), broadcast(extraLead)]);
    articles.push(evidence(mbcUrl, bodies[2]), evidence(extraLead, bodies[3]));
    const additional = [urls[1], "https://www.yna.co.kr/view/AKR20261125000100001", "https://www.khan.co.kr/article/202611250002001",
      "https://news.kbs.co.kr/news/view.do?ncd=8123456"];
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", additional)], additional,
      ["lead-1", "lead-2", "lead-3"].map(leadId => ({ leadId, issueId: "transport" })))));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "discovery_source_limit" });
    expect(inspectedUrls()).toEqual([urls[0], mbcUrl, extraLead]);
  });
  test.each([
    { status: "unavailable", url: mbcUrl, reason: "fetch-unavailable" },
    evidence(mbcUrl, bodies[2], { publishedAt: "2026-11-24T01:00:00Z" }),
    evidence(mbcUrl, bodies[2], { modifiedAt: "2026-11-25T10:00:01Z" }),
  ])("an unreadable, wrong-day or late-updated first report cannot block the other verified first report: %j", async faulty => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(faulty as ArticleInspection, evidence(other[1], bodies[3]));
    respond(discovery([issue()], urls));
    const result = await selectCartoonNews(day, now);
    expect(result).toMatchObject({ audit: { abstentionReason: null, selectionMethod: "available_lead", selectedIssueId: "transport" } });
    const reason = faulty.status !== "verified" ? "fetch-unavailable" : "publishedAt" in faulty && faulty.publishedAt === "2026-11-24T01:00:00Z"
      ? "not_same_day_broadcast_lead" : "outside_cutoff_or_background_window";
    expect(result.audit.rejected).toContainEqual({ url: mbcUrl, reason });
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(input(0).requiredLeads.map((lead: { url: string }) => lead.url)).toEqual([urls[0]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("a historical November 22 lead updated after cutoff is rejected before fallback discovery", async () => {
    const historicalDay = "2026-11-22";
    headlineMock.mockResolvedValue([{ ...broadcast(), prominence: { ...broadcast().prominence, editionDate: historicalDay } }]);
    articles = [evidence(urls[0], bodies[0], { publishedAt: "2026-11-22T11:00:00.000Z", modifiedAt: "2026-11-23T01:00:00.000Z" })];
    fetchMock.mockResolvedValueOnce(Response.json(discovery([], [])));
    const result = await selectCartoonNews(historicalDay, now);
    expect(result).toMatchObject({ selection: null, audit: { cutoff: "2026-11-22T14:59:59.999Z", discoveredIssues: [],
      abstentionReason: "no_discovered_issues", rejected: [{ url: urls[0], reason: "outside_cutoff_or_background_window" }] } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(input(0).requiredLeads).toEqual([]);
    expect(inspectedUrls()).toEqual([urls[0]]);
  });
  test("a missing lead inspection stays auditable while the available lead can still be selected", async () => {
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    respond();
    const result = await selectCartoonNews(day, now);
    expect(result.audit).toMatchObject({ abstentionReason: null, selectionMethod: "available_lead", selectedIssueId: "transport",
      rejected: [{ url: mbcUrl, reason: "missing_broadcast_lead_evidence" }] });
    expect(fetchMock).toHaveBeenCalledTimes(2); expect(inspectedUrls()).toEqual([urls[0], mbcUrl, urls[1]]);
  });
  test("duplicate lead listings are fetched once and already verified leads need no second inspection", async () => {
    headlineMock.mockResolvedValue([broadcast(), broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(mbcUrl, bodies[2]));
    const onlyLeads = [urls[0], mbcUrl];
    respond(discovery([issue("transport", onlyLeads)], onlyLeads), { ranking: [rank("transport", onlyLeads)], selection: selection() });
    const result = await selectCartoonNews(day, now);
    expect(result.selection?.sources.map(source => source.url)).toEqual([...onlyLeads].sort());
    expect(inspectMock).toHaveBeenCalledExactlyOnceWith(onlyLeads, { deadline: now.getTime() + 4000, maxArticles: 2 });
    expect(input(0).requiredLeads).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("the chosen server source set always restores its verified lead first", async () => {
    respond(discovery(), { ranking: [rank("transport", [...urls].reverse())], selection: selection() });
    const result = await selectCartoonNews(day, now);
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(result.selection?.sources[0].prominence).toEqual(broadcast().prominence);
    expect(result.audit.ranking[0].sourceIds.map(id => result.audit.articles.find(article => article.id === id)?.url)).toEqual(urls);
    expect(result.selection?.headline).toBe(selection().headline);
  });
  test("source choices cannot omit the official lead even when other independent articles exist", async () => {
    const other = "https://www.khan.co.kr/article/202611250002001", all = [...urls, other];
    articles.push(evidence(other, bodies[2]));
    respond(discovery([issue("transport", all)], all));
    expect((await selectCartoonNews(day, now)).selection).not.toBeNull();
    expect(input(1).issues[0].sourceChoices.every((choice: Choice) => choice.sourceUrls[0] === urls[0])).toBe(true);
    expect(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.sourceUrls)).not.toContainEqual([urls[1], other]);
  });
  test.each([
    { origin: "news.sbs.co.kr" },
    { publishedAt: "2026-11-24T01:00:00.000Z" },
  ])("source choices preserve independent same-day evidence requirements: %j", async invalid => {
    // A third, valid same-day article makes the event eligible without making
    // the old or dependent pair an available source choice.
    const other = "https://www.khan.co.kr/article/202611250002001", all = [...urls, other];
    articles[1] = evidence(urls[1], bodies[1], invalid);
    articles.push(evidence(other, bodies[2]));
    respond(discovery([issue("transport", all)], all), { ranking: [rank("transport", [urls[0], other])], selection: selection() });
    expect((await selectCartoonNews(day, now)).selection?.sources.map(source => source.url)).toEqual([urls[0], other]);
    expect(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.sourceUrls)).not.toContainEqual(urls);
  });
  test.each(["publisher", "origin", "near_duplicate"] as const)("source choices exclude %s conflicts while retaining an independent pair", async reason => {
    const conflicting = reason === "publisher" ? "https://news.sbs.co.kr/news/endPage.do?news_id=N1008863002" : urls[1];
    const independent = "https://www.khan.co.kr/article/202611250002001";
    const all = [urls[0], conflicting, independent];
    articles = [evidence(urls[0], bodies[0]), evidence(conflicting, reason === "near_duplicate" ? bodies[0] : bodies[1],
      reason === "origin" ? { origin: "news.sbs.co.kr" } : {}), evidence(independent, bodies[2])];
    respond(discovery([issue("transport", all)], all), { ranking: [rank("transport", [urls[0], independent])], selection: selection() });
    expect((await selectCartoonNews(day, now)).selection?.sources.map(source => source.url)).toEqual([urls[0], independent]);
    expect(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.sourceUrls)).toEqual([[urls[0], independent]]);
    expect(console.warn).not.toHaveBeenCalled();
  });
  test("the real repeated-publisher failure has a valid MBC lead plus Hani choice and no duplicate-MBC choice", async () => {
    const lead = "https://imnews.imbc.com/replay/2026/nwdesk/article/6868242_37004.html";
    const corroboration = "https://www.hani.co.kr/arti/international/america/1288756.html";
    const copies = ["https://imnews.imbc.com/replay/2026/nwdesk/article/6868243_37004.html", "https://imnews.imbc.com/replay/2026/nwdesk/article/6868245_37004.html"];
    headlineMock.mockResolvedValue([broadcast(lead)]);
    articles = [evidence(lead, bodies[0]), evidence(corroboration, bodies[1]), evidence(copies[0], bodies[2]), evidence(copies[1], bodies[3])];
    const all = [copies[0], copies[1], corroboration, lead];
    respond(discovery([issue("huang", all)], all), { ranking: [rank("huang", [lead, corroboration])], selection: selection("huang") });
    const result = await selectCartoonNews(day, now);
    expect(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.sourceUrls)).toEqual([[lead, corroboration]]);
    expect(result.selection?.sources.map(source => source.url)).toEqual([lead, corroboration]);
    expect(result.audit.ranking[0]).not.toHaveProperty("sourceChoiceId");
    expect(sent(1).text.format.schema.properties.ranking.properties.huang.properties).not.toHaveProperty("sourceUrls");
    expect(sent(1).text.format.schema.properties.ranking.properties.huang.properties.sourceChoiceId.enum).toEqual(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.id));
  });
  test.each([undefined, null, "invented-choice"])("rejects a missing, malformed or unknown source choice ID: %j", async sourceChoiceId => {
    respond(discovery(), { ranking: [choiceRank(sourceChoiceId)], selection: selection() });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test("a globally known choice from another issue cannot be selected", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue("other", other)], [...urls, ...other])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const otherChoice = ledger.issues.find((issue: { id: string }) => issue.id === "other").sourceChoices[0].id;
      return Response.json(completed({ ranking: [choiceRank(otherChoice), choiceRank(otherChoice, "other")], selection: selection() }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test("the response cannot add a raw source URL list beside a valid choice ID", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      return Response.json(completed({ ranking: [choiceRank(ledger.issues[0].sourceChoices[0].id, "transport", { sourceUrls: urls })], selection: selection() }));
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
  });
  test("a genuine financial crisis can lead without a category penalty", async () => {
    const financialIssue = { ...issue("finance"), title: "금융시장 위기에 긴급 조치", category: "economy" };
    respond(discovery([financialIssue]), { ranking: [rank("finance")], selection: selection("finance") });
    expect((await selectCartoonNews(day, now)).audit.selectedIssueId).toBe("finance");
    expect(sent(1).instructions).toContain("Do not penalize economics");
  });
  test("the model cannot invent placement metadata in discovery or final selection", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery([{ ...issue(), prominence: broadcast().prominence }])));
    await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
    respond(discovery(), { ranking: [rank()], selection: { ...selection(), prominence: broadcast().prominence } });
    await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test("completed opened-page provenance supports corroboration, while an unfinished open does not", async () => {
    homepageMock.mockResolvedValue([]);
    const found = completed({ issues: [issue()] });
    found.output.unshift({ type: "web_search_call", status: "completed", action: { type: "open_page", url: `${urls[1]}?utm_source=test` } } as never);
    respond(found); expect((await selectCartoonNews(day, now)).selection).not.toBeNull();
    (found.output[0] as unknown as { status: string }).status = "in_progress";
    fetchMock.mockResolvedValueOnce(Response.json(found));
    expect((await selectCartoonNews(day, now)).selection).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  test("ranking receives stable URL order with timestamps and instructions to preserve intraday/final distinctions", async () => {
    articles[1] = evidence(urls[1], bodies[1], { publishedAt: "2026-11-25T08:00:00Z" });
    respond(); await selectCartoonNews(day, now);
    expect(input(1).issues[0].articles.map((article: { url: string }) => article.url)).toEqual(urls);
    expect(input(1).issues[0].articles.map((article: { publishedAt: string }) => article.publishedAt))
      .toEqual(["2026-11-25T01:00:00.000Z", "2026-11-25T08:00:00Z"]);
    expect(sent(1).instructions).toContain("earlier intraday values from closing values or later confirmed results");
    expect(input(1).issues[0].sourceChoices[0].sourceUrls[0]).toBe(urls[0]);
  });
  test("discovers broadly, directly verifies evidence, and compares news before any image planning", async () => {
    respond(); const result = await selectCartoonNews(day, now);
    expect(result.selection).toMatchObject({ headline: selection().headline, cutoff: now.toISOString(), selectedAt: now.toISOString(), sources: [
      { title: "직접 확인한 SBS 기사 제목", url: urls[0], publisher: "SBS", publishedAt: "2026-11-25T01:00:00.000Z", prominence: broadcast().prominence },
      { title: "직접 확인한 한겨레 기사 제목", url: urls[1], publisher: "한겨레", publishedAt: "2026-11-25T01:00:00.000Z" },
    ] });
    expect(result.selection).not.toHaveProperty("imagePrompt"); expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(inspectMock).toHaveBeenNthCalledWith(1, [urls[0]], { deadline: now.getTime() + 4000, maxArticles: 1 });
    expect(inspectMock).toHaveBeenNthCalledWith(2, [urls[1]], { deadline: now.getTime() + 16000, maxArticles: 19 });
    expect(inspectedUrls()).toEqual(urls);
    expect(inspectMock.mock.invocationCallOrder[0]).toBeLessThan(fetchMock.mock.invocationCallOrder[0]);
    expect(sent(0)).toMatchObject({ model: "gpt-6-luna", store: false, reasoning: { effort: "none" }, tool_choice: "required", max_tool_calls: 5 });
    expect(sent(0).tools[0].filters.allowed_domains).toContain("yna.co.kr");
    expect(input(0).officialBroadcastHeadlines).toEqual([broadcast()]);
    expect(sent(1)).not.toHaveProperty("tools"); expect(sent(1)).toMatchObject({ text: { format: { type: "json_schema", strict: true } } });
    expect(input(1).issues[0].articles[0].body).toContain("BODY_PRIVATE_SENTINEL");
    expect(input(1).issues[0].articles[0]).toMatchObject({ sameDay: true, origin: "news.sbs.co.kr" });
    expect(sent(1).instructions).toContain("Do not create a cartoon metaphor");
    expect(result.audit).toMatchObject({ version: "2", selectedIssueId: "transport", cutoff: now.toISOString(), eligibleIssues: [{ id: "transport" }] });
    expect(JSON.stringify(result.audit)).not.toContain("BODY_PRIVATE_SENTINEL"); expect(result.audit.articles[0]).not.toHaveProperty("body");
    for (const [url, init] of fetchMock.mock.calls) { expect(url).toBe("https://api.openai.com/v1/responses"); expect(init).toMatchObject({ cache: "no-store", redirect: "error" }); }
  });
  test("discovery sends strict structured output constraints for candidates and lead assignments", async () => {
    respond(); await selectCartoonNews(day, now);
    const format = sent(0).text.format;
    expect(format).toMatchObject({ name: "daily_news_discovery", type: "json_schema", strict: true });
    expect(format.schema).toMatchObject({ type: "object", additionalProperties: false,
      required: expect.arrayContaining(["issues", "leadAssignments"]),
      properties: {
        issues: { type: "array", maxItems: 10, items: { type: "object", additionalProperties: false,
          properties: { urls: { type: "array", maxItems: 4 } } } },
        leadAssignments: { type: "array", items: { type: "object", additionalProperties: false,
          required: expect.arrayContaining(["leadId", "issueId"]) } },
      },
    });
    expect(sent(0)).toMatchObject({ tool_choice: "required", max_tool_calls: 5, include: ["web_search_call.action.sources"] });
  });
  test("keeps unavailable homepage signals unknown and linked presence distinct from lead placement", async () => {
    respond(); await selectCartoonNews(day, now);
    expect(input(0).homepageLinks).toEqual([{ domain: "news.sbs.co.kr", observedAt: now.toISOString(), urls: [urls[0]] }]);
    expect(input(1).issues[0].homepageLinks).toContainEqual({ domain: "hani.co.kr", status: "unavailable", observedAt: null, linkedUrls: null });
    expect(sent(1).instructions).toContain("Homepage links indicate presence only, not front-page placement, readership or duration");
  });
  test("provenance can come from API citations or directly observed homepage links", async () => {
    const found = completed({ issues: [issue()] });
    Object.assign(found.output[0].content[0], { annotations: [{ type: "url_citation", url: urls[1] }] });
    respond(found); expect((await selectCartoonNews(day, now)).selection).not.toBeNull();
  });
  test("an invented discovery URL is excluded even if its article would pass inspection", async () => {
    homepageMock.mockResolvedValue([]); fetchMock.mockResolvedValueOnce(Response.json(discovery([issue()], [urls[0]])));
    expect((await selectCartoonNews(day, now)).selection).toBeNull();
    expect(inspectMock).toHaveBeenCalledWith([urls[0]], expect.anything()); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test.each([
    "http://www.yna.co.kr/view/AKR20261125000100001", "https://www.yna.co.kr.evil.test/view/AKR20261125000100001",
    "https://user:password@www.yna.co.kr/view/AKR20261125000100001", "https://www.yna.co.kr/",
    "https://www.yna.co.kr/search/index?query=news", "https://www.reuters.com/world/", "https://news.kbs.co.kr/news/view.do",
  ])("unsafe or non-article sources cannot reach direct inspection: %s", async url => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("unsafe", [urls[0], url])], [urls[0], url])));
    expect((await selectCartoonNews(day, now)).selection).toBeNull();
    expect(inspectMock).toHaveBeenCalledWith([urls[0]], expect.any(Object)); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test("empty discovery without verified leads and unavailable articles return auditable abstentions", async () => {
    headlineMock.mockResolvedValueOnce([]);
    fetchMock.mockResolvedValueOnce(Response.json(discovery([], [])));
    expect(await selectCartoonNews(day, now)).toMatchObject({ selection: null, audit: { discoveredIssues: [], eligibleIssues: [], selectedIssueId: null } });
    expect(inspectedUrls()).toEqual([]); articles = urls.map(url => ({ status: "unavailable", url, reason: "fetch-unavailable" }));
    fetchMock.mockResolvedValueOnce(Response.json(discovery())); const result = await selectCartoonNews(day, now);
    expect(result.selection).toBeNull(); expect(result.audit.rejected.map(item => item.url)).toEqual(expect.arrayContaining(urls)); expect(result.audit.eligibleIssues).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test("historical research uses the full KST day without current homepage observations", async () => {
    const later = new Date("2026-12-02T01:00:00Z"); vi.setSystemTime(later); respond();
    const result = await selectCartoonNews(day, later);
    expect(homepageMock).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ historical: true }));
    expect(input(0)).toMatchObject({ date: day, cutoff: "2026-11-25T14:59:59.999Z", homepageLinks: [] }); expect(sent(0).max_tool_calls).toBe(5);
    expect(input(1).issues[0].homepageLinks.every((signal: { status: string; linkedUrls: null }) => signal.status === "historical" && signal.linkedUrls === null)).toBe(true);
    expect(result.selection?.selectedAt).toBe(later.toISOString()); expect(result.audit.homepageSignals.every(signal => signal.status === "historical")).toBe(true);
  });
  test.each([
    { publishedAt: "2026-11-26T00:00:00+09:00" }, { modifiedAt: "2026-11-25T19:00:01+09:00" },
    { publishedAt: "2026-11-22T23:59:59+09:00" }, { modifiedAt: "2026-11-25T00:00:00Z" },
  ])("rejects lookahead, overly old background and inconsistent timestamps: %j", async dates => {
    articles[0] = evidence(urls[0], bodies[0], dates); fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    const result = await selectCartoonNews(day, now);
    expect(result.selection).toBeNull(); expect(result.audit.rejected[0]).toMatchObject({ reason: "outside_cutoff_or_background_window" }); expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inspectedUrls()).toEqual(urls);
  });
  test("background is retained only alongside two independent same-day anchors", async () => {
    const backgroundUrl = "https://www.khan.co.kr/article/202611240001001", all = [...urls, backgroundUrl];
    articles.push(evidence(backgroundUrl, bodies[2], { publishedAt: "2026-11-24T03:00:00Z" }));
    respond(discovery([issue("transport", all)], all), { ranking: [rank("transport", all)], selection: selection() });
    expect((await selectCartoonNews(day, now)).selection?.sources).toHaveLength(3);
    expect(input(1).issues[0].articles.find((a: { url: string }) => a.url === backgroundUrl).sameDay).toBe(false);
    articles = [articles[0], articles[2]];
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", [urls[0], backgroundUrl])], [urls[0], backgroundUrl])));
    expect((await selectCartoonNews(day, now)).selection).toBeNull();
  });
  test("different domains carrying one wire report cannot provide independent confirmation", async () => {
    articles[1] = evidence(urls[1], bodies[1], { origin: "news.sbs.co.kr" }); fetchMock.mockResolvedValueOnce(Response.json(discovery()));
    expect((await selectCartoonNews(day, now)).audit.eligibleIssues).toEqual([]); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test("syndication in another event cannot merge an unrelated event's independent sources", async () => {
    const other = ["https://www.yna.co.kr/view/AKR20261125000200001", "https://www.hani.co.kr/arti/science/science_general/1234568.html"];
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[2], { origin: "yna.co.kr" }));
    respond(discovery([issue(), issue("science", other)], [...urls, ...other]));
    const result = await selectCartoonNews(day, now);
    expect(result.audit.eligibleIssues.map(event => event.id)).toEqual(["transport"]); expect(result.selection).not.toBeNull();
  });
  test("an unselected wire background does not merge a publisher's independent same-day original", async () => {
    const backgroundUrl = "https://www.hani.co.kr/arti/economy/economy_general/1234566.html", all = [...urls, backgroundUrl];
    articles.push(evidence(backgroundUrl, bodies[2], { origin: "news.sbs.co.kr", publishedAt: "2026-11-24T03:00:00Z" }));
    respond(discovery([issue("transport", all)], all));
    const result = await selectCartoonNews(day, now);
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(new Set(input(1).issues[0].articles.map((article: { reuseGroupHint: number }) => article.reuseGroupHint)).size).toBe(1);
    expect(sent(1).instructions).toContain("reuseGroupHint across the whole ledger is only a conservative hint, not proof about the chosen subset");
    expect(input(1).issues[0].articles[0]).not.toHaveProperty("independentGroup");
  });
  test("a same-day wire bridge cannot exclude a valid independent source choice", async () => {
    const wireCopy = "https://www.hani.co.kr/arti/economy/economy_general/1234566.html", all = [...urls, wireCopy];
    articles.push(evidence(wireCopy, bodies[2], { origin: "news.sbs.co.kr" }));
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue("transport", all)], all, [{ leadId: "lead-1", issueId: "transport" }])));
    fetchMock.mockImplementationOnce(async (_url, options) => {
      const ledger = JSON.parse(JSON.parse(options!.body as string).input);
      const choices = ledger.issues[0].sourceChoices as Choice[];
      expect(choices.map(choice => choice.sourceUrls)).toEqual([urls]);
      return exactResponse(completed({ ranking: assessments([choiceRank(choices[0].id)]), selections: copies([selection()]) }));
    });
    const result = await selectCartoonNews(day, now);
    expect(result.selection?.sources.map(source => source.url)).toEqual(urls);
    expect(result.audit.eligibleIssues.map(issue => issue.id)).toEqual(["transport"]);
    expect(new Set(input(1).issues[0].articles.map((article: { reuseGroupHint: number }) => article.reuseGroupHint)).size).toBe(1);
    expect(input(1).issues[0].articles.every((article: { sameDay: boolean }) => article.sameDay)).toBe(true);
  });
  test("a rejected candidate with an unselected wire background cannot block another valid event", async () => {
    const backgroundUrl = "https://www.hani.co.kr/arti/economy/economy_general/1234566.html", all = [...urls, backgroundUrl];
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(backgroundUrl, bodies[2], { origin: "news.sbs.co.kr", publishedAt: "2026-11-24T03:00:00Z" }),
      evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    respond(discovery([issue("transport", all), issue("international", other)], [...all, ...other]), {
      ranking: [rank("transport", urls, { sameEvent: false }), rank("international", other)], selection: selection("international"),
    });
    expect((await selectCartoonNews(day, now)).audit.selectedIssueId).toBe("international");
  });
  test("a selected subset still rejects a duplicate wire copy alongside independent anchors", async () => {
    const copyUrl = "https://news.kbs.co.kr/news/view.do?ncd=8123456", all = [...urls, copyUrl];
    articles.push(evidence(copyUrl, bodies[2], { origin: "news.sbs.co.kr" }));
    respond(discovery([issue("transport", all)], all), { ranking: [rank("transport", all)], selection: selection() });
    await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test("round-robin evidence gathering covers ten candidates before extra slots for the first", async () => {
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    const candidateUrls = Array.from({ length: 10 }, (_, index) => [
      `https://www.yna.co.kr/view/AKR20261125${String(index).padStart(7, "0")}`,
      `https://www.hani.co.kr/arti/economy/economy_general/${2000000 + index}.html`,
      `https://www.khan.co.kr/article/20261125${String(index).padStart(7, "0")}`,
      `https://news.sbs.co.kr/news/endPage.do?news_id=N${1000000 + index}`,
    ]);
    articles = [evidence(urls[0], bodies[0]), evidence(mbcUrl, bodies[3]),
      ...candidateUrls.flatMap(eventUrls => eventUrls.map((url, index) => evidence(url, bodies[index])))];
    const events = candidateUrls.map((eventUrls, index) => issue(`event_${index}`, eventUrls));
    respond(discovery(events, candidateUrls.flat(), [{ leadId: "lead-1", issueId: "event_0" }, { leadId: "lead-2", issueId: "event_0" }]), {
      ranking: events.slice(0, 8).map((event, index) => rank(event.id, index === 0 ? [urls[0], event.urls[1]] : event.urls.slice(0, 2))), selection: selection("event_0"),
    });
    const result = await selectCartoonNews(day, now), inspected = inspectedUrls();
    expect(inspected).toHaveLength(20);
    expect(new Set(inspected).size).toBe(20);
    expect(inspectMock).toHaveBeenNthCalledWith(2, inspected.slice(2), expect.objectContaining({ maxArticles: 18 }));
    expect(inspected.slice(0, 2)).toEqual([urls[0], mbcUrl]);
    expect(inspected.slice(2, 12)).toEqual(candidateUrls.map(eventUrls => eventUrls[0]));
    expect(inspected.slice(12)).toEqual(candidateUrls.slice(0, 8).map(eventUrls => eventUrls[1]));
    for (const eventUrls of candidateUrls) {
      expect(inspected).toContain(eventUrls[0]);
      expect(inspected).not.toContain(eventUrls[2]);
    }
    expect(result.audit.discoveredIssues).toHaveLength(10);
    expect(result.audit.eligibleIssues.map(event => event.id).sort()).toEqual(events.slice(0, 8).map(event => event.id).sort());
    expect(result.audit.selectedIssueId).toBe("event_0");
  });
  test("both late-listed broadcast leads take priority within the initial 20-article cap", async () => {
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    const candidateUrls = Array.from({ length: 10 }, (_, index) => [
      `https://www.yna.co.kr/view/AKR20261125${String(index).padStart(7, "0")}`,
      `https://www.hani.co.kr/arti/economy/economy_general/${2000000 + index}.html`,
      `https://www.khan.co.kr/article/20261125${String(index).padStart(7, "0")}`,
      index === 8 ? urls[0] : index === 9 ? mbcUrl : `https://news.kbs.co.kr/news/view.do?ncd=${8000000 + index}`,
    ]);
    articles = candidateUrls.flatMap(eventUrls => eventUrls.map((url, index) => evidence(url, bodies[index])));
    const events = candidateUrls.map((eventUrls, index) => issue(`event_${index}`, eventUrls));
    const ranks = events.map((event, index) => rank(event.id, index >= 8 ? [event.urls[3], event.urls[0]] : event.urls.slice(0, 2),
      index === 8 ? { editorialFacts: editorialFacts({ consequence: "acute_emergency" }) } : {}));
    respond(discovery(events, candidateUrls.flat()), { ranking: ranks, selection: selection("event_8") });
    const result = await selectCartoonNews(day, now), inspected = inspectedUrls();
    expect(inspected).toHaveLength(20); expect(inspected.slice(0, 2)).toEqual([urls[0], mbcUrl]);
    expect(result.audit.comparisonIssues).toHaveLength(10);
    expect(result.audit.eligibleIssues).toHaveLength(10);
    expect(result.audit.selectedIssueId).toBe("event_8");
    expect(result.selection?.sources[0]).toMatchObject({ url: urls[0], prominence: broadcast().prominence });
  });
  test.each(["unknown", "duplicate", "missing"])("rejects %s ranking IDs", async kind => {
    const entries = kind === "unknown" ? [rank("unknown")] : kind === "duplicate" ? [rank(), rank()] : [];
    respond(discovery(), { ranking: entries, selection: null }); await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test.each([{ sameEvent: false }, { hasNewDevelopment: false }, { importance: "low" }])("cannot select an unsuitable candidate: %j", async suitability => {
    respond(discovery(), { ranking: [rank("transport", urls, suitability)], selection: selection() });
    await expect(selectCartoonNews(day, now)).resolves.toMatchObject({ selection: null,
      audit: { selectedIssueId: null, abstentionReason: "editorial_abstention" } });
  });
  test("a disqualified first-ranked event does not block the next valid event", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    respond(discovery([issue(), issue("international", other)], [...urls, ...other]), {
      ranking: [rank("transport", urls, { sameEvent: false }), rank("international", other)], selection: selection("international"),
    });
    expect((await selectCartoonNews(day, now)).audit.selectedIssueId).toBe("international");
  });
  test("all eligible candidates must appear once and server ordering determines the selected event", async () => {
    const other = [mbcUrl, "https://www.khan.co.kr/article/202611250002001"];
    headlineMock.mockResolvedValue([broadcast(), broadcast(mbcUrl)]);
    articles.push(evidence(other[0], bodies[2]), evidence(other[1], bodies[3]));
    const found = discovery([issue(), issue("international", other)], [...urls, ...other]);
    respond(found, { ranking: [rank(), rank()], selection: selection() });
    await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
    respond(found, { ranking: [rank(), rank("international", other)], selection: selection("international") });
    expect((await selectCartoonNews(day, now)).audit.selectedIssueId).toBe("international");
  });
  test("the selected source subset must itself contain two same-day independent anchors", async () => {
    const backgroundUrl = "https://www.khan.co.kr/article/202611240001001", all = [...urls, backgroundUrl];
    articles.push(evidence(backgroundUrl, bodies[2], { publishedAt: "2026-11-24T03:00:00Z" }));
    respond(discovery([issue("transport", all)], all), { ranking: [rank("transport", [urls[0], backgroundUrl])], selection: selection() });
    await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test("permits abstention but rejects a selection that disagrees with the eligible ranked choice", async () => {
    respond(discovery(), { ranking: [rank("transport", urls, { importance: "low" })], selection: null });
    expect(await selectCartoonNews(day, now)).toMatchObject({ selection: null, audit: { selectedIssueId: null, ranking: [{ importance: "low" }] } });
    respond(discovery(), { ranking: [rank()], selection: selection("another") }); await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test.each([[urls[0], "https://www.reuters.com/world/unobserved-story-2026-11-25/"], [urls[0], urls[0]], [urls[0], `${urls[0]}#same`]])("unapproved or duplicate source sets have no accepted choice: %j", async (...selectedUrls) => {
    respond(discovery(), { ranking: [rank("transport", selectedUrls)], selection: selection() });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
    expect(input(1).issues[0].sourceChoices.map((choice: Choice) => choice.sourceUrls)).toEqual([urls]);
  });
  test("canonical discovery URLs lead to server-owned final source metadata", async () => {
    const discoveredUrls = [`${urls[0]}&utm_source=ignored#section`, urls[1]];
    respond(discovery([issue("transport", discoveredUrls)], discoveredUrls));
    expect((await selectCartoonNews(day, now)).selection?.sources.map(source => source.url)).toEqual(urls);
    respond(discovery(), { ranking: [rank()], selection: { ...selection(), publishedAt: "2026-11-25T08:00:00Z" } }); await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
  });
  test("the reserved __proto__ discovery ID fails before dynamic comparison schema generation", async () => {
    fetchMock.mockResolvedValueOnce(exactResponse(discovery([issue("__proto__")], urls,
      [{ leadId: "lead-1", issueId: "__proto__" }])));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sent(0).text.format.name).toBe("daily_news_discovery");
    expect(inspectMock).toHaveBeenCalledTimes(1);
    expect(inspectMock.mock.calls[0][0]).toEqual([urls[0]]);
    expect(automaticCorroborationRequests).toHaveLength(0);
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed",
      expect.objectContaining({ phase: "discovery", code: "response_schema_invalid" }));
  });
  test("repeated discovery IDs fail before any additional evidence gathering", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery([issue(), issue()]))); await expect(selectCartoonNews(day, now)).rejects.toThrow(message); expect(inspectedUrls()).toEqual([urls[0]]);
  });
  test("only luna comparison uses low reasoning while discovery and planning keep none within the existing deadlines", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout"), deadline = now.getTime() + 100000;
    respond();
    fetchMock.mockResolvedValueOnce(Response.json(completed(plan)));
    const { selection: selected } = await selectCartoonNews(day, now, deadline);
    await planCartoonNews(selected!, deadline);
    expect(sent(0)).toMatchObject({ model: "gpt-6-luna", reasoning: { effort: "none" } });
    expect(sent(1)).toMatchObject({ model: "gpt-6-luna", reasoning: { effort: "low" } });
    expect(sent(2)).toMatchObject({ model: "gpt-6-luna", reasoning: { effort: "none" } });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([44000, 20000, 20000]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  test("other models retain their own reasoning defaults in discovery, comparison and planning", async () => {
    vi.stubEnv("OPENAI_TEXT_MODEL", "configured-other-model"); respond();
    fetchMock.mockResolvedValueOnce(Response.json(completed(plan)));
    const { selection: selected } = await selectCartoonNews(day, now);
    await planCartoonNews(selected!);
    for (let index = 0; index < 3; index++) expect(sent(index)).not.toHaveProperty("reasoning");
  });
  test("many long homepage URLs do not inflate the persisted audit past the DB bound", async () => {
    const longLinks = Array.from({ length: 200 }, (_, n) => `https://www.yna.co.kr/view/AKR20261125${String(n).padStart(7, "0")}?detail=${"x".repeat(1700)}`);
    homepageMock.mockResolvedValue([{ domain: "yna.co.kr", status: "observed", observedAt: now.toISOString(), linkedUrls: longLinks }]);
    respond(); const result = await selectCartoonNews(day, now);
    expect(Buffer.byteLength(JSON.stringify(result.audit), "utf8")).toBeLessThan(100000);
    expect(JSON.stringify(result.audit)).not.toContain("x".repeat(1700));
  });
});

describe("separate cartoon planning", () => {
  test("plans only the saved choice, without candidate lists, article bodies or another selection", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(completed(plan))); const selected = chosen(), result = await planCartoonNews(selected);
    expect(result.caption).toBe(plan.caption); expect(result.imagePrompt).toContain("not a documentary photograph");
    expect(input(0)).toEqual({ headline: selected.headline, summary: selected.summary, selectionReason: selected.selectionReason, cutoff: selected.cutoff });
    expect(sent(0)).not.toHaveProperty("tools"); expect(sent(0).instructions).toContain("This choice is final");
    expect(inspectMock).not.toHaveBeenCalled(); expect(homepageMock).not.toHaveBeenCalled();
  });
  test.each([{ issueId: "replacement" }, { imagePrompt: "한글만 있는 그림 설명" }, { caption: "bad\u0000caption" }, { caption: "a".repeat(181) }])("cannot reselect news or return invalid fields: %j", async replacement => {
    fetchMock.mockResolvedValueOnce(Response.json(completed({ ...plan, ...replacement }))); await expect(planCartoonNews(chosen())).rejects.toThrow(message);
  });
});

describe("selection error and time boundaries", () => {
  test("archive, lead prefetch, discovery, additional evidence, comparison and planning share the worker budget", async () => {
    const deadline = now.getTime() + 100000, timeout = vi.spyOn(AbortSignal, "timeout");
    headlineMock.mockImplementationOnce(async () => {
      await Promise.resolve(); vi.setSystemTime(new Date(now.getTime() + 12000)); return [broadcast()];
    });
    fetchMock.mockImplementationOnce(async () => { vi.setSystemTime(new Date(now.getTime() + 44000)); return Response.json(discovery()); });
    inspectMock.mockImplementationOnce(async requested => {
      vi.setSystemTime(new Date(now.getTime() + 16000)); return articles.filter(article => requested.includes(article.url));
    }).mockImplementationOnce(async requested => {
      vi.setSystemTime(new Date(now.getTime() + 60000)); return articles.filter(article => requested.includes(article.url));
    });
    fetchMock.mockImplementationOnce(async () => { vi.setSystemTime(new Date(now.getTime() + 80000)); return Response.json(completed({ ranking: [rank()], selection: selection() })); });
    fetchMock.mockImplementationOnce(async () => { vi.setSystemTime(new Date(deadline)); return Response.json(completed(plan)); });
    const result = await selectCartoonNews(day, now, deadline);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(input(0).requiredLeads[0].verifiedArticle.body).toBe(bodies[0]);
    await planCartoonNews(result.selection!, deadline);
    expect(headlineMock).toHaveBeenCalledWith(day, now.getTime() + 12000);
    expect(homepageMock).toHaveBeenCalledWith(expect.any(Array), { historical: false, deadline: now.getTime() + 4000 });
    expect(inspectMock).toHaveBeenNthCalledWith(1, [urls[0]], { deadline: now.getTime() + 16000, maxArticles: 1 });
    expect(inspectMock).toHaveBeenNthCalledWith(2, [urls[1]], { deadline: now.getTime() + 60000, maxArticles: 19 });
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([28000, 20000, 20000]);
    expect(result.audit.durationMs).toBe(80000);
    expect(Date.now()).toBe(deadline);
  });
  test.each([
    { archiveMs: 0, prefetchMs: 0, totalMs: 100000, discoveryMs: 44000 },
    { archiveMs: 5000, prefetchMs: 0, totalMs: 100000, discoveryMs: 39000 },
    { archiveMs: 12000, prefetchMs: 0, totalMs: 100000, discoveryMs: 32000 },
    { archiveMs: 0, prefetchMs: 0, totalMs: 60000, discoveryMs: 4000 },
    { archiveMs: 0, prefetchMs: 4000, totalMs: 100000, discoveryMs: 40000 },
    { archiveMs: 12000, prefetchMs: 4000, totalMs: 100000, discoveryMs: 28000 },
    { archiveMs: 0, prefetchMs: 1000, totalMs: 60000, discoveryMs: 3000 },
  ])("discovery uses only time left after archive and lead prefetch while reserving later work: %j", async ({ archiveMs, prefetchMs, totalMs, discoveryMs }) => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    headlineMock.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + archiveMs));
      return [broadcast()];
    });
    inspectMock.mockImplementationOnce(async requested => {
      vi.setSystemTime(new Date(now.getTime() + archiveMs + prefetchMs));
      return articles.filter(article => requested.includes(article.url));
    });
    respond();
    const result = await selectCartoonNews(day, now, now.getTime() + totalMs);
    expect(result.selection).not.toBeNull();
    expect(timeout.mock.calls[0][0]).toBe(discoveryMs);
    expect(inspectMock).toHaveBeenNthCalledWith(1, [urls[0]], { deadline: now.getTime() + archiveMs + 4000, maxArticles: 1 });
    expect(archiveMs + prefetchMs + discoveryMs + 16000 + 20000 + 20000).toBeLessThanOrEqual(totalMs);
    expect(sent(0)).toMatchObject({ max_tool_calls: 5, tools: [{ type: "web_search", search_context_size: "medium" }] });
  });
  test.each(["discovery", "ranking", "planning"])("refusals and incomplete responses are rejected during %s", async stage => {
    for (const [faulty, code] of [
      [{ ...completed({}), status: "incomplete" }, "response_incomplete"],
      [{ status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "private provider content" }] }] }, "response_refused"],
    ] as const) {
      if (stage === "ranking") fetchMock.mockResolvedValueOnce(Response.json(discovery())); fetchMock.mockResolvedValueOnce(Response.json(faulty));
      await expect(stage === "planning" ? planCartoonNews(chosen()) : selectCartoonNews(day, now)).rejects.toMatchObject({ message, code });
      expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", { phase: stage, name: "Error", code, elapsedMs: 0 });
    }
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private provider content");
  });
  test("provider errors, malformed JSON and oversized responses expose neither body nor key", async () => {
    for (const [response, code] of [
      [Response.json({ error: "secret-test-key private body" }, { status: 429 }), "provider_http_error"],
      [new Response("private malformed body"), "response_invalid_json"],
      [new Response("x".repeat(200001)), "response_too_large"],
      [new Response(null, { status: 204 }), "response_body_missing"],
      [Response.json(completed({ issues: "private invalid fields" })), "response_schema_invalid"],
      [Response.json({ status: "completed", output: [] }), "response_text_invalid"],
    ] as const) {
      fetchMock.mockResolvedValueOnce(response); await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code });
    }
    const externalError = Object.assign(new Error("secret-test-key private message"), { code: "private injected code", name: "private injected name" });
    fetchMock.mockRejectedValueOnce(externalError);
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "unexpected_error" });
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", { phase: "discovery", name: "Error", code: "unexpected_error", elapsedMs: 0 });
    expect(JSON.stringify([vi.mocked(console.warn).mock.calls, vi.mocked(console.info).mock.calls])).not.toMatch(/secret-test-key|private|provider body/);
    expect(console.error).not.toHaveBeenCalled();
  });
  test("schema diagnostics retain safe field limits without model text or unknown field names", async () => {
    respond(discovery(), { ranking: [rank()], selection: { ...selection(), headline: "PRIVATE_MODEL_HEADLINE".repeat(10), summary: "",
      PRIVATE_UNKNOWN_FIELD: "PRIVATE_FIELD_VALUE" } });
    const schemaIssues = [
      { path: "selections.field.headline", code: "too_big", maximum: 160 },
      { path: "selections.field.summary", code: "too_small", minimum: 1 },
      { path: "selections.field", code: "unrecognized_keys" },
    ];
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid", schemaIssues });
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", {
      phase: "ranking", name: "ZodError", code: "response_schema_invalid", elapsedMs: 0, schemaIssues,
    });
    expect(JSON.stringify([vi.mocked(console.warn).mock.calls, vi.mocked(console.info).mock.calls])).not.toMatch(/PRIVATE_|secret-test-key/);
  });
  test("schema diagnostics cap a malformed discovery response at eight safe issues", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(discovery(Array.from({ length: 10 }, (_, index) => ({
      ...issue(`event_${index}`), title: "PRIVATE_OVERSIZED_TITLE".repeat(10),
    })))));
    const schemaIssues = Array.from({ length: 8 }, (_, index) => ({ path: `issues.${index}.title`, code: "too_big", maximum: 160 }));
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "response_schema_invalid", schemaIssues });
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", {
      phase: "discovery", name: "ZodError", code: "response_schema_invalid", elapsedMs: 0, schemaIssues,
    });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_OVERSIZED_TITLE");
    expect(inspectedUrls()).toEqual([urls[0]]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  test.each(["TimeoutError", "AbortError"])("a %s preserves a fixed timeout code and elapsed time", async name => {
    fetchMock.mockImplementationOnce(async () => {
      vi.setSystemTime(new Date(now.getTime() + 1250));
      throw Object.assign(new Error("private timeout message"), { name, code: "private provider code" });
    });
    await expect(selectCartoonNews(day, now)).rejects.toMatchObject({ message, code: "provider_timeout" });
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", { phase: "discovery", name, code: "provider_timeout", elapsedMs: 1250 });
    expect(console.info).toHaveBeenCalledExactlyOnceWith("[cartoon-news] provider started", { phase: "discovery", timeoutMs: 44000, remainingMs: 100000 });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("private");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test.each([55000, 56000])("discovery makes no paid request when %i ms cannot cover the later-stage reserve", async remaining => {
    await expect(selectCartoonNews(day, now, now.getTime() + remaining)).rejects.toMatchObject({ message, code: "budget_exhausted" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(inspectedUrls()).toEqual([urls[0]]);
    expect(console.info).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenLastCalledWith("[cartoon-news] selection failed", { phase: "discovery", name: "Error", code: "budget_exhausted", elapsedMs: 0 });
  });
  test("all selection stages share the supplied deadline", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    fetchMock.mockImplementationOnce(async () => { vi.setSystemTime(new Date(now.getTime() + 90000)); return Response.json(discovery()); });
    fetchMock.mockResolvedValueOnce(Response.json(completed({ ranking: [rank()], selection: selection() })));
    const result = await selectCartoonNews(day, now, now.getTime() + 100000);
    expect(result.selection).not.toBeNull(); expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([44000, 10000]); expect(result.audit.durationMs).toBe(90000);
    expect(vi.mocked(console.info).mock.calls.filter(([label]) => label === "[cartoon-news] provider started")).toEqual([
      ["[cartoon-news] provider started", { phase: "discovery", timeoutMs: 44000, remainingMs: 100000 }],
      ["[cartoon-news] provider started", { phase: "ranking", timeoutMs: 10000, remainingMs: 10000 }],
    ]);
  });
  test("an exhausted deadline starts no further provider request", async () => {
    fetchMock.mockImplementationOnce(async () => { vi.setSystemTime(new Date(now.getTime() + 100001)); return Response.json(discovery()); });
    await expect(selectCartoonNews(day, now, now.getTime() + 100000)).rejects.toThrow(message); expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  test("invalid dates, future days, clocks and missing model settings make no external requests", async () => {
    for (const invalid of ["2026-02-30", "2026-11-26", "25-11-2026"]) await expect(selectCartoonNews(invalid, now)).rejects.toThrow(message);
    await expect(selectCartoonNews(day, new Date(NaN))).rejects.toThrow(message); await expect(selectCartoonNews(day, now, NaN)).rejects.toThrow(message);
    vi.stubEnv("OPENAI_TEXT_MODEL", " "); await expect(selectCartoonNews(day, now)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled(); expect(homepageMock).not.toHaveBeenCalled(); expect(inspectMock).not.toHaveBeenCalled();
  });
});
