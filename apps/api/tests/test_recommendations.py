"""Exercise the complete report calculation, not just the wording helper."""

import random
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pandas as pd

from app.modules.reports.intelligence import build_intelligence
from app.modules.reports.service import build_report
from tests.test_business_reports import FLAGS, definition, fixture


class RecommendationTests(unittest.TestCase):
    def setUp(self):
        flags = patch.dict("os.environ", FLAGS)
        flags.start()
        self.addCleanup(flags.stop)
        rng = random.Random(13)
        self.frames = fixture()
        self.spend = [rng.randrange(60, 141) for _ in range(90)]
        self.spend[81:88] = [100] * 7
        self.frames[1][1]["spend"] = self.spend
        self.frames[2][1]["net_sales"] = [400, 390] + [4 * v for v in self.spend[:-2]]
        self.outcome = {"dataset_id": 2, "metric_key": "net_sales"}
        self.source = {"dataset_id": 1, "metric_key": "spend"}

    def report(self, **options):
        args = definition(**{"relationship_roles": {"outcome": self.outcome, "inputs": [self.source]},
                            "lag": {"enabled": True, "maximum": 4}, "include_anomalies": False, **options})
        return build_report(self.frames, args, history_anchor=date(2026, 3, 30))

    def with_flags(self, metric, *dates):
        # Inject known flags at the anomaly engine boundary. The live relationship,
        # forecast, validation and recommendation still run on the original data.
        anomaly = {"metrics": [{"metric_id": metric, "grain": "daily", "anomalies": [{"period": day} for day in dates]}]}
        with patch("app.modules.reports.service.report_anomalies", return_value=anomaly):
            return self.report(include_anomalies=True, date_range={"start": "2026-01-01", "end": "2026-03-29"})

    def test_bounded_trial_requires_repeated_timing_and_observed_spend(self):
        report = self.report()
        action = report["recommendations"][0]
        self.assertIn("Test a 10% increase", action)
        self.assertIn("CAD 100.00 to CAD 110.00 per day", action)
        self.assertIn("Allow 2 days", action)
        self.assertNotIn("more sales", action)
        self.frames[1][1].loc[81:87, "spend"] = 140
        self.assertNotIn("Test a", str(self.report()["action_plan"]))

    def test_weak_or_inverse_pattern_is_not_a_reason_to_cut(self):
        rng = random.Random(239)
        for sales in ([rng.random() for _ in self.spend], [1000, 900] + [1000 - v for v in self.spend[:-2]]):
            self.frames[2][1]["net_sales"] = sales
            action = self.report()["recommendations"][0]
            self.assertIn("Do not raise or cut", action)
            self.assertNotIn("Test a", action)

    def test_naming_all_anomalies_and_retesting_a_stable_lead_are_independent(self):
        report = self.with_flags("2:net_sales", "2026-01-20", "2026-03-01")
        action = report["action_plan"]["2:net_sales"]
        self.assertIn("Check all 2 unusual days", action)
        self.assertIn("Test a 10% increase", action)
        self.assertIn("Allow 2 days", action)
        self.assertIn("passed the checks without the flagged periods", action)
        self.assertNotIn("2026-01-20", action)
        self.assertEqual(report["metrics"][1]["observations"], 88)

    def test_flagged_recent_spend_is_not_used_as_a_test_baseline(self):
        report = self.with_flags("1:spend", "2026-03-27")
        actions = str(report["action_plan"])
        self.assertIn("Verify unusual recent spending", actions)
        self.assertNotIn("Test a", actions)

    def test_a_relationship_driven_by_flagged_spikes_is_not_a_spending_test(self):
        rng = random.Random(80)
        self.frames[2][1]["net_sales"] = [rng.randrange(290, 510) for _ in self.spend]
        flags = []
        for offset in (16, 60):
            self.frames[1][1].loc[offset, "spend"] = 10_000
            self.frames[2][1].loc[offset + 2, "net_sales"] = 40_000
            flags.append(str(self.frames[2][1].loc[offset + 2, "date"].date()))
        self.assertIn("Test a 10% increase", self.report()["recommendations"][0])
        report = self.with_flags("2:net_sales", *flags)
        action = report["action_plan"]["2:net_sales"]
        self.assertIn("did not have enough support when flagged periods were left out", action)
        self.assertNotIn("Test a", action)

    def test_same_budget_test_must_still_qualify_after_exclusions(self):
        rng = np.random.default_rng(167)
        dates = pd.date_range(end="2026-03-29", periods=300)
        a, b = rng.uniform(70, 130, size=(2, len(dates)))
        sales = 2 * pd.Series(a).shift(1) + 6 * pd.Series(b).shift(2) + rng.uniform(0, 2, size=len(dates))
        self.frames[3] = SimpleNamespace(id=3, source_type="csv", file_name="Second expense.csv",
                                        source_config='{"selected_metric_columns":["spend"]}'), None
        for identity, key, values in ((1, "spend", a), (2, "net_sales", sales.fillna(800)), (3, "spend", b)):
            self.frames[identity] = self.frames[identity][0], pd.DataFrame({"date": dates, key: values, "currency": "CAD"})
        flags = {"metrics": [{"metric_id": "2:net_sales", "grain": "daily", "anomalies": [{"period": "2026-02-05"}]}]}
        options = dict(include_anomalies=True, date_range={"start": str(dates[0].date()), "end": "2026-03-29"},
                       metrics=[dict(dataset_id=i, metric_key=key, date_column="date", aggregation="sum")
                                for i, key in ((1, "spend"), (2, "net_sales"), (3, "spend"))],
                       relationship_roles={"outcome": self.outcome, "inputs": [self.source, {"dataset_id": 3, "metric_key": "spend"}]})
        with patch("app.modules.reports.service.report_anomalies", return_value=flags):
            action = self.report(**options)["action_plan"]["2:net_sales"]
            self.assertIn("Same-budget spending test", action)
            self.assertIn("passed the checks without the flagged periods", action)
            flags["metrics"][0]["anomalies"][0]["period"] = "2026-03-29"
            action = self.report(**options)["action_plan"]["2:net_sales"]
            self.assertNotIn("Same-budget spending test", action)
            self.assertIn("did not have enough support when flagged periods were left out", action)

    def test_two_spikes_are_not_spending_headroom_and_five_percent_can_qualify(self):
        for supported, expected in [(2, "does not support"), (3, "Test a 5% increase")]:
            history = self.spend[:60] + [104] * (21 - supported) + [108] * supported + [100] * 9
            self.frames[1][1]["spend"] = history
            self.frames[2][1]["net_sales"] = [300, 310] + [4 * v for v in history[:-2]]
            action = self.report()["recommendations"][0]
            self.assertIn(expected, action)
            self.assertNotIn("Test a 10%", action)

    def test_missing_currency_or_met_outcome_does_not_authorize_spending(self):
        target = {**self.outcome, "direction": "at_least", "value": 100}
        action = self.report(metric_targets=[target])["recommendations"][0]
        self.assertIn("met its target", action)
        del self.frames[1][1]["currency"]
        self.assertNotIn("Test a", str(self.report()["recommendations"]))

    def test_gaps_excluded_findings_and_spending_limits_override_tests(self):
        self.assertNotIn("Test a", str(self.report(included_findings=[])["recommendations"]))
        target = {**self.source, "direction": "at_most", "value": 500}
        limited = self.report(metric_targets=[target])
        self.assertIn("limit of CAD 500.00", str(limited["recommendations"]))
        self.assertNotIn("Test a", str(limited["recommendations"]))
        self.frames[1][1].loc[83, "spend"] = None
        self.assertIn("6 of 7", self.report()["recommendations"][0])
        self.frames[1][1]["spend"] = self.spend
        self.frames[1][1].loc[50, "spend"] = None
        self.assertNotIn("Test a", str(self.report()["recommendations"]))

    def test_weekly_action_uses_completed_weeks_and_respects_connector_health(self):
        rng = random.Random(4)
        values = [rng.randrange(60, 141) for _ in range(100)]
        values[-8:-4] = [120, 110, 85, 125]
        values[-4:] = [100] * 4
        for key, index, series in [("spend", 1, values), ("net_sales", 2, [240] + [3 * v for v in values[:-1]])]:
            self.frames[index] = self.frames[index][0], pd.DataFrame({
                "date": pd.date_range(end="2026-03-29", periods=700), "currency": "CAD",
                key: [v / 7 for v in series for _ in range(7)]})
        args = definition(grain="weekly", relationship_roles={"outcome": self.outcome, "inputs": [self.source]},
                          lag={"enabled": True, "maximum": 3}, include_anomalies=False)
        report = build_report(self.frames, args, history_anchor=date(2026, 3, 30), weekly_intelligence=True,
                              summary_grain="daily", relationship_history_end="2026-03-22")
        action = build_intelligence(report)["recommendations"][0]["action"]
        self.assertIn("Test a 10% increase", action)
        self.assertIn("Allow 1 week", action)
        anomaly = {"metrics": [{"metric_id": "2:net_sales", "grain": "daily", "anomalies": [{"period": "2026-03-25"}]}]}
        with patch("app.modules.reports.service.report_anomalies", return_value=anomaly):
            flagged = build_report(self.frames, {**args, "include_anomalies": True}, history_anchor=date(2026, 3, 30),
                                   weekly_intelligence=True, summary_grain="daily", relationship_history_end="2026-03-22")
        self.assertIn("Test a 10% increase", flagged["action_plan"]["2:net_sales"])
        self.assertIn("outside the history used to check timing", flagged["action_plan"]["2:net_sales"])
        report["source_quality"][0]["warnings"].append("Import failed.")
        actions = build_intelligence(report)["recommendations"]
        self.assertIn("Import failed", actions[0]["action"])
        self.assertNotIn("Test a", str(actions))
