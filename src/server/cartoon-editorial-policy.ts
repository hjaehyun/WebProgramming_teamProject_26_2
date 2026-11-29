import "server-only";
import { z } from "zod";

const consequences = ["acute_emergency", "binding_public_change", "substantial_development", "routine_or_prospective", "unknown"] as const;
const certainties = ["occurred_or_decided", "newly_confirmed", "proposal_or_risk", "unknown"] as const;
const reaches = ["broad", "limited", "unknown"] as const;
const urgencies = ["ongoing_or_imminent", "near_term", "not_immediate", "unknown"] as const;

/** An explicit editorial policy, not an objective measure of a story's importance. */
export const editorialFactsSchema = z.object({
  consequence: z.enum(consequences),
  certainty: z.enum(certainties),
  reach: z.enum(reaches),
  urgency: z.enum(urgencies),
}).strict();

export type CartoonEditorialFacts = z.infer<typeof editorialFactsSchema>;

/** The caller supplies distinct canonical evidence anchors (a lead URL or a sorted URL set). */
export function orderCartoonEditorialEntries<T extends { issueId: string; editorialFacts: CartoonEditorialFacts }>(
  entries: T[], anchors: ReadonlyMap<string, string>,
): T[] {
  const seenAnchors = new Set<string>();
  const ordered = entries.map(entry => {
    const anchor = anchors.get(entry.issueId);
    if (!anchor?.trim() || seenAnchors.has(anchor)) {
      throw new Error("Editorial entries require distinct canonical anchors");
    }
    seenAnchors.add(anchor);
    const facts = editorialFactsSchema.parse(entry.editorialFacts);
    return { entry, anchor, priority: [
      consequences.indexOf(facts.consequence), certainties.indexOf(facts.certainty),
      reaches.indexOf(facts.reach), urgencies.indexOf(facts.urgency),
    ] };
  });
  ordered.sort((left, right) => {
    for (let axis = 0; axis < left.priority.length; axis++) {
      const difference = left.priority[axis] - right.priority[axis];
      if (difference) return difference;
    }
    // Code-unit comparison is independent of the host locale and of model-generated issue IDs.
    return left.anchor === right.anchor ? 0 : left.anchor < right.anchor ? -1 : 1;
  });
  return ordered.map(item => item.entry);
}
