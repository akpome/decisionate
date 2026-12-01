#!/usr/bin/env python3
"""Run Decisionate's protected scheduled jobs through the public API.

Railway Cron runs one command per service. This runner keeps the individual
API jobs separate while giving a single cron service a deterministic entry
point for connector sync, alert delivery, and billing lifecycle work.
"""

from __future__ import annotations

import json
import os
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlparse


DEFAULT_API_URL = "http://localhost:8000"
DEFAULT_TIMEOUT_SECONDS = 60
LOG_COUNTERS = frozenset({
    "processed", "processed_count", "synced_count", "queued_count", "deferred_count",
    "failed", "failed_count", "data_purge_failed", "sent", "sent_count", "skipped", "skipped_count",
})


@dataclass(frozen=True)
class ScheduledJob:
    name: str
    path: str
    secret_name: str
    header_name: str


JOBS = {
    "marketing": ScheduledJob(
        name="marketing",
        path="/marketing/reconcile",
        secret_name="MARKETING_SCHEDULER_SECRET",
        header_name="X-Marketing-Scheduler-Secret",
    ),
    "connectors": ScheduledJob(
        name="connectors",
        path="/datasets/source-connections/sync-due",
        secret_name="CONNECTORS_SCHEDULER_SECRET",
        header_name="X-Connectors-Scheduler-Secret",
    ),
    "alerts": ScheduledJob(
        name="alerts",
        path="/alerts/weekly-report/send-due",
        secret_name="ALERTS_SCHEDULER_SECRET",
        header_name="X-Alerts-Scheduler-Secret",
    ),
    "billing": ScheduledJob(
        name="billing",
        path="/billing/lifecycle/send-due",
        secret_name="BILLING_SCHEDULER_SECRET",
        header_name="X-Billing-Scheduler-Secret",
    ),
}


def clean_env_value(name: str, default: str = "") -> str:
    return str(os.getenv(name, default) or "").strip()


def normalize_api_url(value: str) -> str:
    clean_value = str(value or "").strip()
    if not clean_value:
        raise ValueError("DECISIONATE_API_URL is not configured")
    if "://" not in clean_value:
        clean_value = f"https://{clean_value}"
    parsed = urlparse(clean_value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ValueError(
            "DECISIONATE_API_URL must be the public API URL, for example "
            "https://decisionate-api.example.com"
        )
    return clean_value.rstrip("/")


def selected_jobs() -> list[ScheduledJob]:
    configured_value = os.getenv("SCHEDULED_JOBS")
    if configured_value is None or not configured_value.strip():
        # A connector-only Railway service should not fail its cron run because
        # unrelated alert or billing secrets were intentionally omitted.
        return [
            job
            for job in JOBS.values()
            if clean_env_value(job.secret_name)
        ]

    configured = configured_value.strip()
    names = [item.strip().lower() for item in configured.split(",")]
    unknown = [name for name in names if name and name not in JOBS]
    if unknown:
        raise ValueError(
            "Unknown SCHEDULED_JOBS value(s): "
            + ", ".join(sorted(set(unknown)))
        )
    return [JOBS[name] for name in names if name]


def reported_failure_count(result: dict[str, Any]) -> int:
    if not isinstance(result, dict):
        return 0
    counts = [0]
    for key in ("failed_count", "failed", "data_purge_failed"):
        try:
            counts.append(int(result.get(key, 0) or 0))
        except (TypeError, ValueError):
            continue
    return max(counts)


def run_job(
    api_url: str,
    job: ScheduledJob,
    timeout_seconds: int,
) -> dict[str, Any]:
    secret = clean_env_value(job.secret_name)
    if not secret:
        return {
            "job": job.name,
            "status": "failed",
            "detail": f"{job.secret_name} is not configured",
        }

    request = urllib.request.Request(
        f"{api_url.rstrip('/')}{job.path}",
        method="POST",
        headers={
            "Accept": "application/json",
            job.header_name: secret,
        },
    )
    try:
        with urllib.request.urlopen(
            request,
            timeout=timeout_seconds,
        ) as response:
            body = response.read().decode("utf-8")
        result = json.loads(body) if body else {}
        if not isinstance(result, dict):
            result = {"response": result}
        failed_count = reported_failure_count(result)
        # Scheduler stdout is a deployment log, not a workspace activity feed.
        result = {key: value for key, value in result.items()
                  if key in LOG_COUNTERS and type(value) is int and value >= 0}
        if failed_count:
            result["failed_count"] = failed_count
        has_failed_work = failed_count > 0
        if has_failed_work:
            return {
                "job": job.name,
                "status": "failed" if job.name == "billing" else "succeeded",
                "detail": (
                    "The API completed the scheduler request but reported "
                    f"{failed_count} failed item(s)."
                ),
                "result": result,
            }
        return {
            "job": job.name,
            "status": "succeeded",
            "result": result,
        }
    except urllib.error.HTTPError as error:
        error.close()
        hint = " Check ingestion worker and API readiness." if job.name == "connectors" and error.code == 503 else ""
        return {
            "job": job.name,
            "status": "failed",
            "detail": f"HTTP {error.code}.{hint}",
        }
    except (OSError, TimeoutError):
        return {
            "job": job.name,
            "status": "failed",
            "detail": "Scheduler API request failed. Check connectivity and API readiness.",
        }
    except (TypeError, ValueError):
        return {
            "job": job.name,
            "status": "failed",
            "detail": "Invalid scheduler response.",
        }


def main(argv: list[str] | None = None) -> int:
    del argv
    try:
        api_url = normalize_api_url(
            clean_env_value("DECISIONATE_API_URL", DEFAULT_API_URL)
        )
        timeout_seconds = max(
            int(
                clean_env_value(
                    "SCHEDULER_TIMEOUT_SECONDS",
                    str(DEFAULT_TIMEOUT_SECONDS),
                )
            ),
            1,
        )
        jobs = selected_jobs()
    except (TypeError, ValueError):
        print("Scheduler configuration error: check the API URL, timeout and job names.", file=sys.stderr)
        return 1

    if not jobs:
        print("Scheduler configuration error: no jobs selected", file=sys.stderr)
        return 1

    results = [
        run_job(api_url, job, timeout_seconds)
        for job in jobs
    ]
    payload = {
        "jobs": results,
        "failed_count": sum(
            result["status"] == "failed"
            for result in results
        ),
        "warning_count": sum(
            reported_failure_count(result.get("result", {}))
            for result in results
            if isinstance(result.get("result"), dict)
        ),
    }
    print(json.dumps(payload, indent=2, sort_keys=True))
    return 1 if payload["failed_count"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
