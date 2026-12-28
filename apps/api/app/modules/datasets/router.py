import asyncio
import calendar
import hashlib
import http.client
import ipaddress
import json
import logging
import math
import os
import shutil
import socket
import threading
import uuid
from collections import defaultdict
from contextlib import ExitStack
from datetime import date
from datetime import datetime
from datetime import timedelta
from pathlib import Path
from typing import Annotated, Literal
from urllib.error import HTTPError
from urllib.error import URLError
from urllib.parse import urlparse
from urllib.request import Request as UrlRequest
from urllib.request import HTTPRedirectHandler, HTTPSHandler, ProxyHandler, build_opener

import pandas as pd
from fastapi import APIRouter
from fastapi import BackgroundTasks, Body
from fastapi import File
from fastapi import HTTPException
from fastapi import Query
from fastapi import UploadFile
from fastapi import Request
from fastapi import Response
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse

from sqlalchemy import and_, func, inspect, or_
from sqlalchemy.orm import Session, load_only

from app.db.database import SessionLocal
from app.modules.applications import workspace_application_scope, workspace_scoped
from app.db.models import CanonicalEntity
from app.db.models import DataIngestionJob
from app.db.models import DatasetAnalysis
from app.db.models import DataSourceConnection
from app.db.models import DashboardShare
from app.db.models import Dataset
from app.db.models import DatasetJoinCache
from app.db.models import DatasetRelationship
from app.db.models import EntityIdentity
from app.db.models import OAuthConnectionState
from app.db.models import OAuthCredential
from app.db.models import UserPreference
from app.db.models import WeeklyReportPreference
from app.db.models import utc_now
from app.infrastructure.object_storage import (
    ObjectStorageUnavailable,
    get_dataset_storage_reference,
    get_object_storage,
)
from app.infrastructure.ingestion_limits import (
    MAX_JSON_DOCUMENT_BYTES, UPLOAD_MAX_BYTES, IngestionLimitExceeded, check_dataframe_size, check_table_shape, connector_fetch_budget,
)
from app.infrastructure.ingestion_jobs import (
    WorkspaceIngestionQueueFull,
    claim_ingestion_job,
    durable_ingestion_enabled,
    ensure_workspace_file_import_capacity,
    ensure_workspace_jobs_idle,
    ensure_workspace_queue_capacity,
    lock_connection_for_enqueue,
    lock_workspace_queue,
)
from app.infrastructure.ingestion_worker import ingestion_worker_ready

from app.modules.datasets.schemas import DataSourceConnectionCreate
from app.modules.datasets.schemas import DataSourceConnectionUpdate
from app.modules.datasets.schemas import DataSourceConnectionSync
from app.modules.datasets.schemas import DataSourceConnectionSchedule
from app.modules.datasets.schemas import DatasetCreate
from app.modules.datasets.schemas import DatasetMetricSelectionUpdate
from app.modules.datasets.schemas import DatasetSignedUrlImport
from app.modules.datasets.schemas import DatasetJoinRequest, FilteredJoinCopyRequest
from app.modules.datasets.schemas import DatasetMergeRequest
from app.modules.datasets.services.merges import build_merged_dataset
from app.modules.datasets.schemas import DatasetRelationshipRequest
from app.modules.reports.schemas import ReportName
from app.modules.datasets.schemas import DatasetMultiMetricAnalysisRequest
from app.modules.datasets.schemas import EntityMatchingPreviewResponse
from app.modules.datasets.schemas import EntityMatchingMetadataResponse
from app.modules.datasets.schemas import EntityMatchingRequest
from app.modules.datasets.schemas import EntityMatchingRunResponse
from app.modules.datasets.schemas import EntityMatchingReviewResponse

from app.modules.datasets.services.dataset_loader import (
    load_dataset,
    load_dataframe_from_dataset,
    load_dataframe,
)
from app.modules.datasets.services.file_loader import (
    build_upload_source_config,
    convert_dataframe_to_parquet,
    load_dataset_file,
    get_dataset_file_type,
    sanitize_upload_filename,
)

from app.modules.datasets.services.analytics_engine import (
    build_analytics_engine_status,
)
from app.modules.datasets.services.analytics_storage import (
    normalize_analytics_identifier,
)
from app.modules.datasets.services.preview import (
    generate_preview,
)

from app.modules.datasets.services.metrics import (
    generate_metrics,
)
from app.modules.datasets.services.numeric import (
    get_numeric_columns,
    is_identifier_column,
)
from app.modules.datasets.services.metric_selection import (
    parse_dataset_source_config,
    DATASET_METRIC_DECISIONS_KEY,
    DATASET_METRIC_OBJECTIVE_KEY,
    DATASET_SELECTED_METRICS_KEY,
    build_metric_selection_profile,
    filter_dataframe_to_selected_metrics,
    get_dataset_selected_metric_columns,
    get_effective_dataset_metric_columns,
    get_selectable_numeric_columns,
    normalize_selected_metric_columns,
)
from app.modules.datasets.services.metric_policy import (
    CURATED_SELECTION_KEY,
    SCHEMA_VERSION_KEY,
    SELECTION_PROVENANCE_KEY,
)
from app.modules.datasets.services.metric_recommendations import (
    initialize_curated_selection,
    metric_default_flags,
    recommended_columns,
    resolve_metric_recommendations,
    selection_provenance,
)

from app.modules.datasets.services.charts import (
    generate_chart_data,
)

from app.modules.datasets.services.insights import (
    generate_dataset_ai_analysis,
    generate_insights,
)
from app.modules.datasets.services.anomalies import (
    detect_dataset_anomalies,
)
from app.modules.ai.learning import (
    build_dataset_decision_learning_filter,
    build_workspace_decision_learning_context,
)

from app.modules.datasets.services.ownership import (
    verify_dataset_owner,
)
from app.security.workspace_rows import workspace_rows
from app.modules.organizations.router import DEFAULT_SELECTED_DASHBOARD
from app.modules.datasets.services.dashboard_sharing import (
    build_dashboard_share_result, build_dashboard_share_status, build_dataset_share_result,
    build_dataset_share_status, clean_dashboard_share_key, ensure_dashboard_share_token,
    ensure_dataset_share_token, find_dashboard_share, get_workspace_share_counts,
)
from app.modules.datasets.services.analytics_storage import (
    build_dataset_analytics_manifest,
)
from app.modules.datasets.services.serialization import (
    to_json_value,
)
from app.modules.datasets.services.joins import (
    JOIN_RESULT_VERSION,
    build_join_dataset_metadata,
    build_joined_dataset,
)
from app.modules.datasets.services.relationships import (
    build_dataset_relationship,
    relationship_definition_from_record,
)
from app.modules.datasets.services.join_cache import (
    build_dataset_source_fingerprint,
    build_join_cache_dataset_ids_json,
    build_join_cache_definition_json,
    build_join_definition,
)
from app.modules.datasets.services.multi_metric_analysis import (
    build_multi_metric_analysis,
    generate_multi_metric_ai_analysis,
)
from app.modules.datasets.services.entity_resolution import (
    build_entity_resolution,
    confidence_bucket,
    infer_entity_columns,
)
from app.modules.datasets.services.entity_history import (
    build_linked_entity_history, compact_linked_entity_history, linked_entity_source_summary, linked_entity_totals,
    entity_date_ranges, public_linked_entity_columns, public_linked_entity_history, select_entity_date_rows,
    summarize_linked_entities, validate_linked_metric_totals,
)
from app.modules.datasets.services.source_metadata import (
    build_connector_dataset_filename,
    build_dataset_source_metadata,
    connector_dataset_display_name,
)
from app.modules.forecasting.services import (
    forecast_date_columns,
    identify_forecast_columns,
    prepare_forecast_dataframe,
)
from app.modules.datasets.services.sources import (
    IMPLEMENTED_CONNECTOR_TYPES,
    OAUTH_ACCOUNT_IDENTIFIER_KEYS,
    OAUTH_ACCOUNT_OPTIONS_CONFIG_KEY,
    get_dataset_source,
    is_dataset_source_available,
    list_dataset_sources,
    normalize_dataset_source_type,
)
from app.modules.datasets.services.google_analytics import (
    GoogleAnalyticsConnectorUnavailable,
    load_google_analytics_report,
)
from app.modules.datasets.services.connector_schema import (
    COLUMN_MAPPING_ATTR,
    remap_connector_metric_config,
)
from app.modules.datasets.services.connectors import (
    ConnectorNoData,
    ConnectorUnavailable,
    DATABASE_CONNECTOR_TYPES,
    DATABASE_ENCRYPTED_PASSWORD_CONFIGS,
    STRIPE_ENCRYPTED_API_KEY_CONFIG,
    WOOCOMMERCE_ENCRYPTED_CONSUMER_KEY_CONFIG,
    WOOCOMMERCE_ENCRYPTED_CONSUMER_SECRET_CONFIG,
    deduplicate_connector_line_items,
    deduplicate_lightspeed_sales,
    filter_lightspeed_completed_sales,
    load_connector_dataframe,
    normalize_connector_row_schema,
    normalize_hubspot_resource_types,
    normalize_lightspeed_x_resource_types,
    normalize_lightspeed_k_resource_types,
    normalize_lightspeed_o_resource_types,
    normalize_salesforce_resource_type,
    normalize_salesforce_resource_types,
    normalize_quickbooks_resource_type,
    normalize_quickbooks_resource_types,
    normalize_freshbooks_resource_types,
    normalize_sage_resource_type,
    normalize_sage_resource_types,
    normalize_xero_resource_types,
    normalize_xero_resource_type,
    normalize_zoho_books_resource_type,
    normalize_zoho_books_resource_types,
    normalize_shop_domain,
    normalize_woocommerce_store_url,
    connector_requires_reauthorization,
    refresh_oauth_access_token_if_due,
)
from app.modules.datasets.services.authorization_notifications import (
    notify_workspace_owner_of_authorization_failure,
)
from app.modules.datasets.services.scheduling import (
    SYNC_TIMEZONE_KEY,
    connection_sync_is_due,
    parse_connection_config as parse_schedule_config,
    read_connection_schedule_details,
    write_connection_schedule,
)
from app.modules.datasets.services.retention import (
    CONNECTOR_DATA_RETENTION_MONTHS,
    CONNECTOR_DATA_RETENTION_YEARS,
    connector_retention_cutoff_date,
    connector_retention_cutoff_month,
    filter_connector_dataframe_by_retention,
    filter_connector_summary_by_retention,
    has_expired_connector_month,
)
from app.modules.datasets.services.connector_history import (
    HISTORY_POLICY_VERSION, HISTORY_VERSION_KEY, HISTORY_NEXT_END_KEY, HISTORY_START_KEY, HISTORY_END_KEY,
    prepare_history, next_history_chunk, advance_history,
)
from app.modules.datasets.services.connector_range_sync import (
    RANGE_SYNC_KEY, RANGE_SYNC_JOB_TYPE, MAX_UNCHUNKED_SYNC_DAYS,
    range_sync_pending, new_range_sync, next_range_sync_chunk, advance_range_sync,
)
from app.modules.datasets.services.dimension_filters import DimensionFilter, DimensionFilterError, apply_dimension_filter, dimension_columns, dimension_options, dimension_tokens
from app.modules.datasets.services.dashboard_groups import (
    DashboardGroupRequest, dashboard_group_series_for_dataset, joined_dashboard_dimension_options,
)
from app.modules.datasets.services.auth import (
    get_user_id,
    get_workspace_id,
    require_workspace_analysis_writer,
    require_workspace_connection_viewer,
    require_workspace_data_manager,
)
from app.modules.oauth.service import (
    OAuthProviderUnavailable,
    decrypt_token,
    encrypt_token,
    normalize_lightspeed_x_domain_prefix,
    normalize_sage_country,
    sage_signin_country,
)

router = APIRouter()
DERIVED_DATASET_TYPES = frozenset({"joined", "entity_matching", "merged"})
logger = logging.getLogger(__name__)

INITIAL_CONNECTOR_SYNC_DAYS = 90
INITIAL_CONNECTOR_BACKFILL_MONTHS = 36
INITIAL_CONNECTOR_SYNC_COMPLETED_KEY = "_initial_connector_sync_completed"
INITIAL_CONNECTOR_SYNC_STATUS_KEY = "_initial_connector_sync_status"
INITIAL_CONNECTOR_SYNC_MESSAGE_KEY = "_initial_connector_sync_message"
INITIAL_CONNECTOR_SYNC_PENDING = "pending"
INITIAL_CONNECTOR_SYNC_INITIAL = "initial"
INITIAL_CONNECTOR_SYNC_BACKFILL = "backfill"
INITIAL_CONNECTOR_SYNC_COMPLETE = "complete"
INITIAL_CONNECTOR_SYNC_FAILED = "failed"
CONNECTOR_INCREMENTAL_LOOKBACK_DAYS = 1
INGESTION_JOB_QUEUED = "queued"
INGESTION_JOB_RUNNING = "running"
INGESTION_JOB_SUCCEEDED = "succeeded"
INGESTION_JOB_NO_DATA = "no_data"
INGESTION_JOB_FAILED = "failed"
INITIAL_CONNECTOR_INITIAL_JOB_TYPE = "initial_connector_sync"
INITIAL_CONNECTOR_BACKFILL_JOB_TYPE = "initial_connector_backfill"
CONNECTOR_ANALYSIS_JOB_TYPE = "connector_analysis"
CONNECTOR_ANALYSIS_STATUS_KEY = "_connector_analysis_status"
CONNECTOR_ANALYSIS_PENDING = "pending"
CONNECTOR_ANALYSIS_RUNNING = "running"
CONNECTOR_ANALYSIS_COMPLETE = "complete"
CONNECTOR_ANALYSIS_FAILED = "failed"
CONNECTOR_ADDED_KEY = "_workspace_connector_added"
DATASET_DETAILS_FULL_CHART_MAX_ROWS = 10000
ACTIVE_INGESTION_JOB_STATUSES = {
    INGESTION_JOB_QUEUED,
    INGESTION_JOB_RUNNING,
}
CONNECTOR_INCREMENTAL_LOOKBACK_DAYS_BY_SOURCE = {
    # Search Console can publish performance data several days after the
    # corresponding search date. Re-fetch a small rolling window so delayed
    # rows are ingested and deduplicated when they become available.
    "google_search_console": 7,
}


def get_initial_connector_sync_days(source_type: str | None = None) -> int:
    return INITIAL_CONNECTOR_SYNC_DAYS


def initial_connector_backfill_enabled(source_type: str | None = None) -> bool:
    return True


def get_initial_connector_backfill_days(
    source_type: str | None = None,
) -> int | None:
    return None


def get_initial_connector_backfill_months(
    source_type: str | None = None,
) -> int:
    return INITIAL_CONNECTOR_BACKFILL_MONTHS


def get_connector_max_custom_date_range_days(
    source_type: str | None = None,
) -> int | None:
    return None


CONNECTOR_DEDUP_KEYS = {
    "hubspot": ["record_id"],
    "stripe": ["charge_id"],
    "shopify": ["order_id"],
    "google_search_console": ["date", "query", "page"],
    "google_business_profile": [
        "location_id",
        "date",
        "daily_metric",
    ],
    "square": ["order_id"],
    "woocommerce": ["order_id"],
    "lightspeed": ["sale_line_id"],
    "lightspeed_x": ["record_id"],
    "lightspeed_k": ["record_id"],
    "lightspeed_o": ["record_id"],
    "meta_ads": ["date_start", "campaign_id"],
    "google_ads": ["date", "campaign_id"],
    "quickbooks": ["record_id"],
    "freshbooks": ["record_id"],
    "xero": ["invoice_id"],
    "zoho_books": ["record_id"],
    "salesforce": ["record_id"],
}
REMOVED_FILE_STORAGE_CONNECTORS = {
    "google_drive",
    "onedrive",
}


def get_dataset_upload_dir():
    upload_dir = str(
        os.getenv(
            "DATASET_UPLOAD_DIR",
            "uploads",
        )
        or ""
    ).strip()

    return upload_dir or "uploads"


def build_dataset_upload_path(
    filename: str | None,
):
    safe_filename = sanitize_upload_filename(
        filename
    )

    return os.path.join(
        get_dataset_upload_dir(),
        f"{uuid.uuid4()}-{safe_filename}",
    )


SIGNED_FILE_URL_MAX_BYTES = UPLOAD_MAX_BYTES
SIGNED_FILE_URL_HOST_SUFFIXES = (
    "googleusercontent.com",
    "usercontent.google.com",
    "googleapis.com",
    "drive.google.com",
    "docs.google.com",
    "1drv.com",
    "sharepoint.com",
    "onedrive.live.com",
    "onedrive.com",
    "microsoft.com",
)
SIGNED_FILE_CONTENT_TYPE_EXTENSIONS = {
    "text/csv": ".csv",
    "application/json": ".json",
    "application/x-ndjson": ".jsonl",
    "application/vnd.apache.parquet": ".parquet",
    "application/octet-stream": ".csv",
    "application/vnd.ms-excel": ".xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
}


def validate_signed_file_url(value: str):
    parsed_url = urlparse(str(value or "").strip())
    hostname = (parsed_url.hostname or "").lower().rstrip(".")

    if parsed_url.scheme != "https" or not hostname:
        raise HTTPException(
            status_code=422,
            detail="Signed file URLs must use HTTPS.",
        )

    if parsed_url.username or parsed_url.password:
        raise HTTPException(
            status_code=422,
            detail="Signed file URLs must not contain embedded credentials.",
        )

    try:
        port = parsed_url.port
    except ValueError as error:
        raise HTTPException(422, "Invalid signed file URL port.") from error
    if port not in (None, 443):
        raise HTTPException(422, "Signed file URLs must use the HTTPS port.")

    if not any(
        hostname == suffix
        or hostname.endswith(f".{suffix}")
        for suffix in SIGNED_FILE_URL_HOST_SUFFIXES
    ):
        raise HTTPException(
            status_code=422,
            detail=(
                "Only Google Drive and OneDrive signed file URLs are supported."
            ),
        )

    return parsed_url


def validate_signed_file_destination(url: str):
    parsed = validate_signed_file_url(url)
    addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
    if not addresses or any(
        not ipaddress.ip_address(address[4][0]).is_global
        for address in addresses
    ):
        raise HTTPException(422, "Signed file URL resolves to a non-public address.")


class SignedFileRedirectHandler(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, newurl):
        # Validate BEFORE urllib sends a request to a redirect destination.
        validate_signed_file_destination(newurl)
        return super().redirect_request(request, fp, code, msg, headers, newurl)


def create_public_file_connection(address, timeout, source_address=None):
    host, port = address
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(item[4][0]).is_global for item in addresses):
        raise HTTPException(422, "Signed file URL resolves to a non-public address.")
    last_error = None
    for family, socktype, protocol, _, destination in addresses:
        sock = socket.socket(family, socktype, protocol)
        try:
            sock.settimeout(timeout)
            if source_address:
                sock.bind(source_address)
            # Connect to the checked IP itself, without a second DNS lookup.
            sock.connect(destination)
            return sock
        except OSError as error:
            last_error = error
            sock.close()
    raise last_error or OSError("Signed file destination is unavailable")


class SignedFileHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = create_public_file_connection


class SignedFileHTTPSHandler(HTTPSHandler):
    def https_open(self, request):
        return self.do_open(SignedFileHTTPSConnection, request, context=self._context)


def infer_signed_file_name(
    url: str,
    requested_file_name: str | None,
    content_type: str | None,
):
    parsed_url = urlparse(url)
    candidate = requested_file_name or os.path.basename(
        parsed_url.path.rstrip("/")
    )
    candidate = sanitize_upload_filename(candidate)

    if get_dataset_file_type(candidate):
        return candidate

    normalized_content_type = str(
        content_type or ""
    ).split(";", 1)[0].strip().lower()
    extension = SIGNED_FILE_CONTENT_TYPE_EXTENSIONS.get(
        normalized_content_type
    )
    if extension:
        return (
            os.path.splitext(candidate)[0]
            + extension
        )

    raise HTTPException(
        status_code=422,
        detail=(
            "Provide a file name ending in .csv, .json, .jsonl, .parquet, "
            ".xls, or .xlsx when the signed URL has no recognizable file type."
        ),
    )


def download_signed_file(
    url: str,
    file_path: str,
):
    validate_signed_file_destination(url)
    request = UrlRequest(
        url,
        headers={"User-Agent": "Decisionate signed file importer"},
        method="GET",
    )

    try:
        opener = build_opener(ProxyHandler({}), SignedFileRedirectHandler(), SignedFileHTTPSHandler())
        with opener.open(request, timeout=60) as response:
            validate_signed_file_url(response.geturl())
            content_length = response.headers.get("Content-Length")
            if content_length and int(content_length) > SIGNED_FILE_URL_MAX_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="Signed file exceeds the 100 MB import limit.",
                )

            bytes_written = 0
            with open(file_path, "wb") as output:
                while True:
                    chunk = response.read(1024 * 1024)
                    if not chunk:
                        break
                    bytes_written += len(chunk)
                    if bytes_written > SIGNED_FILE_URL_MAX_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail="Signed file exceeds the 100 MB import limit.",
                        )
                    output.write(chunk)

            return response.headers.get("Content-Type")
    except HTTPException:
        raise
    except HTTPError as error:
        raise HTTPException(
            status_code=502,
            detail=f"Signed file could not be downloaded (HTTP {error.code}).",
        ) from error
    except (URLError, TimeoutError, OSError, ValueError) as error:
        raise HTTPException(
            status_code=502,
            detail="Signed file could not be downloaded.",
        ) from error


def persist_dataset_file(
    db,
    user_id: str,
    workspace_id: str,
    file_path: str,
    upload_filename: str,
    source_config: dict,
):
    parquet_path = None
    stored_file_path = file_path
    stored_reference = file_path
    storage_provider = None
    committed = False
    storage = None
    try:
        storage = get_object_storage()
        source_type, dataframe = load_dataset_file(
            file_path,
            upload_filename,
        )
        parquet_path = convert_dataframe_to_parquet(
            dataframe,
            # Queue staging cleanup must never address the saved dataset,
            # including when the original upload is already Parquet.
            f"{file_path}.parquet",
        )

        if parquet_path != file_path:
            remove_dataset_file(file_path)
            file_path = parquet_path

        if storage.is_remote:
            stored_reference = storage.put_file(
                file_path,
                key=(
                    "datasets/"
                    f"workspace={normalize_analytics_identifier(workspace_id, 'workspace')}/"
                    f"dataset-{uuid.uuid4().hex}.parquet"
                ),
            )
            stored_file_path = storage.reference_key(stored_reference)
            storage_provider = storage.config.provider
        else:
            stored_file_path = file_path

        dataset = Dataset(
            user_id=user_id,
            workspace_id=workspace_id,
            source_type=source_type,
            source_config=json.dumps(
                source_config,
                sort_keys=True,
            ),
            file_name=upload_filename,
            file_path=stored_file_path,
            storage_provider=storage_provider,
            row_count=len(dataframe),
            column_count=len(dataframe.columns),
        )

        initialize_curated_selection(dataset, dataframe)
        db.add(dataset)
        db.commit()
        committed = True
        db.refresh(dataset)
        return dataset
    except Exception:
        if not committed:
            remove_dataset_file(stored_reference)
            remove_dataset_file(file_path)
            if parquet_path and parquet_path != file_path:
                remove_dataset_file(parquet_path)
        raise
    finally:
        if committed and storage.is_remote:
            remove_dataset_file(file_path)


def persist_entity_matching_dataframe(
    dataframe: pd.DataFrame,
    workspace_id: str,
    entity_type: str,
):
    """Persist a derived canonical entity dataframe in dataset storage."""
    if dataframe.empty:
        raise ValueError(
            "Entity matching did not produce any canonical records"
        )

    upload_dir = get_dataset_upload_dir()
    os.makedirs(upload_dir, exist_ok=True)
    staging_path = build_dataset_upload_path(
        f"unified-{entity_type}.csv"
    )
    parquet_path = None
    stored_reference = None
    try:
        parquet_path = convert_dataframe_to_parquet(
            dataframe,
            staging_path,
        )
        remove_dataset_file(staging_path)
        storage = get_object_storage()
        storage_key = (
            "derived/"
            f"workspace={normalize_analytics_identifier(workspace_id, 'workspace')}/"
            f"entity-matching-{entity_type}-{uuid.uuid4().hex}.parquet"
        )
        stored_reference = storage.put_file(
            parquet_path,
            key=storage_key,
        )
        if storage.is_remote:
            stored_file_path = storage.reference_key(stored_reference)
            storage_provider = storage.config.provider
        else:
            stored_file_path = stored_reference
            storage_provider = None
        return stored_file_path, storage_provider, stored_reference
    except Exception:
        if stored_reference:
            remove_dataset_file(stored_reference)
        raise
    finally:
        remove_dataset_file(staging_path)
        if parquet_path:
            remove_dataset_file(parquet_path)


def build_joined_dataset_file_name(
    result: dict,
    definition: dict | None = None,
):
    source_names = []
    for detail in result.get("datasets", []):
        file_name = str(detail.get("file_name") or "").strip()
        if file_name and file_name not in source_names:
            source_names.append(file_name)

    source_slug = "-".join(
        normalize_analytics_identifier(
            os.path.splitext(file_name)[0],
            "dataset",
        )
        for file_name in source_names
    ) or "datasets"

    identity = {"definition": definition}
    if definition is None:
        identity["result"] = {
            "dataset_ids": result.get("dataset_ids", []),
            "datasets": result.get("datasets", []),
        }
    identity_digest = hashlib.sha256(
        json.dumps(
            identity,
            default=str,
            sort_keys=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()[:10]
    return sanitize_upload_filename(
        f"joined-{source_slug[:150]}-{identity_digest}.parquet"
    )


def persist_joined_dataset_dataframe(
    dataframe: pd.DataFrame,
    workspace_id: str,
    file_name: str,
    *,
    kind: Literal["joined", "merged"] = "joined",
):
    """Store a joined or merged dataset as a separate Parquet object."""
    if dataframe.empty:
        raise ValueError(
            f"The {kind} dataset did not contain any rows"
        )

    upload_dir = get_dataset_upload_dir()
    os.makedirs(upload_dir, exist_ok=True)
    staging_path = build_dataset_upload_path(
        os.path.splitext(file_name)[0] + ".csv"
    )
    parquet_path = None
    stored_reference = None

    try:
        parquet_path = convert_dataframe_to_parquet(
            dataframe,
            staging_path,
        )
        remove_dataset_file(staging_path)

        storage = get_object_storage()
        storage_key = (
            "derived/"
            f"workspace={normalize_analytics_identifier(workspace_id, 'workspace')}/"
            f"{kind}-{uuid.uuid4().hex}.parquet"
        )
        stored_reference = storage.put_file(
            parquet_path,
            key=storage_key,
        )
        if storage.is_remote:
            stored_file_path = storage.reference_key(stored_reference)
            storage_provider = storage.config.provider
        else:
            stored_file_path = stored_reference
            storage_provider = None

        return stored_file_path, storage_provider, stored_reference
    except Exception:
        if stored_reference:
            remove_dataset_file(stored_reference)
        raise
    finally:
        remove_dataset_file(staging_path)
        if parquet_path:
            remove_dataset_file(parquet_path)


def get_joined_dataset_id_from_result(result):
    if not isinstance(result, dict):
        return None

    try:
        dataset_id = int(result.get("derived_dataset_id"))
    except (TypeError, ValueError):
        return None

    return dataset_id if dataset_id > 0 else None


def materialize_joined_dataset_record(
    db,
    result: dict,
    user_id: str,
    workspace_id: str,
    dashboard_key: str | None,
    definition: dict,
    previous_result: dict | None = None,
    *,
    edit_dataset=None,
    dataset_name: str | None = None,
):
    """Persist a join, preserving its ID when the caller edits an existing dataset."""
    derived_dataframe = pd.DataFrame(result["rows"])
    for key in result.get("key_columns", []):
        derived_dataframe[key] = derived_dataframe[key].astype("string")
    storage_name = build_joined_dataset_file_name(
        result,
        definition,
    )
    derived_file_name = storage_name

    previous_derived_id = get_joined_dataset_id_from_result(
        previous_result
    )
    requested_name = dataset_name
    if requested_name and not requested_name.lower().endswith(".parquet"):
        requested_name += ".parquet"
    existing_derived_dataset = edit_dataset
    if existing_derived_dataset is None and previous_derived_id:
        existing_derived_dataset = (
            db.query(Dataset)
            .filter(
                Dataset.id == previous_derived_id,
                Dataset.workspace_id == workspace_id,
                Dataset.source_type == "joined",
            )
            .first()
        )
        if existing_derived_dataset and parse_dataset_source_config(existing_derived_dataset).get("standalone_join", False) != (dashboard_key is None):
            existing_derived_dataset = None

    if existing_derived_dataset is None:
        joined_datasets = (
            db.query(Dataset)
            .filter(
                Dataset.workspace_id == workspace_id,
                Dataset.source_type == "joined",
            )
            .order_by(Dataset.created_at.desc(), Dataset.id.desc())
            .all()
        )
        for candidate in joined_datasets:
            candidate_config = parse_dataset_source_config(candidate)
            # Legacy dashboard caches can replace their own materialized result,
            # but must not update an independent dataset saved from Datasets.
            if (candidate_config.get("standalone_join", False) == (dashboard_key is None)
                    and candidate_config.get("join_definition") == definition
                    and (requested_name is None or candidate.file_name == requested_name)):
                existing_derived_dataset = candidate
                break
    if requested_name:
        derived_file_name = requested_name
    elif dashboard_key is None and existing_derived_dataset:
        derived_file_name = existing_derived_dataset.file_name

    (
        stored_file_path,
        storage_provider,
        new_stored_reference,
    ) = persist_joined_dataset_dataframe(
        derived_dataframe,
        workspace_id,
        storage_name,
    )

    config = parse_dataset_source_config(existing_derived_dataset) if existing_derived_dataset and dashboard_key is None else {}
    config.update(
        {
            "ingestion_mode": "joined_dataset",
            "file_format": "parquet",
            "stored_file_format": "parquet",
            "dashboard_key": dashboard_key,
            **({"standalone_join": True} if dashboard_key is None else {}),
            "derived_from_dataset_ids": result["dataset_ids"],
            "join_definition": definition,
            "join_metric_sources": {
                column["label"]: column["dataset_id"] for column in result["datasets"] if column["column_type"] == "numeric"
            },
            "join_result_version": result.get("join_version"),
            "generated_at": utc_now().isoformat(),
        },
    )
    replaced_reference = None
    try:
        if existing_derived_dataset:
            derived_dataset = existing_derived_dataset
            replaced_reference = get_dataset_storage_reference(derived_dataset)
            if dashboard_key is None:
                selected = get_dataset_selected_metric_columns(derived_dataset)
                if selected is not None:
                    config[DATASET_SELECTED_METRICS_KEY] = [column for column in selected if column in derived_dataframe]
                decisions = config.get(DATASET_METRIC_DECISIONS_KEY)
                if isinstance(decisions, dict):
                    config[DATASET_METRIC_DECISIONS_KEY] = {column: role for column, role in decisions.items() if column in derived_dataframe}
                db.query(DatasetAnalysis).filter_by(dataset_id=derived_dataset.id).delete(synchronize_session=False)
            else:
                derived_dataset.user_id = user_id
        else:
            derived_dataset = Dataset(user_id=user_id, workspace_id=workspace_id, source_type="joined")
            db.add(derived_dataset)
        derived_dataset.source_config = json.dumps(config, sort_keys=True)
        derived_dataset.file_name = derived_file_name
        derived_dataset.file_path = stored_file_path
        derived_dataset.storage_provider = storage_provider
        derived_dataset.row_count, derived_dataset.column_count = derived_dataframe.shape
        db.flush()
        materialized_result = {
            **result, "derived_dataset_id": derived_dataset.id,
            "derived_dataset": build_dataset_summary_response(derived_dataset),
        }
    except Exception:
        remove_dataset_file(new_stored_reference)
        raise

    return materialized_result, new_stored_reference, replaced_reference


def remove_dataset_file(
    file_path: str | None,
):
    if not file_path:
        return

    try:
        get_object_storage().delete(file_path)
    except FileNotFoundError:
        return
    except Exception as error:
        # Cleanup must never replace the exception that caused the request to
        # fail. The object can be retried or removed by retention cleanup.
        logger.warning(
            "Unable to remove dataset file during cleanup (%s)",
            type(error).__name__,
        )


def remove_dataset_preference_entry(
    preference_json: str | None,
    dataset_id: int,
):
    if not preference_json:
        return preference_json

    try:
        preferences = json.loads(
            preference_json
        )
    except json.JSONDecodeError:
        return None

    if not isinstance(preferences, dict):
        return None

    dataset_key = str(dataset_id)

    next_preferences = {}
    for key, value in preferences.items():
        if key == dataset_key:
            continue
        if joined_dataset_preference_references_dataset(
            value,
            dataset_id,
        ):
            continue
        next_preferences[key] = value

    return (
        json.dumps(next_preferences)
        if next_preferences
        else None
    )


def remove_dashboard_dataset_id_entry(
    preference_json: str | None,
    dataset_id: int,
):
    if not preference_json:
        return preference_json

    try:
        dashboard_dataset_ids = json.loads(
            preference_json
        )
    except json.JSONDecodeError:
        return None

    if not isinstance(dashboard_dataset_ids, dict):
        return None

    next_dashboard_dataset_ids = {
        key: value
        for key, value in dashboard_dataset_ids.items()
        if value != dataset_id
    }

    return (
        json.dumps(next_dashboard_dataset_ids)
        if next_dashboard_dataset_ids
        else None
    )


def remove_dashboard_view_dataset_entry(
    preference_json: str | None,
    dataset_id: int,
):
    if not preference_json:
        return preference_json

    try:
        dashboard_views = json.loads(preference_json)
    except json.JSONDecodeError:
        return None

    if not isinstance(dashboard_views, dict):
        return None

    next_dashboard_views = {}
    for dataset_key, dashboard_preferences in dashboard_views.items():
        if dataset_key == str(dataset_id):
            continue
        if not isinstance(dashboard_preferences, dict):
            continue

        next_dashboard_preferences = {}
        for dashboard_key, preference in dashboard_preferences.items():
            if joined_dataset_preference_references_dataset(
                preference,
                dataset_id,
            ):
                continue
            next_dashboard_preferences[dashboard_key] = preference

        if next_dashboard_preferences:
            next_dashboard_views[dataset_key] = next_dashboard_preferences

    return (
        json.dumps(next_dashboard_views)
        if next_dashboard_views
        else None
    )


def joined_dataset_result_references_dataset(
    result,
    dataset_id: int,
):
    if not isinstance(result, dict):
        return False

    referenced_ids = set()
    for key in (
        "derived_dataset_id",
        "primary_dataset_id",
    ):
        try:
            referenced_id = int(result.get(key))
        except (TypeError, ValueError):
            continue
        if referenced_id > 0:
            referenced_ids.add(referenced_id)

    dataset_ids = result.get("dataset_ids")
    if isinstance(dataset_ids, list):
        for referenced_id in dataset_ids:
            try:
                clean_id = int(referenced_id)
            except (TypeError, ValueError):
                continue
            if clean_id > 0:
                referenced_ids.add(clean_id)

    return dataset_id in referenced_ids


def joined_dataset_preference_references_dataset(
    preference,
    dataset_id: int,
):
    if not isinstance(preference, dict):
        return False

    for key in (
        "joinedDatasetResult",
        "joined_dataset_result",
    ):
        if joined_dataset_result_references_dataset(
            preference.get(key),
            dataset_id,
        ):
            return True

    return False


def get_derived_dataset_source_ids(dataset):
    if not dataset or dataset.source_type not in DERIVED_DATASET_TYPES:
        return set()

    try:
        source_config = json.loads(
            dataset.source_config or "{}"
        )
    except (TypeError, ValueError, json.JSONDecodeError):
        return set()
    if not isinstance(source_config, dict):
        return set()

    source_ids = set()
    referenced_ids = source_config.get(
        "derived_from_dataset_ids"
    )
    if isinstance(referenced_ids, list):
        for referenced_id in referenced_ids:
            try:
                clean_id = int(referenced_id)
            except (TypeError, ValueError):
                continue
            if clean_id > 0:
                source_ids.add(clean_id)

    join_definition = source_config.get(
        "join_definition"
    )
    selections = (
        join_definition.get("selections", [])
        if isinstance(join_definition, dict)
        else []
    )
    if isinstance(selections, list):
        for selection in selections:
            if not isinstance(selection, dict):
                continue
            try:
                clean_id = int(selection.get("dataset_id"))
            except (TypeError, ValueError):
                continue
            if clean_id > 0:
                source_ids.add(clean_id)

    return source_ids


def cleanup_deleted_entity_matching_records(
    db,
    dataset,
):
    if not dataset:
        return

    if dataset.source_type != "entity_matching":
        identity_rows = (
            db.query(EntityIdentity)
            .filter(
                EntityIdentity.workspace_id == dataset.workspace_id,
                EntityIdentity.dataset_id == dataset.id,
            )
            .all()
        )
        entity_types = {
            identity.entity_type
            for identity in identity_rows
        }
        if not entity_types:
            return

        for identity in identity_rows:
            db.delete(identity)

        for entity_type in entity_types:
            remaining_entities = (
                db.query(CanonicalEntity)
                .filter(
                    CanonicalEntity.workspace_id == dataset.workspace_id,
                    CanonicalEntity.entity_type == entity_type,
                )
                .all()
            )
            for entity in remaining_entities:
                if not db.query(EntityIdentity.id).filter(
                    EntityIdentity.workspace_id == dataset.workspace_id,
                    EntityIdentity.entity_type == entity_type,
                    EntityIdentity.canonical_entity_id == entity.id,
                ).first():
                    db.delete(entity)
        return

    try:
        source_config = json.loads(
            dataset.source_config or "{}"
        )
    except (TypeError, ValueError, json.JSONDecodeError):
        source_config = {}

    entity_type = source_config.get("entity_type")
    if entity_type not in {"customer", "product"}:
        return

    # Multiple linked snapshots can share identities. Deleting an old summary
    # must not remove the identities used by another retained dataset.
    for remaining in db.query(Dataset).filter(
        Dataset.workspace_id == dataset.workspace_id,
        Dataset.source_type == "entity_matching",
        Dataset.id != dataset.id,
    ).all():
        if parse_dataset_source_config(remaining).get("entity_type") == entity_type:
            return

    db.query(EntityIdentity).filter(
        EntityIdentity.workspace_id == dataset.workspace_id,
        EntityIdentity.entity_type == entity_type,
    ).delete(synchronize_session=False)
    db.query(CanonicalEntity).filter(
        CanonicalEntity.workspace_id == dataset.workspace_id,
        CanonicalEntity.entity_type == entity_type,
    ).delete(synchronize_session=False)


def cleanup_orphaned_derived_datasets(
    db,
    datasets,
):
    derived_datasets = [
        dataset
        for dataset in datasets
        if dataset.source_type in DERIVED_DATASET_TYPES
    ]
    if not derived_datasets:
        return datasets, []

    first = derived_datasets[0]
    workspace_id = first.workspace_id or first.user_id
    source_dataset_ids = {
        row[0]
        for row in db.query(Dataset.id)
        .filter(
            workspace_rows(Dataset.workspace_id, Dataset.user_id, workspace_id, workspace_id),
        )
        .all()
    }
    removed_references = []

    for dataset in datasets:
        if dataset in db.deleted or inspect(dataset).deleted:
            continue
        source_ids = get_derived_dataset_source_ids(dataset)
        if not source_ids or source_ids.issubset(source_dataset_ids):
            continue

        removed_references.append(
            get_dataset_storage_reference(dataset)
        )
        cleanup_deleted_entity_matching_records(
            db,
            dataset,
        )
        cleanup_deleted_dataset_preferences(
            db,
            dataset,
        )
        removed_references.extend(cleanup_deleted_dataset_join_caches(db, dataset))
        cleanup_deleted_dataset_relationships(
            db,
            dataset,
        )
        db.delete(dataset)

    retained_datasets = [dataset for dataset in datasets if dataset not in db.deleted and not inspect(dataset).deleted]
    if removed_references:
        db.commit()

    return retained_datasets, removed_references


def cleanup_deleted_dataset_preferences(
    db,
    dataset,
):
    if dataset.workspace_id:
        preferences = (
            db.query(UserPreference)
            .filter(
                UserPreference.workspace_id == dataset.workspace_id,
            )
            .all()
        )
    else:
        preferences = (
            db.query(UserPreference)
            .filter(
                UserPreference.clerk_user_id == dataset.user_id,
                UserPreference.workspace_id.is_(None),
            )
            .all()
        )

    for preference in preferences:
        if preference.selected_dataset_id == dataset.id:
            preference.selected_dataset_id = None
            preference.selected_metric = None

        preference.metric_targets = remove_dataset_preference_entry(
            preference.metric_targets,
            dataset.id,
        )
        preference.dashboard_preferences = remove_dataset_preference_entry(
            preference.dashboard_preferences,
            dataset.id,
        )
        preference.dashboard_dataset_ids = remove_dashboard_dataset_id_entry(
            getattr(
                preference,
                "dashboard_dataset_ids",
                None,
            ),
            dataset.id,
        )
        preference.dashboard_views = remove_dashboard_view_dataset_entry(
            getattr(
                preference,
                "dashboard_views",
                None,
            ),
            dataset.id,
        )


def cleanup_deleted_dataset_join_caches(
    db,
    dataset,
):
    workspace_id = dataset.workspace_id or dataset.user_id
    scope = db.query(DatasetJoinCache).filter(
        workspace_rows(DatasetJoinCache.workspace_id, DatasetJoinCache.user_id, dataset.user_id, workspace_id),
    )
    candidates = db.query(Dataset).filter(
        workspace_rows(Dataset.workspace_id, Dataset.user_id, dataset.user_id, workspace_id),
        Dataset.source_type.in_(DERIVED_DATASET_TYPES),
    )

    caches_by_source = defaultdict(list)
    caches_by_result = defaultdict(set)
    for cache in scope:
        try:
            source_ids = {int(identity) for identity in json.loads(cache.dataset_ids)}
        except (TypeError, ValueError, json.JSONDecodeError):
            source_ids = set()
        try:
            result_id = get_joined_dataset_id_from_result(json.loads(cache.result or "{}"))
        except (TypeError, ValueError, json.JSONDecodeError):
            result_id = None
        if result_id:
            caches_by_result[result_id].add(cache.id)
            source_ids.add(result_id)
        for source_id in source_ids:
            caches_by_source[source_id].append((cache, result_id))

    copies_by_source = defaultdict(set)
    derived_datasets = {}
    for candidate in candidates:
        derived_datasets[candidate.id] = candidate
        for source_id in get_derived_dataset_source_ids(candidate):
            copies_by_source[source_id].add(candidate.id)

    # Walk the lineage iteratively: a copy of a copy can still contain deleted data.
    pending, visited, deleted_caches, references = [dataset.id], set(), set(), []
    while pending:
        source_id = pending.pop()
        if source_id in visited:
            continue
        visited.add(source_id)
        if source_id != dataset.id:
            copy = derived_datasets.get(source_id)
            if copy is None:
                continue
            references.append(get_dataset_storage_reference(copy))
            cleanup_deleted_entity_matching_records(db, copy)
            cleanup_deleted_dataset_preferences(db, copy)
            cleanup_deleted_dataset_relationships(db, copy)
            db.query(DatasetAnalysis).filter_by(dataset_id=copy.id).delete(synchronize_session=False)
            db.delete(copy)
        pending.extend(copies_by_source[source_id])
        for cache, result_id in caches_by_source[source_id]:
            if cache.id in deleted_caches:
                continue
            deleted_caches.add(cache.id)
            db.delete(cache)
            if result_id:
                caches_by_result[result_id].discard(cache.id)
                if not caches_by_result[result_id]:
                    pending.append(result_id)
    return references


def cleanup_deleted_dataset_relationships(
    db,
    dataset,
):
    from app.modules.correlation.cleanup import cleanup_source
    cleanup_source(db, dataset.id)
    from app.modules.reports.cleanup import cleanup_source as cleanup_report_source
    cleanup_report_source(db, dataset.id)
    filters = [
        DatasetRelationship.left_dataset_id == dataset.id,
        DatasetRelationship.right_dataset_id == dataset.id,
    ]
    relationships = (
        db.query(DatasetRelationship)
        .filter(
            or_(*filters),
            DatasetRelationship.workspace_id == dataset.workspace_id,
        )
        .all()
    )
    for relationship in relationships:
        db.delete(relationship)


def build_dataset_summary_response(
    dataset,
):
    public_columns = (public_linked_entity_columns(parse_dataset_source_config(dataset).get("entity_history") or {})
                      if getattr(dataset, "source_type", None) == "entity_matching" else None)
    return {
        "id": dataset.id,
        "user_id": dataset.user_id,
        "workspace_id": dataset.workspace_id,
        **build_dataset_source_metadata(
            dataset
        ),
        "file_name": connector_dataset_display_name(
            dataset
        ),
        "row_count": dataset.row_count,
        "column_count": len(public_columns) if public_columns is not None else dataset.column_count,
        "analytics": build_dataset_analytics_manifest(
            dataset
        ),
        "created_at": dataset.created_at,
    }


def normalize_dataset_details_dataframe(dataframe):
    """Ensure legacy duplicate headers remain addressable as Series."""
    if not isinstance(dataframe, pd.DataFrame):
        return dataframe
    if not dataframe.columns.has_duplicates:
        return dataframe

    normalized = dataframe.copy()
    normalized.columns = _unique_connector_column_names(
        normalized.columns
    )
    return normalized


def _load_owned_dataset_dataframe(
    db,
    dataset_id,
    user_id,
    workspace_id,
    apply_metric_selection=True,
    *,
    include_linked_lineage=False,
):
    dataset = load_dataset(db, dataset_id)
    verify_dataset_owner(dataset, user_id, workspace_id)
    dataframe = load_dataframe_from_dataset(
        dataset,
        apply_metric_selection=apply_metric_selection,
        include_linked_lineage=include_linked_lineage,
    )
    return dataset, dataframe


def _safe_dataset_detail_section(
    section_name,
    builder,
    fallback,
    dataset,
    warnings,
):
    """Keep one malformed analytical section from breaking dataset details."""
    try:
        return builder()
    except Exception:
        logger.exception(
            "Dataset detail section failed",
            extra={
                "dataset_id": getattr(dataset, "id", None),
                "section": section_name,
            },
        )
        warnings.append(section_name)
        return fallback


def build_dataset_list_response(datasets):
    responses = [
        build_dataset_summary_response(dataset)
        for dataset in datasets
    ]
    joined_name_counts = {}
    for response in responses:
        if response.get("source_type") != "joined":
            continue
        file_name = response.get("file_name")
        joined_name_counts[file_name] = (
            joined_name_counts.get(file_name, 0) + 1
        )

    for response in responses:
        file_name = response.get("file_name")
        if (
            response.get("source_type") != "joined"
            or joined_name_counts.get(file_name, 0) < 2
        ):
            continue
        stem, extension = os.path.splitext(str(file_name))
        # The selector needs unique labels, but editing must restore the actual
        # saved name rather than the disambiguated display label.
        response["original_file_name"] = file_name
        response["file_name"] = (
            f"{stem}-{response['id']}{extension or '.parquet'}"
        )

    return responses


def build_dataset_details_response(
    dataset,
    dataframe,
    learning_context: dict | None = None,
    chart_limit: int | None = 50,
    workspace_id: str | None = None,
    actor_user_id: str | None = None,
    start_date: str | None = None,
    period_filter: str | None = None,
    aggregation: str | None = None,
    aggregation_type: str | None = None,
    include_ai_analysis: bool = True,
    persisted_analysis=None,
    dimension_filter=None,
):
    dataframe = normalize_dataset_details_dataframe(
        dataframe,
    )
    history_contract = (parse_dataset_source_config(dataset).get("entity_history") or {}
                        if getattr(dataset, "source_type", None) == "entity_matching" else {})
    linked_records = dataframe
    dataframe = public_linked_entity_history(dataframe, history_contract)
    detail_warnings = []
    metric_profile = _safe_dataset_detail_section(
        "metric_profile",
        lambda: build_metric_selection_profile(
            dataset,
            dataframe,
        ),
        {
            "version": 1,
            "source_type": str(getattr(dataset, "source_type", "") or ""),
            "objective": "general_business",
            "recommended_metric_columns": [],
            "ambiguous_metric_columns": [],
            "advanced_metric_columns": [],
            "available_metric_columns": [],
            "time_columns": [],
            "dimension_columns": [],
            "excluded_columns": [],
            "fields": [],
        },
        dataset,
        detail_warnings,
    )
    available_metric_columns = _safe_dataset_detail_section(
        "available_metrics",
        lambda: get_selectable_numeric_columns(
            dataframe,
            dataset,
            profile=metric_profile,
        ),
        [],
        dataset,
        detail_warnings,
    )
    selected_metric_columns = _safe_dataset_detail_section(
        "selected_metrics",
        lambda: get_effective_dataset_metric_columns(
            dataset,
            dataframe,
            profile=metric_profile,
        ),
        [],
        dataset,
        detail_warnings,
    )
    metric_selection_configured = (
        _safe_dataset_detail_section(
            "metric_selection_config",
            lambda: get_dataset_selected_metric_columns(dataset),
            None,
            dataset,
            detail_warnings,
        )
        is not None
    )
    date_columns = _safe_dataset_detail_section(
        "date_columns", lambda: forecast_date_columns(dataframe), [], dataset, detail_warnings,
    )
    if dimension_filter is not None:
        dataframe = apply_dimension_filter(dataset, dataframe, dimension_filter, metrics=selected_metric_columns)
        if history_contract.get("metric_totals"):
            linked_records = linked_records.loc[dataframe.index]
        persisted_analysis = None
    report_dataframe = _safe_dataset_detail_section(
        "metric_filter",
        lambda: filter_dataframe_to_selected_metrics(
            dataset,
            dataframe,
            profile=metric_profile,
        ),
        dataframe,
        dataset,
        detail_warnings,
    )
    date_column, _ = _safe_dataset_detail_section(
        "forecast_columns",
        lambda: identify_forecast_columns(dataframe),
        (None, None),
        dataset,
        detail_warnings,
    )

    if any(
        value is not None
        for value in (
            start_date,
            period_filter,
            aggregation,
            aggregation_type,
        )
    ):
        report_dataframe = _safe_dataset_detail_section(
            "date_filter",
            lambda: prepare_forecast_dataframe(
                report_dataframe,
                date_column,
                start_date,
                period_filter,
                aggregation,
                aggregation_type,
            ),
            report_dataframe,
            dataset,
            detail_warnings,
        )

    chart = None
    try:
        chart = generate_chart_data(
            report_dataframe,
            limit=chart_limit,
            date_column=date_column,
        )
    except Exception:
        logger.exception(
            "Dataset chart generation failed; using a bounded fallback",
            extra={
                "dataset_id": getattr(dataset, "id", None),
                "chart_limit": chart_limit,
            },
        )
        try:
            chart = generate_chart_data(
                report_dataframe,
                limit=50,
                date_column=date_column,
            )
        except Exception:
            logger.exception(
                "Bounded dataset chart generation also failed",
                extra={
                    "dataset_id": getattr(dataset, "id", None),
                },
            )
            detail_warnings.append("chart")

    response = {
        "date_columns": date_columns,
        "dimension_filter": dimension_filter,
        **_safe_dataset_detail_section(
            "summary",
            lambda: build_dataset_summary_response(dataset),
            {
                "id": getattr(dataset, "id", None),
                "user_id": getattr(dataset, "user_id", None),
                "workspace_id": getattr(dataset, "workspace_id", None),
                "file_name": getattr(dataset, "file_name", None),
                "row_count": getattr(dataset, "row_count", None),
                "column_count": getattr(dataset, "column_count", None),
            },
            dataset,
            detail_warnings,
        ),
        "preview": _safe_dataset_detail_section(
            "preview",
            lambda: generate_preview(dataframe),
            [],
            dataset,
            detail_warnings,
        ),
        "columns": [
            str(column)
            for column in dataframe.columns
        ],
        **({
            "row_count": len(dataframe),
            "column_count": len(dataframe.columns),
        } if COLUMN_MAPPING_ATTR in dataframe.attrs or dimension_filter is not None else {}),
        "metrics": _safe_dataset_detail_section(
            "metrics",
            lambda: generate_metrics(
                report_dataframe,
                selected_metric_columns,
            ),
            [],
            dataset,
            detail_warnings,
        ),
        "insights": _safe_dataset_detail_section(
            "insights",
            lambda: generate_insights(report_dataframe),
            [],
            dataset,
            detail_warnings,
        ),
        "chart": chart,
        "numeric_columns": available_metric_columns,
        "selected_metric_columns": selected_metric_columns,
        "metric_selection_configured": metric_selection_configured,
        "metric_profile": metric_profile,
        "detail_warnings": detail_warnings,
        "analysis_status": (
            persisted_analysis.status
            if persisted_analysis
            else None
        ),
        "analysis_completed_at": (
            persisted_analysis.completed_at
            if persisted_analysis
            else None
        ),
    }

    if history_contract.get("metric_totals") and "canonical_entity_key" in linked_records:
        response["entity_totals"] = _safe_dataset_detail_section(
            "entity_totals", lambda: linked_entity_totals(linked_records, history_contract["metric_totals"]),
            None, dataset, detail_warnings,
        )
    if history_contract.get("public_columns") is not None and "canonical_entity_key" in linked_records:
        response["entity_match_summary"] = _safe_dataset_detail_section(
            "entity_match_summary",
            lambda: {**linked_entity_source_summary(linked_records, history_contract.get("metric_totals", [])),
                     "warnings": parse_dataset_source_config(dataset).get("matching_warnings", [])},
            None, dataset, detail_warnings,
        )

    if include_ai_analysis:
        try:
            persisted_payload = (
                parse_dataset_analysis_payload(
                    persisted_analysis,
                )
                if not any(
                    value is not None
                    for value in (
                        start_date,
                        period_filter,
                        aggregation,
                        aggregation_type,
                    )
                )
                else None
            )
            if persisted_payload is not None:
                response["ai_analysis"] = persisted_payload.get(
                    "ai_analysis"
                )
                response["insights"] = persisted_payload.get(
                    "insights",
                    response["insights"],
                )
                response["anomalies"] = persisted_payload.get(
                    "anomalies",
                )
            elif persisted_analysis and persisted_analysis.status in {
                CONNECTOR_ANALYSIS_PENDING,
                CONNECTOR_ANALYSIS_RUNNING,
            }:
                response["ai_analysis"] = None
                response["anomalies"] = None
            else:
                response["ai_analysis"] = generate_dataset_ai_analysis(
                    report_dataframe,
                    None,
                    learning_context,
                    workspace_id,
                    actor_user_id,
                )
                response["anomalies"] = None
        except Exception:
            logger.exception(
                "Dataset AI analysis section failed",
                extra={
                    "dataset_id": getattr(dataset, "id", None),
                },
            )
            detail_warnings.append("ai_analysis")
            response["ai_analysis"] = None
            response["anomalies"] = None
    else:
        response["ai_analysis"] = None
        response["anomalies"] = None

    return response


def build_ingestion_job_response(job):
    if not job:
        return None

    return {
        "id": job.id,
        "connection_id": job.connection_id,
        "parent_job_id": job.parent_job_id,
        "object_type": job.object_type,
        "job_type": job.job_type,
        "status": job.status,
        "error_message": job.error_message,
        "created_at": job.created_at,
        "started_at": job.started_at,
        "completed_at": job.completed_at,
    }


def build_dataset_analysis_job_response(job):
    if not job:
        return None

    return build_ingestion_job_response(job)


def get_dataset_analysis_record(db, dataset_id: int):
    return (
        db.query(DatasetAnalysis)
        .filter(DatasetAnalysis.dataset_id == dataset_id)
        .first()
    )


def get_dataset_analysis_for_details(
    db,
    dataset_id: int,
    include_ai_analysis: bool,
):
    if not include_ai_analysis:
        return None
    return get_dataset_analysis_record(db, dataset_id)


def parse_dataset_analysis_payload(record):
    if not record or record.status != CONNECTOR_ANALYSIS_COMPLETE:
        return None
    try:
        payload = json.loads(record.result_payload or "null")
    except (TypeError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def build_source_connection_response(
    connection,
    dataset=None,
    datasets=None,
    ingestion_job=None,
    analysis_job=None,
    ingestion_children=None,
):
    retention_end_date = date.today()
    source_type = normalize_dataset_source_type(
        connection.source_type
    )
    source = get_dataset_source(
        source_type
    )
    (
        sync_enabled,
        sync_interval_hours,
        sync_time_of_day,
        sync_timezone,
        _,
        sync_day_of_week,
    ) = read_connection_schedule_details(
        connection.connection_config
    )

    parsed_config = parse_source_connection_config(
        connection.connection_config
    )
    dataset_records = (
        datasets
        if datasets is not None
        else ([dataset] if dataset else [])
    )
    configured_resource_types = []
    if source_type == "hubspot" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_hubspot_resource_types(
            parsed_config
        )
    elif source_type == "freshbooks" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_freshbooks_resource_types(
            parsed_config
        )
    elif source_type == "quickbooks" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_quickbooks_resource_types(
            parsed_config
        )
    elif source_type == "zoho_books" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_zoho_books_resource_types(
            parsed_config
        )
    elif source_type == "sage" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_sage_resource_types(
            parsed_config
        )
    elif source_type == "xero" and has_source_connection_config(
        connection.connection_config
    ):
        configured_resource_types = normalize_xero_resource_types(
            parsed_config
        )
    elif source_type == "salesforce" and any(
        parsed_config.get(key)
        for key in ("resource_types", "resource_type", "object_type")
    ):
        configured_resource_types = normalize_salesforce_resource_types(
            parsed_config
        )
    elif (
        source_type == "lightspeed_x"
        and parsed_config.get("resource_types")
    ):
        try:
            configured_resource_types = normalize_lightspeed_x_resource_types(
                parsed_config
            )
        except ConnectorUnavailable:
            # An incomplete or stale saved config should be reported through
            # missing configuration fields, not fail the connection response.
            configured_resource_types = []
    has_config = has_source_connection_config(
        connection.connection_config
    )
    oauth_account_key = (
        source.get("oauth_account_key")
        if source
        else OAUTH_ACCOUNT_IDENTIFIER_KEYS.get(source_type)
    )
    oauth_account_options = parsed_config.get(
        OAUTH_ACCOUNT_OPTIONS_CONFIG_KEY
    )
    if not isinstance(oauth_account_options, list):
        oauth_account_options = []
    oauth_account_options = [
        {
            "id": str(option.get("id") or "").strip(),
            "label": str(option.get("label") or "").strip(),
        }
        for option in oauth_account_options
        if isinstance(option, dict)
        and str(option.get("id") or "").strip()
    ]
    if source_type == "stripe":
        has_config = bool(
            parsed_config.get(STRIPE_ENCRYPTED_API_KEY_CONFIG)
        )
    if source_type == "woocommerce":
        has_config = bool(
            parsed_config.get("store_url")
            and parsed_config.get(WOOCOMMERCE_ENCRYPTED_CONSUMER_KEY_CONFIG)
            and parsed_config.get(WOOCOMMERCE_ENCRYPTED_CONSUMER_SECRET_CONFIG)
        )
    required_config_keys, configured_config_keys, missing_config_keys = (
        get_source_connection_config_status(
            source,
            parsed_config,
        )
    )

    return {
        "id": connection.id,
        "user_id": connection.user_id,
        "workspace_id": connection.workspace_id,
        "source_type": source_type,
        "source_label": (
            source["label"]
            if source
            else source_type
        ),
        "source_status": (
            source["status"]
            if source
            else None
        ),
        "availability_note": (
            source.get("availability_note")
            if source
            else None
        ),
        "environment_configured": (
            has_source_connection_credentials(
                source,
                connection.connection_config,
            )
        ),
        "display_name": connection.display_name,
        "status": connection.status,
        "has_config": has_config,
        "required_config_keys": required_config_keys,
        "configured_config_keys": configured_config_keys,
        "missing_config_keys": missing_config_keys,
        "dataset_id": (
            dataset_records[0].id
            if dataset_records
            else None
        ),
        "dataset_file_name": (
            connector_dataset_display_name(
                dataset_records[0]
            )
            if dataset_records
            else None
        ),
        "dataset_ids": [
            item.id
            for item in dataset_records
        ],
        "dataset_file_names": [
            connector_dataset_display_name(item)
            for item in dataset_records
        ],
        "configured_resource_types": configured_resource_types,
        "oauth_account_key": oauth_account_key,
        "oauth_account_value": (
            str(parsed_config.get(oauth_account_key) or "").strip()
            if oauth_account_key
            else None
        ),
        "oauth_account_options": oauth_account_options,
        "configured_customer_id": (
            str(parsed_config.get("customer_id") or "")
            .strip()
            .replace("-", "")
            if source_type == "google_ads"
            else None
        ),
        "configured_object_type": (
            str(parsed_config.get("object_type") or "").strip()
            if source_type == "salesforce"
            else None
        ),
        "last_synced_at": connection.last_synced_at,
        "initial_sync_status": parsed_config.get(
            INITIAL_CONNECTOR_SYNC_STATUS_KEY
        ),
        "initial_sync_error": parsed_config.get(
            "_initial_connector_sync_error"
        ),
        "initial_sync_message": parsed_config.get(
            INITIAL_CONNECTOR_SYNC_MESSAGE_KEY
        ),
        "initial_sync_earliest_date": get_initial_connector_earliest_date(
            connection
        ).isoformat(),
        "initial_sync_days": get_initial_connector_sync_days(source_type),
        "retention_start_date": connector_retention_cutoff_date(retention_end_date).isoformat(),
        "retention_end_date": retention_end_date.isoformat(),
        "initial_backfill_days": get_initial_connector_backfill_days(
            source_type
        ),
        "initial_backfill_months": get_initial_connector_backfill_months(
            source_type
        ),
        "advanced_sync_max_days": get_connector_max_custom_date_range_days(
            source_type
        ),
        "analysis_status": parsed_config.get(
            CONNECTOR_ANALYSIS_STATUS_KEY
        ),
        "authorization_error": getattr(
            connection,
            "authorization_error",
            None,
        ),
        "authorization_error_at": getattr(
            connection,
            "authorization_error_at",
            None,
        ),
        "sync_enabled": sync_enabled,
        "sync_interval_hours": sync_interval_hours,
        "sync_time_of_day": sync_time_of_day,
        "sync_timezone": sync_timezone,
        "sync_timezone_configured": bool(parsed_config.get(SYNC_TIMEZONE_KEY)),
        "sync_day_of_week": sync_day_of_week,
        "created_at": connection.created_at,
        "updated_at": connection.updated_at,
        "ingestion_job": build_ingestion_job_response(ingestion_job),
        "ingestion_children": [
            build_ingestion_job_response(job)
            for job in (ingestion_children or [])
        ],
        "analysis_job": build_dataset_analysis_job_response(analysis_job),
    }


def mark_connection_authorization_failed(
    connection,
    error: Exception,
):
    connection.status = "draft"
    if not getattr(connection, "authorization_error", None):
        connection.authorization_error_at = utc_now()
    connection.authorization_error = str(error)[:500]


def record_scheduled_connector_failure(
    db,
    connection,
    error: Exception,
    results: list[dict],
):
    """Record one failed connection without aborting the scheduler loop."""
    connection_id = getattr(connection, "id", None)
    source_type = getattr(connection, "source_type", "")
    db.rollback()
    try:
        requires_reauthorization = connector_requires_reauthorization(
            source_type,
            error,
        )
    except Exception:
        logger.exception(
            "Could not classify scheduled connector failure",
            extra={
                "connection_id": connection_id,
                "source_type": source_type,
            },
        )
        requires_reauthorization = False

    if requires_reauthorization:
        try:
            mark_connection_authorization_failed(connection, error)
            db.commit()
        except Exception:
            db.rollback()
            logger.exception(
                "Could not persist scheduled connector authorization failure",
                extra={
                    "connection_id": connection_id,
                    "source_type": source_type,
                },
            )
        else:
            try:
                notify_workspace_owner_of_authorization_failure(
                    db,
                    connection,
                )
            except Exception:
                logger.exception(
                    "Could not notify workspace owner of scheduled connector failure",
                    extra={
                        "connection_id": connection_id,
                        "source_type": source_type,
                    },
                )

    results.append({
        "connection_id": connection_id,
        "status": "failed",
        "detail": str(error),
    })


def has_source_connection_config(
    connection_config,
):
    if connection_config is None:
        return False

    if isinstance(
        connection_config,
        str,
    ):
        clean_config = connection_config.strip()

        if not clean_config:
            return False

        try:
            parsed_config = json.loads(
                clean_config
            )
        except json.JSONDecodeError:
            return True

        return has_source_connection_config(
            parsed_config
        )

    if isinstance(
        connection_config,
        dict,
    ):
        return any(
            has_config_value(
                value
            )
            for key, value in connection_config.items()
            if not str(key).startswith("_")
        )

    return has_config_value(
        connection_config
    )


def has_config_value(
    value,
):
    if value is None:
        return False

    if isinstance(
        value,
        str,
    ):
        return bool(
            value.strip()
        )

    if isinstance(
        value,
        dict,
    ):
        return has_source_connection_config(
            value
        )

    if isinstance(
        value,
        list,
    ):
        return any(
            has_config_value(
                item
            )
            for item in value
        )

    return True


def connection_setup_started(connection):
    config = parse_source_connection_config(connection.connection_config)
    if (
        config.get(CONNECTOR_ADDED_KEY) is True
        or connection.status == "connected"
        or getattr(connection, "last_synced_at", None)
        or getattr(connection, "authorization_error_at", None)
        or has_config_value(config.get(STRIPE_ENCRYPTED_API_KEY_CONFIG))
    ):
        return True
    return any(
        has_config_value(config.get(key))
        for key in get_source_connection_config_keys(get_dataset_source(connection.source_type))
    )


def get_source_connection_config_status(
    source,
    parsed_config,
):
    required_config_keys = [
        str(key).strip()
        for key in (source or {}).get(
            "required_config_keys",
            [],
        )
        if str(key).strip()
    ]
    configured_config_keys = []

    for config_key in required_config_keys:
        configured_value = parsed_config.get(config_key)
        if (
            source
            and source.get("type") == "stripe"
            and config_key == "api_key"
        ):
            configured_value = parsed_config.get(
                STRIPE_ENCRYPTED_API_KEY_CONFIG
            )
        elif (
            source
            and source.get("type") in DATABASE_CONNECTOR_TYPES
            and config_key == "password"
        ):
            configured_value = parsed_config.get(
                DATABASE_ENCRYPTED_PASSWORD_CONFIGS[source["type"]]
            )
        elif (
            source
            and source.get("type") == "shopify"
            and config_key == "shop_domain"
        ):
            configured_value = normalize_shop_domain(
                configured_value
            )
        elif (
            source
            and source.get("type") == "woocommerce"
            and config_key == "store_url"
        ):
            configured_value = normalize_woocommerce_store_url(
                configured_value
            )
        elif (
            source
            and source.get("type") == "woocommerce"
            and config_key == "consumer_key"
        ):
            configured_value = parsed_config.get(
                WOOCOMMERCE_ENCRYPTED_CONSUMER_KEY_CONFIG
            )
        elif (
            source
            and source.get("type") == "woocommerce"
            and config_key == "consumer_secret"
        ):
            configured_value = parsed_config.get(
                WOOCOMMERCE_ENCRYPTED_CONSUMER_SECRET_CONFIG
            )
        if has_config_value(configured_value):
            configured_config_keys.append(config_key)

    missing_config_keys = [
        key
        for key in required_config_keys
        if key not in configured_config_keys
    ]
    return (
        required_config_keys,
        configured_config_keys,
        missing_config_keys,
    )


def require_source_connection_sync_config(connection):
    source = get_dataset_source(connection.source_type)
    parsed_config = parse_source_connection_config(
        connection.connection_config
    )
    _, _, missing_config_keys = get_source_connection_config_status(
        source,
        parsed_config,
    )
    if not missing_config_keys:
        oauth_account_key = source.get("oauth_account_key")
        oauth_account_options = parsed_config.get(
            OAUTH_ACCOUNT_OPTIONS_CONFIG_KEY
        )
        if (
            oauth_account_key
            and isinstance(oauth_account_options, list)
            and len(oauth_account_options) > 1
            and not has_config_value(
                parsed_config.get(oauth_account_key)
            )
        ):
            raise ConnectorUnavailable(
                "Select the provider account before syncing"
            )
        return

    field_labels = {
        "api_key": "the customer-provided API key",
        "property_id": "the GA4 property ID",
        "shop_domain": "the Shopify shop domain",
        "site_url": "the Google Search Console property URL",
        "location_id": "the Square location ID",
        "store_url": "the WooCommerce HTTPS store URL",
        "consumer_key": "the WooCommerce consumer key",
        "consumer_secret": "the WooCommerce consumer secret",
        "account_id": "the Lightspeed account ID",
        "domain_prefix": "the Lightspeed X-Series domain prefix",
        "resource_types": "at least one resource to ingest",
        "ad_account_id": "the Meta Ads account ID",
        "customer_id": "the Google Ads customer ID",
        "host": "the database host",
        "database": "the database name",
        "username": "a read-only database username",
        "password": "the database password",
        "query": "a read-only SQL query",
    }
    missing_labels = [
        field_labels.get(key, key)
        for key in missing_config_keys
    ]
    raise ConnectorUnavailable(
        "Configure and save "
        + ", ".join(missing_labels)
        + " before syncing"
    )


def parse_source_connection_config(
    connection_config,
):
    if not connection_config:
        return {}

    if isinstance(
        connection_config,
        dict,
    ):
        return connection_config

    if isinstance(
        connection_config,
        str,
    ):
        try:
            parsed_config = json.loads(
                connection_config
            )
        except json.JSONDecodeError:
            return {}

        return (
            parsed_config
            if isinstance(
                parsed_config,
                dict,
            )
            else {}
        )

    return {}


def get_source_connection_config_keys(
    source,
):
    if not source:
        return []

    keys = []

    for key in [
        *source.get(
            "config_keys",
            [],
        ),
        *source.get(
            "environment_keys",
            [],
        ),
    ]:
        if key not in keys:
            keys.append(key)

    return keys


def has_source_connection_credentials(
    source,
    connection_config,
):
    if not source:
        return None

    credential_keys = source.get(
        "environment_keys",
        [],
    )

    if not credential_keys:
        return source.get(
            "environment_configured"
        )

    configured_environment_keys = set(
        source.get(
            "configured_environment_keys",
            [],
        )
    )
    parsed_config = parse_source_connection_config(
        connection_config
    )

    return all(
        key in configured_environment_keys
        or has_config_value(
            parsed_config.get(
                key
            )
        )
        for key in credential_keys
    )


def build_source_connection_status(
    source_type: str,
):
    normalized_source_type = normalize_dataset_source_type(
        source_type
    )

    source = get_dataset_source(
        normalized_source_type
    )

    if not source:
        raise HTTPException(
            status_code=400,
            detail="Unknown data source",
        )

    if is_dataset_source_available(
        normalized_source_type
    ):
        return "draft"

    if source["status"] == "needs_setup":
        return "needs_setup"

    return "planned"


def require_source_connection_available(source):
    if source["status"] == "planned":
        raise HTTPException(
            status_code=409,
            detail=(
                f'{source["label"]} connector is planned and is not available yet'
            ),
        )


def sanitize_source_connection_display_name(
    display_name: str | None,
    fallback: str | None = None,
):
    if display_name is not None and not isinstance(
        display_name,
        str,
    ):
        raise HTTPException(
            status_code=400,
            detail="Connection name must be text",
        )

    normalized_name = (
        display_name.strip()
        if display_name is not None
        else None
    )

    if normalized_name:
        return normalized_name

    if fallback:
        return fallback

    raise HTTPException(
        status_code=400,
        detail="Connection name is required",
    )


def sanitize_source_connection_config(
    source,
    connection_config,
):
    if not connection_config:
        return None

    if not isinstance(connection_config, dict):
        raise HTTPException(
            status_code=400,
            detail="Connection config must be an object",
        )

    if not source:
        raise HTTPException(
            status_code=400,
            detail="Unknown data source",
        )

    config_keys = get_source_connection_config_keys(
        source
    )
    allowed_keys = set(config_keys)
    normalized_connection_config = {}

    for raw_key, value in connection_config.items():
        clean_key = str(
            raw_key
        ).strip()

        if not clean_key:
            continue

        normalized_connection_config[clean_key] = value

    provided_keys = set(
        normalized_connection_config.keys()
    )
    unknown_keys = sorted(
        provided_keys - allowed_keys
    )

    if unknown_keys:
        raise HTTPException(
            status_code=400,
            detail=(
                "Unsupported connection config fields: "
                + ", ".join(unknown_keys)
            ),
        )

    sanitized_config = {}

    for key in config_keys:
        if key not in normalized_connection_config:
            continue

        value = normalized_connection_config[key]

        if isinstance(value, str):
            value = value.strip()

        if (
            source.get("type") == "lightspeed_x"
            and key == "domain_prefix"
        ):
            try:
                value = normalize_lightspeed_x_domain_prefix(value)
            except OAuthProviderUnavailable as error:
                raise HTTPException(
                    status_code=400,
                    detail=(
                        "Lightspeed X-Series domain prefix must contain "
                        "only letters, numbers, and hyphens."
                    ),
                ) from error

        if value in ("", None):
            continue

        if isinstance(value, float) and not math.isfinite(value):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Connection config values must be finite"
                ),
            )

        if not isinstance(
            value,
            (
                str,
                int,
                float,
                bool,
            ),
        ):
            raise HTTPException(
                status_code=400,
                detail=(
                    "Connection config values must be strings, numbers, or booleans"
                ),
            )

        if source.get("type") == "sage" and key == "country":
            try:
                value = sage_signin_country(value)
            except ValueError as error:
                raise HTTPException(status_code=400, detail=str(error)) from error
        sanitized_config[key] = value

    return (
        json.dumps(
            sanitized_config,
            sort_keys=True,
        )
        if sanitized_config
        else None
    )


def protect_source_connection_config(
    source_type: str,
    connection_config,
):
    """Encrypt customer-provided connector secrets before persistence."""
    parsed_config = parse_source_connection_config(connection_config)
    if source_type not in {
        "stripe",
        "woocommerce",
        *DATABASE_CONNECTOR_TYPES,
    }:
        return (
            json.dumps(parsed_config, sort_keys=True)
            if parsed_config
            else None
        )

    if source_type == "stripe":
        secret = str(parsed_config.pop("api_key", "") or "").strip()
        encrypted_config_key = STRIPE_ENCRYPTED_API_KEY_CONFIG
    elif source_type == "woocommerce":
        consumer_key = str(parsed_config.pop("consumer_key", "") or "").strip()
        consumer_secret = str(
            parsed_config.pop("consumer_secret", "") or ""
        ).strip()
        try:
            if consumer_key:
                parsed_config[WOOCOMMERCE_ENCRYPTED_CONSUMER_KEY_CONFIG] = (
                    encrypt_token(consumer_key)
                )
            if consumer_secret:
                parsed_config[WOOCOMMERCE_ENCRYPTED_CONSUMER_SECRET_CONFIG] = (
                    encrypt_token(consumer_secret)
                )
        except OAuthProviderUnavailable as error:
            raise HTTPException(status_code=503, detail=str(error)) from error
        return (
            json.dumps(parsed_config, sort_keys=True)
            if parsed_config
            else None
        )
    else:
        secret = str(parsed_config.pop("password", "") or "").strip()
        encrypted_config_key = DATABASE_ENCRYPTED_PASSWORD_CONFIGS[source_type]

    if secret:
        try:
            parsed_config[encrypted_config_key] = encrypt_token(secret)
        except OAuthProviderUnavailable as error:
            raise HTTPException(status_code=503, detail=str(error)) from error

    return (
        json.dumps(parsed_config, sort_keys=True)
        if parsed_config
        else None
    )


# =========================
# Dataset Workspace Ownership Filter For Shared And Legacy Personal Rows
# =========================

def filter_datasets_for_workspace(
    user_id: str,
    workspace_id: str,
):
    return workspace_rows(Dataset.workspace_id, Dataset.user_id, user_id, workspace_id)


def filter_source_connections_for_workspace(
    user_id: str,
    workspace_id: str,
):
    legacy_personal = and_(
        DataSourceConnection.workspace_id.is_(None),
        DataSourceConnection.user_id == user_id,
    )
    if workspace_id is None:
        return legacy_personal
    workspace_scope = DataSourceConnection.workspace_id == workspace_id
    if workspace_id == user_id:
        return or_(workspace_scope, legacy_personal)
    return workspace_scope


def get_owned_source_connection(
    db,
    connection_id: int,
    user_id: str,
    workspace_id: str,
):
    connection = (
        db.query(DataSourceConnection)
        .filter(
            DataSourceConnection.id == connection_id,
            filter_source_connections_for_workspace(
                user_id,
                workspace_id,
            ),
        )
        .first()
    )

    if not connection:
        raise HTTPException(
            status_code=404,
            detail="Data source connection not found",
        )

    return connection


def get_active_ingestion_job(
    db,
    connection_id: int,
):
    return (
        db.query(DataIngestionJob)
        .filter(
            DataIngestionJob.connection_id == connection_id,
            DataIngestionJob.status.in_(ACTIVE_INGESTION_JOB_STATUSES),
        )
        .order_by(
            DataIngestionJob.created_at.desc(),
            DataIngestionJob.id.desc(),
        )
        .first()
    )


def get_latest_connection_jobs(
    db,
    connection_ids: list[int],
):
    """Load only the job state needed by the connections screen.

    Job history is intentionally retained for auditability, so loading every
    historical job for every connection makes this endpoint slower after each
    scheduled sync. The screen only needs the newest root job, its children,
    and the newest analysis job.
    """
    if not connection_ids:
        return {}, {}, {}

    job_response_columns = (
        DataIngestionJob.id,
        DataIngestionJob.connection_id,
        DataIngestionJob.parent_job_id,
        DataIngestionJob.object_type,
        DataIngestionJob.job_type,
        DataIngestionJob.status,
        DataIngestionJob.error_message,
        DataIngestionJob.created_at,
        DataIngestionJob.started_at,
        DataIngestionJob.completed_at,
    )

    latest_root_ids = (
        db.query(
            func.max(DataIngestionJob.id).label("job_id"),
        )
        .filter(
            DataIngestionJob.connection_id.in_(connection_ids),
            DataIngestionJob.parent_job_id.is_(None),
            DataIngestionJob.job_type != CONNECTOR_ANALYSIS_JOB_TYPE,
        )
        .group_by(DataIngestionJob.connection_id)
        .subquery()
    )
    latest_root_jobs = (
        db.query(DataIngestionJob)
        .options(load_only(*job_response_columns))
        .join(
            latest_root_ids,
            DataIngestionJob.id == latest_root_ids.c.job_id,
        )
        .all()
    )

    latest_analysis_ids = (
        db.query(
            func.max(DataIngestionJob.id).label("job_id"),
        )
        .filter(
            DataIngestionJob.connection_id.in_(connection_ids),
            DataIngestionJob.parent_job_id.is_(None),
            DataIngestionJob.job_type == CONNECTOR_ANALYSIS_JOB_TYPE,
        )
        .group_by(DataIngestionJob.connection_id)
        .subquery()
    )
    latest_analysis_jobs = (
        db.query(DataIngestionJob)
        .options(load_only(*job_response_columns))
        .join(
            latest_analysis_ids,
            DataIngestionJob.id == latest_analysis_ids.c.job_id,
        )
        .all()
    )

    latest_root_job_ids = [job.id for job in latest_root_jobs]
    children = (
        db.query(DataIngestionJob)
        .options(load_only(*job_response_columns))
        .filter(
            DataIngestionJob.parent_job_id.in_(latest_root_job_ids),
        )
        .order_by(DataIngestionJob.id.asc())
        .all()
        if latest_root_job_ids
        else []
    )
    children_by_parent = {}
    for child in children:
        children_by_parent.setdefault(
            child.parent_job_id,
            [],
        ).append(child)

    return (
        {job.connection_id: job for job in latest_root_jobs},
        {job.connection_id: job for job in latest_analysis_jobs},
        {
            parent_id: children_by_parent.get(parent_id, [])
            for parent_id in latest_root_job_ids
        },
    )


def recover_orphaned_oauth_initial_import(db, connection) -> bool:
    """Restart an initial OAuth import left in a phase without a job."""
    source = get_dataset_source(connection.source_type)
    oauth_account_key = source.get("oauth_account_key") if source else None
    if not (
        source
        and source.get("connection_type") == "oauth"
        and oauth_account_key
    ):
        return False

    connection_config = parse_schedule_config(
        connection.connection_config
    )
    if not has_config_value(connection_config.get(oauth_account_key)):
        return False

    # An account selection can outlive its OAuth grant. Viewing Connections
    # must not dismiss a reconnect request or cancel a pending email retry.
    if connection.authorization_error:
        return False

    if get_active_ingestion_job(db, connection.id):
        return False

    initial_status = get_initial_connector_sync_status(connection)
    if initial_status not in {
        INITIAL_CONNECTOR_SYNC_PENDING,
        INITIAL_CONNECTOR_SYNC_INITIAL,
    }:
        return False

    for key in (
        INITIAL_CONNECTOR_SYNC_STATUS_KEY,
        "_initial_connector_sync_error",
        INITIAL_CONNECTOR_SYNC_MESSAGE_KEY,
    ):
        if key in connection_config:
            connection_config.pop(key, None)
    connection.connection_config = json.dumps(
        connection_config,
        sort_keys=True,
    )
    db.commit()
    queue_connector_initial_import(None, connection.id)
    return True


def serialize_sync_payload(payload: DataSourceConnectionSync) -> str:
    return json.dumps(
        payload.model_dump(mode="json"),
        sort_keys=True,
    )


def get_configured_connector_resource_types(connection) -> list[str]:
    """Return configured object types that can be split into child jobs."""
    source_type = normalize_dataset_source_type(connection.source_type)
    normalizers = {
        "quickbooks": normalize_quickbooks_resource_types,
        "hubspot": normalize_hubspot_resource_types,
        "freshbooks": normalize_freshbooks_resource_types,
        "sage": normalize_sage_resource_types,
        "zoho_books": normalize_zoho_books_resource_types,
        "xero": normalize_xero_resource_types,
        "salesforce": normalize_salesforce_resource_types,
        "lightspeed_x": normalize_lightspeed_x_resource_types,
        "lightspeed_k": normalize_lightspeed_k_resource_types,
        "lightspeed_o": normalize_lightspeed_o_resource_types,
    }
    normalizer = normalizers.get(source_type)
    if not normalizer:
        return []
    try:
        return normalizer(
            parse_source_connection_config(connection.connection_config)
        )
    except ConnectorUnavailable:
        # The connection endpoint will report the configuration problem. A
        # malformed config must not prevent its job record from being created.
        return []


def select_connector_resource_types(
    resource_types: list[str],
    payload: DataSourceConnectionSync,
) -> list[str]:
    """Limit a connector loader to the object assigned to one child job."""
    selected_resource = str(payload.resource_type or "").strip().lower()
    if not selected_resource:
        return resource_types
    if selected_resource not in resource_types:
        raise ConnectorUnavailable(
            "The selected connector object is no longer configured"
        )
    return [selected_resource]


def launch_connector_ingestion_job(
    background_tasks: BackgroundTasks | None,
    job_id: int,
):
    if durable_ingestion_enabled():
        return
    if background_tasks is not None:
        background_tasks.add_task(
            run_connector_ingestion_job,
            job_id,
        )
        return
    threading.Thread(
        target=run_connector_ingestion_job,
        args=(job_id,),
        daemon=True,
    ).start()


def launch_connector_analysis_job(
    background_tasks: BackgroundTasks | None,
    job_id: int,
):
    if durable_ingestion_enabled():
        return
    if background_tasks is not None:
        background_tasks.add_task(
            run_connector_analysis_job,
            job_id,
        )
        return
    threading.Thread(
        target=run_connector_analysis_job,
        args=(job_id,),
        daemon=True,
    ).start()


def enqueue_connector_ingestion_job(
    db,
    connection,
    payload: DataSourceConnectionSync,
    background_tasks: BackgroundTasks | None,
    job_type: str = "connector_sync",
    reject_if_active: bool = True,
    launch: bool = True,
):
    """Persist and enqueue connector work without doing provider I/O inline."""
    lock_workspace_queue(db, connection.workspace_id or connection.user_id)
    lock_connection_for_enqueue(db, connection)
    active_job = get_active_ingestion_job(db, connection.id)
    if active_job:
        if reject_if_active:
            raise HTTPException(
                status_code=409,
                detail=(
                    "A connector ingestion is already running for this "
                    f"connection (job {active_job.id})."
                ),
            )
        return active_job

    ensure_workspace_queue_capacity(db, connection.workspace_id or connection.user_id)

    if job_type not in {
        INITIAL_CONNECTOR_INITIAL_JOB_TYPE, INITIAL_CONNECTOR_BACKFILL_JOB_TYPE,
        RANGE_SYNC_JOB_TYPE,
    }:
        start, end = get_incremental_sync_window(connection, payload)
        start = max(start, connector_retention_cutoff_date())
        end = min(end, date.today())
        if (end - start).days + 1 > MAX_UNCHUNKED_SYNC_DAYS:
            plan = prepare_connector_range_sync(connection, payload, start, end)
            start, end = next_range_sync_chunk(plan)
            payload = payload.model_copy(update={"advanced_date_range": True, "start_date": start, "end_date": end})
            job_type = RANGE_SYNC_JOB_TYPE
        elif payload.advanced_date_range:
            config = parse_schedule_config(connection.connection_config)
            if config.pop(RANGE_SYNC_KEY, None) is not None:
                connection.connection_config = json.dumps(config, sort_keys=True)

    configured_resource_types = []
    if payload.resource_type is None:
        configured_resource_types = get_configured_connector_resource_types(
            connection
        )

    if len(configured_resource_types) <= 1:
        job = DataIngestionJob(
            connection_id=connection.id,
            user_id=connection.user_id,
            workspace_id=connection.workspace_id,
            job_type=job_type,
            status=INGESTION_JOB_QUEUED,
            request_payload=serialize_sync_payload(payload),
        )
        db.add(job)
        db.commit()
        db.refresh(job)
        if launch:
            launch_connector_ingestion_job(background_tasks, job.id)
        return job

    parent = DataIngestionJob(
        connection_id=connection.id,
        user_id=connection.user_id,
        workspace_id=connection.workspace_id,
        job_type=job_type,
        status=INGESTION_JOB_QUEUED,
        request_payload=serialize_sync_payload(payload),
    )
    db.add(parent)
    db.flush()
    for resource_type in configured_resource_types:
        child_payload = payload.model_copy(
            update={"resource_type": resource_type},
        )
        child = DataIngestionJob(
            connection_id=connection.id,
            user_id=connection.user_id,
            workspace_id=connection.workspace_id,
            parent_job_id=parent.id,
            object_type=resource_type,
            job_type="connector_object",
            status=INGESTION_JOB_QUEUED,
            request_payload=serialize_sync_payload(child_payload),
        )
        db.add(child)
    db.commit()
    db.refresh(parent)
    if launch:
        launch_connector_ingestion_job(background_tasks, parent.id)
    return parent


def prepare_connector_range_sync(connection, payload, start, end):
    config = parse_schedule_config(connection.connection_config)
    plan = config.get(RANGE_SYNC_KEY)
    reuse = (
        range_sync_pending(config)
        and plan.get("start_date") == start.isoformat()
        and plan.get("end_date") == end.isoformat()
        and plan.get("resource_type") == payload.resource_type
    )
    if reuse:
        try:
            next_range_sync_chunk(plan)
        except (KeyError, TypeError, ValueError):
            reuse = False
    if not reuse:
        plan = new_range_sync(
            start, end, payload.resource_type,
            connection.last_synced_at.isoformat() if connection.last_synced_at else None,
            utc_now().isoformat(),
        )
    config[RANGE_SYNC_KEY] = plan
    connection.connection_config = json.dumps(config, sort_keys=True)
    return plan


def bound_connector_range_job(db, connection, job, payload):
    """Bound both new range jobs and large requests queued by older versions."""
    if job.job_type in {INITIAL_CONNECTOR_INITIAL_JOB_TYPE, INITIAL_CONNECTOR_BACKFILL_JOB_TYPE}:
        return payload
    if job.job_type != RANGE_SYNC_JOB_TYPE:
        start, end = get_incremental_sync_window(connection, payload)
        start = max(start, connector_retention_cutoff_date())
        end = min(end, date.today())
        if end < start:
            raise ConnectorNoData("No retained dates remain in the selected import range.")
        if (end - start).days + 1 <= MAX_UNCHUNKED_SYNC_DAYS:
            if payload.start_date is not None or payload.end_date is not None:
                return payload.model_copy(update={"start_date": start, "end_date": end})
            return payload
        prepare_connector_range_sync(connection, payload, start, end)
        job.job_type = RANGE_SYNC_JOB_TYPE
    plan = parse_schedule_config(connection.connection_config).get(RANGE_SYNC_KEY)
    if not isinstance(plan, dict):
        raise ConnectorUnavailable("The date-range import checkpoint is missing. Submit the range again.")
    chunk = next_range_sync_chunk(plan)
    if chunk is None:
        raise ConnectorNoData("No retained dates remain in the selected import range.")
    start, end = chunk
    payload = payload.model_copy(update={
        "advanced_date_range": True, "start_date": start, "end_date": end,
        "resource_type": plan.get("resource_type"),
    })
    job.request_payload = serialize_sync_payload(payload)
    for child in db.query(DataIngestionJob).filter_by(parent_job_id=job.id).all():
        child.request_payload = serialize_sync_payload(payload.model_copy(update={"resource_type": child.object_type}))
    db.commit()
    return payload


def restore_connector_range_watermark(connection, *, failed=False):
    config = parse_schedule_config(connection.connection_config)
    plan = config.get(RANGE_SYNC_KEY)
    if not isinstance(plan, dict):
        return
    if failed:
        plan["status"] = "failed"
        connection.connection_config = json.dumps(config, sort_keys=True)
    value = plan.get("completed_watermark" if plan.get("status") == "complete" else "recent_synced_at")
    try:
        connection.last_synced_at = datetime.fromisoformat(value) if value else None
    except (TypeError, ValueError):
        # Unknown coverage must not become a fabricated recent-sync watermark.
        connection.last_synced_at = None


def queue_connector_range_sync(background_tasks, connection_id):
    with SessionLocal() as db:
        connection = db.get(DataSourceConnection, connection_id)
        if not connection:
            return False
        lock_workspace_queue(db, connection.workspace_id or connection.user_id)
        lock_connection_for_enqueue(db, connection)
        db.refresh(connection)
        config = parse_schedule_config(connection.connection_config)
        if not range_sync_pending(config) or get_active_ingestion_job(db, connection.id):
            return False
        plan = config[RANGE_SYNC_KEY]
        try:
            chunk = next_range_sync_chunk(plan)
        except (KeyError, TypeError, ValueError):
            plan["status"] = "failed"
            connection.connection_config = json.dumps(config, sort_keys=True)
            db.commit()
            logger.warning("Invalid connector date-range checkpoint; resubmit the selected range", extra={"connection_id": connection.id})
            return False
        if chunk is None:
            plan["status"] = "complete"
            connection.connection_config = json.dumps(config, sort_keys=True)
            restore_connector_range_watermark(connection)
            db.commit()
            return False
        start, end = chunk
        job = enqueue_connector_ingestion_job(
            db, connection, DataSourceConnectionSync(
                advanced_date_range=True, start_date=start, end_date=end,
                resource_type=plan.get("resource_type"),
            ), None, job_type=RANGE_SYNC_JOB_TYPE, launch=False,
        )
        launch_connector_ingestion_job(background_tasks, job.id)
        return True


def complete_connector_range_chunk(db, connection, payload):
    lock_workspace_queue(db, connection.workspace_id or connection.user_id)
    lock_connection_for_enqueue(db, connection)
    db.refresh(connection)
    config = parse_schedule_config(connection.connection_config)
    plan = config[RANGE_SYNC_KEY]
    if next_range_sync_chunk(plan) is not None:
        plan = advance_range_sync(plan, payload.start_date, payload.end_date)
    else:
        plan = {**plan, "status": "complete"}
    config[RANGE_SYNC_KEY] = plan
    connection.connection_config = json.dumps(config, sort_keys=True)
    restore_connector_range_watermark(connection)
    db.commit()
    if plan["status"] != "complete":
        try:
            queue_connector_range_sync(None, connection.id)
        except WorkspaceIngestionQueueFull:
            logger.info("Date-range import deferred until workspace queue capacity is available", extra={"connection_id": connection.id})


def enqueue_file_ingestion_job(
    db,
    user_id: str,
    workspace_id: str,
    job_type: str,
    payload: dict,
    background_tasks: BackgroundTasks,
) -> int:
    if durable_ingestion_enabled() and not ingestion_worker_ready(db):
        raise HTTPException(503, "File imports are temporarily unavailable. Please try again shortly.")
    ensure_workspace_file_import_capacity(db, workspace_id)
    job = DataIngestionJob(
        connection_id=None,
        user_id=user_id,
        workspace_id=workspace_id,
        job_type=job_type,
        status=INGESTION_JOB_QUEUED,
        request_payload=json.dumps(payload, sort_keys=True),
    )
    db.add(job)
    db.flush()
    job_id = job.id
    db.commit()
    if not durable_ingestion_enabled():
        background_tasks.add_task(run_file_ingestion_job, job_id)
    return job_id


@router.post("/")
async def create_dataset(
    request: Request,
    dataset: DatasetCreate,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db: Session = SessionLocal()

    try:
        dataset_record = Dataset(
            user_id=user_id,
            workspace_id=workspace_id,
            source_type="csv",
            file_name=dataset.file_name,
            file_path="manual_upload",
            row_count=len(dataset.rows),
            column_count=(len(dataset.rows[0]) if dataset.rows else 0),
        )

        db.add(dataset_record)
        db.commit()
        db.refresh(dataset_record)

        return {
            "id": dataset_record.id,
            "user_id": dataset_record.user_id,
            "workspace_id": dataset_record.workspace_id,
            **build_dataset_source_metadata(
                dataset_record
            ),
            "file_name": dataset_record.file_name,
            "rows": dataset_record.row_count,
            "message": "Dataset saved",
        }

    finally:
        db.close()


@router.post("/upload", status_code=202)
def upload_dataset(
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )
    upload_dir = get_dataset_upload_dir()
    os.makedirs(upload_dir, exist_ok=True)
    upload_filename = sanitize_upload_filename(
        file.filename
    )

    file_path = build_dataset_upload_path(
        upload_filename,
    )

    if not get_dataset_file_type(upload_filename):
        raise HTTPException(400, "Unsupported dataset file type.")
    document_json = upload_filename.lower().endswith(".json")
    upload_limit = min(UPLOAD_MAX_BYTES, MAX_JSON_DOCUMENT_BYTES) if document_json else UPLOAD_MAX_BYTES
    size_error = ("JSON documents are limited to 20 MB. For larger files, use CSV, JSON Lines, or Parquet."
                  if document_json else "Uploaded file exceeds the 100 MB import limit.")
    if file.size is not None and file.size > upload_limit:
        raise HTTPException(413, size_error)

    try:
        bytes_written = 0
        with open(file_path, "wb") as buffer:
            while chunk := file.file.read(1024 * 1024):
                bytes_written += len(chunk)
                if bytes_written > upload_limit:
                    raise HTTPException(413, size_error)
                buffer.write(chunk)
    except BaseException:
        remove_dataset_file(file_path)
        raise

    staged_reference = None
    db = None
    try:
        db = SessionLocal()
        storage = get_object_storage()
        if durable_ingestion_enabled() and storage.is_remote:
            # Reject over-quota workspaces before transferring to object storage.
            # Enqueue rechecks after staging under the workspace queue lock.
            ensure_workspace_file_import_capacity(db, workspace_id)
            db.rollback()
            staged_reference = storage.put_file(
                file_path,
                key=f"ingestion/{normalize_analytics_identifier(workspace_id, 'workspace')}/{uuid.uuid4().hex}-{upload_filename}",
            )
        job_id = enqueue_file_ingestion_job(
            db,
            user_id,
            workspace_id,
            "file_upload",
            {
                "file_path": file_path,
                "staged_file_reference": staged_reference,
                "upload_filename": upload_filename,
                "source_config": build_upload_source_config(
                    upload_filename
                ),
            },
            background_tasks,
        )
        if staged_reference:
            remove_dataset_file(file_path)
        return {
            "status": INGESTION_JOB_QUEUED,
            "job_id": job_id,
            "file_name": upload_filename,
        }
    except Exception:
        remove_dataset_file(file_path)
        remove_dataset_file(staged_reference)
        raise
    finally:
        if db is not None:
            db.close()


@router.post("/import-url", status_code=202)
async def import_dataset_from_signed_url(
    request: Request,
    payload: DatasetSignedUrlImport,
    background_tasks: BackgroundTasks,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(request)
    signed_url = str(payload.url).strip()
    parsed_url = validate_signed_file_url(signed_url)
    try:
        encrypted_url = encrypt_token(signed_url)
    except OAuthProviderUnavailable as error:
        raise HTTPException(
            status_code=503,
            detail=str(error),
        ) from error

    db = SessionLocal()
    try:
        job_id = enqueue_file_ingestion_job(
            db,
            user_id,
            workspace_id,
            "signed_url_import",
            {
                "encrypted_url": encrypted_url,
                "file_name": payload.file_name,
                "source_provider": parsed_url.hostname,
            },
            background_tasks,
        )
        return {
            "status": INGESTION_JOB_QUEUED,
            "job_id": job_id,
            "file_name": payload.file_name,
        }
    finally:
        db.close()


@router.get("/ingestion-jobs/{job_id}")
async def get_ingestion_job(
    request: Request,
    job_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    require_workspace_connection_viewer(request)
    db = SessionLocal()
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(
                DataIngestionJob.id == job_id,
                workspace_rows(DataIngestionJob.workspace_id, DataIngestionJob.user_id, user_id, workspace_id),
            )
            .first()
        )
        if not job:
            raise HTTPException(
                status_code=404,
                detail="Ingestion job not found",
            )

        try:
            result = json.loads(job.result_payload or "null")
        except (TypeError, json.JSONDecodeError):
            result = None

        return {
            **build_ingestion_job_response(job),
            "result": result,
        }
    finally:
        db.close()


@router.get("/")
async def get_datasets(
    request: Request,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        datasets = (
            db.query(Dataset)
            .filter(
                filter_datasets_for_workspace(
                    user_id,
                    workspace_id,
                )
            )
            .order_by(
                Dataset.created_at.desc(),
                Dataset.id.desc(),
            )
            .all()
        )
        datasets, removed_derived_references = (
            cleanup_orphaned_derived_datasets(
                db,
                datasets,
            )
        )
        for storage_reference in removed_derived_references:
            remove_dataset_file(storage_reference)
        datasets = filter_canonical_connector_datasets(
            db,
            datasets,
            user_id,
            workspace_id,
        )

        return build_dataset_list_response(datasets)

    finally:
        db.close()


@router.get("/sources")
async def get_dataset_sources(
    request: Request,
):
    get_user_id(request)

    return {
        "sources": list_dataset_sources(),
    }


@router.get("/analytics/status")
async def get_analytics_status(
    request: Request,
):
    get_user_id(request)

    return build_analytics_engine_status()


@router.get("/join/metadata")
def get_dataset_join_metadata(
    request: Request,
    dataset_ids: list[int] = Query(...),
    include_dimensions: bool = False,
):
    if len(dataset_ids) < 1 or len(dataset_ids) > 5:
        raise HTTPException(
            status_code=400,
            detail="Select between one and five datasets to inspect",
        )

    clean_dataset_ids = list(dict.fromkeys(dataset_ids))
    if len(clean_dataset_ids) != len(dataset_ids):
        raise HTTPException(
            status_code=400,
            detail="Each dataset can only be selected once",
        )

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()

    try:
        metadata = []
        failed_dataset_id = None
        for dataset_id in clean_dataset_ids:
            failed_dataset_id = dataset_id
            dataset, dataframe = _load_owned_dataset_dataframe(
                db,
                dataset_id,
                user_id,
                workspace_id,
                apply_metric_selection=False,
            )
            entry = build_join_dataset_metadata(dataset, dataframe)
            if include_dimensions:
                entry["dimension_columns"] = [
                    item["column"] for item in dimension_columns(dataset, normalize_dataset_details_dataframe(dataframe))
                ]
            metadata.append(entry)

        return {"datasets": metadata}
    except HTTPException:
        raise
    except Exception as error:
        logger.exception(
            (
                "Dataset join metadata failed: "
                f"dataset_ids={clean_dataset_ids}; "
                f"failed_dataset_id={failed_dataset_id}; "
                f"error_type={type(error).__name__}; "
                f"reason={str(error)[:500]}"
            ),
            extra={
                "dataset_ids": clean_dataset_ids,
                "failed_dataset_id": failed_dataset_id,
                "error_type": type(error).__name__,
                "reason": str(error)[:500],
            },
        )
        raise HTTPException(
            status_code=503,
            detail="Dataset metadata is temporarily unavailable. Try again shortly.",
        ) from error
    finally:
        db.close()


@router.post("/multi-metric-analysis")
async def analyze_multiple_dataset_metrics(
    request: Request,
    payload: DatasetMultiMetricAnalysisRequest,
):
    """Analyze selected metrics without joining source tables."""
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    selected_dataset_ids = list(dict.fromkeys(
        item.dataset_id
        for item in payload.metrics
    ))
    db = SessionLocal()

    try:
        dataset_frames = []
        for dataset_id in selected_dataset_ids:
            dataset, dataframe = load_dataframe(
                db,
                dataset_id,
            )
            verify_dataset_owner(
                dataset,
                user_id,
                workspace_id,
            )
            dataset_frames.append((dataset, dataframe))

        definition = payload.model_dump()
        result = await asyncio.to_thread(
            build_multi_metric_analysis,
            dataset_frames,
            definition,
        )
        learning_context = build_workspace_decision_learning_context(
            db,
            user_id,
            workspace_id,
            learning_scope="workspace",
        )
        result["ai_analysis"] = await asyncio.to_thread(
            generate_multi_metric_ai_analysis,
            result,
            learning_context,
            workspace_id,
            user_id,
        )
        return result
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error
    finally:
        db.close()


def _load_entity_matching_frames(
    db,
    dataset_ids: list[int],
    user_id: str,
    workspace_id: str,
):
    frames = []
    for dataset_id in list(dict.fromkeys(dataset_ids)):
        dataset = load_dataset(db, dataset_id)
        verify_dataset_owner(dataset, user_id, workspace_id)
        dataframe = load_dataframe_from_dataset(dataset, apply_metric_selection=False)
        if dataset.source_type == "entity_matching":
            raise ValueError(
                "Unified entity datasets cannot be used as matching inputs"
            )
        frames.append((dataset, dataframe))
    return frames


def _find_entity_matching_dataset(
    db,
    workspace_id: str,
    entity_type: str,
    dataset_ids: list[int],
):
    candidates = (
        db.query(Dataset)
        .filter(
            Dataset.workspace_id == workspace_id,
            Dataset.source_type == "entity_matching",
        )
        .order_by(Dataset.created_at.desc(), Dataset.id.desc())
        .all()
    )
    for dataset in candidates:
        try:
            source_config = json.loads(dataset.source_config or "{}")
        except (TypeError, json.JSONDecodeError):
            source_config = {}
        if (source_config.get("entity_type") == entity_type and source_config.get("entity_history")
                and set(source_config.get("derived_from_dataset_ids", [])) == set(dataset_ids)):
            return dataset
    return None


def _resolve_entity_matching_key_columns(
    dataset_frames,
    entity_type: str,
    key_columns: dict[str, list[str]] | None,
):
    resolved_columns = {}
    for dataset, dataframe in dataset_frames:
        dataset_key = str(dataset.id)
        requested_columns = (
            key_columns[dataset_key]
            if key_columns is not None and dataset_key in key_columns
            else None
        )
        if requested_columns is not None and len(requested_columns) != 1:
            raise ValueError(f"Choose one identity column for {dataset.file_name}")
        selected_columns = infer_entity_columns(
            dataframe,
            entity_type,
            requested_columns,
        )
        if len(selected_columns) != 1:
            raise ValueError(
                f"Choose one valid identity column for {dataset.file_name}"
            )
        resolved_columns[dataset_key] = [
            field["column"]
            for field in selected_columns
        ]

    return resolved_columns


def _resolve_entity_matching_metric_columns(
    dataset_frames,
    metric_columns: dict[str, list[str]] | None,
    key_columns: dict[str, list[str]] | None = None,
):
    resolved_columns = {}
    for dataset, dataframe in dataset_frames:
        dataset_key = str(dataset.id)
        excluded_columns = {
            str(column)
            for column in (key_columns or {}).get(dataset_key, [])
        }
        requested_columns = (
            metric_columns[dataset_key]
            if metric_columns is not None and dataset_key in metric_columns
            else None
        )
        if requested_columns is None:
            selected_columns = [
                str(column)
                for column, _series in get_numeric_columns(dataframe)
                if (
                    not is_identifier_column(column)
                    and str(column) not in excluded_columns
                )
            ]
        else:
            column_lookup = {
                str(column): column
                for column in dataframe.columns
            }
            selected_columns = []
            for requested in requested_columns:
                actual = column_lookup.get(str(requested))
                if actual is None:
                    raise ValueError(
                        f"Metric or column '{requested}' was not found in {dataset.file_name}"
                    )
                actual_name = str(actual)
                if actual_name in excluded_columns:
                    raise ValueError(
                        f"Identity column '{requested}' cannot also be selected as a metric for {dataset.file_name}"
                    )
                if actual_name not in selected_columns:
                    selected_columns.append(actual_name)
        resolved_columns[dataset_key] = selected_columns

    return resolved_columns


def _entity_metric_total_requests(payload):
    if payload.entity_type == "product":
        if not payload.metric_totals:
            raise ValueError("Add a combined sales measure before matching products.")
        sources = {str(dataset_id) for dataset_id in payload.dataset_ids}
        if any(set(mapping.columns) != sources for mapping in payload.metric_totals):
            raise ValueError("Choose a sales column from every selected dataset for each combined total.")
    if payload.metric_totals and not payload.confirm_distinct_records:
        raise ValueError("Confirm the columns measure the same thing and the records are not counted twice.")
    return [mapping.model_dump() for mapping in payload.metric_totals]


@router.get(
    "/entity-matching/metadata",
    response_model=EntityMatchingMetadataResponse,
)
def get_entity_matching_metadata(
    request: Request,
    dataset_ids: list[int] = Query(...),
    entity_type: str = Query(...),
):
    if entity_type not in {"customer", "product"}:
        raise HTTPException(
            status_code=400,
            detail="Entity type must be customer or product",
        )

    clean_dataset_ids = list(dict.fromkeys(dataset_ids))
    if len(clean_dataset_ids) < 1 or len(clean_dataset_ids) > 10:
        raise HTTPException(
            status_code=400,
            detail="Select between one and ten datasets to inspect",
        )

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    db = SessionLocal()

    try:
        metadata = []
        for dataset_id in clean_dataset_ids:
            dataset = load_dataset(db, dataset_id)
            verify_dataset_owner(dataset, user_id, workspace_id)
            dataframe = load_dataframe_from_dataset(dataset, apply_metric_selection=False)
            if dataset.source_type == "entity_matching":
                raise HTTPException(
                    status_code=400,
                    detail="Unified entity datasets cannot be used as matching inputs",
                )
            default_fields = infer_entity_columns(
                dataframe,
                entity_type,
            )
            profile = build_metric_selection_profile(dataset, dataframe)
            date_columns = [field["column"] for field in profile["fields"] if field["role"] == "time"]
            default_key_columns = [
                field["column"]
                for field in default_fields
            ]
            available_metric_columns = [
                str(column)
                for column in dataframe.columns
                if str(column) not in default_key_columns
            ]
            default_metric_columns = [
                str(column)
                for column, _series in get_numeric_columns(dataframe)
                if (
                    not is_identifier_column(column)
                    and str(column) not in default_key_columns
                )
            ]
            metadata.append({
                "dataset_id": dataset.id,
                "file_name": str(dataset.file_name),
                "columns": [str(column) for column in dataframe.columns],
                "default_key_columns": default_key_columns,
                "metric_columns": available_metric_columns,
                "default_metric_columns": default_metric_columns,
                "date_columns": date_columns,
                "default_date_column": next(iter(date_columns), None),
                "date_ranges": entity_date_ranges(dataframe, date_columns),
            })

        return {
            "entity_type": entity_type,
            "datasets": metadata,
        }
    finally:
        db.close()


@router.post(
    "/entity-matching/preview",
    response_model=EntityMatchingPreviewResponse,
)
def preview_entity_matching(
    request: Request,
    payload: EntityMatchingRequest,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    if len(set(payload.dataset_ids)) != len(payload.dataset_ids):
        raise HTTPException(
            status_code=400,
            detail="Each dataset can only be selected once",
        )

    db = SessionLocal()
    try:
        metric_totals = _entity_metric_total_requests(payload)
        frames = _load_entity_matching_frames(
            db,
            payload.dataset_ids,
            user_id,
            workspace_id,
        )
        resolved_key_columns = _resolve_entity_matching_key_columns(
            frames,
            payload.entity_type,
            payload.key_columns,
        )
        resolved_metric_columns = _resolve_entity_matching_metric_columns(
            frames,
            payload.metric_columns,
            resolved_key_columns,
        )
        if metric_totals:
            validate_linked_metric_totals(frames, resolved_metric_columns, metric_totals)
        row_positions, _, _ = select_entity_date_rows(frames, payload.date_columns, payload.start_date, payload.end_date)
        return {**build_entity_resolution(
            frames,
            payload.entity_type,
            resolved_key_columns,
            row_positions=row_positions,
        ), "metric_totals_validated": bool(metric_totals)}
    except ValueError as error:
        raise HTTPException(status_code=400, detail=str(error)) from error
    finally:
        db.close()


@router.post(
    "/entity-matching/run",
    response_model=EntityMatchingRunResponse | EntityMatchingReviewResponse,
)
def run_entity_matching(
    request: Request,
    payload: EntityMatchingRequest,
):
    return _write_entity_matching_dataset(request, payload)


@router.put("/{dataset_id}/entity-matching", response_model=EntityMatchingRunResponse | EntityMatchingReviewResponse)
def update_entity_matching_dataset(request: Request, dataset_id: int, payload: EntityMatchingRequest):
    return _write_entity_matching_dataset(request, payload, dataset_id=dataset_id)


def _write_entity_matching_dataset(request: Request, payload: EntityMatchingRequest, *, dataset_id: int | None = None):
    require_workspace_data_manager(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    if len(set(payload.dataset_ids)) != len(payload.dataset_ids):
        raise HTTPException(
            status_code=400,
            detail="Each dataset can only be selected once",
        )

    db = SessionLocal()
    new_stored_reference = None
    committed = False
    try:
        lock_workspace_queue(db, workspace_id, wait=False)
        existing_unified_dataset = (
            load_dataset(db, dataset_id) if dataset_id is not None else
            _find_entity_matching_dataset(db, workspace_id, payload.entity_type, payload.dataset_ids)
            if payload.replace_existing else None
        )
        if existing_unified_dataset is not None:
            verify_dataset_owner(existing_unified_dataset, user_id, workspace_id)
            if existing_unified_dataset.source_type != "entity_matching" or not parse_dataset_source_config(existing_unified_dataset).get("entity_history"):
                raise HTTPException(422, "Choose a saved linked dataset to edit.")
        metric_totals = _entity_metric_total_requests(payload)
        frames = _load_entity_matching_frames(
            db,
            payload.dataset_ids,
            user_id,
            workspace_id,
        )
        if existing_unified_dataset is not None:
            _check_derived_dataset_lineage(db, (dataset for dataset, _ in frames),
                                           existing_unified_dataset.id, user_id, workspace_id, operation="match")
        resolved_key_columns = _resolve_entity_matching_key_columns(
            frames,
            payload.entity_type,
            payload.key_columns,
        )
        resolved_metric_columns = _resolve_entity_matching_metric_columns(
            frames,
            payload.metric_columns,
            resolved_key_columns,
        )
        row_positions, date_columns, date_warnings = select_entity_date_rows(
            frames, payload.date_columns, payload.start_date, payload.end_date,
        )
        result = build_entity_resolution(
            frames,
            payload.entity_type,
            resolved_key_columns,
            payload.approved_match_keys,
            row_positions=row_positions,
        )
        if payload.review_uncertain_matches:
            reviewed = set(payload.reviewed_match_keys) | set(payload.approved_match_keys)
            # Only pause for groups that can be reviewed. Recompute on the next
            # save so changed source records cannot reuse a stale approval.
            if any(group["match_count"] <= len(group["sources"]) and group["review_key"] not in reviewed
                   for group in result["review_groups"]):
                if metric_totals:
                    validate_linked_metric_totals(frames, resolved_metric_columns, metric_totals)
                return {"review_required": True, "review_groups": result["review_groups"],
                        "review_group_count": result["review_group_count"]}
        previous_unified_reference = (
            get_dataset_storage_reference(existing_unified_dataset)
            if existing_unified_dataset
            else None
        )

        db.query(EntityIdentity).filter(
            EntityIdentity.workspace_id == workspace_id,
            EntityIdentity.entity_type == payload.entity_type,
            EntityIdentity.dataset_id.in_(payload.dataset_ids),
        ).delete(synchronize_session=False)
        existing_entities = {entity.canonical_key: entity for entity in db.query(CanonicalEntity).filter(
            CanonicalEntity.workspace_id == workspace_id,
            CanonicalEntity.entity_type == payload.entity_type,
        ).all()}

        confidence_breakdown = {"high": 0, "medium": 0, "review": 0}
        response_entities = []
        canonical_entity_ids = {}
        for position, entity in enumerate(result["entities"], start=1):
            canonical = existing_entities.get(entity["canonical_key"]) or CanonicalEntity(
                workspace_id=workspace_id,
                user_id=user_id,
                entity_type=payload.entity_type,
                canonical_key=entity["canonical_key"],
                display_name=entity["display_name"],
                attributes=json.dumps({"keys": entity["keys"]}),
                source_count=entity["source_count"],
                match_count=entity["match_count"],
                confidence=entity["confidence"],
                created_at=utc_now(),
                updated_at=utc_now(),
            )
            db.add(canonical)
            canonical.source_count = entity["source_count"]
            canonical.match_count = entity["match_count"]
            canonical.confidence = entity["confidence"]
            canonical.updated_at = utc_now()
            existing_entities[entity["canonical_key"]] = canonical
            if position % 500 == 0:
                db.flush()

        # Resolve generated IDs in bounded batches before storing identities.
        db.flush()
        pending_identities = 0
        for entity in result["entities"]:
            canonical = existing_entities[entity["canonical_key"]]
            canonical_entity_ids[entity["canonical_key"]] = canonical.id
            confidence_breakdown[confidence_bucket(entity["confidence"])] += 1

            source_rows = []
            for record in entity["records"]:
                primary = record["primary"]
                db.add(EntityIdentity(
                    canonical_entity_id=canonical.id,
                    workspace_id=workspace_id,
                    user_id=user_id,
                    entity_type=payload.entity_type,
                    dataset_id=record["dataset_id"],
                    source_type=record["source_type"],
                    source_row_key=record["source_row_key"],
                    source_field=primary["column"],
                    source_value=primary["value"],
                    match_method=primary["kind"],
                    confidence=entity["confidence"],
                    reviewed=entity.get("confirmed", False),
                    created_at=utc_now(),
                ))
                pending_identities += 1
                if pending_identities == 1000:
                    db.flush()
                    pending_identities = 0
                source_rows.append({
                    "dataset_id": record["dataset_id"],
                    "file_name": record["file_name"],
                    "row": record["row_number"],
                    "field": primary["column"],
                    "value": primary["value"],
                    "method": primary["kind"],
                })

            response_entities.append({
                "id": canonical.id,
                "canonical_key": canonical.canonical_key,
                "display_name": canonical.display_name,
                "confidence": entity["confidence"],
                "source_count": entity["source_count"],
                "match_count": entity["match_count"],
                "confirmed": entity.get("confirmed", False),
                "sources": source_rows[:10],
            })

        unified_dataframe, history_contract, warnings = build_linked_entity_history(
            frames,
            result,
            canonical_entity_ids,
            resolved_metric_columns,
            date_columns,
            metric_totals=metric_totals,
            row_positions=row_positions,
        )
        warnings.extend(date_warnings)
        summary = summarize_linked_entities(unified_dataframe) if payload.include_summary else []
        mapped_metrics = {column for total in history_contract.get("metric_totals", []) for column in total["columns"].values()}
        if set(history_contract["policy"]["selected"]) - mapped_metrics:
            warnings.append("Only measures assigned to a combined total are included in the saved dataset.")
        unified_dataframe, history_contract = compact_linked_entity_history(
            unified_dataframe, history_contract, resolved_key_columns, payload.entity_type,
        )
        entity_totals = linked_entity_totals(unified_dataframe, history_contract.get("metric_totals"))
        column_count = len(history_contract["public_columns"])
        (
            stored_file_path,
            storage_provider,
            new_stored_reference,
        ) = persist_entity_matching_dataframe(
            unified_dataframe,
            workspace_id,
            payload.entity_type,
        )
        default_name = f"linked-{payload.entity_type}s-{'-'.join(str(value) for value in sorted(payload.dataset_ids))}.parquet"
        linked_file_name = payload.dataset_name or (existing_unified_dataset.file_name if existing_unified_dataset else default_name)
        if not linked_file_name.lower().endswith(".parquet"):
            linked_file_name += ".parquet"
        definition = payload.model_dump(mode="json", exclude={"review_uncertain_matches", "reviewed_match_keys"})
        definition.update(dataset_name=linked_file_name, key_columns=resolved_key_columns,
                          metric_columns=resolved_metric_columns, date_columns=history_contract["date_columns"])
        # Store the original column pairs, not the shared output column names.
        # This also preserves approved review keys for a new preview on edit.
        config = {
            "entity_type": payload.entity_type,
            "ingestion_mode": "entity_matching",
            "stored_file_format": "parquet",
            "entity_matching_definition": definition,
            "derived_from_dataset_ids": payload.dataset_ids,
            "key_columns": resolved_key_columns,
            "metric_columns": resolved_metric_columns,
            "date_columns": history_contract["date_columns"],
            "entity_history": history_contract,
            "selected_metric_columns": history_contract["policy"]["selected"],
            "canonical_entity_count": len(response_entities),
            "matched_row_count": result["matched_row_count"],
            "unmatched_row_count": result["unmatched_row_count"],
            "match_confidence": confidence_breakdown,
            "matching_warnings": warnings,
            "generated_at": utc_now().isoformat(),
        }
        if existing_unified_dataset:
            previous_config = parse_dataset_source_config(existing_unified_dataset)
            previous_metrics = get_dataset_selected_metric_columns(existing_unified_dataset)
            previous_available = set(previous_config["entity_history"]["policy"]["selected"])
            if previous_metrics is not None:
                # Newly added totals default to selected; retain the user's
                # choices for totals that are still present after the edit.
                config[DATASET_SELECTED_METRICS_KEY] = [
                    column for column in history_contract["policy"]["selected"]
                    if column not in previous_available or column in previous_metrics
                ]
            if DATASET_METRIC_OBJECTIVE_KEY in previous_config:
                config[DATASET_METRIC_OBJECTIVE_KEY] = previous_config[DATASET_METRIC_OBJECTIVE_KEY]
            db.query(DatasetAnalysis).filter_by(dataset_id=existing_unified_dataset.id).delete(synchronize_session=False)
        unified_source_config = json.dumps(config, sort_keys=True)
        if existing_unified_dataset:
            unified_dataset = existing_unified_dataset
            unified_dataset.file_name = linked_file_name
            unified_dataset.file_path = stored_file_path
            unified_dataset.storage_provider = storage_provider
            unified_dataset.source_config = unified_source_config
            unified_dataset.row_count = len(unified_dataframe)
            unified_dataset.column_count = column_count
        else:
            unified_dataset = Dataset(
                user_id=user_id,
                workspace_id=workspace_id,
                source_type="entity_matching",
                source_config=unified_source_config,
                file_name=linked_file_name,
                file_path=stored_file_path,
                storage_provider=storage_provider,
                row_count=len(unified_dataframe),
                column_count=column_count,
            )
            db.add(unified_dataset)
        db.flush()
        response = {
            "entity_type": payload.entity_type,
            "dataset_count": len(frames),
            "source_row_count": len(unified_dataframe),
            "matched_row_count": result["matched_row_count"],
            "unmatched_row_count": result["unmatched_row_count"],
            "canonical_entity_count": len(response_entities),
            "confidence_breakdown": confidence_breakdown,
            "entities": response_entities[:100],
            "unified_dataset_id": unified_dataset.id,
            "unified_dataset_name": unified_dataset.file_name,
            "unified_dataset_row_count": unified_dataset.row_count,
            "summary": summary,
            "entity_totals": entity_totals,
            "warnings": warnings,
        }
        db.commit()
        committed = True
        if previous_unified_reference and previous_unified_reference != new_stored_reference:
            try:
                remove_dataset_file(previous_unified_reference)
            except Exception:
                logger.warning(
                    "Unable to remove replaced unified entity dataset",
                    extra={"dataset_id": response["unified_dataset_id"]},
                    exc_info=True,
                )
        return response
    except ValueError as error:
        if not committed:
            db.rollback()
            if new_stored_reference:
                remove_dataset_file(new_stored_reference)
        raise HTTPException(status_code=400, detail=str(error)) from error
    except Exception:
        if not committed:
            db.rollback()
            if new_stored_reference:
                remove_dataset_file(new_stored_reference)
        raise
    finally:
        db.close()


@router.get("/entities")
async def get_canonical_entities(
    request: Request,
    entity_type: Literal["customer", "product"] | None = Query(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    db = SessionLocal()
    try:
        query = db.query(CanonicalEntity).filter(
            CanonicalEntity.workspace_id == workspace_id,
        )
        if entity_type:
            query = query.filter(CanonicalEntity.entity_type == entity_type)
        entities = query.order_by(
            CanonicalEntity.updated_at.desc(),
            CanonicalEntity.id.desc(),
        ).limit(500).all()
        return [
            {
                "id": entity.id,
                "entity_type": entity.entity_type,
                "canonical_key": entity.canonical_key,
                "display_name": entity.display_name,
                "source_count": entity.source_count,
                "match_count": entity.match_count,
                "confidence": entity.confidence,
                "updated_at": entity.updated_at,
            }
            for entity in entities
        ]
    finally:
        db.close()


@router.get("/join/cache")
def get_dataset_join_cache(
    request: Request,
    dataset_id: int = Query(..., ge=1),
    dashboard: str | None = Query(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    dashboard_key = clean_dashboard_share_key(dashboard)
    db = SessionLocal()
    new_derived_reference = None
    new_derived_committed = False

    try:
        cache = (
            db.query(DatasetJoinCache)
            .filter(
                DatasetJoinCache.user_id == user_id,
                DatasetJoinCache.workspace_id == workspace_id,
                DatasetJoinCache.dashboard_key == dashboard_key,
            )
            .first()
        )
        if not cache:
            return None

        definition = json.loads(cache.definition)
        selections = definition.get("selections", [])
        cached_dataset_ids = {
            int(dataset_id)
            for dataset_id in json.loads(cache.dataset_ids)
        }
        try:
            cached_result = json.loads(cache.result or "{}")
        except (TypeError, ValueError, json.JSONDecodeError):
            cached_result = {}
        if not isinstance(cached_result, dict):
            cached_result = {}
        cached_derived_id = get_joined_dataset_id_from_result(cached_result)
        if dataset_id not in cached_dataset_ids and dataset_id != cached_derived_id:
            return None

        source_datasets = []
        for selection in selections:
            dataset = load_dataset(
                db,
                int(selection["dataset_id"]),
            )
            verify_dataset_owner(
                dataset,
                user_id,
                workspace_id,
            )
            source_datasets.append(dataset)

        source_fingerprint = build_dataset_source_fingerprint(
            source_datasets
        )
        existing_derived_dataset = None
        if cached_derived_id:
            existing_derived_dataset = (
                db.query(Dataset)
                .filter(
                    Dataset.id == cached_derived_id,
                    Dataset.workspace_id == workspace_id,
                    Dataset.source_type == "joined",
                )
                .first()
            )

        # A deleted derived dataset must not be recreated from a stale join
        # cache. Deleting the dataset is an explicit request to release the
        # persisted joined view; remove this dashboard's stale reference.
        if cached_derived_id and (existing_derived_dataset is None or parse_dataset_source_config(existing_derived_dataset).get("standalone_join")):
            db.delete(cache)
            db.commit()
            return None

        source_changed = (
            source_fingerprint != cache.source_fingerprint
            or cached_result.get("join_version") != JOIN_RESULT_VERSION
        )
        if source_changed or not existing_derived_dataset:
            try:
                require_workspace_data_manager(request)
            except HTTPException as error:
                if error.status_code == 403:
                    # Read-only users can chart the stored dataset but must not
                    # rematerialize a legacy dashboard join during a read.
                    return None
                raise
            lock_workspace_queue(db, workspace_id, wait=False)
            # Editing a legacy join may have detached this cache while the
            # source fingerprints were being checked.
            if not db.query(DatasetJoinCache).filter(
                DatasetJoinCache.user_id == user_id,
                DatasetJoinCache.workspace_id == workspace_id,
                DatasetJoinCache.dashboard_key == dashboard_key,
            ).first():
                return None
        if source_changed:
            dataset_frames = []
            for dataset in source_datasets:
                dataframe = load_dataframe_from_dataset(dataset)
                dataset_frames.append((
                    dataset,
                    dataframe,
                    build_join_dataset_metadata(dataset, dataframe),
                ))
            result = build_joined_dataset(
                dataset_frames,
                selections,
                definition.get("start_date"),
                definition.get("period_filter", "all"),
                definition.get("join_period", "monthly"),
                definition.get("aggregation_type", "sum"),
                end_date=definition.get("end_date"),
                join_type=definition.get("join_type", "inner"),
            )
        else:
            result = cached_result

        if source_changed or not existing_derived_dataset:
            (
                result,
                new_derived_reference,
                replaced_derived_reference,
            ) = materialize_joined_dataset_record(
                db,
                result,
                user_id,
                workspace_id,
                dashboard_key,
                definition,
                cached_result,
            )
            cache.result = json.dumps(
                result,
                default=str,
                sort_keys=True,
            )
            cache.source_fingerprint = source_fingerprint
            cache.dataset_ids = build_join_cache_dataset_ids_json(
                result["dataset_ids"]
            )
            db.commit()
            new_derived_committed = True
            if replaced_derived_reference:
                try:
                    remove_dataset_file(
                        replaced_derived_reference
                    )
                except Exception:
                    logger.warning(
                        "Unable to remove replaced joined dataset file",
                        exc_info=True,
                    )
            return result

        return cached_result
    except (KeyError, TypeError, ValueError, json.JSONDecodeError):
        db.rollback()
        return None
    finally:
        if new_derived_reference and not new_derived_committed:
            remove_dataset_file(new_derived_reference)
        db.close()


@router.delete("/join/cache")
def delete_dataset_join_cache(
    request: Request,
    dataset_id: int = Query(..., ge=1),
    dashboard: str | None = Query(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(request)
    dashboard_key = clean_dashboard_share_key(dashboard)
    db = SessionLocal()
    deleted = False
    derived_dataset_id = None

    try:
        lock_workspace_queue(db, workspace_id, wait=False)
        cache = (
            db.query(DatasetJoinCache)
            .filter(
                DatasetJoinCache.user_id == user_id,
                DatasetJoinCache.workspace_id == workspace_id,
                DatasetJoinCache.dashboard_key == dashboard_key,
            )
            .first()
        )
        if cache:
            try:
                cached_dataset_ids = {
                    int(cached_id)
                    for cached_id in json.loads(cache.dataset_ids)
                }
            except (TypeError, ValueError, json.JSONDecodeError):
                cached_dataset_ids = set()

            try:
                cached_result = json.loads(cache.result or "{}")
            except (TypeError, ValueError, json.JSONDecodeError):
                cached_result = {}

            derived_dataset_id = get_joined_dataset_id_from_result(
                cached_result
            )
            if (
                dataset_id in cached_dataset_ids
                or dataset_id == derived_dataset_id
            ):
                derived_references = []
                cache_removed_by_dataset = False
                if derived_dataset_id:
                    derived_dataset = (
                        db.query(Dataset)
                        .filter(
                            Dataset.id == derived_dataset_id,
                            Dataset.workspace_id == workspace_id,
                            Dataset.source_type == "joined",
                        )
                        .first()
                    )
                    if derived_dataset and not parse_dataset_source_config(derived_dataset).get("standalone_join"):
                        ensure_workspace_jobs_idle(db, [workspace_id], include_queued=True)
                        derived_references.append(get_dataset_storage_reference(derived_dataset))
                        cleanup_deleted_dataset_preferences(db, derived_dataset)
                        derived_references.extend(cleanup_deleted_dataset_join_caches(db, derived_dataset))
                        cache_removed_by_dataset = True
                        cleanup_deleted_dataset_relationships(db, derived_dataset)
                        db.query(DatasetAnalysis).filter(DatasetAnalysis.dataset_id == derived_dataset.id).delete(synchronize_session=False)
                        db.delete(derived_dataset)

                if not cache_removed_by_dataset:
                    db.delete(cache)
                db.commit()
                deleted = True
                for reference in derived_references:
                    remove_dataset_file(reference)

        return {"deleted": deleted, "deleted_dataset_id": derived_dataset_id if deleted else None}
    finally:
        db.close()


@router.post("/join")
async def join_datasets(
    request: Request,
    payload: DatasetJoinRequest,
):
    if payload.dashboard_key:
        require_workspace_data_manager(request)
    return await _join_datasets(request, payload)


@router.post("/join/save")
async def save_joined_dataset(request: Request, payload: DatasetJoinRequest):
    require_workspace_data_manager(request)
    return await _join_datasets(request, payload.model_copy(update={"dashboard_key": None}),
                                standalone=True)


@router.put("/{dataset_id}/join")
async def update_joined_dataset(request: Request, dataset_id: int, payload: DatasetJoinRequest):
    require_workspace_data_manager(request)
    return await _join_datasets(request, payload.model_copy(update={"dashboard_key": None}),
                                standalone=True, edit_id=dataset_id)


@router.post("/merge")
def save_merged_dataset(request: Request, payload: DatasetMergeRequest):
    return _write_merged_dataset(request, payload)


@router.put("/{dataset_id}/merge")
def update_merged_dataset(request: Request, dataset_id: int, payload: DatasetMergeRequest):
    return _write_merged_dataset(request, payload, dataset_id=dataset_id)


def _check_derived_dataset_lineage(db, sources, target_id, user_id, workspace_id, *, operation):
    # Replacing a result must not make it depend on itself through another dataset.
    seen = {source.id for source in sources}
    pending = seen.copy()
    while pending:
        if target_id in pending:
            raise ValueError(f"A {operation} cannot use itself or a dataset derived from it as a source.")
        parents = set()
        for source_id in pending:
            source = db.get(Dataset, source_id)
            if source is not None:
                verify_dataset_owner(source, user_id, workspace_id)
                parents.update(get_derived_dataset_source_ids(source))
        pending = parents - seen
        seen.update(pending)


def _write_merged_dataset(request: Request, payload: DatasetMergeRequest, *, dataset_id: int | None = None):
    require_workspace_data_manager(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    stored_reference = None
    committed = False
    with SessionLocal() as db:
        try:
            # Keep the sources and target available until the new file is committed.
            lock_workspace_queue(db, workspace_id, wait=False)
            existing = load_dataset(db, dataset_id) if dataset_id is not None else None
            if existing is not None:
                verify_dataset_owner(existing, user_id, workspace_id)
                if existing.source_type != "merged":
                    raise HTTPException(422, "Choose a merged dataset to edit.")
            left = load_dataset(db, payload.left.dataset_id)
            right = load_dataset(db, payload.right.dataset_id)
            for source in (left, right):
                verify_dataset_owner(source, user_id, workspace_id)
            if existing is not None:
                _check_derived_dataset_lineage(db, (left, right), existing.id, user_id, workspace_id, operation="merge")
            check_table_shape(left.row_count + right.row_count, len(payload.columns) + 2)

            left_name, right_name = map(connector_dataset_display_name, (left, right))

            def merge_columns(dataset, date_column, pair_columns):
                frame = load_dataframe_from_dataset(dataset, apply_metric_selection=False)
                mapped_columns = {column for column, pair in zip(pair_columns, payload.columns) if pair.value_mappings}
                if mapped_columns and not mapped_columns <= {
                    item["column"] for item in dimension_columns(dataset, normalize_dataset_details_dataframe(frame))
                }:
                    raise ValueError("Value mapping requires a dimension column in both datasets.")
                # Release unpaired columns before reading the second source.
                # Preserve duplicate headers for the merge validator to reject.
                return frame.loc[:, frame.columns.isin([date_column, *pair_columns])]

            dataframe, missing_dates = build_merged_dataset(
                merge_columns(left, payload.left.date_column, [pair.left_column for pair in payload.columns]),
                merge_columns(right, payload.right.date_column, [pair.right_column for pair in payload.columns]),
                left_name, right_name, payload,
            )
            stems = "-".join(normalize_analytics_identifier(Path(name).stem, "dataset")
                             for name in (left_name, right_name))
            storage_name = f"merged-{stems[:140]}-{uuid.uuid4().hex[:8]}.parquet"
            file_name = payload.dataset_name or (existing.file_name if existing is not None else storage_name)
            if not file_name.lower().endswith(".parquet"):
                file_name += ".parquet"
            # The user-facing name is independent of the unique Parquet object.
            stored_path, provider, stored_reference = persist_joined_dataset_dataframe(
                dataframe, workspace_id, storage_name, kind="merged",
            )
            config = parse_dataset_source_config(existing) if existing is not None else {}
            definition = payload.model_dump(mode="json")
            saved_definition = config.get("merge_definition")
            if not payload.dataset_name and isinstance(saved_definition, dict):
                definition["dataset_name"] = saved_definition.get("dataset_name")
            config.update(
                stored_file_format="parquet", derived_from_dataset_ids=[left.id, right.id],
                merge_definition=definition, merge_missing_date_rows=missing_dates,
            )
            replaced_reference = None
            if existing is not None:
                dataset = existing
                replaced_reference = get_dataset_storage_reference(existing)
                selected = get_dataset_selected_metric_columns(existing)
                if selected is not None:
                    config[DATASET_SELECTED_METRICS_KEY] = [column for column in selected if column in dataframe.columns]
                decisions = config.get(DATASET_METRIC_DECISIONS_KEY)
                if isinstance(decisions, dict):
                    config[DATASET_METRIC_DECISIONS_KEY] = {column: role for column, role in decisions.items() if column in dataframe.columns}
                db.query(DatasetAnalysis).filter_by(dataset_id=existing.id).delete(synchronize_session=False)
            else:
                dataset = Dataset(user_id=user_id, workspace_id=workspace_id, source_type="merged")
                db.add(dataset)
            dataset.file_name = file_name
            dataset.file_path = stored_path
            dataset.storage_provider = provider
            dataset.row_count, dataset.column_count = dataframe.shape
            dataset.source_config = json.dumps(config)
            db.flush()
            result = {"id": dataset.id, "file_name": file_name, "row_count": dataset.row_count,
                      "column_count": dataset.column_count, "missing_date_rows": missing_dates}
            db.commit()
            committed = True
            if replaced_reference and replaced_reference != stored_reference:
                remove_dataset_file(replaced_reference)
            return result
        except ValueError as error:
            raise HTTPException(422, detail=str(error)) from error
        except (ObjectStorageUnavailable, OSError) as error:
            logger.warning("Unable to save merged dataset (%s)", type(error).__name__)
            raise HTTPException(503, detail="Dataset storage is temporarily unavailable. Try again shortly.") from error
        finally:
            if not committed:
                db.rollback()
                if stored_reference:
                    remove_dataset_file(stored_reference)


@router.post("/{dataset_id}/join/filtered-copy")
async def create_filtered_join_copy(request: Request, dataset_id: int, payload: FilteredJoinCopyRequest):
    require_workspace_data_manager(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    with SessionLocal() as db:
        dataset = load_dataset(db, dataset_id)
        verify_dataset_owner(dataset, user_id, workspace_id)
        if dataset.source_type != "joined":
            raise HTTPException(422, "Choose a joined dataset.")
        try:
            definition = parse_dataset_source_config(dataset).get("join_definition")
            join = DatasetJoinRequest.model_validate(definition)
            join = join.model_copy(update={"aggregation": definition.get("join_period", "monthly")})
        except ValueError as error:
            raise HTTPException(422, "The saved join definition is no longer available. Rebuild the join first.") from error
    if not any(source.dataset_id == payload.source_dataset_id for source in join.selections):
        raise HTTPException(422, "Choose one of the original datasets in this join.")
    selections = [
        source.model_copy(update={"dimension_filter": payload.dimension_filter})
        if source.dataset_id == payload.source_dataset_id else source
        for source in join.selections
    ]
    return await _join_datasets(
        request, join.model_copy(update={"selections": selections, "dashboard_key": payload.dashboard_key}),
        preserve_previous=True,
    )


async def _join_datasets(request: Request, payload: DatasetJoinRequest, *, preserve_previous=False, standalone=False, edit_id=None):
    clean_dataset_ids = [
        selection.dataset_id
        for selection in payload.selections
    ]
    if len(set(clean_dataset_ids)) != len(clean_dataset_ids):
        raise HTTPException(
            status_code=400,
            detail="Each dataset can only be selected once",
        )

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()
    new_derived_reference = None
    new_derived_committed = False

    try:
        if standalone or payload.dashboard_key:
            lock_workspace_queue(db, workspace_id, wait=False)
        edit_dataset = load_dataset(db, edit_id) if edit_id is not None else None
        if edit_dataset is not None:
            verify_dataset_owner(edit_dataset, user_id, workspace_id)
            if edit_dataset.source_type != "joined" or not parse_dataset_source_config(edit_dataset).get("join_definition"):
                raise HTTPException(422, "Choose a saved joined dataset to edit.")
        dataset_frames = []
        for selection in payload.selections:
            if standalone:
                source = load_dataset(db, selection.dataset_id)
                verify_dataset_owner(source, user_id, workspace_id)
                if source.source_type == "joined":
                    raise HTTPException(422, "Choose the original datasets, not an existing joined dataset.")
            dataset, dataframe = load_dataframe(
                db,
                selection.dataset_id,
                apply_metric_selection=False,
            )
            verify_dataset_owner(
                dataset,
                user_id,
                workspace_id,
            )
            dataset_frames.append(
                (
                    dataset,
                    dataframe,
                    build_join_dataset_metadata(
                        dataset,
                        dataframe,
                    ),
                )
            )
        if edit_dataset is not None:
            _check_derived_dataset_lineage(db, (dataset for dataset, _, _ in dataset_frames),
                                           edit_dataset.id, user_id, workspace_id, operation="join")

        # Legacy dashboard requests sent their chart grouping here, not a
        # join key. Keep them monthly; filtered copies use the saved key.
        matching = payload.aggregation
        if edit_dataset is not None and "aggregation" not in payload.model_fields_set:
            matching = parse_dataset_source_config(edit_dataset)["join_definition"].get("join_period", "monthly")
        if (payload.dashboard_key and not preserve_previous) or matching in {"weekly", "quarterly"}:
            matching = "monthly"
        result = await asyncio.to_thread(
            build_joined_dataset,
            dataset_frames,
            [
                selection.model_dump()
                for selection in payload.selections
            ],
            str(payload.start_date)
            if payload.start_date
            else None,
            payload.period_filter,
            matching,
            payload.aggregation_type,
            end_date=str(payload.end_date) if payload.end_date else None,
            join_type=payload.join_type,
        )

        if payload.dashboard_key or standalone:
            if standalone and not result["rows"]:
                raise ValueError("No shared periods match these selections. Review the date range and source filters.")
            dashboard_key = None if standalone else clean_dashboard_share_key(payload.dashboard_key)
            definition = build_join_definition(
                [
                    selection.model_dump()
                    for selection in payload.selections
                ],
                str(payload.start_date)
                if payload.start_date
                else None,
                payload.period_filter,
                result["period"],
                payload.aggregation_type,
                end_date=str(payload.end_date) if payload.end_date else None,
                join_type=payload.join_type,
            )

            # Freeze the resolved precision for edits, filtered copies and
            # dashboard rebuilds. Old definitions always matched by month.
            definition["join_period"] = result["period"]
            cache = None if standalone else (
                db.query(DatasetJoinCache)
                .filter(
                    DatasetJoinCache.user_id == user_id,
                    DatasetJoinCache.workspace_id == workspace_id,
                    DatasetJoinCache.dashboard_key == dashboard_key,
                )
                .first()
            )
            previous_result = {}
            if cache:
                try:
                    previous_result = json.loads(
                        cache.result or "{}"
                    )
                except (TypeError, ValueError, json.JSONDecodeError):
                    previous_result = {}

            (
                result,
                new_derived_reference,
                replaced_derived_reference,
            ) = materialize_joined_dataset_record(
                db,
                result,
                user_id,
                workspace_id,
                dashboard_key,
                definition,
                {} if preserve_previous else previous_result,
                edit_dataset=edit_dataset,
                dataset_name=payload.dataset_name if standalone else None,
            )

            if edit_dataset is not None:
                # An edited legacy join becomes an independent saved dataset.
                # A dashboard cache must not refresh or delete it afterwards.
                for old_cache in db.query(DatasetJoinCache).filter_by(workspace_id=workspace_id).all():
                    try:
                        old_id = get_joined_dataset_id_from_result(json.loads(old_cache.result or "{}"))
                    except (TypeError, ValueError):
                        continue
                    if old_id == edit_dataset.id:
                        db.delete(old_cache)

            if not standalone:
                if not cache:
                    cache = DatasetJoinCache(
                        user_id=user_id,
                        workspace_id=workspace_id,
                        dashboard_key=dashboard_key,
                        created_at=utc_now(),
                    )
                    db.add(cache)

                cache.dataset_ids = build_join_cache_dataset_ids_json(
                    result["dataset_ids"]
                )
                cache.definition = build_join_cache_definition_json(
                    definition
                )
                cache.result = json.dumps(
                    result,
                    default=str,
                    sort_keys=True,
                )
                cache.source_fingerprint = build_dataset_source_fingerprint([frame[0] for frame in dataset_frames])
                cache.updated_at = utc_now()

            db.commit()
            new_derived_committed = True

            if replaced_derived_reference:
                try:
                    remove_dataset_file(
                        replaced_derived_reference
                    )
                except Exception:
                    logger.warning(
                        "Unable to remove replaced joined dataset file",
                        exc_info=True,
                    )

        return result
    except ValueError as error:
        db.rollback()
        logger.info(
            (
                "Dataset join rejected: "
                f"dataset_ids={clean_dataset_ids}; "
                f"dashboard_key={payload.dashboard_key or 'none'}; "
                f"reason={str(error)[:500]}"
            ),
            extra={
                "dataset_ids": clean_dataset_ids,
                "dashboard_key": payload.dashboard_key,
                "reason": str(error)[:500],
            },
        )
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error
    except HTTPException:
        db.rollback()
        raise
    except (ObjectStorageUnavailable, OSError) as error:
        db.rollback()
        logger.exception(
            "Dataset join storage failed",
            extra={
                "dataset_ids": clean_dataset_ids,
                "dashboard_key": payload.dashboard_key,
                "error_type": type(error).__name__,
            },
        )
        raise HTTPException(
            status_code=503,
            detail=(
                "The joined dataset could not be saved because dataset storage "
                "is temporarily unavailable. Try again shortly."
            ),
        ) from error
    except Exception as error:
        db.rollback()
        logger.exception(
            "Dataset join failed",
            extra={
                "dataset_ids": clean_dataset_ids,
                "dashboard_key": payload.dashboard_key,
                "error_type": type(error).__name__,
                "reason": str(error)[:500],
            },
        )
        raise HTTPException(
            status_code=503,
            detail=(
                "The joined dataset could not be saved. Try again shortly."
            ),
        ) from error
    finally:
        if new_derived_reference and not new_derived_committed:
            remove_dataset_file(new_derived_reference)
        db.close()


def _relationship_workspace_filter(
    user_id: str,
    workspace_id: str | None,
):
    if workspace_id:
        return (
            DatasetRelationship.workspace_id == workspace_id,
        )

    return (
        DatasetRelationship.user_id == user_id,
        DatasetRelationship.workspace_id.is_(None),
    )


def _relationship_definition_from_record(
    relationship: DatasetRelationship,
):
    return relationship_definition_from_record(relationship)


def _load_relationship_frames(
    db,
    relationship_definition: dict,
    user_id: str,
    workspace_id: str | None,
):
    selections = [
        relationship_definition["left"],
        relationship_definition["right"],
    ]
    frames = []
    for selection in selections:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db, int(selection["dataset_id"]), user_id, workspace_id,
            apply_metric_selection=selection.get("dimension_filter") is None,
        )
        frames.append((dataset, dataframe))

    return frames


async def _calculate_dataset_relationship(
    db,
    definition: dict,
    user_id: str,
    workspace_id: str | None,
    relationship_id: int | None = None,
):
    frames = _load_relationship_frames(
        db,
        definition,
        user_id,
        workspace_id,
    )
    return build_dataset_relationship(
        frames,
        definition,
        relationship_id,
    )


@router.post("/relationships/preview")
@router.post("/relationships/preview/filtered")
async def preview_dataset_relationship(
    request: Request,
    payload: DatasetRelationshipRequest,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()

    try:
        return await _calculate_dataset_relationship(
            db,
            payload.model_dump(),
            user_id,
            workspace_id,
        )
    except ValueError as error:
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error
    finally:
        db.close()


@router.get("/relationships")
async def get_dataset_relationships(
    request: Request,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()

    try:
        relationships = (
            db.query(DatasetRelationship)
            .filter(
                *_relationship_workspace_filter(
                    user_id,
                    workspace_id,
                )
            )
            .order_by(
                DatasetRelationship.updated_at.desc(),
                DatasetRelationship.id.desc(),
            )
            .all()
        )
        results = []
        for relationship in relationships:
            try:
                results.append(
                    await _calculate_dataset_relationship(
                        db,
                        _relationship_definition_from_record(
                            relationship
                        ),
                        user_id,
                        workspace_id,
                        relationship.id,
                    )
                )
            except (HTTPException, ValueError, OSError):
                results.append({
                    **relationship_definition_from_record(relationship, include_filters=False),
                    "id": relationship.id,
                    "left_dataset_name": f"Dataset {relationship.left_dataset_id}",
                    "right_dataset_name": f"Dataset {relationship.right_dataset_id}",
                    "period": relationship.period,
                    "aggregation": relationship.aggregation,
                    "method": relationship.method,
                    "lag_mode": getattr(relationship, "lag_mode", None) or "manual",
                    "lag_periods": relationship.lag_periods,
                    "matched_period_count": 0,
                    "correlation": None,
                    "relationship_strength": "unavailable",
                    "direction": "undetermined",
                    "evidence": [],
                    "decision_context": "The source dataset or saved dimension filter is unavailable.",
                    "status": "unavailable",
                })

        return results
    finally:
        db.close()


@router.post("/relationships")
@router.post("/relationships/filtered")
async def create_dataset_relationship(
    request: Request,
    payload: DatasetRelationshipRequest,
):
    require_workspace_analysis_writer(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()

    try:
        definition = payload.model_dump()
        result = await _calculate_dataset_relationship(
            db,
            definition,
            user_id,
            workspace_id,
        )
        relationship = DatasetRelationship(
            user_id=user_id,
            workspace_id=workspace_id,
            name=result["name"],
            left_dataset_id=result["left"]["dataset_id"],
            left_date_column=result["left"]["date_column"],
            left_metric=result["left"]["metric_column"],
            right_dataset_id=result["right"]["dataset_id"],
            right_date_column=result["right"]["date_column"],
            right_metric=result["right"]["metric_column"],
            left_dimension_filter=json.dumps(result["left"]["dimension_filter"]) if result["left"].get("dimension_filter") is not None else None,
            right_dimension_filter=json.dumps(result["right"]["dimension_filter"]) if result["right"].get("dimension_filter") is not None else None,
            period=result["period"],
            aggregation=result["aggregation"],
            method=result["method"],
            minimum_observations=result["minimum_observations"],
            maximum_lag=result["maximum_lag"],
            lag_direction=definition["lag_direction"],
            lag_mode=result["lag_mode"],
            lag_periods=result["lag_periods"],
            created_at=utc_now(),
            updated_at=utc_now(),
        )
        db.add(relationship)
        db.commit()
        db.refresh(relationship)
        result["id"] = relationship.id
        return result
    except ValueError as error:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error
    finally:
        db.close()


@router.patch("/relationships/{relationship_id}/name")
async def rename_dataset_relationship(request: Request, relationship_id: int, payload: ReportName):
    from app.modules.correlation.service import authorize_datasets
    require_workspace_analysis_writer(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    with SessionLocal() as db:
        relationship = db.query(DatasetRelationship).filter(
            DatasetRelationship.id == relationship_id,
            *_relationship_workspace_filter(user_id, workspace_id),
        ).with_for_update().first()
        if relationship is None:
            raise HTTPException(404, "Relationship not found")
        authorize_datasets(db, user_id, workspace_id, [relationship.left_dataset_id, relationship.right_dataset_id])
        relationship.name = payload.name
        db.commit()
        return {"id": relationship.id, "name": relationship.name}


@router.delete("/relationships/{relationship_id}")
async def delete_dataset_relationship(
    request: Request,
    relationship_id: int,
):
    require_workspace_analysis_writer(request)
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    db = SessionLocal()

    try:
        relationship = (
            db.query(DatasetRelationship)
            .filter(
                DatasetRelationship.id == relationship_id,
                *_relationship_workspace_filter(
                    user_id,
                    workspace_id,
                ),
            )
            .first()
        )
        if not relationship:
            raise HTTPException(
                status_code=404,
                detail="Relationship not found",
            )

        alert_preference = (
            db.query(WeeklyReportPreference)
            .filter(
                WeeklyReportPreference.workspace_id == workspace_id,
            )
            .first()
        )
        if alert_preference:
            try:
                relationship_focus = json.loads(
                    alert_preference.relationship_focus or "[]"
                )
            except (TypeError, json.JSONDecodeError):
                relationship_focus = []

            if not isinstance(relationship_focus, list):
                relationship_focus = []

            remaining_relationships = []
            for value in relationship_focus:
                try:
                    focus_id = int(value)
                except (TypeError, ValueError):
                    continue
                if focus_id != relationship_id:
                    remaining_relationships.append(focus_id)

            alert_preference.relationship_focus = json.dumps(
                remaining_relationships,
                sort_keys=True,
            )
            try:
                metric_focus = json.loads(
                    alert_preference.metric_focus or "[]"
                )
            except (TypeError, json.JSONDecodeError):
                metric_focus = []
            if not isinstance(metric_focus, list):
                metric_focus = []

            if not remaining_relationships and not metric_focus:
                alert_preference.enabled = 0

        db.delete(relationship)
        db.commit()
        return {"deleted": True}
    finally:
        db.close()


@router.get("/source-connections")
async def get_source_connections(
    request: Request,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_connection_viewer(
        request,
    )

    db = SessionLocal()

    try:
        connections = (
            db.query(DataSourceConnection)
            .filter(
                filter_source_connections_for_workspace(
                    user_id,
                    workspace_id,
                ),
                ~DataSourceConnection.source_type.in_(
                    REMOVED_FILE_STORAGE_CONNECTORS
                ),
            )
            .order_by(
                DataSourceConnection.created_at.desc(),
                DataSourceConnection.id.desc(),
            )
            .all()
        )
        # A legacy empty placeholder isn't an opt-in. Keep authorized, configured
        # and previously synced connections without requiring customers to re-add them.
        visible_ids = {connection.id for connection in connections if connection_setup_started(connection)}
        for connection in connections:
            if connection.id in visible_ids and recover_orphaned_oauth_initial_import(db, connection):
                db.refresh(connection)
        source_types = {
            connection.source_type
            for connection in connections
        }
        legacy_source_types = {connection.source_type for connection in connections if connection.workspace_id is None}
        dataset_query = db.query(Dataset).filter(
            Dataset.source_type.in_(source_types),
        )
        if workspace_id is None:
            dataset_query = dataset_query.filter(
                Dataset.workspace_id.is_(None),
                Dataset.user_id == user_id,
            )
        elif legacy_source_types:
            dataset_query = dataset_query.filter(or_(
                Dataset.workspace_id == workspace_id,
                and_(Dataset.workspace_id.is_(None), Dataset.user_id == user_id,
                     Dataset.source_type.in_(legacy_source_types)),
            ))
        else:
            dataset_query = dataset_query.filter(Dataset.workspace_id == workspace_id)
        connector_datasets = (
            dataset_query
            .order_by(
                Dataset.created_at.desc(),
                Dataset.id.desc(),
            )
            .all()
            if source_types
            else []
        )
        datasets_by_connection = (
            find_connector_datasets_for_connections(
                connections,
                connector_datasets,
            )
            if connections
            else {}
        )

        visible_ids.update(connection_id for connection_id, datasets in datasets_by_connection.items() if datasets)
        unconfigured_ids = [connection.id for connection in connections if connection.id not in visible_ids]
        if unconfigured_ids:
            visible_ids.update(connection_id for (connection_id,) in db.query(OAuthCredential.connection_id).filter(
                OAuthCredential.connection_id.in_(unconfigured_ids),
            ))
        connections = [connection for connection in connections if connection.id in visible_ids]
        latest_ingestion_jobs, latest_analysis_jobs, ingestion_children = get_latest_connection_jobs(
            db, [connection.id for connection in connections],
        )

        return [
            build_source_connection_response(
                connection,
                datasets=datasets_by_connection.get(
                    connection.id,
                    [],
                ),
                ingestion_job=latest_ingestion_jobs.get(connection.id),
                analysis_job=latest_analysis_jobs.get(connection.id),
                ingestion_children=ingestion_children.get(
                    latest_ingestion_jobs.get(connection.id).id
                    if latest_ingestion_jobs.get(connection.id)
                    else None,
                    [],
                ),
            )
            for connection in connections
        ]

    finally:
        db.close()


@router.post("/source-connections")
async def create_source_connection(
    request: Request,
    payload: DataSourceConnectionCreate,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    source_type = normalize_dataset_source_type(
        payload.source_type
    )

    source = get_dataset_source(
        source_type
    )

    if not source:
        raise HTTPException(
            status_code=400,
            detail="Unknown data source",
        )

    require_source_connection_available(source)

    display_name = sanitize_source_connection_display_name(
        payload.display_name,
        source["label"],
    )
    connection_config = sanitize_source_connection_config(
        source,
        payload.connection_config,
    )
    incoming_config = parse_source_connection_config(connection_config)
    incoming_config[CONNECTOR_ADDED_KEY] = True

    db = SessionLocal()

    try:
        existing_connection = (
            db.query(DataSourceConnection)
            .filter(
                filter_source_connections_for_workspace(
                    user_id,
                    workspace_id,
                ),
                DataSourceConnection.source_type == source_type,
            )
            .first()
        )

        previous_config = parse_source_connection_config(existing_connection.connection_config) if existing_connection else {}
        next_config = {**previous_config, **incoming_config}
        from app.modules.organizations.region import workspace_timezone
        zone = workspace_timezone(db, workspace_id) or payload.sync_timezone
        # Some workspaces have unused draft rows. Only the first activation
        # should take the browser's timezone, never a later reconnect.
        if (
            zone
            and "scheduled" in source.get("sync_modes", [])
            and not next_config.get(SYNC_TIMEZONE_KEY)
            and not (existing_connection and connection_setup_started(existing_connection))
        ):
            enabled, interval, *_ = read_connection_schedule_details(next_config)
            next_config = parse_schedule_config(write_connection_schedule(
                next_config, enabled, interval, timezone_name=zone,
            ))

        if existing_connection:
            if next_config != previous_config:
                existing_connection.connection_config = protect_source_connection_config(source_type, next_config)
                db.commit()
                db.refresh(existing_connection)
            return build_source_connection_response(
                existing_connection,
                datasets=find_connector_datasets(
                    db,
                    existing_connection,
                ),
            )

        connection = DataSourceConnection(
            user_id=user_id,
            workspace_id=workspace_id,
            source_type=source_type,
            display_name=display_name,
            status=build_source_connection_status(
                source_type
            ),
            connection_config=protect_source_connection_config(source_type, next_config),
        )

        db.add(connection)
        db.commit()
        db.refresh(connection)

        return build_source_connection_response(
            connection,
            None,
        )

    finally:
        db.close()


@router.patch("/source-connections/{connection_id}")
async def update_source_connection(
    request: Request,
    connection_id: int,
    payload: DataSourceConnectionUpdate,
    background_tasks: BackgroundTasks = None,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        connection = get_owned_source_connection(
            db,
            connection_id,
            user_id,
            workspace_id,
        )
        source = get_dataset_source(
            connection.source_type
        )
        oauth_account_selection_update = False

        if payload.display_name is not None:
            connection.display_name = sanitize_source_connection_display_name(
                payload.display_name,
            )

        if payload.connection_config is not None:
            existing_config = parse_schedule_config(
                connection.connection_config
            )
            sanitized_config = sanitize_source_connection_config(
                source,
                payload.connection_config,
            )
            next_config = parse_schedule_config(sanitized_config)
            is_partial_config_update = payload.connection_config != {}
            for config_key, config_value in existing_config.items():
                if (
                    str(config_key).startswith("_")
                    and config_key != "_connector_retention_months"
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "salesforce"
                    and config_key == "instance_url"
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "freshbooks"
                    and config_key in {
                        "account_id",
                        "business_id",
                        "business_uuid",
                    }
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "quickbooks"
                    and config_key in {"company_id", "realm_id"}
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "zoho_books"
                    and config_key in {
                        "organization_id",
                        "organization_name",
                        "api_domain",
                        "accounts_server",
                    }
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "xero"
                    and config_key == "tenant_id"
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "hubspot"
                    and config_key == "portal_id"
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "lightspeed_x"
                    and config_key == "domain_prefix"
                    and is_partial_config_update
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "lightspeed_x"
                    and config_key == "resource_types"
                    and is_partial_config_update
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "sage"
                    and config_key in {
                        "business_id",
                        "resource_owner_id",
                        "site_id",
                        "country",
                    }
                    and is_partial_config_update
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
                if (
                    connection.source_type == "sage"
                    and config_key == "resource_types"
                    and is_partial_config_update
                    and config_key not in next_config
                ):
                    next_config[config_key] = config_value
            if (
                connection.source_type == "lightspeed_x"
                and is_partial_config_update
                and "resource_types" not in next_config
            ):
                next_config["resource_types"] = "sales"
            if (
                connection.source_type == "stripe"
                and "api_key" not in next_config
            ):
                next_config.pop(STRIPE_ENCRYPTED_API_KEY_CONFIG, None)
            if (
                connection.source_type == "woocommerce"
                and payload.connection_config == {}
            ):
                next_config.pop(
                    WOOCOMMERCE_ENCRYPTED_CONSUMER_KEY_CONFIG,
                    None,
                )
                next_config.pop(
                    WOOCOMMERCE_ENCRYPTED_CONSUMER_SECRET_CONFIG,
                    None,
                )
            if (
                connection.source_type in DATABASE_CONNECTOR_TYPES
                and payload.connection_config == {}
            ):
                next_config.pop(
                    DATABASE_ENCRYPTED_PASSWORD_CONFIGS[
                        connection.source_type
                    ],
                    None,
                )
            oauth_account_key = source.get("oauth_account_key") if source else None
            oauth_account_selection_update = bool(
                source
                and source.get("connection_type") == "oauth"
                and oauth_account_key
                and oauth_account_key in next_config
                and has_config_value(next_config.get(oauth_account_key))
            )
            if oauth_account_selection_update:
                connection.authorization_error = None
                connection.authorization_error_at = None
                connection.authorization_notification_error = None
                connection.authorization_notification_sent_at = None
                if not get_active_ingestion_job(db, connection.id):
                    initial_status = get_initial_connector_sync_status(
                        connection
                    )
                    if initial_status in {
                        INITIAL_CONNECTOR_SYNC_PENDING,
                        INITIAL_CONNECTOR_SYNC_INITIAL,
                        INITIAL_CONNECTOR_SYNC_BACKFILL,
                        INITIAL_CONNECTOR_SYNC_FAILED,
                    }:
                        next_config.pop(
                            INITIAL_CONNECTOR_SYNC_STATUS_KEY,
                            None,
                        )
                        next_config.pop(
                            "_initial_connector_sync_error",
                            None,
                        )
                        next_config.pop(
                            INITIAL_CONNECTOR_SYNC_MESSAGE_KEY,
                            None,
                        )
            previous_sage_country = normalize_sage_country(
                existing_config.get("country")
            )
            next_sage_country = normalize_sage_country(
                next_config.get("country")
            )
            if (
                connection.source_type == "sage"
                and next_sage_country
                and previous_sage_country != next_sage_country
            ):
                db.query(OAuthCredential).filter(
                    OAuthCredential.connection_id == connection.id,
                    OAuthCredential.source_type == "sage",
                ).delete(synchronize_session=False)
                db.query(OAuthConnectionState).filter(
                    OAuthConnectionState.connection_id == connection.id,
                ).delete(synchronize_session=False)
                for key in (
                    "business_id",
                    "resource_owner_id",
                    "site_id",
                    OAUTH_ACCOUNT_OPTIONS_CONFIG_KEY,
                ):
                    next_config.pop(key, None)
                connection.status = "draft"
                connection.authorization_error = None
                connection.authorization_error_at = None
                connection.authorization_notification_error = None
                connection.authorization_notification_sent_at = None
            connection.connection_config = (
                protect_source_connection_config(
                    connection.source_type,
                    next_config,
                )
            )

        db.commit()
        db.refresh(connection)
        if connection.status == "connected":
            queue_connector_initial_import(
                background_tasks,
                connection.id,
            )
            db.refresh(connection)

        return build_source_connection_response(
            connection,
            datasets=find_connector_datasets(
                db,
                connection,
            ),
        )

    finally:
        db.close()


@router.delete("/source-connections/{connection_id}")
async def delete_source_connection(
    request: Request,
    connection_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        connection = get_owned_source_connection(
            db,
            connection_id,
            user_id,
            workspace_id,
        )

        ensure_workspace_jobs_idle(db, [workspace_id])
        db.query(DataIngestionJob).filter(
            DataIngestionJob.connection_id == connection.id,
        ).delete(synchronize_session=False)
        db.query(OAuthConnectionState).filter(
            OAuthConnectionState.connection_id == connection.id,
        ).delete(synchronize_session=False)
        db.query(OAuthCredential).filter(
            OAuthCredential.connection_id == connection.id,
        ).delete(synchronize_session=False)
        db.delete(connection)
        db.commit()

        return {
            "message": "Data source connection deleted",
        }

    finally:
        db.close()


@router.patch("/source-connections/{connection_id}/schedule")
async def update_source_connection_schedule(
    request: Request,
    connection_id: int,
    payload: DataSourceConnectionSchedule,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    require_workspace_data_manager(request)
    db = SessionLocal()
    try:
        connection = get_owned_source_connection(
            db,
            connection_id,
            user_id,
            workspace_id,
        )
        source = get_dataset_source(connection.source_type)
        if not source or "scheduled" not in source.get("sync_modes", []):
            raise HTTPException(
                status_code=400,
                detail="Scheduled sync is not available for this source",
            )
        require_source_connection_available(source)
        try:
            from app.modules.organizations.region import workspace_timezone
            connection.connection_config = write_connection_schedule(
                connection.connection_config,
                payload.enabled,
                payload.interval_hours,
                payload.time_of_day,
                workspace_timezone(db, workspace_id) or payload.timezone,
                payload.day_of_week,
            )
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        db.commit()
        db.refresh(connection)
        return build_source_connection_response(
            connection,
            datasets=find_connector_datasets(
                db,
                connection,
            ),
        )
    finally:
        db.close()


def get_initial_connector_sync_status(connection) -> str | None:
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    status = str(
        connection_config.get(INITIAL_CONNECTOR_SYNC_STATUS_KEY) or ""
    ).strip().lower()
    if (
        status == INITIAL_CONNECTOR_SYNC_BACKFILL
        and not initial_connector_backfill_enabled(
            getattr(connection, "source_type", None)
        )
    ):
        return INITIAL_CONNECTOR_SYNC_COMPLETE
    return status or None


def set_initial_connector_sync_status(
    connection,
    status: str,
    error: str | None = None,
):
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    connection_config[INITIAL_CONNECTOR_SYNC_STATUS_KEY] = status
    if error:
        connection_config["_initial_connector_sync_error"] = str(error)[:500]
    else:
        connection_config.pop("_initial_connector_sync_error", None)
    connection.connection_config = json.dumps(
        connection_config,
        sort_keys=True,
    )


def set_initial_connector_sync_message(
    connection,
    message: str | None = None,
):
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    if message:
        connection_config[INITIAL_CONNECTOR_SYNC_MESSAGE_KEY] = str(message)[:500]
    else:
        connection_config.pop(INITIAL_CONNECTOR_SYNC_MESSAGE_KEY, None)
    connection.connection_config = json.dumps(
        connection_config,
        sort_keys=True,
    )


def get_connector_analysis_status(connection) -> str | None:
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    status = str(
        connection_config.get(CONNECTOR_ANALYSIS_STATUS_KEY) or ""
    ).strip().lower()
    return status or None


def set_connector_analysis_status(
    connection,
    status: str,
    error: str | None = None,
):
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    connection_config[CONNECTOR_ANALYSIS_STATUS_KEY] = status
    if error:
        connection_config["_connector_analysis_error"] = str(error)[:500]
    else:
        connection_config.pop("_connector_analysis_error", None)
    connection.connection_config = json.dumps(
        connection_config,
        sort_keys=True,
    )


def subtract_calendar_months(value: date, months: int) -> date:
    month_index = value.year * 12 + value.month - 1 - months
    year, month_index = divmod(month_index, 12)
    month = month_index + 1
    day = min(value.day, calendar.monthrange(year, month)[1])
    return date(year, month, day)


def get_initial_connector_backfill_window(
    reference_date: date | None = None,
    source_type: str | None = None,
):
    end_date = reference_date or date.today()
    initial_start_date = end_date - timedelta(
        days=get_initial_connector_sync_days(source_type) - 1
    )
    backfill_end_date = initial_start_date - timedelta(days=1)
    backfill_start_date = subtract_calendar_months(
        end_date, get_initial_connector_backfill_months(source_type)
    )
    return max(backfill_start_date, connector_retention_cutoff_date(end_date)), backfill_end_date


def initial_connector_sync_is_required(db, connection) -> bool:
    if connection.last_synced_at is not None:
        return False
    if find_connector_datasets(db, connection):
        return False
    return get_initial_connector_sync_status(connection) not in {
        INITIAL_CONNECTOR_SYNC_PENDING,
        INITIAL_CONNECTOR_SYNC_INITIAL,
        INITIAL_CONNECTOR_SYNC_BACKFILL,
        INITIAL_CONNECTOR_SYNC_COMPLETE,
    }


def initial_connector_backfill_is_required(connection) -> bool:
    if getattr(connection, "source_type", None) not in {"google_analytics", *IMPLEMENTED_CONNECTOR_TYPES}:
        return False
    if not initial_connector_backfill_enabled(
        getattr(connection, "source_type", None)
    ):
        return False
    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    if connection.last_synced_at is None and HISTORY_NEXT_END_KEY not in connection_config:
        return False
    try:
        return (
            connection_config.get(HISTORY_VERSION_KEY) != HISTORY_POLICY_VERSION
            or get_initial_connector_sync_status(connection) in {
                INITIAL_CONNECTOR_SYNC_FAILED, INITIAL_CONNECTOR_SYNC_BACKFILL,
            }
            or date.fromisoformat(connection_config[HISTORY_START_KEY])
            > get_initial_connector_backfill_window(source_type=connection.source_type)[0]
            or HISTORY_NEXT_END_KEY in connection_config
            and next_history_chunk(connection_config) is not None
        )
    except (KeyError, TypeError, ValueError):
        return True


def get_initial_connector_earliest_date(connection) -> date:
    return get_initial_connector_backfill_window(
        source_type=getattr(connection, "source_type", None)
    )[0]


def get_incremental_sync_window(
    connection,
    payload: DataSourceConnectionSync,
):
    start_date = payload.start_date
    end_date = payload.end_date

    connection_config = parse_schedule_config(
        getattr(connection, "connection_config", None)
    )
    initial_sync_completed = (
        connection.source_type != "google_search_console"
        or connection_config.get(INITIAL_CONNECTOR_SYNC_COMPLETED_KEY) is True
    )

    if start_date is None:
        if connection.last_synced_at and initial_sync_completed:
            lookback_days = CONNECTOR_INCREMENTAL_LOOKBACK_DAYS_BY_SOURCE.get(
                connection.source_type,
                CONNECTOR_INCREMENTAL_LOOKBACK_DAYS,
            )
            start_date = (
                connection.last_synced_at.date()
                - timedelta(days=lookback_days)
            )
        else:
            start_date = date.today() - timedelta(
                days=get_initial_connector_sync_days(
                    getattr(connection, "source_type", None)
                )
                - 1
            )

    if end_date is None and start_date is not None:
        end_date = date.today()

    return start_date, end_date


def validate_advanced_sync_window(
    payload: DataSourceConnectionSync,
    earliest_date: date | None = None,
    source_type: str | None = None,
):
    """Keep manual recovery syncs inside the connector's initial history."""
    if not payload.advanced_date_range:
        return

    today = date.today()
    earliest_date = earliest_date or (
        get_initial_connector_backfill_window(
            today,
            source_type=source_type,
        )[0]
    )
    start_date = payload.start_date
    end_date = payload.end_date

    if start_date is None or end_date is None:
        raise HTTPException(
            status_code=422,
            detail="Advanced sync requires both a start date and an end date",
        )
    if start_date < earliest_date:
        raise HTTPException(
            status_code=422,
            detail=f"Advanced sync cannot start before {earliest_date.isoformat()}",
        )
    if end_date > today:
        raise HTTPException(
            status_code=422,
            detail=f"Advanced sync cannot end after {today.isoformat()}",
        )
    if start_date > end_date:
        raise HTTPException(
            status_code=422,
            detail="Advanced sync start date must be on or before its end date",
        )
def find_connector_dataset(
    db,
    connection,
    resource_type: str | None = None,
):
    datasets = find_connector_datasets(db, connection)

    requested_resource = None
    if resource_type:
        requested_resource = normalize_connector_dataset_resource(
            connection,
            resource_type,
        )

    for dataset in datasets:
        if (
            requested_resource
            and normalize_connector_dataset_resource(
                connection,
                dataset,
            )
            != requested_resource
        ):
            continue
        return dataset

    return None


def normalize_connector_dataset_resource(
    connection,
    dataset_or_resource,
):
    """Return the stable identity used to reuse one dataset per connector object."""
    source_type = normalize_dataset_source_type(
        connection.source_type
    )
    if isinstance(dataset_or_resource, str):
        raw_resource = dataset_or_resource
    else:
        source_config = parse_source_connection_config(
            dataset_or_resource.source_config
        )
        raw_resource = (
            source_config.get("resource_type")
            or source_config.get("resource")
            or source_config.get("object_type")
            or (
                "invoices"
                if source_type
                in {
                    "quickbooks",
                    "freshbooks",
                    "sage",
                    "zoho_books",
                    "xero",
                }
                else "__default__"
            )
        )

    resource = str(raw_resource or "").strip().lower()
    if not resource:
        return "__default__"

    if source_type == "quickbooks":
        try:
            return normalize_quickbooks_resource_type(resource)
        except ConnectorUnavailable:
            pass
    elif source_type == "zoho_books":
        try:
            return normalize_zoho_books_resource_type(resource)
        except ConnectorUnavailable:
            pass
    elif source_type == "sage":
        try:
            return normalize_sage_resource_type(resource)
        except ConnectorUnavailable:
            pass
    elif source_type == "xero":
        try:
            return normalize_xero_resource_type(resource)
        except ConnectorUnavailable:
            pass
    elif source_type == "salesforce":
        try:
            return normalize_salesforce_resource_type(resource)
        except ConnectorUnavailable:
            pass

    return resource


def _canonicalize_connector_datasets(
    connection,
    matching_datasets,
):
    """Keep the newest dataset for each provider object."""
    matching_datasets.sort(
        key=lambda dataset: (
            dataset.created_at or datetime.min,
            dataset.id,
        ),
        reverse=True,
    )
    canonical_datasets = []
    seen_resources = set()
    for dataset in matching_datasets:
        resource = normalize_connector_dataset_resource(
            connection,
            dataset,
        )
        if resource in seen_resources:
            continue
        seen_resources.add(resource)
        canonical_datasets.append(dataset)

    return canonical_datasets


def find_connector_datasets_for_connections(
    connections,
    datasets,
):
    """Group connector datasets in one pass for a connections response."""
    connections_by_id = {
        str(connection.id): connection
        for connection in connections
    }
    source_connection_counts = {}
    for connection in connections:
        source_connection_counts[connection.source_type] = (
            source_connection_counts.get(connection.source_type, 0) + 1
        )
    known_source_types = set(source_connection_counts)

    datasets_by_connection_id = {
        connection.id: []
        for connection in connections
    }
    legacy_datasets_by_source = {}
    for dataset in datasets:
        source_config = parse_source_connection_config(
            dataset.source_config
        )
        connection_id = str(
            source_config.get("connection_id") or ""
        )
        connection = connections_by_id.get(connection_id)
        if (
            connection
            and dataset.source_type == connection.source_type
        ):
            datasets_by_connection_id[connection.id].append(dataset)
        elif (
            not source_config.get("connection_id")
            and dataset.source_type in known_source_types
        ):
            legacy_datasets_by_source.setdefault(
                dataset.source_type,
                [],
            ).append(dataset)

    datasets_by_connection = {}
    for connection in connections:
        matching_datasets = list(
            datasets_by_connection_id.get(connection.id, [])
        )
        if source_connection_counts.get(connection.source_type) == 1:
            matching_datasets.extend(
                legacy_datasets_by_source.get(
                    connection.source_type,
                    [],
                )
            )
        datasets_by_connection[connection.id] = (
            _canonicalize_connector_datasets(
                connection,
                matching_datasets,
            )
        )

    return datasets_by_connection


def find_connector_datasets(
    db,
    connection,
):
    dataset_query = db.query(Dataset).filter(
        Dataset.workspace_id == connection.workspace_id,
        Dataset.source_type == connection.source_type,
    )
    if connection.workspace_id is None:
        dataset_query = dataset_query.filter(
            Dataset.user_id == connection.user_id,
        )
    datasets = (
        dataset_query
        .order_by(
            Dataset.created_at.desc(),
            Dataset.id.desc(),
        )
        .all()
    )

    matching_datasets = []
    legacy_datasets = []
    for dataset in datasets:
        source_config = parse_source_connection_config(
            dataset.source_config
        )
        if str(source_config.get("connection_id") or "") == str(
            connection.id
        ):
            matching_datasets.append(dataset)
        elif not source_config.get("connection_id"):
            legacy_datasets.append(dataset)

    # Datasets created before connector rows stored their connection id can
    # still be reused when the workspace has only one connection for this
    # provider. Never guess when more than one connection could own a row.
    if legacy_datasets:
        connection_count_query = db.query(
            DataSourceConnection
        ).filter(
            DataSourceConnection.workspace_id
            == connection.workspace_id,
            DataSourceConnection.source_type
            == connection.source_type,
        )
        if connection.workspace_id is None:
            connection_count_query = connection_count_query.filter(
                DataSourceConnection.user_id == connection.user_id,
            )
        connection_count = connection_count_query.count()
        if connection_count == 1:
            matching_datasets.extend(legacy_datasets)

    return _canonicalize_connector_datasets(
        connection,
        matching_datasets,
    )


def filter_canonical_connector_datasets(
    db,
    datasets,
    user_id,
    workspace_id,
):
    """Remove duplicate connector rows from workspace dataset listings."""
    connections = (
        db.query(DataSourceConnection)
        .filter(
            filter_source_connections_for_workspace(
                user_id,
                workspace_id,
            )
        )
        .all()
    )
    connector_connections = [
        connection
        for connection in connections
        if normalize_dataset_source_type(
            connection.source_type
        ) in IMPLEMENTED_CONNECTOR_TYPES
    ]
    canonical_dataset_ids = set()
    known_connection_ids = set()
    source_connection_counts = {}
    for connection in connector_connections:
        source_type = normalize_dataset_source_type(
            connection.source_type
        )
        source_connection_counts[source_type] = (
            source_connection_counts.get(source_type, 0) + 1
        )
        known_connection_ids.add(str(connection.id))

    canonical_datasets_by_connection = (
        find_connector_datasets_for_connections(
            connector_connections,
            datasets,
        )
        if connector_connections
        else {}
    )
    for connection_datasets in canonical_datasets_by_connection.values():
        canonical_dataset_ids.update(
            dataset.id
            for dataset in connection_datasets
        )

    single_connection_sources = {
        source_type
        for source_type, count in source_connection_counts.items()
        if count == 1
    }
    canonical_datasets = []
    for dataset in datasets:
        source_type = normalize_dataset_source_type(
            dataset.source_type
        )
        if source_type not in IMPLEMENTED_CONNECTOR_TYPES:
            canonical_datasets.append(dataset)
            continue

        source_config = parse_source_connection_config(
            dataset.source_config
        )
        connection_id = str(
            source_config.get("connection_id") or ""
        )
        if connection_id in known_connection_ids:
            if dataset.id in canonical_dataset_ids:
                canonical_datasets.append(dataset)
            continue
        if (
            not connection_id
            and source_type in single_connection_sources
        ):
            if dataset.id in canonical_dataset_ids:
                canonical_datasets.append(dataset)
            continue

        # Keep unlinked rows when ownership cannot be determined safely.
        canonical_datasets.append(dataset)

    return canonical_datasets


CONNECTOR_PARTITION_DATE_COLUMNS = (
    "date",
    "date_start",
    "created_at",
    "created_at_utc",
    "created",
    "created_date",
    "transaction_date",
    "invoice_date",
    "updated_at",
    "updated_date",
    "timestamp",
)
# Keep raw connector partitions for the full analytical retention window.
CONNECTOR_HOT_MONTHS = CONNECTOR_DATA_RETENTION_MONTHS + 1
CONNECTOR_HOT_DIRECTORY = "hot"
CONNECTOR_HISTORICAL_DIRECTORY = "historical"
CONNECTOR_HISTORICAL_LEGACY_FILENAME = "historical-summary.parquet"
CONNECTOR_PARQUET_COMPRESSION = "snappy"
SUMMARY_MONTH_COLUMN = "__decisionate_summary_month__"
SUMMARY_MARKER_COLUMN = "__decisionate_summary__"
CONNECTOR_PARTITION_MONTH_COLUMN = "__decisionate_partition_month__"
MAX_SUMMARY_GROUP_COLUMNS = 4
MAX_SUMMARY_GROUP_CARDINALITY = 50
SAGE_METADATA_COLUMN_LEAVES = {
    "created_at",
    "displayed_as",
    "href",
    "id",
    "links",
    "legacy_id",
    "path",
    "record_id",
    "resource_uri",
    "resource_type",
    "resource_url",
    "uri",
    "updated_at",
    "url",
}
SAGE_NATURAL_DEDUP_COLUMNS = {
    "sales_invoices": ("invoice_number",),
    "purchase_invoices": ("invoice_number",),
    "sales_credit_notes": ("credit_note_number",),
    "purchase_credit_notes": ("credit_note_number",),
    "contacts": ("email",),
    "ledger_accounts": ("account_code",),
    "products": ("sku",),
    "services": ("sku",),
    "bank_accounts": ("account_number",),
}


def _is_missing_connector_value(value):
    if value is None or not pd.api.types.is_scalar(value):
        return value is None
    try:
        return bool(pd.isna(value))
    except (TypeError, ValueError):
        return False


def _connector_value_as_text(value):
    if _is_missing_connector_value(value):
        return None
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    if isinstance(value, (dict, list, tuple, set)):
        try:
            return json.dumps(
                value,
                sort_keys=True,
                default=str,
            )
        except (TypeError, ValueError, OverflowError):
            return str(value)
    return str(value)


def _unique_connector_column_names(columns):
    used_names = set()
    occurrences = {}
    unique_names = []
    for column in columns:
        base_name = str(column)
        occurrences[base_name] = occurrences.get(base_name, 0) + 1
        occurrence = occurrences[base_name]
        candidate = (
            base_name
            if occurrence == 1
            else f"{base_name}__duplicate_{occurrence}"
        )
        while candidate in used_names:
            occurrence += 1
            occurrences[base_name] = occurrence
            candidate = f"{base_name}__duplicate_{occurrence}"
        used_names.add(candidate)
        unique_names.append(candidate)
    return unique_names


def normalize_connector_dataframe_for_parquet(dataframe):
    """Make dynamic connector columns compatible with Arrow's strict typing."""
    if not isinstance(dataframe, pd.DataFrame):
        return dataframe

    normalized = dataframe.copy()
    normalized.columns = _unique_connector_column_names(
        normalized.columns
    )
    if normalized.empty:
        return normalized
    for column in normalized.columns:
        series = normalized[column]
        values = [
            value
            for value in series.tolist()
            if not _is_missing_connector_value(value)
        ]
        if not values:
            continue

        has_nested_values = any(
            isinstance(value, (dict, list, tuple, set))
            for value in values
        )
        if has_nested_values:
            normalized[column] = series.map(_connector_value_as_text)
            continue

        if all(isinstance(value, bool) for value in values):
            continue

        # Connector APIs sometimes change a metric from a number to a numeric
        # string between syncs. Preserve numeric analytics where the column is
        # not identifier-like, while leaving IDs and codes lossless as text.
        numeric_candidate = (
            not is_identifier_column(column)
            and any(not isinstance(value, str) for value in values)
            and not any(
                isinstance(value, (date, datetime))
                for value in values
            )
        )
        if numeric_candidate:
            for value in values:
                try:
                    converted = pd.to_numeric(value, errors="raise")
                except (TypeError, ValueError, OverflowError):
                    numeric_candidate = False
                    break
                if _is_missing_connector_value(converted):
                    numeric_candidate = False
                    break
        if numeric_candidate:
            try:
                normalized[column] = pd.to_numeric(
                    series,
                    errors="raise",
                )
                continue
            except (TypeError, ValueError, OverflowError):
                pass

        value_types = {type(value) for value in values}
        supported_scalar_types = (
            str,
            bool,
            int,
            float,
            bytes,
            date,
            datetime,
        )
        if len(value_types) > 1 or not all(
            isinstance(value, supported_scalar_types)
            for value in values
        ):
            normalized[column] = series.map(_connector_value_as_text)

    return normalized


def strip_sage_metadata_columns(dataframe):
    """Remove Sage transport and identity columns from persisted rows."""
    if not isinstance(dataframe, pd.DataFrame) or dataframe.empty:
        return dataframe

    columns_to_remove = []
    for column in dataframe.columns:
        column_name = str(column)
        leaf = column_name.rsplit("__", 1)[-1].lower()
        normalized_leaf = leaf.lstrip("$")
        if (
            normalized_leaf in SAGE_METADATA_COLUMN_LEAVES
            or normalized_leaf.endswith("_id")
            or column_name.startswith("decisionate__")
        ):
            columns_to_remove.append(column)

    if not columns_to_remove:
        return dataframe
    return dataframe.drop(
        columns=columns_to_remove,
        errors="ignore",
    )


def deduplicate_sage_dataframe(dataframe, report_config):
    """Keep one current row per Sage object after removing metadata."""
    if not isinstance(dataframe, pd.DataFrame) or dataframe.empty:
        return dataframe

    resource = str(
        (report_config or {}).get("resource")
        or (report_config or {}).get("resource_type")
        or ""
    ).strip().lower()
    identity_columns = [
        column
        for column in (
            "record_id",
            "id",
            "external_id",
            *SAGE_NATURAL_DEDUP_COLUMNS.get(resource, ()),
        )
        if column in dataframe.columns
    ]

    # Connect legacy rows to their refreshed versions even when the old row
    # lost its ID during an earlier metadata cleanup. A shared invoice number,
    # account code, SKU, or email is enough to identify the same Sage object.
    parent = list(range(len(dataframe)))

    def find(position):
        while parent[position] != position:
            parent[position] = parent[parent[position]]
            position = parent[position]
        return position

    def union(left, right):
        left_root = find(left)
        right_root = find(right)
        if left_root != right_root:
            parent[left_root] = right_root

    for column in identity_columns:
        owners = {}
        for position, value in enumerate(dataframe[column].tolist()):
            if _is_missing_connector_value(value):
                continue
            identity = _connector_value_as_text(value)
            if identity is None:
                continue
            identity = identity.strip().casefold()
            if not identity:
                continue
            previous = owners.get(identity)
            if previous is None:
                owners[identity] = position
            else:
                union(previous, position)

    latest_by_root = {}
    for position in range(len(dataframe)):
        latest_by_root[find(position)] = position
    deduplicated = dataframe.iloc[
        sorted(latest_by_root.values())
    ].reset_index(drop=True)
    cleaned = strip_sage_metadata_columns(deduplicated)
    return cleaned.drop_duplicates(keep="last").reset_index(drop=True)


def build_connector_partition_dir(
    connection,
):
    workspace_namespace = normalize_analytics_identifier(
        connection.workspace_id or connection.user_id,
        "workspace",
    )
    source_namespace = normalize_analytics_identifier(
        connection.source_type,
        "connector",
    )

    return os.path.join(
        get_dataset_upload_dir(),
        "connectors",
        f"workspace={workspace_namespace}",
        f"source={source_namespace}",
        f"connection={connection.id}",
    )


def build_connector_storage_prefix(
    connection,
):
    workspace_namespace = normalize_analytics_identifier(
        connection.workspace_id or connection.user_id,
        "workspace",
    )
    source_namespace = normalize_analytics_identifier(
        connection.source_type,
        "connector",
    )
    return (
        "connectors/"
        f"workspace={workspace_namespace}/"
        f"source={source_namespace}/"
        f"connection={connection.id}/"
        f"revision={uuid.uuid4().hex}"
    )


def build_connector_hot_dir(
    partition_dir: str,
):
    return os.path.join(
        partition_dir,
        CONNECTOR_HOT_DIRECTORY,
    )


def build_connector_historical_dir(
    partition_dir: str,
):
    return os.path.join(
        partition_dir,
        CONNECTOR_HISTORICAL_DIRECTORY,
    )


def build_connector_historical_year_path(
    partition_dir: str,
    year: str,
):
    return os.path.join(
        build_connector_historical_dir(partition_dir),
        f"year={year}.parquet",
    )


def build_connector_legacy_summary_path(
    partition_dir: str,
):
    return os.path.join(
        partition_dir,
        CONNECTOR_HISTORICAL_LEGACY_FILENAME,
    )


def list_connector_raw_partition_paths(
    partition_dir: str,
):
    paths = []
    for directory in (
        partition_dir,
        build_connector_hot_dir(partition_dir),
    ):
        if not os.path.isdir(directory):
            continue
        for filename in os.listdir(directory):
            if not (
                filename.startswith("month=")
                and filename.endswith(".parquet")
            ):
                continue
            paths.append(
                os.path.join(
                    directory,
                    filename,
                )
            )
    return sorted(set(paths))


def load_connector_raw_dataframe(
    partition_dir: str,
):
    with get_object_storage().materialize(partition_dir) as local_partition_dir:
        partition_paths = list_connector_raw_partition_paths(
            local_partition_dir
        )
        if not partition_paths:
            return pd.DataFrame()

        dataframes = []
        for path in partition_paths:
            dataframe = pd.read_parquet(path)
            filename = Path(path).name
            month = filename.removeprefix("month=").removesuffix(
                ".parquet"
            )
            dataframe[CONNECTOR_PARTITION_MONTH_COLUMN] = month
            dataframes.append(dataframe)

        return pd.concat(
            dataframes,
            ignore_index=True,
            sort=False,
        )


def load_connector_summary_dataframe(
    partition_dir: str,
):
    with get_object_storage().materialize(partition_dir) as local_partition_dir:
        historical_dir = build_connector_historical_dir(
            local_partition_dir
        )
        historical_paths = sorted(
            path
            for path in Path(historical_dir).glob("year=*.parquet")
            if path.is_file()
        ) if os.path.isdir(historical_dir) else []
        legacy_path = build_connector_legacy_summary_path(
            local_partition_dir
        )
        if os.path.isfile(legacy_path):
            historical_paths.append(Path(legacy_path))

        if not historical_paths:
            return pd.DataFrame()

        return pd.concat(
            [pd.read_parquet(path) for path in historical_paths],
            ignore_index=True,
            sort=False,
        )


def find_connector_partition_date_column(
    dataframe,
    report_config: dict,
):
    configured_column = report_config.get("date_column") or report_config.get("partition_date_column")
    candidates = [
        configured_column,
        *CONNECTOR_PARTITION_DATE_COLUMNS,
    ]
    seen = set()

    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)
        if candidate not in dataframe.columns:
            continue

        parsed = pd.to_datetime(
            dataframe[candidate],
            errors="coerce",
            utc=True,
        )
        if parsed.notna().any():
            return candidate

    for column in dataframe.columns:
        normalized = str(column).strip().lower()
        if not any(
            token in normalized
            for token in ("date", "time", "created", "updated")
        ):
            continue

        parsed = pd.to_datetime(
            dataframe[column],
            errors="coerce",
            utc=True,
        )
        if parsed.notna().any():
            return column

    return None


def get_connector_month_index(
    value: str,
):
    parsed_value = datetime.strptime(
        value,
        "%Y-%m",
    )
    return parsed_value.year * 12 + parsed_value.month - 1


def normalize_connector_partition_month(
    value,
    fallback_month: str,
):
    """Return a valid partition month without passing floats to strptime."""
    if _is_missing_connector_value(value):
        return fallback_month

    if isinstance(value, str):
        text_value = value.strip()
        try:
            datetime.strptime(text_value, "%Y-%m")
            return text_value
        except ValueError:
            parsed_value = pd.to_datetime(
                text_value,
                errors="coerce",
                utc=True,
            )
    elif isinstance(value, (date, datetime)):
        parsed_value = pd.to_datetime(
            value,
            errors="coerce",
            utc=True,
        )
    else:
        return fallback_month

    if _is_missing_connector_value(parsed_value):
        return fallback_month
    return parsed_value.strftime("%Y-%m")


def get_connector_summary_group_columns(
    dataframe,
    date_column,
    report_config: dict,
):
    preferred_columns = report_config.get("dimensions") or []
    candidates = [
        *preferred_columns,
        *dataframe.select_dtypes(exclude="number").columns.tolist(),
    ]
    group_columns = []
    seen = set()

    for column in candidates:
        if (
            column in seen
            or column not in dataframe.columns
            or column == date_column
            or column in {
                SUMMARY_MONTH_COLUMN,
                SUMMARY_MARKER_COLUMN,
            }
        ):
            continue
        seen.add(column)
        normalized = str(column).strip().lower()
        if any(
            token in normalized
            for token in (
                "email",
                "phone",
                "record_id",
                "transaction_id",
                "customer_id",
                "uuid",
            )
        ):
            continue
        if dataframe[column].nunique(dropna=False) > MAX_SUMMARY_GROUP_CARDINALITY:
            continue
        group_columns.append(column)
        if len(group_columns) >= MAX_SUMMARY_GROUP_COLUMNS:
            break

    return group_columns


def build_connector_summary_dataframe(
    dataframe,
    date_column,
    report_config: dict,
):
    if dataframe.empty:
        return pd.DataFrame()

    summary_input = dataframe.copy()
    fallback_month = date.today().strftime("%Y-%m")
    if date_column:
        parsed_dates = pd.to_datetime(
            summary_input[date_column],
            errors="coerce",
            utc=True,
        )
        summary_months = parsed_dates.dt.strftime("%Y-%m")
        if CONNECTOR_PARTITION_MONTH_COLUMN in summary_input.columns:
            summary_months = summary_months.fillna(
                summary_input[CONNECTOR_PARTITION_MONTH_COLUMN]
            )
        summary_input[SUMMARY_MONTH_COLUMN] = summary_months.fillna(
            fallback_month
        )
    elif CONNECTOR_PARTITION_MONTH_COLUMN in summary_input.columns:
        summary_input[SUMMARY_MONTH_COLUMN] = summary_input[
            CONNECTOR_PARTITION_MONTH_COLUMN
        ]
    else:
        summary_input[SUMMARY_MONTH_COLUMN] = fallback_month

    group_columns = get_connector_summary_group_columns(
        summary_input,
        date_column,
        report_config,
    )
    metric_columns = [
        column
        for column in summary_input.select_dtypes(include="number").columns
        if column not in {
            SUMMARY_MONTH_COLUMN,
            SUMMARY_MARKER_COLUMN,
        }
    ]
    if not metric_columns:
        return pd.DataFrame()

    grouping_columns = [
        SUMMARY_MONTH_COLUMN,
        *group_columns,
    ]
    aggregated = (
        summary_input.groupby(
            grouping_columns,
            dropna=False,
            sort=True,
        )[metric_columns]
        .agg(["mean", "min", "max", "count", "sum"])
        .reset_index()
    )

    flattened_columns = []
    for column in aggregated.columns:
        if not isinstance(column, tuple):
            flattened_columns.append(column)
            continue
        metric, statistic = column
        if not statistic or statistic == "sum":
            flattened_columns.append(metric)
        else:
            flattened_columns.append(
                f"{metric}__{statistic}"
            )
    aggregated.columns = flattened_columns

    # Keep an explicit sum statistic alongside the original metric name.
    # The original name remains the compatibility alias used by dashboards.
    for metric in metric_columns:
        if metric in aggregated.columns:
            aggregated[f"{metric}__sum"] = aggregated[metric]

    if date_column:
        aggregated[date_column] = (
            aggregated[SUMMARY_MONTH_COLUMN]
            + "-01"
        )
    aggregated[SUMMARY_MARKER_COLUMN] = True
    return aggregated


def merge_connector_summary_dataframes(
    existing_summary,
    new_summary,
):
    if new_summary.empty:
        return existing_summary
    if existing_summary.empty:
        return new_summary.reset_index(drop=True)

    summary_months = set(
        new_summary[SUMMARY_MONTH_COLUMN]
        .dropna()
        .astype(str)
    )
    retained_summary = existing_summary.loc[
        ~existing_summary[SUMMARY_MONTH_COLUMN]
        .astype(str)
        .isin(summary_months)
    ]
    return pd.concat(
        [retained_summary, new_summary],
        ignore_index=True,
        sort=False,
    ).reset_index(drop=True)


def write_connector_monthly_partitions(
    dataframe,
    connection,
    report_config: dict,
    existing_summary=None,
    partition_dir=None,
    *,
    enforce_ingestion_limit=False,
):
    partition_dir = partition_dir or build_connector_partition_dir(
        connection,
    )
    staging_dir = f"{partition_dir}.tmp-{uuid.uuid4().hex}"
    staging_hot_dir = build_connector_hot_dir(staging_dir)

    partitioned_dataframe = normalize_connector_dataframe_for_parquet(
        dataframe
    )
    date_column = find_connector_partition_date_column(
        partitioned_dataframe,
        report_config,
    )
    partitioned_dataframe = filter_connector_dataframe_by_retention(partitioned_dataframe, date_column)
    fallback_month = date.today().strftime("%Y-%m")
    partition_key = CONNECTOR_PARTITION_MONTH_COLUMN

    if date_column:
        parsed_dates = pd.to_datetime(
            partitioned_dataframe[date_column],
            errors="coerce",
            utc=True,
        )
        partitioned_dataframe[partition_key] = (
            parsed_dates.dt.strftime("%Y-%m")
            .fillna(fallback_month)
        )
    elif partition_key in partitioned_dataframe.columns:
        partitioned_dataframe[partition_key] = (
            partitioned_dataframe[partition_key].map(
                lambda value: normalize_connector_partition_month(
                    value,
                    fallback_month,
                )
            )
        )
    else:
        partitioned_dataframe[partition_key] = fallback_month

    current_month_index = (
        date.today().year * 12
        + date.today().month
        - 1
    )
    hot_cutoff_month_index = (
        current_month_index
        - CONNECTOR_HOT_MONTHS
        + 1
    )
    month_indices = partitioned_dataframe[partition_key].map(
        get_connector_month_index
    )
    hot_dataframe = partitioned_dataframe.loc[
        month_indices >= hot_cutoff_month_index
    ]
    expired_dataframe = partitioned_dataframe.loc[
        month_indices < hot_cutoff_month_index
    ]
    if existing_summary is None:
        existing_summary = load_connector_summary_dataframe(
            partition_dir
        )
    existing_summary = normalize_connector_dataframe_for_parquet(
        existing_summary
    )
    existing_summary = filter_connector_summary_by_retention(
        existing_summary,
        SUMMARY_MONTH_COLUMN,
    )
    new_summary = build_connector_summary_dataframe(
        expired_dataframe.drop(
            columns=[partition_key],
        ),
        date_column,
        report_config,
    )
    merged_summary = merge_connector_summary_dataframes(
        existing_summary,
        new_summary,
    )
    merged_summary = normalize_connector_dataframe_for_parquet(
        merged_summary
    )
    merged_summary = filter_connector_summary_by_retention(
        merged_summary,
        SUMMARY_MONTH_COLUMN,
    )
    retained_columns = set(hot_dataframe.columns) | set(merged_summary.columns)
    if enforce_ingestion_limit:
        check_table_shape(len(hot_dataframe) + len(merged_summary), len(retained_columns))

    hot_partition_count = 0
    historical_partition_paths = []
    try:
        os.makedirs(staging_hot_dir, exist_ok=True)
        for month, month_dataframe in hot_dataframe.groupby(
            partition_key,
            sort=True,
        ):
            output_path = os.path.join(
                staging_hot_dir,
                f"month={month}.parquet",
            )
            month_dataframe.drop(
                columns=[partition_key],
            ).to_parquet(
                output_path,
                index=False,
                compression=CONNECTOR_PARQUET_COMPRESSION,
            )
            hot_partition_count += 1

        if not merged_summary.empty:
            staging_historical_dir = build_connector_historical_dir(
                staging_dir
            )
            os.makedirs(staging_historical_dir, exist_ok=True)
            summary_years = (
                merged_summary[SUMMARY_MONTH_COLUMN]
                .astype(str)
                .str.slice(0, 4)
            )
            for year, year_dataframe in merged_summary.groupby(
                summary_years,
                sort=True,
            ):
                output_path = build_connector_historical_year_path(
                    staging_dir,
                    str(year),
                )
                year_dataframe.to_parquet(
                    output_path,
                    index=False,
                    compression=CONNECTOR_PARQUET_COMPRESSION,
                )
                historical_partition_paths.append(output_path)

        if os.path.isdir(partition_dir):
            shutil.rmtree(partition_dir)
        elif os.path.exists(partition_dir):
            os.remove(partition_dir)

        os.makedirs(
            os.path.dirname(partition_dir),
            exist_ok=True,
        )
        os.replace(
            staging_dir,
            partition_dir,
        )
    except Exception:
        if os.path.isdir(staging_dir):
            shutil.rmtree(staging_dir)
        raise

    return {
        "partition_dir": partition_dir,
        "date_column": date_column,
        "hot_partition_count": hot_partition_count,
        "hot_row_count": len(hot_dataframe),
        "historical_summary_row_count": len(merged_summary),
        "historical_partition_count": len(
            historical_partition_paths
        ),
        "historical_partition_paths": [
            build_connector_historical_year_path(
                partition_dir,
                str(year),
            )
            for year in (
                merged_summary[SUMMARY_MONTH_COLUMN]
                .astype(str)
                .str.slice(0, 4)
                .drop_duplicates()
                .sort_values()
                if not merged_summary.empty
                else []
            )
        ],
        "column_count": len(retained_columns),
    }


def get_connector_dedup_keys(
    source_type: str,
    report_config: dict,
    columns,
):
    configured_keys = report_config.get("dedup_keys")
    if isinstance(configured_keys, list) and configured_keys:
        keys = configured_keys
    elif source_type == "google_analytics":
        keys = report_config.get("dimensions") or []
    elif (
        source_type == "lightspeed_x"
        and str(report_config.get("resource") or "").strip().lower()
        == "sales"
    ):
        keys = ["sale_line_id"]
    else:
        keys = CONNECTOR_DEDUP_KEYS.get(source_type, [])

    available_keys = [
        key
        for key in keys
        if key in columns
    ]
    if available_keys and len(available_keys) == len(keys):
        return available_keys

    for candidate in (
        "record_id",
        "external_id",
        "id",
    ):
        if candidate in columns:
            return [candidate]

    return []


def _google_search_console_daily_rows(dataframe: pd.DataFrame) -> pd.Series:
    """Identify date-only Search Console rows after a fallback query."""
    daily_rows = pd.Series(True, index=dataframe.index)
    for dimension in ("query", "page"):
        if dimension not in dataframe.columns:
            continue
        values = dataframe[dimension]
        daily_rows &= values.isna() | values.astype("string").str.strip().isin(
            {"", "nan", "none", "<na>"}
        )
    return daily_rows


def _google_search_console_metric_value(row, metric: str) -> float:
    try:
        return float(row.get(metric) or 0)
    except (AttributeError, TypeError, ValueError):
        return 0.0


def _google_search_console_metric_score(row) -> tuple[float, float]:
    return (
        _google_search_console_metric_value(row, "impressions"),
        _google_search_console_metric_value(row, "clicks"),
    )


def merge_google_search_console_dataframes(
    existing_dataframe: pd.DataFrame,
    incoming_dataframe: pd.DataFrame,
    start_date=None,
    end_date=None,
) -> pd.DataFrame:
    """Merge Search Console rows without allowing stale zeros to win."""

    def coerce_date(value):
        if value is None:
            return None
        if isinstance(value, datetime):
            return value.date()
        if isinstance(value, date):
            return value
        try:
            return date.fromisoformat(str(value)[:10])
        except (TypeError, ValueError):
            return None

    window_start = coerce_date(start_date)
    window_end = coerce_date(end_date)
    existing_for_merge = existing_dataframe
    if (
        "date" in existing_dataframe.columns
        and (window_start is not None or window_end is not None)
    ):
        existing_dates = existing_dataframe["date"].map(coerce_date)
        in_window = existing_dates.notna()
        if window_start is not None:
            in_window &= existing_dates >= window_start
        if window_end is not None:
            in_window &= existing_dates <= window_end
        existing_daily_rows = _google_search_console_daily_rows(
            existing_dataframe
        )
        existing_for_merge = existing_dataframe.loc[
            ~(existing_daily_rows & in_window)
        ]

    combined = pd.concat(
        [existing_for_merge, incoming_dataframe],
        ignore_index=True,
        sort=False,
    )
    if "date" not in combined.columns:
        return combined.drop_duplicates(keep="last").reset_index(drop=True)

    daily_rows = _google_search_console_daily_rows(combined)
    detailed_rows = ~daily_rows

    detailed = combined.loc[detailed_rows]
    detailed_keys = [
        key
        for key in ("date", "query", "page")
        if key in detailed.columns
    ]
    if detailed_keys:
        detailed_has_identity = detailed[detailed_keys].notna().all(axis=1)
        detailed_identified = detailed.loc[detailed_has_identity].drop_duplicates(
            subset=detailed_keys,
            keep="last",
        )
        detailed_unidentified = detailed.loc[~detailed_has_identity].drop_duplicates(
            keep="last"
        )
        detailed = pd.concat(
            [detailed_identified, detailed_unidentified],
            ignore_index=True,
            sort=False,
        )
    else:
        detailed = detailed.drop_duplicates(keep="last")

    daily = combined.loc[daily_rows]
    daily_by_date = {}
    daily_without_date = []
    for _, row in daily.iterrows():
        if pd.isna(row.get("date")):
            daily_without_date.append(row)
            continue
        date_key = str(row["date"])
        current = daily_by_date.get(date_key)
        if current is None or (
            _google_search_console_metric_score(row)
            >= _google_search_console_metric_score(current)
        ):
            daily_by_date[date_key] = row

    detailed_by_date = {}
    detailed_without_date = []
    for _, row in detailed.iterrows():
        if pd.isna(row.get("date")):
            detailed_without_date.append(row)
            continue
        detailed_by_date.setdefault(str(row["date"]), []).append(row)

    # A date-only aggregate is more authoritative when it contains more
    # impressions or clicks than the older query/page rows for that date.
    # Otherwise retain the detailed rows so existing dimensions are preserved.
    date_order = []
    seen_dates = set()
    for _, row in combined.iterrows():
        if pd.isna(row.get("date")):
            continue
        date_key = str(row["date"])
        if date_key not in seen_dates:
            date_order.append(date_key)
            seen_dates.add(date_key)

    selected_rows = []
    for date_key in date_order:
        daily_row = daily_by_date.get(date_key)
        detailed_for_date = detailed_by_date.get(date_key, [])
        if daily_row is None:
            selected_rows.extend(detailed_for_date)
            continue
        if not detailed_for_date:
            selected_rows.append(daily_row)
            continue

        detailed_score = (
            sum(
                _google_search_console_metric_value(row, "impressions")
                for row in detailed_for_date
            ),
            sum(
                _google_search_console_metric_value(row, "clicks")
                for row in detailed_for_date
            ),
        )
        if _google_search_console_metric_score(daily_row) > detailed_score:
            selected_rows.append(daily_row)
        else:
            selected_rows.extend(detailed_for_date)

    return pd.DataFrame(
        [
            *selected_rows,
            *detailed_without_date,
            *daily_without_date,
        ]
    ).reset_index(drop=True)


def merge_connector_dataframes(
    existing_dataframe,
    incoming_dataframe,
    source_type: str,
    report_config: dict,
):
    resource = report_config.get("resource") or report_config.get("resource_type")
    existing_dataframe = normalize_connector_row_schema(existing_dataframe, source_type, resource)
    incoming_dataframe = normalize_connector_row_schema(incoming_dataframe, source_type, resource)

    def remove_non_authoritative_rows(dataframe):
        if not isinstance(dataframe, pd.DataFrame) or dataframe.empty:
            return dataframe
        cleaned = dataframe
        if source_type == "google_ads":
            # Older versions persisted campaign metadata with fabricated zero
            # metrics. Durable Google Ads rows must have a report date.
            if "date" not in cleaned.columns:
                return cleaned.iloc[0:0].copy()
            dates = cleaned["date"].astype("string").str.strip()
            cleaned = cleaned.loc[dates.notna() & dates.ne("")]
        elif source_type == "google_business_profile":
            if "data_type" in cleaned.columns:
                cleaned = cleaned.loc[
                    cleaned["data_type"].astype("string").str.lower()
                    != "location"
                ]
        return cleaned

    existing_dataframe = remove_non_authoritative_rows(existing_dataframe)
    incoming_dataframe = remove_non_authoritative_rows(incoming_dataframe)
    has_existing = (
        isinstance(existing_dataframe, pd.DataFrame)
        and not existing_dataframe.empty
    )
    has_incoming = (
        isinstance(incoming_dataframe, pd.DataFrame)
        and not incoming_dataframe.empty
    )

    if not has_incoming:
        return (
            existing_dataframe.reset_index(drop=True)
            if has_existing
            else pd.DataFrame()
        )

    if source_type == "google_search_console":
        if not has_existing:
            return incoming_dataframe.reset_index(drop=True)
        return merge_google_search_console_dataframes(
            existing_dataframe,
            incoming_dataframe,
            start_date=report_config.get("start_date"),
            end_date=report_config.get("end_date"),
        )

    parent_keys = report_config.get("line_item_parent_keys")
    item_key = report_config.get("line_item_key")
    if (
        has_existing and report_config.get("complete_document_items") is True
        and isinstance(item_key, str) and item_key in incoming_dataframe
        and incoming_dataframe[item_key].notna().all()
        and incoming_dataframe[item_key].astype("string").str.strip().ne("").all()
        and isinstance(parent_keys, (list, tuple)) and parent_keys
        and all(isinstance(key, str) and key in existing_dataframe and key in incoming_dataframe for key in parent_keys)
    ):
        # Complete documents supersede summary placeholders and removed item rows.
        parent_keys = list(dict.fromkeys(parent_keys))
        incoming_ids = incoming_dataframe[parent_keys].astype("string")
        valid_ids = incoming_ids.notna().all(axis=1) & incoming_ids.apply(lambda values: values.str.strip().ne("")).all(axis=1)
        refreshed = pd.MultiIndex.from_frame(incoming_ids.loc[valid_ids])
        existing_dataframe = existing_dataframe.loc[
            ~pd.MultiIndex.from_frame(existing_dataframe[parent_keys].astype("string")).isin(refreshed)
        ]

    combined = (
        pd.concat(
            [existing_dataframe, incoming_dataframe],
            ignore_index=True,
            sort=False,
        )
        if has_existing
        else incoming_dataframe.copy()
    )
    if source_type == "lightspeed":
        combined = filter_lightspeed_completed_sales(combined)
        combined = deduplicate_lightspeed_sales(combined)
    elif (
        source_type == "lightspeed_x"
        and str(report_config.get("resource") or "").strip().lower()
        == "sales"
    ):
        combined = deduplicate_lightspeed_sales(combined)
    line_item_key = report_config.get("line_item_key")
    parent_id_keys = report_config.get("line_item_parent_keys") or []
    if line_item_key:
        combined = deduplicate_connector_line_items(
            combined,
            str(line_item_key),
            tuple(str(key) for key in parent_id_keys),
        )
    if (
        source_type == "quickbooks"
        and "record_id" in combined.columns
        and "invoice_id" in combined.columns
    ):
        combined["record_id"] = combined["record_id"].fillna(
            combined["invoice_id"]
        )
    dedup_keys = get_connector_dedup_keys(
        source_type,
        report_config,
        combined.columns,
    )

    if not dedup_keys:
        return combined.drop_duplicates(
            keep="last"
        ).reset_index(drop=True)

    has_identity = combined[dedup_keys].notna().all(axis=1)
    identified = combined.loc[has_identity].drop_duplicates(
        subset=dedup_keys,
        keep="last",
    )
    unidentified = combined.loc[~has_identity].drop_duplicates(
        keep="last"
    )

    return pd.concat(
        [identified, unidentified],
        ignore_index=True,
        sort=False,
    ).reset_index(drop=True)


def run_google_analytics_sync(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    property_id = str(connection_config.get("property_id") or "").strip()
    if not property_id:
        raise ValueError("Configure a Google Analytics property ID first")

    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    today = date.today()
    start_date = start_date or today - timedelta(days=365)
    end_date = end_date or today
    dataframe, report_config = load_google_analytics_report(
        property_id=property_id,
        start_date=start_date.isoformat(),
        end_date=end_date.isoformat(),
        dimensions=payload.dimensions,
        metrics=payload.metrics,
        db=db,
        connection=connection,
    )
    return persist_connector_dataframe(
        db,
        connection,
        dataframe,
        report_config,
    )


def run_quickbooks_sync(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_quickbooks_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            quickbooks_resource_type=resource_type,
        )
        results.append(
            persist_connector_dataframe(
                db,
                connection,
                dataframe,
                report_config,
            )
        )
    return results


def run_hubspot_sync(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_hubspot_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            hubspot_resource_type=resource_type,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        empty_resource_label = ", ".join(empty_resources) or "selected objects"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            "HubSpot returned no records for "
            f"{empty_resource_label}{period}. Verify that the connected "
            "account contains data in this range."
        )
    return results


def run_freshbooks_sync(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_freshbooks_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            freshbooks_resource_type=resource_type,
        )
        results.append(
            persist_connector_dataframe(
                db,
                connection,
                dataframe,
                report_config,
            )
        )
    return results


def run_sage_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_sage_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            sage_resource_type=resource_type,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        labels = ", ".join(
            resource.replace("_", " ").title()
            for resource in empty_resources
        ) or "selected objects"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            "Sage returned no records for "
            f"{labels}{period}. Verify that the connected business "
            "contains data in this range."
        )
    return results


def run_zoho_books_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_zoho_books_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            zoho_books_resource_type=resource_type,
        )
        results.append(
            persist_connector_dataframe(
                db,
                connection,
                dataframe,
                report_config,
            )
        )
    return results


def run_xero_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_xero_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            xero_resource_type=resource_type,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        empty_resource_label = ", ".join(empty_resources) or "selected resources"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            "Xero returned no records for "
            f"{empty_resource_label}{period}. Verify that the connected "
            "organisation contains data in this range."
        )
    return results


def run_salesforce_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_salesforce_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            salesforce_resource_type=resource_type,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        labels = ", ".join(
            resource.replace("_", " ").title()
            for resource in empty_resources
        ) or "selected objects"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            "Salesforce returned no records for "
            f"{labels}{period}. Verify that the connected "
            "org contains data in this range."
        )
    return results


def run_lightspeed_x_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    resource_types = normalize_lightspeed_x_resource_types(
        connection_config
    )
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            lightspeed_x_resource_type=resource_type,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        labels = ", ".join(
            resource.replace("_", " ").title()
            for resource in empty_resources
        ) or "selected resources"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            "Lightspeed X-Series returned no records for "
            f"{labels}{period}. Verify that the connected account contains "
            "data."
        )
    return results


def run_lightspeed_resource_sync(
    db,
    connection: DataSourceConnection,
    payload: DataSourceConnectionSync,
    source_type: str,
):
    connection_config = parse_source_connection_config(
        connection.connection_config
    )
    if source_type == "lightspeed_k":
        resource_types = normalize_lightspeed_k_resource_types(connection_config)
        resource_argument = "lightspeed_k_resource_type"
    else:
        resource_types = normalize_lightspeed_o_resource_types(connection_config)
        resource_argument = "lightspeed_o_resource_type"
    resource_types = select_connector_resource_types(resource_types, payload)
    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    results = []
    empty_resources = []
    for resource_type in resource_types:
        load_kwargs = {resource_argument: resource_type}
        dataframe, report_config = load_connector_dataframe(
            db,
            connection,
            start_date,
            end_date,
            **load_kwargs,
        )
        try:
            results.append(
                persist_connector_dataframe(
                    db,
                    connection,
                    dataframe,
                    report_config,
                )
            )
        except ConnectorNoData:
            empty_resources.append(resource_type)

    if not results:
        labels = ", ".join(
            resource.replace("_", " ").title()
            for resource in empty_resources
        ) or "selected resources"
        period = (
            f" from {start_date} through {end_date}"
            if start_date and end_date
            else " for the selected sync period"
        )
        raise ConnectorNoData(
            f"Lightspeed {source_type.removeprefix('lightspeed_').upper()}-Series "
            f"returned no records for {labels}{period}."
        )
    return results


def persist_connector_dataframe(
    db,
    connection,
    dataframe,
    report_config,
    *,
    heartbeat=None,
    retention_dataset=None,
):
    file_path = None
    staged_partition_dir = None
    replaced_file_path = None
    try:
        if retention_dataset is None:
            check_dataframe_size(dataframe)
        report_config = report_config or {}
        sync_resource = str(
            report_config.get("resource")
            or report_config.get("resource_type")
            or report_config.get("object_type")
            or ""
        ).strip().lower() or None
        existing_dataset = retention_dataset if retention_dataset is not None else find_connector_dataset(
            db,
            connection,
            resource_type=sync_resource,
        )

        storage = get_object_storage()
        existing_reference = (
            get_dataset_storage_reference(existing_dataset)
            if existing_dataset
            else ""
        )
        existing_dataframe = None
        existing_summary = pd.DataFrame()
        storage_result = None
        existing_row_count = 0
        schema_column_mapping = {}
        if existing_dataset and storage.is_directory_reference(existing_reference):
            from app.modules.datasets.services.connector_partition_merge import merge_connector_partitions
            try:
                merged_dataframe, storage_result, schema_column_mapping, existing_row_count = merge_connector_partitions(
                    connection, dataframe, {**parse_source_connection_config(existing_dataset.source_config), **report_config}, existing_reference, storage,
                    heartbeat=heartbeat, enforce_ingestion_limit=retention_dataset is None,
                )
                staged_partition_dir = storage_result["partition_dir"]
                if retention_dataset is None:
                    check_table_shape(storage_result["hot_row_count"] + storage_result["historical_summary_row_count"],
                                      storage_result["column_count"])
            except HTTPException as error:
                if error.status_code != 404:
                    raise
        elif existing_dataset:
            try:
                _, existing_dataframe = load_dataset_file(existing_reference, existing_dataset.file_name, existing=True)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
                # The catalog row can outlive local/remote storage after an
                # interrupted deployment. Rebuild it from the next sync.
                existing_dataframe = None
                existing_summary = pd.DataFrame()

        # Normalize dynamic values before deduplication. Older connector
        # partitions and provider aliases can contain dict/list values in an
        # identity column, which pandas cannot hash during drop_duplicates.
        if storage_result is None:
            existing_dataframe = normalize_connector_row_schema(existing_dataframe, connection.source_type, sync_resource)
            schema_column_mapping = existing_dataframe.attrs.get(COLUMN_MAPPING_ATTR, {}) if isinstance(existing_dataframe, pd.DataFrame) else {}
            existing_dataframe = normalize_connector_dataframe_for_parquet(existing_dataframe)
            existing_row_count = len(existing_dataframe) if existing_dataframe is not None else 0
        dataframe = normalize_connector_dataframe_for_parquet(
            dataframe
        )
        if connection.source_type == "sage":
            existing_summary = strip_sage_metadata_columns(
                existing_summary
            )
            if not existing_summary.empty:
                existing_summary = (
                    existing_summary
                    .drop_duplicates(keep="last")
                    .reset_index(drop=True)
                )
        fetched_row_count = len(dataframe)
        storage_migration_required = bool(
            existing_dataset
            and not storage.is_directory_reference(existing_reference)
        )

        if dataframe.empty and storage_result is None:
            if not existing_dataset:
                start_date = report_config.get("start_date")
                end_date = report_config.get("end_date")
                period = (
                    f" from {start_date} through {end_date}"
                    if start_date and end_date
                    else " for the selected sync period"
                )
                property_context = ""
                if connection.source_type == "google_search_console":
                    property_url = str(
                        report_config.get("site_url") or ""
                    ).strip()
                    if property_url:
                        property_context = (
                            f" for property {property_url}"
                        )
                raise ConnectorNoData(
                    f"{connection.source_type.replace('_', ' ').title()} "
                    f"returned no records{property_context}{period}. Verify that the connected "
                    "account contains data in this range."
                )
            dataframe = existing_dataframe

        if storage_result is None:
            merged_dataframe = merge_connector_dataframes(existing_dataframe, dataframe, connection.source_type, report_config)
            if connection.source_type == "sage":
                merged_dataframe = deduplicate_sage_dataframe(merged_dataframe, report_config)
        base_filename = build_connector_dataset_filename(
            connection.source_type,
            report_config,
        )
        upload_filename = (
            os.path.splitext(
                sanitize_upload_filename(base_filename)
            )[0]
            + ".parquet"
        )
        try:
            if storage_result is None:
                revision_dir = None
                if retention_dataset is not None and not storage.is_remote:
                    revision_dir = f"{build_connector_partition_dir(connection)}.revision-{uuid.uuid4().hex}"
                storage_result = write_connector_monthly_partitions(
                    merged_dataframe, connection, report_config, existing_summary=existing_summary, partition_dir=revision_dir,
                    enforce_ingestion_limit=retention_dataset is None,
                )
        except IngestionLimitExceeded:
            raise
        except ImportError as error:
            raise ConnectorUnavailable(
                "Connector dataset storage requires the pyarrow package"
            ) from error
        except Exception as error:
            logger.exception(
                "Connector Parquet write failed",
                extra={
                    "connection_id": getattr(connection, "id", None),
                    "source_type": getattr(connection, "source_type", None),
                    "row_count": len(merged_dataframe),
                    "column_count": len(merged_dataframe.columns),
                },
            )
            error_detail = " ".join(str(error).split())
            if len(error_detail) > 280:
                error_detail = f"{error_detail[:277]}..."
            detail_suffix = (
                f": {error_detail}"
                if error_detail
                else f": {type(error).__name__}"
            )
            raise ConnectorUnavailable(
                "Connector data could not be stored as Parquet"
                f"{detail_suffix}"
            ) from error
        local_partition_dir = storage_result["partition_dir"]
        if retention_dataset is not None and not storage.is_remote:
            # The new partition directory is already unique. Copying it into
            # its own subtree and removing staging would remove the live data.
            file_path = local_partition_dir
        else:
            file_path = storage.put_directory(local_partition_dir, key_prefix=build_connector_storage_prefix(connection))
        storage_provider = (
            storage.config.provider
            if storage.is_remote
            else None
        )
        stored_file_path = (
            storage.reference_key(file_path)
            if storage.is_remote
            else file_path
        )
        if file_path != local_partition_dir:
            remove_dataset_file(local_partition_dir)

        storage_key = stored_file_path
        historical_summary_files = []
        for local_path in storage_result[
            "historical_partition_paths"
        ]:
            relative_path = os.path.relpath(
                local_path,
                local_partition_dir,
            ).replace(os.sep, "/")
            historical_summary_files.append(
                f"{storage_key.rstrip('/')}/{relative_path}"
                if storage.is_remote
                else local_path
            )
        historical_directory = (
            f"{storage_key.rstrip('/')}/{CONNECTOR_HISTORICAL_DIRECTORY}/"
            if storage.is_remote
            else os.path.join(
                storage_key,
                CONNECTOR_HISTORICAL_DIRECTORY,
            )
        )

        merged_report_config = {
            **report_config,
            "incremental_sync": bool(existing_dataset),
            "source_columns": [
                str(column)
                for column in merged_dataframe.columns
            ],
            "source_schema": {
                str(column): str(merged_dataframe[column].dtype)
                for column in merged_dataframe.columns
            },
            "fetched_row_count": fetched_row_count,
            "row_count": (
                storage_result["hot_row_count"]
                + storage_result["historical_summary_row_count"]
            ),
            "added_row_count": (
                0
                if storage_migration_required
                else (
                    max(0, storage_result["hot_row_count"] - existing_row_count)
                )
            ),
            "stored_file_format": "parquet",
            "partitioned_storage": "monthly_raw",
            "partition_directory": storage_key,
            "partition_date_column": storage_result["date_column"],
            "hot_months": CONNECTOR_HOT_MONTHS,
            "retention_years": CONNECTOR_DATA_RETENTION_YEARS,
            "retention_months": CONNECTOR_DATA_RETENTION_MONTHS,
            "retention_cutoff_month": connector_retention_cutoff_month(),
            "retention_cutoff_date": connector_retention_cutoff_date().isoformat(),
            "partition_count": storage_result["hot_partition_count"],
            "hot_partition_count": storage_result["hot_partition_count"],
            "historical_directory": historical_directory,
            "historical_summary_files": historical_summary_files,
            "historical_summary_file": (
                historical_summary_files[0]
                if historical_summary_files
                else None
            ),
            "historical_partition_count": storage_result[
                "historical_partition_count"
            ],
            "historical_summary_row_count": storage_result[
                "historical_summary_row_count"
            ],
        }
        next_source_config = {
            "connection_id": connection.id,
            "ingestion_mode": "connector_sync",
            **merged_report_config,
        }
        if sync_resource:
            next_source_config["resource_type"] = sync_resource
        if existing_dataset:
            previous_source_config = parse_source_connection_config(
                existing_dataset.source_config
            )
            previous_source_config = remap_connector_metric_config(previous_source_config, schema_column_mapping)
            if (
                connection.source_type == "lightspeed_x"
                and not next_source_config.get("currency_source")
                and previous_source_config.get("currency_source") == "retailer.currency.code"
                and previous_source_config.get("domain_prefix")
                and previous_source_config.get("domain_prefix") == next_source_config.get("domain_prefix")
            ):
                for key in ("retailer_currency", "currency_source"):
                    next_source_config[key] = previous_source_config.get(key)
            if DATASET_SELECTED_METRICS_KEY in previous_source_config:
                next_source_config[DATASET_SELECTED_METRICS_KEY] = (
                    previous_source_config[DATASET_SELECTED_METRICS_KEY]
                )
            for key in (
                DATASET_METRIC_DECISIONS_KEY,
                DATASET_METRIC_OBJECTIVE_KEY,
                CURATED_SELECTION_KEY,
                SCHEMA_VERSION_KEY,
                SELECTION_PROVENANCE_KEY,
                "metric_defaults_candidate",
            ):
                if key in previous_source_config:
                    next_source_config[key] = previous_source_config[key]
        source_config = json.dumps(
            next_source_config,
            sort_keys=True,
        )

        if existing_dataset:
            dataset = existing_dataset
            # Any later connector sync changes the analytical source. Do not
            # serve an analysis generated from the previous snapshot.
            db.query(DatasetAnalysis).filter(
                DatasetAnalysis.dataset_id == dataset.id,
            ).delete(synchronize_session=False)
            if (
                dataset.file_path != stored_file_path
                or dataset.storage_provider != storage_provider
            ):
                replaced_file_path = existing_reference
            dataset.file_name = upload_filename
            dataset.file_path = stored_file_path
            dataset.storage_provider = storage_provider
            dataset.source_config = source_config
            dataset.row_count = (
                storage_result["hot_row_count"]
                + storage_result["historical_summary_row_count"]
            )
            dataset.column_count = storage_result["column_count"]
        else:
            dataset = Dataset(
                user_id=connection.user_id,
                workspace_id=connection.workspace_id,
                source_type=connection.source_type,
                source_config=source_config,
                file_name=upload_filename,
                file_path=stored_file_path,
                storage_provider=storage_provider,
                row_count=(
                    storage_result["hot_row_count"]
                    + storage_result["historical_summary_row_count"]
                ),
                column_count=storage_result["column_count"],
            )
            initialize_curated_selection(dataset, merged_dataframe)
            db.add(dataset)

        if connection.source_type == "google_search_console":
            connection_config = parse_schedule_config(
                connection.connection_config
            )
            connection_config[INITIAL_CONNECTOR_SYNC_COMPLETED_KEY] = True
            connection.connection_config = json.dumps(
                connection_config,
                sort_keys=True,
            )
        connection.status = "connected"
        connection.last_synced_at = utc_now()
        connection.authorization_error = None
        connection.authorization_error_at = None
        connection.authorization_notification_error = None
        connection.authorization_notification_sent_at = None
        db.flush()
        return dataset, merged_report_config, file_path, replaced_file_path
    except Exception:
        if file_path:
            remove_dataset_file(file_path)
        if staged_partition_dir and staged_partition_dir != file_path:
            remove_dataset_file(staged_partition_dir)
        raise


def connector_dataset_requires_retention_cleanup(
    dataset,
) -> bool:
    """Check partition metadata without rewriting an active connector dataset."""
    source_config = parse_source_connection_config(
        dataset.source_config
    )
    date_column = source_config.get("partition_date_column")
    storage = get_object_storage()

    dataset_reference = get_dataset_storage_reference(dataset)
    if storage.is_directory_reference(dataset_reference):
        with storage.materialize(dataset_reference) as local_partition_dir:
            if not source_config.get("retention_cutoff_date"):
                return True
            for path in list_connector_raw_partition_paths(
                local_partition_dir
            ):
                filename = Path(path).name
                month = filename.removeprefix("month=").removesuffix(
                    ".parquet"
                )
                if month and has_expired_connector_month(month):
                    return True
                if month == connector_retention_cutoff_month():
                    boundary = pd.read_parquet(path)
                    column = date_column or find_connector_partition_date_column(boundary, source_config)
                    if len(filter_connector_dataframe_by_retention(boundary, column)) < len(boundary):
                        return True

            historical_dir = build_connector_historical_dir(
                local_partition_dir
            )
            historical_paths = (
                sorted(
                    path
                    for path in Path(historical_dir).glob("year=*.parquet")
                    if path.is_file()
                )
                if os.path.isdir(historical_dir)
                else []
            )
            legacy_path = build_connector_legacy_summary_path(
                local_partition_dir
            )
            if os.path.isfile(legacy_path):
                historical_paths.append(Path(legacy_path))
            if not historical_paths:
                return False

            summary = pd.concat(
                [pd.read_parquet(path) for path in historical_paths],
                ignore_index=True,
                sort=False,
            )
            if SUMMARY_MONTH_COLUMN not in summary.columns:
                return False
            return len(filter_connector_summary_by_retention(summary, SUMMARY_MONTH_COLUMN)) < len(summary)

    if not date_column:
        created_at = dataset.created_at
        return bool(
            created_at
            and created_at.date()
            < connector_retention_cutoff_date()
        )

    with storage.materialize(dataset_reference) as local_file_path:
        try:
            dataframe = load_dataset_file(
                local_file_path,
                dataset.file_name,
                existing=True,
            )[1]
        except (FileNotFoundError, OSError, ValueError):
            return False
    if date_column not in dataframe.columns:
        return False
    parsed_dates = pd.to_datetime(
        dataframe[date_column],
        errors="coerce",
        utc=True,
        format="mixed",
    )
    return bool((parsed_dates < pd.Timestamp(connector_retention_cutoff_date(), tz="UTC")).any())


def purge_expired_connector_dataset(
    db,
    connection,
    dataset=None,
    *,
    heartbeat=None,
):
    """Rewrite a connector dataset when its three-year boundary is crossed."""
    dataset = dataset if dataset is not None else find_connector_dataset(db, connection)
    if not dataset or not connector_dataset_requires_retention_cleanup(dataset):
        return None

    previous_connection_state = {
        field: getattr(connection, field)
        for field in (
            "status", "last_synced_at", "connection_config", "authorization_error",
            "authorization_error_at", "authorization_notification_error",
            "authorization_notification_sent_at",
        )
        if hasattr(connection, field)
    }
    # Retention can remove joins shared with an otherwise unrelated dataset deletion.
    lock_workspace_queue(db, connection.workspace_id or connection.user_id)
    derived_references = cleanup_deleted_dataset_join_caches(db, dataset)
    source_config = parse_source_connection_config(
        dataset.source_config
    )
    _, report_config, _file_path, replaced_file_path = (
        persist_connector_dataframe(
            db,
            connection,
            pd.DataFrame(),
            source_config,
            **({"heartbeat": heartbeat} if heartbeat else {}),
            retention_dataset=dataset,
        )
    )
    # Retention maintenance is not a source sync and must not move the
    # connector's next scheduled sync window.
    for field, value in previous_connection_state.items():
        setattr(connection, field, value)
    db.flush()
    return {
        "dataset_id": dataset.id,
        "deleted_before_month": report_config.get(
            "retention_cutoff_month",
            connector_retention_cutoff_month(),
        ),
        "deleted_before_date": connector_retention_cutoff_date().isoformat(),
        "replaced_file_path": replaced_file_path,
        "derived_file_references": derived_references,
    }


def remove_retention_replaced_files(result):
    """Remove old storage only after its database references are committed."""
    remove_dataset_file(result["replaced_file_path"])
    for reference in result.get("derived_file_references", []):
        remove_dataset_file(reference)


def sweep_connector_retention(heartbeat=None):
    """Apply retention to every connector object, independent of sync settings."""
    cleaned = 0
    with SessionLocal() as db:
        connection_ids = [row.id for row in db.query(DataSourceConnection.id).all()]
    for connection_id in connection_ids:
        if heartbeat:
            heartbeat()
        with SessionLocal() as db:
            connection = db.get(DataSourceConnection, connection_id)
            if connection is None or get_active_ingestion_job(db, connection_id):
                continue
            try:
                lock_workspace_queue(db, connection.workspace_id or connection.user_id)
                lock_connection_for_enqueue(db, connection)
                db.refresh(connection)
                if get_active_ingestion_job(db, connection_id):
                    continue
                results = []
                for dataset in find_connector_datasets(db, connection):
                    if heartbeat:
                        heartbeat()
                    result = purge_expired_connector_dataset(db, connection, dataset, **({"heartbeat": heartbeat} if heartbeat else {}))
                    if result:
                        results.append(result)
                db.commit()
                for result in results:
                    remove_retention_replaced_files(result)
                    cleaned += 1
            except Exception:
                db.rollback()
                logger.exception("Independent connector retention sweep failed", extra={"connection_id": connection_id})
    return cleaned


def run_data_source_sync(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    with connector_fetch_budget():
        return _run_data_source_sync(db, connection, payload)


def _run_data_source_sync(db, connection, payload):
    require_source_connection_sync_config(connection)

    if connection.source_type == "google_analytics":
        return [run_google_analytics_sync(db, connection, payload)]

    if connection.source_type == "hubspot":
        return run_hubspot_sync(db, connection, payload)

    if connection.source_type == "quickbooks":
        return run_quickbooks_sync(db, connection, payload)

    if connection.source_type == "freshbooks":
        return run_freshbooks_sync(db, connection, payload)

    if connection.source_type == "sage":
        return run_sage_sync(db, connection, payload)

    if connection.source_type == "zoho_books":
        return run_zoho_books_sync(db, connection, payload)

    if connection.source_type == "xero":
        return run_xero_sync(db, connection, payload)

    if connection.source_type == "salesforce":
        return run_salesforce_sync(db, connection, payload)

    if connection.source_type == "lightspeed_x":
        return run_lightspeed_x_sync(db, connection, payload)

    if connection.source_type in {"lightspeed_k", "lightspeed_o"}:
        return run_lightspeed_resource_sync(
            db,
            connection,
            payload,
            connection.source_type,
        )

    if connection.source_type not in IMPLEMENTED_CONNECTOR_TYPES:
        raise ConnectorUnavailable(
            f"{connection.source_type} connector does not have a dataset adapter yet"
        )

    start_date, end_date = get_incremental_sync_window(
        connection,
        payload,
    )
    dataframe, report_config = load_connector_dataframe(
        db,
        connection,
        start_date,
        end_date,
    )
    return [
        persist_connector_dataframe(
            db,
            connection,
            dataframe,
            report_config,
        )
    ]


def run_data_source_sync_with_oauth_retry(
    db,
    connection,
    payload: DataSourceConnectionSync,
):
    """Retry one provider-reported OAuth expiry after forcing a refresh."""
    try:
        return run_data_source_sync(db, connection, payload)
    except (
        GoogleAnalyticsConnectorUnavailable,
        ConnectorUnavailable,
        OAuthProviderUnavailable,
    ) as error:
        if not connector_requires_reauthorization(
            connection.source_type,
            error,
        ):
            raise

        db.rollback()
        if not refresh_oauth_access_token_if_due(
            db,
            connection,
            force_refresh=True,
        ):
            raise
        return run_data_source_sync(db, connection, payload)


def _build_connector_sync_job_result(
    db,
    connection,
    sync_results,
):
    datasets = []
    for dataset, report_config, _file_path, replaced_file_path in sync_results:
        remove_dataset_file(replaced_file_path)
        db.refresh(dataset)
        datasets.append({
            "dataset_id": dataset.id,
            "workspace_id": dataset.workspace_id,
            **build_dataset_source_metadata(dataset),
            "file_name": connector_dataset_display_name(dataset),
            "file_path": dataset.file_path,
            "row_count": dataset.row_count,
            "column_count": dataset.column_count,
            "report": report_config,
        })

    if not datasets:
        raise ConnectorUnavailable(
            "Connector sync completed without producing a dataset"
        )

    return {
        "connection_id": connection.id,
        **datasets[0],
        "datasets": datasets,
    }


def _set_ingestion_job_result(
    db,
    job_id: int,
    status: str,
    result: dict | None = None,
    error_message: str | None = None,
):
    job = (
        db.query(DataIngestionJob)
        .filter(DataIngestionJob.id == job_id)
        .first()
    )
    if not job:
        return
    result_message = (
        str(result.get("message") or "").strip()
        if status == INGESTION_JOB_NO_DATA and isinstance(result, dict)
        else ""
    )
    job.status = status
    job.result_payload = (
        json.dumps(result, default=str, sort_keys=True)
        if result is not None
        else None
    )
    job.error_message = (
        str(error_message or result_message)[:1000]
        if error_message or result_message
        else None
    )
    job.completed_at = utc_now()
    db.commit()


def _persist_ingestion_job_failure(
    db,
    job_id: int,
    error: Exception,
    mark_authorization_failure: bool = False,
):
    db.rollback()
    job = (
        db.query(DataIngestionJob)
        .filter(DataIngestionJob.id == job_id)
        .first()
    )
    if not job:
        return

    connection = (
        db.query(DataSourceConnection)
        .filter(DataSourceConnection.id == job.connection_id)
        .first()
    )
    if connection and mark_authorization_failure:
        mark_connection_authorization_failed(connection, error)
    if connection and job.job_type == RANGE_SYNC_JOB_TYPE:
        restore_connector_range_watermark(connection, failed=True)
    if connection and job.job_type in {
        INITIAL_CONNECTOR_INITIAL_JOB_TYPE,
        INITIAL_CONNECTOR_BACKFILL_JOB_TYPE,
    }:
        set_initial_connector_sync_status(
            connection,
            INITIAL_CONNECTOR_SYNC_FAILED,
            error,
        )
        if job.job_type == INITIAL_CONNECTOR_BACKFILL_JOB_TYPE:
            recent = parse_schedule_config(connection.connection_config).get("_initial_connector_recent_synced_at")
            if recent:
                connection.last_synced_at = datetime.fromisoformat(recent)

    job.status = INGESTION_JOB_FAILED
    job.error_message = (
        "Import exceeded its memory limit. Try a smaller file, a shorter date range, or fewer columns."
        if isinstance(error, MemoryError) else str(error)[:1000]
    )
    job.completed_at = utc_now()
    db.commit()

    if connection and mark_authorization_failure:
        try:
            notify_workspace_owner_of_authorization_failure(
                db,
                connection,
            )
        except Exception:
            logger.exception(
                "Failed to notify workspace owner about connector job authorization failure",
                extra={"connection_id": connection.id},
            )


def _fail_pending_connector_children(db, parent_job_id: int, error: Exception):
    children = (
        db.query(DataIngestionJob)
        .filter(
            DataIngestionJob.parent_job_id == parent_job_id,
            DataIngestionJob.status.in_({
                INGESTION_JOB_QUEUED,
                INGESTION_JOB_RUNNING,
            }),
        )
        .all()
    )
    for child in children:
        child.status = INGESTION_JOB_FAILED
        child.error_message = str(error)[:1000]
        child.completed_at = utc_now()
    db.commit()


def _build_parent_connector_job_result(
    connection,
    children,
):
    datasets = []
    child_summaries = []
    failed_children = []
    for child in children:
        child_result = None
        try:
            parsed_result = json.loads(child.result_payload or "null")
            if isinstance(parsed_result, dict):
                child_result = parsed_result
        except (TypeError, json.JSONDecodeError):
            child_result = None

        if child_result and isinstance(child_result.get("datasets"), list):
            datasets.extend(child_result["datasets"])
        if child.status == INGESTION_JOB_FAILED:
            failed_children.append(child)
        child_summaries.append({
            "id": child.id,
            "object_type": child.object_type,
            "status": child.status,
            "error_message": child.error_message,
            "dataset_ids": [
                item.get("dataset_id")
                for item in (child_result or {}).get("datasets", [])
                if isinstance(item, dict) and item.get("dataset_id") is not None
            ],
        })

    return {
        "connection_id": connection.id,
        "datasets": datasets,
        "child_jobs": child_summaries,
        "failed_object_types": [
            child.object_type
            for child in failed_children
        ],
        "partial": bool(failed_children and datasets),
    }, failed_children


def run_connector_object_ingestion_job(job_id: int):
    """Run one object from a multi-object connector parent independently."""
    db = SessionLocal()
    application_context = ExitStack()
    connection = None
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.id == job_id)
            .first()
        )
        if not job or job.status != INGESTION_JOB_QUEUED:
            return
        application_context.enter_context(workspace_application_scope(job.workspace_id or job.user_id, db))
        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == job.connection_id)
            .first()
        )
        if not connection:
            raise ConnectorUnavailable(
                "The connector connection no longer exists"
            )

        if not claim_ingestion_job(db, job):
            return

        try:
            payload_data = json.loads(job.request_payload or "{}")
        except (TypeError, json.JSONDecodeError) as error:
            raise ConnectorUnavailable(
                "Connector object ingestion request is invalid"
            ) from error
        payload = DataSourceConnectionSync(**payload_data)

        source = get_dataset_source(connection.source_type)
        if source and source.get("connection_type") == "oauth":
            refresh_oauth_access_token_if_due(db, connection)

        sync_results = run_data_source_sync_with_oauth_retry(
            db,
            connection,
            payload,
        )
        db.commit()
        result = _build_connector_sync_job_result(
            db,
            connection,
            sync_results,
        )
        _set_ingestion_job_result(
            db,
            job_id,
            INGESTION_JOB_SUCCEEDED,
            result=result,
        )
    except ConnectorNoData as error:
        db.rollback()
        _set_ingestion_job_result(
            db,
            job_id,
            INGESTION_JOB_NO_DATA,
            result={
                "connection_id": getattr(connection, "id", None),
                "object_type": getattr(
                    locals().get("job"),
                    "object_type",
                    None,
                ),
                "status": INGESTION_JOB_NO_DATA,
                "message": str(error),
                "datasets": [],
            },
        )
    except (
        GoogleAnalyticsConnectorUnavailable,
        ConnectorUnavailable,
        OAuthProviderUnavailable,
    ) as error:
        mark_auth_failure = bool(
            connection
            and connector_requires_reauthorization(
                connection.source_type,
                error,
            )
            and not connection.authorization_error
        )
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
            mark_authorization_failure=mark_auth_failure,
        )
    except Exception as error:
        logger.exception(
            "Connector object ingestion job failed unexpectedly",
            extra={"job_id": job_id},
        )
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
        )
    finally:
        application_context.close()
        db.close()


def run_connector_parent_ingestion_job(job_id: int):
    """Run and aggregate child object jobs without rolling back their data."""
    db = SessionLocal()
    application_context = ExitStack()
    connection = None
    initial_sync_required = False
    initial_backfill_job = False
    range_sync_job = False
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.id == job_id)
            .first()
        )
        if not job or job.status != INGESTION_JOB_QUEUED:
            return
        application_context.enter_context(workspace_application_scope(job.workspace_id or job.user_id, db))
        child_ids = [
            child.id
            for child in (
                db.query(DataIngestionJob)
                .filter(DataIngestionJob.parent_job_id == job.id)
                .order_by(DataIngestionJob.id.asc())
                .all()
            )
        ]
        if not child_ids:
            raise ConnectorUnavailable(
                "Multi-object connector run has no object jobs"
            )

        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == job.connection_id)
            .first()
        )
        if not connection:
            raise ConnectorUnavailable(
                "The connector connection no longer exists"
            )

        if not claim_ingestion_job(db, job):
            return

        try:
            payload_data = json.loads(job.request_payload or "{}")
        except (TypeError, json.JSONDecodeError) as error:
            raise ConnectorUnavailable(
                "Connector ingestion request is invalid"
            ) from error
        payload = DataSourceConnectionSync(**payload_data)
        range_sync_job = job.job_type == RANGE_SYNC_JOB_TYPE
        payload = bound_connector_range_job(db, connection, job, payload)
        range_sync_job = job.job_type == RANGE_SYNC_JOB_TYPE
        initial_import_job = (
            job.job_type == INITIAL_CONNECTOR_INITIAL_JOB_TYPE
        )
        initial_backfill_job = (
            job.job_type == INITIAL_CONNECTOR_BACKFILL_JOB_TYPE
        )
        initial_sync_required = (
            initial_import_job
            or (
                not payload.advanced_date_range
                and payload.start_date is None
                and payload.end_date is None
                and (
                    initial_connector_sync_is_required(db, connection)
                    or initial_connector_backfill_is_required(connection)
                )
            )
        )
        if initial_backfill_job:
            payload = bound_connector_backfill_job(db, connection, job)
            set_initial_connector_sync_status(
                connection,
                INITIAL_CONNECTOR_SYNC_BACKFILL,
            )
            db.commit()
            initial_sync_required = False
        elif initial_sync_required:
            set_initial_connector_sync_status(
                connection,
                INITIAL_CONNECTOR_SYNC_INITIAL,
            )
            db.commit()

        source = get_dataset_source(connection.source_type)
        if source and source.get("connection_type") == "oauth":
            refresh_oauth_access_token_if_due(db, connection)

        try:
            retention_result = purge_expired_connector_dataset(
                db,
                connection,
            )
            if retention_result:
                db.commit()
                remove_retention_replaced_files(retention_result)
        except Exception:
            db.rollback()
            logger.exception(
                "Connector retention cleanup failed before multi-object ingestion",
                extra={"connection_id": connection.id},
            )

        for child_id in child_ids:
            # Each child opens its own session and commits its dataset before
            # the next object runs, so one provider failure cannot undo prior
            # successful objects.
            run_connector_object_ingestion_job(child_id)

        db.expire_all()
        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == job.connection_id)
            .first()
        )
        children = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.parent_job_id == job.id)
            .order_by(DataIngestionJob.id.asc())
            .all()
        )
        result, failed_children = _build_parent_connector_job_result(
            connection,
            children,
        )
        has_datasets = bool(result["datasets"])
        if failed_children:
            error_message = (
                "One or more connector objects failed: "
                + ", ".join(
                    f"{child.object_type or 'object'}: "
                    f"{child.error_message or 'unknown error'}"
                    for child in failed_children
                )
            )
            if range_sync_job:
                restore_connector_range_watermark(connection, failed=True)
            if initial_sync_required or initial_backfill_job:
                if initial_backfill_job:
                    recent = parse_schedule_config(connection.connection_config).get("_initial_connector_recent_synced_at")
                    if recent:
                        connection.last_synced_at = datetime.fromisoformat(recent)
                set_initial_connector_sync_status(
                    connection,
                    INITIAL_CONNECTOR_SYNC_FAILED,
                    error_message,
                )
                db.commit()
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_FAILED,
                result=result,
                error_message=error_message,
            )
            return

        status = (
            INGESTION_JOB_SUCCEEDED
            if has_datasets
            else INGESTION_JOB_NO_DATA
        )
        _set_ingestion_job_result(
            db,
            job_id,
            status,
            result=result,
        )
        if range_sync_job:
            complete_connector_range_chunk(db, connection, payload)
        elif initial_backfill_job:
            complete_connector_backfill_chunk(db, connection, payload)
        elif initial_sync_required:
            if initial_connector_backfill_enabled(connection.source_type):
                queue_connector_initial_backfill(None, connection.id)
            else:
                set_initial_connector_sync_status(
                    connection,
                    INITIAL_CONNECTOR_SYNC_COMPLETE,
                )
                db.commit()
                queue_connector_initial_analysis(None, connection.id)
    except ConnectorNoData as error:
        if connection and (initial_backfill_job or range_sync_job):
            for child in db.query(DataIngestionJob).filter_by(parent_job_id=job_id).all():
                child.status = INGESTION_JOB_NO_DATA
                child.completed_at = utc_now()
            _set_ingestion_job_result(db, job_id, INGESTION_JOB_NO_DATA,
                                      result={"connection_id": connection.id, "datasets": [], "message": str(error)})
            if range_sync_job:
                complete_connector_range_chunk(db, connection, payload)
            else:
                complete_connector_backfill_chunk(db, connection, payload)
        else:
            _persist_ingestion_job_failure(db, job_id, error)
    except (
        GoogleAnalyticsConnectorUnavailable,
        ConnectorUnavailable,
        OAuthProviderUnavailable,
    ) as error:
        _fail_pending_connector_children(db, job_id, error)
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
            mark_authorization_failure=bool(
                connection
                and connector_requires_reauthorization(
                    connection.source_type,
                    error,
                )
            ),
        )
    except Exception as error:
        logger.exception(
            "Multi-object connector ingestion job failed unexpectedly",
            extra={"job_id": job_id},
        )
        _fail_pending_connector_children(db, job_id, error)
        _persist_ingestion_job_failure(db, job_id, error)
    finally:
        application_context.close()
        db.close()


def run_connector_ingestion_job(job_id: int):
    """Run one connector sync outside the request and scheduler lifecycles."""
    db = SessionLocal()
    application_context = ExitStack()
    connection = None
    initial_sync_required = False
    initial_backfill_job = False
    range_sync_job = False
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.id == job_id)
            .first()
        )
        if not job or job.status != INGESTION_JOB_QUEUED:
            return
        application_context.enter_context(workspace_application_scope(job.workspace_id or job.user_id, db))

        if job.parent_job_id is not None:
            db.close()
            run_connector_object_ingestion_job(job_id)
            return
        if (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.parent_job_id == job.id)
            .count()
        ):
            db.close()
            run_connector_parent_ingestion_job(job_id)
            return

        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == job.connection_id)
            .first()
        )
        if not connection:
            raise ConnectorUnavailable(
                "The connector connection no longer exists"
            )

        if not claim_ingestion_job(db, job):
            return

        try:
            payload_data = json.loads(job.request_payload or "{}")
        except (TypeError, json.JSONDecodeError) as error:
            raise ConnectorUnavailable(
                "Connector ingestion request is invalid"
            ) from error
        payload = DataSourceConnectionSync(**payload_data)
        range_sync_job = job.job_type == RANGE_SYNC_JOB_TYPE
        payload = bound_connector_range_job(db, connection, job, payload)
        range_sync_job = job.job_type == RANGE_SYNC_JOB_TYPE
        initial_import_job = (
            job.job_type == INITIAL_CONNECTOR_INITIAL_JOB_TYPE
        )
        initial_backfill_job = (
            job.job_type == INITIAL_CONNECTOR_BACKFILL_JOB_TYPE
        )

        initial_sync_required = (
            initial_import_job
            or (
                not payload.advanced_date_range
                and payload.start_date is None
                and payload.end_date is None
                and (
                    initial_connector_sync_is_required(db, connection)
                    or initial_connector_backfill_is_required(connection)
                )
            )
        )
        if initial_backfill_job:
            payload = bound_connector_backfill_job(db, connection, job)
            set_initial_connector_sync_status(
                connection,
                INITIAL_CONNECTOR_SYNC_BACKFILL,
            )
            db.commit()
        elif initial_sync_required:
            set_initial_connector_sync_status(
                connection,
                INITIAL_CONNECTOR_SYNC_INITIAL,
            )
            db.commit()

        # Explicit initial jobs own their phase. A normal scheduled job can
        # still discover an uninitialized connection, so it uses the same
        # transition logic below.
        if initial_backfill_job:
            initial_sync_required = False

        source = get_dataset_source(connection.source_type)
        if source and source.get("connection_type") == "oauth":
            refresh_oauth_access_token_if_due(
                db,
                connection,
            )

        try:
            retention_result = purge_expired_connector_dataset(
                db,
                connection,
            )
            if retention_result:
                db.commit()
                remove_retention_replaced_files(retention_result)
        except Exception:
            db.rollback()
            logger.exception(
                "Connector retention cleanup failed before ingestion",
                extra={"connection_id": connection.id},
            )

        sync_results = run_data_source_sync_with_oauth_retry(
            db,
            connection,
            payload,
        )
        db.commit()
        result = _build_connector_sync_job_result(
            db,
            connection,
            sync_results,
        )

        if range_sync_job:
            _set_ingestion_job_result(db, job_id, INGESTION_JOB_SUCCEEDED, result=result)
            complete_connector_range_chunk(db, connection, payload)
        elif initial_backfill_job:
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_SUCCEEDED,
                result=result,
            )
            complete_connector_backfill_chunk(db, connection, payload)
        elif initial_sync_required:
            # Commit the first phase and its job before launching backfill so
            # the latest data is available and the UI can show progress for
            # the separate historical job.
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_SUCCEEDED,
                result=result,
            )
            if initial_connector_backfill_enabled(connection.source_type):
                queue_connector_initial_backfill(None, connection.id)
            else:
                set_initial_connector_sync_status(
                    connection,
                    INITIAL_CONNECTOR_SYNC_COMPLETE,
                )
                db.commit()
                queue_connector_initial_analysis(None, connection.id)
        else:
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_SUCCEEDED,
                result=result,
            )
    except ConnectorNoData as error:
        if range_sync_job and connection:
            db.rollback()
            _set_ingestion_job_result(db, job_id, INGESTION_JOB_NO_DATA, result={
                "connection_id": connection.id, "datasets": [], "message": str(error),
            })
            complete_connector_range_chunk(db, connection, payload)
        elif initial_sync_required and connection:
            db.rollback()
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_NO_DATA,
                result={
                    "connection_id": getattr(connection, "id", None),
                    "status": INGESTION_JOB_NO_DATA,
                    "message": str(error),
                    "datasets": [],
                },
            )
            set_initial_connector_sync_message(
                connection,
                str(error),
            )
            db.commit()
            if initial_connector_backfill_enabled(connection.source_type):
                queue_connector_initial_backfill(None, connection.id)
            else:
                current_connection = (
                    db.query(DataSourceConnection)
                    .filter(DataSourceConnection.id == connection.id)
                    .first()
                )
                if current_connection:
                    set_initial_connector_sync_status(
                        current_connection,
                        INITIAL_CONNECTOR_SYNC_COMPLETE,
                    )
                    set_initial_connector_sync_message(
                        current_connection,
                        str(error),
                    )
                    db.commit()
                queue_connector_initial_analysis(None, connection.id)
        elif initial_backfill_job and connection:
            db.rollback()
            current_connection = (
                db.query(DataSourceConnection)
                .filter(DataSourceConnection.id == connection.id)
                .first()
            )
            if current_connection:
                set_initial_connector_sync_message(
                    current_connection,
                    str(error),
                )
                db.commit()
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_NO_DATA,
                result={
                    "connection_id": getattr(connection, "id", None),
                    "status": INGESTION_JOB_NO_DATA,
                    "message": str(error),
                    "datasets": [],
                },
            )
            if current_connection:
                complete_connector_backfill_chunk(db, current_connection, payload)
            return
        else:
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_NO_DATA,
                result={
                    "connection_id": getattr(connection, "id", None),
                    "status": INGESTION_JOB_NO_DATA,
                    "message": str(error),
                    "datasets": [],
                },
            )
        return
    except (
        GoogleAnalyticsConnectorUnavailable,
        ConnectorUnavailable,
        OAuthProviderUnavailable,
    ) as error:
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
            mark_authorization_failure=bool(
                connection
                and connector_requires_reauthorization(
                    connection.source_type,
                    error,
                )
            ),
        )
    except Exception as error:
        logger.exception(
            "Connector ingestion job failed unexpectedly",
            extra={"job_id": job_id},
        )
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
        )
    finally:
        application_context.close()
        db.close()


def _set_dataset_analysis_record(
    db,
    record,
    status: str,
    result: dict | None = None,
    error_message: str | None = None,
):
    record.status = status
    record.result_payload = (
        json.dumps(result, default=str, sort_keys=True)
        if result is not None
        else None
    )
    record.error_message = (
        str(error_message)[:1000]
        if error_message
        else None
    )
    if status == CONNECTOR_ANALYSIS_RUNNING:
        record.started_at = utc_now()
    if status in {
        CONNECTOR_ANALYSIS_COMPLETE,
        CONNECTOR_ANALYSIS_FAILED,
    }:
        record.completed_at = utc_now()
    record.updated_at = utc_now()


def _build_connector_dataset_analysis(
    db,
    dataset,
    connection,
):
    dataframe = load_dataframe_from_dataset(dataset)
    learning_context = build_workspace_decision_learning_context(
        db,
        connection.user_id,
        connection.workspace_id,
        base_filter=build_dataset_decision_learning_filter(
            dataset.id,
        ),
        learning_scope="dataset",
    )
    ai_analysis = generate_dataset_ai_analysis(
        dataframe,
        None,
        learning_context,
        connection.workspace_id,
        connection.user_id,
    )
    anomalies = None
    try:
        date_column, _ = identify_forecast_columns(dataframe)
        anomalies = detect_dataset_anomalies(
            dataframe,
            date_column=date_column,
            period_filter="all",
            aggregation="monthly",
            aggregation_type="sum",
            sensitivity="medium",
            max_anomalies=100,
        )
    except (TypeError, ValueError, KeyError):
        # A dataset without a usable time field can still receive metric and
        # AI analysis. Anomaly detection is optional for that dataset.
        anomalies = None

    return {
        "dataset_id": dataset.id,
        "source_type": dataset.source_type,
        "generated_at": utc_now().isoformat(),
        "history_window": {
            "retention_years": CONNECTOR_DATA_RETENTION_YEARS,
            "earliest_date": get_initial_connector_earliest_date(connection).isoformat(),
            "initial_sync_days": get_initial_connector_sync_days(
                connection.source_type,
            ),
            "backfill_months": get_initial_connector_backfill_months(
                connection.source_type,
            ),
            "backfill_days": get_initial_connector_backfill_days(
                connection.source_type,
            ),
        },
        "ai_analysis": ai_analysis,
        "insights": generate_insights(dataframe),
        "anomalies": anomalies,
    }


def run_connector_analysis_job(job_id: int):
    """Analyze connector datasets after their initial history is available."""
    db = SessionLocal()
    application_context = ExitStack()
    connection = None
    records = []
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.id == job_id)
            .first()
        )
        if not job or job.status != INGESTION_JOB_QUEUED:
            return
        application_context.enter_context(workspace_application_scope(job.workspace_id or job.user_id, db))

        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == job.connection_id)
            .first()
        )
        if not connection:
            raise ConnectorUnavailable(
                "The connector connection no longer exists"
            )

        if not claim_ingestion_job(db, job):
            return
        set_connector_analysis_status(
            connection,
            CONNECTOR_ANALYSIS_RUNNING,
        )
        db.commit()

        try:
            payload = json.loads(job.request_payload or "{}")
        except (TypeError, json.JSONDecodeError) as error:
            raise ConnectorUnavailable(
                "Connector analysis request is invalid"
            ) from error

        dataset_ids = [
            int(dataset_id)
            for dataset_id in payload.get("dataset_ids", [])
            if str(dataset_id).strip()
        ]
        datasets = (
            db.query(Dataset)
            .filter(Dataset.id.in_(dataset_ids))
            .order_by(Dataset.id.asc())
            .all()
            if dataset_ids
            else []
        )
        records = [
            get_dataset_analysis_record(db, dataset.id)
            for dataset in datasets
        ]
        for record in records:
            if record:
                _set_dataset_analysis_record(
                    db,
                    record,
                    CONNECTOR_ANALYSIS_RUNNING,
                )
        db.commit()

        successful_dataset_ids = []
        failed_dataset_ids = []
        for dataset, record in zip(datasets, records):
            if record is None:
                failed_dataset_ids.append(dataset.id)
                continue
            try:
                result = _build_connector_dataset_analysis(
                    db,
                    dataset,
                    connection,
                )
                _set_dataset_analysis_record(
                    db,
                    record,
                    CONNECTOR_ANALYSIS_COMPLETE,
                    result=result,
                )
                successful_dataset_ids.append(dataset.id)
            except Exception as error:
                logger.exception(
                    "Connector dataset analysis failed",
                    extra={
                        "job_id": job_id,
                        "dataset_id": dataset.id,
                    },
                )
                _set_dataset_analysis_record(
                    db,
                    record,
                    CONNECTOR_ANALYSIS_FAILED,
                    error_message=error,
                )
                failed_dataset_ids.append(dataset.id)
            db.commit()

        if failed_dataset_ids:
            error_message = (
                "Analysis failed for connector dataset(s): "
                + ", ".join(str(dataset_id) for dataset_id in failed_dataset_ids)
            )
            set_connector_analysis_status(
                connection,
                CONNECTOR_ANALYSIS_FAILED,
                error_message,
            )
            db.commit()
            _set_ingestion_job_result(
                db,
                job_id,
                INGESTION_JOB_FAILED,
                result={
                    "connection_id": connection.id,
                    "dataset_ids": successful_dataset_ids,
                    "failed_dataset_ids": failed_dataset_ids,
                },
                error_message=error_message,
            )
            return

        set_connector_analysis_status(
            connection,
            CONNECTOR_ANALYSIS_COMPLETE,
        )
        db.commit()
        _set_ingestion_job_result(
            db,
            job_id,
            INGESTION_JOB_SUCCEEDED,
            result={
                "connection_id": connection.id,
                "dataset_ids": successful_dataset_ids,
                "status": CONNECTOR_ANALYSIS_COMPLETE,
            },
        )
    except Exception as error:
        logger.exception(
            "Connector analysis job failed unexpectedly",
            extra={"job_id": job_id},
        )
        db.rollback()
        if connection:
            set_connector_analysis_status(
                connection,
                CONNECTOR_ANALYSIS_FAILED,
                error,
            )
            db.commit()
        _set_ingestion_job_result(
            db,
            job_id,
            INGESTION_JOB_FAILED,
            error_message=error,
        )
    finally:
        application_context.close()
        db.close()


def run_file_ingestion_job(job_id: int):
    """Parse and persist an uploaded or signed cloud file in the background."""
    db = SessionLocal()
    application_context = ExitStack()
    file_path = None
    temporary_path = None
    staged_reference = None
    try:
        job = (
            db.query(DataIngestionJob)
            .filter(DataIngestionJob.id == job_id)
            .first()
        )
        if not job or job.status != INGESTION_JOB_QUEUED:
            return
        application_context.enter_context(workspace_application_scope(job.workspace_id or job.user_id, db))

        if not claim_ingestion_job(db, job):
            return

        try:
            payload = json.loads(job.request_payload or "{}")
        except (TypeError, json.JSONDecodeError) as error:
            raise ValueError("File ingestion request is invalid") from error

        job_type = str(job.job_type or "")
        if job_type == "file_upload":
            file_path = str(payload.get("file_path") or "").strip()
            staged_reference = payload.get("staged_file_reference")
            upload_filename = str(
                payload.get("upload_filename") or ""
            ).strip()
            source_config = payload.get("source_config") or {}
            if not file_path or not upload_filename:
                raise ValueError("Uploaded file details are missing")
            if staged_reference:
                file_path = build_dataset_upload_path(upload_filename)
                os.makedirs(os.path.dirname(file_path), exist_ok=True)
                with get_object_storage().materialize(staged_reference) as source_path:
                    shutil.copyfile(source_path, file_path)
        elif job_type == "signed_url_import":
            encrypted_url = str(
                payload.get("encrypted_url") or ""
            ).strip()
            if not encrypted_url:
                raise ValueError("Signed file URL is missing")
            signed_url = decrypt_token(encrypted_url)
            if not signed_url:
                raise ValueError("Signed file URL could not be decrypted")
            upload_dir = get_dataset_upload_dir()
            os.makedirs(upload_dir, exist_ok=True)
            temporary_path = os.path.join(
                upload_dir,
                f"{uuid.uuid4()}-signed-download",
            )
            content_type = download_signed_file(
                signed_url,
                temporary_path,
            )
            upload_filename = infer_signed_file_name(
                signed_url,
                payload.get("file_name"),
                content_type,
            )
            file_path = build_dataset_upload_path(upload_filename)
            os.replace(temporary_path, file_path)
            temporary_path = None
            source_config = build_upload_source_config(upload_filename)
            source_config.update({
                "ingestion_mode": "signed_url_import",
                "source_provider": payload.get("source_provider"),
            })
        else:
            raise ValueError(f"Unsupported file ingestion job type: {job_type}")

        # Persistence owns cleanup from here, including a failed confirmation
        # after the dataset has already been committed.
        persistence_path = file_path
        file_path = None
        dataset = persist_dataset_file(
            db,
            job.user_id,
            job.workspace_id,
            persistence_path,
            upload_filename,
            source_config,
        )
        result = {
            "status": INGESTION_JOB_SUCCEEDED,
            "id": dataset.id,
            "workspace_id": dataset.workspace_id,
            **build_dataset_source_metadata(dataset),
            "file_name": dataset.file_name,
            "file_path": dataset.file_path,
            "row_count": dataset.row_count,
            "column_count": dataset.column_count,
        }
        file_path = None
        _set_ingestion_job_result(
            db,
            job_id,
            INGESTION_JOB_SUCCEEDED,
            result=result,
        )
    except Exception as error:
        logger.exception(
            "File ingestion job failed",
            extra={"job_id": job_id},
        )
        _persist_ingestion_job_failure(
            db,
            job_id,
            error,
        )
    finally:
        application_context.close()
        remove_dataset_file(temporary_path)
        remove_dataset_file(file_path)
        remove_dataset_file(staged_reference)
        db.close()


def queue_connector_initial_backfill(
    background_tasks: BackgroundTasks | None,
    connection_id: int,
):
    """Queue the historical phase after the first dataset is committed."""
    db = SessionLocal()
    try:
        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == connection_id)
            .first()
        )
        if not connection:
            return False
        lock_workspace_queue(db, connection.workspace_id or connection.user_id)
        lock_connection_for_enqueue(db, connection)
        db.refresh(connection)

        if not initial_connector_backfill_enabled(connection.source_type):
            if get_initial_connector_sync_status(connection) != (
                INITIAL_CONNECTOR_SYNC_COMPLETE
            ):
                set_initial_connector_sync_status(
                    connection,
                    INITIAL_CONNECTOR_SYNC_COMPLETE,
                )
                db.commit()
            return False

        if get_active_ingestion_job(db, connection.id):
            return False
        connection_config = prepare_connector_history(connection)
        chunk = next_history_chunk(connection_config)
        if chunk is None:
            set_initial_connector_sync_status(connection, INITIAL_CONNECTOR_SYNC_COMPLETE)
            db.commit()
            return False
        start_date, end_date = chunk
        job = enqueue_connector_ingestion_job(
            db,
            connection,
            DataSourceConnectionSync(
                advanced_date_range=True,
                start_date=start_date,
                end_date=end_date,
            ),
            background_tasks=None,
            job_type=INITIAL_CONNECTOR_BACKFILL_JOB_TYPE,
            launch=False,
        )
        set_initial_connector_sync_status(
            connection,
            INITIAL_CONNECTOR_SYNC_BACKFILL,
        )
        db.commit()
        launch_connector_ingestion_job(background_tasks, job.id)
        return True
    finally:
        db.close()


def prepare_connector_history(connection):
    config = parse_schedule_config(connection.connection_config)
    if config.get(HISTORY_VERSION_KEY) == HISTORY_POLICY_VERSION:
        try:
            next_history_chunk(config)
        except (KeyError, TypeError, ValueError):
            config.pop(HISTORY_VERSION_KEY, None)
            config.pop("_initial_connector_backfill_start_date", None)
    start, end = get_initial_connector_backfill_window(source_type=connection.source_type)
    # Preserve the boundary recorded before a deployment changed the initial window.
    try:
        end = max(end, date.fromisoformat(config.get(HISTORY_END_KEY)))
    except (TypeError, ValueError):
        pass
    completed = get_initial_connector_sync_status(connection) == INITIAL_CONNECTOR_SYNC_COMPLETE
    prepared = prepare_history(config, start, end, completed=completed)
    if prepared != config:
        if completed or config.get(HISTORY_VERSION_KEY) != HISTORY_POLICY_VERSION:
            prepared["_initial_connector_recent_synced_at"] = connection.last_synced_at.isoformat() if connection.last_synced_at else None
        prepared.pop(CONNECTOR_ANALYSIS_STATUS_KEY, None)
        connection.connection_config = json.dumps(prepared, sort_keys=True)
    return prepared


def bound_connector_backfill_job(db, connection, job):
    """Also bound historical jobs queued by an older deployment."""
    config = prepare_connector_history(connection)
    chunk = next_history_chunk(config)
    if chunk is None:
        raise ConnectorNoData("No retained historical dates remain to import.")
    start, end = chunk
    payload = DataSourceConnectionSync(advanced_date_range=True, start_date=start, end_date=end)
    job.request_payload = serialize_sync_payload(payload)
    for child in db.query(DataIngestionJob).filter_by(parent_job_id=job.id).all():
        child.request_payload = serialize_sync_payload(payload.model_copy(update={"resource_type": child.object_type}))
    db.commit()
    return payload


def complete_connector_backfill_chunk(db, connection, payload):
    lock_workspace_queue(db, connection.workspace_id or connection.user_id)
    lock_connection_for_enqueue(db, connection)
    db.refresh(connection)
    config = prepare_connector_history(connection)
    if next_history_chunk(config) is not None:
        config = advance_history(config, payload.start_date, payload.end_date)
    recent_sync = config.get("_initial_connector_recent_synced_at")
    if recent_sync:
        connection.last_synced_at = datetime.fromisoformat(recent_sync)
    connection.connection_config = json.dumps(config, sort_keys=True)
    complete = next_history_chunk(config) is None
    set_initial_connector_sync_status(connection, INITIAL_CONNECTOR_SYNC_COMPLETE if complete else INITIAL_CONNECTOR_SYNC_BACKFILL)
    db.commit()
    try:
        if complete:
            queue_connector_initial_analysis(None, connection.id)
        else:
            queue_connector_initial_backfill(None, connection.id)
    except WorkspaceIngestionQueueFull:
        # The durable cursor is committed; the scheduler resumes it later.
        logger.info("Historical import deferred until workspace queue capacity is available", extra={"connection_id": connection.id})


def queue_connector_initial_analysis(
    background_tasks: BackgroundTasks | None,
    connection_id: int,
):
    """Queue analysis once the initial connector history is complete."""
    db = SessionLocal()
    try:
        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == connection_id)
            .first()
        )
        if not connection:
            return False
        lock_workspace_queue(db, connection.workspace_id or connection.user_id)
        lock_connection_for_enqueue(db, connection)
        db.refresh(connection)
        if get_initial_connector_sync_status(connection) != (
            INITIAL_CONNECTOR_SYNC_COMPLETE
        ):
            return False

        analysis_status = get_connector_analysis_status(connection)
        if analysis_status in {
            CONNECTOR_ANALYSIS_PENDING,
            CONNECTOR_ANALYSIS_RUNNING,
            CONNECTOR_ANALYSIS_COMPLETE,
        }:
            return False

        active_analysis_job = (
            db.query(DataIngestionJob)
            .filter(
                DataIngestionJob.connection_id == connection.id,
                DataIngestionJob.job_type == CONNECTOR_ANALYSIS_JOB_TYPE,
                DataIngestionJob.status.in_(ACTIVE_INGESTION_JOB_STATUSES),
            )
            .order_by(DataIngestionJob.id.desc())
            .first()
        )
        if active_analysis_job:
            return False

        datasets = find_connector_datasets(db, connection)
        if not datasets:
            set_connector_analysis_status(
                connection,
                CONNECTOR_ANALYSIS_COMPLETE,
            )
            db.commit()
            return False

        dataset_ids = [dataset.id for dataset in datasets]
        for dataset in datasets:
            record = get_dataset_analysis_record(db, dataset.id)
            if record is None:
                record = DatasetAnalysis(
                    dataset_id=dataset.id,
                    connection_id=connection.id,
                    user_id=connection.user_id,
                    workspace_id=connection.workspace_id,
                )
                db.add(record)
            else:
                record.connection_id = connection.id
                record.user_id = connection.user_id
                record.workspace_id = connection.workspace_id
            _set_dataset_analysis_record(
                db,
                record,
                CONNECTOR_ANALYSIS_PENDING,
            )

        set_connector_analysis_status(
            connection,
            CONNECTOR_ANALYSIS_PENDING,
        )
        job = DataIngestionJob(
            connection_id=connection.id,
            user_id=connection.user_id,
            workspace_id=connection.workspace_id,
            job_type=CONNECTOR_ANALYSIS_JOB_TYPE,
            status=INGESTION_JOB_QUEUED,
            request_payload=json.dumps(
                {"dataset_ids": dataset_ids},
                sort_keys=True,
            ),
        )
        db.add(job)
        db.commit()
        db.refresh(job)
        launch_connector_analysis_job(background_tasks, job.id)
        return True
    finally:
        db.close()


def queue_connector_initial_import(
    background_tasks: BackgroundTasks | None,
    connection_id: int,
):
    """Start the two-phase import after an OAuth grant is stored."""
    db = SessionLocal()
    try:
        connection = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.id == connection_id)
            .first()
        )
        if not connection:
            return False
        lock_workspace_queue(db, connection.workspace_id or connection.user_id)
        lock_connection_for_enqueue(db, connection)
        db.refresh(connection)
        if connection.status != "connected":
            return False
        if initial_connector_backfill_is_required(connection):
            return queue_connector_initial_backfill(
                background_tasks,
                connection.id,
            )
        if not initial_connector_sync_is_required(db, connection):
            return False
        try:
            require_source_connection_sync_config(connection)
        except (ConnectorUnavailable, HTTPException):
            # OAuth may have returned multiple accounts. The account selector
            # will queue the import after the user chooses one.
            return False

        set_initial_connector_sync_status(
            connection,
            INITIAL_CONNECTOR_SYNC_PENDING,
        )
        job = enqueue_connector_ingestion_job(
            db,
            connection,
            DataSourceConnectionSync(),
            background_tasks=None,
            job_type=INITIAL_CONNECTOR_INITIAL_JOB_TYPE,
            launch=False,
        )
        db.commit()
        launch_connector_ingestion_job(background_tasks, job.id)
        return True
    finally:
        db.close()


def get_connectors_scheduler_secret():
    return str(
        os.getenv("CONNECTORS_SCHEDULER_SECRET", "") or ""
    ).strip()


def require_connectors_scheduler_secret(request: Request):
    expected_secret = get_connectors_scheduler_secret()
    if not expected_secret:
        raise HTTPException(
            status_code=503,
            detail="Connector scheduler secret is not configured",
        )
    provided_secret = str(
        request.headers.get("X-Connectors-Scheduler-Secret", "") or ""
    ).strip()
    if provided_secret != expected_secret:
        raise HTTPException(
            status_code=401,
            detail="Invalid connector scheduler secret",
        )


@workspace_scoped("connection", "workspace_id")
def queue_due_source_connection(
    db,
    connection,
    background_tasks: BackgroundTasks,
    now: datetime,
):
    from app.modules.workspace_lifecycle import workspace_is_paused
    if workspace_is_paused(db, connection.workspace_id or connection.user_id):
        return {"connection_id": connection.id, "status": "skipped", "detail": "Client workspace is paused"}
    if not connection_setup_started(connection):
        return None
    source = get_dataset_source(connection.source_type)
    if (
        source
        and source.get("connection_type") == "oauth"
        and connection.status != "connected"
    ):
        if getattr(connection, "authorization_error", None):
            notify_workspace_owner_of_authorization_failure(db, connection)
        return None
    if (
        connection.status != "connected"
        and not (
            has_source_connection_config(connection.connection_config)
            or has_source_connection_credentials(source, connection.connection_config)
        )
    ):
        return None

    if range_sync_pending(parse_schedule_config(connection.connection_config)):
        active_job = get_active_ingestion_job(db, connection.id)
        if active_job:
            return {"connection_id": connection.id, "status": "ingestion_in_progress", "job_id": active_job.id}
        if queue_connector_range_sync(background_tasks, connection.id):
            return {"connection_id": connection.id, "status": "ingestion_queued"}

    if initial_connector_backfill_is_required(connection):
        if queue_connector_initial_backfill(background_tasks, connection.id):
            return {
                "connection_id": connection.id,
                "status": "initial_backfill_queued",
            }
        return None

    if (
        get_initial_connector_sync_status(connection) == INITIAL_CONNECTOR_SYNC_COMPLETE
        and get_connector_analysis_status(connection) in {None, CONNECTOR_ANALYSIS_FAILED}
    ):
        if queue_connector_initial_analysis(background_tasks, connection.id):
            return {
                "connection_id": connection.id,
                "status": "initial_analysis_queued",
            }

    (
        enabled,
        interval_hours,
        time_of_day,
        timezone_name,
        anchor_date,
        day_of_week,
    ) = read_connection_schedule_details(connection.connection_config)
    if not enabled:
        return None

    if not connection_sync_is_due(
        connection.last_synced_at,
        now,
        interval_hours,
        time_of_day,
        timezone_name,
        anchor_date,
        day_of_week,
    ):
        return None

    initial_sync_status = get_initial_connector_sync_status(connection)
    if initial_sync_status in {
        INITIAL_CONNECTOR_SYNC_PENDING,
        INITIAL_CONNECTOR_SYNC_INITIAL,
        INITIAL_CONNECTOR_SYNC_BACKFILL,
    }:
        return {
            "connection_id": connection.id,
            "status": "initial_sync_in_progress",
            "initial_sync_status": initial_sync_status,
        }

    initial_sync_required = initial_connector_sync_is_required(db, connection)

    if connection.source_type not in {"google_analytics", *IMPLEMENTED_CONNECTOR_TYPES}:
        return {
            "connection_id": connection.id,
            "status": "unsupported",
            "detail": (
                "Scheduled sync is enabled, but this connector has "
                "no dataset adapter is enabled for this source"
            ),
        }

    active_job = get_active_ingestion_job(db, connection.id)
    if active_job:
        return {
            "connection_id": connection.id,
            "status": "ingestion_in_progress",
            "job_id": active_job.id,
        }

    job = enqueue_connector_ingestion_job(
        db,
        connection,
        DataSourceConnectionSync(),
        background_tasks,
        job_type="scheduled_connector_sync",
        reject_if_active=False,
    )
    return {
        "connection_id": connection.id,
        "status": "ingestion_queued",
        "job_id": job.id,
        "initial_sync": initial_sync_required,
    }


@router.post("/source-connections/sync-due")
def sync_due_source_connections(
    request: Request,
    background_tasks: BackgroundTasks,
):
    require_connectors_scheduler_secret(request)
    now = utc_now()
    db = SessionLocal()
    results = []
    try:
        if durable_ingestion_enabled() and not ingestion_worker_ready(db):
            raise HTTPException(
                status_code=503,
                detail=(
                    "The ingestion worker is unavailable. Start or restore the "
                    "persistent service running python scripts/run_ingestion_worker.py "
                    "and confirm /ready returns 200. Restarting the scheduler "
                    "does not process queued imports."
                ),
            )

        connections = (
            db.query(DataSourceConnection)
            .filter(DataSourceConnection.status != "planned")
            .order_by(DataSourceConnection.id.asc())
            .all()
        )
        for connection in connections:
            connection_id = connection.id
            try:
                result = queue_due_source_connection(db, connection, background_tasks, now)
            except WorkspaceIngestionQueueFull as error:
                # Release enqueue locks, retaining jobs committed earlier in the run.
                db.rollback()
                result = {
                    "connection_id": connection_id,
                    "status": "deferred",
                    "reason": "workspace_queue_full",
                    "detail": (
                        f"{error.detail} This connection will be retried "
                        "on the next scheduled run."
                    ),
                }
            except HTTPException as error:
                from app.modules.workspace_lifecycle import PAUSED_MESSAGE
                if error.status_code != 403 or error.detail != PAUSED_MESSAGE:
                    raise
                db.rollback()
                result = {"connection_id": connection_id, "status": "skipped", "detail": "Client workspace is paused"}
            if result is not None:
                results.append(result)

        return {
            "processed_count": len(results),
            "queued_count": sum(
                result["status"] == "ingestion_queued"
                for result in results
            ),
            "in_progress_count": sum(
                result["status"] == "ingestion_in_progress"
                for result in results
            ),
            "deferred_count": sum(
                result["status"] == "deferred"
                for result in results
            ),
            # The scheduler now only accepts work. Keep the legacy counters
            # in the response so existing cron monitoring remains compatible.
            "synced_count": 0,
            "failed_count": 0,
            "results": results,
        }
    finally:
        db.close()


@router.post("/source-connections/{connection_id}/sync", status_code=202)
async def sync_source_connection(
    request: Request,
    connection_id: int,
    payload: DataSourceConnectionSync,
    background_tasks: BackgroundTasks,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()
    connection = None
    try:
        connection = get_owned_source_connection(
            db,
            connection_id,
            user_id,
            workspace_id,
        )

        if connection.source_type not in {
            "google_analytics",
            *IMPLEMENTED_CONNECTOR_TYPES,
        }:
            raise HTTPException(
                status_code=400,
                detail="Manual sync is not enabled for this source",
            )

        validate_advanced_sync_window(
            payload,
            get_initial_connector_earliest_date(connection),
            connection.source_type,
        )
        initial_sync_status = get_initial_connector_sync_status(
            connection
        )
        if initial_sync_status in {
            INITIAL_CONNECTOR_SYNC_PENDING,
            INITIAL_CONNECTOR_SYNC_INITIAL,
            INITIAL_CONNECTOR_SYNC_BACKFILL,
        }:
            raise HTTPException(
                status_code=409,
                detail=(
                    "The connector's initial import is still running. "
                    f"The latest {get_initial_connector_sync_days(connection.source_type)} "
                    "days will be available first, followed "
                    "by the historical import."
                ),
            )

        require_source_connection_sync_config(connection)
        job = enqueue_connector_ingestion_job(
            db,
            connection,
            payload,
            background_tasks,
            job_type="manual_connector_sync",
        )
        return {
            "connection_id": connection.id,
            "status": INGESTION_JOB_QUEUED,
            "job_id": job.id,
            "datasets": [],
        }

    finally:
        db.close()


@router.get("/{dataset_id}/metric-recommendations")
async def dataset_metric_recommendations(request: Request, dataset_id: int):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    db = SessionLocal()
    try:
        dataset = load_dataset(db, dataset_id)
        verify_dataset_owner(dataset, user_id, workspace_id)
        flags = metric_default_flags(dataset)
        if not flags["backend"]:
            raise HTTPException(404, "Metric recommendations are not enabled.")
        dataframe = await asyncio.to_thread(load_dataframe_from_dataset, dataset, False)
        dataframe = await asyncio.to_thread(normalize_dataset_details_dataframe, dataframe)
        return await asyncio.to_thread(resolve_metric_recommendations, dataset, dataframe, diagnostics=flags["diagnostics"])
    finally:
        db.close()


@router.patch("/{dataset_id}/metric-selection")
def update_dataset_metric_selection(
    request: Request,
    dataset_id: int,
    payload: DatasetMetricSelectionUpdate,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(request)

    db = SessionLocal()
    stage = "dataset_lookup"

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )
        if dataset.source_type in {"merged", "entity_matching"}:
            # Do not write metric metadata back over a concurrent derived dataset edit.
            lock_workspace_queue(db, workspace_id, wait=False)
            db.expire(dataset)
            dataset = load_dataset(db, dataset_id)
            verify_dataset_owner(dataset, user_id, workspace_id)

        # FastAPI runs this synchronous handler on a worker thread, keeping
        # database waits and all dataframe work off the event loop together.
        stage = "data_load"
        dataframe = load_dataframe_from_dataset(dataset, False)
        # Use the same stable field names that the preview presents to the user.
        dataframe = normalize_dataset_details_dataframe(dataframe)
        stage = "metric_profile"
        source_config = parse_source_connection_config(dataset.source_config)
        current_objective = str(source_config.get(DATASET_METRIC_OBJECTIVE_KEY) or "general_business").strip().lower()
        objective = str(payload.business_objective or current_objective).strip().lower() or "general_business"
        select_recommended = payload.select_recommended_metric_columns or objective != current_objective
        if not payload.use_curated_recommendations and source_config.get(CURATED_SELECTION_KEY):
            # A fallback picker must profile the mode it will save, otherwise
            # the recommended selection changes again on the next read.
            source_config[CURATED_SELECTION_KEY] = False
            dataset.source_config = json.dumps(source_config, sort_keys=True)
        profile = build_metric_selection_profile(
            dataset, dataframe, objective,
        )
        stage = "selection_validation"
        recommendations = None
        if payload.use_curated_recommendations:
            if not metric_default_flags(dataset)["backend"]:
                raise HTTPException(404, "Metric recommendations are not enabled.")
            recommendations = resolve_metric_recommendations(dataset, dataframe, objective=objective)
            if payload.policy_version != recommendations["policyVersion"]:
                raise ValueError("Metric recommendations changed. Refresh before saving.")
            numeric_columns = [entry["columnKey"] for group in ("recommended", "optional", "derived") for entry in recommendations[group]]
            requested = recommended_columns(recommendations) if select_recommended else payload.selected_metric_columns
            if any(column not in numeric_columns for column in requested):
                raise ValueError("The selection contains a missing or unsafe metric. Refresh the recommendations.")
            selected_columns = list(dict.fromkeys(requested))
        else:
            requested_metric_columns = (
                profile["recommended_metric_columns"]
                if select_recommended
                else payload.selected_metric_columns
            )
            numeric_columns, selected_columns = normalize_selected_metric_columns(
                dataframe, requested_metric_columns, dataset,
                available_metric_columns=profile["available_metric_columns"],
            )
        source_config[DATASET_SELECTED_METRICS_KEY] = (
            selected_columns
        )
        if recommendations is not None:
            source_config[CURATED_SELECTION_KEY] = True
            source_config[SELECTION_PROVENANCE_KEY] = selection_provenance(
                dataset, selected_columns, recommendations, user_id,
                "recommended" if select_recommended else "user",
            )
        else:
            source_config[SELECTION_PROVENANCE_KEY] = {
                "source": "recommended" if select_recommended else "user",
                "selected_by": user_id,
                "selected_at": utc_now().isoformat(), "policy_version": None,
            }
        if payload.business_objective:
            source_config[DATASET_METRIC_OBJECTIVE_KEY] = objective
        selected_set = set(selected_columns)
        source_config[DATASET_METRIC_DECISIONS_KEY] = {
            field["column"]: (
                "metric"
                if field["column"] in selected_set
                and field["column"] in profile["available_metric_columns"]
                else (
                    "rejected"
                    if field["status"] == "ambiguous"
                    else field["role"]
                )
            )
            for field in profile["fields"]
        }
        dataset.source_config = json.dumps(
            source_config,
            sort_keys=True,
        )
        # Prepare the response while rollback can still undo the metadata write.
        stage = "response_profile"
        saved_profile = build_metric_selection_profile(dataset, dataframe)
        response = {
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            "numeric_columns": numeric_columns,
            "selected_metric_columns": selected_columns,
            "metric_profile": saved_profile,
        }
        stage = "persistence"
        if recommendations is not None:
            db.query(DatasetAnalysis).filter(DatasetAnalysis.dataset_id == dataset.id).delete(synchronize_session=False)
        db.commit()
        return response
    except ValueError as error:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail=str(error),
        ) from error
    except HTTPException as error:
        db.rollback()
        if error.status_code >= 500:
            logger.exception(
                "Dataset metric selection failed during %s (dataset_id=%s)",
                stage, dataset_id,
                extra={"dataset_id": dataset_id, "stage": stage, "error_type": type(error).__name__},
            )
        raise
    except Exception as error:
        db.rollback()
        logger.exception(
            "Dataset metric selection failed during %s (dataset_id=%s)",
            stage, dataset_id,
            extra={
                "dataset_id": dataset_id,
                "user_id": user_id,
                "workspace_id": workspace_id,
                "error_type": type(error).__name__,
                "stage": stage,
            },
        )
        raise HTTPException(
            status_code=503,
            detail=(
                "Dataset metrics could not be updated because the dataset "
                "is temporarily unavailable. Try again shortly."
            ),
        ) from error
    finally:
        db.close()


@router.get("/{dataset_id}")
async def get_dataset(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )

        return {
            **build_dataset_summary_response(
                dataset
            ),
            "file_path": dataset.file_path,
        }

    finally:
        db.close()


@router.get("/{dataset_id}/analytics")
async def get_dataset_analytics(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )

        return build_dataset_analytics_manifest(
            dataset
        )

    finally:
        db.close()


@router.get("/{dataset_id}/preview")
def dataset_preview(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
            apply_metric_selection=False,
        )

        return {
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            "preview": generate_preview(dataframe),
        }

    finally:
        db.close()


@router.get("/{dataset_id}/dimensions")
def dataset_dimensions(
    request: Request, dataset_id: int,
    column: str | None = Query(None, min_length=1, max_length=200),
    search: str = Query("", max_length=200), offset: int = Query(0, ge=0),
    group_metric: str | None = Query(None, max_length=200),
    paired_dataset_id: Annotated[int | None, Query(ge=1)] = None,
    paired_column: Annotated[str | None, Query(min_length=1, max_length=200)] = None,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    with SessionLocal() as db:
        try:
            if paired_dataset_id is not None or paired_column is not None:
                require_workspace_data_manager(request)
                if not column or not paired_dataset_id or not paired_column or dataset_id == paired_dataset_id or group_metric is not None:
                    raise ValueError("Choose a dimension column from each of two different datasets.")
                dataset, paired = (load_dataset(db, identity) for identity in (dataset_id, paired_dataset_id))
                for source in (dataset, paired):
                    verify_dataset_owner(source, user_id, workspace_id)
                # Compare against the entire opposite column before applying search and paging.
                paired_frame = normalize_dataset_details_dataframe(load_dataframe_from_dataset(paired, apply_metric_selection=False))
                excluded = set(dimension_tokens(paired, paired_frame, paired_column).dropna().unique())
                excluded.add(None)
                del paired_frame
                frame = normalize_dataset_details_dataframe(load_dataframe_from_dataset(dataset, apply_metric_selection=False))
                return dimension_options(dataset, frame, column, search, offset, exclude_values=excluded)
            dataset, frame = _load_owned_dataset_dataframe(db, dataset_id, user_id, workspace_id, apply_metric_selection=False)
            frame = normalize_dataset_details_dataframe(frame)
            if group_metric is not None and dataset.source_type == "joined":
                return joined_dashboard_dimension_options(db, dataset, frame, group_metric, column, search, offset)
            return dimension_options(dataset, frame, column, search, offset)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error


@router.post("/{dataset_id}/dashboard-groups")
def dataset_dashboard_groups(request: Request, dataset_id: int, selection: DashboardGroupRequest):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(request, user_id)
    with SessionLocal() as db:
        dataset, frame = _load_owned_dataset_dataframe(db, dataset_id, user_id, workspace_id, apply_metric_selection=False)
        try:
            return dashboard_group_series_for_dataset(db, dataset, normalize_dataset_details_dataframe(frame), selection)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error


@router.get("/{dataset_id}/metrics")
def dataset_metrics(
    request: Request,
    dataset_id: int,
    include_dates: bool = False,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
        )

        result = {
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            "metrics": generate_metrics(
                dataframe,
                selected_columns=get_effective_dataset_metric_columns(dataset, dataframe),
            ),
        }
        if include_dates:
            date_columns = forecast_date_columns(dataframe)
            result.update({
                "date_columns": date_columns,
                "default_date_column": date_columns[0] if date_columns else None,
            })
        return result

    finally:
        db.close()


@router.get("/{dataset_id}/insights")
def dataset_insights(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
        )

        learning_context = (
            build_workspace_decision_learning_context(
                db,
                user_id,
                workspace_id,
                base_filter=build_dataset_decision_learning_filter(
                    dataset.id,
                ),
                learning_scope="dataset",
            )
        )
        ai_analysis = generate_dataset_ai_analysis(
            dataframe,
            None,
            learning_context,
            workspace_id,
            user_id,
        )

        return {
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            "insights": generate_insights(dataframe),
            "ai_analysis": ai_analysis,
        }

    finally:
        db.close()


@router.get("/{dataset_id}/chart-data")
def dataset_chart_data(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
        )

        return {
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            "chart": generate_chart_data(dataframe),
        }

    finally:
        db.close()


@router.get("/{dataset_id}/anomalies")
@router.post("/{dataset_id}/anomalies")
def dataset_anomalies(
    request: Request,
    dataset_id: int,
    metric: str | None = Query(None, max_length=120),
    date_column: str | None = Query(None, max_length=120),
    start_date: str | None = Query(None, max_length=40),
    end_date: str | None = Query(None, max_length=40),
    period_filter: Literal[
        "1m",
        "1q",
        "6m",
        "1y",
        "2y",
        "3y",
        "5y",
        "all",
    ] = "all",
    aggregation: Literal[
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] = "monthly",
    aggregation_type: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] = "sum",
    sensitivity: Literal[
        "high",
        "medium",
        "low",
    ] = "medium",
    max_anomalies: int = Query(
        100,
        ge=1,
        le=100,
    ),
    dimension_filter: DimensionFilter | None = Body(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
            apply_metric_selection=False,
        )

        # Anomaly detection owns metric selection. Keep legacy duplicate
        # headers addressable before it resolves the date and metric series.
        dataframe = normalize_dataset_details_dataframe(dataframe)

        if isinstance(dimension_filter, DimensionFilter):
            try:
                dataframe = apply_dimension_filter(dataset, dataframe, dimension_filter.model_dump(),
                    metrics=[metric] if metric else get_effective_dataset_metric_columns(dataset, dataframe))
            except DimensionFilterError as error:
                raise HTTPException(422, str(error)) from error

        try:
            result = detect_dataset_anomalies(
                dataframe,
                metric=metric,
                date_column=date_column,
                start_date=start_date,
                end_date=end_date,
                period_filter=period_filter,
                aggregation=aggregation,
                aggregation_type=aggregation_type,
                sensitivity=sensitivity,
                max_anomalies=max_anomalies,
            )
        except ValueError as error:
            raise HTTPException(
                status_code=400,
                detail=str(error),
            ) from error
        except Exception:
            logger.exception(
                "Dataset anomaly detection failed",
                extra={"dataset_id": dataset_id},
            )
            result = {
                "status": "unavailable",
                "message": (
                    "Anomaly detection could not be evaluated for this "
                    "dataset selection."
                ),
                "date_column": date_column,
                "metric": metric,
                "available_metrics": [],
                "period_filter": period_filter,
                "start_date": start_date,
                "aggregation": aggregation,
                "aggregation_type": aggregation_type,
                "sensitivity": sensitivity,
                "minimum_observations": 5,
                "method_description": (
                    "Anomaly detection compares valid time periods with a "
                    "robust statistical baseline."
                ),
                "data_notes": [
                    "The selected dataset could not be evaluated for this "
                    "anomaly request.",
                ],
                "total_anomaly_count": 0,
                "metrics": [],
            }

        return {
            "dimension_filter": dimension_filter.model_dump() if isinstance(dimension_filter, DimensionFilter) else None,
            "dataset_id": dataset.id,
            "file_name": connector_dataset_display_name(dataset),
            **result,
        }

    finally:
        db.close()


@router.get("/{dataset_id}/details")
@router.post("/{dataset_id}/details")
def dataset_details(
    request: Request,
    dataset_id: int,
    include_all_rows: bool = Query(
        default=False,
        description="Include all dataset rows in chart data.",
    ),
    start_date: str | None = Query(None),
    period_filter: Literal[
        "1m",
        "1q",
        "6m",
        "1y",
        "2y",
        "3y",
        "5y",
        "all",
    ] | None = Query(None),
    aggregation: Literal[
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] | None = Query(None),
    aggregation_type: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] | None = Query(None),
    include_ai_analysis: bool = Query(
        default=True,
        description="Include AI analysis in the initial dataset response.",
    ),
    dimension_filter: DimensionFilter | None = Body(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
            apply_metric_selection=False,
            include_linked_lineage=True,
        )

        learning_context = None
        if include_ai_analysis:
            learning_context = (
                build_workspace_decision_learning_context(
                    db,
                    user_id,
                    workspace_id,
                    base_filter=build_dataset_decision_learning_filter(
                        dataset.id,
                    ),
                    learning_scope="dataset",
                )
            )
        persisted_analysis = get_dataset_analysis_for_details(
            db,
            dataset.id,
            include_ai_analysis,
        )
        details_response = build_dataset_details_response(
            dataset,
            dataframe,
            learning_context,
            chart_limit=(
                DATASET_DETAILS_FULL_CHART_MAX_ROWS
                if include_all_rows
                else 50
            ),
            workspace_id=workspace_id,
            actor_user_id=user_id,
            start_date=start_date,
            period_filter=period_filter,
            aggregation=aggregation,
            aggregation_type=aggregation_type,
            include_ai_analysis=include_ai_analysis,
            persisted_analysis=persisted_analysis,
            dimension_filter=dimension_filter.model_dump() if isinstance(dimension_filter, DimensionFilter) else None,
        )
        try:
            return JSONResponse(content=jsonable_encoder(details_response))
        except Exception:
            # A legacy connector payload can still contain an object type that
            # FastAPI's encoder does not know. The dataframe serializer has a
            # conservative string/null fallback for those values.
            logger.exception(
                "Dataset details JSON encoding failed; using safe fallback",
                extra={"dataset_id": dataset_id},
            )
            return JSONResponse(content=to_json_value(details_response))

    except DimensionFilterError as error:
        raise HTTPException(422, str(error)) from error
    except HTTPException:
        raise
    except Exception as error:
        logger.exception(
            "Dataset details response failed",
            extra={
                "dataset_id": dataset_id,
                "include_all_rows": include_all_rows,
                "include_ai_analysis": include_ai_analysis,
            },
        )
        raise HTTPException(
            status_code=503,
            detail="Dataset details are temporarily unavailable. Try again shortly.",
        ) from error

    finally:
        db.close()


@router.get("/{dataset_id}/ai-analysis")
@router.post("/{dataset_id}/ai-analysis")
def dataset_ai_analysis(
    request: Request,
    dataset_id: int,
    metric: str | None = None,
    date_column: str | None = Query(None, min_length=1, max_length=200),
    start_date: str | None = Query(None),
    period_filter: Literal[
        "1m",
        "1q",
        "6m",
        "1y",
        "2y",
        "3y",
        "5y",
        "all",
    ] | None = Query(None),
    aggregation: Literal[
        "daily",
        "weekly",
        "monthly",
        "quarterly",
    ] | None = Query(None),
    aggregation_type: Literal[
        "sum",
        "count",
        "avg",
        "min",
        "max",
    ] | None = Query(None),
    dimension_filter: DimensionFilter | None = Body(None),
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset, dataframe = _load_owned_dataset_dataframe(
            db,
            dataset_id,
            user_id,
            workspace_id,
            apply_metric_selection=False,
        )

        dataframe = normalize_dataset_details_dataframe(dataframe)
        selected_date_column = date_column if isinstance(date_column, str) else None
        if selected_date_column is not None and selected_date_column not in forecast_date_columns(dataframe):
            raise HTTPException(422, "The selected date column is unavailable or does not contain usable dates.")
        if isinstance(dimension_filter, DimensionFilter):
            try:
                dataframe = apply_dimension_filter(dataset, dataframe, dimension_filter.model_dump(), metrics=[metric] if metric else ())
            except DimensionFilterError as error:
                raise HTTPException(422, str(error)) from error

        if any(
            value is not None
            for value in (
                selected_date_column,
                start_date,
                period_filter,
                aggregation,
                aggregation_type,
            )
        ):
            if selected_date_column is None:
                selected_date_column, _ = identify_forecast_columns(dataframe)
            dataframe = prepare_forecast_dataframe(
                dataframe,
                selected_date_column,
                start_date,
                period_filter,
                aggregation,
                aggregation_type,
            )

        clean_metric = (
            str(metric).strip()
            if metric is not None
            else ""
        )
        numeric_columns = {
            str(column)
            for column, _ in get_numeric_columns(dataframe)
            if not is_identifier_column(column)
        }

        if clean_metric and clean_metric not in numeric_columns:
            raise HTTPException(
                status_code=400,
                detail=(
                    f"Metric '{clean_metric}' is not numeric or was not found. "
                    "Choose one of the dataset's available numeric metrics."
                ),
            )

        learning_context = (
            build_workspace_decision_learning_context(
                db,
                user_id,
                workspace_id,
                base_filter=build_dataset_decision_learning_filter(
                    dataset.id,
                    clean_metric,
                ),
                learning_scope=(
                    "metric"
                    if clean_metric
                    else "dataset"
                ),
            )
        )
        ai_analysis = generate_dataset_ai_analysis(
            dataframe,
            clean_metric or None,
            learning_context,
            workspace_id,
        )

        return {
            "date_column": selected_date_column,
            "dimension_filter": dimension_filter.model_dump() if isinstance(dimension_filter, DimensionFilter) else None,
            "dataset_id": dataset.id,
            "metric": clean_metric or None,
            "ai_analysis": ai_analysis,
        }

    finally:
        db.close()


@router.delete("/share/all")
async def stop_all_dataset_sharing(
    request: Request,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        from app.infrastructure.ingestion_jobs import lock_workspace_queue
        lock_workspace_queue(db, "share-email:" + workspace_id)
        datasets = (
            db.query(Dataset)
            .filter(
                filter_datasets_for_workspace(
                    user_id,
                    workspace_id,
                )
            )
            .all()
        )
        share_counts = get_workspace_share_counts(
            db,
            datasets,
        )
        dataset_ids = share_counts["dataset_ids"]
        deleted_dashboard_shares = 0

        for dataset in datasets:
            dataset.share_token = None

        if dataset_ids:
            deleted_dashboard_shares = (
                db.query(DashboardShare)
                .filter(
                    DashboardShare.dataset_id.in_(
                        dataset_ids
                    )
                )
                .delete(
                    synchronize_session=False
                )
            )
            from app.modules.sharing_links import revoke_links
            deleted_dashboard_shares += revoke_links(db, dataset_ids=dataset_ids)

        db.commit()

        return {
            "datasets_updated": len(dataset_ids),
            "legacy_shares_cleared": share_counts[
                "legacy_shares"
            ],
            "dashboard_shares_deleted": deleted_dashboard_shares,
            "shares_stopped": (
                share_counts["legacy_shares"] +
                deleted_dashboard_shares
            ),
            "share_enabled": False,
        }

    finally:
        db.close()


@router.get("/share/status/all")
async def get_all_dataset_sharing_status(
    request: Request,
    response: Response,
):
    response.headers["Cache-Control"] = "no-store"

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        datasets = (
            db.query(Dataset)
            .filter(
                filter_datasets_for_workspace(
                    user_id,
                    workspace_id,
                )
            )
            .all()
        )
        share_counts = get_workspace_share_counts(
            db,
            datasets,
        )

        return {
            "datasets_checked": len(
                share_counts["dataset_ids"]
            ),
            "legacy_shares": share_counts[
                "legacy_shares"
            ],
            "dashboard_shares": share_counts[
                "dashboard_shares"
            ],
            "shares_active": share_counts[
                "shares_active"
            ],
            "share_enabled": (
                share_counts["shares_active"] > 0
            ),
        }

    finally:
        db.close()


@router.post("/{dataset_id}/share")
async def create_dataset_share_link(
    request: Request,
    response: Response,
    dataset_id: int,
    dashboard: str | None = None,
):
    response.headers["Cache-Control"] = "no-store"

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )

        if dashboard is None:
            ensure_dataset_share_token(
                db,
                dataset,
            )

            return build_dataset_share_result(dataset)

        dashboard_key = clean_dashboard_share_key(dashboard)
        dashboard_share = ensure_dashboard_share_token(
            db,
            dataset,
            dashboard_key,
        )

        return build_dashboard_share_result(
            dataset,
            dashboard_key,
            dashboard_share,
        )

    finally:
        db.close()


@router.get("/{dataset_id}/share/status")
async def get_dataset_share_status(
    request: Request,
    response: Response,
    dataset_id: int,
    dashboard: str | None = None,
):
    response.headers["Cache-Control"] = "no-store"

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )

        if dashboard is None:
            from app.modules.sharing_links import active_link_count
            result = build_dataset_share_status(dataset)
            result["share_enabled"] = result["share_enabled"] or active_link_count(db, dataset_id=dataset.id) > 0
            return result

        dashboard_key = clean_dashboard_share_key(dashboard)
        dashboard_share = find_dashboard_share(
            db,
            dataset.id,
            dashboard_key,
        )

        result = build_dashboard_share_status(
            dataset,
            dashboard_key,
            dashboard_share,
        )
        from app.modules.sharing_links import active_link_count
        result["share_enabled"] = result["share_enabled"] or active_link_count(db, dataset_id=dataset.id, dashboard=dashboard_key) > 0
        return result

    finally:
        db.close()


@router.delete("/{dataset_id}/share")
async def stop_dataset_sharing(
    request: Request,
    response: Response,
    dataset_id: int,
    dashboard: str | None = None,
):
    response.headers["Cache-Control"] = "no-store"

    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )

        from app.infrastructure.ingestion_jobs import lock_workspace_queue
        lock_workspace_queue(db, "share-email:" + workspace_id)

        if dashboard is None:
            from app.modules.sharing_links import revoke_links
            revoke_links(db, dataset_id=dataset.id)
            dataset.share_token = None
            db.commit()
            db.refresh(dataset)

            return build_dataset_share_result(dataset)

        dashboard_key = clean_dashboard_share_key(dashboard)
        from app.modules.sharing_links import revoke_links
        revoke_links(db, dataset_id=dataset.id, dashboard=dashboard_key)
        if dashboard_key == DEFAULT_SELECTED_DASHBOARD:
            dataset.share_token = None
        dashboard_share = find_dashboard_share(
            db,
            dataset.id,
            dashboard_key,
        )

        if dashboard_share:
            db.delete(dashboard_share)

        db.commit()
        db.refresh(dataset)

        return build_dashboard_share_result(
            dataset,
            dashboard_key,
            None,
        )

    finally:
        db.close()


def ensure_dataset_ingestion_idle(db, dataset):
    source_type = normalize_dataset_source_type(dataset.source_type)
    source = get_dataset_source(source_type)
    if source and source["connection_type"] == "upload":
        # File uploads and link imports create new rows; they never rewrite a saved file dataset.
        return
    if source_type not in IMPLEMENTED_CONNECTOR_TYPES:
        # Keep the conservative guard for derived or unrecognized data.
        ensure_workspace_jobs_idle(db, [dataset.workspace_id or dataset.user_id], include_queued=True)
        return

    connections = db.query(DataSourceConnection.id).filter(
        DataSourceConnection.workspace_id == dataset.workspace_id,
        DataSourceConnection.source_type == dataset.source_type,
    )
    if dataset.workspace_id is None:
        connections = connections.filter(DataSourceConnection.user_id == dataset.user_id)
    dataset_connection_id = parse_source_connection_config(dataset.source_config).get("connection_id")
    connection_ids = [
        connection_id for (connection_id,) in connections
        if not dataset_connection_id or str(connection_id) == str(dataset_connection_id)
    ]
    if not connection_ids:
        return
    if db.query(DataIngestionJob.id).filter(
        DataIngestionJob.connection_id.in_(connection_ids),
        DataIngestionJob.status.in_(ACTIVE_INGESTION_JOB_STATUSES),
    ).first():
        raise HTTPException(409, "This dataset's connection has a queued or running import or analysis. Wait for it to finish, then try deleting the dataset again.")


@router.delete("/{dataset_id}")
def delete_dataset(
    request: Request,
    dataset_id: int,
):
    user_id = get_user_id(request)
    workspace_id = get_workspace_id(
        request,
        user_id,
    )
    require_workspace_data_manager(
        request,
    )

    db = SessionLocal()

    try:
        dataset = load_dataset(
            db,
            dataset_id,
        )

        verify_dataset_owner(
            dataset,
            user_id,
            workspace_id,
        )
        lock_workspace_queue(db, dataset.workspace_id or dataset.user_id)
        # Read again after acquiring the lock in case retention changed the file reference.
        db.expire(dataset)
        dataset = load_dataset(db, dataset_id)
        verify_dataset_owner(dataset, user_id, workspace_id)
        ensure_dataset_ingestion_idle(db, dataset)

        dataset_reference = get_dataset_storage_reference(
            dataset
        )
        cleanup_deleted_dataset_preferences(
            db,
            dataset,
        )
        cleanup_deleted_entity_matching_records(
            db,
            dataset,
        )
        derived_dataset_references = cleanup_deleted_dataset_join_caches(
            db,
            dataset,
        )
        cleanup_deleted_dataset_relationships(
            db,
            dataset,
        )

        db.query(DatasetAnalysis).filter(
            DatasetAnalysis.dataset_id == dataset.id,
        ).delete(synchronize_session=False)
        db.delete(dataset)
        db.commit()
        remove_dataset_file(dataset_reference)
        for derived_reference in derived_dataset_references:
            remove_dataset_file(derived_reference)

        return {"message": "Dataset deleted"}

    finally:
        db.close()
