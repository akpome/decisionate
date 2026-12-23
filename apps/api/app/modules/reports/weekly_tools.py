"""Weekly analyses reuse approved setups and calculators, never their old result snapshots."""

from datetime import date, datetime, timedelta
import json
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from app.modules.budget_planner.schemas import BudgetDefinition, selections
from app.modules.correlation.catalog import using_report_timezone
from app.modules.correlation.schemas import DateRange
from app.modules.correlation.service import digest
from app.modules.performance.growth_schemas import definition_adapter, references
from .weekly import report_source_ids

LABELS = {"return": "Return on spend", "profit": "Profitability", "product_sales": "Product sales",
          "retention": "Customer retention", "conversion": "Sales conversion", "cashflow": "Cash flow planning",
          "spending": "Spending Tests", "impact": "Business impact"}


def resolve_selection(db, user, workspace, tool):
    """Bind the saved setup to this workspace and pin its sources for the job and history."""
    kind, key = tool["kind"], tool["setup_id"]
    if kind == "spending":
        from app.modules.budget_planner.router import allowed_plan
        record = allowed_plan(db, key, user, workspace)
        setup = BudgetDefinition.model_validate_json(record.definition)
        ids = {ref.dataset_id for ref in selections(setup)}
    elif kind == "impact":
        from .router import allowed_report
        from .decision_reviews import bind_decision_review
        record = allowed_report(db, key, user, workspace)
        setup = json.loads(record.definition)
        if not setup.get("impact") or setup.get("weekly_tools"):
            raise HTTPException(422, "Select a saved Business impact assessment linked to a decision.")
        bind_decision_review(db, setup, user, workspace, required=True, editable=True)
        ids = report_source_ids(setup)
    else:
        from app.modules.performance.router import allowed_analysis
        record = allowed_analysis(db, key, user, workspace)
        setup = definition_adapter.validate_json(record.definition)
        if setup.kind != kind or not setup.amounts_confirmed:
            raise HTTPException(422, f"Select a confirmed {LABELS[kind]} comparison.")
        if kind == "return" and setup.return_view == "by_channel" and any(len(item.costs) != 1 for item in setup.items):
            raise HTTPException(422, "Save a comparison with one spending source per channel.")
        refs = references(setup)
        if any(getattr(ref, "records", None) == "monthly" for ref in refs):
            raise HTTPException(422, f"{LABELS[kind]} needs daily or transaction records for a weekly comparison.")
        ids = {ref.dataset_id for ref in refs}
    revision = digest(setup if kind == "impact" else setup.model_dump(mode="json"))
    return {"kind": kind, "setup_id": key, "source_ids": sorted(ids), "revision": revision}, setup


def unavailable(message):
    return {"ready": False, "headline": message, "values": [], "notes": []}


def _number(value, currency=None):
    if value is None:
        return "Unavailable"
    return f"{currency} {value:,.2f}" if currency else f"{value:,.2f}".rstrip("0").rstrip(".")


def _measurements(result, setup):
    """Stable keys keep a group or product paired even when its rank changes."""
    kind = setup.kind
    if kind in {"return", "profit"}:
        for row in result["rows"]:
            if not row["ready"]:
                continue
            if kind == "return":
                value = (f"{row['return_per_dollar']:,.2f} per dollar "
                         f"({_number(row['revenue'], setup.currency)} sales / {_number(row['costs'], setup.currency)} spent)")
            else:
                margin = f" ({row['margin_percent']:g}% margin)" if row["margin_percent"] is not None else ""
                value = f"{_number(row['money_left'], setup.currency)} left{margin}"
            yield row["name"], row["name"], value
    elif kind == "product_sales":
        sales = result["product_sales"]
        yield "total", sales["metric_name"], _number(sales["totals"]["combined"], sales["currency"])
        for item in sales["products"][:5]:
            yield "product:" + str(item["id"]), item["name"], _number(item["total"], sales["currency"])
    elif kind == "retention":
        eligible, returned = (sum(row[key] for row in result["rows"]) for key in ("eligible", "returned"))
        if eligible:
            yield "rate", f"Returned in {setup.return_days} days", f"{returned:,} of {eligible:,} ({100 * returned / eligible:.1f}%)"
    else:
        for item in result["highlights"]:
            value = _number(item["value"], getattr(setup, "currency", None) if item["format"] == "money" else None)
            yield item["label"], item["label"], value + ("%" if item["format"] == "percent" else "")


def _comparison(db, user, workspace, setup, report, anchor):
    from app.modules.performance.service import calculate, load_frames
    from app.modules.performance.growth_service import calculate_growth

    kind = setup.kind
    notes = []
    if kind == "cashflow":
        # Moving the opening date forward would misrepresent an old balance as current cash.
        end = setup.start_date + timedelta(weeks=setup.weeks) - timedelta(days=1)
        if end < anchor:
            return unavailable(f"The cash plan ended on {end}. Save a new plan with an updated opening balance.")
        notes.append(f"Scenario for {setup.start_date} to {end}, using opening cash of "
                     f"{_number(setup.opening_balance, setup.currency)} on {setup.start_date}, not today's bank balance.")
    frames = load_frames(db, setup, user, workspace)

    def run(window):
        if kind == "cashflow":
            return calculate_growth(frames, setup)
        period = DateRange.model_validate(window)
        if kind == "retention":
            # Only count customers whose full follow-up period ended during this week.
            period = DateRange(start=period.start - timedelta(days=setup.return_days), end=period.end)
        definition = setup.model_copy(update={"date_range": period})
        result = (calculate if kind in {"return", "profit"} else calculate_growth)(frames, definition)
        if kind == "retention" and result.get("follow_up_through") and result["follow_up_through"] != window["end"]:
            raise HTTPException(422, f"Refresh purchase history through {window['end']} to compare complete follow-up periods.")
        return result

    current = run(report["window"])
    if current["status"] != "ready":
        reason = next((issue for row in current["rows"] for issue in row.get("issues", [])), None)
        return unavailable(reason or current["next_action"] or current["headline"])
    previous = {}
    if kind != "cashflow":
        try:
            prior = run(report["previous_window"])
            if prior["status"] == "ready":
                previous = {key: value for key, _, value in _measurements(prior, setup)}
        except HTTPException as error:
            if error.status_code != 422:
                raise
        if not previous:
            notes.append("The previous week has no comparable result.")
    if kind == "retention":
        notes.append(f"First recorded purchases with a full {setup.return_days}-day follow-up ending in each week.")
    elif kind == "return":
        notes.append(current["basis"])
    elif kind == "profit":
        notes.append("Money left is revenue less selected costs, not necessarily net profit.")
    elif kind == "product_sales":
        notes.append("Total across ranked products and the top five this week. A missing previous ranking is not zero sales.")
    elif kind == "cashflow":
        notes.append(current["limitations"][-1])
    values = [{"label": label, "current": value, "previous": previous.get(key)}
              for key, label, value in _measurements(current, setup)]
    action = current["next_action"]
    if kind == "cashflow" and setup.start_date < anchor:
        action = "Reconcile the opening balance and payments since the plan started before relying on the remaining cash estimates."
    return {"ready": True, "headline": current["headline"], "values": values, "notes": notes, "action": action}


def _spending(db, user, workspace, setup, report, anchor):
    from app.modules.budget_planner.service import generate, planning_date_window
    from app.modules.budget_planner.extra_spending import recommended_scenario

    start = planning_date_window(anchor)["first_monday"]
    plan = generate(db, setup.model_copy(update={"start_date": start}), user, workspace, today=anchor)
    if plan["status"] != "ready":
        return unavailable(" ".join(plan["checks"]))
    if plan["history"]["end"] != report["window"]["end"]:
        return unavailable("Refresh spending and outcome history through the report week before testing a change.")
    estimate = plan["estimate"]
    outcome = plan["outcome"]["label"]
    headline = (f"{setup.weeks}-week test from {start}: estimated {outcome} "
                f"from {_number(estimate['usual_result'])} to {_number(estimate['suggested_result'])}.")
    if setup.mode == "extra_spending":
        choice = recommended_scenario(plan)
        pct = f" ({choice['increase_pct']}%)" if choice.get("increase_pct") else ""
        action = f"Test an extra {_number(choice['extra'], setup.currency)}{pct} on {choice['name']}. Keep other spending unchanged."
    else:
        split = "; ".join(f"{row['name']}: {_number(row['suggested'], setup.currency)}" for row in plan["allocations"])
        action = f"Test this split at the same total budget: {split}."
    return {"ready": True, "headline": headline, "values": [], "action": action,
            "notes": [f"Estimated gain: {_number(estimate['additional_result'])} "
                      f"(model range {_number(estimate['lower'])} to {_number(estimate['upper'])}).",
                      "This is a separate model, not a gain to add to the forecast. No money has been moved."]}


def _impact(db, user, workspace, setup, report, anchor):
    from app.modules.alerts.router import build_weekly_cross_dataset_report
    from app.modules.correlation.service import authorize_datasets
    from app.modules.datasets.services.dataset_loader import load_dataframe_from_dataset

    datasets = authorize_datasets(db, user, workspace, report_source_ids(setup))
    frames = {key: (item, load_dataframe_from_dataset(item)) for key, item in datasets.items()}
    # Preserve the original change date and control. The weekly engine checks the
    # rolling pre/post history; monitoring must never write another decision review.
    template = {**setup, "reporting_timezone": report["definition"]["reporting_timezone"], "include_anomalies": False}
    result = build_weekly_cross_dataset_report(frames, None, template, analysis_date=anchor)
    study = result["impact_analysis"]
    return {"ready": study["status"] == "estimated", "headline": study["headline"], "values": [],
            "notes": [f"{study['change']} ({study['change_date']})", study["summary"]],
            "action": " ".join(study["next_steps"]), "decision_id": setup["impact"]["decision_id"]}


def _summary(results):
    """Quote the same figures as the detail tables, without ranking unlike analyses."""
    highlights = []
    unavailable_titles = []
    for item in results:
        if not item["ready"]:
            unavailable_titles.append(item["title"])
        elif len(highlights) < 3:
            detail = item["headline"]
            if item["values"] and item["kind"] != "cashflow":
                row = item["values"][-1 if item["kind"] == "conversion" else 0]
                detail = f"{row['current']} ({row['label']})."
            highlights.append(f"{item['title']}: {detail}")
    if unavailable_titles:
        highlights.append(f"Not assessed: {', '.join(unavailable_titles)}.")
    return " ".join(highlights)


def attach_weekly_tools(digest_report, template, db, user, workspace, analysis_date, include_actions):
    report = digest_report.cross_dataset_report
    zone = report["definition"]["reporting_timezone"]
    anchor = analysis_date or datetime.now(ZoneInfo(zone)).date()
    results = []
    with using_report_timezone(zone):
        for tool in template["weekly_tools"]:
            kind = tool["kind"]
            try:
                selected, setup = resolve_selection(db, user, workspace, tool)
                if selected != tool:
                    section = unavailable("This setup changed. Preview and save the weekly report again.")
                else:
                    run = {"spending": _spending, "impact": _impact}.get(kind, _comparison)
                    section = run(db, user, workspace, setup, report, anchor)
            except HTTPException as error:
                if error.status_code in {401, 403} or error.status_code >= 500:
                    raise
                section = unavailable("Saved setup unavailable. Select another setup." if error.status_code == 404 else str(error.detail))
            if not include_actions:
                section.pop("action", None)
                if kind == "spending" and section["ready"]:
                    section = {"ready": True, "headline": "A spending test passed the evidence checks.", "values": [], "notes": []}
            results.append({"kind": kind, "title": LABELS[kind], **section})

    report["weekly_results"] = results
    ready = sum(item["ready"] for item in results)
    summary = _summary(results)
    intelligence = report["intelligence"]
    digest_report.dataset_count = len(report_source_ids(template))
    if not template["metrics"]:
        report.update(tools_only=True, status="ready" if ready else "limited_coverage", dataset_count=digest_report.dataset_count,
                      warnings=[], limitations=[])
        intelligence.update(summary=summary, quality=[], decisions=[], findings=[], recommendations=[])
        digest_report.preview_text = f"{report['window']['start']} to {report['window']['end']}: {summary}"
    else:
        intelligence["summary"] += " " + summary
    actions = [row["action"] for row in results if row.get("action")]
    digest_report.recommendations = report["recommendations"] = [*report["recommendations"], *actions]
