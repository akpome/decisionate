# Maintaining shared workflows

Use these boundaries when changing a workflow that appears in more than one place. Share the rule when the behavior must match; keep authorization, data loading and user-facing wording with the caller when those differ.

## Dashboard charts and KPI targets

- The workspace and shared dashboards both use `apps/web/features/dashboard/lib/period-rows.ts`. Modify calendar grouping and range filtering there. Each page passes its own date reader: their fallback behavior for records without a usable date is not interchangeable.
- Dates selected in the UI include the entire end day. Internally, the upper bound is the next local midnight, not a fixed number of milliseconds. A weekly bucket starts on Monday. Keep the resolved date on each row so filtering and grouping cannot disagree about it.
- A chart row may represent one observation or an already summarized group. Merge the underlying aggregation states before calculating an average or count. Averaging displayed averages would silently give differently sized groups equal weight.
- The target gauge in `apps/web/features/dashboard/components/target-gauge.tsx` draws the result. Each page still decides whether the recipient should see the gauge, which target applies, and how to describe its status. Sharing a renderer does not grant editing access.

## Saved decisions

Overview and Outcome have independent Save buttons. Their field mappings live in `apps/web/features/decisions/lib/decision-section-fields.ts`; the draft/baseline rules live in `use-decision-section.ts` beside it.

1. Map API values to form fields consistently on load and after save. For example, an absent field should not become a change merely because the form represents it as an empty string.
2. Edit the local draft. Compare it with that section's saved values to construct the patch. Leave untouched fields out of the request.
3. After a successful save, accept the returned record for **that section only**. A full-record response is not permission to reset another open editor. Keep field mappers stable so a keystroke does not become a reason to reload the decision.

The browser regression `apps/web/tests/browser/decision-details.test.mjs` exercises the distinction: it edits Outcome, saves Overview, then reloads and checks which edits actually persisted.

## Share links and saved analysis lists

- `apps/api/app/modules/datasets/services/dashboard_sharing.py` owns link lookup, creation, legacy handling and response construction. The private router must authorize the workspace before calling it. Public dashboard reads must verify the presented token and scope: a matching database row alone does not authorize access.
- Status payloads report whether a link is enabled; they do not return bearer tokens. Keep per-recipient links independently revocable. The legacy dataset token only applies to the default dashboard.
- For performance comparisons and budget plans, start with a workspace-scoped query in deterministic order, then use `apps/api/app/modules/reports/history.py` to page it. Recheck access to the saved definition's source datasets before exposing even the record's title. Reuse the loaded record rather than retrieving it again by ID.
- A page may contain fewer than 25 visible records, or none. Use the returned next offset rather than inferring the end from the visible count. Offsets count database rows examined, including those the caller can no longer see.

## Background workers

Analysis and import jobs run in their own process groups. Both supervisors use `stop_and_reap_child` in `apps/api/app/infrastructure/analysis_resources.py` when a job exits, exceeds its budget, or is interrupted. Keep this paired with `start_new_session=True` at launch. Cleanup must run even if the child finishes just before it is signaled.

Keep retry decisions in the individual supervisors: an import may already have written data, and an email delivery may have reached its recipient. Ending a process safely does not make every job safe to repeat.

## Verifying changes

- In `apps/web`, run `npm test`, `npm run lint`, `npx tsc --noEmit` and `npm run build`. Use `npm run test:browser` for edits to loading, form state or rendering; an isolated state test does not exercise focus changes or independent Save buttons.
- In `apps/api`, run the dataset sharing and saved history tests against a **test** database. Exercise both an authorized record and one whose source is no longer accessible; checking only successful reads can hide a scope regression.
- For reviewed guidance, update the source references in `docs/knowledge-base/manifest.json` when moving a rule. Follow the [knowledge repository instructions](knowledge-base/README.md) to regenerate and validate the published guidance.
