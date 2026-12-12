import { createDecision, type DecisionCreatePayload, type ForecastResponse } from "@/lib/api"
import { trackProductAction } from "@/features/product-usage/events"
import type { AnalysisAction } from "../components/analysis-action-form"
import { decisionCreationKey } from "./creation-request"

export async function createForecastDecision(data: ForecastResponse, evidence: string, draft: AnalysisAction, userId: string, workspaceId?: string) {
  const datasetId = data.dataset_id
  const metric = data.forecast.value_column
  const payload: DecisionCreatePayload = {
    ...draft, dataset_id: datasetId, outcome_dataset_id: datasetId, metric_column: metric,
    evidence_metrics: [{ dataset_id: datasetId, file_name: data.file_name, metric_column: metric, label: metric, column_type: "numeric" }],
    review_date: `${draft.review_date}T00:00:00`,
    recommendation_text: evidence,
  }
  const key = await decisionCreationKey(JSON.stringify([userId, workspaceId, payload]))
  const decision = await createDecision(payload, userId, workspaceId, key)
  trackProductAction("decision_created")
  return decision
}
