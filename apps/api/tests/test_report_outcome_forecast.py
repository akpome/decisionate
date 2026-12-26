from datetime import date
from unittest import TestCase

import numpy as np
import pandas as pd

from app.modules.reports.outcome_forecast import assess_inputs, build_input_analysis, forecast_window
from app.modules.reports.revenue_breakdown import is_revenue_total
from app.modules.reports.spending_shift import is_expense_total, spending_shift


class OutcomeForecastTests(TestCase):
    def test_wider_window_must_beat_a_single_delay_on_later_dates(self):
        rng = np.random.default_rng(147)
        frame = pd.DataFrame({"spend": rng.uniform(10, 100, 400)}, index=pd.date_range("2024-01-01", periods=400))
        earlier = frame.spend.shift(1)
        frame["sales"] = 500 + earlier.rolling(2).mean()
        frame.loc[frame.index[-80:], "sales"] = 500 + earlier
        result = assess_inputs(frame, "sales", ["spend"], {"spend": {"expense_total": True}},
                               "daily", 7, 4, 30, revenue_window={"start": "2024-11-01", "end": "2024-11-30"})
        self.assertIn("single delay", result["reason"])
        self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")

    def test_separate_lags_cannot_disguise_duplicate_spending(self):
        rng = np.random.default_rng(555)
        frame = pd.DataFrame({"a": rng.uniform(10, 100, 300)}, index=pd.date_range("2024-01-01", periods=300))
        frame["b"] = frame.a * 2 + rng.normal(0, 1, len(frame))
        frame["sales"] = 200 + frame.a.shift(1) + frame.b.shift(3)
        result = assess_inputs(frame, "sales", ["a", "b"], {k: {"expense_total": True} for k in ("a", "b")},
                               "daily", 7, 4, 30, revenue_window={"start": "2024-08-01", "end": "2024-08-31"})
        self.assertIn("too closely", result["reason"])
        self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")

    def test_distributed_expenses_use_different_windows_with_no_double_counting(self):
        rng = np.random.default_rng(662)
        frame = pd.DataFrame(rng.uniform(10, 100, (420, 2)), columns=["a", "b"],
                             index=pd.date_range("2024-01-01", periods=420))
        exposure = frame.a.shift(1).rolling(3).mean()
        frame["y"] = 500 + 2 * exposure + frame.b.shift(4)
        meta = {key: {"expense_total": True} for key in ("a", "b")}
        window = {"start": "2024-10-01", "end": "2024-10-31"}
        frame.loc["2024-10-10", "a"] = np.nan
        result = assess_inputs(frame, "y", ["a", "b"], meta, "daily", 7, 4, 30, revenue_window=window)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", result)
        a, b = breakdown["expenses"]
        self.assertEqual([(row["lag_start"], row["lag"]) for row in (a, b)], [(1, 3), (4, 4)])
        self.assertEqual(breakdown["matched_periods"], 28)
        matched = frame.a.shift(1).rolling(3).mean().loc["2024-10"]
        self.assertAlmostEqual(a["amount"], 2 * matched.sum())
        self.assertAlmostEqual(breakdown["unallocated"]["amount"], 28 * 500)
        self.assertAlmostEqual(a["adjusted_correlation"], 1.)

    def test_reverse_or_unstable_timing_withholds_expense_advice(self):
        rng = np.random.default_rng(33)
        dates = pd.date_range("2024-01-01", periods=400)
        y = rng.normal(200, 15, 400)
        for amounts, reason in [(np.roll(y, 2), "later spending"),
                                (np.where(np.arange(400) < 160, np.roll(y, -1), 400 - np.roll(y, -1)), "direction")]:
            frame = pd.DataFrame({"spend": amounts, "sales": y}, index=dates)
            result = assess_inputs(frame, "sales", ["spend"], {"spend": {"expense_total": True}},
                                   "daily", 7, 4, 30, revenue_window={"start": "2024-09-01", "end": "2024-09-30"})
            self.assertIn(reason, result["reason"])
            self.assertTrue(result["timing_issue"])
            self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")
            self.assertNotIn("inputs", result)

    def test_full_contributions_use_expense_amounts_at_each_selected_delay(self):
        rng = np.random.default_rng(17)
        dates = pd.date_range("2024-01-01", periods=300)
        frame = pd.DataFrame(rng.integers(20, 100, (300, 2)), columns=["a", "b"], index=dates)
        frame.iloc[1::10, 0] = 0
        frame.iloc[::10, 1] = 0
        frame["y"] = 500 + 2 * frame.a.shift(1) + 3 * frame.b.shift(2) + rng.normal(0, 4, len(frame))
        meta = {key: {"expense_total": True, "dataset_id": key, "metric_key": "spend"} for key in ("a", "b")}
        window = {"start": "2024-09-01", "end": "2024-09-30"}
        result = assess_inputs(frame, "y", ["a", "b"], meta, "daily", 7, 3, 30, revenue_window=window)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["basis"], "modeled_components")
        a, b = breakdown["expenses"]
        self.assertEqual([a["lag"], b["lag"]], [1, 2])
        self.assertNotIn("reference_date", breakdown)
        self.assertAlmostEqual(a["matched_spend"], frame.a.shift(1).loc[window["start"]:window["end"]].sum())
        self.assertAlmostEqual(b["matched_spend"], frame.b.shift(2).loc[window["start"]:window["end"]].sum())
        self.assertAlmostEqual(a["amount"], 2 * a["matched_spend"], delta=100)
        self.assertAlmostEqual(b["amount"], 3 * b["matched_spend"], delta=100)
        allocated, remainder = breakdown["allocated"], breakdown["unallocated"]
        self.assertAlmostEqual(allocated["amount"], a["amount"] + b["amount"])
        self.assertAlmostEqual(allocated["upper"] + remainder["lower"], breakdown["observed"])
        self.assertAlmostEqual(allocated["lower"] + remainder["upper"], breakdown["observed"])
        for item in (a, b, allocated, remainder):
            self.assertLess(item["lower"], item["amount"])
            self.assertGreater(item["upper"], item["amount"])
        self.assertLess(allocated["upper"], a["upper"] + b["upper"])

    def test_a_strong_expense_cannot_mask_an_unstable_second_expense(self):
        rng = np.random.default_rng(77)
        frame = pd.DataFrame(rng.integers(20, 100, (300, 2)), columns=["a", "b"],
                             index=pd.date_range("2024-01-01", periods=300))
        frame["y"] = 500 + 6 * frame.a.shift(1) + frame.b.shift(1)
        frame.loc[frame.index[-30:], "y"] = 560 + 6 * frame.a.shift(1)
        meta = {key: {"expense_total": True, "dataset_id": key, "metric_key": "spend", "currency": "CAD"}
                for key in ("a", "b")}
        result = assess_inputs(frame, "y", ["a", "b"], meta, "daily", 7, 3, 30,
                               revenue_window={"start": "2024-09-01", "end": "2024-09-30"})
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["inputs"][1]["share"], 0)
        self.assertNotIn("scenario", result["inputs"][1])
        self.assertEqual(result["revenue_breakdown"]["status"], "unavailable")
        self.assertEqual(result["spending_shift"]["status"], "unavailable")

    def test_revenue_breakdown_reconciles_recorded_revenue_and_recovers_known_baseline(self):
        rng = np.random.default_rng(71)
        dates = pd.date_range("2025-01-01", periods=300)
        frame = pd.DataFrame({"a": rng.integers(10, 100, len(dates)), "b": rng.integers(10, 80, len(dates))}, index=dates)
        frame.iloc[::11, :] = 0
        frame["y"] = 600 + 2 * frame.a.shift(1) - 3 * frame.b.shift(1)
        meta = {key: {"expense_total": True, "dataset_id": i, "metric_key": "spend"} for i, key in enumerate(("a", "b"), 1)}
        window = {"start": str(dates[-28].date()), "end": str(dates[-1].date())}
        result = assess_inputs(frame, "y", ["a", "b"], meta, "daily", 7, 3, 30, revenue_window=window)
        self.assertEqual(result["status"], "ready", result)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertEqual(breakdown["basis"], "modeled_components")
        self.assertEqual(breakdown["matched_periods"], 28)
        self.assertAlmostEqual(breakdown["observed"], frame.y.iloc[-28:].sum())
        self.assertAlmostEqual(breakdown["baseline"]["amount"], 600 * 28)
        self.assertAlmostEqual(breakdown["unexplained"]["amount"], 0)
        rows = {row["metric_id"]: row for row in breakdown["expenses"]}
        self.assertAlmostEqual(rows["a"]["amount"], 2 * frame.a.shift(1).iloc[-28:].sum())
        self.assertAlmostEqual(rows["b"]["amount"], -3 * frame.b.shift(1).iloc[-28:].sum())
        self.assertAlmostEqual(sum(row["amount"] for row in breakdown["expenses"]) + breakdown["unallocated"]["amount"], breakdown["observed"])
        self.assertAlmostEqual(sum(row["percent"] for row in breakdown["expenses"]) + breakdown["unallocated"]["percent"], 100)

    def test_positive_spend_has_full_contribution_without_zero_spending(self):
        rng = np.random.default_rng(81)
        dates = pd.date_range("2022-01-03", periods=150, freq="W-MON")
        frame = pd.DataFrame({"a": rng.integers(50, 500, len(dates))}, index=dates)
        frame["y"] = 2000 + 3 * frame.a.shift(1)
        meta = {"a": {"expense_total": True, "dataset_id": 1, "metric_key": "spend"}}
        window = {"start": str(dates[-8].date()), "end": str((dates[-1] + pd.Timedelta(days=6)).date())}
        result = assess_inputs(frame, "y", ["a"], meta, "weekly", 4, 3, 30, revenue_window=window)
        self.assertEqual(result["status"], "ready", result)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["basis"], "modeled_components")
        self.assertEqual((breakdown["matched_periods"], breakdown["expected_periods"]), (8, 8))
        self.assertAlmostEqual(breakdown["expenses"][0]["matched_spend"], frame.a.shift(1).iloc[-8:].sum())
        self.assertAlmostEqual(breakdown["expenses"][0]["amount"], 3 * frame.a.shift(1).iloc[-8:].sum())
        self.assertAlmostEqual(breakdown["baseline"]["amount"], 8 * 2000)
        self.assertAlmostEqual(breakdown["unallocated"]["amount"], breakdown["baseline"]["amount"])
        # An incomplete earlier week must not be silently counted as zero.
        frame.loc[dates[-8], "a"] = np.nan
        result = assess_inputs(frame, "y", ["a"], meta, "weekly", 4, 3, 30, revenue_window=window)
        self.assertEqual(result["revenue_breakdown"]["matched_periods"], 7)
        # A solitary zero-spending observation does not change the definition.
        frame.loc[dates[20], "a"] = 0
        frame["y"] = 2000 + 3 * frame.a.shift(1)
        result = assess_inputs(frame, "y", ["a"], meta, "weekly", 4, 3, 30, revenue_window=window)
        self.assertEqual(result["revenue_breakdown"]["basis"], "modeled_components")

    def test_non_expense_predictors_and_unexplained_difference_remain_unallocated(self):
        rng = np.random.default_rng(42)
        dates = pd.date_range("2024-01-01", periods=300)
        frame = pd.DataFrame({"spend": rng.integers(100, 500, len(dates)),
                              "visits": rng.integers(50, 200, len(dates))}, index=dates)
        frame["sales"] = 500 + 3 * frame.spend.shift(1) + 2 * frame.visits.shift(2) + rng.normal(0, 5, len(dates))
        meta = {"spend": {"expense_total": True, "dataset_id": 1, "metric_key": "spend"},
                "visits": {"expense_total": False, "dataset_id": 2, "metric_key": "visits"}}
        window = {"start": str(dates[-28].date()), "end": str(dates[-1].date())}
        result = assess_inputs(frame, "sales", ["spend", "visits"], meta, "daily", 7, 3, 30, revenue_window=window)
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        entry, = breakdown["expenses"]
        self.assertEqual(entry["metric_id"], "spend")
        self.assertAlmostEqual(entry["amount"], 3 * frame.spend.shift(1).iloc[-28:].sum(), delta=100)
        self.assertAlmostEqual(breakdown["baseline"]["amount"], 500 * 28 + 2 * frame.visits.shift(2).iloc[-28:].sum(), delta=100)
        self.assertAlmostEqual(breakdown["unallocated"]["amount"], breakdown["baseline"]["amount"] + breakdown["unexplained"]["amount"])
        self.assertAlmostEqual(entry["amount"] + breakdown["unallocated"]["amount"], breakdown["observed"])

    def test_signed_other_model_terms_reconcile_without_inventing_positive_shares(self):
        rng = np.random.default_rng(19)
        dates = pd.date_range("2024-01-01", periods=300)
        frame = pd.DataFrame({"spend": rng.integers(100, 500, len(dates))}, index=dates)
        frame["sales"] = -50 + 3 * frame.spend.shift(1)
        result = assess_inputs(frame, "sales", ["spend"], {"spend": {"expense_total": True}},
                               "daily", 7, 3, 30, revenue_window={"start": str(dates[-28].date()), "end": str(dates[-1].date())})
        breakdown = result["revenue_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertAlmostEqual(breakdown["unallocated"]["amount"], -50 * 28)
        self.assertGreater(breakdown["expenses"][0]["percent"], 100)
        self.assertAlmostEqual(breakdown["expenses"][0]["percent"] + breakdown["unallocated"]["percent"], 100)

    def test_revenue_breakdown_only_for_recorded_additive_revenue(self):
        metric = {"metric_key": "net_sales", "aggregation": "sum", "unit": "currency"}
        self.assertTrue(is_revenue_total(metric))
        for updates in ({"metric_key": "profit"}, {"metric_key": "forecast_revenue"}, {"aggregation": "avg"}, {"currency_unresolved": True}):
            self.assertFalse(is_revenue_total({**metric, **updates}))

    def test_only_additive_spending_in_major_currency_units_is_eligible(self):
        def metric(key, agg="sum"):
            return {"metric_key": key, "aggregation": agg, "unit": "currency"}
        for key in ["cost", "spend", "workshop_spend", "onsite_expenses"]:
            self.assertTrue(is_expense_total(metric(key)))
        for key in ["net_sales", "unit_cost", "cost_per_click", "cost_micros", "forecast_spend"]:
            self.assertFalse(is_expense_total(metric(key)), key)
        self.assertFalse(is_expense_total(metric("spend", "avg")))
        self.assertTrue(is_expense_total(metric("cost", "policy"), {"descriptors": {"cost": {"aggregation": "SUM"}}}))

    def test_shift_uses_own_percentage_base_and_can_withhold_an_unsafe_transfer(self):
        keys = ["a", "b", "c"]
        meta = {k: {"expense_total": k != "c", "currency": "CAD", "dataset_id": k, "metric_key": "spend"} for k in keys}
        frame = pd.DataFrame({"a": [0, 220, 200, 200], "b": [0, 400, 100, 100], "c": [1, 3, 2, 2]})
        def check(slopes=((1, 3, 10),) * 3, gains=(1, 2, 20), covariance=None):
            return spending_shift(keys, meta, frame, frame, 2, gains, slopes, dict(a=1, b=3, c=1),
                                  np.zeros((3, 3)) if covariance is None else covariance)
        shift = check()
        self.assertEqual((shift["amount"], shift["decrease"]["percent"], shift["increase"]["percent"]), (5, 2.5, 5.))
        self.assertEqual((shift["decrease"]["after"], shift["increase"]["after"], shift["outcome_change"]), (195, 105, 10))
        self.assertEqual(check(gains=(2, 1, 20))["status"], "unavailable")
        self.assertEqual(check(slopes=((3, 1, 10), (1, 3, 10), (1, 3, 10)))["status"], "unavailable")
        self.assertEqual(check(covariance=np.eye(3)*10)["status"], "unavailable")
        meta["b"]["currency"] = "USD"
        self.assertEqual(check()["status"], "unavailable")
        meta["b"]["currency"] = None
        self.assertEqual(check()["status"], "unavailable")
        meta["b"]["currency"] = "CAD"
        frame["b"] = [10, 100, 100, 100]
        self.assertEqual(check()["status"], "unavailable")  # no historical room to increase
        meta["b"]["expense_total"] = False
        self.assertIsNone(check())

    def test_regression_withholds_shares_for_indistinguishable_inputs_or_failed_later_validation(self):
        rng = np.random.default_rng(3401)
        periods = pd.date_range("2024-01-01", periods=400)
        frame = pd.DataFrame({"a": rng.normal(50, 9, len(periods)), "b": rng.normal(120, 10, len(periods))}, index=periods)
        frame["y"] = 2 * frame.a.shift(1) + 3 * frame.b.shift(2)
        collinear = frame.assign(b=2 * frame.a, y=frame.a.shift(1))
        noisy_later = frame.copy()
        noisy_later.loc[periods[-100:], "y"] = -frame.y.iloc[-100:]
        missing_later = frame.copy()
        missing_later.loc[periods[-100:], "a"] = np.nan
        for data in (collinear, noisy_later, missing_later):
            result = assess_inputs(data, "y", ["a", "b"], {}, "daily", 7, 3, 30)
            self.assertEqual(result["status"], "insufficient")
            self.assertNotIn("inputs", result)


    def test_input_analysis_excludes_current_day_and_rejects_gap_in_recent_history(self):
        today = date(2026, 12, 15)
        daily = forecast_window("2026-12-31", "daily", today)
        self.assertEqual(daily["end"], "2026-12-14")
        self.assertEqual(forecast_window("2026-12-31", "weekly", today)["end"], "2026-12-13")
        periods = pd.date_range("2026-10-01", daily["end"])
        series = {"1:orders": pd.DataFrame({"period": periods, "value": np.arange(len(periods), dtype=float)})}
        args = ("1:orders", [], {}, {"grain": "daily"}, daily)
        self.assertEqual(build_input_analysis(series, *args)["status"], "ready")
        series["1:orders"].loc[series["1:orders"].period == "2026-12-06", "value"] = np.nan
        result = build_input_analysis(series, *args)
        self.assertEqual(result["status"], "unavailable")
        self.assertIn("28 consecutive", result["reason"])
