"""Bounded operational request logs, separate from billing and audit records."""

import fcntl
import json
import logging
import os
from collections import Counter, deque
from contextlib import ExitStack, contextmanager
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import gettempdir
from time import perf_counter

from starlette.concurrency import run_in_threadpool

from app.db.models import utc_now

logger = logging.getLogger(__name__)
HISTORY_DAYS = 30
FILE_BYTES = 4 * 1024 * 1024
FILE_COUNT = 5
USAGE_ROUTE = "/admin/usage-activity"
IGNORED_PATHS = {"/", "/favicon.ico", "/health", "/ready", "/openapi.json",
                 USAGE_ROUTE, "/admin/overview"}
IGNORED_PREFIXES = ("/docs", "/public", "/redoc", "/static")


def log_directory():
    return Path(os.getenv("USAGE_ACTIVITY_LOG_DIR") or Path(gettempdir()) / "decisionate-usage")


def log_path(directory, index):
    return directory / ("requests.jsonl" if not index else f"requests.jsonl.{index}")


@contextmanager
def log_lock(directory, *, shared=False):
    with os.fdopen(os.open(directory / "requests.lock", os.O_CREAT | os.O_RDWR, 0o600), "rb") as stream:
        fcntl.flock(stream, fcntl.LOCK_SH if shared else fcntl.LOCK_EX)
        yield


def record_usage_activity(request, status_code, duration_ms):
    state = request.state
    if not getattr(state, "auth_context", None) or getattr(state, "workspace_deleted", False):
        return
    # Only matched route templates are allowed; raw paths can contain tokens or names.
    route = getattr(request.scope.get("route"), "path", None)
    if not route or route in IGNORED_PATHS or any(
        route == prefix or route.startswith(prefix + "/") for prefix in IGNORED_PREFIXES
    ):
        return
    line = (json.dumps({"created_at": utc_now().isoformat(), "route": route,
                        "method": request.method, "status_code": status_code,
                        "duration_ms": max(0, duration_ms)}, separators=(",", ":")) + "\n").encode()
    directory = log_directory()
    try:
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        with log_lock(directory):
            current = log_path(directory, 0)
            if current.exists() and current.stat().st_size + len(line) > FILE_BYTES:
                for index in range(FILE_COUNT - 1, 0, -1):
                    previous = log_path(directory, index - 1)
                    if previous.exists():
                        previous.replace(log_path(directory, index))
            fd = os.open(current, os.O_CREAT | os.O_APPEND | os.O_WRONLY, 0o600)
            try:
                os.write(fd, line)
            finally:
                os.close(fd)
    except OSError:
        # Operational telemetry must not fail an application request.
        logger.warning("Could not append request activity to file")


@contextmanager
def log_snapshot():
    directory = log_directory()
    with ExitStack() as stack:
        files = []
        try:
            if directory.is_dir():
                with log_lock(directory, shared=True):
                    for index in range(FILE_COUNT - 1, -1, -1):
                        path = log_path(directory, index)
                        if path.is_file():
                            stream = stack.enter_context(path.open("rb"))
                            files.append((stream, stream.seek(0, os.SEEK_END)))
                            stream.seek(0)
        except OSError:
            logger.warning("Could not open request activity files")
            files = []
        yield files


def activity_summary(period_start, period_end, *, limit=0, scoped=False):
    recent = deque(maxlen=limit)
    routes = Counter()
    failures = Counter()
    total = failed = duration = 0
    if not scoped:
        period_start = max(period_start, period_end - timedelta(days=HISTORY_DAYS))
        with log_snapshot() as files:
            for stream, size in files:
                try:
                    lines = stream.read(size).splitlines()
                except OSError:
                    continue
                for line in lines:
                    try:
                        event = json.loads(line)
                        timestamp = datetime.fromisoformat(event["created_at"])
                        if not period_start <= timestamp <= period_end:
                            continue
                        key = (event["route"], event["method"])
                        is_failure = event["status_code"] >= 400
                        duration += event["duration_ms"]
                    except (ValueError, KeyError, TypeError):
                        continue
                    total += 1
                    failed += is_failure
                    routes[key] += 1
                    failures[key] += is_failure
                    if limit:
                        recent.append({"id": total, **event})
    return {
        "total_events": total,
        "successful_events": total - failed,
        "failed_events": failed,
        "average_duration_ms": round(duration / total) if total else 0,
        "top_routes": [
            {"route": route, "method": method, "event_count": count,
             "successful_count": count - failures[(route, method)], "failed_count": failures[(route, method)]}
            for (route, method), count in routes.most_common(20)
        ],
        "recent_events": list(reversed(recent)),
    }


async def collect_usage_activity(request, call_next):
    started_at = perf_counter()
    response = None
    try:
        response = await call_next(request)
        return response
    finally:
        if getattr(request.state, "auth_context", None):
            await run_in_threadpool(record_usage_activity, request, response.status_code if response is not None else 500,
                                    round((perf_counter() - started_at) * 1000))
