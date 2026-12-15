import type { MetricRef, CorrelationDefinition } from "@/features/relationships/types"

export type PairDirection = "a_leads_b" | "b_leads_a" | "auto"
export type ReportMetricKey = Pick<MetricRef, "dataset_id" | "metric_key">
export type ReportMetricPair = { metric_a: ReportMetricKey; metric_b: ReportMetricKey }
export type ReportPairDirection = ReportMetricPair & { direction: PairDirection }
export type RelationshipRoles = { outcome: ReportMetricKey | null; inputs: ReportMetricKey[] }
type StoredPairDirection = Omit<ReportPairDirection, "direction"> & { direction: PairDirection | "both" | "same_period" }

const matches = (left: ReportMetricKey, right: ReportMetricKey) => left.dataset_id === right.dataset_id && left.metric_key === right.metric_key
const reverse = (mode: PairDirection): PairDirection => mode === "a_leads_b" ? "b_leads_a" : mode === "b_leads_a" ? "a_leads_b" : mode
const key = (metric: ReportMetricKey): ReportMetricKey => ({ dataset_id: metric.dataset_id, metric_key: metric.metric_key })
export const reportPairKey = (pair: Pick<ReportPairDirection, "metric_a" | "metric_b">) => JSON.stringify([pair.metric_a.dataset_id, pair.metric_a.metric_key, pair.metric_b.dataset_id, pair.metric_b.metric_key])
export const unorderedReportPairKey = (pair: ReportMetricPair) => JSON.stringify([JSON.stringify(key(pair.metric_a)), JSON.stringify(key(pair.metric_b))].sort())

export function retainRelationshipRoles(roles: RelationshipRoles | undefined, metrics: ReportMetricKey[]): RelationshipRoles {
  const chosenOutcome = roles?.outcome
  const outcome = chosenOutcome && metrics.some(metric => matches(metric, chosenOutcome)) ? chosenOutcome : null
  const inputs = (roles?.inputs || []).filter(input => input.dataset_id !== outcome?.dataset_id && metrics.some(metric => matches(input, metric)))
  return { outcome: outcome ? key(outcome) : null, inputs: inputs.map(key) }
}

export function reportExcludedPairs(metrics: ReportMetricKey[], configured: ReportMetricPair[] = []): ReportMetricPair[] {
  const seen = new Set<string>()
  return configured.filter(pair => {
    const identity = unorderedReportPairKey(pair)
    if (pair.metric_a.dataset_id === pair.metric_b.dataset_id || seen.has(identity) || ![pair.metric_a, pair.metric_b].every(endpoint => metrics.some(metric => matches(metric, endpoint)))) return false
    seen.add(identity)
    return true
  }).map(pair => ({ metric_a: key(pair.metric_a), metric_b: key(pair.metric_b) }))
}

export function reportPairDirections(metrics: MetricRef[], configured: StoredPairDirection[] | null | undefined, legacyDirection?: "a_leads_b" | "b_leads_a"): ReportPairDirection[] {
  const sorted = [...metrics].sort((left, right) => left.dataset_id - right.dataset_id || (left.metric_key < right.metric_key ? -1 : left.metric_key > right.metric_key ? 1 : 0))
  return sorted.flatMap((left, index) => sorted.slice(index + 1).filter(right => left.dataset_id !== right.dataset_id).map(right => {
    const existing = configured?.find(pair => matches(pair.metric_a, left) && matches(pair.metric_b, right) || matches(pair.metric_a, right) && matches(pair.metric_b, left))
    let direction: PairDirection = "auto"
    if (existing) {
      const mode = existing.direction === "both" || existing.direction === "same_period" ? "auto" : existing.direction
      direction = matches(existing.metric_a, left) ? mode : reverse(mode)
    }
    else if (legacyDirection) direction = metrics.indexOf(left) < metrics.indexOf(right) ? legacyDirection : reverse(legacyDirection)
    return { metric_a: key(left), metric_b: key(right), direction }
  }))
}

export function reportTestCount(metrics: MetricRef[], configured: StoredPairDirection[] | null | undefined, lag: CorrelationDefinition["lag"], excludedPairs: ReportMetricPair[] = []) {
  const positive = lag.enabled ? Math.max(0, lag.maximum - Math.max(1, lag.minimum) + 1) : 0
  const excluded = new Set(excludedPairs.map(unorderedReportPairKey))
  return reportPairDirections(metrics, configured, configured == null ? lag.direction === "b_leads_a" ? "b_leads_a" : "a_leads_b" : undefined).filter(pair => !excluded.has(unorderedReportPairKey(pair))).reduce((total, pair) => total + 1 + positive * (pair.direction === "auto" ? 2 : 1), 0)
}
