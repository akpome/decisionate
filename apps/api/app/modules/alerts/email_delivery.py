import logging
import json
import re
import smtplib
from datetime import datetime
from datetime import timezone
from email.message import EmailMessage
from email.utils import formataddr, parseaddr
from html import escape as escape_html
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from fastapi import HTTPException

from app.db.database import SessionLocal
from app.application_context import get_application, scoped_setting
from app.db.models import PlatformEmailSettings
from app.infrastructure.email_branding import (
    build_decisionate_email_header,
    build_system_email_html,
    clean_email_logo_url,
)
from app.modules.alerts.schemas import (
    WeeklyReportDigestResponse,
    WeeklyReportAIAnalysis,
)
from app.security.secrets import decrypt_secret
from app.modules.reports.impact import impact_lines, is_impact_report


logger = logging.getLogger(__name__)
DEFAULT_RESEND_API_URL = "https://api.resend.com/emails"


class WeeklyReportEmailDeliveryError(HTTPException):
    """Preserve partial SMTP delivery details for the delivery history log."""

    def __init__(
        self,
        detail: str,
        recipients: list[str],
        delivered_recipients: list[str],
    ):
        self.delivery_recipients = recipients
        self.delivered_recipients = delivered_recipients
        super().__init__(
            status_code=502,
            detail=detail,
        )


def clean_env_value(
    name: str,
    default: str = "",
) -> str:
    return scoped_setting(name, default)


def clean_env_bool(
    name: str,
    default: bool,
) -> bool:
    value = clean_env_value(
        name,
    ).lower()

    if not value:
        return default

    return value in {
        "1",
        "true",
        "yes",
        "on",
    }


def clean_env_int(
    name: str,
    default: int,
) -> int:
    value = clean_env_value(
        name,
    )

    if not value:
        return default

    try:
        return int(value)
    except ValueError:
        return default


def get_platform_email_settings() -> dict:
    """Return persisted platform email settings with env fallback."""
    saved_settings = None
    db = SessionLocal()
    try:
        saved_settings = (
            db.query(PlatformEmailSettings)
            .filter(PlatformEmailSettings.id == 1)
            .first()
        ) if get_application().is_default else None
    except Exception as error:
        logger.warning(
            "Platform email settings could not be loaded: %s",
            error,
        )
    finally:
        db.close()

    def saved_or_env(attribute: str, environment_name: str) -> str:
        saved_value = getattr(saved_settings, attribute, None)
        if attribute in {"resend_api_key", "smtp_password"}:
            saved_value = decrypt_secret(saved_value)
        return str(
            saved_value
            or clean_env_value(environment_name)
            or ""
        ).strip()

    has_saved_settings = bool(
        saved_settings
        and (
            saved_settings.provider
            or saved_settings.resend_api_key
            or saved_settings.resend_from_email
            or saved_settings.smtp_host
            or saved_settings.smtp_from_email
            or saved_settings.smtp_username
            or saved_settings.smtp_password
        )
    )
    use_tls = (
        bool(saved_settings.smtp_use_tls)
        if saved_settings and saved_settings.smtp_use_tls is not None
        else clean_env_bool("SMTP_USE_TLS", True)
    )
    use_ssl = (
        bool(saved_settings.smtp_use_ssl)
        if saved_settings and saved_settings.smtp_use_ssl is not None
        else clean_env_bool("SMTP_USE_SSL", False)
    )
    password = saved_or_env(
        "smtp_password",
        "SMTP_PASSWORD",
    )
    resend_api_key = saved_or_env(
        "resend_api_key",
        "RESEND_API_KEY",
    )
    resend_from_email = saved_or_env(
        "resend_from_email",
        "RESEND_FROM_EMAIL",
    )
    resend_from_name = saved_or_env(
        "resend_from_name",
        "RESEND_FROM_NAME",
    ) or get_application().name
    configured_provider = str(
        getattr(saved_settings, "provider", None) or ""
    ).strip().lower()
    provider = configured_provider or clean_env_value("EMAIL_PROVIDER").lower()
    resend_from_email = (
        resend_from_email
        or clean_env_value("RESEND_FROM_EMAIL")
        or saved_or_env("smtp_from_email", "SMTP_FROM_EMAIL")
    )
    resend_from_name = (
        resend_from_name
        or clean_env_value("RESEND_FROM_NAME")
        or get_application().name
    )
    resend_api_url = clean_env_value(
        "RESEND_API_URL",
        DEFAULT_RESEND_API_URL,
    )
    if provider not in {"smtp", "resend"}:
        provider = ""
    provider_configured = bool(
        provider == "resend"
        and resend_api_key
        and resend_api_url
        and resend_from_email
    ) or bool(
        provider == "smtp"
        and saved_or_env("smtp_host", "SMTP_HOST")
        and saved_or_env("smtp_from_email", "SMTP_FROM_EMAIL")
    )
    return {
        "provider": provider,
        "smtp_host": saved_or_env("smtp_host", "SMTP_HOST"),
        "smtp_port": (
            int(saved_settings.smtp_port)
            if saved_settings and saved_settings.smtp_port
            else clean_env_int("SMTP_PORT", 587)
        ),
        "smtp_username": saved_or_env(
            "smtp_username",
            "SMTP_USERNAME",
        ),
        "smtp_password": password,
        "smtp_from_email": saved_or_env(
            "smtp_from_email",
            "SMTP_FROM_EMAIL",
        ),
        "smtp_from_name": (
            saved_or_env("smtp_from_name", "SMTP_FROM_NAME")
        ),
        "smtp_use_tls": use_tls,
        "smtp_use_ssl": use_ssl,
        "smtp_timeout_seconds": clean_env_int(
            "SMTP_TIMEOUT_SECONDS",
            10,
        ),
        "resend_api_key": resend_api_key,
        "resend_api_url": resend_api_url,
        "resend_from_email": resend_from_email,
        "resend_from_name": resend_from_name,
        "source": (
            "database"
            if has_saved_settings
            else (
                "environment"
                if provider_configured
                else "unconfigured"
            )
        ),
        "configured": provider_configured,
    }


def is_email_delivery_configured(
    sender_email: str | None = None,
    smtp_host: str | None = None,
) -> bool:
    """Return readiness for the platform mail provider only.

    The arguments remain for compatibility with older callers, but workspace
    sender and SMTP values are intentionally ignored.
    """
    platform_settings = get_platform_email_settings()

    if platform_settings["provider"] == "resend":
        return bool(platform_settings["configured"])
    return bool(
        platform_settings["smtp_host"]
        and platform_settings["smtp_from_email"]
    )


def get_platform_sender_details(
    settings: dict,
) -> tuple[str, str]:
    from app.modules.hosted_subdomains.context import current_portal
    portal = current_portal()
    if portal:
        return (settings["resend_from_email"] if settings["provider"] == "resend" else settings["smtp_from_email"],
                portal.branding["name"] + " via Decisionate")
    if settings["provider"] == "resend":
        return (
            settings["resend_from_email"],
            settings["resend_from_name"] or get_application().name,
        )

    return (
        settings["smtp_from_email"],
        settings["smtp_from_name"] or get_application().name,
    )


def get_email_delivery_source(
    sender_email: str | None = None,
    smtp_host: str | None = None,
) -> str:
    if is_email_delivery_configured():
        return "decisionate"

    return "unconfigured"


def require_email_delivery_configured(
    sender_email: str | None = None,
    smtp_host: str | None = None,
):
    if not is_email_delivery_configured(
        sender_email,
        smtp_host,
    ):
        raise HTTPException(
            status_code=503,
            detail=(
                "Email delivery is not configured. "
                "A platform administrator must configure the email provider."
            ),
        )


def _send_resend_message(
    message: EmailMessage,
    settings: dict,
) -> None:
    plain_part = message.get_body(
        preferencelist=("plain",)
    )
    html_part = message.get_body(
        preferencelist=("html",)
    )
    body = (
        plain_part.get_content()
        if plain_part is not None
        else message.get_content()
    )
    sender_name = settings["resend_from_name"] or get_application().name
    sender_email = settings["resend_from_email"]
    requested_sender_name, requested_sender_email = parseaddr(
        str(message.get("From") or "")
    )
    if (
        requested_sender_email
        and requested_sender_email.casefold()
        == sender_email.casefold()
    ):
        sender_name = requested_sender_name or sender_name
    payload = {
        "from": formataddr((sender_name, sender_email)),
        "to": [message["To"]],
        "subject": str(message["Subject"] or f"{get_application().name} message"),
        "text": body,
    }
    if html_part is not None:
        payload["html"] = html_part.get_content()
    if message.get("Reply-To"):
        payload["reply_to"] = [message["Reply-To"]]

    request = Request(
        settings["resend_api_url"],
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {settings['resend_api_key']}",
            "Content-Type": "application/json",
            "User-Agent": "Decisionate email delivery",
        },
        method="POST",
    )
    if message.get("X-Decisionate-Idempotency-Key"):
        request.add_header("Idempotency-Key", str(message["X-Decisionate-Idempotency-Key"]))
    try:
        with urlopen(
            request,
            timeout=settings["smtp_timeout_seconds"],
        ) as response:
            if response.status >= 300:
                raise RuntimeError(
                    f"Resend returned HTTP {response.status}"
                )
    except (HTTPError, URLError, TimeoutError, OSError) as error:
        raise RuntimeError("Resend email delivery failed") from error


def _send_platform_message(message: EmailMessage) -> None:
    settings = get_platform_email_settings()
    require_email_delivery_configured()
    if settings["provider"] == "resend":
        _send_resend_message(message, settings)
        return

    smtp_class = smtplib.SMTP_SSL if settings["smtp_use_ssl"] else smtplib.SMTP
    with smtp_class(
        settings["smtp_host"],
        settings["smtp_port"],
        timeout=settings["smtp_timeout_seconds"],
    ) as smtp:
        if settings["smtp_use_tls"] and not settings["smtp_use_ssl"]:
            smtp.starttls()
        if settings["smtp_username"]:
            smtp.login(settings["smtp_username"], settings["smtp_password"])
        refused_recipients = smtp.send_message(message) or {}
        if refused_recipients:
            raise RuntimeError(f"Email recipient refused: {refused_recipients}")


def send_platform_system_email(
    recipient: str,
    subject: str,
    body: str,
    reply_to: str | None = None,
    *,
    sender_name: str | None = None,
    branding: dict | None = None,
    idempotency_key: str | None = None,
) -> None:
    """Send a Decisionate-owned system message through the platform provider."""
    clean_recipient = str(recipient or "").strip()
    if not clean_recipient:
        raise HTTPException(
            status_code=400,
            detail="System email recipient is required",
        )

    platform_settings = get_platform_email_settings()
    require_email_delivery_configured()
    message = EmailMessage()
    from_email, from_name = get_platform_sender_details(
        platform_settings
    )
    if sender_name:
        from_name = " ".join(str(sender_name).split()) or from_name
    message["Subject"] = subject
    message["From"] = formataddr((from_name, from_email))
    message["To"] = clean_recipient
    if idempotency_key:
        message["X-Decisionate-Idempotency-Key"] = idempotency_key
    from app.modules.hosted_subdomains.context import current_portal
    if current_portal() and not reply_to:
        reply_to = current_portal().branding["support_email"]
    if reply_to:
        message["Reply-To"] = reply_to
    message.set_content(body)
    message.add_alternative(build_system_email_html(subject, body, branding=branding), subtype="html")

    try:
        _send_platform_message(message)
    except HTTPException:
        raise
    except Exception as error:
        logger.error(
            "System email delivery failed: %s",
            error,
        )
        raise HTTPException(
            status_code=502,
            detail="System email could not be delivered",
        ) from error


def report_grouping_lines(report):
    impact = is_impact_report(report)
    if report.get("weekly_report") and report["grain"] == "daily" and report.get("analysis_grain") == "weekly":
        return (["The completed week is assessed as a whole and day by day."] if report.get("weekly_anomaly_analysis") else []) + ["Weekly report: daily detail for the last completed Monday-Sunday; totals cover all seven days.",
                "Earlier history is grouped weekly. Business impact is assessed separately using weekly history." if impact else
                "Earlier history is grouped weekly. Relationship timing is measured in weeks."]
    if report.get("weekly_report"):
        return ["Weekly report: grouped weekly for totals and unusual changes." if impact else
                "Weekly report: grouped weekly for totals, unusual changes and relationships.",
                "Business impact is assessed using weekly history; instant-analysis settings are separate." if impact else
                "Relationship timing is measured in weeks; instant-analysis settings are separate."]
    return [f"Weekly summary: {report['grain']} detail.",
            f"Analysis group by: {report.get('analysis_grain', report['grain'])}."]


def report_dimension_lines(report):
    lines = []
    for selection in report.get("definition", {}).get("dimension_filters", []):
        label = next((metric["dataset_label"] for metric in report["metrics"] if metric["dataset_id"] == selection["dataset_id"]), f"Dataset {selection['dataset_id']}")
        values = ["Missing" if value is None else "Empty string" if value == "" else value for value in selection["values"]]
        lines.append(f"Filter: {label} / {selection['column']}: {', '.join(values)}")
    return lines


def report_anomaly_lines(report):
    if report.get("definition", {}).get("include_anomalies") is False:
        return ["Anomaly detection is off for this report."]
    if report.get("weekly_anomaly_analysis"):
        return ["Whole-week assessment", *anomaly_analysis_lines(report["weekly_anomaly_analysis"]),
                "Daily changes", *anomaly_analysis_lines(report.get("anomaly_analysis"))]
    return anomaly_analysis_lines(report.get("anomaly_analysis"))


def anomaly_analysis_lines(analysis):
    if not analysis:
        return ["Anomaly detection was not recorded in this report."]
    lines = [f"Assessed window: {analysis['window']['start']} to {analysis['window']['end']}.",
             f"Rolling history: up to {analysis['lookback_years']} years. Seasonal adjustment: "
             + ("enabled when supported." if analysis["seasonal_business"] else "off.")]
    for metric in analysis["metrics"]:
        label = f"{metric['dataset_label']} / {metric['label']}"
        status = metric["status"].replace("_", " ")
        outcome = (f"{metric['anomaly_count']} unusual changes" if metric["anomaly_count"] else "No unusual changes detected") if metric["evaluated_observations"] else "Not assessed"
        lines.append(f"{label}: {outcome} ({status}); assessed {metric['evaluated_observations']}/{metric['observations']} observed periods.")
        if metric["baselines"]:
            baseline = metric["baselines"][-1]
            lines.append(f"Baseline: trend" + (" + " + " + ".join(metric["seasonalities"]) if metric["seasonalities"] else " only")
                         + f"; {baseline['method'].replace('_', ' ')}; history {baseline['history_start']} to {baseline['history_end']}.")
        unit = metric.get("currency") or metric.get("unit") or "number"
        for point in metric.get("assessments", metric["anomalies"]):
            outcome = "within expected range" if point.get("unusual") is False else "above expected" if point["direction"] == "high" else "below expected"
            lines.append(f"{point['period']}: {outcome}. "
                         f"Actual: {format_anomaly_number(point['value'])}; expected: {format_anomaly_number(point['expected'])}; "
                         f"expected range: {format_anomaly_number(point['lower'])} to {format_anomaly_number(point['upper'])}; "
                         f"deviation: {format_anomaly_number(point['deviation'])} ({unit}).")
        lines.extend("Limitation: " + warning for warning in metric["warnings"])
    lines.extend(analysis["limitations"])
    return lines


def format_anomaly_number(value):
    return f"{value:.4e}" if value is not None and 0 < abs(value) < .01 else format_digest_number(value)


def weekly_decision_link(digest, item):
    from urllib.parse import urlencode, urlsplit
    url = clean_email_logo_url(digest.review_url)
    if not url or not item.get("workspace_id") or not isinstance(item.get("id"), int):
        return None
    origin = urlsplit(url)
    path = f"/decisions/{item['id']}?" + urlencode({"workspace_id": item["workspace_id"]})
    return f"{origin.scheme}://{origin.netloc}/auth/redirect?" + urlencode({"redirect_url": path})


def weekly_target_lines(report):
    def amount(value, currency):
        formatted = format_digest_number(value)
        return f"{currency} {formatted}" if currency else formatted

    lines = []
    for target in report.get("weekly_target_assessments", []):
        bound = "At least" if target["direction"] == "at_least" else "At most"
        currency = target["currency"]
        name = f"{target['dataset_label']} / {target['label']}"
        limit = amount(target["value"], currency)
        if target["status"] == "not_assessed":
            reason = {"metric_unavailable": "Metric unavailable", "currency_unavailable": "Currency not confirmed"}.get(
                target["reason"], f"{target['observed_days']} of 7 days have usable results")
            lines.append(f"{name}: {bound} {limit}. Not enough data to assess ({reason}).")
        else:
            actual = amount(target["actual"], currency)
            status = "Target met" if target["status"] == "met" else "Target missed"
            gap = target["gap"]
            difference = f" {amount(abs(gap), currency)} {'above' if gap > 0 else 'below'} target." if gap else ""
            lines.append(f"{name}: Actual {actual}. {bound} {limit}. {status}.{difference}")
    return lines


def weekly_forecast_lines(report):
    forecast = report.get("input_analysis") or report.get("outcome_forecast")
    if not forecast:
        return []
    metric = forecast["metric"]
    if forecast["status"] != "ready":
        return [f"{metric['label']}: {forecast['reason']}"]

    def amount(value, item):
        currency = item.get("currency")
        return f"{currency + ' ' if currency else ''}{format_digest_number(value)}"

    def model_range(part):
        if "lower" not in part or "upper" not in part:
            return ""
        return f" 95% model range: {amount(part['lower'], metric)} to {amount(part['upper'], metric)}."

    lines = []
    if "outcome_forecast" in report:  # Archived reports only.
        lines = [f"{metric['label']}: {amount(forecast['forecast_average'], metric)} per week for four weeks starting "
                 f"{forecast['points'][0]['period']}; recent average {amount(forecast['recent_average'], metric)} per week. "
                 "The baseline does not assume any changes to spending or operations."]
    model = forecast.get("regression") or {}
    if model.get("status") == "insufficient":
        lines.append(f"No reliable input contributions: {model['reason']}")
        if model.get("revenue_breakdown"):
            lines.append("No reliable revenue breakdown was calculated.")
    if model.get("status") != "ready":
        return lines
    peers = {item["metric"]["id"]: item["metric"] for item in model["inputs"]}
    shares = "; ".join(f"{item['metric']['label']} ({item['metric']['dataset_label']}): {item['share']:.1f}%"
                       for item in model["inputs"])
    if breakdown := model.get("revenue_breakdown"):
        if breakdown["status"] != "ready":
            lines.append(f"Revenue breakdown unavailable: {breakdown['reason']}")
        else:
            full = breakdown["basis"] == "modeled_components"
            reference = "observed zero spending" if breakdown["basis"] == "zero_spend" else "an observed low-spending mix (not zero spending)"
            method = ("not attributed to the selected expenses" if full else
                      f"not allocated to modeled expense changes relative to {reference}")
            lines.append(f"Modeled revenue breakdown for {breakdown['matched_periods']} of {breakdown['expected_periods']} matched weeks, "
                         f"{breakdown['window']['start']} to {breakdown['window']['end']}: "
                         f"{amount(breakdown['unallocated']['amount'], metric)} ({breakdown['unallocated']['percent']:.1f}%) "
                         f"of {amount(breakdown['observed'], metric)} recorded revenue is {method}."
                         f"{model_range(breakdown['unallocated'])} This is not proven organic revenue or causal attribution.")
            if allocated := breakdown.get("allocated"):
                title = "Full modeled contribution of selected expenses" if full else "Modeled difference from expense changes"
                lines.append(f"{title}: {amount(allocated['amount'], metric)} "
                             f"({allocated['percent']:.1f}%).{model_range(allocated)}")
            for item in breakdown["expenses"]:
                peer = peers[item["metric_id"]]
                start, end = item.get("lag_start", item["lag"]), item["lag"]
                delay = f"{end}-week delay" if start == end else f"{start} to {end} weeks after spending"
                lines.append(f"{peer['label']} ({peer['dataset_label']}): {amount(item['amount'], metric)} "
                             f"({item['percent']:.1f}% of recorded revenue), {delay}."
                             + (f" Reference spend {amount(item['reference_spend'], peer)} per week." if not full else "")
                             + model_range(item))
            label = "Other modeled factors" if full else "Modeled revenue at reference"
            lines.append(f"{label}: {amount(breakdown['baseline']['amount'], metric)}; "
                         f"unexplained difference: {amount(breakdown['unexplained']['amount'], metric)}.")
    if len(model["inputs"]) > 1:
        lines.append(f"Predictive contributions (prediction usefulness, not revenue shares): {shares}. These are not evidence of cause and effect.")
    shift = model.get("spending_shift") or {}
    if "action_plan" in report or not report["intelligence"].get("include_forecast_actions", True):
        return lines
    if shift.get("status") == "ready":
        down, up = shift["decrease"], shift["increase"]
        donor, receiver = peers[down["id"]], peers[up["id"]]
        lines.append(f"Same-budget spending test: only if both costs can directly affect {metric['label']} and do not overlap, "
                     f"try moving {amount(shift['amount'], shift)} per week. Reduce {donor['label']} ({donor['dataset_label']}) by "
                     f"{down['percent']:.1f}% and increase {receiver['label']} ({receiver['dataset_label']}) by {up['percent']:.1f}%. "
                     f"The model estimates {amount(shift['outcome_change'], metric)} more {metric['label']} per week once "
                     f"both delays have passed ({max(down['lag'], up['lag'])} week(s)). Review actual results. "
                     "No money is moved and improvement is not guaranteed.")
    elif shift.get("status") == "unavailable":
        lines.append(shift["reason"])
    elif candidate := next((item for item in model["inputs"] if item.get("scenario")), None):
        scenario, item = candidate["scenario"], candidate["metric"]
        before, change = scenario["input_reference"], scenario["input_change"]
        lines.append(f"Candidate test: {'increase' if change > 0 else 'decrease'} {item['label']} ({item['dataset_label']}) "
                     f"from {amount(before, item)} to {amount(before + change, item)} per week. Hold other inputs steady "
                     f"and check actual results after {candidate['lag']} week(s). This is a test, not a guaranteed result.")
    return lines


def weekly_analysis_sections(report):
    for section in report.get("weekly_results", []):
        lines = [("" if section["ready"] else "Not assessed. ") + section["headline"]]
        # The first product sales row is the combined total, not a ranked product.
        limit = 6 if section["kind"] == "product_sales" else 5
        for row in section["values"][:limit]:
            prior = f" (previous week: {row['previous']})" if row.get("previous") else ""
            lines.append(f"{row['label']}: {row['current']}{prior}")
        if len(section["values"]) > limit:
            lines.append("Open the full report for the remaining results.")
        lines.extend(section["notes"])
        if section.get("action"):
            lines.append("Next step: " + section["action"])
        yield section["title"], lines


def weekly_intelligence_email_sections(digest):
    intelligence = digest.cross_dataset_report["intelligence"]
    sections = list(weekly_analysis_sections(digest.cross_dataset_report))
    if digest.cross_dataset_report.get("tools_only"):
        return [("This week", [intelligence["summary"]]), *sections]
    findings = intelligence["findings"][:3]
    ids = {item["id"] for item in findings}
    actions = [item for item in intelligence["recommendations"] if item["finding_id"] in ids][:3]
    if not intelligence.get("include_forecast_actions", True):
        actions = []
    filters = report_dimension_lines(digest.cross_dataset_report)
    targets = weekly_target_lines(digest.cross_dataset_report)
    forecast = weekly_forecast_lines(digest.cross_dataset_report)
    return [("This week", [intelligence["summary"]]),
            *([("Weekly targets", targets)] if targets else []),
            *([("Input contributions" if digest.cross_dataset_report.get("input_analysis") else "Four-week outlook", forecast)] if forecast else []),
            *sections,
            *([("Selected data", filters)] if filters else []),
            ("Priority findings", [item["observation"] for item in findings] or ["No supported priority changes to highlight."]),
            ("Recommended investigations", [(f"Follow up Decision #{item['related_decision_id']}: " if item.get("related_decision_id") else "") + item["action"] for item in actions] or ["No new metric investigation recommended." if sections else "No new action recommended."]),
            ("Decisions and outcomes", [f"{item['title']}: {item['assessment']}".rstrip(".") + "." for item in intelligence["decisions"]] or ["No relevant decision progress recorded."]),
            ("Data limitations", intelligence["quality"][:3])]


def weekly_intelligence_email_html(digest):
    primary = clean_email_brand_color(digest.brand_primary_color, "#2563EB")
    logo_url = clean_email_logo_url(digest.brand_logo_url)
    header = (f'<img src="{escape_html(logo_url, quote=True)}" alt="{escape_html(digest.brand_name)}" width="160" style="max-width:160px;height:auto;">'
              if digest.is_managed_client and logo_url else
              f'<p style="font-weight:bold;">{escape_html(digest.agency_name or digest.brand_name)}</p>' if digest.is_managed_client else build_decisionate_email_header())
    sections = ""
    decisions = digest.cross_dataset_report["intelligence"]["decisions"]
    for title, lines in weekly_intelligence_email_sections(digest):
        sections += f'<h2 style="font-size:18px;margin:24px 0 12px;">{escape_html(title)}</h2>'
        for index, line in enumerate(lines):
            href = weekly_decision_link(digest, decisions[index]) if title == "Decisions and outcomes" and decisions else None
            action = f' <a href="{escape_html(href, quote=True)}">View decision</a>' if href else ""
            sections += f'<p style="font-size:14px;line-height:1.6;overflow-wrap:anywhere;">{escape_html(line)}{action}</p>'
    url = clean_email_logo_url(digest.review_url)
    link = f'<p><a href="{escape_html(url, quote=True)}" style="color:{primary};font-weight:bold;">Read the full report</a></p>' if url else ""
    return ('<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<title>Weekly Intelligence</title></head><body style="margin:0;background:#F8FAFC;color:#1F2937;font-family:Arial,sans-serif;">'
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 16px;">'
            '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:white;">'
            f'<tr><td style="padding:24px;">{header}<h1 style="font-size:22px;">Weekly Intelligence</h1>{sections}{link}'
            f'<p style="font-size:12px;color:#4B5563;">Prepared for {escape_html(digest.workspace_name or digest.brand_name)} by {escape_html(digest.agency_name or digest.brand_name)}. '
            f'Powered by {escape_html(get_application().name)}.</p></td></tr></table></td></tr></table></body></html>')


def build_weekly_report_email_text(
    digest: WeeklyReportDigestResponse,
) -> str:
    if (digest.cross_dataset_report or {}).get("intelligence"):
        sections = weekly_intelligence_email_sections(digest)
        for title, lines in sections:
            if title == "Decisions and outcomes":
                for index, item in enumerate(digest.cross_dataset_report["intelligence"]["decisions"]):
                    url = weekly_decision_link(digest, item)
                    if url:
                        lines[index] += "\nView decision: " + url
        return "\n\n".join([digest.subject, *(title + "\n" + "\n".join(lines) for title, lines in sections),
                              "Read the full report: " + (digest.review_url or ""),
                              f"Prepared for {digest.workspace_name or digest.brand_name} by {digest.agency_name or digest.brand_name}."])
    lines = [
        digest.subject,
        "",
        digest.preview_text,
        "",
        "KPI metrics",
    ]
    if digest.cross_dataset_report:
        report = digest.cross_dataset_report
        review_lines = ["Cross-dataset business review", report["business_question"],
                        f"Reporting window: {report['window']['start']} to {report['window']['end']}",
                        f"Previous window: {report['previous_window']['start']} to {report['previous_window']['end']}",
                        f"Coverage: {report['status']}"]
        review_lines.extend(report_grouping_lines(report))
        review_lines.extend(report_dimension_lines(report))
        if targets := weekly_target_lines(report):
            review_lines.extend(["", "Weekly targets", *targets, ""])
        review_lines.extend(impact_lines(report))
        review_lines.extend(report["observations"])
        review_lines.extend(report["contrasts"])
        review_lines.extend(["", "Unusual changes (anomaly detection)", *report_anomaly_lines(report)])
        if not is_impact_report(report):
            review_lines.extend(["", "Relationship findings"])
            review_lines.extend(item.get("business_summary", item["interpretation"]) for item in report["findings"] if item["id"] in report["included_findings"])
        review_lines.extend("Warning: " + warning for warning in report["warnings"])
        review_lines.extend(f"Decision: {item['title']} ({item['status']}). Expected: {item['expected_outcome'] or 'Not recorded'}. Actual: {item['actual_outcome'] or 'Not yet recorded'}."
                            for item in report.get("decisions", []))
        if not is_impact_report(report):
            review_lines.extend(report["limitations"])
        lines[4:4] = review_lines + [""]

    if digest.ai_analysis:
        lines[4:4] = [
            "Analysis",
            digest.ai_analysis.summary,
            f"Analysis confidence: {digest.ai_analysis.confidence}",
            "Analysis source: "
            + get_weekly_report_analysis_source_label(
                digest.ai_analysis,
            ),
            "",
        ]

        learning_context = digest.ai_analysis.learning_context
        evidence_parts = []
        if learning_context:
            evidence_parts = []
            learning_scope_labels = {
                "workspace": "workspace decisions",
                "dataset": "this dataset's decisions",
                "metric": "this metric's decisions",
                "decision": "this decision's history",
            }
            learning_scope = learning_scope_labels.get(
                learning_context.learning_scope,
                "workspace decisions",
            )
            if learning_context.recorded_outcome_count > 0:
                evidence_parts.append(
                    f"{learning_context.recorded_outcome_count} recorded "
                    "decision outcome"
                    + (
                        "s"
                        if learning_context.recorded_outcome_count != 1
                        else ""
                    )
                )
                outcome_breakdown = []
                if learning_context.successful_outcome_count > 0:
                    outcome_breakdown.append(
                        f"{learning_context.successful_outcome_count} successful"
                    )
                if learning_context.partially_successful_outcome_count > 0:
                    outcome_breakdown.append(
                        f"{learning_context.partially_successful_outcome_count} partially successful"
                    )
                if learning_context.unsuccessful_outcome_count > 0:
                    outcome_breakdown.append(
                        f"{learning_context.unsuccessful_outcome_count} unsuccessful"
                    )
                if outcome_breakdown:
                    evidence_parts.append(
                        "Outcome pattern: "
                        + ", ".join(outcome_breakdown)
                    )
                if learning_context.historical_success_rate is not None:
                    evidence_parts.append(
                        "Weighted historical success signal: "
                        f"{learning_context.historical_success_rate:.0%}"
                    )
            if learning_context.recorded_recommendation_count > 0:
                evidence_parts.append(
                    f"{learning_context.recorded_recommendation_count} prior recommendation"
                    + (
                        "s"
                        if learning_context.recorded_recommendation_count != 1
                        else ""
                    )
                    + " with recorded results"
                )
            if learning_context.recorded_lesson_count > 0:
                evidence_parts.append(
                    f"{learning_context.recorded_lesson_count} recorded "
                    "decision lesson"
                    + (
                        "s"
                        if learning_context.recorded_lesson_count != 1
                        else ""
                    )
                )

        if learning_context and evidence_parts:
            lines[4:4] = [
                "Learning context: informed by "
                + " and ".join(evidence_parts)
                + f" from {learning_scope}.",
                "",
            ]

    if digest.metrics:
        for metric in digest.metrics:
            lines.extend([
                "",
                f"- {metric.column} ({metric.dataset_name})",
            ])
            if digest.cross_dataset_report:
                lines.extend([f"  Value: {format_digest_number(metric.total)}",
                              f"  Unit: {metric.currency or metric.unit or 'number'}",
                              f"  Previous week: {format_digest_number(metric.previous_value)}",
                              f"  Change: {metric.change_percent:+.1f}%" if metric.change_percent is not None else "  Change: percentage unavailable"])
                lines.extend("  Warning: " + warning for warning in metric.warnings)
            else:
                lines.extend([
                    f"  Total: {format_digest_number(metric.total)}",
                    f"  Average: {format_digest_number(metric.average)}",
                    f"  Minimum: {format_digest_number(metric.minimum)}",
                    f"  Maximum: {format_digest_number(metric.maximum)}",
                ])
            if metric.target is not None:
                lines.append(
                    "  KPI target: "
                    + format_digest_number(metric.target)
                )
    else:
        lines.append(
            "- No matching KPI metrics are available yet."
        )

    if digest.relationships:
        lines.extend([
            "",
            "Cross-source evidence",
        ])
        for relationship in digest.relationships:
            correlation = (
                f"{relationship.correlation:.2f}"
                if relationship.correlation is not None
                else relationship.relationship_strength
            )
            lines.extend([
                "",
                f"- {relationship.name}",
                f"  {relationship.left_dataset_name} · "
                f"{relationship.left_metric} -> "
                f"{relationship.right_dataset_name} · "
                f"{relationship.right_metric}",
                f"  Relationship: {relationship.direction} "
                f"({correlation}) across "
                f"{relationship.matched_period_count} shared "
                f"{relationship.period} periods",
                f"  Evidence: {relationship.decision_context}",
            ])
            if relationship.history_window:
                lines.append(f"  Historical window: {relationship.history_window['start']} to {relationship.history_window['end']}")

    if digest.ai_analysis and digest.ai_analysis.risks:
        lines.extend([
            "",
            "Risks to review",
        ])

        for risk in digest.ai_analysis.risks:
            lines.append(
                f"- {risk}"
            )

    if digest.recommendations:
        lines.extend([
            "",
            "Recommendations",
        ])

        for recommendation in digest.recommendations:
            lines.append(
                f"- {recommendation}"
            )

    if digest.unavailable_datasets:
        lines.extend([
            "",
            "Unavailable datasets",
            ", ".join(
                digest.unavailable_datasets
            ),
        ])

    if digest.decision_template_url:
        lines.extend([
            "",
            "Review report" if digest.cross_dataset_report else "Start a decision from a template",
            digest.decision_template_url,
        ])

    lines.extend([
        "",
        f"Generated by {digest.brand_name}.",
    ])
    if digest.is_managed_client:
        agency_name = digest.agency_name or digest.brand_name
        lines.extend([
            (
                f"Prepared for {digest.workspace_name} by {agency_name}."
                if digest.workspace_name else f"Prepared by {agency_name}."
            ),
            f"Powered by {get_application().name}",
        ])

    return "\n".join(lines)


def clean_email_brand_color(
    value: str | None,
    default: str,
) -> str:
    clean_value = str(value or "").strip()
    if re.fullmatch(r"#[0-9a-fA-F]{6}", clean_value):
        return clean_value
    return default


def build_weekly_report_email_html(
    digest: WeeklyReportDigestResponse,
) -> str:
    if (digest.cross_dataset_report or {}).get("intelligence"):
        return weekly_intelligence_email_html(digest)
    primary_color = clean_email_brand_color(
        digest.brand_primary_color,
        "#2563EB",
    )
    accent_color = clean_email_brand_color(
        digest.brand_accent_color,
        "#14B8A6",
    )
    raw_brand_name = str(digest.brand_name or get_application().name)
    raw_workspace_name = str(
        digest.workspace_name or digest.brand_name
    )
    brand_name = escape_html(raw_brand_name)
    workspace_name = escape_html(raw_workspace_name)
    logo_url = clean_email_logo_url(digest.brand_logo_url)
    agency_logo = (
        f'<img src="{escape_html(logo_url, quote=True)}" '
        f'alt="{brand_name}" width="160" '
        'style="display:block;max-width:160px;height:auto;margin:0 auto 24px;">'
        if logo_url
    else (
            f'<div style="color:{primary_color};font-size:20px;'
            f'font-weight:700;margin:0 auto 24px;text-align:center;">'
            f"{brand_name}</div>"
        )
    )
    logo = agency_logo if digest.is_managed_client else build_decisionate_email_header()
    title = (
        "Weekly Performance Alert"
        if digest.is_managed_client
        else "KPI Performance Digest"
    )
    escaped_title = escape_html(title)
    escaped_subject = escape_html(digest.subject)

    metric_rows = []
    for metric in digest.metrics:
        metric_name = escape_html(metric.column)
        dataset_name = escape_html(metric.dataset_name)
        metric_value = format_digest_number(
            metric.total
            if metric.total is not None
            else metric.average
        )
        target_markup = ""
        if digest.cross_dataset_report:
            change = f"{metric.change_percent:+.1f}%" if metric.change_percent is not None else "No comparable non-zero baseline"
            target_markup = (
                '<div style="color:#475569;font-size:12px;margin-top:4px;">'
                f'{escape_html(metric.currency or metric.unit or "number")} / Previous week: '
                f'{escape_html(format_digest_number(metric.previous_value))} / {escape_html(change)}</div>'
            )
            target_markup += "".join(f'<div style="color:#92400e;font-size:12px;">{escape_html(warning)}</div>' for warning in metric.warnings)
        if metric.target is not None:
            target_markup += (
                '<div style="color:#64748B;font-size:12px;margin-top:4px;">'
                "Target: "
                f"{escape_html(format_digest_number(metric.target))}"
                "</div>"
            )
        metric_rows.append(
            "<tr>"
            '<td style="border-bottom:1px solid #E2E8F0;padding:14px 0;">'
            f'<div style="color:#0F172A;font-size:15px;font-weight:700;">{metric_name}</div>'
            f'<div style="color:#64748B;font-size:12px;margin-top:3px;">{dataset_name}</div>'
            f"{target_markup}"
            "</td>"
            '<td align="right" style="border-bottom:1px solid #E2E8F0;'
            'padding:14px 0;color:#0F172A;font-size:17px;font-weight:700;'
            f'white-space:nowrap;">{escape_html(metric_value)}</td>'
            "</tr>"
        )
    metrics_markup = "".join(metric_rows)
    if not metrics_markup:
        metrics_markup = (
            '<tr><td colspan="2" style="color:#64748B;padding:14px 0;">'
            "No matching KPI metrics are available yet."
            "</td></tr>"
        )

    recommendation_items = "".join(
        f'<li style="margin:0 0 10px;">{escape_html(recommendation)}</li>'
        for recommendation in digest.recommendations
    )
    if not recommendation_items:
        recommendation_items = (
            '<li style="margin:0;">No recommendation is available yet.</li>'
        )
    recommendation_heading = (
        "Recommendation"
        if len(digest.recommendations) == 1
        else "Recommendations"
    )
    analysis_markup = ""
    cross_markup = ""
    if digest.cross_dataset_report:
        report = digest.cross_dataset_report
        statements = report_grouping_lines(report) + report_dimension_lines(report) + report["observations"] + report["contrasts"]
        if not is_impact_report(report):
            statements += [item.get("business_summary", item["interpretation"]) for item in report["findings"] if item["id"] in report["included_findings"]]
        statements += ["Warning: " + warning for warning in report["warnings"]]
        statements += [f"Decision: {item['title']} ({item['status']}). Expected: {item['expected_outcome'] or 'Not recorded'}. Actual: {item['actual_outcome'] or 'Not yet recorded'}."
                       for item in report.get("decisions", [])]
        if not is_impact_report(report):
            statements += report["limitations"]
        cross_markup = (
            '<section style="margin-top:24px;color:#334155;font-size:14px;line-height:1.6;">'
            '<h2 style="font-size:18px;margin:0 0 10px;">Cross-dataset business review</h2>'
            f'<p>{escape_html(report["business_question"])}</p>'
            f'<p>{escape_html(report["window"]["start"])} to {escape_html(report["window"]["end"])}; '
            f'compared with {escape_html(report["previous_window"]["start"])} to {escape_html(report["previous_window"]["end"])}</p>'
            '<ul style="padding-left:20px;">'
            + "".join(f'<li style="margin-bottom:8px;">{escape_html(statement)}</li>' for statement in statements)
            + '</ul></section>'
            + '<section style="margin-top:24px;color:#334155;font-size:14px;line-height:1.6;">'
            + '<h2 style="font-size:18px;margin:0 0 10px;">Unusual changes (anomaly detection)</h2><ul style="padding-left:20px;">'
            + "".join(f'<li style="margin-bottom:8px;">{escape_html(line)}</li>' for line in report_anomaly_lines(report))
            + '</ul></section>'
        )
        if report.get("impact_analysis"):
            cross_markup = (
                '<section style="margin-top:24px;color:#1f2937;font-size:14px;line-height:1.6;">'
                '<h2 style="font-size:18px;margin:0 0 10px;">Did your business change help?</h2>'
                + "".join(f'<p>{escape_html(line)}</p>' for line in impact_lines(report))
                + '</section>' + cross_markup
            )
        if targets := weekly_target_lines(report):
            cross_markup = ('<section style="margin-top:24px;font-size:14px;line-height:1.6;">'
                            '<h2 style="font-size:18px;">Weekly targets</h2>'
                            + "".join(f'<p>{escape_html(line)}</p>' for line in targets)
                            + '</section>' + cross_markup)
    if digest.ai_analysis:
        analysis_markup = (
            '<p style="color:#475569;font-size:14px;line-height:1.6;'
            f'margin:0 0 20px;">{escape_html(digest.ai_analysis.summary)}</p>'
        )
    review_url = digest.review_url or digest.decision_template_url
    review_markup = ""
    if review_url:
        review_markup = (
            '<table role="presentation" cellpadding="0" cellspacing="0" '
            'border="0" style="margin:28px auto 0;">'
            "<tr><td>"
            f'<a href="{escape_html(review_url, quote=True)}" '
            f'style="background:{accent_color};border-radius:5px;color:#FFFFFF;'
            'display:inline-block;font-size:14px;font-weight:700;padding:12px 20px;'
            'text-decoration:none;">Review report</a>'
            "</td></tr></table>"
        )

    prepared_by = (
        str(digest.agency_name or raw_brand_name)
        if digest.is_managed_client else raw_brand_name
    )
    if digest.workspace_name:
        prepared_for = (
            f"Prepared for {raw_workspace_name} by {prepared_by}"
        )
    else:
        prepared_for = f"Prepared by {prepared_by}"
    escaped_prepared_for = escape_html(prepared_for)

    return (
        "<!doctype html>"
        '<html lang="en"><body style="margin:0;background:#F8FAFC;'
        'font-family:Arial,Helvetica,sans-serif;color:#0F172A;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'border="0" style="background:#F8FAFC;"><tr><td align="center" '
        'style="padding:32px 16px;">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'border="0" style="max-width:600px;background:#FFFFFF;border:1px solid '
        '#E2E8F0;border-radius:8px;overflow:hidden;">'
        f'<tr><td style="height:6px;background:{primary_color};font-size:0;">&nbsp;</td></tr>'
        '<tr><td style="padding:34px 40px 28px;">'
        f"{logo}"
        f'<p style="color:#64748B;font-size:12px;letter-spacing:.04em;'
        f'margin:0 0 8px;text-align:center;text-transform:uppercase;">{brand_name}</p>'
        f'<h1 style="color:#0F172A;font-size:26px;line-height:1.2;margin:0;'
        f'text-align:center;">{escaped_title}</h1>'
        f'<p style="color:#334155;font-size:18px;margin:8px 0 6px;text-align:center;">'
        f"{workspace_name}</p>"
        f'<p style="color:#64748B;font-size:12px;margin:0;text-align:center;">'
        f"{escaped_subject}</p>"
        f"{cross_markup}"
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'border="0" style="margin-top:30px;">'
        f"{metrics_markup}"
        "</table>"
        f'<div style="border-left:4px solid {primary_color};margin-top:30px;'
        'padding:2px 0 2px 16px;">'
        f'<h2 style="color:#0F172A;font-size:14px;letter-spacing:.04em;'
        f'margin:0 0 12px;text-transform:uppercase;">{recommendation_heading}</h2>'
        f"{analysis_markup}"
        f'<ul style="color:#334155;font-size:14px;line-height:1.5;margin:0;padding-left:20px;">'
        f"{recommendation_items}</ul></div>"
        f"{review_markup}"
        '<div style="border-top:1px solid #E2E8F0;margin-top:34px;padding-top:20px;'
        'text-align:center;">'
        f'<p style="color:#475569;font-size:13px;margin:0 0 8px;">{escaped_prepared_for}</p>'
        f'<p style="color:#94A3B8;font-size:12px;margin:0;">Powered by {escape_html(get_application().name)}</p>'
        '</div></td></tr></table></td></tr></table>'
        "</body></html>"
    )


def get_weekly_report_analysis_source_label(
    analysis: WeeklyReportAIAnalysis,
) -> str:
    if analysis.source != "rules":
        return f"AI analysis ({analysis.model or 'configured provider'})"

    fallback_labels = {
        "provider_unavailable": "AI provider unavailable",
        "unsupported_provider": "unsupported AI provider",
        "not_configured": "AI provider not configured",
        "credits_exhausted": "AI credits exhausted",
    }
    fallback_label = fallback_labels.get(
        analysis.fallback_reason or "not_configured",
        "AI provider unavailable",
    )
    return f"deterministic rules fallback ({fallback_label})"


def format_digest_number(
    value: float | None,
) -> str:
    if value is None:
        return "—"

    return f"{value:,.2f}"


def build_weekly_report_email_message(
    digest: WeeklyReportDigestResponse,
    recipient: str,
    platform_settings: dict | None = None,
) -> EmailMessage:
    platform_settings = (
        platform_settings
        or get_platform_email_settings()
    )
    from_email, from_name = get_platform_sender_details(
        platform_settings
    )
    if digest.is_managed_client:
        agency_name = " ".join(str(digest.agency_name or digest.brand_name).split())
        from_name = f"{agency_name} via {get_application().name}"
    sender = formataddr((from_name, from_email))

    message = EmailMessage()
    message["Subject"] = digest.subject
    message["From"] = sender
    message["To"] = recipient
    from app.modules.hosted_subdomains.context import current_portal
    if current_portal():
        message["Reply-To"] = current_portal().branding["support_email"]
    message.set_content(
        build_weekly_report_email_text(
            digest
        )
    )
    message.add_alternative(
        build_weekly_report_email_html(
            digest
        ),
        subtype="html",
    )

    return message


def send_weekly_report_email(
    digest: WeeklyReportDigestResponse,
    smtp_settings: dict | None = None,
) -> dict:
    """Send a report through the platform-configured provider only."""
    platform_settings = get_platform_email_settings()
    require_email_delivery_configured()

    host = platform_settings["smtp_host"]
    port = platform_settings["smtp_port"]
    username = platform_settings["smtp_username"]
    password = platform_settings["smtp_password"]
    use_tls = platform_settings["smtp_use_tls"]
    use_ssl = platform_settings["smtp_use_ssl"]
    timeout_seconds = platform_settings["smtp_timeout_seconds"]

    if not digest.recipient_emails:
        raise HTTPException(
            status_code=400,
            detail="No weekly report recipients are configured",
        )

    if platform_settings["provider"] == "resend":
        delivered_recipients: list[str] = []
        try:
            for recipient in digest.recipient_emails:
                message = build_weekly_report_email_message(
                    digest,
                    recipient,
                    platform_settings,
                )
                _send_resend_message(message, platform_settings)
                delivered_recipients.append(recipient)
        except Exception as error:
            failed_recipients = [
                recipient
                for recipient in digest.recipient_emails
                if recipient not in delivered_recipients
            ]
            raise WeeklyReportEmailDeliveryError(
                detail=(
                    "Weekly report email could not be sent to "
                    f"{len(failed_recipients)} recipient"
                    f"{'s' if len(failed_recipients) != 1 else ''}. "
                    f"{len(delivered_recipients)} recipient"
                    f"{'s were' if len(delivered_recipients) != 1 else ' was'} delivered."
                ),
                recipients=[*digest.recipient_emails],
                delivered_recipients=delivered_recipients,
            ) from error
        return {
            "delivered_count": len(delivered_recipients),
            "recipients": delivered_recipients,
        }

    delivered_recipients: list[str] = []
    failed_recipients: list[str] = []
    delivery_error: Exception | None = None

    try:
        smtp_class = (
            smtplib.SMTP_SSL
            if use_ssl
            else smtplib.SMTP
        )

        with smtp_class(
            host,
            port,
            timeout=timeout_seconds,
        ) as smtp:
            if use_tls and not use_ssl:
                smtp.starttls()

            if username:
                smtp.login(
                    username,
                    password,
                )

            for recipient in digest.recipient_emails:
                try:
                    refused_recipients = smtp.send_message(
                        build_weekly_report_email_message(
                            digest,
                            recipient,
                            platform_settings,
                        )
                    ) or {}
                    if refused_recipients:
                        failed_recipients.append(recipient)
                    else:
                        delivered_recipients.append(recipient)
                except Exception as error:
                    failed_recipients.append(recipient)
                    delivery_error = error
    except Exception as error:
        delivery_error = error
        failed_recipients.extend(
            recipient
            for recipient in digest.recipient_emails
            if recipient not in delivered_recipients
            and recipient not in failed_recipients
        )

    if failed_recipients or delivery_error:
        logger.error(
            "Weekly report email delivery failed: %s",
            delivery_error or f"refused recipients: {failed_recipients}",
        )
        raise WeeklyReportEmailDeliveryError(
            detail=(
                "Weekly report email could not be sent to "
                f"{len(failed_recipients)} recipient"
                f"{'s' if len(failed_recipients) != 1 else ''}. "
                f"{len(delivered_recipients)} recipient"
                f"{'s were' if len(delivered_recipients) != 1 else ' was'} delivered."
            ),
            recipients=[*digest.recipient_emails],
            delivered_recipients=delivered_recipients,
        )

    return {
        "delivered_count": len(
            delivered_recipients
        ),
        "recipients": [
            *delivered_recipients,
        ],
    }


def send_support_request_email(
    request_type: str,
    requester_email: str,
    subject: str,
    message: str,
    page_url: str,
    user_id: str,
    workspace_id: str,
    authenticated_email: str = "",
    workspace_name: str = "",
    workspace_role: str = "",
    user_agent: str = "",
    referer: str = "",
):
    require_email_delivery_configured()

    platform_settings = get_platform_email_settings()
    host = platform_settings["smtp_host"]
    port = platform_settings["smtp_port"]
    username = platform_settings["smtp_username"]
    password = platform_settings["smtp_password"]
    use_tls = platform_settings["smtp_use_tls"]
    use_ssl = platform_settings["smtp_use_ssl"]
    timeout_seconds = platform_settings["smtp_timeout_seconds"]
    from_email, from_name = get_platform_sender_details(
        platform_settings
    )
    from_name = from_name or f"{get_application().name} Support"
    recipient = clean_env_value(
        "SUPPORT_EMAIL",
        "support@decisionate.ca" if get_application().is_default else "",
    )
    if not recipient:
        raise HTTPException(503, "Support email delivery is not configured for this application.")

    email = EmailMessage()
    email["Subject"] = f"[{get_application().name} {request_type}] {subject}"
    email["From"] = f"{from_name} <{from_email}>"
    email["To"] = recipient
    email["Reply-To"] = requester_email
    email.set_content(
        "\n".join([
            f"Request type: {request_type}",
            f"Requester: {requester_email}",
            f"Authenticated account: {authenticated_email or 'Unavailable'}",
            f"User ID: {user_id}",
            f"Workspace: {workspace_name or 'Unavailable'}",
            f"Workspace ID: {workspace_id}",
            f"Workspace role: {workspace_role or 'Unavailable'}",
            f"Received UTC: {datetime.now(timezone.utc).isoformat()}",
            f"Page: {page_url or 'Not provided'}",
            f"Referrer: {referer or 'Not provided'}",
            f"User agent: {user_agent or 'Not provided'}",
            "",
            subject,
            "",
            message,
        ])
    )
    email.add_alternative(
        build_system_email_html(str(email["Subject"]), email.get_content()),
        subtype="html",
    )

    try:
        if platform_settings["provider"] == "resend":
            _send_resend_message(email, platform_settings)
        else:
            smtp_class = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
            with smtp_class(
                host,
                port,
                timeout=timeout_seconds,
            ) as smtp:
                if use_tls and not use_ssl:
                    smtp.starttls()
                if username:
                    smtp.login(username, password)
                refused_recipients = smtp.send_message(email) or {}
                if refused_recipients:
                    raise RuntimeError(
                        f"Support recipient refused: {refused_recipients}"
                    )
    except HTTPException:
        raise
    except Exception as error:
        logger.error(
            "Support request email delivery failed: %s",
            error,
        )
        raise HTTPException(
            status_code=502,
            detail="Support message could not be delivered",
        ) from error
