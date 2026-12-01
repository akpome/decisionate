"""Legacy personal records belong to the creator's home workspace only."""

from sqlalchemy import and_, false, or_


def legacy_personal_scope(user_id, workspace_id):
    return bool(user_id and (workspace_id is None or workspace_id == user_id))


def workspace_rows(workspace_column, creator_column, user_id, workspace_id):
    explicit = workspace_column == workspace_id if workspace_id else false()
    if not legacy_personal_scope(user_id, workspace_id):
        return explicit
    return or_(explicit, and_(workspace_column.is_(None), creator_column == user_id))
