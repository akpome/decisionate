import type { DecisionRecord } from "@/lib/api"
import { defaultDecisionCategory, defaultDecisionPriority, defaultDecisionStatus } from "@/lib/decision-options"

// Inputs need strings for empty fields; the API uses null. Apply the same
// conversion on first load and after a save so a clean form never appears dirty.
export function overviewFields(record?: DecisionRecord) {
  return {
    status: record?.status ?? defaultDecisionStatus,
    priority: record?.priority ?? defaultDecisionPriority,
    category: record?.category ?? defaultDecisionCategory,
    confidenceScore: record?.confidence_score ?? ("" as const),
    reviewDate: record?.review_date?.split("T")[0] ?? "",
  }
}

export function outcomeFields(record?: DecisionRecord) {
  return {
    expectedOutcome: record?.expected_outcome ?? "",
    actualOutcome: record?.actual_outcome ?? "",
    outcomeStatus: record?.outcome_status ?? ("" as const),
  }
}
