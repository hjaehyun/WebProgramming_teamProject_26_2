import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Offline evaluation only. The IDs in human labels are canonical event IDs;
// issueAliases maps each run's discovery IDs onto those IDs without fuzzy matching.
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
function record(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} must be an object`);
  return value;
}
function string(value, name) {
  if (typeof value !== "string" || !value.trim() || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${name} must be a nonempty string`);
  return value;
}
function day(value, name) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error(`${name} must be a real YYYY-MM-DD date`);
  return value;
}
function instant(value, name) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) throw new Error(`${name} must be an ISO timestamp with timezone`);
  day(value.slice(0, 10), name);
  return new Date(value).toISOString();
}
function ids(value, name, allowEmpty = true) {
  if (!Array.isArray(value) || value.length > 100 || (!allowEmpty && !value.length)) throw new Error(`${name} must be an array of event IDs`);
  const result = value.map((id, index) => string(id, `${name}[${index}]`));
  if (new Set(result).size !== result.length) throw new Error(`${name} contains duplicate IDs`);
  return result;
}
function aliases(value) {
  return new Map(Object.entries(record(value ?? {}, "issueAliases")).map(([alias, canonical]) => [string(alias, "alias"), string(canonical, "canonical ID")]));
}
function envelope(value, key) {
  const data = Array.isArray(value) ? { [key]: value } : record(value, key);
  if (!Array.isArray(data[key]) || data[key].length > 10000) throw new Error(`${key} must be an array with at most 10000 editions`);
  if (data.datasetId !== undefined) string(data.datasetId, "datasetId");
  if (data.synthetic !== undefined && typeof data.synthetic !== "boolean") throw new Error("synthetic must be boolean");
  return data;
}
function uniqueDays(values, name) {
  const dates = values.map(value => value.date);
  if (new Set(dates).size !== dates.length) throw new Error(`${name} contains duplicate dates; evaluate repeated trials separately`);
}
function parseLabels(input) {
  const data = envelope(input, "labels");
  if (!data.labels.length) throw new Error("labels must contain at least one edition");
  const labels = data.labels.map((value, index) => {
    const label = record(value, `labels[${index}]`);
    const date = day(label.date, "label.date");
    const cutoff = instant(label.cutoff, "label.cutoff");
    if (new Date(Date.parse(cutoff) + 9 * 60 * 60 * 1000).toISOString().slice(0, 10) !== date) throw new Error("label cutoff must belong to its Asia/Seoul date");
    const acceptableIssueIds = ids(label.acceptableIssueIds, "acceptableIssueIds", false);
    const importantIssueIds = ids(label.importantIssueIds ?? acceptableIssueIds, "importantIssueIds", false);
    if (acceptableIssueIds.some(id => !importantIssueIds.includes(id))) throw new Error("acceptableIssueIds must be included in importantIssueIds");
    return { date, cutoff, acceptableIssueIds, importantIssueIds, aliases: aliases(label.issueAliases) };
  });
  uniqueDays(labels, "labels");
  return { ...data, labels };
}
function temporalEvidence(run, cutoff) {
  const violations = [];
  const boundary = Date.parse(cutoff);
  const suppliedArticles = own(run, "articles");
  if (suppliedArticles && !Array.isArray(run.articles)) throw new Error("articles must be an array when supplied");
  for (const [index, value] of (run.articles ?? []).entries()) {
    const article = record(value, "article");
    const id = article.id === undefined ? `article-${index + 1}` : string(article.id, "article.id");
    const published = Date.parse(instant(article.publishedAt, "article.publishedAt"));
    const modified = article.modifiedAt == null ? null : Date.parse(instant(article.modifiedAt, "article.modifiedAt"));
    if (published > boundary) violations.push({ id, reason: "published_after_cutoff" });
    if (modified !== null && modified > boundary) violations.push({ id, reason: "modified_after_cutoff" });
    if (modified !== null && modified < published) violations.push({ id, reason: "modified_before_publication" });
  }
  const suppliedHomepages = own(run, "homepageSignals");
  if (suppliedHomepages && !Array.isArray(run.homepageSignals)) throw new Error("homepageSignals must be an array when supplied");
  for (const [index, value] of (run.homepageSignals ?? []).entries()) {
    const signal = record(value, "homepage signal");
    if (signal.status !== "observed") continue;
    const observed = Date.parse(instant(signal.observedAt, "homepage.observedAt"));
    if (observed > boundary) violations.push({ id: `homepage-${index + 1}`, reason: "homepage_observed_after_cutoff" });
  }
  return {
    articleStatus: suppliedArticles ? "checked" : "unchecked",
    checkedArticles: run.articles?.length ?? 0,
    homepageStatus: suppliedHomepages ? "checked" : "unchecked",
    violations,
  };
}
function parseRuns(input) {
  const data = envelope(input, "runs");
  const runs = data.runs.map((value, index) => {
    const run = record(value, `runs[${index}]`);
    const date = day(run.date, "run.date"), cutoff = instant(run.cutoff, "run.cutoff");
    const selectedAt = run.selectedAt == null ? null : instant(run.selectedAt, "selectedAt");
    const issueIds = (field) => {
      if (!Array.isArray(run[field])) throw new Error(`${field} must be an array`);
      return ids(run[field].map(issue => string(record(issue, field).id, `${field}.id`)), field);
    };
    const discovered = issueIds("discoveredIssues"), eligible = issueIds("eligibleIssues");
    // New audits compare every evidence-backed event, then apply broadcast
    // priority to final eligibility. Older audits ranked only eligible events.
    const comparison = run.comparisonIssues === undefined ? eligible : issueIds("comparisonIssues");
    if (comparison.some(id => !discovered.includes(id))) throw new Error("comparisonIssues must be a subset of discoveredIssues");
    if (eligible.some(id => !comparison.includes(id))) throw new Error("eligibleIssues must be a subset of comparisonIssues");
    if (!own(run, "selectedIssueId")) throw new Error("selectedIssueId is required; use null for abstention");
    const selectedIssueId = run.selectedIssueId === null ? null : string(run.selectedIssueId, "selectedIssueId");
    if (run.ranking !== undefined) {
      if (!Array.isArray(run.ranking)) throw new Error("ranking must be an array");
      const ranked = ids(run.ranking.map(item => string(record(item, "ranking item").issueId, "ranking.issueId")), "ranking");
      if (ranked.some(id => !comparison.includes(id))) throw new Error("ranking must refer only to comparison issue IDs");
    }
    for (const field of ["costUsd", "durationMs"]) {
      if (run[field] !== undefined && (typeof run[field] !== "number" || !Number.isFinite(run[field]) || run[field] < 0)) throw new Error(`${field} must be a finite nonnegative number when supplied`);
    }
    return { ...run, date, cutoff, selectedAt, discovered, comparison, eligible, selectedIssueId,
      aliases: aliases(run.issueAliases), temporalEvidence: temporalEvidence(run, cutoff) };
  });
  uniqueDays(runs, "runs");
  return { ...data, runs };
}
const ratio = (numerator, denominator) => denominator ? numerator / denominator : null;
function evaluate(labels, runs) {
  const byDate = new Map(runs.map(run => [run.date, run]));
  const editions = labels.map(label => {
    const run = byDate.get(label.date);
    // Per-run human mappings handle reused discovery IDs (e.g. "issue-1")
    // whose meanings differ between baseline and candidate runs.
    const normalize = id => run?.aliases.get(id) ?? label.aliases.get(id) ?? id;
    const discovered = new Set((run?.discovered ?? []).map(normalize));
    const eligible = new Set((run?.eligible ?? []).map(normalize));
    const cutoffMatches = Boolean(run && run.cutoff === label.cutoff);
    const temporalValid = Boolean(run && (!run.selectedAt || Date.parse(run.selectedAt) >= Date.parse(run.cutoff)) && !run.temporalEvidence.violations.length);
    const comparable = cutoffMatches && temporalValid;
    // Validate membership before aliasing: an alias cannot make a fabricated
    // selected ID into a valid member of the run's evidence ledger.
    const invalidSelection = Boolean(run && run.selectedIssueId !== null && !run.eligible.includes(run.selectedIssueId));
    const selected = run?.selectedIssueId == null ? null : normalize(run.selectedIssueId);
    return {
      date: label.date, expectedCutoff: label.cutoff, actualCutoff: run?.cutoff ?? null,
      status: !run ? "missing" : !cutoffMatches ? "cutoff_mismatch" : !temporalValid ? "invalid_temporal" : invalidSelection ? "invalid_selection" : selected === null ? "abstained" : "selected",
      comparable, selectedIssueId: selected, temporalEvidence: run?.temporalEvidence ?? null,
      candidateHits: comparable ? label.importantIssueIds.filter(id => discovered.has(id)).length : 0,
      eligibleHits: comparable ? label.importantIssueIds.filter(id => eligible.has(id)).length : 0,
      importantIssueCount: label.importantIssueIds.length,
      accepted: comparable && !invalidSelection && selected !== null && label.acceptableIssueIds.includes(selected),
      missingImportantCandidates: label.importantIssueIds.filter(id => !comparable || !discovered.has(id)),
    };
  });
  const count = predicate => editions.filter(predicate).length;
  const expected = editions.reduce((sum, item) => sum + item.importantIssueCount, 0);
  const comparable = count(item => item.comparable);
  const observedCost = runs.filter(run => typeof run.costUsd === "number");
  const observedDuration = runs.filter(run => typeof run.durationMs === "number");
  const totalCost = observedCost.reduce((sum, run) => sum + run.costUsd, 0);
  const totalDuration = observedDuration.reduce((sum, run) => sum + run.durationMs, 0);
  return {
    metrics: {
      labeledEditions: labels.length, suppliedEditions: runs.length, comparableEditions: comparable,
      missingEditions: count(item => item.status === "missing"),
      cutoffMismatchEditions: count(item => item.status === "cutoff_mismatch"),
      invalidTemporalEditions: count(item => item.status === "invalid_temporal"),
      temporalEvidenceCheckedEditions: count(item => item.temporalEvidence?.articleStatus === "checked"),
      temporalEvidenceUncheckedEditions: count(item => item.temporalEvidence?.articleStatus === "unchecked"),
      invalidSelections: count(item => item.status === "invalid_selection"),
      unexpectedEditions: runs.filter(run => !labels.some(label => label.date === run.date)).length,
      coverage: ratio(comparable, labels.length),
      candidateRecall: ratio(editions.reduce((sum, item) => sum + item.candidateHits, 0), expected),
      eligibleRecall: ratio(editions.reduce((sum, item) => sum + item.eligibleHits, 0), expected),
      topChoiceAgreement: ratio(count(item => item.accepted), labels.length),
      topChoiceAgreementOnComparable: ratio(count(item => item.accepted), comparable),
      abstentionRate: ratio(count(item => item.status === "abstained"), comparable),
      cost: { reportedEditions: observedCost.length, totalUsd: observedCost.length ? totalCost : null, meanUsd: ratio(totalCost, observedCost.length) },
      duration: { reportedEditions: observedDuration.length, meanMs: ratio(totalDuration, observedDuration.length) },
    }, editions,
  };
}

function resourceComparison(labels, current, baseline) {
  const comparisons = labels.flatMap(label => {
    const candidate = current.find(run => run.date === label.date), previous = baseline.find(run => run.date === label.date);
    const valid = run => run && run.cutoff === label.cutoff && (!run.selectedAt || Date.parse(run.selectedAt) >= Date.parse(run.cutoff)) && !run.temporalEvidence.violations.length;
    return valid(candidate) && valid(previous) ? [{ candidate, previous }] : [];
  });
  const costs = comparisons.filter(({ candidate, previous }) => typeof candidate.costUsd === "number" && typeof previous.costUsd === "number");
  const durations = comparisons.filter(({ candidate, previous }) => typeof candidate.durationMs === "number" && typeof previous.durationMs === "number");
  return {
    pairedCostEditions: costs.length,
    meanCostUsdDelta: ratio(costs.reduce((sum, { candidate, previous }) => sum + candidate.costUsd - previous.costUsd, 0), costs.length),
    pairedDurationEditions: durations.length,
    meanDurationMsDelta: ratio(durations.reduce((sum, { candidate, previous }) => sum + candidate.durationMs - previous.durationMs, 0), durations.length),
  };
}

/**
 * Evaluate saved audit JSON against human labels; never queries a provider.
 * @param {unknown} labelsInput
 * @param {unknown} runsInput
 * @param {unknown} [baselineInput]
 */
export function evaluateDataset(labelsInput, runsInput, baselineInput = undefined) {
  const labels = parseLabels(labelsInput), runs = parseRuns(runsInput);
  const baselineRuns = baselineInput === undefined ? null : parseRuns(baselineInput);
  for (const data of [runs, baselineRuns].filter(Boolean)) {
    if (labels.datasetId && data.datasetId && labels.datasetId !== data.datasetId) throw new Error("datasetId differs between labels and runs");
  }
  const current = evaluate(labels.labels, runs.runs);
  const baseline = baselineRuns ? evaluate(labels.labels, baselineRuns.runs) : null;
  const delta = baseline ? Object.fromEntries(["coverage", "candidateRecall", "eligibleRecall", "topChoiceAgreement", "abstentionRate"].map(key => [key,
    current.metrics[key] === null || baseline.metrics[key] === null ? null : current.metrics[key] - baseline.metrics[key],
  ])) : null;
  const synthetic = labels.synthetic === true || runs.synthetic === true || baselineRuns?.synthetic === true;
  return {
    version: 1,
    dataset: { id: labels.datasetId ?? null, synthetic },
    notice: synthetic ? "SYNTHETIC examples only. These scores do not measure live news-selection quality." : "Agreement with supplied human labels; not an objective ranking of news importance.",
    notMeasured: ["factualAccuracy", "publisherOrTopicBias", "repeatedRunStability"],
    current, baseline, delta,
    resourceDelta: baselineRuns ? resourceComparison(labels.labels, runs.runs, baselineRuns.runs) : null,
  };
}

const usage = "Usage: node scripts/evaluate-cartoon-news.mjs --labels labels.json --runs runs.json [--baseline baseline.json]\nAll inputs are local JSON; no network or paid model calls. Use --help for this message.\n";
async function readJson(path) {
  if ((await stat(path)).size > 16 * 1024 * 1024) throw new Error("Input JSON must not exceed 16 MiB");
  return JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
}
async function main(args) {
  if (args.length === 1 && args[0] === "--help") { process.stdout.write(usage); return; }
  const flags = new Map();
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index], value = args[index + 1];
    if (!["--labels", "--runs", "--baseline"].includes(name) || !value || value.startsWith("--") || flags.has(name)) throw new Error(usage.trim());
    flags.set(name, value);
  }
  if (!flags.has("--labels") || !flags.has("--runs")) throw new Error(usage.trim());
  const result = evaluateDataset(await readJson(flags.get("--labels")), await readJson(flags.get("--runs")), flags.has("--baseline") ? await readJson(flags.get("--baseline")) : undefined);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(error => { process.stderr.write(`Evaluation failed: ${error.message}\n`); process.exitCode = 1; });
}
