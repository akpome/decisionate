"""Business comparisons over the dated records of a saved entity match."""

import re

import numpy as np
import pandas as pd
from fastapi import HTTPException

from app.modules.correlation.catalog import reporting_timezone
from app.modules.datasets.services.metric_recommendations import config_for
from app.modules.datasets.services.entity_history import PURCHASE_KEYS

PRODUCT_LIMIT = 50
RECORD_LIMIT = 10


def linked_history(dataset, frame, entity_type):
    config = config_for(dataset)
    contract = config.get("entity_history") or {}
    required = {"canonical_entity_key", "canonical_name", "record_date", "source_dataset_id", "source_dataset", "source_row"}
    if (dataset.source_type != "entity_matching" or config.get("entity_type") != entity_type or not contract
            or not required.issubset(frame.columns)):
        raise HTTPException(422, f"Choose a saved linked {entity_type} dataset from Entity Matching.")
    source_ids = frame["source_dataset_id"].astype("string")
    dates = pd.to_datetime(frame["record_date"], errors="coerce", utc=True).dt.tz_localize(None).dt.normalize()
    samples = frame.loc[~source_ids.duplicated(), "source_dataset"]
    labels = dict(zip(source_ids.loc[samples.index], samples.astype(str)))
    duplicates = {name for name in labels.values() if list(labels.values()).count(name) > 1}
    labels = {key: f"{name} (#{key})" if name in duplicates else name for key, name in labels.items()}
    return frame, contract, source_ids, dates, labels


def product_date_coverage(dataset, frame):
    """Inspect the saved match, not the possibly changed original files."""
    _, contract, source_ids, dates, labels = linked_history(dataset, frame, "product")
    sources = []
    for source in contract.get("date_columns", {}):
        recorded = dates.loc[source_ids.eq(source)]
        valid = recorded.dropna()
        sources.append({
            "id": source, "name": labels.get(source, f"Dataset #{source}"),
            "start": str(valid.min().date()) if not valid.empty else None,
            "end": str(valid.max().date()) if not valid.empty else None,
            "invalid_dates": int(recorded.isna().sum()),
        })
    shared = None
    if sources and all(item["start"] and not item["invalid_dates"] for item in sources):
        start = max(item["start"] for item in sources)
        end = min(item["end"] for item in sources)
        if start <= end:
            # Respect the same three-year maximum as the comparison schema.
            start = max(start, str((pd.Timestamp(end) - pd.Timedelta(days=1096)).date()))
            if all((source_ids.eq(item["id"]) & dates.between(start, end)).any() for item in sources):
                shared = {"start": start, "end": end}
    return {"sources": sources, "suggested_range": shared}


def _check_duplicate_purchases(records):
    comparable = records.dropna(subset=["reference", "entity"])
    if comparable.empty:
        return
    if comparable.groupby(["entity", "date", "reference"], sort=False).source.nunique().gt(1).any():
        raise HTTPException(422, "Possible duplicate sales: two sources have the same purchase reference, date and matched identity. Check or remove overlapping records before comparing.")


def _reference_column(frame, source):
    prefix = f"source_{source}__"
    fields = {re.sub(r"[^a-z0-9]+", "_", key[len(prefix):].lower()).strip("_"): key
              for key in frame.columns if key.startswith(prefix)}
    return next((fields[key] for key in PURCHASE_KEYS if key in fields), None)


def _reference_values(series):
    values = series.astype("string").str.strip()
    return values.mask(values.eq(""))


def product_sales(frames, definition, result):
    frame, contract, source_ids, dates, labels = linked_history(*frames[definition.source.dataset_id], "product")
    mapping = next((mapping for mapping in contract.get("metric_totals", ()) if mapping["name"] == definition.total_name), None)
    if not mapping:
        raise HTTPException(422, "Choose a combined total saved with this product match.")
    start, end = pd.Timestamp(definition.date_range.start), pd.Timestamp(definition.date_range.end)
    sources = mapping["columns"]
    parts = []
    shorter_history = []
    checked_sources = 0
    for source, column in sources.items():
        source_mask = source_ids.eq(source)
        source_dates = dates.loc[source_mask]
        label = labels.get(source, f"Dataset #{source}")
        if column not in frame or source_dates.isna().any():
            raise HTTPException(422, f"{label} has unavailable amounts or dates. Check the saved product match.")
        selected = source_mask & dates.between(start, end)
        if not selected.any():
            available = f" Its recorded dates are {source_dates.min().date()} to {source_dates.max().date()}." if not source_dates.empty else ""
            raise HTTPException(422, f"{label} has no records in these dates.{available} Choose a period with records from every selected source.")
        if source_dates.min() > start or source_dates.max() < end:
            shorter_history.append(label)
        reference = _reference_column(frame, source)
        references = _reference_values(frame.loc[selected, reference]) if reference else None
        values = pd.to_numeric(frame.loc[selected, column], errors="coerce").astype(float)
        parts.append(pd.DataFrame({"entity": frame.loc[selected, "canonical_entity_key"],
            "name": frame.loc[selected, "canonical_name"], "date": dates.loc[selected], "source": source,
            "value": values.where(np.isfinite(values) & values.abs().le(1e15)),
            "row": frame.loc[selected, "source_row"],
            "reference": references}))
        checked_sources += references is not None and references.notna().all()
    sales = pd.concat(parts, ignore_index=True)
    _check_duplicate_purchases(sales)
    missing_identity = int(sales.entity.isna().sum())
    sales = sales.dropna(subset=["entity"])
    if sales.empty:
        raise HTTPException(422, "No product identities are available in these dates. Check the product codes and matches.")
    totals = sales.groupby("entity", sort=False).agg(name=("name", "first"), total=("value", "sum"),
        valid=("value", "count"), records=("value", "size"))
    complete = totals.valid.eq(totals.records) & np.isfinite(totals.total) & totals.total.abs().le(1e15)
    ranked = totals.loc[complete].sort_values(["total", "name"], ascending=[False, True], kind="stable")
    if ranked.empty:
        raise HTTPException(422, "No products have complete amounts to rank. Missing amounts are not treated as zero.")
    # Sum the same eligible products used for ranking, before truncating the
    # visible table. Sources without an eligible record stay absent, not zero.
    ranked_sales = sales.loc[sales.entity.isin(ranked.index)]
    source_totals = ranked_sales.groupby("source", sort=False).value.sum().to_dict()
    shown = ranked.head(PRODUCT_LIMIT)
    visible = ranked_sales.loc[ranked_sales.entity.isin(shown.index)].copy()
    days = (end - start).days + 1
    grain = "day" if days <= 31 else "week" if days <= 120 else "month"
    visible["period"] = (visible.date if grain == "day" else visible.date.dt.to_period("W-SUN" if grain == "week" else "M").dt.start_time)
    contributions = visible.groupby(["entity", "source"], sort=False).value.sum().unstack()
    trend = visible.groupby(["entity", "period", "source"], sort=True).value.sum().unstack()
    periods = pd.date_range(start, end) if grain == "day" else pd.period_range(start, end, freq="W-SUN" if grain == "week" else "M").start_time
    trends = {identity: rows.droplevel("entity") for identity, rows in trend.groupby(level="entity", sort=False)}
    samples = {identity: rows.head(RECORD_LIMIT) for identity, rows in visible.sort_values("date", ascending=False).groupby("entity", sort=False)}
    warnings = []
    if shorter_history:
        warnings.append("The selected dates extend past the first or last recorded sale in: " + ", ".join(shorter_history) + ". Check coverage before acting.")
    if missing_identity or not complete.all():
        warnings.append(f"{missing_identity:,} records without a product match and {int((~complete).sum()):,} products with missing or invalid amounts were excluded.")
    if checked_sources < len(sources):
        warnings.append("Not all sources have a recognizable purchase reference to check for overlap. Verify that each sale appears only once.")
    lead = shown.iloc[0]
    next_action = (f"Check {lead['name']} ({mapping['name']}: {lead['total']:,.2f}) by source. Verify refunds, "
                   "available stock and margin. Compare the same sources next period before increasing orders.")
    if warnings:
        next_action = f"{warnings[0]} Verify the product matches and dates in each source and rerun before changing stock."
    elif len(ranked) > 1 and round(lead["total"], 2) == round(ranked.iloc[1]["total"], 2):
        next_action = "The leaders are tied at this precision. Compare their costs and money left in Profitability before changing stock."
    result.update(status="partial" if warnings else "ready",
                  headline=f"{shown.iloc[0]['name']} ranks first by {mapping['name']} in the selected records.",
                  next_action=next_action,
                  limitations=["Only recorded sales are counted. No record for a product in a source is not proof of zero sales.",
                      "Possible overlap is checked where sources have a recognizable purchase reference. Different references do not rule out duplicate sales.",
                      "The ranking uses all eligible products. The table shows up to 50; source rows are a sample, not the full transaction history."],
                  product_sales={"metric_name": mapping["name"], "currency": mapping["currency"], "ranked_count": len(ranked),
                      "totals": {"combined": float(ranked.total.sum()), "source_values": source_totals},
                      "grain": grain, "sources": [{"id": source, "name": labels[source]} for source in sources], "warnings": warnings, "products": []})
    for identity, product in shown.iterrows():
        by_source = contributions.loc[identity].dropna().to_dict()
        periods_by_source = trends[identity].reindex(periods)
        points = []
        for date, row in periods_by_source.iterrows():
            source_values = row.dropna().to_dict()
            points.append({"date": str(date.date()), "value": sum(source_values.values()) if source_values else None,
                           "source_values": source_values})
        result["rows"].append({"name": product["name"], "ready": True, "issues": [], "total": float(product.total)})
        result["product_sales"]["products"].append({"id": identity, "name": product["name"], "total": float(product.total),
            "source_values": by_source,
            "trend": points,
            "records": [{"date": str(row.date.date()), "source": labels[row.source], "row": str(row.row), "value": float(row.value)}
                        for row in samples[identity].itertuples()]})


def matched_retention(frames, definition, result):
    frame, contract, source_ids, dates, labels = linked_history(*frames[definition.source.dataset_id], "customer")
    mapping = definition.linked_order_columns
    if set(mapping) != set(contract["date_columns"]) or set(mapping) != set(labels):
        raise HTTPException(422, "Choose a purchase ID column for every source in the saved match.")
    through = min(pd.Timestamp(definition.date_range.end), pd.Timestamp.now(tz=reporting_timezone()).tz_localize(None).normalize())
    parts, latest = [], []
    for source, key in mapping.items():
        prefix = f"source_{source}__"
        if not key.startswith(prefix) or key not in frame or key == prefix + str(contract["date_columns"][source]):
            raise HTTPException(422, "Choose an original purchase ID column from each matching source.")
        mask = source_ids.eq(source)
        if dates.loc[mask].isna().any():
            raise HTTPException(422, f"{labels[source]} contains missing record dates. Check the date column in Entity Matching.")
        mask &= dates.le(through)
        if not mask.any():
            raise HTTPException(422, f"{labels[source]} has no purchases through the selected end date.")
        latest.append(dates.loc[mask].max())
        parts.append(pd.DataFrame({"entity": frame.loc[mask, "canonical_entity_key"], "date": dates.loc[mask],
            "source": source, "reference": _reference_values(frame.loc[mask, key])}))
    through = min(latest)
    result["follow_up_through"] = str(through.date())
    all_purchases = pd.concat(parts, ignore_index=True)
    purchases = all_purchases.loc[all_purchases.date.le(through)].copy()
    if purchases.reference.isna().any():
        raise HTTPException(422, "Some purchases have no purchase ID. Check the selected columns before comparing.")
    if purchases.groupby(["source", "reference"], sort=False)[["entity", "date"]].nunique(dropna=False).gt(1).any().any():
        raise HTTPException(422, "A purchase ID refers to different customers or dates in a source. Choose an ID that identifies one purchase.")
    _check_duplicate_purchases(purchases)
    unknown = int(purchases.entity.isna().sum())
    purchases = purchases.dropna(subset=["entity"]).drop_duplicates(["source", "reference"])
    first = purchases.groupby("entity", sort=False).date.min()
    first = first.loc[first.ge(pd.Timestamp(definition.date_range.start))]
    mature = first.le(through - pd.Timedelta(days=definition.return_days))
    candidate = purchases.loc[purchases.entity.isin(first.index)].copy()
    candidate["first_date"] = candidate.entity.map(first)
    first_sales = candidate.loc[candidate.date.eq(candidate.first_date)]
    later = candidate.loc[(candidate.date - candidate.first_date).dt.days.between(1, definition.return_days)]
    next_sales = later.loc[later.date.eq(later.groupby("entity").date.transform("min"))]

    def source_key(records):
        grouped = records.groupby("entity", sort=False).source
        return grouped.first().where(grouped.nunique().eq(1), "multiple")

    cohort = pd.DataFrame({"first_source": source_key(first_sales), "next_source": source_key(next_sales), "mature": mature})
    known_first = cohort.first_source.notna()
    cohort = cohort.loc[known_first]
    cohort["returned"] = cohort.next_source.notna() & cohort.mature
    cohort["different"] = cohort.returned & cohort.first_source.ne(cohort.next_source) & cohort.first_source.ne("multiple") & cohort.next_source.ne("multiple")
    labels["multiple"] = "Multiple sources on the same day"
    from .growth_service import column, highlight, retention_action
    result["columns"] = [column("name", "First purchase source", "text"), column("eligible", "Enough follow-up"),
        column("returned", "Bought again"), column("rate", f"Returned within {definition.return_days} days", "percent"),
        column("different", "Bought next from a different source"), column("waiting", "Too early to tell")]
    paths = []
    for source, group in cohort.groupby("first_source", sort=False):
        eligible, returned = int(group.mature.sum()), int(group.returned.sum())
        result["rows"].append({"name": labels[source], "eligible": eligible, "returned": returned,
            "rate": round(100 * returned / eligible, 2) if eligible else None, "different": int(group.different.sum()),
            "waiting": len(group) - eligible, "ready": eligible > 0, "issues": []})
        paths.extend({"first": labels[source], "next": labels[next_source], "count": int(count)}
                     for next_source, count in group.loc[group.returned, "next_source"].value_counts().items())
    eligible, returned, different = (int(cohort[key].sum()) for key in ("mature", "returned", "different"))
    result.update(status=("partial" if unknown else "ready") if eligible else "needs_data",
        headline=f"{returned:,} of {eligible:,} customers bought again within {definition.return_days} days." if eligible else "Not enough follow-up for these first purchases yet.",
        next_action=("Review unmatched customers in Entity Matching and rerun before comparing repeat rates." if unknown else
                     retention_action(returned, eligible, definition.return_days) if eligible else "Choose an earlier start date or a shorter return window."),
        highlights=[highlight("Customers with enough follow-up", eligible), highlight("Bought again", returned),
                    highlight("Bought next from a different source", different), highlight("Too early to tell", len(cohort) - eligible)],
        retention_paths=paths,
        limitations=[f"Follow-up ends on {through.date()}, the last date with observed history across the selected sources.",
            "First purchase means first in the saved records. Only later dates count as a repeat, because purchase order on the same day is not known.",
            "If the first or next purchase date spans multiple sources, the sequence is not inferred. Purchase lines with the same ID within a source count once.",
            f"{unknown:,} rows without an identifiable customer were excluded. Customers not linked across sources may make cross-source returns look lower."])
