"""Choose actions from measured results, never from generated narrative."""

from math import isfinite

import pandas as pd

from app.modules.datasets.services.metric_registry import normalize_metric_column_name
from .recommendation_evidence import anomaly_groups, flagged_periods, refit_input_model, retains_positive_timing


REVIEW_UNUSUAL = ("Keep spending unchanged for now. The proposed test did not have enough support when flagged periods were left out. "
                  "Check the records and business events for those periods before changing spend.")
RETAINED_SUPPORT = " The result also passed the checks without the flagged periods."


def amount(value, metric):
    currency = metric.get("currency")
    return f"{currency} {value:,.2f}" if currency else f"{value:,.2f}".rstrip("0").rstrip(".")


def label(metric):
    return f"{metric['label']} ({metric['dataset_label']})"


def period_count(count, unit):
    return f"{count} {unit}{'s' if count != 1 else ''}"


def observed_test(values, recent, coefficient, lag, unit, source, outcome):
    """A test size is a policy cap, not a fitted response or an optimum."""
    # Require several previous observations beyond the proposed level. A
    # single spike should never establish the budget for an experiment.
    if not all(isfinite(v) and v >= 0 for v in values) or min(recent) <= 0:
        return None
    baseline = sum(recent) / len(recent)
    if not isfinite(baseline):
        return None
    for percent in (10, 5):
        proposed = round(baseline * (1 + percent / 100), 2)
        if (not isfinite(proposed) or proposed <= round(baseline, 2)
                or sum(v >= proposed for v in values) < 3):
            continue
        return (f"Test a {percent}% increase in {label(source)} from the recent {len(recent)}-{unit} "
                f"average of {amount(baseline, source)} to {amount(proposed, source)} per {unit}, only if affordable "
                f"and directly relevant to {outcome['label']}. This level is within recorded spending. "
                f"Keep other inputs steady and use an unchanged comparison group. "
                f"The pattern repeated in two historical periods (overall r={coefficient:+.2f}). "
                f"Allow {period_count(lag, unit)} for the observed delay, then compare {label(outcome)} over "
                f"{period_count(len(recent), unit)} with the baseline and comparison. Check whether the gain covers extra costs. "
                "Set a spending limit and minimum acceptable result first. Stop if either limit is breached.")
    return None


def relationship_check(source, outcome, coefficient, observations):
    pair = f"{label(source)} and {label(outcome)}"
    if coefficient is None:
        return (f"Check {pair} for missing dates and periods with no variation. "
                f"Only {observations} periods matched. Verify the date columns and filters, then rerun with more shared history.")
    reason = "Weak relationship" if abs(coefficient) < .4 else "Hold steady"
    evidence = f"{reason} for {pair} (r={coefficient:+.2f}, {observations} matched periods). "
    if source.get("expense_total"):
        return (evidence + "Do not raise or cut the input on this evidence alone. Check whether both sources cover "
                "the same activity and dates. Compare the input's cost per verified result with your target before changing spend.")
    return (evidence + "Keep the input unchanged for now. Check the same segment in both sources and repeat "
            "the comparison after the next complete period.")


def metric_step(metric, target=None, unusual=None):
    name = label(metric)
    if metric.get("currency_unresolved"):
        return f"Confirm the currency and units of {name} in the source before comparing amounts. Refresh and rerun."
    if metric["value"] is None or metric["observations"] != metric["expected_periods"]:
        return (f"Check {name}: {metric['observations']} of {metric['expected_periods']} reporting periods have usable values. "
                "Verify dates and filters, import missing records and rerun before acting.")
    actual = amount(metric["value"], metric)
    if target and target["status"] == "missed":
        rule = "minimum" if target["direction"] == "at_least" else "limit"
        return (f"{name} was {actual} against a {rule} of {amount(target['value'], metric)}. "
                "Break down the same dates by channel, location or product where available. "
                "Check the largest gap against the previous period before changing the plan. Recheck at the next close.")
    if unusual:
        grain, points = unusual
        unit = {"daily": "day", "weekly": "week", "monthly": "month", "quarterly": "quarter"}.get(grain, "period")
        if len(points) == 1:
            period = f"on {points[0]['period']}" if grain == "daily" else f"for the {unit} starting {points[0]['period']}"
            return (f"Check the unusual {name} result {period} against the original records. "
                    "Verify missing or duplicate entries and events in that period before changing the plan. Rerun after corrections.")
        return (f"Check all {len(points)} unusual {unit}s for {name} in Anomaly detection. "
                "Verify the original records and look for events or recurring patterns before changing the plan.")
    if target and target["status"] == "met":
        return (f"{name} met its target ({actual} against {amount(target['value'], metric)}). "
                "Keep the current plan and recheck this target after the next comparable period.")
    if metric.get("change") is None:
        return f"Use {actual} for {name} as a baseline. Add the preceding period's records before comparing changes."
    if metric["change"] == 0:
        return f"{name} stayed at {actual}. Keep the plan steady and recheck after the next comparable period."
    return (f"{name} moved from {amount(metric['previous_value'], metric)} to {actual}. "
            "Compare the largest source records in both periods before changing the plan. "
            "Check whether the movement repeats at the next close.")


def higher_is_better(metric, target):
    if target:
        return target["direction"] == "at_least" and target["status"] != "not_assessed"
    # Never assume that increasing an arbitrary numeric column (returns,
    # cancellations, costs, etc.) would benefit the business.
    return normalize_metric_column_name(metric["metric_key"]) in {
        "net_sales", "sales", "revenue", "total_revenue", "gross_sales", "orders",
        "order_count", "service_orders", "purchases", "conversions", "leads", "profit",
    }


def input_step(report, metadata, targets, series, groups, history, relationship_definition):
    forecast = report.get("outcome_forecast") or {}
    inputs = (report["definition"].get("relationship_roles") or {}).get("inputs", [])
    if not inputs or not forecast:
        return None
    outcome = forecast["metric"]
    findings = [f for f in report["findings"] if f["id"] in report["included_findings"]]
    if not findings:
        return None
    finding = findings[0]
    source = metadata[finding["metric_a"]["id"]]
    coefficient = finding["coefficient"] if finding["eligible"] else None
    check = relationship_check(source, outcome, coefficient, finding["observations"])
    if forecast["status"] != "ready":
        return f"{check} {forecast['reason']}"
    grain = forecast["grain"]
    unit = "week" if grain == "weekly" else "day"
    if not higher_is_better(metadata[outcome["id"]], targets.get(outcome["id"])):
        return check
    input_ids = [f"{item['dataset_id']}:{item['metric_key']}" for item in inputs]
    excluded = flagged_periods(groups, {outcome["id"], *input_ids}, grain)
    if len(inputs) > 1:
        model = forecast.get("regression") or {}
        shift = model.get("spending_shift") or {}
        if model.get("status") != "ready":
            return f"{model.get('reason', '')} {check}".strip()
        if len(findings) != len(inputs):
            return "Review all selected input comparisons before testing a change. Do not infer a spending split from a subset."
        retry = None
        if excluded and (shift.get("status") == "ready" or any(item.get("scenario") for item in model["inputs"])):
            retry = refit_input_model(forecast, input_ids, metadata, series, relationship_definition, excluded)
            if retry.get("status") != "ready":
                return REVIEW_UNUSUAL
        note = RETAINED_SUPPORT if retry is not None else ""
        if shift.get("status") == "ready":
            down, up = shift["decrease"], shift["increase"]
            if down["id"] in targets or up["id"] in targets:
                return "Check both expense targets against your spending limits before testing a transfer. Do not override a target."
            if retry is not None:
                repeated = retry.get("spending_shift") or {}
                if (repeated.get("status") != "ready" or repeated["amount"] < shift["amount"] or
                        any(repeated[side][key] != shift[side][key] for side in ("decrease", "increase") for key in ("id", "lag", "before"))):
                    return REVIEW_UNUSUAL
            return (f"Same-budget spending test: only if these expenses are separate and directly relevant, "
                    f"move {amount(shift['amount'], shift)} per {unit}. Reduce {label(metadata[down['id']])} "
                    f"by {down['percent']:.1f}% to {amount(down['after'], shift)} and increase {label(metadata[up['id']])} "
                    f"by {up['percent']:.1f}% to {amount(up['after'], shift)}. Keep other spending fixed. "
                    f"The model reduced prediction error by {model['error_reduction_percent']:.1f}% on later periods. "
                    f"It estimates {amount(shift['outcome_change'], outcome)} more {outcome['label']} per {unit}, "
                    f"not included in the baseline. After {period_count(max(up['lag'], down['lag']), unit)}, "
                    f"compare actual {label(outcome)} and total costs with an unchanged group before continuing." + note)
        if shift:
            return f"{shift['reason']} Check both expense series against recorded purchases before moving money."
        for item in model["inputs"]:
            metric = metadata[item["metric"]["id"]]
            scenario = item.get("scenario")
            if (not scenario or not metric.get("expense_total") or not metric.get("currency")
                    or metric["currency"] in {"XXX", "XTS"} or metric["id"] in targets):
                continue
            before = scenario["input_reference"]
            after = before + scenario["input_change"]
            if min(before, after) <= 0 or round(before, 2) == round(after, 2):
                continue
            if retry is not None:
                repeated = next((row for row in retry["inputs"] if row["metric"]["id"] == metric["id"]), {})
                repeat_scenario = repeated.get("scenario") or {}
                if (repeated.get("lag") != item["lag"] or repeat_scenario.get("input_reference") != before or
                        repeat_scenario.get("input_change", 0) * scenario["input_change"] <= 0):
                    return REVIEW_UNUSUAL
            return (f"Test a 5% {'increase' if after > before else 'decrease'} in {label(metric)} from {amount(before, metric)} to {amount(after, metric)} "
                    f"per {unit} within your budget. The model improved predictions in both validation periods. "
                    f"Keep other inputs steady. After {period_count(item['lag'], unit)}, compare {label(outcome)} "
                    "and costs with an unchanged group before continuing." + note)
        return check
    if targets.get(outcome["id"], {}).get("status") == "met":
        return None
    if (coefficient is None or coefficient < .7 or finding["reliability"] != "passes_adjusted_test"
            or finding["timing_validation"]["status"] != "supported" or not finding["lag"]
            or finding["lead_metric"] != source["id"] or source["id"] in targets or source["id"] not in series
            or not source.get("expense_total") or not source.get("currency") or source["currency"] in {"XXX", "XTS"}):
        return check
    end = pd.Timestamp(forecast["history_end"])
    periods = pd.date_range(end=end, periods=16 if unit == "week" else 28, freq="W-MON" if unit == "week" else "D")
    values = series[source["id"]].set_index("period").value.reindex(periods)
    if values.isna().any():
        return f"Fill gaps in the recent {label(source)} history and repeat the comparison before changing spending."
    recent = values.iloc[-(7 if unit == "day" else 4):]
    spend_excluded = flagged_periods(groups, {source["id"]}, grain)
    if recent.index.isin(spend_excluded).any():
        return f"Verify unusual recent spending for {label(source)} before using it to size a test. Keep spending unchanged for now."
    supported = observed_test(values[~values.index.isin(spend_excluded)].tolist(), recent.tolist(), coefficient, finding["lag"], unit, source, outcome)
    if supported and excluded:
        overlaps = any(history[key].period.isin(excluded).any() for key in (source["id"], outcome["id"]) if key in history)
        if overlaps:
            return supported + RETAINED_SUPPORT if retains_positive_timing(finding, history, relationship_definition, excluded) else REVIEW_UNUSUAL
        return supported + " The flagged periods were outside the history used to check timing."
    return supported or (
        f"Keep {label(source)} unchanged. The relationship was strong (r={coefficient:+.2f}), but recent "
        f"spending {'excluding flagged periods ' if spend_excluded else ''}does not support a 5% or 10% increase. Verify that spending is positive and at least three "
        f"of the last {period_count(len(values), unit)} reached the proposed level before testing.")


def action_plan(report, metadata, series, *, history, relationship_definition, unavailable=False):
    metrics = {metric["id"]: metric for metric in report["metrics"]}
    targets = {item["metric_id"]: item for item in
               (report.get("weekly_target_assessments") or report.get("metric_target_assessments", []))}
    groups = list(anomaly_groups(report))
    unusual = {key: (grain, points) for key, grain, points in groups}
    missing = [key for key, metric in metrics.items() if metric.get("currency_unresolved")
               or metric["value"] is None or metric["observations"] < metric["expected_periods"]]
    missed = [key for key, item in targets.items() if item["status"] == "missed"]
    steps = {key: metric_step(metrics[key], targets.get(key), unusual.get(key))
             for key in dict.fromkeys([*missing, *missed, *unusual, *targets]) if key in metrics}
    forecast = report.get("outcome_forecast") or {}
    key = forecast.get("metric", {}).get("id")
    if key in metrics and not (missing or unavailable) and report["status"] == "ready":
        step = input_step(report, metadata, targets, series, groups, history, relationship_definition)
        if step:
            steps = {key: (steps[key] + " " if key in missed or key in unusual else "") + step, **{k: v for k, v in steps.items() if k != key}}
        elif forecast["status"] == "ready" and key not in steps:
            unit = "week" if forecast["grain"] == "weekly" else "day"
            first = forecast["points"][0]
            steps[key] = (f"Compare actual {label(metrics[key])} for the {unit} starting {first['period']} "
                          f"with the forecast of {amount(first['value'], metrics[key])} as it closes. "
                          "Check any gap against your records before changing the plan.")
        elif forecast["status"] == "unavailable":
            steps.setdefault(key, forecast["reason"])
    return steps
