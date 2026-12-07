"""Dashboard link storage and response rules.

Private routes authorize the workspace before calling these helpers. Public routes
must still verify the supplied token: finding a row by dataset and dashboard is
not proof of access. Status responses deliberately omit bearer tokens.
"""

from secrets import token_urlsafe

from fastapi import HTTPException
from sqlalchemy.exc import IntegrityError

from app.db.models import DashboardShare
from app.modules.organizations.router import DEFAULT_SELECTED_DASHBOARD, VALID_SELECTED_DASHBOARDS


def generate_share_token():
    return token_urlsafe(32)


def build_dataset_share_status(dataset):
    return {"dataset_id": dataset.id, "share_enabled": bool(dataset.share_token)}


def build_dataset_share_result(dataset):
    return {**build_dataset_share_status(dataset), "share_token": dataset.share_token}


def clean_dashboard_share_key(dashboard: str | None):
    key = str(dashboard or DEFAULT_SELECTED_DASHBOARD).strip()
    if key not in VALID_SELECTED_DASHBOARDS:
        raise HTTPException(400, "Invalid dashboard selection")
    return key


def build_dashboard_share_result(dataset, dashboard_key: str, dashboard_share: DashboardShare | None):
    return {
        "dataset_id": dataset.id, "dashboard": dashboard_key,
        "share_token": dashboard_share.share_token if dashboard_share else None,
        "share_enabled": bool(dashboard_share),
    }


def build_dashboard_share_status(dataset, dashboard_key: str, dashboard_share: DashboardShare | None):
    # A legacy dataset token opened the default dashboard only, not other views.
    legacy_enabled = dashboard_key == DEFAULT_SELECTED_DASHBOARD and dataset.share_token
    return {"dataset_id": dataset.id, "dashboard": dashboard_key, "share_enabled": bool(dashboard_share or legacy_enabled)}


def get_workspace_share_counts(db, datasets):
    from app.modules.sharing_links import active_link_count

    dataset_ids = [dataset.id for dataset in datasets]
    legacy_shares = sum(bool(dataset.share_token) for dataset in datasets)
    dashboard_shares = 0
    if dataset_ids:
        dashboard_shares = db.query(DashboardShare).filter(DashboardShare.dataset_id.in_(dataset_ids)).count()
        dashboard_shares += active_link_count(db, dataset_ids=dataset_ids)
    return {
        "dataset_ids": dataset_ids, "legacy_shares": legacy_shares,
        "dashboard_shares": dashboard_shares, "shares_active": legacy_shares + dashboard_shares,
    }


def find_dashboard_share(db, dataset_id: int, dashboard_key: str):
    return db.query(DashboardShare).filter(
        DashboardShare.dataset_id == dataset_id, DashboardShare.dashboard_key == dashboard_key,
    ).first()


def ensure_dataset_share_token(db, dataset):
    """Keep issued links stable; retry token creation after a database uniqueness conflict."""
    if dataset.share_token:
        return

    for _ in range(3):
        dataset.share_token = generate_share_token()

        try:
            db.commit()
            db.refresh(dataset)
            return
        except IntegrityError:
            db.rollback()
            dataset.share_token = None

    raise HTTPException(
        status_code=500,
        detail="Unable to create share link",
    )


def ensure_dashboard_share_token(
    db,
    dataset,
    dashboard_key: str,
):
    dashboard_share = find_dashboard_share(
        db,
        dataset.id,
        dashboard_key,
    )

    if dashboard_share:
        return dashboard_share

    for _ in range(3):
        dashboard_share = DashboardShare(
            dataset_id=dataset.id,
            dashboard_key=dashboard_key,
            share_token=generate_share_token(),
        )
        db.add(dashboard_share)

        try:
            db.commit()
            db.refresh(dashboard_share)
            return dashboard_share
        except IntegrityError:
            db.rollback()

    raise HTTPException(
        status_code=500,
        detail="Unable to create share link",
    )
