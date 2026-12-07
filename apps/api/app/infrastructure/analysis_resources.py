"""Process limits and lifecycle shared by the analysis and ingestion supervisors."""

import os
import signal
from pathlib import Path


NATIVE_ENVIRONMENT = {
    "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "OMP_THREAD_LIMIT": "1", "MKL_NUM_THREADS": "1",
    "BLIS_NUM_THREADS": "1", "NUMEXPR_NUM_THREADS": "1", "NUMEXPR_MAX_THREADS": "2",
    "ARROW_IO_THREADS": "2", "MALLOC_ARENA_MAX": "2",
}


def child_environment():
    # Allocator settings must be present before exec, not after libc starts.
    return {**os.environ, **NATIVE_ENVIRONMENT}


def stop_and_reap_child(child):
    """Reap a worker started with start_new_session=True and return its exit code.

    On interruption, signal the whole process group so child tasks do not keep
    working after the supervisor releases its queue lock. A child can finish
    between poll and killpg; still wait for it and let the caller record the
    outcome. Only the caller knows whether retrying a partial job is safe.
    """
    if child.poll() is None:
        try:
            os.killpg(child.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    return child.wait()


def memory_budget_bytes():
    return max(64, int(os.getenv("ANALYSIS_JOB_MEMORY_MB", "2048"))) * 1024 * 1024


def process_memory(pid):
    try:
        fields = {}
        for line in Path(f"/proc/{pid}/status").read_text().splitlines():
            key, _, value = line.partition(":")
            if key in {"VmRSS", "VmSize", "Threads"}:
                fields[key] = int(value.split()[0])
        return {"rss_bytes": fields["VmRSS"] * 1024, "virtual_bytes": fields["VmSize"] * 1024,
                "threads": fields.get("Threads", 0)}
    except (OSError, ValueError, KeyError, IndexError):
        return None  # The child can exit between poll() and reading /proc.
