"""Optional, first-party product events with no workspace data sent to GA4."""

import hashlib
import json
import logging
import re
from http.client import HTTPSConnection, HTTPException as HTTPClientError
from typing import Literal
from urllib.parse import urlencode

from fastapi import APIRouter, BackgroundTasks, HTTPException, Request
from pydantic import UUID4, BaseModel, ConfigDict, Field

from app.application_context import DEFAULT_APPLICATION_ID
from app.configuration import get_provider_setting
from app.modules.auth_context import get_auth_context
from app.security.rate_limits import consume_request_budget

router = APIRouter(prefix="/api/v2/product-usage", tags=["product-usage"])
logger = logging.getLogger(__name__)

Screen = Literal[
    "dashboard", "dashboards", "decisions", "decision_detail", "new_decision",
    "action_needed", "compare_metrics", "business_impact", "return_on_spend",
    "profitability", "product_sales", "customer_retention", "sales_conversion",
    "cash_flow", "budget_allocation", "weekly_reports", "relationships",
    "forecasts", "alerts", "datasets", "dataset_detail", "connections",
    "entity_matching", "settings", "billing", "help",
]
Event = Literal[
    "product_screen_view", "dataset_imported", "analysis_previewed",
    "report_saved", "weekly_report_saved", "relationship_previewed",
    "budget_previewed", "forecast_generated", "decision_created",
]


class ProductEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")
    event: Event
    screen: Screen
    browser_id: UUID4
    session_id: int = Field(strict=True, ge=1, le=9_999_999_999)
    engagement_ms: int = Field(default=0, strict=True, ge=0, le=1_800_000)


def _credentials():
    measurement_id = get_provider_setting("GA4_PRODUCT_MEASUREMENT_ID")
    secret = get_provider_setting("GA4_PRODUCT_API_SECRET")
    return (measurement_id, secret) if re.fullmatch(r"G-[A-Z0-9]{1,24}", measurement_id) and secret else None


def _require_primary_app(request: Request):
    if request.headers.get("origin") != "https://app.decisionate.ca":
        raise HTTPException(403, "Product analytics is available only from the Decisionate app.")
    auth = get_auth_context(request)
    if auth.application_id != DEFAULT_APPLICATION_ID:
        raise HTTPException(403, "Product analytics is not available on this portal.")
    return auth


def _deliver(credentials: tuple[str, str], event: ProductEvent):
    measurement_id, secret = credentials
    query = urlencode({"measurement_id": measurement_id, "api_secret": secret})
    params = {"tool": event.screen, "session_id": event.session_id}
    if event.engagement_ms:
        params["engagement_time_msec"] = event.engagement_ms
    # GA4 accepts a pair of positive numbers for standalone Web stream IDs.
    browser_digest = hashlib.sha256(event.browser_id.bytes).digest()
    client_id = ".".join(str(int.from_bytes(part, "big") + 1) for part in (browser_digest[:4], browser_digest[4:8]))
    body = json.dumps({
        "client_id": client_id,
        "consent": {"ad_user_data": "DENIED", "ad_personalization": "DENIED"},
        "events": [{"name": event.event, "params": params}],
    })
    client = HTTPSConnection("www.google-analytics.com", timeout=2)
    try:
        client.request("POST", f"/mp/collect?{query}", body, {"Content-Type": "application/json"})
        status = client.getresponse().status
        if status >= 400:
            logger.warning("Product analytics delivery failed with status %s", status)
    except (OSError, HTTPClientError):
        # The provider URL contains a secret. Never log its URL or exception text.
        logger.warning("Product analytics delivery unavailable")
    finally:
        client.close()


@router.get("/status")
def product_usage_status(request: Request):
    _require_primary_app(request)
    return {"enabled": _credentials() is not None}


@router.post("/events", status_code=202)
def record_product_usage(event: ProductEvent, request: Request, tasks: BackgroundTasks):
    auth = _require_primary_app(request)
    credentials = _credentials()
    if not credentials:
        return {"accepted": False}
    user_key = hashlib.sha256(auth.user_id.encode()).hexdigest()
    if not consume_request_budget(f"product-usage:{user_key}", 30):
        return {"accepted": False}
    if not consume_request_budget("product-usage:deployment", 600):
        return {"accepted": False}
    tasks.add_task(_deliver, credentials, event)
    return {"accepted": True}
