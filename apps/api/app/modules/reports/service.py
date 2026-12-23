"""Shared, deterministic evidence for interactive and scheduled reports."""

from datetime import date, datetime, timedelta, timezone
import json
import math
from zoneinfo import ZoneInfo

import pandas as pd

from app.modules.correlation.catalog import metric_catalog, normalize_dates, prepare_series, reporting_timezone
from app.modules.correlation.engine import adjust_bh, metric_id
from app.modules.datasets.services.curated_metric_analytics import aggregate_metric, frame_policy
from app.modules.datasets.services.joins import _bucket_dates, _infer_explicit_year, _parse_dates
from app.modules.datasets.services.numeric import coerce_numeric_series
from app.modules.datasets.services.dimension_filters import apply_dimension_filter
from .catalog import prepare_report_source, require_report_sources
from .anomalies import anomaly_summary, detect_report_metric, historical_start
from .decision_drafts import is_report_decision_draft
from .metric_targets import assess_metric_targets, assess_weekly_targets
from .next_steps import action_plan, metric_step
from .relationships import compute_report_pair, direction_lookup, normalize_pair_directions, report_pairs, report_test_count
from .outcome_forecast import HORIZONS, MAX_INPUTS, build_outcome_forecast, forecast_window
from .spending_shift import is_expense_total
from .revenue_breakdown import is_revenue_total
from .schemas import MINIMUM_REPORT_OBSERVATIONS
from .impact import evaluate_impact, impact_facts, is_impact_report
from app.modules.decisions.duplicates import canonical_decisions


def finite(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def complete_week(today=None):
    today = today or datetime.now(ZoneInfo(reporting_timezone())).date()
    end = today - timedelta(days=today.weekday() + 1)
    return {"start": str(end - timedelta(days=6)), "end": str(end)}


def previous_window(window):
    start, end = date.fromisoformat(window["start"]), date.fromisoformat(window["end"])
    days = (end - start).days + 1
    return {"start": str(start - timedelta(days=days)), "end": str(start - timedelta(days=1))}


def report_dates(frame, column, zone):
    normalized = normalize_dates(frame[column], zone)
    buckets = _parse_dates(normalized, reference_year=_infer_explicit_year(frame[column]))
    # Shared legacy parsing normalizes to midnight; retain intraday ordering for LAST.
    instants = pd.to_datetime(normalized, errors="coerce", format="mixed")
    return buckets + (instants - instants.dt.normalize()).fillna(pd.Timedelta(0))


def scoped_frame(frame, column, window, zone):
    dates = report_dates(frame, column, zone)
    valid = (dates >= pd.Timestamp(window["start"])) & (dates < pd.Timestamp(window["end"]) + pd.Timedelta(days=1))
    return frame.loc[valid].copy(), dates.loc[valid]


def period_index(window, grain):
    endpoints = _bucket_dates(pd.Series(pd.to_datetime([window["start"], window["end"]])), grain)
    return pd.date_range(endpoints.iloc[0], endpoints.iloc[-1], freq={"daily": "D", "weekly": "W-MON", "monthly": "MS", "quarterly": "QS"}[grain])


def metric_value(frame, dates, reference):
    key, aggregation = reference["metric_key"], reference["aggregation"]
    policy = frame_policy(frame)
    if frame.empty:
        return None
    if policy and aggregation == "policy":
        descriptor = policy["descriptors"][key]
        if descriptor["aggregation"] == "LAST":
            frame = frame.loc[dates.sort_values(kind="stable").index]
        return finite(aggregate_metric(frame, descriptor))
    values = coerce_numeric_series(frame[key]).replace([float("inf"), -float("inf")], float("nan"))
    if not values.notna().any():
        return None
    if aggregation == "last":
        ordered = pd.DataFrame({"date": dates, "value": values}).dropna().sort_values("date")
        return finite(ordered.value.iloc[-1]) if not ordered.empty else None
    operation = {"sum": lambda: values.sum(min_count=1), "avg": values.mean, "min": values.min,
                 "max": values.max, "count": values.count}[aggregation]
    return finite(operation())


def prepare_report_series(frames, references, definition):
    result, source_groups = {}, {}
    for reference in references:
        source_groups.setdefault((reference["dataset_id"], reference["date_column"]), []).append(reference)
    # Share date work across metrics, retaining only one scoped source at a time.
    for (identity, column), group in source_groups.items():
        dataset, original = frames[identity]
        if frame_policy(original):
            dates = report_dates(original, column, definition["reporting_timezone"])
            ordered = original.loc[dates.sort_values(kind="stable").index].copy()
            result.update(prepare_series({identity: (dataset, ordered)}, group, definition)[0])
            continue
        frame, dates = scoped_frame(original, column, definition["date_range"], definition["reporting_timezone"])
        periods = _bucket_dates(dates, definition["grain"])
        for reference in group:
            values = coerce_numeric_series(frame[reference["metric_key"]]).replace([float("inf"), -float("inf")], float("nan"))
            working = pd.DataFrame({"period": periods, "date": dates, "value": values}).sort_values("date")
            groups = working.groupby("period", sort=True).value
            aggregation = reference["aggregation"]
            grouped = groups.sum(min_count=1) if aggregation == "sum" else groups.agg({"avg": "mean"}.get(aggregation, aggregation))
            # Empty values are not zero, including when the selected operation is count.
            grouped = grouped.where(groups.count() > 0)
            result[metric_id(reference)] = grouped.rename("value").reset_index()
    return result


def weekly_coverage(daily, periods):
    return daily.value.notna().groupby(_bucket_dates(daily.period, "weekly")).sum().reindex(periods, fill_value=0)


def prepare_complete_weeks(frames, references, definition):
    weeks = prepare_report_series(frames, references, {**definition, "grain": "weekly"})
    days = prepare_report_series(frames, references, {**definition, "grain": "daily"})
    for key, points in weeks.items():
        # A missing day is not zero activity. Never train on a partial weekly total.
        points["value"] = points.value.where(weekly_coverage(days[key], points.period).to_numpy() == 7)
    return weeks


def report_anomalies(frames, references, definition, metadata, *, anchor=None, whole_week=False):
    window = definition["date_range"]
    start = historical_start(anchor or window["start"])
    history_definition = {**definition, "date_range": {"start": start, "end": window["end"]}}
    available = [reference for reference in references if metric_id(reference) in metadata]
    points = prepare_report_series(frames, available, history_definition) if available else {}
    daily = prepare_report_series(frames, available, {**history_definition, "grain": "daily"}) if whole_week and available else {}
    periods = period_index(history_definition["date_range"], definition["grain"])
    results = []
    for reference in references:
        key = metric_id(reference)
        if key not in points:
            descriptor = {**reference, "id": key, "dataset_label": f"Dataset {reference['dataset_id']}", "label": reference["metric_key"]}
            empty = pd.DataFrame({"period": pd.DatetimeIndex([]), "value": pd.Series(dtype=float)})
            missing = detect_report_metric(empty, descriptor, window, definition["grain"], definition.get("seasonal_business", False), anchor,
                                           include_assessments=whole_week)
            missing["warnings"] = ["The selected dataset is unavailable; this metric could not be assessed."]
            results.append(missing)
            continue
        values = points[key].set_index("period").reindex(periods).rename_axis("period").reset_index()
        incomplete = 0
        if whole_week:
            # Compare complete weeks only. Missing dates cannot become implicit zeros.
            days = daily[key]
            coverage = weekly_coverage(days, periods)
            incomplete = int(((coverage < 7) & (periods >= pd.Timestamp(start)) & values.value.notna().to_numpy()).sum())
            values["value"] = values.value.where(coverage.to_numpy() == 7)
        result = detect_report_metric(values, metadata[key], window, definition["grain"],
                                      definition.get("seasonal_business", False), anchor, include_assessments=whole_week)
        if incomplete:
            result["warnings"].append("Weeks without observations for all seven dates are excluded from the whole-week assessment; missing dates are not assumed to be zero.")
        results.append(result)
    return anomaly_summary(results, definition.get("seasonal_business", False), window, anchor)


def build_report(frames, definition, *, unavailable=None, history_anchor=None, impact_definition=None,
                 summary_grain=None, relationship_history_end=None, include_whole_week=False, weekly_intelligence=False):
    """Frames must already be authorized; source data and selections are never changed."""
    definition = {**definition, "pair_directions": normalize_pair_directions(definition.get("pair_directions"))}
    selected_datasets = {reference["dataset_id"] for reference in definition["metrics"]}
    require_report_sources(dataset for identity, (dataset, _) in frames.items() if identity in selected_datasets)
    single = definition.get("scope", "multi") == "single"
    relationships = not single and not definition.get("impact") and definition.get("include_relationships", True)
    detect_anomalies = definition.get("include_anomalies", True)
    if report_test_count(definition) > 1000:
        raise ValueError("Reports support at most 1,000 pair-lag tests")
    frames = {identity: prepare_report_source(dataset, frame) for identity, (dataset, frame) in frames.items()}
    window, analysis_grain, references = definition["date_range"], definition["grain"], definition["metrics"]
    grain = summary_grain or analysis_grain
    zone = definition.get("reporting_timezone") or reporting_timezone()
    roles = definition.get("relationship_roles") or {}
    if weekly_intelligence:
        definition = {**definition, "reporting_timezone": zone}
    previous = previous_window(window)
    metadata, series, metrics, warnings = {}, {}, [], list(unavailable or [])
    catalogs = {identity: metric_catalog(dataset, frame) for identity, (dataset, frame) in frames.items()}
    for selection in definition.get("dimension_filters", []):
        identity = selection["dataset_id"]
        if identity in frames:
            dataset, frame = frames[identity]
            frames[identity] = dataset, apply_dimension_filter(
                dataset, frame, selection,
                metrics=[item["metric_key"] for item in references if item["dataset_id"] == identity],
            )
    usable = []
    for reference in references:
        identity = reference["dataset_id"]
        if identity not in frames:
            continue
        dataset, original = frames[identity]
        catalog = catalogs[identity]
        descriptor = next((item for item in catalog["metrics"] if item["metric_key"] == reference["metric_key"]), None)
        if descriptor is None or reference["date_column"] not in catalog["date_columns"] or descriptor["aggregation"] != reference["aggregation"]:
            raise ValueError("Choose an available, explicitly selected metric with its approved date and aggregation policy")
        usable.append(reference)
        identity_key = metric_id(reference)
        metadata[identity_key] = {**reference, **descriptor, "id": identity_key, "dataset_label": dataset.file_name, "connector": dataset.source_type}

    actual_definition = {**definition, "grain": grain, "metrics": usable, "reporting_timezone": zone}
    prior_series = {}
    if usable:
        series = prepare_report_series(frames, usable, actual_definition)
        prior_series = prepare_report_series(frames, usable, {**actual_definition, "date_range": previous})
        for points in series.values():
            points["value"] = pd.to_numeric(points["value"], errors="coerce").replace([float("inf"), -float("inf")], float("nan"))
    expected = period_index(window, grain)
    previous_expected = period_index(previous, grain)
    scoped = {}
    for reference in usable:
        key = metric_id(reference)
        source = (reference["dataset_id"], reference["date_column"])
        if source not in scoped:
            _, frame = frames[source[0]]
            scoped[source] = (scoped_frame(frame, source[1], window, zone),
                              scoped_frame(frame, source[1], previous, zone))
        (current_frame, dates), (prior_frame, prior_dates) = scoped[source]
        value, prior = metric_value(current_frame, dates, reference), metric_value(prior_frame, prior_dates, reference)
        delta = finite(value - prior) if value is not None and prior is not None else None
        percent = finite(delta / abs(prior) * 100) if delta is not None and prior != 0 else None
        points = series[key]
        observed = set(points.loc[points.value.notna(), "period"])
        missing = len(set(expected) - observed)
        prior_points = prior_series[key]
        prior_observed = set(prior_points.loc[prior_points.value.notna(), "period"])
        prior_missing = len(set(previous_expected) - prior_observed)
        quality = []
        if missing:
            quality.append(f"{missing} of {len(expected)} reporting periods have no usable observation; missing data is not treated as zero.")
        if prior is None:
            quality.append("No usable previous-period baseline.")
        if prior_missing:
            quality.append(f"Previous-period coverage: {len(prior_observed)}/{len(previous_expected)} periods. Percentage comparison is withheld.")
        if missing or prior_missing:
            delta = percent = None
        if dates.empty:
            quality.append("No observations in this reporting window.")
        elif dates.max().date() < date.fromisoformat(window["end"]):
            quality.append(f"Latest observation in the window: {dates.max().date()}.")
        if metadata[key].get("currency_unresolved"):
            quality.append("Currency could not be established; no currency conversion is assumed.")
        metrics.append({**metadata[key], "value": value, "previous_value": prior, "change": delta, "change_percent": percent,
                        "observations": len(observed), "expected_periods": len(expected), "warnings": quality,
                        "previous_observations": len(prior_observed), "previous_expected_periods": len(previous_expected),
                        "trend": [{"period": str(period.date()), "value": finite(value)}
                                  for period, value in points.set_index("period").value.reindex(expected).items()]})
    scoped.clear()

    anomalies = report_anomalies(frames, references, actual_definition, metadata, anchor=history_anchor) if detect_anomalies else None
    weekly_anomalies = report_anomalies(frames, references, {**actual_definition, "grain": "weekly"}, metadata,
                                       anchor=history_anchor, whole_week=True) if detect_anomalies and include_whole_week else None

    # Relationship history is separate from the reporting window: interactive
    # reports use at least 90 days; scheduled reviews use a rolling three years.
    history = {"start": historical_start(history_anchor) if history_anchor else str(min(date.fromisoformat(window["start"]), date.fromisoformat(window["end"]) - timedelta(days=89))), "end": relationship_history_end or window["end"]}
    relationship_definition = {**actual_definition, "grain": analysis_grain, "date_range": history,
                               "filters": {**definition["filters"], "minimum_observations": max(MINIMUM_REPORT_OBSERVATIONS, definition["filters"]["minimum_observations"])}}
    pairs = report_pairs(definition, usable)
    if weekly_intelligence and not roles:
        from .intelligence import select_investigation_pairs
        pairs, investigation_warnings = select_investigation_pairs(metrics, pairs, weekly_anomalies)
        warnings.extend(investigation_warnings)
    relationship_metrics = {metric_id(item) for pair in pairs for item in pair}
    prepare_history = prepare_complete_weeks if weekly_intelligence and roles else prepare_report_series
    historical = prepare_history(frames, [item for item in usable if metric_id(item) in relationship_metrics], relationship_definition) if pairs and not single else {}
    history_periods = period_index(history, analysis_grain) if historical else pd.DatetimeIndex([])
    if history_anchor and analysis_grain == "weekly":
        history_periods = history_periods[history_periods >= pd.Timestamp(history["start"])]
    for identity, points in list(historical.items()):
        points["value"] = pd.to_numeric(points["value"], errors="coerce").replace([float("inf"), -float("inf")], float("nan"))
        # Retain missing calendar buckets so the existing shift primitive moves
        # exactly k calendar periods, then discards unavailable pairs, not dates.
        historical[identity] = points.set_index("period").reindex(history_periods).rename_axis("period").reset_index()
    rows, directions = [], direction_lookup(definition)
    for left, right in pairs:
        rows.extend(compute_report_pair(metadata[metric_id(left)], metadata[metric_id(right)], historical, relationship_definition, directions))
    adjusted = adjust_bh([row["p_value"] for row in rows]) if rows else []
    findings = []
    for row, adjusted_p in zip(rows, adjusted):
        if not row["selected"]:
            continue
        left, right = metadata[row["metric_a"]], metadata[row["metric_b"]]
        coefficient = row["coefficient"]
        flags = [flag for flag in row["flags"] if flag != "lag_uses_shared_periods"]
        direction_established = bool(row.get("direction_suggestion", {}).get("direction"))
        if not direction_established:
            flags.append("lead_direction_not_established")
        if row["lag"]:
            flags.append("calendar_aligned_lag")
        if historical[row["metric_a"]].value.isna().any() or historical[row["metric_b"]].value.isna().any():
            flags.append("incomplete_shared_history")
        strength = "unavailable" if coefficient is None else "strong" if abs(coefficient) >= .7 else "moderate" if abs(coefficient) >= .4 else "weak"
        reliable = (row["eligible"] and abs(coefficient or 0) >= definition["filters"]["minimum_abs_coefficient"]
                    and adjusted_p is not None and adjusted_p <= .05)
        if coefficient is None or not row["eligible"]:
            interpretation = f"Insufficient matched history or variation to establish a usable relationship between {left['label']} and {right['label']}."
        else:
            direction = "positive" if coefficient >= 0 else "negative"
            lead = left if row["lead_metric"] == left["id"] else right
            follow = right if lead is left else left
            timing = "in the same period" if not row["lag"] else f"when {lead['dataset_label']} / {lead['label']} precedes {follow['dataset_label']} / {follow['label']} by {row['lag']} calendar {analysis_grain} periods"
            interpretation = f"Observed {strength} {direction} association {timing} (r={coefficient:.2f}, {row['observations']} matched periods). "
            interpretation += "This is historical association, not attribution, a purchase-conversion delay, or proof of causation."
            if not reliable:
                interpretation += " Treat this finding as exploratory; adjusted significance is unavailable or not established."
        findings.append({"id": f"{row['metric_a']}|{row['metric_b']}|{row['lag']}", "metric_a": left, "metric_b": right,
                         "coefficient": coefficient, "lag": row["lag"], "lag_unit": f"calendar {analysis_grain} periods",
                         "lead_metric": row["lead_metric"], "observations": row["observations"], "eligible": row["eligible"],
                         "adjusted_p_value": adjusted_p, "reliability": "passes_adjusted_test" if reliable else "exploratory" if row["eligible"] else "insufficient",
                         "warnings": flags, "interpretation": interpretation, "history_window": history,
                         "evidence": row["evidence"], "direction_suggestion": row.get("direction_suggestion")})
        findings[-1]["business_summary"] = relationship_summary(findings[-1], analysis_grain)
        from .timing_validation import validate_timing
        findings[-1]["timing_validation"] = validate_timing(
            left, right, historical, relationship_definition, row, "b_leads_a" if row["lead_metric"] == right["id"] else "a_leads_b") if reliable and direction_established else {
                "status": "unavailable", "message": "A dependable leader has not been established." if not direction_established else "The relationship did not pass the report's reliability checks."}
    findings.sort(key=lambda item: (item["eligible"], abs(item["coefficient"] or 0)), reverse=True)
    outcome_forecast = None
    forecast_metadata, forecast_series = dict(metadata), {}
    forecast_outcome = definition.get("forecast_outcome") or roles.get("outcome")
    if forecast_outcome and not definition.get("impact"):
        outcome_id = metric_id(forecast_outcome)
        input_ids = [metric_id(item) for item in roles.get("inputs", [])]
        forecast_history = None
        if analysis_grain in HORIZONS:
            forecast_history = forecast_window(window["end"], analysis_grain, history_anchor or datetime.now(ZoneInfo(zone)).date())
            needed = {outcome_id, *input_ids} if len(input_ids) <= MAX_INPUTS else {outcome_id}
            prepare_forecast = prepare_complete_weeks if weekly_intelligence else prepare_report_series
            forecast_series = prepare_forecast(frames, [item for item in usable if metric_id(item) in needed],
                                               {**actual_definition, "date_range": forecast_history, "grain": analysis_grain})
        for key in input_ids:
            if key in metadata:
                metric = metadata[key]
                forecast_metadata[key] = {**metric, "expense_total": is_expense_total(metric, frame_policy(frames[metric["dataset_id"]][1]))}
        if outcome_id in metadata:
            metric = metadata[outcome_id]
            forecast_metadata[outcome_id] = {**metric, "revenue_total": is_revenue_total(metric, frame_policy(frames[metric["dataset_id"]][1]))}
        outcome_forecast = build_outcome_forecast(forecast_series, outcome_id, input_ids, forecast_metadata,
                                                 {**actual_definition, "grain": analysis_grain, "date_range": window}, forecast_history,
                                                 require_complete_weeks=weekly_intelligence)
    # Older impact snapshots may still contain correlation finding selections.
    requested = definition.get("included_findings") if relationships else None
    if requested is not None:
        unknown = set(requested) - {finding["id"] for finding in findings}
        if unknown:
            raise ValueError("A selected finding is not part of this analysis")
    selected = [finding for finding in findings if requested is None or finding["id"] in requested]
    dataset_count = len({metric["dataset_id"] for metric in metrics if metric["value"] is not None})
    required_datasets = 1 if single else 2
    if single and dataset_count < 1:
        warnings.append("The selected dataset has no usable observations in the report window.")
    elif not single and dataset_count < 2:
        warnings.append("Cross-dataset coverage is insufficient: at least two datasets need usable observations in the report window.")
    if any(metric["observations"] < metric["expected_periods"] for metric in metrics):
        warnings.append("Some selected metrics have gaps in this report's dates. Check their coverage notes.")
    if any(metric["change_percent"] is None for metric in metrics):
        warnings.append("A previous-period comparison is unavailable for some metrics. This does not by itself prevent the business impact assessment."
                        if definition.get("impact") else
                        "A previous-period comparison is unavailable for some metrics. This does not by itself prevent a relationship or business-change analysis." if relationships else
                        "A previous-period comparison is unavailable for some metrics. Their available totals and unusual-change checks are shown separately." if detect_anomalies else
                        "A previous-period comparison is unavailable for some metrics. Their available totals are shown separately.")
    movements = sorted((metric for metric in metrics if metric["change_percent"] is not None), key=lambda item: abs(item["change_percent"]), reverse=True)
    observations = [f"{metric['dataset_label']} / {metric['label']}: {metric['change_percent']:+.1f}% versus the previous comparable period."
                    for metric in movements[:6]]
    contrasts = []
    for left, right in report_pairs(definition, movements):
        if left["change_percent"] * right["change_percent"] < 0:
            contrasts.append(f"{left['dataset_label']} / {left['label']} and {right['dataset_label']} / {right['label']} moved in opposite directions. Check channel mix, timing and source coverage before attributing the difference to an intervention.")
    actions = []
    impact = None
    if definition.get("impact"):
        study_definition = {**actual_definition, **(impact_definition or {}), "reporting_timezone": zone}
        study = study_definition["impact"]
        role_ids = {metric_id(study["outcome"]), metric_id(study["comparison"])}
        study_references = [item for item in usable if metric_id(item) in role_ids]
        study_metadata = {key: dict(value) for key, value in metadata.items() if key in role_ids}
        for reference in study_references:
            policy = frame_policy(frames[reference["dataset_id"]][1])
            study_metadata[metric_id(reference)]["additive"] = reference["aggregation"] in {"sum", "count"} or bool(
                policy and reference["aggregation"] == "policy" and policy["descriptors"][reference["metric_key"]]["aggregation"] == "SUM")
        impact = evaluate_impact(prepare_report_series(frames, study_references, study_definition), study_definition, study_metadata)
        actions = impact["next_steps"]
    selected_ids = [finding["id"] for finding in selected]
    result = {"name": definition["name"], "business_question": definition["business_question"],
            "definition": {**definition, "included_findings": selected_ids},
            "report_version": "single_dataset_report.v1" if single else "cross_dataset_report.v1",
            "window": window, "previous_window": previous, "history_window": history, "grain": grain, "analysis_grain": analysis_grain,
            "dataset_count": dataset_count, "status": "ready" if dataset_count >= required_datasets else "limited_coverage",
            "analysis_source": "deterministic", "generated_at": datetime.now(timezone.utc).isoformat(),
            "metrics": metrics, "findings": findings, "included_findings": selected_ids,
            **({"anomaly_analysis": anomalies} if anomalies is not None else {}),
            **({"weekly_anomaly_analysis": weekly_anomalies} if weekly_anomalies is not None else {}),
            "impact_analysis": impact,
            **({"outcome_forecast": outcome_forecast} if outcome_forecast is not None else {}),
            "observations": observations, "contrasts": contrasts[:5], "recommendations": actions, "warnings": warnings,
            "limitations": impact["limitations"] if impact else ["Missing observations remain unavailable and are not zero-filled.",
                            "An unusual change is not proof of its cause. Check source quality and business context.",
                            "No attribution, currency conversion, profit or ROAS is inferred from unrelated totals."] if not relationships else
                           ["Association does not establish causation. Shared seasonality and other channels may explain co-movement.",
                            "Report lag tests use calendar-aligned periods. Missing observations remain unavailable and are not zero-filled.",
                            "No attribution, currency conversion, profit or ROAS is inferred from unrelated totals.",
                            "Time-series autocorrelation and shared seasonal patterns can overstate statistical significance.",
                            "Different datasets can contain duplicated or mathematically related measures; a cross-dataset correlation is not automatically independent evidence.",
                            "Significance is adjusted across tested pairs and lags, but is not a causal or out-of-sample validation."],
            "decisions": []}
    if targets := definition.get("metric_targets"):
        result["metric_target_assessments"] = assess_metric_targets(
            targets, metrics, {identity: catalog["dataset_label"] for identity, catalog in catalogs.items()},
        )
    if targets := definition.get("weekly_targets"):
        result["weekly_target_assessments"] = assess_weekly_targets(
            targets, metrics, {identity: catalog["dataset_label"] for identity, catalog in catalogs.items()},
        )
    if weekly_intelligence:
        result["source_quality"] = []
        for identity, catalog in catalogs.items():
            columns = {item["date_column"] for item in usable if item["dataset_id"] == identity}
            for column in sorted(columns):
                dates = report_dates(frames[identity][1], column, zone).dropna()
                latest = str(dates.max().date()) if not dates.empty else None
                result["source_quality"].append({"dataset_id": identity, "dataset_label": catalog["dataset_label"],
                    "date_column": column, "latest_observation": latest,
                    "policy_issues": catalog["metric_issues"],
                    "warnings": [f"{catalog['dataset_label']}: latest available observation is {latest or 'unavailable'}; the report week ends {window['end']}."]
                    if not latest or latest < window["end"] else []})
    if not impact:
        plan = action_plan(result, forecast_metadata, forecast_series, unavailable=bool(unavailable),
                           history=historical, relationship_definition=relationship_definition)
        result["action_plan"] = plan
        result["recommendations"] = list(plan.values())[:5] or [metric_step(m) for m in (movements or metrics)[:3]]
        if unavailable:
            result["recommendations"].insert(0, "Restore the unavailable sources in Datasets and rerun the same dates before changing the plan.")
    return result


def report_analysis_facts(report):
    """Bounded selected evidence, without raw rows, training arrays or trend series."""
    facts = {key: report[key] for key in ("business_question", "window", "previous_window", "history_window", "status",
                                        "observations", "contrasts", "warnings", "limitations")}
    facts["metrics"] = [{key: value for key, value in item.items() if key != "trend"} for item in report["metrics"]]
    facts["dimension_filters"] = report["definition"].get("dimension_filters", [])
    facts["summary_grouping"] = report["grain"]
    facts["analysis_grouping"] = report.get("analysis_grain", report["grain"])
    facts["anomaly_detection"] = "included" if report["definition"].get("include_anomalies", True) else "not_requested"
    facts["relationship_analysis"] = "not_requested" if report["definition"].get("include_relationships") is False or report["definition"].get("scope") == "single" or is_impact_report(report) else "included"
    if roles := report["definition"].get("relationship_roles"):
        facts["relationship_roles"] = roles
    if forecast := report.get("outcome_forecast"):
        outlook = {key: forecast[key] for key in ("metric", "status", "grain", "reason", "history_end",
                  "forecast_average", "recent_average") if key in forecast}
        if points := forecast.get("points"):
            outlook.update(periods=len(points), first_period=points[0]["period"], last_period=points[-1]["period"])
        if model := forecast.get("regression"):
            outlook["input_model"] = {key: model[key] for key in ("status", "reason", "error_reduction_percent",
                                      "validation_periods", "revenue_breakdown") if key in model}
            if model["status"] == "ready":
                if shift := model.get("spending_shift"):
                    outlook["input_model"]["spending_shift"] = shift
                outlook["input_model"]["inputs"] = [
                    {"metric": item["metric"], "lag": item["lag"], "predictive_share_percent": item["share"],
                     **({"candidate_test": item["scenario"]} if "scenario" in item else {})}
                    for item in model["inputs"][:MAX_INPUTS]]
        facts["outcome_forecast"] = outlook
    facts["findings"] = [] if is_impact_report(report) else [
        {key: value for key, value in item.items() if key != "evidence"}
        for item in report["findings"] if item["id"] in report["included_findings"]][:10]
    if report.get("impact_analysis"):
        facts["limitations"] = report["impact_analysis"]["limitations"]
    for key in ("anomaly_analysis", "weekly_anomaly_analysis"):
        analysis = report.get(key)
        if not analysis:
            continue
        facts[key] = {
            **{key: value for key, value in analysis.items() if key != "metrics"},
            "metrics": [{key: value for key, value in item.items() if key not in {"baselines", "anomalies", "assessments"}}
                        | {"anomalies": item["anomalies"][:7]}
                        | ({"assessments": item["assessments"][:7]} if "assessments" in item else {}) for item in analysis["metrics"]],
        }
    if report.get("impact_analysis"):
        facts["impact_analysis"] = impact_facts(report["impact_analysis"])
    return facts


def report_summary(report):
    if report.get("impact_analysis"):
        return " ".join(report["impact_analysis"][key] for key in ("headline", "summary"))
    movements = report["observations"] + report["contrasts"]
    if movements:
        return " ".join(movements[:3])
    selected = set(report["included_findings"])
    findings = [item for item in report["findings"] if item["id"] in selected and item["eligible"]]
    if findings:
        return " ".join(item.get("business_summary") or relationship_summary(item, report.get("analysis_grain", report["grain"])) for item in findings[:2])
    if any(report.get(key, {}).get("anomaly_count") for key in ("anomaly_analysis", "weekly_anomaly_analysis")):
        return "Some selected results changed unusually. Check the unusual changes below before deciding what to do."
    if (report.get("outcome_forecast") or {}).get("status") == "ready":
        return "No historical change or relationship met the checks for this summary. The forecast is a separate projection, not an observed change."
    return "There is not enough comparable history to explain these results yet. Check the dates and missing-data notes below."


def relationship_summary(finding, grain):
    left, right = finding["metric_a"], finding["metric_b"]
    names = f"{left['dataset_label']} / {left['label']} and {right['dataset_label']} / {right['label']}"
    if not finding["eligible"] or finding["coefficient"] is None:
        return f"We need more matching history or more variation to explain the pattern between {names}."
    coefficient = finding["coefficient"]
    if abs(coefficient) < .3:
        return f"There was no clear pattern of {names} moving together."
    pattern = "tended to rise and fall together" if coefficient >= 0 else "tended to move in opposite directions"
    text = f"{names} {pattern}. "
    if finding["lag"]:
        leader = left if finding["lead_metric"] == left["id"] else right
        unit = {"daily": "days", "weekly": "weeks", "monthly": "months", "quarterly": "quarters"}[grain]
        text += f"The pattern was strongest with {leader['label']} {finding['lag']} {unit} ahead. "
    text += "This is a pattern worth checking, not evidence that one caused the other."
    if finding["reliability"] != "passes_adjusted_test":
        text += " The pattern is not clear enough to rely on by itself."
    return text


def decisions_for_report(db, workspace, dataset_ids, report_id=None):
    from app.modules.decisions.models import Decision
    # Sharing datasets is not an explicit link to a report or a decision version.
    if not report_id:
        return []
    result = []
    for item in db.query(Decision).filter(Decision.workspace_id == workspace, canonical_decisions()).order_by(Decision.created_at.desc(), Decision.id.desc()).yield_per(100):
        evidence_ids = set(item.evidence_dataset_ids or [item.dataset_id])
        if not evidence_ids or not evidence_ids.issubset(dataset_ids):
            continue
        try:
            context = json.loads(item.recommendation_context or "{}")
        except (TypeError, ValueError):
            context = {}
        if not isinstance(context, dict):
            context = {}
        if context.get("report_id") != report_id:
            continue
        if is_report_decision_draft(item):
            continue
        result.append(report_decision_record(item, report_id))
        if len(result) == 20:
            break
    return result


def report_decision_record(item, report_id=None):
    return {"id": item.id, "report_id": report_id, "is_draft": is_report_decision_draft(item), "title": item.title, "action": item.action, "status": item.status,
            "owner_user_id": item.owner_user_id, "expected_outcome": item.expected_outcome,
            "actual_outcome": item.actual_outcome, "outcome_status": item.outcome_status,
            "review_date": item.review_date.isoformat() if item.review_date else None,
            "baseline": item.outcome_baseline_value, "measured_value": item.outcome_measured_value,
            "change_percent": item.outcome_delta_percent}


def legacy_decision_drafts(db, workspace, dataset_ids, report_id=None):
    from app.modules.decisions.models import Decision
    from sqlalchemy import func

    if len(dataset_ids) < 2:
        return []
    query = db.query(Decision).filter(Decision.workspace_id == workspace, Decision.status == "planned", canonical_decisions())
    query = query.order_by(func.coalesce(Decision.updated_at, Decision.created_at).desc(), Decision.id.desc())
    for item in query.yield_per(100):
        # A source-only draft is not a report link or a completed decision.
        evidence_ids = {item.dataset_id, *(item.evidence_dataset_ids or [])}
        if evidence_ids != dataset_ids or not is_report_decision_draft(item):
            continue
        try:
            context = json.loads(item.recommendation_context or "{}")
        except (TypeError, ValueError):
            context = {}
        linked_report = context.get("report_id") if isinstance(context, dict) else None
        if linked_report and linked_report != report_id:
            continue
        return [{**report_decision_record(item, linked_report), "evidence_dataset_ids": sorted(evidence_ids)}]
    return []


def attach_report_decisions(report, db, workspace, dataset_ids, report_id=None):
    report["decisions"] = decisions_for_report(db, workspace, dataset_ids, report_id)
    report["decision_drafts"] = [] if any(item["status"] != "archived" for item in report["decisions"]) else legacy_decision_drafts(db, workspace, dataset_ids, report_id)
