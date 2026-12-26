from datetime import date, datetime, timezone
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.database import Base
from app.db.models import Dataset, IngestionWorkerHeartbeat, utc_now
from app.modules.budget_planner.engine import allocate_cents, exposure, plan_matrix
from app.modules.budget_planner.models import BudgetPlan
from app.modules.budget_planner.schemas import BudgetDefinition
from app.modules.budget_planner.service import build_plan, planning_date_window, validate_dates
from app.modules.budget_planner import router
from app.modules.correlation.service import encode
from app.modules.reports.models import ReportAnalysisJob

TODAY = date(2026, 10, 31)


def definition(**changes):
    fields = dict(name="Channel test", outcome=dict(dataset_id=1, metric_key="revenue", date_column="date", data_grain="weekly"),
        options=[dict(dataset_id=i, metric_key="spend", date_column="date", name=f"Option {i}", data_grain="weekly") for i in (2, 3)],
        budget=8000, currency="CAD", start_date="2026-11-02", weeks=4,
        comparable_spend_confirmed=True, business_context_confirmed=True)
    return BudgetDefinition(**(fields | changes))


def observations(n=156):
    rng = np.random.default_rng(8)
    spend = rng.uniform(500, 1500, (n, 2))
    outcome = 200 + np.log1p(exposure(spend, .3) / 1000) @ [800, 200] + rng.normal(0, 5, n)
    return spend, outcome


def frames(n=156):
    spend, outcome = observations(n)
    dates = pd.date_range(end="2026-10-19", periods=n, freq="W-MON")
    result = {}
    for identity, key, values in [(1, "revenue", outcome), (2, "spend", spend[:, 0]), (3, "spend", spend[:, 1])]:
        dataset = SimpleNamespace(id=identity, file_name=f"source-{identity}.csv", source_type="csv",
            source_config=json.dumps({"selected_metric_columns": [key]}))
        result[identity] = dataset, pd.DataFrame({"date": dates, key: values})
    return result


class BudgetEngineTests(unittest.TestCase):
    def calculate(self, spend=None, outcome=None, **changes):
        s, y = observations()
        s, y = s if spend is None else spend, y if outcome is None else outcome
        return plan_matrix(s, y, np.empty((len(y), 0)), np.arange(len(y)), definition(**changes))

    def test_supported_response_preserves_budget_and_shifts_to_stronger_option(self):
        spend, outcome = observations()
        result = self.calculate(spend, outcome)
        self.assertEqual(result["status"], "ready", result)
        self.assertEqual(round(sum(row["suggested"] for row in result["allocations"]), 2), 8000)
        self.assertGreater(result["allocations"][0]["suggested"], result["allocations"][0]["current"])
        self.assertGreater(result["estimate"]["lower"], 0)
        breakdown = result["result_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertEqual(breakdown["basis"], "modeled_components")
        # The synthetic response has a known 200-per-week non-expense term.
        # It does not include the modeled contributions at earlier low spend.
        self.assertAlmostEqual(breakdown["usual"]["unallocated"]["amount"], 800, delta=80)
        self.assertNotIn("reference_spend", breakdown["usual"]["expenses"][0])
        for projection, key in (("usual", "usual_result"), ("suggested", "suggested_result")):
            row = breakdown[projection]
            self.assertAlmostEqual(row["total"], result["estimate"][key], delta=.0051)
            self.assertAlmostEqual(row["unallocated"]["amount"] + sum(item["amount"] for item in row["expenses"]), row["total"])
            self.assertAlmostEqual(row["unallocated"]["percent"] + sum(item["percent"] for item in row["expenses"]), 100)
            self.assertAlmostEqual(row["unallocated"]["amount"] + row["allocated"]["amount"], row["total"])
            for part in [*row["expenses"], row["allocated"], row["unallocated"]]:
                self.assertLess(part["lower"], part["upper"])
        self.assertAlmostEqual(breakdown["additional_result"], result["estimate"]["additional_result"], delta=.0051)
        self.assertEqual(breakdown["usual"]["unallocated"], {
            **breakdown["suggested"]["unallocated"], "percent": breakdown["usual"]["unallocated"]["percent"]})
        for row, recent in zip(result["allocations"], spend[-8:].mean(axis=0) * 4):
            self.assertAlmostEqual(row["recent_spend"], recent)
            self.assertAlmostEqual(row["minimum"], np.ceil(.8 * recent * 100) / 100)
            self.assertAlmostEqual(row["maximum"], np.floor(1.2 * recent * 100) / 100)
            self.assertGreaterEqual(row["suggested"], row["minimum"])
            self.assertLessEqual(row["suggested"], row["maximum"])

    def test_expense_specific_timing_used_in_predictions_and_breakdowns(self):
        spend, _ = observations()
        scale = spend[:-32].mean(axis=0)
        delayed = np.r_[0., 0., exposure(spend[:, 1], .6)[:-2]]
        outcome = 200 + np.log1p(spend[:, 0] / scale[0]) * 800 + np.log1p(delayed / scale[1]) * 400
        result = self.calculate(spend, outcome, mode="extra_spending", weeks=1, budget=None)
        timing = result["result_breakdown"]["timing"]
        self.assertEqual([(row["lag"], row["decay"]) for row in timing], [(0, 0.), (2, .6)])
        self.assertEqual(result["recommended_option"], timing[0]["name"])
        for row in result["scenarios"]:
            if row["name"] == timing[1]["name"]:
                self.assertEqual(row["additional_result"], 0)
                self.assertTrue(row["reason"])
        self.assertEqual(self.calculate(spend, outcome, weeks=1, budget=2000)["status"], "needs_evidence")
        longer = self.calculate(spend, outcome, weeks=4, mode="extra_spending", budget=None)
        self.assertEqual(longer["result_breakdown"]["timing"], timing)
        self.assertGreater(longer["scenarios"][-1]["additional_result"], 0)

    def test_spending_that_follows_sales_does_not_receive_credit(self):
        spend, _ = observations()
        outcome = np.roll(spend[:, 0], -2)
        result = self.calculate(spend[:, :1], outcome, options=definition().options[:1], mode="extra_spending", budget=None)
        self.assertEqual(result["status"], "needs_evidence")
        self.assertIn("later spending", result["checks"][0])
        self.assertNotIn("recommended_option", result)

    def test_goal_is_a_benchmark_not_an_optimizer_input(self):
        ordinary, ambitious = self.calculate(), self.calculate(outcome_goal=1000000)
        self.assertEqual(ordinary["allocations"], ambitious["allocations"])
        estimate = ambitious["estimate"]
        self.assertEqual(ordinary["estimate"], estimate)
        self.assertAlmostEqual(estimate["suggested_result"] - estimate["usual_result"], estimate["additional_result"], delta=.011)
        with self.assertRaises(ValidationError):
            definition(outcome_goal=-1)

    def test_do_not_attribute_to_an_expense_that_stops_helping_in_the_second_holdout(self):
        spend, outcome = observations()
        outcome[-16:] += 200 * (np.log(2) - np.log1p(exposure(spend, .3)[-16:, 1] / 1000))
        result = self.calculate(spend, outcome, mode="extra_spending", budget=None)
        self.assertEqual(result["validation"]["unsupported_expenses"], ["Option 3"])
        self.assertEqual(result["result_breakdown"]["status"], "unavailable")
        self.assertEqual(result["recommended_option"], "Option 2")
        self.assertTrue(all(row["reason"] for row in result["scenarios"] if row["name"] == "Option 3"))
        self.assertEqual(self.calculate(spend, outcome)["status"], "needs_evidence")

    def test_extra_spend_can_test_a_single_expense_and_find_the_minimum_cent(self):
        s, _ = observations()
        s = s[:, :1]
        y = 100 + 1500 * np.log1p(exposure(s, .3)[:, 0] / 1000)
        options = definition().options[:1]
        with self.assertRaises(ValidationError):
            definition(options=options)
        def run(goal, **kwargs):
            return self.calculate(s, y, mode="extra_spending", options=options, outcome_goal=goal, **kwargs)
        baseline = run(1)
        self.assertFalse(baseline["scenarios"])
        self.assertIn("already estimates", baseline["checks"][0])
        goal = baseline["usual_result"] + 20
        result = run(goal)
        self.assertEqual(result["status"], "ready", result)
        row, = result["scenarios"]
        self.assertGreaterEqual(row["suggested_result"], goal - 1e-6)
        self.assertGreater(row["lower"], 0)
        self.assertAlmostEqual(row["current"] + row["extra"], row["suggested"])
        self.assertEqual(run(goal, budget=round(row["extra"] - .01, 2))["status"], "needs_evidence")
        self.assertEqual(run(goal, contribution_margin_pct=0)["status"], "needs_evidence")

    def test_extra_spend_compares_independent_tests_and_does_not_force_positive_effects(self):
        s, y = observations()
        def run(goal, **kwargs):
            return self.calculate(s, y, mode="extra_spending", outcome_goal=goal, **kwargs)
        baseline = run(1)["usual_result"]
        result = run(baseline + 1)
        self.assertEqual(result["status"], "ready", result)
        first, second = result["scenarios"]
        self.assertEqual(result["recommended_option"], first["name"])
        self.assertLess(first["extra"], second["extra"])
        capped = run(baseline + 1000, budget=5)
        self.assertEqual(capped["status"], "needs_evidence")
        self.assertTrue(all(row["extra"] == 5 for row in capped["scenarios"]))
        y = 6000 + np.log1p(exposure(s, .3) / 1000) @ [-800, 200]
        result = run(run(1)["usual_result"] + 1)
        self.assertLess(result["scenarios"][0]["additional_result"], 0)
        self.assertEqual(result["recommended_option"], second["name"])

    def test_extra_spending_cannot_bypass_shared_checks(self):
        with self.assertRaises(ValidationError):
            definition(mode="extra_spending")
        with self.assertRaises(ValidationError):
            definition(contribution_margin_pct=10)
        for changes in (dict(comparable_spend_confirmed=False), dict(business_context_confirmed=False)):
            result = self.calculate(mode="extra_spending", outcome_goal=1000, **changes)
            self.assertEqual(result["status"], "needs_evidence")
            self.assertNotIn("recommended_option", result)

    def test_extra_spending_runs_three_increases_per_expense_without_a_budget_or_goal(self):
        result = self.calculate(mode="extra_spending", budget=None)
        self.assertEqual(result["status"], "ready", result)
        self.assertEqual([(row["name"], row["increase_pct"]) for row in result["scenarios"]],
                         [(f"Option {option}", pct) for option in (2, 3) for pct in (5, 10, 20)])
        for row in result["scenarios"]:
            self.assertAlmostEqual(row["extra"], row["current"] * row["increase_pct"] / 100, delta=.0051)
            self.assertAlmostEqual(row["suggested_result"] - result["usual_result"], row["additional_result"], delta=.011)
        self.assertEqual(result["recommended_increase_pct"], 5)
        breakdown = result["result_breakdown"]
        self.assertEqual(breakdown["status"], "ready", breakdown)
        self.assertAlmostEqual(breakdown["usual"]["total"], result["usual_result"], delta=.0051)
        self.assertAlmostEqual(breakdown["suggested"]["total"], result["estimate"]["suggested_result"], delta=.0051)
        projections = {(item["name"], item["increase_pct"]): item["projection"] for item in breakdown["scenario_projections"]}
        for row in result["scenarios"]:
            key = row["name"], row["increase_pct"]
            if row["suggested_result"] is None:
                self.assertNotIn(key, projections)
                continue
            projection = projections[key]
            self.assertAlmostEqual(projection["total"], row["suggested_result"], delta=.0051)
            self.assertEqual(projection["unallocated"]["amount"], breakdown["usual"]["unallocated"]["amount"])
            self.assertEqual(projection["unallocated"]["lower"], breakdown["usual"]["unallocated"]["lower"])
            self.assertAlmostEqual(projection["allocated"]["amount"] + projection["unallocated"]["amount"], projection["total"])
            self.assertLess(projection["allocated"]["lower"], projection["allocated"]["upper"])
            self.assertAlmostEqual(projection["unallocated"]["amount"] + sum(item["amount"] for item in projection["expenses"]), projection["total"])
            self.assertAlmostEqual(projection["unallocated"]["percent"] + sum(item["percent"] for item in projection["expenses"]), 100)
            for usual, proposed in zip(breakdown["usual"]["expenses"], projection["expenses"]):
                if usual["name"] != row["name"]:
                    self.assertEqual(usual["amount"], proposed["amount"])
    def test_goal_finds_intermediate_increase_and_uses_that_exact_breakdown(self):
        baseline = self.calculate(mode="extra_spending", budget=None)
        five, ten, twenty = baseline["scenarios"][:3]
        for left, right in ((five, ten), (ten, twenty)):
            goal = (left["suggested_result"] + right["suggested_result"]) / 2
            result = self.calculate(mode="extra_spending", budget=None, outcome_goal=goal)
            self.assertEqual(result["goal_status"], "reached")
            self.assertEqual(result["recommended_option"], five["name"])
            pct = result["recommended_increase_pct"]
            self.assertLess(left["increase_pct"], pct)
            self.assertLess(pct, right["increase_pct"])
            chosen = next(row for row in result["scenarios"] if row["first_goal_hit"])
            self.assertEqual(chosen["increase_pct"], pct)
            self.assertTrue(chosen["meets_goal"])
            self.assertIsNone(chosen["reason"])
            self.assertAlmostEqual(chosen["extra"], chosen["current"] * pct / 100, delta=.0051)
            self.assertEqual(result["estimate"]["suggested_result"], chosen["suggested_result"])
            self.assertAlmostEqual(result["result_breakdown"]["suggested"]["total"], chosen["suggested_result"], delta=.0051)
            self.assertTrue(all(row["extra"] >= chosen["extra"] for row in result["scenarios"]
                                if row.get("meets_goal") and not row["reason"]))

    def test_goal_already_met_unreachable_or_not_supported_never_suggests_five_percent(self):
        for goal, margin, state in ((1, None, "already_met"), (1e6, None, "not_reached"),
                                    (self.calculate(mode="extra_spending", budget=None)["usual_result"] + 1, 0, "unsupported")):
            result = self.calculate(mode="extra_spending", budget=None, outcome_goal=goal, contribution_margin_pct=margin)
            self.assertEqual(result["goal_status"], state)
            self.assertEqual(result["status"], "needs_evidence")
            self.assertNotIn("recommended_option", result)
            self.assertNotIn("recommended_increase_pct", result)
            self.assertIsNone(result["estimate"])

    def test_goal_search_respects_cent_rounding_history_and_lower_bound(self):
        from app.modules.budget_planner.extra_spending import _percentage_tests
        self.assertEqual(_percentage_tests(10000, 12000, 1, float)[0], (5, 500, True))
        self.assertEqual(_percentage_tests(10000, 12000, 2000, float)[-1], (20, 2000, True))
        def project(cents):
            self.assertLessEqual(cents, 1337)
            return cents
        rows = _percentage_tests(10000, 11337, 1337, project)
        self.assertEqual(rows, [(5, 500, False), (10, 1000, False), (13.37, 1337, True), (20, 2000, False)])
        self.assertFalse(any(hit for _, _, hit in _percentage_tests(10000, 11337, 1338, project)))
        self.assertIn((10.01, 1001, True), _percentage_tests(10000, 12000, 1000.001, float))

    def test_target_is_checked_separately_for_each_expense(self):
        ordinary = self.calculate(mode="extra_spending", budget=None)
        five, ten = ordinary["scenarios"][3:5]
        goal = (five["suggested_result"] + ten["suggested_result"]) / 2
        result = self.calculate(mode="extra_spending", budget=None, outcome_goal=goal)
        hits = [row for row in result["scenarios"] if row.get("first_goal_hit")]
        self.assertEqual([row["name"] for row in hits], ["Option 2", "Option 3"])
        self.assertEqual(hits[0]["increase_pct"], 5)
        self.assertGreater(hits[1]["increase_pct"], 5)
        self.assertLess(hits[1]["increase_pct"], 10)
        self.assertEqual(result["recommended_option"], min(hits, key=lambda row: row["extra"])["name"])
        self.assertEqual(result["recommended_increase_pct"], 5)

    def test_percentage_test_does_not_clamp_or_estimate_spending_above_observed_history(self):
        spend, _ = observations()
        spend[-8:, 0] = 1380
        outcome = 200 + np.log1p(exposure(spend, .3) / 1000) @ [800, 200]
        result = self.calculate(spend, outcome, mode="extra_spending", budget=None)
        five, ten, twenty = result["scenarios"][:3]
        self.assertEqual([row["extra"] for row in (five, ten, twenty)], [276, 552, 1104])
        self.assertIsNotNone(five["suggested_result"])
        for row in (ten, twenty):
            self.assertIsNone(row["suggested_result"])
            self.assertIsNone(row["lower"])
            self.assertIn("highest observed", row["reason"])
        projections = {(item["name"], item["increase_pct"]) for item in result["result_breakdown"]["scenario_projections"]}
        self.assertNotIn((ten["name"], ten["increase_pct"]), projections)
        self.assertNotIn((twenty["name"], twenty["increase_pct"]), projections)

    def test_percentage_tests_do_not_recommend_negative_responses_or_uncovered_costs(self):
        spend, _ = observations()
        outcome = 6000 + np.log1p(exposure(spend, .3) / 1000) @ [-800, 200]
        result = self.calculate(spend, outcome, mode="extra_spending", budget=None)
        for row in result["scenarios"][:3]:
            self.assertLess(row["additional_result"], 0)
            self.assertIn("consistently support", row["reason"])
        self.assertEqual(result["recommended_option"], "Option 3")
        self.assertEqual(result["result_breakdown"]["basis"], "modeled_components")
        self.assertLess(result["result_breakdown"]["usual"]["expenses"][0]["amount"], 0)
        self.assertGreater(result["result_breakdown"]["usual"]["unallocated"]["percent"], 100)
        self.assertEqual(self.calculate(mode="extra_spending", budget=None, contribution_margin_pct=0)["status"], "needs_evidence")

    def test_weak_data_does_not_create_allocations(self):
        s, y = observations()
        cases = [dict(spend=s[:80], outcome=y[:80]), dict(spend=np.ones_like(s)), dict(spend=np.c_[s[:, 0], s[:, 0]]),
                 dict(outcome=np.random.default_rng(9).uniform(1, 10000, len(y))), dict(spend=-s),
                 dict(budget=1000000), dict(comparable_spend_confirmed=False), dict(business_context_confirmed=False)]
        for case in cases:
            with self.subTest(case=list(case)):
                result = self.calculate(**case)
                self.assertEqual(result["status"], "needs_evidence")
                self.assertEqual(result["allocations"], [])
                self.assertIsNone(result["estimate"])

    def test_cent_rounding_keeps_limits_and_total(self):
        actual = allocate_cents(np.array([33.333, 33.333, 33.334]), np.array([0., 0., 0.]), np.array([34., 34., 34.]), 100)
        self.assertEqual(actual.sum(), 100)
        with self.assertRaises(ValueError):
            allocate_cents(np.array([1.]), np.array([1.001]), np.array([1.009]), 1)

    def test_unconfirmed_or_overlapping_option_inputs_rejected(self):
        same = dict(dataset_id=2, metric_key="spend", date_column="date")
        with self.assertRaises(ValidationError):
            definition(options=[dict(same, name="A"), dict(same, name="B")])
        valid = definition(options=[dict(same, name=name, dimension_filter={"column": "channel", "values": [name]}) for name in ("A", "B")])
        self.assertEqual(len(valid.options), 2)
        with self.assertRaises(ValidationError):
            definition(budget=float("inf"))
        with self.assertRaises(ValidationError):
            definition(budget=1.001)

    def test_future_planning_week_validation(self):
        validate_dates(definition(), TODAY)
        for start in ("2026-10-26", "2026-11-03", "2027-01-04"):
            with self.assertRaises(HTTPException):
                validate_dates(definition(start_date=start), TODAY)

    def test_window_and_validation_share_the_reporting_calendar_at_midnight(self):
        instant = datetime(2026, 12, 15, 2, 21, tzinfo=timezone.utc)
        with patch("app.modules.budget_planner.service.datetime") as clock, patch("app.modules.budget_planner.service.reporting_timezone", return_value="UTC") as zone:
            clock.now.side_effect = instant.astimezone
            self.assertEqual(planning_date_window(), {"first_monday": date(2026, 12, 21), "last_monday": date(2027, 1, 11), "timezone": "UTC"})
            for value in ("2026-12-21", "2027-01-11"):
                validate_dates(definition(start_date=value))
            with self.assertRaises(HTTPException) as error:
                validate_dates(definition(start_date="2026-12-14"))
            self.assertEqual(error.exception.status_code, 422)
            self.assertIn("2026-12-21 through 2027-01-11 (UTC)", error.exception.detail)
            zone.return_value = "America/Halifax"
            self.assertEqual(planning_date_window()["first_monday"], date(2026, 12, 14))
            validate_dates(definition(start_date="2026-12-14"))


class BudgetDataTests(unittest.TestCase):
    def test_curated_sum_policies_are_respected(self):
        from app.modules.datasets.services.metric_policy import FRAME_POLICY_KEY
        sources = frames()
        for dataset, frame in sources.values():
            key = next(column for column in frame if column != "date")
            frame.attrs[FRAME_POLICY_KEY] = {"selected": [key], "descriptors": {key: {"columnKey": key,
                "label": key, "aggregation": "SUM", "unit": "currency", "currency": "CAD", "reason": "Approved amount"}}}
        result = build_plan(sources, definition(), today=TODAY)
        self.assertEqual(result["status"], "ready", result)

    def test_weekly_sources_use_approved_semantics_and_no_join_duplication(self):
        result = build_plan(frames(), definition(), today=TODAY)
        self.assertEqual(result["status"], "ready", result)
        self.assertEqual(result["history"]["weeks"], 156)
        self.assertIn("not proof", result["limitations"][0])

    def test_complete_daily_totals_match_weekly_totals_without_changing_sources(self):
        sources = frames()
        daily = {}
        for identity, (dataset, frame) in sources.items():
            metric = "revenue" if identity == 1 else "spend"
            repeated = frame.loc[frame.index.repeat(7)].reset_index(drop=True)
            repeated["date"] += pd.to_timedelta(np.tile(np.arange(7), len(frame)), unit="D")
            repeated[metric] /= 7
            daily[identity] = dataset, repeated
        payload = definition()
        for item in [payload.outcome, *payload.options]: item.data_grain = "daily"
        result = build_plan(daily, payload, today=TODAY)
        weekly = build_plan(sources, definition(), today=TODAY)
        self.assertEqual(result["allocations"], weekly["allocations"])
        self.assertEqual(result["estimate"], weekly["estimate"])
        self.assertEqual(len(daily[2][1]), 1092)

    def test_same_dataset_dimension_values_remain_separate_options(self):
        sources = frames()
        sources[2][1]["channel"] = "A"
        sources[3][1]["channel"] = "B"
        sources[2] = sources[2][0], pd.concat([sources[2][1], sources[3][1]], ignore_index=True)
        payload = definition(options=[dict(dataset_id=2, metric_key="spend", date_column="date", data_grain="weekly",
                                          name=name, dimension_filter={"column": "channel", "values": [name]}) for name in ("A", "B")])
        result = build_plan(sources, payload, today=TODAY)
        self.assertEqual(result["status"], "ready", result)
        self.assertGreater(result["allocations"][0]["suggested"], result["allocations"][0]["current"])

    def test_stale_missing_year_missing_week_and_wrong_currency_fail_closed(self):
        for problem in ("stale", "yearless", "gap", "currency", "daily", "invalid", "invalid_date"):
            with self.subTest(problem=problem):
                sources = frames()
                dataset, frame = sources[2]
                if problem == "stale":
                    sources = {key: (item, values.assign(date=values.date - pd.Timedelta(days=90))) for key, (item, values) in sources.items()}
                elif problem == "yearless": frame["date"] = "January"
                elif problem == "gap": sources[2] = dataset, frame.drop(index=80)
                elif problem == "currency": frame["currency"] = "USD"
                elif problem == "invalid": frame.loc[80, "spend"] = float("nan")
                elif problem == "invalid_date": frame.loc[80, "date"] = pd.NaT
                payload = definition()
                if problem == "daily": payload.options[0].data_grain = "daily"
                result = build_plan(sources, payload, today=TODAY)
                self.assertEqual(result["status"], "needs_evidence", result)
                self.assertFalse(result["allocations"])


class BudgetRoutesTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.sessions = sessionmaker(bind=self.engine)
        self.app = FastAPI()
        self.app.include_router(router.router)
        def database():
            with self.sessions() as db: yield db
        self.app.dependency_overrides[router.database] = database
        self.client = TestClient(self.app)
        self.addCleanup(self.client.close)
        self.addCleanup(self.engine.dispose)
        for name, value in (("identity", ("owner", "owner")), ("require_report_writer", None), ("validate_dates", None)):
            mocked = patch.object(router, name, return_value=value)
            mocked.start(); self.addCleanup(mocked.stop)
        with self.sessions() as db:
            for identity in (1, 2, 3):
                db.add(Dataset(id=identity, user_id="owner", workspace_id="owner", file_name=f"file{identity}.csv", file_path="missing.csv", source_type="csv", row_count=156, column_count=2))
            db.add(IngestionWorkerHeartbeat(name="reports-analysis", last_seen_at=utc_now()))
            db.commit()

    def preview(self):
        response = self.client.post("/api/v2/budget-plans/jobs", json=definition().model_dump(mode="json"), headers={"Idempotency-Key": "test"})
        self.assertEqual(response.status_code, 202, response.text)
        return response.json()["job_id"]

    def test_date_window_returns_dates_without_queuing_an_analysis(self):
        with patch.object(router, "planning_date_window", return_value=planning_date_window(TODAY)):
            response = self.client.get("/api/v2/budget-plans/date-window")
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["first_monday"], "2026-11-02")
        self.assertEqual(response.json()["last_monday"], "2026-11-23")
        with self.sessions() as db:
            self.assertEqual(db.query(ReportAnalysisJob).count(), 0)

    def complete(self, job_id, status="ready"):
        with self.sessions() as db:
            job = db.get(ReportAnalysisJob, job_id)
            result = {"definition": definition().model_dump(mode="json"), "status": status, "allocations": []}
            job.status, job.result = "succeeded", encode(result)
            db.commit()

    def test_enqueue_is_idempotent_save_requires_preview_and_is_idempotent(self):
        job = self.preview()
        self.assertEqual(self.preview(), job)
        self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").status_code, 409)
        self.complete(job)
        response = self.client.post(f"/api/v2/budget-plans/jobs/{job}/save")
        self.assertEqual(response.status_code, 201, response.text)
        plan_id = response.json()["plan_id"]
        self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").json()["plan_id"], plan_id)
        with self.sessions() as db: self.assertEqual(db.query(BudgetPlan).count(), 1)
        self.assertEqual(self.client.delete(f"/api/v2/budget-plans/{plan_id}").status_code, 200)
        self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").status_code, 410)

    def test_no_supported_evidence_means_no_saved_plan(self):
        job = self.preview(); self.complete(job, "needs_evidence")
        self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").status_code, 409)

    def test_rename_plan_preserves_calculated_snapshot(self):
        job = self.preview()
        self.complete(job)
        saved = self.client.post(f"/api/v2/budget-plans/jobs/{job}/save", json={"name": "Preview title"})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["definition"]["name"], "Preview title")
        identity = saved.json()["plan_id"]
        path = f"/api/v2/budget-plans/{identity}"
        with self.sessions() as db:
            snapshot = db.get(BudgetPlan, identity).snapshot
        renamed = self.client.patch(f"{path}/name", json={"name": "December spending test"})
        self.assertEqual(renamed.status_code, 200, renamed.text)
        self.assertEqual(self.client.get(path).json()["definition"]["name"], "December spending test")
        with self.sessions() as db:
            self.assertEqual(db.get(BudgetPlan, identity).snapshot, snapshot)
            self.assertEqual(db.query(BudgetPlan).count(), 1)

    def test_changed_sources_cannot_save_old_preview(self):
        job = self.preview(); self.complete(job)
        with self.sessions() as db:
            db.get(Dataset, 2).row_count = 200; db.commit()
        self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").status_code, 409)

    def test_saved_plans_are_not_visible_in_another_workspace(self):
        job = self.preview(); self.complete(job)
        plan = self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").json()["plan_id"]
        with patch.object(router, "identity", return_value=("other", "other")):
            self.assertEqual(self.client.get("/api/v2/budget-plans").json()["plans"], [])
            self.assertEqual(self.client.get(f"/api/v2/budget-plans/{plan}").status_code, 404)
            self.assertEqual(self.client.delete(f"/api/v2/budget-plans/{plan}").status_code, 404)

    def test_workspace_boundary_and_wrong_kind(self):
        job = self.preview()
        with patch.object(router, "identity", return_value=("other", "other")):
            self.assertEqual(self.client.get(f"/api/v2/budget-plans/jobs/{job}").status_code, 404)
        with self.sessions() as db:
            db.get(ReportAnalysisJob, job).kind = "report"; db.commit()
        self.assertEqual(self.client.get(f"/api/v2/budget-plans/jobs/{job}").status_code, 404)

    def test_readonly_cannot_save_and_cancel_does_not_save(self):
        job = self.preview()
        with patch.object(router, "require_report_writer", side_effect=HTTPException(403, "Read only")):
            self.assertEqual(self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").status_code, 403)
        self.assertEqual(self.client.delete(f"/api/v2/budget-plans/jobs/{job}").json()["status"], "cancelled")
        with self.sessions() as db: self.assertEqual(db.query(BudgetPlan).count(), 0)

    def test_worker_executes_new_kind_and_checks_source_revisions(self):
        from app.infrastructure import analysis_worker
        job = self.preview()
        with patch.object(analysis_worker, "SessionLocal", self.sessions), patch("app.modules.budget_planner.service.generate", return_value={"status": "needs_evidence"}) as generate:
            analysis_worker.execute_job(job)
        generate.assert_called_once()
        with self.sessions() as db:
            self.assertEqual(db.get(ReportAnalysisJob, job).status, "succeeded")
            db.get(ReportAnalysisJob, job).status = "queued"
            db.get(Dataset, 2).row_count = 100
            db.commit()
        with patch.object(analysis_worker, "SessionLocal", self.sessions), patch("app.modules.budget_planner.service.generate") as generate:
            analysis_worker.execute_job(job)
        generate.assert_not_called()
        with self.sessions() as db: self.assertEqual(db.get(ReportAnalysisJob, job).error_status, 409)

    def test_cleanup_removes_plans_with_workspace_or_source(self):
        from app.modules.reports.cleanup import cleanup_source, cleanup_workspace
        job = self.preview(); self.complete(job)
        self.client.post(f"/api/v2/budget-plans/jobs/{job}/save")
        with self.sessions() as db:
            cleanup_source(db, 2); db.commit()
            self.assertEqual(db.query(BudgetPlan).count(), 0)
            db.add(BudgetPlan(workspace_id="owner", user_id="owner", job_id="other", name="plan", definition=encode(definition().model_dump(mode="json")), snapshot="{}"))
            db.commit()
            cleanup_workspace(db, "owner"); db.commit()
            self.assertEqual(db.query(BudgetPlan).count(), 0)

    def test_saved_plan_creates_one_real_decision_with_selected_evidence(self):
        from app.modules.decisions import router as decisions
        from app.modules.decisions.models import Decision
        job = self.preview(); self.complete(job)
        plan = self.client.post(f"/api/v2/budget-plans/jobs/{job}/save").json()["plan_id"]
        payload = dict(title="Channel allocation test", action="Run a measured test of this allocation.",
                       expected_outcome="Improve store revenue with the same total spend.", review_date="2026-12-01")
        with patch.object(decisions, "SessionLocal", self.sessions), patch.object(decisions, "require_decision_manager"), patch.object(decisions, "resolve_user_reference", side_effect=lambda value: value):
            first = self.client.post(f"/api/v2/budget-plans/{plan}/decision", json=payload)
            self.assertEqual(first.status_code, 201, first.text)
            second = self.client.post(f"/api/v2/budget-plans/{plan}/decision", json=payload)
            self.assertEqual(first.json(), second.json())
        with self.sessions() as db:
            self.assertEqual(db.query(Decision).count(), 1)
            decision = db.query(Decision).one()
            self.assertEqual(len(decision.evidence_metrics), 3)
            self.assertEqual(json.loads(decision.recommendation_context)["evidence_kind"], "budget_plan")

    def test_percentage_plan_decision_uses_the_exact_recommended_row_without_a_goal(self):
        from app.modules.decisions import router as decisions
        from app.modules.decisions.models import Decision

        extra = definition(mode="extra_spending", budget=None)
        preview = self.client.post("/api/v2/budget-plans/jobs", json=extra.model_dump(mode="json"))
        self.assertEqual(preview.status_code, 202, preview.text)
        job_id = preview.json()["job_id"]
        result = {"definition": extra.model_dump(mode="json"), "status": "ready", "recommended_option": "Option 2",
                  "recommended_increase_pct": 10, "scenarios": [
                      {"name": "Option 2", "increase_pct": 5, "extra": 50, "suggested_result": 1200},
                      {"name": "Option 2", "increase_pct": 10, "extra": 100, "suggested_result": 1250},
                  ]}
        with self.sessions.begin() as db:
            job = db.get(ReportAnalysisJob, job_id)
            job.status, job.result = "succeeded", encode(result)
        plan = self.client.post(f"/api/v2/budget-plans/jobs/{job_id}/save")
        self.assertEqual(plan.status_code, 201, plan.text)
        with patch.object(decisions, "SessionLocal", self.sessions), patch.object(decisions, "require_decision_manager"), patch.object(decisions, "resolve_user_reference", side_effect=lambda value: value):
            response = self.client.post(f"/api/v2/budget-plans/{plan.json()['plan_id']}/decision", json=dict(
                title="Percentage spending test", action="Run a measured spending test.",
                expected_outcome="Review the actual result against the estimate.", review_date="2026-12-01"))
            self.assertEqual(response.status_code, 201, response.text)
        with self.sessions() as db:
            self.assertIn("CAD 100.00 on Option 2 (10% more)", db.query(Decision).one().recommendation_text)
