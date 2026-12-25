"""Currency evidence for uploaded amounts. Connector policies remain authoritative."""

import re

from .curated_metric_analytics import frame_policy
from .metric_registry import get_metric_definition


def currency_columns(frame):
    return [column for column in frame if re.sub(r"[\s_.-]+", "", str(column)).lower()
            in {"currency", "currencycode", "currencyisocode"}]


def recorded_currency(frame, key, columns):
    # Every populated amount must agree, including when two currency fields exist.
    relevant = frame[key].notna()
    currency = None
    for column in columns:
        values = frame.loc[relevant, column].astype("string").str.strip().str.upper()
        if values.isna().any() or values.nunique() != 1:
            return None
        code = values.iloc[0]
        if not re.fullmatch("[A-Z]{3}", code) or code in {"XXX", "XTS"} or (currency and currency != code):
            return None
        currency = code
    return currency


def metric_currency(frame, key, columns=None):
    policy = frame_policy(frame)
    if policy:
        entry = policy["descriptors"].get(key, {})
        return entry.get("currency") if entry.get("unit") == "currency" else None
    if columns is None:
        columns = currency_columns(frame)
    if columns and key in frame:
        metric = get_metric_definition(key)
        if metric and metric.unit == "currency":
            return recorded_currency(frame, key, columns)
    return None
