"""Exercise the complete report calculation, not just the wording helper."""

import random
import unittest
from datetime import date
from unittest.mock import patch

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
        args = definition(relationship_roles={"outcome": self.outcome, "inputs": [self.source]},
                          lag={"enabled": True, "maximum": 4}, include_anomalies=False, **options)
        return build_report(self.frames, args, history_anchor=date(2026, 3, 30))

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
        report["source_quality"][0]["warnings"].append("Import failed.")
        actions = build_intelligence(report)["recommendations"]
        self.assertIn("Import failed", actions[0]["action"])
        self.assertNotIn("Test a", str(actions))
