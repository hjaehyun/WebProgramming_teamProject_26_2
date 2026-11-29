import { describe, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { independentArticleGroups, normalizeNewsArticleUrl, type ArticleEvidence } from "../src/server/cartoon-evidence";
import { buildCartoonSourceChoices } from "../src/server/cartoon-source-choices";

const date = "2026-11-24";
const urls = [
  "https://imnews.imbc.com/replay/2026/nwdesk/article/6868000_37004.html",
  "https://www.hani.co.kr/arti/society/society_general/1288800.html",
  "https://www.yna.co.kr/view/AKR20261124000100001",
  "https://www.khan.co.kr/article/202611240001001",
  "https://news.sbs.co.kr/news/endPage.do?news_id=N1008861000",
  "https://www.newsis.com/view/NISX20261124_0003879001",
];
const bodies = [
  "정부는 대중교통 지원 제도를 발표했다. 시청 관계자는 적용 대상과 비용을 설명했다. 의회는 관련 예산을 심의할 예정이다. 시민들은 공개 설명회에서 신청 방법과 이용 조건을 질문했다. 운수업계는 출퇴근 시간의 혼잡을 줄이기 위해 운영 계획을 검토하고 있다. 현장 조사에서는 환승 편의와 지역별 배차 간격의 차이가 드러났다. 지방자치단체는 주민 의견을 수렴해 최종 시행 계획을 마련한다.",
  "An independent audit reviewed procurement contracts from several city agencies. Investigators compared invoices with deliveries and interviewed suppliers about unexplained charges. Council members requested additional records before deciding whether the disputed spending should be recovered. A public hearing will examine oversight arrangements and the responsibilities of officials who approved the purchases.",
  "연구진이 국제 공동 실험의 관측 자료를 공개했다. 정밀 측정 장비에서 기록된 신호를 비교한 결과 새로운 현상을 확인했다. 대학 실험실은 측정 오차를 줄이기 위한 교정 절차를 설명했다. 과학자들은 이번 분석의 한계와 후속 검증 일정을 함께 발표했다. 독립 연구팀은 다른 환경에서 결과가 재현되는지 조사할 계획이다. 공개된 논문에는 계산 방법과 원자료에 접근하는 절차가 포함돼 있다.",
  "Local relief teams inspected damaged houses following overnight flooding. Engineers assessed bridge foundations while volunteers distributed clean water and emergency supplies. Residents described evacuation routes that remained blocked by debris. Weather forecasters warned that another storm could delay repairs, and emergency officials arranged temporary accommodation for families unable to return home.",
  "수출 기업들이 신규 계약을 체결하며 해외 판매망을 확대했다. 항만 운영사는 운송 물량의 증가에 맞춰 선적 시간을 조정했다. 중소 제조업체들은 환율 변동에 따른 원재료 구매 비용을 계산하고 장기 공급 조건을 협상했다. 산업 단체는 생산 설비 투자와 신규 채용 계획을 조사했다. 금융 기관은 거래 대금의 지급 시점과 보험 가입 조건을 안내했다. 물류 업계는 창고 수용 능력과 배송 지연 가능성을 점검하고 있다.",
  "Museum curators catalogued newly donated paintings and examined their provenance. Conservators studied pigments under magnification before preparing a climate controlled exhibition space. The collection includes handwritten correspondence that explains relationships among artists and patrons. Archivists will digitize the documents for public study while educators develop accessible tours for school groups.",
];
function article(index: number, overrides: Partial<ArticleEvidence> = {}): ArticleEvidence {
  const normalized = normalizeNewsArticleUrl(urls[index])!;
  return { ...normalized, title: "검증된 기사", body: bodies[index], publishedAt: `${date}T03:00:00.000Z`, modifiedAt: null,
    byline: null, origin: normalized.domain, fetchedAt: "2026-11-30T00:00:00.000Z", ...overrides };
}
const combinations = (articles: ArticleEvidence[], leads: string[] = []) => buildCartoonSourceChoices(articles, leads, date, "candidate-1");

describe("server-validated cartoon source choices", () => {
  test("enumerates all eleven independent subsets with stable unique IDs and leaves input unchanged", () => {
    const articles = urls.slice(0, 4).map((_, index) => article(index)), before = structuredClone(articles);
    const choices = combinations(articles);
    expect(choices).toHaveLength(11);
    expect(choices.filter(choice => choice.sourceUrls.length === 2)).toHaveLength(6);
    expect(choices.filter(choice => choice.sourceUrls.length === 3)).toHaveLength(4);
    expect(choices.filter(choice => choice.sourceUrls.length === 4)).toHaveLength(1);
    expect(new Set(choices.map(choice => choice.id)).size).toBe(11);
    expect(new Set(choices.map(choice => [...choice.sourceUrls].sort().join("|"))).size).toBe(11);
    expect(combinations(articles)).toEqual(choices);
    expect(articles).toEqual(before);
  });

  test("six independent articles yield fifty choices, all containing only two through four sources", () => {
    const articles = urls.map((_, index) => article(index)), before = structuredClone(articles);
    const choices = combinations(articles);
    expect(choices).toHaveLength(50);
    expect(choices.filter(choice => choice.sourceUrls.length === 2)).toHaveLength(15);
    expect(choices.filter(choice => choice.sourceUrls.length === 3)).toHaveLength(20);
    expect(choices.filter(choice => choice.sourceUrls.length === 4)).toHaveLength(15);
    expect(choices.every(choice => choice.sourceUrls.length >= 2 && choice.sourceUrls.length <= 4)).toBe(true);
    expect(new Set(choices.map(choice => choice.id)).size).toBe(50);
    expect(new Set(choices.map(choice => [...choice.sourceUrls].sort().join("|"))).size).toBe(50);
    const withLeads = combinations(articles, [urls[0], urls[4]]);
    expect(withLeads).toHaveLength(39);
    expect(withLeads.every(choice => [urls[0], urls[4]].includes(choice.sourceUrls[0]))).toBe(true);
    expect(articles).toEqual(before);
  });

  test("retains three discovered articles plus SBS and MBC leads without allowing two MBC sources in one choice", () => {
    const mbcNonLead = article(0, { url: "https://imnews.imbc.com/replay/2026/nwdesk/article/6868001_37004.html", body: bodies[5] });
    const articles = [article(2), article(1), mbcNonLead, article(4), article(0)];
    const leads = [urls[4], urls[0]], choices = combinations(articles, leads);
    expect(choices.length).toBeGreaterThan(0);
    expect(new Set(choices.flatMap(choice => choice.sourceUrls))).toEqual(new Set(articles.map(item => item.url)));
    expect(choices.every(choice => choice.sourceUrls.length >= 2 && choice.sourceUrls.length <= 4 && leads.includes(choice.sourceUrls[0]))).toBe(true);
    expect(choices.every(choice => !(choice.sourceUrls.includes(urls[0]) && choice.sourceUrls.includes(mbcNonLead.url)))).toBe(true);
    expect(choices.map(choice => choice.sourceUrls)).toContainEqual([urls[4], urls[2], urls[1], mbcNonLead.url]);
    expect(choices.map(choice => choice.sourceUrls)).toContainEqual([urls[0], urls[2], urls[1]]);
  });

  test("excludes the observed MBC plus Hani plus second-MBC combination while retaining valid pairs", () => {
    const secondMbc = article(0, { url: "https://imnews.imbc.com/replay/2026/nwdesk/article/6868001_37004.html", body: bodies[2] });
    const choices = combinations([article(0), article(1), secondMbc]);
    expect(choices.map(choice => choice.sourceUrls)).toEqual([[urls[0], urls[1]], [urls[1], secondMbc.url]]);
    expect(combinations([article(0), article(1), secondMbc], [urls[0]]).map(choice => choice.sourceUrls)).toEqual([[urls[0], urls[1]]]);
  });

  test("a third wire copy cannot accompany two independent same-day anchors", () => {
    const wire = article(2, { origin: article(0).origin });
    const choices = combinations([article(0), article(1), wire]);
    expect(choices.map(choice => choice.sourceUrls)).toEqual([[urls[0], urls[1]], [urls[1], urls[2]]]);
    expect(choices.every(choice => choice.sourceUrls.length === 2)).toBe(true);
  });

  test("near-identical bodies on different publishers never form an independent pair", () => {
    const copy = article(1, { body: `${bodies[0]} 기사 끝에 추가된 짧은 안내.` });
    expect(combinations([article(0), copy])).toEqual([]);
    expect(combinations([article(0), copy, article(2)], [urls[0]]).map(choice => choice.sourceUrls)).toEqual([[urls[0], urls[2]]]);
  });

  test("an unselected wire background does not merge an independently reported same-publisher article", () => {
    const wireBackground = article(1, { url: "https://www.hani.co.kr/arti/society/society_general/1288799.html",
      origin: article(0).origin, body: bodies[2], publishedAt: "2026-11-22T03:00:00.000Z" });
    const articles = [article(0), article(1), wireBackground];
    expect(independentArticleGroups(articles)).toHaveLength(1);
    expect(combinations(articles, [urls[0]]).map(choice => choice.sourceUrls)).toEqual([[urls[0], urls[1]]]);
  });

  test("every lead issue choice contains a supplied lead first without requiring every lead to be cited", () => {
    const articles = [article(1), article(2), article(0)], before = structuredClone(articles);
    const choices = combinations(articles, [urls[0], urls[2]]);
    expect(choices).toHaveLength(4);
    expect(choices.every(choice => [urls[0], urls[2]].includes(choice.sourceUrls[0]))).toBe(true);
    expect(choices.some(choice => choice.sourceUrls.includes(urls[0]) && !choice.sourceUrls.includes(urls[2]))).toBe(true);
    expect(articles).toEqual(before);
    expect(combinations(articles, [urls[3]])).toEqual([]);
  });

  test("allows two independent older backgrounds only alongside two independent same-day anchors", () => {
    const articles = [article(0), article(1), article(2, { publishedAt: "2026-11-22T03:00:00.000Z" }),
      article(3, { publishedAt: "2026-11-23T03:00:00.000Z" })];
    const choices = combinations(articles);
    expect(choices).toHaveLength(4);
    expect(choices.every(choice => choice.sourceUrls.includes(urls[0]) && choice.sourceUrls.includes(urls[1]))).toBe(true);
    expect(choices.some(choice => choice.sourceUrls.length === 4)).toBe(true);
    expect(combinations(articles.slice(1))).toEqual([]);
  });

  test("uses the Korean day boundary for original publication, never the modification date", () => {
    const first = article(0, { publishedAt: "2026-11-23T15:00:00.000Z" });
    const last = article(1, { publishedAt: "2026-11-24T14:59:59.999Z" });
    expect(combinations([first, last])).toHaveLength(1);
    const previous = article(1, { publishedAt: "2026-11-23T14:59:59.999Z", modifiedAt: "2026-11-24T03:00:00.000Z" });
    expect(combinations([first, previous])).toEqual([]);
    expect(combinations([first, article(1, { publishedAt: "2026-11-24T15:00:00.000Z" })])).toEqual([]);
  });

  test("rejects seven unique articles and repeated canonical identities without silently truncating", () => {
    const seventh = article(0, { url: "https://imnews.imbc.com/replay/2026/nwdesk/article/6868002_37004.html" });
    expect(() => combinations([...urls.map((_, index) => article(index)), seventh])).toThrow();
    expect(() => combinations([article(0), article(0, { body: bodies[1] })])).toThrow();
    expect(() => combinations([article(0), article(1, { url: `${urls[0]}?tracking=copy` })])).toThrow();
  });

  test("returns no invented choices when fewer than two articles are available", () => {
    expect(combinations([])).toEqual([]);
    expect(combinations([article(0)], [urls[0]])).toEqual([]);
  });
});
