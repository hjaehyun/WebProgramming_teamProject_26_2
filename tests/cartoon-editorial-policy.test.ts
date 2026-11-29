import { describe, expect, test, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { editorialFactsSchema, orderCartoonEditorialEntries, type CartoonEditorialFacts } from "../src/server/cartoon-editorial-policy";

const base: CartoonEditorialFacts = {
  consequence: "substantial_development", certainty: "newly_confirmed", reach: "broad", urgency: "near_term",
};
const entry = (issueId: string, facts: Partial<CartoonEditorialFacts> = {}) => ({ issueId, editorialFacts: { ...base, ...facts } });
const anchorsFor = (entries: { issueId: string }[]) => new Map(entries.map(item => [item.issueId, `https://news.example.test/article/${item.issueId}`]));
const ids = (entries: { issueId: string }[]) => entries.map(item => item.issueId);

describe("fixed cartoon editorial policy", () => {
  test("consequence precedes all later axes, without depending on a news category", () => {
    const entries = [
      entry("emergency", { consequence: "acute_emergency", certainty: "unknown", reach: "unknown", urgency: "unknown" }),
      entry("binding", { consequence: "binding_public_change", certainty: "occurred_or_decided", urgency: "ongoing_or_imminent" }),
      entry("substantial", { certainty: "occurred_or_decided", urgency: "ongoing_or_imminent" }),
      entry("prospective", { consequence: "routine_or_prospective", certainty: "occurred_or_decided", urgency: "ongoing_or_imminent" }),
      entry("unknown", { consequence: "unknown", certainty: "occurred_or_decided", urgency: "ongoing_or_imminent" }),
    ];
    expect(ids(orderCartoonEditorialEntries([...entries].reverse(), anchorsFor(entries))))
      .toEqual(["emergency", "binding", "substantial", "prospective", "unknown"]);
  });

  test("certainty precedes reach and urgency when consequence is equal", () => {
    const entries = [
      entry("occurred", { certainty: "occurred_or_decided", reach: "unknown", urgency: "unknown" }),
      entry("confirmed", { certainty: "newly_confirmed", urgency: "ongoing_or_imminent" }),
      entry("risk", { certainty: "proposal_or_risk", urgency: "ongoing_or_imminent" }),
      entry("unknown", { certainty: "unknown", urgency: "ongoing_or_imminent" }),
    ];
    expect(ids(orderCartoonEditorialEntries([...entries].reverse(), anchorsFor(entries))))
      .toEqual(["occurred", "confirmed", "risk", "unknown"]);
  });

  test("reach precedes urgency when consequence and certainty are equal", () => {
    const entries = [
      entry("broad", { reach: "broad", urgency: "unknown" }),
      entry("limited", { reach: "limited", urgency: "ongoing_or_imminent" }),
      entry("unknown", { reach: "unknown", urgency: "ongoing_or_imminent" }),
    ];
    expect(ids(orderCartoonEditorialEntries([...entries].reverse(), anchorsFor(entries))))
      .toEqual(["broad", "limited", "unknown"]);
  });

  test("urgency orders the final factual axis, with unknown last", () => {
    const entries = [
      entry("now", { urgency: "ongoing_or_imminent" }), entry("soon", { urgency: "near_term" }),
      entry("later", { urgency: "not_immediate" }), entry("unknown", { urgency: "unknown" }),
    ];
    expect(ids(orderCartoonEditorialEntries([...entries].reverse(), anchorsFor(entries))))
      .toEqual(["now", "soon", "later", "unknown"]);
  });

  test("complete ties use canonical URLs, never model IDs or arrival order", () => {
    const entries = [entry("a_model_id"), entry("z_model_id")];
    const anchors = new Map([
      ["a_model_id", "https://news.example.test/article/z"],
      ["z_model_id", "https://news.example.test/article/a"],
    ]);
    expect(ids(orderCartoonEditorialEntries(entries, anchors))).toEqual(["z_model_id", "a_model_id"]);
    expect(ids(orderCartoonEditorialEntries([...entries].reverse(), anchors))).toEqual(["z_model_id", "a_model_id"]);
  });

  test("comparison-only candidates can use the full sorted URL set as an opaque anchor", () => {
    const entries = [entry("first_input"), entry("second_input")];
    const anchors = new Map([
      ["first_input", "https://news.example.test/shared\nhttps://other.example.test/z"],
      ["second_input", "https://news.example.test/shared\nhttps://other.example.test/a"],
    ]);
    expect(ids(orderCartoonEditorialEntries(entries, anchors))).toEqual(["second_input", "first_input"]);
  });

  test("sorting preserves the input array, entries, nested facts and additional payload", () => {
    const low = { ...entry("low", { consequence: "unknown" }), copy: { headline: "unchanged" } };
    const high = { ...entry("high", { consequence: "acute_emergency" }), copy: { headline: "retained" } };
    const entries = [low, high];
    for (const item of entries) { Object.freeze(item.editorialFacts); Object.freeze(item.copy); Object.freeze(item); }
    Object.freeze(entries);
    const ordered = orderCartoonEditorialEntries(entries, anchorsFor(entries));
    expect(ordered).not.toBe(entries);
    expect(entries).toEqual([low, high]);
    expect(ordered[0]).toBe(high); expect(ordered[1]).toBe(low);
    expect(ordered[0].copy.headline).toBe("retained");
  });

  test("empty and singleton inputs retain their meaning without mutation", () => {
    expect(orderCartoonEditorialEntries([], new Map())).toEqual([]);
    const only = entry("only");
    expect(orderCartoonEditorialEntries([only], anchorsFor([only]))).toEqual([only]);
  });

  test("duplicate anchors are rejected instead of falling back to IDs or stable input order", () => {
    const entries = [entry("one"), entry("two", { consequence: "unknown" })];
    const anchors = new Map(entries.map(item => [item.issueId, "https://news.example.test/same-article"]));
    expect(() => orderCartoonEditorialEntries(entries, anchors)).toThrow("Editorial entries require distinct canonical anchors");
  });

  test.each([undefined, "", "   "])("missing or blank anchors fail explicitly: %s", anchor => {
    const anchors = new Map<string, string>();
    if (anchor !== undefined) anchors.set("one", anchor);
    expect(() => orderCartoonEditorialEntries([entry("one")], anchors)).toThrow("Editorial entries require distinct canonical anchors");
  });

  test("the facts schema is strict, requires all axes and permits explicit unknown values", () => {
    expect(editorialFactsSchema.parse(base)).toEqual(base);
    expect(editorialFactsSchema.parse({ consequence: "unknown", certainty: "unknown", reach: "unknown", urgency: "unknown" }))
      .toEqual({ consequence: "unknown", certainty: "unknown", reach: "unknown", urgency: "unknown" });
    expect(editorialFactsSchema.safeParse({ ...base, score: 100 }).success).toBe(false);
    expect(editorialFactsSchema.safeParse({ ...base, consequence: "always_prefer_economy" }).success).toBe(false);
    expect(editorialFactsSchema.safeParse({ consequence: base.consequence, certainty: base.certainty, reach: base.reach }).success).toBe(false);
    expect(editorialFactsSchema.safeParse({ ...base, reach: null }).success).toBe(false);
  });

  test("runtime facts are validated before sorting rather than silently accepting an unknown enum", () => {
    const invalid = entry("invalid", { certainty: "invalid" as CartoonEditorialFacts["certainty"] });
    expect(() => orderCartoonEditorialEntries([invalid], anchorsFor([invalid]))).toThrow();
  });
});
