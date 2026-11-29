import "server-only";
import { dateSchema, seoulDate } from "./core/domain";
import { independentArticleGroups, normalizeNewsArticleUrl, type ArticleEvidence } from "./cartoon-evidence";

export type CartoonSourceChoice = { id: string; sourceUrls: string[] };

/** The caller supplies directly verified articles already filtered against its cutoff/background window. */
export function buildCartoonSourceChoices(articles: ArticleEvidence[], leadUrls: string[], date: string, prefix: string): CartoonSourceChoice[] {
  dateSchema.parse(date);
  if (articles.length > 6 || !/^[a-zA-Z0-9_-]{1,40}$/.test(prefix)) throw new Error("Invalid cartoon source choice input");
  const canonicalUrls = articles.map(article => normalizeNewsArticleUrl(article.url)?.url);
  if (canonicalUrls.some((url, index) => !url || url !== articles[index].url) || new Set(canonicalUrls).size !== articles.length) {
    throw new Error("Invalid cartoon source choice articles");
  }
  const sameDayUrls = new Set(articles.filter(article => seoulDate(new Date(article.publishedAt)) === date).map(article => article.url));
  const leads = new Set(leadUrls);
  const choices: CartoonSourceChoice[] = [];
  // Up to four discovered articles plus two official leads yield at most fifty subsets of size two through four.
  for (let mask = 1; mask < 1 << articles.length; mask++) {
    const subset = articles.filter((_, index) => mask & (1 << index));
    if (subset.length < 2 || subset.length > 4) continue;
    const leadIndex = subset.findIndex(article => leads.has(article.url));
    if (leads.size && leadIndex < 0) continue;
    const anchors = subset.filter(article => sameDayUrls.has(article.url));
    if (new Set(anchors.map(article => article.domain)).size < 2 || independentArticleGroups(anchors).length < 2) continue;
    // Recompute for this exact subset: an unselected wire copy must not connect otherwise independent articles.
    if (new Set(subset.map(article => article.domain)).size !== subset.length || independentArticleGroups(subset).length !== subset.length) continue;
    if (leadIndex > 0) subset.unshift(...subset.splice(leadIndex, 1));
    choices.push({ id: `${prefix}-sources-${choices.length + 1}`, sourceUrls: subset.map(article => article.url) });
  }
  return choices;
}
