import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../src/server/cartoon-headlines", () => ({ loadBroadcastHeadlines: vi.fn() }));
vi.mock("../src/server/cartoon-evidence", async importOriginal => ({
  ...await importOriginal<typeof import("../src/server/cartoon-evidence")>(),
  inspectNewsArticles: vi.fn(), collectHomepageSignals: vi.fn(),
}));

import { selectCartoonNews } from "../src/server/cartoon-news";
import { loadBroadcastHeadlines, type BroadcastHeadline } from "../src/server/cartoon-headlines";
import { collectHomepageSignals, inspectNewsArticles, normalizeNewsArticleUrl, type ArticleInspection } from "../src/server/cartoon-evidence";

const day = "2026-11-25";
const now = new Date("2026-11-25T10:00:00.000Z");
const sbs = "https://news.sbs.co.kr/news/endPage.do?news_id=N1008863001";
const mbc = "https://imnews.imbc.com/replay/2026/nwdesk/article/6867906_37005.html";
const hani = "https://www.hani.co.kr/arti/society/society_general/1234567.html";
const yna = "https://www.yna.co.kr/view/AKR20261125000100001";
const bodies = [
  "도심 철도 운행 중단으로 시민들이 불편을 겪었다. 승객들은 임시 버스를 이용해 목적지로 이동했다. 기관사와 현장 안내 직원들이 역 출입을 통제하며 안전 절차를 진행했다. 당국은 복구 계획과 우회 교통편 정보를 알렸다.",
  "취재진은 교통공사 상황실에서 전력 설비 조사 내용을 확인했다. 점검반이 고장 구간의 배선을 교체했고 전문가들은 추가 운행 검사 일정을 설명했다. 피해 규모와 보상 범위는 이용 내역 분석을 거쳐 정할 예정이다.",
  "대학 연구진이 농작물의 생장 환경을 관측한 자료를 발표했다. 실험실에서는 온도와 습도 조건을 바꿔 수확량을 비교했다. 농민 간담회는 지속 가능한 재배 방법과 종자 보급에 필요한 예산을 논의했다.",
  "해외 특파원은 국제 구호기구의 긴급회의 결과를 전했다. 국경을 통과하는 식량 운송로가 확보되면서 의료진의 접근도 가능해졌다. 주민 대피소의 식수 공급과 아동 교육을 지원하는 계획이 새로 마련됐다.",
];

function article(url: string, body: string, overrides: Record<string, unknown> = {}): ArticleInspection {
  return { status: "verified", ...normalizeNewsArticleUrl(url)!, title: `확인한 기사 ${url}`, body,
    publishedAt: "2026-11-25T01:00:00.000Z", modifiedAt: null, byline: "취재 기자",
    origin: normalizeNewsArticleUrl(url)!.domain, fetchedAt: now.toISOString(), ...overrides } as ArticleInspection;
}
function broadcast(url: string): BroadcastHeadline {
  return { ...normalizeNewsArticleUrl(url)!, title: "도심 철도 중단과 복구 대응", prominence: {
    kind: "broadcast_running_order", program: url === sbs ? "SBS 8뉴스" : "MBC 뉴스데스크",
    editionDate: day, rank: 1, url: url === sbs
      ? "https://news.sbs.co.kr/news/programMain.do?broad_date=20261125&prog_cd=R1"
      : "https://imnews.imbc.com/replay/2026/nwdesk/6867905_36999.html",
  } };
}
const issue = (id = "lead", urls = [sbs, hani]) => ({ id, title: `주요 사건 ${id}`, category: "society", urls });
const completed = (value: unknown) => Response.json({ status: "completed", output: [
  { type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] },
] });
const invalidJson = () => Response.json({ status: "completed", output: [
  { type: "message", content: [{ type: "output_text", text: "{malformed-json" }] },
] });
function discovery(issues = [issue()], leadAssignments = [{ leadId: "lead-1", issueId: "lead" }], observed = [sbs, hani]) {
  return Response.json({ status: "completed", output: [
    { type: "web_search_call", status: "completed", action: { type: "search", sources: observed.map(url => ({ type: "url", url })) } },
    { type: "message", content: [{ type: "output_text", text: JSON.stringify({ issues, leadAssignments }) }] },
  ] });
}

type Request = { input: string; instructions: string; tools?: unknown[]; text: { format: { name: string; schema: Record<string, unknown> } } };
type Ledger = { issues: { id: string; sourceChoices: { id: string; sourceUrls: string[] }[] }[] };
function ranking(request: Request) {
  const ledger = JSON.parse(request.input) as Ledger;
  return { ranking: Object.fromEntries(ledger.issues.map(candidate => [candidate.id, {
    sameEvent: true, hasNewDevelopment: true, importance: "high",
    newDevelopment: "당일 현장 대응 계획이 결정됐다.", publicImpact: "시민의 생활과 공공 서비스에 영향을 준다.",
    urgency: "대응이 필요하다.", koreanRelevance: "한국 독자와 관련된 사건이다.", rationale: "검증한 원문을 비교했다.",
    sourceChoiceId: candidate.sourceChoices[0].id,
    // A general candidate's stronger editorial classification must not displace a viable broadcast lead.
    editorialFacts: { consequence: candidate.id === "other" ? "acute_emergency" : "substantial_development",
      certainty: "occurred_or_decided", reach: "broad", urgency: "ongoing_or_imminent" },
  }])), selections: Object.fromEntries(ledger.issues.map(candidate => [candidate.id, {
    headline: `선정 기사 ${candidate.id}`, summary: "당일 원문으로 확인한 주요 사건의 내용이다.", selectionReason: "공공 영향이 있는 새로운 전개다.",
  }])) };
}
type ProviderReply = (request: Request) => Response | Promise<Response>;
const provider = vi.fn<typeof fetch>();
const inspect = vi.mocked(inspectNewsArticles), headlines = vi.mocked(loadBroadcastHeadlines);
let articles: ArticleInspection[], replies: ProviderReply[], requests: Request[];
const inspectUrls = () => inspect.mock.calls.flatMap(([urls]) => urls);
const run = (history?: unknown) => selectCartoonNews(day, now, now.getTime() + 100_000, history);
const goodRanking: ProviderReply = request => completed(ranking(request));
const prior = (entries: unknown[], overrides: Record<string, unknown> = {}) => ({ version: "2", date: day,
  selectedIssueId: null, abstentionReason: "insufficient_verified_news_evidence", articles: entries, rejected: [], ...overrides });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(now);
  articles = [article(sbs, bodies[0]), article(hani, bodies[1])];
  replies = []; requests = [];
  headlines.mockReset().mockResolvedValue([broadcast(sbs)]);
  vi.mocked(collectHomepageSignals).mockReset().mockResolvedValue([]);
  inspect.mockReset().mockImplementation(async urls => articles.filter(item => urls.includes(item.url)));
  provider.mockReset().mockImplementation(async (url, init) => {
    expect(url).toBe("https://api.openai.com/v1/responses");
    const request = JSON.parse(init!.body as string) as Request;
    requests.push(request);
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected paid-provider attempt in isolated test");
    return reply(request);
  });
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("OPENAI_API_KEY", "isolated-test-key"); vi.stubEnv("OPENAI_TEXT_MODEL", "gpt-6-luna");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("bounded correction of news selection responses", () => {
  test("repairs a missing ranking candidate using identical evidence and preserves broadcast priority", async () => {
    headlines.mockResolvedValue([broadcast(sbs), broadcast(mbc)]);
    articles = [article(sbs, bodies[0]), article(mbc, bodies[1]), article(hani, bodies[2]), article(yna, bodies[3])];
    replies = [() => discovery([issue("lead", [sbs, mbc]), issue("other", [hani, yna])],
      [{ leadId: "lead-1", issueId: "lead" }, { leadId: "lead-2", issueId: "lead" }], [sbs, mbc, hani, yna]),
    request => { const result = ranking(request); delete result.ranking.other; return completed(result); }, goodRanking];
    const result = await run();
    expect(result.audit.selectedIssueId).toBe("lead");
    expect(result.audit.selectionMethod).toBe("broadcast_lead");
    expect(result.selection?.sources.map(source => source.url)).toEqual(expect.arrayContaining([sbs, mbc]));
    expect(result.audit.responseRecovery).toEqual({ phase: "ranking", reason: "response_schema_invalid", status: "recovered" });
    expect(requests).toHaveLength(3);
    expect(requests[2].input).toBe(requests[1].input);
    expect(requests[2].text.format.schema).toEqual(requests[1].text.format.schema);
    expect(requests[2].tools).toBeUndefined();
    expect(inspect).toHaveBeenCalledTimes(2);
    expect(inspectUrls().sort()).toEqual([sbs, mbc, hani, yna].sort());
    expect(result.audit.ranking.map(entry => entry.issueId)).toEqual(["other", "lead"]);
    expect(JSON.stringify(result.audit)).not.toContain(bodies[0]);
    expect(JSON.stringify(result.audit)).not.toContain("isolated-test-key");
  });

  test("does not accept another candidate's source choice and repairs with candidate-specific schema", async () => {
    articles.push(article(mbc, bodies[2]), article(yna, bodies[3]));
    replies = [() => discovery([issue(), issue("other", [mbc, yna])], undefined, [sbs, hani, mbc, yna]),
      request => { const value = ranking(request); value.ranking.lead.sourceChoiceId = value.ranking.other.sourceChoiceId; return completed(value); }, goodRanking];
    const result = await run();
    expect(result.audit.responseRecovery?.status).toBe("recovered");
    expect(result.audit.selectedIssueId).toBe("lead");
    expect(requests).toHaveLength(3);
  });

  test("a second malformed response stops after one correction and preserves the original error", async () => {
    replies = [() => discovery(), request => {
      const value = ranking(request);
      return completed({ ...value, selections: { lead: null } });
    }, invalidJson];
    await expect(run()).rejects.toMatchObject({ code: "ranking_copies_invalid" });
    expect(requests).toHaveLength(3);
    expect(inspectUrls()).toEqual([sbs, hani]);
  });

  test("skips ranking correction when fewer than ten seconds remain after planning reserve", async () => {
    replies = [() => discovery(), () => {
      vi.setSystemTime(now.getTime() + 70_001);
      return completed({ ranking: {}, selections: { lead: null } });
    }];
    await expect(run()).rejects.toMatchObject({ code: "response_schema_invalid" });
    expect(requests).toHaveLength(2);
  });

  test("skips discovery correction when evidence, ranking and planning reserves would be consumed", async () => {
    replies = [() => { vi.setSystemTime(now.getTime() + 34_001); return invalidJson(); }];
    await expect(run()).rejects.toMatchObject({ code: "response_invalid_json" });
    expect(requests).toHaveLength(1);
  });

  test.each([401, 403, 429, 500])("does not retry an HTTP %i provider response", async status => {
    replies = [() => discovery(), () => new Response("provider response is not evidence", { status })];
    await expect(run()).rejects.toMatchObject({ code: "provider_http_error" });
    expect(requests).toHaveLength(2);
  });

  test("does not retry a provider refusal", async () => {
    replies = [() => discovery(), () => Response.json({ status: "completed", output: [
      { type: "message", content: [{ type: "refusal", refusal: "Unable to assess" }] },
    ] })];
    await expect(run()).rejects.toMatchObject({ code: "response_refused" });
    expect(requests).toHaveLength(2);
  });

  test("does not retry a provider timeout", async () => {
    replies = [() => { throw new DOMException("timed out", "TimeoutError"); }];
    await expect(run()).rejects.toMatchObject({ code: "provider_timeout" });
    expect(requests).toHaveLength(1);
  });

  test.each(["empty", "duplicate", "unassigned"])("repairs %s discovery without repeating verified lead fetches", async kind => {
    const malformed = kind === "empty" ? discovery([], []) : kind === "duplicate"
      ? discovery([issue(), issue()]) : discovery([issue()], []);
    replies = [() => malformed, () => discovery(), goodRanking];
    const result = await run();
    expect(result.audit.responseRecovery).toEqual({ phase: "discovery", status: "recovered", reason: {
      empty: "discovery_missing_leads", duplicate: "duplicate_discovery_ids", unassigned: "lead_assignments_invalid",
    }[kind] });
    expect(result.audit.selectedIssueId).toBe("lead");
    expect(requests[1].input).toBe(requests[0].input);
    expect(inspectUrls()).toEqual([sbs, hani]);
    expect(requests).toHaveLength(3);
  });

  test("one discovery correction consumes the entire selection's repair allowance", async () => {
    replies = [() => discovery([], []), () => discovery(), () => completed({ ranking: {}, selections: { lead: null } })];
    await expect(run()).rejects.toMatchObject({ code: "response_schema_invalid" });
    expect(requests).toHaveLength(3);
    expect(vi.mocked(console.warn).mock.calls.filter(([message]) => message === "[cartoon-news] repairing structured response")).toHaveLength(1);
  });

  test("an empty discovery without verified leads remains a valid abstention", async () => {
    headlines.mockResolvedValue([]);
    replies = [() => discovery([], [])];
    const result = await run();
    expect(result.selection).toBeNull();
    expect(result.audit.abstentionReason).toBe("no_discovered_issues");
    expect(result.audit.responseRecovery).toBeUndefined();
    expect(requests).toHaveLength(1);
  });

  test("a valid low-importance assessment is not retried to force a winner", async () => {
    replies = [() => discovery(), request => {
      const value = ranking(request); value.ranking.lead.importance = "low";
      return completed({ ...value, selections: { lead: null } });
    }];
    const result = await run();
    expect(result.selection).toBeNull();
    expect(result.audit.abstentionReason).toBe("editorial_abstention");
    expect(result.audit.responseRecovery).toBeUndefined();
    expect(requests).toHaveLength(2);
  });
});

describe("fresh verification of previously readable evidence", () => {
  test("recovers a previously verified URL only after rereading its current body", async () => {
    const freshBody = `${bodies[1]} FRESH_REPORT_SENTINEL`;
    articles[1] = article(hani, freshBody);
    replies = [() => discovery([issue()], undefined, [sbs]), goodRanking];
    const result = await run(prior([{ url: hani, body: "STALE_PRIVATE_BODY", publishedAt: "2026-11-24T01:00:00Z" }]));
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(inspectUrls()).toEqual([sbs, hani]);
    expect(JSON.parse(requests[0].input).recoveredArticles).toEqual([expect.objectContaining({ url: hani, body: freshBody })]);
    expect(requests[0].input).not.toContain("STALE_PRIVATE_BODY");
    expect(result.selection?.sources.map(source => source.url)).toEqual([sbs, hani]);
    expect(result.audit.retryEvidence).toMatchObject({ attemptedUrls: [hani], recoveredUrls: [hani] });
  });

  test.each([
    { publishedAt: "2026-11-26T01:00:00Z" },
    { modifiedAt: "2026-11-25T10:00:01Z" },
  ])("a recovered URL is rejected when fresh dates exceed the cutoff: %j", async dates => {
    articles[1] = article(hani, bodies[1], dates);
    replies = [() => discovery([issue()], undefined, [sbs]), () => completed({ issues: [{ issueId: "lead", urls: [] }] })];
    const result = await run(prior([{ url: hani, publishedAt: "2026-11-25T01:00:00Z", modifiedAt: null }]));
    expect(result.selection).toBeNull();
    expect(result.audit.abstentionReason).toBe("insufficient_verified_news_evidence");
    expect(result.audit.retryEvidence).toMatchObject({ attemptedUrls: [hani], recoveredUrls: [] });
    expect(result.audit.rejected).toContainEqual({ url: hani, reason: "outside_cutoff_or_background_window" });
    expect(JSON.parse(requests[0].input).recoveredArticles).toEqual([]);
    expect(inspectUrls()).toEqual([sbs, hani]);
  });

  test("bounds historical verified URL hints to two additional publishers", async () => {
    const haniDuplicate = "https://www.hani.co.kr/arti/society/society_general/1234568.html";
    const khan = "https://www.khan.co.kr/article/202611250002001";
    articles.push(article(yna, bodies[2]), article(khan, bodies[3]));
    replies = [() => discovery(), goodRanking];
    const result = await run(prior([sbs, hani, haniDuplicate, yna, khan].map(url => ({ url }))));
    expect(inspect.mock.calls[0][0]).toEqual([sbs, hani, yna]);
    expect(result.audit.retryEvidence.attemptedUrls).toEqual([hani, yna]);
    expect(inspectUrls()).not.toContain(khan);
    expect(inspectUrls()).not.toContain(haniDuplicate);
  });
});
