import { HeartPulse } from "lucide-react"
import type { DecisionRecord } from "@/lib/api"
import {
  archivedDecisionHealthLabel,
  cancelledDecisionHealthLabel,
  getDecisionHealth,
  healthyDecisionHealthLabel,
  inProgressDecisionHealthLabel,
  needsReviewDecisionHealthLabel,
  type DecisionHealthLabel,
} from "@/lib/decision-health"
import { hasAddedNotes, hasCapturedLearning, hasPendingOutcome, hasRecordedOutcome } from "@/lib/decision-outcomes"
import { formatDecisionLabel } from "@/lib/decision-options"
import { CardHeader, IconBadge } from "./decision-detail-ui"
import { formatDecisionDate } from "../lib/decision-detail-dates"

export function DecisionReviewChecklist({ decision, reviewOverdue }: { decision: DecisionRecord; reviewOverdue: boolean }) {
  const outcomeRecorded = hasRecordedOutcome(decision)
  const outcomePending = hasPendingOutcome(decision)
  const healthStatusLabel = getDecisionHealth(decision)
  const learningCaptured = hasCapturedLearning(decision)
  const notesAdded = hasAddedNotes(decision)
  const archived = healthStatusLabel === archivedDecisionHealthLabel
  const healthItems = [outcomeRecorded, learningCaptured, Boolean(decision.review_date), notesAdded]
  const completedHealthItems = healthItems.filter(Boolean).length
  const healthScore = Math.round((completedHealthItems / healthItems.length) * 100)

  return (
    <details className="rounded-lg border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-medium">Review checklist</summary>
      <CardHeader
        title="Review progress"
        description="What has been recorded for this decision."
        icon={
          <IconBadge
            className={getHealthIconClass(
              healthStatusLabel
            )}
            icon={<HeartPulse size={22} />}
          />
        }
      />

      <div className="mt-4">
        <p className="text-3xl font-bold">
          {getHealthScoreDisplay(
            healthStatusLabel,
            healthScore
          )}
        </p>

        <div className="mt-1 flex items-center gap-2">
          <p className="text-sm text-gray-500">
            {getHealthRequirementDisplay(
              healthStatusLabel,
              completedHealthItems,
              healthItems.length
            )}
          </p>

          <HealthLevelBadge
            statusLabel={healthStatusLabel}
          />
        </div>

        <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
          <div
            className={`h-full rounded-full ${getHealthProgressClass(
              healthStatusLabel,
              healthScore
            )}`}
            style={{
              width: `${healthScore}%`,
            }}
          />
        </div>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-5">
        <HealthItem
          title="Outcome"
          complete={outcomeRecorded}
          muted={archived}
          value={
            decision.outcome_status
              ? formatDecisionLabel(decision.outcome_status)
              : outcomeRecorded
                ? "Actual Recorded"
                : outcomePending
                  ? "Outcome Pending"
              : "Not Recorded"
          }
        />

        <HealthItem
          title="Learning"
          complete={learningCaptured}
          muted={archived}
          value={learningCaptured ? "Captured" : "Not Captured"}
        />

        <HealthItem
          title="Review"
          complete={Boolean(decision.review_date)}
          muted={archived}
          value={
            decision.review_date
              ? reviewOverdue
                ? `Overdue: ${formatDecisionDate(decision.review_date)}`
                : formatDecisionDate(decision.review_date)
              : "Not Scheduled"
          }
        />

        <HealthItem
          title="Notes"
          complete={notesAdded}
          muted={archived}
          value={notesAdded ? "Added" : "Not Added"}
        />

        <HealthItem
          title="Your confidence in the decision"
          description="Optional personal rating, not a calculated confidence level."
          complete={Boolean(decision.confidence_score)}
          muted={archived}
          optional
          value={formatDecisionLabel(
            decision.confidence_score
          )}
        />
      </div>
    </details>
  )
}

function HealthItem({
  title,
  description,
  value,
  complete,
  muted = false,
  optional = false,
}: {
  title: string
  description?: string
  value: string
  complete: boolean
  muted?: boolean
  optional?: boolean
}) {
  return (
    <div
      className={`rounded-xl border px-4 py-3 ${getHealthItemClass(
        complete,
        muted,
        optional
      )}`}
    >
      <p className="text-sm text-gray-500">
        {title}
      </p>

      <p className="mt-1 text-sm font-semibold">
        {value}
      </p>
      {description && <p className="mt-1 text-xs leading-5 text-gray-500">{description}</p>}
    </div>
  )
}

function getHealthItemClass(
  complete: boolean,
  muted: boolean,
  optional: boolean
) {
  if (muted || optional) {
    if (optional && complete && !muted) {
      return "border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)]"
    }

    return "border-gray-200 bg-gray-50"
  }

  return complete
    ? "border-green-200 bg-green-50"
    : "border-amber-200 bg-amber-50"
}

function HealthLevelBadge({
  statusLabel,
}: {
  statusLabel: DecisionHealthLabel
}) {
  return (
    <span
      className={`rounded-full border px-2 py-1 text-xs font-medium ${getHealthBadgeClass(
        statusLabel
      )}`}
    >
      {statusLabel}
    </span>
  )
}

function getHealthIconClass(
  statusLabel: DecisionHealthLabel
) {
  if (statusLabel === archivedDecisionHealthLabel) {
    return "bg-gray-100 text-gray-600"
  }

  if (statusLabel === healthyDecisionHealthLabel) {
    return "bg-green-50 text-green-600"
  }

  if (statusLabel === inProgressDecisionHealthLabel) {
    return "bg-[var(--decisionate-brand-primary-soft)] text-[var(--decisionate-brand-primary-text)]"
  }

  if (statusLabel === cancelledDecisionHealthLabel) {
    return "bg-red-50 text-red-600"
  }

  if (statusLabel === needsReviewDecisionHealthLabel) {
    return "bg-amber-50 text-amber-600"
  }

  return "bg-gray-50 text-gray-600"
}

function getHealthBadgeClass(
  statusLabel: DecisionHealthLabel
) {
  if (statusLabel === archivedDecisionHealthLabel) {
    return "border-gray-200 bg-gray-50 text-gray-600"
  }

  if (statusLabel === healthyDecisionHealthLabel) {
    return "border-green-200 bg-green-50 text-green-700"
  }

  if (statusLabel === needsReviewDecisionHealthLabel) {
    return "border-amber-200 bg-amber-50 text-amber-700"
  }

  if (statusLabel === inProgressDecisionHealthLabel) {
    return "border-[var(--decisionate-brand-primary-ring)] bg-[var(--decisionate-brand-primary-soft)] text-[var(--decisionate-brand-primary-text)]"
  }

  if (statusLabel === cancelledDecisionHealthLabel) {
    return "border-red-200 bg-red-50 text-red-700"
  }

  return "border-gray-200 bg-gray-50 text-gray-700"
}

function getHealthProgressClass(
  statusLabel: DecisionHealthLabel,
  score: number
) {
  if (statusLabel === archivedDecisionHealthLabel) {
    return "bg-gray-400"
  }

  return score === 100
    ? "bg-green-500"
    : "bg-amber-500"
}

function getHealthScoreDisplay(
  statusLabel: DecisionHealthLabel,
  score: number
) {
  return statusLabel === archivedDecisionHealthLabel
    ? "Archived Record"
    : `${score}% Complete`
}

function getHealthRequirementDisplay(
  statusLabel: DecisionHealthLabel,
  completedItems: number,
  totalItems: number
) {
  return statusLabel === archivedDecisionHealthLabel
    ? "Historical decision record"
    : `${completedItems} of ${totalItems} requirements completed`
}
