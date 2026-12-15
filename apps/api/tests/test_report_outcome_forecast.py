from datetime import date
from unittest import TestCase

import numpy as np
import pandas as pd

from app.modules.reports.outcome_forecast import assess_inputs, build_outcome_forecast, forecast_window


class OutcomeForecastTests(TestCase):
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


    def test_forecast_excludes_current_day_and_rejects_gap_in_recent_history(self):
        today = date(2026, 12, 15)
        daily = forecast_window("2026-12-31", "daily", today)
        self.assertEqual(daily["end"], "2026-12-14")
        self.assertEqual(forecast_window("2026-12-31", "weekly", today)["end"], "2026-12-13")
        periods = pd.date_range("2026-10-01", daily["end"])
        series = {"1:orders": pd.DataFrame({"period": periods, "value": np.arange(len(periods), dtype=float)})}
        args = ("1:orders", [], {}, {"grain": "daily"}, daily)
        self.assertEqual(build_outcome_forecast(series, *args)["status"], "ready")
        series["1:orders"].loc[series["1:orders"].period == "2026-12-06", "value"] = np.nan
        result = build_outcome_forecast(series, *args)
        self.assertEqual(result["status"], "unavailable")
        self.assertIn("28 consecutive", result["reason"])
