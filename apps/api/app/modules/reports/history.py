"""Pagination for saved analyses with independently protected source datasets."""

from fastapi import HTTPException


def saved_history_page(query, offset, id_key, check_sources):
    """Read one page from an already workspace-scoped, deterministically ordered query.

    A saved plan may outlive access to one of its datasets. Check the loaded
    definition before exposing even its name. Advance past scanned rows, not
    visible rows, so hidden records cannot repeat pages or stall navigation.
    The extra record only indicates whether there is another page.
    """
    page_size = 25
    rows = query.offset(offset).limit(page_size + 1).all()
    visible = []
    for row in rows[:page_size]:
        try:
            check_sources(row)
        except HTTPException:
            continue
        visible.append({id_key: row.id, "name": row.name, "created_at": row.created_at.isoformat() + "Z"})
    return visible, offset + page_size if len(rows) > page_size else None
