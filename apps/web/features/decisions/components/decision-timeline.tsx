import { Calendar } from "lucide-react"
import type { DecisionActivity, DecisionRecord } from "@/lib/api"
import { getDecisionActivityDotClass, getDecisionActivityTitleClass } from "@/lib/decision-activity-style"
import { hasRecordedOutcome } from "@/lib/decision-outcomes"
import { CardHeader, DashboardCard, IconBadge } from "./decision-detail-ui"
import { formatActivityDateTime } from "../lib/decision-detail-dates"

export function DecisionTimeline({
  decision, activities, activitiesLoading, activityLoadError, hasMoreActivities, onRetry, onLoadMore,
}: {
  decision: DecisionRecord
  activities: DecisionActivity[]
  activitiesLoading: boolean
  activityLoadError: string
  hasMoreActivities: boolean
  onRetry: () => void
  onLoadMore: () => void
}) {
  return (
    <DashboardCard>
      <CardHeader
        title="Decision Timeline"
        description="Key events in the lifecycle of this decision."
        icon={
          <IconBadge
            className="bg-gray-100 text-gray-600"
            icon={<Calendar size={22} />}
          />
        }
      />


      {activityLoadError && (
        <div className="mt-4 flex flex-col gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm font-medium text-red-700">
            {activityLoadError}
          </p>

          <button
            type="button"
            onClick={onRetry}
            disabled={activitiesLoading}
            className="w-fit rounded-lg border border-red-200 bg-white px-3 py-1.5 text-sm font-medium text-red-700 transition hover:bg-red-100 disabled:cursor-not-allowed disabled:text-red-300"
          >
            {activitiesLoading
              ? "Retrying..."
              : "Retry Timeline"}
          </button>
        </div>
      )}

      <div className="mt-4 space-y-4 border-l-2 border-gray-200 pl-4 md:max-h-96 md:overflow-y-auto md:pr-2">
        {activitiesLoading && activities.length === 0 ? (
          <p className="text-sm text-gray-500">
            Loading timeline...
          </p>
        ) : activities.length > 0 ? (
          <>
            {activities.map((activity) => (
              <TimelineEvent
                key={activity.id}
                color={getDecisionActivityDotClass(
                  activity.activity_type
                )}
                title={activity.message}
                actor={activity.actor_user_id}
                date={formatActivityDateTime(
                  activity.created_at
                )}
                titleClassName={getDecisionActivityTitleClass(
                  activity.activity_type
                )}
              />
            ))}

            {hasMoreActivities && (
              <button
                type="button"
                onClick={onLoadMore}
                disabled={activitiesLoading}
                className="rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-600 transition hover:border-[var(--decisionate-brand-primary-ring)] hover:text-[var(--decisionate-brand-primary-text)] disabled:cursor-not-allowed disabled:text-gray-300"
              >
                {activitiesLoading
                  ? "Loading timeline..."
                  : "Load more timeline"}
              </button>
            )}
          </>
        ) : (
          <FallbackTimeline
            decision={decision}
          />
        )}
      </div>
    </DashboardCard>
  )
}

function TimelineEvent({
  color,
  title,
  date,
  actor,
  titleClassName = "",
}: {
  color: string
  title: string
  date: string
  actor?: string | null
  titleClassName?: string
}) {
  return (
    <div className="flex items-start gap-3">
      <div
        className={`mt-1 h-3 w-3 rounded-full ${color}`}
      />

      <div>
        <p className={`font-medium ${titleClassName}`}>
          {title}
        </p>

        <p className="text-sm text-gray-500">
          {date}
        </p>

        <p className="text-xs text-gray-400">
          By {actor || "workspace user"}
        </p>
      </div>
    </div>
  )
}

function FallbackTimeline({
  decision,
}: {
  decision: DecisionRecord
}) {
  return (
    <>
      <TimelineEvent
        color="bg-[var(--decisionate-brand-primary)]"
        title="Decision created"
        date={formatActivityDateTime(
          decision.created_at
        )}
      />

      {decision.review_date && (
        <TimelineEvent
          color="bg-amber-500"
          title="Review scheduled"
          date={formatActivityDateTime(
            decision.review_date
          )}
          titleClassName="text-amber-700"
        />
      )}

      {hasRecordedOutcome(decision) && (
        <TimelineEvent
          color="bg-green-500"
          title="Outcome recorded"
          date="—"
          titleClassName="text-green-700"
        />
      )}

      {decision.lessons_learned && (
      <TimelineEvent
          color="bg-[var(--decisionate-brand-accent)]"
          title="Learning captured"
          date="—"
          titleClassName="text-[var(--decisionate-brand-accent-text)]"
        />
      )}
    </>
  )
}
