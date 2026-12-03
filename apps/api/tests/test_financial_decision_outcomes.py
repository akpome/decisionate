from datetime import date, datetime, time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import pandas as pd
from fastapi import HTTPException

from app.modules.correlation.service import encode
from app.modules.decisions import financial_outcomes as review
from app.modules.decisions.metric_scope import decision_metric_options
from app.modules.performance.growth_schemas import references
from tests.test_growth_analysis import separate_cash_definition, separate_payments
from tests.test_performance_analysis import pooled_definition, pooled_frames


def decision_for(definition, start, end, *, cash_confirmed=False):
    metrics = [{"dataset_id": ref.dataset_id, "metric_column": ref.metric_key, "label": ref.metric_key,
                "file_name": f"source-{ref.dataset_id}.csv"} for ref in references(definition)]
    return SimpleNamespace(planned_start_date=start, review_date=datetime.combine(end, time.min), status="planned",
        metric_review_json=None, dataset_id=metrics[0]["dataset_id"], outcome_dataset_id=metrics[0]["dataset_id"],
        evidence_metrics=metrics, evidence_dataset_ids=list({item["dataset_id"] for item in metrics}),
        metric_column=review.PREFIX + "0", clerk_user_id="owner", workspace_id="workspace",
        recommendation_context=encode({"evidence_kind": "performance", "definition": definition.model_dump(mode="json"),
                                       "cash_actual_confirmed": cash_confirmed}))


class FinancialDecisionOutcomeTests(unittest.TestCase):
    def run_measure(self, decision, data):
        datasets = {}
        for identity, (dataset, frame) in data.items():
            datasets[identity] = SimpleNamespace(**(vars(dataset) | {"workspace_id": "workspace", "row_count": len(frame), "column_count": len(frame.columns)}))
        with patch.object(review, "authorize_datasets", return_value=datasets) as authorize, \
                patch.object(review, "load_dataframe_from_dataset", side_effect=lambda ds, **_: data[ds.id][1]), \
                patch.object(review, "prepare_report_source", side_effect=lambda ds, frame: (ds, frame)), \
                patch.object(review, "datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime.fromisoformat("2027-02-01T09:00:00+00:00")
            review.measure(None, decision, "owner", "workspace")
        self.assertEqual(set(authorize.call_args.args[-1]), set(data))

    def test_amounts_are_recomputed_from_every_source_for_the_two_windows(self):
        data = pooled_frames()
        for identity, (dataset, frame) in data.items():
            after = frame.assign(date=frame["date"] + pd.Timedelta(days=3), revenue=frame["revenue"] * 2)
            data[identity] = dataset, pd.concat([frame, after], ignore_index=True)
        for kind, original, changed in (("return", 6, 12), ("profit", 1000, 2200)):
            decision = decision_for(pooled_definition(kind=kind), date(2025, 1, 4), date(2025, 1, 7))
            self.run_measure(decision, data)
            self.assertEqual((decision.outcome_baseline_value, decision.outcome_measured_value), (original, changed))
        data[4] = data[4][0], data[4][1].iloc[:-1]
        with self.assertRaisesRegex(ValueError, "missing 1 daily"):
            self.run_measure(decision, data)

    def test_cash_uses_confirmed_actuals_preserves_filters_and_ignores_the_scenario(self):
        definition = separate_cash_definition(opening_balance=1_000, collection_delay_days=7, income_change_percent=-50)
        start, end = date(2027, 1, 8), date(2027, 1, 15)
        decision = decision_for(definition, start, end)
        with self.assertRaisesRegex(HTTPException, "completed payments"):
            review.measure(None, decision, "owner", "workspace")
        decision = decision_for(definition, start, end, cash_confirmed=True)
        self.run_measure(decision, separate_payments())
        self.assertEqual((decision.outcome_baseline_value, decision.outcome_measured_value), (-100, 450))

    def test_options_follow_original_evidence_without_any_dataset_metric_settings(self):
        decision = decision_for(pooled_definition(), date(2025, 1, 4), date(2025, 1, 7))
        dataset = lambda identity: SimpleNamespace(id=identity, file_name=f"source-{identity}.csv", source_config="{}")
        load = Mock()
        self.assertEqual([item["metric_column"] for item in decision_metric_options(decision, dataset, load)],
                         ["revenue", "revenue", "ad_spend", "ad_spend", review.PREFIX + "0"])
        decision.evidence_dataset_ids.remove(4)
        self.assertEqual([item["metric_column"] for item in decision_metric_options(decision, dataset, load)],
                         ["revenue", "revenue", "ad_spend"])
        load.assert_not_called()

    def test_monthly_reviews_compare_full_months_and_do_not_read_early(self):
        definition = pooled_definition()
        selected = references(definition)
        selected[0].records = "monthly"
        before, after = review.review_windows(date(2025, 2, 1), date(2025, 3, 1), selected)
        self.assertEqual([str(before.start), str(before.end), str(after.start), str(after.end)],
                         ["2025-01-01", "2025-01-31", "2025-02-01", "2025-02-28"])
        decision = decision_for(definition, date(2099, 2, 1), date(2099, 3, 1))
        with patch.object(review, "authorize_datasets") as load, self.assertRaisesRegex(ValueError, "after the review date"):
            review.measure(None, decision, "owner", "workspace")
        load.assert_not_called()

    def test_automatic_review_waits_until_due_and_will_retry_missing_records(self):
        decision = decision_for(pooled_definition(), date(2025, 1, 4), date(2025, 1, 7))
        review.set_schedule(decision)
        with patch.object(review, "measure", side_effect=ValueError("Missing daily totals")) as measure:
            review.refresh(None, decision)
            measure.assert_called_once_with(None, decision, "owner", "workspace")
            review.refresh(None, decision)
            self.assertEqual(measure.call_count, 1)
            decision.next_metric_check = datetime(2025, 1, 8)
            decision.status = "completed"
            review.refresh(None, decision)
            self.assertEqual(measure.call_count, 1)
