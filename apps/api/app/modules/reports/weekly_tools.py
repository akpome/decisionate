"""Weekly analyses reuse approved setups and calculators, never their old result snapshots."""

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from app.modules.correlation.catalog import using_report_timezone
from app.modules.correlation.schemas import DateRange
from app.modules.correlation.service import digest
from app.modules.performance.growth_schemas import definition_adapter, references
from .weekly import report_source_ids

LABELS = {"return": "Return on spend", "profit": "Profitability", "product_sales": "Product sales",
          "retention": "Customer retention", "conversion": "Sales conversion", "cashflow": "Cash flow planning",
          "forecast": "Forecasts"}


def resolve_selection(db, user, workspace, tool):
    """Bind the saved setup to this workspace and pin its sources for the job and history."""
    kind, key = tool["kind"], tool["setup_id"]
    if kind not in LABELS:
        raise HTTPException(422, "Choose a supported weekly analysis.")
    if kind == "forecast":
        from app.modules.forecasting.saved import weekly_setup
        setup = weekly_setup(db, key, user, workspace)
        return {"kind": kind, "setup_id": key, "source_ids": [setup["dataset_id"]], "revision": digest(setup)}, setup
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
    revision = digest(setup.model_dump(mode="json"))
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
        breakdown = result.get("revenue_breakdown")
        if kind == "return" and breakdown and breakdown["status"] == "ready":
            def line(part):
                value = f"{_number(part['amount'], setup.currency)} ({part['percent']:.1f}%)"
                if "lower" in part and "upper" in part:
                    value += f"; 95% model range: {_number(part['lower'], setup.currency)} to {_number(part['upper'], setup.currency)}"
                return value
            if breakdown["kind"] == "recorded":
                for row in breakdown["channels"]:
                    yield ("breakdown", "channel:" + row["name"]), f"Recorded revenue: {row['name']}", line(row)
                label = "Revenue not credited to selected channels"
            elif breakdown.get("basis") == "modeled_components":
                metrics = {metric["id"]: metric for metric in breakdown.get("metrics", [])}
                for row in breakdown["expenses"]:
                    metric = metrics.get(row["metric_id"], {})
                    source = f" ({metric['dataset_label']})" if metric.get("dataset_label") else ""
                    value = line(row)
                    if "lag_start" in row:
                        start, end = row["lag_start"], row["lag"]
                        delay = str(end) if start == end else f"{start} to {end}"
                        unit = "week" if breakdown["grain"] == "weekly" else "day"
                        value += f"; {delay} {unit}{'s' if end != 1 else ''} after spending"
                    yield ("breakdown", row["metric_id"]), f"Modeled contribution: {metric.get('label', row['metric_id'])}{source}", value
                label = "Revenue not attributed to selected expenses"
            else:
                # Retain the meaning of older reference-based results.
                if part := breakdown.get("allocated"):
                    yield ("breakdown", "allocated"), "Modeled difference from expense changes", line(part)
                label = "Revenue not allocated to modeled expense changes"
            yield ("breakdown", "unallocated"), label, line(breakdown["unallocated"])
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


def _comparable_breakdown(current, previous):
    def signature(item):
        return (item["grain"], item["basis"], sorted((row["metric_id"], row.get("reference_spend"), row.get("lag_start", row["lag"]), row["lag"])
                                                      for row in item["expenses"]))

    return (all(item["matched_periods"] == item["expected_periods"] for item in (current, previous))
            and signature(current) == signature(previous))


def _comparison(db, user, workspace, setup, report, anchor, *, source_loader=None):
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
    frames = load_frames(db, setup, user, workspace, source_loader=source_loader)

    def run(window):
        if kind == "cashflow":
            return calculate_growth(frames, setup)
        period = DateRange.model_validate(window)
        if kind == "retention":
            # Only count customers whose full follow-up period ended during this week.
            period = DateRange(start=period.start - timedelta(days=setup.return_days), end=period.end)
        definition = setup.model_copy(update={"date_range": period})
        # Weekly Reports already evaluates both weeks separately.
        if kind == "conversion":
            return calculate_growth(frames, definition, compare_conversion=False)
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
                now, then = current.get("revenue_breakdown"), prior.get("revenue_breakdown")
                if (now and then and now["status"] == then["status"] == "ready" and now["kind"] == "modeled"
                        and not _comparable_breakdown(now, then)):
                    previous = {key: value for key, value in previous.items()
                                if not (isinstance(key, tuple) and key[0] == "breakdown")}
                    notes.append("Previous modeled amounts are hidden because the calculation basis, delays or coverage differ. Recorded returns are still comparable.")
        except HTTPException as error:
            if error.status_code != 422:
                raise
        if not previous:
            notes.append("The previous week has no comparable result.")
    if kind == "retention":
        notes.append(f"First recorded purchases with a full {setup.return_days}-day follow-up ending in each week.")
    elif kind == "return":
        notes.append(current["basis"])
        breakdown = current.get("revenue_breakdown")
        if breakdown and breakdown["status"] == "ready":
            balance = breakdown["unallocated"]
            if breakdown["kind"] == "recorded":
                description = "selected credited channels."
            else:
                periods = f"{breakdown['matched_periods']}/{breakdown['expected_periods']} matched " + ("weeks" if breakdown.get("grain") == "weekly" else "days")
                if breakdown.get("basis") == "modeled_components":
                    description = (f"selected expense terms over {periods}. Includes "
                                   f"{_number(breakdown['baseline']['amount'], setup.currency)} from other modeled factors and "
                                   f"{_number(breakdown['unexplained']['amount'], setup.currency)} unexplained difference.")
                else:
                    description = (f"modeled expense changes over {periods} relative to "
                                   + ("observed zero spending." if breakdown["basis"] == "zero_spend" else "observed low spending."))
            notes.append(f"Revenue breakdown: {_number(balance['amount'], setup.currency)} ({balance['percent']:.1f}%) of "
                         f"{_number(breakdown['observed'], setup.currency)} recorded revenue is unallocated to "
                         + description + " This is not proven organic revenue.")
        elif breakdown:
            notes.append(f"Revenue breakdown unavailable: {breakdown['reason']}")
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


def _summary(results):
    """Quote the same figures as the detail tables, without ranking unlike analyses."""
    highlights = []
    unavailable_titles = []
    for item in results:
        if not item["ready"]:
            unavailable_titles.append(item["title"])
        elif len(highlights) < 3:
            detail = item["headline"]
            if item["values"] and item["kind"] not in {"cashflow", "forecast"}:
                row = item["values"][-1 if item["kind"] == "conversion" else 0]
                if item["kind"] == "conversion" and row.get("previous") is not None:
                    detail = f"{row['current']} reached the final step, compared with {row['previous']} the previous week."
                else:
                    detail = f"{row['current']} ({row['label']})."
            highlights.append(f"{item['title']}: {detail}")
    if unavailable_titles:
        highlights.append(f"Not assessed: {', '.join(unavailable_titles)}.")
    return " ".join(highlights)


def attach_weekly_tools(digest_report, template, db, user, workspace, analysis_date, include_actions, *, sources=None):
    report = digest_report.cross_dataset_report
    zone = report["definition"]["reporting_timezone"]
    anchor = analysis_date or datetime.now(ZoneInfo(zone)).date()
    results = []
    with using_report_timezone(zone):
        for tool in template["weekly_tools"]:
            kind = tool["kind"]
            if kind not in LABELS:
                raise HTTPException(409, "A weekly analysis is no longer available. Preview the updated setup.")
            try:
                loader = sources.load if sources else None
                if sources and kind == "cashflow":
                    # Cash plans need scheduled future payments, not just closed weeks.
                    from .weekly_sources import WeeklySources
                    loader = WeeklySources(sources.datasets, None).load
                selected, setup = resolve_selection(db, user, workspace, tool)
                if selected != tool:
                    section = unavailable("This setup changed. Preview and save the weekly report again.")
                elif kind == "forecast":
                    from .weekly_forecast import project
                    section = project(db, user, workspace, setup, report["window"]["end"], source_loader=loader)
                else:
                    section = _comparison(db, user, workspace, setup, report, anchor, source_loader=loader)
            except HTTPException as error:
                if error.status_code in {401, 403} or error.status_code >= 500:
                    raise
                section = unavailable("Saved setup unavailable. Select another setup." if error.status_code == 404 else str(error.detail))
            if not include_actions:
                section.pop("action", None)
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
