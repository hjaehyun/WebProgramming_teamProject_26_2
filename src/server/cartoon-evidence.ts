import "server-only";
import { z } from "zod";

export const NEWS_PUBLISHERS = {
  "yna.co.kr": "연합뉴스", "hani.co.kr": "한겨레", "khan.co.kr": "경향신문",
  "news.kbs.co.kr": "KBS", "imnews.imbc.com": "MBC", "news.sbs.co.kr": "SBS",
  "reuters.com": "Reuters", "bbc.com": "BBC", "newsis.com": "뉴시스", "news1.kr": "뉴스1",
} as const;
type Domain = keyof typeof NEWS_PUBLISHERS;
const homepages: Record<Domain, string> = {
  "yna.co.kr": "https://www.yna.co.kr/", "hani.co.kr": "https://www.hani.co.kr/",
  "khan.co.kr": "https://www.khan.co.kr/", "news.kbs.co.kr": "https://news.kbs.co.kr/news/pc/main/main.html",
  "imnews.imbc.com": "https://imnews.imbc.com/pc_main.html", "news.sbs.co.kr": "https://news.sbs.co.kr/news/newsMain.do",
  "reuters.com": "https://www.reuters.com/", "bbc.com": "https://www.bbc.com/",
  "newsis.com": "https://www.newsis.com/", "news1.kr": "https://www.news1.kr/",
};
export const NEWS_HOME_URLS = Object.values(homepages);
// Only these publisher-controlled hosts may be fetched. A matching suffix alone is insufficient.
const hosts: Record<string, Domain> = Object.fromEntries(Object.keys(NEWS_PUBLISHERS).flatMap(domain => {
  const d = domain as Domain;
  return [[domain, d], ...(!domain.startsWith("news.") && !domain.startsWith("imnews.") ? [[`www.${domain}`, d]] : [])];
}));
const MAX_HTML_BYTES = 1_000_000;
const MAX_HOMEPAGE_BYTES = 1_500_000;
const MAX_BODY_CHARS = 12_000;
const REQUEST_TIMEOUT = 3000;
const dateTime = z.iso.datetime({ offset: true });
type RecordValue = Record<string, unknown>;
const object = (value: unknown): RecordValue | null => value !== null && typeof value === "object" && !Array.isArray(value) ? value as RecordValue : null;

function publisherUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || /[\\\s]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port || !hosts[url.hostname]) return null;
    return { url, domain: hosts[url.hostname] };
  } catch { return null; }
}

export function normalizeNewsArticleUrl(value: unknown) {
  const parsed = publisherUrl(value);
  if (!parsed) return null;
  const { url, domain } = parsed;
  try {
    if (domain === "news.sbs.co.kr" && url.searchParams.has("newsId")) {
      const alias = url.searchParams.get("newsId")!;
      if (url.searchParams.has("news_id") && url.searchParams.get("news_id") !== alias) return null;
      url.searchParams.set("news_id", alias);
    }
    const path = decodeURIComponent(url.pathname);
    if (/\/(?:search|tag|tags|topic|topics|section|sections|category|categories)(?:\/|\.|$)/i.test(path)) return null;
    const valid = {
      "yna.co.kr": /\/view\/AKR\d+/i.test(path),
      "hani.co.kr": /\/arti\/.+\/\d+\.html$/i.test(path),
      "khan.co.kr": /\/article\/\d{10,}/.test(path),
      "news.kbs.co.kr": /^\/news\/(?:(?:pc|mobile)\/view\/)?view\.do$/i.test(path) && /^\d+$/.test(url.searchParams.get("ncd") ?? ""),
      "imnews.imbc.com": /\/article\/\d+[\w.-]*\.html$/i.test(path),
      "news.sbs.co.kr": /\/news\/endPage\.do$/i.test(path) && /^N\d+$/.test(url.searchParams.get("news_id") ?? ""),
      "reuters.com": /\/.+-\d{4}-\d{2}-\d{2}\/?$/.test(path),
      "bbc.com": /\/news\/(?:articles\/[a-z0-9]+|[a-z0-9-]+-\d{5,})\/?$/i.test(path),
      "newsis.com": /^\/view\/NISX\d+_[\d_]+\/?$/.test(path) || (/^\/view\/?$/i.test(path) && /^NISX\d+_[\d_]+$/.test(url.searchParams.get("id") ?? "")),
      "news1.kr": /\/[^/]+\/[^/]+\/\d+\/?$/.test(path) || /\/articles\/\d+\/?$/.test(path),
    }[domain];
    if (!valid) return null;
    url.hash = "";
    // For these known routes the path (or one documented ID query) identifies the article.
    // Remove navigation/tracking queries so JSON-LD canonical URLs and homepage links agree.
    const identifier = domain === "news.kbs.co.kr" ? "ncd" : domain === "news.sbs.co.kr" ? "news_id" : domain === "newsis.com" ? "id" : null;
    for (const key of [...url.searchParams.keys()]) if (key !== identifier) url.searchParams.delete(key);
    url.hostname = new URL(homepages[domain]).hostname;
    if (url.href.length > 2048) return null;
    return { url: url.href, domain, publisher: NEWS_PUBLISHERS[domain] };
  } catch { return null; }
}

export type ArticleEvidence = {
  url: string; domain: string; publisher: string; title: string; body: string;
  publishedAt: string; modifiedAt: string | null; byline: string | null; origin: string; fetchedAt: string;
  bodyTruncated?: boolean;
};
const networkCodes = ["ENOTFOUND", "EAI_AGAIN", "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT", "UND_ERR_SOCKET", "CERT_HAS_EXPIRED", "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID"] as const;
export type ArticleFetchDiagnostic = {
  code: "deadline" | "timeout" | "http_status" | "redirect" | "content_type" | "declared_size" | "stream_size" | "missing_body" | "network" | "stream_read";
  phase: "request" | "headers" | "body"; httpStatus?: number; durationMs: number; bytesRead?: number;
  networkCode?: typeof networkCodes[number];
  retryAfter?: true;
};
export type ArticleInspection = ({ status: "verified" } & ArticleEvidence) |
  { status: "invalid" | "unavailable"; url: string; reason: string; fetchDiagnostic?: ArticleFetchDiagnostic };
export type HomepageSignal = {
  domain: string; status: "observed" | "unavailable" | "historical";
  observedAt: string | null; linkedUrls: string[];
};

function decodeEntities(value: string) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, code: string) => {
    const named: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", nbsp: " " };
    if (code[0] !== "#") return named[code.toLowerCase()] ?? match;
    const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " ";
  });
}
function plain(value: unknown) {
  if (typeof value !== "string") return "";
  return decodeEntities(value.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[^]*?-->/g, " ").replace(/<[^>]*>/g, " "))
    .replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}
function attrs(tag: string) {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g)) {
    result[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return result;
}
function timestamp(value: unknown) {
  if (typeof value !== "string" || !dateTime.safeParse(value).success) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}
function names(value: unknown): string {
  if (typeof value === "string") return plain(value);
  if (Array.isArray(value)) return value.slice(0, 8).map(names).filter(Boolean).join(", ");
  return plain(object(value)?.name);
}
function newsNodes(value: unknown, depth = 0): RecordValue[] {
  if (depth > 5) return [];
  if (Array.isArray(value)) return value.slice(0, 40).flatMap(item => newsNodes(item, depth + 1));
  const item = object(value);
  if (!item) return [];
  const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
  if (types.some(type => typeof type === "string" && /^(?:https?:\/\/schema\.org\/)?(?:NewsArticle|ReportageNewsArticle|Article)$/.test(type))) return [item];
  return newsNodes(item["@graph"], depth + 1);
}

/** NEWS1 renders its paragraphs from this article-bound hydration payload, not the photo-only SSR body. */
function news1HydrationNode(value: unknown, article: NonNullable<ReturnType<typeof normalizeNewsArticleUrl>>): RecordValue | null {
  if (article.domain !== "news1.kr") return null;
  const page = object(object(object(value)?.props)?.pageProps), view = object(page?.articleView);
  const id = new URL(article.url).pathname.match(/\/(\d+)\/?$/)?.[1];
  const matchesId = (value: unknown) => (typeof value === "string" || Number.isSafeInteger(value)) && String(value) === id;
  if (!id || !view || !matchesId(page?.id) || !matchesId(view.id) || typeof view.url !== "string") return null;
  const references = [view.url, ...(view.canonical_url ? [view.canonical_url] : [])];
  try {
    if (references.some(raw => typeof raw !== "string" || normalizeNewsArticleUrl(new URL(raw, new URL(article.url).origin).href)?.url !== article.url)) return null;
  } catch { return null; }
  // Identity is established: absent publication may use JSON-LD, but supplied invalid values
  // must reach timestamp validation and a later modification must never be discarded.
  const metadata = { url: article.url, headline: view.title, author: view.author, datePublished: view.published_time,
    ...(view.modified_time !== "" && view.modified_time != null ? { dateModified: view.modified_time } : {}) };
  // Even an unsupported body layout must not hide a later update from another complete body representation.
  if (!Array.isArray(view.contentArrange) || !view.contentArrange.length || view.contentArrange.length > 200) return metadata;
  const paragraphs: string[] = [];
  for (const raw of view.contentArrange) {
    const block = object(raw);
    if (block?.type === "image") continue; // Captions, summaries and related articles are never body evidence.
    if (block?.type !== "text" || typeof block.content !== "string") return metadata;
    paragraphs.push(plain(block.content));
  }
  return { ...metadata, articleBody: paragraphs.join(" ") };
}

/** Extract only article-scoped markup. Do not promote an entire page or a snippet to body evidence. */
function articleBody(html: string) {
  const cleaned = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[^]*?-->/g, " ");
  const container = /<(article|div|section)\b([^>]*)>/gi;
  const explicit: RegExpMatchArray[] = [], general: RegExpMatchArray[] = [];
  for (const match of cleaned.matchAll(container)) {
    const attributes = attrs(match[2]);
    if (attributes.itemprop === "articleBody" ||
      /(?:^|\s)(?:article[-_]?body(?:contents?)?|article[-_]?text|article[-_]?content|art[-_]body|article_txt|news_txt_cont|newsEndContents|newsct_article|dic_area)(?:\s|$)/i.test(`${attributes.id ?? ""} ${attributes.class ?? ""}`)) explicit.push(match);
    else if (match[1].toLowerCase() === "article") general.push(match);
    if (explicit.length + general.length >= 64) break;
  }
  // If marked body content is missing, do not substitute wrapper captions/related-story links.
  for (const match of explicit.length ? explicit : general) {
    const tag = match[1].toLowerCase();
    const start = (match.index ?? 0) + match[0].length;
    const boundaries = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
    boundaries.lastIndex = start;
    let depth = 1;
    for (let boundary = boundaries.exec(cleaned); boundary; boundary = boundaries.exec(cleaned)) {
      depth += boundary[1] ? -1 : 1;
      if (depth === 0) {
        const body = plain(cleaned.slice(start, boundary.index)
          .replace(/<(figure|figcaption|aside|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " "));
        if (body.length >= 160) return body;
        break;
      }
    }
  }
  return "";
}
function wireOrigin(byline: string, body: string, domain: string) {
  // Merely mentioning another outlet in reported facts does not establish syndication.
  const explicit = `${byline} ${body.slice(0, 300).match(/\([^)]{0,70}=\s*(?:연합뉴스|뉴시스|뉴스1|로이터|AP)[^)]*\)/)?.[0] ?? ""}`;
  const wire: Array<[RegExp, string]> = [
    [/연합뉴스|\byonhap\b/i, "yna.co.kr"], [/뉴시스|\bnewsis\b/i, "newsis.com"],
    [/뉴스\s?1|\bnews1\b/i, "news1.kr"], [/로이터|\breuters\b/i, "reuters.com"],
    [/\bAssociated Press\b|\bAP\b/i, "apnews.com"], [/\bAFP\b|아에프페/i, "afp.com"],
  ];
  return wire.find(([pattern]) => pattern.test(explicit))?.[1] ?? domain;
}

function extractArticle(html: string, article: NonNullable<ReturnType<typeof normalizeNewsArticleUrl>>): Omit<ArticleEvidence, "fetchedAt"> | null {
  const documentHtml = html.replace(/<!--[^]*?-->/g, " ");
  const markupHtml = documentHtml.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ");
  const meta = new Map<string, string>();
  const publicationMeta: string[] = [], modificationMeta: string[] = [];
  for (const match of markupHtml.matchAll(/<meta\b[^>]*>/gi)) {
    const values = attrs(match[0]);
    const key = values.property ?? values.name ?? values.itemprop;
    if (key && values.content) {
      const normalized = key.toLowerCase();
      if (!meta.has(normalized)) meta.set(normalized, values.content);
      if (["article:published_time", "datepublished"].includes(normalized)) publicationMeta.push(values.content);
      if (["article:modified_time", "datemodified"].includes(normalized)) modificationMeta.push(values.content);
    }
  }
  const nodes: RecordValue[] = [];
  for (const match of documentHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const attributes = attrs(match[1]), type = attributes.type?.toLowerCase();
    try {
      if (type === "application/ld+json") nodes.push(...newsNodes(JSON.parse(match[2])));
      else if (article.domain === "news1.kr" && type === "application/json" && attributes.id === "__NEXT_DATA__") {
        const node = news1HydrationNode(JSON.parse(match[2]), article);
        if (node) nodes.push(node);
      }
    } catch { /* Invalid structured data is not evidence. */ }
  }
  const matching = nodes.filter(node => {
    const referenced = typeof node.url === "string" ? node.url : typeof node.mainEntityOfPage === "string" ? node.mainEntityOfPage : object(node.mainEntityOfPage)?.["@id"];
    if (typeof referenced !== "string") return true;
    const url = normalizeNewsArticleUrl(referenced);
    return url?.url === article.url;
  });
  const structuredPublished = matching.map(item => item.datePublished).filter(value => value != null).map(timestamp);
  const metaPublished = publicationMeta.map(timestamp);
  if (structuredPublished.some(value => !value) || metaPublished.some(value => !value)) return null;
  let publishedValues = [...structuredPublished, ...metaPublished];
  const node = matching.find(item => plain(item.articleBody).length >= 160) ?? matching[0];
  const modifiedValues = [...matching.map(item => item.dateModified).filter(value => value != null), ...modificationMeta].map(timestamp);
  // All update signals count: a stale JSON-LD date must not hide a later meta timestamp.
  if (modifiedValues.some(value => !value)) return null;
  const modifiedAt = modifiedValues.length ? new Date(Math.max(...modifiedValues.map(value => Date.parse(value!)))).toISOString() : null;
  // NEWSIS currently labels its last update as article:published_time; require corroborating
  // explicit JSON-LD dateModified before treating this known publisher field as an update.
  if (article.domain === "newsis.com" && structuredPublished.length && modifiedAt && matching.some(item => timestamp(item.dateModified) === modifiedAt) &&
      metaPublished.every(value => value === modifiedAt)) publishedValues = structuredPublished;
  if (!publishedValues.length) return null;
  const publicationTimes = publishedValues.map(value => Date.parse(value!));
  if (new Set(publicationTimes).size !== 1) {
    // SBS duplicates precise dates in minute-rounded microdata. Preserve the latest precise
    // instant so a coarser field cannot move a future article to before the cutoff.
    const minuteRoundedSbs = article.domain === "news.sbs.co.kr" &&
      new Set(publicationTimes.map(value => Math.floor(value / 60_000))).size === 1 &&
      new Set(publicationTimes.filter(value => value % 60_000 !== 0)).size <= 1;
    if (!minuteRoundedSbs) return null;
  }
  const publishedAt = new Date(Math.max(...publicationTimes)).toISOString();
  if (modifiedAt && Date.parse(modifiedAt) < Date.parse(publishedAt)) return null;
  const title = plain(node?.headline) || plain(meta.get("og:title"));
  const structuredBody = plain(node?.articleBody);
  const body = structuredBody.length >= 160 ? structuredBody : articleBody(markupHtml);
  if (!title || title.length > 500 || body.length < 160) return null;
  const byline = (names(node?.author) || plain(meta.get("author"))).slice(0, 300) || null;
  return { ...article, title: title.slice(0, 240), body: body.slice(0, MAX_BODY_CHARS), publishedAt, modifiedAt, byline,
    bodyTruncated: body.length > MAX_BODY_CHARS, origin: wireOrigin(byline ?? "", body, article.domain) };
}

class ArticleFetchFailure extends Error {
  constructor(readonly diagnostic: ArticleFetchDiagnostic) { super(diagnostic.code); }
}

async function fetchHtml(url: string, deadline: number, maxBytes = MAX_HTML_BYTES): Promise<string> {
  const started = Date.now();
  let phase: ArticleFetchDiagnostic["phase"] = "request", httpStatus: number | undefined, bytes = 0, retryAfter = false;
  const failure = (code: ArticleFetchDiagnostic["code"], networkCode?: ArticleFetchDiagnostic["networkCode"]) => new ArticleFetchFailure({
    code, phase, durationMs: Math.min(60_000, Math.max(0, Date.now() - started)),
    ...(httpStatus !== undefined ? { httpStatus } : {}), ...(phase === "body" ? { bytesRead: Math.min(bytes, maxBytes + 1) } : {}),
    ...(networkCode ? { networkCode } : {}),
    ...(retryAfter ? { retryAfter: true as const } : {}),
  });
  try {
    const remaining = Math.min(REQUEST_TIMEOUT, deadline - started);
    if (!Number.isFinite(remaining) || remaining <= 0) throw failure("deadline");
    const response = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(remaining),
      headers: { Accept: "text/html,application/xhtml+xml" } });
    phase = "headers";
    if (Number.isInteger(response.status) && response.status >= 100 && response.status <= 599) httpStatus = response.status;
    const rejectResponse = (code: ArticleFetchDiagnostic["code"]): never => {
      // Rejected content is never read; cleanup must not delay or replace the original failure.
      try { void response.body?.cancel().catch(() => {}); } catch { /* Best-effort transport cleanup. */ }
      throw failure(code);
    };
    if (response.redirected || (response.status >= 300 && response.status < 400)) rejectResponse("redirect");
    if (!response.ok) {
      // Preserve only presence, never the arbitrary response header itself.
      retryAfter = Boolean(response.headers.get("retry-after")?.trim());
      rejectResponse("http_status");
    }
    if (!/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(response.headers.get("content-type") ?? "")) rejectResponse("content_type");
    const declared = Number(response.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) rejectResponse("declared_size");
    if (!response.body) throw failure("missing_body");
    phase = "body";
    const reader = response.body.getReader(), decoder = new TextDecoder();
    let html = "";
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes || Date.now() > deadline) {
          try { void reader.cancel().catch(() => {}); } catch { /* Best-effort transport cleanup. */ }
          throw failure(bytes > maxBytes ? "stream_size" : "deadline");
        }
        html += decoder.decode(chunk.value, { stream: true });
      }
      return html + decoder.decode();
    } finally { reader.releaseLock(); }
  } catch (error) {
    if (error instanceof ArticleFetchFailure) throw error;
    const detail = object(error), cause = object(detail?.cause);
    const networkCode = networkCodes.find(code => code === cause?.code || code === detail?.code);
    if (Date.now() >= deadline) throw failure("deadline", networkCode);
    if (detail?.name === "TimeoutError" || detail?.name === "AbortError" || networkCode === "ETIMEDOUT" || networkCode?.includes("TIMEOUT")) throw failure("timeout", networkCode);
    // Native fetch rejects redirects before exposing the response. Match only this known fixed marker;
    // never retain arbitrary Error.message/cause strings, response bodies, headers or destination URLs.
    if (phase === "request" && cause?.message === "unexpected redirect") throw failure("redirect");
    throw failure(phase === "body" ? "stream_read" : "network", networkCode);
  }
}
async function boundedMap<T, U>(values: T[], run: (value: T) => Promise<U>): Promise<U[]> {
  const results = new Array<U>(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(5, values.length) }, async () => {
    for (let index = next++; index < values.length; index = next++) results[index] = await run(values[index]);
  }));
  return results;
}

export async function inspectNewsArticles(urls: string[], options: { deadline: number; maxArticles?: number }): Promise<ArticleInspection[]> {
  const limit = Math.max(0, Math.min(24, Math.floor(options.maxArticles ?? 20)));
  const unique = [...new Set(urls.map(url => normalizeNewsArticleUrl(url)?.url ?? url))].slice(0, limit);
  const inspect = async (raw: string): Promise<ArticleInspection> => {
    const article = normalizeNewsArticleUrl(raw);
    if (!article) return { status: "invalid", url: raw, reason: "unsupported-article" };
    try {
      const evidence = extractArticle(await fetchHtml(article.url, options.deadline), article);
      return evidence ? { status: "verified", ...evidence, fetchedAt: new Date().toISOString() }
        : { status: "unavailable", url: article.url, reason: "article-metadata-or-body" };
    } catch (error) {
      const fetchDiagnostic = error instanceof ArticleFetchFailure ? error.diagnostic : undefined;
      if (fetchDiagnostic) console.warn("[cartoon-evidence] article fetch failed", { domain: article.domain, ...fetchDiagnostic });
      return { status: "unavailable", url: article.url, reason: "fetch-unavailable", ...(fetchDiagnostic ? { fetchDiagnostic } : {}) };
    }
  };
  const results = await boundedMap(unique, inspect);
  // Give every candidate its first attempt before spending spare time on a
  // temporary transport failure. Dates, bodies and source rules are rechecked.
  const retries = results.flatMap((result, index) => {
    if (result.status !== "unavailable" || result.reason !== "fetch-unavailable") return [];
    const diagnostic = result.fetchDiagnostic;
    if (!diagnostic || diagnostic.retryAfter) return [];
    const transientHttp = diagnostic.code === "http_status" && (diagnostic.httpStatus === 408 ||
      typeof diagnostic.httpStatus === "number" && diagnostic.httpStatus >= 500 && diagnostic.httpStatus <= 599);
    const transientConnection = (diagnostic.code === "network" || diagnostic.code === "stream_read") &&
      ["ECONNRESET", "UND_ERR_SOCKET", "EAI_AGAIN"].includes(diagnostic.networkCode ?? "");
    return transientHttp || transientConnection ? [index] : [];
  }).slice(0, 2);
  await boundedMap(retries, async index => {
    // Do not turn a nearly exhausted batch into a second wave of tiny timeouts.
    if (options.deadline - Date.now() >= 1000) results[index] = await inspect(unique[index]);
  });
  return results;
}

/** These snapshots measure linked presence only, never visual rank, lead status, or historical placement. */
export async function collectHomepageSignals(urls: string[], options: { deadline: number; historical: boolean }): Promise<HomepageSignal[]> {
  const domains = [...new Set(urls.map(url => publisherUrl(url)?.domain).filter((domain): domain is Domain => Boolean(domain)))];
  return boundedMap(domains, async domain => {
    if (options.historical) return { domain, status: "historical", observedAt: null, linkedUrls: [] };
    try {
      const html = await fetchHtml(homepages[domain], options.deadline, MAX_HOMEPAGE_BYTES);
      const linkedUrls = new Set<string>();
      let anchors = 0;
      const cleaned = html.replace(/<(script|style|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ").replace(/<!--[^]*?-->/g, " ");
      for (const match of cleaned.matchAll(/<a\b[^>]*>/gi)) {
        const href = attrs(match[0]).href;
        if (!href) continue;
        anchors++;
        try {
          const article = normalizeNewsArticleUrl(new URL(href, homepages[domain]).href);
          if (article?.domain === domain) linkedUrls.add(article.url);
        } catch { /* Non-URL links have no relevance. */ }
      }
      // A consent/error/JS shell with no article links is not evidence of editorial absence.
      if (!anchors || !linkedUrls.size) throw new Error("unreadable-homepage");
      return { domain, status: "observed", observedAt: new Date().toISOString(), linkedUrls: [...linkedUrls].slice(0, 200) };
    } catch { return { domain, status: "unavailable", observedAt: null, linkedUrls: [] }; }
  });
}

function shingles(body: string) {
  const normalized = body.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "").slice(0, MAX_BODY_CHARS);
  const result = new Set<string>();
  for (let i = 0; i + 5 <= normalized.length; i++) result.add(normalized.slice(i, i + 5));
  return result;
}

/** Conservative reuse detection: different URLs or domains alone never prove independent reporting. */
export function independentArticleGroups(articles: ArticleEvidence[]): { urls: string[] }[] {
  const parent = articles.map((_, i) => i);
  const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]));
  const signatures = articles.map(article => shingles(article.body));
  for (let i = 0; i < articles.length; i++) for (let j = 0; j < i; j++) {
    const a = articles[i], b = articles[j];
    let shared = a.domain === b.domain || a.origin === b.origin;
    const x = signatures[i], y = signatures[j];
    if (!shared && x.size >= 100 && y.size >= 100) {
      let overlap = 0;
      for (const gram of x) if (y.has(gram)) overlap++;
      shared = overlap / Math.min(x.size, y.size) >= 0.9;
    }
    if (shared) parent[root(i)] = root(j);
  }
  const groups = new Map<number, string[]>();
  articles.forEach((article, i) => { const id = root(i); groups.set(id, [...(groups.get(id) ?? []), article.url]); });
  return [...groups.values()].map(urls => ({ urls }));
}
