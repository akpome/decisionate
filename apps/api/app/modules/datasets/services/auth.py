from fastapi import HTTPException, Request

from app.modules.auth_context import (
    get_auth_context,
    WORKSPACE_OWNER_ROLES,
    WORKSPACE_ANALYSIS_WRITER_ROLES,
)

auth_context_cache_key = "_decisionate_auth_context"


def get_request_auth_context(
    request: Request,
):
    request_state = getattr(
        request,
        "state",
        None,
    )

    if request_state is not None and hasattr(
        request_state,
        auth_context_cache_key,
    ):
        return getattr(
            request_state,
            auth_context_cache_key,
        )

    auth_context = get_auth_context(
        request,
    )

    if request_state is not None:
        setattr(
            request_state,
            auth_context_cache_key,
            auth_context,
        )

    return auth_context


def get_user_id(
    request: Request,
) -> str:
    return get_request_auth_context(
        request,
    ).user_id


def get_workspace_id(
    request: Request,
    user_id: str,
) -> str:
    auth_context = get_request_auth_context(
        request,
    )

    if auth_context.user_id != user_id:
        return auth_context.user_id

    return auth_context.workspace_id


def get_workspace_role(
    request: Request,
) -> str:
    return get_request_auth_context(
        request,
    ).workspace_role


def _require_workspace_roles(request: Request, roles, detail: str):
    request_state = getattr(
        request,
        "state",
        None,
    )

    if (
        not hasattr(
            request,
            "headers",
        )
        and not (
            request_state is not None
            and hasattr(
                request_state,
                auth_context_cache_key,
            )
        )
    ):
        return

    if get_workspace_role(request) not in roles:
        raise HTTPException(status_code=403, detail=detail)


def require_workspace_data_manager(request: Request):
    _require_workspace_roles(request, WORKSPACE_OWNER_ROLES, "Only workspace owners can modify workspace data setup")


def require_workspace_connection_viewer(request: Request):
    _require_workspace_roles(request, WORKSPACE_OWNER_ROLES, "Connection access is not available to workspace members")


def require_workspace_analysis_writer(request: Request):
    _require_workspace_roles(request, WORKSPACE_ANALYSIS_WRITER_ROLES, "Read-only users cannot save shared analysis")
