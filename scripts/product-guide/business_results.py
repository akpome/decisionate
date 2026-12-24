"""Compute every worked answer using the same services as the application."""

import json
import sys
from functools import cache
from types import SimpleNamespace

import pandas as pd

from business_packs import CASES, samples
from app.modules.performance.growth_schemas import definition_adapter
from app.modules.performance.growth_service import calculate_growth
from app.modules.performance.service import calculate
from app.modules.reports.schemas import ReportDefinition
from app.modules.reports.service import build_report
from app.modules.correlation.catalog import metric_catalog


@cache
def histories():
    return samples()


def frames_for(case, rows=None):
    files = histories()[case.pack] if rows is None else rows
    frames = {}
    for i, name in enumerate(case.files, 1):
        frame = pd.DataFrame(files[name])
        dataset = SimpleNamespace(id=i, file_name=name, source_type="csv", row_count=len(frame),
                                  source_config=json.dumps({"selected_metric_columns": frame.select_dtypes("number").columns.tolist()}))
        frames[i] = dataset, frame
    return frames


def solve(case, rows=None):
    frames = frames_for(case, rows)
    if case.route == "/business-analysis":
        definition = ReportDefinition.model_validate(case.definition).model_dump(mode="json")
        result = build_report(frames, definition)
    else:
        policy = definition_adapter.validate_python(case.definition)
        definition = policy.model_dump(mode="json")
        runner = calculate if policy.kind in ("return", "profit") else calculate_growth
        result = runner(frames, policy)
    if result["status"] != "ready":
        raise ValueError(f"{case.id} did not produce a ready result: {result.get('next_action') or result.get('warnings')}")
    return {**result, "definition": definition, "generated_at": "2026-12-18T16:00:00Z"}


def currency(value):
    return f"CAD {value:,.2f}"


def modeled_sales_summary(breakdown, names):
    metrics = {item["id"]: item["dataset_label"] for item in breakdown.get("metrics", [])}
    parts = [f"{names.get(metrics.get(row['metric_id'], row['metric_id']), row['metric_id'])} CAD {row['amount']:,.0f} ({row['percent']:.1f}%)"
             for row in breakdown["expenses"]]
    balance = breakdown["unallocated"]
    parts.append(f"not attributed CAD {balance['amount']:,.0f} ({balance['percent']:.1f}%)")
    return "; ".join(parts) + "."


def answer(case, result):
    """Keep the written results synchronized with the real output fields."""
    kind = case.definition.get("kind")
    if kind == "return":
        rows = result["rows"]
        summary = " ".join(f"{r['name']}: {currency(r['revenue'])} / {currency(r['costs'])} = {r['return_per_dollar']:.2f} per CAD 1 spent." for r in rows)
        if case.id in ("maple-blended", "cedar-ads", "harbour-blended"):
            breakdown = result["revenue_breakdown"]
            if breakdown["status"] == "ready":
                summary += " Model: " + modeled_sales_summary(breakdown, {
                    "maple-google-search.csv": "Search", "maple-google-shopping.csv": "Shopping",
                    "cedar-google-ads.csv": "Ads", "harbour-meta-ads.csv": "Meta"})
            elif case.id == "harbour-blended":
                summary += " Historical spending does not support a reliable revenue breakdown."
            else:
                raise ValueError(f"Revenue breakdown not ready: {breakdown}")
        return summary
    if kind == "profit":
        row, = result["rows"]
        return (f"{currency(row['revenue'])} sales minus {currency(row['costs'])} selected costs leaves "
                f"{currency(row['money_left'])} ({row['margin_percent']:.2f}% margin).")
    if kind == "retention":
        eligible, repeat, rate, recent = (item["value"] for item in result["highlights"])
        return f"{repeat:,} of {eligible:,} eligible clients bought again ({rate:.1f}%). Another {recent:,} have not had 60 days to return."
    if kind == "cashflow":
        row = result["rows"][0]
        balance = f"negative {currency(abs(row['balance']))}" if row["balance"] < 0 else currency(row["balance"])
        return (f"Week of Dec 14: scheduled closing cash {currency(row['baseline'])}; with late receipts "
                f"{balance}. The delayed case is {currency(1500 - row['balance'])} below the buffer.")
    if case.id == "maple-payments":
        sales, paid, fees, net = (metric["value"] for metric in result["metrics"])
        return f"Shopify recorded {currency(sales)} and Stripe collected {currency(paid)}. Fees of {currency(fees)} leave {currency(net)} before payout timing."
    if case.id == "cedar-profile":
        orders, directions = result["metrics"]
        return (f"Direction requests rose from {directions['previous_value']:,.0f} to {directions['value']:,.0f} "
                f"({directions['change_percent']:+.1f}%). Orders fell from {orders['previous_value']:,.0f} to {orders['value']:,.0f} (down "
                f"{abs(orders['change_percent']):.1f}%). More profile activity did not coincide with more orders.")
    if case.definition.get("forecast_outcome"):
        forecast = result["outcome_forecast"]
        points = forecast["points"]
        value = currency(forecast['forecast_average']) if case.id == "maple-forecast" else f"{forecast['forecast_average']:,.0f} orders"
        summary = f"Four-week forecast averages {value} per week. "
        if len(points) != 4:
            raise ValueError(f"Unexpected forecast horizon: {case.id}")
        # The relationship coefficients and model rows describe historical
        # prediction, not revenue assigned to an advertiser.
        findings = result.get("findings", [])
        if not findings:
            raise ValueError(f"No relationship evidence: {case.id}")
        if case.id == "maple-forecast":
            model = forecast["regression"]
            if model["status"] != "ready":
                raise ValueError(f"Regression not ready: {model}")
            names = {"maple-google-search.csv": "Search", "maple-google-shopping.csv": "Shopping"}
            breakdown = model.get("revenue_breakdown", {})
            if breakdown.get("status") != "ready":
                raise ValueError(f"Revenue breakdown not ready: {breakdown}")
            return summary + f"Past sales ({breakdown['matched_periods']} matched weeks): " + modeled_sales_summary(
                {**breakdown, "metrics": [row["metric"] for row in model["inputs"]]}, names)
        finding, = findings
        return summary + (f"LIA spend and later orders have r = {finding['coefficient']:.2f}, lag {finding['lag']} week(s). "
                          f"Timing validation: {finding['timing_validation']['status']}.")
    raise ValueError(f"Missing answer for {case.id}")


def next_step(case, result):
    if case.id == "maple-forecast":
        shift = result["outcome_forecast"]["regression"]["spending_shift"]
        if shift["status"] == "ready":
            return (f"Test moving {currency(shift['amount'])} per week from Shopping (down {shift['decrease']['percent']:.1f}%) to Search "
                    f"(up {shift['increase']['percent']:.1f}%). The model estimates {currency(shift['outcome_change'])} more weekly sales after the delay; check actual contribution before continuing.")
    if case.id == "cedar-forecast":
        action = result.get("action_plan", {}).get("1:orders", "")
        if "Test a 10% increase" in action:
            recent = sum(p["value"] for p in result["metrics"][1]["trend"][-4:]) / 4
            return (f"The report suggests a 10% LIA spend test, from {currency(recent)} to {currency(recent * 1.1)} per week. "
                    "Check anomalous weeks first. Keep other inputs steady, allow one week for the delay, then compare four weeks of orders and margin with an unchanged group.")
    return case.next_step


def browser_fixtures(selected=()):
    """Supply real result payloads and source catalogs to the isolated UI runner."""
    for case in CASES:
        if selected and case.id not in selected:
            continue
        frames = frames_for(case)
        catalog = []
        for dataset, frame in frames.values():
            metrics = metric_catalog(dataset, frame)
            dimensions = [key for key in frame.select_dtypes(exclude="number").columns if key not in metrics["date_columns"]]
            catalog.append({**metrics, "columns": list(frame.columns), "default_date_column": metrics["date_columns"][0],
                            "numeric_columns": frame.select_dtypes("number").columns.tolist(), "dimension_columns": dimensions,
                            "row_count": len(frame), "values": {name: frame[name].unique().tolist()[:100] for name in dimensions}})
        result = solve(case)
        yield dict(id=case.id, route=case.route, catalog=catalog, result=result)


if __name__ == "__main__":
    if "--fixtures" in sys.argv:
        print(json.dumps(list(browser_fixtures(sys.argv[2:])), allow_nan=False))
    else:
        for case in CASES:
            result = solve(case)
            print(case.id, answer(case, result), next_step(case, result))
