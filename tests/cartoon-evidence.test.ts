import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { collectHomepageSignals, independentArticleGroups, inspectNewsArticles, normalizeNewsArticleUrl, type ArticleEvidence } from "@/server/cartoon-evidence";

const urls = ["https://www.yna.co.kr/view/AKR20261129000100001", "https://www.hani.co.kr/arti/society/society_general/1234567.html"];
const fetchMock = vi.fn<typeof fetch>();
const body = "정부는 오늘 새 제도를 발표했다. 시행 시기와 적용 대상은 공개된 자료에 명시됐다. 담당자는 독립적인 점검 절차를 안내했다. 시민들은 공개 설명회에서 질문할 수 있다. 다음 달부터 지역별 설명회가 열린다. 국회는 관련 예산을 심의할 예정이다. 해당 제도는 기존 제도와 별개로 운영된다. 지방자치단체는 세부 시행 계획을 마련한다. 현장의 의견을 수렴한 뒤 최종 계획을 확정한다. 공개된 자료에는 예상 비용과 일정이 포함됐다.";
const article = { "@context": "https://schema.org", "@type": "NewsArticle", headline: "당일 제도 변화", datePublished: "2026-11-29T09:00:00+09:00", dateModified: "2026-11-29T09:30:00+09:00", author: { "@type": "Person", name: "김기자" }, articleBody: body };
const html = (data: unknown = article) => `<html><script type="application/ld+json">${JSON.stringify(data)}</script></html>`;
const response = (source: string) => new Response(source, { headers: { "content-type": "text/html; charset=utf-8" } });
const options = () => ({ deadline: Date.now() + 10_000 });
const news1Url = "https://www.news1.kr/society/general-society/6399999";
const news1Hydration = (changes: Record<string, unknown> = {}, pageChanges: Record<string, unknown> = {}) =>
  `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { id: "6399999", articleView: {
    id: 6399999, url: "society/general-society/6399999", canonical_url: news1Url, title: article.headline,
    published_time: article.datePublished, modified_time: article.dateModified, author: article.author,
    contentArrange: [{ type: "image", content: "PHOTO_CAPTION_EXCLUDED ".repeat(30) }, { type: "text", content: body }],
    ai_summary: "AI_SUMMARY_EXCLUDED", related_array: [{ content: body }], ...changes,
  }, ...pageChanges } } })}</script>`;
const news1Shell = () => `${html({ ...article, url: news1Url, articleBody: undefined })}<div id="articleBodyContent" itemProp="articleBody"><figure><figcaption>${body}</figcaption></figure></div>`;
beforeEach(() => { vi.stubGlobal("fetch", fetchMock); vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); fetchMock.mockReset(); });

describe("direct article evidence", () => {
  test("extracts actual NewsArticle metadata and body without forwarding secrets", async () => {
    fetchMock.mockResolvedValueOnce(response(html()));
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result).toMatchObject({ status: "verified", url: urls[0], publisher: "연합뉴스", domain: "yna.co.kr", title: "당일 제도 변화", body,
      publishedAt: "2026-11-29T00:00:00.000Z", modifiedAt: "2026-11-29T00:30:00.000Z", byline: "김기자", origin: "yna.co.kr" });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: "no-store", redirect: "error", headers: { Accept: "text/html,application/xhtml+xml" } });
    expect(Object.keys(fetchMock.mock.calls[0][1]?.headers ?? {})).toEqual(["Accept"]);
  });

  test.each([
    "http://www.yna.co.kr/view/AKR20261129000100001", "https://www.yna.co.kr.evil.test/view/AKR20261129000100001",
    "https://attacker.yna.co.kr/view/AKR20261129000100001", "https://127.0.0.1/view/AKR20261129000100001",
    "https://user:pass@www.yna.co.kr/view/AKR20261129000100001", "https://www.yna.co.kr:1234/view/AKR20261129000100001",
    "https://www.yna.co.kr/", "https://www.yna.co.kr/search/AKR20261129000100001", "https://news.kbs.co.kr/news/view.do",
  ])("never fetches unsupported destination %s", async url => {
    expect(normalizeNewsArticleUrl(url)).toBeNull();
    expect(await inspectNewsArticles([url], options())).toEqual([{ status: "invalid", url, reason: "unsupported-article" }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("normalizes known tracking parameters but keeps required article identifiers", () => {
    expect(normalizeNewsArticleUrl(`${urls[0]}?utm_source=test#fragment`)?.url).toBe(urls[0]);
    expect(normalizeNewsArticleUrl("https://news.kbs.co.kr/news/view.do?ncd=12345&utm_medium=social")?.url).toBe("https://news.kbs.co.kr/news/view.do?ncd=12345");
    expect(normalizeNewsArticleUrl("https://yna.co.kr/view/AKR20261129000100001?section=politics/all")?.url).toBe(urls[0]);
  });

  test("supports observed KBS desktop/mobile and NEWSIS path-based article routes", () => {
    expect(normalizeNewsArticleUrl("https://news.kbs.co.kr/news/pc/view/view.do?ncd=8725431")?.url).toBe("https://news.kbs.co.kr/news/pc/view/view.do?ncd=8725431");
    expect(normalizeNewsArticleUrl("https://news.kbs.co.kr/news/mobile/view/view.do?ncd=8725431")?.domain).toBe("news.kbs.co.kr");
    expect(normalizeNewsArticleUrl("https://www.newsis.com/view/NISX20261129_0003887795")?.domain).toBe("newsis.com");
    expect(normalizeNewsArticleUrl("https://www.newsis.com/view/NISXbad")).toBeNull();
    expect(normalizeNewsArticleUrl("https://news.kbs.co.kr/news/pc/view/view.do?ncd=wrong")).toBeNull();
  });

  test("canonicalizes verified SBS newsId alias and rejects conflicting identifiers", () => {
    expect(normalizeNewsArticleUrl("https://news.sbs.co.kr/news/endPage.do?newsId=N1008866829")?.url).toBe("https://news.sbs.co.kr/news/endPage.do?news_id=N1008866829");
    expect(normalizeNewsArticleUrl("https://news.sbs.co.kr/news/endPage.do?newsId=N1008866829&news_id=N1008868853")).toBeNull();
  });

  test("rejects URLs whose canonical encoding exceeds the source bound", () => {
    const expanded = `https://www.reuters.com/world/${"가".repeat(1900)}-2026-11-29/`;
    expect(expanded.length).toBeLessThan(2048);
    expect(normalizeNewsArticleUrl(expanded)).toBeNull();
  });

  test("supports graph markup and article-scoped HTML fallback, strips scripts and entities", async () => {
    const data = { "@graph": [{ "@type": "Organization", name: "ignored" }, { ...article, articleBody: undefined, author: ["김기자", { name: "박기자" }] }] };
    fetchMock.mockResolvedValueOnce(response(`${html(data)}<div itemprop="articleBody"><div>${body}</div><script>secret command</script><p>추가 &amp; 확인</p></div>`));
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result).toMatchObject({ status: "verified", byline: "김기자, 박기자" });
    if (result.status === "verified") {
      expect(result.body).toContain("추가 & 확인");
      expect(result.body).not.toContain("secret");
    }
  });

  test("supports explicit meta timestamps and known article containers", async () => {
    fetchMock.mockResolvedValueOnce(response(`<meta property='og:title' content='새 소식'><meta property='article:published_time' content='2026-11-29T09:00:00+09:00'><meta name='author' content='로이터'><section class='article-body'><p>${body}</p></section>`));
    expect((await inspectNewsArticles([urls[1]], options()))[0]).toMatchObject({ status: "verified", title: "새 소식", origin: "reuters.com", modifiedAt: null });
  });

  test("commented JSON-LD and meta strings inside scripts are not article evidence", async () => {
    fetchMock.mockResolvedValueOnce(response(`<!--${html()}-->`));
    fetchMock.mockResolvedValueOnce(response(`<script>const fake = '<meta property="og:title" content="제목"><meta property="article:published_time" content="2026-11-29T09:00:00+09:00">';</script><article>${body}</article>`));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });

  test("tracking variants of the same article require only one fetch", async () => {
    fetchMock.mockResolvedValueOnce(response(html()));
    expect(await inspectNewsArticles([urls[0], `${urls[0]}?utm_source=home`], options())).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("publisher navigation queries and canonical host aliases identify the same article", async () => {
    fetchMock.mockResolvedValueOnce(response(html({ ...article, url: "https://yna.co.kr/view/AKR20261129000100001" })));
    expect((await inspectNewsArticles([`${urls[0]}?section=politics/all`], options()))[0]).toMatchObject({ status: "verified", url: urls[0] });
  });

  test.each([
    { datePublished: "2026-11-29" }, { datePublished: "2026-11-29T09:00:00" }, { datePublished: "2026-02-30T09:00:00+09:00" },
    { dateModified: "yesterday" }, { dateModified: "2026-11-28T09:00:00+09:00" }, { articleBody: "just a headline snippet" },
  ])("does not invent missing body/time evidence %j", async replacement => {
    fetchMock.mockResolvedValueOnce(response(html({ ...article, ...replacement })));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });

  test("returns modification time so historical callers can reject subsequent developments", async () => {
    fetchMock.mockResolvedValueOnce(response(html({ ...article, dateModified: "2026-12-01T09:00:00+09:00" })));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "verified", modifiedAt: "2026-12-01T00:00:00.000Z" });
  });

  test("uses the latest modification signal and rejects conflicting original publication dates", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html()}<meta property="article:modified_time" content="2026-12-01T09:00:00+09:00">`));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "verified", modifiedAt: "2026-12-01T00:00:00.000Z" });
    fetchMock.mockResolvedValueOnce(response(`${html()}<meta property="article:published_time" content="2026-11-28T09:00:00+09:00">`));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
    fetchMock.mockResolvedValueOnce(response(`${html()}<meta property="article:modified_time" content="yesterday">`));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });

  test("a short structured snippet does not prevent recovering a full article body", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, articleBody: "짧은 설명" })}<article>${body}</article>`));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "verified", body });
  });

  test("accepts SBS minute-rounded microdata without moving precise publication earlier", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, datePublished: "2026-11-29T20:05:16+09:00", dateModified: "2026-11-29T21:25:22+09:00" })}<meta itemprop="datePublished" content="2026-11-29T20:05:00+09:00">`));
    expect((await inspectNewsArticles(["https://news.sbs.co.kr/news/endPage.do?news_id=N1008868853"], options()))[0]).toMatchObject({ status: "verified", publishedAt: "2026-11-29T11:05:16.000Z" });
  });

  test.each(["2026-11-29T20:04:00+09:00", "2026-11-29T20:05:31+09:00"])("SBS conflicting original dates remain rejected: %s", async published => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, datePublished: "2026-11-29T20:05:16+09:00", dateModified: "2026-11-29T21:25:22+09:00" })}<meta itemprop="datePublished" content="${published}">`));
    expect((await inspectNewsArticles(["https://news.sbs.co.kr/news/endPage.do?news_id=N1008868853"], options()))[0].status).toBe("unavailable");
  });

  test("NEWSIS update-labelled publication meta is accepted only when structured modification corroborates it", async () => {
    const sample = `${html()}<meta property="article:published_time" content="2026-11-29T09:30:00+09:00">`;
    fetchMock.mockResolvedValueOnce(response(sample));
    expect((await inspectNewsArticles(["https://www.newsis.com/view/NISX20261129_0003887795"], options()))[0]).toMatchObject({ status: "verified", publishedAt: "2026-11-29T00:00:00.000Z", modifiedAt: "2026-11-29T00:30:00.000Z" });
    fetchMock.mockResolvedValueOnce(response(sample.replace('content="2026-11-29T09:30:00+09:00"', 'content="2026-11-29T10:00:00+09:00"')));
    expect((await inspectNewsArticles(["https://www.newsis.com/view/NISX20261129_0003887795"], options()))[0].status).toBe("unavailable");
  });

  test("marked article body takes priority over captions and related stories in outer article", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, articleBody: undefined })}<article><header>다른 헤더</header><div itemProp="articleBody"><figure><figcaption>${body}</figcaption></figure><p></p></div><aside>${body}</aside></article>`));
    expect((await inspectNewsArticles(["https://www.news1.kr/politics/president/6369679"], options()))[0].status).toBe("unavailable");
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, articleBody: undefined })}<article><header>무관한 제목</header><div itemProp="articleBody"><p>${body}</p></div><aside>무관한 관련 기사</aside></article>`));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "verified", body });
  });

  test("recovers NEWS1 article-bound hydration paragraphs when SSR contains only photos", async () => {
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration()}`));
    const [result] = await inspectNewsArticles([news1Url], options());
    expect(result).toMatchObject({ status: "verified", url: news1Url, body, origin: "news1.kr",
      publishedAt: "2026-11-29T00:00:00.000Z", modifiedAt: "2026-11-29T00:30:00.000Z", byline: "김기자", bodyTruncated: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    if (result.status === "verified") expect(result.body).not.toMatch(/PHOTO_CAPTION_EXCLUDED|AI_SUMMARY_EXCLUDED/);
  });

  test.each([
    { id: 6400000 }, { url: "society/general-society/6400000" }, { canonical_url: "https://www.news1.kr/society/general-society/6400000" },
    { url: "https://evil.test/society/general-society/6399999" }, { url: undefined },
  ])("NEWS1 hydration must identify the exact requested article: %j", async changes => {
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration(changes)}`));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
  });

  test("NEWS1 hydration cannot come from another page ID, publisher, script ID or executable script", async () => {
    const cases = [
      { url: news1Url, markup: `${news1Shell()}${news1Hydration({}, { id: "6400000" })}` },
      { url: urls[0], markup: `${news1Shell()}${news1Hydration()}` },
      { url: news1Url, markup: `${news1Shell()}${news1Hydration().replace('__NEXT_DATA__', 'unrelated')}` },
      { url: news1Url, markup: `${news1Shell()}${news1Hydration().replace('application/json', 'text/javascript')}` },
    ];
    for (const sample of cases) {
      fetchMock.mockResolvedValueOnce(response(sample.markup));
      expect((await inspectNewsArticles([sample.url], options()))[0].status).toBe("unavailable");
    }
  });

  test.each([
    [{ type: "image", content: body }], [{ type: "text", content: "short snippet" }], [{ type: "text", content: null }],
    [{ type: "text", content: body }, { type: "unknown-text-format", content: body }],
  ])("NEWS1 does not substitute captions, snippets or partially understood blocks for full body: %j", async (...blocks) => {
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ contentArrange: blocks })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
  });

  test("NEWS1 hydration preserves later modification signals for historical cutoff validation", async () => {
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ modified_time: "2026-12-01T09:00:00+09:00" })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0]).toMatchObject({ status: "verified", modifiedAt: "2026-12-01T00:00:00.000Z" });
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ modified_time: "yesterday" })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ published_time: "2026-11-28T09:00:00+09:00" })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
  });

  test("NEWS1 unsupported hydration body cannot hide a later update when JSON-LD has a complete body", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, url: news1Url })}${news1Hydration({
      modified_time: "2026-12-01T09:00:00+09:00", contentArrange: [{ type: "unknown-layout", content: body }],
    })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0]).toMatchObject({ status: "verified", body, modifiedAt: "2026-12-01T00:00:00.000Z" });
  });

  test("NEWS1 missing hydration publication uses JSON-LD without hiding a later modification", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, url: news1Url })}${news1Hydration({
      published_time: undefined, modified_time: "2026-12-01T09:00:00+09:00",
    })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0]).toMatchObject({ status: "verified", body,
      publishedAt: "2026-11-29T00:00:00.000Z", modifiedAt: "2026-12-01T00:00:00.000Z" });
    fetchMock.mockResolvedValueOnce(response(news1Hydration({ published_time: undefined, modified_time: "2026-12-01T09:00:00+09:00" })));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
  });

  test.each(["", 1795910400000])("NEWS1 malformed hydration publication cannot conceal a later update: %j", async published_time => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, url: news1Url })}${news1Hydration({
      published_time, modified_time: "2026-12-01T09:00:00+09:00",
    })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0].status).toBe("unavailable");
  });

  test("NEWS1 body uses text blocks in order, bounds body size and marks truncation", async () => {
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ contentArrange: [
      { type: "text", content: `<p>${body}</p>` }, { type: "image", content: "caption" }, { type: "text", content: "마지막 &amp; 확인" },
    ] })}`));
    expect((await inspectNewsArticles([news1Url], options()))[0]).toMatchObject({ status: "verified", body: `${body} 마지막 & 확인` });
    fetchMock.mockResolvedValueOnce(response(`${news1Shell()}${news1Hydration({ contentArrange: [{ type: "text", content: body.repeat(100) }] })}`));
    const [long] = await inspectNewsArticles([news1Url], options());
    expect(long).toMatchObject({ status: "verified", bodyTruncated: true });
    if (long.status === "verified") expect(long.body).toHaveLength(12000);
  });

  test("supports MBC text-only body container", async () => {
    fetchMock.mockResolvedValueOnce(response(`${html({ ...article, articleBody: undefined })}<section class="news_txt"><div>영상</div><section class="news_txt_cont">${body}</section></section>`));
    expect((await inspectNewsArticles(["https://imnews.imbc.com/replay/2026/nwdesk/article/6869486_37005.html"], options()))[0]).toMatchObject({ status: "verified", body });
  });

  test("refuses conflicting multiple article nodes and unrelated JSON-LD article bodies", async () => {
    fetchMock.mockResolvedValueOnce(response(html([article, { ...article, datePublished: "2026-11-28T00:00:00Z" }])));
    fetchMock.mockResolvedValueOnce(response(html({ ...article, url: urls[1] })));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });

  test("bounds article body length without treating meta description as body", async () => {
    fetchMock.mockResolvedValueOnce(response(html({ ...article, articleBody: body.repeat(100) })));
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result.status === "verified" && result.body.length).toBe(12000);
    expect(result).toMatchObject({ bodyTruncated: true });
    fetchMock.mockResolvedValueOnce(response(`<meta property="og:title" content="제목"><meta property="article:published_time" content="2026-11-29T09:00:00+09:00"><meta name="description" content="${body}">`));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });

  test("does not follow redirects or accept non-HTML, oversized, blocked responses", async () => {
    for (const value of [
      Response.redirect("https://127.0.0.1/private"), new Response("denied", { status: 403 }),
      new Response(html(), { headers: { "content-type": "application/json" } }),
      new Response(html(), { headers: { "content-type": "text/html", "content-length": "1000001" } }),
      response("x".repeat(1_000_001)),
    ]) {
      fetchMock.mockResolvedValueOnce(value);
      expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
    }
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  test("an exhausted shared deadline performs no network request", async () => {
    expect((await inspectNewsArticles([urls[0]], { deadline: Date.now() - 1 }))[0]).toMatchObject({ status: "unavailable",
      reason: "fetch-unavailable", fetchDiagnostic: { code: "deadline", phase: "request" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    { kind: "http_status", status: 403 }, { kind: "redirect", status: 302 },
    { kind: "content_type", status: 200 }, { kind: "declared_size", status: 200 }, { kind: "missing_body", status: 200 },
  ])("retains bounded $kind diagnostics without error-page bodies, headers or redirect targets", async ({ kind, status }) => {
    const value = kind === "redirect" ? Response.redirect("https://private.example/SECRET_REDIRECT")
      : kind === "missing_body" ? new Response(null, { headers: { "content-type": "text/html" } })
        : new Response("PRIVATE_RESPONSE_BODY", { status, headers: { "content-type": kind === "content_type" ? "application/json; PRIVATE_HEADER" : "text/html",
          ...(kind === "declared_size" ? { "content-length": "999999999" } : {}), "set-cookie": "PRIVATE_COOKIE" } });
    fetchMock.mockResolvedValueOnce(value);
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result).toMatchObject({ status: "unavailable", reason: "fetch-unavailable",
      fetchDiagnostic: { code: kind, phase: "headers", httpStatus: status, durationMs: expect.any(Number) } });
    expect(console.warn).toHaveBeenCalledExactlyOnceWith("[cartoon-evidence] article fetch failed", {
      domain: "yna.co.kr", code: kind, phase: "headers", httpStatus: status, durationMs: expect.any(Number),
    });
    expect(JSON.stringify([result, vi.mocked(console.warn).mock.calls])).not.toMatch(/PRIVATE_|SECRET_|private\.example/);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(urls[0], expect.objectContaining({ redirect: "error" }));
  });

  test.each([
    { name: "TimeoutError", cause: { message: "PRIVATE_TIMEOUT" }, code: "timeout", networkCode: undefined },
    { name: "AbortError", cause: { message: "PRIVATE_ABORT" }, code: "timeout", networkCode: undefined },
    { name: "TypeError", cause: { code: "ENOTFOUND", message: "PRIVATE_DNS" }, code: "network", networkCode: "ENOTFOUND" },
    { name: "TypeError", cause: { code: "ETIMEDOUT" }, code: "timeout", networkCode: "ETIMEDOUT" },
    { name: "TypeError", cause: { code: "UND_ERR_CONNECT_TIMEOUT" }, code: "timeout", networkCode: "UND_ERR_CONNECT_TIMEOUT" },
    { name: "TypeError", cause: { message: "unexpected redirect" }, code: "redirect", networkCode: undefined },
    { name: "TypeError", cause: { code: "PRIVATE_UNTRUSTED_CODE", message: "PRIVATE_ERROR" }, code: "network", networkCode: undefined },
  ])("classifies native fetch $name/$code while retaining only allowed network codes", async ({ name, cause, code, networkCode }) => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error("PRIVATE_TOP_MESSAGE"), { name, cause }));
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result).toMatchObject({ status: "unavailable", reason: "fetch-unavailable", fetchDiagnostic: { code, phase: "request" } });
    if (result.status !== "verified") {
      expect(result.fetchDiagnostic?.networkCode).toBe(networkCode);
      expect(result.fetchDiagnostic?.httpStatus).toBeUndefined();
    }
    expect(JSON.stringify([result, vi.mocked(console.warn).mock.calls])).not.toContain("PRIVATE_");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("shared deadline exhaustion is distinct from the per-request timeout", async () => {
    const started = Date.now(), clock = vi.spyOn(Date, "now").mockReturnValue(started);
    fetchMock.mockImplementationOnce(async () => {
      clock.mockReturnValue(started + 1000);
      throw Object.assign(new Error("PRIVATE_DEADLINE"), { name: "TimeoutError" });
    });
    expect((await inspectNewsArticles([urls[0]], { deadline: started + 1000 }))[0]).toMatchObject({ status: "unavailable",
      fetchDiagnostic: { code: "deadline", phase: "request", durationMs: 1000 } });
  });

  test("distinguishes failed body reads from HTTP failures and caps reported byte counts", async () => {
    const readerError = Object.assign(new Error("PRIVATE_STREAM_ERROR"), { cause: { code: "ECONNRESET" } });
    const failedStream = () => new Response(new ReadableStream({ start(controller) { controller.error(readerError); } }), { headers: { "content-type": "text/html" } });
    fetchMock.mockImplementationOnce(async () => failedStream()).mockImplementationOnce(async () => failedStream());
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: {
      code: "stream_read", phase: "body", httpStatus: 200, bytesRead: 0, networkCode: "ECONNRESET",
    } });
    fetchMock.mockResolvedValueOnce(response("x".repeat(1_100_000)));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: {
      code: "stream_size", phase: "body", httpStatus: 200, bytesRead: 1_000_001,
    } });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_STREAM_ERROR");
  });

  test.each([408, 500, 502, 503, 504])("recovers a temporary HTTP %i once with the same verified article rules", async status => {
    fetchMock.mockResolvedValueOnce(new Response("temporary", { status })).mockResolvedValueOnce(response(html()));
    const [result] = await inspectNewsArticles([urls[0]], options());
    expect(result).toMatchObject({ status: "verified", url: urls[0], body });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([urls[0], urls[0]]);
  });

  test.each(["ECONNRESET", "UND_ERR_SOCKET", "EAI_AGAIN"])("recovers a recognized temporary %s transport error", async networkCode => {
    fetchMock.mockRejectedValueOnce(Object.assign(new TypeError("PRIVATE_NETWORK"), { cause: { code: networkCode } }))
      .mockResolvedValueOnce(response(html()));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("verified");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_NETWORK");
  });

  test.each([401, 403, 429])("does not retry an access refusal HTTP %i", async status => {
    fetchMock.mockImplementation(async () => new Response("denied", { status }));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { httpStatus: status } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each(["CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID"])(
    "does not retry or bypass certificate failure %s", async networkCode => {
      fetchMock.mockRejectedValue(Object.assign(new TypeError("certificate"), { cause: { code: networkCode } }));
      expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { networkCode } });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  test("honors a server's Retry-After without starting an immediate retry", async () => {
    fetchMock.mockImplementation(async () => new Response("unavailable", { status: 503, headers: { "retry-after": "60" } }));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { httpStatus: 503, retryAfter: true } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("finishes every initial article before spending at most two extra requests", async () => {
    const many = Array.from({ length: 4 }, (_, i) => `${urls[0]}${i}`), seen = new Set<string>();
    fetchMock.mockImplementation(async url => {
      const key = String(url);
      if (!seen.has(key)) { seen.add(key); return new Response("unavailable", { status: 503 }); }
      return response(html());
    });
    const result = await inspectNewsArticles(many, options());
    expect(fetchMock.mock.calls.slice(0, 4).map(([url]) => url)).toEqual(many);
    expect(fetchMock.mock.calls.slice(4).map(([url]) => url)).toEqual(many.slice(0, 2));
    expect(result.map(item => item.status)).toEqual(["verified", "verified", "unavailable", "unavailable"]);
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });

  test("never retries a repeatedly failing URL more than once", async () => {
    fetchMock.mockImplementation(async () => new Response("unavailable", { status: 503 }));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { httpStatus: 503 } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("leaves the original failure when the remaining batch budget is too short", async () => {
    const started = Date.now(), clock = vi.spyOn(Date, "now").mockReturnValue(started);
    fetchMock.mockImplementation(async () => { clock.mockReturnValue(started + 901); return new Response("unavailable", { status: 503 }); });
    expect((await inspectNewsArticles([urls[0]], { deadline: started + 1000 }))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { httpStatus: 503 } });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test("a successful retry still rejects missing article metadata and body", async () => {
    fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 })).mockResolvedValueOnce(response("<html>news shell</html>"));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", reason: "article-metadata-or-body" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test("diagnostics do not turn a fetched but unverified article into accepted evidence", async () => {
    fetchMock.mockResolvedValueOnce(response(html({ ...article, articleBody: undefined })));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toEqual({ status: "unavailable", url: urls[0], reason: "article-metadata-or-body" });
    expect(console.warn).not.toHaveBeenCalled();
  });

  test.each(["http_status", "redirect", "content_type", "declared_size", "stream_size"])(
    "%s rejects and cancels unread or oversized content without awaiting stuck cleanup", async code => {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const stream = new ReadableStream<Uint8Array>({ start(controller) {
        controller.enqueue(code === "stream_size" ? new Uint8Array(1_000_001) : new TextEncoder().encode("PRIVATE_REJECTED_BODY"));
      }, cancel });
      fetchMock.mockResolvedValueOnce(new Response(stream, { status: code === "http_status" ? 403 : code === "redirect" ? 307 : 200,
        headers: { "content-type": code === "content_type" ? "application/json" : "text/html",
          ...(code === "declared_size" ? { "content-length": "1000001" } : {}) } }));
      expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { code } });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_REJECTED_BODY");
    }, 1000,
  );

  test("a cleanup rejection cannot overwrite a known HTTP failure or leak its message", async () => {
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ cancel() { return Promise.reject(new Error("PRIVATE_CANCEL_FAILURE")); } }), { status: 403 }));
    expect((await inspectNewsArticles([urls[0]], options()))[0]).toMatchObject({ status: "unavailable", fetchDiagnostic: { code: "http_status", httpStatus: 403 } });
    await Promise.resolve();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("PRIVATE_CANCEL_FAILURE");
  });

  test("caps the fetch timeout, total articles, and concurrency", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    let active = 0, peak = 0;
    fetchMock.mockImplementation(async () => {
      active++; peak = Math.max(peak, active);
      await Promise.resolve();
      active--;
      return response(html());
    });
    const many = Array.from({ length: 30 }, (_, i) => `${urls[0]}${i}`);
    expect(await inspectNewsArticles(many, { ...options(), maxArticles: 100 })).toHaveLength(24);
    expect(peak).toBeLessThanOrEqual(5);
    expect(timeout.mock.calls.every(([ms]) => ms > 0 && ms <= 3000)).toBe(true);
  });
});

describe("observed homepage links", () => {
  test("uses observed broadcaster desktop homepages rather than JavaScript redirect shells", async () => {
    fetchMock.mockResolvedValue(response('<a href="/no-article">서비스</a>'));
    await collectHomepageSignals(["https://news.kbs.co.kr/", "https://imnews.imbc.com/", "https://news.sbs.co.kr/"], { ...options(), historical: false });
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["https://news.kbs.co.kr/news/pc/main/main.html", "https://imnews.imbc.com/pc_main.html", "https://news.sbs.co.kr/news/newsMain.do"]);
  });

  test("homepage allowance is bounded independently of article response size", async () => {
    const link = '<a href="/politics/president/6369679">기사</a>';
    fetchMock.mockResolvedValueOnce(response(`${link}<!--${"x".repeat(1_000_000)}-->`));
    expect((await collectHomepageSignals(["https://www.news1.kr/"], { ...options(), historical: false }))[0]).toMatchObject({ status: "observed" });
    fetchMock.mockResolvedValueOnce(response(`${link}<!--${"x".repeat(1_500_001)}-->`));
    expect((await collectHomepageSignals(["https://www.news1.kr/"], { ...options(), historical: false }))[0]).toMatchObject({ status: "unavailable" });
    fetchMock.mockResolvedValueOnce(response(`${html()}<!--${"x".repeat(1_000_000)}-->`));
    expect((await inspectNewsArticles([urls[0]], options()))[0].status).toBe("unavailable");
  });
  test("captures only same-publisher article links with an observation timestamp", async () => {
    fetchMock.mockResolvedValueOnce(response(`<a href="/view/AKR20261129000100001?utm_source=home">기사</a><a href="${urls[1]}">외부</a><a href="/politics">분야</a><script><a href="/view/AKR20261129000900001">가짜</a></script>`));
    expect(await collectHomepageSignals([urls[0], "https://www.yna.co.kr/"], { ...options(), historical: false })).toEqual([
      { domain: "yna.co.kr", status: "observed", observedAt: expect.any(String), linkedUrls: [urls[0]] },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://www.yna.co.kr/");
  });

  test("historical editions never inspect present-day homepages", async () => {
    expect(await collectHomepageSignals(urls, { ...options(), historical: true })).toEqual([
      { domain: "yna.co.kr", status: "historical", observedAt: null, linkedUrls: [] },
      { domain: "hani.co.kr", status: "historical", observedAt: null, linkedUrls: [] },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("blocked or script-only homepages remain unknown instead of observed absence", async () => {
    fetchMock.mockResolvedValueOnce(new Response("no", { status: 403 }));
    fetchMock.mockResolvedValueOnce(response("<html><script>loadPage()</script><a href='/help'>도움말</a></html>"));
    const results = await collectHomepageSignals(urls, { ...options(), historical: false });
    expect(results.every(result => result.status === "unavailable" && result.observedAt === null)).toBe(true);
  });
});

describe("independent reporting groups", () => {
  const evidence = (url: string, domain: string, text: string, origin = domain): ArticleEvidence => ({ url, domain, publisher: domain, title: "headline", body: text, origin,
    publishedAt: "2026-11-29T00:00:00Z", modifiedAt: null, byline: null, fetchedAt: "2026-11-29T01:00:00Z" });

  test("collapses explicit wire reuse and multiple articles from one publisher", () => {
    const samples = [evidence("a", "yna.co.kr", body), evidence("b", "hani.co.kr", "별개 본문", "yna.co.kr"), evidence("c", "hani.co.kr", "다른 본문")];
    expect(independentArticleGroups(samples)).toEqual([{ urls: ["a", "b", "c"] }]);
  });

  test("near-identical text on different domains is not independent evidence", () => {
    expect(independentArticleGroups([evidence("a", "yna.co.kr", body), evidence("b", "hani.co.kr", `${body} 끝에 다른 한 문장.`)])).toEqual([{ urls: ["a", "b"] }]);
  });

  test("independent bodies are preserved and merely quoting a wire name is not syndication", async () => {
    const other = "A newly released audit documented significant problems across several city departments. Researchers examined financial records and interviewed public officials. The city council scheduled a review for the following week, and independent investigators will publish their conclusions after the hearing. Officials declined to comment on the preliminary findings.";
    expect(independentArticleGroups([evidence("a", "yna.co.kr", body), evidence("b", "hani.co.kr", other)])).toEqual([{ urls: ["a"] }, { urls: ["b"] }]);
    fetchMock.mockResolvedValueOnce(response(html({ ...article, articleBody: `${body} 연합뉴스는 다른 사안을 보도했다.` })));
    expect((await inspectNewsArticles([urls[1]], options()))[0]).toMatchObject({ status: "verified", origin: "hani.co.kr" });
  });
});
