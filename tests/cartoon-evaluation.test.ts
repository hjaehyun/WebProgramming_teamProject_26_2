import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { evaluateDataset } from "../scripts/evaluate-cartoon-news.mjs";

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/cartoon-evaluation/${name}.json`, import.meta.url), "utf8"));
const label = () => ({ date: "2026-11-20", cutoff: "2026-11-20T19:00:00+09:00", acceptableIssueIds: ["important"] });
const run = () => ({ version: "2", date: "2026-11-20", cutoff: "2026-11-20T10:00:00Z", selectedAt: "2026-11-20T10:01:00Z", discoveredIssues: [{ id: "important" }], eligibleIssues: [{ id: "important" }], selectedIssueId: "important" as string | null });

describe("offline news selection evaluation", () => {
  test("separates a missing candidate, a ranking error, and abstention on synthetic examples", () => {
    const result = evaluateDataset(fixture("labels"), fixture("candidate"), fixture("baseline"));
    expect(result.dataset.synthetic).toBe(true);
    expect(result.notice).toContain("do not measure live");
    expect(result.current.metrics).toMatchObject({ candidateRecall: 1, eligibleRecall: 5 / 6, topChoiceAgreement: 0.75, abstentionRate: 0.25, coverage: 1, invalidSelections: 0 });
    expect(result.baseline!.metrics).toMatchObject({ candidateRecall: 4 / 6, topChoiceAgreement: 0.25 });
    expect(result.baseline!.editions[0].missingImportantCandidates).toEqual(["water-outage"]);
    expect(result.baseline!.editions[1].missingImportantCandidates).toEqual([]);
    expect(result.baseline!.editions[1].accepted).toBe(false);
    expect(result.delta!.topChoiceAgreement).toBe(0.5);
    expect(result.current.metrics.cost).toMatchObject({ reportedEditions: 4, totalUsd: 0.16, meanUsd: 0.04 });
    expect(result.current.metrics.duration.meanMs).toBe(20000);
    expect(result.resourceDelta).toMatchObject({ pairedCostEditions: 4, pairedDurationEditions: 4, meanDurationMsDelta: 10000 });
    expect(result.resourceDelta!.meanCostUsdDelta).toBeCloseTo(0.02);
  });

  test("missing editions and changed cutoffs cannot improve the denominator by silently disappearing", () => {
    const labels = fixture("labels");
    const runs = fixture("candidate");
    runs.runs = runs.runs.slice(0, 2);
    runs.runs[1].cutoff = "2026-11-21T23:59:59+09:00";
    const result = evaluateDataset(labels, runs);
    expect(result.current.metrics).toMatchObject({ labeledEditions: 4, comparableEditions: 1, missingEditions: 2, cutoffMismatchEditions: 1, topChoiceAgreement: 0.25, coverage: 0.25 });
    expect(result.current.editions[1].accepted).toBe(false);
    expect(result.current.editions[1].candidateHits).toBe(0);
  });

  test("aliases support human-mapped event identities without treating a fabricated selection as valid", () => {
    const labels = [{ ...label(), issueAliases: { "discovered-7": "important", invented: "important" } }];
    const current = { ...run(), discoveredIssues: [{ id: "discovered-7" }], eligibleIssues: [{ id: "discovered-7" }], selectedIssueId: "discovered-7" };
    expect(evaluateDataset(labels, [current]).current.metrics.topChoiceAgreement).toBe(1);
    current.selectedIssueId = "invented";
    const rejected = evaluateDataset(labels, [current]);
    expect(rejected.current.metrics).toMatchObject({ invalidSelections: 1, topChoiceAgreement: 0 });
    expect(rejected.current.editions[0].status).toBe("invalid_selection");
  });

  test("reports absent cost as unknown and permits genuine zero-cost measurements", () => {
    expect(evaluateDataset([label()], [run()]).current.metrics.cost).toEqual({ reportedEditions: 0, totalUsd: null, meanUsd: null });
    expect(evaluateDataset([label()], [{ ...run(), costUsd: 0 }]).current.metrics.cost).toEqual({ reportedEditions: 1, totalUsd: 0, meanUsd: 0 });
  });

  test("broad comparisons may rank a non-lead first, but only broadcast-eligible events may be selected", () => {
    const current = {
      ...run(), discoveredIssues: [{ id: "important" }, { id: "generic" }],
      comparisonIssues: [{ id: "important" }, { id: "generic" }],
      ranking: [{ issueId: "generic" }, { issueId: "important" }],
    };
    const valid = evaluateDataset([label()], [current]);
    expect(valid.current.metrics).toMatchObject({ topChoiceAgreement: 1, invalidSelections: 0 });
    const invalid = evaluateDataset([label()], [{ ...current, selectedIssueId: "generic", issueAliases: { generic: "important" } }]);
    expect(invalid.current.metrics).toMatchObject({ topChoiceAgreement: 0, invalidSelections: 1 });
    expect(invalid.current.editions[0].status).toBe("invalid_selection");
  });

  test.each([
    { comparisonIssues: [{ id: "never-discovered" }] },
    { comparisonIssues: [] },
    { comparisonIssues: [{ id: "important" }, { id: "important" }] },
    { comparisonIssues: [{ id: "important" }], discoveredIssues: [{ id: "important" }, { id: "not-compared" }], ranking: [{ issueId: "not-compared" }] },
  ])("rejects inconsistent broad-comparison ledgers: %j", invalid => {
    expect(() => evaluateDataset([label()], [{ ...run(), ...invalid }])).toThrow();
  });

  test("per-run human aliases disambiguate reused discovery IDs across model versions", () => {
    const candidate = { ...run(), discoveredIssues: [{ id: "issue-1" }], eligibleIssues: [{ id: "issue-1" }], selectedIssueId: "issue-1", issueAliases: { "issue-1": "important" } };
    const baseline = { ...candidate, issueAliases: { "issue-1": "routine" } };
    const result = evaluateDataset([label()], [candidate], [baseline]);
    expect(result.current.metrics.topChoiceAgreement).toBe(1);
    expect(result.baseline!.metrics.topChoiceAgreement).toBe(0);
    expect(result.resourceDelta).toMatchObject({ pairedCostEditions: 0, meanCostUsdDelta: null });
  });

  test("an audit produced before its stated cutoff is not comparable", () => {
    const result = evaluateDataset([label()], [{ ...run(), selectedAt: "2026-11-20T09:59:59Z" }]);
    expect(result.current.metrics).toMatchObject({ invalidTemporalEditions: 1, comparableEditions: 0, topChoiceAgreement: 0, abstentionRate: null });
  });

  test.each([
    { publishedAt: "2026-11-20T10:00:01Z", modifiedAt: null, reason: "published_after_cutoff" },
    { publishedAt: "2026-11-20T09:00:00Z", modifiedAt: "2026-11-20T11:00:00Z", reason: "modified_after_cutoff" },
    { publishedAt: "2026-11-20T09:00:00Z", modifiedAt: "2026-11-20T08:00:00Z", reason: "modified_before_publication" },
  ])("post-cutoff or inconsistent article evidence invalidates agreement and paired resource comparisons: %j", evidence => {
    const current = { ...run(), costUsd: 0.02, durationMs: 100, articles: [{ id: "source-1", publishedAt: evidence.publishedAt, modifiedAt: evidence.modifiedAt }] };
    const previous = { ...run(), costUsd: 0.01, durationMs: 50 };
    const result = evaluateDataset([label()], [current], [previous]);
    expect(result.current.metrics).toMatchObject({ invalidTemporalEditions: 1, coverage: 0, topChoiceAgreement: 0, candidateRecall: 0, eligibleRecall: 0, temporalEvidenceCheckedEditions: 1 });
    expect(result.current.editions[0].temporalEvidence!.violations).toContainEqual({ id: "source-1", reason: evidence.reason });
    expect(result.resourceDelta).toEqual({ pairedCostEditions: 0, meanCostUsdDelta: null, pairedDurationEditions: 0, meanDurationMsDelta: null });
  });

  test("legacy records without article timestamps are explicitly unchecked, while valid supplied metadata is checked", () => {
    const legacy = evaluateDataset([label()], [run()]);
    expect(legacy.current.editions[0].temporalEvidence).toMatchObject({ articleStatus: "unchecked", checkedArticles: 0 });
    expect(legacy.current.metrics).toMatchObject({ temporalEvidenceUncheckedEditions: 1, temporalEvidenceCheckedEditions: 0 });
    const checked = evaluateDataset([label()], [{ ...run(), articles: [{ publishedAt: "2026-11-20T09:00:00Z", modifiedAt: "2026-11-20T10:00:00Z" }] }]);
    expect(checked.current.metrics).toMatchObject({ topChoiceAgreement: 1, temporalEvidenceCheckedEditions: 1, temporalEvidenceUncheckedEditions: 0 });
  });

  test("a later homepage snapshot cannot supply contemporaneous prominence evidence", () => {
    const result = evaluateDataset([label()], [{ ...run(), homepageSignals: [{ status: "observed", observedAt: "2026-11-21T00:00:00Z" }] }]);
    expect(result.current.metrics.invalidTemporalEditions).toBe(1);
    expect(result.current.editions[0].temporalEvidence!.violations).toContainEqual({ id: "homepage-1", reason: "homepage_observed_after_cutoff" });
  });

  test.each([
    { selectedIssueId: undefined },
    { eligibleIssues: [{ id: "never-discovered" }] },
    { discoveredIssues: [{ id: "important" }, { id: "important" }] },
    { ranking: [{ issueId: "never-eligible" }] },
    { costUsd: -1 },
    { durationMs: Infinity },
    { cutoff: "2026-11-20T19:00:00" },
    { date: "2026-02-30" },
  ])("rejects malformed audit data rather than emitting misleading scores: %j", invalid => {
    expect(() => evaluateDataset([label()], [{ ...run(), ...invalid }])).toThrow();
  });

  test("rejects ambiguous trials and label sets", () => {
    expect(() => evaluateDataset([label()], [run(), run()])).toThrow("duplicate dates");
    expect(() => evaluateDataset([label(), label()], [run()])).toThrow("duplicate dates");
    expect(() => evaluateDataset([{ ...label(), importantIssueIds: ["different"] }], [run()])).toThrow("included");
    expect(() => evaluateDataset([{ ...label(), cutoff: "2026-11-19T10:00:00Z" }], [run()])).toThrow("Asia/Seoul");
    expect(() => evaluateDataset({ datasetId: "a", labels: [label()] }, { datasetId: "b", runs: [run()] })).toThrow("datasetId");
  });

  test("CLI reads local files and emits machine-readable comparison JSON", () => {
    const script = fileURLToPath(new URL("../scripts/evaluate-cartoon-news.mjs", import.meta.url));
    const path = (name: string) => fileURLToPath(new URL(`./fixtures/cartoon-evaluation/${name}.json`, import.meta.url));
    const stdout = execFileSync(process.execPath, [script, "--labels", path("labels"), "--runs", path("candidate"), "--baseline", path("baseline")], { encoding: "utf8" });
    expect(JSON.parse(stdout).delta.topChoiceAgreement).toBe(0.5);
    expect(execFileSync(process.execPath, [script, "--help"], { encoding: "utf8" })).toContain("no network or paid model calls");
    expect(() => execFileSync(process.execPath, [script, "--runs", path("candidate")], { stdio: "pipe" })).toThrow();
  });
});
