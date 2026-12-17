def register_models():
    """Load ORM models without importing the ASGI application."""
    import app.db.models  # noqa: F401
    import app.modules.budget_planner.models  # noqa: F401
    import app.modules.correlation.models  # noqa: F401
    import app.modules.decisions.activity_models  # noqa: F401
    import app.modules.decisions.models  # noqa: F401
    import app.modules.forecasting.models  # noqa: F401
    import app.modules.marketing.models  # noqa: F401
    import app.modules.performance.models  # noqa: F401
    import app.modules.platform_admin  # noqa: F401
    import app.modules.reports.models  # noqa: F401
    import app.modules.share_emails  # noqa: F401
    import app.modules.sharing_links  # noqa: F401
