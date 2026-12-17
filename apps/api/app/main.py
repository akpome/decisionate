import os
import logging

from fastapi import FastAPI
from fastapi import HTTPException

from app.db.database import SessionLocal
from app.db.schema_migrations import prepare_runtime_schema
from fastapi.responses import JSONResponse
from starlette.middleware.gzip import GZipMiddleware
from starlette.concurrency import run_in_threadpool

from app.modules.datasets.router import (
    router as datasets_router,
)
from app.modules.correlation.router import router as correlation_router
from app.modules.reports.router import router as reports_router
from app.modules.reports.public import router as public_reports_router
from app.modules.share_emails import router as share_emails_router
from app.modules.budget_planner.router import router as budget_planner_router
from app.modules.performance.router import router as performance_router

from app.modules.organizations.router import (
    router as organization_router,
)

from app.modules.alerts.router import (
    router as alerts_router,
)
from app.modules.alerts.email_delivery import (
    is_email_delivery_configured,
)
from app.modules.billing.router import (
    router as billing_router,
)
from app.modules.billing.service import (
    get_billing_config,
    is_billing_configured,
)
from app.modules.billing.lifecycle import (
    billing_enforcement_enabled,
    build_subscription_access_state,
    get_subscription_for_workspace,
    is_subscription_exempt_path,
    subscription_access_error,
)
from app.modules.billing.notifications import (
    get_billing_scheduler_secret,
)
from app.modules.oauth.router import (
    router as oauth_router,
)

from app.modules.ai.router import (
    router as ai_router,
)
from app.modules.ai.service import (
    build_ai_status,
)

from app.modules.forecasting.router import (
    router as forecasting_router,
)
from app.modules.forecasting.saved import router as saved_forecast_router

from app.modules.datasets.services.analytics_engine import (
    build_analytics_engine_status,
)
from app.modules.datasets.services.google_analytics import (
    is_google_analytics_connector_available,
)

from app.modules.public_dashboard import (
    router as public_dashboard_router,
)
from app.modules.demo_dashboard import (
    router as demo_dashboard_router,
)

from app.modules.platform_admin import (
    ensure_platform_admin_roles,
    router as platform_admin_router,
)
from app.modules.white_label import router as white_label_router
from app.modules.hosted_portals import router as hosted_portal_router
from app.modules.hosted_subdomains.router import router as hosted_subdomain_router
from app.modules.hosted_subdomains.admin import router as hosted_subdomain_admin_router
from app.modules.white_label_availability import router as white_label_availability_router
from app.modules.maintenance import (
    router as maintenance_router,
)
from app.modules.support.router import (
    router as support_router,
)

from app.modules.decisions import (
    router as decisions_router
)

from app.modules.decisions.models import Decision as Decision
from app.modules.decisions.activity_models import DecisionActivity as DecisionActivity
from app.modules.auth_context import (
    get_auth_context,
    is_organization_management_path,
)
from app.modules.usage_activity import (
    collect_usage_activity,
)
from app.infrastructure.cache import build_cache_status
from app.infrastructure.object_storage import build_storage_status
from app.configuration import (
    build_runtime_configuration_status,
    get_runtime_configuration,
)
from app.security.config import (
    build_security_configuration_status,
    validate_production_security_configuration,
)
from app.security.request_limits import RequestBodyLimitMiddleware
from app.security.rate_limits import consume_workspace_request
from app.infrastructure.monitoring import configure_error_monitoring
from app.modules.marketing.router import router as marketing_router
from app.modules.marketing.hooks import install_marketing_hooks
from app.application_context import applications, validate_applications
from app.modules.applications import ApplicationContextMiddleware, ApplicationCORSMiddleware, install_api_contract, router as application_router


logger = logging.getLogger(__name__)


configure_error_monitoring()
validate_production_security_configuration()
validate_applications()

prepare_runtime_schema()
ensure_platform_admin_roles()

app = FastAPI(
    title="Decisionate API"
)
app.include_router(application_router)
install_marketing_hooks()
app.include_router(marketing_router)


def get_allowed_origins():
    runtime = get_runtime_configuration()
    configured_origins = list(runtime.cors_allowed_origins)
    for application in applications(include_hosted=False).values():
        if not application.is_default:
            configured_origins.extend(application.allowed_origins)
    configured_web_origin = runtime.web_url.strip().rstrip("/")

    if (
        configured_web_origin and
        configured_web_origin not in configured_origins
    ):
        configured_origins.append(configured_web_origin)

    # Decisionate is served from both the apex and www production hostnames.
    # Treat those two explicitly-owned origins as aliases so a deployment does
    # not silently lose CORS when the web host redirects between them.
    decisionate_origins = {
        "https://decisionate.ca",
        "https://www.decisionate.ca",
    }
    configured_hosts = {
        origin
        for origin in configured_origins
        if origin in decisionate_origins
    }
    if configured_hosts:
        configured_origins.extend(
            origin
            for origin in decisionate_origins
            if origin not in configured_origins
        )

    if configured_origins:
        return configured_origins

    return [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:3001",
        "http://127.0.0.1:3001",
    ]


# =========================
# API Authentication Boundary For Protected Product Routes
# =========================

def _load_subscription_access_state(workspace_id):
    from app.modules.billing.renewals import reconcile_subscription_if_needed

    db = SessionLocal()
    try:
        subscription = get_subscription_for_workspace(db, workspace_id)
        reconcile_subscription_if_needed(db, subscription)
        return build_subscription_access_state(subscription)
    finally:
        db.close()


@app.middleware("http")
async def enforce_product_route_auth(
    request,
    call_next,
):
    protected_prefixes = (
        "/datasets",
        "/organizations",
        "/alerts",
        "/forecasting",
        "/decisions",
        "/billing",
        "/ai",
        "/marketing",
        "/api/v2/budget-plans",
        "/api/v2/saved-forecasts",
        "/api/v2/performance-analyses",
        "/api/v2/share-emails",
    )

    if (
        request.method != "OPTIONS"
        and request.url.path.startswith(protected_prefixes)
        and request.url.path not in {
            "/datasets/source-connections/sync-due",
            "/alerts/weekly-report/send-due",
            "/billing/lifecycle/send-due",
            "/billing/webhook",
            "/marketing/consent",
            "/marketing/webhook",
            "/marketing/unsubscribe",
            "/marketing/reconcile",
        }
        and not request.url.path.startswith("/billing/webhook/")
    ):
        try:
            management_options = {"allow_managed_client_workspace": True} if is_organization_management_path(request.url.path) else {}
            request.state.auth_context = await run_in_threadpool(
                get_auth_context,
                request,
                **management_options,
            )
        except HTTPException as error:
            return JSONResponse(
                status_code=error.status_code,
                content={
                    "detail": error.detail,
                },
            )

        if get_runtime_configuration().app_env == "production":
            allowed = await run_in_threadpool(
                consume_workspace_request, request.state.auth_context.workspace_id,
            )
            if not allowed:
                return JSONResponse(
                    status_code=429, content={"detail": "Workspace request limit reached. Please wait a minute."},
                    headers={"Retry-After": "60"},
                )

        if not is_subscription_exempt_path(request.url.path):
            from app.modules.billing.service import BillingProviderUnavailable
            try:
                access_state = await run_in_threadpool(
                    _load_subscription_access_state,
                    request.state.auth_context.workspace_id,
                )
            except BillingProviderUnavailable:
                return JSONResponse(
                    status_code=503,
                    content={"detail": "Subscription status could not be verified. Please retry shortly."},
                    headers={"Retry-After": "60"},
                )
            if not access_state.access_allowed:
                return JSONResponse(
                    status_code=402,
                    content={
                        "detail": subscription_access_error(access_state),
                        "subscription_required": True,
                        "subscription_status": access_state.status,
                        "current_period_end": (
                            access_state.current_period_end.isoformat()
                            if access_state.current_period_end
                            else None
                        ),
                        "grace_period_end": (
                            access_state.grace_period_end.isoformat()
                            if access_state.grace_period_end
                            else None
                        ),
                    },
                )

    if not billing_enforcement_enabled() and request.url.path in {
        "/billing/checkout", "/billing/portal", "/billing/ai-credits/topup",
    }:
        return JSONResponse(status_code=503, content={"detail": "Billing is not enabled."})

    return await call_next(
        request,
    )


@app.middleware("http")
async def collect_product_usage_activity(
    request,
    call_next,
):
    return await collect_usage_activity(
        request,
        call_next,
    )

app.add_middleware(RequestBodyLimitMiddleware)

app.include_router(
    datasets_router,
    prefix="/datasets",
    tags=["datasets"],
)
app.include_router(correlation_router)
app.include_router(reports_router)
app.include_router(public_reports_router)
app.include_router(share_emails_router)
app.include_router(budget_planner_router)
app.include_router(saved_forecast_router)
app.include_router(performance_router)

app.include_router(
    organization_router,
    prefix="/organizations",
    tags=["organizations"],
)

app.include_router(
    alerts_router,
    prefix="/alerts",
    tags=["alerts"],
)

app.include_router(
    billing_router,
    prefix="/billing",
    tags=["billing"],
)

app.include_router(
    oauth_router,
    prefix="/oauth",
    tags=["oauth"],
)

app.include_router(
    ai_router,
    prefix="/ai",
    tags=["ai"],
)

app.include_router(
    forecasting_router,
    prefix="/forecasting",
    tags=["forecasting"],
)

app.include_router(
    public_dashboard_router,
    prefix="/public",
    tags=["public"],
)

app.include_router(
    demo_dashboard_router,
    prefix="/public",
    tags=["public-demo"],
)

app.include_router(
    decisions_router.router
)

app.include_router(
    platform_admin_router,
    prefix="/admin",
    tags=["platform-admin"],
)
app.include_router(white_label_router)
app.include_router(white_label_availability_router)
app.include_router(hosted_portal_router)
app.include_router(hosted_subdomain_router)
app.include_router(hosted_subdomain_admin_router)

app.include_router(
    maintenance_router,
    prefix="/maintenance",
    tags=["maintenance"],
)

app.include_router(
    support_router,
    prefix="/support",
    tags=["support"],
)

@app.get("/")
def root():
    return {
        "message": "Decisionate API"
    }


@app.get("/health")
def health():
    try:
        analytics_status = build_analytics_engine_status()
        health_status = "ok"
    except (OSError, ValueError):
        health_status = "degraded"
        analytics_status = {
            "engine": "unavailable",
            "storage_format": "unknown",
            "error": "Analytics status could not be checked.",
        }

    return JSONResponse(
        content={
            "status": health_status,
            "service": "decisionate-api",
            "capabilities": {
                "ai": build_ai_status(),
                "analytics": analytics_status,
                "storage": build_storage_status(),
                "cache": build_cache_status(),
                "alerts": {
                    "server_smtp_configured": (
                        is_email_delivery_configured()
                    ),
                    "scheduler_configured": bool(
                        os.getenv(
                            "ALERTS_SCHEDULER_SECRET",
                            "",
                        ).strip()
                    ),
                },
                "connectors": {
                    "google_analytics": {
                        "configured": is_google_analytics_connector_available(),
                    },
                    "scheduler_configured": bool(
                        os.getenv("CONNECTORS_SCHEDULER_SECRET", "").strip()
                    ),
                },
                "billing": {
                    "enabled": billing_enforcement_enabled(),
                    "provider": get_billing_config()["provider"],
                    "configured": is_billing_configured(),
                    "lifecycle_scheduler_configured": bool(
                        get_billing_scheduler_secret()
                    ),
                },
            "security": build_security_configuration_status(),
            "configuration": build_runtime_configuration_status(),
            },
        },
        headers={"Cache-Control": "no-store"},
    )


@app.get("/ready")
def readiness():
    from app.infrastructure.readiness import check_service_readiness
    status = check_service_readiness()
    return JSONResponse(
        status_code=200 if status["ready"] else 503,
        content=status,
        headers={"Cache-Control": "no-store"},
    )


@app.exception_handler(Exception)
async def handle_unexpected_exception(
    request,
    error,
):
    logger.exception(
        "Unhandled API error",
        extra={
            "method": request.method,
            "path": request.url.path,
        },
    )
    return JSONResponse(
        status_code=500,
        content={
            "detail": "The request could not be completed. Please try again shortly.",
        },
    )


# Keep CORS headers on responses generated by the outer server error handler.
# This lets the web client receive a useful API error instead of reporting it
# as a browser-only CORS failure.
install_api_contract(app)
app = ApplicationCORSMiddleware(
    ApplicationContextMiddleware(
        GZipMiddleware(app, minimum_size=1000),
    ),
    allow_origins=get_allowed_origins(),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
